"""Engine 3: Position Sizing Engine (Quarter Kelly & Regime Scaling)

Chức năng:
- Tính toán quy mô phân bổ lý thuyết sơ bộ (preliminary_target) dựa trên công thức Quarter Kelly:
    f* = 0.25 * (p - (1 - p) / R)
- Co giãn theo trạng thái thị trường (Market Regime Scaling):
    - Bull Trending / Bull Market: 1.0x
    - Bull Choppy / Range Bound: 0.75x
    - Bear Bounce: 0.50x
    - Bear Trending / Bear Market: 0.25x
- Ràng buộc trần sơ bộ theo Hiến pháp: Không vượt quá 15% NAV.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, Optional

logger = logging.getLogger(__name__)


@dataclass
class KellySizingResult:
    full_kelly: float
    quarter_kelly_raw: float
    regime_multiplier: float
    regime_scaled_target: float
    preliminary_target: float
    preliminary_value_vnd: float


class KellySizingEngine:
    def __init__(self, fraction: float = 0.25, max_single_stock_pct: float = 0.15):
        self.fraction = fraction
        self.max_single_stock_pct = max_single_stock_pct

    def calculate_sizing(
        self,
        prob_win: float,
        payoff_ratio: float,
        regime_str: str,
        total_nav: float,
        policy: Optional[Any] = None,
        conviction: Optional[str] = None,
        signal_strength: Optional[float] = None,
        setup_archetype: Optional[str] = None,
        story_conviction_score: Optional[float] = None,
    ) -> KellySizingResult:
        if payoff_ratio <= 0 or prob_win <= 0:
            return KellySizingResult(
                full_kelly=0.0,
                quarter_kelly_raw=0.0,
                regime_multiplier=1.0,
                regime_scaled_target=0.0,
                preliminary_target=0.0,
                preliminary_value_vnd=0.0,
            )

        full_kelly = prob_win - ((1.0 - prob_win) / payoff_ratio)
        if full_kelly <= 0:
            return KellySizingResult(
                full_kelly=round(full_kelly, 4),
                quarter_kelly_raw=0.0,
                regime_multiplier=1.0,
                regime_scaled_target=0.0,
                preliminary_target=0.0,
                preliminary_value_vnd=0.0,
            )

        quarter_kelly = full_kelly * self.fraction

        # Playbook & Story-Archetype Elastic Corridor Mode:
        # Portfolio-level risk is governed by policy.max_equity_exposure & policy.max_positions;
        # per-stock weight scales smoothly within the resolved archetype band [min_weight, max_weight].
        if policy is not None:
            if float(getattr(policy, "max_equity_exposure", 0.0)) <= 0.0:
                return KellySizingResult(
                    full_kelly=round(full_kelly, 4),
                    quarter_kelly_raw=round(quarter_kelly, 4),
                    regime_multiplier=0.0,
                    regime_scaled_target=0.0,
                    preliminary_target=0.0,
                    preliminary_value_vnd=0.0,
                )

            if setup_archetype is not None and hasattr(policy, "band_for_archetype"):
                band = policy.band_for_archetype(setup_archetype)
                low_w = float(band.min_weight)
                high_w = (
                    float(policy.single_stock_cap_for_archetype(setup_archetype, conviction=conviction or "A"))
                    if hasattr(policy, "single_stock_cap_for_archetype")
                    else float(band.max_weight)
                )
            else:
                low_w = float(getattr(policy, "min_entry_weight", 0.05))
                high_w = (
                    float(policy.single_stock_cap_for_conviction(conviction or "A"))
                    if hasattr(policy, "single_stock_cap_for_conviction")
                    else float(getattr(policy, "max_single_stock_weight", self.max_single_stock_pct))
                )
            high_w = max(low_w, high_w)

            kelly_norm = max(0.0, min(1.0, full_kelly / 0.50))
            story_norm = (
                max(0.0, min(1.0, (float(story_conviction_score) - 55.0) / 35.0))
                if story_conviction_score is not None
                else None
            )
            sig_norm = (
                max(0.0, min(1.0, (float(signal_strength) - 55.0) / 35.0))
                if signal_strength is not None
                else None
            )

            if story_norm is not None and sig_norm is not None:
                alpha = 0.40 * kelly_norm + 0.35 * story_norm + 0.25 * sig_norm
            elif story_norm is not None:
                alpha = 0.55 * kelly_norm + 0.45 * story_norm
            elif sig_norm is not None:
                alpha = 0.55 * kelly_norm + 0.45 * sig_norm
            else:
                alpha = kelly_norm

            scaled_target = low_w + alpha * (high_w - low_w)
            preliminary_target = min(scaled_target, high_w)
            preliminary_value = round(preliminary_target * total_nav, 2)

            return KellySizingResult(
                full_kelly=round(full_kelly, 4),
                quarter_kelly_raw=round(quarter_kelly, 4),
                regime_multiplier=1.0,
                regime_scaled_target=round(scaled_target, 4),
                preliminary_target=round(preliminary_target, 4),
                preliminary_value_vnd=preliminary_value,
            )

        # Legacy standalone mode (when no PortfolioPolicy is passed)
        regime_upper = str(regime_str).upper()
        if "BEAR_TRENDING" in regime_upper or "BEAR_MARKET" in regime_upper:
            multiplier = 0.25
        elif "BEAR_BOUNCE" in regime_upper or "RANGE_BOUND" in regime_upper:
            multiplier = 0.50
        elif "CHOPPY" in regime_upper:
            multiplier = 0.75
        else:
            multiplier = 1.0

        scaled_target = quarter_kelly * multiplier
        preliminary_target = min(scaled_target, self.max_single_stock_pct)
        preliminary_value = round(preliminary_target * total_nav, 2)

        return KellySizingResult(
            full_kelly=round(full_kelly, 4),
            quarter_kelly_raw=round(quarter_kelly, 4),
            regime_multiplier=multiplier,
            regime_scaled_target=round(scaled_target, 4),
            preliminary_target=round(preliminary_target, 4),
            preliminary_value_vnd=preliminary_value,
        )
