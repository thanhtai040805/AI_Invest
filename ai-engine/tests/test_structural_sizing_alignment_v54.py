"""TDD Suite — Structural Sizing Alignment (Smooth Correlation Ramp & Archetype % NAV Grounding).

Covers ONLY pure investment-logic structural invariants (zero ticker/outcome curve-fitting):
1. PortfolioConstructionEngine eliminates the discontinuous -25% cliff at rho=0.50 in favor of
   a smooth linear penalty ramp from rho=0.50 (0% penalty) to rho>=0.80 (-25% max penalty),
   handling NaN correlation entries safely.
2. ThesisSynthesizer injects the active PortfolioPolicy % NAV bands per SetupArchetype directly
   into the LLM prompt so Agent-04 and Agent-06 share the exact same % NAV reference frame.
3. ThesisEngine.classify_setup_archetype resolves explicit allocation % NAV self-contradictions
   in LLM sizing_rationale (e.g., proposing STANDARD_SWING [7-10%] while stating 'giải ngân 3-5% NAV'),
   without misfiring on stop-loss/risk % NAV mentions (e.g., 'rủi ro cắt lỗ 1.6% NAV').
"""

from __future__ import annotations

import pandas as pd
import pytest

from app.domain.rules.portfolio import (
    PortfolioConstructionEngine,
    SetupArchetype,
    resolve_portfolio_policy,
)
from app.domain.rules.thesis_engine import ThesisEngine
from app.domain.rules.thesis_synthesizer import ThesisSynthesizer


def test_smooth_correlation_penalty_eliminates_cliff_at_050():
    """Correlation penalty must be continuous across rho=0.50 and reach -25% only at rho>=0.80."""
    engine = PortfolioConstructionEngine(
        sector_limit_pct=0.35,
        correlation_limit=0.50,
        max_single_stock_pct=0.15,
    )
    existing = [{"ticker": "PVT", "sector": "TRANSPORTATION", "market_value": 70_000_000.0}]
    nav = 1_000_000_000.0

    def _run_with_rho(rho: float) -> float:
        corr = pd.DataFrame(
            {"PVT": {"PVT": 1.0, "CAND": rho}, "CAND": {"PVT": rho, "CAND": 1.0}}
        )
        res = engine.construct(
            ticker="CAND",
            preliminary_target=0.08,
            sector="CHEMICALS",
            total_nav=nav,
            existing_positions=existing,
            macro_weight_cap=0.10,
            corr_matrix=corr,
            sector_limit_override=0.15,
            max_single_stock_override=0.10,
        )
        return res.portfolio_target

    w_496 = _run_with_rho(0.496)
    w_504 = _run_with_rho(0.504)
    w_540 = _run_with_rho(0.540)
    w_650 = _run_with_rho(0.650)
    w_800 = _run_with_rho(0.800)
    w_900 = _run_with_rho(0.900)

    # 1. Below <= 0.50: zero penalty (exact 8.00%)
    assert w_496 == pytest.approx(0.08, abs=1e-4)

    # 2. Continuity across 0.50: 0.496 vs 0.504 must differ by < 0.15% NAV (NO 2.0% cliff!)
    assert 0.0 < (w_496 - w_504) < 0.0015

    # 3. Monotonic smooth ramp: w_496 > w_504 > w_540 > w_650 > w_800 == w_900
    assert w_496 > w_504 > w_540 > w_650 > w_800
    # At rho=0.54 (13.3% of ramp -> 3.33% penalty): ~0.0773 (NOT crushed to 0.0600!)
    assert w_540 == pytest.approx(0.08 * (1.0 - 0.25 * (0.04 / 0.30)), abs=2e-4)
    # At midpoint rho=0.65 (50% of ramp -> 12.5% penalty): 0.0700
    assert w_650 == pytest.approx(0.08 * 0.875, abs=2e-4)
    # At rho>=0.80 (full 25% penalty): 0.0600, capped at 25%
    assert w_800 == pytest.approx(0.06, abs=1e-4)
    assert w_900 == pytest.approx(0.06, abs=1e-4)


def test_smooth_correlation_ignores_nan_entries_safely():
    """NaN correlation values (e.g. sparse newly listed overlap) must not crash or trigger false penalty."""
    engine = PortfolioConstructionEngine(correlation_limit=0.50)
    corr = pd.DataFrame(
        {"PVT": {"PVT": 1.0, "NEW": float("nan")}, "NEW": {"PVT": float("nan"), "NEW": 1.0}}
    )
    res = engine.construct(
        ticker="NEW",
        preliminary_target=0.08,
        sector="TECH",
        total_nav=1_000_000_000.0,
        existing_positions=[{"ticker": "PVT", "sector": "TRANSPORTATION", "market_value": 70_000_000.0}],
        macro_weight_cap=0.10,
        corr_matrix=corr,
    )
    assert res.portfolio_target == pytest.approx(0.08, abs=1e-4)
    assert res.stress_correlation_status == "ACCEPTABLE"


