"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { BarChart3, Bookmark, ImagePlus, Newspaper, RefreshCw, Search, X } from "lucide-react"
import { Link } from "@/lib/router"
import { useAuth } from "@/lib/auth"
import {
  communityApi,
  extractApiErrorMessage,
  marketApi,
  type AnalyzeNewsApiResponse,
  type CommunityStreamEntry,
  type CommunityStreamResponse,
  type LiveNewsWireResponse,
  type PostImageAttachment,
  type PostStanceTag,
  type StreamPostEntry,
  type StreamQuotedArticle,
  type StreamQuotedPost,
  type StreamTabType,
  type UserWatchlistDto,
  type WireFilterType,
} from "@/lib/api"
import { useResource } from "@/lib/api/use-resource"
import { ArticleReaderDialog, type ReaderTabKey } from "./_components/ArticleReaderDialog"
import { CommentsSheetModal } from "./_components/CommentsSheetModal"
import {
  CreatePostModal,
  type ComposerInitialMode,
  type ComposerQuoteTarget,
} from "./_components/CreatePostModal"
import { ImageLightbox } from "./_components/ImageLightbox"
import { MarketHighlightsStrip } from "./_components/MarketHighlightsStrip"
import { NewsTabList } from "./_components/NewsTabList"
import { SocialPostCard } from "./_components/SocialPostCard"
import { SocialStoryCard } from "./_components/SocialStoryCard"
import { UserAvatar } from "./_components/UserAvatar"

type CommunityViewTab = "hot" | "new" | "following" | "news" | "saved"

interface SnapshotStockRow {
  symbol?: string
  change_pct?: number | null
  changePercent?: number | null
}

const VIEW_TABS: Array<{ id: CommunityViewTab; label: string }> = [
  { id: "hot", label: "Dành cho bạn" },
  { id: "new", label: "Mới nhất" },
  { id: "following", label: "Đang theo dõi" },
  { id: "news", label: "Tin thị trường" },
  { id: "saved", label: "Đã lưu" },
]

