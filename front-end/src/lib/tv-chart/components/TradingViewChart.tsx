"use client"

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { getSocket, retainOhlc } from "@/lib/socket"
import { useTheme } from "@/lib/theme"
import {
  fetchTimeframeCandles,
  isIndexSymbol,
  normalizeRawCandles,
  roundToHoseTick,
  toVndPrice,
  type RawInputCandle,
} from "../adapters/aiinvest-datafeed"
import { workspaceApi } from "@/lib/api"
import { tokenStore } from "@/lib/api/client"
import { hitTestDrawing } from "../drawings/drawing-renderer"
import { TV_DRAWING_TOOL_MAP } from "../drawings/tool-groups"
import {
  computeChartMetrics,
  PRICE_AXIS_WIDTH,
  renderChartFrame,
  TIME_AXIS_HEIGHT,
  type RenderFrameMetrics,
} from "../engine/canvas-renderer"
import { computeIndicator, transformSeriesForChartStyle } from "../indicators/calculator"
import {
  createIndicatorInstance,
  DEFAULT_ACTIVE_INDICATORS,
  getIndicatorMetadata,
  registerCustomScripts,
  TV_INDICATOR_REGISTRY,
} from "../indicators/registry"
import dynamic from "next/dynamic"
import {
  ChartSettingsModal,
  DEFAULT_TV_CHART_SETTINGS,
} from "../modals/ChartSettingsModal"
import { BottomToolbar } from "../toolbars/BottomToolbar"
import { FloatingDrawingToolbar } from "../toolbars/FloatingDrawingToolbar"
import { LeftDrawingToolbar } from "../toolbars/LeftDrawingToolbar"
import { PaneLegend } from "../toolbars/PaneLegend"
import { StrategyTesterPanel } from "../toolbars/StrategyTesterPanel"
import { TopHeaderToolbar } from "../toolbars/TopHeaderToolbar"

const IndicatorsModal = dynamic(
  () => import("../modals/IndicatorsModal").then((m) => m.IndicatorsModal),
  { ssr: false }
)
const ObjectTreeModal = dynamic(
  () => import("../modals/ObjectTreeModal").then((m) => m.ObjectTreeModal),
  { ssr: false }
)
import type {
  TvCandle,
  TvChartSettings,
  TvChartStyle,
  TvComparisonSeries,
  TvCustomScriptDef,
  TvDateRange,
  TvDrawingObject,
  TvDrawingPoint,
  TvDrawingToolId,
  TvIndicatorId,
  TvIndicatorInstance,
  TvMagnetMode,
  TvReplayState,
  TvScaleMode,
  TvTimeframe,
  TvTradingOverlay,
  TvViewportState,
} from "../types"

export interface TradingViewChartProps {
  symbol: string
  seedCandles?: RawInputCandle[]
  controlledCandles?: TvCandle[]
  controlledSessionKey?: string
  externalReplayMode?: boolean
  trading?: TvTradingOverlay
  initialTimeframe?: TvTimeframe
  initialStyle?: TvChartStyle
  height?: number
  precision?: number
  compact?: boolean
  frameless?: boolean
  fillHeight?: boolean
  hideSymbolSearch?: boolean
  hideLegendSymbol?: boolean
  hideQuickTrade?: boolean
  defaultCollapseStudies?: boolean
  minimalChrome?: boolean
  className?: string
}

const STORAGE_SETTINGS_KEY = "aiinvest_tv_settings_v2"
const STORAGE_INDICATORS_KEY = "aiinvest_tv_indicators_v1"
const STORAGE_FAVORITES_KEY = "aiinvest_tv_favorites_v3"
const STORAGE_CUSTOM_SCRIPTS_KEY = "aiinvest_tv_custom_scripts_v1"

const DEFAULT_FAVORITE_IDS: TvIndicatorId[] = [
  "SMA",
  "EMA",
  "BB",
  "ICHIMOKU",
  "VIP_HUD_DE_TE",
  "VP_VISIBLE",
  "AUTO_FIB_RET",
  "PAT_ALL_CHART",
  "STRAT_SUPERTREND",
  "COM_SMC_LUXALGO",
  "RSI",
  "MACD",
]

const VIEWPORT_AWARE_STUDY_IDS = new Set<TvIndicatorId>([
  "VP_VISIBLE",
  "VP_SESSION",
  "VP_SESSION_HD",
  "VP_PERIODIC",
  "TPO_PERIODIC",
  "TPO_SESSION",
  "VOL_FOOTPRINT",
  "VISIBLE_AVG_PRICE",
])

const NON_TIME_CHART_STYLES = new Set<TvChartStyle>([
  "renko",
  "line_break",
  "kagi",
  "point_and_figure",
  "range",
])

function clampViewport(
  rawStart: number,
  rawEnd: number,
  totalBars: number,
  rightOffsetBars: number
): { startIndex: number; endIndex: number } {
  if (totalBars <= 0) return { startIndex: 0, endIndex: 90 }
  const minSpan = Math.min(8, Math.max(3, totalBars))
  const maxSpan = Math.max(30, totalBars + rightOffsetBars + 16)
  const span = Math.max(minSpan, Math.min(maxSpan, rawEnd - rawStart))

  const minVisibleBars = Math.min(6, totalBars)
  const minEnd = minVisibleBars - 1
  const maxStart = Math.max(0, totalBars - minVisibleBars)

  let startIndex = rawStart
  let endIndex = startIndex + span

  if (endIndex < minEnd) {
    endIndex = minEnd
    startIndex = endIndex - span
  }
  if (startIndex > maxStart) {
    startIndex = maxStart
    endIndex = startIndex + span
  }

  const minAllowedStart = -Math.min(20, Math.floor(span * 0.3))
  const maxAllowedEnd = totalBars - 1 + Math.max(rightOffsetBars + 6, Math.floor(span * 0.4))
  if (startIndex < minAllowedStart) {
    startIndex = minAllowedStart
    endIndex = startIndex + span
  }
  if (endIndex > maxAllowedEnd) {
    endIndex = maxAllowedEnd
    startIndex = Math.max(minAllowedStart, endIndex - span)
  }

  return { startIndex, endIndex }
}

const VN_OFFSET_MS = 7 * 3_600_000

function computeRangeViewport(
  bars: TvCandle[],
  range: TvDateRange | null,
  rightOffsetBars: number,
  timeframe: TvTimeframe,
  compact: boolean
): { startIndex: number; endIndex: number } {
  const total = bars.length
  if (total === 0) return { startIndex: 0, endIndex: 90 }
  const end = total - 1 + rightOffsetBars
  if (range === "ALL") {
    return { startIndex: 0, endIndex: end }
  }
  if (!range) {
    const defaultBars = Math.min(total, timeframe === "1D" ? (compact ? 65 : 120) : 140)
    return { startIndex: Math.max(0, total - defaultBars), endIndex: end }
  }

  const anchorTs = bars[total - 1].timestamp
  let cutoffTs: number
  if (range === "YTD") {
    const vnYear = new Date(anchorTs + VN_OFFSET_MS).getUTCFullYear()
    cutoffTs = Date.UTC(vnYear, 0, 1) - VN_OFFSET_MS
  } else {
    const dayMs = 86_400_000
    const daysByRange: Record<Exclude<TvDateRange, "YTD" | "ALL">, number> = {
      "1D": 1,
      "5D": 7,
      "1M": 30,
      "3M": 92,
      "6M": 183,
      "1Y": 365,
      "5Y": 5 * 365,
    }
    cutoffTs = anchorTs - daysByRange[range] * dayMs
  }

  const firstIdx = bars.findIndex((c) => c.timestamp >= cutoffTs)
  const rawStart = firstIdx >= 0 ? firstIdx : 0
  const isDailyOrHigher =
    timeframe === "1D" ||
    timeframe === "1W" ||
    timeframe === "1M" ||
    timeframe === "3M" ||
    timeframe === "6M" ||
    timeframe === "12M"
  const minBars = Math.min(
    total,
    range === "1D" ? (isDailyOrHigher ? 12 : 18) : range === "5D" ? (isDailyOrHigher ? 15 : 24) : 12
  )
  const startIndex = Math.max(0, Math.min(total - minBars, rawStart))
  return { startIndex, endIndex: end }
}

function sameVnDay(tsA: number, tsB: number): boolean {
  return Math.floor((tsA + VN_OFFSET_MS) / 86_400_000) === Math.floor((tsB + VN_OFFSET_MS) / 86_400_000)
}

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect

