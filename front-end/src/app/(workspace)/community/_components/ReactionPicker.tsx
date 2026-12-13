"use client"

import { useEffect, useRef, useState } from "react"
import { ChevronDown, Heart } from "lucide-react"
import type { PostReactionSummary, PostReactionType } from "@/lib/api"
import { POST_REACTION_LIST, POST_REACTION_MAP } from "./mediaClientUtils"

/**
 * Facebook-inspired multi-reaction control:
 * - Single click toggles ❤️ Thích (or removes current active reaction)
 * - Hover (desktop) OR clicking the subtle chevron trigger (touch/keyboard accessible per Modern Web Guidance)
 *   reveals the floating 5-reaction tray.
 */
export function ReactionPicker({
  myReaction,
  summary,
  disabled = false,
  onReact,
}: {
  myReaction: PostReactionType | null
  summary: PostReactionSummary
  disabled?: boolean
  onReact: (type: PostReactionType) => void
}) {
  const [trayOpen, setTrayOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const closeTimerRef = useRef<number | null>(null)

  const clearTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }

  const openTray = () => {
    clearTimer()
    setTrayOpen(true)
  }

  const scheduleClose = () => {
    clearTimer()
    closeTimerRef.current = window.setTimeout(() => setTrayOpen(false), 180)
  }

  useEffect(() => {
    if (!trayOpen) return
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setTrayOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setTrayOpen(false)
    }
    document.addEventListener("mousedown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("mousedown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [trayOpen])

  useEffect(() => () => clearTimer(), [])

  const activeMeta = myReaction ? POST_REACTION_MAP[myReaction] : null
  const primaryActionType: PostReactionType = myReaction ?? "LIKE"

  const handleSelect = (type: PostReactionType) => {
    setTrayOpen(false)
    onReact(type)
  }

  return (
    <div
      ref={containerRef}
      className="relative inline-flex items-center"
      onMouseEnter={openTray}
      onMouseLeave={scheduleClose}
    >
      <div className="inline-flex items-center rounded-full">
        <button
          type="button"
          disabled={disabled}
          onClick={() => handleSelect(primaryActionType)}
          className={`inline-flex items-center gap-1.5 rounded-l-full px-2.5 py-1.5 text-[12.5px] font-medium transition-colors active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-mineral cursor-pointer disabled:opacity-50 ${
            activeMeta
              ? `${activeMeta.activeClass} bg-soft/80`
              : "text-secondary hover:bg-soft/70 hover:text-ink"
          }`}
          aria-pressed={Boolean(myReaction)}
        >
          {activeMeta ? (
            <span className="text-[14px] leading-none" aria-hidden>
              {activeMeta.emoji}
            </span>
          ) : (
            <Heart className="h-[15px] w-[15px]" aria-hidden />
          )}
          <span>{activeMeta ? activeMeta.label : "Thích"}</span>
          {summary.total > 0 && (
            <span className="font-mono tnum text-[12px] text-secondary">{summary.total}</span>
          )}
        </button>

        <button
          type="button"
          disabled={disabled}
          onClick={() => setTrayOpen((v) => !v)}
          aria-expanded={trayOpen}
          aria-haspopup="menu"
          aria-label="Chọn biểu cảm khác"
          className="inline-flex items-center justify-center rounded-r-full px-1.5 py-1.5 text-muted hover:bg-soft/70 hover:text-ink focus-visible:outline-2 focus-visible:outline-mineral cursor-pointer disabled:opacity-50"
        >
          <ChevronDown className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>

      {trayOpen && (
        <div
          role="menu"
          aria-label="Chọn phản ứng"
          onMouseEnter={openTray}
          onMouseLeave={scheduleClose}
          className="absolute bottom-full left-0 z-30 mb-1.5 flex items-center gap-1 rounded-full border border-line bg-surface px-2 py-1 shadow-lg"
        >
          {POST_REACTION_LIST.map((rx) => {
            const isSelected = myReaction === rx.type
            const count = summary.counts[rx.type] ?? 0
            return (
              <button
                key={rx.type}
                type="button"
                role="menuitem"
                title={count > 0 ? `${rx.label} (${count})` : rx.label}
                aria-label={rx.label}
                onClick={() => handleSelect(rx.type)}
                className={`group relative flex h-8 w-8 items-center justify-center rounded-full text-[16px] transition-transform duration-150 hover:scale-125 focus-visible:scale-125 focus-visible:outline-2 focus-visible:outline-mineral cursor-pointer ${
                  isSelected ? "bg-soft ring-1 ring-mineral/40" : "hover:bg-soft/70"
                }`}
              >
                <span aria-hidden>{rx.emoji}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
