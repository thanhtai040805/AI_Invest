"""Unified Adaptive Brain — Single Bounded Research Orchestrator.

Single production brain (no parallel legacy brains, no intent/thinking regex gates, invariant
cache-friendly system prompt):
- Step 2 (0-Token Pre-Turn Hydrator): SQL/PIT facts + `EnterpriseUnderstandingWorkspace` +
  `<SELECTED_EXCERPT>` + `PIT Document Manifest` + Story Spine + Macro/Market Context.
- Vertical Axis (`LiveWorkingState`): 5-slot intra-turn ledger updated in Python after every
  tool batch (0 LLM tokens).
- Steps 3–5 (Bounded Single-Head Adaptive Loop): Thinking + budget + max tool rounds driven
  strictly by the decision router `reasoning_budget_tier`, parallel tool execution via
  `asyncio.gather`, `GroundedCodeMode` (`run_grounded_calc`), and code-enforced search circuit breakers.
- Step 6 & 7: Deterministic Stage-7 verification + 0-LLM clause pruning in `chat_orchestrator.py`,
  followed by verified delivery and `eu_v1` workspace commit.
"""

from __future__ import annotations

import asyncio
import logging
import re
import time
import uuid
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from sag_agent.tools import ToolContext, ToolRegistry
from sag_agent.types import (
    AgentMessage,
    CancellationToken,
    ModelProvider,
    ModelRequest,
    ToolCall,
    ToolProgress,
    Usage,
)
from sag_api.research.brain_common import (
    AgentTurnOutcome,
    _summarize_tool_args,
    strip_reasoning_tags,
)
from sag_api.research.tools.context import ResearchToolContext, coerce_str_list, is_strict_int
from sag_api.research.tools.research_tools import build_unified_brain_tools
from sag_api.research.working_state import (
    EnterpriseUnderstandingWorkspace,
    LiveWorkingState,
)

logger = logging.getLogger(__name__)

MAX_TOOL_ROUNDS = 3
MAX_TOOL_ROUNDS_THINKING = 3
MAX_LLM_CALLS_PER_TURN = 4  # Hard cost ceiling (K7 <= 4): <=3 tool rounds + 1 final synthesis
MAX_SEARCH_CALLS_PER_TURN = 2
MAX_SEARCH_CALLS_THINKING = 4
MAX_LOADED_METHODS_PER_TURN = 2
DEFAULT_UNIFIED_OVERALL_TIMEOUT_SECONDS = 120.0
DEFAULT_TOOL_TIMEOUT_SECONDS = 25.0
MAX_TOOL_RESULT_CHARS_IN_CONTEXT = 12_000  # Keep LLM context compact (~3.5k tokens/tool) while ctx.evidence holds full rows

_SEARCH_TOOL_NAMES: frozenset[str] = frozenset({"read_filings", "search_corporate_filings", "search_disclosures"})
_DESK_MAX_CHARS = 20_000  # <= 6,000 token budget for initial 0-token desk

_DOC_DEPENDENT_FOLLOWUP_RE = re.compile(
    r"(?:thuyết\s+minh|file\s*pdf|\bpdf\b|\bbctn\b|báo\s+cáo\s+thường\s+niên|"
    r"tài\s+liệu\s+đhđcđ|nghị\s+quyết\s+đhđcđ|chú\s+thích\s+bctc|bctc\s+kiểm\s+toán)",
    re.IGNORECASE | re.UNICODE,
)
_ROUTER_MIN_POLICY_CONFIDENCE = 0.55

# Pure router-tier policy table: reasoning_budget_tier -> (enable_thinking, thinking_budget, max_tool_rounds)
_BUDGET_TIER_POLICY: dict[str, tuple[bool, int, int]] = {
    "zero_tool": (False, 0, 0),
    "light_1_2_steps": (True, 300, 2),
    "standard_2_3_steps": (True, 600, 3),
    "deep_4_6_steps": (True, 900, 4),
}
_DEFAULT_BUDGET_TIER = "standard_2_3_steps"

_ORPHAN_LEADING_HEADING_RE = re.compile(r"^\s*(#{1,4})\s+([2-9])\.\s+", re.UNICODE)
_CALC_BADGE_RE = re.compile(r"\[(CALC-\d+)\]")
_CIT_BADGE_RE = re.compile(r"\[(C\d+)\]")

# Invariant, cache-friendly system prompt (0 parameters, never mutated across turns or rounds).
_UNIFIED_INVARIANT_SYSTEM_PROMPT = (
    "Bạn là Chuyên Viên Phân Tích Doanh Nghiệp Cao Cấp của AIInvest, chuyên phân tích doanh nghiệp "
    "niêm yết Việt Nam (chuẩn VAS) trên cả 3 chiều thời gian: quá khứ (BCTC/thuyết minh), hiện tại "
    "(vĩ mô/hàng hóa/thương mại/chính sách) và tương lai (kịch bản có giả định rõ ràng).\n\n"
    "1. TƯ DUY PHÂN TÍCH (STORY-FIRST & TỰ CHỦ):\n"
    "   - Đi thẳng vào bản chất vận hành và luận điểm cốt lõi thay vì khuôn mẫu 7 mục giáo khoa.\n"
    "   - Nếu bàn làm việc đã có số liệu BCTC/KPI `[CALC-#]`, không tốn lượt tính lại tỷ số sơ cấp; "
    "hãy chủ động dùng công cụ đọc báo cáo (BCTN, tài liệu ĐHĐCĐ, thuyết minh quý) để giải mã cơ chế "
    "kinh doanh thật, tiến độ dự án, cơ cấu công ty con/liên doanh và mâu thuẫn giữa kế hoạch với thực hiện.\n"
    "   - Đánh giá thanh khoản phải cộng Tiền + Đầu tư tài chính ngắn hạn; phân biệt Nợ vay chịu lãi "
    "với Tổng nợ phải trả. Kết nối bối cảnh vĩ mô, giá đầu vào/đầu ra, định giá lịch sử và dòng tiền "
    "thị trường khi có cơ chế truyền dẫn thực tế lên doanh nghiệp. Tối đa 1 bảng cô đọng khi cần so sánh.\n"
    "   - Kết bài bằng 2–3 điểm dễ gãy luận điểm (Thesis Breakers) gắn với biến số vận hành cụ thể.\n\n"
    "2. TƯ DUY ĐAN XEN (INTERLEAVED THINKING):\n"
    "   - Suy nghĩ ngắn gọn bằng tiếng Việt tự nhiên: quan sát dữ liệu vừa đọc -> xác định bất thường "
    "hoặc nút thắt lớn nhất -> quyết định bước tra cứu/tính toán tiếp theo. Khi câu hỏi có nhiều vế, "
    "tự rà soát và trả lời đủ mọi vế trong bài chính.\n"
    "   - Không nhắc tên hàm công cụ tiếng Anh hay tag hệ thống trong suy nghĩ; không viết câu dẫn thừa "
    "trước khi vào nội dung chính hoặc trước khi gọi công cụ.\n\n"
    "3. TRUNG THỰC CĂN CỨ (ZERO-HALLUCINATION & PIT):\n"
    "   - Mọi số liệu, phép tính và nhận định phải bám sát dữ liệu PIT trên bàn hoặc kết quả công cụ.\n"
    "   - Không bịa số, không tự chia nhẩm % hay đặt hằng số không nguồn; nếu cần tính độ nhạy hoặc "
    "kịch bản tương lai, dùng công cụ tính toán và ghi rõ giả định.\n"
    "   - Gắn mã nguồn có thật (`[C#]`, `[CALC-#]`, `[SCEN-#]`, `[TBL:...]`, `[KG:...]`, `[NEWS-#]`) "
    "ngay sau số liệu trọng yếu. Chỉ dùng `[C#]` khi trích đoạn đó có trong ngữ cảnh; số từ Core SQL "
    "hoặc vĩ mô gắn `[CALC-#]`. Không in placeholder `[CALC-*]` hay tag nội bộ.\n"
    "   - Khi công cụ trả `STATUS=NOT_FOUND` hoặc báo đã đóng tìm kiếm, dừng tìm lặp và nêu thẳng biến còn thiếu.\n\n"
    "4. TUÂN THỦ & GỢI Ý TIẾP THEO:\n"
    "   - Không khuyến nghị mua/bán hay giá mục tiêu; khi được hỏi thời điểm giao dịch, phân tích vị thế "
    "doanh nghiệp, định giá và bối cảnh thị trường kèm lưu ý miễn trừ trách nhiệm.\n"
    "   - Nếu có `<SELECTED_EXCERPT>`, tập trung giải thích đúng đoạn được chọn.\n"
    "   - Cuối bài đặt 2–3 câu hỏi đào sâu cụ thể trong khối `<FOLLOW_UPS>...</FOLLOW_UPS>` (mỗi dòng `- `), "
    "không đẩy vế bắt buộc của câu hỏi hiện tại vào đây và không gắn mã `[C#]`/`[CALC-#]` bên trong."
)


@dataclass
class UnifiedTurnResult:
    outcome: AgentTurnOutcome
    story_workspace: dict[str, Any] | None = None
    working_state: dict[str, Any] = field(default_factory=dict)
    located_tickers: list[str] = field(default_factory=list)
    rolling_summary: str | None = None
    semantic_audit_applied: bool = False
    circuit_breaker_events: list[str] = field(default_factory=list)
    dig_gate_triggered: bool = False
    thinking_enabled: bool = False
    thinking_trigger: str = "off"
    thinking_budget: int = 0
    investment_disclaimer_attached: bool = False
    follow_up_suggestions: list[str] = field(default_factory=list)


def build_unified_system_prompt() -> str:
    """Return the invariant, cache-friendly system prompt (0 parameters, identical across rounds & turns)."""
    return _UNIFIED_INVARIANT_SYSTEM_PROMPT


def resolve_reasoning_policy(
    route_decision: Mapping[str, Any],
) -> tuple[bool, int, int, str]:
    """Map router `reasoning_budget_tier` directly to `(enable_thinking, thinking_budget, max_tool_rounds, trigger)`.

    Zero regex or keyword inspection. When the router failed or returned low confidence,
    defaults cleanly to `standard_2_3_steps`.
    """
    if bool(route_decision.get("is_short_circuit")):
        return False, 0, 0, "short_circuit"

    fallback_used = bool(route_decision.get("fallback_used"))
    raw_conf = route_decision.get("confidence")
    low_conf = isinstance(raw_conf, (int, float)) and float(raw_conf) < _ROUTER_MIN_POLICY_CONFIDENCE
    raw_tier = str(route_decision.get("reasoning_budget_tier") or "").strip().lower()

    if fallback_used or low_conf or raw_tier not in _BUDGET_TIER_POLICY:
        eff_tier = _DEFAULT_BUDGET_TIER
        enable_th, budget, max_rounds = _BUDGET_TIER_POLICY[eff_tier]
        reason = "fallback_default" if (fallback_used or low_conf) else "default_standard"
        return enable_th, budget, max_rounds, f"router:{eff_tier}:{reason}"

    enable_th, budget, max_rounds = _BUDGET_TIER_POLICY[raw_tier]
    return enable_th, budget, max_rounds, f"router:{raw_tier}"


def resolve_initial_thinking_mode(
    *,
    route_decision: Mapping[str, Any],
) -> tuple[bool, str]:
    """Return `(enable_thinking, trigger)` purely from `route_decision`."""
    enable_th, _budget, _max_rounds, trigger = resolve_reasoning_policy(route_decision)
    return enable_th, trigger


def _decompose_obligations(query: str) -> list[str]:
    """Keep the original user query as the single obligation; the model decomposes sub-clauses in thinking."""
    clean = " ".join(str(query or "").split()).strip()
    return [clean] if clean else []


def _build_pit_document_manifest(
    ctx: ResearchToolContext,
    explicit_tickers: Sequence[str],
) -> tuple[str, bool]:
    """Build 1-3 line PIT archive inventory so the brain knows when unread filings exist (`S3B`/`S6`)."""
    target_tks = [str(t).strip().upper() for t in explicit_tickers if str(t).strip()]
    if not target_tks and ctx.session_ledger.active_episode_tickers:
        target_tks = list(ctx.session_ledger.active_episode_tickers[:3])

    matched_profiles = []
    if target_tks and ctx.catalog_profiles:
        tk_set = set(target_tks)
        matched_profiles = [
            p for p in ctx.catalog_profiles if str(p.get("ticker") or "").strip().upper() in tk_set
        ]

    if matched_profiles:
        entries: list[str] = []
        for p in matched_profiles[:4]:
            tk = str(p.get("ticker") or "").upper()
            cname = str(p.get("company_name") or tk)[:45]
            slots = p.get("available_slots") or p.get("doc_slots") or []
            slot_str = (
                ", ".join(str(s) for s in slots[:6])
                if slots
                else "BCTC, Thuyết minh chi tiết, BCTN, ĐHĐCĐ"
            )
            entries.append(f"{tk} ({cname}): {slot_str}")
        return (
            f"Kho PIT sẵn sàng tra cứu (tính đến {ctx.as_of_date.isoformat()}): " + " | ".join(entries),
            True,
        )

    if target_tks and any(tk in ctx.available_tickers for tk in target_tks):
        tks_in = [tk for tk in target_tks if tk in ctx.available_tickers]
        return (
            f"Kho PIT sẵn sàng tra cứu cho {', '.join(tks_in)} (đến {ctx.as_of_date.isoformat()}): "
            "BCTC, Thuyết minh chi tiết, BCTN, Tài liệu ĐHĐCĐ.",
            True,
        )

    if ctx.available_tickers:
        return (
            f"Kho PIT sẵn sàng tra cứu ({len(ctx.available_tickers)} mã đến {ctx.as_of_date.isoformat()}): "
            f"{', '.join(sorted(ctx.available_tickers)[:20])}.",
            True,
        )

    return "Kho PIT sẵn sàng tra cứu: (chưa có hồ sơ tài liệu bổ sung ngoài dữ kiện trên bàn).", False


def _load_enterprise_workspace(
    ctx: ResearchToolContext,
    explicit_tickers: Sequence[str],
) -> EnterpriseUnderstandingWorkspace:
    primary_tk = (
        str(explicit_tickers[0]).strip().upper()
        if explicit_tickers
        else (ctx.session_ledger.active_episode_tickers[0] if ctx.session_ledger.active_episode_tickers else "")
    )
    if primary_tk and primary_tk in ctx.session_ledger.story_workspaces:
        prior_sw = ctx.session_ledger.story_workspaces[primary_tk]
        raw_dict = (
            prior_sw.enterprise_understanding
            if getattr(prior_sw, "enterprise_understanding", None)
            else prior_sw.to_dict()
        )
        return EnterpriseUnderstandingWorkspace.from_story_workspace_dict(
            raw_dict,
            fallback_ticker=primary_tk,
            fallback_as_of_date=ctx.as_of_date.isoformat(),
        )
    return EnterpriseUnderstandingWorkspace(
        ticker=primary_tk,
        as_of_date=ctx.as_of_date.isoformat(),
    )


