"use client"

import React, { Suspense, useCallback, useMemo, useState } from "react"
import { useSearchParams } from "next/navigation"
import { BookOpen, RefreshCw } from "lucide-react"
import { FinancialCalendar } from "@/components/FinancialCalendar"
import { marketApi, workspaceApi } from "@/lib/api"
import { useResource } from "@/lib/api/use-resource"
import { usePortfolio, type PortfolioSnapshot } from "@/lib/use-portfolio"
import { displayDate, validDate, vietnamDate } from "@/lib/financial-date"
import {
  approvedOrder,
  logSymbol,
  newest,
  numeric,
  object,
  related,
  timestamp,
  type RecordData,
} from "@/lib/agent-report"
import {
  buildEquitySeries,
  normalizeOrdersAndRoundTrips,
  signedPctVi,
} from "@/lib/portfolio-analytics"
import {
  extractLivePriceMap,
  filterAndSortTheses,
  normalizeResearchThesis,
  type RawResearchThesis,
  type ResearchThesisView,
} from "@/lib/research-analytics"
import {
  buildMacroSeries,
  buildSessionMonitoredPositions,
  buildSessionScreeningSummary,
  buildTickerVerdictDossier,
  localizeWarRoomStatus,
} from "@/lib/war-room-analytics"
import {
  WarRoomVerdictView,
  type RailTickerItem,
} from "./_components/WarRoomVerdictView"
import { WarRoomMarketView } from "./_components/WarRoomMarketView"
import { WarRoomFundView } from "./_components/WarRoomFundView"
import type { SectorStrengthPayload } from "@/components/SectorStrengthChart"
import { WarRoomAuditView, type AuditLogItem } from "./_components/WarRoomAuditView"
import { WarRoomMethodologyModal } from "./_components/WarRoomMethodologyModal"

interface AgentResponse {
  dates?: string[]
  theses?: RecordData[]
  counterTheses?: RecordData[]
  resolutions?: RecordData[]
  decisions?: RecordData[]
  positionHealth?: RecordData[]
  msHistory?: RecordData[]
  rlHistory?: RecordData[]
  logs?: { agent: string; entries?: RecordData[] }[]
  account?: RecordData
  mode?: string
}

type WarRoomTab = "market" | "verdicts" | "fund" | "audit"

const TABS: { id: WarRoomTab; label: string }[] = [
  { id: "market", label: "Thị trường" },
  { id: "verdicts", label: "Hành động phiên" },
  { id: "fund", label: "Quỹ mẫu AI" },
  { id: "audit", label: "Nhật ký quy trình" },
]

function recordDate(row: RecordData): string {
  return vietnamDate(row.analysis_date || row.date || timestamp(row))
}

function WarRoomSkeleton() {
  return (
    <div
      role="status"
      aria-label="Đang tải AI War Room"
      className="w-full min-h-[calc(100dvh-48px)] bg-[var(--color-surface)] flex flex-col"
    >
      <span className="sr-only">Đang tải phán quyết AI Committee…</span>
      <div className="h-12 px-5 border-b border-[var(--color-line)] flex items-center justify-between">
        <div className="relative h-4 w-40 overflow-hidden rounded bg-[var(--color-soft)]">
          <span className="skeleton-shimmer" />
        </div>
        <div className="flex items-center gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="relative h-4 w-24 overflow-hidden rounded bg-[var(--color-soft)]">
              <span className="skeleton-shimmer" />
            </div>
          ))}
        </div>
      </div>
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-[264px_minmax(0,1fr)] divide-x divide-[var(--color-line)]">
        <div className="p-4 space-y-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="relative h-14 overflow-hidden rounded bg-[var(--color-paper)]">
              <span className="skeleton-shimmer" />
            </div>
          ))}
        </div>
        <div className="p-5 space-y-5">
          <div className="relative h-24 overflow-hidden rounded bg-[var(--color-paper)]">
            <span className="skeleton-shimmer" />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="relative h-56 overflow-hidden rounded bg-[var(--color-paper)]">
              <span className="skeleton-shimmer" />
            </div>
            <div className="relative h-56 overflow-hidden rounded bg-[var(--color-paper)]">
              <span className="skeleton-shimmer" />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

