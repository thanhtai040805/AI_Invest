import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../config/database';
import { cached } from '../../utils/cache';
import { redisService } from '../../services/redis.service';
import { billingService } from '../billing/billing.service';
import { notificationsService } from '../notifications/notifications.service';

export type ReplayScenarioMode = 'RANDOM' | 'CRASH_2022' | 'BULL_2023' | 'CONSOLIDATION_2024';
export type ReplayPlanTier = 'FREE' | 'PRO' | 'PREMIUM';
export type ReplayGrade = 'S' | 'A' | 'B' | 'C' | 'D' | 'FORFEIT';

export const REPLAY_STARTING_CASH = 1_000_000_000;
export const REPLAY_WARMUP_BARS = 150;
export const FREE_DAILY_REPLAY_LIMIT = 3;
const REPLAY_FEE_RATE = 0.0015; // 0.15% standard HOSE brokerage fee
const REPLAY_SELL_TAX_RATE = 0.001; // 0.10% VN securities transfer tax
const REPLAY_T2_LOCK_BARS = 2; // Buy on bar T -> sellable from bar T+2
const SESSION_TTL_SECONDS = 6 * 3600; // 6-hour replay session lifetime
const DAILY_COUNTER_TTL_SECONDS = 48 * 3600;
const LOCAL_SESSION_MAP_CAP = 300;
const LOCAL_DAILY_COUNTER_CAP = 5000;

