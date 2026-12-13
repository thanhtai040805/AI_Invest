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
import { isValidCommunityMediaKey } from './communityMedia.service';

export type StreamTabType = 'hot' | 'new' | 'following' | 'needs_view' | 'saved';
export type WireFilterType = 'material' | 'all';
export type MemberPostKindType = 'THESIS' | 'QUESTION' | 'COUNTER';
export const POST_REACTION_TYPES = ['LIKE', 'INSIGHTFUL', 'BULLISH', 'SKEPTICAL', 'FIRE'] as const;
export type PostReactionType = (typeof POST_REACTION_TYPES)[number];

export interface PostImageAttachment {
  key: string;
  url: string;
  width: number | null;
  height: number | null;
  alt?: string | null;
}

export interface StoredPollMeta {
  options: Array<{ id: string; label: string }>;
  endsAt: string | null;
}

export interface PostPollOptionDto {
  id: string;
  label: string;
  votes: number;
  pct: number;
}

export interface PostPollDto {
  options: PostPollOptionDto[];
  totalVotes: number;
  myOptionId: string | null;
  endsAt: string | null;
  isExpired: boolean;
}

export interface PostReactionSummary {
  total: number;
  counts: Record<PostReactionType, number>;
  topTypes: PostReactionType[];
}

export function normalizePostReactionType(raw?: string | null): PostReactionType {
  const upper = (raw || 'LIKE').trim().toUpperCase();
  if ((POST_REACTION_TYPES as readonly string[]).includes(upper)) {
    return upper as PostReactionType;
  }
  return 'LIKE';
}

export function buildPostReactionSummary(
  rows: Array<{ type?: string | null }>,
): PostReactionSummary {
  const counts: Record<PostReactionType, number> = {
    LIKE: 0,
    INSIGHTFUL: 0,
    BULLISH: 0,
    SKEPTICAL: 0,
    FIRE: 0,
  };
  for (const r of rows) {
    const t = normalizePostReactionType(r.type);
    counts[t] += 1;
  }
  const total = rows.length;
  const topTypes = (POST_REACTION_TYPES as readonly PostReactionType[])
    .filter((t) => counts[t] > 0)
    .sort((a, b) => counts[b] - counts[a])
    .slice(0, 3);
  return { total, counts, topTypes };
}

export function buildPollDto(
  stored: StoredPollMeta | null | undefined,
  votes: Array<{ userId: string; optionId: string }>,
  userId?: string | null,
  nowMs: number = Date.now(),
): PostPollDto | null {
  if (!stored || !Array.isArray(stored.options) || stored.options.length < 2) return null;
  const counts = new Map<string, number>();
  let myOptionId: string | null = null;
  for (const v of votes) {
    counts.set(v.optionId, (counts.get(v.optionId) ?? 0) + 1);
    if (userId && v.userId === userId) myOptionId = v.optionId;
  }
  const totalVotes = votes.length;
  const endsMs = stored.endsAt ? Date.parse(stored.endsAt) : NaN;
  const isExpired = Number.isFinite(endsMs) && endsMs <= nowMs;
  return {
    options: stored.options.map((opt) => {
      const c = counts.get(opt.id) ?? 0;
      const pct = totalVotes > 0 ? Math.round((c / totalVotes) * 100) : 0;
      return { id: opt.id, label: opt.label, votes: c, pct };
    }),
    totalVotes,
    myOptionId,
    endsAt: stored.endsAt ?? null,
    isExpired,
  };
}

function sanitizeImagesMetadata(raw: unknown): PostImageAttachment[] {
  if (!Array.isArray(raw)) return [];
  const out: PostImageAttachment[] = [];
  for (const item of raw.slice(0, 4)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const key = typeof rec.key === 'string' ? rec.key.trim() : '';
    if (!isValidCommunityMediaKey(key)) continue;
    out.push({
      key,
      url: `/api/v1/community/media/${key}`,
      width: typeof rec.width === 'number' && Number.isFinite(rec.width) ? Math.round(rec.width) : null,
      height: typeof rec.height === 'number' && Number.isFinite(rec.height) ? Math.round(rec.height) : null,
      alt: typeof rec.alt === 'string' ? rec.alt.trim().slice(0, 200) : null,
    });
  }
  return out;
}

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

