"use client"

import { useMemo, useRef, useState } from "react"
import { Panel, PercentChange } from "@/components/ui"
import { Link } from "@/lib/router"
import { SECTOR_COLOR_PALETTE, formatSectorName } from "@/lib/sector-weights"
import {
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

function formatDateVi(isoDate: string): string {
  const parts = isoDate.slice(0, 10).split("-")
  if (parts.length !== 3) return isoDate
  return `${parts[2]}/${parts[1]}/${parts[0]}`
}

export function SectorStrengthChart({
  data,
  loading,
  timeframe: controlledTimeframe,
  onTimeframeChange,
  rsFormula = "ratio",
}: {
  data?: SectorStrengthPayload | null
  loading?: boolean
  timeframe?: string
  onTimeframeChange?: (tf: string) => void
  rsFormula?: RelativeStrengthFormula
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
  const isControlledTimeframe = controlledTimeframe !== undefined
  const [selectedSectorsState, setSelectedSectorsState] = useState<string[] | null>(null)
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
    const colorBySector = new Map(
      rawSectors.map((item, idx) => [item.sector, SECTOR_COLOR_PALETTE[idx % SECTOR_COLOR_PALETTE.length]]),
    )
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
        color: colorBySector.get(item.sector) ?? SECTOR_COLOR_PALETTE[0],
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

  const isDegradedEqualWeight = Boolean(
    data?.degraded ||
      data?.weighting === "equal" ||
      computed.series.some((s) => s.degraded || s.weighting === "equal"),
  )
  const avgCapCoverage = useMemo(() => {
    const withCov = computed.series.filter((s) => typeof s.capCoverage === "number")
    if (!withCov.length) return 0
    return withCov.reduce((acc, s) => acc + (s.capCoverage ?? 0), 0) / withCov.length
  }, [computed.series])

  const defaultFocusSectors = useMemo(
    () => resolveDefaultSelectedSectors(computed.series, 5, 3),
    [computed.series],
  )
  const selectedSectors = selectedSectorsState ?? defaultFocusSectors
  const setSelectedSectors = (next: string[] | ((prev: string[]) => string[])) => {
    setSelectedSectorsState((prev) => {
      const base = prev ?? defaultFocusSectors
      return typeof next === "function" ? next(base) : next
    })
  }

  const visibleSeries = useMemo(
    () => computed.series.filter((s) => selectedSectors.includes(s.sector)),
    [computed.series, selectedSectors],
  )

  const allSelected = rawSectors.length > 0 && selectedSectors.length === rawSectors.length
  const noneSelected = selectedSectors.length === 0
  const isDefaultFocus =
    selectedSectorsState === null ||
    (selectedSectors.length === defaultFocusSectors.length &&
      defaultFocusSectors.every((c) => selectedSectors.includes(c)))

  const selectFocus = () => setSelectedSectorsState(null)
  const selectAll = () => setSelectedSectors(rawSectors.map((s) => s.sector))
  const clearAll = () => setSelectedSectors([])
  const toggleSector = (sectorCode: string) => {
    setSelectedSectors((prev) =>
      prev.includes(sectorCode) ? prev.filter((s) => s !== sectorCode) : [...prev, sectorCode],
    )
  }

  // SVG Coordinate System: 1000 x 500
  const SVG_W = 1000
  const SVG_H = 500
  const PAD_L = 48
  const PAD_R = 16
  const PAD_T = 20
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

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = chartContainerRef.current
    if (!el || computed.dates.length < 2 || visibleSeries.length === 0) return
    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height) return

    const relX = e.clientX - rect.left
    const relY = e.clientY - rect.top
    const svgX = (relX / rect.width) * SVG_W
    const svgY = (relY / rect.height) * SVG_H

    const len = computed.dates.length
    const ratio = Math.min(1, Math.max(0, (svgX - PAD_L) / PLOT_W))
    const dateIdx = Math.round(ratio * (len - 1))
    setHoveredDateIdx(dateIdx)

    let bestSector: string | null = null
    let bestDist = 30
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

    setHoveredSector(bestSector)
    const popX = relX + 18 + 230 > rect.width ? Math.max(12, relX - 240) : relX + 16
    const popY = relY + 18 + 230 > rect.height ? Math.max(12, relY - 220) : relY + 14
    setPopupPos({ x: popX, y: popY })
  }

  const handlePointerLeave = () => {
    setHoveredSector(null)
    setHoveredDateIdx(null)
  }

  const activeSectorObj = useMemo(
    () => computed.series.find((s) => s.sector === hoveredSector) ?? null,
    [computed.series, hoveredSector],
  )

  const xLabels = useMemo(() => {
    const d = computed.dates
    if (d.length < 2) return []
    const count = Math.min(6, d.length)
    const out: Array<{ idx: number; label: string }> = []
    for (let i = 0; i < count; i++) {
      const idx = Math.round((i / (count - 1)) * (d.length - 1))
      const parts = d[idx].split("-")
      out.push({ idx, label: parts.length === 3 ? `${parts[2]}/${parts[1]}` : d[idx] })
    }
    return out
  }, [computed.dates])

  const zeroY = yAt(0)

  return (
    <Panel>
      {/* Compact Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3 pb-2.5 border-b border-line">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-[6px] border border-line overflow-hidden text-[12px] font-medium">
            <button
              type="button"
              onClick={selectFocus}
              title="Hiển thị Top 5 nhóm dẫn dắt và Top 3 nhóm suy yếu để biểu đồ rõ nét"
              className={`h-7 px-2.5 transition-colors whitespace-nowrap ${
                isDefaultFocus && !allSelected ? "bg-ink text-paper" : "bg-surface text-secondary hover:bg-soft"
              }`}
            >
              Top 5 &amp; Đáy 3
            </button>
            <button
              type="button"
              onClick={selectAll}
              className={`h-7 px-2.5 border-l border-line transition-colors whitespace-nowrap ${
                allSelected ? "bg-ink text-paper" : "bg-surface text-secondary hover:bg-soft"
              }`}
            >
              Chọn tất cả
            </button>
            <button
              type="button"
              onClick={clearAll}
              className={`h-7 px-2.5 border-l border-line transition-colors whitespace-nowrap ${
                noneSelected ? "bg-ink text-paper" : "bg-surface text-secondary hover:bg-soft"
              }`}
            >
              Bỏ chọn
            </button>
          </div>
          <span className="text-[12px] text-secondary">
            Đang hiển thị <strong className="font-mono text-ink">{selectedSectors.length}</strong>/{rawSectors.length || 22} ngành
            {computed.dates[computed.dates.length - 1]
              ? ` · Cập nhật ${formatDateVi(computed.dates[computed.dates.length - 1])}`
              : ""}
          </span>
          {(clampedOutliers.length > 0 || !clampOutliers) && visibleSeries.length >= 4 && (
            <button
              type="button"
              onClick={() => setClampOutliers((v) => !v)}
              title={
                clampOutliers
                  ? "Một số ngành biến động đột biến đang được kẹp biên để giữ độ chi tiết cho nhóm ngành chính. Bấm để mở toàn bộ trục Y."
                  : "Đang mở toàn bộ biên độ trục Y. Bấm để quay về trục Y tối ưu cho đa số ngành."
              }
              className="inline-flex items-center gap-1.5 rounded-[5px] border border-line-strong bg-soft/85 px-2 py-0.5 text-[11px] font-medium text-ink hover:bg-raised transition-colors whitespace-nowrap"
            >
              <span>
                {clampOutliers
                  ? `Kẹp biên ${clampedOutliers.map((o) => `${o.label} (${o.latestRs >= 0 ? "+" : ""}${o.latestRs.toFixed(1)}%)`).join(", ")} · Mở toàn trục`
                  : "Đang mở toàn trục Y · Thu gọn trục chuẩn"}
              </span>
            </button>
          )}
          {isDegradedEqualWeight && (
            <span
              title={`Độ phủ vốn hóa bình quân: ${Math.round(avgCapCoverage * 100)}% (cần ≥ 95% để dùng trọng số vốn hóa). Hệ thống đang dùng trung bình đều để tránh 1 mã chi phối cả ngành.`}
              className="inline-flex items-center rounded-[4px] border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-400 cursor-help"
            >
              Bình quân đều · thiếu vốn hóa
            </span>
          )}
        </div>

        {/* Timeframe Segmented Selector (fallback when rendered standalone) */}
        {!isControlledTimeframe && (
          <div className="inline-flex rounded-[6px] border border-line overflow-hidden text-[12px] font-medium">
            {Object.keys(TIMEFRAMES).map((tf, idx) => {
              const active = timeframe === tf
              return (
                <button
                  key={tf}
                  type="button"
                  onClick={() => setTimeframe(tf)}
                  className={`h-7 px-3 transition-colors ${idx > 0 ? "border-l border-line" : ""} ${
                    active ? "bg-ink text-paper" : "bg-surface text-secondary hover:bg-soft"
                  }`}
                >
                  {tf}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Main Content: Left Ranked List + Right Multi-Line SVG Chart */}
      {loading && computed.series.length === 0 ? (
        <div className="h-[440px] flex items-center justify-center text-[13px] text-muted">
          Đang tải dữ liệu sức mạnh ngành…
        </div>
      ) : computed.series.length === 0 ? (
        <div className="h-[320px] flex items-center justify-center text-[13px] text-muted">
          Chưa có dữ liệu chuỗi lịch sử ngành.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[310px_minmax(0,1fr)] gap-4 items-stretch">
          {/* Left Ranked List (22 themes) — locked to chart height with smooth vertical scroll */}
          <div className="lg:border-r border-line lg:pr-3 flex flex-col max-h-[280px] lg:max-h-none lg:h-[440px]">
            <div className="flex items-center justify-between px-2 pb-1.5 mb-1 border-b border-line text-[10px] font-semibold uppercase tracking-wider text-muted shrink-0">
              <span>Hạng · Nhóm ngành</span>
              <span className="text-right">RS ({timeframe})</span>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pr-1 divide-y divide-line/50">
              {computed.series.map((item) => {
                const isSelected = selectedSectors.includes(item.sector)
                const isHovered = hoveredSector === item.sector
                return (
                  <button
                    key={item.sector}
                    type="button"
                    onClick={() => toggleSector(item.sector)}
                    onMouseEnter={() => {
                      setHoveredSector(item.sector)
                      setHoveredDateIdx(computed.dates.length - 1)
                      setPopupPos({ x: 64, y: 20 })
                    }}
                    onMouseLeave={() => setHoveredSector(null)}
                    className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 text-left text-[12px] transition-colors rounded-[4px] ${
                      isSelected ? "opacity-100" : "opacity-40"
                    } ${isHovered ? "bg-soft" : "hover:bg-soft/60"}`}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <span className="w-[42px] shrink-0 font-mono text-[11px] text-muted tnum">
                        Top {item.rank}
                      </span>
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="font-medium text-ink truncate" title={item.label}>
                        {item.label}
                      </span>
                    </div>
                    <span
                      className={`w-[64px] shrink-0 text-right font-mono text-[11.5px] font-semibold tnum ${
                        item.latestRs >= 0 ? "text-gain" : "text-loss"
                      }`}
                    >
                      {item.latestRs >= 0 ? "+" : ""}
                      {item.latestRs.toFixed(1)}%
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Right Interactive Multi-Line Chart */}
          <div
            ref={chartContainerRef}
            onPointerMove={handlePointerMove}
            onPointerLeave={handlePointerLeave}
            className="relative min-w-0 h-[380px] lg:h-[440px] select-none overflow-hidden rounded-[8px] bg-surface"
          >
            <svg
              viewBox={`0 0 ${SVG_W} ${SVG_H}`}
              preserveAspectRatio="none"
              className="w-full h-full overflow-visible"
              role="img"
              aria-label="Biểu đồ sức mạnh ngành"
            >
              {/* Horizontal Grid Lines */}
              {gridLevels.map((lvl) => {
                const y = yAt(lvl)
                return (
                  <line
                    key={lvl}
                    x1={PAD_L}
                    x2={SVG_W - PAD_R}
                    y1={y}
                    y2={y}
                    stroke="var(--color-line)"
                    strokeWidth="1"
                    strokeDasharray="3 3"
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
                  strokeOpacity="0.45"
                  strokeWidth="1.2"
                  strokeDasharray="5 4"
                  vectorEffect="non-scaling-stroke"
                />
              )}

              {/* Vertical Crosshair Line */}
              {hoveredDateIdx !== null && computed.dates.length > 1 && (
                <line
                  x1={xAt(hoveredDateIdx, computed.dates.length)}
                  x2={xAt(hoveredDateIdx, computed.dates.length)}
                  y1={PAD_T}
                  y2={SVG_H - PAD_B}
                  stroke="var(--color-mineral)"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                  vectorEffect="non-scaling-stroke"
                />
              )}

              {/* Sector Polylines */}
              {visibleSeries.map((s) => {
                const isHighlighted = hoveredSector === s.sector
                const dimmed = hoveredSector !== null && !isHighlighted
                const isOutlierClamped = clampedSet.has(s.sector)
                const points = s.rsSeries
                  .map((val, idx) => `${xAt(idx, s.rsSeries.length).toFixed(1)},${yAt(val).toFixed(1)}`)
                  .join(" ")
                return (
                  <g key={s.sector}>
                    <polyline
                      points={points}
                      fill="none"
                      stroke={s.color}
                      strokeWidth={isHighlighted ? "2.6" : "1.6"}
                      strokeOpacity={dimmed ? 0.18 : 0.92}
                      strokeDasharray={isOutlierClamped ? "4 3" : undefined}
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    {isHighlighted && hoveredDateIdx !== null && s.rsSeries[hoveredDateIdx] !== undefined && (
                      <circle
                        cx={xAt(hoveredDateIdx, s.rsSeries.length)}
                        cy={yAt(s.rsSeries[hoveredDateIdx])}
                        r="4.5"
                        fill={s.color}
                        stroke="var(--color-surface)"
                        strokeWidth="2"
                        vectorEffect="non-scaling-stroke"
                      />
                    )}
                  </g>
                )
              })}

              {/* Bottom X-Axis Line */}
              <line
                x1={PAD_L}
                x2={SVG_W - PAD_R}
                y1={SVG_H - PAD_B}
                y2={SVG_H - PAD_B}
                stroke="var(--color-line-strong)"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
              />
            </svg>

            {/* Left Y-Axis Labels */}
            <div className="pointer-events-none absolute left-1 inset-y-0">
              {gridLevels.map((lvl) => {
                const topPct = (yAt(lvl) / SVG_H) * 100
                return (
                  <span
                    key={lvl}
                    style={{ top: `${topPct}%` }}
                    className="absolute left-0 -translate-y-1/2 font-mono text-[10px] text-muted tnum"
                  >
                    {lvl > 0 ? `+${lvl}%` : `${lvl}%`}
                  </span>
                )
              })}
            </div>

            {/* Bottom Date Labels */}
            <div className="pointer-events-none absolute left-12 right-4 bottom-1.5 flex justify-between text-[10.5px] font-mono text-muted">
              {xLabels.map((item) => (
                <span key={`${item.idx}-${item.label}`}>{item.label}</span>
              ))}
            </div>

            {/* Floating Hover Card: Sector RS & Top Strongest Stocks */}
            {activeSectorObj && (
              <div
                style={{ transform: `translate3d(${popupPos.x}px, ${popupPos.y}px, 0)` }}
                className="popover-enter pointer-events-none absolute top-0 left-0 z-20 min-w-[215px] rounded-[8px] border border-line-strong bg-surface/95 backdrop-blur px-3.5 py-2.5 shadow-[0_10px_28px_rgba(24,32,29,0.14)] text-[12px] transition-transform duration-[110ms] ease-out"
              >
                <div className="flex items-center justify-between gap-3 pb-1.5 border-b border-line">
                  <div className="flex items-center gap-2 font-semibold text-ink">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: activeSectorObj.color }}
                    />
                    <span>{activeSectorObj.label}</span>
                  </div>
                  <span className="text-[11px] font-mono text-muted">Hạng {activeSectorObj.rank}</span>
                </div>

                {hoveredDateIdx !== null && computed.dates[hoveredDateIdx] && (
                  <div className="mt-1.5 space-y-0.5 text-[11px]">
                    <div className="flex items-center justify-between text-secondary">
                      <span>Ngày {formatDateVi(computed.dates[hoveredDateIdx])}</span>
                      <span
                        className={`font-mono font-semibold tnum ${
                          (activeSectorObj.rsSeries[hoveredDateIdx] ?? 0) >= 0 ? "text-gain" : "text-loss"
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
                    Cổ phiếu dẫn đầu (Lợi suất 20P)
                  </div>
                  {activeSectorObj.topStocks.length === 0 ? (
                    <div className="text-[11px] text-muted">Chưa có dữ liệu</div>
                  ) : (
                    activeSectorObj.topStocks.slice(0, 6).map((st, idx) => (
                      <div key={st.symbol} className="flex items-center justify-between gap-3 text-[11.5px] leading-snug">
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
        </div>
      )}

      {/* Quick Top-3 Sector Leaders Strip at Footer */}
      {computed.series.length >= 3 && (
        <div className="mt-3 pt-3 border-t border-line flex flex-wrap items-center justify-between gap-2 text-[12px]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted">Nhóm dẫn dắt ({timeframe}):</span>
            {computed.series.slice(0, 3).map((s) => (
              <Link
                key={s.sector}
                to={`/discovery?sector=${encodeURIComponent(s.sector)}`}
                className="inline-flex items-center gap-1.5 rounded-[5px] border border-line bg-soft px-2.5 py-0.5 text-[11.5px] font-medium text-ink hover:border-line-strong transition-colors"
              >
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: s.color }} />
                <span>
                  {s.label}
                </span>
                <span className="font-mono text-gain tnum">
                  {s.latestRs >= 0 ? "+" : ""}
                  {s.latestRs.toFixed(1)}%
                </span>
              </Link>
            ))}
          </div>
          <Link to="/discovery" className="text-[12px] font-medium text-mineral hover:underline">
            Lọc cổ phiếu theo ngành →
          </Link>
        </div>
      )}
    </Panel>
  )
}
