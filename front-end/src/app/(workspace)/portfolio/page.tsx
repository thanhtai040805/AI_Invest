"use client"

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ArrowUpDown, RefreshCw, RotateCcw, SlidersHorizontal, Trophy } from "lucide-react"
import { Link } from "@/lib/router"
import { portfolioApi, workspaceApi } from "@/lib/api"
import { arenaApi } from "@/lib/api/arena"
import { useResource } from "@/lib/api/use-resource"
import { usePortfolio, type PortfolioSnapshot } from "@/lib/use-portfolio"
import { localizeRegime } from "@/lib/war-room-analytics"
import {
  buildEquitySeries,
  buildMonthlyStats,
  DEFAULT_CHARTER,
  evaluateCharterCompliance,
  fmtNumberVi,
  fmtPctVi,
  fmtShortDate,
  fmtVnd,
  normalizeCharterSectorCode,
  normalizeOrdersAndRoundTrips,
  resolvePortfolioSector,
  signedPctVi,
  signedVnd,
  toFiniteNumber,
  type ClosedStockTrade,
  type EquityWindowSize,
  type PersonalCharter,
} from "@/lib/portfolio-analytics"
import dynamic from "next/dynamic"
import { PortfolioEquityChart } from "./_components/PortfolioEquityChart"

const PortfolioPerformanceView = dynamic(() =>
  import("./_components/PortfolioPerformanceView").then((m) => m.PortfolioPerformanceView)
)
const PortfolioLedgerView = dynamic(() =>
  import("./_components/PortfolioLedgerView").then((m) => m.PortfolioLedgerView)
)
const StockTradeAuditDrawer = dynamic(
  () => import("./_components/PortfolioLedgerView").then((m) => m.StockTradeAuditDrawer),
  { ssr: false }
)
const PersonalCharterModal = dynamic(
  () => import("./_components/PersonalCharterModal").then((m) => m.PersonalCharterModal),
  { ssr: false }
)
const VirtualAccountModal = dynamic(
  () => import("./_components/VirtualAccountModal").then((m) => m.VirtualAccountModal),
  { ssr: false }
)

type WorkspaceTab = "overview" | "performance" | "ledger"
type PositionSortKey =
  | "symbol"
  | "quantity"
  | "avgPrice"
  | "currentPrice"
  | "marketValue"
  | "weight"
  | "pnl"

const TAB_LIST: { id: WorkspaceTab; label: string }[] = [
  { id: "overview", label: "Tổng quan" },
  { id: "performance", label: "Hiệu suất" },
  { id: "ledger", label: "Sổ lệnh" },
]

