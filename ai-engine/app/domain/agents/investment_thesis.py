"""AGENT-04: Investment Thesis Agent (IOS v5.1)

Chức năng:
- Xây dựng luận điểm đầu tư có cấu trúc (Investment Thesis) cho các mã có Conviction >= B (CSS >= 60-65).
- Tự động lọc Hard Filter Lớp 0 (Beneish/Audit) -> REJECT ngay.
- Tự động nhận diện Ngòi nổ Catalyst từ 6 nhóm Factor Score (F1-F6).
- Tính toán Target Price thích ứng đa mô hình (loại bỏ DCF cho timeline <= 3 tháng).
- Xác lập bắt buộc tối thiểu 3 tín hiệu độc lập, 3 kịch bản Pre-Mortem và điều kiện hủy luận điểm Invalidation.
- Đóng gói Output Schema JSON chuẩn hóa bàn giao cho Counter Thesis Agent (Agent-05).
- Bảng nghiệp vụ quản lý: investment_theses
- Bảng log audit: log_investment_thesis
"""

from __future__ import annotations

import logging
from datetime import date
from typing import Any, Dict, List, Optional

from app.core.base_agent import BaseAgent
from app.core.time_utils import today_vn
from app.domain.repositories.financial_repository import FinancialRepository
from app.domain.rules.portfolio.allocation_policy import resolve_portfolio_policy
from app.domain.rules.thesis_engine import ThesisEngine
from app.domain.rules.catalyst_validator import CatalystValidator

logger = logging.getLogger(__name__)


