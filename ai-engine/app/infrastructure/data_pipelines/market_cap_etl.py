"""Unified Vietcap IQ market-cap & VN-theme ETL (daily sync + PIT historical backfill).

Single vendor policy:
- Daily shares outstanding + ICB lv4 themes:
    POST https://iq.vietcap.com.vn/api/iq-insight-service/v1/screening/paging
    (1 HTTP call for all HSX stocks).
- Historical quarterly charter-capital shares (for point-in-time backfill):
    GET https://iq.vietcap.com.vn/api/iq-insight-service/v1/company/{symbol}/financial-statement?section=BALANCE_SHEET
    using universal field `bsa80` (Paid-in/Charter capital VND / 10,000 par value),
    with split/stock-dividend transition dates aligned to exact `adj_factor`
    (`close_adj / close_unadj`) jumps so historical market cap has zero look-ahead
    and zero artificial cliffs across ex-dates.

Safety guarantees:
- Never writes `0` into `stocks.market_cap` or `market_data_daily.market_cap`.
- On Vietcap API failure, marks `degraded=True`, preserves persisted
  `instrument_master.shares_outstanding`, and still updates daily `market_cap`
  from persisted shares * `close_unadj * 1000`.
- Respects manual theme overrides (`stock_themes.source = 'manual'`).
"""

from __future__ import annotations

import argparse
import calendar
import logging
import math
import time
from datetime import date, datetime, timedelta, timezone
from typing import Any

import httpx
from psycopg2.extras import execute_values

from app.infrastructure.data_pipelines.ohlcv_backfill import get_db_conn, is_real_stock
from app.infrastructure.vendors.vn.theme_groups import classify_theme, theme_label_vi

logger = logging.getLogger(__name__)

TZ_VN = timezone(timedelta(hours=7))
VCI_SCREENING_URL = "https://iq.vietcap.com.vn/api/iq-insight-service/v1/screening/paging"
VCI_BS_URL_TEMPLATE = (
    "https://iq.vietcap.com.vn/api/iq-insight-service/v1/company/{symbol}/financial-statement?section=BALANCE_SHEET"
)
VCI_HEADERS = {
    "Origin": "https://trading.vietcap.com.vn",
    "Referer": "https://trading.vietcap.com.vn/",
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    "Accept": "application/json",
}
VND_PER_PAR_SHARE = 10_000.0
ADJ_JUMP_MATCH_TOLERANCE = 0.08
PRE_HISTORY_SPLIT_MIN_JUMP = 1.08
PENDING_SPLIT_LOOKBACK_SESSIONS = 10
PENDING_SPLIT_MIN_JUMP = 1.02
PENDING_SPLIT_ACTION_WINDOW_DAYS = 3
PENDING_SPLIT_UPDATED_TOLERANCE = 0.95


def _quarter_end_date(year: int, quarter: int) -> date | None:
    if not (1990 <= year <= 2100) or quarter not in (1, 2, 3, 4):
        return None
    month = quarter * 3
    day = calendar.monthrange(year, month)[1]
    return date(year, month, day)


def _positive_float(value: Any) -> float | None:
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(num) or num <= 0:
        return None
    return num


