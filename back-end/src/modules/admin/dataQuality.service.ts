import prisma from '../../config/database';
import { redisService } from '../../services/redis.service';
import { getVnDateParts } from '../market/market.utils';

export const DATA_QUALITY_MIN_COVERAGE = 0.95;
export const SIDE_DIAG_HEALTHY_MIN = 0.7;
export const SIDE_DIAG_CRITICAL_MAX = 0.3;

export interface OrderFlowSideDiagnostic {
  date: string | null;
  buyBuy: number;
  buySell: number;
  sellBuy: number;
  sellSell: number;
  error?: string | null;
}

export interface DataQualityMetric {
  key: string;
  label: string;
  covered: number;
  total: number;
  coverage: number;
  status: 'healthy' | 'warning' | 'critical';
  asOf: string | null;
  detail: string;
}

export interface DataQualitySnapshot {
  overallStatus: 'healthy' | 'warning' | 'critical';
  thresholdPct: number;
  generatedAt: string;
  latestTradingDate: string | null;
  alerts: string[];
  metrics: DataQualityMetric[];
}

export interface RawCoverageCounts {
  hoseTotal: number;
  stocksMcapPositive: number;
  stocksMcapZero: number;
  latestDate: string | null;
  latestOhlcvCount: number;
  prevOhlcvCount: number;
  latestMddMcapPositive: number;
  latestIndicatorsCount: number;
  themesMappedCount: number;
  themeIndexLatestDate: string | null;
  themeIndexActiveThemes: number;
  themeIndexDegradedThemes: number;
  vsaLatestDate: string | null;
  vsaRowsCount: number;
  vsaSignalTier: string;
  orderFlowMaxSessions: number;
  orderFlowMatureSymbols: number;
  orderFlowSideDiag?: OrderFlowSideDiagnostic;
}

