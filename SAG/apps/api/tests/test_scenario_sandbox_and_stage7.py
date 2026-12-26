"""P3 Tests: Scenario Sandbox (`[SCEN-n]`), Precomputed Quarterly Derived Series & Stage-7 Provenance Verification.

Covers:
- L1: `StoryProofCodeMode` & `run_grounded_calc` `mode='scenario'` declared assumptions vs. blocked undeclared constants.
- L2: 0-LLM precomputed 5-8 quarter derived margins/YoY (corporate) & NIM/CIR/credit cost (bank) in `_hydrate_core_financial_desk`.
- L3 Positive (K9 = 0): 5-quarter GPM table (`[CALC-n]`) + interest-rate sensitivity (`[SCEN-1]`) -> 0 false flags.
- L3 Adversarial (K10 = 100%): fabricated numbers next to `[CALC-1]` / `[SCEN-1]`, nonexistent `[SCEN-99]` / `[CALC-99]`,
  unframed scenario claim, scenario-to-fact laundering, and full `ResearchChatOrchestrator` E2E metadata + pruning.
"""

from __future__ import annotations

import json
import re
from contextlib import asynccontextmanager
from datetime import date
from pathlib import Path
from typing import Any

import pytest

from sag_agent.tools import ToolContext
from sag_agent.types import (
    CancellationToken,
    ModelChunk,
    ModelRequest,
    ToolCall,
    ToolProgress,
    Usage,
)
from sag_api.core.principal_assertion import VerifiedPrincipal
from sag_api.research.chat_orchestrator import ResearchChatOrchestrator
from sag_api.research.facts import build_fact_set, resolve_template
from sag_api.research.quote_verifier import (
    verify_citations,
    verify_numeric_claims_against_evidence,
)
from sag_api.research.sag_codemode import StoryProofCodeMode
from sag_api.research.session_memory import FinancialZeroMemLedger
from sag_api.research.tools.context import ResearchEvidenceLedger, ResearchToolContext
from sag_api.research.tools.research_tools import run_grounded_calc_tool
from sag_api.research.unified_brain import _hydrate_quarterly_derived_series
from sag_api.schemas.research_chat import ResearchChatStreamRequest

FIXTURE_PATH = Path(__file__).parent / "fixtures" / "core_financial_statements_sample.json"


def _make_principal() -> VerifiedPrincipal:
    return VerifiedPrincipal(
        subject="p3-tester",
        tenant_id="aiinvest-default",
        organization_id="aiinvest-default",
        allowed_project_ids=frozenset({"*"}),
        issuer="test-issuer",
        key_id="kid-p3",
        token_id="tok-p3",
        issued_at=1_700_000_000,
        expires_at=1_900_000_000,
        allowed_partition_ids=frozenset({"*"}),
        conversation_scope="private",
    )


@asynccontextmanager
async def _null_session_factory():
    yield None


def _make_tool_context(
    *,
    as_of: date = date(2026, 11, 20),
    core_reader: Any = None,
) -> tuple[ResearchToolContext, ToolContext]:
    evidence = ResearchEvidenceLedger()
    rctx = ResearchToolContext(
        as_of_date=as_of,
        principal=_make_principal(),
        chat_mode="GENERAL",
        session_factory=_null_session_factory,
        session_ledger=FinancialZeroMemLedger(request_as_of_date=as_of),
        evidence=evidence,
        available_tickers=frozenset({"AAA", "BBB", "PNJ", "ACB"}),
        core_reader=core_reader,
    )

    async def _noop_prog(_p: ToolProgress) -> None:
        return None

    tctx = ToolContext(
        run_id="p3-test",
        tool_call_id="p3-call",
        data=rctx,
        cancellation=CancellationToken(),
        _on_progress=_noop_prog,
    )
    return rctx, tctx


# ── L1: Scenario Sandbox Rules ──────────────────────────────────────────────


