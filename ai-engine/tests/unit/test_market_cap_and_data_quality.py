"""TDD tests for P1: Vietcap IQ unified market-cap ETL/backfill, adjusted technical indicators,
DailyETL 95% completeness gate, VN themes, live stream_hub marketCap, and liquid universe."""

from __future__ import annotations

import asyncio
from datetime import date, datetime, timedelta
from types import SimpleNamespace

import pandas as pd
import pytest

from app.domain.pipeline import daily_etl as daily_etl_module
from app.domain.services.quant.liquid_universe import (
    MIN_AVG_TRADED_VALUE_20D_VND,
    MIN_TRADING_SESSIONS,
    filter_liquid_universe_df,
    liquid_universe_sql_cte,
)
from app.infrastructure.data_pipelines import market_cap_etl
from app.infrastructure.external_api.dnse import stream_hub
from app.infrastructure.vendors.vn import technical_indicators, theme_groups


def test_parse_vietcap_screening_items_extracts_exact_shares_and_rejects_invalid():
    raw_items = [
        {
            "ticker": "TCB",
            "exchange": "HSX",
            "marketCap": 225342337426800.0,
            "marketPrice": 21200.0,
            "refPrice": 21600.0,
            "icbCodeLv2": "8300",
            "icbCodeLv4": "8355",
            "viSector": "Ngân hàng",
        },
        {
            "ticker": "ZERO",
            "exchange": "HSX",
            "marketCap": 0.0,
            "marketPrice": 10000.0,
            "icbCodeLv4": "8355",
        },
        {
            "ticker": "UPCOM1",
            "exchange": "UPCOM",
            "marketCap": 5000000000000.0,
            "marketPrice": 10000.0,
            "icbCodeLv4": "8355",
        },
        {
            "ticker": "FUEVFVND",
            "exchange": "HSX",
            "marketCap": 10000000000000.0,
            "marketPrice": 30000.0,
            "icbCodeLv4": "8985",
        },
    ]
    parsed = market_cap_etl.parse_vietcap_screening_items(raw_items)
    assert list(parsed.keys()) == ["TCB"]
    assert parsed["TCB"]["shares_outstanding"] == 10_629_355_539
    assert parsed["TCB"]["icb_code_lv4"] == "8355"
    assert parsed["TCB"]["market_cap_vnd"] == 225_342_337_426_800


def test_build_pit_shares_series_aligns_tcb_split_to_exact_ex_date_without_lookahead():
    # TCB real-world scenario: 7,086,240,400 shares through 2026-10-28, then 50% stock dividend
    # ex-date on 2026-10-29 where adj_factor jumps 0.6667 -> 1.0000 and shares become 10,629,355,539.
    daily_bars = [
        {"date": date(2026, 9, 30), "close_adj": 21.70, "close_unadj": 32.55},
        {"date": date(2026, 10, 27), "close_adj": 22.37, "close_unadj": 33.55},
        {"date": date(2026, 10, 28), "close_adj": 22.33, "close_unadj": 33.50},
        {"date": date(2026, 10, 29), "close_adj": 22.35, "close_unadj": 22.35},
        {"date": date(2026, 12, 2), "close_adj": 21.20, "close_unadj": 21.20},
    ]
    bs_quarters = [
        (date(2026, 6, 30), 7_086_240_400.0),
        (date(2026, 9, 30), 7_086_240_400.0),
    ]
    series = market_cap_etl.build_pit_shares_series(
        daily_bars=daily_bars,
        bs_quarters=bs_quarters,
        current_shares=10_629_355_539.0,
        current_date=date(2026, 12, 2),
    )
    by_date = {row["date"]: row for row in series}

    # Pre-split dates keep pre-split share count (no look-ahead)
    assert by_date[date(2026, 10, 28)]["shares_outstanding"] == 7_086_240_400
    assert abs(by_date[date(2026, 10, 28)]["market_cap"] - 7_086_240_400 * 33_500) < 1e6

    # Ex-date immediately reflects post-split share count -> smooth market cap across ex-date!
    assert by_date[date(2026, 10, 29)]["shares_outstanding"] == 10_629_355_539
    assert abs(by_date[date(2026, 10, 29)]["market_cap"] - 10_629_355_539 * 22_350) < 1e6
    assert by_date[date(2026, 12, 2)]["market_cap"] == 10_629_355_539 * 21_200


