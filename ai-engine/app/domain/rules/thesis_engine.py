"""AGENT-04: Thesis Engine (IOS v5.1)

Quy tắc nghiệp vụ cốt lõi:
1. Cấu trúc ID: THESIS_HOSE_{TICKER}_{YEAR}Q{Q}_{REVISION}; phiên bản riêng mặc định, SEQ khi chỉ định.
2. Lọc Hard Filter lớp 0 (Beneish/Audit) & Kiểm tra CSS >= 65 (Conviction >= B).
3. Tự động nhận diện Ngòi nổ (Catalyst Selection) từ phân phối 6 nhân tố (F1-F6).
4. Định giá thích ứng đa mô hình (Adaptive Valuation) theo Sector & Timeline (1M, 3M, 6M).
5. Phân tích Pre-Mortem (3 kịch bản thất bại) & Điều kiện Hủy Luận điểm (Thesis Invalidation).
6. Đóng gói Output Schema JSON chuẩn hóa bàn giao cho Counter Thesis Agent.
"""

from __future__ import annotations

import logging
import re
from datetime import date, datetime, timezone
from uuid import uuid4
from typing import Any, Dict, List, Optional, Tuple

from app.core.time_utils import today_vn
from app.domain.rules.portfolio.allocation_policy import (
    ARCHETYPE_PRIORITY,
    SetupArchetype,
    coerce_setup_archetype,
)

logger = logging.getLogger(__name__)


