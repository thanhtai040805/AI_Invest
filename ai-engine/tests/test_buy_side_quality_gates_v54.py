"""TDD Regression Suite (IOS v5.4) — BUY-Side Big-Picture Gates, Small-Sector Valuation, Cooldown & Cumulative Fees."""

from __future__ import annotations

from datetime import date, datetime
from zoneinfo import ZoneInfo
import numpy as np
import pytest

from app.domain.repositories.financial_repository import FinancialRepository
from app.domain.repositories.portfolio_repository import execution_amounts
from app.domain.rules.portfolio import SetupArchetype
from app.domain.rules.scoring import CSSScoringEngine
from app.domain.rules.technical_structure import TechnicalStructureAnalyzer
from app.domain.rules.thesis_engine import ThesisEngine


def test_cmf_negative_prevents_false_accumulating_label():
    """CTG-like series (20d CMF deeply negative despite 1-2 green bounces) must NOT be ACCUMULATING."""
    n = 60
    # Gentle drift down with closes near daily lows -> negative CMF20, but last 4 bars tiny green upticks -> high up/down vol
    opens = np.full(n, 32_500.0)
    highs = np.full(n, 33_000.0)
    lows = np.full(n, 31_800.0)
    closes = np.full(n, 31_950.0)
    vols = np.full(n, 2_000_000.0)
    # Create mild green close-to-close ticks over last 6 sessions while closing near bar lows (bad MFM)
    for i in range(n - 6, n):
        closes[i] = 31_900.0 + (i - (n - 6)) * 20.0
        lows[i] = closes[i] - 50.0
        highs[i] = closes[i] + 900.0
        opens[i] = closes[i] + 300.0
        vols[i] = 2_200_000.0

    snap = TechnicalStructureAnalyzer.analyze_from_arrays(opens, highs, lows, closes, vols, rs_20d=-0.01)
    assert snap.cmf_20d < -0.10
    assert snap.money_flow_state != "ACCUMULATING"


