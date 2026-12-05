import {
  SECTOR_COLOR_PALETTE,
  classifyVnTheme,
  formatShortSectorName,
} from "./sector-weights"
import { resolveTradeOrderStatusMeta, type OrderStatusMeta } from "./trade-terminal"
import type { PortfolioPosition } from "./use-portfolio"

export interface NormalizedOrder {
  id: string
  symbol: string
  sectorCode: string
  sectorLabel: string
  exchange: string
  side: "BUY" | "SELL"
  orderType: string
  quantity: number
  orderQuantity: number
  filledQuantity: number
  remainingQuantity: number
  lockedCash: number
  price: number
  totalValue: number
  status: string
  statusMeta: OrderStatusMeta
  createdAt: string
  executedAt?: string | null
}

export interface ClosedStockTrade {
  sym: string
  sectorCode: string
  sectorLabel: string
  exchange: string
  buyQty: number
  sellQty: number
  matchedQty: number
  avgBuy: number
  avgSell: number
  investedVnd: number
  retPct: number
  pnlVnd: number
  tradesCount: number
  holdingDays: number | null
  firstDate: string
  lastDate: string
  orders: NormalizedOrder[]
}

export interface SectorAttributionItem {
  sectorCode: string
  sectorLabel: string
  color: string
  symbols: string[]
  tradesCount: number
  winCount: number
  totalCount: number
  capitalVnd: number
  weightPct: number
  pnlVnd: number
  retPct: number
}

export interface PersonalCharter {
  styleTarget: "T_PLUS" | "SWING" | "POSITION"
  favoriteSectors: string[]
  maxPosWeightPct: number
  maxStopLossPct: number
}

export const DEFAULT_CHARTER: PersonalCharter = {
  styleTarget: "SWING",
  favoriteSectors: ["VAN_TAI_CANG_BIEN", "NGAN_HANG", "DAU_KHI"],
  maxPosWeightPct: 15,
  maxStopLossPct: 5,
}

export const CHARTER_SECTOR_GROUPS: {
  group: string
  codes: string[]
}[] = [
  {
    group: "Tài chính & Bất động sản",
    codes: ["NGAN_HANG", "CHUNG_KHOAN", "BDS_DAN_CU"],
  },
  {
    group: "Sản xuất & Vật liệu",
    codes: ["THEP", "PHAN_BON_HOA_CHAT", "CONG_NGHIEP_THIET_BI"],
  },
  {
    group: "Năng lượng, Vận tải & Công nghệ",
    codes: ["DAU_KHI", "VAN_TAI_CANG_BIEN", "DIEN_NUOC", "CONG_NGHE_TRUYEN_THONG"],
  },
]

// Slots 0..5 of SECTOR_COLOR_PALETTE pass all 5 dataviz light-mode gates on #ffffff and #f5f6f3
export const VALIDATED_CHART_COLORS = SECTOR_COLOR_PALETTE.slice(0, 6)

const LEGACY_CHARTER_SECTOR_MAP: Record<string, string> = {
  BANKS: "NGAN_HANG",
  TRANSPORTATION: "VAN_TAI_CANG_BIEN",
  FINANCIAL_SERVICES: "CHUNG_KHOAN",
  REAL_ESTATE: "BDS_DAN_CU",
  OIL_GAS: "DAU_KHI",
  CHEMICALS: "PHAN_BON_HOA_CHAT",
  BASIC_RESOURCES: "THEP",
  TECHNOLOGY: "CONG_NGHE_TRUYEN_THONG",
  RETAIL_TRADE: "BAN_LE",
  UTILITIES: "DIEN_NUOC",
}

export function normalizeCharterSectorCode(raw: string): string {
  const upper = String(raw || "").trim().toUpperCase()
  return LEGACY_CHARTER_SECTOR_MAP[upper] ?? classifyVnTheme("", upper)
}

export const toFiniteNumber = (value: unknown): number | null =>
  value === null || value === undefined || value === "" || !Number.isFinite(Number(value))
    ? null
    : Number(value)

