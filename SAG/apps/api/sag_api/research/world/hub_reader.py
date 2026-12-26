"""World-Data Hub PIT Reader & Formatter (`world_context` tool + 0-token desk present-context block).

Reads strictly PIT-gated (`<= as_of_date`) rows from Core PG tables owned by `ai-engine`:
`commodity_prices`, `macro_indicators`, `macro_forecasts`, `trade_flows`, `policy_events`.
Computes 1M/3M/1Y changes & approximate industry spreads deterministically in Python (`0` LLM tokens)
and registers `[CALC-n]` traces so every number passes Stage 7 with zero false positives.
"""

from __future__ import annotations

import logging
from collections.abc import Mapping, Sequence
from datetime import date, timedelta
from typing import Any

from sag_api.research.tools.context import ResearchToolContext
from sag_api.research.world.sector_series_map import (
    SectorSeriesSpec,
    SpreadFormulaSpec,
    resolve_sector_series,
)

logger = logging.getLogger(__name__)


def _compute_series_changes(points: Sequence[tuple[date, float]], as_of_date: date) -> dict[str, Any]:
    """Compute latest value + 1M / 3M / 1Y percentage changes strictly from PIT-ordered `(date, value)` pairs."""
    ordered = sorted(
        ((d, float(v)) for d, v in points if d <= as_of_date),
        key=lambda kv: kv[0],
    )
    if not ordered:
        return {}
    latest_d, latest_v = ordered[-1]

    def _closest_on_or_before(target: date) -> float | None:
        cand = [v for d, v in ordered if d <= target]
        return cand[-1] if cand else None

    out: dict[str, Any] = {
        "latest": latest_v,
        "date": latest_d.isoformat(),
    }
    for label, days in (("1m", 30), ("3m", 90), ("1y", 365)):
        base = _closest_on_or_before(latest_d - timedelta(days=days))
        if base is not None and abs(base) > 1e-12:
            out[f"chg_{label}_pct"] = round(((latest_v - base) / abs(base)) * 100.0, 2)
    return out


def _evaluate_industry_spread(
    spread: SpreadFormulaSpec,
    latest_commodities: Mapping[str, Mapping[str, Any]],
) -> float | None:
    """Evaluate known approximate industry spread formula safely without eval()."""
    vals: dict[str, float] = {}
    for sym in spread.required_symbols:
        rec = latest_commodities.get(sym)
        if not isinstance(rec, Mapping) or rec.get("latest") is None:
            return None
        vals[sym] = float(rec["latest"])

    if spread.spread_id == "steel_bof_hrc_spread":
        return vals["HC0"] - 1.6 * vals["I0"] - 0.5 * vals["JM0"]
    if spread.spread_id == "steel_rebar_spread":
        return vals["RB0"] - 1.6 * vals["I0"] - 0.5 * vals["JM0"]
    if spread.spread_id == "glass_soda_ash_spread":
        return vals["FG0"] - 0.2 * vals["SA0"]
    if spread.spread_id == "hog_to_corn_ratio":
        denom = vals["CBOT:ZC1!"]
        return (vals["LH0"] / denom) if abs(denom) > 1e-12 else None
    return None


def _resolve_sector_for_tickers(
    ctx: ResearchToolContext,
    tickers: Sequence[str],
    explicit_sector: str | None = None,
) -> SectorSeriesSpec:
    if explicit_sector and str(explicit_sector).strip():
        return resolve_sector_series(explicit_sector)
    tks = {str(t).strip().upper() for t in tickers if str(t).strip()}
    if tks and ctx.catalog_profiles:
        for prof in ctx.catalog_profiles:
            sym = str(prof.get("ticker") or "").strip().upper()
            if sym in tks and prof.get("sector"):
                return resolve_sector_series(str(prof["sector"]))
    return resolve_sector_series(None)


