/**
 * Pure 0-token story ranking formula, diversity gate, and AI post format decision tree.
 * Scoring and format choice are strictly owned by deterministic code — never delegated to LLM.
 */

import type { AiPostFormat } from './ai/prompts/analyst.v1';
import type { ClusteredStory } from './storyClustering';

export interface StoryMarketSignals {
  /** Absolute 1-day return percentage (e.g. 3.4 for ±3.4%). */
  absReturn1dPct?: number | null;
  /** Latest session volume / 20-day average volume ratio (e.g. 2.1). */
  volumeSpikeRatio?: number | null;
  /** Number of users tracking any symbol in this story via watchlists. */
  watcherCount?: number;
}

export interface ScoredStory extends ClusteredStory {
  score: number;
  scoreBreakdown: {
    freshness: number;
    credibility: number;
    materiality: number;
    magnitude: number;
    surprise: number;
    discussability: number;
    marketSignal: number;
    audience: number;
  };
}

const SOURCE_CREDIBILITY: Record<string, number> = {
  vneconomy: 1.0,
  vietstock: 1.0,
  vnexpress: 0.95,
  cafef: 0.92,
};

function materialityWeight(level: 'HIGH' | 'MEDIUM' | 'LOW'): number {
  if (level === 'HIGH') return 1.0;
  if (level === 'MEDIUM') return 0.6;
  return 0.2;
}

export function computeFreshness(ageHours: number, halfLifeHours = 10): number {
  const safeAge = Math.max(0, ageHours);
  return Math.pow(0.5, safeAge / halfLifeHours);
}

export function computeStoryScore(
  story: ClusteredStory,
  signals: StoryMarketSignals = {},
  nowMs: number = Date.now(),
): ScoredStory {
  const ageHours = Math.max(0, (nowMs - story.publishedAt.getTime()) / (60 * 60 * 1000));
  const freshness = computeFreshness(ageHours, 10);
  const baseCred = SOURCE_CREDIBILITY[story.primarySource.toLowerCase()] ?? 0.85;
  const credibility = Math.min(1.0, baseCred + (story.sourceCount >= 2 ? 0.06 : 0));

  const materiality = materialityWeight(story.materiality);
  const magnitude = Math.min(1, Math.max(0, story.magnitude / 5));
  const surprise = Math.min(1, Math.max(0, story.surprise));
  const discussability = Math.min(1, Math.max(0, story.discussability));

  const retPart =
    signals.absReturn1dPct != null && Number.isFinite(signals.absReturn1dPct)
      ? Math.min(1, Math.abs(signals.absReturn1dPct) / 7)
      : 0;
  const volPart =
    signals.volumeSpikeRatio != null && Number.isFinite(signals.volumeSpikeRatio)
      ? Math.min(1, Math.max(0, (signals.volumeSpikeRatio - 1) / 2))
      : 0;
  const marketSignal = Math.min(1, 0.6 * retPart + 0.4 * volPart);

  const watchPart = Math.min(1, Math.log1p(Math.max(0, signals.watcherCount ?? 0)) / Math.log1p(50));
  const retailPart = Math.min(1, Math.max(0, story.retailRelevance));
  const audience = Math.min(1, 0.45 * watchPart + 0.55 * retailPart);

  const core =
    0.28 * materiality +
    0.18 * magnitude +
    0.12 * surprise +
    0.17 * discussability +
    0.10 * marketSignal +
    0.15 * audience;

  const rawScore = freshness * credibility * core + (story.timelineBonus || 0);
  const score = Number(Math.min(1, Math.max(0, rawScore)).toFixed(4));

  return {
    ...story,
    score,
    scoreBreakdown: {
      freshness: Number(freshness.toFixed(3)),
      credibility: Number(credibility.toFixed(3)),
      materiality,
      magnitude: Number(magnitude.toFixed(3)),
      surprise: Number(surprise.toFixed(3)),
      discussability: Number(discussability.toFixed(3)),
      marketSignal: Number(marketSignal.toFixed(3)),
      audience: Number(audience.toFixed(3)),
    },
  };
}

export interface DiversitySelectionOptions {
  minScore?: number;
  maxPerTicker?: number;
  maxPerIndustry?: number;
  maxTotal?: number;
  alreadyUsedTickers?: Set<string>;
  alreadyUsedIndustries?: Map<string, number>;
}