export const fmtNumberVi = (value: number | null | undefined, digits = 0): string => {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—"
  return value.toLocaleString("vi-VN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

export const fmtVnd = (value: number | null | undefined, suffix = " ₫"): string => {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—"
  return `${Math.round(value).toLocaleString("vi-VN")}${suffix}`
}

export const signedVnd = (value: number | null | undefined, suffix = " ₫"): string => {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—"
  const rounded = Math.round(value)
  const sign = rounded > 0 ? "+" : rounded < 0 ? "−" : ""
  return `${sign}${Math.abs(rounded).toLocaleString("vi-VN")}${suffix}`
}

export const fmtPctVi = (value: number | null | undefined, digits = 1): string => {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—"
  const sign = value < 0 ? "−" : ""
  return `${sign}${Math.abs(value).toFixed(digits).replace(".", ",")}%`
}

export const signedPctVi = (value: number | null | undefined, digits = 2): string => {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—"
  const sign = value > 0 ? "+" : value < 0 ? "−" : ""
  return `${sign}${Math.abs(value).toFixed(digits).replace(".", ",")}%`
}

export const fmtRatioVi = (value: number | null | undefined, digits = 1, suffix = "×"): string => {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—"
  return `${value.toFixed(digits).replace(".", ",")}${suffix}`
}

export const shortVnd = (val: number | null | undefined, signed = false): string => {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—"
  const abs = Math.abs(val)
  const sign = val > 0 ? (signed ? "+" : "") : val < 0 ? "−" : ""
  if (abs >= 1_000_000_000) {
    const billions = Math.round(abs / 10_000_000) / 100
    return `${sign}${billions.toFixed(2).replace(".", ",")} tỷ ₫`
  }
  if (abs >= 1_000_000) {
    const millions = Math.round(abs / 10_000) / 100
    return `${sign}${millions.toFixed(2).replace(".", ",")} tr ₫`
  }
  if (abs >= 1_000) {
    return `${sign}${Math.round(abs / 1_000).toLocaleString("vi-VN")}k ₫`
  }
  return `${sign}${Math.round(abs).toLocaleString("vi-VN")} ₫`
}

export const fmtShortDate = (iso: string): string => {
  const parts = String(iso || "").slice(0, 10).split("-")
  return parts.length === 3 ? `${parts[2]}/${parts[1]}` : String(iso || "—")
}

export const fmtFullDate = (iso: string): string => {
  const parts = String(iso || "").slice(0, 10).split("-")
  return parts.length === 3 ? `${parts[2]}/${parts[1]}/${parts[0]}` : String(iso || "—")
}

export const fmtVietnamDateTime = (iso: string, compact = false): string => {
  if (!iso) return "—"
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return String(iso)
  const datePart = d.toLocaleDateString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    ...(compact ? {} : { year: "numeric" }),
  })
  const timePart = d.toLocaleTimeString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
  return `${datePart} ${timePart}`
}

export function resolvePortfolioSector(symbol: string, rawSector?: unknown): {
  code: string
  label: string
} {
  const code = classifyVnTheme(symbol, rawSector ? String(rawSector) : undefined)
  return {
    code,
    label: formatShortSectorName(code),
  }
}

