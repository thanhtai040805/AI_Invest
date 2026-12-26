"""TradingView Scanner REST adapter for Vietnam Economics & Global Commodities (0 API key, $0)."""

from __future__ import annotations

import logging
from collections.abc import Mapping
from datetime import date, datetime, timedelta, timezone
from typing import Any

import httpx

from app.infrastructure.external_api.world_data.base import (
    AdapterFetchResult,
    assert_allowed_url,
    build_http_client,
)

logger = logging.getLogger(__name__)

TZ_VN = timezone(timedelta(hours=7))
TRADINGVIEW_SCAN_URL = "https://scanner.tradingview.com/global/scan"

# TradingView macro symbols returned in raw USD that must be scaled to USD mn
_TV_RAW_USD_TO_MN_SYMBOLS: frozenset[str] = frozenset(
    {
        "ECONOMICS:VNEXP",
        "ECONOMICS:VNIMP",
        "ECONOMICS:VNBOT",
        "ECONOMICS:VNFDI",
    }
)

# TradingView symbol -> (macro_indicators.indicator_name, unit)
TV_MACRO_SYMBOLS: dict[str, tuple[str, str]] = {
    "ECONOMICS:VNGDPYY": ("vn_gdp_yoy", "%"),
    "ECONOMICS:VNIRYY": ("vn_inflation_yoy", "%"),
    "ECONOMICS:VNEXP": ("vn_exports_usd_mn", "USD mn"),
    "ECONOMICS:VNIMP": ("vn_imports_usd_mn", "USD mn"),
    "ECONOMICS:VNBOT": ("vn_trade_balance_usd_mn", "USD mn"),
    "ECONOMICS:VNIPYY": ("vn_industrial_production_yoy", "%"),
    "ECONOMICS:VNFDI": ("vn_fdi_usd_mn", "USD mn"),
    "ECONOMICS:VNRSYY": ("vn_retail_sales_yoy", "%"),
    "ECONOMICS:VNINBR": ("vninbr_interbank_rate", "%"),
    "ECONOMICS:VNINTR": ("vnintr_interest_rate", "%"),
    "TVC:VN10Y": ("vn_10y_gov_yield", "%"),
    "TVC:US10Y": ("usd_10y_yield", "%"),
    "TVC:DXY": ("usd_index", "index"),
}

# TradingView symbol -> (commodity_prices.symbol, unit)
TV_COMMODITY_SYMBOLS: dict[str, tuple[str, str]] = {
    "COMEX:HG1!": ("COMEX:HG1!", "USD/lb"),
    "SGX:FEF1!": ("SGX:FEF1!", "USD/mt"),
    "NYMEX:NG1!": ("NYMEX:NG1!", "USD/mmbtu"),
    "CBOT:ZS1!": ("CBOT:ZS1!", "USc/bu"),
    "CBOT:ZC1!": ("CBOT:ZC1!", "USc/bu"),
    "ICEEUR:BRN1!": ("ICEEUR:BRN1!", "USD/bbl"),
    "TVC:GOLD": ("TVC:GOLD", "USD/oz"),
    "TVC:SILVER": ("TVC:SILVER", "USD/oz"),
}


def fetch_tradingview_world_snapshot(
    *,
    as_of_date: date | None = None,
    macro_symbols: Mapping[str, tuple[str, str]] = TV_MACRO_SYMBOLS,
    commodity_symbols: Mapping[str, tuple[str, str]] = TV_COMMODITY_SYMBOLS,
    client: httpx.Client | None = None,
) -> AdapterFetchResult:
    """Fetch Vietnam macro & global commodity spot/futures snapshot in 1 POST to TradingView Scanner REST."""
    obs_date = as_of_date or datetime.now(TZ_VN).date()
    tickers = list(dict.fromkeys([*macro_symbols.keys(), *commodity_symbols.keys()]))
    url = assert_allowed_url(TRADINGVIEW_SCAN_URL)

    owns_client = client is None
    http = client or build_http_client(timeout=15.0)
    try:
        resp = http.post(
            url,
            json={
                "symbols": {"tickers": tickers},
                "columns": ["close"],
            },
        )
        resp.raise_for_status()
        payload = resp.json()
        data_items = payload.get("data") or []

        macro_rows: list[dict[str, Any]] = []
        commodity_rows: list[dict[str, Any]] = []
        seen_symbols: set[str] = set()

        for item in data_items:
            sym = str(item.get("s") or "").strip()
            vals = item.get("d") or []
            if not sym or not vals or vals[0] is None:
                continue
            try:
                fv = float(vals[0])
            except (ValueError, TypeError):
                continue
            seen_symbols.add(sym)

            if sym in macro_symbols:
                ind_name, unit = macro_symbols[sym]
                scaled_val = fv / 1_000_000.0 if (sym in _TV_RAW_USD_TO_MN_SYMBOLS and abs(fv) >= 1e7) else fv
                macro_rows.append(
                    {
                        "indicator_date": obs_date,
                        "indicator_name": ind_name,
                        "value": round(scaled_val, 4) if sym in _TV_RAW_USD_TO_MN_SYMBOLS else fv,
                        "unit": unit,
                        "source": "tradingview_scanner",
                    }
                )
            if sym in commodity_symbols:
                c_sym, unit = commodity_symbols[sym]
                commodity_rows.append(
                    {
                        "price_date": obs_date,
                        "symbol": c_sym,
                        "value": fv,
                        "unit": unit,
                        "source": "tradingview_scanner",
                    }
                )

        missing = [t for t in tickers if t not in seen_symbols]
        if not macro_rows and not commodity_rows:
            logger.warning("world_data.tradingview: 0 rows returned for %d symbols", len(tickers))
            return AdapterFetchResult(
                source="tradingview_economics",
                status="ERROR",
                rows=[],
                extra_rows={"macro_indicators": [], "commodity_prices": []},
                error="EMPTY_TRADINGVIEW_RESPONSE",
                detail={"missing_symbols": missing},
            )

        status = "DEGRADED" if missing else "OK"
        return AdapterFetchResult(
            source="tradingview_economics",
            status=status,
            rows=commodity_rows,
            extra_rows={"macro_indicators": macro_rows, "commodity_prices": commodity_rows},
            error=(f"Missing {len(missing)} symbols" if missing else None),
            detail={"missing_symbols": missing, "matched": len(seen_symbols)},
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("world_data.tradingview_economics failed: %s", exc)
        return AdapterFetchResult(
            source="tradingview_economics",
            status="ERROR",
            rows=[],
            extra_rows={"macro_indicators": [], "commodity_prices": []},
            error=str(exc),
        )
    finally:
        if owns_client:
            http.close()
