"use client"

import { useState } from "react"
import { BookOpen, EyeOff, MessageSquare, Quote, ThumbsUp } from "lucide-react"
import { Link } from "@/lib/router"
import { BrandTile } from "@/components/BrandMark"
import { PlanIdentityBadge } from "@/components/billing/PlanIdentityBadge"
import { fmt } from "@/components/ui"
import {
  communityApi,
  extractApiErrorMessage,
  type PostStanceTag,
  type StreamPostEntry,
  type StreamQuotedPost,
} from "@/lib/api"
import type { ReaderTabKey } from "./ArticleReaderDialog"
import { DraftReviewBar } from "./DraftReviewBar"
import { InlineCommentsDrawer } from "./InlineCommentsDrawer"
import { formatDecimalVi, formatEditorialTimeVi, formatSourceLabel } from "./editorialUtils"
import { formatPointInTimeDelta } from "./streamUtils"

const STANCE_META: Record<PostStanceTag, { label: string; dotClass: string; textClass: string }> = {
  ACCUMULATE: { label: "Tích sản", dotClass: "bg-gain", textClass: "text-gain" },
  WATCH: { label: "Theo dõi", dotClass: "bg-gold", textClass: "text-gold" },
  OVERVALUED: { label: "Định giá cao", dotClass: "bg-loss", textClass: "text-loss" },
}

const POST_TYPE_LABEL: Record<string, string> = {
  QUESTION: "Câu hỏi",
  COUNTER: "Phản biện",
}

