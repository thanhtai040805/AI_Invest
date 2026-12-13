"use client"

import { useId } from "react"
import type { PostReactionType } from "@/lib/api"

/**
 * Custom multi-tone vector SVG reaction emblems (Facebook/Apple polish, zero jagged OS emoji fonts).
 * Uses unique useId() gradient IDs so multiple cards on the same page never collide.
 */
export function ReactionBadgeSvg({
  type,
  size = "md",
  className = "",
}: {
  type: PostReactionType
  size?: "xs" | "sm" | "md" | "lg"
  className?: string
}) {
  const gradId = useId()
  const dim =
    size === "xs"
      ? "h-4 w-4"
      : size === "sm"
        ? "h-[18px] w-[18px]"
        : size === "lg"
          ? "h-8 w-8"
          : "h-5 w-5"

  if (type === "LIKE") {
    return (
      <svg viewBox="0 0 32 32" className={`${dim} shrink-0 ${className}`} aria-hidden="true">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#fb7185" />
            <stop offset="100%" stopColor="#e11d48" />
          </linearGradient>
        </defs>
        <circle cx="16" cy="16" r="15" fill={`url(#${gradId})`} />
        <path
          d="M16 23.6c-.35 0-.7-.13-.97-.38-1.45-1.31-6.53-5.2-6.53-8.97 0-2.55 1.98-4.55 4.42-4.55 1.38 0 2.57.64 3.08 1.54.51-.9 1.7-1.54 3.08-1.54 2.44 0 4.42 2 4.42 4.55 0 3.77-5.08 7.66-6.53 8.97-.27.25-.62.38-.97.38Z"
          fill="#fff"
        />
      </svg>
    )
  }

  if (type === "INSIGHTFUL") {
    return (
      <svg viewBox="0 0 32 32" className={`${dim} shrink-0 ${className}`} aria-hidden="true">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#fbbf24" />
            <stop offset="100%" stopColor="#d97706" />
          </linearGradient>
        </defs>
        <circle cx="16" cy="16" r="15" fill={`url(#${gradId})`} />
        <path
          d="M16 7.8a6.2 6.2 0 0 0-3.65 11.21c.6.45.95 1.15.95 1.89v.35a1.1 1.1 0 0 0 1.1 1.1h3.2a1.1 1.1 0 0 0 1.1-1.1v-.35c0-.74.35-1.44.95-1.89A6.2 6.2 0 0 0 16 7.8Z"
          fill="#fff"
        />
        <rect x="13.5" y="23.4" width="5" height="1.8" rx="0.9" fill="#fef3c7" />
      </svg>
    )
  }

  if (type === "BULLISH") {
    return (
      <svg viewBox="0 0 32 32" className={`${dim} shrink-0 ${className}`} aria-hidden="true">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#34d399" />
            <stop offset="100%" stopColor="#059669" />
          </linearGradient>
        </defs>
        <circle cx="16" cy="16" r="15" fill={`url(#${gradId})`} />
        <path
          d="M8.5 21.2 13.7 16l3.1 3.1 6.7-7.1M19.4 12h4.1v4.1"
          fill="none"
          stroke="#fff"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    )
  }

  if (type === "SKEPTICAL") {
    return (
      <svg viewBox="0 0 32 32" className={`${dim} shrink-0 ${className}`} aria-hidden="true">
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#64748b" />
            <stop offset="100%" stopColor="#334155" />
          </linearGradient>
        </defs>
        <circle cx="16" cy="16" r="15" fill={`url(#${gradId})`} />
        <path
          d="M16 8.2 23 11v5.2c0 4.3-2.9 7.8-7 9-4.1-1.2-7-4.7-7-9V11l7-2.8Z"
          fill="none"
          stroke="#fff"
          strokeWidth="2.1"
          strokeLinejoin="round"
        />
        <path d="M16 12.8v4.3" stroke="#fde68a" strokeWidth="2.3" strokeLinecap="round" />
        <circle cx="16" cy="20.2" r="1.25" fill="#fde68a" />
      </svg>
    )
  }

  return (
    <svg viewBox="0 0 32 32" className={`${dim} shrink-0 ${className}`} aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#38bdf8" />
          <stop offset="100%" stopColor="#0284c7" />
        </linearGradient>
      </defs>
      <circle cx="16" cy="16" r="15" fill={`url(#${gradId})`} />
      <path
        d="M17.2 7.8c.5 3.1-1.7 4.8-2.6 6.2-.7 1.1-.5 2.4.4 3.1.2-1.1.9-1.9 1.9-2.4 1.6 1.6 2.8 3.4 2.8 5.4a5.2 5.2 0 0 1-10.4 0c0-3.2 2.4-5.7 4.4-8.1 1.2-1.4 2.5-2.7 3.5-4.2Z"
        fill="#fff"
      />
    </svg>
  )
}
