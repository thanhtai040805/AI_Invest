"""Externalized 6-Tool Read-Only Bus for `/research-chat` (`sag_agent` compatible).

Every database-backed tool opens its OWN isolated short-lived `AsyncSession` via
`ctx.session_factory()` so `sag_agent.ToolExecutionMode.PARALLEL` (`asyncio.gather`)
can run multiple tools simultaneously with zero SQLAlchemy `AsyncSession` concurrency errors.
`as_of_date` and `principal` remain strictly server-locked inside `ResearchToolContext`.
"""

from __future__ import annotations

import json
import logging
import time
from collections.abc import Mapping, Sequence
from typing import Any, Literal

from sag_agent.tools import AgentTool, ToolContext, ToolRegistry, function_tool

_logger = logging.getLogger(__name__)
from sag_agent.types import ToolExecutionMode, ToolResult, ToolRisk
from sag_api.research.calculator import CalculatorError, FinancialCalculator, FormatStyle
from sag_api.research.financial_metrics_store import (
    ALLOWED_SCREEN_METRICS,
    screen_universe_metrics,
)
from sag_api.research.kg_store import SQLAlchemyKGStore
from sag_api.research.tools.context import (
    ResearchToolContext,
    coerce_str_list,
    is_strict_int,
    safe_int,
)
from sag_api.services.reranker_client import rerank_and_grade_sections


def _require_ctx(tool_ctx: ToolContext) -> ResearchToolContext:
    data = tool_ctx.data
    if not isinstance(data, ResearchToolContext):
        raise RuntimeError("Research tool invoked without ResearchToolContext")
    return data


def _clamp_tickers(raw_tickers: Any, ctx: ResearchToolContext, *, max_count: int = 6) -> tuple[list[str], list[str]]:
    """Intersect LLM-requested tickers with PIT-authorized `available_tickers` + listed subsidiaries + ACL."""
    normalized = coerce_str_list(raw_tickers, upper=True)
    if not normalized:
        return [], []
    allowed = ctx.principal.allowed_project_ids
    authorized_scope = (
        set(ctx.available_tickers) | set(ctx.evidence.allowed_subsidiary_tickers)
        if ctx.available_tickers
        else set()
    )
    valid: list[str] = []
    unknown: list[str] = []
    seen: set[str] = set()
    for sym in normalized:
        if sym in seen:
            continue
        seen.add(sym)
        if "*" not in allowed and sym not in allowed:
            unknown.append(sym)
            continue
        if authorized_scope and sym not in authorized_scope:
            unknown.append(sym)
            continue
        valid.append(sym)
        if len(valid) >= max_count:
            break
    return valid, unknown


def _format_table_as_compact_tsv(tbl: Mapping[str, Any], *, max_rows: int = 45) -> str:
    """Compact hydrated 2D table to TSV (~50% fewer tokens than JSON) while preserving `note_ref`."""
    tid = str(tbl.get("table_id") or "")
    tk = str(tbl.get("project_id") or "")
    title = str(tbl.get("title") or "Bảng tài chính")
    status = str(tbl.get("verification_status") or "TABLE_UNVERIFIED")
    unit_raw = str(tbl.get("unit_raw") or "")
    ccy = str(tbl.get("currency") or "VND")
    pfrom = tbl.get("page_from", 1)

    lines: list[str] = [f"[TBL:{tid}] ({tk}) {title} | trang {pfrom} | {ccy} {unit_raw} | {status}".strip()]
    headers = tbl.get("headers") or []
    flat_hdrs = headers[0] if (headers and isinstance(headers[0], list)) else headers
    if flat_hdrs:
        lines.append("\t".join(str(h or "").strip() for h in flat_hdrs))

    rows = list(tbl.get("rows") or ())
    for row in rows[:max_rows]:
        if isinstance(row, Mapping):
            lbl = str(row.get("label") or "").strip()
            vals = row.get("values") or []
            cells = [lbl] + [
                "" if v is None else (f"{v:,.2f}" if isinstance(v, float) and not v.is_integer() else str(v))
                for v in vals
            ]
            lines.append("\t".join(cells))
    if len(rows) > max_rows:
        lines.append(f"... ({len(rows) - max_rows} dòng khác đã rút gọn)")
    footnotes = str(tbl.get("footnotes_text") or "").strip()
    if footnotes:
        lines.append(f"Ghi chú bảng: {footnotes[:320]}")
    return "\n".join(lines)


def _format_pct(val: Any) -> str:
    if isinstance(val, (int, float)):
        return f"{val * 100:.2f}%"
    return "-"


def _format_num(val: Any, suffix: str = "") -> str:
    if isinstance(val, (int, float)):
        return f"{val:,.2f}{suffix}"
    return "-"


# ── Tool 1: Quantitative Universe Screener (Core PG Read-Only PIT + PDF) ─────


@function_tool(
    name="screen_financial_universe",
    label="Sàng lọc cổ phiếu định lượng (Core PG PIT + BCTC)",
    description=(
        "Lọc và xếp hạng cổ phiếu trên toàn bộ danh mục PIT hợp lệ từ Core PostgreSQL (read-only) "
        "kết hợp lớp phủ BCTC PDF đã kiểm chứng. Dùng cho câu hỏi sàng lọc theo ngành, định giá "
        "(pe, pb, ev_ebitda, market_cap, fcf_yield), sinh lời (roe, roa, gross_margin, net_margin), "
        "đòn bẩy (debt_to_equity = nợ vay chịu lãi/VCSH, liabilities_to_equity = tổng nợ/VCSH), "
        "hoặc tăng trưởng (revenue_yoy, net_income_yoy, revenue_cagr_3y, cfo_to_net_income)."
    ),
    parameters={
        "type": "object",
        "properties": {
            "sectors": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Tên ngành/phân ngành tiếng Việt cần lọc (ví dụ: ['Ngân hàng'], ['Thép'], ['Bán lẻ']).",
            },
            "tickers": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Danh sách mã cụ thể cần đối chiếu định lượng (để trống nếu lọc toàn bộ).",
            },
            "filters": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "metric": {"type": "string"},
                        "op": {"type": "string", "enum": [">=", "<=", ">", "<", "=="]},
                        "value": {"type": "number"},
                    },
                    "required": ["metric", "op", "value"],
                },
                "description": (
                    "Bộ lọc định lượng. Lưu ý: các tỷ lệ phần trăm (roe, roa, gross_margin, net_margin, "
                    "revenue_yoy, net_income_yoy, fcf_yield) truyền dạng thập phân (ví dụ 15% = 0.15)."
                ),
            },
            "sort_by": {
                "type": "string",
                "description": "Chỉ tiêu sắp xếp chính (ví dụ: 'roe', 'pe', 'gross_margin').",
            },
            "sort_dir": {"type": "string", "enum": ["desc", "asc"], "default": "desc"},
            "use_default_quality_screen": {
                "type": "boolean",
                "default": False,
                "description": "Bật xếp hạng tổng hợp 4 trụ cột chất lượng khi người dùng hỏi cổ phiếu tốt/chất lượng.",
            },
            "prefer_annual": {"type": "boolean", "default": True},
            "scope": {
                "type": "string",
                "enum": ["sag_ingested", "core_universe"],
                "default": "sag_ingested",
            },
            "limit": {"type": "integer", "minimum": 1, "maximum": 20, "default": 10},
        },
        "additionalProperties": False,
    },
    risk=ToolRisk.READ_ONLY,
    execution_mode=ToolExecutionMode.PARALLEL,
    timeout_seconds=15.0,
)
async def screen_financial_universe_tool(
    arguments: Mapping[str, Any],
    tool_ctx: ToolContext,
) -> ToolResult:
    ctx = _require_ctx(tool_ctx)
    started = time.perf_counter()

    raw_sectors = coerce_str_list(arguments.get("sectors"))
    raw_tickers = coerce_str_list(arguments.get("tickers"), upper=True)
    raw_filters_in = arguments.get("filters")
    raw_filters = [
        f
        for f in (raw_filters_in if isinstance(raw_filters_in, (list, tuple)) else ())
        if isinstance(f, Mapping) and str(f.get("metric") or "") in ALLOWED_SCREEN_METRICS
    ]
    sort_by = str(arguments.get("sort_by") or "").strip() or None
    if sort_by and sort_by not in ALLOWED_SCREEN_METRICS:
        sort_by = None
    sort_dir = "asc" if str(arguments.get("sort_dir") or "desc").lower() == "asc" else "desc"
    use_quality = bool(arguments.get("use_default_quality_screen", False))
    prefer_annual = bool(arguments.get("prefer_annual", True))
    scope = "core_universe" if str(arguments.get("scope") or "") == "core_universe" else "sag_ingested"
    limit = max(1, min(20, safe_int(arguments.get("limit"), 10)))

    async with ctx.session_factory() as isolated_session:
        rows, total_matched, desc = await screen_universe_metrics(
            isolated_session,
            tenant_id=ctx.tenant_id,
            as_of_date=ctx.as_of_date,
            allowed_project_ids=ctx.principal.allowed_project_ids,
            core_reader=ctx.core_reader,
            scope=scope,
            sectors=raw_sectors or None,
            tickers=raw_tickers or None,
            filters=raw_filters or None,
            sort_by=sort_by,
            sort_dir=sort_dir,
            use_default_quality_screen=use_quality,
            prefer_annual=prefer_annual,
            limit=limit,
        )

    await ctx.evidence.register_screening(rows, desc)
    elapsed_ms = int((time.perf_counter() - started) * 1000)
    await ctx.evidence.record_tool_trace(
        {
            "tool": "screen_financial_universe",
            "duration_ms": elapsed_ms,
            "matched_count": total_matched,
            "returned_count": len(rows),
            "sectors": raw_sectors,
            "sort_by": sort_by,
        }
    )

    if not rows:
        return ToolResult(
            content=f"Không có mã nào thỏa điều kiện lọc PIT ({desc}).",
            details={"matched_count": 0, "criteria": desc},
        )

    def _fmt_bn(val: Any) -> str:
        if isinstance(val, (int, float)):
            return f"{val / 1e9:,.1f}"
        return "-"

    header = (
        "Badge\tTicker\tFY\tNgành\tP/E\tP/B\tROE\tBiên gộp\tBiên ròng\t"
        "CFO/LNST\tFCF (tỷ)\tNợ vay/VCSH\tNợ ròng/VCSH\tTổng nợ/VCSH\tTiền+ĐSTC (tỷ)\tDT YoY\tNguồn"
    )
    lines = [
        f"Kết quả sàng lọc PIT (as_of_date={ctx.as_of_date.isoformat()}): {desc} (khớp {total_matched} mã).",
        header,
    ]
    for r in rows:
        tk = str(r.get("ticker") or "")
        fy = r.get("fiscal_year") or "-"
        fq = int(r.get("fiscal_quarter") or 0)
        period_lbl = f"Q{fq}/{fy}" if fq > 0 else f"FY{fy}"
        sec = str(r.get("sector") or "-")
        lines.append(
            "\t".join(
                [
                    f"[SCR:{tk}]",
                    tk,
                    period_lbl,
                    sec,
                    _format_num(r.get("pe"), "x"),
                    _format_num(r.get("pb"), "x"),
                    _format_pct(r.get("roe")),
                    _format_pct(r.get("gross_margin")),
                    _format_pct(r.get("net_margin")),
                    _format_num(r.get("cfo_to_net_income"), "x"),
                    _fmt_bn(r.get("fcf")),
                    _format_num(r.get("debt_to_equity"), "x"),
                    _format_num(r.get("net_debt_to_equity"), "x"),
                    _format_num(r.get("liabilities_to_equity"), "x"),
                    _fmt_bn(r.get("cash_and_st_investments")),
                    _format_pct(r.get("revenue_yoy")),
                    str(r.get("source_kind") or "CORE_DB_PIT"),
                ]
            )
        )
    return ToolResult(
        content="\n".join(lines),
        details={
            "matched_count": total_matched,
            "returned_count": len(rows),
            "criteria": desc,
            "duration_ms": elapsed_ms,
            "screening_preview": [
                {
                    "ticker": str(r.get("ticker") or ""),
                    "sector": str(r.get("sector") or ""),
                    "fiscal_year": r.get("fiscal_year"),
                    "fiscal_quarter": r.get("fiscal_quarter"),
                    "pe": r.get("pe"),
                    "pb": r.get("pb"),
                    "roe": r.get("roe"),
                    "gross_margin": r.get("gross_margin"),
                    "net_margin": r.get("net_margin"),
                    "cfo_to_net_income": r.get("cfo_to_net_income"),
                    "fcf": r.get("fcf"),
                    "net_debt_to_equity": r.get("net_debt_to_equity"),
                }
                for r in rows[:6]
            ],
        },
    )


# ── Tool 2: Push-Down Disclosure Evidence Search (`search_disclosures` + legacy alias) ─

DISCLOSURE_CHUNK_CHAR_LIMIT = 2800

CANONICAL_DISCLOSURE_SLOTS: frozenset[str] = frozenset(
    {"BCTC_AUDITED", "QUARTER_NOTES", "BCTN_CORE", "BCTN_PR", "AGM_TARGETS"}
)
_SLOT_ALIASES: dict[str, tuple[str, ...]] = {
    "BCTC_AUDITED": ("BCTC_AUDITED",),
    "BCTC": ("BCTC_AUDITED",),
    "AUDITED_FS": ("BCTC_AUDITED",),
    "QUARTER_NOTES": ("QUARTER_NOTES",),
    "LATEST_QUARTER": ("QUARTER_NOTES",),
    "QUARTER": ("QUARTER_NOTES",),
    "BCTN_CORE": ("BCTN_CORE",),
    "BCTN_PR": ("BCTN_PR",),
    "BCTN": ("BCTN_CORE", "BCTN_PR"),
    "ANNUAL_REPORT": ("BCTN_CORE", "BCTN_PR"),
    "AGM_TARGETS": ("AGM_TARGETS",),
    "AGM": ("AGM_TARGETS",),
    "DHDCD": ("AGM_TARGETS",),
}


def format_cross_ref_origin_tag(*, sec_ticker: str, target_tickers: Sequence[str]) -> str:
    """Build an unmistakable subject-isolation warning banner for CROSS_REF disclosures."""
    ext_tk = (sec_ticker or "EXTERNAL").strip().upper()
    tgt_txt = ", ".join(t.strip().upper() for t in target_tickers if t and t.strip()) or "mã mục tiêu"
    return (
        f"CROSS_REF — BÁO CÁO CỦA ĐƠN VỊ BÊN NGOÀI {ext_tk} NHẮC TỚI {tgt_txt}; "
        f"KHÔNG PHẢI TÀI SẢN/BCTC CỦA {tgt_txt}"
    )


def normalize_disclosure_slots(raw_slots: Any) -> list[str]:
    """Expand disclosure slot/doc_type filters into canonical Qdrant `sub_doc_slot` values (fail-closed)."""
    if not raw_slots:
        return []
    if isinstance(raw_slots, str):
        items = [raw_slots]
    elif isinstance(raw_slots, (list, tuple, set, frozenset)):
        items = list(raw_slots)
    else:
        raise ValueError("`sub_doc_slots` phải là mảng chuỗi hợp lệ.")
    expanded: list[str] = []
    for raw in items:
        key = str(raw or "").strip().upper()
        if not key:
            continue
        mapped = _SLOT_ALIASES.get(key)
        if mapped is None:
            valid_txt = ", ".join(sorted(CANONICAL_DISCLOSURE_SLOTS))
            raise ValueError(f"Loại tài liệu `{raw}` không hợp lệ. Chỉ chấp nhận: {valid_txt}.")
        for s in mapped:
            if s not in expanded:
                expanded.append(s)
    return expanded


