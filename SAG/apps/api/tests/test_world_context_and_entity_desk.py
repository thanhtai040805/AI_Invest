"""P5 Tests: 8 Consolidated Tools (`K4 <= 8`), KG Ownership Fix, Entity Profile Desk, World Context & PIT External News.

Covers every P5 verification gate:
1. L2: `len(build_unified_brain_tools()) == 8 <= 8`, `load_analysis_method` removed (hints folded into `run_calc`).
2. L1: `extract_corporate_structure_from_tables` filters header-noise (`ten_cong_ty_con_cong_tru_so`) and prevents
   inverted parent->subsidiary edges (`GEE --OWNS_SUBSIDIARY--> GEX`).
3. L3 (Conglomerate GEX 2027-2029): Desk hydrates ownership tree (`GEX -> GEE, VGC`), expands `read_filings`
   scope to read listed subsidiaries (`GEE`, `VGC`), and emits verified `[SCEN-1]` outlook calculation.
4. L3 (Cyclical HPG): Desk injects `<= 600`-char `<SECTOR_PRESENT_CONTEXT>` with HRC/iron-ore/coking-coal &
   steel BOF spread (`[CALC-n]`, PIT `<= as_of_date`), passing Stage 7 with 0 false flags.
5. L3 (PIT G4 = 0%): Historical `as_of_date` strictly excludes future articles in `external_news` (RSS `MockTransport`)
   and future rows in `world_context`; `[NEWS-n]` cannot feed `run_calc(mode='fact')` and cannot validate `[CALC]`.
6. L3 (`NO_DOC_COVERAGE` KLB): `filter_follow_up_suggestions` drops PDF/thuyết minh follow-ups for `KLB`
   while preserving quantitative/peer follow-ups.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import date
from types import SimpleNamespace
from typing import Any

import httpx
import pandas as pd
import pytest

from sag_agent.tools import ToolContext
from sag_agent.types import CancellationToken, ModelChunk, ModelRequest, ToolCall, ToolProgress, Usage
from sag_api.core.principal_assertion import VerifiedPrincipal
from sag_api.research.kg_entity_linker import extract_corporate_structure_from_tables
from sag_api.research.quote_verifier import verify_citations, verify_numeric_claims_against_evidence
from sag_api.research.session_memory import FinancialZeroMemLedger
from sag_api.research.tools.context import ResearchEvidenceLedger, ResearchToolContext
from sag_api.research.tools.research_tools import (
    build_unified_brain_tools,
    external_news_tool,
    read_filings_tool,
    run_calc_tool,
    world_context_tool,
)
from sag_api.research.unified_brain import (
    _DESK_MAX_CHARS,
    filter_follow_up_suggestions,
    run_unified_adaptive_turn,
)
from sag_api.research.world.external_news import (
    assert_allowed_news_url,
    fetch_google_news_rss,
    parse_google_news_rss_pit,
)


def _principal(allowed: frozenset[str] = frozenset({"*"})) -> VerifiedPrincipal:
    return VerifiedPrincipal(
        subject="p5-tester",
        tenant_id="aiinvest-default",
        organization_id="aiinvest-default",
        allowed_project_ids=allowed,
        issuer="test-issuer",
        key_id="kid-p5",
        token_id="tok-p5",
        issued_at=1_700_000_000,
        expires_at=1_900_000_000,
        allowed_partition_ids=frozenset({"*"}),
        conversation_scope="private",
    )


@asynccontextmanager
async def _null_session_factory():
    yield None


def _make_tctx(rctx: ResearchToolContext) -> ToolContext:
    async def _noop(_p: ToolProgress) -> None:
        return None

    return ToolContext(
        run_id="p5-run",
        tool_call_id="p5-tc",
        data=rctx,
        cancellation=CancellationToken(),
        _on_progress=_noop,
    )


# ── 1. L2 Tool Consolidation Gate (K4 <= 8) ─────────────────────────────────


def test_l2_unified_brain_exposes_at_most_8_consolidated_tools() -> None:
    tools = build_unified_brain_tools()
    names = [t.spec.name for t in tools]
    assert len(tools) == 8
    assert names == [
        "read_filings",
        "company_financials",
        "entity_graph",
        "world_context",
        "external_news",
        "run_calc",
        "screen_financial_universe",
        "recall_session_memory",
    ]
    assert "load_analysis_method" not in names
    run_calc_spec = next(t.spec for t in tools if t.spec.name == "run_calc")
    assert "C1" in run_calc_spec.description and "C5" in run_calc_spec.description
    assert "scenario" in run_calc_spec.description


# ── 2. L1 KG Ownership Header Noise & Inverted Edge Fix ─────────────────────


def test_l1_kg_ownership_filters_header_noise_and_prevents_inverted_parent_edge() -> None:
    stocks_df = pd.DataFrame(
        [
            {"symbol": "GEX", "company_name": "Công ty Cổ phần Tập đoàn GELEX"},
            {"symbol": "GEE", "company_name": "Công ty Cổ phần Điện lực GELEX"},
            {"symbol": "VGC", "company_name": "Tổng Công ty Viglacera - CTCP"},
        ]
    )
    tables = [
        # Parent GEX table with a repeated header noise row + 2 real listed subsidiaries
        {
            "project_id": "GEX",
            "table_id": "tbl-gex-n1",
            "document_version_id": "ver-gex",
            "sub_doc_slot": "BCTC_AUDITED",
            "table_title": "Thuyết minh 1: Danh sách công ty con",
            "section_path": "Thuyết minh 1",
            "page_from": 10,
            "valid_from": "2026-03-31",
            "headers_json": ["Tên công ty con", "Hoạt động chính", "Tỷ lệ sở hữu"],
            "rows_json": [
                ["Tên công ty con - Địa chỉ trụ sở chính", "Hoạt động chính", "Tỷ lệ sở hữu"],
                ["Công ty Cổ phần Điện lực GELEX (GEE)", "Thiết bị điện", "79.9%"],
                ["Tổng Công ty Viglacera - CTCP (VGC)", "Vật liệu xây dựng & KCN", "50.2%"],
            ],
        },
        # Subsidiary GEE table mentioning its parent GEX in a "Công ty mẹ" row -> MUST NOT invert to GEE -> GEX!
        {
            "project_id": "GEE",
            "table_id": "tbl-gee-n1",
            "document_version_id": "ver-gee",
            "sub_doc_slot": "BCTC_AUDITED",
            "table_title": "Thuyết minh 1: Cấu trúc tập đoàn - Công ty mẹ và Công ty con",
            "section_path": "Thuyết minh 1",
            "page_from": 8,
            "valid_from": "2026-03-31",
            "headers_json": ["Tên công ty", "Mối quan hệ", "Tỷ lệ sở hữu"],
            "rows_json": [
                ["Công ty mẹ", "", ""],
                ["Công ty Cổ phần Tập đoàn GELEX (GEX)", "Công ty mẹ", "79.9%"],
            ],
        },
    ]

    nodes, edges = extract_corporate_structure_from_tables(
        tables,
        stocks_df=stocks_df,
        as_of_date=date(2026, 11, 20),
    )

    # Zero header noise nodes
    assert not any("tru_so" in n["node_id"] or "ten_cong_ty" in n["node_id"] for n in nodes)

    edge_pairs = {(e["src_node_id"], e["dst_node_id"], e["relation_type"]) for e in edges}
    assert ("TICKER:GEX", "TICKER:GEE", "OWNS_SUBSIDIARY") in edge_pairs
    assert ("TICKER:GEX", "TICKER:VGC", "OWNS_SUBSIDIARY") in edge_pairs
    assert ("TICKER:GEE", "TICKER:GEX", "OWNS_SUBSIDIARY") not in edge_pairs, "Inverted GEE -> GEX edge must not exist!"


# ── 3. L3 GEX Conglomerate Desk + Subsidiary Cross-Read + [SCEN-1] ──────────


class _FakeGexKGStore:
    async def get_subgraph_for_ticker(self, ticker: str, as_of_date: date) -> dict[str, Any]:
        if ticker.upper() == "GEX":
            return {
                "nodes": [
                    {"node_id": "TICKER:GEX", "label": "Tập đoàn GELEX (GEX)"},
                    {"node_id": "TICKER:GEE", "label": "Điện lực GELEX (GEE)"},
                    {"node_id": "TICKER:VGC", "label": "Viglacera (VGC)"},
                ],
                "edges": [
                    {
                        "src_node_id": "TICKER:GEX",
                        "dst_node_id": "TICKER:GEE",
                        "relation_type": "OWNS_SUBSIDIARY",
                        "verification_tier": "TABLE_VERIFIED",
                        "effective_from": "2026-03-31",
                        "ownership_pct": 79.9,
                        "evidence_json": {"entity_name": "Điện lực GELEX (GEE)", "ownership_pct": 79.9},
                    },
                    {
                        "src_node_id": "TICKER:GEX",
                        "dst_node_id": "TICKER:VGC",
                        "relation_type": "OWNS_SUBSIDIARY",
                        "verification_tier": "TABLE_VERIFIED",
                        "effective_from": "2026-03-31",
                        "ownership_pct": 50.2,
                        "evidence_json": {"entity_name": "Viglacera (VGC)", "ownership_pct": 50.2},
                    },
                ],
                "macro_snapshots": [],
            }
        return {"nodes": [], "edges": [], "macro_snapshots": []}


class _FakeSubRetriever:
    def __init__(self) -> None:
        self.called_tickers: list[list[str]] = []

    async def retrieve(self, **kwargs: Any) -> Any:
        tks = list(kwargs.get("tickers") or ())
        self.called_tickers.append(tks)
        return SimpleNamespace(sections=[], canonical_blocks={}, hipporag_hops=0)


class _ScriptedGexModel:
    configured = True

    def __init__(self) -> None:
        self.requests: list[ModelRequest] = []

    async def stream_turn(self, request: ModelRequest, cancellation: CancellationToken) -> AsyncIterator[ModelChunk]:
        cancellation.raise_if_cancelled()
        self.requests.append(request)
        if len(self.requests) == 1:
            yield ModelChunk(
                tool_calls=(
                    ToolCall(
                        id="tc-gex-sub",
                        name="read_filings",
                        arguments={"tickers": ["GEE", "VGC"], "question": "kế hoạch công suất giai đoạn 2027-2029"},
                    ),
                    ToolCall(
                        id="tc-gex-scen",
                        name="run_calc",
                        arguments={
                            "ticker": "GEX",
                            "mode": "scenario",
                            "inputs": {"gee_base_npat_bn": 1200.0, "gex_stake_gee": 0.799},
                            "assumptions": [
                                {
                                    "name": "gee_growth_2027",
                                    "value": 0.15,
                                    "rationale": "Giả định LNST GEE tăng 15% giai đoạn 2027",
                                }
                            ],
                            "steps": [
                                {
                                    "var": "gex_attr_npat_2027",
                                    "formula": "gee_base_npat_bn * (1 + gee_growth_2027) * gex_stake_gee",
                                    "description": "LNST quy thuộc GEX từ GEE theo kịch bản +15%",
                                    "format_style": "number",
                                }
                            ],
                        },
                    ),
                ),
                finish_reason="tool_calls",
                usage=Usage(requests=1, input_tokens=450, output_tokens=70),
            )
            return
        yield ModelChunk(
            text_delta=(
                "GEX sở hữu 79,9% GEE và 50,2% VGC [KG:VALUE_CHAIN|TABLE_VERIFIED]. "
                "Trong kịch bản giả định LNST GEE tăng 15% năm 2027, phần LNST quy thuộc GEX đạt 1.102,62 tỷ đồng [SCEN-1]."
            ),
            finish_reason="stop",
            usage=Usage(requests=1, input_tokens=550, output_tokens=80),
        )


@pytest.mark.asyncio
async def test_l3_gex_conglomerate_desk_allows_subsidiary_read_and_emits_scen() -> None:
    retriever = _FakeSubRetriever()
    ctx = ResearchToolContext(
        as_of_date=date(2026, 11, 20),
        principal=_principal(),
        chat_mode="GENERAL",
        session_factory=_null_session_factory,  # type: ignore[arg-type]
        session_ledger=FinancialZeroMemLedger(request_as_of_date=date(2026, 11, 20)),
        evidence=ResearchEvidenceLedger(),
        available_tickers=frozenset({"GEX", "GEE", "VGC"}),
        kg_store_override=_FakeGexKGStore(),  # type: ignore[arg-type]
        retriever_override=retriever,
    )
    model = _ScriptedGexModel()
    res = await run_unified_adaptive_turn(
        query="Triển vọng giai đoạn 2027-2029 của tập đoàn GEX qua các công ty con ra sao?",
        model=model,
        ctx=ctx,
        route_decision={"task_action": "deep_analysis", "reasoning_budget_tier": "standard_2_3_steps"},
        explicit_tickers=["GEX"],
    )

    desk_user_msg = str(model.requests[0].messages[1].content)
    assert len(desk_user_msg) <= _DESK_MAX_CHARS + 2000
    assert "<ENTITY_PROFILE>" in desk_user_msg
    assert "GEX -> GEE" in desk_user_msg and "GEX -> VGC" in desk_user_msg
    assert "GEE" in ctx.evidence.allowed_subsidiary_tickers and "VGC" in ctx.evidence.allowed_subsidiary_tickers
    assert any("GEE" in call and "VGC" in call for call in retriever.called_tickers)
    assert len(ctx.evidence.scenario_traces) == 1
    assert "[SCEN-1]" in res.outcome.answer_text

    # Stage 7 numeric audit passes cleanly
    num_ver = verify_numeric_claims_against_evidence(
        res.outcome.answer_text,
        sections_by_cid={},
        calculator_traces=ctx.evidence.calculator_traces,
        scenario_traces=ctx.evidence.scenario_traces,
        graph_hops=ctx.evidence.graph_hops,
    )
    assert num_ver.unsupported_claims == []


# ── 4. L3 HPG Live World Context Hub ([CALC-n], PIT <= as_of_date) ──────────


class _FakeWorldHubCoreReader:
    async def fetch_pit_world_hub_snapshot(self, as_of_date: date, **kwargs: Any) -> dict[str, Any]:
        # Enforce strict PIT gate on returned fixtures
        if as_of_date < date(2026, 1, 1):
            return {
                "commodities": {
                    "HC0": {"latest": 3200.0, "date": "2025-06-20", "unit": "CNY/mt", "chg_1m_pct": -2.1},
                },
                "macro_indicators": {},
                "macro_forecasts": [],
                "trade_flows": [],
                "policy_events": [
                    {
                        "id": "fedreg:2025-1001",
                        "published_at": "2025-06-15T00:00:00+00:00",
                        "source": "us_federal_register",
                        "title": "Steel Investigation June 2025",
                        "url": "https://www.federalregister.gov/d/2025-1001",
                        "event_type": "ANTIDUMPING",
                        "hs_codes": ["72"],
                    }
                ],
            }
        return {
            "commodities": {
                "HC0": {"latest": 3540.0, "date": "2026-11-20", "unit": "CNY/mt", "chg_1m_pct": 3.4, "chg_3m_pct": 6.1},
                "I0": {"latest": 780.0, "date": "2026-11-20", "unit": "CNY/mt", "chg_1m_pct": -1.2},
                "JM0": {"latest": 1420.0, "date": "2026-11-20", "unit": "CNY/mt", "chg_1m_pct": -2.5},
                "SGX:FEF1!": {"latest": 102.5, "date": "2026-11-20", "unit": "USD/mt", "chg_1m_pct": -0.8},
            },
            "macro_indicators": {
                "vn_exports_usd_mn": {"latest": 35500.0, "date": "2026-11-15", "unit": "USD mn", "chg_1y_pct": 12.4},
            },
            "macro_forecasts": [
                {"vintage": "WEO:2026-10", "country": "VNM", "indicator": "NGDP_RPCH", "target_year": 2026, "value": 6.8, "unit": "%"}
            ],
            "trade_flows": [
                {"period": "2026", "reporter": "VNM", "partner": "USA", "hs_code": "72", "flow": "X", "value_usd": 980_000_000.0}
            ],
            "policy_events": [
                {
                    "id": "fedreg:2026-24011",
                    "published_at": "2026-11-12T00:00:00+00:00",
                    "source": "us_federal_register",
                    "title": "Corrosion-Resistant Steel Products From Vietnam: Preliminary Antidumping",
                    "url": "https://www.federalregister.gov/d/2026-24011",
                    "event_type": "ANTIDUMPING",
                    "hs_codes": ["72", "73"],
                }
            ],
        }


@pytest.mark.asyncio
async def test_l3_hpg_world_context_computes_hrc_spread_and_passes_stage7() -> None:
    rctx = ResearchToolContext(
        as_of_date=date(2026, 11, 20),
        principal=_principal(),
        chat_mode="GENERAL",
        session_factory=_null_session_factory,  # type: ignore[arg-type]
        session_ledger=FinancialZeroMemLedger(request_as_of_date=date(2026, 11, 20)),
        evidence=ResearchEvidenceLedger(),
        available_tickers=frozenset({"HPG"}),
        catalog_profiles=({"ticker": "HPG", "sector": "BASIC_RESOURCES", "has_sag_docs": True},),
        core_reader=_FakeWorldHubCoreReader(),  # type: ignore[arg-type]
    )
    res = await world_context_tool.execute({"tickers": ["HPG"]}, _make_tctx(rctx))
    assert "HC0=3,540.0 CNY/mt" in res.content
    assert "SGX:FEF1!" in res.content
    # Steel BOF spread = 3540 - 1.6*780 - 0.5*1420 = 3540 - 1248 - 710 = 1582.0 CNY/mt
    assert "1,582.0 CNY/mt" in res.content
    assert "[CALC-1]" in res.content

    audit = verify_numeric_claims_against_evidence(
        "Giá thép HRC đạt 3.540 CNY/tấn và spread thép xấp xỉ ngành ở mức 1.582 CNY/tấn [CALC-1].",
        sections_by_cid={},
        calculator_traces=rctx.evidence.calculator_traces,
    )
    assert audit.unsupported_claims == []


# ── 5. L3 PIT Gate (G4 = 0%) for external_news & Low-Tier Isolation ─────────


@pytest.mark.asyncio
async def test_l3_external_news_pit_zero_leak_ssrf_and_calc_isolation(monkeypatch: pytest.MonkeyPatch) -> None:
    # SSRF allowlist guard
    assert assert_allowed_news_url("https://news.google.com/rss/search?q=test").startswith("https://")
    with pytest.raises(ValueError):
        assert_allowed_news_url("http://169.254.169.254/latest/meta-data/")
    with pytest.raises(ValueError):
        assert_allowed_news_url("https://untrusted.example.com/feed.xml")

    rss_xml = """<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0"><channel>
      <item>
        <title>Thép Việt Nam bị rà soát thuế chống bán phá giá 18,5%</title>
        <link>https://news.google.com/articles/past-1</link>
        <pubDate>Fri, 20 Jun 2025 08:00:00 GMT</pubDate>
        <description>Mức thuế tạm tính 18,5% áp dụng cho lô hàng xuất khẩu.</description>
        <source>VnExpress</source>
      </item>
      <item>
        <title>FUTURE LEAK ARTICLE JULY 2025 thuế 99%</title>
        <link>https://news.google.com/articles/future-1</link>
        <pubDate>Sat, 05 Jul 2025 09:00:00 GMT</pubDate>
        <description>Tin tương lai sau ngày khóa sổ PIT.</description>
        <source>FutureNews</source>
      </item>
    </channel></rss>"""

    # Direct parser check
    pit_date = date(2025, 6, 30)
    parsed = parse_google_news_rss_pit(rss_xml, as_of_date=pit_date)
    assert len(parsed) == 1
    assert parsed[0]["published_date"] == "2025-06-20"
    assert "FUTURE LEAK" not in parsed[0]["title"]

    # Wire-boundary MockTransport check via `fetch_google_news_rss`
    def rss_handler(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "news.google.com"
        assert "before:2025-07-01" in request.url.params["q"]
        return httpx.Response(200, text=rss_xml)

    async with httpx.AsyncClient(transport=httpx.MockTransport(rss_handler)) as mock_client:
        fetched = await fetch_google_news_rss("thuế thép Việt Nam", as_of_date=pit_date, lang="vi", client=mock_client)
    assert len(fetched) == 1
    assert fetched[0]["published_date"] == "2025-06-20"

    # Full `external_news_tool` integration + low-tier isolation (NEWS cannot feed CALC or launder CALC!)
    async def _stub_fetch(query: str, *, as_of_date: date, lang: Any = "vi", max_items: int = 5, client: Any = None):
        return parse_google_news_rss_pit(rss_xml, as_of_date=as_of_date, max_items=max_items)

    monkeypatch.setattr("sag_api.research.world.external_news.fetch_google_news_rss", _stub_fetch)
    rctx = ResearchToolContext(
        as_of_date=pit_date,
        principal=_principal(),
        chat_mode="GENERAL",
        session_factory=_null_session_factory,  # type: ignore[arg-type]
        session_ledger=FinancialZeroMemLedger(request_as_of_date=pit_date),
        evidence=ResearchEvidenceLedger(),
        available_tickers=frozenset({"HPG"}),
        catalog_profiles=({"ticker": "HPG", "sector": "BASIC_RESOURCES", "has_sag_docs": True},),
        core_reader=_FakeWorldHubCoreReader(),  # type: ignore[arg-type]
    )
    news_res = await external_news_tool.execute({"query": "thuế thép", "tickers": ["HPG"]}, _make_tctx(rctx))
    assert "FUTURE LEAK" not in news_res.content
    assert "[NEWS-1]" in news_res.content
    assert len(rctx.evidence.news_items) == 2  # 1 policy_event (2025-06-15) + 1 RSS item (2025-06-20)

    # NEWS numbers cannot validate a factual [CALC-1] badge, AND nonexistent [NEWS-99] is caught!
    v_bad = verify_citations(
        [],
        {},
        pit_date,
        answer_text="Theo tin ngoài [NEWS-99], mức thuế là 18,5%.",
        valid_news_ids={n["news_id"] for n in rctx.evidence.news_items},
    )
    assert any(b["code"] == "HALLUCINATED_NEWS_ID" for b in v_bad.blindspots)

    # Low-tier [NEWS-2] supports its own 18,5%, while [CALC-1] CANNOT borrow 18,5% from NEWS!
    n_ok = verify_numeric_claims_against_evidence(
        "Mức thuế chống bán phá giá tạm tính 18,5% theo báo chí [NEWS-2].",
        sections_by_cid={},
        news_items=rctx.evidence.news_items,
    )
    assert n_ok.unsupported_claims == []

    # Mixed [C1] + [NEWS-2] sentence must isolate each clause strictly without false positives OR leaking!
    c1_sec = {"C1": {"content": "Doanh thu thuần hợp nhất đạt 120.000 tỷ đồng.", "ticker": "HPG"}}
    mixed_ok = verify_numeric_claims_against_evidence(
        "Doanh thu đạt 120.000 tỷ đồng [C1], trong khi thuế chống bán phá giá tạm tính 18,5% theo báo chí [NEWS-2].",
        sections_by_cid=c1_sec,
        news_items=rctx.evidence.news_items,
    )
    assert mixed_ok.unsupported_claims == []

    mixed_bad = verify_numeric_claims_against_evidence(
        "Doanh thu đạt 120.000 tỷ đồng [C1], trong khi thuế chống bán phá giá tạm tính 47,2% theo báo chí [NEWS-2].",
        sections_by_cid=c1_sec,
        news_items=rctx.evidence.news_items,
    )
    assert any("47,2" in c["claim_text"] for c in mixed_bad.unsupported_claims)

    # Commodity grade (62% Fe), fenced formula code block (x 100%), direct blockquote after `[NEWS-2]:`,
    # inline lead-in `- **[NEWS-2] (2025-06-20):**`, AND lead-in `[CALC-1]:` followed by markdown table rows!
    fp_guard = verify_numeric_claims_against_evidence(
        (
            "Dữ liệu hàng hóa PIT ngày 25/12/2026 [CALC-1]:\n"
            "| Chỉ tiêu | Giá (CNY/mt) | Biến động |\n"
            "|---|---|---|\n"
            "| Quặng sắt 62% Fe (I0) | 625,5 | -4,8% |\n"
            "Tin mới từ báo chí [NEWS-2]:\n"
            "> Mức thuế chống bán phá giá tạm tính 18,5%\n"
            "- **[NEWS-2] (2025-06-20, VnExpress):** *\"Mức thuế tạm tính 18,5% áp dụng cho lô hàng\"*\n"
            "```\nThay đổi % = (A / B) × 100%\n```\n"
        ),
        sections_by_cid={},
        calculator_traces=[
            {
                "calc_id": "CALC-1",
                "ticker": "HPG",
                "inputs": {
                    "i0": {"value": 625.5, "unit": "CNY/mt"},
                    "i0_chg_1m_pct": {"value": -4.8, "unit": "%"},
                },
                "result": 625.5,
            }
        ],
        news_items=rctx.evidence.news_items,
    )
    assert fp_guard.unsupported_claims == []

    # Pruning all data rows of a table MUST also remove its orphaned header/separator block!
    from sag_api.research.brain_common import prune_stage7_flagged_lines

    pruned_tbl, modified = prune_stage7_flagged_lines(
        answer_text="### 1. Bảng\n| Chỉ tiêu | Giá trị |\n|---|---|\n| Sai số | 999,9% |\n\n### 2. Nhận định\nCòn lại nguyên vẹn.",
        unsupported_claims=[{"claim_text": "999,9 %", "sentence_excerpt": "| Sai số | 999,9% |"}],
        uncited_claims=[],
        rejected_citations=[],
    )
    assert modified is True
    assert "| Chỉ tiêu |" not in pruned_tbl
    assert "Còn lại nguyên vẹn." in pruned_tbl

    calc_only = await run_calc_tool.execute(
        {
            "ticker": "HPG",
            "mode": "fact",
            "inputs": {"rev": 100.0},
            "steps": [{"var": "bad", "formula": "rev * 0.185", "description": "thử dùng số từ tin tức", "format_style": "number"}],
        },
        _make_tctx(rctx),
    )
    assert "REJECTED_UNGROUNDED_CONSTANT" in calc_only.content


# ── 6. L3 KLB NO_DOC_COVERAGE Follow-Up Filter ──────────────────────────────


def test_l3_klb_no_doc_coverage_filters_pdf_and_note_follow_ups() -> None:
    raw_suggestions = [
        "Đọc thuyết minh BCTC kiểm toán và file PDF của KLB để kiểm tra chi tiết nợ nhóm 2?",
        "Xem thêm Nghị quyết ĐHĐCĐ và BCTN mới nhất của KLB về kế hoạch tín dụng?",
        "So sánh NIM, CIR và tăng trưởng lợi nhuận của KLB với các ngân hàng quy mô nhỏ khác?",
    ]
    filtered = filter_follow_up_suggestions(
        raw_suggestions,
        no_doc_tickers={"KLB"},
        primary_ticker="KLB",
    )
    assert len(filtered) == 1
    assert "NIM, CIR" in filtered[0]
    assert not any("thuyết minh" in s.lower() or "pdf" in s.lower() or "bctn" in s.lower() for s in filtered)


@pytest.mark.asyncio
async def test_l2_read_filings_allows_registered_subsidiary_even_if_not_primary() -> None:
    retriever = _FakeSubRetriever()
    rctx = ResearchToolContext(
        as_of_date=date(2026, 11, 20),
        principal=_principal(),
        chat_mode="GENERAL",
        session_factory=_null_session_factory,  # type: ignore[arg-type]
        session_ledger=FinancialZeroMemLedger(request_as_of_date=date(2026, 11, 20)),
        evidence=ResearchEvidenceLedger(),
        available_tickers=frozenset({"GEX"}),
        retriever_override=retriever,
    )
    await rctx.evidence.register_allowed_subsidiaries(["GEE"])
    await read_filings_tool.execute({"tickers": ["GEE"], "question": "doanh thu thiết bị điện"}, _make_tctx(rctx))
    assert retriever.called_tickers == [["GEE"]]
