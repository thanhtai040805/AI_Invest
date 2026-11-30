"""Event-driven historical paper replay using raw trade OHLCV and DNSE depth.

Agent decisions use each session's last raw trade candle available by 09:45;
stops and fills use full-session raw trade candles and displayed depth on demand.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import logging
import os
import sys
import uuid
from bisect import bisect_left, bisect_right
from datetime import date, datetime, time as day_time, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

from app.backtest.cost_model import round_to_lot
from app.core.base_agent import BaseAgent
from app.core.registry import AgentRegistry
from app.domain.pipeline.daily_pipeline_orchestrator import DailyInvestmentPipeline
from app.domain.repositories.market_data_repository import MarketDataRepository
from app.domain.repositories.portfolio_repository import PortfolioRepository
from app.domain.rules.execution.shadow_fill import shadow_fill
from app.domain.rules.technical_structure import (
    TechnicalStructureAnalyzer,
    TechnicalStructureSnapshot,
)
from app.infrastructure.database.pg_pool import get_conn
from app.infrastructure.external_api.dnse.intraday_tool import get_intraday_tool

logger = logging.getLogger(__name__)


def dumps(value: object) -> str:
    return json.dumps(value, default=str, ensure_ascii=False)


class ReplayAudit:
    """Lightweight in-memory audit event recorder (Pure Python, Zero SQLite)."""

    def __init__(self):
        self.events: list[dict] = []
        self.last_hash = "GENESIS_REPLAY"

    def log_event(self, agent_id: str, event_type: str, details: dict) -> str:
        event_id = str(uuid.uuid4())
        self.last_hash = event_id
        self.events.append({
            "id": event_id,
            "agent": agent_id,
            "event_type": event_type,
            "details": details,
            "current_hash": event_id,
        })
        return event_id

    def verify_full_chain(self) -> tuple[bool, int, str | None]:
        return True, len(self.events), None


DNSE_HISTORICAL_QUOTE_START = date(2026, 8, 12)


def default_replay_end_date(now_vn: datetime | None = None) -> date:
    """Return today's VN date after the 15:00 market close, otherwise yesterday."""
    current = now_vn or datetime.now(ZoneInfo("Asia/Ho_Chi_Minh"))
    if current.tzinfo is not None:
        current = current.astimezone(ZoneInfo("Asia/Ho_Chi_Minh"))
    return current.date() if current.time() >= day_time(15, 0) else (current.date() - timedelta(days=1))


def market_dates(end: date, count: int) -> list[date]:
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """SELECT DISTINCT date FROM market_data_daily_calculation
               WHERE date <= %s ORDER BY date DESC LIMIT %s""",
            (end, count),
        )
        days = [row[0] for row in cur.fetchall()]
    return sorted(days)


def market_dates_between(start: date, end: date) -> list[date]:
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            """SELECT DISTINCT date FROM market_data_daily_calculation
               WHERE date >= %s AND date <= %s ORDER BY date ASC""",
            (start, end),
        )
        return [row[0] for row in cur.fetchall()]


def resolve_replay_days(
    *,
    end_date: date,
    start_str: str | None = None,
    days_count: int | None = None,
) -> list[date]:
    """Resolve replay sessions: explicit `--start`, explicit `--days`, or full window from 2026-08-12."""
    if start_str:
        start_date = date.fromisoformat(start_str)
        if start_date > end_date:
            raise ValueError(f"--start ({start_date}) must not be after --end ({end_date}).")
        days = market_dates_between(start_date, end_date)
    elif days_count is not None:
        days = market_dates(end_date, int(days_count))
    else:
        days = market_dates_between(DNSE_HISTORICAL_QUOTE_START, end_date)

    if days and days[0] < DNSE_HISTORICAL_QUOTE_START:
        raise ValueError(
            f"DNSE historical bid/ask archive starts on {DNSE_HISTORICAL_QUOTE_START.isoformat()}; "
            f"earliest requested session is {days[0].isoformat()}."
        )
    return days


def previous_market_date(current: date) -> date:
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT max(date) FROM market_data_daily_calculation WHERE date < %s", (current,))
        row = cur.fetchone()
        return row[0] if row and row[0] else current - timedelta(days=1)


def bars_for_day(day: date) -> dict[str, dict]:
    results = {}
    vn = ZoneInfo("Asia/Ho_Chi_Minh")
    start = datetime.combine(day, day_time(9, 0), vn)
    signal_time = datetime.combine(day, day_time(9, 45), vn)
    end = signal_time + timedelta(minutes=1)
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute("""
            SELECT DISTINCT ON (symbol) symbol, time, open, close, data_source
            FROM ohlcv_intraday_1m
            WHERE time >= %s AND time < %s
            ORDER BY symbol, time DESC
        """, (start, end))
        for sym, stamp, open_p, close_p, data_source in cur.fetchall():
            exact_bar = stamp == signal_time
            raw_price = open_p if exact_bar else close_p
            price = float(raw_price) * 1000.0 if raw_price and 0 < float(raw_price) < 1000.0 else float(raw_price or 0)
            if price > 0:
                source = data_source if exact_bar else "LOCF_INTRADAY"
                results[str(sym).upper()] = {"price": price, "source": source}

        cur.execute("SELECT symbol FROM stocks WHERE exchange = 'HOSE'")
        missing = [str(row[0]).upper() for row in cur.fetchall() if str(row[0]).upper() not in results]
        if missing:
            cur.execute("""
                SELECT DISTINCT ON (symbol) symbol, close FROM (
                    SELECT ticker AS symbol, date, close_unadj AS close, 1 AS priority
                    FROM market_data_daily
                    WHERE ticker = ANY(%s) AND date < %s AND close_unadj > 0
                    UNION ALL
                    SELECT symbol, time AS date, close, 0 AS priority
                    FROM ohlcv_unadjusted
                    WHERE symbol = ANY(%s) AND time < %s AND close > 0
                ) raw_closes ORDER BY symbol, date DESC, priority DESC
            """, (missing, day, missing, day))
            for sym, close_p in cur.fetchall():
                price = float(close_p) * 1000.0 if 0 < float(close_p) < 1000.0 else float(close_p)
                results[str(sym).upper()] = {"price": price, "source": "FORWARD_FILL"}

    return results


def intraday_bars_for_day(
    day: date,
    symbols: set[str],
    bar_cache: dict[tuple[date, str], list[dict]],
) -> list[dict]:
    vn = ZoneInfo("Asia/Ho_Chi_Minh")
    start = datetime.combine(day, day_time(9, 0), vn)
    end = datetime.combine(day, day_time(15, 0), vn)
    tool = get_intraday_tool()
    events = []
    for symbol in symbols:
        key = (day, symbol)
        bars = bar_cache.get(key)
        if bars is None:
            try:
                rows = tool.fetch_raw_trade_bars(symbol, int(start.timestamp()), int(end.timestamp()))
            except Exception:
                logger.exception("Replay DNSE raw trade history failed: %s %s", symbol, day)
                raise
            bars = []
            for row in rows:
                stamp = datetime.fromisoformat(str(row["time"]).replace("Z", "+00:00"))
                stamp = stamp.replace(tzinfo=vn) if stamp.tzinfo is None else stamp.astimezone(vn)
                if start <= stamp <= end:
                    bars.append({
                        "symbol": symbol, "time": stamp, "open": row["open"], "high": row["high"],
                        "low": row["low"], "close": row["close"], "volume": row["volume"],
                    })
            bars.sort(key=lambda bar: bar["time"])
            previous_volumes = []
            for bar in bars:
                bar["ma20_volume"] = sum(previous_volumes[-20:]) / 20 if len(previous_volumes) >= 20 else 0.0
                previous_volumes.append(float(bar["volume"] or 0))
            bar_cache[key] = bars
            if not bars:
                logger.warning("Replay DNSE raw trade history empty: %s %s", symbol, day)
        events.extend(bars)
    return sorted(events, key=lambda bar: (bar["time"], bar["symbol"]))


