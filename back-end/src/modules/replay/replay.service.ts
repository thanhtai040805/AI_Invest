import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../config/database';
import { config } from '../../config';
import { notificationsService } from '../notifications/notifications.service';

export type ReplayScenarioMode = 'RANDOM' | 'CRASH_2022' | 'BULL_2023' | 'CONSOLIDATION_2024' | 'CUSTOM';

export const REPLAY_STARTING_CASH = 1_000_000_000;
export const REPLAY_WARMUP_BARS = 150;
const REPLAY_FEE_RATE = 0.0015; // 0.15% standard HOSE brokerage fee
const REPLAY_SELL_TAX_RATE = 0.001; // 0.10% VN securities transfer tax
const REPLAY_T2_LOCK_BARS = 2; // Buy on bar T -> sellable from bar T+2

export interface ReplayCandle {
  barIndex: number;
  label: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ReplayTradeInput {
  barIndex: number;
  side: 'BUY' | 'SELL';
  quantity: number;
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
}

export interface ReplayEvaluationResult {
  endingNav: number;
  endingCash: number;
  endingShares: number;
  returnPct: number;
  buyHoldPct: number;
  alphaPct: number;
  maxDrawdownPct: number;
  totalTrades: number;
  winRate: number | null;
  grade: 'S' | 'A' | 'B' | 'C' | 'D';
  executedTrades: ReplayExecutedTrade[];
}

interface SignedReplayPayload {
  userId: string;
  symbol: string;
  stockName: string;
  sector: string | null;
  startDate: string;
  endDate: string;
  startTimeIso: string;
  endTimeIso: string;
  warmupBars: number;
  barsToPlay: number;
  mode: ReplayScenarioMode;
  exp: number;
}

export class ReplayError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function toVnd(raw: unknown): number {
  const n = Number(raw ?? 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n < 500 ? Math.round(n * 1000) : Math.round(n);
}

function signReplayToken(payload: SignedReplayPayload): string {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', config.jwt.accessSecret)
    .update(`replay:${body}`)
    .digest('base64url');
  return `${body}.${sig}`;
}

export function verifyReplayToken(token: string): SignedReplayPayload {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) {
    throw new ReplayError(400, 'INVALID_REPLAY_TOKEN', 'Mã phiên thực tập không hợp lệ.');
  }
  const [body, sig] = parts;
  const expected = crypto
    .createHmac('sha256', config.jwt.accessSecret)
    .update(`replay:${body}`)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new ReplayError(400, 'INVALID_REPLAY_TOKEN', 'Mã phiên thực tập không hợp lệ hoặc đã bị sửa đổi.');
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SignedReplayPayload;
    if (!parsed.symbol || !parsed.startDate || !parsed.endDate || Date.now() > parsed.exp) {
      throw new ReplayError(400, 'EXPIRED_REPLAY_TOKEN', 'Phiên thực tập đã hết hạn. Vui lòng tạo ván mới.');
    }
    return parsed;
  } catch (err) {
    if (err instanceof ReplayError) throw err;
    throw new ReplayError(400, 'INVALID_REPLAY_TOKEN', 'Không đọc được thông tin phiên thực tập.');
  }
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

/**
 * Deterministic server-side HOSE T+2.5 replay simulator.
 * Replays submitted user trade actions strictly against real historical closes so scores cannot be forged.
 */
export function evaluateReplayTrades(params: {
  candles: Array<{ close: number }>;
  warmupBars: number;
  trades: ReplayTradeInput[];
  startingCash?: number;
}): ReplayEvaluationResult {
  const startingCash = params.startingCash ?? REPLAY_STARTING_CASH;
  const candles = params.candles;
  const warmup = Math.max(1, Math.min(params.warmupBars, candles.length - 1));
  const lastIdx = candles.length - 1;

  const sortedTrades = [...params.trades]
    .filter((t) => Number.isInteger(t.barIndex) && t.barIndex >= warmup && t.barIndex <= lastIdx)
    .sort((a, b) => a.barIndex - b.barIndex);

  const tradesByBar = new Map<number, ReplayTradeInput[]>();
  for (const t of sortedTrades) {
    const arr = tradesByBar.get(t.barIndex) ?? [];
    arr.push(t);
    tradesByBar.set(t.barIndex, arr);
  }

  let cash = startingCash;
  let totalShares = 0;
  let avgCost = 0;
  const lots: Array<{ unlockBar: number; qty: number }> = [];
  const executed: ReplayExecutedTrade[] = [];
  let closedWins = 0;
  let closedCount = 0;

  let peakNav = startingCash;
  let maxDrawdownPct = 0;

  for (let bar = warmup; bar <= lastIdx; bar++) {
    const close = candles[bar].close;
    const barTrades = tradesByBar.get(bar) ?? [];

    for (const tr of barTrades) {
      const qty = Math.floor(tr.quantity / 100) * 100;
      if (qty < 100 || close <= 0) continue;

      if (tr.side === 'BUY') {
        const gross = qty * close;
        const fee = Math.max(10_000, Math.round(gross * REPLAY_FEE_RATE));
        const totalCost = gross + fee;
        if (totalCost > cash) continue;

        const prevCostBasis = avgCost * totalShares;
        cash -= totalCost;
        totalShares += qty;
        avgCost = totalShares > 0 ? (prevCostBasis + totalCost) / totalShares : 0;
        lots.push({ unlockBar: bar + REPLAY_T2_LOCK_BARS, qty });

        executed.push({
          barIndex: bar,
          side: 'BUY',
          quantity: qty,
          price: close,
          fee,
          tax: 0,
          pnlVnd: null,
          pnlPct: null,
        });
      } else if (tr.side === 'SELL') {
        const sellable = lots
          .filter((l) => l.unlockBar <= bar && l.qty > 0)
          .reduce((s, l) => s + l.qty, 0);
        const execQty = Math.min(qty, sellable);
        const roundedQty = Math.floor(execQty / 100) * 100;
        if (roundedQty < 100) continue;

        let remainingToDeduct = roundedQty;
        for (const lot of lots) {
          if (lot.unlockBar > bar || lot.qty <= 0 || remainingToDeduct <= 0) continue;
          const take = Math.min(lot.qty, remainingToDeduct);
          lot.qty -= take;
          remainingToDeduct -= take;
        }

        const gross = roundedQty * close;
        const fee = Math.max(10_000, Math.round(gross * REPLAY_FEE_RATE));
        const tax = Math.round(gross * REPLAY_SELL_TAX_RATE);
        const proceeds = gross - fee - tax;
        const costBasis = avgCost * roundedQty;
        const pnlVnd = Math.round(proceeds - costBasis);
        const pnlPct = costBasis > 0 ? Number(((pnlVnd / costBasis) * 100).toFixed(2)) : 0;

        cash += proceeds;
        totalShares = Math.max(0, totalShares - roundedQty);
        if (totalShares === 0) avgCost = 0;

        closedCount += 1;
        if (pnlVnd > 0) closedWins += 1;

        executed.push({
          barIndex: bar,
          side: 'SELL',
          quantity: roundedQty,
          price: close,
          fee,
          tax,
          pnlVnd,
          pnlPct,
        });
      }
    }

    const nav = cash + totalShares * close;
    if (nav > peakNav) peakNav = nav;
    if (peakNav > 0) {
      const dd = ((nav - peakNav) / peakNav) * 100;
      if (dd < maxDrawdownPct) maxDrawdownPct = dd;
    }
  }

  const startClose = candles[warmup].close;
  const endClose = candles[lastIdx].close;
  const endingNav = Math.round(cash + totalShares * endClose);
  const returnPct = Number((((endingNav - startingCash) / startingCash) * 100).toFixed(2));
  const buyHoldPct =
    startClose > 0 ? Number((((endClose - startClose) / startClose) * 100).toFixed(2)) : 0;
  const alphaPct = Number((returnPct - buyHoldPct).toFixed(2));
  const winRate = closedCount > 0 ? Number(((closedWins / closedCount) * 100).toFixed(1)) : null;

  return {
    endingNav,
    endingCash: Math.round(cash),
    endingShares: totalShares,
    returnPct,
    buyHoldPct,
    alphaPct,
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(2)),
    totalTrades: executed.length,
    winRate,
    grade: computeReplayGrade({
      returnPct,
      alphaPct,
      maxDrawdownPct,
      totalTrades: executed.length,
    }),
    executedTrades: executed,
  };
}

