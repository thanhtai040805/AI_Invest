"use client"

import { useEffect, useId, useMemo, useRef, useState } from "react"
import {
  BookmarkCheck,
  BookmarkPlus,
  ExternalLink,
  FileText,
  Quote,
  X,
} from "lucide-react"
import { Link } from "@/lib/router"
import { PercentChange, fmt } from "@/components/ui"
import {
  communityApi,
  extractApiErrorCode,
  extractApiErrorMessage,
  type AnalyzeNewsApiResponse,
  type NewsDetailResponse,
  type NewsReactionVoteType,
  type StreamQuotedArticle,
} from "@/lib/api"
import { AiAnalysisSection, EVENT_CATEGORY_META } from "./AiAnalysisSection"
import { InlineCommentsDrawer } from "./InlineCommentsDrawer"
import { shouldRevealVoteDistribution } from "./streamUtils"
import {
  formatDecimalVi,
  formatEditorialTimeVi,
  formatSourceLabel,
  isGenericPublisherLogo,
  prepareArticleParagraphs,
} from "./editorialUtils"

export type ReaderTabKey = "article" | "ai" | "discussion"

const READER_VOTE_OPTIONS: Array<{
  key: NewsReactionVoteType
  label: string
  barClass: string
  activeClass: string
}> = [
  {
    key: "BULLISH_LONG_TERM",
    label: "Tích cực dài hạn",
    barClass: "bg-gain",
    activeClass: "border-gain/60 bg-gain/10 text-gain font-semibold",
  },
  {
    key: "SHORT_TERM_NOISE",
    label: "Nhiễu ngắn hạn",
    barClass: "bg-gold",
    activeClass: "border-gold/60 bg-gold/10 text-gold font-semibold",
  },
  {
    key: "FUNDAMENTAL_RISK",
    label: "Rủi ro nội tại",
    barClass: "bg-loss",
    activeClass: "border-loss/60 bg-loss/10 text-loss font-semibold",
  },
]

const DOC_TYPE_LABEL: Record<string, string> = {
  agm_resolution: "Nghị quyết ĐHĐCĐ",
  annual_report: "Báo cáo thường niên",
  analyst_report: "Báo cáo phân tích",
  financial_statement: "Báo cáo tài chính",
  governance_report: "Báo cáo quản trị",
}

function formatRatioPct(val: number | null): string {
  if (val == null || !Number.isFinite(val)) return "—"
  return `${val > 0 ? "+" : ""}${formatDecimalVi(val, 1)}%`
}

