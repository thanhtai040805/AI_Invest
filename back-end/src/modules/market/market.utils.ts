import { hasMarketPrice } from '../../services/marketQuote.service';

export const CAP_WEIGHT_MIN_COVERAGE = 0.95;

// HOSE non-trading weekdays beyond the fixed set below. 2024-2026 entries are verified against
// weekdays with no VCB bar in PROD market_data_daily; 2027 entries are provisional (lunar Tet/Hung Kings).
// Callers must still require a same-session fresh quote, so a missing entry cannot inflate projections.
const VN_LUNAR_HOLIDAYS = new Set<string>([
  '2024-02-08', '2024-02-09', '2024-02-12', '2024-02-13', '2024-02-14', '2024-04-18', '2024-09-03',
  '2025-01-27', '2025-01-28', '2025-01-29', '2025-01-30', '2025-01-31', '2025-04-07', '2025-05-02', '2025-09-01',
  '2026-01-02', '2026-02-16', '2026-02-17', '2026-02-18', '2026-02-19', '2026-02-20', '2026-04-27', '2026-08-31', '2026-09-01',
  '2027-02-04', '2027-02-05', '2027-02-08', '2027-02-09', '2027-02-10', '2027-04-16',
]);

// Fixed annual HOSE public holidays (MM-DD)
const VN_FIXED_HOLIDAYS = new Set<string>(['01-01', '04-30', '05-01', '09-02']);

const VN_PARTS_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Ho_Chi_Minh',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function bestOrderBookLevel(value: unknown, highest: boolean): Record<string, unknown> | null {
  if (!Array.isArray(value)) return null;
  let best: Record<string, unknown> | null = null;
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const level = item as Record<string, unknown>;
    const price = Number(level.price);
    if (!Number.isFinite(price) || price <= 0) continue;
    if (!best || (highest ? price > Number(best.price) : price < Number(best.price))) best = level;
  }
  return best;
}