def test_l1_scenario_sandbox_accepts_declared_assumptions_and_blocks_undeclared() -> None:
    cm = StoryProofCodeMode(
        ticker="AAA",
        variables={"total_debt_vnd": 5_000e9, "interest_expense_vnd": 350e9},
        enforce_grounded_constants=True,
    )

    # 1) Missing assumptions -> refused fail-closed
    missing_res = cm.execute_script(
        steps=[
            {
                "var": "extra_interest",
                "formula": "total_debt_vnd * 0.01",
                "description": "Tăng chi phí lãi vay khi lãi suất tăng 1%",
                "format_style": "number",
            }
        ],
        mode="scenario",
        assumptions=[],
    )
    assert missing_res.scenario_traces == []
    assert any("ERROR_MISSING_SCENARIO_ASSUMPTIONS" in e for e in missing_res.errors)

    # 2) Valid declared assumption -> succeeds with [SCEN-1]; undeclared constant in step 2 -> STILL blocked!
    ok_res = cm.execute_script(
        steps=[
            {
                "var": "extra_interest_vnd",
                "formula": "total_debt_vnd * rate_shock",
                "description": "Chi phí lãi vay tăng thêm khi lãi suất +1%",
                "format_style": "number",
            },
            {
                "var": "rogue_step",
                "formula": "total_debt_vnd * 0.075",
                "description": "Hằng số bịa 7.5% không khai báo",
                "format_style": "number",
            },
        ],
        mode="scenario",
        assumptions=[
            {
                "name": "rate_shock",
                "value": 0.01,
                "rationale": "Giả định lãi suất vay bình quân tăng thêm +1% (100 bps)",
            }
        ],
    )
    assert len(ok_res.scenario_traces) == 1
    assert ok_res.calc_traces == []
    tr = ok_res.scenario_traces[0]
    assert tr["scen_id"] == "SCEN-1"
    assert tr["result"] == pytest.approx(50e9)
    assert tr["assumptions"][0]["name"] == "rate_shock"
    assert tr["assumptions"][0]["value"] == pytest.approx(0.01)
    assert any("REJECTED_UNGROUNDED_CONSTANT" in e for e in ok_res.errors)

    # 3) Epistemic boundary: fact mode MUST NOT inherit scenario assumption variables!
    fact_res = cm.execute_script(
        steps=[
            {
                "var": "leaked",
                "formula": "total_debt_vnd * rate_shock",
                "description": "Thử đọc biến giả định trong chế độ fact",
                "format_style": "number",
            }
        ],
        mode="fact",
    )
    assert fact_res.calc_traces == []
    assert any("rate_shock" in e for e in fact_res.errors)


@pytest.mark.asyncio
async def test_l1_run_grounded_calc_tool_scenario_registers_evidence_ledger() -> None:
    rctx, tctx = _make_tool_context()
    out = await run_grounded_calc_tool.execute(
        {
            "ticker": "AAA",
            "mode": "scenario",
            "inputs": {"total_debt_vnd": 5_000e9},
            "assumptions": [
                {
                    "name": "rate_shock",
                    "value": 0.01,
                    "rationale": "Giả định lãi suất tăng thêm 1% (100 bps)",
                }
            ],
            "steps": [
                {
                    "var": "interest_delta_vnd",
                    "formula": "total_debt_vnd * rate_shock",
                    "description": "Tác động lãi suất +1% lên chi phí lãi vay",
                    "format_style": "number",
                }
            ],
        },
        tctx,
    )
    assert "[SCEN-1]" in out.content
    assert "rate_shock=0.01" in out.content
    assert len(rctx.evidence.scenario_traces) == 1
    assert len(rctx.evidence.calculator_traces) == 0
    assert rctx.evidence.has_any_evidence() is True
    assert rctx.evidence.scenario_traces[0]["scen_id"] == "SCEN-1"


# ── L2: Precomputed Quarterly Derived Series (Corporate & Bank) ─────────────