export function MemberPostCard({
  entry,
  isAuthenticated,
  isAdmin,
  onSelectSymbol,
  onOpenReader,
  onQuotePost,
  onReviewPost,
  onNotify,
}: {
  entry: StreamPostEntry
  isAuthenticated: boolean
  isAdmin: boolean
  onSelectSymbol: (symbol: string) => void
  onOpenReader: (docId: number, tab: ReaderTabKey) => void
  onQuotePost: (post: StreamQuotedPost) => void
  onReviewPost: (postId: string, action: "APPROVE" | "REJECT") => Promise<void>
  onNotify: (msg: string) => void
}) {
  const [liked, setLiked] = useState(entry.likedByMe)
  const [likesCount, setLikesCount] = useState(entry.likesCount)
  const [liking, setLiking] = useState(false)
  const [aiHidden, setAiHidden] = useState(entry.aiReplyHidden)
  const [commentsOpen, setCommentsOpen] = useState(false)
  const [commentsCount, setCommentsCount] = useState(entry.commentsCount)

  const stance = entry.stanceTag ? STANCE_META[entry.stanceTag] : null
  const typeLabel = entry.postType ? POST_TYPE_LABEL[entry.postType] : null
  const frozen = entry.dataSnapshot ?? entry.liveValuation
  const delta = formatPointInTimeDelta(entry.dataSnapshot, entry.liveValuation)

  const handleLike = async () => {
    if (!isAuthenticated) {
      onNotify("Đăng nhập để đồng thuận bài viết này.")
      return
    }
    if (liking) return
    setLiking(true)
    try {
      const res = await communityApi.react(entry.id)
      const nextLiked = res.action === "added"
      setLiked(nextLiked)
      setLikesCount((c) => Math.max(0, c + (nextLiked ? 1 : -1)))
    } catch (err) {
      onNotify(extractApiErrorMessage(err, "Không thể cập nhật tương tác."))
    } finally {
      setLiking(false)
    }
  }

  const handleHideAiReply = async () => {
    await communityApi.hideAiReply(entry.id)
    setAiHidden(true)
    onNotify("Đã ẩn phản hồi đối chiếu AI trên bài viết của bạn.")
  }

  const visibleTopComments = entry.topComments.filter((c) => !(aiHidden && c.authorIsAi))

  return (
    <article className="py-6 border-b border-line first:pt-4">
      {isAdmin && entry.status !== "PUBLISHED" && (
        <DraftReviewBar
          postId={entry.id}
          status={entry.status}
          moderationFlags={entry.moderationFlags}
          onReview={onReviewPost}
        />
      )}

      {/* Author header */}
      <header className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
          <Link
            to={`/profile/${encodeURIComponent(entry.authorId)}`}
            className="font-semibold text-ink hover:text-mineral hover:underline truncate"
          >
            {entry.authorName}
          </Link>
          <PlanIdentityBadge planCode={entry.authorPlanCode ?? undefined} size="xs" />

          {typeLabel && (
            <>
              <span className="text-muted">·</span>
              <span className="text-[12px] text-secondary">{typeLabel}</span>
            </>
          )}

          {stance && (
            <>
              <span className="text-muted">·</span>
              <span className={`inline-flex items-center gap-1.5 text-[12px] font-medium ${stance.textClass}`}>
                <span className={`w-1.5 h-1.5 rounded-full ${stance.dotClass}`} aria-hidden />
                <span>{stance.label}</span>
              </span>
            </>
          )}
        </div>

        <time dateTime={entry.createdAt} className="font-mono tnum text-[11.5px] text-muted shrink-0">
          {formatEditorialTimeVi(entry.createdAt)}
        </time>
      </header>

      {/* Main member prose */}
      <p className="mt-2.5 text-[14.5px] leading-[1.68] text-ink whitespace-pre-wrap break-words text-pretty max-w-[68ch]">
        {entry.content}
      </p>

      {/* Point-in-time valuation snapshot + live delta */}
      {(entry.taggedSymbols.length > 0 || frozen) && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tnum text-[12px] text-secondary">
          {entry.taggedSymbols.slice(0, 5).map((sym) => (
            <button
              key={sym}
              type="button"
              onClick={() => onSelectSymbol(sym)}
              className="font-semibold text-mineral hover:underline cursor-pointer"
            >
              ${sym}
            </button>
          ))}
          {frozen && (
            <>
              {frozen.price != null && (
                <span className="text-ink-2">
                  Lúc đăng <strong className="text-ink font-semibold">{fmt(Math.round(frozen.price))}đ</strong>
                </span>
              )}
              {frozen.pe != null && <span>P/E {formatDecimalVi(frozen.pe, 1)}x</span>}
              {frozen.roe != null && <span>ROE {formatDecimalVi(frozen.roe, 1)}%</span>}
              {delta.deltaLabel && (
                <span className={delta.isPositive ? "text-gain font-medium" : "text-loss font-medium"}>
                  · {delta.deltaLabel}
                </span>
              )}
            </>
          )}
        </div>
      )}

      {/* Quoted news article (editorial left-rule) */}
      {entry.quotedArticle && (
        <div className="mt-3.5 border-l-2 border-line-strong pl-3.5 py-0.5 flex flex-wrap items-baseline justify-between gap-2">
          <button
            type="button"
            onClick={() => onOpenReader(entry.quotedArticle!.docId, "article")}
            className="text-left text-[13px] text-secondary hover:text-ink transition-colors cursor-pointer min-w-0 flex-1"
          >
            <span className="font-medium text-ink-2">{entry.quotedArticle.title}</span>
            <span className="text-muted"> · {formatSourceLabel(entry.quotedArticle.source)}</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenReader(entry.quotedArticle!.docId, "article")}
            className="inline-flex items-center gap-1 text-[12px] text-mineral hover:underline shrink-0 cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5" aria-hidden />
            <span>Đọc nguồn</span>
          </button>
        </div>
      )}

      {/* Quoted parent member post (counter-thesis chain) */}
      {entry.quotedPost && (
        <div className="mt-3.5 border-l-2 border-mineral/60 pl-3.5 py-0.5 space-y-0.5 text-[12.5px]">
          <p className="text-muted">
            Phản biện <strong className="text-ink font-medium">{entry.quotedPost.authorName}</strong>
          </p>
          <p className="text-secondary leading-relaxed line-clamp-2">{entry.quotedPost.excerpt}</p>
        </div>
      )}

      {/* Top comments preview (human first, AI data-check below with verdict strip & hide option) */}
      {visibleTopComments.length > 0 && (
        <div className="mt-3.5 space-y-2.5 border-l border-line pl-3 text-[12.5px]">
          {visibleTopComments.map((c) => (
            <div key={c.id} className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  {c.authorIsAi ? (
                    <>
                      <BrandTile size="sm" className="!h-4 !w-4 !rounded-[4px]" />
                      <span className="font-semibold text-ink">AIInvest Research</span>
                      <span className="rounded bg-soft px-1 py-0.5 font-mono text-[9.5px] text-secondary">
                        AI
                      </span>
                    </>
                  ) : (
                    <span className="font-semibold text-ink truncate">{c.authorName}</span>
                  )}
                </div>
                {c.authorIsAi && entry.canHideAiReply && !aiHidden && (
                  <button
                    type="button"
                    onClick={() => void handleHideAiReply()}
                    className="inline-flex items-center gap-1 text-[11px] text-muted hover:text-ink cursor-pointer"
                  >
                    <EyeOff className="w-3 h-3" aria-hidden />
                    <span>Ẩn</span>
                  </button>
                )}
              </div>

              {c.authorIsAi && Array.isArray(c.verdicts) && c.verdicts.some((v) => v.systemDisplay) && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono tnum text-[11px] text-secondary">
                  {c.verdicts
                    .filter((v) => v.systemDisplay)
                    .map((v) => (
                      <span key={v.id}>
                        {v.metricLabel} {v.claimedDisplay} →{" "}
                        <strong className={v.verdict === "MISMATCH" ? "text-gold" : "text-teal"}>
                          hệ thống {v.systemDisplay}
                        </strong>
                      </span>
                    ))}
                </div>
              )}

              <p className="text-ink-2 leading-relaxed text-pretty">{c.content}</p>
            </div>
          ))}
        </div>
      )}

      {/* Footer actions + Inline Comments */}
      <footer className="mt-4 space-y-2">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[12.5px] text-secondary">
          <button
            type="button"
            aria-pressed={liked}
            disabled={liking}
            onClick={() => void handleLike()}
            className={`inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              liked ? "text-mineral font-semibold" : "hover:text-ink"
            }`}
          >
            <ThumbsUp className="w-3.5 h-3.5" aria-hidden />
            {likesCount > 0 && <span className="font-mono tnum">{likesCount}</span>}
            <span>Đồng thuận</span>
          </button>

          <button
            type="button"
            onClick={() =>
              onQuotePost({
                postId: entry.id,
                authorName: entry.authorName,
                excerpt: entry.content.slice(0, 180),
                taggedSymbols: entry.taggedSymbols,
                createdAt: entry.createdAt,
              })
            }
            className="inline-flex items-center gap-1.5 hover:text-ink transition-colors cursor-pointer"
          >
            <Quote className="w-3.5 h-3.5" aria-hidden />
            <span>Phản biện{entry.counterCount > 0 ? ` (${entry.counterCount})` : ""}</span>
          </button>

          <button
            type="button"
            aria-expanded={commentsOpen}
            onClick={() => setCommentsOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              commentsOpen ? "text-ink font-medium" : "hover:text-ink"
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" aria-hidden />
            {commentsCount > 0 && <span className="font-mono tnum">{commentsCount}</span>}
            <span>Bàn luận</span>
          </button>
        </div>

        <InlineCommentsDrawer
          initialCount={commentsCount}
          externalOpen={commentsOpen}
          hideTrigger
          isAuthenticated={isAuthenticated}
          canHideAiReply={entry.canHideAiReply && !aiHidden}
          onHideAiReply={handleHideAiReply}
          onCountChange={setCommentsCount}
          onLoadComments={async () => {
            const res = await communityApi.postComments(entry.id)
            return res.comments
          }}
          onSubmitComment={async (text) => communityApi.addPostComment(entry.id, text)}
        />
      </footer>
    </article>
  )
}
