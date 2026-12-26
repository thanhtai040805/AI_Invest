"""Rule 08 L2 Wire-Boundary (`httpx.MockTransport`) tests for the 100%-Free World-Data Hub.

Verifies every adapter end-to-end across URL construction, query parameters, headers, pacing/retry,
JSON/JSONP parsing, SSRF host allowlist, graceful missing-key handling, and ERROR health on network
failures (zero fabricated fallback rows).
"""

from __future__ import annotations

import json
import logging
from datetime import date
from typing import Any

import httpx
import pytest

from app.domain.rules.market import macro_service
from app.infrastructure.external_api.world_data.base import assert_allowed_url
from app.infrastructure.external_api.world_data.china_futures import (
    fetch_china_futures_prices,
)
from app.infrastructure.external_api.world_data.comtrade import (
    fetch_vietnam_trade_flows,
)
from app.infrastructure.external_api.world_data.dbnomics import fetch_imf_weo_forecasts
from app.infrastructure.external_api.world_data.federal_register import (
    fetch_federal_register_vietnam_events,
)
from app.infrastructure.external_api.world_data.fred import fetch_fred_series
from app.infrastructure.external_api.world_data.tradingview_economics import (
    fetch_tradingview_world_snapshot,
)
from app.infrastructure.external_api.world_data.world_data_hub_service import (
    refresh_world_data_hub,
)


def test_l1_ssrf_host_allowlist_blocks_non_whitelisted_urls() -> None:
    assert assert_allowed_url("https://api.db.nomics.world/v22/datasets/IMF").startswith("https://")
    for bad in (
        "http://api.db.nomics.world/v22/datasets/IMF",
        "https://169.254.169.254/latest/meta-data/",
        "https://evil.example.com/api",
        "file:///etc/passwd",
    ):
        with pytest.raises(ValueError):
            assert_allowed_url(bad)


def test_l2_dbnomics_weo_wire_boundary_and_parse() -> None:
    seen_requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_requests.append(request)
        if request.url.path.endswith("/v22/series/IMF/WEO:latest"):
            return httpx.Response(
                302,
                headers={"Location": "/v22/series/IMF/WEO:2026-04?limit=1"},
            )
        assert request.url.path.endswith("/v22/series/IMF/WEO:2026-04")
        assert request.url.params["observations"] == "1"
        dims = json.loads(request.url.params["dimensions"])
        assert "VNM" in dims["weo-country"]
        assert "NGDP_RPCH" in dims["weo-subject"]
        return httpx.Response(
            200,
            json={
                "series": {
                    "docs": [
                        {
                            "series_code": "VNM.NGDP_RPCH.pcent_change",
                            "dimensions": {"weo-country": "VNM", "weo-subject": "NGDP_RPCH"},
                            "period": ["2025", "2026", "2027"],
                            "value": [6.5, 6.8, "NA"],
                        }
                    ]
                }
            },
        )

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        res = fetch_imf_weo_forecasts(
            countries=("VNM", "USA"),
            indicators=("NGDP_RPCH",),
            min_year=2025,
            max_year=2028,
            client=client,
        )

    assert len(seen_requests) == 2
    assert res.status == "OK"
    assert len(res.rows) == 2
    assert res.rows[0]["vintage"] == "WEO:2026-04"
    assert res.rows[0]["country"] == "VNM"
    assert res.rows[0]["target_year"] == 2025
    assert res.rows[0]["value"] == pytest.approx(6.5)


def test_l2_fred_skips_cleanly_without_key_and_parses_with_key(caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.WARNING):
        skipped = fetch_fred_series(api_key="")
    assert skipped.status == "SKIPPED"
    assert skipped.rows == []
    assert skipped.error == "MISSING_FRED_API_KEY"
    assert any("FRED_API_KEY" in rec.message for rec in caplog.records)

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "api.stlouisfed.org"
        assert request.url.params["api_key"] == "free-test-key"
        assert request.url.params["file_type"] == "json"
        sid = request.url.params["series_id"]
        val_map = {"DFF": "4.33", "RETAILIRSA": "1.34", "PCOFFROBUSDM": "150.56"}
        return httpx.Response(
            200,
            json={
                "observations": [
                    {"date": "2026-11-19", "value": "."},
                    {"date": "2026-11-18", "value": val_map[sid]},
                ]
            },
        )

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        res = fetch_fred_series(
            api_key="free-test-key",
            series_spec={
                "DFF": ("fred_fed_funds_rate", "%"),
                "RETAILIRSA": ("fred_us_retail_inventory_sales_ratio", "ratio"),
                "PCOFFROBUSDM": ("fred_imf_coffee_robusta_usd_lb", "USD/lb"),
            },
            limit=2,
            client=client,
        )
    assert res.status == "OK"
    assert len(res.rows) == 3
    by_name = {r["indicator_name"]: r for r in res.rows}
    assert by_name["fred_fed_funds_rate"]["value"] == pytest.approx(4.33)
    assert by_name["fred_fed_funds_rate"]["indicator_date"] == date(2026, 11, 18)
    assert by_name["fred_imf_coffee_robusta_usd_lb"]["value"] == pytest.approx(1.5056)


