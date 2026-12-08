"use client"

import React, { useMemo, useState } from "react"
import { ArrowUpDown, X } from "lucide-react"
import { Link } from "@/lib/router"
import { useTheme } from "@/lib/theme"
import { formatShortSectorName } from "@/lib/sector-weights"
import {
  buildSectorAttribution,
  computeLinearAxisBounds,
  computeSquarifiedTreemap,
  fmtNumberVi,
  fmtPctVi,
  fmtRatioVi,
  fmtVnd,
  resolvePortfolioSector,
  shortVnd,
  signedPctVi,
  signedVnd,
  type CharterComplianceReport,
  type ClosedStockTrade,
  type NormalizedOrder,
  type PersonalCharter,
} from "@/lib/portfolio-analytics"
import { buildTradeScatterPoints, type TradeScatterPoint } from "@/lib/war-room-analytics"
import type { PortfolioPosition } from "@/lib/use-portfolio"
import { PortfolioPnlCalendarHeatmap } from "./PortfolioPnlCalendarHeatmap"

export interface PortfolioPerformanceViewProps {
  positions: PortfolioPosition[]
  closedTrades: ClosedStockTrade[]
  orders: NormalizedOrder[]
  equityCurve: { date: string; value: number }[]
  asOfDate?: string
  openingCash: number | null
  filledOrdersCount: number
  totalGrossWinVnd: number
  totalCutLossVnd: number
  monthlyStats: {
    yearMonth: string
    label: string
    sessions: number
    endNav: number
    deltaVnd: number
    retPct: number
  }[]
  charter: PersonalCharter
  compliance: CharterComplianceReport
  researchTickers?: Set<string>
  selectedSector: string | null
  onSelectSector: (code: string | null) => void
  onSelectTradeForAudit: (trade: ClosedStockTrade) => void
  onOpenCharter: () => void
}

type ClosedSortKey = "sym" | "holdingDays" | "matchedQty" | "avgBuy" | "avgSell" | "retPct" | "pnlVnd"

interface PerfScatterLabelLayout {
  x: number
  y: number
  anchor: "start" | "middle" | "end"
  leader: boolean
}

function perfScatterBox(
  x: number,
  y: number,
  anchor: "start" | "middle" | "end",
  text: string
) {
  const w = Math.max(22, text.length * 6.2 + 2)
  const h = 11
  const x0 = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2
  return { x0, x1: x0 + w, y0: y - h + 2, y1: y + 2 }
}

function perfBoxesOverlap(
  a: { x0: number; x1: number; y0: number; y1: number },
  b: { x0: number; x1: number; y0: number; y1: number },
  padX = 4,
  padY = 3
): boolean {
  return !(
    a.x1 + padX < b.x0 ||
    b.x1 + padX < a.x0 ||
    a.y1 + padY < b.y0 ||
    b.y1 + padY < a.y0
  )
}

function perfBoxHitsCircle(
  box: { x0: number; x1: number; y0: number; y1: number },
  cx: number,
  cy: number,
  r: number
): boolean {
  const nx = Math.max(box.x0, Math.min(cx, box.x1))
  const ny = Math.max(box.y0, Math.min(cy, box.y1))
  const dx = cx - nx
  const dy = cy - ny
  return dx * dx + dy * dy < r * r
}

// APCA/WCAG-verified diverging sector heat palette (Light Daylight + Dark Obsidian Slate)
function sectorHeatTone(
  retPct: number,
  isDark: boolean,
): {
  bg: string
  fg: string
  sub: string
  border: string
} {
  if (isDark) {
    if (retPct >= 8) {
      return { bg: "#0F5132", fg: "#ECFDF5", sub: "rgba(236,253,245,0.84)", border: "#198754" }
    }
    if (retPct >= 2.5) {
      return { bg: "#143D30", fg: "#A7F3D0", sub: "rgba(167,243,208,0.8)", border: "#1E604B" }
    }
    if (retPct > 0.05) {
      return { bg: "#122922", fg: "#6EE7B7", sub: "rgba(110,231,183,0.76)", border: "#1D4537" }
    }
    if (retPct <= -8) {
      return { bg: "#991B1B", fg: "#FEF2F2", sub: "rgba(254,242,242,0.84)", border: "#DC2626" }
    }
    if (retPct <= -2.5) {
      return { bg: "#4C171C", fg: "#FCA5A5", sub: "rgba(252,165,165,0.78)", border: "#7F1D1D" }
    }
    if (retPct < -0.05) {
      return { bg: "#2B161B", fg: "#FDA4AF", sub: "rgba(253,164,175,0.75)", border: "#4C1D24" }
    }
    return { bg: "#171D28", fg: "#9AA8B8", sub: "#768699", border: "#253042" }
  }
  if (retPct >= 8) {
    return {
      bg: "#1F6A4A",
      fg: "#FFFFFF",
      sub: "rgba(255,255,255,0.82)",
      border: "#165037",
    }
  }
  if (retPct >= 2.5) {
    return {
      bg: "#CBEAD8",
      fg: "#0F4229",
      sub: "rgba(15,66,41,0.74)",
      border: "#9FD4B6",
    }
  }
  if (retPct > 0.05) {
    return {
      bg: "#EBF6F0",
      fg: "#14532D",
      sub: "rgba(20,83,45,0.74)",
      border: "#C5E4D3",
    }
  }
  if (retPct <= -8) {
    return {
      bg: "#B8342C",
      fg: "#FFFFFF",
      sub: "rgba(255,255,255,0.84)",
      border: "#93241D",
    }
  }
  if (retPct <= -2.5) {
    return {
      bg: "#F9D3D0",
      fg: "#741616",
      sub: "rgba(116,22,22,0.76)",
      border: "#EEB0AB",
    }
  }
  if (retPct < -0.05) {
    return {
      bg: "#FDF0EF",
      fg: "#881C1C",
      sub: "rgba(136,28,28,0.74)",
      border: "#F3CECA",
    }
  }
  return {
    bg: "#F5F5F3",
    fg: "#3F3F46",
    sub: "#71717A",
    border: "#E4E4E7",
  }
}

function splitTileLabel(label: string, maxChars: number): string[] {
  if (label.length <= maxChars) return [label]
  const ampIdx = label.indexOf(" & ")
  if (ampIdx > 0 && ampIdx <= maxChars) {
    return [label.slice(0, ampIdx), `& ${label.slice(ampIdx + 3)}`]
  }
  const words = label.split(" ")
  if (words.length >= 2) {
    const mid = Math.ceil(words.length / 2)
    return [words.slice(0, mid).join(" "), words.slice(mid).join(" ")]
  }
  return [`${label.slice(0, Math.max(4, maxChars - 1))}…`]
}

