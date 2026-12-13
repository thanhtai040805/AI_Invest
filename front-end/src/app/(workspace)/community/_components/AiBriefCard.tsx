"use client"

import { useState } from "react"
import { BookOpen, MessageSquare, Pin, Quote, ThumbsUp } from "lucide-react"
import { BrandTile } from "@/components/BrandMark"
import { PercentChange, fmt } from "@/components/ui"
import {
  communityApi,
  extractApiErrorMessage,
  type NewsReactionBreakdown,
  type NewsReactionVoteType,
  type StreamPostEntry,
  type StreamQuotedPost,
} from "@/lib/api"
import { BlindVoteStrip } from "./BlindVoteStrip"
import { DraftReviewBar } from "./DraftReviewBar"
import { InlineCommentsDrawer } from "./InlineCommentsDrawer"
import { formatDecimalVi, formatEditorialTimeVi, formatSourceLabel } from "./editorialUtils"
import type { ReaderTabKey } from "./ArticleReaderDialog"

const FORMAT_LABELS: Record<string, string> = {
  SESSION_BRIEF: "Điểm tin đầu phiên",
  SIGNAL_BRIEF: "Tín hiệu dữ liệu",
  COUNTER_THESIS: "Góc nhìn phản biện",
  EVENT_STUDY: "Lịch sử sự kiện",
  SECTOR_SYNTHESIS: "Bức tranh ngành",
}