def parse_vietcap_screening_items(items: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """Parse raw Vietcap IQ `/screening/paging` content rows into validated HSX records."""
    parsed: dict[str, dict[str, Any]] = {}
    for item in items or []:
        if not isinstance(item, dict):
            continue
        exchange = str(item.get("exchange") or "").strip().upper()
        if exchange not in ("HSX", "HOSE"):
            continue
        sym = str(item.get("ticker") or item.get("symbol") or "").strip().upper()
        if not sym or not is_real_stock(sym):
            continue

        market_cap = _positive_float(item.get("marketCap"))
        market_price = _positive_float(item.get("marketPrice")) or _positive_float(item.get("refPrice"))
        if market_cap is None or market_price is None:
            continue

        shares = round(market_cap / market_price)
        if shares <= 0:
            continue

        icb_lv2 = str(item.get("icbCodeLv2") or "").strip() or None
        icb_lv4 = str(item.get("icbCodeLv4") or "").strip() or None
        vi_sector = str(item.get("viSector") or "").strip() or None

        parsed[sym] = {
            "shares_outstanding": int(shares),
            "market_cap_vnd": round(market_cap),
            "market_price_vnd": market_price,
            "icb_code_lv2": icb_lv2,
            "icb_code_lv4": icb_lv4,
            "vi_sector": vi_sector,
        }
    return parsed


def fetch_vietcap_hose_screening(timeout: float = 25.0) -> dict[str, dict[str, Any]]:
    """Fetch all HSX stocks' market cap, shares outstanding, and ICB codes in 1 Vietcap IQ call."""
    last_exc: Exception | None = None
    for attempt in range(3):
        try:
            with httpx.Client(headers=VCI_HEADERS, timeout=timeout, follow_redirects=True) as client:
                resp = client.post(
                    VCI_SCREENING_URL,
                    json={"page": 0, "pageSize": 2000, "sortFields": [], "filter": []},
                )
                resp.raise_for_status()
                payload = resp.json()
            data = payload.get("data") if isinstance(payload, dict) else None
            content = data.get("content") if isinstance(data, dict) else None
            if not isinstance(content, list):
                raise TypeError("Unexpected Vietcap IQ screening payload structure")
            parsed = parse_vietcap_screening_items(content)
            if not parsed:
                raise ValueError("Vietcap IQ screening returned zero valid HSX stocks")
            return parsed
        except (httpx.HTTPError, ValueError, TypeError, OSError) as exc:
            last_exc = exc
            if attempt < 2:
                time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"Vietcap IQ screening fetch failed after retries: {last_exc}") from last_exc


def fetch_vietcap_bs_charter_history(
    symbol: str,
    client: httpx.Client | None = None,
    timeout: float = 20.0,
) -> list[tuple[date, float]]:
    """Fetch historical quarterly share counts from Vietcap IQ BALANCE_SHEET (`bsa80 / 10_000`)."""
    url = VCI_BS_URL_TEMPLATE.format(symbol=symbol.strip().upper())
    owns_client = client is None
    cli = client or httpx.Client(headers=VCI_HEADERS, timeout=timeout, follow_redirects=True)
    try:
        resp = cli.get(url)
        resp.raise_for_status()
        payload = resp.json()
    finally:
        if owns_client:
            cli.close()

    data = payload.get("data") if isinstance(payload, dict) else None
    quarters = data.get("quarters") if isinstance(data, dict) else None
    if not isinstance(quarters, list):
        return []

    by_date: dict[date, float] = {}
    for row in quarters:
        if not isinstance(row, dict):
            continue
        try:
            yr = int(row.get("yearReport"))
            qtr = int(row.get("lengthReport"))
        except (TypeError, ValueError):
            continue
        dt = _quarter_end_date(yr, qtr)
        if dt is None:
            continue
        charter_vnd = _positive_float(row.get("bsa80"))
        if charter_vnd is None:
            continue
        shares = charter_vnd / VND_PER_PAR_SHARE
        # Securities template exposes exact treasury share count (`nos361`)
        treasury_shares = _positive_float(row.get("nos361"))
        if treasury_shares is not None and treasury_shares < shares:
            shares -= treasury_shares
        if shares > 0:
            by_date[dt] = shares

    return sorted(by_date.items(), key=lambda pair: pair[0])


def _extract_adj_jumps(bars: list[dict[str, Any]]) -> list[tuple[date, float]]:
    """Return `(date, adj_factor[t] / adj_factor[t-1])` for bars with valid adj & unadj closes."""
    jumps: list[tuple[date, float]] = []
    prev_factor: float | None = None
    for bar in bars:
        c_adj = _positive_float(bar.get("close_adj"))
        c_unadj = _positive_float(bar.get("close_unadj"))
        if c_adj is None or c_unadj is None:
            continue
        factor = c_adj / c_unadj
        if prev_factor is not None and prev_factor > 0:
            jumps.append((bar["date"], factor / prev_factor))
        prev_factor = factor
    return jumps


