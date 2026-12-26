"""Sina Finance China Futures adapter (AKShare upstream) with strict >=1.5s pacing + jitter retry (0 API key)."""

from __future__ import annotations

import json
import logging
import random
import re
import time
from collections.abc import Callable, Sequence
from datetime import date
from typing import Any

import httpx

from app.infrastructure.external_api.world_data.base import (
    AdapterFetchResult,
    assert_allowed_url,
    build_http_client,
)

logger = logging.getLogger(__name__)

SINA_KLINE_URL = (
    "https://stock2.finance.sina.com.cn/futures/api/jsonp.php/"
    "var%20_X=/InnerFuturesNewService.getDailyKLine"
)

# 12 key China continuous futures benchmarks (CNY/mt) driving ASEAN / Vietnam industrial & agri margins
CHINA_FUTURES_SYMBOLS: tuple[str, ...] = (
    "HC0",  # Hot-Rolled Coil (HRC) steel
    "RB0",  # Rebar steel
    "I0",   # Iron Ore (Dalian)
    "J0",   # Metallurgical Coke
    "JM0",  # Coking Coal
    "V0",   # PVC Resin
    "UR0",  # Urea Fertilizer
    "SA0",  # Soda Ash
    "RU0",  # Natural Rubber
    "SP0",  # Wood Pulp / Paper
    "FG0",  # Float Glass
    "LH0",  # Live Hog (Pork)
)

_JSONP_WRAPPER_RE = re.compile(r"^[^(]*\((.*)\)\s*;?\s*$", re.DOTALL)


def _parse_sina_jsonp(text: str) -> list[dict[str, Any]]:
    raw = (text or "").strip()
    if not raw:
        return []
    m = _JSONP_WRAPPER_RE.match(raw)
    body = m.group(1).strip() if m else raw
    if not body or body == "null":
        return []
    parsed = json.loads(body)
    return parsed if isinstance(parsed, list) else []


def fetch_china_futures_prices(
    *,
    symbols: Sequence[str] = CHINA_FUTURES_SYMBOLS,
    lookback_bars: int = 30,
    pace_seconds: float = 1.5,
    max_retries: int = 2,
    sleep_fn: Callable[[float], None] = time.sleep,
    jitter_fn: Callable[[float, float], float] = random.uniform,
    client: httpx.Client | None = None,
) -> AdapterFetchResult:
    """Fetch daily China futures closes -> rows for `commodity_prices`.

    Enforces `>= 1.5s` pacing between consecutive symbols and up to `max_retries=2` retries with jitter
    to avoid Sina rate-limiting / connection timeouts observed under burst traffic.
    """
    eff_pace = max(1.5, float(pace_seconds))
    url = assert_allowed_url(SINA_KLINE_URL)

    owns_client = client is None
    http = client or build_http_client(timeout=15.0)
    rows: list[dict[str, Any]] = []
    failed: dict[str, str] = {}
    bars_keep = max(1, int(lookback_bars))

    try:
        for idx, sym in enumerate(symbols):
            if idx > 0:
                sleep_fn(eff_pace)
            clean_sym = str(sym).strip().upper()
            if not clean_sym:
                continue

            last_err: str | None = None
            bars: list[dict[str, Any]] | None = None
            for attempt in range(max_retries + 1):
                try:
                    resp = http.get(
                        url,
                        params={"symbol": clean_sym},
                        headers={"Referer": "https://finance.sina.com.cn/"},
                    )
                    resp.raise_for_status()
                    bars = _parse_sina_jsonp(resp.text)
                    last_err = None
                    break
                except Exception as exc:  # noqa: BLE001
                    last_err = str(exc)
                    if attempt < max_retries:
                        backoff = (0.75 * (attempt + 1)) + jitter_fn(0.2, 0.8)
                        logger.warning(
                            "world_data.china_futures %s attempt %d/%d failed (%s); retrying in %.2fs",
                            clean_sym,
                            attempt + 1,
                            max_retries + 1,
                            last_err,
                            backoff,
                        )
                        sleep_fn(backoff)

            if last_err is not None or bars is None:
                logger.warning("world_data.china_futures %s exhausted retries: %s", clean_sym, last_err)
                failed[clean_sym] = last_err or "UNKNOWN_ERROR"
                continue

            for bar in bars[-bars_keep:]:
                raw_d = str(bar.get("d") or "").strip()
                raw_c = bar.get("c")
                if not raw_d or raw_c is None:
                    continue
                try:
                    p_date = date.fromisoformat(raw_d[:10])
                    close_val = float(raw_c)
                except (ValueError, TypeError):
                    continue
                rows.append(
                    {
                        "price_date": p_date,
                        "symbol": clean_sym,
                        "value": close_val,
                        "unit": "CNY/mt",
                        "source": "sina_china_futures",
                    }
                )

        if not rows and failed:
            return AdapterFetchResult(
                source="china_futures",
                status="ERROR",
                rows=[],
                error=f"All {len(failed)} China futures symbols failed",
                detail={"failed": failed},
            )
        status = "DEGRADED" if failed else "OK"
        return AdapterFetchResult(
            source="china_futures",
            status=status,
            rows=rows,
            error=(f"Failed symbols: {', '.join(sorted(failed))}" if failed else None),
            detail={"symbols_ok": len(symbols) - len(failed), "failed": failed},
        )
    finally:
        if owns_client:
            http.close()
