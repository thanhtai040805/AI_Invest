"""P4: Real Active Order-Flow Accumulator & 42-Session Buyforce (`buyforce_42d`).

Processes DNSE WebSocket `TradeExtra` messages (`side`, `quantity`, `price`) into
daily active buy/sell/unknown volume buckets persisted to `daily_order_flow`.

Maturity gate:
- `buyforce_42d = SUM(buy_active_vol) / SUM(sell_active_vol) * 100` (can exceed 100%).
- Activated ONLY after >= 42 trading sessions of real order flow have been accumulated
  for a symbol; before 42 sessions, callers remain on `'ohlc_bvc_mfi_estimate'`.
"""

from __future__ import annotations

import logging
import threading
from datetime import date
from typing import Any, Literal

from psycopg2.extras import execute_values

logger = logging.getLogger(__name__)

BUYFORCE_ORDER_FLOW_MIN_SESSIONS: int = 42
BUYFORCE_ORDER_FLOW_MAX_CAP: float = 500.0

SideLabel = Literal["buy", "sell", "unknown"]


def classify_order_flow_side(raw_side: Any) -> SideLabel:
    """Normalize DNSE `TradeExtra.side` / `matchType` values into `'buy' | 'sell' | 'unknown'`."""
    if raw_side is None or isinstance(raw_side, bool):
        return "unknown"
    if isinstance(raw_side, (int, float)):
        code = int(raw_side)
        if code == 1:
            return "buy"
        if code == 2:
            return "sell"
        return "unknown"
    text = str(raw_side).strip().upper()
    if text in {"1", "B", "BUY", "SIDE_BUY", "MUA", "ACTIVE_BUY"}:
        return "buy"
    if text in {"2", "S", "SELL", "SIDE_SELL", "BAN", "ACTIVE_SELL"}:
        return "sell"
    return "unknown"


def compute_buyforce_42d(
    daily_rows: list[dict[str, Any]],
    min_sessions: int = BUYFORCE_ORDER_FLOW_MIN_SESSIONS,
) -> dict[str, Any]:
    """Compute 42-session active buy/sell ratio (%) once maturity gate is satisfied."""
    valid = [
        r
        for r in (daily_rows or [])
        if int(r.get("buy_active_vol") or 0) + int(r.get("sell_active_vol") or 0) > 0
    ]
    recent = valid[-min_sessions:] if len(valid) > min_sessions else valid
    sessions = len(recent)
    buy_sum = sum(max(0, int(r.get("buy_active_vol") or 0)) for r in recent)
    sell_sum = sum(max(0, int(r.get("sell_active_vol") or 0)) for r in recent)

    if sessions < min_sessions or sell_sum <= 0:
        return {
            "buyforce_42d": None,
            "method": "ohlc_bvc_mfi_estimate",
            "sessions_available": sessions,
            "sessions_required": min_sessions,
            "mature": False,
        }

    ratio = min(BUYFORCE_ORDER_FLOW_MAX_CAP, (buy_sum / sell_sum) * 100.0)
    return {
        "buyforce_42d": round(ratio, 2),
        "method": "order_flow_42d",
        "sessions_available": sessions,
        "sessions_required": min_sessions,
        "mature": True,
    }


class OrderFlowAccumulator:
    """Thread-safe intraday active buy/sell volume accumulator for DNSE `TradeExtra` ticks."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._session_date: date | None = None
        self._buckets: dict[str, dict[str, float]] = {}

    def record(
        self,
        symbol: str,
        quantity: int,
        price_vnd: float,
        raw_side: Any,
        trade_date: date,
    ) -> SideLabel:
        """Record a single matched tick into the intraday active buy/sell/unknown bucket."""
        sym = str(symbol or "").strip().upper()
        qty = max(0, int(quantity or 0))
        if not sym or qty <= 0:
            return "unknown"

        side = classify_order_flow_side(raw_side)
        val = float(qty) * max(0.0, float(price_vnd or 0.0))

        with self._lock:
            if self._session_date is not None and self._session_date != trade_date:
                self._buckets.clear()
            self._session_date = trade_date
            bucket = self._buckets.setdefault(
                sym,
                {
                    "buy_active_vol": 0,
                    "sell_active_vol": 0,
                    "unknown_vol": 0,
                    "buy_active_val": 0.0,
                    "sell_active_val": 0.0,
                },
            )
            if side == "buy":
                bucket["buy_active_vol"] += qty
                bucket["buy_active_val"] += val
            elif side == "sell":
                bucket["sell_active_vol"] += qty
                bucket["sell_active_val"] += val
            else:
                bucket["unknown_vol"] += qty
        return side

    def snapshot_rows(self) -> tuple[date | None, list[tuple[Any, ...]]]:
        """Return `(session_date, rows)` suitable for `daily_order_flow` upsert."""
        with self._lock:
            if self._session_date is None or not self._buckets:
                return self._session_date, []
            rows = [
                (
                    sym,
                    self._session_date,
                    int(b["buy_active_vol"]),
                    int(b["sell_active_vol"]),
                    int(b["unknown_vol"]),
                    float(b["buy_active_val"]),
                    float(b["sell_active_val"]),
                    "dnse_trade_extra",
                )
                for sym, b in sorted(self._buckets.items())
            ]
            return self._session_date, rows

    def clear(self) -> None:
        with self._lock:
            self._buckets.clear()
            self._session_date = None

    def flush_to_db(self) -> int:
        """Idempotently upsert intraday order-flow totals into PostgreSQL `daily_order_flow`."""
        session_date, rows = self.snapshot_rows()
        if session_date is None or not rows:
            return 0

        from app.infrastructure.database.connection import get_raw_connection

        conn = get_raw_connection()
        cur = conn.cursor()
        try:
            execute_values(
                cur,
                """
                INSERT INTO daily_order_flow (
                    symbol, date, buy_active_vol, sell_active_vol, unknown_vol,
                    buy_active_val, sell_active_val, source, updated_at
                )
                VALUES %s
                ON CONFLICT (symbol, date) DO UPDATE SET
                    buy_active_vol = GREATEST(daily_order_flow.buy_active_vol, EXCLUDED.buy_active_vol),
                    sell_active_vol = GREATEST(daily_order_flow.sell_active_vol, EXCLUDED.sell_active_vol),
                    unknown_vol = GREATEST(daily_order_flow.unknown_vol, EXCLUDED.unknown_vol),
                    buy_active_val = GREATEST(daily_order_flow.buy_active_val, EXCLUDED.buy_active_val),
                    sell_active_val = GREATEST(daily_order_flow.sell_active_val, EXCLUDED.sell_active_val),
                    source = EXCLUDED.source,
                    updated_at = NOW()
                """,
                rows,
                template="(%s, %s, %s, %s, %s, %s, %s, %s, NOW())",
                page_size=500,
            )
            conn.commit()
            return len(rows)
        except Exception:
            conn.rollback()
            raise
        finally:
            cur.close()
            conn.close()
