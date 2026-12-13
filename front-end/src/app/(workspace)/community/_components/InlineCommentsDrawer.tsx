"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import { EyeOff, MessageSquare, Send } from "lucide-react"
import { Link } from "@/lib/router"
import { BrandTile } from "@/components/BrandMark"
import { PlanIdentityBadge } from "@/components/billing/PlanIdentityBadge"
import {
  extractApiErrorMessage,
  type CommunityCommentDto,
  type EvaluatedClaimVerdict,
} from "@/lib/api"
import { formatEditorialTimeVi } from "./editorialUtils"

function VerdictStrip({ verdicts }: { verdicts: EvaluatedClaimVerdict[] }) {
  const visible = verdicts.filter((v) => v.systemDisplay)
  if (visible.length === 0) return null
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tnum text-[11.5px] text-secondary">
      {visible.map((v) => {
        const tone =
          v.verdict === "MISMATCH"
            ? "text-gold"
            : v.verdict === "MATCH"
              ? "text-teal"
              : "text-secondary"
        return (
          <span key={v.id} className="inline-flex items-center gap-1">
            <span className="text-muted">${v.ticker}</span>
            <span>{v.metricLabel}</span>
            <span>{v.claimedDisplay}</span>
            <span className="text-muted">→</span>
            <strong className={`font-semibold ${tone}`}>
              hệ thống {v.systemDisplay}
            </strong>
          </span>
        )
      })}
    </div>
  )
}

