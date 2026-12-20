"use client"

import React, { useEffect, useMemo, useRef, useState } from "react"
import { marketApi } from "@/lib/api"
import { TvIcon } from "../icons/tv-icons"
import { getIndicatorMetadata, TV_INDICATOR_LIST, TV_INDICATOR_REGISTRY } from "../indicators/registry"
import type {
  TvChartStyle,
  TvComparisonSeries,
  TvIndicatorId,
  TvIndicatorInstance,
  TvReplayState,
  TvTimeframe,
} from "../types"

const PINNED_TIMEFRAMES: TvTimeframe[] = ["1m", "5m", "15m", "1H", "4H", "1D", "1W", "1M"]
const MINIMAL_TIMEFRAMES: TvTimeframe[] = ["15m", "1H", "1D", "1W", "1M"]

const TIMEFRAME_GROUPS: {
  groupLabel: string
  items: { id: TvTimeframe; label: string; title: string }[]
}[] = [
  {
    groupLabel: "GIÂY",
    items: [
      { id: "1s", label: "1s", title: "1 Giây" },
      { id: "5s", label: "5s", title: "5 Giây" },
      { id: "15s", label: "15s", title: "15 Giây" },
      { id: "30s", label: "30s", title: "30 Giây" },
    ],
  },
  {
    groupLabel: "PHÚT",
    items: [
      { id: "1m", label: "1m", title: "1 Phút" },
      { id: "3m", label: "3m", title: "3 Phút" },
      { id: "5m", label: "5m", title: "5 Phút" },
      { id: "15m", label: "15m", title: "15 Phút" },
      { id: "30m", label: "30m", title: "30 Phút" },
      { id: "45m", label: "45m", title: "45 Phút" },
    ],
  },
  {
    groupLabel: "GIỜ",
    items: [
      { id: "1H", label: "1H", title: "1 Giờ" },
      { id: "2H", label: "2H", title: "2 Giờ" },
      { id: "3H", label: "3H", title: "3 Giờ" },
      { id: "4H", label: "4H", title: "4 Giờ" },
    ],
  },
  {
    groupLabel: "NGÀY · TUẦN · THÁNG",
    items: [
      { id: "1D", label: "1D", title: "1 Ngày" },
      { id: "1W", label: "1W", title: "1 Tuần" },
      { id: "1M", label: "1M", title: "1 Tháng" },
      { id: "3M", label: "3M", title: "3 Tháng" },
      { id: "6M", label: "6M", title: "6 Tháng" },
      { id: "12M", label: "12M", title: "12 Tháng" },
    ],
  },
]

const CHART_STYLES: {
  id: TvChartStyle
  label: string
  viLabel: string
  icon: string
  nonTimeBased?: boolean
}[] = [
  { id: "candles", label: "Candles", viLabel: "Biểu đồ Nến", icon: "style_candles" },
  {
    id: "hollow_candles",
    label: "Hollow Candles",
    viLabel: "Nến rỗng",
    icon: "style_hollow_candles",
  },
  {
    id: "volume_candles",
    label: "Volume Candles",
    viLabel: "Nến tỷ trọng Khối lượng",
    icon: "style_candles",
  },
  { id: "heikin_ashi", label: "Heikin Ashi", viLabel: "Nến Heikin Ashi", icon: "style_heikin_ashi" },
  { id: "bars", label: "Bars (OHLC)", viLabel: "Thanh giá OHLC", icon: "style_bars" },
  { id: "line", label: "Line", viLabel: "Đường giá", icon: "style_line" },
  { id: "area", label: "Area", viLabel: "Biểu đồ miền", icon: "style_area" },
  {
    id: "hlc_area",
    label: "HLC Area",
    viLabel: "Vùng Cao–Thấp–Đóng (HLC)",
    icon: "style_area",
  },
  { id: "baseline", label: "Baseline", viLabel: "Đường cơ sở", icon: "style_baseline" },
  { id: "columns", label: "Columns", viLabel: "Biểu đồ cột", icon: "style_columns" },
  {
    id: "high_low",
    label: "High-Low",
    viLabel: "Thanh Đỉnh–Đáy",
    icon: "style_columns",
  },
  {
    id: "renko",
    label: "Renko",
    viLabel: "Gạch biến động Renko",
    icon: "style_candles",
    nonTimeBased: true,
  },
  {
    id: "line_break",
    label: "Line Break",
    viLabel: "Đường phá vỡ 3 phiên",
    icon: "style_hollow_candles",
    nonTimeBased: true,
  },
  {
    id: "kagi",
    label: "Kagi",
    viLabel: "Đường đảo chiều Kagi",
    icon: "style_line",
    nonTimeBased: true,
  },
  {
    id: "point_and_figure",
    label: "Point & Figure",
    viLabel: "Điểm & Hình X/O",
    icon: "style_bars",
    nonTimeBased: true,
  },
  {
    id: "range",
    label: "Range",
    viLabel: "Thanh biên độ cố định",
    icon: "style_candles",
    nonTimeBased: true,
  },
]