def _find_matching_ex_date(
    jumps: list[tuple[date, float]],
    window_start: date,
    window_end: date,
    share_ratio: float,
    tolerance: float = ADJ_JUMP_MATCH_TOLERANCE,
) -> date | None:
    """Find the bar date inside `(window_start, window_end]` whose adj_factor jump matches `share_ratio`.

    1. First matches pure stock splits / stock dividends where `adj_factor` jump ≈ `share_ratio` (±tolerance).
    2. For substantial share issuances (`share_ratio >= 1.05`, e.g. rights issues where `1 < P/TERP < share_ratio`),
       falls back to the largest single-day `adj_factor` jump in `[1.03, share_ratio * (1 + tolerance)]`.
    """
    best_date: date | None = None
    best_err = float("inf")
    is_increase = share_ratio > 1.0
    candidates: list[tuple[date, float]] = []
    for bar_date, jump in jumps:
        if bar_date <= window_start or bar_date > window_end:
            continue
        if is_increase and jump <= 1.01:
            continue
        if (not is_increase) and jump >= 0.99:
            continue
        candidates.append((bar_date, jump))
        rel_err = abs(jump - share_ratio) / share_ratio
        if rel_err <= tolerance and rel_err < best_err:
            best_err = rel_err
            best_date = bar_date

    if best_date is not None:
        return best_date

    # Fallback for rights issues where subscription price reduces TERP jump below `share_ratio`
    if is_increase and share_ratio >= 1.05:
        upper = share_ratio * (1.0 + tolerance)
        rights_hits = [(dt, j) for dt, j in candidates if 1.03 <= j <= upper]
        if rights_hits:
            return max(rights_hits, key=lambda pair: pair[1])[0]

    return None