export function parseFiniteNumber(value: unknown): number | null {
  if (value === null || value === undefined || typeof value === 'boolean') return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

export interface VnDateParts {
  dateStr: string;
  monthDay: string;
  weekday: string;
  minutesOfDay: number;
}

export function getVnDateParts(date: Date): VnDateParts {
  const parts = VN_PARTS_FORMATTER.formatToParts(date);
  let year = '1970';
  let month = '01';
  let day = '01';
  let weekday = 'Thu';
  let hour = 0;
  let minute = 0;
  for (const part of parts) {
    if (part.type === 'year') year = part.value;
    else if (part.type === 'month') month = part.value;
    else if (part.type === 'day') day = part.value;
    else if (part.type === 'weekday') weekday = part.value;
    else if (part.type === 'hour') hour = Number(part.value) % 24;
    else if (part.type === 'minute') minute = Number(part.value);
  }
  return {
    dateStr: `${year}-${month}-${day}`,
    monthDay: `${month}-${day}`,
    weekday,
    minutesOfDay: hour * 60 + minute,
  };
}

export function isVnTradingDay(date: Date): boolean {
  const { dateStr, monthDay, weekday } = getVnDateParts(date);
  if (weekday === 'Sat' || weekday === 'Sun') return false;
  if (VN_FIXED_HOLIDAYS.has(monthDay) || VN_LUNAR_HOLIDAYS.has(dateStr)) return false;
  return true;
}

export interface IntradayProjection {
  isTradingSession: boolean;
  elapsedTradingMin: number;
  projectionFactor: number;
  vnDateStr: string;
}

export function computeIntradayProjection(now = new Date()): IntradayProjection {
  const parts = getVnDateParts(now);
  const tradingDay = isVnTradingDay(now);
  const vnMinutes = parts.minutesOfDay;
  const isTradingSession = tradingDay && vnMinutes >= 9 * 60 && vnMinutes <= 14 * 60 + 45;
  const elapsedTradingMin = !isTradingSession
    ? 255
    : vnMinutes <= 11 * 60 + 30
      ? Math.max(15, vnMinutes - 9 * 60)
      : vnMinutes < 13 * 60
        ? 150
        : Math.min(255, 150 + (vnMinutes - 13 * 60));
  const projectionFactor = isTradingSession ? 255 / Math.max(15, elapsedTradingMin) : 1;
  return {
    isTradingSession,
    elapsedTradingMin,
    projectionFactor,
    vnDateStr: parts.dateStr,
  };
}

function quoteTimestampMs(quote: Record<string, unknown>): number | null {
  for (const candidate of [quote.receivedAt, quote.timestamp, quote.time, quote.lastUpdate, quote.asOf]) {
    if (candidate == null) continue;
    const numeric = parseFiniteNumber(candidate);
    if (numeric !== null && numeric > 0) {
      return numeric < 1_000_000_000_000 ? numeric * 1000 : numeric;
    }
    const parsed = Date.parse(String(candidate));
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function isQuoteFromSessionDate(quote: Record<string, unknown>, vnDateStr: string): boolean {
  if (quote.stale === true) return false;
  if (String(quote.source ?? '').startsWith('postgres')) return false;
  const ts = quoteTimestampMs(quote);
  if (ts === null) return false;
  return getVnDateParts(new Date(ts)).dateStr === vnDateStr;
}

export interface SectorDailyStatsInput {
  totalCount: number;
  capCount: number;
  weightedRet: number | null | undefined;
  equalRet: number | null | undefined;
}

export interface SectorDailyStatsResult {
  avgRet: number;
  weighting: 'cap' | 'equal';
  capCoverage: number;
  degraded: boolean;
}

export function aggregateSectorDailyStats(input: SectorDailyStatsInput): SectorDailyStatsResult {
  const totalCount = Math.max(0, Math.floor(Number(input.totalCount) || 0));
  const capCount = Math.max(0, Math.min(totalCount, Math.floor(Number(input.capCount) || 0)));
  const capCoverage = totalCount > 0 ? capCount / totalCount : 0;
  const weighted = parseFiniteNumber(input.weightedRet);
  const equal = parseFiniteNumber(input.equalRet);
  const useCap = totalCount > 0 && capCoverage >= CAP_WEIGHT_MIN_COVERAGE && weighted !== null;
  const rawAvg = useCap ? weighted : (equal ?? 0);
  return {
    avgRet: Number(rawAvg.toFixed(3)),
    weighting: useCap ? 'cap' : 'equal',
    capCoverage: Number(capCoverage.toFixed(4)),
    degraded: !useCap,
  };
}

export interface SuperStockMappedItem {
  code: string;
  symbol: string;
  name: string;
  sector: string;
  close: number;
  price: number;
  changePct: number;
  avg_buyforce: number;
  buyforce_method: 'order_flow_42d' | 'ohlc_bvc_mfi_estimate';
  order_flow_sessions: number;
  order_flow_required_sessions: number;
  order_flow_side_verified: boolean;
  vsa_version: 'v2' | 'legacy_fallback';
  signal_tier: 'validated' | 'descriptive';
  ru_nen: boolean;
  ru_nen_meta: string | null;
  test_cung: boolean;
  test_cung_meta: string | null;
  dong_tien: boolean;
  dong_tien_meta: string | null;
  tien_ap_dao: number;
  max_buy: number;
  max_buy_excl: number;
  mo_mua: boolean;
  indicators_missing: boolean;
  predict_vol: number;
  vol_ma10: number;
  vol_ma10_excl: number;
  vol_ma20: number;
  trend_up: boolean;
  average: number;
  surge_pct_excl: number;
  tao_lap_surge: boolean;
  freq: string;
  avg_profit: number;
  rsi: number | null;
  mfi: number | null;
  vsa_score: number;
  bottom_score: number | null;
  trading_score: number | null;
  trading_top5_signal: boolean;
  pos_60d: number | null;
  buyforce_20d: number | null;
  atr5_to_atr20: number | null;
  atr_20: number | null;
  ret_5d: number | null;
  vni_above_ma50: boolean;
}

export const ORDER_FLOW_MIN_SESSIONS = 42;
export const ORDER_FLOW_MAX_BUYFORCE = 500;
// Verified live on 2026-12-03 full HOSE session (`order_flow:side_diag:2026-12-03`):
// 91.92% aggressor agreement (28,338,490 / 30,828,650 decisive units; B|B=12.39M, S|S=15.95M) >= 70% gate.
export const ORDER_FLOW_SIDE_VERIFIED = true;

export interface MapSuperStockOptions {
  orderFlowSideVerified?: boolean;
}

export function mapSuperStockRow(
  row: Record<string, unknown>,
  options?: MapSuperStockOptions,
): SuperStockMappedItem {
  const rawClose = parseFiniteNumber(row.latest_close) ?? 0;
  const closeK = rawClose > 500 ? Number((rawClose / 1000).toFixed(2)) : Number(rawClose.toFixed(2));
  const priceVnd = rawClose < 500 ? Math.round(rawClose * 1000) : Math.round(rawClose);
  const closeAdj = parseFiniteNumber(row.latest_close_adj) ?? closeK;
  const rawChangePct = parseFiniteNumber(row.latest_change_pct);
  const changePct = rawChangePct !== null ? Number(rawChangePct.toFixed(2)) : 0;

  const latestVol = Math.round(parseFiniteNumber(row.latest_vol) ?? 0);
  const predictVolRounded = latestVol >= 1_000_000
    ? Math.round(latestVol / 1000) * 1000
    : latestVol;
  const volMa10 = Math.max(1, parseFiniteNumber(row.vol_ma10) ?? parseFiniteNumber(row.vol_ma20) ?? 1);
  const volMa10Excl = Math.max(1, parseFiniteNumber(row.vol_ma10_excl) ?? volMa10);
  const volMa20 = Math.max(1, parseFiniteNumber(row.vol_ma20) ?? volMa10);

  const upVol20d = parseFiniteNumber(row.up_vol_20d) ?? 0;
  const totalVol20d = Math.max(1, parseFiniteNumber(row.total_vol_20d) ?? 1);
  const tienApDao = Math.min(100, Math.max(0, Math.round((upVol20d / totalVol20d) * 100)));

  const activeBuyRaw = parseFiniteNumber(row.active_buy_ratio_10d);
  const activeBuyRatio = activeBuyRaw !== null ? activeBuyRaw * 100 : null;
  const mfi14 = parseFiniteNumber(row.mfi_14);
  const rsi14 = parseFiniteNumber(row.rsi_14);
  const ma20 = parseFiniteNumber(row.ma20);
  const indicatorsMissing = rsi14 === null || mfi14 === null || ma20 === null || ma20 <= 0;

  const blendedBuyforce = activeBuyRatio !== null && mfi14 !== null
    ? activeBuyRatio * 0.7 + mfi14 * 0.3
    : activeBuyRatio !== null
      ? activeBuyRatio
      : mfi14 !== null
        ? mfi14
        : 50;
  const ohlcBuyforce = Math.min(100, Math.max(1, Math.round(blendedBuyforce)));

  const orderFlowSessions = Math.max(0, Math.round(parseFiniteNumber(row.order_flow_sessions) ?? 0));
  const orderFlowBuyVol = parseFiniteNumber(row.order_flow_buy_vol) ?? 0;
  const orderFlowSellVol = parseFiniteNumber(row.order_flow_sell_vol) ?? 0;
  const orderFlowSideVerified = options?.orderFlowSideVerified ?? ORDER_FLOW_SIDE_VERIFIED;
  const orderFlowMature =
    orderFlowSideVerified && orderFlowSessions >= ORDER_FLOW_MIN_SESSIONS && orderFlowSellVol > 0;
  const buyforceMethod: 'order_flow_42d' | 'ohlc_bvc_mfi_estimate' = orderFlowMature
    ? 'order_flow_42d'
    : 'ohlc_bvc_mfi_estimate';
  const avgBuyforce = orderFlowMature
    ? Math.min(ORDER_FLOW_MAX_BUYFORCE, Math.max(1, Math.round((orderFlowBuyVol / orderFlowSellVol) * 100)))
    : ohlcBuyforce;

  // Payload-level VSA v2 mode: when vsa_signals_daily is populated, missing rows fail closed
  // instead of reverting to legacy negative-EV mo_mua / bottom_score formulas.
  const vsaMode = row.vsa_v2_mode !== undefined ? Boolean(row.vsa_v2_mode) : Boolean(row.vsa_v2_present);
  const hasVsaRow = Boolean(row.vsa_v2_present);
  const volRatio = latestVol / volMa10;
  const ruNen = vsaMode ? (hasVsaRow && Boolean(row.vsa_v2_ru_nen)) : Boolean(row.ru_nen);
  const testCung = vsaMode ? (hasVsaRow && Boolean(row.vsa_v2_test_cung)) : Boolean(row.test_cung);
  const dongTien = vsaMode ? (hasVsaRow && Boolean(row.vsa_v2_dong_tien)) : Boolean(row.vol_breakout_10d);

  const vsaVolRatio20 = parseFiniteNumber(row.vsa_v2_vol_ratio_ma20);
  const ruNenWickRaw = parseFiniteNumber(row.ru_nen_wick_pct);
  const ruNenWick = ruNenWickRaw !== null ? Math.round(ruNenWickRaw) : null;
  const ruNenRn = parseFiniteNumber(row.ru_nen_rn);
  const ruNenMeta = !ruNen
    ? null
    : ruNenWick !== null
      ? `Rút ${ruNenWick}% · T-${Math.max(0, (ruNenRn ?? 1) - 1)}`
      : vsaMode
        ? 'Spring nền ≥20P (VSA v2)'
        : null;

  const testCungVolRaw = parseFiniteNumber(row.test_cung_vol_pct);
  const testCungVolPct = testCungVolRaw !== null ? Math.round(testCungVolRaw) : null;
  const testCungRn = parseFiniteNumber(row.test_cung_rn);
  const testCungMeta = !testCung
    ? null
    : vsaMode
      ? (vsaVolRatio20 !== null
        ? `${Math.round(vsaVolRatio20 * 100)}% MA20`
        : testCungVolPct !== null
          ? `${testCungVolPct}% MA · T-${Math.max(0, (testCungRn ?? 1) - 1)}`
          : 'Cạn cung sau bối cảnh (VSA v2)')
      : (testCungVolPct !== null
        ? `${testCungVolPct}% MA · T-${Math.max(0, (testCungRn ?? 1) - 1)}`
        : null);

  const breakoutMult = parseFiniteNumber(row.max_breakout_vol_mult) ?? volRatio;
  const dongTienMeta = !dongTien
    ? null
    : vsaMode
      ? (vsaVolRatio20 !== null
        ? `${vsaVolRatio20.toFixed(1)}x MA20${mfi14 !== null ? ` · MFI ${Math.round(mfi14)}` : ''}`
        : 'Pocket Pivot > MA50 (VSA v2)')
      : `${Math.max(1.1, breakoutMult).toFixed(1)}x · MFI ${mfi14 !== null ? Math.round(mfi14) : '—'}`;

  const maxBuy = Math.max(100, Math.floor((volMa10 * 0.03) / 100) * 100);
  const maxBuyExcl = Math.max(100, Math.round((volMa10Excl * 0.03) / 100) * 100);
  const average = Math.round(((predictVolRounded - volMa10) / volMa10) * 100);
  const surgePctExcl = Math.round(((predictVolRounded - volMa10Excl) / volMa10Excl) * 100);
  const trendUp = predictVolRounded >= volMa10;
  const taoLapSurge = changePct > 0 && volMa10Excl >= 500_000 && surgePctExcl >= 160;

  const signalCount = (ruNen ? 1 : 0) + (testCung ? 1 : 0) + (dongTien ? 1 : 0);
  const aboveMa20 = ma20 !== null && ma20 > 0 && closeAdj >= ma20 * 0.99;
  const signalTier: 'validated' | 'descriptive' =
    vsaMode && hasVsaRow && row.vsa_v2_signal_tier === 'validated' ? 'validated' : 'descriptive';
  // Fail closed: VSA v2 only unlocks mo_mua when a signal passes the OOS holdout gate;
  // legacy fallback still blocks mo_mua whenever RSI/MFI/MA20 indicators are missing.
  const moMua = vsaMode
    ? hasVsaRow && Boolean(row.vsa_v2_mo_mua) && signalTier === 'validated' && !indicatorsMissing
    : !indicatorsMissing && signalCount >= 2 && aboveMa20 && tienApDao >= 45 && avgBuyforce >= 55 && changePct > -2.0;

  const pulseCount = Math.round(parseFiniteNumber(row.pulse_count_20d) ?? 0);
  const freq = `${pulseCount} phiên / 20P`;
  const swingRange = parseFiniteNumber(row.swing_range_20d) ?? 0;
  const avgProfit = Number(Math.max(1, swingRange).toFixed(1));

  const legacyVsaScore =
    (moMua ? 35 : 0) +
    (ruNen ? 20 : 0) +
    (testCung ? 20 : 0) +
    (dongTien ? 22 : 0) +
    tienApDao * 0.45 +
    Math.min(100, avgBuyforce) * 0.35 +
    Math.min(Math.max(average, -30), 100) * 0.15;
  const vsaScore = vsaMode
    ? (hasVsaRow ? (parseFiniteNumber(row.vsa_v2_score) ?? 0) : 0)
    : legacyVsaScore;

  const rsiBottomBonus = rsi14 === null ? 0 : rsi14 <= 42 ? 30 : rsi14 <= 48 ? 15 : 0;
  const legacyBottomScore =
    rsiBottomBonus +
    (ruNen ? 25 : 0) +
    (testCung ? 15 : 0) +
    Math.min(100, avgBuyforce) * 0.35 +
    (changePct > 0 ? 12 : 0);
  // P3: Disable negative-EV bottom_score when VSA v2 is active until an OOS-validated replacement clears the harness.
  const bottomScore = vsaMode ? null : Number(legacyBottomScore.toFixed(1));

  // OOS-validated Tab Trading R2 Quiet Leader (20d swing) + VN-Index > MA50 fail-closed gate
  const tradingScoreRaw = vsaMode && hasVsaRow ? parseFiniteNumber(row.vsa_v2_quiet_leader_score) : null;
  const tradingScore = tradingScoreRaw !== null ? Number(tradingScoreRaw.toFixed(2)) : null;
  const pos60dRaw =
    (vsaMode && hasVsaRow ? parseFiniteNumber(row.vsa_v2_pos_60d) : null) ??
    parseFiniteNumber(row.pos_60d_calc);
  const buyforce20dRaw = vsaMode && hasVsaRow ? parseFiniteNumber(row.vsa_v2_buyforce_20d) : null;
  const atrRatioRaw = vsaMode && hasVsaRow ? parseFiniteNumber(row.vsa_v2_atr5_to_atr20) : null;
  const atr20Raw = vsaMode && hasVsaRow ? parseFiniteNumber(row.vsa_v2_atr_20) : null;
  const ret5dRaw =
    (vsaMode && hasVsaRow ? parseFiniteNumber(row.vsa_v2_ret_5d) : null) ??
    parseFiniteNumber(row.ret_5d_calc);
  const vniAboveMa50 = vsaMode && hasVsaRow ? Boolean(row.vsa_v2_vni_above_ma50) : false;
  const tradingTop5Signal =
    vsaMode && hasVsaRow && vniAboveMa50 && tradingScore !== null && Boolean(row.vsa_v2_trading_top5_signal);

  return {
    code: String(row.symbol),
    symbol: String(row.symbol),
    name: String(row.name ?? row.symbol),
    sector: String(row.sector ?? 'OTHER_INDUSTRIALS'),
    close: closeK,
    price: priceVnd,
    changePct,
    avg_buyforce: avgBuyforce,
    buyforce_method: buyforceMethod,
    order_flow_sessions: orderFlowSessions,
    order_flow_required_sessions: ORDER_FLOW_MIN_SESSIONS,
    order_flow_side_verified: orderFlowSideVerified,
    vsa_version: vsaMode ? 'v2' : 'legacy_fallback',
    signal_tier: signalTier,
    ru_nen: ruNen,
    ru_nen_meta: ruNenMeta,
    test_cung: testCung,
    test_cung_meta: testCungMeta,
    dong_tien: dongTien,
    dong_tien_meta: dongTienMeta,
    tien_ap_dao: tienApDao,
    max_buy: maxBuy,
    max_buy_excl: maxBuyExcl,
    mo_mua: moMua,
    indicators_missing: indicatorsMissing,
    predict_vol: latestVol,
    vol_ma10: Math.round(volMa10),
    vol_ma10_excl: Math.round(volMa10Excl),
    vol_ma20: Math.round(volMa20),
    trend_up: trendUp,
    average,
    surge_pct_excl: surgePctExcl,
    tao_lap_surge: taoLapSurge,
    freq,
    avg_profit: avgProfit,
    rsi: rsi14 !== null ? Number(rsi14.toFixed(1)) : null,
    mfi: mfi14 !== null ? Number(mfi14.toFixed(1)) : null,
    vsa_score: Number(vsaScore.toFixed(1)),
    bottom_score: bottomScore,
    trading_score: tradingScore,
    trading_top5_signal: tradingTop5Signal,
    pos_60d: pos60dRaw !== null ? Number(pos60dRaw.toFixed(1)) : null,
    buyforce_20d: buyforce20dRaw !== null ? Number(buyforce20dRaw.toFixed(1)) : null,
    atr5_to_atr20: atrRatioRaw !== null ? Number(atrRatioRaw.toFixed(2)) : null,
    atr_20: atr20Raw !== null ? Number(atr20Raw.toFixed(2)) : null,
    ret_5d: ret5dRaw !== null ? Number(ret5dRaw.toFixed(2)) : null,
    vni_above_ma50: vniAboveMa50,
  };
}

export function applyLiveQuoteToSuperStock(
  item: SuperStockMappedItem,
  quote: Record<string, unknown> | null | undefined,
  projection: IntradayProjection,
): SuperStockMappedItem {
  if (!hasMarketPrice(quote)) return item;
  const rawPrice = parseFiniteNumber(quote.price ?? quote.close) ?? item.price;
  const closeK = rawPrice > 500 ? Number((rawPrice / 1000).toFixed(2)) : Number(rawPrice.toFixed(2));
  const priceVnd = rawPrice < 500 ? Math.round(rawPrice * 1000) : Math.round(rawPrice);
  const rawChg = parseFiniteNumber(quote.change_pct ?? quote.changePercent);
  const changePct = rawChg !== null ? Number(rawChg.toFixed(2)) : item.changePct;
  const liveVol = parseFiniteNumber(quote.volume ?? quote.totalVolume) ?? 0;
  const effectiveFactor =
    projection.isTradingSession && isQuoteFromSessionDate(quote, projection.vnDateStr)
      ? projection.projectionFactor
      : 1;
  const projectedVol = liveVol > 0 ? Math.round(liveVol * effectiveFactor) : item.predict_vol;
  const projectedRounded = projectedVol >= 1_000_000 ? Math.round(projectedVol / 1000) * 1000 : projectedVol;
  const volMa10 = Math.max(1, item.vol_ma10 ?? item.vol_ma20 ?? 1);
  const volMa10Excl = Math.max(1, item.vol_ma10_excl ?? volMa10);
  const average = Math.round(((projectedRounded - volMa10) / volMa10) * 100);
  const surgePctExcl = Math.round(((projectedRounded - volMa10Excl) / volMa10Excl) * 100);
  const trendUp = projectedRounded >= volMa10;
  const taoLapSurge = changePct > 0 && volMa10Excl >= 500_000 && surgePctExcl >= 160;
  return {
    ...item,
    close: closeK,
    price: priceVnd,
    changePct,
    predict_vol: projectedVol,
    average,
    surge_pct_excl: surgePctExcl,
    tao_lap_surge: taoLapSurge,
    trend_up: trendUp,
  };
}
