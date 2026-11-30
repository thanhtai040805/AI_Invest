"""Portfolio Allocation Policy — Story-Driven, Playbook & AUM-Tiered Elastic Guardrails (IOS v5.3).

Single source of truth mapping (Market Regime, Session Context, Total NAV, SetupArchetype) into:
1. InvestmentPlaybook:
   - CRISIS_LOCKDOWN: 0% new buys (100% cash preservation).
   - TACTICAL_SWING: Unstable / sideways / mild-bear risk budget envelope (0% -> 25% total NAV,
     soft anti-dilution cap <= 4 stocks; no fixed stock count — can be 0 stocks, 1 high-conviction
     Core story at 10%-15%, 1 Core + 1 Test at ~18%-20%, or 2-3 Tactical Test swings at 5%-7%).
   - MARKET_LEADER: Bull growth envelope (up to 100% NAV for NAV <= 1.05B, expanding smoothly
     for larger NAV tiers; per-stock weight adapts to Core 20%-30% vs Standard 14%-20% vs Test 8%-12%).
2. SetupArchetype (Story & Setup-Driven Sizing):
   - HIGH_CONVICTION_CORE: Strong fundamentals + catalyst + Big-Picture leadership + clean CTS.
   - STANDARD_SWING: Solid fundamentals + confirmed trend/flow transition.
   - TACTICAL_TEST: Bottom-fishing / VSA swing / earlier story (low test size, eligible to pyramid up).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from typing import Any, Dict, Optional, Union


class InvestmentPlaybook(str, Enum):
    CRISIS_LOCKDOWN = "CRISIS_LOCKDOWN"
    TACTICAL_SWING = "TACTICAL_SWING"
    MARKET_LEADER = "MARKET_LEADER"


class AUMTier(str, Enum):
    NAV_LE_1B = "NAV_LE_1B"
    NAV_1B_TO_5B = "NAV_1B_TO_5B"
    NAV_GT_5B = "NAV_GT_5B"


class SetupArchetype(str, Enum):
    HIGH_CONVICTION_CORE = "HIGH_CONVICTION_CORE"
    STANDARD_SWING = "STANDARD_SWING"
    TACTICAL_TEST = "TACTICAL_TEST"


ARCHETYPE_PRIORITY: Dict[SetupArchetype, int] = {
    SetupArchetype.HIGH_CONVICTION_CORE: 3,
    SetupArchetype.STANDARD_SWING: 2,
    SetupArchetype.TACTICAL_TEST: 1,
}


def coerce_setup_archetype(raw: Optional[Union[str, SetupArchetype]]) -> SetupArchetype:
    if isinstance(raw, SetupArchetype):
        return raw
    txt = str(raw or "").upper().strip()
    for member in SetupArchetype:
        if member.value == txt:
            return member
    return SetupArchetype.STANDARD_SWING


@dataclass(frozen=True)
class ArchetypeBand:
    archetype: SetupArchetype
    min_weight: float
    max_weight: float
    hard_stop_loss_nav_pct: float

    def to_dict(self) -> Dict[str, Any]:
        return {
            "archetype": self.archetype.value,
            "min_weight": self.min_weight,
            "max_weight": self.max_weight,
            "hard_stop_loss_nav_pct": self.hard_stop_loss_nav_pct,
        }


@dataclass(frozen=True)
class PortfolioPolicy:
    playbook: InvestmentPlaybook
    aum_tier: AUMTier
    max_equity_exposure: float
    min_cash_target: float
    min_positions: int
    max_positions: int
    min_entry_weight: float
    max_single_stock_weight: float
    max_a_plus_stock_weight: float
    max_sector_weight: float
    hard_stop_loss_nav_pct: float
    max_locked_t25_pct: float
    min_adtv20_vnd: float
    timeline_months: int
    shortlist_size: int = 10
    allow_zero_cash_when_healthy: bool = False
    breadth_deteriorating_scale: float = 0.50
    archetype_bands: Dict[SetupArchetype, ArchetypeBand] = field(default_factory=dict)

    def band_for_archetype(self, archetype: Optional[Union[str, SetupArchetype]] = None) -> ArchetypeBand:
        arch = coerce_setup_archetype(archetype)
        if arch in self.archetype_bands:
            return self.archetype_bands[arch]
        return ArchetypeBand(
            archetype=arch,
            min_weight=self.min_entry_weight,
            max_weight=self.max_single_stock_weight,
            hard_stop_loss_nav_pct=self.hard_stop_loss_nav_pct,
        )

    def single_stock_cap_for_conviction(self, conviction: str) -> float:
        conv = str(conviction or "").upper().strip()
        if conv == "A+":
            return self.max_a_plus_stock_weight
        return self.max_single_stock_weight

    def single_stock_cap_for_archetype(
        self,
        archetype: Optional[Union[str, SetupArchetype]] = None,
        conviction: str = "A",
    ) -> float:
        if archetype is None:
            return self.single_stock_cap_for_conviction(conviction)
        band = self.band_for_archetype(archetype)
        if str(conviction or "").upper().strip() == "A+" and band.archetype == SetupArchetype.HIGH_CONVICTION_CORE:
            return max(band.max_weight, self.max_a_plus_stock_weight)
        return band.max_weight

    def to_risk_limits(
        self,
        conviction: str = "A",
        archetype: Optional[Union[str, SetupArchetype]] = None,
    ) -> Dict[str, Any]:
        if archetype is not None:
            band = self.band_for_archetype(archetype)
            single_cap = self.single_stock_cap_for_archetype(archetype, conviction=conviction)
            hard_stop = max(band.hard_stop_loss_nav_pct, round(single_cap * 0.1351 + 0.001, 4))
            limit_tag = f"HOSE_EQUITY_{self.playbook.value}_{self.aum_tier.value}_{band.archetype.value}"
        else:
            single_cap = self.single_stock_cap_for_conviction(conviction)
            hard_stop = self.hard_stop_loss_nav_pct
            limit_tag = f"HOSE_EQUITY_{self.playbook.value}_{self.aum_tier.value}"
        return {
            "limit_type": limit_tag,
            "max_single_stock_pct": round(single_cap * 100.0, 2),
            "max_sector_pct": round(self.max_sector_weight * 100.0, 2),
            "hard_stop_loss_pct": round(hard_stop * 100.0, 2),
            "max_locked_t25_pct": round(self.max_locked_t25_pct, 2),
        }

    def to_dict(self) -> Dict[str, Any]:
        return {
            "playbook": self.playbook.value,
            "aum_tier": self.aum_tier.value,
            "max_equity_exposure": self.max_equity_exposure,
            "min_cash_target": self.min_cash_target,
            "min_positions": self.min_positions,
            "max_positions": self.max_positions,
            "min_entry_weight": self.min_entry_weight,
            "max_single_stock_weight": self.max_single_stock_weight,
            "max_a_plus_stock_weight": self.max_a_plus_stock_weight,
            "max_sector_weight": self.max_sector_weight,
            "hard_stop_loss_nav_pct": self.hard_stop_loss_nav_pct,
            "max_locked_t25_pct": self.max_locked_t25_pct,
            "min_adtv20_vnd": self.min_adtv20_vnd,
            "timeline_months": self.timeline_months,
            "shortlist_size": self.shortlist_size,
            "allow_zero_cash_when_healthy": self.allow_zero_cash_when_healthy,
            "breadth_deteriorating_scale": self.breadth_deteriorating_scale,
            "archetype_bands": {k.value: v.to_dict() for k, v in self.archetype_bands.items()},
        }


def resolve_aum_tier(total_nav: float) -> AUMTier:
    nav = float(total_nav or 0.0)
    # 5% hysteresis buffer above 1B VND so a 1B account doesn't flip tier on minor daily P&L
    if nav <= 1_050_000_000.0:
        return AUMTier.NAV_LE_1B
    if nav <= 5_000_000_000.0:
        return AUMTier.NAV_1B_TO_5B
    return AUMTier.NAV_GT_5B


def resolve_playbook(
    regime_str: str,
    session_context: str = "Normal",
) -> InvestmentPlaybook:
    regime_upper = str(regime_str or "BULL_MARKET").upper().strip()
    ctx_upper = str(session_context or "Normal").upper().strip()

    if (
        ctx_upper in {"CRISIS", "STRESS_SEVERE"}
        or "CRISIS" in regime_upper
        or "CRASH" in regime_upper
    ):
        return InvestmentPlaybook.CRISIS_LOCKDOWN

    if (
        any(k in regime_upper for k in ("BEAR", "RANGE", "CHOPPY", "SIDEWAYS", "DEFENS"))
        or ctx_upper == "STRESS"
    ):
        return InvestmentPlaybook.TACTICAL_SWING

    return InvestmentPlaybook.MARKET_LEADER


def resolve_portfolio_policy(
    regime_str: str,
    total_nav: float = 1_000_000_000.0,
    session_context: str = "Normal",
) -> PortfolioPolicy:
    playbook = resolve_playbook(regime_str, session_context=session_context)
    aum_tier = resolve_aum_tier(total_nav)

    if playbook == InvestmentPlaybook.CRISIS_LOCKDOWN:
        zero_bands = {
            arch: ArchetypeBand(arch, 0.0, 0.0, 0.02)
            for arch in SetupArchetype
        }
        return PortfolioPolicy(
            playbook=playbook,
            aum_tier=aum_tier,
            max_equity_exposure=0.0,
            min_cash_target=1.0,
            min_positions=0,
            max_positions=0,
            min_entry_weight=0.0,
            max_single_stock_weight=0.0,
            max_a_plus_stock_weight=0.0,
            max_sector_weight=0.0,
            hard_stop_loss_nav_pct=0.02,
            max_locked_t25_pct=0.0,
            min_adtv20_vnd=50_000_000_000.0,
            timeline_months=1,
            shortlist_size=0,
            allow_zero_cash_when_healthy=False,
            breadth_deteriorating_scale=0.0,
            archetype_bands=zero_bands,
        )

    if playbook == InvestmentPlaybook.TACTICAL_SWING:
        # Flexible unstable/sideways/mild-bear envelope (0% -> 25% NAV):
        # Opportunity-driven: 0 stocks if nothing qualifies, 1 Core story at 10%-15%,
        # 1 Core + 1 Test at ~18%-20%, or 2-3 Test swings at 5%-7%. Soft cap <= 4 (<= 5 for >5B).
        if aum_tier == AUMTier.NAV_LE_1B:
            return PortfolioPolicy(
                playbook=playbook,
                aum_tier=aum_tier,
                max_equity_exposure=0.25,
                min_cash_target=0.75,
                min_positions=0,
                max_positions=4,
                min_entry_weight=0.05,
                max_single_stock_weight=0.15,
                max_a_plus_stock_weight=0.15,
                max_sector_weight=0.15,
                hard_stop_loss_nav_pct=0.022,
                max_locked_t25_pct=35.0,
                min_adtv20_vnd=15_000_000_000.0,
                timeline_months=1,
                shortlist_size=10,
                allow_zero_cash_when_healthy=False,
                breadth_deteriorating_scale=0.75,
                archetype_bands={
                    SetupArchetype.HIGH_CONVICTION_CORE: ArchetypeBand(SetupArchetype.HIGH_CONVICTION_CORE, 0.10, 0.15, 0.022),
                    SetupArchetype.STANDARD_SWING: ArchetypeBand(SetupArchetype.STANDARD_SWING, 0.07, 0.10, 0.016),
                    SetupArchetype.TACTICAL_TEST: ArchetypeBand(SetupArchetype.TACTICAL_TEST, 0.05, 0.07, 0.012),
                },
            )
        if aum_tier == AUMTier.NAV_1B_TO_5B:
            return PortfolioPolicy(
                playbook=playbook,
                aum_tier=aum_tier,
                max_equity_exposure=0.25,
                min_cash_target=0.75,
                min_positions=0,
                max_positions=4,
                min_entry_weight=0.05,
                max_single_stock_weight=0.15,
                max_a_plus_stock_weight=0.15,
                max_sector_weight=0.15,
                hard_stop_loss_nav_pct=0.022,
                max_locked_t25_pct=35.0,
                min_adtv20_vnd=25_000_000_000.0,
                timeline_months=1,
                shortlist_size=10,
                allow_zero_cash_when_healthy=False,
                breadth_deteriorating_scale=0.75,
                archetype_bands={
                    SetupArchetype.HIGH_CONVICTION_CORE: ArchetypeBand(SetupArchetype.HIGH_CONVICTION_CORE, 0.10, 0.15, 0.022),
                    SetupArchetype.STANDARD_SWING: ArchetypeBand(SetupArchetype.STANDARD_SWING, 0.07, 0.10, 0.016),
                    SetupArchetype.TACTICAL_TEST: ArchetypeBand(SetupArchetype.TACTICAL_TEST, 0.05, 0.07, 0.012),
                },
            )
        return PortfolioPolicy(
            playbook=playbook,
            aum_tier=aum_tier,
            max_equity_exposure=0.25,
            min_cash_target=0.75,
            min_positions=0,
            max_positions=5,
            min_entry_weight=0.04,
            max_single_stock_weight=0.12,
            max_a_plus_stock_weight=0.12,
            max_sector_weight=0.18,
            hard_stop_loss_nav_pct=0.020,
            max_locked_t25_pct=35.0,
            min_adtv20_vnd=50_000_000_000.0,
            timeline_months=1,
            shortlist_size=12,
            allow_zero_cash_when_healthy=False,
            breadth_deteriorating_scale=0.75,
            archetype_bands={
                SetupArchetype.HIGH_CONVICTION_CORE: ArchetypeBand(SetupArchetype.HIGH_CONVICTION_CORE, 0.08, 0.12, 0.020),
                SetupArchetype.STANDARD_SWING: ArchetypeBand(SetupArchetype.STANDARD_SWING, 0.06, 0.08, 0.015),
                SetupArchetype.TACTICAL_TEST: ArchetypeBand(SetupArchetype.TACTICAL_TEST, 0.04, 0.06, 0.012),
            },
        )

    # MARKET_LEADER (BULL_MARKET): flexible concentrated growth envelope scaled by AUM tier & Story Archetype
    if aum_tier == AUMTier.NAV_LE_1B:
        return PortfolioPolicy(
            playbook=playbook,
            aum_tier=aum_tier,
            max_equity_exposure=1.00,
            min_cash_target=0.00,
            min_positions=0,
            max_positions=6,
            min_entry_weight=0.08,
            max_single_stock_weight=0.25,
            max_a_plus_stock_weight=0.30,
            max_sector_weight=0.50,
            hard_stop_loss_nav_pct=0.042,
            max_locked_t25_pct=50.0,
            min_adtv20_vnd=15_000_000_000.0,
            timeline_months=3,
            shortlist_size=12,
            allow_zero_cash_when_healthy=True,
            breadth_deteriorating_scale=0.50,
            archetype_bands={
                SetupArchetype.HIGH_CONVICTION_CORE: ArchetypeBand(SetupArchetype.HIGH_CONVICTION_CORE, 0.20, 0.30, 0.042),
                SetupArchetype.STANDARD_SWING: ArchetypeBand(SetupArchetype.STANDARD_SWING, 0.14, 0.20, 0.030),
                SetupArchetype.TACTICAL_TEST: ArchetypeBand(SetupArchetype.TACTICAL_TEST, 0.08, 0.12, 0.020),
            },
        )
    if aum_tier == AUMTier.NAV_1B_TO_5B:
        return PortfolioPolicy(
            playbook=playbook,
            aum_tier=aum_tier,
            max_equity_exposure=0.95,
            min_cash_target=0.05,
            min_positions=0,
            max_positions=8,
            min_entry_weight=0.06,
            max_single_stock_weight=0.20,
            max_a_plus_stock_weight=0.22,
            max_sector_weight=0.40,
            hard_stop_loss_nav_pct=0.032,
            max_locked_t25_pct=45.0,
            min_adtv20_vnd=25_000_000_000.0,
            timeline_months=3,
            shortlist_size=14,
            allow_zero_cash_when_healthy=False,
            breadth_deteriorating_scale=0.50,
            archetype_bands={
                SetupArchetype.HIGH_CONVICTION_CORE: ArchetypeBand(SetupArchetype.HIGH_CONVICTION_CORE, 0.16, 0.22, 0.032),
                SetupArchetype.STANDARD_SWING: ArchetypeBand(SetupArchetype.STANDARD_SWING, 0.10, 0.16, 0.024),
                SetupArchetype.TACTICAL_TEST: ArchetypeBand(SetupArchetype.TACTICAL_TEST, 0.06, 0.10, 0.018),
            },
        )
    return PortfolioPolicy(
        playbook=playbook,
        aum_tier=aum_tier,
        max_equity_exposure=0.90,
        min_cash_target=0.10,
        min_positions=0,
        max_positions=12,
        min_entry_weight=0.05,
        max_single_stock_weight=0.16,
        max_a_plus_stock_weight=0.16,
        max_sector_weight=0.35,
        hard_stop_loss_nav_pct=0.024,
        max_locked_t25_pct=35.0,
        min_adtv20_vnd=50_000_000_000.0,
        timeline_months=3,
        shortlist_size=16,
        allow_zero_cash_when_healthy=False,
        breadth_deteriorating_scale=0.50,
        archetype_bands={
            SetupArchetype.HIGH_CONVICTION_CORE: ArchetypeBand(SetupArchetype.HIGH_CONVICTION_CORE, 0.12, 0.16, 0.024),
            SetupArchetype.STANDARD_SWING: ArchetypeBand(SetupArchetype.STANDARD_SWING, 0.08, 0.12, 0.018),
            SetupArchetype.TACTICAL_TEST: ArchetypeBand(SetupArchetype.TACTICAL_TEST, 0.05, 0.08, 0.014),
        },
    )
