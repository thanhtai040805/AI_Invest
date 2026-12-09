import prisma from '../../config/database';
import { redisService } from '../../services/redis.service';
import {
  xkiroCommunityLlmService,
  type CommunityNewsAnalysisPayload,
  type QuarterlyRatioPoint,
  type ValuationContextSnapshot,
  type XkiroCommunityLlmService,
} from '../../services/xkiroCommunityLlm.service';
import {
  classifyNewsEventCategory,
  decodeHtmlEntities,
  hydrateNewsArticleFromUrl,
  isNonInvestmentNoise,
  syncLatestMarketNews,
  syncLatestMarketNewsIfStale,
  type NewsEventCategory,
} from './newsSync.service';

export {
  classifyNewsEventCategory,
  decodeHtmlEntities,
  extractArticleMetaFromHtml,
  isNonInvestmentNoise,
  parseCafefListingHtml,
  parseVnEconomySitemapXml,
  buildTickerDirectory,
  resolveTickerFromText,
  syncLatestMarketNews,
  type NewsEventCategory,
} from './newsSync.service';

const VN_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });

export type NewsReactionVoteType = 'BULLISH_LONG_TERM' | 'SHORT_TERM_NOISE' | 'FUNDAMENTAL_RISK';
export type PostStanceTag = 'ACCUMULATE' | 'WATCH' | 'OVERVALUED';
export type FeedScopeType = 'all' | 'corporate' | 'macro';
export type FeedCategoryFilter = 'ALL' | NewsEventCategory;

export class CommunityError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function getCurrentDayIct(now: Date = new Date()): string {
  return VN_DATE_FORMATTER.format(now);
}

function toFiniteNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

/**
 * Core DB `financial_ratios` stores ROE, gross_margin, yoy_revenue_growth, and yoy_earnings_growth
 * as decimal ratios (e.g. 0.26 = 26%, -0.059 = -5.9%, 1.10 = +110%).
 */
export function ratioDecimalToPct(val: number | null): number | null {
  if (val === null || !Number.isFinite(val)) return null;
  return Number((val * 100).toFixed(2));
}

export function computeNewsReactionBreakdown(votes: Array<{ vote: string }>) {
  let bullish = 0;
  let noise = 0;
  let risk = 0;
  for (const row of votes) {
    if (row.vote === 'BULLISH_LONG_TERM') bullish += 1;
    else if (row.vote === 'SHORT_TERM_NOISE') noise += 1;
    else if (row.vote === 'FUNDAMENTAL_RISK') risk += 1;
  }
  const total = bullish + noise + risk;
  const pct = (n: number) => (total > 0 ? Math.round((n / total) * 100) : 0);
  return {
    total,
    counts: {
      BULLISH_LONG_TERM: bullish,
      SHORT_TERM_NOISE: noise,
      FUNDAMENTAL_RISK: risk,
    },
    pcts: {
      BULLISH_LONG_TERM: pct(bullish),
      SHORT_TERM_NOISE: pct(noise),
      FUNDAMENTAL_RISK: pct(risk),
    },
  };
}

export function computeCommunityReputation(stats: {
  newsCommentsCount: number;
  newsVotesCount: number;
  postCount: number;
  helpfulReactions: number;
}) {
  const reputationScore =
    stats.postCount * 8 +
    stats.newsCommentsCount * 5 +
    stats.helpfulReactions * 3 +
    stats.newsVotesCount * 2;
  const rank =
    reputationScore >= 120
      ? 'Cố vấn Cộng đồng'
      : reputationScore >= 40
        ? 'Nhà Phân tích Tích cực'
        : 'Thành viên';

  return { reputationScore, rank };
}

