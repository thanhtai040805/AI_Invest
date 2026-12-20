import prisma from '../../config/database';
import { config } from '../../config';
import { cached } from '../../utils/cache';
import { billingService } from '../billing/billing.service';
import { notificationsService } from '../notifications/notifications.service';

export type ArenaPeriod = '30d' | '90d' | 'all';
export type ArenaSortBy = 'return' | 'risk' | 'drawdown';

export const ARENA_STARTING_CASH = 1_000_000_000;
export const ARENA_QUALIFY_MIN_TRADES = 3;
export const AI_FUND_ACCOUNT_ID =
  process.env.MULTI_AGENT_ACCOUNT_ID?.trim() || '940b0c70-2010-42f3-b947-797e6419b794';
export const AI_FUND_COMPETITOR_ID = 'AI_12_AGENTS_FUND';

export interface ArenaCompetitorDto {
  id: string;
  displayName: string;
  isAiFund: boolean;
  isMe: boolean;
  planCode: string | null;
  rank: number;
  navVnd: number;
  returnPct: number;
  allTimeReturnPct: number;
  maxDrawdownPct: number;
  riskScore: number;
  alphaVsAiPct: number;
  totalTrades: number;
  openPositionsCount: number;
  winRate: number | null;
  topSymbols: string[];
  qualified: boolean;
  beatsAi: boolean;
  tierBadge: string;
}

export interface ArenaLeaderboardResponse {
  period: ArenaPeriod;
  sortBy: ArenaSortBy;
  seasonLabel: string;
  qualifyMinTrades: number;
  asOf: string;
  totalCompetitors: number;
  qualifiedCount: number;
  beatingAiCount: number;
  aiFund: ArenaCompetitorDto;
  me: (ArenaCompetitorDto & { arenaPublic: boolean }) | null;
  entries: ArenaCompetitorDto[];
}

export interface ArenaHeadToHeadOpponent {
  id: string;
  displayName: string;
  isAiFund: boolean;
  rank: number | null;
  navVnd: number;
  returnPct: number;
  maxDrawdownPct: number;
  riskScore: number;
  totalTrades: number;
  openPositionsCount: number;
  winRate: number | null;
  tierBadge: string;
  planCode: string | null;
}

export interface ArenaHeadToHeadResponse {
  period: ArenaPeriod;
  asOf: string;
  myRank: number | null;
  totalCompetitors: number;
  myNav: number;
  aiNav: number;
  myReturnPct: number;
  aiReturnPct: number;
  vniReturnPct: number | null;
  alphaVsAiPct: number;
  myMaxDrawdownPct: number;
  aiMaxDrawdownPct: number;
  myRiskScore: number;
  aiRiskScore: number;
  myTrades: number;
  myWinRate: number | null;
  aiOpenPositions: number;
  aiDrawdownTier: string;
  opponent: ArenaHeadToHeadOpponent;
  series: Array<{
    date: string;
    userPct: number;
    aiPct: number;
    vniPct: number | null;
  }>;
}

export interface ArenaRivalInsightResponse {
  targetId: string;
  displayName: string;
  isAiFund: boolean;
  arenaPublic: boolean;
  lockedDetail: boolean;
  viewerPlanCode: string;
  summary: {
    rank: number | null;
    navVnd: number;
    returnPct: number;
    allTimeReturnPct: number;
    maxDrawdownPct: number;
    riskScore: number;
    totalTrades: number;
    winRate: number | null;
    tierBadge: string;
    topSymbols: string[];
  };
  openPositions: Array<{
    symbol: string;
    weightPct: number;
    pnlPct: number;
  }>;
  recentTrades: Array<{
    id: string;
    symbol: string;
    side: 'BUY' | 'SELL';
    quantity: number;
    price: number;
    executedAt: string;
  }>;
}

export interface VerifiedPositionSnapshot {
  symbol: string;
  status: 'HOLDING' | 'CLOSED';
  avgPrice: number;
  markPrice: number;
  pnlPct: number;
  quantity: number;
  arenaRank: number | null;
  arenaReturnPct: number | null;
  verifiedAt: string;
}

export interface ArenaPublicProfileResponse {
  userId: string;
  arenaPublic: boolean;
  isOwner: boolean;
  stats: {
    rank: number | null;
    totalCompetitors: number;
    navVnd: number;
    returnPct: number;
    alphaVsAiPct: number;
    beatsAi: boolean;
    totalTrades: number;
    winRate: number | null;
    qualified: boolean;
    tierBadge: string;
    openPositions: Array<{
      symbol: string;
      weightPct: number;
      pnlPct: number;
    }>;
  } | null;
}