def test_buy_side_weakest_link_veto_gates_separate_winners_from_losers():
    """Weakest-link gates must reject HVN/CTG/OCB/DCM traps while passing PVT/DHC/BSR leaders."""
    engine = CSSScoringEngine()

    # 1. HVN-like: DISTRIBUTING + below MA50 + BP=39 -> MUST be disqualified!
    hvn = engine.calculate_playbook_score(
        factors={"f1_value": 68, "f2_quality": 53, "f3_momentum": 60, "f4_earnings": 81, "f5_flow": 55, "f6_technical": 50},
        leadership={
            "rs_20d": 0.021, "rs_score": 65.0, "sector_leadership_score": 86.7,
            "vsa_swing_score": 55.0, "big_picture_score": 39.0,
            "price_structure": "NEUTRAL", "money_flow_state": "DISTRIBUTING",
            "cmf_20d": -0.124, "close_above_ma20": False, "close_above_ma50": False,
            "distance_to_resistance_pct": 9.8, "ma50_headroom_pct": 2.2,
            "has_bearish_upthrust": False,
        },
        playbook="TACTICAL_SWING",
        universe_group="A",
    )
    assert "BIG_PICTURE_DISTRIBUTING" in hvn["disqualifiers"]
    assert "BIG_PICTURE_SCORE_BELOW_55" in hvn["disqualifiers"]

    # 2. OCB-like: below MA50 ramming into 1.4% overhead resistance -> MUST be disqualified!
    ocb = engine.calculate_playbook_score(
        factors={"f1_value": 72, "f2_quality": 55, "f3_momentum": 65, "f4_earnings": 82, "f5_flow": 68, "f6_technical": 62},
        leadership={
            "rs_20d": 0.078, "rs_score": 78.0, "sector_leadership_score": 26.7,
            "vsa_swing_score": 89.0, "big_picture_score": 84.0,
            "price_structure": "ACCUMULATION_BASE", "money_flow_state": "ACCUMULATING",
            "cmf_20d": 0.178, "close_above_ma20": True, "close_above_ma50": False,
            "distance_to_resistance_pct": 1.4, "ma50_headroom_pct": 2.4,
            "has_bearish_upthrust": False,
        },
        playbook="TACTICAL_SWING",
        universe_group="A",
    )
    assert "BELOW_MA50_TREND_OR_CEILING_TRAP" in ocb["disqualifiers"]

    # 3. CTG-like: below MA50 with negative CMF (-0.176) and 2.2% resistance -> MUST be disqualified!
    ctg = engine.calculate_playbook_score(
        factors={"f1_value": 74, "f2_quality": 85, "f3_momentum": 55, "f4_earnings": 94, "f5_flow": 62, "f6_technical": 58},
        leadership={
            "rs_20d": 0.009, "rs_score": 60.0, "sector_leadership_score": 53.3,
            "vsa_swing_score": 69.0, "big_picture_score": 75.0,
            "price_structure": "NEUTRAL", "money_flow_state": "NEUTRAL",
            "cmf_20d": -0.176, "close_above_ma20": True, "close_above_ma50": False,
            "distance_to_resistance_pct": 2.2, "ma50_headroom_pct": 1.1,
            "has_bearish_upthrust": False,
        },
        playbook="TACTICAL_SWING",
        universe_group="A",
    )
    assert "BELOW_MA50_TREND_OR_CEILING_TRAP" in ctg["disqualifiers"]

    # 4. DCM-like: above MA50, but NEUTRAL flow, RS20<=0, ramming into 1.8% resistance -> MUST be disqualified!
    dcm = engine.calculate_playbook_score(
        factors={"f1_value": 72, "f2_quality": 91, "f3_momentum": 52, "f4_earnings": 71, "f5_flow": 58, "f6_technical": 62},
        leadership={
            "rs_20d": 0.0, "rs_score": 55.0, "sector_leadership_score": 86.7,
            "vsa_swing_score": 85.0, "big_picture_score": 74.0,
            "price_structure": "BREAKOUT_UPTREND", "money_flow_state": "NEUTRAL",
            "cmf_20d": -0.105, "close_above_ma20": True, "close_above_ma50": True,
            "distance_to_resistance_pct": 1.8, "ma50_headroom_pct": 0.0,
            "has_bearish_upthrust": False,
        },
        playbook="TACTICAL_SWING",
        universe_group="A",
    )
    assert "RESISTANCE_CAP_WITHOUT_MOMENTUM" in dcm["disqualifiers"]

    # 5. PVT-like winner: above MA50, ACCUMULATING, RS20=+14.7%, Res=4.0%, BP=93 -> MUST PASS!
    pvt = engine.calculate_playbook_score(
        factors={"f1_value": 72, "f2_quality": 61, "f3_momentum": 78, "f4_earnings": 95, "f5_flow": 72, "f6_technical": 75},
        leadership={
            "rs_20d": 0.147, "rs_score": 90.0, "sector_leadership_score": 75.0,
            "vsa_swing_score": 69.0, "big_picture_score": 93.0,
            "price_structure": "BREAKOUT_UPTREND", "money_flow_state": "ACCUMULATING",
            "cmf_20d": -0.001, "close_above_ma20": True, "close_above_ma50": True,
            "distance_to_resistance_pct": 4.0, "ma50_headroom_pct": 0.0,
            "has_bearish_upthrust": False,
        },
        playbook="TACTICAL_SWING",
        universe_group="A",
    )
    assert pvt["disqualifiers"] == []

    # 6. DHC-like winner: above MA50, ACCUMULATING, CMF=+0.108, Res=4.5%, BP=83 -> MUST PASS!
    dhc = engine.calculate_playbook_score(
        factors={"f1_value": 76, "f2_quality": 64, "f3_momentum": 62, "f4_earnings": 80, "f5_flow": 68, "f6_technical": 65},
        leadership={
            "rs_20d": -0.005, "rs_score": 68.0, "sector_leadership_score": 65.0,
            "vsa_swing_score": 85.0, "big_picture_score": 83.0,
            "price_structure": "ACCUMULATION_BASE", "money_flow_state": "ACCUMULATING",
            "cmf_20d": 0.108, "close_above_ma20": False, "close_above_ma50": True,
            "distance_to_resistance_pct": 4.5, "ma50_headroom_pct": 0.0,
            "has_bearish_upthrust": False,
        },
        playbook="TACTICAL_SWING",
        universe_group="A",
    )
    assert dhc["disqualifiers"] == []

    # 7. BSR 09-10 missed leader: above MA50, Res=3.1%, RS20=+1.1%, BP=93, NEUTRAL flow -> MUST PASS!
    bsr = engine.calculate_playbook_score(
        factors={"f1_value": 74, "f2_quality": 72, "f3_momentum": 70, "f4_earnings": 88, "f5_flow": 72, "f6_technical": 74},
        leadership={
            "rs_20d": 0.011, "rs_score": 76.0, "sector_leadership_score": 85.0,
            "vsa_swing_score": 65.0, "big_picture_score": 93.0,
            "price_structure": "BREAKOUT_UPTREND", "money_flow_state": "NEUTRAL",
            "cmf_20d": -0.270, "close_above_ma20": True, "close_above_ma50": True,
            "distance_to_resistance_pct": 3.1, "ma50_headroom_pct": 0.0,
            "has_bearish_upthrust": False,
        },
        playbook="TACTICAL_SWING",
        universe_group="A",
    )
    assert bsr["disqualifiers"] == []


def test_below_ma50_stock_capped_to_tactical_test_archetype():
    """A stock trading below MA50 can NEVER receive STANDARD_SWING or HIGH_CONVICTION_CORE sizing."""
    te = ThesisEngine()
    res = te.classify_setup_archetype(
        research_report={
            "f2_quality": 85.0, "f4_earnings": 94.0, "css": 76.0, "playbook_score": 78.0,
            "leadership_metrics": {
                "rs_20d": 0.05, "price_structure": "ACCUMULATION_BASE",
                "money_flow_state": "ACCUMULATING", "has_bearish_upthrust": False,
                "extension_vs_ma20_pct": 2.0, "big_picture_score": 80.0,
                "close_above_ma50": False,
            },
        },
        price_target_info={"base_case": 30_000.0},
        current_price=22_000.0,
        llm_proposed_archetype="HIGH_CONVICTION_CORE",
    )
    assert res["quant_ceiling"] == SetupArchetype.TACTICAL_TEST.value
    assert res["setup_archetype"] == SetupArchetype.TACTICAL_TEST.value
    assert res["llm_upgrade_capped"] is True


