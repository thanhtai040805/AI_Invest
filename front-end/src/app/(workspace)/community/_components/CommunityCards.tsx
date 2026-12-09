"use client"

import { useState } from "react"
import {
  BookOpen,
  BookmarkCheck,
  BookmarkPlus,
  ExternalLink,
  Heart,
  Quote,
} from "lucide-react"
import { Link } from "@/lib/router"
import { Button, Pill, PercentChange, fmt } from "@/components/ui"
import {
  communityApi,
  extractApiErrorMessage,
  type AnalyzeNewsApiResponse,
  type CommunityValuationSnapshot,
  type MemberPostItemData,
  type NewsFeedItemData,
  type NewsReactionVoteType,
  type PostStanceTag,
} from "@/lib/api"
import {
  AiAnalysisSection,
  EVENT_CATEGORY_META,
  HORIZON_META,
  POLARITY_META,
  formatDateVi,
} from "./AiAnalysisSection"
import { PlanIdentityBadge } from "@/components/billing/PlanIdentityBadge"
import { InlineCommentsDrawer } from "./InlineCommentsDrawer"

export function ValuationPillStrip({
  symbol,
  valuation,
  isWatched,
  onSelectSymbol,
  onToggleWatchlist,
}: {
  symbol: string
  valuation: CommunityValuationSnapshot | null
  isWatched?: boolean
  onSelectSymbol?: (sym: string) => void
  onToggleWatchlist?: (sym: string) => void
}) {
  const isMacro = symbol === "GENERAL" || symbol === "MACRO"
  if (isMacro) {
    return (
      <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
        <Pill tone="mineral">Thị trường &amp; Vĩ mô</Pill>
      </div>
    )
  }

  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px]">
      <div className="inline-flex items-center gap-1.5">
        <Link
          to={`/stock/${encodeURIComponent(symbol)}`}
          className="font-mono text-[13px] font-bold text-mineral hover:underline"
        >
          ${symbol}
        </Link>
        {onSelectSymbol && (
          <button
            type="button"
            onClick={() => onSelectSymbol(symbol)}
            title={`Lọc dòng tin theo ${symbol}`}
            className="text-[10.5px] text-muted hover:text-ink underline-offset-2 hover:underline"
          >
            Lọc
          </button>
        )}
        {onToggleWatchlist && (
          <button
            type="button"
            onClick={() => onToggleWatchlist(symbol)}
            aria-pressed={Boolean(isWatched)}
            title={isWatched ? `Bỏ theo dõi ${symbol}` : `Thêm ${symbol} vào danh sách theo dõi`}
            className={`inline-flex items-center gap-1 rounded-[5px] border px-1.5 py-0.5 text-[10.5px] transition-colors ${
              isWatched
                ? "border-teal/40 bg-teal/12 text-teal font-medium"
                : "border-line bg-paper/60 text-muted hover:text-ink hover:border-line-strong"
            }`}
          >
            {isWatched ? (
              <>
                <BookmarkCheck className="w-3 h-3" aria-hidden />
                <span>Theo dõi</span>
              </>
            ) : (
              <>
                <BookmarkPlus className="w-3 h-3" aria-hidden />
                <span>Theo dõi</span>
              </>
            )}
          </button>
        )}
      </div>

      {valuation && (
        <div className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono tnum text-[11px] text-secondary">
          {valuation.price !== null && (
            <span className="text-ink font-semibold">{fmt(Math.round(valuation.price))}đ</span>
          )}
          {valuation.changePct !== null && (
            <PercentChange value={valuation.changePct} arrow={false} className="text-[11px]" />
          )}
          {valuation.pe !== null && <span>P/E {valuation.pe.toFixed(1)}x</span>}
          {valuation.pb !== null && <span>P/B {valuation.pb.toFixed(2)}x</span>}
          {valuation.roe !== null && <span>ROE {valuation.roe.toFixed(1)}%</span>}
        </div>
      )}
    </div>
  )
}