@pytest.mark.asyncio
async def test_l2_precomputed_quarterly_derived_series_corporate_and_bank() -> None:
    sample = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))
    as_of = date(2026, 11, 26)
    templates = {sym: resolve_template(ind) for sym, ind in sample["industries"].items()}
    fs = build_fact_set(
        sample["rows"],
        templates_by_ticker=templates,
        as_of_date=as_of,
    )
    rctx, _ = _make_tool_context(as_of=as_of)

    corp_blocks = await _hydrate_quarterly_derived_series(rctx, fs, ["PNJ"])
    assert len(corp_blocks) == 1
    assert "Biên lợi nhuận gộp (GPM)" in corp_blocks[0]
    corp_trace = rctx.evidence.calculator_traces[0]
    assert corp_trace["formula"] == "quarterly_derived_series"
    assert corp_trace["ticker"] == "PNJ"
    gpm_keys = sorted(k for k in corp_trace["inputs"] if k.startswith("gpm@Q"))
    assert len(gpm_keys) >= 5, f"Expected >=5 quarterly GPM points, got {gpm_keys}"

    bank_blocks = await _hydrate_quarterly_derived_series(rctx, fs, ["ACB"])
    assert len(bank_blocks) == 1
    assert "NIM proxy" in bank_blocks[0]
    assert "CIR" in bank_blocks[0]
    bank_trace = rctx.evidence.calculator_traces[1]
    assert bank_trace["formula"] == "quarterly_bank_derived_series"
    assert bank_trace["ticker"] == "ACB"
    assert any(k.startswith("nim_proxy@Q") for k in bank_trace["inputs"])
    assert any(k.startswith("cir@Q") for k in bank_trace["inputs"])


# ── L3 Positive (K9 = 0): 5-Quarter GPM Table + Sensitivity [SCEN-1] ────────


@pytest.mark.asyncio
async def test_l3_positive_derived_5q_gpm_and_scenario_zero_false_positives() -> None:
    sample = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))
    as_of = date(2026, 11, 26)
    templates = {sym: resolve_template(ind) for sym, ind in sample["industries"].items()}
    fs = build_fact_set(sample["rows"], templates_by_ticker=templates, as_of_date=as_of)
    rctx, tctx = _make_tool_context(as_of=as_of)

    await _hydrate_quarterly_derived_series(rctx, fs, ["PNJ"])
    gpm_trace = rctx.evidence.calculator_traces[0]
    calc_id = gpm_trace["calc_id"]

    # Pick 5 actual computed quarterly GPM values from the precomputed trace
    gpm_entries = sorted(
        ((k.split("@", 1)[1], float(v["value"]) * 100.0) for k, v in gpm_trace["inputs"].items() if k.startswith("gpm@")),
    )[-5:]
    assert len(gpm_entries) == 5

    # Run a scenario sensitivity calculation: +1% interest rate on 3,000 bn debt -> +30 bn interest expense
    await run_grounded_calc_tool.execute(
        {
            "ticker": "PNJ",
            "mode": "scenario",
            "inputs": {"total_debt_vnd": 3_000e9},
            "assumptions": [
                {
                    "name": "rate_shock",
                    "value": 0.01,
                    "rationale": "Giả định lãi suất tăng thêm 1% (100 bps)",
                }
            ],
            "steps": [
                {
                    "var": "interest_impact_vnd",
                    "formula": "total_debt_vnd * rate_shock",
                    "description": "Chi phí lãi vay tăng thêm khi lãi suất +1%",
                    "format_style": "number",
                }
            ],
        },
        tctx,
    )

    table_rows = "\n".join(
        f"| {period} | {pct:.2f}% | [{calc_id}] |" for period, pct in gpm_entries
    )
    answer = (
        f"Diễn biến biên lợi nhuận gộp 5 quý gần nhất của PNJ [{calc_id}]:\n"
        "| Quý | Biên gộp (GPM) | Nguồn |\n"
        "| --- | --- | --- |\n"
        f"{table_rows}\n\n"
        "Đánh giá độ nhạy lãi suất: giả định lãi suất tăng +1% trên dư nợ 3.000 tỷ đồng, "
        "chi phí lãi vay tăng thêm 30 tỷ đồng [SCEN-1]."
    )

    v_res = verify_citations(
        [],
        {},
        as_of,
        answer_text=answer,
        valid_citation_ids=set(),
        valid_calc_ids={calc_id},
        valid_scenario_ids={"SCEN-1"},
    )
    assert v_res.blindspots == []
    assert "UNVERIFIED_CLAIM" not in v_res.sanitized_answer

    n_res = verify_numeric_claims_against_evidence(
        v_res.sanitized_answer,
        sections_by_cid={},
        calculator_traces=rctx.evidence.calculator_traces,
        scenario_traces=rctx.evidence.scenario_traces,
    )
    assert n_res.unsupported_claims == [], f"Expected K9=0 false positives, got {n_res.unsupported_claims}"
    assert n_res.uncited_claims == [], f"Expected 0 uncited claims, got {n_res.uncited_claims}"
    assert n_res.blindspots == []


