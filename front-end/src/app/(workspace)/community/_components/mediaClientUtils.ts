/**
 * Pure client utilities for the Instagram / Threads / Facebook-inspired /community stream:
 * - Zero-video image validation & client-side WebP compression (<= 1600px)
 * - Compact IG/FB relative time ("8p", "2g", "Hôm qua", "09/12")
 * - Deterministic muted avatar tones & initials
 * - Multi-reaction catalog & curated investor emojis
 * - Rich text $TICKER tokenizer
 */

import type { PostReactionType } from "@/lib/api"

export const MAX_POST_IMAGES = 4
export const MAX_IMAGE_DIM_PX = 1600
export const MAX_CLIENT_RAW_FILE_BYTES = 12 * 1024 * 1024

export const VIDEO_REJECT_MESSAGE =
  "Hiện hệ thống chỉ hỗ trợ đăng ảnh (JPEG, PNG, WebP) và không hỗ trợ video để giữ máy chủ nhẹ mượt."

export type ClientMediaValidationResult =
  | { ok: true; code?: undefined; message?: undefined }
  | {
      ok: false
      code: "VIDEO_NOT_SUPPORTED" | "UNSUPPORTED_MEDIA_TYPE" | "IMAGE_TOO_LARGE"
      message: string
    }

export function validateClientMediaFile(file: {
  type?: string | null
  name?: string | null
  size?: number | null
}): ClientMediaValidationResult {
  const mime = (file.type || "").toLowerCase().trim()
  const name = (file.name || "").toLowerCase().trim()

  if (
    mime.startsWith("video/") ||
    /\.(mp4|mov|webm|avi|mkv|m4v|3gp|wmv|flv)$/i.test(name)
  ) {
    return { ok: false, code: "VIDEO_NOT_SUPPORTED", message: VIDEO_REJECT_MESSAGE }
  }

  const allowedMime = mime === "image/jpeg" || mime === "image/jpg" || mime === "image/png" || mime === "image/webp"
  const allowedExt = /\.(jpe?g|png|webp)$/i.test(name)
  if (!allowedMime && !(mime === "" && allowedExt)) {
    return {
      ok: false,
      code: "UNSUPPORTED_MEDIA_TYPE",
      message: "Chỉ chấp nhận ảnh định dạng JPEG, PNG hoặc WebP.",
    }
  }

  if (typeof file.size === "number" && file.size > MAX_CLIENT_RAW_FILE_BYTES) {
    return {
      ok: false,
      code: "IMAGE_TOO_LARGE",
      message: "Tệp ảnh quá lớn (tối đa 12 MB trước khi nén). Vui lòng chọn ảnh nhẹ hơn.",
    }
  }

  return { ok: true }
}

/**
 * Resizes and compresses a browser image File/Blob client-side to WebP (<= 1600px longest side)
 * so TradingView screenshots and phone photos upload quickly and stay lightweight in storage.
 */
export async function compressImageToWebpDataUrl(
  file: File | Blob,
): Promise<{ dataUrl: string; width: number; height: number }> {
  const objectUrl = URL.createObjectURL(file)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error("Không thể đọc tệp ảnh này."))
      el.src = objectUrl
    })

    const srcW = img.naturalWidth || img.width || 1
    const srcH = img.naturalHeight || img.height || 1
    const scale = Math.min(1, MAX_IMAGE_DIM_PX / Math.max(srcW, srcH))
    const width = Math.max(1, Math.round(srcW * scale))
    const height = Math.max(1, Math.round(srcH * scale))

    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new Error("Trình duyệt không hỗ trợ xử lý ảnh.")
    ctx.drawImage(img, 0, 0, width, height)

    let dataUrl = canvas.toDataURL("image/webp", 0.84)
    if (!dataUrl.startsWith("data:image/webp")) {
      dataUrl = canvas.toDataURL("image/jpeg", 0.86)
    }
    return { dataUrl, width, height }
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

/**
 * Compact IG / Threads-style relative Vietnamese timestamp:
 * - < 60s -> "Vừa xong"
 * - < 60m -> "8p"
 * - < 24h -> "3g"
 * - 24h..48h -> "Hôm qua"
 * - older -> "09/12"
 */
