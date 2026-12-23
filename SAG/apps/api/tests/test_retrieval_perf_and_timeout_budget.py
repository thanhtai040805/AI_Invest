"""TDD regression tests for SAG retrieval performance and `ARCH_U+` timeout discipline.

Covers:
1. `load_canonical_blocks_for_versions`: 2-query split avoids `metadata_json` row multiplication
   while populating `block_type` and `section_path` on `CanonicalBlockRecord`.
2. `SAGRetrieverAdapter.retrieve_disclosures`: eliminates N+1 `canonical_blocks` SQL queries,
   caches `build_document_discourse_contexts` once per `document_version_id`, and scopes
   `knowledge_unit_edges` queries by `build_id`.
3. `knowledge_unit_edges` secondary indexes parity across ORM model, `core/db.py` `_INDEX_UPGRADES`,
   and additive migration `0015_knowledge_unit_edges_indexes.sql`.
4. `_try_embed_shared_query`: bounded interactive timeout so a hung embedder falls back cleanly.
5. `run_unified_adaptive_turn`: enforces per-tool `asyncio.timeout`, `overall_timeout_seconds`
   soft wrap-up reserve, and bounded Step-6 audit/repair.
6. `ResearchChatOrchestrator.stream_chat`: cancels `agent_task` + `CancellationToken` when SSE
   closes early (zero orphan tasks, zero `GeneratorExit` errors).
7. `AsyncPGCoreMetricsReader.fetch_pit_market_and_macro_tape`: uses index-friendly exact
   `ticker = ANY($1::text[])` / `symbol = ANY($1::text[])` predicates on normalized Core PG tables.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import time
from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

import httpx
import pytest
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from sag_agent.tools import ToolContext, function_tool
from sag_agent.types import (
    CancellationToken,
    ModelChunk,
    ModelRequest,
    ToolCall,
    ToolExecutionMode,
    ToolResult,
    ToolRisk,
    Usage,
)
from sag_api.core.config import settings
from sag_api.core.db import _INDEX_UPGRADES
from sag_api.core.principal_assertion import VerifiedPrincipal
from sag_api.db.base import Base
from sag_api.db.models import (
    CanonicalBlock,
    Document,
    DocumentVersion,
    KnowledgeGraphBuild,
    KnowledgeUnit,
    KnowledgeUnitEdge,
    SearchUnit,
    Source,
)
from sag_api.enums import SourceStatus
from sag_api.research import chat_orchestrator as co_mod
from sag_api.research import unified_brain as ub_mod
from sag_api.research.chat_orchestrator import ResearchChatOrchestrator, SAGRetrieverAdapter
from sag_api.research.financial_metrics_store import AsyncPGCoreMetricsReader
from sag_api.research.quote_verifier import load_canonical_blocks_for_versions
from sag_api.research.session_memory import FinancialZeroMemLedger
from sag_api.research.tools.context import ResearchEvidenceLedger, ResearchToolContext
from sag_api.research.unified_brain import run_unified_adaptive_turn
from sag_api.schemas.research_chat import ResearchChatStreamRequest


def _utc(y: int, m: int, d: int) -> datetime:
    return datetime(y, m, d, 0, 0, 0, tzinfo=UTC)


def _principal(tenant_id: str = "aiinvest-default") -> VerifiedPrincipal:
    return VerifiedPrincipal(
        subject="perf-test-user",
        organization_id=tenant_id,
        allowed_project_ids=frozenset({"*"}),
        issuer="test-issuer",
        key_id="kid-perf",
        token_id="tok-perf",
        issued_at=1_700_000_000,
        expires_at=1_900_000_000,
        tenant_id=tenant_id,
        allowed_partition_ids=frozenset({"*"}),
        conversation_scope="private",
    )


async def _make_sqlite_db() -> tuple[Any, async_sessionmaker[AsyncSession]]:
    eng = create_async_engine("sqlite+aiosqlite:///:memory:")
    async with eng.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    return eng, async_sessionmaker(eng, expire_on_commit=False, class_=AsyncSession)


@pytest.mark.asyncio
async def test_load_canonical_blocks_avoids_metadata_json_row_multiplication_and_preserves_fields() -> None:
    eng, sf = await _make_sqlite_db()
    executed_sql: list[str] = []

    @event.listens_for(eng.sync_engine, "before_cursor_execute")
    def _track_sql(_conn, _cursor, statement, _params, _ctx, _many):  # noqa: ANN001
        executed_sql.append(statement)

    try:
        async with sf() as sess:
            sess.add(Source(id="src-gex", name="GEX", status=SourceStatus.ACTIVE, sag_source_config_id="cfg-gex"))
            sess.add(
                Document(
                    id="doc-gex",
                    source_id="src-gex",
                    project_id="GEX",
                    tenant_id="aiinvest-default",
                    filename="GEX_2025_BCTC.md",
                    storage_path="/GEX_2025_BCTC.md",
                    is_active=True,
                )
            )
            sess.add(
                DocumentVersion(
                    id="ver-gex-1",
                    document_id="doc-gex",
                    version_no=1,
                    file_hash="h-gex-1",
                    source_published_at=_utc(2026, 3, 25),
                    valid_from=_utc(2026, 3, 25),
                    valid_to=_utc(9999, 12, 31),
                    search_status="SEARCH_READY",
                    metadata_json={
                        "sub_doc_slot": "BCTC_AUDITED",
                        "dedup_candidates": [{"dummy": "x" * 200} for _ in range(10)],
                    },
                )
            )
            sess.add_all(
                [
                    CanonicalBlock(
                        id=f"blk-{i}",
                        document_version_id="ver-gex-1",
                        ordinal=i,
                        block_type="paragraph" if i % 2 else "heading",
                        page_from=i + 1,
                        page_to=i + 1,
                        section_path=f"TM.{i} Thuyết minh chi tiết",
                        normalized_text=f"Nội dung block số {i} của GEX về thiết bị điện và KCN.",
                        content_hash=hashlib.sha256(f"blk-{i}".encode()).hexdigest(),
                    )
                    for i in range(12)
                ]
            )
            await sess.commit()

        executed_sql.clear()
        async with sf() as sess:
            blocks_map = await load_canonical_blocks_for_versions(
                sess, ["ver-gex-1"], as_of_date=date(2026, 12, 23)
            )

        assert "ver-gex-1" in blocks_map
        blks = blocks_map["ver-gex-1"]
        assert len(blks) == 12
        assert blks[0].sub_doc_slot == "BCTC_AUDITED"
        assert blks[0].doc_id == "doc-gex"
        assert blks[0].published_date == date(2026, 3, 25)
        assert blks[0].block_type == "heading"
        assert blks[1].block_type == "paragraph"
        assert blks[1].section_path == "TM.1 Thuyết minh chi tiết"

        # Crucial invariant: NEVER join `canonical_blocks` with `document_versions.metadata_json`
        for sql in executed_sql:
            low = sql.lower()
            if "canonical_blocks" in low:
                assert "metadata_json" not in low, f"Found joined metadata_json on canonical_blocks query: {sql}"
    finally:
        await eng.dispose()


@pytest.mark.asyncio
async def test_retrieve_disclosures_eliminates_n_plus_1_blocks_and_scopes_edge_queries_by_build_id(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    eng, sf = await _make_sqlite_db()
    executed_sql: list[str] = []

    @event.listens_for(eng.sync_engine, "before_cursor_execute")
    def _track_sql(_conn, _cursor, statement, _params, _ctx, _many):  # noqa: ANN001
        executed_sql.append(statement)

    try:
        async with sf() as sess:
            sess.add(Source(id="src-gex", name="GEX", status=SourceStatus.ACTIVE, sag_source_config_id="cfg-gex"))
            sess.add(
                Document(
                    id="doc-gex-agm",
                    source_id="src-gex",
                    project_id="GEX",
                    tenant_id="aiinvest-default",
                    filename="GEX_AGM_2026.md",
                    storage_path="/GEX_AGM_2026.md",
                    is_active=True,
                )
            )
            sess.add(
                DocumentVersion(
                    id="ver-gex-agm",
                    document_id="doc-gex-agm",
                    version_no=1,
                    file_hash="h-agm",
                    source_published_at=_utc(2026, 4, 4),
                    valid_from=_utc(2026, 4, 4),
                    valid_to=_utc(9999, 12, 31),
                    search_status="SEARCH_READY",
                    metadata_json={"sub_doc_slot": "AGM_TARGETS", "fiscal_year": 2026, "fiscal_quarter": 0},
                )
            )
            blk_specs = [
                (
                    "blk-1",
                    1,
                    2,
                    "AGM_TARGETS > MẢNG THIẾT BỊ ĐIỆN",
                    "Câu hỏi số 1: GEE mở rộng công suất máy biến áp 2027-2029 ra sao?",
                ),
                (
                    "blk-2",
                    2,
                    2,
                    "AGM_TARGETS > MẢNG THIẾT BỊ ĐIỆN",
                    "Trả lời: HĐQT GEX xác nhận GEE mở rộng nhà máy máy biến áp và dây cáp điện 2027-2029.",
                ),
                (
                    "blk-3",
                    3,
                    5,
                    "AGM_TARGETS > MẢNG KCN",
                    "Khu công nghiệp Viglacera mở rộng quỹ đất cho thuê mới tại Bắc Ninh và Thái Nguyên.",
                ),
                (
                    "blk-4",
                    4,
                    8,
                    "AGM_TARGETS > HẠ TẦNG ĐIỆN",
                    "Dự án nước sạch Sông Đà giai đoạn 2 và hạ tầng điện gió chuẩn bị vận hành.",
                ),
                (
                    "blk-5",
                    5,
                    11,
                    "AGM_TARGETS > KẾ HOẠCH VỐN",
                    "Kế hoạch vốn đầu tư CAPEX 2027-2029 tập trung vào lưới điện và khu công nghiệp xanh.",
                ),
                (
                    "blk-6",
                    6,
                    15,
                    "AGM_TARGETS > CẦU NỐI CHIẾN LƯỢC",
                    "Trả lời: HĐQT chốt mục tiêu lợi nhuận mảng hạ tầng và KCN đóng góp 55% giai đoạn 2027-2029.",
                ),
            ]
            for bid, ord_i, pg, sp, txt in blk_specs:
                sess.add(
                    CanonicalBlock(
                        id=bid,
                        document_version_id="ver-gex-agm",
                        ordinal=ord_i,
                        block_type="paragraph",
                        page_from=pg,
                        page_to=pg,
                        section_path=sp,
                        normalized_text=txt,
                        content_hash=hashlib.sha256(txt.encode()).hexdigest(),
                    )
                )
            for idx, (bid, _ord_i, pg, sp, txt) in enumerate(blk_specs[:4], 1):
                sess.add(
                    SearchUnit(
                        id=f"su-{idx}",
                        document_version_id="ver-gex-agm",
                        block_from_id=bid,
                        block_to_id=bid,
                        security_partition_id="GEX",
                        content_hash=hashlib.sha256(txt.encode()).hexdigest(),
                        token_count=40,
                        page_from=pg,
                        page_to=pg,
                        section_path=sp,
                    )
                )
            sess.add_all(
                [
                    KnowledgeUnit(
                        id="ku-1",
                        document_version_id="ver-gex-agm",
                        tenant_id="aiinvest-default",
                        project_id="GEX",
                        source_id="src-gex",
                        security_partition_id="all",
                        ordinal=1,
                        text=blk_specs[0][4],
                        content_hash="ch-1",
                        input_checksum="ic-1",
                        checksum="c-1",
                        is_current=True,
                        provenance_json={
                            "document_id": "doc-gex-agm",
                            "evidence_block_ids": ["blk-1"],
                            "page_from": 2,
                            "page_to": 2,
                            "section_path": blk_specs[0][3],
                            "sub_doc_slot": "AGM_TARGETS",
                        },
                        features_json={"entities": ["GEX", "GEE"], "structural_signals": ["AGM_QA"]},
                        valid_from=_utc(2026, 4, 4),
                        valid_to=_utc(9999, 12, 31),
                    ),
                    KnowledgeUnit(
                        id="ku-6",
                        document_version_id="ver-gex-agm",
                        tenant_id="aiinvest-default",
                        project_id="GEX",
                        source_id="src-gex",
                        security_partition_id="all",
                        ordinal=6,
                        text=blk_specs[5][4],
                        content_hash="ch-6",
                        input_checksum="ic-6",
                        checksum="c-6",
                        is_current=True,
                        provenance_json={
                            "document_id": "doc-gex-agm",
                            "evidence_block_ids": ["blk-6"],
                            "page_from": 15,
                            "page_to": 15,
                            "section_path": blk_specs[5][3],
                            "sub_doc_slot": "AGM_TARGETS",
                        },
                        features_json={
                            "entities": ["GEX", "KCN"],
                            "structural_signals": ["AGM_QA", "STRATEGIC_CAPEX"],
                            "epistemic": {"tier": 3, "insight_score": 0.92},
                        },
                        valid_from=_utc(2026, 4, 4),
                        valid_to=_utc(9999, 12, 31),
                    ),
                ]
            )
            sess.add(
                KnowledgeGraphBuild(
                    id="graph-gex-1",
                    tenant_id="aiinvest-default",
                    project_id="GEX",
                    checksum="chk-gex",
                    manifest_json={},
                    input_fingerprint="fp-gex",
                )
            )
            sess.add(
                KnowledgeUnitEdge(
                    build_id="graph-gex-1",
                    source_unit_id="ku-1",
                    target_unit_id="ku-6",
                    security_partition_id="all",
                    weight=0.88,
                    signals_json={},
                )
            )
            await sess.commit()

        from sag_api.research import epistemic_foundation as ef_mod

        discourse_calls = 0
        orig_build_disc = ef_mod.build_document_discourse_contexts

        def _spy_build_disc(*args: Any, **kwargs: Any) -> Any:
            nonlocal discourse_calls
            discourse_calls += 1
            return orig_build_disc(*args, **kwargs)

        monkeypatch.setattr(ef_mod, "build_document_discourse_contexts", _spy_build_disc)

        points = [
            {
                "id": f"pt-{idx}",
                "score": 0.95 - idx * 0.05,
                "payload": {
                    "search_unit_id": f"su-{idx}",
                    "project_id": "GEX",
                    "tenant_id": "aiinvest-default",
                    "document_version_id": "ver-gex-agm",
                    "sub_doc_slot": "AGM_TARGETS",
                    "section_path": sp,
                    "page_from": pg,
                    "page_to": pg,
                    "block_from_id": bid,
                    "block_to_id": bid,
                    "fiscal_year": 2026,
                    "fiscal_quarter": 0,
                    "content": txt,
                },
            }
            for idx, (bid, _ord_i, pg, sp, txt) in enumerate(blk_specs[:4], 1)
        ]

        def _qdrant_handler(req: httpx.Request) -> httpx.Response:
            body = json.loads(req.content.decode("utf-8"))
            searches = body.get("searches") or []
            return httpx.Response(200, json={"result": [{"points": points} for _ in searches]})

        class _FakeEmbed:
            async def generate(self, _text: str) -> list[float]:
                return [0.1, 0.2, 0.3]

        class _FakeEM:
            def __init__(self, qc: httpx.AsyncClient) -> None:
                self._qc = qc

            async def get_search_unit_qdrant_client(self) -> httpx.AsyncClient:
                return self._qc

            async def get_sag_embedding(self, *_args: Any, **_kwargs: Any) -> _FakeEmbed:
                return _FakeEmbed()

        qc = httpx.AsyncClient(transport=httpx.MockTransport(_qdrant_handler), base_url="http://qdrant.local")
        try:
            executed_sql.clear()
            async with sf() as sess:
                adapter = SAGRetrieverAdapter(sess, engine_manager=_FakeEM(qc))
                res, stats = await adapter.retrieve_disclosures(
                    dense_queries=["GEX thiết bị điện KCN 2027 2029"],
                    vas_terms=["thiết bị điện", "KCN"],
                    tickers=["GEX"],
                    as_of_date=date(2026, 12, 23),
                    top_k=8,
                    principal=_principal(),
                )
        finally:
            await qc.aclose()

        assert stats["status"] == "OK"
        # Discourse stitching still reunited Question (blk-1) + Answer (blk-2)
        all_text = "\n".join(sec.content for sec in res.sections)
        assert "GEE mở rộng nhà máy máy biến áp" in all_text
        # PPR bridge still reached ku-6
        assert "đóng góp 55% giai đoạn 2027-2029" in all_text

        # Performance invariants:
        # 1) Only ONE canonical_blocks SELECT (batch load), ZERO N+1 per-hit queries!
        cb_queries = [q for q in executed_sql if "from canonical_blocks" in q.lower()]
        assert len(cb_queries) == 1, f"Expected 1 batch canonical_blocks query, got {len(cb_queries)}: {cb_queries}"
        # 2) build_document_discourse_contexts ran ONCE for the single document_version_id (not 4 times!)
        assert discourse_calls == 1, f"Expected 1 cached discourse pass, got {discourse_calls}"
        # 3) Every knowledge_unit_edges query MUST filter by build_id!
        edge_queries = [q for q in executed_sql if "knowledge_unit_edges" in q.lower()]
        assert edge_queries, "Expected at least one knowledge_unit_edges query"
        for eq in edge_queries:
            assert "build_id" in eq.lower(), f"Unscoped knowledge_unit_edges query missing build_id: {eq}"
    finally:
        await eng.dispose()


@pytest.mark.asyncio
async def test_knowledge_unit_edges_indexes_parity_across_model_db_upgrade_and_migration() -> None:
    model_indexes = {idx.name: [col.name for col in idx.columns] for idx in KnowledgeUnitEdge.__table__.indexes}
    assert model_indexes.get("idx_knowledge_unit_edges_source_target") == ["source_unit_id", "target_unit_id"]
    assert model_indexes.get("idx_knowledge_unit_edges_target") == ["target_unit_id"]

    upgrade_text = "\n".join(_INDEX_UPGRADES)
    assert "idx_knowledge_unit_edges_source_target" in upgrade_text
    assert "idx_knowledge_unit_edges_target" in upgrade_text
    for ddl in _INDEX_UPGRADES:
        assert "CONCURRENTLY" not in ddl.upper(), "CONCURRENTLY cannot run inside init_db() transaction block"
        table = ddl.split(" ON ", 1)[1].split(" ", 1)[0]
        idx_name = ddl.split("IF NOT EXISTS ", 1)[1].split(" ON ", 1)[0].strip()
        assert table and "(" not in table
        assert idx_name

    api_root = Path(__file__).resolve().parents[1]
    mig_path = api_root / "migrations" / "0015_knowledge_unit_edges_indexes.sql"
    assert mig_path.is_file(), f"Missing migration file: {mig_path}"
    mig_sql = mig_path.read_text(encoding="utf-8")
    assert "idx_knowledge_unit_edges_source_target" in mig_sql
    assert "idx_knowledge_unit_edges_target" in mig_sql

    # Apply onto a fresh SQLite DB with knowledge_unit_edges table to verify valid SQL
    eng, _sf = await _make_sqlite_db()
    try:
        async with eng.begin() as conn:
            for stmt in [s.strip() for s in mig_sql.split(";") if s.strip() and not s.strip().startswith("--")]:
                if stmt.upper() in ("BEGIN", "COMMIT"):
                    continue
                await conn.exec_driver_sql(stmt)
    finally:
        await eng.dispose()


@pytest.mark.asyncio
async def test_try_embed_shared_query_times_out_cleanly_without_hanging(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    eng, sf = await _make_sqlite_db()
    try:
        async with sf() as sess:
            sess.add(Source(id="src-slow", name="Slow", status=SourceStatus.ACTIVE, sag_source_config_id="cfg-slow"))
            await sess.commit()

        class _HungEmbed:
            async def generate(self, _text: str) -> list[float]:
                await asyncio.sleep(5.0)
                return [0.1, 0.2]

        class _SlowEM:
            async def get_sag_embedding(self, *_args: Any, **_kwargs: Any) -> _HungEmbed:
                return _HungEmbed()

        monkeypatch.setattr(co_mod, "INTERACTIVE_QUERY_EMBED_TIMEOUT_SECONDS", 0.05)

        t0 = time.perf_counter()
        async with sf() as sess:
            adapter = SAGRetrieverAdapter(sess, engine_manager=_SlowEM())
            vec = await adapter._try_embed_shared_query(
                "unique-hung-query-test-001",
                tenant_id="aiinvest-default",
                source_ids=["src-slow"],
            )
        elapsed = time.perf_counter() - t0
        assert vec is None
        assert elapsed < 0.8, f"Expected fast timeout fallback, took {elapsed:.2f}s"
    finally:
        await eng.dispose()


@pytest.mark.asyncio
async def test_unified_brain_enforces_per_tool_timeout_and_recovers_cleanly(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    @function_tool(
        name="slow_probe_tool",
        label="Công cụ kiểm thử timeout",
        description="Hangs beyond timeout_seconds",
        parameters={"type": "object", "properties": {}, "additionalProperties": False},
        risk=ToolRisk.READ_ONLY,
        execution_mode=ToolExecutionMode.PARALLEL,
        timeout_seconds=0.06,
    )
    async def _slow_tool(_args: Mapping[str, Any], _tctx: ToolContext) -> ToolResult:
        await asyncio.sleep(3.0)
        return ToolResult(content="NEVER_REACHED")

    monkeypatch.setattr(ub_mod, "build_unified_brain_tools", lambda: [_slow_tool])

    class _TwoTurnModel:
        def __init__(self) -> None:
            self.requests: list[ModelRequest] = []

        async def stream_turn(
            self, request: ModelRequest, cancellation: CancellationToken
        ) -> AsyncIterator[ModelChunk]:
            cancellation.raise_if_cancelled()
            self.requests.append(request)
            if len(self.requests) == 1:
                yield ModelChunk(
                    tool_calls=(ToolCall(id="tc-slow-1", name="slow_probe_tool", arguments={}),),
                    finish_reason="tool_calls",
                    usage=Usage(requests=1, input_tokens=100, output_tokens=20),
                )
            else:
                yield ModelChunk(
                    text_delta="Đã ghi nhận công cụ quá thời gian chờ và tổng hợp từ dữ liệu sẵn có.",
                    finish_reason="stop",
                    usage=Usage(requests=1, input_tokens=120, output_tokens=40),
                )

    @asynccontextmanager
    async def _noop_session():
        yield None  # type: ignore[misc]

    ctx = ResearchToolContext(
        as_of_date=date(2026, 12, 23),
        principal=_principal(),
        chat_mode="GENERAL",
        session_factory=_noop_session,  # type: ignore[arg-type]
        session_ledger=FinancialZeroMemLedger(request_as_of_date=date(2026, 12, 23)),
        evidence=ResearchEvidenceLedger(),
        available_tickers=frozenset({"GEX"}),
    )

    model = _TwoTurnModel()
    t0 = time.perf_counter()
    res = await run_unified_adaptive_turn(
        query="Phân tích chi tiết GEX",
        model=model,
        ctx=ctx,
        route_decision={"task_action": "deep_analysis"},
        explicit_tickers=["GEX"],
        enable_semantic_audit=False,
    )
    elapsed = time.perf_counter() - t0
    assert elapsed < 1.0, f"Per-tool timeout was NOT enforced (took {elapsed:.2f}s)"
    assert "tổng hợp từ dữ liệu sẵn có" in res.outcome.answer_text
    tool_entries = [e for e in res.outcome.activity_log if e.get("tool") == "slow_probe_tool"]
    assert tool_entries and tool_entries[0]["status"] == "error"
    # Second request MUST contain the STATUS=TOOL_ERROR timeout feedback
    tool_msgs = [m for m in model.requests[1].messages if m.role == "tool"]
    assert tool_msgs and "STATUS=TOOL_ERROR" in str(tool_msgs[0].content)


@pytest.mark.asyncio
async def test_unified_brain_soft_wrap_up_triggers_before_overall_timeout(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    @function_tool(
        name="quick_probe_tool",
        label="Công cụ tra cứu nhanh",
        description="Returns quickly",
        parameters={"type": "object", "properties": {}, "additionalProperties": False},
        risk=ToolRisk.READ_ONLY,
        execution_mode=ToolExecutionMode.PARALLEL,
        timeout_seconds=1.0,
    )
    async def _quick_tool(_args: Mapping[str, Any], _tctx: ToolContext) -> ToolResult:
        await asyncio.sleep(0.22)
        return ToolResult(content="STATUS=OK: Dữ liệu mảng điện GEX.")

    monkeypatch.setattr(ub_mod, "build_unified_brain_tools", lambda: [_quick_tool])

    class _GreedyToolModel:
        def __init__(self) -> None:
            self.requests: list[ModelRequest] = []

        async def stream_turn(
            self, request: ModelRequest, cancellation: CancellationToken
        ) -> AsyncIterator[ModelChunk]:
            cancellation.raise_if_cancelled()
            self.requests.append(request)
            await asyncio.sleep(0.06)
            if request.tools:
                yield ModelChunk(
                    tool_calls=(ToolCall(id=f"tc-{len(self.requests)}", name="quick_probe_tool", arguments={}),),
                    finish_reason="tool_calls",
                    usage=Usage(requests=1, input_tokens=100, output_tokens=20),
                )
            else:
                yield ModelChunk(
                    text_delta="Báo cáo tổng hợp GEX hoàn chỉnh trong giới hạn ngân sách thời gian.",
                    finish_reason="stop",
                    usage=Usage(requests=1, input_tokens=150, output_tokens=60),
                )

    @asynccontextmanager
    async def _noop_session():
        yield None  # type: ignore[misc]

    ctx = ResearchToolContext(
        as_of_date=date(2026, 12, 23),
        principal=_principal(),
        chat_mode="GENERAL",
        session_factory=_noop_session,  # type: ignore[arg-type]
        session_ledger=FinancialZeroMemLedger(request_as_of_date=date(2026, 12, 23)),
        evidence=ResearchEvidenceLedger(),
        available_tickers=frozenset({"GEX"}),
    )

    model = _GreedyToolModel()
    res = await run_unified_adaptive_turn(
        query="Phân tích GEX hạ tầng điện và KCN 2027-2029",
        model=model,
        ctx=ctx,
        route_decision={"task_action": "deep_moat_thesis", "reasoning_budget_tier": "deep_4_6_steps"},
        explicit_tickers=["GEX"],
        enable_semantic_audit=False,
        overall_timeout_seconds=0.80,
    )
    assert "hoàn chỉnh trong giới hạn ngân sách thời gian" in res.outcome.answer_text
    assert any("TIME_BUDGET_WRAP_UP" in ev for ev in res.circuit_breaker_events)
    assert len(model.requests[-1].tools) == 0


@pytest.mark.asyncio
async def test_unified_brain_model_turn_timeout_rescues_with_tool_free_synthesis() -> None:
    class _SlowThenFastModel:
        def __init__(self) -> None:
            self.requests: list[ModelRequest] = []

        async def stream_turn(
            self, request: ModelRequest, cancellation: CancellationToken
        ) -> AsyncIterator[ModelChunk]:
            cancellation.raise_if_cancelled()
            self.requests.append(request)
            if len(self.requests) == 1:
                yield ModelChunk(reasoning_delta="Đang phân tích các mảng GEX... ")
                await asyncio.sleep(2.0)
                yield ModelChunk(text_delta="never", finish_reason="stop")
            else:
                yield ModelChunk(
                    text_delta="Tổng hợp cứu hộ GEX thành công sau khi vòng 1 quá thời gian.",
                    finish_reason="stop",
                    usage=Usage(requests=1, input_tokens=90, output_tokens=30),
                )

    @asynccontextmanager
    async def _noop_session():
        yield None  # type: ignore[misc]

    ctx = ResearchToolContext(
        as_of_date=date(2026, 12, 23),
        principal=_principal(),
        chat_mode="GENERAL",
        session_factory=_noop_session,  # type: ignore[arg-type]
        session_ledger=FinancialZeroMemLedger(request_as_of_date=date(2026, 12, 23)),
        evidence=ResearchEvidenceLedger(),
        available_tickers=frozenset({"GEX"}),
    )

    model = _SlowThenFastModel()
    t0 = time.perf_counter()
    res = await run_unified_adaptive_turn(
        query="Phân tích GEX hạ tầng điện và KCN",
        model=model,
        ctx=ctx,
        route_decision={"task_action": "deep_moat_thesis", "reasoning_budget_tier": "deep_4_6_steps"},
        explicit_tickers=["GEX"],
        enable_semantic_audit=False,
        overall_timeout_seconds=0.8,
    )
    elapsed = time.perf_counter() - t0
    assert elapsed < 1.5
    assert "Tổng hợp cứu hộ GEX thành công" in res.outcome.answer_text
    assert any("MODEL_TURN_TIMEOUT" in ev for ev in res.circuit_breaker_events)
    assert len(model.requests) == 2
    assert len(model.requests[-1].tools) == 0
    assert model.requests[-1].metadata.get("enable_thinking") is False


@pytest.mark.asyncio
async def test_unified_brain_short_circuits_tool_at_reserve_floor_and_preserves_tool_role_in_rescue(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tool_invoked = 0

    @function_tool(
        name="probe_after_slow_model",
        label="Công cụ sau lượt model chậm",
        description="Must be short-circuited when remaining time hits reserve floor",
        parameters={"type": "object", "properties": {}, "additionalProperties": False},
        risk=ToolRisk.READ_ONLY,
        execution_mode=ToolExecutionMode.PARALLEL,
        timeout_seconds=5.0,
    )
    async def _probe_tool(_args: Mapping[str, Any], _tctx: ToolContext) -> ToolResult:
        nonlocal tool_invoked
        tool_invoked += 1
        return ToolResult(content="STATUS=OK: Dữ liệu vòng 1")

    monkeypatch.setattr(ub_mod, "build_unified_brain_tools", lambda: [_probe_tool])

    class _Round1OkRound2TimeoutModel:
        def __init__(self) -> None:
            self.requests: list[ModelRequest] = []

        async def stream_turn(
            self, request: ModelRequest, cancellation: CancellationToken
        ) -> AsyncIterator[ModelChunk]:
            cancellation.raise_if_cancelled()
            self.requests.append(request)
            if len(self.requests) == 1:
                yield ModelChunk(
                    tool_calls=(ToolCall(id="tc-1", name="probe_after_slow_model", arguments={}),),
                    finish_reason="tool_calls",
                    usage=Usage(requests=1, input_tokens=80, output_tokens=20),
                )
            elif len(self.requests) == 2:
                # Hang past Round-2 tool-turn timeout so rescue synthesis triggers while messages[-1].role == "tool"
                await asyncio.sleep(2.0)
                yield ModelChunk(text_delta="never", finish_reason="stop")
            else:
                yield ModelChunk(
                    text_delta="Tổng hợp cứu hộ giữ đúng vai trò tool->assistant.",
                    finish_reason="stop",
                    usage=Usage(requests=1, input_tokens=100, output_tokens=30),
                )

    @asynccontextmanager
    async def _noop_session():
        yield None  # type: ignore[misc]

    ctx = ResearchToolContext(
        as_of_date=date(2026, 12, 23),
        principal=_principal(),
        chat_mode="GENERAL",
        session_factory=_noop_session,  # type: ignore[arg-type]
        session_ledger=FinancialZeroMemLedger(request_as_of_date=date(2026, 12, 23)),
        evidence=ResearchEvidenceLedger(),
        available_tickers=frozenset({"GEX"}),
    )

    model = _Round1OkRound2TimeoutModel()
    res = await run_unified_adaptive_turn(
        query="Phân tích GEX vòng 2 timeout sau tool",
        model=model,
        ctx=ctx,
        route_decision={"task_action": "deep_moat_thesis", "reasoning_budget_tier": "deep_4_6_steps"},
        explicit_tickers=["GEX"],
        enable_semantic_audit=False,
        overall_timeout_seconds=0.80,
    )
    assert tool_invoked == 1
    assert "Tổng hợp cứu hộ giữ đúng vai trò" in res.outcome.answer_text
    assert len(model.requests) == 3
    # Rescue request MUST fold [HARNESS_TIME_BUDGET] into the last tool message (never append bare user after tool!)
    rescue_msgs = model.requests[2].messages
    assert rescue_msgs[-1].role == "tool"
    assert "[HARNESS_TIME_BUDGET:" in str(rescue_msgs[-1].content)


@pytest.mark.asyncio
async def test_unified_brain_tool_short_circuit_protects_synthesis_reserve(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tool_ran = False

    @function_tool(
        name="never_run_at_floor",
        label="Công cụ sát sàn dự phòng",
        description="Should be short-circuited when rem_tool <= reserve floor",
        parameters={"type": "object", "properties": {}, "additionalProperties": False},
        risk=ToolRisk.READ_ONLY,
        execution_mode=ToolExecutionMode.PARALLEL,
        timeout_seconds=10.0,
    )
    async def _floor_tool(_args: Mapping[str, Any], _tctx: ToolContext) -> ToolResult:
        nonlocal tool_ran
        tool_ran = True
        await asyncio.sleep(5.0)
        return ToolResult(content="NEVER")

    monkeypatch.setattr(ub_mod, "build_unified_brain_tools", lambda: [_floor_tool])

    class _ControlledFloorModel:
        def __init__(self) -> None:
            self.requests: list[ModelRequest] = []

        async def stream_turn(
            self, request: ModelRequest, cancellation: CancellationToken
        ) -> AsyncIterator[ModelChunk]:
            cancellation.raise_if_cancelled()
            self.requests.append(request)
            if len(self.requests) == 1:
                yield ModelChunk(
                    tool_calls=(ToolCall(id="tc-floor", name="never_run_at_floor", arguments={}),),
                    finish_reason="tool_calls",
                    usage=Usage(requests=1, input_tokens=60, output_tokens=20),
                )
            else:
                yield ModelChunk(
                    text_delta="Đã bảo vệ quỹ tổng hợp thành công.",
                    finish_reason="stop",
                    usage=Usage(requests=1, input_tokens=80, output_tokens=20),
                )

    @asynccontextmanager
    async def _noop_session():
        yield None  # type: ignore[misc]

    ctx = ResearchToolContext(
        as_of_date=date(2026, 12, 23),
        principal=_principal(),
        chat_mode="GENERAL",
        session_factory=_noop_session,  # type: ignore[arg-type]
        session_ledger=FinancialZeroMemLedger(request_as_of_date=date(2026, 12, 23)),
        evidence=ResearchEvidenceLedger(),
        available_tickers=frozenset({"GEX"}),
    )

    async def _consume_budget_before_tool(_evt: dict[str, Any]) -> None:
        # With overall=0.80s, reserve=0.224s, tool_reserve_floor+0.05=0.162s;
        # sleeping 0.68s leaves ~0.12s <= 0.162s deterministically inside `_exec_one`.
        await asyncio.sleep(0.68)

    model = _ControlledFloorModel()
    t0 = time.perf_counter()
    res = await run_unified_adaptive_turn(
        query="Phân tích GEX sát ngưỡng dự phòng",
        model=model,
        ctx=ctx,
        route_decision={"task_action": "deep_moat_thesis", "reasoning_budget_tier": "deep_4_6_steps"},
        explicit_tickers=["GEX"],
        on_tool_call=_consume_budget_before_tool,
        enable_semantic_audit=False,
        overall_timeout_seconds=0.80,
    )
    elapsed = time.perf_counter() - t0
    assert elapsed < 1.5
    assert tool_ran is False
    assert res.outcome.tool_calls_count == 1
    assert len(model.requests) == 2
    assert "Bỏ qua công cụ" in str(model.requests[1].messages[-1].content)
    assert "Đã bảo vệ quỹ tổng hợp thành công" in res.outcome.answer_text


@pytest.mark.asyncio
async def test_stream_via_unified_agent_cancels_agent_task_on_early_close(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(settings, "decision_provider", "disabled")
    started_evt = asyncio.Event()
    cancelled_evt = asyncio.Event()

    class _HangingModel:
        configured = True

        async def stream_turn(
            self, request: ModelRequest, cancellation: CancellationToken
        ) -> AsyncIterator[ModelChunk]:
            started_evt.set()
            try:
                for _ in range(100):
                    cancellation.raise_if_cancelled()
                    await asyncio.sleep(0.05)
                yield ModelChunk(text_delta="never", finish_reason="stop")
            except BaseException:
                cancelled_evt.set()
                raise

    orch = ResearchChatOrchestrator(
        session=None,
        llm=_HangingModel(),
        engine_manager=None,
        brain_mode="unified_adaptive",
    )
    req = ResearchChatStreamRequest(
        query="Phân tích GEX",
        session_id="sess-cancel-1",
        ticker="GEX",
        as_of_date=date(2026, 12, 23),
        memory_mode="incognito",
    )

    gen = orch.stream_chat(req, principal=_principal())
    seen: list[str] = []
    async for ev_name, _payload in gen:
        seen.append(ev_name)
        if started_evt.is_set() or len(seen) >= 3:
            break
    # Wait briefly if model hasn't entered stream_turn yet, then close SSE stream early
    await asyncio.wait_for(started_evt.wait(), timeout=2.0)
    await gen.aclose()
    await asyncio.wait_for(cancelled_evt.wait(), timeout=1.0)
    assert cancelled_evt.is_set()


@pytest.mark.asyncio
async def test_macro_tape_sql_uses_index_friendly_ticker_predicates(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    recorded_sqls: list[tuple[str, tuple[Any, ...]]] = []

    class _FakeConn:
        async def fetch(self, sql: str, *args: Any) -> list[dict[str, Any]]:
            recorded_sqls.append((sql, args))
            return []

        async def fetchrow(self, sql: str, *args: Any) -> dict[str, Any] | None:
            recorded_sqls.append((sql, args))
            return None

    class _FakePool:
        @asynccontextmanager
        async def acquire(self) -> AsyncIterator[_FakeConn]:
            yield _FakeConn()

    reader = AsyncPGCoreMetricsReader("postgresql://unused")

    async def _fake_get_pool() -> _FakePool:
        return _FakePool()

    monkeypatch.setattr(reader, "_get_pool", _fake_get_pool)
    await reader.fetch_pit_market_and_macro_tape(date(2026, 12, 23), tickers=[" gex "])

    ticker_sqls = [
        (sql, args)
        for sql, args in recorded_sqls
        if any(tbl in sql for tbl in ("FROM market_data_daily", "FROM foreign_flow", "FROM financial_ratios"))
        and "ANY($1::text[])" in sql
    ]
    assert len(ticker_sqls) >= 3
    for sql, args in ticker_sqls:
        assert args[0] == ["GEX"]
        assert "UPPER(TRIM(ticker)) = ANY" not in sql, f"Non-sargable ticker predicate disables index: {sql}"
        assert "UPPER(TRIM(symbol)) = ANY" not in sql, f"Non-sargable symbol predicate disables index: {sql}"
