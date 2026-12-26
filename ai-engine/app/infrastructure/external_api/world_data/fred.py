"""FRED (Federal Reserve Bank of St. Louis) adapter for US macro & IMF commodity benchmarks (free API key)."""

from __future__ import annotations

import logging
import os
from collections.abc import Mapping
from datetime import date
from typing import Any

import httpx

from app.infrastructure.external_api.world_data.base import (
    AdapterFetchResult,
    assert_allowed_url,
    build_http_client,
)

logger = logging.getLogger(__name__)

FRED_OBSERVATIONS_URL = "https://api.stlouisfed.org/fred/series/observations"

# IMF soft-commodity FRED series published in US cents/lb -> divide by 100 to store canonical USD/lb
_FRED_CENTS_TO_USD_SERIES: frozenset[str] = frozenset(
    {
        "PRUBBUSDM",
        "PCOFFROBUSDM",
        "PSUGAISAUSDM",
    }
)

# FRED series_id -> (indicator_name in macro_indicators, unit)
FRED_SERIES_SPEC: dict[str, tuple[str, str]] = {
    "DFF": ("fred_fed_funds_rate", "%"),
    "DGS2": ("fred_us_2y_yield", "%"),
    "DGS10": ("fred_us_10y_yield", "%"),
    "T10Y2Y": ("fred_us_10y2y_spread", "%"),
    "RETAILIRSA": ("fred_us_retail_inventory_sales_ratio", "ratio"),
    "DGORDER": ("fred_us_durable_goods_orders", "USD mn"),
    "PCOPPUSDM": ("fred_imf_copper_usd_mt", "USD/mt"),
    "PCOALAUUSDM": ("fred_imf_coal_au_usd_mt", "USD/mt"),
    "PRUBBUSDM": ("fred_imf_rubber_usd_lb", "USD/lb"),
    "PRICENPQUSDM": ("fred_imf_rice_vn_th_usd_mt", "USD/mt"),
    "PCOFFROBUSDM": ("fred_imf_coffee_robusta_usd_lb", "USD/lb"),
    "PSUGAISAUSDM": ("fred_imf_sugar_usd_lb", "USD/lb"),
}


def fetch_fred_series(
    *,
    api_key: str | None = None,
    series_spec: Mapping[str, tuple[str, str]] = FRED_SERIES_SPEC,
    limit: int = 12,
    client: httpx.Client | None = None,
) -> AdapterFetchResult:
    """Fetch recent valid observations from FRED -> rows for `macro_indicators`.

    When `FRED_API_KEY` is missing, logs an explicit warning and returns `status="SKIPPED"`
    without raising or fabricating fallback values.
    """
    resolved_key = (api_key if api_key is not None else os.getenv("FRED_API_KEY", "")).strip()
    if not resolved_key:
        logger.warning("world_data.fred: FRED_API_KEY is not configured; skipping FRED fetch")
        return AdapterFetchResult(
            source="fred",
            status="SKIPPED",
            rows=[],
            error="MISSING_FRED_API_KEY",
        )

    url = assert_allowed_url(FRED_OBSERVATIONS_URL)
    owns_client = client is None
    http = client or build_http_client(timeout=15.0)
    rows: list[dict[str, Any]] = []
    failed_series: list[str] = []
    try:
        for fred_id, (indicator_name, unit) in series_spec.items():
            try:
                resp = http.get(
                    url,
                    params={
                        "series_id": fred_id,
                        "api_key": resolved_key,
                        "file_type": "json",
                        "sort_order": "desc",
                        "limit": str(max(1, int(limit))),
                    },
                )
                resp.raise_for_status()
                observations = resp.json().get("observations") or []
                for obs in observations:
                    raw_val = str(obs.get("value") or "").strip()
                    raw_date = str(obs.get("date") or "").strip()
                    if not raw_val or raw_val == "." or not raw_date:
                        continue
                    try:
                        obs_date = date.fromisoformat(raw_date[:10])
                        fv = float(raw_val)
                    except (ValueError, TypeError):
                        continue
                    if fred_id in _FRED_CENTS_TO_USD_SERIES:
                        fv = round(fv / 100.0, 6)
                    rows.append(
                        {
                            "indicator_date": obs_date,
                            "indicator_name": indicator_name,
                            "value": fv,
                            "unit": unit,
                            "source": "fred",
                        }
                    )
            except Exception as exc:  # noqa: BLE001
                logger.warning("world_data.fred series %s failed: %s", fred_id, exc)
                failed_series.append(fred_id)

        if not rows and failed_series:
            return AdapterFetchResult(
                source="fred",
                status="ERROR",
                rows=[],
                error=f"All {len(failed_series)} FRED series failed",
                detail={"failed_series": failed_series},
            )
        status = "DEGRADED" if failed_series else "OK"
        return AdapterFetchResult(
            source="fred",
            status=status,
            rows=rows,
            error=(f"Failed series: {', '.join(failed_series)}" if failed_series else None),
            detail={"failed_series": failed_series, "series_requested": len(series_spec)},
        )
    finally:
        if owns_client:
            http.close()
