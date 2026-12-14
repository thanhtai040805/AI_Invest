/**
 * Shared 0-token code verifier for all Community AI prose outputs
 * (F3 Writer, F4 Digest Intro, F5 Member Reply, F6 Deep Memo).
 * Enforces numeric grounding against FactsPacket, valid [F#]/[C#] tags,
 * ticker allowlist, word-length bounds, single open question, anti-cliché,
 * and strict zero-investment-advice compliance.
 */

import type { FactItem } from './factsPacket';

export type VerifierFailureCode =
  | 'UNSUPPORTED_NUMBER'
  | 'MISSING_FACT_TAG'
  | 'WRONG_FACT_TAG'
  | 'HALLUCINATED_FACT_ID'
  | 'UNKNOWN_TICKER'
  | 'LENGTH_OUT_OF_RANGE'
  | 'NO_CLOSING_QUESTION'
  | 'MULTIPLE_QUESTIONS'
  | 'BANNED_PHRASE'
  | 'ADVICE_LANGUAGE'
  | 'JUDGMENTAL_TONE'
  | 'VERDICT_INCONSISTENT';

export interface VerifierFailure {
  code: VerifierFailureCode;
  detail: string;
}

export interface VerifierResult {
  ok: boolean;
  failures: VerifierFailure[];
  factsUsed: string[];
  wordCount: number;
}

export interface VerifyAiTextOptions {
  /** Allowed FactsPacket items (F1..Fn). */
  facts: FactItem[];
  /** Optional claim-verdict facts for F5 reply (C1..Cn). */
  claims?: Array<{ id: string; numericValue?: number | null; systemValue?: number | null; verdict?: string }>;
  /** Allowed ticker symbols (uppercase). */
  allowedSymbols: string[];
  /** Allow [A] tag for numbers quoted verbatim from untrusted article (verified against articleSourceText if provided). */
  allowArticleTag?: boolean;
  /** Optional text of source article headline/leads used to verify numbers tagged [A]. */
  articleSourceText?: string;
  minWords?: number;
  maxWords?: number;
  requireSingleClosingQuestion?: boolean;
  /** Apply F5 non-judgmental tone check. */
  checkJudgmentalTone?: boolean;
  /** Optional extra banned phrases. */
  extraBannedPhrases?: string[];
  /** Optional text checked strictly for F5 verdict consistency (e.g. data_check field). */
  dataCheckText?: string;
}

const DEFAULT_BANNED_PHRASES: string[] = [
  'trong bối cảnh',
  'tóm lại',
  'không thể phủ nhận',
  'đáng chú ý là',
  'cơ hội vàng',
  'bùng nổ',
  'bứt phá mạnh mẽ',
  'siêu cổ phiếu',
  'đột biến chưa từng có',
  'tương lai tươi sáng',
  'luận điểm tích cực dựa trên',
  'nhìn chung',
  'có thể thấy',
  'đứng trước ngã rẽ',
];

const ADVICE_LANGUAGE_PATTERNS: RegExp[] = [
  /(?<![\p{L}\p{N}_])mua ngay(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])nên mua(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])nên bán(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])nên nắm giữ(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])điểm mua(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])chốt lời(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])cắt lỗ tại(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])giá mục tiêu(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])chắc chắn tăng(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])chắc chắn giảm(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])khuyến nghị (?:mua|bán|nắm giữ|giải ngân)(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])canh gom(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])nên gom(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])(?:x2|x3)(?![\p{L}\p{N}_])/iu,
];

const JUDGMENTAL_TONE_PATTERNS: RegExp[] = [
  /(?<![\p{L}\p{N}_])sai lầm(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])thiếu hiểu biết(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])ngây thơ(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])vô lý(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])nhầm lẫn nghiêm trọng(?![\p{L}\p{N}_])/iu,
  /(?<![\p{L}\p{N}_])bạn đã sai(?![\p{L}\p{N}_])/iu,
];

