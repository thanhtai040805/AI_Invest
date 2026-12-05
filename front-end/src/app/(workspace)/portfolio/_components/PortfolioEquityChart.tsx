"use client"

import React, { useMemo, useState } from "react"
import {
  buildEquitySeries,
  fmtPctVi,
  fmtShortDate,
  fmtVnd,
  shortVnd,
  signedPctVi,
  type EquityWindowSize,
} from "@/lib/portfolio-analytics"

export interface PortfolioEquityChartProps {
  curvePoints: { date: string; value: number }[]
  benchmarkPoints?: { date: string; value: number }[]
  openingCash: number | null
  currentNav: number | null
  windowSize: EquityWindowSize
  onWindowSizeChange: (w: EquityWindowSize) => void
}

function polylinePath(pts: { x: number; y: number }[]): string {
  if (pts.length === 0) return ""
  return pts
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ")
}

function areaPath(pts: { x: number; y: number }[], baselineY: number): string {
  if (pts.length < 2) return ""
  const line = polylinePath(pts)
  const firstX = pts[0].x.toFixed(1)
  const lastX = pts[pts.length - 1].x.toFixed(1)
  return `${line} L ${lastX} ${baselineY.toFixed(1)} L ${firstX} ${baselineY.toFixed(1)} Z`
}

