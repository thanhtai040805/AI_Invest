/**
 * Community Editorial Desk Orchestrator:
 * - runStoryRankingPass(): builds L1 -> L2 -> L3 clusters from triaged CANDIDATE docs,
 *   computes deterministic scores, applies diversity gate, and upserts community_stories.
 * - runEditorialPublishPass(): enforces cadence, builds 0-token quantitative Evidence Packet,
 *   picks format, runs 5-stage verified AI writer, and writes DRAFT (shadow) or PUBLISHED (live) Posts.
 * - runDigestPublishPass(): runs L4 structured digest (Insider / Dividend / Foreign Flow).
 */

import prisma from '../../config/database';
import { config } from '../../config';
import {
  xkiroCommunityLlmService,
  type XkiroCommunityLlmService,
} from '../../services/xkiroCommunityLlm.service';
import { getIctDayKey } from './ai/tokenBudget';
import type { AiPostFormat } from './ai/prompts/analyst.v1';
import type { DigestKind } from './ai/prompts/digestIntro.v1';
import { generateVerifiedAiPost } from './aiPostWriter';
import { extractEditorialCoverImage } from './communityStream.service';
import { evaluateCadence } from './cadence';
import { generateVerifiedDigestPost, queryDigestTableFromDb } from './digestGenerator.service';
import { buildStoryEvidencePacket } from './evidence/evidenceBuilder';
import {
  buildL2TickerTimelines,
  buildL3SectorThemes,
  clusterL1CrossSource,
  type ClusteredStory,
  type TriageDocForClustering,
} from './storyClustering';
import {
  computeStoryScore,
  decidePostFormat,
  selectStoriesWithDiversity,
  type ScoredStory,
  type StoryMarketSignals,
} from './storyRanker';

export interface RankingPassSummary {
  dayIct: string;
  triagedDocsLoaded: number;
  clusteredCount: number;
  selectedCount: number;
  upsertedIds: string[];
  topStories: Array<{ id: string; headline: string; symbols: string[]; storyType: string; score: number }>;
}

export interface PublishPassSummary {
  mode: 'off' | 'shadow' | 'live';
  cadenceReason: string;
  attempted: number;
  published: number;
  drafted: number;
  skipped: number;
  tokensUsed: number;
  outcomes: Array<{
    storyId: string;
    headline: string;
    status: 'PUBLISHED' | 'DRAFT' | 'SKIPPED';
    format?: string;
    postId?: string;
    skipReason?: string;
    displayContent?: string;
    criticAvg?: number | null;
  }>;
}

async function ensureResearchBotUser(): Promise<{ id: string; displayName: string }> {
  const email = config.communityDesk.botEmail;
  const displayName = config.communityDesk.botDisplayName;

  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true, displayName: true },
  });
  if (existing) {
    if (existing.displayName !== displayName) {
      await prisma.user
        .update({ where: { id: existing.id }, data: { displayName } })
        .catch(() => {});
    }
    return { id: existing.id, displayName };
  }

  const created = await prisma.user.create({
    data: {
      email,
      passwordHash: '!bot-account-login-disabled!',
      displayName,
      role: 'BOT',
      status: 'ACTIVE',
    },
    select: { id: true, displayName: true },
  });
  return { id: created.id, displayName: created.displayName || displayName };
}

function parseTriageMeta(raw: unknown): {
  scope?: string;
  discussability?: number;
  retail_relevance?: number;
  why?: string;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  return {
    scope: typeof obj.scope === 'string' ? obj.scope : undefined,
    discussability: typeof obj.discussability === 'number' ? obj.discussability : undefined,
    retail_relevance: typeof obj.retail_relevance === 'number' ? obj.retail_relevance : undefined,
    why: typeof obj.why === 'string' ? obj.why : undefined,
  };
}