export function normalizeOrdersAndRoundTrips(rawOrders: Record<string, unknown>[]): {
  normalizedOrders: NormalizedOrder[]
  filledOrdersCount: number
  openOrders: NormalizedOrder[]
  closedTrades: ClosedStockTrade[]
  buyCount: number
  sellCount: number
  totalGrossWinVnd: number
  totalCutLossVnd: number
} {
  const normalizedOrders: NormalizedOrder[] = []
  const bySym: Record<
    string,
    {
      sectorCode: string
      sectorLabel: string
      exchange: string
      buyVal: number
      buyQty: number
      sellVal: number
      sellQty: number
      tradesCount: number
      firstDate: string
      lastDate: string
      orders: NormalizedOrder[]
    }
  > = {}

  let buyCount = 0
  let sellCount = 0

  const chronological = [...rawOrders].reverse()
  for (let i = 0; i < chronological.length; i++) {
    const raw = chronological[i]
    const symbol = String(raw.symbol ?? raw.ticker ?? "").trim().toUpperCase()
    if (!symbol) continue
    const side: "BUY" | "SELL" = String(raw.side || "").toUpperCase() === "BUY" ? "BUY" : "SELL"
    const orderType = String(raw.orderType || "LO").toUpperCase()
    const status = String(raw.status ?? "FILLED").toUpperCase()
    const quantity = Number(raw.quantity ?? raw.filledQuantity ?? 0)
    const filledQty =
      raw.filledQuantity != null
        ? Number(raw.filledQuantity)
        : status === "FILLED" || status === "EXECUTED" || status === "FILLED_REPLAY"
          ? quantity
          : 0
    const rawPrice = Number(
      (filledQty > 0 ? raw.avgFillPrice : null) ?? raw.price ?? raw.limitPrice ?? 0
    )
    const price = rawPrice > 0 && rawPrice < 500 ? Math.round(rawPrice * 1000) : Math.round(rawPrice)
    if (!Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(price) || price <= 0) continue

    const sector = resolvePortfolioSector(symbol, raw.sector)
    const exchange = String(raw.exchange || "HOSE").toUpperCase()
    const createdAt = String(raw.createdAt ?? raw.date ?? "")
    const executedAt = raw.executedAt ? String(raw.executedAt) : null
    const effectiveDate = executedAt || createdAt
    const statusMeta = resolveTradeOrderStatusMeta(status, filledQty)
    const remainingQty =
      raw.remainingQuantity != null
        ? Math.max(0, Number(raw.remainingQuantity))
        : statusMeta.isOpen
          ? Math.max(0, quantity - filledQty)
          : 0
    const lockedCash = Number(raw.lockedCash ?? 0)

    const norm: NormalizedOrder = {
      id: String(raw.id ?? `${symbol}-${i}`),
      symbol,
      sectorCode: sector.code,
      sectorLabel: sector.label,
      exchange,
      side,
      orderType,
      quantity: filledQty > 0 ? filledQty : quantity,
      orderQuantity: quantity,
      filledQuantity: filledQty,
      remainingQuantity: remainingQty,
      lockedCash: Number.isFinite(lockedCash) && lockedCash > 0 ? lockedCash : 0,
      price,
      totalValue: filledQty > 0 ? filledQty * price : statusMeta.isCancelled ? 0 : quantity * price,
      status,
      statusMeta,
      createdAt,
      executedAt,
    }
    normalizedOrders.push(norm)

    if (filledQty <= 0) continue

    if (!bySym[symbol]) {
      bySym[symbol] = {
        sectorCode: sector.code,
        sectorLabel: sector.label,
        exchange,
        buyVal: 0,
        buyQty: 0,
        sellVal: 0,
        sellQty: 0,
        tradesCount: 0,
        firstDate: effectiveDate,
        lastDate: effectiveDate,
        orders: [],
      }
    }
    const bucket = bySym[symbol]
    bucket.tradesCount += 1
    if (!bucket.firstDate || (effectiveDate && effectiveDate < bucket.firstDate)) {
      bucket.firstDate = effectiveDate
    }
    if (!bucket.lastDate || (effectiveDate && effectiveDate > bucket.lastDate)) {
      bucket.lastDate = effectiveDate
    }
    bucket.orders.push(norm)

    if (side === "BUY") {
      bucket.buyVal += filledQty * price
      bucket.buyQty += filledQty
      buyCount += 1
    } else {
      bucket.sellVal += filledQty * price
      bucket.sellQty += filledQty
      sellCount += 1
    }
  }

  const closedTrades: ClosedStockTrade[] = []
  for (const [sym, b] of Object.entries(bySym)) {
    const matchedQty = Math.min(b.buyQty, b.sellQty)
    if (matchedQty <= 0) continue
    const avgBuy = Math.round(b.buyVal / b.buyQty)
    const avgSell = Math.round(b.sellVal / b.sellQty)
    const investedVnd = Math.round(avgBuy * matchedQty)
    const pnlVnd = Math.round((b.sellVal / b.sellQty - b.buyVal / b.buyQty) * matchedQty)
    const retPct = avgBuy > 0 ? ((avgSell - avgBuy) / avgBuy) * 100 : 0
    const t0 = Date.parse(b.firstDate)
    const t1 = Date.parse(b.lastDate)
    const holdingDays =
      Number.isFinite(t0) && Number.isFinite(t1) && t1 >= t0
        ? Math.max(1, Math.round((t1 - t0) / 86_400_000))
        : null

    closedTrades.push({
      sym,
      sectorCode: b.sectorCode,
      sectorLabel: b.sectorLabel,
      exchange: b.exchange,
      buyQty: b.buyQty,
      sellQty: b.sellQty,
      matchedQty,
      avgBuy,
      avgSell,
      investedVnd,
      retPct,
      pnlVnd,
      tradesCount: b.tradesCount,
      holdingDays,
      firstDate: b.firstDate,
      lastDate: b.lastDate,
      orders: [...b.orders].reverse(),
    })
  }

  closedTrades.sort((a, b) => b.pnlVnd - a.pnlVnd)
  const newestFirst = normalizedOrders.reverse()
  const filledOrdersCount = newestFirst.filter((o) => o.filledQuantity > 0).length
  const openOrders = newestFirst.filter((o) => o.statusMeta.isOpen)
  const totalGrossWinVnd = closedTrades
    .filter((t) => t.pnlVnd > 0)
    .reduce((s, t) => s + t.pnlVnd, 0)
  const totalCutLossVnd = closedTrades
    .filter((t) => t.pnlVnd < 0)
    .reduce((s, t) => s + t.pnlVnd, 0)

  return {
    normalizedOrders: newestFirst,
    filledOrdersCount,
    openOrders,
    closedTrades,
    buyCount,
    sellCount,
    totalGrossWinVnd,
    totalCutLossVnd,
  }
}

export interface EquitySeriesPoint {
  date: string
  nav: number
  pnlVnd: number
  windowPortRetPct: number
  vniPoints: number | null
  vniRetPct: number
  alphaSpreadPct: number
  ddPct: number
}

export interface LinearAxisBounds {
  min: number
  max: number
  ticks: [number, number, number]
}

export function computeLinearAxisBounds(values: number[], minSpan: number): LinearAxisBounds {
  if (values.length === 0) {
    return { min: 0, max: minSpan, ticks: [0, minSpan / 2, minSpan] }
  }
  const rawMin = Math.min(...values)
  const rawMax = Math.max(...values)
  const span = Math.max(rawMax - rawMin, minSpan)
  const pad = span * 0.14
  const min = rawMin - pad
  const max = rawMax + pad
  const mid = (min + max) / 2
  return { min, max, ticks: [min, mid, max] }
}

export type EquityWindowSize = 15 | 30 | 60 | "all"

