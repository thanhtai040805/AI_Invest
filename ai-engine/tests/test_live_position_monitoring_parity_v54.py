"""TDD Parity Suite (IOS v5.4): Live PositionMonitoringAgent vs 44-Session Replay Parity.

Covers the 6 code-review findings:
1. `TIME_STOP` (`urgency="MEDIUM"`) auto-dispatches to `trade_execution` in live mode, and
   `PositionMonitoringAgent` defaults `expected_timeline_days` to `30` (matching `StopLossEngine`).
2. Live `PositionMonitoringAgent` (`market_ticks={}`) hydrates today's accumulated `session_candle`
   from `ohlcv_intraday_1m` so `CONFIRMED_DISTRIBUTION` fires and hammer recoveries block panic-sells.
3. Same-day partial-sell guard (`get_same_day_sold_tickers`) prevents 60-second `PositionMonitoringDaemon`
   ticks from double-selling a `REDUCE_50_PCT` (`CONFIRMED_DISTRIBUTION` / `TIME_STOP`) position into 100%,
   while preserving `CONFIRMED_CAPITAL_STOP` emergency protection.
4. `DailyInvestmentPipeline._monitor_open_positions()` passes `current_time` so morning `09:45 ICT`
   `CRISIS_LOCKDOWN` scans evaluate with `is_near_close=False` instead of defaulting to near-close.
5. `PositionMonitoringAgent` hydrates `technical_structure` strictly up to `eval_dt.date() - 1 day`
   with `limit=220` (preventing `15:15` EOD look-ahead into `swing_low_20d` and giving `ma200` 200 bars)
   and prunes stale dates from `_structure_cache`.
6. `PortfolioRiskAgent` DB-error fallback handles `list`-shaped `positions` without `ValueError`, and
   `PortfolioOptimizer` safely ignores `NaN` entries in `corr_matrix`.
"""

from __future__ import annotations

import asyncio
from datetime import date, datetime, timedelta
from unittest.mock import AsyncMock
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

from app.core.registry import AgentRegistry
from app.domain.agents.portfolio_risk import PortfolioRiskAgent
from app.domain.agents.position_monitoring import PositionMonitoringAgent
from app.domain.pipeline.daily_pipeline_orchestrator import DailyInvestmentPipeline
from app.domain.repositories.market_data_repository import MarketDataRepository
from app.domain.repositories.portfolio_repository import PortfolioRepository
from app.domain.rules.optimizer import PortfolioOptimizer

VN_TZ = ZoneInfo("Asia/Ho_Chi_Minh")


class _StubStorage:
    def __init__(self, rows=None):
        self.rows = rows if rows is not None else []
        self.calls: list[tuple[str, tuple]] = []

    def fetch_all(self, query: str, params: tuple = ()):
        self.calls.append((query, params))
        return list(self.rows)

    def execute(self, query: str, params: tuple = ()):
        self.calls.append((query, params))


class _DummyPortfolioRepo:
    def __init__(self, sold_today: set[str] | None = None, account_id: str = "acc-live-parity"):
        self.account_id = account_id
        self.sold_today = set(sold_today or set())
        self.storage = _StubStorage()
        self.same_day_queries: list[tuple[str | None, date]] = []

    def get_account_state(self, user_id=None, as_of=None):
        return {
            "account_id": user_id or self.account_id,
            "cash_balance": 800_000_000.0,
            "total_nav": 1_000_000_000.0,
            "peak_nav": 1_000_000_000.0,
            "drawdown_tier": "GREEN",
            "win_rate": 0.5,
        }

    def get_open_positions(self, user_id=None, as_of=None, as_of_time=None):
        return []

    def update_position_peak_price(self, ticker: str, observed_peak: float, user_id=None):
        return observed_peak

    def get_same_day_sold_tickers(self, user_id: str | None, trading_day: date) -> set[str]:
        self.same_day_queries.append((user_id, trading_day))
        return set(self.sold_today)