const DEFAULT_FAVORITE_IDS: TvIndicatorId[] = [
  "VP_VISIBLE",
  "AUTO_FIB_RET",
  "PAT_ALL_CHART",
  "STRAT_SUPERTREND",
  "COM_SMC_LUXALGO",
  "SMA",
  "EMA",
  "BB",
  "ICHIMOKU",
  "RSI",
  "MACD",
]

const COMPARE_PRESETS = [
  { symbol: "VNINDEX", name: "Chỉ số VN-Index", color: "#3D5D6E" },
  { symbol: "VN30", name: "Chỉ số VN30", color: "#8A6829" },
  { symbol: "FPT", name: "CTCP FPT", color: "#C85A32" },
  { symbol: "SSI", name: "Chứng khoán SSI", color: "#7B4EA3" },
  { symbol: "VCB", name: "Vietcombank", color: "#1F8A68" },
  { symbol: "MBB", name: "MBBank", color: "#B83B5E" },
  { symbol: "HPG", name: "Tập đoàn Hòa Phát", color: "#2B6CB0" },
]

const POPULAR_VN_SYMBOLS = [
  { symbol: "HPG", name: "Tập đoàn Hòa Phát" },
  { symbol: "FPT", name: "CTCP FPT" },
  { symbol: "SSI", name: "Chứng khoán SSI" },
  { symbol: "VCB", name: "Ngân hàng Vietcombank" },
  { symbol: "MBB", name: "Ngân hàng Quân Đội" },
  { symbol: "TCB", name: "Ngân hàng Techcombank" },
  { symbol: "MWG", name: "Thế Giới Di Động" },
  { symbol: "VHM", name: "Vinhomes" },
  { symbol: "VIC", name: "Tập đoàn Vingroup" },
  { symbol: "STB", name: "Ngân hàng Sacombank" },
  { symbol: "ACB", name: "Ngân hàng Á Châu" },
  { symbol: "DGC", name: "Hóa chất Đức Giang" },
  { symbol: "GAS", name: "PV GAS" },
  { symbol: "VNM", name: "Vinamilk" },
  { symbol: "MSN", name: "Tập đoàn Masan" },
  { symbol: "GMD", name: "Gemadept" },
  { symbol: "VNINDEX", name: "Chỉ số VN-Index (HOSE)" },
  { symbol: "VN30", name: "Chỉ số VN30 (HOSE)" },
  { symbol: "HNXINDEX", name: "Chỉ số HNX-Index" },
]

const COMPARE_PALETTE = ["#3D5D6E", "#C85A32", "#1F8A68", "#8A6829", "#7B4EA3", "#0E7C9E"]

export interface TopHeaderToolbarProps {
  symbol: string
  timeframe: TvTimeframe
  chartStyle: TvChartStyle
  indicators: TvIndicatorInstance[]
  favoriteIds?: string[]
  comparisons: TvComparisonSeries[]
  replay: TvReplayState
  canUndo: boolean
  canRedo: boolean
  isFullscreen: boolean
  isDark: boolean
  hideSymbolSearch?: boolean
  minimalChrome?: boolean
  externalReplayMode?: boolean
  showDrawingTools?: boolean
  onToggleDrawingTools?: () => void
  onSymbolChange?: (sym: string) => void
  onTimeframeChange: (tf: TvTimeframe) => void
  onChartStyleChange: (style: TvChartStyle) => void
  onOpenIndicatorsModal: () => void
  onQuickToggleIndicator: (id: TvIndicatorId) => void
  onToggleComparison: (symbol: string, name: string, color: string) => void
  onToggleReplay: () => void
  onReplaySelectCut: () => void
  onReplayPlayPause: () => void
  onReplayStep: () => void
  onReplaySpeedChange: (ms: number) => void
  onUndo: () => void
  onRedo: () => void
  onOpenObjectTree: () => void
  onOpenSettings: () => void
  onToggleFullscreen: () => void
  onTakeSnapshot: () => void
}