def build_pit_shares_series(
    daily_bars: list[dict[str, Any]],
    bs_quarters: list[tuple[date, float]],
    current_shares: float | None = None,
    current_date: date | None = None,
) -> list[dict[str, Any]]:
    """Construct point-in-time daily `(date, shares_outstanding, market_cap)` series.

    - Uses quarterly Vietcap IQ charter-capital milestones + current Vietcap IQ screening shares.
    - Collapses consecutive quarters with unchanged share counts so late charter-capital
      registrations (e.g. Q2 ex-date booked in Q3 BS) still find the exact ex-date jump.
    - Aligns share-count step changes (>1%) to matching `adj_factor` ex-date jumps when present
      so market cap stays continuous across splits/stock dividends with zero look-ahead.
    - For dates predating the earliest BS quarter, walks backward dividing across discrete
      split/stock-dividend `adj_factor` jumps (>= 1.08) so pre-2018 history stays consistent.
    """
    if not daily_bars:
        return []

    bars = sorted(daily_bars, key=lambda b: b["date"])
    last_bar_date = bars[-1]["date"]
    anchor_date = current_date or last_bar_date

    # 1. Deduplicate and collapse consecutive BS quarters with unchanged share counts
    milestone_map: dict[date, float] = {}
    for dt, sh in bs_quarters or []:
        sh_val = _positive_float(sh)
        if sh_val is not None:
            milestone_map[dt] = sh_val
    raw_milestones: list[tuple[date, float]] = sorted(milestone_map.items(), key=lambda p: p[0])

    milestones: list[tuple[date, float]] = []
    for dt, sh in raw_milestones:
        if not milestones or abs(sh - milestones[-1][1]) / milestones[-1][1] > 0.001:
            milestones.append((dt, sh))

    last_raw_dt = raw_milestones[-1][0] if raw_milestones else None
    cur_sh = _positive_float(current_shares)
    if cur_sh is not None:
        if not milestones:
            milestones.append((anchor_date, cur_sh))
        else:
            last_sh = milestones[-1][1]
            if last_raw_dt is None or anchor_date >= last_raw_dt:
                if abs(cur_sh - last_sh) / last_sh > 0.001:
                    milestones.append((anchor_date, cur_sh))
                elif last_raw_dt is not None and anchor_date > last_raw_dt:
                    milestones.append((last_raw_dt + timedelta(days=1), cur_sh))

    if not milestones:
        return [
            {"date": b["date"], "shares_outstanding": None, "market_cap": None}
            for b in bars
        ]

    jumps = _extract_adj_jumps(bars)

    # 2. Resolve exact effective date for each share-count regime transition
    regimes: list[tuple[date, float]] = [milestones[0]]
    for idx in range(1, len(milestones)):
        prev_eff_dt, prev_sh = regimes[-1]
        next_ms_dt, next_sh = milestones[idx]
        share_ratio = next_sh / prev_sh
        eff_dt = next_ms_dt
        if abs(share_ratio - 1.0) > 0.01:
            ex_dt = _find_matching_ex_date(jumps, prev_eff_dt, next_ms_dt, share_ratio)
            if ex_dt is not None:
                eff_dt = ex_dt
        if eff_dt <= prev_eff_dt:
            regimes[-1] = (eff_dt, next_sh)
        else:
            regimes.append((eff_dt, next_sh))

    # 3. Walk backward across pre-BS history for discrete split/stock-dividend jumps
    first_eff_dt, first_sh = regimes[0]
    pre_regimes: list[tuple[date, float]] = []
    if bars[0]["date"] < first_eff_dt:
        running_sh = first_sh
        pre_jumps = [
            (dt, j)
            for dt, j in jumps
            if dt <= first_eff_dt and (j >= PRE_HISTORY_SPLIT_MIN_JUMP or j <= 1.0 / PRE_HISTORY_SPLIT_MIN_JUMP)
        ]
        for jump_dt, j in reversed(pre_jumps):
            pre_regimes.append((jump_dt, running_sh))
            running_sh = running_sh / j
        pre_regimes.append((bars[0]["date"], running_sh))
        pre_regimes.reverse()

    all_regimes = pre_regimes + [r for r in regimes if not pre_regimes or r[0] > pre_regimes[-1][0]]

    # 4. Assign shares and compute VND market cap for every bar
    result: list[dict[str, Any]] = []
    reg_idx = 0
    num_regimes = len(all_regimes)
    for bar in bars:
        bar_date = bar["date"]
        while reg_idx + 1 < num_regimes and all_regimes[reg_idx + 1][0] <= bar_date:
            reg_idx += 1
        sh = all_regimes[reg_idx][1]
        shares_int = round(sh)
        c_unadj = _positive_float(bar.get("close_unadj"))
        market_cap = round(shares_int * c_unadj * 1000.0) if (c_unadj is not None and shares_int > 0) else None
        result.append(
            {
                "date": bar_date,
                "shares_outstanding": shares_int,
                "market_cap": market_cap,
            }
        )
    return result


def _find_recent_split_jump(
    recent_bars: list[dict[str, Any]],
    split_action_dates: list[date],
    lookback_sessions: int = PENDING_SPLIT_LOOKBACK_SESSIONS,
) -> tuple[date, float] | None:
    """Find the most recent adj_factor jump (>= 1.02) matching a STOCK_DIVIDEND/SPLIT action within ±3 days."""
    if not recent_bars or not split_action_dates:
        return None
    bars = sorted(recent_bars, key=lambda b: b["date"])
    window = bars[-(lookback_sessions + 1):]
    jumps = _extract_adj_jumps(window)
    matched: list[tuple[date, float]] = []
    for bar_date, jump in jumps:
        if jump < PENDING_SPLIT_MIN_JUMP:
            continue
        if any(abs((bar_date - act_dt).days) <= PENDING_SPLIT_ACTION_WINDOW_DAYS for act_dt in split_action_dates):
            matched.append((bar_date, jump))
    return matched[-1] if matched else None