export interface ReplayCandle {
  barIndex: number;
  label: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ReplayExecutedTrade {
  barIndex: number;
  side: 'BUY' | 'SELL';
  quantity: number;
  price: number;
  fee: number;
  tax: number;
  pnlVnd: number | null;
  pnlPct: number | null;
  trigger?: 'MANUAL' | 'STOP_LOSS' | 'TAKE_PROFIT';
}

export interface ReplayEntitlements {
  planCode: ReplayPlanTier;
  planDisplayName: string;
  dailyLimit: number | null;
  dailyUsed: number;
  dailyRemaining: number | null;
  nextResetAtIso: string;
  allowedModes: ReplayScenarioMode[];
  allowedBarLengths: Array<40 | 60 | 90>;
  allowSltp: boolean;
  allowSectorFilter: boolean;
  historyLimit: number;
  activeSessionId: string | null;
}

export interface ReplayLiveState {
  currentIndex: number;
  cash: number;
  shares: number;
  sellableShares: number;
  pendingT2Shares: number;
  avgCost: number;
  nav: number;
  returnPct: number;
  maxDrawdownPct: number;
  stopLossPrice: number | null;
  takeProfitPrice: number | null;
  executedTrades: ReplayExecutedTrade[];
}

export interface ReplayCompletionResult {
  forfeited: boolean;
  qualifiedForLeaderboard: boolean;
  run: {
    id: string;
    symbol: string;
    startDate: string;
    endDate: string;
    barsPlayed: number;
    startingCash: number;
    endingNav: number;
    returnPct: number;
    buyHoldPct: number;
    alphaPct: number;
    maxDrawdownPct: number;
    totalTrades: number;
    winRate: number | null;
    difficulty: string;
    grade: string;
    createdAt: string;
  };
  reveal: {
    symbol: string;
    stockName: string;
    sector: string | null;
    startDate: string;
    endDate: string;
    startClose: number;
    endClose: number;
  };
  executedTrades: ReplayExecutedTrade[];
}

export interface PublicReplaySession {
  sessionId: string;
  mode: ReplayScenarioMode;
  sectorFilter: string | null;
  mysteryCode: string;
  isBlind: boolean;
  warmupBars: number;
  barsToPlay: number;
  totalBars: number;
  startingCash: number;
  candles: ReplayCandle[]; // Strictly sliced [0..currentIndex] — NEVER includes future bars
  state: ReplayLiveState;
}

interface StoredReplaySession {
  sessionId: string;
  userId: string;
  planCode: ReplayPlanTier;
  mode: ReplayScenarioMode;
  sectorFilter: string | null;
  symbol: string;
  stockName: string;
  sector: string | null;
  startDate: string;
  endDate: string;
  warmupBars: number;
  barsToPlay: number;
  candles: ReplayCandle[]; // Full array lives ONLY on server
  currentIndex: number;
  cash: number;
  shares: number;
  avgCost: number;
  lots: Array<{ unlockBar: number; qty: number }>;
  stopLossPrice: number | null;
  takeProfitPrice: number | null;
  peakNav: number;
  maxDrawdownPct: number;
  closedWins: number;
  closedCount: number;
  executedTrades: ReplayExecutedTrade[];
  status: 'ACTIVE' | 'COMPLETED' | 'FORFEITED';
  createdAtMs: number;
}

export class ReplayError extends Error {
  status: number;
  code: string;
  meta?: Record<string, unknown>;
  constructor(status: number, code: string, message: string, meta?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.meta = meta;
  }
}

// Bounded in-memory fallback when Redis is offline (unit tests / local dev without Redis)
const localSessionStore = new Map<string, StoredReplaySession>();
const localActivePointer = new Map<string, string>();
const localDailyCounter = new Map<string, number>();

function putLocalSession(session: StoredReplaySession): void {
  const expireCutoff = Date.now() - SESSION_TTL_SECONDS * 1000;
  if (localSessionStore.size >= LOCAL_SESSION_MAP_CAP && !localSessionStore.has(session.sessionId)) {
    for (const [k, v] of localSessionStore.entries()) {
      if (v.createdAtMs < expireCutoff || v.status !== 'ACTIVE') {
        localSessionStore.delete(k);
        if (localSessionStore.size < LOCAL_SESSION_MAP_CAP) break;
      }
    }
    if (localSessionStore.size >= LOCAL_SESSION_MAP_CAP) {
      const oldestKey = localSessionStore.keys().next().value;
      if (oldestKey) localSessionStore.delete(oldestKey);
    }
  }
  localSessionStore.set(session.sessionId, session);
}

function toVnd(raw: unknown): number {
  const n = Number(raw ?? 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n < 500 ? Math.round(n * 1000) : Math.round(n);
}

export function resolveIctDayWindow(now: Date = new Date()): {
  dayKeyIct: string;
  startOfDayUtc: Date;
  nextResetAtIso: string;
} {
  const ictOffsetMs = 7 * 3_600_000;
  const ictNow = new Date(now.getTime() + ictOffsetMs);
  const y = ictNow.getUTCFullYear();
  const m = ictNow.getUTCMonth();
  const d = ictNow.getUTCDate();
  const dayKeyIct = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const startOfDayUtc = new Date(Date.UTC(y, m, d, 0, 0, 0) - ictOffsetMs);
  const nextResetUtc = new Date(Date.UTC(y, m, d + 1, 0, 0, 0) - ictOffsetMs);
  return {
    dayKeyIct,
    startOfDayUtc,
    nextResetAtIso: nextResetUtc.toISOString(),
  };
}

export function normalizePlanTier(rawPlanCode: string | null | undefined): ReplayPlanTier {
  const up = String(rawPlanCode || 'FREE').trim().toUpperCase();
  if (up === 'PREMIUM') return 'PREMIUM';
  if (up === 'PRO') return 'PRO';
  return 'FREE';
}

export function getPlanReplayRules(planCode: ReplayPlanTier): {
  dailyLimit: number | null;
  allowedModes: ReplayScenarioMode[];
  allowedBarLengths: Array<40 | 60 | 90>;
  allowSltp: boolean;
  allowSectorFilter: boolean;
  historyLimit: number;
} {
  if (planCode === 'PREMIUM') {
    return {
      dailyLimit: null,
      allowedModes: ['RANDOM', 'CRASH_2022', 'BULL_2023', 'CONSOLIDATION_2024'],
      allowedBarLengths: [40, 60, 90],
      allowSltp: true,
      allowSectorFilter: true,
      historyLimit: 100,
    };
  }
  if (planCode === 'PRO') {
    return {
      dailyLimit: null,
      allowedModes: ['RANDOM', 'CRASH_2022', 'BULL_2023', 'CONSOLIDATION_2024'],
      allowedBarLengths: [40, 60, 90],
      allowSltp: true,
      allowSectorFilter: false,
      historyLimit: 50,
    };
  }
  return {
    dailyLimit: FREE_DAILY_REPLAY_LIMIT,
    allowedModes: ['RANDOM'],
    allowedBarLengths: [40],
    allowSltp: false,
    allowSectorFilter: false,
    historyLimit: 5,
  };
}

export function computeReplayGrade(params: {
  returnPct: number;
  alphaPct: number;
  maxDrawdownPct: number;
  totalTrades: number;
}): 'S' | 'A' | 'B' | 'C' | 'D' {
  if (params.totalTrades === 0) return 'C';
  if (params.returnPct >= 15 && params.alphaPct >= 5 && params.maxDrawdownPct > -12) return 'S';
  if (params.returnPct >= 8 && params.alphaPct >= 0 && params.maxDrawdownPct > -18) return 'A';
  if (params.returnPct >= 0 || params.alphaPct >= 3) return 'B';
  if (params.returnPct >= -8) return 'C';
  return 'D';
}

function sessionRedisKey(sessionId: string): string {
  return `replay:sess:v2:${sessionId}`;
}

function activePointerRedisKey(userId: string): string {
  return `replay:active:v2:${userId}`;
}

function dailyCounterKey(userId: string, dayKeyIct: string): string {
  return `replay:daily:v2:${userId}:${dayKeyIct}`;
}

async function loadSession(sessionId: string): Promise<StoredReplaySession | null> {
  // Check bounded in-process cache first (0ms hit during active stepping), falling back to Redis on cold/restart
  const local = localSessionStore.get(sessionId);
  if (local) return local;
  if (redisService.isConnected()) {
    try {
      const fromRedis = await redisService.getCache<StoredReplaySession>(sessionRedisKey(sessionId));
      if (fromRedis) {
        putLocalSession(fromRedis);
        return fromRedis;
      }
    } catch {
      // Ignore
    }
  }
  return null;
}

async function saveSession(session: StoredReplaySession, opts?: { asyncRedis?: boolean }): Promise<void> {
  putLocalSession(session);
  if (redisService.isConnected()) {
    const write = redisService
      .setCache(sessionRedisKey(session.sessionId), session, SESSION_TTL_SECONDS)
      .catch(() => {});
    if (!opts?.asyncRedis) {
      await write;
    }
  }
}

async function getActiveSessionId(userId: string): Promise<string | null> {
  if (redisService.isConnected()) {
    try {
      const id = await redisService.getCache<string>(activePointerRedisKey(userId));
      if (id) return id;
    } catch {
      // Fallback
    }
  }
  return localActivePointer.get(userId) ?? null;
}

async function setActiveSessionId(userId: string, sessionId: string | null): Promise<void> {
  if (sessionId) {
    localActivePointer.set(userId, sessionId);
  } else {
    localActivePointer.delete(userId);
  }
  if (redisService.isConnected()) {
    try {
      if (sessionId) {
        await redisService.setCache(activePointerRedisKey(userId), sessionId, SESSION_TTL_SECONDS);
      } else {
        await redisService.deleteCache(activePointerRedisKey(userId));
      }
    } catch {
      // Ignore
    }
  }
}

async function getDailyUsedCount(userId: string, now: Date = new Date()): Promise<number> {
  const { dayKeyIct, startOfDayUtc } = resolveIctDayWindow(now);
  const key = dailyCounterKey(userId, dayKeyIct);
  let counterCount = localDailyCounter.get(key) ?? 0;

  if (redisService.isConnected()) {
    try {
      const raw = await redisService.getClient().get(key);
      if (raw) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed > counterCount) counterCount = parsed;
      }
    } catch {
      // Fallback
    }
  }

