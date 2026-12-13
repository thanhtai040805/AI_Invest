"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { PenSquare, RefreshCw, Search, X } from "lucide-react"
import { Page } from "@/components/Shell"
import { Link } from "@/lib/router"
import { Button } from "@/components/ui"
import { useAuth } from "@/lib/auth"
import {
  communityApi,
  extractApiErrorMessage,
  marketApi,
  type AnalyzeNewsApiResponse,
  type CommunityStreamEntry,
  type CommunityStreamResponse,
  type FundamentalAnalystRank,
  type LiveNewsWireResponse,
  type NewsReactionBreakdown,
  type NewsReactionVoteType,
  type StreamQuotedArticle,
  type StreamQuotedPost,
  type StreamTabType,
  type UserWatchlistDto,
  type WireFilterType,
} from "@/lib/api"
import { useResource } from "@/lib/api/use-resource"
import { ArticleReaderDialog, type ReaderTabKey } from "./_components/ArticleReaderDialog"
import { CommunityStream } from "./_components/CommunityStream"
import { InlineComposer, type InlineComposerQuoteTarget } from "./_components/InlineComposer"
import { NewsWireRail, type FocusTickerItem } from "./_components/NewsWireRail"

interface SnapshotStockRow {
  symbol?: string
  change_pct?: number | null
  changePercent?: number | null
}

const STREAM_TABS: Array<{ id: StreamTabType; label: string }> = [
  { id: "hot", label: "Nổi bật" },
  { id: "new", label: "Mới nhất" },
  { id: "following", label: "Đang theo dõi" },
  { id: "needs_view", label: "Cần góc nhìn" },
]

