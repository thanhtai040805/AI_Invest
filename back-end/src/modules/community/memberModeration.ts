/**
 * Pure 0-token Member Post Moderation, Duplicate Guard Hash,
 * Regex Financial Claim Extractor, Deterministic Claim Verdict Engine,
 * and Smart Composer Numeric Hint Helper.
 */

import crypto from 'node:crypto';
import prisma from '../../config/database';
import { ratioDecimalToPct } from './communityEngagement.service';
import { formatVnDecimal } from './ai/factsPacket';
import { parseFlexibleNumber } from './ai/verifier';

export type ClaimMetricKey =
  | 'PE'
  | 'PB'
  | 'ROE'
  | 'ROA'
  | 'GROSS_MARGIN'
  | 'NET_MARGIN'
  | 'REVENUE_YOY'
  | 'EARNINGS_YOY'
  | 'DIVIDEND_YIELD'
  | 'DEBT_EQUITY';

export type ClaimVerdictCode = 'MATCH' | 'NEAR' | 'MISMATCH' | 'STALE' | 'NO_DATA';

export interface ExtractedMemberClaim {
  ticker: string;
  metric: ClaimMetricKey;
  value: number;
  unit: string;
  period?: string | null;
  quote: string;
}

export interface TickerDbMetrics {
  symbol: string;
  ratioDate: string | null;
  pe: number | null;
  pb: number | null;
  roe: number | null;
  roa: number | null;
  grossMargin: number | null;
  netMargin: number | null;
  revenueYoy: number | null;
  earningsYoy: number | null;
  debtEquity: number | null;
  dividendYield: number | null;
}

export interface EvaluatedClaimVerdict {
  id: `C${number}`;
  ticker: string;
  metric: ClaimMetricKey;
  metricLabel: string;
  claimedValue: number;
  claimedDisplay: string;
  systemValue: number | null;
  systemDisplay: string | null;
  systemPeriod: string | null;
  verdict: ClaimVerdictCode;
  quote: string;
}

export interface ModerationDecision {
  status: 'PUBLISHED' | 'HELD';
  flags: string[];
}

const PUMP_DUMP_PATTERNS: Array<{ code: string; re: RegExp }> = [
  { code: 'PUMP_KEO', re: /(?<![\p{L}\p{N}_])(?:kèo\s+(?:thơm|ngon|chắc|vip|nội bộ)|phím hàng|lái kéo|đội lái)(?![\p{L}\p{N}_])/iu },
  { code: 'ROOM_VIP', re: /(?<![\p{L}\p{N}_])(?:room\s*vip|nhóm\s*vip|group\s*vip|vào\s*room|vào\s*nhóm\s*kín)(?![\p{L}\p{N}_])/iu },
  { code: 'GUARANTEED_RETURN', re: /(?<![\p{L}\p{N}_])(?:(?:x2|x3|x5|x10)\s*tài\s*khoản|cam\s*kết\s*lãi|bao\s*lãi|lãi\s*chắc\s*chắn)(?![\p{L}\p{N}_])/iu },
  { code: 'EXTERNAL_INVITE_LINK', re: /(?:zalo\.me|t\.me|telegram\.me|bit\.ly)\/\S+/i },
  { code: 'PHONE_SOLICITATION', re: /(?:zalo|lh|liên hệ|ib|inbox|sđt|hotline)[\s:.-]*(?:\+84|0)[35789](?:[\s.-]?\d){8}\b/i },
];

const PURE_REQUEST_PATTERNS: RegExp[] = [
  /(?:phân tích|soi|đánh giá|nhận định|xem)\s+(?:giúp|hộ|cho)\s+(?:mình|tôi|em|nhé|với)/i,
  /(?:có nên mua|nên mua hay bán|nên giữ không|vào giá nào|mục tiêu bao nhiêu)/i,
];

