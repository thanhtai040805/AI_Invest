"""Group B Tests (`B1..B3`): PIT Document Manifest, Parallel Tool Execution, Status Tracking, and Uncertainty-Dig Gate."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import date
from typing import Any

import pytest

from sag_agent.types import CancellationToken, ModelChunk, ModelRequest, ToolCall, Usage
from sag_api.core.principal_assertion import VerifiedPrincipal
from sag_api.research.session_memory import FinancialZeroMemLedger
from sag_api.research.tools.context import ResearchEvidenceLedger, ResearchToolContext
from sag_api.research.unified_brain import _build_pit_document_manifest, run_unified_adaptive_turn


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
            usage=Usage(requests=1, input_tokens=500, output_tokens=90),
        )


def _make_ctx(*, with_archive: bool = True) -> ResearchToolContext:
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
        as_of_date=date(2026, 10, 30),
        principal=principal,
        chat_mode="GENERAL",
        session_factory=_noop_session,  # type: ignore[arg-type]
        session_ledger=FinancialZeroMemLedger(request_as_of_date=date(2026, 10, 30)),
        evidence=ResearchEvidenceLedger(),
        available_tickers=frozenset({"RTL_B"}) if with_archive else frozenset(),
        catalog_profiles=(
            (
                {
                    "ticker": "RTL_B",
                    "company_name": "Chuỗi Bán Lẻ B",
                    "available_slots": ["BCTC Q3/2026", "Thuyết minh chi tiết Q3/2026"],
                },
            )
            if with_archive
            else ()
        ),
    )


def test_b1_pit_document_manifest_lists_available_filings() -> None:
    ctx = _make_ctx(with_archive=True)
    manifest, has_unread = _build_pit_document_manifest(ctx, ["RTL_B"])
    assert has_unread is True
    assert "RTL_B" in manifest
    assert "Thuyết minh chi tiết Q3/2026" in manifest

    empty_ctx = _make_ctx(with_archive=False)
    manifest_empty, has_unread_empty = _build_pit_document_manifest(empty_ctx, [])
    assert has_unread_empty is False
    assert "chưa có hồ sơ" in manifest_empty


@pytest.mark.asyncio
async def test_b2_parallel_tool_batch_and_live_working_state_injection() -> None:
    model = _ScriptedModel(
        turns=[
            (
                "",
                (
                    ToolCall(
                        id="tc-1",
                        name="load_analysis_method",
                        arguments={"method_id": "organic_vs_acquisition_bridge"},
                    ),
                    ToolCall(
                        id="tc-2",
                        name="run_grounded_calc",
                        arguments={
                            "ticker": "RTL_B",
                            "inputs": {"rev_total_delta": 30.0, "rev_acquired": 38.0, "rev_prev": 120.0},
                            "steps": [
                                {
                                    "var": "organic_delta",
                                    "formula": "rev_total_delta - rev_acquired",
                                    "description": "Tăng trưởng nội tại (tỷ đồng)",
                                    "format_style": "number",
                                },
                                {
                                    "var": "organic_pct",
                                    "formula": "safe_div(organic_delta, rev_prev)",
                                    "description": "Tốc độ tăng trưởng nội tại",
                                    "format_style": "signed_percent",
                                },
                            ],
                        },
                    ),
                ),
            ),
            ("Mảng lõi suy giảm -8 tỷ (-6,67%) [CALC-1][CALC-2].", ()),
        ]
    )
    ctx = _make_ctx(with_archive=True)
    res = await run_unified_adaptive_turn(
        query="Tăng trưởng +25% năm 2026 có phải nội tại mở rộng mạnh không?",
        model=model,
        ctx=ctx,
        route_decision={"task_action": "deep_analysis"},
        explicit_tickers=["RTL_B"],
        enable_semantic_audit=False,
    )
    assert res.outcome.tool_calls_count == 2
    assert len(ctx.evidence.calculator_traces) == 2
    assert ctx.evidence.calculator_traces[0]["formatted"] == "-8.00"
    assert ctx.evidence.calculator_traces[1]["formatted"] == "-6.67%"
    # Verify LiveWorkingState was injected into Round 2 context
    assert len(model.requests) == 2
    last_tool_msg = str(model.requests[1].messages[-1].content)
    assert "<WORKING_STATE>" in last_tool_msg
    assert "R1:load_analysis_method" in last_tool_msg
    assert "R1:run_grounded_calc" in last_tool_msg


@pytest.mark.asyncio
async def test_b2_uncertainty_dig_gate_fires_once_when_draft_hedges_without_searching() -> None:
    model = _ScriptedModel(
        turns=[
            ("Không thể kết luận chắc chắn nhóm cửa hàng cũ tăng hay giảm vì cần con số chính xác.", ()),
            (
                "Đã kiểm tra thêm và xác định nhóm cửa hàng cũ giảm 4 tỷ đồng.",
                (),
            ),
        ]
    )
    ctx = _make_ctx(with_archive=True)
    res = await run_unified_adaptive_turn(
        query="Nhóm cửa hàng cũ tăng, đi ngang hay giảm?",
        model=model,
        ctx=ctx,
        route_decision={"task_action": "fact_lookup"},
        explicit_tickers=["RTL_B"],
        enable_semantic_audit=False,
    )
    assert res.dig_gate_triggered is True
    assert any("UNCERTAINTY_DIG_GATE_FIRED" in ev for ev in res.circuit_breaker_events)
    assert len(model.requests) == 2
    assert "[HARNESS_CHECK]" in str(model.requests[1].messages[-1].content)
