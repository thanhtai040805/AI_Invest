import net from 'net';
import { Request, Response, NextFunction } from 'express';
import { redisService } from '../../services/redis.service';
import {
  extractClientIp,
  isVerifiedInternalServiceRequest,
  normalizeIpAddress,
} from '../../middleware/gcraEngine';
import { hashClientIp } from './admin.crypto';

export const ALLOWED_BLOCK_DURATIONS_MIN = [15, 60, 1440, 10080] as const;
export type AllowedBlockDurationMin = (typeof ALLOWED_BLOCK_DURATIONS_MIN)[number];

export interface IpBlockRecord {
  ipHash: string;
  ipMasked: string;
  country: string;
  countryName: string;
  reason: string;
  blockedBy: string;
  blockedByRole: string;
  blockedAt: string;
  expiresAt: string;
  durationMinutes: AllowedBlockDurationMin;
  blockedHits: number;
}

export interface ActiveIpBlockItem extends IpBlockRecord {
  remainingSeconds: number;
}

const REDIS_BAN_PREFIX = 'rl:ban:v1:';
const REDIS_BAN_INDEX_KEY = 'rl:ban:v1:index';
const MAX_LOCAL_BANS = 1_000;
const MAX_CLEAN_IP_CACHE = 4_000;
const CLEAN_IP_TTL_MS = 5_000;

