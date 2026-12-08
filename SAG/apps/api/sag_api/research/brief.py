"""Brief-Centric Research Planner & Deterministic Validator (`brief.py`).

Implements Components (1) and (2) of the SAG Brief-Centric Brain:
1. `create_research_brief`: 1 compact LLM call converting any investor query into a falsifiable
   `ResearchBrief` (concern, answer shape, target/anchor/candidate entities, premises to check
   first, atomic claims with typed evidence requirements, and ambiguity detection).
2. `validate_research_brief`: 0-LLM-token deterministic validator enforcing JSON schema, ACL,
   PIT period bounds (`<= as_of_date`), canonical `FactSet` / `KPI` / disclosure slot vocabulary,
   claim count budgets, anchor-vs-candidate invariants, and clarification gating.
"""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date
from typing import Any, Literal

from sag_agent.types import AgentMessage, CancellationToken, ModelProvider, ModelRequest, Usage
from sag_api.research.analytics.kpis import KPI_BY_ID
from sag_api.research.facts.catalog import CATALOG_BY_ID, resolve_template
from sag_api.research.tools.research_tools import CANONICAL_DISCLOSURE_SLOTS, normalize_disclosure_slots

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


BudgetTier = Literal["fast", "standard", "deep"]
CriterionOp = Literal[">=", "<=", ">", "<", "=="]
CriterionRef = Literal["literal", "anchor"]

CLAIM_BUDGET_BY_TIER: dict[str, int] = {
    "fast": 3,
    "standard": 5,
    "deep": 6,
}
MAX_PREMISES = 2
MAX_EVIDENCE_PER_CLAIM = 8
MAX_DOC_SPECS_PER_CLAIM = 2

# Composite metrics computable deterministically in `locate_candidates` on top of FactSet + market_cap
COMPOSITE_CANDIDATE_METRICS: frozenset[str] = frozenset(
    {
        "market_cap",
        "pe",
        "pb",
        "ev_ebitda",
        "fcf_yield",
        "cash_to_market_cap",
        "net_cash_to_market_cap",
        "net_cash",
        "total_debt",
        "net_debt",
        "revenue_yoy",
        "net_income_yoy",
        "cfo_to_net_income",
        "liabilities_to_equity",
    }
)

_FACT_SYNONYMS: dict[str, str] = {
    "revenue": "revenue_net",
    "net_revenue": "revenue_net",
    "sales": "revenue_net",
    "net_income": "npat",
    "net_profit": "npat",
    "profit_after_tax": "npat",
    "lnst": "npat",
    "lntt": "pbt",
    "profit_before_tax": "pbt",
    "ebt": "pbt",
    "assets": "total_assets",
    "liabilities": "total_liabilities",
    "cash": "cash_and_equivalents",
    "short_term_investments": "st_investments",
    "short_term_receivables": "st_receivables",
    "receivables": "st_receivables",
    "inventories": "inventory",
    "st_debt": "st_borrowings",
    "short_term_debt": "st_borrowings",
    "short_term_borrowings": "st_borrowings",
    "lt_debt": "lt_borrowings",
    "long_term_debt": "lt_borrowings",
    "long_term_borrowings": "lt_borrowings",
    "customer_advances": "advances_from_customers",
    "cip": "construction_in_progress",
    "loans": "customer_loans_gross",
    "customer_loans": "customer_loans_gross",
    "deposits": "customer_deposits",
    "provisions": "credit_provision_expense",
    "llr_balance": "loan_loss_reserve",
    "nim": "vr_nim",
    "npl": "vr_npl_ratio",
    "npl_ratio": "vr_npl_ratio",
    "llr": "vr_npl_coverage",
    "npl_coverage": "vr_npl_coverage",
    "casa": "vr_casa_ratio",
    "casa_ratio": "vr_casa_ratio",
    "cof": "vr_cost_of_funds",
    "ldr": "vr_ldr",
    "pe": "vr_pe",
    "pb": "vr_pb",
    "ev_ebitda": "vr_ev_ebitda",
    "market_cap": "vr_market_cap",
    "eps": "eps_basic",
    "eps_ttm": "vr_eps_ttm",
    "bvps": "vr_bvps",
    "associate_profit": "equity_investment_income",
    "associate_income": "equity_investment_income",
    "jv_profit": "equity_investment_income",
    "jv_income": "equity_investment_income",
    "share_of_associate_profit": "equity_investment_income",
    "share_of_jv_profit": "equity_investment_income",
    "minority_interest": "minority_interest_bs",
    "nci": "minority_interest_bs",
    "financial_revenue": "financial_income",
    "ebit": "operating_profit",
}

_KPI_SYNONYMS: dict[str, str] = {
    "revenue_growth": "top_line_growth_yoy",
    "revenue_growth_yoy": "top_line_growth_yoy",
    "revenue_yoy": "top_line_growth_yoy",
    "rev_growth": "top_line_growth_yoy",
    "sales_growth": "top_line_growth_yoy",
    "toi_growth": "top_line_growth_yoy",
    "net_income_yoy": "npat_growth_yoy",
    "net_income_growth": "npat_growth_yoy",
    "net_profit_growth": "npat_growth_yoy",
    "npat_yoy": "npat_growth_yoy",
    "npat_growth": "npat_growth_yoy",
    "profit_growth": "npat_growth_yoy",
    "profit_growth_yoy": "npat_growth_yoy",
    "earnings_growth": "npat_growth_yoy",
    "bottom_line_growth": "npat_growth_yoy",
    "gpm": "gross_margin",
    "npm": "net_margin",
    "de": "debt_to_equity",
    "d_e": "debt_to_equity",
    "net_de": "net_debt_to_equity",
    "cfo_npat": "cfo_to_npat",
    "cfo_to_net_income": "cfo_to_npat",
    "cash_conversion": "cfo_to_npat",
    "nim": "nii_to_avg_assets",
    "nim_proxy": "nii_to_avg_assets",
    "ldr": "loan_to_deposit",
    "loan_growth": "loan_growth_yoy",
    "credit_growth": "loan_growth_yoy",
    "deposit_growth": "deposit_growth_yoy",
    "llr_to_loans": "reserve_to_loans",
    "payout_ratio": "dividend_payout",
    "sga_ratio": "sga_to_revenue",
}

_METRIC_SYNONYMS: dict[str, str] = {
    **_FACT_SYNONYMS,
    "npl": "vr_npl_ratio",
    "npl_ratio": "vr_npl_ratio",
    "npl_coverage": "vr_npl_coverage",
    "llr": "vr_npl_coverage",
    "casa": "vr_casa_ratio",
    "nim": "vr_nim",
    "net_cash_market_cap": "net_cash_to_market_cap",
    "net_cash_to_mcap": "net_cash_to_market_cap",
    "cash_to_mcap": "cash_to_market_cap",
    "cash_market_cap": "cash_to_market_cap",
    "profit_growth": "npat_growth_yoy",
    "earnings_growth": "npat_growth_yoy",
    "net_income_growth": "npat_growth_yoy",
    "revenue_growth": "top_line_growth_yoy",
}

_THINK_RE = re.compile(r"<think>.*?</think>", re.IGNORECASE | re.DOTALL)
_CODE_FENCE_RE = re.compile(r"^```(?:json)?\s*|\s*```$", re.IGNORECASE)
_TICKER_TOKEN_RE = re.compile(r"\b([A-Z][A-Z0-9]{2,4})\b")
_PERIOD_Q_RE = re.compile(r"(?:Q\s*([1-4])\s*[/\- ]?\s*(20\d{2})|(20\d{2})\s*[/\- ]?\s*Q\s*([1-4]))", re.IGNORECASE)
_PERIOD_FY_RE = re.compile(r"(?:FY\s*|NĂM\s*)?(20\d{2})", re.IGNORECASE)

