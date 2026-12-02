"""TDD tests for P2: Sector Strength v2 (25%-capped PIT market-cap theme indices,
liquid-universe filtering, ratio/spread RS, and deterministic idempotency)."""

from __future__ import annotations

from datetime import date, timedelta

import pandas as pd
import pytest

from app.domain.services.quant.sector_strength_v2 import (
    MAX_CONSTITUENT_WEIGHT,
    apply_capped_weights,
    compute_relative_strength,
    compute_theme_daily_indices,
)


def test_apply_capped_weights_enforces_25pct_ceiling_and_redistribution():
    assert MAX_CONSTITUENT_WEIGHT == 0.25
    # Dominant megacap (80%) + 4 smaller stocks (5% each) -> megacap capped at 25%, rest redistributed proportionally
    caps = {"VCB": 800.0, "TCB": 50.0, "MBB": 50.0, "ACB": 50.0, "STB": 50.0}
    weights = apply_capped_weights(caps, max_weight=0.25)
    assert pytest.approx(sum(weights.values()), abs=1e-9) == 1.0
    assert weights["VCB"] == pytest.approx(0.25, abs=1e-9)
    for sym in ("TCB", "MBB", "ACB", "STB"):
        assert weights[sym] == pytest.approx(0.75 / 4.0, abs=1e-9)

    # Small theme with n=3: impossible for all weights <= 0.25 and sum=1; effective cap is 1/3
    small = apply_capped_weights({"BVH": 500.0, "BIC": 50.0, "BMI": 50.0}, max_weight=0.25)
    assert pytest.approx(sum(small.values()), abs=1e-9) == 1.0
    assert max(small.values()) <= (1.0 / 3.0) + 1e-9


def test_compute_relative_strength_supports_multiplicative_ratio_and_spread():
    # Origin = 0.0; 2 daily returns: theme +10%, +10% (compounded +21%); VNI +0%, +10% (compounded +10%)
    theme_rets = [5.0, 10.0, 10.0]  # index 0 is origin day (ignored in compounding)
    vni_rets = [1.0, 0.0, 10.0]

    ratio = compute_relative_strength(theme_rets, vni_rets, formula="ratio")
    assert ratio[0] == 0.0
    assert ratio[1] == pytest.approx(10.0, abs=1e-6)
    # (1.21 / 1.10 - 1) * 100 = 10.0%
    assert ratio[2] == pytest.approx(10.0, abs=1e-6)

    spread = compute_relative_strength(theme_rets, vni_rets, formula="spread")
    assert spread[0] == 0.0
    assert spread[1] == pytest.approx(10.0, abs=1e-6)
    # (0.21 - 0.10) * 100 = 11.0%
    assert spread[2] == pytest.approx(11.0, abs=1e-6)


