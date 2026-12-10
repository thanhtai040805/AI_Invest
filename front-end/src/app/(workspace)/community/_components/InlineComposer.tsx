"use client"

import { useEffect, useRef, useState, type FormEvent } from "react"
import { AlertCircle, PenSquare, Quote, Send, X } from "lucide-react"
import { Link } from "@/lib/router"
import {
  communityApi,
  extractApiErrorMessage,
  type ComposerHintItem,
  type MemberPostKindType,
  type PostStanceTag,
  type StreamQuotedArticle,
  type StreamQuotedPost,
} from "@/lib/api"
import { extractMentionedTickers } from "./streamUtils"

const POST_TYPES: Array<{ key: MemberPostKindType; label: string; placeholder: string }> = [
  {
    key: "THESIS",
    label: "Luận điểm",
    placeholder: "Ghi rõ $MÃ, số liệu kiểm chứng (P/E, ROE, tăng trưởng…) và điều kiện làm sai luận điểm…",
  },
  {
    key: "QUESTION",
    label: "Câu hỏi",
    placeholder: "Đặt câu hỏi cụ thể cho $MÃ hoặc ngành bạn đang theo dõi…",
  },
  {
    key: "COUNTER",
    label: "Phản biện",
    placeholder: "Chỉ ra rủi ro, điểm mù BCTC hoặc giả định cần xem lại…",
  },
]

const STANCE_OPTIONS: Array<{ key: PostStanceTag; label: string; dotClass: string; activeClass: string }> = [
  {
    key: "ACCUMULATE",
    label: "Tích sản",
    dotClass: "bg-gain",
    activeClass: "border-gain/55 bg-gain/10 text-gain font-semibold",
  },
  {
    key: "WATCH",
    label: "Theo dõi",
    dotClass: "bg-gold",
    activeClass: "border-gold/55 bg-gold/10 text-gold font-semibold",
  },
  {
    key: "OVERVALUED",
    label: "Định giá cao",
    dotClass: "bg-loss",
    activeClass: "border-loss/55 bg-loss/10 text-loss font-semibold",
  },
]

export interface InlineComposerQuoteTarget {
  article?: StreamQuotedArticle | null
  post?: StreamQuotedPost | null
  suggestedKind?: MemberPostKindType
}