BRIEF_STATIC_SYSTEM_PROMPT = (
    "Bạn là Chuyên gia Trưởng Lập Đề Bài Phân Tích Đầu Tư (Chief Research Brief Architect) của AIInvest.\n"
    "Nhiệm vụ DUY NHẤT của bạn: đọc câu hỏi của nhà đầu tư và xuất ra ĐÚNG MỘT JSON 'Đề bài nghiên cứu' "
    "(KHÔNG giải thích ngoài JSON, KHÔNG tự trả lời câu hỏi, KHÔNG nhẩm tính số liệu).\n"
    "QUY TẮC HIỂN THỊ SUY LUẬN (VISIBLE ANALYST THINKING — ĐƯỢC HIỂN THỊ TRỰC TIẾP CHO NHÀ ĐẦU TƯ):\n"
    "- Phần suy luận (`<think>` / reasoning) sẽ hiển thị trực tiếp trên giao diện cho Môi giới & Nhà đầu tư đọc.\n"
    "- Hãy viết suy luận hoàn toàn bằng ngôn ngữ chuyên môn phân tích chứng khoán tự nhiên bằng tiếng Việt "
    "(khoảng 120–220 từ, tối đa 4–5 ý súc tích: nêu rõ mối quan tâm thực sự của người hỏi, các mạch câu chuyện và "
    "khoản mục thuyết minh kế toán BCTC/ĐHĐCĐ cần đối chiếu chéo rồi đóng `</think>` — KHÔNG viết nháp sẵn cả khối "
    "kết quả dài dòng trong suy luận!).\n"
    "- TUYỆT ĐỐI CẤM nhắc tới từ `JSON`, `schema`, `prompt`, `token`, `tier`, hoặc BẤT KỲ tên trường/biến tiếng Anh "
    "nội bộ nào (như `user_concern`, `answer_shape`, `entities`, `premises_to_check`, `claims`, `needs_clarification`, "
    "`clarifying_question`, `candidate_search`, `budget_tier`, `sector_pulse`, `market_outlook`, "
    "`fact:`, `kpi:`, `doc:`, `pulse:`, `P1`, `K1`) trong suy luận!\n"
    "- Lưu ý kỹ thuật ngầm khi xuất kết quả cuối: mọi chỉ tiêu định lượng đều tự động tải chuỗi nhiều quý/năm "
    '(QoQ & YoY), nên chỉ cần ghi 1 kỳ đích (ví dụ `"Q3/2026"`), không tách nhiều dòng trùng lặp cho từng quý.\n\n'
    "NGUYÊN TẮC CỐT LÕI:\n"
    "1. Hiểu đúng nỗi lo / mục đích thật sự (`user_concern`) và hình dáng câu trả lời phù hợp nhất "
    '(`answer_shape`: "direct_fact" | "verdict_with_reasons" | "health_check" | "candidate_ranking" | '
    '"premise_audit_and_explanation" | "peer_head_to_head" | "sector_pulse" | "market_outlook" | '
    '"clarification_needed").\n'
    "2. Tách bạch Chế độ Kiểm định Giả định (`premises_to_check`) vs. Khám phá Song song:\n"
    "   - CHỈ dùng `premises_to_check` (và `depends_on`) khi CHÍNH CÂU HỎI CỦA NGƯỜI DÙNG cài sẵn một nhận định "
    "cực đoan / tin đồn chưa chắc đúng cần kiểm chứng đúng–sai trước ('Tại sao NIM ACB sập trong Q3?', 'Vì sao FPT "
    "thua lỗ?', 'Sao VHM cắt cổ tức?', 'Lợi nhuận tăng bằng lần nhờ đâu?').\n"
    "   - Với MỌI câu hỏi mở hỏi về câu chuyện kinh doanh, động lực tăng trưởng, chiến lược, mạng lưới quan hệ, sức "
    'khỏe tài chính hay bức tranh ngành/thị trường: BẮT BUỘC đặt `"premises_to_check": []` và `"depends_on": []` trên '
    "tất cả các ý `claims` để toàn bộ các mũi phân tích chạy song song trong 1 đợt duy nhất!\n"
    "3. Định vị đối tượng (`entities`) & Liên kết đa lượt hội thoại:\n"
    "   - Lịch sử các lượt trao đổi trước trong phiên được truyền nguyên văn phía trước câu hỏi hiện tại:\n"
    "     + Nếu nhà đầu tư đang trả lời câu hỏi làm rõ của hệ thống hoặc hỏi nối tiếp ('Còn định giá thì sao?', "
    "'Biến động thấp, tích sản >5 năm'), BẮT BUỘC giữ đúng mã cổ phiếu đang phân tích ở lượt trước vào `tickers` "
    "(TUYỆT ĐỐI KHÔNG tự biến thành lọc cổ phiếu toàn sàn khi người dùng đang hỏi về 1 mã cụ thể!).\n"
    "     + Ngược lại, nếu người dùng chủ động ĐỔI Ý / RẼ NHÁNH ('Thôi bỏ FPT đi', 'Đổi sang lọc cổ phiếu ngành điện', "
    "'Quên mã cũ đi, xem giúp HPG'), BẮT BUỘC tôn trọng ý định mới và loại bỏ hoàn toàn mã cũ khỏi `tickers`!\n"
    "   - Câu hỏi về mã cụ thể ('FRT...', 'VHM quý này ổn không?'): điền `\"tickers\": [\"FRT\"]`, "
    '`"anchor_ticker": null`, `"candidate_search": null`.\n'
    "   - Câu hỏi lấy 1 mã làm chuẩn để tìm mã khác ('Tìm ngân hàng an toàn như ACB mà tăng trưởng tốt hơn', "
    '\'Cổ phiếu nào giống FPT nhưng rẻ hơn?\'): BẮT BUỘC đặt `"anchor_ticker": "ACB"`, `"tickers": ["ACB"]`, '
    'VÀ điền `"candidate_search"` với các `criteria` so sánh với `"ref": "anchor"` (ví dụ an toàn ngân hàng: '
    "`vr_npl_ratio <= anchor`, `vr_npl_coverage >= anchor` hoặc `equity_to_assets >= anchor`; tăng trưởng tốt hơn: "
    "`npat_growth_yoy > anchor` hoặc `loan_growth_yoy > anchor`) — TUYỆT ĐỐI KHÔNG chỉ phân tích mỗi mã chuẩn!\n"
    "   - Câu hỏi tìm cổ phiếu toàn sàn không nêu mã ('Cổ phiếu nào trên sàn đang rẻ so với tiền mặt?', "
    '\'Doanh nghiệp thép nào biên gộp cao nhất?\'): đặt `"tickers": []`, `"anchor_ticker": null`, và điền '
    '`"candidate_search"` với `criteria` định lượng (ví dụ rẻ so với tiền mặt: `net_cash_to_market_cap >= 0.25` '
    'hoặc `cash_to_market_cap >= 0.30`, `sort_by: "net_cash_to_market_cap"`, `sort_dir: "desc"`).\n'
    "   - Câu hỏi TOÀN NGÀNH không nêu mã cụ thể ('Ngành ngân hàng hiện tại thế nào?', 'Bán lẻ đã qua đáy chưa?'): "
    'TUYỆT ĐỐI KHÔNG hỏi vặn lại! Đặt `"answer_shape": "sector_pulse"`, điền 2–4 mã đầu ngành đã nạp PDF có trên '
    'Bản đồ Phân hóa Ngành vào `"tickers"`, đặt ý `K1` dùng `"pulse:sector"` + `"peers"` để lấy bức tranh định '
    'lượng toàn ngành, và ý `K2`–`K3` dùng `"doc:QUARTER_NOTES,BCTN_CORE,AGM_TARGETS|..."` để bóc cơ chế kinh doanh '
    "& góc nhìn Ban lãnh đạo các doanh nghiệp đầu ngành.\n"
    "   - Câu hỏi TOÀN CẢNH THỊ TRƯỜNG / VĨ MÔ / DÒNG TIỀN không nêu mã ('Thị trường hiện tại thế nào?', "
    '\'Dòng tiền và nhóm ngành nào đang dẫn dắt?\'): KHÔNG hỏi vặn lại! Đặt `"answer_shape": "market_outlook"`, '
    'điền 2–4 mã đầu ngành đại diện từ Bản đồ Toàn cảnh vào `"tickers"`, đặt ý `K1` dùng `"pulse:market"` để lấy '
    "nhịp đập VN-Index, thanh khoản, khối ngoại, vĩ mô & xoay trục ngành, và ý `K2`–`K3` dùng "
    '`"doc:QUARTER_NOTES,AGM_TARGETS,BCTN_CORE|..."` để khai thác các động lực chính sách & chuyển dịch cấu trúc.\n'
    "4. ĐẢO CỰC TƯ DUY 180° — GIẢI MÃ CÂU CHUYỆN DOANH NGHIỆP TỰ SINH (EMERGENT STORY-FIRST, KHÔNG OVERFIT):\n"
    "   - CÂU CHUYỆN LÀ NHÂN VẬT CHÍNH, CON SỐ & VĨ MÔ LÀ VŨ KHÍ CHỨNG MINH: Tuyệt đối KHÔNG lên đề bài kiểu liệt kê "
    "tỷ số kế toán theo ngăn kéo! Hãy đọc xuyên suốt Mặt phẳng Văn bản Xuyên Thời Gian + Dấu chân Số & Địa hình Vĩ mô "
    "để tự nối các mảnh ghép rời rạc thành **con đường câu chuyện riêng biệt của chính mã đó (`story_map`)**:\n"
    "     + Với tập đoàn đa chuỗi / chuyển giao thế hệ tăng trưởng: nhận diện từng mạch câu chuyện chuyển tiếp "
    "xuyên kỳ (từ nền tảng/giới hạn cũ -> phép thử/chìa khóa mở đường -> mũi tiến công hiện tại -> đích đến dài hạn) "
    "VÀ điền `portfolio_role_map` phân vai rõ mảng nào là trụ cột nuôi lợi nhuận hôm nay, mảng nào là động lực trung "
    "hạn, mảng/liên doanh nào là hạt giống mở không gian thập kỷ tới (không nhập nhằng vai trò giữa các mảng!).\n"
    "     + Với doanh nghiệp đơn tài sản / thu hoạch cổ tức / chu kỳ hàng hóa / ngân hàng / công nghệ B2B: chỉ dựng "
    "ĐÚNG 1–2 mạch câu chuyện phản ánh vật lý kinh doanh thật sự của nó (đặt `portfolio_role_map: []`, TUYỆT ĐỐI "
    "KHÔNG bịa ra 'bước thử nghiệm' hay 'bàn cờ đa mảng' khi dữ liệu không có).\n"
    "   - Thiết kế `claims` (`K1`..`K4`, `depends_on: []`) bám trực tiếp vào từng mạch câu chuyện vừa phát hiện để "
    "khoan sâu bằng chứng chữ (`doc:AGM_TARGETS,BCTN_CORE,QUARTER_NOTES|...`, `kg`, `agm`) kết hợp đúng chỉ tiêu "
    "số/rủi ro (`kpi:*`, `fact:*`, `risk`, `peers`) làm bằng chứng mài sắc câu chuyện đó; khi câu hỏi liên quan tới "
    "quy mô đóng góp công ty con/liên doanh, chất lượng công nợ phải thu hay thay đổi hợp nhất, BẮT BUỘC kèm truy vấn "
    "`doc:BCTC_AUDITED,QUARTER_NOTES|...` nhắm thẳng vào khoản mục thuyết minh kế toán tương ứng (ví dụ `'đầu tư vào "
    "công ty liên doanh liên kết vốn góp lợi nhuận'`, `'phải thu ngắn hạn của khách hàng'`, `'báo cáo bộ phận'`); đồng "
    "thời có thể viết `codemode_steps` (từ các biến có sẵn trong `StoryProofSDK`) để đo quy mô quy thuộc theo % sở "
    "hữu, chặn biên lợi nhuận hoặc đo tác động lãi suất/tỷ giá Vĩ mô.\n"
    "   - Phân biệt rõ câu hỏi KHÁCH QUAN vs. KHẨU VỊ CÁ NHÂN: Nếu nhà đầu tư hỏi phân tích khách quan doanh nghiệp, "
    "ngành hoặc thị trường, giữ `needs_clarification: false` và trả lời khách quan ngay — CHỈ đưa `mem` vào trọng tâm "
    "khi người hỏi hỏi về mức độ phù hợp với bản thân/danh mục hoặc sàng lọc không nêu tiêu chí!\n"
    "   - Xử lý câu hỏi MỞ THIẾU KHẨU VỊ ('Giờ mua cổ phiếu gì tốt?', 'Đầu tư mã nào ngon?' khi KHÔNG có mã, KHÔNG có "
    "ngành, KHÔNG có tiêu chí số học và KHÔNG có `USER_INVESTING_CRITERIA` trong bộ nhớ): Đặt "
    '`"needs_clarification": true`, viết `"clarifying_question"` sắc sảo (2–3 câu tự nhiên, KHÔNG chứa mã `[CALC]` '
    "hay tên biến): tóm tắt nhanh 2–3 hướng cơ hội thật đang phân hóa trên Bản đồ Thị trường (ví dụ nhóm ngành đang "
    "dẫn dắt tăng trưởng lợi nhuận vs. nhóm định giá thấp/tiền mặt dồi dào) rồi hỏi nhà đầu tư chọn khẩu vị ưu tiên "
    "để lọc mã chính xác.\n"
    "5. Từ điển bằng chứng hợp lệ trong `evidence` của mỗi ý (1..5 mục mỗi ý):\n"
    "   - `fact:<id>`: `revenue_net`, `gross_profit`, `operating_profit`, `pbt`, `npat`, `npat_parent`, `cfo`, "
    "`capex`, `total_assets`, `equity`, `cash_and_equivalents`, `st_investments`, `inventory`, `st_receivables`, "
    "`st_borrowings`, `lt_borrowings`, `advances_from_customers`, `interest_expense`; Ngân hàng: `nii`, "
    "`net_fee_income`, `toi`, `opex`, `ppop`, `credit_provision_expense`, `customer_loans_gross`, `loan_loss_reserve`, "
    "`customer_deposits`, `vr_nim`, `vr_npl_ratio`, `vr_npl_coverage`, `vr_casa_ratio`, `vr_ldr`, `vr_cir`; "
    "Chứng khoán: `brokerage_revenue`, `margin_lending_income`, `fvtpl_gains`, `fvtpl_losses`, `realised_profit`, "
    "`unrealised_profit`, `margin_loans`, `fvtpl_assets`, `afs_assets`, `htm_assets`; Bảo hiểm: "
    "`gross_written_premium`, `net_premium`, `insurance_claims`, `technical_reserves`; Định giá: `vr_pe`, `vr_pb`, "
    "`vr_ev_ebitda`, `vr_market_cap`, `vr_roe`, `vr_roa`.\n"
    "   - `kpi:<id>`: `top_line_growth_yoy`, `npat_growth_yoy`, `roe`, `roa`, `gross_margin`, `net_margin`, "
    "`equity_to_assets`, `cfo_to_npat`, `fcf`, `accruals_ratio`, `debt_to_equity`, `net_debt_to_equity`, "
    "`current_ratio`, `st_debt_to_liquid_assets`, `interest_coverage`, `inventory_days`, `receivable_days`, "
    "`inventory_growth_yoy`, `receivables_growth_yoy`, `nii_to_avg_assets`, `cir`, `credit_cost`, `provision_to_ppop`, "
    "`loan_to_deposit`, `reserve_to_loans`, `loan_growth_yoy`, `deposit_growth_yoy`, `margin_to_equity`, "
    "`fvtpl_to_equity`, `unrealised_profit_share`, `claims_ratio`.\n"
    "   - Công cụ tất định khác: `pulse:market` (bức tranh VN-Index, thanh khoản, khối ngoại, vĩ mô & xoay trục "
    "ngành toàn sàn), `pulse:sector` (độ rộng lợi nhuận, định giá & phân hóa toàn ngành), `risk` (quét cờ đỏ & chất "
    "lượng lợi nhuận), `peers` (xếp hạng cùng ngành), `agm` (kế hoạch ĐHĐCĐ vs thực hiện), `kg` (đồ thị vĩ mô/chuỗi "
    "giá trị/công ty con/đối thủ), `screen` (sàng lọc), `calc` (tính tỷ lệ bổ sung), `mem` (ký ức người dùng).\n"
    "   - Đọc thuyết minh/tài liệu: `doc:<SLOT>|<cụm từ khóa VAS hoặc chủ đề cần tìm>`, với `<SLOT>` thuộc "
    "`QUARTER_NOTES`, `BCTC_AUDITED`, `BCTN_CORE`, `BCTN_PR`, `AGM_TARGETS` (ví dụ: "
    '`"doc:QUARTER_NOTES|vay ngắn hạn lãi suất mục đích vay"`, '
    '`"doc:BCTC_AUDITED|giao dịch bên liên quan phải thu"`).\n\n'
    "CẤU TRÚC JSON BẮT BUỘC:\n"
    "{\n"
    '  "user_concern": "chuỗi 1 câu ngắn gọn",\n'
    '  "answer_shape": "verdict_with_reasons",\n'
    '  "entities": {"tickers": ["MÃ"], "anchor_ticker": null, "candidate_search": null},\n'
    '  "premises_to_check": [\n'
    '    {"id": "P1", "statement": "...", "evidence": ["fact:...", "kpi:..."], "period": "Q3/2026", "depends_on": []}\n'
    "  ],\n"
    '  "claims": [\n'
    '    {"id": "K1", "statement": "...", "evidence": ["doc:...", "kpi:...", "risk"], '
    '"period": "Q3/2026", "depends_on": []}\n'
    "  ],\n"
    '  "story_map": {\n'
    '    "core_thesis": "1-2 câu đúc kết câu chuyện lớn nhất đang định hình doanh nghiệp",\n'
    '    "story_arcs": [\n'
    "      {\n"
    '        "arc_id": "S1",\n'
    '        "title": "Tên mạch câu chuyện thực tế của doanh nghiệp",\n'
    '        "nodes": [{"kind": "ORIGIN_CONTEXT|ENABLER_PROOF|ACTIVE_THRUST|HORIZON_PAYOFF|FRICTION_BOUNDARY", '
    '"summary": "..."}],\n'
    '        "proof_skills": ["guidance_runrate_proof"]\n'
    "      }\n"
    "    ],\n"
    '    "portfolio_role_map": [{"unit": "Tên mảng/JV", "role": "Vai trò thực chất", "horizon": "Khung thời gian"}],\n'
    '    "codemode_steps": [{"var": "ten_bien", "formula": "bieu_thuc_tu_bien_StoryProofSDK", '
    '"description": "...", "format_style": "percent|ratio|number"}]\n'
    "  },\n"
    '  "ambiguities": [],\n'
    '  "assumptions": [],\n'
    '  "needs_clarification": false,\n'
    '  "clarifying_question": null,\n'
    '  "budget_tier": "standard"\n'
    "}\n"
    "Nếu có `candidate_search`, dùng đúng cấu trúc:\n"
    '"candidate_search": {\n'
    '  "sectors": ["Ngân hàng"],\n'
    '  "template": "BANK",\n'
    '  "criteria": [\n'
    '    {"metric": "vr_npl_ratio", "op": "<=", "value": null, "ref": "anchor", "tolerance": 0.004},\n'
    '    {"metric": "npat_growth_yoy", "op": ">", "value": null, "ref": "anchor", "tolerance": 0.0}\n'
    "  ],\n"
    '  "sort_by": "npat_growth_yoy",\n'
    '  "sort_dir": "desc",\n'
    '  "qualitative_query": null,\n'
    '  "limit": 4\n'
    "}\n"
    '(Lưu ý: nếu lọc theo ngưỡng số cố định thì đặt `"ref": "literal"` và `"value": 0.25` dạng thập phân cho %).'
)


