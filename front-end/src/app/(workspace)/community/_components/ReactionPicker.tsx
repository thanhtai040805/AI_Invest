"use client"

import { useEffect, useRef, useState } from "react"
import { ChevronDown, Heart } from "lucide-react"
import type { PostReactionSummary, PostReactionType } from "@/lib/api"
import { ReactionBadgeSvg } from "./ReactionBadgeSvg"
import { POST_REACTION_LIST, POST_REACTION_MAP } from "./mediaClientUtils"

/**
 * Facebook-inspired multi-reaction control using bespoke multi-tone vector SVG emblems
 * (zero jagged OS emoji fonts) with floating hover labels and keyboard/touch accessibility.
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
          className={`inline-flex items-center gap-1.5 rounded-l-full px-3 py-1.5 text-[13px] font-medium transition-colors active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-mineral cursor-pointer disabled:opacity-50 ${
            activeMeta
              ? `${activeMeta.activeClass} bg-soft/80`
              : "text-secondary hover:bg-soft/70 hover:text-ink"
          }`}
          aria-pressed={Boolean(myReaction)}
        >
          {myReaction ? (
            <ReactionBadgeSvg type={myReaction} size="sm" />
          ) : (
            <Heart className="h-[16px] w-[16px]" aria-hidden />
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
          className="absolute bottom-full left-0 z-30 mb-2 flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1.5 shadow-xl"
        >
          {POST_REACTION_LIST.map((rx) => {
            const isSelected = myReaction === rx.type
            const count = summary.counts[rx.type] ?? 0
            return (
              <button
                key={rx.type}
                type="button"
                role="menuitem"
                aria-label={rx.label}
                onClick={() => handleSelect(rx.type)}
                className={`group/rx relative flex h-9 w-9 items-center justify-center rounded-full transition-transform duration-150 hover:scale-125 hover:-translate-y-1 focus-visible:scale-125 focus-visible:outline-2 focus-visible:outline-mineral cursor-pointer ${
                  isSelected ? "ring-2 ring-mineral/50 ring-offset-2 ring-offset-surface" : ""
                }`}
              >
                <span className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-ink px-2 py-0.5 text-[10.5px] font-medium text-surface opacity-0 shadow-sm transition-opacity duration-150 group-hover/rx:opacity-100 group-focus-visible/rx:opacity-100">
                  {rx.label}
                  {count > 0 ? ` · ${count}` : ""}
                </span>
                <ReactionBadgeSvg type={rx.type} size="lg" />
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