async def _execute_disclosure_search(
    *,
    tool_name: str,
    ctx: ResearchToolContext,
    raw_tickers: Any,
    dense_queries: list[str],
    vas_terms: list[str],
    slots_filter: list[str],
    years_filter: list[int],
    quarters_filter: list[int],
    include_cross_ref: bool,
    top_k: int,
) -> ToolResult:
    from sag_api.research.chat_orchestrator import SAGRetrieverAdapter

    started = time.perf_counter()
    combined_queries = list(dict.fromkeys([*dense_queries, *vas_terms]))
    if not combined_queries:
        raise ValueError("Cần ít nhất câu hỏi truy vấn (`question`) hoặc thuật ngữ kế toán (`vas_terms`).")

    target_tickers, unknown_tks = _clamp_tickers(raw_tickers or [], ctx, max_count=6)
    if unknown_tks:
        async with ctx.evidence.lock:
            for u in unknown_tks:
                if u not in ctx.evidence.unknown_requested_tickers:
                    ctx.evidence.unknown_requested_tickers.append(u)

    if not target_tickers:
        if raw_tickers and unknown_tks:
            return ToolResult(
                content=(
                    f"STATUS=NOT_FOUND: Không có tài liệu BCTC PIT hợp lệ cho mã {', '.join(unknown_tks)} "
                    f"tại as_of_date={ctx.as_of_date.isoformat()}."
                ),
                details={
                    "status": "NOT_FOUND",
                    "crag_grade": "INCORRECT",
                    "returned_count": 0,
                    "unknown_tickers": unknown_tks,
                },
            )
        target_tickers = sorted(ctx.available_tickers)[:6]

    if not target_tickers:
        return ToolResult(
            content="STATUS=NOT_FOUND: Không có mã chứng khoán nào khả dụng trong phạm vi tài liệu của tổ chức.",
            details={"status": "NOT_FOUND", "crag_grade": "INCORRECT", "returned_count": 0},
        )

    recall_k = min(28, max(12, top_k * 3))
    raw_sections: list[Any] = []
    collected_blocks: dict[str, list[Any]] = {}
    hippo_hops = 0
    avail_cov: dict[str, list[str]] = {}
    degraded = False

    async with ctx.session_factory() as isolated_session:
        if ctx.retriever_override is not None:
            res = await ctx.retriever_override.retrieve(
                query=" | ".join(combined_queries),
                tickers=target_tickers,
                as_of_date=ctx.as_of_date,
                top_k=recall_k,
            )
            raw_sections.extend(res.sections)
            hippo_hops += int(res.hipporag_hops or 0)
            for vid, blks in (res.canonical_blocks or {}).items():
                collected_blocks.setdefault(str(vid), list(blks))
            hippo_hops += int(res.hipporag_hops or 0)
            if slots_filter:
                slot_set = set(slots_filter)
                raw_sections = [s for s in raw_sections if str(s.sub_doc_slot or "").upper() in slot_set]
            if years_filter:
                yr_set = set(years_filter)
                raw_sections = [s for s in raw_sections if s.fiscal_year in yr_set]
            if quarters_filter:
                q_set = set(quarters_filter)
                raw_sections = [s for s in raw_sections if s.fiscal_quarter in q_set]
        else:
            adapter = SAGRetrieverAdapter(isolated_session, engine_manager=ctx.engine_manager)
            res, disc_stats = await adapter.retrieve_disclosures(
                dense_queries=dense_queries,
                vas_terms=vas_terms,
                tickers=target_tickers,
                as_of_date=ctx.as_of_date,
                top_k=recall_k,
                principal=ctx.principal,
                sub_doc_slots=slots_filter or None,
                fiscal_years=years_filter or None,
                fiscal_quarters=quarters_filter or None,
                load_canonical_blocks=False,
            )
            raw_sections.extend(res.sections)
            hippo_hops += int(res.hipporag_hops or 0)
            for vid, blks in (res.canonical_blocks or {}).items():
                collected_blocks.setdefault(str(vid), list(blks))
            avail_cov = dict(disc_stats.get("available_coverage") or {})
            degraded = bool(disc_stats.get("degraded"))

            if include_cross_ref:
                xref_res = await adapter.retrieve_cross_ref(
                    query=dense_queries[0] if dense_queries else vas_terms[0],
                    target_tickers=target_tickers,
                    exclude_tickers=target_tickers,
                    as_of_date=ctx.as_of_date,
                    top_k=max(3, top_k // 2),
                    principal=ctx.principal,
                    load_canonical_blocks=False,
                )
                raw_sections.extend(xref_res.sections)
                for vid, blks in (xref_res.canonical_blocks or {}).items():
                    collected_blocks.setdefault(str(vid), list(blks))

    if not raw_sections:
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        await ctx.evidence.record_tool_trace(
            {
                "tool": tool_name,
                "duration_ms": elapsed_ms,
                "tickers": target_tickers,
                "queries": combined_queries,
                "sub_doc_slots": slots_filter,
                "fiscal_years": years_filter,
                "fiscal_quarters": quarters_filter,
                "recall_count": 0,
                "returned_count": 0,
                "status": "NOT_FOUND",
                "degraded": degraded,
            }
        )
        flt_desc_parts: list[str] = []
        if slots_filter:
            flt_desc_parts.append(f"sub_doc_slots={slots_filter}")
        if years_filter:
            flt_desc_parts.append(f"fiscal_years={years_filter}")
        if quarters_filter:
            flt_desc_parts.append(f"fiscal_quarters={quarters_filter}")
        flt_txt = f" khớp bộ lọc ({', '.join(flt_desc_parts)})" if flt_desc_parts else ""
        cov_lines = [f"{tk}: {', '.join(vals)}" for tk, vals in avail_cov.items() if vals]
        cov_txt = f" Các tài liệu đã công bố trong PIT: {'; '.join(cov_lines)}." if cov_lines else ""
        return ToolResult(
            content=(
                f"STATUS=NOT_FOUND: Không tìm thấy đoạn thuyết minh/tài liệu nào cho {', '.join(target_tickers)}"
                f"{flt_txt} tại PIT {ctx.as_of_date.isoformat()}.{cov_txt}"
            ),
            details={
                "status": "NOT_FOUND",
                "crag_grade": "INCORRECT",
                "returned_count": 0,
                "recall_count": 0,
                "duration_ms": elapsed_ms,
                "available_coverage": avail_cov,
                "degraded": degraded,
            },
        )

    from sag_api.research.epistemic_foundation import (
        is_cover_page_slogan_noise,
        is_unaligned_chart_dump_noise,
        normalize_vn_interim_ytd_ocr,
        scrub_fused_ballot_fragments,
    )

    cleaned_raw_sections: list[Any] = []
    for s_obj in raw_sections:
        raw_c = str(getattr(s_obj, "content", "") or "")
        if is_cover_page_slogan_noise(raw_c) or is_unaligned_chart_dump_noise(raw_c):
            continue
        scrubbed_c = scrub_fused_ballot_fragments(raw_c)
        scrubbed_c = normalize_vn_interim_ytd_ocr(
            scrubbed_c,
            fiscal_year=getattr(s_obj, "fiscal_year", None),
            fiscal_quarter=getattr(s_obj, "fiscal_quarter", None),
        )
        if scrubbed_c != raw_c:
            try:
                s_obj.content = scrubbed_c
            except Exception:  # noqa: BLE001
                pass
        cleaned_raw_sections.append(s_obj)
    raw_sections = cleaned_raw_sections

    rerank_query = dense_queries[0] if dense_queries else " ".join(vas_terms)
    rerank_out = await rerank_and_grade_sections(
        rerank_query,
        raw_sections,
        top_k=top_k,
        target_tickers=target_tickers,
        protect_table_cards=True,
        min_table_cards=1,
        protect_ppr_bridges=True,
        min_ppr_bridges=2,
        reranker=ctx.reranker,
    )

    dedup_recorded_queries = list(dict.fromkeys(q.strip() for q in (dense_queries or vas_terms) if q and q.strip()))
    assigned = await ctx.evidence.register_sections(
        rerank_out.sections,
        canonical_blocks=collected_blocks,
        crag_grade=rerank_out.crag_grade,
        reranker_provider=rerank_out.reranker_provider,
        reranker_model=rerank_out.reranker_model,
        queries=dedup_recorded_queries,
        hipporag_hops=hippo_hops,
    )
    elapsed_ms = int((time.perf_counter() - started) * 1000)
    await ctx.evidence.record_tool_trace(
        {
            "tool": tool_name,
            "duration_ms": elapsed_ms,
            "tickers": target_tickers,
            "queries": combined_queries,
            "sub_doc_slots": slots_filter,
            "fiscal_years": years_filter,
            "fiscal_quarters": quarters_filter,
            "recall_count": len(raw_sections),
            "returned_count": len(assigned),
            "crag_grade": rerank_out.crag_grade,
            "reranker_used": rerank_out.reranker_used,
            "domain_term_coverage": rerank_out.domain_term_coverage,
            "degraded": degraded,
        }
    )

    if not assigned:
        return ToolResult(
            content=(
                f"STATUS=NOT_FOUND | CRAG_GRADE=INCORRECT ({rerank_out.crag_reason}). Không tìm thấy đoạn văn bản "
                f"phù hợp cho {', '.join(target_tickers)}."
            ),
            details={"status": "NOT_FOUND", "crag_grade": "INCORRECT", "returned_count": 0},
        )

    table_hints: list[str] = []
    deg_tag = " | DEGRADED=PG_FALLBACK" if degraded else ""
    lines = [
        f"STATUS=OK | CRAG_GRADE={rerank_out.crag_grade} ({rerank_out.crag_reason}) | "
        f"domain_cov={rerank_out.domain_term_coverage:.2f} | "
        f"reranker={rerank_out.reranker_model or 'hybrid_rrf'}{deg_tag} | {len(assigned)} đoạn:"
    ]
    selected_documents: list[dict[str, Any]] = []
    for cid, sec in assigned:
        tid = getattr(sec, "table_id", None)
        if tid and str(tid) not in table_hints:
            table_hints.append(str(tid))
        origin = str(getattr(sec, "evidence_origin", "PRIMARY") or "PRIMARY")
        tk = str(getattr(sec, "ticker", "") or "")
        origin_disp = (
            format_cross_ref_origin_tag(sec_ticker=tk, target_tickers=target_tickers)
            if origin.upper() == "CROSS_REF"
            else origin
        )
        slot = str(getattr(sec, "sub_doc_slot", "") or "")
        fy = getattr(sec, "fiscal_year", None)
        fq = getattr(sec, "fiscal_quarter", None)
        period_tag = f" | Q{fq}/{fy}" if (fy and fq and fq > 0) else (f" | FY{fy}" if fy else "")
        page = getattr(sec, "page_from", 1)
        pub = getattr(sec, "published_date", "")
        heading = str(getattr(sec, "heading", "") or "").strip()
        body = str(getattr(sec, "content", "") or "").strip()[:DISCLOSURE_CHUNK_CHAR_LIMIT]
        tbl_tag = f" | table_id={tid}" if tid else ""
        sec_hops = int(getattr(sec, "hipporag_hops", 0) or 0)
        ppr_tag = f" | CẦU NỐI LAN TRUYỀN XUYÊN TÀI LIỆU (hop={sec_hops})" if sec_hops >= 1 else ""
        lines.append(
            f"[{cid}] ({tk} | {origin_disp} | {slot}{period_tag} | trang {page} | pub={pub}{tbl_tag}{ppr_tag}) {heading}\n{body}"
        )
        selected_documents.append(
            {
                "citation_id": cid,
                "ticker": tk,
                "sub_doc_slot": slot,
                "page": int(page or 1),
                "fiscal_year": fy,
                "fiscal_quarter": fq,
                "heading": heading[:120],
                "score": round(float(getattr(sec, "score", 0.0) or 0.0), 3),
                "evidence_origin": origin,
                "table_id": str(tid) if tid else None,
                "hipporag_hops": sec_hops,
            }
        )

    if table_hints:
        lines.append(
            f"\nGợi ý bảng cấu trúc liên quan (có thể gọi `hydrate_financial_tables`): {', '.join(table_hints[:6])}"
        )
    return ToolResult(
        content="\n\n".join(lines),
        details={
            "status": "OK",
            "crag_grade": rerank_out.crag_grade,
            "crag_reason": rerank_out.crag_reason,
            "reranker_model": rerank_out.reranker_model,
            "reranker_used": rerank_out.reranker_used,
            "recall_count": len(raw_sections),
            "returned_count": len(assigned),
            "duration_ms": elapsed_ms,
            "tickers": target_tickers,
            "queries": combined_queries,
            "table_hints": table_hints,
            "selected_documents": selected_documents,
            "degraded": degraded,
        },
    )


@function_tool(
    name="search_disclosures",
    label="Tra cứu Thuyết minh BCTC, BCTN & ĐHĐCĐ (bộ lọc đẩy xuống Qdrant)",
    description=(
        "Truy vấn đoạn thuyết minh, chính sách kế toán, cơ cấu nợ xấu/danh mục tự doanh/tồn kho dự án, BCTN và "
        "tài liệu ĐHĐCĐ (khóa sổ PIT). Bộ lọc `sub_doc_slots`, `fiscal_year`, `fiscal_quarter` được đẩy thẳng "
        "xuống Qdrant (KHÔNG tự ý trả nhầm năm/quý khác; nếu trống trả `STATUS=NOT_FOUND` kèm danh sách kỳ sẵn có). "
        "Không dùng tool này để lấy số tổng doanh thu/lợi nhuận/ROE — hãy dùng `get_financial_statements` hoặc "
        "`get_sector_kpis` cho số liệu định lượng."
    ),
    parameters={
        "type": "object",
        "properties": {
            "tickers": {
                "type": "array",
                "items": {"type": "string"},
                "description": "1..6 mã cổ phiếu mục tiêu.",
            },
            "question": {
                "type": "string",
                "description": "Câu hỏi ngữ nghĩa đầy đủ chủ thể + niên độ cần giải thích từ thuyết minh/tài liệu.",
            },
            "vas_terms": {
                "type": "array",
                "items": {"type": "string"},
                "minItems": 1,
                "maxItems": 5,
                "description": (
                    "1-5 cụm thuật ngữ chuẩn VAS TT200/TT49/TT210 hoặc mã thuyết minh "
                    "(vd: 'nợ nhóm 3', 'dự phòng rủi ro tín dụng', 'vốn khả dụng', 'V.06')."
                ),
            },
            "sub_doc_slots": {
                "type": "array",
                "items": {
                    "type": "string",
                    "enum": ["BCTC_AUDITED", "QUARTER_NOTES", "BCTN_CORE", "BCTN_PR", "AGM_TARGETS"],
                },
                "description": "Tùy chọn khóa cứng loại tài liệu trong Qdrant.",
            },
            "fiscal_year": {"type": "integer", "description": "Tùy chọn khóa cứng năm tài chính (vd: 2025, 2026)."},
            "fiscal_quarter": {
                "type": "integer",
                "minimum": 0,
                "maximum": 4,
                "description": "Tùy chọn khóa cứng quý tài chính (0 = cả năm, 1..4 = Quý 1..4).",
            },
            "include_cross_ref": {
                "type": "boolean",
                "default": False,
                "description": "Bật tìm kiếm chéo từ tài liệu đối tác/đối thủ nhắc tới mã mục tiêu.",
            },
            "top_k": {"type": "integer", "minimum": 3, "maximum": 12, "default": 6},
        },
        "required": ["question", "vas_terms"],
        "additionalProperties": False,
    },
    risk=ToolRisk.READ_ONLY,
    execution_mode=ToolExecutionMode.PARALLEL,
    timeout_seconds=25.0,
)
async def search_disclosures_tool(
    arguments: Mapping[str, Any],
    tool_ctx: ToolContext,
) -> ToolResult:
    ctx = _require_ctx(tool_ctx)
    question = str(arguments.get("question") or "").strip()
    vas_terms = coerce_str_list(arguments.get("vas_terms"))[:5]
    raw_slots = arguments.get("sub_doc_slots") or arguments.get("doc_types")
    slots = normalize_disclosure_slots(raw_slots)
    fy = arguments.get("fiscal_year")
    fq = arguments.get("fiscal_quarter")
    return await _execute_disclosure_search(
        tool_name="search_disclosures",
        ctx=ctx,
        raw_tickers=arguments.get("tickers"),
        dense_queries=[question] if question else [],
        vas_terms=vas_terms,
        slots_filter=slots,
        years_filter=[int(fy)] if is_strict_int(fy) else [],
        quarters_filter=[int(fq)] if is_strict_int(fq) else [],
        include_cross_ref=bool(arguments.get("include_cross_ref", False)),
        top_k=max(3, min(12, safe_int(arguments.get("top_k"), 6))),
    )


@function_tool(
    name="search_corporate_filings",
    label="Tra cứu BCTC, Thuyết minh, BCTN & ĐHĐCĐ (Hybrid + Rerank + CRAG)",
    description=(
        "Tìm kiếm đoạn văn bản gốc và thẻ bảng trong BCTC kiểm toán, Thuyết minh, BCTN, Nghị quyết ĐHĐCĐ "
        "(khóa sổ PIT) với truy vấn 2 thanh ghi `bm25_vas_queries` + `dense_semantic_queries` và bộ lọc đẩy xuống."
    ),
    parameters={
        "type": "object",
        "properties": {
            "bm25_vas_queries": {
                "type": "array",
                "items": {"type": "string"},
                "minItems": 1,
                "maxItems": 5,
                "description": "1-5 cụm từ khóa kế toán chuẩn VAS/TT200/TT49/TT210 hoặc mã thuyết minh (ví dụ 'V.20').",
            },
            "dense_semantic_queries": {
                "type": "array",
                "items": {"type": "string"},
                "minItems": 1,
                "maxItems": 3,
                "description": "1-3 câu truy vấn ngữ nghĩa độc lập, đã giải đại từ và ghi rõ mã cổ phiếu + niên độ.",
            },
            "tickers": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Danh sách mã mục tiêu (1..6 mã). Để trống nếu tìm trên toàn bộ danh mục.",
            },
            "sub_doc_slots": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Tùy chọn lọc loại tài liệu (BCTC_AUDITED, BCTN_CORE, AGM_TARGETS, QUARTER_NOTES).",
            },
            "fiscal_years": {
                "type": "array",
                "items": {"type": "integer"},
                "description": "Tùy chọn lọc năm tài chính cụ thể (ví dụ [2024, 2025]).",
            },
            "fiscal_quarters": {
                "type": "array",
                "items": {"type": "integer"},
                "description": "Tùy chọn lọc quý tài chính (0 = năm, 1..4 = Q1..Q4).",
            },
            "include_cross_ref": {
                "type": "boolean",
                "default": False,
                "description": "Bật tìm kiếm chéo từ BCTC của đối tác/đối thủ nhắc tới mã mục tiêu.",
            },
            "top_k": {"type": "integer", "minimum": 3, "maximum": 12, "default": 6},
        },
        "required": ["bm25_vas_queries", "dense_semantic_queries"],
        "additionalProperties": False,
    },
    risk=ToolRisk.READ_ONLY,
    execution_mode=ToolExecutionMode.PARALLEL,
    timeout_seconds=25.0,
)
async def search_corporate_filings_tool(
    arguments: Mapping[str, Any],
    tool_ctx: ToolContext,
) -> ToolResult:
    ctx = _require_ctx(tool_ctx)
    bm25_qs = coerce_str_list(arguments.get("bm25_vas_queries"))[:5]
    dense_qs = coerce_str_list(arguments.get("dense_semantic_queries"))[:3]
    slots = normalize_disclosure_slots(arguments.get("sub_doc_slots"))
    raw_years = arguments.get("fiscal_years")
    years = (
        [int(raw_years)]
        if is_strict_int(raw_years)
        else [int(y) for y in (raw_years if isinstance(raw_years, (list, tuple)) else ()) if is_strict_int(y)]
    )
    raw_quarters = arguments.get("fiscal_quarters")
    quarters = (
        [int(raw_quarters)]
        if is_strict_int(raw_quarters)
        else [int(q) for q in (raw_quarters if isinstance(raw_quarters, (list, tuple)) else ()) if is_strict_int(q)]
    )
    return await _execute_disclosure_search(
        tool_name="search_corporate_filings",
        ctx=ctx,
        raw_tickers=arguments.get("tickers"),
        dense_queries=dense_qs,
        vas_terms=bm25_qs,
        slots_filter=slots,
        years_filter=years,
        quarters_filter=quarters,
        include_cross_ref=bool(arguments.get("include_cross_ref", False)),
        top_k=max(3, min(12, safe_int(arguments.get("top_k"), 6))),
    )