class InvestmentThesisAgent(BaseAgent):
    """
    AGENT-04: Chuyên viên Xây dựng Luận điểm Đầu tư.
    Trả lời 3 câu hỏi cốt tử: Tại sao bây giờ? Tại sao cổ phiếu này? Tôi có thể sai như thế nào?
    """

    def __init__(self, llm_client: Optional[Any] = None):
        super().__init__(
            agent_name="investment_thesis",
            state_tables=["investment_theses"],
            log_table="log_investment_thesis",
            enabled=True,
        )
        self.thesis_engine = ThesisEngine()
        self.catalyst_validator = CatalystValidator()
        if llm_client is None:
            try:
                from app.infrastructure.llm.client import get_unified_llm_client
                llm_client = get_unified_llm_client()
            except Exception as e_llm:
                logger.warning(
                    "[InvestmentThesisAgent] LLM client initialization failed (%s): %r; narrative will use baseline.",
                    type(e_llm).__name__, e_llm,
                )
                llm_client = None
        try:
            from app.domain.rules.thesis_synthesizer import ThesisSynthesizer
            self.thesis_synthesizer = ThesisSynthesizer(llm_client=llm_client)
        except Exception as e_syn:
            logger.warning(
                "[InvestmentThesisAgent] ThesisSynthesizer initialization failed (%s): %r; narrative will be omitted.",
                type(e_syn).__name__, e_syn,
            )
            self.thesis_synthesizer = None

    async def process(self, event_data: Dict[str, Any]) -> Dict[str, Any]:
        """
        Quy trình xử lý chuẩn hóa của Investment Thesis Agent:
        - event_data:
            - research_report: Dict[str, Any] (từ Agent-03)
            - market_context: Dict[str, Any] (từ Agent-01)
            - valuation_inputs: {pe_price, ev_ebitda_price, dcf_price}
            - timeline_months: int (1, 3, 6; mặc định 3)
            - seq_num: int (tùy chọn; mặc định tạo phiên bản riêng)
            - custom_catalyst_desc: str (tùy chọn)
        """
        research_report = event_data.get("research_report", {})
        ticker = research_report.get("ticker") or event_data.get("ticker")
        if not ticker:
            raise ValueError("[InvestmentThesisAgent] Thiếu thông tin mã cổ phiếu (ticker) bắt buộc.")
        ticker = str(ticker).upper().strip()

        market_context = dict(event_data.get("market_context", {}))
        target_date = event_data.get("market_data_date") or event_data.get("target_date")
        if isinstance(target_date, str):
            target_date = date.fromisoformat(target_date[:10])
        val_inputs = dict(event_data.get("valuation_inputs") or {})
        if not val_inputs:
            val_inputs = {
                "pe_price": research_report.get("pe_price") or research_report.get("pe_comp_price"),
                "ev_ebitda_price": research_report.get("ev_ebitda_price") or research_report.get("ev_ebitda_comp_price"),
                "dcf_price": research_report.get("dcf_price"),
                "pb_price": research_report.get("pb_price") or research_report.get("pb_comp_price"),
            }
            val_inputs = {k: float(v) for k, v in val_inputs.items() if v is not None and float(v or 0) > 0}
        if not val_inputs:
            try:
                val_inputs = FinancialRepository().get_peer_valuation_inputs(ticker, target_date or today_vn())
            except Exception as exc:
                logger.warning("Không thể định giá point-in-time cho %s: %s", ticker, exc)
                val_inputs = {}
        playbook = str(
            event_data.get("playbook")
            or market_context.get("playbook")
            or research_report.get("playbook")
            or ""
        ).upper().strip()
        if playbook:
            market_context["playbook"] = playbook
        default_timeline = 1 if playbook == "TACTICAL_SWING" else 3
        timeline_months = int(event_data.get("timeline_months", default_timeline))
        seq_num = int(event_data["seq_num"]) if event_data.get("seq_num") is not None else None
        custom_catalyst_desc = event_data.get("custom_catalyst_desc")

        # 1. Sàng lọc theo bằng chứng tài chính độc lập và ngưỡng Conviction.
        css_score = float(research_report.get("css", 0.0))
        conviction = str(research_report.get("conviction", "D")).upper()
        if css_score < 60.0 or conviction in ["C", "D", "E"]:
            reason_codes = []
            if conviction in ["C", "D", "E"]:
                reason_codes.append("CONVICTION_BELOW_B")
            if css_score < 60.0:
                reason_codes.append("CSS_BELOW_60")
            logger.info(f"[InvestmentThesisAgent] Ticker {ticker} không đủ ngưỡng Conviction B: CSS={css_score:.1f}, Conviction={conviction}")
            return {
                "data": {
                    "ticker": ticker,
                    "status": "WAIT_OR_SKIP",
                    "reason": f"WAIT / SKIP: CSS ({css_score:.1f}) hoặc Conviction ({conviction}) chưa đạt ngưỡng B.",
                    "reason_codes": reason_codes,
                },
                "trace": {
                    "thesis_engine": self.thesis_engine.__class__.__name__,
                    "decision": "SKIP_THESIS",
                }
            }

        # 2. Truy vấn giá hiện tại từ research_report, market_context hoặc CSDL OHLCV
        current_price = float(research_report.get("current_price") or market_context.get("current_price", 0.0))
        ohlcv_3w: List[Dict[str, Any]] = []
        try:
            from app.domain.repositories.market_data_repository import MarketDataRepository
            m_repo = MarketDataRepository()
            ohlcv_3w = m_repo.get_ohlcv(ticker, end_date=target_date, limit=15)
            if current_price <= 0 and ohlcv_3w and "close" in ohlcv_3w[0]:
                current_price = float(ohlcv_3w[0]["close"])
            if current_price <= 0:
                latest_m = m_repo.get_market_data_daily(ticker, end_date=target_date, limit=1)
                if latest_m and "close" in latest_m[0]:
                    current_price = float(latest_m[0]["close"])
        except Exception as e_m:
            logger.debug(f"Không thể tải dữ liệu thị trường cho {ticker}: {e_m}")

        if 0 < current_price < 1000.0:
            current_price *= 1000.0

        if current_price <= 0:
            logger.warning(f"[InvestmentThesisAgent] Không tìm thấy dữ liệu giá hiện tại cho {ticker}. Từ chối tạo thesis.")
            return {
                "data": {
                    "ticker": ticker,
                    "status": "REJECTED",
                    "reason": f"DATA_MISSING: Không có dữ liệu giá giao dịch hiện tại cho {ticker}.",
                    "reason_codes": ["CURRENT_PRICE_MISSING_OR_NONPOSITIVE"],
                },
                "trace": {
                    "thesis_engine": self.thesis_engine.__class__.__name__,
                    "decision": "ABORT_NO_PRICE_DATA",
                }
            }
        research_report["current_price"] = current_price

        # 3. Xây dựng structured thesis qua ThesisEngine
        is_eligible, structured_payload, message = self.thesis_engine.build_structured_thesis_output(
            ticker=ticker,
            research_report=research_report,
            market_context=market_context,
            valuation_inputs=val_inputs,
            timeline_months=timeline_months,
            seq_num=seq_num,
            custom_catalyst_desc=custom_catalyst_desc,
        )

        if not is_eligible:
            logger.info(f"[InvestmentThesisAgent] Ticker {ticker} không đủ điều kiện sinh thesis: {message}")
            res_data = {
                "ticker": ticker,
                "status": "REJECTED" if "REJECT" in message else "WAIT_OR_SKIP",
                "reason": message,
            }
            valuation_diagnostics = val_inputs.get("valuation_diagnostics") or {}
            if "Không đủ 3 tín hiệu" in message:
                res_data["reason_codes"] = ["INDEPENDENT_SIGNALS_BELOW_3"]
            elif "DATA_MISSING" in message:
                if str(valuation_diagnostics.get("reason_code", "")).startswith("PEER_"):
                    res_data["reason_codes"] = ["VALUATION_PEER_COVERAGE_INSUFFICIENT"]
                    res_data["valuation_status"] = "INSUFFICIENT_PEER_COVERAGE"
                elif valuation_diagnostics.get("reason_code") == "EPS_NONPOSITIVE_PB_UNSUPPORTED":
                    res_data["reason_codes"] = ["VALUATION_METHOD_UNAVAILABLE_FOR_FUNDAMENTALS"]
                    res_data["valuation_status"] = "NO_SUPPORTED_MULTIPLE_FOR_CURRENT_FUNDAMENTALS"
                else:
                    res_data["reason_codes"] = ["VALUATION_INPUTS_MISSING"]
                if valuation_diagnostics:
                    res_data["valuation_diagnostics"] = valuation_diagnostics
            elif "Biên an toàn" in message:
                res_data["reason_codes"] = ["MARGIN_OF_SAFETY_BELOW_15"]
            else:
                res_data["reason_codes"] = ["THESIS_VALIDATION_FAILED"]
            if "DATA_MISSING" in message and "valuation_status" not in res_data:
                res_data["valuation_status"] = "NO_FUNDAMENTAL_TARGET"
            return {
                "data": res_data,
                "trace": {
                    "thesis_engine": self.thesis_engine.__class__.__name__,
                    "decision": "SKIP_THESIS",
                }
            }

        # 3.1. Làm giàu luận điểm bằng Financial Quality & Đánh giá Story Sizing Archetype.
        narrative: Optional[Dict[str, Any]] = None
        leadership_metrics = research_report.get("leadership_metrics") or market_context.get("leadership_metrics") or {}
        archetype_bands = event_data.get("archetype_bands") or market_context.get("archetype_bands")
        max_equity_exposure = event_data.get("max_equity_exposure")
        if max_equity_exposure is None:
            max_equity_exposure = market_context.get("max_equity_exposure")
        if not isinstance(archetype_bands, dict) or not archetype_bands:
            regime_for_policy = str(market_context.get("current_regime") or event_data.get("regime") or "RANGE_BOUND")
            sess_for_policy = str(market_context.get("session_context") or "Normal")
            nav_for_policy = float(event_data.get("total_nav") or market_context.get("total_nav") or 1_000_000_000.0)
            resolved_pol = resolve_portfolio_policy(
                regime_for_policy, total_nav=nav_for_policy, session_context=sess_for_policy
            )
            archetype_bands = {
                arch_k: {"min_weight": band_v.min_weight, "max_weight": band_v.max_weight}
                for arch_k, band_v in resolved_pol.archetype_bands.items()
            }
            if max_equity_exposure is None:
                max_equity_exposure = resolved_pol.max_equity_exposure
            if not playbook:
                playbook = resolved_pol.playbook.value

        if self.thesis_synthesizer:
            try:
                business_quality_data = {
                    "business_quality_score": research_report.get("business_quality_score", research_report.get("f2_quality", 50.0)),
                    "business_quality_status": research_report.get("business_quality_status", "FINANCIAL_QUALITY"),
                }
                direct_evidence = event_data.get("business_quality_data") or research_report.get("business_quality_data")
                if direct_evidence:
                    business_quality_data.update(direct_evidence)

                sector = str(research_report.get("sector", "General"))
                catalyst_type = structured_payload["thesis_body"]["catalyst"]["primary_type"]
                price_target_info = structured_payload["thesis_body"]["price_target"]
                independent_signals = structured_payload["input_validation"].get("independent_signals")

                financial_metrics = {
                    "pe": research_report.get("pe") or event_data.get("pe"),
                    "pb": research_report.get("pb") or event_data.get("pb"),
                    "roe": research_report.get("roe") or event_data.get("roe"),
                    "roic": research_report.get("roic") or event_data.get("roic"),
                    "de": research_report.get("de") or event_data.get("de"),
                    "gpm": research_report.get("gpm") or research_report.get("gross_profit_margin"),
                    "earnings_growth": research_report.get("earnings_growth"),
                    "f4_score": research_report.get("f4_earnings"),
                    "css": research_report.get("css"),
                }

                narrative = await self.thesis_synthesizer.synthesize_thesis_narrative(
                    ticker=ticker,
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
                if narrative:
                    structured_payload["thesis_body"]["why_now"] = narrative["why_now"]
                    structured_payload["thesis_body"]["why_this_stock"] = narrative["why_this_stock"]
                    if narrative.get("investment_style"):
                        structured_payload["thesis_body"]["investment_style"] = narrative["investment_style"]
                    if narrative.get("catalyst_description"):
                        structured_payload["thesis_body"]["catalyst"]["description"] = narrative["catalyst_description"]
                    if narrative.get("pre_mortem"):
                        structured_payload["thesis_body"]["pre_mortem"] = narrative["pre_mortem"]
                    if narrative.get("invalidation_triggers"):
                        structured_payload["thesis_body"]["exit_conditions"]["invalidation_triggers"] = narrative["invalidation_triggers"]
            except Exception as e_syn_proc:
                logger.warning(f"[InvestmentThesisAgent] Lỗi làm giàu luận điểm qua LLM: {e_syn_proc}")

        # 3.1b. Zero-Hallucination Quantitative Gate + Story-Driven SetupArchetype Classification
        sizing_assessment = self.thesis_engine.classify_setup_archetype(
            research_report=research_report,
            price_target_info=structured_payload["thesis_body"]["price_target"],
            current_price=current_price,
            llm_proposed_archetype=narrative.get("proposed_archetype") if isinstance(narrative, dict) else None,
            llm_story_score=narrative.get("story_conviction_score") if isinstance(narrative, dict) else None,
            llm_sizing_rationale=narrative.get("sizing_rationale") if isinstance(narrative, dict) else None,
            leadership_metrics=leadership_metrics,
            archetype_bands=archetype_bands,
        )
        structured_payload["setup_archetype"] = sizing_assessment["setup_archetype"]
        structured_payload["story_conviction_score"] = sizing_assessment["story_conviction_score"]
        structured_payload["sizing_rationale"] = sizing_assessment["sizing_rationale"]
        structured_payload["sizing_assessment"] = sizing_assessment
        structured_payload["thesis_body"]["setup_archetype"] = sizing_assessment["setup_archetype"]
        structured_payload["thesis_body"]["story_conviction_score"] = sizing_assessment["story_conviction_score"]
        structured_payload["thesis_body"]["sizing_rationale"] = sizing_assessment["sizing_rationale"]

        # 3.2. Kiểm tra rò rỉ tin tức PEAI & Bẫy phá vỡ giả qua CatalystValidator
        if "volume_data_3w" in event_data and "price_data_3w" in event_data:
            volume_data_3w = list(event_data["volume_data_3w"])
            price_data_3w = list(event_data["price_data_3w"])
        elif ohlcv_3w and len(ohlcv_3w) >= 3:
            chronological = list(reversed(ohlcv_3w))
            volume_data_3w = [float(x.get("volume", 0.0)) for x in chronological]
            price_data_3w = [
                float(x.get("close", current_price)) * (1000.0 if 0 < float(x.get("close", current_price)) < 1000.0 else 1.0)
                for x in chronological
            ]
        else:
            volume_data_3w = []
            price_data_3w = []

        earnings_surprise = float(research_report.get("sue_score", 0.0))
        peai_status = self.catalyst_validator.check_peai_accumulation(volume_data_3w, price_data_3w, sue_score=earnings_surprise)
        if peai_status == "HOLD":
            return {
                "data": {"ticker": ticker, "status": "WAIT_OR_SKIP", "reason": "PEAI_WARNING: Information leakage detected. Price already ran up > 20%.", "reason_codes": ["PRICE_ALREADY_RAN_UP_20PCT"]},
                "trace": {"decision": "SKIP_PEAI_HOLD"},
            }
        structured_payload["input_validation"]["peai_status"] = peai_status

        # 4. Lưu luận điểm đầu tư vào CSDL qua IntelligenceRepository
        try:
            from app.domain.repositories.intelligence_repository import IntelligenceRepository
            intel_repo = IntelligenceRepository()
            save_ok = intel_repo.save_investment_thesis({
                "thesis_id": structured_payload["thesis_id"],
                "ticker": ticker,
                "catalyst_type": structured_payload["thesis_body"]["catalyst"]["primary_type"],
                "catalyst_description": structured_payload["thesis_body"]["catalyst"]["description"],
                "timeline_months": timeline_months,
                "target_price": structured_payload["thesis_body"]["price_target"]["base_case"],
                "entry_price_estimated": current_price,
                "confirming_signals": structured_payload["input_validation"]["independent_signals"],
                "invalidation_conditions": structured_payload["thesis_body"]["exit_conditions"]["invalidation_triggers"],
                "pre_mortem_scenarios": structured_payload["thesis_body"]["pre_mortem"],
                "target_price_range": structured_payload["thesis_body"]["price_target"]["target_range"],
                "status": "PENDING_COUNTER_ANALYSIS",
                "target_date": event_data.get("target_date") or event_data.get("date"),
                "is_replay": event_data.get("is_replay", False),
            })
            if not save_ok:
                logger.error(f"[InvestmentThesisAgent] CSDL không thể lưu thesis_id: {structured_payload['thesis_id']}")
        except Exception as e:
            logger.error(f"Không thể lưu thesis {structured_payload['thesis_id']} vào DB: {e}", exc_info=True)

        # 5. Phát sự kiện EventTopics.THESIS_CREATED lên RabbitMQ Topic Exchange
        try:
            from app.core.event_topics import EventTopics
            await self.publish_event(
                topic=EventTopics.THESIS_CREATED,
                payload=structured_payload,
                correlation_id=structured_payload["thesis_id"],
            )
        except Exception as e_pub:
            logger.debug(f"Không thể publish event THESIS_CREATED: {e_pub}")

        trace = {
            "thesis_engine": self.thesis_engine.__class__.__name__,
            "catalyst_validator": self.catalyst_validator.__class__.__name__,
            "thesis_id": structured_payload["thesis_id"],
            "setup_archetype": structured_payload.get("setup_archetype"),
            "story_conviction_score": structured_payload.get("story_conviction_score"),
            "peai_status": peai_status,
            "status": "TRANSFER_TO_COUNTER_THESIS",
        }

        return {"data": structured_payload, "trace": trace}


investment_thesis_agent = InvestmentThesisAgent()
