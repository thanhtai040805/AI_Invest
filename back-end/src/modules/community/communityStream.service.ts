/**
 * Community Social Desk Read/Write Services:
 * - getCommunityStream(): mixed feed (AI_BRIEF, AI_DIGEST, USER_THESIS, high-signal STORY max 1 per 4 items)
 * - getLiveNewsWire(): ultra-lightweight parallel news wire (0 article_content, grouped admin CBTT)
 * - createMemberPost(): smart post with 24h duplicate guard, 0-token moderation, point-in-time dataSnapshot, quote linking, and 30m F5 AI reply enqueue
 * - reviewCommunityPost(): admin approval/rejection of DRAFT & HELD posts
 * - hideAiReplyOnPost(): author control to hide AI reply on their own post
 * - getCommunityDeskMetrics(): admin observability snapshot
 */

import prisma from '../../config/database';
import { config } from '../../config';
import { redisService } from '../../services/redis.service';
import { queueMemberAiReply } from '../../services/scheduler.service';
import {
  CommunityError,
  computeNewsReactionBreakdown,
  getStockValuationSnapshots,
  type PostStanceTag,
} from './communityEngagement.service';
import { classifyIngest } from './ingestGate';
import { classifyNewsEventCategory, type NewsEventCategory } from './newsSync.service';
import { communityTokenBudget, getIctDayKey } from './ai/tokenBudget';
import { stripScrapedNewsNoise } from './ai/untrusted';
import {
  computePostDuplicateHash,
  moderateMemberPost,
  type EvaluatedClaimVerdict,
} from './memberModeration';

export type StreamTabType = 'hot' | 'new' | 'following' | 'needs_view';
export type WireFilterType = 'material' | 'all';
export type MemberPostKindType = 'THESIS' | 'QUESTION' | 'COUNTER';

export interface StreamCommentPreview {
  id: string;
  authorId: string;
  authorName: string;
  authorIsAi: boolean;
  authorPlanCode: string | null;
  content: string;
  createdAt: string;
  verdicts?: EvaluatedClaimVerdict[] | null;
}

export interface StreamQuotedArticle {
  docId: number;
  symbol: string;
  title: string;
  source: string;
  publishedAt: string;
}

export interface StreamQuotedPost {
  postId: string;
  authorName: string;
  excerpt: string;
  taggedSymbols: string[];
  createdAt: string;
}

export interface StreamPostEntry {
  kind: 'AI_BRIEF' | 'AI_DIGEST' | 'USER_THESIS';
  id: string;
  status: string;
  pinned: boolean;
  hotScore: number;
  authorId: string;
  authorName: string;
  authorIsAi: boolean;
  authorPlanCode: string | null;
  content: string;
  taggedSymbols: string[];
  postType: MemberPostKindType | null;
  stanceTag: PostStanceTag | null;
  format: string | null;
  digestType: string | null;
  headline: string | null;
  impactLean: string | null;
  criticAvg: number | null;
  moderationFlags: string[];
  dataSnapshot: Awaited<ReturnType<typeof getStockValuationSnapshots>> extends Map<string, infer V>
    ? V | null
    : null;
  liveValuation: Awaited<ReturnType<typeof getStockValuationSnapshots>> extends Map<string, infer V>
    ? V | null
    : null;
  quotedArticle: StreamQuotedArticle | null;
  quotedPost: StreamQuotedPost | null;
  counterCount: number;
  likesCount: number;
  likedByMe: boolean;
  commentsCount: number;
  topComments: StreamCommentPreview[];
  reactions: ReturnType<typeof computeNewsReactionBreakdown> | null;
  myVote: string | null;
  aiReplyHidden: boolean;
  canHideAiReply: boolean;
  createdAt: string;
}

export interface StreamStoryEntry {
  kind: 'STORY';
  id: string;
  storyId: string;
  storyType: string;
  hotScore: number;
  symbols: string[];
  industry: string | null;
  headline: string;
  why: string | null;
  primaryDocId: number | null;
  docIds: number[];
  timelineDocs: Array<{ docId: number; title: string; source: string; publishedAt: string }>;
  sourceCount: number;
  primarySource: string;
  eventCategory: NewsEventCategory;
  score: number;
  valuation: Awaited<ReturnType<typeof getStockValuationSnapshots>> extends Map<string, infer V>
    ? V | null
    : null;
  reactions: ReturnType<typeof computeNewsReactionBreakdown>;
  myVote: string | null;
  commentsCount: number;
  createdAt: string;
}

export type CommunityStreamEntry = StreamPostEntry | StreamStoryEntry;

export interface WireItemDto {
  docId: number;
  symbol: string;
  title: string;
  source: string;
  eventCategory: NewsEventCategory;
  tier: 'WIRE' | 'CANDIDATE';
  materiality: string | null;
  insiderEvent: boolean;
  publishedAt: string;
}

/**
 * Pure ranking score for member & AI posts in "hot" tab (Section IV.4).
 */