export function buildDegradedNewsAnalysisFallback(
  doc: {
    title: string;
    ai_summary?: string | null;
    materiality?: string | null;
    direction?: string | null;
    business_horizon?: string | null;
  },
  valuation: ValuationContextSnapshot,
): CommunityNewsAnalysisPayload {
  const dir = String(doc.direction || 'NEUTRAL').toUpperCase();
  const impactPolarity: 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE' =
    dir === 'POSITIVE' ? 'POSITIVE' : dir === 'NEGATIVE' ? 'NEGATIVE' : 'NEUTRAL';

  const mat = String(doc.materiality || 'MEDIUM').toUpperCase();
  const materialityLevel: 'HIGH' | 'MEDIUM' | 'LOW' =
    mat === 'HIGH' ? 'HIGH' : mat === 'LOW' ? 'LOW' : 'MEDIUM';

  const horizon = String(doc.business_horizon || '').toUpperCase();
  const horizonTag: 'LONG_TERM_MOAT' | 'CYCLICAL_SHIFT' | 'SHORT_TERM_NOISE' =
    horizon === 'LONG'
      ? 'LONG_TERM_MOAT'
      : horizon === 'MEDIUM'
        ? 'CYCLICAL_SHIFT'
        : 'SHORT_TERM_NOISE';

  const isMacro = valuation.symbol === 'GENERAL' || valuation.symbol === 'MACRO';
  const peText = valuation.pe !== null ? `P/E ${valuation.pe.toFixed(1)}x` : 'P/E chưa cập nhật';
  const pbText = valuation.pb !== null ? `P/B ${valuation.pb.toFixed(2)}x` : 'P/B chưa cập nhật';
  const roeText = valuation.roe !== null ? `ROE ${valuation.roe.toFixed(1)}%` : 'ROE chưa cập nhật';

  return {
    scope: isMacro ? 'MACRO' : 'COMPANY',
    primary_event: isMacro ? 'MACRO' : 'OTHER',
    horizon_tag: horizonTag,
    impact_polarity: impactPolarity,
    materiality_level: materialityLevel,
    magnitude: materialityLevel === 'HIGH' ? 4 : materialityLevel === 'MEDIUM' ? 3 : 1,
    evidence_strength: 'MEDIUM',
    affected_entities: isMacro
      ? [{ name: 'Thị trường HOSE', type: 'MACRO', impact: impactPolarity }]
      : [{ name: valuation.symbol, type: 'COMPANY', impact: impactPolarity }],
    core_fundamental_takeaway:
      (doc.ai_summary || '').trim() ||
      `Bản tin: "${doc.title}". Cụm AI đang tạm quá tải — hiển thị dữ liệu phân loại sẵn có.`,
    financial_transmission: {
      revenue_and_margin: isMacro
        ? 'Tác động gián tiếp thông qua mặt bằng lãi suất, thanh khoản và kỳ vọng lợi nhuận toàn thị trường.'
        : 'Chưa có bóc tách chi tiết tác động doanh thu và biên lợi nhuận từ văn bản đầy đủ.',
      cashflow_and_balance_sheet:
        'Cần đối chiếu thêm thuyết minh BCTC và lưu chuyển tiền tệ kỳ gần nhất để xác nhận sức khỏe tài chính.',
      sentiment_vs_fundamental:
        'Phản ứng thị giá ngắn hạn thường đi trước số liệu tài chính; ưu tiên kiểm chứng tính bền vững dài hạn.',
    },
    bull_case_catalyst:
      impactPolarity === 'POSITIVE'
        ? 'Sự kiện được bộ lọc sơ bộ đánh giá theo chiều hướng tích cực; cần theo dõi mức độ chuyển hóa vào dòng tiền và kết quả kinh doanh.'
        : 'Cần quan sát thêm dữ liệu vận hành hoặc thanh khoản thị trường để xác định động lực tích sản.',
    bull_case_points: [],
    bear_case_risk:
      'Bản tóm tắt sơ bộ chưa bóc tách hết số liệu trong toàn văn bài viết; nhà đầu tư nên đọc kỹ bài gốc trước khi ra quyết định.',
    bear_case_points: [],
    valuation_context_note: isMacro
      ? 'Bản tin thuộc phạm vi vĩ mô/thị trường chung — ưu tiên quan sát dòng tiền vào nhóm đầu ngành có ROE cao và định giá hợp lý.'
      : `${valuation.symbol} hiện giao dịch quanh ${peText} · ${pbText} · ${roeText}.`,
    next_bctc_metric_to_watch: isMacro
      ? 'Thanh khoản khớp lệnh toàn sàn, dòng tiền khối ngoại và tăng trưởng tín dụng.'
      : 'Biên lợi nhuận gộp, tăng trưởng LNST YoY và dòng tiền thuần từ HĐKD kỳ tới.',
    bctc_verification_checklist: [],
  };
}

export async function getStockValuationSnapshots(
  symbols: string[],
): Promise<Map<string, ValuationContextSnapshot>> {
  const uniqueSymbols = Array.from(
    new Set(
      symbols
        .map((s) => s.trim().toUpperCase())
        .filter((s) => s !== 'GENERAL' && s !== 'MACRO' && /^[A-Z0-9.-]{1,16}$/.test(s)),
    ),
  );
  const result = new Map<string, ValuationContextSnapshot>();
  if (uniqueSymbols.length === 0) return result;

  const [stocks, ratiosRows, priceRows] = await Promise.all([
    prisma.stock.findMany({
      where: { symbol: { in: uniqueSymbols } },
      select: { symbol: true, refPrice: true },
    }),
    prisma.$queryRaw<
      Array<{
        symbol: string;
        ratio_date: Date;
        pe: number | null;
        pb: number | null;
        roe: number | null;
        debt_equity: number | null;
        gross_margin: number | null;
        yoy_revenue_growth: number | null;
        yoy_earnings_growth: number | null;
      }>
    >`
      SELECT DISTINCT ON (symbol)
        symbol, ratio_date, pe, pb, roe, debt_equity, gross_margin, yoy_revenue_growth, yoy_earnings_growth
      FROM financial_ratios
      WHERE symbol = ANY(${uniqueSymbols}::text[])
      ORDER BY symbol, ratio_date DESC, CASE WHEN frequency = 'quarterly' THEN 0 ELSE 1 END
    `.catch(() => []),
    prisma.$queryRaw<
      Array<{
        symbol: string;
        close_price: number | null;
        prev_close: number | null;
      }>
    >`
      WITH ranked AS (
        SELECT symbol, close::float8 AS close_price,
               ROW_NUMBER() OVER (PARTITION BY symbol ORDER BY time DESC) AS rn
        FROM ohlcv
        WHERE symbol = ANY(${uniqueSymbols}::text[])
      )
      SELECT r1.symbol, r1.close_price, r2.close_price AS prev_close
      FROM ranked r1
      LEFT JOIN ranked r2 ON r2.symbol = r1.symbol AND r2.rn = 2
      WHERE r1.rn = 1
    `.catch(() => []),
  ]);

  const stockMap = new Map(stocks.map((s) => [s.symbol.toUpperCase(), s]));
  const ratioMap = new Map(ratiosRows.map((r) => [r.symbol.toUpperCase(), r]));
  const priceMap = new Map(priceRows.map((p) => [p.symbol.toUpperCase(), p]));

  for (const sym of uniqueSymbols) {
    const st = stockMap.get(sym);
    const rat = ratioMap.get(sym);
    const pr = priceMap.get(sym);
    const rawPrice = pr?.close_price ?? toFiniteNumber(st?.refPrice);
    const price =
      rawPrice !== null ? (rawPrice > 0 && rawPrice < 1000 ? rawPrice * 1000 : rawPrice) : null;
    const prevRaw = pr?.prev_close ?? null;
    const prevPrice =
      prevRaw !== null ? (prevRaw > 0 && prevRaw < 1000 ? prevRaw * 1000 : prevRaw) : null;
    const changePct =
      price !== null && prevPrice !== null && prevPrice > 0
        ? Math.round(((price - prevPrice) / prevPrice) * 10000) / 100
        : null;

    result.set(sym, {
      symbol: sym,
      price,
      changePct,
      pe: toFiniteNumber(rat?.pe),
      pb: toFiniteNumber(rat?.pb),
      roe: ratioDecimalToPct(toFiniteNumber(rat?.roe)),
      debtEquity: toFiniteNumber(rat?.debt_equity),
      grossMargin: ratioDecimalToPct(toFiniteNumber(rat?.gross_margin)),
      yoyRevenueGrowth: ratioDecimalToPct(toFiniteNumber(rat?.yoy_revenue_growth)),
      yoyEarningsGrowth: ratioDecimalToPct(toFiniteNumber(rat?.yoy_earnings_growth)),
      ratioDate: rat?.ratio_date ? new Date(rat.ratio_date).toISOString().slice(0, 10) : null,
    });
  }

  return result;
}