def test_compute_theme_daily_indices_filters_illiquid_and_is_deterministic():
    start = date(2026, 6, 1)
    dates = [start + timedelta(days=i) for i in range(65)]
    rows = []
    # 5 liquid bank stocks (each 4B VND/day, >= 60 sessions) + 1 illiquid microcap (0.2B VND/day, huge +6% jumps)
    caps = {"VCB": 500e12, "CTG": 200e12, "BID": 200e12, "TCB": 200e12, "MBB": 150e12, "TINY": 1e12}
    for idx, dt in enumerate(dates):
        for sym, mcap in caps.items():
            is_tiny = sym == "TINY"
            # On final day, VCB +2%, other 4 liquid banks +0%, TINY +6% (must be excluded by liquidity filter)
            ret = 0.0
            if idx == len(dates) - 1:
                ret = 0.06 if is_tiny else (0.02 if sym == "VCB" else 0.0)
            price = 20.0 * (1.0 + ret)
            vol = 10_000 if is_tiny else 200_000  # 0.2B vs 4B VND/day
            rows.append(
                {
                    "ticker": sym,
                    "date": dt,
                    "close_adj": price,
                    "close_unadj": price,
                    "volume_total": vol,
                    "market_cap": mcap,
                }
            )
    bars_df = pd.DataFrame(rows)
    vni_df = pd.DataFrame({"date": dates, "close_adj": [1200.0 + i for i in range(len(dates))]})
    themes_map = {sym: ("NGAN_HANG", "Ngân hàng") for sym in caps}

    out1 = compute_theme_daily_indices(bars_df, themes_map, vni_df)
    out2 = compute_theme_daily_indices(bars_df, themes_map, vni_df)
    pd.testing.assert_frame_equal(out1, out2)

    last_dt = dates[-1]
    cap_row = out1[(out1["date"] == last_dt) & (out1["weighting"] == "cap_25")].iloc[0]
    eq_row = out1[(out1["date"] == last_dt) & (out1["weighting"] == "equal")].iloc[0]

    # TINY excluded -> liquid_members == 5, cap_coverage == 1.0, degraded == False
    assert cap_row["liquid_members"] == 5
    assert cap_row["cap_coverage"] == pytest.approx(1.0)
    assert bool(cap_row["degraded"]) is False
    # VCB capped at 25% weight -> cap_25 return = 0.25 * 2.0% = +0.50% (NOT uncapped 500/1250 = 40% -> 0.80%)
    assert cap_row["ret_1d"] == pytest.approx(0.50, abs=1e-4)
    # Equal weight across 5 liquid banks -> 0.20 * 2.0% = +0.40%
    assert eq_row["ret_1d"] == pytest.approx(0.40, abs=1e-4)


def test_compute_theme_daily_indices_marks_degraded_when_cap_coverage_below_95pct():
    start = date(2026, 6, 1)
    dates = [start + timedelta(days=i) for i in range(62)]
    rows = []
    for idx, dt in enumerate(dates):
        for sym, mcap in (("SSI", 50e12), ("VCI", 0.0), ("HCM", 0.0), ("VND", 0.0)):
            price = 25.0 * (1.02 if (idx == len(dates) - 1 and sym == "SSI") else 1.0)
            rows.append(
                {
                    "ticker": sym,
                    "date": dt,
                    "close_adj": price,
                    "close_unadj": price,
                    "volume_total": 300_000,
                    "market_cap": mcap if mcap > 0 else None,
                }
            )
    bars_df = pd.DataFrame(rows)
    vni_df = pd.DataFrame({"date": dates, "close_adj": [1200.0] * len(dates)})
    themes_map = {sym: ("CHUNG_KHOAN", "Chứng khoán") for sym in ("SSI", "VCI", "HCM", "VND")}

    out = compute_theme_daily_indices(bars_df, themes_map, vni_df)
    last_cap = out[(out["date"] == dates[-1]) & (out["weighting"] == "cap_25")].iloc[0]
    assert bool(last_cap["degraded"]) is True
    assert last_cap["cap_coverage"] == pytest.approx(0.25)
    # Falls back to equal weight: 0.25 * 2% = 0.50% (never lets lone SSI dominate 100%)
    assert last_cap["ret_1d"] == pytest.approx(0.50, abs=1e-4)


