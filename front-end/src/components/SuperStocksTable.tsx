"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Button, CustomSelect, Panel, Pill, Tabs, type SelectOption } from "@/components/ui"
import { Link } from "@/lib/router"
import { formatSectorName } from "@/lib/sector-weights"
import { computeTradingSession, isFreshSessionTick } from "@/lib/trading-session"
import { useRealtimeMarket } from "@/lib/use-realtime"
import type { ApiMarketStock } from "@/types"

export interface SuperStockItem {
  code: string
  symbol: string
  name: string
  sector: string
  close: number
  price: number
  changePct: number
  avg_buyforce: number
  buyforce_method?: string
  order_flow_sessions?: number
  order_flow_required_sessions?: number
  order_flow_side_verified?: boolean
  vsa_version?: "v2" | "legacy_fallback"
  signal_tier?: "validated" | "descriptive"
  ru_nen: boolean
  ru_nen_meta?: string | null
  test_cung: boolean
  test_cung_meta?: string | null
  dong_tien: boolean
  dong_tien_meta?: string | null
  tien_ap_dao: number
  max_buy: number
  max_buy_excl?: number
  mo_mua: boolean
  indicators_missing?: boolean
  predict_vol: number
  vol_ma10?: number
  vol_ma10_excl?: number
  vol_ma20?: number
  trend_up: boolean
  average: number
  surge_pct_excl?: number
  tao_lap_surge?: boolean
  freq?: string
  avg_profit?: number
  rsi?: number | null
  mfi?: number | null
  vsa_score?: number
  bottom_score?: number | null
  trading_score?: number | null
  trading_top5_signal?: boolean
  pos_60d?: number | null
  buyforce_20d?: number | null
  atr5_to_atr20?: number | null
  atr_20?: number | null
  ret_5d?: number | null
  vni_above_ma50?: boolean
}

export interface SuperStocksPayload {
  items?: SuperStockItem[]
  total?: number
  vsaVersion?: "v2" | "legacy_fallback"
  vsaAsOf?: string | null
  vsaStale?: boolean
  signalTier?: "validated" | "descriptive"
  tradingModel?: "quiet_leader_r2_20d" | "locked"
  tradingSignalTier?: "validated_oos_20d" | "locked"
  marketRegimeUp?: boolean
  tradingEligibleCount?: number
  tradingTop5Count?: number
  buyforceMethod?: string
  orderFlowSessions?: number
  orderFlowRequiredSessions?: number
  orderFlowSideVerified?: boolean
  indicatorsMissingCount?: number
  asOf?: string | null
  quoteSource?: string
  liveQuoteCount?: number
}

export function formatCompactVol(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—"
  if (n >= 1_000_000) {
    return `${Number((n / 1_000_000).toFixed(2))}M`
  }
  if (n >= 1_000) {
    return `${Number((n / 1_000).toFixed(1))}k`
  }
  return n.toLocaleString("vi-VN")
}

/**
 * Tooltip giải thích tiêu đề cột định lượng VSA
 */
function VsaHeaderTip({
  label,
  title,
  formula,
  detail,
}: {
  label: string
  title: string
  formula: string
  detail: string
}) {
  const triggerRef = useRef<HTMLDivElement>(null)
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null)

  const openTip = () => {
    const el = triggerRef.current
    if (!el || typeof window === "undefined") return
    const rect = el.getBoundingClientRect()
    const tipW = 260
    const rawLeft = rect.left + rect.width / 2 - tipW / 2
    const clampedLeft = Math.max(12, Math.min(window.innerWidth - tipW - 12, rawLeft))
    setCoords({ left: clampedLeft, top: rect.bottom + 6 })
  }

  return (
    <div
      ref={triggerRef}
      onMouseEnter={openTip}
      onMouseLeave={() => setCoords(null)}
      onFocus={openTip}
      onBlur={() => setCoords(null)}
      className="group/htip relative inline-flex items-center justify-center gap-1 cursor-help whitespace-nowrap"
    >
      <span>{label}</span>
      <span
        aria-hidden
        className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border border-line-strong font-mono text-[9px] font-semibold text-muted transition-colors group-hover/htip:border-ink group-hover/htip:bg-ink group-hover/htip:text-paper"
      >
        ?
      </span>
      {coords &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="tooltip"
            style={{ left: coords.left, top: coords.top }}
            className="popover-enter pointer-events-none fixed z-[80] w-[260px] rounded-[8px] border border-line-strong bg-surface p-3 text-left normal-case tracking-normal shadow-[0_10px_28px_rgba(24,32,29,0.14)]"
          >
            <div className="text-[11.5px] font-semibold text-ink">{title}</div>
            <div className="mt-1 inline-block rounded-[4px] bg-soft px-1.5 py-0.5 font-mono text-[10px] font-medium text-mineral">
              {formula}
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-secondary font-normal">
              {detail}
            </p>
          </div>,
          document.body,
        )}
    </div>
  )
}

/**
 * Ô hiển thị tín hiệu VSA theo chuẩn Koyfin / TradingView Quant:
 * Thay vì lặp chữ "Đạt", hiển thị thẳng thông số vi cấu trúc của nến kích hoạt
 * (VD: "Rút 62% · T-1", "48% MA · T-0", "1.8x · MFI 68") kèm tooltip giải thích trực quan
 */
function VsaMetricCell({
  ok,
  meta,
  fallbackLabel,
  tone = "teal",
  kind,
  placeBelow = false,
}: {
  ok: boolean
  meta?: string | null
  fallbackLabel: string
  tone?: "teal" | "mineral" | "gain"
  kind?: "ru_nen" | "test_cung" | "dong_tien"
  placeBelow?: boolean
}) {
  const cellRef = useRef<HTMLDivElement>(null)
  const [tipPos, setTipPos] = useState<{ left: number; top: number; below: boolean } | null>(null)

  if (!ok) {
    return (
      <span className="font-mono text-[11px] text-line-strong select-none" aria-label="Chưa kích hoạt">
        ·
      </span>
    )
  }

  const rawText = meta || fallbackLabel
  const text = rawText.replace(/\s*\(VSA v2\)\s*$/i, "").trim() || rawText
  const parts = text.split(" · ")
  const primary = parts[0]
  const secondary = parts[1]
  const wickVal = primary.replace("Rút ", "")
  const maVal = primary.replace(" MA", "")
  const lagText =
    secondary === "T-0"
      ? "phiên hôm nay (T-0)"
      : secondary === "T-1"
        ? "1 phiên trước (T-1)"
        : secondary === "T-2"
          ? "2 phiên trước (T-2)"
          : secondary ? `${secondary.replace("T-", "")} phiên trước (${secondary})` : "10 phiên gần nhất"

  const showCellTip = () => {
    if (!kind || typeof window === "undefined" || !cellRef.current) return
    const rect = cellRef.current.getBoundingClientRect()
    const tipW = 245
    const left = Math.max(12, Math.min(window.innerWidth - tipW - 12, rect.left + rect.width / 2 - tipW / 2))
    const below = placeBelow || rect.top < 160
    setTipPos({ left, top: below ? rect.bottom + 6 : rect.top - 6, below })
  }

  return (
    <div
      ref={cellRef}
      onMouseEnter={showCellTip}
      onMouseLeave={() => setTipPos(null)}
      className="group/cell relative inline-flex items-center justify-center"
    >
      <div
        className="inline-flex items-center gap-1.5 rounded-[5px] border px-2 py-0.5 font-mono text-[11px] whitespace-nowrap tnum cursor-help transition-colors"
        style={{
          borderColor:
            tone === "gain"
              ? "rgba(27, 122, 88, 0.24)"
              : tone === "mineral"
                ? "rgba(31, 69, 61, 0.22)"
                : "rgba(31, 107, 99, 0.24)",
          backgroundColor:
            tone === "gain"
              ? "rgba(27, 122, 88, 0.07)"
              : tone === "mineral"
                ? "rgba(31, 69, 61, 0.06)"
                : "rgba(31, 107, 99, 0.07)",
        }}
      >
        <span
          className={`font-semibold ${
            tone === "gain" ? "text-gain" : tone === "mineral" ? "text-mineral" : "text-teal"
          }`}
        >
          {primary}
        </span>
        {secondary && (
          <>
            <span className="text-line-strong">·</span>
            <span className="text-[10px] text-secondary">{secondary}</span>
          </>
        )}
      </div>

      {kind &&
        tipPos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="tooltip"
            style={{
              left: tipPos.left,
              top: tipPos.top,
              transform: tipPos.below ? "none" : "translateY(-100%)",
            }}
            className="popover-enter pointer-events-none fixed z-[80] w-[245px] rounded-[8px] border border-line-strong bg-surface p-2.5 text-left normal-case tracking-normal shadow-[0_10px_28px_rgba(24,32,29,0.14)]"
          >
            {kind === "ru_nen" && (
              <>
                <div className="text-[11px] font-semibold text-teal">
                  Rũ nến (Shakeout · {lagText})
                </div>
                <p className="mt-1 text-[10.5px] leading-relaxed text-secondary">
                  Bóng nến dưới rút chân dài bằng <strong className="font-mono text-ink">{wickVal}</strong> tổng biên độ cây nến <span className="font-mono text-[10px]">(min(O,C)-L)/(H-L)</span>, quét thủng đáy hỗ trợ 5–10 phiên rồi kéo đóng cửa lên ≥60% biên độ.
                </p>
              </>
            )}
            {kind === "test_cung" && (
              <>
                <div className="text-[11px] font-semibold text-mineral">
                  Test cung (No Supply · {lagText})
                </div>
                <p className="mt-1 text-[10.5px] leading-relaxed text-secondary">
                  Khối lượng khớp phiên test chỉ bằng <strong className="font-mono text-ink">{maVal}</strong> trung bình 10 phiên (ngưỡng cạn cung ≤68% MA10) với biên độ hẹp ≤1.85% và rút chân đỡ giá ≥40%. % càng thấp càng cạn cung.
                </p>
              </>
            )}
            {kind === "dong_tien" && (
              <>
                <div className="text-[11px] font-semibold text-gain">
                  Dòng tiền lớn (Active Flow)
                </div>
                <p className="mt-1 text-[10.5px] leading-relaxed text-secondary">
                  Khối lượng phiên Pocket Pivot (trong nền 10 phiên) gấp <strong className="font-mono text-ink">{primary}</strong> lần MA10 (ngưỡng ≥1.45x MA10){secondary ? <>, đi kèm <strong className="font-mono text-ink">{secondary}</strong></> : null} xác nhận dòng tiền tổ chức.
                </p>
              </>
            )}
          </div>,
          document.body,
        )}
    </div>
  )
}