async function getTickerRichResearchContext(symbol: string): Promise<{
  quarterlyHistory: QuarterlyRatioPoint[];
  priceMomentum: { return5dPct: number | null; return20dPct: number | null; latestDate: string | null };
  officialDisclosures: Array<{ title: string; docType: string; publishedDate: string | null }>;
}> {
  if (!symbol || symbol === 'GENERAL' || symbol === 'MACRO') {
    return {
      quarterlyHistory: [],
      priceMomentum: { return5dPct: null, return20dPct: null, latestDate: null },
      officialDisclosures: [],
    };
  }

  const [ratios, prices, filings] = await Promise.all([
    prisma.financial_ratios
      .findMany({
        where: { symbol, frequency: 'quarterly' },
        orderBy: { ratio_date: 'desc' },
        take: 4,
      })
      .catch(() => []),
    prisma.ohlcv
      .findMany({
        where: { symbol },
        orderBy: { time: 'desc' },
        take: 22,
        select: { time: true, close: true },
      })
      .catch(() => []),
    prisma.knowledge_documents
      .findMany({
        where: {
          symbol,
          doc_type: { in: ['agm_resolution', 'annual_report', 'analyst_report'] },
        },
        orderBy: { published_date: 'desc' },
        take: 3,
        select: { title: true, doc_type: true, published_date: true },
      })
      .catch(() => []),
  ]);

  const quarterlyHistory: QuarterlyRatioPoint[] = ratios.map((r) => ({
    ratioDate: new Date(r.ratio_date).toISOString().slice(0, 10),
    pe: toFiniteNumber(r.pe),
    pb: toFiniteNumber(r.pb),
    roe: ratioDecimalToPct(toFiniteNumber(r.roe)),
    grossMargin: ratioDecimalToPct(toFiniteNumber(r.gross_margin)),
    yoyRevenueGrowth: ratioDecimalToPct(toFiniteNumber(r.yoy_revenue_growth)),
    yoyEarningsGrowth: ratioDecimalToPct(toFiniteNumber(r.yoy_earnings_growth)),
  }));

  let return5dPct: number | null = null;
  let return20dPct: number | null = null;
  let latestDate: string | null = null;

  if (prices.length > 0) {
    latestDate = new Date(prices[0].time).toISOString().slice(0, 10);
    const p0 = Number(prices[0].close);
    if (Number.isFinite(p0) && p0 > 0) {
      if (prices[5] && Number(prices[5].close) > 0) {
        return5dPct = Number((((p0 - Number(prices[5].close)) / Number(prices[5].close)) * 100).toFixed(2));
      }
      const p20Idx = Math.min(20, prices.length - 1);
      if (p20Idx >= 10 && Number(prices[p20Idx].close) > 0) {
        return20dPct = Number((((p0 - Number(prices[p20Idx].close)) / Number(prices[p20Idx].close)) * 100).toFixed(2));
      }
    }
  }

  return {
    quarterlyHistory,
    priceMomentum: { return5dPct, return20dPct, latestDate },
    officialDisclosures: filings.map((f) => ({
      title: f.title,
      docType: f.doc_type || 'disclosure',
      publishedDate: f.published_date ? f.published_date.toISOString().slice(0, 10) : null,
    })),
  };
}

// In-process single-flight map to coalesce concurrent requests for the same docId
const inFlightNewsAnalysis = new Map<number, Promise<AnalyzeNewsDocumentResponse>>();

export interface AnalyzeNewsDocumentResponse {
  docId: number;
  symbol: string;
  cached: boolean;
  degraded: boolean;
  degradedReason?: string;
  providerSlot: string;
  model: string;
  analysis: CommunityNewsAnalysisPayload;
  valuation: ValuationContextSnapshot;
  createdAt: string;
}