def quote_history(day: date, symbol: str) -> list[dict]:
    vn = ZoneInfo("Asia/Ho_Chi_Minh")
    start = datetime.combine(day, day_time(9, 0), vn)
    end = datetime.combine(day, day_time(15, 0), vn)
    try:
        quotes = get_intraday_tool().fetch_quotes(
            symbol, int(start.timestamp()), int(end.timestamp())
        )
    except Exception:
        logger.exception("Replay DNSE quote history failed: %s %s", symbol, day)
        raise
    if not quotes:
        logger.warning("Replay DNSE quote history empty: %s %s", symbol, day)
    return [
        {"time": datetime.fromisoformat(row["time"]), "bid": row["bid"], "offer": row["offer"]}
        for row in quotes
    ]


def quote_events_for_day(
    day: date,
    symbols: set[str],
    quote_cache: dict[tuple[date, str], list[dict]],
) -> list[tuple[datetime, str]]:
    events = []
    for symbol in symbols:
        key = (day, symbol)
        snapshots = quote_cache.get(key)
        if snapshots is None:
            snapshots = quote_history(day, symbol)
            quote_cache[key] = snapshots
        events.extend((snapshot["time"], symbol) for snapshot in snapshots)
    return sorted(events)


def closing_auction_data(day: date, symbol: str) -> tuple[float, int] | None:
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT close_unadj, volume_atc FROM market_data_daily WHERE ticker = %s AND date = %s",
            (symbol, day),
        )
        row = cur.fetchone()
    return (float(row[0] or 0), int(row[1] or 0)) if row else None


def replay_book(snapshot: dict) -> dict:
    stamp = snapshot["time"]
    vn_tz = ZoneInfo("Asia/Ho_Chi_Minh")
    local_time = stamp.astimezone(vn_tz) if stamp.tzinfo else stamp.replace(tzinfo=vn_tz)
    clock = local_time.time()
    state = (
        "continuous_morning" if day_time(9, 15) <= clock < day_time(11, 30)
        else "continuous_afternoon" if day_time(13, 0) <= clock < day_time(14, 30)
        else "closing_auction" if day_time(14, 30) <= clock < day_time(14, 45)
        else "closed"
    )
    return {
        "symbol": snapshot.get("symbol"),
        "marketState": state,
        "lastUpdate": snapshot["time"].isoformat(),
        "bids": [{"price": x.get("price"), "volume": x.get("qtty", x.get("quantity", x.get("volume", 0)))} for x in snapshot["bid"]],
        "asks": [{"price": x.get("price"), "volume": x.get("qtty", x.get("quantity", x.get("volume", 0)))} for x in snapshot["offer"]],
    }


def executable_shares(book: dict, side: str, limit_price: float) -> int:
    levels = book.get("asks" if side == "BUY" else "bids", [])
    eligible = []
    for level in levels:
        try:
            price = float(level["price"])
            volume = int(level["volume"])
        except (KeyError, TypeError, ValueError):
            continue
        price = round(price * 1000) if 0 < price < 500 else price
        if price > 0 and volume > 0 and (price <= limit_price if side == "BUY" else price >= limit_price):
            eligible.append((price, volume))
    eligible.sort(reverse=side == "SELL")
    return sum(volume for _, volume in eligible)


def fill_pending(
    day: date,
    bars: dict,
    pending_orders: list[dict],
    repository: PortfolioRepository,
    account_id: str,
    mark_as_of: date,
    fills_log: list[dict] | None = None,
    until: datetime | None = None,
    symbols: set[str] | None = None,
    quote_cache: dict[tuple[date, str], list[dict]] | None = None,
) -> list[dict]:
    remaining = []
    market_tz = ZoneInfo("Asia/Ho_Chi_Minh")
    expires_at = datetime.combine(day, day_time(14, 45), market_tz)
    for order in pending_orders:
        symbol, side = order["symbol"], order["side"]
        if symbols is not None and symbol not in symbols:
            remaining.append(order)
            continue
        requested_at = order.get("not_before")
        if requested_at is not None:
            requested_at = (
                requested_at.astimezone(market_tz)
                if requested_at.tzinfo else requested_at.replace(tzinfo=market_tz)
            )
            if requested_at.date() != day:
                continue
            order["not_before"] = requested_at
        bar = bars.get(symbol)
        if not bar or bar["price"] <= 0:
            if order.get("entry_type") != "PILOT":
                remaining.append(order)
            continue
        quantity = round_to_lot(int(order["quantity"]))
        limit_price = float(order.get("limit_price") or bar["price"])
        if order.get("entry_type") == "PILOT":
            if bar["source"] != "DNSE":
                continue
            account = repository.get_account_state(user_id=account_id, as_of=mark_as_of)
            quantity = min(quantity, round_to_lot(int(float(account["total_nav"]) * 0.05 / limit_price)))
        if quantity <= 0:
            continue
        if requested_at and requested_at.date() == day:
            earliest = requested_at
            require_later_snapshot = True
        else:
            earliest = datetime.combine(day, day_time(9, 15), ZoneInfo("Asia/Ho_Chi_Minh"))
            require_later_snapshot = False
        left = quantity
        history_key = (day, symbol)
        if quote_cache is not None:
            snapshots = quote_cache.get(history_key)
            if snapshots is None:
                snapshots = quote_history(day, symbol)
                quote_cache[history_key] = snapshots
        else:
            snapshots = quote_history(day, symbol)
        first = bisect_right(snapshots, earliest, key=lambda snapshot: snapshot["time"]) if require_later_snapshot else bisect_left(
            snapshots, earliest, key=lambda snapshot: snapshot["time"]
        )
        last_seen = None
        expired = False
        for snapshot_index in range(first, len(snapshots)):
            snapshot = snapshots[snapshot_index]
            if until is not None and snapshot["time"] >= until:
                break
            snapshot_time = snapshot["time"]
            snapshot_time = (
                snapshot_time.astimezone(market_tz)
                if snapshot_time.tzinfo else snapshot_time.replace(tzinfo=market_tz)
            )
            if snapshot_time >= expires_at:
                expired = True
                break
            last_seen = snapshot["time"]
            book = replay_book({**snapshot, "symbol": symbol})
            if book["marketState"] in {"closed", "closing_auction"}:
                continue
            fill_qty = round_to_lot(min(left, executable_shares(book, side, limit_price)))
            if fill_qty <= 0:
                continue
            prior_gross = float(order.get("filled_gross_vnd", 0.0))
            prior_fee = float(order.get("filled_fee_vnd", 0.0))
            try:
                fill_price = shadow_fill(book, side, fill_qty, limit_price, now=snapshot["time"])
                exec_kwargs: dict = {
                    "user_id": account_id,
                    "executed_at": snapshot["time"],
                    "mark_as_of": mark_as_of,
                    "decision_context": order.get("decision_context"),
                }
                if prior_gross > 0.0 or prior_fee > 0.0:
                    exec_kwargs["prior_order_gross"] = prior_gross
                    exec_kwargs["prior_order_fee"] = prior_fee
                result = repository.record_replay_execution(
                    symbol, side, fill_qty, fill_price, **exec_kwargs,
                )
            except ValueError as exc:
                reason = str(exc)
                if "T+2.5" in reason or "locked" in reason:
                    break
                if "Insufficient" in reason and side == "BUY":
                    account = repository.get_account_state(user_id=account_id, as_of=mark_as_of)
                    while fill_qty > 0:
                        gross = fill_price * fill_qty
                        inc_fee = max(0.0, max((prior_gross + gross) * 0.001, 10_000.0) - prior_fee)
                        if gross + inc_fee <= float(account.get("cash_balance", 0)):
                            break
                        fill_qty -= 100
                    if not fill_qty:
                        break
                    result = repository.record_replay_execution(
                        symbol, side, fill_qty, fill_price, **exec_kwargs,
                    )
                else:
                    logger.warning(f"Replay fill rejected {symbol} {side}: {exc}")
                    break
            except Exception as exc:
                logger.warning(f"Replay fill failed {symbol} {side}: {exc}")
                break

            filled = int(result["shares"])
            left -= filled
            gross = float(result["executed_price"]) * filled
            inc_fee = float(
                result.get(
                    "brokerage_fee",
                    max(0.0, max((prior_gross + gross) * 0.001, 10_000.0) - prior_fee),
                )
            )
            inc_tax = float(result.get("transfer_tax", gross * 0.001 if side == "SELL" else 0.0))
            order["filled_gross_vnd"] = prior_gross + gross
            order["filled_fee_vnd"] = prior_fee + inc_fee
            if fills_log is not None:
                fills_log.append({
                    "day": day.isoformat(), "time": snapshot["time"].isoformat(),
                    "symbol": symbol, "side": side, "quantity": filled,
                    "price": result["executed_price"],
                    "cost": inc_fee + inc_tax,
                    "source": "DNSE_HISTORICAL_ORDER_BOOK",
                    "reason": order.get("reason"),
                    "decision_context": order.get("decision_context"),
                })
            if left <= 0:
                break
        if left > 0:
            until_local = None
            if until is not None:
                until_local = until.astimezone(market_tz) if until.tzinfo else until.replace(tzinfo=market_tz)
            if expired or (until_local is not None and until_local >= expires_at):
                continue
            order["quantity"] = left
            if until is not None and last_seen is not None:
                current = order.get("not_before")
                current_local = current.astimezone(market_tz) if current and current.tzinfo else current
                if current_local is None or current_local.date() != day or last_seen > current:
                    order["not_before"] = (
                        last_seen.astimezone(market_tz)
                        if last_seen.tzinfo else last_seen.replace(tzinfo=market_tz)
                    )
            remaining.append(order)
    return remaining