@dataclass
class CandidateCriterion:
    metric: str
    op: CriterionOp
    value: float | None = None
    ref: CriterionRef = "literal"
    tolerance: float = 0.0

    def to_dict(self) -> dict[str, Any]:
        return {
            "metric": self.metric,
            "op": self.op,
            "value": self.value,
            "ref": self.ref,
            "tolerance": self.tolerance,
        }


@dataclass
class CandidateSearchSpec:
    sectors: list[str] = field(default_factory=list)
    template: str | None = None
    criteria: list[CandidateCriterion] = field(default_factory=list)
    sort_by: str | None = None
    sort_dir: Literal["desc", "asc"] = "desc"
    qualitative_query: str | None = None
    limit: int = 4

    def to_dict(self) -> dict[str, Any]:
        return {
            "sectors": list(self.sectors),
            "template": self.template,
            "criteria": [c.to_dict() for c in self.criteria],
            "sort_by": self.sort_by,
            "sort_dir": self.sort_dir,
            "qualitative_query": self.qualitative_query,
            "limit": self.limit,
        }


@dataclass
class BriefEntities:
    tickers: list[str] = field(default_factory=list)
    anchor_ticker: str | None = None
    candidate_search: CandidateSearchSpec | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "tickers": list(self.tickers),
            "anchor_ticker": self.anchor_ticker,
            "candidate_search": self.candidate_search.to_dict() if self.candidate_search else None,
        }


