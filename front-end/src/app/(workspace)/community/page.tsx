"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { BarChart3, Bookmark, ImagePlus, Newspaper, Search, X } from "lucide-react"
import { Link } from "@/lib/router"
import { useAuth } from "@/lib/auth"
import { openSoftAuthModal } from "@/components/SoftAuthModal"
import {
  communityApi,
  extractApiErrorMessage,
  marketApi,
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

  // Optimistic local overrides so edit/delete/comment/bookmark feel instant
  const [removedPostIds, setRemovedPostIds] = useState<Set<string>>(() => new Set())
  const [unsavedPostIds, setUnsavedPostIds] = useState<Set<string>>(() => new Set())
  const [hiddenAiPostIds, setHiddenAiPostIds] = useState<Set<string>>(() => new Set())
  const [approvedPostIds, setApprovedPostIds] = useState<Set<string>>(() => new Set())
  const [commentCountOverrides, setCommentCountOverrides] = useState<Record<string, number>>({})
  const [editedPostOverrides, setEditedPostOverrides] = useState<
    Record<
      string,
      {
        content: string
        taggedSymbols?: string[]
        stanceTag: PostStanceTag | null
        status?: string
        images: PostImageAttachment[]
        editedAt: string
      }
    >
  >({})
  const streamMoreGenRef = useRef(0)
  const wireMoreGenRef = useRef(0)
  const deepLinkHandledRef = useRef(false)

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
  const streamKey = `${streamTabParam}:${symbolFilter}:${searchQuery}:${user?.id ?? "anon"}`
  const wireKey = `${wireFilter}:${symbolFilter}:${searchQuery}`

  const streamResource = useResource<{ key: string; data: CommunityStreamResponse }>(
    async () => {
      const data = await communityApi.stream({
        tab: streamTabParam,
        symbol: symbolFilter || undefined,
        q: searchQuery || undefined,
        offset: 0,
        limit: 15,
      })
      return { key: streamKey, data }
    },
    [streamTabParam, symbolFilter, searchQuery, user?.id],
  )

  const wireResource = useResource<{ key: string; data: LiveNewsWireResponse }>(
    async () => {
      const data = await communityApi.wire({
        filter: wireFilter,
        symbol: symbolFilter || undefined,
        q: searchQuery || undefined,
        offset: 0,
        limit: 20,
      })
      return { key: wireKey, data }
    },
    [wireFilter, symbolFilter, searchQuery],
  )

  const streamData = streamResource.data?.key === streamKey ? streamResource.data.data : null
  const wireData = wireResource.data?.key === wireKey ? wireResource.data.data : null
  const isStreamLoading = streamResource.loading || (streamResource.fetching && !streamData)
  const isWireLoading = wireResource.loading || (wireResource.fetching && !wireData)
  const streamErrorMessage =
    !isStreamLoading && streamResource.error
      ? extractApiErrorMessage(streamResource.error, "Không thể tải luồng Cộng đồng.")
      : null
  const wireErrorMessage =
    !isWireLoading && wireResource.error
      ? extractApiErrorMessage(wireResource.error, "Không thể tải tin thị trường.")
      : null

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
  const [loadingMoreStreamKey, setLoadingMoreStreamKey] = useState<string | null>(null)

  const [extraWire, setExtraWire] = useState<{
    key: string
    items: LiveNewsWireResponse["items"]
    nextOffset: number | null
    hasMore: boolean | null
  }>({ key: "", items: [], nextOffset: null, hasMore: null })
  const [loadingMoreWireKey, setLoadingMoreWireKey] = useState<string | null>(null)
  const loadingMoreStream = loadingMoreStreamKey === streamKey
  const loadingMoreWire = loadingMoreWireKey === wireKey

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
        openSoftAuthModal({
          title: `Theo dõi cổ phiếu ${upper}`,
          description: `Đăng nhập tài khoản miễn phí để lưu ${upper} vào danh mục theo dõi và nhận cập nhật biến động.`,
          nextPath: "/community",
        })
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
      openSoftAuthModal({
        title: "Tham gia thảo luận cùng cộng đồng HOSE",
        description: "Đăng nhập để chia sẻ góc nhìn cổ phiếu, đính kèm vị thế đã xác thực hoặc tạo bình chọn.",
        nextPath: "/community",
      })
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

  // Invalidate any in-flight load-more pagination when the active filter/tab changes
  useEffect(() => {
    streamMoreGenRef.current += 1
  }, [streamKey])

  useEffect(() => {
    wireMoreGenRef.current += 1
  }, [wireKey])

  // Support shared deep-links `/community?post=<id>` by opening the post discussion sheet
  useEffect(() => {
    if (deepLinkHandledRef.current || typeof window === "undefined") return
    const postId = new URLSearchParams(window.location.search).get("post")?.trim()
    if (!postId) return
    deepLinkHandledRef.current = true
    let cancelled = false

    communityApi
      .postDetail(postId)
      .then((detail) => {
        if (cancelled) return
        const kind: StreamPostEntry["kind"] =
          detail.postKind === "AI_DIGEST"
            ? "AI_DIGEST"
            : detail.postKind === "AI_BRIEF"
              ? "AI_BRIEF"
              : "USER_THESIS"
        setCommentsPost({
          kind,
          id: detail.id,
          status: detail.status ?? "PUBLISHED",
          pinned: false,
          hotScore: 0,
          authorId: detail.authorId,
          authorName: detail.author?.displayName || (detail.authorIsAi ? "AIInvest Research" : "Nhà đầu tư"),
          authorIsAi: Boolean(detail.authorIsAi),
          authorPlanCode: null,
          content: detail.content,
          taggedSymbols: detail.taggedSymbols ?? [],
          postType: null,
          stanceTag: detail.stanceTag ?? null,
          format: null,
          digestType: detail.digestType ?? null,
          periodLabel: detail.periodLabel ?? null,
          sourceNote: detail.sourceNote ?? null,
          headline: detail.headline ?? null,
          coverImage: detail.coverImage ?? null,
          impactLean: null,
          criticAvg: null,
          moderationFlags: [],
          dataSnapshot: null,
          liveValuation: null,
          quotedArticle: null,
          quotedPost: null,
          counterCount: 0,
          likesCount: detail.likesCount ?? 0,
          likedByMe: false,
          images: detail.images ?? [],
          poll: null,
          commentsCount: detail.commentsCount ?? 0,
          topComments: [],
          reactions: null,
          myVote: null,
          aiReplyHidden: Boolean(detail.aiReplyHidden),
          canHideAiReply: Boolean(detail.canHideAiReply),
          createdAt: detail.createdAt,
        })
      })
      .catch(() => {
        if (!cancelled) {
          setStatusMessage("Bài viết được chia sẻ không tồn tại hoặc đã bị gỡ.")
        }
      })

    return () => {
      cancelled = true
    }
  }, [])

  const handleLoadMoreStream = async () => {
    const nextOffset =
      extraStream.key === streamKey && extraStream.nextOffset != null
        ? extraStream.nextOffset
        : streamData?.nextOffset ?? 0
    if (loadingMoreStream) return
    const gen = ++streamMoreGenRef.current
    const targetKey = streamKey
    setLoadingMoreStreamKey(targetKey)
    try {
      const res = await communityApi.stream({
        tab: streamTabParam,
        symbol: symbolFilter || undefined,
        q: searchQuery || undefined,
        offset: nextOffset,
        limit: 15,
      })
      if (streamMoreGenRef.current !== gen) return
      setExtraStream((prev) => ({
        key: targetKey,
        items: prev.key === targetKey ? [...prev.items, ...res.items] : res.items,
        nextOffset: res.nextOffset,
        hasMore: res.hasMore,
      }))
    } catch (err) {
      if (streamMoreGenRef.current === gen) {
        setStatusMessage(extractApiErrorMessage(err, "Không thể tải thêm bài viết."))
      }
    } finally {
      if (streamMoreGenRef.current === gen) {
        setLoadingMoreStreamKey(null)
      }
    }
  }

  const handleLoadMoreWire = async () => {
    const nextOffset =
      extraWire.key === wireKey && extraWire.nextOffset != null
        ? extraWire.nextOffset
        : wireData?.nextOffset ?? 0
    if (loadingMoreWire) return
    const gen = ++wireMoreGenRef.current
    const targetKey = wireKey
    setLoadingMoreWireKey(targetKey)
    try {
      const res = await communityApi.wire({
        filter: wireFilter,
        symbol: symbolFilter || undefined,
        q: searchQuery || undefined,
        offset: nextOffset,
        limit: 20,
      })
      if (wireMoreGenRef.current !== gen) return
      setExtraWire((prev) => ({
        key: targetKey,
        items: prev.key === targetKey ? [...prev.items, ...res.items] : res.items,
        nextOffset: res.nextOffset,
        hasMore: res.hasMore,
      }))
    } catch (err) {
      if (wireMoreGenRef.current === gen) {
        setStatusMessage(extractApiErrorMessage(err, "Không thể tải thêm tin thị trường."))
      }
    } finally {
      if (wireMoreGenRef.current === gen) {
        setLoadingMoreWireKey(null)
      }
    }
  }

  const combinedStreamItems = useMemo(() => {
    const base = streamData?.items ?? []
    const extra = extraStream.key === streamKey ? extraStream.items : []
    const seen = new Set<string>()
    const merged: CommunityStreamEntry[] = []
    for (const item of [...base, ...extra]) {
      if (item.kind === "STORY" || seen.has(item.id) || removedPostIds.has(item.id)) continue
      if (activeTab === "saved" && unsavedPostIds.has(item.id)) continue
      seen.add(item.id)
      const edited = editedPostOverrides[item.id]
      const countOverride = commentCountOverrides[item.id]
      const aiHidden = hiddenAiPostIds.has(item.id) || item.aiReplyHidden
      const status = approvedPostIds.has(item.id)
        ? "PUBLISHED"
        : edited?.status ?? item.status
      merged.push({
        ...item,
        status,
        aiReplyHidden: aiHidden,
        canHideAiReply: aiHidden ? false : item.canHideAiReply,
        topComments: aiHidden ? item.topComments.filter((c) => !c.authorIsAi) : item.topComments,
        ...(edited
          ? {
              content: edited.content,
              taggedSymbols: edited.taggedSymbols ?? item.taggedSymbols,
              stanceTag: edited.stanceTag,
              images: edited.images,
              editedAt: edited.editedAt,
            }
          : {}),
        ...(countOverride !== undefined ? { commentsCount: countOverride } : {}),
      })
    }
    return merged
  }, [
    streamData?.items,
    extraStream,
    streamKey,
    activeTab,
    removedPostIds,
    unsavedPostIds,
    hiddenAiPostIds,
    approvedPostIds,
    editedPostOverrides,
    commentCountOverrides,
  ])

  const combinedWireItems = useMemo(() => {
    const base = wireData?.items ?? []
    const extra = extraWire.key === wireKey ? extraWire.items : []
    const seen = new Set<number>()
    const out: LiveNewsWireResponse["items"] = []
    for (const item of [...base, ...extra]) {
      if (seen.has(item.docId)) continue
      seen.add(item.docId)
      out.push(item)
    }
    return out
  }, [wireData?.items, extraWire, wireKey])

  const streamHasMore =
    extraStream.key === streamKey && extraStream.hasMore !== null
      ? extraStream.hasMore
      : streamData?.hasMore ?? false

  const wireHasMore =
    extraWire.key === wireKey && extraWire.hasMore !== null
      ? extraWire.hasMore
      : wireData?.hasMore ?? false

  const handleSelectSymbol = (sym: string) => {
    const upper = sym.trim().toUpperCase()
    setSymbolFilter((cur) => (cur === upper ? "" : upper))
    window.scrollTo({ top: 0, behavior: "smooth" })
  }

  return (
    <div className="relative px-4 pt-4 pb-16">
      {/* Spacious Centered Single-Column IG / Threads / FB Reading Lane (NO slop SaaS header, NO right sidebar) */}
      <div className="mx-auto w-full max-w-[760px] space-y-5">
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

        {/* Clean Underlined 5-Tab Bar with Integrated Compact Search */}
        <div className="flex items-center justify-between gap-2 border-b border-line">
          <nav
            aria-label="Lọc luồng Cộng đồng"
            className="flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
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

          <div className="flex items-center shrink-0 pb-1">
            {searchOpen ? (
              <div className="relative flex items-center">
                <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted" />
                <input
                  type="search"
                  autoFocus
                  maxLength={80}
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Tìm $MÃ, bài viết…"
                  aria-label="Tìm kiếm trong Cộng đồng"
                  className="h-8 w-[170px] sm:w-[210px] rounded-full border border-line bg-surface pl-8 pr-7 text-[12.5px] text-ink placeholder:text-muted focus:border-mineral focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput("")
                    setSearchQuery("")
                    setSearchOpen(false)
                  }}
                  aria-label="Đóng tìm kiếm"
                  className="absolute right-2 text-muted hover:text-ink cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="Tìm kiếm"
                title="Tìm kiếm mã cổ phiếu hoặc nội dung"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-secondary hover:bg-soft hover:text-ink cursor-pointer"
              >
                <Search className="h-4 w-4" aria-hidden />
              </button>
            )}
          </div>
        </div>

        {/* Active Ticker Filter Pill (only shown when filtering by a symbol) */}
        {symbolFilter && (
          <div className="flex items-center justify-between rounded-xl border border-mineral/30 bg-mineral/5 px-3.5 py-2 text-[12.5px]">
            <span className="text-ink-2">
              Đang lọc nội dung liên quan tới{" "}
              <strong className="font-mono font-semibold text-mineral">${symbolFilter}</strong>
            </span>
            <button
              type="button"
              onClick={() => setSymbolFilter("")}
              className="inline-flex items-center gap-1 font-medium text-mineral hover:underline cursor-pointer"
            >
              <span>Bỏ lọc</span>
              <X className="h-3.5 w-3.5" aria-hidden />
            </button>
          </div>
        )}

        {/* Main Active View */}
        {activeTab === "news" ? (
          <NewsTabList
            filter={wireFilter}
            items={combinedWireItems}
            adminFilings={wireData?.adminFilings ?? []}
            adminFilingsCount={wireData?.adminFilingsCount ?? 0}
            loading={isWireLoading}
            error={wireErrorMessage}
            hasMore={wireHasMore}
            loadingMore={loadingMoreWire}
            onChangeFilter={setWireFilter}
            onSelectSymbol={handleSelectSymbol}
            onOpenReader={(docId, tab) => setReaderState({ docId, tab })}
            onQuoteArticle={handleQuoteArticle}
            onLoadMore={() => void handleLoadMoreWire()}
            onRetry={() => void wireResource.reload()}
          />
        ) : (
          <section aria-label="Bảng tin Cộng đồng" className="space-y-6">
            {isStreamLoading && combinedStreamItems.length === 0 ? (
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
            ) : streamErrorMessage && combinedStreamItems.length === 0 ? (
              <div role="alert" className="rounded-2xl border border-line bg-surface p-8 text-center space-y-3">
                <p className="text-[13.5px] text-loss">{streamErrorMessage}</p>
                <button
                  type="button"
                  onClick={() => void streamResource.reload()}
                  className="inline-flex h-9 items-center justify-center rounded-full border border-line bg-surface px-5 text-[13px] font-medium text-ink hover:border-line-strong cursor-pointer"
                >
                  Thử lại
                </button>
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
              (streamData?.savedEmpty || combinedStreamItems.length === 0) ? (
              <div className="rounded-2xl border border-line bg-surface p-8 text-center space-y-2">
                <Bookmark className="mx-auto h-7 w-7 text-muted" aria-hidden />
                <h2 className="text-[15.5px] font-semibold text-ink">Chưa có bài viết nào được lưu</h2>
                <p className="text-[13px] text-secondary">
                  Bấm biểu tượng dấu trang ở góc phải mỗi bài viết để lưu lại cho sau này.
                </p>
              </div>
            ) : activeTab === "following" && streamData?.followingEmpty ? (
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
                {combinedStreamItems.map((entry) => (
                  <div key={entry.id}>
                    {entry.kind !== "STORY" && (
                      <SocialPostCard
                        entry={entry}
                        isAuthenticated={isAuthenticated}
                        isAdmin={Boolean(streamData?.isAdmin)}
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
                          setUnsavedPostIds((prev) => {
                            const next = new Set(prev)
                            if (bookmarked) next.delete(postId)
                            else next.add(postId)
                            return next
                          })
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
                  taggedSymbols: res.updatedTaggedSymbols,
                  stanceTag: res.updatedStance ?? null,
                  status: res.updatedStatus,
                  images: res.updatedImages ?? [],
                  editedAt: res.editedAt!,
                },
              }))
              if (res.updatedStatus === "HELD") {
                setStatusMessage("Chỉnh sửa đã được lưu và đang chờ quản trị viên kiểm duyệt lại.")
                setExtraStream({ key: "", items: [], nextOffset: null, hasMore: null })
                void streamResource.reload()
              } else {
                setStatusMessage("Đã lưu chỉnh sửa bài viết.")
              }
            } else {
              setStatusMessage(
                res.held
                  ? "Bài viết đang chờ quản trị viên kiểm duyệt trước khi hiển thị công khai."
                  : "Đã đăng bài viết lên Cộng đồng.",
              )
              setExtraStream({ key: "", items: [], nextOffset: null, hasMore: null })
              if (activeTab === "news" || activeTab === "saved") {
                setActiveTab("new")
              }
              void streamResource.reload()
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
          onOpenLightbox={(images, index) => setLightboxState({ images, index })}
          onCountChanged={(postId, nextCount) => {
            setCommentCountOverrides((prev) => ({ ...prev, [postId]: nextCount }))
          }}
          onHideAiReply={async (postId) => {
            await communityApi.hideAiReply(postId)
            setHiddenAiPostIds((prev) => new Set(prev).add(postId))
            setCommentsPost((cur) =>
              cur && cur.id === postId
                ? {
                    ...cur,
                    aiReplyHidden: true,
                    canHideAiReply: false,
                    topComments: cur.topComments.filter((c) => !c.authorIsAi),
                  }
                : cur,
            )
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

      {/* Article Reader + BCTC + Discussion Dialog */}
      <ArticleReaderDialog
        docId={readerState.docId}
        initialTab={readerState.tab}
        isAuthenticated={isAuthenticated}
        watchedSymbols={watchedSymbols}
        onClose={() => setReaderState({ docId: null, tab: "article" })}
        onToggleWatchlist={(sym) => void handleToggleWatchlist(sym)}
        onQuoteToComposer={handleQuoteArticle}
        onNotify={setStatusMessage}
      />
    </div>
  )
}