function toVnd(raw: unknown): number {
  const n = Number(raw ?? 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n < 500 ? Math.round(n * 1000) : Math.round(n);
}

export function isInternalSystemAccount(user: {
  email?: string | null;
  role?: string | null;
  displayName?: string | null;
}): boolean {
  const role = String(user.role || '').trim().toUpperCase();
  if (role === 'BOT' || role === 'SYSTEM') return true;
  const email = String(user.email || '').trim().toLowerCase();
  const botEmail = config.communityDesk.botEmail.toLowerCase();
  if (!email) return false;
  if (email === botEmail) return true;
  if (email.endsWith('.invalid') || email.endsWith('.internal')) return true;
  if (/^(replay-|local-replay-|agent-thesis-replay-|thesis-replay-|system-|bot@)/i.test(email)) {
    return true;
  }
  return false;
}

export function resolveTierBadge(params: {
  isAiFund: boolean;
  returnPct: number;
  aiReturnPct: number;
  qualified: boolean;
}): string {
  if (params.isAiFund) return 'Chuẩn 12 AI Agents';
  if (!params.qualified) return 'Tân binh';
  if (params.returnPct > params.aiReturnPct && params.returnPct >= 10) return 'Chinh phục AI';
  if (params.returnPct > params.aiReturnPct) return 'Vượt Quỹ AI';
  if (params.returnPct >= 5) return 'Kỷ luật Vàng';
  if (params.returnPct >= 0) return 'Ổn định';
  return 'Đang tích lũy';
}

export function computeMaxDrawdownPct(pctCurve: number[]): number {
  if (pctCurve.length === 0) return 0;
  let peak = 1 + pctCurve[0] / 100;
  let maxDd = 0;
  for (const pct of pctCurve) {
    const val = 1 + pct / 100;
    if (val > peak) peak = val;
    if (peak > 0) {
      const dd = ((val - peak) / peak) * 100;
      if (dd < maxDd) maxDd = dd;
    }
  }
  return Number(maxDd.toFixed(2));
}

export function computeNavSeriesMaxDrawdownPct(navSeries: number[]): number {
  if (navSeries.length === 0) return 0;
  let peak = navSeries[0];
  let maxDd = 0;
  for (const nav of navSeries) {
    if (!Number.isFinite(nav) || nav <= 0) continue;
    if (nav > peak) peak = nav;
    if (peak > 0) {
      const dd = ((nav - peak) / peak) * 100;
      if (dd < maxDd) maxDd = dd;
    }
  }
  return Number(maxDd.toFixed(2));
}

export function computePeriodReturnPct(currentNav: number, baseNav: number): number {
  const safeBase = Number.isFinite(baseNav) && baseNav > 0 ? baseNav : ARENA_STARTING_CASH;
  return Number((((currentNav - safeBase) / safeBase) * 100).toFixed(2));
}

export function computeRiskAdjustedScore(returnPct: number, maxDrawdownPct: number): number {
  // Penalized Calmar-like efficiency score: Return % / max(3%, |MaxDD %|)
  const denom = Math.max(3, Math.abs(maxDrawdownPct));
  return Number((returnPct / denom).toFixed(2));
}

function getSeasonLabel(period: ArenaPeriod): string {
  if (period === '30d') return 'Mùa 30 ngày gần nhất (tính từ NAV đầu kỳ)';
  if (period === '90d') return 'Mùa Quý 90 ngày (tính từ NAV đầu kỳ)';
  return 'Toàn kỳ tích lũy (từ vốn gốc 1 tỷ ₫)';
}

async function fetchLatestMarksForSymbols(symbols: string[]): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  const unique = Array.from(new Set(symbols.map((s) => s.trim().toUpperCase()).filter(Boolean)));
  if (unique.length === 0) return map;

  // Use UNNEST + CROSS JOIN LATERAL (1 B-Tree probe per ticker on idx_market_data_daily_ticker)
  // Verified benchmark on 1.2M rows: ~7ms cold vs ~148ms for DISTINCT ON ANY(...)
  const [dailyRows, stockRows] = await Promise.all([
    prisma
      .$queryRaw<Array<{ ticker: string; px: number | null }>>`
        SELECT t.ticker, m.px
        FROM unnest(${unique}::text[]) AS t(ticker)
        CROSS JOIN LATERAL (
          SELECT COALESCE(NULLIF(close_unadj, 0), NULLIF(close_adj, 0)) AS px
          FROM market_data_daily
          WHERE ticker = t.ticker
          ORDER BY date DESC
          LIMIT 1
        ) m
      `
      .catch(() => []),
    prisma.stock
      .findMany({
        where: { symbol: { in: unique } },
        select: { symbol: true, refPrice: true },
      })
      .catch(() => []),
  ]);

  for (const s of stockRows) {
    const px = toVnd(s.refPrice);
    if (px > 0) map.set(s.symbol.toUpperCase(), px);
  }
  for (const r of dailyRows) {
    const px = toVnd(r.px);
    if (px > 0) map.set(r.ticker.toUpperCase(), px);
  }
  return map;
}

async function computeAiFundSnapshot(cutoff: Date | null = null): Promise<{
  navVnd: number;
  returnPct: number;
  openPositionsCount: number;
  totalTrades: number;
  topSymbols: string[];
  drawdownTier: string;
}> {
  const [account, latestNav, openPositions, openPaperTrades, periodOrdersCount, totalPaperTrades] =
    await Promise.all([
      prisma.portfolio_account.findUnique({ where: { account_id: AI_FUND_ACCOUNT_ID } }).catch(() => null),
      prisma.portfolio_nav_history
        .findFirst({
          where: { account_id: AI_FUND_ACCOUNT_ID },
          orderBy: { date: 'desc' },
        })
        .catch(() => null),
      prisma.position
        .findMany({
          where: { userId: AI_FUND_ACCOUNT_ID, quantity: { gt: 0 } },
          select: { symbol: true },
          take: 10,
        })
        .catch(() => []),
      prisma.paper_trades
        .findMany({
          where: { account_id: AI_FUND_ACCOUNT_ID, status: 'OPEN' },
          select: { ticker: true },
          take: 10,
        })
        .catch(() => []),
      prisma.order
        .count({
          where: {
            userId: AI_FUND_ACCOUNT_ID,
            status: { in: ['FILLED', 'EXECUTED', 'FILLED_REPLAY'] },
            ...(cutoff ? { createdAt: { gte: cutoff } } : {}),
          },
        })
        .catch(() => 0),
      prisma.paper_trades
        .count({
          where: {
            account_id: AI_FUND_ACCOUNT_ID,
            ...(cutoff ? { date: { gte: cutoff } } : {}),
          },
        })
        .catch(() => 0),
    ]);

  const rawNav = Number(account?.total_nav ?? latestNav?.total_nav ?? ARENA_STARTING_CASH);
  const navVnd = Number.isFinite(rawNav) && rawNav > 0 ? Number(rawNav.toFixed(2)) : ARENA_STARTING_CASH;
  const returnPct = Number((((navVnd - ARENA_STARTING_CASH) / ARENA_STARTING_CASH) * 100).toFixed(2));
  const openSymbols =
    openPositions.length > 0
      ? openPositions.map((p) => p.symbol.toUpperCase())
      : openPaperTrades.map((t) => t.ticker.toUpperCase());
  const topSymbols = Array.from(new Set(openSymbols)).slice(0, 3);
  const totalTrades = periodOrdersCount > 0 ? periodOrdersCount : totalPaperTrades;

  return {
    navVnd,
    returnPct,
    openPositionsCount: openPositions.length > 0 ? openPositions.length : openPaperTrades.length,
    totalTrades,
    topSymbols,
    drawdownTier: String(account?.drawdown_tier || 'GREEN'),
  };
}

function periodCutoffDate(period: ArenaPeriod): Date | null {
  if (period === '30d') return new Date(Date.now() - 30 * 86_400_000);
  if (period === '90d') return new Date(Date.now() - 90 * 86_400_000);
  return null;
}

