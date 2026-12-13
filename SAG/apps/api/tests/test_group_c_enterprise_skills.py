"""Group C Tests (`C1..C5`): GroundedCodeMode v2, Zero-Denominator Refusal, Unit Guards, and Progressive Skill Catalog."""

from __future__ import annotations

import pytest

from sag_api.research.calculator import FinancialCalculator, ZeroDenominatorError
from sag_api.research.sag_codemode import StoryProofCodeMode
from sag_api.research.skill_catalog import (
    SKILL_CATALOG,
    load_method_card,
    render_skill_index_prompt,
    route_high_confidence_method_zero_token,
)


def test_c2_grounded_codemode_v2_allows_grounded_literals_and_blocks_fabricated_constants() -> None:
    cm = StoryProofCodeMode(
        ticker="HPG",
        variables={
            "rev_export_q3_26": 16395.447,
            "rev_export_q3_25": 4588.849,
            "rev_total_q3_26": 62214.187,
            "rev_total_q3_25": 36407.416,
            "q2_oneoff_vnd": 4929.0,
        },
    )
    res = cm.execute_script(
        steps=[
            {
                "var": "export_contrib",
                "formula": "safe_div(16395.447 - 4588.849, 62214.187 - 36407.416)",
                "description": "Đóng góp tăng trưởng xuất khẩu Q3/2026",
                "format_style": "percent",
            },
            {
                "var": "laundered_div_3",
                "formula": "q2_oneoff_vnd / 3",
                "description": "Chia 3 tùy ý không nguồn -> phải bị chặn",
                "format_style": "number",
            },
            {
                "var": "fake_margin",
                "formula": "rev_export_q3_26 * 0.035",
                "description": "Tự đặt biên 3.5% -> phải bị chặn",
                "format_style": "number",
            },
        ]
    )
    assert len(res.calc_traces) == 1
    assert res.calc_traces[0]["formatted"] == "45.75%"
    assert len(res.errors) == 2
    assert all("REJECTED_UNGROUNDED_CONSTANT" in e for e in res.errors)


def test_c2_zero_denominator_refusal_and_strict_div() -> None:
    # 1. StoryProofCodeMode rejects 2-arg safe_div(..., 0) cleanly instead of misleading 0.00%
    cm = StoryProofCodeMode(
        ticker="FLAT",
        variables={"seg_a_delta": 40.0, "total_delta": 0.0},
    )
    res = cm.execute_script(
        steps=[
            {
                "var": "contrib_flat",
                "formula": "safe_div(seg_a_delta, total_delta)",
                "description": "Đóng góp tăng trưởng khi tổng không đổi",
                "format_style": "percent",
            }
        ]
    )
    assert res.calc_traces == []
    assert len(res.errors) == 1
    assert "ERROR_ZERO_DENOMINATOR" in res.errors[0]

    # 2. strict_div raises ZeroDenominatorError directly
    calc = FinancialCalculator()
    with pytest.raises(ZeroDenominatorError):
        calc.evaluate(formula="strict_div(a, b)", inputs={"a": 40.0, "b": 0.0}, description="strict zero")

    # 3. Explicit 3-arg safe_div(a, b, 0.0) stays backward-compatible for SQL metric code
    tr = calc.evaluate(formula="safe_div(a, b, 0.0)", inputs={"a": 40.0, "b": 0.0}, description="compat")
    assert tr.result == 0.0


def test_c2_c3_unit_guards_fix_double_percent_and_absolute_difference_percent() -> None:
    cm = StoryProofCodeMode(
        ticker="RTL_B",
        variables={
            "rev_total_curr": 130.0,
            "new_store_rev_exact": 34.0,
            "rev_total_prev": 100.0,
            "organic_delta": -20.0,
            "base_rev": 390.0,
        },
    )
    res = cm.execute_script(
        steps=[
            {
                "var": "old_store_curr",
                "formula": "rev_total_curr - new_store_rev_exact",
                "description": "DT nhóm cửa hàng cũ kỳ này",
                "format_style": "number",
            },
            {
                "var": "old_store_diff_bad_fmt",
                "formula": "old_store_curr - rev_total_prev",
                "description": "Chênh lệch DT nhóm cũ (-4 tỷ nhưng gắn nhầm signed_percent -> tự chuẩn hóa)",
                "format_style": "signed_percent",
            },
            {
                "var": "organic_growth_double_100",
                "formula": "safe_div(organic_delta, base_rev) * 100",
                "description": "Tốc độ tăng trưởng (tránh -512.82%)",
                "format_style": "percent",
            },
        ]
    )
    assert res.errors == []
    assert len(res.calc_traces) == 3
    assert res.calc_traces[0]["formatted"] == "96.00"
    assert res.calc_traces[1]["formatted"] == "-4.00"
    assert res.calc_traces[1]["unit_coerced"] is True
    assert res.calc_traces[2]["formatted"] == "-5.13%"