_REPAIR_LEAK_RE = re.compile(
    r"^(?:cảm ơn bạn đã kiểm định[^\n]*|tôi xác nhận lỗi[^\n]*|dưới đây là bản sửa[^\n]*)(?:\n+---\s*\n+|\n+)",
    re.IGNORECASE | re.UNICODE,
)
_META_OPENING_LEAK_RE = re.compile(
    r"^(?:tôi đã có đủ (?:tài liệu|dữ liệu)[^\n]{0,140}(?:bắt đầu\.?|phân tích\.?)?\s*)(?:\n+---\s*\n+|\n+)",
    re.IGNORECASE | re.UNICODE,
)
_REPAIR_TAG_RE = re.compile(r"\s*(?:—\s*Bản sửa|\(đã sửa\))", re.IGNORECASE | re.UNICODE)
_INTERNAL_LEAK_TAG_RE = re.compile(
    r"\s*(?:\[METHOD_CARD:\s*[^\]]+\]|\[CALC-\*\]|\[WORKING_STATE\])",
    re.IGNORECASE | re.UNICODE,
)

_THINKING_SCRUB_SUBS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\bCORE_FINANCIAL_SNAPSHOT\b", re.IGNORECASE), "bộ số liệu BCTC"),
    (re.compile(r"\bSTORY_SPINE_LEADS\b", re.IGNORECASE), "điểm nhấn hỏi đáp ĐHĐCĐ và chiến lược"),
    (re.compile(r"\bMACRO_AND_MARKET_CONTEXT\b", re.IGNORECASE), "bối cảnh vĩ mô và tín hiệu thị trường"),
    (re.compile(r"`?\bget_macro_context\b`?", re.IGNORECASE), "đối chiếu bối cảnh vĩ mô và dòng tiền thị trường"),
    (re.compile(r"</?FOLLOW_UPS>|\bFOLLOW_UPS\b", re.IGNORECASE), "gợi ý đào sâu tiếp theo"),
    (re.compile(r"\bWORKING_STATE\b", re.IGNORECASE), "mạch phân tích"),
    (re.compile(r"\bON_DESK_EVIDENCE\b", re.IGNORECASE), "dữ liệu trên bàn"),
    (re.compile(r"\bBCTN_CORE\b|\bBCTN_PR\b", re.IGNORECASE), "Báo cáo thường niên"),
    (re.compile(r"\bAGM_TARGETS\b", re.IGNORECASE), "Tài liệu ĐHĐCĐ"),
    (re.compile(r"\bQUARTER_NOTES\b", re.IGNORECASE), "Thuyết minh quý"),
    (re.compile(r"\bBCTC_AUDITED\b", re.IGNORECASE), "BCTC kiểm toán"),
    (re.compile(r"`?\bsearch_corporate_filings\b`?|`?\bsearch_disclosures\b`?", re.IGNORECASE), "tra cứu báo cáo"),
    (re.compile(r"`?\bhydrate_financial_tables\b`?", re.IGNORECASE), "mở bảng BCTC"),
    (re.compile(r"`?\bget_financial_statements\b`?", re.IGNORECASE), "xem BCTC chuẩn hóa"),
    (re.compile(r"`?\bget_sector_kpis\b`?", re.IGNORECASE), "đối chiếu chỉ số ngành"),
    (re.compile(r"`?\bscan_financial_risks\b`?", re.IGNORECASE), "rà soát rủi ro tài chính"),
    (re.compile(r"`?\bcompare_peers\b`?", re.IGNORECASE), "so sánh cùng ngành"),
    (re.compile(r"`?\bcheck_plan_vs_actual\b`?", re.IGNORECASE), "đối chiếu kế hoạch ĐHĐCĐ"),
    (re.compile(r"`?\brun_grounded_calc\b`?", re.IGNORECASE), "tính toán kiểm chứng"),
    (re.compile(r"`?\bload_analysis_method\b`?", re.IGNORECASE), "áp dụng khung phân tích"),
    (re.compile(r"`?\bquery_knowledge_graph\b`?", re.IGNORECASE), "đối chiếu chuỗi giá trị và đối thủ"),
    (re.compile(r"`?\bscreen_financial_universe\b`?", re.IGNORECASE), "sàng lọc doanh nghiệp toàn sàn"),
    (re.compile(r"`?\brecall_session_memory\b`?", re.IGNORECASE), "xem lại trao đổi trước đó"),
    (re.compile(r"theo đúng quy trình:\s*Story-First,?\s*", re.IGNORECASE), ""),
    (re.compile(r"\bStory-First\b", re.IGNORECASE), "tập trung vào câu chuyện doanh nghiệp"),
    (re.compile(r",?\s*không (?:rơi vào|viết) khuôn mẫu (?:báo cáo )?(?:giáo khoa )?7 mục", re.IGNORECASE), ""),
    (re.compile(r"khuôn mẫu (?:báo cáo )?(?:giáo khoa )?7 mục", re.IGNORECASE), "bố cục cứng nhắc"),
    (re.compile(r"\[METHOD_CARD:\s*[^\]]+\]", re.IGNORECASE), ""),
)


def _clean_visible_thinking_text(raw: str) -> str:
    """Scrub internal prompt/tool jargon from streamed reasoning prose while keeping natural Vietnamese intact."""
    text = raw or ""
    for pat, rep in _THINKING_SCRUB_SUBS:
        text = pat.sub(rep, text)
    return text


class _ThinkingStreamEmitter:
    """Coalesces token-level `reasoning_delta` into clean phrase-safe chunks for live SSE streaming."""

    def __init__(self, flush_chars: int = 48, holdback_chars: int = 32) -> None:
        self._buf: str = ""
        self._flush_chars = flush_chars
        self._holdback_chars = holdback_chars
        self._emitted_any = False

    def push(self, delta: str) -> str:
        if not delta:
            return ""
        self._buf += delta
        if "\n" in self._buf:
            cut = self._buf.rfind("\n") + 1
        elif len(self._buf) >= self._flush_chars + self._holdback_chars:
            limit = len(self._buf) - self._holdback_chars
            last_ws = self._buf.rfind(" ", 0, limit)
            if last_ws <= 0:
                return ""
            cut = last_ws + 1
        else:
            return ""
        ready = self._buf[:cut]
        self._buf = self._buf[cut:]
        cleaned = _clean_visible_thinking_text(ready)
        if not self._emitted_any:
            cleaned = cleaned.lstrip()
        if cleaned:
            self._emitted_any = True
        return cleaned

    def flush(self) -> str:
        if not self._buf:
            return ""
        rem = self._buf
        self._buf = ""
        cleaned = _clean_visible_thinking_text(rem)
        if not self._emitted_any:
            cleaned = cleaned.lstrip()
        if cleaned:
            self._emitted_any = True
        return cleaned

_SLOT_NATURAL_LABELS: dict[str, str] = {
    "BCTC_AUDITED": "BCTC kiểm toán",
    "QUARTER_NOTES": "Thuyết minh quý",
    "BCTN_CORE": "Báo cáo thường niên",
    "BCTN_PR": "Báo cáo thường niên",
    "AGM_TARGETS": "Tài liệu ĐHĐCĐ",
}

_STATEMENT_KIND_NATURAL_LABELS: dict[str, str] = {
    "IS": "Báo cáo kết quả kinh doanh",
    "BS": "Bảng cân đối kế toán",
    "CF": "Báo cáo lưu chuyển tiền tệ",
    "NOTES": "Bảng thuyết minh BCTC",
}

_METHOD_NATURAL_FLOW_VI: dict[str, tuple[str, str]] = {
    "business_model_and_unit_economics": (
        "Phân tích mô hình kinh doanh và cơ chế chi phí",
        "Tách riêng hiệu quả cửa hàng cũ với phần mở mới, đồng thời xem xét khả năng hấp thụ hay chuyển giá chi phí đầu vào.",
    ),
    "growth_contribution_vs_share": (
        "Tách tỷ trọng hiện tại khỏi đóng góp tăng trưởng",
        "Đối chiếu mức tăng tuyệt đối của từng mảng so với tổng mức tăng thay vì chỉ nhìn tỷ trọng cuối kỳ.",
    ),
    "mix_shift_margin": (
        "Kiểm tra tác động cơ cấu lên biên lợi nhuận",
        "Phân biệt phần biên cải thiện do dịch chuyển tỷ trọng sang mảng biên cao với diễn biến biên nội tại từng mảng.",
    ),
    "organic_vs_acquisition_bridge": (
        "Tách tăng trưởng nội tại khỏi yếu tố M&A",
        "Loại trừ phần doanh thu mới hợp nhất hoặc thoái vốn để đánh giá đúng sức tăng trưởng lõi.",
    ),
    "oneoff_tax_and_period_boundary": (
        "Tách khoản bất thường đúng kỳ và ranh giới thuế",
        "Giữ chặt ranh giới kỳ kế toán và cơ sở thuế khi tách lợi nhuận lõi khỏi các khoản thu nhập, chi phí một lần.",
    ),
    "cfo_vs_npat_quality": (
        "Đánh giá chất lượng lợi nhuận và dòng tiền kinh doanh",
        "Đối chiếu dòng tiền hoạt động với lợi nhuận sau thuế thông qua biến động phải thu, tồn kho và phải trả.",
    ),
    "capex_cycle_and_depreciation": (
        "Đánh giá chu kỳ đầu tư XDCB, khấu hao và nhu cầu vốn",
        "Đặt tiến độ mở rộng cạnh tổng vốn đầu tư và thời điểm tài sản mới bắt đầu ghi nhận khấu hao, chi phí lãi vay.",
    ),
    "jv_ownership_and_breakeven": (
        "Xác định ranh giới hạch toán liên doanh so với công ty con",
        "Phân biệt phần lợi nhuận ghi nhận theo tỷ lệ sở hữu dưới 50% với doanh thu và lợi nhuận hợp nhất toàn phần.",
    ),
    "debt_leverage_and_coverage": (
        "Rà soát cơ cấu nợ vay, tiền ròng và khả năng trả lãi",
        "Tách nợ ngắn hạn và dài hạn, đối chiếu lượng tiền nắm giữ cùng áp lực chi phí lãi vay.",
    ),
    "conditional_threshold_and_comparison": (
        "Chuẩn hóa mặt bằng so sánh và điều kiện cần đạt",
        "Đảm bảo cùng kỳ, cùng mẫu số so sánh và chỉ rõ ngưỡng cần đạt đối với các biến chưa công bố.",
    ),
}


def _format_date_vi(iso_date: str) -> str:
    parts = str(iso_date or "").strip().split("-")
    if len(parts) == 3 and all(p.isdigit() for p in parts):
        return f"{parts[2]}/{parts[1]}/{parts[0]}"
    return str(iso_date or "")


def _build_natural_framing_step(
    *,
    query: str,
    tickers: Sequence[str],
    as_of_iso: str,
    pre_method_id: str | None,
    has_selected_excerpt: bool,
    obligations: Sequence[str],
    timestamp_ms: int,
) -> dict[str, Any]:
    clean_tks = [str(t).strip().upper() for t in tickers if str(t).strip()]
    tk_str = ", ".join(clean_tks[:3])
    title = f"Xác định trọng tâm phân tích {tk_str}" if tk_str else "Xác định trọng tâm phân tích"
    as_of_vi = _format_date_vi(as_of_iso)

    if has_selected_excerpt:
        text = "Tập trung giải thích sâu nguồn số liệu, cơ chế vận hành và các điểm giới hạn của đoạn nội dung vừa chọn."
    elif pre_method_id and pre_method_id in _METHOD_NATURAL_FLOW_VI:
        m_title, m_desc = _METHOD_NATURAL_FLOW_VI[pre_method_id]
        text = f"{m_title}: {m_desc}"
    elif len(obligations) >= 2:
        text = (
            f"Tách rõ từng vế cần trả lời và kiểm tra báo cáo tài chính, thuyết minh công bố đến {as_of_vi}."
        )
    else:
        if tk_str:
            text = (
                f"Đối chiếu báo cáo thường niên, tài liệu ĐHĐCĐ và dữ liệu công bố đến {as_of_vi} "
                f"để làm rõ câu chuyện vận hành và sức khỏe tài chính của {tk_str}."
            )
        else:
            text = f"Đối chiếu các báo cáo và số liệu công bố đến {as_of_vi} để làm rõ trọng tâm câu hỏi."
    return {
        "id": "framing-1",
        "type": "thought",
        "turn": 0,
        "kind": "plan",
        "title": title,
        "text": text,
        "status": "done",
        "timestamp_ms": timestamp_ms,
    }


