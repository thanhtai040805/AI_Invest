"""Group E Tests (`E1..E4`): LiveWorkingState, EnterpriseUnderstandingWorkspace, Refuted Claim Isolation, and Highlight Excerpt."""

from __future__ import annotations

import pytest

from sag_api.research.working_state import (
    EU_SCHEMA_VERSION,
    EnterpriseUnderstandingWorkspace,
    LiveWorkingState,
)


def test_live_working_state_tracks_all_5_metacognitive_slots() -> None:
    lws = LiveWorkingState(
        original_query="Vì sao doanh thu và lợi nhuận Q3/2026 tăng mạnh?",
        ticker_scope=["HPG"],
        as_of_date="2026-12-08",
    )
    ob1 = lws.add_obligation("Nguồn tăng doanh thu Q3/2026")
    ob2 = lws.add_obligation("Nguồn tăng lợi nhuận Q3/2026")

    lws.register_claim("Tỷ trọng xuất khẩu Q3/2026 thấp (26,35%)", origin="USER_PREMISE")
    lws.register_claim("Xuất khẩu đóng góp 45,75% mức tăng doanh thu", origin="CALC", source_refs=["CALC-14", "C24"])
    lws.record_action(round_no=1, tool_name="search_corporate_filings", target="C24 địa lý", status="FOUND", summary="Có bảng DT 2 kỳ, thiếu biên LN")
    lws.update_obligation(ob1.id, status="ANSWERED", evidence_refs=["C24", "CALC-14"])
    lws.update_obligation(ob2.id, status="INSUFFICIENT_DATA", evidence_refs=["C24"], note="Thiếu biên LN theo khu vực")
    lws.record_delta("Bác bỏ giả thuyết tăng trưởng doanh thu gần như chỉ do nội địa")
    lws.flag_prior_claim("Tăng trưởng chủ yếu do nội địa", status="CORRECTED", basis="Xuất khẩu đóng góp 45,75%")

    assert lws.has_contradiction_or_review() is True
    rendered = lws.render_compact_block()
    assert "<WORKING_STATE>" in rendered
    assert "OB-1 [ANSWERED]" in rendered
    assert "OB-2 [INSUFFICIENT_DATA]" in rendered
    assert "[USER_PREMISE]" in rendered
    assert "[CALC]" in rendered
    assert "R1:search_corporate_filings" in rendered
    assert "[CORRECTED]" in rendered
    assert len(rendered) <= 1200


def test_enterprise_understanding_workspace_roundtrip_and_refuted_claim_non_resurrection() -> None:
    ws = EnterpriseUnderstandingWorkspace(ticker="MWG", as_of_date="2026-11-30", period_scope="FY2025-KH2026")
    ws.record_verified_fact_or_calc(
        ref_id="C1",
        summary="DMX dự kiến >80% LN, BHX gần 20% LN kế hoạch 2026",
        period="KH2026",
    )
    ws.record_verified_finding(
        claim="EraBlue là câu chuyện kỳ vọng chính của MWG",
        citation_ids=["C2"],
        conditions="Chưa kiểm chứng lợi nhuận tuyệt đối",
    )
    # Turn 3 refutes the overclaim -> MUST strip old overclaim from verified_findings and preserve in refuted bucket!
    ws.record_refuted_or_corrected(
        old_claim="EraBlue là câu chuyện kỳ vọng chính của MWG",
        reason="MWG chỉ sở hữu 45% liên doanh và chưa công bố lợi nhuận tuyệt đối để xếp trên BHX/DMX",
        replacement="EraBlue là tiềm năng dài hạn 2030, chưa phải động lực lợi nhuận chính ngắn hạn",
    )
    ws.record_gap(
        gap="Lợi nhuận tuyệt đối và biên ròng riêng của EraBlue 2025",
        impact="Không thể so sánh tỷ trọng lợi nhuận trực tiếp với BHX",
        source_status="NOT_DISCLOSED",
    )

    serialized = ws.to_story_workspace_dict()
    assert serialized["schema_version"] == EU_SCHEMA_VERSION
    assert serialized["verified_findings"] == []
    assert len(serialized["refuted_or_corrected_claims"]) == 1

    # Roundtrip via story_workspace dict + render with selected_excerpt (E4.3)
    restored = EnterpriseUnderstandingWorkspace.from_story_workspace_dict(serialized)
    block = restored.render_prompt_block(
        selected_excerpt={
            "text": "lợi nhuận tuyệt đối và biên ròng riêng của EraBlue",
            "citation_ids": ["C13"],
            "calc_ids": [],
        }
    )
    assert "[ĐÃ BÁC BỎ]" in block
    assert "<SELECTED_EXCERPT>" in block
    assert "C13" in block
    assert "KHÔNG lặp lại toàn bài" in block


