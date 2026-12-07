"use client"

import React, { useMemo, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { useTheme } from "@/lib/theme"
import {
  buildDailyPnlSessions,
  buildMonthlyCalendarGrid,
  buildSessionHeatmapMatrix,
  fmtFullDate,
  fmtNumberVi,
  fmtShortDate,
  fmtVnd,
  shortVnd,
  signedPctVi,
  signedVnd,
  type ClosedStockTrade,
  type DailyPnlSession,
  type NormalizedOrder,
  type PnlHeatTier,
} from "@/lib/portfolio-analytics"

export interface PortfolioPnlCalendarHeatmapProps {
  equityCurve: { date: string; value: number }[]
  openingCash: number | null
  orders: NormalizedOrder[]
  closedTrades: ClosedStockTrade[]
  activeMonth: string | null
  onActiveMonthChange: (ym: string) => void
  onSelectTradeForAudit: (trade: ClosedStockTrade) => void
}

const WEEKDAY_LABELS = ["T2", "T3", "T4", "T5", "T6"] as const
const WEEKDAY_FULL = ["Thứ 2", "Thứ 3", "Thứ 4", "Thứ 5", "Thứ 6"] as const

// APCA & WCAG AA/AAA verified 7-step diverging ramps (Light Daylight + Dark Obsidian Slate)
type HeatTierStyle = { bg: string; fg: string; sub: string; swatch: string; label: string }

const LIGHT_TIER_STYLES: Record<PnlHeatTier, HeatTierStyle> = {
  [-3]: {
    bg: "#B8342C",
    fg: "#FFFFFF",
    sub: "rgba(255,255,255,0.82)",
    swatch: "#B8342C",
    label: "Lỗ mạnh (≤ −0,75%)",
  },
  [-2]: {
    bg: "#F9D3D0",
    fg: "#741616",
    sub: "rgba(116,22,22,0.75)",
    swatch: "#F9D3D0",
    label: "Lỗ vừa (−0,25% → −0,75%)",
  },
  [-1]: {
    bg: "#FDF0EF",
    fg: "#881C1C",
    sub: "rgba(136,28,28,0.72)",
    swatch: "#FDF0EF",
    label: "Lỗ nhẹ (< −0,25%)",
  },
  [0]: {
    bg: "#F5F5F3",
    fg: "#52525B",
    sub: "#71717A",
    swatch: "#F5F5F3",
    label: "Đi ngang (0%)",
  },
  [1]: {
    bg: "#EBF6F0",
    fg: "#14532D",
    sub: "rgba(20,83,45,0.72)",
    swatch: "#EBF6F0",
    label: "Lãi nhẹ (< +0,25%)",
  },
  [2]: {
    bg: "#CBEAD8",
    fg: "#0F4229",
    sub: "rgba(15,66,41,0.75)",
    swatch: "#CBEAD8",
    label: "Lãi vừa (+0,25% → +0,75%)",
  },
  [3]: {
    bg: "#1F6A4A",
    fg: "#FFFFFF",
    sub: "rgba(255,255,255,0.82)",
    swatch: "#1F6A4A",
    label: "Lãi mạnh (≥ +0,75%)",
  },
}

const DARK_TIER_STYLES: Record<PnlHeatTier, HeatTierStyle> = {
  [-3]: {
    bg: "#991B1B",
    fg: "#FEF2F2",
    sub: "rgba(254,242,242,0.82)",
    swatch: "#DC2626",
    label: "Lỗ mạnh (≤ −0,75%)",
  },
  [-2]: {
    bg: "#4C171C",
    fg: "#FCA5A5",
    sub: "rgba(252,165,165,0.78)",
    swatch: "#7F1D1D",
    label: "Lỗ vừa (−0,25% → −0,75%)",
  },
  [-1]: {
    bg: "#2B161B",
    fg: "#FDA4AF",
    sub: "rgba(253,164,175,0.75)",
    swatch: "#4C1D24",
    label: "Lỗ nhẹ (< −0,25%)",
  },
  [0]: {
    bg: "#171D28",
    fg: "#9AA8B8",
    sub: "#768699",
    swatch: "#1E2634",
    label: "Đi ngang (0%)",
  },
  [1]: {
    bg: "#122922",
    fg: "#6EE7B7",
    sub: "rgba(110,231,183,0.76)",
    swatch: "#1D4537",
    label: "Lãi nhẹ (< +0,25%)",
  },
  [2]: {
    bg: "#143D30",
    fg: "#A7F3D0",
    sub: "rgba(167,243,208,0.82)",
    swatch: "#1E604B",
    label: "Lãi vừa (+0,25% → +0,75%)",
  },
  [3]: {
    bg: "#0F5132",
    fg: "#ECFDF5",
    sub: "rgba(236,253,245,0.86)",
    swatch: "#198754",
    label: "Lãi mạnh (≥ +0,75%)",
  },
}

const LEGEND_TIERS: PnlHeatTier[] = [-3, -2, -1, 0, 1, 2, 3]

function compactCellVnd(pnlVnd: number): string {
  const abs = Math.abs(pnlVnd)
  if (abs < 1_000) return "0"
  const sign = pnlVnd > 0 ? "+" : "−"
  if (abs >= 1_000_000_000) {
    const b = Math.round(abs / 10_000_000) / 100
    return `${sign}${b.toFixed(1).replace(".", ",")} tỷ`
  }
  if (abs >= 1_000_000) {
    const m = Math.round(abs / 100_000) / 10
    return `${sign}${m.toFixed(1).replace(".", ",")} tr`
  }
  return `${sign}${Math.round(abs / 1_000).toLocaleString("vi-VN")}k`
}

function formatYearMonthLabel(ym: string): string {
  const [yr, mo] = ym.split("-")
  return yr && mo ? `Tháng ${mo}/${yr}` : ym
}

export function PortfolioPnlCalendarHeatmap({
  equityCurve,
  openingCash,
  orders,
  closedTrades,
  activeMonth,
  onActiveMonthChange,
  onSelectTradeForAudit,
}: PortfolioPnlCalendarHeatmapProps) {
  const { isDark } = useTheme()
  const tierStyles = isDark ? DARK_TIER_STYLES : LIGHT_TIER_STYLES
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [showTable, setShowTable] = useState(false)

  const { sessions, months, stats } = useMemo(
    () => buildDailyPnlSessions(equityCurve, openingCash, orders),
    [equityCurve, openingCash, orders]
  )

  const sessionCountsByMonth = useMemo(() => {
    const counts = new Map<string, number>()
    for (const s of sessions) {
      counts.set(s.yearMonth, (counts.get(s.yearMonth) ?? 0) + 1)
    }
    return counts
  }, [sessions])

  // Smart default month: most recent month with >= 5 trading sessions so the calendar opens dense and legible
  const defaultMonth = useMemo(() => {
    if (months.length === 0) return ""
    for (let i = months.length - 1; i >= 0; i--) {
      if ((sessionCountsByMonth.get(months[i]) ?? 0) >= 5) return months[i]
    }
    return months[months.length - 1]
  }, [months, sessionCountsByMonth])

  const currentMonth = activeMonth && months.includes(activeMonth) ? activeMonth : defaultMonth
  const currentMonthIdx = months.indexOf(currentMonth)

  const calendar = useMemo(
    () => buildMonthlyCalendarGrid(sessions, currentMonth),
    [sessions, currentMonth]
  )

  const heatmapCols = useMemo(() => buildSessionHeatmapMatrix(sessions, 52), [sessions])

  const closedBySym = useMemo(() => {
    const map = new Map<string, ClosedStockTrade>()
    for (const c of closedTrades) map.set(c.sym, c)
    return map
  }, [closedTrades])

  const activeSession = useMemo<DailyPnlSession | null>(() => {
    if (selectedDate) {
      const found = sessions.find((s) => s.date === selectedDate)
      if (found) return found
    }
    // Default inspector focus: latest active session in currentMonth (preferring one with non-zero P&L or orders)
    const inMonth = sessions.filter((s) => s.yearMonth === currentMonth)
    if (inMonth.length > 0) {
      for (let i = inMonth.length - 1; i >= 0; i--) {
        if (inMonth[i].orders.length > 0 || inMonth[i].tier !== 0) return inMonth[i]
      }
      return inMonth[inMonth.length - 1]
    }
    return sessions[sessions.length - 1] ?? null
  }, [selectedDate, sessions, currentMonth])

  const jumpToSession = (session: DailyPnlSession) => {
    setSelectedDate(session.date)
    if (session.yearMonth !== currentMonth) {
      onActiveMonthChange(session.yearMonth)
    }
  }

  if (sessions.length < 2) {
    return null
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-[var(--color-line)]">
      {/* LEFT 7/12: Monthly Trading P&L Calendar (T2..T6 + Weekly Rollup) */}
      <section aria-label="Lịch lãi lỗ theo phiên" className="lg:col-span-7 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[13.5px] font-semibold text-[var(--color-ink)]">
            Lịch lãi / lỗ theo phiên
          </h2>

          <div className="flex shrink-0 items-center gap-1.5">
            {/* Compact Month Navigation */}
            <div className="inline-flex items-center gap-0.5 rounded-[6px] bg-[var(--color-paper)] p-0.5 font-mono text-[11px]">
              <button
                type="button"
                disabled={currentMonthIdx <= 0}
                onClick={() => {
                  if (currentMonthIdx > 0) {
                    onActiveMonthChange(months[currentMonthIdx - 1])
                    setSelectedDate(null)
                  }
                }}
                aria-label="Tháng trước"
                className="inline-flex h-5.5 w-5.5 items-center justify-center rounded-[4px] text-[var(--color-muted)] hover:text-[var(--color-ink)] disabled:opacity-35"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              {months.slice(-5).map((ym) => {
                const active = ym === currentMonth
                const count = sessionCountsByMonth.get(ym) ?? 0
                return (
                  <button
                    key={ym}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      onActiveMonthChange(ym)
                      setSelectedDate(null)
                    }}
                    title={`${formatYearMonthLabel(ym)} (${count} phiên)`}
                    className={`rounded-[4px] px-1.5 py-0.5 transition-colors ${
                      active
                        ? "bg-[var(--color-surface)] text-[var(--color-ink)] font-semibold shadow-2xs"
                        : "text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                    }`}
                  >
                    T{ym.slice(5, 7)}
                  </button>
                )
              })}
              <button
                type="button"
                disabled={currentMonthIdx < 0 || currentMonthIdx >= months.length - 1}
                onClick={() => {
                  if (currentMonthIdx >= 0 && currentMonthIdx < months.length - 1) {
                    onActiveMonthChange(months[currentMonthIdx + 1])
                    setSelectedDate(null)
                  }
                }}
                aria-label="Tháng sau"
                className="inline-flex h-5.5 w-5.5 items-center justify-center rounded-[4px] text-[var(--color-muted)] hover:text-[var(--color-ink)] disabled:opacity-35"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <button
              type="button"
              aria-pressed={showTable}
              onClick={() => setShowTable((v) => !v)}
              className={`h-6.5 rounded-[5px] px-2 text-[11px] font-medium transition-colors ${
                showTable
                  ? "bg-[var(--color-soft)] text-[var(--color-ink)] font-semibold"
                  : "text-[var(--color-muted)] hover:bg-[var(--color-soft)]/70 hover:text-[var(--color-ink)]"
              }`}
            >
              {showTable ? "Lịch" : "Bảng"}
            </button>
          </div>
        </div>

        {/* Dedicated 1-line Month Summary (Keeps Row 1 controls right-aligned on 1280px) */}
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums">
          <span className="font-sans font-medium text-[var(--color-ink-2)]">
            {formatYearMonthLabel(currentMonth)}:
          </span>
          <span
            className={`font-semibold ${
              calendar.monthPnlVnd > 0
                ? "text-[var(--color-gain)]"
                : calendar.monthPnlVnd < 0
                  ? "text-[var(--color-loss)]"
                  : "text-[var(--color-ink)]"
            }`}
          >
            {signedVnd(calendar.monthPnlVnd)}{" "}
            {calendar.monthRetPct !== null ? `(${signedPctVi(calendar.monthRetPct)})` : ""}
          </span>
          <span className="text-[var(--color-line-strong)]">·</span>
          <span className="text-[var(--color-muted)]">
            {calendar.monthWinDays} xanh · {calendar.monthLossDays} đỏ · {calendar.monthFlatDays}{" "}
            đi ngang
          </span>
        </div>

        {/* Calendar Grid OR Accessible Table View */}
        {showTable ? (
          <div className="mt-3 max-h-[272px] overflow-auto border-y border-[var(--color-line)]">
            <table className="w-full text-left font-mono text-[11.5px] tabular-nums">
              <thead className="sticky top-0 bg-[var(--color-surface)] shadow-[inset_0_-1px_0_var(--color-line)]">
                <tr className="text-[10px] uppercase tracking-[0.06em] text-[var(--color-muted)]">
                  <th className="py-1.5 pr-3 font-medium">Phiên</th>
                  <th className="px-3 py-1.5 text-right font-medium">NAV cuối phiên</th>
                  <th className="px-3 py-1.5 text-right font-medium">Lãi / Lỗ phiên</th>
                  <th className="px-3 py-1.5 text-right font-medium">Biến động</th>
                  <th className="py-1.5 pl-3 text-right font-medium">Khớp lệnh</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-line)]/55">
                {sessions
                  .filter((s) => s.yearMonth === currentMonth)
                  .reverse()
                  .map((s) => (
                    <tr
                      key={s.date}
                      onClick={() => setSelectedDate(s.date)}
                      className={`cursor-pointer transition-colors ${
                        activeSession?.date === s.date
                          ? "bg-[var(--color-soft)]/80"
                          : "hover:bg-[var(--color-paper)]/65"
                      }`}
                    >
                      <td className="py-1.5 pr-3 text-[var(--color-ink-2)]">
                        {WEEKDAY_LABELS[s.weekday]}, {fmtShortDate(s.date)}
                      </td>
                      <td className="px-3 py-1.5 text-right text-[var(--color-ink)]">
                        {fmtVnd(s.nav)}
                      </td>
                      <td
                        className={`px-3 py-1.5 text-right font-medium ${
                          s.pnlVnd > 0
                            ? "text-[var(--color-gain)]"
                            : s.pnlVnd < 0
                              ? "text-[var(--color-loss)]"
                              : "text-[var(--color-muted)]"
                        }`}
                      >
                        {signedVnd(s.pnlVnd)}
                      </td>
                      <td
                        className={`px-3 py-1.5 text-right ${
                          s.retPct > 0
                            ? "text-[var(--color-gain)]"
                            : s.retPct < 0
                              ? "text-[var(--color-loss)]"
                              : "text-[var(--color-muted)]"
                        }`}
                      >
                        {signedPctVi(s.retPct)}
                      </td>
                      <td className="py-1.5 pl-3 text-right text-[var(--color-muted)]">
                        {s.orders.length > 0 ? `${s.orders.length} lệnh` : "—"}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="mt-3">
            {/* Weekday + Weekly Summary Header */}
            <div className="grid grid-cols-[repeat(5,minmax(0,1fr))_82px] gap-[3px] pb-1 text-[10.5px] font-medium text-[var(--color-muted)]">
              {WEEKDAY_LABELS.map((lbl) => (
                <div key={lbl} className="px-1.5 text-left">
                  {lbl}
                </div>
              ))}
              <div className="pl-2 text-right">Tuần</div>
            </div>

            {/* Weeks Matrix (3px white surface gap separates touching fills, zero prison borders) */}
            <div className="space-y-[3px]">
              {calendar.weeks.map((week) => (
                <div
                  key={week.weekKey}
                  className="grid grid-cols-[repeat(5,minmax(0,1fr))_82px] gap-[3px]"
                >
                  {week.days.map((cell) => {
                    if (!cell.inMonth) {
                      return (
                        <div
                          key={cell.date}
                          aria-hidden="true"
                          className="h-[52px] rounded-[5px] px-1.5 py-1 text-[10px] font-mono text-[var(--color-muted)]/30"
                        >
                          {cell.dayOfMonth}
                        </div>
                      )
                    }

                    const s = cell.session
                    if (!s) {
                      return (
                        <div
                          key={cell.date}
                          title={
                            cell.isFuture
                              ? `${fmtFullDate(cell.date)}: Chưa diễn ra`
                              : `${fmtFullDate(cell.date)}: Nghỉ lễ / không có phiên`
                          }
                          className="h-[52px] rounded-[5px] bg-[var(--color-paper)]/45 px-1.5 py-1 flex flex-col justify-between"
                        >
                          <span className="font-mono text-[10px] text-[var(--color-muted)]/50">
                            {cell.dayOfMonth}
                          </span>
                          <span className="font-mono text-[10px] text-[var(--color-muted)]/35">
                            —
                          </span>
                        </div>
                      )
                    }

                    const style = tierStyles[s.tier]
                    const isSelected = activeSession?.date === s.date
                    const isFlat = s.tier === 0

                    return (
                      <button
                        key={cell.date}
                        type="button"
                        onClick={() => setSelectedDate(s.date)}
                        aria-pressed={isSelected}
                        aria-label={`${WEEKDAY_FULL[s.weekday]} ${fmtFullDate(s.date)}: ${signedVnd(s.pnlVnd)} (${signedPctVi(s.retPct)})${s.orders.length > 0 ? `, ${s.orders.length} lệnh khớp` : ""}`}
                        style={{ backgroundColor: style.bg, color: style.fg }}
                        className={`h-[52px] rounded-[5px] px-2 py-1.5 text-left flex flex-col justify-between transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-mineral)] ${
                          isSelected
                            ? "ring-[1.5px] ring-[var(--color-mineral)] ring-offset-1 ring-offset-[var(--color-surface)]"
                            : "hover:brightness-[0.97]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span
                            className="font-mono text-[10px] font-medium leading-none tabular-nums"
                            style={{ color: style.sub }}
                          >
                            {cell.dayOfMonth}
                          </span>
                          {s.orders.length > 0 && (
                            <span
                              title={`${s.orders.length} lệnh khớp trong phiên`}
                              className="h-1.5 w-1.5 rounded-full bg-current opacity-85"
                            />
                          )}
                        </div>
                        <div className="font-mono leading-tight tabular-nums">
                          <div className="text-[11px] font-semibold tracking-tight whitespace-nowrap">
                            {isFlat ? "0 ₫" : compactCellVnd(s.pnlVnd)}
                          </div>
                          {!isFlat && (
                            <div
                              className="text-[9.5px] whitespace-nowrap"
                              style={{ color: style.sub }}
                            >
                              {signedPctVi(s.retPct, 1)}
                            </div>
                          )}
                        </div>
                      </button>
                    )
                  })}

                  {/* Weekly Rollup Cell */}
                  <div className="h-[52px] border-l border-[var(--color-line)]/70 pl-2 flex flex-col justify-center items-end font-mono tabular-nums whitespace-nowrap">
                    {week.activeDays > 0 ? (
                      <>
                        <div
                          className={`text-[11px] font-semibold ${
                            week.weekPnlVnd > 0
                              ? "text-[var(--color-gain)]"
                              : week.weekPnlVnd < 0
                                ? "text-[var(--color-loss)]"
                                : "text-[var(--color-muted)]"
                          }`}
                        >
                          {Math.abs(week.weekPnlVnd) < 1_000
                            ? "0 ₫"
                            : compactCellVnd(week.weekPnlVnd)}
                        </div>
                        {week.weekRetPct !== null && (
                          <div className="text-[9.5px] text-[var(--color-muted)]">
                            {signedPctVi(week.weekRetPct, 1)}
                          </div>
                        )}
                      </>
                    ) : (
                      <span className="text-[10.5px] text-[var(--color-muted)]/45">—</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* RIGHT 5/12: Multi-Month Session Heatmap Matrix + Consistency Stats + Selected Day Detail */}
      <aside
        aria-label="Bản đồ nhiệt toàn kỳ và chi tiết phiên chọn"
        className="lg:col-span-5 px-5 py-4 flex flex-col justify-between gap-4"
      >
        <div>
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-[13.5px] font-semibold text-[var(--color-ink)]">
                Bản đồ nhiệt toàn kỳ
              </h2>
              <p className="mt-0.5 text-[11px] text-[var(--color-muted)]">
                {stats.totalDays} phiên ({months.length} tháng) · Bấm ô để xem nhật ký phiên
              </p>
            </div>
            {stats.longestWinStreak >= 2 && (
              <span className="font-mono text-[11px] text-[var(--color-gain)] whitespace-nowrap tabular-nums">
                Chuỗi xanh {stats.longestWinStreak}P
              </span>
            )}
          </div>

          {/* Trading-Week Heatmap Grid (Rows = T2..T6, Cols = Weeks) */}
          <div className="mt-3 overflow-x-auto pb-1">
            <div className="inline-flex flex-col gap-[3px]">
              {/* Month labels aligned to start-of-month week columns */}
              <div className="flex items-center gap-[3px] pl-6 h-4 font-mono text-[10px] text-[var(--color-muted)]">
                {heatmapCols.map((col) => (
                  <div
                    key={col.weekKey}
                    className="w-[18px] shrink-0 text-left leading-none whitespace-nowrap"
                  >
                    {col.monthLabel ?? ""}
                  </div>
                ))}
              </div>

              {/* 5 Weekday Rows (T2..T6) */}
              {WEEKDAY_LABELS.map((dayLabel, rowIdx) => (
                <div key={dayLabel} className="flex items-center gap-[3px]">
                  <span className="w-5 shrink-0 font-mono text-[10px] text-[var(--color-muted)]">
                    {dayLabel}
                  </span>
                  {heatmapCols.map((col) => {
                    const s = col.days[rowIdx]
                    if (!s) {
                      return (
                        <span
                          key={`${col.weekKey}-${rowIdx}`}
                          aria-hidden="true"
                          className="h-[18px] w-[18px] shrink-0 rounded-[3px] bg-[var(--color-paper)]/40"
                        />
                      )
                    }
                    const style = tierStyles[s.tier]
                    const isSelected = activeSession?.date === s.date
                    const inActiveMonth = s.yearMonth === currentMonth

                    return (
                      <button
                        key={s.date}
                        type="button"
                        onClick={() => jumpToSession(s)}
                        title={`${WEEKDAY_FULL[s.weekday]} ${fmtFullDate(s.date)}: ${signedVnd(s.pnlVnd)} (${signedPctVi(s.retPct)})${s.orders.length > 0 ? ` · ${s.orders.length} lệnh khớp` : ""}`}
                        aria-label={`${fmtFullDate(s.date)} ${signedVnd(s.pnlVnd)}`}
                        style={{ backgroundColor: style.bg, color: style.fg }}
                        className={`relative h-[18px] w-[18px] shrink-0 rounded-[3px] flex items-center justify-center transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-ink)] ${
                          isSelected
                            ? "ring-[1.5px] ring-[var(--color-ink)] ring-offset-1 ring-offset-[var(--color-surface)] z-10"
                            : inActiveMonth
                              ? "opacity-100 hover:brightness-95"
                              : "opacity-75 hover:opacity-100"
                        }`}
                      >
                        {s.orders.length > 0 && (
                          <span className="h-[3.5px] w-[3.5px] rounded-full bg-current opacity-85" />
                        )}
                      </button>
                    )
                  })}
                </div>
              ))}
            </div>
          </div>

          {/* Compact Diverging Scale Legend */}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[var(--color-muted)]">
            <div className="flex items-center gap-1">
              <span>Lỗ sâu</span>
              {LEGEND_TIERS.map((tier) => (
                <span
                  key={tier}
                  title={tierStyles[tier].label}
                  style={{ backgroundColor: tierStyles[tier].swatch }}
                  className="h-3 w-3 rounded-[2px] border border-black/5"
                />
              ))}
              <span>Lãi mạnh</span>
            </div>
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--color-ink)]/75" />
              Có lệnh khớp ({stats.orderDays}P)
            </span>
          </div>
        </div>

        {/* 4 Flat Hairline Day-Consistency Stats (Clickable Best/Worst jump) */}
        <div className="grid grid-cols-4 divide-x divide-[var(--color-line)] border-t border-[var(--color-line)] pt-3 text-center font-mono tabular-nums">
          <div className="pr-2">
            <div className="font-sans text-[10.5px] text-[var(--color-muted)]">Phiên xanh</div>
            <div className="mt-0.5 text-[13px] font-semibold text-[var(--color-gain)]">
              {stats.winDays}
              <span className="text-[10.5px] font-normal text-[var(--color-muted)]">
                /{stats.totalDays}
              </span>
            </div>
          </div>

          <div className="px-2">
            <div className="font-sans text-[10.5px] text-[var(--color-muted)]">Phiên đỏ</div>
            <div className="mt-0.5 text-[13px] font-semibold text-[var(--color-loss)]">
              {stats.lossDays}
              <span className="text-[10.5px] font-normal text-[var(--color-muted)]">
                /{stats.totalDays}
              </span>
            </div>
          </div>

          <button
            type="button"
            disabled={!stats.bestDay}
            onClick={() => stats.bestDay && jumpToSession(stats.bestDay)}
            title={
              stats.bestDay
                ? `Bấm để xem phiên tốt nhất (${fmtFullDate(stats.bestDay.date)})`
                : undefined
            }
            className="px-2 text-center hover:bg-[var(--color-paper)]/60 rounded-[4px] transition-colors disabled:cursor-default"
          >
            <div className="font-sans text-[10.5px] text-[var(--color-muted)]">Tốt nhất</div>
            <div className="mt-0.5 text-[12.5px] font-semibold text-[var(--color-gain)] whitespace-nowrap">
              {stats.bestDay ? compactCellVnd(stats.bestDay.pnlVnd) : "—"}
            </div>
          </button>

          <button
            type="button"
            disabled={!stats.worstDay}
            onClick={() => stats.worstDay && jumpToSession(stats.worstDay)}
            title={
              stats.worstDay
                ? `Bấm để xem phiên giảm sâu nhất (${fmtFullDate(stats.worstDay.date)})`
                : undefined
            }
            className="pl-2 text-center hover:bg-[var(--color-paper)]/60 rounded-[4px] transition-colors disabled:cursor-default"
          >
            <div className="font-sans text-[10.5px] text-[var(--color-muted)]">Sâu nhất</div>
            <div className="mt-0.5 text-[12.5px] font-semibold text-[var(--color-loss)] whitespace-nowrap">
              {stats.worstDay ? compactCellVnd(stats.worstDay.pnlVnd) : "—"}
            </div>
          </button>
        </div>

        {/* Selected Session Detail & Order Drill-Down */}
        {activeSession && (
          <div className="border-t border-[var(--color-line)] pt-3 text-[11.5px]">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="font-medium text-[var(--color-ink)]">
                {WEEKDAY_FULL[activeSession.weekday]}, {fmtFullDate(activeSession.date)}
              </div>
              <div className="font-mono tabular-nums whitespace-nowrap">
                <span
                  className={`font-semibold ${
                    activeSession.pnlVnd > 0
                      ? "text-[var(--color-gain)]"
                      : activeSession.pnlVnd < 0
                        ? "text-[var(--color-loss)]"
                        : "text-[var(--color-muted)]"
                  }`}
                >
                  {signedVnd(activeSession.pnlVnd)} ({signedPctVi(activeSession.retPct)})
                </span>
              </div>
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
              NAV cuối phiên: <span className="text-[var(--color-ink-2)]">{fmtVnd(activeSession.nav)}</span>
            </div>

            {activeSession.orders.length > 0 ? (
              <div className="mt-2 space-y-1">
                {activeSession.orders.slice(0, 3).map((ord) => {
                  const isBuy = ord.side === "BUY"
                  const auditTrade = closedBySym.get(ord.symbol)
                  return (
                    <div
                      key={ord.id}
                      className="flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`font-sans font-semibold ${
                            isBuy ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                          }`}
                        >
                          {isBuy ? "Mua" : "Bán"}
                        </span>
                        {auditTrade ? (
                          <button
                            type="button"
                            onClick={() => onSelectTradeForAudit(auditTrade)}
                            className="font-bold text-[var(--color-ink)] hover:text-[var(--color-mineral)] hover:underline"
                          >
                            {ord.symbol}
                          </button>
                        ) : (
                          <span className="font-bold text-[var(--color-ink)]">{ord.symbol}</span>
                        )}
                        <span className="text-[var(--color-muted)] truncate">
                          {fmtNumberVi(ord.filledQuantity)} cp @ {fmtVnd(ord.price)}
                        </span>
                      </div>
                      <span className="text-[var(--color-ink-2)] shrink-0">
                        {shortVnd(ord.totalValue)}
                      </span>
                    </div>
                  )
                })}
                {activeSession.orders.length > 3 && (
                  <div className="text-[10.5px] text-[var(--color-muted)]">
                    +{activeSession.orders.length - 3} lệnh khớp khác trong phiên này
                  </div>
                )}
              </div>
            ) : (
              <p className="mt-1.5 text-[11px] text-[var(--color-muted)]">
                Không phát sinh lệnh mới trong phiên — biến động theo thị giá danh mục.
              </p>
            )}
          </div>
        )}
      </aside>
    </div>
  )
}
