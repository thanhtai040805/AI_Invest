"""TDD tests for P3: Signal Evaluation Harness (VN T+1 open, T+2.5 settlement, 0.40% cost,
ceiling/floor lock checks, date-clustered t-stats, Bonferroni) and VSA v2 context events."""

from __future__ import annotations

from datetime import date, timedelta

import pandas as pd
import pytest

from app.domain.services.quant.signal_eval_harness import (
    ROUND_TRIP_COST,
    evaluate_binary_signal,
    prepare_forward_returns_panel,
)
from app.domain.services.quant.vsa_v2 import (
    VALIDATED_OOS_SIGNALS,
    VALIDATED_TRADING_OOS_SIGNALS,
    compute_quiet_leader_signals,
    compute_vsa_v2_signals,
    resolve_signal_tier,
)


def _make_synthetic_panel(n_days: int = 90) -> tuple[pd.DataFrame, pd.DataFrame]:
    start = date(2025, 1, 2)
    dates = [start + timedelta(days=i) for i in range(n_days)]
    rows = []
    for i, dt in enumerate(dates):
        # Tight 25-day base around 20.0 (days 40..64), shakeout on day 65, supply test on day 66, pocket pivot on day 67
        if i < 40:
            c = 18.0 + i * 0.05
            o, h, l, v = c, c * 1.01, c * 0.99, 300_000
        elif i < 65:
            c = 20.0 + (0.2 if i % 2 == 0 else -0.2)
            o, h, l, v = c, 20.6, 19.6, 250_000 if i % 2 == 0 else 280_000
        elif i == 65:
            # Shakeout (ru_nen_v2): dips below 19.6 support to 19.2, closes back at 20.1 (upper half)
            o, h, l, c, v = 19.8, 20.2, 19.2, 20.1, 350_000
        elif i == 66:
            # Supply test (test_cung_v2): dry volume (120k < 0.65 * ~265k), narrow spread, upper close
            o, h, l, c, v = 20.0, 20.25, 19.95, 20.2, 120_000
        elif i == 67:
            # Pocket pivot (dong_tien_v2): above MA50, up close in upper half, vol > max down-day vol in 10d
            o, h, l, c, v = 20.25, 21.0, 20.2, 20.9, 600_000
        else:
            c = 20.9 + (i - 67) * 0.25
            o, h, l, v = c - 0.1, c + 0.15, c - 0.15, 320_000

        rows.append(
            {
                "ticker": "FPT",
                "date": dt,
                "open_adj": o,
                "high_adj": h,
                "low_adj": l,
                "close_adj": c,
                "close_unadj": c,
                "volume_total": v,
            }
        )
    vni_df = pd.DataFrame({"date": dates, "close_adj": [1200.0] * n_days})
    return pd.DataFrame(rows), vni_df


def test_vsa_v2_detects_contextual_shakeout_supply_test_and_pocket_pivot_selectively():
    bars_df, _ = _make_synthetic_panel()
    sig_df = compute_vsa_v2_signals(bars_df)
    by_idx = sig_df.reset_index(drop=True)

    assert bool(by_idx.loc[65, "ru_nen_v2"]) is True
    assert bool(by_idx.loc[66, "test_cung_v2"]) is True
    assert bool(by_idx.loc[67, "dong_tien_v2"]) is True

    # Low selectivity across the entire 90-day series (must NOT spam flags like legacy 23-41%)
    assert by_idx["ru_nen_v2"].mean() <= 0.05
    assert by_idx["test_cung_v2"].mean() <= 0.05
    assert by_idx["dong_tien_v2"].mean() <= 0.05