export async function runStoryRankingPass(
  options: { lookbackHours?: number; minScore?: number; now?: Date } = {},
): Promise<RankingPassSummary> {
  const now = options.now ?? new Date();
  const dayIct = getIctDayKey(now);
  const lookbackMs = (options.lookbackHours ?? 72) * 60 * 60 * 1000;
  const cutoff = new Date(now.getTime() - lookbackMs);

  const [docs, stocks, watchlists] = await Promise.all([
    prisma.knowledge_documents.findMany({
      where: {
        doc_type: { in: ['news', 'analyst_report'] },
        triaged_at: { not: null },
        published_date: { gte: cutoff },
        OR: [{ community_tier: 'CANDIDATE' }, { community_tier: null }],
      },
      orderBy: [{ published_date: 'desc' }, { id: 'desc' }],
      take: 150,
      select: {
        id: true,
        symbol: true,
        title: true,
        source: true,
        published_date: true,
        article_content: true,
        event_type: true,
        materiality: true,
        direction: true,
        magnitude: true,
        surprise_score: true,
        evidence_strength: true,
        affected_entities: true,
        ai_summary: true,
      },
    }),
    prisma.stock.findMany({ select: { symbol: true, industry: true } }),
    prisma.watchlist.findMany({ select: { symbols: true } }).catch(() => []),
  ]);

  const industryBySymbol = new Map(stocks.map((s) => [s.symbol.toUpperCase(), s.industry]));
  const watcherCounts = new Map<string, number>();
  for (const wl of watchlists) {
    for (const sym of wl.symbols ?? []) {
      const u = sym.toUpperCase();
      watcherCounts.set(u, (watcherCounts.get(u) ?? 0) + 1);
    }
  }

  const clusteringInputs: TriageDocForClustering[] = docs.map((d) => {
    const sym = (d.symbol || 'GENERAL').trim().toUpperCase();
    const meta = parseTriageMeta(d.affected_entities);
    const mat = (d.materiality || 'LOW').toUpperCase();
    const dir = (d.direction || 'NEUTRAL').toUpperCase();
    const evStr = (d.evidence_strength || 'MEDIUM').toUpperCase();
    return {
      id: d.id,
      symbol: sym,
      industry: industryBySymbol.get(sym) ?? null,
      title: d.title,
      source: d.source || 'cafef',
      publishedAt: d.published_date ?? now,
      bodyLength: (d.article_content || '').length,
      eventType: d.event_type || 'OTHER',
      scope: meta.scope ?? (sym === 'GENERAL' || sym === 'MACRO' ? 'MACRO' : 'COMPANY'),
      materiality: mat === 'HIGH' || mat === 'MEDIUM' ? mat : 'LOW',
      direction: dir === 'POSITIVE' || dir === 'NEGATIVE' ? dir : 'NEUTRAL',
      magnitude: d.magnitude ?? 2,
      surprise: d.surprise_score ?? 0.3,
      discussability: meta.discussability ?? 0.45,
      retailRelevance: meta.retail_relevance ?? 0.5,
      evidenceStrength: evStr === 'HIGH' || evStr === 'LOW' ? evStr : 'MEDIUM',
      why: meta.why ?? d.ai_summary ?? null,
    };
  });

  const l1 = clusterL1CrossSource(clusteringInputs);
  const l2 = buildL2TickerTimelines(l1);
  const l3 = buildL3SectorThemes(l1);
  const allClusters: ClusteredStory[] = [...l2, ...l3];

  // Hydrate latest 1-day return & volume spike for corporate story symbols
  const targetSymbols = Array.from(
    new Set(allClusters.flatMap((c) => c.symbols).filter((s) => s && s !== 'GENERAL' && s !== 'MACRO')),
  );
  const signalMap = new Map<string, StoryMarketSignals>();
  if (targetSymbols.length > 0) {
    const latestMetrics = await prisma.$queryRaw<
      Array<{ ticker: string; ret1d_pct: number | null; vol_spike: number | null }>
    >`
      WITH ranked AS (
        SELECT ticker, close_adj, volume_total, adtv20_continuous,
               ROW_NUMBER() OVER (PARTITION BY ticker ORDER BY date DESC) AS rn
        FROM market_data_daily
        WHERE ticker = ANY(${targetSymbols}::text[])
      )
      SELECT r1.ticker,
             CASE WHEN r2.close_adj > 0 THEN ((r1.close_adj - r2.close_adj) / r2.close_adj) * 100 ELSE NULL END AS ret1d_pct,
             CASE WHEN r1.adtv20_continuous > 0 THEN r1.volume_total / r1.adtv20_continuous ELSE NULL END AS vol_spike
      FROM ranked r1
      LEFT JOIN ranked r2 ON r1.ticker = r2.ticker AND r2.rn = 2
      WHERE r1.rn = 1
    `.catch(() => []);

    for (const m of latestMetrics) {
      signalMap.set(m.ticker.toUpperCase(), {
        absReturn1dPct: m.ret1d_pct != null ? Math.abs(Number(m.ret1d_pct)) : null,
        volumeSpikeRatio: m.vol_spike != null ? Number(m.vol_spike) : null,
        watcherCount: watcherCounts.get(m.ticker.toUpperCase()) ?? 0,
      });
    }
  }

  const scored: ScoredStory[] = allClusters.map((story) => {
    const primarySym = story.symbols[0]?.toUpperCase();
    const sig: StoryMarketSignals = primarySym
      ? signalMap.get(primarySym) ?? { watcherCount: watcherCounts.get(primarySym) ?? 0 }
      : { watcherCount: 0 };
    return computeStoryScore(story, sig, now.getTime());
  });

  const selected = selectStoriesWithDiversity(scored, {
    minScore: options.minScore ?? 0.5,
    maxPerTicker: 1,
    maxPerIndustry: 2,
    maxTotal: 10,
  });
  const selectedKeys = new Set(selected.map((s) => s.clusterKey));

  const upserted: Array<{ id: string; headline: string; symbols: string[]; storyType: string; score: number }> = [];

  for (const s of scored) {
    const isSel = selectedKeys.has(s.clusterKey);
    const existing = await prisma.communityStory.findUnique({
      where: { dayIct_clusterKey: { dayIct, clusterKey: s.clusterKey } },
      select: { id: true, status: true },
    });

    // Preserve terminal states (PUBLISHED, DRAFT, SKIPPED) when re-ranking
    const nextStatus =
      existing && ['PUBLISHED', 'DRAFT', 'SKIPPED'].includes(existing.status)
        ? existing.status
        : isSel
          ? 'SELECTED'
          : 'CANDIDATE';

    const triageJson = {
      eventType: s.eventType,
      scope: s.scope,
      materiality: s.materiality,
      direction: s.direction,
      magnitude: s.magnitude,
      surprise: s.surprise,
      discussability: s.discussability,
      retailRelevance: s.retailRelevance,
      evidenceStrength: s.evidenceStrength,
      sourceCount: s.sourceCount,
      primarySource: s.primarySource,
      industry: s.industry,
      publishedAt: s.publishedAt.toISOString(),
      why: s.why,
      scoreBreakdown: s.scoreBreakdown,
    };

    const saved = await prisma.communityStory.upsert({
      where: { dayIct_clusterKey: { dayIct, clusterKey: s.clusterKey } },
      update: {
        headline: s.headline,
        symbols: s.symbols,
        primaryDocId: s.primaryDocId,
        docIds: s.docIds,
        triage: triageJson as unknown as object,
        score: s.score,
        status: nextStatus,
      },
      create: {
        dayIct,
        clusterKey: s.clusterKey,
        storyType: s.storyType,
        symbols: s.symbols,
        headline: s.headline,
        primaryDocId: s.primaryDocId,
        docIds: s.docIds,
        triage: triageJson as unknown as object,
        score: s.score,
        status: nextStatus,
      },
      select: { id: true, headline: true, symbols: true, storyType: true, score: true },
    });
    upserted.push(saved);
  }

  // Expire unselected CANDIDATE and stale unpublished SELECTED stories older than 24h
  await prisma.communityStory
    .updateMany({
      where: {
        status: { in: ['CANDIDATE', 'SELECTED'] },
        postId: null,
        createdAt: { lt: new Date(now.getTime() - 24 * 60 * 60 * 1000) },
      },
      data: { status: 'EXPIRED' },
    })
    .catch(() => {});

  const topStories = upserted.slice().sort((a, b) => b.score - a.score).slice(0, 10);
  console.log(
    `[CommunityDesk] rank day=${dayIct} docs=${docs.length} clusters=${allClusters.length} selected=${selected.length}`,
  );

  return {
    dayIct,
    triagedDocsLoaded: docs.length,
    clusteredCount: allClusters.length,
    selectedCount: selected.length,
    upsertedIds: upserted.map((u) => u.id),
    topStories,
  };
}

