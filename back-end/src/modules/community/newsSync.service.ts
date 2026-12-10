import prisma from '../../config/database';
import { redisService } from '../../services/redis.service';
import { classifyIngest, isSkipNoiseOrWarrant } from './ingestGate';

export type NewsEventCategory =
  | 'EARNINGS'
  | 'DIVIDEND_CAPITAL'
  | 'PROJECT_CONTRACT'
  | 'LEGAL_GOVERNANCE'
  | 'MARKET_FLOW'
  | 'MACRO_POLICY';

export const ALLOWED_NEWS_DOMAINS = [
  'vneconomy.vn',
  'cafef.vn',
  'vietstock.vn',
  'tinnhanhchungkhoan.vn',
  'ndh.vn',
  'vnexpress.net',
  'baodautu.vn',
  'nhadautu.vn',
  'fireant.vn',
] as const;

const ACRONYM_STOPWORDS = new Set([
  'HOSE', 'HNX', 'HSX', 'UPCOM', 'VN30', 'VN100', 'VNMID', 'VNSML', 'VNI',
  'CEO', 'CFO', 'CTO', 'COO', 'HĐQT', 'HDQT', 'BCTC', 'BCTN', 'ĐHĐCĐ', 'DHDCD',
  'GDP', 'CPI', 'FDI', 'ODA', 'FOMC', 'FED', 'ECB', 'BOJ', 'IMF', 'WB', 'WTO',
  'USD', 'VND', 'EUR', 'JPY', 'CNY', 'GBP', 'AUD', 'SJC', 'ETF', 'ESOP', 'IPO',
  'BOT', 'BT', 'PPP', 'ODA', 'LNG', 'EVN', 'PVN', 'SBV', 'NHNN', 'UBCK', 'UBCKNN',
  'AI', 'IT', 'ICT', 'ERP', 'ESG', 'ROE', 'ROA', 'NIM', 'CAR', 'NPL', 'LDR',
  'YOY', 'QOQ', 'EPS', 'NAV', 'AUM', 'HRC', 'VAT', 'TNCN', 'TNDN', 'TT', 'NĐ',
  'GENERAL', 'MACRO', 'NEWS', 'PDF', 'HTML', 'XML', 'KCN', 'BĐS', 'BDS', 'XD',
  'CK', 'NH', 'TP', 'HCM', 'TPHCM', 'HN', 'VN', 'USA', 'US', 'UK', 'EU', 'JP',
]);

const VNECONOMY_TARGET_SECTIONS = new Set([
  'Chứng khoán',
  'Doanh nghiệp niêm yết',
  'Tài chính',
]);

const LEGAL_PREFIX_REGEX =
  /^(?:công ty cổ phần|ctcp|tổng công ty|ngân hàng tmcp|ngân hàng thương mại cổ phần|tập đoàn|tnhh|công ty|nh\s+tmcp)\s+/gi;
const LEGAL_SUFFIX_REGEX = /\s*[-–]?\s*(?:ctcp|jsc|tnhh|corp|group)\.?$/gi;

export function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isAllowedNewsUrl(rawUrl?: string | null): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_NEWS_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

export function isNonInvestmentNoise(title: string): boolean {
  return isSkipNoiseOrWarrant(title);
}