  let dbCount = 0;
  try {
    dbCount = await prisma.marketReplayRun.count({
      where: {
        userId,
        createdAt: { gte: startOfDayUtc },
      },
    });
  } catch {
    dbCount = 0;
  }

  return Math.max(counterCount, dbCount);
}

async function incrementDailyUsedCount(
  userId: string,
  prevKnownUsed: number,
  now: Date = new Date(),
): Promise<number> {
  const { dayKeyIct } = resolveIctDayWindow(now);
  const key = dailyCounterKey(userId, dayKeyIct);
  const baseline = Math.max(localDailyCounter.get(key) ?? 0, prevKnownUsed);
  const nextLocal = baseline + 1;
  if (localDailyCounter.size >= LOCAL_DAILY_COUNTER_CAP && !localDailyCounter.has(key)) {
    for (const k of localDailyCounter.keys()) {
      if (!k.endsWith(`:${dayKeyIct}`)) localDailyCounter.delete(k);
    }
    if (localDailyCounter.size >= LOCAL_DAILY_COUNTER_CAP) {
      const oldest = localDailyCounter.keys().next().value;
      if (oldest) localDailyCounter.delete(oldest);
    }
  }
  localDailyCounter.set(key, nextLocal);

  if (redisService.isConnected()) {
    try {
      const client = redisService.getClient();
      const val = await client.incr(key);
      const synced = Math.max(val, nextLocal);
      if (synced > val) {
        await client.set(key, String(synced), 'EX', DAILY_COUNTER_TTL_SECONDS);
      } else {
        await client.expire(key, DAILY_COUNTER_TTL_SECONDS);
      }
      localDailyCounter.set(key, synced);
      return synced;
    } catch {
      // Fallback
    }
  }
  return nextLocal;
}

async function resolveUserPlan(userId: string): Promise<{ planCode: ReplayPlanTier; planDisplayName: string }> {
  try {
    const meter = await billingService.getTokenMeterSnapshot(userId);
    const planCode = normalizePlanTier(meter.planCode);
    return {
      planCode,
      planDisplayName: meter.planDisplayName || (planCode === 'PREMIUM' ? 'Premium' : planCode === 'PRO' ? 'Pro' : 'Free'),
    };
  } catch {
    // Fail-closed to FREE if billing lookup fails so plan gates never silently open
    return { planCode: 'FREE', planDisplayName: 'Free' };
  }
}

export function buildLiveState(session: StoredReplaySession): ReplayLiveState {
  const sellableShares = session.lots
    .filter((l) => l.unlockBar <= session.currentIndex && l.qty > 0)
    .reduce((s, l) => s + l.qty, 0);
  const pendingT2Shares = Math.max(0, session.shares - sellableShares);
  const curClose = session.candles[session.currentIndex]?.close ?? 0;
  const nav = Math.round(session.cash + session.shares * curClose);
  const returnPct = Number((((nav - REPLAY_STARTING_CASH) / REPLAY_STARTING_CASH) * 100).toFixed(2));
  return {
    currentIndex: session.currentIndex,
    cash: Math.round(session.cash),
    shares: session.shares,
    sellableShares,
    pendingT2Shares,
    avgCost: Math.round(session.avgCost),
    nav,
    returnPct,
    maxDrawdownPct: Number(session.maxDrawdownPct.toFixed(2)),
    stopLossPrice: session.stopLossPrice,
    takeProfitPrice: session.takeProfitPrice,
    executedTrades: session.executedTrades,
  };
}

function toPublicSession(session: StoredReplaySession): PublicReplaySession {
  return {
    sessionId: session.sessionId,
    mode: session.mode,
    sectorFilter: session.sectorFilter,
    mysteryCode: 'HOSE-???',
    isBlind: true,
    warmupBars: session.warmupBars,
    barsToPlay: session.barsToPlay,
    totalBars: session.candles.length,
    startingCash: REPLAY_STARTING_CASH,
    // CRITICAL ANTI-CHEAT: strictly slice up to currentIndex so future candles NEVER leave the server
    candles: session.candles.slice(0, session.currentIndex + 1),
    state: buildLiveState(session),
  };
}

function updateDrawdownAtCurrentBar(session: StoredReplaySession): void {
  const close = session.candles[session.currentIndex]?.close ?? 0;
  const nav = session.cash + session.shares * close;
  if (nav > session.peakNav) {
    session.peakNav = nav;
  }
  if (session.peakNav > 0) {
    const dd = ((nav - session.peakNav) / session.peakNav) * 100;
    if (dd < session.maxDrawdownPct) {
      session.maxDrawdownPct = dd;
    }
  }
}

export function applySellOnSession(
  session: StoredReplaySession,
  requestedQty: number,
  execPrice: number,
  trigger: 'MANUAL' | 'STOP_LOSS' | 'TAKE_PROFIT',
): ReplayExecutedTrade | null {
  const bar = session.currentIndex;
  const sellable = session.lots
    .filter((l) => l.unlockBar <= bar && l.qty > 0)
    .reduce((s, l) => s + l.qty, 0);
  const roundedQty = Math.floor(Math.min(requestedQty, sellable) / 100) * 100;
  if (roundedQty < 100 || execPrice <= 0) return null;

  let rem = roundedQty;
  for (const lot of session.lots) {
    if (lot.unlockBar > bar || lot.qty <= 0 || rem <= 0) continue;
    const take = Math.min(lot.qty, rem);
    lot.qty -= take;
    rem -= take;
  }

  const gross = roundedQty * execPrice;
  const fee = Math.max(10_000, Math.round(gross * REPLAY_FEE_RATE));
  const tax = Math.round(gross * REPLAY_SELL_TAX_RATE);
  const proceeds = gross - fee - tax;
  const costBasis = session.avgCost * roundedQty;
  const pnlVnd = Math.round(proceeds - costBasis);
  const pnlPct = costBasis > 0 ? Number(((pnlVnd / costBasis) * 100).toFixed(2)) : 0;

  session.cash += proceeds;
  session.shares = Math.max(0, session.shares - roundedQty);
  if (session.shares === 0) {
    session.avgCost = 0;
    session.stopLossPrice = null;
    session.takeProfitPrice = null;
  }

  session.closedCount += 1;
  if (pnlVnd > 0) session.closedWins += 1;

  const trade: ReplayExecutedTrade = {
    barIndex: bar,
    side: 'SELL',
    quantity: roundedQty,
    price: execPrice,
    fee,
    tax,
    pnlVnd,
    pnlPct,
    trigger,
  };
  session.executedTrades.push(trade);
  return trade;
}

