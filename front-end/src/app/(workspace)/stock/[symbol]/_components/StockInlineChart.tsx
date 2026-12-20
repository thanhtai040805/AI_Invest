"use client"

import { useMemo, useState } from "react"
import { BarChart3 } from "lucide-react"
import { stockApi } from "@/lib/api"
import { useResource } from "@/lib/api/use-resource"
import { openStockModal } from "@/lib/router"
import { normalizeOhlcvPriceVnd } from "@/lib/tools/valuation-engine"
import { fmtSignedPct, fmtVndPrice, formatDateVi } from "@/lib/seo/stock-seo-pure"

const WINDOWS = [
  { id: "1M", label: "1T", sessions: 22 },
  { id: "3M", label: "3T", sessions: 65 },
  { id: "6M", label: "6T", sessions: 130 },
  { id: "1Y", label: "1N", sessions: 252 },
] as const

type WindowId = (typeof WINDOWS)[number]["id"]

interface RawCandle {
  date: string
  close: number
  volume: number | null
}

function parseCandles(raw: unknown): RawCandle[] {
  const arr = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as { data?: unknown[] } | null)?.data)
      ? (raw as { data: unknown[] }).data
      : Array.isArray((raw as { candles?: unknown[] } | null)?.candles)
        ? (raw as { candles: unknown[] }).candles
        : []

  const out: RawCandle[] = []
  for (const row of arr as Array<Record<string, unknown>>) {
    const close = Number(row.close ?? row.c)
    const rawDate = row.date ?? row.timestamp ?? row.time
    let date = ""
    if (typeof rawDate === "string") {
      date = rawDate.slice(0, 10)
    } else if (typeof rawDate === "number" && Number.isFinite(rawDate)) {
      date = new Date(rawDate > 1e12 ? rawDate : rawDate * 1000).toISOString().slice(0, 10)
    }
    const vol = Number(row.volume ?? row.v)
    if (date && Number.isFinite(close) && close > 0) {
      out.push({ date, close, volume: Number.isFinite(vol) ? vol : null })
    }
  }
  out.sort((a, b) => a.date.localeCompare(b.date))
  return out
}