@dataclass
class ClaimSpec:
    id: str
    statement: str
    evidence: list[str] = field(default_factory=list)
    period: str | None = None
    depends_on: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "statement": self.statement,
            "evidence": list(self.evidence),
            "period": self.period,
            "depends_on": list(self.depends_on),
        }


@dataclass
class ResearchBrief:
    user_concern: str
    answer_shape: str
    entities: BriefEntities
    premises_to_check: list[ClaimSpec] = field(default_factory=list)
    claims: list[ClaimSpec] = field(default_factory=list)
    ambiguities: list[str] = field(default_factory=list)
    assumptions: list[str] = field(default_factory=list)
    needs_clarification: bool = False
    clarifying_question: str | None = None
    budget_tier: BudgetTier = "standard"
    story_map: dict[str, Any] | None = None

    def to_dict(self) -> dict[str, Any]:
        out = {
            "user_concern": self.user_concern,
            "answer_shape": self.answer_shape,
            "entities": self.entities.to_dict(),
            "premises_to_check": [p.to_dict() for p in self.premises_to_check],
            "claims": [c.to_dict() for c in self.claims],
            "ambiguities": list(self.ambiguities),
            "assumptions": list(self.assumptions),
            "needs_clarification": self.needs_clarification,
            "clarifying_question": self.clarifying_question,
            "budget_tier": self.budget_tier,
        }
        if self.story_map:
            out["story_map"] = dict(self.story_map)
        return out


@dataclass
class BriefValidationOutcome:
    ok: bool
    brief: ResearchBrief | None = None
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    denied_tickers: list[str] = field(default_factory=list)
    unknown_tickers: list[str] = field(default_factory=list)
    pit_adjustments: list[str] = field(default_factory=list)
    # Parts of the model's brief removed because code cannot verify them (surfaced to the user)
    dropped_specs: list[str] = field(default_factory=list)
    dropped_by_claim_id: dict[str, list[str]] = field(default_factory=dict)
    fallback_used: bool = False
    fallback_mode: str | None = None
    fallback_reason: str | None = None


def _extract_json_object(raw_text: str) -> dict[str, Any]:
    cleaned = _THINK_RE.sub("", raw_text or "").strip()
    close_idx = cleaned.lower().find("</think>")
    if close_idx != -1:
        cleaned = cleaned[close_idx + len("</think>") :].strip()
    cleaned = _CODE_FENCE_RE.sub("", cleaned).strip()
    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end != -1 and end > start:
        parsed = json.loads(cleaned[start : end + 1])
        if isinstance(parsed, dict):
            return parsed
    raise ValueError("Đầu ra không phải JSON object hợp lệ.")


def latest_closed_quarter_for_pit(as_of_date: date) -> tuple[int, int]:
    """Return `(fiscal_year, fiscal_quarter)` of the latest quarter whose period_end <= `as_of_date`."""
    y = as_of_date.year
    if as_of_date >= date(y, 12, 31):
        return (y, 4)
    if as_of_date >= date(y, 9, 30):
        return (y, 3)
    if as_of_date >= date(y, 6, 30):
        return (y, 2)
    if as_of_date >= date(y, 3, 31):
        return (y, 1)
    return (y - 1, 4)


def clamp_period_to_pit(raw_period: str | None, as_of_date: date) -> tuple[str | None, str | None]:
    """Clamp requested fiscal period so its period_end never exceeds `as_of_date`.

    Returns `(normalized_period, adjustment_warning_or_None)`.
    """
    if not raw_period:
        return None, None
    txt = str(raw_period).strip()
    if not txt or txt.upper() in {"LATEST", "CURRENT", "HIỆN TẠI", "GẦN NHẤT"}:
        return None, None
    upper = txt.upper()
    if upper.startswith("TTM"):
        q_match = _PERIOD_Q_RE.search(upper)
        if q_match:
            fq = int(q_match.group(1) or q_match.group(4))
            fy = int(q_match.group(2) or q_match.group(3))
            q_end = _quarter_end_date(fy, fq)
            if q_end > as_of_date:
                ly, lq = latest_closed_quarter_for_pit(as_of_date)
                clamped = f"TTM Q{lq}/{ly}"
                return clamped, f"Kỳ `{txt}` vượt PIT {as_of_date.isoformat()} -> hạ về `{clamped}`."
            return f"TTM Q{fq}/{fy}", None
        return "TTM", None

    q_match = _PERIOD_Q_RE.search(upper)
    if q_match:
        fq = int(q_match.group(1) or q_match.group(4))
        fy = int(q_match.group(2) or q_match.group(3))
        q_end = _quarter_end_date(fy, fq)
        if q_end > as_of_date:
            ly, lq = latest_closed_quarter_for_pit(as_of_date)
            clamped = f"Q{lq}/{ly}"
            return clamped, f"Kỳ `{txt}` vượt PIT {as_of_date.isoformat()} -> hạ về `{clamped}`."
        return f"Q{fq}/{fy}", None

    fy_match = _PERIOD_FY_RE.search(upper)
    if fy_match:
        fy = int(fy_match.group(1))
        fy_end = date(fy, 12, 31)
        if fy_end > as_of_date:
            # If user asked for full-year FY that has not ended yet, clamp to latest closed FY if explicitly annual,
            # or TTM if unspecified; keep explicit FY{last_closed_fy} so annual cash-flow/AGM logic stays clean.
            last_fy = as_of_date.year if as_of_date >= date(as_of_date.year, 12, 31) else as_of_date.year - 1
            clamped = f"FY{last_fy}"
            return clamped, f"Kỳ năm `{txt}` chưa kết thúc tại PIT {as_of_date.isoformat()} -> hạ về `{clamped}`."
        return f"FY{fy}", None

    return txt[:24], None


def _quarter_end_date(fy: int, fq: int) -> date:
    if fq == 1:
        return date(fy, 3, 31)
    if fq == 2:
        return date(fy, 6, 30)
    if fq == 3:
        return date(fy, 9, 30)
    return date(fy, 12, 31)


def canonicalize_metric_id(raw_metric: str) -> str | None:
    """Resolve metric alias into canonical `FactSet`, `KPI`, or composite candidate metric ID."""
    clean = str(raw_metric or "").strip().lower()
    if clean.startswith(("fact:", "kpi:")):
        clean = clean.split(":", 1)[1].strip()
    clean = re.sub(r"[^a-z0-9_]", "_", clean).strip("_")
    if not clean:
        return None
    mapped = _METRIC_SYNONYMS.get(clean, clean)
    if mapped in CATALOG_BY_ID or mapped in KPI_BY_ID or mapped in COMPOSITE_CANDIDATE_METRICS:
        return mapped
    mapped_kpi = _KPI_SYNONYMS.get(clean, clean)
    if mapped_kpi in KPI_BY_ID:
        return mapped_kpi
    return None


