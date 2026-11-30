import crypto from 'crypto';
import net from 'net';
import jwt from 'jsonwebtoken';
import { Request, Response, NextFunction, RequestHandler } from 'express';
import { config } from '../config';
import { redisService } from '../services/redis.service';
import { adminTelemetryCollector } from '../modules/admin/adminTelemetry.collector';

export type RateLimitMode = 'enforce' | 'shadow';

export interface GcraPolicyConfig {
  /** Stable policy identifier used in Redis keys, headers, and Admin telemetry. */
  name: string;
  /** Sustained allowed units per windowMs. */
  rate: number;
  /** Window duration in milliseconds (e.g., 60_000 for 1 minute). */
  windowMs: number;
  /** Maximum immediate burst units allowed (defaults to rate when omitted). */
  burst?: number;
  /** Optional dynamic unit cost per request (defaults to 1). */
  cost?: number | ((req: Request) => number);
  /** Primary identity key resolver; defaults to verified userId -> normalized IP. */
  keyGenerator?: (req: Request) => string | string[];
  /** Optional bypass predicate (in addition to verified internal service bypass). */
  skip?: (req: Request) => boolean;
  /** Allow verified INTERNAL_SERVICE_TOKEN callers to bypass limiter (default: true). */
  bypassInternal?: boolean;
  /** Optional distributed concurrency cap (e.g., SSE AI streams). */
  maxConcurrent?: number;
  /** Lease TTL in ms for concurrency slots (default: 180_000). */
  concurrencyLeaseMs?: number;
  /** HTTP 429 response body code & message. */
  code?: string;
  message?: string;
  /** Override global RATE_LIMIT_MODE for security-critical policies if needed. */
  forceEnforce?: boolean;
  /** Optional injectable Redis-like evaluator (for unit tests). */
  storeOverride?: GcraStoreAdapter;
  /** Optional injectable clock in ms (for deterministic local GCRA unit tests). */
  nowProvider?: () => number;
}

export interface GcraDecision {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterMs: number;
  resetAfterMs: number;
  backend: 'redis' | 'local';
}

export interface ConcurrencyLeaseResult {
  acquired: boolean;
  active: number;
  retryAfterMs: number;
  leaseId: string;
  backend: 'redis' | 'local';
  release: () => Promise<void>;
}

export interface GcraStoreAdapter {
  evalGcra(
    key: string,
    emissionIntervalMs: number,
    burstToleranceMs: number,
    cost: number,
  ): Promise<GcraDecision | null>;
  acquireConcurrency?(
    key: string,
    maxConcurrent: number,
    leaseTtlMs: number,
    leaseId: string,
  ): Promise<{ acquired: boolean; active: number; retryAfterMs: number } | null>;
  releaseConcurrency?(key: string, leaseId: string): Promise<void>;
}

/**
 * Atomic Redis Lua GCRA (Generic Cell Rate Algorithm / Virtual Scheduling).
 *
 * State per key = 1 integer TAT (Theoretical Arrival Time in ms), ~64 bytes/key.
 * Uses Redis server TIME (immune to multi-node clock skew) and sets strict PEXPIRE
 * so keys vanish automatically when idle — safe on PROD Redis 512MB noeviction.
 */
export const GCRA_LUA_SCRIPT = `
local key = KEYS[1]
local emission = tonumber(ARGV[1])
local limit_ms = tonumber(ARGV[2])
local cost = tonumber(ARGV[3])

local now_t = redis.call('TIME')
local now = tonumber(now_t[1]) * 1000 + math.floor(tonumber(now_t[2]) / 1000)

local raw_tat = redis.call('GET', key)
local tat = raw_tat and tonumber(raw_tat) or now
if tat < now then
  tat = now
end

local increment = emission * cost
local new_tat = tat + increment
local allow_at = new_tat - limit_ms

if now < allow_at then
  local retry_after = math.max(1, math.ceil(allow_at - now))
  local reset_after = math.max(0, math.ceil(tat - now))
  return {0, 0, retry_after, reset_after}
end

local diff = new_tat - now
local remaining = math.max(0, math.floor((limit_ms - diff) / emission))
local reset_after = math.max(0, math.ceil(diff))
local ttl_ms = math.max(1000, reset_after + 1000)
redis.call('PSETEX', key, ttl_ms, tostring(math.ceil(new_tat)))

return {1, remaining, 0, reset_after}
`;