export function selectStoriesWithDiversity(
  scored: ScoredStory[],
  options: DiversitySelectionOptions = {},
): ScoredStory[] {
  const minScore = options.minScore ?? 0.55;
  const maxPerTicker = options.maxPerTicker ?? 1;
  const maxPerIndustry = options.maxPerIndustry ?? 2;
  const maxTotal = options.maxTotal ?? 5;

  const tickerCounts = new Map<string, number>();
  for (const sym of options.alreadyUsedTickers ?? []) {
    tickerCounts.set(sym.toUpperCase(), 1);
  }
  const industryCounts = new Map<string, number>(options.alreadyUsedIndustries ?? []);

  const ordered = scored
    .filter((s) => s.score >= minScore)
    .slice()
    .sort((a, b) => b.score - a.score);

  const selected: ScoredStory[] = [];
  for (const story of ordered) {
    if (selected.length >= maxTotal) break;

    const primarySym = story.symbols[0]?.toUpperCase();
    if (primarySym && (tickerCounts.get(primarySym) ?? 0) >= maxPerTicker) continue;

    if (story.industry && (industryCounts.get(story.industry) ?? 0) >= maxPerIndustry) continue;

    selected.push(story);
    if (primarySym) tickerCounts.set(primarySym, (tickerCounts.get(primarySym) ?? 0) + 1);
    if (story.industry) industryCounts.set(story.industry, (industryCounts.get(story.industry) ?? 0) + 1);
  }

  return selected;
}

export interface FormatDecisionContext {
  story: Pick<ClusteredStory, 'storyType' | 'eventType' | 'scope' | 'direction' | 'discussability'>;
  hasRiskFlag: boolean;
  quarterlyRatioCount: number;
  /** True when community votes exist and no single option exceeds 55%. */
  votesSplit?: boolean;
  lastPublishedFormat?: AiPostFormat | null;
  counterViewCountToday?: number;
  forceSessionBrief?: boolean;
}

export interface FormatDecision {
  format: AiPostFormat;
  centralQuestion: string;
}

const FORMAT_CENTRAL_QUESTIONS: Record<AiPostFormat, string> = {
  RISK_CHECK: 'Câu chuyện bên ngoài đang ồn ào tích cực, nhưng liệu có đủ che lấp vết nứt chất lượng lợi nhuận hay đòn bẩy trên BCTC không?',
  BCTC_QUICK_READ: 'Động cơ thật đứng sau con số kết quả kinh doanh này là lõi bền vững hay yếu tố nhất thời, và điểm yếu nào ít người để ý?',
  COUNTER_VIEW: 'Cú twist ngược dòng mạnh nhất trước tâm lý đám đông hiện tại là gì, và chỉ tiêu nào kỳ tới sẽ phân định đúng sai?',
  MACRO_LINK: 'Câu chuyện vĩ mô/dòng tiền lớn này thực sự chảy về nhóm doanh nghiệp nào và có điểm nghẽn nào đang bị bỏ sót?',
  SECTOR_THEME: 'Trong hiệu ứng domino cùng ngành, doanh nghiệp nào thực sự nắm lợi thế cơ bản thay vì chỉ chạy theo sóng tâm lý?',
  PLOT_TWIST_TIMELINE: 'Xâu chuỗi các diễn biến nối tiếp gần đây cạnh BCTC, chuyện gì thực sự đang xảy ra bên trong doanh nghiệp này?',
  QUESTION_OF_DAY: 'Hai phe nhà đầu tư đang tranh cãi gay gắt nhất điều gì xung quanh câu chuyện này, và đâu là phép thử quyết định?',
  SESSION_BRIEF: 'Đâu là nghịch lý hoặc dòng tiền bất thường đáng mổ xẻ nhất trong ngày khi đặt cạnh dữ liệu cơ bản?',
};

/**
 * Section III.2 deterministic format decision table with anti-repetition guards.
 */
export function decidePostFormat(ctx: FormatDecisionContext): FormatDecision {
  if (ctx.forceSessionBrief) {
    return { format: 'SESSION_BRIEF', centralQuestion: FORMAT_CENTRAL_QUESTIONS.SESSION_BRIEF };
  }

  const orderedCandidates: AiPostFormat[] = [];

  if (ctx.story.storyType === 'TICKER_TIMELINE') {
    orderedCandidates.push('PLOT_TWIST_TIMELINE');
  }
  if (ctx.hasRiskFlag && ctx.story.direction === 'POSITIVE') {
    orderedCandidates.push('RISK_CHECK');
  }
  if (
    (ctx.story.eventType === 'EARNINGS' || ctx.story.eventType === 'GUIDANCE') &&
    ctx.quarterlyRatioCount >= 4
  ) {
    orderedCandidates.push('BCTC_QUICK_READ');
  }
  if (
    (ctx.story.discussability >= 0.7 || ctx.votesSplit) &&
    (ctx.counterViewCountToday ?? 0) < 2
  ) {
    orderedCandidates.push('COUNTER_VIEW');
  }
  if (ctx.story.scope === 'MACRO' || ctx.story.scope === 'GLOBAL') {
    orderedCandidates.push('MACRO_LINK');
  }
  if (ctx.story.storyType === 'SECTOR_THEME') {
    orderedCandidates.push('SECTOR_THEME');
  }
  orderedCandidates.push('QUESTION_OF_DAY');

  // Avoid repeating the exact same format twice in a row when an alternative fits
  const picked =
    orderedCandidates.find((fmt) => fmt !== ctx.lastPublishedFormat) ?? orderedCandidates[0];

  return {
    format: picked,
    centralQuestion: FORMAT_CENTRAL_QUESTIONS[picked],
  };
}
