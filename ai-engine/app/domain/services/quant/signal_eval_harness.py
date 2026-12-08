"""Offline Signal Evaluation Harness for VN HOSE equities (P3).

Implements realistic Vietnam equity execution constraints and anti-data-snooping statistics:
- Entry at T+1 open (`open_adj[t+1]`)
- T+2.5 settlement enforced (minimum evaluation horizon >= 3 trading sessions; default 5/10/20d)
- Round-trip transaction cost: 0.15% buy fee + 0.15% sell fee + 0.10% sell tax = 0.40%
- Ceiling-locked entry exclusion (`open[t+1] >= close[t] * 1.069`)
- Floor-locked exit deferral (`close[exit] <= close[exit-1] * 0.931`, deferred up to 5 sessions)
- Excess return vs VN-Index over matching trading window
- Date-clustered t-statistics (prevents cross-sectional correlation from inflating t-stats)
- Bonferroni multiple-testing p-value adjustment + walk-forward quarterly splits
"""

from __future__ import annotations

import math
from datetime import date
from typing import Any

import numpy as np
import pandas as pd

BUY_FEE_RATE: float = 0.0015
SELL_FEE_RATE: float = 0.0015
SELL_TAX_RATE: float = 0.0010
ROUND_TRIP_COST: float = BUY_FEE_RATE + SELL_FEE_RATE + SELL_TAX_RATE  # 0.40%
HOSE_CEILING_LOCK_RATIO: float = 1.069
HOSE_FLOOR_LOCK_RATIO: float = 0.931
MIN_SETTLEMENT_HORIZON: int = 3
DEFAULT_HORIZONS: tuple[int, ...] = (5, 10, 20)


def _two_sided_normal_p(t_stat: float) -> float:
    if not math.isfinite(t_stat):
        return 1.0
    return float(math.erfc(abs(t_stat) / math.sqrt(2.0)))


def prepare_forward_returns_panel(
    bars_df: pd.DataFrame,
    vni_df: pd.DataFrame,
    horizons: tuple[int, ...] = DEFAULT_HORIZONS,
) -> pd.DataFrame:
    """Attach realistic T+1 open entry and horizon forward net/excess returns per `(ticker, date)`."""
    if bars_df is None or bars_df.empty:
        return pd.DataFrame()

    df = bars_df.copy()
    df["date"] = pd.to_datetime(df["date"]).dt.date
    df = df.sort_values(["ticker", "date"]).reset_index(drop=True)

    # Precompute VN-Index forward returns aligned by trading-day index
    vni_fwd: dict[int, dict[date, float]] = {}
    if vni_df is not None and not vni_df.empty:
        vni = vni_df[["date", "close_adj"]].copy()
        vni["date"] = pd.to_datetime(vni["date"]).dt.date
        vni["close_adj"] = pd.to_numeric(vni["close_adj"], errors="coerce")
        vni = vni[vni["close_adj"] > 0].drop_duplicates(subset=["date"]).sort_values("date").reset_index(drop=True)
        v_close = vni["close_adj"].to_numpy(dtype=float)
        v_dates = vni["date"].tolist()
        for h in horizons:
            fmap: dict[date, float] = {}
            for i in range(len(v_dates)):
                j = i + h
                if j < len(v_dates) and v_close[i] > 0:
                    fmap[v_dates[i]] = (v_close[j] / v_close[i]) - 1.0
            vni_fwd[h] = fmap

    out_chunks: list[pd.DataFrame] = []
    for _, g in df.groupby("ticker", sort=False):
        g = g.reset_index(drop=True)
        n = len(g)
        c = pd.to_numeric(g["close_adj"], errors="coerce").to_numpy(dtype=float)
        o = pd.to_numeric(g["open_adj"], errors="coerce").to_numpy(dtype=float)
        # Fallback when open_adj missing/0
        o = np.where((o > 0) & np.isfinite(o), o, c)

        entry_open = np.full(n, np.nan)
        entry_locked = np.zeros(n, dtype=bool)
        if n > 1:
            entry_open[:-1] = o[1:]
            prev_c = c[:-1]
            valid_prev = (prev_c > 0) & np.isfinite(prev_c) & np.isfinite(entry_open[:-1])
            entry_locked[:-1] = np.where(valid_prev, entry_open[:-1] >= prev_c * HOSE_CEILING_LOCK_RATIO, False)

        # Floor-locked day indicator (cannot sell at close when locked at floor)
        floor_locked = np.zeros(n, dtype=bool)
        if n > 1:
            floor_locked[1:] = (c[:-1] > 0) & (c[1:] <= c[:-1] * HOSE_FLOOR_LOCK_RATIO)

        g["entry_open_t1"] = entry_open
        g["entry_ceiling_locked"] = entry_locked

        dates_arr = g["date"].tolist()
        for h in horizons:
            eff_h = max(MIN_SETTLEMENT_HORIZON, int(h))
            gross = np.full(n, np.nan)
            net = np.full(n, np.nan)
            excess = np.full(n, np.nan)
            exit_deferred = np.zeros(n, dtype=bool)
            vni_map = vni_fwd.get(h, {})

            for i in range(n):
                e_open = entry_open[i]
                if not (math.isfinite(e_open) and e_open > 0):
                    continue
                exit_idx = i + 1 + eff_h
                if exit_idx >= n:
                    continue
                # If exit day is floor-locked, defer exit up to 5 sessions until unlocked
                deferred = False
                steps = 0
                while exit_idx < n - 1 and floor_locked[exit_idx] and steps < 5:
                    exit_idx += 1
                    steps += 1
                    deferred = True
                exit_close = c[exit_idx]
                if not (math.isfinite(exit_close) and exit_close > 0):
                    continue
                g_ret = (exit_close / e_open) - 1.0
                n_ret = g_ret - ROUND_TRIP_COST
                v_ret = vni_map.get(dates_arr[i], 0.0)
                gross[i] = g_ret
                net[i] = n_ret
                excess[i] = n_ret - v_ret
                exit_deferred[i] = deferred

            g[f"gross_ret_{h}d"] = gross
            g[f"net_ret_{h}d"] = net
            g[f"excess_ret_{h}d"] = excess
            g[f"exit_floor_deferred_{h}d"] = exit_deferred
        out_chunks.append(g)

    return pd.concat(out_chunks, ignore_index=True)