def compute_pending_split_factor(
    recent_bars: list[dict[str, Any]],
    split_action_dates: list[date],
    prior_vietcap_shares: float | None,
    current_vietcap_shares: float,
) -> float:
    """Return 1.0 if Vietcap already reflects a recent stock split/dividend; otherwise return compensation factor."""
    prior_sh = _positive_float(prior_vietcap_shares)
    cur_sh = _positive_float(current_vietcap_shares)
    if prior_sh is None or cur_sh is None:
        return 1.0

    hit = _find_recent_split_jump(recent_bars, split_action_dates)
    if hit is None:
        return 1.0

    _, jump = hit
    shares_ratio = cur_sh / prior_sh
    if shares_ratio >= jump * PENDING_SPLIT_UPDATED_TOLERANCE:
        return 1.0
    return jump / shares_ratio


def _resolve_pending_split_adjustments(
    cur,
    screening: dict[str, dict[str, Any]],
    as_of_date: date,
) -> dict[str, float]:
    """Check symbols with recent STOCK_DIVIDEND/SPLIT actions for 0–2 session Vietcap share-count lag."""
    symbols = list(screening.keys())
    if not symbols:
        return {}

    cur.execute(
        """
        SELECT symbol, action_date
        FROM corporate_actions
        WHERE symbol = ANY(%s)
          AND action_type IN ('STOCK_DIVIDEND', 'SPLIT')
          AND action_date >= %s
          AND action_date <= %s
        ORDER BY symbol, action_date ASC
        """,
        (symbols, as_of_date - timedelta(days=25), as_of_date + timedelta(days=PENDING_SPLIT_ACTION_WINDOW_DAYS)),
    )
    actions_by_sym: dict[str, list[date]] = {}
    for sym, act_dt in cur.fetchall():
        if sym and act_dt is not None:
            actions_by_sym.setdefault(str(sym).strip().upper(), []).append(act_dt)

    if not actions_by_sym:
        return {}

    adjustments: dict[str, float] = {}
    for sym, act_dates in actions_by_sym.items():
        info = screening.get(sym)
        if not info:
            continue
        cur.execute(
            """
            SELECT date, close_adj, close_unadj
            FROM (
                SELECT date, close_adj, close_unadj
                FROM market_data_daily
                WHERE ticker = %s
                  AND date <= %s
                  AND close_unadj > 0
                  AND close_adj > 0
                ORDER BY date DESC
                LIMIT %s
            ) sub
            ORDER BY date ASC
            """,
            (sym, as_of_date, PENDING_SPLIT_LOOKBACK_SESSIONS + 5),
        )
        recent_bars = [
            {"date": r[0], "close_adj": r[1], "close_unadj": r[2]}
            for r in cur.fetchall()
        ]
        hit = _find_recent_split_jump(recent_bars, act_dates)
        if hit is None:
            continue
        jump_date, _ = hit
        cur.execute(
            """
            SELECT shares_outstanding
            FROM instrument_shares_history
            WHERE symbol = %s
              AND source = 'vietcap_iq_screening'
              AND effective_date < %s
              AND shares_outstanding > 0
            ORDER BY effective_date DESC
            LIMIT 1
            """,
            (sym, jump_date),
        )
        prior_row = cur.fetchone()
        prior_shares = float(prior_row[0]) if prior_row and prior_row[0] is not None else None
        factor = compute_pending_split_factor(
            recent_bars=recent_bars,
            split_action_dates=act_dates,
            prior_vietcap_shares=prior_shares,
            current_vietcap_shares=float(info["shares_outstanding"]),
        )
        if factor > 1.0 + 1e-6:
            adjustments[sym] = factor
    return adjustments