export function formatSocialTimeVi(iso?: string | null, nowMs = Date.now()): string {
  if (!iso) return ""
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return ""

  const diffSec = Math.floor((nowMs - ts) / 1000)
  if (diffSec < 60) return "Vừa xong"
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin}p`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr}g`
  if (diffHr < 48) return "Hôm qua"

  try {
    const fmt = new Intl.DateTimeFormat("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      day: "2-digit",
      month: "2-digit",
    })
    return fmt.format(new Date(ts))
  } catch {
    return ""
  }
}

export function getInitials(name?: string | null): string {
  const clean = (name || "").trim()
  if (!clean) return "NĐ"
  const parts = clean.split(/\s+/).filter(Boolean)
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0] ?? ""}${parts[parts.length - 1][0] ?? ""}`.toUpperCase()
}

const AVATAR_TONES = [
  "bg-mineral/15 text-mineral border-mineral/25",
  "bg-teal/15 text-teal border-teal/25",
  "bg-gain/15 text-gain border-gain/25",
  "bg-gold/15 text-gold border-gold/25",
  "bg-soft text-ink-2 border-line-strong",
] as const

export function getAvatarToneClass(seed?: string | null): string {
  const s = (seed || "user").trim()
  let hash = 0
  for (let i = 0; i < s.length; i++) {
    hash = (hash * 31 + s.charCodeAt(i)) | 0
  }
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length]
}

export interface ReactionMeta {
  type: PostReactionType
  emoji: string
  label: string
  activeClass: string
}

export const POST_REACTION_LIST: ReactionMeta[] = [
  { type: "LIKE", emoji: "❤️", label: "Thích", activeClass: "text-loss" },
  { type: "INSIGHTFUL", emoji: "💡", label: "Sâu sắc", activeClass: "text-gold" },
  { type: "BULLISH", emoji: "📈", label: "Tích cực", activeClass: "text-gain" },
  { type: "SKEPTICAL", emoji: "⚠️", label: "Thận trọng", activeClass: "text-warning" },
  { type: "FIRE", emoji: "🔥", label: "Đồng tình", activeClass: "text-mineral" },
]

export const POST_REACTION_MAP: Record<PostReactionType, ReactionMeta> = Object.fromEntries(
  POST_REACTION_LIST.map((r) => [r.type, r]),
) as Record<PostReactionType, ReactionMeta>

export interface RichTextSegment {
  kind: "text" | "ticker"
  value: string
  symbol?: string
}

/** Splits paragraph text so $SYMBOL mentions become interactive links cleanly without regex HTML injection. */
export function tokenizeRichText(text: string): RichTextSegment[] {
  const segments: RichTextSegment[] = []
  const re = /\$([A-Za-z0-9]{2,6})\b/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = re.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: "text", value: text.slice(lastIndex, match.index) })
    }
    const sym = match[1].toUpperCase()
    segments.push({ kind: "ticker", value: `$${sym}`, symbol: sym })
    lastIndex = match.index + match[0].length
  }
  if (lastIndex < text.length) {
    segments.push({ kind: "text", value: text.slice(lastIndex) })
  }
  return segments
}

export function isPollExpired(
  poll: { isExpired?: boolean; endsAt?: string | null },
  nowMs = Date.now(),
): boolean {
  if (poll.isExpired) return true
  if (!poll.endsAt) return false
  const endsMs = Date.parse(poll.endsAt)
  return Number.isFinite(endsMs) && endsMs <= nowMs
}

export function formatPollRemainingVi(endsAt?: string | null, expired?: boolean): string {
  if (expired) return "Đã kết thúc"
  if (!endsAt) return "Đang mở"
  const diffMs = Date.parse(endsAt) - Date.now()
  if (!Number.isFinite(diffMs) || diffMs <= 0) return "Đã kết thúc"
  const hours = Math.ceil(diffMs / (60 * 60 * 1000))
  if (hours < 24) return `Còn ${hours} giờ`
  const days = Math.ceil(hours / 24)
  return `Còn ${days} ngày`
}
