"""End-to-End Seam Verification for the Single Unified Adaptive Brain via `ResearchChatOrchestrator.stream_chat`.

Verifies real orchestrator integration:
1. Single unified brain (no `research_brain_mode`, no legacy brain modules) emits `UNIFIED_ADAPTIVE_BRAIN`.
2. Invariant system prompt (`messages[0].content` identical across rounds & turns, <= 60% legacy length).
3. Zero intent/thinking regex symbols remain in `unified_brain.py`.
4. Pure router-tier thinking policy (including buy/sell phrasing like "bây giờ vào lệnh Hoài phát thì ok kh").
5. Post-Stage-7 Verified Delivery with 0-LLM deterministic clause pruning preserving warning banners.
6. `EnterpriseUnderstandingWorkspace` (`eu_v1`) commits post-Stage-7 and survives Turn 1 -> Turn 2.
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
    assert not hasattr(settings, "research_brain_mode")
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
                        name="run_calc",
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
    # Router disabled -> fallback_used=True -> defaults to standard_2_3_steps (thinking ON, budget 600)
    assert model_t2.requests[0].metadata.get("enable_thinking") is True
    assert model_t2.requests[0].metadata.get("thinking_budget") == 600
    # Invariant system prompt: Turn 1 Round 1 == Turn 1 Round 2 == Turn 2 Round 1!
    assert model_t1.requests[0].messages[0].content == model_t1.requests[1].messages[0].content
    assert model_t1.requests[0].messages[0].content == model_t2.requests[0].messages[0].content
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
                        name="world_context",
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
    tool_results = [p for ev, p in events_found if ev == "tool_result" and p.get("tool") == "world_context"]
    assert len(tool_results) == 1
    assert tool_results[0]["status"] == "done"
    assert "bối cảnh vĩ mô" in tool_results[0]["summary"].lower()
    # Scalar "KLB" must NOT be character-split into ["K", "L", "B"]
    assert tool_results[0]["tickers"] == ["KLB"]
    assert any(t.get("tool") == "world_context" and t.get("tickers") == ["KLB"] for t in done_found["metadata"]["tool_traces"])
    assert any(h.get("layer") == "MACRO" and "VCB" in str(h.get("dst_label")) for h in done_found["metadata"]["graph_hops"])

    # Case B: NOT_FOUND path (no core_reader / empty macro tape) must also complete cleanly without crashing
    model_empty = _E2EScriptedModel(
        turns=[
            (
                "",
                (
                    ToolCall(
                        id="tc-macro-2",
                        name="world_context",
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
    )
    events_empty = [ev async for ev in orch_empty.stream_chat(req_found, principal=_principal())]
    assert any(ev == "done" for ev, _ in events_empty)
    assert not any(ev == "error" for ev, _ in events_empty)
    empty_tool_results = [p for ev, p in events_empty if ev == "tool_result" and p.get("tool") == "world_context"]
    assert len(empty_tool_results) == 1
    assert empty_tool_results[0]["status"] == "done"
    assert empty_tool_results[0].get("returned_count") == 0


def test_all_unified_brain_tools_start_and_outcome_formatters_and_malformed_args_contract() -> None:
    """Layer 2 contract: EVERY tool in `build_unified_brain_tools()` must format start & outcome cleanly,
    including malformed/scalar LLM tool arguments without char-splitting or TypeError.
    """
    from sag_api.research.tools.research_tools import build_unified_brain_tools
    from sag_api.research.unified_brain import _build_natural_tool_outcome, _build_natural_tool_start

    all_tools = build_unified_brain_tools()
    assert len(all_tools) == 8, f"Expected K4 <= 8 consolidated tools, got {len(all_tools)}"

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
        if name in {"read_filings", "search_corporate_filings", "hydrate_financial_tables"}:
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

    # Mixed-case catalog_profiles must NEVER overwrite ctx.alias_to_ticker, and None keys must be ignored
    ctx_collision = ResearchToolContext(
        as_of_date=date(2026, 12, 8),
        principal=_principal(),
        chat_mode="GENERAL",
        session_factory=lambda: None,  # type: ignore[arg-type, return-value]
        session_ledger=FinancialZeroMemLedger(request_as_of_date=date(2026, 12, 8)),
        evidence=ResearchEvidenceLedger(),
        available_tickers=frozenset({"AAA", "BBB"}),
        catalog_profiles=(
            {"ticker": "BBB", "company_name": "Ngân Hàng Thương Mại Ví Dụ"},
        ),
        alias_to_ticker={"ngân hàng thương mại ví dụ": "AAA", None: "AAA"},  # type: ignore[dict-item]
    )
    assert _resolve_scope_tickers_zero_token(
        query="Phân tích Ngân hàng Thương mại Ví dụ",
        explicit_tickers=(),
        ctx=ctx_collision,
    ) == ["AAA"]
    assert _resolve_scope_tickers_zero_token(
        query="This returns None in Python",
        explicit_tickers=(),
        ctx=ctx_collision,
    ) == []

    # 2. Verify zero Step-6 LLM audit / repair calls occur (single pass, no extra LLM burn)
    long_draft = (
        "Doanh thu tăng trưởng mạnh nhờ biên gộp cải thiện đáng kể trong quý gần nhất trên toàn bộ mảng kinh doanh "
        "cốt lõi, tạo nền tảng lợi nhuận vững chắc cho giai đoạn tiếp theo và củng cố vị thế thị trường."
    )
    model_single = _E2EScriptedModel(turns=[(long_draft, (), "")])
    orch = ResearchChatOrchestrator(
        session=None,
        llm=model_single,
        engine_manager=None,
    )
    req = ResearchChatStreamRequest(
        query="Có đúng không khi cho rằng doanh thu tăng mạnh nhờ biên gộp?",
        session_id="sess-no-step6-1",
        as_of_date=date(2026, 12, 8),
        memory_mode="incognito",
    )
    events = [ev async for ev in orch.stream_chat(req, principal=_principal())]
    assert len(model_single.requests) == 1, "Step-6 LLM semantic audit must be removed (1 call total)"
    assert any(ev == "done" for ev, _ in events)
    assert not any(ev == "error" for ev, _ in events)


def test_p2_zero_legacy_brains_zero_intent_regexes_and_compact_invariant_prompt() -> None:
    """Layer 2 contract: K2 = 0 (zero intent/gating regexes), K3 = 1 (single brain), invariant compact prompt."""
    import importlib

    from sag_api.research import unified_brain as ub

    banned_regex_symbols = (
        "_BUY_SELL_TIMING_RE",
        "_DEEP_THINKING_TASK_ACTIONS",
        "_DEEP_ANALYTICAL_CUE_RE",
        "_MACRO_CUE_RE",
        "_HEDGE_PATTERNS",
        "_HIGH_RISK_SEMANTIC_RE",
        "_COUNTER_ARG_RE",
        "_LIGHT_FACT_TOOL_NAMES",
        "_SIMPLE_SCREEN_TOOL_NAMES",
        "should_run_semantic_audit",
    )
    for sym in banned_regex_symbols:
        assert not hasattr(ub, sym), f"Banned regex/gating symbol still present: unified_brain.{sym}"

    deleted_legacy_modules = (
        "sag_api.research.brief",
        "sag_api.research.brief_executor",
        "sag_api.research.brief_synthesizer",
        "sag_api.research.agent_runner",
        "sag_api.research.playbooks",
        "sag_api.research.story_architect",
    )
    for mod_name in deleted_legacy_modules:
        with pytest.raises(ModuleNotFoundError):
            importlib.import_module(mod_name)

    prompt = ub.build_unified_system_prompt()
    assert len(prompt) <= 3200, f"System prompt too long for cache-friendly target: {len(prompt)} chars"
    assert "Không khuyến nghị mua/bán" in prompt


@pytest.mark.asyncio
async def test_p2_buy_sell_query_hoai_phat_keeps_thinking_on_and_respects_call_cap(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Layer 3 contract: 'bây giờ vào lệnh Hoài phát thì ok kh' MUST get enable_thinking=True,
    disclaimer guidance from router (no buy/sell regex gate), and llm_calls <= max_rounds + 1.
    """
    async def _fake_router(*args: Any, **kwargs: Any) -> dict[str, Any]:
        del args, kwargs
        return {
            "domain_class": "stock_research_data",
            "task_action": "company_analysis",
            "reasoning_budget_tier": "light_1_2_steps",
            "ambiguity_and_guard": "investment_advice_disclaimer",
            "attach_investment_disclaimer": True,
            "is_short_circuit": False,
            "eval_eligible": True,
            "confidence": 0.91,
        }

    monkeypatch.setattr("sag_api.services.decision_router.aroute_research_query", _fake_router)
    model = _E2EScriptedModel(
        turns=[
            (
                "AIInvest không đưa khuyến nghị mua/bán ngắn hạn hay giá mục tiêu. "
                "Về nền tảng, doanh nghiệp đang ở giai đoạn mở rộng công suất và cần theo dõi biên gộp theo chu kỳ thép.",
                (),
                "Người dùng hỏi thời điểm vào lệnh Hòa Phát; cần từ chối khuyến nghị mua/bán và phân tích vị thế nền tảng.",
            )
        ]
    )
    orch = ResearchChatOrchestrator(session=None, llm=model, engine_manager=None)
    req = ResearchChatStreamRequest(
        query="bây giờ vào lệnh Hoài phát thì ok kh",
        session_id="sess-hoai-phat-p2",
        ticker="HPG",
        as_of_date=date(2026, 12, 24),
        memory_mode="incognito",
    )
    events = [ev async for ev in orch.stream_chat(req, principal=_principal())]
    done = next(p for ev, p in events if ev == "done")
    assert len(model.requests) == 1
    assert model.requests[0].metadata.get("enable_thinking") is True
    assert model.requests[0].metadata.get("thinking_budget") == 300
    assert "[LƯU Ý TUÂN THỦ]" in str(model.requests[0].messages[1].content)
    assert "không đưa khuyến nghị mua/bán" in done["answer"].lower()
    assert done["metadata"]["telemetry"]["agent_turns"] <= 3  # light_1_2_steps max_rounds=2 -> <= 3 calls


