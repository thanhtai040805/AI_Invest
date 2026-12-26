"""Group D Tests (`D1..D3`): NOT_FOUND Physical Tool Circuit Breaker & Deterministic Stage-7 Clause Pruning."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import date
from types import SimpleNamespace

import pytest

from sag_agent.types import CancellationToken, ModelChunk, ModelRequest, ToolCall, Usage
from sag_api.core.principal_assertion import VerifiedPrincipal
from sag_api.research import unified_brain as ub_mod
from sag_api.research.brain_common import prune_stage7_flagged_lines
from sag_api.research.session_memory import FinancialZeroMemLedger, SessionStoryWorkspace
from sag_api.research.tools.context import ResearchEvidenceLedger, ResearchToolContext
from sag_api.research.unified_brain import (
    _strip_orphan_leading_heading,
    run_unified_adaptive_turn,
)
from sag_api.research.working_state import EnterpriseUnderstandingWorkspace


class _ScriptedModel:
    def __init__(self, turns: list[tuple[str, tuple[ToolCall, ...]]]) -> None:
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
        text, tool_calls = self._turns[idx]
        yield ModelChunk(
            text_delta=text,
            tool_calls=tool_calls,
            finish_reason="tool_calls" if tool_calls else "stop",
            usage=Usage(requests=1, input_tokens=450, output_tokens=80),
        )


def _make_ctx_with_prior_claim() -> ResearchToolContext:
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
        conversation_scope="private",
    )
    eu = EnterpriseUnderstandingWorkspace(ticker="AAA", as_of_date="2026-11-30")
    eu.record_verified_finding(claim="Liên doanh nước ngoài là động lực lợi nhuận chính của AAA", citation_ids=["C2"])
    sw = SessionStoryWorkspace.from_dict(eu.to_story_workspace_dict())
    assert sw is not None

    ledger = FinancialZeroMemLedger(request_as_of_date=date(2026, 11, 30))
    ledger.story_workspaces["AAA"] = sw

    return ResearchToolContext(
        as_of_date=date(2026, 11, 30),
        principal=principal,
        chat_mode="GENERAL",
        session_factory=_noop_session,  # type: ignore[arg-type]
        session_ledger=ledger,
        evidence=ResearchEvidenceLedger(),
        available_tickers=frozenset({"AAA"}),
    )


def test_d2_orphan_heading_cleanup_and_no_semantic_audit_symbol() -> None:
    assert _strip_orphan_leading_heading("## 2. Đối chiếu trực tiếp\n\nNội dung").startswith("## Đối chiếu trực tiếp")
    assert _strip_orphan_leading_heading("## 1. Mở đầu\n## 2. Chi tiết").startswith("## 1. Mở đầu")
    assert not hasattr(ub_mod, "should_run_semantic_audit")


def test_d2_prune_stage7_flagged_lines_is_deterministic_zero_llm() -> None:
    raw = (
        "Doanh thu Q3 đạt 12.500 tỷ đồng [CALC-1], nhưng lợi nhuận bí mật ước đạt 9.999 tỷ đồng [C1].\n"
        "- Biên gộp cải thiện rõ rệt [CALC-2].\n"
        "- Chỉ số bịa 88,8% [C99 UNVERIFIED_CLAIM].\n"
        "| Chỉ tiêu | Giá trị |\n"
        "|---|---|\n"
        "| Doanh thu | 12.500 tỷ [CALC-1] |\n"
        "| Bịa đặt | 777 tỷ [C1] |"
    )
    pruned, modified = prune_stage7_flagged_lines(
        answer_text=raw,
        unsupported_claims=[
            {"claim_text": "9.999 tỷ đồng", "sentence_excerpt": "lợi nhuận bí mật ước đạt 9.999 tỷ đồng"},
            {"claim_text": "777 tỷ", "sentence_excerpt": "| Bịa đặt | 777 tỷ |"},
        ],
        uncited_claims=[],
        rejected_citations=[{"citation_id": "C99"}],
    )
    assert modified is True
    assert "12.500 tỷ đồng [CALC-1]" in pruned
    assert "Biên gộp cải thiện rõ rệt [CALC-2]" in pruned
    assert "9.999" not in pruned
    assert "C99 UNVERIFIED_CLAIM" not in pruned
    assert "777" not in pruned


@pytest.mark.asyncio
async def test_d3_not_found_circuit_breaker_preserves_kv_cache_and_blocks_repeat_search() -> None:
    model = _ScriptedModel(
        turns=[
            (
                "",
                (
                    ToolCall(
                        id="tc-s1",
                        name="read_filings",
                        arguments={"tickers": ["AAA"], "question": "lợi nhuận liên doanh 2025"},
                    ),
                ),
            ),
            (
                "",
                (
                    ToolCall(
                        id="tc-s2",
                        name="read_filings",
                        arguments={"tickers": ["AAA"], "question": "thử tìm lại lần 2"},
                    ),
                ),
            ),
            ("Tôi đính chính nhận định cũ: báo cáo chưa công bố lợi nhuận tuyệt đối của liên doanh.", ()),
        ]
    )
    ctx = _make_ctx_with_prior_claim()

    class _EmptyRetriever:
        def __init__(self) -> None:
            self.calls = 0

        async def retrieve(self, *args, **kwargs):
            self.calls += 1
            return SimpleNamespace(sections=[], canonical_blocks={}, hipporag_hops=0)

    retriever = _EmptyRetriever()
    ctx = ResearchToolContext(
        as_of_date=ctx.as_of_date,
        principal=ctx.principal,
        chat_mode=ctx.chat_mode,
        session_factory=ctx.session_factory,
        session_ledger=ctx.session_ledger,
        evidence=ctx.evidence,
        available_tickers=ctx.available_tickers,
        retriever_override=retriever,
    )

    res = await run_unified_adaptive_turn(
        query="Tại sao lượt trước gọi liên doanh nước ngoài là động lực lợi nhuận chính?",
        model=model,
        ctx=ctx,
        route_decision={"task_action": "deep_analysis", "reasoning_budget_tier": "standard_2_3_steps"},
        explicit_tickers=["AAA"],
    )
    # Tool schema list MUST stay identical across tool-enabled rounds (prevents DeepInfra KV cache busting),
    # while the circuit breaker blocks repeat retrieval calls at 0ms (`retriever.calls == 1`).
    r1_tool_names = [t["function"]["name"] for t in model.requests[0].tools]
    r2_tool_names = [t["function"]["name"] for t in model.requests[1].tools]
    assert "read_filings" in r1_tool_names
    assert r2_tool_names == r1_tool_names
    assert retriever.calls == 1
    assert any("STRIPPED_SEARCH_TOOLS" in ev for ev in res.circuit_breaker_events)
    assert "[HARNESS_CIRCUIT_BREAKER" in str(model.requests[1].messages[-1].content)
    assert "STATUS=SKIPPED" in str(model.requests[2].messages[-1].content)
    # Invariant system prompt across rounds (0 mid-turn mutation!)
    assert model.requests[0].messages[0].content == model.requests[1].messages[0].content
    # Prior overclaim retracted -> stored in refuted_or_corrected_claims so it never resurrects!
    assert res.story_workspace is not None
    assert len(res.story_workspace["refuted_or_corrected_claims"]) == 1
    assert res.semantic_audit_applied is False