def test_small_sector_own_historical_pe_fallback_for_oil_gas():
    """Structurally small HOSE sectors (<5 peers, e.g. OIL_GAS) use point-in-time own 5Y median PE."""
    class SmallSectorStorage:
        def fetch_all(self, query, params):
            if "SELECT sector, industry FROM stocks" in query:
                return [("OIL_GAS", "SX Phụ trợ")]
            if "WITH sector_universe AS" in query:
                # Only 2 other OIL_GAS peers on HOSE -> mathematically < 5!
                return [(2, 2, 12.0, 2, 1.5, 2)]
            if "FROM financial_ratios" in query and "symbol = %s" in query:
                # Own 5-year point-in-time historical PE median: 8.75x across 17 quarters
                return [(8.75, 17)]
            return []

    repo = FinancialRepository(storage=SmallSectorStorage())
    repo.get_financial_statements = lambda *args, **kwargs: [{
        "period_end": "2026-06-30",
        "published_date": "2026-08-10",
        "data": {
            "thu_nhập_trên_mỗi_cổ_phần_của_4_quý_gần_nhất_eps": 4603.0,
            "giá_trị_sổ_sách_của_cổ_phiếu_bvps": 14850.0,
        },
    }]
    inputs = repo.get_peer_valuation_inputs("BSR", date(2026, 9, 9))
    assert inputs["pe_price"] == round(4603.0 * 8.75, 2)
    assert inputs["source"]["method"] == "OWN_HISTORICAL_PE_MEDIAN_SMALL_SECTOR"
    assert inputs["source"]["own_quarters_pe"] == 17


def test_large_sector_missing_peer_data_does_not_mask_with_own_history():
    """Large sectors (>=5 HOSE peers) with missing peer ratios must STILL fail closed (no silent masking)."""
    class LargeSectorMissingDataStorage:
        def fetch_all(self, query, params):
            if "SELECT sector, industry FROM stocks" in query:
                return [("BANKS", "Ngân hàng")]
            if "WITH sector_universe AS" in query:
                # 18 peers exist in BANKS, but ratio data is missing (only 2/5) -> MUST NOT fall back!
                return [(18, 2, 9.0, 2, 1.3, 2)]
            return []

    repo = FinancialRepository(storage=LargeSectorMissingDataStorage())
    repo.get_financial_statements = lambda *args, **kwargs: [{
        "period_end": "2026-06-30",
        "published_date": "2026-08-10",
        "data": {"eps": 4000.0, "bvps": 20000.0},
    }]
    inputs = repo.get_peer_valuation_inputs("CTG", date(2026, 9, 9))
    assert "pe_price" not in inputs
    assert inputs["valuation_diagnostics"]["reason_code"] == "PEER_RATIO_DATA_MISSING"


def test_cumulative_parent_order_brokerage_fee_avoids_microfill_overcharge():
    """18 partial fills of 100 shares @ 32,250 (=58.05M) must total 58,050 VND fee, not 180,000 VND!"""
    cum_gross = 0.0
    cum_fee = 0.0
    for _ in range(18):
        g, fee, tax, _delta = execution_amounts(
            100, 32_250.0, "BUY",
            prior_order_gross=cum_gross,
            prior_order_fee=cum_fee,
        )
        assert tax == 0.0
        cum_gross += g
        cum_fee += fee

    assert cum_gross == pytest.approx(58_050_000.0)
    assert cum_fee == pytest.approx(58_050.0)

    # Single standalone small fill (<10M) STILL pays 10,000 VND minimum fee (backward compatible)
    _, single_fee, _, _ = execution_amounts(100, 32_250.0, "BUY")
    assert single_fee == 10_000.0


def test_post_exit_cooldown_blocks_immediate_whipsaw_reentry():
    """PortfolioRepository.get_recent_sell_cooldown_tickers blocks re-buying recently sold stocks."""
    from app.domain.repositories.portfolio_repository import PortfolioRepository

    class FakeStorage:
        def __init__(self):
            self.last_params = None

        def fetch_all(self, query, params):
            self.last_params = params
            assert "UPPER(side) = 'SELL'" in query
            assert "Asia/Ho_Chi_Minh" in query
            return [("ctg",), ("HVN",)]

    storage = FakeStorage()
    repo = PortfolioRepository(storage=storage)
    blocked = repo.get_recent_sell_cooldown_tickers(
        user_id="acc-1",
        as_of_date=date(2026, 9, 3),
        cooldown_calendar_days=14,
    )
    assert blocked == {"CTG", "HVN"}
    assert storage.last_params == ("acc-1", date(2026, 8, 20), date(2026, 9, 3))

