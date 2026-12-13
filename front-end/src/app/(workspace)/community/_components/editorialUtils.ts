/**
 * Pure editorial text & media sanitization utilities for the /community news desk.
 * Removes scraped portal chrome (CafeF / VnEconomy header menus, site footer
 * addresses, inline author/date byline stamps, repeated title prefixes, duplicate
 * lead sentences/paragraphs) and filters generic publisher placeholder logos.
 */

const SCRAPED_NAV_PATTERNS: RegExp[] = [
  /Bảng giá điện tử\s+Danh mục đầu tư\s+Watchlist\s+Thoát\s+Đổi mật khẩu\s*(?:MỚI NHẤT!)?/gi,
  /Đăng nhập\s+Đăng ký\s+MỚI NHẤT!?/gi,
  /(?:^|\s)MỚI NHẤT!\s*/g,
  /Các tập tin đính kèm\s+\d{6,8}\s*[-–].*$/i,
  /Địa chỉ:\s*Tầng\s*21\s*Tòa nhà Center Building.*$/i,
  /Chịu trách nhiệm nội dung:.*$/i,
  /Giấy phép thiết lập trang thông tin điện tử tổng hợp.*$/i,
  /©\s*Copyright\s*\d{4}.*$/i,
  /Xem thêm(?:\s+tin\s+tức)?\s*[:»>]\s*$/gi,
]

const CAFEF_INLINE_BYLINE_PATTERN =
  /(?:^|(?<=[.!?]\s))(?:Theo\s+)?[\p{L}\s&-]{2,36}\s*\|\s*\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\s*[-–]\s*\d{1,2}:\d{2}\s*(?:AM|PM)?\s*(?:\|\s*(?:Thị trường chứng khoán|Tài chính\s*[-–]\s*ngân hàng|Doanh nghiệp|Bất động sản|Kinh tế số|Vĩ mô\s*[-–]\s*Đầu tư|Tài chính quốc tế|Thị trường|Chứng khoán|Kinh tế|Sống|Xã hội))?/giu

const STANDALONE_NOISE_LINE_PATTERNS: RegExp[] = [
  /^(?:Bảng giá điện tử|Danh mục đầu tư|Watchlist|Thoát|Đổi mật khẩu|MỚI NHẤT!?)$/i,
  /^(?:Theo\s+)?[\p{L}\s&-]{2,44}\s*\|\s*\d{1,2}[-/]\d{1,2}[-/]\d{2,4}/iu,
  /^Địa chỉ:\s*Tầng\s*21\s*Tòa nhà Center Building/i,
  /^Chịu trách nhiệm nội dung:/i,
  /^Giấy phép thiết lập trang thông tin điện tử tổng hợp/i,
  /^(?:Ảnh|Nguồn|Source)\s*:\s*\S.{0,60}$/i,
  /^(?:Chia sẻ|Lưu bài|Bình luận|In bài|Đọc tiếp|Các tập tin đính kèm)\s*$/i,
]

/**
 * Matches generic publisher placeholder artwork (such as CafeF's white "CF"
 * share card `web_images/cafeF-1200x630.jpg`) while preserving real CafeF
 * editorial thumbnails (`.../zoom/.../avatar1796...webp` or `photo1796...jpg`).
 */
const GENERIC_LOGO_URL_PATTERNS: RegExp[] = [
  /cafefcdn\.com\/web_images\/cafef[-_]?1200x630/i,
  /cafefcdn\.com\/web_images\/(?:logo|share|default)/i,
  /cafef[_-]?(?:share|logo|default|og|icon)/i,
  /vneconomy[_-]?(?:share|logo|default|og)/i,
  /(?:^|[/_.-])(?:logo|favicon|no[-_]?image|placeholder|default[-_]?(?:thumb|cover|image)|og[-_]?default)(?:[/_.-]|$)/i,
  /mediacdn\.vn\/.*\/(?:logo|share|default)\./i,
]

function normalizeForComparison(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
}

