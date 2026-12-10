"use client"

import type { CSSProperties } from "react"
import type {
  CommunityStreamEntry,
  NewsReactionBreakdown,
  NewsReactionVoteType,
  StreamQuotedArticle,
  StreamQuotedPost,
} from "@/lib/api"
import { AiBriefCard } from "./AiBriefCard"
import type { ReaderTabKey } from "./ArticleReaderDialog"
import { DigestCard } from "./DigestCard"
import { MemberPostCard } from "./MemberPostCard"
import { StoryCard } from "./StoryCard"

const DEFERRED_ROW_STYLE: CSSProperties = {
  contentVisibility: "auto",
  containIntrinsicSize: "auto none auto 240px",
}

export function CommunityStream({
  items,
  isAuthenticated,
  isAdmin,
  hasMore,
  loadingMore,
  onLoadMore,
  onSelectSymbol,
  onOpenReader,
  onQuoteArticle,
  onQuotePost,
  onReactionUpdated,
  onReviewPost,
  onNotify,
}: {
  items: CommunityStreamEntry[]
  isAuthenticated: boolean
  isAdmin: boolean
  hasMore: boolean
  loadingMore: boolean
  onLoadMore: () => void
  onSelectSymbol: (symbol: string) => void
  onOpenReader: (docId: number, tab: ReaderTabKey) => void
  onQuoteArticle: (article: StreamQuotedArticle) => void
  onQuotePost: (post: StreamQuotedPost) => void
  onReactionUpdated: (docId: number, myVote: NewsReactionVoteType, reactions: NewsReactionBreakdown) => void
  onReviewPost: (postId: string, action: "APPROVE" | "REJECT") => Promise<void>
  onNotify: (msg: string) => void
}) {
  return (
    <div>
      {items.map((item, idx) => {
        // Strictly defer rendering only for items below the initial fold (idx >= 4)
        const deferStyle = idx >= 4 ? DEFERRED_ROW_STYLE : undefined
        const key = `${item.kind}:${item.id}`

        if (item.kind === "STORY") {
          return (
            <div key={key} style={deferStyle}>
              <StoryCard
                entry={item}
                isAuthenticated={isAuthenticated}
                onSelectSymbol={onSelectSymbol}
                onOpenReader={onOpenReader}
                onQuoteArticle={onQuoteArticle}
                onReactionUpdated={onReactionUpdated}
                onNotify={onNotify}
              />
            </div>
          )
        }

        if (item.kind === "AI_BRIEF") {
          return (
            <div key={key} style={deferStyle}>
              <AiBriefCard
                entry={item}
                isAuthenticated={isAuthenticated}
                isAdmin={isAdmin}
                onSelectSymbol={onSelectSymbol}
                onOpenReader={onOpenReader}
                onQuotePost={onQuotePost}
                onReactionUpdated={onReactionUpdated}
                onReviewPost={onReviewPost}
                onNotify={onNotify}
              />
            </div>
          )
        }

        if (item.kind === "AI_DIGEST") {
          return (
            <div key={key} style={deferStyle}>
              <DigestCard
                entry={item}
                isAuthenticated={isAuthenticated}
                isAdmin={isAdmin}
                onSelectSymbol={onSelectSymbol}
                onQuotePost={onQuotePost}
                onReviewPost={onReviewPost}
                onNotify={onNotify}
              />
            </div>
          )
        }

        return (
          <div key={key} style={deferStyle}>
            <MemberPostCard
              entry={item}
              isAuthenticated={isAuthenticated}
              isAdmin={isAdmin}
              onSelectSymbol={onSelectSymbol}
              onOpenReader={onOpenReader}
              onQuotePost={onQuotePost}
              onReviewPost={onReviewPost}
              onNotify={onNotify}
            />
          </div>
        )
      })}

      {hasMore && (
        <div className="pt-6 text-center">
          <button
            type="button"
            disabled={loadingMore}
            onClick={onLoadMore}
            className="inline-flex h-9 items-center justify-center rounded-[7px] border border-line px-5 text-[13px] font-medium text-secondary hover:border-line-strong hover:text-ink transition-colors cursor-pointer disabled:opacity-50"
          >
            {loadingMore ? "Đang tải thêm thảo luận…" : "Xem thêm trên dòng thảo luận"}
          </button>
        </div>
      )}
    </div>
  )
}