export function evaluateDataQualitySnapshot(raw: RawCoverageCounts): DataQualitySnapshot {
  const safeRatio = (num: number, den: number): number =>
    den > 0 ? Number(Math.min(1, Math.max(0, num / den)).toFixed(4)) : 0;

  const classify = (cov: number, warnFloor = 0.8): 'healthy' | 'warning' | 'critical' => {
    if (cov >= DATA_QUALITY_MIN_COVERAGE) return 'healthy';
    if (cov >= warnFloor) return 'warning';
    return 'critical';
  };

  const stocksMcapCov = safeRatio(raw.stocksMcapPositive, raw.hoseTotal);
  const dailyMcapCov = safeRatio(raw.latestMddMcapPositive, raw.latestOhlcvCount);
  const ohlcvCov = raw.prevOhlcvCount > 0 ? safeRatio(raw.latestOhlcvCount, raw.prevOhlcvCount) : (raw.latestOhlcvCount > 0 ? 1 : 0);
  const indicatorsCov = safeRatio(raw.latestIndicatorsCount, raw.latestOhlcvCount);
  const themesCov = safeRatio(raw.themesMappedCount, raw.hoseTotal);
  const themeIdxCov = safeRatio(raw.themeIndexActiveThemes, 22);
  const vsaCov = safeRatio(raw.vsaRowsCount, raw.latestOhlcvCount);
  const orderFlowCov = safeRatio(raw.orderFlowMaxSessions, 42);

  const metrics: DataQualityMetric[] = [
    {
      key: 'stocks_market_cap',
      label: 'Vốn hóa danh mục (stocks)',
      covered: raw.stocksMcapPositive,
      total: raw.hoseTotal,
      coverage: stocksMcapCov,
      status: classify(stocksMcapCov),
      asOf: raw.latestDate,
      detail: `${raw.stocksMcapPositive}/${raw.hoseTotal} mã > 0 (${raw.stocksMcapZero} mã bằng 0)`,
    },
    {
      key: 'daily_market_cap',
      label: 'Vốn hóa phiên gần nhất (MDD)',
      covered: raw.latestMddMcapPositive,
      total: raw.latestOhlcvCount,
      coverage: dailyMcapCov,
      status: classify(dailyMcapCov),
      asOf: raw.latestDate,
      detail: `${raw.latestMddMcapPositive}/${raw.latestOhlcvCount} mã có vốn hóa phiên ${raw.latestDate ?? '—'}`,
    },
    {
      key: 'ohlcv_completeness',
      label: 'Độ đủ nến OHLCV (cổng 95%)',
      covered: raw.latestOhlcvCount,
      total: raw.prevOhlcvCount,
      coverage: ohlcvCov,
      status: classify(ohlcvCov),
      asOf: raw.latestDate,
      detail: `${raw.latestOhlcvCount} nến so với ${raw.prevOhlcvCount} nến phiên liền trước`,
    },
    {
      key: 'technical_indicators',
      label: 'Chỉ báo kỹ thuật (giá điều chỉnh)',
      covered: raw.latestIndicatorsCount,
      total: raw.latestOhlcvCount,
      coverage: indicatorsCov,
      status: classify(indicatorsCov),
      asOf: raw.latestDate,
      detail: `${raw.latestIndicatorsCount}/${raw.latestOhlcvCount} mã đồng bộ ngày ${raw.latestDate ?? '—'}`,
    },
    {
      key: 'stock_themes',
      label: 'Phân loại 22 chủ đề VN',
      covered: raw.themesMappedCount,
      total: raw.hoseTotal,
      coverage: themesCov,
      status: classify(themesCov),
      asOf: raw.latestDate,
      detail: `${raw.themesMappedCount}/${raw.hoseTotal} mã HOSE đã gắn chủ đề`,
    },
    {
      key: 'theme_index_daily',
      label: 'Chỉ số sức mạnh ngành v2',
      covered: raw.themeIndexActiveThemes,
      total: 22,
      coverage: themeIdxCov,
      status: raw.themeIndexActiveThemes >= 19 && raw.themeIndexDegradedThemes === 0
        ? 'healthy'
        : raw.themeIndexActiveThemes > 0
          ? 'warning'
          : 'critical',
      asOf: raw.themeIndexLatestDate,
      detail: `${raw.themeIndexActiveThemes}/22 chủ đề hoạt động (${raw.themeIndexDegradedThemes} nhóm hạ về bình quân)`,
    },
    {
      key: 'vsa_signals_daily',
      label: 'Tín hiệu VSA v2 (tiền tính toán)',
      covered: raw.vsaRowsCount,
      total: raw.latestOhlcvCount,
      coverage: vsaCov,
      status: raw.vsaRowsCount > 0 ? classify(vsaCov) : 'warning',
      asOf: raw.vsaLatestDate,
      detail: `${raw.vsaRowsCount} mã · tầng ${raw.vsaSignalTier}`,
    },
    {
      key: 'order_flow_42d',
      label: 'Tích lũy sổ lệnh chủ động (42 phiên)',
      covered: raw.orderFlowMaxSessions,
      total: 42,
      coverage: orderFlowCov,
      status: raw.orderFlowMaxSessions >= 42 ? 'healthy' : 'warning',
      asOf: raw.latestDate,
      detail: `${raw.orderFlowMaxSessions}/42 phiên (${raw.orderFlowMatureSymbols} mã đủ chuẩn bật buyforce_42d)`,
    },
  ];

  const diag = raw.orderFlowSideDiag;
  const diagBuyBuy = Math.max(0, Math.round(Number(diag?.buyBuy ?? 0) || 0));
  const diagBuySell = Math.max(0, Math.round(Number(diag?.buySell ?? 0) || 0));
  const diagSellBuy = Math.max(0, Math.round(Number(diag?.sellBuy ?? 0) || 0));
  const diagSellSell = Math.max(0, Math.round(Number(diag?.sellSell ?? 0) || 0));
  const diagAgreed = diagBuyBuy + diagSellSell;
  const diagTotal = diagBuyBuy + diagBuySell + diagSellBuy + diagSellSell;
  const diagAgreement = diagTotal > 0 ? safeRatio(diagAgreed, diagTotal) : 0;
  const diagError = diag?.error ? String(diag.error) : null;

  let sideDiagStatus: 'healthy' | 'warning' | 'critical' = 'warning';
  let sideDiagDetail = 'Chưa có mẫu tick khớp lệnh live để xác minh chiều mua/bán';
  if (diagError) {
    sideDiagStatus = 'warning';
    sideDiagDetail = `Lỗi đọc Redis chẩn đoán chiều mua/bán: ${diagError}`;
  } else if (diagTotal > 0) {
    if (diagAgreement >= SIDE_DIAG_HEALTHY_MIN) {
      sideDiagStatus = 'healthy';
    } else if (diagAgreement <= SIDE_DIAG_CRITICAL_MAX) {
      sideDiagStatus = 'critical';
    } else {
      sideDiagStatus = 'warning';
    }
    sideDiagDetail = `Khớp ${(diagAgreement * 100).toFixed(1)}% (${diagAgreed}/${diagTotal} CP; B|B=${diagBuyBuy}, S|S=${diagSellSell}, B|S=${diagBuySell}, S|B=${diagSellBuy})`;
  }

  metrics.push({
    key: 'order_flow_side_diag',
    label: 'Xác minh chiều mua/bán DNSE',
    covered: diagAgreed,
    total: diagTotal,
    coverage: diagAgreement,
    status: sideDiagStatus,
    asOf: diag?.date ?? raw.latestDate,
    detail: sideDiagDetail,
  });

  const alerts: string[] = [];
  for (const m of metrics) {
    if (m.key === 'order_flow_42d' || m.key === 'order_flow_side_diag') continue;
    if (m.coverage < DATA_QUALITY_MIN_COVERAGE) {
      alerts.push(`${m.label}: ${(m.coverage * 100).toFixed(1)}% (< 95%) — ${m.detail}`);
    }
  }
  if (diagError) {
    alerts.push(`Xác minh chiều mua/bán DNSE: không đọc được Redis (${diagError}).`);
  } else if (diagTotal > 0 && sideDiagStatus === 'critical') {
    alerts.push(
      `Xác minh chiều mua/bán DNSE: chỉ khớp ${(diagAgreement * 100).toFixed(1)}% (≤ 30%) — nghi đảo chiều side trong classify_order_flow_side.`,
    );
  } else if (diagTotal > 0 && sideDiagStatus === 'warning') {
    alerts.push(
      `Xác minh chiều mua/bán DNSE: khớp ${(diagAgreement * 100).toFixed(1)}% (chưa đạt ngưỡng 70% để mở khóa buyforce_42d).`,
    );
  }
  if (raw.stocksMcapZero > 0) {
    alerts.push(`Phát hiện ${raw.stocksMcapZero} mã có stocks.market_cap = 0 (cần dọn sang NULL/backfill).`);
  }

  const coreStatuses = metrics
    .filter((m) => {
      if (m.key === 'order_flow_42d') return false;
      if (m.key === 'order_flow_side_diag') {
        // Elevate overallStatus on inverted polarity (critical) or explicit Redis failure; warm-up stays non-blocking
        return m.status === 'critical' || Boolean(diagError);
      }
      return true;
    })
    .map((m) => m.status);
  const overallStatus: 'healthy' | 'warning' | 'critical' = coreStatuses.includes('critical')
    ? 'critical'
    : coreStatuses.includes('warning')
      ? 'warning'
      : 'healthy';

  return {
    overallStatus,
    thresholdPct: 95,
    generatedAt: new Date().toISOString(),
    latestTradingDate: raw.latestDate,
    alerts,
    metrics,
  };
}