function dedupeRepeatedLeadSentence(text: string): string {
  const firstDot = text.indexOf(". ")
  if (firstDot < 18 || firstDot > 240) return text
  const lead = text.slice(0, firstDot + 1).trim()
  const rest = text.slice(firstDot + 2).trim()
  if (!rest) return lead

  // Full duplicate of lead sentence
  if (rest.startsWith(lead)) {
    return `${lead} ${rest.slice(lead.length).trim()}`.trim()
  }

  // Truncated duplicate of lead sentence (e.g., preview clipped mid-sentence on repeat)
  const prefixLen = Math.min(32, lead.length)
  if (prefixLen >= 22 && rest.startsWith(lead.slice(0, prefixLen))) {
    // If rest is strictly a truncated prefix of lead, keep only the clean lead
    if (lead.startsWith(rest) || rest.length <= lead.length) {
      return lead
    }
  }

  return text
}

function polishMidWordTruncation(cleaned: string, rawLength: number): string {
  if (!cleaned || rawLength < 180) return cleaned
  if (/[.!?:…"”)\]]$/.test(cleaned)) return cleaned
  // Backend slices previewText at fixed char count (~240-260 chars), often mid-word
  const lastSpace = cleaned.lastIndexOf(" ")
  if (lastSpace > 24) {
    return `${cleaned.slice(0, lastSpace).replace(/[,;:\-–]+$/, "").trim()}…`
  }
  return `${cleaned}…`
}

/**
 * Cleans scraped Vietnamese financial news preview/summary text so portal
 * navigation chrome, footer addresses, repeated titles, inline CafeF bylines,
 * and mid-word clipped tails never leak onto editorial cards.
 */
export function scrubEditorialText(raw?: string | null, articleTitle?: string | null): string {
  if (!raw) return ""
  const normalizedRaw = raw.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim()
  let cleaned = normalizedRaw

  if (articleTitle) {
    const cleanTitle = articleTitle.replace(/\s+/g, " ").trim()
    if (cleanTitle.length >= 16 && cleaned.toLowerCase().startsWith(cleanTitle.toLowerCase())) {
      cleaned = cleaned.slice(cleanTitle.length).trim()
    }
  }

  for (const pattern of SCRAPED_NAV_PATTERNS) {
    cleaned = cleaned.replace(pattern, " ")
  }
  cleaned = cleaned.replace(CAFEF_INLINE_BYLINE_PATTERN, " ")
  cleaned = cleaned.replace(/\s+/g, " ").replace(/^[\s\-–|·:]+/, "").trim()
  cleaned = dedupeRepeatedLeadSentence(cleaned)
  cleaned = polishMidWordTruncation(cleaned, normalizedRaw.length)

  if (articleTitle) {
    const normClean = normalizeForComparison(cleaned)
    const normTitle = normalizeForComparison(articleTitle)
    if (!normClean || normClean === normTitle) return ""
  }

  return cleaned
}

/**
 * Cleans and deduplicates full-article paragraphs for the Reader Desk:
 * - Removes scraped header/menu/footer boilerplate & standalone raw bylines
 * - Deduplicates repeated lead/sapo paragraphs (common in CafeF scrapes)
 * - Removes paragraphs identical to the article title
 */
export function prepareArticleParagraphs(
  paragraphs: string[] | null | undefined,
  articleTitle?: string | null,
): string[] {
  if (!Array.isArray(paragraphs) || paragraphs.length === 0) return []

  const titleNorm = articleTitle ? normalizeForComparison(articleTitle) : ""
  const seenKeys = new Set<string>()
  const result: string[] = []

  for (const rawPara of paragraphs) {
    const rawTrimmed = rawPara.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim()
    if (!rawTrimmed || STANDALONE_NOISE_LINE_PATTERNS.some((p) => p.test(rawTrimmed))) continue

    // Full-article paragraphs are not clipped previews, so avoid truncation ellipsis
    let cleaned = rawTrimmed
    for (const pattern of SCRAPED_NAV_PATTERNS) {
      cleaned = cleaned.replace(pattern, " ")
    }
    cleaned = cleaned.replace(CAFEF_INLINE_BYLINE_PATTERN, " ")
    cleaned = cleaned.replace(/\s+/g, " ").replace(/^[\s\-–|·:]+/, "").trim()
    if (!cleaned || cleaned.length < 14) continue

    const norm = normalizeForComparison(cleaned)
    if (!norm) continue
    if (titleNorm && norm === titleNorm) continue

    const fingerprint = norm.slice(0, 90)
    if (seenKeys.has(fingerprint)) continue

    let isDuplicate = false
    for (const existing of seenKeys) {
      if (
        (existing.length >= 45 && fingerprint.startsWith(existing)) ||
        (fingerprint.length >= 45 && existing.startsWith(fingerprint))
      ) {
        isDuplicate = true
        break
      }
    }
    if (isDuplicate) continue

    seenKeys.add(fingerprint)
    result.push(cleaned)
  }

  return result
}

/**
 * Detects generic publisher placeholder images (such as CafeF's white square "CF" logo)
 * so cards degrade gracefully to crisp typography instead of bright logo tiles.
 */
export function isGenericPublisherLogo(url?: string | null): boolean {
  if (!url) return true
  const trimmed = url.trim()
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return true
  if (trimmed.endsWith(".svg") || trimmed.includes(".svg?")) return true
  return GENERIC_LOGO_URL_PATTERNS.some((pattern) => pattern.test(trimmed))
}

/** Formats numbers with Vietnamese comma decimals (e.g., 8.3 -> "8,3"). */
export function formatDecimalVi(value: number, digits = 1): string {
  return value.toFixed(digits).replace(".", ",")
}

/**
 * Formats Vietnamese editorial timestamps concisely in ICT (Asia/Ho_Chi_Minh):
 * - Under 60 minutes: "18 phút trước"
 * - Same calendar day in ICT: "18:08 hôm nay"
 * - Older: "18:08 · 09/12" (or adds year if different year)
 */
export function formatEditorialTimeVi(iso?: string | null, nowMs = Date.now()): string {
  if (!iso) return ""
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""

  const diffMs = nowMs - date.getTime()
  if (diffMs >= 0 && diffMs < 60 * 60 * 1000) {
    const mins = Math.max(1, Math.floor(diffMs / 60_000))
    return `${mins} phút trước`
  }

  try {
    const ictDateFmt = new Intl.DateTimeFormat("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    })
    const ictTimeFmt = new Intl.DateTimeFormat("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })

    const itemDay = ictDateFmt.format(date)
    const todayDay = ictDateFmt.format(new Date(nowMs))
    const hhmm = ictTimeFmt.format(date)

    if (itemDay === todayDay) {
      return `${hhmm} hôm nay`
    }

    const [dd, mm, yyyy] = itemDay.split("/")
    const [, , currentYear] = todayDay.split("/")
    return yyyy === currentYear ? `${hhmm} · ${dd}/${mm}` : `${dd}/${mm}/${yyyy}`
  } catch {
    return ""
  }
}

export const EVENT_CATEGORY_META: Record<
  string,
  { label: string; shortLabel: string; tone: string }
> = {
  EARNINGS: { label: "KQKD & Lợi nhuận", shortLabel: "KQKD", tone: "gain" },
  DIVIDEND_CAPITAL: { label: "Cổ tức & Vốn", shortLabel: "Cổ tức & Vốn", tone: "teal" },
  PROJECT_CONTRACT: { label: "Dự án & Hợp đồng", shortLabel: "Dự án & M&A", tone: "mineral" },
  LEGAL_GOVERNANCE: { label: "Quản trị & Pháp lý", shortLabel: "Quản trị", tone: "warning" },
  MARKET_FLOW: { label: "Dòng tiền & Chỉ số", shortLabel: "Dòng tiền", tone: "gold" },
  MACRO_POLICY: { label: "Vĩ mô & Chính sách", shortLabel: "Vĩ mô", tone: "neutral" },
}

export function formatSourceLabel(source?: string | null): string {
  if (!source) return "Bản tin"
  const lower = source.trim().toLowerCase()
  if (lower === "cafef") return "CafeF"
  if (lower === "vneconomy") return "VnEconomy"
  if (lower === "vietstock") return "Vietstock"
  if (lower === "vnexpress") return "VnExpress"
  return source.trim()
}
