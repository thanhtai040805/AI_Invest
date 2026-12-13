"""TDD Red->Green Suite for SAG V4: Emergent Story-First Brain, Code Mode & Local Trace Fixes."""

from __future__ import annotations

from datetime import date
from typing import Any

import pytest

from sag_api.research.analytics.business_drivers import extract_balance_sheet_note_breakdowns
from sag_api.research.calculator import UnsafeFormulaError
from sag_api.research.epistemic_foundation import scrub_fused_ballot_fragments
from sag_api.research.facts import Template
from sag_api.research.facts.store import build_fact_set
from sag_api.research.financial_metrics_store import compute_sanitized_macro_summary
from sag_api.research.quote_verifier import verify_numeric_claims_against_evidence
from sag_api.research.sag_codemode import (
    StoryProofCodeMode,
    should_open_story_codemode,
)
from sag_api.research.session_memory import (
    FinancialZeroMemLedger,
    SessionStoryWorkspace,
    build_session_ledger,
    resolve_clarification_anchor_tickers,
)
from sag_api.research.story_architect import (
    StoryMap,
    parse_and_validate_story_map,
)
from sag_api.research.story_footprints import extract_numeric_footprints

# ── 1. Sanitized PIT Macro Store (No stress_test/fallback, True Calendar Horizons) ──


def test_macro_tape_filters_stress_test_fallback_and_uses_calendar_horizons() -> None:
    as_of = date(2026, 11, 18)
    raw_rows = [
        # Synthetic & fallback pollution that MUST be dropped
        {
            "indicator_name": "usd_vnd_exchange",
            "indicator_date": date(2026, 11, 18),
            "value": 99999.0,
            "unit": "VND",
            "source": "stress_test",
        },
        {
            "indicator_name": "gdp_growth",
            "indicator_date": date(2026, 8, 24),
            "value": 6.2,
            "unit": "%",
            "source": "fallback",
        },
        # Clean daily FX series (calendar 1M = ~2026-10-19, 3M = ~2026-08-20, 1Y = ~2025-11-18)
        {
            "indicator_name": "usd_vnd_exchange",
            "indicator_date": date(2026, 11, 18),
            "value": 25705.0,
            "unit": "VND/USD",
            "source": "yfinance",
        },
        {
            "indicator_name": "usd_vnd_exchange",
            "indicator_date": date(2026, 10, 19),
            "value": 25200.0,
            "unit": "VND/USD",
            "source": "yfinance",
        },
        {
            "indicator_name": "usd_vnd_exchange",
            "indicator_date": date(2026, 8, 19),
            "value": 24950.0,
            "unit": "VND/USD",
            "source": "yfinance",
        },
        {
            "indicator_name": "usd_vnd_exchange",
            "indicator_date": date(2025, 11, 18),
            "value": 24500.0,
            "unit": "VND/USD",
            "source": "yfinance",
        },
        # Sparse policy-rate series: only 3 rows across 18 months!
        # Old row-index `mlist[20]` bug treated a 2025 row as `change_1m_pct`!
        {
            "indicator_name": "refinancing_rate",
            "indicator_date": date(2026, 11, 18),
            "value": 4.5,
            "unit": "%",
            "source": "SBV web",
        },
        {
            "indicator_name": "refinancing_rate",
            "indicator_date": date(2025, 5, 1),
            "value": 5.0,
            "unit": "%",
            "source": "SBV web",
        },
    ]

    summary = compute_sanitized_macro_summary(raw_rows, as_of_date=as_of)

    assert "gdp_growth" not in summary, "fallback source rows must be excluded"
    fx = summary["usd_vnd_exchange"]
    assert fx["latest"] == pytest.approx(25705.0)
    assert fx["change_1m_pct"] == pytest.approx((25705.0 - 25200.0) / 25200.0, rel=1e-4)
    assert fx["change_3m_pct"] == pytest.approx((25705.0 - 24950.0) / 24950.0, rel=1e-4)
    assert fx["change_1y_pct"] == pytest.approx((25705.0 - 24500.0) / 24500.0, rel=1e-4)

    refi = summary["refinancing_rate"]
    assert refi["latest"] == pytest.approx(4.5)
    # No observation near 1M ago (2026-10-19) -> change_1m_pct MUST be None, not -10% from May 2025!
    assert refi["change_1m_pct"] is None


# ── 2. Note 6 Multiplier Reconciliation (Fixes 21.45 Quintillion VND Bug) ─────


def test_note_breakdown_reconciles_multiplier_against_factset_no_1e6_blowup() -> None:
    fs = build_fact_set(
        [
            {
                "symbol": "FPT",
                "period_end": date(2026, 9, 30),
                "statement_type": "BS",
                "frequency": "quarterly",
                "source": "alphastock",
                "published_date": date(2026, 10, 25),
                "data": {
                    "bs_short_term_investments": 21_449_651_162_976.0,
                    "bs_total_assets": 75_329_492_718_303.0,
                    "bs_equity": 44_039_381_339_841.0,
                    "bs_total_liabilities": 31_290_111_378_462.0,
                },
            }
        ],
        templates_by_ticker={"FPT": Template.CORPORATE},
        as_of_date=date(2026, 11, 30),
    )

    # Extracted table carries erroneous unit_multiplier=1e6 even though cells are already full VND
    note6_tbl = {
        "table_id": "tbl-fpt-note6",
        "project_id": "FPT",
        "title": "6. CÁC KHOẢN ĐẦU TƯ TÀI CHÍNH",
        "section_path": "Thuyết minh BCTC Q3/2026",
        "fiscal_year": 2026,
        "fiscal_quarter": 3,
        "page_from": 22,
        "unit_raw": "triệu đồng",
        "unit_multiplier": 1_000_000.0,
        "headers": ["Chỉ tiêu", "Giá trị ghi sổ cuối kỳ"],
        "rows": [
            {"label": "a. Ngắn hạn", "values": [{"numeric_value": 21_449_651_162_976.0}]},
            {"label": "- Tiền gửi có kỳ hạn", "values": [{"numeric_value": 20_878_556_627_776.0}]},
        ],
    }

    items = extract_balance_sheet_note_breakdowns(fs, [note6_tbl], "FPT")
    assert len(items) == 1
    inputs = items[0]["calc_trace"]["inputs"]
    assert inputs["st_investments"]["value"] == pytest.approx(21_449_651_162_976.0, rel=1e-6)
    assert inputs["term_deposits"]["value"] == pytest.approx(20_878_556_627_776.0, rel=1e-6)
    assert inputs["st_investments"]["value"] < 1e15, "Must never blow up 10^6x into quintillions"