def test_sector_strength_etl_uses_strict_pit_market_cap_and_rebases_daily_levels(monkeypatch):
    from app.infrastructure.data_pipelines import sector_strength_etl as etl

    # 1. Pure rebase helper chains smoothly from stored prior-day level
    write_df = pd.DataFrame([
        {"date": date(2026, 12, 1), "theme_code": "NGAN_HANG", "weighting": "cap_25", "ret_1d": 2.0, "level": 102.0},
        {"date": date(2026, 12, 2), "theme_code": "NGAN_HANG", "weighting": "cap_25", "ret_1d": -1.0, "level": 100.98},
        {"date": date(2026, 12, 1), "theme_code": "THEP", "weighting": "cap_25", "ret_1d": 1.0, "level": 101.0},
    ])
    rebased = etl.rebase_daily_levels(write_df, {("NGAN_HANG", "cap_25"): 135.0})
    nh = rebased[rebased["theme_code"] == "NGAN_HANG"].sort_values("date")
    assert nh["level"].iloc[0] == pytest.approx(135.0 * 1.02, abs=1e-4)
    assert nh["level"].iloc[1] == pytest.approx(135.0 * 1.02 * 0.99, abs=1e-4)
    # Theme without stored prior keeps original computed level
    thep = rebased[rebased["theme_code"] == "THEP"].iloc[0]
    assert thep["level"] == pytest.approx(101.0, abs=1e-4)

    # Duplicate index labels and NaN returns must not corrupt rebased levels
    dup_df = pd.DataFrame(
        [
            {"date": date(2026, 12, 1), "theme_code": "NGAN_HANG", "weighting": "cap_25", "ret_1d": 2.0, "level": 102.0},
            {"date": date(2026, 12, 2), "theme_code": "NGAN_HANG", "weighting": "cap_25", "ret_1d": float("nan"), "level": 102.0},
        ],
        index=[0, 0],
    )
    rebased_dup = etl.rebase_daily_levels(dup_df, {("NGAN_HANG", "cap_25"): 135.0})
    assert list(rebased_dup["level"]) == [pytest.approx(137.7, abs=1e-4), pytest.approx(137.7, abs=1e-4)]

    # 2. End-to-end daily sync SQL must NOT fall back to s.market_cap (look-ahead)
    #    and must only upsert recent window (>= target_date - 10d) with rebased levels
    start = date(2026, 9, 1)
    dates = [start + timedelta(days=i) for i in range(70)]
    target = dates[-1]
    executed_sql: list[str] = []
    upserted_rows: list[tuple] = []

    bar_rows = [
        ("VCB", dt, 50.0 + i * 0.1, 50.0 + i * 0.1, 200_000, 500e12)
        for i, dt in enumerate(dates)
    ]
    vni_rows = [(dt, 1200.0 + i) for i, dt in enumerate(dates)]

    class _FakeCur:
        def __init__(self):
            self._last_sql = ""

        def execute(self, sql, params=None):
            self._last_sql = sql
            executed_sql.append(sql)

        def fetchall(self):
            if "FROM stocks s" in self._last_sql and "stock_themes" in self._last_sql:
                return [("VCB", "NGAN_HANG", "Ngân hàng", "8355", "Ngân hàng")]
            if "FROM market_data_daily m" in self._last_sql:
                return bar_rows
            if "WHERE ticker IN ('VNINDEX'" in self._last_sql:
                return vni_rows
            if "SELECT DISTINCT ON (theme_code, weighting)" in self._last_sql:
                return [("NGAN_HANG", "cap_25", 150.0), ("NGAN_HANG", "equal", 140.0)]
            return []

        def fetchone(self):
            if "SELECT MAX(date) FROM theme_index_daily" in self._last_sql:
                return (target - timedelta(days=1),)
            return (None,)

        def close(self):
            pass

    class _FakeConn:
        def cursor(self):
            return _FakeCur()

        def commit(self):
            pass

        def rollback(self):
            pass

        def close(self):
            pass

    monkeypatch.setattr(etl, "get_db_conn", lambda: _FakeConn())
    monkeypatch.setattr(etl, "execute_values", lambda cur, sql, rows, **kw: upserted_rows.extend(rows))

    res = etl.sync_theme_indices(trade_date=target, full_history=False)
    assert res["status"] == "success"
    # Strictly no look-ahead s.market_cap fallback in bars query
    bars_sql = next(q for q in executed_sql if "FROM market_data_daily m" in q)
    assert "s.market_cap" not in bars_sql
    assert "m.market_cap" in bars_sql
    # Only recent window (>= target - 10 days) upserted, and levels start near prior 150 / 140 (not 100)
    assert upserted_rows
    cutoff = target - timedelta(days=10)
    assert all(r[0] >= cutoff for r in upserted_rows)
    cap_levels = [r[5] for r in upserted_rows if r[3] == "cap_25"]
    assert min(cap_levels) > 140.0