def _upsert_screening_snapshot(cur, screening: dict[str, dict[str, Any]], as_of_date: date) -> dict[str, Any]:
    """Upsert daily Vietcap IQ shares into instrument_master, instrument_shares_history, and stock_themes."""
    pending_adjustments = _resolve_pending_split_adjustments(cur, screening, as_of_date)
    master_rows = []
    history_rows = []
    theme_rows = []
    for sym, info in screening.items():
        raw_shares = int(info["shares_outstanding"])
        factor = pending_adjustments.get(sym, 1.0)
        effective_shares = round(raw_shares * factor)
        icb_lv4 = info.get("icb_code_lv4")
        vi_sector = info.get("vi_sector")
        theme_code = classify_theme(sym, icb_code_lv4=icb_lv4, industry=vi_sector)
        master_rows.append((sym, effective_shares))
        # Always persist raw Vietcap snapshot in history so split-lag checks stay idempotent
        history_rows.append((sym, as_of_date, raw_shares, "vietcap_iq_screening"))
        theme_rows.append((sym, theme_code, theme_label_vi(theme_code), icb_lv4, "vietcap_iq_icb4"))

    if master_rows:
        execute_values(
            cur,
            """
            INSERT INTO instrument_master (symbol, shares_outstanding, updated_at)
            VALUES %s
            ON CONFLICT (symbol) DO UPDATE SET
                shares_outstanding = COALESCE(EXCLUDED.shares_outstanding, instrument_master.shares_outstanding),
                updated_at = NOW()
            """,
            master_rows,
            template="(%s, %s, NOW())",
            page_size=500,
        )
        execute_values(
            cur,
            """
            INSERT INTO instrument_shares_history (symbol, effective_date, shares_outstanding, source, updated_at)
            VALUES %s
            ON CONFLICT (symbol, effective_date) DO UPDATE SET
                shares_outstanding = EXCLUDED.shares_outstanding,
                source = EXCLUDED.source,
                updated_at = NOW()
            """,
            history_rows,
            template="(%s, %s, %s, %s, NOW())",
            page_size=500,
        )
        execute_values(
            cur,
            """
            INSERT INTO stock_themes (symbol, theme_code, theme_label_vi, icb_code_lv4, source, updated_at)
            VALUES %s
            ON CONFLICT (symbol) DO UPDATE SET
                theme_code = EXCLUDED.theme_code,
                theme_label_vi = EXCLUDED.theme_label_vi,
                icb_code_lv4 = COALESCE(EXCLUDED.icb_code_lv4, stock_themes.icb_code_lv4),
                source = EXCLUDED.source,
                updated_at = NOW()
            WHERE COALESCE(stock_themes.source, '') <> 'manual'
            """,
            theme_rows,
            template="(%s, %s, %s, %s, %s, NOW())",
            page_size=500,
        )

    return {
        "instrument_master_upserted": len(master_rows),
        "shares_history_upserted": len(history_rows),
        "themes_upserted": len(theme_rows),
        "pending_split_adjusted": sorted(pending_adjustments.keys()),
    }


def _update_daily_and_stocks_market_cap(cur, target_date: date) -> tuple[int, int]:
    """Compute VND market_cap from persisted instrument_master.shares_outstanding * close_unadj * 1000.

    Strictly updates only when `im.shares_outstanding > 0` and `close_unadj > 0`; never writes 0.
    """
    cur.execute(
        """
        UPDATE market_data_daily m
        SET market_cap = ROUND((im.shares_outstanding::double precision * m.close_unadj * 1000.0)::numeric)::double precision
        FROM instrument_master im
        WHERE im.symbol = m.ticker
          AND im.shares_outstanding > 0
          AND m.close_unadj > 0
          AND m.date = %s
        """,
        (target_date,),
    )
    mdd_updated = max(0, int(cur.rowcount or 0))

    cur.execute(
        """
        UPDATE stocks s
        SET market_cap = ROUND((im.shares_outstanding::double precision * latest.close_unadj * 1000.0)::numeric)::bigint,
            updated_at = NOW()
        FROM instrument_master im
        JOIN LATERAL (
            SELECT m.close_unadj
            FROM market_data_daily m
            WHERE m.ticker = im.symbol
              AND m.date <= %s
              AND m.close_unadj > 0
            ORDER BY m.date DESC
            LIMIT 1
        ) latest ON TRUE
        WHERE s.symbol = im.symbol
          AND im.shares_outstanding > 0
          AND latest.close_unadj > 0
        """,
        (target_date,),
    )
    stocks_updated = max(0, int(cur.rowcount or 0))
    return mdd_updated, stocks_updated


