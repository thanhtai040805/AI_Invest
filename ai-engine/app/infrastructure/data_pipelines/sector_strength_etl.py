"""Daily & historical backfill ETL for `theme_index_daily` (Sector Strength v2)."""

from __future__ import annotations

import argparse
import logging
from datetime import date, datetime, timedelta, timezone
from typing import Any

import pandas as pd
from psycopg2.extras import execute_values

from app.domain.services.quant.sector_strength_v2 import compute_theme_daily_indices
from app.infrastructure.data_pipelines.ohlcv_backfill import get_db_conn
from app.infrastructure.vendors.vn.theme_groups import classify_theme, theme_label_vi

logger = logging.getLogger(__name__)
TZ_VN = timezone(timedelta(hours=7))


def _load_theme_map(cur) -> dict[str, tuple[str, str]]:
    """Load symbol -> (theme_code, theme_label_vi) from `stock_themes` with fallback to `stocks`."""
    cur.execute(
        """
        SELECT s.symbol,
               COALESCE(st.theme_code, '') AS theme_code,
               COALESCE(st.theme_label_vi, '') AS theme_label_vi,
               st.icb_code_lv4,
               s.industry
        FROM stocks s
        LEFT JOIN stock_themes st ON st.symbol = s.symbol
        WHERE s.exchange IN ('HOSE', 'HSX')
        """
    )
    themes_map: dict[str, tuple[str, str]] = {}
    for sym, t_code, t_label, icb_lv4, industry in cur.fetchall():
        code = t_code or classify_theme(sym, icb_code_lv4=icb_lv4, industry=industry)
        label = t_label or theme_label_vi(code)
        themes_map[str(sym).strip().upper()] = (code, label)
    return themes_map


def rebase_daily_levels(
    write_df: pd.DataFrame,
    prior_levels: dict[tuple[str, str], float],
) -> pd.DataFrame:
    """Chain `level` smoothly from stored prior-day levels so daily upserts never break historical series."""
    if write_df is None or write_df.empty or not prior_levels:
        return write_df.copy() if write_df is not None else pd.DataFrame()

    out = write_df.sort_values(["theme_code", "weighting", "date"]).reset_index(drop=True)
    for (theme_code, weighting), idx in out.groupby(["theme_code", "weighting"], sort=False).groups.items():
        prior = prior_levels.get((str(theme_code), str(weighting)))
        if prior is None or prior <= 0:
            continue
        lvl = float(prior)
        rebased_vals: list[float] = []
        for ret_pct in out.loc[idx, "ret_1d"]:
            ret_val = float(ret_pct) if pd.notna(ret_pct) else 0.0
            lvl *= 1.0 + ret_val / 100.0
            rebased_vals.append(round(lvl, 4))
        out.loc[idx, "level"] = rebased_vals
    return out.sort_values(["date", "theme_code", "weighting"]).reset_index(drop=True)


