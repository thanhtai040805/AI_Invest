"use client"

import type { NewsReactionBreakdown, NewsReactionVoteType } from "@/lib/api"
import { shouldRevealVoteDistribution } from "./streamUtils"

const VOTE_OPTIONS: Array<{
  key: NewsReactionVoteType
  label: string
  barClass: string
  activeClass: string
}> = [
  {
    key: "BULLISH_LONG_TERM",
    label: "Tích cực dài hạn",
    barClass: "bg-gain",
    activeClass: "border-gain/55 bg-gain/10 text-gain font-semibold",
  },
  {
    key: "SHORT_TERM_NOISE",
    label: "Nhiễu ngắn hạn",
    barClass: "bg-gold",
    activeClass: "border-gold/55 bg-gold/10 text-gold font-semibold",
  },
  {
    key: "FUNDAMENTAL_RISK",
    label: "Rủi ro nội tại",
    barClass: "bg-loss",
    activeClass: "border-loss/55 bg-loss/10 text-loss font-semibold",
  },
]

/**
 * Calm 3-way fundamental consensus control.
 * Enforces blind-until-voted: percentages and the hairline distribution bar appear
 * strictly after the viewer casts a vote, preventing early herd anchoring.
 */
export function BlindVoteStrip({
  reactions,
  myVote,
  busy = false,
  onVote,
}: {
  reactions: NewsReactionBreakdown
  myVote: NewsReactionVoteType | null
  busy?: boolean
  onVote: (vote: NewsReactionVoteType) => void
}) {
  const reveal = shouldRevealVoteDistribution(myVote)

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {VOTE_OPTIONS.map((opt) => {
          const active = myVote === opt.key
          const pct = reactions.pcts[opt.key]
          return (
            <button
              key={opt.key}
              type="button"
              aria-pressed={active}
              disabled={busy}
              onClick={() => onVote(opt.key)}
              className={`inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-[12px] transition-colors cursor-pointer disabled:opacity-50 ${
                active
                  ? opt.activeClass
                  : "border-line bg-transparent text-secondary hover:border-line-strong hover:text-ink"
              }`}
            >
              <span>{opt.label}</span>
              {reveal && <span className="font-mono tnum text-[11px] opacity-85">{pct}%</span>}
            </button>
          )
        })}

        {reactions.total > 0 && (
          <span className="ml-1 font-mono tnum text-[11.5px] text-muted">
            {reactions.total} nhận định
          </span>
        )}
      </div>

      {reveal && reactions.total > 0 && (
        <div
          className="flex h-[3px] w-full max-w-[340px] overflow-hidden rounded-full bg-soft gap-[2px]"
          aria-hidden
        >
          {VOTE_OPTIONS.map((opt) => {
            const pct = reactions.pcts[opt.key]
            if (pct <= 0) return null
            return (
              <div
                key={opt.key}
                className={`${opt.barClass} transition-all duration-300`}
                style={{ width: `${pct}%` }}
              />
            )
          })}
        </div>
      )}
    </div>
  )
}
