/**
 * F5: AI Member Data-Check Reply Service (Q7 = YES, Q8/Q11 Anti-Leakage).
 *
 * Triggered 30 minutes after a member publishes a post (deferred to 07:30 ICT if overnight).
 * Strictly checks code-computed eligibility, verifies claims against PostgreSQL via
 * deterministic Claim Verdicts, generates a calm <= 95-word reply, verifies with 0-token
 * code Verifier + non-judgmental tone + verdict consistency checks, and either saves a
 * shadow draft in Redis (TTL 7d) or creates a real bot Comment (live mode).
 */

import prisma from '../../config/database';
import { config } from '../../config';
import { redisService } from '../../services/redis.service';
import {
  xkiroCommunityLlmService,
  type XkiroCommunityLlmService,
} from '../../services/xkiroCommunityLlm.service';
import {
  createFactsBuilder,
  formatVnDecimal,
  formatVnSignedPct,
  type FactItem,
} from './ai/factsPacket';
import { communityClaimExtractPromptV1 } from './ai/prompts/claimExtract.v1';
import { communityReplyPromptV1 } from './ai/prompts/reply.v1';
import { notificationsService } from '../notifications/notifications.service';
import { communityTokenBudget, getIctDayKey, type CommunityTokenBudget } from './ai/tokenBudget';
import { stripFactTagsForDisplay, verifyAiText } from './ai/verifier';
import { getIctClock } from './cadence';
import {
  evaluateClaimVerdicts,
  extractMemberClaimsRegex,
  isPureAnalysisRequest,
  loadTickerDbMetrics,
  type EvaluatedClaimVerdict,
  type ExtractedMemberClaim,
  type TickerDbMetrics,
} from './memberModeration';

const MAX_AUTHOR_REPLIES_PER_DAY = 1;
const MAX_GLOBAL_REPLIES_PER_DAY = 20;
const MIN_POST_LENGTH_CHARS = 120;
const MIN_ACCOUNT_AGE_HOURS = 24;
const SHADOW_REPLY_TTL_SEC = 7 * 24 * 60 * 60;

export interface ReplyEligibilityContext {
  status: string;
  allowAiReply: boolean;
  authorIsBot: boolean;
  humanCommentsCount: number;
  contentLength: number;
  validSymbolsCount: number;
  authorAccountAgeHours: number;
  authorRepliesToday: number;
  globalRepliesToday: number;
  now: Date;
}

export interface ReplyEligibilityResult {
  eligible: boolean;
  reason: string;
}

/**
 * Pure 0-token eligibility gate (Section B5).
 */
export function checkReplyEligibility(ctx: ReplyEligibilityContext): ReplyEligibilityResult {
  if (ctx.status !== 'PUBLISHED') return { eligible: false, reason: 'POST_NOT_PUBLISHED' };
  if (!ctx.allowAiReply) return { eligible: false, reason: 'AUTHOR_DISABLED_AI_REPLY' };
  if (ctx.authorIsBot) return { eligible: false, reason: 'BOT_AUTHOR' };
  if (ctx.humanCommentsCount > 0) return { eligible: false, reason: 'HUMAN_ALREADY_REPLIED' };
  if (ctx.contentLength < MIN_POST_LENGTH_CHARS) return { eligible: false, reason: 'POST_TOO_SHORT' };
  if (ctx.validSymbolsCount < 1) return { eligible: false, reason: 'NO_VALID_SYMBOL' };
  if (ctx.authorAccountAgeHours < MIN_ACCOUNT_AGE_HOURS) {
    return { eligible: false, reason: 'AUTHOR_ACCOUNT_TOO_NEW' };
  }
  if (ctx.authorRepliesToday >= MAX_AUTHOR_REPLIES_PER_DAY) {
    return { eligible: false, reason: 'AUTHOR_DAILY_CAP' };
  }
  if (ctx.globalRepliesToday >= MAX_GLOBAL_REPLIES_PER_DAY) {
    return { eligible: false, reason: 'GLOBAL_DAILY_CAP' };
  }
  const clock = getIctClock(ctx.now);
  if (clock.hour < 7 || clock.hour >= 22) {
    return { eligible: false, reason: 'QUIET_HOURS_ICT' };
  }
  return { eligible: true, reason: 'ELIGIBLE' };
}

/**
 * Computes BullMQ delay in ms: 30 minutes during daytime ICT; if firing time falls in
 * 22:00..07:00 ICT quiet hours, defers cleanly to 07:30 ICT next morning.
 */