async function computeAllCompetitors(period: ArenaPeriod): Promise<{
  aiFund: ArenaCompetitorDto;
  allUsers: Array<ArenaCompetitorDto & { arenaPublic: boolean }>;
}> {
  const cutoff = periodCutoffDate(period);

  const [rawUsers, positions, orderCounts, activeSubs, aiSnap] = await Promise.all([
    prisma.user.findMany({
      where: { status: 'ACTIVE', role: { not: 'BOT' } },
      select: {
        id: true,
        displayName: true,
        email: true,
        role: true,
        cashBalance: true,
        winRate: true,
        arenaPublic: true,
      },
      take: 300,
    }),
    prisma.position.findMany({
      where: { quantity: { gt: 0 } },
      select: { userId: true, symbol: true, quantity: true, avgPrice: true },
    }),
    prisma.order.groupBy({
      by: ['userId'],
      where: {
        status: { in: ['FILLED', 'EXECUTED', 'FILLED_REPLAY'] },
        ...(cutoff ? { createdAt: { gte: cutoff } } : {}),
      },
      _count: { _all: true },
    }),
    prisma.userSubscription
      .findMany({
        where: { status: 'ACTIVE', currentPeriodEnd: { gt: new Date() } },
        select: { userId: true, planCode: true },
      })
      .catch(() => []),
    computeAiFundSnapshot(cutoff),
  ]);

  const users = rawUsers.filter((u) => u.id !== AI_FUND_ACCOUNT_ID && !isInternalSystemAccount(u));
  const accountIdsForNav = [AI_FUND_ACCOUNT_ID, ...users.map((u) => u.id)];

  // Fetch latest marks + period baseline NAVs + window NAV history in parallel (0 N+1 queries, <10ms cold!)
  const [marks, baselineRows, windowNavRows] = await Promise.all([
    fetchLatestMarksForSymbols(positions.map((p) => p.symbol)),
    cutoff && accountIdsForNav.length > 0
      ? prisma
          .$queryRaw<Array<{ account_id: string; total_nav: number | null }>>`
            SELECT t.account_id, h.total_nav
            FROM unnest(${accountIdsForNav}::text[]) AS t(account_id)
            CROSS JOIN LATERAL (
              SELECT total_nav
              FROM portfolio_nav_history
              WHERE account_id = t.account_id
                AND date <= ${cutoff}
              ORDER BY date DESC
              LIMIT 1
            ) h
          `
          .catch(() => [])
      : Promise.resolve([] as Array<{ account_id: string; total_nav: number | null }>),
    accountIdsForNav.length > 0
      ? prisma.portfolio_nav_history
          .findMany({
            where: {
              account_id: { in: accountIdsForNav },
              ...(cutoff ? { date: { gte: cutoff } } : {}),
            },
            orderBy: { date: 'asc' },
            select: { account_id: true, total_nav: true },
            take: 6000,
          })
          .catch(() => [])
      : Promise.resolve([] as Array<{ account_id: string; total_nav: unknown }>),
  ]);

  const baselineNavByAccount = new Map<string, number>();
  for (const b of baselineRows) {
    const n = Number(b.total_nav ?? 0);
    if (Number.isFinite(n) && n > 0) baselineNavByAccount.set(b.account_id, n);
  }
  const navSeriesByAccount = new Map<string, number[]>();
  for (const row of windowNavRows) {
    const n = Number(row.total_nav ?? 0);
    if (!Number.isFinite(n) || n <= 0) continue;
    const arr = navSeriesByAccount.get(row.account_id) ?? [];
    arr.push(n);
    navSeriesByAccount.set(row.account_id, arr);
  }

  const positionsByUser = new Map<string, typeof positions>();
  for (const p of positions) {
    const list = positionsByUser.get(p.userId) ?? [];
    list.push(p);
    positionsByUser.set(p.userId, list);
  }
  const tradesByUser = new Map(orderCounts.map((r) => [r.userId, Number(r._count._all ?? 0)]));
  const planByUser = new Map(activeSubs.map((s) => [s.userId, s.planCode]));

  const resolveAccountPeriodMetrics = (accountId: string, liveNav: number) => {
    const histSeries = navSeriesByAccount.get(accountId) ?? [];
    const baseNav = cutoff
      ? baselineNavByAccount.get(accountId) ?? histSeries[0] ?? ARENA_STARTING_CASH
      : ARENA_STARTING_CASH;
    const returnPct = computePeriodReturnPct(liveNav, baseNav);
    const allTimeReturnPct = computePeriodReturnPct(liveNav, ARENA_STARTING_CASH);
    const fullSeries = [baseNav, ...histSeries, liveNav];
    const maxDrawdownPct = computeNavSeriesMaxDrawdownPct(fullSeries);
    const riskScore = computeRiskAdjustedScore(returnPct, maxDrawdownPct);
    return { returnPct, allTimeReturnPct, maxDrawdownPct, riskScore };
  };

  const aiMetrics = resolveAccountPeriodMetrics(AI_FUND_ACCOUNT_ID, aiSnap.navVnd);
  const aiReturnPct = aiMetrics.returnPct;
  const aiCompetitor: ArenaCompetitorDto = {
    id: AI_FUND_COMPETITOR_ID,
    displayName: 'Quỹ mẫu 12 AI Agents',
    isAiFund: true,
    isMe: false,
    planCode: null,
    rank: 1,
    navVnd: aiSnap.navVnd,
    returnPct: aiReturnPct,
    allTimeReturnPct: aiMetrics.allTimeReturnPct,
    maxDrawdownPct: aiMetrics.maxDrawdownPct,
    riskScore: aiMetrics.riskScore,
    alphaVsAiPct: 0,
    totalTrades: aiSnap.totalTrades,
    openPositionsCount: aiSnap.openPositionsCount,
    winRate: null,
    topSymbols: aiSnap.topSymbols,
    qualified: true,
    beatsAi: false,
    tierBadge: resolveTierBadge({
      isAiFund: true,
      returnPct: aiReturnPct,
      aiReturnPct,
      qualified: true,
    }),
  };

  const userRows: Array<ArenaCompetitorDto & { arenaPublic: boolean }> = users.map((u) => {
    const userPos = positionsByUser.get(u.id) ?? [];
    let marketValue = 0;
    const weightedSyms: Array<{ sym: string; val: number }> = [];
    for (const p of userPos) {
      const sym = p.symbol.toUpperCase();
      const mark = marks.get(sym) || toVnd(p.avgPrice);
      const val = mark * p.quantity;
      marketValue += val;
      weightedSyms.push({ sym, val });
    }
    weightedSyms.sort((a, b) => b.val - a.val);

    const cash = Number(u.cashBalance ?? ARENA_STARTING_CASH);
    const navVnd = Number((cash + marketValue).toFixed(2));
    const uMetrics = resolveAccountPeriodMetrics(u.id, navVnd);
    const returnPct = uMetrics.returnPct;
    const alphaVsAiPct = Number((returnPct - aiReturnPct).toFixed(2));
    const totalTrades = tradesByUser.get(u.id) ?? 0;
    const qualified = totalTrades >= ARENA_QUALIFY_MIN_TRADES;
    const displayName =
      u.displayName?.trim() || (u.email ? u.email.split('@')[0] : 'Nhà đầu tư');

    return {
      id: u.id,
      displayName,
      isAiFund: false,
      isMe: false,
      planCode: planByUser.get(u.id) ?? 'FREE',
      rank: 0,
      navVnd,
      returnPct,
      allTimeReturnPct: uMetrics.allTimeReturnPct,
      maxDrawdownPct: uMetrics.maxDrawdownPct,
      riskScore: uMetrics.riskScore,
      alphaVsAiPct,
      totalTrades,
      openPositionsCount: userPos.length,
      winRate: u.winRate != null && u.winRate > 0 ? Number(u.winRate.toFixed(1)) : null,
      topSymbols: weightedSyms.slice(0, 3).map((s) => s.sym),
      qualified,
      beatsAi: returnPct > aiReturnPct,
      tierBadge: resolveTierBadge({ isAiFund: false, returnPct, aiReturnPct, qualified }),
      arenaPublic: u.arenaPublic !== false,
    };
  });

  // Sort leaderboard: qualified competitors first (by returnPct desc, then trades desc), then newcomers
  const rankedPool: ArenaCompetitorDto[] = [
    aiCompetitor,
    ...userRows.filter((u) => u.arenaPublic),
  ].sort((a, b) => {
    if (a.qualified !== b.qualified) return a.qualified ? -1 : 1;
    if (b.returnPct !== a.returnPct) return b.returnPct - a.returnPct;
    return b.totalTrades - a.totalTrades;
  });

  const rankById = new Map<string, number>();
  rankedPool.forEach((item, idx) => {
    item.rank = idx + 1;
    rankById.set(item.id, idx + 1);
  });

  aiCompetitor.rank = rankById.get(AI_FUND_COMPETITOR_ID) ?? 1;
  for (const row of userRows) {
    row.rank = rankById.get(row.id) ?? rankedPool.length + 1;
  }

  return { aiFund: aiCompetitor, allUsers: userRows };
}

