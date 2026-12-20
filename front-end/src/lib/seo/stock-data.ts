import { formatSectorName } from "@/lib/sector-weights"
import { getInternalApiBase } from "./site"
import {
  finiteNum,
  isIndexableStock,
  isValidSymbol,
  normalizePercentRatio,
  normalizeSymbol,
  type AgentPortfolioBenchmark,
  type ScreenerUniverseItem,
  type StockDividendItem,
  type StockDossier,
  type StockFactorScoresPayload,
  type StockForeignFlowPayload,
  type StockFundamentalsPayload,
  type StockNewsItem,
  type StockSentimentPayload,
} from "./stock-seo-pure"

export * from "./stock-seo-pure"

export interface StockUniversePayload {
  stocks: ScreenerUniverseItem[]
  total: number
  asOf: string | null
  source?: string | null
}

export interface StockProfilePayload {
  symbol?: string
  name?: string | null
  exchange?: string | null
  industry?: string | null
  sector?: string | null
  lot_size?: number | null
  currency?: string | null
}

export interface StockQuotePayload {
  symbol?: string
  name?: string | null
  price?: number | null
  close?: number | null
  ref?: number | null
  prevClose?: number | null
  change?: number | null
  changePercent?: number | null
  change_pct?: number | null
  volume?: number | null
  ceiling?: number | null
  floor?: number | null
  asOf?: string | null
  lastUpdate?: string | null
  source?: string | null
}

async function fetchBackendJson<T>(path: string, revalidateSeconds = 900): Promise<T | null> {
  const base = getInternalApiBase()
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 4500)
  try {
    const res = await fetch(`${base}${path}`, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
      next: { revalidate: revalidateSeconds },
    })
    if (!res.ok) return null
    return (await res.json()) as T
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
  }
}

export async function fetchStockUniverse(): Promise<StockUniversePayload> {
  const data = await fetchBackendJson<StockUniversePayload>("/screener/universe", 900)
  if (!data || !Array.isArray(data.stocks)) {
    return { stocks: [], total: 0, asOf: null }
  }
  return data
}

export async function fetchStockOhlcv(
  rawSymbol: string,
  limit = 320,
): Promise<Array<{ date: string; close: number; volume?: number }>> {
  const symbol = normalizeSymbol(rawSymbol)
  if (!symbol) return []
  const raw = await fetchBackendJson<unknown>(
    `/stock/${encodeURIComponent(symbol)}/ohlcv?interval=1D&limit=${Math.max(10, Math.min(500, limit))}`,
    300,
  )
  const arr = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as { data?: unknown[] } | null)?.data)
      ? (raw as { data: unknown[] }).data
      : Array.isArray((raw as { candles?: unknown[] } | null)?.candles)
        ? (raw as { candles: unknown[] }).candles
        : []

  const out: Array<{ date: string; close: number; volume?: number }> = []
  for (const item of arr as Array<Record<string, unknown>>) {
    const close = Number(item.close ?? item.c)
    const vol = Number(item.volume ?? item.v)
    const rawDate = item.date ?? item.timestamp ?? item.time
    let dateStr = ""
    if (typeof rawDate === "string") {
      dateStr = rawDate.slice(0, 10)
    } else if (typeof rawDate === "number" && Number.isFinite(rawDate)) {
      const ms = rawDate > 1e12 ? rawDate : rawDate * 1000
      dateStr = new Date(ms).toISOString().slice(0, 10)
    }
    if (dateStr && Number.isFinite(close) && close > 0) {
      out.push({
        date: dateStr,
        close,
        volume: Number.isFinite(vol) ? vol : undefined,
      })
    }
  }
  return out
}

export async function fetchAgentPortfolioBenchmark(): Promise<AgentPortfolioBenchmark | null> {
  const raw = await fetchBackendJson<{
    summary?: {
      nav?: number
      totalEquity?: number
      totalReturnPct?: number
      positionCount?: number
      holdings?: string[]
    }
  }>("/workspace/agent/portfolio", 300)
  const summary = raw?.summary
  if (!summary) return null
  return {
    navVnd: finiteNum(summary.nav ?? summary.totalEquity),
    totalReturnPct: finiteNum(summary.totalReturnPct),
    positionCount: finiteNum(summary.positionCount),
    holdings: Array.isArray(summary.holdings)
      ? summary.holdings.map((h) => String(h).trim().toUpperCase()).filter(Boolean)
      : [],
  }
}

