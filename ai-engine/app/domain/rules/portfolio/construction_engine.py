"""Engine 4: Portfolio Construction Engine (Sector, Macro, Correlation & Marginal Risk)

Chức năng:
- Chuyển hóa preliminary_target thành portfolio_target có xét đến cấu trúc toàn danh mục:
    1. Giới hạn tỷ trọng nhóm ngành: Sector Exposure <= 35% NAV.
    2. Giới hạn phân bổ chiến lược từ Agent-12 (Strategy CIO): Macro Weight Cap (mặc định 15%, có thể bị ép xuống 8%).
    3. Kiểm soát tương quan cặp (Pairwise Correlation < 0.5): Tránh tập trung rủi ro ẩn.
    4. Đánh giá rủi ro biên (Marginal Risk): Tác động của vị thế lên độ biến động danh mục tổng thể.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional
import pandas as pd

from app.domain.rules.optimizer import PortfolioOptimizer

logger = logging.getLogger(__name__)


@dataclass
class ConstructionResult:
    portfolio_target: float
    portfolio_target_value_vnd: float
    sector: str
    sector_exposure_before: float
    sector_exposure_after: float
    sector_limit: float
    macro_weight_cap: float
    avg_correlation: float
    stress_correlation_status: str
    marginal_risk_pct: float
    construction_reasons: List[str] = field(default_factory=list)


class PortfolioConstructionEngine:
    def __init__(
        self,
        sector_limit_pct: float = 0.35,
        correlation_limit: float = 0.50,
        max_single_stock_pct: float = 0.15,
        correlation_full_penalty_at: float = 0.80,
        max_correlation_penalty: float = 0.25,
    ):
        self.sector_limit_pct = sector_limit_pct
        self.correlation_limit = correlation_limit
        self.max_single_stock_pct = max_single_stock_pct
        self.correlation_full_penalty_at = max(correlation_limit + 0.05, correlation_full_penalty_at)
        self.max_correlation_penalty = max(0.0, min(0.50, max_correlation_penalty))
        self.optimizer = PortfolioOptimizer()

    def construct(
        self,
        ticker: str,
        preliminary_target: float,
        sector: str,
        total_nav: float,
        existing_positions: List[Dict[str, Any]],
        macro_weight_cap: float = 0.15,
        corr_matrix: Optional[pd.DataFrame] = None,
        sector_limit_override: Optional[float] = None,
        max_single_stock_override: Optional[float] = None,
    ) -> ConstructionResult:
        reasons = []
        target = preliminary_target
        effective_single_limit = (
            float(max_single_stock_override)
            if max_single_stock_override is not None
            else self.max_single_stock_pct
        )
        effective_sector_limit = (
            float(sector_limit_override)
            if sector_limit_override is not None
            else self.sector_limit_pct
        )

        # 1. Áp trần vĩ mô từ Strategy CIO (Macro Cap)
        effective_cap = min(effective_single_limit, macro_weight_cap)
        if target > effective_cap:
            reasons.append(f"Ép trần phân bổ vĩ mô CIO: Giảm từ {target*100:.1f}% xuống {effective_cap*100:.1f}%.")
            target = effective_cap

        # 2. Tính toán tỷ trọng ngành hiện tại (Sector Exposure)
        sector_clean = str(sector).strip() or "General"
        current_sector_value = sum(
            float(p.get("market_value", 0.0))
            for p in existing_positions
            if p.get("sector") == sector_clean
        )
        current_sector_pct = (current_sector_value / total_nav) if total_nav > 0 else 0.0

        # Trừ đi vị thế hiện tại của chính mã này nếu đã có trong ngành để tránh tính trùng
        existing_pos_stock = next((p for p in existing_positions if p.get("ticker", p.get("symbol")) == ticker), None)
        current_stock_weight = (
            float(existing_pos_stock.get("market_value", 0.0)) / total_nav
            if existing_pos_stock and total_nav > 0
            else 0.0
        )
        sector_excluding_this_stock = max(0.0, current_sector_pct - current_stock_weight)

        # Kiểm tra trần ngành động theo Policy
        max_allowed_for_sector = max(0.0, effective_sector_limit - sector_excluding_this_stock)
        if target > max_allowed_for_sector:
            reasons.append(
                f"Chạm trần ngành {sector_clean} ({effective_sector_limit*100:.0f}% NAV): Giảm từ {target*100:.1f}% xuống {max_allowed_for_sector*100:.1f}%."
            )
            target = max_allowed_for_sector

        # 3. Phân tích tương quan cặp (Continuous Linear Correlation Ramp)
        high_corr_tickers = []
        high_corr_vals = []
        avg_corr = 0.35  # Mặc định an toàn
        if corr_matrix is not None and not corr_matrix.empty and ticker in corr_matrix.columns:
            corrs = []
            for p in existing_positions:
                existing_ticker = p.get("ticker", p.get("symbol"))
                if existing_ticker and existing_ticker != ticker and existing_ticker in corr_matrix.index:
                    raw_c = corr_matrix.loc[existing_ticker, ticker]
                    if pd.isna(raw_c):
                        continue
                    c_val = float(raw_c)
                    corrs.append(c_val)
                    if c_val > self.correlation_limit:
                        high_corr_tickers.append(f"{existing_ticker} (rho={c_val:.2f})")
                        high_corr_vals.append(c_val)
            if corrs:
                avg_corr = sum(corrs) / len(corrs)

        if high_corr_vals:
            # Phạt tỷ trọng tuyến tính mượt từ correlation_limit (0%) đến correlation_full_penalty_at (max 25%)
            max_corr = max(high_corr_vals)
            span = max(1e-6, self.correlation_full_penalty_at - self.correlation_limit)
            ramp = min(1.0, max(0.0, (max_corr - self.correlation_limit) / span))
            penalty_pct = self.max_correlation_penalty * ramp
            penalty_factor = 1.0 - penalty_pct
            reasons.append(
                f"Tương quan cao (> {self.correlation_limit:.2f}) với {', '.join(high_corr_tickers)}: "
                f"Giảm tỷ trọng tuyến tính {penalty_pct*100:.1f}%."
            )
            target *= penalty_factor
            stress_status = "WARNING_HIGH_CORRELATION"
        else:
            stress_status = "ACCEPTABLE"

        target = round(max(0.0, target), 4)
        sector_after = round(sector_excluding_this_stock + target, 4)
        marginal_risk = round(target * avg_corr * 0.02, 4)

        return ConstructionResult(
            portfolio_target=target,
            portfolio_target_value_vnd=round(target * total_nav, 2),
            sector=sector_clean,
            sector_exposure_before=round(current_sector_pct, 4),
            sector_exposure_after=sector_after,
            sector_limit=effective_sector_limit,
            macro_weight_cap=effective_cap,
            avg_correlation=round(avg_corr, 2),
            stress_correlation_status=stress_status,
            marginal_risk_pct=marginal_risk,
            construction_reasons=reasons,
        )
