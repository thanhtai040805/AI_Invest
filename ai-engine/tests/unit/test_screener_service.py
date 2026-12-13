"""Unit & seam contract tests for ScreenerService and repository LATERAL SQL optimizations."""

from datetime import date
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.domain.repositories.financial_repository import FinancialRepository
from app.domain.repositories.market_data_repository import MarketDataRepository
from app.domain.services.screener_service import ScreenerService


@pytest.mark.asyncio
async def test_screener_service_never_triggers_remote_fundamentals_fanout_and_prefilters_candidates():
    service = ScreenerService()

    snapshot = {
        "stocks": [
            {"symbol": "FPT", "exchange": "HOSE", "price": 130_000, "changePercent": 2.5, "volume": 2_000_000, "marketCap": 190_000_000_000_000},
            {"symbol": "MBB", "exchange": "HOSE", "price": 24_000, "changePercent": 1.2, "volume": 12_000_000, "marketCap": 125_000_000_000_000},
            {"symbol": "ILLIQ", "exchange": "HOSE", "price": 8_000, "changePercent": 0.5, "volume": 5_000, "marketCap": 100_000_000_000},
        ]
    }

    tech_mock = MagicMock(return_value={"FPT": {"rsi_14": 58.5}, "MBB": {"rsi_14": 46.0}})
    ratios_mock = MagicMock(return_value={
        "FPT": {"pe": 22.0, "pb": 5.0, "roe": 0.26, "de": 0.45},
        "MBB": {"pe": 7.5, "pb": 1.2, "roe": 21.0, "de": None},  # Missing D/E must NOT fan out
    })
    service._market_data_repository.get_latest_technical_indicators_for_symbols = tech_mock
    service._financial_repository.get_latest_screening_ratios_for_symbols = ratios_mock

    with patch("app.domain.services.screener_service.market_data_svc") as mock_mds:
        mock_mds.get_snapshot = AsyncMock(return_value=snapshot)
        mock_mds.get_fundamentals = AsyncMock(side_effect=AssertionError("get_fundamentals must NEVER be called in hot screener path"))

        result = await service.screen({
            "volumeMin": 100_000,
            "roeMin": 15,
            "peMax": 25,
            "sort": "roe",
            "sortDir": "desc",
        })

    # Pre-filtering must drop ILLIQ before hitting DB repositories
    tech_mock.assert_called_once_with(["FPT", "MBB"], ["rsi_14"])
    ratios_mock.assert_called_once_with(["FPT", "MBB"])
    mock_mds.get_fundamentals.assert_not_called()

    assert result["total"] == 2
    assert [s["symbol"] for s in result["stocks"]] == ["FPT", "MBB"]
    assert result["stocks"][0]["roe"] == pytest.approx(26.0)
    assert result["stocks"][1]["de"] is None


def test_market_data_repository_uses_lateral_jsonb_field_projection():
    storage = MagicMock()
    storage.fetch_all.return_value = [("FPT", 61.2), ("MBB", 44.8)]
    repo = MarketDataRepository(storage=storage)

    res = repo.get_latest_technical_indicators_for_symbols(["fpt", "MBB"], fields=["rsi_14"])

    assert res == {"FPT": {"rsi_14": 61.2}, "MBB": {"rsi_14": 44.8}}
    sql, params = storage.fetch_all.call_args[0]
    assert "LATERAL" in sql
    assert "ORDER BY calc_date DESC" in sql
    assert "LIMIT 1" in sql
    assert "rsi_14" in sql
    assert params == (["FPT", "MBB"],)


def test_financial_repository_live_uses_lateral_quarterly_with_yearly_fallback_and_pit_stays_strict():
    storage = MagicMock()
    storage.fetch_all.return_value = [("MBB", 7.2, 1.3, 21.4, None)]
    repo = FinancialRepository(storage=storage)

    # Live screener (as_of=None) uses fast LATERAL quarterly + yearly fallback
    live = repo.get_latest_screening_ratios_for_symbols(["MBB"])
    assert live["MBB"]["pe"] == 7.2
    live_sql, live_params = storage.fetch_all.call_args[0]
    assert "LATERAL" in live_sql
    assert "frequency = 'quarterly'" in live_sql
    assert "frequency = 'yearly'" in live_sql
    assert live_params == (["MBB"],)

    # Historical PIT replay (as_of provided) preserves statutory available_at <= as_of
    storage.fetch_all.reset_mock()
    repo.get_latest_screening_ratios_for_symbols(["MBB"], as_of=date(2025, 6, 30))
    pit_sql, pit_params = storage.fetch_all.call_args[0]
    assert "available_at <= %s" in pit_sql
    assert pit_params == (["MBB"], date(2025, 6, 30))
