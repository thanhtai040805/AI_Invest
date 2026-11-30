"""AGENT-09: Position Monitoring Agent (IOS v5.1 - Senior Broker Edition)

Chức năng:
- Giám sát thời gian thực toàn bộ các vị thế đang mở trong danh mục theo chu kỳ 5 phút trong giờ giao dịch.
- Tuân thủ nghiêm ngặt chu kỳ thanh toán bù trừ T+2.5 trên sàn HOSE (phân tách available_shares vs locked_t25_shares).
- Thực thi Hệ thống phòng thủ đa tầng qua StopLossEngine:
    - Tầng 0: Kiểm tra hàng khả dụng T+2.5 & xử lý nghẽn thanh khoản kẹt sàn (Floor Lock / Múa bên trăng).
    - Tầng 1 (Hard Stop Tối cao Điều 1): Kích hoạt bán khẩn cấp ngay khi lỗ vị thế >= 2% NAV (BYPASS Portfolio Agent).
    - Tầng 2 (Trailing Stop): Khóa lợi nhuận khi cổ phiếu từng lãi >= 10% nhưng đánh mất >= 35% lợi nhuận từ đỉnh.
    - Tầng 3 (Structural Exit): Cắt lỗ khi giá gãy vùng đáy hỗ trợ gần nhất (Swing Low).
    - Tầng 4 (Fast Exit VSA): Cắt sớm 50% lô chẵn khi xuất hiện nến Bearish Rejection kèm Vol > 1.5x MA20.
    - Tầng 5 (Time Stop): Cơ cấu 50% lô chẵn khi hết 50% thời hạn nắm giữ mà lãi < 2% (chôn vốn).
- Giám sát Thesis Invalidation với SLA 14:00:
    - Trước 14:00: Báo động khẩn cấp cho Portfolio Agent xem xét.
    - Đúng 14:00: Nếu Portfolio Agent không phản hồi, Agent 9 tự động kích hoạt AUTO_EXIT giải phóng vị thế trước ATC.
- Tự động bán khi Failsafe ACTIVE:
    - Failsafe chỉ phong tỏa chiều MUA, chiều BÁN thoát hiểm của Agent 9 luôn được tự động kích hoạt thẳng ra sàn.
"""

from __future__ import annotations

import json
import logging
import uuid
from datetime import date, datetime, time as dt_time, timedelta
from typing import Any, Dict, List, Optional

from app.core.base_agent import BaseAgent
from app.core.time_utils import UTC_TZ, VN_TZ, now_vn
from app.domain.rules.stop_loss import StopLossEngine, StopLossOrder
from app.domain.rules.technical_structure import (
    TechnicalStructureAnalyzer,
    TechnicalStructureSnapshot,
)
from app.domain.repositories.portfolio_repository import PortfolioRepository

logger = logging.getLogger(__name__)


