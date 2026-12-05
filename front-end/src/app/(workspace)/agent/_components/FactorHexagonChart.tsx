"use client"

import React, { useState } from "react"
import { fmtNumberVi } from "@/lib/portfolio-analytics"

export interface FactorScoreItem {
  key: string
  label: string
  score: number | null
}

export interface FactorHexagonChartProps {
  ticker: string
  css: number
  factors: FactorScoreItem[]
}

const SHORT_VERTEX_LABELS: Record<string, string> = {
  f1_value: "Định giá",
  f2_quality: "Tài chính",
  f3_momentum: "Đà tăng",
  f4_earnings: "Lợi nhuận",
  f5_flow: "Dòng tiền",
  f6_technical: "Kỹ thuật",
}

function vertexCoord(cx: number, cy: number, radius: number, index: number): { x: number; y: number } {
  // Start at 12 o'clock (-90 deg) and step clockwise by 60 deg
  const angleRad = ((-90 + index * 60) * Math.PI) / 180
  return {
    x: cx + radius * Math.cos(angleRad),
    y: cy + radius * Math.sin(angleRad),
  }
}

function polygonPoints(coords: { x: number; y: number }[]): string {
  return coords.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")
}

export function FactorHexagonChart({ ticker, css, factors }: FactorHexagonChartProps) {
  const allSixPresent = factors.length === 6 && factors.every((f) => f.score !== null)
  const [viewMode, setViewMode] = useState<"radar" | "bars">("radar")
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)

  const effectiveMode: "radar" | "bars" = allSixPresent ? viewMode : "bars"

  const W = 380
  const H = 220
  const cx = 190
  const cy = 110
  const maxR = 68

  const ring50 = Array.from({ length: 6 }, (_, i) => vertexCoord(cx, cy, maxR * 0.5, i))
  const ring100 = Array.from({ length: 6 }, (_, i) => vertexCoord(cx, cy, maxR, i))

  const dataCoords = factors.map((f, i) => {
    const clamped = Math.min(100, Math.max(0, f.score ?? 0))
    return vertexCoord(cx, cy, (clamped / 100) * maxR, i)
  })

  const activeFactor = hoveredIdx !== null ? factors[hoveredIdx] ?? null : null

  const handleKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (!allSixPresent) return
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault()
      setHoveredIdx((cur) => (cur === null ? 0 : (cur + 1) % 6))
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault()
      setHoveredIdx((cur) => (cur === null ? 5 : (cur + 5) % 6))
    } else if (e.key === "Escape") {
      setHoveredIdx(null)
    }
  }

  return (
    <div>
      {/* Headline Score + Compact Mode Switcher (Lục giác | Thanh ngang) */}
      <div className="mt-2.5 flex items-center justify-between gap-3 border-b border-[var(--color-line)]/70 pb-3">
        <div className="flex items-baseline gap-2 min-w-0">
          <span className="text-[26px] font-semibold leading-none tracking-[-0.02em] text-[var(--color-ink)]">
            {fmtNumberVi(css, 1)}
          </span>
          <span className="text-[12px] text-[var(--color-muted)] whitespace-nowrap">
            / 100 điểm tổng hợp
          </span>
        </div>

        {allSixPresent && (
          <div
            role="group"
            aria-label="Kiểu hiển thị 6 tiêu chí"
            className="inline-flex shrink-0 items-center gap-0.5 rounded-[6px] bg-[var(--color-paper)] p-0.5 text-[11px]"
          >
            <button
              type="button"
              aria-pressed={effectiveMode === "radar"}
              onClick={() => setViewMode("radar")}
              className={`rounded-[5px] px-2 py-0.5 font-medium transition-colors whitespace-nowrap ${
                effectiveMode === "radar"
                  ? "bg-[var(--color-surface)] text-[var(--color-ink)] font-semibold shadow-2xs"
                  : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
              }`}
            >
              Lục giác
            </button>
            <button
              type="button"
              aria-pressed={effectiveMode === "bars"}
              onClick={() => setViewMode("bars")}
              className={`rounded-[5px] px-2 py-0.5 font-medium transition-colors whitespace-nowrap ${
                effectiveMode === "bars"
                  ? "bg-[var(--color-surface)] text-[var(--color-ink)] font-semibold shadow-2xs"
                  : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
              }`}
            >
              Thanh ngang
            </button>
          </div>
        )}
      </div>

      {/* Fixed-Height Chart Container (220px — EXACT 0.00px Shift Between Lục giác & Thanh ngang!) */}
      <div className="mt-2.5 h-[220px] flex flex-col justify-center">
        {effectiveMode === "radar" ? (
          <div className="relative flex flex-col items-center justify-center h-full">
            <svg
              viewBox={`0 0 ${W} ${H}`}
              role="img"
              tabIndex={0}
              aria-label={`Biểu đồ lục giác 6 tiêu chí chất lượng cổ phiếu ${ticker}: ${factors
                .map((f) => `${f.label} ${fmtNumberVi(f.score, 1)}`)
                .join(", ")}`}
              onKeyDown={handleKeyDown}
              onMouseLeave={() => setHoveredIdx(null)}
              className="h-[220px] w-full max-w-[400px] select-none overflow-visible focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--color-ink)]/35 rounded"
            >
              {/* Concentric Hexagon Grid (50 & 100 — clean Swiss restraint) */}
              <polygon
                points={polygonPoints(ring100)}
                fill="var(--color-paper)"
                fillOpacity="0.45"
                stroke="var(--color-line-strong)"
                strokeWidth="0.9"
              />
              <polygon
                points={polygonPoints(ring50)}
                fill="none"
                stroke="var(--color-line)"
                strokeWidth="0.85"
                strokeDasharray="2.5 2.5"
              />

              {/* 6 Radial Axis Spokes */}
              {ring100.map((pt, i) => {
                const isActive = hoveredIdx === i
                return (
                  <line
                    key={`spoke-${factors[i].key}`}
                    x1={cx}
                    y1={cy}
                    x2={pt.x}
                    y2={pt.y}
                    stroke={isActive ? "var(--color-mineral)" : "var(--color-line)"}
                    strokeWidth={isActive ? "1.35" : "0.8"}
                  />
                )
              })}

              {/* Subtle 50 Reference Tick */}
              <text
                x={cx + 3}
                y={cy - maxR * 0.5 + 3}
                className="fill-[var(--color-muted)] font-mono text-[8.5px]"
              >
                50
              </text>

              {/* Honest 6-Axis Data Polygon (Zero Fabricated Values) */}
              <polygon
                points={polygonPoints(dataCoords)}
                fill="var(--color-mineral)"
                fillOpacity="0.16"
                stroke="var(--color-mineral)"
                strokeWidth="2"
                strokeLinejoin="round"
              />

              {/* Vertex Dots & Direct Labels + Mono Scores */}
              {factors.map((f, i) => {
                const pt = dataCoords[i]
                const outer = ring100[i]
                const isActive = hoveredIdx === i
                const shortLabel = SHORT_VERTEX_LABELS[f.key] || f.label

                // Position labels cleanly around the hexagon with ample side & vertical clearance
                let labelX = outer.x
                let labelY = outer.y
                let scoreY = outer.y
                let anchor: "start" | "middle" | "end" = "middle"

                if (i === 0) {
                  // Top
                  labelX = cx
                  labelY = 14
                  scoreY = 28
                  anchor = "middle"
                } else if (i === 3) {
                  // Bottom
                  labelX = cx
                  labelY = 196
                  scoreY = 210
                  anchor = "middle"
                } else if (i === 1 || i === 2) {
                  // Right side
                  labelX = outer.x + 13
                  labelY = outer.y - 3
                  scoreY = outer.y + 11
                  anchor = "start"
                } else {
                  // Left side (i === 4 || i === 5)
                  labelX = outer.x - 13
                  labelY = outer.y - 3
                  scoreY = outer.y + 11
                  anchor = "end"
                }

                return (
                  <g
                    key={f.key}
                    className="cursor-pointer"
                    onMouseEnter={() => setHoveredIdx(i)}
                  >
                    {/* Generous Invisible Hit Target Around Vertex & Label */}
                    <circle cx={pt.x} cy={pt.y} r="14" fill="transparent" />
                    <circle cx={outer.x} cy={outer.y} r="16" fill="transparent" />

                    {/* Vertex Dot */}
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={isActive ? "4.75" : "3.25"}
                      fill={isActive ? "var(--color-ink)" : "var(--color-mineral)"}
                      stroke="var(--color-surface)"
                      strokeWidth="1.75"
                    />

                    {/* Axis Title + Exact Numeric Score */}
                    <text
                      x={labelX}
                      y={labelY}
                      textAnchor={anchor}
                      className={`font-sans text-[11px] transition-colors ${
                        isActive
                          ? "fill-[var(--color-ink)] font-semibold"
                          : "fill-[var(--color-ink-2)] font-medium"
                      }`}
                    >
                      {shortLabel}
                    </text>
                    <text
                      x={labelX}
                      y={scoreY}
                      textAnchor={anchor}
                      className={`font-mono text-[11.5px] font-semibold tabular-nums transition-colors ${
                        isActive ? "fill-[var(--color-mineral)]" : "fill-[var(--color-ink)]"
                      }`}
                    >
                      {fmtNumberVi(f.score, 1)}
                    </text>
                  </g>
                )
              })}
            </svg>

            {/* Screen-reader live detail for keyboard/hover focus without shifting layout */}
            <span className="sr-only" aria-live="polite">
              {activeFactor
                ? `${activeFactor.label}: ${fmtNumberVi(activeFactor.score, 1)} trên 100 điểm`
                : ""}
            </span>
          </div>
        ) : (
          /* Honest 6-Factor Horizontal Meter List (Null = Empty Bar & "—", NEVER Fabricated 50!) */
          <div className="space-y-2.5">
            {factors.map((f) => {
              const score = f.score !== null ? Math.min(100, Math.max(0, f.score)) : null
              return (
                <div
                  key={f.key}
                  className="grid grid-cols-[144px_minmax(0,1fr)_40px] items-center gap-3"
                >
                  <span className="text-[12px] text-[var(--color-ink-2)] truncate">{f.label}</span>
                  <div className="h-2 bg-[var(--color-paper)] rounded-[3px] overflow-hidden">
                    {score !== null && (
                      <div
                        className="h-full rounded-r-[4px] bg-[var(--color-mineral)]"
                        style={{ width: `${score}%` }}
                      />
                    )}
                  </div>
                  <span className="text-right font-mono text-[11.5px] font-medium text-[var(--color-ink)] tabular-nums">
                    {score !== null ? fmtNumberVi(score, 1) : "—"}
                  </span>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
