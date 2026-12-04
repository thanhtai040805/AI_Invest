"use client"

import React, { useEffect, useState } from "react"
import { TvIcon } from "../icons/tv-icons"
import type { TvDateRange, TvScaleMode, TvTradingOverlay } from "../types"

export interface BottomToolbarProps {
  activeRange: TvDateRange | null
  scaleMode: TvScaleMode
  autoScale: boolean
  isDark?: boolean
  trading?: TvTradingOverlay
  onSelectDateRange: (range: TvDateRange) => void
  onToggleScaleMode: (mode: TvScaleMode) => void
  onToggleAutoScale: () => void
  onGoToLatest: () => void
}

const DATE_RANGES: { id: TvDateRange; label: string; title: string }[] = [
  { id: "1D", label: "1D", title: "1 Ngày giao dịch" },
  { id: "5D", label: "5D", title: "5 Ngày giao dịch" },
  { id: "1M", label: "1M", title: "1 Tháng" },
  { id: "3M", label: "3M", title: "3 Tháng" },
  { id: "6M", label: "6M", title: "6 Tháng" },
  { id: "YTD", label: "YTD", title: "Từ đầu năm đến nay (Year to Date)" },
  { id: "1Y", label: "1Y", title: "1 Năm" },
  { id: "5Y", label: "5Y", title: "5 Năm" },
  { id: "ALL", label: "Tất cả", title: "Toàn bộ lịch sử dữ liệu" },
]

export const BottomToolbar: React.FC<BottomToolbarProps> = ({
  activeRange,
  scaleMode,
  autoScale,
  onSelectDateRange,
  onToggleScaleMode,
  onToggleAutoScale,
  onGoToLatest,
}) => {
  const [vnClock, setVnClock] = useState<string>("--:--:-- (UTC+7)")

  useEffect(() => {
    const updateClock = () => {
      try {
        const now = new Date()
        const timeStr = new Intl.DateTimeFormat("vi-VN", {
          timeZone: "Asia/Ho_Chi_Minh",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        }).format(now)
        setVnClock(`${timeStr} (UTC+7)`)
      } catch {
        setVnClock("UTC+7")
      }
    }
    updateClock()
    const timer = window.setInterval(updateClock, 1000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <div
      data-name="date-ranges-tabs"
      className="h-[30px] px-2.5 border-t border-[var(--color-line)] bg-[var(--color-surface)] text-[var(--color-muted)] flex flex-nowrap items-center justify-between gap-2 text-[11px] select-none shrink-0"
    >
      {/* Left: Quick Date Ranges + Go to Latest */}
      <div className="flex flex-nowrap items-center gap-0.5 overflow-x-auto no-scrollbar min-w-0">
        {DATE_RANGES.map((r) => {
          const isActive = activeRange === r.id
          return (
            <button
              key={r.id}
              type="button"
              onClick={() => onSelectDateRange(r.id)}
              title={r.title}
              className={`h-6 px-2 rounded-[5px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                isActive
                  ? "bg-[var(--color-ink)] text-[var(--color-paper)] font-semibold"
                  : "hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)]"
              }`}
            >
              {r.label}
            </button>
          )
        })}

        <div className="w-px h-3.5 bg-[var(--color-line)] mx-1 shrink-0" />

        <button
          type="button"
          onClick={onGoToLatest}
          title="Di chuyển tới thanh nến mới nhất"
          className="h-6 px-1.5 rounded-[5px] flex items-center gap-1 hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)] whitespace-nowrap shrink-0 transition-colors"
        >
          <TvIcon name="control-bar-back-to-realtime" size={14} />
          <span className="hidden md:inline text-[10.5px]">Hiện tại</span>
        </button>
      </div>

      {/* Right: Timezone Clock + Scale Mode (% / log / auto) */}
      <div className="flex flex-nowrap items-center gap-1 shrink-0">
        <span className="hidden sm:inline font-mono text-[10.5px] tabular-nums text-[var(--color-muted)] px-1.5 whitespace-nowrap">
          {vnClock}
        </span>

        <div className="w-px h-3.5 bg-[var(--color-line)] mx-0.5" />

        <button
          type="button"
          onClick={() =>
            onToggleScaleMode(scaleMode === "percentage" ? "normal" : "percentage")
          }
          title="Thang giá phần trăm (% thay đổi so với đầu khung nhìn)"
          className={`h-6 px-1.5 rounded-[5px] font-mono text-[11px] font-semibold transition-colors ${
            scaleMode === "percentage"
              ? "bg-[var(--color-ink)] text-[var(--color-paper)]"
              : "hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)]"
          }`}
        >
          %
        </button>

        <button
          type="button"
          onClick={() =>
            onToggleScaleMode(scaleMode === "logarithmic" ? "normal" : "logarithmic")
          }
          title="Thang giá Logarit"
          className={`h-6 px-1.5 rounded-[5px] font-mono text-[11px] font-semibold transition-colors ${
            scaleMode === "logarithmic"
              ? "bg-[var(--color-ink)] text-[var(--color-paper)]"
              : "hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)]"
          }`}
        >
          log
        </button>

        <button
          type="button"
          onClick={onToggleAutoScale}
          title="Tự động co giãn trục giá khớp với dữ liệu trên màn hình"
          className={`h-6 px-2 rounded-[5px] text-[11px] font-semibold transition-colors whitespace-nowrap ${
            autoScale
              ? "bg-[var(--color-mineral)]/12 text-[var(--color-mineral)]"
              : "hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)]"
          }`}
        >
          Tự động
        </button>
      </div>
    </div>
  )
}
