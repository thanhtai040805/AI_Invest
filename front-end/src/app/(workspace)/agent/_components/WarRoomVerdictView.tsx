"use client"

import React, { useMemo, useState } from "react"
import { ArrowUpRight, CheckCircle2, Clock, Search, ShieldAlert, X, XCircle } from "lucide-react"
import { Link } from "@/lib/router"
import { displayDate } from "@/lib/financial-date"
import { executionRecord, newest, type RecordData } from "@/lib/agent-report"
import {
  fmtNumberVi,
  fmtPctVi,
  fmtVnd,
  shortVnd,
  signedPctVi,
  signedVnd,
} from "@/lib/portfolio-analytics"
import type { ResearchThesisView } from "@/lib/research-analytics"
import {
  localizeRegime,
  scrubResearchProse,
  type SessionMonitoredPosition,
  type SessionScreeningSummary,
  type TickerVerdictDossier,
  type WarRoomTone,
} from "@/lib/war-room-analytics"
import { FactorHexagonChart } from "./FactorHexagonChart"
import type { PortfolioPosition } from "@/lib/use-portfolio"

export interface RailTickerItem {
  ticker: string
  category: TickerVerdictDossier["verdictCategory"]
  badgeLabel: string
  badgeTone: WarRoomTone
  upsidePct: number | null
  css: number | null
  held: boolean
  allocatedWeightPct: number | null
  sizingShares: number
  isSlotCappedReserve: boolean
}

export interface WarRoomVerdictViewProps {
  date: string
  latestDataDate: string
  railItems: RailTickerItem[]
  allocatedTickers: string[]
  activeTicker: string
  onSelectTicker: (ticker: string) => void
  dossier: TickerVerdictDossier | null
  executionEntries: RecordData[]
  valuedPosition?: PortfolioPosition
  isCurrentSession: boolean
  // Market stance + live holdings & verified thesis outcomes
  regimeRaw: string
  regimeProbPct: number | null
  breadthMa20Pct: number | null
  prevBreadthMa20Pct: number | null
  cashTargetPct: number | null
  exclusionsCount: number
  sessionScreening: SessionScreeningSummary
  sessionPositions: SessionMonitoredPosition[]
  liveHoldings: PortfolioPosition[]
  fundSummary?: {
    nav: number
    cash: number
    totalReturnPct: number
  }
  fundAlphaSummary: {
    portRetPct: number
    vniRetPct: number
    alphaPct: number
    sessionsCount: number
  } | null
  liveResearchTheses: ResearchThesisView[]
  onSelectDate: (date: string) => void
  onJumpToRecommendation: (date: string, ticker: string) => void
  onOpenMacroTab: () => void
}