function scenarioDateBounds(mode: ReplayScenarioMode): { from: Date; to: Date } | null {
  if (mode === 'CRASH_2022') {
    return { from: new Date('2022-01-01'), to: new Date('2023-02-28') };
  }
  if (mode === 'BULL_2023') {
    return { from: new Date('2023-03-01'), to: new Date('2024-05-31') };
  }
  if (mode === 'CONSOLIDATION_2024') {
    return { from: new Date('2024-04-01'), to: new Date('2025-12-31') };
  }
  return null;
}

export async function startReplaySession(params: {
  userId: string;
  mode?: ReplayScenarioMode;
  barsToPlay?: number;
  symbol?: string;
}) {
  const mode: ReplayScenarioMode = params.mode ?? 'RANDOM';
  const barsToPlay = Math.min(90, Math.max(30, Number(params.barsToPlay ?? 60) || 60));
  const warmupBars = REPLAY_WARMUP_BARS;
  const neededBars = warmupBars + barsToPlay;

  let chosenSymbol = params.symbol ? params.symbol.trim().toUpperCase() : '';
  const bounds = scenarioDateBounds(mode);

  if (!chosenSymbol) {
    // Pick a liquid HOSE stock with enough real OHLCV history
    const candidates = await prisma.$queryRaw<Array<{ symbol: string; cnt: number }>>`
      SELECT o.symbol, COUNT(*)::int AS cnt
      FROM ohlcv o
      JOIN stocks s ON s.symbol = o.symbol
      WHERE s.exchange = 'HOSE'
        AND o.volume >= 100000
      GROUP BY o.symbol
      HAVING COUNT(*) >= ${neededBars + 20}
      ORDER BY SUM(o.volume) DESC
      LIMIT 60
    `;
    if (candidates.length === 0) {
      throw new ReplayError(503, 'NO_HISTORICAL_DATA', 'Chưa đủ dữ liệu nến lịch sử HOSE để khởi tạo phòng tập.');
    }
    const pick = candidates[Math.floor(Math.random() * candidates.length)];
    chosenSymbol = pick.symbol.toUpperCase();
  }

  const [stockInfo, rawBars] = await Promise.all([
    prisma.stock.findUnique({
      where: { symbol: chosenSymbol },
      select: { symbol: true, name: true, sector: true, industry: true },
    }),
    prisma.ohlcv.findMany({
      where: {
        symbol: chosenSymbol,
        ...(bounds ? { time: { gte: bounds.from, lte: bounds.to } } : {}),
      },
      orderBy: { time: 'asc' },
      select: { time: true, open: true, high: true, low: true, close: true, volume: true },
    }),
  ]);

  let bars = rawBars;
  // Graceful fallback to full symbol history if chosen scenario window has too few bars for that ticker
  if (bars.length < neededBars) {
    bars = await prisma.ohlcv.findMany({
      where: { symbol: chosenSymbol },
      orderBy: { time: 'asc' },
      select: { time: true, open: true, high: true, low: true, close: true, volume: true },
    });
  }
  if (bars.length < neededBars) {
    throw new ReplayError(
      400,
      'INSUFFICIENT_HISTORY',
      `Mã ${chosenSymbol} chưa có đủ ${neededBars} phiên lịch sử để chạy phòng tập.`,
    );
  }

  const maxStart = bars.length - neededBars;
  const startOffset = maxStart > 0 ? Math.floor(Math.random() * (maxStart + 1)) : 0;
  const slice = bars.slice(startOffset, startOffset + neededBars);

  const candles: ReplayCandle[] = slice.map((b, idx) => ({
    barIndex: idx,
    label: `Phiên ${idx + 1}`,
    open: toVnd(b.open),
    high: toVnd(b.high),
    low: toVnd(b.low),
    close: toVnd(b.close),
    volume: Number(b.volume ?? 0),
  }));

  const startTimeIso = slice[0].time.toISOString();
  const endTimeIso = slice[slice.length - 1].time.toISOString();
  const startDate = startTimeIso.slice(0, 10);
  const endDate = endTimeIso.slice(0, 10);

  const sessionToken = signReplayToken({
    userId: params.userId,
    symbol: chosenSymbol,
    stockName: stockInfo?.name || chosenSymbol,
    sector: stockInfo?.sector || stockInfo?.industry || null,
    startDate,
    endDate,
    startTimeIso,
    endTimeIso,
    warmupBars,
    barsToPlay,
    mode,
    exp: Date.now() + 6 * 3_600_000, // 6-hour replay window
  });

  return {
    sessionToken,
    mode,
    mysteryCode: mode === 'CUSTOM' ? chosenSymbol : 'HOSE-???',
    isBlind: mode !== 'CUSTOM',
    warmupBars,
    barsToPlay,
    totalBars: candles.length,
    startingCash: REPLAY_STARTING_CASH,
    candles,
  };
}