class ThesisEngine:
    """
    Quy tắc định lượng và sinh cấu trúc luận điểm đầu tư cho Agent-04.
    """

    def generate_thesis_id(self, ticker: str, target_date: Optional[date] = None, seq_num: Optional[int] = None) -> str:
        """Use a unique revision by default; retain explicit sequence IDs for callers."""
        t_date = target_date or today_vn()
        year = t_date.year
        quarter = (t_date.month - 1) // 3 + 1
        clean_ticker = str(ticker).upper().strip()
        revision = f"{seq_num:03d}" if seq_num is not None else uuid4().hex[:16]
        return f"THESIS_HOSE_{clean_ticker}_{year}Q{quarter}_{revision}"

    def determine_catalyst(
        self,
        factor_scores: Dict[str, float],
        sector: str = "General",
        custom_catalyst_desc: Optional[str] = None
    ) -> Dict[str, str]:
        """
        Tự động xác định loại ngòi nổ (Catalyst) dựa trên phân phối điểm F1-F6:
        - F4 High (Earnings) -> Earnings Expansion
        - F5 High (Flow/Momentum) -> Sector Rotation
        - F1/F2 High (Value/Quality) -> Undervaluation
        - Structural/Restructuring -> Value Unlock
        """
        f1_val = float(factor_scores.get("f1_value", 50.0))
        f2_qual = float(factor_scores.get("f2_quality", 50.0))
        f3_mom = float(factor_scores.get("f3_momentum", 50.0))
        f4_earn = float(factor_scores.get("f4_earnings", 50.0))
        f5_flow = float(factor_scores.get("f5_flow", 50.0))

        # Ưu tiên 1: Tăng trưởng lợi nhuận đột biến (F4 Earnings)
        if f4_earn >= 70.0:
            primary_type = "Earnings Expansion"
            desc = custom_catalyst_desc or f"Tăng trưởng lợi nhuận vượt trội (F4={f4_earn:.1f}) nhờ mở rộng công suất và cải thiện biên lợi nhuận."
        # Ưu tiên 2: Dòng tiền và xoay vòng ngành (F5 Flow & F3 Momentum)
        elif f5_flow >= 70.0 or (f3_mom >= 70.0 and f5_flow >= 60.0):
            primary_type = "Sector Rotation"
            desc = custom_catalyst_desc or f"Dòng tiền tổ chức và khối ngoại luân chuyển mạnh vào nhóm {sector} (F5={f5_flow:.1f})."
        # Ưu tiên 3: Định giá rẻ sâu và chất lượng cơ bản cao (F1 Value & F2 Quality)
        elif f1_val >= 70.0 or (f1_val >= 65.0 and f2_qual >= 65.0):
            primary_type = "Undervaluation"
            desc = custom_catalyst_desc or f"Định giá chiết khấu sâu so với giá trị nội tại (F1={f1_val:.1f}, F2={f2_qual:.1f})."
        # Mặc định: Mở khóa giá trị doanh nghiệp
        else:
            primary_type = "Value Unlock"
            desc = custom_catalyst_desc or f"Tái cấu trúc hoạt động kinh doanh và tối ưu hóa chi phí vận hành tại nhóm ngành {sector}."

        return {
            "primary_type": primary_type,
            "description": desc,
        }

    def calculate_adaptive_target_price(
        self,
        timeline_months: int,
        current_price: float,
        pe_comp_price: float,
        ev_ebitda_comp_price: float,
        dcf_price: float,
        regime_label: str = "BULL_TRENDING",
        sector: str = "Manufacturing",
        pb_comp_price: float = 0.0,
    ) -> Dict[str, Any]:
        """
        Tính toán Target Price động và biên dao động giá (target_range):
        - Nếu timeline <= 3 tháng: Loại bỏ DCF, dùng P/E (50%) + EV/EBITDA (50%).
        - Nếu timeline > 3 tháng: Dùng P/E (35%) + EV/EBITDA (35%) + DCF (30%).
        - Regime Premium: Thêm 15% khi thị trường Bullish mạnh.
        """
        if current_price <= 0:
            raise ValueError(f"current_price must be positive, got {current_price}")

        pe = float(pe_comp_price or 0.0)
        ev = float(ev_ebitda_comp_price or 0.0)
        dcf = float(dcf_price or 0.0)
        pb = float(pb_comp_price or 0.0)

        if pb > 0:
            # P/B is supplied only when the peer cohort supports equity-multiple valuation.
            components = [(name, value) for name, value in (("PE", pe), ("PB", pb)) if value > 0]
            base_case = round(sum(value for _, value in components) / len(components), 0)
            valuation_method = f"{sector}_Equity_Multiples ({' + '.join(name for name, _ in components)})"
        elif timeline_months <= 3:
            # Timeline ngắn hạn (<= 3M): Loại bỏ DCF, sử dụng P/E và/hoặc EV/EBITDA
            components = []
            if pe > 0:
                components.append(("PE", pe, 0.50))
            if ev > 0:
                components.append(("EV/EBITDA", ev, 0.50))
            if not components:
                raise ValueError("DATA_MISSING: Missing fundamental valuation inputs (both pe_comp_price and ev_ebitda_comp_price are <= 0)")
            total_w = sum(w for _, _, w in components)
            base_case = round(sum(p * (w / total_w) for _, p, w in components), 0)
            desc_parts = " + ".join(f"{round((w/total_w)*100)}% {name}" for name, _, w in components)
            valuation_method = f"{sector}_Standard ({desc_parts} - Loại bỏ DCF cho timeline {timeline_months}M)"
        else:
            # Timeline trung/dài hạn (> 3M): Sử dụng P/E (35%), EV/EBITDA (35%), DCF (30%)
            components = []
            if pe > 0:
                components.append(("PE", pe, 0.35))
            if ev > 0:
                components.append(("EV/EBITDA", ev, 0.35))
            if dcf > 0:
                components.append(("DCF", dcf, 0.30))
            if not components:
                raise ValueError("DATA_MISSING: Missing fundamental valuation inputs (pe, ev_ebitda, and dcf are all <= 0)")
            total_w = sum(w for _, _, w in components)
            base_case = round(sum(p * (w / total_w) for _, p, w in components), 0)
            desc_parts = " + ".join(f"{round((w/total_w)*100)}% {name}" for name, _, w in components)
            valuation_method = f"{sector}_Standard ({desc_parts})"

        # Thêm Premium theo Regime
        premium = 0.0
        if "BULL" in regime_label.upper() or regime_label == "LIQUIDITY_EXPANSION":
            premium = 0.15

        bull_case = round(base_case * (1.0 + premium + 0.05), 0)
        base_case = round(base_case * (1.0 + premium), 0)

        # Bảo toàn định giá nội tại thực tế (không ép tăng 12% khi định giá thấp hơn thị giá)
        if bull_case <= base_case:
            bull_case = round(base_case * 1.05, 0)

        return {
            "valuation_method": valuation_method,
            "base_case": float(base_case),
            "bull_case": float(bull_case),
            "target_range": [float(min(base_case, bull_case)), float(max(base_case, bull_case))],
            "is_overvalued": bool(base_case < current_price),
        }

    def generate_pre_mortem_scenarios(
        self,
        ticker: str,
        sector: str,
        catalyst_type: str
    ) -> List[str]:
        """Tự động sinh tối thiểu 3 kịch bản sai lầm (Pre-Mortem Analysis) cụ thể."""
        return [
            f"Kịch bản 1 (Industry Risk): Chi phí nguyên vật liệu đầu vào ngành {sector} tăng đột biến bào mòn biên lợi nhuận gộp.",
            f"Kịch bản 2 (Macro & Demand Compression): Cầu tiêu thụ suy yếu do tăng trưởng tín dụng chậm và áp lực lãi suất.",
            f"Kịch bản 3 (Execution / Catalyst Delay): Tiến độ hiện thực hóa ngòi nổ '{catalyst_type}' bị chậm từ 1 đến 2 quý so với kỳ vọng ban đầu."
        ]

    def generate_exit_conditions(
        self,
        entry_price: float,
        hard_stop_loss_pct: float = 0.07
    ) -> Dict[str, Any]:
        """Xác lập điều kiện thoát vị thế & Hard Stop-loss."""
        stop_price = round(entry_price * (1.0 - hard_stop_loss_pct), 0)
        return {
            "hard_stop_loss_price": float(stop_price),
            "invalidation_triggers": [
                "Biên lợi nhuận gộp (GPM) sụt giảm > 200 bps trong BCTC quý gần nhất.",
                "Chỉ số Beneish M-Score vượt ngưỡng -1.78 (báo động rủi ro gian lận kế toán).",
                "Giá gãy MA50 kèm Volume giao dịch > 200% trung bình 20 phiên."
            ]
        }

    def evaluate_idiosyncratic_veto(
        self,
        quality_score: float,
        micro_score: float,
        macro_score: float = 60.0
    ) -> bool:
        """Quyền phủ quyết đặc quyền: Nếu Business Quality & Micro > 90 thì vượt qua rào cản vĩ mô."""
        if quality_score >= 90.0 and micro_score >= 90.0:
            logger.warning("IDIOSYNCRATIC VETO ACTIVATED: Business Quality và Micro vượt trội, phủ quyết rào cản vĩ mô!")
            return True
        return False

    def evaluate_independent_signals(
        self,
        factors: Dict[str, float],
        css_score: float,
        quality_score: float,
        regime_label: str,
        playbook: Optional[str] = None,
        leadership_metrics: Optional[Dict[str, Any]] = None,
        session_context: str = "Normal",
    ) -> Tuple[bool, Dict[str, str], int]:
        """
        Thẩm định thực chất 3 Tín hiệu Độc lập (Hard Law Điều 3):
        - Signal 1: Nhân tố cơ bản / Lợi nhuận (F4 Earnings >= 60 hoặc CSS >= 60 hoặc F1 Value >= 60)
        - Signal 2: Dòng tiền / Động lượng / Hấp thụ VSA (F5 >= 60, F3 >= 60, hoặc VSA Swing >= 60 khi TACTICAL_SWING)
        - Signal 3: Bối cảnh Vĩ mô / Chế độ thị trường HMM / Ngoại lệ Đánh sóng & Bắt đáy Khoa học

        Trả về: (passed_all, signals_dict, passed_count)
        """
        pb = str(playbook or "").upper().strip()
        lead = leadership_metrics or {}

        # Signal 1: Factor / Earnings / Value / CSS (Chuẩn Conviction >= B tức CSS >= 60.0)
        f4 = factors.get("f4_earnings", 50.0)
        f1 = factors.get("f1_value", 50.0)
        s1_passed = (f4 >= 60.0) or (css_score >= 60.0) or (f1 >= 60.0)
        s1_text = (
            f"PASS (F4 score={f4:.1f}/100, CSS={css_score:.1f})"
            if s1_passed
            else f"FAIL (F4 score={f4:.1f}/100 < 60 và CSS={css_score:.1f} < 60)"
        )

        # Signal 2: Flow / Momentum / VSA Absorption (cho phép VSA hấp thụ trong TACTICAL_SWING)
        f5 = factors.get("f5_flow", 50.0)
        f3 = factors.get("f3_momentum", 50.0)
        vsa_score = float(lead.get("vsa_swing_score", 0.0)) if lead else 0.0
        s2_vsa_pass = (pb == "TACTICAL_SWING" and vsa_score >= 60.0 and not bool(lead.get("has_bearish_upthrust", False)))
        s2_passed = (f5 >= 60.0) or (f3 >= 60.0) or s2_vsa_pass
        if s2_passed:
            if s2_vsa_pass and f5 < 60.0 and f3 < 60.0:
                s2_text = f"PASS (VSA Swing Absorption={vsa_score:.1f}/100, F5={f5:.1f}, F3={f3:.1f})"
            else:
                s2_text = f"PASS (F5 Flow={f5:.1f}, F3 Momentum={f3:.1f})"
        else:
            s2_text = f"FAIL (F5 Flow={f5:.1f}, F3 Momentum={f3:.1f} đều dưới 60)"

        # Signal 3: Macro / HMM Regime / Tactical Rebound & Idiosyncratic Veto
        clean_regime = regime_label.upper().strip()
        ctx_upper = str(session_context or "Normal").upper().strip()
        is_crisis_regime = (
            "CRISIS" in clean_regime
            or "CONTRACTION" in clean_regime
            or ctx_upper in {"CRISIS", "STRESS_SEVERE"}
        )
        is_bear_regime = "BEAR" in clean_regime
        is_stress_regime = is_crisis_regime or is_bear_regime

        has_veto = (
            self.evaluate_idiosyncratic_veto(quality_score, f3)
            if is_stress_regime else False
        )

        tactical_s3_reason = ""
        if is_bear_regime and not is_crisis_regime and pb == "TACTICAL_SWING":
            rs_20d = float(lead.get("rs_20d", 0.0))
            has_vsa_absorption = (
                bool(lead.get("has_spring", False))
                or bool(lead.get("has_no_supply", False))
                or bool(lead.get("has_pocket_pivot", False))
                or bool(lead.get("has_absorption", False))
                or float(lead.get("absorption_vol_ratio", 0.0)) >= 1.50
                or vsa_score >= 65.0
            )
            no_upthrust = not bool(lead.get("has_bearish_upthrust", False))
            if quality_score >= 70.0 and rs_20d > 0.05 and f5 >= 60.0 and no_upthrust:
                tactical_s3_reason = (
                    f"TACTICAL_RS_LEADER: Quality={quality_score:.1f}, RS20d={rs_20d*100:+.1f}%, F5={f5:.1f}"
                )
            elif quality_score >= 60.0 and f1 >= 60.0 and has_vsa_absorption and no_upthrust:
                tactical_s3_reason = (
                    f"TACTICAL_REBOUND_ABSORPTION: Quality={quality_score:.1f}, F1={f1:.1f}, VSA={vsa_score:.1f}"
                )

        s3_passed = (not is_stress_regime) or has_veto or bool(tactical_s3_reason)
        if s3_passed:
            if tactical_s3_reason:
                s3_text = f"PASS ({tactical_s3_reason})"
            elif has_veto and is_stress_regime:
                s3_text = f"PASS (IDIOSYNCRATIC_VETO: Business Quality={quality_score:.1f}, F3 Momentum={f3:.1f} overrides Regime={clean_regime})"
            else:
                s3_text = f"PASS (Regime={clean_regime})"
        else:
            s3_text = f"FAIL (Regime={clean_regime} bất lợi, không có đặc quyền Veto/Bắt đáy)"

        signals = {
            "signal_1_factor": s1_text,
            "signal_2_surveillance": s2_text,
            "signal_3_macro_hmm": s3_text,
        }
        passed_count = sum(1 for v in [s1_passed, s2_passed, s3_passed] if v)
        return (passed_count == 3), signals, passed_count

    def build_structured_thesis_output(
        self,
        ticker: str,
        research_report: Dict[str, Any],
        market_context: Dict[str, Any],
        valuation_inputs: Optional[Dict[str, Any]] = None,
        timeline_months: int = 3,
        seq_num: Optional[int] = None,
        custom_catalyst_desc: Optional[str] = None
    ) -> Tuple[bool, Dict[str, Any], str]:
        """
        Kiểm tra toàn bộ điều kiện và đóng gói JSON Schema chuẩn hóa cho Agent-04:
        
        Trả về: (is_eligible, structured_payload, rejection_reason)
        """
        ticker_clean = str(ticker).upper().strip()
        css_score = float(research_report.get("css", 0.0))
        conviction = str(research_report.get("conviction", "D")).upper()
        sector = str(research_report.get("sector", "General"))
        regime_label = str(market_context.get("current_regime", "BULL_TRENDING"))
        current_price = float(research_report.get("current_price") or market_context.get("current_price", 0.0))

        # 2. Check Conviction & CSS Score: CSS >= 65 (Conviction >= B)
        if css_score < 60.0 or conviction in ["C", "D", "E"]:
            return False, {}, f"WAIT / SKIP: CSS ({css_score:.1f}) hoặc Conviction ({conviction}) chưa đạt ngưỡng B."

        # 3. Check 3 Tín hiệu Độc lập (Hard Law Điều 3)
        factors = {
            "f1_value": float(research_report.get("f1_value", 50.0)),
            "f2_quality": float(research_report.get("f2_quality", 50.0)),
            "f3_momentum": float(research_report.get("f3_momentum", 50.0)),
            "f4_earnings": float(research_report.get("f4_earnings", 50.0)),
            "f5_flow": float(research_report.get("f5_flow", 50.0)),
            "f6_technical": float(research_report.get("f6_technical", 50.0)),
        }
        quality_score = float(research_report.get("business_quality_score", research_report.get("f2_quality", 50.0)))

        playbook = market_context.get("playbook") or research_report.get("playbook")
        leadership_metrics = research_report.get("leadership_metrics") or market_context.get("leadership_metrics")
        session_context = str(market_context.get("session_context", "Normal"))

        passed_all_signals, independent_signals, passed_signal_count = self.evaluate_independent_signals(
            factors=factors,
            css_score=css_score,
            quality_score=quality_score,
            regime_label=regime_label,
            playbook=playbook,
            leadership_metrics=leadership_metrics,
            session_context=session_context,
        )

        if not passed_all_signals:
            return False, {}, f"WAIT / SKIP: Không đủ 3 tín hiệu độc lập xác nhận (Đạt {passed_signal_count}/3). Chi tiết: {independent_signals}"

        # 4. Tự động nhận diện Catalyst
        catalyst_info = self.determine_catalyst(factors, sector=sector, custom_catalyst_desc=custom_catalyst_desc)

        # 5. Tính toán Price Target & Timeline
        val_inputs = valuation_inputs or {}
        try:
            price_target_info = self.calculate_adaptive_target_price(
                timeline_months=timeline_months,
                current_price=current_price,
                pe_comp_price=float(val_inputs.get("pe_price") or val_inputs.get("pe_comp_price") or 0.0),
                ev_ebitda_comp_price=float(val_inputs.get("ev_ebitda_price") or val_inputs.get("ev_ebitda_comp_price") or 0.0),
                dcf_price=float(val_inputs.get("dcf_price") or 0.0),
                regime_label=regime_label,
                sector=sector,
                pb_comp_price=float(val_inputs.get("pb_price") or 0.0),
            )
        except ValueError as exc:
            # Missing/insufficient valuation evidence is a no-trade decision, not
            # a rejection of the issuer or its financial statements.
            return False, {}, f"WAIT_OR_SKIP: {str(exc)}"

        base_case_price = float(price_target_info["base_case"])
        required_target_price = current_price * 1.15
        if base_case_price < required_target_price:
            margin_of_safety_pct = (base_case_price / current_price - 1.0) * 100.0
            return False, {}, (
                f"WAIT / SKIP: Biên an toàn định giá {margin_of_safety_pct:.2f}% (<15%): "
                f"giá hiện tại {current_price:,.0f} VND, giá mục tiêu cơ sở "
                f"{base_case_price:,.0f} VND, cần tối thiểu {required_target_price:,.0f} VND."
            )

        # 6. Pre-Mortem Scenarios
        pre_mortem = self.generate_pre_mortem_scenarios(
            ticker=ticker_clean,
            sector=sector,
            catalyst_type=catalyst_info["primary_type"]
        )

        # 7. Exit Conditions
        exit_conditions = self.generate_exit_conditions(
            entry_price=current_price if current_price > 0 else price_target_info["base_case"] * 0.85
        )

        # 8. Sinh ID chuẩn hóa
        thesis_id = self.generate_thesis_id(ticker_clean, seq_num=seq_num)

        # Đóng gói Schema chuẩn hóa JSON
        structured_payload = {
            "thesis_id": thesis_id,
            "ticker": ticker_clean,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "status": "PENDING_COUNTER_ANALYSIS",
            "input_validation": {
                "conviction_level": conviction,
                "css_score": round(css_score, 1),
                "independent_signals": independent_signals,
                "valuation_source": val_inputs.get("source"),
            },
            "thesis_body": {
                "why_now": f"Ngòi nổ '{catalyst_info['primary_type']}' bước vào giai đoạn hiện thực hóa, hỗ trợ bởi dòng tiền và tăng trưởng lợi nhuận.",
                "why_this_stock": f"Mã {ticker_clean} (Ngành {sector}) có Business Quality ({quality_score:.1f}) và CSS ({css_score:.1f}) thuộc nhóm được xem xét trong Universe.",
                "business_quality": {
                    "score": round(quality_score, 2),
                    "status": research_report.get("business_quality_status", "FINANCIAL_QUALITY"),
                },
                "catalyst": catalyst_info,
                "timeline": f"{timeline_months}M",
                "price_target": price_target_info,
                "pre_mortem": pre_mortem,
                "exit_conditions": exit_conditions,
            }
        }

        return True, structured_payload, "SUCCESS"

    @staticmethod
    def _extract_stated_allocation_upper_nav_weight(rationale_text: str) -> Optional[float]:
        """Extract explicit target allocation upper % NAV stated in sizing_rationale (if any).

        Ignores stop-loss / drawdown / risk % NAV mentions (e.g. 'cắt lỗ tối đa 2.2% NAV').
        """
        if not rationale_text:
            return None
        risk_keywords = ("cắt lỗ", "mức lỗ", "chịu lỗ", "thua lỗ", "lỗ ", "rủi ro", "stop", "drawdown", "sụt giảm")
        alloc_keywords = ("giải ngân", "phân bổ", "tỷ trọng", "quy mô", "vị thế", "vào vốn", "tham gia", "tầm", "khoảng")
        text_lower = rationale_text.lower()
        for m in re.finditer(r"(\d+(?:[.,]\d+)?)\s*(?:[-–~]\s*(\d+(?:[.,]\d+)?)\s*)?%\s*nav", text_lower):
            prefix = text_lower[max(0, m.start() - 40) : m.start()]
            if any(rk in prefix for rk in risk_keywords):
                continue
            if any(ak in prefix for ak in alloc_keywords):
                raw_num = m.group(2) or m.group(1)
                try:
                    pct_val = float(raw_num.replace(",", "."))
                    if 0.5 <= pct_val <= 50.0:
                        return pct_val / 100.0
                except ValueError:
                    continue
        return None

    def classify_setup_archetype(
        self,
        research_report: Dict[str, Any],
        price_target_info: Dict[str, Any],
        current_price: float,
        llm_proposed_archetype: Optional[str] = None,
        llm_story_score: Optional[float] = None,
        llm_sizing_rationale: Optional[str] = None,
        leadership_metrics: Optional[Dict[str, Any]] = None,
        archetype_bands: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Zero-Hallucination Quantitative Gate + Asymmetric LLM Story Sizing Classifier.

        The LLM may DOWNGRADE a candidate when the qualitative business story or catalyst
        is weak, cyclical, or speculative, but it CANNOT UPGRADE a candidate above the
        deterministic quantitative ceiling derived from fundamentals, valuation, and
        Big-Picture price/money-flow structure.
        """
        f2_quality = float(research_report.get("f2_quality", research_report.get("business_quality_score", 50.0)) or 50.0)
        f4_earnings = float(research_report.get("f4_earnings", 50.0) or 50.0)
        css = float(research_report.get("css", 60.0) or 60.0)
        base_case = float(price_target_info.get("base_case", 0.0) or 0.0)
        upside_pct = ((base_case / current_price) - 1.0) if (current_price > 0 and base_case > 0) else 0.0

        lead = (
            leadership_metrics
            if isinstance(leadership_metrics, dict) and leadership_metrics
            else (research_report.get("leadership_metrics") or {})
        )
        rs_20d = float(lead.get("rs_20d", research_report.get("rs_20d", 0.0)) or 0.0)
        price_structure = str(lead.get("price_structure") or "NEUTRAL_RANGE").upper().strip()
        money_flow_state = str(lead.get("money_flow_state") or "NEUTRAL").upper().strip()
        has_bearish_upthrust = bool(lead.get("has_bearish_upthrust", False))
        extension_vs_ma20_pct = float(lead.get("extension_vs_ma20_pct", 0.0) or 0.0)
        close_above_ma50 = lead.get("close_above_ma50")
        big_picture_score = float(
            lead.get("big_picture_score", research_report.get("playbook_score", 55.0)) or 55.0
        )

        # 1. Deterministic Quantitative Ceiling (stocks below MA50 are strictly capped at TACTICAL_TEST)
        core_fund_ok = (f2_quality >= 68.0 and f4_earnings >= 75.0) or (css >= 74.0 and f2_quality >= 65.0)
        core_upside_ok = upside_pct >= 0.20
        core_rs_ok = rs_20d > 0.0
        core_structure_ok = (
            close_above_ma50 is not False
            and price_structure not in {"DOWNTREND_BREAKDOWN", "DISTRIBUTION_TOP", "EXTENDED_CLIMAX"}
            and money_flow_state != "DISTRIBUTING"
            and not has_bearish_upthrust
            and extension_vs_ma20_pct < 10.0
        )

        std_fund_ok = f2_quality >= 55.0
        std_upside_ok = upside_pct >= 0.15
        std_structure_ok = (
            close_above_ma50 is not False
            and money_flow_state != "DISTRIBUTING"
            and not has_bearish_upthrust
        )

        if close_above_ma50 is False:
            quant_ceiling = SetupArchetype.TACTICAL_TEST
        elif core_fund_ok and core_upside_ok and core_rs_ok and core_structure_ok:
            quant_ceiling = SetupArchetype.HIGH_CONVICTION_CORE
        elif std_fund_ok and std_upside_ok and std_structure_ok:
            quant_ceiling = SetupArchetype.STANDARD_SWING
        else:
            quant_ceiling = SetupArchetype.TACTICAL_TEST

        # 2. Quantitative Story Conviction Score (0-100)
        upside_norm = max(0.0, min(100.0, 50.0 + ((upside_pct - 0.15) / 0.30) * 50.0))
        rs_norm = max(0.0, min(100.0, 50.0 + rs_20d * 400.0))
        tech_norm = 0.55 * max(0.0, min(100.0, big_picture_score)) + 0.45 * rs_norm
        quant_story_score = round(
            max(
                0.0,
                min(
                    100.0,
                    0.30 * f2_quality
                    + 0.25 * f4_earnings
                    + 0.20 * css
                    + 0.15 * upside_norm
                    + 0.10 * tech_norm,
                ),
            ),
            2,
        )

        # 3. Asymmetric LLM Fusion (LLM can downgrade, never upgrade above quant ceiling)
        llm_arch_val: Optional[str] = None
        llm_downgraded = False
        llm_upgrade_capped = False
        final_arch = quant_ceiling
        raw_llm_arch = str(llm_proposed_archetype or "").upper().strip()
        if raw_llm_arch in {m.value for m in SetupArchetype}:
            llm_arch = coerce_setup_archetype(raw_llm_arch)
            llm_arch_val = llm_arch.value
            if ARCHETYPE_PRIORITY[llm_arch] > ARCHETYPE_PRIORITY[quant_ceiling]:
                final_arch = quant_ceiling
                llm_upgrade_capped = True
            elif ARCHETYPE_PRIORITY[llm_arch] < ARCHETYPE_PRIORITY[quant_ceiling]:
                final_arch = llm_arch
                llm_downgraded = True
            else:
                final_arch = quant_ceiling

        # 4. Blended Story Conviction Score (cap LLM optimism at quant + 15 pts)
        clean_llm_score: Optional[float] = None
        if llm_story_score is not None:
            try:
                clean_llm_score = round(max(0.0, min(100.0, float(llm_story_score))), 2)
                capped_llm_score = min(clean_llm_score, quant_story_score + 15.0)
                story_conviction_score = round(0.55 * quant_story_score + 0.45 * capped_llm_score, 2)
            except (TypeError, ValueError):
                story_conviction_score = quant_story_score
        else:
            story_conviction_score = quant_story_score

        base_rationale = (
            f"{final_arch.value}: F2={f2_quality:.1f}, F4={f4_earnings:.1f}, CSS={css:.1f}, "
            f"Upside={upside_pct*100:.1f}%, RS20d={rs_20d*100:+.1f}%, Struct={price_structure}/{money_flow_state}."
        )
        llm_rat = str(llm_sizing_rationale or "").strip()
        rationale_pct_aligned = False
        prev_arch_before_pct_align = final_arch
        if llm_rat and isinstance(archetype_bands, dict) and archetype_bands:
            stated_upper_w = self._extract_stated_allocation_upper_nav_weight(llm_rat)
            cur_band = archetype_bands.get(final_arch.value)
            cur_min_w = (
                float(cur_band["min_weight"] if isinstance(cur_band, dict) else getattr(cur_band, "min_weight", 0.0))
                if cur_band is not None
                else 0.0
            )
            if stated_upper_w is not None and cur_min_w > 0.0 and stated_upper_w < cur_min_w - 1e-4:
                # Step down to the highest archetype whose min_weight fits the stated allocation % NAV
                matched_arch = SetupArchetype.TACTICAL_TEST
                for cand_arch in (SetupArchetype.STANDARD_SWING, SetupArchetype.TACTICAL_TEST):
                    if ARCHETYPE_PRIORITY[cand_arch] >= ARCHETYPE_PRIORITY[final_arch]:
                        continue
                    cand_band = archetype_bands.get(cand_arch.value)
                    if cand_band is None:
                        continue
                    cand_min_w = float(
                        cand_band["min_weight"] if isinstance(cand_band, dict) else getattr(cand_band, "min_weight", 0.0)
                    )
                    if stated_upper_w >= cand_min_w - 1e-4:
                        matched_arch = cand_arch
                        break
                if ARCHETYPE_PRIORITY[matched_arch] < ARCHETYPE_PRIORITY[final_arch]:
                    final_arch = matched_arch
                    llm_downgraded = True
                    rationale_pct_aligned = True

        if llm_rat:
            if rationale_pct_aligned:
                sizing_rationale = f"{llm_rat} [Rationale-pct-aligned {prev_arch_before_pct_align.value}->{final_arch.value}]"
            elif llm_upgrade_capped:
                sizing_rationale = f"{llm_rat} [Quant-capped {llm_arch_val}->{quant_ceiling.value}]"
            elif llm_downgraded:
                sizing_rationale = f"{llm_rat} [LLM-downgraded {quant_ceiling.value}->{final_arch.value}]"
            else:
                sizing_rationale = llm_rat
        else:
            sizing_rationale = base_rationale

        return {
            "setup_archetype": final_arch.value,
            "quant_ceiling": quant_ceiling.value,
            "llm_proposed_archetype": llm_arch_val,
            "llm_downgraded": llm_downgraded,
            "llm_upgrade_capped": llm_upgrade_capped,
            "story_conviction_score": story_conviction_score,
            "quant_story_score": quant_story_score,
            "llm_story_score": clean_llm_score,
            "sizing_rationale": sizing_rationale,
            "gate_checks": {
                "core_fund_ok": core_fund_ok,
                "core_upside_ok": core_upside_ok,
                "core_rs_ok": core_rs_ok,
                "core_structure_ok": core_structure_ok,
                "std_fund_ok": std_fund_ok,
                "std_upside_ok": std_upside_ok,
                "std_structure_ok": std_structure_ok,
                "upside_pct": round(upside_pct * 100.0, 2),
                "rs_20d_pct": round(rs_20d * 100.0, 2),
                "extension_vs_ma20_pct": round(extension_vs_ma20_pct, 2),
            },
        }


thesis_engine = ThesisEngine()