def test_enterprise_understanding_workspace_upgrades_legacy_story_workspace() -> None:
    legacy = {
        "ticker": "HPG",
        "as_of_date": "2026-12-08",
        "turn_count": 2,
        "key_facts": ["DT Q3/2026 đạt 62.214 tỷ"],
        "open_threads": ["Biên gộp riêng mảng xuất khẩu"],
        "active_arcs": [{"headline": "Dung Quất 2 mở rộng công suất"}],
    }
    upgraded = EnterpriseUnderstandingWorkspace.from_story_workspace_dict(legacy)
    assert upgraded.schema_version == EU_SCHEMA_VERSION
    assert upgraded.ticker == "HPG"
    assert len(upgraded.verified_facts_and_calcs) == 1
    assert len(upgraded.conditional_or_open_gaps) == 1
    assert len(upgraded.verified_findings) == 1


def test_unified_brain_natural_activity_steps_have_zero_system_jargon() -> None:
    from sag_api.research.unified_brain import (
        _build_natural_framing_step,
        _build_natural_tool_outcome,
        _build_natural_tool_start,
    )

    framing = _build_natural_framing_step(
        query="Vì sao biên gộp tăng khi tỷ trọng mảng A thay đổi?",
        tickers=["HPG"],
        as_of_iso="2026-12-13",
        pre_method_id="mix_shift_margin",
        has_selected_excerpt=False,
        obligations=["Phân tích biên gộp"],
        timestamp_ms=120,
    )
    assert framing["type"] == "thought"
    assert framing["kind"] == "plan"
    assert "HPG" in framing["title"]
    assert "mix_shift_margin" not in framing["text"]

    label, preview, tks, qs, _ = _build_natural_tool_start(
        "search_corporate_filings",
        {"tickers": ["HPG"], "queries": ["doanh thu mảng thép"], "sub_doc_slots": ["BCTC_AUDITED"]},
        fallback_tickers=["HPG"],
    )
    assert "HPG" in label
    assert "search_corporate_filings" not in label
    assert "BCTC_AUDITED" not in preview
    assert "BCTC kiểm toán" in preview
    assert tks == ["HPG"] and qs == ["doanh thu mảng thép"]

    summary_found, extra = _build_natural_tool_outcome(
        "search_corporate_filings",
        {
            "returned_count": 3,
            "selected_documents": [{"citation_id": "C1", "ticker": "HPG", "sub_doc_slot": "BCTC_AUDITED", "page": 14}],
        },
        "FOUND",
    )
    assert "3 đoạn thuyết minh" in summary_found
    assert "CRAG" not in summary_found and "FOUND" not in summary_found
    assert len(extra["selected_documents"]) == 1

    calc_label, calc_preview, _, _, _ = _build_natural_tool_start(
        "run_grounded_calc",
        {
            "ticker": "HPG",
            "inputs": {"a": 100, "b": 200},
            "steps": [{"var": "r", "formula": "a / b", "description": "tỷ trọng xuất khẩu", "format_style": "percent"}],
        },
        fallback_tickers=["HPG"],
    )
    assert "GroundedCodeMode" not in calc_label
    assert "tỷ trọng xuất khẩu" in calc_preview

    calc_summary, calc_extra = _build_natural_tool_outcome(
        "run_grounded_calc",
        {
            "traces": [
                {"calc_id": "CALC-1", "formula": "a / b", "description": "Tỷ trọng xuất khẩu", "formatted": "50.00%"},
                {"calc_id": "CALC-2", "formula": "b - a", "description": "Chênh lệch", "formatted": "100.00"},
            ]
        },
        "EXECUTED",
    )
    assert "2 phép tính" in calc_summary
    assert len(calc_extra["calc_results"]) == 2
    assert calc_extra["calc_result"]["calc_id"] == "CALC-1"

    m_label, m_preview, _, _, _ = _build_natural_tool_start(
        "load_analysis_method",
        {"method_id": "growth_contribution_vs_share"},
        fallback_tickers=["HPG"],
    )
    assert "Nhóm C" not in m_label and "growth_contribution_vs_share" not in m_label
    assert "đóng góp tăng trưởng" in m_label.lower()
    assert len(m_preview) > 20