/**
 * Atomic Redis Lua Lease-Based Concurrency Semaphore.
 * Expired leases are purged on every acquire via ZREMRANGEBYSCORE so crashes never leak slots.
 */
export const CONCURRENCY_ACQUIRE_LUA_SCRIPT = `
local key = KEYS[1]
local max_conc = tonumber(ARGV[1])
local ttl_ms = tonumber(ARGV[2])
local lease_id = ARGV[3]

local now_t = redis.call('TIME')
local now = tonumber(now_t[1]) * 1000 + math.floor(tonumber(now_t[2]) / 1000)

redis.call('ZREMRANGEBYSCORE', key, '-inf', now)
local active = redis.call('ZCARD', key)

if active >= max_conc then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retry_after = 1000
  if oldest and oldest[2] then
    retry_after = math.max(1000, math.ceil(tonumber(oldest[2]) - now))
  end
  return {0, active, retry_after}
end

redis.call('ZADD', key, now + ttl_ms, lease_id)
redis.call('PEXPIRE', key, ttl_ms + 5000)
return {1, active + 1, 0}
`;

const MAX_LOCAL_GCRA_KEYS = 10_000;
const MAX_LOCAL_CONCURRENCY_KEYS = 5_000;
const LOCAL_SWEEP_INTERVAL_MS = 60_000;

interface LocalTatEntry {
  tat: number;
  expiresAt: number;
}

/**
 * Bounded LRU In-Memory GCRA & Concurrency Engine.
 * Used cleanly when Redis is offline/OOM or in unit tests without unbounded RAM growth.
 */
export class BoundedLocalGcraStore {
  private readonly tatMap = new Map<string, LocalTatEntry>();
  private readonly concMap = new Map<string, Map<string, number>>();
  private readonly maxKeys: number;
  private readonly sweepTimer: NodeJS.Timeout | null;

  constructor(maxKeys = MAX_LOCAL_GCRA_KEYS, enableSweep = true) {
    this.maxKeys = maxKeys;
    if (enableSweep) {
      this.sweepTimer = setInterval(() => this.sweepExpired(Date.now()), LOCAL_SWEEP_INTERVAL_MS);
      this.sweepTimer.unref();
    } else {
      this.sweepTimer = null;
    }
  }

  evaluate(
    key: string,
    emissionIntervalMs: number,
    burstToleranceMs: number,
    cost: number,
    burstLimit: number,
    nowMs = Date.now(),
  ): GcraDecision {
    const existing = this.tatMap.get(key);
    let tat = existing && existing.expiresAt > nowMs ? existing.tat : nowMs;
    if (tat < nowMs) tat = nowMs;

    const increment = emissionIntervalMs * cost;
    const newTat = tat + increment;
    const allowAt = newTat - burstToleranceMs;

    if (nowMs < allowAt) {
      return {
        allowed: false,
        limit: burstLimit,
        remaining: 0,
        retryAfterMs: Math.max(1, Math.ceil(allowAt - nowMs)),
        resetAfterMs: Math.max(0, Math.ceil(tat - nowMs)),
        backend: 'local',
      };
    }

    const diff = newTat - nowMs;
    const remaining = Math.max(0, Math.floor((burstToleranceMs - diff) / emissionIntervalMs));
    const resetAfterMs = Math.max(0, Math.ceil(diff));
    const expiresAt = nowMs + Math.max(1000, resetAfterMs + 1000);

    // Refresh LRU position
    if (this.tatMap.has(key)) {
      this.tatMap.delete(key);
    } else if (this.tatMap.size >= this.maxKeys) {
      const oldestKey = this.tatMap.keys().next().value;
      if (oldestKey !== undefined) {
        this.tatMap.delete(oldestKey);
      }
    }
    this.tatMap.set(key, { tat: Math.ceil(newTat), expiresAt });

    return {
      allowed: true,
      limit: burstLimit,
      remaining,
      retryAfterMs: 0,
      resetAfterMs,
      backend: 'local',
    };
  }