def test_build_pit_shares_series_handles_late_charter_registration_across_unchanged_quarter():
    # HPG real-world pattern: 20% stock dividend ex-date on 2025-06-26 (in Q2),
    # Q2 BS (2025-06-30) still shows old charter capital, Q3 BS (2025-09-30) books the +20%.
    daily_bars = [
        {"date": date(2025, 6, 25), "close_adj": 22.50, "close_unadj": 27.00},
        {"date": date(2025, 6, 26), "close_adj": 22.60, "close_unadj": 22.60},
        {"date": date(2025, 6, 30), "close_adj": 22.80, "close_unadj": 22.80},
        {"date": date(2025, 9, 30), "close_adj": 26.00, "close_unadj": 26.00},
    ]
    bs_quarters = [
        (date(2025, 3, 31), 6_396_250_200.0),
        (date(2025, 6, 30), 6_396_250_200.0),
        (date(2025, 9, 30), 7_675_465_855.0),
    ]
    series = market_cap_etl.build_pit_shares_series(
        daily_bars=daily_bars,
        bs_quarters=bs_quarters,
        current_shares=7_675_465_855.0,
        current_date=date(2025, 9, 30),
    )
    by_date = {row["date"]: row for row in series}
    assert by_date[date(2025, 6, 25)]["shares_outstanding"] == 6_396_250_200
    assert by_date[date(2025, 6, 26)]["shares_outstanding"] == 7_675_465_855
    assert by_date[date(2025, 6, 30)]["shares_outstanding"] == 7_675_465_855


def test_sync_daily_market_cap_degrades_gracefully_without_zeroing_on_api_failure(monkeypatch):
    executed = []

    class _FakeCursor:
        rowcount = 5

        def execute(self, sql, params=None):
            executed.append((sql, params))

        def executemany(self, sql, rows):
            executed.append((sql, list(rows)))

        def close(self):
            pass

    class _FakeConn:
        def cursor(self):
            return _FakeCursor()

        def commit(self):
            pass

        def close(self):
            pass

    monkeypatch.setattr(market_cap_etl, "get_db_conn", lambda: _FakeConn())
    monkeypatch.setattr(
        market_cap_etl,
        "fetch_vietcap_hose_screening",
        lambda: (_ for _ in ()).throw(RuntimeError("vietcap timeout")),
    )

    result = market_cap_etl.sync_daily_market_cap(trade_date=date(2026, 12, 2))
    assert result["degraded"] is True
    assert result["vietcap_symbols"] == 0
    # Must STILL update market_data_daily & stocks from persisted instrument_master.shares_outstanding
    assert any("UPDATE market_data_daily" in sql and "im.shares_outstanding" in sql for sql, _ in executed)
    assert any("UPDATE stocks" in sql and "im.shares_outstanding" in sql for sql, _ in executed)
    # Must NEVER write 0 into market_cap
    assert all("SET market_cap = 0" not in sql for sql, _ in executed)


def test_theme_groups_maps_all_core_vn_themes_within_19_to_22_target():
    assert 19 <= len(theme_groups.THEME_LABELS_VI) <= 22
    assert theme_groups.classify_theme("VCB", "8355") == "NGAN_HANG"
    assert theme_groups.classify_theme("SSI", "8777") == "CHUNG_KHOAN"
    assert theme_groups.classify_theme("BVH", "8575") == "BAO_HIEM"
    assert theme_groups.classify_theme("HPG", "1757") == "THEP"
    assert theme_groups.classify_theme("VHM", "8633") == "BDS_DAN_CU"
    assert theme_groups.classify_theme("KBC", "8633") == "BDS_KCN"
    assert theme_groups.classify_theme("BCM", "8633") == "BDS_KCN"
    assert theme_groups.classify_theme("GVR", "1353") == "CAO_SU"
    assert theme_groups.classify_theme("DPM", "1357") == "PHAN_BON_HOA_CHAT"
    assert theme_groups.classify_theme("VHC", "3573") == "THUY_SAN"
    assert theme_groups.classify_theme("HAG", "3573") == "NONG_NGHIEP"
    assert theme_groups.classify_theme("GAS", "7573") == "DAU_KHI"
    assert theme_groups.classify_theme("POW", "7535") == "DIEN_NUOC"
    assert theme_groups.classify_theme("MWG", "5379") == "BAN_LE"
    assert theme_groups.classify_theme("PNJ", "3767") == "BAN_LE"
    assert theme_groups.classify_theme("MSH", "3763") == "DET_MAY"
    assert theme_groups.classify_theme("FPT", "9537") == "CONG_NGHE_TRUYEN_THONG"