def test_unified_brain_scrubs_internal_tags_extracts_real_thesis_and_resolves_query_ticker() -> None:
    from contextlib import asynccontextmanager
    from datetime import date

    from sag_api.core.principal_assertion import VerifiedPrincipal
    from sag_api.research.session_memory import FinancialZeroMemLedger
    from sag_api.research.tools.context import ResearchEvidenceLedger, ResearchToolContext
    from sag_api.research.unified_brain import (
        _extract_core_thesis_paragraph,
        _resolve_scope_tickers_zero_token,
        _strip_orphan_leading_heading,
    )

    dirty = (
        "## 2. Phân tích MWG\n\n"
        "Áp dụng khung [METHOD_CARD: cfo_vs_npat_quality], FCF năm 2024 là 8.213 tỷ [CALC-*] và Q3 là 5.208 tỷ [CALC-3]."
    )
    cleaned = _strip_orphan_leading_heading(dirty)
    assert "[METHOD_CARD:" not in cleaned
    assert "[CALC-*]" not in cleaned
    assert "[CALC-3]" in cleaned
    assert cleaned.startswith("## Phân tích MWG")

    md = (
        "# 📊 PHÂN TÍCH MWG\n\n"
        "| Chỉ tiêu | 2025 |\n|---|---|\n| DT | 155.928 |\n\n"
        "MWG đang bước vào chu kỳ tăng trưởng đa động lực với BHX có lãi 2 năm liên tiếp và DMX phục hồi mạnh [C1]."
    )
    thesis = _extract_core_thesis_paragraph(md)
    assert not thesis.startswith("#")
    assert "BHX có lãi 2 năm liên tiếp" in thesis

    @asynccontextmanager
    async def _noop_session():
        yield None  # type: ignore[misc]

    principal = VerifiedPrincipal(
        subject="user-1",
        organization_id="org-1",
        allowed_project_ids=frozenset({"*"}),
        issuer="test-issuer",
        key_id="kid-1",
        token_id="tok-1",
        issued_at=1_700_000_000,
        expires_at=1_900_000_000,
        tenant_id="tenant-1",
        allowed_partition_ids=frozenset({"*"}),
    )
    ctx = ResearchToolContext(
        as_of_date=date(2026, 12, 13),
        principal=principal,
        chat_mode="GENERAL",
        session_factory=_noop_session,
        session_ledger=FinancialZeroMemLedger(request_as_of_date=date(2026, 12, 13)),
        evidence=ResearchEvidenceLedger(),
        available_tickers=frozenset({"MWG", "HPG", "FPT"}),
    )
    assert _resolve_scope_tickers_zero_token(
        query="Phân tích MWG giúp tôi nhé", explicit_tickers=(), ctx=ctx
    ) == ["MWG"]

    ctx.session_ledger.active_episode_tickers = ["MWG"]
    assert _resolve_scope_tickers_zero_token(
        query="có hãy sâu hơn nhé", explicit_tickers=(), ctx=ctx
    ) == ["MWG"]