const GENERIC_LOGO_URL_PATTERNS: RegExp[] = [
  /cafefcdn\.com\/web_images\/cafef[-_]?1200x630/i,
  /cafefcdn\.com\/web_images\/(?:logo|share|default)/i,
  /cafef[_-]?(?:share|logo|default|og|icon)/i,
  /vneconomy[_-]?(?:share|logo|default|og)/i,
  /(?:^|[/_.-])(?:logo|favicon|no[-_]?image|placeholder|default[-_]?(?:thumb|cover|image)|og[-_]?default)(?:[/_.-]|$)/i,
  /mediacdn\.vn\/.*\/(?:logo|share|default)\./i,
];

export function extractEditorialCoverImage(raw: unknown): string | null {
  if (!Array.isArray(raw)) return null;
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const url = item.trim();
    if (!url || !/^https?:\/\//i.test(url)) continue;
    if (/\.svg(?:\?|$)/i.test(url)) continue;
    if (GENERIC_LOGO_URL_PATTERNS.some((re) => re.test(url))) continue;
    // Upgrade tiny 250x157 CafeF RSS thumbs to crisp 720x450 HD editorial covers (lightweight ~170 KB)
    return url.replace(/^(https?:\/\/cafefcdn\.com)\/zoom\/\d+_\d+\//i, '$1/zoom/720_450/');
  }
  return null;
}

export interface StreamQuotedArticle {
  docId: number;
  symbol: string;
  title: string;
  source: string;
  coverImage: string | null;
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
  coverImage: string | null;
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
  myReaction: PostReactionType | null;
  reactionSummary: PostReactionSummary;
  bookmarkedByMe: boolean;
  canEdit: boolean;
  canDelete: boolean;
  editedAt: string | null;
  images: PostImageAttachment[];
  poll: PostPollDto | null;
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
  coverImage: string | null;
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
  coverImage: string | null;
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

  // For "saved" tab, load user's bookmarked post IDs ordered by newest saved
  let savedPostIds: string[] = [];
  if (tab === 'saved') {
    if (!params.userId || typeof (prisma as any).communityBookmark?.findMany !== 'function') {
      return {
        tab,
        items: [],
        nextOffset: 0,
        hasMore: false,
        followingEmpty: false,
        savedEmpty: true,
        isAdmin,
      };
    }
    const bms = await prisma.communityBookmark
      .findMany({
        where: { userId: params.userId },
        orderBy: { createdAt: 'desc' },
        take: 60,
        select: { postId: true },
      })
      .catch(() => []);
    savedPostIds = bms.map((b) => b.postId);
    if (savedPostIds.length === 0) {
      return {
        tab,
        items: [],
        nextOffset: 0,
        hasMore: false,
        followingEmpty: false,
        savedEmpty: true,
        isAdmin,
      };
    }
  }

  const allowedStatuses = isAdmin ? ['PUBLISHED', 'DRAFT', 'HELD'] : ['PUBLISHED'];
  const postWhere: Record<string, unknown> = {
    postKind: { in: ['AI_BRIEF', 'AI_DIGEST', 'USER_THESIS'] },
    status: { in: allowedStatuses },
  };

  if (tab === 'saved') {
    postWhere.id = { in: savedPostIds };
    postWhere.status = 'PUBLISHED';
  } else if (tab === 'needs_view') {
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
        savedEmpty: false,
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
    tab === 'needs_view' || tab === 'saved'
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
    materiality: string | null;
    ai_summary: string | null;
    article_content: string | null;
    article_images: string[];
  }> = [];

  if (tab !== 'needs_view' && tab !== 'saved' && storiesToUse.length === 0 && posts.length < 4) {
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
        materiality: true,
        ai_summary: true,
        article_content: true,
        article_images: true,
      },
    });
    syntheticFallbackDocs = candidateDocs
      .filter((d) => classifyIngest(d.title).tier === 'CANDIDATE' && d.materiality !== 'LOW')
      .slice(0, 6);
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
  const pollPostIds = posts
    .filter((p) => Boolean(((p.metadata as Record<string, unknown> | null)?.poll as unknown) ?? null))
    .map((p) => p.id);

  const [
    activeSubs,
    quotedDocs,
    quotedPosts,
    timelineDocs,
    counterRows,
    postReactions,
    myBookmarks,
    pollVotesRows,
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
            select: {
              id: true,
              symbol: true,
              title: true,
              source: true,
              article_images: true,
              published_date: true,
              created_at: true,
            },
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
            select: {
              id: true,
              title: true,
              source: true,
              article_images: true,
              published_date: true,
              created_at: true,
            },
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
    postIds.length > 0
      ? prisma.reaction
          .findMany({
            where: { postId: { in: postIds } },
            select: { postId: true, userId: true, type: true },
          })
          .catch(() => [])
      : [],
    params.userId && postIds.length > 0 && typeof (prisma as any).communityBookmark?.findMany === 'function'
      ? prisma.communityBookmark
          .findMany({
            where: { userId: params.userId, postId: { in: postIds } },
            select: { postId: true },
          })
          .catch(() => [])
      : [],
    pollPostIds.length > 0 && typeof (prisma as any).communityPollVote?.findMany === 'function'
      ? prisma.communityPollVote
          .findMany({
            where: { postId: { in: pollPostIds } },
            select: { postId: true, userId: true, optionId: true },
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
  const bookmarkedPostSet = new Set(myBookmarks.map((b) => b.postId));

  const postReactionsByPost = new Map<string, Array<{ userId: string; type: string }>>();
  for (const r of postReactions) {
    if (!r.postId) continue;
    const arr = postReactionsByPost.get(r.postId) ?? [];
    arr.push({ userId: r.userId, type: r.type || 'LIKE' });
    postReactionsByPost.set(r.postId, arr);
  }

  const pollVotesByPost = new Map<string, Array<{ userId: string; optionId: string }>>();
  for (const pv of pollVotesRows) {
    const arr = pollVotesByPost.get(pv.postId) ?? [];
    arr.push({ userId: pv.userId, optionId: pv.optionId });
    pollVotesByPost.set(pv.postId, arr);
  }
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

    const rxRows = postReactionsByPost.get(p.id) ?? [];
    const reactionSummary = buildPostReactionSummary(rxRows);
    const myRxRow = params.userId ? rxRows.find((r) => r.userId === params.userId) : undefined;
    const myReaction: PostReactionType | null = myRxRow ? normalizePostReactionType(myRxRow.type) : null;
    const storedPoll = (meta.poll as StoredPollMeta | undefined) ?? null;
    const poll = buildPollDto(storedPoll, pollVotesByPost.get(p.id) ?? [], params.userId, nowMs);
    const images = sanitizeImagesMetadata(meta.images);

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
      headline:
        typeof meta.hookTitle === 'string' && meta.hookTitle.trim()
          ? meta.hookTitle.trim()
          : typeof meta.headline === 'string'
            ? meta.headline
            : null,
      coverImage:
        typeof meta.coverImage === 'string' && meta.coverImage.trim()
          ? meta.coverImage.trim()
          : qDoc
            ? extractEditorialCoverImage(qDoc.article_images)
            : null,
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
            coverImage: extractEditorialCoverImage(qDoc.article_images),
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
      likesCount: Math.max(reactionSummary.total, p._count.reactions),
      likedByMe: Boolean(myReaction),
      myReaction,
      reactionSummary,
      bookmarkedByMe: bookmarkedPostSet.has(p.id),
      canEdit: Boolean(params.userId && params.userId === p.authorId && p.postKind === 'USER_THESIS'),
      canDelete: Boolean(params.userId && (params.userId === p.authorId || isAdmin)),
      editedAt: typeof meta.editedAt === 'string' ? meta.editedAt : null,
      images,
      poll,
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
      const primaryDocRec = s.primaryDocId != null ? timelineDocMap.get(s.primaryDocId) : undefined;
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
        coverImage: primaryDocRec ? extractEditorialCoverImage(primaryDocRec.article_images) : null,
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
        coverImage: extractEditorialCoverImage(d.article_images),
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

  // Sort posts: saved keeps bookmark order; admin drafts/held bubble cleanly to top; pinned next; then hot or new
  if (tab === 'saved') {
    const orderMap = new Map(savedPostIds.map((id, i) => [id, i]));
    postEntries.sort((a, b) => (orderMap.get(a.id) ?? 9999) - (orderMap.get(b.id) ?? 9999));
  } else {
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
  }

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
    savedEmpty: false,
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
      article_images: true,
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
    const isAdminWire = decision.tier === 'WIRE' || r.community_tier === 'WIRE';
    const isLowMateriality = r.materiality === 'LOW';
    const effectiveTier: 'WIRE' | 'CANDIDATE' =
      isAdminWire || isLowMateriality ? 'WIRE' : 'CANDIDATE';

    const item: WireItemDto = {
      docId: r.id,
      symbol: (r.symbol || 'GENERAL').toUpperCase(),
      title: r.title,
      source: r.source || 'cafef',
      coverImage: extractEditorialCoverImage(r.article_images),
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
    } else if (isAdminWire) {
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
  images?: PostImageAttachment[];
  poll?: { options: string[]; durationDays?: number } | null;
}) {
  const cleanContent = params.content.trim();
  const safeImages = sanitizeImagesMetadata(params.images);
  if (!cleanContent && safeImages.length === 0) {
    throw new CommunityError(400, 'EMPTY_CONTENT', 'Nội dung bài viết không được để trống.');
  }

  // Validate optional interactive poll (2..4 clean options, 1..7 days)
  let storedPoll: StoredPollMeta | null = null;
  if (params.poll && Array.isArray(params.poll.options)) {
    const cleanOpts = Array.from(
      new Set(params.poll.options.map((o) => String(o || '').trim().slice(0, 80)).filter(Boolean)),
    ).slice(0, 4);
    if (cleanOpts.length < 2) {
      throw new CommunityError(400, 'INVALID_POLL', 'Bình chọn cần ít nhất 2 lựa chọn khác nhau.');
    }
    const days = Math.min(Math.max(Number(params.poll.durationDays ?? 3) || 3, 1), 7);
    storedPoll = {
      options: cleanOpts.map((label, idx) => ({ id: `opt_${idx + 1}`, label })),
      endsAt: new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString(),
    };
  }

  // 24h duplicate post guard via Redis
  const dupHash = computePostDuplicateHash(params.userId, cleanContent || safeImages.map((i) => i.key).join(','));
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
        images: safeImages,
        poll: storedPoll,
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

export async function updateMemberPost(params: {
  userId: string;
  postId: string;
  content: string;
  stanceTag?: PostStanceTag | null;
  images?: PostImageAttachment[];
}) {
  const existing = await prisma.post.findUnique({
    where: { id: params.postId },
    select: { id: true, authorId: true, postKind: true, metadata: true, stanceTag: true },
  });
  if (!existing) throw new CommunityError(404, 'POST_NOT_FOUND', 'Không tìm thấy bài viết.');
  if (existing.authorId !== params.userId) {
    throw new CommunityError(403, 'FORBIDDEN', 'Bạn chỉ có thể chỉnh sửa bài viết của chính mình.');
  }
  if (existing.postKind !== 'USER_THESIS') {
    throw new CommunityError(403, 'FORBIDDEN', 'Không thể chỉnh sửa bài viết hệ thống.');
  }

  const cleanContent = params.content.trim();
  const prevMeta = (existing.metadata as Record<string, unknown> | null) ?? {};
  const nextImages = params.images !== undefined ? sanitizeImagesMetadata(params.images) : sanitizeImagesMetadata(prevMeta.images);
  if (!cleanContent && nextImages.length === 0) {
    throw new CommunityError(400, 'EMPTY_CONTENT', 'Nội dung bài viết không được để trống.');
  }

  const mentioned = Array.from(cleanContent.matchAll(/\$([A-Z0-9.-]{1,16})\b/gi), (m) => m[1].toUpperCase());
  const taggedSymbols = Array.from(new Set(mentioned)).slice(0, 10);
  const mod = moderateMemberPost(cleanContent);
  const editedAt = new Date().toISOString();

  const updated = await prisma.post.update({
    where: { id: existing.id },
    data: {
      content: cleanContent,
      taggedSymbols,
      stanceTag: params.stanceTag !== undefined ? params.stanceTag : existing.stanceTag,
      status: mod.status,
      metadata: {
        ...prevMeta,
        images: nextImages,
        moderationFlags: mod.flags,
        editedAt,
      } as unknown as object,
    },
    select: { id: true, content: true, taggedSymbols: true, stanceTag: true, status: true },
  });

  if (redisService.isConnected()) {
    await redisService.getClient().del('community:stream:anon:hot:v1').catch(() => {});
  }

  return { ...updated, images: nextImages, editedAt };
}

export async function deleteMemberPost(params: { userId: string; postId: string }) {
  const existing = await prisma.post.findUnique({
    where: { id: params.postId },
    select: { id: true, authorId: true },
  });
  if (!existing) throw new CommunityError(404, 'POST_NOT_FOUND', 'Không tìm thấy bài viết.');

  const isAdmin = existing.authorId === params.userId ? false : await isUserAdminRole(params.userId);
  if (existing.authorId !== params.userId && !isAdmin) {
    throw new CommunityError(403, 'FORBIDDEN', 'Bạn không có quyền xóa bài viết này.');
  }

  await prisma.$transaction(async (tx: any) => {
    await tx.comment.deleteMany({ where: { postId: existing.id } });
    await tx.reaction.deleteMany({ where: { postId: existing.id } });
    if (tx.communityBookmark?.deleteMany) {
      await tx.communityBookmark.deleteMany({ where: { postId: existing.id } });
    }
    if (tx.communityPollVote?.deleteMany) {
      await tx.communityPollVote.deleteMany({ where: { postId: existing.id } });
    }
    await tx.post.delete({ where: { id: existing.id } });
  });

  if (redisService.isConnected()) {
    await redisService.getClient().del('community:stream:anon:hot:v1').catch(() => {});
  }

  return { deleted: true, postId: existing.id };
}

export async function togglePostReaction(params: {
  userId: string;
  postId: string;
  type?: string | null;
}) {
  const post = await prisma.post.findUnique({ where: { id: params.postId }, select: { id: true } });
  if (!post) throw new CommunityError(404, 'POST_NOT_FOUND', 'Không tìm thấy bài viết.');

  const nextType = normalizePostReactionType(params.type);
  const existing = await prisma.reaction.findUnique({
    where: { userId_postId: { userId: params.userId, postId: params.postId } },
  });

  let action: 'added' | 'removed' | 'switched';
  let myReaction: PostReactionType | null = nextType;

  await prisma.$transaction(async (tx: any) => {
    if (!existing) {
      await tx.reaction.create({
        data: { userId: params.userId, postId: params.postId, type: nextType },
      });
      await tx.post.update({ where: { id: params.postId }, data: { likesCount: { increment: 1 } } });
      action = 'added';
    } else if (normalizePostReactionType(existing.type) === nextType) {
      await tx.reaction.delete({ where: { id: existing.id } });
      await tx.post.update({ where: { id: params.postId }, data: { likesCount: { decrement: 1 } } });
      action = 'removed';
      myReaction = null;
    } else {
      await tx.reaction.update({ where: { id: existing.id }, data: { type: nextType } });
      action = 'switched';
    }
  });

  const allRx = await prisma.reaction.findMany({
    where: { postId: params.postId },
    select: { type: true },
  });

  return {
    success: true,
    postId: params.postId,
    action: action!,
    myReaction,
    reactionSummary: buildPostReactionSummary(allRx),
  };
}

export async function togglePostBookmark(params: { userId: string; postId: string }) {
  const post = await prisma.post.findUnique({ where: { id: params.postId }, select: { id: true } });
  if (!post) throw new CommunityError(404, 'POST_NOT_FOUND', 'Không tìm thấy bài viết.');

  const existing = await prisma.communityBookmark.findUnique({
    where: { userId_postId: { userId: params.userId, postId: params.postId } },
  });
  if (existing) {
    await prisma.communityBookmark.delete({ where: { id: existing.id } });
    return { postId: params.postId, bookmarked: false };
  }
  await prisma.communityBookmark.create({
    data: { userId: params.userId, postId: params.postId },
  });
  return { postId: params.postId, bookmarked: true };
}

export async function voteOnPostPoll(params: {
  userId: string;
  postId: string;
  optionId: string;
}): Promise<PostPollDto> {
  const post = await prisma.post.findUnique({
    where: { id: params.postId },
    select: { id: true, metadata: true },
  });
  if (!post) throw new CommunityError(404, 'POST_NOT_FOUND', 'Không tìm thấy bài viết.');

  const meta = (post.metadata as Record<string, unknown> | null) ?? {};
  const storedPoll = (meta.poll as StoredPollMeta | undefined) ?? null;
  if (!storedPoll || !Array.isArray(storedPoll.options) || storedPoll.options.length < 2) {
    throw new CommunityError(400, 'NO_POLL', 'Bài viết này không có bình chọn.');
  }
  if (storedPoll.endsAt && Date.parse(storedPoll.endsAt) <= Date.now()) {
    throw new CommunityError(400, 'POLL_EXPIRED', 'Bình chọn này đã kết thúc.');
  }
  if (!storedPoll.options.some((o) => o.id === params.optionId)) {
    throw new CommunityError(400, 'INVALID_POLL_OPTION', 'Lựa chọn bình chọn không hợp lệ.');
  }

  await prisma.communityPollVote.upsert({
    where: { postId_userId: { postId: params.postId, userId: params.userId } },
    update: { optionId: params.optionId },
    create: { postId: params.postId, userId: params.userId, optionId: params.optionId },
  });

  const allVotes = await prisma.communityPollVote.findMany({
    where: { postId: params.postId },
    select: { userId: true, optionId: true },
  });

  const dto = buildPollDto(storedPoll, allVotes, params.userId);
  if (!dto) throw new CommunityError(500, 'POLL_ERROR', 'Không thể cập nhật kết quả bình chọn.');
  return dto;
}

export interface ThreadedCommentDto {
  id: string;
  postId: string;
  parentCommentId: string | null;
  authorId: string;
  content: string;
  createdAt: string;
  likesCount: number;
  likedByMe: boolean;
  authorIsAi: boolean;
  verdicts: EvaluatedClaimVerdict[] | null;
  author: {
    id: string;
    displayName: string | null;
    planCode: string | null;
  };
  replies: ThreadedCommentDto[];
}

export async function getThreadedPostComments(params: {
  postId: string;
  userId?: string | null;
  sort?: 'top' | 'new';
}) {
  const post = await prisma.post.findUnique({
    where: { id: params.postId },
    select: {
      id: true,
      metadata: true,
      comments: {
        include: {
          author: { select: { id: true, displayName: true, email: true, role: true } },
          _count: { select: { reactions: true } },
        },
        orderBy: { createdAt: 'asc' },
        take: 200,
      },
    },
  });
  if (!post) throw new CommunityError(404, 'POST_NOT_FOUND', 'Không tìm thấy bài viết.');

  const meta = (post.metadata as Record<string, unknown> | null) ?? {};
  const aiReplyMeta = (meta.aiReply as Record<string, unknown> | null) ?? null;
  const aiReplyCommentId = typeof aiReplyMeta?.commentId === 'string' ? aiReplyMeta.commentId : null;
  const aiReplyHidden = Boolean(aiReplyMeta?.hiddenByAuthor);
  const aiReplyVerdicts = Array.isArray(aiReplyMeta?.verdicts)
    ? (aiReplyMeta.verdicts as EvaluatedClaimVerdict[])
    : null;
  const botEmailLower = config.communityDesk.botEmail.toLowerCase();

  const visible = post.comments.filter(
    (c) => !(aiReplyHidden && aiReplyCommentId && c.id === aiReplyCommentId),
  );

  const commentIds = visible.map((c) => c.id);
  const authorIds = Array.from(new Set(visible.map((c) => c.authorId)));

  const [activeSubs, myCommentReactions] = await Promise.all([
    authorIds.length > 0 && typeof (prisma as any).userSubscription?.findMany === 'function'
      ? prisma.userSubscription
          .findMany({
            where: {
              userId: { in: authorIds },
              status: 'ACTIVE',
              currentPeriodEnd: { gt: new Date() },
            },
            select: { userId: true, planCode: true },
          })
          .catch(() => [])
      : [],
    params.userId && commentIds.length > 0
      ? prisma.reaction
          .findMany({
            where: { userId: params.userId, commentId: { in: commentIds } },
            select: { commentId: true },
          })
          .catch(() => [])
      : [],
  ]);

  const planMap = new Map(activeSubs.map((s) => [s.userId, s.planCode]));
  const likedCommentSet = new Set(myCommentReactions.map((r) => r.commentId).filter((x): x is string => Boolean(x)));

  const nodeMap = new Map<string, ThreadedCommentDto>();
  for (const c of visible) {
    const authorIsAi =
      c.id === aiReplyCommentId ||
      c.author.email.toLowerCase() === botEmailLower ||
      c.author.role.toUpperCase() === 'BOT';
    nodeMap.set(c.id, {
      id: c.id,
      postId: c.postId,
      parentCommentId: c.parentCommentId ?? null,
      authorId: c.authorId,
      content: c.content,
      createdAt: c.createdAt.toISOString(),
      likesCount: c._count.reactions,
      likedByMe: likedCommentSet.has(c.id),
      authorIsAi,
      verdicts: c.id === aiReplyCommentId ? aiReplyVerdicts : null,
      author: {
        id: c.author.id,
        displayName: authorIsAi ? config.communityDesk.botDisplayName : c.author.displayName,
        planCode: authorIsAi ? null : planMap.get(c.authorId) ?? 'FREE',
      },
      replies: [],
    });
  }

  // Build 2-level tree (any reply to a reply rolls cleanly under its root parent so depth stays <= 2 like IG/FB)
  const roots: ThreadedCommentDto[] = [];
  for (const node of nodeMap.values()) {
    if (node.parentCommentId && nodeMap.has(node.parentCommentId)) {
      let rootParent = nodeMap.get(node.parentCommentId)!;
      if (rootParent.parentCommentId && nodeMap.has(rootParent.parentCommentId)) {
        rootParent = nodeMap.get(rootParent.parentCommentId)!;
      }
      rootParent.replies.push(node);
    } else {
      roots.push(node);
    }
  }

  // Sort roots: human comments ALWAYS ahead of AI reply; within human, sort by 'top' or 'new'
  const sortMode = params.sort === 'new' ? 'new' : 'top';
  roots.sort((a, b) => {
    if (a.authorIsAi !== b.authorIsAi) return Number(a.authorIsAi) - Number(b.authorIsAi);
    if (sortMode === 'new') {
      return Date.parse(b.createdAt) - Date.parse(a.createdAt);
    }
    const scoreA = a.likesCount * 2 + a.replies.length * 3;
    const scoreB = b.likesCount * 2 + b.replies.length * 3;
    if (scoreA !== scoreB) return scoreB - scoreA;
    return Date.parse(a.createdAt) - Date.parse(b.createdAt);
  });

  return {
    postId: post.id,
    commentsCount: visible.length,
    comments: roots,
  };
}

export async function searchCommunitySymbols(q: string, limit = 8) {
  const clean = (q || '').trim().toUpperCase();
  const take = Math.min(Math.max(limit, 1), 15);
  const rows = await prisma.stock.findMany({
    where: clean
      ? {
          OR: [
            { symbol: { startsWith: clean, mode: 'insensitive' } },
            { name: { contains: clean, mode: 'insensitive' } },
          ],
        }
      : undefined,
    orderBy: [{ marketCap: 'desc' }, { symbol: 'asc' }],
    take: take * 2,
    select: { symbol: true, name: true, exchange: true, refPrice: true },
  });

  rows.sort((a, b) => {
    if (!clean) return 0;
    const aExact = a.symbol.toUpperCase() === clean ? 0 : a.symbol.toUpperCase().startsWith(clean) ? 1 : 2;
    const bExact = b.symbol.toUpperCase() === clean ? 0 : b.symbol.toUpperCase().startsWith(clean) ? 1 : 2;
    return aExact - bExact;
  });

  return rows.slice(0, take).map((r) => ({
    symbol: r.symbol,
    name: r.name,
    exchange: r.exchange,
    refPrice: r.refPrice != null ? Number(r.refPrice) : null,
  }));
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
