"""Shared runtime primitives for the single Unified Adaptive Brain (`brain_common.py`).

Consolidates the minimal shared types and deterministic helpers formerly scattered across
legacy brain modules (`agent_runner.py`, `brief.py`, `brief_synthesizer.py`), plus
0-LLM deterministic Stage-7 clause pruning (`prune_stage7_flagged_lines`).
"""

from __future__ import annotations

import logging
import re
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

from sag_agent.types import Usage
from sag_api.research.tools.context import coerce_str_list

logger = logging.getLogger(__name__)

# Optional per-turn brain trace sink: `sink(stage, payload)`. `None` in production = zero overhead.
TraceSink = Callable[[str, dict[str, Any]], None]


def emit_trace(trace: TraceSink | None, stage: str, **payload: Any) -> None:
    """Record one brain-trace event; a failing sink is logged and never breaks the user turn."""
    if trace is None:
        return
    try:
        trace(stage, payload)
    except Exception as exc:  # noqa: BLE001
        logger.warning("Brain trace sink failed at stage %s: %s", stage, exc)


def usage_to_dict(usage: Usage) -> dict[str, int]:
    return {
        "requests": usage.requests,
        "input_tokens": usage.input_tokens,
        "output_tokens": usage.output_tokens,
        "cached_tokens": usage.cached_tokens,
    }


_INLINE_C_BADGE_RE = re.compile(r"\[C(\d+)\]")
_INLINE_CALC_BADGE_RE = re.compile(r"\[(CALC-\d+)\]")
_INLINE_SCEN_BADGE_RE = re.compile(r"\[(SCEN-\d+)\]")
_INLINE_MEM_BADGE_RE = re.compile(r"\[MEM:(M\d+)\]")
_INLINE_PORT_BADGE_RE = re.compile(r"\[PORT:([A-Z0-9._-]{1,16})\]")
_INLINE_SESS_BADGE_RE = re.compile(r"\[SESS:(S\d+)\]")
_INTERNAL_CLAIM_ID_RE = re.compile(r"(?:\s*\[(?:P|K)\d+\])+")
_SENTENCE_BOUNDARY_RE = re.compile(r"(?:\n|(?<=[.!?])\s+)")
_THINK_BLOCK_RE = re.compile(r"<think>(.*?)</think>\s*", re.IGNORECASE | re.DOTALL)
_META_PREAMBLE_LINE_RE = re.compile(
    r"^(?:tôi đã có (?:đủ|đầy đủ) dữ liệu|tôi cần (?:thêm|tra cứu|kiểm tra)|"
    r"dưới đây là phần tổng hợp|hãy tổng hợp câu trả lời|"
    r"để (?:trả lời|phân tích|kiểm tra)[^\n]{0,80},\s*tôi sẽ|bây giờ tôi sẽ tổng hợp)[^\n]*(?:\n+---\s*\n+|\n+)",
    re.IGNORECASE,
)


def strip_reasoning_tags(text: str) -> str:
    """Strip explicit `<think>...</think>` blocks, orphan leading `...</think>`, and meta-plan preambles."""
    if not text:
        return ""
    cleaned = _THINK_BLOCK_RE.sub("", text)
    close_idx = cleaned.lower().find("</think>")
    if close_idx != -1:
        cleaned = cleaned[close_idx + len("</think>") :].lstrip()
    open_idx = cleaned.lower().find("<think>")
    if open_idx != -1:
        cleaned = cleaned[:open_idx]
    cleaned = cleaned.lstrip()
    cleaned = _META_PREAMBLE_LINE_RE.sub("", cleaned).strip()
    return cleaned


