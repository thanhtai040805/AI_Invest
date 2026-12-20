"use client"

import { Suspense, useMemo, useState, type FormEvent } from "react"
import { useSearchParams } from "next/navigation"
import { Link } from "@/lib/router"
import { useAuth } from "@/lib/auth"
import {
  Button,
  CustomSelect,
  EmptyState,
  fmt,
  type SelectOption,
} from "@/components/ui"
import { marketApi, screenerApi } from "@/lib/api"
import { SuperStocksTable, type SuperStocksPayload } from "@/components/SuperStocksTable"
import { WatchlistPanel } from "@/components/WatchlistPanel"
import { useResource } from "@/lib/api/use-resource"
import { useRealtimeMarket } from "@/lib/use-realtime"
import {
  filterAndSortScreenerStocks,
  finiteScreenerNumber as finiteNumber,
  mergeRealtimeScreenerStocks,
  type ScreenerStock,
  type ScreenerUniversePayload,
} from "@/lib/screener-engine"
import {
  computeTradingSession,
} from "@/lib/trading-session"
import { hasAnyVsaSignal } from "@/lib/vsa-filter"
import {
  classifyVnTheme,
  formatSectorName,
  formatShortSectorName,
  getSectorColor,
} from "@/lib/sector-weights"

type NumericFilterKey =
  | "peMin"
  | "peMax"
  | "pbMin"
  | "pbMax"
  | "roeMin"
  | "roeMax"
  | "rsiMin"
  | "rsiMax"
  | "deMin"
  | "deMax"
  | "marketCapMin"
  | "marketCapMax"
  | "volumeMin"

type FilterDraft = Record<NumericFilterKey, string> & {
  sort: string
  sortDir: "asc" | "desc"
}

type ScreenerPreset = {
  id: string
  name: string
  filters: Record<string, unknown>
}

const SCREENER_PAGE_STEP = 50

const EMPTY_DRAFT: FilterDraft = {
  peMin: "",
  peMax: "",
  pbMin: "",
  pbMax: "",
  roeMin: "",
  roeMax: "",
  rsiMin: "",
  rsiMax: "",
  deMin: "",
  deMax: "",
  marketCapMin: "",
  marketCapMax: "",
  volumeMin: "",
  sort: "changePercent",
  sortDir: "desc",
}

const DEFAULT_SCREENER_FILTERS: Record<string, unknown> = {
  volumeMin: 100_000,
  sort: "changePercent",
  sortDir: "desc",
}

const RANGE_FIELDS: { label: string; min: NumericFilterKey; max: NumericFilterKey; unit?: string }[] = [
  { label: "P/E", min: "peMin", max: "peMax" },
  { label: "P/B", min: "pbMin", max: "pbMax" },
  { label: "ROE", min: "roeMin", max: "roeMax", unit: "%" },
  { label: "RSI (14)", min: "rsiMin", max: "rsiMax" },
  { label: "Nợ / Vốn", min: "deMin", max: "deMax" },
  { label: "Vốn hóa", min: "marketCapMin", max: "marketCapMax", unit: "nghìn tỷ" },
]

const QUICK_SCREENER_STRATEGIES: Array<{
  id: string
  label: string
  hint: string
  filters: Record<string, unknown>
}> = [
  {
    id: "all_liquid",
    label: "Thanh khoản HOSE",
    hint: "KL khớp ≥ 100.000 CP · Sắp xếp theo % biến động",
    filters: DEFAULT_SCREENER_FILTERS,
  },
  {
    id: "quality_value",
    label: "Giá trị Chất lượng",
    hint: "ROE ≥ 15% · P/E 1–14 · KL ≥ 100.000 CP",
    filters: { roeMin: 15, peMin: 1, peMax: 14, volumeMin: 100_000, sort: "roe", sortDir: "desc" },
  },
  {
    id: "liquid_leaders",
    label: "Dẫn dắt Thanh khoản",
    hint: "ROE ≥ 12% · KL ≥ 500.000 CP · Sắp xếp theo % tăng",
    filters: { roeMin: 12, volumeMin: 500_000, sort: "changePercent", sortDir: "desc" },
  },
  {
    id: "oversold_rsi",
    label: "Chiết khấu RSI thấp",
    hint: "RSI ≤ 35 · P/B ≤ 2.0 · KL ≥ 100.000 CP",
    filters: { rsiMax: 35, pbMax: 2, volumeMin: 100_000, sort: "pe", sortDir: "asc" },
  },
]

const BUILTIN_PRESET_LABELS_VI: Record<string, string> = {
  valuation: "Định giá hấp dẫn (P/E ≤ 15)",
  growth: "Tăng trưởng ROE cao (≥ 15%)",
  technical: "RSI vùng cân bằng (30–70)",
  dividend: "Cổ tức & Phòng thủ (P/E ≤ 12)",
  momentum: "Động lượng xu hướng (RSI ≥ 55)",
}

const SORT_OPTIONS: SelectOption[] = [
  { value: "changePercent", label: "Sắp theo: Biến động (%)" },
  { value: "roe", label: "Sắp theo: ROE (%)" },
  { value: "pe", label: "Sắp theo: P/E" },
  { value: "pb", label: "Sắp theo: P/B" },
  { value: "rsi", label: "Sắp theo: RSI (14)" },
  { value: "price", label: "Sắp theo: Giá" },
  { value: "volume", label: "Sắp theo: Khối lượng" },
  { value: "symbol", label: "Sắp theo: Mã CP" },
]

const SORT_LABELS_VI: Record<string, string> = {
  symbol: "Mã CP",
  price: "Giá",
  changePercent: "Biến động",
  pe: "P/E",
  pb: "P/B",
  roe: "ROE",
  rsi: "RSI (14)",
  volume: "Khối lượng",
}