function matchCategoryInText(text: string): NewsEventCategory | null {
  if (
    /(lợi nhuận|lnst|doanh thu|kết quả kinh doanh|kqkd|báo lãi|báo lỗ|lãi ròng|biên lợi nhuận|tăng trưởng quý|ước lãi|vượt kế hoạch)/.test(
      text,
    )
  ) {
    return 'EARNINGS';
  }
  if (
    /(cổ tức|chia cổ|tăng vốn|phát hành thêm|phát hành riêng lẻ|phát hành cổ phiếu|esop|chào bán|mua lại cổ phiếu|chốt quyền|ngày đăng ký cuối cùng|trái phiếu doanh nghiệp)/.test(
      text,
    )
  ) {
    return 'DIVIDEND_CAPITAL';
  }
  if (
    /(dự án|hợp đồng|trúng thầu|khởi công|nhà máy|mở rộng|thâu tóm|m&a|sáp nhập|liên doanh|công suất|backlog|giải ngân capex)/.test(
      text,
    )
  ) {
    return 'PROJECT_CONTRACT';
  }
  if (
    /(khởi tố|bắt tạm giam|xử phạt|vi phạm|buôn lậu|bổ nhiệm|từ nhiệm|miễn nhiệm|chủ tịch|tổng giám đốc|hđqt|cổ đông lớn|mua bán nội bộ|đăng ký bán|đăng ký mua|đại hội đồng cổ đông|chính sách.*(?:kim cương|thu đổi|khách hàng|bán hàng))/.test(
      text,
    )
  ) {
    return 'LEGAL_GOVERNANCE';
  }
  if (
    /(lãi suất|tín dụng|ngân hàng nhà nước|nhnn|tỷ giá|lạm phát|tăng trưởng gdp|chính sách tiền tệ|tài khóa|vĩ mô|thuế quan|giá vàng|vàng nhẫn|giá dầu|bảo hiểm|kho bạc|nợ công)/.test(
      text,
    )
  ) {
    return 'MACRO_POLICY';
  }
  if (
    /(thanh khoản|khối ngoại|tự doanh|bán ròng|mua ròng|vn-index|vnindex|vn30|rổ chỉ số|etf|dòng tiền|vốn hóa|nâng hạng|lau sàn|tăng trần)/.test(
      text,
    )
  ) {
    return 'MARKET_FLOW';
  }
  return null;
}

export function classifyNewsEventCategory(title: string, body = ''): NewsEventCategory {
  const fromTitle = matchCategoryInText(title.toLowerCase());
  if (fromTitle) return fromTitle;
  const fromBody = matchCategoryInText(body.slice(0, 600).toLowerCase());
  if (fromBody) return fromBody;
  return 'MACRO_POLICY';
}

export interface TickerDirectory {
  knownSymbols: Set<string>;
  brandToSymbol: Array<{ phrase: string; symbol: string }>;
}

export function buildTickerDirectory(
  rows: Array<{ symbol: string; masterName?: string | null }>,
): TickerDirectory {
  const knownSymbols = new Set<string>();
  const brandToSymbol: Array<{ phrase: string; symbol: string }> = [];

  for (const r of rows) {
    const sym = (r.symbol || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{2,5}$/.test(sym) || ACRONYM_STOPWORDS.has(sym)) continue;
    knownSymbols.add(sym);

    if (r.masterName) {
      let short = r.masterName.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
      short = short.replace(LEGAL_PREFIX_REGEX, '').replace(LEGAL_PREFIX_REGEX, '');
      short = short.replace(LEGAL_SUFFIX_REGEX, '').trim();
      if (short.length >= 4 && short.toUpperCase() !== sym) {
        brandToSymbol.push({ phrase: short.toLowerCase(), symbol: sym });
      }
    }
  }

  brandToSymbol.sort((a, b) => b.phrase.length - a.phrase.length);
  return { knownSymbols, brandToSymbol };
}

export function resolveTickerFromText(
  title: string,
  bodyText: string,
  directory: TickerDirectory,
): string {
  const cleanTitle = (title || '').trim();

  // 1. Explicit prefix like "PNJ:" or "[VCB]:"
  const prefixMatch = cleanTitle.match(/^\[?([A-Z]{2,5})\]?\s*:/);
  if (prefixMatch) {
    const candidate = prefixMatch[1];
    if (directory.knownSymbols.has(candidate) && !ACRONYM_STOPWORDS.has(candidate)) {
      return candidate;
    }
  }

  // 2. Explicit uppercase ticker token inside title (3-4 chars, e.g. PNJ, FPT, VCB, HPG)
  const titleTokens = cleanTitle.match(/\b([A-Z]{3,4})\b/g) ?? [];
  for (const tok of titleTokens) {
    if (directory.knownSymbols.has(tok) && !ACRONYM_STOPWORDS.has(tok)) {
      return tok;
    }
  }

  // 3. Explicit parenthetical or labeled ticker in article lead: "(mã: VCB)", "(VCB)", "cổ phiếu HPG"
  const lead = (bodyText || '').slice(0, 1800);
  const explicitBodyMatch =
    lead.match(/\((?:mã(?:\s*ck|\s*chứng khoán)?\s*:?\s*)?([A-Z]{3,4})\)/) ??
    lead.match(/(?:mã cổ phiếu|cổ phiếu|mã)\s+([A-Z]{3,4})\b/i);
  if (explicitBodyMatch) {
    const candidate = explicitBodyMatch[1].toUpperCase();
    if (directory.knownSymbols.has(candidate) && !ACRONYM_STOPWORDS.has(candidate)) {
      return candidate;
    }
  }

  // 4. Corporate short name from instrument_master matched in title
  const lowerTitle = cleanTitle.toLowerCase();
  for (const entry of directory.brandToSymbol) {
    if (lowerTitle.includes(entry.phrase)) {
      return entry.symbol;
    }
  }

  return 'GENERAL';
}