async def build_world_context_brief(
    ctx: ResearchToolContext,
    tickers: Sequence[str] = (),
    *,
    sector: str | None = None,
    compact_desk: bool = False,
    max_desk_chars: int = 600,
) -> tuple[str, dict[str, Any]]:
    """Query P4 Core PG World-Data Hub strictly `<= as_of_date` and register `[CALC-n]` traces.

    - `compact_desk=True`: returns a concise `<= 600`-char present-context block for the 0-token desk
      (top 3-5 series + 1M/3M/1Y change + industry spread + up to 3 recent policy events).
    - `compact_desk=False`: returns the full `world_context` tool view (commodities, macro, spreads,
      IMF WEO consensus forecasts, Vietnam HS2 trade flows, and policy events).
    """
    spec = _resolve_sector_for_tickers(ctx, tickers, explicit_sector=sector)
    clean_tks = [str(t).strip().upper() for t in tickers if str(t).strip()][:3]
    owner_tk = clean_tks[0] if len(clean_tks) == 1 else "*"

    hub: dict[str, Any] = {}
    if ctx.core_reader is not None and hasattr(ctx.core_reader, "fetch_pit_world_hub_snapshot"):
        try:
            hub = await ctx.core_reader.fetch_pit_world_hub_snapshot(
                ctx.as_of_date,
                commodity_symbols=spec.commodities,
                macro_indicators=spec.macro_indicators,
                hs_codes=spec.hs_codes,
                forecast_countries=spec.forecast_countries,
                max_policy_events=3 if compact_desk else 8,
            )
        except Exception as exc:  # noqa: BLE001
            logger.warning("world_context Core PG read degraded (%s): %s", type(exc).__name__, exc)
            hub = {}

    commodities = hub.get("commodities") if isinstance(hub.get("commodities"), Mapping) else {}
    macros = hub.get("macro_indicators") if isinstance(hub.get("macro_indicators"), Mapping) else {}
    forecasts = list(hub.get("macro_forecasts") or ())
    trade_flows = list(hub.get("trade_flows") or ())
    policy_events = list(hub.get("policy_events") or ())

    if not any((commodities, macros, forecasts, trade_flows, policy_events)):
        return "", {"sector": spec.sector, "series_count": 0, "policy_count": 0}

    calc_inputs: dict[str, Any] = {}
    series_snippets: list[str] = []

    def _fmt_delta(rec: Mapping[str, Any]) -> str:
        parts = []
        for lbl, key in (("1T", "chg_1m_pct"), ("3T", "chg_3m_pct"), ("1N", "chg_1y_pct")):
            v = rec.get(key)
            if isinstance(v, (int, float)):
                parts.append(f"{lbl}:{v:+.1f}%")
                calc_inputs[f"{rec.get('_key', 's')}_{key}"] = {"value": float(v), "unit": "%"}
        return f" ({', '.join(parts)})" if parts else ""

    # 1) Commodities
    comm_limit = 3 if compact_desk else len(spec.commodities)
    for sym in spec.commodities[:comm_limit]:
        rec = commodities.get(sym)
        if not isinstance(rec, Mapping) or rec.get("latest") is None:
            continue
        val = float(rec["latest"])
        unit = str(rec.get("unit") or "").strip()
        obs_d = str(rec.get("date") or "")
        safe_k = sym.lower().replace(":", "_").replace("!", "")
        calc_inputs[safe_k] = {"value": val, "unit": unit or "raw"}
        rec_with_k = {**rec, "_key": safe_k}
        series_snippets.append(f"{sym}={val:,.1f} {unit}{_fmt_delta(rec_with_k)} [{obs_d}]".strip())

    # 2) Macro indicators
    macro_limit = max(1, 5 - len(series_snippets)) if compact_desk else len(spec.macro_indicators)
    for mk in spec.macro_indicators[:macro_limit]:
        rec = macros.get(mk)
        if not isinstance(rec, Mapping) or rec.get("latest") is None:
            continue
        val = float(rec["latest"])
        unit = str(rec.get("unit") or "").strip()
        obs_d = str(rec.get("date") or "")
        calc_inputs[mk] = {"value": val, "unit": "%" if "%" in unit else (unit or "raw")}
        rec_with_k = {**rec, "_key": mk}
        if "%" in unit:
            series_snippets.append(f"{mk}={val:.2f}%{_fmt_delta(rec_with_k)} [{obs_d}]")
        else:
            series_snippets.append(f"{mk}={val:,.1f} {unit}{_fmt_delta(rec_with_k)} [{obs_d}]".strip())

    # 3) Approximate Industry Spreads
    spread_snippets: list[str] = []
    for sp in spec.spread_formulas:
        sp_val = _evaluate_industry_spread(sp, commodities)
        if sp_val is None:
            continue
        calc_inputs[sp.spread_id] = {"value": round(sp_val, 2), "unit": sp.unit}
        spread_snippets.append(f"{sp.label_vi}: {sp_val:,.1f} {sp.unit}")

    # 4) IMF WEO Forecasts (full mode + compact if room)
    forecast_lines: list[str] = []
    for f in forecasts[: (2 if compact_desk else 12)]:
        if not isinstance(f, Mapping) or f.get("value") is None:
            continue
        ctry = str(f.get("country") or "")
        ind = str(f.get("indicator") or "")
        yr = f.get("target_year")
        fv = float(f["value"])
        u = str(f.get("unit") or "%")
        calc_inputs[f"weo_{ctry.lower()}_{ind.lower()}_{yr}"] = {"value": fv, "unit": "%" if "%" in u else "raw"}
        forecast_lines.append(f"{ctry} {ind} {yr}: {fv:.2f}{u} ({f.get('vintage', 'WEO')})")

    # 5) Vietnam HS2 Trade Flows (full mode)
    trade_lines: list[str] = []
    if not compact_desk:
        for tf in trade_flows[:10]:
            if not isinstance(tf, Mapping) or tf.get("value_usd") is None:
                continue
            val_m = float(tf["value_usd"]) / 1e6
            hs = str(tf.get("hs_code") or "")
            partner = str(tf.get("partner") or "")
            flow_lbl = "XK" if str(tf.get("flow") or "").upper() == "X" else "NK"
            per = str(tf.get("period") or "")
            calc_inputs[f"trade_hs{hs}_{partner.lower()}_{flow_lbl.lower()}_{per}"] = {"value": round(val_m, 1), "unit": "USD mn"}
            trade_lines.append(f"HS{hs} {flow_lbl}->{partner} ({per}): {val_m:,.1f} triệu USD")

    # Register ONE `[CALC-n]` trace for Stage-7 provenance
    calc_badge = ""
    if calc_inputs:
        summary_vals = "; ".join(series_snippets[:4])
        saved = await ctx.evidence.register_calculator_trace(
            {
                "formula": f"CORE_DB:world_hub:{spec.sector}",
                "description": f"Bối cảnh hàng hóa, vĩ mô & ngành {spec.display_vi} (PIT {ctx.as_of_date.isoformat()})",
                "inputs": calc_inputs,
                "result": None,
                "formatted": summary_vals[:320],
                "ticker": owner_tk,
                "format_style": "number",
                "source": "CORE_DB_WORLD_HUB",
            }
        )
        calc_badge = f"[{saved['calc_id']}]"

    # Policy events (up to 3 in compact desk, 8 in full tool)
    pol_lines: list[str] = []
    for pe in policy_events[: (3 if compact_desk else 8)]:
        if not isinstance(pe, Mapping):
            continue
        dt_s = str(pe.get("published_at") or "")[:10]
        etype = str(pe.get("event_type") or "POLICY")
        title = str(pe.get("title") or "").strip()[:110]
        pol_lines.append(f"[{dt_s}|{etype}] {title}")

    if compact_desk:
        parts: list[str] = [f"Ngành {spec.display_vi} {calc_badge}: " + "; ".join(series_snippets[:5])]
        if spread_snippets:
            parts.append("Spread: " + spread_snippets[0])
        if pol_lines:
            parts.append("Chính sách: " + " | ".join(pol_lines[:3]))
        compact = "\n".join(parts)
        if len(compact) > max_desk_chars:
            compact = compact[: max_desk_chars - 3].rstrip() + "..."
        return compact, {
            "sector": spec.sector,
            "series_count": len(series_snippets),
            "spread_count": len(spread_snippets),
            "policy_count": len(pol_lines),
            "calc_id": calc_badge,
        }

    lines: list[str] = [
        f"### Bối cảnh Thế giới & Ngành {spec.display_vi} (PIT {ctx.as_of_date.isoformat()}) {calc_badge}"
    ]
    if series_snippets:
        lines.append("**Hàng hóa & Vĩ mô then chốt:**")
        lines.extend(f"- {s} {calc_badge}" for s in series_snippets)
    if spread_snippets:
        lines.append("**Spread ngành (xấp xỉ chuẩn ngành):**")
        lines.extend(f"- {s} {calc_badge}" for s in spread_snippets)
    if forecast_lines:
        lines.append("**Dự báo IMF WEO (DBnomics):**")
        lines.extend(f"- {f} {calc_badge}" for f in forecast_lines)
    if trade_lines:
        lines.append("**Thương mại VN theo mã HS2 (UN Comtrade):**")
        lines.extend(f"- {t} {calc_badge}" for t in trade_lines)
    if pol_lines:
        lines.append("**Sự kiện chính sách / thuế quan gần nhất (Federal Register):**")
        lines.extend(f"- {p}" for p in pol_lines)

    return "\n".join(lines).strip(), {
        "sector": spec.sector,
        "series_count": len(series_snippets),
        "spread_count": len(spread_snippets),
        "forecast_count": len(forecast_lines),
        "trade_count": len(trade_lines),
        "policy_count": len(pol_lines),
        "calc_id": calc_badge,
    }