class AdminDataQualityService {
  async getSnapshot(): Promise<DataQualitySnapshot> {
    const [stockStats, ohlcvStats, indicatorStats, themeStats, themeIndexStats, vsaStats, flowStats] =
      await Promise.all([
        prisma.$queryRaw<Array<{ total: number; positive: number; zeros: number }>>`
          SELECT COUNT(*)::int AS total,
                 COUNT(*) FILTER (WHERE market_cap > 0)::int AS positive,
                 COUNT(*) FILTER (WHERE market_cap = 0)::int AS zeros
          FROM stocks
          WHERE exchange IN ('HOSE', 'HSX')
        `.catch(() => [{ total: 0, positive: 0, zeros: 0 }]),
        prisma.$queryRaw<Array<{
          latest_date: Date | null;
          latest_cnt: number;
          prev_cnt: number;
          latest_mcap_pos: number;
        }>>`
          WITH dates AS (
            SELECT DISTINCT m.date
            FROM market_data_daily m
            JOIN stocks s ON s.symbol = m.ticker AND s.exchange IN ('HOSE', 'HSX')
            WHERE m.close_unadj > 0
            ORDER BY m.date DESC
            LIMIT 2
          ),
          bounds AS (
            SELECT MAX(date) AS latest_date,
                   MIN(date) FILTER (WHERE date < (SELECT MAX(date) FROM dates)) AS prev_date
            FROM dates
          )
          SELECT b.latest_date,
                 COUNT(DISTINCT m.ticker) FILTER (WHERE m.date = b.latest_date)::int AS latest_cnt,
                 COUNT(DISTINCT m.ticker) FILTER (WHERE m.date = b.prev_date)::int AS prev_cnt,
                 COUNT(DISTINCT m.ticker) FILTER (WHERE m.date = b.latest_date AND m.market_cap > 0)::int AS latest_mcap_pos
          FROM bounds b
          LEFT JOIN market_data_daily m
            ON m.date IN (b.latest_date, b.prev_date) AND m.close_unadj > 0
          LEFT JOIN stocks s
            ON s.symbol = m.ticker AND s.exchange IN ('HOSE', 'HSX')
          WHERE s.symbol IS NOT NULL OR b.latest_date IS NULL
          GROUP BY b.latest_date
        `.catch(() => [{ latest_date: null, latest_cnt: 0, prev_cnt: 0, latest_mcap_pos: 0 }]),
        prisma.$queryRaw<Array<{ cnt: number }>>`
          WITH latest AS (
            SELECT MAX(m.date) AS dt
            FROM market_data_daily m
            JOIN stocks s ON s.symbol = m.ticker AND s.exchange IN ('HOSE', 'HSX')
            WHERE m.close_unadj > 0
          )
          SELECT COUNT(DISTINCT ti.symbol)::int AS cnt
          FROM technical_indicators ti
          JOIN latest l ON ti.calc_date = l.dt
          JOIN stocks s ON s.symbol = ti.symbol AND s.exchange IN ('HOSE', 'HSX')
        `.catch(() => [{ cnt: 0 }]),
        prisma.$queryRaw<Array<{ cnt: number }>>`
          SELECT COUNT(*)::int AS cnt
          FROM stock_themes st
          JOIN stocks s ON s.symbol = st.symbol AND s.exchange IN ('HOSE', 'HSX')
        `.catch(() => [{ cnt: 0 }]),
        prisma.$queryRaw<Array<{ dt: Date | null; active: number; degraded: number }>>`
          WITH latest AS (
            SELECT MAX(date) AS dt FROM theme_index_daily WHERE weighting = 'cap_25'
          )
          SELECT l.dt,
                 COUNT(*)::int AS active,
                 COUNT(*) FILTER (WHERE t.degraded)::int AS degraded
          FROM latest l
          LEFT JOIN theme_index_daily t ON t.date = l.dt AND t.weighting = 'cap_25'
          GROUP BY l.dt
        `.catch(() => [{ dt: null, active: 0, degraded: 0 }]),
        prisma.$queryRaw<Array<{ dt: Date | null; cnt: number; tier: string | null }>>`
          WITH latest AS (
            SELECT MAX(date) AS dt FROM vsa_signals_daily
          )
          SELECT l.dt,
                 COUNT(v.symbol)::int AS cnt,
                 COALESCE(MAX(v.signal_tier), 'descriptive') AS tier
          FROM latest l
          LEFT JOIN vsa_signals_daily v ON v.date = l.dt
          GROUP BY l.dt
        `.catch(() => [{ dt: null, cnt: 0, tier: 'descriptive' }]),
        prisma.$queryRaw<Array<{ max_sessions: number; mature_symbols: number }>>`
          WITH per_sym AS (
            SELECT symbol, COUNT(DISTINCT date)::int AS sessions
            FROM daily_order_flow
            WHERE (buy_active_vol + sell_active_vol) > 0
            GROUP BY symbol
          )
          SELECT COALESCE(MAX(sessions), 0)::int AS max_sessions,
                 COUNT(*) FILTER (WHERE sessions >= 42)::int AS mature_symbols
          FROM per_sym
        `.catch(() => [{ max_sessions: 0, mature_symbols: 0 }]),
      ]);

    const fmtDate = (d: Date | null | undefined): string | null =>
      d ? new Date(d).toISOString().slice(0, 10) : null;
    const latestDate = fmtDate(ohlcvStats[0]?.latest_date);
    const orderFlowSideDiag = await this.readOrderFlowSideDiag(latestDate);

    return evaluateDataQualitySnapshot({
      hoseTotal: stockStats[0]?.total ?? 0,
      stocksMcapPositive: stockStats[0]?.positive ?? 0,
      stocksMcapZero: stockStats[0]?.zeros ?? 0,
      latestDate,
      latestOhlcvCount: ohlcvStats[0]?.latest_cnt ?? 0,
      prevOhlcvCount: ohlcvStats[0]?.prev_cnt ?? 0,
      latestMddMcapPositive: ohlcvStats[0]?.latest_mcap_pos ?? 0,
      latestIndicatorsCount: indicatorStats[0]?.cnt ?? 0,
      themesMappedCount: themeStats[0]?.cnt ?? 0,
      themeIndexLatestDate: fmtDate(themeIndexStats[0]?.dt),
      themeIndexActiveThemes: themeIndexStats[0]?.active ?? 0,
      themeIndexDegradedThemes: themeIndexStats[0]?.degraded ?? 0,
      vsaLatestDate: fmtDate(vsaStats[0]?.dt),
      vsaRowsCount: vsaStats[0]?.cnt ?? 0,
      vsaSignalTier: vsaStats[0]?.tier ?? 'descriptive',
      orderFlowMaxSessions: flowStats[0]?.max_sessions ?? 0,
      orderFlowMatureSymbols: flowStats[0]?.mature_symbols ?? 0,
      orderFlowSideDiag,
    });
  }