export function evaluateSltpOnBar(session: StoredReplaySession): ReplayExecutedTrade | null {
  if (session.shares <= 0) return null;
  if (!session.stopLossPrice && !session.takeProfitPrice) return null;

  const bar = session.currentIndex;
  const candle = session.candles[bar];
  if (!candle) return null;

  const sellable = session.lots
    .filter((l) => l.unlockBar <= bar && l.qty > 0)
    .reduce((s, l) => s + l.qty, 0);
  if (sellable < 100) return null; // Still locked in HOSE T+2.5!

  // Conservative institutional fill: check Stop-Loss before Take-Profit if candle spans both
  if (session.stopLossPrice && candle.low <= session.stopLossPrice) {
    const fillPrice = Math.min(candle.open, session.stopLossPrice);
    return applySellOnSession(session, sellable, fillPrice, 'STOP_LOSS');
  }
  if (session.takeProfitPrice && candle.high >= session.takeProfitPrice) {
    const fillPrice = Math.max(candle.open, session.takeProfitPrice);
    return applySellOnSession(session, sellable, fillPrice, 'TAKE_PROFIT');
  }
  return null;
}

async function finalizeAndPersistSession(
  session: StoredReplaySession,
  forfeited: boolean,
): Promise<ReplayCompletionResult> {
  session.status = forfeited ? 'FORFEITED' : 'COMPLETED';
  const lastIdx = session.candles.length - 1;
  const evalClose = session.candles[forfeited ? session.currentIndex : lastIdx]?.close ?? 0;
  const startClose = session.candles[session.warmupBars]?.close ?? 0;
  const endClose = session.candles[lastIdx]?.close ?? 0;

  const endingNav = Math.round(session.cash + session.shares * evalClose);
  const returnPct = Number((((endingNav - REPLAY_STARTING_CASH) / REPLAY_STARTING_CASH) * 100).toFixed(2));
  const buyHoldPct =
    startClose > 0 ? Number((((endClose - startClose) / startClose) * 100).toFixed(2)) : 0;
  const alphaPct = Number((returnPct - buyHoldPct).toFixed(2));
  const maxDrawdownPct = Number(session.maxDrawdownPct.toFixed(2));
  const totalTrades = session.executedTrades.length;
  const winRate =
    session.closedCount > 0 ? Number(((session.closedWins / session.closedCount) * 100).toFixed(1)) : null;

  const grade: ReplayGrade = forfeited
    ? 'FORFEIT'
    : computeReplayGrade({ returnPct, alphaPct, maxDrawdownPct, totalTrades });

  const barsActuallyPlayed = forfeited
    ? Math.max(1, session.currentIndex - session.warmupBars + 1)
    : session.barsToPlay;

  // Persist single-use lock before DB write so concurrent calls cannot double-save
  await saveSession(session);
  await setActiveSessionId(session.userId, null);

  const saved = await prisma.marketReplayRun.create({
    data: {
      userId: session.userId,
      symbol: session.symbol,
      startDate: new Date(session.startDate),
      endDate: new Date(session.endDate),
      barsPlayed: barsActuallyPlayed,
      startingCash: new Decimal(REPLAY_STARTING_CASH),
      endingNav: new Decimal(endingNav),
      returnPct,
      buyHoldPct,
      alphaPct,
      maxDrawdownPct,
      totalTrades,
      winRate,
      difficulty: session.mode,
      grade,
      tradesLog: session.executedTrades as unknown as Prisma.InputJsonValue,
    },
  });

  if (!forfeited && (grade === 'S' || grade === 'A')) {
    notificationsService.notifyAsync({
      userId: session.userId,
      category: 'SYSTEM',
      type: 'ARENA_MILESTONE',
      title: `Đạt hạng ${grade} Phòng tập Nến (${session.symbol})`,
      body: `Bạn đạt ${returnPct >= 0 ? '+' : ''}${returnPct.toFixed(2)}% (vượt Buy & Hold ${alphaPct >= 0 ? '+' : ''}${alphaPct.toFixed(2)}%) sau trọn vẹn ${session.barsToPlay} phiên.`,
      link: '/replay',
      symbol: session.symbol,
      dedupeKey: `replay_grade:${saved.id}`,
    });
  }

  return {
    forfeited,
    qualifiedForLeaderboard: !forfeited && totalTrades >= 2,
    run: {
      id: saved.id,
      symbol: saved.symbol,
      startDate: saved.startDate.toISOString().slice(0, 10),
      endDate: saved.endDate.toISOString().slice(0, 10),
      barsPlayed: saved.barsPlayed,
      startingCash: Number(saved.startingCash),
      endingNav: Number(saved.endingNav),
      returnPct: saved.returnPct,
      buyHoldPct: saved.buyHoldPct,
      alphaPct: saved.alphaPct,
      maxDrawdownPct: saved.maxDrawdownPct,
      totalTrades: saved.totalTrades,
      winRate: saved.winRate,
      difficulty: saved.difficulty,
      grade: saved.grade,
      createdAt: saved.createdAt.toISOString(),
    },
    reveal: {
      symbol: session.symbol,
      stockName: session.stockName,
      sector: session.sector,
      startDate: session.startDate,
      endDate: session.endDate,
      startClose,
      endClose,
    },
    executedTrades: session.executedTrades,
  };
}

