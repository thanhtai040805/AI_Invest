/**
 * Step 2 of the 5-stage AI writer: 0-token Quantitative Evidence Builder.
 * Computes structured analytics strictly from PostgreSQL market/fundamental tables
 * (financial_ratios, stocks, market_data_daily, foreign_flow, insider_trades,
 * corporate_actions, market_regime, knowledge_documents).
 *
 * STRICT Q9 BOUNDARY: Never reads War Room outputs or thesis logs.
 * HONESTY RULE: Modules with insufficient samples (e.g. eventStudy N < 3,
 * peerBenchmark < 4 peers, fundamentalTrend < 4 quarters) are omitted transparently.
 */

import prisma from '../../../config/database';
import { ratioDecimalToPct } from '../communityEngagement.service';
import {
  createFactsBuilder,
  formatVnDecimal,
  formatVnInteger,
  formatVnSignedPct,
  type FactItem,
  type FactsPacket,
  type PacketArticleLead,
} from '../ai/factsPacket';
import { stripScrapedNewsNoise } from '../ai/untrusted';
import type { ClusteredStory } from '../storyClustering';

export interface QuarterlyPointInput {
  ratioDate: string;
  pe: number | null;
  pb: number | null;
  roePct: number | null;
  grossMarginPct: number | null;
  debtEquity: number | null;
  yoyRevenuePct: number | null;
  yoyEarningsPct: number | null;
}

export interface FundamentalTrendResult {
  latestDate: string;
  latestPe: number | null;
  peMedian3y: number | null;
  latestPb: number | null;
  latestRoePct: number | null;
  roeDelta4qPct: number | null;
  latestGrossMarginPct: number | null;
  latestYoyRevenuePct: number | null;
  latestYoyEarningsPct: number | null;
  debtEquityRising3q: boolean;
  latestDebtEquity: number | null;
  quarterCount: number;
}

export interface PeerBenchmarkResult {
  industry: string;
  peerCount: number;
  peMedian: number | null;
  roeMedianPct: number | null;
  pePercentile: number | null;
}

export interface EventStudySample {
  ret1dExcessPct: number | null;
  ret5dExcessPct: number | null;
  ret20dExcessPct: number | null;
}

export interface EventStudyResult {
  sampleCount: number;
  medianRet5dExcessPct: number;
  winRate5dPct: number;
  medianRet20dExcessPct: number | null;
  smallSampleNote: boolean;
}

export interface RiskFlagsResult {
  hasRiskFlag: boolean;
  flags: string[];
}