def evaluate_binary_signal(
    panel_df: pd.DataFrame,
    signal_col: str,
    horizon: int = 10,
    n_trials: int = 1,
    eligible_col: str | None = None,
) -> dict[str, Any]:
    """Evaluate a binary signal column using date-clustered t-stats and Bonferroni adjustment."""
    ret_col = f"excess_ret_{horizon}d"
    net_col = f"net_ret_{horizon}d"
    gross_col = f"gross_ret_{horizon}d"
    defer_col = f"exit_floor_deferred_{horizon}d"

    work = panel_df if eligible_col is None else panel_df[panel_df[eligible_col].astype(bool)]
    total_obs = len(work)
    raw_hits = work[work[signal_col].astype(bool)]
    locked_skipped = int(raw_hits["entry_ceiling_locked"].sum()) if "entry_ceiling_locked" in raw_hits else 0

    tradable = raw_hits[~raw_hits["entry_ceiling_locked"]] if "entry_ceiling_locked" in raw_hits else raw_hits
    tradable = tradable[tradable[ret_col].notna()]

    n_events = len(tradable)
    selectivity_pct = (len(raw_hits) / total_obs * 100.0) if total_obs > 0 else 0.0
    if n_events == 0:
        return {
            "signal": signal_col,
            "horizon": horizon,
            "n_events": 0,
            "n_dates": 0,
            "selectivity_pct": round(selectivity_pct, 2),
            "ceiling_locked_skipped": locked_skipped,
            "floor_deferred_exits": 0,
            "mean_gross_return_pct": None,
            "mean_net_return_pct": None,
            "mean_excess_return_pct": None,
            "win_rate_pct": None,
            "t_stat": 0.0,
            "p_value": 1.0,
            "bonferroni_p_value": 1.0,
            "passed_gate": False,
        }

    # Date-clustered daily portfolio excess returns (controls for cross-sectional correlation)
    daily_excess = tradable.groupby("date")[ret_col].mean()
    n_dates = len(daily_excess)
    mean_excess = float(tradable[ret_col].mean())
    mean_net = float(tradable[net_col].mean())
    mean_gross = float(tradable[gross_col].mean())
    win_rate = float((tradable[ret_col] > 0).mean()) * 100.0
    floor_deferred = int(tradable[defer_col].sum()) if defer_col in tradable else 0

    if n_dates >= 2:
        daily_mean = float(daily_excess.mean())
        daily_std = float(daily_excess.std(ddof=1))
        t_stat = (daily_mean / (daily_std / math.sqrt(n_dates))) if daily_std > 1e-12 else 0.0
    else:
        t_stat = 0.0

    p_val = _two_sided_normal_p(t_stat)
    bonf_p = min(1.0, p_val * max(1, int(n_trials)))
    passed_gate = bool(mean_excess > 0 and t_stat > 2.0 and bonf_p < 0.05 and n_events >= 20)

    return {
        "signal": signal_col,
        "horizon": horizon,
        "n_events": n_events,
        "n_dates": n_dates,
        "selectivity_pct": round(selectivity_pct, 2),
        "ceiling_locked_skipped": locked_skipped,
        "floor_deferred_exits": floor_deferred,
        "mean_gross_return_pct": round(mean_gross * 100.0, 3),
        "mean_net_return_pct": round(mean_net * 100.0, 3),
        "mean_excess_return_pct": round(mean_excess * 100.0, 3),
        "win_rate_pct": round(win_rate, 2),
        "t_stat": round(t_stat, 3),
        "p_value": round(p_val, 5),
        "bonferroni_p_value": round(bonf_p, 5),
        "passed_gate": passed_gate,
    }