export function StockInlineChart({
  symbol,
  initialCandles = [],
}: {
  symbol: string
  initialCandles?: Array<{ date: string; close: number; volume?: number }>
}) {
  const [windowId, setWindowId] = useState<WindowId>("6M")
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)

  const res = useResource(
    () =>
      initialCandles.length >= 2
        ? Promise.resolve(null)
        : stockApi.ohlcv(symbol, { interval: "1D", limit: 280 }),
    [symbol, initialCandles.length],
  )

  const allCandles = useMemo(() => {
    const fetched = parseCandles(res.data)
    if (fetched.length >= 2) return fetched
    return parseCandles(initialCandles)
  }, [res.data, initialCandles])
  const activeWin = WINDOWS.find((w) => w.id === windowId) ?? WINDOWS[2]

  const series = useMemo(() => {
    const slice = allCandles.slice(-activeWin.sessions)
    if (slice.length < 2) return []
    const maxRaw = Math.max(...slice.map((c) => c.close))
    return slice.map((c) => ({
      ...c,
      price: normalizeOhlcvPriceVnd(c.close, maxRaw),
    }))
  }, [allCandles, activeWin.sessions])

  const geom = useMemo(() => {
    if (series.length < 2) return null
    const W = 760
    const H = 204
    const padX = 6
    const padY = 14
    const prices = series.map((s) => s.price)
    const minP = Math.min(...prices)
    const maxP = Math.max(...prices)
    const span = Math.max(1, maxP - minP)

    const pts = series.map((s, idx) => {
      const x = padX + (idx / (series.length - 1)) * (W - padX * 2)
      const y = padY + ((maxP - s.price) / span) * (H - padY * 2)
      return { x, y, ...s }
    })

    const line = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")
    const area = `M ${pts[0]!.x.toFixed(1)},${pts[0]!.y.toFixed(1)} L ${pts
      .slice(1)
      .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(" L ")} L ${pts[pts.length - 1]!.x.toFixed(1)},${(H - padY).toFixed(1)} L ${pts[0]!.x.toFixed(1)},${(H - padY).toFixed(1)} Z`

    const startPrice = pts[0]!.price
    const endPrice = pts[pts.length - 1]!.price
    const periodPct = startPrice > 0 ? ((endPrice - startPrice) / startPrice) * 100 : 0

    return { W, H, pts, line, area, minP, maxP, startPrice, endPrice, periodPct }
  }, [series])

  const activePoint =
    geom && hoverIdx != null && geom.pts[hoverIdx] ? geom.pts[hoverIdx] : geom ? geom.pts[geom.pts.length - 1] : null
  const displayPct =
    geom && activePoint && geom.startPrice > 0
      ? ((activePoint.price - geom.startPrice) / geom.startPrice) * 100
      : null
  const isGain = (geom?.periodPct ?? 0) >= 0
  const stroke = isGain ? "var(--color-gain)" : "var(--color-loss)"

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-[13.5px] font-semibold text-ink">Diễn biến giá đóng cửa</h2>
          {activePoint && displayPct != null && (
            <span className="font-mono text-[12px] tnum text-secondary">
              {formatDateVi(activePoint.date)} ·{" "}
              <strong className="text-ink">{fmtVndPrice(activePoint.price)}</strong>{" "}
              <span className={displayPct >= 0 ? "text-gain font-semibold" : "text-loss font-semibold"}>
                ({fmtSignedPct(displayPct)})
              </span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1" role="tablist" aria-label="Khung thời gian biểu đồ giá">
            {WINDOWS.map((w) => {
              const active = w.id === windowId
              return (
                <button
                  key={w.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setWindowId(w.id)
                    setHoverIdx(null)
                  }}
                  className={`h-7 px-2 rounded-[5px] font-mono text-[11.5px] transition-colors ${
                    active
                      ? "bg-raised text-ink font-semibold"
                      : "text-muted hover:text-ink hover:bg-soft/70"
                  }`}
                >
                  {w.label}
                </button>
              )
            })}
          </div>

          <button
            type="button"
            onClick={() => openStockModal(symbol)}
            className="inline-flex h-7 items-center gap-1.5 rounded-[5px] border border-line px-2 text-[11.5px] font-medium text-secondary hover:border-ink hover:text-ink transition-colors whitespace-nowrap"
          >
            <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Biểu đồ nến</span>
          </button>
        </div>
      </div>

      {res.loading && !geom ? (
        <div className="h-[204px] w-full rounded-[8px] bg-paper/65 relative overflow-hidden">
          <span className="skeleton-shimmer" />
        </div>
      ) : !geom ? (
        <div className="h-[168px] flex items-center justify-center rounded-[8px] border border-dashed border-line text-[12.5px] text-muted">
          Chưa đủ chuỗi nến lịch sử để hiển thị biểu đồ cho mã {symbol}.
        </div>
      ) : (
        <div className="relative">
          <svg
            viewBox={`0 0 ${geom.W} ${geom.H}`}
            className="w-full h-[204px] select-none"
            role="img"
            aria-label={`Biểu đồ giá đóng cửa ${symbol} khung ${activeWin.label}`}
            onMouseLeave={() => setHoverIdx(null)}
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect()
              if (rect.width <= 0) return
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
              const idx = Math.round(ratio * (geom.pts.length - 1))
              setHoverIdx(idx)
            }}
          >
            <defs>
              <linearGradient id={`stock-fill-${symbol}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={stroke} stopOpacity="0.18" />
                <stop offset="100%" stopColor={stroke} stopOpacity="0.01" />
              </linearGradient>
            </defs>

            {/* Reference horizontal mid-grid */}
            <line
              x1="6"
              x2={geom.W - 6}
              y1={geom.H / 2}
              y2={geom.H / 2}
              stroke="var(--color-line)"
              strokeDasharray="3 4"
              strokeWidth="1"
            />
            <path d={geom.area} fill={`url(#stock-fill-${symbol})`} />
            <polyline
              fill="none"
              stroke={stroke}
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={geom.line}
            />

            {hoverIdx != null && geom.pts[hoverIdx] && (
              <>
                <line
                  x1={geom.pts[hoverIdx]!.x}
                  x2={geom.pts[hoverIdx]!.x}
                  y1={8}
                  y2={geom.H - 10}
                  stroke="var(--color-line-strong)"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
                <circle
                  cx={geom.pts[hoverIdx]!.x}
                  cy={geom.pts[hoverIdx]!.y}
                  r="4"
                  fill={stroke}
                  stroke="var(--color-surface)"
                  strokeWidth="2"
                />
              </>
            )}
          </svg>

          <div className="mt-1 flex items-center justify-between font-mono text-[11px] text-muted tnum">
            <span>{formatDateVi(geom.pts[0]!.date)} · Thấp nhất {fmtVndPrice(geom.minP)}</span>
            <span>Cao nhất {fmtVndPrice(geom.maxP)} · {formatDateVi(geom.pts[geom.pts.length - 1]!.date)}</span>
          </div>
        </div>
      )}
    </div>
  )
}