export function InlineCommentsDrawer({
  initialCount,
  isAuthenticated,
  defaultOpen = false,
  externalOpen,
  hideTrigger = false,
  canHideAiReply = false,
  onHideAiReply,
  onLoadComments,
  onSubmitComment,
  onCountChange,
  placeholder = "Chia sẻ góc nhìn kèm số liệu kiểm chứng…",
}: {
  initialCount: number
  isAuthenticated: boolean
  defaultOpen?: boolean
  externalOpen?: boolean
  hideTrigger?: boolean
  canHideAiReply?: boolean
  onHideAiReply?: () => Promise<void>
  onLoadComments: () => Promise<CommunityCommentDto[]>
  onSubmitComment: (content: string) => Promise<CommunityCommentDto>
  onCountChange?: (nextCount: number) => void
  placeholder?: string
}) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen)
  const open = externalOpen !== undefined ? externalOpen : internalOpen
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(defaultOpen)
  const [comments, setComments] = useState<CommunityCommentDto[]>([])
  const commentsRef = useRef<CommunityCommentDto[]>([])
  const [count, setCount] = useState(initialCount)
  const [draft, setDraft] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [hidingAi, setHidingAi] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    commentsRef.current = comments
  }, [comments])

  useEffect(() => {
    if (!open || loaded) return
    let cancelled = false
    onLoadComments()
      .then((list) => {
        if (cancelled) return
        setComments(list)
        setCount(list.length)
        onCountChange?.(list.length)
        setLoaded(true)
        setError("")
      })
      .catch((err) => {
        if (cancelled) return
        setError(extractApiErrorMessage(err, "Không thể tải thảo luận."))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, loaded])

  const toggle = () => {
    const nextOpen = !open
    if (nextOpen && !loaded) setLoading(true)
    setInternalOpen(nextOpen)
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const clean = draft.trim()
    if (!clean || submitting) return
    setSubmitting(true)
    setError("")
    try {
      const created = await onSubmitComment(clean)
      const prev = commentsRef.current
      const humanList = prev.filter((c) => !c.authorIsAi)
      const aiList = prev.filter((c) => c.authorIsAi)
      const next = [...humanList, created, ...aiList]
      commentsRef.current = next
      setComments(next)
      setCount(next.length)
      onCountChange?.(next.length)
      setDraft("")
      setLoaded(true)
    } catch (err) {
      setError(extractApiErrorMessage(err, "Không thể gửi bình luận."))
    } finally {
      setSubmitting(false)
    }
  }

  const handleHideAi = async () => {
    if (!onHideAiReply || hidingAi) return
    setHidingAi(true)
    try {
      await onHideAiReply()
      const next = commentsRef.current.filter((c) => !c.authorIsAi)
      commentsRef.current = next
      setComments(next)
      setCount(next.length)
      onCountChange?.(next.length)
    } catch (err) {
      setError(extractApiErrorMessage(err, "Không thể ẩn phản hồi AI."))
    } finally {
      setHidingAi(false)
    }
  }

  if (hideTrigger && !open) return null

  return (
    <div className="w-full">
      {!defaultOpen && !hideTrigger && (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          className="inline-flex items-center gap-1.5 text-[12.5px] text-secondary hover:text-ink transition-colors cursor-pointer"
        >
          <MessageSquare className="w-3.5 h-3.5" aria-hidden />
          {count > 0 && <span className="tnum font-mono">{count}</span>}
          <span>Bàn luận</span>
        </button>
      )}

      {open && (
        <div className={defaultOpen ? "space-y-4" : "mt-3.5 pt-3.5 border-t border-line space-y-3.5"}>
          {isAuthenticated ? (
            <form onSubmit={(e) => void handleSubmit(e)} className="flex items-center gap-2">
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={placeholder}
                maxLength={2000}
                className="flex-1 h-9 rounded-[7px] border border-line bg-paper px-3 text-[13px] text-ink placeholder:text-muted outline-none focus:border-mineral"
              />
              <button
                type="submit"
                disabled={submitting || !draft.trim()}
                className="btn-primary-tone inline-flex h-9 items-center gap-1.5 rounded-[7px] px-3.5 text-[12.5px] font-semibold cursor-pointer disabled:opacity-45"
              >
                <Send className="w-3.5 h-3.5" aria-hidden />
                <span>{submitting ? "Đang gửi…" : "Gửi"}</span>
              </button>
            </form>
          ) : (
            <p className="text-[12.5px] text-secondary">
              <Link to="/login?next=/community" className="text-mineral font-medium hover:underline">
                Đăng nhập
              </Link>{" "}
              để tham gia trao đổi và tích điểm đóng góp cộng đồng.
            </p>
          )}

          {error && (
            <p role="alert" className="text-[12.5px] text-loss">
              {error}
            </p>
          )}

          {loading ? (
            <p className="text-[12.5px] text-muted py-2">Đang tải thảo luận…</p>
          ) : comments.length === 0 ? (
            <p className="text-[13px] text-muted py-1">
              Chưa có bình luận nào. Hãy mở đầu bằng số liệu hoặc góc nhìn phản biện của bạn.
            </p>
          ) : (
            <ul className="divide-y divide-line max-h-80 overflow-y-auto pr-1">
              {comments.map((c) => {
                const authorName = c.author?.displayName?.trim() || "Nhà đầu tư"
                return (
                  <li
                    key={c.id}
                    className={`py-3 first:pt-1 ${
                      c.authorIsAi ? "border-l-2 border-line-strong pl-3 bg-paper/40" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[12px]">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {c.authorIsAi ? (
                          <>
                            <BrandTile size="sm" className="!h-5 !w-5 !rounded-[5px]" />
                            <span className="font-semibold text-ink truncate">AIInvest Research</span>
                            <span className="rounded bg-soft px-1.5 py-0.5 font-mono text-[10px] font-medium text-secondary">
                              AI
                            </span>
                          </>
                        ) : (
                          <>
                            <Link
                              to={`/profile/${encodeURIComponent(c.authorId)}`}
                              className="font-semibold text-ink hover:text-mineral hover:underline truncate"
                            >
                              {authorName}
                            </Link>
                            <PlanIdentityBadge planCode={c.author?.planCode ?? undefined} size="xs" />
                          </>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {c.authorIsAi && canHideAiReply && onHideAiReply && (
                          <button
                            type="button"
                            onClick={() => void handleHideAi()}
                            disabled={hidingAi}
                            className="inline-flex items-center gap-1 text-[11px] text-muted hover:text-ink cursor-pointer"
                          >
                            <EyeOff className="w-3 h-3" aria-hidden />
                            <span>Ẩn phản hồi AI</span>
                          </button>
                        )}
                        <span className="text-muted font-mono tnum text-[11px]">
                          {formatEditorialTimeVi(c.createdAt)}
                        </span>
                      </div>
                    </div>

                    {c.authorIsAi && Array.isArray(c.verdicts) && c.verdicts.length > 0 && (
                      <VerdictStrip verdicts={c.verdicts} />
                    )}

                    <p className="mt-1.5 text-[13.5px] text-ink-2 leading-[1.62] whitespace-pre-wrap break-words text-pretty">
                      {c.content}
                    </p>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
