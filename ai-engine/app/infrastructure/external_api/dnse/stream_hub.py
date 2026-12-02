"""
DNSE WebSocket market stream hub.

Runs TradingClient in a background thread, stores the latest market snapshots,
and publishes live updates to Redis for the Node.js Socket.IO relay.

Production features:
- MarketSessionManager: auto-connect/disconnect based on VN trading hours
- Coalesced market snapshots with per-trade events
- Liquidity + Heatmap real-time aggregation
- Persistent latest-value keys plus Pub/Sub for real-time updates
"""

import asyncio
import json
import math
import threading
import time
from datetime import datetime, time as dt_time, timezone
from typing import Any, Dict, List, Optional, Set

from app.infrastructure.external_api.dnse.websocket.client import TradingClient
from app.infrastructure.external_api.dnse.price_units import to_vnd_price
from app.config.settings import get_settings
from app.infrastructure.external_api.dnse.redis_pub import (
    publish_json,
    set_cache,
    push_to_list,
    get_list_range,
    add_to_sorted_set,
    get_sorted_set_range,
)
from app.infrastructure.external_api.dnse.market_session import MarketSessionManager, MarketState, TZ_VN
from app.infrastructure.database.connection import get_raw_connection
from app.infrastructure.external_api.dnse.health import ChannelHealthTracker
from app.infrastructure.external_api.dnse.models import (
    ValidatedTrade,
    ValidatedTradeExtra,
    ValidatedOrderBook,
    ValidatedMarketIndex,
    ValidatedForeignTrading,
    ValidatedOhlc,
    ValidatedExpectedPrice,
    ValidatedSecurityDef,
    validate_payload,
)
from app.infrastructure.external_api.sector_heatmap import build_sector_heatmap
from app.domain.services.quant.order_flow import OrderFlowAccumulator, classify_order_flow_side

DNSE_CONNECTION_LIMIT = 10
RESERVED_DNSE_CONNECTIONS = 2
MAX_UPSTREAM_CONNECTIONS = DNSE_CONNECTION_LIMIT - RESERVED_DNSE_CONNECTIONS
DNSE_STREAM_LIMIT = 200
MARKET_INDEXES = ("VNINDEX", "VN30", "VN100")
INDEX_STREAMS = len(MARKET_INDEXES) + 1  # includes Estimated VN30
OHLC_RESOLUTIONS = {"1", "3", "5", "15", "30", "1H", "1D", "1W"}
SUBSCRIBED_SYMBOLS_KEY = "socket:subscribed:symbol-counts:v2"
SUBSCRIBED_OHLC_KEY = "socket:subscribed:ohlc-counts:v1"


