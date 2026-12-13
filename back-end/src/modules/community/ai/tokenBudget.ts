/**
 * Daily ICT per-purpose LLM token budget guard & Redis telemetry counters.
 * Enforces hard ceilings so Community AI never exhausts the shared free pool,
 * with zero silent bypasses and zero extra PostgreSQL log tables.
 */

import { config } from '../../../config';
import { redisService } from '../../../services/redis.service';

export type CommunityAiPurpose =
  | 'triage'
  | 'ai_post'
  | 'ai_reply'
  | 'deep_system'
  | 'deep_user';

export interface TokenBudgetCaps {
  triage: number;
  ai_post: number;
  ai_reply: number;
  deep_system: number;
  deep_user: number;
  total: number;
}

export interface TokenBudgetStore {
  get(key: string): Promise<string | null>;
  incrBy(key: string, amount: number, ttlSeconds: number): Promise<number>;
}

const TOKEN_KEY_TTL_SEC = 48 * 60 * 60;
const TELEMETRY_KEY_TTL_SEC = 35 * 24 * 60 * 60;
const ICT_DAY_FORMATTER = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });

export function getIctDayKey(now: Date = new Date()): string {
  return ICT_DAY_FORMATTER.format(now);
}

export function getDefaultTokenBudgetCaps(totalCap = config.communityDesk.dailyTokenCap): TokenBudgetCaps {
  const safeTotal = Math.max(100_000, totalCap);
  const scale = safeTotal / 1_600_000;
  return {
    triage: Math.round(450_000 * scale),
    ai_post: Math.round(150_000 * scale),
    ai_reply: Math.round(120_000 * scale),
    deep_system: Math.round(120_000 * scale),
    deep_user: Math.round(600_000 * scale),
    total: safeTotal,
  };
}

class MemoryTokenBudgetStore implements TokenBudgetStore {
  private readonly map = new Map<string, number>();

  async get(key: string): Promise<string | null> {
    const val = this.map.get(key);
    return val === undefined ? null : String(val);
  }

  async incrBy(key: string, amount: number): Promise<number> {
    const next = (this.map.get(key) ?? 0) + amount;
    this.map.set(key, next);
    return next;
  }
}

const fallbackMemoryStore = new MemoryTokenBudgetStore();

const defaultRedisBudgetStore: TokenBudgetStore = {
  async get(key: string): Promise<string | null> {
    if (redisService.isConnected()) {
      return redisService.getClient().get(key);
    }
    return fallbackMemoryStore.get(key);
  },
  async incrBy(key: string, amount: number, ttlSeconds: number): Promise<number> {
    if (redisService.isConnected()) {
      const client = redisService.getClient();
      const next = await client.incrby(key, amount);
      await client.expire(key, ttlSeconds);
      return next;
    }
    return fallbackMemoryStore.incrBy(key, amount);
  },
};

export interface TokenBudgetSnapshot {
  dayIct: string;
  caps: TokenBudgetCaps;
  used: Record<CommunityAiPurpose | 'total', number>;
}

export class CommunityTokenBudget {
  private readonly store: TokenBudgetStore;
  private readonly caps: TokenBudgetCaps;
  private readonly nowFn: () => Date;

  constructor(deps: { store?: TokenBudgetStore; caps?: Partial<TokenBudgetCaps>; nowFn?: () => Date } = {}) {
    this.store = deps.store ?? defaultRedisBudgetStore;
    const defaults = getDefaultTokenBudgetCaps(deps.caps?.total);
    this.caps = { ...defaults, ...deps.caps };
    this.nowFn = deps.nowFn ?? (() => new Date());
  }

  private purposeKey(dayIct: string, purpose: CommunityAiPurpose): string {
    return `community:llm:tokens:${dayIct}:${purpose}`;
  }

  private totalKey(dayIct: string): string {
    return `community:llm:tokens:${dayIct}:total`;
  }

  async reserve(purpose: CommunityAiPurpose, estimateTokens: number): Promise<boolean> {
    const safeEstimate = Math.max(0, Math.ceil(estimateTokens));
    const dayIct = getIctDayKey(this.nowFn());
    const [purposeRaw, totalRaw] = await Promise.all([
      this.store.get(this.purposeKey(dayIct, purpose)),
      this.store.get(this.totalKey(dayIct)),
    ]);
    const purposeUsed = Number(purposeRaw ?? 0) || 0;
    const totalUsed = Number(totalRaw ?? 0) || 0;

    if (purposeUsed + safeEstimate > this.caps[purpose] || totalUsed + safeEstimate > this.caps.total) {
      console.warn(
        `[CommunityBudget] EXHAUSTED purpose=${purpose} day=${dayIct} purposeUsed=${purposeUsed}/${this.caps[purpose]} totalUsed=${totalUsed}/${this.caps.total} estimate=${safeEstimate}`,
      );
      await this.recordCounter(purpose, 'skip', 'BUDGET_EXHAUSTED');
      return false;
    }
    return true;
  }

  async commit(purpose: CommunityAiPurpose, promptTokens: number, completionTokens: number): Promise<number> {
    const delta = Math.max(0, Math.round(promptTokens + completionTokens));
    if (delta <= 0) return 0;
    const dayIct = getIctDayKey(this.nowFn());
    await Promise.all([
      this.store.incrBy(this.purposeKey(dayIct, purpose), delta, TOKEN_KEY_TTL_SEC),
      this.store.incrBy(this.totalKey(dayIct), delta, TOKEN_KEY_TTL_SEC),
    ]);
    return delta;
  }

  async recordCounter(
    purpose: CommunityAiPurpose,
    outcome: 'ok' | 'fail' | 'skip',
    reason?: string,
  ): Promise<void> {
    const dayIct = getIctDayKey(this.nowFn());
    const baseKey = `community:ai:${dayIct}:${purpose}:${outcome}`;
    await this.store.incrBy(baseKey, 1, TELEMETRY_KEY_TTL_SEC).catch(() => {});
    if (reason) {
      const cleanReason = reason.replace(/[^A-Za-z0-9_:-]/g, '_').slice(0, 64);
      await this.store
        .incrBy(`community:ai:${dayIct}:${purpose}:reason:${cleanReason}`, 1, TELEMETRY_KEY_TTL_SEC)
        .catch(() => {});
    }
  }

  async getSnapshot(dayIct: string = getIctDayKey(this.nowFn())): Promise<TokenBudgetSnapshot> {
    const purposes: CommunityAiPurpose[] = ['triage', 'ai_post', 'ai_reply', 'deep_system', 'deep_user'];
    const rawValues = await Promise.all([
      ...purposes.map((p) => this.store.get(this.purposeKey(dayIct, p))),
      this.store.get(this.totalKey(dayIct)),
    ]);
    return {
      dayIct,
      caps: { ...this.caps },
      used: {
        triage: Number(rawValues[0] ?? 0) || 0,
        ai_post: Number(rawValues[1] ?? 0) || 0,
        ai_reply: Number(rawValues[2] ?? 0) || 0,
        deep_system: Number(rawValues[3] ?? 0) || 0,
        deep_user: Number(rawValues[4] ?? 0) || 0,
        total: Number(rawValues[5] ?? 0) || 0,
      },
    };
  }
}

export const communityTokenBudget = new CommunityTokenBudget();
