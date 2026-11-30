"""TDD Suite (IOS v5.4): `vnindex_change_pct` Wiring & Non-Inverted Tầng 3 Structural Support Floor.

Covers ONLY the 2 pure technical/architectural bugs (zero outcome/ticker curve-fitting):
1. `MarketSurveillanceAgent` exports `vni_return` / `vnindex_change_pct` and `PortfolioRiskAgent`
   hydrates `vnindex_change_pct` from `VNINDEX` daily bars when omitted, eliminating false
   "Xanh vỏ đỏ lòng" (`is_divergence=True`) triggers on red index sessions (`vnindex_change_pct < -0.001`).
2. `TechnicalStructureSnapshot.compute_dynamic_support()` prevents Layer Inversion (where V-bottom
   `swing_low_20d` sits deeper than `-9%`, below Tầng 1 `CONFIRMED_CAPITAL_STOP` `-10%`, turning
   Tầng 3 `STRUCTURAL_BREAKDOWN` into dead code):
   - Leaves healthy `swing_low_20d >= entry_price * 0.91` (`-5%..-9%`, e.g. `DHC`, `PVP`, `DCM`, `CTG`) untouched.
   - When `swing_low_20d < entry_price * 0.91`, anchors to `recent_higher_low` or `min(MA20, MA50) * 0.99`
     within `[entry * 0.91, entry * 0.965]`, or caps structural support at `entry_price * 0.915` (`-8.5%`)
     so Tầng 3 always sits strictly above Tầng 1 (`-10.0%`).
"""

from __future__ import annotations

import asyncio
from datetime import date
from unittest.mock import AsyncMock

import pytest

from app.domain.agents.market_surveillance import MarketSurveillanceAgent
from app.domain.agents.portfolio_risk import PortfolioRiskAgent
from app.domain.repositories.market_data_repository import MarketDataRepository
from app.domain.rules.stop_loss import StopLossEngine
from app.domain.rules.technical_structure import TechnicalStructureSnapshot


def _snap(
    *,
    close: float,
    ma20: float,
    ma50: float,
    swing_low_20d: float,
    recent_higher_low: float | None = None,
) -> TechnicalStructureSnapshot:
    return TechnicalStructureSnapshot(
        close=close,
        ma10=close,
        ma20=ma20,
        ma50=ma50,
        ma200=ma50,
        ma20_slope_pct=1.2,
        ma50_slope_pct=0.8,
        ma20_volume=10_000_000.0,
        swing_low_20d=swing_low_20d,
        swing_low_60d=swing_low_20d,
        recent_higher_low=recent_higher_low,
        resistance_20d=close * 1.08,
        resistance_60d=close * 1.12,
        distance_to_resistance_pct=8.0,
        extension_vs_ma20_pct=((close - ma20) / ma20 * 100.0) if ma20 > 0 else 0.0,
        higher_high_higher_low=recent_higher_low is not None,
        price_structure="BREAKOUT_UPTREND",
        up_down_vol_ratio_10d=1.3,
        cmf_20d=0.22,
        obv_slope_10d=1.1,
        stock_dist_days_10d=1,
        foreign_net_10d=0.0,
        money_flow_state="ACCUMULATING",
        rs_20d=0.04,
        big_picture_score=81.0,
    )


def test_market_surveillance_exports_vnindex_change_pct_and_risk_avoids_false_divergence(monkeypatch):
    """Bug #1: On a red VNINDEX session (-0.70%) with low breadth (22% > MA20) and 3 dist days,
    `is_divergence` ('Xanh vỏ đỏ lòng') MUST be False (NEUTRAL PASS, NOT DETERIORATING REDUCE_SIZE)."""

    async def _run():
        # 1. MarketSurveillanceAgent must export vni_return & vnindex_change_pct in data
        surv = MarketSurveillanceAgent()
        monkeypatch.setattr(surv, "publish_event", AsyncMock())
        res_surv = await surv.process({
            "current_time": "2026-11-13T09:45:00+07:00",
            "is_replay": True,
            "check_db_status": False,
            "market_pulse": {"vni_return": -0.0070, "breadth_above_ma50_pct": 32.5},
            "df_vni": None,
            "vn30_returns": {"VCB": -0.006, "FPT": -0.008},
            "vn30_weights": {"VCB": 0.5, "FPT": 0.5},
        })
        surv_data = res_surv["data"]
        assert surv_data.get("vni_return") == pytest.approx(-0.0070, abs=1e-6)
        assert surv_data.get("vnindex_change_pct") == pytest.approx(-0.0070, abs=1e-6)

        # 2. PortfolioRiskAgent hydrating VNINDEX bars when vnindex_change_pct is omitted must derive -0.70%
        def _fake_get_ohlcv(self, symbol: str, start_date=None, end_date=None, limit: int = 60):
            assert symbol == "VNINDEX"
            # DESC order: latest bar dropped -0.70% (1746.90 -> 1734.75) on lower volume
            bars = [
                {"time": "2026-11-12", "close": 1734.75, "volume": 600_000_000},
                {"time": "2026-11-11", "close": 1746.90, "volume": 700_000_000},
            ]
            for i in range(25):
                bars.append({"time": f"2026-10-{30 - min(i, 28):02d}", "close": 1750.0, "volume": 650_000_000})
            return bars

        monkeypatch.setattr(MarketDataRepository, "get_ohlcv", _fake_get_ohlcv)
        risk_agent = PortfolioRiskAgent()
        monkeypatch.setattr(risk_agent, "publish_event", AsyncMock())
        res_risk = await risk_agent.process({
            "target_date": date(2026, 11, 13),
            "market_data_date": date(2026, 11, 12),
            "portfolio": {
                "total_nav": 1_000_000_000.0,
                "peak_nav": 1_000_000_000.0,
                "cash_vnd": 1_000_000_000.0,
                "positions": {},
                "returns_series": [],  # forces VNINDEX bar hydration
            },
            "market_context": {
                "distribution_days": 3,
                "breadth_ma20_pct": 22.0,  # < 25%, which previously triggered false divergence when chg defaulted to 0.0!
                "regime": "RANGE_BOUND",
            },
        })
        breadth_info = res_risk["data"]["market_breadth"]
        assert breadth_info["is_divergence"] is False
        assert breadth_info["health_tier"] == "NEUTRAL"
        assert breadth_info["action_recommended"] == "PASS"

    asyncio.run(_run())


