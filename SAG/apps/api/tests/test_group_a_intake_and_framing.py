"""Group A Tests (`A1..A3`): Question Framing, Obligation Decomposition, Selected Excerpt, Zero Thinking, and No Forced [MEM:*] Leak."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import date
from typing import Any

import pytest

from sag_agent.types import CancellationToken, ModelChunk, ModelRequest, Usage
from sag_api.core.principal_assertion import VerifiedPrincipal
from sag_api.research.session_memory import FinancialZeroMemLedger
from sag_api.research.tools.context import ResearchEvidenceLedger, ResearchToolContext
from sag_api.research.unified_brain import (
    _decompose_obligations,
    run_unified_adaptive_turn,
)


class _ScriptedModelProvider:
    """Deterministic ModelProvider test double recording every ModelRequest."""

    def __init__(self, turns: list[tuple[str, tuple[Any, ...]]]) -> None:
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
            usage=Usage(requests=1, input_tokens=400, output_tokens=60),
        )


def _make_ctx(
    *,
    selected_excerpt: dict[str, Any] | None = None,
    tier0_mem: str = "",
) -> ResearchToolContext:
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
    return ResearchToolContext(
        as_of_date=date(2026, 12, 8),
        principal=principal,
        chat_mode="GENERAL",
        session_factory=_noop_session,  # type: ignore[arg-type]
        session_ledger=FinancialZeroMemLedger(request_as_of_date=date(2026, 12, 8)),
        evidence=ResearchEvidenceLedger(),
        available_tickers=frozenset({"HPG", "MWG"}),
        catalog_profiles=(
            {"ticker": "HPG", "company_name": "Hòa Phát", "available_slots": ["BCTC Q3/2026", "Thuyết minh Q3/2026"]},
        ),
        tier0_memory_prompt=tier0_mem,
        selected_excerpt=selected_excerpt,
    )


def test_a2_obligation_decomposition_preserves_multi_clause_revenue_and_profit() -> None:
    obs = _decompose_obligations(
        "Tỷ trọng xuất khẩu HPG thấp (26,35%) thì có phải phần lớn mức tăng doanh thu và lợi nhuận Q3/2026 đến từ nội địa?"
    )
    assert len(obs) == 2
    assert "doanh thu" in obs[0].lower()
    assert "lợi nhuận" in obs[1].lower()


def test_a1_personal_memory_cue_gate_blocks_enterprise_leak_and_allows_preference_queries() -> None:
    from sag_api.research.chat_orchestrator import _query_needs_personal_memory

    assert _query_needs_personal_memory("Vì sao doanh thu và lợi nhuận HPG Q3/2026 tăng mạnh?") is False
    assert _query_needs_personal_memory("So sánh EraBlue và Bách Hóa Xanh trong kế hoạch 2026 của MWG") is False
    assert _query_needs_personal_memory("Mình thích ổn định thôi") is True
    assert _query_needs_personal_memory("Mã VHM có phù hợp với khẩu vị tích sản của tôi không?") is True


@pytest.mark.asyncio
async def test_a1_a3_unified_brain_injects_selected_excerpt_and_enforces_enable_thinking_false() -> None:
    model = _ScriptedModelProvider(
        turns=[
            ("Doanh thu thực hiện 6T/2026 là **405 tỷ đồng** theo bản đính chính hợp lệ [C2].", ()),
        ]
    )
    ctx = _make_ctx(
        selected_excerpt={
            "text": "tiền kinh doanh giảm mạnh trong quý 3",
            "source_message_id": "msg-42",
            "citation_ids": ["C4"],
            "calc_ids": ["CALC-2"],
        }
    )
    res = await run_unified_adaptive_turn(
        query="Vì sao lại thế?",
        model=model,
        ctx=ctx,
        route_decision={"task_action": "fact_lookup", "memory_recall_need": "none"},
        explicit_tickers=["HPG"],
    )
    assert len(model.requests) == 1
    assert model.requests[0].metadata.get("enable_thinking") is False
    user_msg = str(model.requests[0].messages[1].content)
    assert "<SELECTED_EXCERPT>" in user_msg
    assert "tiền kinh doanh giảm mạnh trong quý 3" in user_msg
    assert "C4" in user_msg and "CALC-2" in user_msg
    assert "[MEM:" not in user_msg
    assert res.outcome.agent_turns == 1
    assert res.outcome.tool_calls_count == 0
    assert res.semantic_audit_applied is False
