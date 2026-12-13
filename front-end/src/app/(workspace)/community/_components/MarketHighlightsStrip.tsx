"use client"

import { useEffect, useRef, useState } from "react"
import { ChevronLeft, ChevronRight } from "lucide-react"
import type { WireItemDto } from "@/lib/api"
import { EVENT_CATEGORY_META } from "./AiAnalysisSection"
import { formatSocialTimeVi } from "./mediaClientUtils"

/**
 * Instagram Stories-inspired horizontal highlight strip at the top of the 640px lane.
 * Uses hidden OS scrollbars + subtle circular ‹ / › controls for crisp Windows/macOS visuals.
 */
export function MarketHighlightsStrip({
  items,
  changeBySymbol,
  onOpenArticle,
  onViewAllNews,
}: {
  items: WireItemDto[]
  changeBySymbol: Map<string, number>
  onOpenArticle: (docId: number) => void
  onViewAllNews: () => void
}) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const [canLeft, setCanLeft] = useState(false)
  const [canRight, setCanRight] = useState(false)

  const highlights = items.slice(0, 8)

  const syncScrollArrows = () => {
    const el = scrollerRef.current
    if (!el) return
    setCanLeft(el.scrollLeft > 8)
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 8)
  }

  useEffect(() => {
    syncScrollArrows()
    window.addEventListener("resize", syncScrollArrows)
    return () => window.removeEventListener("resize", syncScrollArrows)
  }, [highlights.length])

  const scrollByCards = (dir: -1 | 1) => {
    const el = scrollerRef.current
    if (!el) return
    el.scrollBy({ left: dir * 380, behavior: "smooth" })
  }

  if (highlights.length === 0) return null

  return (
    <section aria-label="Tâm điểm hôm nay" className="space-y-2.5">
      <div className="flex items-center justify-between px-0.5">
        <h2 className="text-[12.5px] font-semibold tracking-tight text-secondary">
          Tâm điểm hôm nay
        </h2>
        <button
          type="button"
          onClick={onViewAllNews}
          className="inline-flex items-center gap-0.5 text-[12px] font-medium text-mineral hover:underline cursor-pointer"
        >
          <span>Tin thị trường</span>
          <ChevronRight className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>

      <div className="group/strip relative">
        <div
          ref={scrollerRef}
          onScroll={syncScrollArrows}
          className="flex gap-2.5 overflow-x-auto pb-0.5 -mx-0.5 px-0.5 snap-x snap-mandatory [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          role="list"
        >
          {highlights.map((item) => {
            const isMacro = item.symbol === "GENERAL" || item.symbol === "MACRO"
            const pct = !isMacro ? changeBySymbol.get(item.symbol) : undefined
            const cat = EVENT_CATEGORY_META[item.eventCategory]
            return (
              <button
                key={item.docId}
                type="button"
                role="listitem"
                onClick={() => onOpenArticle(item.docId)}
                className="snap-start shrink-0 w-[184px] sm:w-[196px] rounded-xl border border-line bg-surface p-3 text-left transition-colors hover:border-line-strong hover:bg-soft/30 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-mineral cursor-pointer"
              >
                <div className="flex items-center justify-between gap-1.5 text-[11px]">
                  <span className="font-mono font-semibold text-mineral truncate">
                    {isMacro ? cat?.shortLabel || "Vĩ mô" : `$${item.symbol}`}
                  </span>
                  {pct !== undefined && Number.isFinite(pct) ? (
                    <span
                      className={`font-mono tnum font-medium ${
                        pct > 0 ? "text-gain" : pct < 0 ? "text-loss" : "text-muted"
                      }`}
                    >
                      {pct > 0 ? "+" : ""}
                      {pct.toFixed(2).replace(".", ",")}%
                    </span>
                  ) : (
                    <span className="font-mono tnum text-muted">
                      {formatSocialTimeVi(item.publishedAt)}
                    </span>
                  )}
                </div>

                <p className="mt-1.5 line-clamp-2 text-[12.5px] font-medium leading-[1.38] text-ink text-pretty">
                  {item.title}
                </p>
              </button>
            )
          })}
        </div>

        {canLeft && (
          <button
            type="button"
            onClick={() => scrollByCards(-1)}
            aria-label="Cuộn sang trái"
            className="hidden sm:inline-flex absolute -left-2.5 top-1/2 -translate-y-1/2 z-10 h-7 w-7 items-center justify-center rounded-full border border-line bg-surface/95 text-ink-2 shadow-md transition-opacity hover:border-line-strong hover:text-ink cursor-pointer"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden />
          </button>
        )}

        {canRight && (
          <button
            type="button"
            onClick={() => scrollByCards(1)}
            aria-label="Cuộn sang phải"
            className="hidden sm:inline-flex absolute -right-2.5 top-1/2 -translate-y-1/2 z-10 h-7 w-7 items-center justify-center rounded-full border border-line bg-surface/95 text-ink-2 shadow-md transition-opacity hover:border-line-strong hover:text-ink cursor-pointer"
          >
            <ChevronRight className="h-4 w-4" aria-hidden />
          </button>
        )}
      </div>
    </section>
  )
}