function toNum(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Pure calculator: 8–12 quarter fundamental trend + 3-year P/E median + 3-quarter rising D/E flag.
 * Returns null when fewer than 4 quarters exist.
 */
export function computeFundamentalTrend(pointsDesc: QuarterlyPointInput[]): FundamentalTrendResult | null {
  if (pointsDesc.length < 4) return null;
  const latest = pointsDesc[0];
  const validPes = pointsDesc
    .slice(0, 12)
    .map((p) => p.pe)
    .filter((v): v is number => v !== null && v > 0 && v < 200);
  const peMedian3y = validPes.length >= 4 ? median(validPes) : null;

  const q4Ago = pointsDesc[3];
  const roeDelta4qPct =
    latest.roePct !== null && q4Ago?.roePct !== null
      ? Number((latest.roePct - q4Ago.roePct).toFixed(1))
      : null;

  const de0 = pointsDesc[0]?.debtEquity;
  const de1 = pointsDesc[1]?.debtEquity;
  const de2 = pointsDesc[2]?.debtEquity;
  const debtEquityRising3q =
    de0 !== null && de1 !== null && de2 !== null && de0 > de1 && de1 > de2 && de0 >= 1.0;

  return {
    latestDate: latest.ratioDate,
    latestPe: latest.pe,
    peMedian3y: peMedian3y !== null ? Number(peMedian3y.toFixed(1)) : null,
    latestPb: latest.pb,
    latestRoePct: latest.roePct,
    roeDelta4qPct,
    latestGrossMarginPct: latest.grossMarginPct,
    latestYoyRevenuePct: latest.yoyRevenuePct,
    latestYoyEarningsPct: latest.yoyEarningsPct,
    debtEquityRising3q,
    latestDebtEquity: latest.debtEquity,
    quarterCount: pointsDesc.length,
  };
}

/**
 * Pure calculator: industry median P/E & ROE + ticker percentile.
 * Omitted (returns null) when industry has fewer than 4 valid peers.
 */
export function computePeerBenchmark(
  industry: string,
  targetPe: number | null,
  peers: Array<{ symbol: string; pe: number | null; roePct: number | null }>,
): PeerBenchmarkResult | null {
  const validPes = peers
    .map((p) => p.pe)
    .filter((v): v is number => v !== null && v > 0 && v < 200);
  if (validPes.length < 4) return null;

  const validRoes = peers
    .map((p) => p.roePct)
    .filter((v): v is number => v !== null && v > -100 && v < 150);

  const peMedian = median(validPes);
  const roeMedianPct = validRoes.length >= 4 ? median(validRoes) : null;
  let pePercentile: number | null = null;
  if (targetPe !== null && targetPe > 0) {
    const belowOrEqual = validPes.filter((v) => v <= targetPe).length;
    pePercentile = Math.round((belowOrEqual / validPes.length) * 100);
  }

  return {
    industry,
    peerCount: validPes.length,
    peMedian: peMedian !== null ? Number(peMedian.toFixed(1)) : null,
    roeMedianPct: roeMedianPct !== null ? Number(roeMedianPct.toFixed(1)) : null,
    pePercentile,
  };
}

/**
 * Pure calculator: historical excess return event study.
 * HONEST GUARD: strictly returns null when N < 3 so AI never cites 1-2 samples as statistics.
 */
export function computeEventStudy(samples: EventStudySample[]): EventStudyResult | null {
  const valid5d = samples
    .map((s) => s.ret5dExcessPct)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  if (valid5d.length < 3) return null;

  const med5 = median(valid5d)!;
  const win5 = Math.round((valid5d.filter((v) => v > 0).length / valid5d.length) * 100);
  const valid20d = samples
    .map((s) => s.ret20dExcessPct)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const med20 = valid20d.length >= 3 ? median(valid20d) : null;

  return {
    sampleCount: valid5d.length,
    medianRet5dExcessPct: Number(med5.toFixed(1)),
    winRate5dPct: win5,
    medianRet20dExcessPct: med20 !== null ? Number(med20.toFixed(1)) : null,
    smallSampleNote: valid5d.length < 5,
  };
}

/**
 * Pure risk flag extractor (Beneish M-score, qualified audit opinion, 3-quarter rising leverage).
 */
export function computeRiskFlags(input: {
  beneishScore?: number | null;
  beneishStatus?: string | null;
  auditOpinion?: string | null;
  debtEquityRising3q?: boolean;
  latestDebtEquity?: number | null;
}): RiskFlagsResult {
  const flags: string[] = [];
  const statusUpper = (input.beneishStatus || '').toUpperCase();
  if (
    statusUpper === 'FAIL' ||
    statusUpper.includes('RISK') ||
    statusUpper.includes('HIGH') ||
    statusUpper.includes('MANIPUL') ||
    (input.beneishScore != null && input.beneishScore > -1.78)
  ) {
    flags.push(
      input.beneishScore != null
        ? `Cảnh báo chất lượng lợi nhuận Beneish (${formatVnDecimal(input.beneishScore, 2)})`
        : `Cảnh báo chất lượng lợi nhuận Beneish (${input.beneishStatus})`,
    );
  }

  const auditLower = (input.auditOpinion || '').toLowerCase();
  if (
    auditLower &&
    !auditLower.includes('unqualified') &&
    (auditLower.includes('ngoại trừ') ||
      /\bqualified\b/.test(auditLower) ||
      auditLower.includes('từ chối') ||
      auditLower.includes('trái ngược') ||
      auditLower.includes('nhấn mạnh'))
  ) {
    flags.push(`Ý kiến kiểm toán cần lưu ý (${input.auditOpinion})`);
  }

  if (input.debtEquityRising3q && input.latestDebtEquity != null) {
    flags.push(`Đòn bẩy D/E tăng 3 quý liên tiếp lên ${formatVnDecimal(input.latestDebtEquity, 2)}x`);
  }

  return { hasRiskFlag: flags.length > 0, flags };
}

export interface BuiltStoryEvidence {
  packet: FactsPacket;
  hasRiskFlag: boolean;
  quarterlyRatioCount: number;
  votesSplit: boolean;
  vniAbsChangePct: number | null;
  abnormalForeignFlow: boolean;
}

export async function buildStoryEvidencePacket(
  storyId: string,
  story: ClusteredStory,
): Promise<BuiltStoryEvidence> {
  const fb = createFactsBuilder();
  const primarySym = story.symbols[0]?.toUpperCase() ?? null;
  const isMacro = !primarySym || primarySym === 'GENERAL' || primarySym === 'MACRO';

  // Fetch article leads for story docs
  const docs =
    story.docIds.length > 0
      ? await prisma.knowledge_documents.findMany({
          where: { id: { in: story.docIds.slice(0, 4) } },
          select: { id: true, title: true, source: true, url: true, article_content: true, ai_summary: true },
        })
      : [];

  const articleLeads: PacketArticleLead[] = docs.map((d, idx) => ({
    docId: d.id,
    title: d.title,
    source: d.source || 'cafef',
    // Feed rich primary article body (3600 chars, like F6 Deep Memo) so AI cites concrete events & mechanisms
    lead: stripScrapedNewsNoise(d.article_content || d.ai_summary || '', d.title).slice(
      0,
      idx === 0 ? 3600 : 1200,
    ),
    url: d.url,
  }));

  // Market regime context (always available for macro or equity framing)
  const latestRegime = await prisma.market_regime
    .findFirst({ orderBy: { date: 'desc' } })
    .catch(() => null);

  let hasRiskFlag = false;
  let quarterlyRatioCount = 0;
  let votesSplit = false;
  let abnormalForeignFlow = false;
  let resolvedIndustry: string | null = story.industry;

  // Check community vote split on primaryDocId
  if (story.primaryDocId) {
    const votes = await prisma.communityNewsReaction
      .findMany({
        where: { knowledgeDocId: story.primaryDocId },
        select: { vote: true },
      })
      .catch(() => []);
    if (votes.length >= 4) {
      const counts = new Map<string, number>();
      for (const v of votes) counts.set(v.vote, (counts.get(v.vote) ?? 0) + 1);
      const maxShare = Math.max(...counts.values()) / votes.length;
      votesSplit = maxShare <= 0.55;
    }
  }

  if (!isMacro && primarySym) {
    const [stockRow, ratioRows, priceRows, foreignRows, insiderRows, actionRows] = await Promise.all([
      prisma.stock
        .findUnique({
          where: { symbol: primarySym },
          select: {
            symbol: true,
            industry: true,
            marketCap: true,
            beneish_score: true,
            beneish_status: true,
            audit_opinion: true,
          },
        })
        .catch(() => null),
      prisma.financial_ratios
        .findMany({
          where: { symbol: primarySym, frequency: 'quarterly' },
          orderBy: { ratio_date: 'desc' },
          take: 12,
        })
        .catch(() => []),
      prisma.market_data_daily
        .findMany({
          where: { ticker: primarySym },
          orderBy: { date: 'desc' },
          take: 25,
          select: { date: true, close_unadj: true, close_adj: true, volume_total: true, adtv20_continuous: true },
        })
        .catch(() => []),
      prisma.foreign_flow
        .findMany({
          where: { symbol: primarySym },
          orderBy: { trade_date: 'desc' },
          take: 20,
          select: { trade_date: true, net_value: true },
        })
        .catch(() => []),
      prisma.insider_trades
        .findMany({
          where: {
            symbol: primarySym,
            trade_date: { gte: new Date(Date.now() - 90 * 24 * 60 * 60 * 1000) },
          },
          select: { trade_type: true, quantity: true },
        })
        .catch(() => []),
      prisma.corporate_actions
        .findMany({
          where: {
            symbol: primarySym,
            record_date: { gte: new Date(), lte: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) },
          },
          orderBy: { record_date: 'asc' },
          take: 2,
          select: { action_type: true, value: true, record_date: true },
        })
        .catch(() => []),
    ]);

    // 1. Price & short-term return facts
    const latestPrice = priceRows[0];
    const p0 = toNum(latestPrice?.close_unadj) ?? toNum(latestPrice?.close_adj);
    if (p0 !== null && p0 > 0) {
      const priceVnd = p0 < 1000 ? p0 * 1000 : p0;
      const dateStr = latestPrice.date.toISOString().slice(0, 10);
      fb.add({
        label: `Thị giá ${primarySym}`,
        numericValue: Math.round(priceVnd),
        displayValue: `${formatVnInteger(priceVnd)} đ`,
        unit: 'VND',
        source: `market_data_daily ${dateStr}`,
      });

      const p1 = toNum(priceRows[1]?.close_adj) ?? toNum(priceRows[1]?.close_unadj);
      const p0Adj = toNum(latestPrice.close_adj) ?? p0;
      if (p1 && p1 > 0 && p0Adj) {
        const ret1d = ((p0Adj - p1) / p1) * 100;
        fb.add({
          label: `Biến động phiên gần nhất ${primarySym}`,
          numericValue: Number(ret1d.toFixed(2)),
          displayValue: formatVnSignedPct(ret1d, 2),
          unit: '%',
          source: `market_data_daily ${dateStr}`,
        });
      }

      const p20 = toNum(priceRows[Math.min(20, priceRows.length - 1)]?.close_adj);
      if (priceRows.length >= 12 && p20 && p20 > 0 && p0Adj) {
        const ret20d = ((p0Adj - p20) / p20) * 100;
        fb.add({
          label: `Diễn biến 20 phiên ${primarySym}`,
          numericValue: Number(ret20d.toFixed(1)),
          displayValue: formatVnSignedPct(ret20d, 1),
          unit: '%',
          source: `market_data_daily ${dateStr}`,
        });
      }
    }

    // 2. Fundamental trend (8-12 quarters)
    const qPoints: QuarterlyPointInput[] = ratioRows.map((r) => ({
      ratioDate: new Date(r.ratio_date).toISOString().slice(0, 10),
      pe: toNum(r.pe),
      pb: toNum(r.pb),
      roePct: ratioDecimalToPct(toNum(r.roe)),
      grossMarginPct: ratioDecimalToPct(toNum(r.gross_margin)),
      debtEquity: toNum(r.debt_equity),
      yoyRevenuePct: ratioDecimalToPct(toNum(r.yoy_revenue_growth)),
      yoyEarningsPct: ratioDecimalToPct(toNum(r.yoy_earnings_growth)),
    }));
    quarterlyRatioCount = qPoints.length;

    const trend = computeFundamentalTrend(qPoints);
    if (trend) {
      if (trend.latestPe !== null) {
        fb.add({
          label: `P/E hiện tại ${primarySym}`,
          numericValue: Number(trend.latestPe.toFixed(1)),
          displayValue: `${formatVnDecimal(trend.latestPe, 1)}x`,
          unit: 'x',
          source: `financial_ratios ${trend.latestDate}`,
        });
      }
      if (trend.peMedian3y !== null) {
        fb.add({
          label: `P/E trung vị 3 năm của ${primarySym}`,
          numericValue: trend.peMedian3y,
          displayValue: `${formatVnDecimal(trend.peMedian3y, 1)}x`,
          unit: 'x',
          source: `financial_ratios (${Math.min(12, trend.quarterCount)} quý)`,
        });
      }
      if (trend.latestPb !== null) {
        fb.add({
          label: `P/B ${primarySym}`,
          numericValue: Number(trend.latestPb.toFixed(2)),
          displayValue: `${formatVnDecimal(trend.latestPb, 2)}x`,
          unit: 'x',
          source: `financial_ratios ${trend.latestDate}`,
        });
      }
      if (trend.latestRoePct !== null) {
        fb.add({
          label: `ROE ${primarySym}`,
          numericValue: Number(trend.latestRoePct.toFixed(1)),
          displayValue: `${formatVnDecimal(trend.latestRoePct, 1)}%`,
          unit: '%',
          source: `financial_ratios ${trend.latestDate}`,
        });
      }
      if (trend.latestGrossMarginPct !== null) {
        fb.add({
          label: `Biên lợi nhuận gộp ${primarySym}`,
          numericValue: Number(trend.latestGrossMarginPct.toFixed(1)),
          displayValue: `${formatVnDecimal(trend.latestGrossMarginPct, 1)}%`,
          unit: '%',
          source: `financial_ratios ${trend.latestDate}`,
        });
      }
      if (trend.latestYoyRevenuePct !== null) {
        fb.add({
          label: `Tăng trưởng doanh thu YoY ${primarySym}`,
          numericValue: Number(trend.latestYoyRevenuePct.toFixed(1)),
          displayValue: formatVnSignedPct(trend.latestYoyRevenuePct, 1),
          unit: '%',
          source: `financial_ratios ${trend.latestDate}`,
        });
      }
      if (trend.latestYoyEarningsPct !== null) {
        fb.add({
          label: `Tăng trưởng LNST YoY ${primarySym}`,
          numericValue: Number(trend.latestYoyEarningsPct.toFixed(1)),
          displayValue: formatVnSignedPct(trend.latestYoyEarningsPct, 1),
          unit: '%',
          source: `financial_ratios ${trend.latestDate}`,
        });
      }
    }

    // 3. Peer benchmark (same industry, >= 4 valid peers)
    const industry = stockRow?.industry || story.industry;
    if (industry) resolvedIndustry = industry;
    if (industry) {
      const peerRows = await prisma.$queryRaw<
        Array<{ symbol: string; pe: number | null; roe: number | null }>
      >`
        SELECT DISTINCT ON (fr.symbol) fr.symbol, fr.pe, fr.roe
        FROM financial_ratios fr
        JOIN stocks s ON s.symbol = fr.symbol
        WHERE s.industry = ${industry} AND fr.frequency = 'quarterly'
        ORDER BY fr.symbol, fr.ratio_date DESC
      `.catch(() => []);

      const peerBench = computePeerBenchmark(
        industry,
        trend?.latestPe ?? null,
        peerRows.map((p) => ({
          symbol: p.symbol,
          pe: toNum(p.pe),
          roePct: ratioDecimalToPct(toNum(p.roe)),
        })),
      );

      if (peerBench && peerBench.peMedian !== null) {
        fb.add({
          label: `P/E trung vị ngành ${peerBench.industry} (${peerBench.peerCount} mã)`,
          numericValue: peerBench.peMedian,
          displayValue: `${formatVnDecimal(peerBench.peMedian, 1)}x`,
          unit: 'x',
          source: `financial_ratios ngành ${peerBench.industry}`,
        });
      }
      if (peerBench && peerBench.roeMedianPct !== null) {
        fb.add({
          label: `ROE trung vị ngành ${peerBench.industry}`,
          numericValue: peerBench.roeMedianPct,
          displayValue: `${formatVnDecimal(peerBench.roeMedianPct, 1)}%`,
          unit: '%',
          source: `financial_ratios ngành ${peerBench.industry}`,
        });
      }
    }

    // 4. Foreign flow (5d & 20d net value in billion VND)
    if (foreignRows.length >= 5) {
      const sum5 = foreignRows.slice(0, 5).reduce((acc, r) => acc + (toNum(r.net_value) ?? 0), 0);
      const sum20 = foreignRows.reduce((acc, r) => acc + (toNum(r.net_value) ?? 0), 0);
      const sum5Bil = sum5 / 1e9;
      const sum20Bil = sum20 / 1e9;
      if (Math.abs(sum20Bil) >= 5) {
        fb.add({
          label: `Khối ngoại ròng 20 phiên ${primarySym}`,
          numericValue: Number(sum20Bil.toFixed(1)),
          displayValue: `${sum20Bil > 0 ? '+' : ''}${formatVnDecimal(sum20Bil, 1)} tỷ đ`,
          unit: 'tỷ VND',
          source: 'foreign_flow 20 phiên',
        });
      }
      if (Math.abs(sum5Bil) >= 50) abnormalForeignFlow = true;
    }

    // 5. Insider net flow (90 days)
    if (insiderRows.length > 0) {
      let netShares = 0;
      for (const r of insiderRows) {
        const qty = Number(r.quantity ?? 0);
        if (!Number.isFinite(qty) || qty <= 0) continue;
        const t = (r.trade_type || '').toUpperCase();
        if (t.includes('BUY') || t.includes('MUA')) netShares += qty;
        else if (t.includes('SELL') || t.includes('BÁN') || t.includes('BAN')) netShares -= qty;
      }
      if (Math.abs(netShares) >= 50_000) {
        const useMillions = Math.abs(netShares) >= 1_000_000;
        const millionsVal = Number((netShares / 1_000_000).toFixed(2));
        fb.add({
          label: `Giao dịch nội bộ ròng 90 ngày ${primarySym}`,
          numericValue: useMillions ? millionsVal : netShares,
          displayValue: useMillions
            ? `${millionsVal > 0 ? '+' : ''}${millionsVal.toFixed(2).replace('.', ',')} triệu cp`
            : `${netShares > 0 ? '+' : ''}${formatVnInteger(netShares)} cp`,
          unit: useMillions ? 'triệu cp' : 'cp',
          source: 'insider_trades 90 ngày',
        });
      }
    }

    // 6. Risk flags
    const risk = computeRiskFlags({
      beneishScore: toNum(stockRow?.beneish_score),
      beneishStatus: stockRow?.beneish_status,
      auditOpinion: stockRow?.audit_opinion,
      debtEquityRising3q: trend?.debtEquityRising3q,
      latestDebtEquity: trend?.latestDebtEquity,
    });
    hasRiskFlag = risk.hasRiskFlag;
    for (const flagText of risk.flags.slice(0, 2)) {
      fb.add({
        label: `Cờ rủi ro tài chính ${primarySym}`,
        numericValue:
          flagText.includes('D/E') && trend?.latestDebtEquity != null
            ? Number(trend.latestDebtEquity.toFixed(2))
            : toNum(stockRow?.beneish_score),
        displayValue: flagText,
        source: 'stocks / financial_ratios',
      });
    }

    // 7. Upcoming corporate action (dividend record date within 30 days)
    for (const act of actionRows.slice(0, 1)) {
      const val = toNum(act.value);
      if (val && val > 0 && act.record_date) {
        fb.add({
          label: `Sự kiện quyền sắp tới (${act.action_type})`,
          numericValue: val,
          displayValue: `${formatVnInteger(val)} đ (ĐKCC ${act.record_date.toISOString().slice(0, 10)})`,
          source: 'corporate_actions',
        });
      }
    }

    // 8. Historical Event Study on past docs of same symbol + event_type (honest N >= 3 guard)
    if (story.eventType && story.eventType !== 'OTHER') {
      const pastDocs = await prisma.knowledge_documents
        .findMany({
          where: {
            symbol: primarySym,
            event_type: story.eventType,
            id: { notIn: story.docIds },
            published_date: {
              lt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
              gte: new Date(Date.now() - 730 * 24 * 60 * 60 * 1000),
            },
          },
          orderBy: { published_date: 'desc' },
          take: 12,
          select: { published_date: true },
        })
        .catch(() => []);

      if (pastDocs.length >= 3) {
        const samples: EventStudySample[] = [];
        for (const pd of pastDocs) {
          if (!pd.published_date) continue;
          const windowPrices = await prisma.market_data_daily
            .findMany({
              where: { ticker: primarySym, date: { gte: pd.published_date } },
              orderBy: { date: 'asc' },
              take: 22,
              select: { close_adj: true },
            })
            .catch(() => []);
          const base = toNum(windowPrices[0]?.close_adj);
          const d5 = toNum(windowPrices[5]?.close_adj);
          const d20 = toNum(windowPrices[20]?.close_adj);
          if (base && base > 0 && d5) {
            samples.push({
              ret1dExcessPct: null,
              ret5dExcessPct: ((d5 - base) / base) * 100,
              ret20dExcessPct: d20 ? ((d20 - base) / base) * 100 : null,
            });
          }
        }
        const study = computeEventStudy(samples);
        if (study) {
          fb.add({
            label: `Lịch sử phản ứng giá t+5 sau tin ${story.eventType} (${study.sampleCount} lần${study.smallSampleNote ? ', mẫu nhỏ' : ''})`,
            numericValue: study.medianRet5dExcessPct,
            displayValue: `trung vị ${formatVnSignedPct(study.medianRet5dExcessPct, 1)} (tỉ lệ tăng ${study.winRate5dPct}%)`,
            unit: '%',
            source: `event_study N=${study.sampleCount}`,
          });
        }
      }
    }
  }

  // Market regime facts (included for macro stories, or as compact backdrop when facts < 3)
  if (latestRegime && (isMacro || fb.build().length < 3)) {
    const regDate = latestRegime.date.toISOString().slice(0, 10);
    if (latestRegime.breadth_ma50 != null) {
      const b50 = latestRegime.breadth_ma50 <= 1 ? latestRegime.breadth_ma50 * 100 : latestRegime.breadth_ma50;
      fb.add({
        label: 'Độ rộng thị trường trên MA50',
        numericValue: Number(b50.toFixed(1)),
        displayValue: `${formatVnDecimal(b50, 1)}%`,
        unit: '%',
        source: `market_regime ${regDate}`,
      });
    }
    if (latestRegime.net_foreign_flow_bil != null) {
      const nf = Number(latestRegime.net_foreign_flow_bil);
      if (Math.abs(nf) >= 500) abnormalForeignFlow = true;
      fb.add({
        label: 'Dòng tiền khối ngoại toàn thị trường',
        numericValue: Number(nf.toFixed(1)),
        displayValue: `${nf > 0 ? '+' : ''}${formatVnDecimal(nf, 1)} tỷ đ`,
        unit: 'tỷ VND',
        source: `market_regime ${regDate}`,
      });
    }
  }

  const publishedLabel = new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(story.publishedAt);

  const packet: FactsPacket = {
    storyId,
    storyType: story.storyType,
    symbols: story.symbols,
    industry: resolvedIndustry,
    headline: story.headline,
    sourceCount: story.sourceCount,
    publishedLabel,
    facts: fb.build(),
    articleLeads,
  };

  return {
    packet,
    hasRiskFlag,
    quarterlyRatioCount,
    votesSplit,
    vniAbsChangePct: null,
    abnormalForeignFlow,
  };
}