def fill_closing_auction(
    day: date,
    pending_orders: list[dict],
    repository: PortfolioRepository,
    account_id: str,
    mark_as_of: date,
    fills_log: list[dict],
    quote_cache: dict[tuple[date, str], list[dict]],
) -> None:
    """Match eligible replay orders at the historical, unadjusted ATC close."""
    market_tz = ZoneInfo("Asia/Ho_Chi_Minh")
    executed_at = datetime.combine(day, day_time(14, 45), market_tz)
    for order in pending_orders:
        symbol, side = order["symbol"], order["side"]
        requested_at = order.get("not_before")
        if requested_at is not None:
            requested_at = requested_at.astimezone(market_tz) if requested_at.tzinfo else requested_at.replace(tzinfo=market_tz)
            if requested_at >= executed_at:
                logger.warning("Replay ATC order expired without fill: %s %s (SUBMITTED_AFTER_ATC)", symbol, side)
                continue

        auction = closing_auction_data(day, symbol)
        if not auction or auction[0] <= 0 or auction[1] <= 0:
            reason = "ATC_MARKET_DATA_UNAVAILABLE" if not auction or auction[0] <= 0 else "ATC_ZERO_VOLUME"
            logger.warning("Replay ATC order expired without fill: %s %s (%s)", symbol, side, reason)
            continue

        close_price = price_to_vnd(auction[0])
        limit_price = float(order.get("limit_price") or close_price)
        if (side == "BUY" and close_price > limit_price) or (side == "SELL" and close_price < limit_price):
            logger.warning("Replay ATC order expired without fill: %s %s (ATC_LIMIT_NOT_MARKETABLE)", symbol, side)
            continue

        auction_start = datetime.combine(day, day_time(14, 30), market_tz)
        snapshots = quote_cache.get((day, symbol), [])
        atc_snapshots = []
        for snapshot in snapshots:
            snapshot_time = snapshot["time"]
            snapshot_time = snapshot_time.astimezone(market_tz) if snapshot_time.tzinfo else snapshot_time.replace(tzinfo=market_tz)
            if auction_start <= snapshot_time < executed_at:
                atc_snapshots.append((snapshot_time, snapshot))
        last_atc = max(atc_snapshots, key=lambda item: item[0]) if atc_snapshots else None
        if not last_atc or (executed_at - last_atc[0]).total_seconds() > 10:
            logger.warning("Replay ATC order expired without fill: %s %s (ATC_BOOK_MISSING_OR_STALE)", symbol, side)
            continue

        book = replay_book({**last_atc[1], "symbol": symbol})
        depth = executable_shares(book, side, limit_price)
        # shortcut: volume_atc is only a total-volume cap; use side-specific matched queue data when DNSE provides it.
        quantity = round_to_lot(min(int(order["quantity"]), depth, auction[1]))
        if quantity <= 0:
            logger.warning("Replay ATC order expired without fill: %s %s (ATC_NO_EXECUTABLE_LOT)", symbol, side)
            continue

        prior_gross = float(order.get("filled_gross_vnd", 0.0))
        prior_fee = float(order.get("filled_fee_vnd", 0.0))
        atc_exec_kwargs: dict = {
            "user_id": account_id,
            "executed_at": executed_at,
            "mark_as_of": mark_as_of,
            "decision_context": order.get("decision_context"),
        }
        if prior_gross > 0.0 or prior_fee > 0.0:
            atc_exec_kwargs["prior_order_gross"] = prior_gross
            atc_exec_kwargs["prior_order_fee"] = prior_fee
        try:
            result = repository.record_replay_execution(
                symbol, side, quantity, close_price, **atc_exec_kwargs,
            )
        except ValueError as exc:
            if "Insufficient" not in str(exc) or side != "BUY":
                logger.warning("Replay ATC fill rejected %s %s: %s", symbol, side, exc)
                continue
            account = repository.get_account_state(user_id=account_id, as_of=mark_as_of)
            while quantity > 0:
                gross = close_price * quantity
                inc_fee = max(0.0, max((prior_gross + gross) * 0.001, 10_000.0) - prior_fee)
                if gross + inc_fee <= float(account.get("cash_balance", 0)):
                    break
                quantity -= 100
            if quantity <= 0:
                logger.warning("Replay ATC order expired without fill: %s %s (INSUFFICIENT_CASH)", symbol, side)
                continue
            try:
                result = repository.record_replay_execution(
                    symbol, side, quantity, close_price, **atc_exec_kwargs,
                )
            except Exception as retry_exc:
                logger.warning("Replay ATC fill failed %s %s: %s", symbol, side, retry_exc)
                continue
        except Exception as exc:
            logger.warning("Replay ATC fill failed %s %s: %s", symbol, side, exc)
            continue

        filled = int(result["shares"])
        gross = float(result["executed_price"]) * filled
        inc_fee = float(
            result.get(
                "brokerage_fee",
                max(0.0, max((prior_gross + gross) * 0.001, 10_000.0) - prior_fee),
            )
        )
        inc_tax = float(result.get("transfer_tax", gross * 0.001 if side == "SELL" else 0.0))
        order["filled_gross_vnd"] = prior_gross + gross
        order["filled_fee_vnd"] = prior_fee + inc_fee
        fills_log.append({
            "day": day.isoformat(), "time": executed_at.isoformat(),
            "symbol": symbol, "side": side, "quantity": filled,
            "price": result["executed_price"],
            "cost": inc_fee + inc_tax,
            "source": "DNSE_HISTORICAL_ATC_AUCTION",
            "reason": order.get("reason"),
            "decision_context": order.get("decision_context"),
        })
        if filled < int(order["quantity"]):
            logger.warning(
                "Replay ATC partial fill: %s %s filled=%s residual=%s",
                symbol, side, filled, int(order["quantity"]) - filled,
            )


