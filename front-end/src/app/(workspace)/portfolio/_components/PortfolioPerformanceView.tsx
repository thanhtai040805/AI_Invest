"use client"

import React, { useMemo, useState } from "react"
import { ArrowUpDown, X } from "lucide-react"
import { Link } from "@/lib/router"
import { formatShortSectorName } from "@/lib/sector-weights"
import {
  buildSectorAttribution,
  computeLinearAxisBounds,
  fmtNumberVi,
  fmtPctVi,
  fmtRatioVi,
  fmtVnd,
  shortVnd,
  signedPctVi,
  signedVnd,
  type CharterComplianceReport,
  type ClosedStockTrade,
  type NormalizedOrder,
  type PersonalCharter,
} from "@/lib/portfolio-analytics"
import type { PortfolioPosition } from "@/lib/use-portfolio"
import { PortfolioPnlCalendarHeatmap } from "./PortfolioPnlCalendarHeatmap"

export interface PortfolioPerformanceViewProps {
  positions: PortfolioPosition[]
  closedTrades: ClosedStockTrade[]
  orders: NormalizedOrder[]
  equityCurve: { date: string; value: number }[]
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
  selectedSector: string | null
  onSelectSector: (code: string | null) => void
  onSelectTradeForAudit: (trade: ClosedStockTrade) => void
  onOpenCharter: () => void
}

type ClosedSortKey = "sym" | "holdingDays" | "matchedQty" | "avgBuy" | "avgSell" | "retPct" | "pnlVnd"