export async function analyzeNewsDocument(
  docId: number,
  userId?: string | null,
  llmService: XkiroCommunityLlmService = xkiroCommunityLlmService,
): Promise<AnalyzeNewsDocumentResponse> {
  const existing = await prisma.communityNewsAnalysis.findUnique({
    where: { knowledgeDocId: docId },
  });
  if (existing) {
    return {
      docId,
      symbol: existing.symbol,
      cached: true,
      degraded: false,
      providerSlot: existing.providerSlot,
      model: existing.model,
      analysis: existing.analysisPayload as unknown as CommunityNewsAnalysisPayload,
      valuation: existing.valuationSnapshot as unknown as ValuationContextSnapshot,
      createdAt: existing.createdAt.toISOString(),
    };
  }

  const pending = inFlightNewsAnalysis.get(docId);
  if (pending) return pending;

  const work = (async (): Promise<AnalyzeNewsDocumentResponse> => {
    const lockKey = `lock:community:news-ai:${docId}`;
    let acquiredRedisLock = false;

    try {
      if (redisService.isConnected()) {
        const res = await redisService.getClient().set(lockKey, '1', 'EX', 45, 'NX');
        acquiredRedisLock = res === 'OK';
        if (!acquiredRedisLock) {
          await new Promise((r) => setTimeout(r, 1500));
          const rechecked = await prisma.communityNewsAnalysis.findUnique({
            where: { knowledgeDocId: docId },
          });
          if (rechecked) {
            return {
              docId,
              symbol: rechecked.symbol,
              cached: true,
              degraded: false,
              providerSlot: rechecked.providerSlot,
              model: rechecked.model,
              analysis: rechecked.analysisPayload as unknown as CommunityNewsAnalysisPayload,
              valuation: rechecked.valuationSnapshot as unknown as ValuationContextSnapshot,
              createdAt: rechecked.createdAt.toISOString(),
            };
          }
        }
      }

      const doc = await prisma.knowledge_documents.findUnique({
        where: { id: docId },
        select: {
          id: true,
          symbol: true,
          title: true,
          url: true,
          source: true,
          published_date: true,
          article_content: true,
          article_pdf_text: true,
          article_images: true,
          ai_summary: true,
          materiality: true,
          direction: true,
          business_horizon: true,
        },
      });

      if (!doc) {
        throw new CommunityError(404, 'NEWS_NOT_FOUND', 'Không tìm thấy bài tin tức yêu cầu.');
      }

      const hydrated = await hydrateNewsArticleFromUrl(doc, 6000);
      const fullContent = hydrated.bodyText || doc.article_content || doc.article_pdf_text || '';
      const symbol = doc.symbol.trim().toUpperCase();

      const [valMap, richContext] = await Promise.all([
        symbol === 'GENERAL' || symbol === 'MACRO' ? Promise.resolve(new Map()) : getStockValuationSnapshots([symbol]),
        getTickerRichResearchContext(symbol),
      ]);

      const valuation: ValuationContextSnapshot = valMap.get(symbol) ?? {
        symbol,
        price: null,
        changePct: null,
        pe: null,
        pb: null,
        roe: null,
        debtEquity: null,
        yoyRevenueGrowth: null,
        yoyEarningsGrowth: null,
        grossMargin: null,
        ratioDate: null,
      };

      const llmRes = await llmService.analyzeNewsArticle({
        docId: doc.id,
        symbol,
        title: doc.title,
        source: doc.source,
        publishedDate: doc.published_date ? doc.published_date.toISOString().slice(0, 10) : null,
        content: fullContent,
        triageSummary: doc.ai_summary,
        valuation,
        quarterlyHistory: richContext.quarterlyHistory,
        priceMomentum: richContext.priceMomentum,
        officialDisclosures: richContext.officialDisclosures,
        userId,
      });

      if (!llmRes.ok) {
        return {
          docId: doc.id,
          symbol,
          cached: false,
          degraded: true,
          degradedReason: llmRes.reason,
          providerSlot: 'fallback:triage',
          model: 'triage-cache',
          analysis: buildDegradedNewsAnalysisFallback(doc, valuation),
          valuation,
          createdAt: new Date().toISOString(),
        };
      }

      const saved = await prisma.communityNewsAnalysis.upsert({
        where: { knowledgeDocId: doc.id },
        update: {
          symbol,
          providerSlot: llmRes.providerSlot,
          model: llmRes.model,
          horizonTag: llmRes.payload.horizon_tag,
          impactPolarity: llmRes.payload.impact_polarity,
          materialityLevel: llmRes.payload.materiality_level,
          analysisPayload: llmRes.payload as unknown as object,
          valuationSnapshot: valuation as unknown as object,
        },
        create: {
          knowledgeDocId: doc.id,
          symbol,
          providerSlot: llmRes.providerSlot,
          model: llmRes.model,
          horizonTag: llmRes.payload.horizon_tag,
          impactPolarity: llmRes.payload.impact_polarity,
          materialityLevel: llmRes.payload.materiality_level,
          analysisPayload: llmRes.payload as unknown as object,
          valuationSnapshot: valuation as unknown as object,
        },
      });

      await prisma.knowledge_documents
        .update({
          where: { id: doc.id },
          data: {
            ai_summary: llmRes.payload.core_fundamental_takeaway,
            materiality: llmRes.payload.materiality_level,
            direction: llmRes.payload.impact_polarity,
            magnitude: llmRes.payload.magnitude,
            event_type: llmRes.payload.primary_event,
            evidence_strength: llmRes.payload.evidence_strength,
            affected_entities: llmRes.payload.affected_entities as unknown as object,
            triaged_at: new Date(),
          },
        })
        .catch(() => {});

      return {
        docId: saved.knowledgeDocId,
        symbol: saved.symbol,
        cached: false,
        degraded: false,
        providerSlot: saved.providerSlot,
        model: saved.model,
        analysis: llmRes.payload,
        valuation,
        createdAt: saved.createdAt.toISOString(),
      };
    } finally {
      if (acquiredRedisLock && redisService.isConnected()) {
        await redisService.getClient().del(lockKey).catch(() => {});
      }
      inFlightNewsAnalysis.delete(docId);
    }
  })();

  inFlightNewsAnalysis.set(docId, work);
  return work;
}