# ── 3. Ballot Boundary Scrubbing ──────────────────────────────────────────────


def test_scrub_fused_ballot_fragments_removes_vote_tally_prefix_preserving_story() -> None:
    raw = (
        "Số phiếu biểu quyết không hợp lệ: 126.181.124 phiếu "
        "cửa hàng với doanh thu 1 tỷ đô đầu tiên vào năm 2030. Do thị trường Indonesia rất lớn (gấp 2,5 lần Việt Nam)."
    )
    cleaned = scrub_fused_ballot_fragments(raw)
    assert "126.181.124" not in cleaned
    assert "không hợp lệ" not in cleaned.lower()
    assert "1 tỷ đô đầu tiên vào năm 2030" in cleaned


# ── 4. Emergent Numeric Footprints Across Contrasting Archetypes ──────────────


def test_numeric_footprints_emerge_differently_across_distinct_archetypes() -> None:
    # Archetype A: Cash-rich multi-segment corporate with margin expansion + associate jump
    corp_fs = build_fact_set(
        [
            {
                "symbol": "AAA",
                "period_end": date(2025, 9, 30),
                "statement_type": "IS",
                "frequency": "quarterly",
                "source": "alphastock",
                "published_date": date(2025, 10, 25),
                "data": {"is_net_revenue": 40_000e9, "is_gross_profit": 7_200e9, "is_net_profit_after_tax": 1_800e9},
            },
            {
                "symbol": "AAA",
                "period_end": date(2026, 9, 30),
                "statement_type": "IS",
                "frequency": "quarterly",
                "source": "alphastock",
                "published_date": date(2026, 10, 25),
                "data": {"is_net_revenue": 52_000e9, "is_gross_profit": 11_440e9, "is_net_profit_after_tax": 3_500e9},
            },
            {
                "symbol": "AAA",
                "period_end": date(2026, 9, 30),
                "statement_type": "BS",
                "frequency": "quarterly",
                "source": "alphastock",
                "published_date": date(2026, 10, 25),
                "data": {
                    "bs_cash": 6_500e9,
                    "bs_short_term_investments": 53_000e9,
                    "bs_short_term_borrowings": 27_000e9,
                    "bs_long_term_borrowings": 0.0,
                    "bs_total_assets": 107_000e9,
                    "bs_equity": 52_000e9,
                    "bs_total_liabilities": 55_000e9,
                },
            },
        ],
        templates_by_ticker={"AAA": Template.CORPORATE},
        as_of_date=date(2026, 11, 30),
    )

    # Archetype B: Bank (TT49) — must NEVER emit inventory/store/FCF corporate clichés
    bank_fs = build_fact_set(
        [
            {
                "symbol": "BBB",
                "period_end": date(2026, 9, 30),
                "statement_type": "RATIOS",
                "frequency": "quarterly",
                "source": "alphastock",
                "published_date": date(2026, 10, 25),
                "data": {
                    "rt_bank_nim": 0.038,
                    "rt_bank_casa": 0.23,
                    "rt_bank_npl": 0.014,
                    "rt_bank_npl_coverage": -0.92,
                    "rt_prt_roe": 0.22,
                },
            },
        ],
        templates_by_ticker={"BBB": Template.BANK},
        as_of_date=date(2026, 11, 30),
    )

    fp_corp = extract_numeric_footprints(
        corp_fs,
        "AAA",
        market_signals={"foreign_ownership_pct": 49.0, "foreign_room_remaining": 0},
        macro_summary={"vninbr_interbank_rate": {"latest": 6.41, "unit": "%", "change_3m_pct": 0.15}},
    )
    fp_bank = extract_numeric_footprints(
        bank_fs,
        "BBB",
        market_signals={},
        macro_summary={"vninbr_interbank_rate": {"latest": 6.41, "unit": "%", "change_3m_pct": 0.15}},
    )

    assert any("tiền ròng" in line.lower() or "thanh khoản" in line.lower() for line in fp_corp.footprint_lines)
    assert any("49" in line or "room" in line.lower() for line in fp_corp.footprint_lines)
    assert "macro_terrain_transmission" in fp_corp.suggested_skills
    assert "bank_funding_and_asset_quality" in fp_bank.suggested_skills
    assert not any("tồn kho" in line.lower() for line in fp_bank.footprint_lines)


# ── 5. Bespoke Story-Path Architect (Zero Forced Plot Template) ───────────────