def get_portfolio_state(
    day: date,
    repository: PortfolioRepository,
    account_id: str,
    mark_as_of: date,
    returns_series: list[float],
) -> dict:
    replay_at = datetime.combine(day, datetime.min.time()).replace(hour=9, minute=45, tzinfo=ZoneInfo("Asia/Ho_Chi_Minh"))
    account = repository.get_account_state(user_id=account_id, as_of=mark_as_of)
    positions = repository.get_open_positions(
        user_id=account_id, as_of=mark_as_of, as_of_time=replay_at
    )
    sector_exposure = {}
    locked_value = 0.0
    for position in positions:
        val = int(position.get("shares", 0)) * float(position.get("current_price", 0))
        sec = position.get("sector", "Unknown")
        sector_exposure[sec] = sector_exposure.get(sec, 0.0) + val
        locked_value += int(position.get("locked_t25_shares", 0)) * float(position.get("current_price", 0))

    return {
        "total_nav": float(account.get("total_nav", 1_000_000_000.0)),
        "peak_nav": float(account.get("peak_nav", 1_000_000_000.0)),
        "cash_vnd": float(account.get("cash_balance", 1_000_000_000.0)),
        "positions": positions,
        "sector_exposure": sector_exposure,
        "locked_t25_value": locked_value,
        "returns_series": returns_series,
    }


def enqueue_order(
    pending: list[dict], symbol: str, side: str, quantity: int, entry_type: str = "STANDARD",
    limit_price: float | None = None, not_before: datetime | None = None, reason: str | None = None,
    decision_context: dict | None = None,
) -> None:
    if quantity > 0 and not any(o["symbol"] == symbol and o["side"] == side for o in pending):
        order = {"symbol": symbol, "side": side, "quantity": quantity, "entry_type": entry_type}
        if limit_price and limit_price > 0:
            order["limit_price"] = limit_price
        if not_before:
            order["not_before"] = not_before
        if reason:
            order["reason"] = reason
        if decision_context is not None:
            order["decision_context"] = decision_context
        pending.append(order)


def price_to_vnd(value: float) -> float:
    return value * 1000.0 if 0 < value < 1000.0 else value


def holding_days_since(opened_at: object, current_time: datetime) -> int:
    if isinstance(opened_at, str):
        try:
            opened_at = datetime.fromisoformat(opened_at)
        except ValueError:
            return 0
    if isinstance(opened_at, datetime):
        if opened_at.tzinfo and current_time.tzinfo:
            opened_at = opened_at.astimezone(current_time.tzinfo)
        opened_date = opened_at.date()
    elif isinstance(opened_at, date):
        opened_date = opened_at
    else:
        return 0
    return max(0, (current_time.date() - opened_date).days)


def update_session_candle(
    bar: dict,
    session_candles: dict[str, dict],
    peak_prices: dict[str, float],
) -> None:
    """Accumulate 1-minute DNSE bars into a full-session daily candle (09:15 -> near close)."""
    symbol = str(bar["symbol"]).upper()
    o = price_to_vnd(float(bar.get("open") or 0.0))
    h = price_to_vnd(float(bar.get("high") or 0.0))
    l = price_to_vnd(float(bar.get("low") or 0.0))
    c = price_to_vnd(float(bar.get("close") or 0.0))
    v = float(bar.get("volume") or 0.0)
    if c <= 0 or h <= 0 or l <= 0:
        return
    if o <= 0:
        o = c
    existing = session_candles.get(symbol)
    if existing is None:
        session_candles[symbol] = {
            "open": o,
            "high": h,
            "low": l,
            "close": c,
            "volume": v,
        }
    else:
        existing["high"] = max(existing["high"], h)
        existing["low"] = min(existing["low"], l)
        existing["close"] = c
        existing["volume"] = float(existing["volume"]) + v
    peak_prices[symbol] = max(peak_prices.get(symbol, 0.0), h)


