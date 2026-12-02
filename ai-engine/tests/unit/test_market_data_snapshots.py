import json
from datetime import datetime, timedelta
from types import SimpleNamespace

from app.infrastructure.external_api.sector_heatmap import build_sector_heatmap
from app.infrastructure.external_api.dnse import redis_pub, stream_hub
from app.infrastructure.data_pipelines import ohlcv_backfill


def test_stock_master_sync_keeps_ssi_and_preserves_capital_when_dnse_omits_it(monkeypatch):
    assert ohlcv_backfill.is_real_stock("SSI")
    assert ohlcv_backfill.is_real_stock("SHB")
    assert not ohlcv_backfill.is_real_stock("FUEVFVND")
    assert not ohlcv_backfill.is_real_stock("CSSI2501")
    assert not ohlcv_backfill.is_real_stock("SSIAM")
    capitals = [None, 0, -1, "bad", float("nan"), float("inf"), 123456]
    instruments = [{"symbol": "SSI" if index == 0 else f"STOCK{index}", "marketCap": cap} for index, cap in enumerate(capitals)]
    statements = []
    cursor = SimpleNamespace(execute=lambda sql, params=None: statements.append((sql, params)), fetchall=lambda: [], close=lambda: None)
    connection = SimpleNamespace(cursor=lambda: cursor, commit=lambda: None, close=lambda: None)
    monkeypatch.setattr(ohlcv_backfill, "get_settings", lambda: SimpleNamespace(dnse_api_key="", dnse_api_secret="", dnse_base_url=""))
    monkeypatch.setattr(ohlcv_backfill, "DNSEClient", lambda **kwargs: object())
    monkeypatch.setattr(ohlcv_backfill, "get_all_stocks", lambda client, exchanges: instruments)
    monkeypatch.setattr(ohlcv_backfill, "get_db_conn", lambda: connection)

    assert ohlcv_backfill.sync_stocks() == len(instruments)
    upserts = [(sql, params) for sql, params in statements if "INSERT INTO stocks" in sql]
    assert [params[5] for _, params in upserts] == [None] * 6 + [123456]
    assert all("market_cap = COALESCE(EXCLUDED.market_cap, stocks.market_cap)" in sql for sql, _ in upserts)


def test_sector_counts_include_symbols_without_valid_prices_or_reference():
    sectors = build_sector_heatmap([
        {"sector": "BANKS", "price": 110, "ref": 100},
        {"sector": "BANKS", "price": 120},
        {"sector": "REAL_ESTATE", "price": 0},
        {"sector": "FINANCIAL_SERVICES", "price": 100, "ref": 100, "marketCap": 58e12},
    ])
    by_name = {sector["name"]: sector for sector in sectors}
    assert sum(sector["count"] for sector in sectors) == 4
    assert sectors[0]["name"] == "BANKS"
    assert by_name["BANKS"]["change"] == 10
    assert by_name["REAL_ESTATE"]["change"] is None
    assert by_name["FINANCIAL_SERVICES"]["marketCapCount"] == 1
    assert by_name["BANKS"]["marketCapCount"] == 0


def test_sector_heatmap_requires_95pct_cap_coverage_or_falls_back_to_equal_weight():
    # Exact PROD failure mode: only SSI has marketCap in FINANCIAL_SERVICES -> must fall back to equal-weight
    partial = build_sector_heatmap([
        {"sector": "FINANCIAL_SERVICES", "price": 98, "ref": 100, "marketCap": 58e12},
        {"sector": "FINANCIAL_SERVICES", "price": 104, "ref": 100, "marketCap": 0},
        {"sector": "FINANCIAL_SERVICES", "price": 104, "ref": 100},
    ])
    fin = partial[0]
    assert fin["name"] == "FINANCIAL_SERVICES"
    assert fin["change"] == 2.0  # (-2 + 4 + 4) / 3, NOT -2.0 from SSI alone
    assert fin["weighting"] == "equal"
    assert fin["degraded"] is True
    assert abs(fin["capCoverage"] - round(1 / 3, 4)) < 1e-6

    # 95% boundary: 19/20 capped -> cap-weighted; 18/20 capped -> equal-weighted
    banks_95 = [
        {"sector": "BANKS", "price": 101, "ref": 100, "marketCap": 10e12}
        for _ in range(19)
    ] + [{"sector": "BANKS", "price": 121, "ref": 100, "marketCap": 0}]
    utils_90 = [
        {"sector": "UTILITIES", "price": 101, "ref": 100, "marketCap": 10e12}
        for _ in range(18)
    ] + [
        {"sector": "UTILITIES", "price": 121, "ref": 100, "marketCap": 0}
        for _ in range(2)
    ]
    boundary = {s["name"]: s for s in build_sector_heatmap(banks_95 + utils_90)}
    assert boundary["BANKS"]["weighting"] == "cap"
    assert boundary["BANKS"]["degraded"] is False
    assert boundary["BANKS"]["capCoverage"] == 0.95
    assert boundary["BANKS"]["change"] == 1.0

    assert boundary["UTILITIES"]["weighting"] == "equal"
    assert boundary["UTILITIES"]["degraded"] is True
    assert boundary["UTILITIES"]["capCoverage"] == 0.9
    assert boundary["UTILITIES"]["change"] == 3.0