def _build_natural_tool_start(
    tool_name: str,
    arguments: Mapping[str, Any],
    fallback_tickers: Sequence[str],
) -> tuple[str, str, list[str], list[str], list[str]]:
    """Translate a tool invocation into calm, natural Vietnamese analyst prose."""
    _, arg_tks, arg_qs = _summarize_tool_args(tool_name, arguments)
    tks = list(arg_tks) if arg_tks else [str(t).strip().upper() for t in fallback_tickers if str(t).strip()][:3]
    tk_phrase = f" của {', '.join(tks[:3])}" if tks else ""
    slots = coerce_str_list(arguments.get("sub_doc_slots"), upper=True)

    if tool_name in {"read_filings", "search_corporate_filings", "search_disclosures"}:
        label = f"Đọc thuyết minh và báo cáo công bố{tk_phrase}"
        slot_names = [_SLOT_NATURAL_LABELS.get(s, s) for s in slots[:2]]
        qs = [str(q).strip() for q in arg_qs if str(q).strip()]
        if not qs:
            raw_qs = arguments.get("queries") or arguments.get("sub_queries") or ()
            if isinstance(raw_qs, (list, tuple)):
                qs = [str(q).strip() for q in raw_qs if str(q).strip()]
        if not qs:
            q_single = str(arguments.get("query") or arguments.get("question") or "").strip()
            if q_single:
                qs = [q_single]
        topic = qs[0][:110] if qs else ""
        for raw_slot, nice_slot in _SLOT_NATURAL_LABELS.items():
            topic = topic.replace(raw_slot, nice_slot)
        if topic and slot_names:
            args_preview = f"Tìm hiểu về {topic} trong {', '.join(slot_names)}."
        elif topic:
            args_preview = f"Tìm hiểu về {topic}."
        elif slot_names:
            args_preview = f"Kiểm tra thông tin trong {', '.join(slot_names)}."
        else:
            args_preview = "Tra cứu các đoạn thuyết minh liên quan trực tiếp tới câu hỏi."
        return label, args_preview, tks, qs[:3], slots

    if tool_name == "hydrate_financial_tables":
        stmt_kind = str(arguments.get("statement_kind") or "ALL").strip().upper()
        stmt_name = _STATEMENT_KIND_NATURAL_LABELS.get(stmt_kind, "bảng số liệu BCTC")
        fy = arguments.get("fiscal_year")
        fq = arguments.get("fiscal_quarter")
        period_str = ""
        if is_strict_int(fq) and 1 <= fq <= 4 and is_strict_int(fy):
            period_str = f" (Q{fq}/{fy})"
        elif is_strict_int(fy):
            period_str = f" (năm {fy})"
        label = f"Xem {stmt_name}{tk_phrase}{period_str}"
        q_hint = str(arguments.get("query") or "").strip()
        args_preview = (
            f"Đối chiếu số liệu liên quan tới {q_hint[:100]}."
            if q_hint
            else ""
        )
        return label, args_preview, tks, ([q_hint] if q_hint else []), slots

    if tool_name == "load_analysis_method":
        mid = str(arguments.get("method_id") or "").strip()
        m_title, m_desc = _METHOD_NATURAL_FLOW_VI.get(
            mid,
            ("Xác định góc độ phân tích chuyên sâu", "Áp dụng cách tiếp cận phù hợp với bản chất số liệu."),
        )
        return m_title, m_desc, tks, [], []

    if tool_name in {"run_calc", "run_grounded_calc"}:
        mode_lbl = "mô phỏng kịch bản" if str(arguments.get("mode") or "fact").lower() == "scenario" else "kiểm chứng chỉ tiêu"
        label = f"Tính toán và {mode_lbl}{tk_phrase}"
        raw_steps = arguments.get("steps")
        steps_seq = raw_steps if isinstance(raw_steps, (list, tuple)) else ()
        descs = [
            str(s.get("description") or "").strip()
            for s in steps_seq
            if isinstance(s, Mapping) and str(s.get("description") or "").strip()
        ]
        if descs:
            args_preview = f"Tính {', '.join(descs[:3])}" + ("…" if len(descs) > 3 else ".")
        else:
            args_preview = "Kiểm chứng các tỷ lệ, biên lợi nhuận và độ nhạy kịch bản từ số liệu gốc."
        return label, args_preview, tks, [], []

    if tool_name == "run_financial_calculator":
        desc = str(arguments.get("description") or "").strip()
        label = f"Tính toán chỉ tiêu tài chính{tk_phrase}"
        args_preview = f"Kiểm chứng {desc[:110]}." if desc else "Kiểm chứng phép tính từ số liệu báo cáo."
        return label, args_preview, tks, [], []

    if tool_name in {"world_context", "get_macro_context"}:
        mf = str(arguments.get("macro_factor") or "").strip()
        label = f"Đối chiếu bối cảnh thế giới, hàng hóa và vĩ mô{tk_phrase}"
        args_preview = (
            f"Kiểm tra tác động của yếu tố {mf} cùng giá hàng hóa, lãi suất, tỷ giá và dòng tiền."
            if mf
            else "Đối chiếu giá hàng hóa theo ngành, vĩ mô, dự báo IMF WEO, thương mại và dòng tiền thị trường."
        )
        return label, args_preview, tks, ([mf] if mf else []), []

    if tool_name == "external_news":
        q_news = str(arguments.get("query") or "").strip()
        label = f"Tra cứu tin tức chính sách và thị trường{tk_phrase}"
        args_preview = f"Tìm sự kiện thuế quan và tin tức về {q_news[:100]}." if q_news else "Tra cứu tin tức nguồn ngoài khóa PIT."
        return label, args_preview, tks, ([q_news] if q_news else []), []

    if tool_name in {"entity_graph", "query_knowledge_graph"}:
        label = f"Đối chiếu cấu trúc sở hữu và chuỗi giá trị{tk_phrase}"
        mf = str(arguments.get("macro_factor") or "").strip()
        args_preview = (
            f"Xem xét độ nhạy với {mf} và mối liên hệ với công ty con/đối thủ."
            if mf
            else "Xem xét cây công ty con/liên kết, đối thủ cùng ngành và độ nhạy vĩ mô."
        )
        return label, args_preview, tks, ([mf] if mf else []), []

    if tool_name == "company_financials":
        views = coerce_str_list(arguments.get("views"))
        label = f"Đối chiếu dữ liệu tài chính chuẩn hóa{tk_phrase}"
        args_preview = (
            f"Xem các góc nhìn: {', '.join(views[:4])}."
            if views
            else "Đối chiếu BCTC chuẩn hóa, KPI ngành, rủi ro và kế hoạch ĐHĐCĐ."
        )
        return label, args_preview, tks, [], []

    if tool_name == "screen_financial_universe":
        label = "Rà soát mặt bằng các doanh nghiệp trên sàn"
        sectors = coerce_str_list(arguments.get("sectors"))
        args_preview = (
            f"Đối chiếu các doanh nghiệp thuộc nhóm ngành {', '.join(sectors[:3])}."
            if sectors
            else "So sánh các chỉ tiêu cơ bản trên diện rộng để chọn nhóm đối chiếu."
        )
        return label, args_preview, tks, sectors[:3], []

    if tool_name == "recall_session_memory":
        label = "Xem lại nội dung đã trao đổi trước đó"
        args_preview = "Đối chiếu ngữ cảnh và các luận điểm từ lượt phân tích trước."
        return label, args_preview, tks, [], []

    if tool_name == "get_financial_statements":
        view = str(arguments.get("view") or "recent_quarters")
        view_vi = {"recent_quarters": "các quý gần nhất", "annual_history": "nhiều năm gần nhất", "ttm": "4 quý gần nhất (TTM)"}.get(view, "theo kỳ")
        return f"Đối chiếu số liệu BCTC chuẩn hóa{tk_phrase}", f"Xem chuỗi số liệu {view_vi}.", tks, [], []

    if tool_name == "get_sector_kpis":
        return f"Đối chiếu các chỉ số đặc thù ngành{tk_phrase}", "Kiểm tra biên lợi nhuận, hiệu quả sinh lời, vòng quay và sức khỏe tài chính.", tks, [], []

    if tool_name == "scan_financial_risks":
        return f"Rà soát rủi ro tài chính và chất lượng lợi nhuận{tk_phrase}", "Kiểm tra dòng tiền, đòn bẩy và các dấu hiệu cần lưu ý trên BCTC.", tks, [], []

    if tool_name == "check_plan_vs_actual":
        return f"Đối chiếu kế hoạch ĐHĐCĐ và thực hiện{tk_phrase}", "Kiểm tra tiến độ hoàn thành mục tiêu doanh thu, lợi nhuận ban lãnh đạo đề ra.", tks, [], []

    if tool_name == "compare_peers":
        return f"So sánh với doanh nghiệp cùng ngành{tk_phrase}", "Đặt hiệu quả kinh doanh và quy mô cạnh các đối thủ trực tiếp.", tks, [], []

    return "Tra cứu và đối chiếu dữ liệu", "", tks, arg_qs[:3], slots


def _build_natural_tool_outcome(
    tool_name: str,
    details: Mapping[str, Any],
    st_label: str,
    error_msg: str | None = None,
) -> tuple[str, dict[str, Any]]:
    """Build natural Vietnamese outcome prose and structured clickable evidence previews."""
    if st_label == "TOOL_ERROR" or error_msg:
        return "Không thể truy xuất dữ liệu cho bước này ở thời điểm hiện tại.", {"error": error_msg or "Tool error"}

    if tool_name in {"read_filings", "search_corporate_filings", "search_disclosures"}:
        sel_docs = list(details.get("selected_documents") or ())[:10]
        tbls = list(details.get("hydrated_tables") or ())[:6]
        ret = int(details.get("returned_count") or len(sel_docs) or len(tbls))
        if st_label == "NOT_FOUND" or (ret == 0 and not tbls):
            summary = "Chưa có thuyết minh tách riêng nội dung này trong các báo cáo đã công bố."
        elif tbls and sel_docs:
            summary = f"Tìm thấy {len(sel_docs)} đoạn thuyết minh và {len(tbls)} bảng số liệu liên quan."
        elif tbls:
            summary = f"Đã mở {len(tbls)} bảng số liệu BCTC để đối chiếu."
        else:
            summary = f"Tìm thấy {ret} đoạn thuyết minh liên quan."
        return summary, {"returned_count": ret, "selected_documents": sel_docs, "hydrated_tables": tbls}

    if tool_name == "hydrate_financial_tables":
        tbls = list(details.get("hydrated_tables") or ())[:6]
        ret = int(details.get("returned_count") or len(tbls))
        summary = (
            f"Đã mở {ret} bảng số liệu BCTC để đối chiếu."
            if ret > 0
            else "Chưa có bảng số liệu tương ứng cho kỳ báo cáo này."
        )
        return summary, {"returned_count": ret, "hydrated_tables": tbls}

    if tool_name in {"run_calc", "run_grounded_calc"}:
        raw_traces_in = details.get("traces")
        raw_traces = [
            t
            for t in (raw_traces_in if isinstance(raw_traces_in, (list, tuple)) else ())
            if isinstance(t, Mapping)
        ]
        calc_previews = [
            {
                "calc_id": str(t.get("calc_id") or t.get("scen_id") or ""),
                "formula": str(t.get("formula") or ""),
                "description": str(t.get("description") or ""),
                "formatted": str(t.get("formatted") or ""),
            }
            for t in raw_traces[:8]
            if t.get("calc_id") or t.get("scen_id")
        ]
        summary = (
            f"Hoàn tất {len(calc_previews)} phép tính kiểm chứng/kịch bản từ số liệu gốc."
            if calc_previews
            else "Chưa đủ đầu vào hợp lệ để hoàn tất phép tính."
        )
        return summary, {
            "calc_results": calc_previews,
            "calc_result": calc_previews[0] if calc_previews else None,
        }

    if tool_name in {"world_context", "get_macro_context"}:
        ret = int(details.get("returned_count") or 0) + int(details.get("series_count") or 0) + int(details.get("macro_indicators_count") or 0)
        kg_hops = list(details.get("kg_hops") or ())[:6]
        summary = (
            "Đã tổng hợp bối cảnh vĩ mô, giá hàng hóa và tín hiệu thị trường PIT."
            if st_label != "NOT_FOUND" and (ret > 0 or kg_hops)
            else "Chưa có dữ liệu bối cảnh vĩ mô khả dụng tại thời điểm PIT."
        )
        return summary, {"returned_count": ret, "kg_hops": kg_hops}

    if tool_name == "external_news":
        news = list(details.get("news") or ())[:6]
        ret = int(details.get("returned_count") or len(news))
        summary = (
            f"Thu thập {ret} tin tức/sự kiện chính sách hợp lệ trong cửa sổ PIT."
            if ret > 0
            else "Không tìm thấy tin tức/chính sách phù hợp trong cửa sổ PIT."
        )
        return summary, {"returned_count": ret}

    if tool_name == "run_financial_calculator":
        cid = str(details.get("calc_id") or "")
        fmt = str(details.get("formatted") or "")
        desc = str(details.get("description") or "")
        calc_one = (
            {
                "calc_id": cid,
                "formula": str(details.get("formula") or ""),
                "description": desc,
                "formatted": fmt,
            }
            if cid
            else None
        )
        summary = f"{desc}: {fmt}." if desc and fmt else (f"Kết quả: {fmt}." if fmt else "Hoàn tất phép tính.")
        return summary, {"calc_result": calc_one}

    if tool_name == "query_knowledge_graph":
        hops = list(details.get("kg_hops") or ())[:8]
        cnt = int(details.get("returned_hops") or len(hops))
        summary = (
            f"Ghi nhận {cnt} mối liên hệ về ngành và chuỗi giá trị."
            if cnt > 0
            else "Chưa ghi nhận thêm liên kết ngành đáng chú ý."
        )
        return summary, {"returned_count": cnt, "kg_hops": hops}

    if tool_name == "screen_financial_universe":
        rows = list(details.get("screening_preview") or ())[:6]
        ret = int(details.get("returned_count") or len(rows))
        summary = (
            f"Chọn lọc {ret} doanh nghiệp phù hợp để so sánh."
            if ret > 0
            else "Chưa có doanh nghiệp đáp ứng đồng thời các tiêu chí."
        )
        return summary, {"returned_count": ret, "screening_preview": rows}

    if tool_name == "recall_session_memory":
        cnt = int(details.get("count", details.get("recalled_turns", 0)) or 0)
        summary = (
            f"Đối chiếu lại {cnt} điểm đã trao đổi trước đó."
            if cnt > 0
            else "Chưa có ghi chú trước đó cần bổ sung."
        )
        return summary, {}

    if tool_name in {
        "company_financials",
        "entity_graph",
        "get_financial_statements",
        "get_sector_kpis",
        "scan_financial_risks",
        "check_plan_vs_actual",
        "compare_peers",
    }:
        cnt = int(details.get("returned_count") or 0)
        kg_h = details.get("kg_hops") or []
        summary = f"Đã cập nhật {cnt} nhóm chỉ tiêu đối chiếu." if cnt > 0 else "Hoàn tất đối chiếu dữ liệu."
        extra_d: dict[str, Any] = {"returned_count": cnt}
        if kg_h:
            extra_d["kg_hops"] = kg_h[:6]
        return summary, extra_d

    return "Hoàn tất bước đối chiếu.", {}


_FOLLOW_UP_TAG_RE = re.compile(
    r"(?:^|\n)(?:---\s*\n+)?<FOLLOW_UPS>\s*([\s\S]*?)(?:</FOLLOW_UPS>|$)\s*$",
    re.IGNORECASE,
)
_FOLLOW_UP_HEADING_FALLBACK_RE = re.compile(
    r"(?:^|\n)(?:---\s*\n+)?(?:#{2,4}\s*|\*\*)(?:Hướng đào sâu tiếp theo|Gợi ý (?:đào sâu|câu hỏi) tiếp theo|Bạn có thể hỏi tiếp)(?:\*\*)?\s*:?\s*\n([\s\S]+?)$",
    re.IGNORECASE | re.UNICODE,
)
_FOLLOW_UP_BADGE_STRIP_RE = re.compile(
    r"`?\[(?:C\d+|CALC-\d+|SCEN-\d+|NEWS-\d+|TBL:[^\]]+|SCR:[^\]]+|KG:[^\]]+|MEM:[^\]]+|CORE|SESS:[^\]]+)\]`?",
    re.IGNORECASE,
)


def filter_follow_up_suggestions(
    suggestions: Sequence[str],
    *,
    no_doc_tickers: set[str],
    primary_ticker: str = "",
) -> list[str]:
    """Deterministically drop PDF/note-reading follow-ups when target ticker(s) have `NO_DOC_COVERAGE`."""
    clean = [str(s).strip() for s in suggestions if str(s).strip()]
    if not clean or not no_doc_tickers:
        return clean
    primary_up = str(primary_ticker or "").strip().upper()
    primary_has_no_docs = bool(primary_up and primary_up in no_doc_tickers)
    out: list[str] = []
    for item in clean:
        if not _DOC_DEPENDENT_FOLLOWUP_RE.search(item):
            out.append(item)
            continue
        # If the suggestion asks to read filings/notes/PDFs, check if it targets a ticker with NO_DOC_COVERAGE
        mentioned = {tok for tok in re.findall(r"\b([A-Z][A-Z0-9]{2,4})\b", item)}
        if mentioned & no_doc_tickers:
            continue
        if not mentioned and primary_has_no_docs:
            continue
        out.append(item)
    return out


