/**
 * Pure 0-token rule-based ingest gate for /community news.
 * Runs BEFORE fetching full article bodies so covered warrants and non-investment
 * noise never consume bandwidth or DB storage, and routine administrative filings
 * are stored as metadata-only WIRE rows instead of polluting the social stream.
 */

export type IngestTier = 'SKIP' | 'WIRE' | 'CANDIDATE';

export interface IngestDecision {
  tier: IngestTier;
  reason: string;
  insiderEvent: boolean;
  dividendEvent: boolean;
}

const NON_INVESTMENT_NOISE_PATTERNS: RegExp[] = [
  /ngoại hạng anh/i,
  /cúp c1/i,
  /champions league/i,
  /world cup/i,
  /bóng đá/i,
  /đặt cược/i,
  /xổ số/i,
  /vietlott/i,
  /showbiz/i,
  /hoa hậu/i,
  /người mẫu/i,
  /ca sĩ/i,
  /diễn viên/i,
  /tử vi/i,
  /phong thủy/i,
  /tai nạn giao thông/i,
  /bắt cóc/i,
  /thời tiết/i,
  /bão số/i,
  // Personal/family/celebrity lifestyle fluff unrelated to listed company fundamentals
  /(?<![\p{L}\p{N}_])(?:con gái|con trai|ái nữ|quý tử)\s+\d{1,2}\s+tuổi(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])(?:con gái|con trai|ái nữ|quý tử)\s+của\s+(?:chủ tịch|tỷ phú|đại gia)(?![\p{L}\p{N}_])/iu,
  /đám cưới|hôn lễ|du lịch nghỉ dưỡng|siêu xe triệu đô|biệt thự triệu đô/i,
  /đầu quân cho\s+(google|meta|apple|amazon|netflix)/i,
];

const DUPLICATE_OFFICIAL_DOC_KEYWORDS: string[] = [
  'nghị quyết đại hội',
  'biên bản đại hội',
  'báo cáo tài chính',
  'báo cáo thường niên',
  'báo cáo tình hình quản trị',
  'điều lệ công ty',
  'cáo bạch',
];

/** Warrants and covered-warrant listing/distribution notices — never stored. */
const SKIP_WARRANT_PATTERNS: RegExp[] = [
  /^C[A-Z]{3}\d{4}\s*:/,
  /chứng quyền có bảo đảm/i,
  /covered warrant/i,
  /hủy niêm yết chứng quyền/i,
];

/** Dividend & corporate-capital triggers (used both for promotion and tagging). */
const DIVIDEND_PATTERN = /cổ tức|tạm ứng cổ tức|chia thưởng cổ phiếu/i;

/**
 * Economically material filing keywords promoted to CANDIDATE even if the title
 * looks like an exchange disclosure.
 */
const PROMOTE_MATERIAL_PATTERNS: RegExp[] = [
  DIVIDEND_PATTERN,
  /phát hành (thêm|riêng lẻ|cổ phiếu|tăng vốn|trái phiếu chuyển đổi)/i,
  /chào bán (cổ phiếu|ra công chúng|riêng lẻ)/i,
  /sáp nhập|hợp nhất|thâu tóm|mua lại cổ phần|\bm&a\b/i,
  /kết quả kinh doanh|lợi nhuận (sau thuế|trước thuế|ròng|quý|năm)|doanh thu/i,
  /kế hoạch ((?:sản xuất )?kinh doanh|lợi nhuận|doanh thu)/i,
  /mua lại cổ phiếu quỹ|bán cổ phiếu quỹ/i,
  /(từ nhiệm|miễn nhiệm|bổ nhiệm)\s+(tổng giám đốc|chủ tịch|tgđ|ceo)/i,
  /khởi tố|đình chỉ|hủy niêm yết cổ phiếu|cảnh báo|kiểm soát đặc biệt/i,
];