export function InlineComposer({
  isAuthenticated,
  userDisplayName,
  expanded,
  quoteTarget,
  onExpandedChange,
  onClearQuote,
  onPosted,
  onNotify,
}: {
  isAuthenticated: boolean
  userDisplayName?: string | null
  expanded: boolean
  quoteTarget: InlineComposerQuoteTarget | null
  onExpandedChange: (next: boolean) => void
  onClearQuote: () => void
  onPosted: (info: { heldForModeration: boolean }) => void
  onNotify: (msg: string) => void
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const [kindSelection, setKindSelection] = useState<{ quoteKey: string; kind: MemberPostKindType }>({
    quoteKey: "",
    kind: "THESIS",
  })
  const [content, setContent] = useState("")
  const [stanceTag, setStanceTag] = useState<PostStanceTag | null>(null)
  const [allowAiReply, setAllowAiReply] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState("")
  const [hintsState, setHintsState] = useState<{ key: string; items: ComposerHintItem[] }>({
    key: "",
    items: [],
  })

  const quoteKey = quoteTarget?.post?.postId
    ? `post:${quoteTarget.post.postId}`
    : quoteTarget?.article?.docId
      ? `doc:${quoteTarget.article.docId}`
      : "none"
  const activeKind: MemberPostKindType =
    kindSelection.quoteKey === quoteKey
      ? kindSelection.kind
      : (quoteTarget?.suggestedKind ?? (quoteTarget?.post ? "COUNTER" : "THESIS"))
  const setActiveKind = (next: MemberPostKindType) => setKindSelection({ quoteKey, kind: next })

  const mentionedSymbols = extractMentionedTickers(content)
  const effectiveSymbols = Array.from(
    new Set([
      ...mentionedSymbols,
      ...(quoteTarget?.article?.symbol &&
      quoteTarget.article.symbol !== "GENERAL" &&
      quoteTarget.article.symbol !== "MACRO"
        ? [quoteTarget.article.symbol.toUpperCase()]
        : []),
      ...(quoteTarget?.post?.taggedSymbols ?? []),
    ]),
  ).slice(0, 10)

  // Focus textarea smoothly when expanded
  useEffect(() => {
    if (!expanded) return
    const timer = window.setTimeout(() => {
      textareaRef.current?.focus()
    }, 40)
    return () => window.clearTimeout(timer)
  }, [expanded, quoteKey])

  const trimmedContent = content.trim()
  const primaryHintSymbol = effectiveSymbols[0] ?? ""
  const shouldCheckHints = expanded && Boolean(trimmedContent && primaryHintSymbol && /\d/.test(trimmedContent))
  const hintQueryKey = shouldCheckHints ? `${primaryHintSymbol}:${trimmedContent}` : ""
  const hints = hintQueryKey && hintsState.key === hintQueryKey ? hintsState.items : []

  // Debounced 0-token numeric data-hint check against DB financial ratios
  useEffect(() => {
    if (!shouldCheckHints || !hintQueryKey) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      communityApi
        .composerHints(trimmedContent, primaryHintSymbol)
        .then((res) => {
          if (!cancelled) setHintsState({ key: hintQueryKey, items: res.hints ?? [] })
        })
        .catch(() => {
          if (!cancelled) setHintsState({ key: hintQueryKey, items: [] })
        })
    }, 550)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [shouldCheckHints, hintQueryKey, trimmedContent, primaryHintSymbol])

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    const clean = content.trim()
    if (!clean || submitting) return
    if (!isAuthenticated) {
      onNotify("Vui lòng đăng nhập để chia sẻ luận điểm lên Cộng đồng.")
      return
    }
    setSubmitting(true)
    setError("")
    try {
      const res = await communityApi.createPost({
        content: clean,
        taggedSymbols: effectiveSymbols,
        stanceTag,
        kind: activeKind,
        quotedDocId: quoteTarget?.article?.docId ?? null,
        quotedPostId: quoteTarget?.post?.postId ?? null,
        allowAiReply,
      })
      setContent("")
      setStanceTag(null)
      setHintsState({ key: "", items: [] })
      onClearQuote()
      onExpandedChange(false)
      onPosted({ heldForModeration: Boolean(res.heldForModeration) })
    } catch (err) {
      setError(extractApiErrorMessage(err, "Không thể đăng bài viết lúc này."))
    } finally {
      setSubmitting(false)
    }
  }

  if (!expanded) {
    return (
      <div className="pb-5 border-b border-line">
        <button
          type="button"
          onClick={() => onExpandedChange(true)}
          className="w-full flex items-center justify-between gap-3 rounded-[9px] border border-line bg-surface px-4 py-3 text-left transition-colors hover:border-line-strong cursor-pointer"
        >
          <span className="text-[13.5px] text-secondary truncate">
            Bạn đang nhìn thấy cơ hội hay rủi ro nào hôm nay?
          </span>
          <span className="inline-flex items-center gap-1.5 shrink-0 text-[12.5px] font-semibold text-mineral">
            <PenSquare className="w-3.5 h-3.5" aria-hidden />
            <span>Viết bài</span>
          </span>
        </button>
      </div>
    )
  }

  const activeTypeMeta = POST_TYPES.find((t) => t.key === activeKind) ?? POST_TYPES[0]

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="pb-5 border-b border-line space-y-3.5"
      aria-label="Soạn bài viết cộng đồng"
    >
      <div className="rounded-[10px] border border-line-strong bg-surface p-4 space-y-3.5">
        {/* Top bar: 3 post types + close */}
        <div className="flex items-center justify-between gap-2 border-b border-line pb-2.5">
          <div className="flex items-center gap-4" role="tablist" aria-label="Loại bài viết">
            {POST_TYPES.map((t) => {
              const active = activeKind === t.key
              return (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveKind(t.key)}
                  className={`relative pb-1 text-[13px] transition-colors cursor-pointer ${
                    active
                      ? "text-ink font-semibold after:absolute after:inset-x-0 after:-bottom-[11px] after:h-[2px] after:bg-mineral"
                      : "text-secondary hover:text-ink"
                  }`}
                >
                  {t.label}
                </button>
              )
            })}
          </div>
          <div className="flex items-center gap-2">
            {userDisplayName && (
              <span className="hidden sm:inline text-[12px] text-muted truncate max-w-[160px]">
                {userDisplayName}
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                onExpandedChange(false)
                setError("")
              }}
              aria-label="Thu gọn khung viết bài"
              className="inline-flex items-center justify-center w-7 h-7 rounded-[6px] text-muted hover:text-ink hover:bg-soft cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Quoted article or member post reference */}
        {quoteTarget?.article && (
          <div className="flex items-start justify-between gap-3 border-l-2 border-mineral pl-3 py-1 text-[12.5px]">
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-1.5 text-[11.5px] text-muted">
                <Quote className="w-3 h-3 text-mineral shrink-0" aria-hidden />
                <span>Trích dẫn bản tin</span>
                {quoteTarget.article.symbol !== "GENERAL" && quoteTarget.article.symbol !== "MACRO" && (
                  <span className="font-mono font-semibold text-mineral">${quoteTarget.article.symbol}</span>
                )}
              </div>
              <p className="text-ink font-medium leading-snug line-clamp-2">{quoteTarget.article.title}</p>
            </div>
            <button
              type="button"
              onClick={onClearQuote}
              aria-label="Gỡ trích dẫn bản tin"
              className="p-1 text-muted hover:text-ink cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {quoteTarget?.post && (
          <div className="flex items-start justify-between gap-3 border-l-2 border-mineral pl-3 py-1 text-[12.5px]">
            <div className="min-w-0 space-y-0.5">
              <div className="flex items-center gap-1.5 text-[11.5px] text-muted">
                <Quote className="w-3 h-3 text-mineral shrink-0" aria-hidden />
                <span>Phản biện bài viết của</span>
                <strong className="text-ink font-medium">{quoteTarget.post.authorName}</strong>
              </div>
              <p className="text-secondary leading-snug line-clamp-2">{quoteTarget.post.excerpt}</p>
            </div>
            <button
              type="button"
              onClick={onClearQuote}
              aria-label="Gỡ trích dẫn bài viết"
              className="p-1 text-muted hover:text-ink cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Textarea */}
        <textarea
          ref={textareaRef}
          value={content}
          onChange={(e) => setContent(e.target.value)}
          rows={4}
          maxLength={5000}
          placeholder={activeTypeMeta.placeholder}
          className="w-full resize-y min-h-[96px] bg-transparent text-[14px] leading-[1.65] text-ink placeholder:text-muted outline-none"
        />

        {/* Live detected $SYMBOL strip */}
        {effectiveSymbols.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
            <span className="text-muted">Mã gắn thẻ:</span>
            {effectiveSymbols.map((sym) => (
              <span
                key={sym}
                className="font-mono font-semibold text-mineral bg-mineral/10 px-1.5 py-0.5 rounded"
              >
                ${sym}
              </span>
            ))}
          </div>
        )}

        {/* Non-blocking DB numeric verification hint */}
        {hints.length > 0 && (
          <div className="border-l-2 border-gold bg-soft/50 pl-3 pr-2 py-2 space-y-1 text-[12px] text-ink-2">
            {hints.map((h, i) => (
              <p key={`${h.ticker}-${h.metric}-${i}`} className="flex items-start gap-1.5 leading-relaxed">
                <AlertCircle className="w-3.5 h-3.5 text-gold shrink-0 mt-0.5" aria-hidden />
                <span>{h.message}</span>
              </p>
            ))}
          </div>
        )}

        {/* Stance + AI reply toggle + Submit */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-line">
          <div className="flex flex-wrap items-center gap-1.5">
            {STANCE_OPTIONS.map((st) => {
              const active = stanceTag === st.key
              return (
                <button
                  key={st.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setStanceTag(active ? null : st.key)}
                  className={`inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-[12px] transition-colors cursor-pointer ${
                    active
                      ? st.activeClass
                      : "border-line text-secondary hover:border-line-strong hover:text-ink"
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${st.dotClass}`} aria-hidden />
                  <span>{st.label}</span>
                </button>
              )
            })}
          </div>

          <div className="flex items-center gap-3 ml-auto">
            {!isAuthenticated ? (
              <Link
                to="/login?next=/community"
                className="text-[12.5px] font-semibold text-mineral hover:underline"
              >
                Đăng nhập để đăng bài →
              </Link>
            ) : (
              <button
                type="submit"
                disabled={submitting || !content.trim()}
                className="btn-primary-tone inline-flex h-8.5 items-center gap-1.5 rounded-[7px] px-4 text-[12.5px] font-semibold cursor-pointer disabled:opacity-45"
              >
                <Send className="w-3.5 h-3.5" aria-hidden />
                <span>{submitting ? "Đang đăng…" : "Đăng bài"}</span>
              </button>
            )}
          </div>
        </div>

        <label className="flex items-center gap-2 text-[11.5px] text-muted select-none cursor-pointer">
          <input
            type="checkbox"
            checked={allowAiReply}
            onChange={(e) => setAllowAiReply(e.target.checked)}
            className="rounded border-line accent-mineral"
          />
          <span>Cho phép AIInvest Research đối chiếu số liệu BCTC nếu sau 30 phút chưa có phản hồi</span>
        </label>

        {error && (
          <p role="alert" className="text-[12.5px] text-loss">
            {error}
          </p>
        )}
      </div>
    </form>
  )
}