export async function getNewsDetail(docId: number, userId?: string | null) {
  const doc = await prisma.knowledge_documents.findUnique({
    where: { id: docId },
    select: {
      id: true,
      symbol: true,
      title: true,
      url: true,
      source: true,
      doc_type: true,
      published_date: true,
      created_at: true,
      article_content: true,
      article_images: true,
      ai_summary: true,
      materiality: true,
      direction: true,
      event_type: true,
      business_horizon: true,
    },
  });

  if (!doc) {
    throw new CommunityError(404, 'NEWS_NOT_FOUND', 'Không tìm thấy bài tin tức.');
  }

  const hydrated = await hydrateNewsArticleFromUrl(doc, 6000);
  const symbol = doc.symbol.trim().toUpperCase();
  const isMacro = symbol === 'GENERAL' || symbol === 'MACRO';

  const [valMap, richContext, cachedAnalysis, allVotes, thread] = await Promise.all([
    isMacro ? Promise.resolve(new Map()) : getStockValuationSnapshots([symbol]),
    getTickerRichResearchContext(symbol),
    prisma.communityNewsAnalysis.findUnique({ where: { knowledgeDocId: doc.id } }),
    prisma.communityNewsReaction.findMany({
      where: { knowledgeDocId: doc.id },
      select: { userId: true, vote: true },
    }),
    prisma.post.findUnique({
      where: { knowledgeDocId: doc.id },
      select: { id: true, commentsCount: true },
    }),
  ]);

  const rawBody = (hydrated.bodyText || doc.article_content || '').trim();
  const cleanParagraphs = rawBody
    ? rawBody
        .split(/\n{2,}/)
        .map((p) => decodeHtmlEntities(p))
        .filter((p) => p.length > 0)
    : [];

  return {
    docId: doc.id,
    symbol,
    title: doc.title,
    url: doc.url,
    source: doc.source || 'cafef',
    eventCategory: classifyNewsEventCategory(doc.title, rawBody),
    coverImage:
      hydrated.coverImage ??
      (Array.isArray(doc.article_images) && doc.article_images[0] ? doc.article_images[0] : null),
    publishedAt: (doc.published_date ?? doc.created_at ?? new Date()).toISOString(),
    paragraphs: cleanParagraphs,
    triageSummary: doc.ai_summary,
    valuation: isMacro ? null : (valMap.get(symbol) ?? null),
    quarterlyHistory: richContext.quarterlyHistory,
    priceMomentum: richContext.priceMomentum,
    officialDisclosures: richContext.officialDisclosures,
    aiAnalysis: cachedAnalysis
      ? {
          cached: true,
          degraded: false,
          providerSlot: cachedAnalysis.providerSlot,
          model: cachedAnalysis.model,
          payload: cachedAnalysis.analysisPayload as unknown as CommunityNewsAnalysisPayload,
          createdAt: cachedAnalysis.createdAt.toISOString(),
        }
      : null,
    reactions: computeNewsReactionBreakdown(allVotes),
    myVote: userId ? (allVotes.find((v) => v.userId === userId)?.vote ?? null) : null,
    threadPostId: thread?.id ?? null,
    commentsCount: thread?.commentsCount ?? 0,
  };
}

export async function voteNewsReaction(
  docId: number,
  userId: string,
  vote: NewsReactionVoteType,
) {
  const doc = await prisma.knowledge_documents.findUnique({
    where: { id: docId },
    select: { id: true },
  });
  if (!doc) {
    throw new CommunityError(404, 'NEWS_NOT_FOUND', 'Không tìm thấy bài tin tức để bình chọn.');
  }

  await prisma.communityNewsReaction.upsert({
    where: { knowledgeDocId_userId: { knowledgeDocId: docId, userId } },
    update: { vote },
    create: { knowledgeDocId: docId, userId, vote },
  });

  const allVotes = await prisma.communityNewsReaction.findMany({
    where: { knowledgeDocId: docId },
    select: { vote: true },
  });

  return {
    docId,
    myVote: vote,
    reactions: computeNewsReactionBreakdown(allVotes),
  };
}

export async function ensureLinkedDiscussionPost(params: {
  authorId: string;
  docId: number;
  symbol: string;
  content: string;
}) {
  const existing = await prisma.post.findUnique({ where: { knowledgeDocId: params.docId } });
  if (existing) return existing;
  try {
    return await prisma.post.create({
      data: {
        authorId: params.authorId,
        content: params.content,
        taggedSymbols: params.symbol && params.symbol !== 'GENERAL' ? [params.symbol] : [],
        postKind: 'NEWS_DISCUSSION',
        knowledgeDocId: params.docId,
      },
    });
  } catch {
    const raced = await prisma.post.findUnique({ where: { knowledgeDocId: params.docId } });
    if (raced) return raced;
    throw new CommunityError(500, 'THREAD_CREATE_FAILED', 'Không thể khởi tạo luồng thảo luận tin tức.');
  }
}