/** Insider trading disclosures — metadata-only WIRE + aggregated in weekly L4 Insider Digest. */
const INSIDER_EVENT_PATTERN =
  /giao dịch cổ phiếu của (người nội bộ|người có liên quan)|người có liên quan đến (người nội bộ|ủy viên|thành viên|chủ tịch|tổng giám đốc|phó tổng|ban kiểm soát).*?(đăng ký|báo cáo kết quả)\s*(mua|bán)|đăng ký (mua|bán)\s+[\d.,]+\s*(cp|cổ phiếu)/i;

/** Routine administrative filings — stored metadata-only in WIRE (zero body fetch). */
const WIRE_ADMIN_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /^[A-Z]{3,4}\d{5,6}\s*:/, reason: 'BOND_SERIES_FILING' },
  { re: /ngày đkcc|ngày đăng ký cuối cùng/i, reason: 'ROUTINE_RECORD_DATE' },
  { re: /thay đổi giấy (chứng nhận )?đăng ký (kinh doanh|doanh nghiệp)/i, reason: 'BUSINESS_LICENSE_UPDATE' },
  { re: /giấy chứng nhận đăng ký doanh nghiệp|thay đổi nội dung đkdn|giấy chứng nhận hoạt động chi nhánh/i, reason: 'BUSINESS_LICENSE_UPDATE' },
  { re: /thanh toán (lãi|gốc) trái phiếu/i, reason: 'BOND_COUPON_NOTICE' },
  { re: /lấy ý kiến cổ đông bằng văn bản/i, reason: 'WRITTEN_SHAREHOLDER_BALLOT' },
  { re: /báo cáo (tình hình )?quản trị/i, reason: 'GOVERNANCE_FILING' },
  { re: /^[A-Z0-9]{2,6}\s*:\s*(cbtt\s*:?\s*)?(nghị quyết|quyết định)(\s+(hđqt|hội đồng quản trị))?(\s+số\s+\d+.*)?$/i, reason: 'GENERIC_BOARD_RESOLUTION' },
  { re: /^[A-Z0-9]{2,6}\s*:\s*(cbtt\s*:?\s*)?(nghị quyết|quyết định)(\s+hđqt)?\s+số\s+\d+/i, reason: 'NUMBERED_BOARD_RESOLUTION' },
  { re: /^[A-Z0-9]{2,6}\s*:\s*(cbtt\s*:?\s*)?thay đổi nhân sự$/i, reason: 'GENERIC_PERSONNEL_FILING' },
  { re: /^[A-Z0-9]{2,6}\s*:\s*đơn từ nhiệm\s+(thành viên|ủy viên)\s+(hđqt|bks)/i, reason: 'ROUTINE_BOARD_MEMBER_RESIGNATION' },
  { re: /đính chính|giải trình chênh lệch|giải trình biến động giá/i, reason: 'ROUTINE_EXPLANATION' },
  { re: /thay đổi địa chỉ|thay đổi con dấu|bổ nhiệm kế toán trưởng|người phụ trách quản trị/i, reason: 'ROUTINE_ADMIN_CHANGE' },
  { re: /hủy ngày đkcc|thay đổi ngày tổ chức đhđcđ|thông báo mời họp đhđcđ/i, reason: 'AGM_LOGISTICS_NOTICE' },
  { re: /gửi\s+(?:dưới\s+|trên\s+|tiết kiệm\s+)?[\d.,]+\s*(?:triệu|tỷ)\s*(?:đồng)?/i, reason: 'RETAIL_DEPOSIT_CALCULATOR' },
  { re: /muốn đổi tên|xin đổi tên|thay đổi tên gọi/i, reason: 'ROUTINE_NAME_CHANGE' },
];

