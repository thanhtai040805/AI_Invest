"""Thesis Synthesizer (IOS v5.1)

Mô đun LLM Thesis Synthesizer cho Agent-04 (Investment Thesis).
Chức năng:
- Tiếp nhận Financial Quality và các chỉ số tài chính độc lập.
- Nạp các chỉ số tài chính cốt lõi (P/E, P/B, ROE, GPM, SUE) để tạo lập luận định chế sắc bén.
- Định vị phong cách đầu tư (Investment Style Taxonomy).
- Ép buộc các điều kiện hủy luận điểm (Invalidation Triggers) phải có NGƯỠNG ĐỊNH LƯỢNG cụ thể.
- Giữ nguyên các phép tính định giá Target Price và Stop-loss từ toán học định lượng (Zero Hallucination).
"""

from __future__ import annotations

import json
import logging
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)

THESIS_SYNTHESIZER_SYSTEM_PROMPT = (
    "Bạn là Giám đốc Chiến lược Cổ phiếu (Head of Equity Strategy) của một quỹ đầu tư định chế lớn.\n"
    "Nhiệm vụ: Xây dựng Luận điểm Đầu tư (Investment Thesis) sắc bén, thực dụng, đi thẳng vào dòng tiền thật "
    "và ngòi nổ thực tế, dựa trên Financial Quality, chỉ số BCTC và bức tranh kỹ thuật lớn.\n"
    "Quy tắc bắt buộc:\n"
    "1. KHÔNG viết văn PR màu hồng hay nhận định chung chung. Mọi lập luận phải gắn với dòng tiền tự do (FCF) và chất lượng lợi nhuận.\n"
    "2. Neo trực tiếp vào bằng chứng tài chính/kinh doanh được cung cấp; không suy diễn thành lợi thế độc quyền khi tài liệu không chứng minh.\n"
    "3. Điều kiện hủy luận điểm (Invalidation Triggers) BẮT BUỘC PHẢI CÓ CON SỐ ĐỊNH LƯỢNG cụ thể (ví dụ: GPM giảm > 200 bps, nợ vay tăng > 20%...).\n"
    "4. Phân loại quy mô giải ngân (proposed_archetype) một cách kỷ luật:\n"
    "   - HIGH_CONVICTION_CORE: Câu chuyện doanh nghiệp chất lượng cao, động lực lợi nhuận/catalyst rõ nét trong 1-2 quý tới, biên an toàn tốt, cấu trúc giá/dòng tiền lành mạnh.\n"
    "   - STANDARD_SWING: Doanh nghiệp cơ bản ổn định, có điểm xoay dòng tiền nhưng ngòi nổ tăng trưởng ở mức vừa phải.\n"
    "   - TACTICAL_TEST: Giao dịch lướt sóng/bắt đáy kỹ thuật, câu chuyện cơ bản còn sớm hoặc mang tính chu kỳ cao -> chỉ giải ngân tỷ trọng thăm dò thấp.\n"
    "   LƯU Ý QUAN TRỌNG VỀ PHÂN VAI: Trong trường sizing_rationale, TUYỆT ĐỐI KHÔNG tự ghi con số % NAV cụ thể (vì tỷ trọng % NAV chính xác do bộ máy Phân bổ Danh mục tính toán theo quy mô vốn AUM và chế độ thị trường); chỉ nêu lý do định tính/định lượng tại sao xếp vào bậc CORE, STANDARD hay TEST.\n"
    "5. Trả về đúng định dạng JSON Schema yêu cầu, không kèm văn bản ngoài JSON."
)

THESIS_SYNTHESIZER_SYSTEM_PROMPT += (
    " Return exactly one JSON object with only the nine schema keys; "
    "do not add keys or a second JSON object. Keep each text field to one concise sentence "
    "and each list to at most three short items."
)

VALID_ARCHETYPES = {"HIGH_CONVICTION_CORE", "STANDARD_SWING", "TACTICAL_TEST"}

