"""Admin API — job states, backfill triggers, cryptographic audit verification, and system monitoring."""

import asyncio
from collections import OrderedDict
from dataclasses import dataclass
import hashlib
import hmac
import os
import time
from typing import Any, Dict, Optional
from fastapi import APIRouter, Depends, Header, HTTPException, Query

from app.eval.audit_trail import audit_engine
from app.infrastructure.monitoring.job_state_service import get_job, list_jobs
from app.infrastructure.monitoring.monitoring import run_all_health_checks, monitoring_svc
from app.infrastructure.data_pipelines.backfill_service import trigger_run

ACTOR_SIGNATURE_MAX_SKEW_SECONDS = 60
MAX_SEEN_JTIS = 4096
_seen_jtis: "OrderedDict[str, float]" = OrderedDict()


@dataclass(frozen=True)
class AdminActorPrincipal:
    actor_id: str
    actor_role: str
    action: str
    verified_signature: bool


def _prune_replay_cache(now_ts: float) -> None:
    cutoff = now_ts - (ACTOR_SIGNATURE_MAX_SKEW_SECONDS * 2)
    while _seen_jtis:
        oldest_jti, ts = next(iter(_seen_jtis.items()))
        if ts < cutoff or len(_seen_jtis) > MAX_SEEN_JTIS:
            _seen_jtis.popitem(last=False)
        else:
            break