/** Promotional / PR awards & CSR fluff — never promoted to community AI posts. */
const WIRE_PR_PATTERNS: RegExp[] = [
  /giải thưởng|hat-trick giải thưởng|vinh danh|thắng giải|cuộc thi|top \d+\s+(thương hiệu|doanh nghiệp|nơi làm việc|ngân hàng)/i,
  /tài trợ|thiện nguyện|trách nhiệm xã hội|\bcsr\b|kỷ niệm \d+ năm thành lập/i,
  /trải nghiệm độc bản|hành trình .* kiến tạo|kiến tạo giá trị vượt thời gian|bắc nhịp cầu/i,
];

export function isSkipNoiseOrWarrant(title: string): boolean {
  const clean = (title || '').trim();
  if (!clean) return true;
  if (SKIP_WARRANT_PATTERNS.some((re) => re.test(clean))) return true;
  if (NON_INVESTMENT_NOISE_PATTERNS.some((re) => re.test(clean))) return true;
  const lower = clean.toLowerCase();
  if (DUPLICATE_OFFICIAL_DOC_KEYWORDS.some((kw) => lower.includes(kw))) return true;
  return false;
}

/**
 * Priority order:
 * 1. SKIP: empty, warrants/covered warrants, non-investment noise, duplicate official filings
 * 2. INSIDER: insider trade disclosures -> WIRE + insiderEvent=true (aggregated in L4 weekly digest)
 * 3. PROMOTE: economically material events (dividends, M&A, earnings, CEO/Chairman change, cap raise) -> CANDIDATE
 * 4. WIRE (admin or PR awards): stored metadata-only (no body fetch, never enters AI post pipeline)
 * 5. Default: CANDIDATE (real market / corporate / macro articles)
 */
export function classifyIngest(title: string): IngestDecision {
  const clean = (title || '').trim();
  if (!clean) {
    return { tier: 'SKIP', reason: 'EMPTY_TITLE', insiderEvent: false, dividendEvent: false };
  }

  if (SKIP_WARRANT_PATTERNS.some((re) => re.test(clean))) {
    return { tier: 'SKIP', reason: 'COVERED_WARRANT', insiderEvent: false, dividendEvent: false };
  }

  if (NON_INVESTMENT_NOISE_PATTERNS.some((re) => re.test(clean))) {
    return { tier: 'SKIP', reason: 'NON_INVESTMENT_NOISE', insiderEvent: false, dividendEvent: false };
  }

  const lower = clean.toLowerCase();
  if (DUPLICATE_OFFICIAL_DOC_KEYWORDS.some((kw) => lower.includes(kw))) {
    return { tier: 'SKIP', reason: 'DUPLICATE_OFFICIAL_DOC', insiderEvent: false, dividendEvent: false };
  }

  const dividendEvent = DIVIDEND_PATTERN.test(clean);
  const insiderEvent = INSIDER_EVENT_PATTERN.test(clean);

  // Insider trades always go to WIRE + insiderEvent (aggregated cleanly in L4 Insider Digest)
  if (insiderEvent) {
    return { tier: 'WIRE', reason: 'INSIDER_DISCLOSURE', insiderEvent: true, dividendEvent };
  }

  // Economically material disclosures get promoted to CANDIDATE even if they carry "Nghị quyết" / "Ngày ĐKCC"
  if (PROMOTE_MATERIAL_PATTERNS.some((re) => re.test(clean))) {
    return { tier: 'CANDIDATE', reason: 'MATERIAL_PROMOTED', insiderEvent: false, dividendEvent };
  }

  for (const rule of WIRE_ADMIN_PATTERNS) {
    if (rule.re.test(clean)) {
      return { tier: 'WIRE', reason: rule.reason, insiderEvent: false, dividendEvent };
    }
  }

  if (WIRE_PR_PATTERNS.some((re) => re.test(clean))) {
    return { tier: 'WIRE', reason: 'PR_AWARD_OR_CSR', insiderEvent: false, dividendEvent };
  }

  return { tier: 'CANDIDATE', reason: 'EDITORIAL_CANDIDATE', insiderEvent: false, dividendEvent };
}