def _summarize_tool_args(tool_name: str, arguments: Mapping[str, Any]) -> tuple[str, list[str], list[str]]:
    """Build a crisp Vietnamese argument preview + ticker/query lists for live UI streaming."""
    tickers = coerce_str_list(arguments.get("tickers"), upper=True)
    if not tickers and arguments.get("ticker") is not None:
        tickers = coerce_str_list(arguments.get("ticker"), upper=True)

    queries: list[str] = []
    if tool_name in {"search_disclosures", "search_corporate_filings", "read_filings"}:
        vas_qs = coerce_str_list(arguments.get("vas_terms") or arguments.get("bm25_vas_queries"))
        q_single = str(arguments.get("question") or arguments.get("query") or "").strip()
        dense_qs = [q_single] if q_single else coerce_str_list(arguments.get("dense_semantic_queries"))
        queries = list(dict.fromkeys([*vas_qs, *dense_qs]))[:4]
        slots = coerce_str_list(arguments.get("sub_doc_slots"), upper=True)
        fy = arguments.get("fiscal_year")
        fq = arguments.get("fiscal_quarter")
        period_lbl = f" · Q{fq}/{fy}" if (fy and fq) else (f" · FY{fy}" if fy else "")
        tk_txt = ", ".join(tickers) if tickers else "toàn danh mục"
        slot_txt = f" · {', '.join(slots)}" if slots else ""
        return f"Mã {tk_txt}{slot_txt}{period_lbl} ({len(vas_qs)} VAS + {len(dense_qs)} ngữ nghĩa)", tickers, queries

    if tool_name == "hydrate_financial_tables":
        tids = coerce_str_list(arguments.get("table_ids"))
        stmt = str(arguments.get("statement_kind") or "ALL").upper()
        fy = arguments.get("fiscal_year")
        parts: list[str] = []
        if tickers:
            parts.append(f"Mã {', '.join(tickers)}")
        if tids:
            parts.append(f"{len(tids)} mã bảng")
        if stmt != "ALL":
            parts.append(f"loại {stmt}")
        if fy:
            parts.append(f"FY{fy}")
        return " · ".join(parts) or "Nạp bảng tài chính 2D", tickers, tids[:4]

    if tool_name in {"query_knowledge_graph", "entity_graph"}:
        mf = str(arguments.get("macro_factor") or "").strip()
        parts = []
        if tickers:
            parts.append(f"Mã {', '.join(tickers)}")
        if mf:
            parts.append(f"yếu tố vĩ mô `{mf}`")
        return " · ".join(parts) or "Truy vấn đồ thị 3 tầng", tickers, ([mf] if mf else [])

    if tool_name in {"run_financial_calculator", "run_grounded_calc", "run_calc"}:
        desc = str(arguments.get("description") or "").strip()
        formula = str(arguments.get("formula") or "").strip()
        preview = f"{desc}: `{formula}`" if desc and desc != formula else f"`{formula}`"
        return preview[:160], tickers, ([formula] if formula else [])

    if tool_name == "screen_financial_universe":
        sectors = coerce_str_list(arguments.get("sectors"))
        sort_by = str(arguments.get("sort_by") or "").strip()
        parts = []
        if tickers:
            parts.append(f"Mã {', '.join(tickers)}")
        if sectors:
            parts.append(f"ngành {', '.join(sectors)}")
        if sort_by:
            parts.append(f"xếp theo `{sort_by}`")
        if arguments.get("use_default_quality_screen"):
            parts.append("4 trụ cột chất lượng")
        return " · ".join(parts) or "Sàng lọc toàn danh mục PIT", tickers, sectors[:3]

    if tool_name == "recall_session_memory":
        scope = str(arguments.get("scope") or "current_session")
        return f"Phạm vi: {scope}", tickers, []

    if tool_name in {
        "get_financial_statements",
        "get_sector_kpis",
        "scan_financial_risks",
        "compare_peers",
        "check_plan_vs_actual",
        "company_financials",
    }:
        tk_txt = ", ".join(tickers) if tickers else "toàn danh mục"
        fy = arguments.get("fiscal_year")
        view = arguments.get("view")
        views = coerce_str_list(arguments.get("views"))
        extra = f" · FY{fy}" if fy else (f" · {', '.join(views[:3])}" if views else (f" · {view}" if view else ""))
        return f"Mã {tk_txt}{extra}", tickers, []

    if tool_name in {"world_context", "get_macro_context"}:
        tk_txt = ", ".join(tickers) if tickers else "toàn thị trường"
        return f"Bối cảnh vĩ mô & ngành · {tk_txt}", tickers, []

    if tool_name == "external_news":
        q_txt = str(arguments.get("query") or "").strip()
        return (q_txt[:100] if q_txt else "Tin chính sách & thương mại"), tickers, ([q_txt] if q_txt else [])

    return tool_name, tickers, queries


