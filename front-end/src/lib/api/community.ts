import { apiClient } from "./client"

export type FeedScopeType = "all" | "corporate" | "macro"
export type NewsEventCategory =
  | "EARNINGS"
  | "DIVIDEND_CAPITAL"
  | "PROJECT_CONTRACT"
  | "LEGAL_GOVERNANCE"
  | "MARKET_FLOW"
  | "MACRO_POLICY"
export type FeedCategoryFilter = "ALL" | NewsEventCategory
export type NewsReactionVoteType = "BULLISH_LONG_TERM" | "SHORT_TERM_NOISE" | "FUNDAMENTAL_RISK"
export type PostStanceTag = "ACCUMULATE" | "WATCH" | "OVERVALUED"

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
  if (err instanceof Error && err.message.trim()) return err.message
  if (err && typeof err === "object") {
    const record = err as {
      message?: unknown
      error?: unknown
      response?: { data?: { message?: unknown; error?: unknown } }
    }
    const msg = record.response?.data?.message ?? record.response?.data?.error ?? record.message ?? record.error
    if (typeof msg === "string" && msg.trim()) return msg
  }
  return fallback
}

export interface CommunityNewsAnalysisPayload {
  scope?: "COMPANY" | "MULTI_COMPANY" | "SECTOR" | "MARKET" | "MACRO" | "GLOBAL"
  primary_event?: string
  horizon_tag: "LONG_TERM_MOAT" | "CYCLICAL_SHIFT" | "SHORT_TERM_NOISE"
  impact_polarity: "POSITIVE" | "NEUTRAL" | "NEGATIVE"
  materiality_level: "HIGH" | "MEDIUM" | "LOW"
  magnitude?: number
  evidence_strength?: "HIGH" | "MEDIUM" | "LOW"
  affected_entities?: Array<{
    name: string
    type: "COMPANY" | "SECTOR" | "MACRO"
    impact: "POSITIVE" | "NEGATIVE" | "NEUTRAL"
  }>
  core_fundamental_takeaway: string
  financial_transmission?: {
    revenue_and_margin: string
    cashflow_and_balance_sheet: string
    sentiment_vs_fundamental: string
  }
  bull_case_catalyst: string
  bull_case_points?: string[]
  bear_case_risk: string
  bear_case_points?: string[]
  valuation_context_note: string
  next_bctc_metric_to_watch: string
  bctc_verification_checklist?: string[]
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

export interface NewsAiAnalysisBlock {
  cached: boolean
  degraded: boolean
  degradedReason?: string
  providerSlot: string
  model: string
  payload: CommunityNewsAnalysisPayload
  createdAt: string
}

export interface NewsFeedItemData {
  id: string
  docId: number
  symbol: string
  title: string
  url?: string | null
  source: string
  eventCategory: NewsEventCategory
  coverImage?: string | null
  previewText?: string | null
  hasFullContent?: boolean
  publishedAt: string
  triage: {
    summary?: string | null
    materiality?: string | null
    direction?: string | null
    eventType?: string | null
    businessHorizon?: string | null
    persistence?: string | null
    investmentImpact?: number | null
  }
  aiAnalysis: NewsAiAnalysisBlock | null
  valuation: CommunityValuationSnapshot | null
  reactions: NewsReactionBreakdown
  myVote: NewsReactionVoteType | null
  threadPostId: string | null
  commentsCount: number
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
  aiAnalysis: NewsAiAnalysisBlock | null
  reactions: NewsReactionBreakdown
  myVote: NewsReactionVoteType | null
  threadPostId: string | null
  commentsCount: number
}

export interface NewsSyncResponse {
  success: boolean
  fetched: number
  inserted: number
  updated: number
  skippedCooldown?: boolean
  sources: string[]
}

export interface MemberPostItemData {
  id: string
  authorId: string
  authorName: string
  authorIsAi: boolean
  authorPlanCode?: string | null
  content: string
  taggedSymbols: string[]
  stanceTag: PostStanceTag | null
  primaryValuation: CommunityValuationSnapshot | null
  likesCount: number
  commentsCount: number
  likedByMe: boolean
  createdAt: string
}

export type UnifiedFeedItem =
  | { kind: "NEWS"; data: NewsFeedItemData }
  | { kind: "POST"; data: MemberPostItemData }

export interface UnifiedFeedResponse {
  items: UnifiedFeedItem[]
  scope: FeedScopeType
  category: FeedCategoryFilter
  offset: number
  nextOffset: number
  hasMore: boolean
  asOfDayIct?: string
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
  authorId: string
  content: string
  createdAt: string
  author?: { id: string; displayName?: string | null; planCode?: string }
}

export interface AnalyzeNewsApiResponse {
  docId: number
  symbol: string
  cached: boolean
  degraded: boolean
  degradedReason?: string
  providerSlot: string
  model: string
  analysis: CommunityNewsAnalysisPayload
  valuation: CommunityValuationSnapshot
  createdAt: string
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

export const communityApi = {
  feed: (
    params: {
      scope?: FeedScopeType
      category?: FeedCategoryFilter
      symbol?: string
      q?: string
      offset?: number
      limit?: number
    } = {},
  ) => apiClient.get<UnifiedFeedResponse>("/community/feed", { params }).then((r) => r.data),

  syncNews: () =>
    apiClient.post<NewsSyncResponse>("/community/news/sync", {}, { timeout: 60_000 }).then((r) => r.data),

  newsDetail: (docId: number) =>
    apiClient.get<NewsDetailResponse>(`/community/news/${docId}`, { timeout: 20_000 }).then((r) => r.data),

  analyzeNews: (docId: number) =>
    apiClient
      .post<AnalyzeNewsApiResponse>(`/community/news/${docId}/analyze`, {}, { timeout: 120_000 })
      .then((r) => r.data),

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

  posts: (params: { limit?: number; cursor?: string } = {}) =>
    apiClient.get("/community/posts", { params }).then((r) => r.data),

  postComments: (postId: string) =>
    apiClient
      .get<{ postId: string; commentsCount: number; comments: CommunityCommentDto[] }>(
        `/community/posts/${encodeURIComponent(postId)}/comments`,
      )
      .then((r) => r.data),

  addPostComment: (postId: string, content: string) =>
    apiClient
      .post<CommunityCommentDto>(`/community/posts/${encodeURIComponent(postId)}/comments`, { content })
      .then((r) => r.data),

  insights: () => apiClient.get("/community/insights").then((r) => r.data),

  experts: () => apiClient.get<FundamentalAnalystRank[]>("/community/experts/top").then((r) => r.data),

  createPost: (body: { content: string; taggedSymbols?: string[]; stanceTag?: PostStanceTag | null }) =>
    apiClient.post("/community/posts", body).then((r) => r.data),

  react: (id: string, type = "LIKE") =>
    apiClient.post(`/community/posts/${encodeURIComponent(id)}/react`, { type }).then((r) => r.data),

  watchlists: () => apiClient.get<UserWatchlistDto[]>("/workspace/watchlists").then((r) => r.data),

  createWatchlist: (name: string, symbols: string[]) =>
    apiClient.post<UserWatchlistDto>("/workspace/watchlists", { name, symbols }).then((r) => r.data),

  updateWatchlist: (id: string, symbols: string[]) =>
    apiClient.patch<UserWatchlistDto>(`/workspace/watchlists/${encodeURIComponent(id)}`, { symbols }).then((r) => r.data),
}
