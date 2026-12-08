"use client"

import React, { useMemo, useState } from "react"
import { ArrowRight, ChevronDown, ChevronUp, Search, X } from "lucide-react"
import { Link } from "@/lib/router"
import { displayDate } from "@/lib/financial-date"
import { numeric, object, type RecordData } from "@/lib/agent-report"
import type { SectorStrengthPayload } from "@/components/SectorStrengthChart"
import { formatShortSectorName } from "@/lib/sector-weights"
import { fmtNumberVi, fmtPctVi, signedPctVi } from "@/lib/portfolio-analytics"
import {
  buildMacroSeries,
  buildSectorRrgSummary,
  extractFactorIcProfile,
  extractMarketMicrostructure,
  formatExclusionMetric,
  formatExclusionReason,
  localizeRegime,
  WAR_ROOM_MACRO_COLORS,
  WAR_ROOM_REGIME_COLORS,
  type RrgQuadrant,
  type SectorRrgPoint,
  type WarRoomTone,
} from "@/lib/war-room-analytics"

export interface WarRoomMarketViewProps {
  date: string
  isCurrentSession: boolean
  msEntry?: RecordData
  msHistory: RecordData[]
  rlHistory: RecordData[]
  udEntry?: RecordData
  scoredCount: number
  sectorStrength: SectorStrengthPayload | null
  liveVnIndex?: { value: number; changePercent: number | null } | null
  onOpenVerdictsTab: () => void
}

function polylinePath(pts: { x: number; y: number }[]): string {
  if (pts.length === 0) return ""
  return pts
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ")
}

