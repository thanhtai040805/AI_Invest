"""Shared liquid HOSE stock universe filter for /sectors, /discovery, and backtest evaluation.

Single source of truth for liquidity thresholds across AIInvest:
- 20-session average traded value (close_unadj * 1000 * volume_total) >= 3,000,000,000 VND
- At least 60 valid trading sessions up to and including the evaluation date
"""

from __future__ import annotations

from datetime import date

import pandas as pd

MIN_AVG_TRADED_VALUE_20D_VND: int = 3_000_000_000
MIN_TRADING_SESSIONS: int = 60
LIQUIDITY_WINDOW_SESSIONS: int = 20
VND_PER_KVND: float = 1000.0


def filter_liquid_universe_df(
    df: pd.DataFrame,
    as_of_date: date | None = None,
    min_avg_traded_value_vnd: float = MIN_AVG_TRADED_VALUE_20D_VND,
    min_sessions: int = MIN_TRADING_SESSIONS,
    window_sessions: int = LIQUIDITY_WINDOW_SESSIONS,
) -> list[str]:
    """Return sorted tickers passing the liquid universe gate as of `as_of_date`.

    Expects columns: `ticker` (or `symbol`), `date`, `close_unadj` (kVND), `volume_total`.
    """
    if df is None or df.empty:
        return []

    ticker_col = "ticker" if "ticker" in df.columns else "symbol"
    work = df[[ticker_col, "date", "close_unadj", "volume_total"]].copy()
    work["date"] = pd.to_datetime(work["date"]).dt.date
    if as_of_date is not None:
        work = work[work["date"] <= as_of_date]

    work["close_unadj"] = pd.to_numeric(work["close_unadj"], errors="coerce")
    work["volume_total"] = pd.to_numeric(work["volume_total"], errors="coerce").fillna(0.0)
    work = work[work["close_unadj"] > 0]
    if work.empty:
        return []

    work["traded_value_vnd"] = work["close_unadj"] * VND_PER_KVND * work["volume_total"]
    work = work.sort_values([ticker_col, "date"])

    session_counts = work.groupby(ticker_col)["date"].count()
    eligible_history = session_counts[session_counts >= min_sessions].index
    if len(eligible_history) == 0:
        return []

    recent = work[work[ticker_col].isin(eligible_history)].groupby(ticker_col, sort=False).tail(window_sessions)
    avg_val = recent.groupby(ticker_col)["traded_value_vnd"].mean()
    passed = avg_val[avg_val >= min_avg_traded_value_vnd].index.tolist()
    return sorted(str(t) for t in passed)


def liquid_universe_sql_cte(
    as_of_date_expr: str = "CURRENT_DATE",
    min_avg_traded_value_vnd: int = MIN_AVG_TRADED_VALUE_20D_VND,
    min_sessions: int = MIN_TRADING_SESSIONS,
    window_sessions: int = LIQUIDITY_WINDOW_SESSIONS,
) -> str:
    """Return a reusable PostgreSQL CTE body (`liquid_universe`) selecting eligible HOSE tickers."""
    return f"""liquid_universe AS (
    WITH ranked_bars AS (
        SELECT d.ticker,
               (d.close_unadj * 1000.0 * COALESCE(d.volume_total, 0)) AS traded_value_vnd,
               ROW_NUMBER() OVER (PARTITION BY d.ticker ORDER BY d.date DESC) AS rn,
               COUNT(*) OVER (PARTITION BY d.ticker) AS total_sessions
        FROM market_data_daily d
        JOIN stocks s ON s.symbol = d.ticker AND s.exchange IN ('HOSE', 'HSX')
        WHERE d.date <= {as_of_date_expr}
          AND d.close_unadj > 0
    )
    SELECT ticker,
           AVG(traded_value_vnd) FILTER (WHERE rn <= {int(window_sessions)}) AS avg_traded_value_20d_vnd,
           MAX(total_sessions)::int AS total_sessions
    FROM ranked_bars
    GROUP BY ticker
    HAVING MAX(total_sessions) >= {int(min_sessions)}
       AND AVG(traded_value_vnd) FILTER (WHERE rn <= {int(window_sessions)}) >= {int(min_avg_traded_value_vnd)}
)"""
