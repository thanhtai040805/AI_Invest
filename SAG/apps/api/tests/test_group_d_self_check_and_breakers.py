"""Group D Tests (`D1..D3`): NOT_FOUND Physical Tool Circuit Breaker, Semantic Audit Repair, and Post-Step-6 Delivery."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import date

import pytest

from sag_agent.types import CancellationToken, ModelChunk, ModelRequest, ToolCall, Usage
from sag_api.core.principal_assertion import VerifiedPrincipal
from sag_api.research.session_memory import FinancialZeroMemLedger, SessionStoryWorkspace
from sag_api.research.tools.context import ResearchEvidenceLedger, ResearchToolContext
from sag_api.research.unified_brain import (
    _strip_orphan_leading_heading,
    run_unified_adaptive_turn,
    should_run_semantic_audit,
)
from sag_api.research.working_state import EnterpriseUnderstandingWorkspace, LiveWorkingState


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
    eu = EnterpriseUnderstandingWorkspace(ticker="MWG", as_of_date="2026-11-30")
    eu.record_verified_finding(claim="EraBlue là câu chuyện kỳ vọng chính của MWG", citation_ids=["C2"])
    sw = SessionStoryWorkspace.from_dict(eu.to_story_workspace_dict())
    assert sw is not None

    ledger = FinancialZeroMemLedger(request_as_of_date=date(2026, 11, 30))
    ledger.story_workspaces["MWG"] = sw

    return ResearchToolContext(
        as_of_date=date(2026, 11, 30),
        principal=principal,
        chat_mode="GENERAL",
        session_factory=_noop_session,  # type: ignore[arg-type]
        session_ledger=ledger,
        evidence=ResearchEvidenceLedger(),
        available_tickers=frozenset({"MWG"}),
    )


def test_d2_orphan_heading_cleanup_and_semantic_audit_gating() -> None:
    assert _strip_orphan_leading_heading("## 2. Đối chiếu trực tiếp\n\nNội dung").startswith("## Đối chiếu trực tiếp")
    assert _strip_orphan_leading_heading("## 1. Mở đầu\n## 2. Chi tiết").startswith("## 1. Mở đầu")

    lws = LiveWorkingState(original_query="Doanh thu 6T/2026 là bao nhiêu?")
    # Simple short fact lookup MUST NOT trigger Layer 2 semantic audit
    assert should_run_semantic_audit("Doanh thu 6T/2026 là bao nhiêu?", "Doanh thu 6T/2026 là 405 tỷ [C2].", lws) is False
    # Long answer with ranking/causal claims MUST trigger Layer 2 semantic audit
    long_ranking = " ".join(["EraBlue là động lực lợi nhuận chính nhờ tăng trưởng mạnh."] * 6)
    assert should_run_semantic_audit("So sánh EraBlue và BHX", long_ranking, lws) is True


@pytest.mark.asyncio
async def test_d3_not_found_circuit_breaker_physically_strips_search_tool() -> None:
    # Model calls search_corporate_filings on Round 1 -> returns NOT_FOUND (no retriever configured -> 0 results / NOT_FOUND)
    model = _ScriptedModel(
        turns=[
            (
                "",
                (
                    ToolCall(
                        id="tc-s1",
                        name="search_corporate_filings",
                        arguments={"tickers": ["MWG"], "dense_semantic_queries": ["EraBlue lợi nhuận tuyệt đối 2025"]},
                    ),
                ),
            ),
            ("Tôi đính chính nhận định cũ: báo cáo chưa công bố lợi nhuận tuyệt đối EraBlue.", ()),
        ]
    )
    ctx = _make_ctx_with_prior_claim()
    # Patch search_corporate_filings execution result cleanly via monkeypatch-free empty retriever?
    # Wait: if engine_manager is None and retriever_override is None, let's provide a tiny empty stub retriever!
    from types import SimpleNamespace

    class _EmptyRetriever:
        async def retrieve(self, *args, **kwargs):
            return SimpleNamespace(sections=[], canonical_blocks={}, hipporag_hops=0)

    ctx = ResearchToolContext(
        as_of_date=ctx.as_of_date,
        principal=ctx.principal,
        chat_mode=ctx.chat_mode,
        session_factory=ctx.session_factory,
        session_ledger=ctx.session_ledger,
        evidence=ctx.evidence,
        available_tickers=ctx.available_tickers,
        retriever_override=_EmptyRetriever(),
    )

    res = await run_unified_adaptive_turn(
        query="Tại sao lượt trước bạn lại gọi EraBlue là động lực lợi nhuận chính?",
        model=model,
        ctx=ctx,
        route_decision={"task_action": "deep_analysis"},
        explicit_tickers=["MWG"],
        enable_semantic_audit=False,
    )
    # Round 1 had search_corporate_filings; Round 2 MUST have search_corporate_filings physically stripped!
    r1_tool_names = [t["function"]["name"] for t in model.requests[0].tools]
    r2_tool_names = [t["function"]["name"] for t in model.requests[1].tools]
    assert "search_corporate_filings" in r1_tool_names
    assert "search_corporate_filings" not in r2_tool_names
    assert any("STRIPPED_SEARCH_TOOLS" in ev for ev in res.circuit_breaker_events)
    assert "[HARNESS_CIRCUIT_BREAKER" in str(model.requests[1].messages[-1].content)
    # Prior overclaim retracted -> stored in refuted_or_corrected_claims so it never resurrects!
    assert res.story_workspace is not None
    assert len(res.story_workspace["refuted_or_corrected_claims"]) == 1


@pytest.mark.asyncio
async def test_d1_d2_layer2_semantic_audit_repairs_before_on_delta_emission() -> None:
    emitted_deltas: list[str] = []

    async def _capture_delta(chunk: str) -> None:
        emitted_deltas.append(chunk)

    draft_too_strong = " ".join(
        [
            "EraBlue là động lực lợi nhuận chính vượt trội hơn Bách Hóa Xanh nhờ thị trường Indonesia lớn gấp ~5 lần.",
        ]
        * 3
    )
    repaired_answer = (
        "Tôi đính chính nhận định cũ: chưa đủ căn cứ xếp EraBlue là động lực lợi nhuận chính vượt Bách Hóa Xanh "
        "vì MWG chỉ sở hữu 45% liên doanh và báo cáo không công bố lợi nhuận tuyệt đối [C2][C13]."
    )
    model = _ScriptedModel(
        turns=[
            (draft_too_strong, ()),
            ('{"verdict": "NEEDS_REPAIR", "issues": ["Khẳng định vượt căn cứ và dùng gấp ~5 lần chưa tính"], "fix_guidance": "Đính chính nhận định cũ và bỏ gấp ~5 lần"}', ()),
            (repaired_answer, ()),
        ]
    )
    ctx = _make_ctx_with_prior_claim()
    res = await run_unified_adaptive_turn(
        query="Tại sao lượt trước bạn lại gọi EraBlue là động lực lợi nhuận chính?",
        model=model,
        ctx=ctx,
        route_decision={"task_action": "deep_analysis"},
        explicit_tickers=["MWG"],
        on_delta=_capture_delta,
        enable_semantic_audit=True,
    )
    assert res.semantic_audit_applied is True
    assert len(model.requests) == 3  # Draft + Layer-2 Audit + 1 local repair
    assert res.outcome.answer_text == repaired_answer
    # Post-Step-6 delivery guarantee: ONLY repaired final answer emitted via on_delta (never unverified draft!)
    assert emitted_deltas == [repaired_answer]
    assert res.story_workspace is not None
    assert res.story_workspace["schema_version"] == "eu_v1"
    assert len(res.story_workspace["refuted_or_corrected_claims"]) == 1