export default function Portfolio() {
  const snapshotResource = useResource(
    () => portfolioApi.snapshot() as Promise<PortfolioSnapshot>,
    []
  )
  const overviewResource = useResource<{
    regime?: { date?: string; regime_label?: string | null; breadth_ma50?: number | null } | null
  }>(() => workspaceApi.overview(), [])
  const researchResource = useResource<{ theses?: { ticker?: string | null }[] }>(
    () => workspaceApi.research(),
    []
  )
  const arenaH2hResource = useResource(
    () => arenaApi.headToHead("all").catch(() => null),
    []
  )
  const snapshot = usePortfolio(snapshotResource.data, snapshotResource.reload)
  const summary = snapshot?.summary

  const marketRegime = useMemo(() => {
    const rawLabel = overviewResource.data?.regime?.regime_label
    return rawLabel ? localizeRegime(rawLabel) : null
  }, [overviewResource.data?.regime?.regime_label])

  const marketBreadthMa50Pct = useMemo(() => {
    const raw = toFiniteNumber(overviewResource.data?.regime?.breadth_ma50)
    if (raw === null) return null
    return raw <= 1 ? raw * 100 : raw
  }, [overviewResource.data?.regime?.breadth_ma50])

  const researchTickers = useMemo(() => {
    const set = new Set<string>()
    for (const row of researchResource.data?.theses ?? []) {
      const sym = String(row?.ticker || "").trim().toUpperCase()
      if (sym) set.add(sym)
    }
    return set
  }, [researchResource.data?.theses])

  const [activeTab, setActiveTab] = useState<WorkspaceTab>("overview")
  const [windowSize, setWindowSize] = useState<EquityWindowSize>("all")
  const [selectedSector, setSelectedSector] = useState<string | null>(null)
  const [selectedTradeForAudit, setSelectedTradeForAudit] = useState<ClosedStockTrade | null>(null)
  const [charterModalOpen, setCharterModalOpen] = useState(false)
  const [virtualAccountModalOpen, setVirtualAccountModalOpen] = useState(false)
  const [charterOverride, setCharterOverride] = useState<PersonalCharter | null>(null)
  const [posSortKey, setPosSortKey] = useState<PositionSortKey>("marketValue")
  const [posSortDir, setPosSortDir] = useState<"asc" | "desc">("desc")
  const [toastMsg, setToastMsg] = useState<string | null>(null)
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg)
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => {
      setToastMsg(null)
    }, 3400)
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    }
  }, [])

  const accountId = summary?.accountId || "default"

  // Hydrate PersonalCharter from Cloud DB (migrating localStorage if DB is still default)
  useEffect(() => {
    let cancelled = false
    portfolioApi
      .getCharter()
      .then((res) => {
        if (cancelled || !res?.charter) return
        if (res.isCustom) {
          const normalized: PersonalCharter = {
            styleTarget: res.charter.styleTarget,
            favoriteSectors: Array.from(
              new Set(res.charter.favoriteSectors.map((s) => normalizeCharterSectorCode(String(s)))),
            ).slice(0, 3),
            maxPosWeightPct: Number(res.charter.maxPosWeightPct) || DEFAULT_CHARTER.maxPosWeightPct,
            maxStopLossPct: Number(res.charter.maxStopLossPct) || DEFAULT_CHARTER.maxStopLossPct,
          }
          setCharterOverride(normalized)
          try {
            window.localStorage.setItem(`aiinvest:charter:${accountId}`, JSON.stringify(normalized))
          } catch {
            // ignore
          }
        } else if (typeof window !== "undefined") {
          try {
            const localRaw = window.localStorage.getItem(`aiinvest:charter:${accountId}`)
            if (localRaw) {
              const parsed = JSON.parse(localRaw) as Partial<PersonalCharter>
              if (parsed.styleTarget && parsed.maxPosWeightPct && parsed.maxStopLossPct) {
                void portfolioApi
                  .saveCharter({
                    styleTarget: parsed.styleTarget,
                    favoriteSectors: Array.isArray(parsed.favoriteSectors)
                      ? parsed.favoriteSectors.slice(0, 3)
                      : DEFAULT_CHARTER.favoriteSectors,
                    maxPosWeightPct: Number(parsed.maxPosWeightPct),
                    maxStopLossPct: Number(parsed.maxStopLossPct),
                  })
                  .catch(() => {})
              }
            }
          } catch {
            // ignore
          }
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [accountId])

  const charter = useMemo<PersonalCharter>(() => {
    if (charterOverride) return charterOverride
    if (typeof window === "undefined") return DEFAULT_CHARTER
    try {
      const saved = window.localStorage.getItem(`aiinvest:charter:${accountId}`)
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<PersonalCharter>
        const normalizedSectors = Array.isArray(parsed.favoriteSectors)
          ? Array.from(
              new Set(parsed.favoriteSectors.map((s) => normalizeCharterSectorCode(String(s))))
            ).slice(0, 3)
          : DEFAULT_CHARTER.favoriteSectors
        return {
          styleTarget:
            parsed.styleTarget === "T_PLUS" ||
            parsed.styleTarget === "SWING" ||
            parsed.styleTarget === "POSITION"
              ? parsed.styleTarget
              : DEFAULT_CHARTER.styleTarget,
          favoriteSectors: normalizedSectors,
          maxPosWeightPct: Number(parsed.maxPosWeightPct) || DEFAULT_CHARTER.maxPosWeightPct,
          maxStopLossPct: Number(parsed.maxStopLossPct) || DEFAULT_CHARTER.maxStopLossPct,
        }
      }
    } catch {
      // Ignore browser storage access errors
    }
    return DEFAULT_CHARTER
  }, [accountId, charterOverride])

  const handleSaveCharter = (next: PersonalCharter) => {
    setCharterOverride(next)
    try {
      window.localStorage.setItem(`aiinvest:charter:${accountId}`, JSON.stringify(next))
    } catch {
      // Ignore browser storage access errors
    }
    void portfolioApi
      .saveCharter(next)
      .then(() => {
        showToast(
          `Đã lưu & đồng bộ kỷ luật rủi ro (Tỷ trọng tối đa ${next.maxPosWeightPct}% · Cắt lỗ −${next.maxStopLossPct}%).`
        )
      })
      .catch(() => {
        showToast(
          `Đã lưu kỷ luật rủi ro cục bộ (Tỷ trọng tối đa ${next.maxPosWeightPct}% · Cắt lỗ −${next.maxStopLossPct}%).`
        )
      })
  }

  const rawOrders = useMemo(() => snapshot?.orders ?? [], [snapshot?.orders])
  const {
    normalizedOrders,
    filledOrdersCount,
    openOrders,
    closedTrades,
    totalGrossWinVnd,
    totalCutLossVnd,
  } = useMemo(() => normalizeOrdersAndRoundTrips(rawOrders), [rawOrders])

  const positions = useMemo(() => snapshot?.positions ?? [], [snapshot?.positions])
  const openingCash = toFiniteNumber(summary?.openingCash)

  const equityCurve = useMemo(
    () => snapshot?.performance?.equityCurve ?? [],
    [snapshot?.performance?.equityCurve]
  )
  const benchmarkCurve = useMemo(
    () => snapshot?.performance?.benchmarkCurve,
    [snapshot?.performance?.benchmarkCurve]
  )

  const windowEquityMeta = useMemo(
    () => buildEquitySeries(equityCurve, benchmarkCurve, openingCash, windowSize),
    [equityCurve, benchmarkCurve, openingCash, windowSize]
  )

  const monthlyStats = useMemo(
    () => buildMonthlyStats(equityCurve, openingCash),
    [equityCurve, openingCash]
  )

  const compliance = useMemo(
    () => evaluateCharterCompliance(positions, closedTrades, charter),
    [positions, closedTrades, charter]
  )

  const sortedPositions = useMemo(() => {
    const mul = posSortDir === "asc" ? 1 : -1
    return positions.toSorted((a, b) => {
      if (posSortKey === "symbol") return a.symbol.localeCompare(b.symbol) * mul
      const av =
        posSortKey === "marketValue"
          ? (a.marketValue ?? a.costBasis ?? a.avgPrice * a.quantity)
          : posSortKey === "currentPrice"
            ? (a.currentPrice ?? 0)
            : posSortKey === "weight"
              ? (a.weight ?? 0)
              : posSortKey === "pnl"
                ? (a.pnl ?? 0)
                : a[posSortKey]
      const bv =
        posSortKey === "marketValue"
          ? (b.marketValue ?? b.costBasis ?? b.avgPrice * b.quantity)
          : posSortKey === "currentPrice"
            ? (b.currentPrice ?? 0)
            : posSortKey === "weight"
              ? (b.weight ?? 0)
              : posSortKey === "pnl"
                ? (b.pnl ?? 0)
                : b[posSortKey]
      return (av - bv) * mul
    })
  }, [positions, posSortKey, posSortDir])

  const togglePositionSort = (key: PositionSortKey) => {
    if (posSortKey === key) {
      setPosSortDir((d) => (d === "desc" ? "asc" : "desc"))
    } else {
      setPosSortKey(key)
      setPosSortDir(key === "symbol" ? "asc" : "desc")
    }
  }

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const idx = TAB_LIST.findIndex((t) => t.id === activeTab)
    if (e.key === "ArrowRight") {
      e.preventDefault()
      setActiveTab(TAB_LIST[(idx + 1) % TAB_LIST.length].id)
    } else if (e.key === "ArrowLeft") {
      e.preventDefault()
      setActiveTab(TAB_LIST[(idx - 1 + TAB_LIST.length) % TAB_LIST.length].id)
    } else if (e.key === "Home") {
      e.preventDefault()
      setActiveTab(TAB_LIST[0].id)
    } else if (e.key === "End") {
      e.preventDefault()
      setActiveTab(TAB_LIST[TAB_LIST.length - 1].id)
    }
  }

  // Frameless Loading / Error / Empty Shell
  if (!snapshotResource.data && snapshotResource.loading) {
    return (
      <div className="w-full min-h-[calc(100dvh-48px)] bg-[var(--color-surface)] flex flex-col">
        <div className="h-12 px-5 border-b border-[var(--color-line)] flex items-center justify-between">
          <div className="relative h-4 w-36 overflow-hidden rounded bg-[var(--color-soft)]">
            <span className="skeleton-shimmer" />
          </div>
          <div className="flex items-center gap-3">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="relative h-4 w-16 overflow-hidden rounded bg-[var(--color-soft)]"
              >
                <span className="skeleton-shimmer" />
              </div>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)] border-b border-[var(--color-line)]">
          <div className="lg:col-span-8 px-5 py-5 space-y-4">
            <div className="relative h-8 w-56 overflow-hidden rounded bg-[var(--color-soft)]">
              <span className="skeleton-shimmer" />
            </div>
            <div className="relative h-[220px] w-full overflow-hidden rounded bg-[var(--color-paper)]">
              <span className="skeleton-shimmer" />
            </div>
          </div>
          <div className="lg:col-span-4 px-5 py-5 space-y-3">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div
                key={i}
                className="relative h-4 w-full overflow-hidden rounded bg-[var(--color-soft)]"
              >
                <span className="skeleton-shimmer" />
              </div>
            ))}
          </div>
        </div>
        <div className="px-5 py-5 space-y-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="relative h-10 w-full overflow-hidden rounded bg-[var(--color-paper)]"
            >
              <span className="skeleton-shimmer" />
            </div>
          ))}
        </div>
      </div>
    )
  }

  if ((!snapshotResource.data && snapshotResource.error) || !snapshot || !summary) {
    return (
      <div className="w-full min-h-[calc(100dvh-48px)] bg-[var(--color-surface)] flex flex-col items-center justify-center px-6 py-16 text-center">
        <p className="text-[14px] font-medium text-[var(--color-ink)]">
          {snapshotResource.error
            ? "Không tải được dữ liệu danh mục"
            : "Chưa có dữ liệu tài khoản"}
        </p>
        <p className="mt-1 max-w-md text-[12.5px] text-[var(--color-muted)]">
          {snapshotResource.error?.message ||
            "Cơ sở dữ liệu chưa có bản ghi phù hợp. AIInvest không hiển thị dữ liệu mẫu."}
        </p>
        <button
          type="button"
          onClick={() => void snapshotResource.reload()}
          className="mt-4 inline-flex h-8.5 items-center rounded-[6px] btn-primary-tone px-4 text-[12px] font-semibold"
        >
          Tải lại
        </button>
      </div>
    )
  }

  const rawSummaryObj = summary as unknown as Record<string, unknown>
  const navVnd = toFiniteNumber(summary.nav)
  const cashVnd = toFiniteNumber(summary.cash) ?? 0
  const lockedCashVnd = Math.max(0, toFiniteNumber(summary.lockedCash) ?? 0)
  const buyingPowerVnd = Math.max(0, toFiniteNumber(summary.buyingPower) ?? cashVnd - lockedCashVnd)
  const marketValueVnd =
    toFiniteNumber(rawSummaryObj.marketValue) ??
    (navVnd !== null ? Math.max(0, navVnd - cashVnd) : null)
  const totalCostVnd = toFiniteNumber(summary.totalCost)
  const realizedPnl = toFiniteNumber(summary.realizedPnl)
  const unrealizedPnl = toFiniteNumber(summary.unrealizedPnl)
  const totalPnl = toFiniteNumber(summary.totalPnl)
  const totalReturnPct = toFiniteNumber(summary.totalReturnPct)
  const dailyPnL = toFiniteNumber(summary.dailyPnL)
  const dailyPnLPercent = toFiniteNumber(summary.dailyPnLPercent)
  const feesPaid = toFiniteNumber(rawSummaryObj.fees)

  const sharpe = toFiniteNumber(snapshot.risks?.sharpe)
  const alpha = toFiniteNumber(snapshot.risks?.alpha)
  const beta = toFiniteNumber(snapshot.risks?.beta)
  const maxDrawdown = toFiniteNumber(snapshot.risks?.maxDrawdown)

  const totalPendingT2Shares = positions.reduce(
    (sum, p) => sum + Math.max(0, p.pendingT2Quantity ?? 0),
    0
  )

  const effectiveNav = navVnd ?? cashVnd + (marketValueVnd ?? 0)
  const buyingPowerPct =
    effectiveNav > 0 ? Math.max(0, Math.min(100, (buyingPowerVnd / effectiveNav) * 100)) : 0
  const lockedCashPct =
    effectiveNav > 0 ? Math.max(0, Math.min(100, (lockedCashVnd / effectiveNav) * 100)) : 0
  const stockWeightPct =
    effectiveNav > 0 && marketValueVnd !== null
      ? Math.max(0, Math.min(100, (marketValueVnd / effectiveNav) * 100))
      : 0
  const totalCashWeightPct = Math.max(0, Math.min(100, buyingPowerPct + lockedCashPct))

  const latestWindowPoint =
    windowEquityMeta.series.length > 0
      ? windowEquityMeta.series[windowEquityMeta.series.length - 1]
      : null

  const openDisciplineCount =
    compliance.overweightPositions.length + compliance.openStopLossBreaches.length

  const defaultTradeSymbol = positions[0]?.symbol || closedTrades[0]?.sym || ""
  const defaultTradeHref = defaultTradeSymbol
    ? `/trade?symbol=${encodeURIComponent(defaultTradeSymbol)}`
    : "/trade"

  return (
    <div className="relative w-full min-w-0 min-h-[calc(100dvh-48px)] bg-[var(--color-surface)] flex flex-col">
      {snapshotResource.fetching && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 inset-x-0 h-[1.5px] z-20 overflow-hidden bg-[var(--color-mineral)]/15"
        >
          <span className="skeleton-shimmer" />
        </div>
      )}

      {/* Unified 48px Frameless Workspace Header */}
      <header className="min-h-[48px] px-5 border-b border-[var(--color-line)] flex flex-wrap items-center justify-between gap-x-5 gap-y-2 bg-[var(--color-surface)]">
        {/* Left: Identity & Quiet Live Stats */}
        <div className="flex items-baseline gap-2.5 min-w-0 py-1.5">
          <h1 className="text-[15px] font-semibold tracking-tight text-[var(--color-ink)] whitespace-nowrap">
            Danh mục
          </h1>
          <span className="hidden sm:inline font-mono text-[11.5px] text-[var(--color-muted)] whitespace-nowrap tabular-nums">
            {positions.length} vị thế mở · {filledOrdersCount} lệnh khớp
            {openOrders.length > 0 && (
              <span className="text-[var(--color-ref)]"> · {openOrders.length} chờ khớp</span>
            )}
          </span>
        </div>

        {/* Center: Clean 3-Tab WAI-ARIA Underline Navigation */}
        <div
          role="tablist"
          aria-label="Phân khu danh mục đầu tư"
          onKeyDown={handleTabKeyDown}
          className="flex items-center gap-6 h-12"
        >
          {TAB_LIST.map((tab) => {
            const active = activeTab === tab.id
            return (
              <button
                key={tab.id}
                id={`tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`panel-${tab.id}`}
                tabIndex={active ? 0 : -1}
                onClick={() => setActiveTab(tab.id)}
                className={`relative h-full inline-flex items-center gap-1.5 text-[12.5px] whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:text-[var(--color-ink)] ${
                  active
                    ? "font-semibold text-[var(--color-ink)] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[var(--color-ink)]"
                    : "font-medium text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                }`}
              >
                <span>{tab.label}</span>
                {tab.id === "ledger" && (
                  <span className="font-mono text-[11px] font-normal text-[var(--color-muted)] tabular-nums">
                    ({normalizedOrders.length})
                  </span>
                )}
                {tab.id === "ledger" && openOrders.length > 0 && (
                  <span
                    aria-label={`${openOrders.length} lệnh đang chờ khớp`}
                    className="h-1.5 w-1.5 rounded-full bg-[var(--color-ref)]"
                  />
                )}
              </button>
            )
          })}
        </div>

        {/* Right: Restrained 3 Actions (Kỷ luật · Làm mới · Đặt lệnh -> /trade) */}
        <div className="flex shrink-0 items-center gap-2 py-1.5 whitespace-nowrap">
          <button
            type="button"
            onClick={() => setCharterModalOpen(true)}
            title={
              openDisciplineCount > 0
                ? `${openDisciplineCount} vị thế đang mở chạm ngưỡng kỷ luật cá nhân`
                : "Cài đặt ngưỡng tỷ trọng tối đa và cắt lỗ cho danh mục cá nhân"
            }
            className="relative inline-flex h-7.5 items-center gap-1.5 rounded-[6px] border border-[var(--color-line)] px-2.5 text-[12px] font-medium text-[var(--color-ink-2)] hover:border-[var(--color-ink)] hover:text-[var(--color-ink)] transition-colors"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Kỷ luật</span>
            {openDisciplineCount > 0 && (
              <span
                aria-label={`${openDisciplineCount} vị thế đang mở chạm ngưỡng kỷ luật rủi ro`}
                className="h-1.5 w-1.5 rounded-full bg-[var(--color-loss)]"
              />
            )}
          </button>

          <button
            type="button"
            onClick={() => setVirtualAccountModalOpen(true)}
            title="Cổ tức tự động, lịch sử mùa thực tập & làm mới vốn ảo về 1 tỷ ₫"
            className="inline-flex h-7.5 items-center gap-1.5 rounded-[6px] border border-[var(--color-line)] px-2.5 text-[12px] font-medium text-[var(--color-ink-2)] hover:border-[var(--color-ink)] hover:text-[var(--color-ink)] transition-colors"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Tài khoản ảo</span>
          </button>

          <button
            type="button"
            onClick={() => void snapshotResource.reload()}
            disabled={snapshotResource.fetching}
            title="Đồng bộ lại dữ liệu danh mục"
            className="inline-flex h-7.5 items-center gap-1.5 rounded-[6px] border border-[var(--color-line)] px-2.5 text-[12px] font-medium text-[var(--color-ink-2)] hover:border-[var(--color-ink)] hover:text-[var(--color-ink)] disabled:opacity-50 transition-colors"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${snapshotResource.fetching ? "animate-spin" : ""}`}
            />
            <span className="hidden md:inline">Làm mới</span>
          </button>

          <Link
            to={defaultTradeHref}
            className="inline-flex h-7.5 items-center rounded-[6px] btn-primary-tone px-3 text-[12px] font-semibold"
          >
            Đặt lệnh
          </Link>
        </div>
      </header>

      {/* TAB 1: TỔNG QUAN (NAV + Equity Chart + Balance Sheet + Live Open Positions above the fold) */}
      {activeTab === "overview" && (
        <div
          id="panel-overview"
          role="tabpanel"
          aria-labelledby="tab-overview"
          className="flex-1 min-w-0 flex flex-col"
        >
          {/* Quiet 1-line Head-to-Head Arena Strip vs 12 AI Agents Fund */}
          {arenaH2hResource.data && (
            <div className="px-5 py-2 border-b border-[var(--color-line)] bg-[var(--color-paper)]/55 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[12px]">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--color-ink)]">
                  <Trophy className="h-3.5 w-3.5 text-[var(--color-gold)]" aria-hidden="true" />
                  <span>Đấu trường 1 Tỷ vs Quỹ 12 AI Agents:</span>
                </span>
                <span className="font-mono tnum text-[var(--color-ink-2)]">
                  Bạn{" "}
                  <strong
                    className={
                      arenaH2hResource.data.myReturnPct >= 0
                        ? "text-[var(--color-gain)]"
                        : "text-[var(--color-loss)]"
                    }
                  >
                    {signedPctVi(arenaH2hResource.data.myReturnPct, 2)}
                  </strong>
                </span>
                <span className="text-[var(--color-line-strong)]">·</span>
                <span className="font-mono tnum text-[var(--color-ink-2)]">
                  Quỹ AI{" "}
                  <strong className="text-[var(--color-mineral)]">
                    {signedPctVi(arenaH2hResource.data.aiReturnPct, 2)}
                  </strong>
                </span>
                <span className="text-[var(--color-line-strong)]">·</span>
                <span
                  className={`font-mono tnum font-semibold ${
                    arenaH2hResource.data.alphaVsAiPct >= 0
                      ? "text-[var(--color-gain)]"
                      : "text-[var(--color-loss)]"
                  }`}
                >
                  {arenaH2hResource.data.alphaVsAiPct >= 0 ? "Dẫn trước" : "Bám đuổi"}{" "}
                  {signedPctVi(arenaH2hResource.data.alphaVsAiPct, 2)}
                </span>
                {arenaH2hResource.data.myRank && (
                  <span className="hidden md:inline font-mono tnum text-[var(--color-muted)]">
                    (Hạng #{arenaH2hResource.data.myRank}/{arenaH2hResource.data.totalCompetitors})
                  </span>
                )}
              </div>
              <Link
                to="/arena"
                className="font-medium text-[var(--color-mineral)] hover:underline whitespace-nowrap shrink-0"
              >
                Mở Đấu trường →
              </Link>
            </div>
          )}
          {/* Top Analytical Band: Left 8 cols Hero NAV & Chart | Right 4 cols Accounting Receipt, Allocation & Risk */}
          <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)] border-b border-[var(--color-line)]">
            {/* LEFT 8/12: Hero NAV + Honest Linear Equity & Drawdown Chart */}
            <section aria-label="Tài sản ròng và đường cong NAV" className="lg:col-span-8 min-w-0 px-5 py-4">
              <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
                <div>
                  <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--color-muted)]">
                    <span>Tài sản ròng (NAV)</span>
                    {snapshot.performance.asOf && (
                      <span className="font-mono normal-case tracking-normal text-[var(--color-muted)]">
                        · Đến {fmtShortDate(snapshot.performance.asOf)}
                      </span>
                    )}
                  </div>
                  {/* Standalone Hero KPI in Proportional Sans (Zero font-mono / Zero tnum per dataviz craft) */}
                  <div className="mt-1 text-[30px] sm:text-[32px] font-semibold leading-none tracking-[-0.025em] text-[var(--color-ink)]">
                    {fmtVnd(navVnd)}
                  </div>
                </div>

                {/* Inline Quiet Return & Window-Matched Benchmark Strip */}
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 font-mono text-[12px] tabular-nums">
                  <div>
                    <div className="font-sans text-[10.5px] text-[var(--color-muted)]">
                      Lãi / lỗ ròng
                    </div>
                    <div
                      className={`font-semibold ${
                        (totalPnl ?? 0) > 0
                          ? "text-[var(--color-gain)]"
                          : (totalPnl ?? 0) < 0
                            ? "text-[var(--color-loss)]"
                            : "text-[var(--color-ink)]"
                      }`}
                    >
                      {signedVnd(totalPnl)}{" "}
                      <span className="font-normal">({signedPctVi(totalReturnPct)})</span>
                    </div>
                  </div>

                  <div className="border-l border-[var(--color-line)] pl-4">
                    <div className="font-sans text-[10.5px] text-[var(--color-muted)]">
                      Hôm nay
                    </div>
                    <div
                      className={`font-semibold ${
                        (dailyPnL ?? 0) > 0
                          ? "text-[var(--color-gain)]"
                          : (dailyPnL ?? 0) < 0
                            ? "text-[var(--color-loss)]"
                            : "text-[var(--color-ink)]"
                      }`}
                    >
                      {signedVnd(dailyPnL)}{" "}
                      <span className="font-normal">({signedPctVi(dailyPnLPercent)})</span>
                    </div>
                  </div>

                  {latestWindowPoint && (
                    <div
                      className="border-l border-[var(--color-line)] pl-4"
                      title={
                        windowSize === "all"
                          ? `Hiệu suất danh mục trừ hiệu suất VN-Index trên toàn bộ lịch sử (${windowEquityMeta.series.length} phiên)`
                          : `Hiệu suất danh mục trừ hiệu suất VN-Index trong đúng cùng khung ${windowSize} phiên`
                      }
                    >
                      <div className="font-sans text-[10.5px] text-[var(--color-muted)]">
                        So với VNI ({windowSize === "all" ? "Toàn kỳ" : `${windowSize}P`})
                      </div>
                      <div
                        className={`font-semibold ${
                          latestWindowPoint.alphaSpreadPct >= 0
                            ? "text-[var(--color-gain)]"
                            : "text-[var(--color-loss)]"
                        }`}
                      >
                        {signedPctVi(latestWindowPoint.alphaSpreadPct)}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <PortfolioEquityChart
                curvePoints={equityCurve}
                benchmarkPoints={benchmarkCurve}
                openingCash={openingCash}
                currentNav={navVnd}
                windowSize={windowSize}
                onWindowSizeChange={setWindowSize}
              />
            </section>

            {/* RIGHT 4/12: Flat Accounting Receipt + Allocation Bar + 4 Quantitative Risk Metrics */}
            <aside
              aria-label="Phiếu đối soát tài sản và chỉ số rủi ro"
              className="lg:col-span-4 min-w-0 px-5 py-4 flex flex-col justify-between gap-4"
            >
              {/* 1. Flat Editorial Accounting Receipt (Balance Sheet separated from P&L Attribution) */}
              <div>
                <div className="flex items-center justify-between gap-2 pb-2">
                  <h2 className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[var(--color-muted)]">
                    Phiếu đối soát tài sản
                  </h2>
                  <span
                    className={`font-mono text-[10.5px] font-medium ${
                      summary.ledgerComplete ? "text-[var(--color-gain)]" : "text-[var(--color-ref)]"
                    }`}
                  >
                    {summary.ledgerComplete ? "Sổ cái khớp 100%" : "Đang đồng bộ"}
                  </span>
                </div>

                {/* Part A: Balance Sheet */}
                <dl className="space-y-1.5 text-[12px]">
                  <div className="flex items-baseline justify-between gap-2 whitespace-nowrap">
                    <dt className="text-[var(--color-ink-2)]">Vốn gốc ban đầu</dt>
                    <span className="flex-1 border-b border-dotted border-[var(--color-line)]" />
                    <dd className="font-mono font-medium text-[var(--color-ink)] tabular-nums">
                      {fmtVnd(openingCash)}
                    </dd>
                  </div>

                  <div className="flex items-baseline justify-between gap-2 whitespace-nowrap">
                    <dt className="text-[var(--color-ink-2)]">Sức mua khả dụng</dt>
                    <span className="flex-1 border-b border-dotted border-[var(--color-line)]" />
                    <dd className="font-mono font-medium text-[var(--color-ink)] tabular-nums">
                      {fmtVnd(buyingPowerVnd)}
                    </dd>
                  </div>

                  {lockedCashVnd > 0 && (
                    <div className="flex items-baseline justify-between gap-2 text-[11.5px] whitespace-nowrap">
                      <dt className="text-[var(--color-muted)]">Tiền phong tỏa chờ khớp</dt>
                      <span className="flex-1 border-b border-dotted border-[var(--color-line)]/70" />
                      <dd className="font-mono font-medium text-[var(--color-ref)] tabular-nums">
                        {fmtVnd(lockedCashVnd)}
                      </dd>
                    </div>
                  )}

                  <div className="flex items-baseline justify-between gap-2 whitespace-nowrap">
                    <dt className="text-[var(--color-ink-2)]">
                      Giá trị cổ phiếu ({positions.length} mã)
                    </dt>
                    <span className="flex-1 border-b border-dotted border-[var(--color-line)]" />
                    <dd className="font-mono font-medium text-[var(--color-ink)] tabular-nums">
                      {fmtVnd(marketValueVnd)}
                    </dd>
                  </div>
                </dl>

                {/* Hairline separating Balance Sheet vs P&L Attribution */}
                <dl className="mt-2.5 pt-2.5 border-t border-[var(--color-line)]/75 space-y-1.5 text-[12px]">
                  <div className="flex items-baseline justify-between gap-2 whitespace-nowrap">
                    <dt className="text-[var(--color-ink-2)]">Lãi / lỗ đang mở</dt>
                    <span className="flex-1 border-b border-dotted border-[var(--color-line)]" />
                    <dd
                      className={`font-mono font-medium tabular-nums ${
                        (unrealizedPnl ?? 0) > 0
                          ? "text-[var(--color-gain)]"
                          : (unrealizedPnl ?? 0) < 0
                            ? "text-[var(--color-loss)]"
                            : "text-[var(--color-ink)]"
                      }`}
                    >
                      {signedVnd(unrealizedPnl)}
                    </dd>
                  </div>

                  <div className="flex items-baseline justify-between gap-2 whitespace-nowrap">
                    <dt className="text-[var(--color-ink-2)]">Lãi / lỗ đã chốt (ròng)</dt>
                    <span className="flex-1 border-b border-dotted border-[var(--color-line)]" />
                    <dd
                      className={`font-mono font-medium tabular-nums ${
                        (realizedPnl ?? 0) > 0
                          ? "text-[var(--color-gain)]"
                          : (realizedPnl ?? 0) < 0
                            ? "text-[var(--color-loss)]"
                            : "text-[var(--color-ink)]"
                      }`}
                    >
                      {signedVnd(realizedPnl)}
                    </dd>
                  </div>

                  {feesPaid !== null && feesPaid > 0 && (
                    <div className="flex items-baseline justify-between gap-2 text-[11px] whitespace-nowrap">
                      <dt className="text-[var(--color-muted)]">Trong đó phí &amp; thuế đã nộp</dt>
                      <span className="flex-1 border-b border-dotted border-[var(--color-line)]/60" />
                      <dd className="font-mono text-[var(--color-muted)] tabular-nums">
                        −{fmtVnd(feesPaid)}
                      </dd>
                    </div>
                  )}

                  <div className="flex items-baseline justify-between gap-2 border-t-2 border-double border-[var(--color-line-strong)] pt-2 whitespace-nowrap">
                    <dt className="font-semibold text-[var(--color-ink)]">
                      Tổng lãi / lỗ ròng
                    </dt>
                    <dd
                      className={`font-mono text-[14px] font-bold tabular-nums ${
                        (totalPnl ?? 0) > 0
                          ? "text-[var(--color-gain)]"
                          : (totalPnl ?? 0) < 0
                            ? "text-[var(--color-loss)]"
                            : "text-[var(--color-ink)]"
                      }`}
                    >
                      {signedVnd(totalPnl)}
                    </dd>
                  </div>
                </dl>
              </div>

              {/* 2. Single Thin 6px Segmented Allocation Bar (Honest 0% behavior + true tooltip %) */}
              <div className="border-t border-[var(--color-line)] pt-3">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-[var(--color-muted)]">Cơ cấu tài sản</span>
                  <span className="font-mono text-[var(--color-ink-2)] tabular-nums">
                    Tiền mặt {fmtPctVi(totalCashWeightPct, 1)} · Cổ phiếu{" "}
                    {fmtPctVi(stockWeightPct, 1)}
                  </span>
                </div>
                <div
                  className="mt-1.5 flex h-1.5 w-full gap-[2px] overflow-hidden rounded-[3px] bg-[var(--color-paper)]"
                  role="img"
                  aria-label={`Tiền mặt ${fmtPctVi(totalCashWeightPct, 1)}, cổ phiếu ${fmtPctVi(stockWeightPct, 1)}`}
                >
                  {buyingPowerPct > 0 && (
                    <div
                      title={`Sức mua khả dụng: ${fmtVnd(buyingPowerVnd)} (${fmtPctVi(buyingPowerPct, 1)})`}
                      className="h-full bg-[var(--color-line-strong)]"
                      style={{ width: `${buyingPowerPct}%` }}
                    />
                  )}
                  {lockedCashPct > 0 && (
                    <div
                      title={`Tiền phong tỏa chờ khớp: ${fmtVnd(lockedCashVnd)} (${fmtPctVi(lockedCashPct, 1)})`}
                      className="h-full bg-[var(--color-ref)]"
                      style={{ width: `${lockedCashPct}%` }}
                    />
                  )}
                  {stockWeightPct > 0 && (
                    <div
                      title={`Cổ phiếu đang giữ: ${fmtVnd(marketValueVnd)} (${fmtPctVi(stockWeightPct, 1)})`}
                      className="h-full bg-[var(--color-mineral)]"
                      style={{ width: `${stockWeightPct}%` }}
                    />
                  )}
                </div>
                {marketRegime && (
                  <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-[var(--color-muted)] truncate">
                      Bối cảnh HOSE:{" "}
                      <strong
                        className={
                          marketRegime.tone === "loss"
                            ? "font-semibold text-[var(--color-loss)]"
                            : marketRegime.tone === "gain"
                              ? "font-semibold text-[var(--color-gain)]"
                              : "font-semibold text-[var(--color-ink-2)]"
                        }
                      >
                        {marketRegime.short}
                      </strong>
                      {marketBreadthMa50Pct !== null
                        ? ` · MA50 ${fmtPctVi(marketBreadthMa50Pct, 1)}`
                        : ""}
                    </span>
                    <Link
                      to="/agent"
                      className="shrink-0 font-medium text-[var(--color-mineral)] hover:underline whitespace-nowrap"
                    >
                      Thị trường →
                    </Link>
                  </div>
                )}
              </div>

              {/* 3. Flat Hairline 4-Metric Quantitative Risk Strip */}
              <div className="border-t border-[var(--color-line)] pt-3">
                <div className="grid grid-cols-4 divide-x divide-[var(--color-line)] text-center">
                  <div
                    className="pr-2"
                    title="Tỷ số Sharpe: lợi nhuận vượt trội trên mỗi đơn vị biến động rủi ro"
                  >
                    <div className="text-[10.5px] text-[var(--color-muted)]">Sharpe</div>
                    <div className="mt-0.5 font-mono text-[13.5px] font-semibold text-[var(--color-ink)] tabular-nums">
                      {fmtNumberVi(sharpe, 2)}
                    </div>
                  </div>
                  <div
                    className="px-2"
                    title="Alpha toàn kỳ: phần lợi nhuận vượt trội so với biến động VN-Index đã điều chỉnh theo Beta"
                  >
                    <div className="text-[10.5px] text-[var(--color-muted)]">Alpha</div>
                    <div
                      className={`mt-0.5 font-mono text-[13.5px] font-semibold tabular-nums ${
                        (alpha ?? 0) > 0
                          ? "text-[var(--color-gain)]"
                          : (alpha ?? 0) < 0
                            ? "text-[var(--color-loss)]"
                            : "text-[var(--color-ink)]"
                      }`}
                    >
                      {alpha !== null ? signedPctVi(alpha, 2) : "—"}
                    </div>
                  </div>
                  <div
                    className="px-2"
                    title="Hệ số Beta: mức độ nhạy cảm biến động của danh mục so với VN-Index"
                  >
                    <div className="text-[10.5px] text-[var(--color-muted)]">Beta</div>
                    <div className="mt-0.5 font-mono text-[13.5px] font-semibold text-[var(--color-ink)] tabular-nums">
                      {fmtNumberVi(beta, 2)}
                    </div>
                  </div>
                  <div
                    className="pl-2"
                    title="Sụt giảm tối đa (Max Drawdown) tính từ đỉnh NAV lịch sử"
                  >
                    <div className="text-[10.5px] text-[var(--color-muted)]">Max DD</div>
                    <div className="mt-0.5 font-mono text-[13.5px] font-semibold text-[var(--color-ink)] tabular-nums">
                      {maxDrawdown !== null ? fmtPctVi(-Math.abs(maxDrawdown), 2) : "—"}
                    </div>
                  </div>
                </div>
              </div>
            </aside>
          </div>

          {/* Optional Compact Live Open Orders Strip (Zero Hidden Pending Orders) */}
          {openOrders.length > 0 && (
            <div className="px-5 py-2 border-b border-[var(--color-line)] bg-[var(--color-paper)]/55 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--color-ink)]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[var(--color-ref)]" />
                  Đang chờ khớp ({openOrders.length}):
                </span>
                {openOrders.slice(0, 3).map((ord) => (
                  <span key={ord.id} className="font-mono text-[var(--color-ink-2)] tabular-nums">
                    <strong
                      className={`font-sans font-semibold ${
                        ord.side === "BUY" ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                      }`}
                    >
                      {ord.side === "BUY" ? "Mua" : "Bán"}
                    </strong>{" "}
                    <strong className="text-[var(--color-ink)]">{ord.symbol}</strong>{" "}
                    {fmtNumberVi(ord.remainingQuantity || ord.orderQuantity)} cp @{" "}
                    {fmtVnd(ord.price)}
                  </span>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setActiveTab("ledger")}
                className="font-medium text-[var(--color-mineral)] hover:underline whitespace-nowrap"
              >
                Xem trong Sổ lệnh →
              </button>
            </div>
          )}

          {/* Bottom Band: Immediate Actionable Open Positions Table */}
          <section aria-label="Vị thế đang nắm giữ" className="flex-1 flex flex-col">
            <div className="px-5 py-3 border-b border-[var(--color-line)] flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                <h2 className="text-[13.5px] font-semibold text-[var(--color-ink)]">
                  Vị thế đang nắm giữ
                </h2>
                <span className="font-mono text-[11.5px] text-[var(--color-muted)] tabular-nums">
                  {positions.length} mã
                  {totalCostVnd !== null ? ` · Giá vốn ${fmtVnd(totalCostVnd)}` : ""}
                  {totalPendingT2Shares > 0
                    ? ` · Chờ về T+2: ${fmtNumberVi(totalPendingT2Shares)} cp`
                    : summary.stalePrices.length === 0
                      ? " · Giá khớp Realtime"
                      : " · Giá đóng cửa"}
                </span>
              </div>

              <div className="flex items-center gap-3 text-[12px]">
                {openDisciplineCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setCharterModalOpen(true)}
                    className="font-medium text-[var(--color-loss)] hover:underline"
                  >
                    {openDisciplineCount} vị thế chạm ngưỡng kỷ luật →
                  </button>
                )}
                {closedTrades.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab("performance")}
                    className="font-medium text-[var(--color-mineral)] hover:underline"
                  >
                    Hiệu suất {closedTrades.length} mã đã chốt →
                  </button>
                )}
              </div>
            </div>

            {sortedPositions.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[12px] tabular-nums">
                  <thead className="border-b border-[var(--color-line)] text-[10.5px] uppercase tracking-[0.06em] text-[var(--color-muted)]">
                    <tr>
                      <th className="py-2.5 pl-5 pr-3 font-medium">
                        <button
                          type="button"
                          onClick={() => togglePositionSort("symbol")}
                          className="inline-flex items-center gap-1 hover:text-[var(--color-ink)]"
                        >
                          Mã · Ngành <ArrowUpDown className="h-3 w-3 opacity-60" />
                        </button>
                      </th>
                      <th className="px-3 py-2.5 text-right font-medium">
                        <button
                          type="button"
                          onClick={() => togglePositionSort("quantity")}
                          className="inline-flex items-center gap-1 hover:text-[var(--color-ink)]"
                        >
                          Khối lượng <ArrowUpDown className="h-3 w-3 opacity-60" />
                        </button>
                      </th>
                      <th className="px-3 py-2.5 text-right font-medium">
                        <button
                          type="button"
                          onClick={() => togglePositionSort("avgPrice")}
                          className="inline-flex items-center gap-1 hover:text-[var(--color-ink)]"
                        >
                          Giá vốn TB <ArrowUpDown className="h-3 w-3 opacity-60" />
                        </button>
                      </th>
                      <th className="px-3 py-2.5 text-right font-medium">
                        <button
                          type="button"
                          onClick={() => togglePositionSort("currentPrice")}
                          className="inline-flex items-center gap-1 hover:text-[var(--color-ink)]"
                        >
                          Thị giá <ArrowUpDown className="h-3 w-3 opacity-60" />
                        </button>
                      </th>
                      <th className="px-3 py-2.5 text-right font-medium">
                        <button
                          type="button"
                          onClick={() => togglePositionSort("marketValue")}
                          className="inline-flex items-center gap-1 hover:text-[var(--color-ink)]"
                        >
                          Giá trị <ArrowUpDown className="h-3 w-3 opacity-60" />
                        </button>
                      </th>
                      <th className="px-3 py-2.5 text-right font-medium">
                        <button
                          type="button"
                          onClick={() => togglePositionSort("weight")}
                          className="inline-flex items-center gap-1 hover:text-[var(--color-ink)]"
                        >
                          Tỷ trọng <ArrowUpDown className="h-3 w-3 opacity-60" />
                        </button>
                      </th>
                      <th className="px-3 py-2.5 text-right font-medium">
                        <button
                          type="button"
                          onClick={() => togglePositionSort("pnl")}
                          className="inline-flex items-center gap-1 hover:text-[var(--color-ink)]"
                        >
                          Lãi / Lỗ <ArrowUpDown className="h-3 w-3 opacity-60" />
                        </button>
                      </th>
                      <th className="py-2.5 pl-3 pr-5 text-right font-medium">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-line)]/55">
                    {sortedPositions.map((pos) => {
                      const sector = resolvePortfolioSector(pos.symbol, pos.sector)
                      const sellable = pos.sellableQuantity ?? pos.quantity
                      const pendingT2 = pos.pendingT2Quantity ?? 0
                      const lockedSell = pos.lockedQuantity ?? 0
                      const isOverweight =
                        pos.weight !== null && pos.weight > charter.maxPosWeightPct
                      const isStopBreach =
                        pos.pnlPercent !== null && pos.pnlPercent <= -charter.maxStopLossPct
                      const isGain = (pos.pnl ?? 0) >= 0

                      return (
                        <tr
                          key={pos.id || pos.symbol}
                          className="hover:bg-[var(--color-paper)]/65 transition-colors"
                        >
                          <td className="py-2.5 pl-5 pr-3 whitespace-nowrap">
                            <div className="flex items-center gap-2">
                              <Link
                                to={`/stock/${encodeURIComponent(pos.symbol)}`}
                                className="font-mono text-[13px] font-bold text-[var(--color-ink)] hover:text-[var(--color-mineral)] hover:underline"
                              >
                                {pos.symbol}
                              </Link>
                              <span className="text-[11.5px] text-[var(--color-muted)]">
                                {sector.label}
                              </span>
                              {pos.exchange && (
                                <span className="font-mono text-[10px] text-[var(--color-muted)]">
                                  · {pos.exchange}
                                </span>
                              )}
                            </div>
                          </td>

                          <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                            <div className="font-semibold text-[var(--color-ink)]">
                              {fmtNumberVi(pos.quantity)} cp
                            </div>
                            <div className="font-sans text-[10.5px] text-[var(--color-muted)]">
                              Khả dụng {fmtNumberVi(sellable)}
                              {pendingT2 > 0 ? (
                                <span className="text-[var(--color-ref)]">
                                  {" "}
                                  · Chờ T+2: {fmtNumberVi(pendingT2)}
                                </span>
                              ) : null}
                              {lockedSell > 0 ? ` · Chờ bán: ${fmtNumberVi(lockedSell)}` : null}
                            </div>
                          </td>

                          <td className="px-3 py-2.5 text-right font-mono text-[var(--color-ink-2)] whitespace-nowrap">
                            {fmtVnd(pos.avgPrice)}
                          </td>

                          <td className="px-3 py-2.5 text-right font-mono font-medium text-[var(--color-ink)] whitespace-nowrap">
                            {fmtVnd(pos.currentPrice)}
                          </td>

                          <td className="px-3 py-2.5 text-right font-mono font-semibold text-[var(--color-ink)] whitespace-nowrap">
                            {fmtVnd(pos.marketValue ?? pos.costBasis)}
                          </td>

                          <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                            <div
                              className={`font-medium ${
                                isOverweight
                                  ? "text-[var(--color-loss)] font-semibold"
                                  : "text-[var(--color-ink)]"
                              }`}
                            >
                              {pos.weight !== null ? fmtPctVi(pos.weight, 1) : "—"}
                            </div>
                            {isOverweight && (
                              <div className="font-sans text-[10px] text-[var(--color-loss)]">
                                Vượt {charter.maxPosWeightPct}%
                              </div>
                            )}
                          </td>

                          <td className="px-3 py-2.5 text-right font-mono whitespace-nowrap">
                            <div
                              className={`font-semibold ${
                                isGain ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                              }`}
                            >
                              {signedVnd(pos.pnl)}
                            </div>
                            <div
                              className={`text-[11px] ${
                                isGain ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                              }`}
                            >
                              {signedPctVi(pos.pnlPercent)}
                              {isStopBreach ? ` · Chạm −${charter.maxStopLossPct}%` : ""}
                            </div>
                          </td>

                          <td className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {researchTickers.has(pos.symbol.toUpperCase()) && (
                                <Link
                                  to={`/research?ticker=${encodeURIComponent(pos.symbol)}`}
                                  title={`Xem hồ sơ luận điểm AI của ${pos.symbol}`}
                                  className="inline-flex h-6.5 items-center rounded-[5px] px-1.5 text-[11px] font-medium text-[var(--color-mineral)] hover:bg-[var(--color-soft)] transition-colors"
                                >
                                  Hồ sơ AI
                                </Link>
                              )}
                              <Link
                                to={`/trade?symbol=${encodeURIComponent(pos.symbol)}&side=BUY`}
                                className="inline-flex h-6.5 items-center rounded-[5px] border border-[var(--color-line)] px-2 text-[11.5px] font-medium text-[var(--color-gain)] hover:border-[var(--color-gain)] hover:bg-[var(--color-gain-soft)] transition-colors"
                              >
                                Mua thêm
                              </Link>
                              {sellable >= 100 ? (
                                <Link
                                  to={`/trade?symbol=${encodeURIComponent(pos.symbol)}&side=SELL`}
                                  className="inline-flex h-6.5 items-center rounded-[5px] border border-[var(--color-line)] px-2 text-[11.5px] font-medium text-[var(--color-loss)] hover:border-[var(--color-loss)] hover:bg-[var(--color-loss-soft)] transition-colors"
                                >
                                  Bán
                                </Link>
                              ) : (
                                <span
                                  title="Cần tối thiểu 100 cổ phiếu khả dụng (đã về T+2) để đặt lệnh bán"
                                  className="inline-flex h-6.5 items-center rounded-[5px] border border-[var(--color-line)]/60 px-2 text-[11.5px] text-[var(--color-muted)] opacity-55 cursor-not-allowed"
                                >
                                  Bán
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="px-5 py-10 text-center">
                <p className="text-[13.5px] font-medium text-[var(--color-ink)]">
                  Tài khoản hiện không nắm giữ cổ phiếu (100% Tiền mặt: {fmtVnd(cashVnd)})
                </p>
                <p className="mt-1 text-[12px] text-[var(--color-muted)]">
                  Toàn bộ sức mua {fmtVnd(buyingPowerVnd)} đang sẵn sàng giải ngân trên sàn HOSE,
                  HNX, UPCOM.
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                  <Link
                    to="/trade"
                    className="inline-flex h-8.5 items-center rounded-[6px] btn-primary-tone px-4 text-[12px] font-semibold"
                  >
                    Đặt lệnh trên Khớp lệnh →
                  </Link>
                  <Link
                    to="/agent"
                    className="inline-flex h-8.5 items-center rounded-[6px] border border-[var(--color-line)] px-3.5 text-[12px] font-medium text-[var(--color-ink-2)] hover:border-[var(--color-ink)] hover:text-[var(--color-ink)] transition-colors"
                  >
                    Xem phân tích thị trường &amp; AI →
                  </Link>
                  {closedTrades.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveTab("performance")}
                      className="inline-flex h-8.5 items-center rounded-[6px] border border-[var(--color-line)] px-3.5 text-[12px] font-medium text-[var(--color-ink-2)] hover:border-[var(--color-ink)] hover:text-[var(--color-ink)] transition-colors"
                    >
                      Xem {closedTrades.length} mã đã tất toán
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: HIỆU SUẤT (Realized KPIs, Monthly Columns, Diverging Sector Lollipop, Honest Linear Scatter, Closed Trades) */}
      {activeTab === "performance" && (
        <div
          id="panel-performance"
          role="tabpanel"
          aria-labelledby="tab-performance"
          className="flex-1 min-w-0"
        >
          <PortfolioPerformanceView
            positions={positions}
            closedTrades={closedTrades}
            orders={normalizedOrders}
            equityCurve={equityCurve}
            asOfDate={snapshot.performance.asOf ?? undefined}
            openingCash={openingCash}
            filledOrdersCount={filledOrdersCount}
            totalGrossWinVnd={totalGrossWinVnd}
            totalCutLossVnd={totalCutLossVnd}
            monthlyStats={monthlyStats}
            charter={charter}
            compliance={compliance}
            researchTickers={researchTickers}
            selectedSector={selectedSector}
            onSelectSector={setSelectedSector}
            onSelectTradeForAudit={setSelectedTradeForAudit}
            onOpenCharter={() => setCharterModalOpen(true)}
          />
        </div>
      )}

      {/* TAB 3: SỔ LỆNH (Strict Mua Green / Bán Red, Filter-Aware CSV Export, Sortable Ledger) */}
      {activeTab === "ledger" && (
        <div id="panel-ledger" role="tabpanel" aria-labelledby="tab-ledger" className="flex-1 min-w-0">
          <PortfolioLedgerView
            orders={normalizedOrders}
            closedTrades={closedTrades}
            asOfDate={snapshot.performance.asOf ?? undefined}
            selectedSector={selectedSector}
            onSelectSector={setSelectedSector}
            onSelectTradeForAudit={setSelectedTradeForAudit}
            onNotify={showToast}
          />
        </div>
      )}

      {/* Focused Overlays (Mounted on demand) */}
      {selectedTradeForAudit && (
        <StockTradeAuditDrawer
          trade={selectedTradeForAudit}
          hasResearchDossier={researchTickers.has(selectedTradeForAudit.sym.toUpperCase())}
          onClose={() => setSelectedTradeForAudit(null)}
        />
      )}

      {charterModalOpen && (
        <PersonalCharterModal
          isOpen={charterModalOpen}
          charter={charter}
          onSave={handleSaveCharter}
          onClose={() => setCharterModalOpen(false)}
        />
      )}

      {virtualAccountModalOpen && (
        <VirtualAccountModal
          isOpen={virtualAccountModalOpen}
          onClose={() => setVirtualAccountModalOpen(false)}
          onPortfolioChanged={(msg) => {
            showToast(msg)
            void snapshotResource.reload()
          }}
        />
      )}

      {/* Confirmation Toast */}
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 right-5 z-50 rounded-[8px] border border-[var(--color-mineral)]/35 bg-[var(--color-raised)] px-3.5 py-2 text-[12px] font-medium text-[var(--color-ink)] shadow-xl shadow-black/35"
        >
          {toastMsg}
        </div>
      )}
    </div>
  )
}