function medianOf(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

export async function fetchStockDossier(rawSymbol: string): Promise<StockDossier> {
  const symbol = normalizeSymbol(rawSymbol)
  if (!isValidSymbol(symbol)) {
    return {
      symbol,
      exists: false,
      indexable: false,
      companyName: symbol,
      exchange: "HOSE",
      sectorCode: null,
      sectorLabel: "Thị trường HOSE",
      industryLabel: null,
      asOf: null,
      lastUpdate: null,
      price: null,
      refPrice: null,
      ceilingPrice: null,
      floorPrice: null,
      change: null,
      changePct: null,
      volume: null,
      marketCap: null,
      sharesOutstanding: null,
      pe: null,
      pb: null,
      roePct: null,
      roaPct: null,
      debtToEquity: null,
      rsi14: null,
      signal: null,
      fundamentals: null,
      factorScores: null,
      dividends: [],
      foreignFlow: null,
      news: [],
      sentiment: null,
      peers: [],
      sectorMedianPe: null,
      sectorMedianRoe: null,
      aiFund: null,
      heldByAiFund: false,
    }
  }

  const encoded = encodeURIComponent(symbol)
  const [
    universe,
    profile,
    quote,
    fundamentals,
    factors,
    dividendsPayload,
    foreignPayload,
    newsPayload,
    sentimentPayload,
    aiFund,
  ] = await Promise.all([
    fetchStockUniverse(),
    fetchBackendJson<StockProfilePayload>(`/stock/${encoded}/profile`, 1800),
    fetchBackendJson<StockQuotePayload>(`/stock/${encoded}/quote`, 300),
    fetchBackendJson<StockFundamentalsPayload>(`/stock/${encoded}/fundamentals`, 1800),
    fetchBackendJson<StockFactorScoresPayload>(`/stock/${encoded}/factor-scores`, 1800),
    fetchBackendJson<{ dividends?: StockDividendItem[] }>(`/stock/${encoded}/dividends`, 3600),
    fetchBackendJson<StockForeignFlowPayload>(`/stock/${encoded}/foreign-flow`, 900),
    fetchBackendJson<StockNewsItem[]>(`/stock/${encoded}/news`, 900),
    fetchBackendJson<StockSentimentPayload>(`/stock/${encoded}/sentiment`, 900),
    fetchAgentPortfolioBenchmark(),
  ])

  const universeRow =
    universe.stocks.find((item) => String(item.symbol || "").toUpperCase() === symbol) ?? null

  const price = finiteNum(quote?.price ?? quote?.close ?? universeRow?.price)
  const hasRealProfileName = Boolean(
    profile?.name && profile.name.trim().toUpperCase() !== symbol,
  )
  const exists = Boolean(universeRow || (price != null && price > 0) || hasRealProfileName)

  const companyName =
    (universeRow?.name && universeRow.name !== symbol ? universeRow.name : null) ||
    (profile?.name && profile.name !== symbol ? profile.name : null) ||
    `Cổ phiếu ${symbol}`

  const sectorCode = universeRow?.sector || profile?.sector || null
  const sectorLabel = sectorCode ? formatSectorName(sectorCode) : profile?.industry || "Thị trường HOSE"
  const industryLabel = universeRow?.industry || profile?.industry || null

  const pe = finiteNum(universeRow?.pe ?? fundamentals?.ratios?.pe_ratio ?? fundamentals?.pe)
  const pb = finiteNum(universeRow?.pb ?? fundamentals?.ratios?.pb_ratio ?? fundamentals?.pb)
  const roePct = normalizePercentRatio(
    finiteNum(universeRow?.roe),
    finiteNum(fundamentals?.ratios?.roe ?? fundamentals?.roe),
  )
  const roaPct = normalizePercentRatio(
    null,
    finiteNum(fundamentals?.ratios?.roa ?? fundamentals?.roa),
  )
  const debtToEquity = finiteNum(
    universeRow?.de ?? fundamentals?.ratios?.debt_to_equity ?? fundamentals?.de,
  )
  const marketCap = finiteNum(universeRow?.marketCap ?? fundamentals?.market_cap)

  const sameSectorPeers = sectorCode
    ? universe.stocks
        .filter(
          (item) =>
            String(item.symbol || "").toUpperCase() !== symbol &&
            item.sector === sectorCode &&
            isIndexableStock(item),
        )
        .sort((a, b) => (finiteNum(b.marketCap) ?? 0) - (finiteNum(a.marketCap) ?? 0))
    : []

  const sectorMedianPe = medianOf(
    sameSectorPeers
      .map((p) => finiteNum(p.pe))
      .filter((v): v is number => v != null && v > 0 && v < 150),
  )
  const sectorMedianRoe = medianOf(
    sameSectorPeers
      .map((p) => finiteNum(p.roe))
      .filter((v): v is number => v != null && v > -100 && v < 200),
  )

  const syntheticGateRow: ScreenerUniverseItem = {
    symbol,
    price,
    marketCap,
    pe,
    pb,
    roe: roePct,
  }

  return {
    symbol,
    exists,
    indexable: exists && isIndexableStock(universeRow ?? syntheticGateRow),
    companyName,
    exchange: universeRow?.exchange || profile?.exchange || "HOSE",
    sectorCode,
    sectorLabel,
    industryLabel,
    asOf: quote?.asOf || universe.asOf || null,
    lastUpdate: quote?.lastUpdate || quote?.asOf || universe.asOf || null,
    price,
    refPrice: finiteNum(quote?.ref ?? quote?.prevClose ?? universeRow?.ref),
    ceilingPrice: finiteNum(quote?.ceiling),
    floorPrice: finiteNum(quote?.floor),
    change: finiteNum(quote?.change),
    changePct: finiteNum(quote?.changePercent ?? quote?.change_pct ?? universeRow?.changePercent),
    volume: finiteNum(quote?.volume ?? universeRow?.volume),
    marketCap,
    sharesOutstanding: finiteNum(universeRow?.sharesOutstanding),
    pe,
    pb,
    roePct,
    roaPct,
    debtToEquity,
    rsi14: finiteNum(universeRow?.rsi),
    signal: universeRow?.signal || null,
    fundamentals,
    factorScores: factors?.factor_scores ?? null,
    dividends: Array.isArray(dividendsPayload?.dividends)
      ? dividendsPayload.dividends.slice(0, 8)
      : [],
    foreignFlow: foreignPayload?.foreign_flow ?? null,
    news: Array.isArray(newsPayload) ? newsPayload.slice(0, 8) : [],
    sentiment: sentimentPayload?.sentiment ?? null,
    peers: sameSectorPeers.slice(0, 8),
    sectorMedianPe,
    sectorMedianRoe,
    aiFund,
    heldByAiFund: Boolean(aiFund?.holdings.includes(symbol)),
  }
}