def _make_daily_bars(
    end_day: date,
    count: int = 80,
    base_close: float = 30.0,
    climax_distribution: bool = False,
) -> list[dict]:
    """Generate synthetic daily OHLCV bars in thousand-VND units (matching `ohlcv_unadjusted`)."""
    bars: list[dict] = []
    start = end_day - timedelta(days=count)
    for i in range(count):
        d = start + timedelta(days=i + 1)
        if climax_distribution and i >= count - 15:
            # Strong run-up into resistance + heavy down-volume distribution days
            step = (i - (count - 15))
            if step % 3 == 2:
                o = base_close + 4.8
                h = base_close + 5.2
                l = base_close + 3.6
                c = base_close + 3.7  # red weak close on high volume -> distribution day
                v = 2_400_000
            else:
                o = base_close + 3.8 + step * 0.12
                h = o + 0.5
                l = o - 0.2
                c = o + 0.35
                v = 1_100_000
        else:
            c = base_close + (i * 0.01)
            o = c - 0.05
            h = c + 0.15
            l = c - 0.15
            v = 1_000_000
        bars.append({
            "time": d.isoformat(),
            "open": round(o, 2),
            "high": round(h, 2),
            "low": round(l, 2),
            "close": round(c, 2),
            "volume": v,
        })
    bars.reverse()  # `MarketDataRepository.get_ohlcv` returns DESC order
    return bars


def test_time_stop_medium_urgency_dispatches_to_agent08_with_30d_default_timeline(monkeypatch):
    """Finding #1 & #5a: Holding 20 days (>50% of 30d default timeline) at +0.5% PnL must trigger
    TIME_STOP (urgency='MEDIUM') AND dispatch to `trade_execution` when `auto_dispatch=True`."""

    async def _run():
        dispatched: list[tuple[str, dict]] = []

        async def _fake_dispatch(agent_name: str, payload: dict):
            dispatched.append((agent_name, payload))
            return {
                "status": "SUCCESS",
                "result": {
                    "data": {
                        "status": "EXECUTED",
                        "ticker": payload["order_instruction"]["ticker"],
                        "shares": payload["order_instruction"]["quantity"],
                    }
                },
            }

        monkeypatch.setattr(AgentRegistry, "dispatch", _fake_dispatch)
        repo = _DummyPortfolioRepo()
        agent = PositionMonitoringAgent(repository=repo, market_data_repo=None, auto_dispatch=True)
        monkeypatch.setattr(agent, "_market_data_repo", object())  # no DB calls needed

        res = await agent.process({
            "current_time": "2026-09-22T14:20:00+07:00",
            "nav": 1_000_000_000.0,
            "auto_dispatch": True,
            "positions": [{
                "ticker": "VNM",
                "user_id": "acc-live-parity",
                "quantity": 2_000,
                "available_shares": 2_000,
                "entry_price": 60_000.0,
                "current_price": 60_300.0,  # +0.5% stagnant PnL, 12% NAV -> REDUCE_50_PCT (1,000 shares)
                "holding_days": 20,  # > 15 days (50% of 30d default timeline), NO expected_timeline_days override
            }],
        })

        data = res["data"]
        assert data["stop_loss_triggered"] is True
        assert len(data["stop_loss_orders"]) == 1
        order = data["stop_loss_orders"][0]
        assert order["rule_level"] == "TIME_STOP"
        assert order["urgency"] == "MEDIUM"
        assert order["quantity"] == 1_000
        assert order.get("dispatch_status") == "EXECUTED_BY_AGENT_08"
        assert len(dispatched) == 1
        assert dispatched[0][0] == "trade_execution"

    asyncio.run(_run())