def test_thesis_synthesizer_enforces_role_boundary_without_tactical_priming():
    """ThesisSynthesizer prompt must forbid arbitrary % NAV invention in sizing_rationale
    (preventing textbook '3-5% NAV' mismatches) while avoiding 'TACTICAL_SWING' lexical priming."""
    policy = resolve_portfolio_policy("RANGE_BOUND", total_nav=1_000_000_000.0)
    bands_payload = {
        k: {"min_weight": v.min_weight, "max_weight": v.max_weight}
        for k, v in policy.archetype_bands.items()
    }
    synthesizer = ThesisSynthesizer()
    messages = synthesizer.build_prompt(
        ticker="DCM",
        sector="CHEMICALS",
        business_quality_data={"business_quality_score": 63.5},
        catalyst_type="Earnings Expansion",
        price_target_info={"base_case": 45_000.0, "bull_case": 50_000.0},
        current_price=33_150.0,
        timeline_months=1,
        archetype_bands=bands_payload,
        playbook=policy.playbook.value,
        max_equity_exposure=policy.max_equity_exposure,
    )
    sys_prompt = messages[0]["content"]
    user_prompt = messages[1]["content"]
    assert "KHÔNG tự ghi con số % NAV cụ thể" in sys_prompt
    assert "KHÔNG tự ghi con số % NAV cụ thể" in user_prompt
    # Must NOT inject 'Playbook: TACTICAL_SWING' which lexically primes LLM into TACTICAL_TEST
    assert "TACTICAL_SWING" not in user_prompt


def test_thesis_engine_aligns_self_contradictory_nav_pct_in_rationale_without_false_positives():
    """If LLM proposes STANDARD_SWING (7-10% NAV) while explicitly recommending '3-5% NAV' allocation,
    classify_setup_archetype steps down to TACTICAL_TEST; stop-loss % NAV mentions must NOT misfire."""
    policy = resolve_portfolio_policy("RANGE_BOUND", total_nav=1_000_000_000.0)
    bands_payload = {
        k: {"min_weight": v.min_weight, "max_weight": v.max_weight}
        for k, v in policy.archetype_bands.items()
    }
    te = ThesisEngine()
    base_report = {
        "f2_quality": 72.0,
        "f4_earnings": 82.0,
        "css": 75.0,
        "playbook_score": 76.0,
        "leadership_metrics": {
            "rs_20d": 0.06,
            "price_structure": "BREAKOUT_UPTREND",
            "money_flow_state": "ACCUMULATING",
            "has_bearish_upthrust": False,
            "extension_vs_ma20_pct": 3.0,
            "big_picture_score": 82.0,
            "close_above_ma50": True,
        },
    }

    # Case A: Self-contradictory allocation rationale ('nên giải ngân chuẩn tầm 3-5% NAV') vs STANDARD_SWING
    contradict = te.classify_setup_archetype(
        research_report=base_report,
        price_target_info={"base_case": 45_000.0},
        current_price=33_000.0,
        llm_proposed_archetype="STANDARD_SWING",
        llm_story_score=74.6,
        llm_sizing_rationale="Financial Quality 63.5 và dòng tiền NEUTRAL nên giải ngân chuẩn tầm 3-5% NAV.",
        archetype_bands=bands_payload,
    )
    assert contradict["setup_archetype"] == SetupArchetype.TACTICAL_TEST.value

    # Case B: Stop-loss / risk mention ('cắt lỗ tối đa 1.6% NAV') MUST NOT trigger false downgrade!
    risk_mention = te.classify_setup_archetype(
        research_report=base_report,
        price_target_info={"base_case": 45_000.0},
        current_price=33_000.0,
        llm_proposed_archetype="HIGH_CONVICTION_CORE",
        llm_story_score=84.0,
        llm_sizing_rationale="Câu chuyện lợi nhuận cốt lõi rõ nét, giải ngân tỷ trọng cao với mức cắt lỗ tối đa 2.2% NAV.",
        archetype_bands=bands_payload,
    )
    assert risk_mention["setup_archetype"] == SetupArchetype.HIGH_CONVICTION_CORE.value

    # Case C: Consistent allocation mention ('phân bổ chuẩn 7-9% NAV') stays STANDARD_SWING
    consistent = te.classify_setup_archetype(
        research_report=base_report,
        price_target_info={"base_case": 45_000.0},
        current_price=33_000.0,
        llm_proposed_archetype="STANDARD_SWING",
        llm_story_score=78.0,
        llm_sizing_rationale="Doanh nghiệp tăng trưởng ổn định, phù hợp phân bổ chuẩn 7-9% NAV.",
        archetype_bands=bands_payload,
    )
    assert consistent["setup_archetype"] == SetupArchetype.STANDARD_SWING.value