def test_interleaved_thinking_agent_message_gate_scrubber_and_chunk_splitter() -> None:
    from sag_agent.types import AgentMessage, ToolCall
    from sag_api.research.chat_orchestrator import _split_verified_answer_chunks
    from sag_api.research.unified_brain import (
        _ThinkingStreamEmitter,
        resolve_initial_thinking_mode,
    )

    # 1. AgentMessage preserves reasoning_content across multi-round tool calls
    msg = AgentMessage(
        role="assistant",
        content="",
        tool_calls=(ToolCall(id="tc-1", name="search_corporate_filings", arguments={"tickers": ["MWG"]}),),
        reasoning_content="Cần đối chiếu biên lợi nhuận Bách Hóa Xanh với Điện Máy Xanh.",
    )
    model_dict = msg.to_model_dict()
    assert model_dict["reasoning_content"] == "Cần đối chiếu biên lợi nhuận Bách Hóa Xanh với Điện Máy Xanh."
    assert len(model_dict["tool_calls"]) == 1
    restored = AgentMessage.from_dict(
        {
            "role": "assistant",
            "content": "",
            "reasoning_content": model_dict["reasoning_content"],
            "tool_calls": [{"id": "tc-1", "name": "search_corporate_filings", "arguments": {"tickers": ["MWG"]}}],
        }
    )
    assert restored.reasoning_content == msg.reasoning_content

    # 2. Pure router-tier thinking policy (zero query regex inspection!)
    from sag_api.research.unified_brain import resolve_reasoning_policy

    assert resolve_reasoning_policy({"is_short_circuit": True}) == (False, 0, 0, "short_circuit")
    assert resolve_reasoning_policy({"reasoning_budget_tier": "zero_tool"}) == (False, 0, 0, "router:zero_tool")
    assert resolve_reasoning_policy({"reasoning_budget_tier": "light_1_2_steps"}) == (
        True,
        300,
        2,
        "router:light_1_2_steps",
    )
    assert resolve_reasoning_policy({"reasoning_budget_tier": "standard_2_3_steps"}) == (
        True,
        600,
        3,
        "router:standard_2_3_steps",
    )
    assert resolve_reasoning_policy({"reasoning_budget_tier": "deep_4_6_steps"}) == (
        True,
        900,
        4,
        "router:deep_4_6_steps",
    )
    # Fallback or low confidence -> defaults cleanly to standard_2_3_steps
    assert resolve_reasoning_policy({"fallback_used": True, "reasoning_budget_tier": "zero_tool"})[:3] == (
        True,
        600,
        3,
    )
    assert resolve_reasoning_policy({"confidence": 0.30, "reasoning_budget_tier": "zero_tool"})[:3] == (
        True,
        600,
        3,
    )
    assert resolve_initial_thinking_mode(route_decision={"reasoning_budget_tier": "light_1_2_steps"}) == (
        True,
        "router:light_1_2_steps",
    )

    # 3. Stream emitter scrubs internal prompt/tool jargon while buffering on word boundaries
    emitter = _ThinkingStreamEmitter(flush_chars=32)
    chunks = [
        emitter.push("Theo cách tiếp cận Story-First, tôi kiểm tra CORE_FINANCIAL_SNAPSHOT "),
        emitter.push("và gọi search_corporate_filings trên BCTN_CORE thay vì khuôn mẫu báo cáo 7 mục."),
        emitter.flush(),
    ]
    combined = "".join(chunks)
    assert "Story-First" not in combined
    assert "CORE_FINANCIAL_SNAPSHOT" not in combined
    assert "search_corporate_filings" not in combined
    assert "BCTN_CORE" not in combined
    assert "khuôn mẫu báo cáo 7 mục" not in combined
    assert "Báo cáo thường niên" in combined

    # 4. Progressive verified answer chunker preserves exact markdown byte-for-byte
    long_md = (
        "## Câu chuyện lõi của MWG\n\n"
        + ("Doanh thu chuỗi Bách Hóa Xanh và Điện Máy Xanh tiếp tục phân hóa rõ rệt qua từng quý [C1]. " * 18)
        + "\n\n| Chuỗi | Doanh thu |\n|---|---|\n| DMX | 95.000 tỷ |\n| BHX | 46.000 tỷ |"
    )
    split_chunks = _split_verified_answer_chunks(long_md)
    assert len(split_chunks) >= 4
    assert "".join(split_chunks) == long_md