def test_harness_enforces_t1_open_entry_round_trip_cost_and_ceiling_lock_exclusion():
    assert ROUND_TRIP_COST == pytest.approx(0.004, abs=1e-9)
    start = date(2026, 2, 1)
    dates = [start + timedelta(days=i) for i in range(15)]
    rows = []
    for i, dt in enumerate(dates):
        # Day 2: normal signal, Day 3 opens at 10.0, Day 8 (5d later) closes at 11.0 -> +10% gross, +9.6% net
        # Day 4: ceiling-locked T+1 open (Day 5 opens at +7% ceiling -> must be skipped!)
        if i == 5:
            o, h, l, c = 10.70, 10.70, 10.70, 10.70
        elif i >= 8:
            o, h, l, c = 11.0, 11.0, 11.0, 11.0
        else:
            o, h, l, c = 10.0, 10.1, 9.9, 10.0
        rows.append(
            {
                "ticker": "VCB",
                "date": dt,
                "open_adj": o,
                "high_adj": h,
                "low_adj": l,
                "close_adj": c,
                "close_unadj": c,
                "volume_total": 500_000,
                "sig": i in (2, 4),
            }
        )
    bars = pd.DataFrame(rows)
    vni = pd.DataFrame({"date": dates, "close_adj": [1000.0] * len(dates)})
    panel = prepare_forward_returns_panel(bars, vni, horizons=(5,))
    # Signal on day 4 has T+1 open = 10.70 vs day 4 close = 10.00 (+7.0% >= 6.9% ceiling lock!) -> entry_locked=True
    assert bool(panel.loc[panel["date"] == dates[4], "entry_ceiling_locked"].iloc[0]) is True
    assert bool(panel.loc[panel["date"] == dates[2], "entry_ceiling_locked"].iloc[0]) is False

    res = evaluate_binary_signal(panel, "sig", horizon=5, n_trials=1)
    assert res["n_events"] == 1  # day 4 excluded as ceiling-locked
    assert res["ceiling_locked_skipped"] == 1
    assert res["mean_gross_return_pct"] == pytest.approx(10.0, abs=1e-3)
    assert res["mean_net_return_pct"] == pytest.approx(9.6, abs=1e-3)
    assert res["mean_excess_return_pct"] == pytest.approx(9.6, abs=1e-3)


def test_signal_tier_gate_never_promotes_unvalidated_events():
    assert VALIDATED_OOS_SIGNALS == frozenset()
    assert VALIDATED_TRADING_OOS_SIGNALS == frozenset({"trading_top5_r2_20d"})
    assert resolve_signal_tier("ru_nen_v2", validated_signals=frozenset()) == "descriptive"
    assert resolve_signal_tier("dong_tien_v2", validated_signals=frozenset({"dong_tien_v2"})) == "validated"


def _make_multi_stock_stage2_panel(n_days: int = 230) -> tuple[pd.DataFrame, pd.DataFrame]:
    start = date(2025, 1, 2)
    dates = [start + timedelta(days=i) for i in range(n_days)]
    rows = []

    # 8 stocks:
    # - 6 clean Stage-2 quiet leaders (LDR1..LDR6) with progressively tighter/lower-vol profiles (LDR1 tightest)
    # - CHASE: Stage-2 but +12% 5d rip on last day -> must fail anti-chase gate (quiet_leader_score = NaN)
    # - BEAR: Below MA200 downtrend -> must fail Stage-2 gate (quiet_leader_score = NaN)
    configs = [
        ("LDR1", 0.08, 0.004, 0.0015, 500_000, False, False),
        ("LDR2", 0.075, 0.006, 0.003, 500_000, False, False),
        ("LDR3", 0.07, 0.009, 0.005, 500_000, False, False),
        ("LDR4", 0.065, 0.012, 0.008, 500_000, False, False),
        ("LDR5", 0.06, 0.015, 0.011, 500_000, False, False),
        ("LDR6", 0.055, 0.020, 0.018, 500_000, False, False),
        ("CHASE", 0.07, 0.008, 0.005, 500_000, True, False),
        ("BEAR", -0.05, 0.012, 0.012, 500_000, False, True),
    ]
    for sym, slope, base_spread, tail_spread, base_vol, is_chase, is_bear in configs:
        for i, dt in enumerate(dates):
            c = max(5.0, (40.0 if is_bear else 20.0) + i * slope)
            if is_chase and i >= n_days - 4:
                c *= 1.0 + 0.03 * (i - (n_days - 5))
            sp = tail_spread if i >= n_days - 6 else base_spread
            o = c * (1.0 - sp * 0.4)
            h = c * (1.0 + sp * 0.6)
            l = c * (1.0 - sp * 0.6)
            v = base_vol * (2.5 if (is_chase and i == n_days - 1) else 1.0)
            rows.append(
                {
                    "ticker": sym,
                    "date": dt,
                    "open_adj": o,
                    "high_adj": h,
                    "low_adj": l,
                    "close_adj": c,
                    "close_unadj": c,
                    "volume_total": v,
                }
            )

    # VN-Index: above MA50 until day n_days-10, then drops below MA50 on last 5 days
    vni_rows = []
    for i, dt in enumerate(dates):
        vc = 1200.0 + i * 1.0
        if i >= n_days - 5:
            vc = 1150.0  # sharply below MA50
        vni_rows.append({"date": dt, "close_adj": vc})
    return pd.DataFrame(rows), pd.DataFrame(vni_rows)


