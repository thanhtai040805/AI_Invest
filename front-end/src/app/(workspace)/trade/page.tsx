"use client"

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ChevronDown, ChevronUp, Search, X } from "lucide-react"
import { marketApi, portfolioApi, stockApi } from "@/lib/api"
import { WatchlistPanel } from "@/components/WatchlistPanel"
import { getSocket, retainOhlc } from "@/lib/socket"
import { useRealtimeMarket, useRealtimeStock } from "@/lib/use-realtime"
import {
  usePortfolio,
  type PortfolioPosition,
  type PortfolioSnapshot,
} from "@/lib/use-portfolio"
import { fmt, fmtPct } from "@/components/ui"
import {
  classifyVnTheme,
  formatShortSectorName,
  getSectorColor,
} from "@/lib/sector-weights"
import { computeTradingSession } from "@/lib/trading-session"
import {
  computeOrderFinancials,
  computeQuickLotQuantity,
  evaluateLotInput,
  formatGroupedIntInput,
  formatOrderTypeVi,
  getHoseTickStepVnd,
  resolveStockDisplayName,
  resolveTradeOrderStatusMeta,
  stripNonDigits,
  type HoseOrderType,
  type TradeSide,
} from "@/lib/trade-terminal"
import {
  FAST_DAILY_CANDLE_LIMIT,
  TradingViewChart,
  isIndexSymbol,
  resolveSeriesPriceScale,
  scaleCandlePrice,
} from "@/lib/tv-chart"
import type { ApiMarketStock, Stock } from "@/types"

const DEFAULT_SYMBOLS = ["HPG", "FPT", "SSI", "VCB", "MBB", "TCB"]
const LEDGER_PAGE_STEP = 50

interface RawCandle {
  date?: string
  time?: string | number
  timestamp?: string | number
  open?: number
  high?: number
  low?: number
  close?: number
  volume?: number
}

interface LiveOhlcTick {
  symbol?: string
  resolution?: string
  timestamp?: number | string
  open?: number
  high?: number
  low?: number
  close?: number
  volume?: number
}

interface CandlePoint {
  date: string
  label: string
  open: number
  high: number
  low: number
  close: number
  volume: number
  sma20: number | null
}

interface BookLevel {
  price: number
  volume: number
}

interface OrderbookState {
  symbol: string
  bids: BookLevel[]
  asks: BookLevel[]
  receivedAt: number | null
  lastUpdate: string | null
  stale: boolean
}

interface TradeOrderRecord {
  id: string
  symbol: string
  stockName?: string
  sector?: string | null
  exchange?: string | null
  side: TradeSide
  orderType: string
  price: number
  limitPrice?: number
  avgFillPrice?: number | null
  quantity: number
  filledQuantity?: number
  remainingQuantity?: number
  lockedCash?: number
  lockedShares?: number
  status: string
  createdAt?: string
}

const vnDateFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
})

function toVnDateKey(raw?: string | number | Date): string {
  if (raw == null || raw === "") return ""
  if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10)
  const d =
    raw instanceof Date
      ? raw
      : typeof raw === "number"
        ? new Date(raw > 1e12 ? raw : raw * 1000)
        : /^\d+$/.test(raw)
          ? new Date(Number(raw) > 1e12 ? Number(raw) : Number(raw) * 1000)
          : new Date(raw)
  if (Number.isNaN(d.getTime())) return ""
  const parts = vnDateFormatter.formatToParts(d)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ""
  return `${get("year")}-${get("month")}-${get("day")}`
}

const fmtPrice = (n: number | null | undefined) =>
  n != null && Number.isFinite(Number(n)) && Number(n) > 0 ? fmt(Math.round(Number(n))) : "—"

const fmtVND = (n: number | null | undefined) =>
  n != null && Number.isFinite(Number(n)) ? fmt(Math.round(Number(n))) : "0"

const fmtNumber = (n: number | null | undefined) =>
  n != null && Number.isFinite(Number(n)) ? fmt(Math.round(Number(n))) : "0"

const fmtPercent = (n: number | null | undefined) =>
  n != null && Number.isFinite(Number(n)) ? fmtPct(Number(n)) : "0,00%"

const toneText = (val: number | null | undefined) => {
  const v = Number(val ?? 0)
  if (v > 0) return "text-[var(--color-gain)]"
  if (v < 0) return "text-[var(--color-loss)]"
  return "text-[var(--color-ref)]"
}

function hosePriceTone(
  price: number | null | undefined,
  ref: number | null | undefined,
  ceiling?: number | null,
  floor?: number | null
): string {
  const p = Number(price ?? 0)
  if (!Number.isFinite(p) || p <= 0) return "text-[var(--color-muted)]"
  const c = Number(ceiling ?? 0)
  const f = Number(floor ?? 0)
  const r = Number(ref ?? 0)
  if (c > 0 && p >= c) return "text-[var(--color-ceiling)]"
  if (f > 0 && p <= f) return "text-[var(--color-floor)]"
  if (r > 0) {
    if (p === r) return "text-[var(--color-ref)]"
    return p > r ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
  }
  return "text-[var(--color-ink)]"
}

function toVndPrice(value: unknown, fallback = 0): number {
  const n = Number(value ?? fallback)
  if (!Number.isFinite(n) || n <= 0) return fallback
  return n < 500 ? Math.round(n * 1000) : Math.round(n)
}

function resolveCoherentBands(ref: number, price: number, rawCeiling: number, rawFloor: number) {
  const anchor = ref > 0 ? ref : price
  if (anchor <= 0) return { ceiling: 0, floor: 0 }
  const step = getHoseTickStepVnd(anchor)
  const calcCeiling = Math.floor((anchor * 1.07) / step) * step
  const calcFloor = Math.ceil((anchor * 0.93) / step) * step

  const isCoherent =
    rawCeiling > anchor &&
    rawFloor > 0 &&
    rawFloor < anchor &&
    Math.abs(rawCeiling / anchor - 1.07) <= 0.008 &&
    Math.abs(rawFloor / anchor - 0.93) <= 0.008 &&
    (price <= 0 || (price >= rawFloor && price <= rawCeiling))

  if (isCoherent) {
    return { ceiling: rawCeiling, floor: rawFloor }
  }
  return {
    ceiling: price > 0 ? Math.max(calcCeiling, price) : calcCeiling,
    floor: price > 0 ? Math.min(calcFloor, price) : calcFloor,
  }
}

function formatCompactVol(vol: number): string {
  if (!Number.isFinite(vol) || vol <= 0) return "0"
  if (vol >= 1_000_000) return `${(vol / 1_000_000).toFixed(2).replace(".", ",")} tr`
  if (vol >= 1_000) return `${(vol / 1_000).toFixed(1).replace(".", ",")} K`
  return fmtNumber(vol)
}

function formatBookVolume(vol: number): string {
  if (!Number.isFinite(vol) || vol <= 0) return "—"
  if (vol >= 10_000_000) return `${(vol / 1_000_000).toFixed(2).replace(".", ",")} tr`
  return fmtNumber(vol)
}

function normalizeBookLevels(raw: unknown, side: "BID" | "ASK"): BookLevel[] {
  if (!Array.isArray(raw)) return []
  const byPrice = new Map<number, number>()
  for (const item of raw) {
    let rawPrice: unknown
    let rawVol: unknown
    if (Array.isArray(item)) {
      rawPrice = item[0]
      rawVol = item[1]
    } else if (item && typeof item === "object") {
      const rec = item as Record<string, unknown>
      rawPrice = rec.price ?? rec.p
      rawVol = rec.volume ?? rec.q ?? rec.quantity
    }
    const price = toVndPrice(rawPrice, 0)
    const volume = Math.round(Number(rawVol ?? 0))
    if (price > 0 && Number.isFinite(volume) && volume > 0) {
      byPrice.set(price, (byPrice.get(price) ?? 0) + volume)
    }
  }
  const levels = Array.from(byPrice.entries()).map(([price, volume]) => ({ price, volume }))
  levels.sort((a, b) => (side === "BID" ? b.price - a.price : a.price - b.price))
  return levels.slice(0, 3)
}

function formatTimeVi(msOrDate?: number | Date | null): string {
  if (!msOrDate) return ""
  const d = msOrDate instanceof Date ? msOrDate : new Date(msOrDate)
  if (Number.isNaN(d.getTime())) return ""
  return d.toLocaleTimeString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  })
}

function formatDateTimeVi(iso?: string): { date: string; time: string } {
  if (!iso) return { date: "—", time: "" }
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return { date: iso.slice(0, 10), time: "" }
  return {
    date: d.toLocaleDateString("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    }),
    time: d.toLocaleTimeString("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }),
  }
}

function formatShortDateTimeVi(iso?: string): { shortDate: string; time: string; full: string } {
  if (!iso) return { shortDate: "—", time: "", full: "—" }
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) {
    const s = iso.slice(0, 10)
    return { shortDate: s, time: "", full: s }
  }
  const fullDt = formatDateTimeVi(iso)
  const shortDate = d.toLocaleDateString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
  })
  return { shortDate, time: fullDt.time, full: `${fullDt.date} ${fullDt.time}`.trim() }
}

function formatCompactOrderTypeCode(rawType?: string): string {
  const clean = String(rawType ?? "LO").trim().toUpperCase()
  if (clean === "REPLAY_MARKET" || clean === "MARKET" || clean === "MP") return "MP"
  if (clean === "REPLAY_LIMIT" || clean === "LIMIT" || clean === "LO") return "LO"
  if (clean === "ATO" || clean === "ATC") return clean
  return clean || "LO"
}

function mapStockQuote(
  symbol: string,
  quote: Record<string, unknown> | null,
  profile: Record<string, unknown> | null
): Stock {
  const price = toVndPrice(quote?.price ?? quote?.close)
  const rawRefCandidate = quote?.ref ?? quote?.prevClose ?? quote?.prior_close
  const ref = rawRefCandidate == null ? price : toVndPrice(rawRefCandidate, price)
  const rawChange =
    quote?.change_pct ?? quote?.changePercent ?? quote?.changePct ?? quote?.change_percent
  const changePct =
    rawChange != null && Number.isFinite(Number(rawChange))
      ? Number(Number(rawChange).toFixed(2))
      : ref > 0 && price > 0
        ? Number((((price - ref) / ref) * 100).toFixed(2))
        : 0
  const rawCeiling = toVndPrice(quote?.ceiling, 0)
  const rawFloor = toVndPrice(quote?.floor, 0)
  const { ceiling, floor } = resolveCoherentBands(ref, price, rawCeiling, rawFloor)
  const volNum = Number(quote?.volume ?? quote?.volume_total ?? 0)
  const cleanName = resolveStockDisplayName(symbol, profile?.name ?? quote?.name)

  return {
    symbol,
    name: cleanName,
    sector: String(profile?.industry ?? profile?.sector ?? ""),
    price,
    changePct,
    ref,
    ceiling,
    floor,
    volume: volNum > 0 ? formatCompactVol(volNum) : "—",
    foreign: Number(quote?.foreign_flow ?? quote?.foreign_net_vol ?? 0),
    weight: 0,
    momentum: 0,
    rs: 0,
    flow: 0,
    factor: "Neutral",
    risk: "Unknown",
    beneish: "UNKNOWN",
    spark: [],
  }
}

/* ============================================================================
 * FRAMELESS 3-LEVEL HOSE T-BOARD (DOCKED ABOVE ORDER TICKET IN RIGHT SPINE)
 * ============================================================================ */