  acquireConcurrency(
    key: string,
    maxConcurrent: number,
    leaseTtlMs: number,
    leaseId: string,
    nowMs = Date.now(),
  ): { acquired: boolean; active: number; retryAfterMs: number } {
    let leases = this.concMap.get(key);
    if (!leases) {
      if (this.concMap.size >= MAX_LOCAL_CONCURRENCY_KEYS) {
        const oldestKey = this.concMap.keys().next().value;
        if (oldestKey !== undefined) this.concMap.delete(oldestKey);
      }
      leases = new Map<string, number>();
      this.concMap.set(key, leases);
    } else {
      // Refresh LRU position
      this.concMap.delete(key);
      this.concMap.set(key, leases);
    }

    let earliestExpiry = Infinity;
    for (const [id, expiry] of leases.entries()) {
      if (expiry <= nowMs) {
        leases.delete(id);
      } else if (expiry < earliestExpiry) {
        earliestExpiry = expiry;
      }
    }

    if (leases.size >= maxConcurrent) {
      const retryAfterMs = Number.isFinite(earliestExpiry)
        ? Math.max(1000, Math.ceil(earliestExpiry - nowMs))
        : 1000;
      return { acquired: false, active: leases.size, retryAfterMs };
    }

    leases.set(leaseId, nowMs + leaseTtlMs);
    return { acquired: true, active: leases.size, retryAfterMs: 0 };
  }

  releaseConcurrency(key: string, leaseId: string): void {
    const leases = this.concMap.get(key);
    if (!leases) return;
    leases.delete(leaseId);
    if (leases.size === 0) {
      this.concMap.delete(key);
    }
  }

  sweepExpired(nowMs = Date.now()): void {
    for (const [key, entry] of this.tatMap.entries()) {
      if (entry.expiresAt <= nowMs) this.tatMap.delete(key);
    }
    for (const [key, leases] of this.concMap.entries()) {
      for (const [id, expiry] of leases.entries()) {
        if (expiry <= nowMs) leases.delete(id);
      }
      if (leases.size === 0) this.concMap.delete(key);
    }
  }

  size(): number {
    return this.tatMap.size;
  }

  clear(): void {
    this.tatMap.clear();
    this.concMap.clear();
  }

  destroy(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
  }
}

export const defaultLocalGcraStore = new BoundedLocalGcraStore();

let gcraScriptSha: string | null = null;
let concScriptSha: string | null = null;

async function runRedisLua(
  script: string,
  cachedSha: string | null,
  setSha: (sha: string) => void,
  keys: string[],
  args: Array<string | number>,
): Promise<unknown> {
  if (!redisService.isConnected()) return null;
  const client = redisService.getClient();

  try {
    if (cachedSha) {
      return await client.evalsha(cachedSha, keys.length, ...keys, ...args);
    }
    const sha = (await client.script('LOAD', script)) as string;
    setSha(sha);
    return await client.evalsha(sha, keys.length, ...keys, ...args);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('NOSCRIPT')) {
      try {
        const sha = (await client.script('LOAD', script)) as string;
        setSha(sha);
        return await client.evalsha(sha, keys.length, ...keys, ...args);
      } catch {
        return null;
      }
    }
    // Never break requests or crash on Redis OOM/disconnect — gracefully degrade to local bounded LRU.
    return null;
  }
}

export const defaultRedisGcraStore: GcraStoreAdapter = {
  async evalGcra(key, emissionIntervalMs, burstToleranceMs, cost) {
    const res = (await runRedisLua(
      GCRA_LUA_SCRIPT,
      gcraScriptSha,
      (sha) => {
        gcraScriptSha = sha;
      },
      [key],
      [emissionIntervalMs, burstToleranceMs, cost],
    )) as [number, number, number, number] | null;

    if (!Array.isArray(res) || res.length < 4) return null;
    const burstLimit = Math.max(1, Math.round(burstToleranceMs / emissionIntervalMs));
    return {
      allowed: Number(res[0]) === 1,
      limit: burstLimit,
      remaining: Math.max(0, Number(res[1])),
      retryAfterMs: Math.max(0, Number(res[2])),
      resetAfterMs: Math.max(0, Number(res[3])),
      backend: 'redis',
    };
  },

  async acquireConcurrency(key, maxConcurrent, leaseTtlMs, leaseId) {
    const res = (await runRedisLua(
      CONCURRENCY_ACQUIRE_LUA_SCRIPT,
      concScriptSha,
      (sha) => {
        concScriptSha = sha;
      },
      [key],
      [maxConcurrent, leaseTtlMs, leaseId],
    )) as [number, number, number] | null;

    if (!Array.isArray(res) || res.length < 3) return null;
    return {
      acquired: Number(res[0]) === 1,
      active: Number(res[1]),
      retryAfterMs: Math.max(0, Number(res[2])),
    };
  },

  async releaseConcurrency(key, leaseId) {
    if (!redisService.isConnected()) return;
    try {
      await redisService.getClient().zrem(key, leaseId);
    } catch {
      // Lease will auto-expire via ZREMRANGEBYSCORE
    }
  },
};

