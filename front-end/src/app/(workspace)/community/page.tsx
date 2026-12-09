"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { RefreshCw, Search, Sparkles, X } from "lucide-react"
import { Page } from "@/components/Shell"
import { Link } from "@/lib/router"
import { Button, Panel, PercentChange } from "@/components/ui"
import { useAuth } from "@/lib/auth"
import {
  communityApi,
  extractApiErrorMessage,
  marketApi,
  type AnalyzeNewsApiResponse,
  type FeedCategoryFilter,
  type FeedScopeType,
  type FundamentalAnalystRank,
  type NewsFeedItemData,
  type NewsReactionVoteType,
  type PostStanceTag,
  type UnifiedFeedItem,
  type UnifiedFeedResponse,
  type UserWatchlistDto,
} from "@/lib/api"
import { useResource } from "@/lib/api/use-resource"
import { ArticleReaderDialog } from "./_components/ArticleReaderDialog"
import { MemberThesisCard, NewsAiCard } from "./_components/CommunityCards"
import { AnalystLeaderboardWidget } from "./_components/CommunityRightRail"

interface ApiCommunitySnapshot {
  stocks?: { symbol?: string; change_pct?: number | null; changePercent?: number | null }[]
}

const SCOPE_TABS: Array<{ id: FeedScopeType; label: string }> = [
  { id: "all", label: "Tất cả dòng tin" },
  { id: "corporate", label: "Tin Doanh nghiệp" },
  { id: "macro", label: "Vĩ mô & Ngành" },
]

const CATEGORY_CHIPS: Array<{ id: FeedCategoryFilter; label: string }> = [
  { id: "ALL", label: "Mọi chủ đề" },
  { id: "EARNINGS", label: "KQKD" },
  { id: "DIVIDEND_CAPITAL", label: "Cổ tức & Vốn" },
  { id: "PROJECT_CONTRACT", label: "Dự án & M&A" },
  { id: "LEGAL_GOVERNANCE", label: "Quản trị & Pháp lý" },
  { id: "MACRO_POLICY", label: "Chính sách Vĩ mô" },
  { id: "MARKET_FLOW", label: "Dòng tiền" },
]

const COMPOSER_STANCES: Array<{ key: PostStanceTag; label: string; activeCls: string }> = [
  { key: "ACCUMULATE", label: "Đang gom tích sản", activeCls: "border-gain bg-gain/12 text-gain font-semibold" },
  { key: "WATCH", label: "Quan sát chờ BCTC", activeCls: "border-gold bg-gold/12 text-gold font-semibold" },
  { key: "OVERVALUED", label: "Định giá đã căng", activeCls: "border-loss bg-loss/12 text-loss font-semibold" },
]

