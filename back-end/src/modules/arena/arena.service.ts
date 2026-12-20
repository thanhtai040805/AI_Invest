import prisma from '../../config/database';
import { config } from '../../config';
import { cached } from '../../utils/cache';
import { notificationsService } from '../notifications/notifications.service';

export type ArenaPeriod = '30d' | '90d' | 'all';

export const ARENA_STARTING_CASH = 1_000_000_000;
export const ARENA_QUALIFY_MIN_TRADES = 3;
export const AI_FUND_ACCOUNT_ID = 'MAIN_FUND';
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
  asOf: string;
  totalCompetitors: number;
  qualifiedCount: number;
  beatingAiCount: number;
  aiFund: ArenaCompetitorDto;
  me: (ArenaCompetitorDto & { arenaPublic: boolean }) | null;
  entries: ArenaCompetitorDto[];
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
  myTrades: number;
  myWinRate: number | null;
  aiOpenPositions: number;
  aiDrawdownTier: string;
  series: Array<{
    date: string;
    userPct: number;
    aiPct: number;
    vniPct: number | null;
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

async function computeAiFundSnapshot(): Promise<{
  navVnd: number;
  returnPct: number;
  openPositionsCount: number;
  totalTrades: number;
  topSymbols: string[];
  drawdownTier: string;
}> {
  const [account, latestNav, openPaperTrades, totalPaperTrades] = await Promise.all([
    prisma.portfolio_account.findUnique({ where: { account_id: AI_FUND_ACCOUNT_ID } }).catch(() => null),
    prisma.portfolio_nav_history
      .findFirst({
        where: { account_id: AI_FUND_ACCOUNT_ID },
        orderBy: { date: 'desc' },
      })
      .catch(() => null),
    prisma.paper_trades
      .findMany({
        where: { account_id: AI_FUND_ACCOUNT_ID, status: 'OPEN' },
        select: { ticker: true },
        take: 10,
      })
      .catch(() => []),
    prisma.paper_trades.count({ where: { account_id: AI_FUND_ACCOUNT_ID } }).catch(() => 0),
  ]);

  const rawNav = Number(account?.total_nav ?? latestNav?.total_nav ?? ARENA_STARTING_CASH);
  const navVnd = Number.isFinite(rawNav) && rawNav > 0 ? Number(rawNav.toFixed(2)) : ARENA_STARTING_CASH;
  const returnPct = Number((((navVnd - ARENA_STARTING_CASH) / ARENA_STARTING_CASH) * 100).toFixed(2));
  const topSymbols = Array.from(new Set(openPaperTrades.map((t) => t.ticker.toUpperCase()))).slice(0, 3);

  return {
    navVnd,
    returnPct,
    openPositionsCount: openPaperTrades.length,
    totalTrades: totalPaperTrades,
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
    computeAiFundSnapshot(),
  ]);

  const users = rawUsers.filter((u) => !isInternalSystemAccount(u));

  const marks = await fetchLatestMarksForSymbols(positions.map((p) => p.symbol));
  const positionsByUser = new Map<string, typeof positions>();
  for (const p of positions) {
    const list = positionsByUser.get(p.userId) ?? [];
    list.push(p);
    positionsByUser.set(p.userId, list);
  }
  const tradesByUser = new Map(orderCounts.map((r) => [r.userId, Number(r._count._all ?? 0)]));
  const planByUser = new Map(activeSubs.map((s) => [s.userId, s.planCode]));

  const aiReturnPct = aiSnap.returnPct;
  const aiCompetitor: ArenaCompetitorDto = {
    id: AI_FUND_COMPETITOR_ID,
    displayName: 'Quỹ mẫu 12 AI Agents',
    isAiFund: true,
    isMe: false,
    planCode: null,
    rank: 1,
    navVnd: aiSnap.navVnd,
    returnPct: aiReturnPct,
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
    const returnPct = Number((((navVnd - ARENA_STARTING_CASH) / ARENA_STARTING_CASH) * 100).toFixed(2));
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
  limit?: number;
  viewerUserId?: string | null;
}): Promise<ArenaLeaderboardResponse> {
  const period: ArenaPeriod =
    params.period === '30d' || params.period === '90d' ? params.period : 'all';
  const limit = Math.min(50, Math.max(5, Number(params.limit ?? 30) || 30));

  const snapshot = await getCompetitorsSnapshot(period);

  const publicUsers = snapshot.allUsers.filter((u) => u.arenaPublic);
  const merged: ArenaCompetitorDto[] = [
    { ...snapshot.aiFund },
    ...publicUsers.map(({ arenaPublic: _pub, ...rest }) => ({
      ...rest,
      isMe: Boolean(params.viewerUserId && rest.id === params.viewerUserId),
    })),
  ].sort((a, b) => a.rank - b.rank);

  const meRaw = params.viewerUserId
    ? snapshot.allUsers.find((u) => u.id === params.viewerUserId) ?? null
    : null;
  const meDto = meRaw ? { ...meRaw, isMe: true } : null;
  if (params.viewerUserId && meDto) {
    maybeNotifyArenaMilestones(meDto);
  }

  return {
    period,
    asOf: new Date().toISOString(),
    totalCompetitors: merged.length,
    qualifiedCount: publicUsers.filter((u) => u.qualified).length,
    beatingAiCount: publicUsers.filter((u) => u.beatsAi).length,
    aiFund: snapshot.aiFund,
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
): Promise<ArenaHeadToHeadResponse> {
  const cutoff = periodCutoffDate(period);

  // Run leaderboard + NAV histories + VNI benchmark fully in parallel (zero sequential cold waterfall)
  const [leaderboard, aiHistory, userHistory, vniRows, aiAccount] = await Promise.all([
    getArenaLeaderboard({ period, limit: 50, viewerUserId: userId }),
    prisma.portfolio_nav_history
      .findMany({
        where: {
          account_id: AI_FUND_ACCOUNT_ID,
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

  const vniSorted = [...vniRows]
    .filter((r) => Number(r.close ?? 0) > 0)
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  const dateSet = new Set<string>();
  const aiMap = new Map<string, number>();
  const userMap = new Map<string, number>();
  const vniMap = new Map<string, number>();

  for (const r of aiHistory) {
    const d = new Date(r.date).toISOString().slice(0, 10);
    dateSet.add(d);
    aiMap.set(d, Number(r.total_nav));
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
  const baseAi = aiMap.get(firstDate) ?? ARENA_STARTING_CASH;
  const baseUser = userMap.get(firstDate) ?? ARENA_STARTING_CASH;
  let baseVni: number | null = null;
  for (const d of sortedDates) {
    const px = vniMap.get(d);
    if (px && px > 0) {
      baseVni = px;
      break;
    }
  }

  let lastAiNav = baseAi;
  let lastUserNav = baseUser;
  let lastVni = baseVni;

  const series = sortedDates.map((d, idx) => {
    const isLast = idx === sortedDates.length - 1;
    if (aiMap.has(d)) lastAiNav = aiMap.get(d)!;
    else if (isLast) lastAiNav = leaderboard.aiFund.navVnd;

    if (userMap.has(d)) lastUserNav = userMap.get(d)!;
    else if (isLast && leaderboard.me) lastUserNav = leaderboard.me.navVnd;

    if (vniMap.has(d)) lastVni = vniMap.get(d)!;

    const aiPct = Number((((lastAiNav - baseAi) / Math.max(1, baseAi)) * 100).toFixed(2));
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
  const aiReturnPct = leaderboard.aiFund.returnPct;

  return {
    period,
    asOf: new Date().toISOString(),
    myRank: leaderboard.me?.rank ?? null,
    totalCompetitors: leaderboard.totalCompetitors,
    myNav,
    aiNav: leaderboard.aiFund.navVnd,
    myReturnPct,
    aiReturnPct,
    vniReturnPct: lastPt?.vniPct ?? null,
    alphaVsAiPct: Number((myReturnPct - aiReturnPct).toFixed(2)),
    myMaxDrawdownPct: computeMaxDrawdownPct(series.map((s) => s.userPct)),
    aiMaxDrawdownPct: computeMaxDrawdownPct(series.map((s) => s.aiPct)),
    myTrades: leaderboard.me?.totalTrades ?? 0,
    myWinRate: leaderboard.me?.winRate ?? null,
    aiOpenPositions: leaderboard.aiFund.openPositionsCount,
    aiDrawdownTier: String(aiAccount?.drawdown_tier || 'GREEN'),
    series,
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
