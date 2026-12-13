import type { ApiMarketStock } from "@/types"

export type ScreenerStock = ApiMarketStock & {
  [key: string]: unknown
  symbol: string
  name?: string
  exchange?: string
  sector?: string
  industry?: string | null
  price?: unknown
  changePercent?: unknown
  change_pct?: unknown
  changePct?: unknown
  volume?: unknown
  marketCap?: unknown
  sharesOutstanding?: unknown
  ref?: unknown
  pe?: unknown
  pb?: unknown
  roe?: unknown
  rsi?: unknown
  de?: unknown
}

export type ScreenerUniversePayload = {
  stocks?: ScreenerStock[]
  total?: number
  asOf?: string | null
  source?: string
  quoteSource?: string
  liveQuoteCount?: number
  error?: string
}

export type ScreenerSortField =
  | "symbol"
  | "price"
  | "changePercent"
  | "pe"
  | "pb"
  | "roe"
  | "rsi"
  | "de"
  | "marketCap"
  | "volume"

export type ScreenerFilterCriteria = {
  peMin?: number
  peMax?: number
  pbMin?: number
  pbMax?: number
  roeMin?: number
  roeMax?: number
  rsiMin?: number
  rsiMax?: number
  deMin?: number
  deMax?: number
  marketCapMin?: number
  marketCapMax?: number
  volumeMin?: number
  sort?: string
  sortDir?: "asc" | "desc"
}

const VI_SYMBOL_COLLATOR = new Intl.Collator("vi", {
  numeric: true,
  sensitivity: "base",
})

export function finiteScreenerNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") {
    return null
  }
  const num = Number(value)
  return Number.isFinite(num) ? num : null
}

function normalizePriceVnd(raw: number | null): number | null {
  if (raw === null || raw <= 0) return null
  return raw < 500 ? Math.round(raw * 1000) : Math.round(raw)
}

export function mergeRealtimeScreenerStocks(
  baseStocks: ScreenerStock[],
  liveStocks?: ApiMarketStock[] | null,
): ScreenerStock[] {
  if (!baseStocks.length || !liveStocks?.length) return baseStocks

  const liveBySymbol = new Map<string, ApiMarketStock>()
  for (const st of liveStocks) {
    const sym = String(st.symbol ?? "").trim().toUpperCase()
    if (sym) liveBySymbol.set(sym, st)
  }

  return baseStocks.map((row) => {
    const sym = String(row.symbol ?? "").trim().toUpperCase()
    const live = liveBySymbol.get(sym)
    if (!live) return row

    const liveRecord = live as Record<string, unknown>
    const livePrice = normalizePriceVnd(
      finiteScreenerNumber(live.price ?? liveRecord.matchPrice),
    )
    if (livePrice === null) return row

    const liveChg = finiteScreenerNumber(live.changePercent ?? live.change_pct)
    const refVnd = normalizePriceVnd(finiteScreenerNumber(liveRecord.ref ?? row.ref))
    const changePercent =
      liveChg !== null
        ? Number(liveChg.toFixed(2))
        : refVnd !== null && refVnd > 0
          ? Number((((livePrice - refVnd) / refVnd) * 100).toFixed(2))
          : row.changePercent

    const liveVol = finiteScreenerNumber(live.volume)
    const volume = liveVol !== null && liveVol > 0 ? Math.round(liveVol) : row.volume

    const shares = finiteScreenerNumber(row.sharesOutstanding)
    const marketCap =
      shares !== null && shares > 0 ? Math.round(shares * livePrice) : row.marketCap

    return {
      ...row,
      price: livePrice,
      changePercent,
      volume,
      marketCap,
    }
  })
}

function inRange(val: number | null, min?: number, max?: number): boolean {
  if (min === undefined && max === undefined) return true
  if (val === null) return false
  if (min !== undefined && val < min) return false
  if (max !== undefined && val > max) return false
  return true
}

export function matchesScreenerFilters(
  row: ScreenerStock,
  filters: Record<string, unknown>,
): boolean {
  const peMin = finiteScreenerNumber(filters.peMin) ?? undefined
  const peMax = finiteScreenerNumber(filters.peMax) ?? undefined
  if (!inRange(finiteScreenerNumber(row.pe), peMin, peMax)) return false

  const pbMin = finiteScreenerNumber(filters.pbMin) ?? undefined
  const pbMax = finiteScreenerNumber(filters.pbMax) ?? undefined
  if (!inRange(finiteScreenerNumber(row.pb), pbMin, pbMax)) return false

  const roeMin = finiteScreenerNumber(filters.roeMin) ?? undefined
  const roeMax = finiteScreenerNumber(filters.roeMax) ?? undefined
  if (!inRange(finiteScreenerNumber(row.roe), roeMin, roeMax)) return false

  const rsiMin = finiteScreenerNumber(filters.rsiMin) ?? undefined
  const rsiMax = finiteScreenerNumber(filters.rsiMax) ?? undefined
  if (!inRange(finiteScreenerNumber(row.rsi), rsiMin, rsiMax)) return false

  const deMin = finiteScreenerNumber(filters.deMin) ?? undefined
  const deMax = finiteScreenerNumber(filters.deMax) ?? undefined
  if (!inRange(finiteScreenerNumber(row.de), deMin, deMax)) return false

  const mcapMin = finiteScreenerNumber(filters.marketCapMin) ?? undefined
  const mcapMax = finiteScreenerNumber(filters.marketCapMax) ?? undefined
  if (mcapMin !== undefined || mcapMax !== undefined) {
    const mcap = finiteScreenerNumber(row.marketCap)
    if (mcap === null || mcap <= 0) return false
    if (mcapMin !== undefined && mcap < mcapMin) return false
    if (mcapMax !== undefined && mcap > mcapMax) return false
  }

  const volMin = finiteScreenerNumber(filters.volumeMin) ?? undefined
  if (volMin !== undefined) {
    const vol = finiteScreenerNumber(row.volume)
    if (vol === null || vol < volMin) return false
  }

  return true
}

function resolveNumericSortValue(row: ScreenerStock, key: string): number | null {
  if (key === "changePercent") {
    return finiteScreenerNumber(row.changePercent ?? row.change_pct ?? row.changePct)
  }
  if (key === "price") {
    return finiteScreenerNumber(row.price ?? row.matchPrice)
  }
  return finiteScreenerNumber(row[key])
}

export function filterAndSortScreenerStocks(
  universe: ScreenerStock[],
  filters: Record<string, unknown>,
): ScreenerStock[] {
  const matched = universe.filter((row) => matchesScreenerFilters(row, filters))

  const sortKey = typeof filters.sort === "string" && filters.sort ? filters.sort : "changePercent"
  const dir = filters.sortDir === "asc" ? 1 : -1

  return matched.toSorted((a, b) => {
    const symA = String(a.symbol ?? "")
    const symB = String(b.symbol ?? "")
    if (sortKey === "symbol") {
      return dir * VI_SYMBOL_COLLATOR.compare(symA, symB)
    }
    const av = resolveNumericSortValue(a, sortKey)
    const bv = resolveNumericSortValue(b, sortKey)
    if (av === null && bv === null) return VI_SYMBOL_COLLATOR.compare(symA, symB)
    if (av === null) return 1
    if (bv === null) return -1
    if (av !== bv) return dir * (av - bv)
    return VI_SYMBOL_COLLATOR.compare(symA, symB)
  })
}
