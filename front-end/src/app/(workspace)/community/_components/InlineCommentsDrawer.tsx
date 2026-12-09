"use client"

import { useState, type FormEvent } from "react"
import { MessageSquare, Send } from "lucide-react"
import { Link } from "@/lib/router"
import { PlanIdentityBadge } from "@/components/billing/PlanIdentityBadge"
import { Button } from "@/components/ui"
import { extractApiErrorMessage, type CommunityCommentDto } from "@/lib/api"

function formatTimeVi(iso?: string | null): string {
  if (!iso) return ""
  try {
    return new Date(iso).toLocaleString("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
  } catch {
    return ""
  }
}

export function InlineCommentsDrawer({
  initialCount,
  isAuthenticated,
  onLoadComments,
  onSubmitComment,
  placeholder = "Chia sẻ lập luận kèm số liệu kiểm chứng…",
}: {
  initialCount: number
  isAuthenticated: boolean
  onLoadComments: () => Promise<CommunityCommentDto[]>
  onSubmitComment: (content: string) => Promise<CommunityCommentDto>
  placeholder?: string
}) {
  const [open, setOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [loading, setLoading] = useState(false)
  const [comments, setComments] = useState<CommunityCommentDto[]>([])
  const [count, setCount] = useState(initialCount)
  const [draft, setDraft] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState("")

  const toggle = async () => {
    const nextOpen = !open
    setOpen(nextOpen)
    if (nextOpen && !loaded) {
      setLoading(true)
      setError("")
      try {
        const list = await onLoadComments()
        setComments(list)
        setCount(list.length)
        setLoaded(true)
      } catch (err) {
        setError(extractApiErrorMessage(err, "Không thể tải bình luận."))
      } finally {
        setLoading(false)
      }
    }
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const clean = draft.trim()
    if (!clean || submitting) return
    setSubmitting(true)
    setError("")
    try {
      const created = await onSubmitComment(clean)
      setComments((prev) => [...prev, created])
      setCount((c) => c + 1)
      setDraft("")
      setLoaded(true)
    } catch (err) {
      setError(extractApiErrorMessage(err, "Không thể gửi bình luận."))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="w-full">
      <button
        type="button"
        onClick={() => void toggle()}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 text-[12px] text-secondary hover:text-ink transition-colors"
      >
        <MessageSquare className="w-3.5 h-3.5" aria-hidden />
        <span className="tnum font-mono">{count}</span>
        <span>thảo luận</span>
      </button>

      {open && (
        <div className="mt-3 pt-3 border-t border-line space-y-3">
          {loading ? (
            <p className="text-[12px] text-muted">Đang tải thảo luận…</p>
          ) : comments.length === 0 ? (
            <p className="text-[12px] text-muted">
              Chưa có bình luận nào. Hãy mở màn tranh biện bằng số liệu cơ bản.
            </p>
          ) : (
            <ul className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
              {comments.map((c) => {
                const authorName = c.author?.displayName?.trim() || "Nhà đầu tư"
                return (
                  <li key={c.id} className="rounded-[8px] border border-line/70 bg-paper/70 px-3 py-2">
                    <div className="flex items-center justify-between gap-2 text-[11.5px]">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Link
                          to={`/profile/${encodeURIComponent(c.authorId)}`}
                          className="font-semibold text-ink hover:text-mineral hover:underline truncate"
                        >
                          {authorName}
                        </Link>
                        <PlanIdentityBadge planCode={c.author?.planCode} size="xs" />
                      </div>
                      <span className="text-muted shrink-0 font-mono text-[10.5px]">
                        {formatTimeVi(c.createdAt)}
                      </span>
                    </div>
                    <p className="mt-1 text-[13px] text-ink-2 leading-relaxed whitespace-pre-wrap break-words">
                      {c.content}
                    </p>
                  </li>
                )
              })}
            </ul>
          )}

          {error && (
            <p role="alert" className="text-[12px] text-loss">
              {error}
            </p>
          )}

          {isAuthenticated ? (
            <form onSubmit={(e) => void handleSubmit(e)} className="flex items-center gap-2">
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={placeholder}
                maxLength={2000}
                className="flex-1 h-8.5 rounded-[7px] border border-line bg-paper px-3 text-[12.5px] text-ink placeholder:text-muted outline-none focus:border-mineral"
              />
              <Button
                type="submit"
                variant="secondary"
                size="sm"
                disabled={submitting || !draft.trim()}
              >
                <Send className="w-3.5 h-3.5" aria-hidden />
                <span>{submitting ? "Đang gửi…" : "Gửi"}</span>
              </Button>
            </form>
          ) : (
            <p className="text-[12px] text-muted">
              <Link to="/login?next=/community" className="text-mineral font-medium hover:underline">
                Đăng nhập
              </Link>{" "}
              để tham gia tranh biện và tích điểm uy tín phân tích.
            </p>
          )}
        </div>
      )}
    </div>
  )
}
