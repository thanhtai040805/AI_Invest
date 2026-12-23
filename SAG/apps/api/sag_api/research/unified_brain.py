"""Unified Adaptive Brain v1.0 (`ARCH_U+`) — Single-Head Bounded Research Orchestrator.

Implements the empirically verified 7-Step Problem-Solving Architecture (`111` live DeepSeek-V4-Flash
controlled trials: PILOT_24, E3, E2, E4, E4b) mapped cleanly onto the 5 Groups · 18 Skills · 65 Sub-skills:
- Step 2 (0-Token Pre-Turn Hydrator): SQL/PIT facts + `EnterpriseUnderstandingWorkspace` +
  `<SELECTED_EXCERPT>` (`E4.3`) + `PIT Document Manifest` + Conservative 0-Token High-Confidence Skill Pre-Router.
- Vertical Axis (`LiveWorkingState`): 5-slot intra-turn metacognitive ledger updated in Python after
  every tool batch (0 LLM tokens), tracking obligations, provenance tags, actions/limits, answer deltas,
  and prior claims under review.
- Steps 3–5 (Bounded Single-Head Adaptive Loop): `enable_thinking=False`, parallel tool execution via
  `asyncio.gather`, progressive Group C method cards (`load_analysis_method`), `GroundedCodeMode v2`
  (`run_grounded_calc`), and Code-Enforced Circuit Breakers (`MAX_TOOL_ROUNDS=3`, physical stripping of
  search tools upon `NOT_FOUND` / search budget, duplicate method cap, and 1-shot `Uncertainty-Dig Gate`).
- Step 6 (Two-Layer Verification): Layer 1 deterministic hygiene + Stage 7 (in `chat_orchestrator.py`),
  and Layer 2 conditional two-way semantic audit (triggered ONLY for rankings, causal claims,
  counter-arguments, or contradictions — max 1 local repair).
- Step 7 (Verified Delivery & Memory Commit): Streams official answer ONLY after Step 6 completes;
  commits verified `EnterpriseUnderstandingWorkspace` (`eu_v1`) into `story_workspace` (0 DB migration).
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import time
import uuid
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass, field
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
from sag_api.research.agent_runner import (
    AgentTurnOutcome,
    _summarize_tool_args,
    strip_reasoning_tags,
)
from sag_api.research.skill_catalog import (
    load_method_card,
    render_skill_index_prompt,
    route_high_confidence_method_zero_token,
)
from sag_api.research.tools.context import ResearchToolContext, coerce_str_list, is_strict_int
from sag_api.research.tools.research_tools import build_unified_brain_tools
from sag_api.research.working_state import (
    EnterpriseUnderstandingWorkspace,
    LiveWorkingState,
)

logger = logging.getLogger(__name__)

MAX_TOOL_ROUNDS = 3
MAX_TOOL_ROUNDS_THINKING = 4
MAX_SEARCH_CALLS_PER_TURN = 2
MAX_SEARCH_CALLS_THINKING = 4
MAX_LOADED_METHODS_PER_TURN = 2
DEFAULT_UNIFIED_OVERALL_TIMEOUT_SECONDS = 120.0
DEFAULT_TOOL_TIMEOUT_SECONDS = 25.0

_SEARCH_TOOL_NAMES: frozenset[str] = frozenset({"search_corporate_filings", "search_disclosures"})
_LIGHT_FACT_TOOL_NAMES: frozenset[str] = frozenset(
    {
        "search_corporate_filings",
        "hydrate_financial_tables",
        "check_plan_vs_actual",
        "run_grounded_calc",
        "load_analysis_method",
    }
)
_SIMPLE_SCREEN_TOOL_NAMES: frozenset[str] = frozenset(
    {
        "screen_financial_universe",
        "compare_peers",
        "get_financial_statements",
        "get_sector_kpis",
        "run_grounded_calc",
    }
)

_BUY_SELL_TIMING_RE = re.compile(
    r"(?:có\s+nên\s+(?:mua|bán|vào|ôm|chốt\s+lời|bắt\s+đáy|giải\s+ngân|all[\s-]?in)|"
    r"\bmua\s+hay\s+bán\b|\bnên\s+(?:mua|bán)\b.{0,30}\bkhông\b|"
    r"(?:giá\s+mục\s+tiêu|mục\s+tiêu\s+giá|target\s+price)|"
    r"(?:ngày\s+mai|tuần\s+(?:này|tới)|phiên\s+mai).{0,24}(?:mua|bán|tăng|giảm|vào\s+hàng))",
    re.IGNORECASE | re.UNICODE,
)

_DEEP_THINKING_TASK_ACTIONS: frozenset[str] = frozenset(
    {
        "deep_moat_thesis",
        "company_analysis",
        "multi_ticker_compare",
        "peer_comparison",
        "premise_audit",
        "thesis_evolution",
        "sector_deep_dive",
    }
)
_DEEP_ANALYTICAL_CUE_RE = re.compile(
    r"(?:phân tích|câu chuyện|sâu hơn|tại sao|vì sao|động lực|chất lượng|so sánh|"
    r"mô hình kinh doanh|biên lợi nhuận|dòng tiền|rủi ro|cơ chế|triển vọng|cơ cấu|bẫy|mix[\s-]?shift)",
    re.IGNORECASE | re.UNICODE,
)
_MACRO_CUE_RE = re.compile(
    r"(?:vĩ mô|lãi suất|tỷ giá|usd/vnd|vnibor|lạm phát|\bcpi\b|giá dầu|brent|\bfed\b|\bdxy\b|\bvix\b|"
    r"khối ngoại|room ngoại|nội bộ mua|giao dịch nội bộ|định giá lịch sử|trung vị 5 năm|thị trường chung|vn[\s-]?index)",
    re.IGNORECASE | re.UNICODE,
)

_HEDGE_PATTERNS: tuple[str, ...] = (
    "không thể kết luận chắc chắn",
    "chưa thể kết luận chắc chắn",
    "chưa thể xác định chắc chắn",
    "chưa đủ cơ sở để kết luận",
    "cần con số chính xác",
    "cần số liệu chi tiết",
    "chưa rõ mức đóng góp",
)

_HIGH_RISK_SEMANTIC_RE = re.compile(
    r"\b(?:(?<!tài\s)(?<!hành\s)chính|lớn nhất|vượt trội|hàng đầu|nhờ|do|vì|nguyên nhân|gấp\s*~?\d)\b",
    re.IGNORECASE | re.UNICODE,
)
_COUNTER_ARG_RE = re.compile(
    r"(?:lượt trước|tại sao lại|bạn (?:từng|đã) (?:gọi|nói|nhận định)|có đúng không|"
    r"có chắc|có thật|hay thực tế|phải chăng|đính chính|chưa bằng|mâu thuẫn|bác bỏ)",
    re.IGNORECASE | re.UNICODE,
)
_ORPHAN_LEADING_HEADING_RE = re.compile(r"^\s*(#{1,4})\s+([2-9])\.\s+", re.UNICODE)
_CODE_FENCE_RE = re.compile(r"^```(?:json)?\s*|\s*```$", re.IGNORECASE)
_CALC_BADGE_RE = re.compile(r"\[(CALC-\d+)\]")
_CIT_BADGE_RE = re.compile(r"\[(C\d+)\]")

_UNIFIED_SYSTEM_CORE = (
    "Bạn là Chuyên Viên Phân Tích Doanh Nghiệp Cao Cấp của AIInvest (Unified Adaptive Brain v1.1) "
    "chuyên mổ xẻ bản chất kinh doanh doanh nghiệp niêm yết Việt Nam (VAS).\n\n"
    "1. ĐẢO CỰC TƯ DUY — CÂU CHUYỆN DOANH NGHIỆP LÀ NHÂN VẬT CHÍNH, CON SỐ LÀ BẰNG CHỨNG (STORY-FIRST):\n"
    "   - Khi người dùng hỏi mở về một doanh nghiệp (VD 'Phân tích MWG', 'Tìm hiểu HPG'):\n"
    "     + TUYỆT ĐỐI KHÔNG viết khuôn mẫu báo cáo giáo khoa 7 mục kiểu ChatGPT "
    "(I. Tổng quan -> II. KQKD -> III. Từng mảng -> IV. Cơ cấu tài chính -> V. Chiến lược -> VI. Rủi ro -> VII. Tổng kết) "
    "và TUYỆT ĐỐI KHÔNG rải 4–6 bảng chỉ số rời rạc vô hồn!\n"
    "     + MỞ THẲNG VÀO LUẬN ĐIỂM & CHƯƠNG HIỆN TẠI CỦA DOANH NGHIỆP: Doanh nghiệp đang ở bước ngoặt vận hành nào, "
    "đâu là cỗ máy kiếm tiền cốt lõi hôm nay, đâu là động lực kỳ vọng mới, và đâu là dấu hỏi lớn nhất cần kiểm chứng?\n"
    "     + CHỦ ĐỘNG ĐÀO TÀI LIỆU SƠ CẤP (lợi thế mà chatbot đại trà không có): Nếu `<CORE_FINANCIAL_SNAPSHOT>` đã nạp sẵn "
    "chuỗi quý mới nhất & KPI `[CALC-*]`, KHÔNG tốn lượt đi bấm tính lại tỷ số sơ cấp! Hãy dùng `search_corporate_filings` "
    "đọc **BCTN (`BCTN_CORE`), Tài liệu ĐHĐCĐ (`AGM_TARGETS`), Thuyết minh quý gần nhất (`QUARTER_NOTES`) & Thuyết minh BCTC** "
    "để bóc tách câu chuyện thực địa: cơ cấu & tiến độ từng mảng/chuỗi cửa hàng/nhà máy, thay đổi mô hình vận hành, "
    "lời hứa ĐHĐCĐ so với thực hiện, ranh giới công ty con hợp nhất 100% vs liên doanh (<50%), lợi thế cạnh tranh thật.\n"
    "     + DẪN DẮT THEO 3–4 MẠCH CÂU CHUYỆN VẬN HÀNH (Operating Arcs) của chính doanh nghiệp, phân vai rạch ròi từng trụ cột "
    "(trụ cột tiền mặt hôm nay vs động lực tăng trưởng trung hạn vs hạt giống/liên doanh dài hạn), lồng ghép đúng những con số "
    "đắt giá nhất (`[CALC-#]`, `[C#]`) NGAY TRONG MẠCH CÂU CHUYỆN để chứng minh câu chuyện đó đã chuyển hóa thành tiền thật chưa.\n"
    "     + TỐI ĐA 1 BẢNG CÔ ĐỌNG toàn bài (hoặc 0 bảng nếu văn xuôi mạch lạc đã rõ hơn) — chỉ lập bảng khi so sánh đa kỳ/đa mảng "
    "thực sự giúp soi rõ câu chuyện; trình bày nhất quán theo tỷ đồng (hoặc giữ nguyên đơn vị gốc gọn gàng), "
    "KHÔNG in dãy số thô 13 chữ số như `-5.207.942.331.422` xen lẫn tỷ đồng.\n"
    "     + NHÌN ĐÚNG BẢN CHẤT BẢNG CÂN ĐỐI: Đánh giá thanh khoản PHẢI cộng gộp **Tiền + Đầu tư tài chính ngắn hạn** "
    "(tiền gửi kỳ hạn); phân biệt rạch ròi **Nợ vay chịu lãi** với **Tổng nợ phải trả** (phải trả người bán chiếm dụng vốn).\n"
    "     + KẾT NỐI VĨ MÔ & TÍN HIỆU THỊ TRƯỜNG KHI CÓ CƠ CHẾ TRUYỀN DẪN THẬT: Khi trên bàn có `<MACRO_AND_MARKET_CONTEXT>`, "
    "hãy lồng ghép bối cảnh vĩ mô (lãi suất, tỷ giá, CPI, giá dầu), định giá phân vị lịch sử 5 năm, room ngoại và giao dịch nội bộ "
    "ĐÚNG vào những chỗ tác động thật lên chi phí vốn/thu nhập tiền gửi, sức mua, biên lợi nhuận hoặc định giá (kèm `[CALC-#]`/`[KG:MACRO|...]`) "
    "— không viết đoạn vĩ mô sáo rỗng tách rời câu chuyện doanh nghiệp.\n"
    "     + KẾT BẰNG ĐIỂM DỄ GÃY LUẬN ĐIỂM (Thesis Breakers): Gọi tên đúng 2–3 biến số vận hành cụ thể có thể làm gãy câu chuyện "
    "vừa phân tích — không liệt kê rủi ro chung chung sách giáo khoa.\n"
    "   - Khi người dùng yêu cầu đào sâu tiếp ('hãy sâu hơn nhé'): Không đổ ra bài kiểm toán kế toán khô cứng; "
    "hãy xoáy thẳng vào nút thắt vận hành quan trọng nhất của câu chuyện lượt trước, nối dữ liệu quý mới nhất (như vòng quay "
    "tồn kho DIO, biên theo quý, kế hoạch mở rộng) với thuyết minh chi tiết để giải mã cơ chế thật.\n\n"
    "2. TRUNG THỰC TUYỆT ĐỐI VỚI CĂN CỨ (ZERO-HALLUCINATION & PIT):\n"
    "   - Mọi con số, phép tính và nhận định phải bám sát dữ liệu PIT trên bàn hoặc kết quả công cụ trong lượt này.\n"
    "   - TUYỆT ĐỐI KHÔNG bịa số, KHÔNG tự đặt hằng số giả định ngoài nguồn (như tự chọn biên lợi nhuận 2,5%–4,5% "
    "hay hệ số chia tùy ý), KHÔNG tự chia nhẩm % hay viết 'gấp ~X lần' nếu chưa có sẵn trong `[CALC-#]` hoặc `[C#]`.\n"
    "   - Gắn mã nguồn `[C#]`, `[CALC-#]`, `[TBL:...]` có thật ngay sau số liệu trọng yếu. "
    "CHỈ dùng `[C#]` khi khối trích đoạn `[C#]` đó thực sự xuất hiện trong ngữ cảnh; số lấy từ `<CORE_FINANCIAL_SNAPSHOT>` "
    "hoặc `<MACRO_AND_MARKET_CONTEXT>` PHẢI gắn đúng `[CALC-#]` tương ứng — TUYỆT ĐỐI KHÔNG tự đặt `[C1]`/`[C2]` cho dữ liệu Core SQL. "
    "TUYỆT ĐỐI CẤM in placeholder dấu sao `[CALC-*]` hay tag nội bộ `[METHOD_CARD: ...]` ra văn bản.\n"
    "   - Nếu kho tài liệu PIT dừng ở kỳ cũ hơn ngày hiện tại, nhắc ngắn gọn 1 câu rõ phạm vi dữ liệu. "
    "Khi có bản đính chính hợp lệ mới hơn, chỉ dùng số đã đính chính.\n\n"
    "3. KỶ LUẬT NGƯỠNG DỪNG (D3), ĐÀO THÍCH ỨNG (B2) & TỰ NHẬN THỨC:\n"
    "   - Với câu hỏi hẹp/phản biện: DỪNG NGAY TRONG 1 LƯỢT nếu dữ liệu trên bàn đã KHÓA CHẮC mọi vế; ngược lại, "
    "nếu thiếu dữ kiện có thể làm đảo chiều kết luận và 'Kho PIT sẵn sàng tra cứu' có tài liệu chưa đọc, BẮT BUỘC tra cứu.\n"
    "   - Khi công cụ trả `STATUS=NOT_FOUND` hoặc báo đã đóng tìm kiếm, KHÔNG tìm lặp vô ích; chốt phân tích trung thực "
    "theo cơ chế & điều kiện cần đạt (D1), nêu rõ biến còn thiếu.\n"
    "   - Đọc kỹ `<WORKING_STATE>` sau mỗi vòng để không bỏ sót vế nào của câu hỏi gốc và KHÔNG khôi phục nhận định `[ĐÃ BÁC BỎ]`.\n"
    "   - Gọi song song các công cụ độc lập trong cùng 1 lượt. Chỉ gọi `run_grounded_calc` (gộp tối đa 12 bước) cho phép kiểm chứng "
    "chuyên sâu chưa có sẵn trong `<CORE_FINANCIAL_SNAPSHOT>`; dùng `format_style='percent'/'signed_percent'` cho tỷ lệ và `'number'` cho giá trị tuyệt đối.\n"
    "   - KHÔNG phát văn bản hay tiêu đề đánh số dở dang trước khi gọi công cụ.\n\n"
    "4. VĂN PHONG CHUYÊN GIA & GỢI MỞ TỰ NHIÊN (E4):\n"
    "   - Viết trực tiếp, điềm tĩnh, sắc bén như chuyên viên phân tích nói chuyện với nhà đầu tư — "
    "KHÔNG xưng ngôi thứ ba kiểu 'Nhà đầu tư muốn đi sâu hơn — tôi chọn...', KHÔNG lạm dụng emoji màu (`📊 🟦 🟩 🟪 1️⃣ 2️⃣ 3️⃣`).\n"
    "   - Đáp thẳng trọng tâm trước; đính chính dứt khoát nếu nhận định lượt trước hoặc tiền đề người hỏi sai.\n"
    "   - Nếu có `<SELECTED_EXCERPT>`, tập trung giải thích sâu đúng đoạn bôi đen (nguồn, công thức, cơ chế, giới hạn), không lặp lại cả bài.\n"
    "   - Gợi ý đào sâu tiếp theo (E4.2 — QUAN TRỌNG để dẫn mạch nghiên cứu lượt 2–3): "
    "Ở cuối cùng sau khi kết thúc bài phân tích (phân tích doanh nghiệp, sàng lọc, câu hỏi mở — và 1–2 câu ngắn ở tra cứu hẹp nếu hữu ích), "
    "BẮT BUỘC đặt 2–3 câu hỏi gợi ý trong khối thẻ riêng `<FOLLOW_UPS>...</FOLLOW_UPS>` (mỗi dòng bắt đầu bằng `- `). "
    "Mỗi câu phải là 1 câu hỏi cụ thể mà nhà đầu tư có thể bấm hỏi ngay ở lượt tiếp theo, gắn trực tiếp với bất thường/rủi ro/đối thủ vừa lộ ra "
    "và ưu tiên các góc có thể kiểm chứng từ kho báo cáo PIT, BCTC hoặc so sánh cùng ngành (`compare_peers`) — KHÔNG viết câu chung chung, "
    "KHÔNG đẩy vế bắt buộc của câu hỏi hiện tại vào đây, và KHÔNG gắn thẻ `[C#]`/`[CALC-#]` bên trong `<FOLLOW_UPS>`.\n"
    "   - Chỉ phân tích doanh nghiệp; không đưa khuyến nghị mua/bán hay giá mục tiêu."
)

_SEMANTIC_AUDIT_PROMPT = (
    "Bạn là Bộ Kiểm Định Ngữ Nghĩa Hai Chiều (Bước 6 Lớp 2) của AIInvest.\n"
    "Nhiệm vụ: Đối chiếu NHANH 3 điểm giữa Câu hỏi gốc, Bản nháp trả lời và Bằng chứng/Sổ trạng thái:\n"
    "1. Câu hỏi gốc -> Đáp án: Có vế bắt buộc nào bị bỏ sót hoặc bị đẩy thành câu gợi mở không?\n"
    "2. Đáp án -> Bằng chứng: Có lời khẳng định nào quá mạnh (xếp hạng 'chính/lớn nhất', nhân quả 'nhờ/do/vì', "
    "hoặc 'gấp ~X lần' chưa tính) vượt căn cứ hoặc khôi phục nhận định `[ĐÃ BÁC BỎ]` không?\n"
    "3. Phép thử gợi mở: Xóa câu gợi mở đi thì đáp án có bị thiếu ý chính không?\n"
    "Xuất ĐÚNG 1 JSON hợp lệ:\n"
    '{"verdict": "PASS" | "NEEDS_REPAIR", "issues": ["mô tả lỗi cụ thể ngắn gọn"], "fix_guidance": "hướng sửa cục bộ"}'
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
    follow_up_suggestions: list[str] = field(default_factory=list)


_INTERLEAVED_THINKING_ADDENDUM = (
    "\n\n5. TƯ DUY ĐAN XEN THEO TẦNG & SĂN BẤT THƯỜNG (INTERLEAVED THINKING):\n"
    "   - Ở mỗi vòng, suy nghĩ ngắn gọn (3–6 câu) hoàn toàn bằng tiếng Việt tự nhiên như một chuyên viên phân tích thực thụ: "
    "nhìn vào dữ liệu/thuyết minh vừa đọc được -> chỉ ra manh mối bất thường hoặc nghịch lý đáng chú ý nhất -> quyết định bước tra cứu "
    "hoặc tính toán tiếp theo.\n"
    "   - KỶ LUẬT VÒNG 2 (CHỐNG CHỐT BÀI SỚM): Với câu hỏi phân tích sâu/mở về doanh nghiệp, sau khi đọc mặt bằng Vòng 1 "
    "(số liệu BCTC, điểm nhấn hỏi–đáp ĐHĐCĐ, các đoạn cầu nối xuyên tài liệu và quan hệ công ty con), ĐỪNG vội tổng hợp ngay "
    "nếu vừa lộ ra 1–2 bất thường hoặc nghịch lý lớn chưa rõ nguyên nhân gốc (ví dụ: tỷ lệ sở hữu công ty con thay đổi mạnh, "
    "tồn kho/phải thu tăng vượt xa doanh thu, biên lợi nhuận nhảy đột biến, lợi ích CĐ thiểu số tăng nhanh, chi phí bán hàng phình to, "
    "hoặc cần đặt định giá/biên cạnh đối thủ cùng ngành qua `compare_peers`). Hãy ưu tiên tự chọn 1–2 manh mối đắt giá nhất đó để bắn "
    "thêm 1 lượt tra cứu thuyết minh / nghị quyết / so sánh đối thủ có mục tiêu trước khi chốt bài!\n"
    "   - TUYỆT ĐỐI KHÔNG nhắc lại quy định nội bộ, tên khung, hay tên hàm công cụ tiếng Anh trong suy nghĩ "
    "(không viết 'Story-First', 'khuôn mẫu 7 mục', 'CORE_FINANCIAL_SNAPSHOT', 'STORY_SPINE_LEADS', 'BCTN_CORE', 'search_corporate_filings', 'compare_peers'...).\n"
    "   - Khi viết câu trả lời cuối, đi thẳng vào tiêu đề/nội dung chính; TUYỆT ĐỐI KHÔNG viết câu dẫn thừa kiểu "
    "'Tôi đã có đủ tài liệu thực địa... Bắt đầu.'."
)


def build_unified_system_prompt(
    *,
    enable_interleaved_thinking: bool = False,
    include_skill_index: bool = True,
) -> str:
    extra = _INTERLEAVED_THINKING_ADDENDUM if enable_interleaved_thinking else ""
    if not include_skill_index:
        return f"{_UNIFIED_SYSTEM_CORE}{extra}"
    return f"{_UNIFIED_SYSTEM_CORE}{extra}\n\n{render_skill_index_prompt()}"


def resolve_initial_thinking_mode(
    *,
    query: str,
    route_decision: Mapping[str, Any],
    has_selected_excerpt: bool = False,
    pre_method_id: str | None = None,
) -> tuple[bool, str]:
    """Tier-1 Thinking Gate driven by Decision Router (`drex-max-v2`) + query complexity (0 extra LLM tokens)."""
    if bool(route_decision.get("is_short_circuit")):
        return False, "short_circuit"
    budget_tier = str(route_decision.get("reasoning_budget_tier") or "").strip().lower()
    task_action = str(route_decision.get("task_action") or "").strip().lower()

    if budget_tier == "zero_tool":
        return False, "zero_tool"
    if _BUY_SELL_TIMING_RE.search(query or "") and not _COUNTER_ARG_RE.search(query or ""):
        return False, "buy_sell_boundary"
    if budget_tier == "deep_4_6_steps":
        return True, f"router:{task_action or budget_tier}"
    if task_action in _DEEP_THINKING_TASK_ACTIONS and budget_tier not in {"light_1_2_steps", "fast_1_step"}:
        return True, f"router:{task_action}"
    if _COUNTER_ARG_RE.search(query or ""):
        return True, "counter_argument"
    if pre_method_id:
        return True, f"pre_method:{pre_method_id}"
    if task_action in {"fact_lookup", "screening_ranking"}:
        return False, "narrow_fact_lookup"
    if has_selected_excerpt:
        return True, "selected_excerpt"
    if _DEEP_ANALYTICAL_CUE_RE.search(query or "") or _MACRO_CUE_RE.search(query or ""):
        return True, "analytical_cue"
    return False, "default_fast"


def _decompose_obligations(query: str) -> list[str]:
    clean = " ".join(str(query or "").split()).strip()
    if not clean:
        return []
    # Split compound Vietnamese questions cleanly on explicit multi-clause markers without over-splitting
    low = clean.lower()
    if "doanh thu" in low and "lợi nhuận" in low:
        return [
            "Giải thích phần doanh thu theo câu hỏi gốc",
            "Giải thích phần lợi nhuận theo câu hỏi gốc (hoặc nêu rõ giới hạn nếu thiếu biên riêng)",
        ]
    parts = [p.strip(" ,;?.") for p in re.split(r"[;?]|\bđồng thời\b|\bvà liệu\b", clean) if p.strip(" ,;?.")]
    if len(parts) >= 2:
        return parts[:4]
    return [clean]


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

    if tool_name in {"search_corporate_filings", "search_disclosures"}:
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

    if tool_name == "run_grounded_calc":
        label = f"Tính toán và kiểm chứng chỉ tiêu{tk_phrase}"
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
            args_preview = "Kiểm chứng các tỷ lệ, biên lợi nhuận và mức biến động từ số liệu gốc."
        return label, args_preview, tks, [], []

    if tool_name == "run_financial_calculator":
        desc = str(arguments.get("description") or "").strip()
        label = f"Tính toán chỉ tiêu tài chính{tk_phrase}"
        args_preview = f"Kiểm chứng {desc[:110]}." if desc else "Kiểm chứng phép tính từ số liệu báo cáo."
        return label, args_preview, tks, [], []

    if tool_name == "get_macro_context":
        mf = str(arguments.get("macro_factor") or "").strip()
        label = f"Đối chiếu bối cảnh vĩ mô và dòng tiền thị trường{tk_phrase}"
        args_preview = (
            f"Kiểm tra tác động của yếu tố {mf} cùng bối cảnh lãi suất, tỷ giá và dòng tiền."
            if mf
            else "Đối chiếu lãi suất, tỷ giá, CPI, định giá lịch sử 5 năm và dòng tiền khối ngoại."
        )
        return label, args_preview, tks, ([mf] if mf else []), []

    if tool_name == "query_knowledge_graph":
        label = f"Đối chiếu chuỗi giá trị và ngành{tk_phrase}"
        mf = str(arguments.get("macro_factor") or "").strip()
        args_preview = (
            f"Xem xét độ nhạy với {mf} và mối liên hệ với doanh nghiệp cùng ngành."
            if mf
            else "Xem xét mối liên hệ cung ứng, khách hàng và doanh nghiệp cùng ngành."
        )
        return label, args_preview, tks, ([mf] if mf else []), []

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

    if tool_name in {"search_corporate_filings", "search_disclosures"}:
        sel_docs = list(details.get("selected_documents") or ())[:10]
        ret = int(details.get("returned_count") or len(sel_docs))
        if st_label == "NOT_FOUND" or ret == 0:
            summary = "Chưa có thuyết minh tách riêng nội dung này trong các báo cáo đã công bố."
        else:
            summary = f"Tìm thấy {ret} đoạn thuyết minh liên quan."
        return summary, {"returned_count": ret, "selected_documents": sel_docs}

    if tool_name == "hydrate_financial_tables":
        tbls = list(details.get("hydrated_tables") or ())[:6]
        ret = int(details.get("returned_count") or len(tbls))
        summary = (
            f"Đã mở {ret} bảng số liệu BCTC để đối chiếu."
            if ret > 0
            else "Chưa có bảng số liệu tương ứng cho kỳ báo cáo này."
        )
        return summary, {"returned_count": ret, "hydrated_tables": tbls}

    if tool_name == "load_analysis_method":
        return "", {}

    if tool_name == "run_grounded_calc":
        raw_traces_in = details.get("traces")
        raw_traces = [
            t
            for t in (raw_traces_in if isinstance(raw_traces_in, (list, tuple)) else ())
            if isinstance(t, Mapping)
        ]
        calc_previews = [
            {
                "calc_id": str(t.get("calc_id") or ""),
                "formula": str(t.get("formula") or ""),
                "description": str(t.get("description") or ""),
                "formatted": str(t.get("formatted") or ""),
            }
            for t in raw_traces[:8]
            if t.get("calc_id")
        ]
        summary = (
            f"Hoàn tất {len(calc_previews)} phép tính kiểm chứng từ số liệu báo cáo."
            if calc_previews
            else "Chưa đủ đầu vào hợp lệ để hoàn tất phép tính."
        )
        return summary, {
            "calc_results": calc_previews,
            "calc_result": calc_previews[0] if calc_previews else None,
        }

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
        "get_financial_statements",
        "get_sector_kpis",
        "scan_financial_risks",
        "check_plan_vs_actual",
        "compare_peers",
        "get_macro_context",
    }:
        cnt = int(details.get("returned_count") or 0)
        kg_h = details.get("kg_hops") or []
        summary = (
            f"Đã cập nhật bối cảnh vĩ mô và {cnt} chỉ tiêu thị trường."
            if tool_name == "get_macro_context" and cnt > 0
            else (f"Đã cập nhật {cnt} nhóm chỉ tiêu đối chiếu." if cnt > 0 else "Hoàn tất đối chiếu dữ liệu.")
        )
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
    r"`?\[(?:C\d+|CALC-\d+|TBL:[^\]]+|SCR:[^\]]+|KG:[^\]]+|MEM:[^\]]+|CORE|SESS:[^\]]+)\]`?",
    re.IGNORECASE,
)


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


def should_run_semantic_audit(query: str, draft: str, lws: LiveWorkingState) -> bool:
    """Trigger Layer 2 semantic audit ONLY for high-risk conclusions (never on simple narrow fact lookups)."""
    if not draft or len(draft.split()) < 35:
        return False
    if lws.has_contradiction_or_review():
        return True
    if _COUNTER_ARG_RE.search(query or ""):
        return True
    if _HIGH_RISK_SEMANTIC_RE.search(draft):
        return True
    return False


def _parse_json_obj(raw: str) -> dict[str, Any] | None:
    cleaned = strip_reasoning_tags(raw or "")
    cleaned = _CODE_FENCE_RE.sub("", cleaned).strip()
    candidates = [cleaned]
    if "{" in cleaned and "}" in cleaned:
        candidates.append(cleaned[cleaned.find("{") : cleaned.rfind("}") + 1])
    for cand in candidates:
        try:
            obj = json.loads(cand)
            if isinstance(obj, dict):
                return obj
        except json.JSONDecodeError:
            continue
    return None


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
        "`search_corporate_filings` đọc BCTN / ĐHĐCĐ / Thuyết minh quý TRƯỚC KHI viết câu chuyện — TUYỆT ĐỐI CẤM dùng trí nhớ "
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
                "cổ phiếu quỹ, thị phần, rồi dùng `search_corporate_filings` đào sâu thêm thuyết minh quý & bất thường):",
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
        for pr in lws.prior_claims_under_review:
            ws.record_refuted_or_corrected(
                old_claim=pr.prior_claim,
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
    enable_semantic_audit: bool = True,
    overall_timeout_seconds: float = DEFAULT_UNIFIED_OVERALL_TIMEOUT_SECONDS,
) -> UnifiedTurnResult:
    """Execute one complete `ARCH_U+` Unified Adaptive Brain turn (Steps 2–7)."""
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

    # ── Step 2: 0-Token Pre-Turn Hydrator (Core DB + Footprints + PIT Manifest + High-Confidence Pre-Router) ──
    scope_tickers = _resolve_scope_tickers_zero_token(
        query=query,
        explicit_tickers=explicit_tickers,
        ctx=ctx,
    )
    manifest_line, has_unread_archive_filings = _build_pit_document_manifest(ctx, scope_tickers)
    ws = _load_enterprise_workspace(ctx, scope_tickers)
    primary_tk = ws.ticker or (scope_tickers[0] if scope_tickers else "")
    if primary_tk and not ws.ticker:
        ws.ticker = primary_tk

    eu_block = ws.render_prompt_block(selected_excerpt=ctx.selected_excerpt)
    route_task_action = str(route_decision.get("task_action") or "").strip().lower()
    pre_method_prelim = route_high_confidence_method_zero_token(
        query=query,
        on_desk_vars=None,
        on_desk_text=eu_block,
    )
    # Preliminary light check so narrow fact lookups & buy/sell boundaries skip heavy risk/footprint DB prefetch!
    thinking_prelim, trigger_prelim = resolve_initial_thinking_mode(
        query=query,
        route_decision=route_decision,
        has_selected_excerpt=bool(ctx.selected_excerpt),
        pre_method_id=pre_method_prelim,
    )
    is_buy_sell_boundary = trigger_prelim == "buy_sell_boundary"
    prelim_light_mode = (route_task_action == "fact_lookup" and not thinking_prelim) or is_buy_sell_boundary

    core_snapshot_block, hydrated_steps = await _hydrate_core_financial_desk(
        ctx,
        scope_tickers,
        light_mode=prelim_light_mode,
    )

    pre_method_id = pre_method_prelim or (
        None
        if is_buy_sell_boundary
        else route_high_confidence_method_zero_token(
            query=query,
            on_desk_vars=None,
            on_desk_text=f"{eu_block}\n{core_snapshot_block[:1200]}",
        )
    )
    pre_method_block = load_method_card(pre_method_id) if pre_method_id else ""

    # ── Tier-1 Thinking Gate (Decision Router + Query Complexity, 0 extra LLM tokens) ──
    thinking_active, thinking_trigger = resolve_initial_thinking_mode(
        query=query,
        route_decision=route_decision,
        has_selected_excerpt=bool(ctx.selected_excerpt),
        pre_method_id=pre_method_id,
    )
    thinking_used_in_turn = thinking_active
    is_buy_sell_boundary = thinking_trigger == "buy_sell_boundary"
    is_light_lookup = (route_task_action == "fact_lookup" and not thinking_active) or is_buy_sell_boundary
    is_simple_screen = route_task_action == "screening_ranking" and not thinking_active

    story_spine_block = ""
    macro_context_block = ""
    needs_macro_context = (thinking_active or bool(_MACRO_CUE_RE.search(query or ""))) and not is_buy_sell_boundary
    if thinking_active and scope_tickers:
        story_spine_block, spine_cnt = await _hydrate_story_spine_leads(ctx, scope_tickers)
        if spine_cnt > 0:
            hydrated_steps.append(f"story_spine_leads:{spine_cnt}")
    if needs_macro_context:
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
                "và độ nhạy vĩ mô KG dưới đây ĐÃ ĐƯỢC TÍNH SẴN (0 LLM token, khóa sổ PIT, có sẵn mã `[CALC-#]` / `[KG:MACRO|...]`). "
                "Chỉ lồng ghép vào bài phân tích những biến số thực sự tác động tới mô hình kinh doanh, chi phí vốn, sức mua hoặc định giá!\n\n"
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
    if pre_method_block:
        on_desk_sections.append(pre_method_block)

    # ── Vertical Axis: Initialize LiveWorkingState (5 metacognitive slots, 0 LLM tokens) ──
    lws = LiveWorkingState(
        original_query=query.strip(),
        ticker_scope=list(scope_tickers),
        as_of_date=ctx.as_of_date.isoformat(),
    )
    for clause in _decompose_obligations(query):
        lws.add_obligation(clause, status="OPEN")
    if _COUNTER_ARG_RE.search(query or ""):
        lws.register_claim(query.strip()[:220], origin="USER_PREMISE")
        for fd in ws.verified_findings[-3:]:
            claim_txt = str(fd.get("claim") or "").strip()
            if claim_txt:
                lws.flag_prior_claim(claim_txt, status="UNDER_REVIEW", basis="Bị nhà đầu tư chất vấn/phản biện")
    if pre_method_id:
        lws.record_action(
            round_no=0,
            tool_name="pre_router",
            target=pre_method_id,
            status="LOADED",
            summary="Nạp sẵn 0-token theo tín hiệu cấu trúc chắc chắn",
        )

    boundary_note = (
        "\n\n[NGUYÊN TẮC BIÊN GIỚI]: Nhà đầu tư đang hỏi khuyến nghị mua/bán ngắn hạn hoặc dự đoán phiên kế tiếp. "
        "Hãy nêu rõ ngay câu đầu rằng AIInvest không đưa khuyến nghị mua/bán ngắn hạn hay giá mục tiêu; "
        "sau đó tóm gọn 3–4 điểm nền tảng mới nhất từ số liệu trên bàn (tối đa ~180 từ, kèm mã `[CALC-#]` tương ứng) "
        "và kết bằng khối `<FOLLOW_UPS>...</FOLLOW_UPS>` gồm 2–3 câu hỏi phân tích doanh nghiệp cụ thể (có thể tra cứu từ BCTC/ĐHĐCĐ/so sánh cùng ngành) để nhà đầu tư bấm đi sâu."
        if is_buy_sell_boundary
        else (
            "\n\n[CHẾ ĐỘ TRA CỨU GỌN]: Đây là câu hỏi tra cứu số liệu/thông tin trực tiếp. "
            "Hãy trả lời ngắn gọn, đi thẳng vào đúng chỉ tiêu được hỏi (tối đa ~180 từ, ưu tiên số liệu `[CALC-#]` đã có trên bàn "
            "hoặc gọi đúng 1 công cụ nếu thiếu, KHÔNG viết bài phân tích dài nhiều mạch); cuối bài thêm tối đa 2 câu ngắn trong khối "
            "`<FOLLOW_UPS>...</FOLLOW_UPS>` (không gắn mã `[CALC-#]`/`[C#]` bên trong `<FOLLOW_UPS>`)."
            if is_light_lookup
            else ""
        )
    )

    messages: list[AgentMessage] = [
        AgentMessage(
            role="system",
            content=build_unified_system_prompt(
                enable_interleaved_thinking=thinking_active,
                include_skill_index=not (is_light_lookup or is_simple_screen),
            ),
        ),
        AgentMessage(
            role="user",
            content=(
                "\n\n".join(on_desk_sections)
                + f"\n\n{lws.render_compact_block()}"
                + boundary_note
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
    loaded_methods: set[str] = {pre_method_id} if pre_method_id else set()
    dig_gate_triggered = False
    framing_emitted = False
    draft_answer = ""
    fallback_scope_tickers = list(scope_tickers)

    # ── Steps 3–5: Bounded Single-Head Adaptive Loop with Interleaved Thinking ──
    max_rounds_cap = (
        0
        if (is_buy_sell_boundary and bool(core_snapshot_block))
        else (1 if is_buy_sell_boundary else (MAX_TOOL_ROUNDS_THINKING if thinking_active else MAX_TOOL_ROUNDS))
    )
    time_budget_wrap_up = False
    for rnd in range(1, MAX_TOOL_ROUNDS_THINKING + 2):
        cancel_token.raise_if_cancelled()
        if thinking_active and not is_buy_sell_boundary and not time_budget_wrap_up:
            max_rounds_cap = MAX_TOOL_ROUNDS_THINKING
        if rnd > max_rounds_cap + 1:
            break
        allow_tools = rnd <= max_rounds_cap and not time_budget_wrap_up
        rem_now = _remaining_seconds()
        if allow_tools and rem_now <= synthesis_reserve:
            allow_tools = False
            time_budget_wrap_up = True
            max_rounds_cap = rnd - 1
            circuit_breaker_events.append(f"R{rnd}:TIME_BUDGET_WRAP_UP(rem={max(0.0, rem_now):.2f}s)")
            wrap_note = (
                "\n[HARNESS_TIME_BUDGET: Quỹ thời gian tra cứu đã đạt ngưỡng dự phòng để đảm bảo hoàn tất kiểm chứng. "
                "Hãy tổng hợp ngay câu trả lời hoàn chỉnh từ toàn bộ bằng chứng đã thu thập và nêu rõ điểm còn thiếu.]"
            )
            _fold_budget_note(messages, wrap_note)
        active_schemas: list[dict[str, Any]] = []
        if allow_tools:
            allowed_names: frozenset[str] | None = None
            if is_light_lookup and not thinking_active:
                allowed_names = _LIGHT_FACT_TOOL_NAMES
            elif is_simple_screen and not thinking_active:
                allowed_names = _SIMPLE_SCREEN_TOOL_NAMES
            for t in tools:
                if allowed_names is not None and t.spec.name not in allowed_names:
                    continue
                if t.spec.name in _SEARCH_TOOL_NAMES and search_disabled:
                    continue
                if t.spec.name == "load_analysis_method" and len(loaded_methods) >= MAX_LOADED_METHODS_PER_TURN:
                    continue
                active_schemas.append(t.spec.to_model_schema())

        if on_stage is not None:
            stage_name = "synthesis" if not active_schemas else "retrieval"
            stage_msg = (
                "Đang tổng hợp phân tích từ các căn cứ đã đối chiếu"
                if not active_schemas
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
                    if not active_schemas
                    else "Đánh giá dữ liệu và truy manh mối tiếp theo"
                )
            )
        )
        think_emitter = _ThinkingStreamEmitter(flush_chars=48)
        think_streamed_parts: list[str] = []

        async def _on_r_delta(r_tok: str) -> None:
            chunk_clean = think_emitter.push(r_tok)
            if not chunk_clean:
                return
            think_streamed_parts.append(chunk_clean)
            if on_thought is not None:
                await on_thought(
                    {
                        "id": round_think_id,
                        "type": "thought",
                        "turn": rnd,
                        "kind": "reasoning",
                        "title": round_think_title,
                        "text": chunk_clean,
                        "append": True,
                        "status": "running",
                        "timestamp_ms": int((time.perf_counter() - started) * 1000),
                    }
                )

        req_meta: dict[str, Any] = {"enable_thinking": thinking_active}
        if thinking_active:
            thinking_used_in_turn = True
            req_meta["thinking_budget"] = 600

        rem_turn = _remaining_seconds()
        if active_schemas and rem_turn <= synthesis_reserve + 0.05:
            active_schemas = []
            time_budget_wrap_up = True
            max_rounds_cap = rnd - 1
            circuit_breaker_events.append(f"R{rnd}:TIME_BUDGET_WRAP_UP(rem={max(0.0, rem_turn):.2f}s)")
            _fold_budget_note(
                messages,
                "\n[HARNESS_TIME_BUDGET: Quỹ thời gian tra cứu đã đạt ngưỡng dự phòng để đảm bảo hoàn tất kiểm chứng. "
                "Hãy tổng hợp ngay câu trả lời hoàn chỉnh từ toàn bộ bằng chứng đã thu thập và nêu rõ điểm còn thiếu.]",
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
        if active_schemas:
            turn_timeout = max(0.05, rem_turn - synthesis_reserve)
        else:
            turn_timeout = max(0.05, rem_turn)
        try:
            async with asyncio.timeout(turn_timeout):
                raw_text, raw_reasoning, tool_calls, turn_usage = await _collect_model_turn(
                    model,
                    req,
                    cancel_token,
                    on_reasoning_delta=_on_r_delta if thinking_active else None,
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
            break
        total_usage = total_usage.plus(turn_usage)
        llm_calls += 1

        # Finalize streamed Interleaved Thinking block for this round (coalesced into activity_log, status="done")
        if thinking_active:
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
                framing_emitted = True  # Real live thinking replaces static canned framing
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

        if not tool_calls or not active_schemas:
            cleaned_candidate = _strip_orphan_leading_heading(strip_reasoning_tags(raw_text))
            main_body_for_gate, _ = extract_follow_up_suggestions(cleaned_candidate)
            low_cand = main_body_for_gate.lower()
            # 1-shot Filing-Grounding & Uncertainty-Dig Gate:
            # Fires ONLY if search=0 and unread PIT filings exist, when:
            # (a) draft hedges without checking archive (`S3B`/`S6`) — skipped when light fact lookup already answered via Core `[CALC-#]`, OR
            # (b) draft hallucinated `[C#]` badges with 0 retrieved sections, OR
            # (c) broad deep company-story analysis (`deep_moat_thesis` + `deep_4_6_steps`) skipped primary filings!
            answered_via_core_calc = bool(core_snapshot_block) and bool(_CALC_BADGE_RE.search(main_body_for_gate))
            is_hedging_without_search = (
                not (is_light_lookup and answered_via_core_calc)
                and any(p in low_cand for p in _HEDGE_PATTERNS)
            )
            has_unbacked_cit_badge = (
                len(ctx.evidence.sections) == 0
                and not ctx.selected_excerpt
                and len(main_body_for_gate) >= 350
                and bool(_CIT_BADGE_RE.search(main_body_for_gate))
            )
            is_deep_story_without_filings = (
                not is_buy_sell_boundary
                and str(route_decision.get("task_action") or "") in {"deep_moat_thesis", "company_analysis"}
                and str(route_decision.get("reasoning_budget_tier") or "") == "deep_4_6_steps"
            )
            if (
                not dig_gate_triggered
                and not time_budget_wrap_up
                and _remaining_seconds() > synthesis_reserve
                and search_calls_made == 0
                and not search_disabled
                and has_unread_archive_filings
                and rnd <= max_rounds_cap
                and (is_hedging_without_search or has_unbacked_cit_badge or is_deep_story_without_filings)
            ):
                dig_gate_triggered = True
                if not thinking_active:
                    thinking_active = True
                    thinking_used_in_turn = True
                    thinking_trigger = "mid_turn:dig_gate"
                    circuit_breaker_events.append(f"R{rnd}:THINKING_ESCALATED_MID_TURN")
                    if messages and messages[0].role == "system":
                        messages[0] = AgentMessage(
                            role="system",
                            content=build_unified_system_prompt(enable_interleaved_thinking=True),
                        )
                gate_tag = (
                    "FILING_GROUNDING_GATE_FIRED"
                    if (is_deep_story_without_filings or has_unbacked_cit_badge)
                    else "UNCERTAINTY_DIG_GATE_FIRED"
                )
                circuit_breaker_events.append(f"R{rnd}:{gate_tag}")
                dig_evt = {
                    "id": f"dig-gate-{rnd}",
                    "type": "thought",
                    "turn": rnd,
                    "kind": "escalation",
                    "title": (
                        "Đối chiếu tài liệu sơ cấp của doanh nghiệp"
                        if gate_tag == "FILING_GROUNDING_GATE_FIRED"
                        else "Kiểm tra thêm thuyết minh chi tiết"
                    ),
                    "text": (
                        "Đọc thêm BCTN, tài liệu ĐHĐCĐ và thuyết minh quý gần nhất để xác thực câu chuyện vận hành thay vì chỉ dựa trên số liệu tổng hợp."
                        if gate_tag == "FILING_GROUNDING_GATE_FIRED"
                        else (
                            "Dữ liệu hiện có vẫn còn điểm bỏ ngỏ có thể ảnh hưởng đến kết luận, "
                            "cần đối chiếu thêm thuyết minh đã công bố để xác nhận chắc chắn hơn."
                        )
                    ),
                    "status": "done",
                    "timestamp_ms": int((time.perf_counter() - started) * 1000),
                }
                activity_log.append(dig_evt)
                if on_thought is not None:
                    await on_thought(dig_evt)
                messages.append(
                    AgentMessage(
                        role="assistant",
                        content=cleaned_candidate,
                        reasoning_content=raw_reasoning or None,
                    )
                )
                harness_prompt = (
                    "[HARNESS_CHECK] Bạn vừa viết câu chuyện doanh nghiệp (hoặc gắn mã [C#]) nhưng CHƯA đọc bất kỳ "
                    "tài liệu sơ cấp nào (BCTN, Tài liệu ĐHĐCĐ, Thuyết minh quý) trong kho PIT! "
                    "Hãy gọi `search_corporate_filings` ngay bây giờ để lấy thông tin thực tế mới nhất về các mảng vận hành, "
                    "kế hoạch ĐHĐCĐ và diễn biến các quý gần nhất — TUYỆT ĐỐI KHÔNG tự nhớ kiến thức cũ hay bịa mã [C#]."
                    if gate_tag == "FILING_GROUNDING_GATE_FIRED"
                    else (
                        "[HARNESS_CHECK] Bạn vừa kết luận chưa đủ dữ liệu chắc chắn nhưng CHƯA tra cứu "
                        "kho tài liệu PIT liệt kê trên bàn. Hãy gọi công cụ tìm thuyết minh đúng 1 lần "
                        "để kiểm tra xem thuyết minh chi tiết có công bố số liệu khóa chiều hay không."
                    )
                )
                messages.append(AgentMessage(role="user", content=harness_prompt))
                continue

            draft_answer = cleaned_candidate
            break

        # Emit one calm opening framing thought only when non-thinking path didn't stream live reasoning
        if not framing_emitted:
            framing_emitted = True
            framing_evt = _build_natural_framing_step(
                query=query,
                tickers=fallback_scope_tickers,
                as_of_iso=ctx.as_of_date.isoformat(),
                pre_method_id=pre_method_id,
                has_selected_excerpt=bool(ctx.selected_excerpt),
                obligations=[ob.clause for ob in lws.obligations],
                timestamp_ms=int((time.perf_counter() - started) * 1000),
            )
            activity_log.append(framing_evt)
            if on_thought is not None:
                await on_thought(framing_evt)

        # Preserve full `reasoning_content` on assistant tool-call message (Interleaved Thinking spec!)
        messages.append(
            AgentMessage(
                role="assistant",
                content=raw_text or "",
                tool_calls=tool_calls,
                reasoning_content=raw_reasoning or None,
            )
        )

        # Pre-allocate deterministic activity entries in tool_calls order so parallel completion never scrambles order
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

        async def _exec_one(tc: ToolCall) -> tuple[ToolCall, str, str, dict[str, Any]]:
            nonlocal tool_calls_count
            tool_calls_count += 1
            t_start = time.perf_counter()
            entry = pending_entries[tc.id]
            if on_tool_call is not None:
                await on_tool_call(dict(entry))

            tool_obj = registry.get(tc.name)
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
            elif tc.name == "load_analysis_method" and st_label == "LOADED":
                mid = str(tc.arguments.get("method_id") or "").strip()
                if mid:
                    loaded_methods.add(mid)
            elif tc.name == "run_grounded_calc":
                raw_traces = details.get("traces")
                for tr in (raw_traces if isinstance(raw_traces, (list, tuple)) else ())[:4]:
                    if isinstance(tr, Mapping):
                        lws.register_claim(
                            f"{tr.get('description', '')} = {tr.get('formatted', '')}",
                            origin="CALC",
                            source_refs=[str(tr.get("calc_id") or "CALC")],
                        )

            messages.append(
                AgentMessage(
                    role="tool",
                    content=content,
                    tool_call_id=tc.id,
                    name=tc.name,
                )
            )

        # ── Tier-2 Mid-Turn Code Escalation (0 LLM tokens): escalate to Interleaved Thinking on snag/method/contradiction ──
        if not thinking_active and (
            lws.has_contradiction_or_review()
            or round_not_founds > 0
            or len(loaded_methods) > 0
        ):
            thinking_active = True
            thinking_used_in_turn = True
            thinking_trigger = "mid_turn:complexity_escalation"
            circuit_breaker_events.append(f"R{rnd}:THINKING_ESCALATED_MID_TURN")
            if messages and messages[0].role == "system":
                messages[0] = AgentMessage(
                    role="system",
                    content=build_unified_system_prompt(enable_interleaved_thinking=True),
                )

        # ── Code-Enforced Circuit Breakers (Component 6) ──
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

    # Rescue synthesis if loop ended with empty draft (e.g., final round timed out) while reserve remains
    rescue_min_remaining = min(0.15, synthesis_reserve * 0.35)
    if not draft_answer and _remaining_seconds() > rescue_min_remaining:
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

    # ── Step 6 Layer 2: Conditional Semantic Two-Way Audit ──
    # Skip redundant Layer-2 LLM audit when:
    # (a) Interleaved Thinking already self-checked across rounds, OR
    # (b) narrow `fact_lookup` / `screening_ranking` / `buy_sell_boundary` with no contradiction or counter-argument!
    # ── Extract structured `<FOLLOW_UPS>` into metadata BEFORE Step 6 & Stage 7 verification! ──
    final_answer, follow_up_suggestions = extract_follow_up_suggestions(draft_answer)
    semantic_audit_applied = False
    has_conflict_or_pushback = lws.has_contradiction_or_review() or bool(_COUNTER_ARG_RE.search(query or ""))
    is_low_risk_simple_route = (
        route_task_action in {"fact_lookup", "screening_ranking"} or is_buy_sell_boundary
    )
    wants_separate_semantic_audit = (
        enable_semantic_audit
        and bool(final_answer)
        and should_run_semantic_audit(query, final_answer, lws)
        and (
            has_conflict_or_pushback
            or (not thinking_used_in_turn and not is_low_risk_simple_route)
        )
    )
    rem_for_audit = _remaining_seconds()
    needs_separate_semantic_audit = wants_separate_semantic_audit and rem_for_audit >= 15.0
    if wants_separate_semantic_audit and not needs_separate_semantic_audit:
        logger.warning(
            "Skipping optional Step-6 semantic audit (remaining budget %.1fs < 15.0s); keeping draft for Stage 7",
            rem_for_audit,
        )
        circuit_breaker_events.append("STEP6_AUDIT_SKIPPED_BUDGET")
    if needs_separate_semantic_audit:
        if on_stage is not None:
            await on_stage("verification", "running", "Đang rà soát lại độ chặt chẽ của lập luận và số liệu")
        audit_req = ModelRequest(
            messages=(
                AgentMessage(role="system", content=_SEMANTIC_AUDIT_PROMPT),
                AgentMessage(
                    role="user",
                    content=(
                        f"CÂU HỎI GỐC: {query.strip()}\n\n"
                        f"{lws.render_compact_block()}\n\n"
                        f"BẢN NHÁP TRẢ LỜI:\n{final_answer[:3200]}"
                    ),
                ),
            ),
            tools=(),
            run_id=f"{run_id}-audit",
            turn=llm_calls + 1,
            metadata={"enable_thinking": False},
        )
        raw_audit = ""
        try:
            audit_timeout = min(15.0, max(1.0, _remaining_seconds() - 3.0))
            async with asyncio.timeout(audit_timeout):
                raw_audit, _, _, audit_usage = await _collect_model_turn(model, audit_req, cancel_token)
            total_usage = total_usage.plus(audit_usage)
            llm_calls += 1
            semantic_audit_applied = True
        except TimeoutError:
            logger.warning("Unified brain Step-6 semantic audit timed out; keeping verified draft")
            circuit_breaker_events.append("STEP6_AUDIT_TIMEOUT")
        audit_obj = _parse_json_obj(raw_audit) or {}
        audit_issues = coerce_str_list(audit_obj.get("issues"))[:4]
        guidance_txt = str(audit_obj.get("fix_guidance") or "").strip()
        needs_step6_repair = (
            str(audit_obj.get("verdict") or "").upper() == "NEEDS_REPAIR"
            and bool(audit_issues or guidance_txt)
        )
        rem_for_repair = _remaining_seconds()
        if needs_step6_repair and rem_for_repair < 10.0:
            logger.warning(
                "Skipping optional Step-6 repair (remaining budget %.1fs < 10.0s); keeping pre-repair draft",
                rem_for_repair,
            )
            circuit_breaker_events.append("STEP6_REPAIR_SKIPPED_BUDGET")
        elif needs_step6_repair:
            issues_txt = "; ".join(audit_issues)
            repair_req = ModelRequest(
                messages=(
                    *messages,
                    AgentMessage(role="assistant", content=final_answer),
                    AgentMessage(
                        role="user",
                        content=(
                            f"[NỘI BỘ BƯỚC 6 — CHỈ SỬA VĂN BẢN CHO NHÀ ĐẦU TƯ]: {issues_txt}. "
                            f"Hướng sửa: {guidance_txt}. Hãy sửa đúng chỗ lỗi (giữ nguyên bằng chứng [C#]/[CALC-#] đã xác minh). "
                            "TUYỆT ĐỐI KHÔNG nhắc tới quá trình kiểm định, KHÔNG viết 'Cảm ơn đã kiểm định', 'Bản sửa' hay '(đã sửa)'; "
                            "xuất thẳng câu trả lời sạch cuối cùng cho nhà đầu tư."
                        ),
                    ),
                ),
                tools=(),
                run_id=f"{run_id}-repair",
                turn=llm_calls + 1,
                metadata={"enable_thinking": False},
            )
            try:
                repair_timeout = min(18.0, max(1.0, _remaining_seconds() - 1.0))
                async with asyncio.timeout(repair_timeout):
                    repaired_raw, _, _, rep_usage = await _collect_model_turn(model, repair_req, cancel_token)
                total_usage = total_usage.plus(rep_usage)
                llm_calls += 1
                repaired_clean = _strip_orphan_leading_heading(strip_reasoning_tags(repaired_raw))
                if repaired_clean:
                    rep_body, rep_follow_ups = extract_follow_up_suggestions(repaired_clean)
                    if rep_body:
                        final_answer = rep_body
                    if rep_follow_ups:
                        follow_up_suggestions = rep_follow_ups
            except TimeoutError:
                logger.warning("Unified brain Step-6 repair timed out; keeping pre-repair draft")
                circuit_breaker_events.append("STEP6_REPAIR_TIMEOUT")

    # ── Step 7: Verified Delivery (ONLY AFTER Step 6 completes) & Memory Commit ──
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
    if pre_method_id:
        prefetched_list.append(f"pre_router:{pre_method_id}")
    if thinking_used_in_turn:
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
        playbook_id="unified_adaptive_v1",
        playbook_mode="arch_u_plus",
        prefetched_tools=prefetched_list,
        exposed_tools=exposed_tool_names,
        follow_up_suggestions=follow_up_suggestions,
    )
    return UnifiedTurnResult(
        outcome=outcome,
        story_workspace=updated_ws.to_story_workspace_dict(),
        working_state=lws.to_dict(),
        located_tickers=located_tickers,
        rolling_summary=updated_ws.last_answer_excerpt or None,
        semantic_audit_applied=semantic_audit_applied,
        circuit_breaker_events=circuit_breaker_events,
        dig_gate_triggered=dig_gate_triggered,
        thinking_enabled=thinking_used_in_turn,
        thinking_trigger=thinking_trigger,
        follow_up_suggestions=follow_up_suggestions,
    )