export function buildEquitySeries(
  curvePoints: { date: string; value: number }[],
  benchmarkPoints: { date: string; value: number }[] | undefined,
  openingCash: number | null,
  windowSize: EquityWindowSize | number
): {
  series: EquitySeriesPoint[]
  baseCapital: number
  navBounds: LinearAxisBounds
  pctBounds: LinearAxisBounds
  minDrawdownPct: number
  peakIdx: number
} {
  const isFullHistory = windowSize === "all"
  const sliced = isFullHistory ? curvePoints : curvePoints.slice(-windowSize)
  const baseCapital =
    openingCash ?? (sliced.length > 0 && sliced[0].value > 0 ? sliced[0].value : 0)
  const windowStartNav = isFullHistory
    ? baseCapital
    : sliced.length > 0 && sliced[0].value > 0
      ? sliced[0].value
      : baseCapital
  const benchList = benchmarkPoints ?? []

  const findVniOnOrBefore = (dateStr: string): number | null => {
    if (benchList.length === 0) return null
    let found: number | null = null
    for (let i = 0; i < benchList.length; i++) {
      if (benchList[i].date <= dateStr && benchList[i].value > 0) {
        found = benchList[i].value
      }
    }
    return found ?? (benchList[0]?.value > 0 ? benchList[0].value : null)
  }

  const vniStart = sliced.length > 0 ? findVniOnOrBefore(sliced[0].date) : null
  let runningPeak = baseCapital > 0 ? baseCapital : 0
  const series: EquitySeriesPoint[] = []

  for (let i = 0; i < sliced.length; i++) {
    const pt = sliced[i]
    if (pt.value > runningPeak) runningPeak = pt.value
    const ddPct = runningPeak > 0 ? ((pt.value - runningPeak) / runningPeak) * 100 : 0
    const windowPortRetPct =
      windowStartNav > 0 ? ((pt.value - windowStartNav) / windowStartNav) * 100 : 0
    const vniVal = findVniOnOrBefore(pt.date)
    const vniRetPct =
      vniStart && vniStart > 0 && vniVal !== null ? ((vniVal - vniStart) / vniStart) * 100 : 0
    const alphaSpreadPct = windowPortRetPct - vniRetPct

    series.push({
      date: pt.date,
      nav: pt.value,
      pnlVnd: pt.value - baseCapital,
      windowPortRetPct,
      vniPoints: vniVal,
      vniRetPct,
      alphaSpreadPct,
      ddPct,
    })
  }

  const navVals = series.length > 0 ? [baseCapital, ...series.map((p) => p.nav)] : [baseCapital]
  const navBounds = computeLinearAxisBounds(navVals, Math.max(baseCapital * 0.006, 1_000_000))

  const pctVals =
    series.length > 0
      ? [0, ...series.flatMap((p) => [p.windowPortRetPct, p.vniRetPct])]
      : [-1, 0, 1]
  const pctBounds = computeLinearAxisBounds(pctVals, 1.5)

  const rawMinDd = series.length > 0 ? Math.min(0, ...series.map((p) => p.ddPct)) : 0
  const minDrawdownPct = Math.min(-1, Math.floor(rawMinDd * 1.15 * 10) / 10)

  let peakIdx = 0
  for (let i = 1; i < series.length; i++) {
    if (series[i].nav > series[peakIdx].nav) peakIdx = i
  }

  return { series, baseCapital, navBounds, pctBounds, minDrawdownPct, peakIdx }
}

export function buildSectorAttribution(
  positions: PortfolioPosition[],
  closedTrades: ClosedStockTrade[],
  scope: "open" | "all"
): SectorAttributionItem[] {
  const map = new Map<
    string,
    {
      sectorCode: string
      sectorLabel: string
      symbols: Set<string>
      tradesCount: number
      winCount: number
      totalCount: number
      capitalVnd: number
      pnlVnd: number
    }
  >()

  let totalCapital = 0

  for (const p of positions) {
    const sector = resolvePortfolioSector(p.symbol, p.sector)
    const cap = Math.max(0, p.marketValue ?? p.costBasis ?? p.avgPrice * p.quantity)
    totalCapital += cap
    const existing = map.get(sector.code) ?? {
      sectorCode: sector.code,
      sectorLabel: sector.label,
      symbols: new Set<string>(),
      tradesCount: 0,
      winCount: 0,
      totalCount: 0,
      capitalVnd: 0,
      pnlVnd: 0,
    }
    existing.symbols.add(p.symbol.toUpperCase())
    existing.tradesCount += 1
    existing.totalCount += 1
    if ((p.pnl ?? 0) >= 0) existing.winCount += 1
    existing.capitalVnd += cap
    existing.pnlVnd += p.pnl ?? 0
    map.set(sector.code, existing)
  }

  if (scope === "all") {
    for (const t of closedTrades) {
      totalCapital += Math.max(0, t.investedVnd)
      const existing = map.get(t.sectorCode) ?? {
        sectorCode: t.sectorCode,
        sectorLabel: t.sectorLabel,
        symbols: new Set<string>(),
        tradesCount: 0,
        winCount: 0,
        totalCount: 0,
        capitalVnd: 0,
        pnlVnd: 0,
      }
      existing.symbols.add(t.sym)
      existing.tradesCount += t.tradesCount
      existing.totalCount += 1
      if (t.pnlVnd > 0) existing.winCount += 1
      existing.capitalVnd += Math.max(0, t.investedVnd)
      existing.pnlVnd += t.pnlVnd
      map.set(t.sectorCode, existing)
    }
  }

  // Deterministic color assignment by alphabetical sectorCode (entity-bound, never rank-recolored)
  const sortedByCapital = Array.from(map.values()).sort((a, b) => b.capitalVnd - a.capitalVnd)
  const entityCodes = Array.from(map.keys()).sort()

  return sortedByCapital.map((item) => {
    const entityIdx = Math.max(0, entityCodes.indexOf(item.sectorCode))
    return {
      sectorCode: item.sectorCode,
      sectorLabel: item.sectorLabel,
      color: VALIDATED_CHART_COLORS[entityIdx % VALIDATED_CHART_COLORS.length],
      symbols: Array.from(item.symbols),
      tradesCount: item.tradesCount,
      winCount: item.winCount,
      totalCount: item.totalCount,
      capitalVnd: item.capitalVnd,
      weightPct: totalCapital > 0 ? (item.capitalVnd / totalCapital) * 100 : 0,
      pnlVnd: item.pnlVnd,
      retPct: item.capitalVnd > 0 ? (item.pnlVnd / item.capitalVnd) * 100 : 0,
    }
  })
}