def test_security_bands_survive_restart_and_update_an_existing_snapshot(monkeypatch):
    now = datetime.now(stream_hub.TZ_VN)
    security = {"symbol": "FPT", "ceiling": 69500, "floor": 56900, "prevClose": 63200, "lastUpdate": now.isoformat()}
    monkeypatch.setattr(redis_pub, "get_redis", lambda: SimpleNamespace(mget=lambda keys: [json.dumps(security)]))
    hub = stream_hub.DnseStreamHub()
    hub.set_market_universe([{"symbol": "FPT", "exchange": "HOSE", "close": 63.2}])
    hub._quotes["FPT"] = {"price": 63200, "ref": 62800, "ceiling": None, "floor": None, "source": "postgres-eod", "stale": True}
    hub._restore_security_definitions()
    snapshot = hub.get_market_board_snapshot()["stocks"][0]
    assert snapshot["ceiling"] == 69500
    assert snapshot["floor"] == 56900
    assert snapshot["ref"] == 62800
    assert snapshot["priceBandAsOf"] == security["lastUpdate"]
    assert hub._stock_metadata["FPT"]["refPrice"] == 63200
    hub._apply_security_definition({**security, "prevClose": 61000, "lastUpdate": (now - timedelta(days=1)).isoformat()})
    assert hub._stock_metadata["FPT"]["refPrice"] == 63200
    assert not hub._apply_security_definition({"symbol": "FPT", "ceiling": float("nan"), "floor": 1})

    writes = []
    monkeypatch.setattr(stream_hub, "set_cache", lambda key, value, ttl: writes.append((key, value, ttl)))
    monkeypatch.setattr(stream_hub, "publish_json", lambda *args: None)
    monkeypatch.setattr(hub, "_queue_market_flush", lambda: None)
    hub._on_sec_def(SimpleNamespace(symbol="FPT", ceilingPrice=69.5, floorPrice=56.9, basicPrice=63.2))
    assert {key for key, _, _ in writes} == {"stock:FPT:sec_def", "stock:FPT:quote"}
    assert all(ttl == 0 for _, _, ttl in writes)
    assert hub._quotes["FPT"]["ref"] == 62800


def test_stream_hub_loads_universe_without_starting_ws_when_dnse_disabled(monkeypatch):
    monkeypatch.setattr(
        stream_hub,
        "get_settings",
        lambda: SimpleNamespace(dnse_enabled=False, dnse_api_key="key", dnse_api_secret="secret"),
    )
    hub = stream_hub.DnseStreamHub()
    loaded = []
    monkeypatch.setattr(hub, "_load_market_universe", lambda: loaded.append(True))

    hub.start()

    assert loaded == [True]
    assert hub.mode == "disabled"
    assert not hub.is_running
    assert hub._thread is None


def test_ohlcv_series_normalization_avoids_double_scaling_and_preserves_indices():
    from app.infrastructure.external_api.market_data_service import _normalize_ohlcv_series

    kvnd_hpg = [
        {"time": "2012-04-12", "open": 0.98, "high": 1.01, "low": 0.96, "close": 0.99, "volume": 1000},
        {"time": "2012-04-16", "open": 0.98, "high": 1.03, "low": 0.97, "close": 1.03, "volume": 1200},
        {"time": "2026-11-16", "open": 29.50, "high": 29.80, "low": 29.40, "close": 29.69, "volume": 15000},
    ]
    scaled = _normalize_ohlcv_series([dict(r) for r in kvnd_hpg], "HPG")
    assert [r["close"] for r in scaled] == [990.0, 1030.0, 29690.0]

    already_vnd = _normalize_ohlcv_series(scaled, "HPG")
    assert [r["close"] for r in already_vnd] == [990.0, 1030.0, 29690.0]

    vnindex = [
        {"time": "2012-04-12", "open": 380.25, "high": 385.10, "low": 378.40, "close": 384.90, "volume": 50000},
        {"time": "2026-11-16", "open": 1740.10, "high": 1752.30, "low": 1738.00, "close": 1746.90, "volume": 70000},
    ]
    idx_out = _normalize_ohlcv_series([dict(r) for r in vnindex], "VNINDEX")
    assert [r["close"] for r in idx_out] == [384.9, 1746.9]