def evaluate_score_ic(
    panel_df: pd.DataFrame,
    score_col: str,
    horizon: int = 10,
    eligible_col: str | None = None,
) -> dict[str, Any]:
    """Compute cross-sectional daily Spearman Rank IC and ICIR for a continuous score."""
    ret_col = f"excess_ret_{horizon}d"
    work = panel_df if eligible_col is None else panel_df[panel_df[eligible_col].astype(bool)]
    work = work[work[score_col].notna() & work[ret_col].notna()]

    ics: list[float] = []
    for _, grp in work.groupby("date"):
        if len(grp) < 10:
            continue
        s_rank = grp[score_col].rank()
        r_rank = grp[ret_col].rank()
        if s_rank.std() == 0 or r_rank.std() == 0:
            continue
        corr = float(s_rank.corr(r_rank))
        if math.isfinite(corr):
            ics.append(corr)

    if len(ics) < 2:
        return {"score": score_col, "horizon": horizon, "n_dates": len(ics), "mean_ic": 0.0, "ic_t_stat": 0.0}

    arr = np.array(ics, dtype=float)
    mean_ic = float(arr.mean())
    std_ic = float(arr.std(ddof=1))
    t_stat = (mean_ic / (std_ic / math.sqrt(len(arr)))) if std_ic > 1e-12 else 0.0
    return {
        "score": score_col,
        "horizon": horizon,
        "n_dates": len(ics),
        "mean_ic": round(mean_ic, 4),
        "ic_t_stat": round(t_stat, 3),
    }


def walk_forward_quarterly_report(
    panel_df: pd.DataFrame,
    signal_cols: list[str],
    horizons: tuple[int, ...] = DEFAULT_HORIZONS,
    train_end: date = date(2025, 12, 31),
    eligible_col: str | None = None,
) -> dict[str, Any]:
    """Run train vs holdout + quarterly walk-forward evaluation for all signals."""
    n_trials = max(1, len(signal_cols) * len(horizons))
    train_df = panel_df[panel_df["date"] <= train_end]
    holdout_df = panel_df[panel_df["date"] > train_end]

    train_rows = [
        evaluate_binary_signal(train_df, col, horizon=h, n_trials=n_trials, eligible_col=eligible_col)
        for col in signal_cols
        for h in horizons
    ]
    holdout_rows = [
        evaluate_binary_signal(holdout_df, col, horizon=h, n_trials=n_trials, eligible_col=eligible_col)
        for col in signal_cols
        for h in horizons
    ]

    # Quarterly breakdown on 10d horizon
    quarterly: dict[str, list[dict[str, Any]]] = {}
    q_labels = pd.to_datetime(panel_df["date"]).dt.to_period("Q").astype(str)
    for q_label, q_grp in panel_df.groupby(q_labels):
        quarterly[str(q_label)] = [
            evaluate_binary_signal(q_grp, col, horizon=10, n_trials=len(signal_cols), eligible_col=eligible_col)
            for col in signal_cols
        ]

    return {
        "train_end": train_end.isoformat(),
        "n_trials": n_trials,
        "train": train_rows,
        "holdout": holdout_rows,
        "quarterly_10d": quarterly,
    }