@pytest.mark.asyncio
async def test_no_mid_turn_escalation_and_invariant_system_prompt_across_rounds() -> None:
    from collections.abc import AsyncIterator
    from contextlib import asynccontextmanager
    from datetime import date

    from sag_agent.types import CancellationToken, ModelChunk, ModelRequest, ToolCall, Usage
    from sag_api.core.principal_assertion import VerifiedPrincipal
    from sag_api.research.session_memory import FinancialZeroMemLedger
    from sag_api.research.tools.context import ResearchEvidenceLedger, ResearchToolContext
    from sag_api.research.unified_brain import run_unified_adaptive_turn

    class _MultiRoundModel:
        def __init__(self) -> None:
            self.requests: list[ModelRequest] = []

        async def stream_turn(
            self, request: ModelRequest, cancellation: CancellationToken
        ) -> AsyncIterator[ModelChunk]:
            cancellation.raise_if_cancelled()
            self.requests.append(request)
            if len(self.requests) == 1:
                yield ModelChunk(
                    reasoning_delta="Kiểm tra cơ cấu biên gộp kỳ gần nhất.",
                    text_delta="",
                    tool_calls=(
                        ToolCall(
                            id="tc-m1",
                            name="run_calc",
                            arguments={
                                "ticker": "AAA",
                                "inputs": {"gp": 20.0, "rev": 100.0},
                                "steps": [
                                    {
                                        "var": "gpm",
                                        "formula": "safe_div(gp, rev)",
                                        "description": "Biên gộp",
                                        "format_style": "percent",
                                    }
                                ],
                            },
                        ),
                    ),
                    finish_reason="tool_calls",
                    usage=Usage(requests=1, input_tokens=300, output_tokens=40, reasoning_tokens=12),
                )
            else:
                yield ModelChunk(
                    reasoning_delta="Cần tách biên gộp nội tại từng mảng khỏi hiệu ứng cơ cấu tỷ trọng.",
                )
                yield ModelChunk(
                    text_delta="Biên gộp cải thiện nhờ dịch chuyển cơ cấu sản phẩm.",
                    finish_reason="stop",
                    usage=Usage(requests=1, input_tokens=500, output_tokens=80, reasoning_tokens=28),
                )

    @asynccontextmanager
    async def _noop_session():
        yield None  # type: ignore[misc]

    principal = VerifiedPrincipal(
        subject="user-1",
        organization_id="org-1",
        allowed_project_ids=frozenset({"*"}),
        issuer="test-issuer",
        key_id="kid-1",
        token_id="tok-1",
        issued_at=1_700_000_000,
        expires_at=1_900_000_000,
        tenant_id="tenant-1",
        allowed_partition_ids=frozenset({"*"}),
    )
    ctx = ResearchToolContext(
        as_of_date=date(2026, 12, 13),
        principal=principal,
        chat_mode="GENERAL",
        session_factory=_noop_session,  # type: ignore[arg-type]
        session_ledger=FinancialZeroMemLedger(request_as_of_date=date(2026, 12, 13)),
        evidence=ResearchEvidenceLedger(),
        available_tickers=frozenset({"AAA"}),
    )
    model = _MultiRoundModel()
    res = await run_unified_adaptive_turn(
        query="Biên gộp AAA kỳ gần nhất là bao nhiêu?",
        model=model,
        ctx=ctx,
        route_decision={"task_action": "fact_lookup", "reasoning_budget_tier": "light_1_2_steps"},
        explicit_tickers=["AAA"],
    )
    assert len(model.requests) == 2
    assert model.requests[0].metadata.get("enable_thinking") is True
    assert model.requests[0].metadata.get("thinking_budget") == 300
    assert model.requests[1].metadata.get("enable_thinking") is True
    assert model.requests[1].metadata.get("thinking_budget") == 300
    assert model.requests[0].messages[0].content == model.requests[1].messages[0].content
    assert res.thinking_enabled is True
    assert res.thinking_trigger == "router:light_1_2_steps"
    assert not any("THINKING_ESCALATED_MID_TURN" in ev for ev in res.circuit_breaker_events)
    assert res.outcome.reasoning_tokens == 40
    assert any(a.get("kind") == "reasoning" and a.get("status") == "done" for a in res.outcome.activity_log)


