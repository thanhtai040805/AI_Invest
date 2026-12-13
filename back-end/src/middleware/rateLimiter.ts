import { Request, Response, NextFunction, RequestHandler } from 'express';
import {
  createGcraRateLimiter,
  defaultIdentityKey,
  extractClientIp,
  hashIdentityFragment,
  resolveVerifiedUserId,
} from './gcraEngine';

function composeLimiters(...limiters: RequestHandler[]): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    let idx = 0;
    const step = (err?: unknown): void => {
      if (err) {
        next(err);
        return;
      }
      if (res.headersSent || idx >= limiters.length) {
        if (!res.headersSent) next();
        return;
      }
      const fn = limiters[idx++];
      fn(req, res, step);
    };
    step();
  };
}

/**
 * Fallback general API policy (preserved for backward compatibility).
 * Route-specific limiters in app.ts govern each resource class directly so high-frequency
 * market reads are never throttled by a coarse global ceiling.
 */
export const apiLimiter: RequestHandler = createGcraRateLimiter({
  name: 'api_general',
  rate: 180,
  windowMs: 60 * 1000,
  burst: 45,
  code: 'API_RATE_LIMITED',
  message: 'Quá nhiều yêu cầu API. Vui lòng thử lại sau giây lát.',
});

/**
 * Dual-layer Auth Credential Limiter (IP + Hashed Email):
 * - Layer A (IP): stops password spraying across many accounts from 1 host (20/5m, burst 10).
 * - Layer B (Email): stops distributed credential stuffing targeting 1 account (8/5m, burst 5).
 */
const authIpLimiter = createGcraRateLimiter({
  name: 'auth_cred_ip',
  rate: 20,
  windowMs: 5 * 60 * 1000,
  burst: 10,
  keyGenerator: (req) => `ip:${extractClientIp(req)}`,
  forceEnforce: true,
  code: 'AUTH_RATE_LIMITED',
  message: 'Quá nhiều yêu cầu xác thực từ địa chỉ này. Vui lòng thử lại sau ít phút.',
});

const authEmailLimiter = createGcraRateLimiter({
  name: 'auth_cred_account',
  rate: 8,
  windowMs: 5 * 60 * 1000,
  burst: 5,
  skip: (req) => {
    const email = (req.body as { email?: unknown } | undefined)?.email;
    return typeof email !== 'string' || !email.includes('@');
  },
  keyGenerator: (req) => {
    const email = String((req.body as { email?: string })?.email ?? '');
    return `acct:${hashIdentityFragment(email)}`;
  },
  forceEnforce: true,
  code: 'AUTH_ACCOUNT_RATE_LIMITED',
  message: 'Tài khoản này đang có quá nhiều lần thử đăng nhập/OTP. Vui lòng chờ ít phút.',
});

export const authLimiter: RequestHandler = composeLimiters(authIpLimiter, authEmailLimiter);

/** Dedicated limiter for token rotation & logout so legitimate tab refreshes are never blocked. */
export const authRefreshLimiter: RequestHandler = createGcraRateLimiter({
  name: 'auth_refresh',
  rate: 30,
  windowMs: 5 * 60 * 1000,
  burst: 10,
  keyGenerator: (req) => `ip:${extractClientIp(req)}`,
  code: 'AUTH_REFRESH_RATE_LIMITED',
  message: 'Quá nhiều yêu cầu làm mới phiên. Vui lòng thử lại sau giây lát.',
});

/** Dedicated limiter for GET /auth/me keyed by verified userId (immune to Vietnam CGNAT). */
export const authProfileLimiter: RequestHandler = createGcraRateLimiter({
  name: 'auth_profile',
  rate: 60,
  windowMs: 60 * 1000,
  burst: 20,
  keyGenerator: defaultIdentityKey,
  code: 'AUTH_PROFILE_RATE_LIMITED',
  message: 'Quá nhiều yêu cầu tải thông tin tài khoản. Vui lòng thử lại sau giây lát.',
});

/** Lightweight GET routes under /api/v1/ai/* (history, status, sessions). */
export const aiReadLimiter: RequestHandler = createGcraRateLimiter({
  name: 'ai_read',
  rate: 120,
  windowMs: 60 * 1000,
  burst: 30,
  skip: (req) => req.method !== 'GET',
  keyGenerator: defaultIdentityKey,
  code: 'AI_READ_RATE_LIMITED',
  message: 'Quá nhiều yêu cầu đọc dữ liệu AI. Vui lòng thử lại sau giây lát.',
});

