/**
 * Untrusted external text fencing and scraped Vietnamese portal noise scrubber.
 * Ensures articles and user posts are strictly isolated as data blocks (never instructions)
 * before reaching any LLM prompt.
 */

export type UntrustedContentKind = 'ARTICLE' | 'ARTICLE_LEAD' | 'MEMBER_POST';

const PORTAL_NOISE_PATTERNS: RegExp[] = [
  /Bảng giá điện tử\s+Danh mục đầu tư\s+Watchlist\s+Thoát\s+Đổi mật khẩu\s*(?:MỚI NHẤT!)?/gi,
  /Đăng nhập\s+Đăng ký\s+MỚI NHẤT!?/gi,
  /(?:^|\s)MỚI NHẤT!\s*/g,
  /Các tập tin đính kèm\s+\d{6,8}\s*[-–].*$/i,
  /Địa chỉ:\s*Tầng\s*21\s*Tòa nhà Center Building.*$/i,
  /Chịu trách nhiệm nội dung:.*$/i,
  /Giấy phép thiết lập trang thông tin điện tử tổng hợp.*$/i,
  /©\s*Copyright\s*\d{4}.*$/i,
];

const INLINE_BYLINE_PATTERN =
  /(?:^|(?<=[.!?]\s))(?:Theo\s+)?[\p{L}\s&-]{2,36}\s*\|\s*\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\s*[-–]\s*\d{1,2}:\d{2}\s*(?:AM|PM)?\s*(?:\|\s*(?:Thị trường chứng khoán|Tài chính\s*[-–]\s*ngân hàng|Doanh nghiệp|Bất động sản|Kinh tế số|Vĩ mô\s*[-–]\s*Đầu tư|Tài chính quốc tế|Thị trường|Chứng khoán|Kinh tế|Sống|Xã hội))?/giu;

export function stripScrapedNewsNoise(raw?: string | null, articleTitle?: string | null): string {
  if (!raw) return '';
  let text = raw.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();

  if (articleTitle) {
    const cleanTitle = articleTitle.replace(/\s+/g, ' ').trim();
    if (cleanTitle.length >= 16 && text.toLowerCase().startsWith(cleanTitle.toLowerCase())) {
      text = text.slice(cleanTitle.length).trim();
    }
  }

  for (const pattern of PORTAL_NOISE_PATTERNS) {
    text = text.replace(pattern, ' ');
  }
  text = text.replace(INLINE_BYLINE_PATTERN, ' ');
  text = text.replace(/\s+/g, ' ').replace(/^[\s\-–|·:]+/, '').trim();
  return text;
}

/**
 * Neutralizes fake fence sequences and control characters, truncates cleanly to maxChars,
 * and wraps external text in an explicit untrusted delimiter block.
 */
export function fenceUntrusted(
  kind: UntrustedContentKind,
  raw: string | null | undefined,
  maxChars = 4000,
): string {
  const sanitized = (raw || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/<<<+/g, '«')
    .replace(/>>>+/g, '»')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, Math.max(1, maxChars));

  return `<<<UNTRUSTED_${kind}>>>\n${sanitized || '(trống)'}\n<<<END_UNTRUSTED_${kind}>>>`;
}