def test_c2_8_step_batch_and_cross_round_variable_propagation() -> None:
    cm = StoryProofCodeMode(
        ticker="CON_MIX",
        variables={
            "gpm_total_prev": 0.200,
            "gpm_total_curr": 0.226,
            "share_a_prev": 0.50,
            "share_a_curr": 0.70,
            "gpm_a_prev": 0.300,
        },
    )
    r1 = cm.execute_script(
        steps=[
            {
                "var": "gpm_b_prev",
                "formula": "(gpm_total_prev - share_a_prev * gpm_a_prev) / (1 - share_a_prev)",
                "description": "Biên B kỳ trước",
                "format_style": "percent",
            },
            {
                "var": "gpm_mix_only",
                "formula": "share_a_curr * gpm_a_prev + (1 - share_a_curr) * gpm_b_prev",
                "description": "Biên giả định chỉ đổi cơ cấu",
                "format_style": "percent",
            },
        ]
    )
    assert r1.errors == []
    assert r1.calc_traces[0]["formatted"] == "10.00%"
    assert r1.calc_traces[1]["formatted"] == "24.00%"

    # Round 2 reuses `gpm_mix_only` seamlessly across rounds
    r2 = cm.execute_script(
        steps=[
            {
                "var": "within_effect",
                "formula": "gpm_total_curr - gpm_mix_only",
                "description": "Chênh lệch hiệu quả nội tại",
                "format_style": "signed_percent",
            }
        ]
    )
    assert r2.errors == []
    assert r2.calc_traces[0]["calc_id"] == "CALC-3"
    assert r2.calc_traces[0]["formatted"] == "-1.40%"


def test_c1_to_c5_progressive_skill_catalog_and_conservative_zero_token_prerouter() -> None:
    # Covers all 5 Group C skills (C1..C5) with 10 focused cards
    assert len(SKILL_CATALOG) == 10
    codes = {card.skill_code for card in SKILL_CATALOG.values()}
    assert codes == {"C1", "C2", "C3", "C4", "C5"}

    idx_prompt = render_skill_index_prompt()
    assert "mix_shift_margin" in idx_prompt
    assert "jv_ownership_and_breakeven" in idx_prompt
    assert "organic_vs_acquisition_bridge" in idx_prompt
    assert len(idx_prompt) < 1800

    # High-confidence Pre-Router hits exact structural cases and returns None on ambiguous queries
    assert (
        route_high_confidence_method_zero_token(
            query="Nhưng tỉ trọng xuất khẩu của HPG thấp (26,35%) thì có phải phần lớn mức tăng doanh thu đến từ nội địa?"
        )
        == "growth_contribution_vs_share"
    )
    assert (
        route_high_confidence_method_zero_token(
            query="Biên lợi nhuận gộp tăng khi mảng A nâng tỷ trọng từ 50% lên 70% thì biên nội tại có cải thiện?"
        )
        == "mix_shift_margin"
    )
    assert (
        route_high_confidence_method_zero_token(
            query="Tại sao lượt trước gọi EraBlue là động lực lợi nhuận chính?",
            on_desk_vars={"mwg_erablue_stake": 0.45},
        )
        == "jv_ownership_and_breakeven"
    )
    assert (
        route_high_confidence_method_zero_token(
            query="Doanh thu thực hiện nửa đầu năm của doanh nghiệp là bao nhiêu?"
        )
        is None
    )
    assert "NOT_FOUND" in load_method_card("nonexistent_card")
