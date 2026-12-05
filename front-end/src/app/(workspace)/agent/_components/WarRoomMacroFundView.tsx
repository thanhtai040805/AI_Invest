"use client"

import React, { useMemo, useState } from "react"
import { ChevronDown, ChevronUp, Search, X } from "lucide-react"
import { Link } from "@/lib/router"
import { displayDate } from "@/lib/financial-date"
import { numeric, object, type RecordData } from "@/lib/agent-report"
import type { ApiProblem } from "@/lib/api/client"
import type { PortfolioSnapshot } from "@/lib/use-portfolio"
import {
  fmtNumberVi,
  fmtPctVi,
  fmtVnd,
  normalizeOrdersAndRoundTrips,
  shortVnd,
  signedPctVi,
  signedVnd,
  toFiniteNumber,
  type EquityWindowSize,
} from "@/lib/portfolio-analytics"
import {
  buildMacroSeries,
  formatExclusionMetric,
  formatExclusionReason,
  localizeRegime,
  WAR_ROOM_MACRO_COLORS,
  WAR_ROOM_REGIME_COLORS,
} from "@/lib/war-room-analytics"
import { PortfolioEquityChart } from "../../portfolio/_components/PortfolioEquityChart"

export interface WarRoomMacroFundViewProps {
  date: string
  msEntry?: RecordData
  msHistory: RecordData[]
  udEntry?: RecordData
  portfolio: PortfolioSnapshot | null
  accountError: ApiProblem | null
  onRetryAccount: () => void
}

function polylinePath(pts: { x: number; y: number }[]): string {
  if (pts.length === 0) return ""
  return pts
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ")
}