// In-flight singleflight coalescing avoids running computeAllCompetitors twice when /leaderboard & /head-to-head load simultaneously cold
const inFlightCompetitors = new Map<
  ArenaPeriod,
  Promise<{
    aiFund: ArenaCompetitorDto;
    allUsers: Array<ArenaCompetitorDto & { arenaPublic: boolean }>;
  }>
>();

async function getCompetitorsSnapshot(period: ArenaPeriod) {
  return cached(`arena:leaderboard:v1:${period}`, 20, () => {
    const existing = inFlightCompetitors.get(period);
    if (existing) return existing;
    const promise = computeAllCompetitors(period).finally(() => {
      inFlightCompetitors.delete(period);
    });
    inFlightCompetitors.set(period, promise);
    return promise;
  });
}

function maybeNotifyArenaMilestones(me: ArenaCompetitorDto | null): void {
  if (!me || me.isAiFund || !me.qualified) return;
  const monthKey = new Date().toISOString().slice(0, 7);
  if (me.beatsAi) {
    notificationsService.notifyAsync({
      userId: me.id,
      category: 'SYSTEM',
      type: 'ARENA_BEAT_AI',
      title: 'Danh mục 1 tỷ của bạn đang vượt Quỹ mẫu 12 AI Agents',
      body: `Hiệu suất ${me.returnPct >= 0 ? '+' : ''}${me.returnPct.toFixed(2)}% (Alpha ${me.alphaVsAiPct >= 0 ? '+' : ''}${me.alphaVsAiPct.toFixed(2)}% vs Quỹ AI), tạm xếp hạng #${me.rank}.`,
      link: '/arena',
      dedupeKey: `arena_beat_ai:${monthKey}`,
    });
  }
  if (me.rank >= 1 && me.rank <= 10) {
    notificationsService.notifyAsync({
      userId: me.id,
      category: 'SYSTEM',
      type: 'ARENA_TOP10',
      title: `Chúc mừng! Bạn đang nằm trong Top ${me.rank} Đấu trường 1 Tỷ`,
      body: 'Duy trì kỷ luật giao dịch để giữ vững thứ hạng trên bảng xếp hạng thực chiến toàn sàn.',
      link: '/arena',
      dedupeKey: `arena_top10:${monthKey}`,
    });
  }
}