def test_bespoke_story_architect_builds_distinct_non_overfitted_story_paths() -> None:
    # Case 1: Single-asset power utility (only 1 storyline, NO role_map needed, NO pilot step)
    raw_single = {
        "core_thesis": (
            "Nhà máy điện khí hoàn tất khấu hao trở thành cỗ máy chia cổ tức tiền mặt, "
            "đối mặt bài toán nguồn khí đầu vào."
        ),
        "story_arcs": [
            {
                "arc_id": "S1",
                "title": "Mãn hạn khấu hao mở khóa dòng tiền cổ tức nhưng phụ thuộc phân bổ khí",
                "nodes": [
                    {"kind": "ORIGIN_CONTEXT", "summary": "Nhà máy hoàn tất khấu hao, nợ vay bằng 0"},
                    {
                        "kind": "FRICTION_BOUNDARY",
                        "summary": "Nguồn khí Đông Nam Bộ suy giảm làm co hẹp sản lượng huy động",
                    },
                    {
                        "kind": "HORIZON_PAYOFF",
                        "summary": "Tiền mặt ròng và giá hợp đồng PPA bảo toàn tỷ suất cổ tức tiền mặt",
                    },
                ],
                "proof_skills": ["capital_and_smart_money_check", "macro_terrain_transmission"],
                "doc_probes": ["doc:AGM_TARGETS|nguồn cung khí sản lượng điện Qc cổ tức"],
            }
        ],
        "portfolio_role_map": [],
    }
    smap_single = parse_and_validate_story_map(raw_single, tickers=["NT2"])
    assert isinstance(smap_single, StoryMap)
    assert len(smap_single.story_arcs) == 1
    assert list(smap_single.portfolio_role_map) == []
    assert [n.kind for n in smap_single.story_arcs[0].nodes] == [
        "ORIGIN_CONTEXT",
        "FRICTION_BOUNDARY",
        "HORIZON_PAYOFF",
    ]

    # Case 2: Multi-engine retail group (multiple storylines + explicit role map)
    raw_multi = {
        "core_thesis": "Chuyển giao 3 thế hệ động lực từ trụ cột tiền mặt nội địa sang Bắc Tiến và nhân bản quốc tế.",
        "story_arcs": [
            {
                "arc_id": "S1",
                "title": "Bách Hóa Xanh: Từ thử lửa miền Trung sang tổng tiến công Bắc Tiến & IPO 2028",
                "nodes": [
                    {"kind": "ORIGIN_CONTEXT", "summary": "Hoàn tất tái cấu trúc, có lãi 2 năm liên tiếp ở miền Nam"},
                    {
                        "kind": "ENABLER_PROOF",
                        "summary": "Mở mới 789 điểm (50% tại miền Trung) vẫn nhân lợi nhuận gấp nhiều lần",
                    },
                    {"kind": "ACTIVE_THRUST", "summary": "Bắc tiến mở 1.000 điểm/năm đánh chiếm thị trường 60 tỷ USD"},
                    {"kind": "HORIZON_PAYOFF", "summary": "Tích lũy quy mô tiến tới IPO độc lập năm 2028"},
                ],
                "proof_skills": ["guidance_runrate_proof"],
                "doc_probes": ["doc:BCTN_CORE|Bách Hóa Xanh miền Trung miền Bắc 1000 cửa hàng"],
            },
            {
                "arc_id": "S2",
                "title": "Điện Máy Xanh chạm trần 55% nội địa -> Đào sâu dịch vụ Thợ ĐMX & xuất khẩu thành EraBlue",
                "nodes": [
                    {
                        "kind": "ORIGIN_CONTEXT",
                        "summary": "DMX giữ 55% thị phần điện máy nội địa, dư địa mở điểm mới bão hòa",
                    },
                    {
                        "kind": "ACTIVE_THRUST",
                        "summary": "Thu gọn 100 điểm yếu, đẩy Super App Thợ ĐMX tạo >80% lợi nhuận tập đoàn",
                    },
                    {
                        "kind": "HORIZON_PAYOFF",
                        "summary": "Nhân bản công thức sang Indonesia (gấp 2,5x VN) qua liên doanh EraBlue 45%",
                    },
                ],
                "proof_skills": ["portfolio_role_and_jv_sizing", "macro_terrain_transmission"],
                "doc_probes": ["doc:AGM_TARGETS|EraBlue 45% 1000 cửa hàng 1 tỷ USD 2030"],
            },
        ],
        "portfolio_role_map": [
            {"unit": "DMX", "role": "Trụ cột dòng tiền hiện tại (>80% lợi nhuận)", "horizon": "Hiện tại (2026)"},
            {"unit": "BHX", "role": "Động lực tăng trưởng lợi nhuận trung hạn (Bắc Tiến)", "horizon": "2026-2028"},
            {
                "unit": "EraBlue",
                "role": "Hạt giống mở rộng không gian tăng trưởng thập kỷ mới (JV 45%)",
                "horizon": "2028-2030",
            },
        ],
    }
    smap_multi = parse_and_validate_story_map(raw_multi, tickers=["MWG"])
    assert len(smap_multi.story_arcs) == 2
    assert len(smap_multi.portfolio_role_map) == 3


# ── 6. Cloudflare-Style Code Mode: Progressive Discovery, Sandbox & Stage 7 ───


def test_codemode_progressive_skill_discovery_and_ast_sandbox_bounding() -> None:
    # Crossover gate: skip Code Mode on trivial chitchat / 1-fact lookup, open on deep story/comparison
    assert should_open_story_codemode(query="chào bạn", answer_shape="clarification_needed") is False
    assert should_open_story_codemode(query="P/E Q3/2026 của FPT là bao nhiêu?", answer_shape="direct_fact") is False
    assert should_open_story_codemode(query="Phân tích câu chuyện của MWG", answer_shape="verdict_with_reasons") is True
    assert (
        should_open_story_codemode(
            query="Tại sao EraBlue lại là kỳ vọng dài hạn khi nhỏ hơn nửa BHX?",
            answer_shape="premise_audit_and_explanation",
        )
        is True
    )

    cm = StoryProofCodeMode(
        ticker="MWG",
        variables={
            "fx_usd_vnd": 25_705.0,
            "erablue_rev_usd_2030": 1_000_000_000.0,
            "mwg_stake": 0.45,
            "mwg_npat_2025_vnd": 7_072_622_885_875.0,
        },
    )

    # 1) Progressive discovery: search returns compact summary, describe returns full spec
    matches = cm.search_skills("liên doanh sở hữu tỷ trọng đóng góp lợi nhuận")
    assert any(m["skill_id"] == "portfolio_role_and_jv_sizing" for m in matches)
    catalog_prompt = cm.render_compact_sdk_header()
    assert len(catalog_prompt) < 2800, "Compact SDK header must stay tiny (< ~700 tokens)"
    desc = cm.describe_skills(["portfolio_role_and_jv_sizing"])
    assert "QUY TẮC D1" in desc
    assert "0.025" not in desc and "0.045" not in desc

    # 2) GroundedCodeMode v2 (Decision D1): grounded attributable revenue succeeds, ungrounded 0.025/0.045 margins REJECTED!
    out = cm.execute_script(
        steps=[
            {
                "var": "erablue_attr_rev_vnd",
                "formula": "erablue_rev_usd_2030 * fx_usd_vnd * mwg_stake",
                "description": "Doanh thu quy thuộc 45% EraBlue năm 2030 (VND)",
                "format_style": "number",
            },
            {
                "var": "erablue_npat_low_share",
                "formula": "(erablue_attr_rev_vnd * 0.025) / mwg_npat_2025_vnd",
                "description": "Chặn dưới lợi nhuận EraBlue 2030 (biên ròng tự đặt 2.5% - phải bị chặn!)",
                "format_style": "percent",
            },
            {
                "var": "erablue_npat_high_share",
                "formula": "(erablue_attr_rev_vnd * 0.045) / mwg_npat_2025_vnd",
                "description": "Chặn trên lợi nhuận EraBlue 2030 (biên ròng tự đặt 4.5% - phải bị chặn!)",
                "format_style": "percent",
            },
        ]
    )
    assert len(out.calc_traces) == 1
    assert len(out.errors) == 2
    assert all("REJECTED_UNGROUNDED_CONSTANT" in e for e in out.errors)
    c1_id = out.calc_traces[0]["calc_id"]
    attr_rev = out.calc_traces[0]["formatted"]

    draft = (
        f"Quy mô doanh thu quy thuộc 45% EraBlue năm 2030 đạt {attr_rev} VND [{c1_id}]; "
        "do báo cáo không công bố biên ròng riêng nên không tự giả định biên lợi nhuận."
    )
    audit = verify_numeric_claims_against_evidence(
        answer_text=draft,
        sections_by_cid={},
        hydrated_tables=[],
        calculator_traces=out.calc_traces,
        screening_results=[],
    )
    assert audit.unsupported_claims == []
    assert audit.uncited_claims == []

    # 3) Security: forbid arbitrary Python execution / dunders / imports
    with pytest.raises(UnsafeFormulaError):
        cm.execute_script(
            steps=[{"var": "bad", "formula": "__import__('os').system('echo pwn')", "description": "attack"}]
        )