export async function runEditorialPublishPass(
  options: {
    now?: Date;
    modeOverride?: 'off' | 'shadow' | 'live';
    bypassCadence?: boolean;
    maxToPublish?: number;
    runCritic?: boolean;
    llmService?: XkiroCommunityLlmService;
  } = {},
): Promise<PublishPassSummary> {
  const mode = options.modeOverride ?? config.communityDesk.postsMode;
  if (mode === 'off') {
    return {
      mode,
      cadenceReason: 'MODE_OFF',
      attempted: 0,
      published: 0,
      drafted: 0,
      skipped: 0,
      tokensUsed: 0,
      outcomes: [],
    };
  }

  const now = options.now ?? new Date();
  const dayIct = getIctDayKey(now);
  const startOfDayUtc = new Date(`${dayIct}T00:00:00+07:00`);

  const [todayPosts, selectedStories, vniRows] = await Promise.all([
    prisma.post.findMany({
      where: {
        postKind: 'AI_BRIEF',
        createdAt: { gte: startOfDayUtc },
        status: { in: ['PUBLISHED', 'DRAFT'] },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, createdAt: true, metadata: true },
    }),
    prisma.communityStory.findMany({
      where: {
        status: 'SELECTED',
        postId: null,
        createdAt: { gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) },
      },
      orderBy: { score: 'desc' },
      take: 8,
    }),
    typeof prisma.$queryRaw === 'function'
      ? prisma
          .$queryRaw<Array<{ close_adj: number | null }>>`
            SELECT close_adj::float8 AS close_adj
            FROM market_data_daily
            WHERE ticker = 'VNINDEX'
            ORDER BY date DESC
            LIMIT 2
          `
          .catch(() => [])
      : Promise.resolve([]),
  ]);

  const vniAbsChangePct =
    vniRows.length >= 2 &&
    vniRows[0]?.close_adj != null &&
    vniRows[1]?.close_adj != null &&
    Number(vniRows[1].close_adj) > 0
      ? Math.abs(((Number(vniRows[0].close_adj) - Number(vniRows[1].close_adj)) / Number(vniRows[1].close_adj)) * 100)
      : null;

  if (selectedStories.length === 0) {
    return {
      mode,
      cadenceReason: 'NO_SELECTED_STORIES',
      attempted: 0,
      published: 0,
      drafted: 0,
      skipped: 0,
      tokensUsed: 0,
      outcomes: [],
    };
  }

  const topStory = selectedStories[0];
  const topTriage = (topStory.triage ?? {}) as Record<string, unknown>;
  const topPubAt =
    typeof topTriage.publishedAt === 'string' ? new Date(topTriage.publishedAt) : topStory.createdAt;
  const topAgeHours = Math.max(0, (now.getTime() - topPubAt.getTime()) / (60 * 60 * 1000));

  const breakingCountToday = todayPosts.filter(
    (p) => ((p.metadata as Record<string, unknown> | null)?.slot as string) === 'BREAKING',
  ).length;
  const counterViewCountToday = todayPosts.filter(
    (p) => ((p.metadata as Record<string, unknown> | null)?.format as string) === 'COUNTER_VIEW',
  ).length;
  const lastFormat =
    ((todayPosts[0]?.metadata as Record<string, unknown> | null)?.format as AiPostFormat) ?? null;

  const cadence = options.bypassCadence
    ? { allow: true, slot: 'POST_SESSION' as const, forceSessionBrief: false, reason: 'MANUAL_OVERRIDE' }
    : evaluateCadence({
        now,
        postsPublishedToday: todayPosts.length,
        breakingPostsToday: breakingCountToday,
        lastAiPostAt: todayPosts[0]?.createdAt ?? null,
        topStoryScore: topStory.score,
        topStoryMateriality:
          (topTriage.materiality as 'HIGH' | 'MEDIUM' | 'LOW' | undefined) ?? 'MEDIUM',
        topStoryAgeHours: topAgeHours,
        vniAbsChangePct,
      });

  if (!cadence.allow) {
    return {
      mode,
      cadenceReason: cadence.reason,
      attempted: 0,
      published: 0,
      drafted: 0,
      skipped: 0,
      tokensUsed: 0,
      outcomes: [],
    };
  }

  const bot = await ensureResearchBotUser();
  const maxToPublish = Math.min(options.maxToPublish ?? 1, selectedStories.length);
  const maxAttempts = Math.min(selectedStories.length, maxToPublish + 2);
  const outcomes: PublishPassSummary['outcomes'] = [];
  let published = 0;
  let drafted = 0;
  let skipped = 0;
  let attemptsCount = 0;
  let tokensUsed = 0;
  let rollingLastFormat: AiPostFormat | null = lastFormat;
  let rollingCounterCount = counterViewCountToday;

  for (const row of selectedStories) {
    if (published + drafted >= maxToPublish || attemptsCount >= maxAttempts) break;
    attemptsCount += 1;
    const tr = (row.triage ?? {}) as Record<string, unknown>;
    const storyObj: ClusteredStory = {
      clusterKey: row.clusterKey,
      storyType: (row.storyType as ClusteredStory['storyType']) || 'EVENT',
      symbols: row.symbols,
      industry: typeof tr.industry === 'string' ? tr.industry : null,
      headline: row.headline,
      primaryDocId: row.primaryDocId ?? 0,
      docIds: row.docIds,
      sourceCount: Number(tr.sourceCount ?? 1),
      primarySource: String(tr.primarySource ?? 'cafef'),
      publishedAt: typeof tr.publishedAt === 'string' ? new Date(tr.publishedAt) : row.createdAt,
      eventType: String(tr.eventType ?? 'OTHER'),
      scope: String(tr.scope ?? 'COMPANY'),
      materiality: (tr.materiality as 'HIGH' | 'MEDIUM' | 'LOW') ?? 'MEDIUM',
      direction: (tr.direction as 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL') ?? 'NEUTRAL',
      magnitude: Number(tr.magnitude ?? 3),
      surprise: Number(tr.surprise ?? 0.4),
      discussability: Number(tr.discussability ?? 0.5),
      retailRelevance: Number(tr.retailRelevance ?? 0.5),
      evidenceStrength: (tr.evidenceStrength as 'HIGH' | 'MEDIUM' | 'LOW') ?? 'MEDIUM',
      why: typeof tr.why === 'string' ? tr.why : null,
      timelineBonus: 0,
    };

    const evidence = await buildStoryEvidencePacket(row.id, storyObj);
    const { format, centralQuestion } = decidePostFormat({
      story: storyObj,
      hasRiskFlag: evidence.hasRiskFlag,
      quarterlyRatioCount: evidence.quarterlyRatioCount,
      votesSplit: evidence.votesSplit,
      lastPublishedFormat: rollingLastFormat,
      counterViewCountToday: rollingCounterCount,
      forceSessionBrief: cadence.forceSessionBrief && published + drafted === 0,
    });

    const gen = await generateVerifiedAiPost(evidence.packet, format, centralQuestion, {
      llmService: options.llmService ?? xkiroCommunityLlmService,
      runCritic: options.runCritic ?? true,
    });
    tokensUsed += gen.tokensUsed;

    if (!gen.ok) {
      console.warn(
        `[CommunityDesk] story_skip id=${row.id} format=${format} reason=${gen.skipReason} headline=${row.headline.slice(0, 70)}`,
      );
      await prisma.communityStory.update({
        where: { id: row.id },
        data: { status: 'SKIPPED', skipReason: gen.skipReason.slice(0, 64) },
      });
      skipped += 1;
      outcomes.push({
        storyId: row.id,
        headline: row.headline,
        status: 'SKIPPED',
        format,
        skipReason: gen.skipReason,
      });
      continue;
    }

    const postStatus: 'PUBLISHED' | 'DRAFT' =
      mode === 'live' && !gen.requiresAdminReview ? 'PUBLISHED' : 'DRAFT';

    // Pull verified non-logo editorial cover photo from primary source doc
    let coverImage: string | null = null;
    if (row.primaryDocId != null) {
      const docRow = await prisma.knowledge_documents
        .findUnique({ where: { id: row.primaryDocId }, select: { article_images: true } })
        .catch(() => null);
      if (docRow) coverImage = extractEditorialCoverImage(docRow.article_images);
    }

    const aiPoll =
      gen.pollOptions.length >= 2
        ? {
            options: gen.pollOptions.map((label, idx) => ({ id: `opt_${idx + 1}`, label })),
            endsAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString(),
          }
        : null;

    const createdPost = await prisma.post.create({
      data: {
        authorId: bot.id,
        content: gen.displayContent,
        taggedSymbols: gen.tickers,
        postKind: 'AI_BRIEF',
        status: postStatus,
        metadata: {
          storyId: row.id,
          quotedDocId: row.primaryDocId,
          hookTitle: gen.hookTitle,
          headline: gen.hookTitle ?? row.headline,
          coverImage,
          poll: aiPoll,
          format: gen.format,
          slot: cadence.slot,
          impactLean: gen.impactLean,
          factsHash: gen.factsHash,
          factsUsed: gen.factsUsed,
          factsPacket: evidence.packet.facts,
          promptVersions: gen.promptVersions,
          model: gen.model,
          providerSlot: gen.providerSlot,
          critic: gen.critic,
          criticAvg: gen.criticAvg,
          revisionsUsed: gen.revisionsUsed,
          tokensUsed: gen.tokensUsed,
          verification: { ok: true },
        } as unknown as object,
      },
      select: { id: true },
    });

    await prisma.communityStory.update({
      where: { id: row.id },
      data: {
        status: postStatus,
        postId: createdPost.id,
        skipReason: null,
      },
    });

    rollingLastFormat = gen.format;
    if (gen.format === 'COUNTER_VIEW') rollingCounterCount += 1;
    if (postStatus === 'PUBLISHED') published += 1;
    else drafted += 1;

    outcomes.push({
      storyId: row.id,
      headline: row.headline,
      status: postStatus,
      format: gen.format,
      postId: createdPost.id,
      displayContent: gen.displayContent,
      criticAvg: gen.criticAvg,
    });
  }

  console.log(
    `[CommunityDesk] publish mode=${mode} slot=${cadence.slot} published=${published} drafted=${drafted} skipped=${skipped} tokens=${tokensUsed}`,
  );

  return {
    mode,
    cadenceReason: cadence.reason,
    attempted: outcomes.length,
    published,
    drafted,
    skipped,
    tokensUsed,
    outcomes,
  };
}