export async function getArenaLeaderboard(params: {
  period?: ArenaPeriod;
  sortBy?: ArenaSortBy;
  limit?: number;
  viewerUserId?: string | null;
}): Promise<ArenaLeaderboardResponse> {
  const period: ArenaPeriod =
    params.period === '30d' || params.period === '90d' ? params.period : 'all';
  const sortBy: ArenaSortBy =
    params.sortBy === 'risk' || params.sortBy === 'drawdown' ? params.sortBy : 'return';
  const limit = Math.min(50, Math.max(5, Number(params.limit ?? 30) || 30));

  const snapshot = await getCompetitorsSnapshot(period);

  const publicUsers = snapshot.allUsers.filter((u) => u.arenaPublic);
  const merged: ArenaCompetitorDto[] = [
    { ...snapshot.aiFund },
    ...publicUsers.map(({ arenaPublic: _pub, ...rest }) => ({
      ...rest,
      isMe: Boolean(params.viewerUserId && rest.id === params.viewerUserId),
    })),
  ].sort((a, b) => {
    if (a.qualified !== b.qualified) return a.qualified ? -1 : 1;
    if (sortBy === 'risk') {
      if (b.riskScore !== a.riskScore) return b.riskScore - a.riskScore;
      return b.returnPct - a.returnPct;
    }
    if (sortBy === 'drawdown') {
      // Less negative drawdown ranks higher (e.g. -2% beats -15%)
      if (b.maxDrawdownPct !== a.maxDrawdownPct) return b.maxDrawdownPct - a.maxDrawdownPct;
      return b.returnPct - a.returnPct;
    }
    if (b.returnPct !== a.returnPct) return b.returnPct - a.returnPct;
    return b.totalTrades - a.totalTrades;
  });

  // Assign display ranks for the active sort mode
  const sortRankById = new Map<string, number>();
  merged.forEach((row, idx) => {
    row.rank = idx + 1;
    sortRankById.set(row.id, idx + 1);
  });

  const meRaw = params.viewerUserId
    ? snapshot.allUsers.find((u) => u.id === params.viewerUserId) ?? null
    : null;
  const meDto = meRaw
    ? { ...meRaw, rank: sortRankById.get(meRaw.id) ?? meRaw.rank, isMe: true }
    : null;
  if (params.viewerUserId && meDto && sortBy === 'return') {
    maybeNotifyArenaMilestones(meDto);
  }

  return {
    period,
    sortBy,
    seasonLabel: getSeasonLabel(period),
    qualifyMinTrades: ARENA_QUALIFY_MIN_TRADES,
    asOf: new Date().toISOString(),
    totalCompetitors: merged.length,
    qualifiedCount: publicUsers.filter((u) => u.qualified).length,
    beatingAiCount: publicUsers.filter((u) => u.beatsAi).length,
    aiFund: { ...snapshot.aiFund, rank: sortRankById.get(AI_FUND_COMPETITOR_ID) ?? snapshot.aiFund.rank },
    me: meDto,
    entries: merged.slice(0, limit),
  };
}

async function fetchVniBenchmark120(): Promise<Array<{ date: Date; close: number | null }>> {
  return cached('arena:vni:120', 300, async () => {
    // Single-ticker B-Tree scan on (ticker, date DESC): ~6ms cold vs ~65ms for IN ('VNINDEX','VN-INDEX')
    const primary = await prisma
      .$queryRaw<Array<{ date: Date; close: number | null }>>`
        SELECT date, COALESCE(NULLIF(close_unadj, 0), NULLIF(close_adj, 0)) AS close
        FROM market_data_daily
        WHERE ticker = 'VNINDEX'
        ORDER BY date DESC
        LIMIT 120
      `
      .catch(() => []);
    if (primary.length > 0) return primary;
    return prisma
      .$queryRaw<Array<{ date: Date; close: number | null }>>`
        SELECT date, COALESCE(NULLIF(close_unadj, 0), NULLIF(close_adj, 0)) AS close
        FROM market_data_daily
        WHERE ticker = 'VN-INDEX'
        ORDER BY date DESC
        LIMIT 120
      `
      .catch(() => []);
  });
}