@dataclass
class SentenceStreamGate:
    """Buffers turn deltas so tool preambles, `<think>` blocks, and hallucinated badges never leak into prose."""

    valid_cid_ceiling: Callable[[], int]
    valid_calc_ids: Callable[[], set[str]] | None = None
    valid_scen_ids: Callable[[], set[str]] | None = None
    valid_memory_ids: Callable[[], set[str]] | None = None
    valid_portfolio_symbols: Callable[[], set[str]] | None = None
    valid_session_ids: Callable[[], set[str]] | None = None
    lookahead_chars: int = 220
    _buffer: str = ""
    _suppressed_for_tool: bool = False
    _flushed_any_prose: bool = False
    _in_think_block: bool = False
    _extracted_thoughts: list[str] = field(default_factory=list)

    def reset_for_turn(self, *, tools_enabled: bool) -> None:
        self._buffer = ""
        self._suppressed_for_tool = False
        self._flushed_any_prose = False
        self._in_think_block = False
        self._tools_enabled = tools_enabled
        self._extracted_thoughts = []

    def mark_pending_tool_call(self) -> str:
        """Suppress prose output for this turn and return any buffered planning text as a thought."""
        self._suppressed_for_tool = True
        captured = strip_reasoning_tags(self._buffer)
        self._buffer = ""
        return captured

    def drain_extracted_thoughts(self) -> list[str]:
        if not self._extracted_thoughts:
            return []
        out = list(self._extracted_thoughts)
        self._extracted_thoughts.clear()
        return out

    def _strip_buffered_think(self) -> bool:
        buf = self._buffer
        if not buf:
            return self._in_think_block

        for match in _THINK_BLOCK_RE.finditer(buf):
            inner = (match.group(1) or "").strip()
            if inner:
                self._extracted_thoughts.append(inner)
        buf = _THINK_BLOCK_RE.sub("", buf)

        low = buf.lower()
        close_idx = low.find("</think>")
        if close_idx != -1:
            orphan = buf[:close_idx].strip()
            if orphan:
                self._extracted_thoughts.append(orphan)
            buf = buf[close_idx + len("</think>") :].lstrip()
            self._in_think_block = False
            low = buf.lower()

        open_idx = low.find("<think>")
        if open_idx != -1:
            buf = buf[:open_idx]
            self._in_think_block = True
        elif self._in_think_block:
            buf = ""

        self._buffer = buf
        return self._in_think_block

    def _sanitize_sentence(self, text: str) -> str:
        max_cid = max(0, int(self.valid_cid_ceiling()))
        allowed_calcs = set(self.valid_calc_ids()) if self.valid_calc_ids is not None else None
        allowed_scens = set(self.valid_scen_ids()) if self.valid_scen_ids is not None else None
        allowed_mems = set(self.valid_memory_ids()) if self.valid_memory_ids is not None else set()
        allowed_ports = (
            {str(s).strip().upper() for s in self.valid_portfolio_symbols() if str(s).strip()}
            if self.valid_portfolio_symbols is not None
            else set()
        )
        allowed_sess = set(self.valid_session_ids()) if self.valid_session_ids is not None else set()

        def _check_c(match: re.Match[str]) -> str:
            num = int(match.group(1))
            if 1 <= num <= max_cid:
                return match.group(0)
            return f"[C{num} UNVERIFIED_CLAIM]"

        def _check_calc(match: re.Match[str]) -> str:
            cid = match.group(1)
            if allowed_calcs is None or cid in allowed_calcs:
                return match.group(0)
            return ""

        def _check_scen(match: re.Match[str]) -> str:
            sid = match.group(1)
            if allowed_scens is None or sid in allowed_scens:
                return match.group(0)
            return f"[{sid} UNVERIFIED_CLAIM]"

        def _check_mem(match: re.Match[str]) -> str:
            mid = match.group(1)
            if mid in allowed_mems:
                return match.group(0)
            return f"[MEM:{mid} UNVERIFIED_CLAIM]"

        def _check_port(match: re.Match[str]) -> str:
            sym = match.group(1).upper()
            if sym in allowed_ports:
                return match.group(0)
            return f"[PORT:{sym} UNVERIFIED_CLAIM]"

        def _check_sess(match: re.Match[str]) -> str:
            sid = match.group(1)
            if sid in allowed_sess:
                return match.group(0)
            return f"[SESS:{sid} UNVERIFIED_CLAIM]"

        out = _INLINE_C_BADGE_RE.sub(_check_c, text)
        out = _INLINE_CALC_BADGE_RE.sub(_check_calc, out)
        out = _INLINE_SCEN_BADGE_RE.sub(_check_scen, out)
        out = _INLINE_MEM_BADGE_RE.sub(_check_mem, out)
        out = _INLINE_PORT_BADGE_RE.sub(_check_port, out)
        out = _INLINE_SESS_BADGE_RE.sub(_check_sess, out)
        out = _INTERNAL_CLAIM_ID_RE.sub("", out)
        return out

    def push_delta(self, delta: str) -> list[str]:
        if self._suppressed_for_tool or not delta:
            return []
        self._buffer += delta
        if self._strip_buffered_think():
            return []

        if not self._flushed_any_prose:
            self._buffer = _META_PREAMBLE_LINE_RE.sub("", self._buffer.lstrip())

        if getattr(self, "_tools_enabled", True):
            return []

        parts = _SENTENCE_BOUNDARY_RE.split(self._buffer)
        if len(parts) <= 1:
            return []

        last_match: re.Match[str] | None = None
        for m in _SENTENCE_BOUNDARY_RE.finditer(self._buffer):
            last_match = m
        if last_match is None:
            return []

        ready = self._buffer[: last_match.end()]
        self._buffer = self._buffer[last_match.end() :]
        self._flushed_any_prose = True
        return [self._sanitize_sentence(ready)]

    def flush_turn_end(self, *, has_tool_calls: bool) -> list[str]:
        if has_tool_calls or self._suppressed_for_tool:
            self._buffer = ""
            return []
        self._strip_buffered_think()
        if not self._flushed_any_prose:
            self._buffer = _META_PREAMBLE_LINE_RE.sub("", self._buffer.lstrip())
        if not self._buffer:
            return []
        out = self._sanitize_sentence(self._buffer)
        self._buffer = ""
        self._flushed_any_prose = True
        return [out]


