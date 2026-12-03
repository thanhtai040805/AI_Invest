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
    assert resolve_signal_tier("ru_nen_v2", validated_signals=frozenset()) == "descriptive"
    assert resolve_signal_tier("dong_tien_v2", validated_signals=frozenset({"dong_tien_v2"})) == "validated"