export const TradingViewChart: React.FC<TradingViewChartProps> = ({
  symbol,
  seedCandles,
  controlledCandles,
  controlledSessionKey,
  externalReplayMode = false,
  trading,
  initialTimeframe = "1D",
  initialStyle = "candles",
  height = 610,
  precision,
  compact = false,
  frameless = false,
  fillHeight = false,
  hideSymbolSearch = false,
  hideLegendSymbol = false,
  hideQuickTrade = false,
  defaultCollapseStudies = false,
  minimalChrome = false,
  className = "",
}) => {
  const [showDrawingTools, setShowDrawingTools] = useState(!minimalChrome)
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasWrapperRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)

  const propSymbolUpper = symbol.trim().toUpperCase()
  const [overrideSymbol, setOverrideSymbol] = useState<{ propSymbol: string; selected: string } | null>(
    null
  )
  const activeSymbol =
    !trading?.onSymbolChange && overrideSymbol?.propSymbol === propSymbolUpper
      ? overrideSymbol.selected
      : propSymbolUpper

  const isIndex = useMemo(
    () => isIndexSymbol(activeSymbol) || (precision != null && precision > 0),
    [activeSymbol, precision]
  )
  const effectivePrecision = precision ?? (isIndex ? 2 : 0)

  // Chart Core State
  const [timeframe, setTimeframe] = useState<TvTimeframe>(initialTimeframe)
  const [activeDateRange, setActiveDateRange] = useState<TvDateRange | null>("6M")
  const [chartStyle, setChartStyle] = useState<TvChartStyle>(initialStyle)
  const chartKey = `${activeSymbol}:${timeframe}`

  const matchingSeed = useMemo(
    () =>
      timeframe === "1D" &&
      seedCandles &&
      seedCandles.length > 0 &&
      (!trading?.symbol || trading.symbol.trim().toUpperCase() === activeSymbol)
        ? seedCandles
        : undefined,
    [timeframe, seedCandles, trading?.symbol, activeSymbol]
  )

  const isControlled = Array.isArray(controlledCandles)
  const drawingStorageKey = isControlled
    ? `replay:${controlledSessionKey || activeSymbol}`
    : activeSymbol

  const [candleState, setCandleState] = useState<{ key: string; candles: TvCandle[] }>(() => ({
    key: chartKey,
    candles: matchingSeed ? normalizeRawCandles(matchingSeed, timeframe, isIndex) : [],
  }))
  const [settledKey, setSettledKey] = useState<string>("")
  const loadingData = isControlled ? false : settledKey !== chartKey

  const tradingSym = trading?.symbol
  const tradingLivePrice = trading?.currentPrice

  const candles = useMemo(() => {
    if (isControlled && controlledCandles) {
      return controlledCandles
    }
    const baseList =
      candleState.key === chartKey
        ? candleState.candles
        : matchingSeed
          ? normalizeRawCandles(matchingSeed, timeframe, isIndex)
          : []
    if (timeframe !== "1D" || baseList.length === 0) return baseList

    let mergedLast = baseList[baseList.length - 1]
    let changed = false

    // Merge parent 1D seedCandles updates without overwriting deep history
    if (matchingSeed && matchingSeed.length > 0) {
      const normalized = normalizeRawCandles(matchingSeed, "1D", isIndex)
      if (normalized.length > baseList.length + 5) {
        return normalized
      }
      if (normalized.length > 0) {
        const seedLast = normalized[normalized.length - 1]
        const maxJump = isIndex ? 0.12 : 0.2
        if (
          sameVnDay(seedLast.timestamp, mergedLast.timestamp) &&
          Math.abs(seedLast.close - mergedLast.open) / Math.max(1, mergedLast.open) <= maxJump &&
          (mergedLast.close !== seedLast.close ||
            mergedLast.high !== seedLast.high ||
            mergedLast.low !== seedLast.low ||
            mergedLast.volume !== seedLast.volume)
        ) {
          mergedLast = {
            ...mergedLast,
            close: seedLast.close,
            high: Math.max(mergedLast.high, seedLast.high),
            low: Math.min(mergedLast.low, seedLast.low),
            volume: Math.max(mergedLast.volume, seedLast.volume),
          }
          changed = true
        }
      }
    }

    // Merge trading.currentPrice tick into latest 1D candle
    const livePrice =
      !tradingSym || tradingSym.trim().toUpperCase() === activeSymbol
        ? (tradingLivePrice ?? 0)
        : 0
    const eps = isIndex ? 0.005 : 1
    if (
      livePrice > 0 &&
      Math.abs(mergedLast.close - livePrice) >= eps &&
      Math.abs(livePrice - mergedLast.open) / Math.max(1, mergedLast.open) <= (isIndex ? 0.12 : 0.2)
    ) {
      mergedLast = {
        ...mergedLast,
        close: livePrice,
        high: Math.max(mergedLast.high, livePrice),
        low: Math.min(mergedLast.low, livePrice),
      }
      changed = true
    }

    if (!changed) return baseList
    const next = [...baseList]
    next[next.length - 1] = mergedLast
    return next
  }, [
    isControlled,
    controlledCandles,
    candleState,
    chartKey,
    matchingSeed,
    timeframe,
    isIndex,
    tradingSym,
    tradingLivePrice,
    activeSymbol,
  ])

  const { theme: workspaceTheme, isDark } = useTheme()

  // Settings & Indicators State (migrate legacy neon defaults & follow workspace Dual-Theme)
  const [settings, setSettings] = useState<TvChartSettings>(() => {
    if (typeof window !== "undefined") {
      try {
        const raw = window.localStorage.getItem(STORAGE_SETTINGS_KEY)
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<TvChartSettings>
          const legacyUp = parsed.upColor === "#089981"
          const legacyDown = parsed.downColor === "#F23645"
          return {
            ...DEFAULT_TV_CHART_SETTINGS,
            ...parsed,
            ...(legacyUp
              ? { upColor: "#247350", borderUpColor: "#247350", wickUpColor: "#247350" }
              : {}),
            ...(legacyDown
              ? { downColor: "#AD4846", borderDownColor: "#AD4846", wickDownColor: "#AD4846" }
              : {}),
          }
        }
      } catch {
        // ignore
      }
    }
    return DEFAULT_TV_CHART_SETTINGS
  })

  const effectiveSettings = useMemo<TvChartSettings>(() => {
    const upNorm = settings.upColor.toUpperCase()
    const downNorm = settings.downColor.toUpperCase()
    const usesDefaultUp = upNorm === "#247350" || upNorm === "#34D399"
    const usesDefaultDown = downNorm === "#AD4846" || downNorm === "#F87171"
    const up = isDark ? "#34D399" : "#247350"
    const down = isDark ? "#F87171" : "#AD4846"
    return {
      ...settings,
      theme: workspaceTheme,
      ...(usesDefaultUp ? { upColor: up, borderUpColor: up, wickUpColor: up } : {}),
      ...(usesDefaultDown ? { downColor: down, borderDownColor: down, wickDownColor: down } : {}),
    }
  }, [settings, workspaceTheme, isDark])

  const [customScripts, setCustomScripts] = useState<TvCustomScriptDef[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const raw = window.localStorage.getItem(STORAGE_CUSTOM_SCRIPTS_KEY)
        if (raw) {
          const parsed = JSON.parse(raw)
          if (Array.isArray(parsed)) {
            registerCustomScripts(parsed)
            return parsed
          }
        }
      } catch {
        // ignore
      }
    }
    return []
  })

  const [favoriteIds, setFavoriteIds] = useState<TvIndicatorId[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const raw = window.localStorage.getItem(STORAGE_FAVORITES_KEY)
        if (raw) {
          const parsed = JSON.parse(raw)
          if (Array.isArray(parsed)) {
            const valid = parsed.filter((id) => Boolean(TV_INDICATOR_REGISTRY[id]))
            if (valid.length >= 6) return valid
            const merged = [...valid]
            for (const defId of DEFAULT_FAVORITE_IDS) {
              if (!merged.includes(defId)) merged.push(defId)
            }
            return merged
          }
        }
      } catch {
        // ignore
      }
    }
    return DEFAULT_FAVORITE_IDS
  })

  const [strategyTesterOpen, setStrategyTesterOpen] = useState(true)

  const [indicators, setIndicators] = useState<TvIndicatorInstance[]>(() => {
    if (typeof window !== "undefined") {
      try {
        const raw = window.localStorage.getItem(STORAGE_INDICATORS_KEY)
        if (raw) {
          const parsed = JSON.parse(raw)
          if (Array.isArray(parsed) && parsed.length > 0) {
            const valid = parsed.filter(
              (item) =>
                item &&
                typeof item.id === "string" &&
                (Boolean(TV_INDICATOR_REGISTRY[item.id]) || item.id.startsWith("CUSTOM_"))
            )
            if (valid.length > 0) return valid
          }
        }
      } catch {
        // ignore
      }
    }
    return DEFAULT_ACTIVE_INDICATORS
  })

  const [comparisons, setComparisons] = useState<TvComparisonSeries[]>([])

  // Drawings & Toolbar State (Keyed by activeSymbol to avoid synchronous setState in useEffect)
  const loadStoredDrawings = useCallback(
    (sym: string): TvDrawingObject[] => {
      if (isControlled || typeof window === "undefined") return []
      try {
        const saved = window.localStorage.getItem(`aiinvest_tv_drawings_${sym}`)
        return saved ? (JSON.parse(saved) as TvDrawingObject[]) : []
      } catch {
        return []
      }
    },
    [isControlled]
  )

  const [activeTool, setActiveTool] = useState<TvDrawingToolId>("cursor_cross")
  const [magnetMode, setMagnetMode] = useState<TvMagnetMode>("off")
  const [keepDrawing, setKeepDrawing] = useState<boolean>(false)
  const [lockAllDrawings, setLockAllDrawings] = useState<boolean>(false)
  const [hideAllDrawings, setHideAllDrawings] = useState<boolean>(false)
  const [drawingStore, setDrawingStore] = useState<{
    symbol: string
    items: TvDrawingObject[]
    undo: TvDrawingObject[][]
    redo: TvDrawingObject[][]
  }>(() => ({
    symbol: drawingStorageKey,
    items: loadStoredDrawings(drawingStorageKey),
    undo: [],
    redo: [],
  }))
  const drawings = useMemo(
    () =>
      drawingStore.symbol === drawingStorageKey
        ? drawingStore.items
        : loadStoredDrawings(drawingStorageKey),
    [drawingStore, drawingStorageKey, loadStoredDrawings]
  )
  const undoStack = useMemo(
    () => (drawingStore.symbol === drawingStorageKey ? drawingStore.undo : []),
    [drawingStore, drawingStorageKey]
  )
  const redoStack = useMemo(
    () => (drawingStore.symbol === drawingStorageKey ? drawingStore.redo : []),
    [drawingStore, drawingStorageKey]
  )
  const [draftDrawing, setDraftDrawing] = useState<TvDrawingObject | null>(null)
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null)
  const [hoveredDrawingId, setHoveredDrawingId] = useState<string | null>(null)

  // Replay State
  const [replay, setReplay] = useState<TvReplayState>({
    active: false,
    selectingStartBar: false,
    playing: false,
    cutoffIndex: 0,
    speedMs: 650,
  })

  // Modals & Fullscreen State
  const [indicatorsModalOpen, setIndicatorsModalOpen] = useState(false)
  const [editingIndicatorId, setEditingIndicatorId] = useState<string | null>(null)
  const [objectTreeOpen, setObjectTreeOpen] = useState(false)
  const [settingsModalOpen, setSettingsModalOpen] = useState(false)
  const [isFullscreen, setIsFullscreen] = useState(false)

  // Viewport & Canvas Size State
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({
    width: 900,
    height: height - 76,
  })
  const [viewport, setViewport] = useState<TvViewportState>({
    startIndex: 0,
    endIndex: 90,
    autoScale: true,
    manualPriceScaleFactor: 1,
    manualPricePanDelta: 0,
    scaleMode: "normal",
  })

  // Mouse, Box-Zoom & Drag Interaction State
  const [mousePos, setMousePos] = useState<{ x: number; y: number; inside: boolean }>({
    x: 0,
    y: 0,
    inside: false,
  })
  const mouseRafRef = useRef<number | null>(null)
  const pendingMouseRef = useRef<{ x: number; y: number; inside: boolean } | null>(null)
  const [deepLoadedKey, setDeepLoadedKey] = useState<string>("")
  const deepLoadingRef = useRef<string>("")
  const [isDraggingOrderLine, setIsDraggingOrderLine] = useState(false)
  const [isZoomMode, setIsZoomMode] = useState(false)
  const [zoomBox, setZoomBox] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(
    null
  )

  const dragRef = useRef<{
    mode:
      | "none"
      | "pan"
      | "price_axis"
      | "time_axis"
      | "order_line"
      | "move_drawing"
      | "move_drawing_point"
      | "freehand_draw"
      | "zoom_box"
      | "pane_resize"
    startX: number
    startY: number
    startViewport: TvViewportState
    drawingId?: string
    pointIndex?: number
    initialPoints?: TvDrawingPoint[]
    anchorBarIndex?: number
    anchorPrice?: number
    resizePaneId?: string
    resizeStartHeight?: number
    resizePrevPaneId?: string
    resizePrevStartHeight?: number
  }>({
    mode: "none",
    startX: 0,
    startY: 0,
    startViewport: viewport,
  })

  // Persist Settings, Indicators, Favorites & Custom Scripts
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings))
    } catch {
      // ignore
    }
  }, [settings])

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_INDICATORS_KEY, JSON.stringify(indicators))
    } catch {
      // ignore
    }
  }, [indicators])

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_FAVORITES_KEY, JSON.stringify(favoriteIds))
    } catch {
      // ignore
    }
  }, [favoriteIds])

  useEffect(() => {
    registerCustomScripts(customScripts)
    try {
      window.localStorage.setItem(STORAGE_CUSTOM_SCRIPTS_KEY, JSON.stringify(customScripts))
    } catch {
      // ignore
    }
  }, [customScripts])

  const cloudDrawingSaveTimerRef = useRef<number | null>(null)
  const cloudHydratedKeyRef = useRef<string>("")

  // Hydrate drawings from Cloud DB whenever symbol or timeframe changes (when authenticated)
  useEffect(() => {
    if (isControlled) return
    const sym = activeSymbol.trim().toUpperCase()
    const tf = String(timeframe || "1D")
    const key = `${sym}:${tf}`
    if (!sym || !tokenStore.get() || cloudHydratedKeyRef.current === key) return
    let cancelled = false
    cloudHydratedKeyRef.current = key
    workspaceApi
      .getChartDrawings(sym, tf)
      .then((res) => {
        if (cancelled) return
        const cloudItems = Array.isArray(res?.drawings) ? (res.drawings as TvDrawingObject[]) : []
        const localItems = loadStoredDrawings(sym)
        if (cloudItems.length > 0) {
          try {
            window.localStorage.setItem(`aiinvest_tv_drawings_${sym}`, JSON.stringify(cloudItems))
          } catch {
            // ignore storage errors
          }
          setDrawingStore({ symbol: sym, items: cloudItems, undo: [], redo: [] })
        } else if (localItems.length > 0) {
          // One-time seamless migration of local drawings up to Cloud DB
          void workspaceApi.saveChartDrawings(sym, tf, localItems).catch(() => {})
        }
      })
      .catch(() => {
        // Fallback silently to localStorage cache
      })
    return () => {
      cancelled = true
    }
  }, [isControlled, activeSymbol, timeframe, loadStoredDrawings])

  useEffect(() => {
    return () => {
      if (cloudDrawingSaveTimerRef.current !== null) {
        window.clearTimeout(cloudDrawingSaveTimerRef.current)
      }
    }
  }, [])

  const persistSymbolDrawings = useCallback(
    (sym: string, next: TvDrawingObject[]) => {
      if (isControlled) return
      try {
        window.localStorage.setItem(`aiinvest_tv_drawings_${sym}`, JSON.stringify(next))
      } catch {
        // ignore
      }
      if (!tokenStore.get()) return
      if (cloudDrawingSaveTimerRef.current !== null) {
        window.clearTimeout(cloudDrawingSaveTimerRef.current)
      }
      const tf = String(timeframe || "1D")
      cloudDrawingSaveTimerRef.current = window.setTimeout(() => {
        cloudDrawingSaveTimerRef.current = null
        void workspaceApi.saveChartDrawings(sym, tf, next).catch(() => {})
      }, 850)
    },
    [isControlled, timeframe]
  )

  const commitDrawings = useCallback(
    (next: TvDrawingObject[], recordUndo = true) => {
      persistSymbolDrawings(drawingStorageKey, next)
      setDrawingStore((prev) => {
        const curItems =
          prev.symbol === drawingStorageKey ? prev.items : loadStoredDrawings(drawingStorageKey)
        const curUndo = prev.symbol === drawingStorageKey ? prev.undo : []
        const curRedo = prev.symbol === drawingStorageKey ? prev.redo : []
        return {
          symbol: drawingStorageKey,
          items: next,
          undo: recordUndo ? [...curUndo.slice(-29), curItems] : curUndo,
          redo: recordUndo ? [] : curRedo,
        }
      })
    },
    [drawingStorageKey, loadStoredDrawings, persistSymbolDrawings]
  )

  const performUndo = useCallback(() => {
    setDrawingStore((prev) => {
      if (prev.symbol !== drawingStorageKey || prev.undo.length === 0) return prev
      const target = prev.undo[prev.undo.length - 1]
      persistSymbolDrawings(drawingStorageKey, target)
      return {
        symbol: drawingStorageKey,
        items: target,
        undo: prev.undo.slice(0, -1),
        redo: [...prev.redo, prev.items],
      }
    })
  }, [drawingStorageKey, persistSymbolDrawings])

  const performRedo = useCallback(() => {
    setDrawingStore((prev) => {
      if (prev.symbol !== drawingStorageKey || prev.redo.length === 0) return prev
      const target = prev.redo[prev.redo.length - 1]
      persistSymbolDrawings(drawingStorageKey, target)
      return {
        symbol: drawingStorageKey,
        items: target,
        undo: [...prev.undo, prev.items],
        redo: prev.redo.slice(0, -1),
      }
    })
  }, [drawingStorageKey, persistSymbolDrawings])

  const activeDateRangeRef = useRef<TvDateRange | null>(activeDateRange)
  const rightOffsetRef = useRef<number>(settings.rightOffsetBars)
  const matchingSeedRef = useRef<RawInputCandle[] | undefined>(matchingSeed)
  const chartStyleRef = useRef<TvChartStyle>(chartStyle)
  useEffect(() => {
    activeDateRangeRef.current = activeDateRange
  }, [activeDateRange])
  useEffect(() => {
    rightOffsetRef.current = settings.rightOffsetBars
  }, [settings.rightOffsetBars])
  useEffect(() => {
    matchingSeedRef.current = matchingSeed
  }, [matchingSeed])
  useEffect(() => {
    chartStyleRef.current = chartStyle
  }, [chartStyle])

  // Smooth viewport auto-follow for externally controlled Replay Studio candles
  const prevControlledRef = useRef<{ sessionKey: string; length: number }>({
    sessionKey: "",
    length: 0,
  })
  useEffect(() => {
    if (!isControlled || !controlledCandles || controlledCandles.length === 0) return
    const key = controlledSessionKey || activeSymbol
    const len = controlledCandles.length
    const prev = prevControlledRef.current
    const rightOff = Math.max(4, rightOffsetRef.current)

    if (prev.sessionKey !== key || prev.length === 0) {
      const defaultSpan = Math.min(len, 68)
      setViewport((vp) => ({
        ...vp,
        startIndex: Math.max(0, len - defaultSpan),
        endIndex: len - 1 + rightOff,
        autoScale: true,
        manualPriceScaleFactor: 1,
        manualPricePanDelta: 0,
      }))
    } else if (len !== prev.length) {
      const delta = len - prev.length
      setViewport((vp) => {
        if (delta > 15 || delta < 0) {
          const span = Math.max(45, Math.min(95, Math.round(vp.endIndex - vp.startIndex)))
          return {
            ...vp,
            startIndex: Math.max(0, len - span),
            endIndex: len - 1 + rightOff,
            autoScale: true,
          }
        }
        // Preserve user's exact zoom span while advancing smoothly if near latest bar
        if (vp.endIndex >= prev.length - 4) {
          return {
            ...vp,
            startIndex: vp.startIndex + delta,
            endIndex: vp.endIndex + delta,
          }
        }
        return vp
      })
    }
    prevControlledRef.current = { sessionKey: key, length: len }
  }, [isControlled, controlledCandles, controlledSessionKey, activeSymbol])

  // Fetch Multi-Timeframe Candles when activeSymbol or timeframe changes
  useEffect(() => {
    if (isControlled) return
    let cancelled = false
    const wantDeepImmediately =
      activeDateRangeRef.current === "5Y" || activeDateRangeRef.current === "ALL"

    fetchTimeframeCandles(activeSymbol, timeframe, matchingSeedRef.current, {
      deepHistory: wantDeepImmediately,
    })
      .then((res) => {
        if (cancelled) return
        if (res.length > 0) {
          setCandleState({ key: chartKey, candles: res })
          if (wantDeepImmediately || res.length < 380) {
            setDeepLoadedKey(chartKey)
          }
          const styledRes = transformSeriesForChartStyle(res, chartStyleRef.current)
          const vpRange = computeRangeViewport(
            styledRes,
            activeDateRangeRef.current,
            rightOffsetRef.current,
            timeframe,
            compact
          )
          setViewport((prev) => ({
            ...prev,
            ...vpRange,
            autoScale: true,
            manualPriceScaleFactor: 1,
            manualPricePanDelta: 0,
          }))
          setReplay((r) => ({
            ...r,
            active: false,
            playing: false,
            selectingStartBar: false,
            cutoffIndex: res.length - 1,
          }))
        } else {
          setCandleState({ key: chartKey, candles: [] })
        }
      })
      .finally(() => {
        if (!cancelled) setSettledKey(chartKey)
      })

    return () => {
      cancelled = true
    }
  }, [isControlled, activeSymbol, timeframe, chartKey, compact])

  // Progressive background deep-history hydration (5000 bars) when panning left or selecting 5Y / ALL
  useEffect(() => {
    if (isControlled) return
    if (timeframe !== "1D" && timeframe !== "1W") return
    if (candleState.key !== chartKey || candleState.candles.length === 0) return
    if (deepLoadedKey === chartKey || deepLoadingRef.current === chartKey) return
    const needsDeep =
      activeDateRange === "5Y" ||
      activeDateRange === "ALL" ||
      (candleState.candles.length >= 380 && viewport.startIndex < 35)
    if (!needsDeep) return

    let cancelled = false
    deepLoadingRef.current = chartKey

    fetchTimeframeCandles(activeSymbol, timeframe, matchingSeedRef.current, {
      deepHistory: true,
    })
      .then((deepRes) => {
        if (cancelled) return
        setDeepLoadedKey(chartKey)
        setCandleState((prev) => {
          if (prev.key !== chartKey || deepRes.length <= prev.candles.length) return prev
          const prepended = deepRes.length - prev.candles.length
          if (activeDateRange === "5Y" || activeDateRange === "ALL") {
            const styledRes = transformSeriesForChartStyle(deepRes, chartStyleRef.current)
            const vpRange = computeRangeViewport(
              styledRes,
              activeDateRange,
              rightOffsetRef.current,
              timeframe,
              compact
            )
            setViewport((vp) => ({ ...vp, ...vpRange, autoScale: true }))
          } else {
            setViewport((vp) => ({
              ...vp,
              startIndex: vp.startIndex + prepended,
              endIndex: vp.endIndex + prepended,
            }))
          }
          return { key: chartKey, candles: deepRes }
        })
      })
      .finally(() => {
        if (deepLoadingRef.current === chartKey) {
          deepLoadingRef.current = ""
        }
      })

    return () => {
      cancelled = true
    }
  }, [
    isControlled,
    timeframe,
    candleState.key,
    candleState.candles.length,
    chartKey,
    deepLoadedKey,
    activeDateRange,
    viewport.startIndex,
    activeSymbol,
    compact,
  ])

  // Subscribe to Live Socket.IO OHLC Stream (+ market:indices stream for VNINDEX/VN30/VN100)
  useEffect(() => {
    if (isControlled || !activeSymbol) return
    const sock = getSocket()
    const release = retainOhlc(activeSymbol, "1D")
    const onOhlcUpdate = (payload: {
      symbol?: string
      open?: number
      high?: number
      low?: number
      close?: number
      volume?: number
    }) => {
      if (String(payload?.symbol ?? "").toUpperCase() !== activeSymbol) return
      const close = toVndPrice(payload.close, 0, isIndex)
      if (close <= 0) return
      const open = toVndPrice(payload.open, close, isIndex)
      const high = Math.max(toVndPrice(payload.high, close, isIndex), open, close)
      const low = Math.min(toVndPrice(payload.low, close, isIndex), open, close)
      const vol = Math.max(0, Number(payload.volume ?? 0))

      setCandleState((state) => {
        if (state.key !== chartKey || state.candles.length === 0) return state
        const next = [...state.candles]
        const lastIdx = next.length - 1
        const last = next[lastIdx]
        const maxJump = isIndex ? 0.12 : 0.2
        if (Math.abs(close - last.open) / Math.max(1, last.open) > maxJump) return state
        next[lastIdx] = {
          ...last,
          close,
          high: Math.max(last.high, high),
          low: Math.min(last.low, low),
          volume: vol > 0 ? Math.max(last.volume, vol) : last.volume,
        }
        return { key: chartKey, candles: next }
      })
    }

    const onIndicesUpdate = (payload: unknown) => {
      if (!isIndex) return
      const rows = Array.isArray(payload)
        ? payload
        : Array.isArray((payload as { indices?: unknown })?.indices)
          ? ((payload as { indices: Array<Record<string, unknown>> }).indices ?? [])
          : []
      const cleanSym = activeSymbol.replace("-", "")
      const match = rows.find(
        (r: Record<string, unknown>) =>
          String(r?.symbol ?? r?.code ?? r?.name ?? "")
            .toUpperCase()
            .replace("-", "") === cleanSym
      )
      if (!match) return
      const val = toVndPrice(match.value ?? match.price ?? match.close, 0, true)
      if (val <= 0) return
      setCandleState((state) => {
        if (state.key !== chartKey || state.candles.length === 0) return state
        const last = state.candles[state.candles.length - 1]
        if (Math.abs(last.close - val) < 0.005) return state
        if (Math.abs(val - last.open) / Math.max(1, last.open) > 0.12) return state
        const next = [...state.candles]
        next[next.length - 1] = {
          ...last,
          close: val,
          high: Math.max(last.high, val),
          low: Math.min(last.low, val),
        }
        return { key: chartKey, candles: next }
      })
    }

    sock.on("ohlc:update", onOhlcUpdate)
    if (isIndex) {
      sock.on("market:indices", onIndicesUpdate)
    }
    return () => {
      sock.off("ohlc:update", onOhlcUpdate)
      if (isIndex) {
        sock.off("market:indices", onIndicesUpdate)
      }
      release()
    }
  }, [isControlled, activeSymbol, isIndex, chartKey])

  // Bar Replay Timer
  useEffect(() => {
    if (!replay.active || !replay.playing) return
    const timer = window.setInterval(() => {
      setReplay((prev) => {
        if (prev.cutoffIndex >= candles.length - 1) {
          return { ...prev, playing: false }
        }
        return { ...prev, cutoffIndex: prev.cutoffIndex + 1 }
      })
    }, replay.speedMs)
    return () => window.clearInterval(timer)
  }, [replay.active, replay.playing, replay.speedMs, candles.length])

  // Keep React `isFullscreen` strictly synchronized when browser exits Fullscreen natively (e.g. pressing Esc)
  useEffect(() => {
    const syncFullscreen = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null }
      const fsEl = document.fullscreenElement ?? doc.webkitFullscreenElement ?? null
      const active = Boolean(fsEl && containerRef.current && fsEl === containerRef.current)
      setIsFullscreen(active)
    }
    document.addEventListener("fullscreenchange", syncFullscreen)
    document.addEventListener("webkitfullscreenchange", syncFullscreen)
    return () => {
      document.removeEventListener("fullscreenchange", syncFullscreen)
      document.removeEventListener("webkitfullscreenchange", syncFullscreen)
    }
  }, [])

  // ResizeObserver for Responsive High-DPI Canvas (coalesced to rAF to keep sidebar width transitions 60fps)
  useEffect(() => {
    const el = canvasWrapperRef.current
    if (!el) return
    let roRafId: number | null = null
    const updateSize = () => {
      roRafId = null
      const rect = el.getBoundingClientRect()
      if (rect.width > 40 && rect.height > 40) {
        const nextW = Math.floor(rect.width)
        const nextH = Math.floor(rect.height)
        setCanvasSize((prev) =>
          prev.width === nextW && prev.height === nextH ? prev : { width: nextW, height: nextH }
        )
      }
    }
    const scheduleUpdateSize = () => {
      if (roRafId !== null) return
      roRafId = window.requestAnimationFrame(updateSize)
    }
    updateSize()
    const rafId = window.requestAnimationFrame(updateSize)
    const settleTimer = window.setTimeout(updateSize, 90)
    const ro = new ResizeObserver(scheduleUpdateSize)
    ro.observe(el)
    return () => {
      window.cancelAnimationFrame(rafId)
      if (roRafId !== null) window.cancelAnimationFrame(roRafId)
      window.clearTimeout(settleTimer)
      ro.disconnect()
    }
  }, [isFullscreen, height, compact])

  // Compute Display Candles across all 16 Chart Styles (incl. Heikin-Ashi, Renko, Line Break, Kagi, P&F, Range)
  const effectiveCandles = useMemo(() => {
    if (replay.active && replay.cutoffIndex >= 0 && replay.cutoffIndex < candles.length) {
      return candles.slice(0, replay.cutoffIndex + 1)
    }
    return candles
  }, [candles, replay.active, replay.cutoffIndex])

  const displayCandles = useMemo(() => {
    return transformSeriesForChartStyle(effectiveCandles, chartStyle)
  }, [effectiveCandles, chartStyle])

  // Re-frame viewport smoothly when switching to/from non-time-based chart styles (Renko, Kagi, Line Break, P&F, Range)
  const prevChartStyleRef = useRef<TvChartStyle>(chartStyle)
  useEffect(() => {
    const prevStyle = prevChartStyleRef.current
    prevChartStyleRef.current = chartStyle
    if (prevStyle === chartStyle || displayCandles.length === 0) return
    if (NON_TIME_CHART_STYLES.has(chartStyle) || NON_TIME_CHART_STYLES.has(prevStyle)) {
      const defaultBars = Math.min(displayCandles.length, 85)
      setViewport((vp) => ({
        ...vp,
        startIndex: Math.max(0, displayCandles.length - defaultBars),
        endIndex: displayCandles.length - 1 + settings.rightOffsetBars,
        autoScale: true,
        manualPriceScaleFactor: 1,
        manualPricePanDelta: 0,
      }))
    }
  }, [chartStyle, displayCandles.length, settings.rightOffsetBars])

  // Compute all Active Studies, Strategies, Volume Profiles, Patterns, Options, Fundamentals & Custom Scripts
  const hasViewportAwareIndicator = useMemo(
    () => indicators.some((i) => i.visible && VIEWPORT_AWARE_STUDY_IDS.has(i.id)),
    [indicators]
  )
  const vpStartBar = hasViewportAwareIndicator ? Math.floor(viewport.startIndex) : 0
  const vpEndBar = hasViewportAwareIndicator
    ? Math.ceil(viewport.endIndex)
    : Math.max(0, displayCandles.length - 1)

  const computedIndicators = useMemo(() => {
    return indicators.map((inst) =>
      computeIndicator(displayCandles, inst, {
        visibleStart: vpStartBar,
        visibleEnd: vpEndBar,
        symbol: activeSymbol,
      })
    )
  }, [displayCandles, indicators, vpStartBar, vpEndBar, activeSymbol])

  const overlayIndicators = useMemo(
    () => computedIndicators.filter((c) => c.meta.overlay),
    [computedIndicators]
  )

  const isEmbeddedCompact = compact && !isFullscreen

  const subPaneIndicators = useMemo(
    () => (isEmbeddedCompact ? [] : computedIndicators.filter((c) => !c.meta.overlay)),
    [computedIndicators, isEmbeddedCompact]
  )

  const strategyIndicators = useMemo(
    () =>
      isEmbeddedCompact
        ? []
        : computedIndicators.filter((c) => c.instance.visible && Boolean(c.strategyReport)),
    [computedIndicators, isEmbeddedCompact]
  )

  // Stabilize parent inline `trading` object literal so unrelated parent re-renders
  // (e.g. order ticket typing or 1s portfolio ticks) do not invalidate metrics & full canvas redraws
  const openOrdersList = trading?.openOrders
  const openOrdersSig = useMemo(
    () =>
      openOrdersList
        ?.map((o) => `${o.id}:${o.side}:${o.orderType}:${o.price}:${o.quantity}:${o.status}`)
        .join("|") ?? "",
    [openOrdersList]
  )
  const tradeMarkersList = trading?.tradeMarkers
  const tradeMarkersSig = useMemo(
    () =>
      tradeMarkersList
        ?.map((m) => `${m.barIndex}:${m.side}:${m.price}:${m.quantity}`)
        .join("|") ?? "",
    [tradeMarkersList]
  )
  const hasTrading = Boolean(trading)
  const tSymbol = trading?.symbol ?? ""
  const tStockName = trading?.stockName
  const tExchange = trading?.exchange
  const tCurrentPrice = trading?.currentPrice ?? 0
  const tRefPrice = trading?.refPrice ?? 0
  const tCeilingPrice = trading?.ceilingPrice ?? 0
  const tFloorPrice = trading?.floorPrice ?? 0
  const tIsLive = Boolean(trading?.isLive)
  const tOrderSide = trading?.orderSide ?? "BUY"
  const tOrderType = trading?.orderType
  const tOrderPrice = trading?.orderPrice ?? 0
  const tHasDraftOrder = trading?.hasDraftOrder
  const tOrderQuantity = trading?.orderQuantity
  const tBestBidPrice = trading?.bestBidPrice
  const tBestAskPrice = trading?.bestAskPrice
  const tPositionAvgPrice = trading?.positionAvgPrice
  const tPositionQuantity = trading?.positionQuantity
  const hasClearOrder = Boolean(trading?.onClearOrderPrice)

  // Pure visual overlay snapshot (zero refs) so metrics & canvas redraws only run when chart visuals change
  const stableTrading = useMemo<TvTradingOverlay | undefined>(() => {
    if (!hasTrading) return undefined
    return {
      symbol: tSymbol,
      stockName: tStockName,
      exchange: tExchange,
      currentPrice: tCurrentPrice,
      refPrice: tRefPrice,
      ceilingPrice: tCeilingPrice,
      floorPrice: tFloorPrice,
      isLive: tIsLive,
      orderSide: tOrderSide,
      orderType: tOrderType,
      orderPrice: tOrderPrice,
      hasDraftOrder: tHasDraftOrder,
      orderQuantity: tOrderQuantity,
      bestBidPrice: tBestBidPrice,
      bestAskPrice: tBestAskPrice,
      positionAvgPrice: tPositionAvgPrice,
      positionQuantity: tPositionQuantity,
      openOrders: openOrdersList,
      tradeMarkers: tradeMarkersList,
      onPickPriceFromChart: () => {},
      onClearOrderPrice: hasClearOrder ? () => {} : undefined,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    hasTrading,
    tSymbol,
    tStockName,
    tExchange,
    tCurrentPrice,
    tRefPrice,
    tCeilingPrice,
    tFloorPrice,
    tIsLive,
    tOrderSide,
    tOrderType,
    tOrderPrice,
    tHasDraftOrder,
    tOrderQuantity,
    tBestBidPrice,
    tBestAskPrice,
    tPositionAvgPrice,
    tPositionQuantity,
    openOrdersSig,
    tradeMarkersSig,
    hasClearOrder,
  ])

  useEffect(() => {
    return () => {
      if (mouseRafRef.current !== null) {
        window.cancelAnimationFrame(mouseRafRef.current)
      }
    }
  }, [])

  // Compute Layout & Coordinate Metrics
  const metrics: RenderFrameMetrics = useMemo(() => {
    return computeChartMetrics(
      canvasSize.width,
      canvasSize.height,
      displayCandles,
      displayCandles,
      viewport,
      effectiveSettings,
      overlayIndicators,
      subPaneIndicators,
      stableTrading,
      effectivePrecision
    )
  }, [
    canvasSize.width,
    canvasSize.height,
    displayCandles,
    viewport,
    effectiveSettings,
    overlayIndicators,
    subPaneIndicators,
    stableTrading,
    effectivePrecision,
  ])

  // Determine Hovered Bar Index & Active Candle for Legend/Data Window
  const hoveredBarIndex = useMemo(() => {
    if (displayCandles.length === 0) return 0
    if (mousePos.inside && mousePos.x >= metrics.plotLeft && mousePos.x <= metrics.plotRight) {
      const idx = Math.round(metrics.coordConverter.xToBarIndex(mousePos.x))
      return Math.max(0, Math.min(displayCandles.length - 1, idx))
    }
    return displayCandles.length - 1
  }, [displayCandles.length, mousePos, metrics])

  const activeCandle = displayCandles[hoveredBarIndex] ?? null
  const prevCandle = hoveredBarIndex > 0 ? displayCandles[hoveredBarIndex - 1] : null

  // Apply Magnet Mode Snapping
  const resolveCursorPoint = useCallback(
    (x: number, y: number): TvDrawingPoint => {
      const rawBarIndex = metrics.coordConverter.xToBarIndex(x)
      const clampedIdx = Math.max(
        0,
        Math.min(displayCandles.length - 1, Math.round(rawBarIndex))
      )
      const candle = displayCandles[clampedIdx]
      let price = metrics.coordConverter.yToPrice(y)

      if (magnetMode !== "off" && candle) {
        const candidates = [candle.open, candle.high, candle.low, candle.close]
        let nearest = candidates[0]
        let bestDistPx = Infinity
        for (const cPrice of candidates) {
          const cy = metrics.coordConverter.priceToY(cPrice)
          const d = Math.abs(cy - y)
          if (d < bestDistPx) {
            bestDistPx = d
            nearest = cPrice
          }
        }
        if (magnetMode === "strong" || bestDistPx <= 24) {
          price = nearest
        }
      }

      return {
        barIndex: magnetMode !== "off" ? clampedIdx : Math.round(rawBarIndex * 10) / 10,
        timestamp: candle?.timestamp ?? Date.now(),
        price: roundToHoseTick(price, isIndex),
      }
    },
    [metrics.coordConverter, displayCandles, magnetMode, isIndex]
  )

  // Render High-DPI Canvas Frame synchronously before paint so View Transitions capture the matching theme frame
  useIsomorphicLayoutEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return

    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1
    const targetW = Math.floor(canvasSize.width * dpr)
    const targetH = Math.floor(canvasSize.height * dpr)

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW
      canvas.height = targetH
    }

    ctx.save()
    ctx.scale(dpr, dpr)

    renderChartFrame({
      ctx,
      width: canvasSize.width,
      height: canvasSize.height,
      candles: displayCandles,
      displayCandles,
      chartStyle,
      viewport,
      settings: effectiveSettings,
      overlayIndicators,
      subPaneIndicators,
      comparisons,
      drawings: hideAllDrawings ? [] : drawings,
      draftDrawing,
      selectedDrawingId,
      hoveredDrawingId,
      trading: stableTrading,
      replay,
      mousePos,
      isDraggingOrderLine,
      zoomBox,
      precision: effectivePrecision,
    })

    ctx.restore()
  }, [
    canvasSize,
    effectiveCandles,
    displayCandles,
    chartStyle,
    viewport,
    effectiveSettings,
    overlayIndicators,
    subPaneIndicators,
    comparisons,
    drawings,
    hideAllDrawings,
    draftDrawing,
    selectedDrawingId,
    hoveredDrawingId,
    stableTrading,
    replay,
    mousePos,
    isDraggingOrderLine,
    zoomBox,
    effectivePrecision,
  ])

  // Keyboard Shortcuts (Esc, Delete/Backspace, Ctrl+Z / Ctrl+Y)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        document.activeElement &&
        ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName)
      ) {
        return
      }
      if (e.key === "Escape") {
        if (isZoomMode || zoomBox) {
          setIsZoomMode(false)
          setZoomBox(null)
        } else if (replay.selectingStartBar) {
          setReplay((prev) => ({ ...prev, selectingStartBar: false }))
        } else if (draftDrawing) {
          setDraftDrawing(null)
        } else if (selectedDrawingId) {
          setSelectedDrawingId(null)
        } else if (activeTool !== "cursor_cross") {
          setActiveTool("cursor_cross")
        } else if (isFullscreen) {
          if (document.fullscreenElement) {
            document.exitFullscreen?.().catch(() => {})
          }
          setIsFullscreen(false)
        }
      } else if ((e.key === "Delete" || e.key === "Backspace") && selectedDrawingId) {
        e.preventDefault()
        commitDrawings(drawings.filter((d) => d.id !== selectedDrawingId))
        setSelectedDrawingId(null)
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault()
        performUndo()
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault()
        performRedo()
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [
    isZoomMode,
    zoomBox,
    replay.selectingStartBar,
    draftDrawing,
    selectedDrawingId,
    activeTool,
    isFullscreen,
    drawings,
    commitDrawings,
    performUndo,
    performRedo,
  ])

  // Native Non-Passive Wheel Listener (Smooth Exponential Zoom + Horizontal Pan, Zero Page Scroll)
  const wheelContextRef = useRef({
    totalBars: displayCandles.length,
    rightOffsetBars: settings.rightOffsetBars,
    metrics,
  })
  useEffect(() => {
    wheelContextRef.current = {
      totalBars: displayCandles.length,
      rightOffsetBars: settings.rightOffsetBars,
      metrics,
    }
  }, [displayCandles.length, settings.rightOffsetBars, metrics])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    let rafId: number | null = null
    let pendingDx = 0
    let pendingDy = 0
    let lastX = 0
    let lastShift = false

    const flushWheel = () => {
      rafId = null
      const dx = pendingDx
      const dy = pendingDy
      pendingDx = 0
      pendingDy = 0

      const { totalBars, rightOffsetBars, metrics: curMetrics } = wheelContextRef.current
      if (totalBars < 5) return

      // Horizontal Trackpad Swipe or Shift + Wheel -> Smooth Horizontal Pan
      if (lastShift || Math.abs(dx) > Math.abs(dy) * 1.15) {
        const panPx = Math.abs(dx) > Math.abs(dy) ? dx : dy
        if (Math.abs(panPx) < 0.25) return
        setViewport((prev) => {
          const span = Math.max(8, prev.endIndex - prev.startIndex)
          const deltaBars = (panPx / Math.max(1, curMetrics.plotWidth)) * span
          const clamped = clampViewport(
            prev.startIndex + deltaBars,
            prev.endIndex + deltaBars,
            totalBars,
            rightOffsetBars
          )
          return { ...prev, ...clamped }
        })
        return
      }

      if (Math.abs(dy) < 0.5) return
      const clampedDelta = Math.max(-240, Math.min(240, dy))
      const zoomFactor = Math.exp(clampedDelta * 0.0022)

      setViewport((prev) => {
        const span = Math.max(8, prev.endIndex - prev.startIndex)
        const minSpan = Math.min(8, Math.max(3, totalBars))
        const maxSpan = Math.max(30, totalBars + rightOffsetBars + 16)
        const newSpan = Math.max(minSpan, Math.min(maxSpan, span * zoomFactor))

        // If cursor is on or past the latest candle / right price axis, anchor to right edge
        const lastBarX = curMetrics.coordConverter.barIndexToX(totalBars - 1)
        let rawStart: number
        let rawEnd: number
        if (lastX >= lastBarX - 10) {
          rawEnd = prev.endIndex
          rawStart = rawEnd - newSpan
        } else {
          const cursorRatio = Math.max(
            0,
            Math.min(1, (lastX - curMetrics.plotLeft) / Math.max(1, curMetrics.plotWidth))
          )
          const anchorBar = prev.startIndex + cursorRatio * span
          rawStart = anchorBar - cursorRatio * newSpan
          rawEnd = rawStart + newSpan
        }

        const clamped = clampViewport(rawStart, rawEnd, totalBars, rightOffsetBars)
        return { ...prev, ...clamped }
      })
    }

    const onNativeWheel = (e: WheelEvent) => {
      e.preventDefault()
      e.stopPropagation()

      const { totalBars } = wheelContextRef.current
      if (totalBars < 5) return

      lastX = e.offsetX
      lastShift = e.shiftKey
      pendingDy += e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY
      pendingDx += e.deltaMode === 1 ? e.deltaX * 32 : e.deltaX

      if (rafId === null) {
        rafId = window.requestAnimationFrame(flushWheel)
      }
    }

    canvas.addEventListener("wheel", onNativeWheel, { passive: false })
    return () => {
      canvas.removeEventListener("wheel", onNativeWheel)
      if (rafId !== null) window.cancelAnimationFrame(rafId)
    }
  }, [])

  // Zoom / Pan Button Helpers
  const zoomByFactor = useCallback(
    (factor: number) => {
      if (displayCandles.length < 3) return
      setViewport((prev) => {
        const span = Math.max(8, prev.endIndex - prev.startIndex)
        const newSpan = span * factor
        const clamped = clampViewport(
          prev.endIndex - newSpan,
          prev.endIndex,
          displayCandles.length,
          settings.rightOffsetBars
        )
        return { ...prev, ...clamped }
      })
    },
    [displayCandles.length, settings.rightOffsetBars]
  )

  const panByDirection = useCallback(
    (direction: -1 | 1) => {
      if (displayCandles.length < 3) return
      setViewport((prev) => {
        const span = Math.max(8, prev.endIndex - prev.startIndex)
        const step = Math.max(4, span * 0.22) * direction
        const clamped = clampViewport(
          prev.startIndex + step,
          prev.endIndex + step,
          displayCandles.length,
          settings.rightOffsetBars
        )
        return { ...prev, ...clamped }
      })
    },
    [displayCandles.length, settings.rightOffsetBars]
  )

  // Detect Sub-Pane Splitter Line under Cursor
  const findSplitterAt = useCallback(
    (x: number, y: number) => {
      if (x < metrics.plotLeft || x > metrics.plotRight) return null
      for (let i = 0; i < metrics.subPanes.length; i++) {
        const sp = metrics.subPanes[i]
        if (Math.abs(y - sp.top) <= 5) {
          return { index: i, subPane: sp }
        }
      }
      return null
    },
    [metrics.plotLeft, metrics.plotRight, metrics.subPanes]
  )

  // Check if Y is near the Interactive Order Price Line (ONLY when an explicit draft order exists)
  const isNearOrderLine = useCallback(
    (x: number, y: number): boolean => {
      if (!trading || !trading.hasDraftOrder || !settings.showOrderLine || trading.orderPrice <= 0) {
        return false
      }
      if (x < metrics.plotLeft || x > metrics.plotRight) return false
      if (y < metrics.mainPane.top || y > metrics.mainPane.bottom) return false
      const orderY = metrics.coordConverter.priceToY(trading.orderPrice)
      return Math.abs(y - orderY) <= 8
    },
    [trading, settings.showOrderLine, metrics]
  )

  // Canvas Mouse Down
  const handleMouseDown = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (e.button !== 0) return
      const rect = e.currentTarget.getBoundingClientRect()
      const x = e.clientX - rect.left
      const y = e.clientY - rect.top

      // 1. Check if clicking the "+" Quick-Order Button on the Right Price Axis
      if (
        trading &&
        x >= metrics.plotRight - 22 &&
        x <= metrics.plotRight + 2 &&
        y >= metrics.mainPane.top &&
        y <= metrics.mainPane.bottom
      ) {
        const picked = roundToHoseTick(metrics.coordConverter.yToPrice(y))
        if (picked > 0) {
          trading.onPickPriceFromChart(picked)
        }
        return
      }

      // 2. Right Price Axis Vertical Drag (Scale Price manually)
      if (x > metrics.plotRight) {
        dragRef.current = {
          mode: "price_axis",
          startX: x,
          startY: y,
          startViewport: viewport,
        }
        return
      }

      // 3. Bottom Time Axis Horizontal Drag (Scale Time/Bars)
      if (y > metrics.plotBottom) {
        dragRef.current = {
          mode: "time_axis",
          startX: x,
          startY: y,
          startViewport: viewport,
        }
        return
      }

      // 3.5 Sub-Pane Splitter Drag Resize
      const hitSplitter = findSplitterAt(x, y)
      if (hitSplitter && !hitSplitter.subPane.computed?.instance.collapsed) {
        const prevSp = hitSplitter.index > 0 ? metrics.subPanes[hitSplitter.index - 1] : undefined
        dragRef.current = {
          mode: "pane_resize",
          startX: x,
          startY: y,
          startViewport: viewport,
          resizePaneId: hitSplitter.subPane.id,
          resizeStartHeight: hitSplitter.subPane.height,
          resizePrevPaneId:
            prevSp && !prevSp.computed?.instance.collapsed ? prevSp.id : undefined,
          resizePrevStartHeight: prevSp?.height,
        }
        return
      }

      // 4. Bar Replay Cut Selection Mode
      if (replay.active && replay.selectingStartBar) {
        const cutIdx = Math.max(
          5,
          Math.min(candles.length - 1, Math.round(metrics.coordConverter.xToBarIndex(x)))
        )
        setReplay((prev) => ({
          ...prev,
          selectingStartBar: false,
          cutoffIndex: cutIdx,
        }))
        return
      }

      // 4.5 Interactive Box-Zoom Mode
      if (isZoomMode) {
        setZoomBox({ x1: x, y1: y, x2: x, y2: y })
        dragRef.current = {
          mode: "zoom_box",
          startX: x,
          startY: y,
          startViewport: viewport,
        }
        return
      }

      // 5. Active Drawing Tool Creation
      const isCursorTool = activeTool.startsWith("cursor_")
      if (!isCursorTool) {
        const toolDef = TV_DRAWING_TOOL_MAP[activeTool]
        const pt = resolveCursorPoint(x, y)

        // Freehand Brush / Highlighter
        if (activeTool === "LineToolBrush" || activeTool === "LineToolHighlighter") {
          const newId = `draw_${Date.now()}`
          const draft: TvDrawingObject = {
            id: newId,
            tool: activeTool,
            group: toolDef.group,
            points: [pt],
            color: toolDef.defaultColor || "#2962FF",
            fillColor: "rgba(41, 98, 255, 0.14)",
            lineWidth: activeTool === "LineToolHighlighter" ? 4 : 2,
            lineStyle: "solid",
            locked: false,
            visible: true,
            createdAt: Date.now(),
          }
          setDraftDrawing(draft)
          dragRef.current = {
            mode: "freehand_draw",
            startX: x,
            startY: y,
            startViewport: viewport,
          }
          return
        }

        // Single-point tools (HorzLine, VertLine, AnchoredVWAP, Flag, PriceLabel, Text, etc.)
        if (toolDef.requiredPoints === 1) {
          const newObj: TvDrawingObject = {
            id: `draw_${Date.now()}`,
            tool: activeTool,
            group: toolDef.group,
            points: [pt],
            color: toolDef.defaultColor || "#2962FF",
            fillColor: "rgba(41, 98, 255, 0.14)",
            lineWidth: 2,
            lineStyle: "solid",
            text: toolDef.defaultText,
            locked: false,
            visible: true,
            createdAt: Date.now(),
          }
          commitDrawings([...drawings, newObj])
          setSelectedDrawingId(newObj.id)
          if (!keepDrawing) setActiveTool("cursor_cross")
          return
        }

        // Multi-point tools (2, 3, or 5 points)
        if (!draftDrawing) {
          const newDraft: TvDrawingObject = {
            id: `draw_${Date.now()}`,
            tool: activeTool,
            group: toolDef.group,
            points: [pt, pt],
            color: toolDef.defaultColor || "#2962FF",
            fillColor: "rgba(41, 98, 255, 0.14)",
            lineWidth: 2,
            lineStyle: "solid",
            text: toolDef.defaultText,
            locked: false,
            visible: true,
            createdAt: Date.now(),
          }
          setDraftDrawing(newDraft)
        } else {
          const updatedPoints = [...draftDrawing.points.slice(0, -1), pt]
          if (updatedPoints.length >= toolDef.requiredPoints) {
            const finalized: TvDrawingObject = {
              ...draftDrawing,
              points: updatedPoints,
            }
            commitDrawings([...drawings, finalized])
            setSelectedDrawingId(finalized.id)
            setDraftDrawing(null)
            if (!keepDrawing) setActiveTool("cursor_cross")
          } else {
            setDraftDrawing({
              ...draftDrawing,
              points: [...updatedPoints, pt],
            })
          }
        }
        return
      }

      // 6. Eraser Mode
      if (activeTool === "cursor_eraser" && !hideAllDrawings) {
        const hit = hitTestDrawing(x, y, drawings, metrics.coordConverter)
        if (hit) {
          const target = drawings.find((item) => item.id === hit.drawingId)
          if (target && !target.locked) {
            commitDrawings(drawings.filter((item) => item.id !== hit.drawingId))
            if (selectedDrawingId === hit.drawingId) setSelectedDrawingId(null)
            return
          }
        }
      }

      // 7. Hit-test Existing Drawings for Selection / Dragging
      if (!hideAllDrawings) {
        const hit = hitTestDrawing(x, y, drawings, metrics.coordConverter)
        if (hit) {
          const d = drawings.find((item) => item.id === hit.drawingId)
          if (d && d.visible) {
            setSelectedDrawingId(d.id)
            if (!d.locked && !lockAllDrawings) {
              const cursorPt = resolveCursorPoint(x, y)
              dragRef.current = {
                mode: hit.pointIndex !== null ? "move_drawing_point" : "move_drawing",
                startX: x,
                startY: y,
                startViewport: viewport,
                drawingId: d.id,
                pointIndex: hit.pointIndex ?? undefined,
                initialPoints: d.points.map((p) => ({ ...p })),
                anchorBarIndex: cursorPt.barIndex,
                anchorPrice: cursorPt.price,
              }
            }
            return
          }
        }
      }

      // Deselect drawing when clicking empty chart space
      if (selectedDrawingId) {
        setSelectedDrawingId(null)
      }

      // 8. Check if clicking Close [✕] or grabbing the Interactive Order Price Line
      if (isNearOrderLine(x, y)) {
        if (
          trading?.hasDraftOrder &&
          trading.onClearOrderPrice &&
          x >= metrics.plotRight - 108 &&
          x <= metrics.plotRight - 86
        ) {
          trading.onClearOrderPrice()
          return
        }
        setIsDraggingOrderLine(true)
        dragRef.current = {
          mode: "order_line",
          startX: x,
          startY: y,
          startViewport: viewport,
        }
        return
      }

      // 9. Default: Pan Chart Viewport
      dragRef.current = {
        mode: "pan",
        startX: x,
        startY: y,
        startViewport: viewport,
      }
    },
    [
      trading,
      metrics,
      viewport,
      findSplitterAt,
      replay,
      candles.length,
      isZoomMode,
      activeTool,
      resolveCursorPoint,
      keepDrawing,
      commitDrawings,
      drawings,
      draftDrawing,
      hideAllDrawings,
      selectedDrawingId,
      lockAllDrawings,
      isNearOrderLine,
    ]
  )

  // Canvas Mouse Move (coalesced via requestAnimationFrame to eliminate 200Hz React render jank)
  const handleMouseMove = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const rect = e.currentTarget.getBoundingClientRect()
      const x = e.clientX - rect.left
      const y = e.clientY - rect.top
      pendingMouseRef.current = { x, y, inside: true }
      if (mouseRafRef.current === null) {
        mouseRafRef.current = window.requestAnimationFrame(() => {
          mouseRafRef.current = null
          const next = pendingMouseRef.current
          if (!next) return
          setMousePos((prev) =>
            prev.inside === next.inside &&
            Math.abs(prev.x - next.x) < 0.5 &&
            Math.abs(prev.y - next.y) < 0.5
              ? prev
              : next
          )
        })
      }

      // Box-Zoom Selection Rectangle Drag
      if (dragRef.current.mode === "zoom_box") {
        setZoomBox({
          x1: dragRef.current.startX,
          y1: dragRef.current.startY,
          x2: x,
          y2: y,
        })
        return
      }

      // Sub-Pane Splitter Height Resize
      if (dragRef.current.mode === "pane_resize" && dragRef.current.resizePaneId) {
        const dy = y - dragRef.current.startY
        const paneId = dragRef.current.resizePaneId
        const startH = dragRef.current.resizeStartHeight ?? 92
        const prevPaneId = dragRef.current.resizePrevPaneId
        const prevStartH = dragRef.current.resizePrevStartHeight ?? 92

        setIndicators((prev) =>
          prev.map((ind) => {
            if (ind.instanceId === paneId) {
              return { ...ind, paneHeight: Math.max(48, Math.min(260, Math.round(startH - dy))) }
            }
            if (prevPaneId && ind.instanceId === prevPaneId) {
              return { ...ind, paneHeight: Math.max(48, Math.min(260, Math.round(prevStartH + dy))) }
            }
            return ind
          })
        )
        return
      }

      // Update live preview of multi-point draft drawing
      if (draftDrawing && dragRef.current.mode !== "freehand_draw") {
        const pt = resolveCursorPoint(x, y)
        setDraftDrawing((prev) => {
          if (!prev) return null
          return {
            ...prev,
            points: [...prev.points.slice(0, -1), pt],
          }
        })
        return
      }

      // Freehand Brush / Highlighter Drag
      if (dragRef.current.mode === "freehand_draw" && draftDrawing) {
        const pt = resolveCursorPoint(x, y)
        setDraftDrawing((prev) => {
          if (!prev) return null
          return {
            ...prev,
            points: [...prev.points, pt],
          }
        })
        return
      }

      // Order Line Dragging (Snaps to HOSE ticks and clamps to Floor/Ceiling)
      if (dragRef.current.mode === "order_line" && trading) {
        let rawPrice = metrics.coordConverter.yToPrice(y)
        if (trading.floorPrice > 0) rawPrice = Math.max(trading.floorPrice, rawPrice)
        if (trading.ceilingPrice > 0) rawPrice = Math.min(trading.ceilingPrice, rawPrice)
        const snapped = roundToHoseTick(rawPrice)
        if (snapped > 0 && snapped !== trading.orderPrice) {
          trading.onPickPriceFromChart(snapped)
        }
        return
      }

      // Move Drawing Anchor Point
      if (
        dragRef.current.mode === "move_drawing_point" &&
        dragRef.current.drawingId &&
        dragRef.current.pointIndex !== undefined
      ) {
        const pt = resolveCursorPoint(x, y)
        const dId = dragRef.current.drawingId
        const pIdx = dragRef.current.pointIndex
        setDrawingStore((prev) => {
          const curItems =
            prev.symbol === activeSymbol ? prev.items : loadStoredDrawings(activeSymbol)
          return {
            symbol: activeSymbol,
            items: curItems.map((d) => {
              if (d.id !== dId) return d
              const nextPts = d.points.map((p, idx) => (idx === pIdx ? pt : p))
              return { ...d, points: nextPts }
            }),
            undo: prev.symbol === activeSymbol ? prev.undo : [],
            redo: prev.symbol === activeSymbol ? prev.redo : [],
          }
        })
        return
      }

      // Move Whole Drawing
      if (
        dragRef.current.mode === "move_drawing" &&
        dragRef.current.drawingId &&
        dragRef.current.initialPoints &&
        dragRef.current.anchorBarIndex !== undefined &&
        dragRef.current.anchorPrice !== undefined
      ) {
        const pt = resolveCursorPoint(x, y)
        const deltaBars = pt.barIndex - dragRef.current.anchorBarIndex
        const deltaPrice = pt.price - dragRef.current.anchorPrice
        const dId = dragRef.current.drawingId
        const initPts = dragRef.current.initialPoints

        setDrawingStore((prev) => {
          const curItems =
            prev.symbol === activeSymbol ? prev.items : loadStoredDrawings(activeSymbol)
          return {
            symbol: activeSymbol,
            items: curItems.map((d) => {
              if (d.id !== dId) return d
              return {
                ...d,
                points: initPts.map((p) => ({
                  ...p,
                  barIndex: Math.round((p.barIndex + deltaBars) * 10) / 10,
                  price: roundToHoseTick(p.price + deltaPrice),
                })),
              }
            }),
            undo: prev.symbol === activeSymbol ? prev.undo : [],
            redo: prev.symbol === activeSymbol ? prev.redo : [],
          }
        })
        return
      }

      // Pan Viewport (Bounded with clampViewport so chart never flies into blank space)
      if (dragRef.current.mode === "pan") {
        const dx = x - dragRef.current.startX
        const dy = y - dragRef.current.startY
        const startVp = dragRef.current.startViewport
        const span = Math.max(8, startVp.endIndex - startVp.startIndex)
        const barsDelta = (dx / Math.max(1, metrics.plotWidth)) * span

        const priceSpan = Math.max(1, metrics.maxPrice - metrics.minPrice)
        const priceDelta = !startVp.autoScale
          ? (dy / Math.max(1, metrics.mainPane.height)) * priceSpan
          : 0

        const clamped = clampViewport(
          startVp.startIndex - barsDelta,
          startVp.endIndex - barsDelta,
          displayCandles.length,
          settings.rightOffsetBars
        )

        setViewport((prev) => ({
          ...prev,
          ...clamped,
          manualPricePanDelta: startVp.manualPricePanDelta + priceDelta,
        }))
        return
      }

      // Scale Right Price Axis
      if (dragRef.current.mode === "price_axis") {
        const dy = y - dragRef.current.startY
        const startVp = dragRef.current.startViewport
        const factor = Math.max(
          0.25,
          Math.min(4.0, startVp.manualPriceScaleFactor * (1 + dy * 0.005))
        )
        setViewport((prev) => ({
          ...prev,
          autoScale: false,
          manualPriceScaleFactor: factor,
        }))
        return
      }

      // Scale Bottom Time Axis
      if (dragRef.current.mode === "time_axis") {
        const dx = x - dragRef.current.startX
        const startVp = dragRef.current.startViewport
        const span = Math.max(8, startVp.endIndex - startVp.startIndex)
        const newSpan = span * Math.exp(dx * 0.0035)
        const clamped = clampViewport(
          startVp.endIndex - newSpan,
          startVp.endIndex,
          displayCandles.length,
          settings.rightOffsetBars
        )
        setViewport((prev) => ({
          ...prev,
          ...clamped,
        }))
        return
      }

      // Hover Hit-Test on Drawings
      if (!hideAllDrawings) {
        const hit = hitTestDrawing(x, y, drawings, metrics.coordConverter)
        const foundHover = hit ? hit.drawingId : null
        if (foundHover !== hoveredDrawingId) {
          setHoveredDrawingId(foundHover)
        }
      }
    },
    [
      draftDrawing,
      resolveCursorPoint,
      trading,
      metrics,
      displayCandles.length,
      settings.rightOffsetBars,
      hideAllDrawings,
      drawings,
      hoveredDrawingId,
      activeSymbol,
      loadStoredDrawings,
    ]
  )

  // Canvas Mouse Up
  const handleMouseUp = useCallback(() => {
    if (dragRef.current.mode === "zoom_box") {
      if (zoomBox && Math.abs(zoomBox.x2 - zoomBox.x1) >= 16 && displayCandles.length >= 5) {
        const minX = Math.max(metrics.plotLeft, Math.min(zoomBox.x1, zoomBox.x2))
        const maxX = Math.min(metrics.plotRight, Math.max(zoomBox.x1, zoomBox.x2))
        const bStart = Math.floor(metrics.coordConverter.xToBarIndex(minX))
        const bEnd = Math.ceil(metrics.coordConverter.xToBarIndex(maxX))
        const clamped = clampViewport(
          bStart,
          Math.max(bStart + 8, bEnd),
          displayCandles.length,
          settings.rightOffsetBars
        )
        setViewport((prev) => ({
          ...prev,
          ...clamped,
          autoScale: true,
          manualPriceScaleFactor: 1,
          manualPricePanDelta: 0,
        }))
        setIsZoomMode(false)
      }
      setZoomBox(null)
    } else if (dragRef.current.mode === "freehand_draw" && draftDrawing) {
      commitDrawings([...drawings, draftDrawing])
      setSelectedDrawingId(draftDrawing.id)
      setDraftDrawing(null)
      if (!keepDrawing) setActiveTool("cursor_cross")
    } else if (
      dragRef.current.mode === "move_drawing" ||
      dragRef.current.mode === "move_drawing_point"
    ) {
      commitDrawings(drawings, true)
    }

    setIsDraggingOrderLine(false)
    dragRef.current.mode = "none"
  }, [
    zoomBox,
    displayCandles.length,
    metrics,
    settings.rightOffsetBars,
    draftDrawing,
    commitDrawings,
    drawings,
    keepDrawing,
  ])

  // Double-Click on Canvas: Reset Price Axis if on Right Axis, or Pick Order Price on Main Pane
  const handleDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const rect = e.currentTarget.getBoundingClientRect()
      const x = e.clientX - rect.left
      const y = e.clientY - rect.top

      if (x > metrics.plotRight) {
        setViewport((prev) => ({
          ...prev,
          autoScale: true,
          manualPriceScaleFactor: 1,
          manualPricePanDelta: 0,
        }))
        return
      }

      if (trading && y >= metrics.mainPane.top && y <= metrics.mainPane.bottom) {
        let rawPrice = metrics.coordConverter.yToPrice(y)
        if (trading.floorPrice > 0) rawPrice = Math.max(trading.floorPrice, rawPrice)
        if (trading.ceilingPrice > 0) rawPrice = Math.min(trading.ceilingPrice, rawPrice)
        const picked = roundToHoseTick(rawPrice)
        if (picked > 0) {
          trading.onPickPriceFromChart(picked)
        }
      }
    },
    [metrics, trading]
  )

  // Date Range Selection Handler (1D, 5D, 1M, 3M, 6M, YTD, 1Y, 5Y, ALL)
  const handleSelectDateRange = useCallback(
    (range: TvDateRange) => {
      setActiveDateRange(range)
      if (displayCandles.length === 0) return
      const vpRange = computeRangeViewport(
        displayCandles,
        range,
        settings.rightOffsetBars,
        timeframe,
        compact
      )
      setViewport((prev) => ({
        ...prev,
        ...vpRange,
        autoScale: true,
        manualPriceScaleFactor: 1,
        manualPricePanDelta: 0,
      }))
    },
    [displayCandles, settings.rightOffsetBars, timeframe, compact]
  )

  // Comparison Series Toggle
  const handleToggleComparison = useCallback(
    async (compSym: string, compName: string, compColor: string) => {
      const existing = comparisons.find((c) => c.symbol === compSym)
      if (existing) {
        setComparisons((prev) => prev.filter((c) => c.symbol !== compSym))
        return
      }
      const compCandles = await fetchTimeframeCandles(compSym, timeframe)
      if (compCandles.length > 0) {
        setComparisons((prev) => [
          ...prev,
          {
            symbol: compSym,
            name: compName,
            color: compColor,
            candles: compCandles,
            visible: true,
          },
        ])
      }
    },
    [comparisons, timeframe]
  )

  // Snapshot Export (Download PNG)
  const handleTakeSnapshot = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    try {
      const url = canvas.toDataURL("image/png")
      const link = document.createElement("a")
      const vnToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date())
      link.download = `AIInvest_${activeSymbol}_${timeframe}_${vnToday}.png`
      link.href = url
      link.click()
    } catch {
      // ignore
    }
  }, [activeSymbol, timeframe])

  // Fullscreen Toggle (Synchronized with Browser Fullscreen API + Clean Fallback)
  const handleToggleFullscreen = useCallback(() => {
    const el = containerRef.current
    if (!el) return
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null
      webkitExitFullscreen?: () => Promise<void> | void
    }
    const activeFs = document.fullscreenElement ?? doc.webkitFullscreenElement ?? null
    if (!activeFs && !isFullscreen) {
      const req =
        el.requestFullscreen?.bind(el) ??
        (el as HTMLElement & { webkitRequestFullscreen?: () => Promise<void> })
          .webkitRequestFullscreen?.bind(el)
      if (req) {
        Promise.resolve(req())
          .then(() => setIsFullscreen(true))
          .catch(() => setIsFullscreen(true))
      } else {
        setIsFullscreen(true)
      }
    } else {
      if (activeFs) {
        const exit =
          document.exitFullscreen?.bind(document) ?? doc.webkitExitFullscreen?.bind(doc)
        Promise.resolve(exit?.()).catch(() => {})
      }
      setIsFullscreen(false)
    }
  }, [isFullscreen])

  // Selected Drawing Object
  const selectedDrawing = useMemo(
    () => drawings.find((d) => d.id === selectedDrawingId) ?? null,
    [drawings, selectedDrawingId]
  )

  // Dynamic Cursor CSS
  const canvasCursorClass = useMemo(() => {
    if (mousePos.x > canvasSize.width - PRICE_AXIS_WIDTH) return "cursor-ns-resize"
    if (mousePos.y > canvasSize.height - TIME_AXIS_HEIGHT) return "cursor-ew-resize"
    if (findSplitterAt(mousePos.x, mousePos.y)) return "cursor-row-resize"
    if (isZoomMode) return "cursor-zoom-in"
    if (isDraggingOrderLine || isNearOrderLine(mousePos.x, mousePos.y)) return "cursor-ns-resize"
    if (hoveredDrawingId) return "cursor-move"
    if (activeTool === "cursor_arrow") return "cursor-default"
    if (activeTool === "cursor_dot") return "cursor-cell"
    if (activeTool === "cursor_eraser") return "cursor-pointer"
    return "cursor-crosshair"
  }, [
    mousePos,
    canvasSize.width,
    canvasSize.height,
    findSplitterAt,
    isZoomMode,
    isDraggingOrderLine,
    isNearOrderLine,
    hoveredDrawingId,
    activeTool,
  ])

  return (
    <div
      ref={containerRef}
      data-name="tv-chart-root"
      style={{
        height: isFullscreen ? "100dvh" : fillHeight ? "100%" : `${height}px`,
      }}
      className={`relative flex flex-col overflow-hidden select-none transition-colors bg-[var(--color-surface)] text-[var(--color-ink)] ${
        isFullscreen
          ? "fixed inset-0 z-[120] rounded-none border-0"
          : frameless
            ? "isolate rounded-none border-0 flex-1 min-h-0"
            : "isolate rounded-[10px] border border-[var(--color-line)]"
      } ${className}`}
    >
      {/* 1. Top Header Toolbar (or Sleek Compact Bar when embedded in Market Pulse) */}
      {isEmbeddedCompact ? (
        <div className="flex items-center justify-between gap-2 px-2.5 h-8 border-b border-[var(--color-line)] bg-[var(--color-paper)]/50 text-[var(--color-ink)] text-[11px] shrink-0">
          <div className="flex items-center gap-1">
            {(["15m", "1H", "1D", "1W", "1M"] as TvTimeframe[]).map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => {
                  setTimeframe(tf)
                  setActiveDateRange(null)
                }}
                className={`px-1.5 py-0.5 rounded-[4px] font-mono text-[10.5px] font-semibold transition-colors ${
                  timeframe === tf
                    ? "bg-[var(--color-ink)] text-[var(--color-paper)]"
                    : "text-[var(--color-ink-2)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)]"
                }`}
              >
                {tf}
              </button>
            ))}
            <div className="w-px h-3.5 bg-[var(--color-line)] mx-0.5" />
            <button
              type="button"
              onClick={() => setChartStyle((s) => (s === "area" ? "candles" : "area"))}
              className="px-1.5 py-0.5 rounded-[4px] text-[10.5px] font-medium text-[var(--color-ink-2)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)]"
              title="Chuyển đổi Nến / Miền"
            >
              {chartStyle === "area" ? "Miền" : "Nến"}
            </button>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                const defaultBars = Math.min(displayCandles.length, timeframe === "1D" ? 65 : 90)
                setViewport((vp) => ({
                  ...vp,
                  startIndex: Math.max(0, displayCandles.length - defaultBars),
                  endIndex: displayCandles.length - 1 + settings.rightOffsetBars,
                  autoScale: true,
                  manualPriceScaleFactor: 1,
                  manualPricePanDelta: 0,
                }))
              }}
              title="Đặt lại khung nhìn mặc định"
              className="px-1.5 py-0.5 rounded-[4px] text-[11px] font-medium text-[var(--color-ink-2)] hover:bg-[var(--color-soft)]"
            >
              ↺
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingIndicatorId(null)
                setIndicatorsModalOpen(true)
              }}
              className="px-1.5 py-0.5 rounded-[4px] text-[10.5px] font-medium text-[var(--color-ink-2)] hover:bg-[var(--color-soft)]"
            >
              Chỉ báo
            </button>
            <button
              type="button"
              onClick={handleToggleFullscreen}
              title="Mở toàn màn hình (Nhấn Esc để thu nhỏ)"
              className="px-1.5 py-0.5 rounded-[4px] bg-[var(--color-soft)] text-[var(--color-ink)] hover:bg-[var(--color-ink)] hover:text-[var(--color-paper)] font-semibold text-[10.5px] transition-colors"
            >
              ⤢ Mở rộng
            </button>
          </div>
        </div>
      ) : (
        <TopHeaderToolbar
          symbol={activeSymbol}
          timeframe={timeframe}
          chartStyle={chartStyle}
          indicators={indicators}
          favoriteIds={favoriteIds}
          comparisons={comparisons}
          replay={replay}
          canUndo={undoStack.length > 0}
          canRedo={redoStack.length > 0}
          isFullscreen={isFullscreen}
          isDark={isDark}
          hideSymbolSearch={hideSymbolSearch}
          minimalChrome={minimalChrome && !isFullscreen}
          externalReplayMode={externalReplayMode}
          showDrawingTools={showDrawingTools}
          onToggleDrawingTools={() => setShowDrawingTools((v) => !v)}
          onSymbolChange={(nextSym) => {
            const clean = nextSym.trim().toUpperCase()
            if (!clean) return
            if (trading?.onSymbolChange) {
              trading.onSymbolChange(clean)
            } else {
              setOverrideSymbol({ propSymbol: propSymbolUpper, selected: clean })
            }
          }}
          onTimeframeChange={(tf) => {
            setTimeframe(tf)
            setActiveDateRange(null)
          }}
          onChartStyleChange={setChartStyle}
          onOpenIndicatorsModal={() => {
            setEditingIndicatorId(null)
            setIndicatorsModalOpen(true)
          }}
          onQuickToggleIndicator={(id: TvIndicatorId) => {
            setIndicators((prev) => {
              const exists = prev.find((i) => i.id === id)
              if (exists) {
                return prev.filter((i) => i.instanceId !== exists.instanceId)
              }
              const meta = getIndicatorMetadata(id)
              if (meta.category === "strategy") {
                setStrategyTesterOpen(true)
              }
              return [...prev, createIndicatorInstance(id)]
            })
          }}
          onToggleComparison={handleToggleComparison}
          onToggleReplay={() =>
            setReplay((prev) => ({
              ...prev,
              active: !prev.active,
              selectingStartBar: !prev.active,
              playing: false,
              cutoffIndex: Math.max(10, candles.length - 15),
            }))
          }
          onReplaySelectCut={() =>
            setReplay((prev) => ({ ...prev, selectingStartBar: true, playing: false }))
          }
          onReplayPlayPause={() =>
            setReplay((prev) => ({ ...prev, playing: !prev.playing, selectingStartBar: false }))
          }
          onReplayStep={() =>
            setReplay((prev) => ({
              ...prev,
              playing: false,
              cutoffIndex: Math.min(candles.length - 1, prev.cutoffIndex + 1),
            }))
          }
          onReplaySpeedChange={(ms) => setReplay((prev) => ({ ...prev, speedMs: ms }))}
          onUndo={performUndo}
          onRedo={performRedo}
          onOpenObjectTree={() => setObjectTreeOpen(true)}
          onOpenSettings={() => setSettingsModalOpen(true)}
          onToggleFullscreen={handleToggleFullscreen}
          onTakeSnapshot={handleTakeSnapshot}
        />
      )}

      {/* 2. Middle Workspace: Left Drawing Toolbar (On-Demand in Minimal Mode) + Multi-Pane Canvas Stage */}
      <div className="flex-1 flex min-h-0 relative overflow-hidden">
        {!isEmbeddedCompact && (showDrawingTools || !minimalChrome || isFullscreen) && (
          <LeftDrawingToolbar
            activeTool={activeTool}
            magnetMode={magnetMode}
            keepDrawing={keepDrawing}
            lockAllDrawings={lockAllDrawings}
            hideAllDrawings={hideAllDrawings}
            drawingsCount={drawings.length}
            isZoomMode={isZoomMode}
            isDark={isDark}
            onSelectTool={(tool) => {
              setIsZoomMode(false)
              setZoomBox(null)
              setActiveTool(tool)
              setDraftDrawing(null)
            }}
            onCycleMagnetMode={() =>
              setMagnetMode((m) => (m === "off" ? "weak" : m === "weak" ? "strong" : "off"))
            }
            onToggleKeepDrawing={() => setKeepDrawing((v) => !v)}
            onToggleLockAll={() => setLockAllDrawings((v) => !v)}
            onToggleHideAll={() => setHideAllDrawings((v) => !v)}
            onClearDrawings={() => {
              commitDrawings([])
              setSelectedDrawingId(null)
            }}
            onClearIndicators={() => setIndicators([])}
            onZoomIn={() => zoomByFactor(0.78)}
            onZoomOut={() => zoomByFactor(1.28)}
            onToggleZoomMode={() => {
              setIsZoomMode((v) => !v)
              setZoomBox(null)
              setDraftDrawing(null)
              setActiveTool("cursor_cross")
            }}
          />
        )}

        {/* Canvas Container */}
        <div
          ref={canvasWrapperRef}
          className="group/tvcanvas flex-1 relative min-w-0 min-h-0 overflow-hidden"
        >
          {/* Floating Contextual Drawing Toolbar (when a drawing is selected) */}
          {selectedDrawing && (
            <FloatingDrawingToolbar
              drawing={selectedDrawing}
              isDark={isDark}
              onUpdate={(patch) => {
                commitDrawings(
                  drawings.map((d) => (d.id === selectedDrawing.id ? { ...d, ...patch } : d))
                )
              }}
              onClone={() => {
                const cloned: TvDrawingObject = {
                  ...selectedDrawing,
                  id: `draw_${Date.now()}`,
                  points: selectedDrawing.points.map((p) => ({
                    ...p,
                    barIndex: p.barIndex + 3,
                  })),
                  createdAt: Date.now(),
                }
                commitDrawings([...drawings, cloned])
                setSelectedDrawingId(cloned.id)
              }}
              onDelete={() => {
                commitDrawings(drawings.filter((d) => d.id !== selectedDrawing.id))
                setSelectedDrawingId(null)
              }}
              onClose={() => setSelectedDrawingId(null)}
            />
          )}

          {/* Top-Left Pane Legend + Sub-Pane Headers + Floating Zoom/Pan Controls */}
          <PaneLegend
            symbol={activeSymbol}
            stockName={trading?.stockName}
            exchange={trading?.exchange || "HOSE"}
            timeframe={timeframe}
            activeCandle={activeCandle}
            prevCandle={prevCandle}
            settings={settings}
            trading={trading}
            overlayIndicators={overlayIndicators}
            subPanes={metrics.subPanes}
            comparisons={comparisons}
            hoveredBarIndex={hoveredBarIndex}
            precision={effectivePrecision}
            compact={isEmbeddedCompact}
            hideSymbolHeader={hideLegendSymbol && !isFullscreen}
            hideQuickTrade={hideQuickTrade && !isFullscreen}
            defaultCollapseStudies={defaultCollapseStudies}
            minimalLegend={minimalChrome && !isFullscreen}
            isHovering={mousePos.inside}
            onToggleIndicatorVisible={(instanceId) =>
              setIndicators((prev) =>
                prev.map((i) => (i.instanceId === instanceId ? { ...i, visible: !i.visible } : i))
              )
            }
            onRemoveIndicator={(instanceId) =>
              setIndicators((prev) => prev.filter((i) => i.instanceId !== instanceId))
            }
            onToggleIndicatorCollapsed={(instanceId) =>
              setIndicators((prev) =>
                prev.map((i) =>
                  i.instanceId === instanceId ? { ...i, collapsed: !i.collapsed } : i
                )
              )
            }
            onToggleIndicatorMaximized={(instanceId) =>
              setIndicators((prev) =>
                prev.map((i) =>
                  i.instanceId === instanceId ? { ...i, maximized: !i.maximized } : i
                )
              )
            }
            onOpenIndicatorSettings={(instanceId) => {
              setEditingIndicatorId(instanceId)
              setIndicatorsModalOpen(true)
            }}
            onOpenIndicatorsModal={() => {
              setEditingIndicatorId(null)
              setIndicatorsModalOpen(true)
            }}
            onRemoveComparison={(compSym) =>
              setComparisons((prev) => prev.filter((c) => c.symbol !== compSym))
            }
            onZoomIn={() => zoomByFactor(0.78)}
            onZoomOut={() => zoomByFactor(1.28)}
            onPanLeft={() => panByDirection(-1)}
            onPanRight={() => panByDirection(1)}
            onResetView={() => {
              const defaultBars = Math.min(displayCandles.length, 95)
              setViewport((vp) => ({
                ...vp,
                startIndex: Math.max(0, displayCandles.length - defaultBars),
                endIndex: displayCandles.length - 1 + settings.rightOffsetBars,
                autoScale: true,
                manualPriceScaleFactor: 1,
                manualPricePanDelta: 0,
              }))
            }}
          />

          {/* Floating Bar Replay Control Bar */}
          {replay.active && (
            <div className="absolute bottom-[68px] left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 px-2.5 py-1 rounded-[7px] border border-[var(--color-line-strong)] bg-[var(--color-surface)]/97 text-[var(--color-ink)] shadow-lg text-[11.5px] font-medium whitespace-nowrap">
              <span className="font-semibold text-[var(--color-mineral)] px-1">⏪ Replay</span>
              <div className="w-px h-3.5 bg-[var(--color-line)]" />
              <button
                type="button"
                onClick={() =>
                  setReplay((prev) => ({ ...prev, selectingStartBar: true, playing: false }))
                }
                className={`px-2 py-0.5 rounded-[5px] transition-colors ${
                  replay.selectingStartBar
                    ? "bg-[var(--color-ink)] text-[var(--color-paper)]"
                    : "hover:bg-[var(--color-soft)]"
                }`}
              >
                ✂ Chọn điểm cắt
              </button>
              <button
                type="button"
                onClick={() =>
                  setReplay((prev) => ({
                    ...prev,
                    playing: !prev.playing,
                    selectingStartBar: false,
                  }))
                }
                className="px-2.5 py-0.5 rounded-[5px] bg-[var(--color-ink)] text-[var(--color-paper)] font-semibold hover:opacity-90 transition-opacity"
              >
                {replay.playing ? "⏸ Tạm dừng" : "▶ Phát"}
              </button>
              <button
                type="button"
                onClick={() =>
                  setReplay((prev) => ({
                    ...prev,
                    playing: false,
                    cutoffIndex: Math.min(candles.length - 1, prev.cutoffIndex + 1),
                  }))
                }
                title="Tiến thêm 1 nến"
                className="px-2 py-0.5 rounded-[5px] hover:bg-[var(--color-soft)] transition-colors"
              >
                ⏭ +1 nến
              </button>
              <select
                value={replay.speedMs}
                onChange={(e) =>
                  setReplay((prev) => ({ ...prev, speedMs: Number(e.target.value) }))
                }
                aria-label="Tốc độ phát Replay"
                className="px-1.5 py-0.5 rounded-[5px] border border-[var(--color-line)] bg-[var(--color-soft)] text-[var(--color-ink)] text-[11px] font-mono outline-none"
              >
                <option value={1000}>0,5x</option>
                <option value={650}>1x</option>
                <option value={320}>2x</option>
                <option value={140}>4x</option>
              </select>
              <div className="w-px h-3.5 bg-[var(--color-line)]" />
              <button
                type="button"
                onClick={() =>
                  setReplay((prev) => ({
                    ...prev,
                    active: false,
                    playing: false,
                    selectingStartBar: false,
                  }))
                }
                title="Đóng chế độ Replay"
                className="px-1.5 py-0.5 rounded-[5px] text-[var(--color-loss)] hover:bg-[var(--color-loss-soft)] font-semibold transition-colors"
              >
                ✕
              </button>
            </div>
          )}

          {/* Loading Badge */}
          {loadingData && (
            <div className="absolute top-2.5 right-24 z-20 px-2.5 py-0.5 rounded-full border border-[var(--color-line)] bg-[var(--color-surface)]/95 text-[var(--color-ink-2)] text-[11px] font-medium shadow-xs">
              Đang tải {activeSymbol} ({timeframe})…
            </div>
          )}

          {/* Box-Zoom Mode Hint Banner */}
          {isZoomMode && (
            <div className="absolute bottom-9 right-24 z-20 px-2.5 py-1 rounded-[6px] bg-[var(--color-ink)] text-[var(--color-paper)] text-[11px] font-medium shadow-sm flex items-center gap-2">
              <span>Kéo chuột quét vùng trên biểu đồ để phóng to</span>
              <button
                type="button"
                onClick={() => {
                  setIsZoomMode(false)
                  setZoomBox(null)
                }}
                className="underline text-[10px] opacity-85 hover:opacity-100"
              >
                Hủy (Esc)
              </button>
            </div>
          )}

          {/* Honest Sub-Daily Fallback Disclosure */}
          {!loadingData &&
            candles.length >= 2 &&
            !["1D", "1W", "1M", "3M", "6M", "12M"].includes(timeframe) &&
            candles[candles.length - 1].timestamp - candles[candles.length - 2].timestamp >= 12 * 3600 * 1000 && (
              <div className="pointer-events-none absolute top-2 right-20 z-20 rounded-[5px] border border-[var(--color-ref)]/30 bg-[var(--color-surface)]/92 px-2 py-0.5 text-[10.5px] font-medium text-[var(--color-ref)]">
                Chưa có nến {timeframe} từ sàn · Đang hiển thị nến 1D thực tế
              </div>
            )}

          {/* Active Drawing Tool Hint Banner */}
          {!isZoomMode && !activeTool.startsWith("cursor_") && (
            <div className="absolute bottom-9 right-24 z-20 px-2.5 py-1 rounded-[6px] bg-[var(--color-ink)] text-[var(--color-paper)] text-[11px] font-medium shadow-sm flex items-center gap-2">
              <span>
                Đang vẽ: <strong>{TV_DRAWING_TOOL_MAP[activeTool]?.viName}</strong>{" "}
                {draftDrawing
                  ? `(Đã chấm ${draftDrawing.points.length - 1}/${TV_DRAWING_TOOL_MAP[activeTool]?.requiredPoints} điểm)`
                  : "(Nhấp chuột lên biểu đồ để đặt điểm neo)"}
              </span>
              <button
                type="button"
                onClick={() => {
                  setDraftDrawing(null)
                  setActiveTool("cursor_cross")
                }}
                className="underline text-[10px] opacity-85 hover:opacity-100"
              >
                Hủy (Esc)
              </button>
            </div>
          )}

          {/* High-DPI Multi-Pane HTML5 Canvas */}
          <canvas
            ref={canvasRef}
            style={{
              width: `${canvasSize.width}px`,
              height: `${canvasSize.height}px`,
            }}
            className={`absolute inset-0 block touch-none ${canvasCursorClass}`}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={() => {
              if (mouseRafRef.current !== null) {
                window.cancelAnimationFrame(mouseRafRef.current)
                mouseRafRef.current = null
              }
              pendingMouseRef.current = null
              setMousePos((m) => (m.inside ? { ...m, inside: false } : m))
              handleMouseUp()
            }}
            onDoubleClick={handleDoubleClick}
          />
        </div>
      </div>

      {/* 2.5 Docked Strategy Tester Backtest Panel (when any TradingView Strategy is active) */}
      <StrategyTesterPanel
        strategyIndicators={strategyIndicators}
        isDark={isDark}
        isOpen={strategyTesterOpen}
        onToggleOpen={() => setStrategyTesterOpen((v) => !v)}
        onOpenSettings={(instanceId) => {
          setEditingIndicatorId(instanceId)
          setIndicatorsModalOpen(true)
        }}
        onRemoveStrategy={(instanceId) =>
          setIndicators((prev) => prev.filter((i) => i.instanceId !== instanceId))
        }
      />

      {/* 3. Bottom Date Ranges & Scale Mode Toolbar (Omitted in Minimal Execution Mode or External Replay) */}
      {!isEmbeddedCompact && !externalReplayMode && (!minimalChrome || isFullscreen) && (
        <BottomToolbar
          activeRange={activeDateRange}
          scaleMode={viewport.scaleMode}
          autoScale={viewport.autoScale}
          isDark={isDark}
          trading={trading}
          onSelectDateRange={handleSelectDateRange}
          onToggleScaleMode={(mode: TvScaleMode) =>
            setViewport((vp) => ({ ...vp, scaleMode: mode }))
          }
          onToggleAutoScale={() =>
            setViewport((vp) => ({
              ...vp,
              autoScale: !vp.autoScale,
              manualPriceScaleFactor: 1,
              manualPricePanDelta: 0,
            }))
          }
          onGoToLatest={() => {
            const span = Math.max(20, viewport.endIndex - viewport.startIndex)
            const end = displayCandles.length - 1 + settings.rightOffsetBars
            setViewport((vp) => ({
              ...vp,
              startIndex: Math.max(0, end - span),
              endIndex: end,
            }))
          }}
        />
      )}

      {/* 4. Modals: Indicators, Metrics & Strategies (287+ Unlocked Items), Object Tree & Data Window, Chart Settings */}
      {indicatorsModalOpen && <IndicatorsModal
        isOpen={indicatorsModalOpen}
        isDark={isDark}
        activeIndicators={indicators}
        initialEditingInstanceId={editingIndicatorId}
        favoriteIds={favoriteIds}
        customScripts={customScripts}
        onClose={() => {
          setIndicatorsModalOpen(false)
          setEditingIndicatorId(null)
        }}
        onAddIndicator={(id, customDef) => {
          const meta = getIndicatorMetadata(id)
          if (meta.category === "strategy") {
            setStrategyTesterOpen(true)
          }
          const existingSame = indicators.filter((i) => i.id === id)
          if (!customDef && id === "VIP_HUD_DE_TE" && existingSame.length > 0) {
            const firstMode = Math.round(existingSame[0].params.mode ?? 0)
            const nextMode = existingSame.length % 2 === 1 ? (firstMode === 0 ? 1 : 0) : firstMode
            const inst = createIndicatorInstance(id, { mode: nextMode })
            setIndicators((prev) => [...prev, inst])
          } else if (
            !customDef &&
            meta.allowMultiple &&
            existingSame.length > 0 &&
            meta.params.some((p) => p.key === "length")
          ) {
            const periods = [20, 50, 100, 200]
            const colors = ["#2962FF", "#FF6D00", "#9C27B0", "#00897B"]
            const idx = existingSame.length % periods.length
            const inst = createIndicatorInstance(id, { length: periods[idx] }, colors[idx])
            setIndicators((prev) => [...prev, inst])
          } else {
            setIndicators((prev) => [
              ...prev,
              createIndicatorInstance(id, undefined, undefined, customDef),
            ])
          }
        }}
        onUpdateIndicator={(instanceId, patch) =>
          setIndicators((prev) =>
            prev.map((i) => (i.instanceId === instanceId ? { ...i, ...patch } : i))
          )
        }
        onRemoveIndicator={(instanceId) =>
          setIndicators((prev) => prev.filter((i) => i.instanceId !== instanceId))
        }
        onResetDefaults={() => setIndicators(DEFAULT_ACTIVE_INDICATORS)}
        onToggleFavorite={(id) =>
          setFavoriteIds((prev) =>
            prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
          )
        }
        onCreateCustomScript={(script) => {
          registerCustomScripts([script])
          setCustomScripts((prev) => [script, ...prev.filter((s) => s.id !== script.id)])
        }}
        onDeleteCustomScript={(scriptId) => {
          setCustomScripts((prev) => prev.filter((s) => s.id !== scriptId))
          setIndicators((prev) => prev.filter((i) => i.id !== scriptId))
        }}
      />}

      {objectTreeOpen && <ObjectTreeModal
        isOpen={objectTreeOpen}
        isDark={isDark}
        symbol={activeSymbol}
        activeCandle={activeCandle}
        hoveredBarIndex={hoveredBarIndex}
        trading={trading}
        indicators={computedIndicators}
        drawings={drawings}
        selectedDrawingId={selectedDrawingId}
        onClose={() => setObjectTreeOpen(false)}
        onSelectDrawing={(id) => setSelectedDrawingId(id)}
        onUpdateDrawing={(id, patch) =>
          commitDrawings(drawings.map((d) => (d.id === id ? { ...d, ...patch } : d)))
        }
        onDeleteDrawing={(id) => {
          commitDrawings(drawings.filter((d) => d.id !== id))
          if (selectedDrawingId === id) setSelectedDrawingId(null)
        }}
        onToggleIndicatorVisible={(instanceId) =>
          setIndicators((prev) =>
            prev.map((i) => (i.instanceId === instanceId ? { ...i, visible: !i.visible } : i))
          )
        }
        onRemoveIndicator={(instanceId) =>
          setIndicators((prev) => prev.filter((i) => i.instanceId !== instanceId))
        }
        onClearAllDrawings={() => {
          commitDrawings([])
          setSelectedDrawingId(null)
        }}
      />}

      {settingsModalOpen && <ChartSettingsModal
        isOpen={settingsModalOpen}
        settings={effectiveSettings}
        onClose={() => setSettingsModalOpen(false)}
        onUpdateSettings={(patch) => setSettings((prev) => ({ ...prev, ...patch }))}
        onResetSettings={() => setSettings(DEFAULT_TV_CHART_SETTINGS)}
      />}
    </div>
  )
}
