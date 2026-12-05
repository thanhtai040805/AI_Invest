"use client"

import React from "react"
import { ArrowUpRight, Search, X } from "lucide-react"
import { FinancialCalendar } from "@/components/FinancialCalendar"
import { displayDate } from "@/lib/financial-date"
import { Link } from "@/lib/router"
import { fmtVnd, signedPctVi } from "@/lib/portfolio-analytics"
import type { ApiProblem } from "@/lib/api/client"
import type { ResearchThesisView } from "@/lib/research-analytics"
import type { WarRoomTone } from "@/lib/war-room-analytics"

export interface ResearchHistoryViewProps {
  items: ResearchThesisView[]
  total: number
  page: number
  pageSize: number
  dates: string[]
  highlightedDates: string[]
  loading: boolean
  error: ApiProblem | null
  ticker: string
  date: string
  includeSkipped: boolean
  hiddenSkippedOnPage: number
  onTickerChange: (val: string) => void
  onDateChange: (val: string) => void
  onToggleIncludeSkipped: () => void
  onResetFilters: () => void
  onPageChange: (page: number) => void
  onRetry: () => void
  onOpenLatestDossier: (ticker: string) => void
}

function toneBadgeClass(tone: WarRoomTone): string {
  if (tone === "gain") {
    return "bg-[var(--color-gain-soft)] text-[var(--color-gain)] border border-[var(--color-gain)]/20"
  }
  if (tone === "loss") {
    return "bg-[var(--color-loss-soft)] text-[var(--color-loss)] border border-[var(--color-loss)]/20"
  }
  if (tone === "warning") {
    return "bg-[#FEF6E7] text-[#854D0E] border border-[#854D0E]/20"
  }
  if (tone === "mineral") {
    return "bg-[var(--color-soft)] text-[var(--color-mineral)] border border-[var(--color-line)]"
  }
  return "bg-[var(--color-paper)] text-[var(--color-ink-2)] border border-[var(--color-line)]"
}

function fmtSavedTime(raw: string): string {
  if (!raw || !Number.isFinite(Date.parse(raw))) return "—"
  return new Date(raw).toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
}

