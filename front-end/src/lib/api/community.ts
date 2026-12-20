import { API_BASE, apiClient } from "./client"
import type { VerifiedPositionSnapshot } from "./arena"

export type NewsEventCategory =
  | "EARNINGS"
  | "DIVIDEND_CAPITAL"
  | "PROJECT_CONTRACT"
  | "LEGAL_GOVERNANCE"
  | "MARKET_FLOW"
  | "MACRO_POLICY"
export type NewsReactionVoteType = "BULLISH_LONG_TERM" | "SHORT_TERM_NOISE" | "FUNDAMENTAL_RISK"
export type PostStanceTag = "ACCUMULATE" | "WATCH" | "OVERVALUED"
export type StreamTabType = "hot" | "new" | "following" | "needs_view" | "saved"
export type WireFilterType = "material" | "all"
export type MemberPostKindType = "THESIS" | "QUESTION" | "COUNTER"
export type ClaimVerdictCode = "MATCH" | "NEAR" | "MISMATCH" | "STALE" | "NO_DATA"
export type PostReactionType = "LIKE" | "INSIGHTFUL" | "BULLISH" | "SKEPTICAL" | "FIRE"

export interface PostImageAttachment {
  key: string
  url: string
  width: number | null
  height: number | null
  alt: string | null
}

export interface PostPollOptionDto {
  id: string
  label: string
  votes: number
  pct: number
}

export interface PostPollDto {
  options: PostPollOptionDto[]
  totalVotes: number
  endsAt: string | null
  isExpired: boolean
  myOptionId: string | null
}

export interface PostReactionSummary {
  total: number
  counts: Record<PostReactionType, number>
  topTypes: PostReactionType[]
}

export interface SymbolSearchItem {
  symbol: string
  name: string | null
  exchange: string | null
  refPrice: number | null
}

export interface UploadedMediaResponse {
  key: string
  url: string
  mime: string
  sizeBytes: number
  width: number | null
  height: number | null
  storage: "r2" | "local"
}

export function resolveCommunityMediaUrl(url: string): string {
  const clean = (url || "").trim()
  if (!clean) return ""
  if (/^https?:\/\//i.test(clean) || clean.startsWith("data:")) return clean
  if (clean.startsWith("/api/v1/")) {
    const base = API_BASE.replace(/\/+$/, "")
    return `${base}${clean.slice("/api/v1".length)}`
  }
  return clean
}

export interface CommunityValuationSnapshot {
  symbol: string
  price: number | null
  changePct: number | null
  pe: number | null
  pb: number | null
  roe: number | null
  debtEquity: number | null
  grossMargin: number | null
  yoyRevenueGrowth: number | null
  yoyEarningsGrowth: number | null
  ratioDate: string | null
}

export interface QuarterlyRatioPoint {
  ratioDate: string
  pe: number | null
  pb: number | null
  roe: number | null
  grossMargin: number | null
  yoyRevenueGrowth: number | null
  yoyEarningsGrowth: number | null
}

export function extractApiErrorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === "object") {
    const record = err as {
      message?: unknown
      error?: unknown
      response?: { data?: { message?: unknown; error?: unknown } }
    }
    const msg = record.response?.data?.message ?? record.response?.data?.error ?? record.message ?? record.error
    if (typeof msg === "string" && msg.trim()) return msg
  }
  if (err instanceof Error && err.message.trim()) return err.message
  return fallback
}

export interface NewsReactionBreakdown {
  total: number
  counts: {
    BULLISH_LONG_TERM: number
    SHORT_TERM_NOISE: number
    FUNDAMENTAL_RISK: number
  }
  pcts: {
    BULLISH_LONG_TERM: number
    SHORT_TERM_NOISE: number
    FUNDAMENTAL_RISK: number
  }
}

export interface EvaluatedClaimVerdict {
  id: string
  ticker: string
  metric: string
  metricLabel: string
  claimedValue: number
  claimedDisplay: string
  systemValue: number | null
  systemDisplay: string | null
  systemPeriod: string | null
  verdict: ClaimVerdictCode
  quote: string
}

export interface ComposerHintItem {
  ticker: string
  metric: string
  metricLabel: string
  claimedDisplay: string
  systemDisplay: string
  systemPeriod: string | null
  message: string
}

export interface StreamCommentPreview {
  id: string
  authorId: string
  authorName: string
  authorIsAi: boolean
  authorPlanCode: string | null
  content: string
  createdAt: string
  verdicts?: EvaluatedClaimVerdict[] | null
}