# ── Tool 3: Hydrate 2D Verified Financial Tables (Preserves Note Refs V.xx) ──


@function_tool(
    name="hydrate_financial_tables",
    label="Nạp ma trận bảng tài chính 2D (giữ nguyên mã Thuyết minh V.xx)",
    description=(
        "Nạp toàn bộ dòng và cột của bảng tài chính đã bóc tách (CĐKT, KQKD, LCTT, Thuyết minh) khóa sổ PIT, "
        "kèm trạng thái VERIFIED/TABLE_UNVERIFIED và giữ nguyên cột mã Thuyết minh (V.01, V.20...) để nhảy "
        "tiếp sang đọc thuyết minh chi tiết."
    ),
    parameters={
        "type": "object",
        "properties": {
            "table_ids": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Danh sách `table_id` lấy được từ `search_corporate_filings`.",
            },
            "tickers": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Danh sách mã cổ phiếu cần lấy bảng tài chính chính (1..6 mã).",
            },
            "statement_kind": {
                "type": "string",
                "enum": ["BS", "IS", "CF", "NOTES", "ALL"],
                "default": "ALL",
            },
            "fiscal_year": {"type": "integer", "description": "Tùy chọn lọc theo năm tài chính."},
            "fiscal_quarter": {
                "type": "integer",
                "minimum": 0,
                "maximum": 4,
                "description": "Tùy chọn lọc theo quý tài chính (0 = cả năm, 1..4 = Quý 1..4).",
            },
            "sub_doc_slot": {
                "type": "string",
                "description": "Tùy chọn lọc slot tài liệu (BCTC_AUDITED, QUARTER_NOTES, AGM_TARGETS, BCTN_CORE).",
            },
        },
        "additionalProperties": False,
    },
    risk=ToolRisk.READ_ONLY,
    execution_mode=ToolExecutionMode.PARALLEL,
    timeout_seconds=12.0,
)
async def hydrate_financial_tables_tool(
    arguments: Mapping[str, Any],
    tool_ctx: ToolContext,
) -> ToolResult:
    from sag_api.research.chat_orchestrator import SQLAlchemyTableStore

    ctx = _require_ctx(tool_ctx)
    started = time.perf_counter()

    table_ids = coerce_str_list(arguments.get("table_ids"))[:12]
    target_tickers, _unknown = _clamp_tickers(arguments.get("tickers") or [], ctx, max_count=6)
    stmt_kind = str(arguments.get("statement_kind") or "ALL").strip().upper()
    fiscal_year = arguments.get("fiscal_year")
    fy_filter = int(fiscal_year) if is_strict_int(fiscal_year) else None
    fiscal_quarter = arguments.get("fiscal_quarter")
    fq_filter = int(fiscal_quarter) if is_strict_int(fiscal_quarter) else None
    slot_raw = str(arguments.get("sub_doc_slot") or "").strip().upper() or None

    if not table_ids and not target_tickers:
        return ToolResult(content="Cần truyền ít nhất `table_ids` hoặc `tickers` để nạp bảng tài chính.")

    async with ctx.session_factory() as isolated_session:
        store = ctx.table_store_override or SQLAlchemyTableStore(isolated_session)
        fetch_limit = 40 if (not table_ids and stmt_kind != "ALL") else None
        tables = await store.get_tables(
            table_ids=table_ids,
            tickers=target_tickers,
            as_of_date=ctx.as_of_date,
            tenant_id=ctx.tenant_id,
            fiscal_year=fy_filter,
            fiscal_quarter=fq_filter,
            sub_doc_slot=slot_raw,
            limit=fetch_limit,
        )

    if fy_filter is not None:
        tables = [
            t
            for t in tables
            if t.get("fiscal_year") in (None, fy_filter)
            and (
                t.get("fiscal_year") == fy_filter
                or str(fy_filter) in str(t.get("title") or "")
                or any(str(fy_filter) in str(h) for h in (t.get("headers") or ()))
            )
        ]
    if fq_filter is not None:
        tables = [t for t in tables if t.get("fiscal_quarter") == fq_filter]

    if stmt_kind != "ALL":
        kind_kw = {
            "BS": ("cân đối", "tài sản", "nguồn vốn", "balance sheet", "tình hình tài chính"),
            "IS": ("kết quả", "doanh thu", "lợi nhuận", "income statement", "thu nhập"),
            "CF": ("lưu chuyển", "tiền tệ", "cash flow"),
            "NOTES": ("thuyết minh", "chi tiết", "notes"),
        }.get(stmt_kind, ())
        if kind_kw:
            kind_matched = [t for t in tables if any(kw in str(t.get("title") or "").lower() for kw in kind_kw)]
            if kind_matched:
                tables = kind_matched

    registered = await ctx.evidence.register_tables(tables[:6])
    elapsed_ms = int((time.perf_counter() - started) * 1000)
    await ctx.evidence.record_tool_trace(
        {
            "tool": "hydrate_financial_tables",
            "duration_ms": elapsed_ms,
            "tickers": target_tickers,
            "fiscal_year": fy_filter,
            "fiscal_quarter": fq_filter,
            "returned_count": len(registered),
        }
    )

    if not registered:
        return ToolResult(
            content="STATUS=NOT_FOUND: Không tìm thấy bảng tài chính PIT hợp lệ khớp bộ lọc yêu cầu.",
            details={"status": "NOT_FOUND", "returned_count": 0, "duration_ms": elapsed_ms, "table_ids": []},
        )

    blocks = [_format_table_as_compact_tsv(tbl) for tbl in registered]
    return ToolResult(
        content="\n\n".join(blocks),
        details={
            "returned_count": len(registered),
            "duration_ms": elapsed_ms,
            "table_ids": [t["table_id"] for t in registered],
            "hydrated_tables": [
                {
                    "table_id": str(t.get("table_id") or ""),
                    "ticker": str(t.get("project_id") or ""),
                    "title": str(t.get("title") or "Bảng tài chính")[:100],
                    "sub_doc_slot": str(t.get("sub_doc_slot") or ""),
                    "page": int(t.get("page_from") or 0),
                    "verification_status": str(t.get("verification_status") or "TABLE_UNVERIFIED"),
                    "rows_count": len(t.get("rows") or ()),
                    "unit_raw": str(t.get("unit_raw") or ""),
                }
                for t in registered
            ],
        },
    )


# ── Tool 4: 3-Layer PIT Knowledge Graph Query ────────────────────────────────