function toneTextClass(tone: WarRoomTone): string {
  if (tone === "gain") return "text-[var(--color-gain)]"
  if (tone === "loss") return "text-[var(--color-loss)]"
  if (tone === "warning") return "text-[var(--color-warning)]"
  if (tone === "mineral") return "text-[var(--color-mineral)]"
  return "text-[var(--color-muted)]"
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

function fmtExecutionTime(raw: unknown): string {
  if (!raw || !Number.isFinite(Date.parse(String(raw)))) return "—"
  return new Date(String(raw)).toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
}

export function WarRoomVerdictView({
  date,
  latestDataDate,
  railItems,
  allocatedTickers,
  activeTicker,
  onSelectTicker,
  dossier,
  executionEntries,
  valuedPosition,
  isCurrentSession,
  regimeRaw,
  regimeProbPct,
  breadthMa20Pct,
  prevBreadthMa20Pct,
  cashTargetPct,
  exclusionsCount,
  sessionScreening,
  sessionPositions,
  liveHoldings,
  fundSummary,
  fundAlphaSummary,
  liveResearchTheses,
  onSelectDate,
  onJumpToRecommendation,
  onOpenMacroTab,
}: WarRoomVerdictViewProps) {
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState<"all" | "allocated" | "other">("all")
  const [rightTabOverride, setRightTabOverride] = useState<{
    date: string
    tab: "screening" | "recent"
  } | null>(null)
  const [scanQuery, setScanQuery] = useState("")
  const [scanStageFilter, setScanStageFilter] = useState<"all" | "passed_v1" | "thesis">("all")
  const [scanExpanded, setScanExpanded] = useState(false)

  const defaultRightTab: "screening" | "recent" =
    sessionScreening.candidates.length > 0 ? "screening" : "recent"
  const activeRightTab =
    rightTabOverride?.date === date ? rightTabOverride.tab : defaultRightTab

  const regime = localizeRegime(regimeRaw)

  const researchByTicker = useMemo(() => {
    const map = new Map<string, ResearchThesisView>()
    for (const item of liveResearchTheses) {
      map.set(item.ticker.toUpperCase(), item)
    }
    return map
  }, [liveResearchTheses])

  const recentThesesList = useMemo(() => {
    return liveResearchTheses
      .toSorted((a, b) => {
        const dCmp = b.analysisDate.localeCompare(a.analysisDate)
        if (dCmp !== 0) return dCmp
        return a.lifecyclePriority - b.lifecyclePriority
      })
      .slice(0, 8)
  }, [liveResearchTheses])

  const filteredScanCandidates = useMemo(() => {
    const q = scanQuery.trim().toLowerCase()
    return sessionScreening.candidates.filter((cand) => {
      if (scanStageFilter === "passed_v1" && !cand.passedV1) return false
      if (scanStageFilter === "thesis" && !cand.enteredThesisStage) return false
      if (
        q &&
        !cand.ticker.toLowerCase().includes(q) &&
        !cand.reasonSummary.toLowerCase().includes(q)
      ) {
        return false
      }
      return true
    })
  }, [sessionScreening.candidates, scanQuery, scanStageFilter])

  const visibleScanCandidates = useMemo(() => {
    if (scanQuery.trim() || scanExpanded) return filteredScanCandidates
    return filteredScanCandidates.slice(0, 8)
  }, [filteredScanCandidates, scanQuery, scanExpanded])

  const filteredRail = useMemo(() => {
    const q = search.trim().toLowerCase()
    return railItems.filter((item) => {
      if (statusFilter === "allocated" && item.sizingShares <= 0) return false
      if (statusFilter === "other" && item.sizingShares > 0) return false
      if (q && !item.ticker.toLowerCase().includes(q)) return false
      return true
    })
  }, [railItems, search, statusFilter])

  const executions = useMemo(
    () =>
      newest(executionEntries)
        .map((row) => ({ row, record: executionRecord(row) }))
        .filter(
          ({ record }, index, rows) =>
            !record.id || rows.findIndex((item) => item.record.id === record.id) === index
        )
        .slice(0, 8),
    [executionEntries]
  )

  const handleRailKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (filteredRail.length === 0) return
    const idx = filteredRail.findIndex((i) => i.ticker === activeTicker)
    if (e.key === "ArrowDown") {
      e.preventDefault()
      onSelectTicker(filteredRail[(idx + 1) % filteredRail.length].ticker)
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      onSelectTicker(filteredRail[(idx - 1 + filteredRail.length) % filteredRail.length].ticker)
    }
  }

  const breadthDelta =
    breadthMa20Pct !== null && prevBreadthMa20Pct !== null
      ? breadthMa20Pct - prevBreadthMa20Pct
      : null

  // Plain-Vietnamese 1-line Market Advice Strip + Core Alpha Proof
  const marketStanceHeadline = (() => {
    if (regime.code === "BEAR_MARKET" || regime.code === "BEAR" || regime.code === "CRISIS") {
      return "Chưa nên mua mới — ưu tiên giữ tiền mặt"
    }
    if (breadthMa20Pct !== null && breadthMa20Pct < 50) {
      return railItems.length > 0
        ? "Thị trường đi ngang — chỉ mua thăm dò chọn lọc"
        : "Thị trường yếu — tạm đứng ngoài chờ xác nhận"
    }
    if (regime.code === "BULL_MARKET" || regime.code === "BULL") {
      return "Thị trường thuận lợi — có thể giải ngân theo vùng giá"
    }
    return "Thị trường đi ngang — ưu tiên chọn lọc & giữ kỷ luật giá"
  })()

  const marketAdviceBanner = (
    <div className="px-5 py-2.5 border-b border-[var(--color-line)] bg-[var(--color-paper)]/55 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-[12px]">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
        <span
          className={`inline-flex items-center rounded-[5px] px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${toneBadgeClass(regime.tone)}`}
        >
          {regime.short}
          {regimeProbPct !== null ? ` · ${fmtPctVi(regimeProbPct, 0)}` : ""}
        </span>
        <span className="font-semibold text-[var(--color-ink)]">
          {date ? `${isCurrentSession ? "Hôm nay" : `Phiên ${displayDate(date)}`}: ` : ""}
          {marketStanceHeadline}
        </span>
        {breadthMa20Pct !== null && (
          <span className="text-[var(--color-ink-2)]">
            ·{" "}
            <strong className="font-mono font-semibold text-[var(--color-ink)] tabular-nums">
              {fmtPctVi(breadthMa20Pct, 1)}
            </strong>{" "}
            CP giữ đà tăng
            {breadthDelta !== null && Math.abs(breadthDelta) >= 0.05 ? (
              <span
                className={`ml-1 font-mono text-[11px] font-medium tabular-nums ${
                  breadthDelta > 0 ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                }`}
              >
                ({signedPctVi(breadthDelta, 1)} vs phiên trước)
              </span>
            ) : (
              " (tốt ≥ 50%)"
            )}
          </span>
        )}
        {cashTargetPct !== null && (
          <span className="text-[var(--color-ink-2)]">
            · Tiền mặt ≥{" "}
            <strong className="font-mono font-semibold text-[var(--color-ink)] tabular-nums">
              {fmtPctVi(cashTargetPct, 1)}
            </strong>
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 whitespace-nowrap">
        {fundAlphaSummary && (
          <button
            type="button"
            onClick={onOpenMacroTab}
            title="Xem biểu đồ NAV Quỹ mẫu AI đối chiếu VN-Index"
            className="inline-flex items-center gap-1.5 rounded-[5px] border border-[var(--color-line)] bg-[var(--color-surface)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--color-ink)] hover:border-[var(--color-ink)] transition-colors"
          >
            <span className="text-[var(--color-muted)]">Quỹ mẫu AI</span>
            <span
              className={`font-mono font-semibold tabular-nums ${
                fundAlphaSummary.portRetPct >= 0
                  ? "text-[var(--color-gain)]"
                  : "text-[var(--color-loss)]"
              }`}
            >
              {signedPctVi(fundAlphaSummary.portRetPct, 2)}
            </span>
            <span className="text-[var(--color-muted)]">·</span>
            <span
              className={`font-mono font-semibold tabular-nums ${
                fundAlphaSummary.alphaPct >= 0
                  ? "text-[var(--color-gain)]"
                  : "text-[var(--color-loss)]"
              }`}
            >
              Vượt VNI {signedPctVi(fundAlphaSummary.alphaPct, 2)} →
            </span>
          </button>
        )}
        {!isCurrentSession && latestDataDate && (
          <button
            type="button"
            onClick={() => onSelectDate(latestDataDate)}
            className="text-[11.5px] font-medium text-[var(--color-mineral)] hover:underline"
          >
            Về phiên mới nhất ({displayDate(latestDataDate).slice(0, 5)})
          </button>
        )}
      </div>
    </div>
  )

  // Quiet / Screening-Only / Crisis Session View (0 new Vòng 2 stock theses on this exact date)
  if (railItems.length === 0) {
    const stopAlerts = sessionPositions.filter((p) => p.stopLossTriggered || p.thesisInvalidated)

    return (
      <div className="flex-1 bg-[var(--color-surface)] flex flex-col">
        {marketAdviceBanner}

        {/* 4-Step Real Business Funnel Strip for THIS Exact Session Date */}
        <section
          aria-label="Kết quả quét và lọc cổ phiếu trong phiên"
          className="px-5 py-3.5 border-b border-[var(--color-line)] bg-[var(--color-surface)]"
        >
          <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)]">
            <div className="py-1 lg:pr-4">
              <div className="text-[11px] text-[var(--color-muted)]">1. Bộ lọc an toàn</div>
              <div className="mt-0.5 font-mono text-[14.5px] font-semibold text-[var(--color-ink)] tabular-nums">
                {sessionScreening.isCrisisLockdown
                  ? "Tạm dừng quét"
                  : `Loại ${fmtNumberVi(sessionScreening.excludedCount || exclusionsCount)} mã`}
              </div>
              <div className="text-[11px] text-[var(--color-muted)]">
                {sessionScreening.isCrisisLockdown
                  ? "Khóa phòng thủ từ Bước 1"
                  : "Thanh khoản thấp / BCTC yếu"}
              </div>
            </div>

            <div className="py-1 lg:px-4">
              <div className="text-[11px] text-[var(--color-muted)]">2. Chấm điểm 6 tiêu chí</div>
              <div className="mt-0.5 font-mono text-[14.5px] font-semibold text-[var(--color-ink)] tabular-nums">
                {sessionScreening.scoredCount > 0
                  ? `${fmtNumberVi(sessionScreening.scoredCount)} mã đạt lọc`
                  : "0 mã quét mới"}
              </div>
              <div className="text-[11px] text-[var(--color-muted)]">
                {sessionScreening.scoredCount > 0
                  ? `${fmtNumberVi(sessionScreening.passedV1Count)} mã đủ cấu trúc vào vòng 2`
                  : "Ưu tiên bảo vệ vị thế đang giữ"}
              </div>
            </div>

            <div className="py-1 lg:px-4">
              <div className="text-[11px] text-[var(--color-muted)]">3. Thẩm định luận điểm</div>
              <div className="mt-0.5 font-mono text-[14.5px] font-semibold text-[var(--color-ink)] tabular-nums">
                {sessionScreening.thesisSkippedCount > 0
                  ? `${fmtNumberVi(sessionScreening.thesisSkippedCount)} mã tạm bỏ qua`
                  : "0 mã vào vòng luận điểm"}
              </div>
              <div className="text-[11px] text-[var(--color-muted)]">
                {sessionScreening.thesisSkippedCount > 0
                  ? "Thiếu dữ liệu định giá P/E, EV/EBITDA"
                  : "Không có mã đủ chuẩn xu hướng"}
              </div>
            </div>

            <div className="py-1 lg:pl-4">
              <div className="text-[11px] text-[var(--color-muted)]">
                4. Hành động phiên {date ? displayDate(date).slice(0, 5) : "này"}
              </div>
              <div
                className={`mt-0.5 text-[14.5px] font-semibold ${
                  stopAlerts.length > 0 || sessionScreening.isCrisisLockdown
                    ? "text-[var(--color-loss)]"
                    : "text-[var(--color-ink)]"
                }`}
              >
                {stopAlerts.length > 0
                  ? `Cảnh báo cắt lỗ: ${stopAlerts.map((a) => a.ticker).join(", ")}`
                  : sessionScreening.isCrisisLockdown
                    ? "Khóa phòng thủ 100%"
                    : "Giữ tiền mặt · 0 lệnh mua"}
              </div>
              <div className="text-[11px] text-[var(--color-muted)]">
                {fundAlphaSummary ? (
                  <button
                    type="button"
                    onClick={onOpenMacroTab}
                    className="font-mono font-medium text-[var(--color-mineral)] hover:underline tabular-nums"
                  >
                    {fundAlphaSummary.sessionsCount}P: Quỹ {signedPctVi(fundAlphaSummary.portRetPct, 2)}{" "}
                    vs VNI {signedPctVi(fundAlphaSummary.vniRetPct, 2)} →
                  </button>
                ) : (
                  <span>Bảo toàn vốn khi thị trường chưa thuận lợi</span>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Actionable 2-Column Split: Date-Accurate Positions (Left 5) + Searchable Screening / Live Theses (Right 7) */}
        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)]">
          {/* LEFT 5/12: Live Holdings on Current Session OR Exact Monitored Positions on Historical Dates */}
          <section
            aria-label={
              isCurrentSession
                ? "Cổ phiếu Quỹ mẫu AI đang nắm giữ"
                : "Vị thế AI giám sát trong phiên"
            }
            className="lg:col-span-5 flex flex-col"
          >
            {isCurrentSession ? (
              <>
                <div className="px-5 py-3.5 border-b border-[var(--color-line)] flex items-baseline justify-between gap-2">
                  <div>
                    <h3 className="text-[13.5px] font-semibold text-[var(--color-ink)]">
                      Quỹ mẫu AI đang nắm giữ ({liveHoldings.length} mã)
                    </h3>
                    <p className="mt-0.5 text-[11.5px] text-[var(--color-muted)]">
                      Giám sát trực tiếp mốc cắt lỗ kỷ luật &amp; mục tiêu từng vị thế
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenMacroTab}
                    className="text-[11.5px] font-medium text-[var(--color-mineral)] hover:underline whitespace-nowrap"
                  >
                    Chi tiết Quỹ →
                  </button>
                </div>

                {liveHoldings.length > 0 ? (
                  <div className="divide-y divide-[var(--color-line)]/70">
                    {liveHoldings.map((pos) => {
                      const sym = pos.symbol.toUpperCase()
                      const th = researchByTicker.get(sym)
                      const stopVnd = th?.stopVnd ?? null
                      const targetVnd = th?.targetBaseVnd ?? null
                      const stopDistPct =
                        pos.currentPrice !== null && pos.currentPrice > 0 && stopVnd !== null
                          ? ((pos.currentPrice - stopVnd) / pos.currentPrice) * 100
                          : th?.stopDistancePct ?? null
                      const isNearStop = stopDistPct !== null && stopDistPct <= 1.5
                      const progressPct =
                        pos.currentPrice !== null &&
                        stopVnd !== null &&
                        targetVnd !== null &&
                        targetVnd > stopVnd
                          ? Math.min(
                              100,
                              Math.max(
                                2,
                                ((pos.currentPrice - stopVnd) / (targetVnd - stopVnd)) * 100
                              )
                            )
                          : null

                      const pnlClass =
                        (pos.pnl ?? 0) > 0
                          ? "text-[var(--color-gain)]"
                          : (pos.pnl ?? 0) < 0
                            ? "text-[var(--color-loss)]"
                            : "text-[var(--color-ink)]"
                      return (
                        <div
                          key={sym}
                          className={`px-5 py-3.5 transition-colors ${
                            isNearStop
                              ? "bg-[var(--color-loss-soft)]/35 hover:bg-[var(--color-loss-soft)]/50"
                              : "hover:bg-[var(--color-paper)]/45"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <span className="font-mono text-[15px] font-bold text-[var(--color-ink)]">
                                {sym}
                              </span>
                              <span className="font-mono text-[11.5px] text-[var(--color-muted)] tabular-nums">
                                {fmtNumberVi(pos.quantity)} cp
                              </span>
                              {isNearStop && (
                                <span
                                  className={`inline-flex items-center rounded-[4px] px-1.5 py-0.5 text-[10.5px] font-semibold whitespace-nowrap ${toneBadgeClass(
                                    stopDistPct !== null && stopDistPct <= 0 ? "loss" : "warning"
                                  )}`}
                                >
                                  {stopDistPct !== null && stopDistPct <= 0
                                    ? "Chạm mốc cắt lỗ!"
                                    : `Sát cắt lỗ (${fmtNumberVi(Math.max(0, stopDistPct ?? 0), 2)}%)`}
                                </span>
                              )}
                            </div>
                            <div className="text-right font-mono tabular-nums whitespace-nowrap">
                              <span className={`text-[13px] font-semibold ${pnlClass}`}>
                                {signedPctVi(pos.pnlPercent, 2)}
                              </span>
                              <span className={`ml-2 text-[11.5px] ${pnlClass}`}>
                                ({signedVnd(pos.pnl)})
                              </span>
                            </div>
                          </div>

                          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[11.5px] tabular-nums">
                            <span className="text-[var(--color-muted)]">
                              Giá vốn {fmtVnd(pos.avgPrice)} · Thị giá{" "}
                              <strong className="font-semibold text-[var(--color-ink)]">
                                {fmtVnd(pos.currentPrice)}
                              </strong>
                            </span>
                            {(stopVnd !== null || targetVnd !== null) && (
                              <span className="text-[11px] whitespace-nowrap">
                                {stopVnd !== null && (
                                  <span className="text-[var(--color-loss)] font-medium">
                                    Cắt lỗ {fmtVnd(stopVnd)}
                                  </span>
                                )}
                                {stopVnd !== null && targetVnd !== null && (
                                  <span className="text-[var(--color-muted)]"> · </span>
                                )}
                                {targetVnd !== null && (
                                  <span className="text-[var(--color-gain)] font-medium">
                                    Mục tiêu {fmtVnd(targetVnd)}
                                  </span>
                                )}
                              </span>
                            )}
                          </div>

                          {progressPct !== null && (
                            <div
                              aria-hidden="true"
                              className="mt-2 relative h-1.5 w-full rounded-full bg-[var(--color-paper)] overflow-hidden"
                            >
                              <div
                                className={`h-full rounded-full ${
                                  isNearStop ? "bg-[var(--color-loss)]" : "bg-[var(--color-mineral)]"
                                }`}
                                style={{ width: `${progressPct}%` }}
                              />
                            </div>
                          )}

                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                            <div className="flex items-center gap-3">
                              {th && (
                                <>
                                  <Link
                                    to={`/research?ticker=${encodeURIComponent(sym)}`}
                                    className="font-medium text-[var(--color-mineral)] hover:underline whitespace-nowrap"
                                  >
                                    Luận điểm sống →
                                  </Link>
                                  <button
                                    type="button"
                                    onClick={() => onJumpToRecommendation(th.analysisDate, sym)}
                                    className="text-[var(--color-muted)] hover:text-[var(--color-ink)] hover:underline whitespace-nowrap"
                                  >
                                    Phiên mua ({displayDate(th.analysisDate).slice(0, 5)})
                                  </button>
                                </>
                              )}
                            </div>

                            <Link
                              to={`/trade?symbol=${encodeURIComponent(sym)}`}
                              className="font-medium text-[var(--color-ink)] hover:underline whitespace-nowrap"
                            >
                              Khớp lệnh →
                            </Link>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <div className="px-5 py-8 text-[12px] text-[var(--color-muted)]">
                    Quỹ mẫu AI hiện đang giữ 100% tiền mặt, chưa nắm giữ cổ phiếu nào.
                  </div>
                )}

                {fundSummary && fundSummary.nav > 0 && (() => {
                  const cashPct = Math.min(100, Math.max(0, (fundSummary.cash / fundSummary.nav) * 100))
                  const stockVnd = Math.max(0, fundSummary.nav - fundSummary.cash)
                  const stockPct = Math.max(0, 100 - cashPct)
                  return (
                    <div className="px-5 py-4 border-t border-[var(--color-line)]/80 space-y-2.5">
                      <div className="flex items-baseline justify-between gap-2 text-[11.5px]">
                        <span className="font-semibold text-[var(--color-ink)]">
                          Phân bổ tài sản Quỹ mẫu AI
                        </span>
                        <span className="font-mono text-[11.5px] tabular-nums">
                          <strong className="text-[var(--color-ink)]">{shortVnd(fundSummary.nav)}</strong>{" "}
                          <span
                            className={
                              fundSummary.totalReturnPct > 0
                                ? "text-[var(--color-gain)] font-medium"
                                : fundSummary.totalReturnPct < 0
                                  ? "text-[var(--color-loss)] font-medium"
                                  : "text-[var(--color-muted)]"
                            }
                          >
                            ({signedPctVi(fundSummary.totalReturnPct, 2)})
                          </span>
                        </span>
                      </div>

                      <div className="flex h-1.5 w-full gap-[2px] overflow-hidden rounded-[3px] bg-[var(--color-paper)]">
                        <div
                          className="h-full bg-[var(--color-mineral)]"
                          style={{ width: `${stockPct}%` }}
                        />
                        <div
                          className="h-full bg-[var(--color-line-strong)]"
                          style={{ width: `${cashPct}%` }}
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-3 font-mono text-[11.5px] tabular-nums">
                        <div>
                          <div className="font-sans text-[10.5px] text-[var(--color-muted)]">
                            Tiền mặt bảo vệ vốn
                          </div>
                          <div className="mt-0.5 font-semibold text-[var(--color-ink)]">
                            {fmtPctVi(cashPct, 1)}{" "}
                            <span className="font-normal text-[var(--color-muted)]">
                              ({shortVnd(fundSummary.cash)})
                            </span>
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-sans text-[10.5px] text-[var(--color-muted)]">
                            Đang giải ngân cổ phiếu
                          </div>
                          <div className="mt-0.5 font-semibold text-[var(--color-ink)]">
                            {fmtPctVi(stockPct, 1)}{" "}
                            <span className="font-normal text-[var(--color-muted)]">
                              ({shortVnd(stockVnd)})
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  )
                })()}

                <div className="mt-auto px-5 py-3 border-t border-[var(--color-line)]/70 bg-[var(--color-paper)]/35 text-[11.5px] text-[var(--color-muted)]">
                  Danh mục mẫu 1 tỷ ₫ của AI dùng để kiểm chứng hiệu suất thực tế — tách biệt với tài khoản trong{" "}
                  <Link to="/portfolio" className="font-medium text-[var(--color-mineral)] hover:underline">
                    Danh mục cá nhân
                  </Link>
                  .
                </div>
              </>
            ) : (
              <>
                <div className="px-5 py-3.5 border-b border-[var(--color-line)] flex items-baseline justify-between gap-2">
                  <div>
                    <h3 className="text-[13.5px] font-semibold text-[var(--color-ink)]">
                      Vị thế AI giám sát phiên {date ? displayDate(date) : "này"} ({sessionPositions.length} mã)
                    </h3>
                    <p className="mt-0.5 text-[11.5px] text-[var(--color-muted)]">
                      Ghi nhận thực tế tại thời điểm phiên {date ? displayDate(date) : "đã chọn"} — tự động kiểm tra cắt lỗ
                    </p>
                  </div>
                </div>

                {sessionPositions.length > 0 ? (
                  <div className="divide-y divide-[var(--color-line)]/70">
                    {sessionPositions.map((pos) => {
                      const th = researchByTicker.get(pos.ticker)
                      const isAlert = pos.stopLossTriggered || pos.thesisInvalidated
                      const pnlClass =
                        pos.pnlPct !== null && pos.pnlPct > 0
                          ? "text-[var(--color-gain)]"
                          : pos.pnlPct !== null && pos.pnlPct < 0
                            ? "text-[var(--color-loss)]"
                            : "text-[var(--color-ink)]"
                      return (
                        <div
                          key={pos.ticker}
                          className={`px-5 py-3.5 transition-colors ${
                            isAlert ? "bg-[var(--color-loss-soft)]/50" : "hover:bg-[var(--color-paper)]/45"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-mono text-[15px] font-bold text-[var(--color-ink)]">
                                {pos.ticker}
                              </span>
                              <span
                                className={`inline-flex items-center rounded-[4px] px-1.5 py-0.5 text-[10.5px] font-semibold whitespace-nowrap ${toneBadgeClass(
                                  isAlert ? "loss" : "gain"
                                )}`}
                              >
                                {pos.stopLossTriggered
                                  ? "Kích hoạt cắt lỗ"
                                  : pos.thesisInvalidated
                                    ? "Luận điểm mất hiệu lực"
                                    : "An toàn · giữ tiếp"}
                              </span>
                            </div>
                            <span className={`font-mono text-[13.5px] font-semibold tabular-nums ${pnlClass}`}>
                              {pos.pnlPct !== null ? signedPctVi(pos.pnlPct, 2) : "—"}
                            </span>
                          </div>

                          <div className="mt-1.5 flex items-center justify-between gap-2 text-[11.5px]">
                            <span className="text-[var(--color-muted)]">
                              {pos.stopLossTriggered
                                ? "Đã chạm ngưỡng cắt lỗ kỷ luật trong phiên"
                                : "Chưa vi phạm điểm cắt lỗ hay điều kiện hủy kèo"}
                            </span>
                            <div className="flex items-center gap-3 whitespace-nowrap">
                              {th && (
                                <Link
                                  to={`/research?ticker=${encodeURIComponent(pos.ticker)}`}
                                  className="font-medium text-[var(--color-mineral)] hover:underline"
                                >
                                  Hồ sơ sống →
                                </Link>
                              )}
                              <Link
                                to={`/stock/${encodeURIComponent(pos.ticker)}`}
                                className="inline-flex items-center gap-0.5 font-medium text-[var(--color-ink)] hover:underline"
                              >
                                <span>Biểu đồ</span>
                                <ArrowUpRight className="h-3 w-3" />
                              </Link>
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <div className="px-5 py-8 text-[12px] text-[var(--color-muted)]">
                    Không ghi nhận vị thế mở nào được giám sát trong phiên {date ? displayDate(date) : "này"}.
                  </div>
                )}

                <div className="mt-auto px-5 py-3 border-t border-[var(--color-line)]/70 bg-[var(--color-paper)]/35 flex items-center justify-between gap-2 text-[11.5px] text-[var(--color-muted)]">
                  <span>Đang xem dữ liệu lịch sử phiên {date ? displayDate(date) : ""}.</span>
                  {latestDataDate && (
                    <button
                      type="button"
                      onClick={() => onSelectDate(latestDataDate)}
                      className="font-medium text-[var(--color-mineral)] hover:underline whitespace-nowrap"
                    >
                      Về phiên mới nhất ({displayDate(latestDataDate).slice(0, 5)}) →
                    </button>
                  )}
                </div>
              </>
            )}
          </section>

          {/* RIGHT 7/12: Full Searchable Per-Day Screening Results + Live Verified Theses */}
          <section aria-label="Kết quả quét phiên và khuyến nghị gần nhất" className="lg:col-span-7 flex flex-col">
            <div className="px-5 border-b border-[var(--color-line)] flex flex-wrap items-center justify-between gap-2 min-h-[48px]">
              <div role="tablist" aria-label="Chọn góc nhìn cổ phiếu" className="flex items-center gap-5 h-12">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeRightTab === "screening"}
                  onClick={() => setRightTabOverride({ date, tab: "screening" })}
                  className={`relative h-full inline-flex items-center gap-1.5 text-[12.5px] whitespace-nowrap transition-colors ${
                    activeRightTab === "screening"
                      ? "font-semibold text-[var(--color-ink)] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[var(--color-ink)]"
                      : "font-medium text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                  }`}
                >
                  <span>Kết quả quét phiên {date ? displayDate(date).slice(0, 5) : ""}</span>
                  <span className="font-mono text-[11px] font-normal text-[var(--color-muted)] tabular-nums">
                    ({sessionScreening.scoredCount})
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeRightTab === "recent"}
                  onClick={() => setRightTabOverride({ date, tab: "recent" })}
                  className={`relative h-full inline-flex items-center gap-1.5 text-[12.5px] whitespace-nowrap transition-colors ${
                    activeRightTab === "recent"
                      ? "font-semibold text-[var(--color-ink)] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[var(--color-ink)]"
                      : "font-medium text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                  }`}
                >
                  <span>Khuyến nghị gần nhất</span>
                  <span className="font-mono text-[11px] font-normal text-[var(--color-muted)] tabular-nums">
                    ({recentThesesList.length})
                  </span>
                </button>
              </div>

              <Link
                to="/research"
                className="text-[11.5px] font-medium text-[var(--color-mineral)] hover:underline whitespace-nowrap"
              >
                Tất cả 24 hồ sơ sống →
              </Link>
            </div>

            {activeRightTab === "screening" ? (
              <div className="flex-1 flex flex-col">
                {sessionScreening.candidates.length > 0 ? (
                  <>
                    {/* Search & Stage Filter across ALL scored stocks in session */}
                    <div className="px-5 py-2.5 border-b border-[var(--color-line)]/70 bg-[var(--color-paper)]/35 flex flex-wrap items-center justify-between gap-2">
                      <div className="relative flex-1 min-w-[200px] max-w-[300px]">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--color-muted)]" />
                        <input
                          type="text"
                          value={scanQuery}
                          onChange={(e) => setScanQuery(e.target.value)}
                          placeholder={`Tìm trong ${sessionScreening.scoredCount} mã đã chấm điểm…`}
                          aria-label="Tìm mã trong danh sách quét phiên"
                          className="h-7.5 w-full rounded-[6px] border border-[var(--color-line)] bg-[var(--color-surface)] pl-8 pr-6 text-[12px] text-[var(--color-ink)] placeholder:text-[var(--color-muted)] focus:border-[var(--color-ink)] focus:outline-none"
                        />
                        {scanQuery && (
                          <button
                            type="button"
                            onClick={() => setScanQuery("")}
                            aria-label="Xóa tìm mã quét"
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-1 rounded-[6px] bg-[var(--color-paper)] p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setScanStageFilter("all")}
                          className={`rounded-[5px] px-2 py-1 font-medium transition-colors ${
                            scanStageFilter === "all"
                              ? "bg-[var(--color-surface)] text-[var(--color-ink)] shadow-2xs ring-1 ring-black/[0.06]"
                              : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                          }`}
                        >
                          Tất cả ({sessionScreening.scoredCount})
                        </button>
                        {sessionScreening.passedV1Count > 0 && (
                          <button
                            type="button"
                            onClick={() => setScanStageFilter("passed_v1")}
                            className={`rounded-[5px] px-2 py-1 font-medium transition-colors ${
                              scanStageFilter === "passed_v1"
                                ? "bg-[var(--color-surface)] text-[var(--color-ink)] shadow-2xs ring-1 ring-black/[0.06]"
                                : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                            }`}
                          >
                            Đạt vòng 1 ({sessionScreening.passedV1Count})
                          </button>
                        )}
                        {sessionScreening.thesisSkippedCount > 0 && (
                          <button
                            type="button"
                            onClick={() => setScanStageFilter("thesis")}
                            className={`rounded-[5px] px-2 py-1 font-medium transition-colors ${
                              scanStageFilter === "thesis"
                                ? "bg-[var(--color-surface)] text-[var(--color-ink)] shadow-2xs ring-1 ring-black/[0.06]"
                                : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                            }`}
                          >
                            Vào vòng 2 ({sessionScreening.thesisSkippedCount})
                          </button>
                        )}
                      </div>
                    </div>

                    {visibleScanCandidates.length > 0 ? (
                      <div className="divide-y divide-[var(--color-line)]/70">
                        {visibleScanCandidates.map((cand) => {
                          const existingThesis = researchByTicker.get(cand.ticker.toUpperCase())
                          return (
                            <div
                              key={cand.ticker}
                              className="px-5 py-3 hover:bg-[var(--color-paper)]/55 transition-colors"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2 min-w-0">
                                  <span className="font-mono text-[14.5px] font-bold text-[var(--color-ink)]">
                                    {cand.ticker}
                                  </span>
                                  {cand.conviction && (
                                    <span className="rounded-[4px] bg-[var(--color-soft)] px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--color-ink-2)]">
                                      Hạng {cand.conviction}
                                    </span>
                                  )}
                                  <span
                                    className={`inline-flex items-center rounded-[4px] px-1.5 py-0.5 text-[10.5px] font-medium whitespace-nowrap ${toneBadgeClass(cand.stageTone)}`}
                                  >
                                    {cand.stageLabel}
                                  </span>
                                </div>

                                <div className="flex items-center gap-3 font-mono text-[12px] whitespace-nowrap tabular-nums">
                                  {cand.css !== null && (
                                    <span className="font-semibold text-[var(--color-ink)]">
                                      {fmtNumberVi(cand.css, 1)}{" "}
                                      <span className="font-sans text-[10.5px] font-normal text-[var(--color-muted)]">
                                        điểm
                                      </span>
                                    </span>
                                  )}
                                  {cand.priceVnd !== null && (
                                    <span className="text-[var(--color-ink-2)]">{fmtVnd(cand.priceVnd)}</span>
                                  )}
                                  {existingThesis && (
                                    <Link
                                      to={`/research?ticker=${encodeURIComponent(cand.ticker)}`}
                                      className="font-sans text-[11.5px] font-medium text-[var(--color-mineral)] hover:underline"
                                    >
                                      Luận điểm ({displayDate(existingThesis.analysisDate).slice(0, 5)}) →
                                    </Link>
                                  )}
                                  <Link
                                    to={`/stock/${encodeURIComponent(cand.ticker)}`}
                                    className="inline-flex items-center gap-0.5 font-sans text-[11.5px] font-medium text-[var(--color-ink)] hover:underline"
                                  >
                                    <span>Biểu đồ</span>
                                    <ArrowUpRight className="h-3 w-3" />
                                  </Link>
                                </div>
                              </div>

                              <p className="mt-1 text-[11.5px] text-[var(--color-ink-2)]">
                                <span className="text-[var(--color-muted)]">Lý do chưa mở mua: </span>
                                {cand.reasonSummary}
                              </p>
                            </div>
                          )
                        })}
                      </div>
                    ) : (
                      <div className="px-5 py-8 text-center text-[12px] text-[var(--color-muted)]">
                        Không có mã nào khớp từ khóa &ldquo;{scanQuery}&rdquo; trong phiên này.
                      </div>
                    )}

                    {!scanQuery.trim() && filteredScanCandidates.length > 8 && (
                      <div className="mt-auto px-5 py-2.5 border-t border-[var(--color-line)]/70 bg-[var(--color-paper)]/35 flex items-center justify-between gap-2 text-[11.5px]">
                        <span className="text-[var(--color-muted)]">
                          Đang hiển thị {visibleScanCandidates.length}/{filteredScanCandidates.length} cổ phiếu đã chấm điểm
                        </span>
                        <button
                          type="button"
                          onClick={() => setScanExpanded((v) => !v)}
                          className="font-medium text-[var(--color-mineral)] hover:underline whitespace-nowrap"
                        >
                          {scanExpanded
                            ? "Thu gọn danh sách"
                            : `Xem toàn bộ ${filteredScanCandidates.length} mã →`}
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="px-5 py-10 text-center text-[12px] text-[var(--color-muted)]">
                    <p className="font-medium text-[var(--color-ink)]">
                      Phiên {date ? displayDate(date) : "này"} kích hoạt khóa phòng thủ 100%
                    </p>
                    <p className="mt-1 max-w-[54ch] mx-auto leading-relaxed">
                      AI dừng quét cổ phiếu mới ngay từ Bước 1 để bảo vệ vốn, chỉ giám sát điểm cắt lỗ của các vị thế đang mở.
                    </p>
                  </div>
                )}
              </div>
            ) : recentThesesList.length > 0 ? (
              <div className="divide-y divide-[var(--color-line)]/70">
                {recentThesesList.map((item) => (
                  <div
                    key={item.key}
                    className="px-5 py-3.5 hover:bg-[var(--color-paper)]/65 transition-colors"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="font-mono text-[14.5px] font-bold text-[var(--color-ink)]">
                          {item.ticker}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-[4px] px-1.5 py-0.5 text-[10.5px] font-semibold whitespace-nowrap ${toneBadgeClass(item.lifecycleTone)}`}
                        >
                          {item.lifecycleBadge}
                        </span>
                        <span className="font-mono text-[11px] text-[var(--color-muted)] whitespace-nowrap tabular-nums">
                          Phiên {displayDate(item.analysisDate)}
                        </span>
                        <span className="hidden sm:inline text-[11px] text-[var(--color-muted)]">
                          · {item.catalystLabel}
                        </span>
                      </div>

                      <div className="flex items-center gap-3 font-mono text-[11.5px] whitespace-nowrap tabular-nums">
                        {item.entryVnd !== null && item.livePriceVnd !== null && (
                          <span className="text-[var(--color-ink-2)]">
                            {fmtVnd(item.entryVnd)} →{" "}
                            <strong className="font-semibold text-[var(--color-ink)]">
                              {fmtVnd(item.livePriceVnd)}
                            </strong>{" "}
                            {item.sinceThesisPct !== null && (
                              <span
                                className={
                                  item.sinceThesisPct > 0
                                    ? "text-[var(--color-gain)] font-medium"
                                    : item.sinceThesisPct < 0
                                      ? "text-[var(--color-loss)] font-medium"
                                      : "text-[var(--color-muted)]"
                                }
                              >
                                ({signedPctVi(item.sinceThesisPct, 1)})
                              </span>
                            )}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                      <p className="line-clamp-1 flex-1 min-w-[200px] text-[var(--color-ink-2)]">
                        {item.catalystSummary || item.lifecycleHeadline}
                      </p>
                      <div className="flex items-center gap-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onJumpToRecommendation(item.analysisDate, item.ticker)}
                          className="font-medium text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:underline"
                        >
                          Phiên {displayDate(item.analysisDate).slice(0, 5)}
                        </button>
                        <Link
                          to={`/research?ticker=${encodeURIComponent(item.ticker)}`}
                          className="font-medium text-[var(--color-mineral)] hover:underline"
                        >
                          Hồ sơ sống →
                        </Link>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="px-5 py-10 text-center text-[12px] text-[var(--color-muted)]">
                Chưa có lịch sử khuyến nghị cổ phiếu để hiển thị.
              </div>
            )}
          </section>
        </div>
      </div>
    )
  }

  // Price Corridor Spectrum Geometry (strictly honest real prices, zero fabricated fallbacks)
  const corridor = (() => {
    if (!dossier || dossier.entryVnd === null) return null
    const vals = [dossier.entryVnd]
    if (dossier.stopVnd !== null) vals.push(dossier.stopVnd)
    if (dossier.ceilingVnd !== null) vals.push(dossier.ceilingVnd)
    if (dossier.targetVnd !== null) vals.push(dossier.targetVnd)
    if (
      dossier.bullTargetVnd !== null &&
      dossier.targetVnd !== null &&
      dossier.bullTargetVnd > dossier.targetVnd
    ) {
      vals.push(dossier.bullTargetVnd)
    }
    if (vals.length < 2) return null
    const rawMin = Math.min(...vals)
    const rawMax = Math.max(...vals)
    const span = rawMax - rawMin
    if (span <= 0) return null
    const minAxis = rawMin - span * 0.06
    const maxAxis = rawMax + span * 0.06
    const total = maxAxis - minAxis
    const toPct = (v: number | null) =>
      v !== null ? Math.min(96, Math.max(4, ((v - minAxis) / total) * 100)) : null
    return {
      stopPct: toPct(dossier.stopVnd),
      entryPct: toPct(dossier.entryVnd),
      ceilingPct: toPct(dossier.ceilingVnd),
      targetPct: toPct(dossier.targetVnd),
    }
  })()

  const scrubbedRationale = dossier?.orderDecision.rationale
    ? scrubResearchProse(dossier.orderDecision.rationale)
    : ""

  const actionBorderClass = dossier
    ? dossier.isBlockedOrZero
      ? "border-l-[var(--color-loss)] bg-[var(--color-loss-soft)]/50"
      : dossier.isSlotCappedReserve
        ? "border-l-[var(--color-mineral)] bg-[var(--color-soft)]/70"
        : dossier.orderDecision.code === "SELL" || dossier.orderDecision.code === "REDUCE"
          ? "border-l-[var(--color-warning)] bg-[var(--color-warning)]/10"
          : "border-l-[var(--color-gain)] bg-[var(--color-gain-soft)]/55"
    : ""

  const isSecondaryCta =
    !dossier ||
    dossier.isBlockedOrZero ||
    dossier.isSlotCappedReserve ||
    !isCurrentSession ||
    dossier.sizingShares <= 0

  return (
    <div className="flex-1 flex flex-col bg-[var(--color-surface)]">
      {marketAdviceBanner}

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-[264px_minmax(0,1fr)] divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)]">
        {/* LEFT 264px: Sticky Stock Selector Rail (Sorted: Allocated -> Reserve -> Blocked!) */}
        <aside
          aria-label="Danh sách cổ phiếu AI phân tích trong phiên"
          onKeyDown={handleRailKeyDown}
          className="flex flex-col bg-[var(--color-surface)] lg:sticky lg:top-[48px] lg:max-h-[calc(100dvh-96px)]"
        >
          <div className="p-3.5 border-b border-[var(--color-line)] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] font-semibold text-[var(--color-ink)]">
                Cổ phiếu phiên này ({filteredRail.length}/{railItems.length})
              </span>
              <span className="font-mono text-[10.5px] text-[var(--color-muted)]">↑ / ↓</span>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--color-muted)]" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm mã cổ phiếu…"
                aria-label="Tìm mã cổ phiếu trong phiên"
                className="h-7.5 w-full rounded-[6px] border border-[var(--color-line)] bg-[var(--color-paper)]/60 pl-8 pr-6 text-[12px] text-[var(--color-ink)] placeholder:text-[var(--color-muted)] focus:border-[var(--color-ink)] focus:bg-[var(--color-surface)] focus:outline-none"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Xóa tìm kiếm"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            <div className="grid grid-cols-3 gap-0.5 rounded-[6px] bg-[var(--color-paper)] p-0.5 text-[11px]">
              {(
                [
                  { id: "all", label: "Tất cả" },
                  { id: "allocated", label: "Được mua" },
                  { id: "other", label: "Chưa mua" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={statusFilter === opt.id}
                  onClick={() => setStatusFilter(opt.id)}
                  className={`rounded-[5px] py-1 font-medium transition-colors ${
                    statusFilter === opt.id
                      ? "bg-[var(--color-surface)] text-[var(--color-ink)] shadow-2xs ring-1 ring-black/[0.06]"
                      : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[var(--color-line)]/60">
            {filteredRail.length > 0 ? (
              filteredRail.map((item) => {
                const active = item.ticker === activeTicker
                return (
                  <button
                    key={item.ticker}
                    type="button"
                    aria-current={active ? "true" : undefined}
                    onClick={() => onSelectTicker(item.ticker)}
                    className={`relative w-full px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:bg-[var(--color-soft)] ${
                      active
                        ? "bg-[var(--color-soft)]/85 before:absolute before:inset-y-0 before:left-0 before:w-[2.5px] before:bg-[var(--color-mineral)]"
                        : "hover:bg-[var(--color-paper)]/70"
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[13.5px] font-bold text-[var(--color-ink)]">
                          {item.ticker}
                        </span>
                        {item.held && (
                          <span className="text-[10px] font-medium text-[var(--color-mineral)]">
                            · Đang giữ
                          </span>
                        )}
                      </div>
                      <span
                        className={`font-mono text-[11.5px] font-semibold tabular-nums whitespace-nowrap ${
                          item.category === "blocked"
                            ? "text-[var(--color-loss)] font-medium"
                            : item.allocatedWeightPct !== null && item.allocatedWeightPct > 0
                              ? "text-[var(--color-ink)]"
                              : item.isSlotCappedReserve
                                ? "text-[var(--color-mineral)]"
                                : "text-[var(--color-muted)]"
                        }`}
                      >
                        {item.category === "blocked"
                          ? "0% · Chặn"
                          : item.allocatedWeightPct !== null && item.allocatedWeightPct > 0
                            ? `${fmtPctVi(item.allocatedWeightPct, 1)} vốn`
                            : item.isSlotCappedReserve
                              ? "Dự phòng"
                              : item.upsidePct !== null
                                ? signedPctVi(item.upsidePct, 1)
                                : "—"}
                      </span>
                    </div>

                    <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
                      <span className={`font-medium truncate ${toneTextClass(item.badgeTone)}`}>
                        {item.badgeLabel}
                      </span>
                      <span className="font-mono text-[10.5px] text-[var(--color-muted)] whitespace-nowrap tabular-nums">
                        {item.category !== "blocked" && item.upsidePct !== null
                          ? `Mục tiêu ${signedPctVi(item.upsidePct, 1)}`
                          : item.css !== null
                            ? `Điểm ${fmtNumberVi(item.css, 1)}`
                            : "—"}
                      </span>
                    </div>
                  </button>
                )
              })
            ) : (
              <div className="px-4 py-8 text-center text-[12px] text-[var(--color-muted)]">
                <p>Không có mã khớp bộ lọc.</p>
                <button
                  type="button"
                  onClick={() => {
                    setSearch("")
                    setStatusFilter("all")
                  }}
                  className="mt-2 text-[11.5px] font-medium text-[var(--color-ink)] underline"
                >
                  Xóa bộ lọc
                </button>
              </div>
            )}
          </div>
        </aside>

        {/* RIGHT FLUID STOCK DECISION SHEET */}
        {dossier ? (
          <div className="min-w-0 divide-y divide-[var(--color-line)]">
            {/* BAND A: Ticker Verdict Header + Plain Action Callout + Price Map */}
            <section aria-label="Tóm tắt khuyến nghị cổ phiếu" className="px-5 py-4">
              <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-mono text-[24px] font-bold leading-none tracking-tight text-[var(--color-ink)]">
                      {dossier.ticker}
                    </h2>
                    {dossier.cioDecision && (
                      <span
                        className={`inline-flex items-center rounded-[5px] px-2 py-0.5 text-[11.5px] font-semibold whitespace-nowrap ${toneBadgeClass(dossier.cioDecision.tone)}`}
                      >
                        {dossier.cioDecision.label}
                      </span>
                    )}
                    {dossier.isSlotCappedReserve ? (
                      <span
                        className={`inline-flex items-center rounded-[5px] px-2 py-0.5 text-[11.5px] font-medium whitespace-nowrap ${toneBadgeClass("mineral")}`}
                      >
                        Dự phòng · Đã kín {allocatedTickers.length}/{allocatedTickers.length} vị thế
                      </span>
                    ) : (
                      (!dossier.cioDecision || dossier.orderDecision.code) && (
                        <span
                          className={`inline-flex items-center rounded-[5px] px-2 py-0.5 text-[11.5px] font-medium whitespace-nowrap ${toneBadgeClass(
                            dossier.orderDecision.code === "BLOCK"
                              ? "loss"
                              : dossier.orderDecision.code === "BUY"
                                ? "gain"
                                : "neutral"
                          )}`}
                        >
                          {dossier.orderDecision.label}
                        </span>
                      )
                    )}
                  </div>
                  <p className="mt-1.5 text-[12px] text-[var(--color-muted)]">
                    {dossier.months
                      ? `Tầm nhìn nắm giữ ${dossier.months} tháng`
                      : "Hồ sơ khuyến nghị AI"}
                    {dossier.valuationMeasures.length > 0
                      ? ` · Phương pháp định giá: ${dossier.valuationMeasures.join(", ")}`
                      : ""}
                    {isCurrentSession && valuedPosition
                      ? ` · Quỹ mẫu đang giữ ${fmtNumberVi(valuedPosition.quantity)} cp (${signedPctVi(valuedPosition.pnlPercent, 2)})`
                      : ""}
                  </p>
                </div>

                {/* Right: Expected Return, R:R, Live Check Link, Chart & Safe Trade CTA */}
                <div className="flex flex-wrap items-center gap-4">
                  {dossier.upsidePct !== null && !dossier.isBlockedOrZero && (
                    <div className="flex items-center gap-4">
                      <div>
                        <div className="text-[10.5px] text-[var(--color-muted)]">
                          Tiềm năng lúc phân tích
                        </div>
                        <div className="flex items-baseline gap-1.5 whitespace-nowrap">
                          <span className="text-[20px] font-semibold tracking-tight text-[var(--color-gain)]">
                            {signedPctVi(dossier.upsidePct, 1)}
                          </span>
                          <span className="font-mono text-[11.5px] text-[var(--color-ink-2)] tabular-nums">
                            → {fmtVnd(dossier.targetVnd)}
                          </span>
                        </div>
                      </div>
                      {dossier.rewardRiskRatio !== null && (
                        <div className="border-l border-[var(--color-line)] pl-3.5">
                          <div className="text-[10.5px] text-[var(--color-muted)]">Tỷ lệ Rủi ro : Lãi</div>
                          <div className="font-mono text-[14px] font-semibold text-[var(--color-ink)] whitespace-nowrap tabular-nums">
                            1 : {fmtNumberVi(dossier.rewardRiskRatio, 2)}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    {!isCurrentSession && (
                      <Link
                        to={`/research?ticker=${encodeURIComponent(dossier.ticker)}`}
                        className="inline-flex h-8 items-center rounded-[6px] border border-[var(--color-line)] px-2.5 text-[12px] font-medium text-[var(--color-mineral)] hover:border-[var(--color-ink)] transition-colors whitespace-nowrap"
                      >
                        Kiểm chứng hôm nay →
                      </Link>
                    )}
                    <Link
                      to={`/stock/${encodeURIComponent(dossier.ticker)}`}
                      className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--color-line)] px-2.5 text-[12px] font-medium text-[var(--color-ink-2)] hover:border-[var(--color-ink)] hover:text-[var(--color-ink)] transition-colors whitespace-nowrap"
                    >
                      <span>Biểu đồ</span>
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </Link>
                    <Link
                      to={dossier.tradeHref}
                      className={`inline-flex h-8 items-center rounded-[6px] px-3.5 text-[12px] font-semibold transition-opacity whitespace-nowrap ${
                        isSecondaryCta
                          ? "border border-[var(--color-line-strong)] bg-[var(--color-surface)] text-[var(--color-ink)] hover:bg-[var(--color-soft)] transition-colors"
                          : "btn-primary-tone"
                      }`}
                    >
                      {dossier.tradeActionLabel}
                    </Link>
                  </div>
                </div>
              </div>

              {/* Plain-Vietnamese 1-Sentence Action Summary */}
              <div
                className={`mt-3.5 rounded-[5px] border-l-[3px] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[var(--color-ink)] ${actionBorderClass}`}
              >
                <span className="font-semibold">Gợi ý hành động: </span>
                {dossier.actionSummary}
              </div>

              {/* Flat 5-Column Price & Suggested Allocation Strip */}
              <div className="mt-4 grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-[var(--color-line)] border-t border-[var(--color-line)] pt-3.5">
                <div className="py-1 sm:pr-3">
                  <div className="text-[11px] text-[var(--color-muted)]">Cắt lỗ nếu giảm dưới</div>
                  <div className="mt-0.5 font-mono text-[15px] font-semibold text-[var(--color-loss)] whitespace-nowrap tabular-nums">
                    {fmtVnd(dossier.stopVnd)}
                  </div>
                  <div className="font-mono text-[10.5px] text-[var(--color-muted)] tabular-nums">
                    {dossier.downsidePct !== null ? `−${fmtPctVi(dossier.downsidePct, 1)}` : "Chưa đặt ngưỡng"}
                  </div>
                </div>

                <div className="py-1 sm:px-3">
                  <div className="text-[11px] text-[var(--color-muted)]">Giá lúc phân tích</div>
                  <div className="mt-0.5 font-mono text-[15px] font-semibold text-[var(--color-ink)] whitespace-nowrap tabular-nums">
                    {fmtVnd(dossier.entryVnd)}
                  </div>
                  <div className="text-[10.5px] text-[var(--color-muted)]">
                    {date ? `Phiên ${displayDate(date)}` : "Giá tham chiếu"}
                  </div>
                </div>

                <div className="py-1 sm:px-3">
                  <div className="text-[11px] text-[var(--color-muted)]">Giá mua tối đa</div>
                  <div className="mt-0.5 font-mono text-[15px] font-semibold text-[var(--color-mineral)] whitespace-nowrap tabular-nums">
                    {fmtVnd(dossier.ceilingVnd)}
                  </div>
                  <div className="text-[10.5px] text-[var(--color-muted)]">Không mua đuổi trên mốc</div>
                </div>

                <div className="py-1 sm:px-3">
                  <div className="text-[11px] text-[var(--color-muted)]">
                    Giá mục tiêu{dossier.months ? ` (${dossier.months}T)` : ""}
                  </div>
                  <div className="mt-0.5 font-mono text-[15px] font-semibold text-[var(--color-gain)] whitespace-nowrap tabular-nums">
                    {fmtVnd(dossier.targetVnd)}
                  </div>
                  <div className="font-mono text-[10.5px] text-[var(--color-muted)] whitespace-nowrap tabular-nums">
                    {dossier.bullTargetVnd !== null
                      ? `Kịch bản tốt ${fmtVnd(dossier.bullTargetVnd)}`
                      : "Kịch bản cơ sở"}
                  </div>
                </div>

                <div className="py-1 sm:pl-3 col-span-2 sm:col-span-1">
                  <div className="text-[11px] text-[var(--color-muted)]">Tỷ trọng gợi ý</div>
                  <div className="mt-0.5 font-mono text-[15px] font-semibold text-[var(--color-ink)] whitespace-nowrap tabular-nums">
                    {dossier.isBlockedOrZero
                      ? "0% tài sản"
                      : dossier.isSlotCappedReserve
                        ? "0% (Dự phòng)"
                        : dossier.allocatedWeightPct !== null && dossier.allocatedWeightPct > 0
                          ? `${fmtPctVi(dossier.allocatedWeightPct, 1)} tài sản`
                          : "Chưa phân bổ"}
                  </div>
                  <div className="font-mono text-[10.5px] text-[var(--color-muted)] whitespace-nowrap tabular-nums">
                    {dossier.isBlockedOrZero
                      ? "Đứng ngoài · giữ tiền mặt"
                      : dossier.isSlotCappedReserve
                        ? allocatedTickers.length > 0
                          ? `Đã kín ${allocatedTickers.length}/${allocatedTickers.length} vị thế danh mục`
                          : "Đã kín hạn mức số mã"
                        : dossier.sizingShares > 0 && dossier.allocatedVnd > 0
                          ? `Quỹ mẫu 1 tỷ: ${fmtNumberVi(dossier.sizingShares)} cp`
                          : "Áp dụng theo vốn của bạn"}
                  </div>
                </div>
              </div>

              {/* Honest Linear Price Map (Zero Fabricated Fallback Prices) */}
              {corridor && (
                <div className="mt-4 pt-3 border-t border-[var(--color-line)]/70">
                  <div className="flex items-center justify-between text-[11px] text-[var(--color-muted)] mb-5">
                    <span>Bản đồ vùng giá (Cắt lỗ → Mua → Mục tiêu)</span>
                    <span className="font-mono tabular-nums">
                      {dossier.downsidePct !== null ? `Rủi ro −${fmtPctVi(dossier.downsidePct, 1)}` : ""}
                      {dossier.downsidePct !== null && dossier.upsidePct !== null ? " · " : ""}
                      {dossier.upsidePct !== null ? `Tiềm năng +${fmtPctVi(dossier.upsidePct, 1)}` : ""}
                    </span>
                  </div>
                  <div className="relative h-2 w-full rounded-full bg-[var(--color-paper)]">
                    {corridor.stopPct !== null &&
                      corridor.entryPct !== null &&
                      corridor.entryPct > corridor.stopPct && (
                        <div
                          className="absolute top-0 bottom-0 rounded-l-full bg-[var(--color-loss)]/25"
                          style={{
                            left: `${corridor.stopPct}%`,
                            width: `${corridor.entryPct - corridor.stopPct}%`,
                          }}
                        />
                      )}
                    {corridor.entryPct !== null &&
                      corridor.ceilingPct !== null &&
                      corridor.ceilingPct >= corridor.entryPct && (
                        <div
                          className="absolute top-0 bottom-0 bg-[var(--color-mineral)]/45"
                          style={{
                            left: `${corridor.entryPct}%`,
                            width: `${Math.max(1.2, corridor.ceilingPct - corridor.entryPct)}%`,
                          }}
                        />
                      )}
                    {corridor.entryPct !== null &&
                      corridor.targetPct !== null &&
                      corridor.targetPct > corridor.entryPct && (
                        <div
                          className="absolute top-0 bottom-0 rounded-r-full bg-[var(--color-gain)]/25"
                          style={{
                            left: `${Math.max(corridor.entryPct, corridor.ceilingPct ?? corridor.entryPct)}%`,
                            width: `${Math.max(
                              0,
                              corridor.targetPct -
                                Math.max(corridor.entryPct, corridor.ceilingPct ?? corridor.entryPct)
                            )}%`,
                          }}
                        />
                      )}

                    {corridor.stopPct !== null && (
                      <div
                        className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
                        style={{ left: `${corridor.stopPct}%` }}
                      >
                        <span className="block h-3 w-3 rounded-full border-2 border-[var(--color-surface)] bg-[var(--color-loss)]" />
                        <span className="absolute -top-5 left-0 font-mono text-[10px] font-medium text-[var(--color-loss)] whitespace-nowrap tabular-nums">
                          Cắt lỗ {fmtNumberVi(dossier.stopVnd)}
                        </span>
                      </div>
                    )}
                    {corridor.entryPct !== null && (
                      <div
                        className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
                        style={{ left: `${corridor.entryPct}%` }}
                      >
                        <span className="block h-3 w-3 rounded-full border-2 border-[var(--color-surface)] bg-[var(--color-ink)]" />
                        <span className="absolute top-4 left-1/2 -translate-x-1/2 font-mono text-[10px] font-semibold text-[var(--color-ink)] whitespace-nowrap tabular-nums">
                          Giá {fmtNumberVi(dossier.entryVnd)}
                        </span>
                      </div>
                    )}
                    {corridor.ceilingPct !== null &&
                      corridor.entryPct !== null &&
                      Math.abs(corridor.ceilingPct - corridor.entryPct) > 10 && (
                        <div
                          className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
                          style={{ left: `${corridor.ceilingPct}%` }}
                        >
                          <span className="block h-3 w-3 rounded-full border-2 border-[var(--color-surface)] bg-[var(--color-mineral)]" />
                          <span className="absolute -top-5 left-1/2 -translate-x-1/2 font-mono text-[10px] font-medium text-[var(--color-mineral)] whitespace-nowrap tabular-nums">
                            Mua ≤ {fmtNumberVi(dossier.ceilingVnd)}
                          </span>
                        </div>
                      )}
                    {corridor.targetPct !== null && (
                      <div
                        className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
                        style={{ left: `${corridor.targetPct}%` }}
                      >
                        <span className="block h-3 w-3 rounded-full border-2 border-[var(--color-surface)] bg-[var(--color-gain)]" />
                        <span className="absolute -top-5 right-0 font-mono text-[10px] font-semibold text-[var(--color-gain)] whitespace-nowrap tabular-nums">
                          Mục tiêu {fmtNumberVi(dossier.targetVnd)}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="h-4" aria-hidden="true" />
                </div>
              )}

              {scrubbedRationale && (
                <div className="mt-2 pt-2.5 border-t border-[var(--color-line)]/60 text-[12px] text-[var(--color-ink-2)]">
                  <span className="font-medium text-[var(--color-ink)]">Lưu ý quản trị rủi ro: </span>
                  {scrubbedRationale}
                </div>
              )}
            </section>

            {/* BAND B (MOVED UP!): Why AI Picked This Stock & Key Risks (Investor Story First!) */}
            <section aria-label="Lý do chọn mã và rủi ro cốt lõi" className="px-5 py-4 bg-[var(--color-paper)]/25">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-[13px] font-semibold text-[var(--color-ink)]">
                    Vì sao AI chọn {dossier.ticker} &amp; Rủi ro cốt lõi
                  </h3>
                  <span className="rounded-[5px] bg-[var(--color-paper)] px-2 py-0.5 text-[11px] font-medium text-[var(--color-ink-2)]">
                    {dossier.catalystType}
                  </span>
                  {dossier.ctsScore !== null && (
                    <span className="font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
                      · Điểm rủi ro phản biện: {fmtNumberVi(dossier.ctsScore, 1)}/100 (chặn &gt; 60)
                    </span>
                  )}
                </div>
                <Link
                  to={`/research?ticker=${encodeURIComponent(dossier.ticker)}`}
                  className="text-[12px] font-medium text-[var(--color-mineral)] hover:underline whitespace-nowrap"
                >
                  Xem kiểm chứng thực tế &amp; bài phân tích đầy đủ →
                </Link>
              </div>

              <div className="mt-3 grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[var(--color-line)] text-[12px]">
                <div className="py-2 md:py-0 md:pr-4">
                  <div className="text-[11px] font-semibold text-[var(--color-ink)]">
                    1. Động lực tăng giá
                  </div>
                  <p className="mt-1 leading-relaxed text-[var(--color-ink-2)]">
                    {dossier.catalystSummary ||
                      dossier.whyStock ||
                      dossier.whyNow ||
                      "Chưa có tóm tắt luận điểm."}
                  </p>
                </div>

                <div className="py-2 md:py-0 md:px-4">
                  <div className="text-[11px] font-semibold text-[var(--color-ink)]">
                    2. Điểm cần cảnh giác
                  </div>
                  {dossier.holes.length > 0 ? (
                    <ul className="mt-1 space-y-1 text-[var(--color-ink-2)]">
                      {dossier.holes.slice(0, 3).map((hole, idx) => (
                        <li key={idx} className="leading-relaxed">
                          • {hole}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1 leading-relaxed text-[var(--color-muted)]">
                      {dossier.counterRationale
                        ? dossier.counterRationale.slice(0, 180) +
                          (dossier.counterRationale.length > 180 ? "…" : "")
                        : "Chưa ghi nhận điểm yếu trọng yếu."}
                    </p>
                  )}
                </div>

                <div className="py-2 md:py-0 md:pl-4">
                  <div className="text-[11px] font-semibold text-[var(--color-ink)]">
                    3. Khi nào nên hủy kèo
                  </div>
                  {dossier.invalidations.length > 0 ? (
                    <ul className="mt-1 space-y-1 text-[var(--color-ink-2)]">
                      {dossier.invalidations.slice(0, 3).map((inv, idx) => (
                        <li key={idx} className="leading-relaxed">
                          • {inv}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1 text-[var(--color-muted)]">
                      Cắt lỗ dứt khoát nếu giá thủng {fmtVnd(dossier.stopVnd)}.
                    </p>
                  )}
                </div>
              </div>

              {dossier.counterRationale && (
                <details className="mt-3 pt-2.5 border-t border-[var(--color-line)]/60">
                  <summary className="cursor-pointer text-[11.5px] font-medium text-[var(--color-mineral)] hover:underline">
                    Đọc lập luận phản biện chi tiết
                  </summary>
                  <p className="mt-2 max-w-[95ch] text-[12px] leading-relaxed text-[var(--color-ink-2)]">
                    {dossier.counterRationale}
                  </p>
                </details>
              )}
            </section>

            {/* BAND C: Profit/Loss Scenario & 3 Safety Checks (Left 6) + Stock Quality Hexagon (Right 6) */}
            <div className="grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x divide-[var(--color-line)]">
              {/* LEFT 6/12 */}
              <section
                aria-label="Kịch bản lời lỗ và 3 tiêu chí an toàn"
                className="xl:col-span-6 px-5 py-4 flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-[13px] font-semibold text-[var(--color-ink)]">
                        Kịch bản Lời / Lỗ &amp; 3 tiêu chí an toàn
                      </h3>
                      {!dossier.isBlockedOrZero && dossier.allocatedVnd > 0 && (
                        <p className="text-[11px] text-[var(--color-muted)]">
                          Ví dụ minh họa theo Quỹ mẫu 1 tỷ ₫ (áp dụng cùng tỷ lệ % cho vốn cá nhân)
                        </p>
                      )}
                    </div>
                    {dossier.exceedsHardCap ? (
                      <span className="inline-flex items-center gap-1 rounded-[5px] bg-[var(--color-loss-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--color-loss)]">
                        <ShieldAlert className="h-3 w-3" />
                        Vượt trần lỗ 2% tài sản
                      </span>
                    ) : dossier.safetyMultiple !== null ? (
                      <span className="font-mono text-[11px] text-[var(--color-gain)] tabular-nums">
                        Lỗ tối đa {fmtNumberVi(dossier.maxLossNavPct, 2)}% tài sản (trần 2%)
                      </span>
                    ) : null}
                  </div>

                  {dossier.isBlockedOrZero ? (
                    <div className="mt-3 border-y border-[var(--color-line)]/70 py-3 text-[12px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[var(--color-loss)]">
                          Khối lượng giải ngân gợi ý: 0 cp (0 ₫)
                        </span>
                        <span className="font-mono text-[11px] text-[var(--color-muted)]">
                          0,0% tài sản
                        </span>
                      </div>
                      <p className="mt-1 text-[11.5px] text-[var(--color-muted)]">
                        AI chưa kích hoạt lệnh mua để bảo vệ vốn vì điều kiện thị trường hoặc giới hạn rủi ro chưa đạt ngưỡng an toàn.
                      </p>
                    </div>
                  ) : dossier.isSlotCappedReserve ? (
                    <div className="mt-3 border-y border-[var(--color-line)]/70 py-3 text-[12px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-[var(--color-mineral)]">
                          Danh sách dự phòng đạt chuẩn (0 cp trên Quỹ mẫu)
                        </span>
                        <span className="font-mono text-[11px] text-[var(--color-muted)]">
                          Đã kín {allocatedTickers.length}/{allocatedTickers.length} slot
                        </span>
                      </div>
                      <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--color-muted)]">
                        Quỹ mẫu AI đã phân bổ đủ hạn mức số mã tối đa trong chế độ thị trường này (
                        <strong className="font-mono font-medium text-[var(--color-ink)]">
                          {allocatedTickers.join(", ")}
                        </strong>
                        ) nên giữ {dossier.ticker} làm phương án dự phòng theo dõi.
                      </p>
                    </div>
                  ) : dossier.allocatedVnd > 0 ? (
                    <div className="mt-3 space-y-2.5 border-y border-[var(--color-line)]/70 py-3">
                      <div className="flex items-baseline justify-between gap-2 text-[12px]">
                        <span className="text-[var(--color-muted)]">
                          {dossier.isHeldPositionSizing
                            ? "Giá trị quỹ mẫu đang cầm"
                            : "Mức giải ngân mẫu (trên quỹ 1 tỷ)"}
                        </span>
                        <span className="font-mono font-semibold text-[var(--color-ink)] whitespace-nowrap tabular-nums">
                          {shortVnd(dossier.allocatedVnd)} ({fmtNumberVi(dossier.sizingShares)} cp ·{" "}
                          {fmtPctVi(dossier.allocatedWeightPct, 2)})
                        </span>
                      </div>

                      <div className="space-y-2 pt-1">
                        <div>
                          <div className="flex items-baseline justify-between gap-2 text-[11.5px]">
                            <span className="text-[var(--color-ink-2)]">Nếu chạm giá cắt lỗ</span>
                            <span className="font-mono font-semibold text-[var(--color-loss)] whitespace-nowrap tabular-nums">
                              {dossier.maxLossVnd > 0
                                ? `−${fmtVnd(dossier.maxLossVnd)} (−${fmtPctVi(dossier.maxLossNavPct, 2)} tài sản)`
                                : "Chưa có giá cắt lỗ"}
                            </span>
                          </div>
                          {dossier.maxLossVnd > 0 && (
                            <div className="mt-1 h-2 border-l border-[var(--color-line-strong)] flex items-center">
                              <div
                                className="h-1.5 rounded-r-[4px] bg-[var(--color-loss)]"
                                style={{ width: `${Math.max(4, dossier.stopBarPct)}%` }}
                              />
                            </div>
                          )}
                        </div>

                        <div>
                          <div className="flex items-baseline justify-between gap-2 text-[11.5px]">
                            <span className="text-[var(--color-ink-2)]">Nếu đạt giá mục tiêu</span>
                            <span className="font-mono font-semibold text-[var(--color-gain)] whitespace-nowrap tabular-nums">
                              {dossier.expectedGainVnd > 0
                                ? `+${fmtVnd(dossier.expectedGainVnd)} (+${fmtPctVi(dossier.expectedGainNavPct, 2)} tài sản)`
                                : "Chưa có giá mục tiêu"}
                            </span>
                          </div>
                          {dossier.expectedGainVnd > 0 && (
                            <div className="mt-1 h-2 border-l border-[var(--color-line-strong)] flex items-center">
                              <div
                                className="h-1.5 rounded-r-[4px] bg-[var(--color-gain)]"
                                style={{ width: `${Math.max(4, dossier.targetBarPct)}%` }}
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-3 border-y border-[var(--color-line)]/70 py-3 text-[12px] text-[var(--color-muted)]">
                      Chưa có mức phân bổ vốn mẫu cho {dossier.ticker} trong phiên này.
                    </p>
                  )}

                  {/* Honest 3-Step Safety Checklist */}
                  <div className="mt-3 space-y-2">
                    {dossier.checklist.map((item) => (
                      <div key={item.step} className="flex items-start gap-2 text-[11.5px]">
                        {item.state === "pass" ? (
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-gain)]" />
                        ) : item.state === "fail" ? (
                          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-loss)]" />
                        ) : (
                          <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-warning)]" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="font-medium text-[var(--color-ink)]">
                              {item.step}. {item.title}
                            </span>
                            <span
                              className={`font-mono text-[10.5px] font-medium whitespace-nowrap ${
                                item.state === "pass"
                                  ? "text-[var(--color-gain)]"
                                  : item.state === "fail"
                                    ? "text-[var(--color-loss)]"
                                    : "text-[var(--color-warning)]"
                              }`}
                            >
                              {item.status}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--color-muted)]">
                            {item.detail}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>

                  {executions.length > 0 && (
                    <details className="mt-3 pt-2.5 border-t border-[var(--color-line)]/60">
                      <summary className="cursor-pointer text-[11.5px] font-medium text-[var(--color-ink)] hover:underline">
                        Lịch sử lệnh của Quỹ mẫu AI ({executions.length} bản ghi)
                      </summary>
                      <div className="mt-2 overflow-x-auto">
                        <table className="w-full text-left font-mono text-[11.5px] tabular-nums whitespace-nowrap">
                          <thead className="border-b border-[var(--color-line)] text-[10px] uppercase tracking-[0.06em] text-[var(--color-muted)]">
                            <tr>
                              <th className="py-1.5 pr-3 font-medium">Chiều</th>
                              <th className="px-3 py-1.5 font-medium">Trạng thái</th>
                              <th className="px-3 py-1.5 text-right font-medium">Khối lượng</th>
                              <th className="px-3 py-1.5 text-right font-medium">Giá khớp</th>
                              <th className="py-1.5 pl-3 text-right font-medium">Thời gian</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--color-line)]/55">
                            {executions.map(({ row, record }, idx) => (
                              <tr key={record.id || idx}>
                                <td
                                  className={`py-1.5 pr-3 font-sans font-semibold ${
                                    record.side.code === "BUY"
                                      ? "text-[var(--color-gain)]"
                                      : record.side.code === "SELL"
                                        ? "text-[var(--color-loss)]"
                                        : "text-[var(--color-ink-2)]"
                                  }`}
                                >
                                  {record.side.label}
                                </td>
                                <td className="px-3 py-1.5 font-sans text-[var(--color-ink-2)]">
                                  {record.label}
                                </td>
                                <td className="px-3 py-1.5 text-right text-[var(--color-ink)]">
                                  {record.shares !== null ? `${fmtNumberVi(record.shares)} cp` : "—"}
                                </td>
                                <td className="px-3 py-1.5 text-right text-[var(--color-ink)]">
                                  {fmtVnd(record.price)}
                                </td>
                                <td className="py-1.5 pl-3 text-right text-[var(--color-muted)]">
                                  {fmtExecutionTime(row.generated_at || row.created_at)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </details>
                  )}
                </div>
              </section>

              {/* RIGHT 6/12: Plain-Vietnamese Stock Quality Score */}
              <section
                aria-label="Đánh giá chất lượng cổ phiếu"
                className="xl:col-span-6 px-5 py-4 flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-[13px] font-semibold text-[var(--color-ink)]">
                      Đánh giá chất lượng cổ phiếu
                    </h3>
                    <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
                      {dossier.conviction && (
                        <span className="font-semibold text-[var(--color-ink)]">
                          Xếp hạng {dossier.conviction}
                        </span>
                      )}
                      {dossier.percentile !== null && (
                        <span className="text-[var(--color-muted)]">
                          · Top {fmtPctVi(Math.max(0.1, 100 - dossier.percentile), 1)} toàn sàn
                        </span>
                      )}
                    </div>
                  </div>

                  {dossier.css !== null ? (
                    <>
                      <FactorHexagonChart
                        ticker={dossier.ticker}
                        css={dossier.css}
                        factors={dossier.factors}
                      />

                      {dossier.hasFundamentals ? (
                        <div className="mt-4 pt-3 border-t border-[var(--color-line)]/70 grid grid-cols-4 divide-x divide-[var(--color-line)] text-center font-mono tabular-nums">
                          <div className="pr-2">
                            <div className="font-sans text-[10.5px] text-[var(--color-muted)]">P/E</div>
                            <div className="mt-0.5 text-[12.5px] font-semibold text-[var(--color-ink)]">
                              {dossier.fundamentals.pe !== null
                                ? `${fmtNumberVi(dossier.fundamentals.pe, 1)}×`
                                : "—"}
                            </div>
                          </div>
                          <div className="px-2">
                            <div className="font-sans text-[10.5px] text-[var(--color-muted)]">P/B</div>
                            <div className="mt-0.5 text-[12.5px] font-semibold text-[var(--color-ink)]">
                              {dossier.fundamentals.pb !== null
                                ? `${fmtNumberVi(dossier.fundamentals.pb, 2)}×`
                                : "—"}
                            </div>
                          </div>
                          <div className="px-2">
                            <div className="font-sans text-[10.5px] text-[var(--color-muted)]">ROE</div>
                            <div
                              className={`mt-0.5 text-[12.5px] font-semibold ${
                                dossier.fundamentals.roe !== null && dossier.fundamentals.roe > 0
                                  ? "text-[var(--color-gain)]"
                                  : dossier.fundamentals.roe !== null && dossier.fundamentals.roe < 0
                                    ? "text-[var(--color-loss)]"
                                    : "text-[var(--color-ink)]"
                              }`}
                            >
                              {dossier.fundamentals.roe !== null
                                ? fmtPctVi(dossier.fundamentals.roe, 1)
                                : "—"}
                            </div>
                          </div>
                          <div className="pl-2">
                            <div className="font-sans text-[10.5px] text-[var(--color-muted)]">Nợ/Vốn</div>
                            <div className="mt-0.5 text-[12.5px] font-semibold text-[var(--color-ink)]">
                              {dossier.fundamentals.de !== null
                                ? `${fmtNumberVi(dossier.fundamentals.de, 2)}×`
                                : "—"}
                            </div>
                          </div>
                        </div>
                      ) : dossier.rs20dPct !== null || dossier.trendScore !== null || dossier.percentile !== null ? (
                        <div className="mt-4 pt-3 border-t border-[var(--color-line)]/70 grid grid-cols-3 divide-x divide-[var(--color-line)] text-center font-mono tabular-nums">
                          <div className="pr-2">
                            <div className="font-sans text-[10.5px] text-[var(--color-muted)]">
                              Sức mạnh giá 20P
                            </div>
                            <div
                              className={`mt-0.5 text-[12.5px] font-semibold ${
                                dossier.rs20dPct !== null && dossier.rs20dPct > 0
                                  ? "text-[var(--color-gain)]"
                                  : dossier.rs20dPct !== null && dossier.rs20dPct < 0
                                    ? "text-[var(--color-loss)]"
                                    : "text-[var(--color-ink)]"
                              }`}
                            >
                              {dossier.rs20dPct !== null ? signedPctVi(dossier.rs20dPct, 1) : "—"}
                            </div>
                          </div>
                          <div className="px-2">
                            <div className="font-sans text-[10.5px] text-[var(--color-muted)]">
                              Điểm xu hướng VSA
                            </div>
                            <div className="mt-0.5 text-[12.5px] font-semibold text-[var(--color-ink)]">
                              {dossier.trendScore !== null ? fmtNumberVi(dossier.trendScore, 1) : "—"}
                            </div>
                          </div>
                          <div className="pl-2">
                            <div className="font-sans text-[10.5px] text-[var(--color-muted)]">
                              Vị thế toàn sàn
                            </div>
                            <div className="mt-0.5 text-[12.5px] font-semibold text-[var(--color-mineral)]">
                              {dossier.percentile !== null
                                ? `Top ${fmtPctVi(Math.max(0.1, 100 - dossier.percentile), 1)}`
                                : "—"}
                            </div>
                          </div>
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <p className="mt-4 text-[12px] text-[var(--color-muted)]">
                      Chưa có bảng chấm điểm 6 tiêu chí cho {dossier.ticker} trong phiên này.
                    </p>
                  )}
                </div>
              </section>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-center px-6 py-16 text-[12.5px] text-[var(--color-muted)]">
            Chọn một mã cổ phiếu ở danh sách bên trái để xem chi tiết khuyến nghị.
          </div>
        )}
      </div>
    </div>
  )
}