export interface StreamQuotedArticle {
  docId: number
  symbol: string
  title: string
  source: string
  coverImage?: string | null
  publishedAt: string
}

export interface StreamQuotedPost {
  postId: string
  authorName: string
  excerpt: string
  taggedSymbols: string[]
  createdAt: string
}

export interface StreamPostEntry {
  kind: "AI_BRIEF" | "AI_DIGEST" | "USER_THESIS"
  id: string
  status: string
  pinned: boolean
  hotScore: number
  authorId: string
  authorName: string
  authorIsAi: boolean
  authorPlanCode: string | null
  content: string
  taggedSymbols: string[]
  postType: MemberPostKindType | null
  stanceTag: PostStanceTag | null
  format: string | null
  digestType: string | null
  periodLabel?: string | null
  sourceNote?: string | null
  headline: string | null
  coverImage?: string | null
  impactLean: string | null
  criticAvg: number | null
  moderationFlags: string[]
  dataSnapshot: CommunityValuationSnapshot | null
  liveValuation: CommunityValuationSnapshot | null
  quotedArticle: StreamQuotedArticle | null
  quotedPost: StreamQuotedPost | null
  counterCount: number
  likesCount: number
  likedByMe: boolean
  myReaction?: PostReactionType | null
  reactionSummary?: PostReactionSummary
  bookmarkedByMe?: boolean
  images?: PostImageAttachment[]
  poll?: PostPollDto | null
  verifiedPosition?: VerifiedPositionSnapshot | null
  canEdit?: boolean
  canDelete?: boolean
  editedAt?: string | null
  commentsCount: number
  topComments: StreamCommentPreview[]
  reactions: NewsReactionBreakdown | null
  myVote: NewsReactionVoteType | null
  aiReplyHidden: boolean
  canHideAiReply: boolean
  createdAt: string
}

export interface StreamStoryEntry {
  kind: "STORY"
  id: string
  storyId: string
  storyType: string
  hotScore: number
  symbols: string[]
  industry: string | null
  headline: string
  why: string | null
  coverImage?: string | null
  primaryDocId: number | null
  docIds: number[]
  timelineDocs: Array<{ docId: number; title: string; source: string; publishedAt: string }>
  sourceCount: number
  primarySource: string
  eventCategory: NewsEventCategory
  score: number
  valuation: CommunityValuationSnapshot | null
  reactions: NewsReactionBreakdown
  myVote: NewsReactionVoteType | null
  commentsCount: number
  createdAt: string
}

export type CommunityStreamEntry = StreamPostEntry | StreamStoryEntry

export interface CommunityStreamResponse {
  tab: StreamTabType
  items: CommunityStreamEntry[]
  nextOffset: number
  hasMore: boolean
  followingEmpty: boolean
  savedEmpty?: boolean
  isAdmin: boolean
}

export interface WireItemDto {
  docId: number
  symbol: string
  title: string
  source: string
  coverImage?: string | null
  eventCategory: NewsEventCategory
  tier: "WIRE" | "CANDIDATE"
  materiality: string | null
  insiderEvent: boolean
  publishedAt: string
}

export interface LiveNewsWireResponse {
  filter: WireFilterType
  items: WireItemDto[]
  adminFilings: WireItemDto[]
  adminFilingsCount: number
  nextOffset: number
  hasMore: boolean
}

export interface NewsDetailResponse {
  docId: number
  symbol: string
  title: string
  url?: string | null
  source: string
  eventCategory: NewsEventCategory
  coverImage?: string | null
  publishedAt: string
  paragraphs: string[]
  triageSummary?: string | null
  valuation: CommunityValuationSnapshot | null
  quarterlyHistory: QuarterlyRatioPoint[]
  priceMomentum: {
    return5dPct: number | null
    return20dPct: number | null
    latestDate: string | null
  }
  officialDisclosures: Array<{
    title: string
    docType: string
    publishedDate: string | null
  }>
  reactions: NewsReactionBreakdown
  myVote: NewsReactionVoteType | null
  threadPostId: string | null
  commentsCount: number
}

export interface FundamentalAnalystRank {
  id: string
  displayName: string
  planCode?: string
  postCount: number
  reactionCount: number
  newsCommentsCount: number
  newsVotesCount: number
  reputationScore: number
  rank: string
}