export function TopHeaderToolbar({
  symbol,
  timeframe,
  chartStyle,
  indicators,
  favoriteIds,
  comparisons,
  replay,
  canUndo,
  canRedo,
  isFullscreen,
  hideSymbolSearch = false,
  minimalChrome = false,
  externalReplayMode = false,
  showDrawingTools = true,
  onToggleDrawingTools,
  onSymbolChange,
  onTimeframeChange,
  onChartStyleChange,
  onOpenIndicatorsModal,
  onQuickToggleIndicator,
  onToggleComparison,
  onToggleReplay,
  onUndo,
  onRedo,
  onOpenObjectTree,
  onOpenSettings,
  onToggleFullscreen,
  onTakeSnapshot,
}: TopHeaderToolbarProps) {
  const [styleMenuOpen, setStyleMenuOpen] = useState(false)
  const [compareMenuOpen, setCompareMenuOpen] = useState(false)
  const [compareQuery, setCompareQuery] = useState("")
  const [symMenuOpen, setSymMenuOpen] = useState(false)
  const [tfMenuOpen, setTfMenuOpen] = useState(false)
  const [favMenuOpen, setFavMenuOpen] = useState(false)
  const [symFilter, setSymFilter] = useState("")
  const [universeSymbols, setUniverseSymbols] = useState<{ symbol: string; name: string }[]>([])

  const styleRef = useRef<HTMLDivElement>(null)
  const compareRef = useRef<HTMLDivElement>(null)
  const symRef = useRef<HTMLDivElement>(null)
  const tfRef = useRef<HTMLDivElement>(null)
  const favRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if ((!symMenuOpen && !compareMenuOpen) || universeSymbols.length > 0) return
    let cancelled = false
    marketApi
      .snapshot()
      .then((snap) => {
        if (cancelled) return
        const rows = Array.isArray((snap as { stocks?: unknown })?.stocks)
          ? ((snap as { stocks: Array<{ symbol?: string; name?: string }> }).stocks ?? [])
          : []
        const bySym = new Map<string, string>()
        for (const p of POPULAR_VN_SYMBOLS) bySym.set(p.symbol, p.name)
        for (const r of rows) {
          const sym = String(r?.symbol ?? "").trim().toUpperCase()
          if (!sym) continue
          const nm = String(r?.name ?? "").trim()
          if (!bySym.has(sym) || nm) {
            bySym.set(sym, nm || bySym.get(sym) || sym)
          }
        }
        setUniverseSymbols(Array.from(bySym.entries()).map(([s, name]) => ({ symbol: s, name })))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [symMenuOpen, compareMenuOpen, universeSymbols.length])

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      const target = e.target as Node
      if (styleRef.current && !styleRef.current.contains(target)) setStyleMenuOpen(false)
      if (compareRef.current && !compareRef.current.contains(target)) setCompareMenuOpen(false)
      if (symRef.current && !symRef.current.contains(target)) setSymMenuOpen(false)
      if (tfRef.current && !tfRef.current.contains(target)) setTfMenuOpen(false)
      if (favRef.current && !favRef.current.contains(target)) setFavMenuOpen(false)
    }
    document.addEventListener("mousedown", handleOutside)
    return () => document.removeEventListener("mousedown", handleOutside)
  }, [])

  const currentStyleMeta = CHART_STYLES.find((s) => s.id === chartStyle) || CHART_STYLES[0]
  const visibleIndicatorCount = indicators.filter((i) => i.visible).length
  const filteredSymbols = useMemo(() => {
    const source = universeSymbols.length > 0 ? universeSymbols : POPULAR_VN_SYMBOLS
    const q = symFilter.trim()
    const qUp = q.toUpperCase()
    const qLow = q.toLowerCase()
    if (!q) return source.slice(0, 40)
    const startsWithMatches: { symbol: string; name: string }[] = []
    const otherMatches: { symbol: string; name: string }[] = []
    for (const s of source) {
      if (s.symbol.startsWith(qUp)) {
        startsWithMatches.push(s)
      } else if (s.symbol.includes(qUp) || s.name.toLowerCase().includes(qLow)) {
        otherMatches.push(s)
      }
    }
    return [...startsWithMatches, ...otherMatches].slice(0, 40)
  }, [universeSymbols, symFilter])

  const filteredCompareItems = useMemo(() => {
    const q = compareQuery.trim()
    if (!q) return COMPARE_PRESETS.filter((p) => p.symbol !== symbol)
    const qUp = q.toUpperCase()
    const qLow = q.toLowerCase()
    const source = universeSymbols.length > 0 ? universeSymbols : POPULAR_VN_SYMBOLS
    return source
      .filter((s) => s.symbol !== symbol && (s.symbol.includes(qUp) || s.name.toLowerCase().includes(qLow)))
      .slice(0, 12)
      .map((s, idx) => ({
        symbol: s.symbol,
        name: s.name,
        color: COMPARE_PALETTE[idx % COMPARE_PALETTE.length],
      }))
  }, [compareQuery, symbol, universeSymbols])

  const validFavProp = (favoriteIds ?? []).filter((id) => Boolean(TV_INDICATOR_REGISTRY[id]))
  const quickFavIds = validFavProp.length > 0 ? validFavProp : DEFAULT_FAVORITE_IDS
  const activePinnedTimeframes = minimalChrome ? MINIMAL_TIMEFRAMES : PINNED_TIMEFRAMES
  const isCustomTfActive = !activePinnedTimeframes.includes(timeframe)

  const popoverSurface =
    "border-[var(--color-line-strong)] bg-[var(--color-surface)] text-[var(--color-ink)]"

  return (
    <div className="@container flex h-[36px] shrink-0 flex-nowrap items-center justify-between gap-1 border-b border-[var(--color-line)] bg-[var(--color-surface)] px-2 text-[var(--color-ink)] select-none text-[12px] z-30">
      {/* LEFT SECTION */}
      <div className="flex min-w-0 flex-nowrap items-center gap-0.5">
        {/* 1. Symbol Search (or fixed blind ticker badge in External Replay mode) */}
        {externalReplayMode ? (
          <div className="inline-flex h-7 items-center gap-1.5 rounded-[5px] px-2 font-mono text-[12px] font-bold text-[var(--color-ink)] whitespace-nowrap">
            <span>{symbol}</span>
            <span className="rounded bg-[var(--color-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--color-muted)]">
              1D
            </span>
          </div>
        ) : (
          (!hideSymbolSearch || isFullscreen) && (
            <div ref={symRef} className="relative shrink-0">
              <button
                type="button"
                id="header-toolbar-symbol-search"
                onClick={() => setSymMenuOpen((v) => !v)}
                title="Tìm kiếm hoặc đổi mã cổ phiếu"
                className="inline-flex h-7 items-center gap-1.5 rounded-[5px] px-2 font-mono text-[12px] font-bold hover:bg-[var(--color-soft)] transition-colors whitespace-nowrap"
              >
                <TvIcon name="header-toolbar-quick-search" size={16} />
                <span>{symbol}</span>
              </button>

              {symMenuOpen && (
                <div className={`absolute left-0 top-full z-50 mt-1 w-[260px] rounded-[8px] border p-2 shadow-xl ${popoverSurface}`}>
                  <input
                    type="text"
                    value={symFilter}
                    onChange={(e) => setSymFilter(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && symFilter.trim()) {
                        e.preventDefault()
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return
                        onSymbolChange?.(symFilter.trim().toUpperCase())
                        setSymMenuOpen(false)
                        setSymFilter("")
                      }
                    }}
                    placeholder="Nhập mã CP (VD: HPG, FPT, VCB)..."
                    className="mb-1.5 h-7 w-full rounded-[5px] border border-[var(--color-line-strong)] bg-[var(--color-surface)] px-2 font-mono text-[11.5px] focus:border-[var(--color-ink)] focus:outline-none"
                    autoFocus
                  />
                  <div className="max-h-[220px] overflow-y-auto divide-y divide-[var(--color-line)]/50">
                    {filteredSymbols.map((item) => (
                      <button
                        key={item.symbol}
                        type="button"
                        onClick={() => {
                          onSymbolChange?.(item.symbol)
                          setSymMenuOpen(false)
                          setSymFilter("")
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-[5px] px-2 py-1.5 text-left hover:bg-[var(--color-soft)] transition-colors"
                      >
                        <span className="font-mono text-[12px] font-bold shrink-0">{item.symbol}</span>
                        <span className="truncate text-[11px] text-[var(--color-muted)]">{item.name}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )
        )}

        {/* 2. Compare Symbol & 3. Timeframes (Hidden in External Blind Replay Mode) */}
        {!externalReplayMode && (
          <>
        <div ref={compareRef} className="relative shrink-0">
          <button
            type="button"
            id="header-toolbar-compare"
            onClick={() => setCompareMenuOpen((v) => !v)}
            title="So sánh tương quan với VN-Index hoặc mã khác"
            className={`inline-flex h-7 items-center gap-1 rounded-[5px] px-1.5 text-[11.5px] font-medium transition-colors whitespace-nowrap ${
              comparisons.length > 0
                ? "bg-[var(--color-mineral)]/12 text-[var(--color-mineral)] font-semibold"
                : "text-[var(--color-ink-2)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)]"
            }`}
          >
            <TvIcon name="header-toolbar-compare" size={18} />
            <span className="hidden @[880px]:inline text-[11.5px]">So sánh</span>
            {comparisons.length > 0 && (
              <span className="font-mono text-[10.5px] font-bold">{comparisons.length}</span>
            )}
          </button>

          {compareMenuOpen && (
            <div className={`absolute left-0 top-full z-50 mt-1 w-[256px] rounded-[8px] border p-2 shadow-xl ${popoverSurface}`}>
              <div className="mb-1.5 px-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-muted)]">
                So sánh tương quan giá (%)
              </div>
              <input
                type="text"
                value={compareQuery}
                onChange={(e) => setCompareQuery(e.target.value)}
                placeholder="Tìm mã hoặc chỉ số (VNINDEX)..."
                className="mb-1.5 h-7 w-full rounded-[5px] border border-[var(--color-line-strong)] bg-[var(--color-surface)] px-2 font-mono text-[11.5px] focus:border-[var(--color-ink)] focus:outline-none"
              />
              <div className="max-h-[210px] overflow-y-auto space-y-0.5">
                {filteredCompareItems.map((preset) => {
                  const active = comparisons.some((c) => c.symbol === preset.symbol && c.visible)
                  return (
                    <button
                      key={preset.symbol}
                      type="button"
                      onClick={() => onToggleComparison(preset.symbol, preset.name, preset.color)}
                      className={`flex w-full items-center justify-between gap-2 rounded-[5px] px-2 py-1.5 text-left text-[11.5px] transition-colors ${
                        active ? "bg-[var(--color-soft)] font-semibold" : "hover:bg-[var(--color-soft)]/70"
                      }`}
                    >
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: preset.color }}
                        />
                        <span className="font-mono font-bold shrink-0">{preset.symbol}</span>
                        <span className="truncate text-[11px] text-[var(--color-muted)]">{preset.name}</span>
                      </span>
                      <span className="font-mono text-[11px] shrink-0">{active ? "✓" : "+"}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        <span className="mx-1 h-4 w-px shrink-0 bg-[var(--color-line)]" />

        {/* 3. Timeframes */}
        <div ref={tfRef} id="header-toolbar-intervals" className="relative flex shrink-0 items-center gap-0.5">
          <div className="hidden @[560px]:flex items-center gap-0.5">
            {activePinnedTimeframes.map((tfId) => {
              const active = timeframe === tfId
              return (
                <button
                  key={tfId}
                  type="button"
                  onClick={() => onTimeframeChange(tfId)}
                  className={`h-6.5 rounded-[5px] px-2 font-mono text-[11.5px] transition-colors whitespace-nowrap ${
                    active
                      ? minimalChrome
                        ? "bg-[var(--color-soft)] text-[var(--color-ink)] font-semibold"
                        : "bg-[var(--color-ink)] text-[var(--color-paper)] font-semibold"
                      : "font-medium text-[var(--color-muted)] hover:bg-[var(--color-soft)]/70 hover:text-[var(--color-ink)]"
                  }`}
                >
                  {tfId}
                </button>
              )
            })}
            {isCustomTfActive && (
              <span
                className={`h-6.5 inline-flex items-center rounded-[5px] px-2 font-mono text-[11.5px] font-semibold ${
                  minimalChrome
                    ? "bg-[var(--color-soft)] text-[var(--color-ink)]"
                    : "bg-[var(--color-ink)] text-[var(--color-paper)]"
                }`}
              >
                {timeframe}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setTfMenuOpen((v) => !v)}
            aria-label="Mở toàn bộ 20 khung thời gian"
            title="Chọn khung thời gian (1s → 12M)"
            className="inline-flex h-6.5 items-center gap-1 rounded-[5px] px-1.5 font-mono text-[11px] text-[var(--color-muted)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)] transition-colors"
          >
            <span className="@[560px]:hidden font-bold text-[var(--color-ink)]">{timeframe}</span>
            <span className="opacity-70">▾</span>
          </button>

          {tfMenuOpen && (
            <div className={`absolute left-0 top-full z-50 mt-1 w-[264px] max-h-[340px] overflow-y-auto rounded-[8px] border p-2 shadow-xl ${popoverSurface}`}>
              {TIMEFRAME_GROUPS.map((grp, gIdx) => (
                <div key={grp.groupLabel} className={gIdx > 0 ? "mt-2 pt-2 border-t border-[var(--color-line)]/70" : ""}>
                  <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-muted)]">
                    {grp.groupLabel}
                  </div>
                  <div className="grid grid-cols-2 gap-0.5">
                    {grp.items.map((tf) => (
                      <button
                        key={tf.id}
                        type="button"
                        onClick={() => {
                          onTimeframeChange(tf.id)
                          setTfMenuOpen(false)
                        }}
                        className={`flex items-center justify-between rounded-[5px] px-2 py-1 text-[11.5px] transition-colors whitespace-nowrap ${
                          timeframe === tf.id
                            ? "bg-[var(--color-ink)] text-[var(--color-paper)] font-semibold"
                            : "hover:bg-[var(--color-soft)]"
                        }`}
                      >
                        <span className="font-mono">{tf.label}</span>
                        <span
                          className={`text-[10.5px] ml-1 ${
                            timeframe === tf.id ? "text-[var(--color-paper)]/80" : "text-[var(--color-muted)]"
                          }`}
                        >
                          {tf.title}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
          </>
        )}

        <span className="mx-1 h-4 w-px shrink-0 bg-[var(--color-line)]" />

        {/* 4. Chart Styles Dropdown */}
        <div ref={styleRef} className="relative shrink-0">
          <button
            type="button"
            id="header-toolbar-chart-styles"
            onClick={() => setStyleMenuOpen((v) => !v)}
            title={`Kiểu biểu đồ: ${currentStyleMeta.viLabel}`}
            className="inline-flex h-7 items-center gap-1 rounded-[5px] px-1.5 text-[var(--color-ink-2)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)] transition-colors"
          >
            <TvIcon name={currentStyleMeta.icon} size={19} />
            {currentStyleMeta.nonTimeBased && (
              <span className="hidden lg:inline font-mono text-[10.5px] font-semibold text-[var(--color-mineral)]">
                {currentStyleMeta.label}
              </span>
            )}
          </button>

          {styleMenuOpen && (
            <div className={`absolute left-0 top-full z-50 mt-1 w-[245px] max-h-[360px] overflow-y-auto rounded-[8px] border p-1.5 shadow-xl ${popoverSurface}`}>
              <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-muted)]">
                Theo thời gian
              </div>
              {CHART_STYLES.filter((s) => !s.nonTimeBased).map((st) => {
                const active = st.id === chartStyle
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => {
                      onChartStyleChange(st.id)
                      setStyleMenuOpen(false)
                    }}
                    className={`flex w-full items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                      active
                        ? "bg-[var(--color-ink)] text-[var(--color-paper)] font-semibold"
                        : "hover:bg-[var(--color-soft)]"
                    }`}
                  >
                    <TvIcon name={st.icon} size={17} />
                    <span className="truncate">{st.viLabel}</span>
                  </button>
                )
              })}

              <div className="mt-1.5 pt-1.5 border-t border-[var(--color-line)]/70 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-muted)]">
                Phi thời gian (Biến động giá)
              </div>
              {CHART_STYLES.filter((s) => s.nonTimeBased).map((st) => {
                const active = st.id === chartStyle
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => {
                      onChartStyleChange(st.id)
                      setStyleMenuOpen(false)
                    }}
                    className={`flex w-full items-center gap-2 rounded-[5px] px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                      active
                        ? "bg-[var(--color-ink)] text-[var(--color-paper)] font-semibold"
                        : "hover:bg-[var(--color-soft)]"
                    }`}
                  >
                    <TvIcon name={st.icon} size={17} />
                    <span className="truncate">{st.viLabel}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <span className="mx-1 h-4 w-px shrink-0 bg-[var(--color-line)]" />

        {/* 5. Indicators Button + Split Arrow for ★ Favorites */}
        <div ref={favRef} id="header-toolbar-indicators" className="relative flex shrink-0 items-center">
          <button
            type="button"
            data-name="open-indicators-dialog"
            onClick={onOpenIndicatorsModal}
            className="inline-flex h-7 items-center gap-1.5 rounded-l-[5px] px-2 font-medium text-[var(--color-ink-2)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)] transition-colors whitespace-nowrap"
            title={`Mở thư viện Chỉ báo & Chiến lược (${TV_INDICATOR_LIST.length} công cụ)`}
          >
            <TvIcon name="header-toolbar-indicators" size={17} />
            <span className="hidden @[520px]:inline text-[11.5px]">Chỉ báo</span>
            {visibleIndicatorCount > 0 && (
              <span className="font-mono text-[10.5px] text-[var(--color-muted)]">
                ({visibleIndicatorCount})
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setFavMenuOpen((v) => !v)}
            aria-label="Bật/tắt nhanh các chỉ báo Yêu thích"
            title="Bật/tắt nhanh các chỉ báo Yêu thích (★)"
            className="inline-flex h-7 w-5 items-center justify-center rounded-r-[5px] text-[var(--color-muted)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)] text-[10px] transition-colors"
          >
            ▾
          </button>

          {favMenuOpen && (
            <div className={`absolute left-0 top-full z-50 mt-1 w-[290px] rounded-[8px] border p-1.5 shadow-xl ${popoverSurface}`}>
              <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-muted)]">
                ★ Chỉ báo & Chiến lược Yêu thích
              </div>
              <div className="max-h-[260px] overflow-y-auto space-y-0.5">
                {quickFavIds.map((favId) => {
                  const meta = getIndicatorMetadata(favId)
                  const isActive = indicators.some((ind) => ind.id === favId)
                  return (
                    <button
                      key={favId}
                      type="button"
                      onClick={() => onQuickToggleIndicator(favId)}
                      className={`flex w-full items-center justify-between rounded-[5px] px-2.5 py-1.5 text-left text-[12px] transition-colors ${
                        isActive
                          ? "bg-[var(--color-soft)] font-semibold text-[var(--color-ink)]"
                          : "hover:bg-[var(--color-soft)]/65"
                      }`}
                    >
                      <div className="min-w-0 pr-2 flex items-center gap-1.5">
                        <span className="text-[var(--color-gold)] text-[11px]">★</span>
                        <span className="truncate font-medium">{meta.name}</span>
                      </div>
                      <span className="font-mono text-[11px] text-[var(--color-muted)] shrink-0">
                        {isActive ? "✓ Bật" : "+"}
                      </span>
                    </button>
                  )
                })}
              </div>
              <div className="mt-1 pt-1 border-t border-[var(--color-line)]/70">
                <button
                  type="button"
                  onClick={() => {
                    setFavMenuOpen(false)
                    onOpenIndicatorsModal()
                  }}
                  className="w-full rounded-[5px] px-2.5 py-1.5 text-center text-[11.5px] font-semibold text-[var(--color-mineral)] hover:bg-[var(--color-soft)]"
                >
                  Xem toàn bộ thư viện ({TV_INDICATOR_LIST.length}) →
                </button>
              </div>
            </div>
          )}
        </div>

        {/* 6. Bar Replay Toggle (Hidden in minimal execution mode or external Replay Studio) */}
        {!externalReplayMode && (!minimalChrome || replay.active) && (
          <>
            <span className="mx-1 h-4 w-px shrink-0 bg-[var(--color-line)]" />
            <button
              type="button"
              id="header-toolbar-replay"
              onClick={onToggleReplay}
              title="Chế độ tua lại lịch sử nến (Replay)"
              className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-[5px] px-2 text-[12px] font-medium transition-colors whitespace-nowrap ${
                replay.active
                  ? "bg-[var(--color-ink)] text-[var(--color-paper)]"
                  : "text-[var(--color-ink-2)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)]"
              }`}
            >
              <TvIcon name="header-toolbar-replay" size={18} />
              <span className="hidden @[820px]:inline">Replay</span>
            </button>
          </>
        )}
      </div>

      {/* RIGHT SECTION: Drawing Toggle (Minimal Mode) + Tools + Settings + Fullscreen */}
      <div className="flex shrink-0 items-center gap-0.5 text-[var(--color-muted)]">
        {minimalChrome && onToggleDrawingTools && (
          <button
            type="button"
            onClick={onToggleDrawingTools}
            title={showDrawingTools ? "Ẩn thanh công cụ vẽ" : "Mở thanh công cụ vẽ kỹ thuật"}
            className={`inline-flex h-6.5 items-center gap-1 rounded-[5px] px-2 text-[11.5px] transition-colors whitespace-nowrap ${
              showDrawingTools
                ? "bg-[var(--color-soft)] text-[var(--color-ink)] font-semibold"
                : "text-[var(--color-muted)] hover:bg-[var(--color-soft)]/70 hover:text-[var(--color-ink)] font-medium"
            }`}
          >
            <TvIcon name="LineToolTrendLine" size={15} />
            <span>Vẽ</span>
          </button>
        )}

        {(!minimalChrome || showDrawingTools) && (
          <>
            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo}
              title="Hoàn tác nét vẽ (Ctrl+Z)"
              className="hidden @[480px]:inline-flex h-7 w-7 items-center justify-center rounded-[5px] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)] disabled:opacity-30 transition-colors"
            >
              <TvIcon name="header-toolbar-undo-redo" size={16} />
            </button>
            <button
              type="button"
              onClick={onRedo}
              disabled={!canRedo}
              title="Làm lại nét vẽ (Ctrl+Y)"
              className="hidden @[480px]:inline-flex h-7 w-7 items-center justify-center rounded-[5px] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)] disabled:opacity-30 transition-colors"
            >
              <TvIcon name="redo" size={16} />
            </button>
          </>
        )}

        {!minimalChrome && (
          <>
            <span className="hidden @[480px]:inline-block mx-0.5 h-4 w-px bg-[var(--color-line)]" />
            <button
              type="button"
              data-name="object_tree"
              onClick={onOpenObjectTree}
              title="Cây đối tượng & Cửa sổ dữ liệu"
              className="inline-flex h-7 w-7 items-center justify-center rounded-[5px] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)] transition-colors"
            >
              <TvIcon name="object_tree" size={18} />
            </button>
          </>
        )}

        <button
          type="button"
          id="header-toolbar-properties"
          onClick={onOpenSettings}
          title="Cài đặt hiển thị biểu đồ"
          className="inline-flex h-7 w-7 items-center justify-center rounded-[5px] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)] transition-colors"
        >
          <TvIcon name="header-toolbar-properties" size={17} />
        </button>

        <button
          type="button"
          id="header-toolbar-fullscreen"
          onClick={onToggleFullscreen}
          title={isFullscreen ? "Thoát toàn màn hình (Esc)" : "Toàn màn hình"}
          className={`inline-flex h-7 items-center justify-center gap-1 rounded-[5px] px-1.5 transition-colors ${
            isFullscreen
              ? "bg-[var(--color-ink)] text-[var(--color-paper)] font-semibold"
              : "w-7 px-0 hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)]"
          }`}
        >
          <TvIcon name="header-toolbar-fullscreen" size={17} />
          {isFullscreen && <span className="hidden @[640px]:inline text-[11px]">Thu nhỏ</span>}
        </button>

        {!minimalChrome && (
          <button
            type="button"
            id="header-toolbar-screenshot"
            onClick={onTakeSnapshot}
            title="Tải ảnh chụp biểu đồ PNG"
            className="inline-flex h-7 w-7 items-center justify-center rounded-[5px] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)] transition-colors"
          >
            <TvIcon name="header-toolbar-screenshot" size={17} />
          </button>
        )}
      </div>
    </div>
  )
}