def sync_theme_indices(
    trade_date: date | None = None,
    lookback_days: int = 420,
    full_history: bool = False,
    daily_write_days: int = 10,
) -> dict[str, Any]:
    """Compute and upsert `theme_index_daily` (`cap_25` and `equal`) for HOSE VN themes."""
    target_date = trade_date or datetime.now(TZ_VN).date()
    start_date = date(2015, 1, 1) if full_history else (target_date - timedelta(days=max(180, lookback_days)))

    conn = get_db_conn()
    cur = conn.cursor()
    try:
        themes_map = _load_theme_map(cur)
        if not themes_map:
            return {"status": "skipped", "reason": "no_hose_stocks", "rows": 0}

        cur.execute(
            """
            SELECT m.ticker, m.date, m.close_adj, m.close_unadj, m.volume_total,
                   m.market_cap AS market_cap
            FROM market_data_daily m
            JOIN stocks s ON s.symbol = m.ticker AND s.exchange IN ('HOSE', 'HSX')
            WHERE m.date >= %s
              AND m.date <= %s
              AND m.close_adj > 0
            ORDER BY m.ticker ASC, m.date ASC
            """,
            (start_date, target_date),
        )
        bars_rows = cur.fetchall()
        bars_df = pd.DataFrame(
            bars_rows,
            columns=["ticker", "date", "close_adj", "close_unadj", "volume_total", "market_cap"],
        )

        cur.execute(
            """
            SELECT date, close_adj
            FROM market_data_daily
            WHERE ticker IN ('VNINDEX', 'VN-INDEX')
              AND date >= %s
              AND date <= %s
              AND close_adj > 0
            ORDER BY date ASC
            """,
            (start_date, target_date),
        )
        vni_df = pd.DataFrame(cur.fetchall(), columns=["date", "close_adj"])

        result_df = compute_theme_daily_indices(bars_df, themes_map, vni_df)
        if result_df.empty:
            return {"status": "empty", "rows": 0, "themes": 0}

        write_df = result_df
        if not full_history:
            cur.execute("SELECT MAX(date) FROM theme_index_daily")
            latest_row = cur.fetchone()
            latest_stored = latest_row[0] if latest_row and latest_row[0] is not None else None
            if latest_stored is not None:
                default_cutoff = target_date - timedelta(days=daily_write_days)
                effective_cutoff = min(default_cutoff, latest_stored + timedelta(days=1))
                write_df = result_df[result_df["date"] >= effective_cutoff].copy()
                if not write_df.empty:
                    cur.execute(
                        """
                        SELECT DISTINCT ON (theme_code, weighting) theme_code, weighting, level
                        FROM theme_index_daily
                        WHERE date < %s
                        ORDER BY theme_code, weighting, date DESC
                        """,
                        (effective_cutoff,),
                    )
                    prior_levels = {
                        (str(t), str(w)): float(lvl)
                        for t, w, lvl in cur.fetchall()
                        if lvl is not None and float(lvl) > 0
                    }
                    write_df = rebase_daily_levels(write_df, prior_levels)

        if write_df.empty:
            return {"status": "empty", "rows": 0, "themes": 0}

        upsert_rows = [
            (
                row.date,
                row.theme_code,
                row.theme_label_vi,
                row.weighting,
                float(row.ret_1d),
                float(row.level),
                float(row.vni_ret_1d) if pd.notna(row.vni_ret_1d) else None,
                int(row.n_members),
                int(row.liquid_members),
                float(row.cap_coverage),
                bool(row.degraded),
            )
            for row in write_df.itertuples(index=False)
        ]

        execute_values(
            cur,
            """
            INSERT INTO theme_index_daily (
                date, theme_code, theme_label_vi, weighting,
                ret_1d, level, vni_ret_1d,
                n_members, liquid_members, cap_coverage, degraded, updated_at
            )
            VALUES %s
            ON CONFLICT (date, theme_code, weighting) DO UPDATE SET
                theme_label_vi = EXCLUDED.theme_label_vi,
                ret_1d = EXCLUDED.ret_1d,
                level = EXCLUDED.level,
                vni_ret_1d = EXCLUDED.vni_ret_1d,
                n_members = EXCLUDED.n_members,
                liquid_members = EXCLUDED.liquid_members,
                cap_coverage = EXCLUDED.cap_coverage,
                degraded = EXCLUDED.degraded,
                updated_at = NOW()
            """,
            upsert_rows,
            template="(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, NOW())",
            page_size=1000,
        )
        conn.commit()
        return {
            "status": "success",
            "rows": len(upsert_rows),
            "themes": int(write_df["theme_code"].nunique()),
            "dates": int(write_df["date"].nunique()),
            "latest_date": str(write_df["date"].max()),
        }
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()
        conn.close()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    parser = argparse.ArgumentParser(description="Sector Strength v2 Theme Index ETL")
    parser.add_argument("--mode", choices=["daily", "backfill"], default="daily")
    parser.add_argument("--date", type=str, default="")
    args = parser.parse_args()
    dt = date.fromisoformat(args.date) if args.date else None
    print(sync_theme_indices(trade_date=dt, full_history=(args.mode == "backfill")))
