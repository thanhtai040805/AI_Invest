"""Sector Strength v2 — 25%-capped PIT market-cap theme indices & Relative Strength.

Pure quantitative domain logic (zero DB/IO):
- Uses the shared HOSE liquid universe (20d avg traded value >= 3B VND, >= 60 sessions)
  evaluated strictly point-in-time per date (zero look-ahead bias).
- Applies iterative water-filling constituent cap (`max_weight = 0.25`) over PIT market cap
  when theme cap coverage >= 95%, falling back to equal weight with `degraded = True`.
- Also computes an `equal` weighting series for side-by-side comparison.
- Supports multiplicative Relative Strength `(1 + R_theme) / (1 + R_VNI) - 1` (default)
  and additive spread `R_theme - R_VNI`.
"""

from __future__ import annotations

import math

import numpy as np
import pandas as pd

from app.domain.services.quant.liquid_universe import (
    LIQUIDITY_WINDOW_SESSIONS,
    MIN_AVG_TRADED_VALUE_20D_VND,
    MIN_TRADING_SESSIONS,
    VND_PER_KVND,
)

MAX_CONSTITUENT_WEIGHT: float = 0.25
MIN_CAP_COVERAGE: float = 0.95
MAX_DAILY_RETURN_ABS: float = 0.15


def apply_capped_weights(
    caps: dict[str, float],
    max_weight: float = MAX_CONSTITUENT_WEIGHT,
) -> dict[str, float]:
    """Compute positive normalized weights capped at `max(max_weight, 1 / n)` via water-filling."""
    positive = {
        sym: float(val)
        for sym, val in caps.items()
        if val is not None and math.isfinite(float(val)) and float(val) > 0
    }
    n = len(positive)
    if n == 0:
        return {}
    if n == 1:
        only = next(iter(positive))
        return {only: 1.0}

    eff_cap = max(float(max_weight), 1.0 / n)
    fixed: dict[str, float] = {}
    remaining = dict(positive)

    for _ in range(n + 2):
        rem_budget = 1.0 - sum(fixed.values())
        rem_total = sum(remaining.values())
        if not remaining or rem_total <= 0 or rem_budget <= 0:
            break
        over = {
            sym: (cap / rem_total) * rem_budget
            for sym, cap in remaining.items()
            if (cap / rem_total) * rem_budget > eff_cap + 1e-12
        }
        if not over:
            for sym, cap in remaining.items():
                fixed[sym] = (cap / rem_total) * rem_budget
            remaining.clear()
            break
        for sym in over:
            fixed[sym] = eff_cap
            remaining.pop(sym, None)

    total_w = sum(fixed.values())
    if total_w > 0 and abs(total_w - 1.0) > 1e-12:
        fixed = {sym: w / total_w for sym, w in fixed.items()}
    return fixed


def compute_relative_strength(
    theme_returns_pct: list[float],
    vni_returns_pct: list[float],
    formula: str = "ratio",
) -> list[float]:
    """Compute cumulative Relative Strength series (origin = 0.0 at index 0).

    `formula="ratio"` (default): `((1 + R_theme) / (1 + R_vni) - 1) * 100`
    `formula="spread"`: `(R_theme - R_vni) * 100`
    """
    n = min(len(theme_returns_pct), len(vni_returns_pct))
    if n == 0:
        return []

    theme_factor = 1.0
    vni_factor = 1.0
    rs_series: list[float] = []
    for i in range(n):
        if i > 0:
            r_t = float(theme_returns_pct[i] or 0.0) / 100.0
            r_v = float(vni_returns_pct[i] or 0.0) / 100.0
            theme_factor *= 1.0 + r_t
            vni_factor *= 1.0 + r_v
        if formula == "spread":
            rs = (theme_factor - vni_factor) * 100.0
        else:
            rs = ((theme_factor / vni_factor) - 1.0) * 100.0 if vni_factor > 0 else 0.0
        rs_series.append(round(rs, 4))
    return rs_series