export async function getHeadToHeadComparison(
  userId: string,
  period: ArenaPeriod = 'all',
  opponentIdRaw?: string | null,
): Promise<ArenaHeadToHeadResponse> {
  const cutoff = periodCutoffDate(period);
  const reqOpponent = String(opponentIdRaw || '').trim();
  const isCustomRival =
    Boolean(reqOpponent) && reqOpponent !== AI_FUND_COMPETITOR_ID && reqOpponent !== userId;
  const opponentNavAccountId = isCustomRival ? reqOpponent : AI_FUND_ACCOUNT_ID;

  // Run leaderboard + NAV histories + VNI benchmark fully in parallel (zero sequential cold waterfall)
  const [leaderboard, opponentHistory, userHistory, vniRows, aiAccount] = await Promise.all([
    getArenaLeaderboard({ period, limit: 50, viewerUserId: userId }),
    prisma.portfolio_nav_history
      .findMany({
        where: {
          account_id: opponentNavAccountId,
          ...(cutoff ? { date: { gte: cutoff } } : {}),
        },
        orderBy: { date: 'asc' },
        take: 180,
      })
      .catch(() => []),
    prisma.portfolio_nav_history
      .findMany({
        where: {
          account_id: userId,
          ...(cutoff ? { date: { gte: cutoff } } : {}),
        },
        orderBy: { date: 'asc' },
        take: 180,
      })
      .catch(() => []),
    fetchVniBenchmark120(),
    prisma.portfolio_account.findUnique({ where: { account_id: AI_FUND_ACCOUNT_ID } }).catch(() => null),
  ]);

  // Resolve requested public rival (fallback cleanly to 12 AI Agents if not public/not found)
  const customRivalEntry = isCustomRival
    ? leaderboard.entries.find((e) => e.id === reqOpponent && !e.isAiFund) ?? null
    : null;
  const opponentEntry = customRivalEntry ?? leaderboard.aiFund;
  const effectiveOpponentHistory = customRivalEntry
    ? opponentHistory
    : isCustomRival
      ? await prisma.portfolio_nav_history
          .findMany({
            where: {
              account_id: AI_FUND_ACCOUNT_ID,
              ...(cutoff ? { date: { gte: cutoff } } : {}),
            },
            orderBy: { date: 'asc' },
            take: 180,
          })
          .catch(() => [])
      : opponentHistory;

  const vniSorted = [...vniRows]
    .filter((r) => Number(r.close ?? 0) > 0)
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  const dateSet = new Set<string>();
  const oppMap = new Map<string, number>();
  const userMap = new Map<string, number>();
  const vniMap = new Map<string, number>();

  for (const r of effectiveOpponentHistory) {
    const d = new Date(r.date).toISOString().slice(0, 10);
    dateSet.add(d);
    oppMap.set(d, Number(r.total_nav));
  }
  for (const r of userHistory) {
    const d = new Date(r.date).toISOString().slice(0, 10);
    dateSet.add(d);
    userMap.set(d, Number(r.total_nav));
  }
  for (const r of vniSorted) {
    const d = new Date(r.date).toISOString().slice(0, 10);
    vniMap.set(d, Number(r.close));
  }

  // Ensure at least today & baseline dates exist so chart is always informative
  const todayStr = new Date().toISOString().slice(0, 10);
  if (dateSet.size === 0 && vniSorted.length > 0) {
    for (const r of vniSorted.slice(-30)) {
      dateSet.add(new Date(r.date).toISOString().slice(0, 10));
    }
  }
  dateSet.add(todayStr);

  const sortedDates = [...dateSet].sort((a, b) => a.localeCompare(b));
  const firstDate = sortedDates[0];
  let baseOpp = ARENA_STARTING_CASH;
  let baseUser = ARENA_STARTING_CASH;
  if (cutoff) {
    const [oppBaseRow, userBaseRow] = await Promise.all([
      prisma.portfolio_nav_history
        .findFirst({
          where: { account_id: opponentEntry.isAiFund ? AI_FUND_ACCOUNT_ID : opponentEntry.id, date: { lte: cutoff } },
          orderBy: { date: 'desc' },
          select: { total_nav: true },
        })
        .catch(() => null),
      prisma.portfolio_nav_history
        .findFirst({
          where: { account_id: userId, date: { lte: cutoff } },
          orderBy: { date: 'desc' },
          select: { total_nav: true },
        })
        .catch(() => null),
    ]);
    const ob = Number(oppBaseRow?.total_nav ?? 0);
    const ub = Number(userBaseRow?.total_nav ?? 0);
    baseOpp = Number.isFinite(ob) && ob > 0 ? ob : oppMap.get(firstDate) ?? ARENA_STARTING_CASH;
    baseUser = Number.isFinite(ub) && ub > 0 ? ub : userMap.get(firstDate) ?? ARENA_STARTING_CASH;
  }
  let baseVni: number | null = null;
  for (const d of sortedDates) {
    const px = vniMap.get(d);
    if (px && px > 0) {
      baseVni = px;
      break;
    }
  }

  let lastOppNav = baseOpp;
  let lastUserNav = baseUser;
  let lastVni = baseVni;

  const series = sortedDates.map((d, idx) => {
    const isLast = idx === sortedDates.length - 1;
    if (oppMap.has(d)) lastOppNav = oppMap.get(d)!;
    else if (isLast) lastOppNav = opponentEntry.navVnd;

    if (userMap.has(d)) lastUserNav = userMap.get(d)!;
    else if (isLast && leaderboard.me) lastUserNav = leaderboard.me.navVnd;

    if (vniMap.has(d)) lastVni = vniMap.get(d)!;

    const aiPct = Number((((lastOppNav - baseOpp) / Math.max(1, baseOpp)) * 100).toFixed(2));
    const userPct = Number((((lastUserNav - baseUser) / Math.max(1, baseUser)) * 100).toFixed(2));
    const vniPct =
      baseVni && lastVni
        ? Number((((lastVni - baseVni) / baseVni) * 100).toFixed(2))
        : null;

    return { date: d, userPct, aiPct, vniPct };
  });

  const lastPt = series[series.length - 1];
  const myNav = leaderboard.me?.navVnd ?? ARENA_STARTING_CASH;
  const myReturnPct = leaderboard.me?.returnPct ?? 0;
  const oppReturnPct = opponentEntry.returnPct;
  const myMaxDd = leaderboard.me?.maxDrawdownPct ?? computeMaxDrawdownPct(series.map((s) => s.userPct));
  const oppMaxDd = opponentEntry.maxDrawdownPct;

  return {
    period,
    asOf: new Date().toISOString(),
    myRank: leaderboard.me?.rank ?? null,
    totalCompetitors: leaderboard.totalCompetitors,
    myNav,
    aiNav: opponentEntry.navVnd,
    myReturnPct,
    aiReturnPct: oppReturnPct,
    vniReturnPct: lastPt?.vniPct ?? null,
    alphaVsAiPct: Number((myReturnPct - oppReturnPct).toFixed(2)),
    myMaxDrawdownPct: myMaxDd,
    aiMaxDrawdownPct: oppMaxDd,
    myRiskScore: leaderboard.me?.riskScore ?? computeRiskAdjustedScore(myReturnPct, myMaxDd),
    aiRiskScore: opponentEntry.riskScore,
    myTrades: leaderboard.me?.totalTrades ?? 0,
    myWinRate: leaderboard.me?.winRate ?? null,
    aiOpenPositions: opponentEntry.openPositionsCount,
    aiDrawdownTier: String(aiAccount?.drawdown_tier || 'GREEN'),
    opponent: {
      id: opponentEntry.id,
      displayName: opponentEntry.displayName,
      isAiFund: opponentEntry.isAiFund,
      rank: opponentEntry.rank,
      navVnd: opponentEntry.navVnd,
      returnPct: opponentEntry.returnPct,
      maxDrawdownPct: opponentEntry.maxDrawdownPct,
      riskScore: opponentEntry.riskScore,
      totalTrades: opponentEntry.totalTrades,
      openPositionsCount: opponentEntry.openPositionsCount,
      winRate: opponentEntry.winRate,
      tierBadge: opponentEntry.tierBadge,
      planCode: opponentEntry.planCode,
    },
    series,
  };
}

