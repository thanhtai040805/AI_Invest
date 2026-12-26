"""US Federal Register API v1 adapter for Vietnam trade-remedy & tariff policy events (0 API key, $0)."""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any

import httpx

from app.infrastructure.external_api.world_data.base import (
    AdapterFetchResult,
    assert_allowed_url,
    build_http_client,
)

logger = logging.getLogger(__name__)

FEDERAL_REGISTER_URL = "https://www.federalregister.gov/api/v1/documents.json"

DEFAULT_SEARCH_TERM = "Vietnam"
TRADE_REMEDY_AGENCIES: tuple[str, ...] = (
    "international-trade-administration",
    "international-trade-commission",
    "trade-representative-office-of-united-states",
)

# Deterministic product-keyword -> HS2 chapter mapping for sector filtering
_PRODUCT_TO_HS2: tuple[tuple[tuple[str, ...], tuple[str, ...]], ...] = (
    (("steel", "corrosion-resistant", "hot-rolled", "cold-rolled", "wire rod", "pipe", "rebar"), ("72", "73")),
    (("shrimp", "catfish", "pangasius", "fish", "seafood", "fillet"), ("03",)),
    (("wood", "plywood", "cabinet", "furniture", "hardwood", "lumber"), ("44", "94")),
    (("tire", "tyre", "rubber"), ("40",)),
    (("solar", "photovoltaic", "cell", "semiconductor", "electronics", "transformer"), ("85",)),
    (("plastic", "polyethylene", "resin", "pvc", "bag"), ("39",)),
    (("apparel", "textile", "garment", "fabric"), ("61", "62")),
    (("footwear", "shoe"), ("64",)),
    (("fertilizer", "urea", "phosphate", "chemical"), ("31",)),
    (("honey", "rice", "coffee", "pepper"), ("09", "10")),
)


def _classify_event_type(text: str) -> str:
    low = (text or "").lower()
    if "section 232" in low:
        return "SECTION_232"
    if "section 301" in low:
        return "SECTION_301"
    if "safeguard" in low:
        return "SAFEGUARD"
    if "countervailing" in low and "antidumping" not in low:
        return "COUNTERVAILING"
    if "antidumping" in low:
        return "ANTIDUMPING"
    return "TRADE_POLICY"


def _infer_hs_codes(text: str) -> list[str]:
    low = (text or "").lower()
    codes: list[str] = []
    for keywords, hs_tuple in _PRODUCT_TO_HS2:
        if any(kw in low for kw in keywords):
            for hs in hs_tuple:
                if hs not in codes:
                    codes.append(hs)
    return codes


def fetch_federal_register_vietnam_events(
    *,
    term: str = DEFAULT_SEARCH_TERM,
    per_page: int = 50,
    client: httpx.Client | None = None,
) -> AdapterFetchResult:
    """Fetch recent US Federal Register trade-remedy actions mentioning Vietnam -> `policy_events`."""
    url = assert_allowed_url(FEDERAL_REGISTER_URL)
    owns_client = client is None
    http = client or build_http_client(timeout=15.0)
    try:
        query_params: list[tuple[str, str]] = [
            ("conditions[term]", term),
            ("per_page", str(max(1, min(100, int(per_page))))),
            ("order", "newest"),
            ("fields[]", "document_number"),
            ("fields[]", "title"),
            ("fields[]", "publication_date"),
            ("fields[]", "html_url"),
            ("fields[]", "abstract"),
        ]
        for ag in TRADE_REMEDY_AGENCIES:
            query_params.append(("conditions[agencies][]", ag))
        resp = http.get(url, params=query_params)
        resp.raise_for_status()
        results = resp.json().get("results") or []
        rows: list[dict[str, Any]] = []
        for item in results:
            doc_num = str(item.get("document_number") or "").strip()
            title = str(item.get("title") or "").strip()
            pub_raw = str(item.get("publication_date") or "").strip()
            html_url = str(item.get("html_url") or "").strip()
            abstract = str(item.get("abstract") or "").strip()
            if not doc_num or not title or not pub_raw:
                continue
            blob = f"{title} {abstract}"
            if "vietnam" not in blob.lower():
                continue
            try:
                pub_dt = datetime.fromisoformat(f"{pub_raw[:10]}T00:00:00+00:00").astimezone(timezone.utc)
            except ValueError:
                continue
            rows.append(
                {
                    "id": f"fedreg:{doc_num}",
                    "published_at": pub_dt,
                    "source": "us_federal_register",
                    "title": title,
                    "url": html_url,
                    "countries": ["USA", "VNM"],
                    "hs_codes": _infer_hs_codes(blob),
                    "event_type": _classify_event_type(blob),
                }
            )
        return AdapterFetchResult(
            source="federal_register",
            status="OK" if rows else "DEGRADED",
            rows=rows,
            error=("EMPTY_FEDERAL_REGISTER_RESULTS" if not rows else None),
            detail={"returned": len(rows)},
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("world_data.federal_register failed: %s", exc)
        return AdapterFetchResult(source="federal_register", status="ERROR", rows=[], error=str(exc))
    finally:
        if owns_client:
            http.close()