@function_tool(
    name="query_knowledge_graph",
    label="Truy vấn Đồ thị Tri thức 3 tầng (Vĩ mô, Chuỗi giá trị, Đối thủ)",
    description=(
        "Truy vấn đồ thị tri thức khóa sổ PIT gồm 3 tầng: MACRO (độ nhạy tỷ giá/lãi suất/hàng hóa đã kiểm định "
        "HAC+FDR và đối chiếu thuyết minh kiểm toán), VALUE_CHAIN (nhà cung cấp/khách hàng/liên kết ngành), "
        "và TRUE_PEER (đối thủ thực chất). Dùng theo danh sách mã `tickers` hoặc theo yếu tố vĩ mô `macro_factor`."
    ),
    parameters={
        "type": "object",
        "properties": {
            "tickers": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Mã cổ phiếu cần tra cứu chuỗi giá trị, đối thủ và độ nhạy vĩ mô.",
            },
            "macro_factor": {
                "type": "string",
                "description": (
                    "Tên yếu tố vĩ mô cần tìm danh sách cổ phiếu nhạy cảm (ví dụ 'usd_vnd', 'interest_rate', 'brent')."
                ),
            },
            "direction": {
                "type": "string",
                "enum": ["any", "positive", "negative"],
                "default": "any",
            },
            "limit": {"type": "integer", "minimum": 1, "maximum": 20, "default": 10},
        },
        "additionalProperties": False,
    },
    risk=ToolRisk.READ_ONLY,
    execution_mode=ToolExecutionMode.PARALLEL,
    timeout_seconds=12.0,
)
async def query_knowledge_graph_tool(
    arguments: Mapping[str, Any],
    tool_ctx: ToolContext,
) -> ToolResult:
    ctx = _require_ctx(tool_ctx)
    started = time.perf_counter()

    if not ctx.enable_kg:
        return ToolResult(content="Đồ thị Tri thức (KG) đang tắt trong cấu hình phiên hiện tại.")

    target_tickers, _unknown = _clamp_tickers(arguments.get("tickers") or [], ctx, max_count=6)
    macro_factor = str(arguments.get("macro_factor") or "").strip()
    direction_str = str(arguments.get("direction") or "any").strip().lower()
    direction_filter = 1 if direction_str == "positive" else (-1 if direction_str == "negative" else None)
    limit = max(1, min(20, safe_int(arguments.get("limit"), 10)))

    allowed_scope = ctx.available_tickers or ctx.principal.allowed_project_ids
    new_hops: list[dict[str, Any]] = []
    lines: list[str] = []

    async with ctx.session_factory() as isolated_session:
        store = ctx.kg_store_override or SQLAlchemyKGStore(isolated_session)

        from sag_api.research.market_pulse import (
            _MACRO_LABEL_VI,
            _canonical_corp_entity_key,
            clean_corp_display_label,
            is_kg_subheader_noise_label,
        )

        for tk in target_tickers:
            sub = await store.get_subgraph_for_ticker(tk, ctx.as_of_date)
            node_lookup: dict[str, tuple[str, str]] = {}
            for nd in sub.get("nodes") or ():
                if isinstance(nd, Mapping) and nd.get("node_id"):
                    nid_s = str(nd["node_id"])
                    node_lookup[nid_s] = (str(nd.get("label") or nid_s), str(nd.get("ticker") or "").strip().upper())

            def _fmt_kg_endpoint(
                nid_raw: str,
                *,
                pct_opt: float | None = None,
                n_lookup: Mapping[str, tuple[str, str]] = node_lookup,
            ) -> str:
                lbl_h, n_tk = n_lookup.get(nid_raw, ("", ""))
                if nid_raw.upper().startswith("TICKER:"):
                    sym_c = n_tk or nid_raw.split(":", 1)[1].strip().upper()
                    base = f"TICKER:{sym_c} ({lbl_h})" if lbl_h and lbl_h.upper() != sym_c else f"TICKER:{sym_c}"
                elif nid_raw.upper().startswith("MACRO:"):
                    m_key = nid_raw.split(":", 1)[1]
                    m_vi = _MACRO_LABEL_VI.get(m_key, lbl_h or m_key)
                    base = f"MACRO:{m_key} ({m_vi})" if m_vi != m_key else nid_raw
                else:
                    base = clean_corp_display_label(lbl_h or nid_raw)
                if pct_opt is not None:
                    return f"{base} (sở hữu {pct_opt:.2f}%)"
                return base

            raw_edges = list(sub.get("edges") or ())
            tk_nid_cur = f"TICKER:{tk}"
            related_group_codes: set[str] = set()
            for e_rel in raw_edges:
                rel_t = str(e_rel.get("relation_type") or "")
                if rel_t in {"OWNS_SUBSIDIARY", "ASSOCIATE_OF", "CREDITOR_OF", "RELATED_PARTY_GROUP"}:
                    s_r = str(e_rel.get("src_node_id") or "")
                    d_r = str(e_rel.get("dst_node_id") or "")
                    if s_r == tk_nid_cur or d_r == tk_nid_cur:
                        other_nid = d_r if s_r == tk_nid_cur else s_r
                        _, other_tk_sym = node_lookup.get(other_nid, ("", ""))
                        code_rel = other_tk_sym or (
                            other_nid.split(":", 1)[1].strip().upper()
                            if other_nid.upper().startswith("TICKER:")
                            else ""
                        )
                        if code_rel:
                            related_group_codes.add(code_rel.upper())

            by_layer: dict[str, list[dict[str, Any]]] = {"VALUE_CHAIN": [], "TRUE_PEER": [], "MACRO": []}
            seen_vc_keys: set[str] = set()
            for e_item in raw_edges:
                l_raw = str(e_item.get("layer") or "VALUE_CHAIN")
                l_key = l_raw if l_raw in by_layer else "VALUE_CHAIN"
                s_nid = str(e_item.get("src_node_id") or "")
                d_nid = str(e_item.get("dst_node_id") or "")
                if l_key == "TRUE_PEER":
                    other_peer_nid = d_nid if s_nid == tk_nid_cur else s_nid
                    _, peer_tk_sym = node_lookup.get(other_peer_nid, ("", ""))
                    peer_code = peer_tk_sym or (
                        other_peer_nid.split(":", 1)[1].strip().upper()
                        if other_peer_nid.upper().startswith("TICKER:")
                        else ""
                    )
                    if peer_code.upper() in related_group_codes or peer_code.upper() == tk:
                        continue
                elif l_key == "VALUE_CHAIN":
                    if d_nid == tk_nid_cur and s_nid == tk_nid_cur:
                        continue
                    dst_lbl_h = node_lookup.get(d_nid, (d_nid, ""))[0]
                    if is_kg_subheader_noise_label(dst_lbl_h):
                        continue
                    dedup_k = f"{e_item.get('relation_type')}:{_canonical_corp_entity_key(dst_lbl_h)}"
                    if dedup_k in seen_vc_keys:
                        continue
                    seen_vc_keys.add(dedup_k)
                by_layer[l_key].append(e_item)

            def _vc_rank_key(
                edge_row: Mapping[str, Any],
                *,
                _n_lookup: Mapping[str, tuple[str, str]] = node_lookup,
            ) -> tuple[int, int, float]:
                d_raw = str(edge_row.get("dst_node_id") or "")
                d_lbl, d_tk = _n_lookup.get(d_raw, (d_raw, ""))
                ckey = _canonical_corp_entity_key(d_lbl)
                is_reg_branch = int(
                    any(kw in ckey for kw in ("mientrung", "miennam", "mienbac", "chinhanh", "hanoi", "danang"))
                )
                ev_m = edge_row.get("evidence_json") if isinstance(edge_row.get("evidence_json"), Mapping) else {}
                pct_m = ev_m.get("ownership_pct")
                is_strategic = (
                    0
                    if (
                        bool(d_tk)
                        or d_raw.upper().startswith("TICKER:")
                        or str(edge_row.get("relation_type") or "") == "ASSOCIATE_OF"
                        or (isinstance(pct_m, (int, float)) and float(pct_m) < 99.0)
                    )
                    else 1
                )
                return (is_reg_branch, is_strategic, -float(edge_row.get("weight") or 0.0))

            by_layer["VALUE_CHAIN"].sort(key=_vc_rank_key)

            vc_q = max(2, (limit + 1) // 2)
            peer_q = max(1, limit // 3)
            macro_q = max(1, limit - vc_q - peer_q)
            balanced_edges: list[dict[str, Any]] = [
                *by_layer["VALUE_CHAIN"][:vc_q],
                *by_layer["TRUE_PEER"][:peer_q],
                *by_layer["MACRO"][:macro_q],
            ]
            if len(balanced_edges) < limit:
                chosen_ids = {id(x) for x in balanced_edges}
                for extra_e in (
                    *by_layer["VALUE_CHAIN"][vc_q:],
                    *by_layer["MACRO"][macro_q:],
                    *by_layer["TRUE_PEER"][peer_q:],
                ):
                    if id(extra_e) not in chosen_ids:
                        balanced_edges.append(extra_e)
                        if len(balanced_edges) >= limit:
                            break

            emitted_macro_pairs: set[tuple[str, str]] = set()
            for edge in balanced_edges[:limit]:
                layer = str(edge.get("layer") or "VALUE_CHAIN")
                layer_norm = layer if layer in {"MACRO", "VALUE_CHAIN", "TRUE_PEER"} else "VALUE_CHAIN"
                tier = str(edge.get("verification_tier") or "DOC_ONLY")
                ev_j = edge.get("evidence_json") if isinstance(edge.get("evidence_json"), Mapping) else {}
                raw_pct = ev_j.get("ownership_pct")
                own_pct = float(raw_pct) if isinstance(raw_pct, (int, float)) and 0 < float(raw_pct) <= 100.0 else None
                ch_name = str(ev_j.get("channel") or "").strip() or None
                raw_beta = edge.get("beta")
                is_qual_macro = layer_norm == "MACRO" and (
                    ch_name == "AUDITED_NOTE" or (isinstance(raw_beta, (int, float)) and abs(float(raw_beta)) < 1e-9)
                )
                eff_beta = None if is_qual_macro else raw_beta
                s_id_raw = str(edge.get("src_node_id") or "")
                d_id_raw = str(edge.get("dst_node_id") or "")
                if layer_norm == "MACRO":
                    m_fac_code = s_id_raw.split(":", 1)[1].strip() if ":" in s_id_raw else s_id_raw.strip()
                    t_sym_code = d_id_raw.split(":", 1)[1].strip().upper() if ":" in d_id_raw else tk
                    emitted_macro_pairs.add((m_fac_code, t_sym_code))
                src_disp = _fmt_kg_endpoint(s_id_raw)
                dst_disp = _fmt_kg_endpoint(d_id_raw, pct_opt=own_pct)
                hop = {
                    "layer": layer_norm,
                    "src_label": src_disp,
                    "relation_type": str(edge.get("relation_type") or ""),
                    "dst_label": dst_disp,
                    "beta": eff_beta,
                    "p_value": edge.get("p_value"),
                    "fdr_q_value": edge.get("fdr_q_value"),
                    "tercile_stable": edge.get("tercile_stable"),
                    "verification_tier": tier,
                    "effective_from": str(edge.get("effective_from") or ctx.as_of_date.isoformat()),
                    "ownership_pct": own_pct,
                    "note_channel": ch_name,
                }
                new_hops.append(hop)
                if is_qual_macro:
                    qual_note = " | ghi nhận độ nhạy tại thuyết minh rủi ro BCTC kiểm toán"
                else:
                    beta_str = f" | beta={eff_beta:.3f}" if isinstance(eff_beta, (int, float)) else ""
                    p_str = f" | p={hop['p_value']:.4f}" if isinstance(hop["p_value"], (int, float)) else ""
                    qual_note = f"{beta_str}{p_str}"
                lines.append(
                    f"[KG:{hop['layer']}|{tier}] {src_disp} --{hop['relation_type']}--> "
                    f"{dst_disp}{qual_note} (eff={hop['effective_from']})"
                )
            for snap in (sub.get("macro_snapshots") or ())[:limit]:
                snap_mf = str(snap.get("macro_factor") or "").strip()
                snap_tgt_raw = str(snap.get("target_id") or f"TICKER:{tk}").strip()
                snap_tk = snap_tgt_raw.split(":", 1)[1].strip().upper() if ":" in snap_tgt_raw else tk
                if (snap_mf, snap_tk) in emitted_macro_pairs:
                    continue
                emitted_macro_pairs.add((snap_mf, snap_tk))
                tier = str(snap.get("verification_tier") or "QUANT_ONLY")
                hop = {
                    "layer": "MACRO",
                    "src_label": _fmt_kg_endpoint(f"MACRO:{snap_mf}"),
                    "relation_type": "MACRO_SENSITIVE_TO",
                    "dst_label": _fmt_kg_endpoint(snap_tgt_raw),
                    "beta": snap.get("beta"),
                    "p_value": snap.get("p_value"),
                    "fdr_q_value": snap.get("fdr_q_value"),
                    "tercile_stable": snap.get("tercile_stable"),
                    "verification_tier": tier,
                    "effective_from": str(snap.get("effective_from") or ctx.as_of_date.isoformat()),
                }
                new_hops.append(hop)
                lines.append(
                    f"[KG:MACRO|{tier}] {hop['src_label']} -> {hop['dst_label']} "
                    f"(beta={hop['beta']}, p={hop['p_value']}, stance={snap.get('doc_stance')})"
                )

        if macro_factor and hasattr(store, "get_tickers_by_macro_factor"):
            mf_rows = await store.get_tickers_by_macro_factor(
                macro_factor,
                ctx.as_of_date,
                allowed_tickers=allowed_scope,
                direction_filter=direction_filter,
                limit=limit,
            )
            for row in mf_rows:
                tier = str(row.get("verification_tier") or "QUANT_ONLY")
                hop = {
                    "layer": "MACRO",
                    "src_label": f"MACRO:{row['macro_factor']}",
                    "relation_type": "MACRO_SENSITIVE_TO",
                    "dst_label": f"TICKER:{row['ticker']}",
                    "beta": row.get("beta"),
                    "p_value": row.get("p_value"),
                    "fdr_q_value": row.get("fdr_q_value"),
                    "tercile_stable": None,
                    "verification_tier": tier,
                    "effective_from": str(row.get("effective_from") or ctx.as_of_date.isoformat()),
                }
                new_hops.append(hop)
                dir_sign = safe_int(row.get("direction_sign"), 0)
                sign_lbl = "+" if dir_sign > 0 else ("-" if dir_sign < 0 else "0")
                lines.append(
                    f"[KG:MACRO|{tier}] {row['ticker']} nhạy {sign_lbl} với {row['macro_factor']} "
                    f"(beta={row.get('beta')}, p={row.get('p_value')}, eff={hop['effective_from']})"
                )

    added = await ctx.evidence.register_graph_hops(new_hops)
    elapsed_ms = int((time.perf_counter() - started) * 1000)
    await ctx.evidence.record_tool_trace(
        {
            "tool": "query_knowledge_graph",
            "duration_ms": elapsed_ms,
            "tickers": target_tickers,
            "macro_factor": macro_factor or None,
            "returned_hops": len(added),
        }
    )

    if not lines:
        return ToolResult(
            content="Không có cạnh Đồ thị Tri thức PIT hợp lệ cho truy vấn này.",
            details={"returned_hops": 0, "duration_ms": elapsed_ms, "kg_hops": []},
        )
    return ToolResult(
        content="\n".join(lines[:30]),
        details={
            "returned_hops": len(added),
            "duration_ms": elapsed_ms,
            "kg_hops": [
                {
                    "layer": str(h.get("layer") or "VALUE_CHAIN"),
                    "src_label": str(h.get("src_label") or ""),
                    "relation_type": str(h.get("relation_type") or ""),
                    "dst_label": str(h.get("dst_label") or ""),
                    "beta": h.get("beta"),
                    "verification_tier": str(h.get("verification_tier") or "DOC_ONLY"),
                    "ownership_pct": h.get("ownership_pct"),
                    "note_channel": h.get("note_channel"),
                }
                for h in added[:8]
            ],
        },
    )


# ── Tool 5: Deterministic AST Financial Calculator (Zero Mental Math) ────────


@function_tool(
    name="run_financial_calculator",
    label="Máy tính tài chính tất định (AST Sandbox)",
    description=(
        "Tính toán chính xác bằng AST Python an toàn (cấm nhẩm tay): hỗ trợ các hàm `yoy(curr, prev)`, "
        "`cagr(end, start, years)`, `margin(profit, rev)`, `roe(ni, eq)`, `roa(ni, assets)`, "
        "`debt_to_equity(debt, eq)`, `safe_div(a, b)`, `bps_delta(new_ratio, old_ratio)` và biểu thức số học. "
        "Khóa lệch tiền tệ và từ chối bảng `TABLE_UNVERIFIED`."
    ),
    parameters={
        "type": "object",
        "properties": {
            "formula": {
                "type": "string",
                "description": (
                    "Biểu thức công thức an toàn (ví dụ: 'yoy(rev_2025, rev_2024)' hoặc '(debt - cash) / equity')."
                ),
            },
            "inputs": {
                "type": "object",
                "description": "Từ điển biến đầu vào {tên_biến: số hoặc {value, table_id, currency, unit_multiplier}}.",
            },
            "description": {"type": "string", "description": "Mô tả ngắn chỉ tiêu đang tính."},
            "format_style": {
                "type": "string",
                "enum": ["number", "percent", "signed_percent", "bps", "ratio"],
                "default": "number",
            },
            "ticker": {"type": "string", "description": "Mã cổ phiếu sở hữu phép tính (phục vụ kiểm chứng số học)."},
        },
        "required": ["formula", "inputs", "description"],
        "additionalProperties": False,
    },
    risk=ToolRisk.READ_ONLY,
    execution_mode=ToolExecutionMode.PARALLEL,
    timeout_seconds=5.0,
)
async def run_financial_calculator_tool(
    arguments: Mapping[str, Any],
    tool_ctx: ToolContext,
) -> ToolResult:
    ctx = _require_ctx(tool_ctx)
    started = time.perf_counter()

    formula = str(arguments.get("formula") or "").strip()
    raw_inputs = arguments.get("inputs")
    description = str(arguments.get("description") or formula).strip()
    fmt_raw = str(arguments.get("format_style") or "number").strip().lower()
    fmt_style: FormatStyle = (
        fmt_raw if fmt_raw in {"number", "percent", "signed_percent", "bps", "ratio"} else "number"  # type: ignore[assignment]
    )
    owner_ticker = str(arguments.get("ticker") or "").strip().upper() or None

    if not isinstance(raw_inputs, Mapping) or not raw_inputs:
        raise ValueError("Lỗi máy tính: tham số `inputs` phải là object chứa ít nhất 1 biến số.")

    calc = FinancialCalculator()
    try:
        trace = calc.evaluate(
            formula=formula,
            inputs=dict(raw_inputs),
            description=description,
            format_style=fmt_style,
        )
    except CalculatorError as exc:
        raise ValueError(f"Máy tính từ chối công thức (fail-closed): {exc}") from exc

    trace_dict = trace.to_dict()
    if owner_ticker:
        trace_dict["ticker"] = owner_ticker
    trace_dict["format_style"] = fmt_style
    saved = await ctx.evidence.register_calculator_trace(trace_dict)

    elapsed_ms = int((time.perf_counter() - started) * 1000)
    await ctx.evidence.record_tool_trace(
        {
            "tool": "run_financial_calculator",
            "duration_ms": elapsed_ms,
            "calc_id": saved["calc_id"],
            "formula": formula,
        }
    )
    return ToolResult(
        content=(
            f"[{saved['calc_id']}] {description}: {saved['formatted']} "
            f"(formula=`{formula}`, inputs={json.dumps(saved['inputs'], ensure_ascii=False)})"
        ),
        details=saved,
    )


# ── Tool 6: On-Demand PIT-Safe Session & User Memory Recall (5 Scopes) ───────


@function_tool(
    name="recall_session_memory",
    label="Tra cứu lại ngữ cảnh phiên, ký ức dài hạn, phiên liên kết & danh mục (PIT-safe)",
    description=(
        "Truy xuất ký ức theo 5 phạm vi đã qua khóa cách ly PIT (0 rò rỉ dữ liệu tương lai):\n"
        "- `current_session` (mặc định): nguyên văn lượt hỏi-đáp hoặc bảng lọc cũ trong phiên hiện tại.\n"
        "- `cross_session_memories`: sở thích, tiêu chí đầu tư, vị thế ngoài & luận điểm đã lưu qua các phiên.\n"
        "- `linked_sessions`: các phiên phân tích trước có liên kết mã/ngành/nhân tố vĩ mô.\n"
        "- `thesis_lineage`: lịch sử diễn tiến luận điểm đầu tư theo thời gian cho một mã.\n"
        "- `my_portfolio`: danh mục nền tảng live (`[PORT:<SYM>]`) + vị thế ngoài (`[MEM:M#]`, tắt khi backtest)."
    ),
    parameters={
        "type": "object",
        "properties": {
            "scope": {
                "type": "string",
                "enum": [
                    "current_session",
                    "cross_session_memories",
                    "linked_sessions",
                    "thesis_lineage",
                    "my_portfolio",
                ],
                "default": "current_session",
            },
            "query": {"type": "string"},
            "tickers": {"type": "array", "items": {"type": "string"}},
            "query_terms": {"type": "array", "items": {"type": "string"}},
            "turn_indices": {"type": "array", "items": {"type": "integer"}},
            "include_screening": {"type": "boolean", "default": True},
            "limit": {"type": "integer", "minimum": 1, "maximum": 6, "default": 4},
        },
        "additionalProperties": False,
    },
    risk=ToolRisk.READ_ONLY,
    execution_mode=ToolExecutionMode.PARALLEL,
    timeout_seconds=8.0,
)
async def recall_session_memory_tool(
    arguments: Mapping[str, Any],
    tool_ctx: ToolContext,
) -> ToolResult:
    ctx = _require_ctx(tool_ctx)
    started = time.perf_counter()
    scope = str(arguments.get("scope") or "current_session").strip().lower()
    limit = max(1, min(6, safe_int(arguments.get("limit"), 4)))
    tickers = coerce_str_list(arguments.get("tickers"), upper=True)
    query_terms = coerce_str_list(arguments.get("query_terms"))
    q_text = str(arguments.get("query") or " ".join(query_terms) or " ".join(tickers)).strip()

    if scope == "current_session":
        recalled = ctx.session_ledger.recall(
            tickers=tickers or None,
            query_terms=query_terms or None,
            turn_indices=arguments.get("turn_indices") or None,
            include_screening=bool(arguments.get("include_screening", True)),
            limit=limit,
        )
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        await ctx.evidence.record_tool_trace(
            {
                "tool": "recall_session_memory",
                "scope": "current_session",
                "duration_ms": elapsed_ms,
                "recalled_turns": len(recalled.get("recalled_turns") or ()),
            }
        )
        return ToolResult(
            content=json.dumps(recalled, ensure_ascii=False, indent=2),
            details={"scope": "current_session", "recalled_turns": len(recalled.get("recalled_turns") or ())},
        )

    if ctx.memory_mode == "incognito":
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        await ctx.evidence.record_tool_trace(
            {"tool": "recall_session_memory", "scope": scope, "duration_ms": elapsed_ms, "incognito": True}
        )
        return ToolResult(
            content=json.dumps(
                {
                    "scope": scope,
                    "incognito": True,
                    "message": "Phiên đang ở chế độ ẩn danh (incognito); tắt toàn bộ truy xuất ký ức và danh mục.",
                },
                ensure_ascii=False,
            ),
            details={"scope": scope, "incognito": True},
        )

    from sqlalchemy import or_, select

    from sag_api.db.models.user_memory import (
        INF_DATETIME,
        UserMemoryEdge,
        UserMemoryEntity,
        UserMemoryEpisode,
        UserMemoryItem,
    )
    from sag_api.research.user_memory_pipeline import is_backtest_date
    from sag_api.research.user_memory_read import _format_portfolio_items, smart_read_user_memories

    is_bt = is_backtest_date(ctx.as_of_date)
    mem_enabled = str(ctx.user_memory_mode or "off").strip().lower() == "on"

    if scope in ("cross_session_memories", "linked_sessions", "thesis_lineage") and not mem_enabled:
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        await ctx.evidence.record_tool_trace(
            {
                "tool": "recall_session_memory",
                "scope": scope,
                "duration_ms": elapsed_ms,
                "user_memory_mode": ctx.user_memory_mode,
                "count": 0,
            }
        )
        return ToolResult(
            content=json.dumps(
                {
                    "scope": scope,
                    "user_memory_mode": ctx.user_memory_mode,
                    "items": [],
                    "message": (
                        f"Ký ức dài hạn đang ở chế độ `{ctx.user_memory_mode}`; "
                        "không tiêm ký ức lưu trữ vào ngữ cảnh trả lời."
                    ),
                },
                ensure_ascii=False,
            ),
            details={"scope": scope, "user_memory_mode": ctx.user_memory_mode, "count": 0},
        )

    if scope == "cross_session_memories":
        q_client = None
        embedder = None
        if ctx.engine_manager is not None:
            get_q = getattr(ctx.engine_manager, "get_search_unit_qdrant_client", None)
            if callable(get_q):
                try:
                    q_client = await get_q()
                except Exception:  # noqa: BLE001
                    q_client = None
            get_emb = getattr(ctx.engine_manager, "get_sag_embedding", None)
            if callable(get_emb):
                try:
                    embedder = await get_emb()
                except Exception:  # noqa: BLE001
                    embedder = None

        async with ctx.session_factory() as db_sess:
            sr = await smart_read_user_memories(
                db_sess,
                tenant_id=ctx.tenant_id,
                user_id=ctx.user_id,
                query=q_text or " ".join(tickers),
                as_of_date=ctx.as_of_date,
                memory_recall_need="cross_session_graph",
                explicit_tickers=tickers,
                current_session_id=ctx.current_session_id,
                memory_mode=ctx.memory_mode,
                user_memory_mode="on",
                qdrant_client=q_client,
                embedder=embedder,
                limit=limit,
            )
        all_mems = [*sr.pinned_memories, *sr.recalled_memories][:limit]
        registered_mems = await ctx.evidence.register_memories(all_mems)
        registered_sess = await ctx.evidence.register_linked_sessions(sr.linked_sessions[:2])
        payload = {
            "scope": scope,
            "as_of_date": ctx.as_of_date.isoformat(),
            "is_backtest": is_bt,
            "memories": [
                {
                    "badge": f"[MEM:{m['badge_id']}]",
                    "memory_type": m["memory_type"],
                    "content_text": m["content_text"],
                    "tickers": m.get("tickers", []),
                    "source_as_of_date": m.get("source_as_of_date"),
                    "staleness_status": m.get("staleness_status", "FRESH"),
                    "stale_warning": (
                        f"[CẦN ĐỐI CHIẾU LẠI: {m.get('staleness_status')}]"
                        if m.get("staleness_status", "FRESH") != "FRESH"
                        else None
                    ),
                }
                for m in registered_mems
            ],
            "linked_sessions": [
                {
                    "badge": f"[SESS:{s['badge_id']}]",
                    "session_id": s["session_id"],
                    "episode_summary": s["episode_summary"],
                    "tickers": s.get("tickers", []),
                    "macro_factors": s.get("macro_factors", []),
                    "staleness_status": s.get("staleness_status", "FRESH"),
                }
                for s in registered_sess
            ],
        }
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        await ctx.evidence.record_tool_trace(
            {"tool": "recall_session_memory", "scope": scope, "duration_ms": elapsed_ms, "count": len(registered_mems)}
        )
        return ToolResult(
            content=json.dumps(payload, ensure_ascii=False, indent=2),
            details={"scope": scope, "count": len(registered_mems)},
        )

    if scope == "linked_sessions":
        matched_eps: list[dict[str, Any]] = []
        seen_sids: set[str] = set()
        if ctx.current_session_id:
            seen_sids.add(ctx.current_session_id)

        async with ctx.session_factory() as db_sess:
            # 1) Prioritize W4 personal-graph session edges (catches Macro/Sector bridges like HPG <-> VHC!)
            if ctx.current_session_id:
                cur_ent = await db_sess.scalar(
                    select(UserMemoryEntity).where(
                        UserMemoryEntity.tenant_id == ctx.tenant_id,
                        UserMemoryEntity.user_id == ctx.user_id,
                        UserMemoryEntity.canonical_key == f"SESSION:{ctx.current_session_id}",
                    )
                )
                if cur_ent is not None:
                    link_rels = ("SESSION_CONTINUED_FROM", "SESSION_THESIS_EVOLUTION", "SESSION_RELATED_THEME")
                    link_edges = (
                        await db_sess.scalars(
                            select(UserMemoryEdge)
                            .where(
                                UserMemoryEdge.tenant_id == ctx.tenant_id,
                                UserMemoryEdge.user_id == ctx.user_id,
                                UserMemoryEdge.relation_type.in_(link_rels),
                                UserMemoryEdge.is_backtest_sandbox.is_(is_bt),
                                UserMemoryEdge.source_as_of_date <= ctx.as_of_date,
                                UserMemoryEdge.valid_to >= INF_DATETIME,
                                UserMemoryEdge.tx_to >= INF_DATETIME,
                                or_(
                                    UserMemoryEdge.src_entity_id == cur_ent.entity_id,
                                    UserMemoryEdge.dst_entity_id == cur_ent.entity_id,
                                ),
                            )
                            .order_by(UserMemoryEdge.weight.desc(), UserMemoryEdge.created_at.desc())
                            .limit(limit * 2)
                        )
                    ).all()
                    other_eids = [
                        e.dst_entity_id if e.src_entity_id == cur_ent.entity_id else e.src_entity_id for e in link_edges
                    ]
                    if other_eids:
                        other_ents = {
                            ent.entity_id: ent
                            for ent in (
                                await db_sess.scalars(
                                    select(UserMemoryEntity).where(
                                        UserMemoryEntity.entity_id.in_(other_eids),
                                        UserMemoryEntity.tenant_id == ctx.tenant_id,
                                        UserMemoryEntity.user_id == ctx.user_id,
                                    )
                                )
                            ).all()
                        }
                        linked_sids = [
                            ent.canonical_key.split(":", 1)[1]
                            for ent in other_ents.values()
                            if ent.canonical_key.startswith("SESSION:")
                        ]
                        linked_eps_by_sid = (
                            {
                                ep.external_session_id: ep
                                for ep in (
                                    await db_sess.scalars(
                                        select(UserMemoryEpisode).where(
                                            UserMemoryEpisode.tenant_id == ctx.tenant_id,
                                            UserMemoryEpisode.user_id == ctx.user_id,
                                            UserMemoryEpisode.external_session_id.in_(linked_sids),
                                            UserMemoryEpisode.status == "ACTIVE",
                                            UserMemoryEpisode.is_backtest_sandbox.is_(is_bt),
                                            UserMemoryEpisode.source_as_of_date <= ctx.as_of_date,
                                        )
                                    )
                                ).all()
                            }
                            if linked_sids
                            else {}
                        )
                        for edge in link_edges:
                            oid = edge.dst_entity_id if edge.src_entity_id == cur_ent.entity_id else edge.src_entity_id
                            ent = other_ents.get(oid)
                            if ent is None or not ent.canonical_key.startswith("SESSION:"):
                                continue
                            sid = ent.canonical_key.split(":", 1)[1]
                            if sid in seen_sids:
                                continue
                            ep = linked_eps_by_sid.get(sid)
                            if ep is None:
                                continue
                            seen_sids.add(sid)
                            matched_eps.append(
                                {
                                    "episode_id": ep.episode_id,
                                    "session_id": ep.external_session_id,
                                    "session_title": ep.session_title,
                                    "episode_summary": ep.episode_summary,
                                    "tickers": list(ep.tickers_json or []),
                                    "macro_factors": list(ep.macro_factors_json or []),
                                    "sectors": list(ep.sectors_json or []),
                                    "relation_type": str(edge.relation_type),
                                    "link_score": round(float(edge.weight or 0.0), 4),
                                    "source_as_of_date": ep.source_as_of_date.isoformat(),
                                    "staleness_status": ep.staleness_status or "FRESH",
                                    "staleness_reason": ep.staleness_reason,
                                }
                            )
                            if len(matched_eps) >= limit:
                                break

            # 2) Supplement with direct PIT episode search by tickers/query terms
            if len(matched_eps) < limit:
                ep_rows = (
                    await db_sess.scalars(
                        select(UserMemoryEpisode)
                        .where(
                            UserMemoryEpisode.tenant_id == ctx.tenant_id,
                            UserMemoryEpisode.user_id == ctx.user_id,
                            UserMemoryEpisode.status == "ACTIVE",
                            UserMemoryEpisode.is_backtest_sandbox.is_(is_bt),
                            UserMemoryEpisode.source_as_of_date <= ctx.as_of_date,
                        )
                        .order_by(UserMemoryEpisode.source_as_of_date.desc(), UserMemoryEpisode.updated_at.desc())
                        .limit(30)
                    )
                ).all()
                wanted_tks = set(tickers)
                q_low = q_text.lower()
                for ep in ep_rows:
                    if ep.external_session_id in seen_sids:
                        continue
                    ep_tks = {str(t).upper() for t in (ep.tickers_json or [])}
                    blob = " ".join(
                        [
                            ep.session_title or "",
                            ep.episode_summary or "",
                            " ".join(ep.macro_factors_json or []),
                            " ".join(ep.sectors_json or []),
                        ]
                    ).lower()
                    if wanted_tks and not (ep_tks & wanted_tks):
                        if not q_low or not any(tok in blob for tok in q_low.split() if len(tok) >= 3):
                            continue
                    seen_sids.add(ep.external_session_id)
                    matched_eps.append(
                        {
                            "episode_id": ep.episode_id,
                            "session_id": ep.external_session_id,
                            "session_title": ep.session_title,
                            "episode_summary": ep.episode_summary,
                            "tickers": list(ep.tickers_json or []),
                            "macro_factors": list(ep.macro_factors_json or []),
                            "sectors": list(ep.sectors_json or []),
                            "source_as_of_date": ep.source_as_of_date.isoformat(),
                            "staleness_status": ep.staleness_status or "FRESH",
                            "staleness_reason": ep.staleness_reason,
                        }
                    )
                    if len(matched_eps) >= limit:
                        break
        registered_sess = await ctx.evidence.register_linked_sessions(matched_eps)
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        await ctx.evidence.record_tool_trace(
            {"tool": "recall_session_memory", "scope": scope, "duration_ms": elapsed_ms, "count": len(registered_sess)}
        )
        return ToolResult(
            content=json.dumps(
                {
                    "scope": scope,
                    "as_of_date": ctx.as_of_date.isoformat(),
                    "linked_sessions": [{**s, "badge": f"[SESS:{s['badge_id']}]"} for s in registered_sess],
                },
                ensure_ascii=False,
                indent=2,
            ),
            details={"scope": scope, "count": len(registered_sess)},
        )

    if scope == "thesis_lineage":
        async with ctx.session_factory() as db_sess:
            rows = (
                await db_sess.scalars(
                    select(UserMemoryItem)
                    .where(
                        UserMemoryItem.tenant_id == ctx.tenant_id,
                        UserMemoryItem.user_id == ctx.user_id,
                        UserMemoryItem.memory_type == "INVESTMENT_THESIS",
                        UserMemoryItem.is_backtest_sandbox.is_(is_bt),
                        UserMemoryItem.source_as_of_date <= ctx.as_of_date,
                        UserMemoryItem.tx_to >= INF_DATETIME,
                    )
                    .order_by(UserMemoryItem.source_as_of_date.asc(), UserMemoryItem.valid_from.asc())
                    .limit(40)
                )
            ).all()
        wanted_tks = set(tickers)
        lineage_items = []
        for row in rows:
            row_tks = {str(t).upper() for t in (row.tickers_json or [])}
            if wanted_tks and not (row_tks & wanted_tks):
                continue
            lineage_items.append(
                {
                    "memory_id": row.memory_id,
                    "memory_type": row.memory_type,
                    "content_text": row.content_text,
                    "tickers": list(row.tickers_json or []),
                    "source_as_of_date": row.source_as_of_date.isoformat(),
                    "valid_from": row.valid_from.isoformat() if row.valid_from else None,
                    "valid_to": row.valid_to.isoformat() if row.valid_to else None,
                    "is_active": bool(
                        row.valid_to and row.valid_to.year >= 9999 and row.tx_to and row.tx_to.year >= 9999
                    ),
                    "supersedes_memory_id": row.supersedes_memory_id,
                    "staleness_status": row.staleness_status or "FRESH",
                    "staleness_reason": row.staleness_reason,
                }
            )
        lineage_items = lineage_items[-limit:]
        registered_mems = await ctx.evidence.register_memories(lineage_items)
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        await ctx.evidence.record_tool_trace(
            {"tool": "recall_session_memory", "scope": scope, "duration_ms": elapsed_ms, "count": len(registered_mems)}
        )
        return ToolResult(
            content=json.dumps(
                {
                    "scope": scope,
                    "as_of_date": ctx.as_of_date.isoformat(),
                    "lineage": [{**m, "badge": f"[MEM:{m['badge_id']}]"} for m in registered_mems],
                },
                ensure_ascii=False,
                indent=2,
            ),
            details={"scope": scope, "count": len(registered_mems)},
        )

    # scope == "my_portfolio"
    port_items, port_by_sym, port_used = _format_portfolio_items(
        ctx.user_portfolio_snapshot,
        is_backtest=is_bt,
        memory_mode=ctx.memory_mode,
    )
    if port_by_sym:
        await ctx.evidence.register_portfolio_snapshots(port_by_sym)

    ext_holdings_registered: list[dict[str, Any]] = []
    if mem_enabled:
        async with ctx.session_factory() as db_sess:
            sr = await smart_read_user_memories(
                db_sess,
                tenant_id=ctx.tenant_id,
                user_id=ctx.user_id,
                query=q_text or "danh mục vị thế",
                as_of_date=ctx.as_of_date,
                memory_recall_need="user_profile_light",
                explicit_tickers=tickers,
                memory_mode=ctx.memory_mode,
                user_memory_mode="on",
                limit=limit,
            )
            ext_only = [
                m for m in [*sr.pinned_memories, *sr.recalled_memories] if m.memory_type == "USER_EXTERNAL_HOLDING"
            ][:limit]
            if ext_only:
                ext_holdings_registered = await ctx.evidence.register_memories(ext_only)

    elapsed_ms = int((time.perf_counter() - started) * 1000)
    await ctx.evidence.record_tool_trace(
        {
            "tool": "recall_session_memory",
            "scope": "my_portfolio",
            "duration_ms": elapsed_ms,
            "portfolio_used": port_used,
            "external_holdings": len(ext_holdings_registered),
        }
    )
    return ToolResult(
        content=json.dumps(
            {
                "scope": "my_portfolio",
                "as_of_date": ctx.as_of_date.isoformat(),
                "is_backtest": is_bt,
                "live_portfolio_disabled_reason": "PORTFOLIO_DISABLED_IN_BACKTEST" if is_bt else None,
                "platform_portfolio": port_items,
                "external_holdings": [{**m, "badge": f"[MEM:{m['badge_id']}]"} for m in ext_holdings_registered],
            },
            ensure_ascii=False,
            indent=2,
        ),
        details={
            "scope": "my_portfolio",
            "portfolio_used": port_used,
            "external_holdings": len(ext_holdings_registered),
        },
    )


@function_tool(
    name="load_analysis_method",
    label="Định khung phương pháp phân tích",
    description=(
        "Nạp đúng 1 thẻ phương pháp phân tích doanh nghiệp (Nhóm C1–C5) từ kho kỹ năng tiến cấp "
        "khi gặp bài toán tách đóng góp tăng trưởng, bẫy cơ cấu biên (mix shift), tách M&A organic, "
        "ranh giới liên doanh (<50%), khoản bất thường, chất lượng CFO hay chu kỳ Capex."
    ),
    parameters={
        "type": "object",
        "properties": {
            "method_id": {
                "type": "string",
                "enum": [
                    "business_model_and_unit_economics",
                    "growth_contribution_vs_share",
                    "mix_shift_margin",
                    "organic_vs_acquisition_bridge",
                    "oneoff_tax_and_period_boundary",
                    "cfo_vs_npat_quality",
                    "capex_cycle_and_depreciation",
                    "jv_ownership_and_breakeven",
                    "debt_leverage_and_coverage",
                    "conditional_threshold_and_comparison",
                ],
                "description": "Mã thẻ phương pháp phân tích cần nạp.",
            }
        },
        "required": ["method_id"],
        "additionalProperties": False,
    },
    risk=ToolRisk.READ_ONLY,
    execution_mode=ToolExecutionMode.PARALLEL,
    timeout_seconds=2.0,
)
async def load_analysis_method_tool(
    arguments: Mapping[str, Any],
    tool_ctx: ToolContext,
) -> ToolResult:
    from sag_api.research.skill_catalog import load_method_card

    ctx = _require_ctx(tool_ctx)
    method_id = str(arguments.get("method_id") or "").strip()
    card_text = load_method_card(method_id)
    found = not card_text.startswith("STATUS=NOT_FOUND")
    await ctx.evidence.record_tool_trace(
        {
            "tool": "load_analysis_method",
            "method_id": method_id,
            "status": "LOADED" if found else "NOT_FOUND",
        }
    )
    return ToolResult(
        content=card_text,
        details={"method_id": method_id, "status": "LOADED" if found else "NOT_FOUND"},
    )


@function_tool(
    name="run_grounded_calc",
    label="Tính toán và kiểm chứng chỉ tiêu / kịch bản",
    description=(
        "Chạy batch tối đa 12 bước tính toán Python có kiểm nguồn (GroundedCodeMode v2): "
        "chặn hằng số bịa ngoài nguồn, từ chối mẫu số 0, tự chuẩn hóa lỗi nhân đôi % và hỗ trợ truyền biến trung gian. "
        "Hỗ trợ 2 chế độ: `mode='fact'` (mặc định, trả `[CALC-n]` cho số liệu thực tế) và `mode='scenario'` "
        "(bắt buộc khai báo mảng `assumptions: [{name, value, rationale}]`, trả `[SCEN-n]` cho phân tích độ nhạy / kịch bản tương lai)."
    ),
    parameters={
        "type": "object",
        "properties": {
            "ticker": {"type": "string", "description": "Mã cổ phiếu sở hữu phép tính."},
            "mode": {
                "type": "string",
                "enum": ["fact", "scenario"],
                "default": "fact",
                "description": "'fact' cho tính toán từ số liệu nguồn ([CALC-n]); 'scenario' cho mô phỏng/độ nhạy có giả định tường minh ([SCEN-n]).",
            },
            "inputs": {
                "type": "object",
                "description": (
                    "BẮT BUỘC: Từ điển các biến số nguồn {tên_biến: số} trích từ BCTC/thuyết minh/đề bài "
                    "(VD {'gpm_total_prev': 0.2, 'gpm_total_curr': 0.226, 'total_debt_vnd': 5000000000000})."
                ),
            },
            "assumptions": {
                "type": "array",
                "description": (
                    "BẮT BUỘC khi mode='scenario': danh sách giả định tường minh [{name, value, rationale}] "
                    "(VD [{'name': 'rate_shock', 'value': 0.01, 'rationale': 'Giả định lãi suất tăng thêm 100 bps'}])."
                ),
                "items": {
                    "type": "object",
                    "properties": {
                        "name": {"type": "string"},
                        "value": {"type": "number"},
                        "rationale": {"type": "string"},
                    },
                    "required": ["name", "value", "rationale"],
                    "additionalProperties": False,
                },
            },
            "steps": {
                "type": "array",
                "maxItems": 12,
                "items": {
                    "type": "object",
                    "properties": {
                        "var": {"type": "string"},
                        "formula": {"type": "string"},
                        "description": {"type": "string"},
                        "format_style": {
                            "type": "string",
                            "enum": ["percent", "signed_percent", "bps", "number", "ratio"],
                        },
                    },
                    "required": ["var", "formula", "description", "format_style"],
                    "additionalProperties": False,
                },
            },
        },
        "required": ["inputs", "steps"],
        "additionalProperties": False,
    },
    risk=ToolRisk.READ_ONLY,
    execution_mode=ToolExecutionMode.PARALLEL,
    timeout_seconds=5.0,
)
async def run_grounded_calc_tool(
    arguments: Mapping[str, Any],
    tool_ctx: ToolContext,
) -> ToolResult:
    from sag_api.research.sag_codemode import StoryProofCodeMode

    ctx = _require_ctx(tool_ctx)
    started = time.perf_counter()
    ticker = str(arguments.get("ticker") or "*").strip().upper() or "*"
    raw_mode = str(arguments.get("mode") or "fact").strip().lower()
    mode: Literal["fact", "scenario"] = "scenario" if raw_mode == "scenario" else "fact"
    raw_inputs = arguments.get("inputs")
    raw_assumptions = arguments.get("assumptions")
    assumptions = list(raw_assumptions) if isinstance(raw_assumptions, (list, tuple)) else []
    raw_steps = arguments.get("steps")
    steps = list(raw_steps) if isinstance(raw_steps, (list, tuple)) else []

    # Merge any prior verified calc results + supplied grounded inputs.
    # Epistemic boundary: `"fact"` mode NEVER imports prior `scenario_traces`!
    vars_pool: dict[str, float] = {}
    prior_sources: list[dict[str, Any]] = list(ctx.evidence.calculator_traces)
    if mode == "scenario":
        prior_sources.extend(ctx.evidence.scenario_traces)
    for prev_tr in prior_sources:
        for k_in, v_in in (prev_tr.get("inputs") or {}).items():
            if isinstance(v_in, Mapping) and isinstance(v_in.get("value"), (int, float)):
                if k_in.isidentifier() and not k_in.startswith("_"):
                    vars_pool[k_in] = float(v_in["value"])
        if isinstance(prev_tr.get("result"), (int, float)):
            prev_var = str(prev_tr.get("var_name") or "").strip()
            if prev_var and prev_var.isidentifier() and not prev_var.startswith("_"):
                vars_pool[prev_var] = float(prev_tr["result"])
    if isinstance(raw_inputs, Mapping):
        for k, v in raw_inputs.items():
            if isinstance(k, str) and k.isidentifier() and not k.startswith("_"):
                if isinstance(v, Mapping) and isinstance(v.get("value"), (int, float)):
                    vars_pool[k] = float(v["value"])
                elif isinstance(v, (int, float)) and not isinstance(v, bool):
                    vars_pool[k] = float(v)

    cm = StoryProofCodeMode(
        ticker=ticker,
        variables=vars_pool,
        calc_id_offset=len(ctx.evidence.calculator_traces),
        enforce_grounded_constants=True,
        reject_zero_denominator=True,
    )
    res = cm.execute_script(
        steps,
        mode=mode,
        assumptions=assumptions,
        scenario_id_offset=len(ctx.evidence.scenario_traces),
    )
    lines: list[str] = []
    saved_traces: list[dict[str, Any]] = []
    if mode == "scenario":
        for td in res.scenario_traces:
            saved = await ctx.evidence.register_scenario_trace(td)
            saved_traces.append(saved)
            coerced_note = " [tự chuẩn hóa đơn vị số tuyệt đối thay vì %]" if td.get("unit_coerced") else ""
            a_summary = "; ".join(
                f"{a['name']}={a['value']:g} ({a['rationale']})"
                for a in (saved.get("assumptions") or ())
                if isinstance(a, Mapping)
            )
            lines.append(
                f"[{saved['scen_id']}] (Kịch bản/Giả định) {saved['description']}: {saved['formatted']}{coerced_note} "
                f"(formula=`{saved['formula']}`; Giả định: {a_summary})"
            )
    else:
        for td in res.calc_traces:
            saved = await ctx.evidence.register_calculator_trace(td)
            saved_traces.append(saved)
            coerced_note = " [tự chuẩn hóa đơn vị số tuyệt đối thay vì %]" if td.get("unit_coerced") else ""
            lines.append(
                f"[{saved['calc_id']}] {saved['description']}: {saved['formatted']}{coerced_note} "
                f"(formula=`{saved['formula']}`)"
            )
    for err in res.errors:
        lines.append(err)

    elapsed_ms = int((time.perf_counter() - started) * 1000)
    await ctx.evidence.record_tool_trace(
        {
            "tool": "run_grounded_calc",
            "mode": mode,
            "duration_ms": elapsed_ms,
            "steps_executed": len(saved_traces),
            "errors_count": len(res.errors),
        }
    )
    return ToolResult(
        content="\n".join(lines) if lines else "Không có phép tính hợp lệ được thực thi.",
        details={"mode": mode, "traces": saved_traces, "errors": list(res.errors)},
    )


_MACRO_DISPLAY_ORDER: tuple[tuple[str, str, str], ...] = (
    ("vninbr_interbank_rate", "Lãi suất liên ngân hàng VNIBOR", "%"),
    ("refinancing_rate", "Lãi suất tái cấp vốn SBV", "%"),
    ("discount_rate", "Lãi suất tái chiết khấu SBV", "%"),
    ("lending_rate_12m_big4", "Lãi suất cho vay 12T Big4", "%"),
    ("lending_rate_12m_commercial", "Lãi suất cho vay 12T NHTM", "%"),
    ("usd_vnd_exchange", "Tỷ giá USD/VND", "VND/USD"),
    ("cpi", "CPI YoY (GSO)", "%"),
    ("oil_price_brent", "Giá dầu Brent", "USD/bbl"),
    ("usd_10y_yield", "Lợi suất TPCP Mỹ 10Y", "%"),
    ("usd_index", "Chỉ số DXY", "điểm"),
    ("vix", "Chỉ số biến động VIX", "điểm"),
    ("gold_price_vnd", "Giá vàng VND", "VND/lượng"),
)


async def build_macro_and_market_brief(
    ctx: ResearchToolContext,
    tickers: Sequence[str] = (),
    *,
    macro_factor: str = "",
    include_company_signals: bool = True,
) -> tuple[str, dict[str, Any]]:
    """0-Token PIT Macro + Market Regime + 5Y Historical Valuation / Foreign Flow / Insider / Macro-KG hydrator.

    Reuses `core_reader.fetch_pit_market_and_macro_tape` and `SQLAlchemyKGStore` macro snapshots, registering
    compact `[CALC-#]` traces and `[KG:MACRO|...]` hops so every cited number passes Stage 7 cleanly.
    """
    clean_tks = [str(t).strip().upper() for t in tickers if str(t).strip()][:3]
    lines: list[str] = []
    macro_count = 0
    company_sig_count = 0
    kg_macro_hops: list[dict[str, Any]] = []

    tape: dict[str, Any] = {}
    if ctx.core_reader is not None and hasattr(ctx.core_reader, "fetch_pit_market_and_macro_tape"):
        try:
            tape = await ctx.core_reader.fetch_pit_market_and_macro_tape(
                ctx.as_of_date,
                tickers=clean_tks if include_company_signals else (),
            )
        except Exception as exc:  # noqa: BLE001
            _logger.warning("Macro tape fetch degraded (%s): %s", type(exc).__name__, exc)
            tape = {}

    # 1) Global Macro & Market Regime Tape (`[CALC-#]` with ticker="*")
    raw_macro = tape.get("macro") if isinstance(tape.get("macro"), Mapping) else {}
    macro_parts: list[str] = []
    macro_inputs: dict[str, Any] = {}
    for mk, vi_name, default_u in _MACRO_DISPLAY_ORDER:
        rec = raw_macro.get(mk)
        if not isinstance(rec, Mapping) or rec.get("latest") is None:
            continue
        val = float(rec["latest"])
        obs_d = str(rec.get("date") or "")
        u = str(rec.get("unit") or default_u).strip()
        if mk == "gold_price_vnd":
            val_tr = round(val / 1e6, 2)
            val_str = f"{val_tr:,.2f} triệu VND/lượng"
            macro_inputs[mk] = {"value": val_tr, "unit": "VND"}
        elif mk == "usd_vnd_exchange":
            val_str = f"{val:,.0f} VND/USD"
            macro_inputs[mk] = {"value": val, "unit": "VND"}
        elif "%" in u:
            val_str = f"{val:.2f}%"
            macro_inputs[mk] = {"value": val, "unit": "%"}
        else:
            val_str = f"{val:,.2f} {u}".strip()
            macro_inputs[mk] = {"value": val, "unit": "raw"}
        is_rate_indicator = "%" in u and any(
            tok in mk for tok in ("rate", "yield", "vninbr", "vnintr", "cpi")
        )
        chg_bits: list[str] = []
        for hk, hlbl in (("change_1m_pct", "1T"), ("change_3m_pct", "3T"), ("change_1y_pct", "1N")):
            cv = rec.get(hk)
            if isinstance(cv, (int, float)) and abs(float(cv)) >= 0.005:
                rel_pct = round(float(cv) * 100.0, 1)
                macro_inputs[f"{mk}_{hk}"] = {"value": round(float(cv) * 100.0, 2), "unit": "%"}
                if is_rate_indicator and val > 0.0 and (1.0 + float(cv)) > 0.05:
                    delta_pp = val * float(cv) / (1.0 + float(cv))
                    delta_bps = int(round(delta_pp * 100.0))
                    if abs(delta_bps) >= 5:
                        chg_bits.append(f"{hlbl} {delta_bps:+d} bps ({rel_pct:+.1f}%)")
                        macro_inputs[f"{mk}_{hk}_bps"] = {"value": abs(delta_bps), "unit": "bps"}
                        continue
                chg_bits.append(f"{hlbl} {rel_pct:+.1f}%")
        chg_txt = f" ({', '.join(chg_bits)})" if chg_bits else ""
        macro_parts.append(f"{vi_name}: {val_str}{chg_txt} [{obs_d}]")
        macro_count += 1

    # Market regime + VN-Index + foreign flow summary
    mkt_bits: list[str] = []
    vni = tape.get("vnindex_close")
    if isinstance(vni, (int, float)):
        r1m = tape.get("vnindex_ret_1m")
        r3m = tape.get("vnindex_ret_3m")
        ret_s = []
        if isinstance(r1m, (int, float)):
            ret_s.append(f"1T {r1m * 100:+.1f}%")
            macro_inputs["vnindex_ret_1m"] = {"value": round(r1m * 100, 2), "unit": "%"}
        if isinstance(r3m, (int, float)):
            ret_s.append(f"3T {r3m * 100:+.1f}%")
            macro_inputs["vnindex_ret_3m"] = {"value": round(r3m * 100, 2), "unit": "%"}
        mkt_bits.append(f"VN-Index {vni:,.2f}" + (f" ({', '.join(ret_s)})" if ret_s else ""))
        macro_inputs["vnindex_close"] = {"value": vni, "unit": "raw"}
    reg = tape.get("regime") if isinstance(tape.get("regime"), Mapping) else {}
    if reg.get("current_regime"):
        br = reg.get("breadth_above_ma50_pct")
        br_txt = f", độ rộng trên MA50 {float(br):.1f}%" if isinstance(br, (int, float)) else ""
        if isinstance(br, (int, float)):
            macro_inputs["breadth_ma50_pct"] = {"value": round(float(br), 2), "unit": "%"}
        mkt_bits.append(f"Trạng thái thị trường: {reg['current_regime']}{br_txt}")
    fn5 = tape.get("foreign_net_5d_vnd")
    fn20 = tape.get("foreign_net_20d_vnd")
    if isinstance(fn5, (int, float)) or isinstance(fn20, (int, float)):
        fb: list[str] = []
        if isinstance(fn5, (int, float)):
            v5 = round(fn5 / 1e9, 1)
            fb.append(f"5 phiên {v5:+,.1f} tỷ")
            macro_inputs["foreign_net_5d_bn"] = {"value": v5, "unit": "VND"}
        if isinstance(fn20, (int, float)):
            v20 = round(fn20 / 1e9, 1)
            fb.append(f"20 phiên {v20:+,.1f} tỷ")
            macro_inputs["foreign_net_20d_bn"] = {"value": v20, "unit": "VND"}
        mkt_bits.append("Khối ngoại toàn sàn: " + ", ".join(fb))

    if macro_parts or mkt_bits:
        macro_summary_txt = " | ".join([*macro_parts, *mkt_bits])
        saved_macro = await ctx.evidence.register_calculator_trace(
            {
                "ticker": "*",
                "description": f"Bối cảnh vĩ mô & thị trường PIT (đến {ctx.as_of_date.isoformat()})",
                "formula": "CORE_DB:macro_indicators+market_regimes+foreign_flow",
                "inputs": macro_inputs,
                "result": None,
                "formatted": macro_summary_txt,
            }
        )
        mcid = saved_macro["calc_id"]
        lines.append(f"### Bối cảnh vĩ mô & Thị trường PIT [{mcid}]")
        if macro_parts:
            lines.append("- " + "; ".join(macro_parts))
        if mkt_bits:
            lines.append("- " + " | ".join(mkt_bits))
        ff_sec = tape.get("foreign_net_5d_by_sector")
        if isinstance(ff_sec, Mapping) and ff_sec:
            sorted_sec = sorted(
                ((k, float(v) / 1e9) for k, v in ff_sec.items() if isinstance(v, (int, float))),
                key=lambda kv: -kv[1],
            )
            top_buy = [f"{k} {v:+,.1f} tỷ" for k, v in sorted_sec[:3] if v > 0]
            top_sell = [f"{k} {v:+,.1f} tỷ" for k, v in sorted_sec[-3:] if v < 0]
            if top_buy or top_sell:
                lines.append(
                    f"- Khối ngoại theo ngành (5 phiên) [{mcid}]: "
                    + (f"Mua ròng: {', '.join(top_buy)}" if top_buy else "")
                    + (" | " if top_buy and top_sell else "")
                    + (f"Bán ròng: {', '.join(top_sell)}" if top_sell else "")
                )

    # 2) Per-ticker Market / 5Y Historical Valuation / Foreign Room / Insider Signals (`[CALC-#]` with ticker=tk)
    comp_sigs = tape.get("company_signals") if isinstance(tape.get("company_signals"), Mapping) else {}
    if include_company_signals and clean_tks:
        for tk in clean_tks:
            sig = comp_sigs.get(tk)
            if not isinstance(sig, Mapping) or not sig:
                continue
            s_bits: list[str] = []
            s_inputs: dict[str, Any] = {}
            px = sig.get("latest_price_vnd")
            if isinstance(px, (int, float)):
                s_bits.append(f"Giá {px:,.0f} VND")
                s_inputs["latest_price_vnd"] = {"value": px, "unit": "VND"}
            pe_p = sig.get("pe_5y_pctile")
            pe_m = sig.get("pe_5y_median")
            if isinstance(pe_p, (int, float)) and isinstance(pe_m, (int, float)):
                s_bits.append(f"P/E ở phân vị {pe_p * 100:.1f}% lịch sử 5 năm (trung vị {pe_m:.2f}x)")
                s_inputs["pe_5y_pctile"] = {"value": round(pe_p * 100, 1), "unit": "%"}
                s_inputs["pe_5y_median"] = {"value": round(pe_m, 2), "unit": "x"}
            pb_p = sig.get("pb_5y_pctile")
            pb_m = sig.get("pb_5y_median")
            if isinstance(pb_p, (int, float)) and isinstance(pb_m, (int, float)):
                s_bits.append(f"P/B ở phân vị {pb_p * 100:.1f}% lịch sử 5 năm (trung vị {pb_m:.2f}x)")
                s_inputs["pb_5y_pctile"] = {"value": round(pb_p * 100, 1), "unit": "%"}
                s_inputs["pb_5y_median"] = {"value": round(pb_m, 2), "unit": "x"}
            fo = sig.get("foreign_ownership_pct")
            fr = sig.get("foreign_room_remaining")
            fn20_tk = sig.get("foreign_net_20d_vnd")
            if isinstance(fo, (int, float)):
                room_s = f", room còn {fr:.1f}%" if isinstance(fr, (int, float)) else ""
                fn_s = f", mua/bán ròng 20 phiên {fn20_tk / 1e9:+,.1f} tỷ" if isinstance(fn20_tk, (int, float)) else ""
                s_bits.append(f"Sở hữu ngoại {fo:.1f}%{room_s}{fn_s}")
                s_inputs["foreign_ownership_pct"] = {"value": round(fo, 2), "unit": "%"}
                if isinstance(fr, (int, float)):
                    s_inputs["foreign_room_remaining"] = {"value": round(fr, 2), "unit": "%"}
                if isinstance(fn20_tk, (int, float)):
                    s_inputs["foreign_net_20d_bn"] = {"value": round(fn20_tk / 1e9, 1), "unit": "VND"}
            ins_net = sig.get("insider_net_shares_6m")
            ins_b = int(sig.get("insider_buy_events_6m") or 0)
            ins_s = int(sig.get("insider_sell_events_6m") or 0)
            if isinstance(ins_net, (int, float)) and (ins_b > 0 or ins_s > 0):
                dir_lbl = "mua ròng" if ins_net > 0 else ("bán ròng" if ins_net < 0 else "cân bằng")
                s_bits.append(f"Giao dịch nội bộ 6T: {dir_lbl} {abs(ins_net):,.0f} cp ({ins_b} mua / {ins_s} bán)")
                s_inputs["insider_net_shares_6m"] = {"value": abs(ins_net), "unit": "raw"}
            div_vnd = sig.get("cash_dividend_12m_vnd")
            div_y = sig.get("cash_dividend_yield_12m")
            if isinstance(div_vnd, (int, float)) and div_vnd > 0:
                dy_s = f" (tỷ suất {div_y * 100:.2f}%)" if isinstance(div_y, (int, float)) else ""
                s_bits.append(f"Cổ tức tiền mặt 12T: {div_vnd:,.0f} VND/cp{dy_s}")
                s_inputs["cash_dividend_12m_vnd"] = {"value": div_vnd, "unit": "VND"}
                if isinstance(div_y, (int, float)):
                    s_inputs["cash_dividend_yield_pct"] = {"value": round(div_y * 100, 2), "unit": "%"}
            dil = sig.get("stock_dilution_ratio_2y")
            if isinstance(dil, (int, float)) and dil > 0.01:
                s_bits.append(f"Pha loãng/chia cổ phiếu 2N: {dil * 100:.1f}%")
                s_inputs["stock_dilution_2y_pct"] = {"value": round(dil * 100, 1), "unit": "%"}
            beta1 = sig.get("beta_1y")
            mdd1 = sig.get("max_drawdown_1y")
            if isinstance(beta1, (int, float)) and isinstance(mdd1, (int, float)):
                s_bits.append(f"Beta 1N {beta1:.2f}x, Max Drawdown 1N {mdd1 * 100:.1f}%")
                s_inputs["beta_1y"] = {"value": round(beta1, 2), "unit": "x"}
                s_inputs["max_drawdown_1y_pct"] = {"value": round(abs(mdd1) * 100, 1), "unit": "%"}
            if s_bits:
                sig_txt = "; ".join(s_bits)
                saved_sig = await ctx.evidence.register_calculator_trace(
                    {
                        "ticker": tk,
                        "description": f"Tín hiệu thị trường, định giá lịch sử 5N, khối ngoại & nội bộ ({tk})",
                        "formula": f"CORE_DB:market_signals({tk})",
                        "inputs": s_inputs,
                        "result": None,
                        "formatted": sig_txt,
                    }
                )
                lines.append(f"### Tín hiệu thị trường & Định giá lịch sử 5 năm — {tk} [{saved_sig['calc_id']}]")
                lines.append("- " + sig_txt)
                company_sig_count += 1

    # 3) Macro Sensitivity Snapshots from SAG Knowledge Graph (`[KG:MACRO|...]`)
    try:
        async with ctx.session_factory() as isolated_session:
            if isolated_session is not None or ctx.kg_store_override is not None:
                from sag_api.research.market_pulse import _MACRO_LABEL_VI

                store = ctx.kg_store_override or SQLAlchemyKGStore(isolated_session)
                kg_lines: list[str] = []
                seen_pairs: set[tuple[str, str]] = set()
                for tk in clean_tks:
                    sub = await store.get_subgraph_for_ticker(tk, ctx.as_of_date)
                    for snap in (sub.get("macro_snapshots") or ())[:6]:
                        mf = str(snap.get("macro_factor") or "").strip()
                        if not mf or (mf, tk) in seen_pairs:
                            continue
                        seen_pairs.add((mf, tk))
                        tier = str(snap.get("verification_tier") or "DOC_ONLY")
                        m_vi = _MACRO_LABEL_VI.get(mf, mf)
                        raw_b = snap.get("beta")
                        eff_b = raw_b if (isinstance(raw_b, (int, float)) and abs(float(raw_b)) > 1e-9) else None
                        hop = {
                            "layer": "MACRO",
                            "src_label": f"MACRO:{mf} ({m_vi})",
                            "relation_type": "MACRO_SENSITIVE_TO",
                            "dst_label": f"TICKER:{tk}",
                            "beta": eff_b,
                            "p_value": snap.get("p_value"),
                            "fdr_q_value": snap.get("fdr_q_value"),
                            "tercile_stable": snap.get("tercile_stable"),
                            "verification_tier": tier,
                            "effective_from": str(snap.get("effective_from") or ctx.as_of_date.isoformat()),
                        }
                        kg_macro_hops.append(hop)
                        stat_s = (
                            f"beta={eff_b:.3f}, p={float(snap['p_value']):.4f}"
                            if eff_b is not None and isinstance(snap.get("p_value"), (int, float))
                            else "ghi nhận tại thuyết minh rủi ro BCTC"
                        )
                        kg_lines.append(f"- [KG:MACRO|{tier}] {tk} nhạy cảm với {m_vi} ({stat_s})")

                if macro_factor and hasattr(store, "get_tickers_by_macro_factor"):
                    allowed_scope = ctx.available_tickers or ctx.principal.allowed_project_ids
                    mf_rows = await store.get_tickers_by_macro_factor(
                        macro_factor,
                        ctx.as_of_date,
                        allowed_tickers=allowed_scope,
                        limit=10,
                    )
                    for row in mf_rows:
                        r_tk = str(row.get("ticker") or "").upper()
                        r_mf = str(row.get("macro_factor") or macro_factor)
                        if not r_tk or (r_mf, r_tk) in seen_pairs:
                            continue
                        seen_pairs.add((r_mf, r_tk))
                        tier = str(row.get("verification_tier") or "QUANT_ONLY")
                        m_vi = _MACRO_LABEL_VI.get(r_mf, r_mf)
                        dir_sign = safe_int(row.get("direction_sign"), 0)
                        sign_lbl = "cùng chiều (+)" if dir_sign > 0 else ("ngược chiều (-)" if dir_sign < 0 else "nhạy cảm")
                        hop = {
                            "layer": "MACRO",
                            "src_label": f"MACRO:{r_mf} ({m_vi})",
                            "relation_type": "MACRO_SENSITIVE_TO",
                            "dst_label": f"TICKER:{r_tk}",
                            "beta": row.get("beta"),
                            "p_value": row.get("p_value"),
                            "fdr_q_value": row.get("fdr_q_value"),
                            "tercile_stable": None,
                            "verification_tier": tier,
                            "effective_from": str(row.get("effective_from") or ctx.as_of_date.isoformat()),
                        }
                        kg_macro_hops.append(hop)
                        kg_lines.append(
                            f"- [KG:MACRO|{tier}] {r_tk} biến động {sign_lbl} theo {m_vi} "
                            f"(beta={row.get('beta')}, p={row.get('p_value')})"
                        )

                if kg_macro_hops:
                    await ctx.evidence.register_graph_hops(kg_macro_hops)
                    lines.append("### Độ nhạy vĩ mô từ Đồ thị Tri thức (KG)")
                    lines.extend(kg_lines)
    except Exception as exc:  # noqa: BLE001
        _logger.warning("Macro KG sensitivity lookup degraded (%s): %s", type(exc).__name__, exc)

    return "\n".join(lines).strip(), {
        "macro_indicators_count": macro_count,
        "company_signals_count": company_sig_count,
        "kg_macro_hops_count": len(kg_macro_hops),
        "kg_hops": kg_macro_hops[:8],
    }


@function_tool(
    name="get_macro_context",
    description=(
        "Truy xuất dữ liệu vĩ mô PIT (lãi suất liên ngân hàng VNIBOR, lãi suất điều hành SBV, lãi vay Big4/NHTM, "
        "tỷ giá USD/VND, CPI, giá dầu Brent, lợi suất US 10Y, DXY, VIX, VN-Index, chế độ thị trường, khối ngoại theo ngành), "
        "tín hiệu định giá lịch sử 5 năm / room ngoại / giao dịch nội bộ của doanh nghiệp, và độ nhạy vĩ mô từ Đồ thị Tri thức."
    ),
    parameters={
        "type": "object",
        "properties": {
            "tickers": {
                "type": "array",
                "items": {"type": "string"},
                "maxItems": 3,
                "description": "Danh sách mã cần kiểm tra tín hiệu định giá 5 năm, khối ngoại, nội bộ và độ nhạy vĩ mô (tùy chọn).",
            },
            "macro_factor": {
                "type": "string",
                "description": (
                    "Tên biến vĩ mô cần quét các mã nhạy cảm trên sàn (tùy chọn), ví dụ: "
                    "'vninbr_interbank_rate', 'vnintr_interest_rate', 'usd_vnd_exchange', 'oil_price_brent', 'usd_10y_yield', 'vix'."
                ),
            },
        },
        "additionalProperties": False,
    },
    risk=ToolRisk.READ_ONLY,
    execution_mode=ToolExecutionMode.PARALLEL,
    timeout_seconds=12.0,
)
async def get_macro_context_tool(
    arguments: Mapping[str, Any],
    tool_ctx: ToolContext,
) -> ToolResult:
    ctx = _require_ctx(tool_ctx)
    started = time.perf_counter()
    allowed = ctx.principal.allowed_project_ids
    raw_tks = [
        tk
        for tk in coerce_str_list(arguments.get("tickers"), upper=True)
        if "*" in allowed or tk in allowed
    ][:3]
    macro_factor = str(arguments.get("macro_factor") or "").strip()
    content, meta = await build_macro_and_market_brief(
        ctx,
        raw_tks,
        macro_factor=macro_factor,
        include_company_signals=bool(raw_tks),
    )
    elapsed_ms = int((time.perf_counter() - started) * 1000)
    total_items = (
        meta["macro_indicators_count"] + meta["company_signals_count"] + meta["kg_macro_hops_count"]
    )
    await ctx.evidence.record_tool_trace(
        {
            "tool": "get_macro_context",
            "duration_ms": elapsed_ms,
            "tickers": raw_tks,
            "macro_factor": macro_factor or None,
            "returned_count": total_items,
        }
    )
    if not content:
        return ToolResult(
            content=f"STATUS=NOT_FOUND: Chưa có dữ liệu vĩ mô PIT khả dụng tại {ctx.as_of_date.isoformat()}.",
            details={"status": "NOT_FOUND", "returned_count": 0, "duration_ms": elapsed_ms},
        )
    return ToolResult(
        content=content,
        details={
            "status": "FOUND",
            "returned_count": total_items,
            "duration_ms": elapsed_ms,
            "kg_hops": meta["kg_hops"],
        },
    )


def build_research_tools() -> tuple[AgentTool, ...]:
    """Return the static 6-tool research bus tuple (constant order for LLM KV-cache prefix hits)."""
    return (
        screen_financial_universe_tool,
        search_corporate_filings_tool,
        hydrate_financial_tables_tool,
        query_knowledge_graph_tool,
        run_financial_calculator_tool,
        recall_session_memory_tool,
    )


def _build_run_calc_method_guide() -> str:
    from sag_api.research.skill_catalog import SKILL_CATALOG

    hints = "; ".join(f"{c.skill_code} ({c.method_id}): {c.index_hint}" for c in SKILL_CATALOG.values())
    return (
        "Chạy batch tối đa 12 bước tính toán Python có kiểm nguồn (GroundedCodeMode v2). "
        "Hỗ trợ `mode='fact'` (mặc định, trả `[CALC-n]`, chặn hằng số ngoài nguồn & mẫu số 0) và "
        "`mode='scenario'` (bắt buộc khai báo `assumptions: [{name, value, rationale}]`, trả `[SCEN-n]` cho độ nhạy/kịch bản). "
        f"Nguyên tắc kế toán nhanh: {hints}"
    )


@function_tool(
    name="read_filings",
    label="Đọc báo cáo doanh nghiệp & bảng thuyết minh (PIT)",
    description=(
        "Truy xuất đoạn văn bản `[C#]` từ BCTC, Thuyết minh quý, BCTN và tài liệu ĐHĐCĐ (khóa sổ PIT); "
        "đặt `want_tables=true` (hoặc truyền `table_ids`) để nạp kèm bảng tài chính 2D `VERIFIED` (`[TBL:...]`). "
        "Tự động hỗ trợ đọc cả báo cáo của các công ty con niêm yết đã phát hiện trên cây sở hữu."
    ),
    parameters={
        "type": "object",
        "properties": {
            "tickers": {"type": "array", "items": {"type": "string"}, "maxItems": 4},
            "question": {"type": "string", "description": "Câu hỏi tìm kiếm ngữ nghĩa trong báo cáo."},
            "vas_terms": {"type": "array", "items": {"type": "string"}, "maxItems": 5},
            "sub_doc_slots": {
                "type": "array",
                "items": {
                    "type": "string",
                    "enum": ["BCTC_AUDITED", "QUARTER_NOTES", "BCTN_CORE", "BCTN_PR", "AGM_TARGETS"],
                },
            },
            "fiscal_year": {"type": "integer"},
            "fiscal_quarter": {"type": "integer", "minimum": 0, "maximum": 4},
            "want_tables": {"type": "boolean", "default": False, "description": "True để nạp thêm bảng 2D VERIFIED liên quan."},
            "table_ids": {"type": "array", "items": {"type": "string"}, "maxItems": 4},
            "statement_kind": {"type": "string", "enum": ["IS", "BS", "CF", "NOTES", "ALL"], "default": "ALL"},
            "top_k": {"type": "integer", "minimum": 1, "maximum": 12, "default": 6},
        },
        "additionalProperties": False,
    },
    risk=ToolRisk.READ_ONLY,
    execution_mode=ToolExecutionMode.PARALLEL,
    timeout_seconds=25.0,
)
async def read_filings_tool(arguments: Mapping[str, Any], tool_ctx: ToolContext) -> ToolResult:
    import asyncio as _asyncio

    ctx = _require_ctx(tool_ctx)
    want_tables = bool(arguments.get("want_tables")) or bool(arguments.get("table_ids"))
    q_single = str(arguments.get("question") or "").strip()
    dense_qs = [q_single] if q_single else []
    vas_qs = coerce_str_list(arguments.get("vas_terms"))[:5]
    slots = normalize_disclosure_slots(arguments.get("sub_doc_slots"))
    fy = arguments.get("fiscal_year")
    fq = arguments.get("fiscal_quarter")
    years = [int(fy)] if is_strict_int(fy) else []
    quarters = [int(fq)] if is_strict_int(fq) else []
    top_k = max(3, min(12, safe_int(arguments.get("top_k"), 6)))

    if not dense_qs and not vas_qs and not want_tables:
        dense_qs = ["kết quả kinh doanh, thuyết minh doanh thu và kế hoạch"]

    async def _run_search() -> ToolResult:
        return await _execute_disclosure_search(
            tool_name="read_filings",
            ctx=ctx,
            raw_tickers=arguments.get("tickers"),
            dense_queries=dense_qs,
            vas_terms=vas_qs,
            slots_filter=slots,
            years_filter=years,
            quarters_filter=quarters,
            include_cross_ref=False,
            top_k=top_k,
        )

    if want_tables:
        tbl_args: dict[str, Any] = {}
        for k in ("tickers", "table_ids", "statement_kind", "fiscal_year"):
            if arguments.get(k) is not None:
                tbl_args[k] = arguments[k]
        coros = [hydrate_financial_tables_tool.execute(tbl_args, tool_ctx)]
        if dense_qs or vas_qs:
            coros.insert(0, _run_search())
        results = await _asyncio.gather(*coros, return_exceptions=True)
        parts: list[str] = []
        details: dict[str, Any] = {"want_tables": True}
        for res in results:
            if isinstance(res, BaseException):
                continue
            txt = str(res.content or "").strip()
            if txt:
                parts.append(txt)
            if isinstance(res.details, Mapping):
                for dk, dv in res.details.items():
                    if dk == "returned_count" and isinstance(details.get(dk), int) and isinstance(dv, int):
                        details[dk] = details[dk] + dv
                    else:
                        details[dk] = dv
        return ToolResult(
            content="\n\n".join(parts) or "STATUS=NOT_FOUND: Không tìm thấy đoạn văn bản hoặc bảng phù hợp.",
            details=details,
        )
    return await _run_search()


@function_tool(
    name="company_financials",
    label="BCTC chuẩn hóa, KPI ngành, rủi ro, kế hoạch ĐHĐCĐ & đối thủ",
    description=(
        "Tổng hợp dữ liệu tài chính tất định từ Core PG (khóa PIT, `[CALC-n]`): "
        "chọn một hoặc nhiều góc nhìn trong `views` (`statements`, `kpis`, `risks`, `plan_vs_actual`, `peers`)."
    ),
    parameters={
        "type": "object",
        "properties": {
            "tickers": {"type": "array", "items": {"type": "string"}, "minItems": 1, "maxItems": 6},
            "views": {
                "type": "array",
                "items": {
                    "type": "string",
                    "enum": ["statements", "kpis", "risks", "plan_vs_actual", "peers"],
                },
                "default": ["statements", "kpis"],
            },
            "statement_view": {
                "type": "string",
                "enum": ["recent_quarters", "annual_history", "ttm"],
                "default": "recent_quarters",
            },
            "periods": {"type": "integer", "minimum": 1, "maximum": 8, "default": 5},
            "fiscal_year": {"type": "integer"},
            "items": {"type": "array", "items": {"type": "string"}},
            "kpi_ids": {"type": "array", "items": {"type": "string"}},
        },
        "required": ["tickers"],
        "additionalProperties": False,
    },
    risk=ToolRisk.READ_ONLY,
    execution_mode=ToolExecutionMode.PARALLEL,
    timeout_seconds=20.0,
)
async def company_financials_tool(arguments: Mapping[str, Any], tool_ctx: ToolContext) -> ToolResult:
    import asyncio as _asyncio

    from sag_api.research.tools.analyst_tools import (
        check_plan_vs_actual_tool,
        compare_peers_tool,
        get_financial_statements_tool,
        get_sector_kpis_tool,
        scan_financial_risks_tool,
    )

    tickers = coerce_str_list(arguments.get("tickers"), upper=True)
    if not tickers:
        raise ValueError("Cần ít nhất 1 mã cổ phiếu hợp lệ.")
    raw_views = coerce_str_list(arguments.get("views"))
    views = [v for v in raw_views if v in {"statements", "kpis", "risks", "plan_vs_actual", "peers"}] or [
        "statements",
        "kpis",
    ]
    tasks: list[tuple[str, Any]] = []
    for v in dict.fromkeys(views):
        if v == "statements":
            a: dict[str, Any] = {
                "tickers": tickers,
                "view": str(arguments.get("statement_view") or "recent_quarters"),
                "periods": safe_int(arguments.get("periods"), 5),
            }
            if arguments.get("items") is not None:
                a["items"] = arguments["items"]
            tasks.append((v, get_financial_statements_tool.execute(a, tool_ctx)))
        elif v == "kpis":
            a = {"tickers": tickers}
            if arguments.get("fiscal_year") is not None:
                a["fiscal_year"] = arguments["fiscal_year"]
            if arguments.get("kpi_ids") is not None:
                a["kpi_ids"] = arguments["kpi_ids"]
            tasks.append((v, get_sector_kpis_tool.execute(a, tool_ctx)))
        elif v == "risks":
            tasks.append((v, scan_financial_risks_tool.execute({"tickers": tickers}, tool_ctx)))
        elif v == "plan_vs_actual":
            a = {"tickers": tickers}
            if arguments.get("fiscal_year") is not None:
                a["fiscal_year"] = arguments["fiscal_year"]
            tasks.append((v, check_plan_vs_actual_tool.execute(a, tool_ctx)))
        elif v == "peers" and len(tickers) >= 2:
            a = {"tickers": tickers}
            if arguments.get("fiscal_year") is not None:
                a["fiscal_year"] = arguments["fiscal_year"]
            tasks.append((v, compare_peers_tool.execute(a, tool_ctx)))

    results = await _asyncio.gather(*(c for _, c in tasks), return_exceptions=True)
    blocks: list[str] = []
    executed_views: list[str] = []
    for (v_name, _), out in zip(tasks, results, strict=True):
        if isinstance(out, BaseException):
            blocks.append(f"### [{v_name}] Lỗi: {out}")
            continue
        executed_views.append(v_name)
        blocks.append(f"### [{v_name}]\n{out.content}")
    return ToolResult(
        content="\n\n".join(blocks) or "Không có dữ liệu tài chính khả dụng.",
        details={"views": executed_views, "tickers": tickers},
    )


@function_tool(
    name="entity_graph",
    label="Đồ thị sở hữu công ty con/liên kết, đối thủ & độ nhạy vĩ mô",
    description=(
        "Truy vấn Đồ thị Tri thức 3 tầng (khóa PIT, `[KG:...]`): cây sở hữu công ty con/liên kết kèm % sở hữu, "
        "nhóm đối thủ cùng ngành (TRUE_PEER) và độ nhạy vĩ mô."
    ),
    parameters=query_knowledge_graph_tool.spec.parameters,
    risk=ToolRisk.READ_ONLY,
    execution_mode=ToolExecutionMode.PARALLEL,
    timeout_seconds=12.0,
)
async def entity_graph_tool(arguments: Mapping[str, Any], tool_ctx: ToolContext) -> ToolResult:
    return await query_knowledge_graph_tool.execute(arguments, tool_ctx)


@function_tool(
    name="world_context",
    label="Bối cảnh Vĩ mô, Giá hàng hóa, Thương mại & Chính sách (PIT)",
    description=(
        "Đọc Hub dữ liệu thế giới PIT (`<= as_of_date`) theo ngành của doanh nghiệp: giá hàng hóa (HRC, quặng sắt, "
        "than cốc, dầu Brent, khí đốt, đồng, nông sản) kèm biến động 1T/3T/1N và spread ngành xấp xỉ, chỉ số vĩ mô VN/Mỹ, "
        "dự báo IMF WEO, thương mại VN theo mã HS2, sự kiện thuế quan Federal Register, và tín hiệu thị trường 5 năm (`[CALC-n]`)."
    ),
    parameters={
        "type": "object",
        "properties": {
            "tickers": {"type": "array", "items": {"type": "string"}, "maxItems": 3},
            "sector": {"type": "string", "description": "Tùy chọn: mã ngành (VD BASIC_RESOURCES, BANKS, AGRICULTURE)."},
            "macro_factor": {"type": "string", "description": "Tùy chọn: tên yếu tố vĩ mô cần quét độ nhạy."},
        },
        "additionalProperties": False,
    },
    risk=ToolRisk.READ_ONLY,
    execution_mode=ToolExecutionMode.PARALLEL,
    timeout_seconds=15.0,
)
async def world_context_tool(arguments: Mapping[str, Any], tool_ctx: ToolContext) -> ToolResult:
    import asyncio as _asyncio

    from sag_api.research.world.hub_reader import build_world_context_brief

    ctx = _require_ctx(tool_ctx)
    started = time.perf_counter()
    allowed = ctx.principal.allowed_project_ids
    raw_tks = [
        tk for tk in coerce_str_list(arguments.get("tickers"), upper=True) if "*" in allowed or tk in allowed
    ][:3]
    sector = str(arguments.get("sector") or "").strip() or None
    macro_factor = str(arguments.get("macro_factor") or "").strip()

    hub_res, tape_res = await _asyncio.gather(
        build_world_context_brief(ctx, raw_tks, sector=sector, compact_desk=False),
        build_macro_and_market_brief(ctx, raw_tks, macro_factor=macro_factor, include_company_signals=bool(raw_tks)),
        return_exceptions=True,
    )
    parts: list[str] = []
    meta_out: dict[str, Any] = {}
    if not isinstance(hub_res, BaseException):
        h_txt, h_meta = hub_res
        if h_txt:
            parts.append(h_txt)
        meta_out.update(h_meta)
    if not isinstance(tape_res, BaseException):
        t_txt, t_meta = tape_res
        if t_txt:
            parts.append(t_txt)
        meta_out.update(t_meta)

    elapsed_ms = int((time.perf_counter() - started) * 1000)
    await ctx.evidence.record_tool_trace(
        {
            "tool": "world_context",
            "duration_ms": elapsed_ms,
            "tickers": raw_tks,
            "sector": meta_out.get("sector"),
            "returned_count": int(meta_out.get("series_count") or 0) + int(meta_out.get("macro_indicators_count") or 0),
        }
    )
    if not parts:
        return ToolResult(
            content=f"STATUS=NOT_FOUND: Chưa có dữ liệu bối cảnh thế giới/vĩ mô PIT khả dụng tại {ctx.as_of_date.isoformat()}.",
            details={"status": "NOT_FOUND", "duration_ms": elapsed_ms},
        )
    return ToolResult(
        content="\n\n".join(parts),
        details={"status": "FOUND", "duration_ms": elapsed_ms, **meta_out},
    )


@function_tool(
    name="external_news",
    label="Tin tức chính sách, thuế quan & diễn biến thị trường (PIT)",
    description=(
        "Tìm sự kiện chính sách/thuế quan (Federal Register trong Core PG) và tin tức từ Google News RSS (VI/EN), "
        "khóa chặt `pubDate <= as_of_date`. Trả tiêu đề, nguồn, ngày và đoạn ngắn gắn `[NEWS-n]` "
        "(bằng chứng nguồn ngoài hạng thấp — KHÔNG dùng số trong tin làm đầu vào `[CALC]`)."
    ),
    parameters={
        "type": "object",
        "properties": {
            "query": {"type": "string", "description": "Từ khóa tìm kiếm tin tức / chính sách / thuế quan."},
            "tickers": {"type": "array", "items": {"type": "string"}, "maxItems": 3},
            "sector": {"type": "string"},
            "lang": {"type": "string", "enum": ["vi", "en", "both"], "default": "vi"},
            "max_items": {"type": "integer", "minimum": 1, "maximum": 8, "default": 5},
        },
        "required": ["query"],
        "additionalProperties": False,
    },
    risk=ToolRisk.READ_ONLY,
    execution_mode=ToolExecutionMode.PARALLEL,
    timeout_seconds=12.0,
)
async def external_news_tool(arguments: Mapping[str, Any], tool_ctx: ToolContext) -> ToolResult:
    from sag_api.research.world.external_news import fetch_google_news_rss
    from sag_api.research.world.hub_reader import _resolve_sector_for_tickers

    ctx = _require_ctx(tool_ctx)
    started = time.perf_counter()
    query = str(arguments.get("query") or "").strip()
    tickers = coerce_str_list(arguments.get("tickers"), upper=True)[:3]
    sector = str(arguments.get("sector") or "").strip() or None
    raw_lang = str(arguments.get("lang") or "vi").strip().lower()
    lang: Literal["vi", "en", "both"] = raw_lang if raw_lang in ("vi", "en", "both") else "vi"  # type: ignore[assignment]
    max_items = max(1, min(8, safe_int(arguments.get("max_items"), 5)))

    raw_items: list[dict[str, Any]] = []
    # 1) Core PG policy_events (<= as_of_date)
    if ctx.core_reader is not None and hasattr(ctx.core_reader, "fetch_pit_world_hub_snapshot"):
        try:
            spec = _resolve_sector_for_tickers(ctx, tickers, explicit_sector=sector)
            hub = await ctx.core_reader.fetch_pit_world_hub_snapshot(
                ctx.as_of_date,
                hs_codes=spec.hs_codes,
                max_policy_events=min(4, max_items),
            )
            for pe in hub.get("policy_events") or ():
                pub_d = str(pe.get("published_at") or "")[:10]
                if pub_d and pub_d <= ctx.as_of_date.isoformat():
                    raw_items.append(
                        {
                            "title": str(pe.get("title") or ""),
                            "source": str(pe.get("source") or "us_federal_register"),
                            "published_date": pub_d,
                            "snippet": f"[{pe.get('event_type', 'POLICY')}] HS={','.join(pe.get('hs_codes') or ())}",
                            "url": str(pe.get("url") or ""),
                            "origin": "core_policy_events",
                        }
                    )
        except Exception as exc:  # noqa: BLE001
            _logger.warning("external_news policy_events lookup degraded: %s", exc)

    # 2) PIT-locked Google News RSS
    remaining = max(0, max_items - len(raw_items))
    if query and remaining > 0:
        rss_items = await fetch_google_news_rss(
            query,
            as_of_date=ctx.as_of_date,
            lang=lang,
            max_items=remaining,
        )
        raw_items.extend(rss_items)

    saved = await ctx.evidence.register_news_items(raw_items[:max_items])
    elapsed_ms = int((time.perf_counter() - started) * 1000)
    await ctx.evidence.record_tool_trace(
        {
            "tool": "external_news",
            "duration_ms": elapsed_ms,
            "query": query,
            "returned_count": len(saved),
        }
    )
    if not saved:
        return ToolResult(
            content=f"STATUS=NOT_FOUND: Không tìm thấy tin tức/chính sách hợp lệ <= {ctx.as_of_date.isoformat()}.",
            details={"status": "NOT_FOUND", "returned_count": 0, "duration_ms": elapsed_ms},
        )
    lines = [
        f"Tin tức & sự kiện chính sách nguồn ngoài (khóa PIT <= {ctx.as_of_date.isoformat()}, hạng thấp — không dùng làm đầu vào [CALC]):"
    ]
    for it in saved:
        snip = f" — {it['snippet']}" if it.get("snippet") else ""
        lines.append(f"- [{it['news_id']}] ({it['published_date']} | {it['source']}) {it['title']}{snip}")
    return ToolResult(
        content="\n".join(lines),
        details={"status": "FOUND", "returned_count": len(saved), "duration_ms": elapsed_ms, "news": saved},
    )


@function_tool(
    name="run_calc",
    label="Tính toán kiểm chứng & mô phỏng kịch bản (Python AST)",
    description=_build_run_calc_method_guide(),
    parameters=run_grounded_calc_tool.spec.parameters,
    risk=ToolRisk.READ_ONLY,
    execution_mode=ToolExecutionMode.PARALLEL,
    timeout_seconds=5.0,
)
async def run_calc_tool(arguments: Mapping[str, Any], tool_ctx: ToolContext) -> ToolResult:
    return await run_grounded_calc_tool.execute(arguments, tool_ctx)


def build_unified_brain_tools() -> tuple[AgentTool, ...]:
    """Return the consolidated 8-tool unified brain bus (`K4 = 8 <= 8`, constant order for KV cache)."""
    return (
        read_filings_tool,
        company_financials_tool,
        entity_graph_tool,
        world_context_tool,
        external_news_tool,
        run_calc_tool,
        screen_financial_universe_tool,
        recall_session_memory_tool,
    )


def build_research_tool_registry() -> ToolRegistry:
    return ToolRegistry(build_research_tools())
