"""Macro Indicators Service — fetch, persist, and retrieve from PostgreSQL.

Replaces on-demand computation in data_enricher.py.get_macro_indicators().
ETL writes daily snapshot; app reads from DB with 24h TTL fallback.
"""

from __future__ import annotations

import logging
import os
import re
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

import httpx
import pandas as pd
import yfinance as yf

logger = logging.getLogger(__name__)

TZ_VN = timezone(timedelta(hours=7))
TZ_UTC = timezone.utc

# ── In-memory read cache (24h TTL, cleared on explicit write) ──────────
_read_cache: Dict[str, Any] = {}
_read_cache_ts: Optional[datetime] = None
_CACHE_TTL = timedelta(hours=24)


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


# ── Public API ──────────────────────────────────────────────────────────

def get_latest_macro(
    indicator_names: Optional[List[str]] = None,
    max_age_days: int = 7,
    refetch_if_stale: bool = True,
) -> Dict[str, Any]:
    """Fetch most recent macro_indicators from DB, with fallback fetch.

    Returns flat dict: {indicator_name: value, ...}
    Falls back to on-demand fetch if:
      - No DB rows exist for requested indicators
      - Newest row is older than *max_age_days*
    """
    global _read_cache, _read_cache_ts

    now = datetime.now(TZ_UTC)

    # Return cached result if still fresh
    if _read_cache and _read_cache_ts and (now - _read_cache_ts) < _CACHE_TTL:
        if indicator_names:
            return {k: v for k, v in _read_cache.items() if k in indicator_names}
        return dict(_read_cache)

    # Read from DB
    try:
        db_rows = _fetch_latest_from_db(indicator_names, max_age_days)
    except Exception:
        logger.warning("macro_service: DB read failed, fallback to on-demand fetch")
        db_rows = {}

    stale = False
    if db_rows:
        newest_ts = max(
            (v for k, v in db_rows.items() if k.endswith("_fetched_at")),
            default=None,
        )
        if newest_ts and (now - newest_ts).days > max_age_days:
            stale = True

    if not db_rows or (stale and refetch_if_stale):
        logger.info("macro_service: fetching fresh macro data from sources...")
        fresh = _fetch_all_macro()
        _persist_macro(fresh)
        _read_cache = fresh
        _read_cache_ts = now
        if indicator_names:
            return {k: v for k, v in fresh.items() if k in indicator_names}
        return dict(fresh)

    _read_cache = db_rows
    _read_cache_ts = now
    if indicator_names:
        return {k: v for k, v in db_rows.items() if k in indicator_names}
    return dict(db_rows)


