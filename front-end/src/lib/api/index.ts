import { apiClient } from "./client"
import {
  clearAllClientCache,
  clientCached,
  deduplicatedInFlight,
  invalidateClientCache,
  isBypassingClientCache,
  notifySyncCacheHit,
  peekClientCache,
  subscribeClientCache,
  withBypassClientCache,
  withSyncCacheObserver,
} from "./cache-store"

export {
  clearAllClientCache,
  clientCached,
  deduplicatedInFlight,
  invalidateClientCache,
  peekClientCache,
  subscribeClientCache,
  withBypassClientCache,
  withSyncCacheObserver,
}

export const authApi = {
  me: () => deduplicatedInFlight("auth:me", () => apiClient.get("/auth/me").then(r => r.data)),
  login: (email: string, password: string) =>
    apiClient.post("/auth/login", { email, password }).then(r => r.data),
  sendRegisterCode: (email: string, displayName?: string) =>
    apiClient.post("/auth/register/send-code", { email, displayName }).then(r => r.data),
  register: (
    email: string,
    password: string,
    displayName: string,
    verificationCode?: string,
    verificationToken?: string
  ) =>
    apiClient
      .post("/auth/register", {
        email,
        password,
        displayName,
        verificationCode,
        verificationToken,
      })
      .then(r => r.data),
  forgotPassword: (email: string) =>
    apiClient.post("/auth/forgot-password", { email }).then(r => r.data),
  verifyResetCode: (email: string, code: string, resetToken: string) =>
    apiClient
      .post("/auth/verify-reset-code", { email, code, resetToken })
      .then(r => r.data),
  resetPassword: (
    email: string,
    code: string,
    resetToken: string,
    newPassword: string
  ) =>
    apiClient
      .post("/auth/reset-password", { email, code, resetToken, newPassword })
      .then(r => r.data),
  googleLogin: (payload: {
    credential?: string
    accessToken?: string
    email?: string
    displayName?: string
  }) => apiClient.post("/auth/google", payload).then(r => r.data),
  logout: () => apiClient.post("/auth/logout"),
}
export const marketApi = {
  indices: () => clientCached("market:indices", 8_000, () => apiClient.get("/market/indices").then(r => r.data)),
  breadth: () => clientCached("market:breadth", 8_000, () => apiClient.get("/market/breadth").then(r => r.data)),
  liquidity: () => clientCached("market:liquidity", 10_000, () => apiClient.get("/market/liquidity").then(r => r.data)),
  snapshot: () => clientCached("market:snapshot", 10_000, () => apiClient.get("/market/snapshot").then(r => r.data)),
  orderbooks: () => clientCached("market:orderbooks", 5_000, () => apiClient.get("/market/orderbooks").then(r => r.data)),
  heatmap: () => clientCached("market:heatmap", 20_000, () => apiClient.get("/market/heatmap").then(r => r.data)),
  sectorStrength: (params?: { weighting?: "cap_25" | "equal" }) => {
    const weighting = params?.weighting === "equal" ? "equal" : "cap_25"
    return clientCached(`market:sector-strength:${weighting}`, 60_000, () =>
      apiClient.get("/market/sector-strength", { params: { weighting } }).then(r => r.data),
    )
  },
  superStocks: (symbol?: string) => {
    const cleanSym = symbol ? symbol.trim().toUpperCase() : ""
    if (cleanSym && !isBypassingClientCache()) {
      const cachedAll = peekClientCache<{ items?: Array<Record<string, unknown>> }>("market:super-stocks:ALL")
      if (cachedAll && Array.isArray(cachedAll.items)) {
        const subset = {
          ...cachedAll,
          items: cachedAll.items.filter(
            (it) => String(it?.symbol || it?.code || "").toUpperCase() === cleanSym
          ),
        }
        notifySyncCacheHit(`market:super-stocks:${cleanSym}`, subset)
        return Promise.resolve(subset)
      }
    }
    return clientCached(`market:super-stocks:${cleanSym || "ALL"}`, 20_000, () =>
      apiClient.get("/market/super-stocks", { params: cleanSym ? { symbol: cleanSym } : undefined }).then(r => r.data)
    )
  },
  news: (symbol?: string) => clientCached(`market:news:${symbol ?? "ALL"}`, 30_000, () => apiClient.get("/market/news", { params: { symbol } }).then(r => r.data)),
  search: (q: string) => apiClient.get("/market/search", { params: { q } }).then(r => r.data),
}
export const stockApi = {
  profile: (s: string) => clientCached(`stock:profile:${s}`, 120_000, () => apiClient.get(`/stock/${s}/profile`).then(r => r.data)),
  quote: (s: string) => clientCached(`stock:quote:${s}`, 5_000, () => apiClient.get(`/stock/${s}/quote`).then(r => r.data)),
  ohlcv: (s: string, params?: { limit?: number; interval?: string; start?: string; end?: string }) =>
    clientCached(`stock:ohlcv:${s}:${JSON.stringify(params ?? {})}`, 30_000, () => apiClient.get(`/stock/${s}/ohlcv`, { params }).then(r => r.data)),
  orderbook: (s: string) => clientCached(`stock:orderbook:${s.toUpperCase()}`, 2_500, () => apiClient.get(`/stock/${s}/orderbook`).then(r => r.data)),
  trades: (s: string) => deduplicatedInFlight(`stock:trades:${s.toUpperCase()}`, () => apiClient.get(`/stock/${s}/trades`).then(r => r.data)),
  technical: (s: string) => clientCached(`stock:technical:${s}`, 30_000, () => apiClient.get(`/stock/${s}/technical-indicators`).then(r => r.data)),
  news: (s: string) => clientCached(`stock:news:${s}`, 60_000, () => apiClient.get(`/stock/${s}/news`).then(r => r.data)),
}
export const portfolioApi = {
  snapshot: () => clientCached("portfolio:snapshot", 8_000, () => apiClient.get("/portfolio/snapshot").then(r => r.data)),
  summary: () => clientCached("portfolio:summary", 8_000, () => apiClient.get("/portfolio/summary").then(r => r.data)),
  positions: () => clientCached("portfolio:positions", 8_000, () => apiClient.get("/portfolio/positions").then(r => r.data)),
  performance: () => clientCached("portfolio:performance", 15_000, () => apiClient.get("/portfolio/performance").then(r => r.data)),
  risks: () => clientCached("portfolio:risks", 15_000, () => apiClient.get("/portfolio/risk-metrics").then(r => r.data)),
  orders: () => clientCached("portfolio:orders", 8_000, () => apiClient.get("/portfolio/orders").then(r => r.data)),
  order: (body: unknown) =>
    apiClient.post("/portfolio/order", body).then(r => {
      invalidateClientCache("portfolio:")
      invalidateClientCache("stock:orderbook:")
      return r.data
    }),
  amendOrder: (id: string, body: { price?: number; quantity?: number }) =>
    apiClient.patch(`/portfolio/order/${encodeURIComponent(id)}`, body).then(r => {
      invalidateClientCache("portfolio:")
      invalidateClientCache("stock:orderbook:")
      return r.data
    }),
  cancelOrder: (id: string) =>
    apiClient.delete(`/portfolio/order/${encodeURIComponent(id)}`).then(r => {
      invalidateClientCache("portfolio:")
      invalidateClientCache("stock:orderbook:")
      return r.data
    }),
  engineStats: () => clientCached("portfolio:engine-stats", 15_000, () => apiClient.get("/portfolio/engine-stats").then(r => r.data)),
  getCharter: () =>
    clientCached("portfolio:charter", 30_000, () =>
      apiClient
        .get<{
          charter: {
            styleTarget: "T_PLUS" | "SWING" | "POSITION"
            favoriteSectors: string[]
            maxPosWeightPct: number
            maxStopLossPct: number
          }
          isCustom: boolean
        }>("/portfolio/charter")
        .then((r) => r.data),
    ),
  saveCharter: (body: {
    styleTarget: "T_PLUS" | "SWING" | "POSITION"
    favoriteSectors: string[]
    maxPosWeightPct: number
    maxStopLossPct: number
  }) =>
    apiClient.put("/portfolio/charter", body).then((r) => {
      invalidateClientCache("portfolio:charter")
      return r.data
    }),
  getArchives: () =>
    clientCached("portfolio:archives", 20_000, () =>
      apiClient
        .get<{
          archives: Array<{
            id: string
            seasonNumber: number
            label: string
            startingCash: number
            endingNav: number
            endingCash: number
            totalReturnPct: number
            totalTrades: number
            winRate: number | null
            positionsSnapshot: Array<{
              symbol: string
              quantity: number
              avgPrice: number
              markPrice: number
              marketValue: number
            }>
            startedAt: string
            endedAt: string
          }>
        }>("/portfolio/archives")
        .then((r) => r.data),
    ),
  resetAccount: (label?: string) =>
    apiClient.post("/portfolio/reset", label ? { label } : {}).then((r) => {
      invalidateClientCache("portfolio:")
      return r.data
    }),
  getDividends: () =>
    clientCached("portfolio:dividends", 20_000, () =>
      apiClient
        .get<{
          items: Array<{
            id: string
            symbol: string
            actionDate: string
            actionType: string
            sharesHeld: number
            cashAmountVnd: number
            bonusShares: number
            note: string | null
            paidAt: string
          }>
          totalCashVnd: number
          totalBonusShares: number
        }>("/portfolio/dividends")
        .then((r) => r.data),
    ),
  syncDividends: () =>
    apiClient
      .post<{
        creditedCount: number
        creditedCashVnd: number
        creditedBonusShares: number
        payouts: unknown[]
      }>("/portfolio/dividends/sync")
      .then((r) => {
        invalidateClientCache("portfolio:")
        return r.data
      }),
}
export const workspaceApi = {
  agentPortfolio: () => clientCached("workspace:agentPortfolio", 15_000, () => apiClient.get("/workspace/agent/portfolio").then(r => r.data)),
  thesisHistory: (params: { page: number; ticker?: string; date?: string; includeSkipped?: boolean }) => {
    const key = `workspace:thesisHistory:${params.page}:${(params.ticker || "").toUpperCase()}:${params.date || "ALL"}:${params.includeSkipped ? "1" : "0"}`
    return clientCached(key, 20_000, () =>
      apiClient
        .get("/workspace/research/thesis-history", {
          params: {
            page: params.page,
            ticker: params.ticker,
            date: params.date,
            includeSkipped: params.includeSkipped ? "true" : "false",
          },
        })
        .then(r => r.data)
    )
  },
  overview: () => clientCached("workspace:overview", 30_000, () => apiClient.get("/workspace/overview").then(r => r.data)),
  agent: (date?: string) => {
    const cleanDate = date?.trim() || "LATEST"
    const isHistorical = /^\d{4}-\d{2}-\d{2}$/.test(cleanDate) && cleanDate < new Date().toISOString().slice(0, 10)
    return clientCached(
      `workspace:agent:${cleanDate}`,
      isHistorical ? 120_000 : 20_000,
      () => apiClient.get("/workspace/agent", { params: date ? { date } : undefined }).then(r => r.data)
    )
  },
  agentLatest: (today: string) =>
    clientCached(`workspace:agent:auto:${today}`, 20_000, async () => {
      const todayRes = (await workspaceApi.agent(today)) as {
        theses?: unknown[]
        decisions?: unknown[]
        logs?: Array<{ entries?: unknown[] }>
        dates?: string[]
      }
      const hasTodayData =
        (todayRes?.theses?.length ?? 0) > 0 ||
        (todayRes?.decisions?.length ?? 0) > 0 ||
        (todayRes?.logs?.some((g) => (g.entries?.length ?? 0) > 0) ?? false)
      if (todayRes?.dates?.length && (!hasTodayData || !todayRes.dates.includes(today))) {
        return workspaceApi.agent(todayRes.dates[0])
      }
      return todayRes
    }),
  research: () => clientCached("workspace:research", 30_000, () => apiClient.get("/workspace/research").then(r => r.data)),
  watchlists: () =>
    clientCached("workspace:watchlists", 15_000, () =>
      apiClient
        .get<Array<{ id: string; name: string; symbols: string[]; createdAt: string }>>("/workspace/watchlists")
        .then((r) => r.data),
    ),
  createWatchlist: (name: string, symbols: string[] = []) =>
    apiClient
      .post<{ id: string; name: string; symbols: string[]; createdAt: string }>("/workspace/watchlists", {
        name,
        symbols,
      })
      .then((r) => {
        invalidateClientCache("workspace:watchlists")
        return r.data
      }),
  updateWatchlist: (id: string, body: { name?: string; symbols?: string[] }) =>
    apiClient
      .patch<{ id: string; name: string; symbols: string[]; createdAt: string }>(
        `/workspace/watchlists/${encodeURIComponent(id)}`,
        body,
      )
      .then((r) => {
        invalidateClientCache("workspace:watchlists")
        return r.data
      }),
  deleteWatchlist: (id: string) =>
    apiClient.delete(`/workspace/watchlists/${encodeURIComponent(id)}`).then(() => {
      invalidateClientCache("workspace:watchlists")
    }),
  getChartDrawings: (symbol: string, timeframe = "1D") =>
    apiClient
      .get<{ symbol: string; timeframe: string; drawings: unknown[]; updatedAt: string | null }>(
        `/workspace/chart-drawings/${encodeURIComponent(symbol.toUpperCase())}`,
        { params: { timeframe } },
      )
      .then((r) => r.data),
  saveChartDrawings: (symbol: string, timeframe: string, drawings: unknown[]) =>
    apiClient
      .put<{ symbol: string; timeframe: string; drawings: unknown[]; updatedAt: string }>(
        `/workspace/chart-drawings/${encodeURIComponent(symbol.toUpperCase())}`,
        { timeframe, drawings },
      )
      .then((r) => r.data),
}
export const screenerApi = {
  universe: (exchange?: string) =>
    apiClient
      .get("/screener/universe", {
        params: exchange ? { exchange } : undefined,
        timeout: 15_000,
      })
      .then((r) => r.data),
  filter: (filters: Record<string, unknown> = {}) =>
    apiClient.post("/screener/filter", filters, { timeout: 15_000 }).then((r) => r.data),
  presets: () => clientCached("screener:builtin-presets", 300_000, () => apiClient.get("/screener/presets/builtin").then(r => r.data)),
  myPresets: () => clientCached("screener:my-presets", 30_000, () => apiClient.get("/screener/presets").then(r => r.data)),
  savePreset: (name: string, filters: Record<string, unknown>) =>
    apiClient.post("/screener/presets", { name, filters }).then(r => {
      invalidateClientCache("screener:my-presets")
      return r.data
    }),
}
export const aiApi = { backtest: (body: Record<string, unknown>) => apiClient.post("/ai/backtest", body, { timeout: 120_000 }).then(r => r.data), backtestHistory: () => apiClient.get("/ai/backtest/history").then(r => r.data), backtestResults: (id: string) => apiClient.get(`/ai/backtest/${encodeURIComponent(id)}/results`).then(r => r.data), backtestStatus: (id: string) => apiClient.get(`/ai/backtest/${encodeURIComponent(id)}/status`).then(r => r.data), pipelineStatus: () => apiClient.get("/ai/pipeline/status").then(r => r.data) }
export { communityApi, extractApiErrorMessage, resolveCommunityMediaUrl } from "./community"
export type {
  AnalystProfileResponse,
  ClaimVerdictCode,
  CommunityCommentDto,
  CommunityStreamEntry,
  CommunityStreamResponse,
  CommunityValuationSnapshot,
  ComposerHintItem,
  CreateMemberPostPayload,
  CreateMemberPostResponse,
  EvaluatedClaimVerdict,
  FundamentalAnalystRank,
  LiveNewsWireResponse,
  MemberPostKindType,
  NewsDetailResponse,
  NewsEventCategory,
  NewsReactionBreakdown,
  NewsReactionVoteType,
  PostImageAttachment,
  PostPollDto,
  PostPollOptionDto,
  PostReactionSummary,
  PostReactionType,
  PostStanceTag,
  QuarterlyRatioPoint,
  StreamCommentPreview,
  StreamPostEntry,
  StreamQuotedArticle,
  StreamQuotedPost,
  StreamStoryEntry,
  StreamTabType,
  SymbolSearchItem,
  ThreadedCommentDto,
  UploadedMediaResponse,
  UserWatchlistDto,
  WireFilterType,
  WireItemDto,
} from "./community"