function BidAskOrderbook({
  bids,
  asks,
  refPrice,
  ceilingPrice,
  floorPrice,
  selectedOrderPrice,
  isTradingSession,
  orderbookStale,
  receivedAt,
  onSelectPrice,
}: {
  bids: BookLevel[]
  asks: BookLevel[]
  refPrice: number
  ceilingPrice: number
  floorPrice: number
  selectedOrderPrice: number
  isTradingSession: boolean
  orderbookStale: boolean
  receivedAt: number | null
  onSelectPrice: (price: number) => void
}) {
  const [collapsed, setCollapsed] = useState(false)
  const hasRealDepth = bids.length > 0 || asks.length > 0
  const bestBid = bids[0]?.price ?? 0
  const bestAsk = asks[0]?.price ?? 0
  const spread = bestBid > 0 && bestAsk > 0 && bestAsk >= bestBid ? bestAsk - bestBid : null

  const totalBidVol = useMemo(() => bids.reduce((sum, b) => sum + b.volume, 0), [bids])
  const totalAskVol = useMemo(() => asks.reduce((sum, a) => sum + a.volume, 0), [asks])
  const totalBookVol = totalBidVol + totalAskVol
  const bidPct = totalBookVol > 0 ? Math.round((totalBidVol / totalBookVol) * 100) : 50
  const askPct = totalBookVol > 0 ? 100 - bidPct : 50

  const maxLevelVol = useMemo(
    () => Math.max(...bids.map((b) => b.volume), ...asks.map((a) => a.volume), 1),
    [bids, asks]
  )

  const liveTime = formatTimeVi(receivedAt)
  const isRealtimeBook = isTradingSession && hasRealDepth && !orderbookStale

  return (
    <section aria-label="Bảng chào Mua Bán 3 bước giá" className="shrink-0 bg-[var(--color-surface)]">
      {/* Refined 32px Header with Clear Spread & Collapse Toggle */}
      <div className="h-8 px-4 flex items-center justify-between gap-2 border-b border-[var(--color-line)]">
        <span className="text-[12px] font-semibold text-[var(--color-ink)] whitespace-nowrap">
          Chào giá
        </span>

        <div className="flex items-center gap-2 font-mono text-[10.5px] tabular-nums whitespace-nowrap">
          {spread !== null && (
            <span className="text-[var(--color-muted)]" title={`Lực mua ${bidPct}% · Lực bán ${askPct}%`}>
              Chênh <strong className="font-semibold text-[var(--color-ink-2)]">{fmtPrice(spread)} ₫</strong>
            </span>
          )}
          {isRealtimeBook && (
            <span
              className="inline-flex items-center gap-1 text-[var(--color-gain)]"
              title={`Cập nhật trực tiếp ${liveTime}`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--color-gain)] pulse-subtle" />
            </span>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? "Mở bảng chào giá" : "Thu gọn bảng chào giá"}
            title={collapsed ? "Mở bảng chào giá" : "Thu gọn bảng chào giá"}
            className="h-5 w-5 -mr-1 inline-flex items-center justify-center rounded-[4px] text-[var(--color-muted)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)] transition-colors"
          >
            {collapsed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {!collapsed && hasRealDepth && (
        <>
          {/* 2px Full-Width Bid/Ask Pressure Hairline */}
          <div
            className="h-[2px] w-full overflow-hidden bg-[var(--color-loss)]/70"
            title={`Lực 3 bước giá: Mua ${bidPct}% · Bán ${askPct}%`}
          >
            <div
              className="h-full w-full bg-[var(--color-gain)] origin-left transition-transform duration-150"
              style={{ transform: `scaleX(${bidPct / 100})` }}
            />
          </div>

          {/* Symmetric T-Board Grid */}
          <div className="grid grid-cols-2 divide-x divide-[var(--color-line)]">
            {/* LEFT: BID */}
            <div>
              <div className="grid grid-cols-[1fr_68px] items-center border-b border-[var(--color-line)]/80 bg-[var(--color-paper)]/45 px-3.5 h-[22px] font-mono text-[9.5px] uppercase tracking-[0.06em] text-[var(--color-muted)]">
                <span>KL mua</span>
                <span className="text-right font-semibold text-[var(--color-gain)]">Giá mua</span>
              </div>
              <div className="divide-y divide-[var(--color-line)]/45">
                {[0, 1, 2].map((idx) => {
                  const level = bids[idx]
                  const rank = idx + 1
                  if (!level) {
                    return (
                      <div
                        key={`bid-empty-${rank}`}
                        className="grid h-[25px] grid-cols-[1fr_68px] items-center px-3.5 font-mono text-[11px] tabular-nums text-[var(--color-muted)]"
                      >
                        <span className="text-[10px]">Mua {rank}</span>
                        <span className="text-right">—</span>
                      </div>
                    )
                  }
                  const depthPct = Math.max(6, Math.round((level.volume / maxLevelVol) * 100))
                  const isSelected = selectedOrderPrice === level.price
                  const tone = hosePriceTone(level.price, refPrice, ceilingPrice, floorPrice)

                  return (
                    <button
                      key={`bid-${rank}-${level.price}`}
                      type="button"
                      onClick={() => onSelectPrice(level.price)}
                      title={`Điền giá Mua ${rank}: ${fmtPrice(level.price)} ₫`}
                      className={`group relative grid h-[25px] w-full grid-cols-[1fr_68px] items-center overflow-hidden px-3.5 text-left font-mono text-[11.5px] tabular-nums transition-colors ${
                        isSelected
                          ? "bg-[var(--color-gain-soft)]/55 ring-1 ring-inset ring-[var(--color-gain)]/40"
                          : "hover:bg-[var(--color-soft)]/60"
                      }`}
                    >
                      <span
                        className="pointer-events-none absolute inset-y-0.5 inset-x-0 bg-[var(--color-gain)]/10 origin-right transition-transform duration-[140ms] ease-[var(--ease-out-expo)]"
                        style={{ transform: `scaleX(${depthPct / 100})` }}
                      />
                      <span
                        className={`relative truncate ${
                          rank === 1 ? "font-medium text-[var(--color-ink)]" : "text-[var(--color-ink-2)]"
                        }`}
                      >
                        {formatBookVolume(level.volume)}
                      </span>
                      <span
                        className={`relative text-right ${rank === 1 ? "font-bold" : "font-semibold"} ${tone}`}
                      >
                        {fmtPrice(level.price)}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* RIGHT: ASK */}
            <div>
              <div className="grid grid-cols-[68px_1fr] items-center border-b border-[var(--color-line)]/80 bg-[var(--color-paper)]/45 px-3.5 h-[22px] font-mono text-[9.5px] uppercase tracking-[0.06em] text-[var(--color-muted)]">
                <span className="font-semibold text-[var(--color-loss)]">Giá bán</span>
                <span className="text-right">KL bán</span>
              </div>
              <div className="divide-y divide-[var(--color-line)]/45">
                {[0, 1, 2].map((idx) => {
                  const level = asks[idx]
                  const rank = idx + 1
                  if (!level) {
                    return (
                      <div
                        key={`ask-empty-${rank}`}
                        className="grid h-[25px] grid-cols-[68px_1fr] items-center px-3.5 font-mono text-[11px] tabular-nums text-[var(--color-muted)]"
                      >
                        <span>—</span>
                        <span className="text-right text-[10px]">Bán {rank}</span>
                      </div>
                    )
                  }
                  const depthPct = Math.max(6, Math.round((level.volume / maxLevelVol) * 100))
                  const isSelected = selectedOrderPrice === level.price
                  const tone = hosePriceTone(level.price, refPrice, ceilingPrice, floorPrice)

                  return (
                    <button
                      key={`ask-${rank}-${level.price}`}
                      type="button"
                      onClick={() => onSelectPrice(level.price)}
                      title={`Điền giá Bán ${rank}: ${fmtPrice(level.price)} ₫`}
                      className={`group relative grid h-[25px] w-full grid-cols-[68px_1fr] items-center overflow-hidden px-3.5 text-left font-mono text-[11.5px] tabular-nums transition-colors ${
                        isSelected
                          ? "bg-[var(--color-loss-soft)]/55 ring-1 ring-inset ring-[var(--color-loss)]/40"
                          : "hover:bg-[var(--color-soft)]/60"
                      }`}
                    >
                      <span
                        className="pointer-events-none absolute inset-y-0.5 inset-x-0 bg-[var(--color-loss)]/10 origin-left transition-transform duration-[140ms] ease-[var(--ease-out-expo)]"
                        style={{ transform: `scaleX(${depthPct / 100})` }}
                      />
                      <span className={`relative ${rank === 1 ? "font-bold" : "font-semibold"} ${tone}`}>
                        {fmtPrice(level.price)}
                      </span>
                      <span
                        className={`relative text-right truncate ${
                          rank === 1 ? "font-medium text-[var(--color-ink)]" : "text-[var(--color-ink-2)]"
                        }`}
                      >
                        {formatBookVolume(level.volume)}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        </>
      )}

      {!collapsed && !hasRealDepth && (
        <div className="px-3 py-2 text-center text-[11px] text-[var(--color-muted)] bg-[var(--color-paper)]/45">
          Chờ dữ liệu chào giá phiên HOSE (09:00–14:45)
        </div>
      )}
    </section>
  )
}

/* ============================================================================
 * MAIN WORKSPACE: FRAMELESS EDGE-TO-EDGE PRECISION TRADING TERMINAL (/trade)
 * ============================================================================ */
export default function TradePage() {
  const [baseSnapshot, setBaseSnapshot] = useState<PortfolioSnapshot | null>(null)
  const reloadPortfolio = useCallback(async () => {
    try {
      const snap = (await portfolioApi.snapshot()) as PortfolioSnapshot
      setBaseSnapshot(snap)
    } catch {
      // preserve previous snapshot
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void reloadPortfolio()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [reloadPortfolio])

  const portfolioData = usePortfolio(baseSnapshot, reloadPortfolio)

  const [symbol, setSymbol] = useState(() => {
    if (typeof window !== "undefined") {
      const p = new URLSearchParams(window.location.search).get("symbol")?.trim().toUpperCase()
      if (p && /^[A-Z0-9]{1,10}$/.test(p)) return p
    }
    return "HPG"
  })
  const [symDropdownOpen, setSymDropdownOpen] = useState(false)
  const [symQuery, setSymQuery] = useState("")
  const symDropdownRef = useRef<HTMLDivElement>(null)

  const [seedUniverse, setSeedUniverse] = useState<ApiMarketStock[]>([])
  const [stockLoadError, setStockLoadError] = useState<string | null>(null)
  const [seedRetry, setSeedRetry] = useState(0)

  const [initialStock, setInitialStock] = useState<Stock | undefined>(undefined)
  const [candleBundle, setCandleBundle] = useState<{ symbol: string; items: RawCandle[] }>({
    symbol: "",
    items: [],
  })
  const [apiOrderbook, setApiOrderbook] = useState<OrderbookState>({
    symbol: "HPG",
    bids: [],
    asks: [],
    receivedAt: null,
    lastUpdate: null,
    stale: true,
  })
  const [liveForeignBillion, setLiveForeignBillion] = useState<number | null>(null)

  // Order Ticket state
  const [side, setSide] = useState<TradeSide>(() => {
    if (typeof window !== "undefined") {
      const s = new URLSearchParams(window.location.search).get("side")?.trim().toUpperCase()
      if (s === "BUY" || s === "SELL") return s
    }
    return "BUY"
  })
  const [orderType, setOrderType] = useState<HoseOrderType>("LO")
  const [qtyInput, setQtyInput] = useState("100")
  const [priceInput, setPriceInput] = useState(() => {
    if (typeof window !== "undefined") {
      const p = Number(new URLSearchParams(window.location.search).get("price") ?? 0)
      if (Number.isFinite(p) && p > 0) return String(Math.round(p))
    }
    return ""
  })
  const [priceInputFlash, setPriceInputFlash] = useState(false)
  const [showDraftOrderOnChart, setShowDraftOrderOnChart] = useState(() => {
    if (typeof window !== "undefined") {
      const p = Number(new URLSearchParams(window.location.search).get("price") ?? 0)
      return Number.isFinite(p) && p > 0
    }
    return false
  })
  const [submitting, setSubmitting] = useState(false)
  const [actionOrderId, setActionOrderId] = useState<string | null>(null)
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null)
  const [amendingOrder, setAmendingOrder] = useState<TradeOrderRecord | null>(null)
  const [amendPriceInput, setAmendPriceInput] = useState("")
  const [amendQtyInput, setAmendQtyInput] = useState("")
  const [orderNotice, setOrderNotice] = useState<{
    tone: "gain" | "loss"
    text: string
    orderId?: string
  } | null>(null)

  // Primary Left Workspace View ("chart" | "orders" | "watchlist") — zero chart/blotter vertical squishing
  const [workspaceView, setWorkspaceView] = useState<"chart" | "orders" | "watchlist">("chart")
  const [ledgerFilter, setLedgerFilter] = useState<"ALL" | "OPEN" | "SYMBOL" | "BUY" | "SELL">("ALL")
  const [ledgerSearch, setLedgerSearch] = useState("")
  const [visibleOrderLimit, setVisibleOrderLimit] = useState(LEDGER_PAGE_STEP)
  const [selectedOrderReceipt, setSelectedOrderReceipt] = useState<TradeOrderRecord | null>(null)

  const sessionState = computeTradingSession()

  // Close symbol dropdown on outside click (attached only while open)
  useEffect(() => {
    if (!symDropdownOpen) return
    function onOutside(e: MouseEvent) {
      if (symDropdownRef.current && !symDropdownRef.current.contains(e.target as Node)) {
        setSymDropdownOpen(false)
      }
    }
    document.addEventListener("mousedown", onOutside)
    return () => document.removeEventListener("mousedown", onOutside)
  }, [symDropdownOpen])

  // Dismiss modals/popovers on Escape
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return
      if (amendingOrder) setAmendingOrder(null)
      else if (selectedOrderReceipt) setSelectedOrderReceipt(null)
      else if (symDropdownOpen) setSymDropdownOpen(false)
      else if (confirmCancelId) setConfirmCancelId(null)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [amendingOrder, selectedOrderReceipt, symDropdownOpen, confirmCancelId])

  // Live market-wide snapshot
  const { snapshot: liveMarketSnapshot } = useRealtimeMarket(undefined, { tape: false, heatmap: false })

  useEffect(() => {
    let active = true
    marketApi
      .snapshot()
      .then((snap) => {
        if (!active) return
        const list = Array.isArray((snap as { stocks?: unknown })?.stocks)
          ? ((snap as { stocks: ApiMarketStock[] }).stocks ?? [])
          : []
        setSeedUniverse(list)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  const marketUniverse = useMemo(() => {
    if (Array.isArray(liveMarketSnapshot?.stocks) && liveMarketSnapshot.stocks.length > 0) {
      return liveMarketSnapshot.stocks
    }
    return seedUniverse
  }, [liveMarketSnapshot?.stocks, seedUniverse])

  const selectSymbol = useCallback((nextSym: string, nextSide?: TradeSide, prefillQty?: number) => {
    const clean = nextSym.trim().toUpperCase()
    if (!clean) return
    setSymbol(clean)
    setSymDropdownOpen(false)
    setSymQuery("")
    setInitialStock(undefined)
    setCandleBundle({ symbol: clean, items: [] })
    setPriceInput("")
    setShowDraftOrderOnChart(false)
    setOrderNotice(null)
    setLiveForeignBillion(null)
    setStockLoadError(null)
    if (nextSide) setSide(nextSide)
    if (prefillQty && prefillQty >= 100) {
      setQtyInput(String(Math.floor(prefillQty / 100) * 100))
    }
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href)
      url.searchParams.set("symbol", clean)
      window.history.replaceState({}, "", url.toString())
    }
  }, [])

  const syncOrderbookSnapshot = useCallback((sym: string) => {
    const targetSym = sym.trim().toUpperCase()
    stockApi
      .orderbook(targetSym)
      .then((ob) => {
        const rec = (ob ?? {}) as Record<string, unknown>
        const lastUpdate = rec.lastUpdate ? String(rec.lastUpdate) : null
        let receivedAt = Number(rec.receivedAt ?? 0)
        if (receivedAt > 0 && receivedAt < 1_000_000_000_000) receivedAt *= 1000
        if (!receivedAt && lastUpdate) {
          receivedAt = Date.parse(lastUpdate) || 0
        }
        const stale = rec.stale === true || !receivedAt || Date.now() - receivedAt >= 15_000
        setApiOrderbook({
          symbol: targetSym,
          bids: normalizeBookLevels(rec.bids, "BID"),
          asks: normalizeBookLevels(rec.asks, "ASK"),
          receivedAt: receivedAt > 0 ? receivedAt : null,
          lastUpdate,
          stale,
        })
      })
      .catch(() =>
        setApiOrderbook({
          symbol: targetSym,
          bids: [],
          asks: [],
          receivedAt: null,
          lastUpdate: null,
          stale: true,
        })
      )
  }, [])

  // Initial seed per symbol
  useEffect(() => {
    let active = true
    const targetSym = symbol.trim().toUpperCase()
    Promise.all([
      stockApi.quote(targetSym).catch(() => null),
      stockApi.profile(targetSym).catch(() => null),
      stockApi.ohlcv(targetSym, { limit: FAST_DAILY_CANDLE_LIMIT, interval: "1D" }).catch(() => []),
      stockApi.orderbook(targetSym).catch(() => null),
    ]).then(([quote, profile, ohlcv, ob]) => {
      if (!active) return
      const mapped = mapStockQuote(
        targetSym,
        quote as Record<string, unknown> | null,
        profile as Record<string, unknown> | null
      )
      setInitialStock(mapped)
      setPriceInput((prev) => (prev ? prev : mapped.price > 0 ? String(mapped.price) : ""))
      const candleList = Array.isArray(ohlcv)
        ? ohlcv
        : Array.isArray((ohlcv as { data?: unknown })?.data)
          ? ((ohlcv as { data: RawCandle[] }).data ?? [])
          : []
      setCandleBundle({ symbol: targetSym, items: candleList as RawCandle[] })
      if (!quote && candleList.length === 0) {
        setStockLoadError(`Không tải được dữ liệu thị trường cho ${targetSym}.`)
      } else {
        setStockLoadError(null)
      }

      const rec = (ob ?? {}) as Record<string, unknown>
      const lastUpdate = rec.lastUpdate ? String(rec.lastUpdate) : null
      let receivedAt = Number(rec.receivedAt ?? 0)
      if (receivedAt > 0 && receivedAt < 1_000_000_000_000) receivedAt *= 1000
      if (!receivedAt && lastUpdate) {
        receivedAt = Date.parse(lastUpdate) || 0
      }
      const stale = rec.stale === true || !receivedAt || Date.now() - receivedAt >= 15_000
      setApiOrderbook({
        symbol: targetSym,
        bids: normalizeBookLevels(rec.bids, "BID"),
        asks: normalizeBookLevels(rec.asks, "ASK"),
        receivedAt: receivedAt > 0 ? receivedAt : null,
        lastUpdate,
        stale,
      })
    })
    return () => {
      active = false
    }
  }, [symbol, seedRetry])

  // Subscribe to live 1D OHLC candles, foreign flow & automatic reconnect sync
  useEffect(() => {
    const sym = symbol.trim().toUpperCase()
    if (!sym) return
    const socket = getSocket()
    const releaseOhlc = retainOhlc(sym, "1D")

    const onConnect = () => {
      syncOrderbookSnapshot(sym)
      void reloadPortfolio()
    }

    const onOhlcTick = (data: LiveOhlcTick) => {
      if (!data || (data.symbol && data.symbol.toUpperCase() !== sym)) return
      if (data.resolution && data.resolution.toUpperCase() !== "1D") return
      const close = toVndPrice(data.close)
      if (close <= 0) return
      const tickDateKey = toVnDateKey(data.timestamp) || toVnDateKey(new Date())
      setCandleBundle((bundle) => {
        if (bundle.symbol !== sym) return bundle
        const prev = bundle.items
        if (!prev.length) {
          return {
            symbol: sym,
            items: [
              {
                date: tickDateKey,
                open: toVndPrice(data.open, close),
                high: Math.max(toVndPrice(data.high, close), close),
                low: Math.min(toVndPrice(data.low, close), close),
                close,
                volume: Number(data.volume ?? 0),
              },
            ],
          }
        }
        const next = [...prev]
        const last = next[next.length - 1]
        const lastKey = toVnDateKey(last.date ?? last.time ?? last.timestamp)
        if (lastKey && lastKey === tickDateKey) {
          const prevOpen = toVndPrice(last.open, close)
          const prevHigh = toVndPrice(last.high, close)
          const prevLow = toVndPrice(last.low, close)
          next[next.length - 1] = {
            ...last,
            open: toVndPrice(data.open, prevOpen),
            high: Math.max(toVndPrice(data.high, prevHigh), close, prevHigh),
            low: Math.min(data.low ? toVndPrice(data.low, prevLow) : prevLow, close, prevLow),
            close,
            volume: Math.max(Number(data.volume ?? 0), Number(last.volume ?? 0)),
          }
        } else if (!lastKey || tickDateKey > lastKey) {
          next.push({
            date: tickDateKey,
            open: toVndPrice(data.open, close),
            high: Math.max(toVndPrice(data.high, close), close),
            low: Math.min(toVndPrice(data.low, close), close),
            close,
            volume: Number(data.volume ?? 0),
          })
        }
        return { symbol: sym, items: next }
      })
    }

    const onForeignTick = (data: Record<string, unknown>) => {
      if (!data) return
      const rawFlow = data.foreign_flow ?? data.netValueBillion
      if (rawFlow != null && Number.isFinite(Number(rawFlow))) {
        setLiveForeignBillion(Number(rawFlow))
        return
      }
      const netVnd =
        data.netValue != null
          ? Number(data.netValue)
          : data.buyValue != null || data.sellValue != null
            ? Number(data.buyValue ?? 0) - Number(data.sellValue ?? 0)
            : NaN
      if (Number.isFinite(netVnd)) {
        setLiveForeignBillion(netVnd / 1_000_000_000)
      }
    }

    const onOrderUpdated = () => {
      syncOrderbookSnapshot(sym)
      void reloadPortfolio()
    }

    socket.on("connect", onConnect)
    socket.on(`stock:ohlc:${sym}`, onOhlcTick)
    socket.on(`stock:ohlcClosed:${sym}`, onOhlcTick)
    socket.on(`stock:foreign:${sym}`, onForeignTick)
    socket.on("portfolio:order_updated", onOrderUpdated)

    return () => {
      releaseOhlc()
      socket.off("connect", onConnect)
      socket.off(`stock:ohlc:${sym}`, onOhlcTick)
      socket.off(`stock:ohlcClosed:${sym}`, onOhlcTick)
      socket.off(`stock:foreign:${sym}`, onForeignTick)
      socket.off("portfolio:order_updated", onOrderUpdated)
    }
  }, [symbol, syncOrderbookSnapshot, reloadPortfolio])

  const {
    stock: liveStock,
    orderbook: wsOrderbook,
    isLive,
    lastTickAt,
    flash,
    tickSeq,
  } = useRealtimeStock(symbol, initialStock)

  const snapshotMatch = useMemo(
    () => marketUniverse.find((item) => String(item.symbol ?? "").toUpperCase() === symbol),
    [marketUniverse, symbol]
  )

  const stock = useMemo(() => {
    const matchedLive = liveStock?.symbol?.toUpperCase() === symbol ? liveStock : undefined
    const matchedInit = initialStock?.symbol?.toUpperCase() === symbol ? initialStock : undefined
    const base = matchedLive ?? matchedInit ?? mapStockQuote(symbol, null, null)
    const price = toVndPrice(base.price)
    const rawRef = base.ref != null && base.ref > 0 ? toVndPrice(base.ref, price) : price
    const { ceiling, floor } = resolveCoherentBands(
      rawRef,
      price,
      toVndPrice(base.ceiling, 0),
      toVndPrice(base.floor, 0)
    )
    const cleanName =
      resolveStockDisplayName(symbol, base.name) ||
      resolveStockDisplayName(symbol, snapshotMatch?.name)
    const snapSector = (snapshotMatch as { sector?: string } | undefined)?.sector
    const themeCode = classifyVnTheme(symbol, base.sector || snapSector)
    const sectorShort = formatShortSectorName(themeCode)
    const sectorColor = getSectorColor(themeCode)

    const foreignFlow =
      liveForeignBillion != null
        ? liveForeignBillion
        : snapshotMatch?.foreign_flow != null && Number.isFinite(Number(snapshotMatch.foreign_flow))
          ? Number(snapshotMatch.foreign_flow)
          : null
    const rawVolStr = String(base.volume ?? "").trim()
    const parsedVolNum = /^\d+(\.\d+)?$/.test(rawVolStr) ? Number(rawVolStr) : NaN
    const snapVolNum = Number(snapshotMatch?.volume ?? 0)
    const displayVolume =
      Number.isFinite(parsedVolNum) && parsedVolNum > 0
        ? formatCompactVol(parsedVolNum)
        : rawVolStr && rawVolStr !== "—" && rawVolStr !== "0"
          ? rawVolStr
          : snapVolNum > 0
            ? formatCompactVol(snapVolNum)
            : "—"

    const priceDiff = rawRef > 0 && price > 0 ? price - rawRef : 0
    const changePct =
      base.changePct != null && Number.isFinite(Number(base.changePct))
        ? Number(Number(base.changePct).toFixed(2))
        : rawRef > 0 && price > 0
          ? Number((((price - rawRef) / rawRef) * 100).toFixed(2))
          : 0

    return {
      ...base,
      price,
      ref: rawRef,
      ceiling,
      floor,
      changePct,
      volume: displayVolume,
      name: cleanName,
      sectorShort,
      sectorColor,
      foreignFlow,
      priceDiff,
    }
  }, [liveStock, initialStock, snapshotMatch, liveForeignBillion, symbol])

  const candles: CandlePoint[] = useMemo(() => {
    const rawCandles = candleBundle.symbol === symbol ? candleBundle.items : []
    const isIdx = isIndexSymbol(symbol)
    const scale = resolveSeriesPriceScale(rawCandles, isIdx)
    const valid = rawCandles
      .map((item) => {
        const close = scaleCandlePrice(item.close, 0, scale, isIdx)
        const open = scaleCandlePrice(item.open, close, scale, isIdx)
        const high = Math.max(scaleCandlePrice(item.high, close, scale, isIdx), open, close)
        const low = Math.min(scaleCandlePrice(item.low, close, scale, isIdx), open, close)
        const volume = Number(item.volume ?? 0)
        const rawDate = String(item.date ?? item.time ?? item.timestamp ?? "")
        const d = new Date(rawDate)
        const label = Number.isNaN(d.getTime())
          ? rawDate.slice(0, 10)
          : d.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" })
        return { date: rawDate, label, open, high, low, close, volume }
      })
      .filter((c) => c.close > 0)

    if (isLive && stock.symbol === symbol && stock.price > 0 && valid.length > 0) {
      const todayKey = toVnDateKey(new Date())
      const lastIdx = valid.length - 1
      const last = valid[lastIdx]
      const lastKey = toVnDateKey(last.date)
      const isCoherentBand = Math.abs(stock.price - last.open) / Math.max(1, last.open) <= 0.2
      if (isCoherentBand && (!lastKey || lastKey === todayKey)) {
        valid[lastIdx] = {
          ...last,
          close: stock.price,
          high: Math.max(last.high, stock.price),
          low: Math.min(last.low, stock.price),
        }
      }
    }

    return valid.map((c, idx) => {
      if (idx < 19) return { ...c, sma20: null }
      const windowSlice = valid.slice(idx - 19, idx + 1)
      const avg = windowSlice.reduce((s, item) => s + item.close, 0) / 20
      return { ...c, sma20: avg }
    })
  }, [candleBundle, symbol, isLive, stock.symbol, stock.price])

  const latestCandle = candles.length > 0 ? candles[candles.length - 1] : null

  const resolvedOrderbook = useMemo<OrderbookState>(() => {
    const cleanSym = symbol.trim().toUpperCase()
    const matchedApi =
      apiOrderbook.symbol === cleanSym
        ? apiOrderbook
        : {
            symbol: cleanSym,
            bids: [],
            asks: [],
            receivedAt: null,
            lastUpdate: null,
            stale: true,
          }

    if (wsOrderbook && wsOrderbook.symbol === cleanSym) {
      const wsBids = normalizeBookLevels(wsOrderbook.bids, "BID")
      const wsAsks = normalizeBookLevels(wsOrderbook.asks, "ASK")
      const wsTs = wsOrderbook.receivedAt || 0
      const apiTs = matchedApi.receivedAt || 0
      if (wsBids.length > 0 || wsAsks.length > 0 || wsTs >= apiTs) {
        return {
          symbol: cleanSym,
          bids: wsBids,
          asks: wsAsks,
          receivedAt: wsOrderbook.receivedAt || matchedApi.receivedAt,
          lastUpdate: matchedApi.lastUpdate,
          stale: wsOrderbook.stale,
        }
      }
    }
    return matchedApi
  }, [wsOrderbook, apiOrderbook, symbol])

  const activeBids = resolvedOrderbook.bids
  const activeAsks = resolvedOrderbook.asks
  const bestBidPrice = activeBids[0]?.price ?? 0
  const bestAskPrice = activeAsks[0]?.price ?? 0

  const fillPriceInput = useCallback((newPrice: number) => {
    if (!Number.isFinite(newPrice) || newPrice <= 0) return
    setOrderType("LO")
    setPriceInput(String(Math.round(newPrice)))
    setShowDraftOrderOnChart(true)
    setPriceInputFlash(true)
    window.setTimeout(() => setPriceInputFlash(false), 360)
  }, [])

  const positions: PortfolioPosition[] = useMemo(
    () => portfolioData?.positions ?? [],
    [portfolioData?.positions]
  )

  const orders: TradeOrderRecord[] = useMemo(() => {
    const raw = portfolioData?.orders ?? []
    return raw.map((o) => {
      const qty = Number(o.quantity ?? 0)
      const status = String(o.status ?? "FILLED").toUpperCase()
      const filledQty =
        o.filledQuantity != null
          ? Number(o.filledQuantity)
          : status === "FILLED" || status === "EXECUTED" || status === "FILLED_REPLAY"
            ? qty
            : 0
      const remQty =
        o.remainingQuantity != null
          ? Number(o.remainingQuantity)
          : status === "PENDING" || status === "PARTIALLY_FILLED"
            ? Math.max(0, qty - filledQty)
            : 0
      const resolvedPrice = toVndPrice(o.price)
      const limitPrice = o.limitPrice != null ? toVndPrice(o.limitPrice, resolvedPrice) : resolvedPrice
      const avgFillPrice =
        o.avgFillPrice != null && Number(o.avgFillPrice) > 0
          ? toVndPrice(o.avgFillPrice)
          : filledQty > 0
            ? resolvedPrice
            : null
      return {
        id: String(o.id ?? ""),
        symbol: String(o.symbol ?? "").toUpperCase(),
        stockName: o.stockName ? String(o.stockName) : undefined,
        sector: o.sector ? String(o.sector) : null,
        exchange: o.exchange ? String(o.exchange) : "HOSE",
        side: String(o.side ?? "BUY").toUpperCase() === "SELL" ? "SELL" : "BUY",
        orderType: String(o.orderType ?? "LO").toUpperCase(),
        price: resolvedPrice,
        limitPrice,
        avgFillPrice,
        quantity: qty,
        filledQuantity: filledQty,
        remainingQuantity: remQty,
        lockedCash: Number(o.lockedCash ?? 0),
        lockedShares: Number(o.lockedShares ?? 0),
        status,
        createdAt: o.createdAt ? String(o.createdAt) : undefined,
      }
    })
  }, [portfolioData?.orders])

  const buyingPower = Number(
    portfolioData?.summary?.buyingPower ?? portfolioData?.summary?.cash ?? 0
  )
  const lockedCashTotal = Number(portfolioData?.summary?.lockedCash ?? 0)

  const currentPosition = useMemo(
    () => positions.find((p) => p.symbol.toUpperCase() === symbol.toUpperCase()) ?? null,
    [positions, symbol]
  )

  const searchableUniverse = useMemo(() => {
    const q = symQuery.trim().toUpperCase()
    const qLow = symQuery.trim().toLowerCase()
    const bySym = new Map<
      string,
      { symbol: string; name: string; price: number; changePct: number | null; held: boolean }
    >()
    for (const pos of positions) {
      const s = pos.symbol.toUpperCase()
      const posRawName =
        (pos as { stockName?: string; name?: string }).stockName ??
        (pos as { name?: string }).name
      bySym.set(s, {
        symbol: s,
        name: resolveStockDisplayName(s, posRawName),
        price: toVndPrice(pos.currentPrice ?? pos.avgPrice),
        changePct: null,
        held: true,
      })
    }
    for (const item of marketUniverse) {
      const s = String(item.symbol ?? "").trim().toUpperCase()
      if (!s) continue
      const existing = bySym.get(s)
      bySym.set(s, {
        symbol: s,
        name: resolveStockDisplayName(s, item.name) || existing?.name || "",
        price: toVndPrice(item.price, existing?.price ?? 0),
        changePct:
          item.change_pct != null && Number.isFinite(Number(item.change_pct))
            ? Number(item.change_pct)
            : existing?.changePct ?? null,
        held: Boolean(existing?.held),
      })
    }
    for (const defSym of DEFAULT_SYMBOLS) {
      if (!bySym.has(defSym)) {
        bySym.set(defSym, {
          symbol: defSym,
          name: resolveStockDisplayName(defSym),
          price: 0,
          changePct: null,
          held: false,
        })
      }
    }
    const list = Array.from(bySym.values())
    if (!q) return list.slice(0, 45)
    const starts: typeof list = []
    const contains: typeof list = []
    for (const row of list) {
      if (row.symbol.startsWith(q)) starts.push(row)
      else if (row.symbol.includes(q) || row.name.toLowerCase().includes(qLow)) contains.push(row)
    }
    return [...starts, ...contains].slice(0, 45)
  }, [symQuery, positions, marketUniverse])

  // Lot & Order Math (Preserves preview math even when odd-lot validation triggers)
  const lotEval = useMemo(() => evaluateLotInput(qtyInput), [qtyInput])
  const { rawQuantity: quantity, previewQuantity, validLotQty, lotLabel } = lotEval
  const parsedLimitPrice = Number(priceInput || 0)
  const mpCounterPrice =
    side === "BUY"
      ? bestAskPrice > 0
        ? bestAskPrice
        : stock.price
      : bestBidPrice > 0
        ? bestBidPrice
        : stock.price
  const auctionReferencePrice =
    side === "BUY"
      ? stock.ceiling > 0
        ? stock.ceiling
        : stock.price
      : stock.floor > 0
        ? stock.floor
        : stock.price
  const effectivePrice =
    orderType === "MP"
      ? mpCounterPrice
      : orderType === "ATO" || orderType === "ATC"
        ? auctionReferencePrice
        : parsedLimitPrice > 0
          ? parsedLimitPrice
          : stock.price
  const priceStep = getHoseTickStepVnd(effectivePrice || stock.price || 20_000)

  const financials = useMemo(
    () => computeOrderFinancials(side, effectivePrice, previewQuantity),
    [side, effectivePrice, previewQuantity]
  )

  const maxBuyableShares = useMemo(() => {
    const unitPrice = effectivePrice || stock.price
    if (unitPrice <= 0 || buyingPower <= 10_000) return 0
    const rawShares = Math.floor((buyingPower - 10_000) / (unitPrice * 1.001))
    return Math.max(0, Math.floor(rawShares / 100) * 100)
  }, [effectivePrice, stock.price, buyingPower])

  const heldShares = currentPosition?.quantity ?? 0
  const sellableShares = currentPosition?.sellableQuantity ?? heldShares
  const lockedSellShares = currentPosition?.lockedQuantity ?? 0
  const pendingT2Shares = currentPosition?.pendingT2Quantity ?? 0
  const maxQuickBase = side === "BUY" ? maxBuyableShares : sellableShares

  const priceBandWarning = useMemo(() => {
    if (orderType !== "LO" || effectivePrice <= 0) return null
    if (stock.ceiling > 0 && effectivePrice > stock.ceiling) {
      return `Giá đặt vượt trần phiên (${fmtPrice(stock.ceiling)} ₫)`
    }
    if (stock.floor > 0 && effectivePrice < stock.floor) {
      return `Giá đặt thấp hơn sàn phiên (${fmtPrice(stock.floor)} ₫)`
    }
    const reqStep = getHoseTickStepVnd(effectivePrice)
    if (effectivePrice % reqStep !== 0) {
      return `Giá đặt phải tuân theo bước giá HOSE (${fmtPrice(reqStep)} ₫)`
    }
    return null
  }, [orderType, effectivePrice, stock.ceiling, stock.floor])

  const validationError = useMemo(() => {
    if (priceBandWarning) return priceBandWarning
    if (!validLotQty) return "Khối lượng đặt phải là bội số lô 100 cổ phiếu"
    if (side === "BUY" && financials.totalCostOrProceeds > buyingPower) {
      return "Vượt quá sức mua khả dụng (đã trừ tiền phong tỏa chờ khớp)"
    }
    if (side === "SELL" && quantity > sellableShares) {
      return heldShares === 0
        ? `Tài khoản hiện không nắm giữ ${symbol} để bán`
        : pendingT2Shares > 0
          ? `Chưa đủ CP khả dụng (${fmtNumber(sellableShares)} CP khả dụng · ${fmtNumber(pendingT2Shares)} CP chờ về T+2${lockedSellShares > 0 ? ` · ${fmtNumber(lockedSellShares)} CP chờ bán` : ""})`
          : lockedSellShares > 0
            ? `Vượt số dư khả dụng (${fmtNumber(sellableShares)} CP khả dụng · ${fmtNumber(lockedSellShares)} CP đang chờ bán)`
            : `Số lượng bán vượt số dư khả dụng (${fmtNumber(sellableShares)} CP)`
    }
    return null
  }, [
    priceBandWarning,
    validLotQty,
    side,
    financials.totalCostOrProceeds,
    buyingPower,
    quantity,
    sellableShares,
    heldShares,
    lockedSellShares,
    pendingT2Shares,
    symbol,
  ])

  const canSubmit = !submitting && !validationError && effectivePrice > 0

  async function handleSubmitOrder() {
    if (!canSubmit) return
    setSubmitting(true)
    setOrderNotice(null)
    try {
      const created = (await portfolioApi.order({
        symbol,
        side,
        orderType,
        quantity,
        price: orderType === "LO" ? effectivePrice : undefined,
      })) as Record<string, unknown>
      syncOrderbookSnapshot(symbol)
      await reloadPortfolio()
      setShowDraftOrderOnChart(false)

      const createdStatus = String(created?.status ?? "FILLED").toUpperCase()
      const filledQty = Number(created?.filledQuantity ?? (createdStatus === "FILLED" ? quantity : 0))
      const remQty = Number(created?.remainingQuantity ?? Math.max(0, quantity - filledQty))
      const avgPx = toVndPrice(created?.avgFillPrice ?? created?.price, effectivePrice)
      const limPx = toVndPrice(created?.limitPrice ?? created?.price, effectivePrice)
      const sideLabel = side === "BUY" ? "MUA" : "BÁN"

      const noticeText =
        createdStatus === "FILLED"
          ? `Đã khớp 100% lệnh ${orderType} ${sideLabel} ${fmtNumber(quantity)} ${symbol} tại giá bình quân ${fmtPrice(avgPx)} ₫.`
          : createdStatus === "PARTIALLY_FILLED"
            ? `Khớp 1 phần (${fmtNumber(filledQty)}/${fmtNumber(quantity)} CP) tại ${fmtPrice(avgPx)} ₫ · Còn ${fmtNumber(remQty)} CP đang chờ khớp tại ${fmtPrice(limPx)} ₫.`
            : `Lệnh ${orderType} ${sideLabel} ${fmtNumber(quantity)} ${symbol} (${orderType === "ATO" || orderType === "ATC" ? orderType : `${fmtPrice(limPx)} ₫`}) đã vào Sổ lệnh chờ đối ứng.`

      setOrderNotice({
        tone: "gain",
        text: noticeText,
        orderId: created?.id ? String(created.id) : undefined,
      })
    } catch (e: unknown) {
      const rawMsg =
        (e as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        (e instanceof Error ? e.message : "Không thể đặt lệnh.")
      const viMsg =
        rawMsg.includes("continuous trading session") || rawMsg.includes("Circuit breaker")
          ? "Ngoài giờ khớp lệnh liên tục HOSE (09:15–11:30 & 13:00–14:30)."
          : rawMsg.includes("stale") || rawMsg.includes("unavailable")
            ? "Sổ lệnh trực tiếp đang tạm nghỉ hoặc chưa có dữ liệu mới."
            : rawMsg
      setOrderNotice({
        tone: "loss",
        text: viMsg,
      })
    } finally {
      setSubmitting(false)
    }
  }

  async function handleCancelOrder(ord: TradeOrderRecord) {
    if (!ord.id || actionOrderId) return
    setActionOrderId(ord.id)
    setConfirmCancelId(null)
    try {
      await portfolioApi.cancelOrder(ord.id)
      syncOrderbookSnapshot(ord.symbol)
      await reloadPortfolio()
      if (selectedOrderReceipt?.id === ord.id) {
        setSelectedOrderReceipt(null)
      }
      setOrderNotice({
        tone: "gain",
        text: `Đã hủy phần chờ khớp (${fmtNumber(ord.remainingQuantity ?? ord.quantity)} CP) của lệnh ${ord.side === "BUY" ? "MUA" : "BÁN"} ${ord.symbol}.`,
      })
    } catch (e: unknown) {
      const rawMsg =
        (e as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        (e instanceof Error ? e.message : "Không thể hủy lệnh.")
      setOrderNotice({ tone: "loss", text: rawMsg })
    } finally {
      setActionOrderId(null)
    }
  }

  function openAmendDialog(ord: TradeOrderRecord) {
    setAmendingOrder(ord)
    setAmendPriceInput(String(Math.round(ord.limitPrice || ord.price || stock.price)))
    setAmendQtyInput(String(ord.quantity))
  }

  async function handleConfirmAmend() {
    if (!amendingOrder || actionOrderId) return
    const nextPrice = Number(amendPriceInput || 0)
    const nextQty = Number(amendQtyInput || 0)
    if (!Number.isInteger(nextQty) || nextQty < 100 || nextQty % 100 !== 0) {
      setOrderNotice({ tone: "loss", text: "Khối lượng sửa lệnh phải là bội số lô 100 CP." })
      return
    }
    setActionOrderId(amendingOrder.id)
    try {
      await portfolioApi.amendOrder(amendingOrder.id, {
        price: amendingOrder.orderType === "LO" && nextPrice > 0 ? nextPrice : undefined,
        quantity: nextQty,
      })
      syncOrderbookSnapshot(amendingOrder.symbol)
      await reloadPortfolio()
      setOrderNotice({
        tone: "gain",
        text: `Đã cập nhật lệnh ${amendingOrder.symbol}: ${fmtNumber(nextQty)} CP${amendingOrder.orderType === "LO" ? ` · giá ${fmtPrice(nextPrice)} ₫` : ""}.`,
      })
      setAmendingOrder(null)
    } catch (e: unknown) {
      const rawMsg =
        (e as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        (e instanceof Error ? e.message : "Không thể sửa lệnh.")
      setOrderNotice({ tone: "loss", text: rawMsg })
    } finally {
      setActionOrderId(null)
    }
  }

  const openOrdersList = useMemo(
    () => orders.filter((o) => resolveTradeOrderStatusMeta(o.status, o.filledQuantity).isOpen),
    [orders]
  )
  const openOrdersTotalCount = openOrdersList.length

  const symbolOrdersCount = useMemo(
    () => orders.filter((o) => o.symbol.toUpperCase() === symbol.toUpperCase()).length,
    [orders, symbol]
  )

  const filteredOrders = useMemo(() => {
    return orders.filter((ord) => {
      const meta = resolveTradeOrderStatusMeta(ord.status, ord.filledQuantity)
      if (ledgerFilter === "OPEN" && !meta.isOpen) return false
      if (ledgerFilter === "SYMBOL" && ord.symbol.toUpperCase() !== symbol.toUpperCase()) return false
      if (ledgerFilter === "BUY" && ord.side !== "BUY") return false
      if (ledgerFilter === "SELL" && ord.side !== "SELL") return false
      if (ledgerSearch.trim()) {
        const q = ledgerSearch.trim().toLowerCase()
        const matchSym = ord.symbol.toLowerCase().includes(q)
        const secVi = formatShortSectorName(classifyVnTheme(ord.symbol, ord.sector)).toLowerCase()
        if (!matchSym && !secVi.includes(q)) return false
      }
      return true
    })
  }, [orders, ledgerFilter, symbol, ledgerSearch])

  const displayedOrders = useMemo(
    () => filteredOrders.slice(0, visibleOrderLimit),
    [filteredOrders, visibleOrderLimit]
  )

  const lastTickTime = formatTimeVi(lastTickAt)
  const isRealtimeActive = sessionState.isTradingSession && isLive
  const mainPriceTone = hosePriceTone(stock.price, stock.ref, stock.ceiling, stock.floor)

  return (
    <div className="relative w-full lg:h-[calc(100dvh-48px)] min-h-[calc(100dvh-48px)] bg-[var(--color-surface)] flex flex-col lg:overflow-hidden">
      {/* ====================================================================
       * 1. ZERO-CHROME 48PX PRECISION WORKSPACE BAR
       *    Left: Borderless Symbol Trigger · Live Quote · HOSE Reference Bands
       *    Right: Clean View Switcher (Biểu đồ | Sổ lệnh) + Live Session Dot
       * ==================================================================== */}
      <header className="h-12 shrink-0 border-b border-[var(--color-line)] bg-[var(--color-surface)] px-4 lg:px-5 flex items-center justify-between gap-4">
        {/* Left Cluster */}
        <div className="flex items-center gap-3 min-w-0">
          {/* Borderless Searchable Symbol Trigger */}
          <div ref={symDropdownRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => setSymDropdownOpen((v) => !v)}
              aria-expanded={symDropdownOpen}
              title="Đổi mã cổ phiếu"
              className="inline-flex h-8 items-center gap-1.5 rounded-[6px] px-1.5 -ml-1.5 hover:bg-[var(--color-soft)] transition-colors"
            >
              <span className="font-mono text-[17px] font-bold tracking-tight text-[var(--color-ink)]">
                {symbol}
              </span>
              <ChevronDown className="h-3.5 w-3.5 text-[var(--color-muted)]" />
            </button>

            {symDropdownOpen && (
              <div className="absolute left-0 top-full z-50 mt-1.5 w-[320px] rounded-[8px] border border-[var(--color-line-strong)] bg-[var(--color-surface)] p-2 shadow-xl">
                <div className="relative mb-1.5">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--color-muted)]" />
                  <input
                    type="text"
                    value={symQuery}
                    onChange={(e) => setSymQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && symQuery.trim()) {
                        e.preventDefault()
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return
                        const first = searchableUniverse[0]?.symbol ?? symQuery.trim().toUpperCase()
                        selectSymbol(first)
                      }
                    }}
                    placeholder="Tìm mã hoặc tên công ty HOSE…"
                    className="h-8 w-full rounded-[6px] border border-[var(--color-line-strong)] bg-[var(--color-surface)] pl-8 pr-2.5 text-[12px] text-[var(--color-ink)] placeholder:text-[var(--color-muted)] focus:border-[var(--color-ink)] focus:outline-none"
                    autoFocus
                  />
                </div>
                <div className="max-h-[270px] overflow-y-auto divide-y divide-[var(--color-line)]/45">
                  {searchableUniverse.map((row) => (
                    <button
                      key={row.symbol}
                      type="button"
                      onClick={() => selectSymbol(row.symbol)}
                      className={`flex w-full items-center justify-between gap-2 rounded-[5px] px-2 py-1.5 text-left transition-colors ${
                        row.symbol === symbol
                          ? "bg-[var(--color-soft)] font-semibold"
                          : "hover:bg-[var(--color-soft)]/65"
                      }`}
                    >
                      <div className="min-w-0 flex items-center gap-2">
                        {row.held && (
                          <span
                            className="h-1.5 w-1.5 rounded-full bg-[var(--color-gain)] shrink-0"
                            title="Đang nắm giữ trong danh mục"
                          />
                        )}
                        <span className="font-mono text-[12.5px] font-bold text-[var(--color-ink)] shrink-0">
                          {row.symbol}
                        </span>
                        <span className="truncate text-[11px] text-[var(--color-muted)]">
                          {row.name}
                        </span>
                      </div>
                      {row.price > 0 && (
                        <span
                          className={`font-mono text-[11.5px] tabular-nums shrink-0 ${
                            row.changePct != null ? toneText(row.changePct) : "text-[var(--color-ink-2)]"
                          }`}
                        >
                          {fmtPrice(row.price)}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Company & Sector Identity */}
          <div className="hidden xl:flex flex-col min-w-0 max-w-[190px]">
            <span className="truncate text-[12px] font-medium text-[var(--color-ink)] leading-tight">
              {stock.name || stock.sectorShort}
            </span>
            <span className="inline-flex items-center gap-1.5 text-[10.5px] text-[var(--color-muted)] leading-tight">
              <span
                className="h-1.5 w-1.5 rounded-full shrink-0"
                style={{ backgroundColor: stock.sectorColor }}
              />
              <span className="truncate">{stock.sectorShort}</span>
              {currentPosition && (
                <span className="font-mono font-semibold text-[var(--color-gain)] shrink-0">
                  · Giữ {fmtNumber(currentPosition.quantity)}
                </span>
              )}
            </span>
          </div>

          <span className="h-4 w-px bg-[var(--color-line)] shrink-0" />

          {/* Live Matched Price & Delta */}
          <div
            key={tickSeq}
            className={`flex items-baseline gap-2 rounded-[5px] px-1 py-0.5 font-mono tabular-nums whitespace-nowrap shrink-0 ${
              flash === "gain" ? "tick-up" : flash === "loss" ? "tick-down" : ""
            }`}
          >
            <span className={`text-[16px] font-bold leading-none ${mainPriceTone}`}>
              {fmtPrice(stock.price)} <span className="text-[11px] font-normal">₫</span>
            </span>
            <span className={`text-[11.5px] font-medium ${mainPriceTone}`}>
              {stock.priceDiff > 0 ? "+" : stock.priceDiff < 0 ? "−" : ""}
              {fmtVND(Math.abs(stock.priceDiff))} ({fmtPercent(stock.changePct)})
            </span>
          </div>

          <span className="hidden md:block h-4 w-px bg-[var(--color-line)] shrink-0" />

          {/* Ascending HOSE Reference Bands (Clickable to prefill Limit Price) */}
          <div className="hidden md:flex items-center gap-1 font-mono text-[11.5px] tabular-nums shrink-0">
            <button
              type="button"
              onClick={() => fillPriceInput(stock.floor)}
              title="Chạm để điền giá Sàn (−7%)"
              className="inline-flex h-7 items-center gap-1 rounded-[5px] px-2 hover:bg-[var(--color-soft)] transition-colors whitespace-nowrap"
            >
              <span className="font-sans text-[10.5px] text-[var(--color-muted)]">Sàn</span>
              <span className="font-semibold text-[var(--color-floor)]">{fmtPrice(stock.floor)}</span>
            </button>
            <button
              type="button"
              onClick={() => fillPriceInput(stock.ref ?? stock.price)}
              title="Chạm để điền giá Tham chiếu"
              className="inline-flex h-7 items-center gap-1 rounded-[5px] px-2 hover:bg-[var(--color-soft)] transition-colors whitespace-nowrap"
            >
              <span className="font-sans text-[10.5px] text-[var(--color-muted)]">TC</span>
              <span className="font-semibold text-[var(--color-ref)]">
                {fmtPrice(stock.ref ?? stock.price)}
              </span>
            </button>
            <button
              type="button"
              onClick={() => fillPriceInput(stock.ceiling)}
              title="Chạm để điền giá Trần (+7%)"
              className="inline-flex h-7 items-center gap-1 rounded-[5px] px-2 hover:bg-[var(--color-soft)] transition-colors whitespace-nowrap"
            >
              <span className="font-sans text-[10.5px] text-[var(--color-muted)]">Trần</span>
              <span className="font-semibold text-[var(--color-ceiling)]">{fmtPrice(stock.ceiling)}</span>
            </button>
          </div>
        </div>

        {/* Right Cluster: Optional Ultrawide Stats + Primary Workspace View Switcher */}
        <div className="flex items-center gap-4 h-full shrink-0">
          <div className="hidden 2xl:flex items-center gap-3 font-mono text-[11px] tabular-nums text-[var(--color-muted)] whitespace-nowrap">
            <span>
              <span className="font-sans mr-1">KL</span>
              <strong className="font-semibold text-[var(--color-ink-2)]">{stock.volume}</strong>
            </span>
            <span className="text-[var(--color-line)]">·</span>
            <span>
              <span className="font-sans mr-1">Biên</span>
              <span className="text-[var(--color-ink-2)]">
                {latestCandle ? `${fmtPrice(latestCandle.low)}–${fmtPrice(latestCandle.high)}` : "—"}
              </span>
            </span>
            {stock.foreignFlow != null && (
              <>
                <span className="text-[var(--color-line)]">·</span>
                <span>
                  <span className="font-sans mr-1">NN</span>
                  <strong className={`font-semibold ${toneText(stock.foreignFlow)}`}>
                    {`${stock.foreignFlow >= 0 ? "+" : ""}${stock.foreignFlow.toFixed(1).replace(".", ",")} tỷ`}
                  </strong>
                </span>
              </>
            )}
          </div>

          {(isRealtimeActive || sessionState.isTradingSession) && (
            <div className="hidden sm:inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums text-[var(--color-muted)] whitespace-nowrap">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  isRealtimeActive
                    ? "bg-[var(--color-gain)] pulse-subtle"
                    : "bg-[var(--color-mineral)]"
                }`}
              />
              <span>
                {isRealtimeActive
                  ? `Trực tiếp${lastTickTime ? ` · ${lastTickTime}` : ""}`
                  : "Phiên HOSE"}
              </span>
            </div>
          )}

          {/* Clean Editorial Underline View Switcher (Biểu đồ | Sổ lệnh) */}
          <nav aria-label="Chế độ không gian giao dịch" className="flex items-center gap-5 h-full">
            <button
              type="button"
              onClick={() => setWorkspaceView("chart")}
              className={`relative h-full inline-flex items-center text-[12.5px] whitespace-nowrap transition-colors ${
                workspaceView === "chart"
                  ? "font-semibold text-[var(--color-ink)] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[var(--color-ink)]"
                  : "font-medium text-[var(--color-muted)] hover:text-[var(--color-ink)]"
              }`}
            >
              Biểu đồ
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceView("orders")}
              className={`relative h-full inline-flex items-center gap-1.5 text-[12.5px] whitespace-nowrap transition-colors ${
                workspaceView === "orders"
                  ? "font-semibold text-[var(--color-ink)] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[var(--color-ink)]"
                  : "font-medium text-[var(--color-muted)] hover:text-[var(--color-ink)]"
              }`}
            >
              <span>Sổ lệnh</span>
              {openOrdersTotalCount > 0 ? (
                <span className="inline-flex items-center gap-1 font-mono text-[10.5px] font-semibold text-[var(--color-gain)]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--color-gain)]" />
                  {openOrdersTotalCount}
                </span>
              ) : (
                <span className="font-mono text-[11px] text-[var(--color-muted)]">
                  {orders.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceView("watchlist")}
              className={`relative h-full inline-flex items-center text-[12.5px] whitespace-nowrap transition-colors ${
                workspaceView === "watchlist"
                  ? "font-semibold text-[var(--color-ink)] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[var(--color-ink)]"
                  : "font-medium text-[var(--color-muted)] hover:text-[var(--color-ink)]"
              }`}
            >
              Theo dõi
            </button>
          </nav>
        </div>
      </header>

      {stockLoadError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 border-b border-[var(--color-loss)]/30 bg-[var(--color-loss-soft)] px-5 py-1.5 text-[12px] text-[var(--color-loss)] shrink-0"
        >
          <span>{stockLoadError}</span>
          <button
            type="button"
            onClick={() => setSeedRetry((c) => c + 1)}
            className="font-semibold underline"
          >
            Thử lại
          </button>
        </div>
      )}

      {/* ====================================================================
       * 2. ZERO-CHROME EDGE-TO-EDGE SPLIT TERMINAL BODY
       *    Left: 100% Full-Height Chart OR Full-Height Editorial Sổ lệnh
       *    Right (336px–356px): Calm 3-Level Book + Single-CTA Order Ticket
       * ==================================================================== */}
      <div className="flex-1 min-h-0 overflow-hidden grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_336px] 2xl:grid-cols-[minmax(0,1fr)_356px] lg:grid-rows-[minmax(0,1fr)] divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)]">
        {/* LEFT PANE: FULL-HEIGHT CHART OR FULL-HEIGHT EDITORIAL ORDER BLOTTER */}
        <div className="flex flex-col min-h-0 min-w-0 overflow-hidden bg-[var(--color-surface)]">
          {workspaceView === "chart" ? (
            <>
              <div className="flex-1 min-h-[380px] lg:min-h-0 flex flex-col min-w-0">
                <TradingViewChart
                  symbol={symbol}
                  seedCandles={candles}
                  frameless
                  fillHeight
                  hideSymbolSearch
                  hideLegendSymbol
                  hideQuickTrade
                  defaultCollapseStudies
                  minimalChrome
                  trading={{
                    symbol,
                    stockName: stock.name,
                    exchange: "HOSE",
                    currentPrice: stock.price,
                    refPrice: stock.ref ?? stock.price,
                    ceilingPrice: stock.ceiling,
                    floorPrice: stock.floor,
                    isLive: isRealtimeActive,
                    orderSide: side,
                    orderType,
                    orderPrice: effectivePrice,
                    orderQuantity: validLotQty ? quantity : previewQuantity || 100,
                    hasDraftOrder: showDraftOrderOnChart && orderType === "LO" && parsedLimitPrice > 0,
                    bestBidPrice,
                    bestAskPrice,
                    positionAvgPrice: currentPosition ? toVndPrice(currentPosition.avgPrice) : null,
                    positionQuantity: currentPosition?.quantity ?? null,
                    openOrders: orders
                      .filter(
                        (o) =>
                          o.symbol.toUpperCase() === symbol.toUpperCase() &&
                          resolveTradeOrderStatusMeta(o.status, o.filledQuantity).isOpen
                      )
                      .map((o) => ({
                        id: o.id,
                        side: o.side,
                        orderType: o.orderType,
                        price: o.limitPrice && o.limitPrice > 0 ? o.limitPrice : o.price,
                        quantity:
                          o.remainingQuantity && o.remainingQuantity > 0
                            ? o.remainingQuantity
                            : o.quantity,
                        status: o.status,
                      })),
                    onPickPriceFromChart: (picked) => fillPriceInput(picked),
                    onClearOrderPrice: () => setShowDraftOrderOnChart(false),
                    onChangeOrderSide: (newSide) => setSide(newSide),
                    onSymbolChange: (newSym) => selectSymbol(newSym),
                  }}
                />
              </div>

              {/* Quiet Live Open-Orders Strip (Only renders when user actually has pending orders) */}
              {openOrdersTotalCount > 0 && (
                <div className="h-8.5 px-4 border-t border-[var(--color-line)] bg-[var(--color-paper)]/65 flex items-center justify-between gap-3 text-[11.5px] shrink-0">
                  <div className="flex items-center gap-2 min-w-0 truncate">
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--color-gain)] shrink-0" />
                    <span className="font-medium text-[var(--color-ink)] shrink-0">
                      {openOrdersTotalCount} lệnh đang chờ khớp
                    </span>
                    {openOrdersList[0] && (
                      <span className="font-mono text-[11px] text-[var(--color-muted)] truncate">
                        · {openOrdersList[0].symbol}{" "}
                        {openOrdersList[0].side === "BUY" ? "Mua" : "Bán"}{" "}
                        {formatCompactOrderTypeCode(openOrdersList[0].orderType)}{" "}
                        {fmtNumber(openOrdersList[0].remainingQuantity ?? openOrdersList[0].quantity)} @{" "}
                        {fmtPrice(openOrdersList[0].limitPrice || openOrdersList[0].price)} ₫
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setLedgerFilter("OPEN")
                      setWorkspaceView("orders")
                    }}
                    className="font-medium text-[var(--color-ink)] hover:text-[var(--color-mineral)] whitespace-nowrap shrink-0 transition-colors"
                  >
                    Quản lý →
                  </button>
                </div>
              )}
            </>
          ) : workspaceView === "watchlist" ? (
            <WatchlistPanel
              activeSymbol={symbol}
              compact
              onSelectSymbol={(nextSym) => {
                selectSymbol(nextSym)
                setWorkspaceView("chart")
              }}
            />
          ) : (
            /* FULL-HEIGHT EDITORIAL SỔ LỆNH VIEW */
            <section
              aria-label="Sổ lệnh và lịch sử giao dịch"
              className="flex-1 min-h-0 flex flex-col bg-[var(--color-surface)]"
            >
              {/* 44px Filter Bar */}
              <div className="h-11 px-5 border-b border-[var(--color-line)] flex items-center justify-between gap-4 shrink-0">
                <nav aria-label="Bộ lọc sổ lệnh" className="flex items-center gap-5 h-full overflow-x-auto no-scrollbar">
                  {(
                    [
                      { id: "ALL", label: `Tất cả (${orders.length})` },
                      { id: "OPEN", label: `Chờ khớp (${openOrdersTotalCount})` },
                      { id: "SYMBOL", label: `${symbol} (${symbolOrdersCount})` },
                      { id: "BUY", label: "Mua" },
                      { id: "SELL", label: "Bán" },
                    ] as const
                  ).map((tab) => {
                    const active = ledgerFilter === tab.id
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => {
                          setLedgerFilter(tab.id)
                          setVisibleOrderLimit(LEDGER_PAGE_STEP)
                        }}
                        className={`relative h-full inline-flex items-center text-[12px] whitespace-nowrap transition-colors ${
                          active
                            ? "font-semibold text-[var(--color-ink)] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[var(--color-ink)]"
                            : "font-medium text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                        }`}
                      >
                        {tab.label}
                      </button>
                    )
                  })}
                </nav>

                <div className="relative hidden sm:block shrink-0">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--color-muted)]" />
                  <input
                    type="text"
                    value={ledgerSearch}
                    onChange={(e) => {
                      setLedgerSearch(e.target.value)
                      setVisibleOrderLimit(LEDGER_PAGE_STEP)
                    }}
                    placeholder="Lọc mã, ngành…"
                    className="h-7 w-[176px] rounded-[6px] border border-[var(--color-line)] bg-[var(--color-paper)]/55 pl-8 pr-6 text-[11.5px] text-[var(--color-ink)] placeholder:text-[var(--color-muted)] focus:border-[var(--color-ink)] focus:bg-[var(--color-surface)] focus:outline-none transition-colors"
                  />
                  {ledgerSearch && (
                    <button
                      type="button"
                      onClick={() => setLedgerSearch("")}
                      aria-label="Xóa từ khóa lọc"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>

              {/* Full-Height Spacious Editorial Order Table */}
              <div className="flex-1 min-h-0 overflow-auto overscroll-contain bg-[var(--color-surface)]">
                <table className="w-full text-left text-[12px]">
                  <thead className="sticky top-0 z-10 bg-[var(--color-surface)] shadow-[inset_0_-1px_0_var(--color-line)]">
                    <tr className="text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--color-muted)] whitespace-nowrap">
                      <th className="py-2.5 pl-5 pr-3 font-medium">Thời gian</th>
                      <th className="py-2.5 px-3 font-medium">Mã</th>
                      <th className="py-2.5 px-3 font-medium">Lệnh</th>
                      <th className="py-2.5 px-3 text-right font-medium">Khớp / Đặt</th>
                      <th className="py-2.5 px-3 text-right font-medium">Giá</th>
                      <th className="py-2.5 px-3 text-right font-medium">Giá trị</th>
                      <th className="py-2.5 pl-3 pr-5 text-right font-medium">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-line)]/55 font-mono tabular-nums">
                    {displayedOrders.length === 0 ? (
                      <tr>
                        <td
                          colSpan={7}
                          className="py-16 text-center font-sans text-[13px] text-[var(--color-muted)]"
                        >
                          Chưa có lệnh giao dịch nào khớp với bộ lọc hiện tại.
                        </td>
                      </tr>
                    ) : (
                      <>
                        {displayedOrders.map((ord) => {
                          const dt = formatShortDateTimeVi(ord.createdAt)
                          const filledQty =
                            ord.filledQuantity ??
                            (ord.status === "FILLED" ||
                            ord.status === "EXECUTED" ||
                            ord.status === "FILLED_REPLAY"
                              ? ord.quantity
                              : 0)
                          const statusMeta = resolveTradeOrderStatusMeta(ord.status, filledQty)
                          const basisQty = filledQty > 0 ? filledQty : ord.quantity
                          const basisPrice =
                            filledQty > 0 && ord.avgFillPrice
                              ? ord.avgFillPrice
                              : ord.limitPrice || ord.price
                          const fin = computeOrderFinancials(
                            ord.side,
                            Number(basisPrice),
                            Number(basisQty)
                          )
                          const isBuy = ord.side === "BUY"
                          const busy = actionOrderId === ord.id
                          const themeCode = classifyVnTheme(ord.symbol, ord.sector)
                          const sectorVi = formatShortSectorName(themeCode)
                          const sectorDot = getSectorColor(themeCode)

                          const statusDotCls =
                            statusMeta.tone === "gain"
                              ? "bg-[var(--color-gain)]"
                              : statusMeta.tone === "mineral"
                                ? "bg-[var(--color-mineral)]"
                                : statusMeta.tone === "ref"
                                  ? "bg-[var(--color-ref)]"
                                  : statusMeta.tone === "ink"
                                    ? "bg-[var(--color-ink)]"
                                    : statusMeta.tone === "loss"
                                      ? "bg-[var(--color-loss)]"
                                      : "bg-[var(--color-disabled)]"

                          const statusTextCls =
                            statusMeta.tone === "gain"
                              ? "text-[var(--color-gain)]"
                              : statusMeta.tone === "mineral"
                                ? "text-[var(--color-ink-2)]"
                                : statusMeta.tone === "ref"
                                  ? "text-[var(--color-ref)]"
                                  : statusMeta.tone === "ink"
                                    ? "text-[var(--color-ink)] font-medium"
                                    : statusMeta.tone === "loss"
                                      ? "text-[var(--color-loss)]"
                                      : "text-[var(--color-muted)]"

                          return (
                            <tr
                              key={ord.id}
                              onClick={() => setSelectedOrderReceipt(ord)}
                              title={`Xem biên lai lệnh ${ord.symbol} (${sectorVi}) · ${dt.full}`}
                              className="group cursor-pointer hover:bg-[var(--color-paper)]/85 transition-colors"
                            >
                              <td className="py-2.5 pl-5 pr-3 whitespace-nowrap">
                                <span className="text-[11.5px] text-[var(--color-ink-2)]">
                                  {dt.shortDate}
                                </span>
                                {dt.time && (
                                  <span className="ml-1.5 text-[11px] text-[var(--color-muted)]">
                                    {dt.time}
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                <div className="inline-flex items-center gap-2">
                                  <span className="font-bold text-[var(--color-ink)]">
                                    {ord.symbol}
                                  </span>
                                  <span className="hidden xl:inline-flex items-center gap-1.5 font-sans text-[11px] text-[var(--color-muted)]">
                                    <span
                                      className="h-1.5 w-1.5 rounded-full shrink-0"
                                      style={{ backgroundColor: sectorDot }}
                                    />
                                    {sectorVi}
                                  </span>
                                </div>
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                <span
                                  className={`font-sans text-[12px] font-semibold ${
                                    isBuy ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                                  }`}
                                >
                                  {isBuy ? "Mua" : "Bán"}
                                </span>
                                <span className="ml-1.5 text-[11px] text-[var(--color-muted)]">
                                  {formatCompactOrderTypeCode(ord.orderType)}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-right font-medium text-[var(--color-ink)] whitespace-nowrap">
                                {fmtNumber(filledQty)}/{fmtNumber(ord.quantity)}
                              </td>
                              <td className="py-2.5 px-3 text-right text-[var(--color-ink)] whitespace-nowrap">
                                {ord.avgFillPrice && filledQty > 0 ? (
                                  <div>
                                    <div className="font-medium">{fmtPrice(ord.avgFillPrice)} ₫</div>
                                    {statusMeta.isOpen && ord.limitPrice ? (
                                      <div className="text-[10px] text-[var(--color-muted)]">
                                        Đặt: {fmtPrice(ord.limitPrice)} ₫
                                      </div>
                                    ) : null}
                                  </div>
                                ) : ord.orderType === "ATO" || ord.orderType === "ATC" ? (
                                  <span>{ord.orderType}</span>
                                ) : (
                                  <span>{fmtPrice(ord.limitPrice || ord.price)} ₫</span>
                                )}
                              </td>
                              <td
                                className={`py-2.5 px-3 text-right font-medium whitespace-nowrap ${
                                  statusMeta.isCancelled && filledQty === 0
                                    ? "text-[var(--color-muted)]"
                                    : isBuy
                                      ? "text-[var(--color-ink)]"
                                      : "text-[var(--color-gain)]"
                                }`}
                              >
                                {statusMeta.isCancelled && filledQty === 0 ? (
                                  "—"
                                ) : statusMeta.isOpen &&
                                  filledQty === 0 &&
                                  isBuy &&
                                  (ord.lockedCash ?? 0) > 0 ? (
                                  <span className="text-[var(--color-ref)]">
                                    Ký quỹ {fmtVND(ord.lockedCash ?? 0)} ₫
                                  </span>
                                ) : (
                                  <>
                                    {isBuy ? "−" : "+"}
                                    {fmtVND(fin.totalCostOrProceeds)} ₫
                                  </>
                                )}
                              </td>
                              <td
                                className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="inline-flex items-center justify-end gap-3">
                                  <span className={`inline-flex items-center gap-1.5 font-sans text-[11.5px] ${statusTextCls}`}>
                                    <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${statusDotCls}`} />
                                    {statusMeta.label}
                                  </span>
                                  {statusMeta.isOpen ? (
                                    <div className="inline-flex items-center gap-1.5">
                                      {ord.orderType === "LO" && (
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => openAmendDialog(ord)}
                                          className="rounded-[4px] border border-[var(--color-line-strong)] bg-[var(--color-surface)] px-2 py-0.5 font-sans text-[11px] font-medium text-[var(--color-ink)] hover:border-[var(--color-ink)] disabled:opacity-45 transition-colors"
                                        >
                                          Sửa
                                        </button>
                                      )}
                                      {confirmCancelId === ord.id ? (
                                        <span className="inline-flex items-center gap-1">
                                          <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() => handleCancelOrder(ord)}
                                            className="rounded-[4px] bg-[var(--color-loss)] px-2 py-0.5 font-sans text-[11px] font-semibold text-[var(--color-paper)]"
                                          >
                                            {busy ? "…" : "Xác nhận"}
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => setConfirmCancelId(null)}
                                            className="rounded-[4px] border border-[var(--color-line)] px-1.5 py-0.5 font-sans text-[11px] text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                                          >
                                            ×
                                          </button>
                                        </span>
                                      ) : (
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => setConfirmCancelId(ord.id)}
                                          className="font-sans text-[11px] font-semibold text-[var(--color-loss)] hover:underline disabled:opacity-45"
                                        >
                                          {busy ? "…" : "Hủy"}
                                        </button>
                                      )}
                                    </div>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        selectSymbol(ord.symbol, ord.side, ord.quantity)
                                        fillPriceInput(Number(ord.limitPrice || ord.price))
                                      }}
                                      className="font-sans text-[11px] font-medium text-[var(--color-mineral)] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:text-[var(--color-ink)] hover:underline transition-opacity"
                                    >
                                      Đặt lại
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )
                        })}
                        {filteredOrders.length > visibleOrderLimit && (
                          <tr>
                            <td colSpan={7} className="py-3 text-center bg-[var(--color-paper)]/35">
                              <button
                                type="button"
                                onClick={() => setVisibleOrderLimit((n) => n + LEDGER_PAGE_STEP)}
                                className="font-sans text-[11.5px] font-medium text-[var(--color-mineral)] hover:text-[var(--color-ink)] underline"
                              >
                                Hiển thị thêm lệnh cũ (còn {filteredOrders.length - visibleOrderLimit} lệnh)
                              </button>
                            </td>
                          </tr>
                        )}
                      </>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>

        {/* RIGHT PANE: CALM 3-LEVEL T-BOARD + EDITORIAL SINGLE-CTA ORDER TICKET */}
        <aside
          aria-label="Bảng giá và phiếu đặt lệnh"
          className="w-full lg:w-[336px] 2xl:w-[356px] shrink-0 bg-[var(--color-surface)] flex flex-col min-h-0 lg:overflow-y-auto divide-y divide-[var(--color-line)]"
        >
          {/* 1. Top: Collapsible 3-Level Bid/Ask Book */}
          <BidAskOrderbook
            bids={activeBids}
            asks={activeAsks}
            refPrice={stock.ref ?? stock.price}
            ceilingPrice={stock.ceiling}
            floorPrice={stock.floor}
            selectedOrderPrice={effectivePrice}
            isTradingSession={sessionState.isTradingSession}
            orderbookStale={resolvedOrderbook.stale}
            receivedAt={resolvedOrderbook.receivedAt}
            onSelectPrice={(p) => fillPriceInput(p)}
          />

          {/* 2. Bottom: Editorial Minimal Order Ticket (Single Focal CTA, Zero Box Fatigue) */}
          <div className="px-4 py-3 space-y-2.5">
            {/* Clean Underline Buy / Sell Tabs (Reserves Solid Accent Fill Exclusively for Submit CTA) */}
            <div className="grid grid-cols-2 border-b border-[var(--color-line)] -mx-4 px-4">
              <button
                type="button"
                onClick={() => {
                  setSide("BUY")
                  setOrderNotice(null)
                }}
                className={`relative h-8 text-[13px] transition-colors whitespace-nowrap ${
                  side === "BUY"
                    ? "font-semibold text-[var(--color-gain)] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[var(--color-gain)]"
                    : "font-medium text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                }`}
              >
                Mua
              </button>
              <button
                type="button"
                onClick={() => {
                  setSide("SELL")
                  setOrderNotice(null)
                }}
                className={`relative h-8 text-[13px] transition-colors whitespace-nowrap ${
                  side === "SELL"
                    ? "font-semibold text-[var(--color-loss)] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[var(--color-loss)]"
                    : "font-medium text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                }`}
              >
                Bán
              </button>
            </div>

            {/* Quiet Soft-Pill HOSE Order Types: LO / MP / ATO / ATC (Zero Pitch-Black Block) */}
            <div className="grid grid-cols-4 gap-1">
              {(
                [
                  { id: "LO", tip: "LO — Lệnh giới hạn" },
                  { id: "MP", tip: "MP — Lệnh thị trường" },
                  { id: "ATO", tip: "ATO — Khớp định kỳ mở cửa (09:00–09:15)" },
                  { id: "ATC", tip: "ATC — Khớp định kỳ đóng cửa (14:30–14:45)" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  title={item.tip}
                  onClick={() => setOrderType(item.id)}
                  className={`h-7 rounded-[6px] font-mono text-[11.5px] transition-colors whitespace-nowrap ${
                    orderType === item.id
                      ? "bg-[var(--color-soft)] text-[var(--color-ink)] font-semibold ring-1 ring-inset ring-[var(--color-line-strong)]"
                      : "text-[var(--color-muted)] hover:bg-[var(--color-paper)] hover:text-[var(--color-ink)]"
                  }`}
                >
                  {item.id}
                </button>
              ))}
            </div>

            {/* Clean Borderless Account Telemetry */}
            <div className="space-y-1 py-0.5 text-[11.5px]">
              {side === "BUY" ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--color-muted)]">Sức mua khả dụng</span>
                    <strong className="font-mono text-[var(--color-ink)] tabular-nums whitespace-nowrap">
                      {fmtVND(buyingPower)} ₫
                    </strong>
                  </div>
                  {lockedCashTotal > 0 && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--color-muted)]">Tiền phong tỏa</span>
                      <span className="font-mono text-[var(--color-ref)] tabular-nums whitespace-nowrap">
                        {fmtVND(lockedCashTotal)} ₫
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--color-muted)]">KL mua tối đa</span>
                    <strong className="font-mono text-[var(--color-gain)] tabular-nums whitespace-nowrap">
                      {fmtNumber(maxBuyableShares)} CP
                    </strong>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--color-muted)]">Khả dụng ({symbol})</span>
                    <strong className="font-mono text-[var(--color-ink)] tabular-nums whitespace-nowrap">
                      {fmtNumber(sellableShares)} CP
                    </strong>
                  </div>
                  {lockedSellShares > 0 && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--color-muted)]">KL chờ bán</span>
                      <span className="font-mono text-[var(--color-ref)] tabular-nums whitespace-nowrap">
                        {fmtNumber(lockedSellShares)} CP
                      </span>
                    </div>
                  )}
                  {pendingT2Shares > 0 && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[var(--color-muted)]">Chờ về VSDC (T+2)</span>
                      <span className="font-mono text-[var(--color-muted)] tabular-nums whitespace-nowrap">
                        {fmtNumber(pendingT2Shares)} CP
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[var(--color-muted)]">Giá vốn TB</span>
                    <strong className="font-mono text-[var(--color-ink-2)] tabular-nums whitespace-nowrap">
                      {currentPosition ? `${fmtPrice(currentPosition.avgPrice)} ₫` : "—"}
                    </strong>
                  </div>
                </>
              )}
            </div>

            {/* Unified Quantity Input Control (Formatted VN Thousand Dots) */}
            <div>
              <div className="flex items-center justify-between text-[11px] mb-1">
                <span className="text-[var(--color-muted)]">Khối lượng (Lô 100)</span>
                <span
                  className={`font-mono text-[10.5px] tabular-nums ${
                    !validLotQty && previewQuantity > 0
                      ? "font-semibold text-[var(--color-loss)]"
                      : "text-[var(--color-muted)]"
                  }`}
                >
                  {lotLabel}
                </span>
              </div>
              <div
                className={`flex h-8.5 items-center rounded-[6px] border bg-[var(--color-surface)] overflow-hidden transition-colors ${
                  !validLotQty && previewQuantity > 0
                    ? "border-[var(--color-loss)]"
                    : "border-[var(--color-line-strong)] focus-within:border-[var(--color-ink)]"
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    setQtyInput(String(Math.max(100, (Math.floor(previewQuantity / 100) - 1) * 100)))
                  }
                  aria-label="Giảm 100 cổ phiếu"
                  className="h-full w-8 shrink-0 font-mono text-[14px] text-[var(--color-muted)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)] transition-colors"
                >
                  −
                </button>
                <input
                  type="text"
                  inputMode="numeric"
                  aria-label="Khối lượng cổ phiếu"
                  value={formatGroupedIntInput(qtyInput)}
                  onChange={(e) => setQtyInput(stripNonDigits(e.target.value))}
                  className="h-full min-w-0 flex-1 bg-transparent px-1 text-center font-mono text-[13px] font-semibold text-[var(--color-ink)] tabular-nums focus:outline-none"
                />
                <span className="pr-2 font-mono text-[10.5px] text-[var(--color-muted)] select-none">
                  CP
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setQtyInput(String(Math.max(100, (Math.floor(previewQuantity / 100) + 1) * 100)))
                  }
                  aria-label="Tăng 100 cổ phiếu"
                  className="h-full w-8 shrink-0 font-mono text-[14px] text-[var(--color-muted)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)] transition-colors"
                >
                  +
                </button>
              </div>

              {/* Borderless Ratio Chips */}
              <div className="mt-1.5 grid grid-cols-4 gap-1">
                {([0.25, 0.5, 0.75, 1] as const).map((ratio) => {
                  const targetQty = computeQuickLotQuantity(maxQuickBase, ratio)
                  return (
                    <button
                      key={ratio}
                      type="button"
                      disabled={targetQty === null}
                      onClick={() => {
                        if (targetQty !== null) setQtyInput(String(targetQty))
                      }}
                      className="h-6 rounded-[5px] bg-[var(--color-paper)] hover:bg-[var(--color-soft)] font-mono text-[10.5px] font-medium text-[var(--color-ink-2)] hover:text-[var(--color-ink)] disabled:opacity-35 disabled:pointer-events-none transition-colors whitespace-nowrap"
                    >
                      {ratio === 1 ? "Tối đa" : `${ratio * 100}%`}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Unified Limit Price Control (VN Dot Formatting 20.000, Zero Redundant Box Row) */}
            {orderType === "LO" ? (
              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span className="text-[var(--color-muted)]">Giá giới hạn</span>
                  <span className="font-mono text-[10.5px] text-[var(--color-muted)] tabular-nums">
                    Bước {fmtPrice(priceStep)} ₫
                  </span>
                </div>
                <div
                  className={`flex h-8.5 items-center rounded-[6px] border bg-[var(--color-surface)] overflow-hidden transition-all ${
                    priceInputFlash
                      ? "border-[var(--color-gain)] shadow-[0_0_0_2px_rgba(36,115,80,0.16)]"
                      : priceBandWarning
                        ? "border-[var(--color-loss)]"
                        : "border-[var(--color-line-strong)] focus-within:border-[var(--color-ink)]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      fillPriceInput(Math.max(stock.floor || priceStep, effectivePrice - priceStep))
                    }
                    aria-label="Giảm 1 bước giá"
                    className="h-full w-8 shrink-0 font-mono text-[14px] text-[var(--color-muted)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)] transition-colors"
                  >
                    −
                  </button>
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label="Giá đặt giới hạn VND"
                    value={formatGroupedIntInput(priceInput)}
                    onChange={(e) => {
                      const digits = stripNonDigits(e.target.value)
                      setPriceInput(digits)
                      setShowDraftOrderOnChart(digits !== "")
                    }}
                    className="h-full min-w-0 flex-1 bg-transparent px-1 text-center font-mono text-[13px] font-semibold text-[var(--color-ink)] tabular-nums focus:outline-none"
                  />
                  <span className="pr-2 font-mono text-[10.5px] text-[var(--color-muted)] select-none">
                    ₫
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      fillPriceInput(
                        stock.ceiling > 0
                          ? Math.min(stock.ceiling, effectivePrice + priceStep)
                          : effectivePrice + priceStep
                      )
                    }
                    aria-label="Tăng 1 bước giá"
                    className="h-full w-8 shrink-0 font-mono text-[14px] text-[var(--color-muted)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)] transition-colors"
                  >
                    +
                  </button>
                </div>

                {/* Whisper-Quiet Text Shortcuts (Zero Extra Boxes) */}
                <div className="mt-1.5 flex items-center justify-between text-[10.5px] text-[var(--color-muted)]">
                  <span>Điền nhanh</span>
                  {bestBidPrice > 0 || bestAskPrice > 0 ? (
                    <div className="inline-flex items-center gap-2.5 font-mono tabular-nums">
                      <button
                        type="button"
                        disabled={bestBidPrice <= 0}
                        onClick={() => fillPriceInput(bestBidPrice)}
                        className="hover:underline disabled:opacity-35 text-[var(--color-gain)] font-medium"
                      >
                        Mua 1
                      </button>
                      <button
                        type="button"
                        onClick={() => fillPriceInput(stock.ref ?? stock.price)}
                        className="hover:underline text-[var(--color-ref)] font-medium"
                      >
                        TC
                      </button>
                      <button
                        type="button"
                        disabled={bestAskPrice <= 0}
                        onClick={() => fillPriceInput(bestAskPrice)}
                        className="hover:underline disabled:opacity-35 text-[var(--color-loss)] font-medium"
                      >
                        Bán 1
                      </button>
                    </div>
                  ) : (
                    <div className="inline-flex items-center gap-2.5 font-mono tabular-nums">
                      <button
                        type="button"
                        onClick={() => fillPriceInput(stock.floor)}
                        className="hover:underline text-[var(--color-floor)] font-medium"
                      >
                        Sàn
                      </button>
                      <button
                        type="button"
                        onClick={() => fillPriceInput(stock.price)}
                        className={`hover:underline font-medium ${mainPriceTone}`}
                      >
                        Thị giá
                      </button>
                      <button
                        type="button"
                        onClick={() => fillPriceInput(stock.ceiling)}
                        className="hover:underline text-[var(--color-ceiling)] font-medium"
                      >
                        Trần
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : orderType === "MP" ? (
              <div className="rounded-[6px] bg-[var(--color-paper)] px-3 py-2 text-[11px] text-[var(--color-ink-2)] leading-snug">
                <strong>MP (Thị trường)</strong> khớp ngay theo giá đối ứng (tạm tính{" "}
                <strong className="font-mono">{fmtPrice(mpCounterPrice)} ₫</strong>); phần dư chuyển{" "}
                <strong>LO</strong> theo quy tắc MTL HOSE.
              </div>
            ) : (
              <div className="rounded-[6px] bg-[var(--color-paper)] px-3 py-2 text-[11px] text-[var(--color-ink-2)] leading-snug">
                <strong>{orderType}</strong> khớp định kỳ{" "}
                {orderType === "ATO" ? "mở cửa (09:00–09:15)" : "đóng cửa (14:30–14:45)"} · Ký quỹ theo{" "}
                {side === "BUY" ? "Trần" : "Sàn"} (
                <strong className="font-mono">{fmtPrice(auctionReferencePrice)} ₫</strong>).
              </div>
            )}

            {/* Financial Summary & Single Unmistakable Primary Submit CTA */}
            <div className="pt-2.5 border-t border-[var(--color-line)] space-y-2">
              <div className="space-y-1 text-[11.5px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--color-muted)]">Giá trị lệnh</span>
                  <span className="font-mono text-[var(--color-ink-2)] tabular-nums whitespace-nowrap">
                    {fmtVND(financials.gross)} ₫
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[var(--color-muted)]">
                    Phí & thuế ({side === "SELL" ? "0,20%" : "0,10%"})
                  </span>
                  <span className="font-mono text-[var(--color-ink-2)] tabular-nums whitespace-nowrap">
                    {fmtVND(financials.fee + financials.tax)} ₫
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[var(--color-line)]/70">
                  <span className="font-medium text-[var(--color-ink)]">
                    {side === "BUY" ? "Tổng thanh toán" : "Tiền ròng nhận về"}
                  </span>
                  <span
                    className={`font-mono text-[14px] font-bold tabular-nums whitespace-nowrap ${
                      side === "BUY" ? "text-[var(--color-ink)]" : "text-[var(--color-gain)]"
                    }`}
                  >
                    {fmtVND(financials.totalCostOrProceeds)} ₫
                  </span>
                </div>
              </div>

              {validationError && (
                <div className="rounded-[6px] bg-[var(--color-loss-soft)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--color-loss)] leading-snug">
                  {validationError}
                </div>
              )}

              {orderNotice && (
                <div
                  className={`rounded-[6px] px-2.5 py-1.5 text-[11px] leading-snug ${
                    orderNotice.tone === "gain"
                      ? "bg-[var(--color-gain-soft)] text-[var(--color-gain)]"
                      : "bg-[var(--color-loss-soft)] text-[var(--color-loss)]"
                  }`}
                >
                  <div>{orderNotice.text}</div>
                  {orderNotice.orderId && (
                    <button
                      type="button"
                      onClick={() => {
                        const found = orders.find((o) => o.id === orderNotice.orderId)
                        if (found) setSelectedOrderReceipt(found)
                      }}
                      className="mt-1 font-mono text-[10.5px] underline"
                    >
                      Xem biên lai lệnh →
                    </button>
                  )}
                </div>
              )}

              <button
                type="button"
                onClick={handleSubmitOrder}
                disabled={!canSubmit}
                className={`h-9.5 w-full rounded-[7px] text-[12.5px] font-semibold text-[var(--color-paper)] transition-opacity whitespace-nowrap active:scale-[0.99] ${
                  side === "BUY" ? "bg-[var(--color-gain)]" : "bg-[var(--color-loss)]"
                } disabled:opacity-40 disabled:cursor-not-allowed`}
              >
                {submitting
                  ? "Đang gửi lệnh…"
                  : `Đặt lệnh ${orderType} ${side === "BUY" ? "Mua" : "Bán"} ${
                      previewQuantity > 0 ? fmtNumber(previewQuantity) : "—"
                    } ${symbol}`}
              </button>
            </div>
          </div>
        </aside>
      </div>

      {/* ====================================================================
       * MODAL: SỬA LỆNH CHỜ KHỚP (AMEND ORDER)
       * ==================================================================== */}
      {amendingOrder && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
          onClick={() => setAmendingOrder(null)}
        >
          <div
            role="dialog"
            aria-label="Sửa lệnh chờ khớp"
            className="w-full max-w-[400px] rounded-[10px] border border-[var(--color-line-strong)] bg-[var(--color-surface)] p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between border-b border-[var(--color-line)] pb-3">
              <div>
                <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-[var(--color-muted)]">
                  Sửa lệnh chờ khớp
                </span>
                <h3 className="mt-0.5 text-[16px] font-semibold tracking-tight text-[var(--color-ink)]">
                  {amendingOrder.side === "BUY" ? "Mua" : "Bán"} {amendingOrder.symbol} ·{" "}
                  {formatOrderTypeVi(amendingOrder.orderType)}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setAmendingOrder(null)}
                aria-label="Đóng"
                className="rounded-[5px] border border-[var(--color-line)] px-2 py-0.5 text-[12px] text-[var(--color-muted)] hover:text-[var(--color-ink)]"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 text-[12.5px]">
              <div className="rounded-[6px] border border-[var(--color-line)] bg-[var(--color-paper)] px-3 py-2 font-mono text-[11.5px] flex items-center justify-between">
                <span className="font-sans text-[var(--color-muted)]">Đã khớp / Tổng đặt</span>
                <strong className="text-[var(--color-ink)]">
                  {fmtNumber(amendingOrder.filledQuantity ?? 0)} / {fmtNumber(amendingOrder.quantity)} CP
                </strong>
              </div>

              {amendingOrder.orderType === "LO" && (
                <div>
                  <label className="block text-[11.5px] text-[var(--color-muted)] mb-1">
                    Giá giới hạn mới (VND)
                  </label>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        const cur = Number(amendPriceInput) || amendingOrder.price || 20_000
                        const st = getHoseTickStepVnd(cur)
                        setAmendPriceInput(String(Math.max(st, cur - st)))
                      }}
                      className="h-9 w-9 shrink-0 rounded-[5px] border border-[var(--color-line-strong)] font-mono font-bold hover:bg-[var(--color-soft)]"
                    >
                      −
                    </button>
                    <input
                      type="number"
                      step={getHoseTickStepVnd(Number(amendPriceInput) || amendingOrder.price || 20_000)}
                      value={amendPriceInput}
                      onChange={(e) => setAmendPriceInput(e.target.value)}
                      className="h-9 w-full rounded-[5px] border border-[var(--color-line-strong)] bg-[var(--color-surface)] px-3 text-center font-mono text-[13.5px] font-semibold text-[var(--color-ink)] focus:border-[var(--color-ink)] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const cur = Number(amendPriceInput) || amendingOrder.price || 20_000
                        const st = getHoseTickStepVnd(cur)
                        setAmendPriceInput(String(cur + st))
                      }}
                      className="h-9 w-9 shrink-0 rounded-[5px] border border-[var(--color-line-strong)] font-mono font-bold hover:bg-[var(--color-soft)]"
                    >
                      +
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[11.5px] text-[var(--color-muted)] mb-1">
                  Tổng khối lượng lệnh mới (Lô 100 CP)
                </label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      const minQ = Math.max(
                        100,
                        Math.ceil(((amendingOrder.filledQuantity ?? 0) + 100) / 100) * 100
                      )
                      const cur = Number(amendQtyInput) || amendingOrder.quantity
                      setAmendQtyInput(String(Math.max(minQ, cur - 100)))
                    }}
                    className="h-9 w-9 shrink-0 rounded-[5px] border border-[var(--color-line-strong)] font-mono font-bold hover:bg-[var(--color-soft)]"
                  >
                    −
                  </button>
                  <input
                    type="number"
                    step={100}
                    min={Math.max(
                      100,
                      Math.ceil(((amendingOrder.filledQuantity ?? 0) + 100) / 100) * 100
                    )}
                    value={amendQtyInput}
                    onChange={(e) => setAmendQtyInput(e.target.value)}
                    className="h-9 w-full rounded-[5px] border border-[var(--color-line-strong)] bg-[var(--color-surface)] px-3 text-center font-mono text-[13.5px] font-semibold text-[var(--color-ink)] focus:border-[var(--color-ink)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const cur = Number(amendQtyInput) || amendingOrder.quantity
                      setAmendQtyInput(String(cur + 100))
                    }}
                    className="h-9 w-9 shrink-0 rounded-[5px] border border-[var(--color-line-strong)] font-mono font-bold hover:bg-[var(--color-soft)]"
                  >
                    +
                  </button>
                </div>
                <p className="mt-1 text-[11px] text-[var(--color-muted)]">
                  Giảm khối lượng khi giữ nguyên giá giúp giữ nguyên thứ tự ưu tiên thời gian (FIFO HOSE).
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[var(--color-line)]">
              <button
                type="button"
                onClick={() => setAmendingOrder(null)}
                className="h-9 rounded-[6px] border border-[var(--color-line-strong)] bg-[var(--color-surface)] text-[12.5px] font-medium text-[var(--color-ink)] hover:bg-[var(--color-soft)]"
              >
                Đóng
              </button>
              <button
                type="button"
                disabled={actionOrderId === amendingOrder.id}
                onClick={handleConfirmAmend}
                className="h-9 rounded-[6px] btn-primary-tone text-[12.5px] font-semibold disabled:opacity-45"
              >
                {actionOrderId === amendingOrder.id ? "Đang lưu…" : "Xác nhận sửa"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ====================================================================
       * COMPACT RECEIPT DIALOG: CHI TIẾT LỆNH GIAO DỊCH (ZERO VERTICAL VOID)
       * ==================================================================== */}
      {selectedOrderReceipt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
          onClick={() => setSelectedOrderReceipt(null)}
        >
          <div
            role="dialog"
            aria-label="Chi tiết lệnh giao dịch"
            className="w-full max-w-[430px] rounded-[10px] border border-[var(--color-line-strong)] bg-[var(--color-surface)] p-5 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            {(() => {
              const filledQty =
                selectedOrderReceipt.filledQuantity ??
                (selectedOrderReceipt.status === "FILLED" ||
                selectedOrderReceipt.status === "EXECUTED" ||
                selectedOrderReceipt.status === "FILLED_REPLAY"
                  ? selectedOrderReceipt.quantity
                  : 0)
              const remQty =
                selectedOrderReceipt.remainingQuantity ??
                Math.max(0, selectedOrderReceipt.quantity - filledQty)
              const statusMeta = resolveTradeOrderStatusMeta(selectedOrderReceipt.status, filledQty)
              const basisQty = filledQty > 0 ? filledQty : selectedOrderReceipt.quantity
              const basisPrice =
                filledQty > 0 && selectedOrderReceipt.avgFillPrice
                  ? selectedOrderReceipt.avgFillPrice
                  : selectedOrderReceipt.limitPrice || selectedOrderReceipt.price
              const fin = computeOrderFinancials(
                selectedOrderReceipt.side,
                Number(basisPrice),
                Number(basisQty)
              )
              const dt = formatDateTimeVi(selectedOrderReceipt.createdAt)
              const isBuy = selectedOrderReceipt.side === "BUY"
              const themeCode = classifyVnTheme(
                selectedOrderReceipt.symbol,
                selectedOrderReceipt.sector
              )
              const sectorVi = formatShortSectorName(themeCode)

              return (
                <>
                  <div className="flex items-start justify-between gap-3 border-b border-[var(--color-line)] pb-3">
                    <div>
                      <span className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-[var(--color-muted)]">
                        Biên lai lệnh giao dịch
                      </span>
                      <h3 className="mt-0.5 text-[17px] font-semibold tracking-tight text-[var(--color-ink)]">
                        {isBuy ? "Mua" : "Bán"} {selectedOrderReceipt.symbol} ·{" "}
                        {formatOrderTypeVi(selectedOrderReceipt.orderType)}
                      </h3>
                      <p className="text-[11.5px] text-[var(--color-muted)]">
                        {resolveStockDisplayName(
                          selectedOrderReceipt.symbol,
                          selectedOrderReceipt.stockName
                        ) || sectorVi}{" "}
                        · {sectorVi} · HOSE
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedOrderReceipt(null)}
                      className="rounded-[5px] border border-[var(--color-line)] px-2 py-0.5 text-[12px] text-[var(--color-muted)] hover:border-[var(--color-ink)] hover:text-[var(--color-ink)]"
                    >
                      Đóng ✕
                    </button>
                  </div>

                  <div className="divide-y divide-[var(--color-line)]/70 border-y border-[var(--color-line)] py-1 font-mono text-[12px] tabular-nums">
                    <div className="flex items-center justify-between py-1.5">
                      <span className="font-sans text-[var(--color-muted)]">Mã lệnh</span>
                      <span className="text-[var(--color-ink)] font-semibold">
                        #{String(selectedOrderReceipt.id).slice(0, 12)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between py-1.5">
                      <span className="font-sans text-[var(--color-muted)]">Thời gian đặt</span>
                      <span className="text-[var(--color-ink)]">
                        {dt.date} {dt.time}
                      </span>
                    </div>
                    <div className="flex items-center justify-between py-1.5">
                      <span className="font-sans text-[var(--color-muted)]">Trạng thái</span>
                      <span className="font-sans text-[11.5px] font-semibold text-[var(--color-ink)]">
                        {statusMeta.label}
                      </span>
                    </div>
                    <div className="flex items-center justify-between py-1.5">
                      <span className="font-sans text-[var(--color-muted)]">KL đã khớp / Tổng đặt</span>
                      <strong className="text-[var(--color-ink)]">
                        {fmtNumber(filledQty)} / {fmtNumber(selectedOrderReceipt.quantity)} CP
                      </strong>
                    </div>
                    {statusMeta.isOpen && remQty > 0 && (
                      <div className="flex items-center justify-between py-1.5">
                        <span className="font-sans text-[var(--color-muted)]">KL đang chờ khớp</span>
                        <span className="text-[var(--color-ref)] font-semibold">
                          {fmtNumber(remQty)} CP
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between py-1.5">
                      <span className="font-sans text-[var(--color-muted)]">
                        {filledQty > 0 ? "Giá khớp bình quân" : "Giá đặt"}
                      </span>
                      <strong className="text-[var(--color-ink)]">{fmtPrice(basisPrice)} ₫</strong>
                    </div>
                    {(selectedOrderReceipt.lockedCash ?? 0) > 0 && (
                      <div className="flex items-center justify-between py-1.5">
                        <span className="font-sans text-[var(--color-muted)]">Tiền đang phong tỏa</span>
                        <span className="text-[var(--color-ref)]">
                          {fmtVND(selectedOrderReceipt.lockedCash ?? 0)} ₫
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between py-1.5">
                      <span className="font-sans text-[var(--color-muted)]">
                        Giá trị {filledQty > 0 ? "đã khớp" : statusMeta.isCancelled ? "khớp" : "dự kiến"}
                      </span>
                      <span className="text-[var(--color-ink-2)]">
                        {statusMeta.isCancelled && filledQty === 0 ? "0 ₫" : `${fmtVND(fin.gross)} ₫`}
                      </span>
                    </div>
                    <div className="flex items-center justify-between py-1.5">
                      <span className="font-sans text-[var(--color-muted)]">Phí giao dịch (0,10%)</span>
                      <span
                        className={
                          statusMeta.isCancelled && filledQty === 0
                            ? "text-[var(--color-muted)]"
                            : "text-[var(--color-loss)]"
                        }
                      >
                        {statusMeta.isCancelled && filledQty === 0 ? "0 ₫" : `−${fmtVND(fin.fee)} ₫`}
                      </span>
                    </div>
                    {!isBuy && (
                      <div className="flex items-center justify-between py-1.5">
                        <span className="font-sans text-[var(--color-muted)]">Thuế bán (0,10%)</span>
                        <span
                          className={
                            statusMeta.isCancelled && filledQty === 0
                              ? "text-[var(--color-muted)]"
                              : "text-[var(--color-loss)]"
                          }
                        >
                          {statusMeta.isCancelled && filledQty === 0 ? "0 ₫" : `−${fmtVND(fin.tax)} ₫`}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between py-2 text-[13.5px]">
                      <span className="font-sans font-semibold text-[var(--color-ink)]">
                        {isBuy ? "Tổng thanh toán" : "Tiền ròng nhận về"}
                      </span>
                      <strong
                        className={
                          statusMeta.isCancelled && filledQty === 0
                            ? "text-[var(--color-muted)]"
                            : isBuy
                              ? "text-[var(--color-ink)]"
                              : "text-[var(--color-gain)]"
                        }
                      >
                        {statusMeta.isCancelled && filledQty === 0
                          ? "0 ₫"
                          : `${isBuy ? "−" : "+"}${fmtVND(fin.totalCostOrProceeds)} ₫`}
                      </strong>
                    </div>
                  </div>

                  {statusMeta.isOpen ? (
                    <div className="grid grid-cols-2 gap-2">
                      {selectedOrderReceipt.orderType === "LO" ? (
                        <button
                          type="button"
                          onClick={() => {
                            const target = selectedOrderReceipt
                            setSelectedOrderReceipt(null)
                            openAmendDialog(target)
                          }}
                          className="h-9 rounded-[6px] border border-[var(--color-line-strong)] bg-[var(--color-surface)] text-[12.5px] font-semibold text-[var(--color-ink)] hover:border-[var(--color-ink)] transition-colors"
                        >
                          Sửa lệnh này
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            selectSymbol(selectedOrderReceipt.symbol)
                            setWorkspaceView("chart")
                            setSelectedOrderReceipt(null)
                          }}
                          className="h-9 rounded-[6px] border border-[var(--color-line-strong)] bg-[var(--color-surface)] text-[12.5px] font-medium text-[var(--color-ink)] hover:border-[var(--color-ink)] transition-colors"
                        >
                          Xem biểu đồ {selectedOrderReceipt.symbol}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={actionOrderId === selectedOrderReceipt.id}
                        onClick={() => handleCancelOrder(selectedOrderReceipt)}
                        className="h-9 rounded-[6px] bg-[var(--color-loss)] text-[12.5px] font-semibold text-[var(--color-paper)] hover:opacity-90 disabled:opacity-45 transition-opacity"
                      >
                        Hủy phần chờ khớp
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          selectSymbol(selectedOrderReceipt.symbol)
                          setWorkspaceView("chart")
                          setSelectedOrderReceipt(null)
                        }}
                        className="h-9 rounded-[6px] border border-[var(--color-line-strong)] bg-[var(--color-surface)] text-[12.5px] font-medium text-[var(--color-ink)] hover:border-[var(--color-ink)] transition-colors"
                      >
                        Xem biểu đồ {selectedOrderReceipt.symbol}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          selectSymbol(
                            selectedOrderReceipt.symbol,
                            selectedOrderReceipt.side,
                            selectedOrderReceipt.quantity
                          )
                          fillPriceInput(
                            Number(selectedOrderReceipt.limitPrice || selectedOrderReceipt.price)
                          )
                          setSelectedOrderReceipt(null)
                        }}
                        className="h-9 rounded-[6px] btn-primary-tone text-[12.5px] font-semibold"
                      >
                        Đặt lại lệnh này
                      </button>
                    </div>
                  )}
                </>
              )
            })()}
          </div>
        </div>
      )}
    </div>
  )
}