@pytest.mark.asyncio
async def test_reranker_never_truncates_appended_ppr_bridges_and_protects_bridge_quota() -> None:
    from datetime import date

    from sag_api.research.chat_orchestrator import RetrievedResearchSection
    from sag_api.services.reranker_client import rerank_and_grade_sections

    class _SurfaceLexicalReranker:
        provider = "mock"
        model = "mock-cross-encoder"

        def is_enabled(self) -> bool:
            return True

        async def score_documents(self, query: str, docs: list[str]) -> list[float]:
            del query
            # Assign high surface lexical scores to direct hits and lower (but valid) scores to PPR AGM bridges
            return [0.12 if "ĐHĐCĐ Hỏi-Đáp" in d else 0.85 for d in docs]

    direct_24 = [
        RetrievedResearchSection(
            ticker="MWG",
            doc_id="doc-q3",
            document_version_id="ver-q3",
            sub_doc_slot="QUARTER_NOTES",
            page_from=i + 1,
            page_to=i + 1,
            published_date=date(2026, 10, 28),
            content=f"Thuyết minh doanh thu mảng điện máy mục {i + 1}",
            heading=f"Mục {i + 1}",
            hipporag_hops=0,
            score=0.90 - i * 0.01,
        )
        for i in range(24)
    ]
    # Appended at indices 24..26 (previously chopped off completely by `items[:24]`!)
    ppr_bridges = [
        RetrievedResearchSection(
            ticker="MWG",
            doc_id="doc-agm",
            document_version_id="ver-agm",
            sub_doc_slot="AGM_TARGETS",
            page_from=5 + j,
            page_to=5 + j,
            published_date=date(2026, 4, 21),
            content=f"ĐHĐCĐ Hỏi-Đáp Ban lãnh đạo giải thích nguyên nhân thay đổi sở hữu DMX và lãi suất #{j + 1}",
            heading=f"Hỏi-Đáp ĐHĐCĐ #{j + 1}",
            hipporag_hops=2,
            score=0.72 - j * 0.02,
        )
        for j in range(3)
    ]

    out = await rerank_and_grade_sections(
        "doanh thu mảng điện máy",
        [*direct_24, *ppr_bridges],
        top_k=8,
        target_tickers=["MWG"],
        protect_table_cards=True,
        min_table_cards=1,
        protect_ppr_bridges=True,
        min_ppr_bridges=2,
        min_rerank_score=0.15,
        reranker=_SurfaceLexicalReranker(),  # type: ignore[arg-type]
    )
    assert len(out.sections) == 8
    surviving_bridges = [s for s in out.sections if getattr(s, "hipporag_hops", 0) >= 1]
    assert len(surviving_bridges) == 2, f"Expected 2 protected PPR bridges, got {len(surviving_bridges)}"
    assert all(s.sub_doc_slot == "AGM_TARGETS" for s in surviving_bridges)


def test_extract_follow_up_suggestions_strips_block_before_stage7_and_handles_fallbacks() -> None:
    from sag_api.research.unified_brain import extract_follow_up_suggestions

    # 1. Primary locked `<FOLLOW_UPS>` delimiter with numbers inside suggestions (must be stripped from body!)
    raw = (
        "Xuất khẩu đóng góp **45.75%** [CALC-1] vào mức tăng doanh thu Q3/2026.\n\n"
        "<FOLLOW_UPS>\n"
        "- Tồn kho tăng 45,4% và vòng quay 72 ngày ([CALC-19]) có gây áp lực dòng tiền Q4/2026 không?\n"
        "- **So sánh định giá:** P/E 9,8x của MWG đặt cạnh FRT và DGW đang rẻ hay hợp lý?\n"
        "</FOLLOW_UPS>"
    )
    body, suggestions = extract_follow_up_suggestions(raw)
    assert "<FOLLOW_UPS>" not in body
    assert "72 ngày" not in body
    assert "45.75%" in body
    assert len(suggestions) == 2
    assert "[CALC-19]" not in suggestions[0]
    assert "()" not in suggestions[0]
    assert "**" not in suggestions[1]
    assert "72 ngày" in suggestions[0]

    # 2. Unclosed `<FOLLOW_UPS>` tag still stripped cleanly without leaking XML
    unclosed = "Nội dung chính [CALC-1].\n\n<FOLLOW_UPS>\n- Kiểm tra biên gộp từng mảng trong Q3/2026?"
    body_u, sug_u = extract_follow_up_suggestions(unclosed)
    assert "<FOLLOW_UPS>" not in body_u
    assert len(sug_u) == 1

    # 3. Legacy markdown heading fallback still works seamlessly
    legacy = "Nội dung chính [CALC-1].\n\n### Hướng đào sâu tiếp theo\n- Đối chiếu kế hoạch ĐHĐCĐ với tiến độ 9 tháng?"
    body_l, sug_l = extract_follow_up_suggestions(legacy)
    assert "Hướng đào sâu tiếp theo" not in body_l
    assert sug_l == ["Đối chiếu kế hoạch ĐHĐCĐ với tiến độ 9 tháng?"]