# ── L3 Adversarial (K10 = 100%): Fabricated Numbers & Hallucinated Badges ───


def test_l3_adversarial_catches_fabricated_calc_scen_and_nonexistent_badges() -> None:
    calc_traces = [
        {
            "calc_id": "CALC-1",
            "ticker": "AAA",
            "formula": "gross_profit / revenue_net",
            "description": "Biên gộp AAA",
            "inputs": {"gross_profit": {"value": 200e9, "unit": "VND"}, "revenue_net": {"value": 1000e9, "unit": "VND"}},
            "result": 0.20,
            "formatted": "20.00%",
            "format_style": "percent",
        }
    ]
    scen_traces = [
        {
            "scen_id": "SCEN-1",
            "ticker": "AAA",
            "formula": "total_debt_vnd * rate_shock",
            "description": "Độ nhạy lãi suất AAA",
            "inputs": {"total_debt_vnd": {"value": 3000e9, "unit": "VND"}},
            "assumptions": [
                {"name": "rate_shock", "value": 0.01, "rationale": "Giả định lãi suất +1%"}
            ],
            "result": 30e9,
            "formatted": "30,000,000,000",
            "format_style": "number",
        }
    ]

    # Case 1: Fabricated number right next to valid [CALC-1]
    adv_calc = verify_numeric_claims_against_evidence(
        "Biên lợi nhuận gộp của AAA đạt 48,5% [CALC-1].",
        sections_by_cid={},
        calculator_traces=calc_traces,
        scenario_traces=scen_traces,
    )
    assert adv_calc.unsupported_claims, "Fabricated percentage next to [CALC-1] must be caught"

    # Case 2: Fabricated number right next to valid [SCEN-1] (even with conditional cue!)
    adv_scen = verify_numeric_claims_against_evidence(
        "Giả định lãi suất tăng +1%, chi phí lãi vay tăng thêm 450 tỷ đồng [SCEN-1].",
        sections_by_cid={},
        calculator_traces=calc_traces,
        scenario_traces=scen_traces,
    )
    assert adv_scen.unsupported_claims, "Fabricated scenario output next to [SCEN-1] must be caught"

    # Case 3: Nonexistent [SCEN-99] caught by BOTH verify_citations and verify_numeric_claims
    txt_scen99 = "Giả định lãi suất tăng +1%, chi phí lãi vay tăng thêm 30 tỷ đồng [SCEN-99]."
    v_99 = verify_citations(
        [],
        {},
        date(2026, 11, 20),
        answer_text=txt_scen99,
        valid_citation_ids=set(),
        valid_calc_ids={"CALC-1"},
        valid_scenario_ids={"SCEN-1"},
    )
    assert any(b["code"] == "HALLUCINATED_SCENARIO_ID" for b in v_99.blindspots)
    assert "[SCEN-99 UNVERIFIED_CLAIM]" in v_99.sanitized_answer
    n_99 = verify_numeric_claims_against_evidence(
        v_99.sanitized_answer,
        sections_by_cid={},
        calculator_traces=calc_traces,
        scenario_traces=scen_traces,
    )
    assert n_99.unsupported_claims, "Numbers attached to nonexistent [SCEN-99] must fail closed"

    # Case 4: Scenario claim without conditional/assumption phrasing -> caught!
    adv_unframed = verify_numeric_claims_against_evidence(
        "Chi phí lãi vay thực tế tăng thêm 30 tỷ đồng [SCEN-1].",
        sections_by_cid={},
        calculator_traces=calc_traces,
        scenario_traces=scen_traces,
    )
    assert adv_unframed.unsupported_claims, "Unframed declarative [SCEN-1] claim must be caught"
    assert any(b["code"] == "SCENARIO_WITHOUT_CONDITIONAL_FRAMING" for b in adv_unframed.blindspots)

    # Case 5: Scenario-to-fact laundering (using [CALC-1] to cite SCEN-1's 30 tỷ output) -> caught!
    adv_launder = verify_numeric_claims_against_evidence(
        "Chi phí lãi vay thực tế của AAA đạt 30 tỷ đồng [CALC-1].",
        sections_by_cid={},
        calculator_traces=calc_traces,
        scenario_traces=scen_traces,
    )
    assert adv_launder.unsupported_claims, "Scenario value must NEVER validate a [CALC-1] factual clause"

    # Case 6: Nonexistent [CALC-99] -> caught!
    v_c99 = verify_citations(
        [],
        {},
        date(2026, 11, 20),
        answer_text="Biên gộp đạt 20,0% [CALC-99].",
        valid_citation_ids=set(),
        valid_calc_ids={"CALC-1"},
        valid_scenario_ids={"SCEN-1"},
    )
    assert any(b["code"] == "HALLUCINATED_CALC_ID" for b in v_c99.blindspots)
    n_c99 = verify_numeric_claims_against_evidence(
        v_c99.sanitized_answer,
        sections_by_cid={},
        calculator_traces=calc_traces,
        scenario_traces=scen_traces,
    )
    assert n_c99.unsupported_claims


