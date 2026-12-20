"use client"

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
} from "react"
import {
  AlertCircle,
  BarChart3,
  ImagePlus,
  Loader2,
  Newspaper,
  Plus,
  Search,
  ShieldCheck,
  Smile,
  Tag,
  X,
} from "lucide-react"
import { arenaApi, type VerifiedPositionSnapshot } from "@/lib/api/arena"
import {
  communityApi,
  extractApiErrorMessage,
  resolveCommunityMediaUrl,
  type ComposerHintItem,
  type PostImageAttachment,
  type PostStanceTag,
  type StreamPostEntry,
  type StreamQuotedArticle,
  type StreamQuotedPost,
  type SymbolSearchItem,
  type WireItemDto,
} from "@/lib/api"
import { EmojiPickerPopover } from "./EmojiPickerPopover"
import { UserAvatar } from "./UserAvatar"
import {
  MAX_POST_IMAGES,
  compressImageToWebpDataUrl,
  validateClientMediaFile,
} from "./mediaClientUtils"
import { extractMentionedTickers } from "./streamUtils"

export type ComposerQuoteTarget =
  | { type: "article"; article: StreamQuotedArticle }
  | { type: "post"; post: StreamQuotedPost }

export type ComposerInitialMode = "text" | "photo" | "poll" | "quote"

const STANCE_OPTIONS: Array<{ id: PostStanceTag; label: string; dotClass: string }> = [
  { id: "ACCUMULATE", label: "Tích sản", dotClass: "bg-gain" },
  { id: "WATCH", label: "Theo dõi", dotClass: "bg-gold" },
  { id: "OVERVALUED", label: "Định giá cao", dotClass: "bg-loss" },
]