export interface CommunityCommentDto {
  id: string
  postId: string
  parentCommentId?: string | null
  authorId: string
  content: string
  createdAt: string
  likesCount?: number
  likedByMe?: boolean
  authorIsAi?: boolean
  verdicts?: EvaluatedClaimVerdict[] | null
  author?: { id: string; displayName?: string | null; planCode?: string | null }
  replies?: ThreadedCommentDto[]
}

export interface ThreadedCommentDto extends CommunityCommentDto {
  parentCommentId: string | null
  likesCount: number
  likedByMe: boolean
  authorIsAi: boolean
  replies: ThreadedCommentDto[]
}

export interface AnalystProfileResponse {
  id: string
  displayName: string
  planCode?: string
  joinedAt: string
  rank: string
  reputationScore: number
  stats: {
    postCount: number
    reactionCount: number
    newsCommentsCount: number
    newsVotesCount: number
  }
  recentNewsComments: Array<{
    id: string
    docId: number | null
    symbol: string
    articleTitle: string
    commentText: string
    createdAt: string
  }>
  recentPosts: Array<{
    id: string
    content: string
    taggedSymbols: string[]
    stanceTag: PostStanceTag | null
    likesCount: number
    commentsCount: number
    createdAt: string
  }>
}

export interface UserWatchlistDto {
  id: string
  name: string
  symbols: string[]
}

export interface CreateMemberPostPayload {
  content: string
  taggedSymbols?: string[]
  stanceTag?: PostStanceTag | null
  kind?: MemberPostKindType
  quotedDocId?: number | null
  quotedPostId?: string | null
  allowAiReply?: boolean
  images?: PostImageAttachment[]
  poll?: { options: string[]; durationDays?: number } | null
  attachVerifiedPosition?: boolean
}

export interface CreateMemberPostResponse {
  id: string
  status: string
  heldForModeration?: boolean
  moderationFlags?: string[]
}