export const METRIC_LABELS_VI: Record<ClaimMetricKey, { label: string; unit: string; digits: number }> = {
  PE: { label: 'P/E', unit: 'x', digits: 1 },
  PB: { label: 'P/B', unit: 'x', digits: 2 },
  ROE: { label: 'ROE', unit: '%', digits: 1 },
  ROA: { label: 'ROA', unit: '%', digits: 1 },
  GROSS_MARGIN: { label: 'Biên gộp', unit: '%', digits: 1 },
  NET_MARGIN: { label: 'Biên ròng', unit: '%', digits: 1 },
  REVENUE_YOY: { label: 'Doanh thu YoY', unit: '%', digits: 1 },
  EARNINGS_YOY: { label: 'LNST YoY', unit: '%', digits: 1 },
  DIVIDEND_YIELD: { label: 'Tỉ suất cổ tức', unit: '%', digits: 1 },
  DEBT_EQUITY: { label: 'D/E', unit: 'x', digits: 2 },
};

/**
 * 0-token moderation gate: holds pump-and-dump, room VIP, or Zalo/Telegram solicitation
 * posts for admin review without burning LLM tokens.
 */
export function moderateMemberPost(content: string): ModerationDecision {
  const clean = (content || '').trim();
  const flags: string[] = [];
  for (const rule of PUMP_DUMP_PATTERNS) {
    if (rule.re.test(clean)) {
      flags.push(rule.code);
    }
  }
  return {
    status: flags.length > 0 ? 'HELD' : 'PUBLISHED',
    flags,
  };
}

export function computePostDuplicateHash(userId: string, content: string): string {
  const normalized = content
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  return crypto
    .createHash('sha256')
    .update(`${userId}::${normalized}`)
    .digest('hex')
    .slice(0, 24);
}

const REGEX_CLAIM_SPECS: Array<{
  metric: ClaimMetricKey;
  re: RegExp;
  defaultUnit: string;
}> = [
  { metric: 'PE', re: /\bp\s*\/\s*e\b[^0-9+-]{0,18}([+-]?\d+(?:[.,]\d+)?)\s*(x|lần)?/gi, defaultUnit: 'x' },
  { metric: 'PB', re: /\bp\s*\/\s*b\b[^0-9+-]{0,18}([+-]?\d+(?:[.,]\d+)?)\s*(x|lần)?/gi, defaultUnit: 'x' },
  { metric: 'ROE', re: /\broe\b[^0-9+-]{0,18}([+-]?\d+(?:[.,]\d+)?)\s*%/gi, defaultUnit: '%' },
  { metric: 'ROA', re: /\broa\b[^0-9+-]{0,18}([+-]?\d+(?:[.,]\d+)?)\s*%/gi, defaultUnit: '%' },
  { metric: 'GROSS_MARGIN', re: /biên\s+(?:lợi nhuận\s+)?gộp[^0-9+-]{0,18}([+-]?\d+(?:[.,]\d+)?)\s*%/gi, defaultUnit: '%' },
  { metric: 'NET_MARGIN', re: /biên\s+(?:lợi nhuận\s+)?ròng[^0-9+-]{0,18}([+-]?\d+(?:[.,]\d+)?)\s*%/gi, defaultUnit: '%' },
  { metric: 'EARNINGS_YOY', re: /(?:lnst|lợi nhuận(?:\s+sau thuế)?)[^0-9+-]{0,24}(?:tăng|giảm|yoy|đạt)[^0-9+-]{0,10}([+-]?\d+(?:[.,]\d+)?)\s*%/gi, defaultUnit: '%' },
  { metric: 'REVENUE_YOY', re: /doanh thu[^0-9+-]{0,24}(?:tăng|giảm|yoy|đạt)[^0-9+-]{0,10}([+-]?\d+(?:[.,]\d+)?)\s*%/gi, defaultUnit: '%' },
  { metric: 'DEBT_EQUITY', re: /(?<![\p{L}\p{N}_])(?:d\s*\/\s*e|nợ\s*\/\s*vốn chủ)(?![\p{L}\p{N}_])[^0-9+-]{0,16}([+-]?\d+(?:[.,]\d+)?)\s*(x|lần)?/giu, defaultUnit: 'x' },
  { metric: 'DIVIDEND_YIELD', re: /(?:tỉ suất|tỷ suất|lợi suất)\s+cổ tức[^0-9+-]{0,16}([+-]?\d+(?:[.,]\d+)?)\s*%/gi, defaultUnit: '%' },
];

