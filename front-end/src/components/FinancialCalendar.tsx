"use client"

import { useEffect, useId, useRef, useState } from "react"
import { displayDate, validDate, vietnamDate } from "@/lib/financial-date"

export function FinancialCalendar({
  value,
  onChange,
  dates = [],
  highlightedDates = [],
  highlightLabel = "Phiên có khuyến nghị cổ phiếu",
  label = "Chọn ngày",
  allowAll = false,
  availableOnly = false,
}: {
  value: string
  onChange: (date: string) => void
  dates?: string[]
  highlightedDates?: string[]
  highlightLabel?: string
  label?: string
  allowAll?: boolean
  availableOnly?: boolean
}) {
  const id = useId()
  const popup = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const today = vietnamDate()
  const maxYear = Number(today.slice(0, 4))
  const dataDates = dates.filter((date) => validDate(date) && date <= today)
  const [open, setOpen] = useState(false)
  const [month, setMonth] = useState((value || dataDates[0] || today).slice(0, 7))
  const [yearDraft, setYearDraft] = useState((value || dataDates[0] || today).slice(0, 4))
  const [draft, setDraft] = useState("")
  const [error, setError] = useState("")

  const [year, mon] = month.split("-").map(Number)
  const offset = (new Date(Date.UTC(year, mon - 1, 1)).getUTCDay() + 6) % 7
  const count = new Date(Date.UTC(year, mon, 0)).getUTCDate()
  const available = new Set(dataDates)
  const highlighted = new Set(highlightedDates.filter((date) => validDate(date) && date <= today))

  // Keep open state synced with native popover toggle + manage initial focus & focus trap
  useEffect(() => {
    const el = popup.current
    if (!el) return
    const onToggle = (e: Event) => {
      const nextOpen = (e as ToggleEvent).newState === "open"
      setOpen(nextOpen)
      if (nextOpen) {
        inputRef.current?.focus()
      } else {
        triggerRef.current?.focus()
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !el.matches(":popover-open")) return
      const focusables = el.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
      if (focusables.length === 0) return
      const first = focusables[0]
      const last = focusables[focusables.length - 1]
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    el.addEventListener("toggle", onToggle)
    el.addEventListener("keydown", onKeyDown)
    return () => {
      el.removeEventListener("toggle", onToggle)
      el.removeEventListener("keydown", onKeyDown)
    }
  }, [])

  function select(date: string) {
    if (date && availableOnly && date !== today && !available.has(date)) {
      setError(
        dataDates[0]
          ? `Ngày này chưa có bản lưu. Phiên gần nhất: ${displayDate(dataDates[0])}.`
          : "Chưa có ngày nào có bản lưu cho bộ lọc này."
      )
      return
    }
    onChange(date)
    popup.current?.hidePopover()
  }

  function move(delta: number) {
    const nextMonth = new Date(Date.UTC(year, mon - 1 + delta, 1)).toISOString().slice(0, 7)
    setMonth(nextMonth)
    setYearDraft(nextMonth.slice(0, 4))
  }

  function commitYearDraft() {
    const y = Number(yearDraft)
    if (Number.isInteger(y) && y >= 1900 && y <= maxYear) {
      setMonth(`${y}-${String(mon).padStart(2, "0")}`)
    } else {
      setYearDraft(String(year))
    }
  }

  return (
    <div className="inline-flex">
      <button
        ref={triggerRef}
        type="button"
        popoverTarget={id}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          const initialMonth = (value || dataDates[0] || today).slice(0, 7)
          setMonth(initialMonth)
          setYearDraft(initialMonth.slice(0, 4))
          setDraft(value ? displayDate(value) : "")
          setError("")
        }}
        className="inline-flex h-7.5 items-center gap-1.5 rounded-[6px] border border-[var(--color-line)] bg-[var(--color-surface)] px-2.5 text-[12px] font-medium text-[var(--color-ink)] hover:border-[var(--color-ink)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--color-mineral)]"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          aria-hidden="true"
          className="text-[var(--color-muted)]"
        >
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <path d="M16 3v4M8 3v4M3 11h18" />
        </svg>
        <span className="font-mono tabular-nums whitespace-nowrap">
          {value ? displayDate(value) : allowAll ? "Tất cả ngày" : "Chọn ngày"}
        </span>
        <span className="text-[var(--color-muted)]">▾</span>
      </button>

      <div
        id={id}
        ref={popup}
        popover="auto"
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className="fixed inset-0 m-auto w-[328px] max-w-[calc(100vw-24px)] whitespace-normal rounded-[10px] border border-[var(--color-line-strong)] bg-[var(--color-surface)] p-4 text-[var(--color-ink)] shadow-[0_16px_64px_rgba(24,32,29,.18)] backdrop:bg-black/25"
      >
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[13px] font-semibold">{label}</div>
            <div className="text-[10.5px] text-[var(--color-muted)]">VIỆT NAM · UTC+7</div>
          </div>
          <button
            type="button"
            aria-label="Đóng lịch"
            onClick={() => popup.current?.hidePopover()}
            className="inline-flex h-7 w-7 items-center justify-center rounded-[5px] text-[var(--color-muted)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)]"
          >
            ×
          </button>
        </div>

        <form
          className="mt-3"
          onSubmit={(e) => {
            e.preventDefault()
            // Accept both d/m/yyyy and dd/mm/yyyy
            const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(draft.trim())
            const date = match
              ? `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`
              : ""
            if (!validDate(date) || date > today) {
              setError("Nhập ngày theo dạng dd/mm/yyyy (VD: 17/09/2026), không vượt hôm nay.")
              return
            }
            select(date)
          }}
        >
          <div className="flex gap-2">
            <input
              ref={inputRef}
              aria-label="Nhập ngày cụ thể (dd/mm/yyyy)"
              placeholder="dd/mm/yyyy"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value)
                if (error) setError("")
              }}
              className="min-w-0 flex-1 rounded-[6px] border border-[var(--color-line)] bg-[var(--color-paper)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--color-ink)] focus:border-[var(--color-ink)] focus:bg-[var(--color-surface)] focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-[6px] bg-[var(--color-ink)] px-3 text-[12px] font-semibold text-[var(--color-paper)] hover:opacity-90"
            >
              Chọn
            </button>
          </div>
          {error && (
            <p role="alert" className="mt-1.5 text-[11px] text-[var(--color-loss)]">
              {error}
            </p>
          )}
        </form>

        <div className="my-3 flex items-center justify-between">
          <button
            type="button"
            aria-label="Tháng trước"
            onClick={() => move(-1)}
            className="inline-flex h-7 w-7 items-center justify-center rounded-[5px] hover:bg-[var(--color-soft)]"
          >
            ‹
          </button>
          <div className="flex items-center gap-1.5">
            <select
              aria-label="Tháng"
              value={mon}
              onChange={(e) => setMonth(`${year}-${e.target.value.padStart(2, "0")}`)}
              className="rounded-[5px] border border-[var(--color-line)] bg-[var(--color-surface)] px-1.5 py-1 text-[12px]"
            >
              {Array.from({ length: 12 }, (_, i) => (
                <option key={i} value={i + 1}>
                  Tháng {i + 1}
                </option>
              ))}
            </select>
            <input
              aria-label="Năm"
              type="text"
              inputMode="numeric"
              maxLength={4}
              value={yearDraft}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, "").slice(0, 4)
                setYearDraft(digits)
                if (digits.length === 4) {
                  const y = Number(digits)
                  if (y >= 1900 && y <= maxYear) {
                    setMonth(`${y}-${String(mon).padStart(2, "0")}`)
                  }
                }
              }}
              onBlur={commitYearDraft}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return
                  commitYearDraft()
                }
              }}
              className="w-14 rounded-[5px] border border-[var(--color-line)] bg-[var(--color-surface)] px-1.5 py-1 text-center font-mono text-[12px]"
            />
          </div>
          <button
            type="button"
            aria-label="Tháng sau"
            disabled={month >= today.slice(0, 7)}
            onClick={() => move(1)}
            className="inline-flex h-7 w-7 items-center justify-center rounded-[5px] hover:bg-[var(--color-soft)] disabled:opacity-30"
          >
            ›
          </button>
        </div>

        <div role="grid" aria-label={`Lịch tháng ${mon}/${year}`} className="grid grid-cols-7 gap-1 text-center">
          {["T2", "T3", "T4", "T5", "T6", "T7", "CN"].map((d, i) => (
            <span
              key={d}
              className={`py-1 text-[10.5px] font-medium ${
                i > 4 ? "text-[var(--color-muted)]" : "text-[var(--color-ink-2)]"
              }`}
            >
              {d}
            </span>
          ))}
          {Array.from({ length: offset }, (_, i) => (
            <span key={`blank-${i}`} />
          ))}
          {Array.from({ length: count }, (_, i) => {
            const date = `${month}-${String(i + 1).padStart(2, "0")}`
            const weekend = (offset + i) % 7 > 4
            const hasData = available.has(date)
            const isHighlighted = highlighted.has(date)
            const disabled = date > today || (availableOnly && date !== today && !hasData)
            return (
              <button
                key={date}
                type="button"
                disabled={disabled}
                aria-pressed={date === value}
                aria-label={`${displayDate(date)}${isHighlighted ? `, ${highlightLabel.toLowerCase()}` : hasData ? ", có dữ liệu" : availableOnly ? ", chưa có bản lưu" : ""}${weekend ? ", cuối tuần" : ""}`}
                onClick={() => select(date)}
                className={`relative h-8.5 rounded-[5px] font-mono text-[12px] disabled:opacity-25 focus-visible:outline-2 focus-visible:outline-[var(--color-mineral)] ${
                  date === value
                    ? "bg-[var(--color-ink)] text-[var(--color-paper)] font-semibold"
                    : weekend
                      ? "bg-[var(--color-paper)] text-[var(--color-muted)] hover:bg-[var(--color-soft)]"
                      : "hover:bg-[var(--color-soft)]"
                } ${date === today ? "ring-1 ring-inset ring-[var(--color-mineral)]" : ""}`}
              >
                {i + 1}
                {isHighlighted ? (
                  <span
                    className={`absolute bottom-1 left-1/2 h-1.5 w-1.5 -translate-x-1/2 rounded-full ${
                      date === value ? "bg-[var(--color-paper)]" : "bg-[var(--color-gain)]"
                    }`}
                  />
                ) : hasData ? (
                  <span
                    className={`absolute bottom-1 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full ${
                      date === value ? "bg-[var(--color-paper)]" : "bg-[var(--color-line-strong)]"
                    }`}
                  />
                ) : null}
              </button>
            )
          })}
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5 border-t border-[var(--color-line)] pt-3 text-[11px]">
          {allowAll && (
            <button
              type="button"
              onClick={() => select("")}
              className="rounded-[5px] border border-[var(--color-line)] px-2 py-1 hover:border-[var(--color-ink)]"
            >
              Tất cả ngày
            </button>
          )}
          <button
            type="button"
            onClick={() => select(today)}
            className="rounded-[5px] border border-[var(--color-line)] px-2 py-1 hover:border-[var(--color-ink)]"
          >
            Hôm nay
          </button>
          {dataDates[0] && (
            <button
              type="button"
              onClick={() => select(dataDates[0])}
              className="rounded-[5px] border border-[var(--color-line)] px-2 py-1 font-medium text-[var(--color-ink)] hover:border-[var(--color-ink)]"
            >
              Phiên mới nhất ({displayDate(dataDates[0]).slice(0, 5)})
            </button>
          )}
        </div>

        <p className="mt-2.5 text-[10.5px] leading-relaxed text-[var(--color-muted)]">
          {highlighted.size > 0 ? (
            <>
              <span className="text-[var(--color-gain)]">●</span> {highlightLabel} · ● Phiên quét / giám sát · Nền xám: cuối tuần.
            </>
          ) : (
            "● Phiên có dữ liệu phân tích · Nền xám: cuối tuần."
          )}
        </p>
      </div>
    </div>
  )
}