@dataclass
class AgentTurnOutcome:
    answer_text: str
    agent_turns: int = 0
    tool_calls_count: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    cached_tokens: int = 0
    reasoning_tokens: int = 0
    thinking_duration_ms: int | None = None
    streamed_deltas: bool = False
    error_message: str | None = None
    extra_blindspots: list[dict[str, str]] = field(default_factory=list)
    activity_log: list[dict[str, Any]] = field(default_factory=list)
    playbook_id: str | None = None
    playbook_mode: str | None = None
    prefetched_tools: list[str] = field(default_factory=list)
    exposed_tools: list[str] = field(default_factory=list)
    follow_up_suggestions: list[str] = field(default_factory=list)
    round_cache_metrics: list[dict[str, Any]] = field(default_factory=list)


_STAGE7_BADGE_STRIP_RE = re.compile(
    r"\[(?:C\d+(?:\s+UNVERIFIED_CLAIM)?|TBL:[^\]]+|CALC-\d+(?:\s+UNVERIFIED_CLAIM)?|"
    r"SCEN-\d+(?:\s+UNVERIFIED_CLAIM)?|KG:[^\]]+|SCR:[^\]]+|"
    r"MEM:[^\]]+|PORT:[^\]]+|NEWS-\d+(?:\s+UNVERIFIED_CLAIM)?)\]"
)
_CLAUSE_SPLIT_RE = re.compile(r"(?<=[.;!?])\s+|;\s*")
_SUBCLAUSE_SPLIT_RE = re.compile(r",\s+(?=(?:nhưng|tuy nhiên|trong khi|còn|và|với|ước đạt|đạt)\b)", re.IGNORECASE)
_BULLET_PREFIX_RE = re.compile(r"^(\s*(?:[-*+•]|\d+[.)])\s+)")