function scenarioDateBounds(mode: ReplayScenarioMode): { from: Date; to: Date } | null {
  if (mode === 'CRASH_2022') {
    return { from: new Date('2021-06-01'), to: new Date('2023-02-28') };
  }
  if (mode === 'BULL_2023') {
    return { from: new Date('2022-09-01'), to: new Date('2024-05-31') };
  }
  if (mode === 'CONSOLIDATION_2024') {
    return { from: new Date('2023-08-01'), to: new Date('2025-12-31') };
  }
  return null;
}

export async function getReplayEntitlements(userId: string): Promise<ReplayEntitlements> {
  const now = new Date();
  const [{ planCode, planDisplayName }, dailyUsed, activeId] = await Promise.all([
    resolveUserPlan(userId),
    getDailyUsedCount(userId, now),
    getActiveSessionId(userId),
  ]);

  let validActiveId: string | null = null;
  if (activeId) {
    const sess = await loadSession(activeId);
    if (sess && sess.userId === userId && sess.status === 'ACTIVE') {
      validActiveId = activeId;
    }
  }

  const rules = getPlanReplayRules(planCode);
  const { nextResetAtIso } = resolveIctDayWindow(now);
  const dailyRemaining = rules.dailyLimit != null ? Math.max(0, rules.dailyLimit - dailyUsed) : null;

  return {
    planCode,
    planDisplayName,
    dailyLimit: rules.dailyLimit,
    dailyUsed,
    dailyRemaining,
    nextResetAtIso,
    allowedModes: rules.allowedModes,
    allowedBarLengths: rules.allowedBarLengths,
    allowSltp: rules.allowSltp,
    allowSectorFilter: rules.allowSectorFilter,
    historyLimit: rules.historyLimit,
    activeSessionId: validActiveId,
  };
}

export async function getActiveReplaySession(userId: string): Promise<{
  session: PublicReplaySession | null;
  entitlements: ReplayEntitlements;
}> {
  const entitlements = await getReplayEntitlements(userId);
  if (!entitlements.activeSessionId) {
    return { session: null, entitlements };
  }
  const sess = await loadSession(entitlements.activeSessionId);
  if (!sess || sess.userId !== userId || sess.status !== 'ACTIVE') {
    return { session: null, entitlements: { ...entitlements, activeSessionId: null } };
  }
  return { session: toPublicSession(sess), entitlements };
}