def _detect_no_doc_coverage_tickers(
    ctx: ResearchToolContext,
    scope_tickers: Sequence[str],
) -> set[str]:
    """Identify tickers in scope that have NO SAG documents at PIT (pure ledger/catalog check, 0 regex)."""
    no_doc: set[str] = {str(t).strip().upper() for t in ctx.evidence.unknown_requested_tickers if str(t).strip()}
    profile_docs_flag: dict[str, bool] = {}
    for prof in ctx.catalog_profiles or ():
        sym = str(prof.get("ticker") or "").strip().upper()
        if sym and "has_sag_docs" in prof:
            profile_docs_flag[sym] = bool(prof.get("has_sag_docs"))
    for tk in scope_tickers:
        sym = str(tk or "").strip().upper()
        if not sym:
            continue
        if sym in profile_docs_flag and not profile_docs_flag[sym]:
            no_doc.add(sym)
        elif ctx.available_tickers and sym not in ctx.available_tickers:
            no_doc.add(sym)
    return no_doc


def _enforce_desk_char_budget(sections: list[str], *, max_chars: int = _DESK_MAX_CHARS) -> list[str]:
    """Enforce <= 6,000-token (~20,000-char) initial desk budget without breaking XML boundaries."""
    total = sum(len(s) for s in sections)
    if total <= max_chars:
        return sections
    trimmed = list(sections)
    # Trim largest optional blocks first (`<STORY_SPINE_LEADS>`, `<MACRO_AND_MARKET_CONTEXT>`, `<CORE_FINANCIAL_SNAPSHOT>`)
    for tag_prefix in ("<STORY_SPINE_LEADS>", "<MACRO_AND_MARKET_CONTEXT>", "<CORE_FINANCIAL_SNAPSHOT>"):
        total = sum(len(s) for s in trimmed)
        if total <= max_chars:
            break
        excess = total - max_chars
        for idx, blk in enumerate(trimmed):
            if blk.startswith(tag_prefix) and len(blk) > 1200:
                close_tag = tag_prefix.replace("<", "</")
                keep_len = max(900, len(blk) - excess - len(close_tag) - 32)
                trimmed[idx] = blk[:keep_len].rstrip() + "\n... (rút gọn theo ngân sách bàn làm việc)\n" + close_tag
                break
    return trimmed


async def _hydrate_entity_profile_and_ownership(
    ctx: ResearchToolContext,
    tickers: Sequence[str],
    *,
    fs: Any = None,
) -> tuple[str, list[str], list[str]]:
    """0-Token Entity Profile Hydrator: segment drivers, BS note breakdowns, and KG ownership tree.

    - Re-wires `extract_segment_drivers` & `extract_balance_sheet_note_breakdowns` (`business_drivers.py`).
    - Loads PIT `OWNS_SUBSIDIARY` / `ASSOCIATE_OF` edges from KG; registers listed subsidiaries
      available in SAG so `read_filings` can read subsidiary filings automatically (e.g. GEX -> GEE, VGC).
    """
    clean_tks = [str(t).strip().upper() for t in tickers if str(t).strip()][:2]
    if not clean_tks:
        return "", [], []

    profile_lines: list[str] = []
    listed_subsidiaries: list[str] = []
    executed_steps: list[str] = []

    # 1) Ownership tree from KG (OWNS_SUBSIDIARY / ASSOCIATE_OF)
    try:
        kg_store = ctx.kg_store_override
        own_edges: list[dict[str, Any]] = []
        node_labels: dict[str, str] = {}
        if kg_store is not None and hasattr(kg_store, "get_subgraph_for_ticker"):
            for tk in clean_tks:
                subg = await kg_store.get_subgraph_for_ticker(tk, ctx.as_of_date)
                if isinstance(subg, Mapping):
                    own_edges.extend(subg.get("edges") or ())
                    for n in subg.get("nodes") or ():
                        if isinstance(n, Mapping) and n.get("node_id"):
                            node_labels[str(n["node_id"])] = str(n.get("label") or n["node_id"])
        else:
            async with ctx.session_factory() as db_session:
                if db_session is not None and hasattr(db_session, "scalars"):
                    from sag_api.research.kg_store import SQLAlchemyKGStore

                    store = SQLAlchemyKGStore(db_session)
                    for tk in clean_tks:
                        subg = await store.get_subgraph_for_ticker(tk, ctx.as_of_date)
                        if isinstance(subg, Mapping):
                            own_edges.extend(subg.get("edges") or ())
                            for n in subg.get("nodes") or ():
                                if isinstance(n, Mapping) and n.get("node_id"):
                                    node_labels[str(n["node_id"])] = str(n.get("label") or n["node_id"])

        if own_edges:
            registered_hops: list[dict[str, Any]] = []
            allowed_acls = ctx.principal.allowed_project_ids
            tree_items: list[str] = []
            for h in own_edges:
                src_id = str(h.get("src_node_id") or h.get("src_label") or "")
                dst_id = str(h.get("dst_node_id") or h.get("dst_label") or "")
                rel = str(h.get("relation_type") or "").upper()
                if rel not in ("OWNS_SUBSIDIARY", "ASSOCIATE_OF"):
                    continue
                # Only outgoing ownership from our target ticker(s)
                parent_match = next((tk for tk in clean_tks if f"TICKER:{tk}" in src_id.upper()), None)
                if not parent_match:
                    continue
                ev = h.get("evidence_json") if isinstance(h.get("evidence_json"), Mapping) else {}
                pct = h.get("ownership_pct") if h.get("ownership_pct") is not None else ev.get("ownership_pct")
                entity_lbl = str(ev.get("entity_name") or node_labels.get(dst_id) or h.get("dst_label") or dst_id).strip()
                pct_str = f" ({float(pct):.1f}%)" if isinstance(pct, (int, float)) else ""
                rel_vi = "Công ty con" if rel == "OWNS_SUBSIDIARY" else "Liên kết"

                m_sub = re.search(r"TICKER:([A-Z0-9]{2,10})", dst_id.upper())
                if m_sub:
                    sub_sym = m_sub.group(1)
                    if sub_sym != parent_match and ("*" in allowed_acls or sub_sym in allowed_acls):
                        if not ctx.available_tickers or sub_sym in ctx.available_tickers:
                            if sub_sym not in listed_subsidiaries:
                                listed_subsidiaries.append(sub_sym)
                    tree_items.append(f"{parent_match} -> {sub_sym} [{rel_vi}{pct_str}]")
                else:
                    tree_items.append(f"{parent_match} -> {entity_lbl[:72]} [{rel_vi}{pct_str}]")

                registered_hops.append(
                    {
                        "layer": "VALUE_CHAIN",
                        "src_label": f"TICKER:{parent_match}",
                        "relation_type": rel,
                        "dst_label": dst_id if dst_id.startswith("TICKER:") else entity_lbl,
                        "verification_tier": str(h.get("verification_tier") or "TABLE_VERIFIED"),
                        "effective_from": str(h.get("effective_from") or ctx.as_of_date.isoformat()),
                        "ownership_pct": float(pct) if isinstance(pct, (int, float)) else None,
                    }
                )
            if registered_hops:
                await ctx.evidence.register_graph_hops(registered_hops[:16])
                executed_steps.append(f"ownership_tree:{len(registered_hops)}")
            if listed_subsidiaries:
                await ctx.evidence.register_allowed_subsidiaries(listed_subsidiaries)
            if tree_items:
                profile_lines.append("**Cây sở hữu Công ty con / Liên kết (KG PIT `[KG:VALUE_CHAIN|TABLE_VERIFIED]`):**")
                profile_lines.extend(f"- {item}" for item in tree_items[:10])
                if listed_subsidiaries:
                    profile_lines.append(
                        f"- Công ty con/liên kết niêm yết có báo cáo trong kho SAG (được phép dùng `read_filings` đọc trực tiếp): "
                        f"**{', '.join(listed_subsidiaries)}**."
                    )
    except Exception as exc:  # noqa: BLE001
        logger.warning("Entity ownership tree hydration degraded (%s): %s", type(exc).__name__, exc)

    # 2) Segment Drivers & BS Note Breakdowns from verified SAG tables (0 LLM)
    try:
        verified_tables: list[dict[str, Any]] = []
        async with ctx.session_factory() as db_session:
            if db_session is not None:
                from sqlalchemy import select as sa_select

                from sag_api.db.models.stock_research import SagExtractedTable

                as_of_dt = datetime(ctx.as_of_date.year, ctx.as_of_date.month, ctx.as_of_date.day, 23, 59, 59, tzinfo=UTC)
                stmt = (
                    sa_select(SagExtractedTable)
                    .where(
                        SagExtractedTable.project_id.in_(clean_tks),
                        SagExtractedTable.verification_status == "VERIFIED",
                        SagExtractedTable.valid_from <= as_of_dt,
                    )
                    .order_by(SagExtractedTable.fiscal_year.desc(), SagExtractedTable.fiscal_quarter.desc())
                    .limit(40)
                )
                rows = (await db_session.execute(stmt)).scalars().all()
                for t in rows:
                    verified_tables.append(
                        {
                            "table_id": str(t.table_id),
                            "project_id": str(t.project_id),
                            "fiscal_year": t.fiscal_year,
                            "fiscal_quarter": t.fiscal_quarter,
                            "title": str(t.table_title or ""),
                            "table_title": str(t.table_title or ""),
                            "section_path": str(t.section_path or ""),
                            "page_from": int(t.page_from or 1),
                            "unit_raw": str(t.unit_raw or ""),
                            "unit_multiplier": float(t.unit_multiplier or 1.0),
                            "headers": list(t.headers_json or ()),
                            "rows": list(t.rows_json or ()),
                            "verification_status": str(t.verification_status),
                        }
                    )

        if verified_tables:
            from sag_api.research.analytics.business_drivers import (
                extract_balance_sheet_note_breakdowns,
                extract_segment_drivers,
            )

            seg_lines: list[str] = []
            note_lines: list[str] = []
            for tk in clean_tks:
                for drv in extract_segment_drivers(verified_tables, tk, fs=fs)[:4]:
                    tr = drv.get("calc_trace")
                    badge = ""
                    if isinstance(tr, Mapping):
                        saved = await ctx.evidence.register_calculator_trace(tr)
                        badge = f" [{saved['calc_id']}]"
                    summ = str(drv.get("summary_line") or "").strip()
                    if summ:
                        seg_lines.append(f"- {tk}: {summ}{badge}")
                for brk in extract_balance_sheet_note_breakdowns(fs, verified_tables, tk)[:3]:
                    tr = brk.get("calc_trace")
                    badge = ""
                    if isinstance(tr, Mapping):
                        saved = await ctx.evidence.register_calculator_trace(tr)
                        badge = f" [{saved['calc_id']}]"
                    summ = str(brk.get("summary_line") or "").strip()
                    if summ:
                        note_lines.append(f"- {tk}: {summ}{badge}")
            if seg_lines:
                executed_steps.append(f"segment_drivers:{len(seg_lines)}")
                profile_lines.append("**Cơ cấu mảng kinh doanh & biên mảng (Thuyết minh bộ phận VERIFIED):**")
                profile_lines.extend(seg_lines)
            if note_lines:
                executed_steps.append(f"bs_note_breakdowns:{len(note_lines)}")
                profile_lines.append("**Giải phẫu thuyết minh Bảng CĐKT (VERIFIED):**")
                profile_lines.extend(note_lines)
    except Exception as exc:  # noqa: BLE001
        logger.warning("Business driver hydration degraded (%s): %s", type(exc).__name__, exc)

    if not profile_lines:
        return "", executed_steps, listed_subsidiaries
    block = "<ENTITY_PROFILE>\n" + "\n".join(profile_lines) + "\n</ENTITY_PROFILE>"
    return block, executed_steps, listed_subsidiaries


def extract_follow_up_suggestions(text: str, *, max_items: int = 3) -> tuple[str, list[str]]:
    """Extract structured `<FOLLOW_UPS>...</FOLLOW_UPS>` (or legacy heading fallback) BEFORE Stage 7 verification.

    Stripping suggestions into `metadata.follow_up_suggestions` guarantees:
    1. Stage 7 numeric/citation verifier ONLY audits the real analytical prose (0 false warnings from suggestions).
    2. Frontend renders guaranteed 1-click follow-up buttons from typed metadata instead of brittle markdown regex.
    """
    raw = (text or "").strip()
    if not raw:
        return "", []

    match = _FOLLOW_UP_TAG_RE.search(raw)
    if match is None:
        match = _FOLLOW_UP_HEADING_FALLBACK_RE.search(raw)
    if match is None:
        return raw, []

    tail_lines = [ln.strip() for ln in match.group(1).splitlines() if ln.strip()]
    suggestions: list[str] = []
    seen_norm: set[str] = set()
    for ln in tail_lines:
        if re.match(r"^#{1,4}\s+", ln):
            return raw, []
        bm = re.match(r"^(?:[-•*]|\d+[.)])\s+(.+)$", ln)
        candidate = bm.group(1) if bm else ln
        cleaned = _FOLLOW_UP_BADGE_STRIP_RE.sub("", candidate)
        cleaned = cleaned.replace("**", "")
        cleaned = re.sub(r"\(\s*\)", "", cleaned)
        cleaned = cleaned.strip(" \"“”'‘’")
        cleaned = re.sub(r"\s+", " ", cleaned).strip()
        norm_key = cleaned.casefold()
        if 12 <= len(cleaned) <= 240 and norm_key not in seen_norm:
            seen_norm.add(norm_key)
            suggestions.append(cleaned)
        if len(suggestions) >= max_items:
            break

    body = raw[: match.start()].rstrip()
    body = re.sub(r"\n---\s*$", "", body).rstrip()
    # Even if <FOLLOW_UPS> was empty, never leak raw XML tags into the user-visible answer
    if not suggestions and "<follow_ups>" in raw.lower():
        return body, []
    if not suggestions:
        return raw, []
    return body, suggestions


def _strip_orphan_leading_heading(text: str) -> str:
    """Fix cosmetic `## 2. ...` heading and strip any leaked internal repair/method/meta-opening phrasing."""
    cleaned = (text or "").strip()
    cleaned = _REPAIR_LEAK_RE.sub("", cleaned).strip()
    cleaned = _META_OPENING_LEAK_RE.sub("", cleaned).strip()
    cleaned = _REPAIR_TAG_RE.sub("", cleaned)
    cleaned = _INTERNAL_LEAK_TAG_RE.sub("", cleaned)
    m = _ORPHAN_LEADING_HEADING_RE.match(cleaned)
    if m and not re.search(r"^\s*#{1,4}\s+1\.\s+", cleaned, re.MULTILINE):
        cleaned = _ORPHAN_LEADING_HEADING_RE.sub(r"\1 ", cleaned, count=1)
    return cleaned.strip()


