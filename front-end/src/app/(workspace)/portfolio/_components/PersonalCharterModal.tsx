"use client"

import React, { useEffect, useRef, useState } from "react"
import { X } from "lucide-react"
import { formatShortSectorName } from "@/lib/sector-weights"
import {
  CHARTER_SECTOR_GROUPS,
  DEFAULT_CHARTER,
  type PersonalCharter,
} from "@/lib/portfolio-analytics"

export interface PersonalCharterModalProps {
  isOpen: boolean
  charter: PersonalCharter
  onSave: (next: PersonalCharter) => void
  onClose: () => void
}

export function PersonalCharterModal({
  isOpen,
  charter,
  onSave,
  onClose,
}: PersonalCharterModalProps) {
  const [draft, setDraft] = useState<PersonalCharter>(charter)
  const dialogRef = useRef<HTMLDivElement>(null)
  const closeBtnRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!isOpen) return
    const prevFocused = document.activeElement as HTMLElement | null
    closeBtnRef.current?.focus()

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        onClose()
        return
      }
      if (e.key === "Tab" && dialogRef.current) {
        const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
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
    }

    window.addEventListener("keydown", onKeyDown)
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      prevFocused?.focus?.()
    }
  }, [isOpen, onClose])

  if (!isOpen) return null

  const toggleSector = (code: string) => {
    setDraft((prev) => {
      const exists = prev.favoriteSectors.includes(code)
      if (exists) {
        return {
          ...prev,
          favoriteSectors: prev.favoriteSectors.filter((s) => s !== code),
        }
      }
      if (prev.favoriteSectors.length >= 3) {
        return {
          ...prev,
          favoriteSectors: [...prev.favoriteSectors.slice(1), code],
        }
      }
      return {
        ...prev,
        favoriteSectors: [...prev.favoriteSectors, code],
      }
    })
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="charter-modal-title"
        className="w-full max-w-[500px] overflow-hidden rounded-[10px] border border-[var(--color-line-strong)] bg-[var(--color-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--color-line)] px-5 py-4">
          <div>
            <h2 id="charter-modal-title" className="text-[15px] font-semibold text-[var(--color-ink)]">
              Kỷ luật quản trị rủi ro
            </h2>
            <p className="mt-0.5 text-[12px] text-[var(--color-muted)]">
              Ngưỡng kiểm soát tỷ trọng và cắt lỗ sẽ tự động đối chiếu trên danh mục đang giữ và hiệu suất đã chốt.
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại kỷ luật rủi ro"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] text-[var(--color-muted)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)] transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-[12px]">
          {/* 1. Target Horizon */}
          <fieldset>
            <legend className="font-medium text-[var(--color-ink)]">
              Chu kỳ nắm giữ mục tiêu
            </legend>
            <div className="mt-1.5 grid grid-cols-3 gap-2">
              {(
                [
                  { id: "T_PLUS" as const, title: "Ngắn hạn T+", sub: "3–7 ngày" },
                  { id: "SWING" as const, title: "Swing", sub: "1–4 tuần" },
                  { id: "POSITION" as const, title: "Theo xu hướng", sub: "> 1 tháng" },
                ] as const
              ).map((opt) => {
                const active = draft.styleTarget === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setDraft((prev) => ({ ...prev, styleTarget: opt.id }))}
                    className={`rounded-[6px] border px-3 py-2 text-left transition-colors ${
                      active
                        ? "border-[var(--color-ink)] bg-[var(--color-soft)] text-[var(--color-ink)]"
                        : "border-[var(--color-line)] bg-[var(--color-surface)] text-[var(--color-ink-2)] hover:border-[var(--color-line-strong)]"
                    }`}
                  >
                    <div className="font-semibold">{opt.title}</div>
                    <div className="mt-0.5 text-[11px] text-[var(--color-muted)]">{opt.sub}</div>
                  </button>
                )
              })}
            </div>
          </fieldset>

          {/* 2. Risk Limits */}
          <div className="grid grid-cols-2 gap-3">
            <fieldset>
              <legend className="font-medium text-[var(--color-ink)]">
                Tỷ trọng tối đa / mã
              </legend>
              <div className="mt-1.5 grid grid-cols-4 gap-1 font-mono">
                {[10, 15, 20, 25].map((pct) => {
                  const active = draft.maxPosWeightPct === pct
                  return (
                    <button
                      key={pct}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setDraft((prev) => ({ ...prev, maxPosWeightPct: pct }))}
                      className={`h-8 rounded-[5px] border text-[11.5px] font-semibold transition-colors ${
                        active
                          ? "border-[var(--color-ink)] bg-[var(--color-soft)] text-[var(--color-ink)]"
                          : "border-[var(--color-line)] text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                      }`}
                    >
                      {pct}%
                    </button>
                  )
                })}
              </div>
            </fieldset>

            <fieldset>
              <legend className="font-medium text-[var(--color-ink)]">
                Ngưỡng cắt lỗ tối đa
              </legend>
              <div className="mt-1.5 grid grid-cols-4 gap-1 font-mono">
                {[3, 5, 7, 10].map((pct) => {
                  const active = draft.maxStopLossPct === pct
                  return (
                    <button
                      key={pct}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setDraft((prev) => ({ ...prev, maxStopLossPct: pct }))}
                      className={`h-8 rounded-[5px] border text-[11.5px] font-semibold transition-colors ${
                        active
                          ? "border-[var(--color-loss)] bg-[var(--color-loss-soft)] text-[var(--color-loss)]"
                          : "border-[var(--color-line)] text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                      }`}
                    >
                      −{pct}%
                    </button>
                  )
                })}
              </div>
            </fieldset>
          </div>

          {/* 3. Grouped Priority Sectors (<= 4 per group per Working Memory rule) */}
          <fieldset>
            <div className="flex items-center justify-between">
              <legend className="font-medium text-[var(--color-ink)]">
                Nhóm ngành trọng tâm (tối đa 3)
              </legend>
              <span className="font-mono text-[11px] text-[var(--color-muted)]">
                {draft.favoriteSectors.length}/3
              </span>
            </div>
            <div className="mt-2 space-y-2.5">
              {CHARTER_SECTOR_GROUPS.map((grp) => (
                <div key={grp.group}>
                  <div className="text-[11px] text-[var(--color-muted)]">{grp.group}</div>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {grp.codes.map((code) => {
                      const active = draft.favoriteSectors.includes(code)
                      return (
                        <button
                          key={code}
                          type="button"
                          aria-pressed={active}
                          onClick={() => toggleSector(code)}
                          className={`rounded-[5px] border px-2.5 py-1 text-[11.5px] transition-colors ${
                            active
                              ? "border-[var(--color-gain)] bg-[var(--color-gain-soft)] font-semibold text-[var(--color-gain)]"
                              : "border-[var(--color-line)] text-[var(--color-ink-2)] hover:border-[var(--color-line-strong)]"
                          }`}
                        >
                          {formatShortSectorName(code)}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          </fieldset>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-[var(--color-line)] px-5 py-3">
          <div className="flex items-center gap-3 text-[11px] text-[var(--color-muted)]">
            <button
              type="button"
              onClick={() => setDraft(DEFAULT_CHARTER)}
              className="hover:text-[var(--color-ink)] hover:underline"
            >
              Mặc định
            </button>
            <span>· Lưu trên trình duyệt này</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-[6px] px-3 text-[12px] font-medium text-[var(--color-muted)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)] transition-colors"
            >
              Hủy
            </button>
            <button
              type="button"
              onClick={() => {
                onSave(draft)
                onClose()
              }}
              className="h-8 rounded-[6px] bg-[var(--color-ink)] px-3.5 text-[12px] font-semibold text-[var(--color-paper)] hover:opacity-90 transition-opacity"
            >
              Lưu kỷ luật
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