def _norm_for_stage7_match(s: str) -> str:
    s_clean = _STAGE7_BADGE_STRIP_RE.sub(" ", s or "")
    s_clean = re.sub(r"[*_`|#>]+", " ", s_clean)
    return re.sub(r"\s+", " ", s_clean).strip().lower()


def _claim_matches_segment(seg: str, claim_txt: str) -> bool:
    if not claim_txt:
        return False
    compact_claim = re.sub(r"\s+", "", claim_txt.strip()).lower().replace(",", ".")
    compact_seg = re.sub(r"\s+", "", seg).lower().replace(",", ".")
    if compact_claim and compact_claim in compact_seg:
        return True
    raw_num = claim_txt.strip().split()[0]
    raw_num_vn = raw_num.replace(".", ",")
    return bool(raw_num and (raw_num in seg or (raw_num_vn and raw_num_vn in seg)))


def _prune_clauses_in_line(line: str, bad_claims: Sequence[str], *, has_unverified_badge: bool) -> str:
    """Remove only clauses containing flagged numbers or unverified badges; return '' if nothing substantive remains."""
    stripped = line.strip()
    if not stripped:
        return ""
    # Markdown table rows cannot have a single cell dropped without breaking column alignment: drop offending row.
    if stripped.startswith("|") and stripped.endswith("|"):
        return ""
    # Preserve leading bullet/list prefix while pruning clauses inside the body.
    m_prefix = _BULLET_PREFIX_RE.match(line)
    prefix = m_prefix.group(1) if m_prefix else ""
    body = line[len(prefix) :]

    # First split on sentence/semicolon boundaries; if a single sentence has sub-clauses, split those too.
    raw_parts = [p.strip() for p in _CLAUSE_SPLIT_RE.split(body) if p.strip()]
    expanded_parts: list[str] = []
    for part in raw_parts:
        sub_parts = [sp.strip() for sp in _SUBCLAUSE_SPLIT_RE.split(part) if sp.strip()]
        expanded_parts.extend(sub_parts if len(sub_parts) > 1 else [part])

    kept: list[str] = []
    for clause in expanded_parts:
        if has_unverified_badge and "UNVERIFIED_CLAIM" in clause:
            continue
        if any(_claim_matches_segment(clause, ct) for ct in bad_claims):
            continue
        kept.append(clause.rstrip(" ,;"))

    if not kept:
        return ""
    rejoined = ". ".join(p.rstrip(".") for p in kept if p.strip())
    if rejoined and not rejoined.endswith((".", "!", "?", ":")):
        rejoined += "."
    rejoined_clean = re.sub(r"\s{2,}", " ", rejoined).strip()
    if len(re.sub(r"[^0-9A-Za-zÀ-ỹ]+", "", rejoined_clean)) < 8:
        return ""
    return f"{prefix}{rejoined_clean}"