def test_live_agent09_hydrates_intraday_session_candle_for_distribution_and_hammer(monkeypatch):
    """Finding #2: When `market_ticks` is empty (live PositionMonitoringDaemon), Agent-09 must
    hydrate today's accumulated `session_candle` from `market_data_repo.get_intraday_session_candle`."""

    class _LiveMarketRepo:
        def __init__(self, bars: list[dict], live_price: float, session_candle: dict):
            self._bars = bars
            self._live_price = live_price
            self._session_candle = session_candle
            self.candle_calls: list[tuple[str, date]] = []

        def get_realtime_or_latest_price(self, symbol, allow_eod_fallback=False, socket_only=True):
            return self._live_price

        def get_ohlcv(self, symbol, start_date=None, end_date=None, limit=100):
            return self._bars

        def get_intraday_session_candle(self, symbol: str, trading_day: date, up_to_time=None):
            self.candle_calls.append((symbol, trading_day))
            return dict(self._session_candle)

    async def _run():
        # Case A: Extended/resistance structure + heavy bearish rejection session candle -> CONFIRMED_DISTRIBUTION
        climax_bars = _make_daily_bars(date(2026, 9, 21), count=80, base_close=30.0, climax_distribution=True)
        dist_repo = _LiveMarketRepo(
            bars=climax_bars,
            live_price=38_800.0,  # > +10% extended above MA20 (~34.3k) with >=2 prior distribution days
            session_candle={
                "open": 40_200.0,
                "high": 40_600.0,
                "low": 38_600.0,
                "close": 38_800.0,  # weak red close at 10% of session range, range > 5%
                "volume": 2_800_000.0,  # > 1.5x MA20 volume
            },
        )
        agent_dist = PositionMonitoringAgent(
            repository=_DummyPortfolioRepo(),
            market_data_repo=dist_repo,
            auto_dispatch=False,
        )
        res_dist = await agent_dist.process({
            "current_time": "2026-09-22T14:22:00+07:00",
            "nav": 1_000_000_000.0,
            "positions": [{
                "ticker": "SSI",
                "quantity": 3_000,
                "available_shares": 3_000,
                "entry_price": 31_000.0,
                # No current_price and no market_ticks -> live daemon path!
            }],
        })
        assert dist_repo.candle_calls == [("SSI", date(2026, 9, 22))]
        orders_dist = res_dist["data"]["stop_loss_orders"]
        assert len(orders_dist) == 1
        assert orders_dist[0]["rule_level"] == "CONFIRMED_DISTRIBUTION"

        # Case B: Heavy loss (-10.4%) BUT strong intraday hammer recovery candle -> DO NOT panic-sell!
        calm_bars = _make_daily_bars(date(2026, 9, 21), count=80, base_close=100.0, climax_distribution=False)
        hammer_repo = _LiveMarketRepo(
            bars=calm_bars,
            live_price=91_800.0,
            session_candle={
                "open": 90_000.0,
                "high": 92_000.0,
                "low": 87_000.0,   # deep morning flush (-5.4% intraday range)
                "close": 91_800.0, # green close at 96% of session range -> is_hammer_recovery=True!
                "volume": 1_500_000.0,
            },
        )
        agent_hammer = PositionMonitoringAgent(
            repository=_DummyPortfolioRepo(),
            market_data_repo=hammer_repo,
            auto_dispatch=False,
        )
        res_hammer = await agent_hammer.process({
            "current_time": "2026-09-22T14:22:00+07:00",
            "nav": 1_000_000_000.0,
            "positions": [{
                "ticker": "FPT",
                "quantity": 1_000,
                "available_shares": 1_000,
                "entry_price": 102_500.0,  # -10.44% stock PnL (heavy_loss=True, extreme_loss=False)
                "swing_low": 85_000.0,
            }],
        })
        assert res_hammer["data"]["stop_loss_orders"] == []

    asyncio.run(_run())


def test_same_day_partial_sell_guard_prevents_60s_double_sell_while_keeping_emergency_stop():
    """Finding #3: Once `SSI` has a filled SELL on `eval_dt.date()`, a subsequent 60s tick in the
    same session must NOT fire `TIME_STOP` or `CONFIRMED_DISTRIBUTION` again, while still allowing
    `CONFIRMED_CAPITAL_STOP` if the remaining shares crash past the extreme-loss floor."""

    async def _run():
        repo = _DummyPortfolioRepo(sold_today={"SSI"})
        agent = PositionMonitoringAgent(repository=repo, market_data_repo=object(), auto_dispatch=False)

        # Subcase A: Remaining half of SSI still matches TIME_STOP at 14:16 -> suppressed!
        res_partial = await agent.process({
            "current_time": "2026-09-22T14:16:00+07:00",
            "nav": 1_000_000_000.0,
            "positions": [{
                "ticker": "SSI",
                "user_id": "acc-live-parity",
                "quantity": 1_500,
                "available_shares": 1_500,
                "entry_price": 30_000.0,
                "current_price": 30_100.0,
                "holding_days": 22,
                "expected_timeline_days": 30,
            }],
        })
        assert repo.same_day_queries == [("acc-live-parity", date(2026, 9, 22))]
        assert res_partial["data"]["stop_loss_orders"] == []

        # Subcase B: Remaining half of SSI crashes -15% -> CONFIRMED_CAPITAL_STOP still executes!
        res_emergency = await agent.process({
            "current_time": "2026-09-22T14:25:00+07:00",
            "nav": 1_000_000_000.0,
            "positions": [{
                "ticker": "SSI",
                "user_id": "acc-live-parity",
                "quantity": 1_500,
                "available_shares": 1_500,
                "entry_price": 30_000.0,
                "current_price": 25_200.0,  # -16% crash -> extreme_loss
                "holding_days": 22,
            }],
        })
        assert len(res_emergency["data"]["stop_loss_orders"]) == 1
        assert res_emergency["data"]["stop_loss_orders"][0]["rule_level"] == "CONFIRMED_CAPITAL_STOP"

    asyncio.run(_run())


