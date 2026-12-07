"use client"

import React, { useMemo, useState } from "react"
import { ArrowUpRight } from "lucide-react"
import { Link } from "@/lib/router"
import { displayDate } from "@/lib/financial-date"
import { numeric, type RecordData } from "@/lib/agent-report"
import type { ApiProblem } from "@/lib/api/client"
import type { PortfolioSnapshot } from "@/lib/use-portfolio"
import type { ResearchThesisView } from "@/lib/research-analytics"
import {
  buildEquitySeries,
  buildMonthlyStats,
  buildSectorAttribution,
  fmtNumberVi,
  fmtPctVi,
  fmtShortDate,
  fmtVietnamDateTime,
  fmtVnd,
  normalizeOrdersAndRoundTrips,
  resolvePortfolioSector,
  shortVnd,
  signedPctVi,
  signedVnd,
  toFiniteNumber,
  type EquityWindowSize,
} from "@/lib/portfolio-analytics"
import {
  buildTradeScatterPoints,
  type TradeScatterPoint,
  type WarRoomTone,
} from "@/lib/war-room-analytics"
import { PortfolioEquityChart } from "../../portfolio/_components/PortfolioEquityChart"

export interface WarRoomFundViewProps {
  latestDataDate: string
  portfolio: PortfolioSnapshot | null
  positionHealth: RecordData[]
  liveResearchTheses: ResearchThesisView[]
  accountError: ApiProblem | null
  onRetryAccount: () => void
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
  if (tone === "mineral") {
    return "bg-[var(--color-soft)] text-[var(--color-mineral)] border border-[var(--color-line)]"
  }
  return "bg-[var(--color-paper)] text-[var(--color-ink-2)] border border-[var(--color-line)]"
}

interface UnifiedFundTradeRow {
  key: string
  symbol: string
  sectorLabel: string
  isOpen: boolean
  statusLabel: string
  statusTone: WarRoomTone
  qty: number
  entryPrice: number
  currentOrExitPrice: number | null
  investedVnd: number
  holdText: string
  pnlVnd: number | null
  retPct: number | null
}

interface ScatterLabelLayout {
  x: number
  y: number
  anchor: "start" | "middle" | "end"
  leader: boolean
}

function scatterBox(
  x: number,
  y: number,
  anchor: "start" | "middle" | "end",
  text: string
) {
  const w = Math.max(22, text.length * 6.4 + 2)
  const h = 11.5
  const x0 = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2
  return { x0, x1: x0 + w, y0: y - h + 2, y1: y + 2 }
}

