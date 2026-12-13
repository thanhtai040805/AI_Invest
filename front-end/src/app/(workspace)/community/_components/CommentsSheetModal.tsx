"use client"

import { useEffect, useId, useRef, useState, type FormEvent } from "react"
import { CornerDownRight, EyeOff, Heart, Send, Smile, X } from "lucide-react"
import { Link } from "@/lib/router"
import { PlanIdentityBadge } from "@/components/billing/PlanIdentityBadge"
import {
  communityApi,
  extractApiErrorMessage,
  resolveCommunityMediaUrl,
  type EvaluatedClaimVerdict,
  type PostImageAttachment,
  type StreamPostEntry,
  type ThreadedCommentDto,
} from "@/lib/api"
import { DigestTableView } from "./DigestTableView"
import { EmojiPickerPopover } from "./EmojiPickerPopover"
import { PostMediaGrid } from "./PostMediaGrid"
import { UserAvatar } from "./UserAvatar"
import { formatSocialTimeVi, tokenizeRichText } from "./mediaClientUtils"

function CommentVerdictStrip({ verdicts }: { verdicts: EvaluatedClaimVerdict[] }) {
  const visible = verdicts.filter((v) => v.systemDisplay)
  if (visible.length === 0) return null
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-surface/80 px-2.5 py-1.5 font-mono tnum text-[11.5px] text-secondary border border-line/70">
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
            <strong className={`font-semibold ${tone}`}>hệ thống {v.systemDisplay}</strong>
          </span>
        )
      })}
    </div>
  )
}

function CommentText({
  text,
  onSelectSymbol,
}: {
  text: string
  onSelectSymbol?: (sym: string) => void
}) {
  const segs = tokenizeRichText(text)
  return (
    <p className="mt-1 whitespace-pre-wrap text-[13.5px] leading-[1.55] text-ink-2 text-pretty break-words">
      {segs.map((s, idx) =>
        s.kind === "ticker" && s.symbol ? (
          <button
            key={idx}
            type="button"
            onClick={() => onSelectSymbol?.(s.symbol!)}
            className="font-mono font-medium text-mineral hover:underline cursor-pointer"
          >
            {s.value}
          </button>
        ) : (
          <span key={idx}>{s.value}</span>
        ),
      )}
    </p>
  )
}