function formatDateVi(isoDate?: string | null): string {
  if (!isoDate) return ""
  const parts = String(isoDate).slice(0, 10).split("-")
  if (parts.length !== 3) return String(isoDate).slice(0, 10)
  return `${parts[2]}/${parts[1]}/${parts[0]}`
}

const VI_METRIC_FORMATTERS = new Map<number, Intl.NumberFormat>()
const VI_DELTA_FORMATTER = new Intl.NumberFormat("vi-VN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})
const VI_INT_FORMATTER = new Intl.NumberFormat("vi-VN")
const SCREENER_THEME_CACHE = new Map<string, string>()

function getViMetricFormatter(digits: number): Intl.NumberFormat {
  let formatter = VI_METRIC_FORMATTERS.get(digits)
  if (!formatter) {
    formatter = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: digits })
    VI_METRIC_FORMATTERS.set(digits, formatter)
  }
  return formatter
}

function getCachedScreenerTheme(symbol: string, rawSector: string): string {
  const key = `${symbol}:${rawSector}`
  const hit = SCREENER_THEME_CACHE.get(key)
  if (hit !== undefined) return hit
  const resolved = classifyVnTheme(symbol, rawSector)
  SCREENER_THEME_CACHE.set(key, resolved)
  return resolved
}

function formatMetric(value: unknown, digits = 2, suffix = ""): string {
  const number = finiteNumber(value)
  return number === null ? "—" : getViMetricFormatter(digits).format(number) + suffix
}