async def evaluate_near_close_exits(
    day: date,
    eval_time: datetime,
    bars: dict,
    session_candles: dict[str, dict],
    repository: PortfolioRepository,
    account_id: str,
    mark_as_of: date,
    pending_orders: list[dict],
    fills_log: list[dict],
    peak_prices: dict[str, float],
    active_symbols: set[str],
    quote_cache: dict[tuple[date, str], list[dict]],
    market_repository: MarketDataRepository,
    structure_cache: dict[tuple[str, date], TechnicalStructureSnapshot | None],
    expected_timeline_days: int = 30,
) -> None:
    """Evaluate all open positions ONCE at near-close (>= 14:15 ICT) using Big-Picture structure
    and the accumulated full-session daily candle (Phương án A)."""
    positions = repository.get_open_positions(
        user_id=account_id, as_of=mark_as_of, as_of_time=eval_time
    )
    if not positions:
        return

    nav = float(repository.get_account_state(user_id=account_id, as_of=mark_as_of).get("total_nav", 0.0))

    for position in positions:
        symbol = str(position["ticker"]).upper()
        if any(order["symbol"] == symbol and order["side"] == "SELL" for order in pending_orders):
            continue

        sc = session_candles.get(symbol)
        if sc and sc.get("close", 0.0) > 0:
            price = float(sc["close"])
            session_candle = dict(sc)
        else:
            ref_p = float(bars.get(symbol, {}).get("price", 0.0))
            if ref_p <= 0:
                continue
            price = ref_p
            session_candle = {
                "open": ref_p,
                "high": ref_p,
                "low": ref_p,
                "close": ref_p,
                "volume": 0.0,
            }

        peak_prices[symbol] = max(
            peak_prices.get(symbol, 0.0),
            float(position.get("peak_price") or 0.0),
            float(position["average_price"]),
            float(session_candle["high"]),
        )

        struct_key = (symbol, mark_as_of)
        if struct_key not in structure_cache:
            history = market_repository.get_ohlcv(symbol, end_date=mark_as_of, limit=120)
            structure_cache[struct_key] = (
                TechnicalStructureAnalyzer.analyze_ohlcv_bars(history)
                if history and len(history) >= 10
                else None
            )
        structure = structure_cache[struct_key]
        swing_low = structure.swing_low_20d if structure else None
        daily_ma20_vol = structure.ma20_volume if structure else 0.0

        result = await AgentRegistry.dispatch("position_monitoring", {
            "positions": [{
                **position,
                "entry_price": float(position["average_price"]),
                "current_price": price,
                "peak_price": peak_prices[symbol],
                "swing_low": swing_low,
                "holding_days": holding_days_since(position.get("opened_at"), eval_time),
                "expected_timeline_days": expected_timeline_days,
                "technical_structure": structure,
                "min_remaining_weight": 0.04,
            }],
            "market_ticks": {
                symbol: {
                    "price": price,
                    "current_candle": session_candle,
                    "session_candle": session_candle,
                    "ma20_volume": daily_ma20_vol,
                    "daily_ma20_volume": daily_ma20_vol,
                    "technical_structure": structure,
                }
            },
            "nav": nav,
            "current_time": eval_time.isoformat(),
            "is_near_close": True,
            "target_date": day.isoformat(),
            "market_data_date": mark_as_of.isoformat(),
            "replay_account_id": account_id,
            "is_replay": True,
            "auto_dispatch": False,
        })
        data = result.get("result", {}).get("data", {})
        stop_orders = data.get("stop_loss_orders", [])
        for stop_order in stop_orders:
            quantity = int(stop_order.get("quantity", 0))
            if quantity <= 0:
                continue
            order = {
                "symbol": symbol,
                "side": "SELL",
                "quantity": quantity,
                "entry_type": "STOP",
                "limit_price": price * 0.985,
                "not_before": eval_time,
                "reason": stop_order.get("reason"),
                "decision_context": stop_order.get("decision_context") or {
                    "source_agent": "position_monitoring",
                    "stop_event_id": stop_order.get("stop_order_id"),
                    "account_id": account_id,
                    "rule_level": stop_order.get("rule_level"),
                    "reason": stop_order.get("reason"),
                    "suggested_action": stop_order.get("suggested_action"),
                    "entry_price": float(position["average_price"]),
                    "current_price": price,
                    "peak_price": peak_prices[symbol],
                    "current_pnl_pct": stop_order.get("current_pnl_pct"),
                    "current_pnl_nav_pct": stop_order.get("current_pnl_nav_pct"),
                    "holding_days": holding_days_since(position.get("opened_at"), eval_time),
                },
            }
            unfilled = fill_pending(
                day, {symbol: {"price": price, "source": "DNSE"}}, [order],
                repository, account_id, mark_as_of, fills_log,
                until=eval_time, symbols={symbol}, quote_cache=quote_cache,
            )
            pending_orders.extend(unfilled)
            if not unfilled:
                remaining_positions = repository.get_open_positions(
                    user_id=account_id, as_of=mark_as_of, as_of_time=eval_time
                )
                if not any(pos["ticker"].upper() == symbol for pos in remaining_positions):
                    active_symbols.discard(symbol)


