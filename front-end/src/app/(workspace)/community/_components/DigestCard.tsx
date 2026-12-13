"use client"

import { useState } from "react"
import { MessageSquare, Quote, ThumbsUp } from "lucide-react"
import { BrandTile } from "@/components/BrandMark"
import {
  communityApi,
  extractApiErrorMessage,
  type StreamPostEntry,
  type StreamQuotedPost,
} from "@/lib/api"
import { DraftReviewBar } from "./DraftReviewBar"
import { InlineCommentsDrawer } from "./InlineCommentsDrawer"
import { formatEditorialTimeVi } from "./editorialUtils"
import { parseDigestContent } from "./streamUtils"

const DIGEST_LABELS: Record<string, string> = {
  INSIDER_WEEKLY: "Tổng hợp Giao dịch Nội bộ",
  DIVIDEND_WEEKLY: "Lịch Cổ tức tuần tới",
  FOREIGN_FLOW_WEEKLY: "Dòng tiền Khối ngoại tuần",
}

export function DigestCard({
  entry,
  isAuthenticated,
  isAdmin,
  onSelectSymbol,
  onQuotePost,
  onReviewPost,
  onNotify,
}: {
  entry: StreamPostEntry
  isAuthenticated: boolean
  isAdmin: boolean
  onSelectSymbol: (symbol: string) => void
  onQuotePost: (post: StreamQuotedPost) => void
  onReviewPost: (postId: string, action: "APPROVE" | "REJECT") => Promise<void>
  onNotify: (msg: string) => void
}) {
  const [liked, setLiked] = useState(entry.likedByMe)
  const [likesCount, setLikesCount] = useState(entry.likesCount)
  const [liking, setLiking] = useState(false)
  const [commentsOpen, setCommentsOpen] = useState(false)
  const [commentsCount, setCommentsCount] = useState(entry.commentsCount)

  const parsed = parseDigestContent(entry.content)
  const digestLabel = (entry.digestType && DIGEST_LABELS[entry.digestType]) || "Tổng hợp dữ liệu định kỳ"

  const handleLike = async () => {
    if (!isAuthenticated) {
      onNotify("Đăng nhập để đồng thuận bản tổng hợp này.")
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

      <header className="flex items-center justify-between gap-2 text-[12.5px]">
        <div className="flex items-center gap-2 min-w-0">
          <BrandTile size="sm" className="!h-6 !w-6 !rounded-[6px]" />
          <span className="font-semibold text-ink truncate">AIInvest Research</span>
          <span className="rounded bg-soft px-1.5 py-0.5 font-mono text-[10px] font-medium text-secondary">
            AI
          </span>
          <span className="text-muted hidden sm:inline">·</span>
          <span className="text-secondary hidden sm:inline truncate">{digestLabel}</span>
        </div>
        <time dateTime={entry.createdAt} className="font-mono tnum text-[11.5px] text-muted shrink-0">
          {formatEditorialTimeVi(entry.createdAt)}
        </time>
      </header>

      <div className="mt-3 space-y-3.5">
        {entry.headline && (
          <h2 className="font-serif text-[18.5px] sm:text-[19.5px] font-semibold leading-[1.32] text-ink text-balance max-w-[66ch]">
            {entry.headline}
          </h2>
        )}

        {parsed.intro && (
          <p className="text-[14px] leading-[1.66] text-ink-2 text-pretty max-w-[68ch]">
            {parsed.intro}
          </p>
        )}

        {/* Crisp frameless hairline Markdown table */}
        {parsed.table && (
          <div className="overflow-x-auto border-y border-line py-1">
            <table className="w-full text-left border-collapse text-[12.5px]">
              <thead>
                <tr className="border-b border-line text-muted">
                  {parsed.table.headers.map((h, i) => (
                    <th
                      key={i}
                      className={`py-2 font-medium whitespace-nowrap ${
                        i === 0 ? "pr-3" : i === parsed.table!.headers.length - 1 ? "pl-3 text-right" : "px-2.5"
                      }`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {parsed.table.rows.map((row, rIdx) => (
                  <tr key={rIdx}>
                    {row.map((cell, cIdx) => {
                      const tickerMatch = cell.match(/^\$([A-Z0-9]{2,6})$/)
                      const looksNumeric = /^[+-]?\d[\d.,\s%xđ₫tỷtr]*$/i.test(cell)
                      return (
                        <td
                          key={cIdx}
                          className={`py-2 align-top ${
                            cIdx === 0
                              ? "pr-3 font-medium"
                              : cIdx === row.length - 1
                                ? "pl-3 text-right"
                                : "px-2.5"
                          } ${looksNumeric ? "font-mono tnum text-ink" : "text-ink-2"}`}
                        >
                          {tickerMatch ? (
                            <button
                              type="button"
                              onClick={() => onSelectSymbol(tickerMatch[1])}
                              className="font-mono font-semibold text-mineral hover:underline cursor-pointer"
                            >
                              {cell}
                            </button>
                          ) : (
                            cell
                          )}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {parsed.outro && (
          <p className="text-[14px] leading-[1.66] text-ink-2 text-pretty max-w-[68ch]">
            {parsed.outro}
          </p>
        )}
      </div>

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
                excerpt: (entry.headline || parsed.intro || entry.content).slice(0, 180),
                taggedSymbols: entry.taggedSymbols,
                createdAt: entry.createdAt,
              })
            }
            className="inline-flex items-center gap-1.5 hover:text-ink transition-colors cursor-pointer"
          >
            <Quote className="w-3.5 h-3.5" aria-hidden />
            <span>Trích dẫn thảo luận</span>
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