export default function CommunityPage() {
  const { user, name } = useAuth()
  const isAuthenticated = Boolean(user)
  const displayName = name || user?.displayName || "Nhà đầu tư"

  const [activeTab, setActiveTab] = useState<CommunityViewTab>("hot")
  const [wireFilter, setWireFilter] = useState<WireFilterType>("material")
  const [symbolFilter, setSymbolFilter] = useState("")
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchInput, setSearchInput] = useState("")
  const [searchQuery, setSearchQuery] = useState("")
  const [statusMessage, setStatusMessage] = useState("")

  // FB / IG Composer modal state
  const [composerOpen, setComposerOpen] = useState(false)
  const [composerMode, setComposerMode] = useState<ComposerInitialMode>("text")
  const [quoteTarget, setQuoteTarget] = useState<ComposerQuoteTarget | null>(null)
  const [editingPost, setEditingPost] = useState<StreamPostEntry | null>(null)

  // Comments sheet modal + Image Lightbox + Article Reader modal
  const [commentsPost, setCommentsPost] = useState<StreamPostEntry | null>(null)
  const [lightboxState, setLightboxState] = useState<{
    images: PostImageAttachment[]
    index: number | null
  }>({ images: [], index: null })
  const [readerState, setReaderState] = useState<{ docId: number | null; tab: ReaderTabKey }>({
    docId: null,
    tab: "article",
  })
  const [aiOverrides, setAiOverrides] = useState<Record<number, AnalyzeNewsApiResponse>>({})

  // Optimistic local overrides so edit/delete/comment/bookmark feel instant
  const [removedPostIds, setRemovedPostIds] = useState<Set<string>>(() => new Set())
  const [approvedPostIds, setApprovedPostIds] = useState<Set<string>>(() => new Set())
  const [commentCountOverrides, setCommentCountOverrides] = useState<Record<string, number>>({})
  const [editedPostOverrides, setEditedPostOverrides] = useState<
    Record<
      string,
      { content: string; stanceTag: PostStanceTag | null; images: PostImageAttachment[]; editedAt: string }
    >
  >({})

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSearchQuery(searchInput.trim())
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  // Auto-dismiss transient status toast
  useEffect(() => {
    if (!statusMessage) return
    const timer = window.setTimeout(() => setStatusMessage(""), 4200)
    return () => window.clearTimeout(timer)
  }, [statusMessage])

  const streamTabParam: StreamTabType = activeTab === "news" ? "hot" : activeTab
  const streamKey = `${streamTabParam}:${symbolFilter}:${searchQuery}`
  const wireKey = `${wireFilter}:${symbolFilter}:${searchQuery}`

  const streamResource = useResource<CommunityStreamResponse>(
    () =>
      communityApi.stream({
        tab: streamTabParam,
        symbol: symbolFilter || undefined,
        q: searchQuery || undefined,
        offset: 0,
        limit: 15,
      }),
    [streamTabParam, symbolFilter, searchQuery, user?.id],
  )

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

  const auxResource = useResource<{
    snapshot: { stocks?: SnapshotStockRow[] } | null
    watchlists: UserWatchlistDto[]
  }>(async () => {
    const [snapshot, watchlists] = await Promise.all([
      marketApi.snapshot().catch(() => null),
      isAuthenticated ? communityApi.watchlists().catch(() => []) : Promise.resolve([]),
    ])
    return { snapshot, watchlists }
  }, [isAuthenticated])

  // Pagination state
  const [extraStream, setExtraStream] = useState<{
    key: string
    items: CommunityStreamEntry[]
    nextOffset: number | null
    hasMore: boolean | null
  }>({ key: "", items: [], nextOffset: null, hasMore: null })
  const [loadingMoreStream, setLoadingMoreStream] = useState(false)

  const [extraWire, setExtraWire] = useState<{
    key: string
    items: LiveNewsWireResponse["items"]
    nextOffset: number | null
    hasMore: boolean | null
  }>({ key: "", items: [], nextOffset: null, hasMore: null })
  const [loadingMoreWire, setLoadingMoreWire] = useState(false)

  const changeBySymbol = useMemo(() => {
    const map = new Map<string, number>()
    for (const row of auxResource.data?.snapshot?.stocks ?? []) {
      const sym = String(row.symbol || "").toUpperCase()
      const pct = row.change_pct ?? row.changePercent
      if (sym && typeof pct === "number" && Number.isFinite(pct)) {
        map.set(sym, pct)
      }
    }
    return map
  }, [auxResource.data?.snapshot])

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
          await communityApi.createWatchlist("Theo dõi chính", [upper])
          setStatusMessage(`Đã thêm $${upper} vào danh mục theo dõi.`)
        } else {
          const exists = primary.symbols.map((x) => x.toUpperCase()).includes(upper)
          const nextSymbols = exists
            ? primary.symbols.filter((x) => x.toUpperCase() !== upper)
            : [...primary.symbols, upper]
          await communityApi.updateWatchlist(primary.id, nextSymbols)
          setStatusMessage(
            exists
              ? `Đã gỡ $${upper} khỏi danh mục theo dõi.`
              : `Đã thêm $${upper} vào danh mục theo dõi.`,
          )
        }
        auxResource.reload()
      } catch (err) {
        setStatusMessage(extractApiErrorMessage(err, "Không thể cập nhật danh mục theo dõi."))
      }
    },
    [isAuthenticated, watchlists, auxResource],
  )

  const openComposer = (mode: ComposerInitialMode = "text", quote?: ComposerQuoteTarget | null) => {
    if (!isAuthenticated) {
      setStatusMessage("Đăng nhập để chia sẻ góc nhìn, ảnh biểu đồ hoặc tạo bình chọn.")
      return
    }
    setEditingPost(null)
    setComposerMode(mode)
    setQuoteTarget(quote ?? null)
    setComposerOpen(true)
  }

  const handleQuoteArticle = (article: StreamQuotedArticle) => {
    setReaderState({ docId: null, tab: "article" })
    openComposer("text", { type: "article", article })
  }

  const handleQuotePost = (post: StreamQuotedPost) => {
    openComposer("text", { type: "post", post })
  }

  const handleEditPost = (post: StreamPostEntry) => {
    setQuoteTarget(null)
    setComposerMode("text")
    setEditingPost(post)
    setComposerOpen(true)
  }

  const handleReviewPost = async (postId: string, action: "APPROVE" | "REJECT") => {
    try {
      await communityApi.reviewPost(postId, action)
      if (action === "REJECT") {
        setRemovedPostIds((prev) => new Set(prev).add(postId))
        setStatusMessage("Đã loại bỏ bài viết khỏi luồng hiển thị.")
      } else {
        setApprovedPostIds((prev) => new Set(prev).add(postId))
        setStatusMessage("Đã duyệt đăng bài viết lên Cộng đồng.")
      }
    } catch (err) {
      setStatusMessage(extractApiErrorMessage(err, "Không thể xử lý duyệt bài."))
    }
  }

  const handleLoadMoreStream = async () => {
    const nextOffset =
      extraStream.key === streamKey && extraStream.nextOffset != null
        ? extraStream.nextOffset
        : streamResource.data?.nextOffset ?? 0
    if (loadingMoreStream) return
    setLoadingMoreStream(true)
    try {
      const res = await communityApi.stream({
        tab: streamTabParam,
        symbol: symbolFilter || undefined,
        q: searchQuery || undefined,
        offset: nextOffset,
        limit: 15,
      })
      setExtraStream((prev) => ({
        key: streamKey,
        items: prev.key === streamKey ? [...prev.items, ...res.items] : res.items,
        nextOffset: res.nextOffset,
        hasMore: res.hasMore,
      }))
    } catch (err) {
      setStatusMessage(extractApiErrorMessage(err, "Không thể tải thêm bài viết."))
    } finally {
      setLoadingMoreStream(false)
    }
  }

  const handleLoadMoreWire = async () => {
    const nextOffset =
      extraWire.key === wireKey && extraWire.nextOffset != null
        ? extraWire.nextOffset
        : wireResource.data?.nextOffset ?? 0
    if (loadingMoreWire) return
    setLoadingMoreWire(true)
    try {
      const res = await communityApi.wire({
        filter: wireFilter,
        symbol: symbolFilter || undefined,
        q: searchQuery || undefined,
        offset: nextOffset,
        limit: 20,
      })
      setExtraWire((prev) => ({
        key: wireKey,
        items: prev.key === wireKey ? [...prev.items, ...res.items] : res.items,
        nextOffset: res.nextOffset,
        hasMore: res.hasMore,
      }))
    } catch (err) {
      setStatusMessage(extractApiErrorMessage(err, "Không thể tải thêm tin thị trường."))
    } finally {
      setLoadingMoreWire(false)
    }
  }

  const combinedStreamItems = useMemo(() => {
    const base = streamResource.data?.items ?? []
    const extra = extraStream.key === streamKey ? extraStream.items : []
    const seen = new Set<string>()
    const merged: CommunityStreamEntry[] = []
    for (const item of [...base, ...extra]) {
      if (seen.has(item.id) || removedPostIds.has(item.id)) continue
      seen.add(item.id)
      if (item.kind !== "STORY") {
        const edited = editedPostOverrides[item.id]
        const countOverride = commentCountOverrides[item.id]
        const status = approvedPostIds.has(item.id) ? "PUBLISHED" : item.status
        merged.push({
          ...item,
          status,
          ...(edited
            ? {
                content: edited.content,
                stanceTag: edited.stanceTag,
                images: edited.images,
                editedAt: edited.editedAt,
              }
            : {}),
          ...(countOverride !== undefined ? { commentsCount: countOverride } : {}),
        })
      } else {
        merged.push(item)
      }
    }
    return merged
  }, [
    streamResource.data?.items,
    extraStream,
    streamKey,
    removedPostIds,
    approvedPostIds,
    editedPostOverrides,
    commentCountOverrides,
  ])

  const combinedWireItems = useMemo(() => {
    const base = wireResource.data?.items ?? []
    const extra = extraWire.key === wireKey ? extraWire.items : []
    const seen = new Set<number>()
    const out: LiveNewsWireResponse["items"] = []
    for (const item of [...base, ...extra]) {
      if (seen.has(item.docId)) continue
      seen.add(item.docId)
      out.push(item)
    }
    return out
  }, [wireResource.data?.items, extraWire, wireKey])

  const streamHasMore =
    extraStream.key === streamKey && extraStream.hasMore !== null
      ? extraStream.hasMore
      : streamResource.data?.hasMore ?? false

  const wireHasMore =
    extraWire.key === wireKey && extraWire.hasMore !== null
      ? extraWire.hasMore
      : wireResource.data?.hasMore ?? false

  const handleSelectSymbol = (sym: string) => {
    const upper = sym.trim().toUpperCase()
    setSymbolFilter((cur) => (cur === upper ? "" : upper))
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  return (
    <div className="relative px-4 pt-5 pb-16">
      {/* Spacious Centered Single-Column IG / Threads / FB Reading Lane (NO right sidebar) */}
      <div className="mx-auto w-full max-w-[760px] space-y-6">
        {/* Compact Social Header */}
        <header className="flex items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-2.5 min-w-0">
            <h1 className="text-[22px] font-semibold tracking-tight text-ink">Cộng đồng</h1>
            {symbolFilter && (
              <span className="inline-flex items-center gap-1 rounded-full border border-mineral/40 bg-mineral/10 px-2.5 py-0.5 font-mono text-[12px] font-semibold text-mineral">
                <span>${symbolFilter}</span>
                <button
                  type="button"
                  onClick={() => setSymbolFilter("")}
                  aria-label="Bỏ lọc mã cổ phiếu"
                  className="hover:text-ink cursor-pointer"
                >
                  <X className="h-3 w-3" aria-hidden />
                </button>
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {searchOpen ? (
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-muted" />
                <input
                  type="search"
                  autoFocus
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Tìm mã $TCB, nội dung…"
                  aria-label="Tìm kiếm trong Cộng đồng"
                  className="h-9 w-[200px] sm:w-[240px] rounded-full border border-line bg-surface pl-8 pr-8 text-[13px] text-ink placeholder:text-muted focus:border-mineral focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput("")
                    setSearchQuery("")
                    setSearchOpen(false)
                  }}
                  aria-label="Đóng tìm kiếm"
                  className="absolute right-2.5 text-muted hover:text-ink cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="Tìm kiếm"
                title="Tìm kiếm"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface text-secondary hover:border-line-strong hover:text-ink cursor-pointer"
              >
                <Search className="h-4 w-4" aria-hidden />
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                streamResource.reload()
                wireResource.reload()
              }}
              aria-label="Làm mới bảng tin"
              title="Làm mới bảng tin"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface text-secondary hover:border-line-strong hover:text-ink cursor-pointer"
            >
              <RefreshCw
                className={`h-4 w-4 ${streamResource.loading ? "animate-spin" : ""}`}
                aria-hidden
              />
            </button>
          </div>
        </header>

        {/* Compact Status Toast */}
        {statusMessage && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-between gap-3 rounded-xl border border-mineral/30 bg-surface px-4 py-2.5 text-[13px] text-ink shadow-sm"
          >
            <span>{statusMessage}</span>
            <button
              type="button"
              onClick={() => setStatusMessage("")}
              aria-label="Đóng thông báo"
              className="text-muted hover:text-ink cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
        )}

        {/* IG Stories-Style Horizontal Market Highlights Strip */}
        {activeTab !== "news" && (
          <MarketHighlightsStrip
            items={combinedWireItems}
            changeBySymbol={changeBySymbol}
            onOpenArticle={(docId) => setReaderState({ docId, tab: "article" })}
            onViewAllNews={() => setActiveTab("news")}
          />
        )}

        {/* Facebook-Style Composer Trigger Card */}
        <section
          aria-label="Tạo bài viết mới"
          className="rounded-2xl border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
        >
          <div className="flex items-center gap-3">
            <UserAvatar name={displayName} seed={user?.id ?? displayName} size="md" />
            <button
              type="button"
              onClick={() => openComposer("text")}
              className="flex-1 rounded-full border border-line bg-soft/45 px-4 py-2.5 text-left text-[14px] text-secondary transition-colors hover:bg-soft hover:text-ink cursor-pointer"
            >
              {isAuthenticated
                ? "Bạn đang nghĩ gì về thị trường hôm nay?"
                : "Đăng nhập để chia sẻ góc nhìn và biểu đồ cùng cộng đồng…"}
            </button>
          </div>

          <div className="mt-3 grid grid-cols-3 gap-1.5 border-t border-line/70 pt-2.5">
            <button
              type="button"
              onClick={() => openComposer("photo")}
              className="inline-flex items-center justify-center gap-1.5 sm:gap-2 rounded-xl py-2 text-[12.5px] font-medium text-secondary whitespace-nowrap transition-colors hover:bg-soft hover:text-ink active:scale-[0.98] cursor-pointer"
            >
              <ImagePlus className="h-4 w-4 text-gain shrink-0" aria-hidden />
              <span className="sm:hidden">Ảnh</span>
              <span className="hidden sm:inline">Ảnh / Biểu đồ</span>
            </button>
            <button
              type="button"
              onClick={() => openComposer("poll")}
              className="inline-flex items-center justify-center gap-2 rounded-xl py-2 text-[12.5px] font-medium text-secondary transition-colors hover:bg-soft hover:text-ink active:scale-[0.98] cursor-pointer"
            >
              <BarChart3 className="h-4 w-4 text-mineral" aria-hidden />
              <span>Bình chọn</span>
            </button>
            <button
              type="button"
              onClick={() => openComposer("quote")}
              className="inline-flex items-center justify-center gap-2 rounded-xl py-2 text-[12.5px] font-medium text-secondary transition-colors hover:bg-soft hover:text-ink active:scale-[0.98] cursor-pointer"
            >
              <Newspaper className="h-4 w-4 text-gold" aria-hidden />
              <span>Trích tin</span>
            </button>
          </div>
        </section>

        {/* Clean Underlined 5-Tab Navigation Bar */}
        <nav
          aria-label="Lọc luồng Cộng đồng"
          className="flex items-center gap-1 overflow-x-auto border-b border-line [scrollbar-width:none]"
        >
          {VIEW_TABS.map((t) => {
            const active = activeTab === t.id
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                aria-current={active ? "page" : undefined}
                className={`relative shrink-0 px-3.5 py-2.5 text-[13.5px] transition-colors cursor-pointer ${
                  active
                    ? "font-semibold text-ink"
                    : "font-medium text-secondary hover:text-ink"
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  {t.id === "saved" && <Bookmark className="h-3.5 w-3.5" aria-hidden />}
                  <span>{t.label}</span>
                </span>
                {active && (
                  <span
                    aria-hidden
                    className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-mineral"
                  />
                )}
              </button>
            )
          })}
        </nav>

        {/* Main Active View */}
        {activeTab === "news" ? (
          <NewsTabList
            filter={wireFilter}
            items={combinedWireItems}
            adminFilings={wireResource.data?.adminFilings ?? []}
            adminFilingsCount={wireResource.data?.adminFilingsCount ?? 0}
            loading={wireResource.loading}
            hasMore={wireHasMore}
            loadingMore={loadingMoreWire}
            onChangeFilter={setWireFilter}
            onSelectSymbol={handleSelectSymbol}
            onOpenReader={(docId, tab) => setReaderState({ docId, tab })}
            onQuoteArticle={handleQuoteArticle}
            onLoadMore={() => void handleLoadMoreWire()}
          />
        ) : (
          <section aria-label="Bảng tin Cộng đồng" className="space-y-6">
            {streamResource.loading && combinedStreamItems.length === 0 ? (
              <div className="space-y-5">
                {[0, 1, 2].map((i) => (
                  <div
                    key={i}
                    className="rounded-2xl border border-line bg-surface p-5 space-y-3"
                  >
                    <div className="flex items-center gap-3">
                      <div className="h-9 w-9 rounded-full bg-soft animate-pulse" />
                      <div className="space-y-1.5">
                        <div className="h-3.5 w-36 rounded bg-soft animate-pulse" />
                        <div className="h-3 w-20 rounded bg-soft/70 animate-pulse" />
                      </div>
                    </div>
                    <div className="h-4 w-5/6 rounded bg-soft animate-pulse" />
                    <div className="h-4 w-2/3 rounded bg-soft/70 animate-pulse" />
                  </div>
                ))}
              </div>
            ) : activeTab === "saved" && !isAuthenticated ? (
              <div className="rounded-2xl border border-line bg-surface p-8 text-center space-y-2.5">
                <Bookmark className="mx-auto h-7 w-7 text-muted" aria-hidden />
                <h2 className="text-[15.5px] font-semibold text-ink">
                  Đăng nhập để xem bài viết đã lưu
                </h2>
                <p className="text-[13px] text-secondary">
                  Lưu lại các phân tích sâu và luận điểm đáng chú ý để đọc lại bất cứ lúc nào.
                </p>
                <div className="pt-1">
                  <Link
                    to="/login"
                    className="inline-flex h-9 items-center rounded-full bg-mineral px-5 text-[13px] font-semibold text-white hover:opacity-95"
                  >
                    Đăng nhập ngay
                  </Link>
                </div>
              </div>
            ) : activeTab === "saved" &&
              (streamResource.data?.savedEmpty || combinedStreamItems.length === 0) ? (
              <div className="rounded-2xl border border-line bg-surface p-8 text-center space-y-2">
                <Bookmark className="mx-auto h-7 w-7 text-muted" aria-hidden />
                <h2 className="text-[15.5px] font-semibold text-ink">Chưa có bài viết nào được lưu</h2>
                <p className="text-[13px] text-secondary">
                  Bấm biểu tượng dấu trang ở góc phải mỗi bài viết để lưu lại cho sau này.
                </p>
              </div>
            ) : activeTab === "following" && streamResource.data?.followingEmpty ? (
              <div className="rounded-2xl border border-line bg-surface p-8 text-center space-y-2">
                <h2 className="text-[15.5px] font-semibold text-ink">
                  Danh mục theo dõi của bạn chưa có mã nào
                </h2>
                <p className="text-[13px] text-secondary">
                  Thêm cổ phiếu quan tâm trong trang Khám phá hoặc khi đọc tin để luồng Đang theo dõi ưu tiên hiển thị.
                </p>
              </div>
            ) : combinedStreamItems.length === 0 ? (
              <div className="rounded-2xl border border-line bg-surface p-8 text-center space-y-2">
                <h2 className="text-[15.5px] font-semibold text-ink">Chưa có bài viết phù hợp</h2>
                <p className="text-[13px] text-secondary">
                  Thử bỏ bộ lọc hoặc mở đầu cuộc thảo luận đầu tiên về mã cổ phiếu bạn đang quan tâm.
                </p>
              </div>
            ) : (
              <>
                {combinedStreamItems.map((entry, idx) => (
                  <div
                    key={entry.id}
                    style={
                      idx >= 4
                        ? {
                            contentVisibility: "auto",
                            containIntrinsicSize: "auto none auto 320px",
                          }
                        : undefined
                    }
                  >
                    {entry.kind === "STORY" ? (
                      <SocialStoryCard
                        entry={entry}
                        onSelectSymbol={handleSelectSymbol}
                        onOpenReader={(docId, tab) => setReaderState({ docId, tab })}
                        onQuoteArticle={handleQuoteArticle}
                      />
                    ) : (
                      <SocialPostCard
                        entry={entry}
                        isAuthenticated={isAuthenticated}
                        isAdmin={Boolean(streamResource.data?.isAdmin)}
                        onSelectSymbol={handleSelectSymbol}
                        onOpenReader={(docId, tab) => setReaderState({ docId, tab })}
                        onOpenComments={(post) => setCommentsPost(post)}
                        onOpenLightbox={(imgs, index) => setLightboxState({ images: imgs, index })}
                        onQuotePost={handleQuotePost}
                        onEditPost={handleEditPost}
                        onDeleted={(postId) => {
                          setRemovedPostIds((prev) => new Set(prev).add(postId))
                        }}
                        onBookmarkChanged={(postId, bookmarked) => {
                          if (activeTab === "saved" && !bookmarked) {
                            setRemovedPostIds((prev) => new Set(prev).add(postId))
                          }
                        }}
                        onReviewPost={handleReviewPost}
                        onNotify={setStatusMessage}
                      />
                    )}
                  </div>
                ))}

                {streamHasMore && (
                  <div className="pt-1 text-center">
                    <button
                      type="button"
                      disabled={loadingMoreStream}
                      onClick={() => void handleLoadMoreStream()}
                      className="inline-flex h-9 items-center justify-center rounded-full border border-line bg-surface px-5 text-[13px] font-medium text-ink-2 hover:border-line-strong hover:text-ink disabled:opacity-50 cursor-pointer"
                    >
                      {loadingMoreStream ? "Đang tải thêm…" : "Xem thêm bài viết"}
                    </button>
                  </div>
                )}
              </>
            )}
          </section>
        )}
      </div>

      {/* FB / IG Create & Edit Post Modal (mounted freshly per open for clean state) */}
      {composerOpen && (
        <CreatePostModal
          open={composerOpen}
          initialMode={composerMode}
          authorName={displayName}
          authorId={user?.id}
          initialQuote={quoteTarget}
          editingPost={editingPost}
          onClose={() => {
            setComposerOpen(false)
            setEditingPost(null)
            setQuoteTarget(null)
          }}
          onSubmitted={(res) => {
            if (res.mode === "edit" && res.updatedContent !== undefined && res.editedAt) {
              setEditedPostOverrides((prev) => ({
                ...prev,
                [res.postId]: {
                  content: res.updatedContent!,
                  stanceTag: res.updatedStance ?? null,
                  images: res.updatedImages ?? [],
                  editedAt: res.editedAt!,
                },
              }))
              setStatusMessage("Đã lưu chỉnh sửa bài viết.")
            } else {
              setStatusMessage(
                res.held
                  ? "Bài viết đang chờ quản trị viên kiểm duyệt trước khi hiển thị công khai."
                  : "Đã đăng bài viết lên Cộng đồng.",
              )
              if (activeTab === "news" || activeTab === "saved") {
                setActiveTab("new")
              }
              streamResource.reload()
            }
          }}
        />
      )}

      {/* IG / FB Focus Threaded Comments Modal */}
      {commentsPost && (
        <CommentsSheetModal
          key={commentsPost.id}
          post={commentsPost}
          isAuthenticated={isAuthenticated}
          currentUserName={displayName}
          currentUserId={user?.id}
          onClose={() => setCommentsPost(null)}
          onSelectSymbol={handleSelectSymbol}
          onCountChanged={(postId, nextCount) => {
            setCommentCountOverrides((prev) => ({ ...prev, [postId]: nextCount }))
          }}
          onHideAiReply={async (postId) => {
            await communityApi.hideAiReply(postId)
            setStatusMessage("Đã ẩn phản hồi đối chiếu AI trên bài viết của bạn.")
          }}
          onNotify={setStatusMessage}
        />
      )}

      {/* Photo Lightbox */}
      <ImageLightbox
        images={lightboxState.images}
        index={lightboxState.index}
        onChangeIndex={(next) => setLightboxState((prev) => ({ ...prev, index: next }))}
        onClose={() => setLightboxState({ images: [], index: null })}
      />

      {/* Article Reader + BCTC + Deep AI Memo + Blind Vote Dialog */}
      <ArticleReaderDialog
        docId={readerState.docId}
        initialTab={readerState.tab}
        initialAiOverride={readerState.docId != null ? aiOverrides[readerState.docId] ?? null : null}
        isAuthenticated={isAuthenticated}
        watchedSymbols={watchedSymbols}
        onClose={() => setReaderState({ docId: null, tab: "article" })}
        onToggleWatchlist={(sym) => void handleToggleWatchlist(sym)}
        onQuoteToComposer={handleQuoteArticle}
        onAiReady={(docId, res) => setAiOverrides((prev) => ({ ...prev, [docId]: res }))}
        onNotify={setStatusMessage}
      />
    </div>
  )
}