async def _collect_model_turn(
    model: ModelProvider,
    request: ModelRequest,
    cancellation: CancellationToken,
    on_reasoning_delta: Callable[[str], Awaitable[None]] | None = None,
) -> tuple[str, str, tuple[ToolCall, ...], Usage]:
    text_parts: list[str] = []
    reasoning_parts: list[str] = []
    tool_calls: list[ToolCall] = []
    usage = Usage()
    async for chunk in model.stream_turn(request, cancellation):
        cancellation.raise_if_cancelled()
        if chunk.reasoning_delta:
            r_tok = str(chunk.reasoning_delta)
            reasoning_parts.append(r_tok)
            if on_reasoning_delta is not None:
                await on_reasoning_delta(r_tok)
        if chunk.text_delta:
            text_parts.append(chunk.text_delta)
        if chunk.tool_calls:
            tool_calls.extend(chunk.tool_calls)
        if chunk.usage is not None:
            usage = usage.plus(chunk.usage)
    return "".join(text_parts), "".join(reasoning_parts), tuple(tool_calls), usage


def _resolve_scope_tickers_zero_token(
    *,
    query: str,
    explicit_tickers: Sequence[str],
    ctx: ResearchToolContext,
) -> list[str]:
    """Resolve target ticker(s) at 0 LLM tokens: explicit -> query match -> active session episode."""
    resolved = [str(t).strip().upper() for t in explicit_tickers if str(t).strip()]
    if not resolved and query:
        from sag_api.research.chat_orchestrator import extract_query_tickers

        alias_map: dict[str, str] = {}
        for k, v in (ctx.alias_to_ticker or {}).items():
            if not isinstance(k, str) or not isinstance(v, str):
                continue
            k_norm = " ".join(k.split()).lower()
            v_norm = v.strip().upper()
            if len(k_norm) >= 3 and v_norm:
                alias_map[k_norm] = v_norm
        for p in ctx.catalog_profiles or ():
            tk = str(p.get("ticker") or "").strip().upper()
            if not tk:
                continue
            cname_raw = p.get("company_name")
            if isinstance(cname_raw, str):
                cname_norm = " ".join(cname_raw.split()).lower()
                if len(cname_norm) >= 4:
                    alias_map.setdefault(cname_norm, tk)
            for al in coerce_str_list(p.get("aliases")):
                al_norm = " ".join(al.split()).lower()
                if len(al_norm) >= 4:
                    alias_map.setdefault(al_norm, tk)
        matched, _ = extract_query_tickers(
            query,
            available_tickers=set(ctx.available_tickers) if ctx.available_tickers else None,
            alias_to_ticker=alias_map or None,
        )
        resolved = [t for t in matched if not ctx.available_tickers or t in ctx.available_tickers][:3]
    if not resolved and ctx.session_ledger.active_episode_tickers:
        resolved = [str(t).strip().upper() for t in ctx.session_ledger.active_episode_tickers[:2] if str(t).strip()]
    if not resolved and ctx.session_ledger.story_workspaces:
        resolved = [str(k).strip().upper() for k in ctx.session_ledger.story_workspaces.keys() if str(k).strip()][:2]
    return list(dict.fromkeys(resolved))


async def _hydrate_quarterly_derived_series(
    ctx: ResearchToolContext,
    fs: Any,
    tickers: Sequence[str],
    *,
    max_quarters: int = 8,
) -> list[str]:
    """Precompute 5-8 recent quarters of derived margins & YoY growth (0 LLM calls) as `[CALC-n]` traces.

    Eliminates mental division by the LLM (Stage-7 K9 = 0) for both corporate issuers
    (GPM, NPM, Revenue YoY, NPAT YoY) and banks (NIM proxy, CIR, Credit Cost, NII YoY, NPAT YoY).
    """
    from sag_api.research.analytics import PeriodRef
    from sag_api.research.facts import LookupStatus, Template

    blocks: list[str] = []
    for tk in tickers:
        tmpl = fs.templates.get(tk)
        if tmpl is None:
            continue
        q_periods = sorted({(f.fiscal_year, f.fiscal_quarter) for f in fs.facts_for(tk) if f.period_type == "Q"})[
            -max_quarters:
        ]
        if not q_periods:
            continue

        def _val(item: str, y: int, q: int, *, _tk: str = tk) -> float | None:
            res = fs.get(_tk, item, "Q", y, q)
            if res.status is LookupStatus.OK and res.fact is not None and res.fact.value is not None:
                return float(res.fact.value)
            return None

        inputs: dict[str, dict[str, Any]] = {}
        period_labels = [PeriodRef("Q", y, q).label for y, q in q_periods]

        if tmpl is Template.BANK:
            metric_specs: list[tuple[str, str]] = [
                ("nim_proxy", "NIM proxy (NII×4/Tổng TS)"),
                ("cir", "CIR (Chi phí HĐ/TOI)"),
                ("credit_cost", "Chi phí tín dụng (DP×4/Dư nợ)"),
                ("nii_yoy", "Tăng trưởng NII YoY"),
                ("npat_yoy", "Tăng trưởng LNST YoY"),
            ]
            grid: dict[str, list[str]] = {k: [] for k, _ in metric_specs}
            latest_primary: float | None = None
            for (y, q), p_lbl in zip(q_periods, period_labels, strict=True):
                nii = _val("nii", y, q)
                toi = _val("toi", y, q)
                opex = _val("opex", y, q)
                prov = _val("credit_provision_expense", y, q)
                loans = _val("customer_loans_gross", y, q)
                assets = _val("total_assets", y, q)
                nii_prev = _val("nii", y - 1, q)
                npat = _val("npat", y, q)
                npat_prev = _val("npat", y - 1, q)

                nim_proxy = (nii * 4.0) / assets if (nii is not None and assets is not None and assets > 0) else None
                cir = abs(opex) / toi if (opex is not None and toi is not None and toi > 0) else None
                credit_cost = (
                    (abs(prov) * 4.0) / loans
                    if (prov is not None and loans is not None and loans > 0)
                    else (abs(prov) / toi if (prov is not None and toi is not None and toi > 0) else None)
                )
                nii_yoy = (
                    (nii - nii_prev) / abs(nii_prev)
                    if (nii is not None and nii_prev is not None and abs(nii_prev) > 0)
                    else None
                )
                npat_yoy = (
                    (npat - npat_prev) / abs(npat_prev)
                    if (npat is not None and npat_prev is not None and abs(npat_prev) > 0)
                    else None
                )

                vals_map = {
                    "nim_proxy": nim_proxy,
                    "cir": cir,
                    "credit_cost": credit_cost,
                    "nii_yoy": nii_yoy,
                    "npat_yoy": npat_yoy,
                }
                if nim_proxy is not None:
                    latest_primary = nim_proxy
                for m_key, m_val in vals_map.items():
                    if m_val is not None:
                        inputs[f"{m_key}@{p_lbl}"] = {"value": m_val, "unit": "RATIO"}
                        grid[m_key].append(f"{m_val * 100:.2f}%")
                    else:
                        grid[m_key].append("-")

            if not inputs:
                continue
            saved = await ctx.evidence.register_calculator_trace(
                {
                    "formula": "quarterly_bank_derived_series",
                    "description": f"Chuỗi NIM proxy, CIR & chi phí tín dụng theo quý {tk} ({len(q_periods)} quý gần nhất)",
                    "inputs": inputs,
                    "result": latest_primary,
                    "formatted": f"{latest_primary * 100:.2f}%" if latest_primary is not None else "",
                    "ticker": tk,
                    "format_style": "percent",
                    "source": "DETERMINISTIC_QUARTERLY_SERIES",
                }
            )
            cid = str(saved["calc_id"])
            rows_txt = ["\t".join(["Chỉ tiêu dẫn xuất", *period_labels])]
            for m_key, m_lbl in metric_specs:
                if any(cell != "-" for cell in grid[m_key]):
                    rows_txt.append("\t".join([m_lbl, *grid[m_key]]))
            blocks.append(f"[{cid}] {tk} (Ngân hàng) — Chuỗi tỷ số dẫn xuất theo quý (PIT {ctx.as_of_date.isoformat()})\n" + "\n".join(rows_txt))
        else:
            rev_item = "net_premium" if tmpl is Template.INSURANCE else "revenue_net"
            gp_item = "insurance_gross_profit" if tmpl is Template.INSURANCE else "gross_profit"
            metric_specs = [
                ("gpm", "Biên lợi nhuận gộp (GPM)"),
                ("npm", "Biên lợi nhuận ròng (NPM)"),
                ("rev_yoy", "Tăng trưởng Doanh thu YoY"),
                ("npat_yoy", "Tăng trưởng LNST YoY"),
            ]
            grid = {k: [] for k, _ in metric_specs}
            latest_primary = None
            for (y, q), p_lbl in zip(q_periods, period_labels, strict=True):
                rev = _val(rev_item, y, q)
                gp = _val(gp_item, y, q)
                npat = _val("npat_parent", y, q)
                npat_item = "npat_parent"
                if npat is None:
                    npat = _val("npat", y, q)
                    npat_item = "npat"
                rev_prev = _val(rev_item, y - 1, q)
                npat_prev = _val(npat_item, y - 1, q)

                gpm = gp / rev if (gp is not None and rev is not None and rev > 0) else None
                npm = npat / rev if (npat is not None and rev is not None and rev > 0) else None
                rev_yoy = (
                    (rev - rev_prev) / abs(rev_prev)
                    if (rev is not None and rev_prev is not None and abs(rev_prev) > 0)
                    else None
                )
                npat_yoy = (
                    (npat - npat_prev) / abs(npat_prev)
                    if (npat is not None and npat_prev is not None and abs(npat_prev) > 0)
                    else None
                )

                vals_map = {"gpm": gpm, "npm": npm, "rev_yoy": rev_yoy, "npat_yoy": npat_yoy}
                if gpm is not None:
                    latest_primary = gpm
                elif npm is not None and latest_primary is None:
                    latest_primary = npm
                for m_key, m_val in vals_map.items():
                    if m_val is not None:
                        inputs[f"{m_key}@{p_lbl}"] = {"value": m_val, "unit": "RATIO"}
                        grid[m_key].append(f"{m_val * 100:.2f}%")
                    else:
                        grid[m_key].append("-")

            if not inputs:
                continue
            saved = await ctx.evidence.register_calculator_trace(
                {
                    "formula": "quarterly_derived_series",
                    "description": f"Chuỗi biên lợi nhuận & tăng trưởng YoY theo quý {tk} ({len(q_periods)} quý gần nhất)",
                    "inputs": inputs,
                    "result": latest_primary,
                    "formatted": f"{latest_primary * 100:.2f}%" if latest_primary is not None else "",
                    "ticker": tk,
                    "format_style": "percent",
                    "source": "DETERMINISTIC_QUARTERLY_SERIES",
                }
            )
            cid = str(saved["calc_id"])
            rows_txt = ["\t".join(["Chỉ tiêu dẫn xuất", *period_labels])]
            for m_key, m_lbl in metric_specs:
                if any(cell != "-" for cell in grid[m_key]):
                    rows_txt.append("\t".join([m_lbl, *grid[m_key]]))
            blocks.append(f"[{cid}] {tk} ({tmpl.value}) — Chuỗi biên & tăng trưởng YoY theo quý (PIT {ctx.as_of_date.isoformat()})\n" + "\n".join(rows_txt))
    return blocks


async def _hydrate_core_financial_desk(
    ctx: ResearchToolContext,
    tickers: Sequence[str],
    *,
    light_mode: bool = False,
) -> tuple[str, list[str]]:
    """0-Token Step 2 Hydrator: loads standardized Q/TTM statements, sector KPIs, and (on deep turns) risk flags + footprints."""
    clean_tks = [str(t).strip().upper() for t in tickers if str(t).strip()][:2]
    if not clean_tks or ctx.core_reader is None:
        return "", []

    from sag_api.research.story_footprints import extract_numeric_footprints
    from sag_api.research.tools.analyst_tools import (
        _fact_set,
        get_financial_statements_tool,
        get_sector_kpis_tool,
        scan_financial_risks_tool,
    )

    try:
        fs = await _fact_set(ctx, clean_tks)
    except Exception:  # noqa: BLE001
        return "", []

    async def _noop_prog(_prog: ToolProgress) -> None:
        return None

    def _tctx(step: str) -> ToolContext:
        return ToolContext(
            run_id="uab-hydrate",
            tool_call_id=f"uab-hydrate-{step}",
            data=ctx,
            cancellation=CancellationToken(),
            _on_progress=_noop_prog,
        )

    coros: list[tuple[str, Any]] = [
        (
            "get_financial_statements",
            get_financial_statements_tool.execute(
                {"tickers": clean_tks, "view": "recent_quarters", "periods": 5},
                _tctx("fs"),
            ),
        ),
        ("get_sector_kpis", get_sector_kpis_tool.execute({"tickers": clean_tks}, _tctx("kpis"))),
    ]
    if not light_mode:
        coros.append(
            ("scan_financial_risks", scan_financial_risks_tool.execute({"tickers": clean_tks}, _tctx("risks")))
        )
    results = await asyncio.gather(*(c for _, c in coros), return_exceptions=True)

    sections: list[str] = []
    executed: list[str] = []
    for (step_name, _), out in zip(coros, results, strict=True):
        if isinstance(out, BaseException):
            continue
        txt = str(getattr(out, "content", "") or "").strip()
        if not txt or txt.startswith("MIXED_TEMPLATES") or txt == "Không có số liệu BCTC hợp lệ.":
            continue
        executed.append(step_name)
        sections.append(f"### [{step_name}]\n{txt}")

    derived_blocks = await _hydrate_quarterly_derived_series(ctx, fs, clean_tks)
    if derived_blocks:
        executed.append("quarterly_derived_series")
        sections.append("### [Chuỗi dẫn xuất theo quý]\n" + "\n\n".join(derived_blocks))

    footprint_blocks: list[str] = []
    if not light_mode:
        for tk in clean_tks:
            try:
                fp = extract_numeric_footprints(fs, tk)
                rendered_fp = fp.render_for_architect().strip()
                if rendered_fp:
                    footprint_blocks.append(rendered_fp)
            except Exception:  # noqa: BLE001
                continue
    if footprint_blocks:
        executed.append("numeric_footprints")
        sections.append("### [Dấu chân chuyển dịch cấu trúc]\n" + "\n\n".join(footprint_blocks))

    if not sections:
        return "", []

    block = (
        "<CORE_FINANCIAL_SNAPSHOT>\n"
        "Dữ liệu BCTC chuẩn hóa theo quý/TTM, KPI đặc thù ngành (gồm Tiền + ĐTTC ngắn hạn, Nợ vay chịu lãi, "
        "vòng quay DIO/DSO, CFO/LNST) và dấu chân chuyển dịch dưới đây ĐÃ ĐƯỢC TÍNH SẴN (0 LLM token, khóa sổ PIT). "
        "Hãy dùng trực tiếp kèm đúng mã `[CALC-#]` tương ứng — KHÔNG đốt lượt để bấm tính lại các tỷ số cơ bản này.\n"
        "LƯU Ý BẮT BUỘC: Khối này CHỈ có số liệu tài chính, KHÔNG chứa câu chuyện vận hành (số cửa hàng, tiến độ từng chuỗi/nhà máy, "
        "kế hoạch ĐHĐCĐ, cơ cấu sở hữu liên doanh, động lực tăng trưởng thực địa). Khi phân tích doanh nghiệp, BẮT BUỘC gọi "
        "`read_filings` đọc BCTN / ĐHĐCĐ / Thuyết minh quý TRƯỚC KHI viết câu chuyện — TUYỆT ĐỐI CẤM dùng trí nhớ "
        "huấn luyện cũ để bịa mô hình kinh doanh hoặc viết mã `[C#]` khi chưa truy xuất tài liệu!\n\n"
        + "\n\n".join(sections)
        + "\n</CORE_FINANCIAL_SNAPSHOT>"
    )
    return block, executed