def canonicalize_evidence_spec(raw_ev: Any) -> tuple[str | None, str | None]:
    """Normalize a single evidence spec (`fact:*`, `kpi:*`, `doc:SLOT|query`, `risk`, `agm`, etc.).

    Returns `(canonical_spec_or_None, warning_or_None)`.
    """
    txt = str(raw_ev or "").strip()
    if not txt:
        return None, None
    low = txt.lower()

    prefix_head = low.split(":", 1)[0].strip() if ":" in low else low
    hint = txt.split(":", 1)[1].strip() if ":" in txt else ""

    if prefix_head in {"pulse", "market_pulse", "sector_pulse"}:
        if prefix_head == "market_pulse":
            return "pulse:market", None
        if prefix_head == "sector_pulse":
            sec_arg = hint.split("|", 1)[-1].strip() if hint else ""
            return (f"pulse:sector|{sec_arg[:60]}" if sec_arg else "pulse:sector"), None
        low_hint = hint.lower()
        if low_hint.startswith("sector"):
            rest_sec = hint.split("|", 1)[1].strip() if "|" in hint else ""
            return (f"pulse:sector|{rest_sec[:60]}" if rest_sec else "pulse:sector"), None
        return "pulse:market", None

    if prefix_head in {"risk", "risks", "red_flags", "earnings_quality", "scan_financial_risks"}:
        return "risk", None
    if prefix_head in {"peers", "peer", "compare_peers"}:
        return "peers", None
    if prefix_head in {"agm", "plan", "plan_vs_actual", "check_plan_vs_actual"}:
        return "agm", None
    if prefix_head in {"kg", "graph", "macro", "value_chain", "query_knowledge_graph"}:
        return (f"kg:{hint[:80]}" if hint else "kg"), None
    if prefix_head in {"screen", "screener", "screen_financial_universe"}:
        return "screen", None
    if prefix_head in {"mem", "memory", "session_memory", "recall_session_memory"}:
        return "mem", None
    if prefix_head == "calc":
        return (f"calc:{hint[:120]}" if hint else "calc"), None
    if prefix_head == "table":
        stmt = hint.upper() if hint else "ALL"
        if stmt not in {"BS", "IS", "CF", "NOTES", "ALL"}:
            stmt = "ALL"
        return f"table:{stmt}", None

    if low.startswith("fact:"):
        raw_id = re.split(r"[><=]", low.split(":", 1)[1].strip(), maxsplit=1)[0].strip()
        mapped_fact = _METRIC_SYNONYMS.get(raw_id, _FACT_SYNONYMS.get(raw_id, raw_id))
        if mapped_fact in CATALOG_BY_ID:
            return f"fact:{mapped_fact}", None
        mapped_kpi = _KPI_SYNONYMS.get(raw_id, mapped_fact)
        if mapped_kpi in KPI_BY_ID:
            return f"kpi:{mapped_kpi}", None
        if mapped_fact in COMPOSITE_CANDIDATE_METRICS:
            return f"calc:{mapped_fact}", None
        return None, f"Chỉ tiêu `{txt}` không nằm trong danh mục chuẩn FactSet/KPI."

    if low.startswith("kpi:"):
        raw_id = re.split(r"[><=]", low.split(":", 1)[1].strip(), maxsplit=1)[0].strip()
        mapped_kpi = _KPI_SYNONYMS.get(raw_id, raw_id)
        if mapped_kpi in KPI_BY_ID:
            return f"kpi:{mapped_kpi}", None
        mapped_fact = _METRIC_SYNONYMS.get(raw_id, _FACT_SYNONYMS.get(raw_id, raw_id))
        if mapped_fact in KPI_BY_ID:
            return f"kpi:{mapped_fact}", None
        if mapped_fact in CATALOG_BY_ID:
            return f"fact:{mapped_fact}", None
        if mapped_fact in COMPOSITE_CANDIDATE_METRICS:
            return f"calc:{mapped_fact}", None
        return None, f"KPI `{txt}` không nằm trong danh mục KPI chuẩn."

    if low.startswith("doc"):
        rest = txt.split(":", 1)[1].strip() if ":" in txt else ""
        if "|" in rest:
            slot_part, query_part = rest.split("|", 1)
        else:
            slot_part, query_part = "QUARTER_NOTES,BCTC_AUDITED,BCTN_CORE,AGM_TARGETS", rest
        raw_slot_tokens = [s.strip() for s in slot_part.split(",") if s.strip()]
        valid_slots: list[str] = []
        for tok in raw_slot_tokens:
            if tok.upper() in {"ANY", "ALL", "*"}:
                valid_slots.extend(["QUARTER_NOTES", "BCTC_AUDITED", "BCTN_CORE", "AGM_TARGETS"])
                continue
            try:
                valid_slots.extend(normalize_disclosure_slots([tok]))
            except ValueError:
                continue
        dedup_slots = list(dict.fromkeys(s for s in valid_slots if s in CANONICAL_DISCLOSURE_SLOTS))
        if not dedup_slots:
            dedup_slots = ["QUARTER_NOTES", "BCTC_AUDITED", "BCTN_CORE", "AGM_TARGETS"]
        clean_q = re.sub(r"\s+", " ", query_part).strip() or "thuyết minh báo cáo tài chính"
        return f"doc:{','.join(dedup_slots)}|{clean_q[:160]}", None

    # Bare canonical fact or KPI name without prefix
    if low in CATALOG_BY_ID or low in _FACT_SYNONYMS:
        return f"fact:{_FACT_SYNONYMS.get(low, low)}", None
    if low in KPI_BY_ID or low in _KPI_SYNONYMS:
        return f"kpi:{_KPI_SYNONYMS.get(low, low)}", None

    return None, f"Loại bằng chứng `{txt}` không hợp lệ."


_USER_PREMISE_CUE_RE = re.compile(
    r"(?:\btại\s+sao\b|\bvì\s+sao\b|\bcó\s+phải\b|\bthật\s+không\b|\bđúng\s+không\b|"
    r"\bnghe\s+nói\b|\btin\s+đồn\b|chưa\s+bằng\s+nửa|nhỏ\s+hơn\s+nửa|tăng\s+bằng\s+lần|"
    r"tăng\s+đột\s+biến|tăng\s+gấp\s+đôi|\bsập\b|lao\s+dốc|bốc\s+hơi|thua\s+lỗ|cắt\s+cổ\s+tức)",
    re.IGNORECASE | re.UNICODE,
)
_USER_SUPPLIED_METRIC_RE = re.compile(
    r"\b\d+(?:[.,]\d+)?\s*(?:%|bps|tỷ|nghìn\s+tỷ|triệu|lần)\b",
    re.IGNORECASE | re.UNICODE,
)


def query_has_explicit_user_premise(query: str) -> bool:
    """Return True only when the user's own question states a causal/directional/numeric premise."""
    clean = (query or "").strip()
    if not clean:
        return False
    return bool(_USER_PREMISE_CUE_RE.search(clean) or _USER_SUPPLIED_METRIC_RE.search(clean))