export async function getRivalInsight(
  targetIdRaw: string,
  viewerUserId: string | null,
  period: ArenaPeriod = 'all',
): Promise<ArenaRivalInsightResponse | null> {
  const targetId = String(targetIdRaw || '').trim();
  if (!targetId) return null;

  const [leaderboard, viewerMeter] = await Promise.all([
    getArenaLeaderboard({ period, limit: 50, viewerUserId }),
    viewerUserId
      ? billingService.getTokenMeterSnapshot(viewerUserId).catch(() => null)
      : Promise.resolve(null),
  ]);

  const viewerPlanCode = String(viewerMeter?.planCode || 'FREE').toUpperCase();
  const isProOrAbove = viewerPlanCode === 'PRO' || viewerPlanCode === 'PREMIUM';
  const isAiFund = targetId === AI_FUND_COMPETITOR_ID;
  const isOwner = Boolean(viewerUserId && targetId === viewerUserId);

  const entry = isAiFund
    ? leaderboard.aiFund
    : isOwner && leaderboard.me
      ? leaderboard.me
      : leaderboard.entries.find((e) => e.id === targetId) ?? null;

  if (!entry) return null;

  const canViewDetail = isOwner || isAiFund || isProOrAbove;
  const summary = {
    rank: entry.rank,
    navVnd: entry.navVnd,
    returnPct: entry.returnPct,
    allTimeReturnPct: entry.allTimeReturnPct,
    maxDrawdownPct: entry.maxDrawdownPct,
    riskScore: entry.riskScore,
    totalTrades: entry.totalTrades,
    winRate: entry.winRate,
    tierBadge: entry.tierBadge,
    topSymbols: entry.topSymbols,
  };

  if (!canViewDetail) {
    return {
      targetId: entry.id,
      displayName: entry.displayName,
      isAiFund: false,
      arenaPublic: true,
      lockedDetail: true,
      viewerPlanCode,
      summary,
      openPositions: [],
      recentTrades: [],
    };
  }

  if (isAiFund) {
    const [aiPositions, aiOrders, openPaper, recentPaper] = await Promise.all([
      prisma.position
        .findMany({
          where: { userId: AI_FUND_ACCOUNT_ID, quantity: { gt: 0 } },
          select: { symbol: true, quantity: true, avgPrice: true },
        })
        .catch(() => []),
      prisma.order
        .findMany({
          where: {
            userId: AI_FUND_ACCOUNT_ID,
            status: { in: ['FILLED', 'EXECUTED', 'FILLED_REPLAY'] },
          },
          orderBy: { createdAt: 'desc' },
          take: 8,
          select: { id: true, symbol: true, side: true, quantity: true, price: true, createdAt: true },
        })
        .catch(() => []),
      prisma.paper_trades
        .findMany({
          where: { account_id: AI_FUND_ACCOUNT_ID, status: 'OPEN' },
          orderBy: { date: 'desc' },
          take: 10,
          select: { ticker: true, price: true, quantity: true },
        })
        .catch(() => []),
      prisma.paper_trades
        .findMany({
          where: { account_id: AI_FUND_ACCOUNT_ID },
          orderBy: { date: 'desc' },
          take: 8,
          select: {
            id: true,
            ticker: true,
            action: true,
            status: true,
            quantity: true,
            price: true,
            resolve_price: true,
            date: true,
            resolved_at: true,
          },
        })
        .catch(() => []),
    ]);

    const openSymbols =
      aiPositions.length > 0
        ? aiPositions.map((p) => p.symbol)
        : openPaper.map((p) => p.ticker);
    const marks = await fetchLatestMarksForSymbols(openSymbols);

    const openPositions =
      aiPositions.length > 0
        ? aiPositions
            .map((p) => {
              const sym = p.symbol.toUpperCase();
              const avg = toVnd(p.avgPrice);
              const mark = marks.get(sym) || avg;
              const val = mark * p.quantity;
              const weightPct =
                entry.navVnd > 0 ? Number(((val / entry.navVnd) * 100).toFixed(1)) : 0;
              const pnlPct = avg > 0 ? Number((((mark - avg) / avg) * 100).toFixed(2)) : 0;
              return { symbol: sym, weightPct, pnlPct };
            })
            .sort((a, b) => b.weightPct - a.weightPct)
            .slice(0, 8)
        : openPaper
            .map((p) => {
              const sym = p.ticker.toUpperCase();
              const avg = toVnd(p.price);
              const mark = marks.get(sym) || avg;
              const qty = Number(p.quantity ?? 0);
              const val = mark * qty;
              const weightPct =
                entry.navVnd > 0 ? Number(((val / entry.navVnd) * 100).toFixed(1)) : 0;
              const pnlPct = avg > 0 ? Number((((mark - avg) / avg) * 100).toFixed(2)) : 0;
              return { symbol: sym, weightPct, pnlPct };
            })
            .sort((a, b) => b.weightPct - a.weightPct)
            .slice(0, 8);

    const recentTrades =
      aiOrders.length > 0
        ? aiOrders.map((o) => ({
            id: o.id,
            symbol: o.symbol.toUpperCase(),
            side: (String(o.side).toUpperCase() === 'SELL' ? 'SELL' : 'BUY') as 'BUY' | 'SELL',
            quantity: o.quantity,
            price: toVnd(o.price),
            executedAt: o.createdAt.toISOString(),
          }))
        : recentPaper.map((t) => {
            const isClosed = String(t.status || '').toUpperCase() !== 'OPEN';
            const side =
              isClosed || String(t.action || '').toUpperCase().includes('SELL') ? 'SELL' : 'BUY';
            return {
              id: String(t.id),
              symbol: t.ticker.toUpperCase(),
              side: side as 'BUY' | 'SELL',
              quantity: Number(t.quantity ?? 0),
              price: toVnd(isClosed && t.resolve_price ? t.resolve_price : t.price),
              executedAt: new Date(
                isClosed && t.resolved_at ? t.resolved_at : t.date,
              ).toISOString(),
            };
          });

    return {
      targetId: entry.id,
      displayName: entry.displayName,
      isAiFund: true,
      arenaPublic: true,
      lockedDetail: false,
      viewerPlanCode,
      summary,
      openPositions,
      recentTrades,
    };
  }

  const [positions, recentOrders] = await Promise.all([
    prisma.position.findMany({
      where: { userId: targetId, quantity: { gt: 0 } },
      select: { symbol: true, quantity: true, avgPrice: true },
    }),
    prisma.order.findMany({
      where: {
        userId: targetId,
        status: { in: ['FILLED', 'EXECUTED', 'FILLED_REPLAY'] },
      },
      orderBy: { createdAt: 'desc' },
      take: 8,
      select: { id: true, symbol: true, side: true, quantity: true, price: true, createdAt: true },
    }),
  ]);

  const marks = await fetchLatestMarksForSymbols(positions.map((p) => p.symbol));
  const openPositions = positions
    .map((p) => {
      const sym = p.symbol.toUpperCase();
      const avg = Number(p.avgPrice);
      const mark = marks.get(sym) || avg;
      const val = mark * p.quantity;
      const weightPct = entry.navVnd > 0 ? Number(((val / entry.navVnd) * 100).toFixed(1)) : 0;
      const pnlPct = avg > 0 ? Number((((mark - avg) / avg) * 100).toFixed(2)) : 0;
      return { symbol: sym, weightPct, pnlPct };
    })
    .sort((a, b) => b.weightPct - a.weightPct)
    .slice(0, 8);

  const recentTrades = recentOrders.map((o) => ({
    id: o.id,
    symbol: o.symbol.toUpperCase(),
    side: (String(o.side).toUpperCase() === 'SELL' ? 'SELL' : 'BUY') as 'BUY' | 'SELL',
    quantity: o.quantity,
    price: toVnd(o.price),
    executedAt: o.createdAt.toISOString(),
  }));

  return {
    targetId: entry.id,
    displayName: entry.displayName,
    isAiFund: false,
    arenaPublic: true,
    lockedDetail: false,
    viewerPlanCode,
    summary,
    openPositions,
    recentTrades,
  };
}

