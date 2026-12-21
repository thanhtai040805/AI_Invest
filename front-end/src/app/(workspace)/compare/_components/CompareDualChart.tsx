"use client"

import { useMemo, useState } from "react"
import { Download } from "lucide-react"
import {
  computeRelativeReturnSeries,
  type RelativeReturnPoint,
} from "@/lib/seo/compare-pure"
import { fmtSignedPct, fmtViNumber, fmtVndPrice, formatDateVi } from "@/lib/seo/stock-seo-pure"
import { downloadInstitutionalSharePng } from "@/lib/share-card-canvas"

const WINDOWS = [
  { id: "3M", label: "3T", sessions: 63 },
  { id: "6M", label: "6T", sessions: 126 },
  { id: "1Y", label: "1N", sessions: 250 },
] as const

type WindowId = (typeof WINDOWS)[number]["id"]

export function CompareDualChart({
  symbolA,
  symbolB,
  nameA,
  nameB,
  candlesA,
  candlesB,
  peA,
  peB,
  roeA,
  roeB,
  asOfLabel,
}: {
  symbolA: string
  symbolB: string
  nameA: string
  nameB: string
  candlesA: Array<{ date: string; close: number }>
  candlesB: Array<{ date: string; close: number }>
  peA: number | null
  peB: number | null
  roeA: number | null
  roeB: number | null
  asOfLabel: string
}) {
  const [windowId, setWindowId] = useState<WindowId>("1Y")
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)

  const winSpec = WINDOWS.find((w) => w.id === windowId) ?? WINDOWS[2]
  const points: RelativeReturnPoint[] = useMemo(
    () => computeRelativeReturnSeries(candlesA, candlesB, winSpec.sessions),
    [candlesA, candlesB, winSpec.sessions],
  )

  const geom = useMemo(() => {
    if (points.length < 2) return null
    const W = 820
    const H = 228
    const padX = 10
    const padY = 18

    const allPcts: number[] = [0]
    for (const p of points) {
      allPcts.push(p.pctA, p.pctB)
    }
    const minP = Math.min(...allPcts)
    const maxP = Math.max(...allPcts)
    const span = Math.max(1, maxP - minP)

    const toX = (i: number) => padX + (i / (points.length - 1)) * (W - padX * 2)
    const toY = (v: number) => padY + ((maxP - v) / span) * (H - padY * 2)

    const mapped = points.map((p, i) => ({
      ...p,
      x: toX(i),
      yA: toY(p.pctA),
      yB: toY(p.pctB),
    }))

    return {
      W,
      H,
      zeroY: toY(0),
      pts: mapped,
      lineA: mapped.map((p) => `${p.x.toFixed(1)},${p.yA.toFixed(1)}`).join(" "),
      lineB: mapped.map((p) => `${p.x.toFixed(1)},${p.yB.toFixed(1)}`).join(" "),
    }
  }, [points])

  const last = points.length > 0 ? points[points.length - 1]! : null
  const active =
    geom && hoverIdx != null && geom.pts[hoverIdx]
      ? geom.pts[hoverIdx]!
      : geom
        ? geom.pts[geom.pts.length - 1]!
        : null

  const handleDownloadPng = () => {
    const spread =
      last != null ? last.pctA - last.pctB : null
    downloadInstitutionalSharePng({
      filename: `aiinvest-so-sanh-${symbolA}-vs-${symbolB}`,
      kicker: `SO SÁNH HOSE · ${asOfLabel}`,
      title: `${symbolA} vs ${symbolB}`,
      subtitle: `${nameA} · ${nameB}`,
      headlineLabel: `HIỆU SUẤT ${winSpec.label} (${symbolA} vs ${symbolB})`,
      headlineValue:
        last != null
          ? `${fmtSignedPct(last.pctA, 1)} | ${fmtSignedPct(last.pctB, 1)}`
          : "Đang cập nhật",
      headlineTone: spread != null && spread >= 0 ? "mineral" : "teal",
      subHeadline:
        spread != null ? `Chênh lệch ${symbolA} vs ${symbolB}: ${fmtSignedPct(spread, 1)}` : undefined,
      metrics: [
        {
          label: `P/E ${symbolA} vs ${symbolB}`,
          value: `${peA != null ? `${fmtViNumber(peA, 1)}x` : "—"} / ${peB != null ? `${fmtViNumber(peB, 1)}x` : "—"}`,
        },
        {
          label: `ROE ${symbolA} vs ${symbolB}`,
          value: `${roeA != null ? `${fmtViNumber(roeA, 1)}%` : "—"} / ${roeB != null ? `${fmtViNumber(roeB, 1)}%` : "—"}`,
          tone: "teal",
        },
        {
          label: `Giá ${symbolA}`,
          value: last ? fmtVndPrice(last.priceA) : "—",
          tone: "mineral",
        },
        {
          label: `Giá ${symbolB}`,
          value: last ? fmtVndPrice(last.priceB) : "—",
        },
      ],
      footerLeft: `aiinvest.cloud/compare/${symbolA}-vs-${symbolB}`,
      footerRight: "Dữ liệu HOSE & BCTC công bố · AIInvest Việt Nam",
    })
  }

  return (
    <section className="p-5 lg:p-6 space-y-3 bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <h2 className="text-[14px] font-semibold text-ink">
            Biểu đồ Hiệu suất Tương đối ({symbolA} vs {symbolB} · Quy chuẩn 0%)
          </h2>
          {active && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[12px] tnum text-secondary">
              <span>{formatDateVi(active.date)}</span>
              <span className="text-mineral font-semibold">
                {symbolA}: {fmtSignedPct(active.pctA, 1)} ({fmtVndPrice(active.priceA)})
              </span>
              <span className="text-gold font-semibold">
                {symbolB}: {fmtSignedPct(active.pctB, 1)} ({fmtVndPrice(active.priceB)})
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-[6px] border border-line bg-paper/50 p-0.5">
            {WINDOWS.map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => {
                  setWindowId(w.id)
                  setHoverIdx(null)
                }}
                className={`h-7 rounded-[4px] px-2 font-mono text-[11.5px] font-medium transition-colors ${
                  windowId === w.id
                    ? "bg-raised text-ink font-semibold"
                    : "text-secondary hover:text-ink"
                }`}
              >
                {w.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleDownloadPng}
            className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-line bg-surface px-2.5 text-[12px] font-medium text-ink-2 hover:border-ink hover:text-ink transition-colors"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Tải ảnh PNG</span>
          </button>
        </div>
      </div>

      {!geom ? (
        <div className="h-44 flex items-center justify-center text-[13px] text-secondary border border-line/60 rounded-[6px]">
          Chưa đủ chuỗi nến giao dịch trùng ngày cho cặp {symbolA} và {symbolB}.
        </div>
      ) : (
        <>
          <svg
            viewBox={`0 0 ${geom.W} ${geom.H}`}
            className="w-full h-56 select-none"
            role="img"
            aria-label={`Biểu đồ so sánh hiệu suất giá ${symbolA} và ${symbolB}`}
            onMouseLeave={() => setHoverIdx(null)}
            onMouseMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect()
              if (rect.width <= 0) return
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
              setHoverIdx(Math.round(ratio * (geom.pts.length - 1)))
            }}
          >
            {/* 0% baseline */}
            <line
              x1={10}
              x2={geom.W - 10}
              y1={geom.zeroY}
              y2={geom.zeroY}
              stroke="var(--color-line-strong)"
              strokeDasharray="4 4"
              strokeWidth="1"
            />
            <polyline
              fill="none"
              stroke="var(--color-mineral)"
              strokeWidth="2.2"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={geom.lineA}
            />
            <polyline
              fill="none"
              stroke="var(--color-gold)"
              strokeWidth="2.2"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={geom.lineB}
            />
            {hoverIdx != null && geom.pts[hoverIdx] && (
              <>
                <line
                  x1={geom.pts[hoverIdx]!.x}
                  x2={geom.pts[hoverIdx]!.x}
                  y1={12}
                  y2={geom.H - 12}
                  stroke="var(--color-line-strong)"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
                <circle
                  cx={geom.pts[hoverIdx]!.x}
                  cy={geom.pts[hoverIdx]!.yA}
                  r="4"
                  fill="var(--color-mineral)"
                  stroke="var(--color-surface)"
                  strokeWidth="2"
                />
                <circle
                  cx={geom.pts[hoverIdx]!.x}
                  cy={geom.pts[hoverIdx]!.yB}
                  r="4"
                  fill="var(--color-gold)"
                  stroke="var(--color-surface)"
                  strokeWidth="2"
                />
              </>
            )}
          </svg>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-muted tnum">
            <div className="flex items-center gap-4">
              <span className="inline-flex items-center gap-1.5 text-mineral font-semibold">
                <span className="h-0.5 w-3.5 bg-mineral inline-block" />
                {symbolA} ({last ? fmtSignedPct(last.pctA, 1) : "—"})
              </span>
              <span className="inline-flex items-center gap-1.5 text-gold font-semibold">
                <span className="h-0.5 w-3.5 bg-gold inline-block" />
                {symbolB} ({last ? fmtSignedPct(last.pctB, 1) : "—"})
              </span>
            </div>
            <span>
              {formatDateVi(points[0]!.date)} → {formatDateVi(last!.date)} ({points.length} phiên trùng ngày)
            </span>
          </div>
        </>
      )}
    </section>
  )
}