# ── 7. Session Story Workspace Cache & Clarification Anchor Preservation ──────


def test_session_story_workspace_and_clarification_anchor_preservation() -> None:
    history = [
        {
            "role": "user",
            "content": "Phân tích chi tiết mã FPT",
            "metadata": {"primary_ticker": "FPT", "as_of_date": "2026-11-27"},
        },
        {
            "role": "assistant",
            "content": "FPT nền tảng vững...",
            "metadata": {"primary_ticker": "FPT", "expanded_tickers": ["FPT"], "as_of_date": "2026-11-27"},
        },
        {
            "role": "user",
            "content": "Vậy theo phân tích như này có nên đầu tư vào không?",
            "metadata": {"as_of_date": "2026-11-27"},
        },
        {
            "role": "assistant",
            "content": "Câu hỏi bạn cần tự trả lời: 1. Khẩu vị rủi ro 2. Kỳ vọng lợi nhuận 3. Thời gian nắm giữ",
            "metadata": {
                "primary_ticker": "FPT",
                "expanded_tickers": ["FPT"],
                "as_of_date": "2026-11-27",
                "research_brief": {
                    "answer_shape": "clarification_needed",
                    "entities": {"tickers": ["FPT"]},
                },
            },
        },
    ]
    ledger: FinancialZeroMemLedger = build_session_ledger(history, request_as_of_date=date(2026, 11, 27))
    anchored = resolve_clarification_anchor_tickers(
        query="Biến động thấp, 10-15% 1 năm, đầu tư dài hạn tích sản trên 5 năm",
        explicit_tickers=[],
        ledger=ledger,
    )
    assert anchored == ["FPT"], "Answering assistant's clarifying question on FPT must keep FPT anchored!"

    # Workspace PIT safety: cached workspace from 2026-11-30 MUST NOT leak into 2025-12-31 backtest!
    ws = SessionStoryWorkspace(
        ticker="MWG",
        as_of_date=date(2026, 11, 30),
        core_thesis="Chuyển giao 3 thế hệ",
        story_summary_block="DMX -> BHX Bắc Tiến -> EraBlue",
        verified_variables={"mwg_stake": 0.45},
    )
    assert ws.is_pit_compatible(date(2026, 11, 30)) is True
    assert ws.is_pit_compatible(date(2026, 12, 1)) is True
    assert ws.is_pit_compatible(date(2025, 12, 31)) is False


# ── 8. Scope & KG Hygiene: Block Spurious Expanded Tickers & Duplicate Macro Hops ─


def test_brief_scope_blocks_cross_ref_touched_tickers_leakage() -> None:
    from sag_api.research.chat_orchestrator import resolve_brief_expanded_tickers

    expanded = resolve_brief_expanded_tickers(
        explicit_tickers=[],
        brief_tickers=["MWG"],
        located_tickers=["MWG"],
        touched_tickers=["MWG", "VND", "VCI"],
        max_tickers=5,
    )
    assert expanded == ["MWG"], "Unrelated cross-ref/memory tickers (VND, VCI) must never pollute expanded_tickers!"


@pytest.mark.asyncio
async def test_kg_tool_deduplicates_macro_snapshot_and_excludes_parent_from_true_peers() -> None:
    from contextlib import asynccontextmanager

    from sag_agent.tools import ToolContext
    from sag_agent.types import CancellationToken
    from sag_api.core.principal_assertion import VerifiedPrincipal
    from sag_api.research.kg_store import InMemoryKGStore
    from sag_api.research.session_memory import FinancialZeroMemLedger
    from sag_api.research.tools.context import ResearchEvidenceLedger, ResearchToolContext
    from sag_api.research.tools.research_tools import query_knowledge_graph_tool

    kg = InMemoryKGStore()
    await kg.upsert_nodes(
        [
            {
                "node_id": "TICKER:FRT",
                "node_type": "COMPANY",
                "label": "FPT Retail",
                "ticker": "FRT",
                "effective_from": "2020-01-01",
            },
            {
                "node_id": "TICKER:FPT",
                "node_type": "COMPANY",
                "label": "CTCP FPT",
                "ticker": "FPT",
                "effective_from": "2020-01-01",
            },
            {
                "node_id": "TICKER:MWG",
                "node_type": "COMPANY",
                "label": "Thế Giới Di Động",
                "ticker": "MWG",
                "effective_from": "2020-01-01",
            },
            {
                "node_id": "MACRO:vnintr_interest_rate",
                "node_type": "MACRO_FACTOR",
                "label": "vnintr_interest_rate",
                "effective_from": "2020-01-01",
            },
        ]
    )
    await kg.upsert_edges(
        [
            # Parent-subsidiary relationship
            {
                "edge_id": "e-parent",
                "src_node_id": "TICKER:FPT",
                "dst_node_id": "TICKER:FRT",
                "relation_type": "ASSOCIATE_OF",
                "layer": "VALUE_CHAIN",
                "weight": 0.9,
                "effective_from": "2025-01-01",
                "evidence_json": {"ownership_pct": 46.5},
            },
            # Erroneous legacy TRUE_PEER edge between parent FPT and FRT (must be suppressed!)
            {
                "edge_id": "e-bad-peer",
                "src_node_id": "TICKER:FPT",
                "dst_node_id": "TICKER:FRT",
                "relation_type": "TRUE_PEER_OF",
                "layer": "TRUE_PEER",
                "weight": 0.7,
                "effective_from": "2025-01-01",
            },
            # Legitimate TRUE_PEER edge FRT <-> MWG
            {
                "edge_id": "e-good-peer",
                "src_node_id": "TICKER:FRT",
                "dst_node_id": "TICKER:MWG",
                "relation_type": "TRUE_PEER_OF",
                "layer": "TRUE_PEER",
                "weight": 0.85,
                "effective_from": "2025-01-01",
            },
            # Macro edge ALREADY present in edges
            {
                "edge_id": "e-mac",
                "src_node_id": "MACRO:vnintr_interest_rate",
                "dst_node_id": "TICKER:FRT",
                "relation_type": "MACRO_SENSITIVE_TO",
                "layer": "MACRO",
                "weight": 0.5,
                "beta": 0.0,
                "effective_from": "2025-01-01",
                "evidence_json": {"channel": "AUDITED_NOTE"},
            },
        ]
    )
    # Same macro factor also in macro_snapshots -> must NOT create a duplicate second MACRO hop!
    await kg.upsert_macro_snapshots(
        [
            {
                "target_id": "TICKER:FRT",
                "target_level": "COMPANY",
                "macro_factor": "vnintr_interest_rate",
                "effective_from": "2025-01-01",
                "beta": -0.42,
                "p_value": 0.02,
            }
        ]
    )

    @asynccontextmanager
    async def _noop_sess():
        yield None  # type: ignore[misc]

    principal = VerifiedPrincipal(
        subject="u1",
        organization_id="aiinvest-default",
        tenant_id="aiinvest-default",
        allowed_project_ids=frozenset({"*"}),
        allowed_partition_ids=frozenset({"all"}),
        issuer="aiinvest-bff",
        key_id="k1",
        token_id="t1",
        issued_at=1,
        expires_at=9999999999,
    )
    r_ctx = ResearchToolContext(
        as_of_date=date(2026, 11, 30),
        principal=principal,
        chat_mode="GENERAL",
        session_factory=_noop_sess,
        kg_store_override=kg,
        evidence=ResearchEvidenceLedger(),
        session_ledger=FinancialZeroMemLedger(request_as_of_date=date(2026, 11, 30)),
    )

    async def _noop(_p: Any) -> None:
        return None

    tctx = ToolContext(
        run_id="r-v4",
        tool_call_id="kg-v4",
        data=r_ctx,
        cancellation=CancellationToken(),
        _on_progress=_noop,
    )
    await query_knowledge_graph_tool.execute({"tickers": ["FRT"]}, tctx)

    hops = r_ctx.evidence.graph_hops
    macro_hops = [h for h in hops if h["layer"] == "MACRO" and "vnintr_interest_rate" in h["src_label"]]
    assert len(macro_hops) == 1, f"Expected 1 deduplicated macro hop, got {len(macro_hops)}: {macro_hops}"

    peer_hops = [h for h in hops if h["layer"] == "TRUE_PEER"]
    assert all("FPT" not in h["src_label"] or "FPT Retail" in h["src_label"] for h in peer_hops), (
        f"Parent company FPT must not appear as TRUE_PEER of FRT: {peer_hops}"
    )