function detectNearestTicker(content: string, matchIdx: number, fallbackTicker: string): string {
  const before = content.slice(Math.max(0, matchIdx - 80), matchIdx);
  const tickerMatches = Array.from(before.matchAll(/\$([A-Z0-9]{2,6})\b/gi));
  if (tickerMatches.length > 0) {
    return tickerMatches[tickerMatches.length - 1][1].toUpperCase();
  }
  return fallbackTicker.toUpperCase();
}

function detectNearbyPeriod(content: string, matchIdx: number): string | null {
  const window = content.slice(Math.max(0, matchIdx - 40), Math.min(content.length, matchIdx + 60));
  const m = window.match(/(?:q|quý\s*)([1-4])\s*[/.-]?\s*(20\d{2})|năm\s*(20\d{2})/i);
  if (!m) return null;
  if (m[1] && m[2]) return `Q${m[1]}/${m[2]}`;
  if (m[3]) return m[3];
  return null;
}

/**
 * Pure 0-token regex extractor for verifiable financial claims in a member post.
 */
export function extractMemberClaimsRegex(
  content: string,
  taggedSymbols: string[],
  maxClaims = 3,
): ExtractedMemberClaim[] {
  const primaryTicker = taggedSymbols[0]?.toUpperCase();
  if (!primaryTicker) return [];

  const found: ExtractedMemberClaim[] = [];
  const seenKey = new Set<string>();

  for (const spec of REGEX_CLAIM_SPECS) {
    spec.re.lastIndex = 0;
    for (const m of content.matchAll(spec.re)) {
      const idx = m.index ?? 0;
      const rawNum = m[1];
      let val = parseFlexibleNumber(rawNum);
      if (val === null) continue;

      // Capture negative sign if prose says "giảm 12%"
      if (/\bgiảm\b/i.test(m[0]) && val > 0) {
        val = -val;
      }

      const ticker = detectNearestTicker(content, idx, primaryTicker);
      const dedupeKey = `${ticker}:${spec.metric}`;
      if (seenKey.has(dedupeKey)) continue;
      seenKey.add(dedupeKey);

      found.push({
        ticker,
        metric: spec.metric,
        value: val,
        unit: m[2] || spec.defaultUnit,
        period: detectNearbyPeriod(content, idx),
        quote: m[0].trim().slice(0, 80),
      });
      if (found.length >= maxClaims) return found;
    }
  }

  return found;
}

/**
 * Anti-leakage guard (Section A): returns true when a member post is purely asking
 * AI to analyze a stock without providing verifiable claims/arguments of its own.
 */
export function isPureAnalysisRequest(content: string, extractedClaims: ExtractedMemberClaim[]): boolean {
  if (extractedClaims.length > 0) return false;
  const clean = (content || '').trim();
  if (clean.length < 240 && PURE_REQUEST_PATTERNS.some((re) => re.test(clean))) {
    return true;
  }
  return false;
}

function lookupSystemMetric(db: TickerDbMetrics | undefined, metric: ClaimMetricKey): number | null {
  if (!db) return null;
  switch (metric) {
    case 'PE':
      return db.pe;
    case 'PB':
      return db.pb;
    case 'ROE':
      return db.roe;
    case 'ROA':
      return db.roa;
    case 'GROSS_MARGIN':
      return db.grossMargin;
    case 'NET_MARGIN':
      return db.netMargin;
    case 'REVENUE_YOY':
      return db.revenueYoy;
    case 'EARNINGS_YOY':
      return db.earningsYoy;
    case 'DEBT_EQUITY':
      return db.debtEquity;
    case 'DIVIDEND_YIELD':
      return db.dividendYield;
    default:
      return null;
  }
}