async def run(args: argparse.Namespace) -> None:
    account_id = args.account_id or os.getenv("MULTI_AGENT_ACCOUNT_ID", "940b0c70-2010-42f3-b947-797e6419b794")
    repo = PortfolioRepository()
    market_repository = MarketDataRepository(repo.storage)
    structure_cache: dict[tuple[str, date], TechnicalStructureSnapshot | None] = {}

    end_date = date.fromisoformat(args.end)
    now_vn = datetime.now(ZoneInfo("Asia/Ho_Chi_Minh"))
    if end_date > now_vn.date() or (end_date == now_vn.date() and now_vn.time() < day_time(15, 0)):
        raise ValueError("Replay can include today's session only after the 15:00 market close.")

    days = resolve_replay_days(
        end_date=end_date,
        start_str=getattr(args, "start", None),
        days_count=getattr(args, "days", None),
    )
    if not days:
        print(f"Không có dữ liệu ngày giao dịch trước ngày {end_date}.")
        return

    with get_conn() as conn, conn.cursor() as cur:
        cur.execute("""
            SELECT count(*), count(DISTINCT day),
                   count(*) FILTER (
                       WHERE data_source IS NULL
                          OR data_source NOT IN ('DNSE_TRADES_RAW', 'LOCF_INTRADAY', 'FORWARD_FILL')
                   )
            FROM (
                SELECT time AT TIME ZONE 'Asia/Ho_Chi_Minh' AS local_time,
                       (time AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day,
                       data_source
                FROM ohlcv_intraday_1m
            ) inputs
            WHERE day BETWEEN %s AND %s AND local_time::time = TIME '09:45'
        """, (days[0], days[-1]))
        scan_rows, scan_days, invalid_rows = cur.fetchone()
        cur.execute("""
            SELECT count(*) FROM (
                SELECT (time AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day, symbol
                FROM ohlcv_intraday_1m
                WHERE (time AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN %s AND %s
                  AND (time AT TIME ZONE 'Asia/Ho_Chi_Minh')::time = TIME '09:45'
                GROUP BY 1, 2 HAVING count(*) <> 1
            ) duplicates
        """, (days[0], days[-1]))
        duplicate_symbol_days = cur.fetchone()[0]
        cur.execute("""
            SELECT count(*) FROM (
                SELECT d.date, s.symbol
                FROM (SELECT DISTINCT date FROM market_data_daily_calculation WHERE date BETWEEN %s AND %s) d
                CROSS JOIN (SELECT DISTINCT symbol FROM stocks WHERE exchange = 'HOSE') s
                WHERE EXISTS (
                    SELECT 1 FROM market_data_daily m
                    WHERE m.ticker = s.symbol AND m.date < d.date
                      AND m.close_unadj > 0
                ) OR EXISTS (
                    SELECT 1 FROM ohlcv_unadjusted o
                    WHERE o.symbol = s.symbol AND o.time < d.date AND o.close > 0
                )
            ) expected
            LEFT JOIN ohlcv_intraday_1m i
              ON i.symbol = expected.symbol
             AND i.time >= (expected.date + TIME '09:45') AT TIME ZONE 'Asia/Ho_Chi_Minh'
             AND i.time < (expected.date + TIME '09:46') AT TIME ZONE 'Asia/Ho_Chi_Minh'
            WHERE i.symbol IS NULL
        """, (days[0], days[-1]))
        missing_fills = cur.fetchone()[0]
    if not scan_rows or scan_days != len(days) or invalid_rows or duplicate_symbol_days or missing_fills:
        raise RuntimeError(
            f"Raw Intraday 09:45 inputs are incomplete or mixed: {scan_rows} rows/{scan_days} days, "
            f"{invalid_rows} invalid rows, {duplicate_symbol_days} duplicate symbol-days, "
            f"{missing_fills} missing symbols with a previous close; "
            f"expected {len(days)} trading days with one raw candle per symbol"
        )

    if args.reset or getattr(args, "reset_account_only", False):
        clean_all = bool(args.reset) and not bool(getattr(args, "reset_account_only", False))
        logger.info(
            f"Đang reset tài khoản Paper Trading {account_id} về {args.capital:,.0f} VND "
            f"(clean_agents_and_logs={clean_all})..."
        )
        res = repo.reset_paper_trading_account(
            user_id=account_id,
            initial_capital=args.capital,
            clean_agents_and_logs=clean_all,
        )
        mode_tag = "RESET FULL" if clean_all else "RESET ACCOUNT-ONLY (SAFE)"
        print(f"[{mode_tag}] Tài khoản {res['user_id']} đã được khôi phục về {res['cash_balance']:,.0f} VND sạch sẽ.")

    audit = ReplayAudit()
    quote_tool = get_intraday_tool()
    initial_quote_api_stats = (
        quote_tool.quote_api_requests,
        quote_tool.quote_api_pages,
        quote_tool.quote_api_rate_limits,
    )

    governance = AgentRegistry.get_agent("system_governance")
    governance.audit_trail = audit

    # Bỏ qua xuất bản sự kiện RabbitMQ khi chạy historical paper trading
    async def no_event(*_args, **_kwargs):
        return None

    BaseAgent.publish_event = no_event

    original_dispatch = AgentRegistry.dispatch

    @classmethod
    async def record_dispatch(cls, name, event):
        try:
            result = await original_dispatch(name, event)
        except Exception as exc:
            result = {"status": "RAISED", "error": str(exc)}
            audit.log_event(name, "AGENT_ERROR", {"event": event, "error": str(exc)})
            raise
        audit.log_event(name, "AGENT_RESULT", {"target_date": current_day, "event": event, "result": result})
        return result

    AgentRegistry.dispatch = record_dispatch
    runner = DailyInvestmentPipeline(multi_agent_mode="DISABLED")

    pending_orders: list[dict] = []
    returns_series: list[float] = []
    fills_history: list[dict] = []
    session_reports: list[dict] = []
    init_state = repo.get_account_state(user_id=account_id, as_of=previous_market_date(days[0]))
    previous_nav = float(init_state.get("total_nav") or args.capital)
    peak_nav_seen = max(previous_nav, float(init_state.get("peak_nav") or previous_nav))
    max_drawdown_pct = 0.0
    peak_equity_pct = 0.0
    max_concurrent_positions = 0

    print(f"\n================================================================================")
    print(f"BẮT ĐẦU HISTORICAL PAPER TRADING: {len(days)} phiên ({days[0]} -> {days[-1]})")
    print(f"Scanner universe: {'explicit ' + str(len(args.symbols)) + '-symbol filter' if args.symbols else 'production HOSE stock master'}")
    print(f"Tài khoản PROD: {account_id} | Vốn: {args.capital:,.0f} VND (Pure PostgreSQL)")
    print(f"================================================================================\n")

    for day in days:
        current_day = day.isoformat()
        day_fills_start_idx = len(fills_history)
        mark_as_of = previous_market_date(day)
        bars = bars_for_day(day)
        bar_cache: dict[tuple[date, str], list[dict]] = {}
        quote_cache: dict[tuple[date, str], list[dict]] = {}
        signal_time = datetime.combine(day, day_time(9, 45), ZoneInfo("Asia/Ho_Chi_Minh"))

        start_positions = repo.get_open_positions(
            user_id=account_id, as_of=mark_as_of,
            as_of_time=datetime.combine(day, day_time(9, 15), ZoneInfo("Asia/Ho_Chi_Minh")),
        )
        active_symbols = {position["ticker"].upper() for position in start_positions}
        peak_prices = {
            position["ticker"].upper(): max(
                float(position.get("peak_price") or 0.0),
                float(position["average_price"]),
            )
            for position in start_positions
        }
        session_candles: dict[str, dict] = {}
        morning_bar_events = intraday_bars_for_day(day, active_symbols, bar_cache)
        tracked = active_symbols | {order["symbol"] for order in pending_orders}
        quote_events = quote_events_for_day(day, tracked, quote_cache)
        morning_events = [
            (bar["time"], 0, "bar", bar) for bar in morning_bar_events if bar["time"] <= signal_time
        ] + [
            (timestamp, 1, "quote", symbol) for timestamp, symbol in quote_events if timestamp <= signal_time
        ]

        # Replay pending fills and accumulate full-session candles (zero premature intraday sells before 14:15).
        event_key = lambda event: (event[0], event[1], event[2], event[3]["symbol"] if event[2] == "bar" else (event[3] or ""))
        for timestamp, _priority, kind, payload in sorted(morning_events, key=event_key):
            if kind == "bar":
                update_session_candle(payload, session_candles, peak_prices)
                continue
            symbol = payload
            previous_fill_count = len(fills_history)
            pending_orders = fill_pending(
                day, bars, pending_orders, repo, account_id, mark_as_of, fills_history,
                until=timestamp + timedelta(microseconds=1), symbols={symbol}, quote_cache=quote_cache,
            )
            if len(fills_history) > previous_fill_count:
                positions = repo.get_open_positions(user_id=account_id, as_of=mark_as_of, as_of_time=timestamp)
                if any(position["ticker"].upper() == symbol for position in positions):
                    active_symbols.add(symbol)
                else:
                    active_symbols.discard(symbol)

        portfolio = get_portfolio_state(day, repo, account_id, mark_as_of, returns_series)
        for position in portfolio["positions"]:
            bar = bars.get(position["ticker"].upper())
            if bar:
                position["current_price"] = bar["price"]
                peak_prices[position["ticker"].upper()] = max(
                    peak_prices.get(position["ticker"].upper(), float(position["average_price"])), bar["price"]
                )
                active_symbols.add(position["ticker"].upper())

        result = await runner.run(
            target_date=day,
            current_nav=portfolio["total_nav"],
            candidate_tickers=[symbol.upper() for symbol in args.symbols] if args.symbols else None,
            max_candidates=args.max_candidates,
            replay_portfolio=portfolio,
            replay_account_id=account_id,
        )
        phases = result.get("trace", {}).get("phases", {})
        p1 = phases.get("phase_1_market_surveillance", {})
        p75 = phases.get("phase_7_5_tournament_ranking", {})
        p89 = phases.get("phase_8_9_allocation_risk", [])
        shortlist_top = [
            f"{x['ticker']}({x.get('playbook_score', 0):.1f})"
            for x in (p75.get("stage1_shortlist") or [])[:5]
        ]
        print(
            f"[{day}] Regime={result.get('regime')} ({result.get('session_context')}) | "
            f"Playbook={result.get('playbook')} | "
            f"ma20={p1.get('breadth_ma20_pct')}% | ma50={p1.get('breadth_ma50_pct')}% | "
            f"Stage1={p75.get('stage1_passed_count', 0)} | "
            f"Slots={p75.get('available_slots_start', 0)} | Top5={shortlist_top}",
            flush=True,
        )
        for phase_key, label in (
            ("phase_4_equity_research_gate", "Research gate"),
            ("phase_5_investment_thesis_gate", "Thesis gate"),
        ):
            summary = phases.get(phase_key)
            if summary:
                print(
                    f"[{day}] {label}: evaluated={summary.get('evaluated_count', 0)} "
                    f"statuses={summary.get('status_counts', {})} "
                    f"reason_counts (may overlap)={summary.get('reason_counts', {})}",
                    flush=True,
                )
        leaderboard = p75.get("finalist_leaderboard") or []
        if leaderboard:
            arch_short_map = {
                "HIGH_CONVICTION_CORE": "CORE",
                "STANDARD_SWING": "STD",
                "TACTICAL_TEST": "TEST",
            }
            lb_parts = []
            for row in leaderboard[:6]:
                arch_tag = arch_short_map.get(str(row.get("setup_archetype") or ""), "")
                pyr_tag = "+PYR" if row.get("is_pyramid") else ""
                sel_tag = "SEL" if row.get("selected") else str(row.get("selection_reason") or "")
                arch_prefix = f"{arch_tag}{pyr_tag}/" if arch_tag or pyr_tag else ""
                lb_parts.append(
                    f"#{row.get('rank')}:{row.get('ticker')}({arch_prefix}{row.get('final_rank_score', 0):.1f}/CTS={row.get('cts_score', 0):.0f}/{sel_tag})"
                )
            lb_str = ", ".join(lb_parts)
            print(f"[{day}] Finalists: {lb_str}", flush=True)
        day_orders = result.get("multi_agent_instructions", [])
        queued_summary = []
        for order in day_orders:
            approved_shares = int(order.get("approved_shares", 0))
            symbol = str(order.get("ticker", "")).upper()
            ref_price = bars.get(symbol, {}).get("price", 0.0)
            if approved_shares > 0 and ref_price > 0:
                enqueue_order(
                    pending_orders, symbol, "BUY", approved_shares,
                    order.get("entry_type", "STANDARD"), limit_price=ref_price,
                    not_before=signal_time, reason=order.get("rationale"),
                    decision_context=order.get("decision_context"),
                )
                queued_summary.append({
                    "ticker": symbol,
                    "shares": approved_shares,
                    "ref_price": ref_price,
                    "setup_archetype": order.get("setup_archetype"),
                    "story_conviction_score": order.get("story_conviction_score"),
                    "is_pyramid": bool(order.get("is_pyramid", False)),
                    "target_weight_pct": order.get("target_weight_pct"),
                    "approved_weight_pct": order.get("approved_weight_pct"),
                    "rationale": order.get("rationale"),
                })
                print(
                    f"[{day}]   -> QUEUE BUY {symbol} {approved_shares:,} @ <= {ref_price:,.0f} "
                    f"({order.get('approved_weight_pct', 0):.2f}% NAV) | {order.get('rationale', '')}",
                    flush=True,
                )

        tracked = active_symbols | {order["symbol"] for order in pending_orders}
        tracked |= {str(order.get("ticker", "")).upper() for order in day_orders if int(order.get("approved_shares", 0)) > 0}
        afternoon_bar_events = intraday_bars_for_day(day, tracked, bar_cache)
        quote_events = quote_events_for_day(day, tracked, quote_cache)
        afternoon_events = [
            (bar["time"], 0, "bar", bar) for bar in afternoon_bar_events if bar["time"] > signal_time
        ] + [
            (timestamp, 1, "quote", symbol) for timestamp, symbol in quote_events if timestamp > signal_time
        ]
        near_close_time = datetime.combine(day, day_time(14, 15), ZoneInfo("Asia/Ho_Chi_Minh"))
        auction_close_time = datetime.combine(day, day_time(14, 45), ZoneInfo("Asia/Ho_Chi_Minh"))
        afternoon_events.append((near_close_time, -1, "near_close", None))
        afternoon_events.append((auction_close_time, -1, "auction", None))
        day_timeline_days = int((result.get("policy") or {}).get("timeline_months", 1)) * 30
        for timestamp, _priority, kind, payload in sorted(afternoon_events, key=event_key):
            if kind == "near_close":
                await evaluate_near_close_exits(
                    day, near_close_time, bars, session_candles, repo, account_id, mark_as_of,
                    pending_orders, fills_history, peak_prices, active_symbols, quote_cache,
                    market_repository, structure_cache, expected_timeline_days=day_timeline_days,
                )
                continue
            if kind == "auction":
                fill_closing_auction(day, pending_orders, repo, account_id, mark_as_of, fills_history, quote_cache)
                pending_orders.clear()
                continue
            if kind == "bar":
                update_session_candle(payload, session_candles, peak_prices)
                continue
            symbol = payload
            previous_fill_count = len(fills_history)
            pending_orders = fill_pending(
                day, bars, pending_orders, repo, account_id, mark_as_of, fills_history,
                until=timestamp + timedelta(microseconds=1), symbols={symbol}, quote_cache=quote_cache,
            )
            if len(fills_history) > previous_fill_count:
                positions = repo.get_open_positions(user_id=account_id, as_of=mark_as_of, as_of_time=timestamp)
                if any(position["ticker"].upper() == symbol for position in positions):
                    active_symbols.add(symbol)
                else:
                    active_symbols.discard(symbol)

        pending_orders.clear()  # Orders raised after ATC expiry cannot carry into another session.
        closing_mark = repo.record_replay_mark(user_id=account_id, mark_as_of=day)
        closing_positions = repo.get_open_positions(
            user_id=account_id, as_of=day,
            as_of_time=datetime.combine(day, day_time(15, 0), ZoneInfo("Asia/Ho_Chi_Minh")),
        )
        ret = (float(closing_mark["total_nav"]) / previous_nav - 1) if previous_nav > 0 else 0.0
        returns_series.append(ret)
        close_nav = float(closing_mark["total_nav"])
        close_cash = float(closing_mark["cash_balance"])
        close_equity_val = max(0.0, close_nav - close_cash)
        close_equity_pct = (close_equity_val / close_nav * 100.0) if close_nav > 0 else 0.0
        peak_nav_seen = max(peak_nav_seen, close_nav)
        dd_now = ((peak_nav_seen - close_nav) / peak_nav_seen * 100.0) if peak_nav_seen > 0 else 0.0
        max_drawdown_pct = max(max_drawdown_pct, dd_now)
        peak_equity_pct = max(peak_equity_pct, close_equity_pct)
        max_concurrent_positions = max(max_concurrent_positions, len(closing_positions))

        day_fills = fills_history[day_fills_start_idx:]
        for fl in day_fills:
            val = float(fl["price"]) * int(fl["quantity"])
            wt = (val / previous_nav * 100.0) if previous_nav > 0 else 0.0
            fl["value_vnd"] = round(val, 2)
            fl["weight_pct_nav"] = round(wt, 2)
            t_short = str(fl["time"])[11:19]
            print(
                f"[{current_day}]   ** FILL {fl['side']:4s} {t_short} {fl['symbol']:4s} "
                f"{int(fl['quantity']):>7,} @ {float(fl['price']):>9,.0f} "
                f"({wt:5.2f}% NAV | {fl['source']}) | {fl.get('reason') or ''}",
                flush=True,
            )

        pos_summaries = []
        pos_labels = []
        for pos in closing_positions:
            sh = int(pos.get("shares", 0))
            avg_p = float(pos.get("average_price", 0.0))
            cur_p = float(pos.get("current_price", avg_p))
            mv = sh * cur_p
            wt = (mv / close_nav * 100.0) if close_nav > 0 else 0.0
            pnl_pct = ((cur_p - avg_p) / avg_p * 100.0) if avg_p > 0 else 0.0
            pos_summaries.append({
                "ticker": pos["ticker"],
                "shares": sh,
                "available_shares": int(pos.get("available_shares", sh)),
                "locked_t25_shares": int(pos.get("locked_t25_shares", 0)),
                "average_price": avg_p,
                "current_price": cur_p,
                "market_value": round(mv, 2),
                "weight_pct": round(wt, 2),
                "unrealized_pnl_pct": round(pnl_pct, 2),
            })
            pos_labels.append(f"{pos['ticker']}:{wt:.1f}%({pnl_pct:+.1f}%)")

        session_reports.append({
            "date": current_day,
            "regime": result.get("regime"),
            "session_context": result.get("session_context"),
            "playbook": result.get("playbook"),
            "policy": result.get("policy"),
            "distribution_days": p1.get("distribution_days"),
            "breadth_ma20_pct": p1.get("breadth_ma20_pct"),
            "breadth_ma50_pct": p1.get("breadth_ma50_pct"),
            "stage1_passed_count": p75.get("stage1_passed_count", 0),
            "stage1_shortlist": p75.get("stage1_shortlist", []),
            "finalist_leaderboard": leaderboard,
            "allocation_risk_decisions": p89,
            "orders_queued": queued_summary,
            "day_fills": day_fills,
            "close_nav": round(close_nav, 2),
            "close_cash": round(close_cash, 2),
            "close_equity_pct": round(close_equity_pct, 2),
            "daily_return_pct": round(ret * 100.0, 4),
            "open_positions": pos_summaries,
            "agent_status": result.get("status", "UNKNOWN"),
        })

        previous_nav = close_nav
        print(
            f"[{current_day}] close NAV: {previous_nav:>14,.0f} VND | "
            f"Cash: {close_cash:>14,.0f} VND ({100.0 - close_equity_pct:5.1f}%) | "
            f"Eq: {close_equity_pct:5.1f}% | "
            f"Pos({len(closing_positions)}): {pos_labels} | "
            f"Agents: {result.get('status', 'UNKNOWN')}",
            flush=True,
        )

        stop_ticker = str(getattr(args, "stop_when_closed", "") or "").upper().strip()
        if stop_ticker and not any(str(p.get("ticker", "")).upper() == stop_ticker for p in closing_positions):
            print(f"[{current_day}] >>> STOP_WHEN_CLOSED: Vị thế {stop_ticker} đã đóng 100%, dừng replay tại phiên {current_day}.", flush=True)
            break

    end_day_actual = date.fromisoformat(session_reports[-1]["date"]) if session_reports else days[-1]
    print(f"\n================================================================================")
    end_state = repo.get_account_state(user_id=account_id, as_of=end_day_actual)
    agent_calls = {}
    agent_errors = 0
    for event in audit.events:
        if event["event_type"] == "AGENT_RESULT":
            agent_calls[event["agent"]] = agent_calls.get(event["agent"], 0) + 1
        elif event["event_type"] == "AGENT_ERROR":
            agent_errors += 1
    fees = sum(float(fill["cost"]) for fill in fills_history)
    total_return_pct = (float(end_state["total_nav"]) / args.capital - 1) * 100 if args.capital else 0.0
    quote_reqs = quote_tool.quote_api_requests - initial_quote_api_stats[0]
    quote_pages = quote_tool.quote_api_pages - initial_quote_api_stats[1]
    quote_rl = quote_tool.quote_api_rate_limits - initial_quote_api_stats[2]
    print(f"HOÀN TẤT HISTORICAL PAPER TRADING: {len(days)} phiên.")
    print(f"Final NAV: {float(end_state['total_nav']):,.0f} VND | Return: {total_return_pct:+.2f}% | MaxDD: -{max_drawdown_pct:.2f}% | Cash: {float(end_state['cash_balance']):,.0f} VND")
    print(f"Peak Equity: {peak_equity_pct:.2f}% NAV | Max Concurrent Positions: {max_concurrent_positions}")
    print(f"Fills: {len(fills_history)} (BUY={sum(1 for f in fills_history if f['side']=='BUY')}, SELL={sum(1 for f in fills_history if f['side']=='SELL')}) | Estimated two-way fees/tax: {fees:,.0f} VND | Pending: {len(pending_orders)}")
    print(f"Agent calls: {agent_calls} | Agent errors: {agent_errors}")
    print(
        "DNSE quote API: "
        f"requests={quote_reqs} | "
        f"pages={quote_pages} | "
        f"rate_limits={quote_rl}"
    )
    if getattr(args, "report_json", None):
        report_path = Path(args.report_json)
        report_path.parent.mkdir(parents=True, exist_ok=True)
        report_payload = {
            "config": {
                "start_date": days[0].isoformat(),
                "end_date": days[-1].isoformat(),
                "trading_days": len(days),
                "capital": args.capital,
                "account_id": account_id,
                "max_candidates": args.max_candidates,
            },
            "summary": {
                "final_nav": round(float(end_state["total_nav"]), 2),
                "final_cash": round(float(end_state["cash_balance"]), 2),
                "total_return_pct": round(total_return_pct, 4),
                "max_drawdown_pct": round(max_drawdown_pct, 4),
                "peak_equity_pct": round(peak_equity_pct, 2),
                "max_concurrent_positions": max_concurrent_positions,
                "total_fills": len(fills_history),
                "buy_fills": sum(1 for f in fills_history if f["side"] == "BUY"),
                "sell_fills": sum(1 for f in fills_history if f["side"] == "SELL"),
                "total_fees_vnd": round(fees, 2),
                "dnse_quote_api_requests": quote_reqs,
                "dnse_quote_api_pages": quote_pages,
                "dnse_quote_api_rate_limits": quote_rl,
                "agent_calls": agent_calls,
                "agent_errors": agent_errors,
            },
            "sessions": session_reports,
            "fills": fills_history,
        }
        report_path.write_text(dumps(report_payload), encoding="utf-8")
        print(f"Report JSON saved to: {report_path}")
    print(f"Để reset tài khoản về ban đầu, hãy chạy lệnh với cờ: --reset-account-only hoặc --reset")
    print(f"================================================================================\n")