# ── 9. Defect F4 & F7: No Strawman Premises on Open Story Queries + JV Synonyms ─


def test_open_story_query_demotes_strawman_premises_while_true_user_premise_keeps_them() -> None:
    from sag_api.research.brief import validate_research_brief

    llm_brief_payload = {
        "user_concern": "Câu chuyện kinh doanh hiện nay của MWG",
        "answer_shape": "verdict_with_reasons",
        "entities": {"tickers": ["MWG"], "anchor_ticker": None, "candidate_search": None},
        "premises_to_check": [
            {
                "id": "P1",
                "statement": "MWG có cam kết doanh thu 1 tỷ USD với Apple đến năm 2027",
                "evidence": ["doc:AGM_TARGETS|Apple cam kết 1 tỷ USD"],
                "period": "Q3/2026",
            }
        ],
        "claims": [
            {
                "id": "K1",
                "statement": "Đóng góp lợi nhuận liên doanh EraBlue so với Bách Hóa Xanh",
                "evidence": ["fact:associate_profit", "kpi:gross_margin", "doc:QUARTER_NOTES|EraBlue liên doanh"],
                "period": "Q3/2026",
                "depends_on": ["P1"],
            }
        ],
    }

    # Open exploratory query -> LLM-invented premises MUST be demoted so Stage 6 never lectures user!
    out_open = validate_research_brief(
        llm_brief_payload,
        as_of_date=date(2026, 11, 30),
        query="Phân tích chi tiết câu chuyện kinh doanh của MWG hiện nay",
    )
    assert out_open.ok and out_open.brief is not None
    assert out_open.brief.premises_to_check == []
    assert all(c.depends_on == [] for c in out_open.brief.claims)
    assert out_open.dropped_specs == [], f"fact:associate_profit should map cleanly: {out_open.dropped_specs}"
    assert any("fact:equity_investment_income" in c.evidence for c in out_open.brief.claims)

    # True user premise -> premises_to_check MUST be preserved!
    out_premise = validate_research_brief(
        llm_brief_payload,
        as_of_date=date(2026, 11, 30),
        query="Tại sao EraBlue là kỳ vọng dài hạn khi quy mô lợi nhuận chưa bằng nửa Bách Hóa Xanh?",
    )
    assert out_premise.ok and out_premise.brief is not None
    assert len(out_premise.brief.premises_to_check) == 1


# ── 10. Defect F1: CROSS_REF Subject Isolation & Explicit External Banner ─────


def test_cross_ref_subject_isolation_and_explicit_external_banner() -> None:
    from sag_api.research.brief_executor import should_enable_disclosure_cross_ref
    from sag_api.research.tools.research_tools import format_cross_ref_origin_tag

    assert (
        should_enable_disclosure_cross_ref(
            claim_statement="Cơ cấu danh mục đầu tư tài chính ngắn hạn và biên gộp của MWG",
            doc_specs=["doc:QUARTER_NOTES|đầu tư tài chính ngắn hạn tiền gửi"],
        )
        is False
    )
    assert (
        should_enable_disclosure_cross_ref(
            claim_statement="Các công ty chứng khoán hay tổ chức bên ngoài nào nắm giữ cổ phiếu MWG trong FVTPL",
            doc_specs=["doc:QUARTER_NOTES|tự doanh công ty chứng khoán nắm giữ MWG"],
        )
        is True
    )
    banner = format_cross_ref_origin_tag(sec_ticker="VND", target_tickers=["MWG"])
    assert "VND" in banner and "MWG" in banner and "KHÔNG PHẢI" in banner


# ── 11. Defects F2 & F3: Unaligned Multi-Pie OCR Dump & 'chính tháng' 9M Stamp ─


