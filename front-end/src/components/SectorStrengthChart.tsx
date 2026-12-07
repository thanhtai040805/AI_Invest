"use client"

import { Fragment, useEffect, useMemo, useRef, useState } from "react"
import { Button, PercentChange } from "@/components/ui"
import { Link } from "@/lib/router"
import {
  SECTOR_COLOR_PALETTE,
  formatSectorName,
  formatShortSectorName,
  getSectorColor,
} from "@/lib/sector-weights"
import {
  computeEndpointLabelLayout,
  computeSectorRsAxisBounds,
  computeSectorStrengthSeries,
  resolveDefaultSelectedSectors,
  type RelativeStrengthFormula,
} from "@/lib/sector-strength"
import { formatVnDateIso, computeTradingSession, resolveLiveSessionDate } from "@/lib/trading-session"
import { useRealtimeMarket } from "@/lib/use-realtime"

export interface TopSectorStock {
  symbol: string
  name: string
  price: number
  changePct: number | null
  rs20d: number
}

export interface SectorStrengthItem {
  sector: string
  label?: string
  count: number
  liquidMembers?: number
  dailyReturns: number[]
  latestChangePct: number | null
  weighting?: "cap" | "equal"
  capCoverage?: number
  degraded?: boolean
  topStocks: TopSectorStock[]
}

export interface SectorStrengthPayload {
  dates?: string[]
  vnindexReturns?: number[]
  sectors?: SectorStrengthItem[]
  taxonomy?: string
  method?: string
  rsFormula?: RelativeStrengthFormula
  weighting?: "cap" | "equal" | "mixed"
  degraded?: boolean
  source?: string
  asOf?: string | null
}

const TIMEFRAMES: Record<string, number> = {
  "1 Tháng": 20,
  "3 Tháng": 60,
  "6 Tháng": 120,
  "1 Năm": 240,
}

const TIMEFRAME_PILLS: Array<{ value: string; short: string }> = [
  { value: "1 Tháng", short: "1T" },
  { value: "3 Tháng", short: "3T" },
  { value: "6 Tháng", short: "6T" },
  { value: "1 Năm", short: "1N" },
]

function formatDateVi(isoDate: string): string {
  const parts = isoDate.slice(0, 10).split("-")
  if (parts.length !== 3) return isoDate
  return `${parts[2]}/${parts[1]}/${parts[0]}`
}

function formatShortDateVi(isoDate: string): string {
  const parts = isoDate.slice(0, 10).split("-")
  if (parts.length !== 3) return isoDate
  return `${parts[2]}/${parts[1]}`
}

