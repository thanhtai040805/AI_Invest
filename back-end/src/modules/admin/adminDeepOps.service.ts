import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import prisma from '../../config/database';
import {
  buildTotpOtpAuthUri,
  encryptTotpSecret,
  generateTotpSecretBase32,
  maskEmail,
} from './admin.crypto';
import { estimateAiCostUsd } from './adminFinops.service';
import { adminLedgerService } from './adminLedger.service';
import { adminSessionService } from './adminSession.service';
import {
  AdminSessionRecord,
  SystemUserRole,
  UserAccountStatus,
  isAdminRole,
} from './admin.types';

const MULTI_AGENT_ACCOUNT_ID =
  process.env.MULTI_AGENT_ACCOUNT_ID?.trim() || '940b0c70-2010-42f3-b947-797e6419b794';

const SYSTEM_REPLAY_NAME_RE = /replay|botai|thesis dev|ml-fund/i;

export const AGENT_12_CATALOG = [
  {
    key: 'agent_01_surveillance',
    code: 'AGENT 01',
    name: 'Market Surveillance (HMM & CSAD)',
    layer: 'SURVEILLANCE',
    table: 'log_market_surveillance',
    hasTicker: false,
    mission: 'Nhận diện chế độ vĩ mô Sticky HMM, độ rộng MA50/MA200, VIX VN và bầy đàn CSAD.',
  },
  {
    key: 'agent_02_discovery',
    code: 'AGENT 02',
    name: 'Universe Discovery & Beneish Gate',
    layer: 'SURVEILLANCE',
    table: 'log_universe_discovery',
    hasTicker: false,
    mission: 'Sàng lọc thanh khoản HOSE và chặn gian lận BCTC Lớp 0 bằng Beneish M-Score.',
  },
  {
    key: 'agent_03_research',
    code: 'AGENT 03',
    name: 'Equity Research (F1–F6 CSS)',
    layer: 'ALPHA_RESEARCH',
    table: 'log_equity_research',
    hasTicker: true,
    mission: 'Chấm điểm 6 nhân tố định lượng (Value, Quality, Momentum, Earnings, Flow, Technical).',
  },
  {
    key: 'agent_04_thesis',
    code: 'AGENT 04',
    name: 'Investment Thesis Architect',
    layer: 'ALPHA_RESEARCH',
    table: 'log_investment_thesis',
    hasTicker: true,
    mission: 'Tổng hợp luận điểm đầu tư, ngòi nổ tăng giá (Catalyst), kịch bản Pre-Mortem và mục tiêu giá.',
  },
  {
    key: 'agent_05_counter',
    code: 'AGENT 05',
    name: 'Counter-Thesis Devil’s Advocate',
    layer: 'ALPHA_RESEARCH',
    table: 'log_counter_thesis',
    hasTicker: true,
    mission: 'Phản biện đối kháng 3 tầng (CTS), kiểm tra Rule of Three và áp trần quy mô vị thế.',
  },
  {
    key: 'agent_06_cio',
    code: 'AGENT 06',
    name: 'Strategy CIO & Conflict Arbiter',
    layer: 'CIO_ALLOCATION',
    table: 'log_strategy_cio',
    hasTicker: false,
    mission: 'Phân xử xung đột giữa Alpha và Phản biện, ban hành chỉ thị tiền mặt chiến lược (IOS v5.1).',
  },
  {
    key: 'agent_07_allocation',
    code: 'AGENT 07',
    name: 'Portfolio Allocation (Quarter-Kelly)',
    layer: 'CIO_ALLOCATION',
    table: 'log_portfolio_allocation',
    hasTicker: true,
    mission: 'Tính toán tỷ trọng vốn tối ưu Quarter-Kelly theo xác suất thắng và biên lợi nhuận/rủi ro.',
  },
  {
    key: 'agent_08_risk',
    code: 'AGENT 08',
    name: 'Pre-Trade Risk Gate (ES 97.5% & GARCH)',
    layer: 'CIO_ALLOCATION',
    table: 'log_portfolio_risk',
    hasTicker: false,
    mission: 'Kiểm định Expected Shortfall 97.5%, hiệp phương sai ngành và dự trữ tiền mặt GARCH.',
  },
  {
    key: 'agent_09_execution',
    code: 'AGENT 09',
    name: 'Trade Execution (VWAP & Slicing)',
    layer: 'EXECUTION_GOV',
    table: 'log_trade_execution',
    hasTicker: true,
    mission: 'Chia nhỏ lệnh theo thanh khoản ADTV20, kiểm soát trượt giá (Slippage bps) và chu kỳ T+2.5.',
  },
  {
    key: 'agent_10_monitoring',
    code: 'AGENT 10',
    name: 'Position & 6-Tier Stop-Loss Monitor',
    layer: 'EXECUTION_GOV',
    table: 'log_position_monitoring',
    hasTicker: true,
    mission: 'Theo dõi sức khỏe vị thế theo thời gian thực, kích hoạt cắt lỗ cứng 6 tầng (T0–T5).',
  },
  {
    key: 'agent_11_rl',
    code: 'AGENT 11',
    name: 'EOD Reinforcement Learning & IC',
    layer: 'EXECUTION_GOV',
    table: 'log_reinforcement_learning',
    hasTicker: false,
    mission: 'Đo suy thoái nhân tố Rolling 20d/60d IC (CDC) và cập nhật trọng số học tăng cường cuối phiên.',
  },
  {
    key: 'agent_12_governance',
    code: 'AGENT 12',
    name: 'Sovereign System Governance',
    layer: 'EXECUTION_GOV',
    table: 'log_system_governance',
    hasTicker: false,
    mission: 'Thực thi Hiến pháp 6 Điều luật cứng (DIEU_1..6), Kill-Switch và kiểm toán chuỗi băm SHA-256.',
  },
] as const;

export type AgentCatalogKey = (typeof AGENT_12_CATALOG)[number]['key'];

function sanitizeBigIntAndDecimal<T>(val: T): T {
  return JSON.parse(
    JSON.stringify(val, (_k, v) => {
      if (typeof v === 'bigint') return Number(v);
      if (v && typeof v === 'object' && v.constructor?.name === 'Decimal') {
        return Number(v.toString());
      }
      return v;
    }),
  ) as T;
}

export class AdminDeepOpsService {
  private readonly db: PrismaClient;

  constructor(dbClient: PrismaClient = prisma) {
    this.db = dbClient;
  }

  // ── 1. USER 360° DIRECTORY, PROFILE DOSSIER & LIFECYCLE CONTROLS ───────────