def test_unaligned_pie_chart_dump_filtered_and_chinh_thang_9m_ytd_stamped() -> None:
    from sag_api.research.epistemic_foundation import (
        is_unaligned_chart_dump_noise,
        normalize_vn_interim_ytd_ocr,
    )

    mwg_p24_chart = (
        "THEO CHUỖI\nTHEO NGÀNH\nThegioididong.com (bao gồm TopZone)\nĐiện máy Xanh\nBách Hóa Xanh\nKhác\n"
        "Điện thoại, phụ kiện & thiết bị di động khác\nĐiện máy\nThực phẩm tươi & FMCG\n"
        "Khác: sim, thẻ, dịch vụ, dược phẩm,\nsản phẩm mẹ và bé…\n"
        "43,8%\n30%\n5,8%\n26%\n38,2%\n23,9%\n30%\n2,3%"
    )
    assert is_unaligned_chart_dump_noise(mwg_p24_chart) is True
    assert is_unaligned_chart_dump_noise("Doanh thu Bách Hóa Xanh tăng 14% lên 46.900 tỷ đồng.") is False
    assert is_unaligned_chart_dump_noise("| Chuỗi | Tỷ trọng |\n|---|---|\n| ĐMX | 30% |") is False

    mwg_p50_seg = (
        "[Bảng: Thông tin về doanh thu bộ phận | Mã: MWG | Kỳ: Q3/2026 | Trang: 50]\n"
        "Chỉ tiêu: Cho kỳ kế toán chính tháng kết thúc ngày 30 tháng 09 năm 2026 | "
        "Thực phẩm và hàng tiêu dùng nhanh: 45.934.140.129.333"
    )
    stamped = normalize_vn_interim_ytd_ocr(mwg_p50_seg, fiscal_year=2026, fiscal_quarter=3)
    assert "chín tháng" in stamped.lower()
    assert "9T/2026" in stamped
    assert "KHÔNG PHẢI 1 QUÝ RIÊNG LẺ" in stamped


# ── 12. Defect F6: KG Subheader Rejection & Numbered/Renamed Entity Dedup ─────


def test_kg_entity_linker_and_canonical_key_filter_subheaders_and_numbered_duplicates() -> None:
    import pandas as pd

    from sag_api.research.kg_entity_linker import extract_corporate_structure_from_tables
    from sag_api.research.market_pulse import _canonical_corp_entity_key

    k1 = _canonical_corp_entity_key(
        "(9) Công ty Cổ phần Thợ Điện Máy Xanh"
        "(trước đây là Công ty Cổ phần Dịch vụ Lắp đặt - Sửa chữa - Bảo hành Tận Tâm)"
    )
    k2 = _canonical_corp_entity_key("(9) Công ty Cổ phầnThợ Điện Máy Xanh")
    assert k1 == k2

    tbl = {
        "project_id": "FRT",
        "valid_from": date(2026, 3, 25),
        "table_title": "Danh sách công ty con",
        "section_path": "Thuyết minh 1",
        "headers_json": ["Tên công ty con", "Tỷ lệ sở hữu"],
        "rows_json": [
            ["Công ty con trực tiếp:", ""],
            ["Công ty con gián tiếp", ""],
            ["(1) Công ty Cổ phần Đầu tư FPT Long Châu", "75,97%"],
        ],
    }
    nodes, edges = extract_corporate_structure_from_tables(
        [tbl],
        stocks_df=pd.DataFrame([{"symbol": "FRT", "company_name": "FPT Retail"}]),
        as_of_date=date(2026, 11, 30),
    )
    labels = [n["label"] for n in nodes]
    assert not any("trực tiếp" in lbl.lower() or "gián tiếp" in lbl.lower() for lbl in labels)
    assert any("FPT Long Châu" in lbl and not lbl.startswith("(1)") for lbl in labels)
    assert len(edges) == 1


# ── 13. Defect F5 & Optimization O5: Clean Empty Bold, Scratchpad & Quote Dedup ─


def test_synthesis_scrubs_empty_bold_badges_and_deduplicates_card_quotes() -> None:
    from sag_api.core.principal_assertion import VerifiedPrincipal
    from sag_api.research.brief import BriefEntities, ClaimSpec, ResearchBrief
    from sag_api.research.brief_executor import BriefExecutionResult, ClaimVerdictCard, LocatedTargets
    from sag_api.research.brief_synthesizer import build_synthesis_user_prompt, sanitize_final_synthesis_answer
    from sag_api.research.tools.context import ResearchEvidenceLedger, ResearchToolContext

    dirty = (
        "**Suy luận của chuyên gia phân tích**\n\n"
        "Điểm mấu chốt nháp chưa gắn thẻ 6.41%.\n\n---\n\n"
        "## Kết luận trực diện\n\n"
        "Biên gộp Q3/2026 đi ngang và chưa có thuyết minh giải thích 387 bps **[K3]**. "
        + ("Nội dung phân tích chi tiết có gắn [CALC-1] đầy đủ. " * 14)
    )
    cleaned = sanitize_final_synthesis_answer(dirty, valid_calcs={"CALC-1"})
    assert "Suy luận của chuyên gia" not in cleaned
    assert "****" not in cleaned
    assert "[K3]" not in cleaned
    assert "## Kết luận trực diện" in cleaned

    # Quote deduplication across ClaimVerdictCards
    shared_quote = "[C2] (MWG AGM_TARGETS tr.5): " + ("Doanh thu BHX tăng trưởng trên 20% mở 1000 cửa hàng. " * 12)
    c1 = ClaimVerdictCard(
        claim_id="K1",
        is_premise=False,
        statement="Mạch 1",
        period="Q3/2026",
        status="CONFIRMED",
        summary_lines=["Ý 1 [C2]"],
        verbatim_quotes=[shared_quote],
    )
    c2 = ClaimVerdictCard(
        claim_id="K2",
        is_premise=False,
        statement="Mạch 2",
        period="Q3/2026",
        status="CONFIRMED",
        summary_lines=["Ý 2 [C2]"],
        verbatim_quotes=[shared_quote],
    )
    principal = VerifiedPrincipal(
        subject="u1",
        organization_id="org",
        tenant_id="org",
        allowed_project_ids=frozenset({"*"}),
        allowed_partition_ids=frozenset({"all"}),
        issuer="bff",
        key_id="k1",
        token_id="t1",
        issued_at=1,
        expires_at=9999999999,
    )

    async def _noop_sf():  # pragma: no cover
        yield None

    r_ctx = ResearchToolContext(
        as_of_date=date(2026, 11, 30),
        principal=principal,
        chat_mode="GENERAL",
        session_factory=_noop_sf,  # type: ignore[arg-type]
        evidence=ResearchEvidenceLedger(),
        session_ledger=FinancialZeroMemLedger(request_as_of_date=date(2026, 11, 30)),
    )
    prompt = build_synthesis_user_prompt(
        query="Phân tích MWG",
        brief=ResearchBrief(
            user_concern="MWG",
            answer_shape="verdict_with_reasons",
            entities=BriefEntities(tickers=["MWG"]),
            claims=[ClaimSpec(id="K1", statement="Mạch 1", evidence=["agm"])],
        ),
        exec_result=BriefExecutionResult(located=LocatedTargets(analysis_tickers=["MWG"]), claim_cards=[c1, c2]),
        ctx=r_ctx,
    )
    assert prompt.count("mở 1000 cửa hàng") <= 12, "Duplicate [C2] verbatim quote must appear only once in prompt!"


