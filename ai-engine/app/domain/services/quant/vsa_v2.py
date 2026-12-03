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

# Tab Trading R2 Quiet Leader (20d swing) — passed one-shot locked 2026 Holdout OOS gate:
# - Continuous 20d Rank IC = +0.1603 (NW_t = +5.17, Bonferroni p = 0.00000)
# - Discrete S5_top5_R2_regime (20d): harness +2.091% (t = +4.33, bonf_p = 0.0002),
#   exact-VNI NW +2.34% (NW_t = +3.01, bonf_p = 0.0319), positive 4/4 quarters in 2026.
VALIDATED_TRADING_OOS_SIGNALS: frozenset[str] = frozenset({"trading_top5_r2_20d"})
QUIET_LEADER_ANTI_CHASE_RET5_MAX: float = 8.0
QUIET_LEADER_ANTI_CHASE_VOL_RATIO_MAX: float = 1.8
QUIET_LEADER_TOP_K: int = 5
VNI_REGIME_MA_WINDOW: int = 50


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


def compute_quiet_leader_signals(
    bars_df: pd.DataFrame,
    vni_df: pd.DataFrame | None = None,
    validated_trading_signals: frozenset[str] = VALIDATED_TRADING_OOS_SIGNALS,
) -> pd.DataFrame:
    """Compute OOS-validated Tab Trading `R2_quiet_leader` score & `S5_top5_R2_regime` signal.

    Frozen equal-weight 4-pillar formula (pre-registered on 2018-2025, passed locked 2026 OOS):
    - Gate: `is_liquid` (>=60 sessions, avg_val_20d >= 3B VND) & Stage-2 (`close > MA50 & close > MA200`)
            & Anti-chase (`ret_5d < 8% & vol_ratio_10 < 1.8x`).
    - Score (0..100): `0.25 * rank(pos_60d ↑) + 0.25 * rank(buyforce_20d ↑)
                       + 0.25 * rank(atr5_to_atr20 ↓) + 0.25 * rank(atr_20 ↓)`
      where percentile ranks are computed cross-sectionally per date across liquid HOSE stocks.
    - Regime-gated Top-5 signal (`trading_top5_signal`): Top-5 `quiet_leader_score` on each date
      strictly when `vni_above_ma50` is True and `'trading_top5_r2_20d'` is in `validated_trading_signals`.
    """
    if bars_df is None or bars_df.empty:
        return pd.DataFrame()

    df = bars_df.copy()
    df["date"] = pd.to_datetime(df["date"]).dt.date
    df = df.sort_values(["ticker", "date"]).reset_index(drop=True)

    c = pd.to_numeric(df["close_adj"], errors="coerce").astype(float)
    o = pd.to_numeric(df["open_adj"], errors="coerce").astype(float)
    h = pd.to_numeric(df["high_adj"], errors="coerce").astype(float)
    l = pd.to_numeric(df["low_adj"], errors="coerce").astype(float)
    c_unadj = pd.to_numeric(df["close_unadj"] if "close_unadj" in df.columns else c, errors="coerce").fillna(c).astype(float)
    v = pd.to_numeric(df["volume_total"], errors="coerce").fillna(0.0).clip(lower=0.0).astype(float)

    o = o.where(o > 0, c)
    h = h.where(h > 0, c)
    l = l.where(l > 0, c)

    tickers = df["ticker"]
    if "is_liquid" in df.columns:
        is_liquid = df["is_liquid"].fillna(False).astype(bool)
    else:
        traded_val = c_unadj.clip(lower=0.0) * VND_PER_KVND * v
        avg_val_20d = traded_val.groupby(tickers, sort=False).transform(
            lambda s: s.rolling(LIQUIDITY_WINDOW_SESSIONS, min_periods=1).mean()
        )
        session_num = df.groupby("ticker", sort=False).cumcount() + 1
        is_liquid = (session_num >= MIN_TRADING_SESSIONS) & (avg_val_20d >= MIN_AVG_TRADED_VALUE_20D_VND)
        df["is_liquid"] = is_liquid

    ma50 = c.groupby(tickers, sort=False).transform(lambda s: s.rolling(50, min_periods=50).mean())
    ma200 = c.groupby(tickers, sort=False).transform(lambda s: s.rolling(200, min_periods=200).mean())
    stage2 = (c > ma50) & (c > ma200)

    c_lag5 = c.groupby(tickers, sort=False).shift(5)
    ret_5d = (c / c_lag5.where(c_lag5 > 0) - 1.0) * 100.0
    vol_ma10 = v.groupby(tickers, sort=False).transform(lambda s: s.rolling(10, min_periods=5).mean())
    vol_ratio_10 = v / vol_ma10.replace(0.0, np.nan)
    anti_chase = (ret_5d < QUIET_LEADER_ANTI_CHASE_RET5_MAX) & (vol_ratio_10 < QUIET_LEADER_ANTI_CHASE_VOL_RATIO_MAX)

    high_60d = h.groupby(tickers, sort=False).transform(lambda s: s.rolling(60, min_periods=20).max())
    low_60d = l.groupby(tickers, sort=False).transform(lambda s: s.rolling(60, min_periods=20).min())
    pos_60d = (c - low_60d) / (high_60d - low_60d).replace(0.0, np.nan) * 100.0

    # 20-session Bulk Volume Classification + MFI(14) composite buying pressure (0..100)
    bvc_denom = (h - l + (c - o).abs()).replace(0.0, np.nan)
    bvc = (((c - l) + (c - o).clip(lower=0.0)) / bvc_denom).fillna(0.5).clip(0.0, 1.0)
    bvc_vol = bvc * v
    bvc_20d = (
        bvc_vol.groupby(tickers, sort=False).transform(lambda s: s.rolling(20, min_periods=10).sum())
        / v.groupby(tickers, sort=False).transform(lambda s: s.rolling(20, min_periods=10).sum()).replace(0.0, np.nan)
    ) * 100.0

    tp = (h + l + c) / 3.0
    mf = tp * v
    tp_diff = tp.groupby(tickers, sort=False).diff()
    pos_mf = mf.where(tp_diff > 0, 0.0).groupby(tickers, sort=False).transform(lambda s: s.rolling(14, min_periods=14).sum())
    neg_mf = mf.where(tp_diff < 0, 0.0).groupby(tickers, sort=False).transform(lambda s: s.rolling(14, min_periods=14).sum())
    mfr = pos_mf / neg_mf.replace(0.0, np.nan)
    mfi_14 = (100.0 - 100.0 / (1.0 + mfr)).where(neg_mf > 0, 100.0).where((pos_mf > 0) | (neg_mf > 0), 50.0)
    buyforce_20d = 0.7 * bvc_20d + 0.3 * mfi_14

    prev_c = c.groupby(tickers, sort=False).shift(1)
    tr = pd.concat([(h - l).clip(lower=0.0), (h - prev_c).abs(), (l - prev_c).abs()], axis=1).max(axis=1)
    tr_pct = tr / prev_c.where(prev_c > 0) * 100.0
    atr_20 = tr_pct.groupby(tickers, sort=False).transform(lambda s: s.rolling(20, min_periods=15).mean())
    atr_5 = tr_pct.groupby(tickers, sort=False).transform(lambda s: s.rolling(5, min_periods=5).mean())
    atr5_to_atr20 = atr_5 / atr_20.replace(0.0, np.nan)

    def _cs_pct_rank(series: pd.Series, ascending: bool) -> pd.Series:
        return series.where(is_liquid).groupby(df["date"]).rank(pct=True, ascending=ascending) * 100.0

    r_pos60 = _cs_pct_rank(pos_60d, ascending=True)
    r_bf20 = _cs_pct_rank(buyforce_20d, ascending=True)
    r_tight = _cs_pct_rank(atr5_to_atr20, ascending=False)
    r_low_vol = _cs_pct_rank(atr_20, ascending=False)

    raw_r2 = (0.25 * r_pos60 + 0.25 * r_bf20 + 0.25 * r_tight + 0.25 * r_low_vol).where(
        is_liquid & stage2 & anti_chase
    )

    # Market regime gate: VN-Index close_adj > MA50 (fail-closed False if missing or < 50 sessions)
    vni_regime_map: dict = {}
    if vni_df is not None and not vni_df.empty and "date" in vni_df.columns and "close_adj" in vni_df.columns:
        vni = vni_df[["date", "close_adj"]].copy()
        vni["date"] = pd.to_datetime(vni["date"]).dt.date
        vni["close_adj"] = pd.to_numeric(vni["close_adj"], errors="coerce")
        vni = vni[vni["close_adj"] > 0].drop_duplicates(subset=["date"]).sort_values("date").reset_index(drop=True)
        vni_ma50 = vni["close_adj"].rolling(VNI_REGIME_MA_WINDOW, min_periods=VNI_REGIME_MA_WINDOW).mean()
        vni_up = (vni["close_adj"] > vni_ma50).fillna(False).astype(bool)
        vni_regime_map = dict(zip(vni["date"], vni_up))

    vni_above_ma50 = df["date"].map(vni_regime_map).fillna(False).astype(bool)

    # Rank on the exact 2-decimal stored score so DB score ordering and Top-5 flag never disagree
    scored_r2 = raw_r2.round(2)
    rank_desc = scored_r2.where(is_liquid).groupby(df["date"]).rank(ascending=False, method="first")
    allow_top5 = "trading_top5_r2_20d" in validated_trading_signals
    trading_top5_signal = (
        (rank_desc <= float(QUIET_LEADER_TOP_K)) & vni_above_ma50 & scored_r2.notna() & bool(allow_top5)
    ).fillna(False).astype(bool)

    df["quiet_leader_score"] = scored_r2
    df["pos_60d"] = pos_60d.round(2)
    df["buyforce_20d"] = buyforce_20d.round(2)
    df["atr5_to_atr20"] = atr5_to_atr20.round(3)
    df["atr_20"] = atr_20.round(3)
    df["ret_5d"] = ret_5d.round(2)
    df["vni_above_ma50"] = vni_above_ma50
    df["trading_top5_signal"] = trading_top5_signal
    return df