/**
 * Heavy AI compute & streaming endpoints (POST /backtest, POST /research-chat/stream).
 * Combines GCRA (10/min, burst 4) + Distributed Lease Concurrency Semaphore (max 2 concurrent streams).
 * Preserves full exemption for GET reads, memory CRUD, and session deletes.
 */
export const aiLimiter: RequestHandler = createGcraRateLimiter({
  name: 'ai_compute',
  rate: 10,
  windowMs: 60 * 1000,
  burst: 4,
  maxConcurrent: 2,
  concurrencyLeaseMs: 180 * 1000,
  keyGenerator: defaultIdentityKey,
  skip: (req) => {
    if (req.method === 'GET') return true;
    const cleanOrig = (req.originalUrl ?? '').split('?')[0];
    const cleanPath = (req.path ?? '').split('?')[0];
    const isResearchChat =
      cleanPath === '/research-chat/sessions' ||
      cleanPath.startsWith('/research-chat/') ||
      cleanOrig === '/api/v1/ai/research-chat/sessions' ||
      cleanOrig.startsWith('/api/v1/ai/research-chat/');
    if (!isResearchChat) return false;
    // Creating an empty chat session triggers 0 LLM calls and must never trip the 10/min AI stream quota
    const isBlankSessionCreate =
      req.method === 'POST' &&
      (cleanPath === '/research-chat/sessions' || cleanOrig === '/api/v1/ai/research-chat/sessions');
    if (isBlankSessionCreate) return true;
    const isMemoryCrud =
      cleanPath.startsWith('/research-chat/memories') ||
      cleanOrig.startsWith('/api/v1/ai/research-chat/memories');
    if (isMemoryCrud && (req.method === 'PATCH' || req.method === 'DELETE' || req.method === 'POST')) {
      return true;
    }
    const isSessionDelete =
      req.method === 'DELETE' &&
      (cleanPath.startsWith('/research-chat/sessions/') ||
        cleanOrig.startsWith('/api/v1/ai/research-chat/sessions/'));
    return isSessionDelete;
  },
  code: 'AI_RATE_LIMITED',
  message: 'AI rate limit exceeded. Please wait before sending more requests.',
});

/** High-throughput market & stock data endpoints (verified userId -> IPv6 /64). */
export const marketLimiter: RequestHandler = createGcraRateLimiter({
  name: 'market_data',
  rate: 300,
  windowMs: 60 * 1000,
  burst: 60,
  keyGenerator: defaultIdentityKey,
  code: 'MARKET_RATE_LIMITED',
  message: 'Market data rate limit exceeded.',
});

/** Cost-weighted screener limiter: complex multi-filter POST queries consume 2 units. */
export const screenerLimiter: RequestHandler = createGcraRateLimiter({
  name: 'screener',
  rate: 45,
  windowMs: 60 * 1000,
  burst: 15,
  cost: (req) => {
    if (req.method !== 'POST') return 1;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const filterKeys = Object.keys(body).length;
    const limit = Number(body.limit ?? 0);
    return filterKeys > 5 || limit > 50 ? 2 : 1;
  },
  keyGenerator: defaultIdentityKey,
  code: 'SCREENER_RATE_LIMITED',
  message: 'Screener rate limit exceeded.',
});

/** Portfolio / Workspace / Community standard read-write limiter keyed by verified userId. */
export const portfolioLimiter: RequestHandler = createGcraRateLimiter({
  name: 'portfolio_workspace',
  rate: 120,
  windowMs: 60 * 1000,
  burst: 30,
  keyGenerator: defaultIdentityKey,
  code: 'PORTFOLIO_RATE_LIMITED',
  message: 'Portfolio rate limit exceeded.',
});

/** Dedicated GCRA limiter for on-demand Community Xkiro news AI analysis (protects free 2-key pool). */
export const communityAiLimiter: RequestHandler = createGcraRateLimiter({
  name: 'community_ai_news',
  rate: 6,
  windowMs: 60 * 1000,
  burst: 2,
  maxConcurrent: 2,
  concurrencyLeaseMs: 120 * 1000,
  keyGenerator: defaultIdentityKey,
  code: 'COMMUNITY_AI_RATE_LIMITED',
  message: 'Bạn đang yêu cầu AI phân tích tin tức quá nhanh. Vui lòng chờ vài giây rồi thử lại.',
});