function stackedBandPath(
  topPts: { x: number; y: number }[],
  botPts: { x: number; y: number }[]
): string {
  if (topPts.length < 2 || botPts.length < 2) return ""
  const forward = topPts
    .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ")
  const backward = botPts
    .toReversed()
    .map((p) => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(" ")
  return `${forward} ${backward} Z`
}

function toneTextClass(tone: WarRoomTone): string {
  if (tone === "gain") return "text-[var(--color-gain)]"
  if (tone === "loss") return "text-[var(--color-loss)]"
  if (tone === "warning") return "text-[var(--color-warning)]"
  if (tone === "mineral") return "text-[var(--color-mineral)]"
  return "text-[var(--color-ink)]"
}

function toneBadgeClass(tone: WarRoomTone): string {
  if (tone === "gain") {
    return "bg-[var(--color-gain-soft)] text-[var(--color-gain)] border border-[var(--color-gain)]/20"
  }
  if (tone === "loss") {
    return "bg-[var(--color-loss-soft)] text-[var(--color-loss)] border border-[var(--color-loss)]/20"
  }
  if (tone === "warning") {
    return "bg-[var(--color-warning)]/12 text-[var(--color-warning)] border border-[var(--color-warning)]/25"
  }
  return "bg-[var(--color-paper)] text-[var(--color-ink-2)] border border-[var(--color-line)]"
}

const QUADRANT_COLOR: Record<RrgQuadrant, string> = {
  leading: "#1F8A68",
  improving: "#2B6CB0",
  weakening: "#C85A32",
  lagging: "#B83B5E",
}

function compactRrgLabel(label: string): string {
  const head = label.split(",")[0]?.trim() || label
  if (head.length <= 15) return head
  const ampHead = head.split("&")[0]?.trim() || head
  if (ampHead.length >= 5 && ampHead.length <= 15) return ampHead
  return `${head.slice(0, 14)}…`
}

interface PlacedLabel {
  code: string
  text: string
  x: number
  y: number
  anchor: "start" | "middle" | "end"
  isFocused: boolean
}

function labelBox(
  x: number,
  y: number,
  anchor: "start" | "middle" | "end",
  text: string,
  charW = 5.6,
  h = 11
) {
  const w = Math.max(24, text.length * charW)
  const x0 = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2
  return { x0, x1: x0 + w, y0: y - h + 2, y1: y + 2 }
}

function boxesOverlap(
  a: { x0: number; x1: number; y0: number; y1: number },
  b: { x0: number; x1: number; y0: number; y1: number },
  padX = 5,
  padY = 3
): boolean {
  return !(
    a.x1 + padX < b.x0 ||
    b.x1 + padX < a.x0 ||
    a.y1 + padY < b.y0 ||
    b.y1 + padY < a.y0
  )
}

function boxHitsCircle(
  box: { x0: number; x1: number; y0: number; y1: number },
  cx: number,
  cy: number,
  r: number
): boolean {
  const nearestX = Math.max(box.x0, Math.min(cx, box.x1))
  const nearestY = Math.max(box.y0, Math.min(cy, box.y1))
  const dx = cx - nearestX
  const dy = cy - nearestY
  return dx * dx + dy * dy < r * r
}

export function WarRoomMarketView({
  date,
  isCurrentSession,
  msEntry,
  msHistory,
  rlHistory,
  udEntry,
  scoredCount,
  sectorStrength,
  liveVnIndex,
  onOpenVerdictsTab,
}: WarRoomMarketViewProps) {
  const [macroActiveIdx, setMacroActiveIdx] = useState<number | null>(null)
  const [showMacroTable, setShowMacroTable] = useState(false)
  const [showRrgTable, setShowRrgTable] = useState(false)
  const [activeSectorCode, setActiveSectorCode] = useState<string | null>(null)
  const [spikeActiveIdx, setSpikeActiveIdx] = useState<number | null>(null)
  const [showExclusions, setShowExclusions] = useState(false)
  const [exclusionQuery, setExclusionQuery] = useState("")
  const [exclusionCategory, setExclusionCategory] = useState<"all" | "liquidity" | "other">("all")
  const [exclusionPage, setExclusionPage] = useState(0)

  const msOut = object(msEntry?.outputs)
  const regime = localizeRegime(msOut.current_regime)
  const cashTarget = numeric(msOut.garch_cash_target_pct)
  const micro = useMemo(() => extractMarketMicrostructure(msEntry), [msEntry])
  const factorIc = useMemo(() => extractFactorIcProfile(rlHistory, date || undefined), [rlHistory, date])

  const { points, vixBounds, regimeProbabilities } = useMemo(
    () => buildMacroSeries(msHistory, msEntry, date || undefined, 30),
    [msHistory, msEntry, date]
  )

  const rrg = useMemo(
    () =>
      buildSectorRrgSummary({
        dates: sectorStrength?.dates ?? [],
        vnindexReturns: sectorStrength?.vnindexReturns ?? [],
        sectors: sectorStrength?.sectors ?? [],
        selectedDate: date || undefined,
        formatLabel: formatShortSectorName,
      }),
    [sectorStrength, date]
  )

  const latestPt = points[points.length - 1] ?? null
  const prevPt = points.length >= 2 ? points[points.length - 2] : null
  const breadthDelta =
    latestPt && prevPt ? latestPt.breadth20 - prevPt.breadth20 : null

  const peakVixPt = useMemo(() => {
    let best: (typeof points)[number] | null = null
    for (const p of points) {
      if (p.vix !== null && (!best || p.vix > (best.vix ?? -1))) best = p
    }
    return best
  }, [points])

  const dominantRegimeProb = Math.max(
    regimeProbabilities.bull,
    regimeProbabilities.range,
    regimeProbabilities.bear
  )

  // Layer 0 Safety Filter breakdown
  const udCounts = object(udEntry?.filtered_counts)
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
  const totalScanned =
    numeric(udCounts.initial_universe) ??
    numeric(udCounts.total_scanned) ??
    (exclusions.length + scoredCount > 0 ? exclusions.length + scoredCount : null)
  const passedLayer0 =
    totalScanned !== null ? Math.max(0, totalScanned - exclusions.length) : scoredCount
  const afterLiquidity =
    totalScanned !== null ? Math.max(passedLayer0, totalScanned - liquidityRejected) : passedLayer0 + otherRejected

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

  // === CHART 1 GEOMETRY: Synced 3-Ribbon Market Timeline (Breadth Lines + HMM Phase Ribbon + VIX Bars) ===
  const TW = 680
  const TH = 312
  const tPadL = 42
  const tPadR = 14
  const tPlotW = TW - tPadL - tPadR
  // Ribbon 1: Breadth & Cash 0-100%
  const r1Top = 14
  const r1H = 114
  // Ribbon 2: 100% Stacked HMM Regime Probability Stream
  const r2Top = r1Top + r1H + 26
  const r2H = 54
  // Ribbon 3: VIX-VN Volatility Bars
  const r3Top = r2Top + r2H + 26
  const r3H = 56

  const txAt = (idx: number) =>
    points.length <= 1 ? tPadL + tPlotW / 2 : tPadL + (idx / (points.length - 1)) * tPlotW
  const tyPct = (pct: number) => r1Top + r1H - (Math.min(100, Math.max(0, pct)) / 100) * r1H
  const tyHmm = (pct: number) => r2Top + r2H - (Math.min(100, Math.max(0, pct)) / 100) * r2H
  const tyVix = (v: number) =>
    r3Top + r3H - ((v - vixBounds.min) / Math.max(0.1, vixBounds.max - vixBounds.min)) * r3H

  const b20Coords = points.map((p, i) => ({ x: txAt(i), y: tyPct(p.breadth20) }))
  const b50Coords = points.map((p, i) => ({ x: txAt(i), y: tyPct(p.breadth50) }))
  const cashCoords = points.map((p, i) => ({ x: txAt(i), y: tyPct(p.cash) }))

  // Stacked HMM bands bottom->top: Bull -> Range -> Bear
  const hmmBase = points.map((_, i) => ({ x: txAt(i), y: tyHmm(0) }))
  const hmmBullTop = points.map((p, i) => ({ x: txAt(i), y: tyHmm(p.pBull) }))
  const hmmRangeTop = points.map((p, i) => ({ x: txAt(i), y: tyHmm(p.pBull + p.pRange) }))
  const hmmBearTop = points.map((_, i) => ({ x: txAt(i), y: tyHmm(100) }))

  const focusedPt =
    macroActiveIdx !== null && points[macroActiveIdx]
      ? points[macroActiveIdx]
      : latestPt
  const focusedX = macroActiveIdx !== null ? txAt(macroActiveIdx) : null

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

  // === CHART 2 GEOMETRY: 4-Quadrant RRG Sector Rotation Scatter Plot ===
  const RW = 480
  const RH = 296
  const rPadL = 42
  const rPadR = 16
  const rPadT = 26
  const rPadB = 34
  const rPlotW = RW - rPadL - rPadR
  const rPlotH = RH - rPadT - rPadB
  const rInset = 13
  const rMidX = rPadL + rPlotW / 2
  const rMidY = rPadT + rPlotH / 2

  const rrgToX = (val: number) =>
    rrg ? rMidX + (val / Math.max(1, rrg.xLimit)) * (rPlotW / 2 - rInset) : rMidX
  const rrgToY = (val: number) =>
    rrg ? rMidY - (val / Math.max(1, rrg.yLimit)) * (rPlotH / 2 - rInset) : rMidY

  const defaultFeaturedSector = useMemo<SectorRrgPoint | null>(() => {
    if (!rrg || rrg.points.length === 0) return null
    return rrg.points.toSorted((a, b) => b.rs5d - a.rs5d)[0] ?? null
  }, [rrg])

  const activeSector = useMemo<SectorRrgPoint | null>(() => {
    if (!rrg) return null
    if (activeSectorCode) {
      const found = rrg.points.find((p) => p.sector === activeSectorCode)
      if (found) return found
    }
    return defaultFeaturedSector
  }, [rrg, activeSectorCode, defaultFeaturedSector])

  // Collision-free direct label placement (focused sector + up to 4 spacious peripheral leaders)
  const placedRrgLabels = useMemo(() => {
    const out = new Map<string, PlacedLabel>()
    if (!rrg || rrg.points.length === 0) return out

    const bubbles = rrg.points.map((pt) => {
      const cx = rMidX + (pt.clampedX / Math.max(1, rrg.xLimit)) * (rPlotW / 2 - rInset)
      const cy = rMidY - (pt.clampedY / Math.max(1, rrg.yLimit)) * (rPlotH / 2 - rInset)
      const r = Math.min(8.5, Math.max(4.5, 4 + Math.sqrt(Math.max(1, pt.count)) * 0.75))
      return { pt, cx, cy, r }
    })

    const ranked = bubbles.toSorted((a, b) => {
      const aFocus = activeSector?.sector === a.pt.sector ? 1 : 0
      const bFocus = activeSector?.sector === b.pt.sector ? 1 : 0
      if (aFocus !== bFocus) return bFocus - aFocus
      return (
        Math.hypot(b.pt.clampedX / rrg.xLimit, b.pt.clampedY / rrg.yLimit) -
        Math.hypot(a.pt.clampedX / rrg.xLimit, a.pt.clampedY / rrg.yLimit)
      )
    })

    const occupied: { x0: number; x1: number; y0: number; y1: number }[] = []

    for (const item of ranked) {
      const isFocused = activeSector?.sector === item.pt.sector
      if (!isFocused && out.size >= 5) continue

      const text = compactRrgLabel(item.pt.label)
      const slots: { x: number; y: number; anchor: "start" | "middle" | "end" }[] = [
        { x: item.cx + item.r + 5, y: item.cy + 3, anchor: "start" },
        { x: item.cx - item.r - 5, y: item.cy + 3, anchor: "end" },
        { x: item.cx, y: item.cy - item.r - 5, anchor: "middle" },
        { x: item.cx, y: item.cy + item.r + 11, anchor: "middle" },
      ]

      let best: { x: number; y: number; anchor: "start" | "middle" | "end"; box: ReturnType<typeof labelBox> } | null = null

      for (const s of slots) {
        const box = labelBox(s.x, s.y, s.anchor, text, 5.5, 11)
        const inBounds =
          box.x0 >= rPadL + 3 &&
          box.x1 <= rPadL + rPlotW - 3 &&
          box.y0 >= rPadT + 3 &&
          box.y1 <= rPadT + rPlotH - 3
        if (!inBounds) continue

        const hitsLabel = occupied.some((o) => boxesOverlap(box, o, 6, 4))
        if (hitsLabel) continue

        const hitsBubble = bubbles.some(
          (b) => b.pt.sector !== item.pt.sector && boxHitsCircle(box, b.cx, b.cy, b.r + 4)
        )
        if (hitsBubble) continue

        best = { ...s, box }
        break
      }

      if (!best && isFocused) {
        // Guaranteed fallback for focused bubble inside bounds (with crisp white stroke halo)
        const fallbackAnchor: "start" | "end" = item.cx > rMidX ? "end" : "start"
        const fx = fallbackAnchor === "start" ? item.cx + item.r + 5 : item.cx - item.r - 5
        const fy = Math.max(rPadT + 12, Math.min(rPadT + rPlotH - 5, item.cy + 3))
        best = {
          x: fx,
          y: fy,
          anchor: fallbackAnchor,
          box: labelBox(fx, fy, fallbackAnchor, text, 5.5, 11),
        }
      }

      if (best) {
        occupied.push(best.box)
        out.set(item.pt.sector, {
          code: item.pt.sector,
          text,
          x: best.x,
          y: best.y,
          anchor: best.anchor,
          isFocused,
        })
      }
    }
    return out
  }, [rrg, activeSector, rMidX, rMidY, rPlotW, rPlotH, rInset, rPadL, rPadT])

  // === CHART 3 GEOMETRY: 15-Session Diverging Ceiling vs Floor Spike Columns ===
  const maxSpikeCount = useMemo(
    () =>
      Math.max(
        4,
        ...points.map((p) => Math.max(p.ceilingCount, p.floorLockedCount))
      ),
    [points]
  )
  const focusedSpikePt =
    spikeActiveIdx !== null && points[spikeActiveIdx] ? points[spikeActiveIdx] : latestPt

  const vniDisplayVal = isCurrentSession && liveVnIndex ? liveVnIndex.value : null
  const vniDisplayPct =
    (isCurrentSession && liveVnIndex?.changePercent !== null && liveVnIndex?.changePercent !== undefined
      ? liveVnIndex.changePercent
      : null) ?? micro.vniReturnPct

  return (
    <div className="w-full min-w-0 overflow-x-hidden divide-y divide-[var(--color-line)] bg-[var(--color-surface)]">
      {/* TOP MARKET PULSE STRIP: 5 Scannable Stat Tiles (Zero Horizontal Progress Bars) */}
      <section
        aria-label="Tóm tắt trạng thái thị trường HOSE phiên hiện tại"
        className="grid grid-cols-2 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)] bg-[var(--color-paper)]/40"
      >
        <div className="col-span-2 lg:col-span-4 px-5 py-3 flex flex-col justify-between gap-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex items-center rounded-[5px] px-2 py-0.5 text-[11.5px] font-semibold whitespace-nowrap ${toneBadgeClass(regime.tone)}`}
              >
                {regime.short}
                {dominantRegimeProb > 0 ? ` · ${fmtPctVi(dominantRegimeProb, 1)}` : ""}
              </span>
              <span className="font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
                Tiền mặt ≥ {cashTarget !== null ? fmtPctVi(cashTarget, 1) : "—"}
              </span>
            </div>
            <button
              type="button"
              onClick={onOpenVerdictsTab}
              className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[var(--color-mineral)] hover:underline whitespace-nowrap"
            >
              <span>Hành động phiên</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>
          <p className="text-[12px] leading-snug text-[var(--color-ink-2)]">{regime.summary}</p>
        </div>

        <div className="lg:col-span-2 px-4 py-3">
          <div className="text-[11px] text-[var(--color-muted)]">VN-Index {date ? `(${displayDate(date).slice(0, 5)})` : ""}</div>
          <div className="mt-1 flex items-baseline gap-2 whitespace-nowrap">
            <span className="text-[20px] font-semibold leading-none tracking-tight text-[var(--color-ink)]">
              {vniDisplayVal !== null
                ? fmtNumberVi(vniDisplayVal, 2)
                : vniDisplayPct !== null
                  ? signedPctVi(vniDisplayPct, 2)
                  : "—"}
            </span>
            {vniDisplayVal !== null && vniDisplayPct !== null && (
              <span
                className={`font-mono text-[11.5px] font-semibold tabular-nums ${
                  vniDisplayPct > 0
                    ? "text-[var(--color-gain)]"
                    : vniDisplayPct < 0
                      ? "text-[var(--color-loss)]"
                      : "text-[var(--color-muted)]"
                }`}
              >
                {signedPctVi(vniDisplayPct, 2)}
              </span>
            )}
          </div>
          <div className="mt-1 text-[11px] text-[var(--color-muted)]">
            {micro.vn30Distorted ? "Cảnh báo lệch trụ VN30" : "Diễn biến chỉ số đồng đều"}
          </div>
        </div>

        <div className="lg:col-span-2 px-4 py-3">
          <div className="text-[11px] text-[var(--color-muted)]">Độ rộng ngắn hạn (MA20)</div>
          <div className="mt-1 flex items-baseline gap-1.5 whitespace-nowrap">
            <span className="text-[20px] font-semibold leading-none tracking-tight text-[var(--color-ink)]">
              {latestPt ? fmtPctVi(latestPt.breadth20, 1) : "—"}
            </span>
            {breadthDelta !== null && Math.abs(breadthDelta) >= 0.05 && (
              <span
                className={`font-mono text-[11px] font-semibold tabular-nums ${
                  breadthDelta > 0 ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                }`}
              >
                {signedPctVi(breadthDelta, 1)}
              </span>
            )}
          </div>
          <div className="mt-1 text-[11px] text-[var(--color-muted)]">
            Trung hạn MA50: {latestPt ? fmtPctVi(latestPt.breadth50, 1) : "—"}
          </div>
        </div>

        <div className="lg:col-span-2 px-4 py-3">
          <div className="text-[11px] text-[var(--color-muted)]">Biến động GARCH (VIX-VN)</div>
          <div className="mt-1 flex items-baseline gap-1.5 whitespace-nowrap">
            <span className="text-[20px] font-semibold leading-none tracking-tight text-[var(--color-ink)]">
              {latestPt?.vix !== null && latestPt?.vix !== undefined
                ? fmtNumberVi(latestPt.vix, 1)
                : "—"}
            </span>
            {peakVixPt?.vix !== null && peakVixPt?.vix !== undefined && (
              <span className="font-mono text-[10.5px] text-[var(--color-muted)] tabular-nums">
                Đỉnh {fmtNumberVi(peakVixPt.vix, 1)} ({peakVixPt.shortDate})
              </span>
            )}
          </div>
          <div className="mt-1 text-[11px] text-[var(--color-muted)]">
            {latestPt?.vix !== null && latestPt?.vix !== undefined && latestPt.vix >= 22
              ? "Biến động căng thẳng"
              : "Áp lực biến động hạ nhiệt"}
          </div>
        </div>

        <div className="col-span-2 lg:col-span-2 px-4 py-3">
          <div className="text-[11px] text-[var(--color-muted)]">Tăng / Giảm &amp; Trần / Sàn</div>
          <div className="mt-1 flex items-baseline gap-2 whitespace-nowrap">
            <span className="text-[20px] font-semibold leading-none tracking-tight text-[var(--color-ink)]">
              {micro.advDeclRatio !== null ? `${fmtNumberVi(micro.advDeclRatio, 2)}×` : "—"}
            </span>
            <span className="font-mono text-[11px] tabular-nums">
              <span className="font-semibold text-[var(--color-gain)]">{micro.ceilingCount ?? 0}↑</span>
              <span className="mx-1 text-[var(--color-muted)]">/</span>
              <span className="font-semibold text-[var(--color-loss)]">{micro.floorLockedCount ?? 0}↓</span>
            </span>
          </div>
          <div className="mt-1 text-[11px] text-[var(--color-muted)]">
            {micro.herdingLabel}
          </div>
        </div>
      </section>

      {/* TẦNG 1: Synced 3-Ribbon Market Timeline (7/12) + 4-Quadrant RRG Sector Scatter (5/12) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)]">
        {/* LEFT 7/12: Synced 3-Ribbon Chart (Breadth + HMM Stacked Area + VIX Columns) */}
        <section
          aria-label="Diễn biến thị trường, xác suất chuyển pha và biến động GARCH"
          className="lg:col-span-7 min-w-0 px-5 py-4 flex flex-col justify-between"
        >
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[14px] font-semibold text-[var(--color-ink)]">
                  Độ rộng, Chuyển pha Chu kỳ (HMM) &amp; Biến động VIX-VN
                </h2>
                <p className="mt-0.5 text-[11.5px] text-[var(--color-muted)]">
                  3 tầng liên kết chung trục thời gian {points.length} phiên — rê chuột hoặc dùng phím ← / → để soi từng phiên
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

            {/* Fixed-height Single-Line Readout Strip (0.00px hover shift) */}
            {focusedPt && (
              <div
                aria-live="polite"
                className="mt-2.5 flex h-5 items-center gap-x-3 overflow-hidden whitespace-nowrap font-mono text-[11px] tabular-nums"
              >
                <span className="font-semibold text-[var(--color-ink)]">{focusedPt.shortDate}</span>
                <span className="inline-flex items-center gap-1 text-[var(--color-ink-2)]">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: WAR_ROOM_MACRO_COLORS.breadth20 }} />
                  MA20 <strong className="text-[var(--color-ink)]">{fmtPctVi(focusedPt.breadth20, 1)}</strong>
                </span>
                <span className="inline-flex items-center gap-1 text-[var(--color-ink-2)]">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: WAR_ROOM_MACRO_COLORS.breadth50 }} />
                  MA50 <strong className="text-[var(--color-ink)]">{fmtPctVi(focusedPt.breadth50, 1)}</strong>
                </span>
                <span className="inline-flex items-center gap-1 text-[var(--color-ink-2)]">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: WAR_ROOM_MACRO_COLORS.cash }} />
                  Tiền <strong className="text-[var(--color-ink)]">{fmtPctVi(focusedPt.cash, 1)}</strong>
                </span>
                <span className="inline-flex items-center gap-1 text-[var(--color-ink-2)]">
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: WAR_ROOM_MACRO_COLORS.vix }} />
                  VIX <strong className="text-[var(--color-ink)]">{fmtNumberVi(focusedPt.vix, 1)}</strong>
                </span>
                <span className="text-[var(--color-muted)]">
                  · HMM: Phòng thủ <strong className="text-[var(--color-ink)]">{fmtPctVi(focusedPt.pBear, 0)}</strong> / Đi ngang{" "}
                  <strong className="text-[var(--color-ink)]">{fmtPctVi(focusedPt.pRange, 0)}</strong>
                </span>
              </div>
            )}

            {points.length === 0 ? (
              <div className="mt-3 flex h-[312px] items-center justify-center border-y border-[var(--color-line)] text-[12px] text-[var(--color-muted)]">
                Chưa có chuỗi dữ liệu giám sát thị trường cho phiên này.
              </div>
            ) : showMacroTable ? (
              <div className="mt-3 h-[312px] overflow-auto border-y border-[var(--color-line)]">
                <table className="w-full text-left font-mono text-[11px] tabular-nums whitespace-nowrap">
                  <thead className="sticky top-0 bg-[var(--color-surface)] shadow-[inset_0_-1px_0_var(--color-line)]">
                    <tr className="text-[10px] uppercase tracking-[0.05em] text-[var(--color-muted)]">
                      <th className="py-1.5 pr-2 font-medium">Phiên</th>
                      <th className="px-2 py-1.5 text-right font-medium">VNI</th>
                      <th className="px-2 py-1.5 text-right font-medium">MA20</th>
                      <th className="px-2 py-1.5 text-right font-medium">MA50</th>
                      <th className="px-2 py-1.5 text-right font-medium">Tiền GARCH</th>
                      <th className="px-2 py-1.5 text-right font-medium">Phòng thủ</th>
                      <th className="px-2 py-1.5 text-right font-medium">VIX-VN</th>
                      <th className="py-1.5 pl-2 text-right font-medium">Trần / Sàn</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-line)]/55">
                    {points.toReversed().map((p) => (
                      <tr key={p.fullDate} className="hover:bg-[var(--color-paper)]/65">
                        <td className="py-1.5 pr-2 text-[var(--color-ink-2)]">{displayDate(p.fullDate)}</td>
                        <td
                          className={`px-2 py-1.5 text-right font-medium ${
                            (p.vniReturnPct ?? 0) > 0
                              ? "text-[var(--color-gain)]"
                              : (p.vniReturnPct ?? 0) < 0
                                ? "text-[var(--color-loss)]"
                                : "text-[var(--color-ink)]"
                          }`}
                        >
                          {p.vniReturnPct !== null ? signedPctVi(p.vniReturnPct, 2) : "—"}
                        </td>
                        <td className="px-2 py-1.5 text-right text-[var(--color-ink)]">{fmtPctVi(p.breadth20, 1)}</td>
                        <td className="px-2 py-1.5 text-right text-[var(--color-ink)]">{fmtPctVi(p.breadth50, 1)}</td>
                        <td className="px-2 py-1.5 text-right text-[var(--color-ink)]">{fmtPctVi(p.cash, 1)}</td>
                        <td className="px-2 py-1.5 text-right text-[var(--color-ink)]">{fmtPctVi(p.pBear, 0)}</td>
                        <td className="px-2 py-1.5 text-right text-[var(--color-ink)]">{fmtNumberVi(p.vix, 1)}</td>
                        <td className="py-1.5 pl-2 text-right">
                          <span className="text-[var(--color-gain)]">{p.ceilingCount}</span>
                          <span className="text-[var(--color-muted)]"> / </span>
                          <span className="text-[var(--color-loss)]">{p.floorLockedCount}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="mt-2">
                <svg
                  viewBox={`0 0 ${TW} ${TH}`}
                  role="img"
                  tabIndex={0}
                  aria-label="Biểu đồ 3 tầng đồng bộ: Độ rộng thị trường, Sóng xác suất chuyển pha HMM, và Cột biến động VIX-VN"
                  onKeyDown={handleMacroKeyDown}
                  onMouseLeave={() => setMacroActiveIdx(null)}
                  className="h-[312px] w-full select-none overflow-visible focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--color-ink)]/40 rounded"
                >
                  {/* RIBBON 1: Breadth & Cash 0-100% */}
                  {[0, 50, 100].map((tick) => {
                    const y = tyPct(tick)
                    return (
                      <g key={`r1-${tick}`}>
                        <line
                          x1={tPadL}
                          y1={y}
                          x2={TW - tPadR}
                          y2={y}
                          stroke={tick === 50 ? "var(--color-line-strong)" : "var(--color-line)"}
                          strokeWidth={tick === 50 ? "1" : "0.75"}
                        />
                        <text
                          x={tPadL - 6}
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
                    x={TW - tPadR}
                    y={tyPct(50) - 4}
                    textAnchor="end"
                    className="fill-[var(--color-muted)] font-sans text-[9px]"
                  >
                    Ngưỡng mở mua ≥ 50%
                  </text>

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

                  {/* RIBBON 2: 100% Stacked Area HMM Regime Transition Stream */}
                  <text
                    x={tPadL}
                    y={r2Top - 6}
                    className="fill-[var(--color-muted)] font-sans text-[9.5px]"
                  >
                    Xác suất chuyển pha HMM (0–100%)
                  </text>
                  <g transform={`translate(${TW - tPadR - 210}, ${r2Top - 14})`} className="font-sans text-[9px]">
                    <circle cx="4" cy="4" r="3" fill={WAR_ROOM_REGIME_COLORS.bull} />
                    <text x="10" y="7" className="fill-[var(--color-muted)]">Tăng trưởng</text>
                    <circle cx="78" cy="4" r="3" fill={WAR_ROOM_REGIME_COLORS.range} />
                    <text x="84" y="7" className="fill-[var(--color-muted)]">Đi ngang</text>
                    <circle cx="144" cy="4" r="3" fill={WAR_ROOM_REGIME_COLORS.bear} />
                    <text x="150" y="7" className="fill-[var(--color-muted)]">Phòng thủ</text>
                  </g>

                  {points.length >= 2 && (
                    <g>
                      <path
                        d={stackedBandPath(hmmBullTop, hmmBase)}
                        fill={WAR_ROOM_REGIME_COLORS.bull}
                        fillOpacity="0.28"
                      />
                      <path
                        d={stackedBandPath(hmmRangeTop, hmmBullTop)}
                        fill={WAR_ROOM_REGIME_COLORS.range}
                        fillOpacity="0.24"
                      />
                      <path
                        d={stackedBandPath(hmmBearTop, hmmRangeTop)}
                        fill={WAR_ROOM_REGIME_COLORS.bear}
                        fillOpacity="0.28"
                      />
                      <path
                        d={polylinePath(hmmRangeTop)}
                        fill="none"
                        stroke={WAR_ROOM_REGIME_COLORS.bear}
                        strokeOpacity="0.7"
                        strokeWidth="1.25"
                      />
                    </g>
                  )}
                  <line x1={tPadL} y1={r2Top} x2={TW - tPadR} y2={r2Top} stroke="var(--color-line)" strokeWidth="0.75" />
                  <line x1={tPadL} y1={r2Top + r2H} x2={TW - tPadR} y2={r2Top + r2H} stroke="var(--color-line)" strokeWidth="0.75" />
                  <text x={tPadL - 6} y={r2Top + 6} textAnchor="end" className="fill-[var(--color-muted)] font-mono text-[8.5px]">100%</text>
                  <text x={tPadL - 6} y={r2Top + r2H} textAnchor="end" className="fill-[var(--color-muted)] font-mono text-[8.5px]">0%</text>

                  {/* RIBBON 3: VIX-VN Volatility Vertical Columns (Separate Axis, Validated #6250D6) */}
                  <text
                    x={tPadL}
                    y={r3Top - 6}
                    className="fill-[var(--color-muted)] font-sans text-[9.5px]"
                  >
                    Biến động GARCH VIX-VN (tách trục riêng)
                  </text>
                  {[vixBounds.min, vixBounds.max].map((tick, idx) => {
                    const y = tyVix(tick)
                    return (
                      <g key={`vix-y-${idx}`}>
                        <line x1={tPadL} y1={y} x2={TW - tPadR} y2={y} stroke="var(--color-line)" strokeWidth="0.75" />
                        <text x={tPadL - 6} y={y + 3} textAnchor="end" className="fill-[var(--color-muted)] font-mono text-[8.5px]">
                          {fmtNumberVi(tick, 0)}
                        </text>
                      </g>
                    )
                  })}
                  {points.map((pt, idx) => {
                    if (pt.vix === null) return null
                    const cx = txAt(idx)
                    const barW = Math.min(18, Math.max(6, (tPlotW / Math.max(points.length, 6)) * 0.48))
                    const topY = tyVix(pt.vix)
                    const barH = Math.max(2, r3Top + r3H - topY)
                    const isPeak = peakVixPt?.fullDate === pt.fullDate
                    return (
                      <g key={`vix-bar-${pt.fullDate}`}>
                        <path
                          d={`M ${(cx - barW / 2).toFixed(1)} ${(r3Top + r3H).toFixed(1)} L ${(cx - barW / 2).toFixed(1)} ${(topY + 3).toFixed(1)} Q ${(cx - barW / 2).toFixed(1)} ${topY.toFixed(1)} ${(cx - barW / 2 + 3).toFixed(1)} ${topY.toFixed(1)} L ${(cx + barW / 2 - 3).toFixed(1)} ${topY.toFixed(1)} Q ${(cx + barW / 2).toFixed(1)} ${topY.toFixed(1)} ${(cx + barW / 2).toFixed(1)} ${(topY + 3).toFixed(1)} L ${(cx + barW / 2).toFixed(1)} ${(r3Top + r3H).toFixed(1)} Z`}
                          fill={WAR_ROOM_MACRO_COLORS.vix}
                          fillOpacity={isPeak || macroActiveIdx === idx ? 0.9 : 0.42}
                        />
                        {isPeak && barH > 10 && (
                          <text
                            x={cx}
                            y={topY - 4}
                            textAnchor="middle"
                            className="fill-[var(--color-ink)] font-mono text-[9px] font-semibold"
                          >
                            {fmtNumberVi(pt.vix, 1)}
                          </text>
                        )}
                      </g>
                    )
                  })}

                  {/* Clean 3 X-Axis Dates */}
                  {points.length > 0 && (
                    <>
                      <text x={tPadL} y={TH - 4} textAnchor="start" className="fill-[var(--color-muted)] font-mono text-[9.5px]">
                        {points[0].shortDate}
                      </text>
                      {points.length >= 3 && (
                        <text
                          x={txAt(Math.floor((points.length - 1) / 2))}
                          y={TH - 4}
                          textAnchor="middle"
                          className="fill-[var(--color-muted)] font-mono text-[9.5px]"
                        >
                          {points[Math.floor((points.length - 1) / 2)].shortDate}
                        </text>
                      )}
                      {points.length >= 2 && (
                        <text x={TW - tPadR} y={TH - 4} textAnchor="end" className="fill-[var(--color-ink-2)] font-mono text-[9.5px] font-medium">
                          {points[points.length - 1].shortDate}
                        </text>
                      )}
                    </>
                  )}

                  {/* Synced Vertical Hairline Across All 3 Ribbons */}
                  {focusedX !== null && macroActiveIdx !== null && points[macroActiveIdx] && (
                    <g className="pointer-events-none">
                      <line
                        x1={focusedX}
                        y1={r1Top}
                        x2={focusedX}
                        y2={r3Top + r3H}
                        stroke="var(--color-ink)"
                        strokeOpacity="0.35"
                        strokeWidth="1"
                      />
                      <circle
                        cx={b20Coords[macroActiveIdx].x}
                        cy={b20Coords[macroActiveIdx].y}
                        r="4.5"
                        fill={WAR_ROOM_MACRO_COLORS.breadth20}
                        stroke="var(--color-surface)"
                        strokeWidth="2"
                      />
                      <circle
                        cx={b50Coords[macroActiveIdx].x}
                        cy={b50Coords[macroActiveIdx].y}
                        r="4"
                        fill={WAR_ROOM_MACRO_COLORS.breadth50}
                        stroke="var(--color-surface)"
                        strokeWidth="2"
                      />
                      <circle
                        cx={cashCoords[macroActiveIdx].x}
                        cy={cashCoords[macroActiveIdx].y}
                        r="4"
                        fill={WAR_ROOM_MACRO_COLORS.cash}
                        stroke="var(--color-surface)"
                        strokeWidth="2"
                      />
                    </g>
                  )}

                  {/* Pointer Hit Columns */}
                  {points.map((pt, idx) => {
                    const colW = points.length <= 1 ? tPlotW : tPlotW / Math.max(1, points.length - 1)
                    const rx = Math.max(tPadL, txAt(idx) - colW / 2)
                    const rw = Math.min(TW - tPadR - rx, colW)
                    return (
                      <rect
                        key={pt.fullDate}
                        x={rx}
                        y={r1Top}
                        width={Math.max(10, rw)}
                        height={r3Top + r3H - r1Top}
                        fill="transparent"
                        className="cursor-crosshair"
                        onMouseEnter={() => setMacroActiveIdx(idx)}
                      />
                    )
                  })}
                </svg>
              </div>
            )}
          </div>
        </section>

        {/* RIGHT 5/12: 4-Quadrant RRG Sector Rotation Scatter Plot (ZERO Boring Horizontal Bars!) */}
        <section
          aria-label="Bản đồ định vị luân chuyển 22 nhóm ngành HOSE"
          className="lg:col-span-5 min-w-0 px-5 py-4 flex flex-col justify-between gap-2.5"
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[14px] font-semibold text-[var(--color-ink)] truncate">
                Bản đồ Luân chuyển 22 Ngành (RRG)
              </h2>
              <div className="flex shrink-0 items-center gap-2">
                {rrg && (
                  <button
                    type="button"
                    aria-pressed={showRrgTable}
                    onClick={() => setShowRrgTable((v) => !v)}
                    className={`h-6.5 rounded-[5px] px-2 text-[11px] font-medium transition-colors ${
                      showRrgTable
                        ? "bg-[var(--color-soft)] text-[var(--color-ink)]"
                        : "text-[var(--color-muted)] hover:bg-[var(--color-soft)]/70 hover:text-[var(--color-ink)]"
                    }`}
                  >
                    {showRrgTable ? "Bản đồ" : "Bảng"}
                  </button>
                )}
                <Link
                  to="/sectors"
                  className="text-[11.5px] font-medium text-[var(--color-mineral)] hover:underline whitespace-nowrap"
                >
                  Chi tiết →
                </Link>
              </div>
            </div>
            <p className="mt-0.5 text-[11.5px] text-[var(--color-muted)]">
              Xu hướng trung hạn 20P (ngang) × Xung lực dòng tiền 5P (dọc) so với VN-Index
            </p>

            {!rrg ? (
              <div className="mt-3 flex h-[286px] items-center justify-center border-y border-[var(--color-line)] text-[12px] text-[var(--color-muted)]">
                Đang đồng bộ chuỗi sức mạnh 22 nhóm ngành HOSE…
              </div>
            ) : showRrgTable ? (
              <div className="mt-3 h-[286px] overflow-auto border-y border-[var(--color-line)]">
                <table className="w-full text-left font-mono text-[11px] tabular-nums whitespace-nowrap">
                  <thead className="sticky top-0 bg-[var(--color-surface)] shadow-[inset_0_-1px_0_var(--color-line)]">
                    <tr className="text-[10px] uppercase tracking-[0.04em] text-[var(--color-muted)]">
                      <th className="py-1.5 pr-2 font-medium">Nhóm ngành</th>
                      <th className="px-2 py-1.5 font-medium">Góc phần tư</th>
                      <th className="px-2 py-1.5 text-right font-medium">RS 5P</th>
                      <th className="py-1.5 pl-2 text-right font-medium">RS 20P</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-line)]/55">
                    {rrg.points
                      .toSorted((a, b) => b.rs5d - a.rs5d)
                      .map((pt) => (
                        <tr key={pt.sector} className="hover:bg-[var(--color-paper)]/65">
                          <td className="py-1.5 pr-2 font-sans font-medium text-[var(--color-ink)]">
                            {pt.label}
                          </td>
                          <td className="px-2 py-1.5 font-sans text-[10.5px] text-[var(--color-ink-2)]">
                            <span className="inline-flex items-center gap-1">
                              <span
                                className="h-2 w-2 rounded-full"
                                style={{ backgroundColor: QUADRANT_COLOR[pt.quadrant] }}
                              />
                              {pt.quadrantLabel.split(" · ")[0]}
                            </span>
                          </td>
                          <td
                            className={`px-2 py-1.5 text-right font-semibold ${
                              pt.rs5d >= 0 ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                            }`}
                          >
                            {signedPctVi(pt.rs5d, 1)}
                          </td>
                          <td
                            className={`py-1.5 pl-2 text-right ${
                              pt.rs20d >= 0 ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                            }`}
                          >
                            {signedPctVi(pt.rs20d, 1)}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="mt-2">
                <svg
                  viewBox={`0 0 ${RW} ${RH}`}
                  role="img"
                  aria-label="Biểu đồ phân tán 4 góc phần tư định vị 22 nhóm ngành HOSE theo sức mạnh 20 phiên và 5 phiên so với VN-Index"
                  className="h-[296px] w-full select-none overflow-visible"
                >
                  {/* Subtle 4-Quadrant Background Washes */}
                  <rect x={rMidX} y={rPadT} width={rPlotW / 2} height={rPlotH / 2} fill="#1F8A68" fillOpacity="0.045" />
                  <rect x={rPadL} y={rPadT} width={rPlotW / 2} height={rPlotH / 2} fill="#2B6CB0" fillOpacity="0.04" />
                  <rect x={rMidX} y={rMidY} width={rPlotW / 2} height={rPlotH / 2} fill="#C85A32" fillOpacity="0.04" />
                  <rect x={rPadL} y={rMidY} width={rPlotW / 2} height={rPlotH / 2} fill="#B83B5E" fillOpacity="0.045" />

                  {/* Outer Border + Zero Axes (Solid Hairlines!) */}
                  <rect
                    x={rPadL}
                    y={rPadT}
                    width={rPlotW}
                    height={rPlotH}
                    fill="none"
                    stroke="var(--color-line)"
                    strokeWidth="0.75"
                  />
                  <line x1={rMidX} y1={rPadT} x2={rMidX} y2={rPadT + rPlotH} stroke="var(--color-line-strong)" strokeWidth="1" />
                  <line x1={rPadL} y1={rMidY} x2={rPadL + rPlotW} y2={rMidY} stroke="var(--color-line-strong)" strokeWidth="1" />

                  {/* Quadrant Header/Footer Labels Placed Outside Plot Frame (Zero Bubble Overlap!) */}
                  <text x={rPadL} y={rPadT - 8} className="fill-[#2B6CB0] font-sans text-[9.5px] font-semibold">
                    Hồi phục ({rrg.counts.improving})
                  </text>
                  <text x={rPadL + rPlotW} y={rPadT - 8} textAnchor="end" className="fill-[#1F8A68] font-sans text-[9.5px] font-semibold">
                    Dẫn dắt ({rrg.counts.leading})
                  </text>
                  <text x={rPadL} y={rPadT + rPlotH + 14} className="fill-[#B83B5E] font-sans text-[9.5px] font-semibold">
                    Tụt hậu ({rrg.counts.lagging})
                  </text>
                  <text x={rPadL + rPlotW} y={rPadT + rPlotH + 14} textAnchor="end" className="fill-[#C85A32] font-sans text-[9.5px] font-semibold">
                    Suy yếu ({rrg.counts.weakening})
                  </text>

                  {/* Clean Axis Ticks */}
                  <text x={rPadL - 5} y={rPadT + rInset + 3} textAnchor="end" className="fill-[var(--color-muted)] font-mono text-[8.5px]">+{rrg.yLimit}%</text>
                  <text x={rPadL - 5} y={rMidY + 3} textAnchor="end" className="fill-[var(--color-muted)] font-mono text-[8.5px]">0%</text>
                  <text x={rPadL - 5} y={rPadT + rPlotH - rInset + 3} textAnchor="end" className="fill-[var(--color-muted)] font-mono text-[8.5px]">−{rrg.yLimit}%</text>
                  <text x={rPadL} y={RH - 3} textAnchor="start" className="fill-[var(--color-muted)] font-mono text-[8.5px]">−{rrg.xLimit}%</text>
                  <text x={rMidX} y={RH - 3} textAnchor="middle" className="fill-[var(--color-muted)] font-sans text-[9px]">RS 20 phiên so với VNI →</text>
                  <text x={rPadL + rPlotW} y={RH - 3} textAnchor="end" className="fill-[var(--color-muted)] font-mono text-[8.5px]">+{rrg.xLimit}%</text>

                  {/* 22 Interactive Sector Bubbles with 2px Surface Ring */}
                  {rrg.points.map((pt) => {
                    const cx = rrgToX(pt.clampedX)
                    const cy = rrgToY(pt.clampedY)
                    const isFocused = activeSector?.sector === pt.sector
                    const r = Math.min(8.5, Math.max(4.5, 4 + Math.sqrt(Math.max(1, pt.count)) * 0.75))
                    const color = QUADRANT_COLOR[pt.quadrant]

                    return (
                      <g
                        key={pt.sector}
                        tabIndex={0}
                        role="button"
                        aria-label={`${pt.label}: ${pt.quadrantLabel}, RS 20P ${signedPctVi(pt.rs20d, 1)}, RS 5P ${signedPctVi(pt.rs5d, 1)}`}
                        onMouseEnter={() => setActiveSectorCode(pt.sector)}
                        onFocus={() => setActiveSectorCode(pt.sector)}
                        onClick={() => setActiveSectorCode(pt.sector)}
                        className="cursor-pointer focus:outline-none"
                      >
                        {/* Invisible Generous Hit Target (dataviz >=24px hit rule!) */}
                        <circle cx={cx} cy={cy} r="13" fill="transparent" />
                        {isFocused && (
                          <circle cx={cx} cy={cy} r={r + 4.5} fill={color} fillOpacity="0.18" />
                        )}
                        <circle
                          cx={cx}
                          cy={cy}
                          r={isFocused ? r + 1.2 : r}
                          fill={pt.isOutlier ? "var(--color-surface)" : color}
                          fillOpacity={isFocused ? 1 : 0.85}
                          stroke={pt.isOutlier ? color : "var(--color-surface)"}
                          strokeWidth="2"
                        />
                      </g>
                    )
                  })}

                  {/* Render Collision-Free Direct Labels on Top Layer */}
                  {Array.from(placedRrgLabels.values()).map((lbl) => (
                    <text
                      key={`lbl-${lbl.code}`}
                      x={lbl.x}
                      y={lbl.y}
                      textAnchor={lbl.anchor}
                      style={{
                        paintOrder: "stroke",
                        stroke: "var(--color-surface)",
                        strokeWidth: 3.5,
                        strokeLinejoin: "round",
                      }}
                      className={`pointer-events-none font-sans text-[9.5px] ${
                        lbl.isFocused
                          ? "fill-[var(--color-ink)] font-semibold"
                          : "fill-[var(--color-ink-2)] font-medium"
                      }`}
                    >
                      {lbl.text}
                    </text>
                  ))}
                </svg>
              </div>
            )}
          </div>

          {/* Focused Sector Live Detail Footer (Fixed Height, Actionable Stock Links) */}
          {activeSector && (
            <div className="pt-2.5 border-t border-[var(--color-line)]/80 text-[11.5px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: QUADRANT_COLOR[activeSector.quadrant] }}
                  />
                  <span className="font-semibold text-[var(--color-ink)] truncate">
                    {activeSector.label}
                  </span>
                  <span className="text-[11px] text-[var(--color-muted)] whitespace-nowrap">
                    · {activeSector.quadrantLabel}
                  </span>
                </div>
                <div className="font-mono text-[11px] tabular-nums whitespace-nowrap">
                  <span className="text-[var(--color-muted)]">5P </span>
                  <strong
                    className={
                      activeSector.rs5d >= 0 ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                    }
                  >
                    {signedPctVi(activeSector.rs5d, 1)}
                  </strong>
                  <span className="mx-1.5 text-[var(--color-muted)]">·</span>
                  <span className="text-[var(--color-muted)]">20P </span>
                  <strong
                    className={
                      activeSector.rs20d >= 0 ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                    }
                  >
                    {signedPctVi(activeSector.rs20d, 1)}
                  </strong>
                </div>
              </div>
              {activeSector.topStocks.length > 0 && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="text-[var(--color-muted)]">Mã tiêu biểu:</span>
                  {activeSector.topStocks.map((st) => (
                    <Link
                      key={st.symbol}
                      to={`/stock/${encodeURIComponent(st.symbol)}`}
                      className="inline-flex items-center gap-1 rounded-[4px] bg-[var(--color-paper)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--color-ink)] hover:bg-[var(--color-soft)] transition-colors tabular-nums"
                    >
                      <span className="font-bold">{st.symbol}</span>
                      {st.changePct !== null && (
                        <span
                          className={
                            st.changePct > 0
                              ? "text-[var(--color-gain)]"
                              : st.changePct < 0
                                ? "text-[var(--color-loss)]"
                                : "text-[var(--color-muted)]"
                          }
                        >
                          {signedPctVi(st.changePct, 1)}
                        </span>
                      )}
                    </Link>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* TẦNG 2: 3 Institutional Quant Intelligence Pillars (4 / 4 / 4 Split — ZERO Boring Progress Bars!) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)]">
        {/* PILLAR 1 (4/12): MRAL 6-Factor Rank IC Diverging Lollipop Chart */}
        <section
          aria-label="Hiệu quả 6 nhân tố đầu tư trên sàn theo hệ thống MRAL"
          className="lg:col-span-4 min-w-0 px-5 py-4 flex flex-col justify-between gap-3"
        >
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-[13px] font-semibold text-[var(--color-ink)]">
                Nhân tố nào đang hiệu quả trên sàn?
              </h2>
              <span className="font-mono text-[10.5px] text-[var(--color-muted)] whitespace-nowrap">
                MRAL Rank IC
              </span>
            </div>
            <p className="mt-0.5 text-[11.5px] text-[var(--color-muted)]">
              Hệ thống tự đo tương quan giữa 6 tiêu chí chọn mã và tỷ suất sinh lời thực tế trên HOSE
            </p>

            {factorIc.hasData ? (
              <div className="mt-3">
                <svg
                  viewBox="0 0 360 166"
                  role="img"
                  aria-label="Biểu đồ lollipop đối xứng điểm Rank IC của 6 nhân tố đầu tư quanh trục 0"
                  className="h-[166px] w-full select-none overflow-visible"
                >
                  {(() => {
                    const leftLabelW = 132
                    const rightPad = 48
                    const plotW = 360 - leftLabelW - rightPad
                    const zeroX = leftLabelW + plotW * 0.35
                    const maxPos = Math.max(0.05, factorIc.maxAbsIc)
                    const scalePos = (plotW * 0.65) / maxPos
                    const scaleNeg = (plotW * 0.35) / Math.max(0.03, maxPos * 0.55)
                    const rowH = 24
                    return (
                      <g>
                        {/* Baseline 0.00 */}
                        <line
                          x1={zeroX}
                          y1={6}
                          x2={zeroX}
                          y2={6 + factorIc.items.length * rowH}
                          stroke="var(--color-line-strong)"
                          strokeWidth="1"
                        />
                        <text
                          x={zeroX}
                          y={162}
                          textAnchor="middle"
                          className="fill-[var(--color-muted)] font-mono text-[9px]"
                        >
                          0,00 (Trung tính)
                        </text>

                        {factorIc.items.map((item, idx) => {
                          const cy = 18 + idx * rowH
                          const pos = item.ic >= 0
                          const endX = pos
                            ? zeroX + item.ic * scalePos
                            : Math.max(leftLabelW + 6, zeroX + item.ic * scaleNeg)
                          const color = pos ? "#1F8A68" : "#B83B5E"
                          return (
                            <g key={item.key}>
                              <line
                                x1={leftLabelW}
                                y1={cy}
                                x2={360 - rightPad}
                                y2={cy}
                                stroke="var(--color-line)"
                                strokeOpacity="0.45"
                                strokeWidth="0.75"
                              />
                              <text
                                x={leftLabelW - 8}
                                y={cy + 3.5}
                                textAnchor="end"
                                className="fill-[var(--color-ink)] font-sans text-[11px]"
                              >
                                {item.label}
                              </text>
                              {/* Diverging Lollipop Stem + End Dot (NOT a progress bar!) */}
                              <line
                                x1={zeroX}
                                y1={cy}
                                x2={endX}
                                y2={cy}
                                stroke={color}
                                strokeWidth="2.25"
                                strokeLinecap="round"
                              />
                              <circle
                                cx={endX}
                                cy={cy}
                                r="4.5"
                                fill={color}
                                stroke="var(--color-surface)"
                                strokeWidth="1.5"
                              />
                              <text
                                x={pos ? endX + 8 : endX - 8}
                                y={cy + 3.5}
                                textAnchor={pos ? "start" : "end"}
                                className="fill-[var(--color-ink)] font-mono text-[10.5px] font-semibold"
                              >
                                {item.ic >= 0
                                  ? `+${fmtNumberVi(item.ic, 3)}`
                                  : `−${fmtNumberVi(Math.abs(item.ic), 3)}`}
                              </text>
                            </g>
                          )
                        })}
                      </g>
                    )
                  })()}
                </svg>
              </div>
            ) : (
              <div className="mt-4 py-8 text-center text-[12px] text-[var(--color-muted)]">
                Chưa có bản ghi tự hiệu chỉnh 6 nhân tố cho phiên này.
              </div>
            )}
          </div>

          {factorIc.summary && (
            <p className="pt-2.5 border-t border-[var(--color-line)]/80 text-[11.5px] leading-relaxed text-[var(--color-ink-2)]">
              {factorIc.summary}
            </p>
          )}
        </section>

        {/* PILLAR 2 (4/12): Diverging Ceiling vs Floor Spike Columns + VN30 Distortion & Leaders */}
        <section
          aria-label="Cấu trúc vi mô HOSE và đột biến trần sàn 15 phiên"
          className="lg:col-span-4 min-w-0 px-5 py-4 flex flex-col justify-between gap-3"
        >
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-[13px] font-semibold text-[var(--color-ink)]">
                Nhịp Trần / Sàn &amp; Cấu trúc VN30
              </h2>
              {focusedSpikePt && (
                <span className="font-mono text-[10.5px] tabular-nums whitespace-nowrap">
                  <span className="text-[var(--color-muted)]">{focusedSpikePt.shortDate}: </span>
                  <span className="font-semibold text-[var(--color-gain)]">
                    {focusedSpikePt.ceilingCount} trần
                  </span>
                  <span className="text-[var(--color-muted)]"> · </span>
                  <span className="font-semibold text-[var(--color-loss)]">
                    {focusedSpikePt.floorLockedCount} sàn
                  </span>
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11.5px] text-[var(--color-muted)]">
              So sánh sóng tăng trần (trên) và áp lực bán sàn kịch biên độ (dưới) qua {points.length} phiên
            </p>

            {/* Vertical Diverging Ceiling (+) vs Floor (-) Spike Chart */}
            {points.length > 0 && (
              <div className="mt-2.5">
                <svg
                  viewBox="0 0 360 112"
                  role="img"
                  aria-label="Biểu đồ cột đứng đối xứng số mã tăng trần và giảm sàn trên sàn HOSE"
                  onMouseLeave={() => setSpikeActiveIdx(null)}
                  className="h-[112px] w-full select-none overflow-visible"
                >
                  {(() => {
                    const padL = 24
                    const padR = 8
                    const topY = 12
                    const midY = 52
                    const botY = 96
                    const plotW = 360 - padL - padR
                    const colSlot = plotW / Math.max(1, points.length)
                    const barW = Math.min(12, Math.max(5, colSlot * 0.52))
                    const upScale = (midY - topY) / maxSpikeCount
                    const dnScale = (botY - midY) / maxSpikeCount

                    return (
                      <g>
                        <line x1={padL} y1={midY} x2={360 - padR} y2={midY} stroke="var(--color-line-strong)" strokeWidth="1" />
                        <text x={padL - 4} y={topY + 4} textAnchor="end" className="fill-[var(--color-muted)] font-mono text-[8.5px]">
                          +{maxSpikeCount}
                        </text>
                        <text x={padL - 4} y={midY + 3} textAnchor="end" className="fill-[var(--color-muted)] font-mono text-[8.5px]">
                          0
                        </text>
                        <text x={padL - 4} y={botY} textAnchor="end" className="fill-[var(--color-muted)] font-mono text-[8.5px]">
                          −{maxSpikeCount}
                        </text>

                        {points.map((pt, idx) => {
                          const cx = padL + idx * colSlot + colSlot / 2
                          const upH = pt.ceilingCount * upScale
                          const dnH = pt.floorLockedCount * dnScale
                          const active = spikeActiveIdx === idx || idx === points.length - 1
                          const isMaxFloor = pt.floorLockedCount >= 10

                          return (
                            <g
                              key={`sp-${pt.fullDate}`}
                              onMouseEnter={() => setSpikeActiveIdx(idx)}
                              className="cursor-crosshair"
                            >
                              <rect x={cx - colSlot / 2} y={topY} width={colSlot} height={botY - topY} fill="transparent" />
                              {upH > 0 && (
                                <rect
                                  x={cx - barW / 2}
                                  y={midY - upH}
                                  width={barW}
                                  height={Math.max(2, upH)}
                                  rx="2"
                                  fill="#1F8A68"
                                  fillOpacity={active ? 0.95 : 0.6}
                                />
                              )}
                              {dnH > 0 && (
                                <rect
                                  x={cx - barW / 2}
                                  y={midY}
                                  width={barW}
                                  height={Math.max(2, dnH)}
                                  rx="2"
                                  fill="#B83B5E"
                                  fillOpacity={active || isMaxFloor ? 0.95 : 0.55}
                                />
                              )}
                              {isMaxFloor && (
                                <text
                                  x={cx}
                                  y={midY + dnH + 10}
                                  textAnchor="middle"
                                  className="fill-[var(--color-loss)] font-mono text-[8.5px] font-semibold"
                                >
                                  −{pt.floorLockedCount}
                                </text>
                              )}
                            </g>
                          )
                        })}
                        <text x={padL} y={110} className="fill-[var(--color-muted)] font-mono text-[8.5px]">
                          {points[0].shortDate}
                        </text>
                        <text x={360 - padR} y={110} textAnchor="end" className="fill-[var(--color-muted)] font-mono text-[8.5px]">
                          {points[points.length - 1].shortDate}
                        </text>
                      </g>
                    )
                  })()}
                </svg>
              </div>
            )}

            {/* 3 Microstructure Risk Checks */}
            <div className="mt-2.5 grid grid-cols-3 divide-x divide-[var(--color-line)] border-t border-[var(--color-line)]/75 pt-2.5 text-[11px]">
              <div className="pr-2">
                <div className="text-[10px] text-[var(--color-muted)]">Độ lệch VN30</div>
                <div className="mt-0.5 font-semibold text-[var(--color-ink)]">
                  {micro.vn30Distorted ? "Kéo trụ" : "Cân bằng"}
                </div>
                {micro.vn30ConcentrationPct !== null && (
                  <div className="font-mono text-[10px] text-[var(--color-muted)] tabular-nums">
                    Top3: {fmtPctVi(micro.vn30ConcentrationPct, 0)}
                  </div>
                )}
              </div>
              <div className="px-2">
                <div className="text-[10px] text-[var(--color-muted)]">Tâm lý CSAD</div>
                <div className={`mt-0.5 font-semibold ${toneTextClass(micro.herdingTone)}`}>
                  {micro.herdingLabel.split(" ")[0]} {micro.herdingLabel.split(" ")[1] || ""}
                </div>
                {micro.csadScore !== null && (
                  <div className="font-mono text-[10px] text-[var(--color-muted)] tabular-nums">
                    CSAD {fmtNumberVi(micro.csadScore, 3)}
                  </div>
                )}
              </div>
              <div className="pl-2">
                <div className="text-[10px] text-[var(--color-muted)]">Nhiễu ATC</div>
                <div className="mt-0.5 font-semibold text-[var(--color-ink)]">
                  {micro.atcAnomaliesCount && micro.atcAnomaliesCount > 0
                    ? `${micro.atcAnomaliesCount} mã`
                    : "0 bất thường"}
                </div>
                <div className="text-[10px] text-[var(--color-muted)]">
                  {micro.isDerivativesExpiry ? "Đáo hạn PS" : "Phiên thường"}
                </div>
              </div>
            </div>
          </div>

          {micro.topContributors.length > 0 && (
            <div className="pt-2.5 border-t border-[var(--color-line)]/80 flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="text-[var(--color-muted)]">Trụ dẫn dắt VN30:</span>
              {micro.topContributors.map((c) => (
                <Link
                  key={c.ticker}
                  to={`/stock/${encodeURIComponent(c.ticker)}`}
                  className="inline-flex items-center gap-1 rounded-[4px] bg-[var(--color-paper)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--color-ink)] hover:bg-[var(--color-soft)] transition-colors tabular-nums"
                >
                  <span className="font-bold">{c.ticker}</span>
                  <span
                    className={
                      c.returnPct > 0
                        ? "text-[var(--color-gain)] font-medium"
                        : c.returnPct < 0
                          ? "text-[var(--color-loss)] font-medium"
                          : "text-[var(--color-muted)]"
                    }
                  >
                    {signedPctVi(c.returnPct, 1)}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </section>

        {/* PILLAR 3 (4/12): Architectural Step Funnel for Layer 0 Universe Safety Filter */}
        <section
          aria-label="Phễu sàng lọc an toàn Lớp 0 toàn sàn HOSE"
          className="lg:col-span-4 min-w-0 px-5 py-4 flex flex-col justify-between gap-3"
        >
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-[13px] font-semibold text-[var(--color-ink)]">
                Phễu Sàng lọc An toàn Toàn sàn (Lớp 0)
              </h2>
              <span className="font-mono text-[10.5px] text-[var(--color-mineral)] font-semibold tabular-nums">
                {fmtNumberVi(passedLayer0)} mã đạt
              </span>
            </div>
            <p className="mt-0.5 text-[11.5px] text-[var(--color-muted)]">
              Loại cổ phiếu thanh khoản thấp (&lt; 15 tỷ/phiên) và rủi ro báo cáo tài chính trước khi chấm điểm
            </p>

            {/* Symmetrical Trapezoid Architectural Funnel SVG (NO horizontal progress bars!) */}
            <div className="mt-3">
              <svg
                viewBox="0 0 360 156"
                role="img"
                aria-label={`Phễu lọc từ ${totalScanned ?? 0} mã xuống ${afterLiquidity} mã đủ thanh khoản và ${passedLayer0} mã đạt chuẩn BCTC`}
                className="h-[156px] w-full select-none"
              >
                {(() => {
                  const base = Math.max(1, totalScanned ?? passedLayer0 + exclusions.length)
                  const cx = 180
                  const maxW = 344
                  const w1 = maxW
                  const w2 = Math.max(256, Math.min(292, maxW * Math.sqrt(afterLiquidity / base) * 1.48))
                  const w3 = Math.max(204, Math.min(234, w2 * 0.81))
                  const w4 = w3 * 0.88
                  const stepH = 44
                  const gap = 5

                  const trap = (y: number, topW: number, botW: number) =>
                    `M ${(cx - topW / 2).toFixed(1)} ${y} L ${(cx + topW / 2).toFixed(1)} ${y} L ${(cx + botW / 2).toFixed(1)} ${y + stepH} L ${(cx - botW / 2).toFixed(1)} ${y + stepH} Z`

                  return (
                    <g>
                      {/* Stage 1: Whole HOSE Universe */}
                      <path d={trap(4, w1, w2)} fill="#2B6CB0" fillOpacity="0.14" />
                      <text x={cx} y={22} textAnchor="middle" className="fill-[var(--color-ink)] font-sans text-[11px] font-semibold">
                        Toàn sàn HOSE · {fmtNumberVi(totalScanned ?? base)} mã
                      </text>
                      <text x={cx} y={37} textAnchor="middle" className="fill-[var(--color-ink-2)] font-mono text-[9.5px]">
                        Loại {fmtNumberVi(liquidityRejected)} mã thanh khoản &lt; 15 tỷ/phiên
                      </text>

                      {/* Stage 2: Passed Liquidity */}
                      <path d={trap(4 + stepH + gap, w2, w3)} fill="#2B6CB0" fillOpacity="0.24" />
                      <text x={cx} y={22 + stepH + gap} textAnchor="middle" className="fill-[var(--color-ink)] font-sans text-[11px] font-semibold">
                        Đạt thanh khoản · {fmtNumberVi(afterLiquidity)} mã
                      </text>
                      <text x={cx} y={37 + stepH + gap} textAnchor="middle" className="fill-[var(--color-ink-2)] font-mono text-[9.5px]">
                        Loại {fmtNumberVi(otherRejected)} mã BCTC / M-Score
                      </text>

                      {/* Stage 3: Qualified Core Universe */}
                      <path d={trap(4 + (stepH + gap) * 2, w3, w4)} fill="#1F8A68" fillOpacity="0.22" />
                      <text x={cx} y={22 + (stepH + gap) * 2} textAnchor="middle" className="fill-[var(--color-gain)] font-sans text-[11.5px] font-bold">
                        {fmtNumberVi(passedLayer0)} mã vào vòng chấm điểm
                      </text>
                      <text x={cx} y={37 + (stepH + gap) * 2} textAnchor="middle" className="fill-[var(--color-ink-2)] font-mono text-[9.5px]">
                        {totalScanned ? `${fmtPctVi((passedLayer0 / totalScanned) * 100, 1)} toàn sàn` : "Chuẩn định lượng"}
                      </text>
                    </g>
                  )
                })()}
              </svg>
            </div>
          </div>

          <div className="pt-2.5 border-t border-[var(--color-line)]/80 flex items-center justify-between gap-2 text-[11.5px]">
            <span className="text-[var(--color-muted)]">
              Đã loại tổng cộng <strong className="font-mono text-[var(--color-ink)]">{fmtNumberVi(exclusions.length)}</strong> mã
            </span>
            {exclusions.length > 0 && (
              <button
                type="button"
                aria-expanded={showExclusions}
                onClick={() => setShowExclusions((v) => !v)}
                className="inline-flex items-center gap-1 font-medium text-[var(--color-mineral)] hover:underline whitespace-nowrap"
              >
                <span>{showExclusions ? "Ẩn bảng bị loại" : "Tra cứu mã bị loại"}</span>
                {showExclusions ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>
        </section>
      </div>

      {/* COLLAPSIBLE LAYER 0 EXCLUSION SCREENER TABLE */}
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
    </div>
  )
}