THESIS_NARRATIVE_SCHEMA = {
    "type": "object",
    "properties": {
        "investment_style": {
            "type": "string",
            "enum": ["CYCLICAL_GROWTH", "DEEP_VALUE", "SPECIAL_SITUATION_TURNAROUND", "QUALITY_COMPOUNDER"],
        },
        "proposed_archetype": {
            "type": "string",
            "enum": ["HIGH_CONVICTION_CORE", "STANDARD_SWING", "TACTICAL_TEST"],
        },
        "story_conviction_score": {
            "type": "number",
            "minimum": 0,
            "maximum": 100,
        },
        "sizing_rationale": {"type": "string"},
        "why_now": {"type": "string"},
        "why_this_stock": {"type": "string"},
        "catalyst_description": {"type": "string"},
        "pre_mortem": {"type": "array", "items": {"type": "string"}},
        "invalidation_triggers": {"type": "array", "items": {"type": "string"}},
    },
    "required": [
        "investment_style",
        "proposed_archetype",
        "story_conviction_score",
        "sizing_rationale",
        "why_now",
        "why_this_stock",
        "catalyst_description",
        "pre_mortem",
        "invalidation_triggers",
    ],
    "additionalProperties": False,
}


class ThesisSynthesizer:
    """
    Bộ tổng hợp luận điểm định tính bằng LLM cho Agent-04.
    """

    def __init__(self, llm_client: Optional[Any] = None):
        self.llm_client = llm_client

    def build_prompt(
        self,
        ticker: str,
        sector: str,
        business_quality_data: Dict[str, Any],
        catalyst_type: str,
        price_target_info: Dict[str, Any],
        current_price: float,
        timeline_months: int,
        independent_signals: Optional[Dict[str, str]] = None,
        financial_metrics: Optional[Dict[str, Any]] = None,
        leadership_metrics: Optional[Dict[str, Any]] = None,
        archetype_bands: Optional[Dict[str, Any]] = None,
        playbook: Optional[str] = None,
        max_equity_exposure: Optional[float] = None,
    ) -> List[Dict[str, str]]:
        clean_ticker = str(ticker).upper().strip()
        quality_score = business_quality_data.get("business_quality_score", business_quality_data.get("f2_quality", "Chưa có"))
        quality_status = business_quality_data.get("business_quality_status", "FINANCIAL_QUALITY")
        raw_quote = (
            business_quality_data.get("evidence_quote")
            or business_quality_data.get("evidence_summary", {}).get("evidence_quote")
            or "Chưa có trích dẫn cụ thể"
        )
        pillars = business_quality_data.get("pillars") or {}
        pillars_lines = []
        if isinstance(pillars, dict):
            for k, v in pillars.items():
                if isinstance(v, dict):
                    pillars_lines.append(f"- Trụ {k}: Score={v.get('score')}, Verdict={v.get('verdict')}")

        base_case = price_target_info["base_case"]
        bull_case = price_target_info.get("bull_case", base_case)
        upside_pct = round(((base_case / current_price) - 1.0) * 100.0, 1) if current_price > 0 else 0.0

        fin = financial_metrics or {}
        fin_lines = []
        if fin.get("pe"):
            fin_lines.append(f"- P/E hiện tại: {float(fin['pe']):.1f}x")
        if fin.get("pb"):
            fin_lines.append(f"- P/B hiện tại: {float(fin['pb']):.2f}x")
        if fin.get("roe"):
            fin_lines.append(f"- ROE: {float(fin['roe']):.1f}%")
        if fin.get("roic"):
            fin_lines.append(f"- ROIC: {float(fin['roic']):.1f}%")
        if fin.get("de") is not None:
            fin_lines.append(f"- Đòn bẩy Nợ/Vốn chủ (D/E): {float(fin['de']):.2f}x")
        if fin.get("gpm"):
            fin_lines.append(f"- Biên lãi gộp (GPM): {float(fin['gpm']):.1f}%")
        if fin.get("earnings_growth") is not None:
            fin_lines.append(f"- Tăng trưởng lợi nhuận báo cáo: {float(fin['earnings_growth']):.1f}%")
        if fin.get("f4_score") is not None:
            fin_lines.append(f"- Điểm factor F4 earnings: {float(fin['f4_score']):.1f}/100")
        if fin.get("css") is not None:
            fin_lines.append(f"- Điểm tổng hợp CSS: {float(fin['css']):.1f}/100")

        lead = leadership_metrics or {}
        tech_lines = []
        if lead.get("price_structure"):
            tech_lines.append(f"- Cấu trúc giá (Big-Picture): {lead.get('price_structure')}")
        if lead.get("money_flow_state"):
            tech_lines.append(f"- Trạng thái dòng tiền: {lead.get('money_flow_state')}")
        if lead.get("rs_20d") is not None:
            tech_lines.append(f"- Sức mạnh tương đối RS 20 phiên vs VNINDEX: {float(lead.get('rs_20d', 0.0))*100:+.1f}%")
        if lead.get("extension_vs_ma20_pct") is not None:
            tech_lines.append(f"- Khoảng cách so với MA20: {float(lead.get('extension_vs_ma20_pct', 0.0)):+.1f}%")
        if lead.get("vsa_swing_score") is not None:
            tech_lines.append(f"- Điểm VSA Swing/Hấp thụ: {float(lead.get('vsa_swing_score', 50.0)):.1f}/100")

        fin_block = "\n".join(fin_lines) if fin_lines else "- P/E, P/B và các tỷ số đang được cập nhật"
        pillars_block = "\n".join(pillars_lines) if pillars_lines else "- Chi tiết trụ cột đang cập nhật"
        tech_block = "\n".join(tech_lines) if tech_lines else "- Cấu trúc kỹ thuật đang được cập nhật"

        user_content = f"""
Cổ phiếu: {clean_ticker} (Ngành: {sector})
Giá hiện tại: {current_price:,.0f} VNĐ
Mục tiêu giá: {base_case:,.0f} VNĐ (+{upside_pct}% trong {timeline_months} tháng), Bull Case: {bull_case:,.0f} VNĐ.
Ngòi nổ xúc tác sơ bộ: {catalyst_type}

CHỈ SỐ TÀI CHÍNH CỐT LÕI:
{fin_block}

BỨC TRANH KỸ THUẬT & DÒNG TIỀN LỚN:
{tech_block}

DỮ LIỆU FINANCIAL QUALITY TỪ HỆ THỐNG:
- Điểm Financial Quality: {quality_score}/100
- Trạng thái: {quality_status}
- Evidence được cung cấp: "{raw_quote}"
- Các chiều đánh giá:
{pillars_block}

TÍN HIỆU ĐỘC LẬP ĐÃ XÁC NHẬN:
{json.dumps(independent_signals or {}, ensure_ascii=False, indent=2)}

YÊU CẦU ĐẦU RA (JSON FORMAT):
Hãy tổng hợp luận điểm đầu tư chuyên sâu và đề xuất mức độ tập trung giải ngân theo đúng cấu trúc JSON sau:
{{
    "investment_style": "CYCLICAL_GROWTH | DEEP_VALUE | SPECIAL_SITUATION_TURNAROUND | QUALITY_COMPOUNDER",
    "proposed_archetype": "HIGH_CONVICTION_CORE | STANDARD_SWING | TACTICAL_TEST",
    "story_conviction_score": 78,
    "sizing_rationale": "1 câu ngắn lý giải tại sao doanh nghiệp này xứng đáng bậc cốt lõi, vị thế chuẩn hay chỉ thăm dò (KHÔNG tự ghi con số % NAV cụ thể).",
    "why_now": "Bước ngoặt điểm rơi lợi nhuận (Inflection Point) trong 1-2 quý tới là gì? Tại sao dòng tiền lớn gom hàng lúc này?",
    "why_this_stock": "Điểm đáng chú ý của doanh nghiệp dựa trên Financial Quality và evidence được cung cấp.",
    "catalyst_description": "Mô tả chi tiết ngòi nổ cốt lõi (tên dự án, công suất, mốc thời gian thương mại hóa, câu chuyện mở room/tái cấu trúc)",
    "pre_mortem": [
        "Kịch bản sai lầm 1 (Rủi ro chi phí nguyên vật liệu đầu vào / chu kỳ vĩ mô)",
        "Kịch bản sai lầm 2 (Rủi ro cạnh tranh / pháp lý / khách hàng)",
        "Kịch bản sai lầm 3 (Rủi ro thực thi / chậm tiến độ ngòi nổ)"
    ],
    "invalidation_triggers": [
        "Trigger 1: [Ngưỡng định lượng cụ thể trong BCTC quý tiếp theo, ví dụ GPM sụt giảm > 200 bps]",
        "Trigger 2: [Sự kiện gãy ngòi nổ catalyst, ví dụ tiến độ dự án hoãn quá thời hạn cụ thể]",
        "Trigger 3: [Tín hiệu vi phạm dòng tiền hoặc nợ vay, ví dụ Nợ ròng/EBITDA vượt ngưỡng cụ thể]"
    ]
}}
"""
        return [
            {"role": "system", "content": THESIS_SYNTHESIZER_SYSTEM_PROMPT},
            {"role": "user", "content": user_content},
        ]

    async def synthesize_thesis_narrative(
        self,
        ticker: str,
        sector: str,
        business_quality_data: Dict[str, Any],
        catalyst_type: str,
        price_target_info: Dict[str, Any],
        current_price: float,
        timeline_months: int,
        independent_signals: Optional[Dict[str, str]] = None,
        financial_metrics: Optional[Dict[str, Any]] = None,
        leadership_metrics: Optional[Dict[str, Any]] = None,
        archetype_bands: Optional[Dict[str, Any]] = None,
        playbook: Optional[str] = None,
        max_equity_exposure: Optional[float] = None,
    ) -> Optional[Dict[str, Any]]:
        """Gọi LLM để làm giàu luận điểm đầu tư định tính và chấm điểm câu chuyện doanh nghiệp."""
        if not self.llm_client:
            return None

        clean_ticker = str(ticker).upper().strip()
        messages = self.build_prompt(
            ticker=clean_ticker,
            sector=sector,
            business_quality_data=business_quality_data,
            catalyst_type=catalyst_type,
            price_target_info=price_target_info,
            current_price=current_price,
            timeline_months=timeline_months,
            independent_signals=independent_signals,
            financial_metrics=financial_metrics,
            leadership_metrics=leadership_metrics,
            archetype_bands=archetype_bands,
            playbook=playbook,
            max_equity_exposure=max_equity_exposure,
        )

        try:
            if hasattr(self.llm_client, "complete_json"):
                data = await self.llm_client.complete_json(
                    messages, max_tokens=850, json_schema=THESIS_NARRATIVE_SCHEMA
                )
            else:
                resp = await self.llm_client.chat(messages)
                from app.infrastructure.llm.client import clean_and_parse_json
                data = clean_and_parse_json(resp)

            # Kiểm tra tính toàn vẹn của các trường
            style = str(data.get("investment_style") or "QUALITY_COMPOUNDER").strip()
            why_now = str(data.get("why_now") or "").strip()
            why_this_stock = str(data.get("why_this_stock") or "").strip()
            cat_desc = str(data.get("catalyst_description") or "").strip()
            pre_mortem = [str(x).strip() for x in data.get("pre_mortem", []) if str(x).strip()]
            invalidation = [str(x).strip() for x in data.get("invalidation_triggers", []) if str(x).strip()]

            raw_arch = str(data.get("proposed_archetype") or "").upper().strip()
            proposed_archetype = raw_arch if raw_arch in VALID_ARCHETYPES else None
            raw_story_score = data.get("story_conviction_score")
            story_conviction_score: Optional[float] = None
            if raw_story_score is not None:
                try:
                    story_conviction_score = round(max(0.0, min(100.0, float(raw_story_score))), 2)
                except (TypeError, ValueError):
                    story_conviction_score = None
            sizing_rationale = str(data.get("sizing_rationale") or "").strip()

            missing = []
            if not why_now:
                missing.append("why_now")
            if not why_this_stock:
                missing.append("why_this_stock")
            if len(pre_mortem) < 2:
                missing.append("pre_mortem>=2")
            if len(invalidation) < 2:
                missing.append("invalidation_triggers>=2")
            if not missing:
                return {
                    "investment_style": style,
                    "proposed_archetype": proposed_archetype,
                    "story_conviction_score": story_conviction_score,
                    "sizing_rationale": sizing_rationale,
                    "why_now": why_now,
                    "why_this_stock": why_this_stock,
                    "catalyst_description": cat_desc,
                    "pre_mortem": pre_mortem,
                    "invalidation_triggers": invalidation,
                }
            logger.warning("[ThesisSynthesizer] LLM response for %s is missing valid fields: %s; using baseline template.", clean_ticker, ", ".join(missing))
            return None
        except Exception as e:
            logger.warning("[ThesisSynthesizer] LLM call failed for %s (%s): %r; using baseline template.", clean_ticker, type(e).__name__, e)
            return None