export async function getFundamentalLeaderboard(limit = 10) {
  const rows = await prisma.$queryRaw<
    Array<{
      id: string;
      displayName: string;
      postCount: number;
      reactionCount: number;
      newsCommentsCount: number;
      newsVotesCount: number;
    }>
  >`
    SELECT
      u.id,
      COALESCE(NULLIF(TRIM(u.display_name), ''), SPLIT_PART(u.email, '@', 1)) AS "displayName",
      COALESCE(p.post_count, 0)::int AS "postCount",
      COALESCE(r.reaction_count, 0)::int AS "reactionCount",
      COALESCE(nc.news_comments_count, 0)::int AS "newsCommentsCount",
      COALESCE(nr.news_votes_count, 0)::int AS "newsVotesCount"
    FROM users u
    LEFT JOIN (
      SELECT author_id, COUNT(*)::int AS post_count
      FROM posts
      WHERE post_kind = 'USER_THESIS'
      GROUP BY author_id
    ) p ON p.author_id = u.id
    LEFT JOIN (
      SELECT posts.author_id, COUNT(*)::int AS reaction_count
      FROM reactions
      JOIN posts ON posts.id = reactions.post_id
      WHERE posts.post_kind = 'USER_THESIS'
      GROUP BY posts.author_id
    ) r ON r.author_id = u.id
    LEFT JOIN (
      SELECT c.author_id, COUNT(*)::int AS news_comments_count
      FROM comments c
      JOIN posts po ON po.id = c.post_id
      WHERE po.post_kind = 'NEWS_DISCUSSION'
      GROUP BY c.author_id
    ) nc ON nc.author_id = u.id
    LEFT JOIN (
      SELECT user_id, COUNT(*)::int AS news_votes_count
      FROM community_news_reactions
      GROUP BY user_id
    ) nr ON nr.user_id = u.id
    WHERE u.status = 'ACTIVE'
      AND (
        COALESCE(p.post_count, 0) > 0
        OR COALESCE(nc.news_comments_count, 0) > 0
        OR COALESCE(nr.news_votes_count, 0) > 0
      )
  `.catch(() => []);

  const topRows = rows
    .map((row) => {
      const rep = computeCommunityReputation({
        newsCommentsCount: row.newsCommentsCount,
        newsVotesCount: row.newsVotesCount,
        postCount: row.postCount,
        helpfulReactions: row.reactionCount,
      });
      return {
        id: row.id,
        displayName: row.displayName,
        postCount: row.postCount,
        reactionCount: row.reactionCount,
        newsCommentsCount: row.newsCommentsCount,
        newsVotesCount: row.newsVotesCount,
        reputationScore: rep.reputationScore,
        rank: rep.rank,
      };
    })
    .sort((a, b) => b.reputationScore - a.reputationScore || b.newsCommentsCount - a.newsCommentsCount)
    .slice(0, limit);

  const userIds = topRows.map((r) => r.id);
  const activeSubs =
    userIds.length > 0 && typeof (prisma as any).userSubscription?.findMany === 'function'
      ? await prisma.userSubscription
          .findMany({
            where: {
              userId: { in: userIds },
              status: 'ACTIVE',
              currentPeriodEnd: { gt: new Date() },
            },
            select: { userId: true, planCode: true },
          })
          .catch(() => [])
      : [];
  const planByUser = new Map(activeSubs.map((s) => [s.userId, s.planCode]));

  return topRows.map((r) => ({
    ...r,
    planCode: planByUser.get(r.id) ?? 'FREE',
  }));
}

export async function getAnalystProfile(targetUserId: string) {
  const user = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { id: true, displayName: true, email: true, createdAt: true },
  });
  if (!user) {
    throw new CommunityError(404, 'PROFILE_NOT_FOUND', 'Không tìm thấy hồ sơ thành viên.');
  }

  const [posts, newsComments, newsVotesCount, activeSub] = await Promise.all([
    prisma.post.findMany({
      where: { authorId: targetUserId, postKind: 'USER_THESIS' },
      orderBy: { createdAt: 'desc' },
      take: 12,
      select: {
        id: true,
        content: true,
        taggedSymbols: true,
        stanceTag: true,
        likesCount: true,
        commentsCount: true,
        createdAt: true,
      },
    }),
    prisma.comment.findMany({
      where: { authorId: targetUserId, post: { postKind: 'NEWS_DISCUSSION' } },
      orderBy: { createdAt: 'desc' },
      take: 12,
      include: {
        post: { select: { knowledgeDocId: true, taggedSymbols: true, content: true } },
      },
    }),
    prisma.communityNewsReaction.count({ where: { userId: targetUserId } }),
    typeof (prisma as any).userSubscription?.findFirst === 'function'
      ? prisma.userSubscription
          .findFirst({
            where: {
              userId: targetUserId,
              status: 'ACTIVE',
              currentPeriodEnd: { gt: new Date() },
            },
            orderBy: { currentPeriodEnd: 'desc' },
            select: { planCode: true },
          })
          .catch(() => null)
      : Promise.resolve(null),
  ]);

  const reactionCount = posts.reduce((acc, p) => acc + p.likesCount, 0);
  const rep = computeCommunityReputation({
    newsCommentsCount: newsComments.length,
    newsVotesCount,
    postCount: posts.length,
    helpfulReactions: reactionCount,
  });

  return {
    id: user.id,
    displayName: user.displayName?.trim() || user.email.split('@')[0],
    planCode: activeSub?.planCode ?? 'FREE',
    joinedAt: user.createdAt.toISOString(),
    rank: rep.rank,
    reputationScore: rep.reputationScore,
    stats: {
      postCount: posts.length,
      reactionCount,
      newsCommentsCount: newsComments.length,
      newsVotesCount,
    },
    recentNewsComments: newsComments.map((c) => ({
      id: c.id,
      docId: c.post.knowledgeDocId,
      symbol: c.post.taggedSymbols[0] ?? 'GENERAL',
      articleTitle: c.post.content.replace(/^\[Thảo luận tin tức\]\s*/i, ''),
      commentText: c.content,
      createdAt: c.createdAt.toISOString(),
    })),
    recentPosts: posts.map((p) => ({
      id: p.id,
      content: p.content,
      taggedSymbols: p.taggedSymbols,
      stanceTag: p.stanceTag,
      likesCount: p.likesCount,
      commentsCount: p.commentsCount,
      createdAt: p.createdAt.toISOString(),
    })),
  };
}

