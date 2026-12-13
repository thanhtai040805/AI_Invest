"use client"

import { useState } from "react"
import { ArrowUpRight, BookOpen, Repeat2 } from "lucide-react"
import { Link } from "@/lib/router"
import { fmt } from "@/components/ui"
import type { StreamQuotedArticle, StreamStoryEntry } from "@/lib/api"
import { EVENT_CATEGORY_META } from "./AiAnalysisSection"
import type { ReaderTabKey } from "./ArticleReaderDialog"
import { formatDecimalVi, formatSourceLabel, scrubEditorialText } from "./editorialUtils"
import { formatSocialTimeVi } from "./mediaClientUtils"

/**
 * Clean elevated curated Story card interleaved gently inside the 760px centered feed.
 * Features real editorial thumbnail and directs deep enterprise research cleanly to /research-chat.
 */
export function SocialStoryCard({
  entry,
  onSelectSymbol,
  onOpenReader,
  onQuoteArticle,
}: {
  entry: StreamStoryEntry
  onSelectSymbol: (symbol: string) => void
  onOpenReader: (docId: number, tab: ReaderTabKey) => void
  onQuoteArticle: (article: StreamQuotedArticle) => void
}) {
  const [imgFailed, setImgFailed] = useState(false)
  const primarySym = entry.symbols[0] ?? null
  const isMacro = !primarySym || primarySym === "GENERAL" || primarySym === "MACRO"
  const cat = EVENT_CATEGORY_META[entry.eventCategory]
  const cleanWhy = scrubEditorialText(entry.why, entry.headline)
  const docId = entry.primaryDocId ?? entry.docIds[0] ?? null
  const showCover = Boolean(entry.coverImage) && !imgFailed

  return (
    <article
      className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
      aria-label={entry.headline}
    >
      <header className="flex items-center justify-between gap-2 text-[12px] text-muted">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="rounded-md bg-soft px-2 py-0.5 text-[11px] font-medium text-secondary">
            {cat?.shortLabel || "Tin thị trường"}
          </span>
          {!isMacro && primarySym && (
            <button
              type="button"
              onClick={() => onSelectSymbol(primarySym)}
              className="font-mono font-semibold text-mineral hover:underline cursor-pointer"
            >
              ${primarySym}
            </button>
          )}
          <span>·</span>
          <span className="truncate">{formatSourceLabel(entry.primarySource)}</span>
          {entry.sourceCount > 1 && <span>(+{entry.sourceCount - 1} nguồn)</span>}
        </div>
        <time dateTime={entry.createdAt} className="font-mono tnum shrink-0">
          {formatSocialTimeVi(entry.createdAt)}
        </time>
      </header>

      <div className="mt-3 flex items-start gap-4">
        <div className="min-w-0 flex-1 space-y-2">
          {docId ? (
            <button
              type="button"
              onClick={() => onOpenReader(docId, "article")}
              className="text-left group cursor-pointer"
            >
              <h3 className="font-serif text-[18.5px] font-semibold leading-[1.35] text-ink group-hover:text-mineral transition-colors text-balance">
                {entry.headline}
              </h3>
            </button>
          ) : (
            <h3 className="font-serif text-[18.5px] font-semibold leading-[1.35] text-ink text-balance">
              {entry.headline}
            </h3>
          )}

          {cleanWhy && (
            <p className="line-clamp-3 text-[14px] leading-[1.6] text-ink-2 text-pretty">
              {cleanWhy}
            </p>
          )}

          {!isMacro && primarySym && entry.valuation && entry.valuation.price != null && (
            <div className="inline-flex flex-wrap items-center gap-2 rounded-lg bg-soft/45 px-2.5 py-1 font-mono tnum text-[12px] text-secondary">
              <span className="font-semibold text-ink">${primarySym}</span>
              <span>{fmt(entry.valuation.price)} đ</span>
              {entry.valuation.changePct != null && (
                <span
                  className={
                    entry.valuation.changePct > 0
                      ? "text-gain"
                      : entry.valuation.changePct < 0
                        ? "text-loss"
                        : "text-muted"
                  }
                >
                  {entry.valuation.changePct > 0 ? "+" : ""}
                  {formatDecimalVi(entry.valuation.changePct, 2)}%
                </span>
              )}
              {entry.valuation.pe != null && (
                <span>· P/E {formatDecimalVi(entry.valuation.pe, 1)}x</span>
              )}
            </div>
          )}
        </div>

        {showCover && (
          <button
            type="button"
            onClick={() => docId && onOpenReader(docId, "article")}
            className="hidden sm:block h-24 w-36 shrink-0 overflow-hidden rounded-xl border border-line bg-soft/40 cursor-pointer"
            aria-label="Mở bài viết gốc"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={entry.coverImage!}
              alt=""
              loading="lazy"
              decoding="async"
              onError={() => setImgFailed(true)}
              className="h-full w-full object-cover transition-transform duration-200 hover:scale-[1.03]"
            />
          </button>
        )}
      </div>

      {docId && (
        <footer className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-line/70 pt-3 text-[12.5px]">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onOpenReader(docId, "article")}
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-medium text-secondary hover:bg-soft hover:text-ink cursor-pointer"
            >
              <BookOpen className="h-3.5 w-3.5" aria-hidden />
              <span>Đọc &amp; BCTC</span>
            </button>
            <Link
              to={!isMacro && primarySym ? `/research-chat?symbol=${encodeURIComponent(primarySym)}` : "/research-chat"}
              className="inline-flex items-center gap-1 rounded-full px-3 py-1.5 font-medium text-mineral hover:bg-mineral/10"
            >
              <span>Hỏi AI Doanh Nghiệp</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>

          <button
            type="button"
            onClick={() =>
              onQuoteArticle({
                docId,
                symbol: primarySym || "GENERAL",
                title: entry.headline,
                source: entry.primarySource,
                coverImage: entry.coverImage ?? null,
                publishedAt: entry.createdAt,
              })
            }
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 font-medium text-secondary hover:bg-soft hover:text-ink cursor-pointer"
          >
            <Repeat2 className="h-3.5 w-3.5" aria-hidden />
            <span>Trích dẫn</span>
          </button>
        </footer>
      )}
    </article>
  )
}