const NEWS_VOTE_OPTIONS: Array<{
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

export function NewsAiCard({
  item,
  aiOverride,
  reactionOverride,
  isAuthenticated,
  isWatched,
  onSelectSymbol,
  onToggleWatchlist,
  onOpenReader,
  onQuoteToComposer,
  onAiReady,
  onNotify,
}: {
  item: NewsFeedItemData
  aiOverride?: AnalyzeNewsApiResponse | null
  reactionOverride?: {
    myVote: NewsReactionVoteType
    reactions: NewsFeedItemData["reactions"]
  }
  isAuthenticated: boolean
  isWatched?: boolean
  onSelectSymbol?: (sym: string) => void
  onToggleWatchlist?: (sym: string) => void
  onOpenReader: (docId: number) => void
  onQuoteToComposer?: (symbol: string, title: string) => void
  onAiReady?: (docId: number, res: AnalyzeNewsApiResponse) => void
  onNotify?: (msg: string) => void
}) {
  const initialAi: AnalyzeNewsApiResponse | null = item.aiAnalysis
    ? {
        docId: item.docId,
        symbol: item.symbol,
        cached: item.aiAnalysis.cached,
        degraded: item.aiAnalysis.degraded,
        degradedReason: item.aiAnalysis.degradedReason,
        providerSlot: item.aiAnalysis.providerSlot,
        model: item.aiAnalysis.model,
        analysis: item.aiAnalysis.payload,
        valuation: item.valuation ?? {
          symbol: item.symbol,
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
        createdAt: item.aiAnalysis.createdAt,
      }
    : null

  const [localAi, setLocalAi] = useState<AnalyzeNewsApiResponse | null>(initialAi)
  const aiState = aiOverride ?? localAi

  const [aiOpen, setAiOpen] = useState(Boolean(item.aiAnalysis || aiOverride))
  const [analyzing, setAnalyzing] = useState(false)
  const [aiError, setAiError] = useState("")
  const [imgFailed, setImgFailed] = useState(false)

  const [localReactions, setLocalReactions] = useState(item.reactions)
  const [localMyVote, setLocalMyVote] = useState<NewsReactionVoteType | null>(item.myVote)
  const [voting, setVoting] = useState(false)

  const reactions = reactionOverride?.reactions ?? localReactions
  const myVote = reactionOverride?.myVote ?? localMyVote

  const handleAnalyze = async () => {
    if (aiState && !aiState.degraded) {
      setAiOpen((prev) => !prev)
      return
    }
    if (!isAuthenticated) {
      onNotify?.("Đăng nhập để yêu cầu AI phân tích chuyên sâu theo BCTC 4 quý.")
      return
    }
    setAnalyzing(true)
    setAiError("")
    setAiOpen(true)
    try {
      const res = await communityApi.analyzeNews(item.docId)
      setLocalAi(res)
      onAiReady?.(item.docId, res)
    } catch (err) {
      setAiError(extractApiErrorMessage(err, "Không thể chạy phân tích AI lúc này."))
    } finally {
      setAnalyzing(false)
    }
  }

  const handleVote = async (vote: NewsReactionVoteType) => {
    if (!isAuthenticated) {
      onNotify?.("Đăng nhập để bấm bình chọn tác động cơ bản của tin tức.")
      return
    }
    if (voting) return
    setVoting(true)
    try {
      const res = await communityApi.voteNews(item.docId, vote)
      setLocalMyVote(res.myVote)
      setLocalReactions(res.reactions)
    } catch (err) {
      onNotify?.(extractApiErrorMessage(err, "Không thể lưu lựa chọn."))
    } finally {
      setVoting(false)
    }
  }

  const materiality = String(aiState?.analysis.materiality_level || item.triage.materiality || "").toUpperCase()
  const polarityKey = String(aiState?.analysis.impact_polarity || item.triage.direction || "NEUTRAL").toUpperCase()
  const polarity = POLARITY_META[polarityKey] ?? POLARITY_META.NEUTRAL
  const horizon = aiState ? HORIZON_META[aiState.analysis.horizon_tag] : null
  const categoryMeta = EVENT_CATEGORY_META[item.eventCategory]

  return (
    <article className="bg-surface border border-line rounded-[10px] p-5 space-y-3.5">
      {/* Top Meta */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1 min-w-0">
          <ValuationPillStrip
            symbol={item.symbol}
            valuation={item.valuation}
            isWatched={isWatched}
            onSelectSymbol={onSelectSymbol}
            onToggleWatchlist={onToggleWatchlist}
          />
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
            <span className="uppercase font-medium text-secondary">{item.source}</span>
            <span>·</span>
            <time dateTime={item.publishedAt}>{formatDateVi(item.publishedAt)}</time>
            {item.url && (
              <>
                <span>·</span>
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 hover:text-mineral"
                >
                  <span>Bài gốc</span>
                  <ExternalLink className="w-3 h-3" aria-hidden />
                </a>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {categoryMeta && <Pill tone={categoryMeta.tone}>{categoryMeta.label}</Pill>}
          {materiality === "HIGH" && <Pill tone="warning">Trọng yếu Cao</Pill>}
          {horizon ? (
            <Pill tone={horizon.tone}>{horizon.label}</Pill>
          ) : (
            item.triage.direction && <Pill tone={polarity.tone}>{polarity.label}</Pill>
          )}
        </div>
      </div>

      {/* Headline + Article Cover Thumbnail & Real Preview (Click opens in-app Reader Dialog) */}
      <div className="flex flex-col sm:flex-row gap-3.5 items-start">
        {item.coverImage && !imgFailed && (
          <button
            type="button"
            onClick={() => onOpenReader(item.docId)}
            aria-label={`Mở đọc toàn văn: ${item.title}`}
            className="shrink-0 w-full sm:w-44 aspect-[16/10] overflow-hidden rounded-[8px] border border-line bg-paper block cursor-pointer"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={item.coverImage}
              alt={item.title}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover transition-transform duration-200 hover:scale-[1.03]"
            />
          </button>
        )}
        <div className="min-w-0 flex-1 space-y-2">
          <h3 className="text-[15px] font-semibold text-ink leading-snug">
            <button
              type="button"
              onClick={() => onOpenReader(item.docId)}
              className="text-left hover:text-mineral transition-colors cursor-pointer"
            >
              {item.title}
            </button>
          </h3>
          {(item.previewText || item.triage.summary) && (
            <p className="text-[13px] text-secondary leading-relaxed line-clamp-3">
              {item.previewText || item.triage.summary}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <Button size="sm" variant="secondary" onClick={() => onOpenReader(item.docId)}>
              <BookOpen className="w-3.5 h-3.5" aria-hidden />
              Đọc toàn văn &amp; BCTC 4Q
            </Button>
            {onQuoteToComposer && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => onQuoteToComposer(item.symbol, item.title)}
              >
                <Quote className="w-3.5 h-3.5" aria-hidden />
                Trích dẫn thảo luận
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* AI Fundamental Breakdown Disclosure */}
      <AiAnalysisSection
        symbol={item.symbol}
        aiState={aiState}
        aiOpen={aiOpen}
        analyzing={analyzing}
        aiError={aiError}
        onTrigger={() => void handleAnalyze()}
      />

      {/* 3-Way Fundamental Reaction Bar */}
      <div className="flex flex-wrap items-center gap-2">
        {NEWS_VOTE_OPTIONS.map((opt) => {
          const active = myVote === opt.key
          const pct = reactions.pcts[opt.key]
          return (
            <button
              key={opt.key}
              type="button"
              aria-pressed={active}
              disabled={voting}
              onClick={() => void handleVote(opt.key)}
              className={`relative overflow-hidden inline-flex items-center gap-1.5 rounded-[7px] border px-2.5 py-1.5 text-[12px] transition-colors ${
                active
                  ? opt.activeCls
                  : "border-line bg-paper/60 text-secondary hover:border-line-strong hover:text-ink"
              }`}
            >
              <span>{opt.label}</span>
              {(myVote || reactions.total > 0) && (
                <span className="font-mono tnum text-[11px] opacity-85">{pct}%</span>
              )}
            </button>
          )
        })}
        {reactions.total > 0 && (
          <span className="ml-auto text-[11px] font-mono tnum text-muted">
            {reactions.total} nhận định
          </span>
        )}
      </div>

      {/* Inline Discussion Footer */}
      <div className="pt-2.5 border-t border-line flex items-start justify-between gap-3">
        <InlineCommentsDrawer
          initialCount={item.commentsCount}
          isAuthenticated={isAuthenticated}
          onLoadComments={async () => {
            const res = await communityApi.newsComments(item.docId)
            return res.comments
          }}
          onSubmitComment={async (content) => {
            const res = await communityApi.addNewsComment(item.docId, content)
            return res.comment
          }}
          placeholder={`Tranh biện về tin tức $${item.symbol} dưới góc nhìn BCTC…`}
        />
      </div>
    </article>
  )
}

const STANCE_LABELS: Record<PostStanceTag, { label: string; tone: string }> = {
  ACCUMULATE: { label: "Gom tích sản", tone: "gain" },
  WATCH: { label: "Quan sát thêm", tone: "gold" },
  OVERVALUED: { label: "Định giá đã căng", tone: "loss" },
}

export function MemberThesisCard({
  post,
  isAuthenticated,
  onSelectSymbol,
  onNotify,
}: {
  post: MemberPostItemData
  isAuthenticated: boolean
  onSelectSymbol?: (sym: string) => void
  onNotify?: (msg: string) => void
}) {
  const [liked, setLiked] = useState(post.likedByMe)
  const [likesCount, setLikesCount] = useState(post.likesCount)
  const [reacting, setReacting] = useState(false)

  const initials = post.authorIsAi
    ? "◈"
    : post.authorName
        .trim()
        .split(/\s+/)
        .slice(-2)
        .map((w) => w[0]?.toUpperCase())
        .join("") || "NĐ"

  const toggleLike = async () => {
    if (!isAuthenticated) {
      onNotify?.("Đăng nhập để bày tỏ đồng thuận với bài phân tích.")
      return
    }
    if (reacting) return
    setReacting(true)
    try {
      const res = await communityApi.react(post.id)
      const added = res?.action === "added"
      setLiked(added)
      setLikesCount((c) => Math.max(0, c + (added ? 1 : -1)))
    } catch (err) {
      onNotify?.(extractApiErrorMessage(err, "Không thể cập nhật đồng thuận."))
    } finally {
      setReacting(false)
    }
  }

  const stance = post.stanceTag ? STANCE_LABELS[post.stanceTag] : null

  return (
    <article className="bg-surface border border-line rounded-[10px] p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-9 h-9 rounded-full grid place-items-center text-[12px] font-semibold shrink-0 border ${
              post.authorIsAi
                ? "bg-mineral/12 text-mineral border-mineral/25"
                : "bg-teal/12 text-teal border-teal/25"
            }`}
          >
            {initials}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <Link
                to={`/profile/${encodeURIComponent(post.authorId)}`}
                className="text-[13.5px] font-semibold text-ink hover:text-mineral hover:underline truncate"
              >
                {post.authorName}
              </Link>
              {post.authorIsAi && <Pill tone="mineral">AI</Pill>}
              {!post.authorIsAi && <PlanIdentityBadge planCode={post.authorPlanCode} size="xs" />}
            </div>
            <div className="text-[11px] text-muted">{formatDateVi(post.createdAt)}</div>
          </div>
        </div>

        {stance && <Pill tone={stance.tone}>{stance.label}</Pill>}
      </div>

      {post.taggedSymbols.length > 0 && post.primaryValuation && (
        <div className="rounded-[7px] border border-line/70 bg-paper/60 px-3 py-1.5">
          <ValuationPillStrip
            symbol={post.taggedSymbols[0]}
            valuation={post.primaryValuation}
            onSelectSymbol={onSelectSymbol}
          />
        </div>
      )}

      <p className="text-[14px] text-ink leading-relaxed whitespace-pre-wrap break-words">
        {post.content}
      </p>

      {post.taggedSymbols.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {post.taggedSymbols.map((sym) => (
            <button
              key={sym}
              type="button"
              onClick={() => onSelectSymbol?.(sym)}
              className="text-[12px] font-mono text-mineral hover:underline"
            >
              ${sym}
            </button>
          ))}
        </div>
      )}

      <div className="pt-2.5 border-t border-line flex flex-col gap-2">
        <div className="flex items-center gap-4">
          <button
            type="button"
            disabled={reacting}
            aria-pressed={liked}
            onClick={() => void toggleLike()}
            className={`inline-flex items-center gap-1.5 text-[12px] transition-colors ${
              liked ? "text-gain font-semibold" : "text-secondary hover:text-ink"
            }`}
          >
            <Heart className={`w-3.5 h-3.5 ${liked ? "fill-current" : ""}`} aria-hidden />
            <span className="font-mono tnum">{likesCount}</span>
            <span>Đồng thuận</span>
          </button>
        </div>
        <InlineCommentsDrawer
          initialCount={post.commentsCount}
          isAuthenticated={isAuthenticated}
          onLoadComments={async () => {
            const res = await communityApi.postComments(post.id)
            return res.comments
          }}
          onSubmitComment={async (content) => communityApi.addPostComment(post.id, content)}
        />
      </div>
    </article>
  )
}