def get_macro_snapshot(
    target_date: date,
    indicator_names: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Fetch macro indicators as available on a specific date."""
    import psycopg2.extras

    with _get_cursor() as cur:
        if indicator_names:
            placeholders = ",".join("%s" for _ in indicator_names)
            cur.execute(
                f"""SELECT DISTINCT ON (indicator_name)
                        indicator_name, value, unit, source, indicator_date
                    FROM macro_indicators
                    WHERE indicator_name IN ({placeholders}) AND indicator_date <= %s
                    ORDER BY indicator_name, indicator_date DESC""",
                (*indicator_names, target_date),
            )
        else:
            cur.execute(
                """SELECT DISTINCT ON (indicator_name)
                        indicator_name, value, unit, source, indicator_date
                    FROM macro_indicators
                    WHERE indicator_date <= %s
                    ORDER BY indicator_name, indicator_date DESC""",
                (target_date,)
            )
        rows = cur.fetchall()

    result: Dict[str, Any] = {}
    for r in rows:
        name = r[0]
        result[name] = float(r[1])
        result[f"{name}_unit"] = r[2] or ""
        result[f"{name}_source"] = r[3] or ""
        result[f"{name}_date"] = r[4]
    return result


def refresh_macro_with_health(target_date: Optional[date] = None) -> Dict[str, Any]:
    """Force-refresh macro data from sources, persist to DB, and return explicit `source_health`."""
    global _read_cache, _read_cache_ts
    fresh, source_health = _fetch_all_macro_with_health()
    persisted = _persist_macro(fresh, target_date=target_date)
    _read_cache = fresh
    _read_cache_ts = datetime.now(TZ_UTC)
    return {
        "indicators": dict(fresh),
        "persisted_count": persisted,
        "source_health": source_health,
    }


def refresh_macro(target_date: Optional[date] = None) -> Dict[str, Any]:
    """Force-refresh macro data from sources and persist to DB."""
    return refresh_macro_with_health(target_date=target_date)["indicators"]


def get_macro_history(
    indicator_name: str,
    days: int = 365,
) -> List[Dict[str, Any]]:
    """Get historical values for a single indicator."""
    cutoff = (datetime.now(TZ_UTC) - timedelta(days=days)).date()
    try:
        with _get_cursor() as cur:
            cur.execute(
                """SELECT indicator_date, value, unit, source
                   FROM macro_indicators
                   WHERE indicator_name = %s AND indicator_date >= %s
                   ORDER BY indicator_date""",
                (indicator_name, cutoff),
            )
            return [
                {
                    "date": str(r[0]),
                    "value": float(r[1]),
                    "unit": r[2],
                    "source": r[3],
                }
                for r in cur.fetchall()
            ]
    except Exception as e:
        logger.warning("macro_service: history read failed for %s: %s", indicator_name, e)
        return []


# ── Internal: DB read ────────────────────────────────────────────────────

def _fetch_latest_from_db(
    indicator_names: Optional[List[str]] = None,
    max_age_days: int = 7,
) -> Dict[str, Any]:
    """Get latest value per indicator from macro_indicators table."""
    import psycopg2.extras

    with _get_cursor() as cur:
        if indicator_names:
            placeholders = ",".join("%s" for _ in indicator_names)
            cur.execute(
                f"""SELECT DISTINCT ON (indicator_name)
                        indicator_name, value, unit, source, created_at
                    FROM macro_indicators
                    WHERE indicator_name IN ({placeholders})
                    ORDER BY indicator_name, indicator_date DESC""",
                indicator_names,
            )
        else:
            cur.execute(
                """SELECT DISTINCT ON (indicator_name)
                        indicator_name, value, unit, source, created_at
                    FROM macro_indicators
                    ORDER BY indicator_name, indicator_date DESC"""
            )
        rows = cur.fetchall()

    result: Dict[str, Any] = {}
    for r in rows:
        name = r[0]
        result[name] = float(r[1])
        result[f"{name}_unit"] = r[2] or ""
        result[f"{name}_source"] = r[3] or ""
        result[f"{name}_fetched_at"] = r[4] if isinstance(r[4], datetime) else datetime.now(TZ_UTC)
    return result


# ── Internal: Fetch from public APIs ─────────────────────────────────────

def _fetch_all_macro_with_health() -> Tuple[Dict[str, Any], Dict[str, Dict[str, Any]]]:
    """Fetch all macro indicators from public APIs with explicit per-source health reporting (no silent pass)."""
    res: Dict[str, Any] = {}
    health: Dict[str, Dict[str, Any]] = {}

    # ── 1. yfinance global ──────────────────────────────────────────
    _fetch_yfinance(res, health)

    # ── 1b. TradingView VNINTR ──────────────────────────────────────
    _fetch_tradingview(res, health)

    # ── 2. VietFin VNINDEX returns ──────────────────────────────────
    _fetch_vnindex_returns(res, health)

    # ── 3. CPI from vi.money ────────────────────────────────────────
    _fetch_cpi(res, health)

    # ── 4. SBV policy rates ─────────────────────────────────────────
    _fetch_sbv_rates(res, health)

    # ── 4b. Interbank rates ─────────────────────────────────────────
    _fetch_interbank_rates(res, health)
    if "vninbr_interbank_rate" not in res and "interbank_on" in res:
        res["vninbr_interbank_rate"] = float(res["interbank_on"])

    # ── 4c. OMO & Bills ─────────────────────────────────────────────
    _fetch_omo_bills(res, health)

    # ── 5. CafeF deposit rates (replaces hardcode) ───────────────────
    _fetch_cafef_deposit_rates(res, health)

    # ── 6. Vimo MCP lending rates (optional) ─────────────────────────
    _fetch_vimo_lending(res, health)

    return res, health


def _fetch_all_macro() -> Dict[str, Any]:
    """Fetch all macro indicators from public APIs."""
    res, _ = _fetch_all_macro_with_health()
    return res


def _fetch_yfinance(res: Dict[str, Any], health: Optional[Dict[str, Dict[str, Any]]] = None):
    tickers = {
        "oil_price_brent": "BZ=F",
        "usd_index": "DX-Y.NYB",
        "usd_10y_yield": "^TNX",
        "vix": "^VIX",
        "usd_vnd_exchange": "VND=X",
    }
    ok_count = 0
    errors: List[str] = []
    for k, ticker in tickers.items():
        try:
            obj = yf.Ticker(ticker)
            hist = obj.history(period="5d")
            if not hist.empty:
                res[k] = float(hist["Close"].iloc[-1])
                ok_count += 1
        except Exception as exc:
            logger.warning("macro_service.yfinance failed for %s (%s): %s", k, ticker, exc)
            errors.append(f"{ticker}: {exc}")
    if health is not None:
        health["yfinance"] = {
            "status": "OK" if not errors else ("DEGRADED" if ok_count else "ERROR"),
            "fetched": ok_count,
            **({"errors": errors} if errors else {}),
        }


def _fetch_tradingview(res: Dict[str, Any], health: Optional[Dict[str, Dict[str, Any]]] = None):
    """Fetch Vietnam Interest Rate (VNINTR) & Interbank Rate (VNINBR) via TradingView Scanner REST API (with optional tvDatafeed fallback)."""
    tv_errors: List[str] = []
    try:
        resp = httpx.post(
            "https://scanner.tradingview.com/global/scan",
            json={
                "symbols": {"tickers": ["ECONOMICS:VNINBR", "ECONOMICS:VNINTR"]},
                "columns": ["close"],
            },
            headers={"User-Agent": "Mozilla/5.0"},
            timeout=10,
        )
        if resp.status_code == 200:
            for item in resp.json().get("data", []):
                symbol = item.get("s")
                vals = item.get("d") or []
                if vals and vals[0] is not None:
                    if symbol == "ECONOMICS:VNINBR":
                        res["vninbr_interbank_rate"] = float(vals[0])
                    elif symbol == "ECONOMICS:VNINTR":
                        res["vnintr_interest_rate"] = float(vals[0])
        else:
            msg = f"HTTP {resp.status_code}"
            logger.warning("macro_service.tradingview returned %s", msg)
            tv_errors.append(msg)
    except Exception as e:
        logger.warning("macro_service.tradingview failed: %s", e)
        tv_errors.append(str(e))

    if "vninbr_interbank_rate" not in res or "vnintr_interest_rate" not in res:
        try:
            from tvDatafeed import TvDatafeed, Interval
            tv = TvDatafeed()
            if "vnintr_interest_rate" not in res:
                df_intr = tv.get_hist(symbol='VNINTR', exchange='ECONOMICS', interval=Interval.in_daily, n_bars=5)
                if df_intr is not None and not df_intr.empty:
                    res["vnintr_interest_rate"] = float(df_intr['close'].iloc[-1])
            if "vninbr_interbank_rate" not in res:
                df_inbr = tv.get_hist(symbol='VNINBR', exchange='ECONOMICS', interval=Interval.in_daily, n_bars=5)
                if df_inbr is not None and not df_inbr.empty:
                    res["vninbr_interbank_rate"] = float(df_inbr['close'].iloc[-1])
        except Exception as e:
            logger.debug("macro_service.tvDatafeed fallback unavailable: %s", e)

    try:
        gold = yf.Ticker("GC=F")
        gold_hist = gold.history(period="5d")
        if not gold_hist.empty and "usd_vnd_exchange" in res:
            usd_vnd = float(res["usd_vnd_exchange"])
            gold_usd = float(gold_hist["Close"].iloc[-1])
            res["gold_price_vnd"] = gold_usd * usd_vnd * 1.21528
    except Exception as exc:
        logger.warning("macro_service.yfinance_gold failed: %s", exc)
        tv_errors.append(f"GC=F: {exc}")

    if health is not None:
        got_tv = int("vninbr_interbank_rate" in res) + int("vnintr_interest_rate" in res)
        health["tradingview"] = {
            "status": "OK" if got_tv == 2 and not tv_errors else ("DEGRADED" if got_tv else "ERROR"),
            "fetched": got_tv,
            **({"errors": tv_errors} if tv_errors else {}),
        }


def _fetch_vnindex_returns(res: Dict[str, Any], health: Optional[Dict[str, Dict[str, Any]]] = None):
    try:
        from vietfin import vf

        end = datetime.now()
        start = end - timedelta(days=400)
        r = vf.index.price.historical(
            symbol="vnindex",
            start_date=start.strftime("%Y-%m-%d"),
            end_date=end.strftime("%Y-%m-%d"),
            interval="1d",
            provider="dnse",
        )
        vni_hist = r.to_df()
        if vni_hist is not None and not vni_hist.empty:
            closes = vni_hist["close"].values
            if len(closes) >= 2:
                res["vnindex_return_1d"] = round((closes[-1] / closes[-2] - 1) * 100, 2)
            if len(closes) >= 22:
                res["vnindex_return_1m"] = round((closes[-1] / closes[-22] - 1) * 100, 2)
            if len(closes) >= 66:
                res["vnindex_return_3m"] = round((closes[-1] / closes[-66] - 1) * 100, 2)
            if len(closes) >= 252:
                res["vnindex_return_1y"] = round((closes[-1] / closes[-252] - 1) * 100, 2)
            res["vnindex_last_close"] = float(closes[-1])
            if health is not None:
                health["vietfin_vnindex"] = {"status": "OK", "fetched": 1}
        elif health is not None:
            health["vietfin_vnindex"] = {"status": "ERROR", "error": "EMPTY_VNINDEX_HISTORY"}
    except Exception as exc:
        logger.warning("macro_service.vietfin_vnindex failed: %s", exc)
        if health is not None:
            health["vietfin_vnindex"] = {"status": "ERROR", "error": str(exc)}


def _fetch_cpi(res: Dict[str, Any], health: Optional[Dict[str, Dict[str, Any]]] = None):
    try:
        resp = httpx.get(
            "https://vi.money/api/v1/data/cpi",
            headers={"User-Agent": "Mozilla/5.0"},
            timeout=10,
        )
        if resp.status_code == 200:
            data = resp.json().get("data", [])
            if data:
                latest = data[-1]
                if latest.get("yoyChangePct") is not None:
                    res["cpi"] = float(latest["yoyChangePct"])
                if latest.get("headlineIndex") is not None:
                    res["cpi_headline_index"] = float(latest["headlineIndex"])
                if latest.get("momChangePct") is not None:
                    res["cpi_mom_pct"] = float(latest["momChangePct"])
                res["cpi_year"] = int(latest.get("year", 0))
                res["cpi_month"] = int(latest.get("month", 0))
                if health is not None:
                    health["vi_money_cpi"] = {"status": "OK", "fetched": int("cpi" in res)}
                return
        logger.warning("macro_service.vi_money_cpi failed: HTTP %s", resp.status_code)
        if health is not None:
            health["vi_money_cpi"] = {"status": "ERROR", "error": f"HTTP {resp.status_code}"}
    except Exception as exc:
        logger.warning("macro_service.vi_money_cpi failed: %s", exc)
        if health is not None:
            health["vi_money_cpi"] = {"status": "ERROR", "error": str(exc)}


def _fetch_sbv_rates(res: Dict[str, Any], health: Optional[Dict[str, Dict[str, Any]]] = None):
    try:
        resp = httpx.get(
            "https://sbv.gov.vn/vi/l%C3%A3i-su%E1%BA%A5t1",
            headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language": "vi-VN,vi;q=0.9,en;q=0.8",
            },
            follow_redirects=True,
            timeout=15,
        )
        if resp.status_code == 200:
            html = resp.text
            refi = re.search(
                r"Lãi\s*suất\s*tái\s*cấp\s*vốn\s*</td>\s*<td[^>]*>\s*([\d,]+)\s*%",
                html, re.IGNORECASE | re.DOTALL,
            )
            if refi:
                res["refinancing_rate"] = float(refi.group(1).replace(",", "."))
            disc = re.search(
                r"Lãi\s*suất\s*tái\s*chiết\s*khấu\s*</td>\s*<td[^>]*>\s*([\d,]+)\s*%",
                html, re.IGNORECASE | re.DOTALL,
            )
            if disc:
                res["discount_rate"] = float(disc.group(1).replace(",", "."))
            got = int("refinancing_rate" in res) + int("discount_rate" in res)
            if health is not None:
                health["sbv_policy_rates"] = {"status": "OK" if got else "DEGRADED", "fetched": got}
        else:
            logger.warning("macro_service.sbv_policy_rates failed: HTTP %s", resp.status_code)
            if health is not None:
                health["sbv_policy_rates"] = {"status": "ERROR", "error": f"HTTP {resp.status_code}"}
    except Exception as exc:
        logger.warning("macro_service.sbv_policy_rates failed: %s", exc)
        if health is not None:
            health["sbv_policy_rates"] = {"status": "ERROR", "error": str(exc)}


def _fetch_interbank_rates(res: Dict[str, Any], health: Optional[Dict[str, Dict[str, Any]]] = None):
    """Fetch interbank interest rates from SBV."""
    try:
        resp = httpx.get(
            "https://sbv.gov.vn/webcenter/portal/vi/menu/trangchu/tk/ls",
            headers={
                "User-Agent": "Mozilla/5.0",
            },
            timeout=15,
        )
        if resp.status_code == 200:
            html = resp.text
            on_rate = re.search(r"Qua\s*đêm\s*</td>\s*<td[^>]*>\s*([\d,]+)\s*%", html, re.IGNORECASE | re.DOTALL)
            if on_rate:
                res["interbank_on"] = float(on_rate.group(1).replace(",", "."))
            w1_rate = re.search(r"1\s*tuần\s*</td>\s*<td[^>]*>\s*([\d,]+)\s*%", html, re.IGNORECASE | re.DOTALL)
            if w1_rate:
                res["interbank_1w"] = float(w1_rate.group(1).replace(",", "."))
            got = int("interbank_on" in res) + int("interbank_1w" in res)
            if health is not None:
                health["sbv_interbank"] = {"status": "OK" if got else "DEGRADED", "fetched": got}
        else:
            logger.warning("macro_service.sbv_interbank failed: HTTP %s", resp.status_code)
            if health is not None:
                health["sbv_interbank"] = {"status": "ERROR", "error": f"HTTP {resp.status_code}"}
    except Exception as exc:
        logger.warning("macro_service.sbv_interbank failed: %s", exc)
        if health is not None:
            health["sbv_interbank"] = {"status": "ERROR", "error": str(exc)}


def _fetch_omo_bills(res: Dict[str, Any], health: Optional[Dict[str, Dict[str, Any]]] = None):
    """Fetch OMO (Open Market Operations) and SBV Bill data."""
    try:
        resp = httpx.get(
            "https://sbv.gov.vn/webcenter/portal/vi/menu/trangchu/tk/ttomobill",
            headers={"User-Agent": "Mozilla/5.0"},
            timeout=15,
        )
        if resp.status_code == 200:
            html = resp.text
            bill_vol = re.search(r"Tín\s*phiếu\s*NHNN.*?([\d\.,]+)\s*tỷ\s*đồng", html, re.IGNORECASE | re.DOTALL)
            if bill_vol:
                res["sbv_bill_volume"] = float(bill_vol.group(1).replace(".", "").replace(",", "."))
            omo_vol = re.search(r"Mua\s*kỳ\s*hạn.*?([\d\.,]+)\s*tỷ\s*đồng", html, re.IGNORECASE | re.DOTALL)
            if omo_vol:
                res["sbv_omo_volume"] = float(omo_vol.group(1).replace(".", "").replace(",", "."))
            got = int("sbv_bill_volume" in res) + int("sbv_omo_volume" in res)
            if health is not None:
                health["sbv_omo_bills"] = {"status": "OK" if got else "DEGRADED", "fetched": got}
        else:
            logger.warning("macro_service.sbv_omo_bills failed: HTTP %s", resp.status_code)
            if health is not None:
                health["sbv_omo_bills"] = {"status": "ERROR", "error": f"HTTP {resp.status_code}"}
    except Exception as exc:
        logger.warning("macro_service.sbv_omo_bills failed: %s", exc)
        if health is not None:
            health["sbv_omo_bills"] = {"status": "ERROR", "error": str(exc)}


def _fetch_cafef_deposit_rates(res: Dict[str, Any], health: Optional[Dict[str, Dict[str, Any]]] = None):
    """Scrape CafeF bank interest rate table for deposit rates (explicit warning on failure; no silent pass)."""
    try:
        resp = httpx.get(
            "https://cafef.vn/du-lieu/lai-suat-ngan-hang.chn",
            headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            },
            follow_redirects=True,
            timeout=15,
        )
        if resp.status_code != 200:
            logger.warning("macro_service.cafef_deposit failed: HTTP %s", resp.status_code)
            if health is not None:
                health["cafef_deposit"] = {"status": "ERROR", "error": f"HTTP {resp.status_code}"}
            return

        patterns = {
            "deposit_1m":  r"kỳ\s*hạn\s*1\s*tháng[^0-9]*([\d,]+)\s*%",
            "deposit_3m":  r"kỳ\s*hạn\s*3\s*tháng[^0-9]*([\d,]+)\s*%",
            "deposit_6m":  r"kỳ\s*hạn\s*6\s*tháng[^0-9]*([\d,]+)\s*%",
            "deposit_12m": r"kỳ\s*hạn\s*12\s*tháng[^0-9]*([\d,]+)\s*%",
        }
        got = 0
        for key, pat in patterns.items():
            m = re.search(pat, resp.text, re.IGNORECASE | re.DOTALL)
            if m:
                res[key] = float(m.group(1).replace(",", "."))
                got += 1
        if health is not None:
            health["cafef_deposit"] = {"status": "OK" if got else "DEGRADED", "fetched": got}
    except Exception as exc:
        logger.warning("macro_service.cafef_deposit failed: %s", exc)
        if health is not None:
            health["cafef_deposit"] = {"status": "ERROR", "error": str(exc)}


def _fetch_vimo_lending(res: Dict[str, Any], health: Optional[Dict[str, Dict[str, Any]]] = None):
    vimo_key = os.environ.get("VIMO_API_KEY", "").strip()
    if not vimo_key:
        if health is not None:
            health["vimo_lending"] = {"status": "SKIPPED", "error": "MISSING_VIMO_API_KEY"}
        return
    try:
        resp = httpx.get(
            "https://vimo.cuthongthai.vn/api/finance/macro-data",
            headers={"x-api-key": vimo_key, "User-Agent": "Mozilla/5.0"},
            timeout=10,
        )
        if resp.status_code == 200:
            data = resp.json()
            got = 0
            if "lending_rate_12m_big4" in data:
                res["lending_rate_12m_big4"] = float(data["lending_rate_12m_big4"])
                got += 1
            if "lending_rate_12m_commercial" in data:
                res["lending_rate_12m_commercial"] = float(data["lending_rate_12m_commercial"])
                got += 1
            if health is not None:
                health["vimo_lending"] = {"status": "OK" if got else "DEGRADED", "fetched": got}
        else:
            logger.warning("macro_service.vimo_lending failed: HTTP %s", resp.status_code)
            if health is not None:
                health["vimo_lending"] = {"status": "ERROR", "error": f"HTTP {resp.status_code}"}
    except Exception as exc:
        logger.warning("macro_service.vimo_lending failed: %s", exc)
        if health is not None:
            health["vimo_lending"] = {"status": "ERROR", "error": str(exc)}


_UNITS: Dict[str, str] = {
    "oil_price_brent": "USD/bbl",
    "usd_index": "index",
    "usd_10y_yield": "%",
    "vix": "index",
    "usd_vnd_exchange": "VND/USD",
    "refinancing_rate": "%",
    "discount_rate": "%",
    "lending_rate_12m_big4": "%",
    "lending_rate_12m_commercial": "%",
    "cpi": "% yoy",
    "cpi_headline_index": "index",
    "cpi_mom_pct": "% mom",
    "gold_price_vnd": "VND/tael",
    "vnindex_return_1d": "%",
    "vnindex_return_1m": "%",
    "vnindex_return_3m": "%",
    "vnindex_return_1y": "%",
    "vnindex_last_close": "index",
    "ppi": "%",
    "gdp_growth": "%",
    "inflation_rate": "%",
    "unemployment_rate": "%",
    "vnintr_interest_rate": "%",
    "vninbr_interbank_rate": "%",
    "interbank_on": "%",
    "interbank_1w": "%",
    "sbv_bill_volume": "VND bn",
    "sbv_omo_volume": "VND bn",
    "deposit_1m": "%",
    "deposit_3m": "%",
    "deposit_6m": "%",
    "deposit_12m": "%",
}

_SOURCES: Dict[str, str] = {
    "oil_price_brent": "yfinance",
    "usd_index": "yfinance",
    "usd_10y_yield": "yfinance",
    "vix": "yfinance",
    "usd_vnd_exchange": "yfinance",
    "gold_price_vnd": "yfinance",
    "vnintr_interest_rate": "TradingView Scanner",
    "vninbr_interbank_rate": "TradingView Scanner",
    "cpi": "vi.money (GSO)",
    "cpi_headline_index": "vi.money (GSO)",
    "cpi_mom_pct": "vi.money (GSO)",
    "cpi_year": "vi.money (GSO)",
    "cpi_month": "vi.money (GSO)",
    "refinancing_rate": "SBV web",
    "discount_rate": "SBV web",
    "interbank_on": "SBV web",
    "interbank_1w": "SBV web",
    "sbv_bill_volume": "SBV web",
    "sbv_omo_volume": "SBV web",
    "deposit_1m": "CafeF web",
    "deposit_3m": "CafeF web",
    "deposit_6m": "CafeF web",
    "deposit_12m": "CafeF web",
    "lending_rate_12m_big4": "Vimo MCP",
    "lending_rate_12m_commercial": "Vimo MCP",
    "vnindex_return_1d": "VietFin (DNSE)",
    "vnindex_return_1m": "VietFin (DNSE)",
    "vnindex_return_3m": "VietFin (DNSE)",
    "vnindex_return_1y": "VietFin (DNSE)",
    "vnindex_last_close": "VietFin (DNSE)",
}

_READ_ONLY_KEYS = {"cpi_year", "cpi_month"}

# ── Internal: Persist to DB ──────────────────────────────────────────────

def _persist_macro(data: Dict[str, Any], target_date: Optional[date] = None) -> int:
    """Upsert verified scalar indicators into macro_indicators table (NEVER writes `source='fallback'`)."""
    today = target_date or datetime.now(TZ_VN).date()
    rows: List[Tuple[date, str, float, str, str]] = []
    for k, v in data.items():
        if k.endswith("_fetched_at") or k.endswith("_unit") or k.endswith("_source"):
            continue
        if k in _READ_ONLY_KEYS:
            continue
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            continue
        source = _SOURCES.get(k)
        if not source or source == "fallback":
            logger.warning("macro_service: skipping indicator %r without verified source mapping", k)
            continue
        unit = _UNITS.get(k, "")
        rows.append((today, k, float(v), unit, source))

    if not rows:
        return 0

    try:
        with _get_cursor() as cur:
            cur.executemany(
                """INSERT INTO macro_indicators (indicator_date, indicator_name, value, unit, source)
                   VALUES (%s, %s, %s, %s, %s)
                   ON CONFLICT (indicator_date, indicator_name)
                   DO UPDATE SET value = EXCLUDED.value,
                                 unit = EXCLUDED.unit,
                                 source = EXCLUDED.source,
                                 created_at = NOW()""",
                rows,
            )
        logger.info("macro_service: persisted %d indicators for %s", len(rows), today)
        return len(rows)
    except Exception as e:
        logger.warning("macro_service: persist failed: %s", e)
        return 0


# ── Clear cache (call after manual refresh) ──────────────────────────────

def clear_cache():
    global _read_cache, _read_cache_ts
    _read_cache = {}
    _read_cache_ts = None

# ── Deep Backfill (10 Years) ──────────────────────────────────────────────

def backfill_historical_macro_10y():
    """
    Fetch 10 years of historical data from yfinance and tvDatafeed
    and insert into macro_indicators table.
    """
    logger.info("Starting 10-year Macro Deep Backfill...")
    rows: List[Tuple[date, str, float, str, str]] = []
    
    # 1. Fetch yfinance history (10y)
    tickers = {
        "oil_price_brent": "BZ=F",
        "usd_index": "DX-Y.NYB",
        "usd_10y_yield": "^TNX",
        "vix": "^VIX",
        "usd_vnd_exchange": "VND=X",
    }
    for k, ticker in tickers.items():
        try:
            logger.info(f"Fetching 10y history for yfinance {ticker}...")
            obj = yf.Ticker(ticker)
            hist = obj.history(period="10y")
            if not hist.empty:
                for idx, row in hist.iterrows():
                    d = idx.date()
                    val = float(row["Close"])
                    if pd.notna(val):
                        unit = _UNITS.get(k, "")
                        source = _SOURCES.get(k, "yfinance")
                        rows.append((d, k, val, unit, source))
        except Exception as e:
            logger.error(f"Failed to fetch history for {ticker}: {e}")

    # 2. Fetch tvDatafeed history (3000 bars ~ 10+ years)
    try:
        from tvDatafeed import TvDatafeed, Interval
        logger.info("Fetching 10y history for TradingView VNINTR & VNINBR...")
        tv = TvDatafeed()
        
        # Policy Rate
        df_intr = tv.get_hist(symbol='VNINTR', exchange='ECONOMICS', interval=Interval.in_daily, n_bars=3000)
        if df_intr is not None and not df_intr.empty:
            k = "vnintr_interest_rate"
            for idx, row in df_intr.iterrows():
                d = idx.date()
                val = float(row['close'])
                if pd.notna(val):
                    unit = _UNITS.get(k, "")
                    source = _SOURCES.get(k, "tvDatafeed")
                    rows.append((d, k, val, unit, source))
                    
        # Interbank Rate
        df_inbr = tv.get_hist(symbol='VNINBR', exchange='ECONOMICS', interval=Interval.in_daily, n_bars=3000)
        if df_inbr is not None and not df_inbr.empty:
            k = "vninbr_interbank_rate"
            for idx, row in df_inbr.iterrows():
                d = idx.date()
                val = float(row['close'])
                if pd.notna(val):
                    unit = _UNITS.get(k, "")
                    source = _SOURCES.get(k, "tvDatafeed")
                    rows.append((d, k, val, unit, source))
                    
    except Exception as e:
        logger.error(f"Failed to fetch history for TradingView: {e}")

    if not rows:
        logger.warning("No macro data fetched for backfill.")
        return

    # Insert into DB
    try:
        with _get_cursor() as cur:
            cur.executemany(
                """INSERT INTO macro_indicators (indicator_date, indicator_name, value, unit, source)
                   VALUES (%s, %s, %s, %s, %s)
                   ON CONFLICT (indicator_date, indicator_name)
                   DO UPDATE SET value = EXCLUDED.value,
                                 unit = EXCLUDED.unit,
                                 source = EXCLUDED.source,
                                 created_at = NOW()""",
                rows,
            )
        logger.info("Successfully persisted %d historical macro indicators.", len(rows))
    except Exception as e:
        logger.error("Failed to persist historical macro indicators: %s", e)
