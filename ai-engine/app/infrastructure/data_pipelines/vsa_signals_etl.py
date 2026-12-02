"""Daily & historical backfill ETL for `vsa_signals_daily` (P3 VSA v2)."""

from __future__ import annotations

import argparse
import logging
from datetime import date, datetime, timedelta, timezone
from typing import Any

import pandas as pd
from psycopg2.extras import execute_values

from app.domain.services.quant.vsa_v2 import (
    VALIDATED_OOS_SIGNALS,
    compute_vsa_v2_signals,
)
from app.infrastructure.data_pipelines.ohlcv_backfill import get_db_conn

logger = logging.getLogger(__name__)
TZ_VN = timezone(timedelta(hours=7))


def sync_vsa_signals(
    trade_date: date | None = None,
    lookback_days: int = 180,
    write_days: int = 10,
    full_history: bool = False,
) -> dict[str, Any]:
    """Compute context-aware VSA v2 signals and upsert into `vsa_signals_daily`."""
    target_date = trade_date or datetime.now(TZ_VN).date()
    start_date = date(2020, 1, 1) if full_history else (target_date - timedelta(days=max(140, lookback_days)))
    write_cutoff = date(2020, 1, 1) if full_history else (target_date - timedelta(days=max(1, write_days)))

    conn = get_db_conn()
    cur = conn.cursor()
    try:
        cur.execute(
            """
            SELECT m.ticker, m.date,
                   COALESCE(NULLIF(m.open_adj, 0), m.close_adj) AS open_adj,
                   COALESCE(NULLIF(m.high_adj, 0), m.close_adj) AS high_adj,
                   COALESCE(NULLIF(m.low_adj, 0), m.close_adj) AS low_adj,
                   m.close_adj,
                   COALESCE(NULLIF(m.close_unadj, 0), m.close_adj) AS close_unadj,
                   COALESCE(m.volume_total, 0) AS volume_total
            FROM market_data_daily m
            JOIN stocks s ON s.symbol = m.ticker AND s.exchange IN ('HOSE', 'HSX')
            WHERE m.date >= %s
              AND m.date <= %s
              AND m.close_adj > 0
            ORDER BY m.ticker ASC, m.date ASC
            """,
            (start_date, target_date),
        )
        rows = cur.fetchall()
        if not rows:
            return {"status": "empty", "rows": 0}

        bars_df = pd.DataFrame(
            rows,
            columns=[
                "ticker",
                "date",
                "open_adj",
                "high_adj",
                "low_adj",
                "close_adj",
                "close_unadj",
                "volume_total",
            ],
        )
        sig_df = compute_vsa_v2_signals(bars_df, validated_signals=VALIDATED_OOS_SIGNALS)
        sig_df["date"] = pd.to_datetime(sig_df["date"]).dt.date
        to_write = sig_df[sig_df["date"] >= write_cutoff]
        if to_write.empty:
            return {"status": "empty", "rows": 0}

        def _opt_float(val: Any) -> float | None:
            return float(val) if pd.notna(val) else None

        upsert_rows = [
            (
                str(r.ticker),
                r.date,
                bool(r.ru_nen_v2),
                bool(r.test_cung_v2),
                bool(r.dong_tien_v2),
                bool(r.mo_mua_v2),
                float(r.vsa_score),
                str(r.signal_tier),
                bool(r.is_liquid),
                _opt_float(r.buyforce_ohlc),
                _opt_float(r.vol_ratio_ma20),
                _opt_float(r.close_adj),
                _opt_float(r.close_unadj),
                _opt_float(r.ma20),
                _opt_float(r.ma50),
            )
            for r in to_write.itertuples(index=False)
        ]

        execute_values(
            cur,
            """
            INSERT INTO vsa_signals_daily (
                symbol, date, ru_nen, test_cung, dong_tien, mo_mua,
                vsa_score, signal_tier, is_liquid, buyforce_ohlc,
                vol_ratio_ma20, close_adj, close_unadj, ma20, ma50, updated_at
            )
            VALUES %s
            ON CONFLICT (symbol, date) DO UPDATE SET
                ru_nen = EXCLUDED.ru_nen,
                test_cung = EXCLUDED.test_cung,
                dong_tien = EXCLUDED.dong_tien,
                mo_mua = EXCLUDED.mo_mua,
                vsa_score = EXCLUDED.vsa_score,
                signal_tier = EXCLUDED.signal_tier,
                is_liquid = EXCLUDED.is_liquid,
                buyforce_ohlc = EXCLUDED.buyforce_ohlc,
                vol_ratio_ma20 = EXCLUDED.vol_ratio_ma20,
                close_adj = EXCLUDED.close_adj,
                close_unadj = EXCLUDED.close_unadj,
                ma20 = EXCLUDED.ma20,
                ma50 = EXCLUDED.ma50,
                updated_at = NOW()
            """,
            upsert_rows,
            template="(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, NOW())",
            page_size=1000,
        )
        conn.commit()
        return {
            "status": "success",
            "rows": len(upsert_rows),
            "symbols": int(to_write["ticker"].nunique()),
            "latest_date": str(to_write["date"].max()),
            "validated_signals": sorted(VALIDATED_OOS_SIGNALS),
        }
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()
        conn.close()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    parser = argparse.ArgumentParser(description="VSA v2 Daily Signal ETL")
    parser.add_argument("--mode", choices=["daily", "backfill"], default="daily")
    parser.add_argument("--date", type=str, default="")
    args = parser.parse_args()
    dt = date.fromisoformat(args.date) if args.date else None
    print(sync_vsa_signals(trade_date=dt, full_history=(args.mode == "backfill")))