export interface CharterComplianceReport {
  worstClosedLoss: { sym: string; retPct: number } | null
  stopLossBreached: boolean
  overweightPositions: { symbol: string; weightPct: number }[]
  openStopLossBreaches: { symbol: string; pnlPercent: number }[]
}

export function evaluateCharterCompliance(
  positions: PortfolioPosition[],
  closedTrades: ClosedStockTrade[],
  charter: PersonalCharter
): CharterComplianceReport {
  const losingClosed = closedTrades.filter((t) => t.retPct < 0)
  let worstClosedLoss: { sym: string; retPct: number } | null = null
  for (const t of losingClosed) {
    if (!worstClosedLoss || t.retPct < worstClosedLoss.retPct) {
      worstClosedLoss = { sym: t.sym, retPct: t.retPct }
    }
  }

  const stopLossBreached =
    worstClosedLoss !== null && Math.abs(worstClosedLoss.retPct) > charter.maxStopLossPct

  const overweightPositions = positions
    .filter((p) => p.weight !== null && p.weight > charter.maxPosWeightPct)
    .map((p) => ({ symbol: p.symbol, weightPct: Number(p.weight) }))

  const openStopLossBreaches = positions
    .filter((p) => p.pnlPercent !== null && p.pnlPercent <= -charter.maxStopLossPct)
    .map((p) => ({ symbol: p.symbol, pnlPercent: Number(p.pnlPercent) }))

  return {
    worstClosedLoss,
    stopLossBreached,
    overweightPositions,
    openStopLossBreaches,
  }
}

export function buildMonthlyStats(
  equityCurve: { date: string; value: number }[],
  openingCash: number | null
): {
  yearMonth: string
  label: string
  sessions: number
  endNav: number
  deltaVnd: number
  retPct: number
}[] {
  if (equityCurve.length < 2) return []
  const monthsMap: Record<string, { first: number; last: number; count: number }> = {}
  for (const pt of equityCurve) {
    const m = String(pt.date || "").slice(0, 7)
    if (!m || !Number.isFinite(pt.value)) continue
    if (!monthsMap[m]) {
      monthsMap[m] = { first: pt.value, last: pt.value, count: 0 }
    }
    monthsMap[m].last = pt.value
    monthsMap[m].count += 1
  }
  const entries = Object.entries(monthsMap).sort((a, b) => a[0].localeCompare(b[0]))
  let prevEnd = openingCash ?? entries[0]?.[1]?.first ?? 0
  return entries.map(([ym, item]) => {
    const deltaVnd = item.last - prevEnd
    const retPct = prevEnd > 0 ? (deltaVnd / prevEnd) * 100 : 0
    prevEnd = item.last
    const [yr, mo] = ym.split("-")
    return {
      yearMonth: ym,
      label: `Tháng ${mo}/${yr?.slice(2)}`,
      sessions: item.count,
      endNav: item.last,
      deltaVnd,
      retPct,
    }
  })
}

export function buildOrdersCsv(orders: NormalizedOrder[]): string {
  const header = [
    "Mã CP",
    "Ngành",
    "Chiều",
    "Loại lệnh",
    "Khớp / Đặt",
    "Giá khớp (VND)",
    "Giá trị (VND)",
    "Trạng thái",
    "Thời gian (VN)",
  ]
  const rows = orders.map((o) => [
    o.symbol,
    o.sectorLabel,
    o.side === "BUY" ? "Mua" : "Bán",
    o.orderType,
    `${o.filledQuantity}/${o.orderQuantity}`,
    String(o.price),
    String(o.totalValue),
    o.statusMeta.label,
    fmtVietnamDateTime(o.executedAt || o.createdAt),
  ])
  return (
    "\uFEFF" +
    [header, ...rows]
      .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(","))
      .join("\n")
  )
}

export type PnlHeatTier = -3 | -2 | -1 | 0 | 1 | 2 | 3

