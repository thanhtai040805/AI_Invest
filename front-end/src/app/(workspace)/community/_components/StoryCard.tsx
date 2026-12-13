"use client"

import { useState } from "react"
import { BookOpen, ChevronRight, FileSearch, MessageSquare, Quote } from "lucide-react"
import { PercentChange, fmt } from "@/components/ui"
import {
  communityApi,
  extractApiErrorMessage,
  type NewsReactionBreakdown,
  type NewsReactionVoteType,
  type StreamQuotedArticle,
  type StreamStoryEntry,
} from "@/lib/api"
import { EVENT_CATEGORY_META } from "./AiAnalysisSection"
import type { ReaderTabKey } from "./ArticleReaderDialog"
import { BlindVoteStrip } from "./BlindVoteStrip"
import { InlineCommentsDrawer } from "./InlineCommentsDrawer"
import { formatDecimalVi, formatEditorialTimeVi, formatSourceLabel, scrubEditorialText } from "./editorialUtils"

const STORY_TYPE_LABEL: Record<string, string> = {
  TICKER_TIMELINE: "Chuỗi sự kiện",
  SECTOR_THEME: "Xu hướng ngành",
}

export function StoryCard({
  entry,
  isAuthenticated,
  onSelectSymbol,
  onOpenReader,
  onQuoteArticle,
  onReactionUpdated,
  onNotify,
}: {
  entry: StreamStoryEntry
  isAuthenticated: boolean
  onSelectSymbol: (symbol: string) => void
  onOpenReader: (docId: number, tab: ReaderTabKey) => void
  onQuoteArticle: (article: StreamQuotedArticle) => void
  onReactionUpdated: (docId: number, myVote: NewsReactionVoteType, reactions: NewsReactionBreakdown) => void
  onNotify: (msg: string) => void
}) {
  const [voting, setVoting] = useState(false)
  const [localVote, setLocalVote] = useState<NewsReactionVoteType | null>(entry.myVote)
  const [localReactions, setLocalReactions] = useState<NewsReactionBreakdown>(entry.reactions)
  const [commentsOpen, setCommentsOpen] = useState(false)
  const [commentsCount, setCommentsCount] = useState(entry.commentsCount)
  const cleanedWhy = scrubEditorialText(entry.why, entry.headline)

  const primarySymbol = entry.symbols[0] ?? "GENERAL"
  const isMacro = primarySymbol === "GENERAL" || primarySymbol === "MACRO"
  const catMeta = EVENT_CATEGORY_META[entry.eventCategory]
  const storyLabel = STORY_TYPE_LABEL[entry.storyType]

  const handleVote = async (vote: NewsReactionVoteType) => {
    if (!entry.primaryDocId) return
    if (!isAuthenticated) {
      onNotify("Đăng nhập để đánh giá tác động cơ bản.")
      return
    }
    if (voting) return
    setVoting(true)
    try {
      const res = await communityApi.voteNews(entry.primaryDocId, vote)
      setLocalVote(res.myVote)
      setLocalReactions(res.reactions)
      onReactionUpdated(entry.primaryDocId, res.myVote, res.reactions)
    } catch (err) {
      onNotify(extractApiErrorMessage(err, "Không thể lưu nhận định."))
    } finally {
      setVoting(false)
    }
  }

  return (
    <article className="py-6 border-b border-line first:pt-4">
      {/* Compact single-line meta */}
      <header className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-secondary">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
          {isMacro ? (
            <span className="font-semibold text-ink">{entry.industry || "Thị trường & Vĩ mô"}</span>
          ) : (
            entry.symbols.slice(0, 3).map((sym) => (
              <button
                key={sym}
                type="button"
                onClick={() => onSelectSymbol(sym)}
                className="font-mono text-[13px] font-bold text-mineral hover:underline cursor-pointer"
              >
                ${sym}
              </button>
            ))
          )}
          <span className="text-muted">·</span>
          <span>{storyLabel || catMeta?.shortLabel || "Sự kiện"}</span>
          <span className="text-muted">·</span>
          <span>{formatSourceLabel(entry.primarySource)}</span>
          {entry.sourceCount > 1 && (
            <>
              <span className="text-muted">·</span>
              <span className="font-mono tnum text-muted">{entry.sourceCount} nguồn</span>
            </>
          )}
        </div>
        <time dateTime={entry.createdAt} className="font-mono tnum text-[11.5px] text-muted shrink-0">
          {formatEditorialTimeVi(entry.createdAt)}
        </time>
      </header>

      {/* Editorial headline */}
      <h2 className="mt-2 font-serif text-[19px] sm:text-[20px] font-semibold leading-[1.32] tracking-[-0.012em] text-ink text-balance max-w-[66ch]">
        {entry.primaryDocId ? (
          <button
            type="button"
            onClick={() => onOpenReader(entry.primaryDocId!, "article")}
            className="text-left hover:text-mineral transition-colors cursor-pointer"
          >
            {entry.headline}
          </button>
        ) : (
          entry.headline
        )}
      </h2>

      {/* 1-line why (scrubbed against CafeF duplicate sapo & mid-word slices) */}
      {cleanedWhy && (
        <p className="mt-1.5 text-[14px] leading-[1.6] text-secondary text-pretty max-w-[66ch]">
          {cleanedWhy}
        </p>
      )}

      {/* Inline valuation bar */}
      {entry.valuation && !isMacro && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tnum text-[12px] text-secondary">
          {entry.valuation.price != null && (
            <span className="font-semibold text-ink">{fmt(Math.round(entry.valuation.price))}đ</span>
          )}
          {entry.valuation.changePct != null && <PercentChange value={entry.valuation.changePct} arrow={false} />}
          {entry.valuation.pe != null && <span>P/E {formatDecimalVi(entry.valuation.pe, 1)}x</span>}
          {entry.valuation.pb != null && <span>P/B {formatDecimalVi(entry.valuation.pb, 2)}x</span>}
          {entry.valuation.roe != null && <span>ROE {formatDecimalVi(entry.valuation.roe, 1)}%</span>}
        </div>
      )}

      {/* Native <details> disclosure for multi-event timelines / cross-source clusters */}
      {entry.timelineDocs.length > 1 && (
        <details className="mt-3 group">
          <summary className="list-none inline-flex items-center gap-1.5 text-[12px] font-medium text-secondary hover:text-ink cursor-pointer select-none">
            <ChevronRight
              className="w-3.5 h-3.5 text-muted transition-transform duration-200 group-open:rotate-90"
              aria-hidden
            />
            <span>Xem {entry.timelineDocs.length} tin cùng mạch sự kiện</span>
          </summary>
          <ul className="mt-2 ml-4 pl-3 border-l border-line space-y-1.5 text-[12.5px]">
            {entry.timelineDocs.map((d) => (
              <li key={d.docId} className="flex items-baseline justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onOpenReader(d.docId, "article")}
                  className="text-left text-ink-2 hover:text-mineral transition-colors cursor-pointer truncate"
                >
                  {d.title}
                </button>
                <span className="text-[11px] font-mono tnum text-muted shrink-0">
                  {formatSourceLabel(d.source)}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {/* Blind 3-way consensus */}
      {entry.primaryDocId && (
        <div className="mt-3.5">
          <BlindVoteStrip
            reactions={localReactions}
            myVote={localVote}
            busy={voting}
            onVote={(v) => void handleVote(v)}
          />
        </div>
      )}

      {/* Actions + Inline Comments */}
      {entry.primaryDocId && (
        <footer className="mt-4 space-y-2">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-[12.5px] text-secondary">
            <button
              type="button"
              onClick={() => onOpenReader(entry.primaryDocId!, "article")}
              className="inline-flex items-center gap-1.5 font-medium text-ink hover:text-mineral transition-colors cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5" aria-hidden />
              <span>Đọc bài &amp; BCTC</span>
            </button>

            <button
              type="button"
              onClick={() => onOpenReader(entry.primaryDocId!, "ai")}
              className="inline-flex items-center gap-1.5 hover:text-mineral transition-colors cursor-pointer"
            >
              <FileSearch className="w-3.5 h-3.5" aria-hidden />
              <span>Phân tích AI</span>
            </button>

            <button
              type="button"
              onClick={() =>
                onQuoteArticle({
                  docId: entry.primaryDocId!,
                  symbol: primarySymbol,
                  title: entry.headline,
                  source: entry.primarySource,
                  publishedAt: entry.createdAt,
                })
              }
              className="inline-flex items-center gap-1.5 hover:text-ink transition-colors cursor-pointer"
            >
              <Quote className="w-3.5 h-3.5" aria-hidden />
              <span>Trích dẫn</span>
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
              const res = await communityApi.newsComments(entry.primaryDocId!)
              return res.comments
            }}
            onSubmitComment={async (text) => {
              const res = await communityApi.addNewsComment(entry.primaryDocId!, text)
              return res.comment
            }}
          />
        </footer>
      )}
    </article>
  )
}