export function computeReplyDelayMs(now: Date = new Date()): number {
  const baseDelayMs = 30 * 60 * 1000;
  const target = new Date(now.getTime() + baseDelayMs);
  const clock = getIctClock(target);

  if (clock.hour >= 7 && clock.hour < 22) {
    return baseDelayMs;
  }

  // Defer to 07:30 ICT
  const targetMinutes = 7 * 60 + 30;
  let addMinutes: number;
  if (clock.hour >= 22) {
    addMinutes = 24 * 60 - clock.totalMinutes + targetMinutes;
  } else {
    addMinutes = targetMinutes - clock.totalMinutes;
  }
  return baseDelayMs + Math.max(1, addMinutes) * 60 * 1000;
}

function buildCompactFactsFromMetrics(
  metricsMap: Map<string, TickerDbMetrics>,
  excludeClaimed: Set<string> = new Set(),
): FactItem[] {
  const fb = createFactsBuilder();
  const skip = (sym: string, metric: string) => excludeClaimed.has(`${sym.toUpperCase()}:${metric}`);
  for (const [sym, m] of metricsMap.entries()) {
    const period = m.ratioDate || 'gần nhất';
    if (m.pe !== null && !skip(sym, 'PE')) {
      fb.add({
        label: `P/E ${sym}`,
        numericValue: Number(m.pe.toFixed(1)),
        displayValue: `${formatVnDecimal(m.pe, 1)}x`,
        source: `financial_ratios ${period}`,
      });
    }
    if (m.pb !== null && !skip(sym, 'PB')) {
      fb.add({
        label: `P/B ${sym}`,
        numericValue: Number(m.pb.toFixed(2)),
        displayValue: `${formatVnDecimal(m.pb, 2)}x`,
        source: `financial_ratios ${period}`,
      });
    }
    if (m.roe !== null && !skip(sym, 'ROE')) {
      fb.add({
        label: `ROE ${sym}`,
        numericValue: Number(m.roe.toFixed(1)),
        displayValue: `${formatVnDecimal(m.roe, 1)}%`,
        source: `financial_ratios ${period}`,
      });
    }
    if (m.grossMargin !== null && !skip(sym, 'GROSS_MARGIN')) {
      fb.add({
        label: `Biên gộp ${sym}`,
        numericValue: Number(m.grossMargin.toFixed(1)),
        displayValue: `${formatVnDecimal(m.grossMargin, 1)}%`,
        source: `financial_ratios ${period}`,
      });
    }
    if (m.revenueYoy !== null && !skip(sym, 'REVENUE_YOY')) {
      fb.add({
        label: `Doanh thu YoY ${sym}`,
        numericValue: Number(m.revenueYoy.toFixed(1)),
        displayValue: formatVnSignedPct(m.revenueYoy, 1),
        source: `financial_ratios ${period}`,
      });
    }
    if (m.earningsYoy !== null && !skip(sym, 'EARNINGS_YOY')) {
      fb.add({
        label: `LNST YoY ${sym}`,
        numericValue: Number(m.earningsYoy.toFixed(1)),
        displayValue: formatVnSignedPct(m.earningsYoy, 1),
        source: `financial_ratios ${period}`,
      });
    }
    if (m.debtEquity !== null && !skip(sym, 'DEBT_EQUITY')) {
      fb.add({
        label: `D/E ${sym}`,
        numericValue: Number(m.debtEquity.toFixed(2)),
        displayValue: `${formatVnDecimal(m.debtEquity, 2)}x`,
        source: `financial_ratios ${period}`,
      });
    }
    if (fb.build().length >= 10) break;
  }
  return fb.build().slice(0, 10);
}

export interface GeneratedMemberReplyResult {
  ok: boolean;
  status: 'POSTED' | 'SHADOW_SAVED' | 'SKIPPED';
  reason: string;
  commentId?: string;
  displayContent?: string;
  verdicts?: EvaluatedClaimVerdict[];
  tokensUsed: number;
}

/**
 * Pure-seam core reply generator (takes pre-loaded post data + DB metrics so Layer 2
 * seam tests can exercise the real claim extraction -> verdicts -> writer -> verifier path).
 */
