import { apiClient } from "./client"

export type ReplayScenarioMode =
  | "RANDOM"
  | "CRASH_2022"
  | "BULL_2023"
  | "CONSOLIDATION_2024"
  | "CUSTOM"

export interface ReplayCandle {
  barIndex: number
  label: string
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface ReplaySessionResponse {
  sessionToken: string
  mode: ReplayScenarioMode
  mysteryCode: string
  isBlind: boolean
  warmupBars: number
  barsToPlay: number
  totalBars: number
  startingCash: number
  candles: ReplayCandle[]
}

export interface ReplayTradeInput {
  barIndex: number
  side: "BUY" | "SELL"
  quantity: number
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
}

export interface ReplayRunDto {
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
  grade: "S" | "A" | "B" | "C" | "D" | string
  createdAt: string
}

export interface ReplayCompleteResponse {
  run: ReplayRunDto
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
  bestReturnPct: number | null
  avgAlphaPct: number | null
  runs: ReplayRunDto[]
}

export interface ReplayLeaderboardEntry {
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
}

export const replayApi = {
  startSession: (body: { mode?: ReplayScenarioMode; barsToPlay?: number; symbol?: string }) =>
    apiClient.post<ReplaySessionResponse>("/replay/session", body).then((r) => r.data),

  completeSession: (body: { sessionToken: string; trades: ReplayTradeInput[] }) =>
    apiClient.post<ReplayCompleteResponse>("/replay/complete", body).then((r) => r.data),

  history: () => apiClient.get<ReplayHistoryResponse>("/replay/history").then((r) => r.data),

  leaderboard: (limit = 20) =>
    apiClient
      .get<{ entries: ReplayLeaderboardEntry[] }>("/replay/leaderboard", { params: { limit } })
      .then((r) => r.data),
}