function isPeriodOlderThan(claimedPeriod: string | null | undefined, systemRatioDate: string | null): boolean {
  if (!claimedPeriod || !systemRatioDate) return false;
  const sysYear = parseInt(systemRatioDate.slice(0, 4), 10);
  const sysMonth = parseInt(systemRatioDate.slice(5, 7), 10);
  const sysQuarter = Math.ceil(sysMonth / 3);

  const qMatch = claimedPeriod.match(/^Q([1-4])\/(20\d{2})$/i);
  if (qMatch) {
    const cQ = parseInt(qMatch[1], 10);
    const cY = parseInt(qMatch[2], 10);
    return cY < sysYear || (cY === sysYear && cQ < sysQuarter);
  }
  const yMatch = claimedPeriod.match(/^(20\d{2})$/);
  if (yMatch) {
    return parseInt(yMatch[1], 10) < sysYear;
  }
  return false;
}

/**
 * Pure 0-token Claim Verdict Evaluator (Section B5):
 * MATCH (<=10%) | NEAR (10-25%) | MISMATCH (>25% or sign flip) | STALE | NO_DATA
 */
export function evaluateClaimVerdicts(
  claims: ExtractedMemberClaim[],
  metricsBySymbol: Map<string, TickerDbMetrics>,
): EvaluatedClaimVerdict[] {
  return claims.map((c, idx) => {
    const id: `C${number}` = `C${idx + 1}`;
    const meta = METRIC_LABELS_VI[c.metric];
    const db = metricsBySymbol.get(c.ticker.toUpperCase());
    const sysVal = lookupSystemMetric(db, c.metric);
    const claimedDisplay = `${formatVnDecimal(c.value, meta.digits)}${meta.unit}`;

    if (sysVal === null || !Number.isFinite(sysVal)) {
      return {
        id,
        ticker: c.ticker,
        metric: c.metric,
        metricLabel: meta.label,
        claimedValue: c.value,
        claimedDisplay,
        systemValue: null,
        systemDisplay: null,
        systemPeriod: db?.ratioDate ?? null,
        verdict: 'NO_DATA',
        quote: c.quote,
      };
    }

    const systemDisplay = `${formatVnDecimal(sysVal, meta.digits)}${meta.unit}`;
    const stale = isPeriodOlderThan(c.period, db?.ratioDate ?? null);

    let verdict: ClaimVerdictCode;
    const signFlip = (c.value > 0 && sysVal < 0) || (c.value < 0 && sysVal > 0);
    if (signFlip) {
      verdict = 'MISMATCH';
    } else {
      const denom = Math.max(Math.abs(sysVal), 0.1);
      const relDiff = Math.abs(c.value - sysVal) / denom;
      if (relDiff <= 0.1) {
        verdict = stale ? 'STALE' : 'MATCH';
      } else if (relDiff <= 0.25) {
        verdict = stale ? 'STALE' : 'NEAR';
      } else {
        verdict = 'MISMATCH';
      }
    }

    return {
      id,
      ticker: c.ticker,
      metric: c.metric,
      metricLabel: meta.label,
      claimedValue: c.value,
      claimedDisplay,
      systemValue: Number(sysVal.toFixed(meta.digits)),
      systemDisplay,
      systemPeriod: db?.ratioDate ?? null,
      verdict,
      quote: c.quote,
    };
  });
}

