"use client"

import { BookOpen, ChevronDown, FileSearch, Repeat2 } from "lucide-react"
import type { StreamQuotedArticle, WireFilterType, WireItemDto } from "@/lib/api"
import { EVENT_CATEGORY_META } from "./AiAnalysisSection"
import type { ReaderTabKey } from "./ArticleReaderDialog"
import { formatSourceLabel } from "./editorialUtils"
import { formatSocialTimeVi } from "./mediaClientUtils"

/**
 * Dedicated centered "Tin thị trường" tab view replacing the removed right sidebar.
 * Keeps live news accessible on demand inside the same calm 640px reading column.
 */
export function NewsTabList({
  filter,
  items,
  adminFilings,
  adminFilingsCount,
  loading,
  hasMore,
  loadingMore,
  onChangeFilter,
  onSelectSymbol,
  onOpenReader,
  onQuoteArticle,
  onLoadMore,
}: {
  filter: WireFilterType
  items: WireItemDto[]
  adminFilings: WireItemDto[]
  adminFilingsCount: number
  loading: boolean
  hasMore: boolean
  loadingMore: boolean
  onChangeFilter: (next: WireFilterType) => void
  onSelectSymbol: (sym: string) => void
  onOpenReader: (docId: number, tab: ReaderTabKey) => void
  onQuoteArticle: (article: StreamQuotedArticle) => void
  onLoadMore: () => void
}) {
  return (
    <section aria-label="Tin thị trường" className="space-y-4">
      <div className="flex items-center justify-between px-1">
        <p className="text-[12.5px] text-secondary">
          Tin tức đã lọc nhiễu hành chính · Bấm để đọc toàn văn cùng BCTC 4 quý
        </p>
        <div className="inline-flex rounded-full border border-line bg-surface p-0.5 text-[12px]">
          <button
            type="button"
            onClick={() => onChangeFilter("material")}
            className={`rounded-full px-3 py-1 cursor-pointer ${
              filter === "material"
                ? "bg-soft font-semibold text-ink"
                : "text-secondary hover:text-ink"
            }`}
          >
            Trọng yếu
          </button>
          <button
            type="button"
            onClick={() => onChangeFilter("all")}
            className={`rounded-full px-3 py-1 cursor-pointer ${
              filter === "all" ? "bg-soft font-semibold text-ink" : "text-secondary hover:text-ink"
            }`}
          >
            Tất cả
          </button>
        </div>
      </div>

      {loading && items.length === 0 ? (
        <div className="space-y-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="rounded-2xl border border-line bg-surface p-4 space-y-2">
              <div className="h-3.5 w-32 rounded bg-soft animate-pulse" />
              <div className="h-4 w-5/6 rounded bg-soft animate-pulse" />
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface p-8 text-center text-[13.5px] text-secondary">
          Chưa có tin thị trường phù hợp với bộ lọc hiện tại.
        </div>
      ) : (
        <div className="space-y-3">
          {items.map((item) => {
            const isMacro = item.symbol === "GENERAL" || item.symbol === "MACRO"
            const cat = EVENT_CATEGORY_META[item.eventCategory]
            return (
              <article
                key={item.docId}
                className="rounded-2xl border border-line bg-surface p-4 transition-colors hover:border-line-strong"
              >
                <div className="flex items-center justify-between gap-2 text-[11.5px] text-muted">
                  <div className="flex items-center gap-2 min-w-0">
                    {!isMacro ? (
                      <button
                        type="button"
                        onClick={() => onSelectSymbol(item.symbol)}
                        className="font-mono font-semibold text-mineral hover:underline cursor-pointer"
                      >
                        ${item.symbol}
                      </button>
                    ) : (
                      <span className="font-mono font-semibold text-secondary">VĨ MÔ</span>
                    )}
                    <span className="rounded bg-soft px-1.5 py-0.5 text-[10.5px] text-secondary">
                      {cat?.shortLabel || "Tin tức"}
                    </span>
                    <span className="truncate">· {formatSourceLabel(item.source)}</span>
                  </div>
                  <time dateTime={item.publishedAt} className="font-mono tnum shrink-0">
                    {formatSocialTimeVi(item.publishedAt)}
                  </time>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenReader(item.docId, "article")}
                  className="mt-1.5 block text-left text-[15px] font-semibold leading-[1.4] text-ink hover:text-mineral transition-colors cursor-pointer"
                >
                  {item.title}
                </button>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line/60 pt-2.5 text-[12px]">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onOpenReader(item.docId, "article")}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium text-secondary hover:bg-soft hover:text-ink cursor-pointer"
                    >
                      <BookOpen className="h-3.5 w-3.5" aria-hidden />
                      <span>Đọc &amp; BCTC</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenReader(item.docId, "ai")}
                      className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium text-mineral hover:bg-mineral/10 cursor-pointer"
                    >
                      <FileSearch className="h-3.5 w-3.5" aria-hidden />
                      <span>Phân tích AI</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onQuoteArticle({
                        docId: item.docId,
                        symbol: item.symbol,
                        title: item.title,
                        source: item.source,
                        publishedAt: item.publishedAt,
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium text-secondary hover:bg-soft hover:text-ink cursor-pointer"
                  >
                    <Repeat2 className="h-3.5 w-3.5" aria-hidden />
                    <span>Trích dẫn</span>
                  </button>
                </div>
              </article>
            )
          })}
        </div>
      )}

      {/* Collapsible native <details> for routine administrative filings */}
      {filter === "material" && adminFilingsCount > 0 && (
        <details className="group rounded-2xl border border-line bg-surface px-4 py-3 text-[12.5px]">
          <summary className="flex cursor-pointer list-none items-center justify-between font-medium text-secondary hover:text-ink">
            <span>Công bố thông tin hành chính ({adminFilingsCount})</span>
            <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <div className="mt-3 divide-y divide-line/60 border-t border-line/60">
            {adminFilings.map((f) => (
              <button
                key={f.docId}
                type="button"
                onClick={() => onOpenReader(f.docId, "article")}
                className="flex w-full items-baseline justify-between gap-3 py-2 text-left hover:text-mineral cursor-pointer"
              >
                <span className="truncate text-ink-2">
                  <strong className="mr-1.5 font-mono text-[11.5px] text-mineral">
                    {f.symbol === "GENERAL" ? "CBTT" : `$${f.symbol}`}
                  </strong>
                  {f.title}
                </span>
                <span className="font-mono text-[11px] text-muted shrink-0">
                  {formatSocialTimeVi(f.publishedAt)}
                </span>
              </button>
            ))}
          </div>
        </details>
      )}

      {hasMore && (
        <div className="pt-1 text-center">
          <button
            type="button"
            disabled={loadingMore}
            onClick={onLoadMore}
            className="inline-flex h-9 items-center justify-center rounded-full border border-line bg-surface px-5 text-[13px] font-medium text-ink-2 hover:border-line-strong hover:text-ink disabled:opacity-50 cursor-pointer"
          >
            {loadingMore ? "Đang tải thêm…" : "Xem thêm tin thị trường"}
          </button>
        </div>
      )}
    </section>
  )
}