export function PortfolioPerformanceView({
  positions,
  closedTrades,
  orders,
  equityCurve,
  openingCash,
  filledOrdersCount,
  totalGrossWinVnd,
  totalCutLossVnd,
  monthlyStats,
  charter,
  compliance,
  selectedSector,
  onSelectSector,
  onSelectTradeForAudit,
  onOpenCharter,
}: PortfolioPerformanceViewProps) {
  const [sectorScope, setSectorScope] = useState<"all" | "open">("all")
  const [activeCalendarMonth, setActiveCalendarMonth] = useState<string | null>(null)
  const [hoveredTradeSym, setHoveredTradeSym] = useState<string | null>(null)
  const [showScatterTable, setShowScatterTable] = useState(false)
  const [sortKey, setSortKey] = useState<ClosedSortKey>("pnlVnd")
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc")

  const sectors = useMemo(
    () => buildSectorAttribution(positions, closedTrades, sectorScope),
    [positions, closedTrades, sectorScope]
  )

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
    const sorted = [...base].sort((a, b) => {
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

  // Honest Linear Scatter Plot geometry (ZERO Y-axis distortion, ZERO 70px origin misregistration)
  const scatterTrades = useMemo(
    () => closedTrades.filter((t) => t.holdingDays !== null),
    [closedTrades]
  )
  const W = 540
  const H = 244
  const padL = 46
  const padR = 20
  const padT = 22
  const padB = 26
  const plotW = W - padL - padR
  const plotH = H - padT - padB

  const maxDays = useMemo(() => {
    if (scatterTrades.length === 0) return 30
    const rawMax = Math.max(...scatterTrades.map((t) => t.holdingDays ?? 1))
    return Math.max(28, Math.ceil(rawMax / 5) * 5)
  }, [scatterTrades])

  const retBounds = useMemo(() => {
    const vals = scatterTrades.length > 0 ? [0, ...scatterTrades.map((t) => t.retPct)] : [-5, 0, 10]
    return computeLinearAxisBounds(vals, 8)
  }, [scatterTrades])

  const maxCapital = useMemo(
    () => Math.max(1, ...scatterTrades.map((t) => t.investedVnd)),
    [scatterTrades]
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

  const activeScatterTrade =
    scatterTrades.find((t) => t.sym === hoveredTradeSym) ?? scatterTrades[0] ?? null

  const bestTradeSym = scatterTrades.length > 0
    ? [...scatterTrades].sort((a, b) => b.retPct - a.retPct)[0]?.sym
    : null
  const worstTradeSym = scatterTrades.length > 0
    ? [...scatterTrades].sort((a, b) => a.retPct - b.retPct)[0]?.sym
    : null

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
          ? [...items].sort((a, b) => Math.abs(b.pnlVnd) - Math.abs(a.pnlVnd))[0]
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

  const maxSectorWeight = Math.max(1, ...sectors.map((s) => s.weightPct))

  return (
    <div className="divide-y divide-[var(--color-line)] bg-[var(--color-surface)]">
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

        {/* Right: Flat Hairline Monthly Breakdown */}
        <div className="xl:col-span-5 px-5 py-4">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h2 className="text-[13.5px] font-semibold text-[var(--color-ink)]">
              Biến động theo tháng
            </h2>
            <span className="font-mono text-[11px] text-[var(--color-muted)]">
              {monthlyStats.length > 0 ? `${monthlyStats.slice(-4).length} tháng gần nhất` : ""}
            </span>
          </div>

          {monthlyStats.length > 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-[var(--color-line)]">
              {monthlyStats.slice(-4).map((m, i) => {
                const isSelectedMonth = activeCalendarMonth === m.yearMonth
                return (
                  <button
                    key={m.yearMonth}
                    type="button"
                    onClick={() => setActiveCalendarMonth(m.yearMonth)}
                    title={`Xem lịch lãi/lỗ chi tiết ${m.label}`}
                    className={`py-1 text-left transition-colors rounded-[5px] ${
                      i === 0 ? "px-2 -ml-2" : "px-2.5"
                    } ${
                      isSelectedMonth
                        ? "bg-[var(--color-paper)] ring-1 ring-[var(--color-line-strong)]"
                        : "hover:bg-[var(--color-paper)]/60"
                    }`}
                  >
                    <div className="text-[11.5px] font-medium text-[var(--color-ink)] whitespace-nowrap">
                      {m.label}
                    </div>
                    <div
                      className={`mt-0.5 font-mono text-[14px] font-semibold tabular-nums whitespace-nowrap ${
                        m.retPct > 0
                          ? "text-[var(--color-gain)]"
                          : m.retPct < 0
                            ? "text-[var(--color-loss)]"
                            : "text-[var(--color-ink)]"
                      }`}
                    >
                      {signedPctVi(m.retPct)}
                    </div>
                    <div className="font-mono text-[10.5px] text-[var(--color-muted)] tabular-nums whitespace-nowrap">
                      {shortVnd(m.deltaVnd, true)}
                    </div>
                    <div className="font-mono text-[10px] text-[var(--color-muted)]/80 tabular-nums whitespace-nowrap">
                      {m.sessions} phiên
                    </div>
                  </button>
                )
              })}
            </div>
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

      {/* 2. Analytical Split: Ranked Horizontal Sector Bars (Left) + Honest Linear Horizon Scatter (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)]">
        {/* LEFT 6/12: Ranked Horizontal Sector Bars (Replaces Flawed Donut — 100% Sectors Visible) */}
        <section aria-label="Phân bổ và hiệu quả theo ngành" className="lg:col-span-6 px-5 py-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[13.5px] font-semibold text-[var(--color-ink)]">
                Phân bổ &amp; hiệu quả theo ngành
              </h2>

              <div className="inline-flex items-center gap-0.5 rounded-[6px] bg-[var(--color-paper)] p-0.5 text-[11px] shrink-0">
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
            </div>

            <p className="mt-0.5 truncate text-[11.5px] leading-[16px] text-[var(--color-muted)]">
              {sectorScope === "all"
                ? "100% vốn giải ngân lũy kế (đang giữ + đã chốt) · Bấm để lọc bảng dưới"
                : "Tỷ trọng vốn các vị thế cổ phiếu đang nắm giữ · Bấm để lọc bảng dưới"}
            </p>

            <div className="mt-3.5 -ml-2 -mr-4 lg:h-[356px] lg:overflow-y-auto [scrollbar-gutter:stable] overscroll-contain">
              {sectors.length > 0 ? (
                <div className="divide-y divide-[var(--color-line)]/55">
                  {sectors.map((sec) => {
                    const isSelected = selectedSector === sec.sectorCode
                    const isFav = charter.favoriteSectors.includes(sec.sectorCode)
                    const barPct = Math.max(3, (sec.weightPct / maxSectorWeight) * 100)
                    return (
                      <button
                        key={sec.sectorCode}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => onSelectSector(isSelected ? null : sec.sectorCode)}
                        className={`group block w-full py-2 px-2 rounded-[6px] text-left transition-colors ${
                          isSelected
                            ? "bg-[var(--color-soft)]"
                            : "hover:bg-[var(--color-paper)]/80"
                        }`}
                      >
                        <div className="flex items-baseline justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="truncate text-[12.5px] font-medium text-[var(--color-ink)]">
                              {sec.sectorLabel}
                            </span>
                            <span className="font-mono text-[11px] text-[var(--color-muted)] truncate">
                              {sec.symbols.join(", ")}
                            </span>
                            {isFav && (
                              <span className="shrink-0 text-[10.5px] font-medium text-[var(--color-mineral)]">
                                · Trọng tâm
                              </span>
                            )}
                          </div>
                          <div className="flex shrink-0 items-baseline gap-1.5 font-mono tabular-nums">
                            <span
                              className={`text-[12px] font-semibold ${
                                sec.pnlVnd > 0
                                  ? "text-[var(--color-gain)]"
                                  : sec.pnlVnd < 0
                                    ? "text-[var(--color-loss)]"
                                    : "text-[var(--color-ink-2)]"
                              }`}
                            >
                              {signedVnd(sec.pnlVnd)}
                            </span>
                            <span className="text-[10.5px] text-[var(--color-muted)]">
                              ({signedPctVi(sec.retPct, 1)})
                            </span>
                          </div>
                        </div>

                        <div className="mt-1.5 flex items-center gap-3">
                          {/* Honest single-baseline horizontal bar (no 100% gray track illusion) */}
                          <div className="h-2.5 flex-1 border-l border-[var(--color-line-strong)]/70 flex items-center">
                            <div
                              className="h-2 rounded-r-[4px] bg-[var(--color-mineral)] transition-[width] duration-200"
                              style={{ width: `${barPct}%` }}
                            />
                          </div>
                          <span className="w-[50px] shrink-0 text-right font-mono text-[11px] font-medium text-[var(--color-ink-2)] tabular-nums whitespace-nowrap">
                            {fmtPctVi(sec.weightPct, 1)}
                          </span>
                          <span className="w-[82px] shrink-0 text-right font-mono text-[11px] text-[var(--color-muted)] tabular-nums whitespace-nowrap">
                            Thắng {sec.winCount}/{sec.totalCount}
                          </span>
                        </div>
                      </button>
                    )
                  })}
                </div>
              ) : (
                <div className="py-12 text-center text-[12px] text-[var(--color-muted)]">
                  Chưa có dữ liệu phân bổ ngành cho phạm vi này.
                </div>
              )}

              {sectorScope === "open" && sectors.length > 0 && sectors.length <= 2 && (
                <div className="mt-4 mx-2 pt-3 border-t border-[var(--color-line)]/55 text-[11.5px] leading-relaxed text-[var(--color-muted)]">
                  Danh mục cổ phiếu hiện tập trung vào{" "}
                  <strong className="font-medium text-[var(--color-ink-2)]">
                    {sectors.length} nhóm ngành
                  </strong>{" "}
                  ({sectors.map((s) => `${s.sectorLabel} ${fmtPctVi(s.weightPct, 1)}`).join(" · ")}).
                  Chuyển sang{" "}
                  <button
                    type="button"
                    onClick={() => setSectorScope("all")}
                    className="font-medium text-[var(--color-mineral)] hover:underline"
                  >
                    Lũy kế
                  </button>{" "}
                  để đối chiếu hiệu quả toàn bộ {closedTrades.length} mã đã tất toán.
                </div>
              )}
            </div>
          </div>

          <div className="mt-3 pt-2.5 border-t border-[var(--color-line)]/70 flex items-center justify-between text-[11.5px] text-[var(--color-muted)]">
            <span>
              Hiển thị đủ {sectors.length}/{sectors.length} nhóm ngành (tổng 100,0% vốn)
              {sectors.length > 6 ? " · Cuộn để xem thêm" : ""}
            </span>
            <Link to="/sectors" className="font-medium text-[var(--color-ink)] hover:underline">
              Sóng ngành →
            </Link>
          </div>
        </section>

        {/* RIGHT 6/12: Honest Linear Trade Horizon × Return Scatter Plot */}
        <section aria-label="Chu kỳ nắm giữ và tỷ suất sinh lời" className="lg:col-span-6 px-5 py-4 flex flex-col justify-between">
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
                {scatterTrades.length > 0 && (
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
              Trục tuyến tính trung thực · Tròn xanh: chốt lời · Thoi đỏ: cắt lỗ · Cỡ điểm: vốn giải ngân
            </p>

            {/* Non-Clipping Readout Strip (Wraps Cleanly, Zero Horizontal Cut-Off) */}
            {activeScatterTrade && (
              <div
                aria-live="polite"
                className="mt-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11.5px] font-mono tabular-nums"
              >
                <div className="flex items-center gap-1.5">
                  <strong className="text-[var(--color-ink)]">{activeScatterTrade.sym}</strong>
                  <span className="font-sans text-[var(--color-muted)]">
                    {activeScatterTrade.sectorLabel} · {activeScatterTrade.holdingDays} ngày · Vốn{" "}
                    {shortVnd(activeScatterTrade.investedVnd)}
                  </span>
                </div>
                <div
                  className={`font-semibold ${
                    activeScatterTrade.pnlVnd >= 0
                      ? "text-[var(--color-gain)]"
                      : "text-[var(--color-loss)]"
                  }`}
                >
                  {signedPctVi(activeScatterTrade.retPct, 1)} ({shortVnd(activeScatterTrade.pnlVnd, true)})
                </div>
              </div>
            )}

            {scatterTrades.length === 0 ? (
              <div className="mt-4 py-16 text-center text-[12px] text-[var(--color-muted)]">
                Biểu đồ sẽ hiển thị ngay khi có thương vụ tất toán.
              </div>
            ) : showScatterTable ? (
              <div className="mt-2.5 h-[256px] overflow-auto border-y border-[var(--color-line)]">
                <table className="w-full text-left font-mono text-[11.5px] tabular-nums">
                  <thead className="sticky top-0 bg-[var(--color-surface)] shadow-[inset_0_-1px_0_var(--color-line)]">
                    <tr className="text-[10px] uppercase tracking-[0.06em] text-[var(--color-muted)]">
                      <th className="py-1.5 pr-2 font-medium">Mã</th>
                      <th className="px-2 py-1.5 text-right font-medium">Ngày giữ</th>
                      <th className="px-2 py-1.5 text-right font-medium">Vốn</th>
                      <th className="px-2 py-1.5 text-right font-medium">Tỷ suất</th>
                      <th className="py-1.5 pl-2 text-right font-medium">Lãi / Lỗ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-line)]/55">
                    {scatterTrades.map((t) => (
                      <tr
                        key={t.sym}
                        onClick={() => onSelectTradeForAudit(t)}
                        className="cursor-pointer hover:bg-[var(--color-paper)]/70"
                      >
                        <td className="py-1.5 pr-2 font-bold text-[var(--color-ink)]">{t.sym}</td>
                        <td className="px-2 py-1.5 text-right text-[var(--color-ink-2)]">
                          {t.holdingDays} ngày
                        </td>
                        <td className="px-2 py-1.5 text-right text-[var(--color-ink-2)]">
                          {shortVnd(t.investedVnd)}
                        </td>
                        <td
                          className={`px-2 py-1.5 text-right font-medium ${
                            t.retPct >= 0 ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                          }`}
                        >
                          {signedPctVi(t.retPct, 1)}
                        </td>
                        <td
                          className={`py-1.5 pl-2 text-right font-semibold ${
                            t.pnlVnd >= 0 ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                          }`}
                        >
                          {signedVnd(t.pnlVnd)}
                        </td>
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
                  aria-label="Biểu đồ phân tán tuyến tính giữa số ngày nắm giữ và tỷ suất sinh lời thật của từng mã cổ phiếu đã chốt"
                  onMouseLeave={() => setHoveredTradeSym(null)}
                  className="h-[256px] w-full select-none overflow-visible"
                >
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

                  {/* Solid Y-Axis Gridlines & Honest Linear Ticks (Text Wears Muted/Ink Tokens) */}
                  {retBounds.ticks.map((tick, idx) => {
                    const y = yRet(tick)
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
                        <text
                          x={padL - 7}
                          y={y + 3}
                          textAnchor="end"
                          className="fill-[var(--color-muted)] font-mono text-[9.5px]"
                        >
                          {signedPctVi(tick, 0)}
                        </text>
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

                  {/* Stop-Loss Charter Reference Line (if within Y range) */}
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
                  <text
                    x={padL}
                    y={H - 6}
                    textAnchor="start"
                    className="fill-[var(--color-muted)] font-mono text-[9.5px]"
                  >
                    0N
                  </text>
                  <text
                    x={tPlusX}
                    y={H - 6}
                    textAnchor="middle"
                    className="fill-[var(--color-muted)] font-mono text-[9.5px]"
                  >
                    7N
                  </text>
                  <text
                    x={swingX}
                    y={H - 6}
                    textAnchor="middle"
                    className="fill-[var(--color-muted)] font-mono text-[9.5px]"
                  >
                    21N
                  </text>
                  <text
                    x={W - padR}
                    y={H - 6}
                    textAnchor="end"
                    className="fill-[var(--color-ink-2)] font-mono text-[9.5px] font-medium"
                  >
                    {maxDays} ngày
                  </text>

                  {/* Trade Marks: Strictly True (xDay, yRet) Coordinates + Dual Color/Shape Encoding + >=24px Hit Area */}
                  {scatterTrades.map((trade) => {
                    const cx = xDay(trade.holdingDays ?? 1)
                    const cy = yRet(trade.retPct)
                    const r = Math.max(5.5, Math.min(14, Math.sqrt(trade.investedVnd / maxCapital) * 14))
                    const isWin = trade.pnlVnd >= 0
                    const isActive = activeScatterTrade?.sym === trade.sym
                    const showDirectLabel =
                      isActive || trade.sym === bestTradeSym || trade.sym === worstTradeSym

                    return (
                      <g
                        key={trade.sym}
                        tabIndex={0}
                        role="button"
                        aria-label={`${trade.sym}: nắm giữ ${trade.holdingDays} ngày, tỷ suất ${signedPctVi(trade.retPct, 1)}, lãi lỗ ${signedVnd(trade.pnlVnd)}`}
                        onMouseEnter={() => setHoveredTradeSym(trade.sym)}
                        onFocus={() => setHoveredTradeSym(trade.sym)}
                        onClick={() => onSelectTradeForAudit(trade)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault()
                            onSelectTradeForAudit(trade)
                          }
                        }}
                        className="cursor-pointer focus:outline-none"
                      >
                        {/* >= 26px Invisible Hit Target */}
                        <circle cx={cx} cy={cy} r={Math.max(13, r + 4)} fill="transparent" />

                        {isWin ? (
                          <circle
                            cx={cx}
                            cy={cy}
                            r={r}
                            fill="var(--color-gain)"
                            fillOpacity={isActive ? 0.96 : 0.78}
                            stroke={isActive ? "var(--color-ink)" : "var(--color-surface)"}
                            strokeWidth={isActive ? 2 : 1.75}
                          />
                        ) : (
                          <polygon
                            points={`${cx},${cy - r * 1.15} ${cx + r * 1.15},${cy} ${cx},${cy + r * 1.15} ${cx - r * 1.15},${cy}`}
                            fill="var(--color-loss)"
                            fillOpacity={isActive ? 0.96 : 0.82}
                            stroke={isActive ? "var(--color-ink)" : "var(--color-surface)"}
                            strokeWidth={isActive ? 2 : 1.75}
                          />
                        )}

                        {showDirectLabel && (
                          <text
                            x={cx > W - padR - 36 ? cx - r - 5 : cx + r + 5}
                            y={cy + 3}
                            textAnchor={cx > W - padR - 36 ? "end" : "start"}
                            className="pointer-events-none fill-[var(--color-ink)] font-mono text-[9.5px] font-semibold"
                          >
                            {trade.sym}
                          </text>
                        )}
                      </g>
                    )
                  })}
                </svg>
              </div>
            )}

            {/* 3-Regime Summary Strip Aligned Under Scatter Zones (Eliminates Dead Whitespace) */}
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
                      onClick={() => reg.topSym && setHoveredTradeSym(reg.topSym)}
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