def test_technical_indicators_use_adjusted_prices_and_avoid_split_crash_distortion(monkeypatch):
    queries = []

    # 25 sessions of flat/slightly rising adjusted prices across a 2:1 split ex-date on bar 20
    start = date(2026, 10, 1)
    adj_rows = [
        (start + timedelta(days=i), 22.0 + i * 0.05, 22.2 + i * 0.05, 21.8 + i * 0.05, 22.0 + i * 0.05, 1_000_000)
        for i in range(25)
    ]

    class _Cur:
        def execute(self, sql, params=None):
            queries.append(sql)

        def fetchall(self):
            return adj_rows

    upserted = []
    monkeypatch.setattr(
        technical_indicators.psycopg2.extras,
        "execute_values",
        lambda cur, sql, values, page_size=500: upserted.extend(values),
    )

    count = technical_indicators.compute_for_symbol(_Cur(), "TCB")
    assert count > 0
    # Must read adjusted OHLCV from market_data_daily (NOT ohlcv_unadjusted)
    assert any("FROM market_data_daily" in q and "close_adj" in q for q in queries)
    assert all("ohlcv_unadjusted" not in q for q in queries)


def test_daily_etl_enforces_95pct_ohlcv_completeness_gate_and_runs_market_cap_sync(monkeypatch):
    pipeline = daily_etl_module.DailyETLPipeline()
    ran = []

    monkeypatch.setattr(daily_etl_module, "set_running", lambda *a, **kw: None)
    monkeypatch.setattr(daily_etl_module, "set_completed", lambda *a, **kw: None)
    monkeypatch.setattr(daily_etl_module, "set_failed", lambda *a, **kw: None)
    # Freeze VN clock to 15:30 ICT (before 18:00 cutoff) so partial gate waits deterministically
    monkeypatch.setattr(
        daily_etl_module,
        "_now_vn",
        lambda: datetime(2026, 12, 2, 15, 30, tzinfo=daily_etl_module.TZ_VN),
    )

    # Case 1: only 300/370 candles arrived (81.1% < 95%) -> MUST wait and NOT run derived steps
    async def partial_ohlcv():
        ran.append("ohlcv_backfill")
        return {"target_rows": 300, "prev_session_rows": 370}

    async def should_not_run():
        ran.append("derived")
        return {"status": "success"}

    monkeypatch.setattr(pipeline, "step_ohlcv_backfill", partial_ohlcv)
    monkeypatch.setattr(pipeline, "step_technical_indicators", should_not_run)
    res_partial = asyncio.run(pipeline.run(trade_date=date(2026, 12, 2)))
    assert res_partial["status"] == "WAITING_FOR_EOD_DATA"
    assert ran == ["ohlcv_backfill"]

    # Case 2: 355/370 candles arrived (95.9% >= 95%) -> proceeds and executes market_cap_sync
    ran.clear()

    async def complete_ohlcv():
        ran.append("ohlcv_backfill")
        return {"target_rows": 355, "prev_session_rows": 370, "adjusted_symbols": ["TCB"]}

    monkeypatch.setattr(pipeline, "step_ohlcv_backfill", complete_ohlcv)
    for step_name in (
        "step_corporate_actions",
        "step_technical_indicators",
        "step_market_cap_sync",
        "step_sector_strength",
        "step_vsa_signals",
        "step_garch_volatility",
        "step_beta_alpha",
        "step_insider_trades",
        "step_foreign_flow",
        "step_financial_ratios",
        "step_corporate_documents",
        "step_factor_scores",
        "step_macro_indicators",
    ):
        monkeypatch.setattr(pipeline, step_name, lambda n=step_name: asyncio.sleep(0, result=ran.append(n) or {"status": "success"}))

    res_ok = asyncio.run(pipeline.run(trade_date=date(2026, 12, 2)))
    assert "step_market_cap_sync" in ran
    assert ran.index("step_technical_indicators") < ran.index("step_market_cap_sync") < ran.index("step_factor_scores")
    assert res_ok["market_cap_sync"]["status"] == "success"


