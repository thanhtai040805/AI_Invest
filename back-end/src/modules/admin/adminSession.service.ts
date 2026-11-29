import crypto from 'crypto';
import { Request, Response } from 'express';
import { redisService } from '../../services/redis.service';
import { parseCookiesHeader } from './admin.crypto';
import {
  AdminMfaChallenge,
  AdminRole,
  AdminSessionRecord,
  StepUpGrantRecord,
} from './admin.types';

export const ADMIN_HOST_COOKIE = '__Host-aiinvest_admin_sid';
export const ADMIN_DEV_COOKIE = 'aiinvest_admin_sid';
export const ADMIN_IDLE_TTL_MS = 10 * 60 * 1000;
export const ADMIN_ABSOLUTE_TTL_MS = 4 * 60 * 60 * 1000;
export const MFA_CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const STEP_UP_SUDO_TTL_MS = 180 * 1000;

const SESS_PREFIX = 'admin:sess:v1:';
const USER_SESS_SET_PREFIX = 'admin:user_sessions:v1:';
const CHAL_PREFIX = 'admin:mfa_chal:v1:';
const SUDO_PREFIX = 'admin:sudo:v1:';
const PII_RATE_PREFIX = 'admin:pii_unmask_hr:v1:';

function isSecureTransport(req: Request): boolean {
  if (req.secure) return true;
  const proto = req.headers['x-forwarded-proto'];
  if (typeof proto === 'string') {
    return proto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}

export class AdminSessionService {
  private readonly memSessions = new Map<string, AdminSessionRecord>();
  private readonly memChallenges = new Map<string, AdminMfaChallenge>();
  private readonly memStepUp = new Map<string, StepUpGrantRecord>();
  private readonly memPiiCounter = new Map<string, { count: number; expiresAtMs: number }>();

  get storeMode(): 'redis' | 'memory_degraded' {
    return redisService.isConnected() ? 'redis' : 'memory_degraded';
  }

  readSessionIdFromRequest(req: Request): string | null {
    const cookies = parseCookiesHeader(req.headers.cookie);
    return cookies[ADMIN_HOST_COOKIE] ?? cookies[ADMIN_DEV_COOKIE] ?? null;
  }

  setSessionCookie(req: Request, res: Response, sessionId: string): void {
    const secure = isSecureTransport(req);
    const maxAgeSec = Math.floor(ADMIN_ABSOLUTE_TTL_MS / 1000);
    if (secure) {
      // RFC 6265bis __Host- cookie: Secure, Path=/, NO Domain attribute
      res.append(
        'Set-Cookie',
        `${ADMIN_HOST_COOKIE}=${encodeURIComponent(sessionId)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=Strict`,
      );
    } else {
      res.append(
        'Set-Cookie',
        `${ADMIN_DEV_COOKIE}=${encodeURIComponent(sessionId)}; Path=/api/v1/admin; Max-Age=${maxAgeSec}; HttpOnly; SameSite=Strict`,
      );
    }
  }

  clearSessionCookies(res: Response): void {
    res.append(
      'Set-Cookie',
      `${ADMIN_HOST_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`,
    );
    res.append(
      'Set-Cookie',
      `${ADMIN_DEV_COOKIE}=; Path=/api/v1/admin; Max-Age=0; HttpOnly; SameSite=Strict`,
    );
  }

  async createMfaChallenge(params: {
    userId: string;
    email: string;
    displayName: string | null;
    role: AdminRole;
    purpose: 'LOGIN' | 'WEBAUTHN_ENROLL' | 'STEP_UP';
    ipHash: string;
    uaHash: string;
    actionType?: string;
    payloadSha256?: string;
  }): Promise<AdminMfaChallenge> {
    const record: AdminMfaChallenge = {
      challengeId: crypto.randomUUID(),
      userId: params.userId,
      email: params.email,
      displayName: params.displayName,
      role: params.role,
      purpose: params.purpose,
      webauthnChallenge: crypto.randomBytes(32).toString('base64url'),
      actionType: params.actionType,
      payloadSha256: params.payloadSha256,
      ipHash: params.ipHash,
      uaHash: params.uaHash,
      expiresAtMs: Date.now() + MFA_CHALLENGE_TTL_MS,
    };

    if (redisService.isConnected()) {
      await redisService.setCache(
        `${CHAL_PREFIX}${record.challengeId}`,
        record,
        Math.ceil(MFA_CHALLENGE_TTL_MS / 1000),
      );
    } else {
      this.memChallenges.set(record.challengeId, record);
    }
    return record;
  }

  async consumeMfaChallenge(challengeId: string): Promise<AdminMfaChallenge | null> {
    const key = `${CHAL_PREFIX}${challengeId}`;
    let record: AdminMfaChallenge | null = null;
    if (redisService.isConnected()) {
      record = await redisService.getCache<AdminMfaChallenge>(key);
      if (record) {
        await redisService.deleteCache(key);
      }
    } else {
      record = this.memChallenges.get(challengeId) ?? null;
      this.memChallenges.delete(challengeId);
    }
    if (!record || record.expiresAtMs <= Date.now()) {
      return null;
    }
    return record;
  }

  async createSession(params: {
    userId: string;
    emailMask: string;
    displayName: string | null;
    role: AdminRole;
    ipHash: string;
    uaHash: string;
    mfaMethod: 'WEBAUTHN' | 'TOTP';
    credentialId: string;
  }): Promise<AdminSessionRecord> {
    const now = Date.now();
    const record: AdminSessionRecord = {
      sessionId: crypto.randomBytes(32).toString('base64url'),
      userId: params.userId,
      emailMask: params.emailMask,
      displayName: params.displayName,
      role: params.role,
      csrfToken: crypto.randomBytes(24).toString('base64url'),
      ipHash: params.ipHash,
      uaHash: params.uaHash,
      mfaMethod: params.mfaMethod,
      credentialId: params.credentialId,
      createdAtMs: now,
      lastActiveAtMs: now,
      expiresAtMs: now + ADMIN_ABSOLUTE_TTL_MS,
    };

    await this.persistSession(record);
    return record;
  }

  private async persistSession(record: AdminSessionRecord): Promise<void> {
    const remainingSec = Math.max(1, Math.ceil((record.expiresAtMs - Date.now()) / 1000));
    if (redisService.isConnected()) {
      const client = redisService.getClient();
      await client
        .multi()
        .set(`${SESS_PREFIX}${record.sessionId}`, JSON.stringify(record), 'EX', remainingSec)
        .sadd(`${USER_SESS_SET_PREFIX}${record.userId}`, record.sessionId)
        .expire(`${USER_SESS_SET_PREFIX}${record.userId}`, Math.ceil(ADMIN_ABSOLUTE_TTL_MS / 1000))
        .exec();
    } else {
      this.memSessions.set(record.sessionId, record);
    }
  }

  async getAndTouchSession(
    sessionId: string,
    ipHash: string,
    uaHash: string,
  ): Promise<AdminSessionRecord | null> {
    const now = Date.now();
    let record: AdminSessionRecord | null = null;
    if (redisService.isConnected()) {
      record = await redisService.getCache<AdminSessionRecord>(`${SESS_PREFIX}${sessionId}`);
    } else {
      record = this.memSessions.get(sessionId) ?? null;
    }

    if (!record) return null;

    if (
      now >= record.expiresAtMs ||
      now - record.lastActiveAtMs > ADMIN_IDLE_TTL_MS ||
      record.ipHash !== ipHash ||
      record.uaHash !== uaHash
    ) {
      await this.revokeSession(sessionId, record.userId);
      return null;
    }

    record.lastActiveAtMs = now;
    await this.persistSession(record);
    return record;
  }

  async revokeSession(sessionId: string, userId?: string): Promise<void> {
    if (redisService.isConnected()) {
      const client = redisService.getClient();
      await client.del(`${SESS_PREFIX}${sessionId}`);
      if (userId) {
        await client.srem(`${USER_SESS_SET_PREFIX}${userId}`, sessionId);
      }
    } else {
      this.memSessions.delete(sessionId);
    }
  }

  async revokeAllSessionsForUser(userId: string): Promise<number> {
    if (redisService.isConnected()) {
      const client = redisService.getClient();
      const sids = await client.smembers(`${USER_SESS_SET_PREFIX}${userId}`);
      if (sids.length > 0) {
        await client.del(...sids.map((s) => `${SESS_PREFIX}${s}`));
      }
      await client.del(`${USER_SESS_SET_PREFIX}${userId}`);
      return sids.length;
    }

    let revoked = 0;
    for (const [sid, rec] of this.memSessions.entries()) {
      if (rec.userId === userId) {
        this.memSessions.delete(sid);
        revoked += 1;
      }
    }
    return revoked;
  }

  async listActiveAdminSessions(): Promise<Array<Omit<AdminSessionRecord, 'csrfToken'>>> {
    const now = Date.now();
    const out: Array<Omit<AdminSessionRecord, 'csrfToken'>> = [];

    if (redisService.isConnected()) {
      const client = redisService.getClient();
      let cursor = '0';
      const keys: string[] = [];
      do {
        const [nextCursor, batch] = await client.scan(cursor, 'MATCH', `${SESS_PREFIX}*`, 'COUNT', 100);
        cursor = nextCursor;
        keys.push(...batch);
      } while (cursor !== '0');

      const records = await redisService.getCacheMany<AdminSessionRecord>(keys);
      for (const rec of records) {
        if (rec && rec.expiresAtMs > now && now - rec.lastActiveAtMs <= ADMIN_IDLE_TTL_MS) {
          const { csrfToken: _csrf, ...publicSession } = rec;
          out.push(publicSession);
        }
      }
    } else {
      for (const rec of this.memSessions.values()) {
        if (rec.expiresAtMs > now && now - rec.lastActiveAtMs <= ADMIN_IDLE_TTL_MS) {
          const { csrfToken: _csrf, ...publicSession } = rec;
          out.push(publicSession);
        }
      }
    }

    return out.sort((a, b) => b.lastActiveAtMs - a.lastActiveAtMs);
  }

  async issueStepUpGrant(params: {
    sessionId: string;
    userId: string;
    actionType: string;
    payloadSha256: string;
  }): Promise<StepUpGrantRecord> {
    const grant: StepUpGrantRecord = {
      token: crypto.randomBytes(24).toString('base64url'),
      sessionId: params.sessionId,
      userId: params.userId,
      actionType: params.actionType,
      payloadSha256: params.payloadSha256,
      expiresAtMs: Date.now() + STEP_UP_SUDO_TTL_MS,
    };

    if (redisService.isConnected()) {
      await redisService.setCache(
        `${SUDO_PREFIX}${grant.token}`,
        grant,
        Math.ceil(STEP_UP_SUDO_TTL_MS / 1000),
      );
    } else {
      this.memStepUp.set(grant.token, grant);
    }
    return grant;
  }

  async consumeStepUpGrant(params: {
    token: string;
    sessionId: string;
    userId: string;
    expectedActionType: string;
    expectedPayloadSha256: string;
  }): Promise<boolean> {
    const key = `${SUDO_PREFIX}${params.token}`;
    let grant: StepUpGrantRecord | null = null;
    if (redisService.isConnected()) {
      grant = await redisService.getCache<StepUpGrantRecord>(key);
      if (grant) {
        await redisService.deleteCache(key);
      }
    } else {
      grant = this.memStepUp.get(params.token) ?? null;
      this.memStepUp.delete(params.token);
    }

    if (!grant || grant.expiresAtMs <= Date.now()) {
      return false;
    }

    return (
      grant.sessionId === params.sessionId &&
      grant.userId === params.userId &&
      grant.actionType === params.expectedActionType &&
      grant.payloadSha256 === params.expectedPayloadSha256
    );
  }

  async checkAndIncrementPiiUnmaskQuota(adminUserId: string, maxPerHour = 20): Promise<{
    allowed: boolean;
    remaining: number;
  }> {
    const hourSlot = Math.floor(Date.now() / 3_600_000);
    const key = `${PII_RATE_PREFIX}${adminUserId}:${hourSlot}`;
    if (redisService.isConnected()) {
      const client = redisService.getClient();
      const current = await client.incr(key);
      if (current === 1) {
        await client.expire(key, 3660);
      }
      return {
        allowed: current <= maxPerHour,
        remaining: Math.max(0, maxPerHour - current),
      };
    }

    const now = Date.now();
    const existing = this.memPiiCounter.get(key);
    const nextCount = existing && existing.expiresAtMs > now ? existing.count + 1 : 1;
    this.memPiiCounter.set(key, { count: nextCount, expiresAtMs: now + 3_600_000 });
    return {
      allowed: nextCount <= maxPerHour,
      remaining: Math.max(0, maxPerHour - nextCount),
    };
  }
}

export const adminSessionService = new AdminSessionService();