def test_quiet_leader_enforces_stage2_anti_chase_top5_and_vni_regime_gate():
    bars_df, vni_df = _make_multi_stock_stage2_panel(n_days=230)
    vsa_df = compute_vsa_v2_signals(bars_df, validated_signals=VALIDATED_OOS_SIGNALS)
    out = compute_quiet_leader_signals(vsa_df, vni_df=vni_df, validated_trading_signals=VALIDATED_TRADING_OOS_SIGNALS)

    dates = sorted(out["date"].unique())
    up_day = dates[-10]    # VNI > MA50
    down_day = dates[-1]   # VNI <= MA50

    up_slice = out[out["date"] == up_day].set_index("ticker")
    assert bool(up_slice.loc["LDR1", "vni_above_ma50"]) is True
    assert pd.isna(up_slice.loc["BEAR", "quiet_leader_score"])
    assert pd.notna(up_slice.loc["LDR1", "quiet_leader_score"])
    # Tightest & lowest-volatility leader outranks noisiest Stage-2 stock
    assert up_slice.loc["LDR1", "quiet_leader_score"] > up_slice.loc["LDR6", "quiet_leader_score"]
    # Exactly Top-5 get trading_top5_signal when VNI > MA50
    assert int(up_slice["trading_top5_signal"].sum()) == 5
    assert bool(up_slice.loc["LDR1", "trading_top5_signal"]) is True
    assert bool(up_slice.loc["BEAR", "trading_top5_signal"]) is False

    # On final day: CHASE fails anti-chase gate AND VNI <= MA50 locks all Top-5 signals fail-closed
    down_slice = out[out["date"] == down_day].set_index("ticker")
    assert bool(down_slice.loc["LDR1", "vni_above_ma50"]) is False
    assert pd.isna(down_slice.loc["CHASE", "quiet_leader_score"])
    assert pd.isna(down_slice.loc["BEAR", "quiet_leader_score"])
    assert pd.notna(down_slice.loc["LDR1", "quiet_leader_score"])
    assert int(down_slice["trading_top5_signal"].sum()) == 0

    # Fail closed when VNI data is missing or validated_trading_signals is empty
    no_vni = compute_quiet_leader_signals(vsa_df, vni_df=None, validated_trading_signals=VALIDATED_TRADING_OOS_SIGNALS)
    assert int(no_vni["trading_top5_signal"].sum()) == 0
    assert bool(no_vni["vni_above_ma50"].any()) is False

    unvalidated = compute_quiet_leader_signals(vsa_df, vni_df=vni_df, validated_trading_signals=frozenset())
    assert int(unvalidated["trading_top5_signal"].sum()) == 0
    # VSA v2 candle mo_mua remains locked untouched
    assert bool(out["mo_mua_v2"].any()) is False

    # Malformed OHLC guard: inverted high < low and negative close_adj cannot produce negative atr_20 or >100 buyforce_20d
    bad_df = bars_df[bars_df["ticker"] == "LDR1"].copy()
    bad_df["ticker"] = "BAD1"
    bad_df.iloc[-3, bad_df.columns.get_loc("high_adj")] = bad_df.iloc[-3]["low_adj"] * 0.9
    bad_df.iloc[-2, bad_df.columns.get_loc("close_adj")] = -5.0
    mixed = pd.concat([bars_df, bad_df], ignore_index=True)
    mixed_out = compute_quiet_leader_signals(mixed, vni_df=vni_df, validated_trading_signals=VALIDATED_TRADING_OOS_SIGNALS)
    bad_tail = mixed_out[mixed_out["ticker"] == "BAD1"].iloc[-1]
    assert bad_tail["buyforce_20d"] <= 100.0 and bad_tail["buyforce_20d"] >= 0.0
    assert pd.isna(bad_tail["atr_20"]) or bad_tail["atr_20"] >= 0.0
