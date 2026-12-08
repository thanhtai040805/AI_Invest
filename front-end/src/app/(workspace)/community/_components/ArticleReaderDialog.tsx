"use client"

import { useEffect, useId, useRef, useState } from "react"
import {
  BookmarkCheck,
  BookmarkPlus,
  ExternalLink,
  FileText,
  Quote,
  X,
} from "lucide-react"
import { Link } from "@/lib/router"
import { Button, Pill, PercentChange, fmt } from "@/components/ui"
import {
  communityApi,
  extractApiErrorMessage,
  type AnalyzeNewsApiResponse,
  type NewsDetailResponse,
  type NewsReactionVoteType,
} from "@/lib/api"
import {
  AiAnalysisSection,
  EVENT_CATEGORY_META,
  formatDateVi,
} from "./AiAnalysisSection"
import { InlineCommentsDrawer } from "./InlineCommentsDrawer"

const READER_VOTE_OPTIONS: Array<{
  key: NewsReactionVoteType
  label: string
  activeCls: string
}> = [
  {
    key: "BULLISH_LONG_TERM",
    label: "Tích cực dài hạn",
    activeCls: "border-gain/50 bg-gain/12 text-gain font-semibold",
  },
  {
    key: "SHORT_TERM_NOISE",
    label: "Nhiễu ngắn hạn",
    activeCls: "border-gold/50 bg-gold/12 text-gold font-semibold",
  },
  {
    key: "FUNDAMENTAL_RISK",
    label: "Rủi ro nội tại",
    activeCls: "border-loss/50 bg-loss/12 text-loss font-semibold",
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
  return `${val > 0 ? "+" : ""}${val.toFixed(1)}%`
}

export function ArticleReaderDialog({
  docId,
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
  initialAiOverride?: AnalyzeNewsApiResponse | null
  isAuthenticated: boolean
  watchedSymbols: Set<string>
  onClose: () => void
  onToggleWatchlist: (symbol: string) => void
  onQuoteToComposer: (symbol: string, title: string) => void
  onAiReady: (docId: number, res: AnalyzeNewsApiResponse) => void
  onReactionUpdated?: (
    docId: number,
    myVote: NewsReactionVoteType,
    reactions: NewsDetailResponse["reactions"],
  ) => void
  onNotify: (msg: string) => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [detail, setDetail] = useState<NewsDetailResponse | null>(null)
  const [errorState, setErrorState] = useState<{ docId: number; message: string } | null>(null)
  const [imgFailedDocId, setImgFailedDocId] = useState<number | null>(null)
  const [analyzing, setAnalyzing] = useState(false)
  const [aiError, setAiError] = useState("")
  const [localAi, setLocalAi] = useState<AnalyzeNewsApiResponse | null>(null)
  const [voting, setVoting] = useState(false)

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

  // Open / close native <dialog> via showModal() + close listener
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    if (docId !== null) {
      if (!dialog.open) {
        dialog.showModal()
      }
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

  // Load full article detail when docId changes (async callbacks only — zero sync setState)
  useEffect(() => {
    if (docId === null) return
    let cancelled = false

    communityApi
      .newsDetail(docId)
      .then((res) => {
        if (cancelled) return
        setErrorState(null)
        setAiError("")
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
      onNotify("Vui lòng đăng nhập để chạy AI phân tích chuyên sâu.")
      return
    }
    setAnalyzing(true)
    setAiError("")
    try {
      const res = await communityApi.analyzeNews(activeDetail.docId)
      setLocalAi(res)
      onAiReady(activeDetail.docId, res)
    } catch (err) {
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

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: "any" } as Record<string, string>)}
      aria-labelledby={titleId}
      className="m-auto w-[min(94vw,860px)] max-h-[88vh] rounded-[12px] border border-line-strong bg-surface text-ink shadow-2xl p-0 overflow-hidden"
    >
      <div className="flex flex-col max-h-[88vh]">
        {/* Sticky Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-b border-line bg-paper/90 shrink-0">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {activeDetail ? (
              <>
                {isMacro ? (
                  <Pill tone="mineral">Thị trường &amp; Vĩ mô</Pill>
                ) : (
                  <Link
                    to={`/stock/${encodeURIComponent(activeDetail.symbol)}`}
                    onClick={() => dialogRef.current?.close()}
                    className="font-mono text-[13.5px] font-bold text-mineral hover:underline"
                  >
                    ${activeDetail.symbol}
                  </Link>
                )}
                {catMeta && <Pill tone={catMeta.tone}>{catMeta.label}</Pill>}
                <span className="text-[11px] uppercase font-medium text-secondary">
                  {activeDetail.source}
                </span>
                <span className="text-[11px] text-muted">·</span>
                <time dateTime={activeDetail.publishedAt} className="text-[11px] text-muted">
                  {formatDateVi(activeDetail.publishedAt)}
                </time>
              </>
            ) : (
              <span className="text-[13px] font-semibold text-ink">Chi tiết Tin tức &amp; Dữ liệu BCTC</span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {activeDetail && !isMacro && (
              <Button
                size="sm"
                variant={isWatched ? "primary" : "secondary"}
                onClick={() => onToggleWatchlist(activeDetail.symbol)}
              >
                {isWatched ? (
                  <>
                    <BookmarkCheck className="w-3.5 h-3.5" aria-hidden />
                    Đang theo dõi
                  </>
                ) : (
                  <>
                    <BookmarkPlus className="w-3.5 h-3.5" aria-hidden />
                    Theo dõi ${activeDetail.symbol}
                  </>
                )}
              </Button>
            )}
            {activeDetail && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  onQuoteToComposer(activeDetail.symbol, activeDetail.title)
                  dialogRef.current?.close()
                }}
              >
                <Quote className="w-3.5 h-3.5" aria-hidden />
                Trích dẫn
              </Button>
            )}
            {activeDetail?.url && (
              <a
                href={activeDetail.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 h-7 rounded-[6px] border border-line bg-surface px-2.5 text-[11.5px] text-secondary hover:text-ink hover:border-line-strong"
              >
                <span>Bài gốc</span>
                <ExternalLink className="w-3 h-3" aria-hidden />
              </a>
            )}
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              aria-label="Đóng cửa sổ đọc tin"
              className="ml-1 inline-flex items-center justify-center w-8 h-8 rounded-[7px] border border-line bg-surface text-secondary hover:text-ink hover:border-line-strong"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="overflow-y-auto px-5 py-4 space-y-5">
          {loading ? (
            <div className="py-12 text-center space-y-2">
              <p className="text-[13.5px] font-medium text-ink">
                Đang tải toàn văn bài viết &amp; tổng hợp BCTC 4 quý…
              </p>
              <p className="text-[12px] text-muted">
                Dữ liệu từ CafeF / VnEconomy kết hợp hồ sơ tài chính trong hệ thống.
              </p>
            </div>
          ) : activeError ? (
            <div className="py-10 text-center space-y-3">
              <p role="alert" className="text-[13px] text-loss">
                {activeError}
              </p>
              <Button variant="secondary" size="sm" onClick={() => dialogRef.current?.close()}>
                Đóng
              </Button>
            </div>
          ) : activeDetail ? (
            <>
              {/* Article Title */}
              <div className="space-y-3">
                <h1 id={titleId} className="text-[18px] sm:text-[20px] font-bold text-ink leading-snug">
                  {activeDetail.title}
                </h1>

                {activeDetail.valuation && !isMacro && (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[8px] border border-line bg-paper/70 px-3.5 py-2 font-mono tnum text-[12px]">
                    {activeDetail.valuation.price !== null && (
                      <span className="font-semibold text-ink">
                        Giá: {fmt(Math.round(activeDetail.valuation.price))}đ
                      </span>
                    )}
                    {activeDetail.valuation.changePct !== null && (
                      <PercentChange value={activeDetail.valuation.changePct} arrow={false} />
                    )}
                    {activeDetail.priceMomentum.return5dPct !== null && (
                      <span className="text-secondary">
                        5 phiên:{" "}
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
                      <span className="text-secondary">
                        20 phiên:{" "}
                        <strong
                          className={
                            activeDetail.priceMomentum.return20dPct >= 0 ? "text-gain" : "text-loss"
                          }
                        >
                          {formatRatioPct(activeDetail.priceMomentum.return20dPct)}
                        </strong>
                      </span>
                    )}
                    {activeDetail.valuation.pe !== null && <span>P/E {activeDetail.valuation.pe.toFixed(1)}x</span>}
                    {activeDetail.valuation.pb !== null && <span>P/B {activeDetail.valuation.pb.toFixed(2)}x</span>}
                    {activeDetail.valuation.roe !== null && <span>ROE {activeDetail.valuation.roe.toFixed(1)}%</span>}
                  </div>
                )}
              </div>

              {/* Cover Image */}
              {activeDetail.coverImage && !imgFailed && (
                <div className="overflow-hidden rounded-[9px] border border-line bg-paper max-h-72">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={activeDetail.coverImage}
                    alt={activeDetail.title}
                    referrerPolicy="no-referrer"
                    onError={() => setImgFailedDocId(activeDetail.docId)}
                    className="w-full max-h-72 object-cover"
                  />
                </div>
              )}

              {/* Full Article Body */}
              <div className="space-y-3 text-[14.5px] leading-[1.75] text-ink-2">
                {activeDetail.paragraphs.length > 0 ? (
                  activeDetail.paragraphs.map((para, idx) => (
                    <p key={idx} className={idx === 0 ? "font-medium text-ink" : ""}>
                      {para}
                    </p>
                  ))
                ) : activeDetail.triageSummary ? (
                  <p className="rounded-[8px] border border-line bg-paper p-3.5 text-[13.5px]">
                    {activeDetail.triageSummary}
                  </p>
                ) : (
                  <p className="text-[13px] text-muted italic">
                    Trang nguồn chưa cho phép trích xuất toàn văn. Bấm &ldquo;Bài gốc&rdquo; ở góc trên để đọc đầy đủ trên trang phát hành.
                  </p>
                )}
              </div>

              {/* 4-Quarter Financial Ratios & Disclosures */}
              {!isMacro && activeDetail.quarterlyHistory.length > 0 && (
                <section className="rounded-[9px] border border-line bg-paper/60 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-[12px] font-semibold uppercase tracking-wide text-mineral">
                      Đối chiếu Kết quả Kinh doanh 4 Quý gần nhất (${activeDetail.symbol})
                    </h2>
                    <Link
                      to={`/stock/${encodeURIComponent(activeDetail.symbol)}`}
                      onClick={() => dialogRef.current?.close()}
                      className="text-[11.5px] text-mineral hover:underline"
                    >
                      Mở hồ sơ doanh nghiệp →
                    </Link>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse font-mono tnum text-[11.5px]">
                      <thead>
                        <tr className="border-b border-line text-muted">
                          <th className="py-1.5 pr-3 font-medium">Kỳ BCTC</th>
                          <th className="py-1.5 px-2 text-right font-medium">P/E</th>
                          <th className="py-1.5 px-2 text-right font-medium">P/B</th>
                          <th className="py-1.5 px-2 text-right font-medium">ROE</th>
                          <th className="py-1.5 px-2 text-right font-medium">Biên gộp</th>
                          <th className="py-1.5 px-2 text-right font-medium">DT YoY</th>
                          <th className="py-1.5 pl-2 text-right font-medium">LNST YoY</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line/60">
                        {activeDetail.quarterlyHistory.map((q) => (
                          <tr key={q.ratioDate}>
                            <td className="py-1.5 pr-3 text-ink font-medium">{q.ratioDate}</td>
                            <td className="py-1.5 px-2 text-right">{q.pe != null ? `${q.pe.toFixed(1)}x` : "—"}</td>
                            <td className="py-1.5 px-2 text-right">{q.pb != null ? `${q.pb.toFixed(2)}x` : "—"}</td>
                            <td className="py-1.5 px-2 text-right">{q.roe != null ? `${q.roe.toFixed(1)}%` : "—"}</td>
                            <td className="py-1.5 px-2 text-right">
                              {q.grossMargin != null ? `${q.grossMargin.toFixed(1)}%` : "—"}
                            </td>
                            <td
                              className={`py-1.5 px-2 text-right ${
                                q.yoyRevenueGrowth != null && q.yoyRevenueGrowth > 0
                                  ? "text-gain"
                                  : q.yoyRevenueGrowth != null && q.yoyRevenueGrowth < 0
                                    ? "text-loss"
                                    : ""
                              }`}
                            >
                              {formatRatioPct(q.yoyRevenueGrowth)}
                            </td>
                            <td
                              className={`py-1.5 pl-2 text-right font-semibold ${
                                q.yoyEarningsGrowth != null && q.yoyEarningsGrowth > 0
                                  ? "text-gain"
                                  : q.yoyEarningsGrowth != null && q.yoyEarningsGrowth < 0
                                    ? "text-loss"
                                    : ""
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

              {!isMacro && activeDetail.officialDisclosures.length > 0 && (
                <section className="rounded-[9px] border border-line bg-paper/40 p-3.5 space-y-2">
                  <div className="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-secondary">
                    <FileText className="w-3.5 h-3.5 text-mineral" aria-hidden />
                    <span>Tài liệu chính thức gần đây của ${activeDetail.symbol}</span>
                  </div>
                  <ul className="space-y-1.5 text-[12px]">
                    {activeDetail.officialDisclosures.map((f, i) => (
                      <li key={i} className="flex flex-wrap items-baseline justify-between gap-2 text-ink-2">
                        <span className="min-w-0 flex-1">
                          <span className="text-[11px] font-medium text-mineral mr-1.5">
                            [{DOC_TYPE_LABEL[f.docType] || f.docType}]
                          </span>
                          {f.title}
                        </span>
                        {f.publishedDate && (
                          <span className="font-mono text-[11px] text-muted shrink-0">
                            {f.publishedDate}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* Embedded AI Breakdown */}
              <AiAnalysisSection
                symbol={activeDetail.symbol}
                aiState={aiState}
                aiOpen={true}
                analyzing={analyzing}
                aiError={aiError}
                onTrigger={() => void triggerAi()}
              />

              {/* 3-Way Reaction Bar */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {READER_VOTE_OPTIONS.map((opt) => {
                  const active = activeDetail.myVote === opt.key
                  const pct = activeDetail.reactions.pcts[opt.key]
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      aria-pressed={active}
                      disabled={voting}
                      onClick={() => void handleVote(opt.key)}
                      className={`inline-flex items-center gap-1.5 rounded-[7px] border px-2.5 py-1.5 text-[12px] transition-colors ${
                        active
                          ? opt.activeCls
                          : "border-line bg-paper/60 text-secondary hover:border-line-strong hover:text-ink"
                      }`}
                    >
                      <span>{opt.label}</span>
                      {(activeDetail.myVote || activeDetail.reactions.total > 0) && (
                        <span className="font-mono tnum text-[11px] opacity-85">{pct}%</span>
                      )}
                    </button>
                  )
                })}
                {activeDetail.reactions.total > 0 && (
                  <span className="ml-auto text-[11px] font-mono tnum text-muted">
                    {activeDetail.reactions.total} nhận định
                  </span>
                )}
              </div>

              {/* Inline Comments Thread */}
              <div className="pt-3 border-t border-line">
                <InlineCommentsDrawer
                  initialCount={activeDetail.commentsCount}
                  isAuthenticated={isAuthenticated}
                  onLoadComments={async () => {
                    const res = await communityApi.newsComments(activeDetail.docId)
                    return res.comments
                  }}
                  onSubmitComment={async (content) => {
                    const res = await communityApi.addNewsComment(activeDetail.docId, content)
                    return res.comment
                  }}
                  placeholder={`Bình luận chi tiết bài viết $${activeDetail.symbol}…`}
                />
              </div>
            </>
          ) : null}
        </div>
      </div>
    </dialog>
  )
}
