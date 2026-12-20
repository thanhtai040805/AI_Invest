"use client"

import { useMemo, useState } from "react"
import { fmtShortDate, signedPctVi } from "@/lib/portfolio-analytics"

interface SeriesPoint {
  date: string
  userPct: number
  aiPct: number
  vniPct: number | null
}

export function ArenaHeadToHeadChart({
  series,
  opponentLabel = "Quỹ 12 AI Agents",
}: {
  series: SeriesPoint[]
  opponentLabel?: string
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)

  const layout = useMemo(() => {
    const W = 760
    const H = 228
    const padL = 44
    const padR = 16
    const padT = 16
    const padB = 28
    const plotW = W - padL - padR
    const plotH = H - padT - padB

    if (series.length === 0) {
      return { W, H, padL, padR, padT, padB, plotW, plotH, minY: -5, maxY: 5, points: [] as Array<{ x: number; yUser: number; yAi: number; yVni: number | null; raw: SeriesPoint }> }
    }

    const vals: number[] = [0]
    for (const pt of series) {
      vals.push(pt.userPct, pt.aiPct)
      if (pt.vniPct != null) vals.push(pt.vniPct)
    }
    const rawMin = Math.min(...vals)
    const rawMax = Math.max(...vals)
    const span = Math.max(2, rawMax - rawMin)
    const minY = rawMin - span * 0.14
    const maxY = rawMax + span * 0.14

    const xOf = (idx: number) =>
      series.length === 1 ? padL + plotW / 2 : padL + (idx / (series.length - 1)) * plotW
    const yOf = (v: number) => padT + ((maxY - v) / (maxY - minY)) * plotH

    const points = series.map((raw, idx) => ({
      x: xOf(idx),
      yUser: yOf(raw.userPct),
      yAi: yOf(raw.aiPct),
      yVni: raw.vniPct != null ? yOf(raw.vniPct) : null,
      raw,
    }))

    return { W, H, padL, padR, padT, padB, plotW, plotH, minY, maxY, points, yZero: yOf(0) }
  }, [series])

  if (series.length === 0) {
    return (
      <div className="h-[228px] flex items-center justify-center text-[12.5px] text-muted">
        Chưa có đủ dữ liệu phiên để vẽ biểu đồ so kè.
      </div>
    )
  }

  const userPath = layout.points
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.yUser.toFixed(1)}`)
    .join(" ")
  const aiPath = layout.points
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.yAi.toFixed(1)}`)
    .join(" ")
  const vniPath = layout.points
    .filter((p) => p.yVni != null)
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.yVni!.toFixed(1)}`)
    .join(" ")

  const yTicks = [layout.maxY, (layout.maxY + layout.minY) / 2, layout.minY]
  const activePoint =
    hoverIdx != null && layout.points[hoverIdx]
      ? layout.points[hoverIdx]
      : layout.points[layout.points.length - 1]

  const xLabelIndices =
    layout.points.length <= 2
      ? layout.points.map((_, i) => i)
      : [0, Math.floor(layout.points.length / 2), layout.points.length - 1]

  return (
    <div className="space-y-2">
      {/* Legend + active readout */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5 font-medium text-ink">
            <span className="h-2 w-2 rounded-full bg-gain" aria-hidden="true" />
            <span>Bạn</span>
            <strong className={`font-mono tnum ${activePoint.raw.userPct >= 0 ? "text-gain" : "text-loss"}`}>
              {signedPctVi(activePoint.raw.userPct, 2)}
            </strong>
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-ink">
            <span className="h-2 w-2 rounded-full bg-mineral" aria-hidden="true" />
            <span>{opponentLabel}</span>
            <strong className={`font-mono tnum ${activePoint.raw.aiPct >= 0 ? "text-mineral" : "text-loss"}`}>
              {signedPctVi(activePoint.raw.aiPct, 2)}
            </strong>
          </span>
          {activePoint.raw.vniPct != null && (
            <span className="inline-flex items-center gap-1.5 text-secondary">
              <span className="h-0.5 w-3 bg-muted inline-block" aria-hidden="true" />
              <span>VN-Index</span>
              <span className="font-mono tnum">{signedPctVi(activePoint.raw.vniPct, 2)}</span>
            </span>
          )}
        </div>
        <span className="font-mono text-[11px] text-muted tnum">
          {fmtShortDate(activePoint.raw.date)}
        </span>
      </div>

      {/* Interactive SVG */}
      <div className="relative w-full">
        <svg
          viewBox={`0 0 ${layout.W} ${layout.H}`}
          role="img"
          aria-label={`Biểu đồ so kè hiệu suất giữa tài khoản của bạn, ${opponentLabel} và VN-Index`}
          className="w-full h-[220px] select-none overflow-visible"
          onMouseLeave={() => setHoverIdx(null)}
        >
          {/* Horizontal reference hairlines */}
          {yTicks.map((val, i) => {
            const y =
              layout.padT + ((layout.maxY - val) / (layout.maxY - layout.minY)) * layout.plotH
            return (
              <g key={i}>
                <line
                  x1={layout.padL}
                  x2={layout.W - layout.padR}
                  y1={y}
                  y2={y}
                  stroke="var(--color-line)"
                  strokeWidth={1}
                  strokeDasharray={i === 1 ? "2 3" : undefined}
                />
                <text
                  x={layout.padL - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  className="fill-muted font-mono text-[10px]"
                >
                  {val >= 0 ? `+${val.toFixed(1)}%` : `${val.toFixed(1)}%`}
                </text>
              </g>
            )
          })}

          {/* 0% baseline */}
          {layout.yZero != null && layout.yZero >= layout.padT && layout.yZero <= layout.H - layout.padB && (
            <line
              x1={layout.padL}
              x2={layout.W - layout.padR}
              y1={layout.yZero}
              y2={layout.yZero}
              stroke="var(--color-line-strong)"
              strokeWidth={1}
            />
          )}

          {/* VN-Index dashed line */}
          {vniPath && (
            <path
              d={vniPath}
              fill="none"
              stroke="var(--color-muted)"
              strokeWidth={1.35}
              strokeDasharray="4 3"
              opacity={0.7}
            />
          )}

          {/* AI 12 Agents curve */}
          <path
            d={aiPath}
            fill="none"
            stroke="var(--color-mineral)"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {/* User curve */}
          <path
            d={userPath}
            fill="none"
            stroke="var(--color-gain)"
            strokeWidth={2.25}
            strokeLinejoin="round"
            strokeLinecap="round"
          />

          {/* Hover vertical cursor & dots */}
          {hoverIdx != null && layout.points[hoverIdx] && (
            <g>
              <line
                x1={layout.points[hoverIdx].x}
                x2={layout.points[hoverIdx].x}
                y1={layout.padT}
                y2={layout.H - layout.padB}
                stroke="var(--color-line-strong)"
                strokeWidth={1}
                strokeDasharray="2 2"
              />
              <circle
                cx={layout.points[hoverIdx].x}
                cy={layout.points[hoverIdx].yAi}
                r={3.5}
                fill="var(--color-mineral)"
                stroke="var(--color-surface)"
                strokeWidth={1.5}
              />
              <circle
                cx={layout.points[hoverIdx].x}
                cy={layout.points[hoverIdx].yUser}
                r={4}
                fill="var(--color-gain)"
                stroke="var(--color-surface)"
                strokeWidth={1.5}
              />
            </g>
          )}

          {/* X-axis dates */}
          {xLabelIndices.map((idx) => {
            const pt = layout.points[idx]
            if (!pt) return null
            return (
              <text
                key={idx}
                x={pt.x}
                y={layout.H - 6}
                textAnchor={idx === 0 ? "start" : idx === layout.points.length - 1 ? "end" : "middle"}
                className="fill-muted font-mono text-[10px]"
              >
                {fmtShortDate(pt.raw.date)}
              </text>
            )
          })}

          {/* Invisible hover columns */}
          {layout.points.map((pt, idx) => {
            const colW = layout.plotW / Math.max(1, layout.points.length)
            return (
              <rect
                key={pt.raw.date}
                x={Math.max(layout.padL, pt.x - colW / 2)}
                y={layout.padT}
                width={colW}
                height={layout.plotH}
                fill="transparent"
                onMouseEnter={() => setHoverIdx(idx)}
              />
            )
          })}
        </svg>
      </div>
    </div>
  )
}