# ── 14. Optimizations O2 & O4: SiliconFlow Thinking Controls & Workspace Token Diet ─


def test_litellm_policy_and_workspace_token_diet_enforce_thinking_controls() -> None:
    from sag_api.core.config import Settings
    from sag_api.core.litellm_policy import apply_litellm_completion_policy
    from sag_api.research.session_memory import build_conversation_prefix_messages

    cfg = Settings(
        llm_provider="openai",
        llm_base_url="https://api.siliconflow.com/v1",
        llm_api_key="test-key",
        llm_model="deepseek-ai/DeepSeek-V4-Flash",
    )
    # 1) Mini-Reader / Repair (thinking disabled) -> SiliconFlow MUST receive enable_thinking=False!
    req_off = apply_litellm_completion_policy(
        cfg,
        {
            "model": "openai/deepseek-ai/DeepSeek-V4-Flash",
            "api_base": "https://api.siliconflow.com/v1",
            "messages": [{"role": "user", "content": "hi"}],
            "extra_body": {"enable_thinking": False},
        },
    )
    assert req_off["extra_body"]["enable_thinking"] is False

    # 2) Brief / Synthesis (thinking enabled with budget) -> preserves thinking_budget!
    req_budget = apply_litellm_completion_policy(
        cfg,
        {
            "model": "openai/deepseek-ai/DeepSeek-V4-Flash",
            "api_base": "https://api.siliconflow.com/v1",
            "messages": [{"role": "user", "content": "hi"}],
            "extra_body": {"enable_thinking": True, "thinking_budget": 512},
        },
    )
    assert req_budget["extra_body"]["enable_thinking"] is True
    assert req_budget["extra_body"]["thinking_budget"] == 512

    # 3) Turn-2 SessionStoryWorkspace token diet compacts 12k-char prior assistant essay for Stage 1 Brief
    long_essay = "Kết luận mở đầu về MWG.\n" + ("| Cột A | Cột B |\n|---|---|\n| Số liệu | 123 |\n" * 350) + "Kết bài."
    history = [
        {
            "role": "user",
            "content": "Phân tích chi tiết câu chuyện của MWG",
            "metadata": {"primary_ticker": "MWG", "as_of_date": "2026-11-30"},
        },
        {
            "role": "assistant",
            "content": long_essay,
            "metadata": {
                "primary_ticker": "MWG",
                "expanded_tickers": ["MWG"],
                "as_of_date": "2026-11-30",
                "story_workspace": {
                    "ticker": "MWG",
                    "as_of_date": "2026-11-30",
                    "core_thesis": "MWG xuất khẩu mô hình ĐMX sang Indonesia",
                    "story_summary_block": "S1: ĐMX -> EraBlue; S2: BHX Bắc Tiến",
                    "verified_variables": {"mwg_stake": 0.45},
                },
            },
        },
    ]
    ledger = build_session_ledger(history, request_as_of_date=date(2026, 11, 30))
    msgs, _, _ = build_conversation_prefix_messages(
        ledger,
        max_assistant_chars_when_workspace=2600,
    )
    assert len(msgs) == 2
    assert msgs[0].content == "Phân tích chi tiết câu chuyện của MWG"
    assert len(msgs[1].content) <= 2700


# ── 15. Calibrated V4.2 Guardrails: Full Turn-2 Canvas, Pointer Affinity, Natural Think & Backrefs ─