export async function getUnifiedFeed(params: {
  userId?: string | null;
  scope?: FeedScopeType;
  category?: FeedCategoryFilter;
  symbol?: string | null;
  q?: string | null;
  offset?: number;
  limit?: number;
}) {
  // Automatically keep live market/corporate news fresh when DB snapshot ages > 25m
  await syncLatestMarketNewsIfStale(25);

  const scope: FeedScopeType = params.scope ?? 'all';
  const category: FeedCategoryFilter = params.category ?? 'ALL';
  const limit = Math.min(Math.max(params.limit ?? 14, 5), 30);
  const offset = Math.max(params.offset ?? 0, 0);
  const symbolFilter = params.symbol ? params.symbol.trim().toUpperCase() : null;
  const keyword = params.q ? params.q.trim() : '';

  const newsSelect = {
    id: true,
    symbol: true,
    title: true,
    url: true,
    source: true,
    doc_type: true,
    published_date: true,
    created_at: true,
    article_content: true,
    article_images: true,
    ai_summary: true,
    sentiment_score: true,
    event_type: true,
    direction: true,
    materiality: true,
    business_horizon: true,
    persistence: true,
    investment_impact: true,
  } as const;

  const baseWhere: Record<string, unknown> = {
    doc_type: { in: ['news', 'analyst_report'] },
  };

  if (symbolFilter) {
    baseWhere.symbol = symbolFilter;
  } else if (scope === 'corporate') {
    baseWhere.symbol = { notIn: ['', 'GENERAL', 'MACRO', 'VNINDEX', 'HNX', 'UPCOM'] };
  } else if (scope === 'macro') {
    baseWhere.symbol = { in: ['GENERAL', 'MACRO'] };
  } else {
    baseWhere.symbol = { notIn: ['', 'VNINDEX', 'HNX', 'UPCOM'] };
  }

  if (keyword) {
    baseWhere.OR = [
      { title: { contains: keyword, mode: 'insensitive' } },
      { symbol: { contains: keyword.toUpperCase(), mode: 'insensitive' } },
    ];
  }

  // Over-fetch slightly so non-investment noise filter & event category filter yield rich pages
  const rawBatchSize = category === 'ALL' ? limit * 2 + 8 : limit * 5;

  const [rawDocs, posts] = await Promise.all([
    !symbolFilter && scope === 'all' && category === 'ALL' && !keyword && offset === 0
      ? (async () => {
          // On initial landing view, blend corporate news (~70%) and macro news (~30%) cleanly
          const corpTake = Math.ceil(limit * 0.7);
          const macroTake = Math.max(3, limit - corpTake);
          const [corpIds, macroRows] = await Promise.all([
            prisma.$queryRaw<Array<{ id: number }>>`
              SELECT kd.id
              FROM knowledge_documents kd
              JOIN stocks s ON s.symbol = kd.symbol
              WHERE kd.doc_type IN ('news', 'analyst_report')
              ORDER BY kd.published_date DESC NULLS LAST, kd.id DESC
              LIMIT ${corpTake + 6}
            `.catch(() => []),
            prisma.knowledge_documents.findMany({
              where: {
                symbol: { in: ['GENERAL', 'MACRO'] },
                doc_type: { in: ['news', 'analyst_report'] },
              },
              orderBy: [{ published_date: 'desc' }, { id: 'desc' }],
              take: macroTake + 4,
              select: newsSelect,
            }),
          ]);
          const corpDocs =
            corpIds.length > 0
              ? await prisma.knowledge_documents.findMany({
                  where: { id: { in: corpIds.map((r) => r.id) } },
                  orderBy: [{ published_date: 'desc' }, { id: 'desc' }],
                  select: newsSelect,
                })
              : [];
          const cleanCorp = corpDocs.filter((d) => !isNonInvestmentNoise(d.title));
          const cleanMacro = macroRows.filter((d) => !isNonInvestmentNoise(d.title));
          const merged: typeof macroRows = [];
          let ci = 0;
          let mi = 0;
          while (merged.length < limit + 4 && (ci < cleanCorp.length || mi < cleanMacro.length)) {
            if (ci < cleanCorp.length) merged.push(cleanCorp[ci++]);
            if (merged.length < limit + 4 && ci < cleanCorp.length) merged.push(cleanCorp[ci++]);
            if (merged.length < limit + 4 && mi < cleanMacro.length) merged.push(cleanMacro[mi++]);
          }
          return merged;
        })()
      : prisma.knowledge_documents.findMany({
          where: baseWhere as any,
          orderBy: [{ published_date: 'desc' }, { id: 'desc' }],
          skip: offset,
          take: rawBatchSize,
          select: newsSelect,
        }),
    offset === 0 && scope !== 'macro' && category === 'ALL'
      ? prisma.post.findMany({
          where: {
            postKind: 'USER_THESIS',
            ...(symbolFilter ? { taggedSymbols: { hasSome: [symbolFilter] } } : {}),
            ...(keyword ? { content: { contains: keyword, mode: 'insensitive' } } : {}),
          },
          orderBy: { createdAt: 'desc' },
          take: 6,
          include: {
            author: { select: { id: true, displayName: true } },
            _count: { select: { comments: true, reactions: true } },
          },
        })
      : Promise.resolve([]),
  ]);

  const filteredDocs = rawDocs
    .filter((d) => !isNonInvestmentNoise(d.title))
    .filter((d) => {
      if (category === 'ALL') return true;
      return classifyNewsEventCategory(d.title, d.article_content || '') === category;
    });

  const hasMore = filteredDocs.length > limit || rawDocs.length >= rawBatchSize;
  const pageDocs = filteredDocs.slice(0, limit);

  const docIds = pageDocs.map((d) => d.id);
  const postIds = posts.map((p) => p.id);
  const allSymbols = [...pageDocs.map((d) => d.symbol), ...posts.flatMap((p) => p.taggedSymbols)];

  const [valMap, cachedAnalyses, newsReactions, newsThreads, myPostLikes] = await Promise.all([
    getStockValuationSnapshots(allSymbols),
    docIds.length > 0
      ? prisma.communityNewsAnalysis.findMany({ where: { knowledgeDocId: { in: docIds } } })
      : Promise.resolve([]),
    docIds.length > 0
      ? prisma.communityNewsReaction.findMany({
          where: { knowledgeDocId: { in: docIds } },
          select: { knowledgeDocId: true, userId: true, vote: true },
        })
      : Promise.resolve([]),
    docIds.length > 0
      ? prisma.post.findMany({
          where: { knowledgeDocId: { in: docIds } },
          select: { id: true, knowledgeDocId: true, commentsCount: true },
        })
      : Promise.resolve([]),
    params.userId && postIds.length > 0
      ? prisma.reaction.findMany({
          where: { userId: params.userId, postId: { in: postIds } },
          select: { postId: true },
        })
      : Promise.resolve([]),
  ]);

  const analysisMap = new Map(cachedAnalyses.map((a) => [a.knowledgeDocId, a]));
  const newsThreadMap = new Map(newsThreads.map((t) => [t.knowledgeDocId!, t]));
  const likedPostSet = new Set(myPostLikes.map((r) => r.postId!));

  const reactionsByDoc = new Map<number, Array<{ userId: string; vote: string }>>();
  for (const r of newsReactions) {
    const arr = reactionsByDoc.get(r.knowledgeDocId) ?? [];
    arr.push({ userId: r.userId, vote: r.vote });
    reactionsByDoc.set(r.knowledgeDocId, arr);
  }

  // Hydrate missing cover image / lead preview for up to 5 cards in this page
  const hydratedPreviewMap = new Map<number, { coverImage: string | null; previewText: string | null }>();
  const toHydrate = pageDocs
    .filter(
      (d) =>
        !(Array.isArray(d.article_images) && d.article_images.length > 0 && (d.article_content || '').length >= 220),
    )
    .slice(0, 5);
  if (toHydrate.length > 0) {
    const hydratedList = await Promise.all(
      toHydrate.map(async (d) => ({
        id: d.id,
        res: await hydrateNewsArticleFromUrl(d, 3500),
      })),
    );
    for (const entry of hydratedList) {
      hydratedPreviewMap.set(entry.id, {
        coverImage: entry.res.coverImage,
        previewText: entry.res.previewText,
      });
    }
  }

  const unified: Array<{ kind: 'NEWS' | 'POST'; sortTs: number; data: unknown }> = [];

  for (const doc of pageDocs) {
    const sym = doc.symbol.trim().toUpperCase();
    const cached = analysisMap.get(doc.id);
    const votes = reactionsByDoc.get(doc.id) ?? [];
    const myVote = params.userId ? votes.find((v) => v.userId === params.userId)?.vote ?? null : null;
    const thread = newsThreadMap.get(doc.id);
    const ts = (doc.published_date ?? doc.created_at ?? new Date()).getTime();
    const hydrated = hydratedPreviewMap.get(doc.id);
    const coverImage =
      hydrated?.coverImage ??
      (Array.isArray(doc.article_images) && doc.article_images[0] ? doc.article_images[0] : null);
    const rawPreview =
      hydrated?.previewText ??
      (doc.article_content ? decodeHtmlEntities(doc.article_content).slice(0, 260) : null);

    unified.push({
      kind: 'NEWS',
      sortTs: ts,
      data: {
        id: `news-${doc.id}`,
        docId: doc.id,
        symbol: sym,
        title: doc.title,
        url: doc.url,
        source: doc.source || 'cafef',
        eventCategory: classifyNewsEventCategory(doc.title, doc.article_content || ''),
        coverImage,
        previewText: rawPreview,
        hasFullContent: Boolean((doc.article_content || '').trim().length >= 220 || hydrated?.previewText),
        publishedAt: (doc.published_date ?? doc.created_at ?? new Date()).toISOString(),
        triage: {
          summary: doc.ai_summary,
          materiality: doc.materiality,
          direction: doc.direction,
          eventType: doc.event_type,
          businessHorizon: doc.business_horizon,
          persistence: doc.persistence,
          investmentImpact: doc.investment_impact,
        },
        aiAnalysis: cached
          ? {
              cached: true,
              degraded: false,
              providerSlot: cached.providerSlot,
              model: cached.model,
              payload: cached.analysisPayload,
              createdAt: cached.createdAt.toISOString(),
            }
          : null,
        valuation: sym === 'GENERAL' || sym === 'MACRO' ? null : (valMap.get(sym) ?? null),
        reactions: computeNewsReactionBreakdown(votes),
        myVote,
        threadPostId: thread?.id ?? null,
        commentsCount: thread?.commentsCount ?? 0,
      },
    });
  }

  const postAuthorIds = Array.from(new Set(posts.map((p) => p.authorId).filter(Boolean)));
  const activeAuthorSubs =
    postAuthorIds.length > 0 && typeof (prisma as any).userSubscription?.findMany === 'function'
      ? await prisma.userSubscription
          .findMany({
            where: {
              userId: { in: postAuthorIds },
              status: 'ACTIVE',
              currentPeriodEnd: { gt: new Date() },
            },
            select: { userId: true, planCode: true },
          })
          .catch(() => [])
      : [];
  const postAuthorPlanMap = new Map(activeAuthorSubs.map((s) => [s.userId, s.planCode]));

  for (const post of posts) {
    const primarySym = post.taggedSymbols[0]?.toUpperCase();
    unified.push({
      kind: 'POST',
      sortTs: post.createdAt.getTime(),
      data: {
        id: post.id,
        authorId: post.authorId,
        authorName:
          post.author?.displayName || (post.authorId.includes('ai') ? 'AI Intelligence Bot' : 'Nhà đầu tư'),
        authorIsAi: post.authorId.includes('ai'),
        authorPlanCode: postAuthorPlanMap.get(post.authorId) ?? 'FREE',
        content: post.content,
        taggedSymbols: post.taggedSymbols,
        stanceTag: post.stanceTag,
        primaryValuation: primarySym ? valMap.get(primarySym) ?? null : null,
        likesCount: post.likesCount || post._count?.reactions || 0,
        commentsCount: post.commentsCount || post._count?.comments || 0,
        likedByMe: likedPostSet.has(post.id),
        createdAt: post.createdAt.toISOString(),
      },
    });
  }

  unified.sort((a, b) => b.sortTs - a.sortTs);

  return {
    items: unified.map(({ kind, data }) => ({ kind, data })),
    scope,
    category,
    offset,
    nextOffset: offset + pageDocs.length,
    hasMore,
    asOfDayIct: getCurrentDayIct(),
  };
}
