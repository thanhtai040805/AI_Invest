"use client"

import { ChevronRight, CornerUpRight } from "lucide-react"
import { Link } from "@/lib/router"
import { PlanIdentityBadge } from "@/components/billing/PlanIdentityBadge"
import { PercentChange } from "@/components/ui"
import type {
  FundamentalAnalystRank,
  LiveNewsWireResponse,
  StreamQuotedArticle,
  WireFilterType,
  WireItemDto,
} from "@/lib/api"
import { formatWireClockVi } from "./streamUtils"

export interface FocusTickerItem {
  symbol: string
  changePct: number | null
}

function WireRow({
  item,
  onSelectSymbol,
  onOpenReader,
  onQuoteArticle,
}: {
  item: WireItemDto
  onSelectSymbol: (symbol: string) => void
  onOpenReader: (docId: number) => void
  onQuoteArticle: (article: StreamQuotedArticle) => void
}) {
  const isMacro = item.symbol === "GENERAL" || item.symbol === "MACRO"
  const displayTitle = !isMacro
    ? item.title.replace(new RegExp(`^${item.symbol}\\s*:\\s*`, "i"), "").trim()
    : item.title

  return (
    <li className="group flex items-center gap-2 py-2 border-b border-line/70 last:border-b-0 min-w-0">
      <time
        dateTime={item.publishedAt}
        className="font-mono tnum text-[11px] text-muted w-9 shrink-0"
      >
        {formatWireClockVi(item.publishedAt)}
      </time>

      {isMacro ? (
        <span className="font-mono text-[11px] font-medium text-secondary w-11 shrink-0 truncate">
          VĨ MÔ
        </span>
      ) : (
        <button
          type="button"
          onClick={() => onSelectSymbol(item.symbol)}
          className="font-mono text-[11.5px] font-semibold text-mineral hover:underline w-11 text-left shrink-0 truncate cursor-pointer"
          title={`Lọc theo $${item.symbol}`}
        >
          ${item.symbol}
        </button>
      )}

      <button
        type="button"
        onClick={() => onOpenReader(item.docId)}
        title={item.title}
        className="flex-1 min-w-0 text-left text-[12.5px] leading-snug text-ink-2 hover:text-ink truncate transition-colors cursor-pointer"
      >
        {displayTitle}
      </button>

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
        aria-label={`Trích dẫn tin ${item.title}`}
        title="Trích dẫn sang bài viết"
        className="inline-flex items-center justify-center w-6 h-6 rounded-[5px] text-muted hover:text-mineral hover:bg-soft shrink-0 transition-colors cursor-pointer"
      >
        <CornerUpRight className="w-3.5 h-3.5" aria-hidden />
      </button>
    </li>
  )
}