def test_daily_pipeline_monitor_open_positions_passes_current_time_morning_no_sell(monkeypatch):
    """Finding #4: `DailyInvestmentPipeline._monitor_open_positions` during a 09:45 morning
    CRISIS_LOCKDOWN scan must pass `current_time` so Agent-09 evaluates with `is_near_close=False`."""

    async def _run():
        repo = _DummyPortfolioRepo()
        agent = PositionMonitoringAgent(repository=repo, market_data_repo=object(), auto_dispatch=False)
        captured_payloads: list[dict] = []

        async def _route_to_agent09(agent_name: str, payload: dict):
            assert agent_name == "position_monitoring"
            captured_payloads.append(payload)
            # Simulate live socket price on positions for morning check
            enriched = dict(payload)
            enriched["positions"] = [
                {**p, "current_price": 26_500.0}  # -11.7% morning dip at 09:45 -> must NOT sell before 14:15!
                for p in payload.get("positions", [])
            ]
            res = await agent.process(enriched)
            return {"status": "SUCCESS", "result": res}

        monkeypatch.setattr(AgentRegistry, "dispatch", _route_to_agent09)
        pipeline = DailyInvestmentPipeline()
        morning_ts = datetime(2026, 9, 22, 9, 45, tzinfo=VN_TZ)
        orders = await pipeline._monitor_open_positions(
            {
                "total_nav": 1_000_000_000.0,
                "positions": [{
                    "ticker": "HPG",
                    "shares": 10_000,
                    "available_shares": 10_000,
                    "average_price": 30_000.0,
                }],
            },
            is_bear_defense=True,
            current_time=morning_ts,
        )
        assert len(captured_payloads) == 1
        assert "current_time" in captured_payloads[0]
        assert captured_payloads[0]["current_time"].startswith("2026-09-22T09:45:00")
        assert orders == []

    asyncio.run(_run())


def test_structure_hydration_excludes_today_eod_bar_uses_limit_220_and_prunes_cache():
    """Finding #5b: At 15:15 EOD without `market_data_date`, `get_ohlcv` must be called with
    `end_date = eval_dt.date() - 1 day` and `limit=220`, and stale dates in `_structure_cache`
    must be evicted."""

    class _SpyMarketRepo:
        def __init__(self):
            self.ohlcv_calls: list[tuple[str, date | None, int]] = []

        def get_ohlcv(self, symbol: str, start_date=None, end_date=None, limit: int = 100):
            self.ohlcv_calls.append((symbol, end_date, limit))
            return _make_daily_bars(date(2026, 9, 21), count=210, base_close=40.0)

        def get_intraday_session_candle(self, symbol: str, trading_day: date, up_to_time=None):
            return None

    async def _run():
        spy = _SpyMarketRepo()
        agent = PositionMonitoringAgent(
            repository=_DummyPortfolioRepo(),
            market_data_repo=spy,
            auto_dispatch=False,
        )
        agent._structure_cache[("OLD", "2026-09-18")] = None

        await agent.process({
            "current_time": "2026-09-22T15:15:00+07:00",
            "nav": 1_000_000_000.0,
            "positions": [{
                "ticker": "ACB",
                "quantity": 2_000,
                "available_shares": 2_000,
                "entry_price": 40_000.0,
                "current_price": 40_500.0,
            }],
        })

        assert spy.ohlcv_calls == [("ACB", date(2026, 9, 21), 220)]
        assert ("OLD", "2026-09-18") not in agent._structure_cache
        assert ("ACB", "2026-09-21") in agent._structure_cache

    asyncio.run(_run())