export default function CommunityPage() {
  const { user, name } = useAuth()
  const isAuthenticated = Boolean(user)

  const [streamTab, setStreamTab] = useState<StreamTabType>("hot")
  const [wireFilter, setWireFilter] = useState<WireFilterType>("material")
  const [mobilePane, setMobilePane] = useState<"stream" | "wire">("stream")
  const [symbolFilter, setSymbolFilter] = useState("")
  const [searchInput, setSearchInput] = useState("")
  const [searchQuery, setSearchQuery] = useState("")
  const [statusMessage, setStatusMessage] = useState("")

  // Inline composer state
  const [composerExpanded, setComposerExpanded] = useState(false)
  const [quoteTarget, setQuoteTarget] = useState<InlineComposerQuoteTarget | null>(null)

  // Reader Desk dialog state
  const [readerState, setReaderState] = useState<{ docId: number | null; tab: ReaderTabKey }>({
    docId: null,
    tab: "article",
  })
  const [aiOverrides, setAiOverrides] = useState<Record<number, AnalyzeNewsApiResponse>>({})
  const [reactionOverrides, setReactionOverrides] = useState<
    Record<number, { myVote: NewsReactionVoteType; reactions: NewsReactionBreakdown }>
  >({})

  // Debounce search query smoothly
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchQuery(searchInput.trim())
    }, 320)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  const streamKey = `${streamTab}:${symbolFilter}:${searchQuery}`
  const wireKey = `${wireFilter}:${symbolFilter}:${searchQuery}`

  // Load main stream
  const streamResource = useResource<CommunityStreamResponse>(
    () =>
      communityApi.stream({
        tab: streamTab,
        symbol: symbolFilter || undefined,
        q: searchQuery || undefined,
        offset: 0,
        limit: 15,
      }),
    [streamTab, symbolFilter, searchQuery, user?.id],
  )

  // Load parallel Live News Wire
  const wireResource = useResource<LiveNewsWireResponse>(
    () =>
      communityApi.wire({
        filter: wireFilter,
        symbol: symbolFilter || undefined,
        q: searchQuery || undefined,
        offset: 0,
        limit: 20,
      }),
    [wireFilter, symbolFilter, searchQuery],
  )

  // Load auxiliary rail context (market focus tickers, leaderboard, watchlists)
  const auxResource = useResource<{
    snapshot: { stocks?: SnapshotStockRow[] } | null
    leaderboard: { analysts: FundamentalAnalystRank[] } | null
    watchlists: UserWatchlistDto[]
  }>(async () => {
    const [snapshot, leaderboard, watchlists] = await Promise.all([
      marketApi.snapshot().catch(() => null),
      communityApi.leaderboard(6).catch(() => null),
      isAuthenticated ? communityApi.watchlists().catch(() => []) : Promise.resolve([]),
    ])
    return { snapshot, leaderboard, watchlists }
  }, [isAuthenticated])

  // Stream pagination keyed by active filter
  const [extraStream, setExtraStream] = useState<{
    key: string
    items: CommunityStreamEntry[]
    nextOffset: number | null
    hasMore: boolean | null
  }>({ key: "", items: [], nextOffset: null, hasMore: null })
  const [loadingMoreStream, setLoadingMoreStream] = useState(false)

  // Wire pagination keyed by active filter
  const [extraWire, setExtraWire] = useState<{
    key: string
    items: LiveNewsWireResponse["items"]
    nextOffset: number | null
    hasMore: boolean | null
  }>({ key: "", items: [], nextOffset: null, hasMore: null })
  const [loadingMoreWire, setLoadingMoreWire] = useState(false)

  // Track posts hidden/rejected locally after admin moderation so list updates cleanly
  const [removedPostIds, setRemovedPostIds] = useState<Set<string>>(() => new Set())
  const [approvedPostIds, setApprovedPostIds] = useState<Set<string>>(() => new Set())

  const watchlists = useMemo(() => auxResource.data?.watchlists ?? [], [auxResource.data?.watchlists])
  const watchedSymbols = useMemo(() => {
    const s = new Set<string>()
    for (const wl of watchlists) {
      for (const sym of wl.symbols ?? []) s.add(sym.toUpperCase())
    }
    return s
  }, [watchlists])

  const handleToggleWatchlist = useCallback(
    async (symbol: string) => {
      const upper = symbol.trim().toUpperCase()
      if (!upper || upper === "GENERAL" || upper === "MACRO") return
      if (!isAuthenticated) {
        setStatusMessage("Vui lòng đăng nhập để thêm cổ phiếu vào danh mục theo dõi.")
        return
      }
      try {
        const primary = watchlists[0]
        if (!primary) {
          await communityApi.createWatchlist("Danh mục theo dõi", [upper])
          setStatusMessage(`Đã thêm $${upper} vào danh mục theo dõi.`)
        } else {
          const exists = primary.symbols.some((s) => s.toUpperCase() === upper)
          const next = exists
            ? primary.symbols.filter((s) => s.toUpperCase() !== upper)
            : [...primary.symbols, upper]
          await communityApi.updateWatchlist(primary.id, next)
          setStatusMessage(
            exists
              ? `Đã gỡ $${upper} khỏi danh mục theo dõi.`
              : `Đã thêm $${upper} vào danh mục theo dõi.`,
          )
        }
        void auxResource.reload()
      } catch (err) {
        setStatusMessage(extractApiErrorMessage(err, "Không thể cập nhật danh mục theo dõi."))
      }
    },
    [isAuthenticated, watchlists, auxResource],
  )

  const handleSelectSymbol = useCallback((sym: string) => {
    const clean = sym.trim().toUpperCase()
    setSymbolFilter((prev) => (prev === clean ? "" : clean))
    setMobilePane("stream")
  }, [])

  const handleOpenReader = useCallback((docId: number, tab: ReaderTabKey = "article") => {
    setReaderState({ docId, tab })
  }, [])

  const handleQuoteArticle = useCallback((article: StreamQuotedArticle) => {
    setQuoteTarget({ article, suggestedKind: "THESIS" })
    setComposerExpanded(true)
    setMobilePane("stream")
    window.scrollTo({ top: 0, behavior: "smooth" })
  }, [])

  const handleQuotePost = useCallback((post: StreamQuotedPost) => {
    setQuoteTarget({ post, suggestedKind: "COUNTER" })
    setComposerExpanded(true)
    setMobilePane("stream")
    window.scrollTo({ top: 0, behavior: "smooth" })
  }, [])

  const handleReactionUpdated = useCallback(
    (docId: number, myVote: NewsReactionVoteType, reactions: NewsReactionBreakdown) => {
      setReactionOverrides((prev) => ({ ...prev, [docId]: { myVote, reactions } }))
    },
    [],
  )

  const handleAiReady = useCallback((docId: number, res: AnalyzeNewsApiResponse) => {
    setAiOverrides((prev) => ({ ...prev, [docId]: res }))
  }, [])

  const handleReviewPost = useCallback(async (postId: string, action: "APPROVE" | "REJECT") => {
    try {
      await communityApi.reviewPost(postId, action)
      if (action === "REJECT") {
        setRemovedPostIds((prev) => new Set(prev).add(postId))
        setStatusMessage("Đã loại bỏ bài viết khỏi hàng đợi.")
      } else {
        setApprovedPostIds((prev) => new Set(prev).add(postId))
        setStatusMessage("Đã duyệt đăng bài viết lên Cộng đồng.")
      }
    } catch (err) {
      setStatusMessage(extractApiErrorMessage(err, "Không thể duyệt bài viết."))
    }
  }, [])

  const streamItems: CommunityStreamEntry[] = useMemo(() => {
    const base = streamResource.data?.items ?? []
    const extras = extraStream.key === streamKey ? extraStream.items : []
    const seen = new Set<string>()
    const merged: CommunityStreamEntry[] = []

    for (const item of [...base, ...extras]) {
      const k = `${item.kind}:${item.id}`
      if (seen.has(k)) continue
      seen.add(k)

      if (item.kind !== "STORY") {
        if (removedPostIds.has(item.id)) continue
        const nextStatus = approvedPostIds.has(item.id) ? "PUBLISHED" : item.status
        const docId = item.quotedArticle?.docId
        const rxOverride = docId != null ? reactionOverrides[docId] : undefined
        merged.push({
          ...item,
          status: nextStatus,
          ...(rxOverride ? { myVote: rxOverride.myVote, reactions: rxOverride.reactions } : {}),
        })
      } else {
        const rxOverride = item.primaryDocId != null ? reactionOverrides[item.primaryDocId] : undefined
        merged.push({
          ...item,
          ...(rxOverride ? { myVote: rxOverride.myVote, reactions: rxOverride.reactions } : {}),
        })
      }
    }
    return merged
  }, [streamResource.data?.items, extraStream, streamKey, removedPostIds, approvedPostIds, reactionOverrides])

  const streamHasMore =
    extraStream.key === streamKey && extraStream.hasMore !== null
      ? extraStream.hasMore
      : Boolean(streamResource.data?.hasMore)
  const streamNextOffset =
    extraStream.key === streamKey && extraStream.nextOffset !== null
      ? extraStream.nextOffset
      : (streamResource.data?.nextOffset ?? 0)

  const handleLoadMoreStream = async () => {
    if (loadingMoreStream || !streamHasMore) return
    setLoadingMoreStream(true)
    try {
      const page = await communityApi.stream({
        tab: streamTab,
        symbol: symbolFilter || undefined,
        q: searchQuery || undefined,
        offset: streamNextOffset,
        limit: 15,
      })
      setExtraStream((prev) => ({
        key: streamKey,
        items: prev.key === streamKey ? [...prev.items, ...page.items] : page.items,
        nextOffset: page.nextOffset,
        hasMore: page.hasMore,
      }))
    } catch (err) {
      setStatusMessage(extractApiErrorMessage(err, "Không thể tải thêm thảo luận."))
    } finally {
      setLoadingMoreStream(false)
    }
  }

  const mergedWire: LiveNewsWireResponse | null = useMemo(() => {
    if (!wireResource.data) return null
    const extras = extraWire.key === wireKey ? extraWire.items : []
    const seen = new Set<number>()
    const items = [...wireResource.data.items, ...extras].filter((w) => {
      if (seen.has(w.docId)) return false
      seen.add(w.docId)
      return true
    })
    return {
      ...wireResource.data,
      items,
      nextOffset:
        extraWire.key === wireKey && extraWire.nextOffset !== null
          ? extraWire.nextOffset
          : wireResource.data.nextOffset,
      hasMore:
        extraWire.key === wireKey && extraWire.hasMore !== null
          ? extraWire.hasMore
          : wireResource.data.hasMore,
    }
  }, [wireResource.data, extraWire, wireKey])

  const handleLoadMoreWire = async () => {
    if (loadingMoreWire || !mergedWire?.hasMore) return
    setLoadingMoreWire(true)
    try {
      const page = await communityApi.wire({
        filter: wireFilter,
        symbol: symbolFilter || undefined,
        q: searchQuery || undefined,
        offset: mergedWire.nextOffset,
        limit: 20,
      })
      setExtraWire((prev) => ({
        key: wireKey,
        items: prev.key === wireKey ? [...prev.items, ...page.items] : page.items,
        nextOffset: page.nextOffset,
        hasMore: page.hasMore,
      }))
    } catch (err) {
      setStatusMessage(extractApiErrorMessage(err, "Không thể tải thêm tin nhanh."))
    } finally {
      setLoadingMoreWire(false)
    }
  }

  // Derive Focus Tickers ("Tâm điểm cổ phiếu") from active stream & wire tickers enriched with market snapshot
  const focusTickers: FocusTickerItem[] = useMemo(() => {
    const pctBySym = new Map<string, number | null>()
    for (const s of auxResource.data?.snapshot?.stocks ?? []) {
      const sym = (s.symbol || "").toUpperCase()
      if (!sym) continue
      const pct = typeof s.change_pct === "number" ? s.change_pct : typeof s.changePercent === "number" ? s.changePercent : null
      pctBySym.set(sym, pct)
    }

    const counts = new Map<string, number>()
    const bump = (sym?: string) => {
      if (!sym) return
      const u = sym.trim().toUpperCase()
      if (!u || u === "GENERAL" || u === "MACRO" || u === "VNINDEX" || u === "HNX" || u === "UPCOM") return
      counts.set(u, (counts.get(u) ?? 0) + 1)
    }
    for (const item of streamItems) {
      if (item.kind === "STORY") item.symbols.forEach(bump)
      else item.taggedSymbols.forEach(bump)
    }
    for (const w of mergedWire?.items ?? []) bump(w.symbol)

    const ranked = Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([symbol]) => ({ symbol, changePct: pctBySym.get(symbol) ?? null }))

    if (ranked.length >= 4) return ranked

    // Fallback to liquid HOSE snapshot symbols if feed has few tagged tickers
    for (const [symbol, changePct] of pctBySym.entries()) {
      if (ranked.length >= 8) break
      if (!ranked.some((r) => r.symbol === symbol)) {
        ranked.push({ symbol, changePct })
      }
    }
    return ranked
  }, [auxResource.data?.snapshot?.stocks, streamItems, mergedWire?.items])

  const handleRefreshAll = () => {
    setExtraStream({ key: "", items: [], nextOffset: null, hasMore: null })
    setExtraWire({ key: "", items: [], nextOffset: null, hasMore: null })
    void streamResource.reload()
    void wireResource.reload()
    void auxResource.reload()
  }

  const isAdmin = Boolean(streamResource.data?.isAdmin)
  const followingEmpty = Boolean(streamResource.data?.followingEmpty)
  const wireBadgeCount = mergedWire?.items.length ?? 0

  return (
    <Page
      title="Cộng đồng đầu tư"
      sub="Góc nhìn nhà đầu tư trên dữ liệu thật"
      actions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleRefreshAll}
            aria-label="Làm mới bảng tin và thảo luận"
            title="Làm mới"
            className="inline-flex items-center justify-center w-8.5 h-8.5 rounded-[7px] border border-line bg-surface text-secondary hover:border-line-strong hover:text-ink transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden />
          </button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => {
              setComposerExpanded(true)
              setMobilePane("stream")
              window.scrollTo({ top: 0, behavior: "smooth" })
            }}
          >
            <PenSquare className="w-3.5 h-3.5" aria-hidden />
            <span>Viết bài</span>
          </Button>
        </div>
      }
    >
      {/* Transient status notice */}
      {statusMessage && (
        <div
          role="status"
          aria-live="polite"
          className="mb-4 flex items-center justify-between gap-3 border-l-2 border-mineral bg-surface px-3.5 py-2 text-[12.5px] text-ink"
        >
          <span>{statusMessage}</span>
          <button
            type="button"
            onClick={() => setStatusMessage("")}
            aria-label="Đóng thông báo"
            className="text-muted hover:text-ink cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Mobile (<1024px) sticky switcher between Cộng đồng and Tin nhanh */}
      <div
        role="tablist"
        aria-label="Chuyển đổi góc nhìn di động"
        className="lg:hidden sticky top-0 z-20 -mx-4 px-4 mb-4 flex items-center gap-6 border-b border-line bg-paper/95 backdrop-blur-sm"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === "stream"}
          onClick={() => setMobilePane("stream")}
          className={`relative py-2.5 text-[13px] transition-colors cursor-pointer ${
            mobilePane === "stream"
              ? "text-ink font-semibold after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-mineral"
              : "text-secondary hover:text-ink"
          }`}
        >
          Cộng đồng
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobilePane === "wire"}
          onClick={() => setMobilePane("wire")}
          className={`relative py-2.5 inline-flex items-center gap-1.5 text-[13px] transition-colors cursor-pointer ${
            mobilePane === "wire"
              ? "text-ink font-semibold after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-mineral"
              : "text-secondary hover:text-ink"
          }`}
        >
          <span>Tin nhanh</span>
          {wireBadgeCount > 0 && (
            <span className="font-mono tnum text-[11px] text-muted">{wireBadgeCount}</span>
          )}
        </button>
      </div>

      {/* Layout A: Social Discussion Stream (left) + Sticky Live News Wire Rail (340px right) */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-8 items-start">
        {/* LEFT COLUMN: Social Discussion Stream */}
        <section
          aria-label="Dòng thảo luận cộng đồng"
          className={`min-w-0 ${mobilePane === "wire" ? "hidden lg:block" : "block"}`}
        >
          {/* 1-line expandable Inline Composer */}
          <InlineComposer
            isAuthenticated={isAuthenticated}
            userDisplayName={name}
            expanded={composerExpanded}
            quoteTarget={quoteTarget}
            onExpandedChange={setComposerExpanded}
            onClearQuote={() => setQuoteTarget(null)}
            onPosted={({ heldForModeration }) => {
              setStatusMessage(
                heldForModeration
                  ? "Bài viết của bạn đang chờ bộ lọc kiểm duyệt cộng đồng xác nhận."
                  : "Đã đăng bài viết lên Cộng đồng đầu tư.",
              )
              setStreamTab("new")
              setExtraStream({ key: "", items: [], nextOffset: null, hasMore: null })
              void streamResource.reload()
            }}
            onNotify={setStatusMessage}
          />

          {/* Stream Tabs + Compact Search + Active $SYMBOL chip */}
          <div className="pt-4 pb-2 border-b border-line flex flex-wrap items-center justify-between gap-3">
            <div
              role="tablist"
              aria-label="Bộ lọc dòng thảo luận"
              className="flex items-center gap-5 overflow-x-auto no-scrollbar"
            >
              {STREAM_TABS.map((t) => {
                const active = streamTab === t.id
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setStreamTab(t.id)}
                    className={`relative pb-2.5 text-[13px] whitespace-nowrap transition-colors cursor-pointer ${
                      active
                        ? "text-ink font-semibold after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-mineral"
                        : "text-secondary hover:text-ink"
                    }`}
                  >
                    {t.label}
                  </button>
                )
              })}
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto sm:ml-auto pb-1.5">
              {symbolFilter && (
                <span className="inline-flex items-center gap-1 rounded-[6px] border border-mineral/50 bg-mineral/10 px-2 py-1 font-mono text-[11.5px] font-semibold text-mineral shrink-0">
                  ${symbolFilter}
                  <button
                    type="button"
                    onClick={() => setSymbolFilter("")}
                    aria-label={`Bỏ lọc mã $${symbolFilter}`}
                    className="hover:text-ink cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}

              <div className="relative flex-1 sm:flex-none sm:w-52">
                <Search
                  className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden
                />
                <input
                  type="search"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Tìm mã hoặc chủ đề…"
                  aria-label="Tìm kiếm thảo luận hoặc mã cổ phiếu"
                  className="w-full h-8 rounded-[7px] border border-line bg-surface pl-8 pr-3 text-[12.5px] text-ink placeholder:text-muted outline-none focus:border-mineral"
                />
              </div>
            </div>
          </div>

          {/* Stream Body */}
          {streamResource.loading && streamItems.length === 0 ? (
            <div className="py-10 space-y-6">
              {Array.from({ length: 3 }).map((_, idx) => (
                <div key={idx} className="space-y-2.5 pb-6 border-b border-line">
                  <div className="h-3.5 w-36 rounded bg-soft animate-pulse" />
                  <div className="h-5 w-3/4 rounded bg-soft animate-pulse" />
                  <div className="h-4 w-full rounded bg-soft/70 animate-pulse" />
                </div>
              ))}
            </div>
          ) : streamResource.error ? (
            <div className="py-10 space-y-3">
              <p role="alert" className="text-[13.5px] text-loss">
                {extractApiErrorMessage(streamResource.error, "Không thể tải dòng thảo luận cộng đồng.")}
              </p>
              <button
                type="button"
                onClick={handleRefreshAll}
                className="h-8 rounded-[7px] border border-line px-3.5 text-[12.5px] text-secondary hover:text-ink cursor-pointer"
              >
                Thử tải lại
              </button>
            </div>
          ) : followingEmpty ? (
            <div className="py-12 max-w-[48ch] space-y-2.5">
              <h2 className="text-[15px] font-semibold text-ink">Chưa có mã nào trong danh mục theo dõi</h2>
              <p className="text-[13.5px] leading-relaxed text-secondary text-pretty">
                {isAuthenticated
                  ? "Thêm các cổ phiếu bạn quan tâm vào Watchlist hoặc Danh mục đầu tư để lọc riêng các phân tích và thảo luận liên quan."
                  : "Đăng nhập để theo dõi danh sách cổ phiếu yêu thích và nhận thảo luận chuyên biệt theo danh mục."}
              </p>
              <div className="pt-1 flex items-center gap-4 text-[13px]">
                {isAuthenticated ? (
                  <Link to="/discovery" className="font-semibold text-mineral hover:underline">
                    Mở Bộ lọc HOSE →
                  </Link>
                ) : (
                  <Link to="/login?next=/community" className="font-semibold text-mineral hover:underline">
                    Đăng nhập →
                  </Link>
                )}
                <button
                  type="button"
                  onClick={() => setStreamTab("hot")}
                  className="text-secondary hover:text-ink cursor-pointer"
                >
                  Xem tab Nổi bật
                </button>
              </div>
            </div>
          ) : streamItems.length === 0 ? (
            <div className="py-12 max-w-[48ch] space-y-2.5">
              <h2 className="text-[15px] font-semibold text-ink">
                {streamTab === "needs_view"
                  ? "Tất cả câu hỏi gần đây đều đã có phản hồi"
                  : "Chưa tìm thấy bài thảo luận phù hợp"}
              </h2>
              <p className="text-[13.5px] leading-relaxed text-secondary text-pretty">
                {symbolFilter || searchQuery
                  ? "Thử bỏ bộ lọc mã hoặc mở rộng từ khóa để xem thêm góc nhìn từ cộng đồng."
                  : "Hãy trích dẫn một bản tin ở cột Tin nhanh bên cạnh hoặc viết luận điểm đầu tiên."}
              </p>
              <div className="pt-1 flex items-center gap-4 text-[13px]">
                {(symbolFilter || searchQuery) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSymbolFilter("")
                      setSearchInput("")
                      setSearchQuery("")
                    }}
                    className="font-semibold text-mineral hover:underline cursor-pointer"
                  >
                    Xóa bộ lọc
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setComposerExpanded(true)}
                  className="text-secondary hover:text-ink cursor-pointer"
                >
                  Mở khung viết bài →
                </button>
              </div>
            </div>
          ) : (
            <CommunityStream
              items={streamItems}
              isAuthenticated={isAuthenticated}
              isAdmin={isAdmin}
              hasMore={streamHasMore}
              loadingMore={loadingMoreStream}
              onLoadMore={() => void handleLoadMoreStream()}
              onSelectSymbol={handleSelectSymbol}
              onOpenReader={handleOpenReader}
              onQuoteArticle={handleQuoteArticle}
              onQuotePost={handleQuotePost}
              onReactionUpdated={handleReactionUpdated}
              onReviewPost={handleReviewPost}
              onNotify={setStatusMessage}
            />
          )}
        </section>

        {/* RIGHT STICKY RAIL: Live News Wire + Focus Tickers + Conditional Leaderboard */}
        <div
          className={`lg:sticky lg:top-6 min-w-0 lg:border-l lg:border-line lg:pl-7 ${
            mobilePane === "stream" ? "hidden lg:block" : "block"
          }`}
        >
          <NewsWireRail
            wire={mergedWire}
            wireLoading={wireResource.loading}
            wireFilter={wireFilter}
            activeSymbol={symbolFilter}
            focusTickers={focusTickers}
            analysts={auxResource.data?.leaderboard?.analysts ?? []}
            onChangeFilter={setWireFilter}
            onSelectSymbol={handleSelectSymbol}
            onOpenReader={(docId) => handleOpenReader(docId, "article")}
            onQuoteArticle={handleQuoteArticle}
            onLoadMoreWire={() => void handleLoadMoreWire()}
            loadingMoreWire={loadingMoreWire}
          />
        </div>
      </div>

      {/* Native <dialog> 3-Tab Reader Desk */}
      <ArticleReaderDialog
        docId={readerState.docId}
        initialTab={readerState.tab}
        initialAiOverride={readerState.docId != null ? aiOverrides[readerState.docId] ?? null : null}
        isAuthenticated={isAuthenticated}
        watchedSymbols={watchedSymbols}
        onClose={() => setReaderState({ docId: null, tab: "article" })}
        onToggleWatchlist={(sym) => void handleToggleWatchlist(sym)}
        onQuoteToComposer={handleQuoteArticle}
        onAiReady={handleAiReady}
        onReactionUpdated={handleReactionUpdated}
        onNotify={setStatusMessage}
      />
    </Page>
  )
}