/**
 * Expand compressed IPv6 and collapse to /64 network prefix so IPv6 hosts
 * cannot evade rate limits by rotating addresses within a single /64 allocation.
 */
export function normalizeIpAddress(rawIp: string | undefined | null): string {
  if (!rawIp || typeof rawIp !== 'string') return 'unknown';
  let ip = rawIp.trim();
  if (!ip) return 'unknown';

  // Strip IPv4-mapped IPv6 prefix
  if (ip.toLowerCase().startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  // Strip zone index (e.g., %eth0)
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) ip = ip.slice(0, zoneIdx);

  if (net.isIPv4(ip)) return ip;
  if (!net.isIPv6(ip)) return ip.slice(0, 64);

  // Normalize IPv6 to /64 prefix (first 4 hextets)
  const parts = ip.split('::');
  const left = parts[0] ? parts[0].split(':').filter(Boolean) : [];
  const right = parts.length > 1 && parts[1] ? parts[1].split(':').filter(Boolean) : [];
  const missing = Math.max(0, 8 - left.length - right.length);
  const full = [...left, ...Array(missing).fill('0'), ...right].slice(0, 8);
  const prefix = full.slice(0, 4).map((h) => h.toLowerCase().padStart(4, '0')).join(':');
  return `${prefix}::/64`;
}

export function extractClientIp(req: Request): string {
  const raw = req.ip || req.socket?.remoteAddress || 'unknown';
  return normalizeIpAddress(raw);
}

/**
 * Side-effect-free verified JWT userId extraction.
 * Works safely even when rate limiter middleware runs BEFORE route-local authMiddleware,
 * and rejects unsigned/forged tokens so attackers cannot spoof userId buckets.
 */
export function resolveVerifiedUserId(req: Request): string | null {
  const existingUserId = (req as { userId?: unknown }).userId;
  if (typeof existingUserId === 'string' && existingUserId.length > 0) {
    return existingUserId;
  }

  const adminSessionUserId = (req as { adminSession?: { userId?: unknown } }).adminSession?.userId;
  if (typeof adminSessionUserId === 'string' && adminSessionUserId.length > 0) {
    return adminSessionUserId;
  }

  const authHeader = req.headers?.authorization;
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    return null;
  }

  const token = authHeader.slice(7).trim();
  if (!token || token.length > 2048) return null;

  try {
    const decoded = jwt.verify(token, config.jwt.accessSecret) as { userId?: unknown; type?: unknown };
    if (typeof decoded?.userId === 'string' && decoded.userId.length > 0) {
      return decoded.userId;
    }
    return null;
  } catch {
    return null;
  }
}

export function isVerifiedInternalServiceRequest(req: Request): boolean {
  const expected = config.internalServiceToken;
  if (!expected) return false;
  const rawHeader =
    typeof req.header === 'function'
      ? req.header('x-internal-token')
      : (req.headers?.['x-internal-token'] as string | undefined);
  if (typeof rawHeader !== 'string' || rawHeader.length !== expected.length) {
    return false;
  }
  try {
    return crypto.timingSafeEqual(Buffer.from(rawHeader), Buffer.from(expected));
  } catch {
    return false;
  }
}

export function hashIdentityFragment(value: string): string {
  return crypto.createHash('sha256').update(value.trim().toLowerCase()).digest('hex').slice(0, 16);
}

export function defaultIdentityKey(req: Request): string {
  const userId = resolveVerifiedUserId(req);
  if (userId) return `u:${userId}`;
  return `ip:${extractClientIp(req)}`;
}

export function getGlobalRateLimitMode(): RateLimitMode {
  return config.rateLimit.mode;
}

