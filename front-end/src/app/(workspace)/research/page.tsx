"use client"

import React, { Suspense, useEffect, useMemo, useState } from "react"
import { useSearchParams } from "next/navigation"
import { RefreshCw } from "lucide-react"
import { marketApi, workspaceApi } from "@/lib/api"
import { useResource } from "@/lib/api/use-resource"
import type { ApiProblem } from "@/lib/api/client"
import { vietnamDate } from "@/lib/financial-date"
import { normalizeOrdersAndRoundTrips } from "@/lib/portfolio-analytics"
import { usePortfolio, type PortfolioSnapshot } from "@/lib/use-portfolio"
import {
  buildResearchTrackRecord,
  extractLivePriceMap,
  filterAndSortTheses,
  normalizeResearchThesis,
  type RawResearchThesis,
  type ResearchLiveContext,
} from "@/lib/research-analytics"
import dynamic from "next/dynamic"
import { ResearchDossierView } from "./_components/ResearchDossierView"

const ResearchHistoryView = dynamic(() =>
  import("./_components/ResearchHistoryView").then((m) => m.ResearchHistoryView)
)

type ResearchTab = "latest" | "history"

const TABS: { id: ResearchTab; label: string }[] = [
  { id: "latest", label: "Theo mã cổ phiếu" },
  { id: "history", label: "Nhật ký qua các phiên" },
]

function ResearchSkeleton() {
  return (
    <div
      role="status"
      aria-label="Đang tải Hồ sơ Luận điểm"
      className="w-full min-h-[calc(100dvh-48px)] bg-[var(--color-surface)] flex flex-col"
    >
      <span className="sr-only">Đang tải hồ sơ luận điểm đầu tư…</span>
      <div className="h-12 px-5 border-b border-[var(--color-line)] flex items-center justify-between">
        <div className="relative h-4 w-44 overflow-hidden rounded bg-[var(--color-soft)]">
          <span className="skeleton-shimmer" />
        </div>
        <div className="flex items-center gap-4">
          <div className="relative h-4 w-28 overflow-hidden rounded bg-[var(--color-soft)]">
            <span className="skeleton-shimmer" />
          </div>
          <div className="relative h-4 w-24 overflow-hidden rounded bg-[var(--color-soft)]">
            <span className="skeleton-shimmer" />
          </div>
        </div>
      </div>
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-[296px_minmax(0,1fr)] divide-x divide-[var(--color-line)]">
        <div className="p-4 space-y-3">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="relative h-14 overflow-hidden rounded bg-[var(--color-paper)]">
              <span className="skeleton-shimmer" />
            </div>
          ))}
        </div>
        <div className="p-5 space-y-5">
          <div className="relative h-28 overflow-hidden rounded bg-[var(--color-paper)]">
            <span className="skeleton-shimmer" />
          </div>
          <div className="relative h-44 overflow-hidden rounded bg-[var(--color-paper)]">
            <span className="skeleton-shimmer" />
          </div>
        </div>
      </div>
    </div>
  )
}

export default function ResearchPage() {
  return (
    <Suspense fallback={<ResearchSkeleton />}>
      <ResearchWorkspace />
    </Suspense>
  )
}

