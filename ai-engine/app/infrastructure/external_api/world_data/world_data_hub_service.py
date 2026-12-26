"""World-Data Hub ETL Service — orchestrates all 6 free adapters & upserts into Core PG.

Architectural boundary (Rule 06):
- Lives in `ai-engine` alongside `macro_service.py` and writes strictly to Core PostgreSQL.
- `ai-engine` NEVER connects to SAG; `SAG` reads these Core PG tables read-only via `SAG_CORE_DATABASE_URL`.
- Each source runs independently with explicit `source_health` reporting; a broken source
  NEVER aborts other sources and NEVER writes fabricated fallback rows.
"""

from __future__ import annotations

import logging
import os
from collections.abc import Callable, Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from typing import Any

import httpx

from app.infrastructure.external_api.world_data.base import AdapterFetchResult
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

logger = logging.getLogger(__name__)
TZ_VN = timezone(timedelta(hours=7))


def _get_db_url() -> str:
    return os.getenv("DATABASE_URL", "postgresql://postgres:123@localhost:5432/aiinvest")


@contextmanager
def _get_cursor():
    import psycopg2

    conn = psycopg2.connect(_get_db_url())
    cur = conn.cursor()
    try:
        yield cur
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        cur.close()
        conn.close()


def _persist_macro_indicators(cur: Any, rows: Sequence[Mapping[str, Any]]) -> int:
    if not rows:
        return 0
    tuples = [
        (r["indicator_date"], r["indicator_name"], float(r["value"]), r.get("unit") or "", r.get("source") or "")
        for r in rows
        if r.get("source") and r.get("source") != "fallback"
    ]
    if not tuples:
        return 0
    cur.executemany(
        """INSERT INTO macro_indicators (indicator_date, indicator_name, value, unit, source)
           VALUES (%s, %s, %s, %s, %s)
           ON CONFLICT (indicator_date, indicator_name)
           DO UPDATE SET value = EXCLUDED.value,
                         unit = EXCLUDED.unit,
                         source = EXCLUDED.source,
                         created_at = NOW()""",
        tuples,
    )
    return len(tuples)


def _persist_commodity_prices(cur: Any, rows: Sequence[Mapping[str, Any]]) -> int:
    if not rows:
        return 0
    tuples = [
        (r["price_date"], r["symbol"], float(r["value"]), r.get("unit") or "", r.get("source") or "")
        for r in rows
    ]
    cur.executemany(
        """INSERT INTO commodity_prices (price_date, symbol, value, unit, source)
           VALUES (%s, %s, %s, %s, %s)
           ON CONFLICT (price_date, symbol)
           DO UPDATE SET value = EXCLUDED.value,
                         unit = EXCLUDED.unit,
                         source = EXCLUDED.source,
                         created_at = NOW()""",
        tuples,
    )
    return len(tuples)


def _persist_macro_forecasts(cur: Any, rows: Sequence[Mapping[str, Any]]) -> int:
    if not rows:
        return 0
    tuples = [
        (
            r["vintage"],
            r["country"],
            r["indicator"],
            int(r["target_year"]),
            float(r["value"]),
            r.get("unit") or "",
            r.get("source") or "",
            r.get("published_at"),
        )
        for r in rows
    ]
    cur.executemany(
        """INSERT INTO macro_forecasts (
               vintage, country, indicator, target_year, value, unit, source, published_at
           )
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
           ON CONFLICT (vintage, country, indicator, target_year)
           DO UPDATE SET value = EXCLUDED.value,
                         unit = EXCLUDED.unit,
                         source = EXCLUDED.source,
                         published_at = EXCLUDED.published_at,
                         created_at = NOW()""",
        tuples,
    )
    return len(tuples)


def _persist_trade_flows(cur: Any, rows: Sequence[Mapping[str, Any]]) -> int:
    if not rows:
        return 0
    tuples = [
        (
            r["period"],
            r["reporter"],
            r["partner"],
            r["hs_code"],
            r["flow"],
            float(r["value_usd"]),
            r.get("source") or "",
        )
        for r in rows
    ]
    cur.executemany(
        """INSERT INTO trade_flows (period, reporter, partner, hs_code, flow, value_usd, source)
           VALUES (%s, %s, %s, %s, %s, %s, %s)
           ON CONFLICT (period, reporter, partner, hs_code, flow)
           DO UPDATE SET value_usd = EXCLUDED.value_usd,
                         source = EXCLUDED.source,
                         created_at = NOW()""",
        tuples,
    )
    return len(tuples)


def _persist_policy_events(cur: Any, rows: Sequence[Mapping[str, Any]]) -> int:
    if not rows:
        return 0
    tuples = [
        (
            r["id"],
            r["published_at"],
            r["source"],
            r["title"],
            r["url"],
            list(r.get("countries") or ()),
            list(r.get("hs_codes") or ()),
            r["event_type"],
        )
        for r in rows
    ]
    cur.executemany(
        """INSERT INTO policy_events (
               id, published_at, source, title, url, countries, hs_codes, event_type
           )
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s)
           ON CONFLICT (id)
           DO UPDATE SET published_at = EXCLUDED.published_at,
                         title = EXCLUDED.title,
                         url = EXCLUDED.url,
                         countries = EXCLUDED.countries,
                         hs_codes = EXCLUDED.hs_codes,
                         event_type = EXCLUDED.event_type""",
        tuples,
    )
    return len(tuples)