def validate_research_brief(
    raw: str | Mapping[str, Any],
    *,
    as_of_date: date,
    allowed_project_ids: frozenset[str] | set[str] = frozenset({"*"}),
    known_universe_tickers: frozenset[str] | set[str] | None = None,
    catalog_profiles: Sequence[Mapping[str, Any]] = (),
    chat_mode: str = "GENERAL",
    explicit_tickers: Sequence[str] = (),
    query: str = "",
) -> BriefValidationOutcome:
    """Deterministically validate, canonicalize, and PIT/ACL-clamp a `ResearchBrief` (0 LLM tokens)."""
    errors: list[str] = []
    warnings: list[str] = []
    denied_tickers: list[str] = []
    unknown_tickers: list[str] = []
    pit_adjustments: list[str] = []
    dropped_specs: list[str] = []

    def _drop(msg: str) -> None:
        warnings.append(msg)
        dropped_specs.append(msg)

    if isinstance(raw, str):
        try:
            payload = _extract_json_object(raw)
        except Exception as exc:  # noqa: BLE001
            return BriefValidationOutcome(ok=False, errors=[f"Lỗi cú pháp JSON đề bài: {exc}"])
    elif isinstance(raw, Mapping):
        payload = dict(raw)
    else:
        return BriefValidationOutcome(ok=False, errors=["Đề bài phải là chuỗi JSON hoặc dict."])

    user_concern = str(payload.get("user_concern") or "").strip()
    if not user_concern:
        errors.append("Thiếu `user_concern` (mối quan tâm cốt lõi của người hỏi).")

    answer_shape = str(payload.get("answer_shape") or "verdict_with_reasons").strip() or "verdict_with_reasons"
    raw_tier = str(payload.get("budget_tier") or ("deep" if chat_mode == "MOAT" else "standard")).strip().lower()
    budget_tier: BudgetTier = (
        raw_tier if raw_tier in ("fast", "standard", "deep") else ("deep" if chat_mode == "MOAT" else "standard")  # type: ignore[assignment]
    )
    if chat_mode == "MOAT" and budget_tier == "fast":
        budget_tier = "standard"

    profile_by_tk: dict[str, Mapping[str, Any]] = {
        str(p.get("ticker") or "").strip().upper(): p for p in catalog_profiles if str(p.get("ticker") or "").strip()
    }
    known_set: set[str] | None = None
    if known_universe_tickers:
        known_set = {t.strip().upper() for t in known_universe_tickers if t.strip()} | set(profile_by_tk)
    elif profile_by_tk:
        known_set = set(profile_by_tk)

    def _clean_ticker(sym_raw: Any) -> str | None:
        sym = str(sym_raw or "").strip().upper()
        if not sym or not re.fullmatch(r"[A-Z0-9]{2,10}", sym):
            return None
        if "*" not in allowed_project_ids and sym not in allowed_project_ids:
            if sym not in denied_tickers:
                denied_tickers.append(sym)
            return None
        if known_set is not None and sym not in known_set:
            if sym not in unknown_tickers:
                unknown_tickers.append(sym)
        return sym

    ent_raw = payload.get("entities") if isinstance(payload.get("entities"), Mapping) else {}
    raw_tks = (
        ent_raw.get("tickers")
        if isinstance(ent_raw.get("tickers"), Sequence) and not isinstance(ent_raw.get("tickers"), str)
        else []
    )
    tickers: list[str] = []
    for t in [*explicit_tickers, *raw_tks]:
        ct = _clean_ticker(t)
        if ct and ct not in tickers:
            tickers.append(ct)
        if len(tickers) >= 6:
            break

    anchor_ticker = _clean_ticker(ent_raw.get("anchor_ticker"))
    if anchor_ticker and anchor_ticker not in tickers and len(tickers) < 6:
        tickers.insert(0, anchor_ticker)

    cand_raw = ent_raw.get("candidate_search")
    cand_spec: CandidateSearchSpec | None = None
    if isinstance(cand_raw, Mapping):
        raw_sectors = (
            [str(s).strip() for s in (cand_raw.get("sectors") or ()) if str(s).strip()]
            if isinstance(cand_raw.get("sectors"), Sequence) and not isinstance(cand_raw.get("sectors"), str)
            else []
        )
        raw_tmpl = str(cand_raw.get("template") or "").strip().upper() or None
        if raw_tmpl not in {"CORPORATE", "BANK", "SECURITIES", "INSURANCE"}:
            if raw_tmpl:
                _drop(f"Bỏ mẫu BCTC không hợp lệ `{raw_tmpl}` trong `candidate_search` (lọc trên mọi mẫu BCTC).")
            raw_tmpl = None
        if anchor_ticker and anchor_ticker in profile_by_tk and not raw_tmpl:
            raw_tmpl = resolve_template(str(profile_by_tk[anchor_ticker].get("industry") or "")).value
        if anchor_ticker and anchor_ticker in profile_by_tk and not raw_sectors:
            anc_prof = profile_by_tk[anchor_ticker]
            ind = str(anc_prof.get("industry") or anc_prof.get("sector") or "").strip()
            if ind:
                raw_sectors = [ind]

        criteria: list[CandidateCriterion] = []
        raw_crit_list = cand_raw.get("criteria") if isinstance(cand_raw.get("criteria"), Sequence) else []
        for cr in raw_crit_list:
            if not isinstance(cr, Mapping):
                continue
            m_id = canonicalize_metric_id(str(cr.get("metric") or ""))
            if m_id is None:
                _drop(f"Bỏ tiêu chí lọc không xác định `{cr.get('metric')}`.")
                continue
            op_raw = str(cr.get("op") or ">=").strip()
            op: CriterionOp = op_raw if op_raw in (">=", "<=", ">", "<", "==") else ">="  # type: ignore[assignment]
            default_ref = "anchor" if cr.get("value") is None and anchor_ticker else "literal"
            ref_raw = str(cr.get("ref") or default_ref).strip().lower()
            ref: CriterionRef = "anchor" if (ref_raw == "anchor" and anchor_ticker) else "literal"
            val_raw = cr.get("value")
            val_num: float | None = None
            if isinstance(val_raw, int | float) and not isinstance(val_raw, bool):
                val_num = float(val_raw)
            if ref == "literal" and val_num is None:
                _drop(f"Tiêu chí `{m_id}` thiếu ngưỡng `value` -> bỏ qua.")
                continue
            tol_raw = cr.get("tolerance", 0.0)
            tol = float(tol_raw) if isinstance(tol_raw, int | float) and not isinstance(tol_raw, bool) else 0.0
            criteria.append(CandidateCriterion(metric=m_id, op=op, value=val_num, ref=ref, tolerance=max(0.0, tol)))

        sort_by = canonicalize_metric_id(str(cand_raw.get("sort_by") or "")) if cand_raw.get("sort_by") else None
        if sort_by is None and criteria:
            sort_by = criteria[-1].metric
        sort_dir: Literal["desc", "asc"] = (
            "asc" if str(cand_raw.get("sort_dir") or "desc").strip().lower() == "asc" else "desc"
        )
        qual_q = str(cand_raw.get("qualitative_query") or "").strip() or None
        lim_raw = cand_raw.get("limit", 4)
        lim = max(1, min(5, int(lim_raw))) if isinstance(lim_raw, int | float) else 4
        cand_spec = CandidateSearchSpec(
            sectors=raw_sectors,
            template=raw_tmpl,
            criteria=criteria,
            sort_by=sort_by,
            sort_dir=sort_dir,
            qualitative_query=qual_q,
            limit=lim,
        )

    dropped_by_claim_id: dict[str, list[str]] = {}
    if anchor_ticker and cand_spec is None:
        errors.append(
            f"Đã đặt `anchor_ticker={anchor_ticker}` nhưng thiếu `candidate_search` để tìm ứng viên đối chiếu."
        )

    def _parse_claim_list(raw_items: Any, *, prefix: str, cap: int) -> list[ClaimSpec]:
        if not isinstance(raw_items, Sequence) or isinstance(raw_items, str):
            return []
        parsed_claims: list[ClaimSpec] = []
        for idx, item in enumerate(raw_items, 1):
            if len(parsed_claims) >= cap:
                _drop(f"Cắt bớt số ý `{prefix}` theo trần ngân sách ({cap}).")
                break
            if isinstance(item, str):
                # Tolerate shorthand string premise by attaching default KPI/fact check if possible
                stmt = item.strip()
                if not stmt:
                    continue
                cid = f"{prefix}{idx}"
                ev_list = ["kpi:roe", "risk"]
                parsed_claims.append(ClaimSpec(id=cid, statement=stmt, evidence=ev_list))
                continue
            if not isinstance(item, Mapping):
                continue
            stmt = str(item.get("statement") or "").strip()
            if not stmt:
                continue
            cid = str(item.get("id") or f"{prefix}{idx}").strip() or f"{prefix}{idx}"
            raw_ev_seq = item.get("evidence")
            if isinstance(raw_ev_seq, str):
                raw_ev_seq = [raw_ev_seq]
            elif not isinstance(raw_ev_seq, Sequence):
                raw_ev_seq = []
            ev_clean: list[str] = []
            doc_count = 0
            for ev in raw_ev_seq:
                canon, warn = canonicalize_evidence_spec(ev)
                if warn:
                    _drop(f"Ý `{cid}`: {warn}")
                    dropped_by_claim_id.setdefault(cid, []).append(warn)
                if not canon or canon in ev_clean:
                    continue
                if len(ev_clean) >= MAX_EVIDENCE_PER_CLAIM:
                    _drop(f"Ý `{cid}`: bỏ bằng chứng `{canon}` (tối đa {MAX_EVIDENCE_PER_CLAIM} mục mỗi ý).")
                    continue
                if canon.startswith("doc:"):
                    if doc_count >= MAX_DOC_SPECS_PER_CLAIM:
                        _drop(
                            f"Ý `{cid}`: bỏ chỉ dẫn tài liệu `{canon}` "
                            f"(tối đa {MAX_DOC_SPECS_PER_CLAIM} chỉ dẫn tài liệu mỗi ý)."
                        )
                        continue
                    doc_count += 1
                ev_clean.append(canon)
            if not ev_clean:
                if tickers and dropped_by_claim_id.get(cid):
                    stmt_low = stmt.lower()
                    if any(
                        kw in stmt_low
                        for kw in ("tăng trưởng", "lợi nhuận", "doanh thu", "sinh lời", "cagr", "kỳ vọng")
                    ):
                        ev_clean = [
                            "fact:npat",
                            "fact:revenue_net",
                            "kpi:npat_growth_yoy",
                            "kpi:top_line_growth_yoy",
                        ]
                    else:
                        ev_clean = ["risk"]
                    warnings.append(
                        f"Ý `{cid}` chỉ chứa chỉ tiêu chưa hỗ trợ -> chuyển sang kiểm chứng BCTC/rủi ro gần nhất "
                        "và giữ trạng thái `PARTIAL`."
                    )
                else:
                    errors.append(f"Ý `{cid}` ('{stmt[:60]}') không có loại bằng chứng hợp lệ nào.")
                    continue
            norm_period, p_warn = clamp_period_to_pit(
                str(item.get("period")) if item.get("period") is not None else None,
                as_of_date,
            )
            if p_warn:
                pit_adjustments.append(p_warn)
            deps_raw = item.get("depends_on")
            deps = (
                [str(d).strip() for d in deps_raw if str(d).strip()]
                if isinstance(deps_raw, Sequence) and not isinstance(deps_raw, str)
                else []
            )
            parsed_claims.append(
                ClaimSpec(
                    id=cid,
                    statement=stmt,
                    evidence=ev_clean,
                    period=norm_period,
                    depends_on=deps,
                )
            )
        return parsed_claims

    premises = _parse_claim_list(payload.get("premises_to_check"), prefix="P", cap=MAX_PREMISES)
    claims = _parse_claim_list(
        payload.get("claims"),
        prefix="K",
        cap=CLAIM_BUDGET_BY_TIER[budget_tier],
    )
    if premises and query.strip() and not query_has_explicit_user_premise(query):
        # Deterministic Guardrail (Defect F4): NEVER lecture the user about assumptions they never made!
        # Drop LLM-invented strawman premises completely whenever valid `claims` already exist.
        premise_ids = {p.id for p in premises}
        if not claims:
            for prem in premises[: CLAIM_BUDGET_BY_TIER[budget_tier]]:
                claims.append(
                    ClaimSpec(
                        id=f"K{len(claims) + 1}",
                        statement=prem.statement,
                        evidence=list(prem.evidence),
                        period=prem.period,
                        depends_on=[],
                    )
                )
        premises = []
        for cl in claims:
            cl.depends_on = [d for d in cl.depends_on if d not in premise_ids]

    ambiguities = (
        [str(a).strip() for a in (payload.get("ambiguities") or ()) if isinstance(a, str) and a.strip()]
        if isinstance(payload.get("ambiguities"), Sequence) and not isinstance(payload.get("ambiguities"), str)
        else []
    )

    assumptions = (
        [str(a).strip() for a in (payload.get("assumptions") or ()) if isinstance(a, str) and a.strip()]
        if isinstance(payload.get("assumptions"), Sequence) and not isinstance(payload.get("assumptions"), str)
        else []
    )

    needs_clarification = bool(payload.get("needs_clarification", False))
    clarifying_question = str(payload.get("clarifying_question") or "").strip() or None

    has_pulse_claim = any(ev.startswith("pulse") for c in [*premises, *claims] for ev in c.evidence)
    has_actionable_target = bool(
        tickers
        or anchor_ticker
        or has_pulse_claim
        or answer_shape in {"sector_pulse", "market_outlook"}
        or (cand_spec is not None and (cand_spec.criteria or cand_spec.qualitative_query or cand_spec.sectors))
    )
    if has_actionable_target:
        # Code guardrail: NEVER block with a clarification question when concrete tickers or screening criteria exist!
        needs_clarification = False
        clarifying_question = None
    elif not claims and not premises and ambiguities:
        needs_clarification = True

    if needs_clarification:
        answer_shape = "clarification_needed"
        if not clarifying_question:
            amb_txt = ambiguities[0] if ambiguities else "tăng trưởng lợi nhuận, định giá rẻ hay cổ tức tiền mặt"
            clarifying_question = (
                f"Để lọc và kiểm chứng đúng trọng tâm, bạn ưu tiên tiêu chí nào nhất ({amb_txt}) "
                "hoặc đang quan tâm nhóm ngành cụ thể nào?"
            )
    elif not claims and not premises:
        if cand_spec is not None and cand_spec.criteria:
            # A pure screening brief is answerable: rank candidates instead of burning an LLM retry
            claims = [
                ClaimSpec(
                    id="K1",
                    statement="Xếp hạng các ứng viên thỏa tiêu chí lọc định lượng",
                    evidence=["screen"],
                )
            ]
            warnings.append("Đề bài chỉ có `candidate_search` -> tự thêm ý K1 `screen` để xếp hạng ứng viên.")
        else:
            errors.append("Đề bài không có `claims` hay `premises_to_check` nào để kiểm chứng.")

    if errors:
        return BriefValidationOutcome(
            ok=False,
            errors=errors,
            warnings=warnings,
            denied_tickers=denied_tickers,
            unknown_tickers=unknown_tickers,
            pit_adjustments=pit_adjustments,
            dropped_specs=dropped_specs,
            dropped_by_claim_id=dropped_by_claim_id,
        )

    raw_story_map = payload.get("story_map")
    validated_story_map: dict[str, Any] | None = None
    if isinstance(raw_story_map, Mapping):
        from sag_api.research.story_architect import parse_and_validate_story_map

        sm_obj = parse_and_validate_story_map(raw_story_map, tickers=tickers)
        if sm_obj.core_thesis or sm_obj.story_arcs:
            validated_story_map = sm_obj.to_dict()

    brief = ResearchBrief(
        user_concern=user_concern,
        answer_shape=answer_shape,
        entities=BriefEntities(
            tickers=tickers,
            anchor_ticker=anchor_ticker,
            candidate_search=cand_spec,
        ),
        premises_to_check=premises,
        claims=claims,
        ambiguities=ambiguities,
        assumptions=assumptions,
        needs_clarification=needs_clarification,
        clarifying_question=clarifying_question,
        budget_tier=budget_tier,
        story_map=validated_story_map,
    )
    return BriefValidationOutcome(
        ok=True,
        brief=brief,
        warnings=warnings,
        denied_tickers=denied_tickers,
        unknown_tickers=unknown_tickers,
        pit_adjustments=pit_adjustments,
        dropped_specs=dropped_specs,
        dropped_by_claim_id=dropped_by_claim_id,
    )