/**
 * 3-Segment Micro-Matrix hiển thị ngay lập tức cổ phiếu đạt mấy trụ cột VSA (3/3, 2/3, 1/3)
 */
function VsaConfluenceBar({
  ruNen,
  testCung,
  dongTien,
}: {
  ruNen: boolean
  testCung: boolean
  dongTien: boolean
}) {
  const count = (ruNen ? 1 : 0) + (testCung ? 1 : 0) + (dongTien ? 1 : 0)
  return (
    <span
      title={`Hội tụ ${count}/3 tín hiệu VSA (Rũ nến · Test cung · Dòng tiền)`}
      className="inline-flex items-center gap-0.5 ml-1 align-middle"
    >
      <i
        className={`h-2 w-1.5 rounded-[1.5px] ${
          ruNen ? "bg-teal" : "bg-line"
        }`}
      />
      <i
        className={`h-2 w-1.5 rounded-[1.5px] ${
          testCung ? "bg-mineral" : "bg-line"
        }`}
      />
      <i
        className={`h-2 w-1.5 rounded-[1.5px] ${
          dongTien ? "bg-gain" : "bg-line"
        }`}
      />
    </span>
  )
}

function BuyforceCell({ value, method }: { value: number; method?: string }) {
  const isRatio = method === "order_flow_42d"
  const width = isRatio
    ? Math.min(100, Math.max(0, Math.min(value, 200) / 2))
    : Math.min(100, Math.max(0, value))
  const barColor = isRatio
    ? value >= 120
      ? "bg-teal"
      : value >= 100
        ? "bg-mineral"
        : "bg-muted/60"
    : width >= 60
      ? "bg-teal"
      : width >= 48
        ? "bg-mineral"
        : "bg-muted/60"

  return (
    <div className="flex items-center gap-2 min-w-[104px]">
      <span className="w-9 text-right font-mono text-[12px] font-medium text-ink tnum">
        {value}%
      </span>
      <div className="flex-1 h-1.5 rounded-full bg-soft overflow-hidden">
        <div
          className={`h-full rounded-full ${barColor}`}
          style={{ width: `${width}%` }}
        />
      </div>
    </div>
  )
}

function ExpectedBuyBadge({
  moMua,
  close,
  indicatorsMissing = false,
}: {
  moMua: boolean
  close: number
  indicatorsMissing?: boolean
}) {
  const formatted = close.toLocaleString("vi-VN", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 2,
  })
  return moMua ? (
    <span className="inline-flex items-center gap-1.5 rounded-[5px] border border-mineral/30 bg-teal/10 px-2.5 py-0.5 font-mono text-[11.5px] font-semibold text-mineral whitespace-nowrap tnum">
      <span className="h-1.5 w-1.5 rounded-full bg-teal" aria-hidden />
      Mở mua · {formatted}
    </span>
  ) : (
    <span
      title={
        indicatorsMissing
          ? "Thiếu chỉ báo kỹ thuật (RSI/MFI/MA20) — tạm khóa trạng thái Mở mua"
          : undefined
      }
      className="inline-block rounded-[5px] border border-line bg-soft/70 px-2.5 py-0.5 font-mono text-[11.5px] text-secondary whitespace-nowrap tnum"
    >
      {indicatorsMissing ? `Thiếu chỉ báo · ${formatted}` : `Theo dõi · ${formatted}`}
    </span>
  )
}

function ExpectedVolCell({
  vol,
  trendUp,
  average,
}: {
  vol: number
  trendUp: boolean
  average: number
}) {
  return (
    <div className="inline-flex items-center justify-end gap-2 font-mono text-[12px] whitespace-nowrap tnum">
      <span title={vol.toLocaleString("vi-VN")} className="text-ink">
        {formatCompactVol(vol)}
      </span>
      <span
        className={`w-12 text-right text-[11px] font-medium ${
          average >= 0 && trendUp
            ? "text-gain"
            : average < 0
              ? "text-loss"
              : "text-secondary"
        }`}
      >
        {average >= 0 ? "+" : ""}
        {average}%
      </span>
    </div>
  )
}

function Intraday15mCountdown() {
  const [now, setNow] = useState<Date | null>(null)
  useEffect(() => {
    setNow(new Date())
    const id = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(id)
  }, [])
  if (!now) return null
  const { countdown15m } = computeTradingSession(now)
  if (!countdown15m) return null
  return (
    <Pill tone="gold">
      Chu kỳ 15p · {countdown15m}
    </Pill>
  )
}

function QuietLeaderScoreCell({ value }: { value: number | null | undefined }) {
  if (value == null || !Number.isFinite(value)) {
    return <span className="font-mono text-[11.5px] text-muted">—</span>
  }
  const width = Math.min(100, Math.max(0, value))
  const barColor =
    value >= 75 ? "bg-teal" : value >= 55 ? "bg-mineral" : "bg-muted/60"
  return (
    <div className="flex items-center gap-2 min-w-[104px]">
      <span className="w-10 text-right font-mono text-[12px] font-semibold text-ink tnum">
        {value.toFixed(1)}
      </span>
      <div className="flex-1 h-1.5 rounded-full bg-soft overflow-hidden">
        <div
          className={`h-full rounded-full ${barColor}`}
          style={{ width: `${width}%` }}
        />
      </div>
    </div>
  )
}

function TradingStatusBadge({
  top5Signal,
  marketRegimeUp,
  close,
}: {
  top5Signal: boolean
  marketRegimeUp: boolean
  close: number
}) {
  const formatted = Number.isFinite(close)
    ? close.toLocaleString("vi-VN", {
        minimumFractionDigits: 1,
        maximumFractionDigits: 2,
      })
    : "—"
  if (top5Signal && marketRegimeUp) {
    return (
      <span
        title="Thuộc Top-5 điểm R2 cao nhất phiên khi VN-Index > MA50 — đã vượt cổng kiểm định OOS 2026 (khung 20 phiên, vượt trội VN-Index +2.09%, Bonferroni p = 0.0002)."
        className="inline-flex items-center gap-1.5 rounded-[5px] border border-mineral/30 bg-teal/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-mineral whitespace-nowrap tnum"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-teal" aria-hidden />
        Đạt chuẩn OOS 20P · {formatted}
      </span>
    )
  }
  if (!marketRegimeUp) {
    return (
      <span
        title="VN-Index ≤ MA50: Chế độ Phòng thủ — tạm khóa tín hiệu mở mua để tránh rủi ro bán bù cuối chu kỳ."
        className="inline-block rounded-[5px] border border-line bg-soft/80 px-2.5 py-0.5 font-mono text-[11px] text-muted whitespace-nowrap tnum"
      >
        Phòng thủ · {formatted}
      </span>
    )
  }
  return (
    <span className="inline-block rounded-[5px] border border-line bg-soft/70 px-2.5 py-0.5 font-mono text-[11px] text-secondary whitespace-nowrap tnum">
      Theo dõi Stage 2 · {formatted}
    </span>
  )
}

