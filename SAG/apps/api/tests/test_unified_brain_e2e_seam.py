"""End-to-End Seam Verification for `Unified Adaptive Brain v1.0` (`ARCH_U+`) via `ResearchChatOrchestrator.stream_chat`.

Verifies real orchestrator integration:
1. Default `research_brain_mode == "unified_adaptive"` emits `retrieval_mode="UNIFIED_ADAPTIVE_BRAIN"`.
2. Post-Step-6 / Post-Stage-7 Verified Delivery (Decision #2): `delta` event arrives STRICTLY AFTER
   Stage 7 `verification` completes (zero unverified draft streamed beforehand, zero raw `<think>`).
3. `selected_excerpt` (`E4.3`) reaches the model prompt cleanly via `ResearchChatStreamRequest`.
4. `EnterpriseUnderstandingWorkspace` (`eu_v1`) commits post-Stage-7 and survives Turn 1 -> Turn 2
   via `story_workspace`, isolating refuted claims so they cannot resurrect.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from datetime import date
from typing import Any

import pytest

from sag_agent.types import CancellationToken, ModelChunk, ModelRequest, ToolCall, Usage
from sag_api.core.config import settings
from sag_api.core.principal_assertion import VerifiedPrincipal
from sag_api.research.chat_orchestrator import ResearchChatOrchestrator
from sag_api.schemas.research_chat import (
    ChatHistoryMessage,
    ResearchChatStreamRequest,
    SelectedExcerptInput,
)


class _E2EScriptedModel:
    configured = True

    def __init__(
        self,
        turns: list[tuple[str, tuple[ToolCall, ...]] | tuple[str, tuple[ToolCall, ...], str]],
    ) -> None:
        self._turns = list(turns)
        self.requests: list[ModelRequest] = []

    async def stream_turn(
        self,
        request: ModelRequest,
        cancellation: CancellationToken,
    ) -> AsyncIterator[ModelChunk]:
        cancellation.raise_if_cancelled()
        self.requests.append(request)
        idx = min(len(self.requests) - 1, len(self._turns) - 1)
        turn = self._turns[idx]
        text = turn[0]
        tool_calls = turn[1]
        reasoning = turn[2] if len(turn) > 2 else ""
        if reasoning:
            yield ModelChunk(reasoning_delta=reasoning)
        yield ModelChunk(
            text_delta=text,
            tool_calls=tool_calls,
            finish_reason="tool_calls" if tool_calls else "stop",
            usage=Usage(
                requests=1,
                input_tokens=420,
                output_tokens=75,
                cached_tokens=120,
                reasoning_tokens=45 if reasoning else 0,
            ),
        )


def _principal() -> VerifiedPrincipal:
    return VerifiedPrincipal(
        subject="e2e-user-1",
        organization_id="aiinvest-default",
        allowed_project_ids=frozenset({"*"}),
        issuer="test-issuer",
        key_id="kid-e2e",
        token_id="tok-e2e",
        issued_at=1_700_000_000,
        expires_at=1_900_000_000,
        tenant_id="aiinvest-default",
        allowed_partition_ids=frozenset({"*"}),
        conversation_scope="private",
    )


@pytest.mark.asyncio
async def test_e2e_unified_adaptive_seam_post_stage7_delivery_and_eu_v1_persistence(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert settings.research_brain_mode == "unified_adaptive"
    # Keep unit E2E deterministic offline (live drex-max-v2 tested separately in live suite)
    monkeypatch.setattr(settings, "decision_provider", "disabled")

    # Turn 1: Excerpt follow-up activates Hybrid Interleaved Thinking, streams clean reasoning across tool rounds,
    # preserves `reasoning_content` into Round 2, and emits verified `delta` STRICTLY AFTER Stage 7 completes.
    model_t1 = _E2EScriptedModel(
        turns=[
            (
                "",
                (
                    ToolCall(
                        id="tc-calc-1",
                        name="run_grounded_calc",
                        arguments={
                            "ticker": "HPG",
                            "inputs": {
                                "rev_export_q3_26": 16395.447,
                                "rev_export_q3_25": 4588.849,
                                "rev_total_q3_26": 62214.187,
                                "rev_total_q3_25": 36407.416,
                            },
                            "steps": [
                                {
                                    "var": "export_contrib",
                                    "formula": "safe_div(rev_export_q3_26 - rev_export_q3_25, rev_total_q3_26 - rev_total_q3_25)",
                                    "description": "Đóng góp tăng trưởng xuất khẩu Q3/2026",
                                    "format_style": "percent",
                                }
                            ],
                        },
                    ),
                ),
                "Tỷ trọng xuất khẩu chỉ 26,35% nhưng cần tính đóng góp tuyệt đối vào mức tăng doanh thu Q3/2026.",
            ),
            (
                "Xuất khẩu đóng góp **45.75%** [CALC-1] vào mức tăng doanh thu Q3/2026 của HPG.\n\n"
                "<FOLLOW_UPS>\n"
                "- Biên gộp mảng xuất khẩu so với nội địa trong 9T/2026 chênh lệch ra sao?\n"
                "- Tiến độ Dung Quất 2 và công suất 5,6 triệu tấn/năm ảnh hưởng gì tới khấu hao 2026?\n"
                "</FOLLOW_UPS>",
                (),
                "Kết quả tính toán xác nhận xuất khẩu đóng góp gần một nửa mức tăng doanh thu quý này.",
            ),
        ]
    )

    orch = ResearchChatOrchestrator(
        session=None,
        llm=model_t1,
        engine_manager=None,
        brain_mode="unified_adaptive",
    )
    req_t1 = ResearchChatStreamRequest(
        query="Tỷ trọng xuất khẩu HPG thấp (26,35%) thì xuất khẩu đóng góp bao nhiêu vào tăng trưởng doanh thu Q3/2026?",
        session_id="sess-e2e-uab-1",
        ticker="HPG",
        as_of_date=date(2026, 12, 8),
        memory_mode="incognito",
        selected_excerpt=SelectedExcerptInput(
            text="tỷ trọng xuất khẩu Q3/2026 chỉ đạt 26,35%",
            source_message_id="msg-prior-1",
            citation_ids=["C24"],
            calc_ids=["CALC-2"],
        ),
    )

    events: list[tuple[str, dict[str, Any]]] = []
    async for ev_name, payload in orch.stream_chat(req_t1, principal=_principal()):
        events.append((ev_name, payload))

    # 1. Verify selected_excerpt reached Round 1 user prompt, Interleaved Thinking activated,
    #    and Round 1 `reasoning_content` was preserved in Round 2's assistant tool-call message!
    assert len(model_t1.requests) >= 2
    assert model_t1.requests[0].metadata.get("enable_thinking") is True
    assert model_t1.requests[0].metadata.get("thinking_budget") == 600
    assert "<SELECTED_EXCERPT>" in str(model_t1.requests[0].messages[1].content)
    assert "tỷ trọng xuất khẩu Q3/2026 chỉ đạt 26,35%" in str(model_t1.requests[0].messages[1].content)
    assistant_tool_msgs = [
        m for m in model_t1.requests[1].messages if m.role == "assistant" and m.tool_calls
    ]
    assert len(assistant_tool_msgs) == 1
    assert "đóng góp tuyệt đối" in (assistant_tool_msgs[0].reasoning_content or "")
    assert "reasoning_content" in assistant_tool_msgs[0].to_model_dict()

    # 2. Post-Step-6 / Post-Stage-7 Verified Delivery invariant (Decision #2):
    # `delta` MUST come AFTER `stage: verification (done)` and BEFORE `done`!
    ver_done_idx = next(
        i for i, (ev, p) in enumerate(events) if ev == "stage" and p.get("stage") == "verification" and p.get("status") == "done"
    )
    delta_indices = [i for i, (ev, _) in enumerate(events) if ev == "delta"]
    done_idx = next(i for i, (ev, _) in enumerate(events) if ev == "done")
    assert delta_indices, "Expected verified delta event"
    assert all(di > ver_done_idx for di in delta_indices), "Draft delta must NEVER stream before Stage 7 completes"
    assert all(di < done_idx for di in delta_indices)
    # Layered Interleaved Thinking streamed cleanly as `thought(kind="reasoning")` and finalized to `status="done"`
    reasoning_thoughts = [p for ev, p in events if ev == "thought" and p.get("kind") == "reasoning"]
    assert any(p.get("id") == "thinking-round-1" and p.get("status") == "done" for p in reasoning_thoughts)
    assert any(p.get("id") == "thinking-round-2" and p.get("status") == "done" for p in reasoning_thoughts)

    # 3. Verify telemetry, structured `follow_up_suggestions` isolated from Stage 7, and eu_v1 story_workspace
    done_payload = events[done_idx][1]
    meta = done_payload["metadata"]
    assert "<FOLLOW_UPS>" not in done_payload["answer"]
    assert "5,6 triệu tấn" not in done_payload["answer"]
    assert len(meta["follow_up_suggestions"]) == 2
    assert "Biên gộp mảng xuất khẩu" in meta["follow_up_suggestions"][0]
    assert meta["telemetry"]["unsupported_numeric_claims_count"] == 0
    assert meta["telemetry"]["retrieval_mode"] == "UNIFIED_ADAPTIVE_BRAIN"
    sw = meta["story_workspace"]
    assert sw is not None
    assert sw["schema_version"] == "eu_v1"
    assert sw["ticker"] == "HPG"
    assert any(c.get("formatted") == "45.75%" for c in sw["verified_facts_and_calcs"])

    # 4. Turn 2 continuity: pass Turn 1's `story_workspace` in history -> model receives structured <ENTERPRISE_UNDERSTANDING>
    model_t2 = _E2EScriptedModel(
        turns=[
            ("Đã đối chiếu từ kết quả lượt trước: xuất khẩu đóng góp 45.75% [CALC-1].", ()),
        ]
    )
    orch_t2 = ResearchChatOrchestrator(
        session=None,
        llm=model_t2,
        engine_manager=None,
        brain_mode="unified_adaptive",
    )
    req_t2 = ResearchChatStreamRequest(
        query="Nhắc lại tỷ lệ đóng góp tăng trưởng xuất khẩu Q3/2026 của HPG?",
        session_id="sess-e2e-uab-1",
        ticker="HPG",
        as_of_date=date(2026, 12, 8),
        memory_mode="incognito",
        history=[
            ChatHistoryMessage(role="user", content=req_t1.query, primary_ticker="HPG", turn_as_of_date=date(2026, 12, 8)),
            ChatHistoryMessage(
                role="assistant",
                content=done_payload["answer"],
                primary_ticker="HPG",
                turn_as_of_date=date(2026, 12, 8),
                story_workspace=sw,
            ),
        ],
    )
    t2_events = [ev async for ev in orch_t2.stream_chat(req_t2, principal=_principal())]
    assert any(ev == "done" for ev, _ in t2_events)
    assert model_t2.requests[0].metadata.get("enable_thinking") is False
    assert not any(ev == "thought" and p.get("kind") == "reasoning" for ev, p in t2_events)
    t2_prompt = str(model_t2.requests[0].messages[1].content)
    assert '<ENTERPRISE_UNDERSTANDING ticker="HPG"' in t2_prompt
    assert "45.75%" in t2_prompt


@pytest.mark.asyncio
async def test_e2e_unified_adaptive_get_macro_context_tool_does_not_crash_stream(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Regression for production `[stream_error]` NameError in `_build_natural_tool_outcome('get_macro_context')`.

    Exercises the real `ResearchChatOrchestrator.stream_chat` -> `run_unified_adaptive_turn` ->
    `get_macro_context` tool seam (both FOUND with live macro tape + NOT_FOUND with no core reader),
    including KG `direction_sign=None` and scalar string `tickers="KLB"` LLM arguments.
    """
    monkeypatch.setattr(settings, "decision_provider", "disabled")

    class _FakeMacroCoreReader:
        async def fetch_pit_market_and_macro_tape(self, as_of_date: date, *, tickers: Any = ()) -> dict[str, Any]:
            del as_of_date, tickers
            return {
                "macro": {
                    "vninbr_interbank_rate": {
                        "latest": 4.85,
                        "date": "2026-12-08",
                        "unit": "%",
                        "change_1m_pct": 0.08,
                    }
                },
                "vnindex_close": 1275.5,
            }

    class _FakeMacroKGStore:
        async def get_subgraph_for_ticker(self, ticker: str, as_of_date: date) -> dict[str, Any]:
            del ticker, as_of_date
            return {"nodes": [], "edges": [], "macro_snapshots": [], "true_peers": []}

        async def get_true_peers(self, ticker: str, as_of_date: date, limit: int = 5) -> list[dict[str, Any]]:
            del ticker, as_of_date, limit
            return []

        async def get_tickers_by_macro_factor(
            self,
            macro_factor: str,
            as_of_date: date,
            *,
            allowed_tickers: Any = None,
            limit: int = 10,
        ) -> list[dict[str, Any]]:
            del as_of_date, allowed_tickers, limit
            return [
                {
                    "ticker": "VCB",
                    "macro_factor": macro_factor,
                    "beta": 0.42,
                    "p_value": 0.01,
                    "direction_sign": None,  # nullable DB column must not raise TypeError
                    "verification_tier": "QUANT_ONLY",
                    "effective_from": "2026-11-01",
                }
            ]

    # Case A: FOUND path + scalar string `tickers` + KG `direction_sign=None`
    model_found = _E2EScriptedModel(
        turns=[
            (
                "",
                (
                    ToolCall(
                        id="tc-macro-1",
                        name="get_macro_context",
                        arguments={"tickers": "KLB", "macro_factor": "vninbr_interbank_rate"},
                    ),
                ),
                "Cần đối chiếu mặt bằng lãi suất liên ngân hàng cho bối cảnh ngành ngân hàng.",
            ),
            (
                "Lãi suất liên ngân hàng VNIBOR hiện ở mức 4.85% [CALC-1]; hiện chưa có hồ sơ BCTC của mã này trong kho PIT.",
                (),
                "Đã tổng hợp bối cảnh vĩ mô và nêu rõ phạm vi dữ liệu.",
            ),
        ]
    )
    orch_found = ResearchChatOrchestrator(
        session=None,
        llm=model_found,
        engine_manager=None,
        core_reader=_FakeMacroCoreReader(),  # type: ignore[arg-type]
        kg_store=_FakeMacroKGStore(),  # type: ignore[arg-type]
        brain_mode="unified_adaptive",
    )
    req_found = ResearchChatStreamRequest(
        query="Phân tích ngân hàng Kiên Long trong bối cảnh lãi suất hiện tại",
        session_id="sess-macro-crash-reg-1",
        as_of_date=date(2026, 12, 8),
        memory_mode="incognito",
    )
    events_found = [ev async for ev in orch_found.stream_chat(req_found, principal=_principal())]
    assert not any(ev == "error" for ev, _ in events_found)
    done_found = next(p for ev, p in events_found if ev == "done")
    tool_results = [p for ev, p in events_found if ev == "tool_result" and p.get("tool") == "get_macro_context"]
    assert len(tool_results) == 1
    assert tool_results[0]["status"] == "done"
    assert "bối cảnh vĩ mô" in tool_results[0]["summary"].lower()
    # Scalar "KLB" must NOT be character-split into ["K", "L", "B"]
    assert tool_results[0]["tickers"] == ["KLB"]
    assert any(t.get("tool") == "get_macro_context" and t.get("tickers") == ["KLB"] for t in done_found["metadata"]["tool_traces"])
    assert any(h.get("layer") == "MACRO" and "VCB" in str(h.get("dst_label")) for h in done_found["metadata"]["graph_hops"])

    # Case B: NOT_FOUND path (no core_reader / empty macro tape) must also complete cleanly without crashing
    model_empty = _E2EScriptedModel(
        turns=[
            (
                "",
                (
                    ToolCall(
                        id="tc-macro-2",
                        name="get_macro_context",
                        arguments={"macro_factor": "vninbr_interbank_rate"},
                    ),
                ),
                "Kiểm tra nhanh dữ liệu vĩ mô.",
            ),
            ("Hiện chưa có dữ liệu vĩ mô PIT khả dụng để đánh giá thêm.", (), ""),
        ]
    )
    orch_empty = ResearchChatOrchestrator(
        session=None,
        llm=model_empty,
        engine_manager=None,
        core_reader=None,
        brain_mode="unified_adaptive",
    )
    events_empty = [ev async for ev in orch_empty.stream_chat(req_found, principal=_principal())]
    assert any(ev == "done" for ev, _ in events_empty)
    assert not any(ev == "error" for ev, _ in events_empty)