export function maskIpDisplay(ip: string): string {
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

export function isProtectedLoopbackIp(rawIp: string | undefined | null): boolean {
  const normalized = normalizeIpAddress(rawIp);
  if (
    normalized === 'unknown' ||
    normalized === 'localhost' ||
    normalized === '127.0.0.1' ||
    normalized.startsWith('127.') ||
    normalized === '0.0.0.0' ||
    normalized === '::1' ||
    normalized === '0000:0000:0000:0000::/64'
  ) {
    return true;
  }
  return false;
}

export function computeBanIpHash(rawIp: string | undefined | null): string {
  const normalized = normalizeIpAddress(rawIp);
  return hashClientIp(normalized);
}

function isProtectedLoopbackHash(ipHash: string): boolean {
  return (
    ipHash === computeBanIpHash('127.0.0.1') ||
    ipHash === computeBanIpHash('::1') ||
    ipHash === computeBanIpHash('0.0.0.0') ||
    ipHash === computeBanIpHash('unknown')
  );
}

function makeHttpError(statusCode: number, code: string, message: string): Error {
  return Object.assign(new Error(message), { statusCode, code });
}

class IpBlockService {
  private readonly localBans = new Map<string, IpBlockRecord>();
  private readonly blockedHitCounters = new Map<string, number>();
  private readonly cleanIpCache = new Map<string, number>();

  private rememberCleanIp(ipHash: string, nowMs: number): void {
    if (!this.cleanIpCache.has(ipHash) && this.cleanIpCache.size >= MAX_CLEAN_IP_CACHE) {
      const oldest = this.cleanIpCache.keys().next().value;
      if (oldest) this.cleanIpCache.delete(oldest);
    }
    this.cleanIpCache.set(ipHash, nowMs + CLEAN_IP_TTL_MS);
  }

  private setLocalBan(record: IpBlockRecord): void {
    this.cleanIpCache.delete(record.ipHash);
    if (this.localBans.has(record.ipHash)) {
      this.localBans.delete(record.ipHash);
    } else if (this.localBans.size >= MAX_LOCAL_BANS) {
      const oldest = this.localBans.keys().next().value;
      if (oldest) this.localBans.delete(oldest);
    }
    this.localBans.set(record.ipHash, record);
  }

  private bumpBlockedHit(ipHash: string): void {
    const next = (this.blockedHitCounters.get(ipHash) ?? 0) + 1;
    this.blockedHitCounters.set(ipHash, next);
    if (this.blockedHitCounters.size > MAX_LOCAL_BANS) {
      const oldest = this.blockedHitCounters.keys().next().value;
      if (oldest) this.blockedHitCounters.delete(oldest);
    }
  }

  async blockIp(params: {
    ipHash?: string;
    rawIp?: string;
    ipMasked?: string;
    country?: string;
    countryName?: string;
    durationMinutes: number;
    reason: string;
    actorEmailMask: string;
    actorRole: string;
    actorSessionIpHash: string;
    actorRequestIp: string;
    nowMs?: number;
  }): Promise<IpBlockRecord> {
    if (!(ALLOWED_BLOCK_DURATIONS_MIN as readonly number[]).includes(params.durationMinutes)) {
      throw makeHttpError(
        400,
        'INVALID_BLOCK_DURATION',
        'Thời lượng chặn tạm chỉ hỗ trợ 15 phút, 1 giờ, 24 giờ hoặc 7 ngày.',
      );
    }

    const durationMinutes = params.durationMinutes as AllowedBlockDurationMin;
    const cleanReason = params.reason.trim();
    if (cleanReason.length < 4 || cleanReason.length > 300) {
      throw makeHttpError(400, 'INVALID_REASON', 'Vui lòng nhập lý do chặn IP (4–300 ký tự).');
    }

    const actorRequestHash = computeBanIpHash(params.actorRequestIp);
    let targetHash = '';
    let ipMasked = params.ipMasked?.trim() || 'Ẩn danh';

    if (params.rawIp && params.rawIp.trim().length > 0) {
      const candidate = params.rawIp.trim();
      const stripped = candidate.toLowerCase().startsWith('::ffff:') ? candidate.slice(7) : candidate;
      if (net.isIP(stripped) === 0) {
        throw makeHttpError(400, 'INVALID_IP_ADDRESS', 'Địa chỉ IPv4/IPv6 không hợp lệ.');
      }
      if (isProtectedLoopbackIp(stripped)) {
        throw makeHttpError(
          400,
          'LOOPBACK_BLOCK_FORBIDDEN',
          'Không được phép chặn địa chỉ nội bộ / loopback (127.0.0.1 / ::1).',
        );
      }
      targetHash = computeBanIpHash(stripped);
      ipMasked = maskIpDisplay(normalizeIpAddress(stripped));
    } else if (params.ipHash && /^[a-f0-9]{64}$/i.test(params.ipHash.trim())) {
      targetHash = params.ipHash.trim().toLowerCase();
      if (isProtectedLoopbackHash(targetHash)) {
        throw makeHttpError(
          400,
          'LOOPBACK_BLOCK_FORBIDDEN',
          'Không được phép chặn địa chỉ nội bộ / loopback (127.0.0.1 / ::1).',
        );
      }
    } else {
      throw makeHttpError(400, 'INVALID_IP_TARGET', 'Thiếu mã định danh IP hợp lệ để tạm chặn.');
    }

    // Hard Anti-Self-Lockout Guard
    if (targetHash === actorRequestHash || targetHash === params.actorSessionIpHash) {
      throw makeHttpError(
        400,
        'SELF_LOCKOUT_FORBIDDEN',
        'Không thể tự chặn địa chỉ IP của chính phiên quản trị đang đăng nhập.',
      );
    }

    const nowMs = params.nowMs ?? Date.now();
    const ttlSeconds = durationMinutes * 60;
    const expiresAtMs = nowMs + ttlSeconds * 1000;
    const country = (params.country ?? 'UNK').trim().toUpperCase().slice(0, 8) || 'UNK';
    const countryName = (params.countryName ?? 'Không rõ').trim().slice(0, 64) || 'Không rõ';

    const record: IpBlockRecord = {
      ipHash: targetHash,
      ipMasked: ipMasked.slice(0, 40),
      country,
      countryName,
      reason: cleanReason,
      blockedBy: params.actorEmailMask,
      blockedByRole: params.actorRole,
      blockedAt: new Date(nowMs).toISOString(),
      expiresAt: new Date(expiresAtMs).toISOString(),
      durationMinutes,
      blockedHits: this.blockedHitCounters.get(targetHash) ?? 0,
    };

    this.setLocalBan(record);

    if (redisService.isConnected()) {
      try {
        const client = redisService.getClient();
        const key = `${REDIS_BAN_PREFIX}${targetHash}`;
        await client.set(key, JSON.stringify(record), 'EX', ttlSeconds);
        await client.sadd(REDIS_BAN_INDEX_KEY, targetHash);
      } catch {
        // Local bounded fallback already holds the active ban cleanly.
      }
    }

    return record;
  }

  async unblockIp(ipHashRaw: string): Promise<{ removed: boolean; record: IpBlockRecord | null }> {
    const ipHash = ipHashRaw.trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(ipHash)) {
      throw makeHttpError(400, 'INVALID_IP_HASH', 'Mã định danh IP không hợp lệ.');
    }

    let existing = this.localBans.get(ipHash) ?? null;
    this.localBans.delete(ipHash);
    this.blockedHitCounters.delete(ipHash);
    this.cleanIpCache.delete(ipHash);

    let removedFromRedis = false;
    if (redisService.isConnected()) {
      try {
        const client = redisService.getClient();
        const key = `${REDIS_BAN_PREFIX}${ipHash}`;
        const raw = await client.get(key);
        if (raw && !existing) {
          existing = JSON.parse(raw) as IpBlockRecord;
        }
        const delCount = await client.del(key);
        await client.srem(REDIS_BAN_INDEX_KEY, ipHash);
        removedFromRedis = delCount > 0;
      } catch {
        // Ignore transient Redis error; local entry already removed.
      }
    }

    return {
      removed: Boolean(existing || removedFromRedis),
      record: existing,
    };
  }

  async checkIpBlocked(rawIp: string, nowMs = Date.now()): Promise<IpBlockRecord | null> {
    if (isProtectedLoopbackIp(rawIp)) return null;
    const ipHash = computeBanIpHash(rawIp);

    const cleanUntil = this.cleanIpCache.get(ipHash);
    if (cleanUntil !== undefined) {
      if (nowMs < cleanUntil && !this.localBans.has(ipHash)) {
        return null;
      }
      this.cleanIpCache.delete(ipHash);
    }

    if (redisService.isConnected()) {
      try {
        const raw = await redisService.getClient().get(`${REDIS_BAN_PREFIX}${ipHash}`);
        if (!raw) {
          this.localBans.delete(ipHash);
          this.rememberCleanIp(ipHash, nowMs);
          return null;
        }
        const rec = JSON.parse(raw) as IpBlockRecord;
        if (new Date(rec.expiresAt).getTime() <= nowMs) {
          this.rememberCleanIp(ipHash, nowMs);
          return null;
        }
        this.bumpBlockedHit(ipHash);
        return {
          ...rec,
          blockedHits: Math.max(rec.blockedHits, this.blockedHitCounters.get(ipHash) ?? 0),
        };
      } catch {
        // Degrade gracefully to local bounded map if Redis hiccups.
      }
    }

    const local = this.localBans.get(ipHash);
    if (!local) return null;
    if (new Date(local.expiresAt).getTime() <= nowMs) {
      this.localBans.delete(ipHash);
      return null;
    }
    this.bumpBlockedHit(ipHash);
    local.blockedHits = this.blockedHitCounters.get(ipHash) ?? local.blockedHits + 1;
    return local;
  }

  async listActiveBans(nowMs = Date.now()): Promise<ActiveIpBlockItem[]> {
    const items: ActiveIpBlockItem[] = [];

    if (redisService.isConnected()) {
      try {
        const client = redisService.getClient();
        const hashes = await client.smembers(REDIS_BAN_INDEX_KEY);
        if (hashes.length === 0) return [];
        const keys = hashes.map((h) => `${REDIS_BAN_PREFIX}${h}`);
        const rawValues = await client.mget(...keys);
        const staleHashes: string[] = [];

        for (let i = 0; i < hashes.length; i += 1) {
          const raw = rawValues[i];
          if (!raw) {
            staleHashes.push(hashes[i]);
            continue;
          }
          try {
            const rec = JSON.parse(raw) as IpBlockRecord;
            const remainingSeconds = Math.max(
              0,
              Math.ceil((new Date(rec.expiresAt).getTime() - nowMs) / 1000),
            );
            if (remainingSeconds <= 0) {
              staleHashes.push(hashes[i]);
              continue;
            }
            items.push({
              ...rec,
              blockedHits: Math.max(rec.blockedHits, this.blockedHitCounters.get(rec.ipHash) ?? 0),
              remainingSeconds,
            });
          } catch {
            staleHashes.push(hashes[i]);
          }
        }

        if (staleHashes.length > 0) {
          await client.srem(REDIS_BAN_INDEX_KEY, ...staleHashes).catch(() => {});
        }

        items.sort((a, b) => (a.blockedAt < b.blockedAt ? 1 : -1));
        return items;
      } catch {
        // Fall through to local bounded map.
      }
    }

    for (const [hash, rec] of this.localBans.entries()) {
      const remainingSeconds = Math.max(
        0,
        Math.ceil((new Date(rec.expiresAt).getTime() - nowMs) / 1000),
      );
      if (remainingSeconds <= 0) {
        this.localBans.delete(hash);
        continue;
      }
      items.push({
        ...rec,
        blockedHits: Math.max(rec.blockedHits, this.blockedHitCounters.get(hash) ?? 0),
        remainingSeconds,
      });
    }

    items.sort((a, b) => (a.blockedAt < b.blockedAt ? 1 : -1));
    return items;
  }

  /** Helper for unit tests to isolate local in-memory state. */
  clearLocalStateForTests(): void {
    this.localBans.clear();
    this.blockedHitCounters.clear();
  }

  /**
   * Express guard middleware: immediately rejects temporarily blocked IPs with HTTP 403
   * on all public/user APIs while ALWAYS keeping `/api/v1/admin/*`, `/api/health*`, and
   * verified internal service callers reachable (anti-lockout invariant).
   */
  middleware = (req: Request, res: Response, next: NextFunction): void => {
    const pathOnly = (req.originalUrl || req.path || '/').split('?')[0];
    if (
      pathOnly === '/api/health' ||
      pathOnly === '/api/health/detailed' ||
      pathOnly === '/api/v1/admin' ||
      pathOnly.startsWith('/api/v1/admin/') ||
      isVerifiedInternalServiceRequest(req)
    ) {
      next();
      return;
    }

    const clientIp = extractClientIp(req);
    void this.checkIpBlocked(clientIp)
      .then((ban) => {
        if (!ban) {
          next();
          return;
        }
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((new Date(ban.expiresAt).getTime() - Date.now()) / 1000),
        );
        if (typeof res.setHeader === 'function') {
          res.setHeader('Retry-After', String(retryAfterSeconds));
        }
        res.status(403).json({
          code: 'IP_BLOCKED',
          error: 'Địa chỉ IP của bạn đang bị tạm khóa truy cập do vi phạm chính sách bảo mật.',
          expiresAt: ban.expiresAt,
          retryAfterSeconds,
        });
      })
      .catch(() => {
        next();
      });
  };
}

export const ipBlockService = new IpBlockService();