async def _hydrate_story_spine_leads(
    ctx: ResearchToolContext,
    tickers: Sequence[str],
    *,
    limit_per_ticker: int = 4,
) -> tuple[str, int]:
    """0-Token Intrinsic Company Story Spine hydrator (`Tier 2/3` AGM Q&A + strategic shifts, Stage-7 verified `[C#]`)."""
    clean_tks = [str(t).strip().upper() for t in tickers if str(t).strip()][:2]
    if not clean_tks:
        return "", 0
    try:
        async with ctx.session_factory() as db_session:
            if db_session is None:
                return "", 0
            from sqlalchemy import select as sa_select

            from sag_api.db.models import DocumentVersion
            from sag_api.research.chat_orchestrator import RetrievedResearchSection
            from sag_api.research.epistemic_foundation import is_residual_english_mirror
            from sag_api.research.market_pulse import load_pit_structural_pointers
            from sag_api.research.quote_verifier import load_canonical_blocks_for_versions

            per_tk = limit_per_ticker if len(clean_tks) == 1 else min(3, limit_per_ticker)
            ptrs = await load_pit_structural_pointers(
                db_session,
                tenant_id=ctx.tenant_id,
                as_of_date=ctx.as_of_date,
                tickers=clean_tks,
                allowed_project_ids=ctx.principal.allowed_project_ids,
                limit_per_ticker=per_tk,
                max_total=5,
            )
            if not ptrs:
                return "", 0

            ver_ids = sorted({p.document_version_id for p in ptrs if p.document_version_id})
            ver_rows = (
                await db_session.execute(
                    sa_select(
                        DocumentVersion.id,
                        DocumentVersion.document_id,
                        DocumentVersion.source_published_at,
                        DocumentVersion.valid_from,
                    ).where(DocumentVersion.id.in_(ver_ids))
                )
            ).all()
            ver_meta: dict[str, tuple[str, Any]] = {}
            for vid, doc_id, src_pub, vfrom in ver_rows:
                dt_obj = src_pub or vfrom
                pub_d = dt_obj.date() if hasattr(dt_obj, "date") else ctx.as_of_date
                ver_meta[str(vid)] = (str(doc_id or vid), pub_d)

            blocks_map = await load_canonical_blocks_for_versions(
                db_session,
                ver_ids,
                as_of_date=ctx.as_of_date,
            )

            sections: list[RetrievedResearchSection] = []
            for p in ptrs:
                vid = p.document_version_id
                doc_id, pub_d = ver_meta.get(vid, (vid, ctx.as_of_date))
                body_txt = p.excerpt
                p_from = max(1, int(p.page_from or 1))
                p_to = p_from
                b_from: str | None = p.block_ids[0] if p.block_ids else None
                b_to: str | None = p.block_ids[-1] if p.block_ids else None
                if p.block_ids and vid in blocks_map:
                    bid_set = set(p.block_ids[:6])
                    matched = [
                        blk
                        for blk in blocks_map[vid]
                        if blk.block_id in bid_set and not is_residual_english_mirror(blk.normalized_text)
                    ]
                    if matched:
                        body_txt = "\n\n".join(b.normalized_text.strip() for b in matched if b.normalized_text.strip())[:1600]
                        p_from = min(b.page_from for b in matched)
                        p_to = max(b.page_to for b in matched)
                        b_from = matched[0].block_id
                        b_to = matched[-1].block_id
                if not body_txt.strip():
                    continue
                sig_label = ", ".join(p.signals[:2]) if p.signals else "STORY_SPINE"
                heading = p.section_path or f"Điểm nhấn đồ thị ({sig_label})"
                sections.append(
                    RetrievedResearchSection(
                        ticker=p.ticker,
                        doc_id=doc_id,
                        document_version_id=vid,
                        sub_doc_slot=p.sub_doc_slot,
                        page_from=p_from,
                        page_to=p_to,
                        published_date=pub_d,
                        content=body_txt,
                        heading=heading[:140],
                        routing_slot=p.sub_doc_slot,
                        hipporag_hops=1,
                        score=0.78,
                        block_from_id=b_from,
                        block_to_id=b_to,
                        fiscal_year=p.fiscal_year,
                        fiscal_quarter=p.fiscal_quarter,
                        evidence_origin="PRIMARY",
                    )
                )

            if not sections:
                return "", 0
            assigned = await ctx.evidence.register_sections(
                sections,
                canonical_blocks=blocks_map,
                hipporag_hops=1,
            )
            lines = [
                "<STORY_SPINE_LEADS>",
                "Các đỉnh câu chuyện cốt lõi & Hỏi–Đáp Ban lãnh đạo do đồ thị SAG rút tự động xuyên tài liệu "
                "(0 LLM token, đã cấp mã `[C#]` kiểm chứng gốc — hãy đọc để phát hiện câu chuyện vận hành, rủi ro lãi suất/vốn, "
                "cổ phiếu quỹ, thị phần, rồi dùng `read_filings` đào sâu thêm thuyết minh quý & bất thường):",
            ]
            for cid, sec in assigned:
                fy = sec.fiscal_year
                fq = sec.fiscal_quarter
                p_lbl = f"Q{fq}/{fy}" if (fy and fq and fq > 0) else (f"FY{fy}" if fy else "")
                excerpt_clean = " ".join(sec.content.split())[:680]
                lines.append(
                    f"- [{cid}] ({sec.ticker} | {sec.sub_doc_slot}{(' ' + p_lbl) if p_lbl else ''} | tr.{sec.page_from}) {excerpt_clean}"
                )
            lines.append("</STORY_SPINE_LEADS>")
            return "\n".join(lines), len(assigned)
    except Exception as exc:  # noqa: BLE001
        logger.warning("Story spine pre-hydration degraded cleanly (%s): %s", type(exc).__name__, exc)
        return "", 0


def _extract_core_thesis_paragraph(answer_text: str) -> str:
    """Extract the first real analytical prose paragraph (skipping markdown headings, tables, rules, quotes)."""
    for raw_block in (answer_text or "").split("\n\n"):
        lines = [ln.strip() for ln in raw_block.splitlines() if ln.strip()]
        prose_lines = [
            ln
            for ln in lines
            if not ln.startswith("#")
            and not ln.startswith("|")
            and not ln.startswith("---")
            and not ln.startswith(">")
            and not ln.startswith("```")
        ]
        candidate = " ".join(prose_lines).strip()
        if len(candidate) >= 30:
            return candidate
    return ""


def _update_workspace_from_verified_turn(
    ws: EnterpriseUnderstandingWorkspace,
    *,
    query: str,
    verified_answer: str,
    ctx: ResearchToolContext,
    lws: LiveWorkingState,
    resolved_ticker: str = "",
) -> EnterpriseUnderstandingWorkspace:
    """Commit ONLY verified facts/calcs/findings/gaps/refutations into `eu_v1` workspace (Step 7C)."""
    if resolved_ticker and not ws.ticker:
        ws.ticker = resolved_ticker.strip().upper()
    ws.turn_count = max(1, ws.turn_count + 1)
    ws.as_of_date = ctx.as_of_date.isoformat()
    ws.last_answer_excerpt = " ".join(verified_answer.split())[:380]

    for tr in ctx.evidence.calculator_traces[-8:]:
        ws.record_verified_fact_or_calc(
            ref_id=str(tr.get("calc_id") or "CALC"),
            summary=str(tr.get("description") or tr.get("formula") or ""),
            formula=str(tr.get("formula") or ""),
            formatted=str(tr.get("formatted") or ""),
            scope=str(tr.get("ticker") or ws.ticker),
        )

    # Extract concise primary thesis paragraph (NEVER a markdown heading!) for E4.3 & multi-turn continuity
    first_para = _extract_core_thesis_paragraph(verified_answer)
    cits = list(dict.fromkeys(_CIT_BADGE_RE.findall(verified_answer)))[:6]
    calcs = list(dict.fromkeys(_CALC_BADGE_RE.findall(verified_answer)))[:6]
    if first_para:
        ws.record_verified_finding(
            claim=first_para[:260],
            citation_ids=[*cits, *calcs][:8],
            conditions=(
                "; ".join(
                    f"{a.tool_name}({a.target})={a.status}"
                    for a in lws.actions_and_limits
                    if a.status in ("NOT_FOUND", "TOOL_ERROR")
                )
            ),
            anchor_excerpt=first_para[:240],
        )

    for act in lws.actions_and_limits:
        if act.status == "NOT_FOUND":
            ws.record_gap(
                gap=f"Không tìm thấy dữ liệu công bố cho '{act.target}' trong kho PIT",
                impact="Cần giữ kết luận có điều kiện cho phần dữ liệu này",
                source_status="NOT_FOUND",
            )

    for ob in lws.obligations:
        if ob.status == "INSUFFICIENT_DATA":
            ws.record_gap(gap=ob.clause, impact=ob.note, source_status="INSUFFICIENT_DATA")

    # Detect explicit retraction/correction of prior claims so refuted claims NEVER resurrect (E3.2)
    low_ans = verified_answer.lower()
    if any(k in low_ans for k in ("đính chính", "nhận định cũ", "không chính xác", "rút lại", "bác bỏ", "sai lệch")):
        reviewed_claims = [pr.prior_claim for pr in lws.prior_claims_under_review if pr.prior_claim]
        if not reviewed_claims and ws.verified_findings:
            prior_pool = ws.verified_findings[:-1] if len(ws.verified_findings) >= 2 else ws.verified_findings
            for fd in prior_pool[-1:]:
                claim_txt = str(fd.get("claim") or "").strip()
                if claim_txt:
                    reviewed_claims.append(claim_txt)
        for old_claim in reviewed_claims:
            ws.record_refuted_or_corrected(
                old_claim=old_claim,
                reason=f"Đính chính theo câu hỏi phản biện: {query[:140]}",
                replacement=first_para[:200],
            )
    return ws