function SectorMethodologyPopover({
  groupCount,
  rsFormula,
  weighting,
}: {
  groupCount: number
  rsFormula: RelativeStrengthFormula
  weighting: "cap_25" | "equal"
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false)
    }
    document.addEventListener("mousedown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("mousedown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [open])

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        aria-label="Phương pháp tính sức mạnh ngành"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex h-7 items-center gap-1 rounded-[6px] px-2 text-[12px] font-medium transition-colors whitespace-nowrap ${
          open ? "bg-soft text-ink" : "text-secondary hover:bg-soft/75 hover:text-ink"
        }`}
      >
        <span className="font-mono text-[11px] text-muted" aria-hidden>
          ⓘ
        </span>
        <span>Phương pháp</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Phương pháp định lượng dòng tiền ngành"
          className="popover-enter absolute right-0 top-full mt-2 z-30 w-[340px] sm:w-[380px] rounded-[8px] border border-line-strong bg-surface shadow-[0_14px_34px_rgba(24,32,29,0.14)] divide-y divide-line text-left"
        >
          <div className="px-4 py-3">
            <div className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted">
              1 · Vũ trụ thanh khoản
            </div>
            <p className="mt-1 text-[12px] leading-relaxed text-secondary">
              Phân loại <strong className="font-mono text-ink">{groupCount}</strong> chủ đề ngành từ các mã HOSE có GTGD bình quân 20 phiên{" "}
              <span className="font-mono text-ink">≥ 3 tỷ đồng/phiên</span>.
            </p>
          </div>
          <div className="px-4 py-3">
            <div className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted">
              2 · Trọng số ({weighting === "cap_25" ? "Vốn hóa trần 25%" : "Bình quân đều"})
            </div>
            <p className="mt-1 text-[12px] leading-relaxed text-secondary">
              Giới hạn tối đa <span className="font-mono text-ink">25%</span> tỷ trọng cho một cổ phiếu trụ trong ngành; tự động chuyển về bình quân đều nếu độ phủ vốn hóa{" "}
              <span className="font-mono text-ink">&lt; 95%</span>.
            </p>
          </div>
          <div className="px-4 py-3">
            <div className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted">
              3 · Sức mạnh Tương đối (RS)
            </div>
            <div className="mt-1 inline-block rounded-[4px] bg-soft px-2 py-0.5 font-mono text-[11px] text-mineral">
              {rsFormula === "ratio" ? "RS = (1 + R_ngành) / (1 + R_VNI) − 1" : "RS = R_ngành − R_VNI"}
            </div>
            <p className="mt-1.5 text-[12px] leading-relaxed text-secondary">
              Giá trị <span className="font-mono text-gain">&gt; 0%</span> thể hiện dòng tiền nhóm ngành vượt trội VN-Index trong khung thời gian đang chọn.
            </p>
          </div>
        </div>
      )}
    </div>
  )
}

export function SectorStrengthChart({
  data,
  loading,
  timeframe: controlledTimeframe,
  onTimeframeChange,
  rsFormula = "ratio",
  onRsFormulaChange,
  requestedWeighting = "cap_25",
  onWeightingChange,
}: {
  data?: SectorStrengthPayload | null
  loading?: boolean
  timeframe?: string
  onTimeframeChange?: (tf: string) => void
  rsFormula?: RelativeStrengthFormula
  onRsFormulaChange?: (next: RelativeStrengthFormula) => void
  requestedWeighting?: "cap_25" | "equal"
  onWeightingChange?: (next: "cap_25" | "equal") => void
}) {
  const {
    heatmap: liveHeatmap,
    indices: liveIndices,
    heatmapLive,
    isLive: indicesLive,
  } = useRealtimeMarket(undefined, { snapshot: false })
  const [internalTimeframe, setInternalTimeframe] = useState<string>("1 Tháng")
  const timeframe = controlledTimeframe ?? internalTimeframe
  const setTimeframe = onTimeframeChange ?? setInternalTimeframe

  const [selectionMode, setSelectionMode] = useState<"focus" | "all" | "custom">("focus")
  const [customSectors, setCustomSectors] = useState<string[]>([])
  const [clampOutliers, setClampOutliers] = useState<boolean>(true)
  const [hoveredSector, setHoveredSector] = useState<string | null>(null)
  const [hoveredDateIdx, setHoveredDateIdx] = useState<number | null>(null)
  const [popupPos, setPopupPos] = useState<{ x: number; y: number }>({ x: 24, y: 24 })
  const chartContainerRef = useRef<HTMLDivElement>(null)

  const liveSectorChangeMap = useMemo(() => {
    const map = new Map<string, number>()
    const list = Array.isArray(liveHeatmap?.sectors) ? liveHeatmap!.sectors! : []
    for (const s of list) {
      const code = String(s.sector ?? s.name ?? "")
      const rawChg = s.change ?? s.change_pct ?? s.changePct
      if (code && rawChg != null && Number.isFinite(Number(rawChg))) {
        map.set(code, Number(rawChg))
      }
    }
    return map
  }, [liveHeatmap])

  const rawSectors = useMemo(() => {
    const list = Array.isArray(data?.sectors) ? data!.sectors! : []
    return list.filter((s) => s.sector && s.sector !== "OTHER_INDUSTRIALS" && s.count > 0)
  }, [data])

  const windowSize = TIMEFRAMES[timeframe] ?? 20
  const liveHeatmapTs = liveHeatmap?.lastUpdate ?? liveHeatmap?.asOf ?? null
  const liveIndicesTs = liveIndices?.lastUpdate ?? null
  const liveVnIndexPct = liveIndices?.vnIndexPct ?? null

  const computed = useMemo(() => {
    const allDates = Array.isArray(data?.dates) ? data!.dates! : []
    const allVn = Array.isArray(data?.vnindexReturns) ? data!.vnindexReturns! : []
    const liveDate = resolveLiveSessionDate(
      formatVnDateIso(liveHeatmapTs ?? liveIndicesTs),
      computeTradingSession(),
    )
    const isRealtimeActive = Boolean((heatmapLive || indicesLive) && liveDate)

    const result = computeSectorStrengthSeries({
      dates: allDates,
      vnindexReturns: allVn,
      sectors: rawSectors,
      windowSize,
      formula: rsFormula,
      live: isRealtimeActive
        ? {
            isLive: true,
            liveDate,
            vnIndexPct:
              liveVnIndexPct != null && Number.isFinite(Number(liveVnIndexPct))
                ? Number(liveVnIndexPct)
                : null,
            sectorChangeMap: liveSectorChangeMap,
          }
        : null,
    })

    return {
      dates: result.dates,
      liveAppended: result.liveAppended,
      series: result.series.map((item) => ({
        ...item,
        label: item.label || formatSectorName(item.sector),
        shortLabel: formatShortSectorName(item.sector),
        baseColor: getSectorColor(item.sector),
      })),
    }
  }, [
    data,
    rawSectors,
    windowSize,
    rsFormula,
    liveSectorChangeMap,
    liveHeatmapTs,
    liveIndicesTs,
    liveVnIndexPct,
    heatmapLive,
    indicesLive,
  ])

  const defaultFocusSectors = useMemo(
    () => resolveDefaultSelectedSectors(computed.series, 5, 3),
    [computed.series],
  )
  const defaultFocusSet = useMemo(() => new Set(defaultFocusSectors), [defaultFocusSectors])

  const selectedSectors = useMemo(() => {
    if (selectionMode === "focus") return defaultFocusSectors
    if (selectionMode === "all") return rawSectors.map((s) => s.sector)
    return customSectors
  }, [selectionMode, defaultFocusSectors, rawSectors, customSectors])

  const seriesWithColors = useMemo(() => {
    const activeList =
      selectedSectors.length > 0 && selectedSectors.length <= 8
        ? selectedSectors
        : defaultFocusSectors
    const slotMap = new Map<string, string>()
    activeList.forEach((sec, idx) => {
      if (idx < 8) slotMap.set(sec, SECTOR_COLOR_PALETTE[idx])
    })
    return computed.series.map((item) => ({
      ...item,
      color: slotMap.get(item.sector) ?? item.baseColor,
    }))
  }, [computed.series, selectedSectors, defaultFocusSectors])

  const isDegradedEqualWeight = Boolean(
    requestedWeighting === "cap_25" &&
      (data?.degraded ||
        data?.weighting === "equal" ||
        seriesWithColors.some((s) => s.degraded || s.weighting === "equal")),
  )
  const avgCapCoverage = useMemo(() => {
    const withCov = seriesWithColors.filter((s) => typeof s.capCoverage === "number")
    if (!withCov.length) return 0
    return withCov.reduce((acc, s) => acc + (s.capCoverage ?? 0), 0) / withCov.length
  }, [seriesWithColors])

  const visibleSeries = useMemo(
    () => seriesWithColors.filter((s) => selectedSectors.includes(s.sector)),
    [seriesWithColors, selectedSectors],
  )

  const allSelected = rawSectors.length > 0 && selectedSectors.length === rawSectors.length
  const noneSelected = selectedSectors.length === 0
  const isDefaultFocus = selectionMode === "focus"

  const selectFocus = () => setSelectionMode("focus")
  const selectAll = () => setSelectionMode("all")
  const clearAll = () => {
    setCustomSectors([])
    setSelectionMode("custom")
  }
  const toggleSector = (sectorCode: string) => {
    const current = selectedSectors
    const next = current.includes(sectorCode)
      ? current.filter((s) => s !== sectorCode)
      : [...current, sectorCode]
    if (
      next.length === defaultFocusSectors.length &&
      defaultFocusSectors.every((c) => next.includes(c))
    ) {
      setSelectionMode("focus")
      return
    }
    if (rawSectors.length > 0 && next.length === rawSectors.length) {
      setSelectionMode("all")
      return
    }
    setCustomSectors(next)
    setSelectionMode("custom")
  }

  // Wide full-bleed SVG coordinate system
  const SVG_W = 1040
  const SVG_H = 560
  const PAD_L = 56
  const PAD_R = 190
  const PAD_T = 22
  const PAD_B = 34
  const PLOT_W = SVG_W - PAD_L - PAD_R
  const PLOT_H = SVG_H - PAD_T - PAD_B

  const { minVal, maxVal, gridLevels, clampedOutliers } = useMemo(
    () => computeSectorRsAxisBounds(visibleSeries, clampOutliers),
    [visibleSeries, clampOutliers],
  )
  const clampedSet = useMemo(
    () => new Set(clampedOutliers.map((o) => o.sector)),
    [clampedOutliers],
  )

  const xAt = (idx: number, len: number) => {
    if (len <= 1) return PAD_L
    return PAD_L + (idx / (len - 1)) * PLOT_W
  }

  const yAt = (val: number) => {
    const range = maxVal - minVal || 1
    const clamped = Math.max(minVal, Math.min(maxVal, val))
    return PAD_T + PLOT_H - ((clamped - minVal) / range) * PLOT_H
  }

  const isCrowdMode = visibleSeries.length > 8

  const endpointLabels = useMemo(() => {
    const candidates = isCrowdMode
      ? visibleSeries.filter((s) => defaultFocusSet.has(s.sector))
      : visibleSeries
    const range = maxVal - minVal || 1
    const rawItems = candidates.slice(0, 8).map((s) => {
      const lastVal = s.rsSeries[s.rsSeries.length - 1] ?? s.latestRs
      const clamped = Math.max(minVal, Math.min(maxVal, lastVal))
      const ySvg = PAD_T + PLOT_H - ((clamped - minVal) / range) * PLOT_H
      return {
        sector: s.sector,
        label: s.shortLabel,
        fullLabel: s.label,
        latestRs: s.latestRs,
        color: s.color,
        isClamped: clampedSet.has(s.sector),
        y: (ySvg / SVG_H) * 100,
      }
    })
    return computeEndpointLabelLayout(rawItems, 5.2, 90.0, 4.3)
  }, [visibleSeries, isCrowdMode, defaultFocusSet, minVal, maxVal, PLOT_H, clampedSet])

  const pointerRafRef = useRef<number | null>(null)
  const pendingPointerRef = useRef<{ clientX: number; clientY: number } | null>(null)

  useEffect(() => {
    return () => {
      if (pointerRafRef.current !== null) {
        window.cancelAnimationFrame(pointerRafRef.current)
      }
    }
  }, [])

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    pendingPointerRef.current = { clientX: e.clientX, clientY: e.clientY }
    if (pointerRafRef.current !== null) return
    pointerRafRef.current = window.requestAnimationFrame(() => {
      pointerRafRef.current = null
      const pt = pendingPointerRef.current
      const el = chartContainerRef.current
      if (!pt || !el || computed.dates.length < 2 || visibleSeries.length === 0) return
      const rect = el.getBoundingClientRect()
      if (!rect.width || !rect.height) return

      const relX = pt.clientX - rect.left
      const relY = pt.clientY - rect.top
      const svgX = (relX / rect.width) * SVG_W
      const svgY = (relY / rect.height) * SVG_H

      if (svgX > SVG_W - PAD_R + 12) return

      const len = computed.dates.length
      const ratio = Math.min(1, Math.max(0, (svgX - PAD_L) / PLOT_W))
      const dateIdx = Math.round(ratio * (len - 1))
      setHoveredDateIdx((prev) => (prev === dateIdx ? prev : dateIdx))

      let bestSector: string | null = null
      let bestDist = 34
      for (const s of visibleSeries) {
        const val = s.rsSeries[dateIdx]
        if (val === undefined) continue
        const cy = yAt(val)
        const dist = Math.abs(cy - svgY)
        if (dist < bestDist) {
          bestDist = dist
          bestSector = s.sector
        }
      }

      setHoveredSector((prev) => (prev === bestSector ? prev : bestSector))
      const rightBound = rect.width * ((SVG_W - PAD_R) / SVG_W)
      const popX = Math.round(relX + 245 > rightBound ? Math.max(58, relX - 244) : relX + 18)
      const popY = Math.round(relY + 230 > rect.height ? Math.max(12, relY - 220) : relY + 14)
      setPopupPos((prev) => (prev.x === popX && prev.y === popY ? prev : { x: popX, y: popY }))
    })
  }

  const handlePointerLeave = () => {
    pendingPointerRef.current = null
    if (pointerRafRef.current !== null) {
      window.cancelAnimationFrame(pointerRafRef.current)
      pointerRafRef.current = null
    }
    setHoveredSector(null)
    setHoveredDateIdx(null)
  }

  const activeSectorObj = useMemo(
    () => seriesWithColors.find((s) => s.sector === hoveredSector) ?? null,
    [seriesWithColors, hoveredSector],
  )

  const spansMultipleYears = useMemo(() => {
    const d = computed.dates
    if (d.length < 2) return false
    return d[0].slice(0, 4) !== d[d.length - 1].slice(0, 4)
  }, [computed.dates])

  const xLabels = useMemo(() => {
    const d = computed.dates
    if (d.length < 2) return []
    const count = Math.min(7, d.length)
    const out: Array<{ idx: number; label: string }> = []
    for (let i = 0; i < count; i++) {
      const idx = Math.round((i / (count - 1)) * (d.length - 1))
      const parts = d[idx].split("-")
      const label =
        parts.length === 3
          ? spansMultipleYears
            ? `${parts[2]}/${parts[1]}/${parts[0].slice(2)}`
            : `${parts[2]}/${parts[1]}`
          : d[idx]
      out.push({ idx, label })
    }
    return out
  }, [computed.dates, spansMultipleYears])

  const zeroY = yAt(0)
  const clampedZeroY = Math.max(PAD_T, Math.min(SVG_H - PAD_B, zeroY))
  const hasFractionalTick = useMemo(
    () => gridLevels.some((lvl) => !Number.isInteger(lvl)),
    [gridLevels],
  )

  const maxAbsRs = useMemo(() => {
    const absVals = seriesWithColors.map((s) => Math.abs(s.latestRs)).sort((a, b) => a - b)
    if (absVals.length === 0) return 1
    const p90Idx = Math.max(0, Math.min(absVals.length - 1, Math.floor((absVals.length - 1) * 0.9)))
    return Math.max(1, absVals[p90Idx] || absVals[absVals.length - 1])
  }, [seriesWithColors])

  const outperformingCount = useMemo(
    () => seriesWithColors.filter((s) => s.latestRs >= 0).length,
    [seriesWithColors],
  )
  const breadthPct =
    seriesWithColors.length > 0 ? Math.round((outperformingCount / seriesWithColors.length) * 100) : 0
  const leaderSector = seriesWithColors[0] ?? null
  const laggardSector =
    seriesWithColors.length > 1 ? seriesWithColors[seriesWithColors.length - 1] : null
  const dispersionPts =
    leaderSector && laggardSector ? Math.max(0, leaderSector.latestRs - laggardSector.latestRs) : 0
  const totalLiquidStocks = useMemo(
    () => rawSectors.reduce((acc, s) => acc + (s.liquidMembers ?? s.count ?? 0), 0),
    [rawSectors],
  )

  const orderedVisibleSeries = useMemo(() => {
    if (!isCrowdMode) return visibleSeries
    const bg = visibleSeries.filter((s) => !defaultFocusSet.has(s.sector) && s.sector !== hoveredSector)
    const fg = visibleSeries.filter((s) => defaultFocusSet.has(s.sector) || s.sector === hoveredSector)
    return [...bg, ...fg]
  }, [visibleSeries, isCrowdMode, defaultFocusSet, hoveredSector])

  const hoverAreaPolygon = useMemo(() => {
    if (!activeSectorObj || activeSectorObj.rsSeries.length < 2) return null
    const len = activeSectorObj.rsSeries.length
    const linePts = activeSectorObj.rsSeries
      .map((val, idx) => `${(PAD_L + (idx / (len - 1)) * PLOT_W).toFixed(1)},${yAt(val).toFixed(1)}`)
      .join(" ")
    const endX = (PAD_L + PLOT_W).toFixed(1)
    const startX = PAD_L.toFixed(1)
    const base = clampedZeroY.toFixed(1)
    return `${startX},${base} ${linePts} ${endX},${base}`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSectorObj, minVal, maxVal, clampedZeroY])

  const activeHoverVal =
    activeSectorObj && hoveredDateIdx !== null ? activeSectorObj.rsSeries[hoveredDateIdx] : undefined

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-surface">
      {/* Unified Edge-to-Edge Workspace Bar (48px — Zero Cards, Zero Serif, Zero Decorative Sticks) */}
      <header className="px-5 min-h-[48px] border-b border-line bg-surface flex flex-wrap items-center justify-between gap-x-4 gap-y-1 shrink-0">
        <div className="flex items-center gap-4 min-w-0">
          <h1 className="text-[14.5px] font-semibold tracking-[-0.015em] text-ink whitespace-nowrap">
            Dòng tiền Ngành
          </h1>
          <span className="h-4 w-px bg-line shrink-0" aria-hidden="true" />
          <div
            className="flex items-center gap-4"
            role="tablist"
            aria-label="Chế độ hiển thị biểu đồ ngành"
          >
            <button
              type="button"
              role="tab"
              aria-selected={isDefaultFocus}
              onClick={selectFocus}
              className={`relative h-12 inline-flex items-center gap-1.5 border-b-2 -mb-px text-[12.5px] transition-colors whitespace-nowrap ${
                isDefaultFocus
                  ? "border-ink text-ink font-semibold"
                  : "border-transparent text-secondary hover:text-ink font-medium"
              }`}
            >
              <span>Tiêu điểm</span>
              <span className="font-mono text-[11px] text-muted tnum">8</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={allSelected}
              onClick={selectAll}
              className={`relative h-12 inline-flex items-center gap-1.5 border-b-2 -mb-px text-[12.5px] transition-colors whitespace-nowrap ${
                allSelected
                  ? "border-ink text-ink font-semibold"
                  : "border-transparent text-secondary hover:text-ink font-medium"
              }`}
            >
              <span>Toàn thị trường</span>
              <span className="font-mono text-[11px] text-muted tnum">{rawSectors.length || 22}</span>
            </button>
            {selectionMode === "custom" && !noneSelected && (
              <span className="relative h-12 inline-flex items-center gap-2 border-b-2 border-mineral -mb-px text-[12.5px] font-semibold text-mineral whitespace-nowrap">
                <span>Tùy chọn ({selectedSectors.length})</span>
                <button
                  type="button"
                  onClick={selectFocus}
                  className="text-[11px] font-normal text-muted hover:text-ink underline underline-offset-2"
                >
                  Đặt lại
                </button>
              </span>
            )}
            {!noneSelected && (
              <button
                type="button"
                onClick={clearAll}
                className="text-[11.5px] font-medium text-muted hover:text-ink transition-colors whitespace-nowrap"
              >
                Bỏ chọn
              </button>
            )}
          </div>
        </div>

        {/* Right Flat Controls */}
        <div className="flex flex-wrap items-center gap-1.5 py-1.5">
          <div
            role="tablist"
            aria-label="Khung thời gian sức mạnh ngành"
            className="inline-flex items-center gap-0.5"
          >
            {TIMEFRAME_PILLS.map((tf) => {
              const active = timeframe === tf.value
              return (
                <button
                  key={tf.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTimeframe(tf.value)}
                  className={`h-7 px-2.5 rounded-[6px] border font-mono text-[12px] transition-colors whitespace-nowrap ${
                    active
                      ? "pill-active-tone font-semibold"
                      : "border-transparent text-secondary hover:bg-soft hover:text-ink font-medium"
                  }`}
                >
                  {tf.short}
                </button>
              )
            })}
          </div>

          <span className="h-4 w-px bg-line mx-1 shrink-0" aria-hidden="true" />

          {onWeightingChange && (
            <button
              type="button"
              onClick={() => onWeightingChange(requestedWeighting === "cap_25" ? "equal" : "cap_25")}
              title="Đổi giữa Trọng số Vốn hóa (trần 25%) và Bình quân đều"
              className="h-7 px-2 rounded-[6px] text-[12px] text-secondary hover:bg-soft hover:text-ink transition-colors whitespace-nowrap"
            >
              Trọng số: <span className="font-medium text-ink">{requestedWeighting === "cap_25" ? "Vốn hóa" : "Đều"}</span>
            </button>
          )}

          {onRsFormulaChange && (
            <button
              type="button"
              onClick={() => onRsFormulaChange(rsFormula === "ratio" ? "spread" : "ratio")}
              title="Đổi giữa RS Tỷ số (1+R)/(1+VNI)−1 và RS Hiệu số (R−VNI)"
              className="h-7 px-2 rounded-[6px] text-[12px] text-secondary hover:bg-soft hover:text-ink transition-colors whitespace-nowrap"
            >
              RS: <span className="font-medium text-ink">{rsFormula === "ratio" ? "Tỷ số" : "Hiệu số"}</span>
            </button>
          )}

          <SectorMethodologyPopover
            groupCount={rawSectors.length || 22}
            rsFormula={rsFormula}
            weighting={requestedWeighting}
          />
        </div>
      </header>

      {/* Full-Bleed Split Pane: Hero Chart Canvas (Left) + 22-Sector Ranking Spine (Right) */}
      {loading && seriesWithColors.length === 0 ? (
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_348px]">
          <div className="p-6">
            <div className="h-full min-h-[480px] rounded-[6px] bg-soft/55 animate-pulse" />
          </div>
          <div className="lg:border-l border-line p-4 space-y-2">
            {Array.from({ length: 14 }).map((_, idx) => (
              <div key={idx} className="h-7 rounded-[4px] bg-soft/70 animate-pulse" />
            ))}
          </div>
        </div>
      ) : seriesWithColors.length === 0 ? (
        <div className="flex-1 flex items-center justify-center text-[13px] text-muted">
          Chưa có dữ liệu chuỗi lịch sử ngành.
        </div>
      ) : (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_348px]">
          {/* LEFT: Edge-to-Edge Chart Canvas */}
          <div className="min-w-0 flex flex-col bg-surface">
            {/* Whisper-Quiet Frameless Inline Telemetry Strip (40px — No Boxes!) */}
            {leaderSector && laggardSector && (
              <div className="px-5 py-2 border-b border-line/70 flex flex-wrap items-center justify-between gap-x-5 gap-y-1.5 text-[12px] shrink-0">
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                  <div className="inline-flex items-center gap-2">
                    <span className="text-muted">Lan tỏa</span>
                    <span className="font-mono font-semibold text-ink tnum">
                      {outperformingCount}/{seriesWithColors.length}
                    </span>
                    <span className="w-10 h-1.5 rounded-full bg-loss/35 overflow-hidden inline-flex" aria-hidden>
                      <span className="h-full bg-gain" style={{ width: `${breadthPct}%` }} />
                    </span>
                    <span className="font-mono text-[11px] text-muted tnum">{breadthPct}%</span>
                  </div>

                  <span className="hidden sm:inline-block h-3.5 w-px bg-line" aria-hidden="true" />

                  <Link
                    to={`/discovery?sector=${encodeURIComponent(leaderSector.sector)}`}
                    className="inline-flex items-center gap-1.5 hover:underline underline-offset-2"
                  >
                    <span className="text-muted">Dẫn dắt</span>
                    <span className="font-medium text-ink">{leaderSector.shortLabel}</span>
                    <span className="font-mono font-semibold text-gain tnum">
                      {leaderSector.latestRs > 0 ? "+" : ""}
                      {leaderSector.latestRs.toFixed(1)}%
                    </span>
                  </Link>

                  <span className="hidden md:inline-block h-3.5 w-px bg-line" aria-hidden="true" />

                  <Link
                    to={`/discovery?sector=${encodeURIComponent(laggardSector.sector)}`}
                    className="hidden md:inline-flex items-center gap-1.5 hover:underline underline-offset-2"
                  >
                    <span className="text-muted">Yếu nhất</span>
                    <span className="font-medium text-ink">{laggardSector.shortLabel}</span>
                    <span className="font-mono font-semibold text-loss tnum">
                      {laggardSector.latestRs.toFixed(1)}%
                    </span>
                  </Link>

                  <span className="hidden 2xl:inline-block h-3.5 w-px bg-line" aria-hidden="true" />

                  <div className="hidden 2xl:inline-flex items-center gap-1.5">
                    <span className="text-muted">Phân hóa</span>
                    <span className="font-mono font-semibold text-ink tnum">
                      {dispersionPts.toFixed(1)} đ%
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-[11.5px]">
                  {(clampedOutliers.length > 0 || !clampOutliers) && visibleSeries.length >= 4 && (
                    <button
                      type="button"
                      onClick={() => setClampOutliers((v) => !v)}
                      title={
                        clampOutliers
                          ? `Đang kẹp biên ${clampedOutliers.map((o) => `${o.label} (${o.latestRs >= 0 ? "+" : ""}${o.latestRs.toFixed(1)}%)`).join(", ")}. Bấm để mở toàn bộ trục Y.`
                          : "Đang mở toàn bộ trục Y. Bấm để quay về trục chuẩn."
                      }
                      className="inline-flex items-center gap-1.5 text-mineral font-medium hover:underline underline-offset-2 whitespace-nowrap"
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-mineral/75" aria-hidden />
                      <span>
                        {clampOutliers
                          ? `Kẹp biên ${clampedOutliers.length === 1 ? `${clampedOutliers[0].latestRs >= 0 ? "+" : ""}${clampedOutliers[0].latestRs.toFixed(1)}%` : `${clampedOutliers.length} ngành`} · Mở toàn trục`
                          : "Mở toàn trục Y · Thu gọn"}
                      </span>
                    </button>
                  )}

                  {isDegradedEqualWeight && (
                    <span
                      title={`Độ phủ vốn hóa bình quân: ${Math.round(avgCapCoverage * 100)}%. Tự động chuyển sang bình quân đều.`}
                      className="text-warning font-medium cursor-help whitespace-nowrap"
                    >
                      ● Bình quân đều tự động
                    </span>
                  )}

                  {computed.dates[computed.dates.length - 1] && (
                    <span className="font-mono text-[11px] text-muted tnum whitespace-nowrap">
                      {formatDateVi(computed.dates[computed.dates.length - 1])}
                    </span>
                  )}
                </div>
              </div>
            )}

            {/* Main Full-Height Interactive Multi-Line Chart */}
            <div className="flex-1 min-h-[460px] p-4 sm:px-5 sm:py-4 flex flex-col">
              {noneSelected ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center px-6">
                  <div className="text-[14px] font-semibold text-ink">
                    Chưa chọn nhóm ngành hiển thị
                  </div>
                  <p className="mt-1 text-[12.5px] text-secondary max-w-sm">
                    Bấm chọn từng chủ đề ở danh sách bên phải để so sánh hoặc khôi phục nhóm tiêu điểm.
                  </p>
                  <div className="mt-4 flex items-center gap-2">
                    <Button size="sm" variant="primary" onClick={selectFocus}>
                      Khôi phục Tiêu điểm 8
                    </Button>
                    <Button size="sm" variant="secondary" onClick={selectAll}>
                      Xem toàn thị trường
                    </Button>
                  </div>
                </div>
              ) : (
                <div
                  key={`${timeframe}-${rsFormula}-${requestedWeighting}`}
                  ref={chartContainerRef}
                  onPointerMove={handlePointerMove}
                  onPointerLeave={handlePointerLeave}
                  className="dossier-enter relative flex-1 min-h-[440px] w-full select-none overflow-hidden bg-surface"
                >
                  <svg
                    viewBox={`0 0 ${SVG_W} ${SVG_H}`}
                    preserveAspectRatio="none"
                    className="w-full h-full overflow-visible"
                    role="img"
                    aria-label="Biểu đồ sức mạnh tương đối các nhóm ngành HOSE"
                  >
                    <defs>
                      {activeSectorObj && (
                        <linearGradient id="sector-hover-area" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={activeSectorObj.color} stopOpacity="0.14" />
                          <stop offset="100%" stopColor={activeSectorObj.color} stopOpacity="0.0" />
                        </linearGradient>
                      )}
                    </defs>

                    {/* Ultra-subtle Zone Tints around VNI 0% */}
                    {clampedZeroY > PAD_T && (
                      <rect
                        x={PAD_L}
                        y={PAD_T}
                        width={PLOT_W}
                        height={Math.max(0, clampedZeroY - PAD_T)}
                        fill="var(--color-gain)"
                        fillOpacity="0.018"
                      />
                    )}
                    {clampedZeroY < SVG_H - PAD_B && (
                      <rect
                        x={PAD_L}
                        y={clampedZeroY}
                        width={PLOT_W}
                        height={Math.max(0, SVG_H - PAD_B - clampedZeroY)}
                        fill="var(--color-loss)"
                        fillOpacity="0.018"
                      />
                    )}

                    {/* Clean Horizontal Grid Hairlines */}
                    {gridLevels.map((lvl) => {
                      if (lvl === 0) return null
                      const y = yAt(lvl)
                      return (
                        <line
                          key={lvl}
                          x1={PAD_L}
                          x2={SVG_W - PAD_R}
                          y1={y}
                          y2={y}
                          stroke="var(--color-line)"
                          strokeOpacity="0.52"
                          strokeWidth="1"
                          vectorEffect="non-scaling-stroke"
                        />
                      )
                    })}

                    {/* VN-Index 0% Baseline */}
                    {zeroY >= PAD_T && zeroY <= SVG_H - PAD_B && (
                      <line
                        x1={PAD_L}
                        x2={SVG_W - PAD_R}
                        y1={zeroY}
                        y2={zeroY}
                        stroke="var(--color-ink)"
                        strokeOpacity="0.4"
                        strokeWidth="1.2"
                        strokeDasharray="4 4"
                        vectorEffect="non-scaling-stroke"
                      />
                    )}

                    {/* Smooth Hover Area Gradient */}
                    {hoverAreaPolygon && activeSectorObj && (
                      <polygon points={hoverAreaPolygon} fill="url(#sector-hover-area)" />
                    )}

                    {/* Vertical Crosshair */}
                    {hoveredDateIdx !== null && computed.dates.length > 1 && (
                      <line
                        x1={xAt(hoveredDateIdx, computed.dates.length)}
                        x2={xAt(hoveredDateIdx, computed.dates.length)}
                        y1={PAD_T}
                        y2={SVG_H - PAD_B}
                        stroke="var(--color-ink)"
                        strokeOpacity="0.28"
                        strokeWidth="1"
                        strokeDasharray="3 3"
                        vectorEffect="non-scaling-stroke"
                      />
                    )}

                    {/* Sector Curves */}
                    {orderedVisibleSeries.map((s) => {
                      const isHighlighted = hoveredSector === s.sector
                      const isFocusLine = !isCrowdMode || defaultFocusSet.has(s.sector)
                      const dimmed = hoveredSector !== null && !isHighlighted
                      const isOutlierClamped = clampedSet.has(s.sector)
                      const strokeColor =
                        !isHighlighted && !isFocusLine ? "var(--color-line-strong)" : s.color
                      const strokeW = isHighlighted ? "2.6" : isFocusLine ? "1.85" : "1.05"
                      const strokeOp = dimmed ? 0.13 : isHighlighted ? 1 : isFocusLine ? 0.94 : 0.55
                      const points = s.rsSeries
                        .map((val, idx) => `${xAt(idx, s.rsSeries.length).toFixed(1)},${yAt(val).toFixed(1)}`)
                        .join(" ")
                      return (
                        <polyline
                          key={s.sector}
                          points={points}
                          fill="none"
                          stroke={strokeColor}
                          strokeWidth={strokeW}
                          strokeOpacity={strokeOp}
                          strokeDasharray={isOutlierClamped ? "4 3" : undefined}
                          strokeLinejoin="round"
                          strokeLinecap="round"
                          vectorEffect="non-scaling-stroke"
                        />
                      )
                    })}

                    {/* Fine Leader Connector Hairlines to Right-Margin Labels */}
                    {endpointLabels.map((placed) => {
                      const s = placed.item
                      const anchorYSvg = (placed.anchorY / 100) * SVG_H
                      const labelYSvg = (placed.labelY / 100) * SVG_H
                      const isHighlighted = hoveredSector === s.sector
                      const dimmed = hoveredSector !== null && !isHighlighted
                      const startX = SVG_W - PAD_R + 4
                      const midX = SVG_W - PAD_R + 10
                      const endX = SVG_W - PAD_R + 16
                      return (
                        <polyline
                          key={`leader-${s.sector}`}
                          points={`${startX},${anchorYSvg.toFixed(1)} ${midX},${labelYSvg.toFixed(1)} ${endX},${labelYSvg.toFixed(1)}`}
                          fill="none"
                          stroke={s.color}
                          strokeWidth={isHighlighted ? "1.2" : "0.8"}
                          strokeOpacity={dimmed ? 0.12 : isHighlighted ? 0.85 : 0.4}
                          vectorEffect="non-scaling-stroke"
                        />
                      )
                    })}

                    {/* X-Axis Bottom Line */}
                    <line
                      x1={PAD_L}
                      x2={SVG_W - PAD_R}
                      y1={SVG_H - PAD_B}
                      y2={SVG_H - PAD_B}
                      stroke="var(--color-line)"
                      strokeWidth="1"
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>

                  {/* Active Crosshair Marker Dot */}
                  {activeSectorObj && hoveredDateIdx !== null && activeHoverVal !== undefined && (
                    <span
                      style={{
                        left: `${(xAt(hoveredDateIdx, activeSectorObj.rsSeries.length) / SVG_W) * 100}%`,
                        top: `${(yAt(activeHoverVal) / SVG_H) * 100}%`,
                        backgroundColor: activeSectorObj.color,
                      }}
                      className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full ring-2 ring-surface shadow-xs"
                    />
                  )}

                  {/* Floating Y-Axis Crosshair Value Pill */}
                  {activeSectorObj && activeHoverVal !== undefined && (
                    <span
                      style={{
                        top: `${(yAt(activeHoverVal) / SVG_H) * 100}%`,
                        backgroundColor: activeSectorObj.color,
                      }}
                      className="pointer-events-none absolute left-0 -translate-y-1/2 rounded-[4px] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white tnum z-10"
                    >
                      {activeHoverVal > 0 ? "+" : ""}
                      {activeHoverVal.toFixed(1)}%
                    </span>
                  )}

                  {/* Floating X-Axis Crosshair Date Pill */}
                  {hoveredDateIdx !== null && computed.dates[hoveredDateIdx] && (
                    <span
                      style={{
                        left: `${(xAt(hoveredDateIdx, computed.dates.length) / SVG_W) * 100}%`,
                      }}
                      className="pointer-events-none absolute bottom-0.5 -translate-x-1/2 rounded-[4px] border border-line-strong bg-raised px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink tnum z-10 shadow-md shadow-black/20"
                    >
                      {formatShortDateVi(computed.dates[hoveredDateIdx])}
                    </span>
                  )}

                  {/* Endpoint Dots + Direct Right-Margin Labels */}
                  {endpointLabels.map((placed) => {
                    const s = placed.item
                    const isHighlighted = hoveredSector === s.sector
                    const dimmed = hoveredSector !== null && !isHighlighted
                    return (
                      <div key={s.sector}>
                        <span
                          style={{
                            left: `${((SVG_W - PAD_R) / SVG_W) * 100}%`,
                            top: `${placed.anchorY}%`,
                            backgroundColor: s.color,
                            opacity: dimmed ? 0.2 : 1,
                          }}
                          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-[7px] h-[7px] rounded-full ring-2 ring-surface transition-opacity duration-[120ms]"
                        />
                        <div
                          style={{
                            left: `${((SVG_W - PAD_R + 18) / SVG_W) * 100}%`,
                            top: `${placed.labelY}%`,
                            opacity: dimmed ? 0.25 : 1,
                          }}
                          className="absolute right-0 -translate-y-1/2 transition-opacity duration-[120ms]"
                          onMouseEnter={() => {
                            setHoveredSector(s.sector)
                            setHoveredDateIdx(computed.dates.length - 1)
                            setPopupPos({ x: 84, y: 20 })
                          }}
                          onMouseLeave={() => setHoveredSector(null)}
                        >
                          <Link
                            to={`/discovery?sector=${encodeURIComponent(s.sector)}`}
                            title={`${s.fullLabel} (${s.latestRs >= 0 ? "+" : ""}${s.latestRs.toFixed(1)}%) — Bấm để xem cổ phiếu`}
                            className={`flex items-center justify-between gap-2 rounded-[4px] px-1.5 py-0.5 text-[11px] leading-tight transition-colors ${
                              isHighlighted ? "bg-soft font-semibold" : "hover:bg-soft/75"
                            }`}
                          >
                            <span className="truncate text-ink font-medium">{s.label}</span>
                            <span
                              className={`font-mono text-[10.5px] font-semibold shrink-0 tnum ${
                                s.latestRs > 0
                                  ? "text-gain"
                                  : s.latestRs < 0
                                    ? "text-loss"
                                    : "text-secondary"
                              }`}
                            >
                              {s.isClamped ? (s.latestRs < 0 ? "↓ " : "↑ ") : ""}
                              {s.latestRs > 0 ? "+" : ""}
                              {s.latestRs.toFixed(1)}%
                            </span>
                          </Link>
                        </div>
                      </div>
                    )
                  })}

                  {/* Left Y-Axis Labels */}
                  <div className="pointer-events-none absolute left-0 inset-y-0">
                    {gridLevels.map((lvl) => {
                      const topPct = (yAt(lvl) / SVG_H) * 100
                      const isZero = lvl === 0
                      const formatted = isZero
                        ? "VNI 0%"
                        : `${lvl > 0 ? "+" : ""}${hasFractionalTick ? lvl.toFixed(1) : Math.round(lvl)}%`
                      return (
                        <span
                          key={lvl}
                          style={{ top: `${topPct}%` }}
                          className={`absolute left-0 -translate-y-1/2 font-mono text-[10px] tnum whitespace-nowrap ${
                            isZero ? "font-semibold text-ink bg-surface px-0.5" : "text-muted"
                          }`}
                        >
                          {formatted}
                        </span>
                      )
                    })}
                  </div>

                  {/* Bottom Date Labels */}
                  <div
                    style={{
                      left: `${(PAD_L / SVG_W) * 100}%`,
                      right: `${(PAD_R / SVG_W) * 100}%`,
                    }}
                    className="pointer-events-none absolute bottom-1.5 flex justify-between text-[10.5px] font-mono text-muted tnum"
                  >
                    {xLabels.map((item) => (
                      <span key={`${item.idx}-${item.label}`}>{item.label}</span>
                    ))}
                  </div>

                  {/* Hover Tooltip */}
                  {activeSectorObj && (
                    <div
                      style={{ transform: `translate3d(${popupPos.x}px, ${popupPos.y}px, 0)` }}
                      className="popover-enter pointer-events-none absolute top-0 left-0 z-20 min-w-[224px] rounded-[8px] border border-line-strong bg-surface/98 px-3.5 py-2.5 shadow-[0_12px_30px_rgba(24,32,29,0.14)] text-[12px]"
                    >
                      <div className="flex items-center justify-between gap-3 pb-1.5 border-b border-line">
                        <div className="flex items-center gap-2 font-semibold text-ink">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: activeSectorObj.color }}
                          />
                          <span>{activeSectorObj.label}</span>
                        </div>
                        <span className="text-[11px] font-mono text-muted tnum">
                          #{String(activeSectorObj.rank).padStart(2, "0")}
                        </span>
                      </div>

                      {hoveredDateIdx !== null && computed.dates[hoveredDateIdx] && (
                        <div className="mt-1.5 space-y-0.5 text-[11px]">
                          <div className="flex items-center justify-between text-secondary">
                            <span>Ngày {formatDateVi(computed.dates[hoveredDateIdx])}</span>
                            <span
                              className={`font-mono font-semibold tnum ${
                                (activeSectorObj.rsSeries[hoveredDateIdx] ?? 0) >= 0
                                  ? "text-gain"
                                  : "text-loss"
                              }`}
                            >
                              RS: {(activeSectorObj.rsSeries[hoveredDateIdx] ?? 0) >= 0 ? "+" : ""}
                              {(activeSectorObj.rsSeries[hoveredDateIdx] ?? 0).toFixed(2)}%
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-muted">
                            <span>Hiệu suất ngành</span>
                            <span className="font-mono tnum">
                              {(activeSectorObj.cumReturnSeries[hoveredDateIdx] ?? 0) >= 0 ? "+" : ""}
                              {(activeSectorObj.cumReturnSeries[hoveredDateIdx] ?? 0).toFixed(2)}%
                            </span>
                          </div>
                        </div>
                      )}

                      <div className="mt-2 pt-1.5 border-t border-line/70 space-y-1">
                        <div className="text-[10px] uppercase tracking-wider text-muted font-semibold">
                          Cổ phiếu dẫn đầu (20P)
                        </div>
                        {activeSectorObj.topStocks.length === 0 ? (
                          <div className="text-[11px] text-muted">Chưa có dữ liệu</div>
                        ) : (
                          activeSectorObj.topStocks.slice(0, 5).map((st, idx) => (
                            <div
                              key={st.symbol}
                              className="flex items-center justify-between gap-3 text-[11.5px] leading-snug"
                            >
                              <span className="font-mono text-ink">
                                <span className="text-muted mr-1">{idx + 1}.</span>
                                <span className="font-semibold">{st.symbol}</span>
                              </span>
                              <PercentChange value={st.rs20d} arrow={false} className="text-[11px]" />
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* RIGHT: Full-Height Edge-to-Edge 22-Sector Ranking Spine */}
          <aside className="lg:border-l border-t lg:border-t-0 border-line bg-surface flex flex-col min-h-0">
            <div className="flex items-center justify-between px-4 py-2 border-b border-line/70 text-[11px] font-medium text-muted shrink-0">
              <span>{seriesWithColors.length} chủ đề HOSE</span>
              <span className="text-right">RS · {timeframe}</span>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-2 py-1.5">
              {seriesWithColors.map((item, idx) => {
                const isSelected = selectedSectors.includes(item.sector)
                const isHovered = hoveredSector === item.sector
                const isContextMuted =
                  isCrowdMode && isSelected && !defaultFocusSet.has(item.sector) && !isHovered
                const crossesZeroLine =
                  idx > 0 && seriesWithColors[idx - 1].latestRs >= 0 && item.latestRs < 0
                const barPct = Math.max(4, Math.min(50, (Math.abs(item.latestRs) / maxAbsRs) * 50))
                const isPos = item.latestRs >= 0
                return (
                  <Fragment key={item.sector}>
                    {crossesZeroLine && (
                      <div className="my-1 px-2 py-0.5 flex items-center gap-2 select-none" aria-hidden>
                        <span className="h-px flex-1 border-t border-dashed border-line-strong" />
                        <span className="font-mono text-[9.5px] uppercase tracking-wider text-muted">
                          VNI 0.0%
                        </span>
                        <span className="h-px flex-1 border-t border-dashed border-line-strong" />
                      </div>
                    )}
                    <button
                      type="button"
                      title={`${item.label}: ${item.latestRs >= 0 ? "+" : ""}${item.latestRs.toFixed(1)}% (bấm để bật/tắt trên biểu đồ)`}
                      onClick={() => toggleSector(item.sector)}
                      onMouseEnter={() => {
                        setHoveredSector(item.sector)
                        setHoveredDateIdx(computed.dates.length - 1)
                        setPopupPos({ x: 64, y: 20 })
                      }}
                      onMouseLeave={() => setHoveredSector(null)}
                      className={`w-full flex items-center justify-between gap-2 px-2 py-[5px] text-left text-[12px] rounded-[5px] transition-colors duration-[100ms] ${
                        isHovered ? "bg-soft" : "hover:bg-soft/55"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <span className="w-[18px] shrink-0 font-mono text-[10.5px] text-muted tnum">
                          {String(item.rank).padStart(2, "0")}
                        </span>
                        <span
                          className="w-[8px] h-[8px] rounded-full shrink-0"
                          style={
                            isSelected && !isContextMuted
                              ? { backgroundColor: item.color }
                              : {
                                  border: `1.5px solid ${item.color}`,
                                  backgroundColor: "transparent",
                                }
                          }
                        />
                        <span
                          className={`truncate ${
                            isSelected && !isContextMuted
                              ? "font-medium text-ink"
                              : "font-normal text-secondary"
                          }`}
                        >
                          {item.shortLabel}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className="relative w-[60px] h-[5px] rounded-[1.5px] bg-soft overflow-hidden hidden sm:inline-block"
                          aria-hidden
                        >
                          <span className="absolute left-1/2 inset-y-0 w-px bg-ink/20 -translate-x-1/2" />
                          <span
                            className={`absolute top-0 bottom-0 transition-all duration-[180ms] ${
                              isPos
                                ? "rounded-r-[1.5px] bg-gain/80"
                                : "rounded-l-[1.5px] bg-loss/75"
                            }`}
                            style={
                              isPos
                                ? { left: "50%", width: `${barPct}%` }
                                : { right: "50%", width: `${barPct}%` }
                            }
                          />
                        </span>
                        <span
                          className={`w-[54px] text-right font-mono text-[11.5px] font-semibold tnum ${
                            item.latestRs > 0
                              ? "text-gain"
                              : item.latestRs < 0
                                ? "text-loss"
                                : "text-secondary"
                          }`}
                        >
                          {item.latestRs > 0 ? "+" : ""}
                          {item.latestRs.toFixed(1)}%
                        </span>
                      </div>
                    </button>
                  </Fragment>
                )
              })}
            </div>

            <div className="px-4 py-2.5 border-t border-line/70 flex items-center justify-between text-[11.5px] shrink-0">
              <span className="font-mono text-muted tnum">
                {totalLiquidStocks || 147} mã thanh khoản
              </span>
              <Link to="/discovery" className="font-medium text-mineral hover:underline underline-offset-2">
                Mở Bộ lọc HOSE →
              </Link>
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}