export function ArticleReaderDialog({
  docId,
  initialTab = "article",
  initialAiOverride,
  isAuthenticated,
  watchedSymbols,
  onClose,
  onToggleWatchlist,
  onQuoteToComposer,
  onAiReady,
  onReactionUpdated,
  onNotify,
}: {
  docId: number | null
  initialTab?: ReaderTabKey
  initialAiOverride?: AnalyzeNewsApiResponse | null
  isAuthenticated: boolean
  watchedSymbols: Set<string>
  onClose: () => void
  onToggleWatchlist: (symbol: string) => void
  onQuoteToComposer: (article: StreamQuotedArticle) => void
  onAiReady: (docId: number, res: AnalyzeNewsApiResponse) => void
  onReactionUpdated?: (
    docId: number,
    myVote: NewsReactionVoteType,
    reactions: NewsDetailResponse["reactions"],
  ) => void
  onNotify: (msg: string) => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const scrollBodyRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const [detail, setDetail] = useState<NewsDetailResponse | null>(null)
  const [errorState, setErrorState] = useState<{ docId: number; message: string } | null>(null)
  const [imgFailedDocId, setImgFailedDocId] = useState<number | null>(null)
  const [analyzing, setAnalyzing] = useState(false)
  const [aiError, setAiError] = useState("")
  const [aiErrorCode, setAiErrorCode] = useState<string | null>(null)
  const [localAi, setLocalAi] = useState<AnalyzeNewsApiResponse | null>(null)
  const [voting, setVoting] = useState(false)
  const [liveCommentCount, setLiveCommentCount] = useState<{ docId: number; count: number } | null>(null)

  // Key tab selection by docId + requested initialTab without synchronous setState in effects
  const [tabSelection, setTabSelection] = useState<{ key: string; tab: ReaderTabKey }>({
    key: "",
    tab: initialTab,
  })
  const tabKey = `${docId ?? "none"}:${initialTab}`
  const activeTab: ReaderTabKey = tabSelection.key === tabKey ? tabSelection.tab : initialTab
  const setActiveTab = (next: ReaderTabKey) => {
    setTabSelection({ key: tabKey, tab: next })
    scrollBodyRef.current?.scrollTo({ top: 0, behavior: "smooth" })
  }

  const activeDetail = docId !== null && detail?.docId === docId ? detail : null
  const activeError = docId !== null && errorState?.docId === docId ? errorState.message : ""
  const loading = docId !== null && activeDetail === null && !activeError
  const imgFailed = docId !== null && imgFailedDocId === docId

  const aiState: AnalyzeNewsApiResponse | null = (() => {
    if (docId === null) return null
    if (initialAiOverride && initialAiOverride.docId === docId && !initialAiOverride.degraded) {
      return initialAiOverride
    }
    if (localAi && localAi.docId === docId) return localAi
    if (activeDetail?.aiAnalysis) {
      return {
        docId: activeDetail.docId,
        symbol: activeDetail.symbol,
        cached: activeDetail.aiAnalysis.cached,
        degraded: activeDetail.aiAnalysis.degraded,
        degradedReason: activeDetail.aiAnalysis.degradedReason,
        providerSlot: activeDetail.aiAnalysis.providerSlot,
        model: activeDetail.aiAnalysis.model,
        analysis: activeDetail.aiAnalysis.payload,
        valuation: activeDetail.valuation ?? {
          symbol: activeDetail.symbol,
          price: null,
          changePct: null,
          pe: null,
          pb: null,
          roe: null,
          debtEquity: null,
          grossMargin: null,
          yoyRevenueGrowth: null,
          yoyEarningsGrowth: null,
          ratioDate: null,
        },
        createdAt: activeDetail.aiAnalysis.createdAt,
      }
    }
    return null
  })()

  const cleanedParagraphs = useMemo(
    () => (activeDetail ? prepareArticleParagraphs(activeDetail.paragraphs, activeDetail.title) : []),
    [activeDetail],
  )

  // Open / close native <dialog> via showModal() + close listener
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (docId !== null) {
      if (!dialog.open) {
        dialog.showModal()
      }
      scrollBodyRef.current?.scrollTo({ top: 0 })
    } else if (dialog.open) {
      dialog.close()
    }
  }, [docId])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    const handleClose = () => {
      dialog.returnValue = ""
      onClose()
    }
    dialog.addEventListener("close", handleClose)

    // Progressive-enhancement fallback for Safari / browsers lacking native closedby="any"
    let cleanupFallback: (() => void) | undefined
    if (typeof HTMLDialogElement !== "undefined" && !("closedBy" in HTMLDialogElement.prototype)) {
      let pressedOutside = false
      const isOutside = (e: PointerEvent) => {
        const rect = dialog.getBoundingClientRect()
        return (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        )
      }
      const onDown = (e: PointerEvent) => {
        pressedOutside = isOutside(e)
      }
      const onUp = (e: PointerEvent) => {
        if (pressedOutside && isOutside(e)) dialog.close()
      }
      dialog.addEventListener("pointerdown", onDown)
      dialog.addEventListener("pointerup", onUp)
      cleanupFallback = () => {
        dialog.removeEventListener("pointerdown", onDown)
        dialog.removeEventListener("pointerup", onUp)
      }
    }

    return () => {
      dialog.removeEventListener("close", handleClose)
      cleanupFallback?.()
    }
  }, [onClose])

  // Load full article detail when docId changes
  useEffect(() => {
    if (docId === null) return
    let cancelled = false

    communityApi
      .newsDetail(docId)
      .then((res) => {
        if (cancelled) return
        setErrorState(null)
        setAiError("")
        setAiErrorCode(null)
        setDetail(res)
      })
      .catch((err) => {
        if (cancelled) return
        setErrorState({
          docId,
          message: extractApiErrorMessage(err, "Không thể tải nội dung đầy đủ của bài viết."),
        })
      })

    return () => {
      cancelled = true
    }
  }, [docId])

  const triggerAi = async () => {
    if (!activeDetail) return
    if (aiState && !aiState.degraded) return
    if (!isAuthenticated) {
      onNotify("Vui lòng đăng nhập để chạy phân tích chuyên sâu theo BCTC.")
      return
    }
    setAnalyzing(true)
    setAiError("")
    setAiErrorCode(null)
    try {
      const res = await communityApi.analyzeNews(activeDetail.docId)
      setLocalAi(res)
      onAiReady(activeDetail.docId, res)
    } catch (err) {
      setAiErrorCode(extractApiErrorCode(err))
      setAiError(extractApiErrorMessage(err, "Không thể chạy phân tích AI lúc này."))
    } finally {
      setAnalyzing(false)
    }
  }

  const handleVote = async (vote: NewsReactionVoteType) => {
    if (!activeDetail) return
    if (!isAuthenticated) {
      onNotify("Đăng nhập để đánh giá tác động cơ bản của bài viết.")
      return
    }
    if (voting) return
    setVoting(true)
    try {
      const res = await communityApi.voteNews(activeDetail.docId, vote)
      setDetail((prev) =>
        prev && prev.docId === activeDetail.docId
          ? { ...prev, myVote: res.myVote, reactions: res.reactions }
          : prev,
      )
      onReactionUpdated?.(activeDetail.docId, res.myVote, res.reactions)
    } catch (err) {
      onNotify(extractApiErrorMessage(err, "Không thể lưu nhận định."))
    } finally {
      setVoting(false)
    }
  }

  const isMacro = !activeDetail || activeDetail.symbol === "GENERAL" || activeDetail.symbol === "MACRO"
  const isWatched = activeDetail && !isMacro ? watchedSymbols.has(activeDetail.symbol) : false
  const catMeta = activeDetail ? EVENT_CATEGORY_META[activeDetail.eventCategory] : null
  const showCover =
    Boolean(activeDetail?.coverImage) &&
    !isGenericPublisherLogo(activeDetail?.coverImage) &&
    !imgFailed
  const displayedCommentCount =
    activeDetail && liveCommentCount?.docId === activeDetail.docId
      ? liveCommentCount.count
      : (activeDetail?.commentsCount ?? 0)
  const discussionBadgeCount = displayedCommentCount + (activeDetail?.reactions.total ?? 0)

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: "any" } as Record<string, string>)}
      aria-labelledby={titleId}
      className="m-auto w-[min(95vw,860px)] h-[min(780px,88vh)] max-h-[90vh] rounded-[12px] border border-line-strong bg-surface text-ink shadow-2xl p-0 overflow-hidden"
    >
      <div className="flex flex-col h-full">
        {/* Top Utility Bar */}
        <header className="flex items-center justify-between gap-3 px-5 sm:px-6 py-3 border-b border-line bg-surface shrink-0">
          <div className="flex items-center gap-2 min-w-0 text-[12px] text-secondary truncate">
            {activeDetail ? (
              <>
                {isMacro ? (
                  <span className="font-semibold text-ink">Thị trường &amp; Vĩ mô</span>
                ) : (
                  <Link
                    to={`/stock/${encodeURIComponent(activeDetail.symbol)}`}
                    onClick={() => dialogRef.current?.close()}
                    className="font-mono text-[13px] font-bold text-mineral hover:underline shrink-0"
                  >
                    ${activeDetail.symbol}
                  </Link>
                )}
                {catMeta && (
                  <>
                    <span className="text-muted">·</span>
                    <span className="truncate">{catMeta.shortLabel}</span>
                  </>
                )}
                <span className="text-muted hidden sm:inline">·</span>
                <span className="hidden sm:inline font-medium text-ink">
                  {formatSourceLabel(activeDetail.source)}
                </span>
                <span className="text-muted">·</span>
                <time dateTime={activeDetail.publishedAt} className="text-muted shrink-0">
                  {formatEditorialTimeVi(activeDetail.publishedAt)}
                </time>
              </>
            ) : (
              <span className="font-medium text-ink">Bản tin &amp; Đối chiếu BCTC</span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {activeDetail && !isMacro && (
              <button
                type="button"
                onClick={() => onToggleWatchlist(activeDetail.symbol)}
                aria-pressed={isWatched}
                title={isWatched ? `Bỏ theo dõi $${activeDetail.symbol}` : `Theo dõi $${activeDetail.symbol}`}
                className={`inline-flex items-center gap-1.5 h-8 rounded-[7px] border px-2.5 text-[12px] transition-colors cursor-pointer ${
                  isWatched
                    ? "border-teal/50 bg-teal/10 text-teal font-medium"
                    : "border-line text-secondary hover:text-ink hover:border-line-strong"
                }`}
              >
                {isWatched ? (
                  <BookmarkCheck className="w-3.5 h-3.5" aria-hidden />
                ) : (
                  <BookmarkPlus className="w-3.5 h-3.5" aria-hidden />
                )}
                <span className="hidden sm:inline">{isWatched ? "Đang theo dõi" : "Theo dõi"}</span>
              </button>
            )}
            {activeDetail && (
              <button
                type="button"
                onClick={() => {
                  onQuoteToComposer({
                    docId: activeDetail.docId,
                    symbol: activeDetail.symbol,
                    title: activeDetail.title,
                    source: activeDetail.source,
                    publishedAt: activeDetail.publishedAt,
                  })
                  dialogRef.current?.close()
                }}
                title="Trích dẫn bài viết vào luận điểm"
                className="inline-flex items-center gap-1.5 h-8 rounded-[7px] border border-line px-2.5 text-[12px] text-secondary hover:text-ink hover:border-line-strong transition-colors cursor-pointer"
              >
                <Quote className="w-3.5 h-3.5" aria-hidden />
                <span className="hidden sm:inline">Trích dẫn</span>
              </button>
            )}
            {activeDetail?.url && (
              <a
                href={activeDetail.url}
                target="_blank"
                rel="noopener noreferrer"
                title="Mở bài gốc trên trang phát hành"
                className="inline-flex items-center gap-1 h-8 rounded-[7px] border border-line px-2.5 text-[12px] text-secondary hover:text-ink hover:border-line-strong transition-colors"
              >
                <span className="hidden sm:inline">Bài gốc</span>
                <ExternalLink className="w-3.5 h-3.5" aria-hidden />
              </a>
            )}
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              aria-label="Đóng cửa sổ đọc bài"
              className="inline-flex items-center justify-center w-8 h-8 rounded-[7px] text-secondary hover:text-ink hover:bg-soft transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Title + Inline Valuation + 3-Tab Switcher */}
        {activeDetail && (
          <div className="px-5 sm:px-6 pt-5 bg-surface shrink-0">
            <h1
              id={titleId}
              className="font-serif text-[20px] sm:text-[23px] font-semibold text-ink leading-[1.28] tracking-[-0.015em] text-balance"
            >
              {activeDetail.title}
            </h1>

            {activeDetail.valuation && !isMacro && (
              <div className="mt-3 flex flex-wrap items-center gap-x-3.5 gap-y-1 py-2 border-y border-line font-mono tnum text-[12px] text-secondary">
                {activeDetail.valuation.price !== null && (
                  <span className="font-semibold text-ink">
                    {fmt(Math.round(activeDetail.valuation.price))}đ
                  </span>
                )}
                {activeDetail.valuation.changePct !== null && (
                  <PercentChange value={activeDetail.valuation.changePct} arrow={false} />
                )}
                {activeDetail.priceMomentum.return5dPct !== null && (
                  <span>
                    5p{" "}
                    <strong
                      className={
                        activeDetail.priceMomentum.return5dPct >= 0 ? "text-gain" : "text-loss"
                      }
                    >
                      {formatRatioPct(activeDetail.priceMomentum.return5dPct)}
                    </strong>
                  </span>
                )}
                {activeDetail.priceMomentum.return20dPct !== null && (
                  <span>
                    20p{" "}
                    <strong
                      className={
                        activeDetail.priceMomentum.return20dPct >= 0 ? "text-gain" : "text-loss"
                      }
                    >
                      {formatRatioPct(activeDetail.priceMomentum.return20dPct)}
                    </strong>
                  </span>
                )}
                {activeDetail.valuation.pe !== null && (
                  <span>P/E {formatDecimalVi(activeDetail.valuation.pe, 1)}x</span>
                )}
                {activeDetail.valuation.pb !== null && (
                  <span>P/B {formatDecimalVi(activeDetail.valuation.pb, 2)}x</span>
                )}
                {activeDetail.valuation.roe !== null && (
                  <span>ROE {formatDecimalVi(activeDetail.valuation.roe, 1)}%</span>
                )}
              </div>
            )}

            {/* Underlined 3-Layer Tabs (Article & Financials | AI Memo | Community Discussion) */}
            <div
              role="tablist"
              aria-label="Chế độ xem bài viết"
              className="mt-3 flex items-center gap-6 border-b border-line overflow-x-auto no-scrollbar"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "article"}
                onClick={() => setActiveTab("article")}
                className={`relative pb-2.5 text-[13px] whitespace-nowrap transition-colors cursor-pointer ${
                  activeTab === "article"
                    ? "text-ink font-semibold after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-mineral"
                    : "text-secondary hover:text-ink"
                }`}
              >
                Bài viết &amp; BCTC
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "ai"}
                onClick={() => setActiveTab("ai")}
                className={`relative pb-2.5 inline-flex items-center gap-1.5 text-[13px] whitespace-nowrap transition-colors cursor-pointer ${
                  activeTab === "ai"
                    ? "text-ink font-semibold after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-mineral"
                    : "text-secondary hover:text-ink"
                }`}
              >
                <span>Phân tích AI</span>
                {aiState && !aiState.degraded && (
                  <span
                    className="w-1.5 h-1.5 rounded-full bg-teal"
                    title="Đã có ghi chú phân tích AI"
                    aria-hidden
                  />
                )}
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "discussion"}
                onClick={() => setActiveTab("discussion")}
                className={`relative pb-2.5 inline-flex items-center gap-1.5 text-[13px] whitespace-nowrap transition-colors cursor-pointer ${
                  activeTab === "discussion"
                    ? "text-ink font-semibold after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-mineral"
                    : "text-secondary hover:text-ink"
                }`}
              >
                <span>Thảo luận</span>
                {discussionBadgeCount > 0 && (
                  <span className="font-mono tnum text-[11.5px] text-muted">
                    {discussionBadgeCount}
                  </span>
                )}
              </button>
            </div>
          </div>
        )}

        {/* Scrollable Content Region */}
        <div ref={scrollBodyRef} className="overflow-y-auto px-5 sm:px-6 py-5">
          {loading ? (
            <div className="py-12 max-w-[46ch] space-y-2.5">
              <div className="h-[2px] w-32 bg-mineral/50 animate-pulse rounded-full" />
              <p className="text-[14px] font-medium text-ink">
                Đang tải toàn văn bài viết &amp; dữ liệu BCTC 4 quý…
              </p>
              <p className="text-[12.5px] text-muted">
                Đối chiếu nguồn tin với hồ sơ tài chính doanh nghiệp trong hệ thống.
              </p>
            </div>
          ) : activeError ? (
            <div className="py-10 space-y-3">
              <p role="alert" className="text-[13.5px] text-loss">
                {activeError}
              </p>
              <button
                type="button"
                onClick={() => dialogRef.current?.close()}
                className="h-8 rounded-[7px] border border-line px-3.5 text-[12.5px] text-secondary hover:text-ink cursor-pointer"
              >
                Đóng
              </button>
            </div>
          ) : activeDetail ? (
            <>
              {/* TAB 1: Article Full Text + 4-Quarter Financial Table */}
              {activeTab === "article" && (
                <div className="space-y-7">
                  <div className="max-w-[66ch] space-y-4">
                    {showCover && (
                      <figure className="overflow-hidden rounded-[8px] border border-line bg-paper">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={activeDetail.coverImage!}
                          alt={activeDetail.title}
                          referrerPolicy="no-referrer"
                          onError={() => setImgFailedDocId(activeDetail.docId)}
                          className="w-full max-h-72 object-cover"
                        />
                      </figure>
                    )}

                    <div className="space-y-3.5 text-[15px] leading-[1.78] text-ink-2 text-pretty">
                      {cleanedParagraphs.length > 0 ? (
                        cleanedParagraphs.map((para, idx) => (
                          <p
                            key={idx}
                            className={idx === 0 ? "text-[15.5px] font-medium text-ink leading-[1.7]" : ""}
                          >
                            {para}
                          </p>
                        ))
                      ) : activeDetail.triageSummary ? (
                        <p className="text-ink leading-[1.7]">{activeDetail.triageSummary}</p>
                      ) : (
                        <p className="text-[13.5px] text-muted italic">
                          Trang phát hành chưa cho phép trích xuất toàn văn. Bấm &ldquo;Bài gốc&rdquo; ở thanh trên để đọc trực tiếp.
                        </p>
                      )}
                    </div>
                  </div>

                  {/* 4-Quarter Financial Context Table (Frameless Hairline) */}
                  {!isMacro && activeDetail.quarterlyHistory.length > 0 && (
                    <section className="border-t border-line pt-5 space-y-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h2 className="text-[13.5px] font-semibold text-ink">
                          Đối chiếu BCTC 4 quý gần nhất · ${activeDetail.symbol}
                        </h2>
                        <Link
                          to={`/stock/${encodeURIComponent(activeDetail.symbol)}`}
                          onClick={() => dialogRef.current?.close()}
                          className="text-[12.5px] text-mineral hover:underline"
                        >
                          Mở hồ sơ doanh nghiệp →
                        </Link>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse font-mono tnum text-[12px]">
                          <thead>
                            <tr className="border-b border-line text-muted">
                              <th className="py-2 pr-3 font-medium">Kỳ BCTC</th>
                              <th className="py-2 px-2.5 text-right font-medium">P/E</th>
                              <th className="py-2 px-2.5 text-right font-medium">P/B</th>
                              <th className="py-2 px-2.5 text-right font-medium">ROE</th>
                              <th className="py-2 px-2.5 text-right font-medium">Biên gộp</th>
                              <th className="py-2 px-2.5 text-right font-medium">DT YoY</th>
                              <th className="py-2 pl-2.5 text-right font-medium">LNST YoY</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line/60">
                            {activeDetail.quarterlyHistory.map((q) => (
                              <tr key={q.ratioDate}>
                                <td className="py-2 pr-3 text-ink font-medium">{q.ratioDate}</td>
                                <td className="py-2 px-2.5 text-right text-ink-2">
                                  {q.pe != null ? `${formatDecimalVi(q.pe, 1)}x` : "—"}
                                </td>
                                <td className="py-2 px-2.5 text-right text-ink-2">
                                  {q.pb != null ? `${formatDecimalVi(q.pb, 2)}x` : "—"}
                                </td>
                                <td className="py-2 px-2.5 text-right text-ink-2">
                                  {q.roe != null ? `${formatDecimalVi(q.roe, 1)}%` : "—"}
                                </td>
                                <td className="py-2 px-2.5 text-right text-ink-2">
                                  {q.grossMargin != null
                                    ? `${formatDecimalVi(q.grossMargin, 1)}%`
                                    : "—"}
                                </td>
                                <td
                                  className={`py-2 px-2.5 text-right ${
                                    q.yoyRevenueGrowth != null && q.yoyRevenueGrowth > 0
                                      ? "text-gain"
                                      : q.yoyRevenueGrowth != null && q.yoyRevenueGrowth < 0
                                        ? "text-loss"
                                        : "text-ink-2"
                                  }`}
                                >
                                  {formatRatioPct(q.yoyRevenueGrowth)}
                                </td>
                                <td
                                  className={`py-2 pl-2.5 text-right font-semibold ${
                                    q.yoyEarningsGrowth != null && q.yoyEarningsGrowth > 0
                                      ? "text-gain"
                                      : q.yoyEarningsGrowth != null && q.yoyEarningsGrowth < 0
                                        ? "text-loss"
                                        : "text-ink-2"
                                  }`}
                                >
                                  {formatRatioPct(q.yoyEarningsGrowth)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>
                  )}

                  {/* Official Disclosures */}
                  {!isMacro && activeDetail.officialDisclosures.length > 0 && (
                    <section className="border-t border-line pt-5 space-y-2.5">
                      <h2 className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                        <FileText className="w-3.5 h-3.5 text-mineral" aria-hidden />
                        Tài liệu công bố gần đây của ${activeDetail.symbol}
                      </h2>
                      <ul className="divide-y divide-line/60 text-[13px]">
                        {activeDetail.officialDisclosures.map((f, i) => (
                          <li
                            key={i}
                            className="py-2 flex flex-wrap items-baseline justify-between gap-2 text-ink-2"
                          >
                            <span className="min-w-0 flex-1">
                              <span className="text-[11.5px] font-medium text-mineral mr-1.5">
                                {DOC_TYPE_LABEL[f.docType] || f.docType}
                              </span>
                              <span className="text-muted mr-1.5">·</span>
                              {f.title}
                            </span>
                            {f.publishedDate && (
                              <span className="font-mono tnum text-[11.5px] text-muted shrink-0">
                                {f.publishedDate}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {/* Calm Bottom Bridge to AI Memo & Discussion */}
                  <div className="border-t border-line pt-4 flex flex-wrap items-center justify-between gap-3 text-[13px]">
                    <span className="text-secondary">
                      Muốn đối chiếu góc nhìn sâu hơn cho sự kiện này?
                    </span>
                    <div className="flex items-center gap-4">
                      <button
                        type="button"
                        onClick={() => setActiveTab("ai")}
                        className="font-semibold text-mineral hover:underline cursor-pointer"
                      >
                        {aiState && !aiState.degraded ? "Đọc phân tích AI →" : "Mở phân tích AI →"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveTab("discussion")}
                        className="font-medium text-secondary hover:text-ink cursor-pointer"
                      >
                        Thảo luận ({discussionBadgeCount})
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: AI Fundamental Research Memo */}
              {activeTab === "ai" && (
                <AiAnalysisSection
                  symbol={activeDetail.symbol}
                  aiState={aiState}
                  analyzing={analyzing}
                  aiError={aiError}
                  aiErrorCode={aiErrorCode}
                  onTrigger={() => void triggerAi()}
                />
              )}

              {/* TAB 3: Community Consensus & Comments */}
              {activeTab === "discussion" && (
                <div className="space-y-6 max-w-[66ch]">
                  <section className="space-y-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h2 className="text-[14px] font-semibold text-ink">
                        Đánh giá tác động cơ bản từ cộng đồng
                      </h2>
                      <span className="font-mono tnum text-[12px] text-muted">
                        {activeDetail.reactions.total > 0
                          ? `${activeDetail.reactions.total} nhận định`
                          : "Chưa có nhận định"}
                      </span>
                    </div>

                    {shouldRevealVoteDistribution(activeDetail.myVote) && activeDetail.reactions.total > 0 && (
                      <div
                        className="flex h-1.5 w-full overflow-hidden rounded-full bg-soft gap-[2px]"
                        aria-hidden
                      >
                        {READER_VOTE_OPTIONS.map((opt) => {
                          const pct = activeDetail.reactions.pcts[opt.key]
                          if (pct <= 0) return null
                          return (
                            <div
                              key={opt.key}
                              className={`${opt.barClass} transition-all duration-300`}
                              style={{ width: `${pct}%` }}
                            />
                          )
                        })}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      {READER_VOTE_OPTIONS.map((opt) => {
                        const active = activeDetail.myVote === opt.key
                        const pct = activeDetail.reactions.pcts[opt.key]
                        const revealPct = shouldRevealVoteDistribution(activeDetail.myVote)
                        return (
                          <button
                            key={opt.key}
                            type="button"
                            aria-pressed={active}
                            disabled={voting}
                            onClick={() => void handleVote(opt.key)}
                            className={`inline-flex items-center gap-2 rounded-[7px] border px-3 py-1.5 text-[12.5px] transition-colors cursor-pointer disabled:opacity-50 ${
                              active
                                ? opt.activeClass
                                : "border-line bg-paper/50 text-secondary hover:border-line-strong hover:text-ink"
                            }`}
                          >
                            <span>{opt.label}</span>
                            {revealPct && (
                              <span className="font-mono tnum text-[11.5px] opacity-85">
                                {pct}%
                              </span>
                            )}
                          </button>
                        )
                      })}
                    </div>
                    {!shouldRevealVoteDistribution(activeDetail.myVote) && activeDetail.reactions.total > 0 && (
                      <p className="text-[12px] text-muted">
                        Bình chọn góc nhìn của bạn để xem tỷ lệ đồng thuận từ {activeDetail.reactions.total} nhà đầu tư.
                      </p>
                    )}
                  </section>

                  <section className="border-t border-line pt-5 space-y-3">
                    <h2 className="text-[14px] font-semibold text-ink">
                      Bình luận ({displayedCommentCount})
                    </h2>
                    <InlineCommentsDrawer
                      key={activeDetail.docId}
                      initialCount={displayedCommentCount}
                      isAuthenticated={isAuthenticated}
                      defaultOpen={true}
                      onCountChange={(nextCount) =>
                        setLiveCommentCount({ docId: activeDetail.docId, count: nextCount })
                      }
                      onLoadComments={async () => {
                        const res = await communityApi.newsComments(activeDetail.docId)
                        return res.comments
                      }}
                      onSubmitComment={async (content) => {
                        const res = await communityApi.addNewsComment(activeDetail.docId, content)
                        return res.comment
                      }}
                      placeholder={`Tranh biện về bài viết ${isMacro ? "này" : `$${activeDetail.symbol}`} kèm số liệu…`}
                    />
                  </section>
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    </dialog>
  )
}