def test_l2_tradingview_economics_splits_macro_and_commodities() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.method == "POST"
        assert str(request.url) == "https://scanner.tradingview.com/global/scan"
        body = json.loads(request.content.decode("utf-8"))
        assert "ECONOMICS:VNGDPYY" in body["symbols"]["tickers"]
        assert "SGX:FEF1!" in body["symbols"]["tickers"]
        return httpx.Response(
            200,
            json={
                "data": [
                    {"s": "ECONOMICS:VNGDPYY", "d": [7.09]},
                    {"s": "ECONOMICS:VNEXP", "d": [54_795_000_000.0]},
                    {"s": "TVC:VN10Y", "d": [2.85]},
                    {"s": "SGX:FEF1!", "d": [103.5]},
                    {"s": "COMEX:HG1!", "d": [4.18]},
                ]
            },
        )

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        res = fetch_tradingview_world_snapshot(
            as_of_date=date(2026, 11, 20),
            macro_symbols={
                "ECONOMICS:VNGDPYY": ("vn_gdp_yoy", "%"),
                "ECONOMICS:VNEXP": ("vn_exports_usd_mn", "USD mn"),
                "TVC:VN10Y": ("vn_10y_gov_yield", "%"),
            },
            commodity_symbols={"SGX:FEF1!": ("SGX:FEF1!", "USD/mt"), "COMEX:HG1!": ("COMEX:HG1!", "USD/lb")},
            client=client,
        )

    assert res.status == "OK"
    assert len(res.extra_rows["macro_indicators"]) == 3
    by_mac = {r["indicator_name"]: r["value"] for r in res.extra_rows["macro_indicators"]}
    assert by_mac["vn_exports_usd_mn"] == pytest.approx(54795.0)
    assert len(res.extra_rows["commodity_prices"]) == 2
    assert res.extra_rows["commodity_prices"][0]["symbol"] == "SGX:FEF1!"


def test_l2_china_futures_enforces_pacing_and_retries_with_jitter() -> None:
    attempts: dict[str, int] = {}
    sleeps: list[float] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sym = request.url.params["symbol"]
        attempts[sym] = attempts.get(sym, 0) + 1
        if sym == "I0" and attempts[sym] == 1:
            raise httpx.ReadTimeout("simulated transient timeout")
        payload = json.dumps([{"d": "2026-11-19", "c": "3512.000"}, {"d": "2026-11-20", "c": "3540.500"}])
        return httpx.Response(200, text=f"var _X=({payload});")

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        res = fetch_china_futures_prices(
            symbols=("HC0", "I0"),
            lookback_bars=2,
            pace_seconds=0.2,  # must clamp upward to >= 1.5s!
            max_retries=2,
            sleep_fn=sleeps.append,
            jitter_fn=lambda lo, hi: lo,
            client=client,
        )

    assert res.status == "OK"
    assert attempts == {"HC0": 1, "I0": 2}
    assert any(s >= 1.5 for s in sleeps), f"Expected >=1.5s pacing sleep, got {sleeps}"
    assert len(res.rows) == 4
    assert {r["symbol"] for r in res.rows} == {"HC0", "I0"}