  private async readOrderFlowSideDiag(latestEodDate: string | null): Promise<OrderFlowSideDiagnostic> {
    const todayVn = getVnDateParts(new Date()).dateStr;
    const candidateDates = Array.from(
      new Set([todayVn, ...(latestEodDate ? [latestEodDate] : [])]),
    );
    if (!redisService.isConnected()) {
      return {
        date: todayVn,
        buyBuy: 0,
        buySell: 0,
        sellBuy: 0,
        sellSell: 0,
        error: 'Redis chưa kết nối',
      };
    }
    try {
      const client = redisService.getClient();
      for (const dt of candidateDates) {
        const hash = await client.hgetall(`order_flow:side_diag:${dt}`);
        if (hash && Object.keys(hash).length > 0) {
          const buyBuy = Number(hash['buy|buy'] ?? 0) || 0;
          const buySell = Number(hash['buy|sell'] ?? 0) || 0;
          const sellBuy = Number(hash['sell|buy'] ?? 0) || 0;
          const sellSell = Number(hash['sell|sell'] ?? 0) || 0;
          // Skip dates with only ambiguous/mid ATO ticks so yesterday's decisive counts remain visible pre-09:15
          if (buyBuy + buySell + sellBuy + sellSell > 0) {
            return { date: dt, buyBuy, buySell, sellBuy, sellSell };
          }
        }
      }
      return {
        date: latestEodDate ?? todayVn,
        buyBuy: 0,
        buySell: 0,
        sellBuy: 0,
        sellSell: 0,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('[admin/data-quality] Failed reading order_flow:side_diag from Redis:', msg);
      return {
        date: todayVn,
        buyBuy: 0,
        buySell: 0,
        sellBuy: 0,
        sellSell: 0,
        error: msg,
      };
    }
  }
}

export const adminDataQualityService = new AdminDataQualityService();