/** Community Write Limiters: max 10 posts/hour & max 30 comments/hour per user. */
export const communityPostWriteLimiter: RequestHandler = createGcraRateLimiter({
  name: 'community_post_write',
  rate: 10,
  windowMs: 60 * 60 * 1000,
  burst: 3,
  keyGenerator: defaultIdentityKey,
  code: 'COMMUNITY_POST_RATE_LIMITED',
  message: 'Bạn đã đăng quá 10 bài trong 1 giờ. Vui lòng chờ thêm trước khi đăng bài mới.',
});

export const communityCommentWriteLimiter: RequestHandler = createGcraRateLimiter({
  name: 'community_comment_write',
  rate: 30,
  windowMs: 60 * 60 * 1000,
  burst: 6,
  keyGenerator: defaultIdentityKey,
  code: 'COMMUNITY_COMMENT_RATE_LIMITED',
  message: 'Bạn bình luận quá nhanh (tối đa 30 bình luận/giờ). Vui lòng chậm lại một chút.',
});

export const communityMediaUploadLimiter: RequestHandler = createGcraRateLimiter({
  name: 'community_media_upload',
  rate: 24,
  windowMs: 60 * 60 * 1000,
  burst: 8,
  keyGenerator: defaultIdentityKey,
  code: 'COMMUNITY_MEDIA_RATE_LIMITED',
  message: 'Bạn đã tải quá nhiều ảnh trong 1 giờ. Vui lòng thử lại sau ít phút.',
});

/** Strict Order Execution Write Limiter (POST/PATCH/DELETE /api/v1/portfolio/order*). */
export const orderWriteLimiter: RequestHandler = createGcraRateLimiter({
  name: 'order_write',
  rate: 12,
  windowMs: 60 * 1000,
  burst: 4,
  forceEnforce: true,
  keyGenerator: defaultIdentityKey,
  code: 'ORDER_RATE_LIMITED',
  message: 'Thao tác đặt/sửa/hủy lệnh quá nhanh. Vui lòng chờ vài giây rồi thử lại.',
});

/** Hardened Zero-Trust Admin Auth Limiter (Login Challenge, TOTP, WebAuthn). */
export const adminAuthLimiter: RequestHandler = createGcraRateLimiter({
  name: 'admin_auth',
  rate: 12,
  windowMs: 60 * 1000,
  burst: 12,
  forceEnforce: true,
  bypassInternal: false,
  keyGenerator: (req) => `ip:${extractClientIp(req)}`,
  code: 'ADMIN_AUTH_RATE_LIMITED',
  message: 'Quá nhiều yêu cầu xác thực quản trị. Vui lòng thử lại sau 60 giây.',
});

/** Hardened Zero-Trust Admin Step-Up Sudo Limiter. */
export const adminStepUpLimiter: RequestHandler = createGcraRateLimiter({
  name: 'admin_step_up',
  rate: 20,
  windowMs: 60 * 1000,
  burst: 8,
  forceEnforce: true,
  bypassInternal: false,
  keyGenerator: (req) => {
    const uid = resolveVerifiedUserId(req);
    if (uid) return `admin:${uid}`;
    const ipHash = (req as { adminSession?: { ipHash?: string } }).adminSession?.ipHash;
    return ipHash ? `admin_ip:${ipHash}` : `ip:${extractClientIp(req)}`;
  },
  code: 'ADMIN_STEP_UP_RATE_LIMITED',
  message: 'Quá nhiều yêu cầu xác thực Step-Up Sudo trên phiên quản trị này. Vui lòng thử lại sau 60 giây.',
});

/** General Admin API GCRA Limiter (replaces global apiLimiter collision). */
export const adminApiLimiter: RequestHandler = createGcraRateLimiter({
  name: 'admin_api',
  rate: 90,
  windowMs: 60 * 1000,
  burst: 30,
  bypassInternal: false,
  keyGenerator: defaultIdentityKey,
  code: 'ADMIN_API_RATE_LIMITED',
  message: 'Quá nhiều yêu cầu tới bảng điều khiển quản trị. Vui lòng giảm tần suất.',
});