export async function evaluateGcra(params: {
  policyName: string;
  identityKey: string;
  rate: number;
  windowMs: number;
  burst?: number;
  cost?: number;
  store?: GcraStoreAdapter;
  localStore?: BoundedLocalGcraStore;
  nowMs?: number;
}): Promise<GcraDecision> {
  const rate = Math.max(1, params.rate);
  const burst = Math.max(1, params.burst ?? rate);
  const cost = Math.max(1, Math.floor(params.cost ?? 1));
  const emissionIntervalMs = params.windowMs / rate;
  const burstToleranceMs = emissionIntervalMs * burst;
  const redisKey = `rl:v1:${params.policyName}:${params.identityKey}`;

  const adapter = params.store ?? defaultRedisGcraStore;
  const redisDecision = await adapter.evalGcra(redisKey, emissionIntervalMs, burstToleranceMs, cost);
  if (redisDecision) return redisDecision;

  const local = params.localStore ?? defaultLocalGcraStore;
  return local.evaluate(
    redisKey,
    emissionIntervalMs,
    burstToleranceMs,
    cost,
    burst,
    params.nowMs ?? Date.now(),
  );
}

export async function acquireConcurrencyLease(params: {
  policyName: string;
  identityKey: string;
  maxConcurrent: number;
  leaseTtlMs?: number;
  store?: GcraStoreAdapter;
  localStore?: BoundedLocalGcraStore;
  nowMs?: number;
}): Promise<ConcurrencyLeaseResult> {
  const leaseTtlMs = params.leaseTtlMs ?? 180_000;
  const leaseId = crypto.randomUUID();
  const redisKey = `rl:conc:v1:${params.policyName}:${params.identityKey}`;
  const adapter = params.store ?? defaultRedisGcraStore;
  const local = params.localStore ?? defaultLocalGcraStore;

  if (adapter.acquireConcurrency) {
    const redisRes = await adapter.acquireConcurrency(
      redisKey,
      params.maxConcurrent,
      leaseTtlMs,
      leaseId,
    );
    if (redisRes) {
      let released = false;
      return {
        acquired: redisRes.acquired,
        active: redisRes.active,
        retryAfterMs: redisRes.retryAfterMs,
        leaseId,
        backend: 'redis',
        release: async () => {
          if (released || !redisRes.acquired) return;
          released = true;
          await adapter.releaseConcurrency?.(redisKey, leaseId);
        },
      };
    }
  }

  const localRes = local.acquireConcurrency(
    redisKey,
    params.maxConcurrent,
    leaseTtlMs,
    leaseId,
    params.nowMs ?? Date.now(),
  );
  let released = false;
  return {
    acquired: localRes.acquired,
    active: localRes.active,
    retryAfterMs: localRes.retryAfterMs,
    leaseId,
    backend: 'local',
    release: async () => {
      if (released || !localRes.acquired) return;
      released = true;
      local.releaseConcurrency(redisKey, leaseId);
    },
  };
}

function setRateLimitHeaders(
  res: Response,
  policy: GcraPolicyConfig,
  decision: GcraDecision,
): void {
  if (typeof res.setHeader !== 'function') return;
  const windowSec = Math.max(1, Math.round(policy.windowMs / 1000));
  const burst = Math.max(1, policy.burst ?? policy.rate);
  const resetSec = Math.max(0, Math.ceil(decision.resetAfterMs / 1000));

  res.setHeader('RateLimit-Policy', `${policy.rate};w=${windowSec};burst=${burst}`);
  res.setHeader(
    'RateLimit',
    `limit=${decision.limit}, remaining=${decision.remaining}, reset=${resetSec}`,
  );
}

/**
 * Creates a production Express middleware backed by Atomic Redis Lua GCRA
 * with optional Lease-based Concurrency capping and IETF standard headers.
 */