def test_portfolio_risk_list_positions_fallback_optimizer_nan_and_repo_helpers(monkeypatch):
    """Finding #6 & Repository Helpers:
    - `PortfolioRiskAgent` DB-error fallback accepts `positions` as `list[dict]`.
    - `PortfolioOptimizer` ignores `NaN` in `corr_matrix`.
    - `MarketDataRepository.get_intraday_session_candle` normalizes `<1000` prices to VND.
    - `PortfolioRepository.get_same_day_sold_tickers` queries `orders` with Vietnam trading date.
    """
    # 1. MarketDataRepository.get_intraday_session_candle (<1000 unit normalization + volume sum)
    md_storage = _StubStorage(rows=[
        # (open_first, high_max, low_min, close_last, vol_sum) or 1m bar rows
        (datetime(2026, 9, 22, 9, 15, tzinfo=VN_TZ), 28.5, 29.0, 28.4, 28.8, 100_000, "DNSE_TRADES_RAW"),
        (datetime(2026, 9, 22, 14, 15, tzinfo=VN_TZ), 28.8, 29.4, 28.1, 28.2, 250_000, "DNSE_TRADES_RAW"),
    ])
    md_repo = MarketDataRepository(storage=md_storage)
    candle = md_repo.get_intraday_session_candle(
        "SSI",
        date(2026, 9, 22),
        datetime(2026, 9, 22, 14, 20, tzinfo=VN_TZ),
    )
    assert candle is not None
    assert candle["open"] == 28_500.0
    assert candle["high"] == 29_400.0
    assert candle["low"] == 28_100.0
    assert candle["close"] == 28_200.0
    assert candle["volume"] == 350_000.0

    # 2. PortfolioRepository.get_same_day_sold_tickers
    pf_storage = _StubStorage(rows=[("ssi ",), ("PVT",)])
    pf_repo = PortfolioRepository(storage=pf_storage)
    sold = pf_repo.get_same_day_sold_tickers("user-123", date(2026, 9, 22))
    assert sold == {"SSI", "PVT"}
    assert pf_storage.calls[-1][1] == ("user-123", date(2026, 9, 22))

    # 3. PortfolioOptimizer NaN guard in corr_matrix
    opt = PortfolioOptimizer(min_positions=1, max_positions=4)
    corr_df = pd.DataFrame(
        [[1.0, np.nan], [np.nan, 1.0]],
        index=["FPT", "MWG"],
        columns=["FPT", "MWG"],
    )
    cands_df = pd.DataFrame([
        {"symbol": "FPT", "sector": "Tech", "css": 82.0},
        {"symbol": "MWG", "sector": "Retail", "css": 79.0},
    ])
    assert opt.optimize_selection(cands_df, corr_df, 1_000_000_000.0) == ["FPT", "MWG"]
    selected, _ = opt.rank_and_select_finalists(
        finalists=[
            {"ticker": "FPT", "sector": "Tech", "playbook_score": 82.0, "cts_score": 25.0},
            {"ticker": "MWG", "sector": "Retail", "playbook_score": 79.0, "cts_score": 28.0},
        ],
        existing_positions=[],
        total_nav=1_000_000_000.0,
        max_positions=4,
        corr_matrix=corr_df,
    )
    assert [s["ticker"] for s in selected] == ["FPT", "MWG"]

    # 4. PortfolioRiskAgent DB-error fallback with list-shaped positions (when total_nav omitted)
    async def _run_risk():
        def _broken_account_state(self, *args, **kwargs):
            raise RuntimeError("DB connection lost")

        monkeypatch.setattr(PortfolioRepository, "get_account_state", _broken_account_state)
        risk_agent = PortfolioRiskAgent()
        monkeypatch.setattr(risk_agent, "publish_event", AsyncMock())
        res = await risk_agent.process({
            "portfolio": {
                "positions": [
                    {"ticker": "FPT", "shares": 1_000, "current_price": 100_000.0, "sector": "Tech"},
                ],
                "returns_series": [0.002, -0.003, 0.004] * 15,
            },
            "market_context": {"distribution_days": 1, "regime": "SIDEWAYS"},
        })
        assert "data" in res

    asyncio.run(_run_risk())