function extractBalancedDivInnerHtml(html: string, classRegex: RegExp): string | null {
  const openTagRe = /<div\b[^>]*class=["']([^"']*)["'][^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = openTagRe.exec(html)) !== null) {
    if (!classRegex.test(match[1])) continue;
    const contentStart = match.index + match[0].length;
    const tagRe = /<\/?div\b[^>]*>/gi;
    tagRe.lastIndex = contentStart;
    let depth = 1;
    let t: RegExpExecArray | null;
    while ((t = tagRe.exec(html)) !== null) {
      if (t[0].startsWith('</')) {
        depth -= 1;
        if (depth === 0) {
          return html.slice(contentStart, t.index);
        }
      } else {
        depth += 1;
      }
    }
    return html.slice(contentStart, contentStart + 35_000);
  }
  return null;
}

export function extractArticleMetaFromHtml(html: string): {
  ogImage: string | null;
  ogDescription: string | null;
  bodyText: string | null;
  section: string | null;
  title: string | null;
  publishedAt: Date | null;
} {
  const rawImg =
    html.match(/<meta[^>]+(?:property|name)=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1] ??
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']og:image["']/i)?.[1] ??
    null;
  const ogImage =
    rawImg && /^https?:\/\//i.test(rawImg.trim()) ? decodeHtmlEntities(rawImg.trim()) : null;

  const rawDesc =
    html.match(/<meta[^>]+(?:property|name)=["'](?:og:description|description)["'][^>]+content=["']([^"']+)["']/i)?.[1] ??
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["'](?:og:description|description)["']/i)?.[1] ??
    null;
  const ogDescription = rawDesc ? decodeHtmlEntities(rawDesc) : null;

  const rawSection =
    html.match(/<meta[^>]+(?:property|name)=["']article:section["'][^>]+content=["']([^"']+)["']/i)?.[1] ??
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']article:section["']/i)?.[1] ??
    null;
  const section = rawSection ? decodeHtmlEntities(rawSection) : null;

  const rawTitle = html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? null;
  const title = rawTitle
    ? decodeHtmlEntities(rawTitle).replace(/\s*[-–|]\s*(?:VnEconomy|CafeF|Vietstock).*$/i, '').trim()
    : null;

  const rawPub =
    html.match(/<meta[^>]+(?:property|name)=["']article:published_time["'][^>]+content=["']([^"']+)["']/i)?.[1] ??
    html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']article:published_time["']/i)?.[1] ??
    null;
  let publishedAt: Date | null = null;
  if (rawPub) {
    const ts = Date.parse(decodeHtmlEntities(rawPub));
    if (Number.isFinite(ts)) publishedAt = new Date(ts);
  }

  const containerHtml =
    extractBalancedDivInnerHtml(html, /(?:detail__content|contentdetail|detail-content|fck_detail|article__body)/i) ??
    extractBalancedDivInnerHtml(html, /(?:main-detail-page|article-detail-section__main)/i) ??
    html.match(/<article[^>]*>([\s\S]*?)<\/article>/i)?.[1] ??
    html;

  const scanHtml = containerHtml
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<(?:aside|nav|footer)[\s\S]*?<\/(?:aside|nav|footer)>/gi, ' ');

  const paragraphs = Array.from(scanHtml.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi))
    .map((m) => decodeHtmlEntities(m[1].replace(/<[^>]+>/g, ' ')))
    .filter(
      (p) =>
        p.length >= 45 &&
        !p.startsWith('Tiêu điểm Đầu tư') &&
        !p.includes('Tòa soạn:') &&
        !p.includes('Bản quyền thuộc') &&
        !p.includes('Giấy phép xuất bản'),
    );

  const uniqueParas: string[] = [];
  const seen = new Set<string>();
  for (const p of paragraphs) {
    const key = p.slice(0, 60);
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueParas.push(p);
    if (uniqueParas.length >= 22) break;
  }

  const combined =
    uniqueParas.length > 0
      ? (ogDescription && !uniqueParas[0].includes(ogDescription.slice(0, 40))
          ? [ogDescription, ...uniqueParas]
          : uniqueParas
        ).join('\n\n')
      : ogDescription;

  return {
    ogImage,
    ogDescription,
    bodyText: combined && combined.length >= 40 ? combined.slice(0, 10000) : null,
    section,
    title,
    publishedAt,
  };
}

export interface DiscoveredNewsCandidate {
  title: string;
  url: string;
  source: 'cafef' | 'vneconomy';
  publishedAt: Date;
  coverImage: string | null;
  previewText?: string | null;
  bodyText?: string | null;
  hintSymbol?: string | null;
}

function parseVnDateTimeStr(raw: string): Date | null {
  const clean = raw.trim();
  const iso = clean.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})/);
  if (iso) {
    const ts = Date.parse(`${iso[1]}+07:00`);
    return Number.isFinite(ts) ? new Date(ts) : null;
  }
  const dmy = clean.match(/(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/);
  if (dmy) {
    const [, dd, mm, yyyy, hh = '09', min = '00'] = dmy;
    const ts = Date.parse(`${yyyy}-${mm}-${dd}T${hh}:${min}:00+07:00`);
    return Number.isFinite(ts) ? new Date(ts) : null;
  }
  return null;
}

function absCafefUrl(rawHref: string): string {
  const trimmed = rawHref.trim().split('?')[0];
  if (trimmed.startsWith('http')) return trimmed;
  if (trimmed.startsWith('/')) return `https://cafef.vn${trimmed}`;
  return `https://cafef.vn/${trimmed}`;
}

export function parseCafefListingHtml(html: string): DiscoveredNewsCandidate[] {
  const items: DiscoveredNewsCandidate[] = [];
  const seen = new Set<string>();

  // Pattern 1: /thi-truong-chung-khoan.chn & /tai-chinh-ngan-hang.chn (tlitem blocks)
  const blocks = html.match(/<div[^>]+class=["'][^"']*tlitem[^"']*["'][^>]*>[\s\S]*?<\/div>\s*<\/div>/gi) ?? [];
  for (const block of blocks) {
    const aMatch =
      block.match(/<a[^>]+href=["']([^"']+\.chn[^"']*)["'][^>]+title=["']([^"']+)["']/i) ??
      block.match(/<a[^>]+title=["']([^"']+)["'][^>]+href=["']([^"']+\.chn[^"']*)["']/i);
    if (!aMatch) continue;
    const isTitleFirst = block.indexOf(aMatch[1]) < block.indexOf('.chn') && !aMatch[1].includes('.chn');
    const rawHref = isTitleFirst ? aMatch[2] : aMatch[1];
    const rawTitle = isTitleFirst ? aMatch[1] : aMatch[2];
    const title = decodeHtmlEntities(rawTitle);
    const url = absCafefUrl(rawHref);
    if (!title || seen.has(url) || isNonInvestmentNoise(title)) continue;

    const tmRaw = block.match(/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}|\d{2}\/\d{2}\/\d{4}(?:\s+\d{2}:\d{2})?)/)?.[1];
    const publishedAt = (tmRaw ? parseVnDateTimeStr(tmRaw) : null) ?? new Date();
    const imgRaw = block.match(/<img[^>]+(?:src|data-src)=["']([^"']+)["']/i)?.[1] ?? null;
    const coverImage = imgRaw && /^https?:\/\//i.test(imgRaw) ? imgRaw : null;
    const sapo = block.match(/<p[^>]+class=["'][^"']*sapo[^"']*["'][^>]*>([\s\S]*?)<\/p>/i)?.[1];

    seen.add(url);
    items.push({
      title,
      url,
      source: 'cafef',
      publishedAt,
      coverImage,
      previewText: sapo ? decodeHtmlEntities(sapo.replace(/<[^>]+>/g, ' ')) : null,
    });
  }

  // Pattern 2: /du-lieu/tin-doanh-nghiep.chn (li > a + span.timeTitle)
  const liMatches = html.matchAll(
    /<li[^>]*>[\s\S]*?<a[^>]+href=["']([^"']+\.chn[^"']*)["'][^>]*>([\s\S]*?)<\/a>[\s\S]*?<span[^>]+class=["'][^"']*timeTitle[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi,
  );
  for (const m of liMatches) {
    const url = absCafefUrl(m[1]);
    const title = decodeHtmlEntities(m[2].replace(/<[^>]+>/g, ' '));
    const publishedAt = parseVnDateTimeStr(m[3].replace(/<[^>]+>/g, ' ')) ?? new Date();
    if (!title || title.length < 15 || seen.has(url) || isNonInvestmentNoise(title)) continue;
    seen.add(url);
    items.push({
      title,
      url,
      source: 'cafef',
      publishedAt,
      coverImage: null,
    });
  }

  return items;
}

export function parseVnEconomySitemapXml(xml: string, limit = 18): Array<{ url: string; image: string | null; lastmod: Date | null }> {
  const results: Array<{ url: string; image: string | null; lastmod: Date | null }> = [];
  const urlBlocks = xml.matchAll(/<url>([\s\S]*?)<\/url>/gi);
  for (const m of urlBlocks) {
    const block = m[1];
    const loc = block.match(/<loc>(https:\/\/vneconomy\.vn\/[^<]+\.htm)<\/loc>/i)?.[1]?.trim();
    if (!loc) continue;
    const imgRaw = block.match(/<image:loc>([^<]+)<\/image:loc>/i)?.[1]?.trim() ?? null;
    const image = imgRaw ? decodeHtmlEntities(imgRaw) : null;
    const modRaw = block.match(/<lastmod>([^<]+)<\/lastmod>/i)?.[1]?.trim();
    const modTs = modRaw ? Date.parse(modRaw) : NaN;
    results.push({
      url: loc,
      image,
      lastmod: Number.isFinite(modTs) ? new Date(modTs) : null,
    });
    if (results.length >= limit) break;
  }
  return results;
}

let cachedDirectory: { at: number; data: TickerDirectory } | null = null;

export async function getTickerDirectory(): Promise<TickerDirectory> {
  if (cachedDirectory && Date.now() - cachedDirectory.at < 30 * 60 * 1000) {
    return cachedDirectory.data;
  }
  const rows = await prisma.$queryRaw<Array<{ symbol: string; master_name: string | null }>>`
    SELECT s.symbol, im.name AS master_name
    FROM stocks s
    LEFT JOIN instrument_master im ON im.symbol = s.symbol
  `.catch(() => []);

  const dir = buildTickerDirectory(rows.map((r) => ({ symbol: r.symbol, masterName: r.master_name })));
  cachedDirectory = { at: Date.now(), data: dir };
  return dir;
}

let inFlightNewsSync: Promise<{ fetched: number; inserted: number; updated: number; sources: string[] }> | null = null;
let lastSyncFinishedAt = 0;

export async function syncLatestMarketNews(options: { force?: boolean } = {}): Promise<{
  fetched: number;
  inserted: number;
  updated: number;
  skippedCooldown?: boolean;
  sources: string[];
}> {
  // Respect 3-minute min interval unless forced or first run
  if (!options.force && Date.now() - lastSyncFinishedAt < 3 * 60 * 1000) {
    return { fetched: 0, inserted: 0, updated: 0, skippedCooldown: true, sources: [] };
  }

  if (inFlightNewsSync) return inFlightNewsSync;

  inFlightNewsSync = (async () => {
    const directory = await getTickerDirectory();
    const candidates: DiscoveredNewsCandidate[] = [];
    const activeSources: string[] = [];

    const headers = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'vi-VN,vi;q=0.9',
    };

    // 1. Fetch CafeF listings (Stock Market + Corporate Disclosures + Banking/Finance)
    const cafefUrls = [
      'https://cafef.vn/du-lieu/tin-doanh-nghiep.chn',
      'https://cafef.vn/thi-truong-chung-khoan.chn',
      'https://cafef.vn/tai-chinh-ngan-hang.chn',
    ];
    const cafefResults = await Promise.allSettled(
      cafefUrls.map(async (u) => {
        const resp = await fetch(u, { headers, signal: AbortSignal.timeout(7000) });
        if (!resp.ok) return [];
        return parseCafefListingHtml(await resp.text());
      }),
    );
    let cafefCount = 0;
    for (const r of cafefResults) {
      if (r.status === 'fulfilled' && r.value.length > 0) {
        candidates.push(...r.value.slice(0, 12));
        cafefCount += r.value.length;
      }
    }
    if (cafefCount > 0) activeSources.push('cafef');

    // 2. Fetch VnEconomy latest sitemap & inspect target financial sections
    try {
      const vnResp = await fetch('https://vneconomy.vn/sitemap/latest-news.xml', {
        headers,
        signal: AbortSignal.timeout(7000),
      });
      if (vnResp.ok) {
        const sitemapItems = parseVnEconomySitemapXml(await vnResp.text(), 18);
        const existingRows = await prisma.knowledge_documents.findMany({
          where: { url: { in: sitemapItems.map((s) => s.url) } },
          select: { url: true },
        });
        const existingSet = new Set(existingRows.map((r) => r.url));
        const toInspect = sitemapItems.filter((s) => !existingSet.has(s.url)).slice(0, 10);

        const inspected = await Promise.allSettled(
          toInspect.map(async (item): Promise<DiscoveredNewsCandidate | null> => {
            const pageResp = await fetch(item.url, { headers, signal: AbortSignal.timeout(5500) });
            if (!pageResp.ok) return null;
            const meta = extractArticleMetaFromHtml(await pageResp.text());
            if (!meta.section || !VNECONOMY_TARGET_SECTIONS.has(meta.section)) return null;
            if (!meta.title || isNonInvestmentNoise(meta.title)) return null;
            return {
              title: meta.title,
              url: item.url,
              source: 'vneconomy',
              publishedAt: meta.publishedAt ?? item.lastmod ?? new Date(),
              coverImage: meta.ogImage ?? item.image,
              previewText: meta.ogDescription,
              bodyText: meta.bodyText,
            };
          }),
        );
        let vnAdded = 0;
        for (const r of inspected) {
          if (r.status === 'fulfilled' && r.value) {
            candidates.push(r.value);
            vnAdded += 1;
          }
        }
        if (vnAdded > 0) activeSources.push('vneconomy');
      }
    } catch {
      // Non-fatal: CafeF source still populates live news
    }

    // 3. Apply 0-token ingest gate (SKIP never stored; WIRE stays metadata-only; CANDIDATE hydrates body)
    const uniqueByUrl = new Map<string, DiscoveredNewsCandidate & { tier: 'WIRE' | 'CANDIDATE' }>();
    let skippedByGate = 0;
    for (const c of candidates) {
      if (uniqueByUrl.has(c.url)) continue;
      const decision = classifyIngest(c.title);
      if (decision.tier === 'SKIP') {
        skippedByGate += 1;
        continue;
      }
      uniqueByUrl.set(c.url, {
        ...c,
        tier: decision.tier,
        // Never retain body/images for WIRE metadata-only disclosures
        ...(decision.tier === 'WIRE' ? { bodyText: null, previewText: null, coverImage: null } : {}),
      });
    }

    const urls = Array.from(uniqueByUrl.keys());
    const alreadyInDb =
      urls.length > 0
        ? await prisma.knowledge_documents.findMany({
            where: { url: { in: urls } },
            select: {
              id: true,
              url: true,
              symbol: true,
              article_content: true,
              article_images: true,
              event_type: true,
              community_tier: true,
            },
          })
        : [];
    const existingByUrl = new Map(alreadyInDb.filter((r) => r.url).map((r) => [r.url!, r]));

    let inserted = 0;
    let updated = 0;

    // Hydrate ONLY CANDIDATE CafeF articles that are new OR still have short/truncated body (< 900 chars)
    const cafefToHydrate = Array.from(uniqueByUrl.values())
      .filter((c) => {
        if (c.tier !== 'CANDIDATE' || c.source !== 'cafef' || c.bodyText) return false;
        const ex = existingByUrl.get(c.url);
        return !ex || !ex.article_content || ex.article_content.length < 900;
      })
      .slice(0, 20);

    await Promise.allSettled(
      cafefToHydrate.map(async (c) => {
        try {
          const resp = await fetch(c.url, { headers, signal: AbortSignal.timeout(5000) });
          if (!resp.ok) return;
          const meta = extractArticleMetaFromHtml(await resp.text());
          c.bodyText = meta.bodyText;
          c.coverImage = c.coverImage ?? meta.ogImage;
          c.previewText = c.previewText ?? meta.ogDescription;
        } catch {
          // Keep headline-only candidate if full fetch times out
        }
      }),
    );

    for (const item of uniqueByUrl.values()) {
      const symbol = resolveTickerFromText(item.title, item.bodyText || item.previewText || '', directory);
      const eventType = classifyNewsEventCategory(item.title, item.bodyText || item.previewText || '');
      const existing = existingByUrl.get(item.url);

      if (existing) {
        const shouldReplaceBody =
          item.tier === 'CANDIDATE' &&
          Boolean(item.bodyText) &&
          (!existing.article_content ||
            (existing.article_content.length < 900 && item.bodyText!.length > existing.article_content.length + 100));
        const shouldUpdateEvent = existing.event_type !== eventType;
        const shouldUpdateTier = existing.community_tier !== item.tier;
        const shouldAddCover =
          item.tier === 'CANDIDATE' &&
          Boolean(item.coverImage) &&
          (!existing.article_images || existing.article_images.length === 0);
        const needsBackfill = shouldReplaceBody || shouldAddCover || shouldUpdateEvent || shouldUpdateTier;
        if (needsBackfill) {
          await prisma.knowledge_documents
            .update({
              where: { id: existing.id },
              data: {
                ...(shouldReplaceBody ? { article_content: item.bodyText, content_fetched_at: new Date() } : {}),
                ...(shouldAddCover ? { article_images: [item.coverImage!] } : {}),
                ...(shouldUpdateEvent ? { event_type: eventType } : {}),
                ...(shouldUpdateTier ? { community_tier: item.tier } : {}),
              },
            })
            .catch(() => {});
          updated += 1;
        }
        continue;
      }

      try {
        await prisma.knowledge_documents.create({
          data: {
            symbol,
            title: item.title,
            url: item.url,
            source: item.source,
            doc_type: 'news',
            published_date: item.publishedAt,
            community_tier: item.tier,
            article_content: item.tier === 'CANDIDATE' ? item.bodyText || item.previewText || null : null,
            article_images: item.tier === 'CANDIDATE' && item.coverImage ? [item.coverImage] : [],
            event_type: eventType,
            content_fetched_at: item.tier === 'CANDIDATE' && item.bodyText ? new Date() : null,
          },
        });
        inserted += 1;
      } catch {
        // Ignore unique constraint races
      }
    }

    if (skippedByGate > 0) {
      console.log(`[CommunityDesk] ingestGate skipped=${skippedByGate} stored=${uniqueByUrl.size}`);
    }

    lastSyncFinishedAt = Date.now();
    return { fetched: uniqueByUrl.size, inserted, updated, sources: activeSources };
  })();

  try {
    return await inFlightNewsSync;
  } finally {
    inFlightNewsSync = null;
  }
}

export async function syncLatestMarketNewsIfStale(maxAgeMinutes = 25): Promise<void> {
  try {
    if (Date.now() - lastSyncFinishedAt < maxAgeMinutes * 60 * 1000) return;
    if (redisService.isConnected()) {
      const lockOk = await redisService
        .getClient()
        .set('lock:community:news_sync', '1', 'EX', 300, 'NX')
        .catch(() => null);
      if (lockOk !== 'OK') return;
    }

    const latest = await prisma.knowledge_documents.findFirst({
      where: { doc_type: 'news' },
      orderBy: [{ published_date: 'desc' }, { id: 'desc' }],
      select: { published_date: true, created_at: true },
    });
    const latestTs = Math.max(
      latest?.published_date?.getTime() ?? 0,
      latest?.created_at?.getTime() ?? 0,
    );
    if (Date.now() - latestTs > maxAgeMinutes * 60 * 1000) {
      await syncLatestMarketNews();
    } else {
      lastSyncFinishedAt = Date.now();
    }
  } catch {
    // Non-fatal background check
  }
}

const WIRE_BODY_CACHE_TTL_SEC = 24 * 60 * 60;

export async function hydrateNewsArticleFromUrl(
  doc: {
    id: number;
    url?: string | null;
    title?: string | null;
    community_tier?: string | null;
    article_content?: string | null;
    article_images?: string[] | null;
  },
  timeoutMs = 5000,
): Promise<{ coverImage: string | null; bodyText: string | null; previewText: string | null }> {
  const existingImg =
    Array.isArray(doc.article_images) &&
    doc.article_images.length > 0 &&
    /^https?:\/\//i.test(doc.article_images[0])
      ? doc.article_images[0]
      : null;
  const existingBody = (doc.article_content || '').trim();
  const hasGoodBody = existingBody.length >= 900 && existingBody.includes('\n\n');

  if (existingImg && hasGoodBody) {
    return {
      coverImage: existingImg,
      bodyText: existingBody,
      previewText: existingBody.replace(/\s+/g, ' ').slice(0, 260),
    };
  }

  const effectiveTier =
    doc.community_tier || (doc.title ? classifyIngest(doc.title).tier : 'CANDIDATE');
  const isWireDoc = effectiveTier === 'WIRE';
  const wireCacheKey = `news:body:${doc.id}`;

  if (isWireDoc && redisService.isConnected()) {
    try {
      const cached = await redisService.getClient().get(wireCacheKey);
      if (cached) {
        const parsed = JSON.parse(cached) as {
          coverImage?: string | null;
          bodyText?: string | null;
          previewText?: string | null;
        };
        return {
          coverImage: parsed.coverImage ?? existingImg,
          bodyText: parsed.bodyText ?? (existingBody || null),
          previewText: parsed.previewText ?? null,
        };
      }
    } catch {
      // Fall through to live fetch on cache parse error
    }
  }

  if (!isAllowedNewsUrl(doc.url)) {
    return {
      coverImage: existingImg,
      bodyText: existingBody || null,
      previewText: existingBody ? existingBody.replace(/\s+/g, ' ').slice(0, 260) : null,
    };
  }

  try {
    const res = await fetch(doc.url!, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; AIInvestBot/1.0; +https://aiinvest.cloud)',
        Accept: 'text/html,application/xhtml+xml',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return {
        coverImage: existingImg,
        bodyText: existingBody || null,
        previewText: existingBody ? existingBody.replace(/\s+/g, ' ').slice(0, 260) : null,
      };
    }

    const html = await res.text();
    const extracted = extractArticleMetaFromHtml(html);
    const nextImg = existingImg ?? extracted.ogImage;
    const nextBody =
      hasGoodBody || !extracted.bodyText
        ? existingBody || null
        : extracted.bodyText.length >= existingBody.length
          ? extracted.bodyText
          : existingBody;
    const preview =
      (extracted.ogDescription || nextBody || '').replace(/\s+/g, ' ').trim().slice(0, 260) || null;

    if (isWireDoc) {
      // WIRE documents never write full body back to PostgreSQL; cache in Redis for 24h only.
      if (redisService.isConnected() && nextBody) {
        await redisService
          .getClient()
          .set(
            wireCacheKey,
            JSON.stringify({ coverImage: nextImg, bodyText: nextBody, previewText: preview }),
            'EX',
            WIRE_BODY_CACHE_TTL_SEC,
          )
          .catch(() => {});
      }
    } else if ((nextImg && !existingImg) || (nextBody && !hasGoodBody)) {
      await prisma.knowledge_documents
        .update({
          where: { id: doc.id },
          data: {
            ...(nextImg && !existingImg ? { article_images: [nextImg] } : {}),
            ...(nextBody && !hasGoodBody ? { article_content: nextBody, content_fetched_at: new Date() } : {}),
          },
        })
        .catch(() => {});
    }

    return { coverImage: nextImg, bodyText: nextBody, previewText: preview };
  } catch {
    return {
      coverImage: existingImg,
      bodyText: existingBody || null,
      previewText: existingBody ? existingBody.replace(/\s+/g, ' ').slice(0, 260) : null,
    };
  }
}
