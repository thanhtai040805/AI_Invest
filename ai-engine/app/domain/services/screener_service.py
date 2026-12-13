"""
Multi-criteria stock screener — enriches snapshot with DB fundamentals/technicals and filters.

Zero per-symbol external HTTP fan-out on the hot request path: all fundamentals and RSI(14)
come from index-backed PostgreSQL LATERAL LIMIT 1 queries against ETL-populated tables.
"""

import asyncio
import logging
import math
from typing import Any, Dict, List, Optional

from app.domain.repositories.financial_repository import FinancialRepository
from app.domain.repositories.market_data_repository import MarketDataRepository
from app.infrastructure.external_api.market_data_service import market_data_svc

logger = logging.getLogger(__name__)


def _number_or_none(value: Any) -> Optional[float]:
    if value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _passes_snapshot_prefilter(row: Dict[str, Any], f: Dict[str, Any]) -> bool:
    """Cheap pre-filter on fields already present in the in-memory snapshot before querying DB."""
    if f.get("exchange"):
        req_ex = str(f["exchange"]).upper()
        row_ex = str(row.get("exchange", "")).upper()
        is_hose_match = req_ex in {"HOSE", "HSX"} and row_ex in {"HOSE", "HSX"}
        if not is_hose_match and row_ex != req_ex:
            return False

    market_cap_min = f.get("marketCapMin")
    market_cap_max = f.get("marketCapMax")
    if market_cap_min is not None or market_cap_max is not None:
        market_cap = _number_or_none(row.get("marketCap"))
        if market_cap is None or market_cap <= 0:
            return False
        if market_cap_min is not None and market_cap < market_cap_min:
            return False
        if market_cap_max is not None and market_cap > market_cap_max:
            return False

    volume_min = f.get("volumeMin")
    if volume_min is not None:
        volume = _number_or_none(row.get("volume"))
        if volume is None or volume < volume_min:
            return False

    return True


def _passes(row: Dict[str, Any], f: Dict[str, Any]) -> bool:
    def in_range(val: Optional[float], lo: Optional[float], hi: Optional[float]) -> bool:
        if lo is None and hi is None:
            return True
        if val is None or not math.isfinite(val):
            return False
        if lo is not None and val < lo:
            return False
        if hi is not None and val > hi:
            return False
        return True

    if not _passes_snapshot_prefilter(row, f):
        return False
    if not in_range(row.get("pe"), f.get("peMin"), f.get("peMax")):
        return False
    if not in_range(row.get("pb"), f.get("pbMin"), f.get("pbMax")):
        return False
    if not in_range(row.get("roe"), f.get("roeMin"), f.get("roeMax")):
        return False
    if not in_range(row.get("rsi"), f.get("rsiMin"), f.get("rsiMax")):
        return False
    if not in_range(row.get("de"), f.get("deMin"), f.get("deMax")):
        return False
    return True


BUILTIN_PRESETS: List[Dict[str, Any]] = [
    {"id": "valuation", "name": "Valuation", "filters": {"peMax": 15, "roeMin": 12, "pbMax": 3}},
    {"id": "growth", "name": "Growth", "filters": {"roeMin": 15, "peMax": 25}},
    {"id": "technical", "name": "Technical", "filters": {"rsiMin": 30, "rsiMax": 70}},
    {"id": "dividend", "name": "Dividend", "filters": {"roeMin": 10, "peMax": 12}},
    {"id": "momentum", "name": "Momentum", "filters": {"rsiMin": 55}},
]


class ScreenerService:
    def __init__(self) -> None:
        self._financial_repository = FinancialRepository()
        self._market_data_repository = MarketDataRepository()

    async def screen(self, filters: Dict[str, Any]) -> Dict[str, Any]:
        snap = await market_data_svc.get_snapshot(filters.get("exchange"))
        raw_rows = snap.get("stocks") or []

        # Pre-filter by cheap snapshot fields (exchange, volumeMin, marketCap) before DB enrichment
        candidate_rows = [
            row for row in raw_rows
            if row.get("symbol") and _passes_snapshot_prefilter(row, filters)
        ]
        symbols = sorted({str(row["symbol"]).upper() for row in candidate_rows})

        if not symbols:
            return {"stocks": [], "total": 0, "source": "postgres-lateral"}

        technical_task = asyncio.to_thread(
            self._market_data_repository.get_latest_technical_indicators_for_symbols,
            symbols,
            ["rsi_14"],
        )
        ratios_task = asyncio.to_thread(
            self._financial_repository.get_latest_screening_ratios_for_symbols,
            symbols,
        )
        technical_by_symbol, ratios_by_symbol = await asyncio.gather(
            technical_task, ratios_task
        )

        enriched: List[Dict[str, Any]] = []
        for row in candidate_rows:
            sym = str(row["symbol"]).upper()
            fund = ratios_by_symbol.get(sym, {})
            technicals = technical_by_symbol.get(sym, {})

            roe = _number_or_none(fund.get("roe"))
            if roe is not None and abs(roe) <= 1:
                roe *= 100

            item = {
                **row,
                "pe": _number_or_none(fund.get("pe")),
                "pb": _number_or_none(fund.get("pb")),
                "roe": roe,
                "de": _number_or_none(fund.get("de")),
                "eps": _number_or_none(fund.get("eps")),
                "rsi": _number_or_none(technicals.get("rsi_14")),
                "signal": row.get("signal", "THEO DÕI"),
            }
            if _passes(item, filters):
                enriched.append(item)

        sort_key = filters.get("sort") or "changePercent"
        reverse = filters.get("sortDir", "desc") != "asc"

        def sort_tuple(item: Dict[str, Any]) -> tuple:
            sym = str(item.get("symbol", ""))
            if sort_key == "symbol":
                return (0, sym)
            val = _number_or_none(item.get(sort_key))
            if val is None:
                return (1, 0.0, sym)
            return (0, -val if reverse else val, sym)

        if sort_key == "symbol":
            enriched.sort(key=lambda x: str(x.get("symbol", "")), reverse=reverse)
        else:
            enriched.sort(key=sort_tuple)

        offset = max(0, int(filters.get("offset", 0)))
        limit = max(1, int(filters.get("limit", 50)))
        page = enriched[offset : offset + limit]

        return {"stocks": page, "total": len(enriched), "source": "postgres-lateral"}

    def get_builtin_presets(self) -> List[Dict[str, Any]]:
        return BUILTIN_PRESETS


screener_svc = ScreenerService()