def compute_theme_daily_indices(
    bars_df: pd.DataFrame,
    themes_map: dict[str, tuple[str, str]],
    vni_df: pd.DataFrame | None = None,
    min_cap_coverage: float = MIN_CAP_COVERAGE,
    max_weight: float = MAX_CONSTITUENT_WEIGHT,
    min_avg_traded_value_vnd: float = MIN_AVG_TRADED_VALUE_20D_VND,
    min_sessions: int = MIN_TRADING_SESSIONS,
) -> pd.DataFrame:
    """Compute daily theme indices (`cap_25` and `equal`) over the PIT liquid universe.

    Expects `bars_df` columns: `ticker`, `date`, `close_adj`, `close_unadj`, `volume_total`, `market_cap`.
    `themes_map`: `{symbol: (theme_code, theme_label_vi)}`.
    """
    out_cols = [
        "date",
        "theme_code",
        "theme_label_vi",
        "weighting",
        "ret_1d",
        "level",
        "vni_ret_1d",
        "n_members",
        "liquid_members",
        "cap_coverage",
        "degraded",
    ]
    if bars_df is None or bars_df.empty or not themes_map:
        return pd.DataFrame(columns=out_cols)

    df = bars_df[["ticker", "date", "close_adj", "close_unadj", "volume_total", "market_cap"]].copy()
    df["ticker"] = df["ticker"].astype(str).str.strip().str.upper()
    df = df[df["ticker"].isin(themes_map)]
    if df.empty:
        return pd.DataFrame(columns=out_cols)

    df["date"] = pd.to_datetime(df["date"]).dt.date
    for col in ("close_adj", "close_unadj", "volume_total", "market_cap"):
        df[col] = pd.to_numeric(df[col], errors="coerce")
    df = df[df["close_adj"] > 0].sort_values(["ticker", "date"]).reset_index(drop=True)

    # Point-in-time liquidity eligibility & clean daily adjusted return per ticker
    df["traded_val_vnd"] = df["close_unadj"].fillna(0.0).clip(lower=0.0) * VND_PER_KVND * df["volume_total"].fillna(0.0).clip(lower=0.0)
    grp = df.groupby("ticker", sort=False)
    df["session_num"] = grp.cumcount() + 1
    df["avg_val_20d"] = grp["traded_val_vnd"].transform(
        lambda s: s.rolling(LIQUIDITY_WINDOW_SESSIONS, min_periods=1).mean()
    )
    df["prev_close_adj"] = grp["close_adj"].shift(1)
    df["ret"] = (df["close_adj"] - df["prev_close_adj"]) / df["prev_close_adj"]
    # Lag market_cap by 1 trading session so weights on day t use start-of-day (t-1 close) cap (zero look-ahead)
    df["prev_mcap"] = grp["market_cap"].shift(1).fillna(df["market_cap"])

    df["is_valid_ret"] = df["ret"].notna() & (df["ret"].abs() <= MAX_DAILY_RETURN_ABS)
    df["is_liquid"] = (
        df["is_valid_ret"]
        & (df["session_num"] >= min_sessions)
        & (df["avg_val_20d"] >= min_avg_traded_value_vnd)
    )

    df["theme_code"] = df["ticker"].map(lambda t: themes_map[t][0])
    df["theme_label_vi"] = df["ticker"].map(lambda t: themes_map[t][1])

    # VN-Index daily returns map
    vni_ret_map: dict[object, float] = {}
    if vni_df is not None and not vni_df.empty:
        vni = vni_df[["date", "close_adj"]].copy()
        vni["date"] = pd.to_datetime(vni["date"]).dt.date
        vni["close_adj"] = pd.to_numeric(vni["close_adj"], errors="coerce")
        vni = vni[vni["close_adj"] > 0].drop_duplicates(subset=["date"]).sort_values("date")
        vni["ret_pct"] = vni["close_adj"].pct_change() * 100.0
        for row in vni.itertuples(index=False):
            if row.ret_pct is not None and math.isfinite(float(row.ret_pct)):
                vni_ret_map[row.date] = round(float(row.ret_pct), 4)

    valid_df = df[df["is_valid_ret"]]
    if valid_df.empty:
        return pd.DataFrame(columns=out_cols)

    records: list[dict[str, object]] = []
    for (dt, theme_code), sub in valid_df.groupby(["date", "theme_code"], sort=True):
        label_vi = str(sub["theme_label_vi"].iloc[0])
        n_members = len(sub)
        liq = sub[sub["is_liquid"]]
        if liq.empty:
            continue

        liquid_members = len(liq)
        eq_ret_pct = float(liq["ret"].mean()) * 100.0

        caps = {
            str(r.ticker): float(r.prev_mcap)
            for r in liq.itertuples(index=False)
            if r.prev_mcap is not None and not np.isnan(r.prev_mcap) and float(r.prev_mcap) > 0
        }
        cap_coverage = len(caps) / liquid_members if liquid_members > 0 else 0.0
        degraded = cap_coverage < min_cap_coverage or len(caps) == 0

        if not degraded:
            weights = apply_capped_weights(caps, max_weight=max_weight)
            ret_by_ticker = dict(zip(liq["ticker"], liq["ret"]))
            cap_ret_pct = sum(weights[t] * float(ret_by_ticker[t]) for t in weights) * 100.0
        else:
            cap_ret_pct = eq_ret_pct

        vni_r = vni_ret_map.get(dt)
        records.append(
            {
                "date": dt,
                "theme_code": theme_code,
                "theme_label_vi": label_vi,
                "weighting": "cap_25",
                "ret_1d": round(cap_ret_pct, 4),
                "vni_ret_1d": vni_r,
                "n_members": n_members,
                "liquid_members": liquid_members,
                "cap_coverage": round(cap_coverage, 4),
                "degraded": degraded,
            }
        )
        records.append(
            {
                "date": dt,
                "theme_code": theme_code,
                "theme_label_vi": label_vi,
                "weighting": "equal",
                "ret_1d": round(eq_ret_pct, 4),
                "vni_ret_1d": vni_r,
                "n_members": n_members,
                "liquid_members": liquid_members,
                "cap_coverage": round(cap_coverage, 4),
                "degraded": False,
            }
        )

    if not records:
        return pd.DataFrame(columns=out_cols)

    out = pd.DataFrame(records).sort_values(["theme_code", "weighting", "date"]).reset_index(drop=True)
    # Compound cumulative level starting at 100.0 for each (theme_code, weighting)
    out["level"] = (
        out.groupby(["theme_code", "weighting"], sort=False)["ret_1d"]
        .transform(lambda s: 100.0 * (1.0 + s / 100.0).cumprod())
        .round(4)
    )
    return out[out_cols].sort_values(["date", "theme_code", "weighting"]).reset_index(drop=True)