function ResearchWorkspace() {
  const params = useSearchParams()
  const initialTicker = params.get("ticker")?.trim().toUpperCase() || ""

  const [activeTab, setActiveTab] = useState<ResearchTab>("latest")
  const [selectedTicker, setSelectedTicker] = useState<string>(initialTicker)

  // History state
  const [historyTicker, setHistoryTicker] = useState("")
  const [debouncedTicker, setDebouncedTicker] = useState("")
  const [historyDate, setHistoryDate] = useState("")
  const [historyPage, setHistoryPage] = useState(1)
  const [includeSkipped, setIncludeSkipped] = useState(false)
  const [historyRetry, setHistoryRetry] = useState(0)
  const [historyState, setHistoryState] = useState<{
    data: {
      theses: RawResearchThesis[]
      total: number
      page: number
      pageSize: number
      dates: string[]
      includeSkipped?: boolean
    } | null
    loading: boolean
    error: ApiProblem | null
  }>({ data: null, loading: false, error: null })

  const resource = useResource<{ theses?: RawResearchThesis[] }>(
    () => workspaceApi.research(),
    []
  )
  const snapshotResource = useResource<unknown>(() => marketApi.snapshot(), [])
  const accountResource = useResource<PortfolioSnapshot>(
    () => workspaceApi.agentPortfolio(),
    []
  )
  const portfolio = usePortfolio(accountResource.data, accountResource.reload)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedTicker(historyTicker)
    }, 200)
    return () => window.clearTimeout(timer)
  }, [historyTicker])

  useEffect(() => {
    if (activeTab !== "history") return
    let cancelled = false
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHistoryState((prev) => ({ data: prev.data, loading: true, error: null }))
    workspaceApi
      .thesisHistory({
        page: historyPage,
        ticker: debouncedTicker || undefined,
        date: historyDate || undefined,
        includeSkipped,
      })
      .then((data) => {
        if (!cancelled) setHistoryState({ data, loading: false, error: null })
      })
      .catch((error: ApiProblem) => {
        if (!cancelled) setHistoryState((prev) => ({ data: prev.data, loading: false, error }))
      })
    return () => {
      cancelled = true
    }
  }, [activeTab, historyPage, debouncedTicker, historyDate, includeSkipped, historyRetry])

  const liveContext = useMemo<ResearchLiveContext>(() => {
    const livePrices = extractLivePriceMap(snapshotResource.data)
    const openPositions = new Map(
      (portfolio?.positions ?? []).map((p) => [p.symbol.toUpperCase(), p])
    )
    const { closedTrades: closedList } = normalizeOrdersAndRoundTrips(portfolio?.orders ?? [])
    const closedTrades = new Map(closedList.map((c) => [c.sym.toUpperCase(), c]))
    const resolvedByThesisId = new Map<string, RawResearchThesis>()
    for (const row of resource.data?.theses ?? []) {
      if (row.thesis_id) resolvedByThesisId.set(row.thesis_id, row)
    }
    return {
      livePrices,
      openPositions,
      closedTrades,
      resolvedByThesisId,
      referenceDate: vietnamDate(),
    }
  }, [snapshotResource.data, portfolio?.positions, portfolio?.orders, resource.data?.theses])

  const latestItems = useMemo(() => {
    const normalized = (resource.data?.theses ?? []).map((t) =>
      normalizeResearchThesis(t, { context: liveContext })
    )
    return filterAndSortTheses(normalized, {
      query: "",
      lifecycleGroup: "all",
      catalystFilter: "all",
      sortBy: "smart",
    })
  }, [resource.data?.theses, liveContext])

  const trackRecord = useMemo(() => buildResearchTrackRecord(latestItems), [latestItems])

  const highlightedDates = useMemo(() => {
    const set = new Set<string>()
    for (const item of latestItems) {
      if (item.analysisDate) set.add(item.analysisDate)
    }
    return [...set].sort((a, b) => b.localeCompare(a))
  }, [latestItems])

  const allHistoryItemsOnPage = useMemo(
    () =>
      (historyState.data?.theses ?? []).map((t) =>
        normalizeResearchThesis(t, { isHistory: true, context: liveContext })
      ),
    [historyState.data?.theses, liveContext]
  )

  // Graceful fallback if remote backend hasn't deployed includeSkipped SQL filter yet
  const visibleHistoryItems = useMemo(
    () => (includeSkipped ? allHistoryItemsOnPage : allHistoryItemsOnPage.filter((i) => !i.isSkipped)),
    [allHistoryItemsOnPage, includeSkipped]
  )
  const hiddenSkippedOnPage = includeSkipped
    ? 0
    : Math.max(0, allHistoryItemsOnPage.length - visibleHistoryItems.length)

  const effectiveTicker =
    latestItems.some((i) => i.ticker === selectedTicker)
      ? selectedTicker
      : latestItems[0]?.ticker || ""

  const handleSelectTicker = (ticker: string) => {
    setSelectedTicker(ticker)
    if (typeof window !== "undefined") {
      try {
        const url = new URL(window.location.href)
        url.searchParams.set("ticker", ticker)
        window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`)
      } catch {
        // Ignore history restrictions
      }
    }
  }

  const handleOpenTickerHistory = (ticker: string) => {
    setHistoryTicker(ticker)
    setDebouncedTicker(ticker)
    setHistoryDate("")
    setHistoryPage(1)
    setActiveTab("history")
  }

  const handleOpenLatestDossier = (ticker: string) => {
    handleSelectTicker(ticker)
    setActiveTab("latest")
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

  const isFetching =
    resource.fetching ||
    accountResource.fetching ||
    (activeTab === "history" && historyState.loading)

  if (!resource.data && resource.loading) {
    return <ResearchSkeleton />
  }

  return (
    <div className="relative w-full min-h-[calc(100dvh-48px)] bg-[var(--color-surface)] flex flex-col">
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
        <div className="flex items-baseline gap-2.5 min-w-0 py-1.5">
          <h1 className="text-[15px] font-semibold tracking-tight text-[var(--color-ink)] whitespace-nowrap">
            Hồ sơ Luận điểm
          </h1>
          <span className="hidden xl:inline text-[12px] text-[var(--color-muted)] whitespace-nowrap">
            Thư viện phân tích sống &amp; hậu kiểm thực tế
          </span>
        </div>

        {/* Center: WAI-ARIA 2-Tab Underline Navigation (NO sticky filter count on Tab 2!) */}
        <div
          role="tablist"
          aria-label="Chế độ xem hồ sơ luận điểm"
          onKeyDown={handleTabKeyDown}
          className="flex items-center gap-6 h-12"
        >
          {TABS.map((tab) => {
            const active = activeTab === tab.id
            const count = tab.id === "latest" ? latestItems.length : null
            return (
              <button
                key={tab.id}
                id={`research-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={active}
                aria-controls={`research-panel-${tab.id}`}
                tabIndex={active ? 0 : -1}
                onClick={() => setActiveTab(tab.id)}
                className={`relative h-full inline-flex items-center gap-1.5 text-[12.5px] whitespace-nowrap transition-colors focus-visible:outline-none ${
                  active
                    ? "font-semibold text-[var(--color-ink)] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[var(--color-ink)]"
                    : "font-medium text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                }`}
              >
                <span>{tab.label}</span>
                {count !== null && count > 0 && (
                  <span className="font-mono text-[11px] font-normal text-[var(--color-muted)] tabular-nums">
                    ({count})
                  </span>
                )}
              </button>
            )
          })}
        </div>

        {/* Right: Single Calm Refresh Control */}
        <div className="flex shrink-0 items-center gap-2 py-1.5 whitespace-nowrap">
          <button
            type="button"
            disabled={isFetching}
            onClick={() => {
              void resource.reload()
              void snapshotResource.reload()
              void accountResource.reload()
              if (activeTab === "history") setHistoryRetry((n) => n + 1)
            }}
            title="Cập nhật thị giá hôm nay và danh sách hồ sơ luận điểm"
            className="inline-flex h-7.5 items-center gap-1.5 rounded-[6px] border border-[var(--color-line)] px-2.5 text-[12px] font-medium text-[var(--color-ink-2)] hover:border-[var(--color-ink)] hover:text-[var(--color-ink)] disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
            <span className="hidden md:inline">Làm mới</span>
          </button>
        </div>
      </header>

      {resource.error && (
        <div
          role="alert"
          className="px-5 py-2.5 border-b border-[var(--color-loss)]/25 bg-[var(--color-loss-soft)] flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--color-loss)]"
        >
          <span>Không tải được dữ liệu luận điểm: {resource.error.message}</span>
          <button
            type="button"
            onClick={() => void resource.reload()}
            className="font-semibold underline hover:opacity-80"
          >
            Thử lại
          </button>
        </div>
      )}

      {activeTab === "latest" && (
        <div
          id="research-panel-latest"
          role="tabpanel"
          aria-labelledby="research-tab-latest"
          className="flex-1 flex flex-col"
        >
          <ResearchDossierView
            items={latestItems}
            trackRecord={trackRecord}
            activeTicker={effectiveTicker}
            onSelectTicker={handleSelectTicker}
            onOpenTickerHistory={handleOpenTickerHistory}
          />
        </div>
      )}

      {activeTab === "history" && (
        <div
          id="research-panel-history"
          role="tabpanel"
          aria-labelledby="research-tab-history"
          className="flex-1 flex flex-col"
        >
          <ResearchHistoryView
            items={visibleHistoryItems}
            total={historyState.data?.total ?? 0}
            page={historyPage}
            pageSize={historyState.data?.pageSize ?? 20}
            dates={historyState.data?.dates ?? highlightedDates}
            highlightedDates={highlightedDates}
            loading={historyState.loading}
            error={historyState.error}
            ticker={historyTicker}
            date={historyDate}
            includeSkipped={includeSkipped}
            hiddenSkippedOnPage={hiddenSkippedOnPage}
            onTickerChange={(val) => {
              setHistoryTicker(val)
              setHistoryPage(1)
            }}
            onDateChange={(val) => {
              setHistoryDate(val)
              setHistoryPage(1)
            }}
            onToggleIncludeSkipped={() => {
              setIncludeSkipped((v) => !v)
              setHistoryPage(1)
            }}
            onResetFilters={() => {
              setHistoryTicker("")
              setDebouncedTicker("")
              setHistoryDate("")
              setHistoryPage(1)
            }}
            onPageChange={setHistoryPage}
            onRetry={() => setHistoryRetry((n) => n + 1)}
            onOpenLatestDossier={handleOpenLatestDossier}
          />
        </div>
      )}
    </div>
  )
}
