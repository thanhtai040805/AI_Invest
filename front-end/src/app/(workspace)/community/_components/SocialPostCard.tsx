"use client"

import { useEffect, useRef, useState } from "react"
import {
  Bookmark,
  BookOpen,
  Copy,
  EyeOff,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Repeat2,
  Share2,
  Trash2,
} from "lucide-react"
import { Link } from "@/lib/router"
import { PlanIdentityBadge } from "@/components/billing/PlanIdentityBadge"
import { fmt } from "@/components/ui"
import {
  communityApi,
  extractApiErrorMessage,
  type PostImageAttachment,
  type PostPollDto,
  type PostReactionSummary,
  type PostReactionType,
  type PostStanceTag,
  type StreamPostEntry,
  type StreamQuotedPost,
} from "@/lib/api"
import type { ReaderTabKey } from "./ArticleReaderDialog"
import { DraftReviewBar } from "./DraftReviewBar"
import { PostMediaGrid } from "./PostMediaGrid"
import { PostPollCard } from "./PostPollCard"
import { ReactionBadgeSvg } from "./ReactionBadgeSvg"
import { ReactionPicker } from "./ReactionPicker"
import { UserAvatar } from "./UserAvatar"
import { formatDecimalVi, formatSourceLabel } from "./editorialUtils"
import { formatSocialTimeVi, tokenizeRichText } from "./mediaClientUtils"
import { formatPointInTimeDelta, parseDigestContent } from "./streamUtils"

const STANCE_META: Record<PostStanceTag, { label: string; dotClass: string; textClass: string }> = {
  ACCUMULATE: { label: "Tích sản", dotClass: "bg-gain", textClass: "text-gain" },
  WATCH: { label: "Theo dõi", dotClass: "bg-gold", textClass: "text-gold" },
  OVERVALUED: { label: "Định giá cao", dotClass: "bg-loss", textClass: "text-loss" },
}

const DIGEST_LABELS: Record<string, string> = {
  INSIDER_WEEKLY: "Tổng hợp Giao dịch Nội bộ",
  DIVIDEND_WEEKLY: "Lịch Cổ tức tuần tới",
  FOREIGN_FLOW_WEEKLY: "Dòng tiền Khối ngoại tuần",
}

const DEFAULT_REACTION_SUMMARY = (total: number): PostReactionSummary => ({
  total,
  counts: { LIKE: total, INSIGHTFUL: 0, BULLISH: 0, SKEPTICAL: 0, FIRE: 0 },
  topTypes: total > 0 ? ["LIKE"] : [],
})

function RichProse({
  text,
  collapsed,
  onSelectSymbol,
}: {
  text: string
  collapsed: boolean
  onSelectSymbol: (sym: string) => void
}) {
  const segs = tokenizeRichText(text)
  return (
    <p
      className={`whitespace-pre-wrap text-[15px] leading-[1.66] text-ink text-pretty break-words ${
        collapsed ? "line-clamp-6" : ""
      }`}
    >
      {segs.map((s, idx) =>
        s.kind === "ticker" && s.symbol ? (
          <button
            key={idx}
            type="button"
            onClick={() => onSelectSymbol(s.symbol!)}
            className="font-mono font-semibold text-mineral hover:underline cursor-pointer"
          >
            {s.value}
          </button>
        ) : (
          <span key={idx}>{s.value}</span>
        ),
      )}
    </p>
  )
}

