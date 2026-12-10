/**
 * F2: Pure 0-token multi-level news clustering:
 * - L1: Cross-source event deduplication (cosine TF >= 0.55 within 36h on shared ticker/macro)
 * - L2: Ticker event timeline (>= 2 L1 stories for same corporate symbol within 72h)
 * - L3: Sector theme (>= 3 distinct tickers in same industry sharing event_type within 5 days)
 */

import crypto from 'node:crypto';

export interface TriageDocForClustering {
  id: number;
  symbol: string;
  industry?: string | null;
  title: string;
  source: string;
  publishedAt: Date;
  bodyLength: number;
  eventType: string;
  scope: string;
  materiality: 'HIGH' | 'MEDIUM' | 'LOW';
  direction: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL';
  magnitude: number;
  surprise: number;
  discussability: number;
  retailRelevance: number;
  evidenceStrength: 'HIGH' | 'MEDIUM' | 'LOW';
  why?: string | null;
}

export type ClusteredStoryType = 'EVENT' | 'TICKER_TIMELINE' | 'SECTOR_THEME';

export interface ClusteredStory {
  clusterKey: string;
  storyType: ClusteredStoryType;
  symbols: string[];
  industry: string | null;
  headline: string;
  primaryDocId: number;
  docIds: number[];
  sourceCount: number;
  primarySource: string;
  publishedAt: Date;
  eventType: string;
  scope: string;
  materiality: 'HIGH' | 'MEDIUM' | 'LOW';
  direction: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL';
  magnitude: number;
  surprise: number;
  discussability: number;
  retailRelevance: number;
  evidenceStrength: 'HIGH' | 'MEDIUM' | 'LOW';
  why: string | null;
  timelineBonus: number;
}

const VI_STOPWORDS = new Set([
  'cua', 'va', 'cho', 'cac', 'mot', 'nhung', 'nam', 'ngay', 'thang', 've', 'tu', 'trong',
  'sau', 'voi', 'tai', 'se', 'da', 'dang', 'duoc', 'co', 'khong', 'nhu', 'nay', 'khi',
  'den', 'tren', 'duoi', 'qua', 'theo', 'viec', 'thong', 'bao', 'cong', 'bo', 'ty', 'cp',
  'co', 'phieu', 'chung', 'khoan', 'thi', 'truong', 'viet', 'nam', 'the', 'la', 'gi',
  'hay', 'nhieu', 'moi', 'nhat', 'them', 'hon', 'vao', 'ra', 'len', 'xuong', 'bi', 'do',
]);

const SOURCE_PRIORITY: Record<string, number> = {
  vneconomy: 3,
  vietstock: 3,
  vnexpress: 2.5,
  cafef: 2,
};

export function normalizeTitleTokens(title: string): string[] {
  const stripped = (title || '')
    .replace(/^[A-Z0-9]{2,6}\s*:\s*/i, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ');

  return stripped
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !VI_STOPWORDS.has(tok));
}

export function buildTfVector(tokens: string[]): Map<string, number> {
  const vec = new Map<string, number>();
  for (const tok of tokens) {
    vec.set(tok, (vec.get(tok) ?? 0) + 1);
  }
  return vec;
}