def test_stream_hub_computes_live_market_cap_from_shares_outstanding_breaking_zero_loop(monkeypatch):
    hub = stream_hub.DnseStreamHub()
    hub.set_market_universe([
        {
            "symbol": "TCB",
            "name": "Techcombank",
            "exchange": "HOSE",
            "sector": "BANKS",
            "market_cap": 0,  # legacy zero in stocks table
            "shares_outstanding": 10_629_355_539,
            "close": 21.2,
            "ref_price": 21.6,
            "ceiling": 23.1,
            "floor": 20.1,
        }
    ])
    snap_eod = hub.get_market_board_snapshot()["stocks"][0]
    assert snap_eod["marketCap"] == 10_629_355_539 * 21_200

    # Live trade at 21.5 kVND updates marketCap dynamically
    monkeypatch.setattr(stream_hub, "set_cache", lambda *a, **kw: None)
    monkeypatch.setattr(stream_hub, "publish_json", lambda *a, **kw: None)
    monkeypatch.setattr(hub, "_queue_market_flush", lambda: None)
    hub._on_trade(SimpleNamespace(
        symbol="TCB",
        price=21.5,
        quantity=1000,
        totalVolumeTraded=5_000_000,
        grossTradeAmount=107_500_000_000,
        highestPrice=21.6,
        lowestPrice=21.1,
        openPrice=21.2,
        time="2026-12-02 10:00:00.000",
        receivedAt=1796180400.0,
    ))
    snap_live = hub.get_market_board_snapshot()["stocks"][0]
    assert snap_live["marketCap"] == 10_629_355_539 * 21_500


def test_technical_indicators_refresh_incremental_recomputes_forced_corporate_action_symbols(monkeypatch):
    computed = []

    class _Cur:
        def execute(self, sql, params=None):
            pass

        def fetchall(self):
            return [("VCB",)]

        def close(self):
            pass

    class _Conn:
        def cursor(self):
            return _Cur()

        def commit(self):
            pass

        def close(self):
            pass

    monkeypatch.setattr(technical_indicators.psycopg2, "connect", lambda *a, **kw: _Conn())
    monkeypatch.setattr(
        technical_indicators,
        "compute_for_symbol",
        lambda cur, sym: computed.append(sym) or 100,
    )

    res = technical_indicators.refresh_incremental(force_symbols=["TCB", "vcb"])
    assert computed == ["TCB", "VCB"]
    assert res == {"rows": 200, "symbols": 2}


def test_liquid_universe_filters_by_3b_vnd_20d_avg_and_60_sessions():
    assert MIN_AVG_TRADED_VALUE_20D_VND == 3_000_000_000
    assert MIN_TRADING_SESSIONS == 60
    start = date(2026, 8, 1)
    rows = []
    # LIQUID: 65 sessions, price 20k VND, vol 200k -> 4B VND/day (>= 3B) -> KEEP
    for i in range(65):
        rows.append({"ticker": "LIQ", "date": start + timedelta(days=i), "close_unadj": 20.0, "volume_total": 200_000})
    # ILLIQUID: 65 sessions, price 10k VND, vol 100k -> 1B VND/day (< 3B) -> DROP
    for i in range(65):
        rows.append({"ticker": "ILLIQ", "date": start + timedelta(days=i), "close_unadj": 10.0, "volume_total": 100_000})
    # NEWLIST: 30 sessions (< 60), price 50k VND, vol 500k -> 25B VND/day -> DROP
    for i in range(30):
        rows.append({"ticker": "NEW", "date": start + timedelta(days=i + 35), "close_unadj": 50.0, "volume_total": 500_000})

    df = pd.DataFrame(rows)
    liquid = filter_liquid_universe_df(df, as_of_date=start + timedelta(days=64))
    assert set(liquid) == {"LIQ"}

    cte = liquid_universe_sql_cte("DATE '2026-12-02'")
    assert "3000000000" in cte
    assert "60" in cte
    assert "close_unadj * 1000.0" in cte


def test_compute_pending_split_factor_guards_vietcap_lag_and_ignores_updated_or_cash_div():
    # TCB 50% stock dividend ex-date 2026-10-29: adj_factor jumps from 0.6667 to 1.0 (jump = 1.50)
    recent_bars = [
        {"date": date(2026, 10, 27), "close_adj": 22.37, "close_unadj": 33.555},
        {"date": date(2026, 10, 28), "close_adj": 22.33, "close_unadj": 33.495},
        {"date": date(2026, 10, 29), "close_adj": 22.35, "close_unadj": 22.35},
        {"date": date(2026, 10, 30), "close_adj": 22.40, "close_unadj": 22.40},
    ]
    split_dates = [date(2026, 10, 29)]
    prior_sh = 7_086_240_400.0
    updated_sh = 10_629_355_539.0

    # 1. Vietcap already updated -> factor 1.0 (no double adjustment)
    assert market_cap_etl.compute_pending_split_factor(
        recent_bars=recent_bars,
        split_action_dates=split_dates,
        prior_vietcap_shares=prior_sh,
        current_vietcap_shares=updated_sh,
    ) == pytest.approx(1.0, abs=1e-6)

    # 2. Vietcap lags 1 session (still shows pre-split shares) -> returns ~1.50x compensation factor
    lag_factor = market_cap_etl.compute_pending_split_factor(
        recent_bars=recent_bars,
        split_action_dates=split_dates,
        prior_vietcap_shares=prior_sh,
        current_vietcap_shares=prior_sh,
    )
    assert lag_factor == pytest.approx(1.50, rel=1e-3)

    # 3. Cash dividend (adj_factor jump without STOCK_DIVIDEND/SPLIT action) -> factor 1.0
    assert market_cap_etl.compute_pending_split_factor(
        recent_bars=recent_bars,
        split_action_dates=[],
        prior_vietcap_shares=prior_sh,
        current_vietcap_shares=prior_sh,
    ) == pytest.approx(1.0, abs=1e-6)

    # 4. No prior Vietcap snapshot (day-1 deploy) -> factor 1.0 (trust Vietcap)
    assert market_cap_etl.compute_pending_split_factor(
        recent_bars=recent_bars,
        split_action_dates=split_dates,
        prior_vietcap_shares=None,
        current_vietcap_shares=prior_sh,
    ) == pytest.approx(1.0, abs=1e-6)