export function WarRoomMacroFundView({
  date,
  msEntry,
  msHistory,
  udEntry,
  portfolio,
  accountError,
  onRetryAccount,
}: WarRoomMacroFundViewProps) {
  const [macroActiveIdx, setMacroActiveIdx] = useState<number | null>(null)
  const [showMacroTable, setShowMacroTable] = useState(false)
  const [showExclusions, setShowExclusions] = useState(false)
  const [exclusionQuery, setExclusionQuery] = useState("")
  const [exclusionCategory, setExclusionCategory] = useState<"all" | "liquidity" | "other">("all")
  const [exclusionPage, setExclusionPage] = useState(0)
  const [fundWindowSize, setFundWindowSize] = useState<EquityWindowSize>("all")

  const msOut = object(msEntry?.outputs)
  const regime = localizeRegime(msOut.current_regime)
  const cashTarget = numeric(msOut.garch_cash_target_pct)
  const cashClamped = cashTarget !== null ? Math.min(100, Math.max(0, cashTarget)) : null

  const { points, vixBounds, regimeProbabilities } = useMemo(
    () => buildMacroSeries(msHistory, msEntry, date || undefined),
    [msHistory, msEntry, date]
  )

  const udCounts = object(udEntry?.filtered_counts)
  const totalScanned = numeric(udCounts.initial_universe) ?? numeric(udCounts.total_scanned)
  const exclusions = useMemo<RecordData[]>(() => {
    const counts = object(udEntry?.filtered_counts)
    if (Array.isArray(counts.exclusion_log)) return counts.exclusion_log as RecordData[]
    if (Array.isArray(udEntry?.exclusion_log)) return udEntry.exclusion_log as RecordData[]
    return []
  }, [udEntry])

  const liquidityRejected = useMemo(
    () =>
      exclusions.filter((ex) => /LIQUIDITY|ADTV/i.test(String(ex.reason || ex.detail || ""))).length,
    [exclusions]
  )
  const otherRejected = Math.max(0, exclusions.length - liquidityRejected)
  const passedLayer0 =
    totalScanned !== null ? Math.max(0, totalScanned - exclusions.length) : null

  const filteredExclusions = useMemo(() => {
    const q = exclusionQuery.trim().toLowerCase()
    return exclusions.filter((ex) => {
      const isLiq = /LIQUIDITY|ADTV/i.test(String(ex.reason || ex.detail || ""))
      if (exclusionCategory === "liquidity" && !isLiq) return false
      if (exclusionCategory === "other" && isLiq) return false
      if (!q) return true
      return (
        String(ex.ticker || "").toLowerCase().includes(q) ||
        String(ex.reason || "").toLowerCase().includes(q) ||
        String(ex.detail || "").toLowerCase().includes(q)
      )
    })
  }, [exclusions, exclusionCategory, exclusionQuery])

  const pageSize = 8
  const totalPages = Math.max(1, Math.ceil(filteredExclusions.length / pageSize))
  const safePage = Math.min(exclusionPage, totalPages - 1)
  const pagedExclusions = filteredExclusions.slice(safePage * pageSize, (safePage + 1) * pageSize)

  // Honest Linear Split Macro SVG Geometry (Upper: 0-100% Breadth/Cash, Lower: Numeric VIX-VN)
  const W = 720
  const H = 224
  const padL = 44
  const padR = 16
  const padT = 14
  const upperH = 114
  const gapH = 26
  const lowerTop = padT + upperH + gapH
  const lowerH = 44
  const plotW = W - padL - padR

  const xAt = (idx: number) =>
    points.length <= 1 ? padL + plotW / 2 : padL + (idx / (points.length - 1)) * plotW
  const yPct = (pct: number) => padT + upperH - (Math.min(100, Math.max(0, pct)) / 100) * upperH
  const yVix = (v: number) =>
    lowerTop +
    lowerH -
    ((v - vixBounds.min) / Math.max(0.1, vixBounds.max - vixBounds.min)) * lowerH

  const b20Coords = points.map((p, i) => ({ x: xAt(i), y: yPct(p.breadth20) }))
  const b50Coords = points.map((p, i) => ({ x: xAt(i), y: yPct(p.breadth50) }))
  const cashCoords = points.map((p, i) => ({ x: xAt(i), y: yPct(p.cash) }))
  const vixCoords = points
    .map((p, i) => (p.vix !== null ? { x: xAt(i), y: yVix(p.vix), idx: i } : null))
    .filter((v): v is { x: number; y: number; idx: number } => v !== null)

  const focusedPt =
    macroActiveIdx !== null && points[macroActiveIdx]
      ? points[macroActiveIdx]
      : points[points.length - 1] ?? null
  const focusedX = macroActiveIdx !== null ? xAt(macroActiveIdx) : null

  const handleMacroKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (points.length === 0) return
    if (e.key === "ArrowLeft") {
      e.preventDefault()
      setMacroActiveIdx((cur) => (cur === null ? points.length - 1 : Math.max(0, cur - 1)))
    } else if (e.key === "ArrowRight") {
      e.preventDefault()
      setMacroActiveIdx((cur) => (cur === null ? 0 : Math.min(points.length - 1, cur + 1)))
    } else if (e.key === "Home") {
      e.preventDefault()
      setMacroActiveIdx(0)
    } else if (e.key === "End") {
      e.preventDefault()
      setMacroActiveIdx(points.length - 1)
    } else if (e.key === "Escape") {
      setMacroActiveIdx(null)
    }
  }

  // AI Shadow Fund clean analytics (reusing verified normalizeOrdersAndRoundTrips — zero cancelled-order bug!)
  const fundSummary = portfolio?.summary
  const rawFundObj = (fundSummary ?? {}) as unknown as Record<string, unknown>
  const fundNav = toFiniteNumber(fundSummary?.nav)
  const fundCash = toFiniteNumber(fundSummary?.cash) ?? 0
  const fundOpeningCash = toFiniteNumber(fundSummary?.openingCash)
  const fundMarketValue =
    toFiniteNumber(rawFundObj.marketValue) ??
    (fundNav !== null ? Math.max(0, fundNav - fundCash) : null)
  const fundRealizedPnl = toFiniteNumber(fundSummary?.realizedPnl)
  const fundUnrealizedPnl = toFiniteNumber(fundSummary?.unrealizedPnl)
  const fundTotalPnl = toFiniteNumber(fundSummary?.totalPnl)
  const fundReturnPct = toFiniteNumber(fundSummary?.totalReturnPct)
  const fundFees = toFiniteNumber(rawFundObj.fees)
  const fundSharpe = toFiniteNumber(portfolio?.risks?.sharpe)
  const fundAlpha = toFiniteNumber(portfolio?.risks?.alpha)
  const fundBeta = toFiniteNumber(portfolio?.risks?.beta)
  const fundMaxDd = toFiniteNumber(portfolio?.risks?.maxDrawdown)

  const fundOrdersData = useMemo(
    () => normalizeOrdersAndRoundTrips(portfolio?.orders ?? []),
    [portfolio?.orders]
  )
  const fundWinners = useMemo(
    () => fundOrdersData.closedTrades.filter((t) => t.pnlVnd > 0).slice(0, 3),
    [fundOrdersData.closedTrades]
  )
  const fundLosersCount = useMemo(
    () => fundOrdersData.closedTrades.filter((t) => t.pnlVnd < 0).length,
    [fundOrdersData.closedTrades]
  )

  return (
    <div className="divide-y divide-[var(--color-line)] bg-[var(--color-surface)]">
      {/* BAND 1: Macro Regime Split Charts (8/12) + Segmented HMM Bar & Layer 0 Summary (4/12) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)]">
        {/* LEFT 8/12: Honest Unclamped 0-100% Breadth/Cash Chart + Dedicated Numeric VIX-VN Sub-Pane */}
        <section aria-label="Giám sát vĩ mô và chu kỳ dòng tiền" className="lg:col-span-8 px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[13.5px] font-semibold text-[var(--color-ink)]">
                Sức khỏe thị trường &amp; Mức độ biến động
              </h2>
              <p className="mt-0.5 text-[11.5px] text-[var(--color-muted)]">
                Tỷ lệ cổ phiếu giữ đà tăng (0–100%), mức tiền mặt nên giữ và chỉ số biến động VIX-VN · {points.length} phiên
              </p>
            </div>
            {points.length > 0 && (
              <button
                type="button"
                aria-pressed={showMacroTable}
                onClick={() => setShowMacroTable((v) => !v)}
                className={`h-6.5 rounded-[5px] px-2 text-[11px] font-medium transition-colors ${
                  showMacroTable
                    ? "bg-[var(--color-soft)] text-[var(--color-ink)]"
                    : "text-[var(--color-muted)] hover:bg-[var(--color-soft)]/70 hover:text-[var(--color-ink)]"
                }`}
              >
                {showMacroTable ? "Biểu đồ" : "Bảng"}
              </button>
            )}
          </div>

          {/* Live Readout & Validated Series Legend (Fixed Single-Line Height: 0.00px Shift on Hover!) */}
          {focusedPt && (
            <div
              aria-live="polite"
              className="mt-2.5 flex h-5 items-center gap-x-3.5 overflow-hidden whitespace-nowrap font-mono text-[11.5px] tabular-nums"
            >
              <span className="text-[var(--color-muted)]">
                Phiên <strong className="font-medium text-[var(--color-ink)]">{focusedPt.shortDate}</strong>
              </span>
              <span className="inline-flex items-center gap-1.5 text-[var(--color-ink-2)]">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: WAR_ROOM_MACRO_COLORS.breadth20 }} />
                Tăng ngắn hạn <strong className="text-[var(--color-ink)]">{fmtPctVi(focusedPt.breadth20, 1)}</strong>
              </span>
              <span className="inline-flex items-center gap-1.5 text-[var(--color-ink-2)]">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: WAR_ROOM_MACRO_COLORS.breadth50 }} />
                Tăng trung hạn <strong className="text-[var(--color-ink)]">{fmtPctVi(focusedPt.breadth50, 1)}</strong>
              </span>
              <span className="inline-flex items-center gap-1.5 text-[var(--color-ink-2)]">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: WAR_ROOM_MACRO_COLORS.cash }} />
                Tiền mặt <strong className="text-[var(--color-ink)]">{fmtPctVi(focusedPt.cash, 1)}</strong>
              </span>
              <span className="inline-flex items-center gap-1.5 text-[var(--color-ink-2)]">
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: WAR_ROOM_MACRO_COLORS.vix }} />
                VIX-VN <strong className="text-[var(--color-ink)]">{fmtNumberVi(focusedPt.vix, 1)}</strong>
              </span>
            </div>
          )}

          {points.length === 0 ? (
            <div className="mt-3 flex h-[220px] items-center justify-center border-y border-[var(--color-line)] text-[12px] text-[var(--color-muted)]">
              Chưa có chuỗi dữ liệu giám sát vĩ mô cho phiên này.
            </div>
          ) : showMacroTable ? (
            <div className="mt-3 h-[224px] overflow-auto border-y border-[var(--color-line)]">
              <table className="w-full text-left font-mono text-[11.5px] tabular-nums whitespace-nowrap">
                <thead className="sticky top-0 bg-[var(--color-surface)] shadow-[inset_0_-1px_0_var(--color-line)]">
                  <tr className="text-[10px] uppercase tracking-[0.06em] text-[var(--color-muted)]">
                    <th className="py-1.5 pr-3 font-medium">Phiên</th>
                    <th className="px-3 py-1.5 text-right font-medium">Tăng ngắn hạn</th>
                    <th className="px-3 py-1.5 text-right font-medium">Tăng trung hạn</th>
                    <th className="px-3 py-1.5 text-right font-medium">Tiền nên giữ</th>
                    <th className="py-1.5 pl-3 text-right font-medium">VIX-VN</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-line)]/55">
                  {[...points].reverse().map((p) => (
                    <tr key={p.fullDate} className="hover:bg-[var(--color-paper)]/65">
                      <td className="py-1.5 pr-3 text-[var(--color-ink-2)]">{displayDate(p.fullDate)}</td>
                      <td className="px-3 py-1.5 text-right text-[var(--color-ink)]">{fmtPctVi(p.breadth20, 1)}</td>
                      <td className="px-3 py-1.5 text-right text-[var(--color-ink)]">{fmtPctVi(p.breadth50, 1)}</td>
                      <td className="px-3 py-1.5 text-right text-[var(--color-ink)]">{fmtPctVi(p.cash, 1)}</td>
                      <td className="py-1.5 pl-3 text-right text-[var(--color-ink)]">{fmtNumberVi(p.vix, 1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="mt-2">
              <svg
                viewBox={`0 0 ${W} ${H}`}
                role="img"
                tabIndex={0}
                aria-label="Biểu đồ tuyến tính độ rộng thị trường 0 đến 100 phần trăm và chỉ số biến động VIX-VN tách trục riêng"
                onKeyDown={handleMacroKeyDown}
                onMouseLeave={() => setMacroActiveIdx(null)}
                className="h-[224px] w-full select-none overflow-visible focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--color-ink)]/40 rounded"
              >
                {/* Upper Pane: 0%, 50%, 100% Solid Hairlines (Unclamped!) */}
                {[0, 50, 100].map((tick) => {
                  const y = yPct(tick)
                  return (
                    <g key={`macro-y-${tick}`}>
                      <line
                        x1={padL}
                        y1={y}
                        x2={W - padR}
                        y2={y}
                        stroke={tick === 50 ? "var(--color-line-strong)" : "var(--color-line)"}
                        strokeWidth={tick === 50 ? "1" : "0.75"}
                      />
                      <text
                        x={padL - 7}
                        y={y + 3}
                        textAnchor="end"
                        className="fill-[var(--color-muted)] font-mono text-[9.5px]"
                      >
                        {tick}%
                      </text>
                    </g>
                  )
                })}
                <text
                  x={W - padR}
                  y={yPct(50) - 4}
                  textAnchor="end"
                  className="fill-[var(--color-muted)] font-sans text-[9px]"
                >
                  Ngưỡng mở mua ≥ 50%
                </text>

                {/* Upper Series Polylines (No Cubic Spline Overshoot!) */}
                {b20Coords.length >= 2 && (
                  <path
                    d={polylinePath(b20Coords)}
                    fill="none"
                    stroke={WAR_ROOM_MACRO_COLORS.breadth20}
                    strokeWidth="2"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                )}
                {b50Coords.length >= 2 && (
                  <path
                    d={polylinePath(b50Coords)}
                    fill="none"
                    stroke={WAR_ROOM_MACRO_COLORS.breadth50}
                    strokeWidth="1.75"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                )}
                {cashCoords.length >= 2 && (
                  <path
                    d={polylinePath(cashCoords)}
                    fill="none"
                    stroke={WAR_ROOM_MACRO_COLORS.cash}
                    strokeWidth="1.75"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                )}

                {/* Lower Sub-Pane: Dedicated Numeric VIX-VN Scale */}
                <text
                  x={padL}
                  y={lowerTop - 6}
                  className="fill-[var(--color-muted)] font-sans text-[9.5px]"
                >
                  Chỉ số biến động VIX-VN (thang điểm riêng)
                </text>
                {[vixBounds.min, vixBounds.max].map((tick, idx) => {
                  const y = yVix(tick)
                  return (
                    <g key={`vix-y-${idx}`}>
                      <line
                        x1={padL}
                        y1={y}
                        x2={W - padR}
                        y2={y}
                        stroke="var(--color-line)"
                        strokeWidth="0.75"
                      />
                      <text
                        x={padL - 7}
                        y={y + 3}
                        textAnchor="end"
                        className="fill-[var(--color-muted)] font-mono text-[9px]"
                      >
                        {fmtNumberVi(tick, 0)}
                      </text>
                    </g>
                  )
                })}
                {vixCoords.length >= 2 && (
                  <path
                    d={polylinePath(vixCoords)}
                    fill="none"
                    stroke={WAR_ROOM_MACRO_COLORS.vix}
                    strokeWidth="1.75"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                )}

                {/* Clean 3 X-Axis Dates (Start, Mid, End — Zero Crowding!) */}
                {points.length > 0 && (
                  <>
                    <text
                      x={padL}
                      y={H - 4}
                      textAnchor="start"
                      className="fill-[var(--color-muted)] font-mono text-[9.5px]"
                    >
                      {points[0].shortDate}
                    </text>
                    {points.length >= 3 && (
                      <text
                        x={xAt(Math.floor((points.length - 1) / 2))}
                        y={H - 4}
                        textAnchor="middle"
                        className="fill-[var(--color-muted)] font-mono text-[9.5px]"
                      >
                        {points[Math.floor((points.length - 1) / 2)].shortDate}
                      </text>
                    )}
                    {points.length >= 2 && (
                      <text
                        x={W - padR}
                        y={H - 4}
                        textAnchor="end"
                        className="fill-[var(--color-ink-2)] font-mono text-[9.5px] font-medium"
                      >
                        {points[points.length - 1].shortDate}
                      </text>
                    )}
                  </>
                )}

                {/* Active Scrubbing Crosshair & Dots for ALL 4 Series */}
                {focusedX !== null && macroActiveIdx !== null && points[macroActiveIdx] && (
                  <g className="pointer-events-none">
                    <line
                      x1={focusedX}
                      y1={padT}
                      x2={focusedX}
                      y2={lowerTop + lowerH}
                      stroke="var(--color-ink)"
                      strokeOpacity="0.3"
                      strokeWidth="1"
                    />
                    <circle
                      cx={b20Coords[macroActiveIdx].x}
                      cy={b20Coords[macroActiveIdx].y}
                      r="4"
                      fill={WAR_ROOM_MACRO_COLORS.breadth20}
                      stroke="var(--color-surface)"
                      strokeWidth="2"
                    />
                    <circle
                      cx={b50Coords[macroActiveIdx].x}
                      cy={b50Coords[macroActiveIdx].y}
                      r="3.5"
                      fill={WAR_ROOM_MACRO_COLORS.breadth50}
                      stroke="var(--color-surface)"
                      strokeWidth="2"
                    />
                    <circle
                      cx={cashCoords[macroActiveIdx].x}
                      cy={cashCoords[macroActiveIdx].y}
                      r="3.5"
                      fill={WAR_ROOM_MACRO_COLORS.cash}
                      stroke="var(--color-surface)"
                      strokeWidth="2"
                    />
                    {points[macroActiveIdx].vix !== null && (
                      <circle
                        cx={focusedX}
                        cy={yVix(points[macroActiveIdx].vix!)}
                        r="3.5"
                        fill={WAR_ROOM_MACRO_COLORS.vix}
                        stroke="var(--color-surface)"
                        strokeWidth="2"
                      />
                    )}
                  </g>
                )}

                {/* Invisible Pointer Hit Columns */}
                {points.map((pt, idx) => {
                  const colW = points.length <= 1 ? plotW : plotW / Math.max(1, points.length - 1)
                  const rx = Math.max(padL, xAt(idx) - colW / 2)
                  const rw = Math.min(W - padR - rx, colW)
                  return (
                    <rect
                      key={pt.fullDate}
                      x={rx}
                      y={padT}
                      width={Math.max(8, rw)}
                      height={lowerTop + lowerH - padT}
                      fill="transparent"
                      className="cursor-crosshair"
                      onMouseEnter={() => setMacroActiveIdx(idx)}
                    />
                  )
                })}
              </svg>
            </div>
          )}
        </section>

        {/* RIGHT 4/12: Dynamic Regime Segmented Bar + GARCH Cash Meter + Layer 0 Funnel (Zero Concentric Donut!) */}
        <aside
          aria-label="Xác suất chế độ thị trường và sàng lọc Lớp 0"
          className="lg:col-span-4 px-5 py-4 flex flex-col justify-between gap-4"
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[var(--color-muted)]">
                Xu hướng thị trường hiện tại
              </h2>
              <span
                className={`font-mono text-[11.5px] font-semibold ${
                  regime.tone === "gain"
                    ? "text-[var(--color-gain)]"
                    : regime.tone === "loss"
                      ? "text-[var(--color-loss)]"
                      : regime.tone === "warning"
                        ? "text-[var(--color-warning)]"
                        : "text-[var(--color-ink)]"
                }`}
              >
                {regime.short}
              </span>
            </div>

            <p className="mt-1 text-[12px] leading-relaxed text-[var(--color-ink-2)]">
              {regime.summary}
            </p>

            {/* Thin 8px Segmented Horizontal Regime Bar (Validated CVD-Safe #1F8A68 / #B87D14 / #B83B5E) */}
            <div className="mt-3.5">
              <div
                className="flex h-2 w-full gap-[2px] overflow-hidden rounded-[4px] bg-[var(--color-paper)]"
                role="img"
                aria-label={`Tăng trưởng ${fmtPctVi(regimeProbabilities.bull, 1)}, Đi ngang ${fmtPctVi(regimeProbabilities.range, 1)}, Phòng thủ ${fmtPctVi(regimeProbabilities.bear, 1)}`}
              >
                {regimeProbabilities.bull > 0 && (
                  <div
                    title={`Tăng trưởng: ${fmtPctVi(regimeProbabilities.bull, 1)}`}
                    className="h-full"
                    style={{
                      width: `${regimeProbabilities.bull}%`,
                      backgroundColor: WAR_ROOM_REGIME_COLORS.bull,
                    }}
                  />
                )}
                {regimeProbabilities.range > 0 && (
                  <div
                    title={`Đi ngang: ${fmtPctVi(regimeProbabilities.range, 1)}`}
                    className="h-full"
                    style={{
                      width: `${regimeProbabilities.range}%`,
                      backgroundColor: WAR_ROOM_REGIME_COLORS.range,
                    }}
                  />
                )}
                {regimeProbabilities.bear > 0 && (
                  <div
                    title={`Phòng thủ: ${fmtPctVi(regimeProbabilities.bear, 1)}`}
                    className="h-full"
                    style={{
                      width: `${regimeProbabilities.bear}%`,
                      backgroundColor: WAR_ROOM_REGIME_COLORS.bear,
                    }}
                  />
                )}
              </div>

              <div className="mt-2 grid grid-cols-3 gap-2 font-mono text-[11px] tabular-nums">
                <div>
                  <span className="inline-flex items-center gap-1 font-sans text-[10.5px] text-[var(--color-muted)]">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: WAR_ROOM_REGIME_COLORS.bull }} />
                    Tăng trưởng
                  </span>
                  <div className="font-semibold text-[var(--color-ink)]">
                    {fmtPctVi(regimeProbabilities.bull, 1)}
                  </div>
                </div>
                <div>
                  <span className="inline-flex items-center gap-1 font-sans text-[10.5px] text-[var(--color-muted)]">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: WAR_ROOM_REGIME_COLORS.range }} />
                    Đi ngang
                  </span>
                  <div className="font-semibold text-[var(--color-ink)]">
                    {fmtPctVi(regimeProbabilities.range, 1)}
                  </div>
                </div>
                <div>
                  <span className="inline-flex items-center gap-1 font-sans text-[10.5px] text-[var(--color-muted)]">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: WAR_ROOM_REGIME_COLORS.bear }} />
                    Phòng thủ
                  </span>
                  <div className="font-semibold text-[var(--color-ink)]">
                    {fmtPctVi(regimeProbabilities.bear, 1)}
                  </div>
                </div>
              </div>
            </div>

            {/* Separate Honest GARCH Cash Buffer Meter */}
            <div className="mt-4 pt-3 border-t border-[var(--color-line)]/70">
              <div className="flex items-baseline justify-between text-[11.5px]">
                <span className="text-[var(--color-ink-2)]">Tỷ lệ tiền mặt nên giữ tối thiểu</span>
                <span className="font-mono font-semibold text-[var(--color-ink)] tabular-nums">
                  {cashClamped !== null ? fmtPctVi(cashClamped, 1) : "—"}
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-[3px] bg-[var(--color-paper)]">
                {cashClamped !== null && cashClamped > 0 && (
                  <div
                    className="h-full rounded-r-[3px] bg-[var(--color-mineral)]"
                    style={{ width: `${cashClamped}%` }}
                  />
                )}
              </div>
            </div>
          </div>

          {/* Safety Filter Summary */}
          <div className="border-t border-[var(--color-line)] pt-3">
            <div className="flex items-center justify-between gap-2 text-[11.5px]">
              <span className="font-semibold text-[var(--color-ink)]">Bộ lọc an toàn cổ phiếu</span>
              <span className="font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
                {totalScanned !== null
                  ? `Đạt ${fmtNumberVi(passedLayer0)}/${fmtNumberVi(totalScanned)} mã`
                  : `${fmtNumberVi(exclusions.length)} mã bị loại`}
              </span>
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-[var(--color-muted)]">
              <span>
                Loại {fmtNumberVi(liquidityRejected)} thanh khoản thấp · {fmtNumberVi(otherRejected)} BCTC &amp; khác
              </span>
              {exclusions.length > 0 && (
                <button
                  type="button"
                  aria-expanded={showExclusions}
                  onClick={() => setShowExclusions((v) => !v)}
                  className="inline-flex items-center gap-0.5 font-medium text-[var(--color-mineral)] hover:underline whitespace-nowrap"
                >
                  <span>{showExclusions ? "Ẩn danh sách" : "Xem mã bị loại"}</span>
                  {showExclusions ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
            </div>
          </div>
        </aside>
      </div>

      {/* BAND 2 (Collapsible): Layer 0 Exclusion Screener Table */}
      {showExclusions && exclusions.length > 0 && (
        <section aria-label="Danh sách cổ phiếu bị loại tại Lớp 0" className="bg-[var(--color-surface)]">
          <div className="min-h-[44px] px-5 border-b border-[var(--color-line)] flex flex-wrap items-center justify-between gap-3">
            <div role="tablist" aria-label="Lọc nhóm lý do loại bỏ" className="flex items-center gap-4 h-11">
              {(
                [
                  { id: "all", label: `Tất cả (${exclusions.length})` },
                  { id: "liquidity", label: `Thanh khoản < 15 tỷ (${liquidityRejected})` },
                  { id: "other", label: `BCTC & Khác (${otherRejected})` },
                ] as const
              ).map((tab) => {
                const active = exclusionCategory === tab.id
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setExclusionCategory(tab.id)
                      setExclusionPage(0)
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
            </div>

            <div className="relative py-1.5">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--color-muted)]" />
              <input
                type="search"
                value={exclusionQuery}
                onChange={(e) => {
                  setExclusionQuery(e.target.value)
                  setExclusionPage(0)
                }}
                placeholder="Tìm mã bị loại…"
                aria-label="Tìm mã cổ phiếu bị loại khỏi bộ lọc Lớp 0"
                className="h-7 w-[190px] rounded-[6px] border border-[var(--color-line)] bg-[var(--color-paper)]/55 pl-8 pr-6 text-[11.5px] text-[var(--color-ink)] placeholder:text-[var(--color-muted)] focus:border-[var(--color-ink)] focus:bg-[var(--color-surface)] focus:outline-none"
              />
              {exclusionQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setExclusionQuery("")
                    setExclusionPage(0)
                  }}
                  aria-label="Xóa tìm kiếm mã bị loại"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12px] tabular-nums">
              <thead className="border-b border-[var(--color-line)] text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--color-muted)]">
                <tr>
                  <th className="py-2 pl-5 pr-3 font-medium">Mã</th>
                  <th className="px-3 py-2 font-medium">Lý do loại trừ</th>
                  <th className="px-3 py-2 font-medium">Chỉ số ghi nhận</th>
                  <th className="py-2 pl-3 pr-5 text-right font-medium">Ngưỡng chuẩn</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-line)]/55">
                {pagedExclusions.map((ex, idx) => {
                  const metric = formatExclusionMetric(ex.reason, ex.detail)
                  return (
                    <tr key={`${String(ex.ticker || idx)}-${idx}`} className="hover:bg-[var(--color-paper)]/60">
                      <td className="py-2 pl-5 pr-3 font-mono font-bold text-[var(--color-ink)] whitespace-nowrap">
                        {String(ex.ticker || "—")}
                      </td>
                      <td className="px-3 py-2 text-[var(--color-ink-2)] whitespace-nowrap">
                        {formatExclusionReason(ex.reason)}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11.5px] text-[var(--color-ink-2)]">
                        {metric.actual}
                      </td>
                      <td className="py-2 pl-3 pr-5 text-right font-mono text-[11px] text-[var(--color-muted)] whitespace-nowrap">
                        {metric.threshold}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-[var(--color-line)] px-5 py-2.5 text-[11.5px] text-[var(--color-muted)]">
              <span className="font-mono tabular-nums">
                Trang {safePage + 1}/{totalPages} · {filteredExclusions.length} mã
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={safePage <= 0}
                  onClick={() => setExclusionPage((p) => Math.max(0, p - 1))}
                  className="rounded-[5px] border border-[var(--color-line)] px-2.5 py-1 text-[var(--color-ink-2)] hover:border-[var(--color-ink)] disabled:opacity-35"
                >
                  ‹ Trước
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages - 1}
                  onClick={() => setExclusionPage((p) => Math.min(totalPages - 1, p + 1))}
                  className="rounded-[5px] border border-[var(--color-line)] px-2.5 py-1 text-[var(--color-ink-2)] hover:border-[var(--color-ink)] disabled:opacity-35"
                >
                  Tiếp ›
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* BAND 3: Clearly Labeled AI Shadow Fund (Reuses Verified PortfolioEquityChart + Clean Accounting) */}
      <section aria-label="Hiệu suất Quỹ mẫu AI Committee" className="bg-[var(--color-surface)]">
        <div className="px-5 py-3 border-b border-[var(--color-line)] flex flex-wrap items-center justify-between gap-2 bg-[var(--color-paper)]/45">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <h2 className="text-[13.5px] font-semibold text-[var(--color-ink)]">
              Hiệu quả thực tế của Quỹ mẫu AI
            </h2>
            <span className="text-[11.5px] text-[var(--color-muted)]">
              Tài khoản giả lập 1 tỷ ₫ tự giao dịch theo khuyến nghị AI · tách biệt với tài sản cá nhân của bạn
            </span>
          </div>
          <Link
            to="/portfolio"
            className="text-[12px] font-medium text-[var(--color-mineral)] hover:underline whitespace-nowrap"
          >
            Xem Danh mục cá nhân →
          </Link>
        </div>

        {accountError && !portfolio ? (
          <div className="px-5 py-8 text-center">
            <p className="text-[12.5px] text-[var(--color-loss)]">
              Không tải được dữ liệu Quỹ mẫu AI: {accountError.message}
            </p>
            <button
              type="button"
              onClick={onRetryAccount}
              className="mt-3 rounded-[6px] border border-[var(--color-line)] px-3 py-1.5 text-[12px] font-medium text-[var(--color-ink)] hover:border-[var(--color-ink)]"
            >
              Thử lại
            </button>
          </div>
        ) : portfolio && fundSummary ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)]">
            {/* Left 8/12: Reused Linear PortfolioEquityChart (Default Full History, Keyboard + Table Twin) */}
            <div className="lg:col-span-8 px-5 py-4">
              <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--color-muted)]">
                    NAV Quỹ mẫu AI · {portfolio.positions.length} vị thế mở
                  </div>
                  <div className="mt-1 text-[28px] font-semibold leading-none tracking-[-0.025em] text-[var(--color-ink)]">
                    {fmtVnd(fundNav)}
                  </div>
                </div>
                <div className="flex items-center gap-4 font-mono text-[12px] tabular-nums">
                  <div>
                    <div className="font-sans text-[10.5px] text-[var(--color-muted)]">Lãi / lỗ ròng</div>
                    <div
                      className={`font-semibold whitespace-nowrap ${
                        (fundTotalPnl ?? 0) > 0
                          ? "text-[var(--color-gain)]"
                          : (fundTotalPnl ?? 0) < 0
                            ? "text-[var(--color-loss)]"
                            : "text-[var(--color-ink)]"
                      }`}
                    >
                      {signedVnd(fundTotalPnl)} ({signedPctVi(fundReturnPct)})
                    </div>
                  </div>
                </div>
              </div>

              <PortfolioEquityChart
                curvePoints={portfolio.performance.equityCurve}
                benchmarkPoints={portfolio.performance.benchmarkCurve}
                openingCash={fundOpeningCash}
                currentNav={fundNav}
                windowSize={fundWindowSize}
                onWindowSizeChange={setFundWindowSize}
              />
            </div>

            {/* Right 4/12: Honest Accounting Reconciliation + Top Closed Trades + Risk Strip */}
            <div className="lg:col-span-4 px-5 py-4 flex flex-col justify-between gap-4">
              <div>
                <h3 className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[var(--color-muted)] pb-2">
                  Đối soát quỹ mẫu
                </h3>
                <dl className="space-y-1.5 text-[12px]">
                  <div className="flex items-baseline justify-between gap-2 whitespace-nowrap">
                    <dt className="text-[var(--color-ink-2)]">Vốn gốc quỹ mẫu</dt>
                    <span className="flex-1 border-b border-dotted border-[var(--color-line)]" />
                    <dd className="font-mono font-medium text-[var(--color-ink)] tabular-nums">
                      {fmtVnd(fundOpeningCash)}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-2 whitespace-nowrap">
                    <dt className="text-[var(--color-ink-2)]">Tiền mặt · Cổ phiếu</dt>
                    <span className="flex-1 border-b border-dotted border-[var(--color-line)]" />
                    <dd className="font-mono text-[11.5px] text-[var(--color-ink)] tabular-nums">
                      {shortVnd(fundCash)} · {shortVnd(fundMarketValue)}
                    </dd>
                  </div>
                </dl>

                <dl className="mt-2.5 pt-2.5 border-t border-[var(--color-line)]/75 space-y-1.5 text-[12px]">
                  <div className="flex items-baseline justify-between gap-2 whitespace-nowrap">
                    <dt className="text-[var(--color-ink-2)]">Lãi / lỗ đang mở</dt>
                    <span className="flex-1 border-b border-dotted border-[var(--color-line)]" />
                    <dd
                      className={`font-mono font-medium tabular-nums ${
                        (fundUnrealizedPnl ?? 0) > 0
                          ? "text-[var(--color-gain)]"
                          : (fundUnrealizedPnl ?? 0) < 0
                            ? "text-[var(--color-loss)]"
                            : "text-[var(--color-ink)]"
                      }`}
                    >
                      {signedVnd(fundUnrealizedPnl)}
                    </dd>
                  </div>
                  <div className="flex items-baseline justify-between gap-2 whitespace-nowrap">
                    <dt className="text-[var(--color-ink-2)]">Lãi / lỗ đã chốt (ròng)</dt>
                    <span className="flex-1 border-b border-dotted border-[var(--color-line)]" />
                    <dd
                      className={`font-mono font-medium tabular-nums ${
                        (fundRealizedPnl ?? 0) > 0
                          ? "text-[var(--color-gain)]"
                          : (fundRealizedPnl ?? 0) < 0
                            ? "text-[var(--color-loss)]"
                            : "text-[var(--color-ink)]"
                      }`}
                    >
                      {signedVnd(fundRealizedPnl)}
                    </dd>
                  </div>
                  {fundFees !== null && fundFees > 0 && (
                    <div className="flex items-baseline justify-between gap-2 text-[11px] whitespace-nowrap">
                      <dt className="text-[var(--color-muted)]">Phí &amp; thuế đã nộp</dt>
                      <span className="flex-1 border-b border-dotted border-[var(--color-line)]/60" />
                      <dd className="font-mono text-[var(--color-muted)] tabular-nums">
                        −{fmtVnd(fundFees)}
                      </dd>
                    </div>
                  )}
                </dl>

                {/* Verified Filled-Only Top Closed Attribution */}
                {fundOrdersData.closedTrades.length > 0 && (
                  <div className="mt-3 pt-3 border-t border-[var(--color-line)]/75">
                    <div className="flex items-center justify-between text-[11px] text-[var(--color-muted)] mb-1.5">
                      <span>Thương vụ đã chốt ({fundOrdersData.closedTrades.length} mã)</span>
                      <span className="font-mono tabular-nums">
                        {fundOrdersData.filledOrdersCount} lệnh khớp
                      </span>
                    </div>
                    <div className="space-y-1 font-mono text-[11.5px] tabular-nums">
                      {fundWinners.map((w) => (
                        <div key={w.sym} className="flex items-center justify-between gap-2 whitespace-nowrap">
                          <span className="font-semibold text-[var(--color-ink)]">
                            {w.sym}{" "}
                            <span className="font-normal text-[var(--color-gain)]">
                              {signedPctVi(w.retPct, 1)}
                            </span>
                          </span>
                          <span className="font-medium text-[var(--color-gain)]">
                            {shortVnd(w.pnlVnd, true)}
                          </span>
                        </div>
                      ))}
                      {fundLosersCount > 0 && (
                        <div className="flex items-center justify-between gap-2 text-[var(--color-loss)] whitespace-nowrap">
                          <span className="font-sans text-[11px]">Cắt lỗ ({fundLosersCount} mã)</span>
                          <span className="font-medium">{shortVnd(fundOrdersData.totalCutLossVnd, true)}</span>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* 4-Metric Hairline Risk Strip (VN Commas + Dynamic Alpha Color) */}
              <div className="border-t border-[var(--color-line)] pt-3">
                <div className="grid grid-cols-4 divide-x divide-[var(--color-line)] text-center font-mono tabular-nums">
                  <div className="pr-2">
                    <div className="font-sans text-[10.5px] text-[var(--color-muted)]">Sharpe</div>
                    <div className="mt-0.5 text-[13px] font-semibold text-[var(--color-ink)]">
                      {fmtNumberVi(fundSharpe, 2)}
                    </div>
                  </div>
                  <div className="px-2">
                    <div className="font-sans text-[10.5px] text-[var(--color-muted)]">Vượt VNI</div>
                    <div
                      className={`mt-0.5 text-[13px] font-semibold ${
                        (fundAlpha ?? 0) > 0
                          ? "text-[var(--color-gain)]"
                          : (fundAlpha ?? 0) < 0
                            ? "text-[var(--color-loss)]"
                            : "text-[var(--color-ink)]"
                      }`}
                    >
                      {fundAlpha !== null ? signedPctVi(fundAlpha, 2) : "—"}
                    </div>
                  </div>
                  <div className="px-2">
                    <div className="font-sans text-[10.5px] text-[var(--color-muted)]">Độ nhạy Beta</div>
                    <div className="mt-0.5 text-[13px] font-semibold text-[var(--color-ink)]">
                      {fmtNumberVi(fundBeta, 2)}
                    </div>
                  </div>
                  <div className="pl-2">
                    <div className="font-sans text-[10.5px] text-[var(--color-muted)]">Sụt giảm tối đa</div>
                    <div className="mt-0.5 text-[13px] font-semibold text-[var(--color-ink)]">
                      {fundMaxDd !== null ? fmtPctVi(-Math.abs(fundMaxDd), 2) : "—"}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="px-5 py-8 text-center text-[12px] text-[var(--color-muted)]">
            Đang đồng bộ số liệu Quỹ mẫu AI Committee…
          </div>
        )}
      </section>
    </div>
  )
}
