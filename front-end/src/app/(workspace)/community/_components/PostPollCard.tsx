"use client"

import { useState } from "react"
import { Check } from "lucide-react"
import type { PostPollDto } from "@/lib/api"
import { formatPollRemainingVi, isPollExpired } from "./mediaClientUtils"

export function PostPollCard({
  poll,
  isAuthenticated,
  onVote,
  onNotify,
}: {
  poll: PostPollDto
  isAuthenticated: boolean
  onVote: (optionId: string) => Promise<void>
  onNotify: (msg: string) => void
}) {
  const [votingId, setVotingId] = useState<string | null>(null)
  const expired = isPollExpired(poll)
  const revealResults = Boolean(poll.myOptionId) || expired

  const handleSelect = async (optionId: string) => {
    if (expired || votingId) return
    if (!isAuthenticated) {
      onNotify("Đăng nhập để tham gia bình chọn cùng cộng đồng.")
      return
    }
    setVotingId(optionId)
    try {
      await onVote(optionId)
    } finally {
      setVotingId(null)
    }
  }

  return (
    <div className="rounded-xl border border-line bg-soft/35 p-3.5 space-y-2">
      <div className="space-y-1.5" role="group" aria-label="Bình chọn cộng đồng">
        {poll.options.map((opt) => {
          const isMine = poll.myOptionId === opt.id
          const isLeading =
            revealResults &&
            opt.votes > 0 &&
            opt.votes === Math.max(...poll.options.map((o) => o.votes))

          return (
            <button
              key={opt.id}
              type="button"
              disabled={expired || votingId !== null}
              onClick={() => void handleSelect(opt.id)}
              className={`relative w-full overflow-hidden rounded-lg border px-3 py-2 text-left text-[13px] transition-colors active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-mineral ${
                isMine
                  ? "border-mineral/60 bg-surface text-ink font-medium"
                  : "border-line bg-surface/80 text-ink-2 hover:border-line-strong hover:bg-surface"
              } ${expired ? "cursor-default" : "cursor-pointer"}`}
            >
              {revealResults && (
                <span
                  aria-hidden
                  className={`pointer-events-none absolute inset-y-0 left-0 transition-[width] duration-300 ${
                    isMine
                      ? "bg-mineral/15"
                      : isLeading
                        ? "bg-teal/12"
                        : "bg-soft/90"
                  }`}
                  style={{ width: `${Math.max(opt.pct, opt.votes > 0 ? 3 : 0)}%` }}
                />
              )}
              <span className="relative flex items-center justify-between gap-3">
                <span className="flex items-center gap-1.5 min-w-0">
                  {isMine && <Check className="h-3.5 w-3.5 shrink-0 text-mineral" aria-hidden />}
                  <span className="truncate">{opt.label}</span>
                </span>
                {revealResults && (
                  <span className="font-mono tnum text-[12px] font-medium text-secondary shrink-0">
                    {opt.pct}%
                  </span>
                )}
              </span>
            </button>
          )
        })}
      </div>

      <div className="flex items-center justify-between text-[11.5px] text-muted pt-0.5">
        <span className="font-mono tnum">
          {poll.totalVotes} lượt bình chọn
        </span>
        <span>{formatPollRemainingVi(poll.endsAt, expired)}</span>
      </div>
    </div>
  )
}
