"use client"

import { useMemo, useState } from "react"
import { fmt } from "@/components/ui"
import type { ReplayCandle, ReplayExecutedTrade } from "@/lib/api/replay"

interface ReplayCandlestickChartProps {
  candles: ReplayCandle[]
  currentIndex: number
  trades: ReplayExecutedTrade[]
  avgCost: number | null
  showMa20: boolean
  showMa50: boolean
}

function computeSma(candles: ReplayCandle[], period: number): Array<number | null> {
  const out: Array<number | null> = []
  let sum = 0
  for (let i = 0; i < candles.length; i++) {
    sum += candles[i].close
    if (i >= period) sum -= candles[i - period].close
    out.push(i >= period - 1 ? sum / period : null)
  }
  return out
}

export function ReplayCandlestickChart({
  candles,
  currentIndex,
  trades,
  avgCost,
  showMa20,
  showMa50,
}: ReplayCandlestickChartProps) {
  const [hoverRelIdx, setHoverRelIdx] = useState<number | null>(null)

  // Keep a crisp sliding window of up to 75 visible bars ending at currentIndex
  const WINDOW_BARS = 75
  const visibleEnd = Math.min(candles.length - 1, Math.max(0, currentIndex))
  const visibleStart = Math.max(0, visibleEnd - WINDOW_BARS + 1)

  const ma20Full = useMemo(() => computeSma(candles, 20), [candles])
  const ma50Full = useMemo(() => computeSma(candles, 50), [candles])

  const visibleCandles = useMemo(
    () => candles.slice(visibleStart, visibleEnd + 1),
    [candles, visibleStart, visibleEnd],
  )

  const tradeMap = useMemo(() => {
    const map = new Map<number, ReplayExecutedTrade[]>()
    for (const t of trades) {
      if (t.barIndex < visibleStart || t.barIndex > visibleEnd) continue
      const arr = map.get(t.barIndex) ?? []
      arr.push(t)
      map.set(t.barIndex, arr)
    }
    return map
  }, [trades, visibleStart, visibleEnd])

  const layout = useMemo(() => {
    const W = 920
    const H = 430
    const padL = 16
    const padR = 68
    const padT = 18
    const volH = 68
    const gap = 14
    const padB = 26
    const priceH = H - padT - volH - gap - padB
    const plotW = W - padL - padR

    if (visibleCandles.length === 0) {
      return {
        W,
        H,
        padL,
        padR,
        padT,
        priceH,
        volTop: padT + priceH + gap,
        volH,
        plotW,
        minP: 0,
        maxP: 100,
        maxVol: 1,
        stepX: 10,
      }
    }

    let minP = Infinity
    let maxP = -Infinity
    let maxVol = 1

    for (let i = 0; i < visibleCandles.length; i++) {
      const c = visibleCandles[i]
      if (c.low < minP) minP = c.low
      if (c.high > maxP) maxP = c.high
      if (c.volume > maxVol) maxVol = c.volume
      const absIdx = visibleStart + i
      if (showMa20 && ma20Full[absIdx] != null) {
        minP = Math.min(minP, ma20Full[absIdx]!)
        maxP = Math.max(maxP, ma20Full[absIdx]!)
      }
      if (showMa50 && ma50Full[absIdx] != null) {
        minP = Math.min(minP, ma50Full[absIdx]!)
        maxP = Math.max(maxP, ma50Full[absIdx]!)
      }
    }
    if (avgCost && avgCost > 0) {
      minP = Math.min(minP, avgCost)
      maxP = Math.max(maxP, avgCost)
    }

    const span = Math.max(100, maxP - minP)
    minP = Math.max(0, minP - span * 0.08)
    maxP = maxP + span * 0.08

    const slots = Math.max(visibleCandles.length, 32)
    const stepX = plotW / slots

    return {
      W,
      H,
      padL,
      padR,
      padT,
      priceH,
      volTop: padT + priceH + gap,
      volH,
      plotW,
      minP,
      maxP,
      maxVol,
      stepX,
    }
  }, [visibleCandles, visibleStart, showMa20, showMa50, ma20Full, ma50Full, avgCost])

  const yOfPrice = (p: number) =>
    layout.padT + ((layout.maxP - p) / Math.max(1, layout.maxP - layout.minP)) * layout.priceH
  const xOfRel = (relIdx: number) => layout.padL + (relIdx + 0.5) * layout.stepX

  const buildMaPath = (series: Array<number | null>) => {
    let d = ""
    let started = false
    for (let i = 0; i < visibleCandles.length; i++) {
      const val = series[visibleStart + i]
      if (val == null) {
        started = false
        continue
      }
      const x = xOfRel(i)
      const y = yOfPrice(val)
      d += `${started ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`
      started = true
    }
    return d
  }

  const ma20Path = showMa20 ? buildMaPath(ma20Full) : ""
  const ma50Path = showMa50 ? buildMaPath(ma50Full) : ""

  const activeRel =
    hoverRelIdx != null && visibleCandles[hoverRelIdx]
      ? hoverRelIdx
      : Math.max(0, visibleCandles.length - 1)
  const activeBar = visibleCandles[activeRel]
  const prevAbsBar =
    activeBar && visibleStart + activeRel > 0 ? candles[visibleStart + activeRel - 1] : null
  const activeDeltaPct =
    activeBar && prevAbsBar && prevAbsBar.close > 0
      ? ((activeBar.close - prevAbsBar.close) / prevAbsBar.close) * 100
      : 0

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map(
    (r) => layout.maxP - r * (layout.maxP - layout.minP),
  )

  const bodyW = Math.max(3, Math.min(11, layout.stepX * 0.64))
  const lastCandle = visibleCandles[visibleCandles.length - 1]

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-surface select-none">
      {/* Compact OHLCV & MA Readout Strip */}
      {activeBar && (
        <div className="px-4 py-1.5 border-b border-line bg-paper/45 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11.5px] tnum">
          <span className="font-semibold text-ink">{activeBar.label}</span>
          <span>
            <span className="text-muted">M </span>
            <span className="text-ink-2">{fmt(activeBar.open)}</span>
          </span>
          <span>
            <span className="text-muted">C </span>
            <span className="text-gain">{fmt(activeBar.high)}</span>
          </span>
          <span>
            <span className="text-muted">T </span>
            <span className="text-loss">{fmt(activeBar.low)}</span>
          </span>
          <span>
            <span className="text-muted">Đ </span>
            <strong className={activeDeltaPct >= 0 ? "text-gain" : "text-loss"}>
              {fmt(activeBar.close)} ({activeDeltaPct >= 0 ? "+" : ""}
              {activeDeltaPct.toFixed(2).replace(".", ",")}%)
            </strong>
          </span>
          <span>
            <span className="text-muted">KL </span>
            <span className="text-secondary">{fmt(Math.round(activeBar.volume))}</span>
          </span>
          {showMa20 && ma20Full[visibleStart + activeRel] != null && (
            <span className="text-mineral">
              MA20 {fmt(Math.round(ma20Full[visibleStart + activeRel]!))}
            </span>
          )}
          {showMa50 && ma50Full[visibleStart + activeRel] != null && (
            <span className="text-gold">
              MA50 {fmt(Math.round(ma50Full[visibleStart + activeRel]!))}
            </span>
          )}
        </div>
      )}

      {/* Full-Height Candlestick + Volume SVG Canvas */}
      <div className="flex-1 min-h-[340px] w-full p-2">
        <svg
          viewBox={`0 0 ${layout.W} ${layout.H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label="Biểu đồ nến phòng tập tua nhanh lịch sử HOSE"
          className="w-full h-full"
          onMouseLeave={() => setHoverRelIdx(null)}
        >
          {/* Horizontal grid hairlines + right price scale */}
          {yTicks.map((priceVal, i) => {
            const y = yOfPrice(priceVal)
            return (
              <g key={i}>
                <line
                  x1={layout.padL}
                  x2={layout.W - layout.padR}
                  y1={y}
                  y2={y}
                  stroke="var(--color-line)"
                  strokeWidth={1}
                  strokeDasharray="2 3"
                  opacity={0.75}
                />
                <text
                  x={layout.W - layout.padR + 7}
                  y={y + 3.5}
                  className="fill-muted font-mono text-[10px]"
                >
                  {fmt(Math.round(priceVal))}
                </text>
              </g>
            )
          })}

          {/* Separator between Price and Volume pane */}
          <line
            x1={layout.padL}
            x2={layout.W - layout.padR}
            y1={layout.volTop - 6}
            y2={layout.volTop - 6}
            stroke="var(--color-line)"
            strokeWidth={1}
          />

          {/* Average Cost Dashed Line */}
          {avgCost && avgCost > 0 && (
            <g>
              <line
                x1={layout.padL}
                x2={layout.W - layout.padR}
                y1={yOfPrice(avgCost)}
                y2={yOfPrice(avgCost)}
                stroke="var(--color-mineral)"
                strokeWidth={1.25}
                strokeDasharray="5 3"
              />
              <rect
                x={layout.W - layout.padR + 2}
                y={yOfPrice(avgCost) - 9}
                width={64}
                height={18}
                rx={4}
                fill="var(--color-mineral)"
              />
              <text
                x={layout.W - layout.padR + 34}
                y={yOfPrice(avgCost) + 3.5}
                textAnchor="middle"
                className="fill-white font-mono text-[9.5px] font-semibold"
              >
                {fmt(Math.round(avgCost))}
              </text>
            </g>
          )}

          {/* Last Close Highlight Pill on Right Price Axis */}
          {lastCandle && (
            <g>
              <line
                x1={layout.padL}
                x2={layout.W - layout.padR}
                y1={yOfPrice(lastCandle.close)}
                y2={yOfPrice(lastCandle.close)}
                stroke={lastCandle.close >= lastCandle.open ? "var(--color-gain)" : "var(--color-loss)"}
                strokeWidth={1}
                strokeDasharray="2 2"
                opacity={0.6}
              />
              <rect
                x={layout.W - layout.padR + 2}
                y={yOfPrice(lastCandle.close) - 9}
                width={64}
                height={18}
                rx={4}
                fill={lastCandle.close >= lastCandle.open ? "var(--color-gain)" : "var(--color-loss)"}
              />
              <text
                x={layout.W - layout.padR + 34}
                y={yOfPrice(lastCandle.close) + 3.5}
                textAnchor="middle"
                className="fill-white font-mono text-[9.5px] font-bold"
              >
                {fmt(Math.round(lastCandle.close))}
              </text>
            </g>
          )}

          {/* Candlesticks & Volume Bars */}
          {visibleCandles.map((c, relIdx) => {
            const x = xOfRel(relIdx)
            const isUp = c.close >= c.open
            const color = isUp ? "var(--color-gain)" : "var(--color-loss)"
            const yHigh = yOfPrice(c.high)
            const yLow = yOfPrice(c.low)
            const yOpen = yOfPrice(c.open)
            const yClose = yOfPrice(c.close)
            const rectY = Math.min(yOpen, yClose)
            const rectH = Math.max(1.5, Math.abs(yClose - yOpen))

            const vHeight = Math.max(1, (c.volume / layout.maxVol) * layout.volH)
            const vY = layout.volTop + (layout.volH - vHeight)

            const barTrades = tradeMap.get(c.barIndex) ?? []

            return (
              <g key={c.barIndex}>
                {/* Volume Bar */}
                <rect
                  x={x - bodyW / 2}
                  y={vY}
                  width={bodyW}
                  height={vHeight}
                  fill={color}
                  opacity={hoverRelIdx === relIdx ? 0.72 : 0.32}
                  rx={1}
                />

                {/* Wick */}
                <line x1={x} x2={x} y1={yHigh} y2={yLow} stroke={color} strokeWidth={1.3} />

                {/* Candle Body */}
                <rect
                  x={x - bodyW / 2}
                  y={rectY}
                  width={bodyW}
                  height={rectH}
                  fill={color}
                  rx={1}
                />

                {/* Trade Execution Markers */}
                {barTrades.map((tr, tIdx) => {
                  const isBuy = tr.side === "BUY"
                  const markerY = isBuy
                    ? Math.min(layout.padT + layout.priceH - 4, yLow + 12 + tIdx * 10)
                    : Math.max(layout.padT + 10, yHigh - 12 - tIdx * 10)
                  return (
                    <g key={tIdx}>
                      <circle
                        cx={x}
                        cy={markerY}
                        r={6}
                        fill={isBuy ? "var(--color-gain)" : "var(--color-loss)"}
                        stroke="var(--color-surface)"
                        strokeWidth={1.5}
                      />
                      <text
                        x={x}
                        y={markerY + 3}
                        textAnchor="middle"
                        className="fill-white font-mono text-[8px] font-bold"
                      >
                        {isBuy ? "M" : "B"}
                      </text>
                    </g>
                  )
                })}
              </g>
            )
          })}

          {/* MA20 & MA50 overlays */}
          {ma20Path && (
            <path
              d={ma20Path}
              fill="none"
              stroke="var(--color-mineral)"
              strokeWidth={1.5}
              strokeLinejoin="round"
            />
          )}
          {ma50Path && (
            <path
              d={ma50Path}
              fill="none"
              stroke="var(--color-gold)"
              strokeWidth={1.5}
              strokeLinejoin="round"
            />
          )}

          {/* Hover Crosshair */}
          {hoverRelIdx != null && visibleCandles[hoverRelIdx] && (
            <line
              x1={xOfRel(hoverRelIdx)}
              x2={xOfRel(hoverRelIdx)}
              y1={layout.padT}
              y2={layout.volTop + layout.volH}
              stroke="var(--color-line-strong)"
              strokeWidth={1}
              strokeDasharray="3 3"
            />
          )}

          {/* X-Axis Labels */}
          {[0, Math.floor(visibleCandles.length / 2), visibleCandles.length - 1]
            .filter((idx, i, arr) => idx >= 0 && idx < visibleCandles.length && arr.indexOf(idx) === i)
            .map((relIdx) => (
              <text
                key={relIdx}
                x={xOfRel(relIdx)}
                y={layout.H - 6}
                textAnchor={relIdx === 0 ? "start" : relIdx === visibleCandles.length - 1 ? "end" : "middle"}
                className="fill-muted font-mono text-[10px]"
              >
                {visibleCandles[relIdx].label}
              </text>
            ))}

          {/* Invisible hover columns */}
          {visibleCandles.map((c, relIdx) => (
            <rect
              key={`hit-${c.barIndex}`}
              x={xOfRel(relIdx) - layout.stepX / 2}
              y={layout.padT}
              width={layout.stepX}
              height={layout.volTop + layout.volH - layout.padT}
              fill="transparent"
              onMouseEnter={() => setHoverRelIdx(relIdx)}
            />
          ))}
        </svg>
      </div>
    </div>
  )
}