export const communityApi = {
  stream: (
    params: {
      tab?: StreamTabType
      symbol?: string
      q?: string
      offset?: number
      limit?: number
    } = {},
  ) => apiClient.get<CommunityStreamResponse>("/community/stream", { params }).then((r) => r.data),

  wire: (
    params: {
      filter?: WireFilterType
      symbol?: string
      q?: string
      offset?: number
      limit?: number
    } = {},
  ) => apiClient.get<LiveNewsWireResponse>("/community/wire", { params }).then((r) => r.data),

  composerHints: (text: string, symbol?: string) =>
    apiClient
      .get<{ hints: ComposerHintItem[]; detectedSymbols: string[] }>("/community/composer/hints", {
        params: { text, ...(symbol ? { symbol } : {}) },
      })
      .then((r) => r.data),

  newsDetail: (docId: number) =>
    apiClient.get<NewsDetailResponse>(`/community/news/${docId}`, { timeout: 20_000 }).then((r) => r.data),

  voteNews: (docId: number, vote: NewsReactionVoteType) =>
    apiClient
      .post<{ docId: number; myVote: NewsReactionVoteType; reactions: NewsReactionBreakdown }>(
        `/community/news/${docId}/vote`,
        { vote },
      )
      .then((r) => r.data),

  newsComments: (docId: number) =>
    apiClient
      .get<{ docId: number; postId: string | null; commentsCount: number; comments: CommunityCommentDto[] }>(
        `/community/news/${docId}/comments`,
      )
      .then((r) => r.data),

  addNewsComment: (docId: number, content: string) =>
    apiClient
      .post<{ comment: CommunityCommentDto; postId: string }>(`/community/news/${docId}/comments`, {
        content,
      })
      .then((r) => r.data),

  leaderboard: (limit = 10) =>
    apiClient
      .get<{ analysts: FundamentalAnalystRank[] }>("/community/leaderboard", { params: { limit } })
      .then((r) => r.data),

  profile: (id: string) =>
    apiClient.get<AnalystProfileResponse>(`/community/profile/${encodeURIComponent(id)}`).then((r) => r.data),

  postDetail: (postId: string) =>
    apiClient
      .get<{
        id: string
        authorId: string
        content: string
        taggedSymbols: string[]
        stanceTag: PostStanceTag | null
        postKind: string
        status?: string
        likesCount: number
        commentsCount: number
        createdAt: string
        author: { id: string; displayName?: string | null }
        headline?: string | null
        coverImage?: string | null
        digestType?: string | null
        periodLabel?: string | null
        sourceNote?: string | null
        images?: PostImageAttachment[]
        authorIsAi?: boolean
        aiReplyHidden?: boolean
        canHideAiReply?: boolean
      }>(`/community/posts/${encodeURIComponent(postId)}`)
      .then((r) => r.data),

  postComments: (postId: string, sort: "top" | "new" = "top") =>
    apiClient
      .get<{ postId: string; commentsCount: number; comments: ThreadedCommentDto[] }>(
        `/community/posts/${encodeURIComponent(postId)}/comments`,
        { params: { sort } },
      )
      .then((r) => r.data),

  addPostComment: (postId: string, content: string, parentCommentId?: string | null) =>
    apiClient
      .post<ThreadedCommentDto>(`/community/posts/${encodeURIComponent(postId)}/comments`, {
        content,
        ...(parentCommentId ? { parentCommentId } : {}),
      })
      .then((r) => r.data),

  reactComment: (commentId: string) =>
    apiClient
      .post<{ success: boolean; action: "added" | "removed"; likesCount: number }>(
        `/community/comments/${encodeURIComponent(commentId)}/react`,
      )
      .then((r) => r.data),

  searchSymbols: (q: string, limit = 8) =>
    apiClient
      .get<{ symbols: SymbolSearchItem[] }>("/community/symbols/search", { params: { q, limit } })
      .then((r) => r.data),

  uploadMedia: (dataUrl: string, width?: number | null, height?: number | null) =>
    apiClient
      .post<UploadedMediaResponse>("/community/media", { dataUrl, width, height }, { timeout: 30_000 })
      .then((r) => r.data),

  createPost: (body: CreateMemberPostPayload) =>
    apiClient.post<CreateMemberPostResponse>("/community/posts", body).then((r) => r.data),

  updatePost: (
    postId: string,
    body: { content: string; stanceTag?: PostStanceTag | null; images?: PostImageAttachment[] },
  ) =>
    apiClient
      .patch<{
        success: boolean
        post: {
          id: string
          content: string
          taggedSymbols: string[]
          stanceTag: PostStanceTag | null
          status: string
          images: PostImageAttachment[]
          editedAt: string
        }
      }>(`/community/posts/${encodeURIComponent(postId)}`, body)
      .then((r) => r.data),

  deletePost: (postId: string) =>
    apiClient
      .delete<{ success: boolean; deleted: boolean; postId: string }>(
        `/community/posts/${encodeURIComponent(postId)}`,
      )
      .then((r) => r.data),

  toggleBookmark: (postId: string) =>
    apiClient
      .post<{ success: boolean; postId: string; bookmarked: boolean }>(
        `/community/posts/${encodeURIComponent(postId)}/bookmark`,
      )
      .then((r) => r.data),

  votePoll: (postId: string, optionId: string) =>
    apiClient
      .post<{ success: boolean; postId: string; poll: PostPollDto }>(
        `/community/posts/${encodeURIComponent(postId)}/poll-vote`,
        { optionId },
      )
      .then((r) => r.data),

  reviewPost: (postId: string, action: "APPROVE" | "REJECT", reason?: string) =>
    apiClient
      .post<{ success: boolean; post: { id: string; status: string } }>(
        `/community/posts/${encodeURIComponent(postId)}/review`,
        { action, reason },
      )
      .then((r) => r.data),

  hideAiReply: (postId: string) =>
    apiClient
      .post<{ success: boolean; postId: string; hidden: boolean }>(
        `/community/posts/${encodeURIComponent(postId)}/hide-ai-reply`,
      )
      .then((r) => r.data),

  react: (id: string, type: PostReactionType = "LIKE") =>
    apiClient
      .post<{
        success: boolean
        postId: string
        action: "added" | "removed" | "switched"
        myReaction: PostReactionType | null
        reactionSummary: PostReactionSummary
      }>(`/community/posts/${encodeURIComponent(id)}/react`, { type })
      .then((r) => r.data),

  watchlists: () => apiClient.get<UserWatchlistDto[]>("/workspace/watchlists").then((r) => r.data),

  createWatchlist: (name: string, symbols: string[]) =>
    apiClient.post<UserWatchlistDto>("/workspace/watchlists", { name, symbols }).then((r) => r.data),

  updateWatchlist: (id: string, symbols: string[]) =>
    apiClient.patch<UserWatchlistDto>(`/workspace/watchlists/${encodeURIComponent(id)}`, { symbols }).then((r) => r.data),
}