export function SocialPostCard({
  entry,
  isAuthenticated,
  isAdmin,
  onSelectSymbol,
  onOpenReader,
  onOpenComments,
  onOpenLightbox,
  onQuotePost,
  onEditPost,
  onDeleted,
  onBookmarkChanged,
  onReviewPost,
  onNotify,
}: {
  entry: StreamPostEntry
  isAuthenticated: boolean
  isAdmin: boolean
  onSelectSymbol: (symbol: string) => void
  onOpenReader: (docId: number, tab: ReaderTabKey) => void
  onOpenComments: (post: StreamPostEntry) => void
  onOpenLightbox: (images: PostImageAttachment[], index: number) => void
  onQuotePost: (post: StreamQuotedPost) => void
  onEditPost: (post: StreamPostEntry) => void
  onDeleted: (postId: string) => void
  onBookmarkChanged?: (postId: string, bookmarked: boolean) => void
  onReviewPost: (postId: string, action: "APPROVE" | "REJECT") => Promise<void>
  onNotify: (msg: string) => void
}) {
  const [rxOverride, setRxOverride] = useState<{
    postId: string
    myReaction: PostReactionType | null
    summary: PostReactionSummary
  } | null>(null)
  const [reacting, setReacting] = useState(false)
  const [bmOverride, setBmOverride] = useState<{ postId: string; bookmarked: boolean } | null>(null)
  const [bookmarking, setBookmarking] = useState(false)
  const [pollOverride, setPollOverride] = useState<{ postId: string; poll: PostPollDto } | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [aiHiddenOverride, setAiHiddenOverride] = useState<string | null>(null)
  const [coverFailed, setCoverFailed] = useState(false)
  const [quoteImgFailed, setQuoteImgFailed] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)

  const myReaction =
    rxOverride?.postId === entry.id
      ? rxOverride.myReaction
      : entry.myReaction ?? (entry.likedByMe ? "LIKE" : null)
  const reactionSummary =
    rxOverride?.postId === entry.id
      ? rxOverride.summary
      : entry.reactionSummary ?? DEFAULT_REACTION_SUMMARY(entry.likesCount)
  const bookmarked =
    bmOverride?.postId === entry.id ? bmOverride.bookmarked : Boolean(entry.bookmarkedByMe)
  const poll = pollOverride?.postId === entry.id ? pollOverride.poll : entry.poll ?? null
  const aiHidden = aiHiddenOverride === entry.id ? true : entry.aiReplyHidden

  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false)
    }
    document.addEventListener("mousedown", onDown)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("mousedown", onDown)
      document.removeEventListener("keydown", onKey)
    }
  }, [menuOpen])

  const isDigest = entry.kind === "AI_DIGEST"
  const parsedDigest = isDigest ? parseDigestContent(entry.content) : null
  const isLongProse = !isDigest && (entry.content.length > 380 || entry.content.split("\n").length > 6)

  const primarySymbol = entry.taggedSymbols[0] ?? null
  const val = entry.liveValuation ?? entry.dataSnapshot
  const delta =
    entry.kind === "USER_THESIS" ? formatPointInTimeDelta(entry.dataSnapshot, entry.liveValuation) : null
  const stance = entry.stanceTag ? STANCE_META[entry.stanceTag] : null
  const images = entry.images ?? []
  const visibleTopComments = entry.topComments.filter((c) => !(aiHidden && c.authorIsAi))

  const handleReact = async (type: PostReactionType) => {
    if (!isAuthenticated) {
      onNotify("Đăng nhập để bày tỏ cảm xúc với bài viết này.")
      return
    }
    if (reacting) return
    setReacting(true)
    try {
      const res = await communityApi.react(entry.id, type)
      setRxOverride({
        postId: entry.id,
        myReaction: res.myReaction,
        summary: res.reactionSummary,
      })
    } catch (err) {
      onNotify(extractApiErrorMessage(err, "Không thể cập nhật tương tác."))
    } finally {
      setReacting(false)
    }
  }

  const handleToggleBookmark = async () => {
    if (!isAuthenticated) {
      onNotify("Đăng nhập để lưu bài viết vào danh sách Đã lưu.")
      return
    }
    if (bookmarking) return
    setBookmarking(true)
    try {
      const res = await communityApi.toggleBookmark(entry.id)
      setBmOverride({ postId: entry.id, bookmarked: res.bookmarked })
      onBookmarkChanged?.(entry.id, res.bookmarked)
      onNotify(res.bookmarked ? "Đã lưu bài viết vào mục Đã lưu." : "Đã bỏ lưu bài viết.")
    } catch (err) {
      onNotify(extractApiErrorMessage(err, "Không thể cập nhật mục Đã lưu."))
    } finally {
      setBookmarking(false)
    }
  }

  const handleVotePoll = async (optionId: string) => {
    try {
      const res = await communityApi.votePoll(entry.id, optionId)
      setPollOverride({ postId: entry.id, poll: res.poll })
    } catch (err) {
      onNotify(extractApiErrorMessage(err, "Không thể ghi nhận bình chọn."))
    }
  }

  const handleShare = async () => {
    const shareUrl = `${window.location.origin}/community?post=${encodeURIComponent(entry.id)}`
    try {
      await navigator.clipboard.writeText(shareUrl)
      onNotify("Đã sao chép liên kết bài viết.")
    } catch {
      onNotify("Không thể sao chép liên kết trên trình duyệt này.")
    }
    setMenuOpen(false)
  }

  const handleDelete = async () => {
    if (deleting) return
    setMenuOpen(false)
    if (!window.confirm("Xóa bài viết này khỏi Cộng đồng? Hành động này không thể hoàn tác.")) {
      return
    }
    setDeleting(true)
    try {
      await communityApi.deletePost(entry.id)
      onDeleted(entry.id)
      onNotify("Đã xóa bài viết.")
    } catch (err) {
      onNotify(extractApiErrorMessage(err, "Không thể xóa bài viết."))
    } finally {
      setDeleting(false)
    }
  }

  const handleHideAi = async () => {
    setMenuOpen(false)
    try {
      await communityApi.hideAiReply(entry.id)
      setAiHiddenOverride(entry.id)
      onNotify("Đã ẩn phản hồi đối chiếu AI trên bài viết của bạn.")
    } catch (err) {
      onNotify(extractApiErrorMessage(err, "Không thể ẩn phản hồi AI."))
    }
  }

  const digestSubtitle =
    isDigest && entry.digestType ? DIGEST_LABELS[entry.digestType] || "Tổng hợp dữ liệu" : null

  return (
    <article
      className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors"
      aria-label={`Bài viết của ${entry.authorName}`}
    >
      {isAdmin && entry.status !== "PUBLISHED" && (
        <DraftReviewBar
          postId={entry.id}
          status={entry.status}
          criticAvg={entry.criticAvg}
          moderationFlags={entry.moderationFlags}
          onReview={onReviewPost}
        />
      )}

      {/* IG / Threads Header */}
      <header className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {entry.authorIsAi ? (
            <UserAvatar name={entry.authorName} seed={entry.authorId} isAi size="md" />
          ) : (
            <Link
              to={`/profile/${encodeURIComponent(entry.authorId)}`}
              className="shrink-0 rounded-full focus-visible:outline-2 focus-visible:outline-mineral"
              aria-label={`Xem hồ sơ ${entry.authorName}`}
            >
              <UserAvatar name={entry.authorName} seed={entry.authorId} size="md" />
            </Link>
          )}

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5 text-[14px] leading-tight">
              {entry.authorIsAi ? (
                <>
                  <span className="font-semibold text-ink truncate">AIInvest Research</span>
                  <span className="rounded-md bg-soft px-1.5 py-0.5 font-mono text-[10px] font-medium text-secondary">
                    AI
                  </span>
                </>
              ) : (
                <>
                  <Link
                    to={`/profile/${encodeURIComponent(entry.authorId)}`}
                    className="font-semibold text-ink hover:text-mineral hover:underline truncate"
                  >
                    {entry.authorName}
                  </Link>
                  <PlanIdentityBadge planCode={entry.authorPlanCode ?? undefined} size="xs" />
                </>
              )}

              {primarySymbol && (
                <>
                  <span className="text-muted">›</span>
                  <button
                    type="button"
                    onClick={() => onSelectSymbol(primarySymbol)}
                    className="font-mono text-[12.5px] font-semibold text-mineral hover:underline cursor-pointer"
                  >
                    ${primarySymbol}
                  </button>
                </>
              )}
            </div>

            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
              <time dateTime={entry.createdAt} className="font-mono tnum">
                {formatSocialTimeVi(entry.createdAt)}
              </time>
              {entry.editedAt && <span>· Đã chỉnh sửa</span>}
              {digestSubtitle && <span>· {digestSubtitle}</span>}
              {stance && (
                <>
                  <span>·</span>
                  <span className={`inline-flex items-center gap-1 font-medium ${stance.textClass}`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${stance.dotClass}`} />
                    {stance.label}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Overflow ••• Menu */}
        <div ref={menuRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            aria-label="Tùy chọn bài viết"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-muted hover:bg-soft hover:text-ink focus-visible:outline-2 focus-visible:outline-mineral cursor-pointer"
          >
            <MoreHorizontal className="h-4 w-4" aria-hidden />
          </button>

          {menuOpen && (
            <div
              role="menu"
              className="absolute right-0 top-full z-30 mt-1 w-48 rounded-xl border border-line bg-surface p-1.5 shadow-xl text-[13px]"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false)
                  void handleToggleBookmark()
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-ink-2 hover:bg-soft hover:text-ink cursor-pointer"
              >
                <Bookmark className={`h-4 w-4 ${bookmarked ? "fill-current text-mineral" : ""}`} aria-hidden />
                <span>{bookmarked ? "Bỏ lưu bài viết" : "Lưu bài viết"}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => void handleShare()}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-ink-2 hover:bg-soft hover:text-ink cursor-pointer"
              >
                <Copy className="h-4 w-4" aria-hidden />
                <span>Sao chép liên kết</span>
              </button>

              {entry.canEdit && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false)
                    onEditPost(entry)
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-ink-2 hover:bg-soft hover:text-ink cursor-pointer"
                >
                  <Pencil className="h-4 w-4" aria-hidden />
                  <span>Chỉnh sửa bài viết</span>
                </button>
              )}

              {entry.canHideAiReply && !aiHidden && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void handleHideAi()}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-ink-2 hover:bg-soft hover:text-ink cursor-pointer"
                >
                  <EyeOff className="h-4 w-4" aria-hidden />
                  <span>Ẩn phản hồi AI</span>
                </button>
              )}

              {entry.canDelete && (
                <button
                  type="button"
                  role="menuitem"
                  disabled={deleting}
                  onClick={() => void handleDelete()}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-loss hover:bg-loss/10 cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                  <span>Xóa bài viết</span>
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Body Content */}
      <div className="mt-4 space-y-4">
        {entry.headline && (
          <h2 className="font-serif text-[19.5px] sm:text-[21px] font-semibold leading-[1.32] text-ink text-balance">
            {entry.headline}
          </h2>
        )}

        {/* Editorial Cover Photo on AI Story Posts (when no user-uploaded photo grid exists) */}
        {entry.kind === "AI_BRIEF" &&
          images.length === 0 &&
          entry.coverImage &&
          !coverFailed && (
            <button
              type="button"
              onClick={() =>
                entry.quotedArticle && onOpenReader(entry.quotedArticle.docId, "article")
              }
              className="group relative block w-full overflow-hidden rounded-xl border border-line bg-soft/40 text-left cursor-pointer"
              aria-label="Xem bài báo gốc kèm BCTC"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={entry.coverImage}
                alt={entry.headline || "Ảnh minh họa sự kiện"}
                loading="lazy"
                decoding="async"
                onError={() => setCoverFailed(true)}
                className="max-h-[340px] w-full object-cover transition-transform duration-200 group-hover:scale-[1.01]"
              />
              {entry.quotedArticle && (
                <span className="absolute bottom-2.5 right-2.5 rounded-md bg-black/65 px-2 py-0.5 text-[11px] font-medium text-white/95 backdrop-blur-[2px]">
                  Ảnh: {formatSourceLabel(entry.quotedArticle.source)}
                </span>
              )}
            </button>
          )}

        {isDigest && parsedDigest ? (
          <div className="space-y-3">
            {parsedDigest.intro && (
              <RichProse text={parsedDigest.intro} collapsed={false} onSelectSymbol={onSelectSymbol} />
            )}
            {parsedDigest.table && (
              <div className="overflow-x-auto rounded-xl border border-line bg-soft/20 px-3 py-1.5">
                <table className="w-full border-collapse text-left text-[12.5px]">
                  <thead>
                    <tr className="border-b border-line text-muted">
                      {parsedDigest.table.headers.map((h, i) => (
                        <th
                          key={i}
                          className={`py-2 font-medium whitespace-nowrap ${
                            i === 0
                              ? "pr-3"
                              : i === parsedDigest.table!.headers.length - 1
                                ? "pl-3 text-right"
                                : "px-2.5"
                          }`}
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/60">
                    {parsedDigest.table.rows.map((cells, rIdx) => (
                      <tr key={rIdx} className="hover:bg-soft/40">
                        {cells.map((cell, cIdx) => {
                          const tickerMatch = cIdx === 0 ? cell.match(/^\$?([A-Z0-9]{2,6})$/) : null
                          const isLast = cIdx === cells.length - 1
                          return (
                            <td
                              key={cIdx}
                              className={`py-2 align-top ${
                                cIdx === 0
                                  ? "pr-3 font-mono font-semibold text-mineral whitespace-nowrap"
                                  : isLast
                                    ? "pl-3 text-right font-mono tnum text-ink-2 whitespace-nowrap"
                                    : "px-2.5 text-ink-2"
                              }`}
                            >
                              {tickerMatch ? (
                                <button
                                  type="button"
                                  onClick={() => onSelectSymbol(tickerMatch[1])}
                                  className="hover:underline cursor-pointer"
                                >
                                  ${tickerMatch[1]}
                                </button>
                              ) : (
                                cell
                              )}
                            </td>
                          )
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {parsedDigest.outro && (
              <RichProse text={parsedDigest.outro} collapsed={false} onSelectSymbol={onSelectSymbol} />
            )}
          </div>
        ) : (
          entry.content && (
            <div>
              <RichProse
                text={entry.content}
                collapsed={isLongProse && !expanded}
                onSelectSymbol={onSelectSymbol}
              />
              {isLongProse && (
                <button
                  type="button"
                  onClick={() => setExpanded((v) => !v)}
                  className="mt-1 text-[13px] font-medium text-mineral hover:underline cursor-pointer"
                >
                  {expanded ? "Thu gọn" : "Xem thêm"}
                </button>
              )}
            </div>
          )
        )}

        {/* Quiet 1-line Live Valuation Context Strip (only when symbol has real DB numbers) */}
        {primarySymbol && val && (val.price != null || val.pe != null) && (
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-xl bg-soft/45 px-3 py-2 font-mono tnum text-[12px] text-secondary">
            <Link
              to={`/company/${encodeURIComponent(primarySymbol)}`}
              className="font-semibold text-ink hover:text-mineral hover:underline"
            >
              ${primarySymbol}
            </Link>
            {val.price != null && (
              <span>
                {fmt(val.price)} đ
                {val.changePct != null && (
                  <span
                    className={`ml-1.5 font-medium ${
                      val.changePct > 0 ? "text-gain" : val.changePct < 0 ? "text-loss" : "text-muted"
                    }`}
                  >
                    {val.changePct > 0 ? "+" : ""}
                    {formatDecimalVi(val.changePct, 2)}%
                  </span>
                )}
              </span>
            )}
            {val.pe != null && <span>· P/E {formatDecimalVi(val.pe, 1)}x</span>}
            {val.pb != null && <span>· P/B {formatDecimalVi(val.pb, 2)}x</span>}
            {val.roe != null && <span>· ROE {formatDecimalVi(val.roe, 1)}%</span>}
            {delta?.deltaLabel && (
              <span className={delta.isPositive ? "text-gain" : "text-loss"}>
                · {delta.deltaLabel}
              </span>
            )}
          </div>
        )}

        {/* Multi-Photo Grid (Zero Video) */}
        {images.length > 0 && (
          <PostMediaGrid
            images={images}
            onOpenLightbox={(idx) => onOpenLightbox(images, idx)}
          />
        )}

        {/* Interactive Poll */}
        {poll && (
          <PostPollCard
            poll={poll}
            isAuthenticated={isAuthenticated}
            onVote={handleVotePoll}
            onNotify={onNotify}
          />
        )}

        {/* Quoted News Article Card (Facebook/Threads link-preview with side thumbnail) */}
        {entry.quotedArticle && (
          <button
            type="button"
            onClick={() => onOpenReader(entry.quotedArticle!.docId, "article")}
            className="flex w-full items-center justify-between gap-3.5 rounded-xl border border-line bg-soft/35 p-3.5 text-left transition-colors hover:border-line-strong hover:bg-soft/60 cursor-pointer"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2 text-[11.5px] text-muted">
                <span className="inline-flex items-center gap-1.5 font-medium text-mineral">
                  <BookOpen className="h-3.5 w-3.5" aria-hidden />
                  <span>{formatSourceLabel(entry.quotedArticle.source)}</span>
                  {entry.quotedArticle.symbol &&
                    entry.quotedArticle.symbol !== "GENERAL" &&
                    entry.quotedArticle.symbol !== "MACRO" && (
                      <span className="font-mono">· ${entry.quotedArticle.symbol}</span>
                    )}
                </span>
                <span className="font-mono tnum">
                  {formatSocialTimeVi(entry.quotedArticle.publishedAt)}
                </span>
              </div>
              <p className="mt-1 line-clamp-2 text-[13.5px] font-medium leading-[1.42] text-ink">
                {entry.quotedArticle.title}
              </p>
            </div>
            {entry.quotedArticle.coverImage &&
              !quoteImgFailed &&
              !(entry.kind === "AI_BRIEF" && entry.coverImage && !coverFailed) && (
                <div className="h-[64px] w-[96px] shrink-0 overflow-hidden rounded-lg border border-line bg-soft/50">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={entry.quotedArticle.coverImage}
                    alt=""
                    loading="lazy"
                    decoding="async"
                    onError={() => setQuoteImgFailed(true)}
                    className="h-full w-full object-cover"
                  />
                </div>
              )}
          </button>
        )}

        {/* Quoted Member Post Card */}
        {entry.quotedPost && (
          <div className="rounded-xl border border-line bg-soft/35 p-3.5 text-[13px] space-y-1">
            <div className="flex items-center gap-1.5 text-[12px] text-secondary">
              <span className="font-semibold text-ink">{entry.quotedPost.authorName}</span>
              <span className="text-muted">·</span>
              <span className="font-mono tnum text-muted">
                {formatSocialTimeVi(entry.quotedPost.createdAt)}
              </span>
            </div>
            <p className="line-clamp-3 text-ink-2 leading-relaxed">{entry.quotedPost.excerpt}</p>
          </div>
        )}
      </div>

      {/* Crisp Stacked SVG Reaction Summary Row (when multiple reaction types exist) */}
      {reactionSummary.topTypes.length > 1 && (
        <div className="mt-3.5 flex items-center gap-2 text-[12px] text-muted">
          <span className="inline-flex items-center -space-x-1" aria-hidden>
            {reactionSummary.topTypes.map((t) => (
              <ReactionBadgeSvg
                key={t}
                type={t}
                size="xs"
                className="rounded-full ring-2 ring-surface"
              />
            ))}
          </span>
          <span className="font-mono tnum">{reactionSummary.total} lượt tương tác</span>
        </div>
      )}

      {/* Clean IG / FB 4-Icon Footer Action Bar */}
      <footer className="mt-3.5 flex items-center justify-between border-t border-line/70 pt-2.5">
        <div className="flex items-center gap-1 sm:gap-2">
          <ReactionPicker
            myReaction={myReaction}
            summary={reactionSummary}
            disabled={reacting}
            onReact={(type) => void handleReact(type)}
          />

          <button
            type="button"
            onClick={() => onOpenComments(entry)}
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[12.5px] font-medium text-secondary transition-colors hover:bg-soft/70 hover:text-ink active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-mineral cursor-pointer"
          >
            <MessageCircle className="h-[15px] w-[15px]" aria-hidden />
            <span>Bình luận</span>
            {entry.commentsCount > 0 && (
              <span className="font-mono tnum text-[12px]">{entry.commentsCount}</span>
            )}
          </button>

          <button
            type="button"
            onClick={() =>
              onQuotePost({
                postId: entry.id,
                authorName: entry.authorName,
                excerpt: (entry.headline || entry.content).slice(0, 180),
                taggedSymbols: entry.taggedSymbols,
                createdAt: entry.createdAt,
              })
            }
            title="Trích dẫn sang bài viết mới"
            className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[12.5px] font-medium text-secondary transition-colors hover:bg-soft/70 hover:text-ink active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-mineral cursor-pointer"
          >
            <Repeat2 className="h-[15px] w-[15px]" aria-hidden />
            <span className="hidden sm:inline">Trích dẫn</span>
          </button>

          <button
            type="button"
            onClick={() => void handleShare()}
            aria-label="Chia sẻ liên kết"
            title="Sao chép liên kết"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-secondary transition-colors hover:bg-soft/70 hover:text-ink active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-mineral cursor-pointer"
          >
            <Share2 className="h-[15px] w-[15px]" aria-hidden />
          </button>
        </div>

        {/* Far-right Instagram Bookmark */}
        <button
          type="button"
          disabled={bookmarking}
          onClick={() => void handleToggleBookmark()}
          aria-pressed={bookmarked}
          aria-label={bookmarked ? "Bỏ lưu bài viết" : "Lưu bài viết"}
          title={bookmarked ? "Đã lưu" : "Lưu bài viết"}
          className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors active:scale-[0.95] focus-visible:outline-2 focus-visible:outline-mineral cursor-pointer ${
            bookmarked
              ? "text-mineral bg-mineral/10"
              : "text-secondary hover:bg-soft/70 hover:text-ink"
          }`}
        >
          <Bookmark className={`h-[16px] w-[16px] ${bookmarked ? "fill-current" : ""}`} aria-hidden />
        </button>
      </footer>

      {/* Quiet Instagram-style Top Comment Preview (no heavy nested form inside feed card) */}
      {(visibleTopComments.length > 0 || entry.commentsCount > 0) && (
        <div className="mt-2.5 space-y-1.5 border-t border-line/50 pt-2.5">
          {visibleTopComments.slice(0, 2).map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => onOpenComments(entry)}
              className="flex w-full items-baseline gap-1.5 text-left text-[12.5px] leading-snug text-ink-2 hover:text-ink cursor-pointer"
            >
              <span className="font-semibold text-ink shrink-0">
                {c.authorIsAi ? "AIInvest AI" : c.authorName}
              </span>
              <span className="line-clamp-1">{c.content}</span>
            </button>
          ))}
          {entry.commentsCount > visibleTopComments.slice(0, 2).length && (
            <button
              type="button"
              onClick={() => onOpenComments(entry)}
              className="text-[12px] font-medium text-muted hover:text-ink cursor-pointer"
            >
              Xem tất cả {entry.commentsCount} bình luận
            </button>
          )}
        </div>
      )}
    </article>
  )
}
