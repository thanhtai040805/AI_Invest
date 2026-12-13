"""Progressive Group C Enterprise Analysis Skill Catalog (`skill_catalog.py`).

Implements the 10 compact (~380-480 char) Group C analytical method cards covering all 5 skills
(`C1..C5` — 20 sub-skills) from the v0.5 capability taxonomy:
- C1: `business_model_and_unit_economics`
- C2: `growth_contribution_vs_share`, `mix_shift_margin`, `organic_vs_acquisition_bridge`
- C3: `oneoff_tax_and_period_boundary`, `cfo_vs_npat_quality`, `capex_cycle_and_depreciation`
- C4: `jv_ownership_and_breakeven`, `debt_leverage_and_coverage`
- C5: `conditional_threshold_and_comparison`

Design rules validated by Experiment E2 & E4b:
1. Never inject wrong-topic cards (E2 proved irrelevant cards actively harm accuracy).
2. `route_high_confidence_method_zero_token` attaches at most 1 card ONLY on 100%-clear structural triggers.
3. For all nuanced or mid-turn discoveries, the Unified Adaptive Brain pulls cards on demand via
   `load_analysis_method(method_id)`.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Mapping
from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class AnalysisMethodCard:
    method_id: str
    skill_code: str  # C1 .. C5
    index_hint: str
    card_body: str


SKILL_CATALOG: dict[str, AnalysisMethodCard] = {
    "business_model_and_unit_economics": AnalysisMethodCard(
        method_id="business_model_and_unit_economics",
        skill_code="C1",
        index_hint="mô hình kiếm tiền, cửa hàng cũ (SSSG) vs mở mới, và truyền dẫn chi phí đầu vào (VD giá linh kiện/NVL).",
        card_body=(
            '<METHOD_CARD id="business_model_and_unit_economics" skill="C1">\n'
            "- CỬA HÀNG CŨ VS MỞ MỚI: Không chia tổng doanh thu cho số cửa hàng cuối kỳ khi mạng lưới mở nhanh.\n"
            "  Nếu biết tổng tăng trưởng Delta_Tổng và đóng góp cửa hàng mới -> Delta_Cũ = Delta_Tổng - DT_Mới.\n"
            "- TRUYỀN DẪN CÚ SỐC CHI PHÍ (VD RAM/NVL): Tách 2 kênh (hấp thụ làm giảm biên gộp vs chuyển giá làm giảm sản lượng/dịch chuyển phân khúc). "
            "Lưu ý giá bán bình quân (ASP) có thể tăng giả ngay khi sức mua máy rẻ yếu đi. Không dùng tỷ trọng doanh thu mảng khác để suy ra rủi ro lợi nhuận nhỏ.\n"
            "</METHOD_CARD>"
        ),
    ),
    "growth_contribution_vs_share": AnalysisMethodCard(
        method_id="growth_contribution_vs_share",
        skill_code="C2",
        index_hint="tách tỷ trọng hiện tại (Mảng_t / Tổng_t) khỏi đóng góp vào tăng trưởng (Delta_Mảng / Delta_Tổng).",
        card_body=(
            '<METHOD_CARD id="growth_contribution_vs_share" skill="C2">\n'
            "- PHÂN BIỆT: Tỷ trọng kỳ này (Mảng_t / Tổng_t) KHÁC HOÀN TOÀN đóng góp vào tăng trưởng (Delta_Mảng / Delta_Tổng).\n"
            "- Công thức: Delta_A = A_t - A_{t-1}; Delta_Tổng = Tổng_t - Tổng_{t-1}; Đóng góp A = safe_div(Delta_A, Delta_Tổng).\n"
            "- Trường hợp đặc biệt: Nếu Delta_Tổng == 0, KHÔNG chia cho 0; nêu chênh lệch tuyệt đối và dịch chuyển tỷ trọng. "
            "Nếu một mảng tăng >100% đóng góp do mảng kia giảm, giải thích rõ cơ chế bù trừ.\n"
            "- Ranh giới: Thiếu giá vốn/biên riêng từng mảng -> KHÔNG suy ra đóng góp lợi nhuận.\n"
            "</METHOD_CARD>"
        ),
    ),
    "mix_shift_margin": AnalysisMethodCard(
        method_id="mix_shift_margin",
        skill_code="C2",
        index_hint="bẫy cơ cấu biên lợi nhuận (mix shift): biên hợp nhất tăng khi mảng biên cao tăng tỷ trọng.",
        card_body=(
            '<METHOD_CARD id="mix_shift_margin" skill="C2">\n'
            "- BẪY CƠ CẤU (MIX SHIFT): Biên hợp nhất tăng chưa chắc biên nội tại từng mảng cải thiện.\n"
            "- Bước 1: Nếu biết Biên_Tổng_{t-1}, Tỷ_trọng_A_{t-1}, Biên_A_{t-1} -> "
            "Biên_B_{t-1} = (Biên_Tổng_{t-1} - Tỷ_trọng_A_{t-1} * Biên_A_{t-1}) / (1 - Tỷ_trọng_A_{t-1}).\n"
            "- Bước 2: Biên giả định chỉ đổi cơ cấu = Tỷ_trọng_A_t * Biên_A_{t-1} + (1 - Tỷ_trọng_A_t) * Biên_B_{t-1}.\n"
            "- Bước 3: So Biên_Tổng_t với Biên giả định. Nếu Biên_Tổng_t < Biên giả định -> ÍT NHẤT MỘT MẢNG ĐÃ SUY GIẢM BIÊN NỘI TẠI.\n"
            "</METHOD_CARD>"
        ),
    ),
    "organic_vs_acquisition_bridge": AnalysisMethodCard(
        method_id="organic_vs_acquisition_bridge",
        skill_code="C2",
        index_hint="tách tăng trưởng nội tại (organic) khỏi phần doanh thu/lợi nhuận từ M&A hoặc thay đổi hợp nhất.",
        card_body=(
            '<METHOD_CARD id="organic_vs_acquisition_bridge" skill="C2">\n'
            "- TÁCH NỘI TẠI (ORGANIC) KHỎI M&A / ĐỔI PHẠM VI HỢP NHẤT:\n"
            "- Delta_Tổng = Doanh_thu_t - Doanh_thu_{t-1}.\n"
            "- Delta_Nội_tại = Delta_Tổng - Doanh_thu_M&A_mới_hợp_nhất; Tốc_độ_Nội_tại = safe_div(Delta_Nội_tại, Doanh_thu_{t-1}).\n"
            "- Nếu Doanh_thu_M&A > Delta_Tổng -> Mảng kinh doanh lõi THỰC CHẤT SUY GIẢM dù tổng hợp nhất tăng.\n"
            "- Khi thoái vốn/ngừng hợp nhất, loại doanh thu đơn vị thoái vốn ở cả kỳ gốc trước khi tính tăng trưởng so sánh.\n"
            "</METHOD_CARD>"
        ),
    ),
    "oneoff_tax_and_period_boundary": AnalysisMethodCard(
        method_id="oneoff_tax_and_period_boundary",
        skill_code="C3",
        index_hint="tách khoản thu nhập/chi phí bất thường đúng kỳ phát sinh và ranh giới thuế trước khi tính lợi nhuận lõi.",
        card_body=(
            '<METHOD_CARD id="oneoff_tax_and_period_boundary" skill="C3">\n'
            "- RANH GIỚI KỲ: TUYỆT ĐỐI KHÔNG cộng/trừ chéo khoản bất thường của kỳ khác (VD lãi bán công ty con Q2 trừ vào LNST Q3) "
            "và KHÔNG chia đều theo hằng số tự đặt (như /3).\n"
            "- RANH GIỚI THUẾ: Khi loại lãi/lỗ bất thường trước thuế khỏi LNST, kiểm tra có thuế suất thực tế công bố không. "
            "Nếu thiếu thuế suất của khoản bất thường, điều chỉnh trên cùng cơ sở LNTT (PBT) hoặc nêu rõ biên độ thuế chứ không bịa thuế suất.\n"
            "</METHOD_CARD>"
        ),
    ),
    "cfo_vs_npat_quality": AnalysisMethodCard(
        method_id="cfo_vs_npat_quality",
        skill_code="C3",
        index_hint="chất lượng lợi nhuận & dòng tiền kinh doanh (CFO vs LNST, phải thu, tồn kho, trả trước người bán).",
        card_body=(
            '<METHOD_CARD id="cfo_vs_npat_quality" skill="C3">\n'
            "- CHẤT LƯỢNG DÒNG TIỀN: CFO giảm hoặc CFO << LNST KHÔNG tự động có nghĩa khách hàng trả ít tiền hơn hay bán hàng kém.\n"
            "- Kiểm tra 3 biến vốn lưu động: (1) Phải thu tăng (bán chịu nhiều hơn), (2) Tồn kho tăng (tích hàng cho cửa hàng mới/đơn hàng hay hàng ế?), "
            "(3) Phải trả/thuế/lãi vay đã chi. Đặt cạnh số ngày vòng quay và tiến độ mở rộng để phân biệt đầu tư vốn lưu động chủ động với suy giảm thu tiền.\n"
            "</METHOD_CARD>"
        ),
    ),
    "capex_cycle_and_depreciation": AnalysisMethodCard(
        method_id="capex_cycle_and_depreciation",
        skill_code="C3",
        index_hint="chu kỳ đầu tư XDCB dở dang (Capex), thời điểm ghi nhận khấu hao & vốn cần bỏ ra khi mở rộng.",
        card_body=(
            '<METHOD_CARD id="capex_cycle_and_depreciation" skill="C3">\n'
            "- CHU KỲ CAPEX & KHẤU HAO: Dự án mới đưa vào vận hành sẽ chuyển từ XDCB dở dang sang TSCĐ và bắt đầu khấu hao + ghi nhận chi phí lãi vay thay vì vốn hóa.\n"
            "- Khi so sánh hiệu quả mở rộng, đặt tăng trưởng doanh thu/lợi nhuận cạnh tổng Capex và số vốn cần tái đầu tư. "
            "Dự án mới chạy vài tháng chạy thử KHÔNG được nhân máy móc lên 4 quý nếu chưa đủ căn cứ công suất ổn định.\n"
            "</METHOD_CARD>"
        ),
    ),
    "jv_ownership_and_breakeven": AnalysisMethodCard(
        method_id="jv_ownership_and_breakeven",
        skill_code="C4",
        index_hint="ranh giới pháp nhân liên doanh (<50% phương pháp vốn chủ sở hữu) vs công ty con hợp nhất 100%.",
        card_body=(
            '<METHOD_CARD id="jv_ownership_and_breakeven" skill="C4">\n'
            "- RANH GIỚI PHÁP NHÂN: Công ty liên doanh/liên kết (<50% sở hữu) hạch toán theo phương pháp vốn chủ sở hữu: "
            "chỉ ghi nhận tỷ lệ % lợi nhuận/lỗ vào dòng Lãi/lỗ từ LDLK, KHÔNG hợp nhất doanh thu hay 100% lợi nhuận như công ty con.\n"
            "- KỶ LUẬT D1: TUYỆT ĐỐI KHÔNG tự giả định biên lợi nhuận mục tiêu (như 2,5%–4,5%) khi báo cáo không công bố. "
            "Chỉ rõ biến còn thiếu (lãi tuyệt đối, biên mục tiêu, vốn góp mở rộng), và đính chính thẳng nếu nhận định cũ xếp hạng vượt căn cứ.\n"
            "</METHOD_CARD>"
        ),
    ),
    "debt_leverage_and_coverage": AnalysisMethodCard(
        method_id="debt_leverage_and_coverage",
        skill_code="C4",
        index_hint="cơ cấu nợ vay ngắn/dài hạn, vị thế tiền ròng, chi phí lãi vay và độ nhạy lãi suất/tỷ giá.",
        card_body=(
            '<METHOD_CARD id="debt_leverage_and_coverage" skill="C4">\n'
            "- ĐÒN BẨY & THANH KHOẢN: Tách nợ vay ngắn hạn và dài hạn, đối chiếu với tiền & tương đương tiền + tiền gửi kỳ hạn (vị thế tiền ròng / nợ ròng).\n"
            "- Kiểm tra khả năng trả lãi (EBIT/EBITDA trên chi phí lãi vay) và phần lãi vay đang được vốn hóa vào XDCB dở dang. "
            "Khi đánh giá rủi ro lãi suất/tỷ giá, chỉ tính độ nhạy khi có số dư nợ/tiền hoặc cơ cấu ngoại tệ trong nguồn PIT.\n"
            "</METHOD_CARD>"
        ),
    ),
    "conditional_threshold_and_comparison": AnalysisMethodCard(
        method_id="conditional_threshold_and_comparison",
        skill_code="C5",
        index_hint="so sánh đồng nhất kỳ/mẫu số/phạm vi và tính ngưỡng điều kiện cần đạt (D1) từ đầu vào có nguồn.",
        card_body=(
            '<METHOD_CARD id="conditional_threshold_and_comparison" skill="C5">\n'
            "- ĐỒNG NHẤT SO SÁNH: Khi xếp hạng/so sánh 2 mảng hoặc 2 doanh nghiệp, xác minh cùng giai đoạn, cùng đơn vị, cùng mẫu số "
            "(lợi nhuận quy thuộc cổ đông mẹ vs hợp nhất) và cùng tư cách số (thực hiện vs kế hoạch).\n"
            "- PHÂN TÍCH ĐIỀU KIỆN (D1): Khi thiếu 1 biến đầu vào, có thể tính NGƯỠNG CẦN ĐẠT từ các đầu vào có nguồn "
            "(nêu rõ đó là điều kiện cần chứ không phải dự báo), và giữ nguyên nhãn giả định nếu nhà đầu tư tự cung cấp con số.\n"
            "</METHOD_CARD>"
        ),
    ),
}


def _fold_ascii(text: str) -> str:
    s = unicodedata.normalize("NFD", str(text or "")).replace("đ", "d").replace("Đ", "d")
    return re.sub(r"\s+", " ", s.encode("ascii", "ignore").decode("ascii").lower()).strip()


def load_method_card(method_id: str) -> str:
    card = SKILL_CATALOG.get(str(method_id or "").strip())
    if card is None:
        valid = ", ".join(SKILL_CATALOG.keys())
        return f"STATUS=NOT_FOUND: Không tìm thấy method_id='{method_id}'. Danh sách hợp lệ: {valid}"
    return card.card_body


def render_skill_index_prompt() -> str:
    lines = ["KHO THẺ KỸ NĂNG NHÓM C (chỉ gọi `load_analysis_method` khi thật sự gặp đúng bài toán):"]
    for cid, card in SKILL_CATALOG.items():
        lines.append(f"- `{cid}` ({card.skill_code}): {card.index_hint}")
    return "\n".join(lines)


def route_high_confidence_method_zero_token(
    *,
    query: str,
    on_desk_vars: Mapping[str, float] | None = None,
    on_desk_text: str = "",
) -> str | None:
    """Conservative 0-token Pre-Router: returns at most 1 method_id ONLY on 100%-unambiguous structural signals.

    Per Experiment E2, a wrong-topic method card degrades accuracy, so whenever unsure return `None`
    and let the Unified Adaptive Brain pull the exact card mid-turn via `load_analysis_method`.
    """
    q = _fold_ascii(query)
    desk = _fold_ascii(on_desk_text)
    vars_map = on_desk_vars or {}

    # 1. Growth contribution vs revenue share (e.g., HPG S2: "ty trong ... thap ... phan lon muc tang")
    if (
        ("ty trong" in q or "ti trong" in q)
        and any(k in q for k in ("muc tang", "tang truong", "dong gop", "phan lon"))
        and not any(k in q for k in ("bien gop", "bien loi nhuan", "mix shift", "noi tai tung mang"))
    ):
        return "growth_contribution_vs_share"

    # 2. Mix-shift gross/operating margin trap (e.g., S4: margin + segment share change)
    if (
        any(k in q for k in ("bien gop", "bien loi nhuan", "gross margin"))
        and any(k in q for k in ("ty trong", "ti trong", "co cau", "mix shift"))
    ):
        return "mix_shift_margin"

    # 3. JV / equity-method ownership < 50% compared against consolidated subsidiary profit (e.g., MWG EraBlue S5)
    has_jv_stake_var = any(
        ("stake" in k.lower() or "jv" in k.lower() or "ownership" in k.lower()) and 0.0 < float(v) < 0.50
        for k, v in vars_map.items()
        if isinstance(v, (int, float))
    )
    if (has_jv_stake_var or ("lien doanh" in desk and "45%" in desk)) and any(
        k in q for k in ("loi nhuan", "dong luc", "dong gop", "lien doanh", "erablue")
    ):
        return "jv_ownership_and_breakeven"

    # 4. Organic vs M&A acquisition bridge
    if any(k in q for k in ("m&a", "thau tom", "mua lai", "hop nhat moi", "tang truong noi tai", "organic")) and any(
        k in desk for k in ("m&a", "thau tom", "cong ty con moi mua", "hop nhat kinh doanh")
    ):
        return "organic_vs_acquisition_bridge"

    # 5. One-off gain / period & tax boundary
    if any(k in q for k in ("bat thuong", "chuyen nhuong", "ban cong ty con", "ban tai san", "loi nhuan loi", "one-off")):
        return "oneoff_tax_and_period_boundary"

    return None
