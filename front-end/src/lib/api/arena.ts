import { apiClient } from "./client"
import { clientCached, invalidateClientCache } from "./cache-store"

export type ArenaPeriod = "30d" | "90d" | "all"

export interface ArenaCompetitorDto {
  id: string
  displayName: string
  isAiFund: boolean
  isMe: boolean
  planCode: string | null
  rank: number
  navVnd: number
  returnPct: number
  alphaVsAiPct: number
  totalTrades: number
  openPositionsCount: number
  winRate: number | null
  topSymbols: string[]
  qualified: boolean
  beatsAi: boolean
  tierBadge: string
}

export interface ArenaLeaderboardResponse {
  period: ArenaPeriod
  asOf: string
  totalCompetitors: number
  qualifiedCount: number
  beatingAiCount: number
  aiFund: ArenaCompetitorDto
  me: (ArenaCompetitorDto & { arenaPublic: boolean }) | null
  entries: ArenaCompetitorDto[]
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
  myTrades: number
  myWinRate: number | null
  aiOpenPositions: number
  aiDrawdownTier: string
  series: Array<{
    date: string
    userPct: number
    aiPct: number
    vniPct: number | null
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
    archivesCount: number
    openPositions: Array<{
      symbol: string
      weightPct: number
      pnlPct: number
    }>
  } | null
}

export const arenaApi = {
  leaderboard: (period: ArenaPeriod = "all", limit = 30) =>
    clientCached(`arena:leaderboard:${period}:${limit}`, 15_000, () =>
      apiClient
        .get<ArenaLeaderboardResponse>("/arena/leaderboard", { params: { period, limit } })
        .then((r) => r.data),
    ),

  headToHead: (period: ArenaPeriod = "all") =>
    clientCached(`arena:h2h:${period}`, 15_000, () =>
      apiClient
        .get<ArenaHeadToHeadResponse>("/arena/head-to-head", { params: { period } })
        .then((r) => r.data),
    ),

  updatePrivacy: (arenaPublic: boolean) =>
    apiClient.patch<{ arenaPublic: boolean }>("/arena/privacy", { arenaPublic }).then((r) => {
      invalidateClientCache("arena:")
      return r.data
    }),

  profile: (userId: string) =>
    clientCached(`arena:profile:${userId}`, 20_000, () =>
      apiClient
        .get<ArenaPublicProfileResponse>(`/arena/profile/${encodeURIComponent(userId)}`)
        .then((r) => r.data),
    ),

  verifiedPosition: (symbol: string) =>
    apiClient
      .get<{ symbol: string; verifiedPosition: VerifiedPositionSnapshot | null }>(
        `/arena/verified-position/${encodeURIComponent(symbol.toUpperCase())}`,
      )
      .then((r) => r.data),
}