const NON_TICKER_ACRONYMS = new Set([
  'USD', 'VND', 'ROE', 'ROA', 'EPS', 'NAV', 'AUM', 'FCF', 'GDP', 'CPI', 'FDI', 'ODA',
  'FED', 'ECB', 'BOJ', 'IMF', 'SBV', 'HOSE', 'HNX', 'HSX', 'VNI', 'VN30', 'ETF', 'IPO',
  'ESOP', 'CAPEX', 'OPEX', 'EBITDA', 'NIM', 'CAR', 'NPL', 'LDR', 'YOY', 'QOQ', 'TTM',
  'CEO', 'CFO', 'CTO', 'COO', 'HĐQT', 'HDQT', 'BCTC', 'BCTN', 'ĐHĐCĐ', 'DHDCD', 'BĐS',
  'BDS', 'KCN', 'CTCK', 'NHNN', 'UBCK', 'VN', 'US', 'UK', 'EU', 'JP', 'AI', 'IT', 'PR',
  'CSR', 'JSON', 'PDF', 'VSA', 'RSI', 'SMA', 'EMA', 'ATR',
]);

/**
 * Parses Vietnamese/English formatted numbers (e.g. "21.000", "8,3", "+26,1", "-142", "1,27").
 */
export function parseFlexibleNumber(raw: string): number | null {
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) return null;

  // Vietnamese thousands separator pattern: e.g. 21.000 or 2.456.000 or 21.000,5
  if (/^[+-]?\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    const normalized = cleaned.replace(/\./g, '').replace(',', '.');
    const num = Number(normalized);
    return Number.isFinite(num) ? num : null;
  }

  // English thousands separator pattern: e.g. 21,000 or 2,456,000.5
  if (/^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
    const normalized = cleaned.replace(/,/g, '');
    const num = Number(normalized);
    return Number.isFinite(num) ? num : null;
  }

  // Single Vietnamese decimal comma: e.g. 8,3 or +26,1 or 1,27
  if (/^[+-]?\d+,\d+$/.test(cleaned)) {
    const num = Number(cleaned.replace(',', '.'));
    return Number.isFinite(num) ? num : null;
  }

  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export function extractFactNumericCandidates(fact: FactItem): number[] {
  const nums: number[] = [];
  if (typeof fact.numericValue === 'number' && Number.isFinite(fact.numericValue)) {
    nums.push(fact.numericValue);
    nums.push(Math.abs(fact.numericValue));
  }
  const matches = fact.displayValue.matchAll(/[+-]?\d[\d.,]*/g);
  for (const m of matches) {
    const parsed = parseFlexibleNumber(m[0]);
    if (parsed !== null) {
      nums.push(parsed);
      nums.push(Math.abs(parsed));
    }
  }
  return nums;
}

function numbersMatchWithinTolerance(observed: number, expected: number): boolean {
  if (observed === expected) return true;
  const absObs = Math.abs(observed);
  const absExp = Math.abs(expected);
  // Allow sign omission when prose says "giảm 0,94%" for "-0,94%"
  const diff = Math.abs(absObs - absExp);
  if (absExp === 0) return absObs === 0;
  // ±0.5% relative tolerance OR ±0.06 absolute for 1-decimal rounded metrics (e.g. 26.1 -> 26.1 or 8.34 -> 8.3)
  return diff / absExp <= 0.0055 || diff <= 0.06;
}