export function PortfolioEquityChart({
  curvePoints,
  benchmarkPoints,
  openingCash,
  currentNav,
  windowSize,
  onWindowSizeChange,
}: PortfolioEquityChartProps) {
  const [chartMode, setChartMode] = useState<"nav" | "vni">("nav")
  const [showTable, setShowTable] = useState(false)
  const [activeIdx, setActiveIdx] = useState<number | null>(null)

  const { series, baseCapital, navBounds, pctBounds, minDrawdownPct, peakIdx } = useMemo(
    () => buildEquitySeries(curvePoints, benchmarkPoints, openingCash, windowSize),
    [curvePoints, benchmarkPoints, openingCash, windowSize]
  )

  const W = 740
  const H = 224
  const padL = 64
  const padR = 16
  const padT = 16
  const mainH = 116
  const gapH = 28
  const ddTop = padT + mainH + gapH
  const ddH = 40
  const plotW = W - padL - padR

  const yNav = (val: number) =>
    padT + mainH - ((val - navBounds.min) / Math.max(navBounds.max - navBounds.min, 1)) * mainH

  const yPct = (val: number) =>
    padT + mainH - ((val - pctBounds.min) / Math.max(pctBounds.max - pctBounds.min, 0.1)) * mainH

  const yDd = (ddPct: number) => {
    const denom = Math.abs(minDrawdownPct)
    const ratio = denom > 0 ? Math.min(1, Math.max(0, Math.abs(Math.min(0, ddPct)) / denom)) : 0
    return ddTop + ratio * (ddH - 4)
  }

  const navCoords = useMemo(
    () =>
      series.map((pt, idx) => ({
        x: padL + (idx / Math.max(series.length - 1, 1)) * plotW,
        y: chartMode === "nav" ? yNav(pt.nav) : yPct(pt.windowPortRetPct),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [series, chartMode, navBounds.min, navBounds.max, pctBounds.min, pctBounds.max]
  )

  const vniCoords = useMemo(
    () =>
      series.map((pt, idx) => ({
        x: padL + (idx / Math.max(series.length - 1, 1)) * plotW,
        y: yPct(pt.vniRetPct),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [series, pctBounds.min, pctBounds.max]
  )

  const ddCoords = useMemo(
    () =>
      series.map((pt, idx) => ({
        x: padL + (idx / Math.max(series.length - 1, 1)) * plotW,
        y: yDd(pt.ddPct),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [series, minDrawdownPct]
  )

  const navLine = polylinePath(navCoords)
  const navArea = areaPath(navCoords, padT + mainH)
  const vniLine = polylinePath(vniCoords)
  const ddLine = polylinePath(ddCoords)
  const ddArea = areaPath(ddCoords, ddTop)

  const lastPt = series.length > 0 ? series[series.length - 1] : null
  const focusedPt = activeIdx !== null && series[activeIdx] ? series[activeIdx] : lastPt
  const focusedCoord = activeIdx !== null ? navCoords[activeIdx] : null
  const focusedVniCoord = activeIdx !== null ? vniCoords[activeIdx] : null
  const lastCoord = navCoords.length > 0 ? navCoords[navCoords.length - 1] : null
  const peakPt = series[peakIdx] ?? null
  const peakCoord = navCoords[peakIdx] ?? null

  const zeroOrBaseY = chartMode === "nav" ? yNav(baseCapital) : yPct(0)
  const showBaseRule = zeroOrBaseY >= padT + 6 && zeroOrBaseY <= padT + mainH - 6

  const handleKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (series.length === 0) return
    if (e.key === "ArrowLeft") {
      e.preventDefault()
      setActiveIdx((cur) => (cur === null ? series.length - 1 : Math.max(0, cur - 1)))
    } else if (e.key === "ArrowRight") {
      e.preventDefault()
      setActiveIdx((cur) => (cur === null ? 0 : Math.min(series.length - 1, cur + 1)))
    } else if (e.key === "Home") {
      e.preventDefault()
      setActiveIdx(0)
    } else if (e.key === "End") {
      e.preventDefault()
      setActiveIdx(series.length - 1)
    } else if (e.key === "Escape") {
      setActiveIdx(null)
    }
  }

  return (
    <div className="mt-3">
      {/* Row 1: Static Context + Controls Toolbar (NEVER wraps or shifts on hover!) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-[11px] text-[var(--color-muted)] whitespace-nowrap tabular-nums">
          {series.length > 0
            ? windowSize === "all"
              ? `Toàn kỳ · ${series.length} phiên`
              : `${windowSize} phiên gần nhất`
            : "Chuỗi NAV theo phiên"}
        </span>

        {curvePoints.length > 1 && (
          <div className="flex shrink-0 items-center gap-1.5">
            {/* Soft-tinted Mode Switcher (No Pitch-Black Blocks) */}
            <div className="inline-flex items-center gap-0.5 rounded-[6px] bg-[var(--color-paper)] p-0.5 text-[11px]">
              <button
                type="button"
                aria-pressed={chartMode === "nav"}
                onClick={() => setChartMode("nav")}
                className={`rounded-[5px] px-2 py-0.5 font-medium transition-colors ${
                  chartMode === "nav"
                    ? "bg-[var(--color-surface)] text-[var(--color-ink)] font-semibold shadow-2xs"
                    : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                }`}
              >
                Tài sản (₫)
              </button>
              <button
                type="button"
                aria-pressed={chartMode === "vni"}
                onClick={() => setChartMode("vni")}
                className={`rounded-[5px] px-2 py-0.5 font-medium transition-colors ${
                  chartMode === "vni"
                    ? "bg-[var(--color-surface)] text-[var(--color-ink)] font-semibold shadow-2xs"
                    : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                }`}
              >
                So với VN-Index (%)
              </button>
            </div>

            {/* Window Switcher */}
            <div className="inline-flex items-center gap-0.5 rounded-[6px] bg-[var(--color-paper)] p-0.5 font-mono text-[11px]">
              {([15, 30, 60, "all"] as const).map((w) => (
                <button
                  key={String(w)}
                  type="button"
                  aria-pressed={windowSize === w}
                  onClick={() => {
                    onWindowSizeChange(w)
                    setActiveIdx(null)
                  }}
                  className={`rounded-[5px] px-1.5 py-0.5 transition-colors ${
                    w === "all" ? "font-sans px-2" : ""
                  } ${
                    windowSize === w
                      ? "bg-[var(--color-surface)] text-[var(--color-ink)] font-semibold shadow-2xs"
                      : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                  }`}
                >
                  {w === "all" ? "Tất cả" : `${w}P`}
                </button>
              ))}
            </div>

            {/* Accessible Table Twin Toggle */}
            <button
              type="button"
              aria-pressed={showTable}
              onClick={() => setShowTable((v) => !v)}
              title="Chuyển đổi giữa biểu đồ và bảng số liệu chi tiết"
              className={`h-6.5 rounded-[5px] px-2 text-[11px] font-medium transition-colors ${
                showTable
                  ? "bg-[var(--color-soft)] text-[var(--color-ink)] font-semibold"
                  : "text-[var(--color-muted)] hover:bg-[var(--color-soft)]/70 hover:text-[var(--color-ink)]"
              }`}
            >
              {showTable ? "Biểu đồ" : "Bảng"}
            </button>
          </div>
        )}
      </div>

      {/* Row 2: Fixed-Height Single-Line Live Readout Strip (0.00px Layout Shift on Hover!) */}
      <div
        aria-live="polite"
        className="mt-1.5 mb-1.5 flex h-5 items-center gap-x-2.5 overflow-hidden whitespace-nowrap font-mono text-[11.5px] tabular-nums"
      >
        {focusedPt ? (
          <>
            <span className="text-[var(--color-muted)]">
              Phiên{" "}
              <strong className="font-medium text-[var(--color-ink)]">
                {fmtShortDate(focusedPt.date)}
              </strong>
            </span>
            {chartMode === "nav" ? (
              <>
                <span className="font-semibold text-[var(--color-ink)]">
                  {fmtVnd(focusedPt.nav)}
                </span>
                <span
                  className={`font-medium ${
                    focusedPt.windowPortRetPct >= 0
                      ? "text-[var(--color-gain)]"
                      : "text-[var(--color-loss)]"
                  }`}
                >
                  {signedPctVi(focusedPt.windowPortRetPct)}
                </span>
                <span className="text-[var(--color-line-strong)]">·</span>
                <span className="text-[var(--color-muted)]">
                  VNI{" "}
                  <strong
                    className={`font-medium ${
                      focusedPt.vniRetPct >= 0
                        ? "text-[var(--color-gain)]"
                        : "text-[var(--color-loss)]"
                    }`}
                  >
                    {signedPctVi(focusedPt.vniRetPct)}
                  </strong>
                </span>
                <span className="text-[var(--color-line-strong)]">·</span>
                <span className="text-[var(--color-muted)]">
                  Sụt giảm{" "}
                  <strong className="font-medium text-[var(--color-ink)]">
                    {fmtPctVi(focusedPt.ddPct, 2)}
                  </strong>
                </span>
              </>
            ) : (
              <>
                <span className="inline-flex items-center gap-1.5 text-[var(--color-ink)]">
                  <span className="h-2 w-2 rounded-full bg-[var(--color-gain)]" />
                  Danh mục{" "}
                  <strong
                    className={
                      focusedPt.windowPortRetPct >= 0
                        ? "text-[var(--color-gain)]"
                        : "text-[var(--color-loss)]"
                    }
                  >
                    {signedPctVi(focusedPt.windowPortRetPct)}
                  </strong>
                </span>
                <span className="inline-flex items-center gap-1.5 text-[var(--color-ink-2)]">
                  <span className="h-0.5 w-3 bg-[var(--color-mineral)]" />
                  VN-Index{" "}
                  <strong
                    className={
                      focusedPt.vniRetPct >= 0
                        ? "text-[var(--color-gain)]"
                        : "text-[var(--color-loss)]"
                    }
                  >
                    {signedPctVi(focusedPt.vniRetPct)}
                  </strong>
                </span>
                <span className="text-[var(--color-line-strong)]">·</span>
                <span className="text-[var(--color-muted)]">
                  Chênh lệch{" "}
                  <strong
                    className={
                      focusedPt.alphaSpreadPct >= 0
                        ? "text-[var(--color-gain)]"
                        : "text-[var(--color-loss)]"
                    }
                  >
                    {signedPctVi(focusedPt.alphaSpreadPct)}
                  </strong>
                </span>
              </>
            )}
          </>
        ) : (
          <span className="font-sans text-[12px] text-[var(--color-muted)]">
            Lịch sử tăng trưởng NAV sẽ cập nhật sau mỗi phiên giao dịch.
          </span>
        )}
      </div>

      {/* Main Chart OR Accessible Table Twin */}
      {series.length < 2 ? (
        <div className="flex h-[220px] flex-col items-center justify-center border-y border-[var(--color-line)] bg-[var(--color-paper)]/35 px-6 text-center">
          <p className="text-[13px] font-medium text-[var(--color-ink)]">
            Chưa đủ phiên lịch sử để vẽ đường cong NAV
          </p>
          <p className="mt-1 text-[12px] text-[var(--color-muted)]">
            Tài sản ròng hiện tại: <strong className="font-mono text-[var(--color-ink)]">{fmtVnd(currentNav)}</strong>
          </p>
        </div>
      ) : showTable ? (
        <div className="max-h-[224px] overflow-auto border-y border-[var(--color-line)]">
          <table className="w-full text-left font-mono text-[11.5px] tabular-nums">
            <thead className="sticky top-0 bg-[var(--color-surface)] shadow-[inset_0_-1px_0_var(--color-line)]">
              <tr className="text-[10px] uppercase tracking-[0.06em] text-[var(--color-muted)]">
                <th className="py-1.5 pr-3 font-medium">Ngày</th>
                <th className="px-3 py-1.5 text-right font-medium">NAV (₫)</th>
                <th className="px-3 py-1.5 text-right font-medium">
                  Hiệu suất ({windowSize === "all" ? "Toàn kỳ" : `${windowSize}P`})
                </th>
                <th className="px-3 py-1.5 text-right font-medium">
                  VN-Index ({windowSize === "all" ? "Toàn kỳ" : `${windowSize}P`})
                </th>
                <th className="px-3 py-1.5 text-right font-medium">Chênh lệch</th>
                <th className="py-1.5 pl-3 text-right font-medium">Sụt giảm</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-line)]/55">
              {[...series].reverse().map((pt) => (
                <tr key={pt.date} className="hover:bg-[var(--color-paper)]/60">
                  <td className="py-1.5 pr-3 text-[var(--color-ink-2)]">{fmtShortDate(pt.date)}</td>
                  <td className="px-3 py-1.5 text-right text-[var(--color-ink)]">{fmtVnd(pt.nav)}</td>
                  <td
                    className={`px-3 py-1.5 text-right ${
                      pt.windowPortRetPct >= 0 ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                    }`}
                  >
                    {signedPctVi(pt.windowPortRetPct)}
                  </td>
                  <td
                    className={`px-3 py-1.5 text-right ${
                      pt.vniRetPct >= 0 ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                    }`}
                  >
                    {signedPctVi(pt.vniRetPct)}
                  </td>
                  <td
                    className={`px-3 py-1.5 text-right font-medium ${
                      pt.alphaSpreadPct >= 0 ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                    }`}
                  >
                    {signedPctVi(pt.alphaSpreadPct)}
                  </td>
                  <td className="py-1.5 pl-3 text-right text-[var(--color-muted)]">
                    {fmtPctVi(pt.ddPct, 2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="pt-1">
          <svg
            viewBox={`0 0 ${W} ${H}`}
            tabIndex={0}
            role="img"
            aria-label={`Biểu đồ tuyến tính tài sản ròng cá nhân và mức sụt giảm trong ${windowSize} phiên. Dùng phím mũi tên trái phải để rà từng phiên.`}
            onKeyDown={handleKeyDown}
            onMouseLeave={() => setActiveIdx(null)}
            onBlur={() => setActiveIdx(null)}
            className="h-[214px] w-full select-none overflow-visible rounded-[4px] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)]/35"
          >
            <defs>
              <linearGradient id="portfolioNavWash" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--color-gain)" stopOpacity="0.11" />
                <stop offset="100%" stopColor="var(--color-gain)" stopOpacity="0.0" />
              </linearGradient>
              <linearGradient id="portfolioDdWash" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--color-loss)" stopOpacity="0.03" />
                <stop offset="100%" stopColor="var(--color-loss)" stopOpacity="0.14" />
              </linearGradient>
            </defs>

            {/* Exact Linear Y-Axis Gridlines (1px Solid Hairlines — Never Dashed, Exact Tick Registration) */}
            {(chartMode === "nav" ? navBounds.ticks : pctBounds.ticks).map((tickVal, tIdx) => {
              const y = chartMode === "nav" ? yNav(tickVal) : yPct(tickVal)
              const label =
                chartMode === "nav" ? shortVnd(tickVal) : signedPctVi(tickVal, 1)
              return (
                <g key={`y-tick-${tIdx}`}>
                  <line
                    x1={padL}
                    y1={y}
                    x2={W - padR}
                    y2={y}
                    stroke="var(--color-line)"
                    strokeWidth="0.85"
                  />
                  <text
                    x={padL - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    className="fill-[var(--color-muted)] font-mono text-[10px]"
                  >
                    {label}
                  </text>
                </g>
              )
            })}

            {/* Solid Reference Baseline (Base Capital in NAV mode, 0% in VNI comparison mode) */}
            {showBaseRule && (
              <line
                x1={padL}
                y1={zeroOrBaseY}
                x2={W - padR}
                y2={zeroOrBaseY}
                stroke="var(--color-line-strong)"
                strokeWidth="1"
              />
            )}

            {/* VN-Index Reference Line (Linear, Solid 1.75px in Comparison Mode) */}
            {chartMode === "vni" && vniLine && (
              <path
                d={vniLine}
                fill="none"
                stroke="var(--color-mineral)"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity="0.85"
              />
            )}

            {/* Portfolio NAV Polyline (Linear Point-to-Point, 2px; Soft 10% Wash on Single Series Only) */}
            {chartMode === "nav" && navArea && <path d={navArea} fill="url(#portfolioNavWash)" />}
            {navLine && (
              <path
                d={navLine}
                fill="none"
                stroke="var(--color-gain)"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}

            {/* Selective Peak Annotation (Positioned Cleanly Inside Plot, Text Uses Ink Token) */}
            {chartMode === "nav" && peakPt && peakCoord && peakPt.pnlVnd > 0 && activeIdx === null && (
              <g>
                <circle
                  cx={peakCoord.x}
                  cy={peakCoord.y}
                  r="4"
                  fill="var(--color-gain)"
                  stroke="var(--color-surface)"
                  strokeWidth="2"
                />
                <text
                  x={Math.min(W - padR - 64, Math.max(padL + 64, peakCoord.x))}
                  y={Math.max(padT + 11, peakCoord.y - 8)}
                  textAnchor="middle"
                  className="fill-[var(--color-ink-2)] font-mono text-[9.5px] font-medium"
                >
                  Đỉnh {fmtShortDate(peakPt.date)} · {shortVnd(peakPt.pnlVnd, true)}
                </text>
              </g>
            )}

            {/* Resting Endpoint Marker (8px Dot + 2px Surface Ring, Zero Stuck Crosshair) */}
            {lastCoord && activeIdx === null && (
              <circle
                cx={lastCoord.x}
                cy={lastCoord.y}
                r="4"
                fill="var(--color-gain)"
                stroke="var(--color-surface)"
                strokeWidth="2"
              />
            )}

            {/* Drawdown Sub-Pane (Unclamped Linear Scale with Explicit 0% Top & Min Bottom Labels) */}
            <text
              x={padL}
              y={ddTop - 5}
              className="fill-[var(--color-muted)] font-sans text-[10px]"
            >
              Mức sụt giảm từ đỉnh
            </text>
            <line
              x1={padL}
              y1={ddTop}
              x2={W - padR}
              y2={ddTop}
              stroke="var(--color-line)"
              strokeWidth="0.85"
            />
            <line
              x1={padL}
              y1={ddTop + ddH}
              x2={W - padR}
              y2={ddTop + ddH}
              stroke="var(--color-line)"
              strokeWidth="0.85"
            />
            <text
              x={padL - 8}
              y={ddTop + 4}
              textAnchor="end"
              className="fill-[var(--color-muted)] font-mono text-[9.5px]"
            >
              0%
            </text>
            <text
              x={padL - 8}
              y={ddTop + ddH + 2}
              textAnchor="end"
              className="fill-[var(--color-muted)] font-mono text-[9.5px]"
            >
              {fmtPctVi(minDrawdownPct, 1)}
            </text>

            {ddArea && <path d={ddArea} fill="url(#portfolioDdWash)" />}
            {ddLine && (
              <path
                d={ddLine}
                fill="none"
                stroke="var(--color-loss)"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeOpacity="0.8"
              />
            )}

            {/* Hover / Keyboard-Focus Crosshair + Surface-Ringed Dots */}
            {focusedCoord && activeIdx !== null && (
              <g className="pointer-events-none">
                <line
                  x1={focusedCoord.x}
                  y1={padT}
                  x2={focusedCoord.x}
                  y2={ddTop + ddH}
                  stroke="var(--color-line-strong)"
                  strokeWidth="1"
                />
                {chartMode === "vni" && focusedVniCoord && (
                  <circle
                    cx={focusedVniCoord.x}
                    cy={focusedVniCoord.y}
                    r="4"
                    fill="var(--color-mineral)"
                    stroke="var(--color-surface)"
                    strokeWidth="2"
                  />
                )}
                <circle
                  cx={focusedCoord.x}
                  cy={focusedCoord.y}
                  r="4.5"
                  fill="var(--color-gain)"
                  stroke="var(--color-surface)"
                  strokeWidth="2"
                />
                {ddCoords[activeIdx] && (
                  <circle
                    cx={ddCoords[activeIdx].x}
                    cy={ddCoords[activeIdx].y}
                    r="3.5"
                    fill="var(--color-loss)"
                    stroke="var(--color-surface)"
                    strokeWidth="1.5"
                  />
                )}
              </g>
            )}

            {/* X-Axis Dates */}
            {series.length > 0 && (
              <>
                <text
                  x={padL}
                  y={H - 4}
                  textAnchor="start"
                  className="fill-[var(--color-muted)] font-mono text-[10px]"
                >
                  {fmtShortDate(series[0].date)}
                </text>
                <text
                  x={padL + plotW / 2}
                  y={H - 4}
                  textAnchor="middle"
                  className="fill-[var(--color-muted)] font-mono text-[10px]"
                >
                  {fmtShortDate(series[Math.floor(series.length / 2)].date)}
                </text>
                <text
                  x={W - padR}
                  y={H - 4}
                  textAnchor="end"
                  className="fill-[var(--color-ink-2)] font-mono text-[10px] font-medium"
                >
                  {fmtShortDate(series[series.length - 1].date)}
                </text>
              </>
            )}

            {/* Full-Height Interactive Scrub Columns */}
            {navCoords.map((pt, idx) => {
              const colW = Math.max(8, plotW / Math.max(navCoords.length, 1))
              return (
                <rect
                  key={series[idx].date}
                  x={Math.max(padL, pt.x - colW / 2)}
                  y={padT}
                  width={colW}
                  height={ddTop + ddH - padT}
                  fill="transparent"
                  className="cursor-crosshair"
                  onMouseEnter={() => setActiveIdx(idx)}
                />
              )
            })}
          </svg>
        </div>
      )}
    </div>
  )
}