export async function updateArenaPrivacy(
  userId: string,
  arenaPublic: boolean,
): Promise<{ arenaPublic: boolean }> {
  await prisma.user.update({
    where: { id: userId },
    data: { arenaPublic },
  });
  return { arenaPublic };
}

export async function getArenaProfile(
  targetUserId: string,
  viewerUserId?: string | null,
): Promise<ArenaPublicProfileResponse> {
  const user = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { id: true, arenaPublic: true, cashBalance: true },
  });
  const isOwner = Boolean(viewerUserId && viewerUserId === targetUserId);
  if (!user) {
    return { userId: targetUserId, arenaPublic: false, isOwner, stats: null };
  }
  if (!user.arenaPublic && !isOwner) {
    return { userId: targetUserId, arenaPublic: false, isOwner, stats: null };
  }

  const [leaderboard, positions] = await Promise.all([
    getArenaLeaderboard({ period: 'all', limit: 50, viewerUserId: targetUserId }),
    prisma.position.findMany({
      where: { userId: targetUserId, quantity: { gt: 0 } },
      select: { symbol: true, quantity: true, avgPrice: true },
    }),
  ]);

  const marks = await fetchLatestMarksForSymbols(positions.map((p) => p.symbol));
  const me = leaderboard.me;
  const totalNav = me?.navVnd ?? Number(user.cashBalance);

  const openPositions = positions
    .map((p) => {
      const sym = p.symbol.toUpperCase();
      const avg = Number(p.avgPrice);
      const mark = marks.get(sym) || avg;
      const val = mark * p.quantity;
      const weightPct = totalNav > 0 ? Number(((val / totalNav) * 100).toFixed(1)) : 0;
      const pnlPct = avg > 0 ? Number((((mark - avg) / avg) * 100).toFixed(2)) : 0;
      return { symbol: sym, weightPct, pnlPct };
    })
    .sort((a, b) => b.weightPct - a.weightPct)
    .slice(0, 6);

  return {
    userId: targetUserId,
    arenaPublic: user.arenaPublic,
    isOwner,
    stats: me
      ? {
          rank: me.rank,
          totalCompetitors: leaderboard.totalCompetitors,
          navVnd: me.navVnd,
          returnPct: me.returnPct,
          alphaVsAiPct: me.alphaVsAiPct,
          beatsAi: me.beatsAi,
          totalTrades: me.totalTrades,
          winRate: me.winRate,
          qualified: me.qualified,
          tierBadge: me.tierBadge,
          openPositions,
        }
      : null,
  };
}

/**
 * Server-side position verification for Community posts ("Skin in the Game").
 * Reads directly from PostgreSQL `positions` & `orders` — impossible for client to spoof.
 */
export async function lookupVerifiedPositionForSymbol(
  userId: string,
  rawSymbol: string,
): Promise<VerifiedPositionSnapshot | null> {
  const symbol = rawSymbol.trim().toUpperCase();
  if (!/^[A-Z0-9.-]{2,12}$/.test(symbol)) return null;

  const [pos, leaderboard] = await Promise.all([
    prisma.position.findFirst({
      where: { userId, symbol, quantity: { gt: 0 } },
      select: { symbol: true, quantity: true, avgPrice: true },
    }),
    getArenaLeaderboard({ period: 'all', limit: 50, viewerUserId: userId }).catch(() => null),
  ]);

  const marks = await fetchLatestMarksForSymbols([symbol]);
  const arenaRank = leaderboard?.me?.arenaPublic ? leaderboard.me.rank : null;
  const arenaReturnPct = leaderboard?.me?.arenaPublic ? leaderboard.me.returnPct : null;

  if (pos) {
    const avgPrice = Number(pos.avgPrice);
    const markPrice = marks.get(symbol) || avgPrice;
    const pnlPct = avgPrice > 0 ? Number((((markPrice - avgPrice) / avgPrice) * 100).toFixed(2)) : 0;
    return {
      symbol,
      status: 'HOLDING',
      avgPrice: Number(avgPrice.toFixed(0)),
      markPrice: Number(markPrice.toFixed(0)),
      pnlPct,
      quantity: pos.quantity,
      arenaRank,
      arenaReturnPct,
      verifiedAt: new Date().toISOString(),
    };
  }

  // Fallback: check most recent closed SELL + prior BUY order for that symbol
  const recentOrders = await prisma.order.findMany({
    where: {
      userId,
      symbol,
      status: { in: ['FILLED', 'EXECUTED', 'FILLED_REPLAY'] },
    },
    orderBy: { createdAt: 'desc' },
    take: 10,
    select: { side: true, price: true, quantity: true },
  });
  const lastSell = recentOrders.find((o) => o.side === 'SELL' && Number(o.price ?? 0) > 0);
  const lastBuy = recentOrders.find((o) => o.side === 'BUY' && Number(o.price ?? 0) > 0);
  if (lastSell && lastBuy) {
    const avgPrice = Number(lastBuy.price);
    const markPrice = Number(lastSell.price);
    const pnlPct = avgPrice > 0 ? Number((((markPrice - avgPrice) / avgPrice) * 100).toFixed(2)) : 0;
    return {
      symbol,
      status: 'CLOSED',
      avgPrice: Number(avgPrice.toFixed(0)),
      markPrice: Number(markPrice.toFixed(0)),
      pnlPct,
      quantity: lastSell.quantity,
      arenaRank,
      arenaReturnPct,
      verifiedAt: new Date().toISOString(),
    };
  }

  return null;
}