# ── L3 E2E Orchestrator Seam: Scenario Metadata & Adversarial Pruning ───────


class _ScenarioFakeProvider:
    configured = True

    def __init__(self, *, adversarial_scen99: bool = False) -> None:
        self._round = 0
        self._adversarial = adversarial_scen99

    async def stream_turn(self, request: ModelRequest, cancellation: CancellationToken):
        self._round += 1
        if self._round == 1:
            yield ModelChunk(
                tool_calls=(
                    ToolCall(
                        id="call_scen_1",
                        name="run_grounded_calc",
                        arguments={
                            "ticker": "AAA",
                            "mode": "scenario",
                            "inputs": {"total_debt_vnd": 4_000e9},
                            "assumptions": [
                                {
                                    "name": "rate_shock",
                                    "value": 0.01,
                                    "rationale": "Giả định lãi suất tăng thêm 1% (100 bps)",
                                }
                            ],
                            "steps": [
                                {
                                    "var": "extra_interest_vnd",
                                    "formula": "total_debt_vnd * rate_shock",
                                    "description": "Chi phí lãi vay tăng thêm khi lãi suất +1%",
                                    "format_style": "number",
                                }
                            ],
                        },
                    ),
                ),
                usage=Usage(requests=1, input_tokens=400, output_tokens=80),
            )
            return

        if self._adversarial:
            text = (
                "Phân tích độ nhạy lãi suất cho AAA.\n"
                "Giả định lãi suất tăng +1%, chi phí lãi vay tăng thêm 40 tỷ đồng [SCEN-1].\n"
                "Kịch bản phụ dự báo lợi nhuận giảm 999 tỷ đồng [SCEN-99]."
            )
        else:
            text = (
                "Phân tích độ nhạy lãi suất cho AAA:\n"
                "Giả định lãi suất vay bình quân tăng thêm +1% trên dư nợ 4.000 tỷ đồng, "
                "chi phí lãi vay tăng thêm 40 tỷ đồng [SCEN-1]."
            )
        yield ModelChunk(
            text_delta=text,
            usage=Usage(requests=1, input_tokens=500, output_tokens=90),
        )