export default function WarRoomPage() {
  return (
    <Suspense fallback={<WarRoomSkeleton />}>
      <WarRoomRoute />
    </Suspense>
  )
}

function WarRoomRoute() {
  const params = useSearchParams()
  // Read initial URL params once without keying <WarRoom> on replaceState updates
  const initialSymbol = params.get("ticker")?.trim().toUpperCase() || ""
  const rawDate = params.get("date")?.trim() || ""
  const initialDate = validDate(rawDate) ? rawDate : null
  return (
    <WarRoom
      initialSymbol={initialSymbol}
      initialDate={initialDate}
    />
  )
}

function syncUrlParams(nextDate: string | null, nextTicker: string) {
  if (typeof window === "undefined") return
  try {
    const url = new URL(window.location.href)
    if (nextDate) url.searchParams.set("date", nextDate)
    else url.searchParams.delete("date")
    if (nextTicker) url.searchParams.set("ticker", nextTicker)
    else url.searchParams.delete("ticker")
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`)
  } catch {
    // Ignore history restrictions
  }
}

function WarRoom({
  initialSymbol,
  initialDate,
}: {
  initialSymbol: string
  initialDate: string | null
}) {
  // Default to Tab 1 (Thị trường) for Top-Down orientation, unless deep-linked to a specific ticker from /research!
  const [activeTab, setActiveTab] = useState<WarRoomTab>(
    initialSymbol ? "verdicts" : "market"
  )
  const [selectedDate, setSelectedDate] = useState<string | null>(initialDate)
  const [symbol, setSymbol] = useState<string>(initialSymbol)
  const [methodologyOpen, setMethodologyOpen] = useState<boolean>(false)

  const resource = useResource(async () => {
    const today = vietnamDate()
    const resolveReport = async (): Promise<AgentResponse> => {
      if (selectedDate !== null) {
        return (await workspaceApi.agent(selectedDate || undefined)) as AgentResponse
      }
      const todayRes = (await workspaceApi.agent(today)) as AgentResponse
      const hasTodayData =
        (todayRes?.theses?.length ?? 0) > 0 ||
        (todayRes?.decisions?.length ?? 0) > 0 ||
        (todayRes?.logs?.some((g) => (g.entries?.length ?? 0) > 0) ?? false)
      if (todayRes?.dates?.length && (!hasTodayData || !todayRes.dates.includes(today))) {
        return (await workspaceApi.agent(todayRes.dates[0])) as AgentResponse
      }
      return todayRes
    }

    const report = await resolveReport()
    const msGroup = (report?.logs || []).find((g) => g.agent === "market_surveillance")
    return {
      report,
      msEntries: report?.msHistory?.length ? report.msHistory : msGroup?.entries || [],
    }
  }, [selectedDate])

  const accountResource = useResource<PortfolioSnapshot>(() => workspaceApi.agentPortfolio(), [])
  const researchResource = useResource<{ theses?: RecordData[] }>(() => workspaceApi.research(), [])
  const snapshotResource = useResource<unknown>(() => marketApi.snapshot(), [])
  const sectorStrengthResource = useResource<SectorStrengthPayload>(
    () => marketApi.sectorStrength({ weighting: "cap_25" }) as Promise<SectorStrengthPayload>,
    []
  )
  const indicesResource = useResource<{
    indices?: { name?: string; value?: number; changePercent?: number }[]
  }>(() => marketApi.indices(), [])
  const portfolio = usePortfolio(accountResource.data, accountResource.reload)

  const liveVnIndex = useMemo(() => {
    const list = indicesResource.data?.indices ?? []
    const vni = list.find((i) => String(i.name || "").toUpperCase() === "VNINDEX")
    if (!vni || typeof vni.value !== "number") return null
    return {
      value: vni.value,
      changePercent: typeof vni.changePercent === "number" ? vni.changePercent : null,
    }
  }, [indicesResource.data?.indices])

  const thesisHighlightedDates = useMemo(() => {
    const raw = researchResource.data?.theses ?? []
    const unique = new Set<string>()
    for (const row of raw) {
      const d = vietnamDate(row.analysis_date || row.date || timestamp(row))
      if (d) unique.add(d)
    }
    return [...unique]
  }, [researchResource.data?.theses])

  const data = resource.data?.report ?? null
  const msHistorySeries = useMemo(() => resource.data?.msEntries ?? [], [resource.data?.msEntries])
  const todayDate = vietnamDate()

  const date =
    selectedDate !== null
      ? selectedDate
      : !data
        ? ""
        : data.dates?.includes(todayDate) || !data.dates?.length
          ? todayDate
          : data.dates[0]

  const latestDataDate = data?.dates?.[0] || todayDate
  const isCurrentSession = !date || date === todayDate || date === latestDataDate

  const liveResearchTheses = useMemo<ResearchThesisView[]>(() => {
    const rawList = (researchResource.data?.theses ?? []) as unknown as RawResearchThesis[]
    if (rawList.length === 0) return []
    const livePrices = extractLivePriceMap(snapshotResource.data)
    const openPositions = new Map(
      (portfolio?.positions ?? []).map((p) => [p.symbol.toUpperCase(), p])
    )
    const { closedTrades: closedList } = normalizeOrdersAndRoundTrips(portfolio?.orders ?? [])
    const closedTrades = new Map(closedList.map((c) => [c.sym.toUpperCase(), c]))
    const normalized = rawList.map((raw) =>
      normalizeResearchThesis(raw, {
        context: {
          livePrices,
          openPositions,
          closedTrades,
          referenceDate: latestDataDate,
        },
      })
    )
    return filterAndSortTheses(normalized, {
      query: "",
      lifecycleGroup: "all",
      catalystFilter: "all",
      sortBy: "smart",
    })
  }, [
    researchResource.data?.theses,
    snapshotResource.data,
    portfolio?.positions,
    portfolio?.orders,
    latestDataDate,
  ])

  const fundAlphaSummary = useMemo(() => {
    if (!portfolio?.performance?.equityCurve?.length) return null
    const eq = buildEquitySeries(
      portfolio.performance.equityCurve,
      portfolio.performance.benchmarkCurve,
      portfolio.summary.openingCash,
      "all"
    )
    const last = eq.series[eq.series.length - 1]
    if (!last) return null
    return {
      portRetPct: last.windowPortRetPct,
      vniRetPct: last.vniRetPct,
      alphaPct: last.alphaSpreadPct,
      sessionsCount: eq.series.length,
    }
  }, [portfolio])

  const theses = useMemo(() => {
    if (!data) return []
    return newest(data.theses || []).filter((row) => !date || recordDate(row) === date)
  }, [data, date])

  const resolutions = useMemo(() => data?.resolutions ?? [], [data?.resolutions])
  const counterTheses = useMemo(() => data?.counterTheses ?? [], [data?.counterTheses])

  const datedPlans = useMemo(() => {
    if (!data) return []
    const all = newest(data.decisions || [])
    return date ? all.filter((row) => recordDate(row) === date) : all
  }, [data, date])

  const allLogs = useMemo<AuditLogItem[]>(() => {
    if (!data) return []
    return (data.logs || [])
      .flatMap((group) => (group.entries || []).map((entry) => ({ agent: group.agent, entry })))
      .sort((a, b) => (Date.parse(timestamp(b.entry)) || 0) - (Date.parse(timestamp(a.entry)) || 0))
  }, [data])

  // Date-scoped logs for consistent header count & audit ledger
  const datedLogs = useMemo<AuditLogItem[]>(() => {
    if (!date) return allLogs
    return allLogs.filter((l) => recordDate(l.entry) === date)
  }, [allLogs, date])

  // STRICT BUSINESS RULE: Only tickers ACTUALLY appraised in Vòng 2 (theses/decisions) on THIS date.
  // NEVER inject stale URL ticker params as phantom stocks on dates with 0 recommendations!
  const symbols = useMemo(() => {
    return [
      ...new Set(
        [...theses, ...datedPlans]
          .map((row) => String(row.ticker || "").trim().toUpperCase())
          .filter(Boolean)
      ),
    ]
  }, [theses, datedPlans])

  const entriesFor = useCallback(
    (agentCode: string) => datedLogs.filter((l) => l.agent === agentCode),
    [datedLogs]
  )

  const msEntry = entriesFor("market_surveillance")[0]?.entry
  const udEntry = entriesFor("universe_discovery")[0]?.entry
  const riskLogs = useMemo(() => entriesFor("portfolio_risk").map((l) => l.entry), [entriesFor])
  const eqEntries = useMemo(() => entriesFor("equity_research").map((l) => l.entry), [entriesFor])
  const itEntries = useMemo(() => entriesFor("investment_thesis").map((l) => l.entry), [entriesFor])
  const pmEntries = useMemo(() => entriesFor("position_monitoring").map((l) => l.entry), [entriesFor])

  const sessionScreening = useMemo(
    () => buildSessionScreeningSummary({ eqEntries, itEntries, udEntry, limit: 200 }),
    [eqEntries, itEntries, udEntry]
  )

  const sessionPositions = useMemo(
    () => buildSessionMonitoredPositions(pmEntries),
    [pmEntries]
  )

  const govEntry = useMemo(() => {
    const govList = entriesFor("system_governance")
    return (
      govList.find((item) => {
        const audit = object(item.entry.audit_trail_verification)
        return audit.system_status !== undefined || audit.chain_integrity_valid !== undefined
      })?.entry || govList[0]?.entry
    )
  }, [entriesFor])

  const matchingForTicker = useCallback(
    (agentCode: string, sym: string) =>
      entriesFor(agentCode).filter(
        (log) =>
          sym &&
          (logSymbol(log.agent, log.entry) === sym ||
            String(log.entry.ticker || "").toUpperCase() === sym ||
            String(object(log.entry.garch_cash_trace).ticker || "").toUpperCase() === sym)
      ),
    [entriesFor]
  )

  const allocatedTickersInSession = useMemo(() => {
    const list: string[] = []
    for (const sym of symbols) {
      const plan = newest(datedPlans.filter((row) => String(row.ticker || "").toUpperCase() === sym))[0]
      if (!plan) continue
      const ord = approvedOrder(plan, riskLogs)
      if (ord.code !== "BLOCK" && ord.shares !== null && ord.shares > 0) {
        list.push(sym)
      }
    }
    return list
  }, [symbols, datedPlans, riskLogs])

  const dossiersByTicker = useMemo(() => {
    const map = new Map<string, ReturnType<typeof buildTickerVerdictDossier>>()
    const maxSlotsFilled = allocatedTickersInSession.length > 0
    const sessionAllocatedCount = allocatedTickersInSession.length || 3

    for (const sym of symbols) {
      const th = theses.find((row) => String(row.ticker || "").toUpperCase() === sym)
      const res = th ? related(resolutions, th) : undefined
      const cnt = th ? related(counterTheses, th) : undefined
      const plan = newest(datedPlans.filter((row) => String(row.ticker || "").toUpperCase() === sym))[0]
      const eq = matchingForTicker("equity_research", sym)[0]?.entry
      const pos = isCurrentSession
        ? portfolio?.positions.find((p) => p.symbol.toUpperCase() === sym)
        : undefined

      map.set(
        sym,
        buildTickerVerdictDossier({
          ticker: sym,
          thesis: th,
          counter: cnt,
          resolution: res,
          plan,
          riskLogs,
          eqEntry: eq,
          msEntry,
          udEntry,
          valuedPosition: pos,
          summary: portfolio?.summary,
          isCurrentSession,
          maxSlotsFilled,
          sessionAllocatedCount,
        })
      )
    }
    return map
  }, [
    symbols,
    allocatedTickersInSession,
    theses,
    resolutions,
    counterTheses,
    datedPlans,
    matchingForTicker,
    isCurrentSession,
    portfolio,
    riskLogs,
    msEntry,
    udEntry,
  ])

  const railItems = useMemo<RailTickerItem[]>(() => {
    const items = symbols.map((sym) => {
      const d = dossiersByTicker.get(sym)
      const isHeld = isCurrentSession && !!portfolio?.positions.some((p) => p.symbol.toUpperCase() === sym)
      const badge = d?.isSlotCappedReserve
        ? { label: "Dự phòng · Hết slot", tone: "mineral" as const }
        : d?.cioDecision
          ? { label: d.cioDecision.label, tone: d.cioDecision.tone }
          : {
              label: d?.orderDecision.label || "Chờ thẩm định",
              tone: localizeWarRoomStatus(d?.orderDecision.code).tone,
            }
      return {
        ticker: sym,
        category: d?.verdictCategory ?? "pending",
        badgeLabel: badge.label,
        badgeTone: badge.tone,
        upsidePct: d?.upsidePct ?? null,
        css: d?.css ?? null,
        held: isHeld,
        allocatedWeightPct: d?.allocatedWeightPct ?? null,
        sizingShares: d?.sizingShares ?? 0,
        isSlotCappedReserve: Boolean(d?.isSlotCappedReserve),
      }
    })

    // Investor priority order: (1) Allocated > 0% -> (2) Reserve -> (3) Pending -> (4) Blocked last!
    const rank = (item: RailTickerItem) => {
      if (item.category === "blocked") return 4
      if (item.sizingShares > 0) return 1
      if (item.isSlotCappedReserve) return 2
      return 3
    }

    return items.sort((a, b) => {
      const rA = rank(a)
      const rB = rank(b)
      if (rA !== rB) return rA - rB
      const wCmp = (b.allocatedWeightPct ?? 0) - (a.allocatedWeightPct ?? 0)
      if (Math.abs(wCmp) > 0.05) return wCmp
      return (b.upsidePct ?? -Infinity) - (a.upsidePct ?? -Infinity)
    })
  }, [symbols, dossiersByTicker, isCurrentSession, portfolio])

  const resolvedActiveTicker = symbols.includes(symbol)
    ? symbol
    : railItems[0]?.ticker || symbols[0] || ""

  const activeDossier = resolvedActiveTicker
    ? (dossiersByTicker.get(resolvedActiveTicker) ?? null)
    : null
  const activeExecutionEntries = useMemo(
    () =>
      resolvedActiveTicker
        ? matchingForTicker("trade_execution", resolvedActiveTicker).map((l) => l.entry)
        : [],
    [resolvedActiveTicker, matchingForTicker]
  )
  const activeValuedPosition = isCurrentSession
    ? portfolio?.positions.find((p) => p.symbol.toUpperCase() === resolvedActiveTicker)
    : undefined

  // Defense-mode summary props when 0 tickers appraised
  const macroSnapshot = useMemo(
    () => buildMacroSeries(msHistorySeries, msEntry, date || undefined),
    [msHistorySeries, msEntry, date]
  )
  const msOut = object(msEntry?.outputs)
  const regimeRaw = String(msOut.current_regime || "")
  const dominantRegimeProb = Math.max(
    macroSnapshot.regimeProbabilities.bull,
    macroSnapshot.regimeProbabilities.range,
    macroSnapshot.regimeProbabilities.bear
  )
  const breadthMa20Pct =
    numeric(msOut.breadth_above_ma20_pct) ??
    (macroSnapshot.points.length > 0
      ? macroSnapshot.points[macroSnapshot.points.length - 1].breadth20
      : null)
  const prevBreadthMa20Pct =
    macroSnapshot.points.length >= 2
      ? macroSnapshot.points[macroSnapshot.points.length - 2].breadth20
      : null
  const cashTargetPct = numeric(msOut.garch_cash_target_pct)
  const udCounts = object(udEntry?.filtered_counts)
  const exclusionsCount = Array.isArray(udCounts.exclusion_log)
    ? udCounts.exclusion_log.length
    : Array.isArray(udEntry?.exclusion_log)
      ? udEntry.exclusion_log.length
      : 0

  const handleSelectDate = (nextDate: string) => {
    setSelectedDate(nextDate)
    setSymbol("")
    syncUrlParams(nextDate || null, "")
  }

  const handleSelectTicker = (nextTicker: string) => {
    setSymbol(nextTicker)
    syncUrlParams(date || null, nextTicker)
  }

  const handleJumpToRecommendation = (nextDate: string, nextTicker: string) => {
    setSelectedDate(nextDate)
    setSymbol(nextTicker)
    setActiveTab("verdicts")
    syncUrlParams(nextDate || null, nextTicker)
  }

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const idx = TABS.findIndex((t) => t.id === activeTab)
    if (e.key === "ArrowRight") {
      e.preventDefault()
      setActiveTab(TABS[(idx + 1) % TABS.length].id)
    } else if (e.key === "ArrowLeft") {
      e.preventDefault()
      setActiveTab(TABS[(idx - 1 + TABS.length) % TABS.length].id)
    } else if (e.key === "Home") {
      e.preventDefault()
      setActiveTab(TABS[0].id)
    } else if (e.key === "End") {
      e.preventDefault()
      setActiveTab(TABS[TABS.length - 1].id)
    }
  }

  const isFetching = resource.fetching || accountResource.fetching

  if (!resource.data && resource.loading) {
    return <WarRoomSkeleton />
  }

  if (!resource.data && resource.error) {
    return (
      <div className="w-full min-h-[calc(100dvh-48px)] bg-[var(--color-surface)] flex flex-col items-center justify-center px-6 py-16 text-center">
        <p className="text-[14px] font-medium text-[var(--color-ink)]">
          Không tải được báo cáo AI Committee
        </p>
        <p className="mt-1 max-w-md text-[12.5px] text-[var(--color-muted)]">
          {resource.error.message || "Vui lòng kiểm tra kết nối máy chủ và thử lại."}
        </p>
        <button
          type="button"
          onClick={() => void resource.reload()}
          className="mt-4 inline-flex h-8.5 items-center rounded-[6px] bg-[var(--color-ink)] px-4 text-[12px] font-semibold text-[var(--color-paper)] hover:opacity-90"
        >
          Thử lại
        </button>
      </div>
    )
  }

  return (
    <div className="relative w-full min-w-0 min-h-[calc(100dvh-48px)] bg-[var(--color-surface)] flex flex-col">
      {isFetching && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 inset-x-0 h-[1.5px] z-20 overflow-hidden bg-[var(--color-mineral)]/15"
        >
          <span className="skeleton-shimmer" />
        </div>
      )}

      {/* Unified 48px Frameless Workspace Header */}
      <header className="min-h-[48px] px-5 border-b border-[var(--color-line)] flex flex-wrap items-center justify-between gap-x-5 gap-y-2 bg-[var(--color-surface)]">
        {/* Left: Workspace Title & Session Meta */}
        <div className="flex items-baseline gap-2.5 min-w-0 py-1.5">
          <h1 className="text-[15px] font-semibold tracking-tight text-[var(--color-ink)] whitespace-nowrap">
            AI War Room
          </h1>
          <span className="hidden xl:inline font-mono text-[11.5px] text-[var(--color-muted)] whitespace-nowrap tabular-nums">
            {date ? `Phiên ${displayDate(date)}` : ""}
            {symbols.length > 0 ? ` · ${symbols.length} mã` : ""}
          </span>
        </div>

        {/* Center: WAI-ARIA 3-Tab Underline Navigation */}
        <div
          role="tablist"
          aria-label="Phân khu AI War Room"
          onKeyDown={handleTabKeyDown}
          className="flex items-center gap-6 h-12"
        >
          {TABS.map((tab) => {
            const active = activeTab === tab.id
            const count =
              tab.id === "verdicts" && symbols.length > 0 ? symbols.length : null
            const fundBadge =
              tab.id === "fund" && fundAlphaSummary
                ? signedPctVi(fundAlphaSummary.portRetPct, 1)
                : null
            return (
              <button
                key={tab.id}
                id={`warroom-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`warroom-panel-${tab.id}`}
                tabIndex={active ? 0 : -1}
                onClick={() => setActiveTab(tab.id)}
                className={`relative h-full inline-flex items-center gap-1.5 text-[12.5px] whitespace-nowrap transition-colors focus-visible:outline-none ${
                  active
                    ? "font-semibold text-[var(--color-ink)] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[var(--color-ink)]"
                    : "font-medium text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                }`}
              >
                <span>{tab.label}</span>
                {count !== null && (
                  <span className="font-mono text-[11px] font-normal text-[var(--color-muted)] tabular-nums">
                    ({count})
                  </span>
                )}
                {fundBadge !== null && (
                  <span
                    className={`font-mono text-[10.5px] font-semibold tabular-nums ${
                      (fundAlphaSummary?.portRetPct ?? 0) >= 0
                        ? "text-[var(--color-gain)]"
                        : "text-[var(--color-loss)]"
                    }`}
                  >
                    {fundBadge}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        {/* Right: Restrained 3 Controls (FinancialCalendar · Phương pháp · Làm mới) */}
        <div className="flex shrink-0 items-center gap-2 py-1.5 whitespace-nowrap">
          <FinancialCalendar
            label="Ngày phân tích"
            allowAll={false}
            availableOnly
            value={date}
            dates={data?.dates || []}
            highlightedDates={thesisHighlightedDates}
            highlightLabel="Có khuyến nghị cổ phiếu"
            onChange={handleSelectDate}
          />

          <button
            type="button"
            onClick={() => setMethodologyOpen(true)}
            title="Xem giải thích cách AI phân tích và khuyến nghị"
            className="inline-flex h-7.5 items-center gap-1.5 rounded-[6px] border border-[var(--color-line)] px-2.5 text-[12px] font-medium text-[var(--color-ink-2)] hover:border-[var(--color-ink)] hover:text-[var(--color-ink)] transition-colors"
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span className="hidden md:inline">Giải thích</span>
          </button>

          <button
            type="button"
            disabled={isFetching}
            onClick={() => {
              void resource.reload()
              void accountResource.reload()
              void researchResource.reload()
              void snapshotResource.reload()
              void sectorStrengthResource.reload()
              void indicesResource.reload()
            }}
            title="Cập nhật dữ liệu mới nhất"
            className="inline-flex h-7.5 items-center gap-1.5 rounded-[6px] border border-[var(--color-line)] px-2.5 text-[12px] font-medium text-[var(--color-ink-2)] hover:border-[var(--color-ink)] hover:text-[var(--color-ink)] disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
            <span className="hidden md:inline">Làm mới</span>
          </button>
        </div>
      </header>

      {/* Inline Refetch Error Banner (NEVER Swallows Date-Switch Errors When Stale Data Exists!) */}
      {resource.error && (
        <div
          role="alert"
          className="px-5 py-2.5 border-b border-[var(--color-loss)]/25 bg-[var(--color-loss-soft)] flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--color-loss)]"
        >
          <span>
            Không đồng bộ được dữ liệu phiên đã chọn: {resource.error.message}
          </span>
          <button
            type="button"
            onClick={() => void resource.reload()}
            className="font-semibold underline hover:opacity-80 whitespace-nowrap"
          >
            Thử tải lại
          </button>
        </div>
      )}

      {/* Main Content Area (Dims Cleanly While Switching Dates) */}
      <div className={`flex-1 min-w-0 flex flex-col transition-opacity ${resource.fetching ? "opacity-65" : "opacity-100"}`}>
        {activeTab === "market" && (
          <div
            id="warroom-panel-market"
            role="tabpanel"
            aria-labelledby="warroom-tab-market"
            className="flex-1 min-w-0"
          >
            <WarRoomMarketView
              key={date || "all"}
              date={date}
              isCurrentSession={isCurrentSession}
              msEntry={msEntry}
              msHistory={msHistorySeries}
              rlHistory={data?.rlHistory ?? entriesFor("reinforcement_learning").map((l) => l.entry)}
              udEntry={udEntry}
              scoredCount={sessionScreening.scoredCount}
              sectorStrength={sectorStrengthResource.data ?? null}
              liveVnIndex={liveVnIndex}
              onOpenVerdictsTab={() => setActiveTab("verdicts")}
            />
          </div>
        )}

        {activeTab === "verdicts" && (
          <div
            id="warroom-panel-verdicts"
            role="tabpanel"
            aria-labelledby="warroom-tab-verdicts"
            className="flex-1 min-w-0 flex flex-col"
          >
            <WarRoomVerdictView
              date={date}
              latestDataDate={latestDataDate}
              railItems={railItems}
              allocatedTickers={allocatedTickersInSession}
              activeTicker={resolvedActiveTicker}
              onSelectTicker={handleSelectTicker}
              dossier={activeDossier}
              executionEntries={activeExecutionEntries}
              valuedPosition={activeValuedPosition}
              isCurrentSession={isCurrentSession}
              regimeRaw={regimeRaw}
              regimeProbPct={dominantRegimeProb > 0 ? dominantRegimeProb : null}
              breadthMa20Pct={breadthMa20Pct}
              prevBreadthMa20Pct={prevBreadthMa20Pct}
              cashTargetPct={cashTargetPct}
              exclusionsCount={exclusionsCount}
              sessionScreening={sessionScreening}
              sessionPositions={sessionPositions}
              liveHoldings={portfolio?.positions ?? []}
              fundSummary={
                portfolio?.summary &&
                portfolio.summary.nav !== null &&
                portfolio.summary.totalReturnPct !== null
                  ? {
                      nav: portfolio.summary.nav,
                      cash: portfolio.summary.cash,
                      totalReturnPct: portfolio.summary.totalReturnPct,
                    }
                  : undefined
              }
              fundAlphaSummary={fundAlphaSummary}
              liveResearchTheses={liveResearchTheses}
              onSelectDate={handleSelectDate}
              onJumpToRecommendation={handleJumpToRecommendation}
              onOpenMacroTab={() => setActiveTab("fund")}
            />
          </div>
        )}

        {activeTab === "fund" && (
          <div
            id="warroom-panel-fund"
            role="tabpanel"
            aria-labelledby="warroom-tab-fund"
            className="flex-1 min-w-0"
          >
            <WarRoomFundView
              latestDataDate={latestDataDate}
              portfolio={portfolio}
              positionHealth={data?.positionHealth ?? []}
              liveResearchTheses={liveResearchTheses}
              accountError={accountResource.error}
              onRetryAccount={() => void accountResource.reload()}
            />
          </div>
        )}

        {activeTab === "audit" && (
          <div
            id="warroom-panel-audit"
            role="tabpanel"
            aria-labelledby="warroom-tab-audit"
            className="flex-1 min-w-0"
          >
            <WarRoomAuditView
              key={date || "all"}
              date={date}
              activeTicker={resolvedActiveTicker}
              logs={datedLogs}
              govEntry={govEntry}
            />
          </div>
        )}
      </div>

      {/* Methodology Glossary Modal */}
      {methodologyOpen && (
        <WarRoomMethodologyModal
          isOpen={methodologyOpen}
          onClose={() => setMethodologyOpen(false)}
        />
      )}
    </div>
  )
}
