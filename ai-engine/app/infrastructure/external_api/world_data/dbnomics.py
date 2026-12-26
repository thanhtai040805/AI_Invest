"""DBnomics v22 adapter for IMF World Economic Outlook (WEO) consensus forecasts (0 API key, $0)."""

from __future__ import annotations

import json
import logging
import re
import time
from collections.abc import Callable, Sequence
from datetime import datetime, timezone
from typing import Any

import httpx

from app.infrastructure.external_api.world_data.base import (
    AdapterFetchResult,
    assert_allowed_url,
    build_http_client,
)

logger = logging.getLogger(__name__)

DBNOMICS_DATASETS_URL = "https://api.db.nomics.world/v22/datasets/IMF"
DBNOMICS_SERIES_BASE = "https://api.db.nomics.world/v22/series/IMF"

DEFAULT_WEO_COUNTRIES: tuple[str, ...] = (
    "VNM",
    "CHN",
    "USA",
    "DEU",
    "FRA",
    "IDN",
    "THA",
    "MYS",
    "PHL",
    "SGP",
)

WEO_INDICATORS: dict[str, str] = {
    "NGDP_RPCH": "%",       # Real GDP growth YoY
    "PCPIPCH": "%",         # Inflation average consumer prices YoY
    "BCA_NGDPD": "% GDP",   # Current account balance (% of GDP)
    "NID_NGDP": "% GDP",    # Total investment (% of GDP)
}

_WEO_CODE_RE = re.compile(r"^WEO:(\d{4})-(\d{2})$")
_WEO_CODE_IN_LOCATION_RE = re.compile(r"(WEO:\d{4}-\d{2})")


def _discover_latest_weo_dataset(client: httpx.Client) -> str:
    """Discover the latest `WEO:YYYY-MM` dataset code safely with `follow_redirects=False`.

    1) Probes `/v22/series/IMF/WEO:latest?limit=1` and reads the `Location` header
       (DBnomics returns HTTP 302 -> `/v22/series/IMF/WEO:YYYY-MM?...`) without auto-following redirects.
    2) Falls back to `/v22/datasets/IMF` scanning for `WEO:YYYY-MM` codes.
    """
    latest_url = assert_allowed_url(f"{DBNOMICS_SERIES_BASE}/WEO:latest")
    try:
        probe = client.get(latest_url, params={"limit": "1"})
        if probe.status_code in (301, 302, 303, 307, 308):
            loc = probe.headers.get("location") or ""
            m_loc = _WEO_CODE_IN_LOCATION_RE.search(loc)
            if m_loc:
                return m_loc.group(1)
        elif probe.status_code == 200:
            docs = (probe.json().get("series") or {}).get("docs") or []
            for d in docs:
                ds = str(d.get("dataset_code") or "").strip()
                if _WEO_CODE_RE.match(ds):
                    return ds
    except Exception as exc:  # noqa: BLE001
        logger.debug("world_data.dbnomics WEO:latest probe fallback: %s", exc)

    url = assert_allowed_url(DBNOMICS_DATASETS_URL)
    resp = client.get(url)
    resp.raise_for_status()
    payload = resp.json()
    datasets = payload.get("datasets", {}).get("docs", [])
    matched: list[tuple[tuple[int, int], str]] = []
    for ds in datasets:
        code = str(ds.get("code") or "").strip()
        m = _WEO_CODE_RE.match(code)
        if m:
            matched.append(((int(m.group(1)), int(m.group(2))), code))
    if not matched:
        return "WEO:latest"
    matched.sort(key=lambda pair: pair[0])
    return matched[-1][1]


def _vintage_published_at(dataset_code: str) -> datetime:
    m = _WEO_CODE_RE.match(dataset_code)
    if m:
        yr, mo = int(m.group(1)), int(m.group(2))
        return datetime(yr, max(1, min(12, mo)), 15, tzinfo=timezone.utc)
    return datetime.now(timezone.utc)


def fetch_imf_weo_forecasts(
    *,
    countries: Sequence[str] = DEFAULT_WEO_COUNTRIES,
    indicators: Sequence[str] = tuple(WEO_INDICATORS.keys()),
    min_year: int | None = None,
    max_year: int | None = None,
    dataset_code: str | None = None,
    client: httpx.Client | None = None,
    pace_seconds: float = 1.6,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> AdapterFetchResult:
    """Fetch IMF WEO macro forecasts from DBnomics v22 -> rows for `macro_forecasts`."""
    cur_year = datetime.now(timezone.utc).year
    yr_lo = min_year if min_year is not None else cur_year - 1
    yr_hi = max_year if max_year is not None else cur_year + 3

    owns_client = client is None
    http = client or build_http_client(timeout=20.0)
    try:
        ds_code = dataset_code
        if not ds_code:
            ds_code = _discover_latest_weo_dataset(http)
            if pace_seconds > 0 and client is None:
                sleep_fn(pace_seconds)
        url = assert_allowed_url(f"{DBNOMICS_SERIES_BASE}/{ds_code}")
        dimensions = json.dumps(
            {
                "weo-country": list(countries),
                "weo-subject": list(indicators),
            },
            separators=(",", ":"),
        )
        req_params = {
            "observations": "1",
            "limit": "500",
            "dimensions": dimensions,
        }
        resp = http.get(url, params=req_params)
        if resp.status_code in (429, 503):
            sleep_fn(max(2.0, pace_seconds * 1.5))
            resp = http.get(url, params=req_params)
        resp.raise_for_status()
        payload = resp.json()
        docs = payload.get("series", {}).get("docs", [])
        pub_dt = _vintage_published_at(ds_code)

        rows: list[dict[str, Any]] = []
        for doc in docs:
            dims = doc.get("dimensions") or {}
            country = str(dims.get("weo-country") or "").strip().upper()
            indicator = str(dims.get("weo-subject") or "").strip().upper()
            if not country or not indicator:
                # Fallback parse from series_code like `VNM.NGDP_RPCH.pcent_change`
                parts = str(doc.get("series_code") or "").split(".")
                if len(parts) >= 2:
                    country = country or parts[0].strip().upper()
                    indicator = indicator or parts[1].strip().upper()
            if not country or not indicator:
                continue
            periods = doc.get("period") or []
            values = doc.get("value") or []
            unit = WEO_INDICATORS.get(indicator, str(doc.get("unit") or ""))
            for per, val in zip(periods, values):
                if val is None or val == "NA":
                    continue
                try:
                    yr = int(str(per)[:4])
                    fv = float(val)
                except (ValueError, TypeError):
                    continue
                if yr < yr_lo or yr > yr_hi:
                    continue
                rows.append(
                    {
                        "vintage": ds_code,
                        "country": country,
                        "indicator": indicator,
                        "target_year": yr,
                        "value": fv,
                        "unit": unit,
                        "source": "dbnomics_imf_weo",
                        "published_at": pub_dt,
                    }
                )

        if not rows:
            logger.warning("world_data.dbnomics: 0 IMF WEO forecast rows parsed from %s", ds_code)
            return AdapterFetchResult(
                source="dbnomics",
                status="DEGRADED",
                rows=[],
                error="EMPTY_WEO_RESPONSE",
                detail={"dataset": ds_code},
            )
        return AdapterFetchResult(
            source="dbnomics",
            status="OK",
            rows=rows,
            detail={"dataset": ds_code, "series_count": len(docs)},
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("world_data.dbnomics failed: %s", exc)
        return AdapterFetchResult(source="dbnomics", status="ERROR", rows=[], error=str(exc))
    finally:
        if owns_client:
            http.close()