export async function runDigestPublishPass(
  kind: DigestKind,
  options: {
    modeOverride?: 'off' | 'shadow' | 'live';
    lookbackDays?: number;
    allowStaleForEval?: boolean;
    forceRepublishToday?: boolean;
    llmService?: XkiroCommunityLlmService;
  } = {},
): Promise<{
  ok: boolean;
  status: 'PUBLISHED' | 'DRAFT' | 'SKIPPED';
  postId?: string;
  skipReason?: string;
  displayContent?: string;
  tokensUsed: number;
}> {
  const mode = options.modeOverride ?? config.communityDesk.postsMode;
  if (mode === 'off') return { ok: false, status: 'SKIPPED', skipReason: 'MODE_OFF', tokensUsed: 0 };

  const dayIct = getIctDayKey();
  const clusterKey = `digest:${kind}`;

  if (!options.forceRepublishToday) {
    const existing = await prisma.communityStory.findUnique({
      where: { dayIct_clusterKey: { dayIct, clusterKey } },
      select: { id: true, postId: true },
    });
    if (existing?.postId) {
      return { ok: false, status: 'SKIPPED', skipReason: 'ALREADY_PUBLISHED_TODAY', tokensUsed: 0 };
    }
  }

  const table = await queryDigestTableFromDb(kind, {
    lookbackDays: options.lookbackDays,
    allowStaleForEval: options.allowStaleForEval,
  });
  if (!table) {
    return { ok: false, status: 'SKIPPED', skipReason: 'BELOW_DIGEST_THRESHOLD', tokensUsed: 0 };
  }

  const gen = await generateVerifiedDigestPost(table, {
    llmService: options.llmService ?? xkiroCommunityLlmService,
  });
  if (!gen.ok) {
    return { ok: false, status: 'SKIPPED', skipReason: gen.skipReason, tokensUsed: gen.tokensUsed };
  }

  const bot = await ensureResearchBotUser();
  const postStatus: 'PUBLISHED' | 'DRAFT' = mode === 'live' ? 'PUBLISHED' : 'DRAFT';
  const digestPoll =
    gen.pollOptions.length >= 2
      ? {
          options: gen.pollOptions.map((label, idx) => ({ id: `opt_${idx + 1}`, label })),
          endsAt: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString(),
        }
      : null;

  const post = await prisma.post.create({
    data: {
      authorId: bot.id,
      content: gen.displayContent,
      taggedSymbols: table.symbols,
      postKind: 'AI_DIGEST',
      status: postStatus,
      metadata: {
        digestType: kind,
        headline: table.headline,
        periodLabel: table.periodLabel ?? null,
        sourceNote: table.sourceNote ?? null,
        poll: digestPoll,
        digestAnalysis: {
          keyPattern: gen.keyPattern,
          counterLens: gen.counterLens,
        },
        rowCount: table.rowCount,
        factsUsed: gen.factsUsed,
        factsPacket: table.facts,
        promptVersions: { digestIntro: gen.promptVersion },
        model: gen.model,
        providerSlot: gen.providerSlot,
        tokensUsed: gen.tokensUsed,
        verification: { ok: true },
      } as unknown as object,
    },
    select: { id: true },
  });

  await prisma.communityStory.upsert({
    where: { dayIct_clusterKey: { dayIct, clusterKey } },
    update: {
      headline: table.headline,
      symbols: table.symbols,
      status: postStatus,
      postId: post.id,
      score: 0.9,
    },
    create: {
      dayIct,
      clusterKey,
      storyType: kind,
      symbols: table.symbols,
      headline: table.headline,
      docIds: [],
      status: postStatus,
      postId: post.id,
      score: 0.9,
    },
  });

  console.log(`[CommunityDesk] digest kind=${kind} status=${postStatus} rows=${table.rowCount} tokens=${gen.tokensUsed}`);

  return {
    ok: true,
    status: postStatus,
    postId: post.id,
    displayContent: gen.displayContent,
    tokensUsed: gen.tokensUsed,
  };
}