export async function generateVerifiedMemberReply(params: {
  postContent: string;
  validSymbols: string[];
  metricsMap: Map<string, TickerDbMetrics>;
  llmService?: XkiroCommunityLlmService;
}): Promise<{
  ok: boolean;
  reason: string;
  displayContent?: string;
  verdicts: EvaluatedClaimVerdict[];
  factsUsed?: string[];
  tokensUsed: number;
  model?: string;
}> {
  const llm = params.llmService ?? xkiroCommunityLlmService;
  let tokensUsed = 0;

  // Step 1: Regex claim extraction first; LLM fallback ONLY when >= 400 chars & 0 regex hits
  let claims: ExtractedMemberClaim[] = extractMemberClaimsRegex(
    params.postContent,
    params.validSymbols,
    3,
  );

  if (claims.length === 0 && params.postContent.trim().length >= 400) {
    const extRes = await llm.completeJson({
      route: communityClaimExtractPromptV1.route,
      budgetPurpose: 'ai_reply',
      system: communityClaimExtractPromptV1.system,
      user: communityClaimExtractPromptV1.buildUser({
        symbols: params.validSymbols,
        postContent: params.postContent,
      }),
      schema: communityClaimExtractPromptV1.schema,
      maxTokens: communityClaimExtractPromptV1.maxTokens,
      temperature: communityClaimExtractPromptV1.temperature,
      ticker: params.validSymbols[0],
    });
    if (extRes.ok) {
      tokensUsed += extRes.usage.promptTokens + extRes.usage.completionTokens;
      const allowedSet = new Set(params.validSymbols.map((s) => s.toUpperCase()));
      claims = extRes.data.claims
        .filter((c) => allowedSet.has(c.ticker.toUpperCase()))
        .map((c) => ({
          ticker: c.ticker.toUpperCase(),
          metric: c.metric,
          value: c.value,
          unit: c.unit || '',
          period: c.period ?? null,
          quote: c.quote,
        }));
    }
  }

  // Anti-leakage: no verifiable claim OR pure prompt request -> skip reply cleanly
  if (claims.length === 0 || isPureAnalysisRequest(params.postContent, claims)) {
    return {
      ok: false,
      reason: 'NO_VERIFIABLE_CLAIMS',
      verdicts: [],
      tokensUsed,
    };
  }

  // Step 2: Deterministic code verdicts
  const verdicts = evaluateClaimVerdicts(claims, params.metricsMap);
  const verdictsTable = verdicts
    .map(
      (v) =>
        `${v.id} | ${v.ticker} | ${v.metricLabel} | bài: ${v.claimedDisplay} | hệ thống: ${v.systemDisplay ?? 'chưa có dữ liệu'}${v.systemPeriod ? ` (${v.systemPeriod})` : ''} | ${v.verdict}`,
    )
    .join('\n');

  const claimedKeys = new Set(verdicts.map((v) => `${v.ticker.toUpperCase()}:${v.metric}`));
  const facts = buildCompactFactsFromMetrics(params.metricsMap, claimedKeys);
  const factsTable =
    facts.length > 0
      ? facts.map((f) => `${f.id} | ${f.label} | ${f.displayValue} | ${f.source}`).join('\n')
      : '(Không có dữ kiện bổ sung)';

  // Step 3 & 4: Reply Writer + Code Verifier (max 1 retry)
  let revisionFeedback: string[] | undefined;
  let lastFailCode = 'UNKNOWN';

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await llm.completeJson({
      route: communityReplyPromptV1.route,
      budgetPurpose: 'ai_reply',
      system: communityReplyPromptV1.system,
      user: communityReplyPromptV1.buildUser({
        verdictsTable,
        factsTable,
        postContent: params.postContent,
        revisionFeedback,
      }),
      schema: communityReplyPromptV1.schema,
      maxTokens: communityReplyPromptV1.maxTokens,
      temperature: attempt === 0 ? communityReplyPromptV1.temperature : 0.2,
      ticker: params.validSymbols[0],
    });

    if (!res.ok) {
      return { ok: false, reason: `REPLY_${res.reason}`, verdicts, tokensUsed };
    }
    tokensUsed += res.usage.promptTokens + res.usage.completionTokens;

    const combined = [
      res.data.acknowledge,
      res.data.data_check,
      res.data.counterpoint,
      res.data.question,
    ]
      .map((s) => s.trim())
      .filter(Boolean)
      .join(' ');

    const ver = verifyAiText(combined, {
      facts,
      claims: verdicts.map((v) => ({
        id: v.id,
        numericValue: v.claimedValue,
        systemValue: v.systemValue,
        verdict: v.verdict,
      })),
      allowedSymbols: params.validSymbols,
      minWords: 20,
      maxWords: 135,
      requireSingleClosingQuestion: true,
      checkJudgmentalTone: true,
      dataCheckText: res.data.data_check,
    });

    if (ver.ok) {
      return {
        ok: true,
        reason: 'PASS',
        displayContent: stripFactTagsForDisplay(combined),
        verdicts,
        factsUsed: ver.factsUsed,
        tokensUsed,
        model: res.model,
      };
    }

    lastFailCode = ver.failures[0]?.code ?? 'UNKNOWN';
    if (attempt === 0) {
      revisionFeedback = ver.failures.map((f) => `[${f.code}] ${f.detail}`);
    }
  }

  return {
    ok: false,
    reason: `VERIFICATION_FAILED:${lastFailCode}`,
    verdicts,
    tokensUsed,
  };
}

