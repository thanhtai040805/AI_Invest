"""VSA v2 — Context-aware, low-selectivity VSA events + explicit OOS validation gate.

Design principles (P3):
- Every VSA pattern requires structural context rather than firing on random candles:
  1. `ru_nen_v2` (Spring / Shakeout): >=20-session tight base (range <= 16%), intraday break
     below base support, closing back inside the base in the upper 50% of the day's range,
     with controlled shakeout volume (0.5x..2.2x MA20).
  2. `test_cung_v2` (Supply Test / No-Supply): volume dry-up (<= 0.65x MA20, lower than prior
     session), narrow spread (<= 3%), upper-half close, strictly within 10 sessions after a
     `ru_nen_v2` shakeout or during a shallow uptrend pullback above MA50.
  3. `dong_tien_v2` (Pocket Pivot — Morales & Kacher): up-day above MA50 (not >8% extended above
     MA20), upper-half close, volume exceeding the largest down-day volume in the prior 10 sessions
     and >= 1.2x MA20.
- Display Gate: ONLY signals in `VALIDATED_OOS_SIGNALS` (passed holdout excess return > 0,
  clustered t > 2, Bonferroni p < 0.05) get `signal_tier = "validated"` and can trigger `mo_mua`.
  Signals failing the OOS gate remain `signal_tier = "descriptive"` (honest candle pattern labels).
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from app.domain.services.quant.liquid_universe import (
    LIQUIDITY_WINDOW_SESSIONS,
    MIN_AVG_TRADED_VALUE_20D_VND,
    MIN_TRADING_SESSIONS,
    VND_PER_KVND,
)

# Pre-registered structural parameters (chosen from Wyckoff / Morales-Kacher domain rules BEFORE holdout)
BASE_LOOKBACK_SESSIONS: int = 20
BASE_MAX_RANGE_PCT: float = 0.16
SHAKEOUT_MIN_VOL_RATIO: float = 0.50
SHAKEOUT_MAX_VOL_RATIO: float = 2.20
SUPPLY_TEST_MAX_VOL_RATIO: float = 0.65
SUPPLY_TEST_MAX_SPREAD_PCT: float = 0.03
SUPPLY_TEST_CONTEXT_WINDOW: int = 10
POCKET_PIVOT_LOOKBACK: int = 10
POCKET_PIVOT_MIN_VOL_RATIO: float = 1.20
POCKET_PIVOT_MAX_EXT_MA20: float = 1.08

# Populated strictly from out-of-sample holdout harness pass (updated ONLY after one-shot holdout check)
VALIDATED_OOS_SIGNALS: frozenset[str] = frozenset()


def resolve_signal_tier(
    signal_name: str,
    validated_signals: frozenset[str] = VALIDATED_OOS_SIGNALS,
) -> str:
    """Return `'validated'` only if the signal cleared the out-of-sample gate; else `'descriptive'`."""
    return "validated" if signal_name in validated_signals else "descriptive"


def compute_vsa_baseline_signals(bars_df: pd.DataFrame) -> pd.DataFrame:
    """Reproduce legacy PROD VSA flags (`ru_nen`, `test_cung`, `dong_tien`, `mo_mua`) for baseline benchmarking."""
    if bars_df is None or bars_df.empty:
        return pd.DataFrame()

    chunks: list[pd.DataFrame] = []
    for _, g in bars_df.sort_values(["ticker", "date"]).groupby("ticker", sort=False):
        g = g.reset_index(drop=True)
        o = pd.to_numeric(g["open_adj"], errors="coerce").astype(float)
        h = pd.to_numeric(g["high_adj"], errors="coerce").astype(float)
        l = pd.to_numeric(g["low_adj"], errors="coerce").astype(float)
        c = pd.to_numeric(g["close_adj"], errors="coerce").astype(float)
        v = pd.to_numeric(g["volume_total"], errors="coerce").fillna(0.0).astype(float)

        rng = (h - l).replace(0, np.nan)
        lower_wick_pct = (np.minimum(o, c) - l) / rng
        close_pos = (c - l) / rng
        prev_c = c.shift(1)
        prev_v = v.shift(1)
        vol_ma10 = v.rolling(10, min_periods=5).mean()
        vol_ma20 = v.rolling(20, min_periods=10).mean()
        ma20 = c.rolling(20, min_periods=20).mean()

        ru_day = (lower_wick_pct >= 0.45) & (close_pos >= 0.50) & (v >= vol_ma20 * 0.8)
        tc_day = (v < vol_ma20 * 0.75) & (v < prev_v) & (close_pos >= 0.55)
        dt_day = (c > prev_c) & (v >= vol_ma10 * 1.35) & (close_pos >= 0.55)

        g["base_ru_nen"] = ru_day.rolling(10, min_periods=1).max().fillna(0).astype(bool)
        g["base_test_cung"] = tc_day.rolling(10, min_periods=1).max().fillna(0).astype(bool)
        g["base_dong_tien"] = dt_day.rolling(10, min_periods=1).max().fillna(0).astype(bool)
        g["base_mo_mua"] = g["base_dong_tien"] & (c >= ma20) & (v >= vol_ma20 * 1.2)
        chunks.append(g)

    return pd.concat(chunks, ignore_index=True)


def compute_vsa_v2_signals(
    bars_df: pd.DataFrame,
    validated_signals: frozenset[str] = VALIDATED_OOS_SIGNALS,
) -> pd.DataFrame:
    """Compute context-aware VSA v2 signals, liquid-universe eligibility, and gated `mo_mua_v2`."""
    if bars_df is None or bars_df.empty:
        return pd.DataFrame()

    chunks: list[pd.DataFrame] = []
    for _, g in bars_df.sort_values(["ticker", "date"]).groupby("ticker", sort=False):
        g = g.reset_index(drop=True)
        h = pd.to_numeric(g["high_adj"], errors="coerce").astype(float)
        l = pd.to_numeric(g["low_adj"], errors="coerce").astype(float)
        c = pd.to_numeric(g["close_adj"], errors="coerce").astype(float)
        c_unadj = pd.to_numeric(g.get("close_unadj", c), errors="coerce").fillna(c).astype(float)
        v = pd.to_numeric(g["volume_total"], errors="coerce").fillna(0.0).astype(float)

        prev_c = c.shift(1)
        prev_v = v.shift(1)
        rng = (h - l).replace(0, np.nan)
        close_pos = ((c - l) / rng).fillna(0.5)
        spread_pct = ((h - l) / c.replace(0, np.nan)).fillna(1.0)

        ma20 = c.rolling(20, min_periods=20).mean()
        ma50 = c.rolling(50, min_periods=50).mean()
        vol_ma20 = v.rolling(20, min_periods=10).mean()
        vol_ratio_ma20 = (v / vol_ma20.replace(0, np.nan)).fillna(0.0)

        # Shared liquid universe check (PIT)
        traded_val_vnd = c_unadj.clip(lower=0.0) * VND_PER_KVND * v.clip(lower=0.0)
        avg_val_20d = traded_val_vnd.rolling(LIQUIDITY_WINDOW_SESSIONS, min_periods=1).mean()
        session_num = pd.Series(np.arange(1, len(g) + 1), index=g.index)
        is_liquid = (session_num >= MIN_TRADING_SESSIONS) & (avg_val_20d >= MIN_AVG_TRADED_VALUE_20D_VND)

        # 1. `ru_nen_v2` (Spring / Shakeout of a tight >=20-session base)
        base_high = h.shift(1).rolling(BASE_LOOKBACK_SESSIONS, min_periods=BASE_LOOKBACK_SESSIONS).max()
        base_low = l.shift(1).rolling(BASE_LOOKBACK_SESSIONS, min_periods=BASE_LOOKBACK_SESSIONS).min()
        base_range = (base_high - base_low) / base_low.replace(0, np.nan)
        ru_nen_v2 = (
            (base_range <= BASE_MAX_RANGE_PCT)
            & (l < base_low)
            & (c >= base_low)
            & (close_pos >= 0.50)
            & (vol_ratio_ma20 >= SHAKEOUT_MIN_VOL_RATIO)
            & (vol_ratio_ma20 <= SHAKEOUT_MAX_VOL_RATIO)
        ).fillna(False)

        # 2. `test_cung_v2` (Supply Test strictly after shakeout or uptrend pullback)
        recent_shakeout = ru_nen_v2.shift(1).rolling(SUPPLY_TEST_CONTEXT_WINDOW, min_periods=1).max().fillna(0).astype(bool)
        uptrend_pullback = (c > ma50) & (ma20 > ma50) & (c < c.shift(3)) & (c >= ma20 * 0.97)
        has_supply_context = recent_shakeout | uptrend_pullback.fillna(False)
        test_cung_v2 = (
            has_supply_context
            & (vol_ratio_ma20 > 0)
            & (vol_ratio_ma20 <= SUPPLY_TEST_MAX_VOL_RATIO)
            & (v < prev_v)
            & (spread_pct <= SUPPLY_TEST_MAX_SPREAD_PCT)
            & (close_pos >= 0.50)
        ).fillna(False)

        # 3. `dong_tien_v2` (Pocket Pivot above MA50)
        down_vol = v.where(c < prev_c, 0.0)
        max_down_vol_10d = down_vol.shift(1).rolling(POCKET_PIVOT_LOOKBACK, min_periods=5).max()
        dong_tien_v2 = (
            (c > ma50)
            & (ma20 >= ma50 * 0.98)
            & (c <= ma20 * POCKET_PIVOT_MAX_EXT_MA20)
            & (c > prev_c)
            & (close_pos >= 0.55)
            & (max_down_vol_10d > 0)
            & (v > max_down_vol_10d)
            & (vol_ratio_ma20 >= POCKET_PIVOT_MIN_VOL_RATIO)
        ).fillna(False)

        # OHLC buy-force estimate over 20 sessions (kept explicitly as descriptive estimate until P4 order-flow matures)
        buy_vol_est = v * close_pos
        sell_vol_est = v * (1.0 - close_pos)
        buyforce_ohlc = (
            buy_vol_est.rolling(20, min_periods=5).sum()
            / sell_vol_est.rolling(20, min_periods=5).sum().replace(0, np.nan)
            * 100.0
        ).clip(upper=500.0)

        # Only OOS-validated signals may activate `mo_mua_v2`
        validated_active = pd.Series(False, index=g.index)
        if "ru_nen_v2" in validated_signals:
            validated_active = validated_active | ru_nen_v2
        if "test_cung_v2" in validated_signals:
            validated_active = validated_active | test_cung_v2
        if "dong_tien_v2" in validated_signals:
            validated_active = validated_active | dong_tien_v2
        mo_mua_v2 = validated_active & is_liquid

        # Descriptive pattern strength score (0..100) — clearly labeled descriptive unless validated
        vsa_score = (
            ru_nen_v2.astype(float) * 30.0
            + test_cung_v2.astype(float) * 30.0
            + dong_tien_v2.astype(float) * 40.0
        )

        any_validated = bool(validated_signals & {"ru_nen_v2", "test_cung_v2", "dong_tien_v2"})
        g["is_liquid"] = is_liquid
        g["ma20"] = ma20
        g["ma50"] = ma50
        g["vol_ratio_ma20"] = vol_ratio_ma20.round(3)
        g["buyforce_ohlc"] = buyforce_ohlc.round(2)
        g["ru_nen_v2"] = ru_nen_v2
        g["test_cung_v2"] = test_cung_v2
        g["dong_tien_v2"] = dong_tien_v2
        g["mo_mua_v2"] = mo_mua_v2
        g["vsa_score"] = vsa_score
        g["signal_tier"] = "validated" if any_validated else "descriptive"
        chunks.append(g)

    return pd.concat(chunks, ignore_index=True)
