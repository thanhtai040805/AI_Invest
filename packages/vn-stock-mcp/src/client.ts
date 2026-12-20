export interface AiInvestClientConfig {
  apiBase?: string
  siteUrl?: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

export interface ScreenerStockRow {
  symbol: string
  name?: string | null
  exchange?: string | null
  sector?: string | null
  industry?: string | null
  price?: number | null
  changePercent?: number | null
  volume?: number | null
  marketCap?: number | null
  pe?: number | null
  pb?: number | null
  roe?: number | null
  de?: number | null
  rsi?: number | null
  signal?: string | null
}

export interface ScreenerUniverseResponse {
  stocks: ScreenerStockRow[]
  total?: number
  asOf?: string | null
}

export interface StockOverviewBundle {
  symbol: string
  universeRow: ScreenerStockRow | null
  profile: Record<string, unknown> | null
  quote: Record<string, unknown> | null
  fundamentals: Record<string, unknown> | null
  factorScores: Record<string, unknown> | null
  foreignFlow: Record<string, unknown> | null
  dividends: Array<Record<string, unknown>>
  asOf: string | null
}

export class AiInvestApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = "AiInvestApiError"
    this.status = status
  }
}

export const MCP_USER_AGENT = "AIInvest-MCP/0.1.0 (+https://aiinvest.cloud)"
const VALID_SYMBOL_RE = /^[A-Z0-9]{3,5}$/

export function sanitizeSymbol(raw: string): string | null {
  const clean = String(raw || "").trim().toUpperCase()
  return VALID_SYMBOL_RE.test(clean) ? clean : null
}

export class AiInvestPublicClient {
  readonly apiBase: string
  readonly siteUrl: string
  private readonly timeoutMs: number
  private readonly fetchImpl: typeof fetch

  constructor(config: AiInvestClientConfig = {}) {
    this.apiBase = (
      config.apiBase ||
      process.env.AIINVEST_API_BASE ||
      "https://aiinvest.cloud/api/v1"
    )
      .trim()
      .replace(/\/+$/, "")
    this.siteUrl = (
      config.siteUrl ||
      process.env.AIINVEST_SITE_URL ||
      "https://aiinvest.cloud"
    )
      .trim()
      .replace(/\/+$/, "")
    this.timeoutMs = config.timeoutMs ?? 10_000
    this.fetchImpl = config.fetchImpl ?? fetch
  }

  async getJson<T>(path: string, allowNullOnError = false): Promise<T | null> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    try {
      const res = await this.fetchImpl(`${this.apiBase}${path}`, {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": MCP_USER_AGENT,
        },
        signal: controller.signal,
      })
      if (res.status === 429) {
        throw new AiInvestApiError(
          429,
          "AIInvest public API rate limit reached. Please retry in a few seconds.",
        )
      }
      if (!res.ok) {
        if (allowNullOnError) return null
        throw new AiInvestApiError(
          res.status,
          `AIInvest API returned HTTP ${res.status} for ${path}`,
        )
      }
      return (await res.json()) as T
    } catch (err) {
      if (err instanceof AiInvestApiError) throw err
      if (allowNullOnError) return null
      throw new AiInvestApiError(
        0,
        err instanceof Error ? err.message : "Failed to reach AIInvest API",
      )
    } finally {
      clearTimeout(timer)
    }
  }

  async getUniverse(): Promise<ScreenerUniverseResponse> {
    const data = await this.getJson<ScreenerUniverseResponse>("/screener/universe", false)
    if (!data || !Array.isArray(data.stocks)) {
      return { stocks: [], total: 0, asOf: null }
    }
    return data
  }

  async getStockOverview(symbol: string): Promise<StockOverviewBundle> {
    const encoded = encodeURIComponent(symbol)
    const [universe, profile, quote, fundamentals, factors, foreign, dividendsRes] =
      await Promise.all([
        this.getUniverse().catch(() => ({ stocks: [], asOf: null })),
        this.getJson<Record<string, unknown>>(`/stock/${encoded}/profile`, true),
        this.getJson<Record<string, unknown>>(`/stock/${encoded}/quote`, true),
        this.getJson<Record<string, unknown>>(`/stock/${encoded}/fundamentals`, true),
        this.getJson<{ factor_scores?: Record<string, unknown> }>(
          `/stock/${encoded}/factor-scores`,
          true,
        ),
        this.getJson<{ foreign_flow?: Record<string, unknown> }>(
          `/stock/${encoded}/foreign-flow`,
          true,
        ),
        this.getJson<{ dividends?: Array<Record<string, unknown>> }>(
          `/stock/${encoded}/dividends`,
          true,
        ),
      ])

    const universeRow =
      universe.stocks.find((row) => String(row.symbol || "").toUpperCase() === symbol) ?? null

    const asOf =
      (typeof quote?.asOf === "string" && quote.asOf) ||
      (typeof universe.asOf === "string" && universe.asOf) ||
      null

    return {
      symbol,
      universeRow,
      profile,
      quote,
      fundamentals,
      factorScores: factors?.factor_scores ?? null,
      foreignFlow: foreign?.foreign_flow ?? null,
      dividends: Array.isArray(dividendsRes?.dividends) ? dividendsRes.dividends.slice(0, 5) : [],
      asOf,
    }
  }

  async getSectorStrength(): Promise<{
    indices: unknown
    sectorStrength: unknown
  }> {
    const [indices, sectorStrength] = await Promise.all([
      this.getJson<unknown>("/market/indices", true),
      this.getJson<unknown>("/market/sector-strength", false),
    ])
    return { indices, sectorStrength }
  }

  async getAiFundBenchmark(period: "all" | "7d" | "30d" | "ytd" = "all"): Promise<{
    portfolio: Record<string, unknown> | null
    leaderboard: Record<string, unknown> | null
  }> {
    const [portfolio, leaderboard] = await Promise.all([
      this.getJson<Record<string, unknown>>("/workspace/agent/portfolio", true),
      this.getJson<Record<string, unknown>>(
        `/arena/leaderboard?period=${encodeURIComponent(period)}&limit=10`,
        true,
      ),
    ])
    return { portfolio, leaderboard }
  }
}
