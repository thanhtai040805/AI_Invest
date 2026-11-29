"use client"

import { useMemo, useState } from "react"
import { CalendarDays, ChevronLeft, ChevronRight, RotateCcw } from "lucide-react"
import { CobaltButton, StatusBadge } from "./AdminPrimitives"

export interface CalendarDayHeatPoint {
  date: string // YYYY-MM-DD
  primaryValue: number
  secondaryCount: number
  tooltipLabel: string
}

const WEEKDAY_VN = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"] as const

function parseYmd(ymd: string): { year: number; month: number; day: number } {
  const [y, m, d] = ymd.split("-").map((x) => Number(x))
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    const now = new Date()
    return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() }
  }
  return { year: y, month: m, day: d }
}

function formatYmdVn(ymd: string | null | undefined): string {
  if (!ymd) return "—"
  const parts = ymd.split("-")
  if (parts.length !== 3) return ymd
  return `${parts[2]}/${parts[1]}/${parts[0]}`
}

function addDaysYmd(ymd: string, deltaDays: number): string {
  const { year, month, day } = parseYmd(ymd)
  const dt = new Date(Date.UTC(year, month - 1, day + deltaDays))
  return dt.toISOString().slice(0, 10)
}

export function CobaltCalendarPicker({
  title = "Lịch Tương Tác Tuỳ Chỉnh",
  unitLabel = "tokens",
  todayYmd,
  startDate,
  endDate,
  selectedDate,
  heatPoints,
  onSelectSingleDate,
  onSelectRange,
}: {
  title?: string
  unitLabel?: string
  todayYmd: string
  startDate: string
  endDate: string
  selectedDate: string | null
  heatPoints: CalendarDayHeatPoint[]
  onSelectSingleDate: (date: string | null) => void
  onSelectRange: (start: string, end: string) => void
}) {
  const initialFocus = selectedDate ?? (heatPoints.length > 0 ? heatPoints[heatPoints.length - 1].date : endDate)
  const initParsed = parseYmd(initialFocus)

  const [mode, setMode] = useState<"single" | "range">(selectedDate ? "single" : "range")
  const [viewYear, setViewYear] = useState<number>(initParsed.year)
  const [viewMonth, setViewMonth] = useState<number>(initParsed.month) // 1..12
  const [pendingRangeStart, setPendingRangeStart] = useState<string | null>(null)
  const [hoveredDate, setHoveredDate] = useState<string | null>(null)

  const heatMap = useMemo(() => {
    const m = new Map<string, CalendarDayHeatPoint>()
    for (const p of heatPoints) {
      m.set(p.date, p)
    }
    return m
  }, [heatPoints])

  const maxHeatValue = useMemo(() => {
    let mx = 0
    for (const p of heatPoints) {
      if (p.primaryValue > mx) mx = p.primaryValue
      else if (p.secondaryCount > mx && mx === 0) mx = p.secondaryCount
    }
    return Math.max(1, mx)
  }, [heatPoints])

  const activeMonths = useMemo(() => {
    const set = new Set<string>()
    for (const p of heatPoints) {
      if (p.secondaryCount > 0 || p.primaryValue > 0) {
        set.add(p.date.slice(0, 7))
      }
    }
    set.add(todayYmd.slice(0, 7))
    return Array.from(set).sort().slice(-5)
  }, [heatPoints, todayYmd])

  const calendarCells = useMemo(() => {
    const firstUtc = new Date(Date.UTC(viewYear, viewMonth - 1, 1))
    const jsDow = firstUtc.getUTCDay() // 0=Sun..6=Sat
    const mondayOffset = (jsDow + 6) % 7 // 0=Mon..6=Sun
    const daysInMonth = new Date(Date.UTC(viewYear, viewMonth, 0)).getUTCDate()

    const cells: Array<{
      ymd: string
      day: number
      inCurrentMonth: boolean
    }> = []

    // Leading days from previous month
    for (let i = mondayOffset - 1; i >= 0; i--) {
      const dt = new Date(Date.UTC(viewYear, viewMonth - 1, -i))
      cells.push({
        ymd: dt.toISOString().slice(0, 10),
        day: dt.getUTCDate(),
        inCurrentMonth: false,
      })
    }

    // Current month days
    for (let d = 1; d <= daysInMonth; d++) {
      const ymd = `${viewYear}-${String(viewMonth).padStart(2, "0")}-${String(d).padStart(2, "0")}`
      cells.push({ ymd, day: d, inCurrentMonth: true })
    }

    // Trailing days to complete 6 rows (42 cells) or 5 rows (35 cells)
    const targetLen = cells.length <= 35 ? 35 : 42
    let nextDay = 1
    while (cells.length < targetLen) {
      const dt = new Date(Date.UTC(viewYear, viewMonth, nextDay++))
      cells.push({
        ymd: dt.toISOString().slice(0, 10),
        day: dt.getUTCDate(),
        inCurrentMonth: false,
      })
    }

    return cells
  }, [viewMonth, viewYear])

  const shiftMonth = (delta: number) => {
    const dt = new Date(Date.UTC(viewYear, viewMonth - 1 + delta, 1))
    setViewYear(dt.getUTCFullYear())
    setViewMonth(dt.getUTCMonth() + 1)
  }

  const handleCellClick = (ymd: string) => {
    const p = parseYmd(ymd)
    if (p.month !== viewMonth || p.year !== viewYear) {
      setViewYear(p.year)
      setViewMonth(p.month)
    }

    if (mode === "single") {
      if (selectedDate === ymd) {
        onSelectSingleDate(null)
      } else {
        onSelectSingleDate(ymd)
      }
      return
    }

    // Range selection mode
    if (!pendingRangeStart) {
      setPendingRangeStart(ymd)
      return
    }
    const [a, b] = pendingRangeStart <= ymd ? [pendingRangeStart, ymd] : [ymd, pendingRangeStart]
    setPendingRangeStart(null)
    onSelectSingleDate(null)
    onSelectRange(a, b)
  }

  const inspectedDate = hoveredDate ?? selectedDate
  const inspectedPoint = inspectedDate ? heatMap.get(inspectedDate) : null

  return (
    <div className="space-y-2.5 select-none">
      {/* Header + Single vs Range Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <span className="w-6 h-6 rounded-[5px] bg-[#EFF4FF] text-[#1E56D9] grid place-items-center shrink-0">
            <CalendarDays className="w-3.5 h-3.5" />
          </span>
          <span className="text-[13px] font-semibold text-[#0F172A]">{title}</span>
        </div>

        <div className="inline-flex rounded-[5px] bg-[#F1F5F9] p-0.5 border border-[#E2E8F0] text-[11px]">
          <button
            type="button"
            onClick={() => {
              setMode("single")
              setPendingRangeStart(null)
            }}
            className={`px-2 py-1 rounded-[4px] font-medium transition-colors ${
              mode === "single" ? "bg-[#1E56D9] text-white shadow-xs" : "text-[#475569] hover:text-[#0F172A]"
            }`}
          >
            Xem 1 ngày
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("range")
              setPendingRangeStart(null)
              if (selectedDate) onSelectSingleDate(null)
            }}
            className={`px-2 py-1 rounded-[4px] font-medium transition-colors ${
              mode === "range" ? "bg-[#1E56D9] text-white shadow-xs" : "text-[#475569] hover:text-[#0F172A]"
            }`}
          >
            Khoảng ngày
          </button>
        </div>
      </div>

      {/* Quick Presets + Active Month Jump Pills */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-[#F1F5F9]">
        <div className="flex flex-wrap items-center gap-1">
          {[
            {
              label: "Hôm nay",
              run: () => {
                const p = parseYmd(todayYmd)
                setViewYear(p.year)
                setViewMonth(p.month)
                setMode("single")
                onSelectSingleDate(todayYmd)
              },
            },
            {
              label: "7 ngày",
              run: () => {
                setMode("range")
                onSelectSingleDate(null)
                onSelectRange(addDaysYmd(todayYmd, -6), todayYmd)
              },
            },
            {
              label: "30 ngày",
              run: () => {
                setMode("range")
                onSelectSingleDate(null)
                onSelectRange(addDaysYmd(todayYmd, -29), todayYmd)
              },
            },
            {
              label: "90 ngày",
              run: () => {
                setMode("range")
                onSelectSingleDate(null)
                onSelectRange(addDaysYmd(todayYmd, -89), todayYmd)
              },
            },
            {
              label: "Toàn kỳ",
              run: () => {
                setMode("range")
                onSelectSingleDate(null)
                onSelectRange("2026-08-01", todayYmd)
              },
            },
          ].map((pr) => (
            <button
              key={pr.label}
              type="button"
              onClick={pr.run}
              className="h-6 px-2 rounded-[4px] border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#EFF4FF] hover:border-[#BFDBFE] hover:text-[#1E56D9] text-[11px] font-medium text-[#334155] transition-colors"
            >
              {pr.label}
            </button>
          ))}
        </div>

        {activeMonths.length > 1 && (
          <div className="flex items-center gap-1">
            {activeMonths.map((ym) => {
              const [yStr, mStr] = ym.split("-")
              const yNum = Number(yStr)
              const mNum = Number(mStr)
              const isCur = yNum === viewYear && mNum === viewMonth
              return (
                <button
                  key={ym}
                  type="button"
                  onClick={() => {
                    setViewYear(yNum)
                    setViewMonth(mNum)
                  }}
                  className={`h-6 px-1.5 rounded-[4px] font-mono text-[10.5px] transition-colors ${
                    isCur
                      ? "bg-[#EFF4FF] text-[#1E56D9] border border-[#BFDBFE] font-semibold"
                      : "text-[#64748B] hover:bg-[#F1F5F9]"
                  }`}
                >
                  T{mNum}/{yStr.slice(-2)}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {/* Month Navigator Header */}
      <div className="flex items-center justify-between bg-[#F8FAFC] border border-[#E2E8F0] rounded-[5px] px-2 py-1">
        <button
          type="button"
          aria-label="Tháng trước"
          onClick={() => shiftMonth(-1)}
          className="w-6 h-6 rounded-[4px] grid place-items-center text-[#475569] hover:bg-white hover:text-[#1E56D9]"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <div className="text-[12.5px] font-semibold text-[#0F172A] font-mono tabular-nums">
          Tháng {String(viewMonth).padStart(2, "0")} / {viewYear}
        </div>

        <button
          type="button"
          aria-label="Tháng sau"
          onClick={() => shiftMonth(1)}
          className="w-6 h-6 rounded-[4px] grid place-items-center text-[#475569] hover:bg-white hover:text-[#1E56D9]"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* 7-Column Monday-First Custom Grid with Heat Intensity Bars */}
      <div className="space-y-1">
        <div className="grid grid-cols-7 gap-1 text-center">
          {WEEKDAY_VN.map((w) => (
            <div key={w} className="text-[10.5px] font-semibold text-[#64748B] py-0.5">
              {w}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1">
          {calendarCells.map((cell) => {
            const pt = heatMap.get(cell.ymd)
            const hasActivity = Boolean(pt && (pt.primaryValue > 0 || pt.secondaryCount > 0))
            const rawIntensity = pt
              ? Math.max(pt.primaryValue / maxHeatValue, pt.secondaryCount > 0 ? 0.16 : 0)
              : 0
            const intensityPct = hasActivity ? Math.max(18, Math.min(100, Math.round(rawIntensity * 100))) : 0

            const isSelectedSingle = selectedDate === cell.ymd
            const previewRangeEnd = pendingRangeStart && hoveredDate ? hoveredDate : null
            const effStart =
              pendingRangeStart && previewRangeEnd
                ? pendingRangeStart <= previewRangeEnd
                  ? pendingRangeStart
                  : previewRangeEnd
                : startDate
            const effEnd =
              pendingRangeStart && previewRangeEnd
                ? pendingRangeStart <= previewRangeEnd
                  ? previewRangeEnd
                  : pendingRangeStart
                : endDate

            const isRangeEdge =
              !selectedDate &&
              mode === "range" &&
              (cell.ymd === effStart || cell.ymd === effEnd || cell.ymd === pendingRangeStart)
            const isInRange =
              !selectedDate && mode === "range" && cell.ymd >= effStart && cell.ymd <= effEnd
            const isToday = cell.ymd === todayYmd

            return (
              <button
                key={cell.ymd}
                type="button"
                onClick={() => handleCellClick(cell.ymd)}
                onPointerEnter={() => setHoveredDate(cell.ymd)}
                onPointerLeave={() => setHoveredDate((cur) => (cur === cell.ymd ? null : cur))}
                className={`relative h-[38px] rounded-[5px] border px-1 pt-1 pb-1.5 flex flex-col justify-between transition-all duration-120 ${
                  isSelectedSingle || isRangeEdge
                    ? "bg-[#1E56D9] text-white border-[#1E56D9] shadow-xs scale-[1.02]"
                    : isInRange
                      ? "bg-[#EFF4FF] text-[#0F172A] border-[#BFDBFE]"
                      : hasActivity
                        ? "bg-white text-[#0F172A] border-[#CBD5E1] hover:border-[#1E56D9]"
                        : "bg-white text-[#64748B] border-[#F1F5F9] hover:border-[#CBD5E1]"
                } ${!cell.inCurrentMonth ? "opacity-40" : ""}`}
              >
                <div className="w-full flex items-center justify-between leading-none">
                  <span
                    className={`font-mono tabular-nums text-[11px] ${
                      isSelectedSingle || isRangeEdge || hasActivity ? "font-bold" : "font-normal"
                    }`}
                  >
                    {cell.day}
                  </span>
                  {hasActivity && pt && (
                    <span
                      className={`font-mono text-[9px] leading-none px-1 py-0.5 rounded-[3px] ${
                        isSelectedSingle || isRangeEdge
                          ? "bg-white/22 text-white"
                          : "bg-[#EFF4FF] text-[#1E56D9]"
                      }`}
                    >
                      {pt.secondaryCount}
                    </span>
                  )}
                  {!hasActivity && isToday && (
                    <span className="w-1.5 h-1.5 rounded-full bg-[#0E856F]" title="Hôm nay" />
                  )}
                </div>

                {/* Daily Heat Intensity Micro-Bar */}
                <div
                  className={`w-full h-[3px] rounded-full overflow-hidden ${
                    isSelectedSingle || isRangeEdge ? "bg-white/25" : "bg-[#EEF2F7]"
                  }`}
                >
                  {hasActivity && (
                    <div
                      style={{ width: `${intensityPct}%` }}
                      className={`h-full rounded-full transition-all duration-200 ${
                        isSelectedSingle || isRangeEdge
                          ? "bg-white"
                          : intensityPct >= 65
                            ? "bg-[#1E56D9]"
                            : "bg-[#0E856F]"
                      }`}
                    />
                  )}
                </div>
              </button>
            )
          })}
        </div>
      </div>

      {/* Live Day Inspection / Selection Footer */}
      <div className="pt-2 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
        <div className="min-w-0">
          {pendingRangeStart ? (
            <span className="text-[#1E56D9] font-medium">
              Đã chọn ngày đầu <b>{formatYmdVn(pendingRangeStart)}</b> → bấm chọn ngày kết thúc…
            </span>
          ) : inspectedDate ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusBadge tone="cobalt">{formatYmdVn(inspectedDate)}</StatusBadge>
              <span className="font-mono text-[#334155] truncate">
                {inspectedPoint
                  ? inspectedPoint.tooltipLabel
                  : `0 phát sinh ${unitLabel} trong ngày này`}
              </span>
            </div>
          ) : (
            <span className="font-mono text-[#475569]">
              Kỳ đang xem: <b>{formatYmdVn(startDate)}</b> → <b>{formatYmdVn(endDate)}</b>
            </span>
          )}
        </div>

        {selectedDate && (
          <CobaltButton variant="ghost" size="sm" onClick={() => onSelectSingleDate(null)}>
            <RotateCcw className="w-3 h-3" />
            Bỏ lọc 1 ngày
          </CobaltButton>
        )}
      </div>
    </div>
  )
}