@pytest.mark.asyncio
async def test_l3_orchestrator_emits_scenario_traces_and_catches_scen99(monkeypatch: pytest.MonkeyPatch) -> None:
    async def _fake_route(query: str, *, chat_mode: str = "GENERAL", session_state: Any = None) -> dict[str, Any]:
        return {
            "query": query,
            "domain_class": "stock_research_data",
            "task_action": "deep_analysis",
            "evidence_source_hint": "filings_and_metrics",
            "reasoning_budget_tier": "light_1_2_steps",
            "temporal_scope": "current",
            "ambiguity_and_guard": "clear",
            "output_style": "structured_memo",
            "memory_recall_need": "none",
            "max_agent_turns": 2,
            "is_short_circuit": False,
            "eval_eligible": True,
            "attach_investment_disclaimer": False,
            "need_retrieval": True,
            "confidence": 0.95,
            "fallback_used": False,
            "reason_codes": [],
        }

    monkeypatch.setattr("sag_api.services.decision_router.aroute_research_query", _fake_route)

    # 1) Positive E2E
    orch_ok = ResearchChatOrchestrator(
        session=None,
        llm=_ScenarioFakeProvider(adversarial_scen99=False),  # type: ignore[arg-type]
        engine_manager=None,
    )
    req = ResearchChatStreamRequest(
        query="Nếu lãi suất tăng 1% thì chi phí lãi vay của AAA thay đổi thế nào?",
        ticker="AAA",
        as_of_date=date(2026, 11, 20),
        memory_mode="incognito",
    )
    done_ok: dict[str, Any] = {}
    async for ev, payload in orch_ok.stream_chat(req, principal=_make_principal()):
        if ev == "done":
            done_ok = payload
    meta_ok = done_ok["metadata"]
    assert len(meta_ok["scenario_traces"]) == 1
    assert meta_ok["scenario_traces"][0]["scen_id"] == "SCEN-1"
    assert meta_ok["scenario_traces"][0]["assumptions"][0]["name"] == "rate_shock"
    assert meta_ok["telemetry"]["unsupported_numeric_claims_count"] == 0
    assert not done_ok["answer"].lstrip().startswith("> ⚠️")

    # 2) Adversarial E2E: [SCEN-99] caught, warning banner prepended, offending line pruned at 0 extra LLM calls
    provider_adv = _ScenarioFakeProvider(adversarial_scen99=True)
    orch_adv = ResearchChatOrchestrator(
        session=None,
        llm=provider_adv,  # type: ignore[arg-type]
        engine_manager=None,
    )
    done_adv: dict[str, Any] = {}
    async for ev, payload in orch_adv.stream_chat(req, principal=_make_principal()):
        if ev == "done":
            done_adv = payload
    meta_adv = done_adv["metadata"]
    assert provider_adv._round == 2, "Stage-7 pruning must NOT make a 3rd LLM call"
    assert any(b["code"] == "HALLUCINATED_SCENARIO_ID" for b in meta_adv["declared_blindspots"])
    assert done_adv["answer"].lstrip().startswith("> ⚠️")
    assert "999 tỷ" not in done_adv["answer"], "Pruner must strip the unverified [SCEN-99] line"
    assert re.search(r"40\s*tỷ", done_adv["answer"]), "Verified [SCEN-1] line must be preserved"
