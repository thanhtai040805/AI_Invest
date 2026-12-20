import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { z } from "zod"
import {
  AiInvestPublicClient,
  sanitizeSymbol,
  type AiInvestClientConfig,
  type ScreenerStockRow,
} from "./client.js"
import {
  formatAiFundBenchmarkMarkdown,
  formatSectorStrengthMarkdown,
  formatStockOverviewMarkdown,
  formatStockTableMarkdown,
} from "./formatters.js"

function textResult(markdown: string, isError = false) {
  return {
    content: [{ type: "text" as const, text: markdown }],
    ...(isError ? { isError: true } : {}),
  }
}

export function createVnStockMcpServer(configOrClient?: AiInvestClientConfig | AiInvestPublicClient) {
  const client =
    configOrClient instanceof AiInvestPublicClient
      ? configOrClient
      : new AiInvestPublicClient(configOrClient)

  const server = new McpServer({
    name: "aiinvest-vn-stock-mcp",
    version: "0.1.0",
  })

  // Tool 1: Single HOSE Stock Full Dossier
  server.tool(
    "get_hose_stock_overview",
    "Get comprehensive Vietnam HOSE stock data from AIInvest: live/EOD price, valuation (P/E, P/B, ROE, D/E), latest financial statements, AIInvest 7-Factor Quant Score (0-100), foreign flow, and recent dividends.",
    {
      symbol: z
        .string()
        .min(3)
        .max(5)
        .describe("Vietnam HOSE ticker symbol, e.g. FPT, HPG, VCB, MBB, PTB, MWG, SSI"),
    },
    async ({ symbol }) => {
      const clean = sanitizeSymbol(symbol)
      if (!clean) {
        return textResult(
          `Invalid HOSE ticker symbol "${symbol}". Expected 3–5 alphanumeric characters (e.g., FPT, HPG, VCB).`,
          true,
        )
      }
      try {
        const bundle = await client.getStockOverview(clean)
        const hasRealProfile =
          typeof bundle.profile?.name === "string" &&
          bundle.profile.name.trim().toUpperCase() !== clean
        const hasPrice = Number(bundle.quote?.price ?? bundle.quote?.close ?? 0) > 0
        if (!bundle.universeRow && !hasPrice && !hasRealProfile) {
          return textResult(
            `Ticker "${clean}" was not found on HOSE in AIInvest's dataset. Try \`search_hose_stocks\` to look up the symbol.`,
            true,
          )
        }
        return textResult(formatStockOverviewMarkdown(bundle, client.siteUrl))
      } catch (err) {
        return textResult(
          `Error fetching ${clean}: ${err instanceof Error ? err.message : "Unknown error"}`,
          true,
        )
      }
    },
  )

  // Tool 2: Screen all 400+ HOSE stocks
  server.tool(
    "screen_hose_stocks",
    "Screen and rank 400+ Vietnam HOSE stocks by sector, P/E, P/B, ROE, market cap (in trillion VND), or technical signal.",
    {
      sector: z
        .string()
        .optional()
        .describe("Optional sector or industry keyword filter (e.g., BANK, TECHNOLOGY, STEEL, REAL_ESTATE, Ngân hàng)"),
      peMax: z.number().positive().optional().describe("Maximum P/E ratio (positive stocks only)"),
      pbMax: z.number().positive().optional().describe("Maximum P/B ratio (positive stocks only)"),
      roeMin: z.number().optional().describe("Minimum ROE percentage (e.g., 15 for 15%)"),
      marketCapMinTrillion: z
        .number()
        .positive()
        .optional()
        .describe("Minimum market cap in trillion VND (e.g., 10 for >= 10,000 billion VND)"),
      sortBy: z
        .enum(["marketCap", "roe", "pe", "pb", "changePercent", "volume"])
        .optional()
        .default("marketCap")
        .describe("Sort field (default: marketCap)"),
      limit: z
        .number()
        .int()
        .min(1)
        .max(30)
        .optional()
        .default(12)
        .describe("Maximum number of stocks to return (1–30, default 12)"),
    },
    async ({ sector, peMax, pbMax, roeMin, marketCapMinTrillion, sortBy, limit }) => {
      try {
        const universe = await client.getUniverse()
        const sectorNeedle = sector?.trim().toLowerCase()
        const minCapVnd = marketCapMinTrillion != null ? marketCapMinTrillion * 1e12 : null

        const filtered = universe.stocks.filter((row: ScreenerStockRow) => {
          if (!row.price || row.price <= 0) return false
          if (sectorNeedle) {
            const hay = `${row.sector || ""} ${row.industry || ""}`.toLowerCase()
            if (!hay.includes(sectorNeedle)) return false
          }
          if (peMax != null && (row.pe == null || row.pe <= 0 || row.pe > peMax)) return false
          if (pbMax != null && (row.pb == null || row.pb <= 0 || row.pb > pbMax)) return false
          if (roeMin != null && (row.roe == null || row.roe < roeMin)) return false
          if (minCapVnd != null && (row.marketCap == null || row.marketCap < minCapVnd)) {
            return false
          }
          return true
        })

        const asc = sortBy === "pe" || sortBy === "pb"
        filtered.sort((a, b) => {
          const av = Number(a[sortBy] ?? (asc ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY))
          const bv = Number(b[sortBy] ?? (asc ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY))
          return asc ? av - bv : bv - av
        })

        return textResult(
          formatStockTableMarkdown(
            `HOSE Stock Screener (sorted by ${sortBy})`,
            filtered.slice(0, limit),
            client.siteUrl,
            universe.asOf,
          ),
        )
      } catch (err) {
        return textResult(
          `Error screening HOSE stocks: ${err instanceof Error ? err.message : "Unknown error"}`,
          true,
        )
      }
    },
  )

  // Tool 3: Side-by-Side Comparison of 2-6 HOSE Stocks (including 7-Factor Score)
  server.tool(
    "compare_hose_stocks",
    "Compare 2 to 6 Vietnam HOSE stocks side-by-side on Price, Market Cap, P/E, P/B, ROE, and AIInvest 7-Factor Quant Score.",
    {
      symbols: z
        .array(z.string().min(3).max(5))
        .min(2)
        .max(6)
        .describe("List of 2–6 HOSE tickers to compare, e.g. [\"FPT\", \"CMG\"] or [\"VCB\", \"MBB\", \"TCB\"]"),
    },
    async ({ symbols }) => {
      const cleaned = Array.from(
        new Set(symbols.map((s) => sanitizeSymbol(s)).filter((s): s is string => Boolean(s))),
      )
      if (cleaned.length < 2) {
        return textResult("Please provide at least 2 valid HOSE ticker symbols to compare.", true)
      }
      try {
        const [universe, ...factorResults] = await Promise.all([
          client.getUniverse(),
          ...cleaned.map((sym) =>
            client.getJson<{ factor_scores?: { total_factor_score?: number | null } }>(
              `/stock/${encodeURIComponent(sym)}/factor-scores`,
              true,
            ),
          ),
        ])

        const bySym = new Map(
          universe.stocks.map((row) => [String(row.symbol || "").toUpperCase(), row]),
        )
        const rows: ScreenerStockRow[] = []
        const scores = new Map<string, number | null>()

        cleaned.forEach((sym, idx) => {
          const row = bySym.get(sym)
          if (row) {
            rows.push(row)
            const total = factorResults[idx]?.factor_scores?.total_factor_score ?? null
            scores.set(sym, typeof total === "number" ? total : null)
          }
        })

        return textResult(
          formatStockTableMarkdown(
            `HOSE Stock Comparison: ${cleaned.join(" vs ")}`,
            rows,
            client.siteUrl,
            universe.asOf,
            scores,
          ),
        )
      } catch (err) {
        return textResult(
          `Error comparing stocks: ${err instanceof Error ? err.message : "Unknown error"}`,
          true,
        )
      }
    },
  )

  // Tool 4: Market Indices & Sector Strength
  server.tool(
    "get_hose_sector_strength",
    "Get Vietnam market indices (VN-Index, VN30) and HOSE sector relative strength / rotation performance.",
    {},
    async () => {
      try {
        const { indices, sectorStrength } = await client.getSectorStrength()
        return textResult(formatSectorStrengthMarkdown(indices, sectorStrength, client.siteUrl))
      } catch (err) {
        return textResult(
          `Error fetching sector strength: ${err instanceof Error ? err.message : "Unknown error"}`,
          true,
        )
      }
    },
  )

  // Tool 5: Transparent 12 AI Agents Fund Benchmark
  server.tool(
    "get_ai_fund_benchmark",
    "Get live transparent performance (NAV, return %, max drawdown, trades, current open HOSE holdings) of AIInvest's 12 AI Agents Model Fund.",
    {
      period: z
        .enum(["all", "7d", "30d", "ytd"])
        .optional()
        .default("all")
        .describe("Performance window: all, 7d, 30d, or ytd"),
    },
    async ({ period }) => {
      try {
        const { portfolio, leaderboard } = await client.getAiFundBenchmark(period)
        return textResult(
          formatAiFundBenchmarkMarkdown(portfolio, leaderboard, period, client.siteUrl),
        )
      } catch (err) {
        return textResult(
          `Error fetching 12 AI Agents benchmark: ${err instanceof Error ? err.message : "Unknown error"}`,
          true,
        )
      }
    },
  )

  // Tool 6: Search HOSE tickers by company name or symbol
  server.tool(
    "search_hose_stocks",
    "Search Vietnam HOSE listed companies by ticker symbol, Vietnamese company name, or industry keyword.",
    {
      query: z
        .string()
        .min(1)
        .max(60)
        .describe("Ticker or Vietnamese company/industry keyword (e.g., 'Phú Tài', 'Hòa Phát', 'ngân hàng', 'FPT')"),
      limit: z.number().int().min(1).max(20).optional().default(10),
    },
    async ({ query, limit }) => {
      const needle = query.trim().toLowerCase()
      if (!needle) {
        return textResult("Search query cannot be empty.", true)
      }
      try {
        const universe = await client.getUniverse()
        const matches = universe.stocks
          .filter((row) => {
            const hay = `${row.symbol || ""} ${row.name || ""} ${row.industry || ""} ${row.sector || ""}`.toLowerCase()
            return hay.includes(needle)
          })
          .sort((a, b) => {
            const aExact = String(a.symbol || "").toLowerCase() === needle ? 1 : 0
            const bExact = String(b.symbol || "").toLowerCase() === needle ? 1 : 0
            if (aExact !== bExact) return bExact - aExact
            return Number(b.marketCap ?? 0) - Number(a.marketCap ?? 0)
          })
          .slice(0, limit)

        return textResult(
          formatStockTableMarkdown(
            `HOSE Search Results for "${query.trim()}"`,
            matches,
            client.siteUrl,
            universe.asOf,
          ),
        )
      } catch (err) {
        return textResult(
          `Error searching HOSE stocks: ${err instanceof Error ? err.message : "Unknown error"}`,
          true,
        )
      }
    },
  )

  return server
}