function rectOverlap(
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

function rectHitsCircle(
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

export function WarRoomFundView({
  latestDataDate,
  portfolio,
  positionHealth,
  liveResearchTheses,
  accountError,
  onRetryAccount,
}: WarRoomFundViewProps) {
  const [fundWindowSize, setFundWindowSize] = useState<EquityWindowSize>("all")
  const [activeMonthIdx, setActiveMonthIdx] = useState<number | null>(null)
  const [activeTradeKey, setActiveTradeKey] = useState<string | null>(null)
  const [ledgerView, setLedgerView] = useState<"positions" | "orders">("positions")
  const [tradeFilter, setTradeFilter] = useState<"all" | "open" | "closed">("all")
  const [ordersPage, setOrdersPage] = useState(0)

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

  const equityMeta = useMemo(() => {
    if (!portfolio?.performance?.equityCurve?.length) return null
    return buildEquitySeries(
      portfolio.performance.equityCurve,
      portfolio.performance.benchmarkCurve,
      fundOpeningCash,
      "all"
    )
  }, [portfolio, fundOpeningCash])

  const lastEqPt = equityMeta?.series?.[equityMeta.series.length - 1] ?? null

  const monthlyStats = useMemo(
    () => buildMonthlyStats(portfolio?.performance?.equityCurve ?? [], fundOpeningCash),
    [portfolio?.performance?.equityCurve, fundOpeningCash]
  )

  const sectorAttribution = useMemo(
    () =>
      buildSectorAttribution(
        portfolio?.positions ?? [],
        fundOrdersData.closedTrades,
        "all"
      ).sort((a, b) => b.pnlVnd - a.pnlVnd),
    [portfolio?.positions, fundOrdersData.closedTrades]
  )

  const tradeScatterPoints = useMemo<TradeScatterPoint[]>(
    () =>
      buildTradeScatterPoints({
        positions: portfolio?.positions ?? [],
        closedTrades: fundOrdersData.closedTrades,
        normalizedOrders: fundOrdersData.normalizedOrders,
        referenceDate: latestDataDate,
        resolveSectorLabel: (sym, raw) => resolvePortfolioSector(sym, raw).label,
      }),
    [portfolio?.positions, fundOrdersData.closedTrades, fundOrdersData.normalizedOrders, latestDataDate]
  )

  const researchByTicker = useMemo(() => {
    const m = new Map<string, ResearchThesisView>()
    for (const r of liveResearchTheses) m.set(r.ticker.toUpperCase(), r)
    return m
  }, [liveResearchTheses])

  const healthByTicker = useMemo(() => {
    const m = new Map<string, { status: string; distStopPct: number | null }>()
    for (const row of positionHealth) {
      const t = String(row.ticker || "").trim().toUpperCase()
      if (!t) continue
      m.set(t, {
        status: String(row.thesis_health_status || "").toUpperCase(),
        distStopPct: numeric(row.distance_to_stop_loss_pct),
      })
    }
    return m
  }, [positionHealth])

  const closedWinTrades = useMemo(
    () => fundOrdersData.closedTrades.filter((t) => t.pnlVnd >= 0),
    [fundOrdersData.closedTrades]
  )
  const closedLossTrades = useMemo(
    () => fundOrdersData.closedTrades.filter((t) => t.pnlVnd < 0),
    [fundOrdersData.closedTrades]
  )
  const closedWinRatePct =
    fundOrdersData.closedTrades.length > 0
      ? (closedWinTrades.length / fundOrdersData.closedTrades.length) * 100
      : null
  const profitFactor =
    fundOrdersData.totalCutLossVnd < 0 && fundOrdersData.totalGrossWinVnd > 0
      ? fundOrdersData.totalGrossWinVnd / Math.abs(fundOrdersData.totalCutLossVnd)
      : null
  const avgWinHoldDays =
    closedWinTrades.length > 0
      ? closedWinTrades.reduce((s, t) => s + (t.holdingDays ?? 0), 0) / closedWinTrades.length
      : null
  const avgLossHoldDays =
    closedLossTrades.length > 0
      ? closedLossTrades.reduce((s, t) => s + (t.holdingDays ?? 0), 0) / closedLossTrades.length
      : null

  const unifiedTradeRows = useMemo<UnifiedFundTradeRow[]>(() => {
    const openRows: UnifiedFundTradeRow[] = (portfolio?.positions ?? []).map((pos) => {
      const sector = resolvePortfolioSector(pos.symbol, pos.sector)
      return {
        key: `open-${pos.symbol}`,
        symbol: pos.symbol.toUpperCase(),
        sectorLabel: sector.label,
        isOpen: true,
        statusLabel: "Đang nắm giữ",
        statusTone: "mineral",
        qty: pos.quantity,
        entryPrice: pos.avgPrice,
        currentOrExitPrice: pos.currentPrice,
        investedVnd: pos.costBasis ?? pos.avgPrice * pos.quantity,
        holdText: "Đang mở",
        pnlVnd: pos.pnl,
        retPct: pos.pnlPercent,
      }
    })

    const closedRows: UnifiedFundTradeRow[] = fundOrdersData.closedTrades
      .toSorted((a, b) => b.pnlVnd - a.pnlVnd)
      .map((t) => {
        const won = t.pnlVnd >= 0
        const dateSpan =
          t.firstDate && t.lastDate
            ? `${fmtShortDate(t.firstDate)} → ${fmtShortDate(t.lastDate)}`
            : ""
        return {
          key: `closed-${t.sym}`,
          symbol: t.sym.toUpperCase(),
          sectorLabel: t.sectorLabel,
          isOpen: false,
          statusLabel: won ? "Đã chốt lời" : "Cắt lỗ kỷ luật",
          statusTone: won ? "gain" : "loss",
          qty: t.matchedQty,
          entryPrice: t.avgBuy,
          currentOrExitPrice: t.avgSell,
          investedVnd: t.investedVnd,
          holdText:
            t.holdingDays !== null
              ? `${t.holdingDays}N${dateSpan ? ` (${dateSpan})` : ""}`
              : dateSpan || "Đã đóng",
          pnlVnd: t.pnlVnd,
          retPct: t.retPct,
        }
      })

    if (tradeFilter === "open") return openRows
    if (tradeFilter === "closed") return closedRows
    return [...openRows, ...closedRows]
  }, [portfolio?.positions, fundOrdersData.closedTrades, tradeFilter])

  const filledOrdersList = useMemo(
    () =>
      fundOrdersData.normalizedOrders
        .filter((o) => o.filledQuantity > 0)
        .reverse(),
    [fundOrdersData.normalizedOrders]
  )
  const ordersPageSize = 10
  const ordersTotalPages = Math.max(1, Math.ceil(filledOrdersList.length / ordersPageSize))
  const safeOrdersPage = Math.min(ordersPage, ordersTotalPages - 1)
  const pagedOrders = filledOrdersList.slice(
    safeOrdersPage * ordersPageSize,
    (safeOrdersPage + 1) * ordersPageSize
  )

  const cashAllocPct =
    fundNav !== null && fundNav > 0 ? Math.min(100, Math.max(0, (fundCash / fundNav) * 100)) : 0
  const stockAllocPct = Math.max(0, 100 - cashAllocPct)

  const curveStartDate = portfolio?.performance?.equityCurve?.[0]?.date
  const curveEndDate =
    portfolio?.performance?.equityCurve?.[portfolio.performance.equityCurve.length - 1]?.date

  const focusedScatter = useMemo<TradeScatterPoint | null>(() => {
    if (tradeScatterPoints.length === 0) return null
    if (activeTradeKey) {
      const found = tradeScatterPoints.find((p) => p.key === activeTradeKey)
      if (found) return found
    }
    return tradeScatterPoints.toSorted((a, b) => b.retPct - a.retPct)[0] ?? null
  }, [tradeScatterPoints, activeTradeKey])

  const focusedMonth =
    activeMonthIdx !== null && monthlyStats[activeMonthIdx]
      ? monthlyStats[activeMonthIdx]
      : monthlyStats[monthlyStats.length - 1] ?? null

  if (accountError && !portfolio) {
    return (
      <div className="px-5 py-14 text-center bg-[var(--color-surface)]">
        <p className="text-[13px] text-[var(--color-loss)]">
          Không tải được dữ liệu Quỹ mẫu AI: {accountError.message}
        </p>
        <button
          type="button"
          onClick={onRetryAccount}
          className="mt-3 rounded-[6px] border border-[var(--color-line)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--color-ink)] hover:border-[var(--color-ink)]"
        >
          Thử lại
        </button>
      </div>
    )
  }

  if (!portfolio || !fundSummary) {
    return (
      <div className="px-5 py-14 text-center text-[12.5px] text-[var(--color-muted)] bg-[var(--color-surface)]">
        Đang đồng bộ báo cáo kiểm chứng Quỹ mẫu AI 1 tỷ ₫…
      </div>
    )
  }

  const totalTradeRowsCount = portfolio.positions.length + fundOrdersData.closedTrades.length

  return (
    <div className="w-full min-w-0 overflow-x-hidden divide-y divide-[var(--color-line)] bg-[var(--color-surface)]">
      {/* TOP FUND HEADLINE STRIP: 5 Institutional Stat Tiles (Proportional Display Numerals) */}
      <section
        aria-label="Chỉ số tổng quan Quỹ mẫu AI 1 tỷ đồng"
        className="grid grid-cols-2 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)] bg-[var(--color-paper)]/40"
      >
        <div className="col-span-2 lg:col-span-3 px-5 py-3">
          <div className="text-[11px] text-[var(--color-muted)]">
            NAV Quỹ mẫu AI · Lũy kế {curveStartDate && curveEndDate ? `${fmtShortDate(curveStartDate)}–${fmtShortDate(curveEndDate)}` : "1 tỷ ₫"}
          </div>
          <div className="mt-1 text-[22px] font-semibold leading-none tracking-[-0.02em] text-[var(--color-ink)]">
            {fmtVnd(fundNav)}
          </div>
          <div
            className={`mt-1 font-mono text-[11.5px] font-semibold tabular-nums ${
              (fundTotalPnl ?? 0) > 0
                ? "text-[var(--color-gain)]"
                : (fundTotalPnl ?? 0) < 0
                  ? "text-[var(--color-loss)]"
                  : "text-[var(--color-ink)]"
            }`}
          >
            {signedVnd(fundTotalPnl)} ({signedPctVi(fundReturnPct, 2)})
          </div>
        </div>

        <div className="lg:col-span-2 px-4 py-3">
          <div className="text-[11px] text-[var(--color-muted)]">Vượt VN-Index ({equityMeta?.series.length ?? 0}P)</div>
          <div
            className={`mt-1 text-[22px] font-semibold leading-none tracking-tight ${
              (lastEqPt?.alphaSpreadPct ?? fundAlpha ?? 0) >= 0
                ? "text-[var(--color-gain)]"
                : "text-[var(--color-loss)]"
            }`}
          >
            {lastEqPt
              ? signedPctVi(lastEqPt.alphaSpreadPct, 2)
              : fundAlpha !== null
                ? signedPctVi(fundAlpha, 2)
                : "—"}
          </div>
          <div className="mt-1 font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
            {lastEqPt ? `VNI cùng kỳ ${signedPctVi(lastEqPt.vniRetPct, 2)}` : "So với chuẩn VN-Index"}
          </div>
        </div>

        <div className="lg:col-span-2 px-4 py-3">
          <div className="text-[11px] text-[var(--color-muted)]">Tỷ lệ thắng · Hệ số L/L</div>
          <div className="mt-1 flex items-baseline gap-1.5 whitespace-nowrap">
            <span className="text-[22px] font-semibold leading-none tracking-tight text-[var(--color-gain)]">
              {closedWinRatePct !== null ? fmtPctVi(closedWinRatePct, 1) : "—"}
            </span>
            {profitFactor !== null && (
              <span className="font-mono text-[12px] font-semibold text-[var(--color-ink)] tabular-nums">
                · {fmtNumberVi(profitFactor, 2)}×
              </span>
            )}
          </div>
          <div className="mt-1 font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
            {closedWinTrades.length} chốt lời · {closedLossTrades.length} cắt lỗ
          </div>
        </div>

        <div className="lg:col-span-2 px-4 py-3">
          <div className="text-[11px] text-[var(--color-muted)]">Rủi ro &amp; Phòng thủ</div>
          <div className="mt-1 flex items-baseline gap-2 whitespace-nowrap font-mono text-[13px] tabular-nums">
            <span title="Tỷ suất sinh lời điều chỉnh theo biến động">
              <span className="font-sans text-[10.5px] text-[var(--color-muted)]">Sharpe </span>
              <strong className="font-semibold text-[var(--color-ink)]">{fmtNumberVi(fundSharpe, 2)}</strong>
            </span>
            <span className="text-[var(--color-line-strong)]">|</span>
            <span title="Độ nhạy theo VN-Index (0,06 = ít bị ảnh hưởng khi VNI giảm)">
              <span className="font-sans text-[10.5px] text-[var(--color-muted)]">Beta </span>
              <strong className="font-semibold text-[var(--color-ink)]">{fmtNumberVi(fundBeta, 2)}</strong>
            </span>
          </div>
          <div className="mt-1.5 font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
            Sụt giảm tối đa:{" "}
            <strong className="font-medium text-[var(--color-ink)]">
              {fundMaxDd !== null ? fmtPctVi(-Math.abs(fundMaxDd), 2) : "—"}
            </strong>
          </div>
        </div>

        <div className="col-span-2 lg:col-span-3 px-4 py-3 flex flex-col justify-between">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[11px] text-[var(--color-muted)]">Cơ cấu tiền / cổ phiếu</span>
            <Link
              to="/portfolio"
              className="text-[11.5px] font-medium text-[var(--color-mineral)] hover:underline whitespace-nowrap"
            >
              Danh mục cá nhân →
            </Link>
          </div>
          <div className="mt-1 flex items-baseline gap-2 font-mono text-[13px] tabular-nums">
            <strong className="text-[16px] font-semibold text-[var(--color-ink)]">
              {fmtPctVi(cashAllocPct, 1)} tiền mặt
            </strong>
            <span className="text-[var(--color-muted)]">·</span>
            <span className="text-[var(--color-ink-2)]">{fmtPctVi(stockAllocPct, 1)} cổ phiếu</span>
          </div>
          <div className="mt-1 font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
            {shortVnd(fundCash)} tiền · {shortVnd(fundMarketValue)} ({portfolio.positions.length} mã mở)
          </div>
        </div>
      </section>

      {/* TẦNG 1: Equity Curve vs VN-Index (8/12) + Vertical Diverging Monthly Return Columns & Accounting (4/12) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)]">
        {/* LEFT 8/12: Full-Size PortfolioEquityChart */}
        <section
          aria-label="Đường cong NAV Quỹ mẫu AI so với VN-Index và mức sụt giảm"
          className="lg:col-span-8 min-w-0 px-5 py-4"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-[var(--color-ink)]">
                Đường cong Tài sản Quỹ mẫu AI &amp; Sụt giảm từ Đỉnh
              </h2>
              <p className="mt-0.5 text-[11.5px] text-[var(--color-muted)]">
                Tài khoản mô phỏng 1 tỷ ₫ vận hành tự động theo khuyến nghị của AI Committee — độc lập với danh mục cá nhân
              </p>
            </div>
            <span className="font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
              {curveStartDate && curveEndDate
                ? `${displayDate(curveStartDate)} → ${displayDate(curveEndDate)}`
                : ""}
            </span>
          </div>

          <PortfolioEquityChart
            curvePoints={portfolio.performance.equityCurve}
            benchmarkPoints={portfolio.performance.benchmarkCurve}
            openingCash={fundOpeningCash}
            currentNav={fundNav}
            windowSize={fundWindowSize}
            onWindowSizeChange={setFundWindowSize}
          />
        </section>

        {/* RIGHT 4/12: Vertical Diverging Monthly Return Column Chart + Clean Accounting */}
        <section
          aria-label="Lợi nhuận theo từng tháng và đối soát kế toán quỹ mẫu"
          className="lg:col-span-4 min-w-0 px-5 py-4 flex flex-col justify-between gap-4"
        >
          {/* Vertical Diverging Column Chart for Monthly Returns (NO Horizontal Progress Bars!) */}
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-[13px] font-semibold text-[var(--color-ink)]">
                Lợi nhuận theo từng tháng
              </h2>
              {focusedMonth && (
                <span className="font-mono text-[11px] tabular-nums whitespace-nowrap">
                  <span className="text-[var(--color-muted)]">{focusedMonth.label}: </span>
                  <strong
                    className={
                      focusedMonth.retPct > 0
                        ? "text-[var(--color-gain)]"
                        : focusedMonth.retPct < 0
                          ? "text-[var(--color-loss)]"
                          : "text-[var(--color-ink)]"
                    }
                  >
                    {signedPctVi(focusedMonth.retPct, 2)} ({shortVnd(focusedMonth.deltaVnd, true)})
                  </strong>
                </span>
              )}
            </div>

            {monthlyStats.length > 0 && (
              <div className="mt-2">
                <svg
                  viewBox="0 0 360 142"
                  role="img"
                  aria-label="Biểu đồ cột đứng lợi nhuận theo từng tháng của Quỹ mẫu AI đối xứng quanh trục 0 phần trăm"
                  onMouseLeave={() => setActiveMonthIdx(null)}
                  className="h-[142px] w-full select-none overflow-visible"
                >
                  {(() => {
                    const visibleMonths = monthlyStats.slice(-6)
                    const maxPos = Math.max(1.5, ...visibleMonths.map((m) => Math.max(0, m.retPct)))
                    const maxNeg = Math.max(1.0, ...visibleMonths.map((m) => Math.max(0, -m.retPct)))
                    const topPad = 20
                    const botPad = 40
                    const plotH = 142 - topPad - botPad
                    const zeroY = topPad + (maxPos / (maxPos + maxNeg)) * plotH
                    const padL = 12
                    const padR = 12
                    const colSlot = (360 - padL - padR) / Math.max(1, visibleMonths.length)
                    const barW = Math.min(24, Math.max(12, colSlot * 0.44))

                    return (
                      <g>
                        <line
                          x1={padL}
                          y1={zeroY}
                          x2={360 - padR}
                          y2={zeroY}
                          stroke="var(--color-line-strong)"
                          strokeWidth="1"
                        />
                        {visibleMonths.map((m, idx) => {
                          const realIdx = monthlyStats.length - visibleMonths.length + idx
                          const cx = padL + idx * colSlot + colSlot / 2
                          const isPos = m.retPct >= 0
                          const h = isPos
                            ? Math.max(3, (m.retPct / maxPos) * (zeroY - topPad))
                            : Math.max(3, (Math.abs(m.retPct) / maxNeg) * (topPad + plotH - zeroY))
                          const fill = isPos ? "#1F8A68" : "#B83B5E"
                          const isActive = activeMonthIdx === realIdx
                          // Rounded 4px at data-end, square at baseline 0 (dataviz mark spec!)
                          const d = isPos
                            ? `M ${(cx - barW / 2).toFixed(1)} ${zeroY.toFixed(1)} L ${(cx - barW / 2).toFixed(1)} ${(zeroY - h + 4).toFixed(1)} Q ${(cx - barW / 2).toFixed(1)} ${(zeroY - h).toFixed(1)} ${(cx - barW / 2 + 4).toFixed(1)} ${(zeroY - h).toFixed(1)} L ${(cx + barW / 2 - 4).toFixed(1)} ${(zeroY - h).toFixed(1)} Q ${(cx + barW / 2).toFixed(1)} ${(zeroY - h).toFixed(1)} ${(cx + barW / 2).toFixed(1)} ${(zeroY - h + 4).toFixed(1)} L ${(cx + barW / 2).toFixed(1)} ${zeroY.toFixed(1)} Z`
                            : `M ${(cx - barW / 2).toFixed(1)} ${zeroY.toFixed(1)} L ${(cx - barW / 2).toFixed(1)} ${(zeroY + h - 4).toFixed(1)} Q ${(cx - barW / 2).toFixed(1)} ${(zeroY + h).toFixed(1)} ${(cx - barW / 2 + 4).toFixed(1)} ${(zeroY + h).toFixed(1)} L ${(cx + barW / 2 - 4).toFixed(1)} ${(zeroY + h).toFixed(1)} Q ${(cx + barW / 2).toFixed(1)} ${(zeroY + h).toFixed(1)} ${(cx + barW / 2).toFixed(1)} ${(zeroY + h - 4).toFixed(1)} L ${(cx + barW / 2).toFixed(1)} ${zeroY.toFixed(1)} Z`

                          return (
                            <g
                              key={m.yearMonth}
                              onMouseEnter={() => setActiveMonthIdx(realIdx)}
                              className="cursor-pointer"
                            >
                              <rect x={cx - colSlot / 2} y={0} width={colSlot} height={142} fill="transparent" />
                              <path d={d} fill={fill} fillOpacity={isActive ? 1 : 0.78} />
                              <text
                                x={cx}
                                y={isPos ? zeroY - h - 5 : zeroY + h + 12}
                                textAnchor="middle"
                                className="fill-[var(--color-ink)] font-mono text-[9.5px] font-semibold"
                              >
                                {signedPctVi(m.retPct, 1)}
                              </text>
                              <text
                                x={cx}
                                y={136}
                                textAnchor="middle"
                                className="fill-[var(--color-muted)] font-mono text-[9px]"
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
              </div>
            )}
          </div>

          {/* Honest Accounting Reconciliation */}
          <div className="pt-3 border-t border-[var(--color-line)]">
            <h3 className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[var(--color-muted)] mb-2">
              Đối soát kế toán quỹ mẫu
            </h3>
            <dl className="space-y-1.5 text-[12px]">
              <div className="flex items-baseline justify-between gap-2 whitespace-nowrap">
                <dt className="text-[var(--color-ink-2)]">Vốn gốc ban đầu</dt>
                <span className="flex-1 border-b border-dotted border-[var(--color-line)]" />
                <dd className="font-mono font-medium text-[var(--color-ink)] tabular-nums">
                  {fmtVnd(fundOpeningCash)}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-2 whitespace-nowrap">
                <dt className="text-[var(--color-ink-2)]">Lãi / lỗ đã tất toán (ròng)</dt>
                <span className="flex-1 border-b border-dotted border-[var(--color-line)]" />
                <dd
                  className={`font-mono font-semibold tabular-nums ${
                    (fundRealizedPnl ?? 0) >= 0 ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                  }`}
                >
                  {signedVnd(fundRealizedPnl)}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-2 whitespace-nowrap">
                <dt className="text-[var(--color-ink-2)]">Lãi / lỗ vị thế đang mở</dt>
                <span className="flex-1 border-b border-dotted border-[var(--color-line)]" />
                <dd
                  className={`font-mono font-semibold tabular-nums ${
                    (fundUnrealizedPnl ?? 0) >= 0 ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                  }`}
                >
                  {signedVnd(fundUnrealizedPnl)}
                </dd>
              </div>
              {fundFees !== null && fundFees > 0 && (
                <div className="flex items-baseline justify-between gap-2 text-[11px] whitespace-nowrap">
                  <dt className="text-[var(--color-muted)]">Phí &amp; thuế đã nộp ({fundOrdersData.filledOrdersCount} lệnh)</dt>
                  <span className="flex-1 border-b border-dotted border-[var(--color-line)]/60" />
                  <dd className="font-mono text-[var(--color-muted)] tabular-nums">
                    −{fmtVnd(fundFees)}
                  </dd>
                </div>
              )}
            </dl>
          </div>
        </section>
      </div>

      {/* TẦNG 2: Trade Discipline Bubble Scatter (6/12) + Sector Lollipop & Open Position Health (6/12) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)]">
        {/* LEFT 6/12: Trade Discipline Scatter Plot (Holding Days vs Return %) */}
        <section
          aria-label="Bản đồ kỷ luật giao dịch: thời gian nắm giữ và tỷ suất sinh lời"
          className="lg:col-span-6 min-w-0 px-5 py-4 flex flex-col justify-between gap-3"
        >
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2 className="text-[13.5px] font-semibold text-[var(--color-ink)]">
                  Bản đồ Kỷ luật Giao dịch: Số ngày giữ × Lãi / Lỗ (%)
                </h2>
                <p className="mt-0.5 text-[11.5px] text-[var(--color-muted)]">
                  Chứng minh nguyên tắc cắt lỗ nhanh và gồng lãi dài trên toàn bộ {tradeScatterPoints.length} vị thế thực tế
                </p>
              </div>
              <div className="flex items-center gap-2.5 text-[10.5px] text-[var(--color-muted)]">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-[#1F8A68]" /> Chốt lời
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-[#B83B5E]" /> Cắt lỗ
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full border-[1.5px] border-[#2B6CB0] bg-[var(--color-surface)]" /> Đang mở
                </span>
              </div>
            </div>

            {tradeScatterPoints.length > 0 && (
              <div className="mt-2.5">
                <svg
                  viewBox="0 0 540 250"
                  role="img"
                  aria-label="Biểu đồ phân tán đối chiếu số ngày nắm giữ và phần trăm lãi lỗ của các thương vụ Quỹ mẫu AI"
                  className="h-[250px] w-full select-none overflow-visible"
                >
                  {(() => {
                    const padL = 44
                    const padR = 26
                    const padT = 16
                    const padB = 42
                    const plotW = 540 - padL - padR
                    const plotH = 250 - padT - padB
                    const maxDays = Math.max(30, ...tradeScatterPoints.map((p) => p.holdingDays)) + 5
                    const maxRet = Math.max(12, Math.ceil(Math.max(...tradeScatterPoints.map((p) => p.retPct)) / 5) * 5 + 3)
                    const minRet = Math.min(-8, Math.floor(Math.min(...tradeScatterPoints.map((p) => p.retPct)) / 5) * 5 - 2)
                    const maxCap = Math.max(1, ...tradeScatterPoints.map((p) => p.capitalVnd))

                    const toX = (d: number) => padL + (d / maxDays) * plotW
                    const toY = (r: number) =>
                      padT + plotH - ((r - minRet) / Math.max(1, maxRet - minRet)) * plotH

                    const stopZoneY = toY(-5)

                    // Deterministic collision-free label solver with clean leader lines when clusters overlap
                    const nodes = tradeScatterPoints.map((pt) => ({
                      pt,
                      cx: toX(pt.holdingDays),
                      cy: toY(pt.retPct),
                      r: Math.min(10, Math.max(5.5, 5 + Math.sqrt(pt.capitalVnd / maxCap) * 4.5)),
                    }))

                    const labelLayouts = new Map<string, ScatterLabelLayout>()
                    const placedBoxes: { x0: number; x1: number; y0: number; y1: number }[] = []
                    const ordered = nodes.toSorted((a, b) => a.cx - b.cx || b.cy - a.cy)

                    for (const n of ordered) {
                      const candidates: ScatterLabelLayout[] = [
                        { x: n.cx + n.r + 5, y: n.cy + 3, anchor: "start", leader: false },
                        { x: n.cx - n.r - 5, y: n.cy + 3, anchor: "end", leader: false },
                        { x: n.cx, y: n.cy - n.r - 5, anchor: "middle", leader: false },
                        { x: n.cx, y: n.cy + n.r + 11, anchor: "middle", leader: false },
                        { x: n.cx + n.r + 18, y: n.cy - n.r - 10, anchor: "start", leader: true },
                        { x: n.cx + n.r + 18, y: n.cy + n.r + 14, anchor: "start", leader: true },
                        { x: n.cx - n.r - 18, y: n.cy - n.r - 10, anchor: "end", leader: true },
                        { x: n.cx - n.r - 18, y: n.cy + n.r + 14, anchor: "end", leader: true },
                        { x: n.cx + n.r + 34, y: n.cy - n.r - 18, anchor: "start", leader: true },
                        { x: n.cx - n.r - 34, y: n.cy - n.r - 18, anchor: "end", leader: true },
                        { x: n.cx + n.r + 34, y: n.cy + n.r + 20, anchor: "start", leader: true },
                        { x: n.cx - n.r - 34, y: n.cy + n.r + 20, anchor: "end", leader: true },
                      ]

                      let picked: { cand: ScatterLabelLayout; box: ReturnType<typeof scatterBox> } | null = null

                      for (const cand of candidates) {
                        const box = scatterBox(cand.x, cand.y, cand.anchor, n.pt.symbol)
                        if (
                          box.x0 < padL + 2 ||
                          box.x1 > padL + plotW - 2 ||
                          box.y0 < padT + 1 ||
                          box.y1 > padT + plotH - 1
                        ) {
                          continue
                        }
                        if (placedBoxes.some((b) => rectOverlap(box, b, 5, 4))) continue
                        if (nodes.some((other) => rectHitsCircle(box, other.cx, other.cy, other.r + 3.5))) {
                          continue
                        }
                        picked = { cand, box }
                        break
                      }

                      if (!picked) {
                        const fallback = candidates[0]
                        picked = {
                          cand: fallback,
                          box: scatterBox(fallback.x, fallback.y, fallback.anchor, n.pt.symbol),
                        }
                      }

                      placedBoxes.push(picked.box)
                      labelLayouts.set(n.pt.key, picked.cand)
                    }

                    return (
                      <g>
                        {/* Subtle Stop-Loss Zone Wash below -5% */}
                        {stopZoneY < padT + plotH && (
                          <rect
                            x={padL}
                            y={stopZoneY}
                            width={plotW}
                            height={padT + plotH - stopZoneY}
                            fill="#B83B5E"
                            fillOpacity="0.045"
                          />
                        )}

                        {/* Horizontal Hairlines */}
                        {[minRet, -5, 0, Math.round(maxRet / 2), maxRet].map((tick, i) => {
                          const y = toY(tick)
                          if (y < padT - 2 || y > padT + plotH + 2) return null
                          return (
                            <g key={`ty-${i}`}>
                              <line
                                x1={padL}
                                y1={y}
                                x2={padL + plotW}
                                y2={y}
                                stroke={tick === 0 ? "var(--color-line-strong)" : "var(--color-line)"}
                                strokeWidth={tick === 0 ? "1" : "0.75"}
                              />
                              <text
                                x={padL - 6}
                                y={y + 3}
                                textAnchor="end"
                                className="fill-[var(--color-muted)] font-mono text-[9px]"
                              >
                                {tick > 0 ? `+${tick}%` : tick < 0 ? `−${Math.abs(tick)}%` : "0%"}
                              </text>
                            </g>
                          )
                        })}

                        <text
                          x={padL + plotW - 4}
                          y={stopZoneY - 4}
                          textAnchor="end"
                          className="fill-[var(--color-loss)] font-sans text-[8.5px]"
                        >
                          Vùng cắt lỗ kỷ luật (−5%)
                        </text>

                        {/* X-Axis Day Ticks (Row 1) + Centered Axis Title (Row 2 — Zero Overlap!) */}
                        {[0, 15, 30, 45].filter((d) => d <= maxDays).map((d) => {
                          const x = toX(d)
                          return (
                            <g key={`tx-${d}`}>
                              <line x1={x} y1={padT} x2={x} y2={padT + plotH} stroke="var(--color-line)" strokeOpacity="0.5" strokeWidth="0.75" />
                              <text x={x} y={padT + plotH + 14} textAnchor="middle" className="fill-[var(--color-muted)] font-mono text-[9px]">
                                {d}N
                              </text>
                            </g>
                          )
                        })}
                        <text
                          x={padL + plotW / 2}
                          y={250 - 6}
                          textAnchor="middle"
                          className="fill-[var(--color-muted)] font-sans text-[9px]"
                        >
                          Số ngày nắm giữ (ngày lịch) →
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

                        {/* Trade Bubbles with 2px Surface Ring */}
                        {nodes.map(({ pt, cx, cy, r }) => {
                          const isFocused = focusedScatter?.key === pt.key
                          const color = pt.isOpen
                            ? "#2B6CB0"
                            : pt.retPct >= 0
                              ? "#1F8A68"
                              : "#B83B5E"

                          return (
                            <g
                              key={pt.key}
                              tabIndex={0}
                              role="button"
                              aria-label={`${pt.symbol}: ${pt.statusLabel}, giữ ${pt.holdingDays} ngày, ${signedPctVi(pt.retPct, 1)}`}
                              onMouseEnter={() => setActiveTradeKey(pt.key)}
                              onFocus={() => setActiveTradeKey(pt.key)}
                              onClick={() => setActiveTradeKey(pt.key)}
                              className="cursor-pointer focus:outline-none"
                            >
                              <circle cx={cx} cy={cy} r="13" fill="transparent" />
                              {isFocused && (
                                <circle cx={cx} cy={cy} r={r + 4.5} fill={color} fillOpacity="0.16" />
                              )}
                              <circle
                                cx={cx}
                                cy={cy}
                                r={isFocused ? r + 1 : r}
                                fill={pt.isOpen ? "var(--color-surface)" : color}
                                fillOpacity={pt.isOpen ? 1 : isFocused ? 1 : 0.85}
                                stroke={pt.isOpen ? color : "var(--color-surface)"}
                                strokeWidth="2"
                              />
                            </g>
                          )
                        })}

                        {/* Collision-Free Ticker Labels Rendered on Top Layer */}
                        {nodes.map(({ pt }) => {
                          const lbl = labelLayouts.get(pt.key)
                          if (!lbl) return null
                          const isFocused = focusedScatter?.key === pt.key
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
                              className={`pointer-events-none font-mono text-[10px] ${
                                isFocused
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
          </div>

          {/* Focused Trade Detail Bar + Average Hold Insight */}
          <div className="pt-2.5 border-t border-[var(--color-line)]/80 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
            {focusedScatter ? (
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="font-mono font-bold text-[var(--color-ink)]">{focusedScatter.symbol}</span>
                <span className="text-[var(--color-muted)]">{focusedScatter.statusLabel}</span>
                <span className="font-mono text-[var(--color-ink-2)] tabular-nums">
                  {focusedScatter.holdingDays}N · {fmtNumberVi(focusedScatter.entryPrice)} → {fmtNumberVi(focusedScatter.exitOrCurrentPrice)} ₫
                </span>
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    focusedScatter.retPct >= 0 ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                  }`}
                >
                  {signedPctVi(focusedScatter.retPct, 1)} ({shortVnd(focusedScatter.pnlVnd, true)})
                </span>
              </div>
            ) : null}
            {avgWinHoldDays !== null && avgLossHoldDays !== null && (
              <span className="font-mono text-[10.5px] text-[var(--color-muted)] tabular-nums whitespace-nowrap">
                TB giữ lệnh thắng: {fmtNumberVi(avgWinHoldDays, 0)}N · Cắt lỗ: {fmtNumberVi(avgLossHoldDays, 0)}N
              </span>
            )}
          </div>
        </section>

        {/* RIGHT 6/12: Diverging Sector Attribution Lollipop (Top) + Open Positions Health (Bottom) */}
        <section
          aria-label="Đóng góp theo nhóm ngành và giám sát vị thế đang mở"
          className="lg:col-span-6 min-w-0 px-5 py-4 flex flex-col justify-between gap-4"
        >
          {/* Top Half: Diverging Sector P&L Lollipop Chart (NO Progress Bars!) */}
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-[13.5px] font-semibold text-[var(--color-ink)]">
                Đóng góp Lãi / Lỗ theo Nhóm ngành
              </h2>
              <span className="font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
                {sectorAttribution.length} ngành đã giải ngân
              </span>
            </div>

            {sectorAttribution.length > 0 && (
              <div className="mt-2.5">
                <svg
                  viewBox={`0 0 540 ${Math.max(120, sectorAttribution.length * 25 + 16)}`}
                  role="img"
                  aria-label="Biểu đồ lollipop đối xứng lãi lỗ của Quỹ mẫu AI theo từng nhóm ngành quanh trục 0 đồng"
                  className="w-full select-none overflow-visible"
                  style={{ height: `${Math.max(120, sectorAttribution.length * 25 + 16)}px` }}
                >
                  {(() => {
                    const labelW = 186
                    const rightPad = 142
                    const plotW = 540 - labelW - rightPad
                    const maxPos = Math.max(1_000_000, ...sectorAttribution.map((s) => Math.max(0, s.pnlVnd)))
                    const maxNeg = Math.max(1_000_000, ...sectorAttribution.map((s) => Math.max(0, -s.pnlVnd)))
                    const zeroRatio = Math.min(0.42, Math.max(0.24, maxNeg / (maxPos + maxNeg)))
                    const zeroX = labelW + plotW * zeroRatio
                    const posScale = (plotW * (1 - zeroRatio)) / maxPos
                    const negScale = (plotW * zeroRatio) / maxNeg
                    const rowH = 25

                    return (
                      <g>
                        <line
                          x1={zeroX}
                          y1={4}
                          x2={zeroX}
                          y2={4 + sectorAttribution.length * rowH}
                          stroke="var(--color-line-strong)"
                          strokeWidth="1"
                        />
                        {sectorAttribution.map((sec, idx) => {
                          const cy = 16 + idx * rowH
                          const pos = sec.pnlVnd >= 0
                          const endX = pos
                            ? zeroX + sec.pnlVnd * posScale
                            : zeroX + sec.pnlVnd * negScale
                          const color = pos ? "#1F8A68" : "#B83B5E"
                          return (
                            <g key={sec.sectorCode}>
                              <line
                                x1={labelW}
                                y1={cy}
                                x2={540 - rightPad}
                                y2={cy}
                                stroke="var(--color-line)"
                                strokeOpacity="0.4"
                                strokeWidth="0.75"
                              />
                              <text
                                x={labelW - 8}
                                y={cy + 3.5}
                                textAnchor="end"
                                className="fill-[var(--color-ink)] font-sans text-[11px]"
                              >
                                {sec.sectorLabel} ({sec.symbols.join(", ")})
                              </text>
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
                                x={540 - 4}
                                y={cy + 3.5}
                                textAnchor="end"
                                className={`font-mono text-[10.5px] font-semibold ${
                                  pos ? "fill-[var(--color-gain)]" : "fill-[var(--color-loss)]"
                                }`}
                              >
                                {shortVnd(sec.pnlVnd, true)} · {sec.winCount}/{sec.totalCount}
                              </text>
                            </g>
                          )
                        })}
                      </g>
                    )
                  })()}
                </svg>
              </div>
            )}
          </div>

          {/* Bottom Half: Live Open Positions Health Monitor (portfolio + positionHealth + research stops) */}
          <div className="pt-3 border-t border-[var(--color-line)]">
            <div className="flex items-baseline justify-between gap-2 mb-2">
              <h3 className="text-[12.5px] font-semibold text-[var(--color-ink)]">
                Giám sát vị thế đang mở ({portfolio.positions.length} mã)
              </h3>
              <span className="text-[11px] text-[var(--color-muted)]">
                Kiểm tra cắt lỗ tự động mỗi phiên
              </span>
            </div>

            {portfolio.positions.length > 0 ? (
              <div className="divide-y divide-[var(--color-line)]/70">
                {portfolio.positions.map((pos) => {
                  const sym = pos.symbol.toUpperCase()
                  const th = researchByTicker.get(sym)
                  const health = healthByTicker.get(sym)
                  const stopVnd = th?.stopVnd ?? null
                  const distStopPct =
                    pos.currentPrice !== null && stopVnd !== null && pos.currentPrice > 0
                      ? ((pos.currentPrice - stopVnd) / pos.currentPrice) * 100
                      : health?.distStopPct ?? null
                  const isWarn =
                    health?.status === "WARNING" || (distStopPct !== null && distStopPct <= 1.8)
                  return (
                    <div key={sym} className="py-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <Link
                          to={`/stock/${encodeURIComponent(sym)}`}
                          className="font-mono text-[13px] font-bold text-[var(--color-ink)] hover:underline"
                        >
                          {sym}
                        </Link>
                        <span className="font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
                          {fmtNumberVi(pos.quantity)} cp · {fmtVnd(pos.avgPrice)} → {fmtVnd(pos.currentPrice)}
                        </span>
                        {isWarn && distStopPct !== null && (
                          <span
                            className={`inline-flex items-center rounded-[4px] px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${toneBadgeClass("warning")}`}
                          >
                            Cách cắt lỗ {fmtNumberVi(Math.max(0, distStopPct), 2)}%
                            {stopVnd ? ` (${fmtNumberVi(stopVnd)})` : ""}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3 whitespace-nowrap font-mono tabular-nums">
                        <span
                          className={`font-semibold ${
                            (pos.pnl ?? 0) >= 0 ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                          }`}
                        >
                          {signedPctVi(pos.pnlPercent, 2)} ({shortVnd(pos.pnl, true)})
                        </span>
                        <Link
                          to={`/research?ticker=${encodeURIComponent(sym)}`}
                          className="font-sans text-[11px] font-medium text-[var(--color-mineral)] hover:underline"
                        >
                          Hồ sơ →
                        </Link>
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              <p className="text-[12px] text-[var(--color-muted)]">
                Quỹ mẫu AI đang giữ 100% tiền mặt, chưa có vị thế mở.
              </p>
            )}
          </div>
        </section>
      </div>

      {/* TẦNG 3 (Full 12/12 Width): Complete Audit Ledger (9 Stock Summary + 87 Executed Orders) */}
      <section aria-label="Sổ kiểm toán thương vụ và lệnh khớp của Quỹ mẫu AI" className="bg-[var(--color-surface)]">
        <div className="px-5 py-2.5 border-b border-[var(--color-line)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <h2 className="text-[13.5px] font-semibold text-[var(--color-ink)]">
              Sổ kiểm toán Quỹ mẫu AI
            </h2>
            <div className="inline-flex items-center gap-0.5 rounded-[6px] bg-[var(--color-paper)] p-0.5 text-[11.5px]">
              <button
                type="button"
                onClick={() => setLedgerView("positions")}
                className={`rounded-[5px] px-2.5 py-1 font-medium transition-colors ${
                  ledgerView === "positions"
                    ? "bg-[var(--color-surface)] text-[var(--color-ink)] shadow-2xs ring-1 ring-black/[0.06]"
                    : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                }`}
              >
                Tổng hợp theo mã ({totalTradeRowsCount})
              </button>
              <button
                type="button"
                onClick={() => setLedgerView("orders")}
                className={`rounded-[5px] px-2.5 py-1 font-medium transition-colors ${
                  ledgerView === "orders"
                    ? "bg-[var(--color-surface)] text-[var(--color-ink)] shadow-2xs ring-1 ring-black/[0.06]"
                    : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                }`}
              >
                Sổ lệnh khớp ({filledOrdersList.length})
              </button>
            </div>
          </div>

          {ledgerView === "positions" && (
            <div className="inline-flex items-center gap-0.5 rounded-[6px] bg-[var(--color-paper)] p-0.5 text-[11px]">
              {(
                [
                  { id: "all", label: `Tất cả (${totalTradeRowsCount})` },
                  { id: "open", label: `Đang giữ (${portfolio.positions.length})` },
                  { id: "closed", label: `Đã tất toán (${fundOrdersData.closedTrades.length})` },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTradeFilter(opt.id)}
                  className={`rounded-[5px] px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                    tradeFilter === opt.id
                      ? "bg-[var(--color-surface)] text-[var(--color-ink)] shadow-2xs ring-1 ring-black/[0.06]"
                      : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {ledgerView === "positions" ? (
          <div className="w-full overflow-x-auto">
            <table className="w-full text-left text-[11.5px] tabular-nums whitespace-nowrap">
              <thead className="border-b border-[var(--color-line)] text-[10px] font-mono uppercase tracking-[0.05em] text-[var(--color-muted)]">
                <tr>
                  <th className="py-2 pl-5 pr-2 font-medium">Mã CP</th>
                  <th className="px-2 py-2 font-medium">Nhóm ngành</th>
                  <th className="px-2 py-2 font-medium">Trạng thái</th>
                  <th className="px-2 py-2 text-right font-medium">Khối lượng</th>
                  <th className="px-2 py-2 text-right font-medium">Vốn</th>
                  <th className="px-2 py-2 text-right font-medium">Giá vốn → Ra / Nay</th>
                  <th className="px-2 py-2 text-right font-medium">Nắm giữ</th>
                  <th className="px-2 py-2 text-right font-medium">Lãi / Lỗ ròng</th>
                  <th className="py-2 pl-2 pr-5 text-right font-medium">Luận điểm</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-line)]/55 font-mono">
                {unifiedTradeRows.map((row) => {
                  const pnlPos = (row.pnlVnd ?? 0) > 0
                  const pnlNeg = (row.pnlVnd ?? 0) < 0
                  const pnlCls = pnlPos
                    ? "text-[var(--color-gain)]"
                    : pnlNeg
                      ? "text-[var(--color-loss)]"
                      : "text-[var(--color-ink)]"
                  return (
                    <tr key={row.key} className="hover:bg-[var(--color-paper)]/55 transition-colors">
                      <td className="py-2.5 pl-5 pr-2">
                        <Link
                          to={`/stock/${encodeURIComponent(row.symbol)}`}
                          className="inline-flex items-center gap-1 font-bold text-[var(--color-ink)] hover:underline"
                        >
                          <span>{row.symbol}</span>
                          <ArrowUpRight className="h-3 w-3 text-[var(--color-muted)]" />
                        </Link>
                      </td>
                      <td className="px-2 py-2.5 font-sans text-[11.5px] text-[var(--color-ink-2)]">
                        {row.sectorLabel}
                      </td>
                      <td className="px-2 py-2.5 font-sans text-[11.5px]">
                        <span className={`font-medium ${toneTextClass(row.statusTone)}`}>
                          {row.statusLabel}
                        </span>
                      </td>
                      <td className="px-2 py-2.5 text-right text-[var(--color-ink)]">
                        {fmtNumberVi(row.qty)} cp
                      </td>
                      <td className="px-2 py-2.5 text-right text-[var(--color-ink-2)]">
                        {shortVnd(row.investedVnd)}
                      </td>
                      <td className="px-2 py-2.5 text-right text-[var(--color-ink-2)]">
                        {fmtVnd(row.entryPrice)} →{" "}
                        <strong className="font-semibold text-[var(--color-ink)]">
                          {fmtVnd(row.currentOrExitPrice)}
                        </strong>
                      </td>
                      <td className="px-2 py-2.5 text-right font-sans text-[11.5px] text-[var(--color-muted)]">
                        {row.holdText}
                      </td>
                      <td className={`px-2 py-2.5 text-right font-semibold ${pnlCls}`}>
                        {row.retPct !== null ? signedPctVi(row.retPct, 1) : "—"}{" "}
                        <span className="font-normal text-[11px]">
                          ({shortVnd(row.pnlVnd, true)})
                        </span>
                      </td>
                      <td className="py-2.5 pl-2 pr-5 text-right font-sans text-[11.5px]">
                        <Link
                          to={`/research?ticker=${encodeURIComponent(row.symbol)}`}
                          className="font-medium text-[var(--color-mineral)] hover:underline"
                        >
                          Hồ sơ →
                        </Link>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[12px] tabular-nums whitespace-nowrap">
                <thead className="border-b border-[var(--color-line)] text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--color-muted)]">
                  <tr>
                    <th className="py-2 pl-5 pr-3 font-medium">Thời gian</th>
                    <th className="px-3 py-2 font-medium">Mã CP</th>
                    <th className="px-3 py-2 font-medium">Nhóm ngành</th>
                    <th className="px-3 py-2 font-medium">Chiều</th>
                    <th className="px-3 py-2 text-right font-medium">Khối lượng khớp</th>
                    <th className="px-3 py-2 text-right font-medium">Giá khớp</th>
                    <th className="px-3 py-2 text-right font-medium">Giá trị giao dịch</th>
                    <th className="py-2 pl-3 pr-5 text-right font-medium">Trạng thái</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-line)]/55 font-mono">
                  {pagedOrders.map((ord) => (
                    <tr key={ord.id} className="hover:bg-[var(--color-paper)]/55 transition-colors">
                      <td className="py-2 pl-5 pr-3 text-[11px] text-[var(--color-muted)]">
                        {fmtVietnamDateTime(ord.executedAt || ord.createdAt)}
                      </td>
                      <td className="px-3 py-2 font-bold text-[var(--color-ink)]">{ord.symbol}</td>
                      <td className="px-3 py-2 font-sans text-[11.5px] text-[var(--color-ink-2)]">
                        {ord.sectorLabel}
                      </td>
                      <td
                        className={`px-3 py-2 font-sans font-semibold ${
                          ord.side === "BUY" ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                        }`}
                      >
                        {ord.side === "BUY" ? "Mua" : "Bán"}
                      </td>
                      <td className="px-3 py-2 text-right text-[var(--color-ink)]">
                        {fmtNumberVi(ord.filledQuantity)} cp
                      </td>
                      <td className="px-3 py-2 text-right text-[var(--color-ink)]">
                        {fmtVnd(ord.price)}
                      </td>
                      <td className="px-3 py-2 text-right text-[var(--color-ink-2)]">
                        {fmtVnd(ord.totalValue)}
                      </td>
                      <td className="py-2 pl-3 pr-5 text-right font-sans text-[11.5px] text-[var(--color-muted)]">
                        {ord.statusMeta.label}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {ordersTotalPages > 1 && (
              <div className="flex items-center justify-between border-t border-[var(--color-line)] px-5 py-2.5 text-[11.5px] text-[var(--color-muted)]">
                <span className="font-mono tabular-nums">
                  Trang {safeOrdersPage + 1}/{ordersTotalPages} · {filledOrdersList.length} lệnh đã khớp
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeOrdersPage <= 0}
                    onClick={() => setOrdersPage((p) => Math.max(0, p - 1))}
                    className="rounded-[5px] border border-[var(--color-line)] px-2.5 py-1 text-[var(--color-ink-2)] hover:border-[var(--color-ink)] disabled:opacity-35"
                  >
                    ‹ Trước
                  </button>
                  <button
                    type="button"
                    disabled={safeOrdersPage >= ordersTotalPages - 1}
                    onClick={() => setOrdersPage((p) => Math.min(ordersTotalPages - 1, p + 1))}
                    className="rounded-[5px] border border-[var(--color-line)] px-2.5 py-1 text-[var(--color-ink-2)] hover:border-[var(--color-ink)] disabled:opacity-35"
                  >
                    Tiếp ›
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  )
}