def build_brief_user_prompt(
    *,
    query: str,
    as_of_date: date,
    chat_mode: str = "GENERAL",
    explicit_tickers: Sequence[str] = (),
    available_tickers: Sequence[str] = (),
    catalog_profiles: Sequence[Mapping[str, Any]] = (),
    session_context: str = "",
    memory_context: str = "",
    scope_briefing_context: str = "",
) -> str:
    """Build a compact user prompt for Step (1) Brief generation with Scope-Gated Pulse/Pointers."""
    profile_map = {
        str(p.get("ticker") or "").strip().upper(): p for p in catalog_profiles if str(p.get("ticker") or "").strip()
    }
    candidate_tokens = set(t.strip().upper() for t in explicit_tickers if t.strip())
    for m in _TICKER_TOKEN_RE.finditer(query.upper()):
        tok = m.group(1)
        if tok in profile_map or tok in available_tickers:
            candidate_tokens.add(tok)

    matched_profiles: list[str] = []
    for tk in sorted(candidate_tokens):
        p = profile_map.get(tk)
        if p is not None:
            ind = str(p.get("industry") or p.get("sector") or "")
            tmpl = resolve_template(ind).value
            matched_profiles.append(f"{tk} ({p.get('company_name') or tk} | ngành: {ind} | mẫu BCTC: {tmpl})")
        elif tk in available_tickers:
            matched_profiles.append(f"{tk} (đã nạp tài liệu thuyết minh)")

    lines = [
        f"- Ngày khóa sổ PIT (`as_of_date`): {as_of_date.isoformat()}",
        f"- Chế độ: {chat_mode}",
    ]
    if explicit_tickers:
        lines.append(f"- Mã người dùng ghim trên giao diện: {', '.join(explicit_tickers)}")
    if matched_profiles:
        lines.append("- Hồ sơ mã nhận diện trong câu hỏi: " + "; ".join(matched_profiles))
    if available_tickers:
        lines.append(
            f"- Các mã đã có tài liệu thuyết minh PDF/Qdrant ({len(available_tickers)} mã): "
            + ", ".join(sorted(available_tickers)[:40])
            + " (Lưu ý: số liệu BCTC định lượng `FactSet`/`KPI` phủ toàn bộ ~400 mã trên sàn trong Core PG)."
        )
    if scope_briefing_context:
        lines.append(
            f"- Dữ liệu Thực địa PIT, Dấu chân Số & Mặt phẳng Câu chuyện Xuyên kỳ:\n{scope_briefing_context[:9600]}"
        )
    if session_context:
        lines.append(f"- Con trỏ trạng thái phiên:\n{session_context[:1800]}")
    if memory_context:
        lines.append(f"- Bộ nhớ tiêu chí/danh mục cá nhân:\n{memory_context[:2400]}")
    lines.append(f"\nCâu hỏi hiện tại của nhà đầu tư:\n{query.strip()}")
    return "\n".join(lines)


async def _collect_model_text(
    model: ModelProvider,
    messages: Sequence[AgentMessage],
    *,
    turn: int = 1,
    enable_thinking: bool = False,
    thinking_budget: int | None = None,
    on_reasoning_delta: Callable[[str], Awaitable[None]] | None = None,
) -> tuple[str, Usage]:
    meta: dict[str, Any] = {}
    if enable_thinking:
        meta["enable_thinking"] = True
        if isinstance(thinking_budget, int) and thinking_budget > 0:
            meta["thinking_budget"] = thinking_budget
    else:
        meta["enable_thinking"] = False
    req = ModelRequest(messages=tuple(messages), tools=(), turn=turn, metadata=meta)
    parts: list[str] = []
    saw_reasoning_delta = False
    in_tok = out_tok = cached_tok = reas_tok = 0
    async for chunk in model.stream_turn(req, CancellationToken()):
        if chunk.usage is not None:
            in_tok = max(in_tok, chunk.usage.input_tokens)
            out_tok = max(out_tok, chunk.usage.output_tokens)
            cached_tok = max(cached_tok, chunk.usage.cached_tokens)
            reas_tok = max(reas_tok, chunk.usage.reasoning_tokens)
        if chunk.reasoning_delta:
            saw_reasoning_delta = True
            if on_reasoning_delta is not None:
                await on_reasoning_delta(chunk.reasoning_delta)
        if chunk.text_delta:
            parts.append(chunk.text_delta)
    full_text = "".join(parts)
    if not saw_reasoning_delta and on_reasoning_delta is not None and "<think>" in full_text.lower():
        for tm in _THINK_RE.finditer(full_text):
            inner = re.sub(r"^<think>\s*|\s*</think>$", "", tm.group(0), flags=re.IGNORECASE).strip()
            if inner:
                await on_reasoning_delta(inner)
    return full_text, Usage(
        requests=1,
        input_tokens=in_tok,
        output_tokens=out_tok,
        cached_tokens=cached_tok,
        reasoning_tokens=reas_tok,
    )