export async function loadTickerDbMetrics(symbols: string[]): Promise<Map<string, TickerDbMetrics>> {
  const cleanSyms = Array.from(
    new Set(symbols.map((s) => s.trim().toUpperCase()).filter((s) => s && s !== 'GENERAL' && s !== 'MACRO')),
  );
  const map = new Map<string, TickerDbMetrics>();
  if (cleanSyms.length === 0) return map;

  const rows = await prisma.$queryRaw<
    Array<{
      symbol: string;
      ratio_date: Date | null;
      pe: number | null;
      pb: number | null;
      roe: number | null;
      roa: number | null;
      gross_margin: number | null;
      net_margin: number | null;
      yoy_revenue_growth: number | null;
      yoy_earnings_growth: number | null;
      debt_equity: number | null;
    }>
  >`
    SELECT DISTINCT ON (symbol)
      symbol, ratio_date, pe, pb, roe, roa, gross_margin, net_margin,
      yoy_revenue_growth, yoy_earnings_growth, debt_equity
    FROM financial_ratios
    WHERE symbol = ANY(${cleanSyms}::text[]) AND frequency = 'quarterly'
    ORDER BY symbol, ratio_date DESC
  `.catch(() => []);

  const toNum = (v: unknown) => {
    if (v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  for (const r of rows) {
    map.set(r.symbol.toUpperCase(), {
      symbol: r.symbol.toUpperCase(),
      ratioDate: r.ratio_date ? new Date(r.ratio_date).toISOString().slice(0, 10) : null,
      pe: toNum(r.pe),
      pb: toNum(r.pb),
      roe: ratioDecimalToPct(toNum(r.roe)),
      roa: ratioDecimalToPct(toNum(r.roa)),
      grossMargin: ratioDecimalToPct(toNum(r.gross_margin)),
      netMargin: ratioDecimalToPct(toNum(r.net_margin)),
      revenueYoy: ratioDecimalToPct(toNum(r.yoy_revenue_growth)),
      earningsYoy: ratioDecimalToPct(toNum(r.yoy_earnings_growth)),
      debtEquity: toNum(r.debt_equity),
      dividendYield: null,
    });
  }

  return map;
}

export interface ComposerHintItem {
  ticker: string;
  metric: ClaimMetricKey;
  metricLabel: string;
  claimedDisplay: string;
  systemDisplay: string;
  systemPeriod: string | null;
  message: string;
}

/**
 * 0-token Composer Numeric Hint API helper: flags gentle non-blocking hints
 * whenever user-typed numbers diverge >25% from latest DB financial ratios.
 */
export async function computeComposerNumericHints(
  text: string,
  explicitSymbol?: string | null,
): Promise<{ hints: ComposerHintItem[]; detectedSymbols: string[] }> {
  const mentioned = Array.from(
    new Set(Array.from((text || '').matchAll(/\$([A-Z0-9]{2,6})\b/gi), (m) => m[1].toUpperCase())),
  );
  if (explicitSymbol && !mentioned.includes(explicitSymbol.toUpperCase())) {
    mentioned.unshift(explicitSymbol.toUpperCase());
  }
  if (mentioned.length === 0) return { hints: [], detectedSymbols: [] };

  const claims = extractMemberClaimsRegex(text, mentioned, 5);
  if (claims.length === 0) return { hints: [], detectedSymbols: mentioned };

  const metricsMap = await loadTickerDbMetrics(claims.map((c) => c.ticker));
  const verdicts = evaluateClaimVerdicts(claims, metricsMap);

  const hints: ComposerHintItem[] = verdicts
    .filter((v) => v.verdict === 'MISMATCH' && v.systemDisplay)
    .map((v) => ({
      ticker: v.ticker,
      metric: v.metric,
      metricLabel: v.metricLabel,
      claimedDisplay: v.claimedDisplay,
      systemDisplay: v.systemDisplay!,
      systemPeriod: v.systemPeriod,
      message: `Dữ liệu hệ thống cho $${v.ticker}: ${v.metricLabel} ${v.systemDisplay}${v.systemPeriod ? ` (${v.systemPeriod})` : ''} (bài đang ghi ${v.claimedDisplay}).`,
    }));

  return { hints, detectedSymbols: mentioned };
}