def test_l2_comtrade_enforces_zero_duplication_params_and_key_tier() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        assert request.url.params["reporterCode"] == "704"
        assert request.url.params["partner2Code"] == "0"
        assert request.url.params["customsCode"] == "C00"
        assert request.url.params["motCode"] == "0"
        return httpx.Response(
            200,
            json={
                "data": [
                    {
                        "period": "2025",
                        "cmdCode": "72",
                        "flowCode": "X",
                        "partnerCode": 842,
                        "primaryValue": 1_250_000_000.0,
                    }
                ]
            },
        )

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        preview = fetch_vietnam_trade_flows(
            hs_codes=("72",), periods=("2025",), api_key="", client=client, sleep_fn=lambda _s: None
        )
        full = fetch_vietnam_trade_flows(
            hs_codes=("72", "85"), periods=("2025",), api_key="sub-key-123", client=client, sleep_fn=lambda _s: None
        )

    assert "/public/v1/preview/C/A/HS" in str(seen[0].url)
    assert "Ocp-Apim-Subscription-Key" not in seen[0].headers
    assert "/data/v1/get/C/A/HS" in str(seen[1].url)
    assert seen[1].headers["Ocp-Apim-Subscription-Key"] == "sub-key-123"
    assert seen[1].url.params["cmdCode"] == "72,85"
    assert preview.status == "OK" and preview.rows[0]["partner"] == "USA"
    assert full.rows[0]["source"] == "un_comtrade_v1_full"


def test_l2_federal_register_classifies_event_and_hs_codes() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "www.federalregister.gov"
        assert "Vietnam" in request.url.params["conditions[term]"]
        return httpx.Response(
            200,
            json={
                "results": [
                    {
                        "document_number": "2026-24011",
                        "title": "Corrosion-Resistant Steel Products From Vietnam: Preliminary Antidumping Duty Determination",
                        "publication_date": "2026-11-15",
                        "html_url": "https://www.federalregister.gov/d/2026-24011",
                        "abstract": "Commerce preliminarily determines hot-rolled and corrosion-resistant steel...",
                    },
                    {
                        "document_number": "2026-24012",
                        "title": "Frozen Warmwater Shrimp From Vietnam: Countervailing Duty Order",
                        "publication_date": "2026-11-10",
                        "html_url": "https://www.federalregister.gov/d/2026-24012",
                        "abstract": "Imports of frozen shrimp...",
                    },
                    {
                        "document_number": "2026-24013",
                        "title": "Truck Tires From Thailand: Preliminary Results",
                        "publication_date": "2026-11-09",
                        "html_url": "https://www.federalregister.gov/d/2026-24013",
                        "abstract": "Commerce examines imports from Thailand.",
                    },
                ]
            },
        )

    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        res = fetch_federal_register_vietnam_events(client=client)

    assert res.status == "OK"
    assert len(res.rows) == 2
    assert res.rows[0]["id"] == "fedreg:2026-24011"
    assert res.rows[0]["event_type"] == "ANTIDUMPING"
    assert "72" in res.rows[0]["hs_codes"]
    assert res.rows[1]["event_type"] == "COUNTERVAILING"
    assert res.rows[1]["hs_codes"] == ["03"]


def test_l2_network_error_returns_error_health_and_writes_zero_fake_rows() -> None:
    def failing_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("network down")

    persisted_batches: list[dict[str, list[dict[str, Any]]]] = []

    def fake_persist(batches: dict[str, list[dict[str, Any]]]) -> dict[str, int]:
        persisted_batches.append(batches)
        return {k: len(v) for k, v in batches.items()}

    with httpx.Client(transport=httpx.MockTransport(failing_handler)) as client:
        out = refresh_world_data_hub(
            target_date=date(2026, 11, 20),
            client=client,
            persist_fn=fake_persist,
            sleep_fn=lambda _s: None,
        )

    assert out["status"] in ("failed", "degraded")
    for src in ("dbnomics", "tradingview_economics", "china_futures", "comtrade", "federal_register"):
        assert out["source_health"][src]["status"] == "ERROR"
    assert all(count == 0 for count in out["counts"].values())
    assert persisted_batches and all(len(v) == 0 for v in persisted_batches[0].values())


def test_l1_macro_service_never_persists_fallback_source(monkeypatch: pytest.MonkeyPatch) -> None:
    captured_rows: list[Any] = []

    class _FakeCur:
        def executemany(self, _sql: str, rows: list[Any]) -> None:
            captured_rows.extend(rows)

    from contextlib import contextmanager

    @contextmanager
    def _fake_cursor():
        yield _FakeCur()

    monkeypatch.setattr(macro_service, "_get_cursor", _fake_cursor)
    written = macro_service._persist_macro(
        {"cpi": 3.4, "unknown_fabricated_key": 99.9},
        target_date=date(2026, 11, 20),
    )
    assert written == 1
    assert len(captured_rows) == 1
    assert captured_rows[0][1] == "cpi"
    assert captured_rows[0][4] != "fallback"