export interface DailyPnlSession {
  date: string
  yearMonth: string
  dayOfMonth: number
  weekday: number // 0 = Mon .. 4 = Fri (UTC date-only deterministic)
  nav: number
  prevNav: number
  pnlVnd: number
  retPct: number
  tier: PnlHeatTier
  orders: NormalizedOrder[]
}

export interface CalendarWeekRow {
  weekKey: string
  days: ({
    date: string
    dayOfMonth: number
    inMonth: boolean
    isFuture: boolean
    session: DailyPnlSession | null
  })[]
  weekPnlVnd: number
  weekRetPct: number | null
  activeDays: number
  ordersCount: number
}

export interface HeatmapWeekColumn {
  weekKey: string
  monthLabel: string | null
  days: (DailyPnlSession | null)[] // length 5: Mon..Fri
}

export interface DailyPnlSummaryStats {
  totalDays: number
  winDays: number
  lossDays: number
  flatDays: number
  orderDays: number
  bestDay: DailyPnlSession | null
  worstDay: DailyPnlSession | null
  longestWinStreak: number
}

function parseIsoDateUtc(isoDate: string): { year: number; month: number; day: number; utcMs: number; monBasedWeekday: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || "").slice(0, 10))
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  const utcMs = Date.UTC(year, month - 1, day)
  const dt = new Date(utcMs)
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null
  }
  const jsDay = dt.getUTCDay() // 0=Sun..6=Sat
  const monBasedWeekday = (jsDay + 6) % 7 // 0=Mon..6=Sun
  return { year, month, day, utcMs, monBasedWeekday }
}

function formatUtcIsoDate(utcMs: number): string {
  const dt = new Date(utcMs)
  const y = dt.getUTCFullYear()
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0")
  const d = String(dt.getUTCDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

function toVietnamIsoDate(isoTimestamp: string): string | null {
  if (!isoTimestamp) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoTimestamp.trim())) return isoTimestamp.trim()
  const d = new Date(isoTimestamp)
  if (!Number.isFinite(d.getTime())) return null
  // Compute UTC+7 date without relying on ICU locale quirks
  const vnMs = d.getTime() + 7 * 3_600_000
  return formatUtcIsoDate(vnMs)
}

export function classifyDailyPnlTier(pnlVnd: number, retPct: number): PnlHeatTier {
  if (!Number.isFinite(pnlVnd) || !Number.isFinite(retPct)) return 0
  if (Math.abs(pnlVnd) < 1_000 || Math.abs(retPct) < 0.005) return 0
  const absRet = Math.abs(retPct)
  const mag = absRet >= 0.75 ? 3 : absRet >= 0.25 ? 2 : 1
  return (pnlVnd > 0 ? mag : -mag) as PnlHeatTier
}

export function buildDailyPnlSessions(
  equityCurve: { date: string; value: number }[],
  openingCash: number | null,
  orders: NormalizedOrder[]
): {
  sessions: DailyPnlSession[]
  months: string[]
  stats: DailyPnlSummaryStats
} {
  // Deduplicate by YYYY-MM-DD keeping latest value, sort ascending
  const byDate = new Map<string, number>()
  for (const pt of equityCurve) {
    const key = String(pt.date || "").slice(0, 10)
    if (!parseIsoDateUtc(key) || !Number.isFinite(pt.value)) continue
    byDate.set(key, pt.value)
  }
  const sortedDates = Array.from(byDate.keys()).sort()

  const ordersByDate = new Map<string, NormalizedOrder[]>()
  for (const ord of orders) {
    if (ord.filledQuantity <= 0) continue
    const vnDate = toVietnamIsoDate(ord.executedAt || ord.createdAt)
    if (!vnDate) continue
    const list = ordersByDate.get(vnDate) ?? []
    list.push(ord)
    ordersByDate.set(vnDate, list)
  }

  const sessions: DailyPnlSession[] = []
  const monthSet = new Set<string>()
  let winDays = 0
  let lossDays = 0
  let flatDays = 0
  let orderDays = 0
  let bestDay: DailyPnlSession | null = null
  let worstDay: DailyPnlSession | null = null
  let curStreak = 0
  let longestWinStreak = 0

  for (let i = 0; i < sortedDates.length; i++) {
    const date = sortedDates[i]
    const parsed = parseIsoDateUtc(date)
    if (!parsed) continue
    const nav = byDate.get(date) ?? 0
    const prevNav =
      i === 0
        ? openingCash !== null && openingCash > 0
          ? openingCash
          : nav
        : (byDate.get(sortedDates[i - 1]) ?? nav)
    const pnlVnd = Math.round(nav - prevNav)
    const retPct = prevNav > 0 ? (pnlVnd / prevNav) * 100 : 0
    const tier = classifyDailyPnlTier(pnlVnd, retPct)
    const dayOrders = ordersByDate.get(date) ?? []
    const yearMonth = date.slice(0, 7)
    monthSet.add(yearMonth)

    const session: DailyPnlSession = {
      date,
      yearMonth,
      dayOfMonth: parsed.day,
      weekday: Math.min(4, parsed.monBasedWeekday),
      nav,
      prevNav,
      pnlVnd,
      retPct,
      tier,
      orders: dayOrders,
    }
    sessions.push(session)

    if (dayOrders.length > 0) orderDays += 1
    if (tier > 0) {
      winDays += 1
      curStreak += 1
      if (curStreak > longestWinStreak) longestWinStreak = curStreak
    } else if (tier < 0) {
      lossDays += 1
      curStreak = 0
    } else {
      flatDays += 1
      curStreak = 0
    }

    if (!bestDay || session.pnlVnd > bestDay.pnlVnd) bestDay = session
    if (!worstDay || session.pnlVnd < worstDay.pnlVnd) worstDay = session
  }

  return {
    sessions,
    months: Array.from(monthSet).sort(),
    stats: {
      totalDays: sessions.length,
      winDays,
      lossDays,
      flatDays,
      orderDays,
      bestDay: bestDay && bestDay.pnlVnd > 0 ? bestDay : null,
      worstDay: worstDay && worstDay.pnlVnd < 0 ? worstDay : null,
      longestWinStreak,
    },
  }
}