def prune_stage7_flagged_lines(
    *,
    answer_text: str,
    unsupported_claims: Sequence[Mapping[str, Any]],
    uncited_claims: Sequence[Mapping[str, Any]],
    rejected_citations: Sequence[Mapping[str, Any]],
    trace: TraceSink | None = None,
) -> tuple[str, bool]:
    """Deterministic 0-LLM Stage-7 clause pruner.

    Removes ONLY clauses containing numbers/citations flagged by Stage 7 while preserving surrounding
    verified clauses. Drops a line completely if no substantive verified clause remains.
    Never calls an LLM (`0` tokens, `0ms` network latency).
    """
    if not answer_text.strip() or (not unsupported_claims and not uncited_claims and not rejected_citations):
        return answer_text, False

    lines = answer_text.splitlines()
    norm_lines = [_norm_for_stage7_match(ln) for ln in lines]
    claims_by_line: dict[int, list[str]] = {}
    unverified_badge_lines: set[int] = set()

    def _match_line_index(excerpt: str, claim_txt: str = "") -> int | None:
        probe = _norm_for_stage7_match(excerpt)[:70]
        if probe:
            for idx, n_ln in enumerate(norm_lines):
                if probe in n_ln or (len(n_ln) >= 18 and n_ln[:50] in probe):
                    return idx
        for idx, ln in enumerate(lines):
            if _claim_matches_segment(ln, claim_txt):
                return idx
        return None

    for item in (*unsupported_claims, *uncited_claims):
        c_txt = str(item.get("claim_text") or "").strip()
        exc = str(item.get("sentence_excerpt") or "").strip()
        l_idx = _match_line_index(exc, c_txt)
        if l_idx is not None:
            claims_by_line.setdefault(l_idx, []).append(c_txt)

    for idx, ln in enumerate(lines):
        if "UNVERIFIED_CLAIM" in ln:
            unverified_badge_lines.add(idx)

    target_indices = set(claims_by_line.keys()) | unverified_badge_lines
    if not target_indices:
        emit_trace(trace, "stage7.prune", outcome="SKIPPED_NO_LINE_MATCHED", modified=False)
        return answer_text, False

    new_lines: list[str] = []
    pruned_count = 0
    dropped_count = 0
    for idx, ln in enumerate(lines):
        if idx not in target_indices:
            new_lines.append(ln)
            continue
        pruned = _prune_clauses_in_line(
            ln,
            claims_by_line.get(idx, ()),
            has_unverified_badge=idx in unverified_badge_lines,
        )
        if pruned:
            new_lines.append(pruned)
            pruned_count += 1
        else:
            dropped_count += 1

    # Strip orphaned empty markdown tables (header + |---| separator with 0 remaining data rows)
    cleaned_lines: list[str] = []
    i = 0
    while i < len(new_lines):
        cur = new_lines[i].strip()
        nxt = new_lines[i + 1].strip() if (i + 1) < len(new_lines) else ""
        if cur.startswith("|") and cur.endswith("|") and nxt.startswith("|") and re.fullmatch(r"[\|\s:\-]+", nxt):
            after = new_lines[i + 2].strip() if (i + 2) < len(new_lines) else ""
            if not (after.startswith("|") and after.endswith("|")):
                i += 2
                continue
        cleaned_lines.append(new_lines[i])
        i += 1

    rebuilt = re.sub(r"\n{3,}", "\n\n", "\n".join(cleaned_lines)).strip()
    if not rebuilt:
        # Keep original text if pruning removed every line so the user never receives an empty response;
        # the Stage-7 warning banner remains attached by the caller.
        emit_trace(trace, "stage7.prune", outcome="PRESERVED_NON_EMPTY", modified=False)
        return answer_text, False

    modified = rebuilt != answer_text.strip()
    emit_trace(
        trace,
        "stage7.prune",
        outcome="PRUNED",
        pruned_lines=pruned_count,
        dropped_lines=dropped_count,
        modified=modified,
    )
    return rebuilt, modified