def verify_actor_signature(
    secret: str,
    actor_context: str,
    actor_signature: str,
    now_ts: Optional[float] = None,
) -> AdminActorPrincipal:
    """
    Verify short-lived HMAC-SHA256 BFF -> AI Engine operator context:
    actor_context format: "{actor_id}|{actor_role}|{action}|{unix_seconds}|{jti}"
    """
    current = now_ts if now_ts is not None else time.time()
    parts = actor_context.split("|")
    if len(parts) != 5:
        raise HTTPException(status_code=401, detail="Malformed X-Admin-Actor-Context header")

    actor_id, actor_role, action, ts_raw, jti = parts
    if not actor_id or not actor_role or not action or not jti:
        raise HTTPException(status_code=401, detail="Incomplete X-Admin-Actor-Context fields")

    try:
        issued_ts = int(ts_raw)
    except ValueError as exc:
        raise HTTPException(status_code=401, detail="Invalid timestamp in X-Admin-Actor-Context") from exc

    if abs(current - issued_ts) > ACTOR_SIGNATURE_MAX_SKEW_SECONDS:
        raise HTTPException(status_code=401, detail="Expired X-Admin-Actor-Context signature")

    expected_sig = hmac.new(
        secret.encode("utf-8"),
        actor_context.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()

    if not hmac.compare_digest(expected_sig, actor_signature.strip().lower()):
        raise HTTPException(status_code=401, detail="Invalid X-Admin-Actor-Signature")

    _prune_replay_cache(current)
    if jti in _seen_jtis:
        raise HTTPException(status_code=409, detail="Replayed X-Admin-Actor-Context jti rejected")
    _seen_jtis[jti] = current

    return AdminActorPrincipal(
        actor_id=actor_id,
        actor_role=actor_role,
        action=action,
        verified_signature=True,
    )


def _require_admin(
    x_admin_token: str | None = Header(default=None),
    x_admin_actor_context: str | None = Header(default=None),
    x_admin_actor_signature: str | None = Header(default=None),
) -> AdminActorPrincipal:
    env_mode = os.getenv("ENVIRONMENT", "").lower()
    expected = os.getenv("AI_ENGINE_ADMIN_TOKEN", "")

    if env_mode != "test":
        if not expected or not x_admin_token or not hmac.compare_digest(x_admin_token, expected):
            raise HTTPException(status_code=401, detail="Unauthorized admin service")

    # Fail-closed whenever actor headers are supplied (even partially)
    if x_admin_actor_context is not None or x_admin_actor_signature is not None:
        if not x_admin_actor_context or not x_admin_actor_signature:
            raise HTTPException(status_code=401, detail="Both X-Admin-Actor-Context and X-Admin-Actor-Signature are required")
        signing_secret = expected or "test-admin-token"
        return verify_actor_signature(signing_secret, x_admin_actor_context, x_admin_actor_signature)

    return AdminActorPrincipal(
        actor_id="internal-service",
        actor_role="SERVICE",
        action="SERVICE_CALL",
        verified_signature=False,
    )


router = APIRouter(dependencies=[Depends(_require_admin)])


@router.get("/admin/jobs")
async def get_all_jobs():
    return {"jobs": list_jobs()}


@router.get("/admin/jobs/{job_name}")
async def get_job_status(job_name: str):
    job = get_job(job_name)
    if not job:
        return {"job_name": job_name, "status": "not_found"}
    return job


@router.post("/admin/backfill/trigger")
async def trigger_backfill(
    dry_run: bool = Query(False, description="Kiểm tra điều kiện sẵn sàng không ghi dữ liệu"),
    principal: AdminActorPrincipal = Depends(_require_admin),
):
    if dry_run:
        health = run_all_health_checks()
        return {
            "dry_run": True,
            "ready": bool(health.get("checks", {}).get("database", {}).get("healthy", False)),
            "actor_id": principal.actor_id,
            "message": "Dry-run verified: backfill pre-flight checks completed without mutating OHLCV.",
        }

    audit_hash = audit_engine.log_event(
        agent_id=f"admin:{principal.actor_id}",
        event_type="ADMIN_TRIGGER_BACKFILL",
        details={"actor_role": principal.actor_role, "verified_signature": principal.verified_signature},
    )
    asyncio.create_task(trigger_run())
    return {"message": "Backfill triggered, running in background", "audit_sha256": audit_hash}


@router.post("/admin/daily-pipeline/trigger")
async def trigger_daily_pipeline(
    target_date: Optional[str] = Query(None, description="Ngày chạy định dạng YYYY-MM-DD (mặc định hôm nay)"),
    force: bool = Query(False, description="Bắt buộc chạy lại nếu đã chạy trong ngày"),
    dry_run: bool = Query(False, description="Chạy kiểm tra tiền thực thi không phát sinh lệnh"),
    principal: AdminActorPrincipal = Depends(_require_admin),
):
    """Kích hoạt thủ công chu trình Daily Investment Pipeline (12 Agents)."""
    from app.infrastructure.workers.daily_pipeline_daemon import daily_daemon
    if dry_run:
        status_snapshot = daily_daemon.status
        return {
            "dry_run": True,
            "ready": True,
            "target_date": target_date or "today",
            "daemon_status": status_snapshot,
            "actor_id": principal.actor_id,
            "message": "Dry-run Daily Pipeline (12 Agents) sẵn sàng, không ghi lệnh giao dịch.",
        }

    res = await daily_daemon.trigger_manual(target_date=target_date, force=force)
    operator_hash = audit_engine.log_event(
        agent_id=f"admin:{principal.actor_id}",
        event_type="ADMIN_TRIGGER_DAILY_PIPELINE",
        details={
            "target_date": target_date or res.get("date"),
            "force": force,
            "actor_role": principal.actor_role,
            "pipeline_audit_sha256": res.get("audit_sha256"),
        },
    )
    return {
        "message": f"Daily Pipeline completed for date {res.get('date')}",
        "status": res.get("status"),
        "multi_agent_orders": len(res.get("multi_agent_instructions", [])),
        "governance_status": res.get("governance_status"),
        "audit_sha256": res.get("audit_sha256") or operator_hash,
        "operator_audit_sha256": operator_hash,
    }


@router.get("/admin/daily-pipeline/status")
async def get_daily_pipeline_status():
    """Kiểm tra trạng thái Daily Pipeline Daemon và lần chạy sáng gần nhất."""
    from app.infrastructure.workers.daily_pipeline_daemon import daily_daemon
    return daily_daemon.status


@router.post("/admin/eod-pipeline/trigger")
async def trigger_eod_pipeline(
    target_date: Optional[str] = Query(None, description="Ngày chạy định dạng YYYY-MM-DD (mặc định hôm nay)"),
    force: bool = Query(False, description="Bắt buộc chạy lại nếu đã chạy trong ngày"),
    dry_run: bool = Query(False, description="Chạy kiểm tra tiền thực thi EOD"),
    principal: AdminActorPrincipal = Depends(_require_admin),
):
    """Kích hoạt thủ công quy trình EOD Causal Learning & Paper Trades Settlement."""
    from app.infrastructure.workers.eod_learning_daemon import eod_daemon
    if dry_run:
        return {
            "dry_run": True,
            "ready": True,
            "target_date": target_date or "today",
            "daemon_status": eod_daemon.status,
            "actor_id": principal.actor_id,
            "message": "Dry-run EOD Settlement sẵn sàng.",
        }

    res = await eod_daemon.trigger_manual(target_date=target_date, force=force)
    operator_hash = audit_engine.log_event(
        agent_id=f"admin:{principal.actor_id}",
        event_type="ADMIN_TRIGGER_EOD_PIPELINE",
        details={"target_date": target_date or res.get("run_date"), "force": force, "actor_role": principal.actor_role},
    )
    return {
        "message": f"EOD Pipeline completed for date {res.get('run_date')}",
        "status": res.get("status"),
        "result": res,
        "operator_audit_sha256": operator_hash,
    }


@router.get("/admin/eod-pipeline/status")
async def get_eod_pipeline_status():
    """Kiểm tra trạng thái EOD Learning Daemon và lần chạy gần nhất."""
    from app.infrastructure.workers.eod_learning_daemon import eod_daemon
    return eod_daemon.status


@router.post("/admin/daily-etl/trigger")
async def trigger_daily_etl(
    target_date: Optional[str] = Query(None, description="Ngày chạy định dạng YYYY-MM-DD (mặc định hôm nay)"),
    dry_run: bool = Query(False, description="Chạy kiểm tra tiền thực thi ETL"),
    principal: AdminActorPrincipal = Depends(_require_admin),
):
    """Kích hoạt thủ công quy trình Daily ETL (OHLCV, indicators, foreign flow, factor scores)."""
    from app.infrastructure.workers.daily_etl_daemon import etl_daemon
    if dry_run:
        return {
            "dry_run": True,
            "ready": True,
            "target_date": target_date or "today",
            "daemon_status": etl_daemon.status,
            "actor_id": principal.actor_id,
            "message": "Dry-run Daily ETL (14 bước) sẵn sàng.",
        }

    res = await etl_daemon.trigger_manual(target_date=target_date)
    operator_hash = audit_engine.log_event(
        agent_id=f"admin:{principal.actor_id}",
        event_type="ADMIN_TRIGGER_DAILY_ETL",
        details={"target_date": target_date or "today", "actor_role": principal.actor_role},
    )
    return {
        "message": f"Daily ETL completed for date {target_date or 'today'}",
        "status": res.get("status"),
        "result": res,
        "operator_audit_sha256": operator_hash,
    }


@router.get("/admin/daily-etl/status")
async def get_daily_etl_status():
    """Kiểm tra trạng thái Daily ETL Daemon và lần chạy gần nhất."""
    from app.infrastructure.workers.daily_etl_daemon import etl_daemon
    return etl_daemon.status


@router.get("/admin/audit-chain/verify")
async def verify_audit_chain(
    limit: int = Query(25, ge=1, le=200),
) -> Dict[str, Any]:
    """Kiểm toán toàn vẹn chuỗi băm mật mã SHA-256 của 12 Agents và trả về các khối mới nhất."""
    return audit_engine.get_chain_status(limit=limit)


@router.get("/admin/monitoring/health")
async def get_monitoring_health():
    """Get complete aggregated system health status."""
    return run_all_health_checks()


@router.get("/admin/monitoring/alerts")
async def get_monitoring_alerts(
    limit: int = Query(50, ge=1, le=500),
    severity: Optional[str] = Query(None, description="INFO, WARNING, or CRITICAL"),
    source: Optional[str] = Query(None, description="Source filter"),
):
    """Get recent system alerts."""
    return {
        "summary": monitoring_svc.get_status_summary(),
        "alerts": monitoring_svc.get_recent(limit=limit, severity=severity, source=source),
    }


@router.delete("/admin/monitoring/alerts")
async def clear_monitoring_alerts(
    principal: AdminActorPrincipal = Depends(_require_admin),
):
    """Clear recorded alert history."""
    monitoring_svc.clear_alerts()
    operator_hash = audit_engine.log_event(
        agent_id=f"admin:{principal.actor_id}",
        event_type="ADMIN_CLEAR_MONITORING_ALERTS",
        details={"actor_role": principal.actor_role},
    )
    return {"message": "Alerts cleared successfully", "operator_audit_sha256": operator_hash}
