"use client"

import { useState } from "react"
import { Check, ShieldAlert, X } from "lucide-react"
import { formatDecimalVi } from "./editorialUtils"

export function DraftReviewBar({
  postId,
  status,
  criticAvg,
  moderationFlags,
  onReview,
}: {
  postId: string
  status: string
  criticAvg?: number | null
  moderationFlags?: string[]
  onReview: (postId: string, action: "APPROVE" | "REJECT") => Promise<void>
}) {
  const [busy, setBusy] = useState<"APPROVE" | "REJECT" | null>(null)

  if (status === "PUBLISHED") return null

  const isHeld = status === "HELD"
  const handle = async (action: "APPROVE" | "REJECT") => {
    if (busy) return
    setBusy(action)
    try {
      await onReview(postId, action)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-l-2 border-gold bg-soft/50 px-3 py-2 text-[12px]">
      <div className="flex flex-wrap items-center gap-2 text-ink-2">
        <ShieldAlert className="w-3.5 h-3.5 text-gold shrink-0" aria-hidden />
        <span className="font-semibold text-ink">
          {isHeld ? "Chờ kiểm duyệt (HELD)" : "Bản nháp AI (DRAFT)"}
        </span>
        {criticAvg != null && (
          <span className="font-mono tnum text-secondary">
            · Critic {formatDecimalVi(criticAvg, 1)}/5
          </span>
        )}
        {isHeld && Array.isArray(moderationFlags) && moderationFlags.length > 0 && (
          <span className="font-mono text-[11px] text-gold">
            · {moderationFlags.join(", ")}
          </span>
        )}
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void handle("APPROVE")}
          className="inline-flex items-center gap-1 rounded-[6px] border border-gain/50 bg-gain/10 px-2.5 py-1 text-[11.5px] font-semibold text-gain hover:bg-gain/15 cursor-pointer disabled:opacity-50"
        >
          <Check className="w-3 h-3" aria-hidden />
          <span>{busy === "APPROVE" ? "Đang duyệt…" : "Duyệt đăng"}</span>
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={() => void handle("REJECT")}
          className="inline-flex items-center gap-1 rounded-[6px] border border-line px-2.5 py-1 text-[11.5px] text-secondary hover:border-loss/50 hover:text-loss cursor-pointer disabled:opacity-50"
        >
          <X className="w-3 h-3" aria-hidden />
          <span>{busy === "REJECT" ? "Đang loại…" : "Loại bỏ"}</span>
        </button>
      </div>
    </div>
  )
}
