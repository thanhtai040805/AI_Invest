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


# ── 10. Defect F1: CROSS_REF Explicit External Banner ─────────────────────────


def test_cross_ref_explicit_external_banner() -> None:
    from sag_api.research.tools.research_tools import format_cross_ref_origin_tag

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