def test_dynamic_support_prevents_layer_inversion_without_touching_healthy_bases():
    """Bug #2: Verify non-inverted Tầng 3 structural support across all structural archetypes."""
    # Case 1: Healthy tight base (`swing_low_20d >= entry * 0.91`, e.g. DHC -5.02%) -> UNTOUCHED!
    dhc = _snap(
        close=36_000.0,
        ma20=36_200.0,
        ma50=34_028.0,
        swing_low_20d=34_194.29,
        recent_higher_low=35_154.68,  # tight -2.35% HL must NOT override healthy -5.02% 20d swing low!
    )
    sup_dhc, lbl_dhc = dhc.compute_dynamic_support(entry_price=36_000.0, peak_pnl_pct=0.0)
    assert sup_dhc == pytest.approx(34_194.29, abs=0.05)
    assert lbl_dhc == "BASE_SWING_LOW_SUPPORT"

    # Case 2: Stretched V-bottom (`swing_low_20d = -21.7%`) WITH valid `recent_higher_low` (`-6.59%`, e.g. PVT)
    pvt = _snap(
        close=20_500.0,
        ma20=19_180.0,
        ma50=19_047.0,
        swing_low_20d=16_050.0,
        recent_higher_low=19_150.0,
    )
    sup_pvt, lbl_pvt = pvt.compute_dynamic_support(entry_price=20_500.0, peak_pnl_pct=0.03)
    assert sup_pvt == pytest.approx(19_150.0, abs=1.0)
    assert sup_pvt > 20_500.0 * 0.90  # strictly above Tầng 1 -10% Capital Stop!
    assert "STRUCTURAL_SUPPORT" in lbl_pvt

    # Case 3: Stretched V-bottom (`swing_low_20d = -16.67%`) WITHOUT `recent_higher_low`, bought above MA20/MA50 (e.g. KDH)
    kdh = _snap(
        close=14_000.0,
        ma20=14_877.5,
        ma50=14_794.0,
        swing_low_20d=12_750.0,
        recent_higher_low=None,
    )
    sup_kdh, _ = kdh.compute_dynamic_support(entry_price=15_300.0, peak_pnl_pct=0.055)
    assert sup_kdh == pytest.approx(14_794.0 * 0.99, abs=1.0)  # ~14,646 (-4.27% below entry, 1% below MA50)
    assert sup_kdh > 15_300.0 * 0.90

    # StopLossEngine must fire Tầng 3 STRUCTURAL_BREAKDOWN when KDH closes at 14,000 on 1.6x MA20 volume!
    engine = StopLossEngine()
    order = engine.check_position(
        ticker="KDH",
        quantity=4_200,
        entry_price=15_300.0,
        current_price=14_000.0,  # -8.5% (not yet -10% Capital Stop, but deep break below MA20/MA50!)
        nav=1_000_000_000.0,
        available_shares=4_200,
        market_data={
            "peak_price": 16_150.0,
            "is_near_close": True,
            "technical_structure": kdh,
            "session_candle": {
                "open": 14_950.0,
                "high": 15_000.0,
                "low": 13_950.0,
                "close": 14_000.0,
                "volume": 17_947_800.0,
            },
            "daily_ma20_volume": 11_000_000.0,
        },
    )
    assert order is not None
    assert order.rule_level == "STRUCTURAL_BREAKDOWN"
    assert order.quantity == 4_200