def test_daily_etl_18h_ict_cutoff_degrades_partial_but_still_waits_for_zero_rows(monkeypatch):
    pipeline = daily_etl_module.DailyETLPipeline()
    ran = []

    monkeypatch.setattr(daily_etl_module, "set_running", lambda *a, **kw: None)
    monkeypatch.setattr(daily_etl_module, "set_completed", lambda *a, **kw: None)
    monkeypatch.setattr(daily_etl_module, "set_failed", lambda *a, **kw: None)

    for step_name in (
        "step_corporate_actions",
        "step_technical_indicators",
        "step_market_cap_sync",
        "step_sector_strength",
        "step_vsa_signals",
        "step_garch_volatility",
        "step_beta_alpha",
        "step_insider_trades",
        "step_foreign_flow",
        "step_financial_ratios",
        "step_corporate_documents",
        "step_factor_scores",
        "step_macro_indicators",
    ):
        monkeypatch.setattr(
            pipeline,
            step_name,
            lambda n=step_name: asyncio.sleep(0, result=ran.append(n) or {"status": "success"}),
        )

    async def partial_ohlcv():
        ran.append("ohlcv_backfill")
        return {"target_rows": 300, "prev_session_rows": 370}

    monkeypatch.setattr(pipeline, "step_ohlcv_backfill", partial_ohlcv)

    # At 15:30 ICT (< 18:00 cutoff): wait
    monkeypatch.setattr(
        daily_etl_module,
        "_now_vn",
        lambda: datetime(2026, 12, 2, 15, 30, tzinfo=daily_etl_module.TZ_VN),
    )
    res_before = asyncio.run(pipeline.run(trade_date=date(2026, 12, 2)))
    assert res_before["status"] == "WAITING_FOR_EOD_DATA"
    assert ran == ["ohlcv_backfill"]

    # At 18:05 ICT (>= 18:00 cutoff) with >0 rows: proceed with explicit degraded metadata
    ran.clear()
    monkeypatch.setattr(
        daily_etl_module,
        "_now_vn",
        lambda: datetime(2026, 12, 2, 18, 5, tzinfo=daily_etl_module.TZ_VN),
    )
    res_after = asyncio.run(pipeline.run(trade_date=date(2026, 12, 2)))
    assert "step_market_cap_sync" in ran
    assert res_after["eod_completeness"]["degraded"] is True
    assert res_after["eod_completeness"]["target_rows"] == 300
    assert res_after["eod_completeness"]["prev_session_rows"] == 370
    assert res_after["eod_completeness"]["coverage"] == pytest.approx(300 / 370, abs=1e-4)

    # At 19:00 ICT with 0 rows: MUST still wait (never run derived steps on empty day)
    ran.clear()

    async def zero_ohlcv():
        ran.append("ohlcv_backfill")
        return {"target_rows": 0, "prev_session_rows": 370}

    monkeypatch.setattr(pipeline, "step_ohlcv_backfill", zero_ohlcv)
    monkeypatch.setattr(
        daily_etl_module,
        "_now_vn",
        lambda: datetime(2026, 12, 2, 19, 0, tzinfo=daily_etl_module.TZ_VN),
    )
    res_zero = asyncio.run(pipeline.run(trade_date=date(2026, 12, 2)))
    assert res_zero["status"] == "WAITING_FOR_EOD_DATA"
    assert ran == ["ohlcv_backfill"]