export function computePostHotScore(params: {
  commentsCount: number;
  counterCount: number;
  votesCount: number;
  likesCount: number;
  ageHours: number;
  contentLength: number;
  hasTicker: boolean;
  hasStance: boolean;
  isCounter: boolean;
  isAiPost: boolean;
  isPinnedSessionBrief: boolean;
}): number {
  const safeAge = Math.max(0, params.ageHours);
  const engagement =
    params.commentsCount * 3 +
    params.counterCount * 4 +
    params.votesCount +
    params.likesCount +
    1;
  const base = engagement / Math.pow(safeAge + 2, 1.4);

  let qualityMult = 1.0;
  if (params.hasTicker && (params.contentLength >= 280 || params.hasStance || params.isCounter)) {
    qualityMult = 1.2;
  } else if (params.contentLength < 40 && !params.hasTicker) {
    qualityMult = 0.6;
  }

  // New-post freshness boost in first 2 hours so every new thesis gets initial exposure
  const newBoost = safeAge <= 2 ? 1.6 : 1.0;
  const aiBoost = params.isPinnedSessionBrief ? 5.0 : params.isAiPost && safeAge <= 8 ? 1.35 : 1.0;

  return Number((base * qualityMult * newBoost * aiBoost).toFixed(4));
}

export async function isUserAdminRole(userId?: string | null): Promise<boolean> {
  if (!userId) return false;
  const user = await prisma.user
    .findUnique({ where: { id: userId }, select: { role: true } })
    .catch(() => null);
  if (!user) return false;
  const role = user.role.toUpperCase();
  return role === 'ADMIN' || role === 'SUPER_ADMIN' || role === 'MODERATOR';
}

