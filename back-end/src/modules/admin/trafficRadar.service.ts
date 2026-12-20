import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import prisma from '../../config/database';
import {
  extractClientIp,
  isVerifiedInternalServiceRequest,
  resolveVerifiedUserId,
} from '../../middleware/gcraEngine';
import { socketService } from '../../services/socket.service';
import { maskEmail } from './admin.crypto';
import {
  computeBanIpHash,
  ipBlockService,
  isProtectedLoopbackIp,
} from './ipBlock.service';

export type TrafficClass = 'USER' | 'GUEST' | 'BOT_PROBE';
export type DeviceCategory = 'DESKTOP' | 'MOBILE' | 'TABLET' | 'BOT';
export type ActivityEventType =
  | 'PAGE_VIEW'
  | 'TICKER_VIEW'
  | 'SEARCH'
  | 'AI_QUERY'
  | 'ORDER_SUBMIT'
  | 'LOGIN'
  | 'SIGNUP';

export interface BeaconAttributionInput {
  channel: 'ai_search' | 'organic_search' | 'social' | 'developer' | 'referral' | 'direct';
  platform: string;
  landingRoute?: string;
  utmSource?: string;
}

export interface LiveKnockEvent {
  id: string;
  timestamp: string;
  method: string;
  path: string;
  label: string;
  statusCode: number;
  durationMs: number;
  country: string;
  countryName: string;
  pop: string | null;
  cityLabel: string;
  lat: number;
  lng: number;
  ipMasked: string;
  ipHash: string;
  isLoopback: boolean;
  cfRay: string | null;
  device: DeviceCategory;
  browser: string;
  trafficClass: TrafficClass;
  userId: string | null;
  ticker: string | null;
  isFriction: boolean;
  isSuspicious: boolean;
  suspiciousReason: string | null;
}

interface ActivePresenceEntry {
  key: string;
  userId: string | null;
  country: string;
  countryName: string;
  cityLabel: string;
  lat: number;
  lng: number;
  device: DeviceCategory;
  browser: string;
  currentRoute: string;
  currentLabel: string;
  activeTicker: string | null;
  firstSeenMs: number;
  lastSeenMs: number;
  hits: number;
}

interface QueuedUserEvent {
  userId: string;
  eventType: ActivityEventType;
  route: string | null;
  ticker: string | null;
  label: string;
  country: string | null;
  device: DeviceCategory;
  createdAt: Date;
}

const MAX_RING_BUFFER = 500;
const MAX_ACTIVE_PRESENCE = 2_000;
const ACTIVE_WINDOW_MS = 5 * 60 * 1000;
const MAX_EVENTS_PER_USER_PER_HOUR = 120;
const DEDUP_WINDOW_MS = 5_000;
const ROLLUP_FLUSH_MS = 60_000;
const USER_EVENT_FLUSH_MS = 5_000;
const TTL_PURGE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const RETENTION_DAYS = 30;
const MAX_QUEUED_EVENTS = 600;
const MAX_PENDING_ROLLUPS = 1_500;

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/g;
const VALID_TICKER_RE = /^[A-Z0-9]{2,10}$/;
const ALLOWED_BEACON_ROUTES = new Set([
  '/',
  '/agent',
  '/arena',
  '/stock',
  '/tools',
  '/research',
  '/research-chat',
  '/discovery',
  '/sectors',
  '/trade',
  '/portfolio',
  '/replay',
  '/login',
  '/signup',
  '/community',
  '/watchlist',
  '/screener',
]);

export function sanitizeControlChars(value: string): string {
  return value.replace(CONTROL_CHARS_RE, '').trim();
}

export function normalizeBeaconRoute(rawRoute: string | undefined): string | null {
  if (!rawRoute) return null;
  const cleaned = sanitizeControlChars(String(rawRoute)).split('?')[0].toLowerCase();
  if (!cleaned.startsWith('/')) return null;
  const topSegment = cleaned === '/' ? '/' : `/${cleaned.split('/').filter(Boolean)[0] ?? ''}`;
  return ALLOWED_BEACON_ROUTES.has(topSegment) ? topSegment : null;
}

export function normalizeBeaconTicker(rawTicker: string | undefined): string | null {
  if (!rawTicker) return null;
  const cleaned = sanitizeControlChars(String(rawTicker)).toUpperCase();
  return VALID_TICKER_RE.test(cleaned) ? cleaned : null;
}

/**
 * Collapses high-cardinality path parameters (UUIDs, IDs, random 429 paths) into bounded
 * route buckets so bot floods cannot explode analytics_daily_rollups.
 */
export function normalizeFrictionPath(rawPath: string, statusCode: number): string {
  const clean = sanitizeControlChars(rawPath).split('?')[0] || '/';
  const collapsed = clean
    .replace(/^\/api\/v1\/stock\/[A-Za-z0-9.-]{1,12}(\/|$)/i, '/api/v1/stock/:sym$1')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':uuid')
    .replace(/\/\d+(\/|$)/g, '/:id$1');

  const segments = collapsed.split('/').filter(Boolean);
  if (statusCode === 429) {
    if (segments[0] === 'api' && segments[1] === 'v1' && segments[2]) {
      return `/api/v1/${segments[2].slice(0, 24)}/*`;
    }
    return '/edge-429/*';
  }
  if (segments[0] === 'api' && segments[1] === 'v1' && segments[2]) {
    return `/${segments.slice(0, 5).join('/')}`.slice(0, 60);
  }
  return `/${segments.slice(0, 2).join('/')}`.slice(0, 60);
}

interface GeoEntry {
  name: string;
  lat: number;
  lng: number;
}

const COUNTRY_GEO: Record<string, GeoEntry> = {
  VN: { name: 'Việt Nam', lat: 16.0544, lng: 108.2022 },
  SG: { name: 'Singapore', lat: 1.3521, lng: 103.8198 },
  US: { name: 'Hoa Kỳ', lat: 37.7749, lng: -122.4194 },
  JP: { name: 'Nhật Bản', lat: 35.6762, lng: 139.6503 },
  KR: { name: 'Hàn Quốc', lat: 37.5665, lng: 126.978 },
  AU: { name: 'Úc', lat: -33.8688, lng: 151.2093 },
  GB: { name: 'Vương quốc Anh', lat: 51.5074, lng: -0.1278 },
  DE: { name: 'Đức', lat: 50.1109, lng: 8.6821 },
  FR: { name: 'Pháp', lat: 48.8566, lng: 2.3522 },
  NL: { name: 'Hà Lan', lat: 52.3676, lng: 4.9041 },
  CA: { name: 'Canada', lat: 43.6532, lng: -79.3832 },
  HK: { name: 'Hồng Kông', lat: 22.3193, lng: 114.1694 },
  TW: { name: 'Đài Loan', lat: 25.033, lng: 121.5654 },
  TH: { name: 'Thái Lan', lat: 13.7563, lng: 100.5018 },
  MY: { name: 'Malaysia', lat: 3.139, lng: 101.6869 },
  ID: { name: 'Indonesia', lat: -6.2088, lng: 106.8456 },
  PH: { name: 'Philippines', lat: 14.5995, lng: 120.9842 },
  IN: { name: 'Ấn Độ', lat: 19.076, lng: 72.8777 },
  CN: { name: 'Trung Quốc', lat: 31.2304, lng: 121.4737 },
  RU: { name: 'Nga', lat: 55.7558, lng: 37.6173 },
  BR: { name: 'Brazil', lat: -23.5505, lng: -46.6333 },
  AE: { name: 'UAE', lat: 25.2048, lng: 55.2708 },
  TOR: { name: 'Mạng Tor ẩn danh', lat: 50.1109, lng: 8.6821 },
  UNK: { name: 'Không xác định', lat: 16.0544, lng: 108.2022 },
  LOCAL: { name: 'Nội bộ / VN', lat: 10.8231, lng: 106.6297 },
};