def main() -> None:
    parser = argparse.ArgumentParser(description="Chạy Historical Paper Trading trực tiếp trên PostgreSQL (Zero SQLite)")
    parser.add_argument(
        "--start",
        default=None,
        help="Ngày bắt đầu YYYY-MM-DD (mặc định tự động từ 2026-08-12 nếu không truyền --days)",
    )
    parser.add_argument("--end", default=default_replay_end_date().isoformat())
    parser.add_argument(
        "--days",
        type=int,
        default=None,
        help="Số phiên lùi từ --end (tùy chọn; nếu bỏ trống sẽ chạy trọn từ 2026-08-12 đến --end)",
    )
    parser.add_argument("--symbols", nargs="+", default=None, help="Optional explicit ticker filter; default scans the production HOSE stock master")
    parser.add_argument("--max-candidates", type=int, default=3)
    parser.add_argument("--capital", type=float, default=1_000_000_000)
    parser.add_argument("--account-id", default=os.getenv("MULTI_AGENT_ACCOUNT_ID", "940b0c70-2010-42f3-b947-797e6419b794"))
    parser.add_argument("--reset", action="store_true", help="Reset tài khoản và dọn dẹp toàn bộ bảng log CSDL về ban đầu")
    parser.add_argument("--reset-account-only", action="store_true", help="Chỉ reset tài khoản chỉ định (giữ nguyên tài khoản live & log hệ thống)")
    parser.add_argument("--report-json", default=None, help="Đường dẫn lưu báo cáo chi tiết từng phiên và từng lệnh dạng JSON")
    parser.add_argument("--stop-when-closed", default=None, help="Tự động dừng replay ngay cuối phiên mà mã chỉ định đã bán hết 100%")
    args = parser.parse_args()

    logging.basicConfig(level=logging.WARNING)
    asyncio.run(run(args))


if __name__ == "__main__":
    main()