function isStructuralNonMetricNumber(text: string, matchStart: number, matchEnd: number, raw: string): boolean {
  const before = text.slice(Math.max(0, matchStart - 22), matchStart);
  const after = text.slice(matchEnd, Math.min(text.length, matchEnd + 24));

  // Inside a tag like [F1], [C2], [F12]
  if (/\[[FC]$/.test(before) && /^\]/.test(after)) return true;
  // Embedded digits inside market/indicator identifiers: MA50, MA 50, MA200, EMA20, VN30, VN100, HNX30, RSI14
  if (/(?:^|[\s(/\-,.])(?:MA|SMA|EMA|VN|HNX|RSI|S&P|TOP)\s*$/i.test(before)) return true;
  // Calendar dates, quarters, session streaks & Vietnamese en-dash ranges: 09/12, 1–4 tuần, 2–4 quý, 3-5 năm
  if (/^[/-]\d{1,4}/.test(after) || /\d{1,4}[/-]$/.test(before)) return true;
  if (/^[\s]*[–—-]\s*\d{1,3}\s*(?:quý|năm|tháng|ngày|tuần|phiên|giờ|phút)/i.test(after)) return true;
  if (/\d{1,3}\s*[–—-]\s*$/.test(before) && /^\s*(?:quý|năm|tháng|ngày|tuần|phiên|giờ|phút)/i.test(after)) {
    return true;
  }
  if (/^-\d{1,4}$/.test(raw.trim()) && /\d$/.test(before)) return true;
  if (/(?:quý|q|năm|tháng|ngày|đợt|số|lần|mẫu|phiên|kỳ|t\+|t-|đỉnh|đáy)\s*$/i.test(before)) return true;
  if (
    /^\s*(?:quý|năm|tháng|ngày|phiên|nguồn|câu|đoạn|mã|công ty|ngân hàng|doanh nghiệp|phe|góc nhìn|kênh|nhóm|điểm|yếu tố|bài|người|lần|giờ|phút|tuần|t(?![\p{L}\p{N}_])|p(?![\p{L}\p{N}_]))/iu.test(
      after,
    )
  ) {
    return true;
  }
  // Standalone 4-digit calendar year 2015..2035
  if (/^(?:19|20)\d{2}$/.test(raw.trim())) return true;
  // Pure small count without financial unit (e.g., "1 luận điểm", "2 phía") when not followed by metric units
  const parsed = parseFlexibleNumber(raw);
  if (
    parsed !== null &&
    Number.isInteger(parsed) &&
    parsed >= 0 &&
    parsed <= 10 &&
    !/^\s*(?:%|x|lần|tỷ|triệu|nghìn|ngàn|đ\b|đồng|vnd|usd|cp|cổ phiếu|điểm\s*%)/i.test(after) &&
    !/(?:p\/e|p\/b|roe|roa|d\/e|biên|lãi suất|cổ tức|tăng trưởng|tăng|giảm|đạt|ở mức|quanh|khoảng|trên|dưới)\s*$/i.test(
      before,
    )
  ) {
    return true;
  }

  return false;
}

export function countWords(text: string): number {
  const clean = stripFactTagsForDisplay(text).trim();
  if (!clean) return 0;
  return clean.split(/\s+/).filter(Boolean).length;
}

export function extractUsedFactIds(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/\[([FC]\d+)\]/g)) {
    found.add(m[1]);
  }
  return Array.from(found);
}