@pytest.mark.asyncio
async def test_macro_and_market_brief_hydrates_calc_traces_and_kg_macro_hops() -> None:
    from contextlib import asynccontextmanager
    from datetime import date

    from sag_api.core.principal_assertion import VerifiedPrincipal
    from sag_api.research.session_memory import FinancialZeroMemLedger
    from sag_api.research.tools.context import ResearchEvidenceLedger, ResearchToolContext
    from sag_api.research.tools.research_tools import build_macro_and_market_brief, build_unified_brain_tools
    from sag_api.research.unified_brain import resolve_initial_thinking_mode

    class _FakeCoreReader:
        async def fetch_pit_market_and_macro_tape(self, as_of_date, tickers=()):
            del as_of_date, tickers
            return {
                "vnindex_close": 1649.74,
                "vnindex_ret_1m": -0.0293,
                "regime": {"current_regime": "RANGE_BOUND", "breadth_above_ma50_pct": 32.5},
                "foreign_net_5d_vnd": -2291.8e9,
                "foreign_net_20d_vnd": -6622.5e9,
                "macro": {
                    "vninbr_interbank_rate": {"latest": 6.41, "date": "2026-11-18", "unit": "%", "change_1m_pct": -0.122},
                    "usd_vnd_exchange": {"latest": 25705.0, "date": "2026-11-18", "unit": "VND/USD"},
                    "cpi": {"latest": 3.45, "date": "2026-08-24", "unit": "% yoy"},
                },
                "company_signals": {
                    "MWG": {
                        "latest_price_vnd": 67500.0,
                        "pe_5y_pctile": 0.053,
                        "pe_5y_median": 18.72,
                        "foreign_ownership_pct": 49.0,
                        "foreign_room_remaining": 0.0,
                        "insider_net_shares_6m": 1302678.0,
                        "insider_buy_events_6m": 5,
                        "insider_sell_events_6m": 1,
                        "cash_dividend_12m_vnd": 2000.0,
                        "cash_dividend_yield_12m": 0.0296,
                    }
                },
            }

    class _FakeKGStore:
        async def get_subgraph_for_ticker(self, ticker, as_of_date):
            del ticker, as_of_date
            return {
                "macro_snapshots": [
                    {
                        "macro_factor": "vninbr_interbank_rate",
                        "verification_tier": "DOC_ONLY",
                        "beta": 0.0,
                        "effective_from": "2026-10-28",
                    }
                ]
            }

    @asynccontextmanager
    async def _noop_session():
        yield None  # type: ignore[misc]

    principal = VerifiedPrincipal(
        subject="user-1",
        organization_id="org-1",
        allowed_project_ids=frozenset({"*"}),
        issuer="test-issuer",
        key_id="kid-1",
        token_id="tok-1",
        issued_at=1_700_000_000,
        expires_at=1_900_000_000,
        tenant_id="tenant-1",
        allowed_partition_ids=frozenset({"*"}),
    )
    ctx = ResearchToolContext(
        as_of_date=date(2026, 12, 13),
        principal=principal,
        chat_mode="GENERAL",
        session_factory=_noop_session,  # type: ignore[arg-type]
        session_ledger=FinancialZeroMemLedger(request_as_of_date=date(2026, 12, 13)),
        evidence=ResearchEvidenceLedger(),
        available_tickers=frozenset({"MWG"}),
        core_reader=_FakeCoreReader(),  # type: ignore[arg-type]
        kg_store_override=_FakeKGStore(),  # type: ignore[arg-type]
    )

    txt, meta = await build_macro_and_market_brief(ctx, ["MWG"])
    assert meta["macro_indicators_count"] == 3
    assert meta["company_signals_count"] == 1
    assert meta["kg_macro_hops_count"] == 1
    assert "6.41%" in txt and "-89 bps" in txt and "25,705" in txt and "18.72x" in txt and "1,302,678" in txt
    assert "[CALC-1]" in txt and "[CALC-2]" in txt and "[KG:MACRO|DOC_ONLY]" in txt
    assert len(ctx.evidence.calculator_traces) == 2
    assert ctx.evidence.calculator_traces[0]["inputs"]["vninbr_interbank_rate_change_1m_pct_bps"] == {
        "value": 89,
        "unit": "bps",
    }
    assert len(ctx.evidence.graph_hops) == 1
    assert any(t.spec.name == "world_context" for t in build_unified_brain_tools())
    assert resolve_initial_thinking_mode(
        route_decision={"task_action": "follow_up", "reasoning_budget_tier": "standard_2_3_steps"},
    ) == (True, "router:standard_2_3_steps")