export function ResearchHistoryView({
  items,
  total,
  page,
  pageSize,
  dates,
  highlightedDates,
  loading,
  error,
  ticker,
  date,
  includeSkipped,
  hiddenSkippedOnPage,
  onTickerChange,
  onDateChange,
  onToggleIncludeSkipped,
  onResetFilters,
  onPageChange,
  onRetry,
  onOpenLatestDossier,
}: ResearchHistoryViewProps) {
  const totalPages = Math.max(1, Math.ceil(total / Math.max(1, pageSize)))
  const quickThesisDates = highlightedDates.slice(0, 5)
  const hasFilters = Boolean(ticker || date)

  return (
    <div className="flex-1 flex flex-col bg-[var(--color-surface)] divide-y divide-[var(--color-line)]">
      {/* Unified Single-Row Frameless Filter Bar */}
      <div className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 bg-[var(--color-paper)]/45">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--color-muted)]" />
            <input
              type="text"
              aria-label="Lọc lịch sử theo mã cổ phiếu"
              placeholder="Lọc mã CP (VD: HPG)…"
              value={ticker}
              maxLength={16}
              onChange={(e) => onTickerChange(e.target.value.trim().toUpperCase())}
              className="h-7.5 w-40 rounded-[6px] border border-[var(--color-line)] bg-[var(--color-surface)] pl-8 pr-6 text-[12px] text-[var(--color-ink)] placeholder:text-[var(--color-muted)] focus:border-[var(--color-ink)] focus:outline-none"
            />
            {ticker && (
              <button
                type="button"
                onClick={() => onTickerChange("")}
                aria-label="Xóa lọc mã"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--color-muted)] hover:text-[var(--color-ink)]"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <FinancialCalendar
            label="Ngày phân tích luận điểm"
            allowAll
            availableOnly
            value={date}
            dates={dates}
            highlightedDates={highlightedDates}
            highlightLabel="Có luận điểm hoàn chỉnh"
            onChange={onDateChange}
          />

          <button
            type="button"
            aria-pressed={!includeSkipped}
            onClick={onToggleIncludeSkipped}
            className={`h-7.5 rounded-[6px] border px-2.5 text-[11.5px] font-medium transition-colors whitespace-nowrap ${
              !includeSkipped
                ? "border-[var(--color-ink)] bg-[var(--color-soft)] text-[var(--color-ink)]"
                : "border-[var(--color-line)] text-[var(--color-muted)] hover:text-[var(--color-ink)]"
            }`}
          >
            {includeSkipped ? "Đang hiện cả bản tạm bỏ qua" : "Chỉ hiện luận điểm hoàn chỉnh"}
          </button>

          {hasFilters && (
            <button
              type="button"
              onClick={onResetFilters}
              className="text-[11.5px] font-medium text-[var(--color-mineral)] hover:underline whitespace-nowrap"
            >
              Xóa lọc
            </button>
          )}
        </div>

        <span className="font-mono text-[11.5px] text-[var(--color-muted)] tabular-nums whitespace-nowrap">
          {loading ? "Đang cập nhật…" : `${total.toLocaleString("vi-VN")} bản lưu`}
        </span>
      </div>

      {/* Quick-Jump Thesis Dates Strip */}
      {quickThesisDates.length > 0 && (
        <div className="px-5 py-2 flex flex-wrap items-center gap-2 text-[11.5px] bg-[var(--color-surface)]">
          <span className="text-[var(--color-muted)]">Phiên có luận điểm gần nhất:</span>
          {quickThesisDates.map((d) => {
            const active = date === d
            return (
              <button
                key={d}
                type="button"
                aria-pressed={active}
                onClick={() => onDateChange(active ? "" : d)}
                className={`rounded-[5px] border px-2 py-0.5 font-mono text-[11px] transition-colors tabular-nums ${
                  active
                    ? "border-[var(--color-ink)] bg-[var(--color-ink)] text-[var(--color-paper)] font-semibold"
                    : "border-[var(--color-line)] text-[var(--color-ink-2)] hover:border-[var(--color-ink)]"
                }`}
              >
                {displayDate(d)}
              </button>
            )
          })}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="px-5 py-3 bg-[var(--color-loss-soft)] text-[12px] text-[var(--color-loss)] flex items-center justify-between gap-2"
        >
          <span>Không tải được lịch sử luận điểm: {error.message}</span>
          <button type="button" onClick={onRetry} className="font-semibold underline">
            Thử lại
          </button>
        </div>
      )}

      {/* Clean Expandable History Rows (ZERO Giant Empty Cards!) */}
      <div className={`flex-1 transition-opacity ${loading && items.length > 0 ? "opacity-60" : "opacity-100"}`}>
        {loading && items.length === 0 ? (
          <div className="px-5 py-12 text-center text-[12.5px] text-[var(--color-muted)]">
            Đang tải lịch sử bản lưu luận điểm…
          </div>
        ) : items.length === 0 ? (
          <div className="px-5 py-12 text-center max-w-[560px] mx-auto space-y-2.5">
            <p className="text-[13px] font-medium text-[var(--color-ink)]">
              {hiddenSkippedOnPage > 0
                ? `Trang này có ${hiddenSkippedOnPage} bản ghi 'Tạm bỏ qua' (thiếu dữ liệu định giá) đang được ẩn.`
                : date
                  ? `Không có luận điểm hoàn chỉnh nào trong ngày ${displayDate(date)}.`
                  : "Không có bản lưu nào khớp bộ lọc hiện tại."}
            </p>
            <p className="text-[12px] text-[var(--color-muted)]">
              {hiddenSkippedOnPage > 0
                ? "Chọn nhanh một phiên có luận điểm ở thanh phía trên (VD: 13/11/2026) hoặc bật xem các bản tạm bỏ qua."
                : "Thử chọn một phiên có chấm xanh trong lịch hoặc xóa bộ lọc."}
            </p>
            <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
              {quickThesisDates[0] && date !== quickThesisDates[0] && (
                <button
                  type="button"
                  onClick={() => onDateChange(quickThesisDates[0])}
                  className="h-8 rounded-[6px] bg-[var(--color-ink)] px-3.5 text-[12px] font-semibold text-[var(--color-paper)] hover:opacity-90"
                >
                  Xem phiên {displayDate(quickThesisDates[0])} →
                </button>
              )}
              {hiddenSkippedOnPage > 0 && (
                <button
                  type="button"
                  onClick={onToggleIncludeSkipped}
                  className="h-8 rounded-[6px] border border-[var(--color-line)] px-3 text-[12px] font-medium text-[var(--color-ink-2)] hover:border-[var(--color-ink)]"
                >
                  Hiện {hiddenSkippedOnPage} bản tạm bỏ qua
                </button>
              )}
              {hasFilters && (
                <button
                  type="button"
                  onClick={onResetFilters}
                  className="h-8 rounded-[6px] border border-[var(--color-line)] px-3 text-[12px] font-medium text-[var(--color-ink-2)] hover:border-[var(--color-ink)]"
                >
                  Xem tất cả
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="divide-y divide-[var(--color-line)]/70">
            {items.map((item, idx) => (
              <details
                key={item.key}
                className={`${idx >= 10 ? "cv-log " : ""}group px-5 py-3 open:bg-[var(--color-paper)]/45 transition-colors`}
              >
                <summary className="cursor-pointer list-none focus-visible:outline-2 focus-visible:outline-[var(--color-mineral)] rounded">
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <span className="font-mono text-[14px] font-bold text-[var(--color-ink)]">
                      {item.ticker}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-[4px] px-1.5 py-0.5 text-[10.5px] font-medium whitespace-nowrap ${toneBadgeClass(item.statusTone)}`}
                    >
                      {item.statusLabel}
                    </span>
                    {!item.isSkipped && (
                      <span className="rounded-[4px] bg-[var(--color-paper)] px-1.5 py-0.5 text-[10.5px] text-[var(--color-ink-2)] whitespace-nowrap">
                        {item.catalystLabel}
                      </span>
                    )}
                    <span className="font-mono text-[11px] text-[var(--color-muted)] tabular-nums whitespace-nowrap">
                      {item.analysisDate ? `Phiên ${displayDate(item.analysisDate)}` : "—"}
                      {item.isReplay === true ? " · Mô phỏng" : item.isReplay === false ? " · Thực tế" : ""}
                    </span>

                    <div className="ml-auto flex items-center gap-3 whitespace-nowrap">
                      {item.isRejected ? (
                        <span className="font-mono text-[11.5px] font-medium text-[var(--color-loss)] tabular-nums">
                          {item.avoidedLossPct !== null
                            ? `AI chặn · Né ${signedPctVi(item.avoidedLossPct, 1)}`
                            : "Không khuyến nghị mua"}
                        </span>
                      ) : item.targetBaseVnd !== null && !item.isSkipped ? (
                        <span className="font-mono text-[11.5px] text-[var(--color-ink-2)] tabular-nums">
                          Mục tiêu{" "}
                          <strong className="font-semibold text-[var(--color-gain)]">
                            {fmtVnd(item.targetBaseVnd)}
                          </strong>
                          {item.targetBullVnd !== null ? ` – ${fmtVnd(item.targetBullVnd)}` : ""}
                        </span>
                      ) : null}
                      <span className="text-[11.5px] font-medium text-[var(--color-mineral)] group-open:hidden">
                        Đọc chi tiết ↓
                      </span>
                      <span className="hidden text-[11.5px] font-medium text-[var(--color-mineral)] group-open:inline">
                        Thu gọn ↑
                      </span>
                    </div>
                  </div>

                  <p className="mt-1 line-clamp-1 max-w-[105ch] text-[12px] text-[var(--color-ink-2)]">
                    {item.isSkipped
                      ? item.skipReason
                      : item.catalystSummary || item.whyNow || item.whyStock || "Bản lưu luận điểm cổ phiếu."}
                  </p>
                </summary>

                <div className="mt-3 pt-3 border-t border-[var(--color-line)]/80 space-y-3 text-[12px]">
                  {item.isSkipped ? (
                    <p className="text-[var(--color-ink-2)] leading-relaxed">{item.skipReason}</p>
                  ) : (
                    <>
                      {item.isRejected && (
                        <div className="rounded-[5px] border-l-[3px] border-l-[var(--color-loss)] bg-[var(--color-loss-soft)]/50 px-3 py-2 text-[var(--color-ink)]">
                          <span className="font-semibold text-[var(--color-loss)]">
                            Bị từ chối sau phản biện:{" "}
                          </span>
                          {item.lifecycleHeadline}
                        </div>
                      )}
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div>
                          <div className="text-[11px] font-semibold text-[var(--color-ink)]">Động lực tăng giá</div>
                          <p className="mt-1 leading-relaxed text-[var(--color-ink-2)]">
                            {item.catalystSummary || "—"}
                          </p>
                        </div>
                        <div>
                          <div className="text-[11px] font-semibold text-[var(--color-ink)]">Tại sao thời điểm này?</div>
                          <p className="mt-1 leading-relaxed text-[var(--color-ink-2)]">
                            {item.whyNow || item.whyStock || "—"}
                          </p>
                        </div>
                        <div>
                          <div className="text-[11px] font-semibold text-[var(--color-ink)]">
                            {item.isRejected && item.holes.length > 0
                              ? "Lỗ hổng phản biện phát hiện"
                              : "Điều kiện hủy luận điểm"}
                          </div>
                          {(item.isRejected && item.holes.length > 0 ? item.holes : item.invalidations).length >
                          0 ? (
                            <ul className="mt-1 space-y-1 text-[var(--color-ink-2)]">
                              {(item.isRejected && item.holes.length > 0
                                ? item.holes
                                : item.invalidations
                              )
                                .slice(0, 3)
                                .map((inv, idx) => (
                                  <li key={idx}>• {inv}</li>
                                ))}
                            </ul>
                          ) : (
                            <p className="mt-1 text-[var(--color-muted)]">—</p>
                          )}
                        </div>
                      </div>
                    </>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--color-line)]/50 text-[11px] text-[var(--color-muted)] font-mono">
                    <span>
                      Mã hồ sơ {item.shortRef}
                      {item.historyId ? ` · Bản lưu #${item.historyId}` : ""} · Ghi nhận {fmtSavedTime(item.generatedAt)}
                    </span>
                    <div className="flex items-center gap-3 font-sans text-[11.5px]">
                      <button
                        type="button"
                        onClick={() => onOpenLatestDossier(item.ticker)}
                        className="font-medium text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:underline"
                      >
                        Hồ sơ sống hiện tại →
                      </button>
                      <Link
                        to={item.warRoomHref}
                        className="font-medium text-[var(--color-mineral)] hover:underline"
                      >
                        Mở phiên trên War Room →
                      </Link>
                      <Link
                        to={item.stockHref}
                        className="inline-flex items-center gap-0.5 font-medium text-[var(--color-ink)] hover:underline"
                      >
                        <span>Biểu đồ</span>
                        <ArrowUpRight className="h-3 w-3" />
                      </Link>
                    </div>
                  </div>
                </div>
              </details>
            ))}
          </div>
        )}
      </div>

      {/* Pagination Footer */}
      {total > 0 && (
        <div className="px-5 py-2.5 flex items-center justify-between gap-3 text-[12px]">
          <button
            type="button"
            disabled={loading || page <= 1}
            onClick={() => onPageChange(page - 1)}
            className="h-7.5 rounded-[6px] border border-[var(--color-line)] px-3 font-medium text-[var(--color-ink-2)] hover:border-[var(--color-ink)] hover:text-[var(--color-ink)] disabled:opacity-40 transition-colors"
          >
            ← Trang trước
          </button>
          <span className="font-mono text-[11.5px] text-[var(--color-muted)] tabular-nums">
            Trang {page} / {totalPages}
          </span>
          <button
            type="button"
            disabled={loading || page >= totalPages}
            onClick={() => onPageChange(page + 1)}
            className="h-7.5 rounded-[6px] border border-[var(--color-line)] px-3 font-medium text-[var(--color-ink-2)] hover:border-[var(--color-ink)] hover:text-[var(--color-ink)] disabled:opacity-40 transition-colors"
          >
            Trang sau →
          </button>
        </div>
      )}
    </div>
  )
}