export function CommentsSheetModal({
  post,
  isAuthenticated,
  currentUserName,
  currentUserId,
  onClose,
  onSelectSymbol,
  onOpenLightbox,
  onCountChanged,
  onHideAiReply,
  onNotify,
}: {
  post: StreamPostEntry | null
  isAuthenticated: boolean
  currentUserName: string
  currentUserId?: string | null
  onClose: () => void
  onSelectSymbol: (sym: string) => void
  onOpenLightbox?: (images: PostImageAttachment[], index: number) => void
  onCountChanged: (postId: string, nextCount: number) => void
  onHideAiReply: (postId: string) => Promise<void>
  onNotify: (msg: string) => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const backdropPressRef = useRef(false)
  const likingCommentIdsRef = useRef<Set<string>>(new Set())
  const fetchGenRef = useRef(0)
  const titleId = useId()

  const [sort, setSort] = useState<"top" | "new">("top")
  const [loaded, setLoaded] = useState<{
    key: string
    comments: ThreadedCommentDto[]
    totalCount: number
    error: string
  }>({ key: "", comments: [], totalCount: 0, error: "" })
  const [draft, setDraft] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [replyTo, setReplyTo] = useState<{ id: string; authorName: string } | null>(null)
  const [expandedThreads, setExpandedThreads] = useState<Set<string>>(() => new Set())
  const [showEmoji, setShowEmoji] = useState(false)
  const [hidingAi, setHidingAi] = useState(false)
  const [submitError, setSubmitError] = useState("")
  const [coverFailed, setCoverFailed] = useState(false)

  const open = Boolean(post)
  const fetchKey = post ? `${post.id}:${sort}` : ""
  const loading = Boolean(post) && loaded.key !== fetchKey
  const comments = loaded.key === fetchKey ? loaded.comments : []
  const totalCount = loaded.key === fetchKey ? loaded.totalCount : post?.commentsCount ?? 0
  const error = submitError || (loaded.key === fetchKey ? loaded.error : "")

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal()
    } else if (!open && dialog.open) {
      dialog.close()
    }
    return () => {
      if (dialog.open) dialog.close()
    }
  }, [open])

  useEffect(() => {
    if (!post) return
    let cancelled = false
    const gen = ++fetchGenRef.current
    const key = `${post.id}:${sort}`
    communityApi
      .postComments(post.id, sort)
      .then((res) => {
        if (cancelled || fetchGenRef.current !== gen) return
        setLoaded({ key, comments: res.comments ?? [], totalCount: res.commentsCount, error: "" })
        onCountChanged(post.id, res.commentsCount)
      })
      .catch((err) => {
        if (!cancelled && fetchGenRef.current === gen) {
          setLoaded({
            key,
            comments: [],
            totalCount: post.commentsCount,
            error: extractApiErrorMessage(err, "Không thể tải bình luận."),
          })
        }
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post?.id, sort])

  const handleToggleLike = async (commentId: string) => {
    if (!isAuthenticated) {
      onNotify("Đăng nhập để thích bình luận này.")
      return
    }
    if (likingCommentIdsRef.current.has(commentId)) return
    likingCommentIdsRef.current.add(commentId)
    try {
      const res = await communityApi.reactComment(commentId)
      const liked = res.action === "added"
      const updateList = (list: ThreadedCommentDto[]): ThreadedCommentDto[] =>
        list.map((c) => {
          if (c.id === commentId) {
            return { ...c, likedByMe: liked, likesCount: res.likesCount }
          }
          if (c.replies?.length) {
            return { ...c, replies: updateList(c.replies) }
          }
          return c
        })
      setLoaded((prev) => ({
        ...prev,
        comments: updateList(prev.comments),
      }))
    } catch (err) {
      onNotify(extractApiErrorMessage(err, "Không thể cập nhật tương tác bình luận."))
    } finally {
      likingCommentIdsRef.current.delete(commentId)
    }
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!post) return
    const clean = draft.trim()
    if (!clean || submitting) return
    setSubmitting(true)
    setSubmitError("")
    try {
      const created = await communityApi.addPostComment(post.id, clean, replyTo?.id ?? null)
      fetchGenRef.current += 1
      const normalized: ThreadedCommentDto = {
        ...created,
        parentCommentId: created.parentCommentId ?? replyTo?.id ?? null,
        likesCount: created.likesCount ?? 0,
        likedByMe: created.likedByMe ?? false,
        authorIsAi: created.authorIsAi ?? false,
        replies: created.replies ?? [],
      }

      const nextTotal = totalCount + 1
      setLoaded((prev) => {
        const list = prev.key === fetchKey ? prev.comments : []
        let nextComments: ThreadedCommentDto[]
        if (normalized.parentCommentId) {
          nextComments = list.map((root) =>
            root.id === normalized.parentCommentId
              ? { ...root, replies: [...(root.replies ?? []), normalized] }
              : root,
          )
        } else {
          const humans = list.filter((c) => !c.authorIsAi)
          const ais = list.filter((c) => c.authorIsAi)
          nextComments =
            sort === "new" ? [normalized, ...humans, ...ais] : [...humans, normalized, ...ais]
        }
        return { key: fetchKey, comments: nextComments, totalCount: nextTotal, error: "" }
      })

      if (normalized.parentCommentId) {
        setExpandedThreads((prev) => new Set(prev).add(normalized.parentCommentId!))
      }

      onCountChanged(post.id, nextTotal)
      setDraft("")
      setReplyTo(null)
    } catch (err) {
      setSubmitError(extractApiErrorMessage(err, "Không thể gửi bình luận."))
    } finally {
      setSubmitting(false)
    }
  }

  const handleHideAi = async () => {
    if (!post || hidingAi) return
    setHidingAi(true)
    try {
      await onHideAiReply(post.id)
      const nextCount = Math.max(0, totalCount - 1)
      setLoaded((prev) => ({
        ...prev,
        comments: prev.comments.filter((c) => !c.authorIsAi),
        totalCount: nextCount,
      }))
      onCountChanged(post.id, nextCount)
    } catch (err) {
      setSubmitError(extractApiErrorMessage(err, "Không thể ẩn phản hồi AI."))
    } finally {
      setHidingAi(false)
    }
  }

  const startReply = (rootId: string, authorName: string) => {
    setReplyTo({ id: rootId, authorName })
    window.requestAnimationFrame(() => inputRef.current?.focus())
  }

  if (!post) return null

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault()
        if (showEmoji) {
          setShowEmoji(false)
          return
        }
        onClose()
      }}
      onClose={onClose}
      onPointerDown={(e) => {
        const dialog = dialogRef.current
        if (!dialog || e.target !== dialog) {
          backdropPressRef.current = false
          return
        }
        const rect = dialog.getBoundingClientRect()
        backdropPressRef.current =
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
      }}
      onClick={(e) => {
        const dialog = dialogRef.current
        if (!dialog || !backdropPressRef.current || e.target !== dialog) {
          backdropPressRef.current = false
          return
        }
        backdropPressRef.current = false
        const rect = dialog.getBoundingClientRect()
        if (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        ) {
          onClose()
        }
      }}
      className="fixed inset-0 m-auto w-[min(820px,calc(100vw-24px))] max-h-[90dvh] overflow-hidden rounded-2xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-black/60 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex max-h-[90dvh] flex-col">
        {/* Header */}
        <header className="flex items-center justify-between border-b border-line px-6 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="text-[16px] font-semibold text-ink truncate">
              Thảo luận · Bài viết của {post.authorName}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng bình luận"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-secondary hover:bg-soft hover:text-ink cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </header>

        {/* Scrollable Full Post + Threaded Comments */}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5 space-y-5">
          {/* Spacious post context card */}
          <div className="rounded-2xl border border-line/80 bg-soft/35 p-4 sm:p-5 space-y-2.5">
            <div className="flex items-center gap-2.5 text-[13px]">
              <UserAvatar name={post.authorName} seed={post.authorId} isAi={post.authorIsAi} size="md" />
              <div>
                <div className="font-semibold text-ink">{post.authorName}</div>
                <div className="font-mono text-[11.5px] text-muted">
                  {formatSocialTimeVi(post.createdAt)}
                </div>
              </div>
            </div>
            {post.headline && (
              <h3 className="font-serif text-[18px] font-semibold text-ink leading-snug">
                {post.headline}
              </h3>
            )}
            {post.kind === "AI_BRIEF" &&
              (!post.images || post.images.length === 0) &&
              post.coverImage &&
              !coverFailed && (
                <div className="overflow-hidden rounded-xl border border-line bg-soft/40">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={resolveCommunityMediaUrl(post.coverImage)}
                    alt={post.headline || ""}
                    referrerPolicy="no-referrer"
                    onError={() => setCoverFailed(true)}
                    className="max-h-[260px] w-full object-cover"
                  />
                </div>
              )}
            {post.images && post.images.length > 0 && (
              <PostMediaGrid
                images={post.images}
                onOpenLightbox={(idx) => onOpenLightbox?.(post.images!, idx)}
              />
            )}
            {post.kind === "AI_DIGEST" ? (
              <DigestTableView
                content={post.content}
                periodLabel={post.periodLabel}
                sourceNote={post.sourceNote}
                digestType={post.digestType}
                onSelectSymbol={(sym) => {
                  onSelectSymbol(sym)
                  onClose()
                }}
              />
            ) : (
              <p className="whitespace-pre-wrap text-[14.5px] leading-[1.65] text-ink-2 text-pretty break-words">
                {tokenizeRichText(post.content).map((s, idx) =>
                  s.kind === "ticker" && s.symbol ? (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        onSelectSymbol(s.symbol!)
                        onClose()
                      }}
                      className="font-mono font-semibold text-mineral hover:underline cursor-pointer"
                    >
                      {s.value}
                    </button>
                  ) : (
                    <span key={idx}>{s.value}</span>
                  ),
                )}
              </p>
            )}
          </div>

          {/* Sort Bar */}
          <div className="flex items-center justify-between border-b border-line/70 pb-2.5">
            <span className="text-[12.5px] font-medium text-secondary">
              {totalCount} bình luận
            </span>
            <div className="flex items-center gap-1 text-[12px]">
              <button
                type="button"
                onClick={() => setSort("top")}
                className={`rounded-full px-2.5 py-1 cursor-pointer ${
                  sort === "top"
                    ? "bg-soft font-semibold text-ink"
                    : "text-secondary hover:text-ink"
                }`}
              >
                Phù hợp nhất
              </button>
              <button
                type="button"
                onClick={() => setSort("new")}
                className={`rounded-full px-2.5 py-1 cursor-pointer ${
                  sort === "new"
                    ? "bg-soft font-semibold text-ink"
                    : "text-secondary hover:text-ink"
                }`}
              >
                Mới nhất
              </button>
            </div>
          </div>

          {error && (
            <p role="alert" className="text-[12.5px] text-loss">
              {error}
            </p>
          )}

          {loading ? (
            <div className="space-y-3 py-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex gap-2.5">
                  <div className="h-7 w-7 rounded-full bg-soft animate-pulse shrink-0" />
                  <div className="flex-1 space-y-1.5">
                    <div className="h-3 w-28 rounded bg-soft animate-pulse" />
                    <div className="h-10 w-full rounded-xl bg-soft/70 animate-pulse" />
                  </div>
                </div>
              ))}
            </div>
          ) : comments.length === 0 ? (
            <div className="py-10 text-center space-y-1">
              <p className="text-[14px] font-medium text-ink">Chưa có bình luận nào</p>
              <p className="text-[12.5px] text-secondary">
                Hãy là người đầu tiên chia sẻ góc nhìn hoặc đặt câu hỏi về bài viết này.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {comments.map((c) => {
                const authorName = c.author?.displayName || (c.authorIsAi ? "AIInvest Research" : "Nhà đầu tư")
                const replies = c.replies ?? []
                const expanded = expandedThreads.has(c.id) || replies.length <= 2
                const shownReplies = expanded ? replies : replies.slice(0, 1)

                return (
                  <div key={c.id} className="space-y-2">
                    <div className="flex items-start gap-2.5">
                      <UserAvatar name={authorName} seed={c.authorId} isAi={Boolean(c.authorIsAi)} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div
                          className={`rounded-2xl px-3.5 py-2.5 ${
                            c.authorIsAi
                              ? "border border-mineral/25 bg-mineral/5"
                              : "bg-soft/65"
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5 text-[12.5px]">
                              {c.authorIsAi ? (
                                <>
                                  <span className="font-semibold text-ink">AIInvest Research</span>
                                  <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-[10px] font-medium text-secondary border border-line">
                                    AI · Đối chiếu dữ liệu
                                  </span>
                                </>
                              ) : (
                                <>
                                  <Link
                                    to={`/profile/${encodeURIComponent(c.authorId)}`}
                                    className="font-semibold text-ink hover:text-mineral hover:underline"
                                  >
                                    {authorName}
                                  </Link>
                                  <PlanIdentityBadge planCode={c.author?.planCode ?? undefined} size="xs" />
                                </>
                              )}
                            </div>

                            {c.authorIsAi && post.canHideAiReply && (
                              <button
                                type="button"
                                disabled={hidingAi}
                                onClick={() => void handleHideAi()}
                                className="inline-flex items-center gap-1 text-[11px] text-muted hover:text-ink cursor-pointer"
                              >
                                <EyeOff className="h-3 w-3" aria-hidden />
                                <span>{hidingAi ? "Đang ẩn…" : "Ẩn"}</span>
                              </button>
                            )}
                          </div>

                          <CommentText
                            text={c.content}
                            onSelectSymbol={(sym) => {
                              onSelectSymbol(sym)
                              onClose()
                            }}
                          />
                          {c.authorIsAi && c.verdicts && c.verdicts.length > 0 && (
                            <CommentVerdictStrip verdicts={c.verdicts} />
                          )}
                        </div>

                        {/* Comment Meta Actions */}
                        <div className="mt-1 flex items-center gap-3.5 px-2 text-[11.5px] text-muted">
                          <span className="font-mono tnum">{formatSocialTimeVi(c.createdAt)}</span>
                          <button
                            type="button"
                            onClick={() => void handleToggleLike(c.id)}
                            className={`inline-flex items-center gap-1 font-medium cursor-pointer ${
                              c.likedByMe ? "text-loss" : "hover:text-ink"
                            }`}
                          >
                            <Heart
                              className={`h-3 w-3 ${c.likedByMe ? "fill-current" : ""}`}
                              aria-hidden
                            />
                            <span>Thích</span>
                            {c.likesCount > 0 && (
                              <span className="font-mono tnum">({c.likesCount})</span>
                            )}
                          </button>
                          {isAuthenticated && (
                            <button
                              type="button"
                              onClick={() => startReply(c.id, authorName)}
                              className="font-medium hover:text-ink cursor-pointer"
                            >
                              Trả lời
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Level-2 Nested Replies */}
                    {replies.length > 0 && (
                      <div className="ml-8 border-l-2 border-line/80 pl-3.5 space-y-2.5">
                        {shownReplies.map((r) => {
                          const rName = r.author?.displayName || (r.authorIsAi ? "AIInvest Research" : "Nhà đầu tư")
                          return (
                            <div key={r.id} className="flex items-start gap-2">
                              <UserAvatar name={rName} seed={r.authorId} isAi={Boolean(r.authorIsAi)} size="sm" />
                              <div className="min-w-0 flex-1">
                                <div className="rounded-2xl bg-soft/55 px-3 py-2">
                                  <div className="flex items-center gap-1.5 text-[12px]">
                                    <Link
                                      to={`/profile/${encodeURIComponent(r.authorId)}`}
                                      className="font-semibold text-ink hover:text-mineral hover:underline"
                                    >
                                      {rName}
                                    </Link>
                                    <PlanIdentityBadge planCode={r.author?.planCode ?? undefined} size="xs" />
                                  </div>
                                  <CommentText
                                    text={r.content}
                                    onSelectSymbol={(sym) => {
                                      onSelectSymbol(sym)
                                      onClose()
                                    }}
                                  />
                                </div>
                                <div className="mt-1 flex items-center gap-3 px-2 text-[11px] text-muted">
                                  <span className="font-mono tnum">{formatSocialTimeVi(r.createdAt)}</span>
                                  <button
                                    type="button"
                                    onClick={() => void handleToggleLike(r.id)}
                                    className={`inline-flex items-center gap-1 font-medium cursor-pointer ${
                                      r.likedByMe ? "text-loss" : "hover:text-ink"
                                    }`}
                                  >
                                    <Heart
                                      className={`h-3 w-3 ${r.likedByMe ? "fill-current" : ""}`}
                                      aria-hidden
                                    />
                                    <span>Thích</span>
                                    {r.likesCount > 0 && (
                                      <span className="font-mono tnum">({r.likesCount})</span>
                                    )}
                                  </button>
                                  {isAuthenticated && (
                                    <button
                                      type="button"
                                      onClick={() => startReply(c.id, rName)}
                                      className="font-medium hover:text-ink cursor-pointer"
                                    >
                                      Trả lời
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          )
                        })}

                        {!expanded && replies.length > shownReplies.length && (
                          <button
                            type="button"
                            onClick={() => setExpandedThreads((prev) => new Set(prev).add(c.id))}
                            className="inline-flex items-center gap-1.5 text-[12px] font-medium text-mineral hover:underline cursor-pointer"
                          >
                            <CornerDownRight className="h-3.5 w-3.5" aria-hidden />
                            <span>Xem thêm {replies.length - shownReplies.length} phản hồi</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Sticky Bottom IG/FB Comment Composer */}
        <footer className="relative border-t border-line bg-surface px-4 py-3">
          {isAuthenticated ? (
            <form onSubmit={handleSubmit} className="space-y-2">
              {replyTo && (
                <div className="flex items-center justify-between rounded-lg bg-soft/70 px-3 py-1 text-[12px] text-secondary">
                  <span>
                    Đang trả lời <strong className="font-semibold text-ink">@{replyTo.authorName}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setReplyTo(null)}
                    aria-label="Hủy trả lời"
                    className="text-muted hover:text-ink cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </div>
              )}

              <div className="flex items-center gap-2">
                <UserAvatar name={currentUserName} seed={currentUserId ?? currentUserName} size="sm" />
                <div className="relative flex flex-1 items-center rounded-full border border-line bg-soft/45 px-3.5 focus-within:border-mineral focus-within:bg-surface">
                  <input
                    ref={inputRef}
                    type="text"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    maxLength={1000}
                    placeholder={
                      replyTo
                        ? `Trả lời ${replyTo.authorName}…`
                        : "Viết bình luận hoặc gắn $MÃ cổ phiếu…"
                    }
                    className="h-9 flex-1 bg-transparent text-[13.5px] text-ink placeholder:text-muted focus:outline-none"
                  />

                  <button
                    type="button"
                    onClick={() => setShowEmoji((v) => !v)}
                    aria-label="Chèn biểu cảm"
                    className="ml-1 inline-flex h-7 w-7 items-center justify-center rounded-full text-muted hover:bg-soft hover:text-ink cursor-pointer"
                  >
                    <Smile className="h-4 w-4" aria-hidden />
                  </button>

                  {showEmoji && (
                    <EmojiPickerPopover
                      align="right"
                      onSelect={(em) => {
                        setDraft((d) => `${d}${em}`)
                        setShowEmoji(false)
                        inputRef.current?.focus()
                      }}
                    />
                  )}
                </div>

                <button
                  type="submit"
                  disabled={submitting || !draft.trim()}
                  aria-label="Gửi bình luận"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-mineral text-white transition-transform hover:opacity-95 active:scale-[0.95] disabled:opacity-40 cursor-pointer shrink-0"
                >
                  <Send className="h-4 w-4" aria-hidden />
                </button>
              </div>
            </form>
          ) : (
            <div className="flex items-center justify-between text-[13px] text-secondary">
              <span>Đăng nhập để tham gia bình luận cùng cộng đồng.</span>
              <Link to="/login" className="font-semibold text-mineral hover:underline">
                Đăng nhập →
              </Link>
            </div>
          )}
        </footer>
      </div>
    </dialog>
  )
}