export function buildMonthlyCalendarGrid(
  sessions: DailyPnlSession[],
  yearMonth: string
): {
  weeks: CalendarWeekRow[]
  monthPnlVnd: number
  monthRetPct: number | null
  monthWinDays: number
  monthLossDays: number
  monthFlatDays: number
} {
  const m = /^(\d{4})-(\d{2})$/.exec(yearMonth)
  if (!m) {
    return {
      weeks: [],
      monthPnlVnd: 0,
      monthRetPct: null,
      monthWinDays: 0,
      monthLossDays: 0,
      monthFlatDays: 0,
    }
  }
  const year = Number(m[1])
  const month = Number(m[2])
  const sessionMap = new Map<string, DailyPnlSession>()
  for (const s of sessions) sessionMap.set(s.date, s)
  const latestDate = sessions.length > 0 ? sessions[sessions.length - 1].date : ""

  const firstOfMonthMs = Date.UTC(year, month - 1, 1)
  const lastDayOfMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const lastOfMonthMs = Date.UTC(year, month - 1, lastDayOfMonth)

  // Find Monday of the first week that contains at least one weekday (Mon..Fri) of this month
  const firstDow = (new Date(firstOfMonthMs).getUTCDay() + 6) % 7 // 0=Mon..6=Sun
  let cursorMonMs = firstOfMonthMs - firstDow * 86_400_000
  if (firstDow >= 5) {
    // Month starts on Sat/Sun -> advance to next Monday so row 1 isn't all out-of-month
    cursorMonMs += 7 * 86_400_000
  }

  const weeks: CalendarWeekRow[] = []
  let monthPnlVnd = 0
  let monthStartPrevNav: number | null = null
  let monthWinDays = 0
  let monthLossDays = 0
  let monthFlatDays = 0

  while (cursorMonMs <= lastOfMonthMs) {
    const days: CalendarWeekRow["days"] = []
    let weekPnlVnd = 0
    let weekStartPrevNav: number | null = null
    let activeDays = 0
    let ordersCount = 0
    let hasAnyInMonthDay = false

    for (let offset = 0; offset < 5; offset++) {
      const dayMs = cursorMonMs + offset * 86_400_000
      const iso = formatUtcIsoDate(dayMs)
      const dt = new Date(dayMs)
      const inMonth = dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1
      if (inMonth) hasAnyInMonthDay = true
      const session = inMonth ? (sessionMap.get(iso) ?? null) : null
      const isFuture = inMonth && latestDate !== "" && iso > latestDate

      if (session) {
        if (weekStartPrevNav === null) weekStartPrevNav = session.prevNav
        if (monthStartPrevNav === null) monthStartPrevNav = session.prevNav
        weekPnlVnd += session.pnlVnd
        monthPnlVnd += session.pnlVnd
        activeDays += 1
        ordersCount += session.orders.length
        if (session.tier > 0) monthWinDays += 1
        else if (session.tier < 0) monthLossDays += 1
        else monthFlatDays += 1
      }

      days.push({
        date: iso,
        dayOfMonth: dt.getUTCDate(),
        inMonth,
        isFuture,
        session,
      })
    }

    if (hasAnyInMonthDay) {
      weeks.push({
        weekKey: formatUtcIsoDate(cursorMonMs),
        days,
        weekPnlVnd,
        weekRetPct:
          activeDays > 0 && weekStartPrevNav && weekStartPrevNav > 0
            ? (weekPnlVnd / weekStartPrevNav) * 100
            : null,
        activeDays,
        ordersCount,
      })
    }

    cursorMonMs += 7 * 86_400_000
  }

  return {
    weeks,
    monthPnlVnd,
    monthRetPct:
      monthStartPrevNav && monthStartPrevNav > 0 ? (monthPnlVnd / monthStartPrevNav) * 100 : null,
    monthWinDays,
    monthLossDays,
    monthFlatDays,
  }
}