export async function runMemberDataCheckReply(
  postId: string,
  options: {
    now?: Date;
    modeOverride?: 'off' | 'shadow' | 'live';
    llmService?: XkiroCommunityLlmService;
    tokenBudget?: CommunityTokenBudget;
  } = {},
): Promise<GeneratedMemberReplyResult> {
  const mode = options.modeOverride ?? config.communityDesk.replyMode;
  if (mode === 'off') {
    return { ok: false, status: 'SKIPPED', reason: 'MODE_OFF', tokensUsed: 0 };
  }

  const now = options.now ?? new Date();
  const dayIct = getIctDayKey(now);
  const budget = options.tokenBudget ?? communityTokenBudget;

  const post = await prisma.post.findUnique({
    where: { id: postId },
    include: {
      author: { select: { id: true, email: true, role: true, createdAt: true } },
      comments: { select: { id: true, authorId: true } },
    },
  });
  if (!post) {
    return { ok: false, status: 'SKIPPED', reason: 'POST_NOT_FOUND', tokensUsed: 0 };
  }

  const meta = ((post.metadata as Record<string, unknown> | null) ?? {}) as Record<string, unknown>;
  const allowAiReply = meta.allowAiReply !== false;
  const authorIsBot =
    post.author.email.toLowerCase() === config.communityDesk.botEmail.toLowerCase() ||
    post.author.role.toUpperCase() === 'BOT';

  // Filter taggedSymbols against real listed stocks
  const listed =
    post.taggedSymbols.length > 0
      ? await prisma.stock.findMany({
          where: { symbol: { in: post.taggedSymbols.map((s) => s.toUpperCase()) } },
          select: { symbol: true },
        })
      : [];
  const validSymbols = listed.map((s) => s.symbol.toUpperCase());

  const authorKey = `community:ai:reply:author:${dayIct}:${post.authorId}`;
  const globalKey = `community:ai:reply:global:${dayIct}`;
  let authorRepliesToday = 0;
  let globalRepliesToday = 0;
  if (redisService.isConnected()) {
    const [aRaw, gRaw] = await Promise.all([
      redisService.getClient().get(authorKey).catch(() => null),
      redisService.getClient().get(globalKey).catch(() => null),
    ]);
    authorRepliesToday = Number(aRaw ?? 0) || 0;
    globalRepliesToday = Number(gRaw ?? 0) || 0;
  }

  const accountAgeHours = (now.getTime() - post.author.createdAt.getTime()) / (60 * 60 * 1000);
  const elig = checkReplyEligibility({
    status: post.status,
    allowAiReply,
    authorIsBot,
    humanCommentsCount: post.comments.length,
    contentLength: post.content.trim().length,
    validSymbolsCount: validSymbols.length,
    authorAccountAgeHours: accountAgeHours,
    authorRepliesToday,
    globalRepliesToday,
    now,
  });

  if (!elig.eligible) {
    await budget.recordCounter('ai_reply', 'skip', elig.reason);
    return { ok: false, status: 'SKIPPED', reason: elig.reason, tokensUsed: 0 };
  }

  const metricsMap = await loadTickerDbMetrics(validSymbols);
  const gen = await generateVerifiedMemberReply({
    postContent: post.content,
    validSymbols,
    metricsMap,
    llmService: options.llmService ?? xkiroCommunityLlmService,
  });

  if (!gen.ok || !gen.displayContent) {
    await budget.recordCounter('ai_reply', 'skip', gen.reason);
    // Pure questions / claim-less posts get routed to tab "Cần góc nhìn" for real members
    if (gen.reason === 'NO_VERIFIABLE_CLAIMS') {
      await prisma.post
        .update({
          where: { id: post.id },
          data: { metadata: { ...meta, needsView: true } as unknown as object },
        })
        .catch(() => {});
    }
    return {
      ok: false,
      status: 'SKIPPED',
      reason: gen.reason,
      verdicts: gen.verdicts,
      tokensUsed: gen.tokensUsed,
    };
  }

  if (mode === 'shadow') {
    if (redisService.isConnected()) {
      await redisService
        .getClient()
        .set(
          `community:ai:reply:shadow:${post.id}`,
          JSON.stringify({
            postId: post.id,
            displayContent: gen.displayContent,
            verdicts: gen.verdicts,
            createdAt: now.toISOString(),
          }),
          'EX',
          SHADOW_REPLY_TTL_SEC,
        )
        .catch(() => {});
    }
    return {
      ok: true,
      status: 'SHADOW_SAVED',
      reason: 'SHADOW_MODE',
      displayContent: gen.displayContent,
      verdicts: gen.verdicts,
      tokensUsed: gen.tokensUsed,
    };
  }

  // Live mode: create real bot Comment + attach verdict badge strip onto post.metadata.aiReply
  let bot = await prisma.user.findUnique({
    where: { email: config.communityDesk.botEmail },
    select: { id: true },
  });
  if (!bot) {
    bot = await prisma.user.create({
      data: {
        email: config.communityDesk.botEmail,
        passwordHash: '!bot-account-login-disabled!',
        displayName: config.communityDesk.botDisplayName,
        role: 'BOT',
        status: 'ACTIVE',
      },
      select: { id: true },
    });
  }

  const created = await prisma.$transaction(async (tx) => {
    const fresh = await tx.post.findUnique({
      where: { id: post.id },
      select: { id: true, status: true, metadata: true, _count: { select: { comments: true } } },
    });
    if (!fresh || fresh.status !== 'PUBLISHED' || fresh._count.comments > 0) {
      return null;
    }
    const freshMeta = ((fresh.metadata as Record<string, unknown> | null) ?? {}) as Record<string, unknown>;
    if (freshMeta.allowAiReply === false) return null;

    const comment = await tx.comment.create({
      data: {
        postId: post.id,
        authorId: bot!.id,
        content: gen.displayContent!,
      },
    });
    await tx.post.update({
      where: { id: post.id },
      data: {
        commentsCount: { increment: 1 },
        metadata: {
          ...freshMeta,
          aiReply: {
            commentId: comment.id,
            verdicts: gen.verdicts,
            factsUsed: gen.factsUsed ?? [],
            promptVersion: communityReplyPromptV1.promptTag,
            model: gen.model ?? null,
            hiddenByAuthor: false,
            createdAt: now.toISOString(),
          },
        } as unknown as object,
      },
    });
    return comment;
  });

  if (!created) {
    return {
      ok: false,
      status: 'SKIPPED',
      reason: 'POST_CHANGED_DURING_GENERATION',
      verdicts: gen.verdicts,
      tokensUsed: gen.tokensUsed,
    };
  }

  if (redisService.isConnected()) {
    const client = redisService.getClient();
    await Promise.all([
      client.incr(authorKey).then(() => client.expire(authorKey, 48 * 3600)),
      client.incr(globalKey).then(() => client.expire(globalKey, 48 * 3600)),
    ]).catch(() => {});
  }

  console.log(`[CommunityDesk] ai_reply posted postId=${post.id} commentId=${created.id} tokens=${gen.tokensUsed}`);

  if (post.authorId) {
    notificationsService.notifyAsync({
      userId: post.authorId,
      category: 'COMMUNITY',
      type: 'AI_REPLY',
      title: 'AIInvest Research đã phản hồi luận điểm của bạn',
      body: (gen.displayContent || '').trim().slice(0, 160),
      link: `/community?post=${encodeURIComponent(post.id)}`,
      symbol: validSymbols[0] ?? null,
      dedupeKey: `ai_reply:${created.id}`,
    });
  }

  return {
    ok: true,
    status: 'POSTED',
    reason: 'LIVE_POSTED',
    commentId: created.id,
    displayContent: gen.displayContent,
    verdicts: gen.verdicts,
    tokensUsed: gen.tokensUsed,
  };
}