class DnseStreamHub:
    def __init__(self) -> None:
        self._settings = get_settings()
        self._thread: Optional[threading.Thread] = None
        self._running = False
        self._connected = False
        self._quotes: Dict[str, Dict[str, Any]] = {}
        self._orderbooks: Dict[str, Dict[str, Any]] = {}
        self._trades: Dict[str, List[Dict[str, Any]]] = {}
        self._ohlc: Dict[str, Dict[str, Any]] = {}
        self._market_index: Dict[str, Dict[str, Any]] = {}
        self._estimated_vn30: Optional[Dict[str, Any]] = None
        self._foreign: Dict[str, Dict[str, Any]] = {}
        self._sec_def: Dict[str, Dict[str, Any]] = {}
        self._subscribed: Set[str] = set()
        self._active_symbols: Set[str] = set()
        self._requested_symbols: Dict[str, None] = {}
        self._requested_ohlc: Dict[str, Set[str]] = {}
        self._include_sec_def = False
        self._universe_symbols: Set[str] = set()
        self._stock_metadata: Dict[str, Dict[str, Any]] = {}
        self._market_baseline: Dict[str, Dict[str, Any]] = {}
        self._connection_subscriptions: List[Dict[str, Set[str]]] = []
        self._sent_subscriptions: List[Dict[str, Set[str]]] = []
        self._symbol_assignments: Dict[str, Dict[str, int]] = {}
        self._sent_assignments: Dict[str, Dict[str, int]] = {}
        self._observed_feeds: Dict[str, Dict[str, Dict[str, Any]]] = {}
        self._subscription_errors: List[Dict[str, Any]] = []
        self._pending_symbols: Set[str] = set()
        self._pending_streams: List[str] = []
        self._upstream_connections = 0
        self._loop: Optional[asyncio.AbstractEventLoop] = None
        self._lock = threading.Lock()

        self._session_mgr = MarketSessionManager()
        self._health_tracker = ChannelHealthTracker(stale_threshold=30.0)
        self._market_flush_handle: Optional[asyncio.TimerHandle] = None
        self._total_trades_received = 0
        self._last_message_at: Optional[float] = None
        self._validation_rejects = 0
        self._order_flow = OrderFlowAccumulator()
        self._last_order_flow_flush_at: float = 0.0

    @property
    def mode(self) -> str:
        if not self._settings.dnse_enabled:
            return "disabled"
        if self._settings.dnse_api_key and self._settings.dnse_api_secret:
            with self._lock:
                return "live" if self._connected else "connecting"
        return "mock"

    @property
    def is_running(self) -> bool:
        return self._running

    def status(self) -> Dict[str, Any]:
        now = time.time()
        time_since_message = (
            round(now - self._last_message_at, 1) if self._last_message_at else None
        )
        with self._lock:
            requested = list(self._requested_symbols)
            active = set(self._active_symbols)
            universe_symbols = set(self._universe_symbols)
            universe_count = len(self._universe_symbols)
            shards = [
                {kind: set(symbols) for kind, symbols in shard.items()}
                for shard in self._connection_subscriptions
            ]
            pending = sorted(self._pending_symbols)
            pending_streams = list(self._pending_streams)
            sent = [{kind: set(symbols) for kind, symbols in shard.items()} for shard in self._sent_subscriptions]
            observed = {symbol for symbol, feeds in self._observed_feeds.items() if "trades" in feeds}
            subscription_errors = list(self._subscription_errors[-20:])
            planned_streams = sum(len(symbols) for shard in shards for symbols in shard.values()) + INDEX_STREAMS
            sent_streams = sum(len(symbols) for shard in sent for symbols in shard.values()) + (INDEX_STREAMS if self._connected else 0)
        return {
            "mode": self.mode,
            "running": self._running,
            "connected": self._connected,
            "subscribed_count": len(requested),
            "total_requested_symbols": len(set(requested) | universe_symbols),
            "active_symbols": len(active),
            "active_symbol_names": sorted(active),
            "observed_trade_symbols": len(observed & universe_symbols),
            "planned_streams": planned_streams,
            "sent_streams": sent_streams,
            "sent_trade_symbols": sum(len(shard.get("trades", set())) for shard in sent),
            "sent_foreign_symbols": sum(len(shard.get("foreign", set())) for shard in sent),
            "universe_symbols": universe_count,
            "pending_symbols": len(pending),
            "pending_symbol_names": pending,
            "pending_streams": pending_streams,
            "subscription_errors": subscription_errors,
            "upstream_connections": self._upstream_connections,
            "max_upstream_connections": MAX_UPSTREAM_CONNECTIONS,
            "reserved_connections": RESERVED_DNSE_CONNECTIONS,
            "stream_limit_per_connection": DNSE_STREAM_LIMIT,
            "connections": [
                {
                    "connection": index + 1,
                    "connected": index < self._upstream_connections,
                    "trade_symbols": sorted(shard.get("trades", set())),
                    "quote_symbols": sorted(shard.get("quotes", set())),
                    "foreign_symbols": sorted(shard.get("foreign", set())),
                    "security_definition_symbols": sorted(shard.get("sec_def", set())),
                    "ohlc_symbols": {
                        kind: sorted(symbols) for kind, symbols in shard.items()
                        if kind.startswith("ohlc:") or kind.startswith("ohlc_closed:")
                    },
                    "index_channels": [*MARKET_INDEXES, "VN30_ESTIMATED"] if index == 0 else [],
                    "stream_count": sum(len(symbols) for symbols in shard.values())
                    + (INDEX_STREAMS if index == 0 else 0),
                    "stream_limit": DNSE_STREAM_LIMIT,
                    "sent_stream_count": sum(len(symbols) for symbols in sent[index].values()) if index < len(sent) else 0,
                }
                for index, shard in enumerate(shards)
            ],
            "cached_quotes": len(self._quotes),
            "market_state": self._session_mgr.get_market_state().value,
            "is_market_open": self._session_mgr.is_market_open(),
            "total_trades": self._total_trades_received,
            "last_message_at": self._last_message_at,
            "seconds_since_last_message": time_since_message,
            "receiving_data": time_since_message is not None and time_since_message < 30,
            "health": {
                "uptime_seconds": self._health_tracker.uptime_seconds,
                "total_messages": self._health_tracker.total_messages,
                "active_channels": self._health_tracker.active_channels,
                "is_receiving_data": self._health_tracker.is_receiving_data,
                "validation_rejects": self._validation_rejects,
                "channels": self._health_tracker.get_status(),
            },
        }

    def get_quote(self, symbol: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            return self._quotes.get(symbol.upper())

    def get_orderbook(self, symbol: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            return self._orderbooks.get(symbol.upper())

    def get_snapshot(self) -> Dict[str, Any]:
        with self._lock:
            stocks = [
                quote for symbol, quote in self._quotes.items()
                if symbol in self._universe_symbols
            ]
        return {"stocks": stocks, "total": len(stocks)}

    def get_market_board_snapshot(self) -> Dict[str, Any]:
        with self._lock:
            stocks = [
                {**baseline, **self._quotes.get(symbol, {}), **self._market_foreign(symbol)}
                for symbol, baseline in self._market_baseline.items()
            ]
            live_symbols = sum(1 for symbol in self._market_baseline if self._quotes.get(symbol, {}).get("source") == "dnse-ws")
        return {"stocks": stocks, "total": len(stocks), "liveSymbols": live_symbols, "source": "mixed" if live_symbols else "postgres"}

    def get_assignment(self, symbol: str) -> Dict[str, Any]:
        sym = symbol.strip().upper()
        with self._lock:
            if sym not in self._universe_symbols and sym not in MARKET_INDEXES:
                return {"symbol": sym, "found": False}
            feeds = dict(self._symbol_assignments.get(sym, {}))
            pending = [feed for feed in self._pending_streams if feed.endswith(f":{sym}")]
            sent_feeds = dict(self._sent_assignments.get(sym, {}))
            if sym in MARKET_INDEXES:
                feeds["market_index"] = 1
                if self._upstream_connections:
                    sent_feeds["market_index"] = 1
            observed = {
                kind: info for kind, info in self._observed_feeds.get(sym, {}).items()
                if sent_feeds.get(kind) == info["connection"]
            }
        return {"symbol": sym, "found": True, "plannedFeeds": feeds, "sentFeeds": sent_feeds, "observedFeeds": observed, "pending": pending}

    def _observe_feed(self, kind: str, data: Any, connection: int) -> None:
        symbol = str(getattr(data, "symbol", None) or getattr(data, "indexName", "") or "").upper()
        if not symbol:
            return
        if kind in {"ohlc", "ohlc_closed"}:
            kind = f"{kind}:{getattr(data, 'resolution', '')}"
        with self._lock:
            self._observed_feeds.setdefault(symbol, {})[kind] = {
                "connection": connection,
                "receivedAt": time.time(),
            }

    def _market_foreign(self, symbol: str) -> Dict[str, Any]:
        foreign = self._foreign.get(symbol)
        return {"foreign_flow": foreign["netValue"] / 1e9} if foreign else {}

    def _get_market_stocks(self) -> List[Dict[str, Any]]:
        with self._lock:
            return [
                {**baseline, **self._quotes.get(symbol, {}), **self._market_foreign(symbol)}
                for symbol, baseline in self._market_baseline.items()
            ]

    def get_trade_history(self, symbol: str, limit: int = 100) -> List[Dict[str, Any]]:
        sym = symbol.upper()
        return get_list_range(f"trade:{sym}", 0, limit - 1)

    def get_trade_extra_history(self, symbol: str, limit: int = 100) -> List[Dict[str, Any]]:
        sym = symbol.upper()
        return get_list_range(f"trade_extra:{sym}", 0, limit - 1)

    def get_ohlc_history(
        self,
        symbol: str,
        resolution: str = "1",
        from_time: Optional[int] = None,
        to_time: Optional[int] = None,
        limit: int = 500,
    ) -> List[Dict[str, Any]]:
        sym = symbol.upper()
        min_score = from_time if from_time else "-inf"
        max_score = to_time if to_time else "+inf"
        return get_sorted_set_range(f"ohlc_closed:{sym}:{resolution}", min_score, max_score)[-limit:]

    def get_ohlc_live(self, symbol: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            ohlc = self._ohlc.get(symbol.upper(), {})
            return ohlc if ohlc.get("type") == "live" else None

    def subscribe_symbols(self, symbols: List[str]) -> None:
        with self._lock:
            for sym in symbols:
                normalized = sym.strip().upper()
                if normalized in self._universe_symbols:
                    self._requested_symbols.setdefault(normalized, None)
            self._refresh_symbols_locked()

    def subscribe_ohlc(self, symbols: List[str], resolution: str) -> None:
        if resolution not in OHLC_RESOLUTIONS:
            raise ValueError(f"Unsupported OHLC resolution: {resolution}")
        with self._lock:
            requested = self._requested_ohlc.setdefault(resolution, set())
            valid_symbols = self._universe_symbols | set(MARKET_INDEXES)
            requested.update(sym.strip().upper() for sym in symbols if sym.strip().upper() in valid_symbols)
            self._refresh_symbols_locked()

    def unsubscribe_ohlc(self, symbols: List[str], resolution: str) -> None:
        with self._lock:
            requested = self._requested_ohlc.get(resolution)
            if requested is not None:
                requested.difference_update(sym.strip().upper() for sym in symbols)
                if not requested:
                    del self._requested_ohlc[resolution]
            self._refresh_symbols_locked()

    @staticmethod
    def _positive_float(value: Any) -> float:
        try:
            parsed = float(value)
        except (TypeError, ValueError):
            return 0.0
        return parsed if math.isfinite(parsed) and parsed > 0 else 0.0

    def set_market_universe(self, stocks: List[Dict[str, Any]]) -> None:
        """Subscribe the database stock universe to trade ticks for market-wide data."""
        stocks = [stock for stock in stocks if str(stock.get("exchange") or "").upper() == "HOSE"]
        with self._lock:
            self._universe_symbols = {
                str(stock["symbol"]).strip().upper() for stock in stocks if stock.get("symbol")
            }
            self._stock_metadata = {
                str(stock["symbol"]).strip().upper(): {
                    "name": str(stock.get("name") or stock["symbol"]),
                    "exchange": str(stock.get("exchange") or ""),
                    "industry": str(stock.get("industry") or ""),
                    "sector": str(stock.get("sector") or stock.get("industry") or "Khác"),
                    "marketCap": self._positive_float(stock.get("market_cap")),
                    "sharesOutstanding": self._positive_float(stock.get("shares_outstanding")),
                    "refPrice": to_vnd_price(stock.get("ref_price")),
                    "ceiling": to_vnd_price(stock.get("ceiling")),
                    "floor": to_vnd_price(stock.get("floor")),
                }
                for stock in stocks if stock.get("symbol")
            }
            self._market_baseline = {}
            for stock in stocks:
                symbol = str(stock.get("symbol") or "").strip().upper()
                if not symbol:
                    continue
                close_price = float(stock.get("close") or 0)
                reference_price = to_vnd_price(stock.get("ref_price"))
                reference_price = reference_price if reference_price > 0 else None
                price = close_price * 1000
                change_pct = ((price - reference_price) / reference_price * 100) if reference_price else None
                meta = self._stock_metadata[symbol]
                shares = meta["sharesOutstanding"]
                market_cap = round(shares * price) if (shares > 0 and price > 0) else meta["marketCap"]
                self._market_baseline[symbol] = {
                    **meta,
                    "symbol": symbol,
                    "marketCap": market_cap,
                    "price": price,
                    "ref": reference_price,
                    "ceiling": to_vnd_price(stock.get("ceiling")),
                    "floor": to_vnd_price(stock.get("floor")),
                    "changePercent": change_pct,
                    "change_pct": change_pct,
                    "volume": int(stock.get("volume_total") or 0),
                    "tradingValue": 0,
                    "source": "postgres",
                    "stale": True,
                }
            self._refresh_symbols_locked()

    def unsubscribe_symbols(self, symbols: List[str]) -> None:
        with self._lock:
            for sym in symbols:
                self._requested_symbols.pop(sym.strip().upper(), None)
            self._refresh_symbols_locked()

    def _refresh_symbols_locked(self) -> None:
        self._subscribed = set(self._requested_symbols) & self._universe_symbols
        if self._include_sec_def:
            desired: Dict[str, Set[str]] = {"sec_def": set(self._universe_symbols)}
        else:
            desired = {
                "trades": set(self._universe_symbols),
                "foreign": set(self._universe_symbols),
            }
            for resolution, symbols in self._requested_ohlc.items():
                valid = symbols & (self._universe_symbols | set(MARKET_INDEXES))
                desired[f"ohlc:{resolution}"] = valid
                desired[f"ohlc_closed:{resolution}"] = valid
            desired["quotes"] = set(self._universe_symbols)

        quote_overflow: Set[str] = set()
        if "quotes" in desired:
            high_priority = INDEX_STREAMS + sum(len(symbols) for kind, symbols in desired.items() if kind != "quotes")
            quote_budget = max(0, MAX_UPSTREAM_CONNECTIONS * DNSE_STREAM_LIMIT - high_priority)
            if len(desired["quotes"]) > quote_budget:
                requested_first = sorted(desired["quotes"] & set(self._requested_symbols))
                others = sorted(desired["quotes"] - set(requested_first))
                kept = set((requested_first + others)[:quote_budget])
                quote_overflow = desired["quotes"] - kept
                desired["quotes"] = kept

            # Use remaining upstream stream capacity for `trade_extra` (active buy/sell order flow),
            # prioritized by requested symbols and largest market cap so liquid stocks are always covered.
            used_streams = INDEX_STREAMS + sum(len(symbols) for symbols in desired.values())
            extra_budget = max(0, MAX_UPSTREAM_CONNECTIONS * DNSE_STREAM_LIMIT - used_streams)
            if extra_budget > 0 and self._universe_symbols:
                req = sorted(self._universe_symbols & set(self._requested_symbols))
                rem = sorted(
                    self._universe_symbols - set(req),
                    key=lambda s: (-float(self._stock_metadata.get(s, {}).get("marketCap") or 0), s),
                )
                desired["trade_extra"] = set((req + rem)[:extra_budget])

        previous = self._connection_subscriptions
        shards = [{kind: set() for kind in desired} for _ in range(max(1, len(previous)))]
        loads = [INDEX_STREAMS] + [0] * (len(shards) - 1)
        for index, shard in enumerate(previous):
            for kind, symbols in shard.items():
                if kind not in desired:
                    continue
                kept = symbols & desired[kind]
                shards[index][kind].update(kept)
                loads[index] += len(kept)

        pending_streams = [f"quotes:{symbol}" for symbol in sorted(quote_overflow)]
        for kind in desired:
            assigned = {symbol for shard in shards for symbol in shard[kind]}
            for symbol in sorted(desired[kind] - assigned):
                candidates = sorted(range(len(shards)), key=lambda index: (loads[index], index))
                index = next((i for i in candidates if loads[i] < DNSE_STREAM_LIMIT), None)
                if index is None and len(shards) < MAX_UPSTREAM_CONNECTIONS:
                    shards.append({feed: set() for feed in desired})
                    loads.append(0)
                    index = len(shards) - 1
                if index is None:
                    pending_streams.append(f"{kind}:{symbol}")
                    continue
                shards[index][kind].add(symbol)
                loads[index] += 1

        while len(shards) > 1 and not any(shards[-1].values()):
            shards.pop()
        self._connection_subscriptions = shards
        self._symbol_assignments = {}
        for index, shard in enumerate(shards):
            for kind, symbols in shard.items():
                for symbol in symbols:
                    self._symbol_assignments.setdefault(symbol, {})[kind] = index + 1
        self._pending_streams = pending_streams
        self._pending_symbols = {item.split(":")[-1] for item in pending_streams}
        self._active_symbols = {symbol for shard in shards for symbol in shard.get("trades", set())}

    def _restore_subscriptions(self) -> None:
        """Restore the backend's shared subscription registry after a restart."""
        try:
            from app.infrastructure.external_api.dnse.redis_pub import get_redis

            counts = get_redis().hgetall(SUBSCRIBED_SYMBOLS_KEY)
            self.subscribe_symbols(
                [symbol for symbol, count in counts.items() if int(count) > 0]
            )
            ohlc_counts = get_redis().hgetall(SUBSCRIBED_OHLC_KEY)
            for key, count in ohlc_counts.items():
                if int(count) > 0 and ":" in key:
                    resolution, symbol = key.split(":", 1)
                    if resolution in OHLC_RESOLUTIONS:
                        self.subscribe_ohlc([symbol], resolution)
        except Exception as e:
            print(f"[DNSE Stream] Could not restore Redis subscriptions: {e}")

    def _load_market_universe(self) -> None:
        try:
            conn = get_raw_connection()
            try:
                with conn.cursor() as cur:
                    cur.execute("""
                        SELECT s.symbol, s.name, s.exchange, s.industry, s.sector, s.market_cap,
                               im.shares_outstanding,
                               s.ref_price, s.ceiling, s.floor, latest.open, latest.close,
                               daily.volume_total
                        FROM stocks s
                        LEFT JOIN instrument_master im ON im.symbol = s.symbol
                        LEFT JOIN LATERAL (
                            SELECT open, close, date
                            FROM market_data_daily_calculation
                            WHERE ticker = s.symbol ORDER BY date DESC LIMIT 1
                        ) latest ON TRUE
                        LEFT JOIN market_data_daily daily
                          ON daily.ticker = s.symbol AND daily.date = latest.date
                        WHERE s.exchange = 'HOSE'
                        ORDER BY s.symbol
                    """)
                    columns = [column[0] for column in cur.description]
                    self.set_market_universe([dict(zip(columns, row)) for row in cur.fetchall()])
            finally:
                conn.close()
            self._restore_security_definitions()
            print(f"[DNSE Stream] Loaded {len(self._universe_symbols)} HOSE symbols from stocks table")
        except Exception as e:
            print(f"[DNSE Stream] Could not load stock universe from database: {e}")

    def _restore_security_definitions(self) -> None:
        """Restore the latest bands when starting after the premarket feed ended."""
        from app.infrastructure.external_api.dnse.redis_pub import get_redis

        try:
            symbols = sorted(self._universe_symbols)
            values = get_redis().mget([f"stock:{symbol}:sec_def" for symbol in symbols]) if symbols else []
            for raw in values:
                if not raw:
                    continue
                try:
                    self._apply_security_definition(json.loads(raw))
                except (TypeError, ValueError, AttributeError):
                    continue
        except Exception as e:
            print(f"[DNSE Stream] Security-definition restore unavailable: {type(e).__name__}")

    def start(self) -> None:
        if self._running:
            return
        self._load_market_universe()
        if not self._settings.dnse_enabled:
            return
        self._running = True

        if self._settings.dnse_api_key and self._settings.dnse_api_secret:
            self._restore_subscriptions()
            self._thread = threading.Thread(
                target=self._run_ws_loop, daemon=True, name="dnse-ws"
            )
            self._thread.start()
            print("[DNSE Stream] Starting live WebSocket hub with TradingClient...")

    def stop(self) -> None:
        self._running = False
        self._connected = False

    def _replay_latest_quotes(self) -> int:
        """Restore today's persistent latest quote keys as stale seeds."""
        try:
            from app.infrastructure.external_api.dnse.redis_pub import get_redis
            r = get_redis()
        except Exception:
            return 0

        total_replayed = 0
        try:
            for key in r.scan_iter("stock:*:quote", count=100):
                key_str = key.decode() if isinstance(key, bytes) else key
                value = r.get(key_str)
                if not value:
                    continue
                try:
                    data = json.loads(value)
                    trade_date = str(data.get("time") or data.get("lastUpdate") or "")[:10]
                    if trade_date != datetime.now(TZ_VN).date().isoformat():
                        continue
                    symbol = key_str[len("stock:"):-len(":quote")].upper()
                    self._handle_replayed_message(f"trade:{symbol}", data)
                    total_replayed += 1
                except Exception:
                    pass
        except Exception as e:
            print(f"[DNSE Stream] Latest quote replay error: {e}")

        if total_replayed > 0:
            print(f"[DNSE Stream] Restored {total_replayed} current-session quote snapshots")
        return total_replayed

    def _handle_replayed_message(self, suffix: str, data: Dict[str, Any]) -> None:
        """Keep replayed prices visibly stale until a new DNSE tick arrives."""
        if suffix.startswith("trade:"):
            sym = suffix.replace("trade:", "").upper()
            with self._lock:
                if sym in self._universe_symbols:
                    raw_price = data.get("price")
                    meta = self._stock_metadata.get(sym, {})
                    raw_reference = meta.get("refPrice")
                    try:
                        price = float(raw_price)
                        reference = float(raw_reference)
                    except (TypeError, ValueError):
                        price = reference = 0
                    reference = reference if math.isfinite(reference) and reference > 0 else None
                    price = price if math.isfinite(price) and price > 0 else None
                    change = price - reference if price is not None and reference is not None else None
                    change_pct = change / reference * 100 if change is not None and reference is not None else None
                    shares = self._positive_float(meta.get("sharesOutstanding"))
                    replayed_mcap = (
                        round(shares * price)
                        if (shares > 0 and price is not None)
                        else self._positive_float(data.get("marketCap")) or self._positive_float(meta.get("marketCap"))
                    )
                    self._quotes[sym] = {
                        **data,
                        "price": price,
                        "marketCap": replayed_mcap,
                        "change": change,
                        "changePercent": change_pct,
                        "change_pct": change_pct,
                        "ref": reference,
                        "prevClose": reference,
                        "trend": "unknown" if change_pct is None else "up" if change_pct > 0 else "down" if change_pct < 0 else "steady",
                        "source": "dnse-replay",
                        "stale": True,
                    }

    def _map_trade(self, data: Any) -> Dict[str, Any]:
        sym = str(getattr(data, "symbol", "") or "").upper()
        metadata = self._stock_metadata.get(sym, {})
        price = to_vnd_price(getattr(data, "price", 0))
        volume = int(getattr(data, "totalVolumeTraded", 0) or 0)
        open_price = to_vnd_price(getattr(data, "openPrice", 0))
        prev_close = float(metadata.get("refPrice", 0) or 0)
        prev_close = prev_close if prev_close > 0 else None
        ceiling = float(metadata.get("ceiling", 0) or 0)
        floor = float(metadata.get("floor", 0) or 0)
        reference_status = "available" if prev_close else "missing"
        # A stale security definition must not turn a valid trade into a false
        # daily return (e.g. SSI 20,150 against a legacy reference of 36,050).
        if (floor > 0 and price < floor) or (ceiling > 0 and price > ceiling):
            prev_close = None
            ceiling = floor = 0.0
            reference_status = "inconsistent"
        change = price - prev_close if prev_close else None
        pct = change / prev_close * 100 if prev_close else None
        shares = self._positive_float(metadata.get("sharesOutstanding"))
        fallback_mcap = self._positive_float(metadata.get("marketCap"))
        market_cap = round(shares * price) if (shares > 0 and price > 0) else fallback_mcap
        return {
            "symbol": sym,
            "name": metadata.get("name", sym),
            "exchange": metadata.get("exchange", ""),
            "industry": metadata.get("industry", ""),
            "sector": metadata.get("sector", "Khác"),
            "marketCap": market_cap,
            "price": price,
            "change": change,
            "changePercent": pct,
            "change_pct": pct,
            "ref": prev_close,
            "volume": volume,
            "tradingValueRaw": float(getattr(data, "grossTradeAmount", 0) or 0),
            "matchVolume": int(getattr(data, "quantity", 0) or 0),
            "time": getattr(data, "time", None),
            "open": open_price or price,
            "high": to_vnd_price(getattr(data, "highestPrice", price) or price),
            "low": to_vnd_price(getattr(data, "lowestPrice", price) or price),
            "prevClose": prev_close,
            "ceiling": ceiling,
            "floor": floor,
            "priceBandAsOf": metadata.get("priceBandAsOf"),
            "referenceStatus": reference_status,
            "trend": "unknown" if pct is None else "up" if pct > 0 else "down" if pct < 0 else "steady",
            "lastUpdate": getattr(data, "time", None) or datetime.now().astimezone().isoformat(),
            "receivedAt": getattr(data, "receivedAt", None),
            "source": "dnse-ws",
            "stale": False,
        }

    def _map_quote(self, data: Any, symbol: str) -> Dict[str, Any]:
        bids = [
            {"price": to_vnd_price(level.price), "volume": int(level.quantity)}
            for level in (getattr(data, "bid", None) or [])
        ]
        asks = [
            {"price": to_vnd_price(level.price), "volume": int(level.quantity)}
            for level in (getattr(data, "offer", None) or [])
        ]
        return {
            "symbol": symbol,
            "bids": bids,
            "asks": asks,
            "lastUpdate": getattr(data, "time", None) or datetime.now().astimezone().isoformat(),
            "receivedAt": int(time.time() * 1000),
            "source": "dnse-ws",
            "stale": False,
        }

    def _map_ohlc(self, data: Any) -> Dict[str, Any]:
        sym = str(getattr(data, "symbol", "") or "").upper()
        return {
            "symbol": sym,
            "open": to_vnd_price(getattr(data, "open", 0)),
            "high": to_vnd_price(getattr(data, "high", 0)),
            "low": to_vnd_price(getattr(data, "low", 0)),
            "close": to_vnd_price(getattr(data, "close", 0)),
            "volume": int(getattr(data, "volume", 0) or 0),
            "resolution": getattr(data, "resolution", "1"),
            "timestamp": getattr(data, "time", None),
            "lastUpdate": datetime.now(timezone.utc).isoformat(),
        }

    def _map_market_index(self, data: Any) -> Dict[str, Any]:
        name = getattr(data, "indexName", "") or ""
        def optional_number(value: Any) -> Optional[float]:
            try:
                parsed = float(value)
            except (TypeError, ValueError):
                return None
            return parsed if math.isfinite(parsed) else None

        volume = optional_number(getattr(data, "totalVolumeTraded", None))
        return {
            "name": name.upper(),
            "value": optional_number(getattr(data, "valueIndexes", None)),
            "change": optional_number(getattr(data, "changedValue", None)),
            "changePercent": optional_number(getattr(data, "changedRatio", None)),
            "volume": int(volume) if volume is not None else None,
            "tradingValueRaw": optional_number(getattr(data, "grossTradeAmount", None)),
            "lastUpdate": getattr(data, "transactTime", None)
            or getattr(data, "time", None)
            or datetime.now(timezone.utc).isoformat(),
            "receivedAt": getattr(data, "receivedAt", None),
        }

    def _map_foreign(self, data: Any) -> Dict[str, Any]:
        sym = str(getattr(data, "symbol", "") or "").upper()
        # ForeignInvestor fields are camelCase; map safely
        buy_vol = int(getattr(data, "buyVolume", 0) or 0)
        sell_vol = int(getattr(data, "sellVolume", 0) or 0)
        buy_val = float(getattr(data, "buyTradedAmount", 0) or 0)
        sell_val = float(getattr(data, "sellTradedAmount", 0) or 0)
        room_limit = int(getattr(data, "foreignerOrderLimitQuantity", 0) or 0)
        room_remaining = int(getattr(data, "foreignerBuyPossibleQuantity", 0) or 0)
        return {
            "symbol": sym,
            "buyVolume": buy_vol,
            "sellVolume": sell_vol,
            "netVolume": buy_vol - sell_vol,
            "buyValue": buy_val,
            "sellValue": sell_val,
            "netValue": buy_val - sell_val,
            "roomLimit": room_limit,
            "roomRemaining": room_remaining,
            "lastUpdate": getattr(data, "transactTime", None) or datetime.now(timezone.utc).isoformat(),
        }

    def _map_sec_def(self, data: Any) -> Dict[str, Any]:
        sym = str(getattr(data, "symbol", "") or "").upper()
        return {
            "symbol": sym,
            "name": self._stock_metadata.get(sym, {}).get("name", sym),
            "exchange": self._stock_metadata.get(sym, {}).get("exchange", "HOSE"),
            "ceiling": to_vnd_price(getattr(data, "ceilingPrice", 0)),
            "floor": to_vnd_price(getattr(data, "floorPrice", 0)),
            "prevClose": to_vnd_price(getattr(data, "basicPrice", 0)),
            "lastUpdate": datetime.now(TZ_VN).isoformat(),
        }

    def _on_expected_price(self, data: Any) -> None:
        self._last_message_at = time.time()
        self._health_tracker.record_message("expected_price")
        sym = str(getattr(data, "symbol", "") or "").upper()
        if not sym:
            return
        payload = {
            "symbol": sym,
            "expectedPrice": to_vnd_price(getattr(data, "expected_price", 0)),
            "matchedVolume": int(getattr(data, "matched_volume", 0) or 0),
            "receivedAt": getattr(data, "receivedAt", None),
            "lastUpdate": datetime.now(timezone.utc).isoformat(),
        }
        validated = validate_payload(ValidatedExpectedPrice, payload)
        if validated is None:
            self._validation_rejects += 1
            return
        set_cache(f"stock:{sym}:expected_price", payload, 2)
        publish_json(f"expected_price:{sym}", payload)

    def _on_foreign_trading(self, data: Any) -> None:
        self._last_message_at = time.time()
        self._health_tracker.record_message("foreign")
        payload = self._map_foreign(data)
        sym = payload.get("symbol")
        if not sym:
            return
        validated = validate_payload(ValidatedForeignTrading, payload)
        if validated is None:
            self._validation_rejects += 1
            return
        with self._lock:
            self._foreign[sym] = payload
        set_cache(f"stock:{sym}:foreign", payload, 5)
        publish_json(f"foreign:{sym}", payload)
        self._queue_market_flush()

    def _on_market_index(self, data: Any) -> None:
        self._last_message_at = time.time()
        self._health_tracker.record_message("market_index")
        payload = self._map_market_index(data)
        name = payload.get("name", "")
        if not name:
            return
        validated = validate_payload(ValidatedMarketIndex, payload)
        if validated is None:
            self._validation_rejects += 1
            return
        with self._lock:
            self._market_index[name] = payload
        set_cache(f"index:{name}", payload, 15)
        publish_json(f"index:{name}", payload)
        self._publish_indices()
        if name == "VNINDEX":
            self._publish_liquidity_from_index(payload)

    def _on_estimated_market_index(self, data: Any) -> None:
        self._last_message_at = time.time()
        self._health_tracker.record_message("estimated_market_index")
        payload = self._map_market_index(data)
        name = payload.get("name", "")
        if name != "VN30":
            return
        payload["estimated"] = True
        payload["name"] = "VN30_ESTIMATED"
        if validate_payload(ValidatedMarketIndex, payload) is None:
            self._validation_rejects += 1
            return
        with self._lock:
            self._estimated_vn30 = payload
        set_cache("index:VN30_ESTIMATED", payload, 15)
        publish_json("index:VN30_ESTIMATED", payload)
        self._publish_indices()

    def _on_ohlc_closed(self, data: Any) -> None:
        self._last_message_at = time.time()
        self._health_tracker.record_message("ohlc_closed")
        payload = self._map_ohlc(data)
        sym = payload.get("symbol")
        if not sym:
            return
        validated = validate_payload(ValidatedOhlc, payload)
        if validated is None:
            self._validation_rejects += 1
            return
        timestamp = payload.get("timestamp") or int(datetime.now().timestamp())
        resolution = payload.get("resolution", "1")
        with self._lock:
            self._ohlc[sym] = {**payload, "type": "closed"}
        set_cache(f"stock:{sym}:ohlc_closed", payload, 0)  # overwrite latest snapshot; no TTL
        ohlc_key = f"ohlc_closed:{sym}:{resolution}"
        add_to_sorted_set(ohlc_key, timestamp, payload, ttl=86400)
        publish_json(f"ohlc_closed:{sym}", payload)

    def _on_ohlc(self, data: Any) -> None:
        self._last_message_at = time.time()
        self._health_tracker.record_message("ohlc_live")
        payload = self._map_ohlc(data)
        sym = payload.get("symbol")
        if not sym:
            return
        validated = validate_payload(ValidatedOhlc, payload)
        if validated is None:
            self._validation_rejects += 1
            return
        with self._lock:
            self._ohlc[sym] = {**payload, "type": "live"}
        set_cache(f"stock:{sym}:ohlc", payload, 2)
        publish_json(f"ohlc:{sym}", payload)

    def _on_quote(self, data: Any) -> None:
        self._last_message_at = time.time()
        self._health_tracker.record_message("orderbook")
        sym = str(getattr(data, "symbol", "") or "").upper()
        if not sym:
            return
        book = self._map_quote(data, sym)
        validated = validate_payload(ValidatedOrderBook, book)
        if validated is None:
            self._validation_rejects += 1
            return
        with self._lock:
            self._orderbooks[sym] = book
        set_cache(f"stock:{sym}:orderbook", book, 0)
        publish_json(f"orderbook:{sym}", book)

    def _on_sec_def(self, data: Any) -> None:
        self._last_message_at = time.time()
        self._health_tracker.record_message("sec_def")
        payload = self._map_sec_def(data)
        sym = payload.get("symbol")
        if not sym:
            return
        validated = validate_payload(ValidatedSecurityDef, payload)
        if validated is None:
            self._validation_rejects += 1
            return
        if not self._apply_security_definition(payload):
            self._validation_rejects += 1
            return
        set_cache(f"stock:{sym}:sec_def", payload, 0)
        with self._lock:
            quote = dict(self._quotes[sym]) if sym in self._quotes else None
        if quote:
            set_cache(f"stock:{sym}:quote", quote, 0)
        publish_json(f"sec_def:{sym}", payload)
        self._queue_market_flush()

    def _apply_security_definition(self, payload: Dict[str, Any]) -> bool:
        sym = payload.get("symbol")
        ceiling, floor = float(payload.get("ceiling") or 0), float(payload.get("floor") or 0)
        reference = float(payload.get("prevClose") or 0)
        if not sym or not all(math.isfinite(value) and value > 0 for value in (ceiling, floor)) or ceiling < floor:
            return False
        bands = {"ceiling": ceiling, "floor": floor, "priceBandAsOf": payload.get("lastUpdate")}
        current_reference = (math.isfinite(reference) and reference > 0
                             and str(payload.get("lastUpdate") or "")[:10] == datetime.now(TZ_VN).date().isoformat())
        with self._lock:
            self._sec_def[sym] = payload
            if sym in self._stock_metadata:
                metadata = self._stock_metadata[sym]
                metadata.update(bands)
                if current_reference:
                    metadata["refPrice"] = reference
                baseline = self._market_baseline.get(sym)
                if baseline:
                    baseline.update(bands)
                    if current_reference:
                        baseline["ref"] = reference
                        if baseline["price"] > 0:
                            change = (baseline["price"] - reference) / reference * 100
                            baseline.update(changePct=change, changePercent=change, change_pct=change)
            if sym in self._quotes:
                self._quotes[sym].update(bands)
        return True

    def _on_trade_extra(self, data: Any) -> None:
        self._last_message_at = time.time()
        self._health_tracker.record_message("trade_extra")
        sym = str(getattr(data, "symbol", "") or "").upper()
        if not sym:
            return
        price_vnd = to_vnd_price(getattr(data, "price", 0))
        qty = int(getattr(data, "quantity", None) or getattr(data, "volume", 0) or 0)
        raw_side = getattr(data, "side", None)
        if raw_side is None:
            raw_side = getattr(data, "match_type", "")
        side_label = classify_order_flow_side(raw_side)
        raw_time = getattr(data, "time", None)
        try:
            trade_date = datetime.fromisoformat(str(raw_time)[:10]).date() if raw_time else datetime.now(TZ_VN).date()
        except ValueError:
            trade_date = datetime.now(TZ_VN).date()

        payload = {
            "symbol": sym,
            "price": price_vnd,
            "volume": qty,
            "orderId": getattr(data, "order_id", "") or "",
            "matchType": side_label.upper() if side_label != "unknown" else str(raw_side or ""),
            "side": side_label,
            "receivedAt": getattr(data, "receivedAt", None),
            "lastUpdate": datetime.now(timezone.utc).isoformat(),
        }
        validated = validate_payload(ValidatedTradeExtra, payload)
        if validated is None:
            self._validation_rejects += 1
            return
        with self._lock:
            book = self._orderbooks.get(sym)
            bids = list(book.get("bids") or []) if isinstance(book, dict) else []
            asks = list(book.get("asks") or []) if isinstance(book, dict) else []
        bid_prices = [
            self._positive_float(b.get("price"))
            for b in bids
            if isinstance(b, dict) and self._positive_float(b.get("volume")) > 0
        ]
        ask_prices = [
            self._positive_float(a.get("price"))
            for a in asks
            if isinstance(a, dict) and self._positive_float(a.get("volume")) > 0
        ]
        best_bid = max((p for p in bid_prices if p > 0), default=None)
        best_ask = min((p for p in ask_prices if p > 0), default=None)
        self._order_flow.record(
            sym,
            qty,
            price_vnd,
            raw_side,
            trade_date,
            best_bid=best_bid,
            best_ask=best_ask,
        )
        set_cache(f"stock:{sym}:trade_extra", payload, 2)
        push_to_list(f"trade_extra:{sym}", payload, max_len=100, ttl=300)
        publish_json(f"trade_extra:{sym}", payload)

    def _maybe_flush_order_flow(self, force: bool = False) -> None:
        now = time.time()
        if not force and (now - self._last_order_flow_flush_at) < 60.0:
            return
        self._last_order_flow_flush_at = now
        try:
            self._order_flow.flush_to_db()
        except Exception as exc:
            print(f"[DNSE Stream] Order-flow DB flush warning: {exc}")
        try:
            self._order_flow.flush_side_diag_to_redis()
        except Exception as exc:
            print(f"[DNSE Stream] Order-flow side-diag Redis flush warning: {exc}")

    def _on_trade(self, data: Any) -> None:
        self._last_message_at = time.time()
        self._health_tracker.record_message("trade")
        self._total_trades_received += 1
        trade = self._map_trade(data)
        sym = trade.get("symbol")
        if not sym:
            return
        validated = validate_payload(ValidatedTrade, trade)
        if validated is None:
            self._validation_rejects += 1
            return
        with self._lock:
            self._quotes[sym] = trade
            if sym not in self._trades:
                self._trades[sym] = []
            self._trades[sym].append(trade)
            if len(self._trades[sym]) > 100:
                self._trades[sym] = self._trades[sym][-100:]
        set_cache(f"stock:{sym}:quote", trade, 0)  # overwrite latest snapshot; no TTL
        push_to_list(f"trade:{sym}", trade, max_len=100, ttl=300)
        publish_json(f"trade:{sym}", trade)
        self._queue_market_flush()

    def _queue_market_flush(self) -> None:
        if self._market_flush_handle is not None:
            return
        try:
            self._market_flush_handle = asyncio.get_running_loop().call_later(1.0, self._flush_market)
        except RuntimeError:
            self._flush_market()

    def _flush_market(self) -> None:
        self._market_flush_handle = None
        self._maybe_broadcast_snapshot()
        self._maybe_publish_heatmap()

    def _publish_indices(self) -> None:
        with self._lock:
            indices = list(self._market_index.values())
            if self._estimated_vn30:
                indices.append(self._estimated_vn30)
        if indices:
            payload = {"indices": indices, "lastUpdate": datetime.now(timezone.utc).isoformat()}
            set_cache("market:indices", payload, 15)
            publish_json("indices", payload)

    def _maybe_broadcast_snapshot(self) -> None:
        snap = self.get_market_board_snapshot()
        if not snap["stocks"]:
            return
        set_cache("market:snapshot", snap, 3)
        publish_json("snapshot", snap)
        self._publish_breadth(snap["stocks"])

    def _publish_breadth(self, stocks: List[Dict]) -> None:
        changes = []
        for stock in stocks:
            raw_change = stock.get("changePercent")
            if raw_change is None:
                raw_change = stock.get("change_pct")
            try:
                change = float(raw_change)
            except (TypeError, ValueError):
                continue
            if math.isfinite(change):
                changes.append(change)

        adv = sum(1 for change in changes if change > 0)
        dec = sum(1 for change in changes if change < 0)
        unch = sum(1 for change in changes if change == 0)
        total = len(stocks)
        payload = {
            "advancers": adv,
            "decliners": dec,
            "unchanged": unch,
            "available": len(changes),
            "unknown": total - len(changes),
            "total": total,
            "coverage": len(changes) / total if total else 0,
            "lastUpdate": datetime.now(timezone.utc).isoformat(),
        }
        set_cache("market:breadth", payload, 5)
        publish_json("breadth", payload)

    def _publish_liquidity_from_index(self, index: Dict[str, Any]) -> None:
        stocks = self._get_market_stocks()
        payload = {
            "totalValueBillion": index.get("tradingValueRaw"),
            "stockCount": len(stocks),
            "topByVolume": sorted(stocks, key=lambda s: s.get("volume", 0), reverse=True)[:10],
            "lastUpdate": index["lastUpdate"],
            "source": "dnse-market-index",
        }
        set_cache("market:liquidity", payload, 5)
        publish_json("liquidity", payload)

    def _maybe_publish_heatmap(self) -> None:
        stocks = self._get_market_stocks()
        if not stocks:
            return
        sectors = build_sector_heatmap(stocks, include_live_count=True)
        payload = {"sectors": sectors, "lastUpdate": datetime.now(timezone.utc).isoformat()}
        set_cache("market:heatmap", payload, 10)
        publish_json("heatmap", payload)

    def _run_ws_loop(self) -> None:
        def channel_for(kind: str) -> str:
            encoding = self._settings.encoding
            board = self._settings.board_id
            if kind == "trades":
                return f"tick.{board}.{encoding}"
            if kind == "trade_extra":
                return f"tick_extra.{board}.{encoding}"
            if kind == "quotes":
                return f"top_price.{board}.{encoding}"
            if kind == "foreign":
                return f"foreign.{board}.{encoding}"
            if kind == "sec_def":
                return f"security_definition.{board}.{encoding}"
            feed, resolution = kind.split(":", 1)
            return f"{feed}.{resolution}.{encoding}"

        async def run_async():
            clients: List[TradingClient] = []
            applied_by_connection: List[Dict[str, Set[str]]] = []
            with self._lock:
                self._estimated_vn30 = None
            replayed = self._replay_latest_quotes()
            if replayed:
                print(f"[DNSE] Replayed {replayed} messages before connecting")

            try:
                while self._running:
                    if not self._session_mgr.is_connected():
                        state = self._session_mgr.get_market_state().value
                        print(f"[DNSE Stream] Market {state} — disconnecting until next session")
                        return

                    include_sec_def = datetime.now(TZ_VN).time() < dt_time(8, 30)
                    with self._lock:
                        if self._include_sec_def != include_sec_def:
                            self._include_sec_def = include_sec_def
                            self._refresh_symbols_locked()
                        target_shards = [
                            {kind: set(symbols) for kind, symbols in shard.items()}
                            for shard in self._connection_subscriptions
                        ]

                    # Keep one connection for index feeds; add symbol shards as demand grows.
                    needed_connections = max(1, len(target_shards))
                    while len(clients) < needed_connections:
                        index = len(clients)
                        client = TradingClient(
                            api_key=self._settings.dnse_api_key,
                            api_secret=self._settings.dnse_api_secret,
                            base_url=self._settings.dnse_ws_url,
                            encoding=self._settings.encoding,
                        )
                        print(f"[DNSE] Connecting upstream {index + 1}/{needed_connections}...")
                        try:
                            await client.connect()
                        except Exception:
                            await client.disconnect()
                            raise
                        clients.append(client)
                        applied_by_connection.append({})
                        def on_error(error, connection=index + 1):
                            detail = {"connection": connection, "error": str(error), "at": datetime.now(timezone.utc).isoformat()}
                            with self._lock:
                                self._subscription_errors.append(detail)
                                self._subscription_errors = self._subscription_errors[-20:]
                            print(f"[DNSE] Upstream {connection}: {error}")
                        client.on("error", on_error)
                        for event, kind, handler in (
                            ("quote", "quotes", self._on_quote),
                            ("trade", "trades", self._on_trade),
                            ("trade_extra", "trade_extra", self._on_trade_extra),
                            ("foreign", "foreign", self._on_foreign_trading),
                            ("security_definition", "sec_def", self._on_sec_def),
                            ("ohlc", "ohlc", self._on_ohlc),
                            ("ohlc_closed", "ohlc_closed", self._on_ohlc_closed),
                        ):
                            def observed(data, kind=kind, handler=handler, connection=index + 1):
                                self._observe_feed(kind, data, connection)
                                handler(data)
                            client.on(event, observed)
                        if index == 0:
                            def observed_index(data):
                                self._observe_feed("market_index", data, 1)
                                self._on_market_index(data)
                            def observed_estimated(data):
                                self._observe_feed("estimated_market_index", data, 1)
                                self._on_estimated_market_index(data)
                            client.on("market_index", observed_index)
                            client.on("estimated_market_index", observed_estimated)
                            for market_index in MARKET_INDEXES:
                                await client.subscribe_market_index(
                                    market_index=market_index, encoding=self._settings.encoding
                                )
                            await client.subscribe_estimated_market_index(
                                "VN30", encoding=self._settings.encoding
                            )
                        self._upstream_connections = len(clients)
                        self._connected = True
                        await asyncio.sleep(0.2)

                    while len(clients) > needed_connections:
                        client = clients.pop()
                        applied_by_connection.pop()
                        await client.disconnect()
                        self._upstream_connections = len(clients)

                    for index, client in enumerate(clients):
                        target = target_shards[index] if index < len(target_shards) else {}
                        applied = applied_by_connection[index]
                        for kind in set(applied) | set(target):
                            removed = applied.get(kind, set()) - target.get(kind, set())
                            if removed:
                                await client.unsubscribe(channel_for(kind), sorted(removed))
                                applied[kind].difference_update(removed)

                        for kind, symbols in target.items():
                            added = symbols - applied.get(kind, set())
                            if not added:
                                continue
                            ordered = sorted(added)
                            if kind == "trades":
                                await client.subscribe_trades(ordered, encoding=self._settings.encoding, board_id=self._settings.board_id)
                            elif kind == "trade_extra":
                                await client.subscribe_trade_extra(ordered, encoding=self._settings.encoding, board_id=self._settings.board_id)
                            elif kind == "quotes":
                                await client.subscribe_quotes(ordered, encoding=self._settings.encoding, board_id=self._settings.board_id)
                            elif kind == "foreign":
                                await client.subscribe_foreign_trading(ordered, board_id=self._settings.board_id, encoding=self._settings.encoding)
                            elif kind == "sec_def":
                                await client.subscribe_sec_def(ordered, board_id=self._settings.board_id, encoding=self._settings.encoding)
                            elif kind.startswith("ohlc_closed:"):
                                await client.subscribe_ohlc_closed(ordered, resolution=kind.split(":", 1)[1], encoding=self._settings.encoding)
                            else:
                                await client.subscribe_ohlc(ordered, resolution=kind.split(":", 1)[1], encoding=self._settings.encoding)
                            applied.setdefault(kind, set()).update(added)
                            print(f"[DNSE] Upstream {index + 1}: subscribed {len(added)} {kind} symbols")

                    with self._lock:
                        self._sent_subscriptions = [
                            {kind: set(symbols) for kind, symbols in shard.items()}
                            for shard in applied_by_connection
                        ]
                        self._sent_assignments = {}
                        for connection, shard in enumerate(applied_by_connection, start=1):
                            for kind, symbols in shard.items():
                                for symbol in symbols:
                                    self._sent_assignments.setdefault(symbol, {})[kind] = connection

                    await asyncio.to_thread(self._maybe_flush_order_flow, False)
                    await asyncio.sleep(1)
            finally:
                try:
                    await asyncio.to_thread(self._maybe_flush_order_flow, True)
                except BaseException as exc:
                    print(f"[DNSE Stream] Final order-flow flush skipped: {exc}")
                self._connected = False
                with self._lock:
                    self._sent_subscriptions = []
                    self._sent_assignments = {}
                for client in reversed(clients):
                    try:
                        await client.disconnect()
                    except Exception as e:
                        print(f"[DNSE] Upstream disconnect failed: {e}")
                self._upstream_connections = 0

        retry_count = 0
        max_retries = 20
        base_delay = 1.0
        max_delay = 120.0
        loaded_session_date = None

        while self._running:
            market_state = self._session_mgr.get_market_state()
            if not self._session_mgr.is_connected():
                print(f"[DNSE Stream] Market {market_state.value} — waiting for trading hours...")
                _, wait_secs = self._session_mgr.next_state_change()
                time.sleep(min(wait_secs, 60))
                continue

            today = datetime.now(TZ_VN).date()
            if loaded_session_date != today:
                with self._lock:
                    self._quotes.clear()
                    self._orderbooks.clear()
                    self._foreign.clear()
                    self._sec_def.clear()
                    self._ohlc.clear()
                    self._market_index.clear()
                    self._observed_feeds.clear()
                    self._estimated_vn30 = None
                self._load_market_universe()
                loaded_session_date = today

            try:
                asyncio.run(run_async())
                retry_count = 0
            except Exception as e:
                retry_count += 1
                print(f"[DNSE Stream] Error (attempt {retry_count}/{max_retries}): {e}")
                self._connected = False

                if retry_count >= max_retries:
                    print("[DNSE Stream] Max retries reached. Waiting for next trading session...")
                    retry_count = 0
                    _, wait_secs = self._session_mgr.next_state_change()
                    time.sleep(min(wait_secs, 300))
                else:
                    delay = min(base_delay * (2 ** (retry_count - 1)), max_delay)
                    print(f"[DNSE Stream] Reconnecting in {delay:.0f}s...")
                    time.sleep(delay)


_hub: Optional[DnseStreamHub] = None


def get_stream_hub() -> DnseStreamHub:
    global _hub
    if _hub is None:
        _hub = DnseStreamHub()
    return _hub