def test_all_unified_brain_tools_start_and_outcome_formatters_and_malformed_args_contract() -> None:
    """Layer 2 contract: EVERY tool in `build_unified_brain_tools()` must format start & outcome cleanly,
    including malformed/scalar LLM tool arguments without char-splitting or TypeError.
    """
    from sag_api.research.tools.research_tools import build_unified_brain_tools
    from sag_api.research.unified_brain import _build_natural_tool_outcome, _build_natural_tool_start

    all_tools = build_unified_brain_tools()
    assert len(all_tools) >= 13

    for tool in all_tools:
        name = tool.spec.name
        # 1. Valid normal args
        label, preview, tks, qs, slots = _build_natural_tool_start(
            name,
            {"tickers": ["HPG"], "sectors": ["Thép"], "sub_doc_slots": ["BCTN_CORE"], "macro_factor": "cpi"},
            ["HPG"],
        )
        assert isinstance(label, str) and label
        assert isinstance(preview, str)
        assert isinstance(tks, list)
        assert isinstance(qs, list)
        assert isinstance(slots, list)

        # 2. Malformed/scalar LLM args (string instead of list, non-iterable int/bool)
        s_label, s_preview, s_tks, s_qs, s_slots = _build_natural_tool_start(
            name,
            {
                "tickers": "KLB",
                "sectors": "Ngân hàng",
                "sub_doc_slots": "BCTN_CORE",
                "steps": "not-a-list",
                "table_ids": 999,
                "vas_terms": 123,
                "dense_semantic_queries": True,
            },
            [],
        )
        assert isinstance(s_label, str) and s_label
        assert isinstance(s_preview, str)
        assert s_tks == ["KLB"], f"{name} split scalar ticker into {s_tks}"
        if name in {"search_corporate_filings", "hydrate_financial_tables"}:
            assert s_slots == ["BCTN_CORE"], f"{name} split scalar slot into {s_slots}"
        else:
            assert all(len(s) > 1 for s in s_slots), f"{name} split scalar slot into {s_slots}"
        assert "K, L, B" not in s_label and "N, g, â" not in s_preview

        # 3. Outcome formatter across FOUND / NOT_FOUND / TOOL_ERROR
        for st_label in ("FOUND", "NOT_FOUND", "LOADED", "EXECUTED", "TOOL_ERROR"):
            res = _build_natural_tool_outcome(
                name,
                {"returned_count": 3 if st_label == "FOUND" else 0, "kg_hops": [{"layer": "MACRO"}]},
                st_label,
                error_msg="boom" if st_label == "TOOL_ERROR" else None,
            )
            assert isinstance(res, tuple) and len(res) == 2, f"{name} returned invalid tuple: {res!r}"
            summary, extra = res
            assert isinstance(summary, str)
            assert isinstance(extra, dict)