export function stripFactTagsForDisplay(text: string): string {
  return (text || '')
    .replace(/\s*\[(?:F\d+|C\d+|A)\]/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim();
}

export function verifyAiText(rawText: string, options: VerifyAiTextOptions): VerifierResult {
  const text = (rawText || '').trim();
  const failures: VerifierFailure[] = [];

  const factMap = new Map<string, number[]>();
  for (const f of options.facts) {
    factMap.set(f.id, extractFactNumericCandidates(f));
  }
  if (Array.isArray(options.claims)) {
    for (const c of options.claims) {
      const nums: number[] = [];
      if (typeof c.numericValue === 'number' && Number.isFinite(c.numericValue)) {
        nums.push(c.numericValue, Math.abs(c.numericValue));
      }
      if (typeof c.systemValue === 'number' && Number.isFinite(c.systemValue)) {
        nums.push(c.systemValue, Math.abs(c.systemValue));
      }
      factMap.set(c.id, nums);
    }
  }

  const articleSourceNums: number[] = [];
  if (options.allowArticleTag && options.articleSourceText) {
    for (const m of options.articleSourceText.matchAll(/[+-]?\d+(?:[.,]\d+)*/g)) {
      const p = parseFlexibleNumber(m[0]);
      if (p !== null) {
        articleSourceNums.push(p, Math.abs(p));
      }
    }
  }

  // 1. Validate every [F#] / [C#] / [A] tag exists in packet
  const citedIds: string[] = [];
  for (const m of text.matchAll(/\[([FCA]\d*)\]/g)) {
    const tag = m[1];
    if (tag === 'A') {
      if (!options.allowArticleTag) {
        failures.push({ code: 'HALLUCINATED_FACT_ID', detail: 'Tag [A] không được phép cho định dạng này.' });
      }
      continue;
    }
    if (!factMap.has(tag)) {
      failures.push({ code: 'HALLUCINATED_FACT_ID', detail: `Mã dữ kiện [${tag}] không tồn tại trong packet.` });
    } else {
      citedIds.push(tag);
    }
  }

  // 2. Validate every financial/quantitative number has a valid tag & matches its tagged fact
  const numberRegex = /[+-]?\d+(?:[.,]\d+)*/g;
  for (const m of text.matchAll(numberRegex)) {
    const rawNum = m[0];
    const start = m.index ?? 0;
    const end = start + rawNum.length;
    if (isStructuralNonMetricNumber(text, start, end, rawNum)) continue;

    const parsed = parseFlexibleNumber(rawNum);
    if (parsed === null) continue;

    // Look ahead within the same clause for unit + tag (e.g. "21.000 đ [F1]" or "40 tàu bay và 80 chiếc [A]")
    const trailingWindow = text.slice(end, Math.min(text.length, end + 56));
    // Stop scanning window at sentence/clause end
    const boundedWindow = trailingWindow.split(/[.!?\n;]/)[0] ?? '';
    const tagMatch = boundedWindow.match(/\[([FC]\d+|A)\]/);

    if (!tagMatch) {
      // Check if number is supported in DB facts or (when permitted) article source text
      let matchedFact = false;
      for (const expectedList of factMap.values()) {
        if (expectedList.some((exp) => numbersMatchWithinTolerance(parsed, exp))) {
          matchedFact = true;
          break;
        }
      }
      const matchedArticle =
        !matchedFact &&
        Boolean(options.allowArticleTag && options.articleSourceText) &&
        articleSourceNums.some((exp) => numbersMatchWithinTolerance(parsed, exp));

      failures.push({
        code: matchedFact || matchedArticle ? 'MISSING_FACT_TAG' : 'UNSUPPORTED_NUMBER',
        detail: matchedFact
          ? `Con số "${rawNum}" thiếu thẻ [F#] ngay sau.`
          : matchedArticle
            ? `Con số "${rawNum}" trích từ bài báo gốc nhưng thiếu thẻ [A] ngay sau.`
            : `Con số "${rawNum}" không có trong gói dữ kiện.`,
      });
      continue;
    }

    const tagId = tagMatch[1];
    if (tagId === 'A') {
      if (
        options.articleSourceText &&
        !articleSourceNums.some((exp) => numbersMatchWithinTolerance(parsed, exp))
      ) {
        failures.push({
          code: 'UNSUPPORTED_NUMBER',
          detail: `Con số "${rawNum}" gắn thẻ [A] không xuất hiện trong văn bản nguồn bài báo.`,
        });
      }
      continue;
    }

    const expectedNums = factMap.get(tagId);
    if (!expectedNums) continue; // already reported HALLUCINATED_FACT_ID

    const matchesTaggedFact = expectedNums.some((exp) => numbersMatchWithinTolerance(parsed, exp));
    if (!matchesTaggedFact) {
      // Distinguish WRONG_FACT_TAG (exists in another fact or article source) vs UNSUPPORTED_NUMBER
      let existsElsewhere = false;
      for (const [otherId, otherNums] of factMap.entries()) {
        if (otherId === tagId) continue;
        if (otherNums.some((exp) => numbersMatchWithinTolerance(parsed, exp))) {
          existsElsewhere = true;
          break;
        }
      }
      if (
        !existsElsewhere &&
        options.allowArticleTag &&
        options.articleSourceText &&
        articleSourceNums.some((exp) => numbersMatchWithinTolerance(parsed, exp))
      ) {
        existsElsewhere = true;
      }
      failures.push({
        code: existsElsewhere ? 'WRONG_FACT_TAG' : 'UNSUPPORTED_NUMBER',
        detail: existsElsewhere
          ? `Con số "${rawNum}" gắn nhầm thẻ [${tagId}].`
          : `Con số "${rawNum}" không khớp với giá trị trong [${tagId}].`,
      });
    }
  }

  // 3. Validate $TICKER mentions belong to allowedSymbols
  const allowedSet = new Set(
    options.allowedSymbols
      .map((s) => s.trim().toUpperCase())
      .filter((s) => s && s !== 'GENERAL' && s !== 'MACRO'),
  );
  for (const m of text.matchAll(/\$([A-Z0-9]{2,6})\b/g)) {
    const sym = m[1].toUpperCase();
    if (!NON_TICKER_ACRONYMS.has(sym) && !allowedSet.has(sym)) {
      failures.push({
        code: 'UNKNOWN_TICKER',
        detail: `Mã $${sym} không thuộc danh sách mã của bài viết.`,
      });
    }
  }

  // 4. Word count range
  const wordCount = countWords(text);
  if (
    (options.minWords != null && wordCount < options.minWords) ||
    (options.maxWords != null && wordCount > options.maxWords)
  ) {
    failures.push({
      code: 'LENGTH_OUT_OF_RANGE',
      detail: `Độ dài ${wordCount} từ nằm ngoài khoảng [${options.minWords ?? 0}, ${options.maxWords ?? '∞'}].`,
    });
  }

  // 5. Single closing open question check
  if (options.requireSingleClosingQuestion) {
    const cleanDisplay = stripFactTagsForDisplay(text);
    const qMatches = cleanDisplay.match(/\?/g) ?? [];
    if (qMatches.length === 0 || !cleanDisplay.endsWith('?')) {
      failures.push({
        code: 'NO_CLOSING_QUESTION',
        detail: 'Bài viết phải kết thúc bằng một câu hỏi mở.',
      });
    } else if (qMatches.length > 1) {
      failures.push({
        code: 'MULTIPLE_QUESTIONS',
        detail: `Bài viết có ${qMatches.length} dấu hỏi; chỉ được đặt đúng 1 câu hỏi mở ở cuối.`,
      });
    }
  }

  // 6. Banned clichés & emojis/hashtags
  const lower = stripFactTagsForDisplay(text).toLowerCase();
  const banned = [...DEFAULT_BANNED_PHRASES, ...(options.extraBannedPhrases ?? [])];
  for (const phrase of banned) {
    if (lower.includes(phrase.toLowerCase())) {
      failures.push({ code: 'BANNED_PHRASE', detail: `Chứa cụm từ sáo rỗng: "${phrase}".` });
    }
  }
  if (/#[a-zA-Z0-9_À-ỹ]+/.test(text)) {
    failures.push({ code: 'BANNED_PHRASE', detail: 'Không sử dụng hashtag.' });
  }

  // 7. Strict investment advice language guard
  for (const re of ADVICE_LANGUAGE_PATTERNS) {
    const hit = text.match(re);
    if (hit) {
      failures.push({
        code: 'ADVICE_LANGUAGE',
        detail: `Chứa ngôn ngữ khuyến nghị đầu tư: "${hit[0]}".`,
      });
    }
  }

  // 8. Optional F5 non-judgmental tone check
  if (options.checkJudgmentalTone) {
    for (const re of JUDGMENTAL_TONE_PATTERNS) {
      const hit = text.match(re);
      if (hit) {
        failures.push({
          code: 'JUDGMENTAL_TONE',
          detail: `Giọng điệu phán xét tác giả: "${hit[0]}".`,
        });
      }
    }
  }

  // 9. Optional F5 verdict consistency check (MISMATCH must cite system value in data_check)
  if (options.dataCheckText !== undefined && Array.isArray(options.claims)) {
    const mismatched = options.claims.filter(
      (c) => c.verdict === 'MISMATCH' && typeof c.systemValue === 'number' && Number.isFinite(c.systemValue),
    );
    if (mismatched.length > 0) {
      const checkNums: number[] = [];
      for (const m of options.dataCheckText.matchAll(/[+-]?\d+(?:[.,]\d+)*/g)) {
        const parsed = parseFlexibleNumber(m[0]);
        if (parsed !== null) checkNums.push(parsed);
      }
      for (const c of mismatched) {
        const mentionsSystem = checkNums.some((n) => numbersMatchWithinTolerance(n, c.systemValue!));
        if (!mentionsSystem) {
          failures.push({
            code: 'VERDICT_INCONSISTENT',
            detail: `Phán quyết MISMATCH ở ${c.id} nhưng phần data_check không nêu số liệu hệ thống (${c.systemValue}).`,
          });
        }
      }
    }
  }

  return {
    ok: failures.length === 0,
    failures,
    factsUsed: Array.from(new Set(citedIds)),
    wordCount,
  };
}