export function PortfolioPerformanceView({
  positions,
  closedTrades,
  orders,
  equityCurve,
  asOfDate,
  openingCash,
  filledOrdersCount,
  totalGrossWinVnd,
  totalCutLossVnd,
  monthlyStats,
  charter,
  compliance,
  researchTickers,
  selectedSector,
  onSelectSector,
  onSelectTradeForAudit,
  onOpenCharter,
}: PortfolioPerformanceViewProps) {
  const { isDark } = useTheme()
  const [sectorScope, setSectorScope] = useState<"all" | "open">("all")
  const [showSectorTable, setShowSectorTable] = useState(false)
  const [hoveredSectorCode, setHoveredSectorCode] = useState<string | null>(null)
  const [activeCalendarMonth, setActiveCalendarMonth] = useState<string | null>(null)
  const [hoveredMonthYm, setHoveredMonthYm] = useState<string | null>(null)
  const [hoveredScatterKey, setHoveredScatterKey] = useState<string | null>(null)
  const [showScatterTable, setShowScatterTable] = useState(false)
  const [sortKey, setSortKey] = useState<ClosedSortKey>("pnlVnd")
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc")

  const sectors = useMemo(
    () =>
      buildSectorAttribution(positions, closedTrades, sectorScope).sort(
        (a, b) => b.weightPct - a.weightPct
      ),
    [positions, closedTrades, sectorScope]
  )

  const treemapRects = useMemo(
    () =>
      computeSquarifiedTreemap(
        sectors.map((s) => ({ item: s, weight: Math.max(0.5, s.weightPct) })),
        540,
        256
      ),
    [sectors]
  )

  const activeSectorTile = useMemo(() => {
    if (sectors.length === 0) return null
    if (hoveredSectorCode) {
      const hit = sectors.find((s) => s.sectorCode === hoveredSectorCode)
      if (hit) return hit
    }
    if (selectedSector) {
      const hit = sectors.find((s) => s.sectorCode === selectedSector)
      if (hit) return hit
    }
    return sectors.toSorted((a, b) => b.pnlVnd - a.pnlVnd)[0] ?? sectors[0]
  }, [sectors, hoveredSectorCode, selectedSector])

  const sectorHighlights = useMemo(() => {
    if (sectors.length === 0) return null
    const byPnl = sectors.toSorted((a, b) => b.pnlVnd - a.pnlVnd)
    const leader = byPnl[0]
    const laggard = byPnl[byPnl.length - 1]
    const top2Weight = sectors.slice(0, 2).reduce((sum, s) => sum + s.weightPct, 0)
    return {
      leader,
      laggard: laggard && laggard.pnlVnd < 0 ? laggard : null,
      top2Weight,
    }
  }, [sectors])

  const winningTrades = useMemo(() => closedTrades.filter((t) => t.pnlVnd > 0), [closedTrades])
  const losingTrades = useMemo(() => closedTrades.filter((t) => t.pnlVnd < 0), [closedTrades])
  const winRatePct = closedTrades.length > 0 ? (winningTrades.length / closedTrades.length) * 100 : null
  const avgWinVnd = winningTrades.length > 0 ? Math.round(totalGrossWinVnd / winningTrades.length) : null
  const avgLossVnd =
    losingTrades.length > 0 ? Math.round(Math.abs(totalCutLossVnd) / losingTrades.length) : null
  const payoffRatio = avgWinVnd && avgLossVnd && avgLossVnd > 0 ? avgWinVnd / avgLossVnd : null
  const profitFactor =
    totalCutLossVnd < 0 ? totalGrossWinVnd / Math.abs(totalCutLossVnd) : null

  const filteredClosed = useMemo(() => {
    const base = selectedSector
      ? closedTrades.filter((t) => t.sectorCode === selectedSector)
      : closedTrades
    const sorted = base.toSorted((a, b) => {
      const mul = sortDir === "asc" ? 1 : -1
      if (sortKey === "sym") return a.sym.localeCompare(b.sym) * mul
      const av = (a[sortKey] ?? 0) as number
      const bv = (b[sortKey] ?? 0) as number
      return (av - bv) * mul
    })
    return sorted
  }, [closedTrades, selectedSector, sortKey, sortDir])

  const toggleSort = (nextKey: ClosedSortKey) => {
    if (sortKey === nextKey) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"))
    } else {
      setSortKey(nextKey)
      setSortDir(nextKey === "sym" ? "asc" : "desc")
    }
  }

  // Honest Linear Scatter Plot geometry (closed trades + live open positions, collision-free labels)
  const scatterTrades = useMemo(
    () => closedTrades.filter((t) => t.holdingDays !== null),
    [closedTrades]
  )

  const closedBySym = useMemo(() => {
    const map = new Map<string, ClosedStockTrade>()
    for (const c of closedTrades) map.set(c.sym.toUpperCase(), c)
    return map
  }, [closedTrades])

  const referenceDate =
    asOfDate || equityCurve[equityCurve.length - 1]?.date || ""

  const allScatterPoints = useMemo<TradeScatterPoint[]>(
    () =>
      buildTradeScatterPoints({
        positions,
        closedTrades,
        normalizedOrders: orders,
        referenceDate,
        resolveSectorLabel: (sym, raw) => resolvePortfolioSector(sym, raw).label,
      }),
    [positions, closedTrades, orders, referenceDate]
  )

  const W = 540
  const H = 248
  const padL = 46
  const padR = 22
  const padT = 22
  const padB = 28
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const maxDays = useMemo(() => {
    if (allScatterPoints.length === 0) return 30
    const rawMax = Math.max(...allScatterPoints.map((t) => t.holdingDays))
    return Math.max(28, Math.ceil((rawMax + 3) / 5) * 5)
  }, [allScatterPoints])

  const retBounds = useMemo(() => {
    const vals =
      allScatterPoints.length > 0 ? [0, ...allScatterPoints.map((t) => t.retPct)] : [-5, 0, 10]
    return computeLinearAxisBounds(vals, 8)
  }, [allScatterPoints])

  const maxCapital = useMemo(
    () => Math.max(1, ...allScatterPoints.map((t) => t.capitalVnd)),
    [allScatterPoints]
  )

  const xDay = (d: number) => padL + (Math.max(0, Math.min(maxDays, d)) / Math.max(1, maxDays)) * plotW
  const yRet = (r: number) =>
    padT + plotH - ((r - retBounds.min) / Math.max(0.1, retBounds.max - retBounds.min)) * plotH
  const zeroY = yRet(0)
  const tPlusX = xDay(7)
  const swingX = xDay(21)

  const avgDays = useMemo(() => {
    if (scatterTrades.length === 0) return null
    const sum = scatterTrades.reduce((s, t) => s + (t.holdingDays ?? 0), 0)
    return Math.round(sum / scatterTrades.length)
  }, [scatterTrades])

  const activeScatterPoint =
    allScatterPoints.find((t) => t.key === hoveredScatterKey) ??
    allScatterPoints.toSorted((a, b) => b.retPct - a.retPct)[0] ??
    null

  const focusedMonthStat = useMemo(() => {
    if (monthlyStats.length === 0) return null
    if (hoveredMonthYm) {
      const m = monthlyStats.find((x) => x.yearMonth === hoveredMonthYm)
      if (m) return m
    }
    if (activeCalendarMonth) {
      const m = monthlyStats.find((x) => x.yearMonth === activeCalendarMonth)
      if (m) return m
    }
    return monthlyStats[monthlyStats.length - 1] ?? null
  }, [monthlyStats, hoveredMonthYm, activeCalendarMonth])

  const horizonRegimes = useMemo(() => {
    const defs = [
      {
        id: "T_PLUS" as const,
        label: "Ngắn hạn T+",
        range: "≤ 7 ngày",
        match: (d: number) => d <= 7,
      },
      {
        id: "SWING" as const,
        label: "Swing",
        range: "8–21 ngày",
        match: (d: number) => d >= 8 && d <= 21,
      },
      {
        id: "POSITION" as const,
        label: "Xu hướng",
        range: "> 21 ngày",
        match: (d: number) => d > 21,
      },
    ]
    return defs.map((def) => {
      const items = scatterTrades.filter((t) => t.holdingDays !== null && def.match(t.holdingDays))
      const wins = items.filter((t) => t.pnlVnd > 0).length
      const pnlVnd = items.reduce((sum, t) => sum + t.pnlVnd, 0)
      const avgRetPct =
        items.length > 0 ? items.reduce((sum, t) => sum + t.retPct, 0) / items.length : null
      const topTrade =
        items.length > 0
          ? items.toSorted((a, b) => Math.abs(b.pnlVnd) - Math.abs(a.pnlVnd))[0]
          : null
      return {
        ...def,
        count: items.length,
        wins,
        pnlVnd,
        avgRetPct,
        topSym: topTrade?.sym ?? null,
      }
    })
  }, [scatterTrades])

  return (
    <div className="w-full min-w-0 divide-y divide-[var(--color-line)] bg-[var(--color-surface)]">
      {/* 1. Flat Hairline Summary Strip + Monthly Performance */}
      <div className="grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x divide-[var(--color-line)]">
        {/* Left: 5 Realized KPIs */}
        <div className="xl:col-span-7 px-5 py-4">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-[13.5px] font-semibold text-[var(--color-ink)]">
              Hiệu quả thương vụ đã tất toán
            </h2>
            <span className="font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
              {closedTrades.length} mã · {filledOrdersCount} lệnh khớp
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[var(--color-line)]">
            <div className="py-1 sm:pr-3">
              <div className="text-[11px] text-[var(--color-muted)]">Tỷ lệ thắng</div>
              <div className="mt-0.5 text-[18px] font-semibold tracking-tight text-[var(--color-ink)]">
                {winRatePct !== null ? fmtPctVi(winRatePct, 1) : "—"}
              </div>
              <div className="font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
                {winningTrades.length}/{closedTrades.length} mã có lãi
              </div>
            </div>

            <div className="py-1 sm:px-3">
              <div className="text-[11px] text-[var(--color-muted)]">Lãi TB / mã</div>
              <div className="mt-0.5 font-mono text-[15px] font-semibold text-[var(--color-gain)] tabular-nums">
                {avgWinVnd !== null ? shortVnd(avgWinVnd, true) : "—"}
              </div>
              <div className="font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
                Tổng {shortVnd(totalGrossWinVnd, true)}
              </div>
            </div>

            <div className="py-1 sm:px-3">
              <div className="text-[11px] text-[var(--color-muted)]">Lỗ TB / mã</div>
              <div className="mt-0.5 font-mono text-[15px] font-semibold text-[var(--color-loss)] tabular-nums">
                {avgLossVnd !== null ? shortVnd(-avgLossVnd, true) : "0 ₫"}
              </div>
              <div className="font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
                Tổng {shortVnd(totalCutLossVnd, true)}
              </div>
            </div>

            <div
              className="py-1 sm:px-3"
              title="Tỷ lệ giữa mức lãi trung bình của mã thắng và mức lỗ trung bình của mã cắt lỗ"
            >
              <div className="text-[11px] text-[var(--color-muted)]">Lãi / Lỗ TB</div>
              <div className="mt-0.5 font-mono text-[15px] font-semibold text-[var(--color-ink)] tabular-nums">
                {payoffRatio !== null ? fmtRatioVi(payoffRatio, 1) : "—"}
              </div>
              <div className="text-[11px] text-[var(--color-muted)]">
                {payoffRatio !== null ? "Biên độ thắng/lỗ" : "Chưa có mã lỗ"}
              </div>
            </div>

            <div
              className="py-1 sm:pl-3"
              title="Hệ số lợi nhuận (Profit Factor) = Tổng lãi gộp / Tổng lỗ gộp. Trên 1,5× cho thấy lợi thế bền vững."
            >
              <div className="text-[11px] text-[var(--color-muted)]">Hệ số lợi nhuận</div>
              <div className="mt-0.5 font-mono text-[15px] font-semibold text-[var(--color-ink)] tabular-nums">
                {profitFactor !== null ? fmtRatioVi(profitFactor, 1) : "—"}
              </div>
              <div className="text-[11px] text-[var(--color-muted)]">Tổng lãi / Tổng lỗ</div>
            </div>
          </div>
        </div>

        {/* Right: Interactive Vertical Diverging Monthly Return Columns (Click jumps P&L Calendar) */}
        <div className="xl:col-span-5 min-w-0 px-5 py-4">
          <div className="flex items-baseline justify-between gap-2 mb-1.5">
            <h2 className="text-[13.5px] font-semibold text-[var(--color-ink)]">
              Biến động theo tháng
            </h2>
            {focusedMonthStat && (
              <span className="font-mono text-[11px] tabular-nums whitespace-nowrap">
                <span className="text-[var(--color-muted)]">
                  {focusedMonthStat.label.replace("Tháng ", "T")}:{" "}
                </span>
                <strong
                  className={
                    focusedMonthStat.retPct > 0
                      ? "text-[var(--color-gain)]"
                      : focusedMonthStat.retPct < 0
                        ? "text-[var(--color-loss)]"
                        : "text-[var(--color-ink)]"
                  }
                >
                  {signedPctVi(focusedMonthStat.retPct, 2)} ({shortVnd(focusedMonthStat.deltaVnd, true)})
                </strong>
                <span className="text-[var(--color-muted)]"> · {focusedMonthStat.sessions}P</span>
              </span>
            )}
          </div>

          {monthlyStats.length > 0 ? (
            <svg
              viewBox="0 0 380 112"
              role="img"
              aria-label="Biểu đồ cột đứng đối xứng lợi nhuận từng tháng quanh trục 0 phần trăm; bấm vào tháng để xem lịch chi tiết"
              onMouseLeave={() => setHoveredMonthYm(null)}
              className="h-[112px] w-full select-none overflow-visible"
            >
              {(() => {
                const visibleMonths = monthlyStats.slice(-6)
                const maxPos = Math.max(1.5, ...visibleMonths.map((m) => Math.max(0, m.retPct)))
                const maxNeg = Math.max(1.0, ...visibleMonths.map((m) => Math.max(0, -m.retPct)))
                const topPad = 18
                const botPad = 34
                const plotHMonth = 112 - topPad - botPad
                const zeroYMonth = topPad + (maxPos / (maxPos + maxNeg)) * plotHMonth
                const padLMonth = 10
                const padRMonth = 10
                const colSlot = (380 - padLMonth - padRMonth) / Math.max(1, visibleMonths.length)
                const barW = Math.min(26, Math.max(14, colSlot * 0.42))

                return (
                  <g>
                    <line
                      x1={padLMonth}
                      y1={zeroYMonth}
                      x2={380 - padRMonth}
                      y2={zeroYMonth}
                      stroke="var(--color-line-strong)"
                      strokeWidth="1"
                    />
                    {visibleMonths.map((m, idx) => {
                      const cx = padLMonth + idx * colSlot + colSlot / 2
                      const isPos = m.retPct >= 0
                      const h = isPos
                        ? Math.max(3, (m.retPct / maxPos) * (zeroYMonth - topPad))
                        : Math.max(3, (Math.abs(m.retPct) / maxNeg) * (topPad + plotHMonth - zeroYMonth))
                      const fill = isPos ? "#1F8A68" : "#B83B5E"
                      const isSelected = activeCalendarMonth === m.yearMonth
                      const isHovered = hoveredMonthYm === m.yearMonth
                      const d = isPos
                        ? `M ${(cx - barW / 2).toFixed(1)} ${zeroYMonth.toFixed(1)} L ${(cx - barW / 2).toFixed(1)} ${(zeroYMonth - h + 4).toFixed(1)} Q ${(cx - barW / 2).toFixed(1)} ${(zeroYMonth - h).toFixed(1)} ${(cx - barW / 2 + 4).toFixed(1)} ${(zeroYMonth - h).toFixed(1)} L ${(cx + barW / 2 - 4).toFixed(1)} ${(zeroYMonth - h).toFixed(1)} Q ${(cx + barW / 2).toFixed(1)} ${(zeroYMonth - h).toFixed(1)} ${(cx + barW / 2).toFixed(1)} ${(zeroYMonth - h + 4).toFixed(1)} L ${(cx + barW / 2).toFixed(1)} ${zeroYMonth.toFixed(1)} Z`
                        : `M ${(cx - barW / 2).toFixed(1)} ${zeroYMonth.toFixed(1)} L ${(cx - barW / 2).toFixed(1)} ${(zeroYMonth + h - 4).toFixed(1)} Q ${(cx - barW / 2).toFixed(1)} ${(zeroYMonth + h).toFixed(1)} ${(cx - barW / 2 + 4).toFixed(1)} ${(zeroYMonth + h).toFixed(1)} L ${(cx + barW / 2 - 4).toFixed(1)} ${(zeroYMonth + h).toFixed(1)} Q ${(cx + barW / 2).toFixed(1)} ${(zeroYMonth + h).toFixed(1)} ${(cx + barW / 2).toFixed(1)} ${(zeroYMonth + h - 4).toFixed(1)} L ${(cx + barW / 2).toFixed(1)} ${zeroYMonth.toFixed(1)} Z`

                      return (
                        <g
                          key={m.yearMonth}
                          role="button"
                          tabIndex={0}
                          aria-label={`${m.label}: ${signedPctVi(m.retPct, 2)}, ${shortVnd(m.deltaVnd, true)}, ${m.sessions} phiên — bấm để xem lịch`}
                          onMouseEnter={() => setHoveredMonthYm(m.yearMonth)}
                          onFocus={() => setHoveredMonthYm(m.yearMonth)}
                          onClick={() => setActiveCalendarMonth(m.yearMonth)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault()
                              setActiveCalendarMonth(m.yearMonth)
                            }
                          }}
                          className="cursor-pointer focus:outline-none"
                        >
                          {(isSelected || isHovered) && (
                            <rect
                              x={cx - colSlot / 2 + 3}
                              y={2}
                              width={Math.max(12, colSlot - 6)}
                              height={108}
                              rx="5"
                              fill="var(--color-paper)"
                              stroke={isSelected ? "var(--color-line-strong)" : "none"}
                              strokeWidth="0.9"
                            />
                          )}
                          <rect
                            x={cx - colSlot / 2}
                            y={0}
                            width={colSlot}
                            height={112}
                            fill="transparent"
                          />
                          <path
                            d={d}
                            fill={fill}
                            fillOpacity={isSelected || isHovered ? 1 : 0.78}
                          />
                          <text
                            x={cx}
                            y={isPos ? zeroYMonth - h - 5 : zeroYMonth + h + 11}
                            textAnchor="middle"
                            className="fill-[var(--color-ink)] font-mono text-[9.5px] font-semibold"
                          >
                            {signedPctVi(m.retPct, 1)}
                          </text>
                          <text
                            x={cx}
                            y={106}
                            textAnchor="middle"
                            className={`font-mono text-[9px] ${
                              isSelected
                                ? "fill-[var(--color-ink)] font-semibold"
                                : "fill-[var(--color-muted)]"
                            }`}
                          >
                            {m.label.replace("Tháng ", "T")}
                          </text>
                        </g>
                      )
                    })}
                  </g>
                )
              })()}
            </svg>
          ) : (
            <p className="text-[12px] text-[var(--color-muted)]">
              Chưa đủ dữ liệu lịch sử NAV theo tháng.
            </p>
          )}
        </div>
      </div>

      {/* 1.5. Trading P&L Calendar & Multi-Month Session Heatmap */}
      <PortfolioPnlCalendarHeatmap
        equityCurve={equityCurve}
        openingCash={openingCash}
        orders={orders}
        closedTrades={closedTrades}
        activeMonth={activeCalendarMonth}
        onActiveMonthChange={setActiveCalendarMonth}
        onSelectTradeForAudit={onSelectTradeForAudit}
      />

      {/* 2. Analytical Split: Interactive Sector Treemap (Left) + Honest Linear Horizon Scatter (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)]">
        {/* LEFT 6/12: Interactive Squarified Capital-Weight × P&L Sector Treemap (Aligned 1:1 with Scatter) */}
        <section aria-label="Phân bổ và hiệu quả theo ngành" className="lg:col-span-6 min-w-0 px-5 py-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[13.5px] font-semibold text-[var(--color-ink)]">
                Bản đồ Phân bổ &amp; Hiệu quả Ngành
              </h2>

              <div className="flex items-center gap-1.5 shrink-0">
                <div className="inline-flex items-center gap-0.5 rounded-[6px] bg-[var(--color-paper)] p-0.5 text-[11px]">
                  <button
                    type="button"
                    aria-pressed={sectorScope === "all"}
                    onClick={() => setSectorScope("all")}
                    className={`rounded-[5px] px-2 py-0.5 font-medium transition-colors whitespace-nowrap ${
                      sectorScope === "all"
                        ? "bg-[var(--color-surface)] text-[var(--color-ink)] shadow-2xs ring-1 ring-black/[0.06]"
                        : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                    }`}
                  >
                    Lũy kế
                  </button>
                  <button
                    type="button"
                    aria-pressed={sectorScope === "open"}
                    onClick={() => setSectorScope("open")}
                    className={`rounded-[5px] px-2 py-0.5 font-medium transition-colors whitespace-nowrap ${
                      sectorScope === "open"
                        ? "bg-[var(--color-surface)] text-[var(--color-ink)] shadow-2xs ring-1 ring-black/[0.06]"
                        : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                    }`}
                  >
                    Đang giữ ({positions.length})
                  </button>
                </div>
                {sectors.length > 0 && (
                  <button
                    type="button"
                    aria-pressed={showSectorTable}
                    onClick={() => setShowSectorTable((v) => !v)}
                    className={`h-6.5 rounded-[5px] px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
                      showSectorTable
                        ? "bg-[var(--color-soft)] text-[var(--color-ink)]"
                        : "text-[var(--color-muted)] hover:bg-[var(--color-soft)]/70 hover:text-[var(--color-ink)]"
                    }`}
                  >
                    {showSectorTable ? "Bản đồ" : "Bảng"}
                  </button>
                )}
              </div>
            </div>

            <p className="mt-0.5 truncate text-[11.5px] leading-[16px] text-[var(--color-muted)]">
              {sectorScope === "all"
                ? "Diện tích: tỷ trọng vốn · Màu: tỷ suất sinh lời · Bấm vào ô ngành để lọc bảng dưới"
                : "Phân bổ vốn và lãi/lỗ tạm tính của các ngành đang nắm giữ · Bấm để lọc bảng dưới"}
            </p>

            {/* Matched Single-Line Readout Strip (Aligned Horizontally with Scatter Readout) */}
            {activeSectorTile && (
              <div
                aria-live="polite"
                className="mt-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11.5px] font-mono tabular-nums"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <strong className="font-sans text-[var(--color-ink)] truncate">
                    {activeSectorTile.sectorLabel}
                  </strong>
                  <span className="text-[var(--color-muted)] truncate">
                    {activeSectorTile.symbols.join(", ")} · {fmtPctVi(activeSectorTile.weightPct, 1)} vốn · Thắng{" "}
                    {activeSectorTile.winCount}/{activeSectorTile.totalCount}
                  </span>
                </div>
                <div
                  className={`font-semibold whitespace-nowrap ${
                    activeSectorTile.pnlVnd > 0
                      ? "text-[var(--color-gain)]"
                      : activeSectorTile.pnlVnd < 0
                        ? "text-[var(--color-loss)]"
                        : "text-[var(--color-ink)]"
                  }`}
                >
                  {shortVnd(activeSectorTile.pnlVnd, true)} ({signedPctVi(activeSectorTile.retPct, 1)})
                </div>
              </div>
            )}

            {sectors.length === 0 ? (
              <div className="mt-4 py-16 text-center text-[12px] text-[var(--color-muted)]">
                Chưa có dữ liệu phân bổ ngành cho phạm vi này.
              </div>
            ) : showSectorTable ? (
              <div className="mt-2.5 h-[256px] overflow-auto border-y border-[var(--color-line)]">
                <table className="w-full text-left font-mono text-[11.5px] tabular-nums">
                  <thead className="sticky top-0 bg-[var(--color-surface)] shadow-[inset_0_-1px_0_var(--color-line)]">
                    <tr className="text-[10px] uppercase tracking-[0.06em] text-[var(--color-muted)]">
                      <th className="py-1.5 pr-2 font-medium">Nhóm ngành</th>
                      <th className="px-2 py-1.5 text-right font-medium">Tỷ trọng</th>
                      <th className="px-2 py-1.5 text-right font-medium">Thắng</th>
                      <th className="px-2 py-1.5 text-right font-medium">Tỷ suất</th>
                      <th className="py-1.5 pl-2 text-right font-medium">Lãi / Lỗ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-line)]/55">
                    {sectors.map((sec) => {
                      const isSelected = selectedSector === sec.sectorCode
                      return (
                        <tr
                          key={sec.sectorCode}
                          onClick={() => onSelectSector(isSelected ? null : sec.sectorCode)}
                          className={`cursor-pointer ${
                            isSelected ? "bg-[var(--color-soft)]" : "hover:bg-[var(--color-paper)]/70"
                          }`}
                        >
                          <td className="py-1.5 pr-2 font-sans font-medium text-[var(--color-ink)]">
                            {sec.sectorLabel}{" "}
                            <span className="font-mono text-[10.5px] text-[var(--color-muted)]">
                              ({sec.symbols.join(", ")})
                            </span>
                          </td>
                          <td className="px-2 py-1.5 text-right text-[var(--color-ink-2)]">
                            {fmtPctVi(sec.weightPct, 1)}
                          </td>
                          <td className="px-2 py-1.5 text-right text-[var(--color-muted)]">
                            {sec.winCount}/{sec.totalCount}
                          </td>
                          <td
                            className={`px-2 py-1.5 text-right font-medium ${
                              sec.retPct >= 0 ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                            }`}
                          >
                            {signedPctVi(sec.retPct, 1)}
                          </td>
                          <td
                            className={`py-1.5 pl-2 text-right font-semibold ${
                              sec.pnlVnd >= 0 ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                            }`}
                          >
                            {shortVnd(sec.pnlVnd, true)}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="mt-2">
                <svg
                  viewBox="0 0 540 256"
                  role="img"
                  aria-label="Bản đồ nhiệt Treemap phân bổ tỷ trọng vốn theo diện tích và hiệu quả lãi lỗ theo màu sắc của các nhóm ngành"
                  onMouseLeave={() => setHoveredSectorCode(null)}
                  className="h-[256px] w-full select-none"
                >
                  <defs>
                    {treemapRects.map(({ item, x, y, w, h }) => {
                      const inset = 2
                      const tx = x + inset
                      const ty = y + inset
                      const tw = Math.max(0, w - inset * 2)
                      const th = Math.max(0, h - inset * 2)
                      return (
                        <clipPath key={`clip-${item.sectorCode}`} id={`sec-tile-${item.sectorCode}`}>
                          <rect x={tx} y={ty} width={tw} height={th} rx="6" />
                        </clipPath>
                      )
                    })}
                  </defs>

                  {treemapRects.map(({ item: sec, x, y, w, h }) => {
                    const inset = 2
                    const tx = x + inset
                    const ty = y + inset
                    const tw = Math.max(0, w - inset * 2)
                    const th = Math.max(0, h - inset * 2)
                    const isSelected = selectedSector === sec.sectorCode
                    const isHovered = hoveredSectorCode === sec.sectorCode
                    const isDimmed = Boolean(selectedSector) && !isSelected
                    const isFav = charter.favoriteSectors.includes(sec.sectorCode)
                    const tone = sectorHeatTone(sec.retPct, isDark)
                    const isWide = tw >= 145
                    const isTallEnough = th >= 82
                    const isCompact = tw >= 76 && th >= 64
                    const titleLines = splitTileLabel(sec.sectorLabel, isWide ? 22 : 12)

                    return (
                      <g
                        key={sec.sectorCode}
                        role="button"
                        tabIndex={0}
                        aria-pressed={isSelected}
                        aria-label={`${sec.sectorLabel} (${sec.symbols.join(", ")}): ${fmtPctVi(sec.weightPct, 1)} vốn, ${signedVnd(sec.pnlVnd)} (${signedPctVi(sec.retPct, 1)}), thắng ${sec.winCount}/${sec.totalCount}`}
                        onMouseEnter={() => setHoveredSectorCode(sec.sectorCode)}
                        onFocus={() => setHoveredSectorCode(sec.sectorCode)}
                        onClick={() => onSelectSector(isSelected ? null : sec.sectorCode)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault()
                            onSelectSector(isSelected ? null : sec.sectorCode)
                          }
                        }}
                        style={{ opacity: isDimmed ? 0.55 : 1 }}
                        className="cursor-pointer transition-opacity duration-150 focus:outline-none"
                      >
                        <rect
                          x={tx}
                          y={ty}
                          width={tw}
                          height={th}
                          rx="6"
                          fill={tone.bg}
                          stroke={isSelected ? "var(--color-ink)" : isHovered ? "var(--color-ink-2)" : tone.border}
                          strokeWidth={isSelected ? 2 : isHovered ? 1.4 : 0.9}
                        />

                        <g clipPath={`url(#sec-tile-${sec.sectorCode})`} className="pointer-events-none">
                          {isWide && isTallEnough ? (
                            <>
                              {/* Large Tile: Rich 2-Corner Layout */}
                              <text
                                x={tx + 10}
                                y={ty + 19}
                                fill={tone.fg}
                                className="font-sans text-[12px] font-semibold"
                              >
                                {sec.sectorLabel}
                              </text>
                              <text
                                x={tx + tw - 10}
                                y={ty + 19}
                                textAnchor="end"
                                fill={tone.fg}
                                className="font-mono text-[11px] font-semibold"
                              >
                                {fmtPctVi(sec.weightPct, 1)}
                              </text>
                              <text
                                x={tx + 10}
                                y={ty + 34}
                                fill={tone.sub}
                                className="font-mono text-[10px]"
                              >
                                {sec.symbols.join(", ")}
                                {isFav ? " · Trọng tâm" : ""}
                              </text>
                              <text
                                x={tx + 10}
                                y={ty + th - 11}
                                fill={tone.fg}
                                className="font-mono text-[11.5px] font-bold"
                              >
                                {shortVnd(sec.pnlVnd, true)} ({signedPctVi(sec.retPct, 1)})
                              </text>
                              {tw >= 175 && (
                                <text
                                  x={tx + tw - 10}
                                  y={ty + th - 11}
                                  textAnchor="end"
                                  fill={tone.sub}
                                  className="font-mono text-[10px]"
                                >
                                  Thắng {sec.winCount}/{sec.totalCount}
                                </text>
                              )}
                            </>
                          ) : isCompact ? (
                            <>
                              {/* Medium/Narrow Vertical Tile: Clean Vertical Stack */}
                              {titleLines.slice(0, 2).map((line, lIdx) => (
                                <text
                                  key={lIdx}
                                  x={tx + 8}
                                  y={ty + 17 + lIdx * 13}
                                  fill={tone.fg}
                                  className="font-sans text-[10.5px] font-semibold"
                                >
                                  {line}
                                </text>
                              ))}
                              {th >= 92 && (
                                <text
                                  x={tx + 8}
                                  y={ty + 17 + Math.min(2, titleLines.length) * 13 + 2}
                                  fill={tone.sub}
                                  className="font-mono text-[9.5px]"
                                >
                                  {sec.symbols.join(", ")}
                                </text>
                              )}
                              <text
                                x={tx + 8}
                                y={ty + th - 23}
                                fill={tone.fg}
                                className="font-mono text-[10.5px] font-bold"
                              >
                                {shortVnd(sec.pnlVnd, true)}
                              </text>
                              <text
                                x={tx + 8}
                                y={ty + th - 10}
                                fill={tone.sub}
                                className="font-mono text-[9.5px]"
                              >
                                {signedPctVi(sec.retPct, 1)} · {fmtPctVi(sec.weightPct, 1)}
                              </text>
                            </>
                          ) : (
                            /* Small Tile: Ultra-Compact Ticker + Return */
                            <>
                              <text
                                x={tx + tw / 2}
                                y={ty + th / 2 - 2}
                                textAnchor="middle"
                                fill={tone.fg}
                                className="font-mono text-[10px] font-bold"
                              >
                                {sec.symbols[0] || sec.sectorLabel.slice(0, 8)}
                              </text>
                              <text
                                x={tx + tw / 2}
                                y={ty + th / 2 + 11}
                                textAnchor="middle"
                                fill={tone.sub}
                                className="font-mono text-[9px]"
                              >
                                {signedPctVi(sec.retPct, 1)}
                              </text>
                            </>
                          )}
                        </g>
                      </g>
                    )
                  })}
                </svg>
              </div>
            )}

            {/* 3-Column Sector Attribution Summary Strip (Matches Right 3-Regime Strip 1:1!) */}
            {sectorHighlights && (
              <div className="mt-2.5 pt-2.5 border-t border-[var(--color-line)]/70 grid grid-cols-3 divide-x divide-[var(--color-line)]">
                <button
                  type="button"
                  onClick={() =>
                    onSelectSector(
                      selectedSector === sectorHighlights.leader.sectorCode
                        ? null
                        : sectorHighlights.leader.sectorCode
                    )
                  }
                  className="pr-2.5 text-left rounded-[4px] hover:bg-[var(--color-paper)]/55 transition-colors cursor-pointer"
                >
                  <div className="text-[11px] font-medium text-[var(--color-ink)] truncate">
                    Đóng góp lớn nhất
                  </div>
                  <div
                    className={`mt-0.5 font-mono text-[12.5px] font-semibold tabular-nums whitespace-nowrap ${
                      sectorHighlights.leader.pnlVnd >= 0
                        ? "text-[var(--color-gain)]"
                        : "text-[var(--color-loss)]"
                    }`}
                  >
                    {shortVnd(sectorHighlights.leader.pnlVnd, true)}
                  </div>
                  <div className="font-sans text-[10px] text-[var(--color-muted)] truncate">
                    {sectorHighlights.leader.sectorLabel} ({signedPctVi(sectorHighlights.leader.retPct, 1)})
                  </div>
                </button>

                <button
                  type="button"
                  disabled={!sectorHighlights.laggard}
                  onClick={() =>
                    sectorHighlights.laggard &&
                    onSelectSector(
                      selectedSector === sectorHighlights.laggard.sectorCode
                        ? null
                        : sectorHighlights.laggard.sectorCode
                    )
                  }
                  className={`px-2.5 text-left rounded-[4px] transition-colors ${
                    sectorHighlights.laggard
                      ? "hover:bg-[var(--color-paper)]/55 cursor-pointer"
                      : "cursor-default"
                  }`}
                >
                  <div className="text-[11px] font-medium text-[var(--color-ink)] truncate">
                    Kéo giảm lớn nhất
                  </div>
                  {sectorHighlights.laggard ? (
                    <>
                      <div className="mt-0.5 font-mono text-[12.5px] font-semibold text-[var(--color-loss)] tabular-nums whitespace-nowrap">
                        {shortVnd(sectorHighlights.laggard.pnlVnd, true)}
                      </div>
                      <div className="font-sans text-[10px] text-[var(--color-muted)] truncate">
                        {sectorHighlights.laggard.sectorLabel} ({signedPctVi(sectorHighlights.laggard.retPct, 1)})
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="mt-0.5 font-mono text-[12px] text-[var(--color-gain)]">
                        0 ngành lỗ
                      </div>
                      <div className="text-[10px] text-[var(--color-muted)] truncate">
                        Toàn bộ nhóm ngành có lãi
                      </div>
                    </>
                  )}
                </button>

                <div className="pl-2.5 text-left">
                  <div className="text-[11px] font-medium text-[var(--color-ink)] truncate">
                    Độ tập trung vốn
                  </div>
                  <div className="mt-0.5 font-mono text-[12.5px] font-semibold text-[var(--color-ink)] tabular-nums whitespace-nowrap">
                    Top 2: {fmtPctVi(sectorHighlights.top2Weight, 1)}
                  </div>
                  <div className="font-mono text-[10px] text-[var(--color-muted)] truncate">
                    {sectors.length} nhóm ngành · 100% vốn
                  </div>
                </div>
              </div>
            )}
          </div>

          <div className="mt-3 pt-2.5 border-t border-[var(--color-line)]/70 flex items-center justify-between text-[11.5px] text-[var(--color-muted)]">
            <span>
              Hiển thị đủ {sectors.length}/{sectors.length} nhóm ngành (diện tích = tỷ trọng vốn)
            </span>
            <Link to="/sectors" className="font-medium text-[var(--color-ink)] hover:underline">
              Sóng ngành →
            </Link>
          </div>
        </section>

        {/* RIGHT 6/12: Honest Linear Trade Horizon × Return Scatter Plot (Closed + Open, Collision-Free Labels) */}
        <section aria-label="Chu kỳ nắm giữ và tỷ suất sinh lời" className="lg:col-span-6 min-w-0 px-5 py-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[13.5px] font-semibold text-[var(--color-ink)]">
                Chu kỳ nắm giữ &amp; tỷ suất sinh lời
              </h2>
              <div className="flex items-center gap-2 shrink-0">
                {avgDays !== null && (
                  <span className="font-mono text-[11px] text-[var(--color-muted)] whitespace-nowrap">
                    TB {avgDays} ngày
                  </span>
                )}
                {allScatterPoints.length > 0 && (
                  <button
                    type="button"
                    aria-pressed={showScatterTable}
                    onClick={() => setShowScatterTable((v) => !v)}
                    className={`h-6.5 rounded-[5px] px-2 text-[11px] font-medium transition-colors whitespace-nowrap ${
                      showScatterTable
                        ? "bg-[var(--color-soft)] text-[var(--color-ink)]"
                        : "text-[var(--color-muted)] hover:bg-[var(--color-soft)]/70 hover:text-[var(--color-ink)]"
                    }`}
                  >
                    {showScatterTable ? "Biểu đồ" : "Bảng"}
                  </button>
                )}
              </div>
            </div>
            <p className="mt-0.5 text-[11.5px] leading-[16px] text-[var(--color-muted)]">
              Tròn xanh: chốt lời · Thoi đỏ: cắt lỗ · Vòng xanh lam: đang mở · Cỡ điểm: vốn giải ngân
            </p>

            {/* Non-Clipping Readout Strip */}
            {activeScatterPoint && (
              <div
                aria-live="polite"
                className="mt-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11.5px] font-mono tabular-nums"
              >
                <div className="flex items-center gap-1.5">
                  <strong className="text-[var(--color-ink)]">{activeScatterPoint.symbol}</strong>
                  <span className="font-sans text-[var(--color-muted)]">
                    {activeScatterPoint.isOpen ? "Đang mở" : activeScatterPoint.sectorLabel} ·{" "}
                    {activeScatterPoint.holdingDays} ngày · Vốn{" "}
                    {shortVnd(activeScatterPoint.capitalVnd)}
                  </span>
                </div>
                <div
                  className={`font-semibold ${
                    activeScatterPoint.pnlVnd >= 0
                      ? "text-[var(--color-gain)]"
                      : "text-[var(--color-loss)]"
                  }`}
                >
                  {signedPctVi(activeScatterPoint.retPct, 1)} (
                  {shortVnd(activeScatterPoint.pnlVnd, true)})
                </div>
              </div>
            )}

            {allScatterPoints.length === 0 ? (
              <div className="mt-4 py-16 text-center text-[12px] text-[var(--color-muted)]">
                Biểu đồ sẽ hiển thị ngay khi tài khoản phát sinh vị thế.
              </div>
            ) : showScatterTable ? (
              <div className="mt-2.5 h-[256px] overflow-auto border-y border-[var(--color-line)]">
                <table className="w-full text-left font-mono text-[11.5px] tabular-nums">
                  <thead className="sticky top-0 bg-[var(--color-surface)] shadow-[inset_0_-1px_0_var(--color-line)]">
                    <tr className="text-[10px] uppercase tracking-[0.06em] text-[var(--color-muted)]">
                      <th className="py-1.5 pr-2 font-medium">Mã</th>
                      <th className="px-2 py-1.5 font-medium">Trạng thái</th>
                      <th className="px-2 py-1.5 text-right font-medium">Ngày giữ</th>
                      <th className="px-2 py-1.5 text-right font-medium">Vốn</th>
                      <th className="px-2 py-1.5 text-right font-medium">Tỷ suất</th>
                      <th className="py-1.5 pl-2 text-right font-medium">Lãi / Lỗ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-line)]/55">
                    {allScatterPoints.map((pt) => {
                      const closed = !pt.isOpen ? closedBySym.get(pt.symbol.toUpperCase()) : undefined
                      return (
                        <tr
                          key={pt.key}
                          onClick={() => closed && onSelectTradeForAudit(closed)}
                          className={closed ? "cursor-pointer hover:bg-[var(--color-paper)]/70" : ""}
                        >
                          <td className="py-1.5 pr-2 font-bold text-[var(--color-ink)]">{pt.symbol}</td>
                          <td className="px-2 py-1.5 font-sans text-[11px] text-[var(--color-muted)]">
                            {pt.statusLabel}
                          </td>
                          <td className="px-2 py-1.5 text-right text-[var(--color-ink-2)]">
                            {pt.holdingDays} ngày
                          </td>
                          <td className="px-2 py-1.5 text-right text-[var(--color-ink-2)]">
                            {shortVnd(pt.capitalVnd)}
                          </td>
                          <td
                            className={`px-2 py-1.5 text-right font-medium ${
                              pt.retPct >= 0 ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                            }`}
                          >
                            {signedPctVi(pt.retPct, 1)}
                          </td>
                          <td
                            className={`py-1.5 pl-2 text-right font-semibold ${
                              pt.pnlVnd >= 0 ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                            }`}
                          >
                            {signedVnd(pt.pnlVnd)}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="mt-2">
                <svg
                  viewBox={`0 0 ${W} ${H}`}
                  role="img"
                  aria-label="Biểu đồ phân tán tuyến tính giữa số ngày nắm giữ và tỷ suất sinh lời của các thương vụ đã chốt và vị thế đang mở"
                  onMouseLeave={() => setHoveredScatterKey(null)}
                  className="h-[256px] w-full select-none overflow-visible"
                >
                  {(() => {
                    const nodes = allScatterPoints.map((pt) => ({
                      pt,
                      cx: xDay(pt.holdingDays),
                      cy: yRet(pt.retPct),
                      r: Math.max(5.5, Math.min(12.5, 4.5 + Math.sqrt(pt.capitalVnd / maxCapital) * 7.5)),
                    }))

                    const labelLayouts = new Map<string, PerfScatterLabelLayout>()
                    const placedBoxes: { x0: number; x1: number; y0: number; y1: number }[] = []
                    const ordered = nodes.toSorted((a, b) => a.cx - b.cx || b.cy - a.cy)

                    for (const n of ordered) {
                      const candidates: PerfScatterLabelLayout[] = [
                        { x: n.cx + n.r + 5, y: n.cy + 3, anchor: "start", leader: false },
                        { x: n.cx - n.r - 5, y: n.cy + 3, anchor: "end", leader: false },
                        { x: n.cx, y: n.cy - n.r - 5, anchor: "middle", leader: false },
                        { x: n.cx, y: n.cy + n.r + 11, anchor: "middle", leader: false },
                        { x: n.cx + n.r + 18, y: n.cy - n.r - 10, anchor: "start", leader: true },
                        { x: n.cx + n.r + 18, y: n.cy + n.r + 14, anchor: "start", leader: true },
                        { x: n.cx - n.r - 18, y: n.cy - n.r - 10, anchor: "end", leader: true },
                        { x: n.cx - n.r - 18, y: n.cy + n.r + 14, anchor: "end", leader: true },
                        { x: n.cx + n.r + 32, y: n.cy - n.r - 18, anchor: "start", leader: true },
                        { x: n.cx - n.r - 32, y: n.cy - n.r - 18, anchor: "end", leader: true },
                        { x: n.cx + n.r + 32, y: n.cy + n.r + 20, anchor: "start", leader: true },
                        { x: n.cx - n.r - 32, y: n.cy + n.r + 20, anchor: "end", leader: true },
                      ]

                      let picked: { cand: PerfScatterLabelLayout; box: ReturnType<typeof perfScatterBox> } | null =
                        null

                      for (const cand of candidates) {
                        const box = perfScatterBox(cand.x, cand.y, cand.anchor, n.pt.symbol)
                        if (
                          box.x0 < padL + 2 ||
                          box.x1 > W - padR - 2 ||
                          box.y0 < padT + 2 ||
                          box.y1 > padT + plotH - 2
                        ) {
                          continue
                        }
                        if (placedBoxes.some((b) => perfBoxesOverlap(box, b, 5, 4))) continue
                        if (
                          nodes.some((other) => perfBoxHitsCircle(box, other.cx, other.cy, other.r + 3.5))
                        ) {
                          continue
                        }
                        picked = { cand, box }
                        break
                      }

                      if (!picked) {
                        const fallback = candidates[0]
                        picked = {
                          cand: fallback,
                          box: perfScatterBox(fallback.x, fallback.y, fallback.anchor, n.pt.symbol),
                        }
                      }

                      placedBoxes.push(picked.box)
                      labelLayouts.set(n.pt.key, picked.cand)
                    }

                    return (
                      <g>
                        {/* Soft Subtle Gain/Loss Tint Washes */}
                        <rect
                          x={padL}
                          y={padT}
                          width={plotW}
                          height={Math.max(0, zeroY - padT)}
                          fill="var(--color-gain)"
                          fillOpacity="0.035"
                        />
                        <rect
                          x={padL}
                          y={zeroY}
                          width={plotW}
                          height={Math.max(0, padT + plotH - zeroY)}
                          fill="var(--color-loss)"
                          fillOpacity="0.035"
                        />

                        {/* Solid 1px Regime Vertical Hairlines (7d T+ & 21d Swing — Linear Accurate) */}
                        <line
                          x1={tPlusX}
                          y1={padT}
                          x2={tPlusX}
                          y2={padT + plotH}
                          stroke="var(--color-line)"
                          strokeWidth="0.85"
                        />
                        <line
                          x1={swingX}
                          y1={padT}
                          x2={swingX}
                          y2={padT + plotH}
                          stroke="var(--color-line)"
                          strokeWidth="0.85"
                        />

                        {/* Regime Headers */}
                        <text
                          x={(padL + tPlusX) / 2}
                          y={padT - 7}
                          textAnchor="middle"
                          className="fill-[var(--color-muted)] font-sans text-[9.5px]"
                        >
                          T+ (≤7N)
                        </text>
                        <text
                          x={(tPlusX + swingX) / 2}
                          y={padT - 7}
                          textAnchor="middle"
                          className="fill-[var(--color-muted)] font-sans text-[9.5px]"
                        >
                          Swing (8–21N)
                        </text>
                        <text
                          x={(swingX + W - padR) / 2}
                          y={padT - 7}
                          textAnchor="middle"
                          className="fill-[var(--color-muted)] font-sans text-[9.5px]"
                        >
                          Xu hướng (&gt;21N)
                        </text>

                        {/* Solid Y-Axis Gridlines & Honest Linear Ticks */}
                        {retBounds.ticks.map((tick, idx) => {
                          const y = yRet(tick)
                          const nearZero = Math.abs(y - zeroY) < 11
                          return (
                            <g key={`scatter-y-${idx}`}>
                              <line
                                x1={padL}
                                y1={y}
                                x2={W - padR}
                                y2={y}
                                stroke="var(--color-line)"
                                strokeWidth="0.75"
                              />
                              {!nearZero && (
                                <text
                                  x={padL - 7}
                                  y={y + 3}
                                  textAnchor="end"
                                  className="fill-[var(--color-muted)] font-mono text-[9.5px]"
                                >
                                  {signedPctVi(tick, 0)}
                                </text>
                              )}
                            </g>
                          )
                        })}

                        {/* Solid 0% Baseline */}
                        <line
                          x1={padL}
                          y1={zeroY}
                          x2={W - padR}
                          y2={zeroY}
                          stroke="var(--color-line-strong)"
                          strokeWidth="1"
                        />
                        <text
                          x={padL - 7}
                          y={zeroY + 3}
                          textAnchor="end"
                          className="fill-[var(--color-ink-2)] font-mono text-[9.5px] font-medium"
                        >
                          0%
                        </text>

                        {/* Stop-Loss Charter Reference Line */}
                        {-charter.maxStopLossPct >= retBounds.min &&
                          -charter.maxStopLossPct <= retBounds.max && (
                            <line
                              x1={padL}
                              y1={yRet(-charter.maxStopLossPct)}
                              x2={W - padR}
                              y2={yRet(-charter.maxStopLossPct)}
                              stroke="var(--color-loss)"
                              strokeWidth="0.9"
                              strokeOpacity="0.45"
                              strokeDasharray="4 3"
                            />
                          )}

                        {/* Honest Linear X-Axis Ticks */}
                        <text x={padL} y={H - 6} textAnchor="start" className="fill-[var(--color-muted)] font-mono text-[9.5px]">
                          0N
                        </text>
                        <text x={tPlusX} y={H - 6} textAnchor="middle" className="fill-[var(--color-muted)] font-mono text-[9.5px]">
                          7N
                        </text>
                        <text x={swingX} y={H - 6} textAnchor="middle" className="fill-[var(--color-muted)] font-mono text-[9.5px]">
                          21N
                        </text>
                        <text x={W - padR} y={H - 6} textAnchor="end" className="fill-[var(--color-ink-2)] font-mono text-[9.5px] font-medium">
                          {maxDays} ngày
                        </text>

                        {/* Subtle 1px Leader Lines for Offset Cluster Labels */}
                        {nodes.map(({ pt, cx, cy, r }) => {
                          const lbl = labelLayouts.get(pt.key)
                          if (!lbl?.leader) return null
                          const targetX = lbl.anchor === "start" ? lbl.x - 2 : lbl.anchor === "end" ? lbl.x + 2 : lbl.x
                          const targetY = lbl.y - 3
                          const dist = Math.hypot(targetX - cx, targetY - cy)
                          if (dist <= r + 3) return null
                          const startX = cx + ((targetX - cx) / dist) * (r + 1.5)
                          const startY = cy + ((targetY - cy) / dist) * (r + 1.5)
                          return (
                            <line
                              key={`lead-${pt.key}`}
                              x1={startX}
                              y1={startY}
                              x2={targetX}
                              y2={targetY}
                              stroke="var(--color-line-strong)"
                              strokeWidth="0.9"
                            />
                          )
                        })}

                        {/* Trade Marks: Closed Win (Green Circle), Closed Loss (Red Diamond), Open (Hollow Blue Ring) */}
                        {nodes.map(({ pt, cx, cy, r }) => {
                          const isWin = pt.pnlVnd >= 0
                          const isActive = activeScatterPoint?.key === pt.key
                          const closed = !pt.isOpen ? closedBySym.get(pt.symbol.toUpperCase()) : undefined

                          return (
                            <g
                              key={pt.key}
                              tabIndex={0}
                              role="button"
                              aria-label={`${pt.symbol}: ${pt.statusLabel}, nắm giữ ${pt.holdingDays} ngày, tỷ suất ${signedPctVi(pt.retPct, 1)}, lãi lỗ ${signedVnd(pt.pnlVnd)}`}
                              onMouseEnter={() => setHoveredScatterKey(pt.key)}
                              onFocus={() => setHoveredScatterKey(pt.key)}
                              onClick={() => closed && onSelectTradeForAudit(closed)}
                              onKeyDown={(e) => {
                                if ((e.key === "Enter" || e.key === " ") && closed) {
                                  e.preventDefault()
                                  onSelectTradeForAudit(closed)
                                }
                              }}
                              className="cursor-pointer focus:outline-none"
                            >
                              <circle cx={cx} cy={cy} r={Math.max(13, r + 4)} fill="transparent" />

                              {pt.isOpen ? (
                                <circle
                                  cx={cx}
                                  cy={cy}
                                  r={isActive ? r + 1 : r}
                                  fill="var(--color-surface)"
                                  stroke="#2B6CB0"
                                  strokeWidth={isActive ? 2.5 : 2}
                                />
                              ) : isWin ? (
                                <circle
                                  cx={cx}
                                  cy={cy}
                                  r={r}
                                  fill="#1F8A68"
                                  fillOpacity={isActive ? 0.96 : 0.8}
                                  stroke={isActive ? "var(--color-ink)" : "var(--color-surface)"}
                                  strokeWidth={isActive ? 2 : 1.75}
                                />
                              ) : (
                                <polygon
                                  points={`${cx},${cy - r * 1.12} ${cx + r * 1.12},${cy} ${cx},${cy + r * 1.12} ${cx - r * 1.12},${cy}`}
                                  fill="#B83B5E"
                                  fillOpacity={isActive ? 0.96 : 0.84}
                                  stroke={isActive ? "var(--color-ink)" : "var(--color-surface)"}
                                  strokeWidth={isActive ? 2 : 1.75}
                                />
                              )}
                            </g>
                          )
                        })}

                        {/* Collision-Free Ticker Labels on Top Layer */}
                        {nodes.map(({ pt }) => {
                          const lbl = labelLayouts.get(pt.key)
                          if (!lbl) return null
                          const isActive = activeScatterPoint?.key === pt.key
                          return (
                            <text
                              key={`lbl-${pt.key}`}
                              x={lbl.x}
                              y={lbl.y}
                              textAnchor={lbl.anchor}
                              style={{
                                paintOrder: "stroke",
                                stroke: "var(--color-surface)",
                                strokeWidth: 3,
                                strokeLinejoin: "round",
                              }}
                              className={`pointer-events-none font-mono text-[9.5px] ${
                                isActive
                                  ? "fill-[var(--color-ink)] font-bold"
                                  : "fill-[var(--color-ink-2)] font-semibold"
                              }`}
                            >
                              {pt.symbol}
                            </text>
                          )
                        })}
                      </g>
                    )
                  })()}
                </svg>
              </div>
            )}

            {/* 3-Regime Summary Strip Aligned Under Scatter Zones */}
            {scatterTrades.length > 0 && (
              <div className="mt-2.5 pt-2.5 border-t border-[var(--color-line)]/70 grid grid-cols-3 divide-x divide-[var(--color-line)]">
                {horizonRegimes.map((reg, idx) => {
                  const isTarget = charter.styleTarget === reg.id
                  const clickable = reg.topSym !== null
                  return (
                    <button
                      key={reg.id}
                      type="button"
                      disabled={!clickable}
                      onClick={() => reg.topSym && setHoveredScatterKey(`closed-${reg.topSym.toUpperCase()}`)}
                      className={`text-left transition-colors rounded-[4px] ${
                        idx === 0 ? "pr-2.5" : idx === 1 ? "px-2.5" : "pl-2.5"
                      } ${clickable ? "hover:bg-[var(--color-paper)]/55 cursor-pointer" : "cursor-default"}`}
                    >
                      <div className="flex items-center gap-1 text-[11px] whitespace-nowrap">
                        <span className="font-medium text-[var(--color-ink)]">{reg.label}</span>
                        <span className="text-[10px] text-[var(--color-muted)]">({reg.range})</span>
                        {isTarget && (
                          <span
                            title="Chu kỳ nắm giữ mục tiêu trong Kỷ luật cá nhân"
                            className="h-1.5 w-1.5 rounded-full bg-[var(--color-mineral)] shrink-0"
                          />
                        )}
                      </div>
                      {reg.count > 0 ? (
                        <>
                          <div
                            className={`mt-0.5 font-mono text-[12.5px] font-semibold tabular-nums whitespace-nowrap ${
                              reg.pnlVnd > 0
                                ? "text-[var(--color-gain)]"
                                : reg.pnlVnd < 0
                                  ? "text-[var(--color-loss)]"
                                  : "text-[var(--color-ink)]"
                            }`}
                          >
                            {shortVnd(reg.pnlVnd, true)}
                          </div>
                          <div className="font-mono text-[10px] text-[var(--color-muted)] tabular-nums whitespace-nowrap">
                            {reg.wins}/{reg.count} thắng · TB{" "}
                            {reg.avgRetPct !== null ? signedPctVi(reg.avgRetPct, 1) : "—"}
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="mt-0.5 font-mono text-[12px] text-[var(--color-muted)]">
                            —
                          </div>
                          <div className="text-[10px] text-[var(--color-muted)]/80 whitespace-nowrap">
                            Chưa có mã chốt
                          </div>
                        </>
                      )}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {/* Explicit Charter Compliance Footer (Highlights Actual Stop-Loss Breaches in Red) */}
          <div className="mt-3 pt-2.5 border-t border-[var(--color-line)]/70 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
            {compliance.stopLossBreached && compliance.worstClosedLoss ? (
              <span className="font-medium text-[var(--color-loss)]">
                Vượt ngưỡng cắt lỗ −{charter.maxStopLossPct}%:{" "}
                <strong className="font-mono">
                  {compliance.worstClosedLoss.sym} ({signedPctVi(compliance.worstClosedLoss.retPct, 1)})
                </strong>
              </span>
            ) : (
              <span className="text-[var(--color-muted)]">
                Kỷ luật rủi ro: cắt lỗ ≤ −{charter.maxStopLossPct}% · tối đa {charter.maxPosWeightPct}% NAV/mã
                {compliance.worstClosedLoss
                  ? ` (sâu nhất ${compliance.worstClosedLoss.sym} ${signedPctVi(compliance.worstClosedLoss.retPct, 1)})`
                  : ""}
              </span>
            )}
            <button
              type="button"
              onClick={onOpenCharter}
              className="font-medium text-[var(--color-ink)] hover:underline whitespace-nowrap"
            >
              Chỉnh kỷ luật →
            </button>
          </div>
        </section>
      </div>

      {/* 3. Full-Width Sortable Closed Trades Attribution Table */}
      <section aria-label="Bảng tổng kết các mã đã chốt" className="bg-[var(--color-surface)]">
        <div className="h-11 px-5 border-b border-[var(--color-line)] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h2 className="text-[13.5px] font-semibold text-[var(--color-ink)]">
              Mã đã tất toán ({filteredClosed.length})
            </h2>
            {selectedSector && (
              <button
                type="button"
                onClick={() => onSelectSector(null)}
                className="inline-flex items-center gap-1 rounded-[5px] bg-[var(--color-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--color-ink)] hover:bg-[var(--color-line)] transition-colors"
              >
                <span>Ngành: {formatShortSectorName(selectedSector)}</span>
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
          <span className="text-[11.5px] text-[var(--color-muted)]">
            Chọn bất kỳ dòng nào để xem chi tiết từng lệnh khớp
          </span>
        </div>

        <div
          style={
            closedTrades.length > 0
              ? { minHeight: `${38 + Math.min(closedTrades.length, 10) * 46}px` }
              : undefined
          }
        >
          {filteredClosed.length > 0 ? (
            <div className="overflow-x-auto">
            <table className="w-full text-left text-[12.5px]">
              <thead className="border-b border-[var(--color-line)] text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--color-muted)]">
                <tr>
                  {(
                    [
                      { key: "sym", label: "Mã · Ngành", align: "left", pad: "pl-5 pr-3" },
                      { key: "holdingDays", label: "Chu kỳ giữ", align: "right", pad: "px-3" },
                      { key: "matchedQty", label: "KL đối ứng", align: "right", pad: "px-3" },
                      { key: "avgBuy", label: "Giá mua TB", align: "right", pad: "px-3" },
                      { key: "avgSell", label: "Giá bán TB", align: "right", pad: "px-3" },
                      { key: "retPct", label: "Tỷ suất", align: "right", pad: "px-3" },
                      { key: "pnlVnd", label: "Lãi / Lỗ gộp", align: "right", pad: "pl-3 pr-5" },
                    ] as const
                  ).map((col) => (
                    <th
                      key={col.key}
                      className={`py-2.5 ${col.pad} ${col.align === "right" ? "text-right" : "text-left"} font-medium whitespace-nowrap`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleSort(col.key)}
                        className={`inline-flex items-center gap-1 hover:text-[var(--color-ink)] transition-colors ${
                          sortKey === col.key ? "text-[var(--color-ink)] font-semibold" : ""
                        }`}
                      >
                        <span>{col.label}</span>
                        <ArrowUpDown className="h-3 w-3 opacity-55" />
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-line)]/55 font-mono tabular-nums">
                {filteredClosed.map((item) => {
                  const isWin = item.pnlVnd >= 0
                  const breached = !isWin && Math.abs(item.retPct) > charter.maxStopLossPct
                  return (
                    <tr
                      key={item.sym}
                      tabIndex={0}
                      onClick={() => onSelectTradeForAudit(item)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault()
                          onSelectTradeForAudit(item)
                        }
                      }}
                      className="group cursor-pointer hover:bg-[var(--color-paper)]/80 focus:outline-none focus-visible:bg-[var(--color-soft)] transition-colors whitespace-nowrap"
                    >
                      <td className="py-2.5 pl-5 pr-3">
                        <div className="inline-flex items-center gap-2">
                          <span className="font-bold text-[var(--color-ink)]">{item.sym}</span>
                          <span className="font-sans text-[11.5px] text-[var(--color-muted)]">
                            {item.sectorLabel}
                          </span>
                          {researchTickers?.has(item.sym.toUpperCase()) && (
                            <span onClick={(e) => e.stopPropagation()}>
                              <Link
                                to={`/research?ticker=${encodeURIComponent(item.sym)}`}
                                title={`Mở hồ sơ luận điểm AI của ${item.sym}`}
                                className="font-sans text-[10.5px] font-medium text-[var(--color-mineral)] hover:underline"
                              >
                                Hồ sơ AI →
                              </Link>
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right text-[var(--color-ink-2)]">
                        {item.holdingDays !== null ? `${item.holdingDays} ngày` : "—"} ·{" "}
                        <span className="text-[var(--color-muted)]">{item.tradesCount} lệnh</span>
                      </td>
                      <td className="px-3 py-2.5 text-right text-[var(--color-ink)]">
                        {fmtNumberVi(item.matchedQty)} cp
                      </td>
                      <td className="px-3 py-2.5 text-right text-[var(--color-muted)]">
                        {fmtVnd(item.avgBuy)}
                      </td>
                      <td className="px-3 py-2.5 text-right text-[var(--color-ink)]">
                        {fmtVnd(item.avgSell)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-semibold ${
                          isWin ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                        }`}
                      >
                        {signedPctVi(item.retPct, 1)}
                        {breached && (
                          <span
                            title={`Vượt ngưỡng cắt lỗ −${charter.maxStopLossPct}%`}
                            className="ml-1.5 font-sans text-[10px] font-medium text-[var(--color-loss)]"
                          >
                            (vượt luật)
                          </span>
                        )}
                      </td>
                      <td
                        className={`py-2.5 pl-3 pr-5 text-right font-semibold ${
                          isWin ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                        }`}
                      >
                        {signedVnd(item.pnlVnd)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="py-12 text-center text-[12.5px] text-[var(--color-muted)]">
            {selectedSector ? (
              <div className="space-y-2">
                <p>Chưa có mã tất toán thuộc ngành {formatShortSectorName(selectedSector)}.</p>
                <button
                  type="button"
                  onClick={() => onSelectSector(null)}
                  className="text-[12px] font-medium text-[var(--color-ink)] underline"
                >
                  Bỏ lọc ngành
                </button>
              </div>
            ) : (
              "Chưa có thương vụ cổ phiếu nào đã tất toán."
            )}
          </div>
          )}
        </div>
      </section>
    </div>
  )
}
