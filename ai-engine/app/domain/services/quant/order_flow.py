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
SIDE_DIAG_REDIS_PREFIX: str = "order_flow:side_diag"
SIDE_DIAG_TTL_SECONDS: int = 14 * 86400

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
    """Thread-safe intraday active buy/sell volume accumulator for DNSE `TradeExtra` ticks.

    Persists additive deltas to `daily_order_flow` so midday process restarts never lose
    previously flushed intraday volume, and maintains a bid/ask aggressor confusion matrix
    flushed periodically to Redis (`order_flow:side_diag:{YYYY-MM-DD}`) to verify DNSE
    `TradeExtra.side` polarity against live orderbooks.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._flush_lock = threading.Lock()
        self._session_date: date | None = None
        self._generation: int = 0
        self._buckets: dict[str, dict[str, float]] = {}
        self._flushed: dict[str, dict[str, float]] = {}
        self._side_diag: dict[str, int] = {}
        self._side_diag_flushed: dict[str, int] = {}

    @staticmethod
    def _empty_bucket() -> dict[str, float]:
        return {
            "buy_active_vol": 0,
            "sell_active_vol": 0,
            "unknown_vol": 0,
            "buy_active_val": 0.0,
            "sell_active_val": 0.0,
        }

    def record(
        self,
        symbol: str,
        quantity: int,
        price_vnd: float,
        raw_side: Any,
        trade_date: date,
        best_bid: float | None = None,
        best_ask: float | None = None,
    ) -> SideLabel:
        """Record a single matched tick into the intraday active buy/sell/unknown bucket."""
        sym = str(symbol or "").strip().upper()
        qty = max(0, int(quantity or 0))
        if not sym or qty <= 0:
            return "unknown"

        side = classify_order_flow_side(raw_side)
        px = max(0.0, float(price_vnd or 0.0))
        val = float(qty) * px

        aggressor: str | None = None
        if px > 0 and best_bid is not None and best_ask is not None and best_bid > 0 and best_ask > 0:
            if best_bid >= best_ask:
                aggressor = "ambiguous"
            elif px >= best_ask:
                aggressor = "buy"
            elif px <= best_bid:
                aggressor = "sell"
            else:
                aggressor = "mid"

        with self._lock:
            if self._session_date is not None:
                if trade_date < self._session_date:
                    # Ignore stale out-of-order prior-session ticks so intraday buckets are never wiped
                    return "unknown"
                if trade_date > self._session_date:
                    self._buckets.clear()
                    self._flushed.clear()
                    self._side_diag.clear()
                    self._side_diag_flushed.clear()
                    self._generation += 1
            self._session_date = trade_date
            bucket = self._buckets.setdefault(sym, self._empty_bucket())
            if side == "buy":
                bucket["buy_active_vol"] += qty
                bucket["buy_active_val"] += val
            elif side == "sell":
                bucket["sell_active_vol"] += qty
                bucket["sell_active_val"] += val
            else:
                bucket["unknown_vol"] += qty

            if aggressor is not None:
                diag_key = f"{side}|{aggressor}"
                self._side_diag[diag_key] = self._side_diag.get(diag_key, 0) + qty
        return side

    def snapshot_rows(self) -> tuple[date | None, list[tuple[Any, ...]]]:
        """Return `(session_date, rows)` with cumulative in-memory totals for the current session."""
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

    def _pending_delta_rows(
        self,
    ) -> tuple[date | None, int, list[tuple[Any, ...]], dict[str, dict[str, float]]]:
        with self._lock:
            gen = self._generation
            if self._session_date is None or not self._buckets:
                return self._session_date, gen, [], {}
            rows: list[tuple[Any, ...]] = []
            deltas: dict[str, dict[str, float]] = {}
            for sym, b in sorted(self._buckets.items()):
                flushed = self._flushed.get(sym, self._empty_bucket())
                d_buy_vol = max(0, int(b["buy_active_vol"]) - int(flushed["buy_active_vol"]))
                d_sell_vol = max(0, int(b["sell_active_vol"]) - int(flushed["sell_active_vol"]))
                d_unk_vol = max(0, int(b["unknown_vol"]) - int(flushed["unknown_vol"]))
                d_buy_val = max(0.0, float(b["buy_active_val"]) - float(flushed["buy_active_val"]))
                d_sell_val = max(0.0, float(b["sell_active_val"]) - float(flushed["sell_active_val"]))
                if d_buy_vol > 0 or d_sell_vol > 0 or d_unk_vol > 0:
                    rows.append(
                        (
                            sym,
                            self._session_date,
                            d_buy_vol,
                            d_sell_vol,
                            d_unk_vol,
                            d_buy_val,
                            d_sell_val,
                            "dnse_trade_extra",
                        )
                    )
                    deltas[sym] = {
                        "buy_active_vol": d_buy_vol,
                        "sell_active_vol": d_sell_vol,
                        "unknown_vol": d_unk_vol,
                        "buy_active_val": d_buy_val,
                        "sell_active_val": d_sell_val,
                    }
            return self._session_date, gen, rows, deltas

    def clear(self) -> None:
        with self._lock:
            self._buckets.clear()
            self._flushed.clear()
            self._side_diag.clear()
            self._side_diag_flushed.clear()
            self._session_date = None
            self._generation += 1

    def flush_to_db(self) -> int:
        """Persist unflushed intraday order-flow deltas additively into PostgreSQL `daily_order_flow`."""
        with self._flush_lock:
            session_date, gen, rows, deltas = self._pending_delta_rows()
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
                        buy_active_vol = daily_order_flow.buy_active_vol + EXCLUDED.buy_active_vol,
                        sell_active_vol = daily_order_flow.sell_active_vol + EXCLUDED.sell_active_vol,
                        unknown_vol = daily_order_flow.unknown_vol + EXCLUDED.unknown_vol,
                        buy_active_val = daily_order_flow.buy_active_val + EXCLUDED.buy_active_val,
                        sell_active_val = daily_order_flow.sell_active_val + EXCLUDED.sell_active_val,
                        source = EXCLUDED.source,
                        updated_at = NOW()
                    """,
                    rows,
                    template="(%s, %s, %s, %s, %s, %s, %s, %s, NOW())",
                    page_size=500,
                )
                conn.commit()
            except Exception:
                conn.rollback()
                raise
            finally:
                cur.close()
                conn.close()

            # Advance flushed watermark ONLY if generation and session_date still match (ABA-safe)
            with self._lock:
                if self._generation == gen and self._session_date == session_date:
                    for sym, d in deltas.items():
                        flushed = self._flushed.setdefault(sym, self._empty_bucket())
                        flushed["buy_active_vol"] += d["buy_active_vol"]
                        flushed["sell_active_vol"] += d["sell_active_vol"]
                        flushed["unknown_vol"] += d["unknown_vol"]
                        flushed["buy_active_val"] += d["buy_active_val"]
                        flushed["sell_active_val"] += d["sell_active_val"]
            return len(rows)

    def flush_side_diag_to_redis(self, redis_client: Any = None) -> int:
        """Flush incremental bid/ask aggressor diagnostic counts via Redis pipeline HINCRBY."""
        with self._flush_lock:
            with self._lock:
                gen = self._generation
                session_date = self._session_date
                diag_deltas = {
                    field: count - self._side_diag_flushed.get(field, 0)
                    for field, count in self._side_diag.items()
                    if count > self._side_diag_flushed.get(field, 0)
                }
            if session_date is None or not diag_deltas:
                return 0

            client = redis_client
            if client is None:
                from app.infrastructure.external_api.dnse.redis_pub import get_redis

                client = get_redis()

            redis_key = f"{SIDE_DIAG_REDIS_PREFIX}:{session_date.isoformat()}"
            pipe = client.pipeline()
            for field, delta in sorted(diag_deltas.items()):
                pipe.hincrby(redis_key, field, int(delta))
            pipe.expire(redis_key, SIDE_DIAG_TTL_SECONDS)
            pipe.execute()

            with self._lock:
                if self._generation == gen and self._session_date == session_date:
                    for field, delta in diag_deltas.items():
                        self._side_diag_flushed[field] = self._side_diag_flushed.get(field, 0) + delta
            return len(diag_deltas)