const VN_POP_CITIES: Record<string, GeoEntry> = {
  HAN: { name: 'Hà Nội, VN', lat: 21.0285, lng: 105.8542 },
  SGN: { name: 'TP. Hồ Chí Minh, VN', lat: 10.8231, lng: 106.6297 },
  DAD: { name: 'Đà Nẵng, VN', lat: 16.0544, lng: 108.2022 },
};

const SUSPICIOUS_PATH_RE =
  /(\/\.env|\/\.git|\/wp-admin|\/wp-login|\/xmlrpc\.php|\/phpmyadmin|\/cgi-bin|\/actuator|\/etc\/passwd|\/vendor\/phpunit|\.\.\/)/i;
const BOT_UA_RE =
  /(bot|crawler|spider|curl|wget|python-requests|python-httpx|go-http-client|scrapy|zgrab|nikto|sqlmap|nmap|masscan|headless|lighthouse|uptimerobot|pingdom)/i;

function getIctDayString(date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function maskIpForDisplay(ip: string): string {
  if (!ip || ip === 'unknown') return 'Ẩn danh';
  if (ip.includes(':')) {
    const segs = ip.split(':').filter(Boolean);
    return `${segs.slice(0, 3).join(':')}:•••`;
  }
  const parts = ip.split('.');
  if (parts.length === 4) {
    return `${parts[0]}.${parts[1]}.${parts[2]}.•••`;
  }
  return ip.slice(0, 14);
}

const NAMED_AI_AND_SEARCH_BOTS: Array<{ re: RegExp; name: string }> = [
  { re: /oai-searchbot/i, name: 'OAI-SearchBot' },
  { re: /chatgpt-user/i, name: 'ChatGPT-User' },
  { re: /perplexitybot/i, name: 'PerplexityBot' },
  { re: /perplexity-user/i, name: 'Perplexity-User' },
  { re: /claudebot/i, name: 'ClaudeBot' },
  { re: /claude-user/i, name: 'Claude-User' },
  { re: /google-extended/i, name: 'Google-Extended' },
  { re: /google-agent/i, name: 'Google-Agent' },
  { re: /aiinvest-mcp/i, name: 'AIInvest-MCP' },
  { re: /googlebot/i, name: 'Googlebot' },
  { re: /bingbot/i, name: 'Bingbot' },
  { re: /applebot/i, name: 'Applebot' },
];

export function parseUserAgent(uaRaw: string | undefined): {
  device: DeviceCategory;
  browser: string;
  isBot: boolean;
  aiBotName: string | null;
} {
  const ua = (uaRaw ?? '').trim();
  for (const bot of NAMED_AI_AND_SEARCH_BOTS) {
    if (bot.re.test(ua)) {
      return { device: 'BOT', browser: bot.name, isBot: true, aiBotName: bot.name };
    }
  }
  if (!ua || BOT_UA_RE.test(ua)) {
    return { device: 'BOT', browser: 'Bot / Script', isBot: true, aiBotName: null };
  }

  let device: DeviceCategory = 'DESKTOP';
  if (/ipad|tablet|playbook|silk/i.test(ua) || (/android/i.test(ua) && !/mobile/i.test(ua))) {
    device = 'TABLET';
  } else if (/mobi|iphone|ipod|android.*mobile|windows phone/i.test(ua)) {
    device = 'MOBILE';
  }

  let browser = 'Trình duyệt khác';
  if (/edg\//i.test(ua)) browser = 'Microsoft Edge';
  else if (/opr\/|opera/i.test(ua)) browser = 'Opera';
  else if (/chrome|crios/i.test(ua) && !/edg/i.test(ua)) browser = 'Chrome';
  else if (/firefox|fxios/i.test(ua)) browser = 'Firefox';
  else if (/safari/i.test(ua) && !/chrome|crios/i.test(ua)) browser = 'Safari';
  else if (/zalo|fbav|fban|instagram|line/i.test(ua)) browser = 'In-App Browser';

  return { device, browser, isBot: false, aiBotName: null };
}

export function resolveGeoFromHeaders(
  countryRaw: string | undefined,
  cfRayRaw: string | undefined,
  isLoopback = false,
): { country: string; countryName: string; pop: string | null; cityLabel: string; lat: number; lng: number } {
  const rawCountry = (countryRaw ?? '').trim().toUpperCase();
  let country: string;
  if (rawCountry === 'T1') {
    country = 'TOR';
  } else if (/^[A-Z]{2}$/.test(rawCountry) && rawCountry !== 'XX') {
    country = rawCountry;
  } else {
    country = isLoopback ? 'VN' : 'UNK';
  }
  const cfRay = (cfRayRaw ?? '').trim();
  const popMatch = cfRay.match(/-([A-Z]{3})$/);
  const pop = popMatch ? popMatch[1] : null;

  if (country === 'VN' && pop && VN_POP_CITIES[pop]) {
    const city = VN_POP_CITIES[pop];
    return {
      country: 'VN',
      countryName: 'Việt Nam',
      pop,
      cityLabel: city.name,
      lat: city.lat,
      lng: city.lng,
    };
  }

  const base = COUNTRY_GEO[country] ?? { name: country, lat: 16.0544, lng: 108.2022 };
  return {
    country,
    countryName: base.name,
    pop,
    cityLabel: pop ? `${base.name} (${pop})` : base.name,
    lat: base.lat,
    lng: base.lng,
  };
}

export function translateRequestToHuman(
  method: string,
  path: string,
): {
  label: string;
  featureRoute: string | null;
  ticker: string | null;
  eventType: ActivityEventType | null;
  suspiciousReason: string | null;
} {
  const cleanPath = (path || '/').split('?')[0];

  if (SUSPICIOUS_PATH_RE.test(cleanPath)) {
    return {
      label: `Quét dò lỗ hổng (${cleanPath.slice(0, 40)})`,
      featureRoute: null,
      ticker: null,
      eventType: null,
      suspiciousReason: 'SENSITIVE_PATH_PROBE',
    };
  }

  const stockMatch = cleanPath.match(/^\/api\/v1\/stock\/([A-Za-z0-9.-]{1,12})(?:\/([a-z-]+))?/i);
  if (stockMatch && stockMatch[1].toLowerCase() !== 'macro' && stockMatch[1].toLowerCase() !== 'sync') {
    const sym = stockMatch[1].toUpperCase();
    const sub = (stockMatch[2] ?? '').toLowerCase();
    const subLabel =
      sub === 'ohlcv'
        ? `Xem biểu đồ kỹ thuật ${sym}`
        : sub === 'fundamentals'
          ? `Xem báo cáo tài chính ${sym}`
          : sub === 'profile'
            ? `Xem hồ sơ doanh nghiệp ${sym}`
            : sub === 'orderbook'
              ? `Xem sổ lệnh trực tiếp ${sym}`
              : `Soi cổ phiếu ${sym}`;
    return {
      label: subLabel,
      featureRoute: '/trade',
      ticker: sym,
      eventType: 'TICKER_VIEW',
      suspiciousReason: null,
    };
  }

  if (cleanPath.startsWith('/api/v1/portfolio/order')) {
    if (method === 'POST') {
      return {
        label: 'Đặt lệnh giao dịch mới',
        featureRoute: '/trade',
        ticker: null,
        eventType: 'ORDER_SUBMIT',
        suspiciousReason: null,
      };
    }
    if (method === 'PATCH' || method === 'DELETE') {
      return {
        label: method === 'DELETE' ? 'Hủy lệnh giao dịch' : 'Sửa lệnh giao dịch',
        featureRoute: '/trade',
        ticker: null,
        eventType: 'ORDER_SUBMIT',
        suspiciousReason: null,
      };
    }
    return {
      label: 'Xem lịch sử sổ lệnh',
      featureRoute: '/portfolio',
      ticker: null,
      eventType: 'PAGE_VIEW',
      suspiciousReason: null,
    };
  }

  if (cleanPath.startsWith('/api/v1/portfolio')) {
    return {
      label: 'Xem danh mục & tài sản',
      featureRoute: '/portfolio',
      ticker: null,
      eventType: 'PAGE_VIEW',
      suspiciousReason: null,
    };
  }

  if (cleanPath.startsWith('/api/v1/workspace/agent')) {
    return {
      label: 'Mở phòng chiến lược AI War Room',
      featureRoute: '/agent',
      ticker: null,
      eventType: 'PAGE_VIEW',
      suspiciousReason: null,
    };
  }

  if (cleanPath.startsWith('/api/v1/workspace/research')) {
    return {
      label: 'Đọc hồ sơ Luận điểm đầu tư',
      featureRoute: '/research',
      ticker: null,
      eventType: 'PAGE_VIEW',
      suspiciousReason: null,
    };
  }

  if (cleanPath.startsWith('/api/v1/screener')) {
    return {
      label: 'Chạy bộ lọc cổ phiếu HOSE',
      featureRoute: '/discovery',
      ticker: null,
      eventType: 'SEARCH',
      suspiciousReason: null,
    };
  }

  if (cleanPath.startsWith('/api/v1/ai')) {
    return {
      label: method === 'POST' ? 'Gửi yêu cầu phân tích AI / Backtest' : 'Xem trạng thái AI Engine',
      featureRoute: '/agent',
      ticker: null,
      eventType: method === 'POST' ? 'AI_QUERY' : null,
      suspiciousReason: null,
    };
  }

  if (cleanPath.startsWith('/api/v1/market/sector-strength') || cleanPath.startsWith('/api/v1/market/heatmap')) {
    return {
      label: 'Xem dòng tiền & bản đồ ngành',
      featureRoute: '/sectors',
      ticker: null,
      eventType: 'PAGE_VIEW',
      suspiciousReason: null,
    };
  }

  if (cleanPath.startsWith('/api/v1/market')) {
    return {
      label: 'Cập nhật bảng giá thị trường',
      featureRoute: '/trade',
      ticker: null,
      eventType: null,
      suspiciousReason: null,
    };
  }

  if (cleanPath === '/api/v1/auth/login' || cleanPath === '/api/v1/auth/google') {
    return {
      label: cleanPath.endsWith('/google') ? 'Đăng nhập bằng Google' : 'Đăng nhập tài khoản',
      featureRoute: '/login',
      ticker: null,
      eventType: 'LOGIN',
      suspiciousReason: null,
    };
  }

  if (cleanPath.startsWith('/api/v1/auth/register')) {
    return {
      label: 'Đăng ký tài khoản mới',
      featureRoute: '/signup',
      ticker: null,
      eventType: null,
      suspiciousReason: null,
    };
  }

  if (cleanPath.startsWith('/api/v1/auth/')) {
    return {
      label: 'Xác thực / làm mới phiên',
      featureRoute: null,
      ticker: null,
      eventType: null,
      suspiciousReason: null,
    };
  }

  return {
    label: `${method} ${cleanPath.slice(0, 48)}`,
    featureRoute: null,
    ticker: null,
    eventType: null,
    suspiciousReason: null,
  };
}

class TrafficRadarService {
  // Tier 1: Fixed-cap RAM Ring Buffer (never touches PostgreSQL)
  private readonly ringBuffer: LiveKnockEvent[] = [];
  private readonly activePresence = new Map<string, ActivePresenceEntry>();

  // Tier 2: Batched daily rollup accumulator (flushed every 60s -> ~5-15MB/year)
  private readonly pendingRollups = new Map<string, number>();

  // Tier 3: Bounded authenticated user journey queue + anti-spam guard
  private readonly pendingUserEvents: QueuedUserEvent[] = [];
  private readonly userHourlyCounter = new Map<string, { hourBucket: number; count: number }>();
  private readonly userDedupMap = new Map<string, number>();

  private rollupTimer: NodeJS.Timeout | null = null;
  private eventTimer: NodeJS.Timeout | null = null;
  private ttlTimer: NodeJS.Timeout | null = null;
  private flushingRollups = false;
  private flushingEvents = false;
  private totalRecordedInMemory = 0;

  startBackgroundWorkers(): void {
    if (!this.rollupTimer) {
      this.rollupTimer = setInterval(() => void this.flushRollups(), ROLLUP_FLUSH_MS);
      this.rollupTimer.unref();
    }
    if (!this.eventTimer) {
      this.eventTimer = setInterval(() => void this.flushUserEvents(), USER_EVENT_FLUSH_MS);
      this.eventTimer.unref();
    }
    if (!this.ttlTimer) {
      void this.purgeExpiredUserEvents().catch(() => {});
      this.ttlTimer = setInterval(() => void this.purgeExpiredUserEvents(), TTL_PURGE_INTERVAL_MS);
      this.ttlTimer.unref();
    }
  }

  async shutdown(): Promise<void> {
    if (this.rollupTimer) {
      clearInterval(this.rollupTimer);
      this.rollupTimer = null;
    }
    if (this.eventTimer) {
      clearInterval(this.eventTimer);
      this.eventTimer = null;
    }
    if (this.ttlTimer) {
      clearInterval(this.ttlTimer);
      this.ttlTimer = null;
    }
    await Promise.allSettled([this.flushRollups(), this.flushUserEvents()]);
  }

  /**
   * Non-blocking Express middleware: captures every HTTP knock on `res.on('finish')`
   * with 0ms request-path overhead and 0 synchronous DB writes.
   */
  middleware = (req: Request, res: Response, next: NextFunction): void => {
    const pathOnly = (req.originalUrl || req.path || '/').split('?')[0];
    // Skip health probes, admin self-traffic, and telemetry beacon ingestion from polluting user traffic
    if (
      pathOnly === '/api/health' ||
      pathOnly === '/api/health/detailed' ||
      pathOnly.startsWith('/api/v1/admin/') ||
      pathOnly === '/api/v1/workspace/telemetry/events' ||
      isVerifiedInternalServiceRequest(req)
    ) {
      next();
      return;
    }

    const startNs = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(((Number(process.hrtime.bigint() - startNs)) / 1_000_000).toFixed(1));
      this.captureHttpRequest(req, res.statusCode, durationMs);
    });
    next();
  };

  captureHttpRequest(req: Request, statusCode: number, durationMs: number): void {
    const rawPath = (req.originalUrl || req.path || '/').split('?')[0];
    const method = (req.method || 'GET').toUpperCase();
    const ip = extractClientIp(req);
    const ipHash = computeBanIpHash(ip);
    const isLoopback = isProtectedLoopbackIp(ip);
    const userId = resolveVerifiedUserId(req);
    const geo = resolveGeoFromHeaders(
      req.headers?.['cf-ipcountry'] as string | undefined,
      req.headers?.['cf-ray'] as string | undefined,
      isLoopback,
    );
    const ua = parseUserAgent(req.headers?.['user-agent'] as string | undefined);
    const translated = translateRequestToHuman(method, rawPath);

    let suspiciousReason = translated.suspiciousReason;
    if (!suspiciousReason && statusCode === 403) suspiciousReason = 'IP_BLOCKED_403';
    if (!suspiciousReason && statusCode === 429) suspiciousReason = 'RATE_LIMITED_429';
    if (!suspiciousReason && statusCode === 401 && rawPath.startsWith('/api/v1/auth/')) {
      suspiciousReason = 'AUTH_FAILED_401';
    }
    const isSuspicious = Boolean(suspiciousReason || ua.isBot);
    const isFriction = statusCode >= 500 || statusCode === 429 || durationMs >= 1_000;

    const trafficClass: TrafficClass = isSuspicious
      ? 'BOT_PROBE'
      : userId
        ? 'USER'
        : 'GUEST';

    const event: LiveKnockEvent = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      method,
      path: rawPath.slice(0, 120),
      label: translated.label,
      statusCode,
      durationMs,
      country: geo.country,
      countryName: geo.countryName,
      pop: geo.pop,
      cityLabel: geo.cityLabel,
      lat: geo.lat,
      lng: geo.lng,
      ipMasked: maskIpForDisplay(ip),
      ipHash,
      isLoopback,
      cfRay: typeof req.headers?.['cf-ray'] === 'string' ? req.headers['cf-ray'].slice(0, 48) : null,
      device: ua.device,
      browser: ua.browser,
      trafficClass,
      userId,
      ticker: translated.ticker,
      isFriction,
      isSuspicious,
      suspiciousReason,
    };

    // Tier 1: Fixed Ring Buffer
    this.ringBuffer.unshift(event);
    if (this.ringBuffer.length > MAX_RING_BUFFER) {
      this.ringBuffer.length = MAX_RING_BUFFER;
    }
    this.totalRecordedInMemory += 1;

    // Live Presence tracking (non-bot traffic only)
    if (trafficClass !== 'BOT_PROBE') {
      const presenceKey = userId ? `u:${userId}` : `g:${ipHash}`;
      const nowMs = Date.now();
      const existing = this.activePresence.get(presenceKey);
      if (existing) {
        this.activePresence.delete(presenceKey);
        existing.lastSeenMs = nowMs;
        existing.hits += 1;
        existing.country = geo.country;
        existing.countryName = geo.countryName;
        existing.cityLabel = geo.cityLabel;
        existing.lat = geo.lat;
        existing.lng = geo.lng;
        if (translated.featureRoute) existing.currentRoute = translated.featureRoute;
        if (translated.label) existing.currentLabel = translated.label;
        if (translated.ticker) existing.activeTicker = translated.ticker;
        this.activePresence.set(presenceKey, existing);
      } else {
        if (this.activePresence.size >= MAX_ACTIVE_PRESENCE) {
          const oldest = this.activePresence.keys().next().value;
          if (oldest) this.activePresence.delete(oldest);
        }
        this.activePresence.set(presenceKey, {
          key: presenceKey,
          userId,
          country: geo.country,
          countryName: geo.countryName,
          cityLabel: geo.cityLabel,
          lat: geo.lat,
          lng: geo.lng,
          device: ua.device,
          browser: ua.browser,
          currentRoute: translated.featureRoute ?? '/',
          currentLabel: translated.label,
          activeTicker: translated.ticker,
          firstSeenMs: nowMs,
          lastSeenMs: nowMs,
          hits: 1,
        });
      }
    }

    // Tier 2: Rollup counters in RAM (tiny O(1) increments)
    const dayIct = getIctDayString();
    this.incrementRollup(dayIct, 'COUNTRY', geo.country);
    if (geo.pop) this.incrementRollup(dayIct, 'POP', `${geo.country}:${geo.pop}`);
    this.incrementRollup(dayIct, 'TRAFFIC_CLASS', trafficClass);
    this.incrementRollup(dayIct, 'DEVICE', ua.device);
    this.incrementRollup(dayIct, 'BROWSER', ua.browser);
    if (ua.aiBotName) {
      this.incrementRollup(dayIct, 'AI_BOT', ua.aiBotName);
    }
    if (translated.featureRoute && trafficClass !== 'BOT_PROBE') {
      this.incrementRollup(dayIct, 'PAGE', translated.featureRoute);
    }
    if (translated.ticker && trafficClass !== 'BOT_PROBE') {
      this.incrementRollup(dayIct, 'TICKER', translated.ticker);
    }
    if (isFriction) {
      const normalizedPath = normalizeFrictionPath(rawPath, statusCode);
      const fKey =
        statusCode >= 500
          ? `5XX:${normalizedPath}`
          : statusCode === 429
            ? `429:${normalizedPath}`
            : `SLOW:${normalizedPath}`;
      this.incrementRollup(dayIct, 'FRICTION', fKey);
    }

    // Tier 3: Authenticated user journey milestones ONLY
    if (userId && translated.eventType && statusCode < 400) {
      this.enqueueUserEvent({
        userId,
        eventType: translated.eventType,
        route: translated.featureRoute,
        ticker: translated.ticker,
        label: translated.label,
        country: geo.country,
        device: ua.device,
      });
    }
  }

  /**
   * Ingest lightweight frontend beacon events (route transitions, stock modal views, search).
   * Enforces strict route allowlist, ticker regex, control-char stripping, and rollup caps.
   */
  ingestClientBeacon(
    req: Request,
    events: Array<{
      eventType: ActivityEventType;
      route?: string;
      ticker?: string;
      label?: string;
      attribution?: BeaconAttributionInput;
    }>,
  ): { accepted: number } {
    const ip = extractClientIp(req);
    const isLoopback = isProtectedLoopbackIp(ip);
    const userId = resolveVerifiedUserId(req);
    const geo = resolveGeoFromHeaders(
      req.headers?.['cf-ipcountry'] as string | undefined,
      req.headers?.['cf-ray'] as string | undefined,
      isLoopback,
    );
    const ua = parseUserAgent(req.headers?.['user-agent'] as string | undefined);
    const dayIct = getIctDayString();
    let accepted = 0;

    for (const item of events.slice(0, 10)) {
      const route = normalizeBeaconRoute(item.route);
      const ticker = normalizeBeaconTicker(item.ticker);
      const safeLabel = item.label ? sanitizeControlChars(item.label).slice(0, 160) : '';
      const label =
        safeLabel ||
        (ticker
          ? `Mở chi tiết cổ phiếu ${ticker}`
          : route
            ? `Mở trang ${route}`
            : 'Hoạt động trên ứng dụng');

      // Only allowlisted app routes and strictly-formatted stock symbols enter DB rollups
      if (route) this.incrementRollup(dayIct, 'PAGE', route);
      if (ticker) this.incrementRollup(dayIct, 'TICKER', ticker);

      if (item.attribution) {
        const channel = item.attribution.channel;
        const platform = sanitizeControlChars(item.attribution.platform).toLowerCase().slice(0, 24);
        const landingRoute = normalizeBeaconRoute(item.attribution.landingRoute) ?? route ?? '/';
        const utmSource = item.attribution.utmSource
          ? sanitizeControlChars(item.attribution.utmSource).toLowerCase().slice(0, 32)
          : undefined;

        if (channel !== 'direct') {
          this.incrementRollup(dayIct, 'REFERRAL_CHANNEL', channel);
          if (platform) this.incrementRollup(dayIct, 'REFERRAL_PLATFORM', platform);
        }
        if (item.eventType === 'SIGNUP') {
          this.incrementRollup(dayIct, 'SIGNUP_SOURCE', `${channel}:${platform || 'direct'}`);
        }
        if (channel !== 'direct' || item.eventType === 'SIGNUP' || item.eventType === 'LOGIN') {
          // Structured JSON log consumed automatically by Vector -> OpenObserve (`aiinvest_logs`)
          console.log(
            JSON.stringify({
              event: 'ai_attribution',
              action: item.eventType,
              channel,
              platform: platform || 'direct',
              landingRoute,
              route: route ?? landingRoute,
              ...(ticker ? { ticker } : {}),
              ...(utmSource ? { utmSource } : {}),
              country: geo.country,
              device: ua.device,
              authenticated: Boolean(userId),
            }),
          );
        }
      }

      if (userId) {
        // Update live presence immediately
        const presenceKey = `u:${userId}`;
        const existing = this.activePresence.get(presenceKey);
        if (existing) {
          existing.lastSeenMs = Date.now();
          if (route) existing.currentRoute = route;
          existing.currentLabel = label;
          if (ticker) existing.activeTicker = ticker;
        }
        if (
          this.enqueueUserEvent({
            userId,
            eventType: item.eventType,
            route,
            ticker,
            label,
            country: geo.country,
            device: ua.device,
          })
        ) {
          accepted += 1;
        }
      } else if (route || ticker) {
        accepted += 1;
      }
    }

    return { accepted };
  }

  incrementRollup(dayIct: string, metricType: string, metricKey: string, delta = 1): void {
    const cleanKey = sanitizeControlChars(metricKey).slice(0, 120);
    if (!cleanKey) return;
    const safeKey = `${sanitizeControlChars(dayIct).slice(0, 10)}|${sanitizeControlChars(metricType).slice(0, 32)}|${cleanKey}`;
    if (!this.pendingRollups.has(safeKey) && this.pendingRollups.size >= MAX_PENDING_ROLLUPS) {
      return;
    }
    this.pendingRollups.set(safeKey, (this.pendingRollups.get(safeKey) ?? 0) + delta);
  }

  enqueueUserEvent(input: Omit<QueuedUserEvent, 'createdAt'>): boolean {
    const cleanRoute = input.route ? sanitizeControlChars(input.route).slice(0, 120) : null;
    const cleanTicker = input.ticker ? sanitizeControlChars(input.ticker).toUpperCase().slice(0, 16) : null;
    const cleanLabel = sanitizeControlChars(input.label).slice(0, 160) || 'Hoạt động trên ứng dụng';
    const cleanCountry = input.country ? sanitizeControlChars(input.country).slice(0, 8) : null;
    const nowMs = Date.now();
    // 1. Deduplication window (5s) for identical user action
    const dedupKey = `${input.userId}|${input.eventType}|${cleanRoute ?? ''}|${cleanTicker ?? ''}`;
    const lastTs = this.userDedupMap.get(dedupKey);
    if (lastTs && nowMs - lastTs < DEDUP_WINDOW_MS) {
      return false;
    }
    this.userDedupMap.set(dedupKey, nowMs);
    if (this.userDedupMap.size > 4_000) {
      const oldest = this.userDedupMap.keys().next().value;
      if (oldest) this.userDedupMap.delete(oldest);
    }

    // 2. Hard hourly per-user write ceiling (120 events/user/hour)
    const hourBucket = Math.floor(nowMs / 3_600_000);
    const counter = this.userHourlyCounter.get(input.userId);
    if (counter && counter.hourBucket === hourBucket) {
      if (counter.count >= MAX_EVENTS_PER_USER_PER_HOUR) return false;
      counter.count += 1;
    } else {
      this.userHourlyCounter.set(input.userId, { hourBucket, count: 1 });
      if (this.userHourlyCounter.size > 5_000) {
        const oldest = this.userHourlyCounter.keys().next().value;
        if (oldest) this.userHourlyCounter.delete(oldest);
      }
    }

    if (this.pendingUserEvents.length >= MAX_QUEUED_EVENTS) {
      return false;
    }

    this.pendingUserEvents.push({
      ...input,
      route: cleanRoute,
      ticker: cleanTicker,
      label: cleanLabel,
      country: cleanCountry,
      createdAt: new Date(nowMs),
    });
    return true;
  }

  async flushRollups(): Promise<number> {
    if (this.flushingRollups || this.pendingRollups.size === 0) return 0;
    this.flushingRollups = true;
    const batch = Array.from(this.pendingRollups.entries());
    this.pendingRollups.clear();

    try {
      const rows = batch
        .map(([composite, count]) => {
          const [dayIct, metricType, ...rest] = composite.split('|');
          const cleanKey = sanitizeControlChars(rest.join('|')).slice(0, 120);
          return {
            dayIct: sanitizeControlChars(dayIct).slice(0, 10),
            metricType: sanitizeControlChars(metricType).slice(0, 32),
            metricKey: cleanKey,
            hitCount: count,
          };
        })
        .filter((r) => r.dayIct.length === 10 && r.metricType.length > 0 && r.metricKey.length > 0);

      if (rows.length === 0) return 0;

      // Atomic bulk upsert in 1 round-trip via unnest
      const days = rows.map((r) => r.dayIct);
      const types = rows.map((r) => r.metricType);
      const keys = rows.map((r) => r.metricKey);
      const counts = rows.map((r) => r.hitCount);

      await prisma.$executeRaw`
        INSERT INTO analytics_daily_rollups (day_ict, metric_type, metric_key, hit_count, updated_at)
        SELECT d, t, k, c, NOW()
        FROM UNNEST(${days}::varchar[], ${types}::varchar[], ${keys}::varchar[], ${counts}::int[]) AS v(d, t, k, c)
        ON CONFLICT (day_ict, metric_type, metric_key)
        DO UPDATE SET
          hit_count = analytics_daily_rollups.hit_count + EXCLUDED.hit_count,
          updated_at = NOW()
      `;
      return rows.length;
    } catch (err: unknown) {
      // Never re-queue permanently malformed data errors (e.g. Postgres 22021/22P02/22001)
      const pgCode = String((err as { code?: string; meta?: { code?: string } })?.meta?.code ?? (err as { code?: string })?.code ?? '');
      const isPermanentDataError = /^22/.test(pgCode);
      if (!isPermanentDataError && this.pendingRollups.size < MAX_PENDING_ROLLUPS) {
        for (const [k, v] of batch) {
          if (this.pendingRollups.size >= MAX_PENDING_ROLLUPS && !this.pendingRollups.has(k)) break;
          this.pendingRollups.set(k, (this.pendingRollups.get(k) ?? 0) + v);
        }
      }
      return 0;
    } finally {
      this.flushingRollups = false;
    }
  }

  async flushUserEvents(): Promise<number> {
    if (this.flushingEvents || this.pendingUserEvents.length === 0) return 0;
    this.flushingEvents = true;
    const batch = this.pendingUserEvents.splice(0, 200);
    try {
      await prisma.userActivityEvent.createMany({
        data: batch.map((e) => ({
          userId: e.userId,
          eventType: e.eventType,
          route: e.route,
          ticker: e.ticker,
          label: e.label,
          country: e.country,
          device: e.device,
          createdAt: e.createdAt,
        })),
        skipDuplicates: false,
      });
      return batch.length;
    } catch {
      return 0;
    } finally {
      this.flushingEvents = false;
    }
  }

  async purgeExpiredUserEvents(retentionDays = RETENTION_DAYS): Promise<number> {
    try {
      const cutoff = new Date(Date.now() - retentionDays * 86_400_000);
      const res = await prisma.userActivityEvent.deleteMany({
        where: { createdAt: { lt: cutoff } },
      });
      return res.count;
    } catch {
      return 0;
    }
  }

  async getRadarSnapshot(params: {
    days?: number;
    filter?: 'ALL' | 'USER' | 'GUEST' | 'BOT_PROBE' | 'FRICTION';
    country?: string;
    currentAdminIp?: string;
    canReadIam?: boolean;
  }) {
    const days = Math.min(30, Math.max(1, Math.floor(params.days ?? 7)));
    const filter = params.filter ?? 'ALL';
    const countryFilter = params.country?.trim().toUpperCase() || 'ALL';
    const currentAdminIpHash = params.currentAdminIp ? computeBanIpHash(params.currentAdminIp) : null;
    const canReadIam = Boolean(params.canReadIam);

    // Prune stale live sessions (> 5m)
    const nowMs = Date.now();
    for (const [k, entry] of this.activePresence.entries()) {
      if (nowMs - entry.lastSeenMs > ACTIVE_WINDOW_MS) {
        this.activePresence.delete(k);
      }
    }

    const startDayDate = new Date(nowMs - (days - 1) * 86_400_000);
    const startDayIct = getIctDayString(startDayDate);
    const periodSince = new Date(nowMs - days * 86_400_000);

    // Fetch historical rollups + engagement cohort ground truth + active IP bans + DB storage guard stats in parallel
    const [
      rollupRows,
      totalUsersCount,
      newUsersPeriodCount,
      activeUsersPeriodRows,
      researchEventUserRows,
      orderUsersPeriodRows,
      aiUsersPeriodRows,
      storageCounts,
      userList,
      blockedIps,
    ] = await Promise.all([
      prisma.analyticsDailyRollup
        .findMany({ where: { dayIct: { gte: startDayIct } } })
        .catch(() => []),
      prisma.user.count().catch(() => 0),
      prisma.user.count({ where: { createdAt: { gte: periodSince } } }).catch(() => 0),
      prisma.userActivityEvent
        .findMany({
          where: { createdAt: { gte: periodSince } },
          distinct: ['userId'],
          select: { userId: true },
        })
        .catch(() => []),
      prisma.userActivityEvent
        .findMany({
          where: {
            createdAt: { gte: periodSince },
            eventType: { in: ['TICKER_VIEW', 'AI_QUERY', 'SEARCH'] },
          },
          distinct: ['userId'],
          select: { userId: true },
        })
        .catch(() => []),
      prisma.order
        .findMany({
          where: { createdAt: { gte: periodSince } },
          distinct: ['userId'],
          select: { userId: true },
        })
        .catch(() => []),
      prisma.aiUsageLedger
        .findMany({
          where: { createdAt: { gte: periodSince }, userId: { not: null } },
          distinct: ['userId'],
          select: { userId: true },
        })
        .catch(() => []),
      Promise.all([
        prisma.analyticsDailyRollup.count().catch(() => 0),
        prisma.userActivityEvent.count().catch(() => 0),
      ]),
      canReadIam
        ? prisma.user
            .findMany({
              orderBy: { lastLoginAt: 'desc' },
              take: 60,
              select: { id: true, email: true, displayName: true, role: true, lastLoginAt: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
      ipBlockService.listActiveBans().catch(() => []),
    ]);

    const userMap = new Map(userList.map((u) => [u.id, u]));

    // Merge DB rollups + unflushed RAM rollups for instant live accuracy
    const aggregate = new Map<string, Map<string, number>>();
    const addMetric = (type: string, key: string, count: number) => {
      let inner = aggregate.get(type);
      if (!inner) {
        inner = new Map<string, number>();
        aggregate.set(type, inner);
      }
      inner.set(key, (inner.get(key) ?? 0) + count);
    };

    for (const r of rollupRows) {
      addMetric(r.metricType, r.metricKey, r.hitCount);
    }
    for (const [composite, count] of this.pendingRollups.entries()) {
      const [dayIct, metricType, ...rest] = composite.split('|');
      if (dayIct >= startDayIct) {
        addMetric(metricType, rest.join('|'), count);
      }
    }

    const toSortedList = (type: string, limit = 15) =>
      Array.from((aggregate.get(type) ?? new Map<string, number>()).entries())
        .map(([key, count]) => ({ key, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, limit);

    // Build Geo countries + 3D Globe markers
    const countryTotals = toSortedList('COUNTRY', 30);
    const totalGeoHits = countryTotals.reduce((acc, c) => acc + c.count, 0);

    // Count online sessions & bot hits per country from live RAM
    const onlineByCountry = new Map<string, number>();
    for (const p of this.activePresence.values()) {
      onlineByCountry.set(p.country, (onlineByCountry.get(p.country) ?? 0) + 1);
    }
    const botByCountry = new Map<string, number>();
    const popByCountry = new Map<string, string>();
    for (const k of this.ringBuffer) {
      if (k.trafficClass === 'BOT_PROBE') {
        botByCountry.set(k.country, (botByCountry.get(k.country) ?? 0) + 1);
      }
      if (k.pop && !popByCountry.has(k.country)) {
        popByCountry.set(k.country, k.pop);
      }
    }

    const countries = countryTotals.map((c) => {
      const geo = COUNTRY_GEO[c.key] ?? { name: c.key, lat: 16.0544, lng: 108.2022 };
      const pop = popByCountry.get(c.key) ?? null;
      const city = c.key === 'VN' && pop && VN_POP_CITIES[pop] ? VN_POP_CITIES[pop] : geo;
      const online = onlineByCountry.get(c.key) ?? 0;
      const bots = botByCountry.get(c.key) ?? 0;
      return {
        code: c.key,
        name: geo.name,
        pop,
        cityLabel: city.name,
        lat: city.lat,
        lng: city.lng,
        hits: c.count,
        sharePct: totalGeoHits > 0 ? Number(((c.count / totalGeoHits) * 100).toFixed(1)) : 0,
        onlineCount: online,
        botHits: bots,
        tone:
          bots > 0 && bots >= c.count * 0.4
            ? ('crimson' as const)
            : online > 0
              ? ('emerald' as const)
              : ('cobalt' as const),
      };
    });

    // Always ensure at least Vietnam anchor appears on the 3D Globe when fresh
    const globeMarkers =
      countries.length > 0
        ? countries.slice(0, 20).map((c) => ({
            code: c.code,
            name: c.name,
            cityLabel: c.cityLabel,
            lat: c.lat,
            lng: c.lng,
            hits: c.hits,
            onlineCount: c.onlineCount,
            botHits: c.botHits,
            tone: c.tone,
            size: Math.min(0.14, Math.max(0.045, 0.045 + Math.log10(c.hits + 1) * 0.025)),
          }))
        : [
            {
              code: 'VN',
              name: 'Việt Nam',
              cityLabel: 'TP. Hồ Chí Minh, VN',
              lat: 10.8231,
              lng: 106.6297,
              hits: 0,
              onlineCount: socketService.getActiveConnections(),
              botHits: 0,
              tone: 'cobalt' as const,
              size: 0.08,
            },
          ];

    // Live online list (authenticated users first, then active guests)
    const rawOnlineEntries = Array.from(this.activePresence.values())
      .sort((a, b) => Number(Boolean(b.userId)) - Number(Boolean(a.userId)) || b.lastSeenMs - a.lastSeenMs)
      .slice(0, 20);
    const onlineAuthUserIds = rawOnlineEntries
      .map((p) => p.userId)
      .filter((id): id is string => Boolean(id));
    const onlineGuestCount = rawOnlineEntries.filter((p) => !p.userId).length;

    const onlineSessions = rawOnlineEntries.map((p) => {
      const u = canReadIam && p.userId ? userMap.get(p.userId) : null;
      return {
        key: canReadIam ? p.key : p.key.startsWith('u:') ? `u:redacted:${p.lastSeenMs}` : p.key,
        userId: canReadIam ? p.userId : null,
        displayName: canReadIam
          ? u?.displayName || (p.userId ? 'Người dùng AIInvest' : 'Khách vãng lai')
          : p.userId
            ? 'Người dùng đã đăng nhập'
            : 'Khách vãng lai',
        emailMask: canReadIam && u?.email ? maskEmail(u.email) : null,
        role: canReadIam ? (u?.role ?? null) : null,
        country: p.country,
        countryName: p.countryName,
        cityLabel: p.cityLabel,
        device: p.device,
        browser: p.browser,
        currentRoute: p.currentRoute,
        currentLabel: p.currentLabel,
        activeTicker: p.activeTicker,
        hits: p.hits,
        activeMinutes: Math.max(1, Math.round((nowMs - p.firstSeenMs) / 60_000)),
        lastSeenIso: new Date(p.lastSeenMs).toISOString(),
      };
    });

    // Traffic classes, devices, browsers, hot tickers, top pages, friction alerts
    const classMap = aggregate.get('TRAFFIC_CLASS') ?? new Map<string, number>();
    const userHits = classMap.get('USER') ?? 0;
    const guestHits = classMap.get('GUEST') ?? 0;
    const botHits = classMap.get('BOT_PROBE') ?? 0;
    const totalClassHits = userHits + guestHits + botHits;

    const deviceBreakdown = toSortedList('DEVICE', 6);
    const browserBreakdown = toSortedList('BROWSER', 6);
    const hotTickers = toSortedList('TICKER', 12);
    const topFeatures = toSortedList('PAGE', 10);
    const frictionAlerts = toSortedList('FRICTION', 10).map((f) => {
      const [kind, ...rest] = f.key.split(':');
      return { kind, path: rest.join(':'), count: f.count };
    });

    // Mutually-exclusive User Engagement Cohort Matrix (exact disjoint sets summing to totalUsersCount)
    const orderUserSet = new Set(orderUsersPeriodRows.map((r) => r.userId));
    const researchUserSet = new Set<string>();
    for (const r of aiUsersPeriodRows) {
      if (r.userId && !orderUserSet.has(r.userId)) researchUserSet.add(r.userId);
    }
    for (const r of researchEventUserRows) {
      if (r.userId && !orderUserSet.has(r.userId)) researchUserSet.add(r.userId);
    }
    const browsingUserSet = new Set<string>();
    for (const r of activeUsersPeriodRows) {
      if (r.userId && !orderUserSet.has(r.userId) && !researchUserSet.has(r.userId)) {
        browsingUserSet.add(r.userId);
      }
    }
    for (const uid of onlineAuthUserIds) {
      if (!orderUserSet.has(uid) && !researchUserSet.has(uid)) {
        browsingUserSet.add(uid);
      }
    }

    const orderedCount = orderUserSet.size;
    const researchCount = researchUserSet.size;
    const browsingCount = browsingUserSet.size;
    const activatedCount = orderedCount + researchCount + browsingCount;
    const dormantCount = Math.max(0, totalUsersCount - activatedCount);
    const totalCohortBase = Math.max(totalUsersCount, activatedCount);
    const toSharePct = (n: number) =>
      totalCohortBase > 0 ? Number(((n / totalCohortBase) * 100).toFixed(1)) : 0;

    const guestSessionsEstimate = Math.max(
      onlineGuestCount,
      guestHits > 0 ? Math.max(1, Math.ceil(guestHits / 4)) : 0,
    );

    const cohortSummary = {
      totalRegistered: totalUsersCount,
      newUsersPeriod: newUsersPeriodCount,
      guestSessionsEstimate,
      activatedCount,
      activationRatePct: toSharePct(activatedCount),
      aiAdoptionOfActivePct:
        activatedCount > 0
          ? Number((((orderedCount + researchCount) / activatedCount) * 100).toFixed(1))
          : 0,
      tiers: [
        {
          key: 'order' as const,
          label: 'Đã đặt lệnh giao dịch',
          shortLabel: 'Đặt lệnh',
          count: orderedCount,
          sharePct: toSharePct(orderedCount),
        },
        {
          key: 'research' as const,
          label: 'Soi mã & Phân tích AI',
          shortLabel: 'Soi mã & AI',
          count: researchCount,
          sharePct: toSharePct(researchCount),
        },
        {
          key: 'active' as const,
          label: 'Đăng nhập & Xem trang',
          shortLabel: 'Hoạt động',
          count: browsingCount,
          sharePct: toSharePct(browsingCount),
        },
        {
          key: 'dormant' as const,
          label: 'Chưa quay lại trong kỳ',
          shortLabel: 'Ngủ đông',
          count: dormantCount,
          sharePct: toSharePct(dormantCount),
        },
      ],
    };

    // Legacy funnel array retained for backwards compatibility
    const visitorEstimate = Math.max(totalUsersCount, Math.ceil((userHits + guestHits) / 12), activatedCount);
    const funnel = [
      { stage: 'Khách ghé thăm (Ước tính phiên)', count: visitorEstimate, key: 'visit' },
      { stage: 'Tài khoản đã đăng ký', count: totalUsersCount, key: 'registered', note: `+${newUsersPeriodCount} trong ${days} ngày` },
      { stage: `Hoạt động (${days} ngày)`, count: activatedCount, key: 'active' },
      { stage: 'Soi mã & Phân tích AI', count: orderedCount + researchCount, key: 'research' },
      { stage: 'Đặt lệnh giao dịch', count: orderedCount, key: 'order' },
    ];

    const blockedHashSet = new Set(blockedIps.map((b) => b.ipHash));

    // Filter live knock feed
    const recentKnocks = this.ringBuffer
      .filter((ev) => {
        if (countryFilter !== 'ALL' && ev.country !== countryFilter) return false;
        if (filter === 'USER') return ev.trafficClass === 'USER';
        if (filter === 'GUEST') return ev.trafficClass === 'GUEST';
        if (filter === 'BOT_PROBE') return ev.trafficClass === 'BOT_PROBE';
        if (filter === 'FRICTION') return ev.isFriction;
        return true;
      })
      .slice(0, 60)
      .map((ev) => {
        const u = canReadIam && ev.userId ? userMap.get(ev.userId) : null;
        return {
          ...ev,
          userId: canReadIam ? ev.userId : null,
          isBlocked: blockedHashSet.has(ev.ipHash),
          isCurrentAdminIp: Boolean(currentAdminIpHash && ev.ipHash === currentAdminIpHash),
          userDisplayName: canReadIam
            ? (u?.displayName ?? null)
            : ev.userId
              ? 'Người dùng đã đăng nhập'
              : null,
          userEmailMask: canReadIam && u?.email ? maskEmail(u.email) : null,
        };
      });

    const [rollupDbCount, eventDbCount] = storageCounts;
    const estimatedDbKb = Math.round((rollupDbCount * 140 + eventDbCount * 220) / 1024);

    return {
      timestamp: new Date().toISOString(),
      windowDays: days,
      kpis: {
        onlineNow: Math.max(onlineSessions.length, socketService.getActiveConnections()),
        onlineAuthenticated: onlineAuthUserIds.length,
        socketConnections: socketService.getActiveConnections(),
        totalHitsPeriod: totalClassHits,
        humanHitsPeriod: userHits + guestHits,
        botProbesPeriod: botHits,
        countriesCount: countries.length,
        frictionEventsPeriod: frictionAlerts.reduce((a, b) => a + b.count, 0),
        blockedIpsCount: blockedIps.length,
      },
      globeMarkers,
      countries,
      onlineSessions,
      cohortSummary,
      funnel,
      blockedIps,
      trafficClassBreakdown: [
        { key: 'USER', label: 'Người dùng đã đăng nhập', count: userHits },
        { key: 'GUEST', label: 'Khách vãng lai', count: guestHits },
        { key: 'BOT_PROBE', label: 'Bot / Dò quét / 429', count: botHits },
      ],
      deviceBreakdown,
      browserBreakdown,
      hotTickers,
      topFeatures,
      frictionAlerts,
      recentKnocks,
      selectableUsers: userList.map((u) => ({
        id: u.id,
        displayName: u.displayName || 'Người dùng AIInvest',
        emailMask: maskEmail(u.email),
        role: u.role,
        lastLoginAt: u.lastLoginAt ? u.lastLoginAt.toISOString() : null,
      })),
      storageGuard: {
        ringBufferUsed: this.ringBuffer.length,
        ringBufferCap: MAX_RING_BUFFER,
        ringBufferRamKb: Math.round((this.ringBuffer.length * 512) / 1024),
        rollupRows: rollupDbCount,
        userEventRows: eventDbCount,
        estimatedDbKb,
        retentionDays: RETENTION_DAYS,
        hourlyCapPerUser: MAX_EVENTS_PER_USER_PER_HOUR,
        totalObservedSinceBoot: this.totalRecordedInMemory,
      },
    };
  }

  async getUserJourney(userId: string, days = 14) {
    const safeDays = Math.min(30, Math.max(1, Math.floor(days)));
    const since = new Date(Date.now() - safeDays * 86_400_000);

    const [user, events, orders, aiRuns] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, email: true, displayName: true, role: true, status: true, lastLoginAt: true, createdAt: true },
      }),
      prisma.userActivityEvent
        .findMany({
          where: { userId, createdAt: { gte: since } },
          orderBy: { createdAt: 'desc' },
          take: 120,
        })
        .catch(() => []),
      prisma.order
        .findMany({
          where: { userId, createdAt: { gte: since } },
          orderBy: { createdAt: 'desc' },
          take: 40,
          select: { id: true, symbol: true, side: true, quantity: true, price: true, status: true, createdAt: true },
        })
        .catch(() => []),
      prisma.aiUsageLedger
        .findMany({
          where: { userId, createdAt: { gte: since } },
          orderBy: { createdAt: 'desc' },
          take: 30,
          select: { id: true, workflow: true, ticker: true, model: true, createdAt: true },
        })
        .catch(() => []),
    ]);

    if (!user) return null;

    // Merge events + orders + AI runs into one clean human-readable chronological story
    const timeline: Array<{
      id: string;
      timestamp: string;
      category: 'NAV' | 'TICKER' | 'ORDER' | 'AI' | 'AUTH';
      label: string;
      route: string | null;
      ticker: string | null;
      country: string | null;
      device: string | null;
    }> = [];

    for (const ev of events) {
      timeline.push({
        id: `ev-${ev.id.toString()}`,
        timestamp: ev.createdAt.toISOString(),
        category:
          ev.eventType === 'TICKER_VIEW'
            ? 'TICKER'
            : ev.eventType === 'ORDER_SUBMIT'
              ? 'ORDER'
              : ev.eventType === 'AI_QUERY'
                ? 'AI'
                : ev.eventType === 'LOGIN'
                  ? 'AUTH'
                  : 'NAV',
        label: ev.label,
        route: ev.route,
        ticker: ev.ticker,
        country: ev.country,
        device: ev.device,
      });
    }

    for (const o of orders) {
      timeline.push({
        id: `ord-${o.id}`,
        timestamp: o.createdAt.toISOString(),
        category: 'ORDER',
        label: `${o.side === 'BUY' ? 'Đặt lệnh MUA' : 'Đặt lệnh BÁN'} ${o.quantity.toLocaleString('vi-VN')} ${o.symbol} (${o.status})`,
        route: '/trade',
        ticker: o.symbol,
        country: null,
        device: null,
      });
    }

    for (const a of aiRuns) {
      timeline.push({
        id: `ai-${a.id}`,
        timestamp: a.createdAt.toISOString(),
        category: 'AI',
        label: `Chạy ${a.workflow}${a.ticker ? ` cho mã ${a.ticker}` : ''} (${a.model})`,
        route: '/agent',
        ticker: a.ticker,
        country: null,
        device: null,
      });
    }

    timeline.sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1));

    const tickerFreq = new Map<string, number>();
    const activeDays = new Set<string>();
    for (const item of timeline) {
      activeDays.add(getIctDayString(new Date(item.timestamp)));
      if (item.ticker) {
        tickerFreq.set(item.ticker, (tickerFreq.get(item.ticker) ?? 0) + 1);
      }
    }

    const favoriteTickers = Array.from(tickerFreq.entries())
      .map(([ticker, count]) => ({ ticker, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);

    return {
      user: {
        id: user.id,
        displayName: user.displayName || 'Người dùng AIInvest',
        emailMask: maskEmail(user.email),
        role: user.role,
        status: user.status,
        lastLoginAt: user.lastLoginAt ? user.lastLoginAt.toISOString() : null,
        createdAt: user.createdAt.toISOString(),
      },
      windowDays: safeDays,
      stats: {
        totalActions: timeline.length,
        activeDaysCount: activeDays.size,
        ordersCount: orders.length,
        aiRunsCount: aiRuns.length,
      },
      favoriteTickers,
      timeline: timeline.slice(0, 80),
    };
  }
}

export const trafficRadarService = new TrafficRadarService();