def refresh_world_data_hub(
    *,
    target_date: date | None = None,
    client: httpx.Client | None = None,
    persist_fn: Callable[[dict[str, list[dict[str, Any]]]], dict[str, int]] | None = None,
    sleep_fn: Callable[[float], None] | None = None,
) -> dict[str, Any]:
    """Run all 6 free World-Data Hub adapters and upsert fresh rows into Core PG."""
    obs_date = target_date or datetime.now(TZ_VN).date()
    source_health: dict[str, dict[str, Any]] = {}

    batches: dict[str, list[dict[str, Any]]] = {
        "macro_indicators": [],
        "commodity_prices": [],
        "macro_forecasts": [],
        "trade_flows": [],
        "policy_events": [],
    }

    def _run_adapter(name: str, fn: Callable[[], AdapterFetchResult]) -> AdapterFetchResult:
        try:
            res = fn()
        except Exception as exc:  # noqa: BLE001
            logger.warning("world_data_hub adapter %s raised unexpectedly: %s", name, exc)
            res = AdapterFetchResult(source=name, status="ERROR", rows=[], error=str(exc))
        source_health[name] = res.to_health_dict()
        return res

    china_kwargs: dict[str, Any] = {"client": client}
    if sleep_fn is not None:
        china_kwargs["sleep_fn"] = sleep_fn
    comtrade_kwargs: dict[str, Any] = {"client": client}
    if sleep_fn is not None:
        comtrade_kwargs["sleep_fn"] = sleep_fn

    adapter_jobs: tuple[tuple[str, Callable[[], AdapterFetchResult]], ...] = (
        ("tradingview_economics", lambda: fetch_tradingview_world_snapshot(as_of_date=obs_date, client=client)),
        ("china_futures", lambda: fetch_china_futures_prices(**china_kwargs)),
        ("dbnomics", lambda: fetch_imf_weo_forecasts(client=client)),
        ("fred", lambda: fetch_fred_series(client=client)),
        ("comtrade", lambda: fetch_vietnam_trade_flows(**comtrade_kwargs)),
        ("federal_register", lambda: fetch_federal_register_vietnam_events(client=client)),
    )

    results_by_name: dict[str, AdapterFetchResult] = {}
    if client is not None:
        # Shared injected client (e.g. unit test MockTransport): run sequentially to guarantee thread safety.
        for name, fn in adapter_jobs:
            results_by_name[name] = _run_adapter(name, fn)
    else:
        # Production path: each adapter creates its own isolated httpx.Client; run concurrently (~30% faster ETL)
        # while `china_futures` retains its polite >=1.5s per-symbol pacing inside its own worker thread.
        with ThreadPoolExecutor(max_workers=len(adapter_jobs), thread_name_prefix="world-hub") as pool:
            futs = {name: pool.submit(_run_adapter, name, fn) for name, fn in adapter_jobs}
            for name, fut in futs.items():
                results_by_name[name] = fut.result()

    tv_res = results_by_name["tradingview_economics"]
    batches["macro_indicators"].extend(tv_res.extra_rows.get("macro_indicators") or ())
    batches["commodity_prices"].extend(tv_res.extra_rows.get("commodity_prices") or ())
    batches["commodity_prices"].extend(results_by_name["china_futures"].rows)
    batches["macro_forecasts"].extend(results_by_name["dbnomics"].rows)
    batches["macro_indicators"].extend(results_by_name["fred"].rows)
    batches["trade_flows"].extend(results_by_name["comtrade"].rows)
    batches["policy_events"].extend(results_by_name["federal_register"].rows)

    persisted_counts: dict[str, int]
    if persist_fn is not None:
        persisted_counts = persist_fn(batches)
    else:
        persisted_counts = {k: 0 for k in batches}
        if any(batches.values()):
            with _get_cursor() as cur:
                persisted_counts["macro_indicators"] = _persist_macro_indicators(cur, batches["macro_indicators"])
                persisted_counts["commodity_prices"] = _persist_commodity_prices(cur, batches["commodity_prices"])
                persisted_counts["macro_forecasts"] = _persist_macro_forecasts(cur, batches["macro_forecasts"])
                persisted_counts["trade_flows"] = _persist_trade_flows(cur, batches["trade_flows"])
                persisted_counts["policy_events"] = _persist_policy_events(cur, batches["policy_events"])

    statuses = [h["status"] for h in source_health.values()]
    if all(s == "ERROR" for s in statuses):
        overall = "failed"
    elif any(s in ("ERROR", "DEGRADED") for s in statuses):
        overall = "degraded"
    else:
        overall = "success"

    logger.info(
        "world_data_hub (%s): status=%s persisted=%s",
        obs_date.isoformat(),
        overall,
        persisted_counts,
    )
    return {
        "status": overall,
        "trade_date": obs_date.isoformat(),
        "counts": persisted_counts,
        "source_health": source_health,
    }
