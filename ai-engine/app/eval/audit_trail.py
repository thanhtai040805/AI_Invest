"""Audit Trail Engine — TASK-503 (IOS v5.1 Institutional Upgrade)

Ghi bất biến mọi quyết định quan trọng của hệ thống đầu tư tự trị.
Sử dụng SHA-256 Hash Chaining liên tục (Persistent) kết nối trực tiếp PostgreSQL.
Tích hợp bộ kiểm toán mật mã (Full Chain Verifier) phát hiện mọi hành vi sửa đổi / giả mạo dữ liệu.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)


class AuditTrailEngine:
    """
    Trụ Cột 2 (AUDIT): Sổ cái Mật mã Bất biến (Immutable Cryptographic Ledger).
    """

    GENESIS_BLOCK = "GENESIS_BLOCK_HOSE_IOS_V5"

    def __init__(self, db_url: Optional[str] = None):
        self.db_url = db_url or os.getenv("DATABASE_URL", "postgresql://postgres:123@localhost:5432/aiinvest")
        self.degraded: bool = False
        self.degraded_in_memory_count: int = 0
        self.last_persistence_error: Optional[str] = None
        self.last_hash = self._get_latest_hash_from_db()
        logger.info(f"[AuditTrailEngine] Khởi tạo sổ cái thành công. Head Hash: {self.last_hash[:12]}...")

    def _get_latest_hash_from_db(self) -> str:
        """
        Khôi phục mắt xích băm cuối cùng từ CSDL PostgreSQL.
        Đảm bảo tính liên tục của chuỗi băm (Hash Chain Continuity) sau mỗi lần restart hệ thống.
        """
        try:
            from app.infrastructure.database.pg_pool import get_conn
            with get_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute("""
                        CREATE TABLE IF NOT EXISTS audit_logs (
                            id SERIAL PRIMARY KEY,
                            timestamp VARCHAR(64) NOT NULL,
                            agent_id VARCHAR(64) NOT NULL,
                            event_type VARCHAR(64) NOT NULL,
                            details JSONB,
                            previous_hash VARCHAR(64),
                            current_hash VARCHAR(64)
                        );
                        SELECT current_hash FROM audit_logs ORDER BY id DESC LIMIT 1;
                    """)
                    row = cur.fetchone()
                    if row and row[0]:
                        return str(row[0])
        except Exception as e:
            logger.warning(f"[AuditTrailEngine] Không thể khôi phục head hash từ CSDL: {e}. Sử dụng Genesis Block.")

        return self.GENESIS_BLOCK

    def log_event(self, agent_id: str, event_type: str, details: Dict[str, Any]) -> str:
        """
        Ghi nhận một sự kiện vào Sổ cái Bất biến SHA-256 Hash Chaining.
        Dùng Advisory Transaction Lock để đồng bộ chuỗi hash chaining tuần tự tuyệt đối.
        Nếu CSDL sự cố, phát cảnh báo CRITICAL + đánh dấu degraded=True (Zero Silent Fail-Open).
        """
        timestamp = datetime.now(timezone.utc).isoformat()
        clean_details = details if isinstance(details, dict) else {"payload": str(details)}

        from psycopg2.extras import Json
        from app.infrastructure.database.pg_pool import get_conn

        try:
            with get_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute("""
                        CREATE TABLE IF NOT EXISTS audit_logs (
                            id SERIAL PRIMARY KEY,
                            timestamp VARCHAR(64) NOT NULL,
                            agent_id VARCHAR(64) NOT NULL,
                            event_type VARCHAR(64) NOT NULL,
                            details JSONB,
                            previous_hash VARCHAR(64),
                            current_hash VARCHAR(64)
                        );
                        SELECT pg_advisory_xact_lock(hashtext('audit_logs'));
                        SELECT current_hash FROM audit_logs ORDER BY id DESC LIMIT 1;
                    """)
                    row = cur.fetchone()
                    prev_hash = str(row[0]) if (row and row[0]) else self.GENESIS_BLOCK

                    payload = {
                        "timestamp": timestamp,
                        "agent_id": str(agent_id),
                        "event_type": str(event_type),
                        "details": clean_details,
                        "previous_hash": prev_hash,
                    }
                    payload_str = json.dumps(payload, sort_keys=True, default=str)
                    current_hash = hashlib.sha256(payload_str.encode("utf-8")).hexdigest()

                    cur.execute("""
                        INSERT INTO audit_logs (
                            timestamp, agent_id, event_type, details,
                            previous_hash, current_hash
                        ) VALUES (%s, %s, %s, %s, %s, %s);
                    """, (timestamp, str(agent_id), str(event_type), Json(clean_details), prev_hash, current_hash))

                    self.last_hash = current_hash
                    self.degraded = False
                    self.last_persistence_error = None
                    logger.debug(f"[AuditTrailEngine] Ghi log thành công: {event_type} by {agent_id}, Hash: {current_hash[:8]}")
                    return current_hash
        except Exception as e:
            self.degraded = True
            self.degraded_in_memory_count += 1
            self.last_persistence_error = str(e)
            logger.error(f"[AuditTrailEngine] DEGRADED: Ghi log CSDL gặp lỗi ({e}), ghi nhận cảnh báo hạ tầng.")
            try:
                from app.infrastructure.monitoring.monitoring import monitoring_svc
                monitoring_svc.critical(
                    "audit_trail",
                    f"Audit ledger DB persistence degraded: {e}",
                    data={
                        "degraded": True,
                        "degraded_in_memory_count": self.degraded_in_memory_count,
                        "agent_id": str(agent_id),
                        "event_type": str(event_type),
                    },
                )
            except Exception:
                pass

            payload = {
                "timestamp": timestamp,
                "agent_id": str(agent_id),
                "event_type": str(event_type),
                "details": clean_details,
                "previous_hash": self.last_hash,
            }
            payload_str = json.dumps(payload, sort_keys=True, default=str)
            current_hash = hashlib.sha256(payload_str.encode("utf-8")).hexdigest()
            self.last_hash = current_hash
            return current_hash

    def verify_full_chain(self) -> Tuple[bool, int, Optional[str]]:
        """
        Kiểm toán toàn vẹn toàn bộ chuỗi băm (Full Cryptographic Chain Audit):
        - Kiểm tra tính liên tục của previous_hash -> current_hash.
        - Tái tính toán băm SHA-256 từ nội dung bản ghi để phát hiện dữ liệu bị sửa đổi.
        - Trả về: (is_valid, records_checked, error_message).
        """
        from app.infrastructure.database.pg_pool import get_conn

        try:
            with get_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute("""
                        SELECT id, timestamp, agent_id, event_type, details, previous_hash, current_hash
                        FROM audit_logs
                        ORDER BY id ASC;
                    """)
                    records = cur.fetchall()
        except Exception as e:
            return False, 0, f"Lỗi truy vấn CSDL: {e}"

        if not records:
            return True, 0, None

        expected_prev = records[0][5]

        for r in records:
            rec_id, ts, agent, ev_type, details, prev_h, curr_h = r

            if prev_h != expected_prev:
                err = f"ĐỨT GÃY CHUỖI BĂM tại ID={rec_id}: previous_hash ({prev_h}) != expected ({expected_prev})."
                logger.critical(f"[AuditTrailEngine] {err}")
                return False, rec_id, err

            ts_str = ts.isoformat() if hasattr(ts, "isoformat") else str(ts)
            clean_details = (
                details
                if isinstance(details, dict)
                else (json.loads(details) if isinstance(details, str) else {"payload": str(details)})
            )

            recomputed_payload = {
                "timestamp": ts_str,
                "agent_id": str(agent),
                "event_type": str(ev_type),
                "details": clean_details,
                "previous_hash": prev_h,
            }
            recomputed_hash = hashlib.sha256(
                json.dumps(recomputed_payload, sort_keys=True, default=str).encode("utf-8")
            ).hexdigest()

            if recomputed_hash != curr_h:
                err = f"DỮ LIỆU BỊ GIẢ MẠO tại ID={rec_id}: Recomputed Hash ({recomputed_hash[:8]}) != Recorded Hash ({curr_h[:8]})."
                logger.critical(f"[AuditTrailEngine] {err}")
                return False, rec_id, err

            expected_prev = curr_h

        logger.info(f"[AuditTrailEngine] Toàn vẹn sổ cái được xác thực 100% ({len(records)} bản ghi).")
        return True, len(records), None

    def get_chain_status(self, limit: int = 25) -> Dict[str, Any]:
        """Trả về trạng thái kiểm toán toàn bộ chuỗi băm và danh sách các khối gần nhất cho Admin Control Plane."""
        is_valid, checked, err = self.verify_full_chain()
        recent_blocks: List[Dict[str, Any]] = []
        try:
            from app.infrastructure.database.pg_pool import get_conn
            with get_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        SELECT id, timestamp, agent_id, event_type, details, previous_hash, current_hash
                        FROM audit_logs
                        ORDER BY id DESC
                        LIMIT %s;
                        """,
                        (max(1, min(limit, 200)),),
                    )
                    for r in cur.fetchall():
                        recent_blocks.append({
                            "id": r[0],
                            "timestamp": r[1].isoformat() if hasattr(r[1], "isoformat") else str(r[1]),
                            "agent_id": r[2],
                            "event_type": r[3],
                            "details": r[4] if isinstance(r[4], dict) else {},
                            "previous_hash": r[5],
                            "current_hash": r[6],
                        })
        except Exception as db_err:
            if not err:
                err = str(db_err)

        return {
            "is_valid": is_valid and not self.degraded,
            "chain_intact": is_valid,
            "records_checked": checked,
            "head_hash": self.last_hash,
            "genesis_block": self.GENESIS_BLOCK,
            "degraded": self.degraded,
            "degraded_in_memory_count": self.degraded_in_memory_count,
            "last_persistence_error": self.last_persistence_error,
            "error": err,
            "recent_blocks": recent_blocks,
        }

    def verify_chain(self) -> bool:
        """Phương thức tương thích ngược trả về boolean."""
        is_valid, _, _ = self.verify_full_chain()
        return is_valid


audit_engine = AuditTrailEngine()