def sync_daily_market_cap(trade_date: date | None = None) -> dict[str, Any]:
    """Daily Vietcap IQ market-cap & theme sync.

    - Fetches HSX shares_outstanding + ICB lv4 in 1 HTTP call from Vietcap IQ.
    - If Vietcap IQ is temporarily unreachable, sets `degraded=True` and still
      recomputes `market_data_daily.market_cap` and `stocks.market_cap` using
      persisted `instrument_master.shares_outstanding` (never writes 0 or NULL).
    """
    target_date = trade_date or datetime.now(TZ_VN).date()
    degraded = False
    error_msg: str | None = None
    screening: dict[str, dict[str, Any]] = {}

    try:
        screening = fetch_vietcap_hose_screening()
    except (RuntimeError, httpx.HTTPError, ValueError, TypeError, OSError) as exc:
        degraded = True
        error_msg = str(exc)
        logger.warning("Vietcap IQ screening unavailable (%s); falling back to persisted shares_outstanding", exc)

    conn = get_db_conn()
    cur = conn.cursor()
    try:
        upsert_counts = (
            _upsert_screening_snapshot(cur, screening, target_date)
            if screening
            else {
                "instrument_master_upserted": 0,
                "shares_history_upserted": 0,
                "themes_upserted": 0,
                "pending_split_adjusted": [],
            }
        )
        mdd_updated, stocks_updated = _update_daily_and_stocks_market_cap(cur, target_date)
        conn.commit()
        return {
            "status": "degraded" if degraded else "success",
            "degraded": degraded,
            "error": error_msg,
            "trade_date": target_date.isoformat(),
            "vietcap_symbols": len(screening),
            "market_data_daily_updated": mdd_updated,
            "stocks_updated": stocks_updated,
            **upsert_counts,
        }
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()
        conn.close()