@pytest.mark.asyncio
async def test_unified_brain_step6_audit_handles_scalar_issues_and_db_aliases_resolve_beyond_80(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Verify Step-6 semantic audit handles scalar `issues` JSON without TypeError, and
    `_resolve_scope_tickers_zero_token` honors DB-derived `aliases` & `ctx.alias_to_ticker` (0% hardcoded).
    """
    from sag_api.research.session_memory import FinancialZeroMemLedger
    from sag_api.research.tools.context import ResearchEvidenceLedger, ResearchToolContext
    from sag_api.research.unified_brain import _resolve_scope_tickers_zero_token

    monkeypatch.setattr(settings, "decision_provider", "disabled")

    # 1. Zero-overfitting DB alias resolution (profile aliases + full org alias_to_ticker beyond 80-profile cap)
    ctx_alias = ResearchToolContext(
        as_of_date=date(2026, 12, 8),
        principal=_principal(),
        chat_mode="GENERAL",
        session_factory=lambda: None,  # type: ignore[arg-type, return-value]
        session_ledger=FinancialZeroMemLedger(request_as_of_date=date(2026, 12, 8)),
        evidence=ResearchEvidenceLedger(),
        available_tickers=frozenset({"AAA", "ZZZ"}),
        catalog_profiles=(
            {
                "ticker": "AAA",
                "company_name": "Công ty Cổ phần Nhựa An Phát Xanh",
                "aliases": ["Công ty Cổ phần Nhựa An Phát Xanh", "Nhựa An Phát Xanh"],
            },
        ),
        alias_to_ticker={"ngân hàng thương mại ví dụ": "ZZZ"},
    )
    assert _resolve_scope_tickers_zero_token(
        query="Phân tích Nhựa An Phát Xanh cho tôi nhé",
        explicit_tickers=(),
        ctx=ctx_alias,
    ) == ["AAA"]
    assert _resolve_scope_tickers_zero_token(
        query="Phân tích Ngân hàng Thương mại Ví dụ giúp mình",
        explicit_tickers=(),
        ctx=ctx_alias,
    ) == ["ZZZ"]

    # 2. Step-6 semantic audit with non-list `issues` JSON (int / str) must NOT raise TypeError
    long_draft = (
        "Doanh thu tăng trưởng mạnh nhờ biên gộp cải thiện đáng kể trong quý gần nhất trên toàn bộ mảng kinh doanh "
        "cốt lõi, tạo nền tảng lợi nhuận vững chắc cho giai đoạn tiếp theo và củng cố vị thế dẫn đầu thị trường "
        "với dòng tiền ổn định hơn nhiều so với cùng kỳ năm trước."
    )
    model_audit = _E2EScriptedModel(
        turns=[
            (long_draft, (), ""),
            ('{"verdict": "NEEDS_REPAIR", "issues": 123, "fix_guidance": "Giữ giọng trung tính"}', (), ""),
            ("Doanh thu và lợi nhuận có tín hiệu tích cực nhưng cần đối chiếu thêm thuyết minh.", (), ""),
        ]
    )
    orch = ResearchChatOrchestrator(
        session=None,
        llm=model_audit,
        engine_manager=None,
        brain_mode="unified_adaptive",
    )
    req = ResearchChatStreamRequest(
        query="Có đúng không khi cho rằng doanh thu tăng mạnh nhờ biên gộp?",
        session_id="sess-audit-scalar-1",
        as_of_date=date(2026, 12, 8),
        memory_mode="incognito",
    )
    events = [ev async for ev in orch.stream_chat(req, principal=_principal())]
    assert len(model_audit.requests) == 3, "Expected draft -> Step 6 audit -> Step 6 repair turns"
    assert any(ev == "done" for ev, _ in events)
    assert not any(ev == "error" for ev, _ in events)