export async function startReplaySession(params: {
  userId: string;
  mode?: ReplayScenarioMode;
  barsToPlay?: number;
  sectorFilter?: string | null;
}): Promise<{
  session: PublicReplaySession;
  entitlements: ReplayEntitlements;
}> {
  const now = new Date();
  const entitlements = await getReplayEntitlements(params.userId);
  const rules = getPlanReplayRules(entitlements.planCode);

  const mode: ReplayScenarioMode = params.mode ?? 'RANDOM';
  const requestedBars = Number(params.barsToPlay ?? (entitlements.planCode === 'FREE' ? 40 : 60));
  const barsToPlay: 40 | 60 | 90 =
    requestedBars >= 90 ? 90 : requestedBars >= 60 ? 60 : 40;
  const cleanSector = params.sectorFilter ? params.sectorFilter.trim().slice(0, 60) : null;

  // 1. Enforce plan entitlements strictly on server (fail-closed)
  if (!rules.allowedModes.includes(mode)) {
    throw new ReplayError(
      403,
      'PLAN_UPGRADE_REQUIRED',
      `Kịch bản chuyên đề chỉ dành cho gói Pro trở lên. Gói ${entitlements.planDisplayName} hỗ trợ chế độ Ngẫu nhiên bí ẩn.`,
      { requiredPlan: 'PRO', feature: 'SCENARIO_MODE' },
    );
  }
  if (!rules.allowedBarLengths.includes(barsToPlay)) {
    throw new ReplayError(
      403,
      'PLAN_UPGRADE_REQUIRED',
      `Độ dài ${barsToPlay} phiên dành cho gói Pro trở lên. Gói ${entitlements.planDisplayName} hỗ trợ ván 40 phiên.`,
      { requiredPlan: 'PRO', feature: 'BAR_LENGTH' },
    );
  }
  if (cleanSector && !rules.allowSectorFilter) {
    throw new ReplayError(
      403,
      'PLAN_UPGRADE_REQUIRED',
      'Lọc phòng tập theo ngành là đặc quyền của gói Premium.',
      { requiredPlan: 'PREMIUM', feature: 'SECTOR_FILTER' },
    );
  }
  if (rules.dailyLimit != null && entitlements.dailyUsed >= rules.dailyLimit) {
    throw new ReplayError(
      429,
      'DAILY_REPLAY_LIMIT_REACHED',
      `Bạn đã dùng hết ${rules.dailyLimit}/${rules.dailyLimit} ván Phòng tập Nến hôm nay của gói Free. Nâng cấp Pro để tập không giới hạn hoặc quay lại sau 00:00.`,
      {
        dailyLimit: rules.dailyLimit,
        dailyUsed: entitlements.dailyUsed,
        nextResetAtIso: entitlements.nextResetAtIso,
        requiredPlan: 'PRO',
      },
    );
  }

  // If user had an unfinished old session, mark it closed without leaderboard credit before creating new one
  if (entitlements.activeSessionId) {
    const prev = await loadSession(entitlements.activeSessionId);
    if (prev && prev.userId === params.userId && prev.status === 'ACTIVE') {
      prev.status = 'FORFEITED';
      await saveSession(prev);
    }
  }

  const warmupBars = REPLAY_WARMUP_BARS;
  const neededBars = warmupBars + barsToPlay;
  const bounds = scenarioDateBounds(mode);

  // Zero full-table OHLCV scan! Read compact HOSE stocks table (~413 rows, <2ms cold)
  // prioritizing Group A/B liquid leaders, then perform O(1) indexed keyset slice on ohlcv_symbol_time_idx.
  const stockPool = await cached(
    `replay:hose_pool:v1:${(cleanSector || 'ALL').toLowerCase()}`,
    600,
    async () => {
      const rows = await prisma.stock.findMany({
        where: {
          exchange: 'HOSE',
          ...(cleanSector
            ? {
                OR: [
                  { sector: { equals: cleanSector, mode: 'insensitive' } },
                  { industry: { equals: cleanSector, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        select: {
          symbol: true,
          name: true,
          sector: true,
          industry: true,
          universe_group: true,
        },
        take: 450,
      });
      // Prioritize liquid Tier A/B stocks (70% preference) while keeping full HOSE breadth
      const tierAB = rows.filter((r) => r.universe_group === 'A' || r.universe_group === 'B');
      return { all: rows, tierAB };
    },
  );

  const pool =
    stockPool.tierAB.length >= 10 && Math.random() < 0.7 ? stockPool.tierAB : stockPool.all;
  if (pool.length === 0) {
    throw new ReplayError(
      503,
      'NO_HISTORICAL_DATA',
      'Chưa đủ dữ liệu nến lịch sử HOSE phù hợp để khởi tạo ván thực tập.',
    );
  }

  // Try up to 6 random HOSE tickers with bounded indexed keyset fetch (reads only ~190-240 rows instead of 3,600+!)
  let chosenStock: { symbol: string; name: string; sector: string | null; industry: string | null } | null = null;
  let slice: Array<{
    time: Date;
    open: unknown;
    high: unknown;
    low: unknown;
    close: unknown;
    volume: unknown;
  }> = [];

  const tried = new Set<string>();
  const maxAttempts = Math.min(6, pool.length);
  const minAnchorMs = Date.UTC(2019, 0, 1);
  const maxAnchorMs = Math.max(minAnchorMs + 86_400_000, now.getTime() - neededBars * 1.75 * 86_400_000);

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let pick = pool[Math.floor(Math.random() * pool.length)];
    if (tried.has(pick.symbol)) {
      const fallback = pool.find((p) => !tried.has(p.symbol));
      if (!fallback) break;
      pick = fallback;
    }
    tried.add(pick.symbol);
    const sym = pick.symbol.toUpperCase();

    if (bounds) {
      // Bounded scenario window (~350-450 bars max) via (symbol, time) B-Tree range scan
      const winBars = await prisma.ohlcv.findMany({
        where: { symbol: sym, time: { gte: bounds.from, lte: bounds.to } },
        orderBy: { time: 'asc' },
        take: neededBars + 180,
        select: { time: true, open: true, high: true, low: true, close: true, volume: true },
      });
      if (winBars.length >= neededBars) {
        const maxStart = winBars.length - neededBars;
        const startOffset = maxStart > 0 ? Math.floor(Math.random() * (maxStart + 1)) : 0;
        chosenStock = pick;
        slice = winBars.slice(startOffset, startOffset + neededBars);
        break;
      }
    }

    // Keyset random date seek: single B-Tree seek reading ONLY `neededBars` rows!
    const randomAnchor = new Date(
      minAnchorMs + Math.floor(Math.random() * Math.max(1, maxAnchorMs - minAnchorMs)),
    );
    let keysetBars = await prisma.ohlcv.findMany({
      where: { symbol: sym, time: { gte: randomAnchor } },
      orderBy: { time: 'asc' },
      take: neededBars,
      select: { time: true, open: true, high: true, low: true, close: true, volume: true },
    });
    if (keysetBars.length < neededBars) {
      // Fallback for newer listings: single backward index scan taking latest `neededBars` rows
      const descBars = await prisma.ohlcv.findMany({
        where: { symbol: sym },
        orderBy: { time: 'desc' },
        take: neededBars,
        select: { time: true, open: true, high: true, low: true, close: true, volume: true },
      });
      keysetBars = descBars.reverse();
    }
    if (keysetBars.length >= neededBars) {
      chosenStock = pick;
      slice = keysetBars.slice(0, neededBars);
      break;
    }
  }

  if (!chosenStock || slice.length < neededBars) {
    throw new ReplayError(
      503,
      'INSUFFICIENT_HISTORY',
      'Không đủ dữ liệu nến cho ván thực tập này. Vui lòng thử tạo lại ván mới.',
    );
  }

  const chosenSymbol = chosenStock.symbol.toUpperCase();
  const stockInfo = chosenStock;

  const candles: ReplayCandle[] = slice.map((b, idx) => ({
    barIndex: idx,
    label: `Phiên ${idx + 1}`,
    open: toVnd(b.open),
    high: toVnd(b.high),
    low: toVnd(b.low),
    close: toVnd(b.close),
    volume: Number(b.volume ?? 0),
  }));

  const startDate = slice[0].time.toISOString().slice(0, 10);
  const endDate = slice[slice.length - 1].time.toISOString().slice(0, 10);
  const sessionId = crypto.randomUUID();

  const stored: StoredReplaySession = {
    sessionId,
    userId: params.userId,
    planCode: entitlements.planCode,
    mode,
    sectorFilter: cleanSector,
    symbol: chosenSymbol,
    stockName: stockInfo?.name || chosenSymbol,
    sector: stockInfo?.sector || stockInfo?.industry || null,
    startDate,
    endDate,
    warmupBars,
    barsToPlay,
    candles,
    currentIndex: warmupBars,
    cash: REPLAY_STARTING_CASH,
    shares: 0,
    avgCost: 0,
    lots: [],
    stopLossPrice: null,
    takeProfitPrice: null,
    peakNav: REPLAY_STARTING_CASH,
    maxDrawdownPct: 0,
    closedWins: 0,
    closedCount: 0,
    executedTrades: [],
    status: 'ACTIVE',
    createdAtMs: now.getTime(),
  };

  await saveSession(stored);
  await setActiveSessionId(params.userId, sessionId);
  const nextUsed = await incrementDailyUsedCount(params.userId, entitlements.dailyUsed, now);

  const updatedEntitlements: ReplayEntitlements = {
    ...entitlements,
    dailyUsed: nextUsed,
    dailyRemaining:
      entitlements.dailyLimit != null ? Math.max(0, entitlements.dailyLimit - nextUsed) : null,
    activeSessionId: sessionId,
  };

  return {
    session: toPublicSession(stored),
    entitlements: updatedEntitlements,
  };
}

async function requireActiveOwnedSession(userId: string, sessionId: string): Promise<StoredReplaySession> {
  const session = await loadSession(sessionId);
  if (!session) {
    throw new ReplayError(404, 'SESSION_NOT_FOUND', 'Phiên thực tập không tồn tại hoặc đã hết hạn. Vui lòng tạo ván mới.');
  }
  if (session.userId !== userId) {
    throw new ReplayError(403, 'FORBIDDEN_SESSION', 'Phiên thực tập này không thuộc tài khoản của bạn.');
  }
  if (session.status !== 'ACTIVE') {
    throw new ReplayError(409, 'SESSION_ALREADY_FINISHED', 'Ván thực tập này đã kết thúc và không thể thao tác lại.');
  }
  return session;
}

export async function placeReplayOrder(params: {
  userId: string;
  sessionId: string;
  side: 'BUY' | 'SELL';
  quantity: number;
}): Promise<{
  state: ReplayLiveState;
  executedTrade: ReplayExecutedTrade;
  message: string;
}> {
  const session = await requireActiveOwnedSession(params.userId, params.sessionId);
  const qty = Math.floor(params.quantity / 100) * 100;
  if (qty < 100) {
    throw new ReplayError(400, 'INVALID_QUANTITY', 'Khối lượng đặt lệnh phải là bội số của 100 cổ phiếu.');
  }

  const currentCandle = session.candles[session.currentIndex];
  if (!currentCandle || currentCandle.close <= 0) {
    throw new ReplayError(400, 'INVALID_PRICE', 'Không xác định được giá khớp của phiên hiện tại.');
  }
  const price = currentCandle.close;

  if (params.side === 'BUY') {
    const gross = qty * price;
    const fee = Math.max(10_000, Math.round(gross * REPLAY_FEE_RATE));
    const totalCost = gross + fee;
    if (totalCost > session.cash) {
      throw new ReplayError(400, 'INSUFFICIENT_CASH', 'Không đủ sức mua tiền mặt (đã tính phí 0,15%).');
    }

    const prevCostBasis = session.avgCost * session.shares;
    session.cash -= totalCost;
    session.shares += qty;
    session.avgCost = session.shares > 0 ? (prevCostBasis + totalCost) / session.shares : 0;
    session.lots.push({ unlockBar: session.currentIndex + REPLAY_T2_LOCK_BARS, qty });

    const trade: ReplayExecutedTrade = {
      barIndex: session.currentIndex,
      side: 'BUY',
      quantity: qty,
      price,
      fee,
      tax: 0,
      pnlVnd: null,
      pnlPct: null,
      trigger: 'MANUAL',
    };
    session.executedTrades.push(trade);
    updateDrawdownAtCurrentBar(session);
    await saveSession(session);

    return {
      state: buildLiveState(session),
      executedTrade: trade,
      message: `Đã khớp MUA ${qty.toLocaleString('vi-VN')} CP @ ${price.toLocaleString('vi-VN')} ₫ (${currentCandle.label}).`,
    };
  }

  const sellable = session.lots
    .filter((l) => l.unlockBar <= session.currentIndex && l.qty > 0)
    .reduce((s, l) => s + l.qty, 0);
  if (qty > sellable) {
    const locked = Math.max(0, session.shares - sellable);
    throw new ReplayError(
      400,
      'T2_SETTLEMENT_LOCKED',
      locked > 0
        ? `Chỉ có ${sellable.toLocaleString('vi-VN')} CP khả dụng (${locked.toLocaleString('vi-VN')} CP đang chờ T+2.5).`
        : 'Không đủ cổ phiếu khả dụng để bán.',
    );
  }

  const trade = applySellOnSession(session, qty, price, 'MANUAL');
  if (!trade) {
    throw new ReplayError(400, 'SELL_REJECTED', 'Không thể khớp lệnh bán lúc này.');
  }
  updateDrawdownAtCurrentBar(session);
  await saveSession(session);

  return {
    state: buildLiveState(session),
    executedTrade: trade,
    message: `Đã khớp BÁN ${trade.quantity.toLocaleString('vi-VN')} CP @ ${price.toLocaleString('vi-VN')} ₫ (${currentCandle.label}).`,
  };
}

export async function updateReplaySltp(params: {
  userId: string;
  sessionId: string;
  stopLossPrice: number | null;
  takeProfitPrice: number | null;
}): Promise<{ state: ReplayLiveState }> {
  const session = await requireActiveOwnedSession(params.userId, params.sessionId);
  const rules = getPlanReplayRules(session.planCode);
  if (!rules.allowSltp) {
    throw new ReplayError(
      403,
      'PLAN_UPGRADE_REQUIRED',
      'Đặt sẵn Cắt lỗ (SL) & Chốt lời (TP) tự động là đặc quyền của gói Pro trở lên.',
      { requiredPlan: 'PRO', feature: 'SLTP' },
    );
  }

  const curClose = session.candles[session.currentIndex]?.close ?? 0;
  const sl = params.stopLossPrice != null && params.stopLossPrice > 0 ? Math.round(params.stopLossPrice) : null;
  const tp = params.takeProfitPrice != null && params.takeProfitPrice > 0 ? Math.round(params.takeProfitPrice) : null;

  if (sl != null && curClose > 0 && sl >= curClose) {
    throw new ReplayError(400, 'INVALID_SL', 'Giá Cắt lỗ (SL) phải thấp hơn giá hiện tại.');
  }
  if (tp != null && curClose > 0 && tp <= curClose) {
    throw new ReplayError(400, 'INVALID_TP', 'Giá Chốt lời (TP) phải cao hơn giá hiện tại.');
  }

  session.stopLossPrice = sl;
  session.takeProfitPrice = tp;
  await saveSession(session);

  return { state: buildLiveState(session) };
}

export async function stepReplaySession(params: {
  userId: string;
  sessionId: string;
  steps?: number;
}): Promise<{
  currentIndex: number;
  newCandles: ReplayCandle[];
  state: ReplayLiveState;
  autoTriggeredEvents: ReplayExecutedTrade[];
  completion: ReplayCompletionResult | null;
}> {
  const session = await requireActiveOwnedSession(params.userId, params.sessionId);
  const stepCount = Math.min(5, Math.max(1, Math.round(Number(params.steps ?? 1) || 1)));
  const lastIdx = session.candles.length - 1;
  const newCandles: ReplayCandle[] = [];
  const autoTriggeredEvents: ReplayExecutedTrade[] = [];

  for (let i = 0; i < stepCount; i++) {
    if (session.currentIndex >= lastIdx) break;
    session.currentIndex += 1;
    const barCandle = session.candles[session.currentIndex];
    newCandles.push(barCandle);

    const triggered = evaluateSltpOnBar(session);
    if (triggered) {
      autoTriggeredEvents.push(triggered);
    }
    updateDrawdownAtCurrentBar(session);
  }

  let completion: ReplayCompletionResult | null = null;
  if (session.currentIndex >= lastIdx) {
    completion = await finalizeAndPersistSession(session, false);
  } else {
    // Non-blocking Redis write-through keeps rapid +1 / 2x auto-play steps sub-15ms
    await saveSession(session, { asyncRedis: true });
  }

  return {
    currentIndex: session.currentIndex,
    newCandles,
    state: buildLiveState(session),
    autoTriggeredEvents,
    completion,
  };
}

export async function forfeitReplaySession(params: {
  userId: string;
  sessionId: string;
}): Promise<{
  remainingCandles: ReplayCandle[];
  state: ReplayLiveState;
  completion: ReplayCompletionResult;
}> {
  const session = await requireActiveOwnedSession(params.userId, params.sessionId);
  const remainingCandles = session.candles.slice(session.currentIndex + 1);
  const completion = await finalizeAndPersistSession(session, true);
  return {
    remainingCandles,
    state: buildLiveState(session),
    completion,
  };
}

export async function getReplayHistory(userId: string) {
  const entitlements = await getReplayEntitlements(userId);
  const [totalRunsCount, allRuns] = await Promise.all([
    prisma.marketReplayRun.count({ where: { userId } }),
    prisma.marketReplayRun.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: Math.max(entitlements.historyLimit, 100),
    }),
  ]);

  const completedRuns = allRuns.filter((r) => r.grade !== 'FORFEIT');
  const visibleRows = allRuns.slice(0, entitlements.historyLimit);

  const runs = visibleRows.map((r) => ({
    id: r.id,
    symbol: r.symbol,
    startDate: r.startDate.toISOString().slice(0, 10),
    endDate: r.endDate.toISOString().slice(0, 10),
    barsPlayed: r.barsPlayed,
    endingNav: Number(r.endingNav),
    returnPct: r.returnPct,
    buyHoldPct: r.buyHoldPct,
    alphaPct: r.alphaPct,
    maxDrawdownPct: r.maxDrawdownPct,
    totalTrades: r.totalTrades,
    winRate: r.winRate,
    difficulty: r.difficulty,
    grade: r.grade,
    forfeited: r.grade === 'FORFEIT',
    createdAt: r.createdAt.toISOString(),
  }));

  const bestReturnPct =
    completedRuns.length > 0 ? Math.max(...completedRuns.map((r) => r.returnPct)) : null;
  const avgAlphaPct =
    completedRuns.length > 0
      ? Number((completedRuns.reduce((s, r) => s + r.alphaPct, 0) / completedRuns.length).toFixed(2))
      : null;

  return {
    totalRuns: totalRunsCount,
    visibleCount: runs.length,
    historyLimit: entitlements.historyLimit,
    lockedOlderCount: Math.max(0, totalRunsCount - runs.length),
    planCode: entitlements.planCode,
    bestReturnPct,
    avgAlphaPct,
    runs,
  };
}

export async function getReplayLeaderboard(limit = 20) {
  const rows = await prisma.marketReplayRun.findMany({
    where: {
      totalTrades: { gte: 2 },
      // Strict fair-play: ONLY completed runs with official S/A/B/C/D grade qualify (FORFEIT excluded)
      grade: { in: ['S', 'A', 'B', 'C', 'D'] },
    },
    orderBy: [{ returnPct: 'desc' }, { alphaPct: 'desc' }],
    take: Math.min(50, Math.max(5, limit)),
    include: {
      user: { select: { id: true, displayName: true, email: true } },
    },
  });

  return {
    entries: rows.map((r, idx) => ({
      rank: idx + 1,
      id: r.id,
      userId: r.userId,
      displayName: r.user.displayName?.trim() || r.user.email.split('@')[0],
      symbol: r.symbol,
      startDate: r.startDate.toISOString().slice(0, 10),
      endDate: r.endDate.toISOString().slice(0, 10),
      barsPlayed: r.barsPlayed,
      returnPct: r.returnPct,
      buyHoldPct: r.buyHoldPct,
      alphaPct: r.alphaPct,
      maxDrawdownPct: r.maxDrawdownPct,
      totalTrades: r.totalTrades,
      grade: r.grade,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

/** Test-only helper to clear in-memory session/counter maps between test cases */
export function _resetLocalReplayStoresForTest(): void {
  localSessionStore.clear();
  localActivePointer.clear();
  localDailyCounter.clear();
}