async def run_unified_adaptive_turn(
    *,
    query: str,
    model: ModelProvider,
    ctx: ResearchToolContext,
    route_decision: Mapping[str, Any],
    explicit_tickers: Sequence[str] = (),
    on_stage: Callable[[str, str, str], Awaitable[None]] | None = None,
    on_delta: Callable[[str], Awaitable[None]] | None = None,
    on_thought: Callable[[dict[str, Any]], Awaitable[None]] | None = None,
    on_tool_call: Callable[[dict[str, Any]], Awaitable[None]] | None = None,
    on_tool_result: Callable[[dict[str, Any]], Awaitable[None]] | None = None,
    cancellation: CancellationToken | None = None,
    overall_timeout_seconds: float = DEFAULT_UNIFIED_OVERALL_TIMEOUT_SECONDS,
) -> UnifiedTurnResult:
    """Execute one complete Unified Adaptive Brain turn (invariant prompt, router-driven policy)."""
    started = time.perf_counter()
    loop = asyncio.get_running_loop()
    eff_overall_budget = max(0.2, float(overall_timeout_seconds))
    overall_deadline = loop.time() + eff_overall_budget
    synthesis_reserve = min(32.0, max(0.08, eff_overall_budget * 0.28))

    def _remaining_seconds() -> float:
        return overall_deadline - loop.time()

    def _fold_budget_note(target_msgs: list[AgentMessage], note: str) -> None:
        if target_msgs and target_msgs[-1].role in ("tool", "user"):
            prev_m = target_msgs[-1]
            target_msgs[-1] = AgentMessage(
                role=prev_m.role,
                content=f"{prev_m.content}{note}",
                tool_call_id=prev_m.tool_call_id,
                name=prev_m.name,
            )
        else:
            target_msgs.append(AgentMessage(role="user", content=note.strip()))

    cancel_token = cancellation or CancellationToken()
    run_id = f"uab-{uuid.uuid4().hex[:10]}"

    tools = build_unified_brain_tools()
    registry = ToolRegistry(tools)
    exposed_tool_names = [t.spec.name for t in tools]
    activity_log: list[dict[str, Any]] = []
    circuit_breaker_events: list[str] = []

    # ── Pure Router-Driven Reasoning Policy (0 regex, 0 keyword guessing) ──
    thinking_active, thinking_budget, max_rounds_cap, thinking_trigger = resolve_reasoning_policy(
        route_decision
    )
    ambiguity_guard = str(route_decision.get("ambiguity_and_guard") or "").strip().lower()
    investment_disclaimer_attached = bool(route_decision.get("attach_investment_disclaimer")) or (
        ambiguity_guard == "investment_advice_disclaimer"
    )

    # ── Step 2: 0-Token Pre-Turn Hydrator ──
    scope_tickers = _resolve_scope_tickers_zero_token(
        query=query,
        explicit_tickers=explicit_tickers,
        ctx=ctx,
    )
    manifest_line, _has_unread_archive_filings = _build_pit_document_manifest(ctx, scope_tickers)
    ws = _load_enterprise_workspace(ctx, scope_tickers)
    primary_tk = ws.ticker or (scope_tickers[0] if scope_tickers else "")
    if primary_tk and not ws.ticker:
        ws.ticker = primary_tk

    eu_block = ws.render_prompt_block(selected_excerpt=ctx.selected_excerpt)
    is_zero_tool = max_rounds_cap == 0

    core_snapshot_block, hydrated_steps = await _hydrate_core_financial_desk(
        ctx,
        scope_tickers,
        light_mode=is_zero_tool,
    )

    entity_profile_block = ""
    sector_world_block = ""
    story_spine_block = ""
    macro_context_block = ""

    if not is_zero_tool and scope_tickers:
        cached_fs = next(iter(ctx.evidence.fact_sets.values()), None)
        entity_profile_block, ep_steps, _listed_subs = await _hydrate_entity_profile_and_ownership(
            ctx,
            scope_tickers,
            fs=cached_fs,
        )
        hydrated_steps.extend(ep_steps)

        from sag_api.research.world.hub_reader import build_world_context_brief

        raw_world_txt, world_meta = await build_world_context_brief(
            ctx,
            scope_tickers,
            compact_desk=True,
            max_desk_chars=600,
        )
        if raw_world_txt:
            sector_world_block = (
                "<SECTOR_PRESENT_CONTEXT>\n"
                + raw_world_txt
                + "\n</SECTOR_PRESENT_CONTEXT>"
            )
            hydrated_steps.append(f"world_context_desk:{world_meta.get('sector', 'UNKNOWN')}")

    if thinking_active and scope_tickers:
        story_spine_block, spine_cnt = await _hydrate_story_spine_leads(ctx, scope_tickers)
        if spine_cnt > 0:
            hydrated_steps.append(f"story_spine_leads:{spine_cnt}")
    if not is_zero_tool and scope_tickers:
        from sag_api.research.tools.research_tools import build_macro_and_market_brief

        raw_macro_txt, macro_meta = await build_macro_and_market_brief(
            ctx,
            scope_tickers,
            include_company_signals=bool(scope_tickers),
        )
        if raw_macro_txt:
            macro_context_block = (
                "<MACRO_AND_MARKET_CONTEXT>\n"
                "Dữ liệu vĩ mô thực tế, chế độ thị trường, tín hiệu định giá lịch sử 5 năm, room ngoại, giao dịch nội bộ "
                "và độ nhạy vĩ mô KG dưới đây ĐÃ ĐƯỢC TÍNH SẴN (0 LLM token, khóa sổ PIT, có sẵn mã `[CALC-#]` / `[KG:MACRO|...]`).\n\n"
                + raw_macro_txt
                + "\n</MACRO_AND_MARKET_CONTEXT>"
            )
            hydrated_steps.append(
                f"macro_context:{macro_meta['macro_indicators_count']}+{macro_meta['company_signals_count']}"
            )

    on_desk_sections: list[str] = [
        f'<ON_DESK_EVIDENCE ticker="{primary_tk or "*"}" as_of="{ctx.as_of_date.isoformat()}">',
        f"- {manifest_line}",
    ]
    if entity_profile_block:
        on_desk_sections.append(entity_profile_block)
    if sector_world_block:
        on_desk_sections.append(sector_world_block)
    if core_snapshot_block:
        on_desk_sections.append(core_snapshot_block)
    if macro_context_block:
        on_desk_sections.append(macro_context_block)
    if story_spine_block:
        on_desk_sections.append(story_spine_block)
    if ctx.tier0_memory_prompt:
        on_desk_sections.append(ctx.tier0_memory_prompt)
    if ctx.tier2_memory_prompt:
        on_desk_sections.append(ctx.tier2_memory_prompt)
    on_desk_sections.append("</ON_DESK_EVIDENCE>")
    on_desk_sections.append(eu_block)
    on_desk_sections = _enforce_desk_char_budget(on_desk_sections, max_chars=_DESK_MAX_CHARS)

    # ── Vertical Axis: Initialize LiveWorkingState (1 obligation = original query) ──
    lws = LiveWorkingState(
        original_query=query.strip(),
        ticker_scope=list(scope_tickers),
        as_of_date=ctx.as_of_date.isoformat(),
    )
    for clause in _decompose_obligations(query):
        lws.add_obligation(clause, status="OPEN")

    disclaimer_note = (
        "\n\n[LƯU Ý TUÂN THỦ]: Router đánh dấu yêu cầu có yếu tố hỏi thời điểm mua/bán — "
        "không khuyến nghị mua/bán hay giá mục tiêu; phân tích vị thế doanh nghiệp, định giá và bối cảnh thị trường kèm miễn trừ trách nhiệm."
        if investment_disclaimer_attached
        else ""
    )

    # Fixed, invariant system prompt (messages[0] NEVER changes across turns or rounds -> KV cache friendly!)
    messages: list[AgentMessage] = [
        AgentMessage(
            role="system",
            content=build_unified_system_prompt(),
        ),
        AgentMessage(
            role="user",
            content=(
                "\n\n".join(on_desk_sections)
                + f"\n\n{lws.render_compact_block()}"
                + disclaimer_note
                + f"\n\nCÂU HỎI GỐC CỦA NHÀ ĐẦU TƯ: {query.strip()}"
            ),
        ),
    ]

    total_usage = Usage()
    llm_calls = 0
    tool_calls_count = 0
    search_calls_made = 0
    search_not_found_count = 0
    search_disabled = False
    framing_emitted = False
    draft_answer = ""
    fallback_scope_tickers = list(scope_tickers)
    round_cache_metrics: list[dict[str, Any]] = []
    final_round_timed_out = False
    final_round_needs_toolfree_rescue = False

    # Hard cost ceiling (K7 <= 4): at most (MAX_LLM_CALLS_PER_TURN - 1) tool rounds + 1 synthesis call.
    eff_tool_rounds_cap = min(max_rounds_cap, max(0, MAX_LLM_CALLS_PER_TURN - 1))

    # ── Steps 3–5: Bounded Single-Head Adaptive Loop ──
    time_budget_wrap_up = False
    for rnd in range(1, eff_tool_rounds_cap + 2):
        cancel_token.raise_if_cancelled()
        allow_tools = rnd <= eff_tool_rounds_cap and not time_budget_wrap_up and (llm_calls + 1) < MAX_LLM_CALLS_PER_TURN
        rem_now = _remaining_seconds()
        if allow_tools and rem_now <= synthesis_reserve:
            allow_tools = False
            time_budget_wrap_up = True
            circuit_breaker_events.append(f"R{rnd}:TIME_BUDGET_WRAP_UP(rem={max(0.0, rem_now):.2f}s)")
            wrap_note = (
                "\n[HARNESS_TIME_BUDGET: Quỹ thời gian tra cứu đã đạt ngưỡng dự phòng để đảm bảo hoàn tất kiểm chứng. "
                "Hãy tổng hợp ngay câu trả lời hoàn chỉnh từ toàn bộ bằng chứng đã thu thập và nêu rõ điểm còn thiếu.]"
            )
            _fold_budget_note(messages, wrap_note)

        # Keep the 8-tool schema list 100% invariant across ALL rounds of a multi-round turn
        # (including the final synthesis round!) so provider KV prompt caching stays ~95-98% warm
        # instead of busting to 0% when tools drop from 8 -> 0. Only zero-tool fast-path turns
        # (`eff_tool_rounds_cap == 0`) omit tools from Round 1.
        is_final_synthesis_round = not allow_tools
        keep_tools_for_cache = eff_tool_rounds_cap > 0
        if is_final_synthesis_round and keep_tools_for_cache and not time_budget_wrap_up:
            _fold_budget_note(
                messages,
                "\n[FINAL_SYNTHESIS_ONLY: Đã hết lượt gọi công cụ. Tuyệt đối KHÔNG gọi thêm bất kỳ công cụ nào; "
                "hãy viết ngay câu trả lời phân tích hoàn chỉnh từ toàn bộ dữ liệu [C#]/[CALC-#]/[SCEN-#]/[NEWS-#] ở trên.]",
            )
        active_schemas: list[dict[str, Any]] = [t.spec.to_model_schema() for t in tools] if (allow_tools or keep_tools_for_cache) else []
        # Disable extended thinking on the final synthesis call: preserves ~98% KV cache on DeepInfra,
        # prevents reasoning-token budget starvation (`output == reasoning`, 0 visible answer), and cuts 15-25s latency.
        round_thinking_active = thinking_active and not is_final_synthesis_round

        if on_stage is not None:
            stage_name = "synthesis" if is_final_synthesis_round else "retrieval"
            stage_msg = (
                "Đang tổng hợp phân tích từ các căn cứ đã đối chiếu"
                if is_final_synthesis_round
                else (
                    "Đang phân tích câu hỏi và tra cứu dữ liệu liên quan"
                    if rnd == 1
                    else "Đang đánh giá dữ liệu vừa thu thập và đối chiếu thêm"
                )
            )
            await on_stage(stage_name, "running", stage_msg)

        round_think_id = f"thinking-round-{rnd}"
        round_think_title = (
            f"Định hướng phân tích {primary_tk}"
            if rnd == 1 and primary_tk
            else (
                "Định hướng phân tích"
                if rnd == 1
                else (
                    "Tổng hợp câu chuyện và rà soát lập luận"
                    if is_final_synthesis_round
                    else "Đánh giá dữ liệu và truy manh mối tiếp theo"
                )
            )
        )
        think_emitter = _ThinkingStreamEmitter(flush_chars=48)
        think_streamed_parts: list[str] = []

        async def _on_r_delta(
            r_tok: str,
            *,
            _emitter: _ThinkingStreamEmitter = think_emitter,
            _parts: list[str] = think_streamed_parts,
            _tid: str = round_think_id,
            _rnd: int = rnd,
            _title: str = round_think_title,
        ) -> None:
            chunk_clean = _emitter.push(r_tok)
            if not chunk_clean:
                return
            _parts.append(chunk_clean)
            if on_thought is not None:
                await on_thought(
                    {
                        "id": _tid,
                        "type": "thought",
                        "turn": _rnd,
                        "kind": "reasoning",
                        "title": _title,
                        "text": chunk_clean,
                        "append": True,
                        "status": "running",
                        "timestamp_ms": int((time.perf_counter() - started) * 1000),
                    }
                )

        req_meta: dict[str, Any] = {"enable_thinking": round_thinking_active}
        if round_thinking_active and thinking_budget > 0:
            req_meta["thinking_budget"] = thinking_budget

        rem_turn = _remaining_seconds()
        if allow_tools and rem_turn <= synthesis_reserve + 0.05:
            allow_tools = False
            is_final_synthesis_round = True
            round_thinking_active = False
            req_meta = {"enable_thinking": False}
            time_budget_wrap_up = True
            circuit_breaker_events.append(f"R{rnd}:TIME_BUDGET_WRAP_UP(rem={max(0.0, rem_turn):.2f}s)")
            _fold_budget_note(
                messages,
                "\n[HARNESS_TIME_BUDGET: Quỹ thời gian tra cứu đã đạt ngưỡng dự phòng để đảm bảo hoàn tất kiểm chứng. "
                "Tuyệt đối KHÔNG gọi thêm công cụ; hãy tổng hợp ngay câu trả lời hoàn chỉnh từ toàn bộ bằng chứng đã thu thập.]",
            )
        req = ModelRequest(
            messages=tuple(messages),
            tools=tuple(active_schemas),
            tool_choice="auto" if active_schemas else None,
            run_id=run_id,
            turn=rnd,
            metadata=req_meta,
        )
        rem_turn = _remaining_seconds()
        if allow_tools:
            turn_timeout = max(0.05, rem_turn - synthesis_reserve)
        else:
            turn_timeout = max(0.05, rem_turn)
        try:
            async with asyncio.timeout(turn_timeout):
                raw_text, raw_reasoning, tool_calls, turn_usage = await _collect_model_turn(
                    model,
                    req,
                    cancel_token,
                    on_reasoning_delta=_on_r_delta if round_thinking_active else None,
                )
        except TimeoutError:
            logger.warning(
                "Unified brain round %d model turn timed out after %.2fs (tools=%d)",
                rnd,
                turn_timeout,
                len(active_schemas),
            )
            if thinking_active and think_streamed_parts:
                tail_clean = think_emitter.flush()
                if tail_clean:
                    think_streamed_parts.append(tail_clean)
                done_think_evt = {
                    "id": round_think_id,
                    "type": "thought",
                    "turn": rnd,
                    "kind": "reasoning",
                    "title": round_think_title,
                    "text": "".join(think_streamed_parts).strip(),
                    "append": False,
                    "status": "done",
                    "timestamp_ms": int((time.perf_counter() - started) * 1000),
                }
                activity_log.append(done_think_evt)
                if on_thought is not None:
                    await on_thought(done_think_evt)
            circuit_breaker_events.append(f"R{rnd}:MODEL_TURN_TIMEOUT")
            time_budget_wrap_up = True
            final_round_timed_out = True
            break
        total_usage = total_usage.plus(turn_usage)
        llm_calls += 1

        from sag_api.core.config import settings as _sag_settings
        from sag_api.core.token_usage import record_round_cache_metrics

        round_cache_metrics.append(
            record_round_cache_metrics(
                run_id=run_id,
                round_no=rnd,
                model=getattr(_sag_settings, "llm_model", None),
                input_tokens=turn_usage.input_tokens,
                cached_tokens=turn_usage.cached_tokens,
                output_tokens=turn_usage.output_tokens,
                reasoning_tokens=turn_usage.reasoning_tokens,
                tools_offered=len(active_schemas),
            )
        )

        # Finalize streamed Interleaved Thinking block for this round
        if round_thinking_active:
            tail_clean = think_emitter.flush()
            if tail_clean:
                think_streamed_parts.append(tail_clean)
                if on_thought is not None:
                    await on_thought(
                        {
                            "id": round_think_id,
                            "type": "thought",
                            "turn": rnd,
                            "kind": "reasoning",
                            "title": round_think_title,
                            "text": tail_clean,
                            "append": True,
                            "status": "running",
                            "timestamp_ms": int((time.perf_counter() - started) * 1000),
                        }
                    )
            full_clean_think = (
                _clean_visible_thinking_text(raw_reasoning).strip()
                if raw_reasoning.strip()
                else "".join(think_streamed_parts).strip()
            )
            if full_clean_think:
                framing_emitted = True
                final_think_title = (
                    "Tổng hợp câu chuyện và rà soát lập luận"
                    if (not tool_calls and rnd > 1)
                    else round_think_title
                )
                done_think_evt = {
                    "id": round_think_id,
                    "type": "thought",
                    "turn": rnd,
                    "kind": "reasoning",
                    "title": final_think_title,
                    "text": full_clean_think,
                    "append": False,
                    "status": "done",
                    "timestamp_ms": int((time.perf_counter() - started) * 1000),
                }
                activity_log.append(done_think_evt)
                if on_thought is not None:
                    await on_thought(done_think_evt)

        if not tool_calls or not allow_tools:
            cleaned_final = _strip_orphan_leading_heading(strip_reasoning_tags(raw_text))
            if cleaned_final:
                draft_answer = cleaned_final
            elif not allow_tools and tool_calls:
                # Model ignored FINAL_SYNTHESIS_ONLY and emitted a tool call on the last round -> tool-free rescue
                final_round_needs_toolfree_rescue = True
            break

        if not framing_emitted:
            framing_emitted = True
            framing_evt = _build_natural_framing_step(
                query=query,
                tickers=fallback_scope_tickers,
                as_of_iso=ctx.as_of_date.isoformat(),
                pre_method_id=None,
                has_selected_excerpt=bool(ctx.selected_excerpt),
                obligations=[ob.clause for ob in lws.obligations],
                timestamp_ms=int((time.perf_counter() - started) * 1000),
            )
            activity_log.append(framing_evt)
            if on_thought is not None:
                await on_thought(framing_evt)

        messages.append(
            AgentMessage(
                role="assistant",
                content=raw_text or "",
                tool_calls=tool_calls,
                reasoning_content=raw_reasoning or None,
            )
        )

        pending_entries: dict[str, dict[str, Any]] = {}
        for tc in tool_calls:
            try:
                display_label, args_preview, tks, qs, slots = _build_natural_tool_start(
                    tc.name, tc.arguments, fallback_scope_tickers
                )
            except Exception as fmt_exc:  # noqa: BLE001
                logger.warning(
                    "Tool start activity formatter degraded for %s (%s): %s",
                    tc.name,
                    type(fmt_exc).__name__,
                    fmt_exc,
                )
                display_label, args_preview, tks, qs, slots = (
                    "Tra cứu và đối chiếu dữ liệu",
                    "",
                    list(fallback_scope_tickers[:3]),
                    [],
                    [],
                )
            entry: dict[str, Any] = {
                "id": tc.id,
                "call_id": tc.id,
                "type": "tool_call",
                "turn": rnd,
                "tool": tc.name,
                "label": display_label,
                "args_preview": args_preview,
                "tickers": tks,
                "queries": qs,
                "sub_doc_slots": slots,
                "status": "running",
                "timestamp_ms": int((time.perf_counter() - started) * 1000),
            }
            pending_entries[tc.id] = entry
            activity_log.append(entry)

        async def _exec_one(
            tc: ToolCall,
            *,
            _entries: dict[str, dict[str, Any]] = pending_entries,
            _search_disabled: bool = search_disabled,
        ) -> tuple[ToolCall, str, str, dict[str, Any]]:
            nonlocal tool_calls_count
            tool_calls_count += 1
            t_start = time.perf_counter()
            entry = _entries[tc.id]
            if on_tool_call is not None:
                await on_tool_call(dict(entry))

            tool_obj = registry.get(tc.name)
            if _search_disabled and tc.name in _SEARCH_TOOL_NAMES:
                skip_txt = (
                    f"STATUS=SKIPPED: Kho báo cáo đã được kiểm tra và không có thêm tài liệu phù hợp cho `{tc.name}`. "
                    "Hãy tổng hợp từ dữ liệu hiện có và nêu rõ điểm còn thiếu."
                )
                dur_ms = int((time.perf_counter() - t_start) * 1000)
                outcome_summary, extra_fields = _build_natural_tool_outcome(
                    tc.name, {"status": "NOT_FOUND", "skipped": True}, "NOT_FOUND"
                )
                entry.update(
                    {
                        "status": "done",
                        "duration_ms": dur_ms,
                        "summary": outcome_summary,
                        "completed_at_ms": int((time.perf_counter() - started) * 1000),
                        **extra_fields,
                    }
                )
                if on_tool_result is not None:
                    await on_tool_result(dict(entry))
                return tc, skip_txt, "NOT_FOUND", {"status": "NOT_FOUND", "skipped": True}
            if tool_obj is None:
                err_txt = f"STATUS=TOOL_ERROR: Không tìm thấy công cụ '{tc.name}'."
                dur_ms = int((time.perf_counter() - t_start) * 1000)
                outcome_summary, extra_fields = _build_natural_tool_outcome(
                    tc.name, {"error": err_txt}, "TOOL_ERROR", error_msg=err_txt
                )
                entry.update(
                    {
                        "status": "error",
                        "duration_ms": dur_ms,
                        "summary": outcome_summary,
                        "completed_at_ms": int((time.perf_counter() - started) * 1000),
                        **extra_fields,
                    }
                )
                if on_tool_result is not None:
                    await on_tool_result(dict(entry))
                return tc, err_txt, "TOOL_ERROR", {"error": err_txt}

            async def _on_prog(_prog: ToolProgress) -> None:
                return None

            tctx = ToolContext(
                run_id=run_id,
                tool_call_id=tc.id,
                data=ctx,
                cancellation=cancel_token,
                _on_progress=_on_prog,
            )
            nonlocal time_budget_wrap_up
            error_msg: str | None = None
            raw_tool_timeout = float(tool_obj.spec.timeout_seconds or DEFAULT_TOOL_TIMEOUT_SECONDS)
            rem_tool = _remaining_seconds()
            tool_reserve_floor = synthesis_reserve * 0.5
            if rem_tool <= tool_reserve_floor + 0.05:
                time_budget_wrap_up = True
                error_msg = (
                    f"Bỏ qua công cụ `{tc.name}` vì quỹ thời gian còn lại ({max(0.0, rem_tool):.1f}s) "
                    "đã chạm ngưỡng dự phòng tổng hợp."
                )
                logger.warning(
                    "Unified brain short-circuited tool %s to protect synthesis reserve (rem=%.2fs, floor=%.2fs)",
                    tc.name,
                    rem_tool,
                    tool_reserve_floor,
                )
                content = (
                    f"STATUS=TOOL_ERROR: {error_msg} "
                    "Hãy tổng hợp ngay từ dữ liệu đã thu thập và nêu rõ điểm còn thiếu."
                )
                details = {"error": error_msg, "budget_short_circuit": True}
                st_label = "TOOL_ERROR"
            else:
                eff_tool_timeout = min(raw_tool_timeout, max(0.05, rem_tool - tool_reserve_floor))
                try:
                    res = await asyncio.wait_for(
                        tool_obj.execute(tc.arguments, tctx),
                        timeout=eff_tool_timeout,
                    )
                    content = str(res.content or "")
                    details = dict(res.details or {})
                    low_c = content.lower()
                    if tc.name == "load_analysis_method":
                        st_label = "NOT_FOUND" if "status=not_found" in low_c else "LOADED"
                    elif tc.name == "run_grounded_calc":
                        st_label = "EXECUTED"
                    elif (
                        "status=not_found" in low_c
                        or "không tìm thấy" in low_c
                        or details.get("status") == "NOT_FOUND"
                        or details.get("returned_count") == 0
                    ):
                        st_label = "NOT_FOUND"
                    else:
                        st_label = "FOUND"
                except TimeoutError:
                    error_msg = f"Công cụ `{tc.name}` vượt quá thời gian chờ ({eff_tool_timeout:.1f}s)."
                    logger.warning("Unified brain tool %s timed out after %.2fs", tc.name, eff_tool_timeout)
                    content = (
                        f"STATUS=TOOL_ERROR: {error_msg} "
                        "Hãy tiếp tục tổng hợp từ dữ liệu đã có hoặc thu hẹp phạm vi."
                    )
                    details = {"error": error_msg, "timeout_seconds": round(eff_tool_timeout, 2)}
                    st_label = "TOOL_ERROR"
                except Exception as exc:  # noqa: BLE001
                    error_msg = str(exc)
                    content = f"STATUS=TOOL_ERROR: Công cụ `{tc.name}` gặp lỗi: {exc}"
                    details = {"error": error_msg}
                    st_label = "TOOL_ERROR"

            dur_ms = int((time.perf_counter() - t_start) * 1000)
            try:
                outcome_summary, extra_fields = _build_natural_tool_outcome(
                    tc.name, details, st_label, error_msg=error_msg
                )
            except Exception as fmt_exc:  # noqa: BLE001
                logger.warning(
                    "Tool outcome activity formatter degraded for %s (%s): %s",
                    tc.name,
                    type(fmt_exc).__name__,
                    fmt_exc,
                )
                outcome_summary, extra_fields = (
                    "Không thể truy xuất dữ liệu cho bước này ở thời điểm hiện tại."
                    if st_label == "TOOL_ERROR" or error_msg
                    else "Hoàn tất bước đối chiếu.",
                    {"error": error_msg} if error_msg else {},
                )
            entry.update(
                {
                    "status": "done" if st_label != "TOOL_ERROR" else "error",
                    "duration_ms": dur_ms,
                    "summary": outcome_summary,
                    "completed_at_ms": int((time.perf_counter() - started) * 1000),
                    **extra_fields,
                }
            )
            if on_tool_result is not None:
                await on_tool_result(dict(entry))
            return tc, content, st_label, details

        batch_outcomes = await asyncio.gather(*(_exec_one(tc) for tc in tool_calls))

        round_searches = 0
        round_not_founds = 0
        for tc, content, st_label, details in batch_outcomes:
            target_label = (
                str(tc.arguments.get("method_id") or tc.arguments.get("question") or tc.arguments.get("query") or tc.name)[:80]
            )
            lws.record_action(
                round_no=rnd,
                tool_name=tc.name,
                target=target_label,
                status=st_label,  # type: ignore[arg-type]
                summary=content[:120],
            )
            if tc.name in _SEARCH_TOOL_NAMES:
                search_calls_made += 1
                round_searches += 1
                if st_label == "NOT_FOUND":
                    search_not_found_count += 1
                    round_not_founds += 1
                elif st_label == "FOUND":
                    lws.register_claim(
                        f"Đã thu thập tài liệu PIT cho '{target_label}'",
                        origin="DATA_PIT",
                        source_refs=[f"C{len(ctx.evidence.sections)}"] if ctx.evidence.sections else (),
                    )
            elif tc.name in {"run_calc", "run_grounded_calc"}:
                raw_traces = details.get("traces")
                for tr in (raw_traces if isinstance(raw_traces, (list, tuple)) else ())[:4]:
                    if isinstance(tr, Mapping):
                        badge = str(tr.get("calc_id") or tr.get("scen_id") or "CALC")
                        lws.register_claim(
                            f"{tr.get('description', '')} = {tr.get('formatted', '')}",
                            origin="CALC",
                            source_refs=[badge],
                        )

            ctx_content = content
            if len(ctx_content) > MAX_TOOL_RESULT_CHARS_IN_CONTEXT:
                ctx_content = (
                    ctx_content[: MAX_TOOL_RESULT_CHARS_IN_CONTEXT].rstrip()
                    + "\n... [đã rút gọn phần thừa để tối ưu ngữ cảnh; toàn bộ trích dẫn/bảng đã lưu vào Evidence Ledger]"
                )
            messages.append(
                AgentMessage(
                    role="tool",
                    content=ctx_content,
                    tool_call_id=tc.id,
                    name=tc.name,
                )
            )

        # ── Code-Enforced Search Circuit Breaker (0 LLM tokens) ──
        breaker_note = ""
        search_cap = MAX_SEARCH_CALLS_THINKING if thinking_active else MAX_SEARCH_CALLS_PER_TURN
        if not search_disabled and (
            search_calls_made >= search_cap
            or search_not_found_count >= 2
            or (round_searches > 0 and round_not_founds == round_searches and search_not_found_count >= 1)
        ):
            search_disabled = True
            ev_txt = f"R{rnd}:STRIPPED_SEARCH_TOOLS(calls={search_calls_made},not_found={search_not_found_count})"
            circuit_breaker_events.append(ev_txt)
            breaker_note = (
                "\n[HARNESS_CIRCUIT_BREAKER: Đã đóng công cụ tìm kiếm để ngăn lặp vô ích. "
                "Hãy tổng hợp câu trả lời trung thực từ bằng chứng hiện có và nêu rõ biến còn thiếu.]"
            )

        # Inject updated 5-slot LiveWorkingState snapshot into last tool message (0 extra LLM tokens)
        if messages and messages[-1].role == "tool":
            prev_msg = messages[-1]
            messages[-1] = AgentMessage(
                role=prev_msg.role,
                content=f"{prev_msg.content}{breaker_note}\n\n{lws.render_compact_block()}",
                tool_call_id=prev_msg.tool_call_id,
                name=prev_msg.name,
            )

    # Rescue synthesis ONLY when the final round timed out or ignored FINAL_SYNTHESIS_ONLY
    rescue_min_remaining = min(0.15, synthesis_reserve * 0.35)
    if not draft_answer and (final_round_timed_out or final_round_needs_toolfree_rescue) and _remaining_seconds() > rescue_min_remaining:
        cancel_token.raise_if_cancelled()
        rescue_msgs = list(messages)
        _fold_budget_note(
            rescue_msgs,
            "\n[HARNESS_TIME_BUDGET: Hãy tổng hợp ngay câu trả lời hoàn chỉnh từ các bằng chứng "
            "[C#]/[CALC-#] đã thu thập ở trên, không gọi thêm công cụ và nêu rõ điểm còn thiếu.]",
        )
        rescue_req = ModelRequest(
            messages=tuple(rescue_msgs),
            tools=(),
            run_id=f"{run_id}-rescue",
            turn=llm_calls + 1,
            metadata={"enable_thinking": False},
        )
        try:
            async with asyncio.timeout(max(0.05, _remaining_seconds())):
                rescued_raw, _, _, rescue_usage = await _collect_model_turn(model, rescue_req, cancel_token)
            total_usage = total_usage.plus(rescue_usage)
            llm_calls += 1
            draft_answer = _strip_orphan_leading_heading(strip_reasoning_tags(rescued_raw))
        except TimeoutError:
            logger.warning("Unified brain rescue synthesis timed out cleanly")
            circuit_breaker_events.append("RESCUE_SYNTHESIS_TIMEOUT")
        except Exception as rescue_exc:  # noqa: BLE001
            logger.warning(
                "Unified brain rescue synthesis degraded (%s): %s",
                type(rescue_exc).__name__,
                rescue_exc,
            )
            circuit_breaker_events.append("RESCUE_SYNTHESIS_ERROR")

    # ── Extract structured `<FOLLOW_UPS>` into metadata BEFORE Stage 7 verification ──
    final_answer, raw_follow_ups = extract_follow_up_suggestions(draft_answer)
    no_doc_tickers = _detect_no_doc_coverage_tickers(ctx, scope_tickers)
    follow_up_suggestions = filter_follow_up_suggestions(
        raw_follow_ups,
        no_doc_tickers=no_doc_tickers,
        primary_ticker=primary_tk,
    )

    # ── Step 7: Verified Delivery & Memory Commit ──
    streamed = False
    if on_delta is not None and final_answer:
        await on_delta(final_answer)
        streamed = True
    if on_stage is not None:
        await on_stage("synthesis", "done", "Hoàn tất tổng hợp")

    thinking_elapsed_ms = int((time.perf_counter() - started) * 1000)
    located_tickers = list(dict.fromkeys([*scope_tickers, *explicit_tickers, *ctx.evidence.touched_tickers]))
    resolved_ws_tk = primary_tk or (located_tickers[0] if located_tickers else "")
    updated_ws = _update_workspace_from_verified_turn(
        ws,
        query=query,
        verified_answer=final_answer,
        ctx=ctx,
        lws=lws,
        resolved_ticker=resolved_ws_tk,
    )

    prefetched_list = list(hydrated_steps)
    if thinking_active:
        prefetched_list.append(f"interleaved_thinking:{thinking_trigger}")

    outcome = AgentTurnOutcome(
        answer_text=final_answer,
        agent_turns=llm_calls,
        tool_calls_count=tool_calls_count,
        input_tokens=total_usage.input_tokens,
        output_tokens=total_usage.output_tokens,
        cached_tokens=total_usage.cached_tokens,
        reasoning_tokens=total_usage.reasoning_tokens,
        thinking_duration_ms=thinking_elapsed_ms,
        streamed_deltas=streamed,
        activity_log=activity_log,
        playbook_id="unified_adaptive_v2",
        playbook_mode="single_unified_brain",
        prefetched_tools=prefetched_list,
        exposed_tools=exposed_tool_names,
        follow_up_suggestions=follow_up_suggestions,
        round_cache_metrics=round_cache_metrics,
    )
    return UnifiedTurnResult(
        outcome=outcome,
        story_workspace=updated_ws.to_story_workspace_dict(),
        working_state=lws.to_dict(),
        located_tickers=located_tickers,
        rolling_summary=updated_ws.last_answer_excerpt or None,
        semantic_audit_applied=False,
        circuit_breaker_events=circuit_breaker_events,
        dig_gate_triggered=False,
        thinking_enabled=thinking_active,
        thinking_trigger=thinking_trigger,
        thinking_budget=thinking_budget,
        investment_disclaimer_attached=investment_disclaimer_attached,
        follow_up_suggestions=follow_up_suggestions,
    )