def backfill_historical_market_cap(
    symbols: list[str] | None = None,
    dry_run: bool = False,
    rate_limit_seconds: float = 0.2,
    as_of_date: date | None = None,
) -> dict[str, Any]:
    """One-time / on-demand full historical PIT market-cap backfill using Vietcap IQ exclusively.

    Uses the exact same vendor (Vietcap IQ) as `sync_daily_market_cap`:
    - Screening batch for current shares + themes
    - Per-symbol `BALANCE_SHEET` (`bsa80 / 10_000`) for quarterly charter-capital history
    - `build_pit_shares_series()` to align splits to exact `adj_factor` ex-dates
    """
    target_date = as_of_date or datetime.now(TZ_VN).date()
    screening = fetch_vietcap_hose_screening()

    conn = get_db_conn()
    cur = conn.cursor()
    total_mdd_rows = 0
    total_hist_rows = 0
    processed_symbols = 0
    failed_symbols: list[str] = []

    try:
        if symbols is None:
            cur.execute("SELECT symbol FROM stocks WHERE exchange IN ('HOSE', 'HSX') ORDER BY symbol")
            target_symbols = [r[0] for r in cur.fetchall() if is_real_stock(r[0])]
        else:
            target_symbols = [str(s).strip().upper() for s in symbols if is_real_stock(str(s).strip().upper())]

        if not dry_run and screening:
            _upsert_screening_snapshot(cur, screening, target_date)
            conn.commit()

        with httpx.Client(headers=VCI_HEADERS, timeout=20.0, follow_redirects=True) as client:
            for idx, sym in enumerate(target_symbols):
                try:
                    cur.execute(
                        """
                        SELECT date, close_adj, close_unadj
                        FROM market_data_daily
                        WHERE ticker = %s AND close_unadj > 0
                        ORDER BY date ASC
                        """,
                        (sym,),
                    )
                    bars = [
                        {"date": r[0], "close_adj": r[1], "close_unadj": r[2]}
                        for r in cur.fetchall()
                    ]
                    if not bars:
                        continue

                    bs_quarters = fetch_vietcap_bs_charter_history(sym, client=client)
                    cur_info = screening.get(sym)
                    cur_shares = float(cur_info["shares_outstanding"]) if cur_info else None

                    series = build_pit_shares_series(
                        daily_bars=bars,
                        bs_quarters=bs_quarters,
                        current_shares=cur_shares,
                        current_date=target_date,
                    )
                    mdd_updates = [
                        (sym, row["date"], float(row["market_cap"]))
                        for row in series
                        if row["market_cap"] is not None and row["market_cap"] > 0
                    ]
                    hist_rows = [
                        (sym, q_dt, round(q_sh), "vietcap_iq_bs")
                        for q_dt, q_sh in bs_quarters
                        if q_sh > 0
                    ]

                    if not dry_run:
                        if hist_rows:
                            execute_values(
                                cur,
                                """
                                INSERT INTO instrument_shares_history
                                    (symbol, effective_date, shares_outstanding, source, updated_at)
                                VALUES %s
                                ON CONFLICT (symbol, effective_date) DO UPDATE SET
                                    shares_outstanding = EXCLUDED.shares_outstanding,
                                    source = EXCLUDED.source,
                                    updated_at = NOW()
                                WHERE instrument_shares_history.source <> 'vietcap_iq_screening'
                                """,
                                hist_rows,
                                template="(%s, %s, %s, %s, NOW())",
                                page_size=500,
                            )
                        if mdd_updates:
                            execute_values(
                                cur,
                                """
                                UPDATE market_data_daily AS m
                                SET market_cap = v.market_cap
                                FROM (VALUES %s) AS v(ticker, dt, market_cap)
                                WHERE m.ticker = v.ticker
                                  AND m.date = v.dt::date
                                """,
                                mdd_updates,
                                page_size=1000,
                            )
                        conn.commit()

                    processed_symbols += 1
                    total_mdd_rows += len(mdd_updates)
                    total_hist_rows += len(hist_rows)
                except Exception as exc:  # noqa: BLE001 - isolate per-symbol backfill failures
                    if not dry_run:
                        conn.rollback()
                    failed_symbols.append(sym)
                    logger.warning("Historical market_cap backfill failed for %s: %s", sym, exc)

                if rate_limit_seconds > 0 and idx + 1 < len(target_symbols):
                    time.sleep(rate_limit_seconds)

        stocks_updated = 0
        if not dry_run:
            _, stocks_updated = _update_daily_and_stocks_market_cap(cur, target_date)
            conn.commit()

        return {
            "status": "success" if not failed_symbols else "partial",
            "dry_run": dry_run,
            "processed_symbols": processed_symbols,
            "failed_symbols": failed_symbols,
            "market_data_daily_rows": total_mdd_rows,
            "shares_history_rows": total_hist_rows,
            "stocks_updated": stocks_updated,
        }
    finally:
        cur.close()
        conn.close()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    parser = argparse.ArgumentParser(description="Vietcap IQ Market Cap & Theme ETL")
    parser.add_argument("--mode", choices=["daily", "backfill"], default="daily")
    parser.add_argument("--symbols", type=str, default="", help="Comma-separated symbols for backfill")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--date", type=str, default="", help="YYYY-MM-DD trade date")
    args = parser.parse_args()

    parsed_date = date.fromisoformat(args.date) if args.date else None
    if args.mode == "daily":
        print(sync_daily_market_cap(trade_date=parsed_date))
    else:
        syms = [s.strip().upper() for s in args.symbols.split(",") if s.strip()] or None
        print(backfill_historical_market_cap(symbols=syms, dry_run=args.dry_run, as_of_date=parsed_date))