export function SuperStocksSpotlight({
  data,
  loading,
}: {
  data?: SuperStocksPayload | null
  loading?: boolean
}) {
  return <SuperStocksTable data={data} loading={loading} showVolumeSurge />
}

const STRATEGY_TABS = [
  "Danh mục Siêu phẩm (Tích lũy & Dòng tiền)",
  "Danh mục Trading (Dẫn dắt Nén nền · 20P)",
]

const SIGNAL_FILTER_OPTIONS: SelectOption[] = [
  { value: "all", label: "Tất cả tín hiệu VSA" },
  { value: "mo_mua", label: "Đang có điểm Mở mua" },
  { value: "tao_lap", label: "Tạo lập đẩy giá (Đột biến KL dự kiến)" },
  { value: "full_combo", label: "Hội tụ đủ 3 tín hiệu (Rũ nến · Test cung · Dòng tiền)" },
  { value: "ru_nen", label: "Có Rũ nến (Wyckoff Spring 10P)" },
  { value: "test_cung", label: "Có Test cung (No Supply ≤68% MA10)" },
  { value: "dong_tien", label: "Có Dòng tiền (Pocket Pivot ≥1.45x MA10)" },
]

/**
 * Bảng định lượng VSA & Dòng tiền theo chuẩn Editorial Quant của AIInvest.
 * Tự động trộn dữ liệu khớp lệnh thời gian thực từ WebSocket (`market:snapshot`) khi chạy trên PROD.
 */