export function createGcraRateLimiter(policy: GcraPolicyConfig): RequestHandler {
  const bypassInternal = policy.bypassInternal !== false;
  const burst = Math.max(1, policy.burst ?? policy.rate);
  const code = policy.code ?? 'RATE_LIMITED';
  const message = policy.message ?? 'Quá nhiều yêu cầu. Vui lòng thử lại sau giây lát.';

  return (req: Request, res: Response, next: NextFunction): void => {
    if (bypassInternal && isVerifiedInternalServiceRequest(req)) {
      next();
      return;
    }
    if (policy.skip && policy.skip(req)) {
      next();
      return;
    }

    const mode: RateLimitMode = policy.forceEnforce ? 'enforce' : getGlobalRateLimitMode();
    const rawKeys = policy.keyGenerator ? policy.keyGenerator(req) : defaultIdentityKey(req);
    const keys = (Array.isArray(rawKeys) ? rawKeys : [rawKeys]).filter(Boolean);
    const costValue =
      typeof policy.cost === 'function' ? policy.cost(req) : (policy.cost ?? 1);
    const cost = Math.max(1, Math.floor(costValue));

    const run = async (): Promise<void> => {
      let worstDecision: GcraDecision | null = null;
      let blockedKey: string | null = null;

      for (const k of keys) {
        const decision = await evaluateGcra({
          policyName: policy.name,
          identityKey: k,
          rate: policy.rate,
          windowMs: policy.windowMs,
          burst,
          cost,
          store: policy.storeOverride,
          nowMs: policy.nowProvider?.(),
        });

        if (!worstDecision || !decision.allowed || decision.remaining < worstDecision.remaining) {
          worstDecision = decision;
        }
        if (!decision.allowed) {
          blockedKey = k;
          break;
        }
      }

      if (worstDecision) {
        setRateLimitHeaders(res, policy, worstDecision);
      }

      if (worstDecision && !worstDecision.allowed) {
        const retryAfterSeconds = Math.max(1, Math.ceil(worstDecision.retryAfterMs / 1000));
        adminTelemetryCollector.recordRateLimitEvent({
          policy: policy.name,
          keyPreview: blockedKey ?? keys[0] ?? 'unknown',
          shadowOnly: mode === 'shadow',
          backend: worstDecision.backend,
          reason: 'GCRA',
        });

        if (mode === 'shadow') {
          if (typeof res.setHeader === 'function') {
            res.setHeader('X-RateLimit-Shadow-Blocked', '1');
            res.setHeader('X-RateLimit-Shadow-Policy', policy.name);
          }
          next();
          return;
        }

        if (typeof res.setHeader === 'function') {
          res.setHeader('Retry-After', String(retryAfterSeconds));
        }
        res.status(429).json({
          code,
          error: message,
          policy: policy.name,
          retryAfterSeconds,
        });
        return;
      }

      if (policy.maxConcurrent && policy.maxConcurrent > 0) {
        const concKey = keys[0] ?? defaultIdentityKey(req);
        const lease = await acquireConcurrencyLease({
          policyName: policy.name,
          identityKey: concKey,
          maxConcurrent: policy.maxConcurrent,
          leaseTtlMs: policy.concurrencyLeaseMs,
          store: policy.storeOverride,
          nowMs: policy.nowProvider?.(),
        });

        if (!lease.acquired) {
          const retryAfterSeconds = Math.max(1, Math.ceil(lease.retryAfterMs / 1000));
          adminTelemetryCollector.recordRateLimitEvent({
            policy: policy.name,
            keyPreview: concKey,
            shadowOnly: mode === 'shadow',
            backend: lease.backend,
            reason: 'CONCURRENCY',
          });

          if (mode === 'shadow') {
            if (typeof res.setHeader === 'function') {
              res.setHeader('X-RateLimit-Shadow-Blocked', '1');
              res.setHeader('X-RateLimit-Shadow-Policy', `${policy.name}:concurrency`);
            }
            next();
            return;
          }

          if (typeof res.setHeader === 'function') {
            res.setHeader('Retry-After', String(retryAfterSeconds));
          }
          res.status(429).json({
            code: 'CONCURRENCY_LIMIT_EXCEEDED',
            error: `Bạn đang có tối đa ${policy.maxConcurrent} tác vụ chạy song song. Vui lòng chờ tác vụ hiện tại hoàn tất.`,
            policy: policy.name,
            retryAfterSeconds,
          });
          return;
        }

        if (typeof res.on === 'function') {
          res.on('finish', () => {
            void lease.release();
          });
          res.on('close', () => {
            void lease.release();
          });
        } else {
          void lease.release();
        }
      }

      next();
    };

    void run().catch((err) => {
      console.warn(`[RateLimit:${policy.name}] Unexpected evaluator error, failing open:`, err);
      next();
    });
  };
}
