import { apiClient } from "./client"

export type ReplayScenarioMode = "RANDOM" | "CRASH_2022" | "BULL_2023" | "CONSOLIDATION_2024"
export type ReplayPlanTier = "FREE" | "PRO" | "PREMIUM"

export interface ReplayCandle {
  barIndex: number
  label: string
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface ReplayExecutedTrade {
  barIndex: number
  side: "BUY" | "SELL"
  quantity: number
  price: number
  fee: number
  tax: number
  pnlVnd: number | null
  pnlPct: number | null
  trigger?: "MANUAL" | "STOP_LOSS" | "TAKE_PROFIT"
}

export interface ReplayEntitlements {
  planCode: ReplayPlanTier
  planDisplayName: string
  dailyLimit: number | null
  dailyUsed: number
  dailyRemaining: number | null
  nextResetAtIso: string
  allowedModes: ReplayScenarioMode[]
  allowedBarLengths: Array<40 | 60 | 90>
  allowSltp: boolean
  allowSectorFilter: boolean
  historyLimit: number
  activeSessionId: string | null
}

export interface ReplayLiveState {
  currentIndex: number
  cash: number
  shares: number
  sellableShares: number
  pendingT2Shares: number
  avgCost: number
  nav: number
  returnPct: number
  maxDrawdownPct: number
  stopLossPrice: number | null
  takeProfitPrice: number | null
  executedTrades: ReplayExecutedTrade[]
}

export interface PublicReplaySession {
  sessionId: string
  mode: ReplayScenarioMode
  sectorFilter: string | null
  mysteryCode: string
  isBlind: boolean
  warmupBars: number
  barsToPlay: number
  totalBars: number
  startingCash: number
  candles: ReplayCandle[]
  state: ReplayLiveState
}

export interface ReplayCompletionResult {
  forfeited: boolean
  qualifiedForLeaderboard: boolean
  run: {
    id: string
    symbol: string
    startDate: string
    endDate: string
    barsPlayed: number
    startingCash: number
    endingNav: number
    returnPct: number
    buyHoldPct: number
    alphaPct: number
    maxDrawdownPct: number
    totalTrades: number
    winRate: number | null
    difficulty: string
    grade: string
    createdAt: string
  }
  reveal: {
    symbol: string
    stockName: string
    sector: string | null
    startDate: string
    endDate: string
    startClose: number
    endClose: number
  }
  executedTrades: ReplayExecutedTrade[]
}

export interface ReplayHistoryResponse {
  totalRuns: number
  visibleCount: number
  historyLimit: number
  lockedOlderCount: number
  planCode: ReplayPlanTier
  bestReturnPct: number | null
  avgAlphaPct: number | null
  runs: Array<{
    id: string
    symbol: string
    startDate: string
    endDate: string
    barsPlayed: number
    endingNav: number
    returnPct: number
    buyHoldPct: number
    alphaPct: number
    maxDrawdownPct: number
    totalTrades: number
    winRate: number | null
    difficulty: string
    grade: string
    forfeited: boolean
    createdAt: string
  }>
}

export interface ReplayLeaderboardResponse {
  entries: Array<{
    rank: number
    id: string
    userId: string
    displayName: string
    symbol: string
    startDate: string
    endDate: string
    barsPlayed: number
    returnPct: number
    buyHoldPct: number
    alphaPct: number
    maxDrawdownPct: number
    totalTrades: number
    grade: string
    createdAt: string
  }>
}

export const replayApi = {
  entitlements: () =>
    apiClient.get<ReplayEntitlements>("/replay/entitlements").then((r) => r.data),

  active: () =>
    apiClient
      .get<{ session: PublicReplaySession | null; entitlements: ReplayEntitlements }>("/replay/active")
      .then((r) => r.data),

  startSession: (params?: {
    mode?: ReplayScenarioMode
    barsToPlay?: 40 | 60 | 90
    sectorFilter?: string | null
  }) =>
    apiClient
      .post<{ session: PublicReplaySession; entitlements: ReplayEntitlements }>(
        "/replay/session",
        params ?? {},
      )
      .then((r) => r.data),

  placeOrder: (sessionId: string, body: { side: "BUY" | "SELL"; quantity: number }) =>
    apiClient
      .post<{ state: ReplayLiveState; executedTrade: ReplayExecutedTrade; message: string }>(
        `/replay/session/${encodeURIComponent(sessionId)}/order`,
        body,
      )
      .then((r) => r.data),

  updateSltp: (
    sessionId: string,
    body: { stopLossPrice: number | null; takeProfitPrice: number | null },
  ) =>
    apiClient
      .put<{ state: ReplayLiveState }>(
        `/replay/session/${encodeURIComponent(sessionId)}/sltp`,
        body,
      )
      .then((r) => r.data),

  step: (sessionId: string, steps: 1 | 5 = 1) =>
    apiClient
      .post<{
        currentIndex: number
        newCandles: ReplayCandle[]
        state: ReplayLiveState
        autoTriggeredEvents: ReplayExecutedTrade[]
        completion: ReplayCompletionResult | null
      }>(`/replay/session/${encodeURIComponent(sessionId)}/step`, { steps })
      .then((r) => r.data),

  forfeit: (sessionId: string) =>
    apiClient
      .post<{
        remainingCandles: ReplayCandle[]
        state: ReplayLiveState
        completion: ReplayCompletionResult
      }>(`/replay/session/${encodeURIComponent(sessionId)}/forfeit`)
      .then((r) => r.data),

  history: () => apiClient.get<ReplayHistoryResponse>("/replay/history").then((r) => r.data),

  leaderboard: (limit = 25) =>
    apiClient
      .get<ReplayLeaderboardResponse>("/replay/leaderboard", { params: { limit } })
      .then((r) => r.data),
}
