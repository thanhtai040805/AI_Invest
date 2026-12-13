const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseFiniteNumber,
  computeIntradayProjection,
  mapSuperStockRow,
  applyLiveQuoteToSuperStock,
  CAP_WEIGHT_MIN_COVERAGE,
  ORDER_FLOW_SIDE_VERIFIED,
  aggregateSectorDailyStats,
} = require('../../dist/modules/market/market.utils');

test('parseFiniteNumber rejects null, undefined, empty string, booleans, NaN and Infinity', () => {
  assert.equal(parseFiniteNumber(null), null);
  assert.equal(parseFiniteNumber(undefined), null);
  assert.equal(parseFiniteNumber(''), null);
  assert.equal(parseFiniteNumber('   '), null);
  assert.equal(parseFiniteNumber(true), null);
  assert.equal(parseFiniteNumber(false), null);
  assert.equal(parseFiniteNumber(NaN), null);
  assert.equal(parseFiniteNumber(Infinity), null);
  assert.equal(parseFiniteNumber(0), 0);
  assert.equal(parseFiniteNumber('0'), 0);
  assert.equal(parseFiniteNumber('42.5'), 42.5);
});

test('mapSuperStockRow keeps null RSI/MFI/MA20 as null, marks indicators_missing, and blocks mo_mua (BMJ/VAB bug)', () => {
  const missingAll = mapSuperStockRow({
    symbol: 'BMJ',
    name: 'BMJ Corp',
    sector: 'OTHER_INDUSTRIALS',
    latest_close: 11.2,
    latest_close_adj: 11.2,
    latest_change_pct: 2.5,
    latest_vol: 250_700,
    vol_ma10: 150_000,
    vol_ma10_excl: 140_000,
    vol_ma20: 120_000,
    ru_nen: true,
    ru_nen_wick_pct: 62,
    ru_nen_rn: 2,
    test_cung: true,
    test_cung_vol_pct: 48,
    test_cung_rn: 1,
    vol_breakout_10d: true,
    max_breakout_vol_mult: 2.1,
    up_vol_20d: 800_000,
    total_vol_20d: 1_000_000,
    active_buy_ratio_10d: 0.8,
    pulse_count_20d: 4,
    swing_range_20d: 12.4,
    mfi_14: null,
    rsi_14: null,
    ma20: null,
  });

  assert.equal(missingAll.rsi, null);
  assert.equal(missingAll.mfi, null);
  assert.equal(missingAll.indicators_missing, true);
  assert.equal(missingAll.mo_mua, false);
  // Missing MFI must not drag activeBuyRatio (80) down by 30% of 0 (= 56)
  assert.equal(missingAll.avg_buyforce, 80);
  assert.equal(missingAll.dong_tien_meta, '2.1x · MFI —');
  // Missing RSI must not grant +30 oversold bonus in bottom_score
  // Expected: 0 (rsi) + 25 (ru_nen) + 15 (test_cung) + 80*0.35 (28) + 12 (chg>0) = 80
  assert.equal(missingAll.bottom_score, 80);

  // VAB case: RSI is null (flat/up closes), MFI and MA20 present
  const missingRsiOnly = mapSuperStockRow({
    symbol: 'VAB',
    name: 'VietABank',
    sector: 'BANKS',
    latest_close: 9.5,
    latest_close_adj: 9.5,
    latest_change_pct: 1.9,
    latest_vol: 500_000,
    vol_ma10: 300_000,
    vol_ma10_excl: 280_000,
    vol_ma20: 250_000,
    ru_nen: true,
    test_cung: true,
    vol_breakout_10d: false,
    up_vol_20d: 700_000,
    total_vol_20d: 1_000_000,
    active_buy_ratio_10d: 0.7,
    mfi_14: 75.4,
    rsi_14: null,
    ma20: 9.055,
  });
  assert.equal(missingRsiOnly.rsi, null);
  assert.equal(missingRsiOnly.mfi, 75.4);
  assert.equal(missingRsiOnly.indicators_missing, true);
  assert.equal(missingRsiOnly.mo_mua, false);

  // Complete indicators: mo_mua fires normally
  const complete = mapSuperStockRow({
    symbol: 'ACB',
    name: 'ACB',
    sector: 'BANKS',
    latest_close: 20.35,
    latest_close_adj: 20.35,
    latest_change_pct: 2.78,
    latest_vol: 19_832_500,
    vol_ma10: 8_081_510,
    vol_ma10_excl: 6_566_800,
    vol_ma20: 7_500_000,
    ru_nen: true,
    ru_nen_wick_pct: 50,
    ru_nen_rn: 7,
    test_cung: true,
    test_cung_vol_pct: 48,
    test_cung_rn: 3,
    vol_breakout_10d: true,
    max_breakout_vol_mult: 2.5,
    up_vol_20d: 550_000,
    total_vol_20d: 1_000_000,
    active_buy_ratio_10d: 0.65,
    mfi_14: 55.0,
    rsi_14: 52.3,
    ma20: 19.8,
    pos_60d_calc: 78.44,
    ret_5d_calc: 3.126,
  });
  assert.equal(complete.indicators_missing, false);
  assert.equal(complete.rsi, 52.3);
  assert.equal(complete.mfi, 55);
  assert.equal(complete.mo_mua, true);
  assert.equal(complete.pos_60d, 78.4);
  assert.equal(complete.ret_5d, 3.13);
});

