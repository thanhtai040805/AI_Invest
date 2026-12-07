"use client"

import React, { useMemo, useState } from "react"
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  History,
  Search,
  ShieldAlert,
  X,
  XCircle,
} from "lucide-react"
import { Link } from "@/lib/router"
import { displayDate } from "@/lib/financial-date"
import { fmtNumberVi, fmtPctVi, fmtVnd, shortVnd, signedPctVi } from "@/lib/portfolio-analytics"
import {
  filterAndSortTheses,
  matchesLifecycleGroup,
  type ResearchSortKey,
  type ResearchThesisView,
  type ResearchTrackRecord,
  type ThesisFilterGroup,
} from "@/lib/research-analytics"
import type { WarRoomTone } from "@/lib/war-room-analytics"

export interface ResearchDossierViewProps {
  items: ResearchThesisView[]
  trackRecord: ResearchTrackRecord
  activeTicker: string
  onSelectTicker: (ticker: string) => void
  onOpenTickerHistory: (ticker: string) => void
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

function outcomeCalloutClass(item: ResearchThesisView): string {
  if (item.lifecycleStage === "rejected") {
    return "border-l-[var(--color-loss)] bg-[var(--color-loss-soft)]/50"
  }
  if (item.lifecycleStage === "holding") {
    return item.stopDistancePct !== null && item.stopDistancePct <= 1.5
      ? "border-l-[var(--color-warning)] bg-[var(--color-warning)]/10"
      : "border-l-[var(--color-mineral)] bg-[var(--color-soft)]/70"
  }
  if (item.lifecycleStage === "active_buyable") {
    return "border-l-[var(--color-gain)] bg-[var(--color-gain-soft)]/50"
  }
  if (item.lifecycleStage === "active_extended") {
    return "border-l-[var(--color-warning)] bg-[var(--color-warning)]/10"
  }
  if (item.lifecycleStage === "closed_traded") {
    return (item.closedTrade?.pnlVnd ?? 0) >= 0
      ? "border-l-[var(--color-gain)] bg-[var(--color-gain-soft)]/50"
      : "border-l-[var(--color-loss)] bg-[var(--color-loss-soft)]/45"
  }
  return "border-l-[var(--color-line-strong)] bg-[var(--color-paper)]/65"
}

export function ResearchDossierView({
  items,
  trackRecord,
  activeTicker,
  onSelectTicker,
  onOpenTickerHistory,
}: ResearchDossierViewProps) {
  const [query, setQuery] = useState("")
  const [lifecycleGroup, setLifecycleGroup] = useState<ThesisFilterGroup>("all")
  const [catalystFilter, setCatalystFilter] = useState<string>("all")
  const [sortBy, setSortBy] = useState<ResearchSortKey>("smart")
  const [expandedHolesTicker, setExpandedHolesTicker] = useState<string | null>(null)

  const catalystOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const item of items) {
      if (!map.has(item.catalystKey)) map.set(item.catalystKey, item.catalystLabel)
    }
    return [...map.entries()]
  }, [items])

  const groupCounts = useMemo(
    () => ({
      all: items.length,
      live: items.filter((i) => matchesLifecycleGroup(i, "live")).length,
      closed: items.filter((i) => matchesLifecycleGroup(i, "closed")).length,
      ended: items.filter((i) => matchesLifecycleGroup(i, "ended")).length,
    }),
    [items]
  )

  const filtered = useMemo(
    () =>
      filterAndSortTheses(items, {
        query,
        lifecycleGroup,
        catalystFilter,
        sortBy,
      }),
    [items, query, lifecycleGroup, catalystFilter, sortBy]
  )

  const selected =
    filtered.find((i) => i.ticker === activeTicker) ??
    items.find((i) => i.ticker === activeTicker) ??
    filtered[0] ??
    items[0] ??
    null

  const handleRailKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (filtered.length === 0 || !selected) return
    const idx = filtered.findIndex((i) => i.ticker === selected.ticker)
    if (e.key === "ArrowDown") {
      e.preventDefault()
      onSelectTicker(filtered[(idx + 1) % filtered.length].ticker)
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      onSelectTicker(filtered[(idx - 1 + filtered.length) % filtered.length].ticker)
    }
  }

  // Strictly real price corridor INCLUDING Live Market Price Pin!
  const corridor = (() => {
    if (!selected || selected.entryVnd === null) return null
    const vals = [selected.entryVnd]
    if (selected.stopVnd !== null) vals.push(selected.stopVnd)
    if (selected.ceilingVnd !== null) vals.push(selected.ceilingVnd)
    if (selected.targetBaseVnd !== null && !selected.isRejected) vals.push(selected.targetBaseVnd)
    if (selected.targetBullVnd !== null && !selected.isRejected) vals.push(selected.targetBullVnd)
    if (selected.livePriceVnd !== null) vals.push(selected.livePriceVnd)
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
      stopPct: toPct(selected.stopVnd),
      entryPct: toPct(selected.entryVnd),
      ceilingPct: toPct(selected.ceilingVnd),
      targetPct: selected.isRejected ? null : toPct(selected.targetBaseVnd),
      livePct: toPct(selected.livePriceVnd),
    }
  })()

  if (items.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center px-6 py-16 text-[13px] text-[var(--color-muted)]">
        Chưa có hồ sơ luận điểm đầu tư nào được ghi nhận.
      </div>
    )
  }

  const showAllHoles = selected ? expandedHolesTicker === selected.ticker : false
  const visibleHoles = selected
    ? showAllHoles
      ? selected.holes
      : selected.holes.slice(0, 4)
    : []
  const hiddenHolesCount = selected ? Math.max(0, selected.holes.length - visibleHoles.length) : 0

  return (
    <div className="flex-1 flex flex-col bg-[var(--color-surface)]">
      {/* Top 1-Row Track Record Proof Strip (Core System Value Anchor) */}
      <div
        aria-label="Tổng kết kiểm chứng thực tế các luận điểm"
        className="px-5 py-2 border-b border-[var(--color-line)] bg-[var(--color-paper)]/55 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[12px]"
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
          <span className="font-semibold text-[var(--color-ink)]">
            Kiểm chứng thực tế {trackRecord.totalCount} hồ sơ:
          </span>
          {trackRecord.holdingCount > 0 && (
            <button
              type="button"
              onClick={() => setLifecycleGroup("live")}
              className="font-medium text-[var(--color-mineral)] hover:underline whitespace-nowrap"
            >
              {trackRecord.holdingCount} đang nắm giữ
            </button>
          )}
          {trackRecord.activeCount > 0 && (
            <>
              <span className="text-[var(--color-muted)]">·</span>
              <button
                type="button"
                onClick={() => setLifecycleGroup("live")}
                className="text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:underline whitespace-nowrap"
              >
                {trackRecord.activeCount} còn trong chu kỳ
              </button>
            </>
          )}
          {trackRecord.closedWinCount > 0 && (
            <>
              <span className="text-[var(--color-muted)]">·</span>
              <button
                type="button"
                onClick={() => setLifecycleGroup("closed")}
                className="font-medium text-[var(--color-gain)] hover:underline whitespace-nowrap"
              >
                {trackRecord.closedWinCount} đã chốt lời
                {trackRecord.closedAvgWinPct !== null
                  ? ` (TB ${signedPctVi(trackRecord.closedAvgWinPct, 1)})`
                  : ""}
              </button>
            </>
          )}
          {trackRecord.closedLossCount > 0 && (
            <>
              <span className="text-[var(--color-muted)]">·</span>
              <button
                type="button"
                onClick={() => setLifecycleGroup("closed")}
                className="text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:underline whitespace-nowrap"
              >
                {trackRecord.closedLossCount} cắt lỗ kỷ luật
              </button>
            </>
          )}
          {trackRecord.bestAvoidedTicker && trackRecord.bestAvoidedPct !== null && (
            <>
              <span className="text-[var(--color-muted)]">·</span>
              <button
                type="button"
                onClick={() => {
                  setLifecycleGroup("all")
                  onSelectTicker(trackRecord.bestAvoidedTicker!)
                }}
                className="font-medium text-[var(--color-loss)] hover:underline whitespace-nowrap"
              >
                AI chặn {trackRecord.bestAvoidedTicker} giúp né{" "}
                {signedPctVi(trackRecord.bestAvoidedPct, 1)}
              </button>
            </>
          )}
          {trackRecord.expiredOrStoppedCount > 0 && (
            <>
              <span className="text-[var(--color-muted)]">·</span>
              <button
                type="button"
                onClick={() => setLifecycleGroup("ended")}
                className="text-[var(--color-muted)] hover:text-[var(--color-ink)] hover:underline whitespace-nowrap"
              >
                {trackRecord.expiredOrStoppedCount} đã khép chu kỳ
              </button>
            </>
          )}
        </div>

        {lifecycleGroup !== "all" && (
          <button
            type="button"
            onClick={() => setLifecycleGroup("all")}
            className="text-[11.5px] font-medium text-[var(--color-mineral)] hover:underline whitespace-nowrap"
          >
            Hiện tất cả ({items.length})
          </button>
        )}
      </div>

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-[296px_minmax(0,1fr)] divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)]">
        {/* LEFT 296px: Sticky Filterable Live Lifecycle Rail */}
        <aside
          aria-label="Danh sách hồ sơ luận điểm cổ phiếu"
          onKeyDown={handleRailKeyDown}
          className="flex flex-col bg-[var(--color-surface)] lg:sticky lg:top-[48px] lg:max-h-[calc(100dvh-96px)]"
        >
          <div className="p-3.5 border-b border-[var(--color-line)] space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] font-semibold text-[var(--color-ink)]">
                Thư viện cổ phiếu ({filtered.length}/{items.length})
              </span>
              <span className="font-mono text-[10.5px] text-[var(--color-muted)]">↑ / ↓</span>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--color-muted)]" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm mã CP hoặc động lực…"
                aria-label="Tìm mã cổ phiếu trong hồ sơ luận điểm"
                className="h-7.5 w-full rounded-[6px] border border-[var(--color-line)] bg-[var(--color-paper)]/60 pl-8 pr-6 text-[12px] text-[var(--color-ink)] placeholder:text-[var(--color-muted)] focus:border-[var(--color-ink)] focus:bg-[var(--color-surface)] focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Xóa từ khóa tìm kiếm"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            {/* 4-Group Live Lifecycle Filter Pills */}
            <div className="grid grid-cols-2 gap-1 rounded-[6px] bg-[var(--color-paper)] p-1 text-[11px]">
              {(
                [
                  { id: "all", label: `Tất cả (${groupCounts.all})` },
                  { id: "live", label: `Đang theo dõi (${groupCounts.live})` },
                  { id: "closed", label: `Đã tất toán (${groupCounts.closed})` },
                  { id: "ended", label: `Khép / Từ chối (${groupCounts.ended})` },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={lifecycleGroup === opt.id}
                  onClick={() => setLifecycleGroup(opt.id)}
                  className={`rounded-[5px] px-1.5 py-1 font-medium transition-colors whitespace-nowrap ${
                    lifecycleGroup === opt.id
                      ? "bg-[var(--color-surface)] text-[var(--color-ink)] shadow-2xs ring-1 ring-black/[0.06]"
                      : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Compact Catalyst & Smart Sort Selectors */}
            <div className="grid grid-cols-2 gap-1.5">
              <select
                aria-label="Lọc theo nhóm động lực"
                value={catalystFilter}
                onChange={(e) => setCatalystFilter(e.target.value)}
                className="h-7 w-full rounded-[5px] border border-[var(--color-line)] bg-[var(--color-surface)] px-2 text-[11px] text-[var(--color-ink)] focus:border-[var(--color-ink)] focus:outline-none"
              >
                <option value="all">Mọi động lực</option>
                {catalystOptions.map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>

              <select
                aria-label="Sắp xếp danh sách luận điểm"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as ResearchSortKey)}
                className="h-7 w-full rounded-[5px] border border-[var(--color-line)] bg-[var(--color-surface)] px-2 text-[11px] text-[var(--color-ink)] focus:border-[var(--color-ink)] focus:outline-none"
              >
                <option value="smart">Ưu tiên theo dõi</option>
                <option value="newest">Mới nhất</option>
                <option value="upside">Tiềm năng thực tế %</option>
                <option value="lowest_risk">Rủi ro thấp</option>
              </select>
            </div>
          </div>

          {/* Scrollable Ticker List with Real Live Lifecycle Badges */}
          <div className="flex-1 overflow-y-auto divide-y divide-[var(--color-line)]/60">
            {filtered.length > 0 ? (
              filtered.map((item) => {
                const active = selected?.ticker === item.ticker
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-current={active ? "true" : undefined}
                    onClick={() => onSelectTicker(item.ticker)}
                    className={`relative w-full px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:bg-[var(--color-soft)] ${
                      active
                        ? "bg-[var(--color-soft)]/85 before:absolute before:inset-y-0 before:left-0 before:w-[2.5px] before:bg-[var(--color-mineral)]"
                        : "hover:bg-[var(--color-paper)]/70"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-baseline gap-1.5 min-w-0">
                        <span className="font-mono text-[13.5px] font-bold text-[var(--color-ink)]">
                          {item.ticker}
                        </span>
                        <span className="font-mono text-[10.5px] text-[var(--color-muted)] tabular-nums">
                          {item.analysisDate ? displayDate(item.analysisDate).slice(0, 5) : "—"}
                        </span>
                      </div>
                      <span
                        className={`inline-flex items-center rounded-[4px] px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${toneBadgeClass(
                          item.lifecycleTone
                        )}`}
                      >
                        {item.lifecycleBadge}
                      </span>
                    </div>

                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
                      <span className="truncate text-[var(--color-ink-2)]">{item.catalystLabel}</span>
                      {item.livePriceVnd !== null ? (
                        <span className="font-mono text-[10.5px] whitespace-nowrap tabular-nums text-[var(--color-muted)]">
                          {fmtNumberVi(item.livePriceVnd)}{" "}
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
                      ) : item.ctsScore !== null ? (
                        <span className="font-mono text-[10.5px] whitespace-nowrap tabular-nums text-[var(--color-muted)]">
                          Rủi ro {fmtNumberVi(item.ctsScore, 1)}
                        </span>
                      ) : null}
                    </div>
                  </button>
                )
              })
            ) : (
              <div className="px-4 py-8 text-center text-[12px] text-[var(--color-muted)]">
                <p>Không tìm thấy hồ sơ khớp bộ lọc.</p>
                <button
                  type="button"
                  onClick={() => {
                    setQuery("")
                    setLifecycleGroup("all")
                    setCatalystFilter("all")
                  }}
                  className="mt-2 text-[11.5px] font-medium text-[var(--color-ink)] underline"
                >
                  Xóa bộ lọc
                </button>
              </div>
            )}
          </div>
        </aside>

        {/* RIGHT FLUID READING STUDIO */}
        {selected ? (
          <article
            aria-label={`Hồ sơ luận điểm cổ phiếu ${selected.ticker}`}
            className="min-w-0 divide-y divide-[var(--color-line)] flex flex-col"
          >
            {/* BAND A: Live Valuation & Real Outcome Proof */}
            <section aria-label="Tóm tắt định giá sống và kết quả thực chứng" className="px-5 py-4">
              <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-mono text-[24px] font-bold leading-none tracking-tight text-[var(--color-ink)]">
                      {selected.ticker}
                    </h2>
                    <span
                      className={`inline-flex items-center rounded-[5px] px-2 py-0.5 text-[11.5px] font-semibold whitespace-nowrap ${toneBadgeClass(
                        selected.lifecycleTone
                      )}`}
                    >
                      {selected.lifecycleBadge}
                    </span>
                    <span className="inline-flex items-center rounded-[5px] bg-[var(--color-paper)] px-2 py-0.5 text-[11.5px] font-medium text-[var(--color-ink-2)] whitespace-nowrap">
                      {selected.catalystLabel}
                    </span>
                  </div>
                  <p className="mt-1.5 font-mono text-[11.5px] text-[var(--color-muted)] tabular-nums">
                    {selected.analysisDate
                      ? `Lập ngày ${displayDate(selected.analysisDate)}`
                      : "Hồ sơ phân tích"}
                    {selected.ageDays !== null ? ` (${selected.ageDays} ngày trước)` : ""}
                    {selected.months ? ` · Chu kỳ ${selected.months} tháng` : ""}
                    {` · Mã hồ sơ ${selected.shortRef}`}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-4">
                  {/* Live Metric Summary adapted to Lifecycle Stage */}
                  {selected.heldPosition ? (
                    <div className="flex items-center gap-3.5">
                      <div>
                        <div className="text-[10.5px] text-[var(--color-muted)]">
                          Vị thế Quỹ mẫu AI đang giữ
                        </div>
                        <div className="flex items-baseline gap-1.5 whitespace-nowrap font-mono tabular-nums">
                          <span
                            className={`text-[19px] font-semibold tracking-tight ${
                              (selected.heldPosition.pnlPercent ?? 0) > 0
                                ? "text-[var(--color-gain)]"
                                : (selected.heldPosition.pnlPercent ?? 0) < 0
                                  ? "text-[var(--color-loss)]"
                                  : "text-[var(--color-ink)]"
                            }`}
                          >
                            {signedPctVi(selected.heldPosition.pnlPercent, 2)}
                          </span>
                          <span className="text-[11.5px] text-[var(--color-ink-2)]">
                            ({fmtNumberVi(selected.heldPosition.quantity)} cp)
                          </span>
                        </div>
                      </div>
                    </div>
                  ) : selected.closedTrade ? (
                    <div className="flex items-center gap-3.5">
                      <div>
                        <div className="text-[10.5px] text-[var(--color-muted)]">
                          Kết quả Quỹ mẫu AI
                        </div>
                        <div className="flex items-baseline gap-1.5 whitespace-nowrap font-mono tabular-nums">
                          <span
                            className={`text-[19px] font-semibold tracking-tight ${
                              selected.closedTrade.pnlVnd >= 0
                                ? "text-[var(--color-gain)]"
                                : "text-[var(--color-loss)]"
                            }`}
                          >
                            {signedPctVi(selected.closedTrade.retPct, 1)}
                          </span>
                          <span className="text-[11.5px] text-[var(--color-ink-2)]">
                            ({shortVnd(selected.closedTrade.pnlVnd, true)})
                          </span>
                        </div>
                      </div>
                    </div>
                  ) : selected.canBuyNow && selected.liveUpsidePct !== null ? (
                    <div className="flex items-center gap-4">
                      <div>
                        <div className="text-[10.5px] text-[var(--color-muted)]">
                          Tiềm năng từ thị giá hôm nay
                        </div>
                        <div className="flex items-baseline gap-1.5 whitespace-nowrap">
                          <span className="text-[20px] font-semibold tracking-tight text-[var(--color-gain)]">
                            {signedPctVi(selected.liveUpsidePct, 1)}
                          </span>
                          <span className="font-mono text-[11.5px] text-[var(--color-ink-2)] tabular-nums">
                            → {fmtVnd(selected.targetBaseVnd)}
                          </span>
                        </div>
                      </div>
                      {selected.rewardRiskRatio !== null && (
                        <div className="border-l border-[var(--color-line)] pl-3.5">
                          <div className="text-[10.5px] text-[var(--color-muted)]">Rủi ro : Lãi gốc</div>
                          <div className="font-mono text-[14px] font-semibold text-[var(--color-ink)] whitespace-nowrap tabular-nums">
                            1 : {fmtNumberVi(selected.rewardRiskRatio, 2)}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : selected.sinceThesisPct !== null && selected.livePriceVnd !== null ? (
                    <div>
                      <div className="text-[10.5px] text-[var(--color-muted)]">
                        Biến động từ lúc phân tích
                      </div>
                      <div className="flex items-baseline gap-1.5 whitespace-nowrap font-mono tabular-nums">
                        <span
                          className={`text-[19px] font-semibold tracking-tight ${
                            selected.sinceThesisPct > 0
                              ? "text-[var(--color-gain)]"
                              : selected.sinceThesisPct < 0
                                ? "text-[var(--color-loss)]"
                                : "text-[var(--color-ink)]"
                          }`}
                        >
                          {signedPctVi(selected.sinceThesisPct, 1)}
                        </span>
                        <span className="text-[11.5px] text-[var(--color-ink-2)]">
                          ({fmtVnd(selected.livePriceVnd)})
                        </span>
                      </div>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to={selected.warRoomHref}
                      className="inline-flex h-8 items-center rounded-[6px] border border-[var(--color-line)] px-2.5 text-[12px] font-medium text-[var(--color-ink-2)] hover:border-[var(--color-ink)] hover:text-[var(--color-ink)] transition-colors whitespace-nowrap"
                    >
                      War Room
                      {selected.analysisDate
                        ? ` (${displayDate(selected.analysisDate).slice(0, 5)})`
                        : ""}{" "}
                      →
                    </Link>
                    <Link
                      to={selected.stockHref}
                      className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-[var(--color-line)] px-2.5 text-[12px] font-medium text-[var(--color-ink-2)] hover:border-[var(--color-ink)] hover:text-[var(--color-ink)] transition-colors whitespace-nowrap"
                    >
                      <span>Biểu đồ</span>
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </Link>
                    <Link
                      to={selected.tradeHref}
                      className={`inline-flex h-8 items-center rounded-[6px] px-3.5 text-[12px] font-semibold whitespace-nowrap ${
                        selected.canBuyNow
                          ? "btn-primary-tone"
                          : "border border-[var(--color-line-strong)] bg-[var(--color-surface)] text-[var(--color-ink)] hover:bg-[var(--color-soft)] transition-colors"
                      }`}
                    >
                      {selected.tradeActionLabel}
                    </Link>
                  </div>
                </div>
              </div>

              {/* Live Lifecycle Outcome Callout */}
              <div
                className={`mt-3.5 rounded-[5px] border-l-[3px] px-3.5 py-2.5 text-[12.5px] leading-relaxed text-[var(--color-ink)] ${outcomeCalloutClass(
                  selected
                )}`}
              >
                <span className="font-semibold">Trạng thái hôm nay: </span>
                {selected.lifecycleHeadline}
              </div>

              {/* 6-Column Live & Reference Price Strip */}
              <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 divide-y sm:divide-y-0 sm:divide-x divide-[var(--color-line)] border-t border-[var(--color-line)] pt-3.5">
                <div className="py-1 sm:pr-3">
                  <div className="text-[11px] text-[var(--color-muted)]">Cắt lỗ kỷ luật</div>
                  <div className="mt-0.5 font-mono text-[15px] font-semibold text-[var(--color-loss)] whitespace-nowrap tabular-nums">
                    {fmtVnd(selected.stopVnd)}
                  </div>
                  <div className="font-mono text-[10.5px] text-[var(--color-muted)] tabular-nums">
                    {selected.downsidePct !== null
                      ? `−${fmtPctVi(selected.downsidePct, 1)} từ giá gốc`
                      : "Theo kỷ luật rủi ro"}
                  </div>
                </div>

                <div className="py-1 sm:px-3">
                  <div className="text-[11px] text-[var(--color-muted)]">Giá lúc phân tích</div>
                  <div className="mt-0.5 font-mono text-[15px] font-semibold text-[var(--color-ink)] whitespace-nowrap tabular-nums">
                    {fmtVnd(selected.entryVnd)}
                  </div>
                  <div className="text-[10.5px] text-[var(--color-muted)]">
                    {selected.analysisDate
                      ? `Phiên ${displayDate(selected.analysisDate)}`
                      : "Mốc lập hồ sơ"}
                  </div>
                </div>

                <div className="py-1 sm:px-3">
                  <div className="text-[11px] font-medium text-[var(--color-mineral)]">
                    Thị giá hôm nay
                  </div>
                  <div className="mt-0.5 font-mono text-[15px] font-bold text-[var(--color-ink)] whitespace-nowrap tabular-nums">
                    {fmtVnd(selected.livePriceVnd)}
                  </div>
                  <div className="font-mono text-[10.5px] whitespace-nowrap tabular-nums">
                    {selected.sinceThesisPct !== null ? (
                      <span
                        className={
                          selected.sinceThesisPct > 0
                            ? "text-[var(--color-gain)] font-medium"
                            : selected.sinceThesisPct < 0
                              ? "text-[var(--color-loss)] font-medium"
                              : "text-[var(--color-muted)]"
                        }
                      >
                        {signedPctVi(selected.sinceThesisPct, 1)} so với lúc lập
                      </span>
                    ) : (
                      <span className="text-[var(--color-muted)]">Giá khớp gần nhất</span>
                    )}
                  </div>
                </div>

                <div className="py-1 sm:px-3">
                  <div className="text-[11px] text-[var(--color-muted)]">Giá mua tối đa</div>
                  <div className="mt-0.5 font-mono text-[15px] font-semibold text-[var(--color-mineral)] whitespace-nowrap tabular-nums">
                    {fmtVnd(selected.ceilingVnd)}
                  </div>
                  <div className="text-[10.5px] text-[var(--color-muted)]">Không mua đuổi trên mốc</div>
                </div>

                <div className="py-1 sm:px-3">
                  <div className="text-[11px] text-[var(--color-muted)]">
                    Mục tiêu cơ sở{selected.months ? ` (${selected.months}T)` : ""}
                  </div>
                  <div
                    className={`mt-0.5 font-mono text-[15px] font-semibold whitespace-nowrap tabular-nums ${
                      selected.isRejected || selected.lifecycleStage === "invalidated_or_expired"
                        ? "text-[var(--color-muted)]"
                        : "text-[var(--color-gain)]"
                    }`}
                  >
                    {fmtVnd(selected.targetBaseVnd)}
                  </div>
                  <div className="text-[10.5px] text-[var(--color-muted)]">
                    {selected.isRejected
                      ? "Định giá sơ bộ (đã bác bỏ)"
                      : selected.lifecycleStage === "invalidated_or_expired"
                        ? "Mục tiêu cũ (đã khép)"
                        : "Kịch bản cơ sở"}
                  </div>
                </div>

                <div className="py-1 sm:pl-3">
                  <div className="text-[11px] text-[var(--color-muted)]">Kịch bản tốt</div>
                  <div
                    className={`mt-0.5 font-mono text-[15px] font-semibold whitespace-nowrap tabular-nums ${
                      selected.isRejected || selected.lifecycleStage === "invalidated_or_expired"
                        ? "text-[var(--color-muted)]"
                        : "text-[var(--color-ink)]"
                    }`}
                  >
                    {fmtVnd(selected.targetBullVnd)}
                  </div>
                  <div className="text-[10.5px] text-[var(--color-muted)]">Biên trên mục tiêu</div>
                </div>
              </div>

              {/* Honest Linear Price Corridor WITH Live Market Price Pin! */}
              {corridor && (
                <div className="mt-4 pt-3 border-t border-[var(--color-line)]/70">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--color-muted)] mb-5">
                    <span>Bản đồ vùng giá &amp; vị trí thị giá hôm nay</span>
                    <span className="font-mono tabular-nums">
                      {selected.livePriceVnd !== null
                        ? `Thị giá hôm nay: ${fmtVnd(selected.livePriceVnd)}`
                        : ""}
                      {selected.stopDistancePct !== null && !selected.isRejected
                        ? selected.stopDistancePct >= 0
                          ? ` · Cách cắt lỗ +${fmtPctVi(selected.stopDistancePct, 2)}`
                          : ` · Dưới cắt lỗ ${fmtPctVi(selected.stopDistancePct, 1)}`
                        : ""}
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
                            left: `${Math.max(
                              corridor.entryPct,
                              corridor.ceilingPct ?? corridor.entryPct
                            )}%`,
                            width: `${Math.max(
                              0,
                              corridor.targetPct -
                                Math.max(
                                  corridor.entryPct,
                                  corridor.ceilingPct ?? corridor.entryPct
                                )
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
                          Cắt lỗ {fmtNumberVi(selected.stopVnd)}
                        </span>
                      </div>
                    )}
                    {corridor.entryPct !== null && (
                      <div
                        className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
                        style={{ left: `${corridor.entryPct}%` }}
                      >
                        <span className="block h-2.5 w-2.5 rounded-full border border-[var(--color-surface)] bg-[var(--color-muted)]" />
                        {(corridor.stopPct === null ||
                          Math.abs(corridor.entryPct - corridor.stopPct) >= 18) &&
                          (corridor.targetPct === null ||
                            Math.abs(corridor.targetPct - corridor.entryPct) >= 18) && (
                            <span className="absolute -top-5 left-1/2 -translate-x-1/2 font-mono text-[10px] text-[var(--color-muted)] whitespace-nowrap tabular-nums">
                              Lúc lập {fmtNumberVi(selected.entryVnd)}
                            </span>
                          )}
                      </div>
                    )}
                    {corridor.targetPct !== null && (
                      <div
                        className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
                        style={{ left: `${corridor.targetPct}%` }}
                      >
                        <span className="block h-3 w-3 rounded-full border-2 border-[var(--color-surface)] bg-[var(--color-gain)]" />
                        <span className="absolute -top-5 right-0 font-mono text-[10px] font-semibold text-[var(--color-gain)] whitespace-nowrap tabular-nums">
                          Mục tiêu {fmtNumberVi(selected.targetBaseVnd)}
                        </span>
                      </div>
                    )}
                    {/* LIVE MARKET PRICE PIN */}
                    {corridor.livePct !== null && selected.livePriceVnd !== null && (
                      <div
                        className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 z-10"
                        style={{ left: `${corridor.livePct}%` }}
                      >
                        <span className="block h-3.5 w-3.5 rounded-full border-2 border-[var(--color-surface)] bg-[var(--color-mineral)] ring-2 ring-[var(--color-mineral)]/25" />
                        <span
                          className={`absolute top-3.5 rounded border pill-active-tone px-1.5 py-0.5 font-mono text-[10px] font-semibold whitespace-nowrap tabular-nums ${
                            corridor.livePct < 14
                              ? "left-0"
                              : corridor.livePct > 86
                                ? "right-0"
                                : "left-1/2 -translate-x-1/2"
                          }`}
                        >
                          Hôm nay {fmtNumberVi(selected.livePriceVnd)}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="h-5" aria-hidden="true" />
                </div>
              )}
            </section>

            {/* BAND B: Editorial Focus Lead + 2 Supporting Columns + 3 Confirming Signals */}
            <section aria-label="Luận điểm đầu tư và 3 tín hiệu xác nhận" className="px-5 py-4 space-y-4">
              {/* Lead Narrative (Full-width comfortable editorial reading) */}
              <div>
                <h3 className="text-[12px] font-semibold text-[var(--color-ink)]">
                  Động lực tăng giá chính
                </h3>
                <p className="mt-1.5 max-w-[96ch] text-[13.5px] leading-relaxed text-[var(--color-ink)]">
                  {selected.catalystSummary || "Chưa có mô tả động lực chi tiết."}
                </p>
              </div>

              {/* 2 Balanced Supporting Columns */}
              <div className="pt-3.5 border-t border-[var(--color-line)]/75 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)] text-[12.5px]">
                <div className="py-2 lg:py-0 lg:pr-5">
                  <h4 className="text-[11.5px] font-semibold text-[var(--color-ink)]">
                    Tại sao vào thời điểm phân tích
                    {selected.analysisDate ? ` (${displayDate(selected.analysisDate).slice(0, 5)})` : ""}?
                  </h4>
                  <p className="mt-1.5 leading-relaxed text-[var(--color-ink-2)]">
                    {selected.whyNow || "Chưa có phân tích thời điểm giải ngân."}
                  </p>
                </div>

                <div className="py-2 lg:py-0 lg:pl-5">
                  <h4 className="text-[11.5px] font-semibold text-[var(--color-ink)]">
                    Lợi thế &amp; Chất lượng doanh nghiệp ({selected.ticker})
                  </h4>
                  <p className="mt-1.5 leading-relaxed text-[var(--color-ink-2)]">
                    {selected.whyStock || "Chưa có phân tích lợi thế doanh nghiệp."}
                  </p>
                </div>
              </div>

              {/* 3 Independent Confirmation Signals */}
              {selected.confirmingSignals.length > 0 && (
                <div className="pt-3.5 border-t border-[var(--color-line)]/75">
                  <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--color-muted)] mb-2.5">
                    3 tín hiệu xác nhận độc lập tại phiên phân tích
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {selected.confirmingSignals.map((sig) => (
                      <div
                        key={sig.key}
                        className="flex items-start gap-2 border-l-2 border-[var(--color-line-strong)] pl-3 py-0.5 text-[12px]"
                      >
                        {sig.passed ? (
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-gain)]" />
                        ) : (
                          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-loss)]" />
                        )}
                        <div className="min-w-0">
                          <div className="font-medium text-[var(--color-ink)]">{sig.title}</div>
                          <div className="mt-0.5 font-mono text-[11px] text-[var(--color-muted)]">
                            {sig.detail || (sig.passed ? "Đạt điều kiện xác nhận" : "Chưa đạt")}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* BAND C: Balanced Counter-Thesis Risk Meter (Left 6) + Causal Pre-Mortem -> Invalidations (Right 6) */}
            <div className="grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x divide-[var(--color-line)]">
              {/* LEFT 6/12: Honest CTS Risk Meter (0-100, Lower = Safer!) & Clamped Devil's Advocate */}
              <section
                aria-label="Phản biện độc lập và mức độ rủi ro"
                className="xl:col-span-6 px-5 py-4 space-y-3.5"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-[13px] font-semibold text-[var(--color-ink)]">
                    Phản biện độc lập &amp; Điểm rủi ro
                  </h3>
                  {selected.ctsScore !== null && (
                    <span
                      className={`inline-flex items-center rounded-[5px] px-2 py-0.5 text-[11px] font-semibold ${toneBadgeClass(
                        selected.isRejected ? "loss" : selected.ctsRiskTone
                      )}`}
                    >
                      {selected.isRejected ? "Chặn giải ngân" : selected.ctsRiskLabel}
                    </span>
                  )}
                </div>

                {selected.ctsScore !== null && (
                  <div className="space-y-2">
                    <div className="flex items-baseline gap-1.5">
                      <span className="font-mono text-[22px] font-semibold leading-none text-[var(--color-ink)] tabular-nums">
                        {fmtNumberVi(selected.ctsScore, 1)}
                      </span>
                      <span className="text-[11.5px] text-[var(--color-muted)]">
                        / 100 điểm rủi ro (càng thấp càng an toàn)
                      </span>
                    </div>

                    {/* Honest 3-Zone Risk Bar: 0-30 Low | 31-60 Conditional | 61-100 Blocked */}
                    <div className="relative pt-1 pb-4">
                      <div className="flex h-2 w-full gap-[2px] overflow-hidden rounded-[4px]">
                        <div className="h-full bg-[#1F8A68]/30" style={{ width: "30%" }} />
                        <div className="h-full bg-[#B87D14]/30" style={{ width: "30%" }} />
                        <div className="h-full bg-[#B83B5E]/30" style={{ width: "40%" }} />
                      </div>
                      <div
                        className="absolute top-0.5 -translate-x-1/2"
                        style={{ left: `${Math.min(98, Math.max(2, selected.ctsScore))}%` }}
                      >
                        <span className="block h-3 w-3 rounded-full border-2 border-[var(--color-surface)] bg-[var(--color-ink)]" />
                      </div>
                      <div className="mt-1.5 flex justify-between font-mono text-[10px] text-[var(--color-muted)] tabular-nums">
                        <span>0 · An toàn</span>
                        <span>30 · Có điều kiện</span>
                        <span>60 · Ngưỡng chặn</span>
                        <span>100</span>
                      </div>
                    </div>
                  </div>
                )}

                {selected.ctsInconsistent && (
                  <div className="flex items-start gap-2 rounded-[5px] bg-[var(--color-warning)]/12 px-3 py-2 text-[11.5px] text-[var(--color-warning)]">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>Các hệ số thành phần lưu trữ lệch nhẹ với điểm cuối — nên đối soát phiên gốc.</span>
                  </div>
                )}

                {selected.constraintNote && !selected.isRejected && (
                  <p className="text-[12px] leading-relaxed text-[var(--color-warning)] bg-[var(--color-warning)]/12 rounded-[5px] px-3 py-2">
                    {selected.constraintNote}
                  </p>
                )}

                {selected.holes.length > 0 && (
                  <div>
                    <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--color-muted)] mb-1.5">
                      Điểm yếu phản biện phát hiện ({selected.holes.length})
                    </div>
                    <ul className="space-y-1.5 text-[12px] leading-relaxed text-[var(--color-ink-2)]">
                      {visibleHoles.map((hole, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-warning)]" />
                          <span>{hole}</span>
                        </li>
                      ))}
                    </ul>
                    {selected.holes.length > 4 && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedHolesTicker(showAllHoles ? null : selected.ticker)
                        }
                        className="mt-2 text-[11.5px] font-medium text-[var(--color-mineral)] hover:underline"
                      >
                        {showAllHoles
                          ? "Thu gọn danh sách điểm yếu ↑"
                          : `Xem thêm ${hiddenHolesCount} điểm lưu ý phản biện ↓`}
                      </button>
                    )}
                  </div>
                )}

                {selected.counterRationale && (
                  <details className="pt-2 border-t border-[var(--color-line)]/70">
                    <summary className="cursor-pointer text-[11.5px] font-medium text-[var(--color-mineral)] hover:underline">
                      Đọc chi tiết lập luận phản biện
                    </summary>
                    <p className="mt-2 text-[12px] leading-relaxed text-[var(--color-ink-2)]">
                      {selected.counterRationale}
                    </p>
                  </details>
                )}
              </section>

              {/* RIGHT 6/12: CAUSAL ORDER — 1. Pre-Mortem Risk Scenarios -> 2. Concrete Exit / Invalidation Triggers */}
              <section
                aria-label="Kịch bản rủi ro và điều kiện hủy luận điểm"
                className="xl:col-span-6 px-5 py-4 space-y-4"
              >
                {selected.preMortems.length > 0 && (
                  <div>
                    <h3 className="text-[13px] font-semibold text-[var(--color-ink)]">
                      1. Kịch bản rủi ro giả định (Pre-Mortem)
                    </h3>
                    <p className="mt-0.5 text-[11px] text-[var(--color-muted)]">
                      Những biến cố ngành hoặc vĩ mô có thể làm luận điểm đầu tư thất bại:
                    </p>
                    <ul className="mt-2 space-y-1.5 text-[12px] leading-relaxed text-[var(--color-ink-2)]">
                      {selected.preMortems.map((pm, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <span className="mt-0.5 font-mono text-[11px] font-semibold text-[var(--color-muted)]">
                            0{idx + 1}.
                          </span>
                          <span>{pm}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div
                  className={
                    selected.preMortems.length > 0
                      ? "pt-3.5 border-t border-[var(--color-line)]/75"
                      : ""
                  }
                >
                  <h3 className="text-[13px] font-semibold text-[var(--color-ink)]">
                    {selected.preMortems.length > 0
                      ? "2. Khi nào cần hủy luận điểm / cắt lỗ"
                      : "Khi nào cần hủy luận điểm / cắt lỗ"}
                  </h3>
                  {selected.invalidations.length > 0 ? (
                    <ul className="mt-2 space-y-1.5 text-[12px] leading-relaxed text-[var(--color-ink-2)]">
                      {selected.invalidations.map((inv, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--color-loss)]" />
                          <span>{inv}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1.5 text-[12px] text-[var(--color-muted)]">
                      Tuân thủ cắt lỗ kỷ luật nếu giá thủng {fmtVnd(selected.stopVnd)}.
                    </p>
                  )}
                </div>
              </section>
            </div>

            {/* BAND D: Cross-Tab History Bridge & War Room Session Link */}
            <footer className="mt-auto px-5 py-3 bg-[var(--color-paper)]/35 flex flex-wrap items-center justify-between gap-3 text-[12px]">
              <button
                type="button"
                onClick={() => onOpenTickerHistory(selected.ticker)}
                className="inline-flex items-center gap-1.5 font-medium text-[var(--color-mineral)] hover:underline"
              >
                <History className="h-3.5 w-3.5" />
                <span>Xem tất cả các lần AI phân tích {selected.ticker} qua các phiên →</span>
              </button>

              <Link
                to={selected.warRoomHref}
                className="text-[11.5px] font-medium text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:underline"
              >
                Đối chiếu quyết định phân bổ vốn phiên{" "}
                {selected.analysisDate ? displayDate(selected.analysisDate) : "gốc"} trên AI War Room →
              </Link>
            </footer>
          </article>
        ) : null}
      </div>
    </div>
  )
}