def build_fallback_brief(
    *,
    query: str,
    as_of_date: date,
    explicit_tickers: Sequence[str] = (),
    fallback_tickers: Sequence[str] = (),
    catalog_profiles: Sequence[Mapping[str, Any]] = (),
    allowed_project_ids: frozenset[str] | set[str] = frozenset({"*"}),
    chat_mode: str = "GENERAL",
    scope_lens: str = "COMPANY",
    bellwether_tickers: Sequence[str] = (),
) -> ResearchBrief:
    """Deterministic 0-LLM fallback after 2 invalid LLM briefs.

    - With concrete tickers: a generic, explicitly-labeled health-check brief on those tickers.
    - With SECTOR or MARKET lens: an actionable sector/market pulse + bellwether disclosure brief.
    - Open subjective without tickers: NEVER invent screening criteria; ask one clarifying question.
    """
    profile_map = {
        str(p.get("ticker") or "").strip().upper(): p for p in catalog_profiles if str(p.get("ticker") or "").strip()
    }
    detected: list[str] = []
    for t in (*explicit_tickers, *fallback_tickers):
        sym = t.strip().upper()
        if sym and ("*" in allowed_project_ids or sym in allowed_project_ids) and sym not in detected:
            detected.append(sym)
    for m in _TICKER_TOKEN_RE.finditer(query.upper()):
        sym = m.group(1)
        if sym in profile_map and ("*" in allowed_project_ids or sym in allowed_project_ids) and sym not in detected:
            detected.append(sym)

    ly, lq = latest_closed_quarter_for_pit(as_of_date)
    p_lbl = f"Q{lq}/{ly}"

    if not detected and scope_lens in ("SECTOR", "MARKET"):
        bells = [
            b.strip().upper()
            for b in bellwether_tickers
            if b.strip() and ("*" in allowed_project_ids or b.strip().upper() in allowed_project_ids)
        ][:4]
        is_sec = scope_lens == "SECTOR"
        claims_fb = [
            ClaimSpec(
                id="K1",
                statement=(
                    "Độ rộng lợi nhuận, định giá và sự phân hóa giữa nhóm dẫn dắt và suy yếu trong ngành"
                    if is_sec
                    else "Nhịp đập VN-Index, thanh khoản, khối ngoại và ma trận phân hóa các nhóm ngành"
                ),
                evidence=["pulse:sector" if is_sec else "pulse:market"],
                period=p_lbl,
            )
        ]
        if bells:
            claims_fb.append(
                ClaimSpec(
                    id="K2",
                    statement="Động lực kinh doanh, cơ chế chính sách & góc nhìn Ban lãnh đạo từ nhóm đầu ngành",
                    evidence=[f"doc:QUARTER_NOTES,BCTN_CORE,AGM_TARGETS|{query.strip()[:100]}"],
                    period=p_lbl,
                )
            )
        return ResearchBrief(
            user_concern=query.strip()[:180],
            answer_shape="sector_pulse" if is_sec else "market_outlook",
            entities=BriefEntities(tickers=bells),
            claims=claims_fb,
            budget_tier="standard",
        )

    if not detected:
        return ResearchBrief(
            user_concern=query.strip()[:180],
            answer_shape="clarification_needed",
            entities=BriefEntities(tickers=[]),
            needs_clarification=True,
            clarifying_question=(
                "Mình chưa chuyển được câu hỏi này thành tiêu chí định lượng kiểm chứng được. "
                "Bạn muốn lọc theo chỉ tiêu cụ thể nào (ví dụ: tiền mặt ròng/vốn hóa, P/B, ROE, "
                "tăng trưởng lợi nhuận) và trong nhóm ngành nào?"
            ),
            budget_tier="fast",
        )
    return ResearchBrief(
        user_concern=query.strip()[:180],
        answer_shape="verdict_with_reasons",
        entities=BriefEntities(tickers=detected[:4]),
        claims=[
            ClaimSpec(
                id="K1",
                statement=f"Kết quả kinh doanh, biên sinh lời và sức khỏe bảng cân đối của {', '.join(detected[:4])}",
                evidence=["fact:npat", "fact:equity", "kpi:roe", "risk"],
                period=p_lbl,
            ),
            ClaimSpec(
                id="K2",
                statement=f"Thuyết minh trọng yếu liên quan trực tiếp tới câu hỏi cho {', '.join(detected[:4])}",
                evidence=[f"doc:QUARTER_NOTES,BCTC_AUDITED|{query.strip()[:100]}"],
                period=p_lbl,
            ),
        ],
        budget_tier="deep" if chat_mode == "MOAT" else "standard",
    )


async def create_and_validate_brief(
    *,
    query: str,
    model: ModelProvider,
    as_of_date: date,
    allowed_project_ids: frozenset[str] | set[str] = frozenset({"*"}),
    known_universe_tickers: frozenset[str] | set[str] | None = None,
    available_tickers: Sequence[str] = (),
    catalog_profiles: Sequence[Mapping[str, Any]] = (),
    explicit_tickers: Sequence[str] = (),
    fallback_tickers: Sequence[str] = (),
    chat_mode: str = "GENERAL",
    session_context: str = "",
    memory_context: str = "",
    scope_briefing_context: str = "",
    scope_lens: str = "COMPANY",
    bellwether_tickers: Sequence[str] = (),
    history_messages: Sequence[AgentMessage] = (),
    enable_thinking: bool = False,
    thinking_budget: int | None = None,
    on_reasoning_delta: Callable[[str], Awaitable[None]] | None = None,
    on_reasoning_reset: Callable[[], Awaitable[None]] | None = None,
    trace: TraceSink | None = None,
) -> tuple[ResearchBrief, BriefValidationOutcome, Usage]:
    """Run Step (1) Brief LLM + Step (2) 0-token Validator (with at most 1 repair retry on schema error)."""
    user_prompt = build_brief_user_prompt(
        query=query,
        as_of_date=as_of_date,
        chat_mode=chat_mode,
        explicit_tickers=explicit_tickers,
        available_tickers=available_tickers,
        catalog_profiles=catalog_profiles,
        session_context=session_context,
        memory_context=memory_context,
        scope_briefing_context=scope_briefing_context,
    )
    emit_trace(
        trace,
        "brief.request",
        query=query,
        user_prompt=user_prompt,
        system_prompt_chars=len(BRIEF_STATIC_SYSTEM_PROMPT),
        available_tickers_count=len(available_tickers),
        catalog_profiles_count=len(catalog_profiles),
    )

    def _validate(raw_text: str) -> BriefValidationOutcome:
        return validate_research_brief(
            raw_text,
            as_of_date=as_of_date,
            allowed_project_ids=allowed_project_ids,
            known_universe_tickers=known_universe_tickers,
            catalog_profiles=catalog_profiles,
            chat_mode=chat_mode,
            explicit_tickers=explicit_tickers,
            query=query,
        )

    def _trace_attempt(attempt: int, raw_text: str, att_usage: Usage, att_out: BriefValidationOutcome) -> None:
        if trace is None:
            return
        raw_parsed: Any = None
        parse_error: str | None = None
        try:
            raw_parsed = _extract_json_object(raw_text)
        except Exception as exc:  # noqa: BLE001
            parse_error = str(exc)
        emit_trace(
            trace,
            "brief.attempt",
            attempt=attempt,
            raw_output=raw_text,
            raw_parsed=raw_parsed,
            parse_error=parse_error,
            usage=usage_to_dict(att_usage),
            validator_ok=att_out.ok,
            errors=list(att_out.errors),
            warnings=list(att_out.warnings),
            dropped_specs=list(att_out.dropped_specs),
            pit_adjustments=list(att_out.pit_adjustments),
            denied_tickers=list(att_out.denied_tickers),
            unknown_tickers=list(att_out.unknown_tickers),
            validated_brief=att_out.brief.to_dict() if att_out.brief is not None else None,
        )

    base_messages = [
        AgentMessage(role="system", content=BRIEF_STATIC_SYSTEM_PROMPT),
        *history_messages,
        AgentMessage(role="user", content=user_prompt),
    ]
    raw_out, usage = await _collect_model_text(
        model,
        base_messages,
        turn=1,
        enable_thinking=enable_thinking,
        thinking_budget=thinking_budget,
        on_reasoning_delta=on_reasoning_delta,
    )
    outcome = _validate(raw_out)
    _trace_attempt(1, raw_out, usage, outcome)
    if outcome.ok and outcome.brief is not None:
        emit_trace(trace, "brief.final", source="llm_attempt_1", brief=outcome.brief.to_dict())
        return outcome.brief, outcome, usage

    # At most 1 compact repair retry per approved spec Section 3.(2)
    if on_reasoning_reset is not None:
        await on_reasoning_reset()
    retry_messages = [
        *base_messages,
        AgentMessage(role="assistant", content=raw_out[:1600] or "{}"),
        AgentMessage(
            role="user",
            content=(
                "JSON đề bài vừa rồi chưa đạt kiểm tra máy móc vì: "
                + "; ".join(outcome.errors)
                + ". Hãy xuất lại ĐÚNG MỘT JSON hợp lệ đã sửa các lỗi trên."
            ),
        ),
    ]
    raw_retry, retry_usage = await _collect_model_text(
        model,
        retry_messages,
        turn=2,
        enable_thinking=enable_thinking,
        thinking_budget=thinking_budget,
        on_reasoning_delta=on_reasoning_delta,
    )
    total_usage = usage.plus(retry_usage)
    retry_outcome = _validate(raw_retry)
    _trace_attempt(2, raw_retry, retry_usage, retry_outcome)
    if retry_outcome.ok and retry_outcome.brief is not None:
        emit_trace(trace, "brief.final", source="llm_attempt_2", brief=retry_outcome.brief.to_dict())
        return retry_outcome.brief, retry_outcome, total_usage

    fb = build_fallback_brief(
        query=query,
        as_of_date=as_of_date,
        explicit_tickers=explicit_tickers,
        fallback_tickers=fallback_tickers,
        catalog_profiles=catalog_profiles,
        allowed_project_ids=allowed_project_ids,
        chat_mode=chat_mode,
        scope_lens=scope_lens,
        bellwether_tickers=bellwether_tickers,
    )
    retry_outcome.fallback_used = True
    retry_outcome.fallback_mode = "clarification" if fb.needs_clarification else "generic_ticker_health_check"
    retry_outcome.fallback_reason = "; ".join(retry_outcome.errors or outcome.errors)[:400]
    retry_outcome.warnings.append(
        f"Dùng đề bài dự phòng `{retry_outcome.fallback_mode}` sau 2 lần đề bài từ mô hình không đạt kiểm tra."
    )
    retry_outcome.brief = fb
    logger.warning(
        "Brief generation fell back to %s after 2 invalid attempts: %s",
        retry_outcome.fallback_mode,
        retry_outcome.fallback_reason,
    )
    emit_trace(
        trace,
        "brief.final",
        source=f"fallback:{retry_outcome.fallback_mode}",
        fallback_reason=retry_outcome.fallback_reason,
        brief=fb.to_dict(),
    )
    return fb, retry_outcome, total_usage