test('computeIntradayProjection never projects on weekends, VN holidays, or outside 09:00-14:45 ICT', () => {
  // Saturday 2026-12-05 10:00 ICT (= 03:00 UTC)
  const sat = computeIntradayProjection(new Date('2026-12-05T03:00:00Z'));
  assert.equal(sat.isTradingSession, false);
  assert.equal(sat.projectionFactor, 1);
  assert.equal(sat.vnDateStr, '2026-12-05');

  // Sunday 2026-12-06 10:30 ICT (= 03:30 UTC)
  const sun = computeIntradayProjection(new Date('2026-12-06T03:30:00Z'));
  assert.equal(sun.isTradingSession, false);
  assert.equal(sun.projectionFactor, 1);

  // National Day 2026-09-02 (Wednesday) 10:00 ICT
  const natDay = computeIntradayProjection(new Date('2026-09-02T03:00:00Z'));
  assert.equal(natDay.isTradingSession, false);
  assert.equal(natDay.projectionFactor, 1);

  // Tet 2026-02-18 (Wednesday) 10:00 ICT
  const tet = computeIntradayProjection(new Date('2026-02-18T03:00:00Z'));
  assert.equal(tet.isTradingSession, false);
  assert.equal(tet.projectionFactor, 1);

  // Observed PROD closures missing from the original list
  for (const day of ['2026-01-02', '2026-04-27', '2026-08-31', '2026-09-01', '2025-05-02']) {
    assert.equal(computeIntradayProjection(new Date(`${day}T03:00:00Z`)).isTradingSession, false, day);
  }
  assert.equal(computeIntradayProjection(new Date('2026-04-28T03:00:00Z')).isTradingSession, true);

  // Regular trading Wednesday 2026-12-02 10:00 ICT (60 min elapsed)
  const wedMorning = computeIntradayProjection(new Date('2026-12-02T03:00:00Z'));
  assert.equal(wedMorning.isTradingSession, true);
  assert.equal(wedMorning.elapsedTradingMin, 60);
  assert.equal(wedMorning.projectionFactor, 255 / 60);

  // Lunch break 12:00 ICT (150 min elapsed)
  const lunch = computeIntradayProjection(new Date('2026-12-02T05:00:00Z'));
  assert.equal(lunch.isTradingSession, true);
  assert.equal(lunch.elapsedTradingMin, 150);
  assert.equal(lunch.projectionFactor, 255 / 150);

  // After close 15:00 ICT
  const afterClose = computeIntradayProjection(new Date('2026-12-02T08:00:00Z'));
  assert.equal(afterClose.isTradingSession, false);
  assert.equal(afterClose.projectionFactor, 1);
});

