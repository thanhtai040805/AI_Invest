"""P6 Cost-Floor Tests: Hard Cap `<= 4` LLM Calls/Turn (`K7`), Per-Round `cached_tokens` Logging (`K6`), & Timeout-Only Rescue."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import date

import pytest

from sag_agent.types import CancellationToken, ModelChunk, ModelRequest, ToolCall, Usage
from sag_api.core.principal_assertion import VerifiedPrincipal
from sag_api.research.session_memory import FinancialZeroMemLedger
from sag_api.research.tools.context import ResearchEvidenceLedger, ResearchToolContext
from sag_api.research.unified_brain import MAX_LLM_CALLS_PER_TURN, run_unified_adaptive_turn


def _principal() -> VerifiedPrincipal:
    return VerifiedPrincipal(
        subject="p6-tester",
        tenant_id="aiinvest-default",
        organization_id="aiinvest-default",
        allowed_project_ids=frozenset({"*"}),
        issuer="test-issuer",
        key_id="kid-p6",
        token_id="tok-p6",
        issued_at=1_700_000_000,
        expires_at=1_900_000_000,
        allowed_partition_ids=frozenset({"*"}),
        conversation_scope="private",
    )


@asynccontextmanager
async def _null_session():
    yield None


class _GreedyToolLoopModel:
    """Always requests a tool call whenever tools are offered, to prove the hard cap K7 <= 4."""

    configured = True

    def __init__(self) -> None:
        self.requests: list[ModelRequest] = []

    async def stream_turn(self, request: ModelRequest, cancellation: CancellationToken) -> AsyncIterator[ModelChunk]:
        cancellation.raise_if_cancelled()
        self.requests.append(request)
        rnd = len(self.requests)
        cached = 0 if rnd == 1 else int(1200 * 0.78)
        last_msg = str(request.messages[-1].content or "")
        is_final_only = "FINAL_SYNTHESIS_ONLY" in last_msg
        if request.tools and not is_final_only:
            yield ModelChunk(
                tool_calls=(
                    ToolCall(
                        id=f"tc-loop-{rnd}",
                        name="run_calc",
                        arguments={
                            "ticker": "AAA",
                            "inputs": {"a": float(rnd * 10), "b": 100.0},
                            "steps": [
                                {
                                    "var": f"ratio_{rnd}",
                                    "formula": "safe_div(a, b)",
                                    "description": f"Bước {rnd}",
                                    "format_style": "percent",
                                }
                            ],
                        },
                    ),
                ),
                finish_reason="tool_calls",
                usage=Usage(requests=1, input_tokens=1200, cached_tokens=cached, output_tokens=60),
            )
            return

        yield ModelChunk(
            text_delta="Tổng hợp kết quả cuối cùng sau vòng công cụ [CALC-1].",
            finish_reason="stop",
            usage=Usage(requests=1, input_tokens=1400, cached_tokens=1100, output_tokens=90),
        )


@pytest.mark.asyncio
async def test_p6_hard_cap_4_llm_calls_and_per_round_cache_metrics(caplog: pytest.LogCaptureFixture) -> None:
    assert MAX_LLM_CALLS_PER_TURN == 4
    ctx = ResearchToolContext(
        as_of_date=date(2026, 11, 20),
        principal=_principal(),
        chat_mode="GENERAL",
        session_factory=_null_session,  # type: ignore[arg-type]
        session_ledger=FinancialZeroMemLedger(request_as_of_date=date(2026, 11, 20)),
        evidence=ResearchEvidenceLedger(),
        available_tickers=frozenset({"AAA"}),
    )
    model = _GreedyToolLoopModel()

    with caplog.at_level(logging.INFO, logger="sag_api.token_usage"):
        res = await run_unified_adaptive_turn(
            query="Phân tích toàn diện triển vọng AAA trong 3 năm tới",
            model=model,
            ctx=ctx,
            route_decision={"task_action": "deep_analysis", "reasoning_budget_tier": "deep_4_6_steps", "confidence": 0.95},
            explicit_tickers=["AAA"],
        )

    # K7 hard cap: even on deep_4_6_steps with a greedy tool-calling model, total LLM calls <= 4!
    assert res.outcome.agent_turns == 4
    assert len(model.requests) == 4
    assert len(model.requests[3].tools) == 8, "4th call MUST keep 8 tools invariant for KV prompt cache hit"
    assert model.requests[3].metadata.get("enable_thinking") is False, "4th call disables thinking to prevent empty answer starvation"
    assert "FINAL_SYNTHESIS_ONLY" in str(model.requests[3].messages[-1].content)

    # K6 prefix cache preservation: messages[0] identical across all 4 rounds
    sys_prompts = {r.messages[0].content for r in model.requests}
    assert len(sys_prompts) == 1

    # Per-round cached_tokens metrics captured & logged
    metrics = res.outcome.round_cache_metrics
    assert len(metrics) == 4
    assert metrics[0]["round"] == 1 and metrics[0]["cached_tokens"] == 0
    assert metrics[1]["cached_tokens"] == 936 and metrics[1]["cache_hit_ratio"] == pytest.approx(0.78)
    assert metrics[3]["tools_offered"] == 8
    assert any("sag.round_cache" in rec.message and "round=2" in rec.message for rec in caplog.records)


class _EmptyNonTimeoutModel:
    configured = True

    def __init__(self) -> None:
        self.calls = 0

    async def stream_turn(self, request: ModelRequest, cancellation: CancellationToken) -> AsyncIterator[ModelChunk]:
        cancellation.raise_if_cancelled()
        self.calls += 1
        yield ModelChunk(text_delta="", finish_reason="stop", usage=Usage(requests=1, input_tokens=200, output_tokens=0))


@pytest.mark.asyncio
async def test_p6_rescue_synthesis_does_not_fire_without_timeout() -> None:
    ctx = ResearchToolContext(
        as_of_date=date(2026, 11, 20),
        principal=_principal(),
        chat_mode="GENERAL",
        session_factory=_null_session,  # type: ignore[arg-type]
        session_ledger=FinancialZeroMemLedger(request_as_of_date=date(2026, 11, 20)),
        evidence=ResearchEvidenceLedger(),
        available_tickers=frozenset({"AAA"}),
    )
    model = _EmptyNonTimeoutModel()
    res = await run_unified_adaptive_turn(
        query="Tóm tắt AAA",
        model=model,
        ctx=ctx,
        route_decision={"task_action": "fact_lookup", "reasoning_budget_tier": "zero_tool"},
        explicit_tickers=["AAA"],
    )
    assert model.calls == 1
    assert res.outcome.agent_turns == 1