export default function Community() {
  const { user, name } = useAuth()
  const isAuthenticated = Boolean(user)
  const composerRef = useRef<HTMLTextAreaElement>(null)

  const [scope, setScope] = useState<FeedScopeType>("all")
  const [category, setCategory] = useState<FeedCategoryFilter>("ALL")
  const [symbolFilter, setSymbolFilter] = useState<string>("")
  const [searchInput, setSearchInput] = useState<string>("")
  const [searchQuery, setSearchQuery] = useState<string>("")

  const [draft, setDraft] = useState("")
  const [stanceTag, setStanceTag] = useState<PostStanceTag | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [syncingNews, setSyncingNews] = useState(false)
  const [statusMessage, setStatusMessage] = useState("")

  const filterKey = `${scope}:${category}:${symbolFilter}:${searchQuery}`

  // Pagination state (keyed to active filter so filter changes reset without an effect)
  const [pagination, setPagination] = useState<{
    filterKey: string
    items: UnifiedFeedItem[]
    nextOffset: number | null
    hasMore: boolean | null
  }>({ filterKey: "", items: [], nextOffset: null, hasMore: null })
  const [loadingMore, setLoadingMore] = useState(false)

  const activeExtraItems = useMemo(
    () => (pagination.filterKey === filterKey ? pagination.items : []),
    [pagination, filterKey],
  )
  const activeExtraOffset = pagination.filterKey === filterKey ? pagination.nextOffset : null
  const activeExtraHasMore = pagination.filterKey === filterKey ? pagination.hasMore : null

  // Reader modal + cross-view sync overrides
  const [readerDocId, setReaderDocId] = useState<number | null>(null)
  const [aiOverrides, setAiOverrides] = useState<Record<number, AnalyzeNewsApiResponse>>({})
  const [reactionOverrides, setReactionOverrides] = useState<
    Record<number, { myVote: NewsReactionVoteType; reactions: NewsFeedItemData["reactions"] }>
  >({})

  // Watchlist state for "+ Theo dõi $MÃ"
  const [watchlists, setWatchlists] = useState<UserWatchlistDto[]>([])
  const watchedSymbols = useMemo(() => {
    const set = new Set<string>()
    if (!isAuthenticated) return set
    for (const wl of watchlists) {
      for (const s of wl.symbols ?? []) {
        set.add(String(s).toUpperCase())
      }
    }
    return set
  }, [isAuthenticated, watchlists])

  useEffect(() => {
    if (!isAuthenticated) return
    let cancelled = false
    communityApi
      .watchlists()
      .then((list) => {
        if (!cancelled && Array.isArray(list)) setWatchlists(list)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [isAuthenticated])

  // Debounce search input -> searchQuery
  useEffect(() => {
    const t = setTimeout(() => {
      setSearchQuery(searchInput.trim())
    }, 320)
    return () => clearTimeout(t)
  }, [searchInput])

  const feedResource = useResource<UnifiedFeedResponse>(
    () =>
      communityApi.feed({
        scope,
        category,
        symbol: symbolFilter || undefined,
        q: searchQuery || undefined,
        offset: 0,
        limit: 20,
      }),
    [scope, category, symbolFilter, searchQuery],
  )

  const railResource = useResource<
    [
      { analysts?: FundamentalAnalystRank[] } | null,
      ApiCommunitySnapshot | null,
    ]
  >(
    () =>
      Promise.all([
        communityApi.leaderboard(8).catch(() => null),
        marketApi.snapshot().catch(() => null),
      ]),
    [],
  )

  const notify = useCallback((msg: string) => {
    setStatusMessage(msg)
  }, [])

  const handleSelectSymbol = useCallback((sym: string) => {
    const clean = sym.trim().toUpperCase()
    setSymbolFilter((prev) => (prev === clean ? "" : clean))
  }, [])

  const handleToggleWatchlist = useCallback(
    async (sym: string) => {
      const upper = sym.trim().toUpperCase()
      if (!upper || upper === "GENERAL" || upper === "MACRO") return
      if (!isAuthenticated) {
        setStatusMessage(`Đăng nhập để thêm $${upper} vào danh sách theo dõi.`)
        return
      }
      try {
        if (watchlists.length === 0) {
          const created = await communityApi.createWatchlist("Danh sách Tích sản", [upper])
          setWatchlists([created])
          setStatusMessage(`Đã thêm $${upper} vào Danh sách Tích sản.`)
          return
        }
        const primary = watchlists[0]
        const already = primary.symbols.map((s) => s.toUpperCase()).includes(upper)
        const nextSymbols = already
          ? primary.symbols.filter((s) => s.toUpperCase() !== upper)
          : [...new Set([...primary.symbols.map((s) => s.toUpperCase()), upper])]
        const updated = await communityApi.updateWatchlist(primary.id, nextSymbols)
        setWatchlists((prev) => prev.map((w) => (w.id === primary.id ? updated : w)))
        setStatusMessage(
          already ? `Đã bỏ $${upper} khỏi danh sách theo dõi.` : `Đã thêm $${upper} vào danh sách theo dõi.`,
        )
      } catch (err) {
        setStatusMessage(extractApiErrorMessage(err, "Không thể cập nhật danh sách theo dõi."))
      }
    },
    [isAuthenticated, watchlists],
  )

  const handleQuoteToComposer = useCallback((symbol: string, title: string) => {
    const prefix =
      symbol === "GENERAL" || symbol === "MACRO"
        ? `Về tin vĩ mô ("${title}"):\n`
        : `Về tin $${symbol} ("${title}"):\n`
    setDraft((prev) => (prev.trim() ? `${prev.trim()}\n\n${prefix}` : prefix))
    setTimeout(() => {
      composerRef.current?.focus()
      composerRef.current?.scrollIntoView({ behavior: "smooth", block: "center" })
    }, 60)
  }, [])

  const handleSyncNews = async () => {
    if (!isAuthenticated) {
      setStatusMessage("Vui lòng đăng nhập để đồng bộ tin mới trực tiếp từ CafeF & VnEconomy.")
      return
    }
    if (syncingNews) return
    setSyncingNews(true)
    try {
      const res = await communityApi.syncNews()
      if (res.skippedCooldown) {
        setStatusMessage("Dữ liệu tin tức vừa được cập nhật trong vài phút trước — đang hiển thị bản mới nhất.")
      } else if (res.inserted > 0 || res.updated > 0) {
        setStatusMessage(
          `Đã cập nhật ${res.inserted} bài mới và bổ sung ${res.updated} bài từ ${res.sources.join(", ").toUpperCase()}.`,
        )
      } else {
        setStatusMessage("Tin tức trên hệ thống đã là mới nhất.")
      }
      setPagination({ filterKey: "", items: [], nextOffset: null, hasMore: null })
      await feedResource.reload()
    } catch (err) {
      setStatusMessage(extractApiErrorMessage(err, "Không thể đồng bộ tin tức mới lúc này."))
    } finally {
      setSyncingNews(false)
    }
  }

  const handleLoadMore = async () => {
    const nextOffset = activeExtraOffset ?? feedResource.data?.nextOffset ?? 0
    if (loadingMore || nextOffset <= 0) return
    const targetKey = filterKey
    setLoadingMore(true)
    try {
      const page = await communityApi.feed({
        scope,
        category,
        symbol: symbolFilter || undefined,
        q: searchQuery || undefined,
        offset: nextOffset,
        limit: 20,
      })
      setPagination((prev) => ({
        filterKey: targetKey,
        items: prev.filterKey === targetKey ? [...prev.items, ...page.items] : page.items,
        nextOffset: page.nextOffset,
        hasMore: page.hasMore,
      }))
    } catch (err) {
      setStatusMessage(extractApiErrorMessage(err, "Không thể tải thêm tin cũ hơn."))
    } finally {
      setLoadingMore(false)
    }
  }

  const handleAiReady = useCallback((docId: number, res: AnalyzeNewsApiResponse) => {
    setAiOverrides((prev) => ({ ...prev, [docId]: res }))
  }, [])

  const handleReactionUpdated = useCallback(
    (docId: number, myVote: NewsReactionVoteType, reactions: NewsFeedItemData["reactions"]) => {
      setReactionOverrides((prev) => ({ ...prev, [docId]: { myVote, reactions } }))
    },
    [],
  )

  const trendingStocks = useMemo(() => {
    const snapRes = railResource.data?.[1]
    const rawStocks = Array.isArray(snapRes?.stocks) ? snapRes.stocks : []
    return rawStocks
      .slice(0, 8)
      .map((s) => {
        const rawChange = s.changePercent ?? s.change_pct
        const change = rawChange == null ? NaN : Number(rawChange)
        return {
          symbol: String(s.symbol || "").toUpperCase(),
          changePct: Number.isFinite(change) ? Number(change.toFixed(2)) : null,
        }
      })
      .filter((s) => s.symbol)
  }, [railResource.data])

  const leaderboardAnalysts = railResource.data?.[0]?.analysts ?? []

  // Merge initial page + appended pages with zero duplicate IDs
  const feedItems = useMemo(() => {
    const base = feedResource.data?.items ?? []
    if (activeExtraItems.length === 0) return base
    const seen = new Set<string>()
    const merged: UnifiedFeedItem[] = []
    for (const it of [...base, ...activeExtraItems]) {
      if (seen.has(it.data.id)) continue
      seen.add(it.data.id)
      merged.push(it)
    }
    return merged
  }, [feedResource.data?.items, activeExtraItems])

  const hasMore = activeExtraHasMore ?? feedResource.data?.hasMore ?? false

  const initials =
    (name || "Tôi")
      .trim()
      .split(/\s+/)
      .slice(-2)
      .map((w) => w[0]?.toUpperCase())
      .join("") || "Tôi"

  const submitPost = async () => {
    if (!isAuthenticated) {
      setStatusMessage("Vui lòng đăng nhập để đăng luận điểm đầu tư.")
      return
    }
    const content = draft.trim()
    if (!content) {
      setStatusMessage("Nhập nội dung luận điểm trước khi đăng.")
      composerRef.current?.focus()
      return
    }
    setSubmitting(true)
    setStatusMessage("")
    try {
      const taggedSymbols = [
        ...new Set(Array.from(content.matchAll(/\$([A-Z0-9.-]{1,16})\b/gi), (m) => m[1].toUpperCase())),
      ]
      await communityApi.createPost({
        content,
        taggedSymbols,
        stanceTag,
      })
      setDraft("")
      setStanceTag(null)
      setStatusMessage("Đã đăng luận điểm lên dòng chảy cộng đồng.")
      await Promise.all([feedResource.reload(), railResource.reload()])
    } catch (error) {
      setStatusMessage(extractApiErrorMessage(error, "Không thể đăng bài viết."))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Page
      title="Cộng đồng & Tin AI Tích sản"
      sub="Tin doanh nghiệp và vĩ mô cập nhật từ CafeF & VnEconomy, đọc toàn văn kèm BCTC 4 quý và phân tích chuyên sâu bằng AI."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void handleSyncNews()}
            disabled={syncingNews}
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden />
            {syncingNews ? "Đang đồng bộ…" : "Cập nhật tin mới"}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setPagination({ filterKey: "", items: [], nextOffset: null, hasMore: null })
              void feedResource.reload()
              void railResource.reload()
            }}
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden />
            Làm mới
          </Button>
          <Button variant="primary" size="sm" onClick={() => composerRef.current?.focus()}>
            Viết luận điểm
          </Button>
        </div>
      }
    >
      {statusMessage && (
        <div
          role="status"
          aria-live="polite"
          className="mb-4 flex items-center justify-between gap-3 rounded-[9px] border border-mineral/30 bg-mineral/[0.06] px-3.5 py-2 text-[12.5px] text-ink"
        >
          <span>{statusMessage}</span>
          <button
            type="button"
            onClick={() => setStatusMessage("")}
            aria-label="Đóng thông báo"
            className="text-muted hover:text-ink"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Trending Strip + Search & Scope/Category Filter Bar */}
      <div className="mb-4 space-y-2.5">
        {trendingStocks.length > 0 && (
          <div className="bg-surface border border-line rounded-[10px] px-4 py-2.5 flex items-center gap-3.5 overflow-x-auto">
            <span className="text-[11px] uppercase tracking-wide text-muted shrink-0">Lọc nhanh mã</span>
            {trendingStocks.map((s) => {
              const active = symbolFilter === s.symbol
              return (
                <button
                  key={s.symbol}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleSelectSymbol(s.symbol)}
                  className={`flex items-center gap-1.5 shrink-0 rounded-[6px] px-2 py-0.5 border transition-colors ${
                    active
                      ? "border-mineral bg-mineral/12 text-mineral"
                      : "border-transparent hover:bg-soft"
                  }`}
                >
                  <span className="font-mono text-[12.5px] font-semibold text-ink">${s.symbol}</span>
                  {s.changePct != null ? (
                    <PercentChange value={s.changePct} className="text-[11px]" arrow={false} />
                  ) : (
                    <span className="text-[11px] text-muted">—</span>
                  )}
                </button>
              )
            })}
          </div>
        )}

        {/* Scope Tabs + Keyword / Ticker Search */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Phạm vi tin tức">
            {SCOPE_TABS.map((tab) => {
              const active = scope === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setScope(tab.id)}
                  className={`h-8 rounded-full border px-3.5 text-[12.5px] transition-colors ${
                    active
                      ? "border-mineral bg-mineral/12 text-mineral font-semibold"
                      : "border-line bg-surface text-secondary hover:border-line-strong hover:text-ink"
                  }`}
                >
                  {tab.label}
                </button>
              )
            })}

            {symbolFilter && (
              <button
                type="button"
                onClick={() => setSymbolFilter("")}
                className="inline-flex items-center gap-1 h-8 rounded-full border border-teal/40 bg-teal/10 px-3 text-[12px] font-mono font-semibold text-teal hover:bg-teal/15"
              >
                <span>Mã: ${symbolFilter}</span>
                <X className="w-3.5 h-3.5" aria-hidden />
              </button>
            )}
          </div>

          <div className="relative w-full sm:w-72">
            <Search
              className="w-3.5 h-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden
            />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Tìm tiêu đề tin hoặc gõ $MÃ…"
              aria-label="Tìm kiếm tin tức theo từ khóa hoặc mã cổ phiếu"
              className="w-full h-8 rounded-full border border-line bg-surface pl-8 pr-8 text-[12.5px] text-ink placeholder:text-muted outline-none focus:border-mineral"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput("")
                  setSearchQuery("")
                }}
                aria-label="Xóa từ khóa tìm kiếm"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Event Category Filter Chips */}
        <div className="flex flex-wrap items-center gap-1.5" role="toolbar" aria-label="Phân loại sự kiện">
          {CATEGORY_CHIPS.map((chip) => {
            const active = category === chip.id
            return (
              <button
                key={chip.id}
                type="button"
                aria-pressed={active}
                onClick={() => setCategory(chip.id)}
                className={`h-7 rounded-[6px] border px-2.5 text-[11.5px] transition-colors ${
                  active
                    ? "border-teal/50 bg-teal/12 text-teal font-semibold"
                    : "border-line bg-paper/60 text-secondary hover:border-line-strong hover:text-ink"
                }`}
              >
                {chip.label}
              </button>
            )
          })}
        </div>
      </div>

      {/* Main 2-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px] gap-4 items-start">
        {/* Left 68%: Composer + Unified News & Thesis Stream */}
        <div className="space-y-4 min-w-0">
          <Panel>
            <div className="flex gap-3">
              <div className="w-9 h-9 rounded-full bg-teal/15 text-teal grid place-items-center text-[12px] font-semibold border border-teal/25 shrink-0">
                {initials}
              </div>
              <div className="flex-1 min-w-0 space-y-2.5">
                <textarea
                  ref={composerRef}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  placeholder="Chia sẻ luận điểm cơ bản hoặc định giá của bạn… Dùng $FPT, $VCB để tự gắn mã và định giá thực tế."
                  rows={3}
                  className="w-full resize-y bg-transparent outline-none text-[14px] text-ink placeholder:text-muted"
                />

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-line">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {COMPOSER_STANCES.map((st) => {
                      const active = stanceTag === st.key
                      return (
                        <button
                          key={st.key}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setStanceTag((prev) => (prev === st.key ? null : st.key))}
                          className={`h-7 rounded-[6px] border px-2.5 text-[11.5px] transition-colors ${
                            active
                              ? st.activeCls
                              : "border-line bg-paper/60 text-secondary hover:border-line-strong hover:text-ink"
                          }`}
                        >
                          {st.label}
                        </button>
                      )
                    })}
                  </div>

                  {isAuthenticated ? (
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={() => void submitPost()}
                      disabled={submitting || !draft.trim()}
                    >
                      {submitting ? "Đang đăng…" : "Đăng luận điểm"}
                    </Button>
                  ) : (
                    <Link to="/login?next=/community">
                      <Button variant="secondary" size="sm">
                        Đăng nhập để viết
                      </Button>
                    </Link>
                  )}
                </div>
              </div>
            </div>
          </Panel>

          {/* Feed States */}
          {feedResource.loading ? (
            <Panel className="py-10 text-center text-[13px] text-muted">
              Đang tổng hợp tin tức CafeF &amp; VnEconomy cùng luận điểm cơ bản…
            </Panel>
          ) : feedResource.error ? (
            <Panel className="py-8 text-center space-y-2">
              <p className="text-[13px] text-loss">
                {feedResource.error.message || "Không tải được dòng chảy cộng đồng."}
              </p>
              <Button variant="secondary" size="sm" onClick={() => void feedResource.reload()}>
                Thử lại
              </Button>
            </Panel>
          ) : feedItems.length === 0 ? (
            <Panel className="py-10 text-center space-y-2 text-[13px] text-secondary">
              <p>
                {symbolFilter || searchQuery
                  ? `Không tìm thấy bài tin tức hay luận điểm phù hợp với "${searchQuery || `$${symbolFilter}`}".`
                  : "Chưa có tin tức trong mục lọc này."}
              </p>
              {(symbolFilter || searchQuery || scope !== "all" || category !== "ALL") && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setSymbolFilter("")
                    setSearchInput("")
                    setSearchQuery("")
                    setScope("all")
                    setCategory("ALL")
                  }}
                >
                  Đặt lại bộ lọc
                </Button>
              )}
            </Panel>
          ) : (
            <>
              {feedItems.map((entry) => {
                if (entry.kind === "NEWS") {
                  const sym = entry.data.symbol.toUpperCase()
                  return (
                    <NewsAiCard
                      key={entry.data.id}
                      item={entry.data}
                      aiOverride={aiOverrides[entry.data.docId]}
                      reactionOverride={reactionOverrides[entry.data.docId]}
                      isAuthenticated={isAuthenticated}
                      isWatched={watchedSymbols.has(sym)}
                      onSelectSymbol={handleSelectSymbol}
                      onToggleWatchlist={(s) => void handleToggleWatchlist(s)}
                      onOpenReader={setReaderDocId}
                      onQuoteToComposer={handleQuoteToComposer}
                      onAiReady={handleAiReady}
                      onNotify={notify}
                    />
                  )
                }
                return (
                  <MemberThesisCard
                    key={entry.data.id}
                    post={entry.data}
                    isAuthenticated={isAuthenticated}
                    onSelectSymbol={handleSelectSymbol}
                    onNotify={notify}
                  />
                )
              })}

              {hasMore && (
                <div className="pt-2 flex justify-center">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleLoadMore()}
                    disabled={loadingMore}
                  >
                    {loadingMore ? "Đang tải thêm tin…" : "Tải thêm tin cũ hơn"}
                  </Button>
                </div>
              )}
            </>
          )}
        </div>

        {/* Right 32%: Community Leaderboard Rail */}
        <aside className="space-y-4 lg:sticky lg:top-16" aria-label="Bảng xếp hạng đóng góp cộng đồng">
          <AnalystLeaderboardWidget
            analysts={leaderboardAnalysts}
            loading={railResource.loading}
          />
        </aside>
      </div>

      {/* Native <dialog> Full-Text Reader & 4Q Context Modal */}
      <ArticleReaderDialog
        docId={readerDocId}
        initialAiOverride={readerDocId != null ? aiOverrides[readerDocId] : null}
        isAuthenticated={isAuthenticated}
        watchedSymbols={watchedSymbols}
        onClose={() => setReaderDocId(null)}
        onToggleWatchlist={(s) => void handleToggleWatchlist(s)}
        onQuoteToComposer={handleQuoteToComposer}
        onAiReady={handleAiReady}
        onReactionUpdated={handleReactionUpdated}
        onNotify={notify}
      />
    </Page>
  )
}