test('applyLiveQuoteToSuperStock does not inflate volume on weekend or stale previous-day quote', () => {
  const base = mapSuperStockRow({
    symbol: 'VCB',
    name: 'Vietcombank',
    sector: 'BANKS',
    latest_close: 50,
    latest_close_adj: 50,
    latest_change_pct: 1.0,
    latest_vol: 4_000_000,
    vol_ma10: 4_000_000,
    vol_ma10_excl: 4_000_000,
    vol_ma20: 4_000_000,
    mfi_14: 55,
    rsi_14: 50,
    ma20: 49,
  });

  // Saturday 10:00 ICT with Friday's quote -> must keep exact volume (no 4.25x inflation)
  const satProj = computeIntradayProjection(new Date('2026-12-05T03:00:00Z'));
  const satRes = applyLiveQuoteToSuperStock(
    base,
    { price: 50500, change_pct: 1.0, volume: 4_000_000, source: 'dnse-ws', receivedAt: Date.parse('2026-12-04T08:00:00Z') / 1000 },
    satProj,
  );
  assert.equal(satRes.predict_vol, 4_000_000);
  assert.equal(satRes.average, 0);

  // Monday 09:30 ICT with Friday's un-refreshed quote -> must NOT project Friday's full-day volume by 8.5x
  const monProj = computeIntradayProjection(new Date('2026-12-07T02:30:00Z'));
  const staleRes = applyLiveQuoteToSuperStock(
    base,
    { price: 50500, change_pct: 1.0, volume: 4_000_000, source: 'dnse-ws', receivedAt: Date.parse('2026-12-04T08:00:00Z') / 1000 },
    monProj,
  );
  assert.equal(staleRes.predict_vol, 4_000_000);
  assert.equal(staleRes.average, 0);

  // Wednesday 10:00 ICT with fresh same-day live quote -> projects by 255/60
  const wedProj = computeIntradayProjection(new Date('2026-12-02T03:00:00Z'));
  const liveRes = applyLiveQuoteToSuperStock(
    base,
    { price: 51000, change_pct: 2.0, volume: 2_000_000, source: 'dnse-ws', receivedAt: Date.parse('2026-12-02T02:59:50Z') / 1000 },
    wedProj,
  );
  assert.equal(liveRes.predict_vol, Math.round(2_000_000 * (255 / 60)));
  assert.equal(liveRes.average, 113);
});

test('aggregateSectorDailyStats enforces 95% cap coverage gate and flags degraded equal-weight fallback', () => {
  assert.equal(CAP_WEIGHT_MIN_COVERAGE, 0.95);

  // 1/3 cap coverage (SSI-only failure mode) -> equal weight
  const partial = aggregateSectorDailyStats({
    totalCount: 27,
    capCount: 1,
    weightedRet: -1.56,
    equalRet: 0.84,
  });
  assert.equal(partial.weighting, 'equal');
  assert.equal(partial.degraded, true);
  assert.equal(partial.avgRet, 0.84);
  assert.equal(partial.capCoverage, Number((1 / 27).toFixed(4)));

  // 19/20 (95%) -> cap weighted
  const capped = aggregateSectorDailyStats({
    totalCount: 20,
    capCount: 19,
    weightedRet: 1.25,
    equalRet: 3.5,
  });
  assert.equal(capped.weighting, 'cap');
  assert.equal(capped.degraded, false);
  assert.equal(capped.avgRet, 1.25);
  assert.equal(capped.capCoverage, 0.95);

  // 18/20 (90%) -> equal weighted
  const belowGate = aggregateSectorDailyStats({
    totalCount: 20,
    capCount: 18,
    weightedRet: 1.25,
    equalRet: 3.5,
  });
  assert.equal(belowGate.weighting, 'equal');
  assert.equal(belowGate.degraded, true);
  assert.equal(belowGate.avgRet, 3.5);
});