export async function completeReplaySession(params: {
  userId: string;
  sessionToken: string;
  trades: ReplayTradeInput[];
}) {
  const payload = verifyReplayToken(params.sessionToken);
  if (payload.userId !== params.userId) {
    throw new ReplayError(403, 'FORBIDDEN_SESSION', 'Phiên thực tập này không thuộc tài khoản của bạn.');
  }

  const rawBars = await prisma.ohlcv.findMany({
    where: {
      symbol: payload.symbol,
      time: {
        gte: new Date(payload.startTimeIso || payload.startDate),
        lte: new Date(payload.endTimeIso || payload.endDate),
      },
    },
    orderBy: { time: 'asc' },
    select: { time: true, close: true },
  });

  if (rawBars.length < payload.warmupBars + 2) {
    throw new ReplayError(400, 'REPLAY_DATA_UNAVAILABLE', 'Không thể đối soát lại chuỗi nến lịch sử của ván này.');
  }

  const normalizedCandles = rawBars.map((b) => ({ close: toVnd(b.close) }));
  const evalResult = evaluateReplayTrades({
    candles: normalizedCandles,
    warmupBars: payload.warmupBars,
    trades: params.trades,
    startingCash: REPLAY_STARTING_CASH,
  });

  const saved = await prisma.marketReplayRun.create({
    data: {
      userId: params.userId,
      symbol: payload.symbol,
      startDate: new Date(payload.startDate),
      endDate: new Date(payload.endDate),
      barsPlayed: payload.barsToPlay,
      startingCash: new Decimal(REPLAY_STARTING_CASH),
      endingNav: new Decimal(evalResult.endingNav),
      returnPct: evalResult.returnPct,
      buyHoldPct: evalResult.buyHoldPct,
      alphaPct: evalResult.alphaPct,
      maxDrawdownPct: evalResult.maxDrawdownPct,
      totalTrades: evalResult.totalTrades,
      winRate: evalResult.winRate,
      difficulty: payload.mode,
      grade: evalResult.grade,
      tradesLog: evalResult.executedTrades as unknown as Prisma.InputJsonValue,
    },
  });

  if (evalResult.grade === 'S' || evalResult.grade === 'A') {
    notificationsService.notifyAsync({
      userId: params.userId,
      category: 'SYSTEM',
      type: 'ARENA_MILESTONE',
      title: `Đạt hạng ${evalResult.grade} Phòng tập Nến (${payload.symbol})`,
      body: `Bạn đạt ${evalResult.returnPct >= 0 ? '+' : ''}${evalResult.returnPct.toFixed(2)}% (vượt Buy & Hold ${evalResult.alphaPct >= 0 ? '+' : ''}${evalResult.alphaPct.toFixed(2)}%) qua ${payload.barsToPlay} phiên lịch sử.`,
      link: '/replay',
      symbol: payload.symbol,
      dedupeKey: `replay_grade:${saved.id}`,
    });
  }

  return {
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
      symbol: payload.symbol,
      stockName: payload.stockName,
      sector: payload.sector,
      startDate: payload.startDate,
      endDate: payload.endDate,
      startClose: normalizedCandles[payload.warmupBars]?.close ?? 0,
      endClose: normalizedCandles[normalizedCandles.length - 1]?.close ?? 0,
    },
    executedTrades: evalResult.executedTrades,
  };
}

export async function getReplayHistory(userId: string) {
  const rows = await prisma.marketReplayRun.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: 40,
  });

  const runs = rows.map((r) => ({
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
    createdAt: r.createdAt.toISOString(),
  }));

  const bestReturnPct = runs.length > 0 ? Math.max(...runs.map((r) => r.returnPct)) : null;
  const avgAlphaPct =
    runs.length > 0
      ? Number((runs.reduce((s, r) => s + r.alphaPct, 0) / runs.length).toFixed(2))
      : null;

  return {
    totalRuns: runs.length,
    bestReturnPct,
    avgAlphaPct,
    runs,
  };
}

export async function getReplayLeaderboard(limit = 20) {
  const rows = await prisma.marketReplayRun.findMany({
    where: { totalTrades: { gte: 2 } },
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