  async listUsersEnhanced(params: {
    limit?: number;
    cursorCreatedAt?: string;
    cursorId?: string;
    roleFilter?: string;
    statusFilter?: string;
    accountKind?: 'all' | 'human' | 'system_replay';
    search?: string;
  }) {
    const take = Math.max(1, Math.min(params.limit ?? 50, 100));
    const cleanSearch = params.search?.trim();

    const where: Prisma.UserWhereInput = {
      ...(params.roleFilter && params.roleFilter !== 'ALL' ? { role: params.roleFilter } : {}),
      ...(params.statusFilter && params.statusFilter !== 'ALL' ? { status: params.statusFilter } : {}),
      ...(cleanSearch
        ? {
            OR: [
              { displayName: { contains: cleanSearch, mode: 'insensitive' } },
              { email: { contains: cleanSearch, mode: 'insensitive' } },
              { id: { startsWith: cleanSearch } },
            ],
          }
        : {}),
    };

    if (params.cursorCreatedAt && params.cursorId) {
      const dt = new Date(params.cursorCreatedAt);
      if (!Number.isNaN(dt.getTime())) {
        where.AND = [
          {
            OR: [
              { createdAt: { lt: dt } },
              { createdAt: dt, id: { lt: params.cursorId } },
            ],
          },
        ];
      }
    }

    const now = new Date();
    const startOfToday = new Date();
    startOfToday.setUTCHours(0, 0, 0, 0);

    const rows = await this.db.user.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      include: {
        adminCredentials: {
          where: { isActive: true },
          select: { credentialType: true, label: true },
        },
        _count: {
          select: {
            orders: true,
            positions: true,
            chatSessions: true,
            watchlists: true,
            alerts: true,
            posts: true,
          },
        },
      },
    });

    const filteredRows =
      params.accountKind === 'human'
        ? rows.filter(
            (u) => u.id !== MULTI_AGENT_ACCOUNT_ID && !SYSTEM_REPLAY_NAME_RE.test(u.displayName ?? ''),
          )
        : params.accountKind === 'system_replay'
          ? rows.filter(
              (u) => u.id === MULTI_AGENT_ACCOUNT_ID || SYSTEM_REPLAY_NAME_RE.test(u.displayName ?? ''),
            )
          : rows;

    const hasMore = filteredRows.length > take;
    const slice = hasMore ? filteredRows.slice(0, take) : filteredRows;
    const userIds = slice.map((u) => u.id);

    const hasRaw =
      typeof (this.db as unknown as { $queryRawUnsafe?: unknown }).$queryRawUnsafe === 'function';
    const since40dIso = new Date(Date.now() - 40 * 86_400_000).toISOString();

    const [
      usageGroups,
      activeTokenGroups,
      allUsersForSummary,
      totalOrdersCount,
      totalPositionsCount,
      totalActiveTokens,
      rawActivityEvents,
    ] = await Promise.all([
      userIds.length > 0 && typeof this.db.aiUsageLedger?.groupBy === 'function'
        ? this.db.aiUsageLedger
            .groupBy({
              by: ['userId'],
              where: { userId: { in: userIds }, createdAt: { gte: startOfToday } },
              _sum: { promptTokens: true, completionTokens: true, reasoningTokens: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
      userIds.length > 0 && typeof (this.db.refreshToken as unknown as { groupBy?: unknown })?.groupBy === 'function'
        ? this.db.refreshToken
            .groupBy({
              by: ['userId'],
              where: { userId: { in: userIds }, isRevoked: false, expiresAt: { gt: now } },
              _count: { _all: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
      this.db.user
        .findMany({
          select: { id: true, email: true, displayName: true, role: true, status: true, cashBalance: true },
        })
        .catch(() => []),
      typeof this.db.order?.count === 'function' ? this.db.order.count().catch(() => 0) : Promise.resolve(0),
      typeof this.db.position?.count === 'function' ? this.db.position.count().catch(() => 0) : Promise.resolve(0),
      typeof this.db.refreshToken?.count === 'function'
        ? this.db.refreshToken.count({ where: { isRevoked: false, expiresAt: { gt: now } } }).catch(() => 0)
        : Promise.resolve(0),
      hasRaw
        ? this.db
            .$queryRawUnsafe<Array<{ user_id: string; ts: Date | string; kind: string }>>(
              `SELECT user_id, ts, kind FROM (
                SELECT id AS user_id, last_login_at AS ts, 'login' AS kind FROM users WHERE last_login_at IS NOT NULL AND last_login_at >= $1::timestamptz
                UNION ALL
                SELECT id AS user_id, created_at AS ts, 'signup' AS kind FROM users WHERE created_at >= $1::timestamptz
                UNION ALL
                SELECT user_id, created_at AS ts, 'jwt_session' AS kind FROM refresh_tokens WHERE created_at >= $1::timestamptz
                UNION ALL
                SELECT user_id, created_at AS ts, 'chat_open' AS kind FROM chat_sessions WHERE created_at >= $1::timestamptz
                UNION ALL
                SELECT cs.user_id, cm.created_at AS ts, 'chat_turn' AS kind FROM chat_messages cm JOIN chat_sessions cs ON cs.id = cm.session_id WHERE cm.created_at >= $1::timestamptz
                UNION ALL
                SELECT user_id, created_at AS ts, 'order' AS kind FROM orders WHERE created_at >= $1::timestamptz
                UNION ALL
                SELECT user_id, created_at AS ts, 'watchlist' AS kind FROM watchlists WHERE created_at >= $1::timestamptz
                UNION ALL
                SELECT actor_id AS user_id, created_at AS ts, 'admin_op' AS kind FROM admin_audit_logs WHERE actor_id IS NOT NULL AND created_at >= $1::timestamptz
              ) ev
              ORDER BY ts ASC`,
              since40dIso,
            )
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    const tokenMap = new Map<string, number>();
    for (const g of usageGroups) {
      if (g.userId) {
        tokenMap.set(
          g.userId,
          (g._sum.promptTokens ?? 0) + (g._sum.completionTokens ?? 0) + (g._sum.reasoningTokens ?? 0),
        );
      }
    }

    const activeJwtMap = new Map<string, number>();
    for (const t of activeTokenGroups) {
      activeJwtMap.set(t.userId, t._count._all);
    }

    // Build 35-day ICT rolling calendar & online duration estimator per user
    const toIctYmd = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
    const toIctHr = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).getUTCHours();
    const todayIctKey = toIctYmd(now);
    const sevenDaysAgoKey = toIctYmd(new Date(now.getTime() - 6 * 86_400_000));
    const dateColumns = Array.from({ length: 35 }, (_, idx) =>
      toIctYmd(new Date(now.getTime() - (34 - idx) * 86_400_000)),
    );
    const dateColSet = new Set(dateColumns);

    const perUserDayTimestamps = new Map<string, Map<string, number[]>>();
    const perUserHourly = new Map<string, number[]>();
    const perUserLastSeen = new Map<string, string>();
    const systemHourlyProfile = Array.from({ length: 24 }, () => 0);

    for (const ev of rawActivityEvents) {
      if (!ev.user_id || !ev.ts) continue;
      const dt = ev.ts instanceof Date ? ev.ts : new Date(String(ev.ts));
      if (Number.isNaN(dt.getTime())) continue;
      const iso = dt.toISOString();
      const prevSeen = perUserLastSeen.get(ev.user_id);
      if (!prevSeen || iso > prevSeen) perUserLastSeen.set(ev.user_id, iso);

      const dKey = toIctYmd(dt);
      const hr = toIctHr(dt);
      if (dateColSet.has(dKey)) {
        let dayMap = perUserDayTimestamps.get(ev.user_id);
        if (!dayMap) {
          dayMap = new Map();
          perUserDayTimestamps.set(ev.user_id, dayMap);
        }
        const tsList = dayMap.get(dKey) ?? [];
        tsList.push(dt.getTime());
        dayMap.set(dKey, tsList);

        const uHr = perUserHourly.get(ev.user_id) ?? Array.from({ length: 24 }, () => 0);
        uHr[hr] += 1;
        perUserHourly.set(ev.user_id, uHr);
        systemHourlyProfile[hr] += 1;
      }
    }

    // Session burst estimator: consecutive events <= 30m belong to same online session (base 10m + elapsed, capped 480m/day)
    const estimateSessionMinutes = (sortedMs: number[]): { minutes: number; sessions: number } => {
      if (sortedMs.length === 0) return { minutes: 0, sessions: 0 };
      let sessions = 1;
      let totalMs = 10 * 60_000;
      for (let i = 1; i < sortedMs.length; i++) {
        const gap = sortedMs[i] - sortedMs[i - 1];
        if (gap <= 30 * 60_000) {
          totalMs += Math.max(60_000, gap);
        } else {
          sessions += 1;
          totalMs += 10 * 60_000;
        }
      }
      return {
        minutes: Math.min(480, Math.max(8, Math.round(totalMs / 60_000))),
        sessions,
      };
    };

    let activeTodayUsers = 0;
    let activeLast7dUsers = 0;
    let totalSessions35d = 0;
    let totalEstimatedMinutes35d = 0;

    const userStatsLookup = new Map<
      string,
      { activeDays35d: number; totalEvents35d: number; totalMinutes35d: number; lastSeenAt: string | null }
    >();

    const userActivityRows = slice.map((u) => {
      const isFund = u.id === MULTI_AGENT_ACCOUNT_ID;
      const isReplay = isFund || SYSTEM_REPLAY_NAME_RE.test(u.displayName ?? '');
      const dayMap = perUserDayTimestamps.get(u.id);
      let activeDays35d = 0;
      let totalEvents35d = 0;
      let totalMinutes35d = 0;
      let activeToday = false;
      let active7d = false;

      const cells = dateColumns.map((dKey) => {
        const rawList = dayMap?.get(dKey) ?? [];
        if (rawList.length === 0) {
          return { date: dKey, events: 0, minutes: 0 };
        }
        const sorted = [...rawList].sort((a, b) => a - b);
        const est = estimateSessionMinutes(sorted);
        activeDays35d += 1;
        totalEvents35d += sorted.length;
        totalMinutes35d += est.minutes;
        totalSessions35d += est.sessions;
        totalEstimatedMinutes35d += est.minutes;
        if (dKey === todayIctKey) activeToday = true;
        if (dKey >= sevenDaysAgoKey) active7d = true;
        return { date: dKey, events: sorted.length, minutes: est.minutes };
      });

      if (activeToday) activeTodayUsers += 1;
      if (active7d) activeLast7dUsers += 1;

      const lastSeenAt =
        perUserLastSeen.get(u.id) ?? u.lastLoginAt?.toISOString() ?? u.createdAt.toISOString();
      userStatsLookup.set(u.id, {
        activeDays35d,
        totalEvents35d,
        totalMinutes35d,
        lastSeenAt,
      });

      return {
        userId: u.id,
        displayName: u.displayName || maskEmail(u.email),
        emailMask: maskEmail(u.email),
        role: u.role,
        accountType: (isFund ? 'MULTI_AGENT_FUND' : isReplay ? 'SYSTEM_REPLAY' : 'INVESTOR') as
          | 'MULTI_AGENT_FUND'
          | 'SYSTEM_REPLAY'
          | 'INVESTOR',
        activeDays35d,
        totalEvents35d,
        totalMinutes35d,
        lastSeenAt,
        hourlyProfile: perUserHourly.get(u.id) ?? Array.from({ length: 24 }, () => 0),
        cells,
      };
    });

    const summary = {
      totalUsers: allUsersForSummary.length || slice.length,
      activeUsers: allUsersForSummary.filter((u) => u.status === 'ACTIVE').length,
      suspendedOrLockedUsers: allUsersForSummary.filter((u) => u.status !== 'ACTIVE').length,
      adminCount: allUsersForSummary.filter((u) => u.role !== 'USER').length,
      totalCashBalanceVnd: allUsersForSummary.reduce((acc, u) => acc + Number(u.cashBalance ?? 0), 0),
      totalOrdersCount,
      totalPositionsCount,
      activeRefreshTokens: totalActiveTokens,
      activeTodayUsers,
      activeLast7dUsers,
      totalSessions35d,
      totalEstimatedMinutes35d,
    };

    const last = slice[slice.length - 1];
    return {
      summary,
      activityAnalytics: {
        dateColumns,
        todayIct: todayIctKey,
        activeTodayUsers,
        activeLast7dUsers,
        totalSessions35d,
        totalEstimatedMinutes35d,
        systemHourlyProfile,
        userRows: userActivityRows.sort(
          (a, b) => b.totalMinutes35d - a.totalMinutes35d || b.totalEvents35d - a.totalEvents35d,
        ),
      },
      items: slice.map((u) => {
        const isFund = u.id === MULTI_AGENT_ACCOUNT_ID;
        const isReplay = isFund || SYSTEM_REPLAY_NAME_RE.test(u.displayName ?? '');
        const actStat = userStatsLookup.get(u.id);
        return {
          id: u.id,
          emailMask: maskEmail(u.email),
          displayName: u.displayName,
          role: u.role,
          status: u.status,
          accountType: isFund ? 'MULTI_AGENT_FUND' : isReplay ? 'SYSTEM_REPLAY' : 'INVESTOR',
          aiDailyTokenQuota: u.aiDailyTokenQuota,
          usedTokensToday: tokenMap.get(u.id) ?? 0,
          cashBalance: Number(u.cashBalance),
          winRate: u.winRate ?? 0,
          mfaMethods: u.adminCredentials.map((c) => c.credentialType),
          ordersCount: u._count?.orders ?? 0,
          positionsCount: u._count?.positions ?? 0,
          sessionsCount: u._count?.chatSessions ?? 0,
          watchlistsCount: u._count?.watchlists ?? 0,
          alertsCount: u._count?.alerts ?? 0,
          postsCount: u._count?.posts ?? 0,
          activeRefreshTokensCount: activeJwtMap.get(u.id) ?? 0,
          activeDays35d: actStat?.activeDays35d ?? 0,
          estimatedOnlineMinutes35d: actStat?.totalMinutes35d ?? 0,
          lastSeenAt: actStat?.lastSeenAt ?? u.lastLoginAt?.toISOString() ?? null,
          lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
          createdAt: u.createdAt.toISOString(),
        };
      }),
      nextCursor: hasMore && last ? { createdAt: last.createdAt.toISOString(), id: last.id } : null,
    };
  }

  async getUser360Dossier(userId: string) {
    const now = new Date();
    const startOfToday = new Date();
    startOfToday.setUTCHours(0, 0, 0, 0);

    const user = await this.db.user.findUnique({
      where: { id: userId },
      include: {
        positions: {
          include: {
            stock: { select: { name: true, refPrice: true, sector: true, exchange: true } },
          },
          orderBy: { openedAt: 'desc' },
        },
        orders: {
          orderBy: { createdAt: 'desc' },
          take: 40,
        },
        watchlists: {
          orderBy: { createdAt: 'desc' },
        },
        alerts: {
          orderBy: { createdAt: 'desc' },
          take: 25,
        },
        adminCredentials: {
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            credentialType: true,
            label: true,
            signCount: true,
            isActive: true,
            lastUsedAt: true,
            createdAt: true,
          },
        },
        posts: {
          orderBy: { createdAt: 'desc' },
          take: 15,
        },
        comments: {
          orderBy: { createdAt: 'desc' },
          take: 15,
        },
      },
    });

    if (!user) {
      throw Object.assign(new Error('Không tìm thấy tài khoản người dùng.'), {
        statusCode: 404,
        code: 'USER_NOT_FOUND',
      });
    }

    const [
      portfolioAccount,
      navHistory,
      activeTokens,
      totalActiveTokenCount,
      chatSessions,
      recentAiUsage,
      todayUsageAgg,
      lifetimeUsageAgg,
      auditLogs,
    ] = await Promise.all([
      this.db.portfolio_account.findUnique({ where: { account_id: userId } }).catch(() => null),
      this.db.portfolio_nav_history
        .findMany({
          where: { account_id: userId },
          orderBy: { date: 'asc' },
          take: 60,
        })
        .catch(() => []),
      this.db.refreshToken
        .findMany({
          where: { userId, isRevoked: false, expiresAt: { gt: now } },
          orderBy: { createdAt: 'desc' },
          take: 25,
        })
        .catch(() => []),
      this.db.refreshToken
        .count({ where: { userId, isRevoked: false, expiresAt: { gt: now } } })
        .catch(() => 0),
      this.db.chatSession
        .findMany({
          where: { userId },
          orderBy: { createdAt: 'desc' },
          take: 20,
          include: {
            _count: { select: { messages: true } },
            messages: {
              orderBy: { createdAt: 'desc' },
              take: 1,
              select: { role: true, content: true, createdAt: true },
            },
          },
        })
        .catch(() => []),
      this.db.aiUsageLedger
        .findMany({
          where: { userId },
          orderBy: { createdAt: 'desc' },
          take: 25,
        })
        .catch(() => []),
      this.db.aiUsageLedger
        .aggregate({
          where: { userId, createdAt: { gte: startOfToday } },
          _sum: { promptTokens: true, completionTokens: true, reasoningTokens: true },
        })
        .catch(() => ({ _sum: { promptTokens: 0, completionTokens: 0, reasoningTokens: 0 } })),
      this.db.aiUsageLedger
        .aggregate({
          where: { userId },
          _sum: { estimatedCostUsd: true, promptTokens: true, completionTokens: true },
          _count: { _all: true },
        })
        .catch(() => ({
          _sum: { estimatedCostUsd: null, promptTokens: 0, completionTokens: 0 },
          _count: { _all: 0 },
        })),
      this.db.adminAuditLog
        .findMany({
          where: {
            OR: [{ targetId: userId }, { actorId: userId }],
          },
          orderBy: { id: 'desc' },
          take: 30,
        })
        .catch(() => []),
    ]);

    const usedTokensToday =
      (todayUsageAgg._sum.promptTokens ?? 0) +
      (todayUsageAgg._sum.completionTokens ?? 0) +
      (todayUsageAgg._sum.reasoningTokens ?? 0);

    const positionsFormatted = user.positions.map((p) => {
      const avg = Number(p.avgPrice);
      const ref = p.stock?.refPrice ? Number(p.stock.refPrice) : avg;
      const marketValue = ref * p.quantity;
      const costBasis = avg * p.quantity;
      return {
        id: p.id,
        symbol: p.symbol,
        stockName: p.stock?.name ?? p.symbol,
        sector: p.stock?.sector ?? null,
        quantity: p.quantity,
        avgPrice: avg,
        refPrice: ref,
        peakPrice: Number(p.peakPrice),
        marketValue,
        unrealizedPnl: marketValue - costBasis,
        unrealizedPnlPct: costBasis > 0 ? Number((((marketValue - costBasis) / costBasis) * 100).toFixed(2)) : 0,
        openedAt: p.openedAt.toISOString(),
      };
    });

    const totalPositionsMarketValue = positionsFormatted.reduce((s, p) => s + p.marketValue, 0);
    const cashBalance = Number(user.cashBalance);

    return {
      profile: {
        id: user.id,
        emailMask: maskEmail(user.email),
        displayName: user.displayName,
        role: user.role,
        status: user.status,
        isMultiAgentFund: user.id === MULTI_AGENT_ACCOUNT_ID,
        cashBalance,
        positionsMarketValue: totalPositionsMarketValue,
        estimatedTotalEquity: cashBalance + totalPositionsMarketValue,
        winRate: user.winRate ?? 0,
        aiDailyTokenQuota: user.aiDailyTokenQuota,
        usedTokensToday,
        lifetimeAiCalls: lifetimeUsageAgg._count._all,
        lifetimeAiCostUsd: Number(lifetimeUsageAgg._sum.estimatedCostUsd ?? 0),
        createdAt: user.createdAt.toISOString(),
        lastLoginAt: user.lastLoginAt?.toISOString() ?? null,
      },
      portfolioAccount: portfolioAccount
        ? {
            accountId: portfolioAccount.account_id,
            cashBalance: Number(portfolioAccount.cash_balance),
            totalNav: Number(portfolioAccount.total_nav),
            peakNav: Number(portfolioAccount.peak_nav),
            drawdownTier: portfolioAccount.drawdown_tier ?? 'GREEN',
            updatedAt: portfolioAccount.updated_at?.toISOString() ?? null,
          }
        : null,
      navHistory: navHistory.map((n) => ({
        date: n.date.toISOString().slice(0, 10),
        totalNav: Number(n.total_nav),
        cashBalance: Number(n.cash_balance),
      })),
      positions: positionsFormatted,
      orders: user.orders.map((o) => ({
        id: o.id,
        symbol: o.symbol,
        side: o.side,
        orderType: o.orderType,
        price: o.price !== null ? Number(o.price) : null,
        quantity: o.quantity,
        status: o.status,
        createdAt: o.createdAt.toISOString(),
      })),
      watchlists: user.watchlists.map((w) => ({
        id: w.id,
        name: w.name,
        symbols: w.symbols,
        createdAt: w.createdAt.toISOString(),
      })),
      alerts: user.alerts.map((a) => ({
        id: a.id,
        symbol: a.symbol,
        condition: a.condition,
        targetValue: Number(a.targetValue),
        isActive: a.isActive,
        triggeredAt: a.triggeredAt?.toISOString() ?? null,
        createdAt: a.createdAt.toISOString(),
      })),
      sessions: {
        totalActiveRefreshTokens: totalActiveTokenCount,
        items: activeTokens.map((t) => ({
          id: t.id,
          tokenIdPrefix: `${t.tokenId.slice(0, 10)}…`,
          createdAt: t.createdAt.toISOString(),
          expiresAt: t.expiresAt.toISOString(),
        })),
      },
      mfaCredentials: user.adminCredentials.map((c) => ({
        id: c.id,
        credentialType: c.credentialType,
        label: c.label,
        signCount: c.signCount,
        isActive: c.isActive,
        lastUsedAt: c.lastUsedAt?.toISOString() ?? null,
        createdAt: c.createdAt.toISOString(),
      })),
      chatSessions: chatSessions.map((cs) => ({
        id: cs.id,
        title: cs.title ?? 'Phiên nghiên cứu không tiêu đề',
        messagesCount: cs._count.messages,
        lastMessagePreview: cs.messages[0]?.content.slice(0, 140) ?? null,
        createdAt: cs.createdAt.toISOString(),
      })),
      aiUsage: recentAiUsage.map((u) => ({
        id: u.id,
        workflow: u.workflow,
        model: u.model,
        ticker: u.ticker,
        promptTokens: u.promptTokens,
        cachedTokens: u.cachedTokens,
        completionTokens: u.completionTokens,
        estimatedCostUsd: Number(u.estimatedCostUsd),
        latencyMs: u.latencyMs,
        createdAt: u.createdAt.toISOString(),
      })),
      community: {
        posts: user.posts.map((p) => ({
          id: p.id,
          content: p.content.slice(0, 220),
          taggedSymbols: p.taggedSymbols,
          likesCount: p.likesCount,
          commentsCount: p.commentsCount,
          createdAt: p.createdAt.toISOString(),
        })),
        comments: user.comments.map((c) => ({
          id: c.id,
          postId: c.postId,
          content: c.content.slice(0, 200),
          createdAt: c.createdAt.toISOString(),
        })),
      },
      auditHistory: auditLogs.map((l) => ({
        id: l.id,
        createdAt: l.createdAt.toISOString(),
        actorEmailMask: l.actorEmailMask,
        actorRole: l.actorRole,
        action: l.action,
        tier: l.tier,
        diffSummary: l.diffSummary,
        currentHash: l.currentHash,
      })),
    };
  }

  async createUserAccount(
    actor: AdminSessionRecord,
    ipHash: string,
    input: {
      email: string;
      displayName: string;
      password: string;
      role: SystemUserRole;
      status: UserAccountStatus;
      cashBalance: number;
      aiDailyTokenQuota: number;
      enrollInitialTotp?: boolean;
      reason: string;
    },
  ) {
    if (input.role !== 'USER' && actor.role !== 'SUPER_ADMIN') {
      throw Object.assign(
        new Error('Chỉ SUPER_ADMIN mới được phép khởi tạo tài khoản mang vai trò Quản trị viên.'),
        { statusCode: 403, code: 'SUPER_ADMIN_REQUIRED_FOR_ROLE_GRANT' },
      );
    }

    const email = input.email.trim().toLowerCase();
    const existing = await this.db.user.findUnique({ where: { email } });
    if (existing) {
      throw Object.assign(new Error('Email này đã tồn tại trên hệ thống.'), {
        statusCode: 409,
        code: 'EMAIL_ALREADY_EXISTS',
      });
    }

    const passwordHash = await bcrypt.hash(input.password, 12);
    let totpSecretBase32: string | null = null;
    let otpauthUri: string | null = null;

    const created = await this.db.$transaction(async (tx) => {
      const newUser = await tx.user.create({
        data: {
          email,
          passwordHash,
          displayName: input.displayName.trim(),
          role: input.role,
          status: input.status,
          cashBalance: new Prisma.Decimal(input.cashBalance),
          aiDailyTokenQuota: input.aiDailyTokenQuota,
        },
      });

      if (isAdminRole(input.role) && input.enrollInitialTotp !== false) {
        totpSecretBase32 = generateTotpSecretBase32();
        otpauthUri = buildTotpOtpAuthUri(email, totpSecretBase32);
        const enc = encryptTotpSecret(totpSecretBase32);
        await tx.adminCredential.create({
          data: {
            userId: newUser.id,
            credentialType: 'TOTP',
            label: 'Admin Provisioned Initial TOTP',
            totpCiphertext: enc.ciphertext,
            totpIv: enc.iv,
            totpAuthTag: enc.authTag,
          },
        });
      }

      await adminLedgerService.appendLog(
        {
          actorId: actor.userId,
          actorEmailMask: actor.emailMask,
          actorRole: actor.role,
          ipHash,
          action: 'IAM_USER_CREATED',
          tier: 'TIER_2_SUDO',
          targetType: 'users',
          targetId: newUser.id,
          stepUpVerified: true,
          diffSummary: {
            emailMask: maskEmail(email),
            displayName: newUser.displayName,
            role: newUser.role,
            status: newUser.status,
            cashBalance: input.cashBalance,
            aiDailyTokenQuota: input.aiDailyTokenQuota,
            enrolledInitialTotp: Boolean(totpSecretBase32),
            reason: input.reason,
          },
        },
        tx,
      );

      return newUser;
    });

    return {
      id: created.id,
      emailMask: maskEmail(created.email),
      displayName: created.displayName,
      role: created.role,
      status: created.status,
      cashBalance: Number(created.cashBalance),
      aiDailyTokenQuota: created.aiDailyTokenQuota,
      totpSecretBase32,
      otpauthUri,
    };
  }

  async updateUserExtended(
    actor: AdminSessionRecord,
    ipHash: string,
    targetUserId: string,
    patch: {
      displayName?: string;
      role?: SystemUserRole;
      status?: UserAccountStatus;
      aiDailyTokenQuota?: number;
      revokeSessions?: boolean;
      reason: string;
    },
  ) {
    if (patch.role && patch.role !== 'USER' && actor.role !== 'SUPER_ADMIN') {
      throw Object.assign(
        new Error('Chỉ SUPER_ADMIN mới có quyền cấp hoặc thay đổi vai trò quản trị viên.'),
        { statusCode: 403, code: 'SUPER_ADMIN_REQUIRED_FOR_ROLE_GRANT' },
      );
    }

    const target = await this.db.user.findUnique({
      where: { id: targetUserId },
      select: {
        id: true,
        email: true,
        displayName: true,
        role: true,
        status: true,
        aiDailyTokenQuota: true,
      },
    });
    if (!target) {
      throw Object.assign(new Error('Không tìm thấy người dùng.'), {
        statusCode: 404,
        code: 'USER_NOT_FOUND',
      });
    }
    if (target.id === actor.userId && patch.status && patch.status !== 'ACTIVE') {
      throw Object.assign(new Error('Không thể tự khóa tài khoản quản trị của chính mình.'), {
        statusCode: 400,
        code: 'CANNOT_SELF_LOCK',
      });
    }
    if (target.id === actor.userId && patch.role && patch.role !== target.role) {
      throw Object.assign(new Error('Không thể tự hạ cấp vai trò quản trị của chính mình.'), {
        statusCode: 400,
        code: 'CANNOT_SELF_DEMOTE',
      });
    }

    const updated = await this.db.$transaction(async (tx) => {
      const nextUser = await tx.user.update({
        where: { id: targetUserId },
        data: {
          ...(patch.displayName !== undefined ? { displayName: patch.displayName.trim() } : {}),
          ...(patch.role ? { role: patch.role } : {}),
          ...(patch.status ? { status: patch.status } : {}),
          ...(patch.aiDailyTokenQuota !== undefined
            ? { aiDailyTokenQuota: patch.aiDailyTokenQuota }
            : {}),
        },
        select: {
          id: true,
          email: true,
          displayName: true,
          role: true,
          status: true,
          aiDailyTokenQuota: true,
        },
      });

      const mustRevokeTokens =
        Boolean(patch.revokeSessions) ||
        (patch.status !== undefined && patch.status !== 'ACTIVE') ||
        (patch.role !== undefined && patch.role !== target.role);

      if (mustRevokeTokens) {
        await tx.refreshToken.updateMany({
          where: { userId: targetUserId, isRevoked: false },
          data: { isRevoked: true },
        });
      }

      await adminLedgerService.appendLog(
        {
          actorId: actor.userId,
          actorEmailMask: actor.emailMask,
          actorRole: actor.role,
          ipHash,
          action: 'IAM_USER_ACCOUNT_UPDATED',
          tier: 'TIER_2_SUDO',
          targetType: 'users',
          targetId: targetUserId,
          stepUpVerified: true,
          diffSummary: {
            targetEmailMask: maskEmail(target.email),
            before: {
              displayName: target.displayName,
              role: target.role,
              status: target.status,
              aiDailyTokenQuota: target.aiDailyTokenQuota,
            },
            after: {
              displayName: nextUser.displayName,
              role: nextUser.role,
              status: nextUser.status,
              aiDailyTokenQuota: nextUser.aiDailyTokenQuota,
            },
            sessionsRevoked: mustRevokeTokens,
            reason: patch.reason,
          },
        },
        tx,
      );

      return { nextUser, mustRevokeTokens };
    });

    if (updated.mustRevokeTokens) {
      await adminSessionService.revokeAllSessionsForUser(targetUserId);
    }

    return {
      id: updated.nextUser.id,
      emailMask: maskEmail(updated.nextUser.email),
      displayName: updated.nextUser.displayName,
      role: updated.nextUser.role,
      status: updated.nextUser.status,
      aiDailyTokenQuota: updated.nextUser.aiDailyTokenQuota,
    };
  }

  async resetUserPassword(
    actor: AdminSessionRecord,
    ipHash: string,
    targetUserId: string,
    params: { newPassword?: string; reason: string },
  ) {
    const target = await this.db.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, email: true, role: true },
    });
    if (!target) {
      throw Object.assign(new Error('Không tìm thấy tài khoản người dùng.'), {
        statusCode: 404,
        code: 'USER_NOT_FOUND',
      });
    }
    if (target.role !== 'USER' && actor.role !== 'SUPER_ADMIN') {
      throw Object.assign(
        new Error('Chỉ SUPER_ADMIN mới được đặt lại mật khẩu của tài khoản quản trị viên khác.'),
        { statusCode: 403, code: 'SUPER_ADMIN_REQUIRED' },
      );
    }

    const generatedPassword =
      params.newPassword && params.newPassword.trim().length >= 8
        ? null
        : `AI#${crypto.randomBytes(9).toString('base64url')}!9`;
    const effectivePassword = generatedPassword ?? params.newPassword!.trim();
    const passwordHash = await bcrypt.hash(effectivePassword, 12);

    await this.db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: targetUserId },
        data: { passwordHash },
      });
      await tx.refreshToken.updateMany({
        where: { userId: targetUserId, isRevoked: false },
        data: { isRevoked: true },
      });
      await adminLedgerService.appendLog(
        {
          actorId: actor.userId,
          actorEmailMask: actor.emailMask,
          actorRole: actor.role,
          ipHash,
          action: 'IAM_USER_PASSWORD_RESET',
          tier: 'TIER_2_SUDO',
          targetType: 'users',
          targetId: targetUserId,
          stepUpVerified: true,
          diffSummary: {
            targetEmailMask: maskEmail(target.email),
            autoGenerated: Boolean(generatedPassword),
            revokedAllTokens: true,
            reason: params.reason,
          },
        },
        tx,
      );
    });

    if (targetUserId !== actor.userId) {
      await adminSessionService.revokeAllSessionsForUser(targetUserId);
    }

    return {
      userId: target.id,
      emailMask: maskEmail(target.email),
      temporaryPassword: generatedPassword,
      sessionsRevoked: true,
    };
  }

  async adjustUserCashBalance(
    actor: AdminSessionRecord,
    ipHash: string,
    targetUserId: string,
    params: { mode: 'ADD' | 'SUBTRACT' | 'SET'; amountVnd: number; reason: string },
  ) {
    const target = await this.db.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, email: true, cashBalance: true },
    });
    if (!target) {
      throw Object.assign(new Error('Không tìm thấy người dùng.'), {
        statusCode: 404,
        code: 'USER_NOT_FOUND',
      });
    }

    const beforeCash = Number(target.cashBalance);
    let afterCash = beforeCash;
    if (params.mode === 'ADD') afterCash = beforeCash + params.amountVnd;
    else if (params.mode === 'SUBTRACT') afterCash = beforeCash - params.amountVnd;
    else afterCash = params.amountVnd;

    if (!Number.isFinite(afterCash) || afterCash < 0 || afterCash > 1_000_000_000_000) {
      throw Object.assign(
        new Error('Số dư tiền mặt sau điều chỉnh phải nằm trong khoảng 0 ₫ đến 1.000 tỷ ₫.'),
        { statusCode: 400, code: 'INVALID_CASH_BALANCE_RESULT' },
      );
    }

    const delta = afterCash - beforeCash;

    await this.db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: targetUserId },
        data: { cashBalance: new Prisma.Decimal(afterCash) },
      });

      const fundAcc = await tx.portfolio_account
        .findUnique({ where: { account_id: targetUserId } })
        .catch(() => null);
      if (fundAcc) {
        const nextNav = Math.max(0, Number(fundAcc.total_nav) + delta);
        const nextPeak = Math.max(Number(fundAcc.peak_nav), nextNav);
        await tx.portfolio_account.update({
          where: { account_id: targetUserId },
          data: {
            cash_balance: new Prisma.Decimal(afterCash),
            total_nav: new Prisma.Decimal(nextNav),
            peak_nav: new Prisma.Decimal(nextPeak),
            updated_at: new Date(),
          },
        });
      }

      await adminLedgerService.appendLog(
        {
          actorId: actor.userId,
          actorEmailMask: actor.emailMask,
          actorRole: actor.role,
          ipHash,
          action: 'IAM_USER_CASH_ADJUSTED',
          tier: 'TIER_2_SUDO',
          targetType: 'users',
          targetId: targetUserId,
          stepUpVerified: true,
          diffSummary: {
            targetEmailMask: maskEmail(target.email),
            mode: params.mode,
            amountVnd: params.amountVnd,
            beforeCashVnd: beforeCash,
            afterCashVnd: afterCash,
            deltaVnd: delta,
            reason: params.reason,
          },
        },
        tx,
      );
    });

    return {
      userId: target.id,
      beforeCashVnd: beforeCash,
      afterCashVnd: afterCash,
      deltaVnd: delta,
    };
  }

  async revokeUserSessions(
    actor: AdminSessionRecord,
    ipHash: string,
    targetUserId: string,
    params: { refreshTokenId?: string; reason: string },
  ) {
    const target = await this.db.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, email: true },
    });
    if (!target) {
      throw Object.assign(new Error('Không tìm thấy người dùng.'), {
        statusCode: 404,
        code: 'USER_NOT_FOUND',
      });
    }

    const revoked = await this.db.$transaction(async (tx) => {
      const res = await tx.refreshToken.updateMany({
        where: {
          userId: targetUserId,
          isRevoked: false,
          ...(params.refreshTokenId ? { id: params.refreshTokenId } : {}),
        },
        data: { isRevoked: true },
      });

      await adminLedgerService.appendLog(
        {
          actorId: actor.userId,
          actorEmailMask: actor.emailMask,
          actorRole: actor.role,
          ipHash,
          action: 'IAM_USER_SESSIONS_REVOKED',
          tier: 'TIER_1',
          targetType: 'refresh_tokens',
          targetId: targetUserId,
          diffSummary: {
            targetEmailMask: maskEmail(target.email),
            scope: params.refreshTokenId ? 'SINGLE_TOKEN' : 'ALL_USER_SESSIONS',
            revokedCount: res.count,
            reason: params.reason,
          },
        },
        tx,
      );
      return res.count;
    });

    if (!params.refreshTokenId && targetUserId !== actor.userId) {
      await adminSessionService.revokeAllSessionsForUser(targetUserId);
    }

    return { revokedCount: revoked };
  }

  async revokeUserMfaCredential(
    actor: AdminSessionRecord,
    ipHash: string,
    targetUserId: string,
    credentialId: string,
    reason: string,
  ) {
    const cred = await this.db.adminCredential.findFirst({
      where: { id: credentialId, userId: targetUserId },
    });
    if (!cred) {
      throw Object.assign(new Error('Không tìm thấy thiết bị MFA.'), {
        statusCode: 404,
        code: 'MFA_CREDENTIAL_NOT_FOUND',
      });
    }

    await this.db.$transaction(async (tx) => {
      await tx.adminCredential.update({
        where: { id: credentialId },
        data: { isActive: false },
      });
      await adminLedgerService.appendLog(
        {
          actorId: actor.userId,
          actorEmailMask: actor.emailMask,
          actorRole: actor.role,
          ipHash,
          action: 'IAM_USER_MFA_REVOKED',
          tier: 'TIER_2_SUDO',
          targetType: 'admin_credentials',
          targetId: credentialId,
          stepUpVerified: true,
          diffSummary: {
            targetUserId,
            credentialType: cred.credentialType,
            label: cred.label,
            reason,
          },
        },
        tx,
      );
    });

    return { revoked: true, credentialId };
  }

  async cancelOrderAsAdmin(
    actor: AdminSessionRecord,
    ipHash: string,
    orderId: string,
    reason: string,
  ) {
    const order = await this.db.order.findUnique({
      where: { id: orderId },
      include: { user: { select: { email: true } } },
    });
    if (!order) {
      throw Object.assign(new Error('Không tìm thấy lệnh giao dịch.'), {
        statusCode: 404,
        code: 'ORDER_NOT_FOUND',
      });
    }
    if (order.status.startsWith('FILLED') || order.status === 'CANCELLED') {
      throw Object.assign(
        new Error(`Không thể hủy lệnh đã ở trạng thái kết thúc (${order.status}).`),
        { statusCode: 409, code: 'ORDER_NOT_CANCELLABLE' },
      );
    }

    await this.db.$transaction(async (tx) => {
      await tx.order.update({
        where: { id: orderId },
        data: { status: 'CANCELLED' },
      });
      await adminLedgerService.appendLog(
        {
          actorId: actor.userId,
          actorEmailMask: actor.emailMask,
          actorRole: actor.role,
          ipHash,
          action: 'OMS_ORDER_CANCELLED_BY_ADMIN',
          tier: 'TIER_2_SUDO',
          targetType: 'orders',
          targetId: orderId,
          stepUpVerified: true,
          diffSummary: {
            userEmailMask: maskEmail(order.user.email),
            symbol: order.symbol,
            side: order.side,
            quantity: order.quantity,
            previousStatus: order.status,
            nextStatus: 'CANCELLED',
            reason,
          },
        },
        tx,
      );
    });

    return { cancelled: true, orderId, symbol: order.symbol };
  }

  async deleteEmptyUserAccount(
    actor: AdminSessionRecord,
    ipHash: string,
    targetUserId: string,
    reason: string,
  ) {
    if (actor.role !== 'SUPER_ADMIN') {
      throw Object.assign(new Error('Chỉ SUPER_ADMIN mới được xóa vĩnh viễn tài khoản.'), {
        statusCode: 403,
        code: 'SUPER_ADMIN_REQUIRED',
      });
    }
    if (targetUserId === actor.userId) {
      throw Object.assign(new Error('Không thể tự xóa tài khoản quản trị đang đăng nhập.'), {
        statusCode: 400,
        code: 'CANNOT_SELF_DELETE',
      });
    }
    if (targetUserId === MULTI_AGENT_ACCOUNT_ID) {
      throw Object.assign(new Error('Không được phép xóa tài khoản Quỹ Định lượng Multi-Agent.'), {
        statusCode: 403,
        code: 'PROTECTED_FUND_ACCOUNT',
      });
    }

    const target = await this.db.user.findUnique({
      where: { id: targetUserId },
      include: {
        _count: {
          select: { orders: true, positions: true, madeApprovals: true, checkedApprovals: true },
        },
      },
    });
    if (!target) {
      throw Object.assign(new Error('Không tìm thấy tài khoản.'), {
        statusCode: 404,
        code: 'USER_NOT_FOUND',
      });
    }

    if (
      target._count.orders > 0 ||
      target._count.positions > 0 ||
      target._count.madeApprovals > 0 ||
      target._count.checkedApprovals > 0
    ) {
      throw Object.assign(
        new Error(
          `Tài khoản có lịch sử sổ lệnh (${target._count.orders} lệnh, ${target._count.positions} vị thế). Vui lòng dùng trạng thái SUSPENDED hoặc LOCKED thay vì xóa cứng để bảo toàn kiểm toán tài chính.`,
        ),
        { statusCode: 409, code: 'USER_HAS_FINANCIAL_LEDGER_HISTORY' },
      );
    }

    await this.db.$transaction(async (tx) => {
      await tx.refreshToken.deleteMany({ where: { userId: targetUserId } });
      await tx.watchlist.deleteMany({ where: { userId: targetUserId } });
      await tx.alert.deleteMany({ where: { userId: targetUserId } });
      await tx.screenerPreset.deleteMany({ where: { userId: targetUserId } });
      await tx.chartDrawing.deleteMany({ where: { userId: targetUserId } });
      await tx.reaction.deleteMany({ where: { userId: targetUserId } });
      await tx.comment.deleteMany({ where: { authorId: targetUserId } });
      await tx.post.deleteMany({ where: { authorId: targetUserId } });
      const sessions = await tx.chatSession.findMany({
        where: { userId: targetUserId },
        select: { id: true },
      });
      if (sessions.length > 0) {
        await tx.chatMessage.deleteMany({
          where: { sessionId: { in: sessions.map((s) => s.id) } },
        });
        await tx.chatSession.deleteMany({ where: { userId: targetUserId } });
      }
      await tx.user.delete({ where: { id: targetUserId } });

      await adminLedgerService.appendLog(
        {
          actorId: actor.userId,
          actorEmailMask: actor.emailMask,
          actorRole: actor.role,
          ipHash,
          action: 'IAM_EMPTY_USER_DELETED',
          tier: 'TIER_2_SUDO',
          targetType: 'users',
          targetId: targetUserId,
          stepUpVerified: true,
          diffSummary: {
            deletedEmailMask: maskEmail(target.email),
            deletedDisplayName: target.displayName,
            deletedRole: target.role,
            reason,
          },
        },
        tx,
      );
    });

    await adminSessionService.revokeAllSessionsForUser(targetUserId);
    return { deleted: true, userId: targetUserId };
  }

  // ── 2. DEEP 12-AGENT QUANT TELEMETRY, TRACE LOGS & GOVERNANCE CONTROLS ─────

  async getDeep12AgentsSnapshot() {
    if (typeof (this.db as unknown as { $queryRawUnsafe?: unknown }).$queryRawUnsafe !== 'function') {
      return null;
    }

    const agentCountQueries = AGENT_12_CATALOG.map(async (ag) => {
      const rows = await this.db
        .$queryRawUnsafe<Array<{ cnt: number; latest_at: Date | null }>>(
          `SELECT COUNT(*)::int AS cnt, MAX(created_at) AS latest_at FROM ${ag.table}`,
        )
        .catch(() => [{ cnt: 0, latest_at: null }]);
      return {
        ...ag,
        totalRuns: rows[0]?.cnt ?? 0,
        latestAt: rows[0]?.latest_at ? new Date(rows[0].latest_at).toISOString() : null,
      };
    });

    const [
      agentStats,
      latestRegime,
      anomalies,
      fundAccounts,
      navHistory,
      thesesRows,
      cioDirectives,
      recentDecisions,
      campaigns,
      rlWeights,
      kellyMatrix,
      jobStates,
      stockGroupStats,
      auditLogsCountRow,
    ] = await Promise.all([
      Promise.all(agentCountQueries),
      this.db.market_regimes.findFirst({ orderBy: { date: 'desc' } }).catch(() => null),
      this.db.market_anomalies.findMany({ orderBy: { id: 'desc' }, take: 15 }).catch(() => []),
      this.db.portfolio_account.findMany({ orderBy: { updated_at: 'desc' } }).catch(() => []),
      this.db.portfolio_nav_history
        .findMany({
          where: { account_id: MULTI_AGENT_ACCOUNT_ID },
          orderBy: { date: 'asc' },
          take: 90,
        })
        .catch(() => []),
      this.db.investment_theses
        .findMany({
          orderBy: { created_at: 'desc' },
          take: 30,
          include: { counter_thesis_verdicts: true },
        })
        .catch(() => []),
      this.db.cio_strategic_directives
        .findMany({ orderBy: { created_at: 'desc' }, take: 10 })
        .catch(() => []),
      this.db.portfolio_decisions
        .findMany({ orderBy: { created_at: 'desc' }, take: 25 })
        .catch(() => []),
      this.db.portfolio_campaigns
        .findMany({ orderBy: { updated_at: 'desc' }, take: 20 })
        .catch(() => []),
      this.db.rl_factor_weights.findMany({ orderBy: { regime: 'asc' } }).catch(() => []),
      this.db.kelly_win_rate_matrix.findMany().catch(() => []),
      this.db.job_states.findMany().catch(() => []),
      this.db
        .$queryRawUnsafe<
          Array<{
            total: number;
            group_a: number;
            group_b: number;
            group_c: number;
            halted_or_restricted: number;
            beneish_pass: number;
            beneish_warn_fail: number;
          }>
        >(
          `SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE universe_group = 'A')::int AS group_a,
            COUNT(*) FILTER (WHERE universe_group = 'B')::int AS group_b,
            COUNT(*) FILTER (WHERE universe_group NOT IN ('A', 'B') OR universe_group IS NULL)::int AS group_c,
            COUNT(*) FILTER (WHERE trading_status IS NOT NULL AND trading_status <> 'NORMAL')::int AS halted_or_restricted,
            COUNT(*) FILTER (WHERE beneish_status = 'PASS')::int AS beneish_pass,
            COUNT(*) FILTER (WHERE beneish_status IN ('WARNING', 'FAIL', 'MANIPULATOR', 'FLAGGED'))::int AS beneish_warn_fail
          FROM stocks`,
        )
        .catch(() => []),
      this.db.audit_logs.count().catch(() => 0),
    ]);

    return {
      multiAgentAccountId: MULTI_AGENT_ACCOUNT_ID,
      agentAuditBlocksCount: auditLogsCountRow,
      agents: agentStats,
      latestRegime: latestRegime
        ? {
            date: latestRegime.date.toISOString().slice(0, 10),
            currentRegime: latestRegime.current_regime,
            vixVnAnalog: latestRegime.vix_vn_analog !== null ? Number(latestRegime.vix_vn_analog) : null,
            breadthAboveMa50Pct:
              latestRegime.breadth_above_ma50_pct !== null
                ? Number(latestRegime.breadth_above_ma50_pct)
                : null,
            hmmPosteriors: latestRegime.hmm_posteriors,
          }
        : null,
      anomalies: anomalies.map((a) => ({
        id: Number(a.id),
        date: a.date.toISOString().slice(0, 10),
        anomalyType: a.anomaly_type,
        severity: a.severity,
        description: a.description,
      })),
      fundAccounts: fundAccounts.map((f) => ({
        accountId: f.account_id,
        isPrimaryMultiAgent: f.account_id === MULTI_AGENT_ACCOUNT_ID,
        cashBalance: Number(f.cash_balance),
        totalNav: Number(f.total_nav),
        peakNav: Number(f.peak_nav),
        drawdownPct:
          Number(f.peak_nav) > 0
            ? Number((((Number(f.total_nav) - Number(f.peak_nav)) / Number(f.peak_nav)) * 100).toFixed(2))
            : 0,
        drawdownTier: f.drawdown_tier ?? 'GREEN',
        updatedAt: f.updated_at?.toISOString() ?? null,
      })),
      navHistory: navHistory.map((n) => ({
        date: n.date.toISOString().slice(0, 10),
        totalNav: Number(n.total_nav),
        cashBalance: Number(n.cash_balance),
      })),
      theses: thesesRows.map((t) => ({
        thesisId: t.thesis_id,
        ticker: t.ticker,
        status: t.status ?? 'ACTIVE',
        catalystType: t.catalyst_type,
        catalystDescription: t.catalyst_description,
        timelineMonths: t.timeline_months,
        entryPrice: t.entry_price_estimated !== null ? Number(t.entry_price_estimated) : null,
        targetPrice: t.target_price !== null ? Number(t.target_price) : null,
        confirmingSignals: t.confirming_signals,
        invalidationConditions: t.invalidation_conditions,
        preMortemScenarios: t.pre_mortem_scenarios,
        createdAt: t.created_at?.toISOString() ?? null,
        counterVerdict: t.counter_thesis_verdicts
          ? {
              ctsScore: Number(t.counter_thesis_verdicts.cts_score),
              verdict: t.counter_thesis_verdicts.verdict,
              ruleOfThreePassed: Boolean(t.counter_thesis_verdicts.rule_of_three_passed),
              holes: t.counter_thesis_verdicts.holes,
              executionConstraints: t.counter_thesis_verdicts.execution_constraints,
              rationale: t.counter_thesis_verdicts.rationale,
              evaluatedAt: t.counter_thesis_verdicts.evaluated_at?.toISOString() ?? null,
            }
          : null,
      })),
      cioDirectives: cioDirectives.map((d) => ({
        directiveId: d.directive_id,
        policyVersion: d.policy_version,
        status: d.status,
        macroRegime: d.macro_regime,
        riskAppetite: d.risk_appetite,
        strategicCashTargetPct: Number(d.strategic_cash_target_pct),
        sectorTilt: d.sector_tilt,
        rationale: d.rationale,
        effectiveFrom: d.effective_from.toISOString().slice(0, 10),
        decisionHash: d.decision_hash,
      })),
      recentDecisions: recentDecisions.map((d) => ({
        decisionId: d.decision_id,
        date: d.date.toISOString().slice(0, 10),
        ticker: d.ticker,
        action: d.action,
        targetShares: d.target_shares,
        allocatedWeightPct: Number(d.allocated_weight_pct),
        rationale: d.rationale,
      })),
      campaigns: campaigns.map((c) => ({
        campaignId: c.campaign_id,
        ticker: c.ticker,
        direction: c.direction,
        finalTargetWeight: Number(c.final_target_weight),
        currentWeight: Number(c.current_weight),
        targetShares: c.target_shares,
        accumulatedShares: c.accumulated_shares,
        status: c.status,
        updatedAt: c.updated_at?.toISOString() ?? null,
      })),
      rlWeights: rlWeights.map((r) => ({
        regime: r.regime,
        f1Value: Number(r.f1_value_weight),
        f2Quality: Number(r.f2_quality_weight),
        f3Momentum: Number(r.f3_momentum_weight),
        f4Earnings: Number(r.f4_earnings_weight),
        f5Flow: Number(r.f5_flow_weight),
        f6Technical: Number(r.f6_technical_weight),
        learningEpoch: r.learning_epoch,
      })),
      kellyMatrix: kellyMatrix.map((k) => ({
        regime: k.regime,
        convictionTier: k.conviction_tier,
        winRateP: Number(k.win_rate_p),
        payoffRatioB: Number(k.payoff_ratio_b),
        sampleCount: k.sample_count,
      })),
      jobStates: jobStates.map((j) => ({
        jobName: j.job_name,
        status: j.status,
        startedAt: j.started_at?.toISOString() ?? null,
        completedAt: j.completed_at?.toISOString() ?? null,
        error: j.error,
        metadata: j.metadata,
      })),
      universeSummary: stockGroupStats[0] ?? {
        total: 0,
        group_a: 0,
        group_b: 0,
        group_c: 0,
        halted_or_restricted: 0,
        beneish_pass: 0,
        beneish_warn_fail: 0,
      },
    };
  }

  async getAgentExecutionLogs(agentKey: string, limit = 25, ticker?: string) {
    const spec = AGENT_12_CATALOG.find((a) => a.key === agentKey);
    if (!spec) {
      throw Object.assign(new Error(`Mã Agent không hợp lệ: ${agentKey}`), {
        statusCode: 400,
        code: 'INVALID_AGENT_KEY',
      });
    }
    const safeLimit = Math.max(1, Math.min(limit, 50));
    const cleanTicker = ticker?.trim().toUpperCase();

    const rows =
      spec.hasTicker && cleanTicker
        ? await this.db.$queryRawUnsafe<unknown[]>(
            `SELECT * FROM ${spec.table} WHERE ticker = $1 ORDER BY id DESC LIMIT $2`,
            cleanTicker,
            safeLimit,
          )
        : await this.db.$queryRawUnsafe<unknown[]>(
            `SELECT * FROM ${spec.table} ORDER BY id DESC LIMIT $1`,
            safeLimit,
          );

    return {
      agent: spec,
      items: sanitizeBigIntAndDecimal(rows),
    };
  }

  async updateGovernanceRuleDirect(
    actor: AdminSessionRecord,
    ipHash: string,
    ruleId: string,
    patch: { isActive?: boolean; parameters?: Record<string, unknown>; reason: string },
  ) {
    if (actor.role !== 'SUPER_ADMIN') {
      throw Object.assign(
        new Error(
          'Cập nhật trực tiếp Điều luật cứng yêu cầu SUPER_ADMIN. Vận hành viên QUANT_OPS vui lòng gửi Đề xuất 4-Mắt.',
        ),
        { statusCode: 403, code: 'SUPER_ADMIN_REQUIRED_FOR_DIRECT_RULE_EDIT' },
      );
    }

    const existing = await this.db.governance_rules.findUnique({ where: { rule_id: ruleId } });
    if (!existing) {
      throw Object.assign(new Error(`Không tìm thấy điều luật ${ruleId}.`), {
        statusCode: 404,
        code: 'GOVERNANCE_RULE_NOT_FOUND',
      });
    }

    const updated = await this.db.$transaction(async (tx) => {
      const next = await tx.governance_rules.update({
        where: { rule_id: ruleId },
        data: {
          ...(patch.isActive !== undefined ? { is_active: patch.isActive } : {}),
          ...(patch.parameters !== undefined
            ? { parameters: patch.parameters as Prisma.InputJsonValue }
            : {}),
          updated_at: new Date(),
        },
      });

      await adminLedgerService.appendLog(
        {
          actorId: actor.userId,
          actorEmailMask: actor.emailMask,
          actorRole: actor.role,
          ipHash,
          action: 'QUANT_GOVERNANCE_RULE_DIRECT_UPDATED',
          tier: 'TIER_2_SUDO',
          targetType: 'governance_rules',
          targetId: ruleId,
          stepUpVerified: true,
          diffSummary: {
            before: { isActive: existing.is_active, parameters: existing.parameters },
            after: { isActive: next.is_active, parameters: next.parameters },
            reason: patch.reason,
          },
        },
        tx,
      );
      return next;
    });

    return {
      ruleId: updated.rule_id,
      ruleName: updated.rule_name,
      ruleCategory: updated.rule_category,
      isActive: Boolean(updated.is_active),
      parameters: updated.parameters,
      updatedAt: updated.updated_at?.toISOString() ?? null,
    };
  }

  async updateRiskLimitDirect(
    actor: AdminSessionRecord,
    ipHash: string,
    limitType: string,
    patch: {
      maxSingleStockPct: number;
      maxSectorPct: number;
      hardStopLossPct: number;
      reason: string;
    },
  ) {
    if (actor.role !== 'SUPER_ADMIN') {
      throw Object.assign(
        new Error('Cập nhật trực tiếp Trần rủi ro yêu cầu SUPER_ADMIN (hoặc dùng Đề xuất 4-Mắt).'),
        { statusCode: 403, code: 'SUPER_ADMIN_REQUIRED_FOR_DIRECT_RISK_EDIT' },
      );
    }

    const existing = await this.db.risk_limits.findUnique({ where: { limit_type: limitType } });
    const updated = await this.db.$transaction(async (tx) => {
      const next = await tx.risk_limits.upsert({
        where: { limit_type: limitType },
        create: {
          limit_type: limitType,
          max_single_stock_pct: new Prisma.Decimal(patch.maxSingleStockPct),
          max_sector_pct: new Prisma.Decimal(patch.maxSectorPct),
          hard_stop_loss_pct: new Prisma.Decimal(patch.hardStopLossPct),
          updated_at: new Date(),
        },
        update: {
          max_single_stock_pct: new Prisma.Decimal(patch.maxSingleStockPct),
          max_sector_pct: new Prisma.Decimal(patch.maxSectorPct),
          hard_stop_loss_pct: new Prisma.Decimal(patch.hardStopLossPct),
          updated_at: new Date(),
        },
      });

      await adminLedgerService.appendLog(
        {
          actorId: actor.userId,
          actorEmailMask: actor.emailMask,
          actorRole: actor.role,
          ipHash,
          action: 'QUANT_RISK_LIMIT_DIRECT_UPDATED',
          tier: 'TIER_2_SUDO',
          targetType: 'risk_limits',
          targetId: limitType,
          stepUpVerified: true,
          diffSummary: {
            before: existing
              ? {
                  maxSingleStockPct: Number(existing.max_single_stock_pct),
                  maxSectorPct: Number(existing.max_sector_pct),
                  hardStopLossPct: Number(existing.hard_stop_loss_pct),
                }
              : null,
            after: {
              maxSingleStockPct: patch.maxSingleStockPct,
              maxSectorPct: patch.maxSectorPct,
              hardStopLossPct: patch.hardStopLossPct,
            },
            reason: patch.reason,
          },
        },
        tx,
      );
      return next;
    });

    return {
      limitType: updated.limit_type,
      maxSingleStockPct: Number(updated.max_single_stock_pct),
      maxSectorPct: Number(updated.max_sector_pct),
      hardStopLossPct: Number(updated.hard_stop_loss_pct),
      updatedAt: updated.updated_at?.toISOString() ?? null,
    };
  }

  async listUniverseStocks(params: {
    search?: string;
    universeGroup?: string;
    tradingStatus?: string;
    beneishStatus?: string;
    limit?: number;
  }) {
    const take = Math.max(1, Math.min(params.limit ?? 60, 150));
    const q = params.search?.trim();
    const where: Prisma.StockWhereInput = {
      ...(params.universeGroup && params.universeGroup !== 'ALL'
        ? { universe_group: params.universeGroup }
        : {}),
      ...(params.tradingStatus && params.tradingStatus !== 'ALL'
        ? { trading_status: params.tradingStatus }
        : {}),
      ...(params.beneishStatus && params.beneishStatus !== 'ALL'
        ? { beneish_status: params.beneishStatus }
        : {}),
      ...(q
        ? {
            OR: [
              { symbol: { contains: q.toUpperCase() } },
              { name: { contains: q, mode: 'insensitive' } },
              { sector: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const rows = await this.db.stock.findMany({
      where,
      orderBy: [{ universe_group: 'asc' }, { symbol: 'asc' }],
      take,
    });

    return {
      items: rows.map((s) => ({
        symbol: s.symbol,
        name: s.name,
        exchange: s.exchange,
        sector: s.sector ?? s.industry ?? 'Khác',
        marketCap: s.marketCap !== null ? Number(s.marketCap) : null,
        refPrice: s.refPrice !== null ? Number(s.refPrice) : null,
        universeGroup: s.universe_group ?? 'B',
        tradingStatus: s.trading_status ?? 'NORMAL',
        beneishStatus: s.beneish_status ?? 'PENDING',
        beneishScore: s.beneish_score !== null ? Number(s.beneish_score) : null,
        auditOpinion: s.audit_opinion ?? 'UNQUALIFIED',
        updatedAt: s.updatedAt.toISOString(),
      })),
    };
  }

  async updateStockUniverseControl(
    actor: AdminSessionRecord,
    ipHash: string,
    symbolRaw: string,
    patch: {
      tradingStatus?: 'NORMAL' | 'RESTRICTED' | 'HALTED' | 'BLACKLISTED';
      universeGroup?: 'A' | 'B' | 'C';
      reason: string;
    },
  ) {
    const symbol = symbolRaw.trim().toUpperCase();
    const existing = await this.db.stock.findUnique({ where: { symbol } });
    if (!existing) {
      throw Object.assign(new Error(`Không tìm thấy mã cổ phiếu ${symbol}.`), {
        statusCode: 404,
        code: 'STOCK_NOT_FOUND',
      });
    }

    const updated = await this.db.$transaction(async (tx) => {
      const next = await tx.stock.update({
        where: { symbol },
        data: {
          ...(patch.tradingStatus ? { trading_status: patch.tradingStatus } : {}),
          ...(patch.universeGroup
            ? { universe_group: patch.universeGroup, group_updated_at: new Date() }
            : {}),
        },
      });

      await tx.universe_securities
        .updateMany({
          where: { ticker: symbol },
          data: {
            ...(patch.tradingStatus ? { trading_status: patch.tradingStatus } : {}),
            ...(patch.universeGroup ? { universe_group: patch.universeGroup } : {}),
            updated_at: new Date(),
          },
        })
        .catch(() => null);

      await adminLedgerService.appendLog(
        {
          actorId: actor.userId,
          actorEmailMask: actor.emailMask,
          actorRole: actor.role,
          ipHash,
          action: 'QUANT_STOCK_UNIVERSE_UPDATED',
          tier: 'TIER_2_SUDO',
          targetType: 'stocks',
          targetId: symbol,
          stepUpVerified: true,
          diffSummary: {
            before: {
              tradingStatus: existing.trading_status,
              universeGroup: existing.universe_group,
            },
            after: {
              tradingStatus: next.trading_status,
              universeGroup: next.universe_group,
            },
            reason: patch.reason,
          },
        },
        tx,
      );

      return next;
    });

    return {
      symbol: updated.symbol,
      tradingStatus: updated.trading_status,
      universeGroup: updated.universe_group,
    };
  }

  // ── 3. DEDICATED SYSTEM TOKEN AI & FINOPS ANALYTICS (WITH CALENDAR HEATMAP) ──

  async getDeepTokenAnalytics(params: {
    startDate?: string;
    endDate?: string;
    selectedDate?: string;
    userId?: string;
    source?: 'ALL' | 'EXACT_ONLY' | 'RESEARCH_CHAT' | 'QUANT_AGENTS' | 'MINERU_OCR';
    search?: string;
    dailyBudgetUsd?: number;
  }) {
    const toIctDateKey = (dt: Date): string =>
      new Date(dt.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
    const toIctHour = (dt: Date): number =>
      new Date(dt.getTime() + 7 * 3_600_000).getUTCHours();

    const todayIct = toIctDateKey(new Date());
    const defaultStartIct = toIctDateKey(new Date(Date.now() - 90 * 86_400_000));
    const startDate =
      params.startDate && /^\d{4}-\d{2}-\d{2}$/.test(params.startDate)
        ? params.startDate
        : defaultStartIct;
    const endDate =
      params.endDate && /^\d{4}-\d{2}-\d{2}$/.test(params.endDate)
        ? params.endDate
        : todayIct;
    const selectedDate =
      params.selectedDate && /^\d{4}-\d{2}-\d{2}$/.test(params.selectedDate)
        ? params.selectedDate
        : null;
    const sourceFilter = params.source ?? 'ALL';
    const userFilter = params.userId && params.userId !== 'ALL' ? params.userId : null;
    const cleanSearch = params.search?.trim().toLowerCase() ?? '';
    const dailyBudgetUsd = params.dailyBudgetUsd ?? 75;

    const since180d = new Date(Date.now() - 185 * 86_400_000);

    const [
      allUsers,
      ledgerRows,
      assistantMsgs,
      eqTokenRows,
      thesisRows,
      counterRows,
      ocrRows,
    ] = await Promise.all([
      this.db.user
        .findMany({
          select: {
            id: true,
            email: true,
            displayName: true,
            role: true,
            status: true,
            aiDailyTokenQuota: true,
          },
          orderBy: { createdAt: 'asc' },
        })
        .catch(() => []),
      typeof this.db.aiUsageLedger?.findMany === 'function'
        ? this.db.aiUsageLedger
            .findMany({
              where: { createdAt: { gte: since180d } },
              orderBy: { createdAt: 'desc' },
              take: 1500,
            })
            .catch(() => [])
        : Promise.resolve([]),
      typeof this.db.chatMessage?.findMany === 'function'
        ? this.db.chatMessage
            .findMany({
              where: { role: 'assistant' },
              orderBy: { createdAt: 'desc' },
              take: 500,
              select: {
                id: true,
                sessionId: true,
                createdAt: true,
                metadata: true,
                session: { select: { userId: true, title: true } },
              },
            })
            .catch(() => [])
        : Promise.resolve([]),
      typeof (this.db as unknown as { log_equity_research?: { findMany?: unknown } }).log_equity_research?.findMany ===
      'function'
        ? this.db.log_equity_research
            .findMany({
              where: { llm_prompt_tokens: { gt: 0 } },
              orderBy: { id: 'desc' },
              take: 300,
              select: { id: true, ticker: true, date: true, llm_prompt_tokens: true, created_at: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
      typeof (this.db as unknown as { log_investment_thesis?: { findMany?: unknown } }).log_investment_thesis
        ?.findMany === 'function'
        ? this.db.log_investment_thesis
            .findMany({
              where: { created_at: { gte: since180d } },
              orderBy: { id: 'desc' },
              take: 600,
              select: {
                id: true,
                ticker: true,
                thesis_text: true,
                pre_mortem_scenarios: true,
                analysis_date: true,
                created_at: true,
              },
            })
            .catch(() => [])
        : Promise.resolve([]),
      typeof (this.db as unknown as { log_counter_thesis?: { findMany?: unknown } }).log_counter_thesis?.findMany ===
      'function'
        ? this.db.log_counter_thesis
            .findMany({
              where: { created_at: { gte: since180d } },
              orderBy: { id: 'desc' },
              take: 400,
              select: {
                id: true,
                ticker: true,
                debate_challenge_text: true,
                llm_prompt_response: true,
                verdict: true,
                created_at: true,
              },
            })
            .catch(() => [])
        : Promise.resolve([]),
      typeof (this.db as unknown as { bctc_pipeline_records?: { findMany?: unknown } }).bctc_pipeline_records
        ?.findMany === 'function'
        ? this.db.bctc_pipeline_records
            .findMany({
              where: { is_ocr_completed: true, created_at: { gte: since180d } },
              orderBy: { created_at: 'desc' },
              take: 1300,
              select: {
                id: true,
                ticker: true,
                fiscal_year: true,
                fiscal_quarter: true,
                retained_pages: true,
                total_raw_pages: true,
                created_at: true,
              },
            })
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    const userMap = new Map(
      allUsers.map((u) => {
        const isFund = u.id === MULTI_AGENT_ACCOUNT_ID;
        const isReplay = isFund || SYSTEM_REPLAY_NAME_RE.test(u.displayName ?? '');
        return [
          u.id,
          {
            id: u.id,
            displayName: u.displayName ?? maskEmail(u.email),
            emailMask: maskEmail(u.email),
            role: u.role,
            status: u.status,
            quotaTokens: u.aiDailyTokenQuota,
            accountType: (isFund ? 'MULTI_AGENT_FUND' : isReplay ? 'SYSTEM_REPLAY' : 'INVESTOR') as
              | 'MULTI_AGENT_FUND'
              | 'SYSTEM_REPLAY'
              | 'INVESTOR',
          },
        ];
      }),
    );

    type UnifiedTokenEvent = {
      id: string;
      timestampIso: string;
      dateIct: string;
      hourIct: number;
      userId: string;
      userDisplayName: string;
      userEmailMask: string;
      userRole: string;
      sourceCategory: 'LEDGER' | 'RESEARCH_CHAT' | 'QUANT_AGENTS' | 'MINERU_OCR';
      precision: 'EXACT_LEDGER' | 'EXACT_TELEMETRY' | 'AGENT_PAYLOAD_EST' | 'OCR_PIPELINE';
      workflow: string;
      model: string;
      provider: string;
      ticker: string | null;
      promptTokens: number;
      cachedTokens: number;
      completionTokens: number;
      reasoningTokens: number;
      totalTokens: number;
      ocrPages: number;
      latencyMs: number;
      costUsd: number;
      note: string | null;
    };

    const resolveActor = (uid: string | null | undefined) => {
      const targetId = uid ?? MULTI_AGENT_ACCOUNT_ID;
      const found = userMap.get(targetId);
      if (found) return found;
      return {
        id: targetId,
        displayName: targetId === MULTI_AGENT_ACCOUNT_ID ? 'BotAI (Quỹ 12 Agents)' : 'Tài khoản Hệ thống',
        emailMask: targetId === MULTI_AGENT_ACCOUNT_ID ? 'bo***@aiinvest.com' : 'sys***@aiinvest.vn',
        role: 'USER',
        status: 'ACTIVE',
        quotaTokens: 250_000,
        accountType: 'MULTI_AGENT_FUND' as const,
      };
    };

    const events: UnifiedTokenEvent[] = [];
    const ledgerMessageIds = new Set<string>();

    for (const r of ledgerRows) {
      if (r.messageId) ledgerMessageIds.add(r.messageId);
      const dt = r.createdAt instanceof Date ? r.createdAt : new Date(String(r.createdAt));
      if (Number.isNaN(dt.getTime())) continue;
      const actor = resolveActor(r.userId);
      const totalTokens = (r.promptTokens ?? 0) + (r.completionTokens ?? 0) + (r.reasoningTokens ?? 0);
      events.push({
        id: `led-${r.id}`,
        timestampIso: dt.toISOString(),
        dateIct: toIctDateKey(dt),
        hourIct: toIctHour(dt),
        userId: actor.id,
        userDisplayName: actor.displayName,
        userEmailMask: actor.emailMask,
        userRole: actor.role,
        sourceCategory: 'LEDGER',
        precision: 'EXACT_LEDGER',
        workflow: r.workflow,
        model: r.model,
        provider: r.provider ?? 'deepinfra',
        ticker: r.ticker ?? null,
        promptTokens: r.promptTokens ?? 0,
        cachedTokens: r.cachedTokens ?? 0,
        completionTokens: r.completionTokens ?? 0,
        reasoningTokens: r.reasoningTokens ?? 0,
        totalTokens,
        ocrPages: r.ocrPages ?? 0,
        latencyMs: r.latencyMs ?? 0,
        costUsd: Number(r.estimatedCostUsd ?? 0),
        note: null,
      });
    }

    for (const m of assistantMsgs) {
      if (ledgerMessageIds.has(m.id)) continue;
      const meta = (m.metadata ?? {}) as Record<string, unknown>;
      const tel =
        meta.telemetry && typeof meta.telemetry === 'object' && !Array.isArray(meta.telemetry)
          ? (meta.telemetry as Record<string, unknown>)
          : null;
      if (!tel) continue;

      const dt = m.createdAt instanceof Date ? m.createdAt : new Date(String(m.createdAt));
      if (Number.isNaN(dt.getTime())) continue;

      const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0);
      const promptTokens = num(tel.input_tokens ?? tel.prompt_tokens);
      const cachedTokens = num(tel.cached_tokens ?? tel.prompt_cache_hit_tokens);
      const completionTokens = num(tel.output_tokens ?? tel.completion_tokens);
      const reasoningTokens = num(tel.reasoning_tokens);
      const totalTokens = promptTokens + completionTokens + reasoningTokens;
      if (totalTokens <= 0) continue;

      const model =
        typeof tel.llm_model === 'string' && tel.llm_model.trim()
          ? tel.llm_model.trim()
          : 'deepseek-ai/DeepSeek-V4-Flash';
      const rawCost = tel.cost_usd ?? tel.estimated_cost_usd ?? tel.total_cost_usd;
      const costUsd =
        typeof rawCost === 'number' && Number.isFinite(rawCost) && rawCost >= 0
          ? Number(rawCost.toFixed(6))
          : estimateAiCostUsd({ model, promptTokens, cachedTokens, completionTokens, reasoningTokens });

      const actor = resolveActor(m.session?.userId);
      const ticker =
        typeof meta.primary_ticker === 'string' && meta.primary_ticker.trim()
          ? meta.primary_ticker.trim().toUpperCase()
          : null;
      const playbook = typeof tel.playbook_id === 'string' ? tel.playbook_id : null;

      events.push({
        id: `chat-${m.id}`,
        timestampIso: dt.toISOString(),
        dateIct: toIctDateKey(dt),
        hourIct: toIctHour(dt),
        userId: actor.id,
        userDisplayName: actor.displayName,
        userEmailMask: actor.emailMask,
        userRole: actor.role,
        sourceCategory: 'RESEARCH_CHAT',
        precision: 'EXACT_TELEMETRY',
        workflow: `RESEARCH_CHAT_${String(meta.chat_mode ?? 'GENERAL').toUpperCase()}`,
        model,
        provider: 'deepinfra',
        ticker,
        promptTokens,
        cachedTokens,
        completionTokens,
        reasoningTokens,
        totalTokens,
        ocrPages: 0,
        latencyMs: num(tel.latency_ms),
        costUsd,
        note: playbook ? `${m.session?.title ?? 'Research'} · ${playbook}` : (m.session?.title ?? null),
      });
    }

    for (const eq of eqTokenRows) {
      const dt = eq.created_at ?? eq.date;
      if (!dt) continue;
      const dObj = dt instanceof Date ? dt : new Date(String(dt));
      if (Number.isNaN(dObj.getTime()) || dObj < since180d) continue;
      const pTok = Math.max(0, Number(eq.llm_prompt_tokens ?? 0));
      if (pTok <= 0) continue;
      const actor = resolveActor(MULTI_AGENT_ACCOUNT_ID);
      const model = 'deepseek-ai/DeepSeek-V4-Flash';
      events.push({
        id: `eq-${String(eq.id)}`,
        timestampIso: dObj.toISOString(),
        dateIct: toIctDateKey(dObj),
        hourIct: toIctHour(dObj),
        userId: actor.id,
        userDisplayName: actor.displayName,
        userEmailMask: actor.emailMask,
        userRole: actor.role,
        sourceCategory: 'QUANT_AGENTS',
        precision: 'EXACT_TELEMETRY',
        workflow: 'AGENT_03_EQUITY_RESEARCH',
        model,
        provider: 'deepinfra',
        ticker: eq.ticker,
        promptTokens: pTok,
        cachedTokens: 0,
        completionTokens: 0,
        reasoningTokens: 0,
        totalTokens: pTok,
        ocrPages: 0,
        latencyMs: 0,
        costUsd: estimateAiCostUsd({ model, promptTokens: pTok }),
        note: `Agent 03 F1–F6 CSS (${eq.ticker})`,
      });
    }

    for (const th of thesisRows) {
      const dt = th.created_at ?? th.analysis_date;
      if (!dt) continue;
      const dObj = dt instanceof Date ? dt : new Date(String(dt));
      if (Number.isNaN(dObj.getTime()) || dObj < since180d) continue;
      const outChars =
        (th.thesis_text?.length ?? 0) + JSON.stringify(th.pre_mortem_scenarios ?? {}).length;
      const compTok = Math.max(120, Math.ceil(outChars / 3.6));
      const promptTok = Math.max(900, Math.ceil(compTok * 2.1));
      const model = 'deepseek-ai/DeepSeek-V4-Flash';
      const actor = resolveActor(MULTI_AGENT_ACCOUNT_ID);
      events.push({
        id: `th-${String(th.id)}`,
        timestampIso: dObj.toISOString(),
        dateIct: toIctDateKey(dObj),
        hourIct: toIctHour(dObj),
        userId: actor.id,
        userDisplayName: actor.displayName,
        userEmailMask: actor.emailMask,
        userRole: actor.role,
        sourceCategory: 'QUANT_AGENTS',
        precision: 'AGENT_PAYLOAD_EST',
        workflow: 'AGENT_04_THESIS_ARCHITECT',
        model,
        provider: 'deepinfra',
        ticker: th.ticker,
        promptTokens: promptTok,
        cachedTokens: Math.round(promptTok * 0.35),
        completionTokens: compTok,
        reasoningTokens: 0,
        totalTokens: promptTok + compTok,
        ocrPages: 0,
        latencyMs: 0,
        costUsd: estimateAiCostUsd({
          model,
          promptTokens: promptTok,
          cachedTokens: Math.round(promptTok * 0.35),
          completionTokens: compTok,
        }),
        note: `Ước tính từ độ dài luận điểm Agent 04 (${outChars.toLocaleString('en-US')} chars)`,
      });
    }

    for (const ct of counterRows) {
      const dt = ct.created_at;
      if (!dt) continue;
      const dObj = dt instanceof Date ? dt : new Date(String(dt));
      if (Number.isNaN(dObj.getTime()) || dObj < since180d) continue;
      const outChars =
        (ct.debate_challenge_text?.length ?? 0) + JSON.stringify(ct.llm_prompt_response ?? {}).length;
      const compTok = Math.max(140, Math.ceil(outChars / 3.6));
      const promptTok = Math.max(1100, Math.ceil(compTok * 2.3));
      const model = 'deepseek-ai/DeepSeek-V4-Flash';
      const actor = resolveActor(MULTI_AGENT_ACCOUNT_ID);
      events.push({
        id: `ct-${String(ct.id)}`,
        timestampIso: dObj.toISOString(),
        dateIct: toIctDateKey(dObj),
        hourIct: toIctHour(dObj),
        userId: actor.id,
        userDisplayName: actor.displayName,
        userEmailMask: actor.emailMask,
        userRole: actor.role,
        sourceCategory: 'QUANT_AGENTS',
        precision: 'AGENT_PAYLOAD_EST',
        workflow: 'AGENT_05_COUNTER_THESIS',
        model,
        provider: 'deepinfra',
        ticker: ct.ticker,
        promptTokens: promptTok,
        cachedTokens: Math.round(promptTok * 0.3),
        completionTokens: compTok,
        reasoningTokens: 0,
        totalTokens: promptTok + compTok,
        ocrPages: 0,
        latencyMs: 0,
        costUsd: estimateAiCostUsd({
          model,
          promptTokens: promptTok,
          cachedTokens: Math.round(promptTok * 0.3),
          completionTokens: compTok,
        }),
        note: `Phản biện CTS (${ct.verdict}) · Ước tính từ JSON trace`,
      });
    }

    for (const doc of ocrRows) {
      const dt = doc.created_at;
      if (!dt) continue;
      const dObj = dt instanceof Date ? dt : new Date(String(dt));
      if (Number.isNaN(dObj.getTime()) || dObj < since180d) continue;
      const pages = Math.max(1, Number(doc.retained_pages ?? doc.total_raw_pages ?? 12));
      const actor = resolveActor(MULTI_AGENT_ACCOUNT_ID);
      events.push({
        id: `ocr-${doc.id}`,
        timestampIso: dObj.toISOString(),
        dateIct: toIctDateKey(dObj),
        hourIct: toIctHour(dObj),
        userId: actor.id,
        userDisplayName: actor.displayName,
        userEmailMask: actor.emailMask,
        userRole: actor.role,
        sourceCategory: 'MINERU_OCR',
        precision: 'OCR_PIPELINE',
        workflow: 'BCTC_MINERU_OCR',
        model: 'MinerU-2.5-BCTC-OCR',
        provider: 'mineru',
        ticker: doc.ticker,
        promptTokens: 0,
        cachedTokens: 0,
        completionTokens: 0,
        reasoningTokens: 0,
        totalTokens: 0,
        ocrPages: pages,
        latencyMs: 0,
        costUsd: Number((pages * 0.0015).toFixed(6)),
        note: `BCTC Q${doc.fiscal_quarter}/${doc.fiscal_year} (${pages} trang)`,
      });
    }

    const baseFiltered = events.filter((ev) => {
      if (userFilter && ev.userId !== userFilter) return false;
      if (sourceFilter === 'EXACT_ONLY') {
        if (ev.precision !== 'EXACT_LEDGER' && ev.precision !== 'EXACT_TELEMETRY') return false;
      } else if (sourceFilter === 'RESEARCH_CHAT') {
        if (ev.sourceCategory !== 'RESEARCH_CHAT' && ev.sourceCategory !== 'LEDGER') return false;
      } else if (sourceFilter === 'QUANT_AGENTS') {
        if (ev.sourceCategory !== 'QUANT_AGENTS') return false;
      } else if (sourceFilter === 'MINERU_OCR') {
        if (ev.sourceCategory !== 'MINERU_OCR') return false;
      }
      if (cleanSearch) {
        const hay = `${ev.ticker ?? ''} ${ev.model} ${ev.workflow} ${ev.userDisplayName} ${ev.userEmailMask}`.toLowerCase();
        if (!hay.includes(cleanSearch)) return false;
      }
      return true;
    });

    const calMap = new Map<
      string,
      {
        date: string;
        totalTokens: number;
        promptTokens: number;
        cachedTokens: number;
        completionTokens: number;
        reasoningTokens: number;
        ocrPages: number;
        costUsd: number;
        calls: number;
        exactCalls: number;
        usersSet: Set<string>;
      }
    >();
    for (const ev of baseFiltered) {
      const cur = calMap.get(ev.dateIct) ?? {
        date: ev.dateIct,
        totalTokens: 0,
        promptTokens: 0,
        cachedTokens: 0,
        completionTokens: 0,
        reasoningTokens: 0,
        ocrPages: 0,
        costUsd: 0,
        calls: 0,
        exactCalls: 0,
        usersSet: new Set<string>(),
      };
      cur.totalTokens += ev.totalTokens;
      cur.promptTokens += ev.promptTokens;
      cur.cachedTokens += ev.cachedTokens;
      cur.completionTokens += ev.completionTokens;
      cur.reasoningTokens += ev.reasoningTokens;
      cur.ocrPages += ev.ocrPages;
      cur.costUsd += ev.costUsd;
      cur.calls += 1;
      if (ev.precision === 'EXACT_LEDGER' || ev.precision === 'EXACT_TELEMETRY') {
        cur.exactCalls += 1;
      }
      cur.usersSet.add(ev.userId);
      calMap.set(ev.dateIct, cur);
    }

    const calendarDays = Array.from(calMap.values())
      .sort((a, b) => (a.date < b.date ? -1 : 1))
      .map((c) => ({
        date: c.date,
        totalTokens: c.totalTokens,
        promptTokens: c.promptTokens,
        cachedTokens: c.cachedTokens,
        completionTokens: c.completionTokens,
        reasoningTokens: c.reasoningTokens,
        ocrPages: c.ocrPages,
        costUsd: Number(c.costUsd.toFixed(5)),
        calls: c.calls,
        exactCalls: c.exactCalls,
        activeUsers: c.usersSet.size,
      }));

    const rangeEvents = baseFiltered.filter((ev) => ev.dateIct >= startDate && ev.dateIct <= endDate);
    const focusEvents = selectedDate
      ? baseFiltered.filter((ev) => ev.dateIct === selectedDate)
      : rangeEvents;

    const dailyMap = new Map<
      string,
      {
        date: string;
        uncachedPromptTokens: number;
        cachedTokens: number;
        completionTokens: number;
        reasoningTokens: number;
        totalTokens: number;
        costUsd: number;
        calls: number;
        ocrPages: number;
      }
    >();
    for (const ev of rangeEvents) {
      const d = dailyMap.get(ev.dateIct) ?? {
        date: ev.dateIct,
        uncachedPromptTokens: 0,
        cachedTokens: 0,
        completionTokens: 0,
        reasoningTokens: 0,
        totalTokens: 0,
        costUsd: 0,
        calls: 0,
        ocrPages: 0,
      };
      d.uncachedPromptTokens += Math.max(0, ev.promptTokens - ev.cachedTokens);
      d.cachedTokens += ev.cachedTokens;
      d.completionTokens += ev.completionTokens;
      d.reasoningTokens += ev.reasoningTokens;
      d.totalTokens += ev.totalTokens;
      d.costUsd += ev.costUsd;
      d.calls += 1;
      d.ocrPages += ev.ocrPages;
      dailyMap.set(ev.dateIct, d);
    }

    const dailySeries = Array.from(dailyMap.values())
      .sort((a, b) => (a.date < b.date ? -1 : 1))
      .map((d) => ({
        ...d,
        costUsd: Number(d.costUsd.toFixed(5)),
      }));

    const hourlyBuckets = Array.from({ length: 24 }, (_, h) => ({
      hour: h,
      label: `${String(h).padStart(2, '0')}h`,
      tokens: 0,
      calls: 0,
      costUsd: 0,
    }));
    for (const ev of focusEvents) {
      const b = hourlyBuckets[ev.hourIct];
      if (b) {
        b.tokens += ev.totalTokens;
        b.calls += 1;
        b.costUsd = Number((b.costUsd + ev.costUsd).toFixed(6));
      }
    }

    const todayTokensByUser = new Map<string, number>();
    let todaySystemCostUsd = 0;
    for (const ev of events) {
      if (ev.dateIct === todayIct) {
        todayTokensByUser.set(ev.userId, (todayTokensByUser.get(ev.userId) ?? 0) + ev.totalTokens);
        todaySystemCostUsd += ev.costUsd;
      }
    }

    const perUserAgg = new Map<
      string,
      {
        tokens: number;
        promptTokens: number;
        cachedTokens: number;
        completionTokens: number;
        reasoningTokens: number;
        ocrPages: number;
        costUsd: number;
        calls: number;
        models: Set<string>;
        workflows: Set<string>;
        tickers: Set<string>;
        lastActiveAt: string | null;
      }
    >();

    for (const ev of focusEvents) {
      const u = perUserAgg.get(ev.userId) ?? {
        tokens: 0,
        promptTokens: 0,
        cachedTokens: 0,
        completionTokens: 0,
        reasoningTokens: 0,
        ocrPages: 0,
        costUsd: 0,
        calls: 0,
        models: new Set<string>(),
        workflows: new Set<string>(),
        tickers: new Set<string>(),
        lastActiveAt: null,
      };
      u.tokens += ev.totalTokens;
      u.promptTokens += ev.promptTokens;
      u.cachedTokens += ev.cachedTokens;
      u.completionTokens += ev.completionTokens;
      u.reasoningTokens += ev.reasoningTokens;
      u.ocrPages += ev.ocrPages;
      u.costUsd += ev.costUsd;
      u.calls += 1;
      u.models.add(ev.model);
      u.workflows.add(ev.workflow);
      if (ev.ticker) u.tickers.add(ev.ticker);
      if (!u.lastActiveAt || ev.timestampIso > u.lastActiveAt) {
        u.lastActiveAt = ev.timestampIso;
      }
      perUserAgg.set(ev.userId, u);
    }

    const totalFocusTokens = focusEvents.reduce((s, e) => s + e.totalTokens, 0);
    const totalFocusCostUsd = focusEvents.reduce((s, e) => s + e.costUsd, 0);
    const totalFocusPrompt = focusEvents.reduce((s, e) => s + e.promptTokens, 0);
    const totalFocusCached = focusEvents.reduce((s, e) => s + e.cachedTokens, 0);
    const totalFocusCompletion = focusEvents.reduce((s, e) => s + e.completionTokens, 0);
    const totalFocusReasoning = focusEvents.reduce((s, e) => s + e.reasoningTokens, 0);
    const totalFocusOcrPages = focusEvents.reduce((s, e) => s + e.ocrPages, 0);
    const exactTokensCount = focusEvents
      .filter((e) => e.precision === 'EXACT_LEDGER' || e.precision === 'EXACT_TELEMETRY')
      .reduce((s, e) => s + e.totalTokens, 0);

    const userBreakdown = Array.from(userMap.values())
      .map((u) => {
        const agg = perUserAgg.get(u.id);
        const periodTokens = agg?.tokens ?? 0;
        const periodCostUsd = Number((agg?.costUsd ?? 0).toFixed(5));
        const usedToday = todayTokensByUser.get(u.id) ?? 0;
        return {
          userId: u.id,
          displayName: u.displayName,
          emailMask: u.emailMask,
          role: u.role,
          status: u.status,
          accountType: u.accountType,
          quotaTokens: u.quotaTokens,
          usedTokensToday: usedToday,
          quotaUtilizationPct:
            u.quotaTokens > 0 ? Number(((usedToday / u.quotaTokens) * 100).toFixed(1)) : 0,
          periodTokens,
          periodPromptTokens: agg?.promptTokens ?? 0,
          periodCachedTokens: agg?.cachedTokens ?? 0,
          periodCompletionTokens: agg?.completionTokens ?? 0,
          periodReasoningTokens: agg?.reasoningTokens ?? 0,
          periodOcrPages: agg?.ocrPages ?? 0,
          periodCostUsd,
          shareTokensPct:
            totalFocusTokens > 0 ? Number(((periodTokens / totalFocusTokens) * 100).toFixed(1)) : 0,
          calls: agg?.calls ?? 0,
          modelsUsed: agg ? Array.from(agg.models) : [],
          workflowsUsed: agg ? Array.from(agg.workflows) : [],
          topTickers: agg ? Array.from(agg.tickers).slice(0, 6) : [],
          lastActiveAt: agg?.lastActiveAt ?? null,
        };
      })
      .sort((a, b) => b.periodCostUsd - a.periodCostUsd || b.periodTokens - a.periodTokens || b.calls - a.calls);

    const modelAgg = new Map<
      string,
      {
        model: string;
        provider: string;
        tokens: number;
        promptTokens: number;
        cachedTokens: number;
        completionTokens: number;
        costUsd: number;
        calls: number;
        latencySum: number;
        latencyCount: number;
      }
    >();
    for (const ev of focusEvents) {
      const m = modelAgg.get(ev.model) ?? {
        model: ev.model,
        provider: ev.provider,
        tokens: 0,
        promptTokens: 0,
        cachedTokens: 0,
        completionTokens: 0,
        costUsd: 0,
        calls: 0,
        latencySum: 0,
        latencyCount: 0,
      };
      m.tokens += ev.totalTokens;
      m.promptTokens += ev.promptTokens;
      m.cachedTokens += ev.cachedTokens;
      m.completionTokens += ev.completionTokens + ev.reasoningTokens;
      m.costUsd += ev.costUsd;
      m.calls += 1;
      if (ev.latencyMs > 0) {
        m.latencySum += ev.latencyMs;
        m.latencyCount += 1;
      }
      modelAgg.set(ev.model, m);
    }

    const modelBreakdown = Array.from(modelAgg.values())
      .sort((a, b) => b.tokens - a.tokens || b.costUsd - a.costUsd)
      .map((m) => ({
        model: m.model,
        provider: m.provider,
        tokens: m.tokens,
        promptTokens: m.promptTokens,
        cachedTokens: m.cachedTokens,
        completionTokens: m.completionTokens,
        costUsd: Number(m.costUsd.toFixed(5)),
        sharePct:
          totalFocusCostUsd > 0 ? Number(((m.costUsd / totalFocusCostUsd) * 100).toFixed(1)) : 0,
        tokenSharePct:
          totalFocusTokens > 0 ? Number(((m.tokens / totalFocusTokens) * 100).toFixed(2)) : 0,
        calls: m.calls,
        avgLatencyMs: m.latencyCount > 0 ? Math.round(m.latencySum / m.latencyCount) : 0,
      }));

    const wfAgg = new Map<
      string,
      { workflow: string; precision: string; tokens: number; costUsd: number; calls: number }
    >();
    for (const ev of focusEvents) {
      const w = wfAgg.get(ev.workflow) ?? {
        workflow: ev.workflow,
        precision: ev.precision,
        tokens: 0,
        costUsd: 0,
        calls: 0,
      };
      w.tokens += ev.totalTokens;
      w.costUsd += ev.costUsd;
      w.calls += 1;
      wfAgg.set(ev.workflow, w);
    }
    const workflowBreakdown = Array.from(wfAgg.values())
      .sort((a, b) => b.tokens - a.tokens || b.costUsd - a.costUsd)
      .map((w) => ({
        workflow: w.workflow,
        precision: w.precision,
        tokens: w.tokens,
        costUsd: Number(w.costUsd.toFixed(5)),
        sharePct:
          totalFocusCostUsd > 0 ? Number(((w.costUsd / totalFocusCostUsd) * 100).toFixed(1)) : 0,
        tokenSharePct:
          totalFocusTokens > 0 ? Number(((w.tokens / totalFocusTokens) * 100).toFixed(2)) : 0,
        calls: w.calls,
      }));

    // Dedicated 2D Token Intensity Heatmap (Strictly LLM Token Counts — Zero OCR Page Mixing!)
    const tokenDatesSet = new Set<string>();
    for (const ev of rangeEvents) {
      if (ev.totalTokens > 0) tokenDatesSet.add(ev.dateIct);
    }
    const heatmapDates = Array.from(tokenDatesSet).sort().slice(-24);

    const dayHourMap = new Map<string, { hours: number[]; totalTokens: number; calls: number }>(
      heatmapDates.map((d) => [d, { hours: Array.from({ length: 24 }, () => 0), totalTokens: 0, calls: 0 }]),
    );
    const userDayTokenMap = new Map<string, Map<string, { tokens: number; calls: number }>>();

    for (const ev of rangeEvents) {
      if (ev.totalTokens <= 0 || !dayHourMap.has(ev.dateIct)) continue;
      const dh = dayHourMap.get(ev.dateIct)!;
      dh.hours[ev.hourIct] += ev.totalTokens;
      dh.totalTokens += ev.totalTokens;
      dh.calls += 1;

      let uMap = userDayTokenMap.get(ev.userId);
      if (!uMap) {
        uMap = new Map();
        userDayTokenMap.set(ev.userId, uMap);
      }
      const prev = uMap.get(ev.dateIct) ?? { tokens: 0, calls: 0 };
      prev.tokens += ev.totalTokens;
      prev.calls += 1;
      uMap.set(ev.dateIct, prev);
    }

    const tokenHeatmap = {
      dates: heatmapDates,
      dayHourRows: heatmapDates.map((d) => {
        const entry = dayHourMap.get(d)!;
        return {
          date: d,
          hours: entry.hours,
          totalTokens: entry.totalTokens,
          calls: entry.calls,
        };
      }),
      userDayRows: Array.from(userMap.values())
        .map((u) => {
          const uMap = userDayTokenMap.get(u.id);
          const dayCells = heatmapDates.map((d) => ({
            date: d,
            tokens: uMap?.get(d)?.tokens ?? 0,
            calls: uMap?.get(d)?.calls ?? 0,
          }));
          const rowTotal = dayCells.reduce((s, c) => s + c.tokens, 0);
          return {
            userId: u.id,
            displayName: u.displayName,
            emailMask: u.emailMask,
            totalTokens: rowTotal,
            dayCells,
          };
        })
        .sort((a, b) => b.totalTokens - a.totalTokens),
    };

    const sortedLogs = [...focusEvents]
      .sort((a, b) => (a.timestampIso > b.timestampIso ? -1 : 1))
      .slice(0, 150);

    return {
      filters: {
        startDate,
        endDate,
        selectedDate,
        userId: userFilter ?? 'ALL',
        source: sourceFilter,
        todayIct,
      },
      kpis: {
        dailyBudgetUsd,
        todayCostUsd: Number(todaySystemCostUsd.toFixed(5)),
        budgetUtilizationPct:
          dailyBudgetUsd > 0 ? Number(((todaySystemCostUsd / dailyBudgetUsd) * 100).toFixed(2)) : 0,
        focusTotalTokens: totalFocusTokens,
        focusExactTokens: exactTokensCount,
        focusPromptTokens: totalFocusPrompt,
        focusCachedTokens: totalFocusCached,
        focusCompletionTokens: totalFocusCompletion,
        focusReasoningTokens: totalFocusReasoning,
        focusOcrPages: totalFocusOcrPages,
        focusCostUsd: Number(totalFocusCostUsd.toFixed(5)),
        focusCalls: focusEvents.length,
        cacheHitRatioPct:
          totalFocusPrompt > 0 ? Number(((totalFocusCached / totalFocusPrompt) * 100).toFixed(1)) : 0,
        activeConsumersCount: Array.from(perUserAgg.values()).filter((x) => x.calls > 0).length,
      },
      calendarDays,
      dailySeries,
      hourlyDistribution: hourlyBuckets,
      tokenHeatmap,
      userBreakdown,
      modelBreakdown,
      workflowBreakdown,
      logs: sortedLogs,
    };
  }

  // ── 4. DEDICATED PER-USER ORDER BOOK & TRADING BEHAVIOR ANALYTICS ──────────

  async searchOrderBookAccounts(params: {
    search?: string;
    kind?: 'ALL' | 'WITH_ORDERS' | 'INVESTOR' | 'SYSTEM';
    limit?: number;
  }) {
    const q = params.search?.trim() ?? '';
    const take = Math.min(60, Math.max(10, params.limit ?? 35));
    const uuidPrefix = /^[0-9a-f-]{3,36}$/i.test(q);

    const where: Prisma.UserWhereInput = q
      ? {
          OR: [
            { displayName: { contains: q, mode: 'insensitive' } },
            { email: { contains: q, mode: 'insensitive' } },
            ...(uuidPrefix ? [{ id: { startsWith: q.toLowerCase() } }] : []),
          ],
        }
      : {};

    const users = await this.db.user
      .findMany({
        where,
        take: q ? take : 120,
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          email: true,
          displayName: true,
          role: true,
          status: true,
          cashBalance: true,
          winRate: true,
          _count: { select: { orders: true, positions: true } },
        },
      })
      .catch(() => []);

    const mapped = users
      .map((u) => {
        const isFund = u.id === MULTI_AGENT_ACCOUNT_ID;
        const isReplay = isFund || SYSTEM_REPLAY_NAME_RE.test(u.displayName ?? '');
        const accountType: 'MULTI_AGENT_FUND' | 'SYSTEM_REPLAY' | 'INVESTOR' = isFund
          ? 'MULTI_AGENT_FUND'
          : isReplay
            ? 'SYSTEM_REPLAY'
            : 'INVESTOR';
        return {
          userId: u.id,
          displayName: u.displayName ?? maskEmail(u.email),
          emailMask: maskEmail(u.email),
          role: u.role,
          status: u.status,
          accountType,
          cashBalance: Number(u.cashBalance ?? 0),
          winRate: u.winRate ?? 0,
          ordersCount: u._count?.orders ?? 0,
          positionsCount: u._count?.positions ?? 0,
        };
      })
      .filter((item) => {
        if (params.kind === 'WITH_ORDERS') return item.ordersCount > 0;
        if (params.kind === 'INVESTOR') return item.accountType === 'INVESTOR';
        if (params.kind === 'SYSTEM') return item.accountType !== 'INVESTOR';
        return true;
      })
      .sort((a, b) => {
        if (a.accountType === 'MULTI_AGENT_FUND' && b.accountType !== 'MULTI_AGENT_FUND') return -1;
        if (b.accountType === 'MULTI_AGENT_FUND' && a.accountType !== 'MULTI_AGENT_FUND') return 1;
        return b.ordersCount - a.ordersCount || b.cashBalance - a.cashBalance;
      })
      .slice(0, take);

    return { items: mapped };
  }

  async getDeepOrdersAnalytics(params: {
    userId?: string;
    accountSearch?: string;
    startDate?: string;
    endDate?: string;
    selectedDate?: string;
    symbol?: string;
    side?: 'ALL' | 'BUY' | 'SELL';
    status?: string;
  }) {
    const toIctDateKey = (dt: Date): string =>
      new Date(dt.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
    const toIctHourMinutes = (dt: Date): { hour: number; mins: number } => {
      const shifted = new Date(dt.getTime() + 7 * 3_600_000);
      return { hour: shifted.getUTCHours(), mins: shifted.getUTCMinutes() };
    };

    const todayIct = toIctDateKey(new Date());
    const defaultStartIct = '2026-08-01';
    const startDate =
      params.startDate && /^\d{4}-\d{2}-\d{2}$/.test(params.startDate)
        ? params.startDate
        : defaultStartIct;
    const endDate =
      params.endDate && /^\d{4}-\d{2}-\d{2}$/.test(params.endDate)
        ? params.endDate
        : todayIct;
    const selectedDate =
      params.selectedDate && /^\d{4}-\d{2}-\d{2}$/.test(params.selectedDate)
        ? params.selectedDate
        : null;
    const rawUserParam = params.userId?.trim() || 'BOT_DEFAULT';
    const symbolFilter = params.symbol?.trim().toUpperCase() ?? '';
    const sideFilter = params.side && params.side !== 'ALL' ? params.side : null;
    const statusFilter = params.status && params.status !== 'ALL' ? params.status : null;
    const accountSearchQ = params.accountSearch?.trim().toLowerCase() ?? '';

    const [allUsers, allOrders, allExecutions] = await Promise.all([
      this.db.user
        .findMany({
          select: {
            id: true,
            email: true,
            displayName: true,
            role: true,
            status: true,
            cashBalance: true,
            winRate: true,
          },
          orderBy: { createdAt: 'asc' },
          take: 500,
        })
        .catch(() => []),
      typeof this.db.order?.findMany === 'function'
        ? this.db.order
            .findMany({
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              take: 2000,
            })
            .catch(() => [])
        : Promise.resolve([]),
      typeof (this.db as unknown as { order_executions?: { findMany?: unknown } }).order_executions
        ?.findMany === 'function'
        ? this.db.order_executions
            .findMany({
              orderBy: { executed_at: 'desc' },
              take: 2000,
            })
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    const detectedBotAccount =
      allUsers.find((u) => u.id === MULTI_AGENT_ACCOUNT_ID) ??
      allUsers.find((u) => /botai/i.test(u.displayName ?? '')) ??
      allUsers.find((u) => SYSTEM_REPLAY_NAME_RE.test(u.displayName ?? '')) ??
      allUsers[0] ??
      null;
    const defaultBotUserId = detectedBotAccount?.id ?? MULTI_AGENT_ACCOUNT_ID;

    const userFilter =
      rawUserParam === 'ALL'
        ? null
        : rawUserParam === 'BOT_DEFAULT'
          ? defaultBotUserId
          : rawUserParam;

    const [allPositions, navRows] = await Promise.all([
      typeof (this.db as unknown as { position?: { findMany?: unknown } }).position?.findMany === 'function'
        ? this.db.position
            .findMany({
              ...(userFilter ? { where: { userId: userFilter } } : {}),
              include: {
                stock: { select: { name: true, refPrice: true, sector: true } },
              },
              orderBy: { openedAt: 'desc' },
            })
            .catch(() => [])
        : Promise.resolve([]),
      typeof (this.db as unknown as { portfolio_nav_history?: { findMany?: unknown } }).portfolio_nav_history
        ?.findMany === 'function'
        ? this.db.portfolio_nav_history
            .findMany({
              where: { account_id: userFilter ?? defaultBotUserId },
              orderBy: { date: 'asc' },
              take: 120,
            })
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    const execMap = new Map(allExecutions.map((ex) => [ex.order_id, ex]));
    const userLookup = new Map(
      allUsers.map((u) => {
        const isFund = u.id === MULTI_AGENT_ACCOUNT_ID;
        const isReplay = isFund || SYSTEM_REPLAY_NAME_RE.test(u.displayName ?? '');
        return [
          u.id,
          {
            userId: u.id,
            displayName: u.displayName ?? maskEmail(u.email),
            emailMask: maskEmail(u.email),
            role: u.role,
            status: u.status,
            accountType: (isFund ? 'MULTI_AGENT_FUND' : isReplay ? 'SYSTEM_REPLAY' : 'INVESTOR') as
              | 'MULTI_AGENT_FUND'
              | 'SYSTEM_REPLAY'
              | 'INVESTOR',
            cashBalance: Number(u.cashBalance ?? 0),
            winRate: u.winRate ?? 0,
          },
        ];
      }),
    );

    const enrichedOrders = allOrders.map((o) => {
      const ex = execMap.get(o.id);
      const dt = o.createdAt instanceof Date ? o.createdAt : new Date(String(o.createdAt));
      const dateIct = toIctDateKey(dt);
      const { hour, mins } = toIctHourMinutes(dt);
      const totalMins = hour * 60 + mins;
      let sessionLabel = 'Ngoài giờ';
      if (totalMins >= 540 && totalMins < 555) sessionLabel = 'ATO (09:00–09:15)';
      else if (totalMins >= 555 && totalMins < 690) sessionLabel = 'Phiên sáng (09:15–11:30)';
      else if (totalMins >= 690 && totalMins < 780) sessionLabel = 'Nghỉ trưa (11:30–13:00)';
      else if (totalMins >= 780 && totalMins < 870) sessionLabel = 'Phiên chiều (13:00–14:30)';
      else if (totalMins >= 870 && totalMins <= 890) sessionLabel = 'ATC (14:30–14:45)';

      const orderPrice = o.price !== null && o.price !== undefined ? Number(o.price) : null;
      const executedPrice = ex ? Number(ex.executed_price) : null;
      const targetPrice = ex ? Number(ex.target_price) : orderPrice;
      const effectivePrice = executedPrice ?? orderPrice ?? 0;
      const grossValueVnd =
        ex?.gross_value !== null && ex?.gross_value !== undefined
          ? Number(ex.gross_value)
          : effectivePrice * o.quantity;
      const brokerageFeeVnd = ex?.brokerage_fee ? Number(ex.brokerage_fee) : 0;
      const transferTaxVnd = ex?.transfer_tax ? Number(ex.transfer_tax) : 0;
      const cashDeltaVnd = ex?.cash_delta ? Number(ex.cash_delta) : 0;
      const slippageBps = ex ? Number(ex.slippage_bps) : 0;
      const usr = userLookup.get(o.userId);

      return {
        id: o.id,
        userId: o.userId,
        userDisplayName: usr?.displayName ?? 'Người dùng',
        userEmailMask: usr?.emailMask ?? 'usr***@aiinvest.vn',
        userAccountType: usr?.accountType ?? 'INVESTOR',
        symbol: o.symbol,
        side: o.side as 'BUY' | 'SELL',
        orderType: o.orderType,
        quantity: o.quantity,
        orderPrice,
        executedPrice,
        targetPrice,
        grossValueVnd,
        brokerageFeeVnd,
        transferTaxVnd,
        cashDeltaVnd,
        slippageBps,
        executionMode: ex?.execution_mode ?? null,
        status: o.status,
        isFilled: o.status.startsWith('FILLED'),
        createdAt: dt.toISOString(),
        executedAt: ex?.executed_at ? ex.executed_at.toISOString() : null,
        dateIct,
        hourIct: hour,
        sessionLabel,
        decisionContext: sanitizeBigIntAndDecimal(ex?.decision_context ?? o.decisionContext ?? null),
      };
    });

    const userTradeAgg = new Map<
      string,
      {
        ordersCount: number;
        filledCount: number;
        cancelledCount: number;
        openCount: number;
        buyValueVnd: number;
        sellValueVnd: number;
        feesAndTaxesVnd: number;
        tickers: Set<string>;
        lastOrderAt: string | null;
      }
    >();
    for (const ord of enrichedOrders) {
      const agg = userTradeAgg.get(ord.userId) ?? {
        ordersCount: 0,
        filledCount: 0,
        cancelledCount: 0,
        openCount: 0,
        buyValueVnd: 0,
        sellValueVnd: 0,
        feesAndTaxesVnd: 0,
        tickers: new Set<string>(),
        lastOrderAt: null,
      };
      agg.ordersCount += 1;
      if (ord.isFilled) agg.filledCount += 1;
      else if (ord.status === 'CANCELLED') agg.cancelledCount += 1;
      else agg.openCount += 1;
      if (ord.side === 'BUY') agg.buyValueVnd += ord.grossValueVnd;
      else agg.sellValueVnd += ord.grossValueVnd;
      agg.feesAndTaxesVnd += ord.brokerageFeeVnd + ord.transferTaxVnd;
      agg.tickers.add(ord.symbol);
      if (!agg.lastOrderAt || ord.createdAt > agg.lastOrderAt) {
        agg.lastOrderAt = ord.createdAt;
      }
      userTradeAgg.set(ord.userId, agg);
    }

    const usersWithTradingAll = Array.from(userLookup.values())
      .map((u) => {
        const agg = userTradeAgg.get(u.userId);
        return {
          ...u,
          ordersCount: agg?.ordersCount ?? 0,
          filledCount: agg?.filledCount ?? 0,
          cancelledCount: agg?.cancelledCount ?? 0,
          openCount: agg?.openCount ?? 0,
          buyValueVnd: Math.round(agg?.buyValueVnd ?? 0),
          sellValueVnd: Math.round(agg?.sellValueVnd ?? 0),
          feesAndTaxesVnd: Math.round(agg?.feesAndTaxesVnd ?? 0),
          uniqueTickersCount: agg?.tickers.size ?? 0,
          topTickers: agg ? Array.from(agg.tickers).slice(0, 5) : [],
          lastOrderAt: agg?.lastOrderAt ?? null,
        };
      })
      .sort((a, b) => {
        if (a.userId === defaultBotUserId && b.userId !== defaultBotUserId) return -1;
        if (b.userId === defaultBotUserId && a.userId !== defaultBotUserId) return 1;
        return b.ordersCount - a.ordersCount || b.cashBalance - a.cashBalance;
      });

    const usersWithTrading = accountSearchQ
      ? usersWithTradingAll
          .filter(
            (u) =>
              u.userId === userFilter ||
              u.userId === defaultBotUserId ||
              u.displayName.toLowerCase().includes(accountSearchQ) ||
              u.emailMask.toLowerCase().includes(accountSearchQ) ||
              u.userId.toLowerCase().includes(accountSearchQ),
          )
          .slice(0, 60)
      : usersWithTradingAll.slice(0, 60);

    const preDateOrders = enrichedOrders.filter((o) => {
      if (userFilter && o.userId !== userFilter) return false;
      if (symbolFilter && !o.symbol.includes(symbolFilter)) return false;
      if (sideFilter && o.side !== sideFilter) return false;
      if (statusFilter) {
        if (statusFilter === 'FILLED_ALL') {
          if (!o.isFilled) return false;
        } else if (statusFilter === 'OPEN_ALL') {
          if (o.isFilled || o.status === 'CANCELLED') return false;
        } else if (o.status !== statusFilter) {
          return false;
        }
      }
      return true;
    });

    const ordCalMap = new Map<
      string,
      {
        date: string;
        orderCount: number;
        buyCount: number;
        sellCount: number;
        grossValueVnd: number;
        buyValueVnd: number;
        sellValueVnd: number;
      }
    >();
    for (const o of preDateOrders) {
      const c = ordCalMap.get(o.dateIct) ?? {
        date: o.dateIct,
        orderCount: 0,
        buyCount: 0,
        sellCount: 0,
        grossValueVnd: 0,
        buyValueVnd: 0,
        sellValueVnd: 0,
      };
      c.orderCount += 1;
      if (o.side === 'BUY') {
        c.buyCount += 1;
        c.buyValueVnd += o.grossValueVnd;
      } else {
        c.sellCount += 1;
        c.sellValueVnd += o.grossValueVnd;
      }
      c.grossValueVnd += o.grossValueVnd;
      ordCalMap.set(o.dateIct, c);
    }

    const calendarDays = Array.from(ordCalMap.values())
      .sort((a, b) => (a.date < b.date ? -1 : 1))
      .map((c) => ({
        ...c,
        grossValueVnd: Math.round(c.grossValueVnd),
        buyValueVnd: Math.round(c.buyValueVnd),
        sellValueVnd: Math.round(c.sellValueVnd),
      }));

    const rangeOrders = preDateOrders.filter((o) => o.dateIct >= startDate && o.dateIct <= endDate);
    const focusOrders = selectedDate
      ? preDateOrders.filter((o) => o.dateIct === selectedDate)
      : rangeOrders;

    const dailyFlowMap = new Map<
      string,
      {
        date: string;
        buyValueVnd: number;
        sellValueVnd: number;
        buyOrders: number;
        sellOrders: number;
        filledOrders: number;
        cancelledOrders: number;
        feesAndTaxesVnd: number;
      }
    >();
    for (const o of rangeOrders) {
      const d = dailyFlowMap.get(o.dateIct) ?? {
        date: o.dateIct,
        buyValueVnd: 0,
        sellValueVnd: 0,
        buyOrders: 0,
        sellOrders: 0,
        filledOrders: 0,
        cancelledOrders: 0,
        feesAndTaxesVnd: 0,
      };
      if (o.side === 'BUY') {
        d.buyValueVnd += o.grossValueVnd;
        d.buyOrders += 1;
      } else {
        d.sellValueVnd += o.grossValueVnd;
        d.sellOrders += 1;
      }
      if (o.isFilled) d.filledOrders += 1;
      else if (o.status === 'CANCELLED') d.cancelledOrders += 1;
      d.feesAndTaxesVnd += o.brokerageFeeVnd + o.transferTaxVnd;
      dailyFlowMap.set(o.dateIct, d);
    }

    let runningNet = 0;
    const dailyOrderFlow = Array.from(dailyFlowMap.values())
      .sort((a, b) => (a.date < b.date ? -1 : 1))
      .map((d) => {
        const net = d.buyValueVnd - d.sellValueVnd;
        runningNet += net;
        return {
          date: d.date,
          buyValueVnd: Math.round(d.buyValueVnd),
          sellValueVnd: Math.round(d.sellValueVnd),
          netFlowVnd: Math.round(net),
          cumulativeNetFlowVnd: Math.round(runningNet),
          buyOrders: d.buyOrders,
          sellOrders: d.sellOrders,
          filledOrders: d.filledOrders,
          cancelledOrders: d.cancelledOrders,
          feesAndTaxesVnd: Math.round(d.feesAndTaxesVnd),
        };
      });

    const tickerMap = new Map<
      string,
      {
        symbol: string;
        orderCount: number;
        buyOrders: number;
        sellOrders: number;
        buyShares: number;
        sellShares: number;
        buyValueVnd: number;
        sellValueVnd: number;
        slippageSum: number;
        slippageCount: number;
        feesAndTaxesVnd: number;
      }
    >();
    for (const o of focusOrders) {
      const tk = tickerMap.get(o.symbol) ?? {
        symbol: o.symbol,
        orderCount: 0,
        buyOrders: 0,
        sellOrders: 0,
        buyShares: 0,
        sellShares: 0,
        buyValueVnd: 0,
        sellValueVnd: 0,
        slippageSum: 0,
        slippageCount: 0,
        feesAndTaxesVnd: 0,
      };
      tk.orderCount += 1;
      if (o.side === 'BUY') {
        tk.buyOrders += 1;
        tk.buyShares += o.quantity;
        tk.buyValueVnd += o.grossValueVnd;
      } else {
        tk.sellOrders += 1;
        tk.sellShares += o.quantity;
        tk.sellValueVnd += o.grossValueVnd;
      }
      if (o.executedPrice !== null) {
        tk.slippageSum += Math.abs(o.slippageBps);
        tk.slippageCount += 1;
      }
      tk.feesAndTaxesVnd += o.brokerageFeeVnd + o.transferTaxVnd;
      tickerMap.set(o.symbol, tk);
    }

    const topTickers = Array.from(tickerMap.values())
      .map((t) => ({
        symbol: t.symbol,
        orderCount: t.orderCount,
        buyOrders: t.buyOrders,
        sellOrders: t.sellOrders,
        buyShares: t.buyShares,
        sellShares: t.sellShares,
        buyValueVnd: Math.round(t.buyValueVnd),
        sellValueVnd: Math.round(t.sellValueVnd),
        totalValueVnd: Math.round(t.buyValueVnd + t.sellValueVnd),
        avgSlippageBps:
          t.slippageCount > 0 ? Number((t.slippageSum / t.slippageCount).toFixed(2)) : 0,
        feesAndTaxesVnd: Math.round(t.feesAndTaxesVnd),
      }))
      .sort((a, b) => b.totalValueVnd - a.totalValueVnd || b.orderCount - a.orderCount)
      .slice(0, 12);

    const statusMap = new Map<string, { status: string; count: number; valueVnd: number }>();
    const typeMap = new Map<string, { orderType: string; count: number; valueVnd: number }>();
    const sessionOrder = [
      'ATO (09:00–09:15)',
      'Phiên sáng (09:15–11:30)',
      'Nghỉ trưa (11:30–13:00)',
      'Phiên chiều (13:00–14:30)',
      'ATC (14:30–14:45)',
      'Ngoài giờ',
    ];
    const sessMap = new Map<
      string,
      { sessionLabel: string; count: number; buyCount: number; sellCount: number; valueVnd: number }
    >(
      sessionOrder.map((s) => [
        s,
        { sessionLabel: s, count: 0, buyCount: 0, sellCount: 0, valueVnd: 0 },
      ]),
    );

    let totalBuyVnd = 0;
    let totalSellVnd = 0;
    let totalShares = 0;
    let totalFees = 0;
    let totalTaxes = 0;
    let filledCount = 0;
    let cancelledCount = 0;
    let openCount = 0;
    let slipSum = 0;
    let slipCnt = 0;

    for (const o of focusOrders) {
      if (o.side === 'BUY') totalBuyVnd += o.grossValueVnd;
      else totalSellVnd += o.grossValueVnd;
      totalShares += o.quantity;
      totalFees += o.brokerageFeeVnd;
      totalTaxes += o.transferTaxVnd;
      if (o.isFilled) {
        filledCount += 1;
        slipSum += Math.abs(o.slippageBps);
        slipCnt += 1;
      } else if (o.status === 'CANCELLED') {
        cancelledCount += 1;
      } else {
        openCount += 1;
      }

      const st = statusMap.get(o.status) ?? { status: o.status, count: 0, valueVnd: 0 };
      st.count += 1;
      st.valueVnd += o.grossValueVnd;
      statusMap.set(o.status, st);

      const tp = typeMap.get(o.orderType) ?? { orderType: o.orderType, count: 0, valueVnd: 0 };
      tp.count += 1;
      tp.valueVnd += o.grossValueVnd;
      typeMap.set(o.orderType, tp);

      const ss = sessMap.get(o.sessionLabel);
      if (ss) {
        ss.count += 1;
        if (o.side === 'BUY') ss.buyCount += 1;
        else ss.sellCount += 1;
        ss.valueVnd += o.grossValueVnd;
      }
    }

    const totalOrders = focusOrders.length;
    const statusBreakdown = Array.from(statusMap.values())
      .sort((a, b) => b.count - a.count)
      .map((s) => ({
        status: s.status,
        count: s.count,
        sharePct: totalOrders > 0 ? Number(((s.count / totalOrders) * 100).toFixed(1)) : 0,
        valueVnd: Math.round(s.valueVnd),
      }));

    const orderTypeBreakdown = Array.from(typeMap.values())
      .sort((a, b) => b.count - a.count)
      .map((t) => ({
        orderType: t.orderType,
        count: t.count,
        sharePct: totalOrders > 0 ? Number(((t.count / totalOrders) * 100).toFixed(1)) : 0,
        valueVnd: Math.round(t.valueVnd),
      }));

    const sessionBreakdown = Array.from(sessMap.values()).map((s) => ({
      ...s,
      valueVnd: Math.round(s.valueVnd),
    }));

    // 5 Institutional Capital Size Brackets per Order (Replaces jagged cumulative line)
    const tierDefs = [
      { tierKey: 'UNDER_3M', label: 'Dưới 3 tr ₫', min: 0, max: 3_000_000 },
      { tierKey: '3M_TO_8M', label: '3 – 8 tr ₫', min: 3_000_000, max: 8_000_000 },
      { tierKey: '8M_TO_20M', label: '8 – 20 tr ₫', min: 8_000_000, max: 20_000_000 },
      { tierKey: '20M_TO_50M', label: '20 – 50 tr ₫', min: 20_000_000, max: 50_000_000 },
      { tierKey: 'OVER_50M', label: 'Trên 50 tr ₫', min: 50_000_000, max: Number.POSITIVE_INFINITY },
    ];
    const orderSizeTiers = tierDefs.map((td) => {
      let buyCount = 0;
      let sellCount = 0;
      let buyValueVnd = 0;
      let sellValueVnd = 0;
      for (const o of focusOrders) {
        if (o.grossValueVnd >= td.min && o.grossValueVnd < td.max) {
          if (o.side === 'BUY') {
            buyCount += 1;
            buyValueVnd += o.grossValueVnd;
          } else {
            sellCount += 1;
            sellValueVnd += o.grossValueVnd;
          }
        }
      }
      const totalCount = buyCount + sellCount;
      return {
        tierKey: td.tierKey,
        label: td.label,
        buyCount,
        sellCount,
        totalCount,
        buyValueVnd: Math.round(buyValueVnd),
        sellValueVnd: Math.round(sellValueVnd),
        totalValueVnd: Math.round(buyValueVnd + sellValueVnd),
        sharePct: totalOrders > 0 ? Number(((totalCount / totalOrders) * 100).toFixed(1)) : 0,
      };
    });

    const positionsFormatted = allPositions.map((p) => {
      const avg = Number(p.avgPrice);
      const ref = p.stock?.refPrice ? Number(p.stock.refPrice) : avg;
      const marketValue = ref * p.quantity;
      const costBasis = avg * p.quantity;
      return {
        id: p.id,
        userId: p.userId,
        symbol: p.symbol,
        sector: p.stock?.sector ?? 'Khác',
        quantity: p.quantity,
        avgPrice: avg,
        refPrice: ref,
        marketValue: Math.round(marketValue),
        unrealizedPnl: Math.round(marketValue - costBasis),
        unrealizedPnlPct:
          costBasis > 0 ? Number((((marketValue - costBasis) / costBasis) * 100).toFixed(2)) : 0,
      };
    });

    return {
      filters: {
        userId: userFilter ?? 'ALL',
        defaultBotUserId,
        totalSystemUsers: usersWithTradingAll.length,
        totalSystemOrders: enrichedOrders.length,
        startDate,
        endDate,
        selectedDate,
        symbol: symbolFilter,
        side: sideFilter ?? 'ALL',
        status: statusFilter ?? 'ALL',
        todayIct,
      },
      kpis: {
        totalOrders,
        filledOrders: filledCount,
        cancelledOrders: cancelledCount,
        openOrders: openCount,
        fillRatePct: totalOrders > 0 ? Number(((filledCount / totalOrders) * 100).toFixed(1)) : 0,
        grossBuyVnd: Math.round(totalBuyVnd),
        grossSellVnd: Math.round(totalSellVnd),
        netFlowVnd: Math.round(totalBuyVnd - totalSellVnd),
        totalVolumeShares: totalShares,
        totalBrokerageFeeVnd: Math.round(totalFees),
        totalTransferTaxVnd: Math.round(totalTaxes),
        avgOrderValueVnd:
          totalOrders > 0 ? Math.round((totalBuyVnd + totalSellVnd) / totalOrders) : 0,
        avgSlippageBps: slipCnt > 0 ? Number((slipSum / slipCnt).toFixed(2)) : 0,
        uniqueTickersCount: tickerMap.size,
      },
      usersWithTrading,
      calendarDays,
      dailyOrderFlow,
      topTickers,
      statusBreakdown,
      orderTypeBreakdown,
      sessionBreakdown,
      orderSizeTiers,
      portfolioSnapshot: {
        positions: positionsFormatted,
        navHistory: navRows.map((n) => ({
          date: n.date.toISOString().slice(0, 10),
          totalNav: Number(n.total_nav),
          cashBalance: Number(n.cash_balance),
        })),
      },
      orders: focusOrders.slice(0, 160),
    };
  }
}

export const adminDeepOpsService = new AdminDeepOpsService();
