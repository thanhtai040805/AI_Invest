import asyncio
from datetime import datetime
from unittest.mock import patch

from app.infrastructure.external_api.market_data_service import MarketDataService, TZ_VN


def test_1m_ohlcv_reads_local_redis_before_external_rest():
    svc = MarketDataService()
    rest_called = False

    async def fake_rest(*args, **kwargs):
        nonlocal rest_called
        rest_called = True
        return {"symbol": "HPG", "interval": "1m", "data": [{"time": "2026-12-03T09:15:00+07:00", "open": 20100, "high": 20150, "low": 20050, "close": 20100, "volume": 5000}], "source": "dnse-rest"}

    redis_bars = [
        {"timestamp": "2026-12-03T09:15:00+07:00", "open": 20100, "high": 20150, "low": 20050, "close": 20100, "volume": 12000},
        {"timestamp": "2026-12-03T09:16:00+07:00", "open": 20100, "high": 20200, "low": 20100, "close": 20150, "volume": 8500},
    ]

    with (
        patch.object(svc, "_fetch_rest_ohlcv", side_effect=fake_rest),
        patch("app.infrastructure.external_api.market_data_service.get_sorted_set_range", return_value=list(redis_bars)),
        patch.object(svc._hub, "get_ohlc_live", return_value=None),
    ):
        res = asyncio.run(svc._get_ohlcv_raw("HPG", "1m", limit=450))

    assert rest_called is False, "1m OHLCV should serve from local Redis without blocking on external REST"
    assert res["source"] == "dnse-ws"
    assert len(res["data"]) == 2


def test_1d_ohlcv_scopes_redis_minute_scan_to_today_vn_midnight():
    svc = MarketDataService()
    captured_min_scores = []

    def fake_zrange(key, min_score="-inf", max_score="+inf", with_scores=False):
        captured_min_scores.append(min_score)
        return []

    pg_bars = [
        {"time": "2026-12-02", "open": 20300.0, "high": 20350.0, "low": 20050.0, "close": 20100.0, "volume": 7730000},
    ]

    with (
        patch("app.infrastructure.external_api.market_data_service._query_pg_ohlcv", return_value=pg_bars),
        patch("app.infrastructure.external_api.market_data_service.get_sorted_set_range", side_effect=fake_zrange),
    ):
        res = asyncio.run(svc._get_ohlcv_raw("HPG", "1D", limit=450))

    assert len(res["data"]) == 1
    assert len(captured_min_scores) == 1
    today_midnight = datetime.now(TZ_VN).replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
    assert isinstance(captured_min_scores[0], (int, float)), f"Expected numeric today min_score, got {captured_min_scores[0]!r}"
    assert abs(captured_min_scores[0] - today_midnight) < 5