function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = values.toSorted((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function errorText(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return error.message
  }
  return fallback
}

function draftFromFilters(filters: Record<string, unknown>): FilterDraft {
  const draft = { ...EMPTY_DRAFT }
  for (const key of Object.keys(EMPTY_DRAFT) as (keyof FilterDraft)[]) {
    if (key === "sort" || key === "sortDir") continue
    const value = finiteNumber(filters[key])
    if (value !== null) {
      draft[key] = key.startsWith("marketCap") ? String(value / 1_000_000_000_000) : String(value)
    }
  }
  if (typeof filters.sort === "string") draft.sort = filters.sort
  if (filters.sortDir === "asc" || filters.sortDir === "desc") draft.sortDir = filters.sortDir
  return draft
}

function buildFilters(draft: FilterDraft): { filters: Record<string, unknown>; error?: string } {
  const filters: Record<string, unknown> = {
    sort: draft.sort,
    sortDir: draft.sortDir,
  }
  for (const key of Object.keys(EMPTY_DRAFT) as (keyof FilterDraft)[]) {
    if (key === "sort" || key === "sortDir") continue
    const raw = draft[key].trim()
    if (!raw) continue
    const value = Number(raw)
    if (!Number.isFinite(value)) return { filters, error: "Các ngưỡng lọc phải là số hợp lệ." }
    filters[key] = key.startsWith("marketCap") ? value * 1_000_000_000_000 : value
  }

  for (const field of RANGE_FIELDS) {
    const min = finiteNumber(draft[field.min])
    const max = finiteNumber(draft[field.max])
    if (min !== null && max !== null && min > max) {
      return {
        filters,
        error: "Ngưỡng thấp nhất của " + field.label + " không thể lớn hơn ngưỡng cao nhất.",
      }
    }
  }

  return { filters }
}

function hasCriteria(filters: Record<string, unknown>): boolean {
  return Object.keys(filters).some((key) => key !== "sort" && key !== "sortDir")
}

function describeActiveCriteria(filters: Record<string, unknown>): string[] {
  const tokens: string[] = []
  for (const field of RANGE_FIELDS) {
    const rawMin = finiteNumber(filters[field.min])
    const rawMax = finiteNumber(filters[field.max])
    const min =
      rawMin !== null && field.min.startsWith("marketCap") ? rawMin / 1_000_000_000_000 : rawMin
    const max =
      rawMax !== null && field.max.startsWith("marketCap") ? rawMax / 1_000_000_000_000 : rawMax
    const u = field.unit ? (field.unit === "%" ? "%" : ` ${field.unit}`) : ""
    if (min !== null && max !== null) {
      tokens.push(`${field.label} ${min}–${max}${u}`)
    } else if (min !== null) {
      tokens.push(`${field.label} ≥ ${min}${u}`)
    } else if (max !== null) {
      tokens.push(`${field.label} ≤ ${max}${u}`)
    }
  }
  const volMin = finiteNumber(filters.volumeMin)
  if (volMin !== null) {
    tokens.push(`KL ≥ ${VI_INT_FORMATTER.format(volMin)}`)
  }
  return tokens
}

function resolveCompanyName(stock: ScreenerStock, symbol: string): string {
  const rawName = String(stock.name || "").trim()
  if (rawName && rawName.toUpperCase() !== symbol.toUpperCase()) {
    return rawName
  }
  return ""
}

function ScreenerDeltaChip({ value }: { value: number }) {
  const pos = value > 0
  const neg = value < 0
  return (
    <span
      className={`inline-flex items-center justify-center rounded-[4px] px-1.5 py-0.5 font-mono text-[11px] font-medium tnum leading-none ${
        pos
          ? "bg-gain/10 text-gain"
          : neg
            ? "bg-loss/10 text-loss"
            : "bg-soft text-secondary"
      }`}
    >
      {pos ? "+" : ""}
      {VI_DELTA_FORMATTER.format(value)}%
    </span>
  )
}

type DiscoveryMode = "sieu_pham" | "trading" | "screener" | "watchlist"

const DISCOVERY_MODES: Array<{ value: DiscoveryMode; label: string }> = [
  { value: "sieu_pham", label: "Siêu phẩm VSA" },
  { value: "trading", label: "Trading R2" },
  { value: "screener", label: "Đa tiêu chí" },
  { value: "watchlist", label: "Theo dõi" },
]

function DiscoveryWorkspace({
  initialMode,
  initialSector,
}: {
  initialMode: DiscoveryMode
  initialSector: string
}) {
  const [mode, setMode] = useState<DiscoveryMode>(initialMode)
  const [hasOpenedScreener, setHasOpenedScreener] = useState<boolean>(initialMode === "screener")
  const [activeStrategyId, setActiveStrategyId] = useState<string>("all_liquid")
  const [showFilterMatrix, setShowFilterMatrix] = useState<boolean>(false)
  const [showSaveDrawer, setShowSaveDrawer] = useState<boolean>(false)

  const [draft, setDraft] = useState<FilterDraft>(() => draftFromFilters(DEFAULT_SCREENER_FILTERS))
  const [activeFilters, setActiveFilters] = useState<Record<string, unknown>>(
    () => DEFAULT_SCREENER_FILTERS,
  )
  const [visibleLimit, setVisibleLimit] = useState<number>(SCREENER_PAGE_STEP)
  const [sortStatus, setSortStatus] = useState<string>("")
  const [savingPreset, setSavingPreset] = useState<boolean>(false)
  const [presetName, setPresetName] = useState<string>("")
  const [message, setMessage] = useState<string>("")

  const { snapshot: wsSnapshot, isLive: wsLive } = useRealtimeMarket(undefined, {
    tape: false,
    heatmap: false,
  })

  const superStocksResource = useResource<SuperStocksPayload | null>(
    async () => (await marketApi.superStocks()) as SuperStocksPayload | null,
    [],
  )

  const screenerUniverse = useResource<ScreenerUniversePayload | null>(
    async () =>
      hasOpenedScreener
        ? ((await screenerApi.universe()) as ScreenerUniversePayload | null)
        : null,
    [hasOpenedScreener],
  )

  const builtinPresets = useResource<ScreenerPreset[]>(
    async () =>
      hasOpenedScreener
        ? ((await screenerApi.presets().catch(() => [])) as ScreenerPreset[])
        : [],
    [hasOpenedScreener],
  )
  const { authed } = useAuth()
  const savedPresets = useResource<ScreenerPreset[]>(
    async () =>
      hasOpenedScreener && authed
        ? ((await screenerApi.myPresets().catch(() => [])) as ScreenerPreset[])
        : [],
    [hasOpenedScreener, authed],
  )

  const universeWithLive = useMemo(() => {
    const base = Array.isArray(screenerUniverse.data?.stocks) ? screenerUniverse.data!.stocks! : []
    return mergeRealtimeScreenerStocks(base, wsSnapshot?.stocks)
  }, [screenerUniverse.data, wsSnapshot?.stocks])

  const filteredScreenerStocks = useMemo(
    () => filterAndSortScreenerStocks(universeWithLive, activeFilters),
    [universeWithLive, activeFilters],
  )

  const visibleScreenerStocks = useMemo(
    () => filteredScreenerStocks.slice(0, visibleLimit),
    [filteredScreenerStocks, visibleLimit],
  )

  const screenerReady = Boolean(screenerUniverse.data && Array.isArray(screenerUniverse.data.stocks))
  const results = useMemo(
    () =>
      screenerReady
        ? {
            stocks: visibleScreenerStocks,
            total: filteredScreenerStocks.length,
            allMatched: filteredScreenerStocks,
          }
        : null,
    [screenerReady, visibleScreenerStocks, filteredScreenerStocks],
  )

  const loading = screenerUniverse.loading && !screenerReady
  const screenerError =
    screenerUniverse.data?.error ||
    (screenerUniverse.error ? errorText(screenerUniverse.error, "Không thể tải dữ liệu sàng lọc.") : "")

  const applyLocalScreener = (filters: Record<string, unknown>, announceSort?: string) => {
    setMessage("")
    setActiveFilters(filters)
    setVisibleLimit(SCREENER_PAGE_STEP)
    if (announceSort) setSortStatus(announceSort)
  }

  const handleModeChange = (next: DiscoveryMode) => {
    setMode(next)
    if (next === "screener") {
      setHasOpenedScreener(true)
    }
  }

  const applyDraft = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const built = buildFilters(draft)
    if (built.error) {
      setMessage(built.error)
      return
    }
    setActiveStrategyId("custom")
    applyLocalScreener(built.filters)
  }

  const resetToDefaultLiquid = () => {
    setActiveStrategyId("all_liquid")
    setDraft(draftFromFilters(DEFAULT_SCREENER_FILTERS))
    applyLocalScreener(DEFAULT_SCREENER_FILTERS)
  }

  const clearFieldGroup = (keys: NumericFilterKey[]) => {
    const nextDraft = { ...draft }
    for (const k of keys) nextDraft[k] = ""
    setDraft(nextDraft)
    const built = buildFilters(nextDraft)
    if (!built.error) {
      setActiveStrategyId("custom")
      applyLocalScreener(built.filters)
    }
  }

  const applyStrategy = (strategyId: string, filters: Record<string, unknown>) => {
    setActiveStrategyId(strategyId)
    setDraft(draftFromFilters(filters))
    applyLocalScreener(filters)
  }

  const updateSortLive = (nextSort: string, nextDir: "asc" | "desc") => {
    const nextDraft = { ...draft, sort: nextSort, sortDir: nextDir }
    setDraft(nextDraft)
    const built = buildFilters(nextDraft)
    if (!built.error) {
      const label = SORT_LABELS_VI[nextSort] || nextSort
      const dirLabel = nextDir === "asc" ? "tăng dần" : "giảm dần"
      applyLocalScreener(built.filters, `Đang sắp xếp theo ${label}, ${dirLabel}`)
    }
  }

  const toggleColumnSort = (columnKey: string) => {
    const isSame = draft.sort === columnKey
    const defaultDir: "asc" | "desc" =
      columnKey === "symbol" || columnKey === "pe" || columnKey === "pb" ? "asc" : "desc"
    const nextDir: "asc" | "desc" = isSame
      ? draft.sortDir === "desc"
        ? "asc"
        : "desc"
      : defaultDir
    updateSortLive(columnKey, nextDir)
  }

  const loadMore = () => {
    if (!results || results.stocks.length >= results.total) return
    setVisibleLimit((current) => current + SCREENER_PAGE_STEP)
  }

  const loadPreset = (value: string) => {
    const [kind, id] = value.split(":", 2)
    const list = kind === "saved" ? savedPresets.data : builtinPresets.data
    const preset = list?.find((item) => item.id === id)
    if (!preset) return
    const filters = Object.fromEntries(
      Object.entries(preset.filters || {}).filter(([key]) => key !== "exchange"),
    )
    setActiveStrategyId("custom")
    setDraft(draftFromFilters(filters))
    applyLocalScreener(filters)
  }

  const savePreset = async () => {
    const name = presetName.trim()
    if (!name) {
      setMessage("Nhập tên cho bộ lọc cần lưu.")
      return
    }
    const built = buildFilters(draft)
    if (built.error) {
      setMessage(built.error)
      return
    }
    if (!hasCriteria(built.filters)) {
      setMessage("Hãy chọn ít nhất một tiêu chí trước khi lưu bộ lọc.")
      return
    }

    setSavingPreset(true)
    setMessage("")
    try {
      await screenerApi.savePreset(name, built.filters)
      setPresetName("")
      setShowSaveDrawer(false)
      await savedPresets.reload()
      setMessage("Đã lưu bộ lọc cá nhân.")
    } catch (error) {
      setMessage(errorText(error, "Không thể lưu bộ lọc."))
    } finally {
      setSavingPreset(false)
    }
  }

  const presetValue = (kind: "builtin" | "saved", id: string) => kind + ":" + id
  const presetOptions: SelectOption[] = [
    ...(builtinPresets.data?.map(
      (preset): SelectOption => ({
        value: presetValue("builtin", preset.id),
        label: BUILTIN_PRESET_LABELS_VI[preset.id] || preset.name,
        group: "Mẫu định lượng",
      }),
    ) ?? []),
    ...(savedPresets.data?.map(
      (preset): SelectOption => ({
        value: presetValue("saved", preset.id),
        label: preset.name,
        group: "Bộ lọc đã lưu",
      }),
    ) ?? []),
  ]

  const activeTokens = describeActiveCriteria(activeFilters)

  const headerMetrics = useMemo(() => {
    const items = superStocksResource.data?.items ?? []
    const isVsaMoMuaLocked =
      superStocksResource.data?.vsaVersion === "v2" &&
      superStocksResource.data?.signalTier !== "validated"
    const vsaHits = items.filter((i) => hasAnyVsaSignal(i, isVsaMoMuaLocked)).length
    const stage2Items = items
      .filter((i) => i.trading_score != null && Number.isFinite(i.trading_score))
      .sort((a, b) => (b.trading_score ?? -1) - (a.trading_score ?? -1))
    const topR2 = stage2Items[0] ?? null
    const stocks = results?.allMatched ?? []
    const peVals = stocks
      .map((s) => finiteNumber(s.pe))
      .filter((v): v is number => v !== null && v > 0 && v < 150)
    const roeVals = stocks
      .map((s) => finiteNumber(s.roe))
      .filter((v): v is number => v !== null)
    return {
      totalVsa: items.length,
      vsaHits,
      stage2Count: stage2Items.length,
      topR2,
      marketRegimeUp: Boolean(superStocksResource.data?.marketRegimeUp),
      medianPe: computeMedian(peVals),
      medianRoe: computeMedian(roeVals),
    }
  }, [superStocksResource.data, results])

  const fetching = mode === "screener" ? screenerUniverse.fetching : superStocksResource.fetching
  const isScreenerRealtimeActive = Boolean(
    (wsLive || screenerUniverse.data?.quoteSource === "redis-dnse-live") &&
      computeTradingSession().isTradingSession,
  )

  return (
    <div className="relative w-full min-h-[calc(100dvh-48px)] bg-surface flex flex-col">
      {fetching && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 inset-x-0 h-[1.5px] z-20 overflow-hidden bg-mineral/15"
        >
          <span className="skeleton-shimmer" />
        </div>
      )}

      {/* Unified Edge-to-Edge Workspace Bar (48px — Zero Boxes, Zero Serif, Zero Decorative Sticks) */}
      <header className="px-5 min-h-[48px] border-b border-line bg-surface flex flex-wrap items-center justify-between gap-x-4 gap-y-1 shrink-0">
        <div className="flex items-center gap-4 min-w-0">
          <h1 className="text-[14.5px] font-semibold tracking-[-0.015em] text-ink whitespace-nowrap">
            Bộ lọc HOSE
          </h1>
          <span className="h-4 w-px bg-line shrink-0" aria-hidden="true" />
          <div className="flex items-center gap-4" role="tablist" aria-label="Chế độ bộ lọc">
            {DISCOVERY_MODES.map((opt) => {
              const active = mode === opt.value
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleModeChange(opt.value)}
                  className={`relative h-12 inline-flex items-center border-b-2 -mb-px text-[12.5px] transition-colors whitespace-nowrap ${
                    active
                      ? "border-ink text-ink font-semibold"
                      : "border-transparent text-secondary hover:text-ink font-medium"
                  }`}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
        </div>

        {/* Quiet Inline Mode Telemetry (No Floating KPI Boxes!) */}
        <div className="hidden md:flex items-center gap-4 text-[12px] text-secondary py-1.5">
          {mode === "sieu_pham" && headerMetrics.totalVsa > 0 && (
            <>
              <span>
                Vũ trụ <strong className="font-mono text-ink tnum">{headerMetrics.totalVsa}</strong> mã
              </span>
              <span className="h-3.5 w-px bg-line" aria-hidden="true" />
              <span>
                Tín hiệu VSA <strong className="font-mono text-ink tnum">{headerMetrics.vsaHits}</strong>
              </span>
              <span className="h-3.5 w-px bg-line" aria-hidden="true" />
              <span>
                Stage 2 <strong className="font-mono text-ink tnum">{headerMetrics.stage2Count}</strong>
              </span>
            </>
          )}

          {mode === "trading" && headerMetrics.stage2Count > 0 && (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    headerMetrics.marketRegimeUp ? "bg-gain" : "bg-muted"
                  }`}
                />
                <strong className="text-ink font-medium">
                  {headerMetrics.marketRegimeUp ? "Tích cực" : "Phòng thủ"}
                </strong>
              </span>
              {headerMetrics.topR2 && (
                <>
                  <span className="h-3.5 w-px bg-line" aria-hidden="true" />
                  <Link
                    to={`/stock/${encodeURIComponent(headerMetrics.topR2.code)}`}
                    className="inline-flex items-center gap-1.5 hover:underline"
                  >
                    <span className="text-muted">Dẫn đầu R2</span>
                    <strong className="font-mono text-ink">{headerMetrics.topR2.code}</strong>
                    <span className="font-mono text-teal font-semibold tnum">
                      {headerMetrics.topR2.trading_score?.toFixed(1)}
                    </span>
                  </Link>
                </>
              )}
            </>
          )}

          {mode === "screener" && results && (
            <>
              <span>
                Khớp <strong className="font-mono text-ink tnum">{results.total.toLocaleString("vi-VN")}</strong> mã
              </span>
              {headerMetrics.medianPe !== null && (
                <>
                  <span className="h-3.5 w-px bg-line" aria-hidden="true" />
                  <span>
                    P/E trung vị{" "}
                    <strong className="font-mono text-ink tnum">
                      {formatMetric(headerMetrics.medianPe, 2, "x")}
                    </strong>
                  </span>
                </>
              )}
              {headerMetrics.medianRoe !== null && (
                <>
                  <span className="h-3.5 w-px bg-line" aria-hidden="true" />
                  <span>
                    ROE trung vị{" "}
                    <strong className="font-mono text-teal tnum">
                      {formatMetric(headerMetrics.medianRoe, 1, "%")}
                    </strong>
                  </span>
                </>
              )}
            </>
          )}
        </div>
      </header>

      {/* Main Edge-to-Edge Body */}
      {mode === "watchlist" ? (
        <WatchlistPanel />
      ) : mode !== "screener" ? (
        superStocksResource.error && !superStocksResource.data ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-16 space-y-3">
            <div className="text-[13.5px] text-loss">
              {superStocksResource.error.message || "Không tải được dữ liệu bộ lọc VSA."}
            </div>
            <Button size="sm" onClick={() => void superStocksResource.reload()}>
              Thử lại
            </Button>
          </div>
        ) : (
          <SuperStocksTable
            key={`${mode}:${initialSector}`}
            data={superStocksResource.data}
            loading={superStocksResource.loading}
            initialSector={initialSector}
            controlledStrategy={mode}
            onSwitchStrategy={(next) => handleModeChange(next)}
          />
        )
      ) : (
        <div key="screener" className="flex-1 min-h-0 flex flex-col bg-surface">
          {/* Flat Frameless Screener Sub-Toolbar (44px) */}
          <div className="px-5 min-h-[44px] border-b border-line/80 bg-surface flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 shrink-0">
            <div
              className="flex flex-wrap items-center gap-1 py-1.5"
              role="tablist"
              aria-label="Chiến lược sàng lọc nhanh"
            >
              {QUICK_SCREENER_STRATEGIES.map((strategy) => {
                const isActive = activeStrategyId === strategy.id
                return (
                  <button
                    key={strategy.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    title={strategy.hint}
                    onClick={() => applyStrategy(strategy.id, strategy.filters)}
                    className={`h-7 px-2.5 rounded-[6px] border inline-flex items-center text-[12px] transition-colors whitespace-nowrap ${
                      isActive
                        ? "pill-active-tone font-medium"
                        : "border-transparent text-secondary hover:bg-soft hover:text-ink"
                    }`}
                  >
                    {strategy.label}
                  </button>
                )
              })}
              {activeStrategyId === "custom" && (
                <span className="h-7 px-2.5 rounded-[6px] inline-flex items-center bg-teal/10 text-[12px] font-medium text-teal whitespace-nowrap">
                  Tùy chỉnh ({activeTokens.length})
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 py-1.5">
              {presetOptions.length > 0 && (
                <CustomSelect
                  value=""
                  placeholder="Mẫu lưu sẵn…"
                  ariaLabel="Chọn mẫu bộ lọc lưu sẵn"
                  align="right"
                  onChange={(val) => {
                    if (val) loadPreset(val)
                  }}
                  options={presetOptions}
                  className="w-44"
                />
              )}

              <CustomSelect
                value={draft.sort}
                onChange={(val) => updateSortLive(val, draft.sortDir)}
                options={SORT_OPTIONS}
                ariaLabel="Sắp xếp theo"
                align="right"
                className="w-48"
              />

              <button
                type="button"
                aria-label={
                  draft.sortDir === "desc"
                    ? "Đang sắp giảm dần — bấm để tăng dần"
                    : "Đang sắp tăng dần — bấm để giảm dần"
                }
                title={draft.sortDir === "desc" ? "Thứ tự: Giảm dần" : "Thứ tự: Tăng dần"}
                onClick={() =>
                  updateSortLive(draft.sort, draft.sortDir === "desc" ? "asc" : "desc")
                }
                className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] border border-line bg-surface font-mono text-[12px] text-ink hover:border-line-strong hover:bg-soft transition-colors"
              >
                {draft.sortDir === "desc" ? "↓" : "↑"}
              </button>

              <button
                type="button"
                aria-expanded={showFilterMatrix}
                onClick={() => setShowFilterMatrix((v) => !v)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-[6px] border px-2.5 text-[12px] font-medium transition-colors whitespace-nowrap ${
                  showFilterMatrix
                    ? "pill-active-tone"
                    : "border-line bg-surface text-ink hover:border-line-strong hover:bg-soft"
                }`}
              >
                <span>Ngưỡng chi tiết</span>
                {activeTokens.length > 0 && (
                  <span
                    className={`font-mono text-[11px] tnum ${
                      showFilterMatrix ? "opacity-80" : "text-teal font-semibold"
                    }`}
                  >
                    · {activeTokens.length}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Full-Bleed Smoothly Expanding 7-Column Inline Parameter Bar (0.00px Alignment Drift) */}
          <div className="admin-inline-expand shrink-0" data-open={showFilterMatrix ? "true" : "false"}>
            <div>
              <form onSubmit={applyDraft} className="border-b border-line bg-paper/50">
                <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 divide-x divide-y xl:divide-y-0 divide-line items-stretch">
                  {RANGE_FIELDS.map((field) => {
                    const isFilled = Boolean(draft[field.min].trim() || draft[field.max].trim())
                    return (
                      <div
                        key={field.min}
                        role="group"
                        aria-label={field.label}
                        className={`px-3.5 py-2.5 min-w-0 flex flex-col justify-between transition-colors ${
                          isFilled ? "bg-teal/[0.04]" : ""
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 h-4">
                          <span
                            className={`text-[10.5px] font-semibold uppercase tracking-[0.06em] truncate ${
                              isFilled ? "text-teal" : "text-muted"
                            }`}
                          >
                            {field.label}
                            {field.unit ? (
                              <span className="normal-case tracking-normal font-normal">
                                {" "}
                                ({field.unit})
                              </span>
                            ) : (
                              ""
                            )}
                          </span>
                          {isFilled && (
                            <button
                              type="button"
                              aria-label={`Xóa ngưỡng ${field.label}`}
                              onClick={() => clearFieldGroup([field.min, field.max])}
                              className="text-[11px] text-muted hover:text-ink leading-none px-0.5"
                            >
                              ×
                            </button>
                          )}
                        </div>
                        <div className="mt-1.5 flex items-center gap-1.5">
                          <input
                            type="number"
                            step="any"
                            inputMode="decimal"
                            aria-label={field.label + " thấp nhất"}
                            placeholder="Từ"
                            value={draft[field.min]}
                            onChange={(event) =>
                              setDraft((current) => ({
                                ...current,
                                [field.min]: event.target.value,
                              }))
                            }
                            className={`h-7 w-full min-w-0 rounded-[4px] border bg-surface px-2 font-mono text-[12px] text-ink outline-none focus:border-ink placeholder:font-sans placeholder:text-muted/65 tnum ${
                              draft[field.min].trim() ? "border-teal/55" : "border-line"
                            }`}
                          />
                          <span className="text-muted text-[11px] select-none">–</span>
                          <input
                            type="number"
                            step="any"
                            inputMode="decimal"
                            aria-label={field.label + " cao nhất"}
                            placeholder="Đến"
                            value={draft[field.max]}
                            onChange={(event) =>
                              setDraft((current) => ({
                                ...current,
                                [field.max]: event.target.value,
                              }))
                            }
                            className={`h-7 w-full min-w-0 rounded-[4px] border bg-surface px-2 font-mono text-[12px] text-ink outline-none focus:border-ink placeholder:font-sans placeholder:text-muted/65 tnum ${
                              draft[field.max].trim() ? "border-teal/55" : "border-line"
                            }`}
                          />
                        </div>
                      </div>
                    )
                  })}

                  <div
                    role="group"
                    aria-label="KL tối thiểu (CP)"
                    className={`px-3.5 py-2.5 min-w-0 col-span-2 sm:col-span-2 xl:col-span-1 flex flex-col justify-between transition-colors ${
                      draft.volumeMin.trim() ? "bg-teal/[0.04]" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 h-4">
                      <label
                        htmlFor="screener-vol-min"
                        className={`text-[10.5px] font-semibold uppercase tracking-[0.06em] truncate ${
                          draft.volumeMin.trim() ? "text-teal" : "text-muted"
                        }`}
                      >
                        KL tối thiểu (CP)
                      </label>
                      {draft.volumeMin.trim() && (
                        <button
                          type="button"
                          aria-label="Xóa ngưỡng khối lượng"
                          onClick={() => clearFieldGroup(["volumeMin"])}
                          className="text-[11px] text-muted hover:text-ink leading-none px-0.5"
                        >
                          ×
                        </button>
                      )}
                    </div>
                    <div className="mt-1.5">
                      <input
                        id="screener-vol-min"
                        type="number"
                        min="0"
                        step="1"
                        inputMode="numeric"
                        aria-label="Khối lượng khớp tối thiểu"
                        placeholder="VD: 100000"
                        value={draft.volumeMin}
                        onChange={(event) =>
                          setDraft((current) => ({
                            ...current,
                            volumeMin: event.target.value,
                          }))
                        }
                        className={`h-7 w-full rounded-[4px] border bg-surface px-2 font-mono text-[12px] text-ink outline-none focus:border-ink placeholder:font-sans placeholder:text-muted/65 tnum ${
                          draft.volumeMin.trim() ? "border-teal/55" : "border-line"
                        }`}
                      />
                    </div>
                  </div>
                </div>

                <div className="px-5 py-2 border-t border-line bg-surface flex flex-wrap items-center justify-between gap-3 text-[11.5px]">
                  <span className="text-muted">
                    Để trống tiêu chí không dùng — mã thiếu chỉ số chỉ bị loại khi bạn đặt ngưỡng trực tiếp trên chỉ số đó.
                  </span>

                  <div className="flex flex-wrap items-center gap-2">
                    {showSaveDrawer ? (
                      <div className="inline-flex items-center gap-1.5">
                        <input
                          value={presetName}
                          onChange={(event) => setPresetName(event.target.value)}
                          maxLength={80}
                          aria-label="Tên bộ lọc cá nhân"
                          placeholder="Tên mẫu cần lưu…"
                          className="h-8 w-44 rounded-[6px] border border-line bg-surface px-2.5 text-[12px] text-ink outline-none focus:border-ink"
                        />
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => void savePreset()}
                          disabled={savingPreset}
                        >
                          {savingPreset ? "Đang lưu…" : "Xác nhận"}
                        </Button>
                        <button
                          type="button"
                          onClick={() => setShowSaveDrawer(false)}
                          className="px-1.5 text-[11.5px] text-muted hover:text-ink"
                        >
                          Hủy
                        </button>
                      </div>
                    ) : (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setShowSaveDrawer(true)}
                      >
                        Lưu mẫu
                      </Button>
                    )}

                    <Button type="button" size="sm" variant="ghost" onClick={resetToDefaultLiquid}>
                      Mặc định
                    </Button>

                    <Button type="submit" size="sm" variant="primary" disabled={loading}>
                      {loading ? "Đang lọc…" : "Áp dụng bộ lọc"}
                    </Button>
                  </div>
                </div>
              </form>
            </div>
          </div>

          {/* Quiet Active Criteria Strip when Matrix is Closed */}
          {!showFilterMatrix && activeTokens.length > 0 && (
            <div className="px-5 py-1.5 border-b border-line/70 bg-paper/45 flex flex-wrap items-center justify-between gap-2 text-[11.5px] shrink-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted">Điều kiện:</span>
                <span className="font-mono text-ink">{activeTokens.join(" · ")}</span>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowFilterMatrix(true)}
                  className="font-medium text-mineral hover:underline underline-offset-2"
                >
                  Chỉnh ngưỡng
                </button>
                {activeStrategyId !== "all_liquid" && (
                  <button
                    type="button"
                    onClick={resetToDefaultLiquid}
                    className="text-muted hover:text-ink"
                  >
                    Đặt lại
                  </button>
                )}
              </div>
            </div>
          )}

          {(message || screenerError) && (
            <p
              role="status"
              className="px-5 py-2 border-b border-line bg-soft/75 text-[12px] text-secondary shrink-0"
            >
              {message || screenerError}
            </p>
          )}

          <p role="status" className="sr-only">
            {sortStatus}
          </p>

          {/* Full-Bleed Pure-White Edge-to-Edge Table */}
          {loading && !results ? (
            <div className="p-5 space-y-2.5" role="status" aria-label="Đang tải dữ liệu sàng lọc">
              {Array.from({ length: 12 }).map((_, idx) => (
                <div key={idx} className="h-10 rounded-[5px] bg-soft/65 animate-pulse" />
              ))}
            </div>
          ) : !results ? (
            <EmptyState
              title={screenerError ? "Không tải được dữ liệu sàng lọc HOSE" : "Sẵn sàng sàng lọc cổ phiếu HOSE"}
              body={
                screenerError ||
                "Chọn một chiến lược trên thanh lệnh hoặc mở Ngưỡng chi tiết để thiết lập bộ lọc."
              }
              action={
                <Button size="sm" variant="primary" onClick={() => void screenerUniverse.reload()}>
                  Tải danh sách thanh khoản HOSE
                </Button>
              }
            />
          ) : results.stocks.length === 0 ? (
            <EmptyState
              title="Không có cổ phiếu nào khớp điều kiện"
              body="Thử nới lỏng một số ngưỡng định lượng hoặc quay lại danh sách thanh khoản mặc định."
              action={
                <Button size="sm" variant="secondary" onClick={resetToDefaultLiquid}>
                  Về mặc định thanh khoản
                </Button>
              }
            />
          ) : (
            <>
              <div
                className="flex-1 overflow-x-auto bg-surface overscroll-x-contain"
                role="region"
                aria-label="Bảng kết quả sàng lọc đa tiêu chí HOSE"
                tabIndex={0}
              >
                <table className="w-full min-w-[900px] text-[12px] border-separate border-spacing-0">
                  <caption className="sr-only">Bảng sàng lọc cổ phiếu đa tiêu chí sàn HOSE</caption>
                  <thead className="sticky top-0 z-10 bg-surface">
                    <tr className="text-[11px] font-medium text-muted whitespace-nowrap">
                      {(
                        [
                          { key: "symbol", label: "Mã CP", align: "left", className: "pl-5 pr-3 w-[14%]" },
                          { key: null, label: "Chủ đề ngành", align: "left", className: "px-3 w-[22%]" },
                          { key: "price", label: "Giá", align: "right", className: "px-3" },
                          { key: "changePercent", label: "Biến động", align: "right", className: "px-3" },
                          { key: "pe", label: "P/E", align: "right", className: "px-3" },
                          { key: "pb", label: "P/B", align: "right", className: "px-3" },
                          { key: "roe", label: "ROE", align: "right", className: "px-3" },
                          { key: "rsi", label: "RSI (14)", align: "right", className: "px-3" },
                          { key: "volume", label: "Khối lượng", align: "right", className: "pl-3 pr-5" },
                        ] as const
                      ).map((col) => {
                        const isSorted = col.key !== null && draft.sort === col.key
                        const ariaSort = isSorted
                          ? draft.sortDir === "asc"
                            ? "ascending"
                            : "descending"
                          : undefined
                        return (
                          <th
                            key={col.label}
                            scope="col"
                            aria-sort={ariaSort}
                            className={`${col.className} ${
                              col.key ? "p-0" : "py-2.5"
                            } ${
                              col.align === "right" ? "text-right" : "text-left"
                            } font-medium border-b border-line`}
                          >
                            {col.key ? (
                              <button
                                type="button"
                                {...({ "aria-description": "Có thể sắp xếp" } as Record<string, string>)}
                                onClick={() => toggleColumnSort(col.key)}
                                className={`inline-flex items-center gap-1 min-h-[34px] py-2.5 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink ${
                                  col.align === "right" ? "justify-end w-full" : "justify-start w-full"
                                } ${
                                  col.className.includes("pl-5")
                                    ? "pl-5 pr-3"
                                    : col.className.includes("pr-5")
                                      ? "pl-3 pr-5"
                                      : "px-3"
                                } ${isSorted ? "text-ink font-semibold" : "text-muted hover:text-ink"}`}
                              >
                                <span>{col.label}</span>
                                <span
                                  aria-hidden="true"
                                  className={`font-mono text-[10px] ${
                                    isSorted ? "text-teal" : "opacity-35"
                                  }`}
                                >
                                  {isSorted ? (draft.sortDir === "asc" ? "↑" : "↓") : "↕"}
                                </span>
                              </button>
                            ) : (
                              col.label
                            )}
                          </th>
                        )
                      })}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/65">
                    {results.stocks.map((stock, index) => {
                      const symbol = String(stock.symbol || "")
                      const companyName = resolveCompanyName(stock, symbol)
                      const rawSector = typeof stock.sector === "string" ? stock.sector : ""
                      const themeCode = getCachedScreenerTheme(symbol, rawSector)
                      const themeFull = formatSectorName(themeCode)
                      const themeShort = formatShortSectorName(themeCode)
                      const themeColor = getSectorColor(themeCode)
                      const change = finiteNumber(
                        stock.changePercent ?? stock.change_pct ?? stock.changePct,
                      )
                      const price = finiteNumber(stock.price ?? stock.matchPrice)
                      const volume = finiteNumber(stock.volume)
                      const roeNum = finiteNumber(stock.roe)
                      return (
                        <tr
                          key={symbol || index}
                          className={`${index >= 18 ? "cv-row " : ""}group hover:bg-paper/75 transition-colors`}
                        >
                          <td className="pl-5 pr-3 py-2.5">
                            <Link
                              to={"/stock/" + encodeURIComponent(symbol)}
                              className="font-mono text-[13px] font-semibold text-ink group-hover:underline"
                            >
                              {symbol || "—"}
                            </Link>
                            {companyName && (
                              <div className="mt-0.5 max-w-[200px] truncate text-[11px] text-muted">
                                {companyName}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <Link
                              to={`/discovery?sector=${encodeURIComponent(themeCode)}`}
                              title={`Xem tín hiệu VSA của nhóm ${themeFull}`}
                              className="inline-flex items-center gap-2 text-[12px] text-secondary hover:text-ink hover:underline underline-offset-2"
                            >
                              <span
                                className="w-[7px] h-[7px] rounded-full shrink-0"
                                style={{ backgroundColor: themeColor }}
                                aria-hidden
                              />
                              <span>{themeShort}</span>
                            </Link>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-[13px] font-semibold text-ink tnum whitespace-nowrap">
                            {price === null ? "—" : fmt(price)}
                          </td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            {change === null ? "—" : <ScreenerDeltaChip value={change} />}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-secondary tnum whitespace-nowrap">
                            {formatMetric(stock.pe)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-secondary tnum whitespace-nowrap">
                            {formatMetric(stock.pb)}
                          </td>
                          <td
                            className={`px-3 py-2.5 text-right font-mono tnum whitespace-nowrap ${
                              roeNum !== null && roeNum >= 15
                                ? "text-teal font-semibold"
                                : "text-secondary"
                            }`}
                          >
                            {formatMetric(stock.roe, 2, "%")}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-secondary tnum whitespace-nowrap">
                            {formatMetric(stock.rsi, 1)}
                          </td>
                          <td className="pl-3 pr-5 py-2.5 text-right font-mono text-ink font-medium tnum whitespace-nowrap">
                            {volume === null ? "—" : fmt(volume)}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              <div className="mt-auto px-5 py-2.5 border-t border-line bg-surface flex flex-wrap items-center justify-between gap-3 text-[12px] shrink-0">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="inline-flex items-center gap-2 font-mono text-[11.5px] text-secondary tnum">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        isScreenerRealtimeActive ? "bg-gain pulse-subtle" : "bg-muted"
                      }`}
                    />
                    <span>
                      {isScreenerRealtimeActive
                        ? "Trực tiếp HOSE"
                        : screenerUniverse.data?.asOf
                          ? `EOD ${formatDateVi(screenerUniverse.data.asOf)}`
                          : "Sàn HOSE"}
                      {" · "}
                      Hiển thị {VI_INT_FORMATTER.format(results.stocks.length)} /{" "}
                      {VI_INT_FORMATTER.format(results.total)} mã phù hợp (từ{" "}
                      {VI_INT_FORMATTER.format(universeWithLive.length)} mã)
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void screenerUniverse.reload()}
                    disabled={screenerUniverse.fetching}
                    className="text-[11.5px] font-medium text-mineral hover:underline underline-offset-2 disabled:opacity-50"
                  >
                    {screenerUniverse.fetching ? "Đang đồng bộ…" : "Làm mới"}
                  </button>
                </div>

                {results.stocks.length < results.total && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={loadMore}
                  >
                    Tải thêm {Math.min(SCREENER_PAGE_STEP, results.total - results.stocks.length)} mã →
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function DiscoveryRouteBridge() {
  const searchParams = useSearchParams()
  const urlTab = searchParams.get("tab")
  const urlSector = searchParams.get("sector") || ""
  const initialMode: DiscoveryMode =
    urlTab === "screener"
      ? "screener"
      : urlTab === "trading"
        ? "trading"
        : urlTab === "watchlist"
          ? "watchlist"
          : "sieu_pham"
  return (
    <DiscoveryWorkspace
      key={`${initialMode}:${urlSector}`}
      initialMode={initialMode}
      initialSector={urlSector}
    />
  )
}

export default function Discovery() {
  return (
    <Suspense fallback={<div className="p-6 text-[13px] text-muted">Đang tải bộ lọc…</div>}>
      <DiscoveryRouteBridge />
    </Suspense>
  )
}