export function CreatePostModal({
  open,
  initialMode = "text",
  authorName,
  authorId,
  initialQuote,
  editingPost,
  onClose,
  onSubmitted,
}: {
  open: boolean
  initialMode?: ComposerInitialMode
  authorName: string
  authorId?: string | null
  initialQuote?: ComposerQuoteTarget | null
  editingPost?: StreamPostEntry | null
  onClose: () => void
  onSubmitted: (result: {
    mode: "create" | "edit"
    postId: string
    held?: boolean
    updatedContent?: string
    updatedTaggedSymbols?: string[]
    updatedStance?: PostStanceTag | null
    updatedStatus?: string
    updatedImages?: PostImageAttachment[]
    editedAt?: string
  }) => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const uploadingCountRef = useRef(0)
  const backdropPressRef = useRef(false)
  const titleId = useId()

  const isEdit = Boolean(editingPost)

  const [content, setContent] = useState(() => (editingPost ? editingPost.content : ""))
  const [stance, setStance] = useState<PostStanceTag | null>(() =>
    editingPost ? editingPost.stanceTag ?? null : null,
  )
  const [images, setImages] = useState<PostImageAttachment[]>(() =>
    editingPost ? editingPost.images ?? [] : [],
  )
  const [uploadingCount, setUploadingCount] = useState(0)
  const [quote, setQuote] = useState<ComposerQuoteTarget | null>(() =>
    editingPost ? null : initialQuote ?? null,
  )

  // Optional tool panels
  const [showPoll, setShowPoll] = useState(() => !editingPost && initialMode === "poll")
  const [attachVerifiedPosition, setAttachVerifiedPosition] = useState(false)
  const [verifiedPreview, setVerifiedPreview] = useState<{
    symbol: string
    data: VerifiedPositionSnapshot | null
  } | null>(null)
  const [pollOptions, setPollOptions] = useState<string[]>(["", ""])
  const [pollDays, setPollDays] = useState<number>(3)
  const [showQuotePicker, setShowQuotePicker] = useState(
    () => !editingPost && initialMode === "quote" && !initialQuote,
  )
  const [quoteSearch, setQuoteSearch] = useState("")
  const [wireState, setWireState] = useState<{ q: string; items: WireItemDto[]; loaded: boolean }>({
    q: "",
    items: [],
    loaded: false,
  })
  const [showEmoji, setShowEmoji] = useState(false)
  const [showStanceMenu, setShowStanceMenu] = useState(false)
  const [dragActive, setDragActive] = useState(false)

  // Live $SYMBOL autocomplete state
  const [tickerQuery, setTickerQuery] = useState<{ token: string; start: number; end: number } | null>(null)
  const [symResult, setSymResult] = useState<{ token: string; items: SymbolSearchItem[] }>({
    token: "",
    items: [],
  })
  const [activeSymIdx, setActiveSymIdx] = useState(0)

  // Live non-blocking DB numeric verification hints
  const [hintState, setHintState] = useState<{ text: string; hints: ComposerHintItem[] }>({
    text: "",
    hints: [],
  })
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState("")

  const symbolMatches = useMemo(
    () => (tickerQuery && symResult.token === tickerQuery.token ? symResult.items : []),
    [tickerQuery, symResult],
  )
  const cleanQuoteSearch = quoteSearch.trim()
  const quoteWireItems = wireState.loaded && wireState.q === cleanQuoteSearch ? wireState.items : []
  const loadingWire = showQuotePicker && (!wireState.loaded || wireState.q !== cleanQuoteSearch)
  const trimmedContent = content.trim()
  const hints =
    trimmedContent.length >= 10 && /\d/.test(trimmedContent) && hintState.text === trimmedContent
      ? hintState.hints
      : []

  // Open / close native <dialog> without synchronous setState
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open) {
      if (!dialog.open) dialog.showModal()
      const timer = window.setTimeout(() => {
        if (initialMode === "photo" && !editingPost) {
          fileInputRef.current?.click()
        } else {
          textareaRef.current?.focus()
        }
      }, 40)
      return () => {
        window.clearTimeout(timer)
        if (dialog.open) dialog.close()
      }
    }
    if (dialog.open) dialog.close()
  }, [open, editingPost, initialMode])

  // Auto-grow textarea cleanly
  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 108), 320)}px`
  }, [content, open])

  // Query live $SYMBOL suggestions when typing `$...`
  useEffect(() => {
    if (!open || !tickerQuery) return
    const tok = tickerQuery.token
    let cancelled = false
    const timer = window.setTimeout(() => {
      communityApi
        .searchSymbols(tok, 6)
        .then((res) => {
          if (!cancelled) {
            setSymResult({ token: tok, items: res.symbols ?? [] })
            setActiveSymIdx(0)
          }
        })
        .catch(() => {
          if (!cancelled) setSymResult({ token: tok, items: [] })
        })
    }, 140)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [open, tickerQuery])

  // Load material news when News Quote Picker is open
  useEffect(() => {
    if (!open || !showQuotePicker) return
    let cancelled = false
    const q = cleanQuoteSearch
    const timer = window.setTimeout(() => {
      communityApi
        .wire({ filter: "material", q: q || undefined, limit: 8 })
        .then((res) => {
          if (!cancelled) setWireState({ q, items: res.items ?? [], loaded: true })
        })
        .catch(() => {
          if (!cancelled) setWireState({ q, items: [], loaded: true })
        })
    }, 200)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [open, showQuotePicker, cleanQuoteSearch])

  // Non-blocking DB numeric verification hint while drafting
  const detectedTickers = useMemo(() => extractMentionedTickers(content), [content])
  useEffect(() => {
    if (!open || trimmedContent.length < 10 || !/\d/.test(trimmedContent)) return
    let cancelled = false
    const snapshotText = trimmedContent
    const timer = window.setTimeout(() => {
      const sym =
        detectedTickers[0] ||
        (quote?.type === "article" &&
        quote.article.symbol !== "GENERAL" &&
        quote.article.symbol !== "MACRO"
          ? quote.article.symbol
          : undefined)
      communityApi
        .composerHints(snapshotText, sym)
        .then((res) => {
          if (!cancelled) setHintState({ text: snapshotText, hints: res.hints ?? [] })
        })
        .catch(() => {
          if (!cancelled) setHintState({ text: snapshotText, hints: [] })
        })
    }, 520)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [open, trimmedContent, detectedTickers, quote])

  const detectTickerAtCursor = (val: string, caret: number) => {
    const before = val.slice(0, caret)
    const m = before.match(/(?:^|\s)\$([A-Za-z0-9]{0,6})$/)
    if (!m) {
      setTickerQuery(null)
      return
    }
    const token = m[1]
    const dollarPos = caret - token.length - 1
    setTickerQuery({ token, start: dollarPos, end: caret })
  }

  const insertSymbolMatch = (sym: string) => {
    if (!tickerQuery) return
    const next = `${content.slice(0, tickerQuery.start)}$${sym} ${content.slice(tickerQuery.end)}`
    setContent(next)
    setTickerQuery(null)
    const nextCaret = tickerQuery.start + sym.length + 2
    window.requestAnimationFrame(() => {
      textareaRef.current?.focus()
      textareaRef.current?.setSelectionRange(nextCaret, nextCaret)
    })
  }

  const insertEmoji = (emoji: string) => {
    const el = textareaRef.current
    const start = el?.selectionStart ?? content.length
    const end = el?.selectionEnd ?? content.length
    const next = `${content.slice(0, start)}${emoji}${content.slice(end)}`
    setContent(next)
    setShowEmoji(false)
    window.requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(start + emoji.length, start + emoji.length)
    })
  }

  const processImageFiles = async (files: FileList | File[]) => {
    const arr = Array.from(files)
    if (arr.length === 0) return

    setError("")
    const remaining = MAX_POST_IMAGES - images.length - uploadingCountRef.current
    if (remaining <= 0) {
      setError(`Mỗi bài viết tối đa ${MAX_POST_IMAGES} ảnh.`)
      return
    }

    const validFiles: File[] = []
    for (const file of arr) {
      const check = validateClientMediaFile(file)
      if (!check.ok) {
        setError(check.message ?? "Tệp không hợp lệ.")
        continue
      }
      if (validFiles.length < remaining) {
        validFiles.push(file)
      }
    }
    if (validFiles.length === 0) return

    uploadingCountRef.current += validFiles.length
    setUploadingCount(uploadingCountRef.current)
    try {
      for (const file of validFiles) {
        const compressed = await compressImageToWebpDataUrl(file)
        const uploaded = await communityApi.uploadMedia(
          compressed.dataUrl,
          compressed.width,
          compressed.height,
        )
        setImages((prev) =>
          [
            ...prev,
            {
              key: uploaded.key,
              url: uploaded.url,
              width: uploaded.width,
              height: uploaded.height,
              alt: null,
            },
          ].slice(0, MAX_POST_IMAGES),
        )
      }
    } catch (err) {
      setError(extractApiErrorMessage(err, "Không thể tải ảnh lên. Vui lòng thử lại."))
    } finally {
      uploadingCountRef.current = Math.max(0, uploadingCountRef.current - validFiles.length)
      setUploadingCount(uploadingCountRef.current)
    }
  }

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items
    if (!items) return
    const pastedFiles: File[] = []
    for (const item of Array.from(items)) {
      if (item.kind === "file") {
        const f = item.getAsFile()
        if (f) pastedFiles.push(f)
      }
    }
    if (pastedFiles.length > 0) {
      e.preventDefault()
      void processImageFiles(pastedFiles)
    }
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragActive(false)
    if (e.dataTransfer?.files?.length) {
      void processImageFiles(e.dataTransfer.files)
    }
  }

  const cleanPollOptions = useMemo(
    () => Array.from(new Set(pollOptions.map((o) => o.trim()).filter(Boolean))),
    [pollOptions],
  )

  const canSubmit =
    !submitting &&
    uploadingCount === 0 &&
    (content.trim().length > 0 || images.length > 0) &&
    (!showPoll || cleanPollOptions.length >= 2)

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!canSubmit) return
    setSubmitting(true)
    setError("")
    try {
      if (isEdit && editingPost) {
        const res = await communityApi.updatePost(editingPost.id, {
          content: content.trim(),
          stanceTag: stance,
          images,
        })
        onSubmitted({
          mode: "edit",
          postId: editingPost.id,
          updatedContent: res.post.content,
          updatedTaggedSymbols: res.post.taggedSymbols,
          updatedStance: res.post.stanceTag,
          updatedStatus: res.post.status,
          updatedImages: res.post.images,
          editedAt: res.post.editedAt,
        })
        onClose()
      } else {
        const quoteSym =
          quote?.type === "article" &&
          quote.article.symbol !== "GENERAL" &&
          quote.article.symbol !== "MACRO"
            ? [quote.article.symbol]
            : quote?.type === "post"
              ? quote.post.taggedSymbols.slice(0, 2)
              : []
        const taggedSymbols = Array.from(new Set([...detectedTickers, ...quoteSym]))
        const res = await communityApi.createPost({
          content: content.trim(),
          taggedSymbols,
          stanceTag: stance,
          kind: quote?.type === "post" ? "COUNTER" : "THESIS",
          quotedDocId: quote?.type === "article" ? quote.article.docId : null,
          quotedPostId: quote?.type === "post" ? quote.post.postId : null,
          allowAiReply: false,
          images,
          poll: showPoll ? { options: cleanPollOptions, durationDays: pollDays } : null,
          attachVerifiedPosition: attachVerifiedPosition && Boolean(verifiedPreview?.data),
        })
        onSubmitted({
          mode: "create",
          postId: res.id,
          held: res.heldForModeration,
        })
        onClose()
      }
    } catch (err) {
      setError(extractApiErrorMessage(err, "Không thể lưu bài viết. Vui lòng thử lại."))
    } finally {
      setSubmitting(false)
    }
  }

  const mentionedPrimarySymbol = useMemo(() => {
    const syms = extractMentionedTickers(content)
    return syms[0] ?? null
  }, [content])

  useEffect(() => {
    if (!open || isEdit || !mentionedPrimarySymbol) {
      setVerifiedPreview(null)
      setAttachVerifiedPosition(false)
      return
    }
    let cancelled = false
    const timer = window.setTimeout(() => {
      arenaApi
        .verifiedPosition(mentionedPrimarySymbol)
        .then((res) => {
          if (cancelled) return
          setVerifiedPreview({
            symbol: mentionedPrimarySymbol,
            data: res.verifiedPosition ?? null,
          })
          if (!res.verifiedPosition) setAttachVerifiedPosition(false)
        })
        .catch(() => {
          if (!cancelled) setVerifiedPreview(null)
        })
    }, 260)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [open, isEdit, mentionedPrimarySymbol])

  const isCompactText = content.length < 120 && images.length === 0 && !showPoll

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault()
        if (symbolMatches.length > 0 || showEmoji || showStanceMenu) {
          setTickerQuery(null)
          setShowEmoji(false)
          setShowStanceMenu(false)
          return
        }
        onClose()
      }}
      onClose={onClose}
      onPointerDown={(e) => {
        const dialog = dialogRef.current
        if (!dialog || e.target !== dialog) {
          backdropPressRef.current = false
          return
        }
        const rect = dialog.getBoundingClientRect()
        backdropPressRef.current =
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
      }}
      onClick={(e) => {
        const dialog = dialogRef.current
        if (!dialog || !backdropPressRef.current || e.target !== dialog) {
          backdropPressRef.current = false
          return
        }
        backdropPressRef.current = false
        const rect = dialog.getBoundingClientRect()
        if (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        ) {
          onClose()
        }
      }}
      className="fixed inset-0 m-auto w-[min(660px,calc(100vw-24px))] max-h-[90dvh] overflow-visible rounded-2xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-black/60 backdrop:backdrop-blur-[2px]"
    >
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDragActive(true)
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
        className={`flex max-h-[90dvh] flex-col rounded-2xl transition-colors ${
          dragActive ? "ring-2 ring-mineral bg-mineral/5" : ""
        }`}
      >
        {/* Header */}
        <header className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h2 id={titleId} className="text-[15.5px] font-semibold text-ink">
            {isEdit ? "Chỉnh sửa bài viết" : "Tạo bài viết mới"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-secondary hover:bg-soft hover:text-ink cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </header>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          {/* Scrollable Body */}
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-3.5">
            {/* Author Row */}
            <div className="flex items-center gap-3">
              <UserAvatar name={authorName} seed={authorId ?? authorName} size="lg" />
              <div className="min-w-0">
                <div className="text-[14px] font-semibold text-ink truncate">{authorName}</div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11.5px] text-secondary">
                  <span className="rounded-full bg-soft px-2 py-0.5">Công khai · Cộng đồng</span>
                  {stance && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-soft px-2 py-0.5 text-ink-2">
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          STANCE_OPTIONS.find((s) => s.id === stance)?.dotClass
                        }`}
                      />
                      {STANCE_OPTIONS.find((s) => s.id === stance)?.label}
                      <button
                        type="button"
                        onClick={() => setStance(null)}
                        aria-label="Bỏ nhãn góc nhìn"
                        className="ml-0.5 text-muted hover:text-ink cursor-pointer"
                      >
                        <X className="h-3 w-3" aria-hidden />
                      </button>
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Airy Textarea + Live $SYMBOL Autocomplete */}
            <div className="relative">
              <textarea
                ref={textareaRef}
                value={content}
                onChange={(e) => {
                  const val = e.target.value
                  setContent(val)
                  detectTickerAtCursor(val, e.target.selectionStart ?? val.length)
                }}
                onKeyDown={(e) => {
                  if (symbolMatches.length > 0) {
                    if (e.key === "ArrowDown") {
                      e.preventDefault()
                      setActiveSymIdx((i) => (i + 1) % symbolMatches.length)
                      return
                    }
                    if (e.key === "ArrowUp") {
                      e.preventDefault()
                      setActiveSymIdx((i) => (i - 1 + symbolMatches.length) % symbolMatches.length)
                      return
                    }
                    if (e.key === "Enter" || e.key === "Tab") {
                      e.preventDefault()
                      insertSymbolMatch(symbolMatches[activeSymIdx].symbol)
                      return
                    }
                    if (e.key === "Escape") {
                      e.preventDefault()
                      e.stopPropagation()
                      setTickerQuery(null)
                      return
                    }
                  }
                }}
                onPaste={handlePaste}
                maxLength={2000}
                placeholder="Bạn đang nghĩ gì về thị trường? Gõ $TCB để gắn mã cổ phiếu hoặc dán ảnh biểu đồ (Ctrl+V)…"
                className={`w-full resize-none bg-transparent text-ink placeholder:text-muted focus:outline-none leading-[1.6] ${
                  isCompactText ? "text-[16.5px]" : "text-[14.5px]"
                }`}
              />

              {/* Live $SYMBOL Popover (in-flow so overflow-y-auto never clips it) */}
              {symbolMatches.length > 0 && (
                <div
                  role="listbox"
                  aria-label="Gợi ý mã cổ phiếu"
                  className="mt-2 w-full max-w-[360px] overflow-hidden rounded-xl border border-line bg-surface shadow-lg"
                >
                  {symbolMatches.map((item, idx) => (
                    <button
                      key={item.symbol}
                      type="button"
                      role="option"
                      aria-selected={idx === activeSymIdx}
                      onMouseDown={(e) => {
                        e.preventDefault()
                        insertSymbolMatch(item.symbol)
                      }}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[12.5px] cursor-pointer ${
                        idx === activeSymIdx ? "bg-soft text-ink" : "hover:bg-soft/60 text-ink-2"
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="font-mono font-semibold text-mineral">${item.symbol}</span>
                        <span className="truncate text-secondary">{item.name}</span>
                      </span>
                      {item.exchange && (
                        <span className="font-mono text-[10.5px] text-muted shrink-0">
                          {item.exchange}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Live non-blocking DB numeric verification hint */}
            {hints.length > 0 && (
              <div
                role="status"
                className="rounded-xl border border-gold/40 bg-soft/60 px-3.5 py-2.5 text-[12.5px] space-y-1"
              >
                <div className="flex items-center gap-1.5 font-medium text-ink">
                  <AlertCircle className="h-3.5 w-3.5 text-gold shrink-0" aria-hidden />
                  <span>Gợi ý đối chiếu nhanh từ dữ liệu hệ thống (không chặn đăng)</span>
                </div>
                {hints.slice(0, 2).map((h, i) => (
                  <p key={`${h.ticker}-${h.metric}-${i}`} className="text-ink-2 leading-relaxed">
                    {h.message}
                  </p>
                ))}
              </div>
            )}

            {/* Uploaded Photos Preview Grid */}
            {(images.length > 0 || uploadingCount > 0) && (
              <div className="grid grid-cols-2 gap-2">
                {images.map((img, idx) => (
                  <div
                    key={img.key}
                    className="group relative aspect-[16/10] overflow-hidden rounded-xl border border-line bg-soft/40"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={resolveCommunityMediaUrl(img.url)}
                      alt={`Ảnh xem trước ${idx + 1}`}
                      className="h-full w-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => setImages((prev) => prev.filter((_, i) => i !== idx))}
                      aria-label={`Xóa ảnh ${idx + 1}`}
                      className="absolute right-2 top-2 inline-flex h-7 w-7 items-center justify-center rounded-full bg-black/65 text-white hover:bg-black/85 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </div>
                ))}
                {uploadingCount > 0 && (
                  <div className="flex aspect-[16/10] items-center justify-center gap-2 rounded-xl border border-dashed border-line-strong bg-soft/40 text-[12px] text-secondary">
                    <Loader2 className="h-4 w-4 animate-spin text-mineral" aria-hidden />
                    <span>Đang tải ảnh…</span>
                  </div>
                )}
              </div>
            )}

            {/* Interactive Poll Builder */}
            {showPoll && !isEdit && (
              <div className="rounded-xl border border-line bg-soft/35 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[12.5px] font-semibold text-ink">Tạo bình chọn</span>
                  <button
                    type="button"
                    onClick={() => setShowPoll(false)}
                    className="text-[12px] text-muted hover:text-ink cursor-pointer"
                  >
                    Gỡ bỏ
                  </button>
                </div>
                <div className="space-y-2">
                  {pollOptions.map((opt, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={opt}
                        maxLength={80}
                        onChange={(e) =>
                          setPollOptions((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                        }
                        placeholder={`Lựa chọn ${idx + 1}${idx < 2 ? " *" : " (tùy chọn)"}`}
                        className="h-9 flex-1 rounded-lg border border-line bg-surface px-3 text-[13px] text-ink placeholder:text-muted focus:border-mineral focus:outline-none"
                      />
                      {pollOptions.length > 2 && (
                        <button
                          type="button"
                          onClick={() => setPollOptions((prev) => prev.filter((_, i) => i !== idx))}
                          aria-label={`Xóa lựa chọn ${idx + 1}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-soft hover:text-ink cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {pollOptions.length < 4 ? (
                    <button
                      type="button"
                      onClick={() => setPollOptions((prev) => [...prev, ""])}
                      className="inline-flex items-center gap-1 text-[12px] font-medium text-mineral hover:underline cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" aria-hidden />
                      <span>Thêm lựa chọn</span>
                    </button>
                  ) : (
                    <span className="text-[11.5px] text-muted">Tối đa 4 lựa chọn</span>
                  )}

                  <div className="flex items-center gap-1.5 text-[12px]">
                    <span className="text-muted">Thời hạn:</span>
                    {[1, 3, 7].map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setPollDays(d)}
                        className={`rounded-md px-2 py-0.5 cursor-pointer ${
                          pollDays === d
                            ? "bg-mineral/15 font-medium text-mineral"
                            : "text-secondary hover:bg-soft"
                        }`}
                      >
                        {d} ngày
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Quoted Article or Post Preview */}
            {quote && !isEdit && (
              <div className="flex items-start justify-between gap-3 rounded-xl border border-line bg-soft/45 px-3.5 py-2.5 text-[12.5px]">
                <div className="min-w-0 space-y-0.5">
                  <div className="text-[11px] font-medium text-mineral">
                    {quote.type === "article"
                      ? `Trích dẫn tin · ${
                          quote.article.symbol === "GENERAL" || quote.article.symbol === "MACRO"
                            ? "Vĩ mô"
                            : `$${quote.article.symbol}`
                        }`
                      : `Trích dẫn bài viết của ${quote.post.authorName}`}
                  </div>
                  <p className="line-clamp-2 text-ink-2">
                    {quote.type === "article" ? quote.article.title : quote.post.excerpt}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setQuote(null)}
                  aria-label="Bỏ trích dẫn"
                  className="rounded-full p-1 text-muted hover:bg-soft hover:text-ink cursor-pointer shrink-0"
                >
                  <X className="h-3.5 w-3.5" aria-hidden />
                </button>
              </div>
            )}

            {/* Inline News Quote Picker */}
            {showQuotePicker && !isEdit && !quote && (
              <div className="rounded-xl border border-line bg-soft/35 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                    <input
                      type="text"
                      value={quoteSearch}
                      maxLength={80}
                      onChange={(e) => setQuoteSearch(e.target.value)}
                      placeholder="Tìm tin thị trường để trích dẫn (vd: PNJ, lãi suất…)"
                      className="h-8 w-full rounded-lg border border-line bg-surface pl-8 pr-3 text-[12.5px] text-ink placeholder:text-muted focus:border-mineral focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowQuotePicker(false)}
                    className="text-[12px] text-muted hover:text-ink cursor-pointer"
                  >
                    Đóng
                  </button>
                </div>
                <div className="max-h-[168px] overflow-y-auto divide-y divide-line/60">
                  {loadingWire ? (
                    <div className="py-4 text-center text-[12px] text-muted">Đang tải tin nổi bật…</div>
                  ) : quoteWireItems.length === 0 ? (
                    <div className="py-4 text-center text-[12px] text-muted">Không tìm thấy tin phù hợp.</div>
                  ) : (
                    quoteWireItems.map((item) => (
                      <button
                        key={item.docId}
                        type="button"
                        onClick={() => {
                          setQuote({
                            type: "article",
                            article: {
                              docId: item.docId,
                              symbol: item.symbol,
                              title: item.title,
                              source: item.source,
                              publishedAt: item.publishedAt,
                            },
                          })
                          setShowQuotePicker(false)
                        }}
                        className="flex w-full items-start gap-2 py-2 text-left text-[12.5px] hover:bg-soft/70 px-1.5 rounded cursor-pointer"
                      >
                        <span className="font-mono text-[11px] font-semibold text-mineral shrink-0 pt-0.5">
                          {item.symbol === "GENERAL" || item.symbol === "MACRO"
                            ? "VĨ MÔ"
                            : `$${item.symbol}`}
                        </span>
                        <span className="line-clamp-2 text-ink-2">{item.title}</span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}

            {!isEdit && verifiedPreview?.data && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal/30 bg-teal/[0.06] px-3 py-2 text-[12px]">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={attachVerifiedPosition}
                    onChange={(e) => setAttachVerifiedPosition(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-teal"
                  />
                  <ShieldCheck className="h-4 w-4 text-teal shrink-0" aria-hidden="true" />
                  <span className="font-medium text-ink">
                    Đính kèm thẻ vị thế xác thực{" "}
                    <span className="font-mono font-bold">${verifiedPreview.data.symbol}</span>
                  </span>
                </label>
                <span className="font-mono tnum text-[11.5px] text-secondary">
                  {verifiedPreview.data.status === "HOLDING" ? "Đang giữ" : "Đã chốt"} ·{" "}
                  <strong className={verifiedPreview.data.pnlPct >= 0 ? "text-gain" : "text-loss"}>
                    {verifiedPreview.data.pnlPct >= 0 ? "+" : ""}
                    {verifiedPreview.data.pnlPct.toFixed(2).replace(".", ",")}%
                  </strong>
                </span>
              </div>
            )}

            {error && (
              <p role="alert" className="rounded-lg border border-loss/40 bg-loss/10 px-3 py-2 text-[12.5px] text-loss">
                {error}
              </p>
            )}
          </div>

          {/* Sticky Bottom FB-style Action Bar */}
          <footer className="relative border-t border-line px-4 py-3 flex flex-wrap items-center justify-between gap-2 bg-surface rounded-b-2xl">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files) void processImageFiles(e.target.files)
                e.target.value = ""
              }}
            />

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={images.length >= MAX_POST_IMAGES}
                onClick={() => fileInputRef.current?.click()}
                title={`Thêm ảnh biểu đồ (tối đa ${MAX_POST_IMAGES} ảnh, không hỗ trợ video)`}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] text-secondary hover:bg-soft hover:text-ink disabled:opacity-40 cursor-pointer"
              >
                <ImagePlus className="h-4 w-4 text-gain" aria-hidden />
                <span className="hidden sm:inline">Ảnh</span>
              </button>

              {!isEdit && (
                <button
                  type="button"
                  onClick={() => setShowPoll((v) => !v)}
                  title="Tạo bình chọn"
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] cursor-pointer ${
                    showPoll ? "bg-mineral/15 text-mineral font-medium" : "text-secondary hover:bg-soft hover:text-ink"
                  }`}
                >
                  <BarChart3 className="h-4 w-4" aria-hidden />
                  <span className="hidden sm:inline">Bình chọn</span>
                </button>
              )}

              {!isEdit && (
                <button
                  type="button"
                  onClick={() => setShowQuotePicker((v) => !v)}
                  title="Trích dẫn tin thị trường"
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12.5px] cursor-pointer ${
                    showQuotePicker || quote
                      ? "bg-mineral/15 text-mineral font-medium"
                      : "text-secondary hover:bg-soft hover:text-ink"
                  }`}
                >
                  <Newspaper className="h-4 w-4" aria-hidden />
                  <span className="hidden sm:inline">Trích tin</span>
                </button>
              )}

              {/* Quick $SYMBOL trigger */}
              <button
                type="button"
                onClick={() => {
                  const el = textareaRef.current
                  const start = el?.selectionStart ?? content.length
                  const end = el?.selectionEnd ?? content.length
                  const prefix = start > 0 && !/\s/.test(content[start - 1]) ? " $" : "$"
                  const next = `${content.slice(0, start)}${prefix}${content.slice(end)}`
                  const caret = start + prefix.length
                  setContent(next)
                  detectTickerAtCursor(next, caret)
                  window.requestAnimationFrame(() => {
                    el?.focus()
                    el?.setSelectionRange(caret, caret)
                  })
                }}
                title="Gắn nhanh mã cổ phiếu ($MÃ)"
                className="inline-flex h-8 items-center justify-center rounded-lg px-2 font-mono text-[13px] font-semibold text-mineral hover:bg-soft cursor-pointer"
              >
                $
              </button>

              {/* Categorized Emoji Picker (sm:relative keeps mobile popover anchored inside modal footer) */}
              <div className="sm:relative">
                <button
                  type="button"
                  onClick={() => {
                    setShowEmoji((v) => !v)
                    setShowStanceMenu(false)
                  }}
                  aria-label="Chèn biểu cảm"
                  title="Chèn biểu cảm"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-secondary hover:bg-soft hover:text-ink cursor-pointer"
                >
                  <Smile className="h-4 w-4" aria-hidden />
                </button>
                {showEmoji && <EmojiPickerPopover align="left" onSelect={insertEmoji} />}
              </div>

              {/* Optional Stance popover */}
              <div className="sm:relative">
                <button
                  type="button"
                  onClick={() => {
                    setShowStanceMenu((v) => !v)
                    setShowEmoji(false)
                  }}
                  aria-label="Gắn góc nhìn đầu tư (tùy chọn)"
                  title="Gắn góc nhìn (tùy chọn)"
                  className={`inline-flex h-8 w-8 items-center justify-center rounded-lg cursor-pointer ${
                    stance ? "bg-soft text-mineral" : "text-secondary hover:bg-soft hover:text-ink"
                  }`}
                >
                  <Tag className="h-4 w-4" aria-hidden />
                </button>
                {showStanceMenu && (
                  <div className="absolute bottom-full left-0 z-30 mb-2 w-44 rounded-xl border border-line bg-surface p-1.5 shadow-xl space-y-0.5">
                    <div className="px-2 py-1 text-[11px] font-medium text-muted">
                      Góc nhìn (tùy chọn)
                    </div>
                    {STANCE_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setStance((cur) => (cur === opt.id ? null : opt.id))
                          setShowStanceMenu(false)
                        }}
                        className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12.5px] cursor-pointer ${
                          stance === opt.id ? "bg-soft font-medium text-ink" : "text-ink-2 hover:bg-soft/70"
                        }`}
                      >
                        <span className={`h-2 w-2 rounded-full ${opt.dotClass}`} />
                        <span>{opt.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              {content.length > 1500 && (
                <span className="font-mono tnum text-[11px] text-muted">
                  {content.length}/2000
                </span>
              )}
              <button
                type="submit"
                disabled={!canSubmit}
                className="inline-flex h-9 items-center justify-center rounded-full bg-mineral px-5 text-[13px] font-semibold text-white transition-transform hover:opacity-95 active:scale-[0.97] disabled:opacity-45 cursor-pointer"
              >
                {submitting ? "Đang lưu…" : isEdit ? "Lưu thay đổi" : "Đăng bài"}
              </button>
            </div>
          </footer>
        </form>
      </div>
    </dialog>
  )
}