export async function getCommunityStream(params: {
  userId?: string | null;
  isAdmin?: boolean;
  tab?: StreamTabType;
  symbol?: string | null;
  q?: string | null;
  offset?: number;
  limit?: number;
}) {
  const tab: StreamTabType = params.tab ?? 'hot';
  const symbolFilter = params.symbol ? params.symbol.trim().toUpperCase() : null;
  const keyword = params.q ? params.q.trim() : '';
  const limit = Math.min(Math.max(params.limit ?? 16, 5), 30);
  const offset = Math.max(params.offset ?? 0, 0);
  const isAdmin = params.isAdmin ?? (await isUserAdminRole(params.userId));

  // Anonymous 60s Redis cache for default hot stream
  const anonCacheKey = 'community:stream:anon:hot:v1';
  if (!params.userId && !isAdmin && tab === 'hot' && !symbolFilter && !keyword && offset === 0) {
    if (redisService.isConnected()) {
      const cached = await redisService.getClient().get(anonCacheKey).catch(() => null);
      if (cached) {
        try {
          return JSON.parse(cached);
        } catch {
          // Fall through on corrupt cache
        }
      }
    }
  }

  // For "following" tab, gather user's watchlist symbols + currently held portfolio symbols
  let followingSymbols: string[] = [];
  if (tab === 'following' && params.userId) {
    const [wls, positions] = await Promise.all([
      prisma.watchlist.findMany({ where: { userId: params.userId }, select: { symbols: true } }).catch(() => []),
      prisma.position
        .findMany({ where: { userId: params.userId, quantity: { gt: 0 } }, select: { symbol: true } })
        .catch(() => []),
    ]);
    const set = new Set<string>();
    for (const wl of wls) for (const s of wl.symbols ?? []) set.add(s.toUpperCase());
    for (const pos of positions) set.add(pos.symbol.toUpperCase());
    followingSymbols = Array.from(set);
  }

  const allowedStatuses = isAdmin ? ['PUBLISHED', 'DRAFT', 'HELD'] : ['PUBLISHED'];
  const postWhere: Record<string, unknown> = {
    postKind: { in: ['AI_BRIEF', 'AI_DIGEST', 'USER_THESIS'] },
    status: { in: allowedStatuses },
  };

  if (tab === 'needs_view') {
    postWhere.postKind = 'USER_THESIS';
    postWhere.status = 'PUBLISHED';
    postWhere.commentsCount = 0;
  } else if (tab === 'following') {
    if (followingSymbols.length === 0) {
      return {
        tab,
        items: [],
        nextOffset: 0,
        hasMore: false,
        followingEmpty: true,
        isAdmin,
      };
    }
    postWhere.taggedSymbols = { hasSome: followingSymbols };
  }

  if (symbolFilter) {
    postWhere.taggedSymbols = { hasSome: [symbolFilter] };
  }
  if (keyword) {
    postWhere.OR = [
      { content: { contains: keyword, mode: 'insensitive' } },
      { taggedSymbols: { hasSome: [keyword.toUpperCase()] } },
    ];
  }

  const [posts, rawStories] = await Promise.all([
    prisma.post.findMany({
      where: postWhere as any,
      orderBy: { createdAt: 'desc' },
      take: 45,
      include: {
        author: { select: { id: true, email: true, displayName: true, role: true } },
        comments: {
          orderBy: { createdAt: 'asc' },
          take: 6,
          include: {
            author: { select: { id: true, email: true, displayName: true, role: true } },
          },
        },
        _count: { select: { comments: true, reactions: true } },
      },
    }),
    tab === 'needs_view'
      ? Promise.resolve([])
      : prisma.communityStory.findMany({
          where: {
            status: { in: ['SELECTED', 'CANDIDATE'] },
            postId: null,
            score: { gte: 0.35 },
            ...(symbolFilter ? { symbols: { hasSome: [symbolFilter] } } : {}),
            ...(tab === 'following' && followingSymbols.length > 0
              ? { symbols: { hasSome: followingSymbols } }
              : {}),
            ...(keyword
              ? {
                  OR: [
                    { headline: { contains: keyword, mode: 'insensitive' } },
                    { symbols: { hasSome: [keyword.toUpperCase()] } },
                  ],
                }
              : {}),
          },
          orderBy: [{ score: 'desc' }, { createdAt: 'desc' }],
          take: 12,
        }),
  ]);

  // Fallback high-signal editorial news stories when DB has 0 community_stories yet
  // (ensures /community stream is never an empty ghost town while triage is warming up)
  let storiesToUse = rawStories;
  let syntheticFallbackDocs: Array<{
    id: number;
    symbol: string;
    title: string;
    source: string | null;
    published_date: Date | null;
    created_at: Date | null;
    event_type: string | null;
    ai_summary: string | null;
    article_content: string | null;
  }> = [];

  if (tab !== 'needs_view' && storiesToUse.length === 0 && posts.length < 4) {
    const candidateDocs = await prisma.knowledge_documents.findMany({
      where: {
        doc_type: { in: ['news', 'analyst_report'] },
        ...(symbolFilter ? { symbol: symbolFilter } : {}),
        ...(tab === 'following' && followingSymbols.length > 0
          ? { symbol: { in: followingSymbols } }
          : {}),
        ...(keyword
          ? {
              OR: [
                { title: { contains: keyword, mode: 'insensitive' } },
                { symbol: { contains: keyword.toUpperCase(), mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: [{ published_date: 'desc' }, { id: 'desc' }],
      take: 60,
      select: {
        id: true,
        symbol: true,
        title: true,
        source: true,
        published_date: true,
        created_at: true,
        event_type: true,
        ai_summary: true,
        article_content: true,
      },
    });
    syntheticFallbackDocs = candidateDocs
      .filter((d) => classifyIngest(d.title).tier === 'CANDIDATE')
      .slice(0, 8);
  }

  // Batch-load enrichment: plan codes, quoted articles/posts, counter counts, valuations, votes, likes
  const allAuthorIds = new Set<string>();
  const quotedDocIds = new Set<number>();
  const quotedPostIds = new Set<string>();
  const allSymbols = new Set<string>();
  const reactionDocIds = new Set<number>();
  const timelineDocIds = new Set<number>();

  for (const p of posts) {
    allAuthorIds.add(p.authorId);
    for (const c of p.comments) allAuthorIds.add(c.authorId);
    for (const s of p.taggedSymbols) allSymbols.add(s.toUpperCase());
    const meta = (p.metadata as Record<string, unknown> | null) ?? {};
    if (typeof meta.quotedDocId === 'number') {
      quotedDocIds.add(meta.quotedDocId);
      reactionDocIds.add(meta.quotedDocId);
    }
    if (typeof meta.quotedPostId === 'string') quotedPostIds.add(meta.quotedPostId);
  }
  for (const s of storiesToUse) {
    for (const sym of s.symbols) allSymbols.add(sym.toUpperCase());
    if (s.primaryDocId != null) reactionDocIds.add(s.primaryDocId);
    for (const id of s.docIds.slice(0, 4)) timelineDocIds.add(id);
  }
  for (const d of syntheticFallbackDocs) {
    if (d.symbol && d.symbol !== 'GENERAL' && d.symbol !== 'MACRO') allSymbols.add(d.symbol.toUpperCase());
    reactionDocIds.add(d.id);
  }

  const postIds = posts.map((p) => p.id);
  const [
    activeSubs,
    quotedDocs,
    quotedPosts,
    timelineDocs,
    counterRows,
    myPostLikes,
    newsVotes,
    newsThreads,
    valMap,
  ] = await Promise.all([
    allAuthorIds.size > 0
      ? prisma.userSubscription
          .findMany({
            where: {
              userId: { in: Array.from(allAuthorIds) },
              status: 'ACTIVE',
              currentPeriodEnd: { gt: new Date() },
            },
            select: { userId: true, planCode: true },
          })
          .catch(() => [])
      : [],
    quotedDocIds.size > 0
      ? prisma.knowledge_documents
          .findMany({
            where: { id: { in: Array.from(quotedDocIds) } },
            select: { id: true, symbol: true, title: true, source: true, published_date: true, created_at: true },
          })
          .catch(() => [])
      : [],
    quotedPostIds.size > 0
      ? prisma.post
          .findMany({
            where: { id: { in: Array.from(quotedPostIds) } },
            select: {
              id: true,
              content: true,
              taggedSymbols: true,
              createdAt: true,
              author: { select: { displayName: true } },
            },
          })
          .catch(() => [])
      : [],
    timelineDocIds.size > 0
      ? prisma.knowledge_documents
          .findMany({
            where: { id: { in: Array.from(timelineDocIds) } },
            select: { id: true, title: true, source: true, published_date: true, created_at: true },
          })
          .catch(() => [])
      : [],
    postIds.length > 0
      ? prisma.$queryRaw<Array<{ target_id: string; cnt: number }>>`
          SELECT metadata->>'quotedPostId' AS target_id, COUNT(*)::int AS cnt
          FROM posts
          WHERE status = 'PUBLISHED'
            AND metadata->>'quotedPostId' = ANY(${postIds}::text[])
          GROUP BY 1
        `.catch(() => [])
      : [],
    params.userId && postIds.length > 0
      ? prisma.reaction
          .findMany({
            where: { userId: params.userId, postId: { in: postIds } },
            select: { postId: true },
          })
          .catch(() => [])
      : [],
    reactionDocIds.size > 0
      ? prisma.communityNewsReaction
          .findMany({
            where: { knowledgeDocId: { in: Array.from(reactionDocIds) } },
            select: { knowledgeDocId: true, userId: true, vote: true },
          })
          .catch(() => [])
      : [],
    reactionDocIds.size > 0
      ? prisma.post
          .findMany({
            where: { knowledgeDocId: { in: Array.from(reactionDocIds) } },
            select: { knowledgeDocId: true, commentsCount: true },
          })
          .catch(() => [])
      : [],
    getStockValuationSnapshots(Array.from(allSymbols)),
  ]);

  const planByUser = new Map(activeSubs.map((s) => [s.userId, s.planCode]));
  const quotedDocMap = new Map(quotedDocs.map((d) => [d.id, d]));
  const quotedPostMap = new Map(quotedPosts.map((p) => [p.id, p]));
  const timelineDocMap = new Map(timelineDocs.map((d) => [d.id, d]));
  const counterCountMap = new Map(counterRows.map((r) => [r.target_id, Number(r.cnt)]));
  const likedPostSet = new Set(myPostLikes.map((r) => r.postId).filter((x): x is string => Boolean(x)));
  const newsCommentCountMap = new Map(
    newsThreads
      .filter((t) => t.knowledgeDocId != null)
      .map((t) => [t.knowledgeDocId!, t.commentsCount]),
  );

  const votesByDoc = new Map<number, Array<{ userId: string; vote: string }>>();
  for (const v of newsVotes) {
    const arr = votesByDoc.get(v.knowledgeDocId) ?? [];
    arr.push({ userId: v.userId, vote: v.vote });
    votesByDoc.set(v.knowledgeDocId, arr);
  }

  const nowMs = Date.now();
  const botEmailLower = config.communityDesk.botEmail.toLowerCase();

  // Build enriched post entries
  const postEntries: StreamPostEntry[] = posts.map((p) => {
    const meta = (p.metadata as Record<string, unknown> | null) ?? {};
    const authorIsAi =
      p.postKind === 'AI_BRIEF' ||
      p.postKind === 'AI_DIGEST' ||
      p.author.email.toLowerCase() === botEmailLower ||
      p.author.role.toUpperCase() === 'BOT';

    const quotedDocId = typeof meta.quotedDocId === 'number' ? meta.quotedDocId : null;
    const qDoc = quotedDocId != null ? quotedDocMap.get(quotedDocId) : null;
    const qPostId = typeof meta.quotedPostId === 'string' ? meta.quotedPostId : null;
    const qPost = qPostId ? quotedPostMap.get(qPostId) : null;

    const docVotes = quotedDocId != null ? votesByDoc.get(quotedDocId) ?? [] : [];
    const reactions = quotedDocId != null ? computeNewsReactionBreakdown(docVotes) : null;
    const myVote =
      params.userId && quotedDocId != null
        ? docVotes.find((v) => v.userId === params.userId)?.vote ?? null
        : null;

    const aiReplyMeta = (meta.aiReply as Record<string, unknown> | null) ?? null;
    const aiReplyCommentId = typeof aiReplyMeta?.commentId === 'string' ? aiReplyMeta.commentId : null;
    const aiReplyHidden = Boolean(aiReplyMeta?.hiddenByAuthor);
    const aiReplyVerdicts = Array.isArray(aiReplyMeta?.verdicts)
      ? (aiReplyMeta.verdicts as EvaluatedClaimVerdict[])
      : null;

    // Order comments so human replies ALWAYS appear before AI reply; omit AI reply if hidden by author
    const orderedComments: StreamCommentPreview[] = p.comments
      .filter((c) => !(aiReplyHidden && aiReplyCommentId && c.id === aiReplyCommentId))
      .map((c) => {
        const isAiComment =
          c.id === aiReplyCommentId ||
          c.author.email.toLowerCase() === botEmailLower ||
          c.author.role.toUpperCase() === 'BOT';
        return {
          id: c.id,
          authorId: c.authorId,
          authorName: isAiComment
            ? config.communityDesk.botDisplayName
            : c.author.displayName?.trim() || 'Nhà đầu tư',
          authorIsAi: isAiComment,
          authorPlanCode: isAiComment ? null : planByUser.get(c.authorId) ?? 'FREE',
          content: c.content,
          createdAt: c.createdAt.toISOString(),
          verdicts: c.id === aiReplyCommentId ? aiReplyVerdicts : null,
        };
      })
      .sort((a, b) => Number(a.authorIsAi) - Number(b.authorIsAi))
      .slice(0, 2);

    const primarySym = p.taggedSymbols[0]?.toUpperCase();
    const liveValuation = primarySym ? valMap.get(primarySym) ?? null : null;
    const frozenSnapshot =
      (meta.dataSnapshot as StreamPostEntry['dataSnapshot'] | undefined) ?? null;
    const ageHours = Math.max(0, (nowMs - p.createdAt.getTime()) / (60 * 60 * 1000));
    const format = typeof meta.format === 'string' ? meta.format : null;
    const pinned = p.postKind === 'AI_BRIEF' && format === 'SESSION_BRIEF' && ageHours <= 6;
    const counterCount = counterCountMap.get(p.id) ?? 0;

    const hotScore = computePostHotScore({
      commentsCount: p._count.comments,
      counterCount,
      votesCount: reactions?.total ?? 0,
      likesCount: p._count.reactions,
      ageHours,
      contentLength: p.content.length,
      hasTicker: p.taggedSymbols.length > 0,
      hasStance: Boolean(p.stanceTag),
      isCounter: meta.kind === 'COUNTER' || Boolean(qPostId),
      isAiPost: authorIsAi,
      isPinnedSessionBrief: pinned,
    });

    const kind: StreamPostEntry['kind'] =
      p.postKind === 'AI_BRIEF'
        ? 'AI_BRIEF'
        : p.postKind === 'AI_DIGEST'
          ? 'AI_DIGEST'
          : 'USER_THESIS';

    return {
      kind,
      id: p.id,
      status: p.status,
      pinned,
      hotScore,
      authorId: p.authorId,
      authorName: authorIsAi
        ? config.communityDesk.botDisplayName
        : p.author.displayName?.trim() || 'Nhà đầu tư',
      authorIsAi,
      authorPlanCode: authorIsAi ? null : planByUser.get(p.authorId) ?? 'FREE',
      content: p.content,
      taggedSymbols: p.taggedSymbols,
      postType: (meta.kind as MemberPostKindType | undefined) ?? null,
      stanceTag: (p.stanceTag as PostStanceTag | null) ?? null,
      format,
      digestType: typeof meta.digestType === 'string' ? meta.digestType : null,
      headline: typeof meta.headline === 'string' ? meta.headline : null,
      impactLean: typeof meta.impactLean === 'string' ? meta.impactLean : null,
      criticAvg: typeof meta.criticAvg === 'number' ? meta.criticAvg : null,
      moderationFlags: Array.isArray(meta.moderationFlags)
        ? (meta.moderationFlags as string[])
        : [],
      dataSnapshot: frozenSnapshot,
      liveValuation,
      quotedArticle: qDoc
        ? {
            docId: qDoc.id,
            symbol: qDoc.symbol,
            title: qDoc.title,
            source: qDoc.source || 'cafef',
            publishedAt: (qDoc.published_date ?? qDoc.created_at ?? p.createdAt).toISOString(),
          }
        : null,
      quotedPost: qPost
        ? {
            postId: qPost.id,
            authorName: qPost.author?.displayName?.trim() || 'Nhà đầu tư',
            excerpt: qPost.content.slice(0, 180),
            taggedSymbols: qPost.taggedSymbols,
            createdAt: qPost.createdAt.toISOString(),
          }
        : null,
      counterCount,
      likesCount: p._count.reactions,
      likedByMe: likedPostSet.has(p.id),
      commentsCount: p._count.comments,
      topComments: orderedComments,
      reactions,
      myVote,
      aiReplyHidden,
      canHideAiReply: Boolean(params.userId && params.userId === p.authorId && aiReplyCommentId && !aiReplyHidden),
      createdAt: p.createdAt.toISOString(),
    };
  });

  // Build story entries (from real community_stories OR high-signal candidate fallback)
  const storyEntries: StreamStoryEntry[] = [
    ...storiesToUse.map((s) => {
      const tr = (s.triage as Record<string, unknown> | null) ?? {};
      const primarySym = s.symbols[0]?.toUpperCase();
      const docVotes = s.primaryDocId != null ? votesByDoc.get(s.primaryDocId) ?? [] : [];
      const createdIso = (typeof tr.publishedAt === 'string' ? new Date(tr.publishedAt) : s.createdAt).toISOString();
      return {
        kind: 'STORY' as const,
        id: `story:${s.id}`,
        storyId: s.id,
        storyType: s.storyType,
        hotScore: Number((s.score * 1.5).toFixed(4)),
        symbols: s.symbols,
        industry: typeof tr.industry === 'string' ? tr.industry : null,
        headline: s.headline,
        why: typeof tr.why === 'string' ? tr.why : null,
        primaryDocId: s.primaryDocId,
        docIds: s.docIds,
        timelineDocs: s.docIds
          .slice(0, 4)
          .map((id) => timelineDocMap.get(id))
          .filter((d): d is NonNullable<typeof d> => Boolean(d))
          .map((d) => ({
            docId: d.id,
            title: d.title,
            source: d.source || 'cafef',
            publishedAt: (d.published_date ?? d.created_at ?? s.createdAt).toISOString(),
          })),
        sourceCount: Number(tr.sourceCount ?? Math.max(1, s.docIds.length)),
        primarySource: String(tr.primarySource ?? 'cafef'),
        eventCategory: classifyNewsEventCategory(s.headline, String(tr.why || '')),
        score: s.score,
        valuation: primarySym ? valMap.get(primarySym) ?? null : null,
        reactions: computeNewsReactionBreakdown(docVotes),
        myVote:
          params.userId && s.primaryDocId != null
            ? docVotes.find((v) => v.userId === params.userId)?.vote ?? null
            : null,
        commentsCount: s.primaryDocId != null ? newsCommentCountMap.get(s.primaryDocId) ?? 0 : 0,
        createdAt: createdIso,
      };
    }),
    ...syntheticFallbackDocs.map((d, idx) => {
      const sym = (d.symbol || 'GENERAL').toUpperCase();
      const isMacro = sym === 'GENERAL' || sym === 'MACRO';
      const docVotes = votesByDoc.get(d.id) ?? [];
      const pub = d.published_date ?? d.created_at ?? new Date();
      const rawClean = stripScrapedNewsNoise(d.ai_summary || d.article_content || '', d.title);
      const cleanLead =
        rawClean.length > 210
          ? `${rawClean.slice(0, 210).replace(/\s+\S*$/, '').replace(/[,;:\-–]+$/, '').trim()}…`
          : rawClean;
      return {
        kind: 'STORY' as const,
        id: `story:doc:${d.id}`,
        storyId: `doc:${d.id}`,
        storyType: 'EVENT',
        hotScore: Number((0.8 - idx * 0.05).toFixed(4)),
        symbols: isMacro ? [] : [sym],
        industry: null,
        headline: d.title,
        why: cleanLead || null,
        primaryDocId: d.id,
        docIds: [d.id],
        timelineDocs: [],
        sourceCount: 1,
        primarySource: d.source || 'cafef',
        eventCategory: classifyNewsEventCategory(d.title, cleanLead),
        score: 0.6,
        valuation: isMacro ? null : valMap.get(sym) ?? null,
        reactions: computeNewsReactionBreakdown(docVotes),
        myVote: params.userId ? docVotes.find((v) => v.userId === params.userId)?.vote ?? null : null,
        commentsCount: newsCommentCountMap.get(d.id) ?? 0,
        createdAt: pub.toISOString(),
      };
    }),
  ];

  // Sort posts: admin drafts/held bubble cleanly to top for admin; pinned session brief next; then hot or new
  postEntries.sort((a, b) => {
    const aDraft = a.status !== 'PUBLISHED' ? 1 : 0;
    const bDraft = b.status !== 'PUBLISHED' ? 1 : 0;
    if (aDraft !== bDraft) return bDraft - aDraft;
    if (a.pinned !== b.pinned) return Number(b.pinned) - Number(a.pinned);
    if (tab === 'new') {
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    }
    return b.hotScore - a.hotScore;
  });

  // Interleave stories with strict max-1-STORY-per-4-items budget whenever posts exist;
  // when 0 posts exist yet, surface up to 6 high-signal stories cleanly (zero admin CBTT!).
  const merged: CommunityStreamEntry[] = [];
  if (postEntries.length === 0) {
    merged.push(...storyEntries.slice(0, 8));
  } else {
    let sIdx = 0;
    for (let i = 0; i < postEntries.length; i++) {
      merged.push(postEntries[i]);
      if ((i + 1) % 3 === 0 && sIdx < storyEntries.length) {
        merged.push(storyEntries[sIdx++]);
      }
    }
    if (postEntries.length < 3 && sIdx < storyEntries.length) {
      merged.push(...storyEntries.slice(sIdx, sIdx + 5));
    }
  }

  const pageSlice = merged.slice(offset, offset + limit);
  const response = {
    tab,
    items: pageSlice,
    nextOffset: offset + pageSlice.length,
    hasMore: offset + pageSlice.length < merged.length,
    followingEmpty: false,
    isAdmin,
  };

  if (!params.userId && !isAdmin && tab === 'hot' && !symbolFilter && !keyword && offset === 0) {
    if (redisService.isConnected()) {
      await redisService
        .getClient()
        .set(anonCacheKey, JSON.stringify(response), 'EX', 60)
        .catch(() => {});
    }
  }

  return response;
}

/**
 * Ultra-lightweight Live News Wire (ZERO article_content selected).
 * Groups routine administrative filings cleanly when filter='material'.
 */
export async function getLiveNewsWire(params: {
  filter?: WireFilterType;
  symbol?: string | null;
  q?: string | null;
  offset?: number;
  limit?: number;
}) {
  const filter: WireFilterType = params.filter ?? 'material';
  const symbolFilter = params.symbol ? params.symbol.trim().toUpperCase() : null;
  const keyword = params.q ? params.q.trim() : '';
  const limit = Math.min(Math.max(params.limit ?? 20, 5), 40);
  const offset = Math.max(params.offset ?? 0, 0);

  const where: Record<string, unknown> = {
    doc_type: { in: ['news', 'analyst_report'] },
  };
  if (symbolFilter) {
    where.symbol = symbolFilter;
  }
  if (keyword) {
    where.OR = [
      { title: { contains: keyword, mode: 'insensitive' } },
      { symbol: { contains: keyword.toUpperCase(), mode: 'insensitive' } },
    ];
  }

  const rawRows = await prisma.knowledge_documents.findMany({
    where: where as any,
    orderBy: [{ published_date: 'desc' }, { id: 'desc' }],
    skip: offset,
    take: limit * 3,
    select: {
      id: true,
      symbol: true,
      title: true,
      source: true,
      published_date: true,
      created_at: true,
      event_type: true,
      materiality: true,
      community_tier: true,
    },
  });

  const materialItems: WireItemDto[] = [];
  const adminFilings: WireItemDto[] = [];

  for (const r of rawRows) {
    const decision = classifyIngest(r.title);
    if (decision.tier === 'SKIP') continue;
    const effectiveTier: 'WIRE' | 'CANDIDATE' =
      decision.tier === 'WIRE' || r.community_tier === 'WIRE' ? 'WIRE' : 'CANDIDATE';

    const item: WireItemDto = {
      docId: r.id,
      symbol: (r.symbol || 'GENERAL').toUpperCase(),
      title: r.title,
      source: r.source || 'cafef',
      eventCategory: classifyNewsEventCategory(r.title),
      tier: effectiveTier,
      materiality: r.materiality ?? null,
      insiderEvent: decision.insiderEvent,
      publishedAt: (r.published_date ?? r.created_at ?? new Date()).toISOString(),
    };

    if (filter === 'all') {
      materialItems.push(item);
    } else if (effectiveTier === 'CANDIDATE') {
      materialItems.push(item);
    } else {
      adminFilings.push(item);
    }
  }

  return {
    filter,
    items: materialItems.slice(0, limit),
    adminFilings: filter === 'material' ? adminFilings.slice(0, 15) : [],
    adminFilingsCount: filter === 'material' ? adminFilings.length : 0,
    nextOffset: offset + rawRows.length,
    hasMore: rawRows.length === limit * 3,
  };
}

export async function createMemberPost(params: {
  userId: string;
  content: string;
  taggedSymbols?: string[];
  stanceTag?: PostStanceTag | null;
  kind?: MemberPostKindType;
  quotedDocId?: number | null;
  quotedPostId?: string | null;
  allowAiReply?: boolean;
}) {
  const cleanContent = params.content.trim();
  if (!cleanContent) {
    throw new CommunityError(400, 'EMPTY_CONTENT', 'Nội dung luận điểm không được để trống.');
  }

  // 24h duplicate post guard via Redis
  const dupHash = computePostDuplicateHash(params.userId, cleanContent);
  const dupKey = `community:post:dup:${dupHash}`;
  if (redisService.isConnected()) {
    const acquired = await redisService
      .getClient()
      .set(dupKey, '1', 'EX', 24 * 60 * 60, 'NX')
      .catch(() => 'OK');
    if (acquired !== 'OK') {
      throw new CommunityError(
        409,
        'DUPLICATE_POST',
        'Bạn vừa đăng nội dung giống hệt trong 24 giờ qua. Hãy bổ sung thêm góc nhìn mới trước khi đăng lại.',
      );
    }
  }

  // Extract $TICKER mentions + explicit taggedSymbols
  const mentioned = Array.from(
    cleanContent.matchAll(/\$([A-Z0-9.-]{1,16})\b/gi),
    (m) => m[1].toUpperCase(),
  );
  const taggedSymbols = Array.from(
    new Set([...(params.taggedSymbols ?? []).map((s) => s.toUpperCase()), ...mentioned]),
  ).slice(0, 10);

  // 0-token pump/dump moderation
  const mod = moderateMemberPost(cleanContent);

  // Freeze point-in-time valuation snapshot for primary tagged symbol
  let dataSnapshot: Record<string, unknown> | null = null;
  if (taggedSymbols.length > 0) {
    const valMap = await getStockValuationSnapshots([taggedSymbols[0]]);
    const snap = valMap.get(taggedSymbols[0]);
    if (snap) dataSnapshot = snap as unknown as Record<string, unknown>;
  }

  const allowAiReply = params.allowAiReply !== false;
  const postKindLabel: MemberPostKindType = params.kind ?? (params.quotedPostId ? 'COUNTER' : 'THESIS');

  const created = await prisma.post.create({
    data: {
      authorId: params.userId,
      content: cleanContent,
      taggedSymbols,
      stanceTag: params.stanceTag ?? null,
      postKind: 'USER_THESIS',
      status: mod.status,
      metadata: {
        kind: postKindLabel,
        quotedDocId: params.quotedDocId ?? null,
        quotedPostId: params.quotedPostId ?? null,
        allowAiReply,
        dataSnapshot,
        moderationFlags: mod.flags,
      } as unknown as object,
    },
    include: {
      author: { select: { id: true, displayName: true } },
    },
  });

  // Invalidate anonymous hot stream cache so new posts appear immediately
  if (redisService.isConnected()) {
    await redisService.getClient().del('community:stream:anon:hot:v1').catch(() => {});
  }

  // Enqueue 30m delayed F5 AI data-check reply (strictly only for PUBLISHED posts with allowAiReply)
  if (mod.status === 'PUBLISHED' && allowAiReply && taggedSymbols.length > 0) {
    await queueMemberAiReply(created.id).catch((err) => {
      console.warn('[CommunityDesk] Failed to enqueue delayed AI reply:', err instanceof Error ? err.message : err);
    });
  }

  return {
    ...created,
    heldForModeration: mod.status === 'HELD',
    moderationFlags: mod.flags,
  };
}

export async function reviewCommunityPost(params: {
  adminUserId: string;
  postId: string;
  action: 'APPROVE' | 'REJECT';
  reason?: string;
}) {
  const allowed = await isUserAdminRole(params.adminUserId);
  if (!allowed) {
    throw new CommunityError(403, 'ADMIN_REQUIRED', 'Chỉ quản trị viên mới có quyền duyệt bài cộng đồng.');
  }

  const post = await prisma.post.findUnique({
    where: { id: params.postId },
    select: { id: true, status: true, metadata: true },
  });
  if (!post) {
    throw new CommunityError(404, 'POST_NOT_FOUND', 'Không tìm thấy bài viết cần duyệt.');
  }

  const nextStatus = params.action === 'APPROVE' ? 'PUBLISHED' : 'REJECTED';
  const meta = (post.metadata as Record<string, unknown> | null) ?? {};

  const updated = await prisma.post.update({
    where: { id: post.id },
    data: {
      status: nextStatus,
      metadata: {
        ...meta,
        reviewedBy: params.adminUserId,
        reviewedAt: new Date().toISOString(),
        reviewAction: params.action,
        reviewReason: params.reason ?? null,
      } as unknown as object,
    },
    select: { id: true, status: true, postKind: true },
  });

  // Sync linked CommunityStory status when approving/rejecting an AI draft
  if (typeof meta.storyId === 'string') {
    await prisma.communityStory
      .update({
        where: { id: meta.storyId },
        data: {
          status: params.action === 'APPROVE' ? 'PUBLISHED' : 'SKIPPED',
          skipReason: params.action === 'REJECT' ? `ADMIN_REJECTED:${params.reason || 'MANUAL'}`.slice(0, 64) : null,
        },
      })
      .catch(() => {});
  }

  if (redisService.isConnected()) {
    await redisService.getClient().del('community:stream:anon:hot:v1').catch(() => {});
  }

  return updated;
}

export async function hideAiReplyOnPost(params: { userId: string; postId: string }) {
  const post = await prisma.post.findUnique({
    where: { id: params.postId },
    select: { id: true, authorId: true, metadata: true },
  });
  if (!post) throw new CommunityError(404, 'POST_NOT_FOUND', 'Không tìm thấy bài viết.');
  if (post.authorId !== params.userId) {
    throw new CommunityError(403, 'FORBIDDEN', 'Chỉ tác giả bài viết mới có thể ẩn phản hồi AI.');
  }

  const meta = (post.metadata as Record<string, unknown> | null) ?? {};
  const aiReply = (meta.aiReply as Record<string, unknown> | null) ?? null;
  if (!aiReply) {
    return { postId: post.id, hidden: false };
  }

  await prisma.post.update({
    where: { id: post.id },
    data: {
      metadata: {
        ...meta,
        aiReply: { ...aiReply, hiddenByAuthor: true, hiddenAt: new Date().toISOString() },
      } as unknown as object,
    },
  });

  return { postId: post.id, hidden: true };
}

export async function getCommunityDeskMetrics() {
  const dayIct = getIctDayKey();
  const cutoff7d = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const [tokenSnapshot, tierRows, storyRows, skipReasons, pendingDrafts, heldPosts] = await Promise.all([
    communityTokenBudget.getSnapshot(dayIct),
    prisma.$queryRaw<Array<{ tier: string; cnt: number }>>`
      SELECT COALESCE(community_tier, 'UNCLASSIFIED') AS tier, COUNT(*)::int AS cnt
      FROM knowledge_documents
      WHERE doc_type IN ('news', 'analyst_report') AND published_date >= ${cutoff7d}
      GROUP BY 1
    `.catch(() => []),
    prisma.$queryRaw<Array<{ status: string; cnt: number }>>`
      SELECT status, COUNT(*)::int AS cnt
      FROM community_stories
      WHERE created_at >= ${cutoff7d}
      GROUP BY 1
    `.catch(() => []),
    prisma.$queryRaw<Array<{ skip_reason: string; cnt: number }>>`
      SELECT COALESCE(skip_reason, 'UNKNOWN') AS skip_reason, COUNT(*)::int AS cnt
      FROM community_stories
      WHERE status = 'SKIPPED' AND created_at >= ${cutoff7d}
      GROUP BY 1
      ORDER BY cnt DESC
      LIMIT 8
    `.catch(() => []),
    prisma.post.count({ where: { status: 'DRAFT' } }).catch(() => 0),
    prisma.post.count({ where: { status: 'HELD' } }).catch(() => 0),
  ]);

  return {
    dayIct,
    modes: {
      triage: config.communityDesk.triageMode,
      posts: config.communityDesk.postsMode,
      reply: config.communityDesk.replyMode,
      deepAnalysis: config.communityDesk.deepAnalysisMode,
      retention: config.communityDesk.retentionMode,
    },
    tokenBudget: tokenSnapshot,
    newsTiers7d: Object.fromEntries(tierRows.map((r) => [r.tier, Number(r.cnt)])),
    stories7d: Object.fromEntries(storyRows.map((r) => [r.status, Number(r.cnt)])),
    topSkipReasons7d: skipReasons.map((r) => ({ reason: r.skip_reason, count: Number(r.cnt) })),
    queues: {
      pendingDrafts,
      heldForModeration: heldPosts,
    },
  };
}