export function NewsWireRail({
  wire,
  wireLoading,
  wireFilter,
  activeSymbol,
  focusTickers,
  analysts,
  onChangeFilter,
  onSelectSymbol,
  onOpenReader,
  onQuoteArticle,
  onLoadMoreWire,
  loadingMoreWire,
}: {
  wire: LiveNewsWireResponse | null
  wireLoading: boolean
  wireFilter: WireFilterType
  activeSymbol: string
  focusTickers: FocusTickerItem[]
  analysts: FundamentalAnalystRank[]
  onChangeFilter: (next: WireFilterType) => void
  onSelectSymbol: (symbol: string) => void
  onOpenReader: (docId: number) => void
  onQuoteArticle: (article: StreamQuotedArticle) => void
  onLoadMoreWire?: () => void
  loadingMoreWire?: boolean
}) {
  const activeAnalysts = analysts.filter(
    (a) => a.reputationScore > 0 || a.postCount + a.newsCommentsCount + a.newsVotesCount > 0,
  )

  return (
    <aside aria-label="Tin nhanh và tâm điểm thị trường" className="space-y-7">
      {/* Section 1: Live News Wire */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-line">
          <h2 className="text-[13.5px] font-semibold text-ink">Tin nhanh thị trường</h2>
          <div className="inline-flex items-center gap-1 text-[11.5px]" role="group" aria-label="Bộ lọc tin nhanh">
            <button
              type="button"
              aria-pressed={wireFilter === "material"}
              onClick={() => onChangeFilter("material")}
              className={`px-2 py-0.5 rounded-[5px] transition-colors cursor-pointer ${
                wireFilter === "material"
                  ? "bg-soft text-ink font-semibold"
                  : "text-muted hover:text-ink"
              }`}
            >
              Trọng yếu
            </button>
            <button
              type="button"
              aria-pressed={wireFilter === "all"}
              onClick={() => onChangeFilter("all")}
              className={`px-2 py-0.5 rounded-[5px] transition-colors cursor-pointer ${
                wireFilter === "all"
                  ? "bg-soft text-ink font-semibold"
                  : "text-muted hover:text-ink"
              }`}
            >
              Tất cả
            </button>
          </div>
        </div>

        {wireLoading && !wire ? (
          <div className="space-y-2.5 py-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-4 rounded bg-soft/70 animate-pulse" />
            ))}
          </div>
        ) : !wire || wire.items.length === 0 ? (
          <p className="py-4 text-[12.5px] text-muted">
            Chưa có tin phù hợp với bộ lọc hiện tại.
          </p>
        ) : (
          <>
            <ul className="min-w-0">
              {wire.items.map((item) => (
                <WireRow
                  key={item.docId}
                  item={item}
                  onSelectSymbol={onSelectSymbol}
                  onOpenReader={onOpenReader}
                  onQuoteArticle={onQuoteArticle}
                />
              ))}
            </ul>

            {/* Collapsible routine administrative disclosures (Q6) using native <details> */}
            {wireFilter === "material" && wire.adminFilingsCount > 0 && (
              <details className="pt-2 border-t border-line group">
                <summary className="list-none inline-flex items-center gap-1.5 text-[12px] text-muted hover:text-ink cursor-pointer select-none py-1">
                  <ChevronRight
                    className="w-3.5 h-3.5 transition-transform duration-200 group-open:rotate-90"
                    aria-hidden
                  />
                  <span className="font-mono tnum">{wire.adminFilingsCount}</span>
                  <span>công bố hành chính &amp; giao dịch nội bộ</span>
                </summary>
                <ul className="mt-1 pl-2 border-l border-line">
                  {wire.adminFilings.map((item) => (
                    <WireRow
                      key={item.docId}
                      item={item}
                      onSelectSymbol={onSelectSymbol}
                      onOpenReader={onOpenReader}
                      onQuoteArticle={onQuoteArticle}
                    />
                  ))}
                </ul>
              </details>
            )}

            {wire.hasMore && onLoadMoreWire && (
              <button
                type="button"
                disabled={loadingMoreWire}
                onClick={onLoadMoreWire}
                className="w-full py-2 text-[12px] font-medium text-secondary hover:text-ink border-t border-line transition-colors cursor-pointer disabled:opacity-50"
              >
                {loadingMoreWire ? "Đang tải thêm tin…" : "Xem thêm tin nhanh"}
              </button>
            )}
          </>
        )}
      </section>

      {/* Section 2: Tâm điểm cổ phiếu (2-col compact filter) */}
      {focusTickers.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-baseline justify-between gap-2 pb-2 border-b border-line">
            <h2 className="text-[13.5px] font-semibold text-ink">Tâm điểm cổ phiếu</h2>
            {activeSymbol && (
              <button
                type="button"
                onClick={() => onSelectSymbol("")}
                className="text-[11.5px] text-mineral hover:underline cursor-pointer"
              >
                Bỏ lọc
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {focusTickers.slice(0, 8).map((t) => {
              const active = activeSymbol === t.symbol
              return (
                <button
                  key={t.symbol}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSelectSymbol(active ? "" : t.symbol)}
                  className={`flex items-center justify-between gap-1.5 rounded-[7px] border px-2.5 py-1.5 text-[12px] transition-colors cursor-pointer ${
                    active
                      ? "border-mineral bg-mineral/10 text-ink font-semibold"
                      : "border-line bg-transparent text-ink-2 hover:border-line-strong"
                  }`}
                >
                  <span className="font-mono font-semibold text-mineral">${t.symbol}</span>
                  {t.changePct != null ? (
                    <PercentChange value={t.changePct} arrow={false} className="text-[11px]" />
                  ) : (
                    <span className="font-mono tnum text-[11px] text-muted">—</span>
                  )}
                </button>
              )
            })}
          </div>
        </section>
      )}

      {/* Section 3: Conditional Đóng góp nổi bật (ONLY when real activity exists) */}
      {activeAnalysts.length > 0 && (
        <section className="space-y-2.5">
          <h2 className="text-[13.5px] font-semibold text-ink pb-2 border-b border-line">
            Đóng góp nổi bật
          </h2>
          <ul className="divide-y divide-line/70">
            {activeAnalysts.slice(0, 5).map((a, idx) => (
              <li key={a.id} className="py-2 flex items-center justify-between gap-2 text-[12.5px]">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono tnum text-[11px] text-muted w-4 shrink-0">
                    {idx + 1}.
                  </span>
                  <Link
                    to={`/profile/${encodeURIComponent(a.id)}`}
                    className="font-medium text-ink hover:text-mineral hover:underline truncate"
                  >
                    {a.displayName}
                  </Link>
                  <PlanIdentityBadge planCode={a.planCode} size="xs" />
                </div>
                <span className="font-mono tnum text-[11.5px] text-muted shrink-0">
                  {a.reputationScore} đ
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </aside>
  )
}