export function SuperStocksTable({
  data,
  loading,
  initialSector = "",
  showVolumeSurge = false,
  liveStocks,
  controlledStrategy,
  onSwitchStrategy,
}: {
  data?: SuperStocksPayload | null
  loading?: boolean
  initialSector?: string
  showVolumeSurge?: boolean
  liveStocks?: ApiMarketStock[]
  controlledStrategy?: "sieu_pham" | "trading"
  onSwitchStrategy?: (next: "sieu_pham" | "trading") => void
}) {
  const { snapshot: wsSnapshot, isLive: wsLive } = useRealtimeMarket(undefined, { tape: false, heatmap: false })
  const [strategyTab, setStrategyTab] = useState<string>(STRATEGY_TABS[0])
  const strategy = controlledStrategy ?? (strategyTab === STRATEGY_TABS[1] ? "trading" : "sieu_pham")
  const [quickFilter, setQuickFilter] = useState<string>("all")
  const [tradingFilter, setTradingFilter] = useState<"all" | "top5">("all")
  const [sectorFilter, setSectorFilter] = useState<string>(initialSector)
  const [searchQuery, setSearchQuery] = useState<string>("")
  const [page, setPage] = useState<number>(1)
  const [expandSurges, setExpandSurges] = useState<boolean>(false)
  const pageSize = 15

  useEffect(() => {
    if (initialSector) setSectorFilter(initialSector)
  }, [initialSector])

  useEffect(() => {
    setPage(1)
  }, [strategy])

  // Merge live intraday ticks from WebSocket snapshot if available in PROD
  const allItems = useMemo(() => {
    const base = Array.isArray(data?.items) ? data!.items! : []
    const streamList = liveStocks ?? wsSnapshot?.stocks
    if (!streamList || !streamList.length) return base

    const bySymbol = new Map<string, ApiMarketStock>()
    for (const st of streamList) {
      const sym = String(st.symbol ?? "").toUpperCase()
      if (sym) bySymbol.set(sym, st)
    }

    const session = computeTradingSession()

    return base.map((item) => {
      const live = bySymbol.get(item.code.toUpperCase())
      if (!live) return item
      const rawPrice = Number(live.price ?? 0)
      const closeK =
        rawPrice > 500
          ? Number((rawPrice / 1000).toFixed(2))
          : rawPrice > 0
            ? Number(rawPrice.toFixed(2))
            : item.close
      const rawChg = live.changePercent ?? live.change_pct
      const changePct =
        rawChg != null && Number.isFinite(Number(rawChg))
          ? Number(Number(rawChg).toFixed(2))
          : item.changePct
      const rawVol = Number(live.volume ?? 0)
      const effectiveFactor = isFreshSessionTick(live, session) ? session.projectionFactor : 1
      const predictVol =
        rawVol > 0 ? Math.round(rawVol * effectiveFactor) : item.predict_vol
      const volMa10 = Math.max(1, item.vol_ma10 ?? item.vol_ma20 ?? 1)
      const volMa10Excl = Math.max(1, item.vol_ma10_excl ?? volMa10)
      const predRounded = predictVol >= 1_000_000 ? Math.round(predictVol / 1000) * 1000 : predictVol
      const average = Math.round(((predRounded - volMa10) / volMa10) * 100)
      const surgePctExcl = Math.round(((predRounded - volMa10Excl) / volMa10Excl) * 100)
      return {
        ...item,
        close: closeK,
        changePct,
        predict_vol: predictVol,
        average,
        surge_pct_excl: surgePctExcl,
        tao_lap_surge: changePct > 0 && volMa10Excl >= 500_000 && surgePctExcl >= 160,
        trend_up: predRounded >= volMa10,
      }
    })
  }, [data, liveStocks, wsSnapshot?.stocks])

  const allVolumeSurges = useMemo(
    () =>
      [...allItems]
        .filter((it) => {
          const surge = it.surge_pct_excl ?? it.average
          if (it.tao_lap_surge) return true
          return it.trend_up && surge >= 25 && it.tien_ap_dao >= 50 && it.changePct > 0
        })
        .sort((a, b) => {
          if (Boolean(b.tao_lap_surge) !== Boolean(a.tao_lap_surge)) {
            return b.tao_lap_surge ? 1 : -1
          }
          return (b.surge_pct_excl ?? b.average) - (a.surge_pct_excl ?? a.average)
        }),
    [allItems],
  )

  const displayedSurges = useMemo(
    () => (expandSurges ? allVolumeSurges : allVolumeSurges.slice(0, 12)),
    [allVolumeSurges, expandSurges],
  )

  const isQuietLeaderReady = data?.tradingModel === "quiet_leader_r2_20d"
  const marketRegimeUp = Boolean(data?.marketRegimeUp)
  const isTradingR2View = strategy === "trading" && isQuietLeaderReady
  const effectiveTradingFilter: "all" | "top5" = marketRegimeUp ? tradingFilter : "all"

  const tradingEligibleItems = useMemo(
    () =>
      [...allItems]
        .filter((it) => it.trading_score != null && Number.isFinite(it.trading_score))
        .sort((a, b) => {
          if (marketRegimeUp) {
            const sigDiff = Number(Boolean(b.trading_top5_signal)) - Number(Boolean(a.trading_top5_signal))
            if (sigDiff !== 0) return sigDiff
          }
          const diff = (b.trading_score ?? -1) - (a.trading_score ?? -1)
          return diff !== 0 ? diff : a.code.localeCompare(b.code)
        }),
    [allItems, marketRegimeUp],
  )

  const tradingRankMap = useMemo(() => {
    const map = new Map<string, number>()
    tradingEligibleItems.forEach((it, idx) => map.set(it.code, idx + 1))
    return map
  }, [tradingEligibleItems])

  const sectorOptions = useMemo<SelectOption[]>(() => {
    const source = isTradingR2View ? tradingEligibleItems : allItems
    const counts = new Map<string, number>()
    source.forEach((it) => {
      if (it.sector) counts.set(it.sector, (counts.get(it.sector) ?? 0) + 1)
    })
    const sorted = Array.from(counts.entries()).sort((a, b) =>
      formatSectorName(a[0]).localeCompare(formatSectorName(b[0]), "vi"),
    )
    return [
      { value: "", label: `Tất cả ngành (${sorted.length})`, meta: `${source.length}` },
      ...sorted.map(([sec, count]) => ({
        value: sec,
        label: formatSectorName(sec),
        meta: `${count}`,
      })),
    ]
  }, [allItems, tradingEligibleItems, isTradingR2View])

  const stats = useMemo(() => {
    const moMuaCount = allItems.filter((i) => i.mo_mua).length
    const comboCount = allItems.filter((i) => i.ru_nen && i.test_cung && i.dong_tien).length
    const ruNenCount = allItems.filter((i) => i.ru_nen).length
    const testCungCount = allItems.filter((i) => i.test_cung).length
    const dongTienCount = allItems.filter((i) => i.dong_tien).length
    const taoLapCount = allVolumeSurges.length
    const tradingEligibleCount = tradingEligibleItems.length
    const tradingTop5Count = tradingEligibleItems.filter((i) => i.trading_top5_signal && marketRegimeUp).length
    return {
      moMuaCount,
      comboCount,
      ruNenCount,
      testCungCount,
      dongTienCount,
      taoLapCount,
      tradingEligibleCount,
      tradingTop5Count,
    }
  }, [allItems, allVolumeSurges.length, tradingEligibleItems, marketRegimeUp])

  const signalOptionsWithCounts = useMemo<SelectOption[]>(() => {
    const countMap: Record<string, number> = {
      all: allItems.length,
      mo_mua: stats.moMuaCount,
      tao_lap: stats.taoLapCount,
      full_combo: stats.comboCount,
      ru_nen: stats.ruNenCount,
      test_cung: stats.testCungCount,
      dong_tien: stats.dongTienCount,
    }
    return SIGNAL_FILTER_OPTIONS.map((opt) => ({
      ...opt,
      meta: `${countMap[opt.value] ?? 0} mã`,
    }))
  }, [allItems.length, stats])

  const effectiveSectorFilter = useMemo(() => {
    if (!sectorFilter) return ""
    return sectorOptions.some((opt) => opt.value === sectorFilter) ? sectorFilter : ""
  }, [sectorFilter, sectorOptions])

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toUpperCase()
    if (isTradingR2View) {
      return tradingEligibleItems.filter((item) => {
        if (effectiveSectorFilter && item.sector !== effectiveSectorFilter) return false
        if (q && !item.code.toUpperCase().includes(q) && !item.name.toUpperCase().includes(q)) return false
        if (effectiveTradingFilter === "top5" && !item.trading_top5_signal) return false
        return true
      })
    }

    const list = allItems.filter((item) => {
      if (effectiveSectorFilter && item.sector !== effectiveSectorFilter) return false
      if (q && !item.code.toUpperCase().includes(q) && !item.name.toUpperCase().includes(q)) return false
      if (quickFilter === "mo_mua" && !item.mo_mua) return false
      if (quickFilter === "tao_lap" && !(item.tao_lap_surge || (item.trend_up && (item.surge_pct_excl ?? item.average) >= 25 && item.tien_ap_dao >= 50 && item.changePct > 0))) return false
      if (quickFilter === "ru_nen" && !item.ru_nen) return false
      if (quickFilter === "test_cung" && !item.test_cung) return false
      if (quickFilter === "dong_tien" && !item.dong_tien) return false
      if (quickFilter === "full_combo" && !(item.ru_nen && item.test_cung && item.dong_tien)) return false
      return true
    })

    if (quickFilter === "tao_lap") {
      return [...list].sort((a, b) => (b.surge_pct_excl ?? b.average) - (a.surge_pct_excl ?? a.average))
    }
    if (strategy === "trading") {
      return [...list].sort((a, b) => (b.bottom_score ?? 0) - (a.bottom_score ?? 0))
    }
    return [...list].sort((a, b) => (b.vsa_score ?? 0) - (a.vsa_score ?? 0))
  }, [allItems, tradingEligibleItems, isTradingR2View, effectiveTradingFilter, effectiveSectorFilter, searchQuery, quickFilter, strategy])

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const pagedItems = filteredItems.slice((currentPage - 1) * pageSize, currentPage * pageSize)

  const isRealtimeActive = wsLive || data?.quoteSource === "redis-dnse-live"
  const tradingLocked = strategy === "trading" && data?.vsaVersion === "v2" && !isQuietLeaderReady

  return (
    <div className="space-y-4">
      {showVolumeSurge && displayedSurges.length > 0 && (
        <Panel flush>
          <div className="px-5 pt-3.5 pb-3 border-b border-line flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className="text-[14px] font-semibold text-ink tracking-tight">
                Tạo lập đẩy giá · Đột biến khối lượng khớp dự kiến
              </h3>
              <span className="rounded-[4px] bg-soft px-2 py-0.5 font-mono text-[11px] font-medium text-secondary tnum">
                Hiển thị {displayedSurges.length} / {allVolumeSurges.length} mã đạt chuẩn
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <Intraday15mCountdown />
              <button
                type="button"
                onClick={() => {
                  const isFilteringSurge = !isTradingR2View && quickFilter === "tao_lap"
                  if (isTradingR2View) {
                    if (onSwitchStrategy) {
                      onSwitchStrategy("sieu_pham")
                    } else {
                      setStrategyTab(STRATEGY_TABS[0])
                    }
                    setQuickFilter("tao_lap")
                  } else {
                    setQuickFilter(isFilteringSurge ? "all" : "tao_lap")
                  }
                  setPage(1)
                }}
                className={`h-6 px-2 rounded-[4px] border font-mono text-[11px] font-medium transition-colors ${
                  !isTradingR2View && quickFilter === "tao_lap"
                    ? "border-ink bg-ink text-paper"
                    : "border-line bg-surface text-secondary hover:border-line-strong hover:text-ink"
                }`}
              >
                {!isTradingR2View && quickFilter === "tao_lap"
                  ? `Đang lọc ${allVolumeSurges.length} mã dưới bảng ✓`
                  : `Đưa cả ${allVolumeSurges.length} mã xuống bảng chi tiết ↓`}
              </button>
              {allVolumeSurges.length > 12 && (
                <button
                  type="button"
                  onClick={() => setExpandSurges((v) => !v)}
                  className="font-mono text-[11px] font-medium text-mineral hover:underline"
                >
                  {expandSurges ? "Thu gọn (12 mã)" : `Mở toàn bộ (${allVolumeSurges.length} mã)`}
                </button>
              )}
            </div>
          </div>

          {/* Khóa cứng chiều cao tối đa + grid cố định 6 cột để dù 100 mã cũng không bao giờ biến dạng layout */}
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 divide-x divide-y divide-line max-h-[264px] overflow-y-auto bg-surface overscroll-contain">
            {displayedSurges.map((item) => (
              <Link
                key={item.code}
                to={`/stock/${encodeURIComponent(item.code)}`}
                className="px-3.5 py-2.5 hover:bg-soft/60 transition-colors flex items-center justify-between gap-2 min-w-0"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[13px] font-semibold text-ink">
                      {item.code}
                    </span>
                    <span className="font-mono text-[10.5px] text-gain tnum">
                      +{item.changePct.toFixed(1)}%
                    </span>
                  </div>
                  <div className="text-[10.5px] text-muted truncate mt-0.5">
                    {formatSectorName(item.sector)}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-mono text-[12px] font-semibold text-gain tnum whitespace-nowrap">
                    +{(item.surge_pct_excl ?? item.average).toFixed(0)}% KL
                  </div>
                  <div className="font-mono text-[10.5px] text-secondary tnum mt-0.5 whitespace-nowrap">
                    {formatCompactVol(item.predict_vol)}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </Panel>
      )}

      <Panel flush>
        {/* Header: Editorial Tabs (hidden when parent controls strategy) + Inline Signal Summary + Custom Dropdown Filters */}
        {(!tradingLocked || !controlledStrategy) && (
        <div className="px-5 pt-3.5 pb-3 border-b border-line space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {!controlledStrategy && (
              <Tabs
                tabs={STRATEGY_TABS}
                active={strategyTab}
                onChange={(t) => {
                  setStrategyTab(t)
                  setPage(1)
                }}
              />
            )}

            {/* Inline Editorial Signal Counters */}
            {!tradingLocked && !isTradingR2View && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
              {(
                [
                  { key: "all", label: "Tổng mẫu", count: allItems.length },
                  { key: "mo_mua", label: "Mở mua", count: stats.moMuaCount },
                  { key: "tao_lap", label: "Đột biến KL", count: stats.taoLapCount },
                  { key: "ru_nen", label: "Rũ nến (10P)", count: stats.ruNenCount },
                  { key: "test_cung", label: "Test cung (10P)", count: stats.testCungCount },
                  { key: "dong_tien", label: "Dòng tiền", count: stats.dongTienCount },
                ] as const
              ).map((chip) => {
                const isActive = quickFilter === chip.key
                return (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={() => {
                      setQuickFilter(isActive && chip.key !== "all" ? "all" : chip.key)
                      setPage(1)
                    }}
                    className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[5px] border transition-colors ${
                      isActive
                        ? "border-ink bg-ink text-paper font-medium"
                        : "border-line bg-surface text-secondary hover:border-line-strong hover:text-ink"
                    }`}
                  >
                    <span>{chip.label}</span>
                    <span
                      className={`font-mono text-[11px] tnum ${
                        isActive ? "text-paper/85" : "text-ink font-semibold"
                      }`}
                    >
                      {chip.count}
                    </span>
                  </button>
                )
              })}
            </div>
            )}

            {isTradingR2View && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
              <button
                type="button"
                onClick={() => {
                  setTradingFilter("all")
                  setPage(1)
                }}
                className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[5px] border transition-colors ${
                  effectiveTradingFilter === "all"
                    ? "border-ink bg-ink text-paper font-medium"
                    : "border-line bg-surface text-secondary hover:border-line-strong hover:text-ink"
                }`}
              >
                <span>Đạt cổng Stage 2</span>
                <span
                  className={`font-mono text-[11px] tnum ${
                    effectiveTradingFilter === "all" ? "text-paper/85" : "text-ink font-semibold"
                  }`}
                >
                  {stats.tradingEligibleCount}
                </span>
              </button>
              {marketRegimeUp && (
                <button
                  type="button"
                  onClick={() => {
                    setTradingFilter(effectiveTradingFilter === "top5" ? "all" : "top5")
                    setPage(1)
                  }}
                  className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-[5px] border transition-colors ${
                    effectiveTradingFilter === "top5"
                      ? "border-mineral bg-mineral text-paper font-medium"
                      : "border-mineral/30 bg-teal/[0.06] text-mineral hover:border-mineral"
                  }`}
                >
                  <span>Đạt chuẩn OOS 20P</span>
                  <span
                    className={`font-mono text-[11px] tnum font-semibold ${
                      effectiveTradingFilter === "top5" ? "text-paper" : "text-mineral"
                    }`}
                  >
                    {stats.tradingTop5Count}
                  </span>
                </button>
              )}
            </div>
            )}
          </div>

          {/* Market Regime Banner for Tab Trading (VN-Index > MA50 mandatory gate) */}
          {isTradingR2View && (
            <div
              className={`rounded-[7px] border px-3.5 py-2.5 flex flex-wrap items-start justify-between gap-2 text-[11.5px] ${
                marketRegimeUp
                  ? "border-mineral/30 bg-teal/[0.06]"
                  : "border-line-strong bg-soft/80"
              }`}
            >
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2 font-mono text-[11.5px] font-semibold text-ink">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      marketRegimeUp ? "bg-teal" : "bg-muted"
                    }`}
                    aria-hidden
                  />
                  <span>
                    {marketRegimeUp
                      ? "VN-Index > MA50 · Chế độ Tích cực"
                      : data?.vsaStale
                        ? "Chờ đồng bộ EOD · Chế độ Phòng thủ"
                        : "VN-Index ≤ MA50 · Chế độ Phòng thủ"}
                  </span>
                  <span className="rounded-[4px] border border-line bg-surface px-1.5 py-0.5 text-[10px] font-medium text-secondary">
                    Mô hình R2 Dẫn dắt Nén nền · Khung 20 phiên
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed text-secondary">
                  {marketRegimeUp
                    ? "Top-5 cổ phiếu điểm R2 cao nhất đạt cổng kiểm định ngoài mẫu OOS 2026 (khung nắm giữ 20 phiên, vượt trội VN-Index +2.09%, Bonferroni p = 0.0002; alpha tương đối, không phải lướt sóng T+3)."
                    : data?.vsaStale
                      ? `Dữ liệu R2 hiện ở ngày ${data.vsaAsOf ?? "—"} (chưa đồng bộ phiên mới nhất) — tự động khóa nhãn Đạt chuẩn OOS 20P cho đến khi ETL cuối ngày hoàn tất.`
                      : "Thị trường chung dưới đường MA50 — tự động khóa nhãn Đạt chuẩn OOS 20P để hạn chế rủi ro bán bù cuối chu kỳ. Danh sách Stage 2 bên dưới chỉ phục vụ theo dõi."}
                </p>
              </div>
              <div className="font-mono text-[11px] text-secondary whitespace-nowrap tnum pt-0.5">
                {marketRegimeUp
                  ? `Mở tín hiệu Top-5 (${stats.tradingTop5Count}/${stats.tradingEligibleCount} mã)`
                  : `Khóa mở mua · Theo dõi ${stats.tradingEligibleCount} mã`}
              </div>
            </div>
          )}

          {/* Search & Custom Dropdowns Row */}
          {!tradingLocked && (
          <>
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value)
                  setPage(1)
                }}
                placeholder="Tìm mã hoặc tên doanh nghiệp…"
                className="h-8 w-56 rounded-[6px] border border-line bg-surface px-2.5 text-[12px] text-ink outline-none focus:border-mineral"
              />
              <CustomSelect
                value={effectiveSectorFilter}
                onChange={(v) => {
                  setSectorFilter(v)
                  setPage(1)
                }}
                options={sectorOptions}
                ariaLabel="Lọc theo ngành"
                className="w-52"
              />
              {!isTradingR2View && (
                <CustomSelect
                  value={quickFilter}
                  onChange={(v) => {
                    setQuickFilter(v)
                    setPage(1)
                  }}
                  options={signalOptionsWithCounts}
                  ariaLabel="Lọc theo tín hiệu VSA"
                  className="w-60"
                />
              )}
              {(effectiveSectorFilter || (!isTradingR2View && quickFilter !== "all") || (isTradingR2View && effectiveTradingFilter !== "all") || searchQuery) && (
                <button
                  type="button"
                  onClick={() => {
                    setSectorFilter("")
                    setQuickFilter("all")
                    setTradingFilter("all")
                    setSearchQuery("")
                    setPage(1)
                  }}
                  className="h-8 px-2.5 text-[11.5px] text-muted hover:text-ink transition-colors"
                >
                  Đặt lại bộ lọc
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 font-mono text-[11.5px] text-secondary tnum">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  isRealtimeActive ? "bg-gain pulse-subtle" : "bg-muted"
                }`}
              />
              <span>
                {isRealtimeActive ? "Trực tiếp HOSE" : `EOD ${data?.asOf ? String(data.asOf).slice(0, 10) : ""}`}
                {" · "}Hiển thị {pagedItems.length}/{filteredItems.length} mã
              </span>
            </div>
          </div>

          <p className="text-[11px] text-muted">
            {isTradingR2View
              ? `Cổng lọc Stage 2: GTGD TB 20P ≥ 3 tỷ VND, Giá > MA50 & MA200, tăng 5P < +8%, Vol < 1.8×MA10. Điểm R2 (0–100) = 25% Vị trí 60P + 25% Lực mua 20P + 25% Nén VCP (ATR5/20 thấp) + 25% Biến động thấp (ATR20 thấp)${data?.vsaStale ? ` · Dữ liệu ngày ${data.vsaAsOf ?? "—"}` : ""}.`
              : data?.vsaVersion === "v2"
                ? `VSA v2 (${data.signalTier === "validated" ? "Đã qua cổng OOS" : isQuietLeaderReady ? "Đặc điểm nến mô tả — Mở mua VSA tạm khóa; Tab Trading dùng mô hình R2 Dẫn dắt Nén nền (20P)" : "Đặc điểm nến mô tả — chưa qua cổng dự báo OOS; Mở mua và Điểm bắt đáy tạm khóa"}${data.vsaStale ? ` · VSA ngày ${data.vsaAsOf ?? "—"}` : ""}). `
                : "Lưu ý: Rũ nến / Test cung / Dòng tiền là bộ lọc mô tả mẫu hình nến theo quy tắc VSA, chưa xác nhận giá trị dự báo vượt trội ngoài mẫu. "}
            {!isTradingR2View &&
              (data?.buyforceMethod === "order_flow_42d"
                ? "Lực mua đang dùng tỷ lệ mua/bán chủ động thật từ sổ khớp lệnh DNSE (42 phiên, thang >100%)."
                : data?.orderFlowSideVerified === false
                  ? `Lực mua đang ước tính từ nến OHLC (đã tích lũy ${data?.orderFlowSessions ?? 0}/${data?.orderFlowRequiredSessions ?? 42} phiên DNSE · chờ xác minh chiều mua/bán).`
                  : `Lực mua đang ước tính từ nến OHLC (đã tích lũy ${data?.orderFlowSessions ?? 0}/${data?.orderFlowRequiredSessions ?? 42} phiên khớp lệnh chủ động DNSE).`)}
          </p>
          </>
          )}
        </div>
        )}

        {/* Table Body */}
        {loading && allItems.length === 0 ? (
          <div className="py-16 text-center text-[13px] text-muted">
            Đang tải dữ liệu định lượng VSA &amp; Dòng tiền…
          </div>
        ) : tradingLocked ? (
          <div className="px-6 py-14 text-center max-w-xl mx-auto space-y-3">
            <div className="inline-flex items-center gap-1.5 rounded-[5px] border border-line-strong bg-soft px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-wide text-secondary">
              Tạm khóa · Cổng kiểm định OOS
            </div>
            <h3 className="text-[15px] font-semibold text-ink">
              Danh mục Bắt đáy tạm khóa
            </h3>
            <p className="text-[12.5px] leading-relaxed text-secondary">
              Điểm bắt đáy cũ (bottom_score) có kỳ vọng âm trong kiểm định ngoài mẫu (OOS 2026) nên đã được tắt ở VSA v2, và chưa có tín hiệu thay thế nào vượt qua cổng kiểm định OOS.
            </p>
            <div className="pt-1">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  if (onSwitchStrategy) {
                    onSwitchStrategy("sieu_pham")
                  } else {
                    setStrategyTab(STRATEGY_TABS[0])
                  }
                  setPage(1)
                }}
              >
                Chuyển sang Siêu phẩm VSA
              </Button>
            </div>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="py-16 text-center text-[13px] text-muted px-6">
            {isTradingR2View && stats.tradingEligibleCount === 0
              ? "Chưa có cổ phiếu thanh khoản HOSE nào đạt đồng thời cổng Stage 2 (> MA50 & > MA200) và chống mua đuổi trong phiên hiện tại."
              : "Không có cổ phiếu nào khớp với tiêu chí lọc hiện tại."}
          </div>
        ) : strategy === "sieu_pham" ? (
          <div className="overflow-x-auto overscroll-x-contain rounded-b-[10px] bg-surface">
            <table className="w-full min-w-[960px] text-[12px] border-separate border-spacing-0">
              <thead className="bg-soft">
                <tr className="text-[10px] uppercase tracking-wider text-secondary whitespace-nowrap">
                  <th className="pl-4 pr-3 py-2.5 text-left font-semibold border-b border-line">Mã / Ngành</th>
                  <th className="px-2.5 py-2.5 text-left font-semibold border-b border-line">
                    <VsaHeaderTip
                      label={data?.buyforceMethod === "order_flow_42d" ? "Lực mua chủ động (42P)" : "Lực mua ước tính (OHLC)"}
                      title={
                        data?.buyforceMethod === "order_flow_42d"
                          ? "Lực mua chủ động thật từ sổ khớp lệnh DNSE (42 phiên)"
                          : "Lực mua ước tính từ nến OHLC (chờ đủ 42 phiên sổ lệnh)"
                      }
                      formula={
                        data?.buyforceMethod === "order_flow_42d"
                          ? "Σ Mua chủ động / Σ Bán chủ động × 100% (42P)"
                          : "70% BVC(10P) + 30% MFI(14)"
                      }
                      detail={
                        data?.buyforceMethod === "order_flow_42d"
                          ? "Tỷ lệ tổng khối lượng khớp mua chủ động chia tổng khối lượng khớp bán chủ động qua 42 phiên từ DNSE TradeExtra; giá trị > 100% thể hiện bên mua chủ động áp đảo."
                          : "Ước lượng áp lực mua từ vị trí đóng cửa trong nến ngày (Bulk Volume Classification) kết hợp MFI(14), thang 0–100%. Tự động chuyển sang sổ lệnh thật khi đủ 42 phiên."
                      }
                    />
                  </th>
                  <th className="px-2.5 py-2.5 text-center font-semibold border-b border-line">
                    <VsaHeaderTip
                      label="Rũ nến (% Rút)"
                      title="Rũ nến · Mẫu hình nến rút chân (10 phiên)"
                      formula="% Rút = (min(O, C) - L) / (H - L) ≥ 50%"
                      detail="Mô tả nến có bóng dưới dài quét đáy 5–10 phiên (biên độ ≥ 2.0%) và đóng cửa ≥ 60%. Chỉ là bộ lọc mô tả hình thái nến, chưa xác nhận hiệu lực dự báo."
                    />
                  </th>
                  <th className="px-2.5 py-2.5 text-center font-semibold border-b border-line">
                    <VsaHeaderTip
                      label="Test cung (% MA10)"
                      title="Test cung · Mẫu hình nến cạn thanh khoản (10 phiên)"
                      formula="% MA = Volume phiên test / MA10 ≤ 68%"
                      detail="Mô tả phiên biên độ hẹp (≤ 1.85%), bóng dưới ≥ 40%, đóng cửa ≥ 50% và khối lượng ≤ 68% MA10. Chỉ là đặc điểm nến mô tả, chưa xác nhận hiệu lực dự báo."
                    />
                  </th>
                  <th className="px-2.5 py-2.5 text-center font-semibold border-b border-line">
                    <VsaHeaderTip
                      label="Dòng tiền (Vol · MFI)"
                      title="Dòng tiền · Phiên tăng kèm đột biến KL (10 phiên)"
                      formula="Vol / MA10 ≥ 1.45x & Close ≥ 60%"
                      detail="Mô tả nến tăng (≥ 0.8%, đóng cửa ≥ 60% biên độ) kèm khối lượng ≥ 1.45 lần MA10 trong 10 phiên. Chỉ là bộ lọc mô tả nến, chưa xác nhận hiệu lực dự báo."
                    />
                  </th>
                  <th className="px-2.5 py-2.5 text-right font-semibold border-b border-line">Tiền áp đảo (20P)</th>
                  <th className="px-2.5 py-2.5 text-right font-semibold border-b border-line">KL mua tối đa</th>
                  <th className="px-2.5 py-2.5 text-center font-semibold border-b border-line">Trạng thái / Giá</th>
                  <th className="pl-2.5 pr-4 py-2.5 text-right font-semibold border-b border-line">KL khớp dự kiến</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {pagedItems.map((row, rowIdx) => (
                  <tr key={row.code} className="hover:bg-soft/45 transition-colors">
                    <td className="pl-4 pr-3 py-2.5 whitespace-nowrap">
                      <Link
                        to={`/stock/${encodeURIComponent(row.code)}`}
                        className="group inline-flex flex-col"
                      >
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[13px] font-semibold text-ink group-hover:underline">
                            {row.code}
                          </span>
                          <span
                            className={`font-mono text-[11px] tnum ${
                              row.changePct > 0
                                ? "text-gain"
                                : row.changePct < 0
                                  ? "text-loss"
                                  : "text-muted"
                            }`}
                          >
                            {row.changePct > 0 ? "+" : ""}
                            {row.changePct.toFixed(2)}%
                          </span>
                          <VsaConfluenceBar
                            ruNen={row.ru_nen}
                            testCung={row.test_cung}
                            dongTien={row.dong_tien}
                          />
                        </div>
                        <span className="text-[11px] text-muted truncate max-w-[150px]">
                          {formatSectorName(row.sector)}
                        </span>
                      </Link>
                    </td>
                    <td className="px-2.5 py-2.5">
                      <BuyforceCell value={row.avg_buyforce} method={row.buyforce_method} />
                    </td>
                    <td className="px-2.5 py-2.5 text-center whitespace-nowrap">
                      <VsaMetricCell
                        ok={row.ru_nen}
                        meta={row.ru_nen_meta}
                        fallbackLabel="Shakeout"
                        tone="teal"
                        kind="ru_nen"
                        placeBelow={rowIdx < 2}
                      />
                    </td>
                    <td className="px-2.5 py-2.5 text-center whitespace-nowrap">
                      <VsaMetricCell
                        ok={row.test_cung}
                        meta={row.test_cung_meta}
                        fallbackLabel="No Supply"
                        tone="mineral"
                        kind="test_cung"
                        placeBelow={rowIdx < 2}
                      />
                    </td>
                    <td className="px-2.5 py-2.5 text-center whitespace-nowrap">
                      <VsaMetricCell
                        ok={row.dong_tien}
                        meta={row.dong_tien_meta}
                        fallbackLabel="Active Flow"
                        tone="gain"
                        kind="dong_tien"
                        placeBelow={rowIdx < 2}
                      />
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono font-medium text-ink tnum whitespace-nowrap">
                      <span className={row.tien_ap_dao >= 55 ? "text-gain font-semibold" : "text-secondary"}>
                        {row.tien_ap_dao}%
                      </span>
                    </td>
                    <td className="px-2.5 py-2.5 text-right font-mono text-secondary tnum whitespace-nowrap">
                      {row.max_buy.toLocaleString("vi-VN")}
                    </td>
                    <td className="px-2.5 py-2.5 text-center whitespace-nowrap">
                      <ExpectedBuyBadge
                        moMua={row.mo_mua}
                        close={row.close}
                        indicatorsMissing={Boolean(row.indicators_missing)}
                      />
                    </td>
                    <td className="pl-2.5 pr-4 py-2.5 text-right whitespace-nowrap">
                      <ExpectedVolCell
                        vol={row.predict_vol}
                        trendUp={row.trend_up}
                        average={row.average}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : isTradingR2View ? (
          <div className="overflow-x-auto overscroll-x-contain rounded-b-[10px] bg-surface">
            <table className="w-full min-w-[920px] text-[12px] border-separate border-spacing-0">
              <thead className="bg-soft">
                <tr className="text-[10px] uppercase tracking-wider text-secondary whitespace-nowrap">
                  <th className="pl-4 pr-3 py-2.5 text-left font-semibold border-b border-line">Hạng · Mã / Ngành</th>
                  <th className="px-3 py-2.5 text-left font-semibold w-[16%] border-b border-line">
                    <VsaHeaderTip
                      label="Điểm R2 (0–100)"
                      title="R2 Quiet Leader · Xếp hạng Dẫn dắt Nén nền"
                      formula="25% pos_60d + 25% BF20 + 25% (−ATR5/20) + 25% (−ATR20)"
                      detail="Xếp hạng phân vị đồng trọng số 4 trụ cột trong nhóm cổ phiếu thanh khoản HOSE đạt Stage 2 (> MA50 & > MA200) và không tăng nóng (ret_5d < 8%, Vol < 1.8×MA10). Rank IC OOS 2026 (20P) = +0.1603 (p < 0.0001)."
                    />
                  </th>
                  <th className="px-3 py-2.5 text-right font-semibold border-b border-line">
                    <VsaHeaderTip
                      label="Vị trí 60P"
                      title="Vị trí giá trong biên độ 60 phiên"
                      formula="(Close − Low_60P) / (High_60P − Low_60P)"
                      detail="Đo sức mạnh xu hướng nền trên. Càng gần 100% càng thể hiện cổ phiếu giữ giá sát đỉnh 3 tháng."
                    />
                  </th>
                  <th className="px-3 py-2.5 text-left font-semibold w-[16%] border-b border-line">
                    <VsaHeaderTip
                      label="Lực mua 20P"
                      title="Áp lực mua tích lũy 20 phiên (trụ cột R2)"
                      formula="70% BVC(20P) + 30% MFI(14)"
                      detail="Ước lượng tỷ trọng khối lượng mua tích lũy qua 20 phiên từ nến OHLC kết hợp MFI(14), thang 0–100%."
                    />
                  </th>
                  <th className="px-3 py-2.5 text-right font-semibold border-b border-line">
                    <VsaHeaderTip
                      label="Nén VCP (ATR5/20)"
                      title="Tỷ số co hẹp biến động (Volatility Contraction)"
                      formula="ATR(5) / ATR(20)"
                      detail="Tỷ số càng thấp (< 0.85x) chứng tỏ biên độ dao động đang nén chặt trước sóng, giảm rủi ro mua đuổi tại mở cửa T+1."
                    />
                  </th>
                  <th className="px-3 py-2.5 text-right font-semibold border-b border-line">
                    <VsaHeaderTip
                      label="Biến động (ATR20)"
                      title="Biên độ thực trung bình 20 phiên"
                      formula="Mean(TrueRange / PrevClose, 20P)"
                      detail="Cổ phiếu biến động thấp và ổn định (Low-Volatility) có lợi suất điều chỉnh rủi ro vượt trội trên HOSE 2018–2026."
                    />
                  </th>
                  <th className="px-3 py-2.5 text-center font-semibold border-b border-line">Trạng thái 20P / Giá</th>
                  <th className="pl-2.5 pr-4 py-2.5 text-right font-semibold border-b border-line">KL khớp dự kiến</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {pagedItems.map((row) => {
                  const rank = tradingRankMap.get(row.code) ?? null
                  const isTop5 = rank !== null && rank <= 5
                  const isActiveTop5 = marketRegimeUp && Boolean(row.trading_top5_signal)
                  const isTight = row.atr5_to_atr20 != null && row.atr5_to_atr20 <= 0.85
                  return (
                    <tr key={row.code} className="hover:bg-soft/45 transition-colors">
                      <td className="pl-4 pr-3 py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-2.5">
                          <span
                            className={`inline-flex h-5 min-w-[24px] items-center justify-center rounded-[4px] px-1 font-mono text-[10.5px] font-semibold tnum ${
                              isActiveTop5
                                ? "bg-teal/15 text-mineral border border-mineral/25"
                                : !marketRegimeUp && isTop5
                                  ? "bg-soft text-ink border border-line-strong"
                                  : "bg-soft/60 text-muted"
                            }`}
                          >
                            #{rank ?? "—"}
                          </span>
                          <Link
                            to={`/stock/${encodeURIComponent(row.code)}`}
                            className="group inline-flex flex-col"
                          >
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-[13px] font-semibold text-ink group-hover:underline">
                                {row.code}
                              </span>
                              <span
                                className={`font-mono text-[11px] tnum ${
                                  row.changePct > 0
                                    ? "text-gain"
                                    : row.changePct < 0
                                      ? "text-loss"
                                      : "text-muted"
                                }`}
                              >
                                {row.changePct > 0 ? "+" : ""}
                                {row.changePct.toFixed(2)}%
                              </span>
                            </div>
                            <span className="text-[11px] text-muted truncate max-w-[155px]">
                              {formatSectorName(row.sector)}
                            </span>
                          </Link>
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <QuietLeaderScoreCell value={row.trading_score} />
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-[12px] tnum whitespace-nowrap">
                        {row.pos_60d != null && Number.isFinite(row.pos_60d) ? (
                          <span className={row.pos_60d >= 80 ? "text-mineral font-semibold" : "text-ink"}>
                            {row.pos_60d.toFixed(1)}%
                          </span>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5">
                        {row.buyforce_20d != null && Number.isFinite(row.buyforce_20d) ? (
                          <BuyforceCell
                            value={Math.round(row.buyforce_20d)}
                            method="ohlc_bvc_mfi_estimate"
                          />
                        ) : (
                          <span className="font-mono text-[11.5px] text-muted">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-[12px] tnum whitespace-nowrap">
                        {row.atr5_to_atr20 != null && Number.isFinite(row.atr5_to_atr20) ? (
                          <span className={isTight ? "text-teal font-semibold" : "text-secondary"}>
                            {row.atr5_to_atr20.toFixed(2)}x
                          </span>
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-[12px] text-secondary tnum whitespace-nowrap">
                        {row.atr_20 != null && Number.isFinite(row.atr_20) ? `${row.atr_20.toFixed(2)}%` : "—"}
                      </td>
                      <td className="px-3 py-2.5 text-center whitespace-nowrap">
                        <TradingStatusBadge
                          top5Signal={Boolean(row.trading_top5_signal)}
                          marketRegimeUp={marketRegimeUp}
                          close={row.close}
                        />
                      </td>
                      <td className="pl-2.5 pr-4 py-2.5 text-right whitespace-nowrap">
                        <ExpectedVolCell
                          vol={row.predict_vol}
                          trendUp={row.trend_up}
                          average={row.average}
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto overscroll-x-contain rounded-b-[10px] bg-surface">
            <table className="w-full min-w-[880px] text-[12px] border-separate border-spacing-0">
              <thead className="bg-soft">
                <tr className="text-[10px] uppercase tracking-wider text-secondary whitespace-nowrap">
                  <th className="px-5 py-2.5 text-left font-semibold border-b border-line">Mã / Ngành</th>
                  <th className="px-3 py-2.5 text-left font-semibold w-[20%] border-b border-line">
                    <VsaHeaderTip
                      label="Lực mua ước tính (OHLC)"
                      title="Lực mua ước tính từ nến OHLC (không phải sổ lệnh)"
                      formula="70% BVC(10P) + 30% MFI(14)"
                      detail="Ước lượng áp lực mua từ nến ngày OHLC kết hợp MFI(14), thang 0–100%."
                    />
                  </th>
                  <th className="px-3 py-2.5 text-center font-semibold border-b border-line">RSI (14) / MFI (14)</th>
                  <th className="px-3 py-2.5 text-center font-semibold border-b border-line">
                    <VsaHeaderTip
                      label="Tần suất nổ Vol"
                      title="Số phiên tăng kèm đột biến khối lượng (20P)"
                      formula="ret ≥ 1.5% & Vol ≥ 1.2×MA10"
                      detail="Số phiên tăng giá từ 1.5% trở lên kèm khối lượng vượt 1.2 lần MA10 trong 20 phiên gần nhất."
                    />
                  </th>
                  <th className="px-3 py-2.5 text-right font-semibold border-b border-line">
                    <VsaHeaderTip
                      label="Biên độ 20P"
                      title="Biên độ dao động giá 20 phiên"
                      formula="(High_20P − Low_20P) / Low_20P × 100%"
                      detail="Khoảng dao động đỉnh–đáy trong 20 phiên gần nhất; là độ biến động giá, không phải lợi nhuận kỳ vọng."
                    />
                  </th>
                  <th className="px-3 py-2.5 text-right font-semibold border-b border-line">KL mua tối đa</th>
                  <th className="px-3 py-2.5 text-center font-semibold border-b border-line">Trạng thái / Giá</th>
                  <th className="px-5 py-2.5 text-right font-semibold border-b border-line">KL khớp dự kiến</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {pagedItems.map((row) => (
                  <tr key={row.code} className="hover:bg-soft/45 transition-colors">
                    <td className="px-5 py-2.5">
                      <Link
                        to={`/stock/${encodeURIComponent(row.code)}`}
                        className="group inline-flex flex-col"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[13px] font-semibold text-ink group-hover:underline">
                            {row.code}
                          </span>
                          <span
                            className={`font-mono text-[11px] tnum ${
                              row.changePct > 0
                                ? "text-gain"
                                : row.changePct < 0
                                  ? "text-loss"
                                  : "text-muted"
                            }`}
                          >
                            {row.changePct > 0 ? "+" : ""}
                            {row.changePct.toFixed(2)}%
                          </span>
                        </div>
                        <span className="text-[11px] text-muted truncate max-w-[165px]">
                          {formatSectorName(row.sector)}
                        </span>
                      </Link>
                    </td>
                    <td className="px-3 py-2.5">
                      <BuyforceCell value={row.avg_buyforce} method={row.buyforce_method} />
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono text-[11.5px] text-secondary tnum">
                      RSI {row.rsi != null ? row.rsi.toFixed(1) : "—"} · MFI{" "}
                      {row.mfi != null ? row.mfi.toFixed(0) : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono text-[11.5px] text-secondary">
                      {row.freq || "—"}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-medium text-ink tnum">
                      {row.avg_profit ?? 0}%
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-secondary tnum">
                      {row.max_buy.toLocaleString("vi-VN")}
                    </td>
                    <td className="px-3 py-2.5 text-center">
                      <ExpectedBuyBadge
                        moMua={row.mo_mua}
                        close={row.close}
                        indicatorsMissing={Boolean(row.indicators_missing)}
                      />
                    </td>
                    <td className="px-5 py-2.5 text-right">
                      <ExpectedVolCell
                        vol={row.predict_vol}
                        trendUp={row.trend_up}
                        average={row.average}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
        {!tradingLocked && totalPages > 1 && (
          <div className="px-5 py-3 border-t border-line flex items-center justify-between text-[12px]">
            <span className="font-mono text-muted tnum">
              Trang {currentPage} / {totalPages} ({filteredItems.length} mã)
            </span>
            <div className="flex items-center gap-1.5">
              <Button
                variant="secondary"
                disabled={currentPage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                ← Trước
              </Button>
              <Button
                variant="secondary"
                disabled={currentPage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Tiếp →
              </Button>
            </div>
          </div>
        )}
      </Panel>
    </div>
  )
}

/**
 * Dải chẩn đoán VSA & Dòng tiền trên trang chi tiết cổ phiếu /stock/[symbol]
 */
export function StockVsaStrip({ item }: { item?: SuperStockItem | null }) {
  if (!item) return null
  return (
    <Panel flush className="mb-4">
      <div className="px-5 py-3.5 border-b border-line flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[13.5px] font-semibold text-ink">
            Chẩn đoán cấu trúc VSA & Dòng tiền ({item.code})
          </h3>
          <p className="text-[11.5px] text-muted">
            Mô tả cấu trúc nến 10–20 phiên (Lực mua ước tính OHLC, Rũ nến, Test cung ≤68% MA10, hạn mức 3.0% MA10) — bộ lọc mô tả, chưa kiểm chứng hiệu lực dự báo ngoài mẫu.
          </p>
        </div>
        <ExpectedBuyBadge
          moMua={item.mo_mua}
          close={item.close}
          indicatorsMissing={Boolean(item.indicators_missing)}
        />
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 divide-x divide-y lg:divide-y-0 divide-line text-[12px]">
        <div className="px-4 py-3">
          <div className="text-[10.5px] uppercase tracking-wide text-muted">
            {item.buyforce_method === "order_flow_42d" ? "Lực mua chủ động" : "Lực mua ước tính"}
          </div>
          <div className="mt-1.5">
            <BuyforceCell value={item.avg_buyforce} method={item.buyforce_method} />
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[10.5px] uppercase tracking-wide text-muted">Rũ nến (10P)</div>
          <div className="mt-1.5">
            {item.ru_nen ? (
              <VsaMetricCell ok={item.ru_nen} meta={item.ru_nen_meta} fallbackLabel="Đã rũ chân" tone="teal" kind="ru_nen" />
            ) : (
              <span className="font-mono text-[11.5px] text-muted">Chưa kích hoạt</span>
            )}
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[10.5px] uppercase tracking-wide text-muted">Test cung (10P)</div>
          <div className="mt-1.5">
            {item.test_cung ? (
              <VsaMetricCell ok={item.test_cung} meta={item.test_cung_meta} fallbackLabel="Cạn cung" tone="mineral" kind="test_cung" />
            ) : (
              <span className="font-mono text-[11.5px] text-muted">Chưa kích hoạt</span>
            )}
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[10.5px] uppercase tracking-wide text-muted">Dòng tiền</div>
          <div className="mt-1.5">
            {item.dong_tien ? (
              <VsaMetricCell ok={item.dong_tien} meta={item.dong_tien_meta} fallbackLabel="Tiền vào" tone="gain" kind="dong_tien" />
            ) : (
              <span className="font-mono text-[11.5px] text-muted">Trung tính</span>
            )}
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[10.5px] uppercase tracking-wide text-muted">Tiền áp đảo (20P)</div>
          <div className="mt-1 font-mono text-[15px] font-semibold text-ink tnum">
            {item.tien_ap_dao}%
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[10.5px] uppercase tracking-wide text-muted">KL mua tối đa</div>
          <div className="mt-1 font-mono text-[14px] font-medium text-ink tnum">
            {item.max_buy.toLocaleString("vi-VN")} CP
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[10.5px] uppercase tracking-wide text-muted">KL khớp dự kiến</div>
          <div className="mt-1">
            <ExpectedVolCell vol={item.predict_vol} trendUp={item.trend_up} average={item.average} />
          </div>
        </div>
      </div>
    </Panel>
  )
}
