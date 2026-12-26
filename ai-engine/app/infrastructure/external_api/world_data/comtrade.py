"""UN Comtrade v1 adapter for Vietnam (reporter 704) HS2 trade flows (free preview + optional free API key)."""

from __future__ import annotations

import logging
import os
import random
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

COMTRADE_PREVIEW_URL_TEMPLATE = "https://comtradeapi.un.org/public/v1/preview/C/{freq}/HS"
COMTRADE_FULL_URL_TEMPLATE = "https://comtradeapi.un.org/data/v1/get/C/{freq}/HS"

VIETNAM_REPORTER_CODE = "704"

# Core HS2 chapters covering Vietnam's major listed export/import sectors
DEFAULT_HS2_CODES: tuple[str, ...] = (
    "72",  # Iron and steel
    "73",  # Articles of iron or steel
    "03",  # Fish & crustaceans (seafood)
    "09",  # Coffee, tea, pepper
    "10",  # Cereals (rice)
    "27",  # Mineral fuels & oils
    "31",  # Fertilizers
    "39",  # Plastics
    "40",  # Rubber
    "44",  # Wood & articles of wood
    "61",  # Apparel knitted
    "62",  # Apparel woven
    "64",  # Footwear
    "84",  # Machinery
    "85",  # Electrical machinery & electronics
)

# Top partner UN M49 numeric codes -> ISO3/label
PARTNER_CODE_MAP: dict[str, str] = {
    "0": "WLD",
    "842": "USA",
    "156": "CHN",
    "410": "KOR",
    "392": "JPN",
    "276": "DEU",
}


def fetch_vietnam_trade_flows(
    *,
    hs_codes: Sequence[str] = DEFAULT_HS2_CODES,
    partner_codes: Sequence[str] = tuple(PARTNER_CODE_MAP.keys()),
    freq: str = "A",
    periods: Sequence[str] | None = None,
    api_key: str | None = None,
    client: httpx.Client | None = None,
    min_delay_seconds: float = 1.6,
    max_retries: int = 2,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> AdapterFetchResult:
    """Fetch Vietnam (704) export/import trade flows by HS2 chapter -> rows for `trade_flows`.

    Always passes `partner2Code=0`, `customsCode=C00`, `motCode=0` to prevent multi-dimensional
    row duplication in UN Comtrade v1. Uses free preview endpoint when `UN_COMTRADE_KEY` is absent
    and upgrades automatically to the full 500-req/day tier when `UN_COMTRADE_KEY` is set.
    """
    eff_freq = "M" if str(freq or "A").strip().upper() == "M" else "A"
    resolved_key = (api_key if api_key is not None else os.getenv("UN_COMTRADE_KEY", "")).strip()
    using_full = bool(resolved_key)
    raw_url = (COMTRADE_FULL_URL_TEMPLATE if using_full else COMTRADE_PREVIEW_URL_TEMPLATE).format(freq=eff_freq)
    url = assert_allowed_url(raw_url)

    cur_year = datetime.now(timezone.utc).year
    eff_periods = list(periods) if periods else (
        [str(cur_year - 3), str(cur_year - 2), str(cur_year - 1)]
        if eff_freq == "A"
        else [f"{cur_year - 1}12", f"{cur_year}01"]
    )

    headers: dict[str, str] = {}
    if using_full:
        headers["Ocp-Apim-Subscription-Key"] = resolved_key

    owns_client = client is None
    http = client or build_http_client(timeout=25.0)
    try:
        # Full-tier allows up to 100k rows/call -> single batched request avoids 429 rate-limit bursts.
        # Preview-tier caps at 500 rows/call -> chunk by 5 HS codes with polite >=1.6s pacing.
        rows: list[dict[str, Any]] = []
        failed_chunks: list[str] = []
        hs_list = [str(h).strip() for h in hs_codes if str(h).strip()]
        chunk_size = len(hs_list) if (using_full and hs_list) else 5
        chunk_index = 0
        for i in range(0, len(hs_list), max(1, chunk_size)):
            chunk = hs_list[i : i + max(1, chunk_size)]
            if chunk_index > 0 and min_delay_seconds > 0:
                sleep_fn(min_delay_seconds)
            chunk_index += 1

            params = {
                "reporterCode": VIETNAM_REPORTER_CODE,
                "period": ",".join(eff_periods),
                "partnerCode": ",".join(str(p) for p in partner_codes),
                "partner2Code": "0",
                "cmdCode": ",".join(chunk),
                "flowCode": "X,M",
                "customsCode": "C00",
                "motCode": "0",
            }
            last_exc: Exception | None = None
            items: list[dict[str, Any]] | None = None
            for attempt in range(max_retries + 1):
                try:
                    resp = http.get(url, params=params, headers=headers)
                    if resp.status_code in (429, 503) and attempt < max_retries:
                        retry_hdr = resp.headers.get("Retry-After")
                        wait_s = float(retry_hdr) if (retry_hdr and retry_hdr.isdigit()) else (
                            max(1.5, min_delay_seconds) * (attempt + 1) + random.uniform(0.2, 0.7)
                        )
                        sleep_fn(min(wait_s, 10.0))
                        continue
                    resp.raise_for_status()
                    items = resp.json().get("data") or []
                    last_exc = None
                    break
                except Exception as exc:  # noqa: BLE001
                    last_exc = exc
                    if attempt < max_retries:
                        sleep_fn(max(1.0, min_delay_seconds) * (attempt + 1))

            if last_exc is not None or items is None:
                logger.warning("world_data.comtrade chunk %s failed: %s", ",".join(chunk), last_exc)
                failed_chunks.append(",".join(chunk))
                continue

            for item in items:
                period_s = str(item.get("period") or item.get("refYear") or "").strip()
                cmd = str(item.get("cmdCode") or "").strip()
                flow = str(item.get("flowCode") or "").strip().upper()
                partner_num = str(item.get("partnerCode") if item.get("partnerCode") is not None else "").strip()
                partner_lbl = PARTNER_CODE_MAP.get(partner_num) or str(item.get("partnerISO") or partner_num).upper()
                val = item.get("primaryValue")
                if val is None:
                    val = item.get("fobvalue") if flow == "X" else item.get("cifvalue")
                if not period_s or not cmd or flow not in ("X", "M") or val is None:
                    continue
                try:
                    fv = float(val)
                except (ValueError, TypeError):
                    continue
                rows.append(
                    {
                        "period": period_s,
                        "reporter": "VNM",
                        "partner": partner_lbl,
                        "hs_code": cmd,
                        "flow": flow,
                        "value_usd": fv,
                        "source": "un_comtrade_v1_full" if using_full else "un_comtrade_v1_preview",
                    }
                )

        if not rows and failed_chunks:
            return AdapterFetchResult(
                source="comtrade",
                status="ERROR",
                rows=[],
                error=f"Comtrade failed on {len(failed_chunks)} chunk(s)",
                detail={"tier": "full" if using_full else "preview", "failed_chunks": failed_chunks},
            )
        status = "DEGRADED" if failed_chunks else "OK"
        return AdapterFetchResult(
            source="comtrade",
            status=status,
            rows=rows,
            error=(f"Failed chunks: {', '.join(failed_chunks)}" if failed_chunks else None),
            detail={"tier": "full" if using_full else "preview", "freq": eff_freq},
        )
    finally:
        if owns_client:
            http.close()