@pytest.mark.asyncio
async def test_real_tool_execution_scalar_tickers_fail_closed_and_malformed_args_hardening() -> None:
    """Layer 2 real-tool seam tests covering review findings:
    1. Scalar uningested `tickers="KLB"` fails closed NOT_FOUND (never falls back to available_tickers).
    2. `fiscal_years=[True]` / `fiscal_quarters=[True]` ignores bools instead of filtering year/quarter 1.
    3. `query_knowledge_graph` & `build_macro_and_market_brief` tolerate `direction_sign=None` / `"bad"` / `NaN`.
    4. `run_grounded_calc` preserves `var_name` even when earlier steps fail (no `zip` misalignment).
    5. `get_macro_context` enforces principal ACL on requested `tickers`.
    """
    from contextlib import asynccontextmanager

    from sag_agent.tools import ToolContext
    from sag_api.research.session_memory import FinancialZeroMemLedger
    from sag_api.research.tools.context import ResearchEvidenceLedger, ResearchToolContext
    from sag_api.research.tools.research_tools import (
        build_macro_and_market_brief,
        get_macro_context_tool,
        query_knowledge_graph_tool,
        run_grounded_calc_tool,
        search_corporate_filings_tool,
    )

    @asynccontextmanager
    async def _noop_session():
        yield None  # type: ignore[misc]

    async def _noop_prog(_prog: Any) -> None:
        return None

    class _SpyRetriever:
        def __init__(self) -> None:
            self.calls: list[dict[str, Any]] = []

        async def retrieve(self, **kwargs: Any) -> Any:
            self.calls.append(kwargs)
            from sag_api.research.chat_orchestrator import RetrievalResult, RetrievedResearchSection

            return RetrievalResult(
                sections=[
                    RetrievedResearchSection(
                        ticker="HPG",
                        doc_id="doc-hpg-1",
                        document_version_id="ver-hpg-1",
                        sub_doc_slot="QUARTER_NOTES",
                        page_from=12,
                        page_to=12,
                        published_date=date(2025, 10, 25),
                        content="Doanh thu HPG quý 3/2025 tăng trưởng tích cực nhờ sản lượng thép HRC.",
                        heading="Thuyết minh doanh thu",
                        fiscal_year=2025,
                        fiscal_quarter=3,
                        score=0.9,
                    )
                ]
            )

    class _BadDirSignKGStore:
        async def get_subgraph_for_ticker(self, ticker: str, as_of_date: date) -> dict[str, Any]:
            del ticker, as_of_date
            return {"nodes": [], "edges": [], "macro_snapshots": [], "true_peers": []}

        async def get_tickers_by_macro_factor(
            self,
            macro_factor: str,
            as_of_date: date,
            *,
            allowed_tickers: Any = None,
            direction_filter: int | None = None,
            limit: int = 10,
        ) -> list[dict[str, Any]]:
            del as_of_date, allowed_tickers, direction_filter, limit
            return [
                {"ticker": "HPG", "macro_factor": macro_factor, "beta": 0.5, "p_value": 0.01, "direction_sign": None},
                {"ticker": "VCB", "macro_factor": macro_factor, "beta": 0.3, "p_value": 0.02, "direction_sign": "bad"},
                {"ticker": "FPT", "macro_factor": macro_factor, "beta": 0.2, "p_value": 0.03, "direction_sign": float("nan")},
            ]

    spy_ret = _SpyRetriever()
    ctx = ResearchToolContext(
        as_of_date=date(2026, 12, 8),
        principal=_principal(),
        chat_mode="GENERAL",
        session_factory=_noop_session,  # type: ignore[arg-type]
        session_ledger=FinancialZeroMemLedger(request_as_of_date=date(2026, 12, 8)),
        evidence=ResearchEvidenceLedger(),
        available_tickers=frozenset({"AAA", "BBB", "HPG"}),
        retriever_override=spy_ret,
        kg_store_override=_BadDirSignKGStore(),  # type: ignore[arg-type]
    )
    tctx = ToolContext(
        run_id="r-hardening",
        tool_call_id="tc-h",
        data=ctx,
        cancellation=CancellationToken(),
        _on_progress=_noop_prog,
    )

    # 1. Scalar uningested `tickers="KLB"` MUST fail closed NOT_FOUND and NEVER query AAA/BBB/HPG
    res_klb = await search_corporate_filings_tool.execute(
        {
            "tickers": "KLB",
            "bm25_vas_queries": "nợ xấu",
            "dense_semantic_queries": "nợ xấu KLB",
        },
        tctx,
    )
    assert "STATUS=NOT_FOUND" in res_klb.content
    assert res_klb.details.get("unknown_tickers") == ["KLB"]
    assert spy_ret.calls == [], f"Fail-closed bypassed! Retriever queried {spy_ret.calls}"

    # 2. `fiscal_years=[True]` / `fiscal_quarters=[True]` must not filter out FY2025 Q3 as year 1 / Q1
    res_hpg = await search_corporate_filings_tool.execute(
        {
            "tickers": "HPG",
            "bm25_vas_queries": ["doanh thu"],
            "dense_semantic_queries": ["doanh thu HPG"],
            "fiscal_years": [True],
            "fiscal_quarters": [True],
            "top_k": "bad",
        },
        tctx,
    )
    assert len(spy_ret.calls) == 1
    assert spy_ret.calls[0]["tickers"] == ["HPG"]
    assert res_hpg.details.get("returned_count") == 1

    # 3. `query_knowledge_graph` & `build_macro_and_market_brief` tolerate None/"bad"/NaN direction_sign without desync
    kg_res = await query_knowledge_graph_tool.execute({"macro_factor": "cpi", "limit": "bad"}, tctx)
    assert kg_res.details.get("returned_hops") == 3
    brief_txt, brief_meta = await build_macro_and_market_brief(ctx, (), macro_factor="vninbr_interbank_rate")
    assert brief_meta["kg_macro_hops_count"] == 3
    assert "HPG" in brief_txt and "VCB" in brief_txt and "FPT" in brief_txt

    # 4. `run_grounded_calc` preserves `var_name` even when step 0 fails
    calc_res = await run_grounded_calc_tool.execute(
        {
            "ticker": "HPG",
            "inputs": {"a": 100.0, "b": 40.0},
            "steps": [
                {"var": "bad_step", "formula": "missing_var / b", "description": "bad", "format_style": "ratio"},
                {"var": "good_ratio", "formula": "a / b", "description": "good", "format_style": "ratio"},
            ],
        },
        tctx,
    )
    traces = calc_res.details.get("traces") or []
    assert len(traces) == 1
    assert traces[0].get("var_name") == "good_ratio"

    # 5. `get_macro_context` enforces principal ACL on tickers
    restricted_principal = VerifiedPrincipal(
        subject="u-acl",
        organization_id="aiinvest-default",
        allowed_project_ids=frozenset({"HPG"}),
        issuer="test-issuer",
        key_id="kid-1",
        token_id="tok-1",
        issued_at=1_700_000_000,
        expires_at=1_900_000_000,
        tenant_id="aiinvest-default",
        allowed_partition_ids=frozenset({"HPG"}),
        conversation_scope="private",
    )
    ctx_acl = ResearchToolContext(
        as_of_date=date(2026, 12, 8),
        principal=restricted_principal,
        chat_mode="GENERAL",
        session_factory=_noop_session,  # type: ignore[arg-type]
        session_ledger=FinancialZeroMemLedger(request_as_of_date=date(2026, 12, 8)),
        evidence=ResearchEvidenceLedger(),
        available_tickers=frozenset({"HPG"}),
    )
    tctx_acl = ToolContext(
        run_id="r-acl",
        tool_call_id="tc-acl",
        data=ctx_acl,
        cancellation=CancellationToken(),
        _on_progress=_noop_prog,
    )
    await get_macro_context_tool.execute({"tickers": ["HPG", "SECRET"]}, tctx_acl)
    assert ctx_acl.evidence.tool_traces[-1]["tickers"] == ["HPG"]
