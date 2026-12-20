import { apiClient } from "./client"
import { clientCached, invalidateClientCache } from "./cache-store"

export type ArenaPeriod = "30d" | "90d" | "all"
export type ArenaSortBy = "return" | "risk" | "drawdown"

export interface ArenaCompetitor {
  id: string
  displayName: string
  isAiFund: boolean
  isMe: boolean
  planCode: string | null
  rank: number
  navVnd: number
  returnPct: number
  allTimeReturnPct: number
  maxDrawdownPct: number
  riskScore: number
  alphaVsAiPct: number
  totalTrades: number
  openPositionsCount: number
  winRate: number | null
  topSymbols: string[]
  qualified: boolean
  beatsAi: boolean
  tierBadge: string
}
export type ArenaCompetitorDto = ArenaCompetitor

export interface ArenaLeaderboardResponse {
  period: ArenaPeriod
  sortBy: ArenaSortBy
  seasonLabel: string
  qualifyMinTrades: number
  asOf: string
  totalCompetitors: number
  qualifiedCount: number
  beatingAiCount: number
  aiFund: ArenaCompetitor
  me: (ArenaCompetitor & { arenaPublic: boolean }) | null
  entries: ArenaCompetitor[]
}

export interface ArenaHeadToHeadOpponent {
  id: string
  displayName: string
  isAiFund: boolean
  rank: number | null
  navVnd: number
  returnPct: number
  maxDrawdownPct: number
  riskScore: number
  totalTrades: number
  openPositionsCount: number
  winRate: number | null
  tierBadge: string
  planCode: string | null
}

export interface ArenaHeadToHeadResponse {
  period: ArenaPeriod
  asOf: string
  myRank: number | null
  totalCompetitors: number
  myNav: number
  aiNav: number
  myReturnPct: number
  aiReturnPct: number
  vniReturnPct: number | null
  alphaVsAiPct: number
  myMaxDrawdownPct: number
  aiMaxDrawdownPct: number
  myRiskScore: number
  aiRiskScore: number
  myTrades: number
  myWinRate: number | null
  aiOpenPositions: number
  aiDrawdownTier: string
  opponent: ArenaHeadToHeadOpponent
  series: Array<{
    date: string
    userPct: number
    aiPct: number
    vniPct: number | null
  }>
}

export interface ArenaRivalInsightResponse {
  targetId: string
  displayName: string
  isAiFund: boolean
  arenaPublic: boolean
  lockedDetail: boolean
  viewerPlanCode: string
  summary: {
    rank: number | null
    navVnd: number
    returnPct: number
    allTimeReturnPct: number
    maxDrawdownPct: number
    riskScore: number
    totalTrades: number
    winRate: number | null
    tierBadge: string
    topSymbols: string[]
  }
  openPositions: Array<{
    symbol: string
    weightPct: number
    pnlPct: number
  }>
  recentTrades: Array<{
    id: string
    symbol: string
    side: "BUY" | "SELL"
    quantity: number
    price: number
    executedAt: string
  }>
}

export interface VerifiedPositionSnapshot {
  symbol: string
  status: "HOLDING" | "CLOSED"
  avgPrice: number
  markPrice: number
  pnlPct: number
  quantity: number
  arenaRank: number | null
  arenaReturnPct: number | null
  verifiedAt: string
}

export interface ArenaPublicProfileResponse {
  userId: string
  arenaPublic: boolean
  isOwner: boolean
  stats: {
    rank: number | null
    totalCompetitors: number
    navVnd: number
    returnPct: number
    alphaVsAiPct: number
    beatsAi: boolean
    totalTrades: number
    winRate: number | null
    qualified: boolean
    tierBadge: string
    openPositions: Array<{
      symbol: string
      weightPct: number
      pnlPct: number
    }>
  } | null
}

export const arenaApi = {
  leaderboard: (period: ArenaPeriod = "all", limit = 30, sortBy: ArenaSortBy = "return") =>
    clientCached(`arena:leaderboard:${period}:${sortBy}:${limit}`, 15_000, () =>
      apiClient
        .get<ArenaLeaderboardResponse>("/arena/leaderboard", {
          params: { period, limit, sortBy },
        })
        .then((r) => r.data),
    ),

  headToHead: (period: ArenaPeriod = "all", opponentId?: string | null) =>
    clientCached(`arena:h2h:${period}:${opponentId || "AI"}`, 15_000, () =>
      apiClient
        .get<ArenaHeadToHeadResponse>("/arena/head-to-head", {
          params: opponentId ? { period, opponentId } : { period },
        })
        .then((r) => r.data),
    ),

  rivalInsight: (targetId: string, period: ArenaPeriod = "all") =>
    apiClient
      .get<ArenaRivalInsightResponse>(`/arena/rival/${encodeURIComponent(targetId)}`, {
        params: { period },
      })
      .then((r) => r.data),

  updatePrivacy: (arenaPublic: boolean) =>
    apiClient.patch<{ arenaPublic: boolean }>("/arena/privacy", { arenaPublic }).then((r) => {
      invalidateClientCache("arena:")
      return r.data
    }),

  profile: (userId: string) =>
    apiClient
      .get<ArenaPublicProfileResponse>(`/arena/profile/${encodeURIComponent(userId)}`)
      .then((r) => r.data),

  verifiedPosition: (symbol: string) =>
    apiClient
      .get<{ symbol: string; verifiedPosition: VerifiedPositionSnapshot | null }>(
        `/arena/verified-position/${encodeURIComponent(symbol.trim().toUpperCase())}`,
      )
      .then((r) => r.data),
}