class PositionMonitoringAgent(BaseAgent):
    """
    AGENT-09: Chuyên viên Giám sát Vị thế & Canh gác Rủi ro Thời gian thực (Senior Broker Edition).
    Được quyền tối cao phát lệnh cắt lỗ thẳng ra sàn mà không cần xin phép Portfolio Agent.
    """

    def __init__(
        self,
        repository: Optional[PortfolioRepository] = None,
        market_data_repo: Optional[Any] = None,
        auto_dispatch: bool = True,
    ):
        super().__init__(
            agent_name="position_monitoring",
            state_tables=["position_health_ticks", "stop_loss_events"],
            log_table="log_position_monitoring",
            enabled=True,
        )
        self.stop_loss_engine = StopLossEngine()
        self.repository = repository or PortfolioRepository()
        self._market_data_repo = market_data_repo
        self.auto_dispatch = auto_dispatch
        self._structure_cache: Dict[tuple[str, str], Optional[TechnicalStructureSnapshot]] = {}

    @property
    def market_data_repo(self):
        if self._market_data_repo is None:
            try:
                from app.domain.repositories.market_data_repository import MarketDataRepository
                self._market_data_repo = MarketDataRepository()
            except Exception as e:
                logger.debug(f"Không thể khởi tạo MarketDataRepository: {e}")
        return self._market_data_repo

    def _persist_health_ticks(self, monitored_positions: List[Dict[str, Any]]) -> None:
        """Ghi nhận trạng thái sức khỏe các vị thế vào bảng nghiệp vụ position_health_ticks."""
        if not monitored_positions:
            return
        try:
            sql = """
                INSERT INTO position_health_ticks (ticker, current_pnl_pct, distance_to_stop_loss_pct, thesis_health_status, last_updated)
                VALUES (%s, %s, %s, %s, CURRENT_TIMESTAMP)
                ON CONFLICT (ticker) DO UPDATE SET
                    current_pnl_pct = EXCLUDED.current_pnl_pct,
                    distance_to_stop_loss_pct = EXCLUDED.distance_to_stop_loss_pct,
                    thesis_health_status = EXCLUDED.thesis_health_status,
                    last_updated = EXCLUDED.last_updated
            """
            for pos in monitored_positions:
                ticker = pos["ticker"]
                pnl_pct = float(pos.get("unrealized_pnl_pct", 0.0))
                pnl_nav = float(pos.get("unrealized_pnl_nav_pct", 0.0))
                distance_to_stop = round(pnl_nav - (-2.0), 2)
                status_short = str(pos.get("health_status", "NORMAL"))[:16]
                self.repository.storage.execute(sql, (ticker, pnl_pct, distance_to_stop, status_short))
        except Exception as e:
            logger.debug(f"Không thể ghi position_health_ticks vào DB ({e})")

    def _persist_stop_loss_events(
        self,
        stop_loss_orders: List[Dict[str, Any]],
        triggered_at: Optional[datetime] = None,
    ) -> None:
        """Persist stop events at replay time, or DB time for the live path."""
        if not stop_loss_orders:
            return
        try:
            sql = """
                INSERT INTO stop_loss_events (event_id, ticker, triggered_price, loss_pct_nav, bypass_order_id, decision_context, triggered_at)
                VALUES (%s, %s, %s, %s, %s, %s::jsonb, COALESCE(%s::timestamptz, CURRENT_TIMESTAMP))
            """
            for order in stop_loss_orders:
                event_id = order.get("stop_order_id") or str(uuid.uuid4())
                ticker = order["ticker"]
                loss_nav = float(order.get("current_pnl_nav_pct", 0.0))
                bypass_id = event_id if order.get("bypass_portfolio_agent") else None
                triggered_price = float(order.get("triggered_price", 0.0))
                decision_context = order.get("decision_context") or {
                    key: order[key]
                    for key in (
                        "account_id", "rule_level", "reason", "suggested_action", "urgency",
                        "entry_price", "triggered_price", "peak_price", "current_pnl_pct",
                        "current_pnl_nav_pct", "available_shares", "locked_t25_shares",
                    )
                    if key in order
                }
                self.repository.storage.execute(
                    sql, (event_id, ticker, triggered_price, loss_nav, bypass_id,
                          json.dumps(decision_context, default=str), triggered_at)
                )

            # A stop alert is not an execution. PortfolioRepository closes
            # only the filled quantity, at the actual price, in its transaction.
        except Exception as e:
            logger.debug(f"Không thể ghi stop_loss_events vào DB ({e})")

    async def process(self, event_data: Dict[str, Any]) -> Dict[str, Any]:
        """
        Giám sát vị thế:
        - event_data:
            - nav: float (Tổng NAV danh mục)
            - position: Dict (vị thế đơn lẻ) HOẶC positions: List[Dict] (toàn danh mục)
            - market_ticks: Dict[str, Dict] (ticker -> {price, candle, volume_ma20, floor_price, bid_volume, is_floor_locked})
            - invalidation_events: List[Dict] (ticker, event_type, reason, portfolio_approved)
            - failsafe_active / failsafe: bool (Trạng thái Failsafe hệ thống)
            - current_time: str (ISO datetime để kiểm tra mốc 14:00)
            - auto_dispatch: bool (Tự động chuyển tiếp lệnh khẩn cấp sang Agent-08)
        """
        replay_account_id = event_data.get("replay_account_id")
        is_replay = bool(event_data.get("is_replay", False))
        account_state = self.repository.get_account_state(user_id=replay_account_id) if replay_account_id else self.repository.get_account_state()
        nav = float(event_data.get("nav", account_state.get("total_nav", 1000000000.0)))
        failsafe_active = bool(event_data.get("failsafe_active", False) or event_data.get("failsafe", False))
        auto_dispatch = bool(event_data.get("auto_dispatch", self.auto_dispatch))

        # Kiểm tra mốc thời gian đánh giá Invalidation (SLA 14:00) & Cửa sổ xác nhận cuối phiên (>= 14:15)
        eval_time_str = event_data.get("current_time")
        if eval_time_str:
            try:
                parsed_eval = datetime.fromisoformat(str(eval_time_str).replace("Z", "+00:00"))
                eval_dt = (
                    parsed_eval.astimezone(VN_TZ)
                    if parsed_eval.tzinfo is not None
                    else parsed_eval.replace(tzinfo=VN_TZ)
                )
            except Exception:
                eval_dt = now_vn()
        else:
            eval_dt = now_vn()
        is_past_14h = eval_dt.hour >= 14
        if "is_near_close" in event_data:
            is_near_close = bool(event_data["is_near_close"])
        elif eval_time_str:
            is_near_close = eval_dt.time() >= dt_time(14, 15)
        else:
            # Direct/test invocation without explicit timestamp defaults to near-close evaluation
            is_near_close = True

        market_data_date_raw = event_data.get("market_data_date") or event_data.get("target_date")
        market_data_date_obj: Optional[date] = None
        if isinstance(market_data_date_raw, date) and not isinstance(market_data_date_raw, datetime):
            market_data_date_obj = market_data_date_raw
        elif isinstance(market_data_date_raw, str) and len(market_data_date_raw) >= 10:
            try:
                market_data_date_obj = date.fromisoformat(market_data_date_raw[:10])
            except ValueError:
                market_data_date_obj = None

        positions_raw = event_data.get("positions", [])
        if not positions_raw and "position" in event_data:
            positions_raw = [event_data["position"]]

        # Nếu không truyền vị thế qua event, tự động đọc từ CSDL PostgreSQL (kèm phân tách T+2.5)
        if not positions_raw:
            db_positions = self.repository.get_open_positions()
            positions_raw = [
                {
                    "ticker": p["ticker"],
                    "quantity": p.get("shares", 0),
                    "available_shares": p.get("available_shares", p.get("shares", 0)),
                    "locked_t25_shares": p.get("locked_t25_shares", 0),
                    "entry_price": p.get("average_price", 0.0),
                    "current_price": None,  # Để Agent 9 tự động fetch giá realtime
                    "opened_at": p.get("opened_at"),
                    "holding_days": p.get("holding_days", 0),
                    "swing_low": p.get("swing_low") or (p.get("average_price", 0.0) * 0.95),
                    "peak_price": p.get("peak_price", 0.0),
                    "user_id": p.get("user_id", getattr(self.repository, "account_id", None)),
                }
                for p in db_positions
            ]

        market_ticks = event_data.get("market_ticks", {})
        invalidation_events = event_data.get("invalidation_events", [])

        monitored_positions = []
        stop_loss_orders = []
        invalidation_alerts = []
        same_day_sold_by_user: Dict[str, set[str]] = {}

        for pos in positions_raw:
            ticker = pos.get("ticker")
            if not ticker:
                logger.warning(f"[PositionMonitoringAgent] Bỏ qua vị thế không có ticker: {pos}")
                continue
            ticker = str(ticker).upper().strip()

            total_quantity = int(pos.get("quantity") or pos.get("shares", 0))
            available_shares = int(pos.get("available_shares", total_quantity))
            locked_t25_shares = int(pos.get("locked_t25_shares", max(0, total_quantity - available_shares)))

            entry_price = float(pos.get("entry_price") or pos.get("average_price", 0.0))
            raw_current_price = pos.get("current_price")
            current_price = float(raw_current_price) if raw_current_price is not None and float(raw_current_price) > 0 else 0.0

            swing_low = pos.get("swing_low") or pos.get("swing_low_price")
            holding_days = int(pos.get("holding_days") or pos.get("days_held", 0))
            opened_at = pos.get("opened_at")
            if holding_days <= 0 and opened_at:
                try:
                    opened_dt = (
                        datetime.fromisoformat(str(opened_at).replace("Z", "+00:00"))
                        if isinstance(opened_at, str) else opened_at
                    )
                    if isinstance(opened_dt, datetime):
                        opened_vn = (
                            opened_dt.astimezone(VN_TZ)
                            if opened_dt.tzinfo is not None
                            else opened_dt.replace(tzinfo=UTC_TZ).astimezone(VN_TZ)
                        )
                        holding_days = max(0, (eval_dt.date() - opened_vn.date()).days)
                except (TypeError, ValueError):
                    logger.debug("Could not derive holding days from opened_at for %s", ticker)
            expected_timeline = int(
                pos.get("expected_timeline_days")
                or event_data.get("expected_timeline_days")
                or 30
            )
            last_order_unfilled = bool(pos.get("last_order_unfilled", False))

            # 1. TỰ ĐỘNG KẾT NỐI DATA REALTIME:
            # Nếu có tick trong market_ticks -> cập nhật
            # Nếu không có market_ticks VÀ pos không truyền current_price cụ thể -> tự query qua Repository
            tick_info = market_ticks.get(ticker)
            current_candle = None
            ma20_vol = 0.0
            floor_price = entry_price * 0.93  # Biên độ -7% HOSE mặc định
            is_floor_locked = False

            if tick_info:
                if "price" in tick_info or "close" in tick_info:
                    current_price = float(tick_info.get("price") or tick_info.get("close", current_price))
                current_candle = tick_info.get("current_candle")
                ma20_vol = float(tick_info.get("ma20_volume", 0.0))
                floor_price = float(tick_info.get("floor_price", floor_price))
                bid_vol = float(tick_info.get("bid_volume", 1000.0))
                is_floor_locked = bool(
                    tick_info.get("is_floor_locked", False)
                    or (current_price <= floor_price and bid_vol == 0)
                )
            elif current_price <= 0 and self.market_data_repo:
                # Paper monitoring may use fresh socket cache only; REST/history prices are not executable.
                try:
                    live_p = self.market_data_repo.get_realtime_or_latest_price(
                        ticker, allow_eod_fallback=False, socket_only=True
                    )
                    if live_p and live_p > 0:
                        current_price = float(live_p)
                except Exception as e_price:
                    logger.debug(f"Không thể tra cứu giá realtime cho {ticker}: {e_price}")

                # Kiểm tra thông tin biên độ sàn/trần và dư mua từ Redis
                try:
                    from app.infrastructure.external_api.dnse.redis_pub import get_redis
                    import json
                    r = get_redis()
                    sec_def_raw = r.get(f"stock:{ticker}:sec_def")
                    if sec_def_raw:
                        sec_def = json.loads(sec_def_raw)
                        floor_price = float(sec_def.get("floor", floor_price))
                    quote_raw = r.get(f"stock:{ticker}:quote")
                    if quote_raw:
                        quote = json.loads(quote_raw)
                        bid_vol = float(quote.get("bid_volume", 1000.0))
                        is_floor_locked = (current_price <= floor_price and bid_vol == 0)
                except Exception:
                    pass

            if current_price <= 0:
                logger.warning("[PositionMonitoringAgent] Bỏ qua %s vì không có giá socket hiện tại.", ticker)
                continue

            # 2. CẬP NHẬT ĐỈNH GIÁ BỀN VỮNG TRÊN VỊ THẾ ĐANG MỞ
            initial_pos_peak = float(pos.get("peak_price") or pos.get("highest_price", 0.0))
            peak_price = max(initial_pos_peak, current_price, entry_price)
            peak_user_id = (
                pos.get("user_id")
                or pos.get("account_id")
                or event_data.get("replay_account_id")
                or getattr(self.repository, "account_id", None)
            )
            persist_peak = getattr(self.repository, "update_position_peak_price", None)
            if peak_user_id and callable(persist_peak):
                try:
                    stored_peak = persist_peak(ticker, peak_price, user_id=str(peak_user_id))
                    if stored_peak is not None:
                        peak_price = max(peak_price, float(stored_peak))
                except Exception as e_peak:
                    logger.warning(
                        "Could not persist peak price for %s/account %s: %s",
                        ticker, peak_user_id, e_peak,
                    )

            # 3. Nạp Bức Tranh Lớn đa phiên (TechnicalStructureSnapshot) & kiểm tra StopLossEngine (Phương án A)
            tech_structure = (
                pos.get("technical_structure")
                or (tick_info.get("technical_structure") if isinstance(tick_info, dict) else None)
            )
            structure_end_date = market_data_date_obj or (eval_dt.date() - timedelta(days=1))
            structure_date_str = str(structure_end_date)
            if tech_structure is None and is_near_close and self.market_data_repo:
                stale_keys = [k for k in self._structure_cache if k[1] != structure_date_str]
                for sk in stale_keys:
                    self._structure_cache.pop(sk, None)
                cache_key = (ticker, structure_date_str)
                if cache_key in self._structure_cache:
                    tech_structure = self._structure_cache[cache_key]
                else:
                    get_ohlcv_fn = getattr(self.market_data_repo, "get_ohlcv", None)
                    if callable(get_ohlcv_fn):
                        try:
                            hist_bars = get_ohlcv_fn(
                                ticker, end_date=structure_end_date, limit=220
                            )
                            if hist_bars and len(hist_bars) >= 10:
                                tech_structure = TechnicalStructureAnalyzer.analyze_ohlcv_bars(hist_bars)
                            self._structure_cache[cache_key] = tech_structure
                        except Exception as e_ts:
                            logger.debug("Could not hydrate technical structure for %s: %s", ticker, e_ts)
                            self._structure_cache[cache_key] = None

            session_candle = (
                (tick_info.get("session_candle") if isinstance(tick_info, dict) else None)
                or current_candle
            )
            if session_candle is None and is_near_close and self.market_data_repo:
                get_sc_fn = getattr(self.market_data_repo, "get_intraday_session_candle", None)
                if callable(get_sc_fn):
                    try:
                        hydrated_sc = get_sc_fn(ticker, eval_dt.date(), eval_dt)
                        if isinstance(hydrated_sc, dict) and float(hydrated_sc.get("close") or 0.0) > 0:
                            sc_high = max(float(hydrated_sc.get("high") or current_price), current_price)
                            sc_low_raw = float(hydrated_sc.get("low") or 0.0)
                            sc_low = min(sc_low_raw, current_price) if sc_low_raw > 0 else current_price
                            session_candle = {
                                **hydrated_sc,
                                "high": sc_high,
                                "low": sc_low,
                                "close": current_price,
                            }
                            peak_price = max(peak_price, sc_high)
                    except Exception as e_sc:
                        logger.debug("Could not hydrate intraday session candle for %s: %s", ticker, e_sc)

            daily_ma20_vol = float(
                (tick_info.get("daily_ma20_volume") if isinstance(tick_info, dict) else 0.0)
                or (tech_structure.ma20_volume if isinstance(tech_structure, TechnicalStructureSnapshot) else 0.0)
                or ma20_vol
            )
            min_remaining_weight = float(
                pos.get("min_remaining_weight")
                or event_data.get("min_remaining_weight", 0.04)
            )

            market_data = {
                "available_shares": available_shares,
                "peak_price": peak_price,
                "swing_low": swing_low,
                "holding_days": holding_days,
                "expected_timeline_days": expected_timeline,
                "is_floor_locked": is_floor_locked,
                "last_order_unfilled": last_order_unfilled,
                "current_candle": current_candle,
                "session_candle": session_candle,
                "ma20_volume": ma20_vol,
                "daily_ma20_volume": daily_ma20_vol,
                "technical_structure": tech_structure,
                "is_near_close": is_near_close,
                "min_remaining_weight": min_remaining_weight,
            }

            stop_order: Optional[StopLossOrder] = self.stop_loss_engine.check_position(
                ticker=ticker,
                quantity=total_quantity,
                entry_price=entry_price,
                current_price=current_price,
                nav=nav,
                market_data=market_data,
                available_shares=available_shares,
            )

            if (
                stop_order is not None
                and stop_order.rule_level in ("CONFIRMED_DISTRIBUTION", "TIME_STOP")
                and is_near_close
                and peak_user_id
            ):
                uid_key = str(peak_user_id)
                if uid_key not in same_day_sold_by_user:
                    get_sold_fn = getattr(self.repository, "get_same_day_sold_tickers", None)
                    same_day_sold_by_user[uid_key] = (
                        set(get_sold_fn(uid_key, eval_dt.date()))
                        if callable(get_sold_fn)
                        else set()
                    )
                if ticker in same_day_sold_by_user[uid_key]:
                    logger.info(
                        "[PositionMonitoringAgent] Suppressing duplicate same-day partial exit (%s) for %s on %s",
                        stop_order.rule_level,
                        ticker,
                        eval_dt.date(),
                    )
                    stop_order = None

            pnl_vnd = (current_price - entry_price) * total_quantity
            pnl_pct = (current_price - entry_price) / entry_price * 100.0 if entry_price > 0 else 0.0
            pnl_nav_pct = pnl_vnd / nav * 100.0 if nav > 0 else 0.0

            # 4. Phân loại trạng thái sức khỏe vị thế & Lệnh phòng thủ
            if stop_order:
                if stop_order.suggested_action == "WAIT_T25_SETTLEMENT":
                    health_status = "CRITICAL_T25_LOCKED"
                elif stop_order.suggested_action == "FLOOR_LOCK_RESET":
                    health_status = "FLOOR_LOCK_UNFILLED"
                elif stop_order.rule_level in ("HARD_STOP", "CONFIRMED_CAPITAL_STOP"):
                    health_status = "CRITICAL_STOP_LOSS"
                elif stop_order.rule_level == "STRUCTURAL_BREAKDOWN":
                    health_status = "STRUCTURAL_BREAKDOWN"
                elif stop_order.rule_level == "CONFIRMED_DISTRIBUTION":
                    health_status = "CONFIRMED_DISTRIBUTION"
                else:
                    health_status = "STOP_LOSS_WARNING"

                if stop_order.quantity > 0:
                    order_id = str(uuid.uuid4())
                    stop_loss_payload = {
                        "stop_order_id": order_id,
                        "ticker": ticker,
                        "action": "SELL",
                        "side": "SELL",
                        "quantity": stop_order.quantity,
                        "shares": stop_order.quantity,
                        "approved_shares": stop_order.quantity,
                        "price": current_price,
                        "target_price": current_price,
                        "decision_price": current_price,
                        "available_shares": available_shares,
                        "locked_t25_shares": locked_t25_shares,
                        "urgency": stop_order.urgency,
                        "rule_level": stop_order.rule_level,
                        "reason": stop_order.reason,
                        "suggested_action": stop_order.suggested_action,
                        "account_id": str(peak_user_id) if peak_user_id is not None else None,
                        "triggered_price": current_price,
                        "entry_price": entry_price,
                        "peak_price": peak_price,
                        "current_pnl_pct": round(pnl_pct, 2),
                        "current_pnl_nav_pct": round(pnl_nav_pct, 2),
                        "decision_context": {
                            "source_agent": "position_monitoring",
                            "stop_event_id": order_id,
                            "account_id": str(peak_user_id) if peak_user_id is not None else None,
                            "rule_level": stop_order.rule_level,
                            "reason": stop_order.reason,
                            "suggested_action": stop_order.suggested_action,
                            "urgency": stop_order.urgency,
                            "entry_price": entry_price,
                            "current_price": current_price,
                            "peak_price": peak_price,
                            "current_pnl_pct": round(pnl_pct, 2),
                            "current_pnl_nav_pct": round(pnl_nav_pct, 2),
                            "available_shares": available_shares,
                            "locked_t25_shares": locked_t25_shares,
                            "holding_days": holding_days,
                            "swing_low_price": swing_low,
                            "session_candle": session_candle,
                            "daily_ma20_volume": daily_ma20_vol,
                            "technical_structure": (
                                tech_structure.to_dict()
                                if isinstance(tech_structure, TechnicalStructureSnapshot)
                                else tech_structure
                            ),
                        },
                        "bypass_portfolio_agent": True,
                        "target_execution": "EXECUTION_AGENT_DIRECT_ROUTE",
                        "failsafe_override": failsafe_active,
                    }
                    stop_loss_orders.append(stop_loss_payload)
            else:
                health_status = "HEALTHY" if pnl_pct >= 0 else "WARNING"

            # 5. Giám sát Luận điểm đầu tư (Thesis Invalidation Watchdog) với SLA 14:00
            for inv in invalidation_events:
                if inv.get("ticker", "").upper() == ticker:
                    portfolio_resolved = bool(
                        inv.get("portfolio_approved", False) or inv.get("portfolio_resolved", False)
                    )

                    if is_past_14h and not portfolio_resolved:
                        # Đã qua 14:00 mà Portfolio Agent chưa phản hồi -> Buộc kích hoạt lệnh thoát trước ATC
                        if available_shares > 0:
                            sell_qty = self.stop_loss_engine.round_hose_lot(available_shares)
                            order_id = str(uuid.uuid4())
                            exit_reason = (
                                f"SLA 14:00 Vi phạm: Luận điểm đầu tư {ticker} bị Invalidation và quá 14:00 "
                                "không có phản hồi từ Portfolio Agent. Buộc bán khẩn cấp trước phiên ATC."
                            )
                            inval_order = {
                                "stop_order_id": order_id,
                                "ticker": ticker,
                                "action": "SELL",
                                "side": "SELL",
                                "quantity": sell_qty,
                                "shares": sell_qty,
                                "approved_shares": sell_qty,
                                "price": current_price,
                                "target_price": current_price,
                                "decision_price": current_price,
                                "available_shares": available_shares,
                                "locked_t25_shares": locked_t25_shares,
                                "urgency": "EMERGENCY",
                                "rule_level": "THESIS_INVALIDATION_AUTO_EXIT",
                                "reason": exit_reason,
                                "suggested_action": "AUTO_EXIT_INVALIDATED_THESIS",
                                "account_id": str(peak_user_id) if peak_user_id is not None else None,
                                "entry_price": entry_price,
                                "triggered_price": current_price,
                                "peak_price": peak_price,
                                "current_pnl_pct": round(pnl_pct, 2),
                                "current_pnl_nav_pct": round(pnl_nav_pct, 2),
                                "decision_context": {
                                    "source_agent": "position_monitoring",
                                    "stop_event_id": order_id,
                                    "account_id": str(peak_user_id) if peak_user_id is not None else None,
                                    "rule_level": "THESIS_INVALIDATION_AUTO_EXIT",
                                    "reason": exit_reason,
                                    "invalidation_event_type": inv.get("event_type", "CATALYST_FAILED"),
                                    "invalidation_reason": inv.get("reason", "Luận điểm đầu tư bị phá vỡ"),
                                    "suggested_action": "AUTO_EXIT_INVALIDATED_THESIS",
                                    "urgency": "EMERGENCY",
                                    "entry_price": entry_price,
                                    "current_price": current_price,
                                    "peak_price": peak_price,
                                    "current_pnl_pct": round(pnl_pct, 2),
                                    "current_pnl_nav_pct": round(pnl_nav_pct, 2),
                                    "available_shares": available_shares,
                                    "locked_t25_shares": locked_t25_shares,
                                    "holding_days": holding_days,
                                    "swing_low_price": swing_low,
                                    "current_candle": current_candle,
                                    "ma20_volume": ma20_vol,
                                },
                                "bypass_portfolio_agent": True,
                                "target_execution": "EXECUTION_AGENT_DIRECT_ROUTE",
                                "failsafe_override": failsafe_active,
                            }
                            stop_loss_orders.append(inval_order)
                            health_status = "CRITICAL_THESIS_AUTO_EXIT"
                        else:
                            health_status = "THESIS_INVALIDATED_T25_LOCKED"


                        invalidation_alerts.append({
                            "ticker": ticker,
                            "event_type": inv.get("event_type", "CATALYST_FAILED"),
                            "reason": inv.get("reason", "Luận điểm đầu tư bị phá vỡ"),
                            "action_taken": "AUTO_EXIT_TRIGGERED_PAST_14H",
                            "deadline": "14:00:00",
                            "is_past_14h": True,
                        })
                    else:
                        # Trước 14:00: Cảnh báo khẩn cấp lên Portfolio Agent
                        if not health_status.startswith("CRITICAL"):
                            health_status = "THESIS_INVALIDATED_ESCALATED"
                        invalidation_alerts.append({
                            "ticker": ticker,
                            "event_type": inv.get("event_type", "CATALYST_FAILED"),
                            "reason": inv.get("reason", "Luận điểm đầu tư bị phá vỡ"),
                            "action_required": "ESCALATE_PORTFOLIO_CONFIRMATION",
                            "deadline": "14:00:00",
                            "is_past_14h": False,
                        })

            monitored_positions.append({
                "ticker": ticker,
                "quantity": total_quantity,
                "available_shares": available_shares,
                "locked_t25_shares": locked_t25_shares,
                "entry_price": entry_price,
                "current_price": current_price,
                "peak_price": peak_price,
                "unrealized_pnl_vnd": round(pnl_vnd, 2),
                "unrealized_pnl_pct": round(pnl_pct, 2),
                "unrealized_pnl_nav_pct": round(pnl_nav_pct, 2),
                "health_status": health_status,
                "holding_days": holding_days,
            })

        # 6. TỰ ĐỘNG DISPATCH LỆNH CẮT LỖ / CƠ CẤU CUỐI PHIÊN SANG AGENT-08 (TRADE EXECUTION AGENT)
        dispatch_results = []
        if auto_dispatch and stop_loss_orders:
            for order in stop_loss_orders:
                if order.get("urgency") in ("EMERGENCY", "HIGH", "MEDIUM") and order.get("quantity", 0) > 0:
                    try:
                        from app.core.registry import AgentRegistry
                        exec_res = await AgentRegistry.dispatch("trade_execution", {
                            "order_instruction": order,
                            "failsafe_active": failsafe_active,
                            "failsafe_override": True,
                            **({"broker_heartbeat": event_data["broker_heartbeat"]} if event_data.get("broker_heartbeat") else {}),
                        })
                        response = exec_res.get("result", {}).get("data", {})
                        order["execution_response"] = response
                        status = str(response.get("status", "UNKNOWN"))
                        order["dispatch_status"] = (
                            "EXECUTED_BY_AGENT_08" if status == "EXECUTED" else
                            "PARTIALLY_EXECUTED_BY_AGENT_08" if status == "PARTIALLY_EXECUTED" else
                            status
                        )
                        dispatch_results.append(response)
                        logger.info(
                            "[PositionMonitoringAgent] Agent-08 response for %s: %s",
                            order["ticker"], status,
                        )
                    except Exception as e_dispatch:
                        logger.error(f"[PositionMonitoringAgent] Lỗi khi dispatch lệnh sang Agent-08: {e_dispatch}")
                        order["dispatch_status"] = f"DISPATCH_ERROR: {e_dispatch}"

        # 7. GHI NHẬN PERSISTENCE VÀO CSDL (TABLES NGHIỆP VỤ — KHÔNG GHI ĐÈ LIVE HEALTH TICKS KHI REPLAY)
        if not is_replay:
            self._persist_health_ticks(monitored_positions)
        if stop_loss_orders:
            self._persist_stop_loss_events(
                stop_loss_orders,
                triggered_at=eval_dt if is_replay else None,
            )

        # Cung cấp các trường top-level để BaseAgent ghi đúng vào log_position_monitoring
        first_pos = monitored_positions[0] if monitored_positions else {}
        avg_pnl = (
            round(sum(p.get("unrealized_pnl_pct", 0.0) for p in monitored_positions) / len(monitored_positions), 2)
            if monitored_positions
            else 0.0
        )
        single_or_multi_ticker = (
            first_pos.get("ticker", "PORTFOLIO")
            if len(monitored_positions) <= 1
            else [p["ticker"] for p in monitored_positions]
        )

        output_data = {
            "monitored_at": eval_dt.isoformat(),
            "nav": nav,
            "ticker": single_or_multi_ticker,
            "pnl_pct": avg_pnl,
            "stop_loss_triggered": len(stop_loss_orders) > 0,
            "thesis_invalidated": any(
                p.get("health_status", "").startswith("THESIS_INVALIDATED")
                or p.get("health_status", "").startswith("CRITICAL_THESIS")
                for p in monitored_positions
            ),
            "failsafe_active": failsafe_active,
            "failsafe_mode": "DEFENSIVE_SELL_ENABLED_BUY_BLOCKED" if failsafe_active else "NORMAL",
            "monitored_count": len(monitored_positions),
            "positions_health": monitored_positions,
            "stop_loss_orders": stop_loss_orders,
            "dispatch_results": dispatch_results,
            "invalidation_alerts": invalidation_alerts,
            "has_emergency_orders": any(
                o.get("urgency") in ["EMERGENCY", "HIGH"] for o in stop_loss_orders
            ),
        }

        trace = {
            "stop_loss_engine": self.stop_loss_engine.__class__.__name__,
            "total_positions_checked": len(positions_raw),
            "emergency_triggers_count": len(stop_loss_orders),
            "thesis_invalidations_count": len(invalidation_alerts),
            "auto_dispatched_count": len(dispatch_results),
            "failsafe_active": failsafe_active,
            "is_past_14h": is_past_14h,
        }

        # 7.5 BẮN SỰ KIỆN LÊN RABBITMQ EVENT BUS
        try:
            from app.core.event_topics import EventTopics
            if stop_loss_orders:
                for slo in stop_loss_orders:
                    await self.publish_event(
                        topic=EventTopics.STOP_LOSS_EMERGENCY,
                        payload={
                            "ticker": slo.get("ticker"),
                            "action": slo.get("action", "SELL"),
                            "urgency": slo.get("urgency", "EMERGENCY"),
                            "rule_level": slo.get("rule_level"),
                            "quantity": slo.get("quantity", 0),
                            "price": slo.get("price"),
                            "reason": slo.get("reason"),
                            "current_pnl_pct": slo.get("current_pnl_pct"),
                            "current_pnl_nav_pct": slo.get("current_pnl_nav_pct"),
                            "monitored_at": eval_dt.isoformat(),
                        },
                    )
            await self.publish_event(
                topic=EventTopics.POSITION_HEALTH_TICK,
                payload={
                    "monitored_at": eval_dt.isoformat(),
                    "monitored_count": len(monitored_positions),
                    "stop_loss_triggered": len(stop_loss_orders) > 0,
                    "avg_pnl_pct": avg_pnl,
                    "failsafe_active": failsafe_active,
                },
            )
        except Exception as e_ev:
            logger.warning(f"[PositionMonitoringAgent] Lỗi bắn sự kiện RabbitMQ: {e_ev}")

        return {"data": output_data, "trace": trace}