export function cosineSimilarity(vecA: Map<string, number>, vecB: Map<string, number>): number {
  if (vecA.size === 0 || vecB.size === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [k, v] of vecA.entries()) {
    normA += v * v;
    const b = vecB.get(k);
    if (b !== undefined) dot += v * b;
  }
  for (const v of vecB.values()) {
    normB += v * v;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

export function makeStableClusterKey(prefix: string, symbols: string[], tokens: string[]): string {
  const symPart = (symbols.length > 0 ? symbols.slice().sort().join('_') : 'MACRO').slice(0, 32);
  const topTokens = Array.from(new Set(tokens)).sort().slice(0, 6).join('-');
  const hash = crypto
    .createHash('sha1')
    .update(`${prefix}:${symPart}:${topTokens}`)
    .digest('hex')
    .slice(0, 12);
  return `${prefix}:${symPart}:${hash}`.slice(0, 160);
}

function isMacroSymbol(sym: string): boolean {
  const u = (sym || '').trim().toUpperCase();
  return !u || u === 'GENERAL' || u === 'MACRO';
}

function choosePrimaryDoc(docs: TriageDocForClustering[]): TriageDocForClustering {
  return docs.slice().sort((a, b) => {
    const bodyDiff = (b.bodyLength >= 600 ? 1 : 0) - (a.bodyLength >= 600 ? 1 : 0);
    if (bodyDiff !== 0) return bodyDiff;
    const srcDiff =
      (SOURCE_PRIORITY[b.source.toLowerCase()] ?? 1) - (SOURCE_PRIORITY[a.source.toLowerCase()] ?? 1);
    if (srcDiff !== 0) return srcDiff;
    if (b.bodyLength !== a.bodyLength) return b.bodyLength - a.bodyLength;
    return b.publishedAt.getTime() - a.publishedAt.getTime();
  })[0];
}

function maxMateriality(
  a: 'HIGH' | 'MEDIUM' | 'LOW',
  b: 'HIGH' | 'MEDIUM' | 'LOW',
): 'HIGH' | 'MEDIUM' | 'LOW' {
  const rank = { HIGH: 3, MEDIUM: 2, LOW: 1 };
  return rank[a] >= rank[b] ? a : b;
}

/**
 * L1: Deduplicate cross-source articles covering the same event within 36h.
 */
export function clusterL1CrossSource(
  docs: TriageDocForClustering[],
  options: { similarityThreshold?: number; windowHours?: number } = {},
): ClusteredStory[] {
  const threshold = options.similarityThreshold ?? 0.55;
  const windowMs = (options.windowHours ?? 36) * 60 * 60 * 1000;

  const sorted = docs.slice().sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
  const clusters: Array<{
    docs: TriageDocForClustering[];
    repTokens: string[];
    repVec: Map<string, number>;
    symbol: string;
    latestTs: number;
  }> = [];

  for (const doc of sorted) {
    const tokens = normalizeTitleTokens(doc.title);
    const vec = buildTfVector(tokens);
    const docSym = (doc.symbol || 'GENERAL').trim().toUpperCase();
    const docTs = doc.publishedAt.getTime();

    let matchedCluster: (typeof clusters)[number] | null = null;
    for (const cl of clusters) {
      const sameScope =
        (isMacroSymbol(docSym) && isMacroSymbol(cl.symbol)) ||
        (!isMacroSymbol(docSym) && docSym === cl.symbol);
      if (!sameScope) continue;
      if (Math.abs(cl.latestTs - docTs) > windowMs) continue;
      if (cosineSimilarity(vec, cl.repVec) >= threshold) {
        matchedCluster = cl;
        break;
      }
    }

    if (matchedCluster) {
      matchedCluster.docs.push(doc);
      if (docTs > matchedCluster.latestTs) matchedCluster.latestTs = docTs;
    } else {
      clusters.push({
        docs: [doc],
        repTokens: tokens,
        repVec: vec,
        symbol: docSym,
        latestTs: docTs,
      });
    }
  }

  return clusters.map((cl) => {
    const primary = choosePrimaryDoc(cl.docs);
    const uniqueSources = new Set(cl.docs.map((d) => d.source.toLowerCase()));
    const symbols = Array.from(
      new Set(
        cl.docs
          .map((d) => (d.symbol || '').trim().toUpperCase())
          .filter((s) => !isMacroSymbol(s)),
      ),
    );
    const latestDate = new Date(Math.max(...cl.docs.map((d) => d.publishedAt.getTime())));
    let materiality = primary.materiality;
    let magnitude = primary.magnitude;
    let surprise = primary.surprise;
    let discussability = primary.discussability;
    let retailRelevance = primary.retailRelevance;
    for (const d of cl.docs) {
      materiality = maxMateriality(materiality, d.materiality);
      magnitude = Math.max(magnitude, d.magnitude);
      surprise = Math.max(surprise, d.surprise);
      discussability = Math.max(discussability, d.discussability);
      retailRelevance = Math.max(retailRelevance, d.retailRelevance);
    }

    return {
      clusterKey: makeStableClusterKey('ev', symbols, cl.repTokens),
      storyType: 'EVENT',
      symbols,
      industry: primary.industry ?? null,
      headline: primary.title,
      primaryDocId: primary.id,
      docIds: cl.docs.map((d) => d.id),
      sourceCount: Math.max(1, uniqueSources.size),
      primarySource: primary.source,
      publishedAt: latestDate,
      eventType: primary.eventType,
      scope: primary.scope,
      materiality,
      direction: primary.direction,
      magnitude,
      surprise,
      discussability,
      retailRelevance,
      evidenceStrength: primary.evidenceStrength,
      why: primary.why ?? null,
      timelineBonus: 0,
    };
  });
}

/**
 * L2: Group >= 2 distinct L1 stories for the same corporate ticker within 72h
 * into a single TICKER_TIMELINE story (+0.05*(n-1) score bonus, capped at +0.15).
 */
export function buildL2TickerTimelines(
  l1Stories: ClusteredStory[],
  options: { windowHours?: number } = {},
): ClusteredStory[] {
  const windowMs = (options.windowHours ?? 72) * 60 * 60 * 1000;
  const bySymbol = new Map<string, ClusteredStory[]>();
  const macroOrMulti: ClusteredStory[] = [];

  for (const s of l1Stories) {
    if (s.symbols.length === 1) {
      const sym = s.symbols[0];
      const list = bySymbol.get(sym) ?? [];
      list.push(s);
      bySymbol.set(sym, list);
    } else {
      macroOrMulti.push(s);
    }
  }

  const out: ClusteredStory[] = [...macroOrMulti];
  for (const [sym, list] of bySymbol.entries()) {
    list.sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
    const newestTs = list[0].publishedAt.getTime();
    const recent = list.filter((s) => newestTs - s.publishedAt.getTime() <= windowMs);
    const older = list.filter((s) => newestTs - s.publishedAt.getTime() > windowMs);

    if (recent.length >= 2) {
      const lead = recent[0];
      const docIds = Array.from(new Set(recent.flatMap((s) => s.docIds)));
      const bonus = Math.min(0.15, 0.05 * (recent.length - 1));
      out.push({
        ...lead,
        clusterKey: makeStableClusterKey('tl', [sym], normalizeTitleTokens(lead.headline)),
        storyType: 'TICKER_TIMELINE',
        headline: `Dòng sự kiện $${sym}: ${lead.headline}`,
        docIds,
        sourceCount: Math.max(...recent.map((s) => s.sourceCount), recent.length),
        materiality: recent.reduce<'HIGH' | 'MEDIUM' | 'LOW'>(
          (acc, s) => maxMateriality(acc, s.materiality),
          lead.materiality,
        ),
        magnitude: Math.max(...recent.map((s) => s.magnitude)),
        surprise: Math.max(...recent.map((s) => s.surprise)),
        discussability: Math.max(...recent.map((s) => s.discussability)),
        retailRelevance: Math.max(...recent.map((s) => s.retailRelevance)),
        timelineBonus: Number(bonus.toFixed(3)),
      });
    } else {
      out.push(...recent);
    }
    out.push(...older);
  }

  return out;
}

/**
 * L3: Detect sector-wide themes when >= 3 distinct tickers in the same industry
 * share the same eventType within 5 days.
 */
export function buildL3SectorThemes(
  stories: ClusteredStory[],
  options: { minTickers?: number; windowDays?: number } = {},
): ClusteredStory[] {
  const minTickers = options.minTickers ?? 3;
  const windowMs = (options.windowDays ?? 5) * 24 * 60 * 60 * 1000;
  const groups = new Map<string, ClusteredStory[]>();

  for (const s of stories) {
    if (!s.industry || s.symbols.length === 0 || !s.eventType || s.eventType === 'OTHER') continue;
    const key = `${s.industry}::${s.eventType}`;
    const list = groups.get(key) ?? [];
    list.push(s);
    groups.set(key, list);
  }

  const themes: ClusteredStory[] = [];
  for (const [, list] of groups.entries()) {
    list.sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime());
    const newestTs = list[0].publishedAt.getTime();
    const inWindow = list.filter((s) => newestTs - s.publishedAt.getTime() <= windowMs);
    const distinctSymbols = Array.from(new Set(inWindow.flatMap((s) => s.symbols)));
    if (distinctSymbols.length < minTickers) continue;

    const lead = inWindow[0];
    const docIds = Array.from(new Set(inWindow.flatMap((s) => s.docIds)));
    themes.push({
      clusterKey: makeStableClusterKey('sec', distinctSymbols.slice(0, 5), [
        lead.industry || 'sector',
        lead.eventType,
      ]),
      storyType: 'SECTOR_THEME',
      symbols: distinctSymbols.slice(0, 6),
      industry: lead.industry,
      headline: `Xu hướng ngành ${lead.industry}: ${distinctSymbols.length} doanh nghiệp cùng có diễn biến ${lead.eventType}`,
      primaryDocId: lead.primaryDocId,
      docIds,
      sourceCount: docIds.length,
      primarySource: lead.primarySource,
      publishedAt: lead.publishedAt,
      eventType: lead.eventType,
      scope: 'SECTOR',
      materiality: inWindow.reduce<'HIGH' | 'MEDIUM' | 'LOW'>(
        (acc, s) => maxMateriality(acc, s.materiality),
        lead.materiality,
      ),
      direction: lead.direction,
      magnitude: Math.max(...inWindow.map((s) => s.magnitude)),
      surprise: Math.max(...inWindow.map((s) => s.surprise)),
      discussability: Math.min(1, Math.max(...inWindow.map((s) => s.discussability)) + 0.1),
      retailRelevance: Math.max(...inWindow.map((s) => s.retailRelevance)),
      evidenceStrength: lead.evidenceStrength,
      why: `Chủ đề ngành ${lead.industry} trên ${distinctSymbols.slice(0, 5).join(', ')}.`,
      timelineBonus: 0.08,
    });
  }

  return themes;
}