export function AiBriefCard({
  entry,
  isAuthenticated,
  isAdmin,
  onSelectSymbol,
  onOpenReader,
  onQuotePost,
  onReactionUpdated,
  onReviewPost,
  onNotify,
}: {
  entry: StreamPostEntry
  isAuthenticated: boolean
  isAdmin: boolean
  onSelectSymbol: (symbol: string) => void
  onOpenReader: (docId: number, tab: ReaderTabKey) => void
  onQuotePost: (post: StreamQuotedPost) => void
  onReactionUpdated: (docId: number, myVote: NewsReactionVoteType, reactions: NewsReactionBreakdown) => void
  onReviewPost: (postId: string, action: "APPROVE" | "REJECT") => Promise<void>
  onNotify: (msg: string) => void
}) {
  const [liked, setLiked] = useState(entry.likedByMe)
  const [likesCount, setLikesCount] = useState(entry.likesCount)
  const [liking, setLiking] = useState(false)
  const [voting, setVoting] = useState(false)
  const [localVote, setLocalVote] = useState<NewsReactionVoteType | null>(entry.myVote)
  const [localReactions, setLocalReactions] = useState<NewsReactionBreakdown | null>(entry.reactions)
  const [commentsOpen, setCommentsOpen] = useState(false)
  const [commentsCount, setCommentsCount] = useState(entry.commentsCount)

  const handleLike = async () => {
    if (!isAuthenticated) {
      onNotify("Đăng nhập để bày tỏ đồng thuận với phân tích này.")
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

  const handleVote = async (vote: NewsReactionVoteType) => {
    if (!entry.quotedArticle) return
    if (!isAuthenticated) {
      onNotify("Đăng nhập để đánh giá tác động cơ bản.")
      return
    }
    if (voting) return
    setVoting(true)
    try {
      const res = await communityApi.voteNews(entry.quotedArticle.docId, vote)
      setLocalVote(res.myVote)
      setLocalReactions(res.reactions)
      onReactionUpdated(entry.quotedArticle.docId, res.myVote, res.reactions)
    } catch (err) {
      onNotify(extractApiErrorMessage(err, "Không thể lưu nhận định."))
    } finally {
      setVoting(false)
    }
  }

  const formatLabel = entry.format ? FORMAT_LABELS[entry.format] : null
  const val = entry.liveValuation ?? entry.dataSnapshot
  const paragraphs = entry.content
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)

  return (
    <article className="py-6 border-b border-line first:pt-4">
      {isAdmin && entry.status !== "PUBLISHED" && (
        <DraftReviewBar
          postId={entry.id}
          status={entry.status}
          criticAvg={entry.criticAvg}
          moderationFlags={entry.moderationFlags}
          onReview={onReviewPost}
        />
      )}

      {/* Calm unified AIInvest Research byline (zero sparkles) */}
      <header className="flex items-center justify-between gap-2 text-[12.5px]">
        <div className="flex items-center gap-2 min-w-0">
          <BrandTile size="sm" className="!h-6 !w-6 !rounded-[6px]" />
          <span className="font-semibold text-ink truncate">AIInvest Research</span>
          <span className="rounded bg-soft px-1.5 py-0.5 font-mono text-[10px] font-medium text-secondary">
            AI
          </span>
          {formatLabel && (
            <>
              <span className="text-muted hidden sm:inline">·</span>
              <span className="text-secondary hidden sm:inline truncate">{formatLabel}</span>
            </>
          )}
          {entry.pinned && (
            <span className="inline-flex items-center gap-1 text-[11px] text-mineral font-medium">
              <Pin className="w-3 h-3" aria-hidden />
              <span>Ghim</span>
            </span>
          )}
        </div>
        <time dateTime={entry.createdAt} className="font-mono tnum text-[11.5px] text-muted shrink-0">
          {formatEditorialTimeVi(entry.createdAt)}
        </time>
      </header>

      {/* Optional headline + prose */}
      <div className="mt-3 space-y-2.5 max-w-[68ch]">
        {entry.headline && (
          <h2 className="font-serif text-[19px] sm:text-[20px] font-semibold leading-[1.32] tracking-[-0.012em] text-ink text-balance">
            {entry.headline}
          </h2>
        )}
        <div className="space-y-2.5 text-[14.5px] leading-[1.68] text-ink-2 text-pretty">
          {paragraphs.map((p, idx) => (
            <p key={idx} className={idx === 0 && !entry.headline ? "text-ink font-medium" : ""}>
              {p}
            </p>
          ))}
        </div>
      </div>

      {/* Inline valuation strip for primary tagged symbol */}
      {(entry.taggedSymbols.length > 0 || val) && (
        <div className="mt-3.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] font-mono tnum text-secondary">
          {entry.taggedSymbols.slice(0, 4).map((sym) => (
            <button
              key={sym}
              type="button"
              onClick={() => onSelectSymbol(sym)}
              className="font-semibold text-mineral hover:underline cursor-pointer"
            >
              ${sym}
            </button>
          ))}
          {val && (
            <>
              {val.price != null && (
                <span className="text-ink font-semibold">{fmt(Math.round(val.price))}đ</span>
              )}
              {val.changePct != null && <PercentChange value={val.changePct} arrow={false} />}
              {val.pe != null && <span>P/E {formatDecimalVi(val.pe, 1)}x</span>}
              {val.pb != null && <span>P/B {formatDecimalVi(val.pb, 2)}x</span>}
              {val.roe != null && <span>ROE {formatDecimalVi(val.roe, 1)}%</span>}
            </>
          )}
        </div>
      )}

      {/* Quoted primary article (editorial left-rule pull quote, no box-in-box) */}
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
            className="inline-flex items-center gap-1 text-[12px] font-medium text-mineral hover:underline shrink-0 cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5" aria-hidden />
            <span>Đọc bài &amp; BCTC</span>
          </button>
        </div>
      )}

      {/* Blind-until-voted 3-way consensus when linked to an article */}
      {localReactions && entry.quotedArticle && (
        <div className="mt-4">
          <BlindVoteStrip
            reactions={localReactions}
            myVote={localVote}
            busy={voting}
            onVote={(v) => void handleVote(v)}
          />
        </div>
      )}

      {/* Top 2 human-first comments preview */}
      {entry.topComments.length > 0 && (
        <div className="mt-3.5 space-y-1.5 border-l border-line pl-3 text-[12.5px] text-secondary">
          {entry.topComments.map((c) => (
            <p key={c.id} className="leading-relaxed line-clamp-2">
              <strong className="font-semibold text-ink mr-1.5">{c.authorName}</strong>
              <span>{c.content}</span>
            </p>
          ))}
        </div>
      )}

      {/* Footer actions + inline comments */}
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
                excerpt: (entry.headline || entry.content).slice(0, 180),
                taggedSymbols: entry.taggedSymbols,
                createdAt: entry.createdAt,
              })
            }
            className="inline-flex items-center gap-1.5 hover:text-ink transition-colors cursor-pointer"
          >
            <Quote className="w-3.5 h-3.5" aria-hidden />
            <span>Phản biện{entry.counterCount > 0 ? ` (${entry.counterCount})` : ""}</span>
          </button>

          {entry.quotedArticle && (
            <button
              type="button"
              onClick={() => onOpenReader(entry.quotedArticle!.docId, "ai")}
              className="hover:text-mineral transition-colors cursor-pointer"
            >
              Phân tích sâu
            </button>
          )}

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