test('mapSuperStockRow enforces P3 VSA v2 OOS gate and P4 42-session buyforce maturity', () => {
  const immature = mapSuperStockRow({
    symbol: 'TCB',
    latest_close: 21.2,
    latest_close_adj: 21.2,
    latest_change_pct: 1.5,
    latest_vol: 10_000_000,
    vol_ma10: 8_000_000,
    vol_ma20: 8_000_000,
    rsi_14: 58,
    mfi_14: 62,
    ma20: 20.5,
    vsa_v2_present: true,
    vsa_v2_ru_nen: true,
    vsa_v2_test_cung: false,
    vsa_v2_dong_tien: true,
    vsa_v2_mo_mua: true,
    vsa_v2_score: 70,
    vsa_v2_signal_tier: 'descriptive',
    vsa_v2_vol_ratio_ma20: 1.75,
    ru_nen_wick_pct: 64,
    ru_nen_rn: 2,
    order_flow_sessions: 41,
    order_flow_buy_vol: 180_000_000,
    order_flow_sell_vol: 100_000_000,
  });
  assert.equal(immature.vsa_version, 'v2');
  assert.equal(immature.signal_tier, 'descriptive');
  assert.equal(immature.mo_mua, false);
  assert.equal(immature.ru_nen_meta, 'Rút 64% · T-1');
  assert.equal(immature.dong_tien_meta, '1.8x MA20 · MFI 62');
  assert.equal(immature.bottom_score, null);
  assert.equal(immature.buyforce_method, 'ohlc_bvc_mfi_estimate');
  assert.equal(immature.order_flow_sessions, 41);

  assert.equal(ORDER_FLOW_SIDE_VERIFIED, true);

  const maturePayload = {
    symbol: 'TCB',
    latest_close: 21.2,
    latest_close_adj: 21.2,
    latest_change_pct: 1.5,
    latest_vol: 10_000_000,
    vol_ma10: 8_000_000,
    vol_ma20: 8_000_000,
    rsi_14: 58,
    mfi_14: 62,
    ma20: 20.5,
    vsa_v2_mode: true,
    vsa_v2_present: true,
    vsa_v2_ru_nen: false,
    vsa_v2_test_cung: false,
    vsa_v2_dong_tien: true,
    vsa_v2_mo_mua: false,
    vsa_v2_score: 40,
    vsa_v2_signal_tier: 'descriptive',
    order_flow_sessions: 42,
    order_flow_buy_vol: 180_000_000,
    order_flow_sell_vol: 100_000_000,
  };

  // Default (ORDER_FLOW_SIDE_VERIFIED === true): 42+ sessions unlocks order_flow_42d ratio scale (>100%)
  const matureVerified = mapSuperStockRow(maturePayload);
  assert.equal(matureVerified.buyforce_method, 'order_flow_42d');
  assert.equal(matureVerified.avg_buyforce, 180);
  assert.equal(matureVerified.order_flow_side_verified, true);

  // Explicit unverified override keeps symbol locked on ohlc_bvc_mfi_estimate
  const matureLocked = mapSuperStockRow(maturePayload, { orderFlowSideVerified: false });
  assert.equal(matureLocked.buyforce_method, 'ohlc_bvc_mfi_estimate');
  assert.equal(matureLocked.order_flow_side_verified, false);
});