def test_calibrated_v42_preserves_turn2_canvas_pointer_affinity_and_quote_backrefs() -> None:
    from sag_api.core.principal_assertion import VerifiedPrincipal
    from sag_api.research.brief import BRIEF_STATIC_SYSTEM_PROMPT, BriefEntities, ClaimSpec, ResearchBrief
    from sag_api.research.brief_executor import (
        MINI_READER_STATIC_SYSTEM_PROMPT,
        BriefExecutionResult,
        ClaimVerdictCard,
        LocatedTargets,
        select_affinity_pointers_for_claim,
    )
    from sag_api.research.brief_synthesizer import (
        SYNTHESIS_STATIC_SYSTEM_PROMPT,
        build_synthesis_user_prompt,
        compose_enriched_scope_context,
        sanitize_final_synthesis_answer,
    )
    from sag_api.research.market_pulse import StructuralPointer
    from sag_api.research.tools.context import ResearchEvidenceLedger, ResearchToolContext

    # 1) O2b rolled back: no <80-word gag on Brief Brain or Synthesis; Mini-Reader enforces VAS note followup
    assert "DƯỚI 80 TỪ" not in BRIEF_STATIC_SYSTEM_PROMPT
    assert "DƯỚI 80 TỪ" not in SYNTHESIS_STATIC_SYSTEM_PROMPT
    assert "liên doanh" in MINI_READER_STATIC_SYSTEM_PROMPT.lower()

    # 2) O4 fixed: Turn-2 workspace reuse MUST NOT chop Chronological Story Canvas at 4,000 chars!
    long_canvas = (
        "BCTN FY2025: " + ("Chuỗi ICT hồi phục biên gộp. " * 180)
        + "\n[MWG · AGM_TARGETS tr.8] EraBlue mục tiêu 1.000 cửa hàng và 1 tỷ USD năm 2030, thuyết minh liên doanh."
    )
    assert len(long_canvas) > 4800
    enriched_t2 = compose_enriched_scope_context(
        long_canvas,
        ["[MWG · Bản đồ Câu chuyện đã xác lập ở lượt trước]: S1 DMX, S2 BHX, S3 EraBlue"],
        reused_any_workspace=True,
    )
    assert "1.000 cửa hàng và 1 tỷ USD năm 2030" in enriched_t2

    # 3) Sanitizer strips leaked italic outline reminder before `---` (FRT cosmetic defect)
    italic_leak = (
        "*Ba mạch cần bám: Long Châu là động cơ lợi nhuận — FPT Shop phòng thủ — vay ngắn hạn [CALC-1]. "
        "Số nào cũng phải gắn mã nguồn.*\n\n---\n\n"
        "**FPT Retail hiện nay là tập đoàn bán lẻ đa chuỗi chạy trên Long Châu [CALC-1].** "
        + ("Phân tích chi tiết từng mạch kinh doanh có gắn [CALC-1] đầy đủ. " * 10)
    )
    cleaned_frt = sanitize_final_synthesis_answer(
        italic_leak + " [theo K1, K2]",
        valid_calcs={"CALC-1"},
    )
    assert "Số nào cũng phải gắn mã nguồn" not in cleaned_frt
    assert "theo K1" not in cleaned_frt
    assert cleaned_frt.startswith("**FPT Retail hiện nay")

    # Confirmed ClaimVerdictCard scrubs unbadged LLM numbers from statement header so Stage 6 only cites badged lines
    conf_card = ClaimVerdictCard(
        "K1",
        False,
        "Áp lực lãi suất tăng 100–150 điểm lên biên gộp 21,71%",
        "Q3/2026",
        "CONFIRMED",
        ["Biên gộp Q3/2026 đạt 21,71% [CALC-1]"],
        ["[CALC-1]"],
    )
    rendered_conf = conf_card.render_for_synthesis()
    assert "100" not in rendered_conf.splitlines()[1]
    assert "21,71% [CALC-1]" in rendered_conf

    # 4) O3 fixed: Pointer seeding ranks by keyword affinity per claim instead of blind first-come [:2]
    ptrs = [
        StructuralPointer(
            ticker="MWG",
            document_version_id="v1",
            unit_id="u_ict",
            sub_doc_slot="BCTN_CORE",
            section_path="Mảng ICT TopZone",
            page_from=3,
            block_ids=("b1",),
            signals=("SEGMENT_MDNA",),
            entities=("TopZone", "TopCare"),
            excerpt="TopZone hơn 80 cửa hàng AAR APR và TopCare trung tâm bảo hành ủy quyền Apple.",
            fiscal_year=2025,
            fiscal_quarter=0,
        ),
        StructuralPointer(
            ticker="MWG",
            document_version_id="v2",
            unit_id="u_bhx",
            sub_doc_slot="BCTN_CORE",
            section_path="Mảng Bách Hóa Xanh",
            page_from=5,
            block_ids=("b2",),
            signals=("SEGMENT_MDNA",),
            entities=("Bách Hóa Xanh",),
            excerpt="Bách Hóa Xanh doanh thu 46.900 tỷ đồng, mở mới 789 cửa hàng miền Trung và Bắc tiến.",
            fiscal_year=2025,
            fiscal_quarter=0,
        ),
        StructuralPointer(
            ticker="MWG",
            document_version_id="v3",
            unit_id="u_erablue",
            sub_doc_slot="AGM_TARGETS",
            section_path="Thảo luận ĐHĐCĐ EraBlue",
            page_from=9,
            block_ids=("b3",),
            signals=("AGM_QA",),
            entities=("EraBlue", "Erajaya"),
            excerpt="Liên doanh EraBlue Indonesia sở hữu 45%, mục tiêu 1.000 cửa hàng và doanh thu 1 tỷ USD năm 2030.",
            fiscal_year=2026,
            fiscal_quarter=0,
        ),
    ]
    seeded: set[str] = set()
    picked_era = select_affinity_pointers_for_claim(
        ptrs,
        want_tks={"MWG"},
        slots_up={"AGM_TARGETS", "BCTN_CORE"},
        claim_statement="Vì sao EraBlue Indonesia 45% là quyền chọn thập kỷ và lộ trình IPO 2030",
        doc_specs=["doc:AGM_TARGETS,BCTN_CORE|EraBlue liên doanh Indonesia 45%"],
        seeded_pointer_ids=seeded,
        limit=1,
    )
    assert [p.unit_id for p in picked_era] == ["u_erablue"]

    # 5) O5 refined: Cross-card quote dedup drops duplicate 900-char body BUT preserves [C2] back-reference on K2!
    shared_q = "[C2] (MWG AGM_TARGETS tr.5): " + ("Doanh thu BHX tăng trưởng trên 20% mở 1000 cửa hàng. " * 12)
    c1 = ClaimVerdictCard("K1", False, "Mạch 1", "Q3/2026", "CONFIRMED", ["Ý 1 [C2]"], ["[C2]"], [shared_q])
    c2 = ClaimVerdictCard("K2", False, "Mạch 2", "Q3/2026", "CONFIRMED", ["Ý 2 [C2]"], ["[C2]"], [shared_q])
    principal = VerifiedPrincipal(
        subject="u1",
        organization_id="org",
        tenant_id="org",
        allowed_project_ids=frozenset({"*"}),
        allowed_partition_ids=frozenset({"all"}),
        issuer="bff",
        key_id="k1",
        token_id="t1",
        issued_at=1,
        expires_at=9999999999,
    )

    async def _noop_sf():  # pragma: no cover
        yield None

    r_ctx = ResearchToolContext(
        as_of_date=date(2026, 11, 30),
        principal=principal,
        chat_mode="GENERAL",
        session_factory=_noop_sf,  # type: ignore[arg-type]
        evidence=ResearchEvidenceLedger(),
        session_ledger=FinancialZeroMemLedger(request_as_of_date=date(2026, 11, 30)),
    )
    prompt = build_synthesis_user_prompt(
        query="Phân tích MWG",
        brief=ResearchBrief(
            user_concern="MWG",
            answer_shape="verdict_with_reasons",
            entities=BriefEntities(tickers=["MWG"]),
            claims=[ClaimSpec(id="K1", statement="Mạch 1", evidence=["agm"])],
        ),
        exec_result=BriefExecutionResult(located=LocatedTargets(analysis_tickers=["MWG"]), claim_cards=[c1, c2]),
        ctx=r_ctx,
    )
    assert prompt.count("mở 1000 cửa hàng") <= 12
    k2_slice = prompt.split("### [K2]", 1)[1]
    assert "[C2]" in k2_slice and "đã trích" in k2_slice


def test_litellm_disables_aiodns_transport_and_classifies_connection_error_for_failover() -> None:
    import os

    from sag_api.core.config import Settings
    from sag_api.core.litellm_policy import install_litellm_policy, uninstall_litellm_policy
    from sag_api.generation.llm import _is_busy_rate_limit_error, _is_host_or_transport_failure

    assert os.environ.get("DISABLE_AIOHTTP_TRANSPORT") == "True"
    cb = install_litellm_policy(Settings())
    try:
        import litellm

        assert litellm.disable_aiohttp_transport is True
    finally:
        uninstall_litellm_policy(cb)

    class InternalServerError(Exception):
        status_code = 500

    wrapped_conn_err = InternalServerError(
        "litellm.InternalServerError: InternalServerError: OpenAIException - Connection error."
    )
    assert _is_busy_rate_limit_error(wrapped_conn_err) is True
    assert _is_host_or_transport_failure(wrapped_conn_err) is True