export function buildSessionHeatmapMatrix(
  sessions: DailyPnlSession[],
  maxWeeks = 52
): HeatmapWeekColumn[] {
  if (sessions.length === 0) return []
  const firstParsed = parseIsoDateUtc(sessions[0].date)
  const lastParsed = parseIsoDateUtc(sessions[sessions.length - 1].date)
  if (!firstParsed || !lastParsed) return []

  const sessionMap = new Map<string, DailyPnlSession>()
  for (const s of sessions) sessionMap.set(s.date, s)

  const startMonMs = firstParsed.utcMs - firstParsed.monBasedWeekday * 86_400_000
  const endMonMs = lastParsed.utcMs - lastParsed.monBasedWeekday * 86_400_000

  const allCols: HeatmapWeekColumn[] = []
  let prevLabeledMonth = ""

  for (let monMs = startMonMs; monMs <= endMonMs; monMs += 7 * 86_400_000) {
    const days: (DailyPnlSession | null)[] = []
    let newMonthSession: DailyPnlSession | null = null
    let firstSessionInWeek: DailyPnlSession | null = null
    for (let offset = 0; offset < 5; offset++) {
      const iso = formatUtcIsoDate(monMs + offset * 86_400_000)
      const s = sessionMap.get(iso) ?? null
      if (s && !firstSessionInWeek) firstSessionInWeek = s
      if (s && s.yearMonth !== prevLabeledMonth && !newMonthSession) newMonthSession = s
      days.push(s)
    }

    const ym =
      newMonthSession?.yearMonth ??
      firstSessionInWeek?.yearMonth ??
      formatUtcIsoDate(monMs).slice(0, 7)
    let monthLabel: string | null = null
    if (ym !== prevLabeledMonth) {
      prevLabeledMonth = ym
      monthLabel = `T${ym.slice(5, 7)}`
    }

    allCols.push({
      weekKey: formatUtcIsoDate(monMs),
      monthLabel,
      days,
    })
  }

  return allCols.slice(-maxWeeks)
}

export interface TreemapRect<T> {
  item: T
  x: number
  y: number
  w: number
  h: number
}

/**
 * Bruls-Huizing-van Wijk Squarified Treemap layout.
 * Packs weighted items cleanly into a [0..width] × [0..height] container
 * with near-square aspect ratios, zero overlaps, and exact 100% area conservation.
 */
export function computeSquarifiedTreemap<T>(
  items: { item: T; weight: number }[],
  width: number,
  height: number
): TreemapRect<T>[] {
  const valid = items
    .filter((entry) => Number.isFinite(entry.weight) && entry.weight > 0)
    .sort((a, b) => b.weight - a.weight)

  if (valid.length === 0 || width <= 0 || height <= 0) return []

  const totalWeight = valid.reduce((sum, entry) => sum + entry.weight, 0)
  if (totalWeight <= 0) return []

  const totalArea = width * height
  const scaled = valid.map((entry) => ({
    item: entry.item,
    area: (entry.weight / totalWeight) * totalArea,
  }))

  const worstAspect = (areas: number[], sideLen: number): number => {
    if (areas.length === 0 || sideLen <= 0) return Infinity
    const s = areas.reduce((acc, a) => acc + a, 0)
    const minA = Math.min(...areas)
    const maxA = Math.max(...areas)
    if (minA <= 0 || s <= 0) return Infinity
    const sideSq = sideLen * sideLen
    return Math.max((sideSq * maxA) / (s * s), (s * s) / (sideSq * minA))
  }

  const out: TreemapRect<T>[] = []
  let rx = 0
  let ry = 0
  let rw = width
  let rh = height
  let remaining = [...scaled]

  while (remaining.length > 0) {
    const verticalStrip = rw >= rh
    const shortSide = Math.max(0.01, Math.min(rw, rh))
    const row: typeof remaining = [remaining[0]]
    let rowAreas = [remaining[0].area]
    let idx = 1

    while (idx < remaining.length) {
      const nextArea = remaining[idx].area
      const curWorst = worstAspect(rowAreas, shortSide)
      const nextWorst = worstAspect([...rowAreas, nextArea], shortSide)
      if (nextWorst <= curWorst) {
        row.push(remaining[idx])
        rowAreas = [...rowAreas, nextArea]
        idx += 1
      } else {
        break
      }
    }

    const rowAreaSum = rowAreas.reduce((acc, a) => acc + a, 0)
    const stripThickness = rowAreaSum / shortSide

    if (verticalStrip) {
      let curY = ry
      for (const entry of row) {
        const tileH = stripThickness > 0 ? entry.area / stripThickness : 0
        out.push({ item: entry.item, x: rx, y: curY, w: stripThickness, h: tileH })
        curY += tileH
      }
      rx += stripThickness
      rw = Math.max(0, rw - stripThickness)
    } else {
      let curX = rx
      for (const entry of row) {
        const tileW = stripThickness > 0 ? entry.area / stripThickness : 0
        out.push({ item: entry.item, x: curX, y: ry, w: tileW, h: stripThickness })
        curX += tileW
      }
      ry += stripThickness
      rh = Math.max(0, rh - stripThickness)
    }

    remaining = remaining.slice(idx)
  }

  return out
}