test('mapSuperStockRow enforces payload-level vsa_v2_mode so missing VSA rows never revert to legacy mo_mua/bottom_score', () => {
  const missingVsaRow = mapSuperStockRow({
    symbol: 'SUSP',
    latest_close: 15.0,
    latest_close_adj: 15.0,
    latest_change_pct: 2.5,
    latest_vol: 500_000,
    vol_ma10: 200_000,
    vol_ma20: 200_000,
    up_vol_20d: 800_000,
    total_vol_20d: 1_000_000,
    active_buy_ratio_10d: 0.8,
    rsi_14: 38,
    mfi_14: 65,
    ma20: 14.5,
    // Legacy SQL columns are all true, but payload is in VSA v2 mode and this ticker has no VSA v2 row
    ru_nen: true,
    test_cung: true,
    vol_breakout_10d: true,
    vsa_v2_mode: true,
    vsa_v2_present: false,
  });
  assert.equal(missingVsaRow.vsa_version, 'v2');
  assert.equal(missingVsaRow.ru_nen, false);
  assert.equal(missingVsaRow.test_cung, false);
  assert.equal(missingVsaRow.dong_tien, false);
  assert.equal(missingVsaRow.mo_mua, false);
  assert.equal(missingVsaRow.vsa_score, 0);
  assert.equal(missingVsaRow.bottom_score, null);
  assert.equal(missingVsaRow.trading_score, null);
  assert.equal(missingVsaRow.trading_top5_signal, false);
  assert.equal(missingVsaRow.vni_above_ma50, false);
});

test('mapSuperStockRow maps OOS-validated R2 Quiet Leader fields and fail-closes trading_top5_signal when VNI <= MA50', () => {
  const base = {
    symbol: 'BAF',
    latest_close: 30.95,
    latest_close_adj: 30.95,
    latest_change_pct: 1.15,
    latest_vol: 1_500_000,
    vol_ma10: 1_400_000,
    vol_ma20: 1_450_000,
    rsi_14: 61,
    mfi_14: 68,
    ma20: 30.1,
    vsa_v2_mode: true,
    vsa_v2_present: true,
    vsa_v2_signal_tier: 'descriptive',
    vsa_v2_quiet_leader_score: 87.41,
    vsa_v2_pos_60d: 84.04,
    vsa_v2_buyforce_20d: 71.41,
    vsa_v2_atr5_to_atr20: 0.877,
    vsa_v2_atr_20: 1.762,
    vsa_v2_ret_5d: 1.45,
  };

  // Market regime OFF (VNI <= MA50): trading_top5_signal MUST fail closed even if raw flag is true
  const regimeOff = mapSuperStockRow({
    ...base,
    vsa_v2_vni_above_ma50: false,
    vsa_v2_trading_top5_signal: true,
  });
  assert.equal(regimeOff.bottom_score, null);
  assert.equal(regimeOff.mo_mua, false);
  // Preserves exact 2-decimal DB precision so Top-5 ordering cannot invert on 0.04 rounding ties
  assert.equal(regimeOff.trading_score, 87.41);
  assert.equal(regimeOff.pos_60d, 84);
  assert.equal(regimeOff.buyforce_20d, 71.4);
  assert.equal(regimeOff.atr5_to_atr20, 0.88);
  assert.equal(regimeOff.atr_20, 1.76);
  assert.equal(regimeOff.vni_above_ma50, false);
  assert.equal(regimeOff.trading_top5_signal, false);

  // Market regime ON (VNI > MA50): Top-5 signal unlocks cleanly while VSA mo_mua & bottom_score remain locked
  const regimeOn = mapSuperStockRow({
    ...base,
    vsa_v2_vni_above_ma50: true,
    vsa_v2_trading_top5_signal: true,
  });
  assert.equal(regimeOn.vni_above_ma50, true);
  assert.equal(regimeOn.trading_top5_signal, true);
  assert.equal(regimeOn.mo_mua, false);
  assert.equal(regimeOn.bottom_score, null);

  // Ineligible (null quiet_leader_score): trading_top5_signal MUST stay false even when regime is ON
  const ineligible = mapSuperStockRow({
    ...base,
    vsa_v2_quiet_leader_score: null,
    vsa_v2_vni_above_ma50: true,
    vsa_v2_trading_top5_signal: true,
  });
  assert.equal(ineligible.trading_score, null);
  assert.equal(ineligible.trading_top5_signal, false);
});
