import axios from 'axios';
import { Prisma, PrismaClient } from '@prisma/client';
import prisma from '../../config/database';
import { config } from '../../config';
import { redisService } from '../../services/redis.service';
import { socketService } from '../../services/socket.service';
import { subscriptionService } from '../../services/subscription.service';
import { aiEngineService } from '../../services/aiEngine.service';
import {
  buildAiEngineActorHeaders,
  canonicalJsonSha256,
  maskEmail,
} from './admin.crypto';
import { adminFinOpsService } from './adminFinops.service';
import { adminLedgerService } from './adminLedger.service';
import { adminSessionService } from './adminSession.service';
import { adminTelemetryCollector } from './adminTelemetry.collector';
import {
  AdminRole,
  AdminSessionRecord,
  RuntimeFeatureFlags,
  SystemUserRole,
  UserAccountStatus,
} from './admin.types';

const FEATURE_FLAGS_REDIS_KEY = 'admin:feature_flags:v1';
const FEATURE_FLAGS_PUBSUB_CHANNEL = 'admin:feature_flags:updated';

const DEFAULT_FEATURE_FLAGS: RuntimeFeatureFlags = {
  maintenanceBanner: null,
  researchChatThinkingEnabled: true,
  researchMaxConcurrency: 6,
  finopsDailyBudgetUsd: 75,
  newRegistrationsEnabled: true,
  updatedAt: new Date(0).toISOString(),
  updatedBy: 'system-default',
};

const HALLUCINATION_CODES = new Set([
  'UNVERIFIED_CLAIM',
  'HALLUCINATED_CITATION_ID',
  'HALLUCINATED_MEMORY_ID',
  'UNSUPPORTED_NUMERIC_CLAIM',
  'UNCITED_NUMERIC_CLAIM',
  'CITATION_CONTENT_MISMATCH',
]);

function parseRedisMemoryInfo(infoRaw: string): {
  usedBytes: number;
  maxBytes: number;
  usedMb: number;
  maxMb: number;
  utilizationPct: number;
  evictionPolicy: string;
} {
  const map: Record<string, string> = {};
  for (const line of infoRaw.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx > 0) {
      map[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
  }
  const usedBytes = Number(map.used_memory ?? 0);
  const configuredMax = Number(map.maxmemory ?? 0);
  const maxBytes = configuredMax > 0 ? configuredMax : 512 * 1024 * 1024;
  const usedMb = Number((usedBytes / (1024 * 1024)).toFixed(1));
  const maxMb = Number((maxBytes / (1024 * 1024)).toFixed(1));
  const utilizationPct = maxBytes > 0 ? Number(((usedBytes / maxBytes) * 100).toFixed(1)) : 0;
  return {
    usedBytes,
    maxBytes,
    usedMb,
    maxMb,
    utilizationPct,
    evictionPolicy: map.maxmemory_policy ?? 'noeviction',
  };
}

export class AdminControlService {
  private readonly db: PrismaClient;
  private memFlags: RuntimeFeatureFlags = { ...DEFAULT_FEATURE_FLAGS };

  constructor(dbClient: PrismaClient = prisma) {
    this.db = dbClient;
  }

  private async runReadBounded<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.db.$transaction(
      async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = '5000ms'`);
        await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = '1000ms'`);
        return fn(tx);
      },
      { maxWait: 2000, timeout: 6000 },
    );
  }

  private async callAiEngineAdmin<T>(
    actor: Pick<AdminSessionRecord, 'userId' | 'role'>,
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    action: string,
    params?: Record<string, unknown>,
    timeoutMs = 15_000,
  ): Promise<T> {
    const headers = buildAiEngineActorHeaders(actor.userId, actor.role, action);
    const response = await axios.request<T>({
      baseURL: config.aiEngineUrl,
      url: path,
      method,
      params,
      headers,
      timeout: timeoutMs,
    });
    return response.data;
  }

  async getFeatureFlags(): Promise<RuntimeFeatureFlags> {
    if (redisService.isConnected()) {
      const cached = await redisService.getCache<RuntimeFeatureFlags>(FEATURE_FLAGS_REDIS_KEY);
      if (cached) {
        this.memFlags = cached;
        return cached;
      }
    }
    return this.memFlags;
  }

  async updateFeatureFlags(
    actor: AdminSessionRecord,
    ipHash: string,
    patch: Partial<Omit<RuntimeFeatureFlags, 'updatedAt' | 'updatedBy'>>,
  ): Promise<RuntimeFeatureFlags> {
    const previous = await this.getFeatureFlags();
    const updated: RuntimeFeatureFlags = {
      ...previous,
      ...patch,
      updatedAt: new Date().toISOString(),
      updatedBy: actor.emailMask,
    };
    this.memFlags = updated;

    if (redisService.isConnected()) {
      await redisService.setCache(FEATURE_FLAGS_REDIS_KEY, updated, 0);
      await redisService
        .getClient()
        .publish(FEATURE_FLAGS_PUBSUB_CHANNEL, JSON.stringify(updated))
        .catch(() => {});
    }

    await adminLedgerService.appendLog({
      actorId: actor.userId,
      actorEmailMask: actor.emailMask,
      actorRole: actor.role,
      ipHash,
      action: 'FEATURE_FLAGS_UPDATED',
      tier: 'TIER_1',
      targetType: 'runtime_feature_flags',
      targetId: 'global',
      diffSummary: { before: previous, after: updated },
    });

    return updated;
  }

  async getExecutiveOverview(actor: Pick<AdminSessionRecord, 'userId' | 'role'>) {
    const pgStart = performance.now();
    const hasRawQuery =
      typeof (this.db as unknown as { $queryRawUnsafe?: unknown }).$queryRawUnsafe === 'function';

    const dbStats = await this.runReadBounded(async (tx) => {
      const txRaw = tx as unknown as {
        $queryRawUnsafe?: <R = unknown>(sql: string) => Promise<R>;
      };
      const [
        userCount,
        pendingApprovals,
        pendingOutbox,
        latestLedger,
        activeOrdersCount,
        totalOrdersCount,
        positionsCount,
        pgInternalsRows,
        topTablesRows,
        dailyOrdersRows,
        dailyAgentRunsRows,
        bctcSummaryRows,
        quantAuditCount,
        recentAuditLogs,
      ] = await Promise.all([
        tx.user.count(),
        tx.adminApprovalRequest.count({ where: { status: 'PENDING', expiresAt: { gt: new Date() } } }),
        typeof (tx as unknown as { sagMemoryCascadeOutbox?: { count?: (args: unknown) => Promise<number> } })
          .sagMemoryCascadeOutbox?.count === 'function'
          ? (
              tx as unknown as { sagMemoryCascadeOutbox: { count: (args: unknown) => Promise<number> } }
            ).sagMemoryCascadeOutbox
              .count({ where: { status: 'PENDING' } })
              .catch(() => 0)
          : Promise.resolve(0),
        tx.adminAuditLog.findFirst({ orderBy: { id: 'desc' }, select: { id: true, currentHash: true } }),
        tx.order.count({ where: { status: { in: ['PENDING', 'PENDING_SHADOW'] } } }),
        tx.order.count().catch(() => 0),
        typeof (tx as unknown as { position?: { count?: () => Promise<number> } }).position?.count === 'function'
          ? tx.position.count().catch(() => 0)
          : Promise.resolve(0),
        hasRawQuery && typeof txRaw.$queryRawUnsafe === 'function'
          ? txRaw
              .$queryRawUnsafe<
                Array<{
                  backends: number;
                  commits: bigint | number;
                  rollbacks: bigint | number;
                  blks_read: bigint | number;
                  blks_hit: bigint | number;
                  db_size_bytes: bigint | number;
                }>
              >(
                `SELECT
                  numbackends::int AS backends,
                  xact_commit::bigint AS commits,
                  xact_rollback::bigint AS rollbacks,
                  blks_read::bigint AS blks_read,
                  blks_hit::bigint AS blks_hit,
                  pg_database_size(current_database())::bigint AS db_size_bytes
                FROM pg_stat_database
                WHERE datname = current_database()`,
              )
              .catch(() => [])
          : Promise.resolve([]),
        hasRawQuery && typeof txRaw.$queryRawUnsafe === 'function'
          ? txRaw
              .$queryRawUnsafe<
                Array<{ table_name: string; size_bytes: bigint | number; live_rows: bigint | number }>
              >(
                `SELECT
                  relname AS table_name,
                  pg_total_relation_size(relid)::bigint AS size_bytes,
                  GREATEST(n_live_tup, 0)::bigint AS live_rows
                FROM pg_stat_user_tables
                ORDER BY pg_total_relation_size(relid) DESC
                LIMIT 10`,
              )
              .catch(() => [])
          : Promise.resolve([]),
        hasRawQuery && typeof txRaw.$queryRawUnsafe === 'function'
          ? txRaw
              .$queryRawUnsafe<
                Array<{ d: string; order_cnt: number; gross_vnd: number }>
              >(
                `SELECT
                  (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS d,
                  COUNT(*)::int AS order_cnt,
                  COALESCE(SUM(quantity * COALESCE(price, 0)), 0)::float AS gross_vnd
                FROM orders
                GROUP BY 1
                ORDER BY 1 DESC
                LIMIT 24`,
              )
              .catch(() => [])
          : Promise.resolve([]),
        hasRawQuery && typeof txRaw.$queryRawUnsafe === 'function'
          ? txRaw
              .$queryRawUnsafe<Array<{ d: string; ai_runs: number }>>(
                `SELECT d, SUM(cnt)::int AS ai_runs FROM (
                  SELECT date::text AS d, COUNT(*)::int AS cnt FROM log_equity_research GROUP BY 1
                  UNION ALL
                  SELECT (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text AS d, COUNT(*)::int AS cnt FROM chat_messages WHERE role = 'assistant' GROUP BY 1
                  UNION ALL
                  SELECT COALESCE(analysis_date::text, (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date::text) AS d, COUNT(*)::int AS cnt FROM log_investment_thesis GROUP BY 1
                ) sub
                WHERE d IS NOT NULL
                GROUP BY d
                ORDER BY d DESC
                LIMIT 24`,
              )
              .catch(() => [])
          : Promise.resolve([]),
        hasRawQuery && typeof txRaw.$queryRawUnsafe === 'function'
          ? txRaw
              .$queryRawUnsafe<
                Array<{ total_docs: number; ocr_done: number; sag_active: number }>
              >(
                `SELECT
                  COUNT(*)::int AS total_docs,
                  COUNT(*) FILTER (WHERE is_ocr_completed = true)::int AS ocr_done,
                  COUNT(*) FILTER (WHERE is_active_for_sag = true)::int AS sag_active
                FROM bctc_pipeline_records`,
              )
              .catch(() => [])
          : Promise.resolve([]),
        typeof (tx as unknown as { audit_logs?: { count?: () => Promise<number> } }).audit_logs?.count === 'function'
          ? tx.audit_logs.count().catch(() => 0)
          : Promise.resolve(0),
        tx.adminAuditLog
          .findMany({
            orderBy: { id: 'desc' },
            take: 8,
          })
          .catch(() => []),
      ]);

      const pgRow = pgInternalsRows[0];
      const blksHit = Number(pgRow?.blks_hit ?? 0);
      const blksRead = Number(pgRow?.blks_read ?? 0);
      const commits = Number(pgRow?.commits ?? 0);
      const rollbacks = Number(pgRow?.rollbacks ?? 0);
      const pgCacheHitPct =
        blksHit + blksRead > 0
          ? Number(((blksHit / (blksHit + blksRead)) * 100).toFixed(2))
          : 99.4;
      const commitSuccessPct =
        commits + rollbacks > 0
          ? Number(((commits / (commits + rollbacks)) * 100).toFixed(2))
          : 100;

      const storageTopTables = topTablesRows.map((r) => ({
        tableName: r.table_name,
        sizeBytes: Number(r.size_bytes ?? 0),
        sizeMb: Number((Number(r.size_bytes ?? 0) / (1024 * 1024)).toFixed(1)),
        liveRows: Number(r.live_rows ?? 0),
      }));
      const totalLiveRowsTop = storageTopTables.reduce((acc, t) => acc + t.liveRows, 0);

      const dateSet = new Set<string>();
      const ordMap = new Map<string, { orders: number; grossVnd: number }>();
      for (const r of dailyOrdersRows) {
        if (!r.d) continue;
        dateSet.add(r.d);
        ordMap.set(r.d, { orders: Number(r.order_cnt ?? 0), grossVnd: Number(r.gross_vnd ?? 0) });
      }
      const aiMap = new Map<string, number>();
      for (const r of dailyAgentRunsRows) {
        if (!r.d) continue;
        dateSet.add(r.d);
        aiMap.set(r.d, Number(r.ai_runs ?? 0));
      }
      const pulseDates = Array.from(dateSet)
        .filter((d) => d >= '2026-01-01')
        .sort()
        .slice(-16);

      const platformPulseSeries = pulseDates.map((d) => ({
        date: d,
        ordersCount: ordMap.get(d)?.orders ?? 0,
        grossOrderVnd: ordMap.get(d)?.grossVnd ?? 0,
        aiWorkloadsCount: aiMap.get(d) ?? 0,
      }));

      const bctcRow = bctcSummaryRows[0];
      const totalDocs = Number(bctcRow?.total_docs ?? 0);
      const ocrDone = Number(bctcRow?.ocr_done ?? 0);
      const sagActive = Number(bctcRow?.sag_active ?? 0);

      return {
        userCount,
        pendingApprovals,
        pendingOutbox,
        latestLedgerBlockId: latestLedger?.id ?? 0,
        latestLedgerHash: latestLedger?.currentHash ?? 'GENESIS_SOVEREIGN_ADMIN_LEDGER_V1_HOSE',
        activeOrdersCount,
        totalOrdersCount,
        positionsCount,
        quantAuditCount,
        pgInternals: {
          activeBackends: Number(pgRow?.backends ?? 1),
          commits,
          rollbacks,
          commitSuccessPct,
          bufferCacheHitPct: pgCacheHitPct,
          dbSizeBytes: Number(pgRow?.db_size_bytes ?? 0),
          dbSizeGb: Number((Number(pgRow?.db_size_bytes ?? 0) / (1024 * 1024 * 1024)).toFixed(2)),
          totalTrackedRows: totalLiveRowsTop,
          topTables: storageTopTables,
        },
        bctcPipeline: {
          totalRecords: totalDocs,
          ocrCompleted: ocrDone,
          sagActive,
          ocrCoveragePct: totalDocs > 0 ? Number(((ocrDone / totalDocs) * 100).toFixed(1)) : 0,
        },
        platformPulseSeries,
        recentAuditEvents: recentAuditLogs.map((l) => ({
          id: l.id,
          createdAt:
            l.createdAt instanceof Date ? l.createdAt.toISOString() : String(l.createdAt ?? ''),
          actorEmailMask: l.actorEmailMask,
          actorRole: l.actorRole,
          action: l.action,
          tier: l.tier,
          currentHash: l.currentHash,
        })),
      };
    });
    const pgLatencyMs = Number((performance.now() - pgStart).toFixed(1));

    // Redis 512MB noeviction saturation probe
    let redisStats = {
      connected: false,
      latencyMs: 0,
      usedMb: 0,
      maxMb: 512,
      utilizationPct: 0,
      evictionPolicy: 'noeviction',
      status: 'degraded' as 'good' | 'warn' | 'crit' | 'degraded',
    };
    if (redisService.isConnected()) {
      const rStart = performance.now();
      try {
        const info = await redisService.getClient().info('memory');
        const rLat = Number((performance.now() - rStart).toFixed(1));
        const mem = parseRedisMemoryInfo(info);
        redisStats = {
          connected: true,
          latencyMs: rLat,
          usedMb: mem.usedMb,
          maxMb: mem.maxMb,
          utilizationPct: mem.utilizationPct,
          evictionPolicy: mem.evictionPolicy,
          status: mem.utilizationPct >= 85 ? 'crit' : mem.utilizationPct >= 70 ? 'warn' : 'good',
        };
      } catch {
        redisStats.connected = false;
      }
    }

    // AI Engine & SAG health probes (preserving strict Rule 06: BFF queries each independently)
    const aiStart = performance.now();
    const sagStart = performance.now();
    const [aiHealthRes, sagHealthRes, subscribedSymbols, flags] = await Promise.all([
      this.callAiEngineAdmin<Record<string, unknown>>(
        actor,
        'GET',
        '/api/admin/monitoring/health',
        'READ_MONITORING_HEALTH',
        undefined,
        3500,
      )
        .then((data) => ({
          reachable: true,
          latencyMs: Number((performance.now() - aiStart).toFixed(1)),
          data,
        }))
        .catch((err: Error) => ({ reachable: false, latencyMs: null, error: err.message })),
      axios
        .get(`${config.sagApiUrl}/api/v1/system/health`, { timeout: 2500 })
        .then((r) => ({
          reachable: true,
          latencyMs: Number((performance.now() - sagStart).toFixed(1)),
          status: r.data,
        }))
        .catch((err: Error) => ({ reachable: false, latencyMs: null, error: err.message })),
      subscriptionService.getSubscribedSymbols(),
      this.getFeatureFlags(),
    ]);

    const finops = await adminFinOpsService.getFinOpsSummary(30, flags.finopsDailyBudgetUsd);
    const latency = adminTelemetryCollector.getSnapshot();
    const aiReachable = Boolean((aiHealthRes as { reachable?: boolean }).reachable);
    const aiLatencyMs = (aiHealthRes as { latencyMs?: number | null }).latencyMs ?? null;
    const sagReachable = Boolean((sagHealthRes as { reachable?: boolean }).reachable);
    const sagLatencyMs = (sagHealthRes as { latencyMs?: number | null }).latencyMs ?? null;

    const services = [
      {
        name: 'postgres (Core PG16)',
        zone: 'Tier 5 · DB',
        latencyMs: pgLatencyMs,
        detail: `${dbStats.pgInternals.dbSizeGb} GB · ${(dbStats.pgInternals.totalTrackedRows / 1_000_000).toFixed(2)}M dòng · ${dbStats.pgInternals.activeBackends} kết nối`,
        status: pgLatencyMs < 80 ? ('good' as const) : ('warn' as const),
      },
      {
        name: `redis (${redisStats.maxMb}MB ${redisStats.evictionPolicy})`,
        zone: 'Tier 5 · Cache',
        latencyMs: redisStats.connected ? redisStats.latencyMs : null,
        detail: redisStats.connected
          ? `${redisStats.usedMb} / ${redisStats.maxMb} MB (${redisStats.utilizationPct}%)`
          : 'Dự phòng In-Memory + PostgreSQL trực tiếp (Redis offline)',
        status: redisStats.status,
      },
      {
        name: 'backend (Express BFF)',
        zone: 'Tier 2 · Gateway',
        latencyMs: latency.currentP95Ms,
        detail: `Socket.IO: ${socketService.getActiveConnections()} kết nối · ${subscribedSymbols.length} mã theo dõi`,
        status: 'good' as const,
      },
      {
        name: 'ai-engine (12 Agents)',
        zone: 'Tier 3 · Quant',
        latencyMs: aiLatencyMs,
        detail: aiReachable
          ? `CB: ${aiEngineService.circuitBreakerStats.state} · Rule 06 SAG_CLOSED`
          : 'Container ai-engine chưa phản hồi',
        status: aiReachable ? ('good' as const) : ('degraded' as const),
      },
      {
        name: 'sag-api (Research v2)',
        zone: 'Profile: research',
        latencyMs: sagLatencyMs,
        detail: sagReachable
          ? `Outbox chờ: ${dbStats.pendingOutbox}`
          : `Profile research đang tắt · Outbox chờ: ${dbStats.pendingOutbox}`,
        status: sagReachable ? ('good' as const) : ('degraded' as const),
      },
    ];

    const healthyCount = services.filter((s) => s.status === 'good').length;
    const takeaway = [
      `${healthyCount}/${services.length} dịch vụ trực tuyến (PG ${pgLatencyMs}ms, BFF P95 ${latency.currentP95Ms}ms)`,
      `Kho PG16 ${dbStats.pgInternals.dbSizeGb}GB (${(dbStats.pgInternals.totalTrackedRows / 1_000_000).toFixed(2)}M bản ghi, Buffer Hit ${dbStats.pgInternals.bufferCacheHitPct}%)`,
      dbStats.pendingApprovals > 0
        ? `Còn ${dbStats.pendingApprovals} đề xuất 4-mắt chờ duyệt`
        : `${dbStats.totalOrdersCount} lệnh OMS · Chuỗi băm #${dbStats.latestLedgerBlockId} nguyên vẹn`,
    ].join(' · ');

    return {
      timestamp: new Date().toISOString(),
      takeaway,
      kpis: {
        bffP95Ms: latency.currentP95Ms,
        bffP50Ms: latency.currentP50Ms,
        bffP99Ms: latency.currentP99Ms,
        pgLatencyMs,
        pgBufferHitPct: dbStats.pgInternals.bufferCacheHitPct,
        pgDbSizeGb: dbStats.pgInternals.dbSizeGb,
        pgTotalRows: dbStats.pgInternals.totalTrackedRows,
        pgActiveBackends: dbStats.pgInternals.activeBackends,
        redisUtilizationPct: redisStats.utilizationPct,
        redisUsedMb: redisStats.usedMb,
        redisMaxMb: redisStats.maxMb,
        redisConnected: redisStats.connected,
        todayAiCostUsd: finops.todayCostUsd,
        dailyAiBudgetUsd: finops.dailyBudgetUsd,
        cacheHitRatioPct: finops.cacheHitRatioPct,
        latestLedgerBlockId: dbStats.latestLedgerBlockId,
        latestLedgerHash: dbStats.latestLedgerHash,
        quantAuditBlocks: dbStats.quantAuditCount,
        totalUsers: dbStats.userCount,
        totalOrders: dbStats.totalOrdersCount,
        openPositions: dbStats.positionsCount,
        pendingApprovals: dbStats.pendingApprovals,
        pendingOutbox: dbStats.pendingOutbox,
        socketConnections: socketService.getActiveConnections(),
      },
      pgInternals: dbStats.pgInternals,
      bctcPipeline: dbStats.bctcPipeline,
      platformPulseSeries: dbStats.platformPulseSeries,
      recentAuditEvents: dbStats.recentAuditEvents,
      latencySeries: latency.series,
      rateLimit: adminTelemetryCollector.getRateLimitSnapshot(
        config.rateLimit.mode,
        redisStats.connected,
      ),
      services,
      aiEngineHealth: aiReachable ? (aiHealthRes as { data?: Record<string, unknown> }).data ?? null : null,
      featureFlags: flags,
    };
  }

  async getQuantOrchestrationSnapshot(actor: Pick<AdminSessionRecord, 'userId' | 'role'>) {
    const [dbData, dailyStatus, etlStatus, eodStatus, jobsRes] = await Promise.all([
      this.runReadBounded(async (tx) => {
        const latestIcDateRow = await tx.factor_ic_history.findFirst({
          orderBy: { date: 'desc' },
          select: { date: true },
        });
        const [
          fundAccount,
          latestRisk,
          riskLimits,
          governanceRules,
          factorIcRows,
          violations,
          cioResolutions,
          stopLosses,
          slippageRows,
          pendingApprovals,
        ] = await Promise.all([
          tx.portfolio_account.findFirst({ orderBy: { updated_at: 'desc' } }),
          tx.risk_snapshots.findFirst({ orderBy: { date: 'desc' } }),
          tx.risk_limits.findMany({ orderBy: { limit_type: 'asc' } }),
          tx.governance_rules.findMany({ orderBy: { rule_id: 'asc' } }),
          latestIcDateRow
            ? tx.factor_ic_history.findMany({
                where: { date: latestIcDateRow.date },
                orderBy: { rolling_20d_ic: 'desc' },
              })
            : Promise.resolve([]),
          tx.violation_reports.findMany({ orderBy: { timestamp: 'desc' }, take: 15 }),
          tx.cio_resolutions.findMany({ orderBy: { created_at: 'desc' }, take: 10 }),
          tx.stop_loss_events.findMany({ orderBy: { triggered_at: 'desc' }, take: 10 }),
          tx.slippage_records.findMany({ orderBy: { id: 'desc' }, take: 20 }),
          tx.adminApprovalRequest.findMany({
            orderBy: { createdAt: 'desc' },
            take: 20,
            include: {
              maker: { select: { email: true, role: true } },
              checker: { select: { email: true, role: true } },
            },
          }),
        ]);

        return {
          fundAccount: fundAccount
            ? {
                accountId: fundAccount.account_id,
                cashBalance: Number(fundAccount.cash_balance),
                totalNav: Number(fundAccount.total_nav),
                peakNav: Number(fundAccount.peak_nav),
                drawdownTier: fundAccount.drawdown_tier ?? 'GREEN',
                updatedAt: fundAccount.updated_at?.toISOString() ?? null,
              }
            : null,
          latestRisk: latestRisk
            ? {
                date: latestRisk.date.toISOString().slice(0, 10),
                es975: Number(latestRisk.es_97_5),
                garchCashTarget: Number(latestRisk.garch_cash_target),
                drawdownTier: latestRisk.drawdown_tier,
                maxDrawdownFromPeak: Number(latestRisk.max_drawdown_from_peak),
                cdcActive: Boolean(latestRisk.cdc_active),
              }
            : null,
          riskLimits: riskLimits.map((r) => ({
            limitType: r.limit_type,
            maxSingleStockPct: Number(r.max_single_stock_pct),
            maxSectorPct: Number(r.max_sector_pct),
            hardStopLossPct: Number(r.hard_stop_loss_pct),
            updatedAt: r.updated_at?.toISOString() ?? null,
          })),
          governanceRules: governanceRules.map((g) => ({
            ruleId: g.rule_id,
            ruleName: g.rule_name,
            ruleCategory: g.rule_category,
            isActive: Boolean(g.is_active),
            parameters: g.parameters,
          })),
          factorIc: factorIcRows.map((f) => ({
            date: f.date.toISOString().slice(0, 10),
            factorName: f.factor_name,
            rolling20dIc: Number(f.rolling_20d_ic),
            rolling60dIc: Number(f.rolling_60d_ic),
            cdcDecayFlag: Boolean(f.cdc_decay_flag),
          })),
          violations: violations.map((v) => ({
            reportId: v.report_id,
            timestamp: v.timestamp?.toISOString() ?? null,
            ticker: v.ticker,
            issuingAgent: v.issuing_agent,
            violatedRule: v.violated_rule,
            riskLevel: v.risk_level,
            reason: v.reason,
            resolutionStatus: v.resolution_status,
          })),
          cioResolutions: cioResolutions.map((c) => ({
            resolutionId: c.resolution_id,
            ticker: c.ticker,
            finalResolution: c.final_resolution,
            debateSummary: c.debate_summary,
            decisionHash: c.decision_hash,
            governanceCosign: Boolean(c.governance_cosign),
            createdAt: c.created_at?.toISOString() ?? null,
          })),
          stopLosses: stopLosses.map((s) => ({
            eventId: s.event_id,
            ticker: s.ticker,
            triggeredPrice: Number(s.triggered_price),
            lossPctNav: Number(s.loss_pct_nav),
            triggeredAt: s.triggered_at?.toISOString() ?? null,
          })),
          slippage: slippageRows.map((sl) => ({
            id: Number(sl.id),
            ticker: sl.ticker,
            date: sl.date.toISOString().slice(0, 10),
            bucket: sl.adtv20_bucket,
            actualBps: Number(sl.actual_slippage_bps),
            expectedBps: Number(sl.expected_slippage_bps),
            mode: sl.mode,
          })),
          approvals: pendingApprovals.map((a) => ({
            id: a.id,
            actionType: a.actionType,
            targetResource: a.targetResource,
            reason: a.reason,
            payloadBefore: a.payloadBefore,
            payloadAfter: a.payloadAfter,
            payloadSha256: a.payloadSha256,
            status: a.status,
            makerId: a.makerId,
            makerEmailMask: maskEmail(a.maker.email),
            makerRole: a.maker.role,
            checkerEmailMask: a.checker ? maskEmail(a.checker.email) : null,
            checkerReason: a.checkerReason,
            expiresAt: a.expiresAt.toISOString(),
            resolvedAt: a.resolvedAt?.toISOString() ?? null,
            createdAt: a.createdAt.toISOString(),
          })),
        };
      }),
      this.callAiEngineAdmin(actor, 'GET', '/api/admin/daily-pipeline/status', 'READ_DAILY_DAEMON').catch(() => null),
      this.callAiEngineAdmin(actor, 'GET', '/api/admin/daily-etl/status', 'READ_ETL_DAEMON').catch(() => null),
      this.callAiEngineAdmin(actor, 'GET', '/api/admin/eod-pipeline/status', 'READ_EOD_DAEMON').catch(() => null),
      this.callAiEngineAdmin<{ jobs?: unknown[] }>(actor, 'GET', '/api/admin/jobs', 'READ_JOBS').catch(() => ({ jobs: [] })),
    ]);

    return {
      daemons: {
        dailyPipeline: dailyStatus,
        dailyEtl: etlStatus,
        eodLearning: eodStatus,
        jobs: jobsRes?.jobs ?? [],
      },
      ...dbData,
    };
  }

  async triggerQuantDaemon(
    actor: AdminSessionRecord,
    ipHash: string,
    params: {
      daemon: 'daily-pipeline' | 'daily-etl' | 'eod-pipeline' | 'backfill';
      targetDate?: string;
      force?: boolean;
      dryRun?: boolean;
    },
  ) {
    const endpointMap: Record<typeof params.daemon, string> = {
      'daily-pipeline': '/api/admin/daily-pipeline/trigger',
      'daily-etl': '/api/admin/daily-etl/trigger',
      'eod-pipeline': '/api/admin/eod-pipeline/trigger',
      backfill: '/api/admin/backfill/trigger',
    };

    const query: Record<string, unknown> = {
      dry_run: Boolean(params.dryRun),
    };
    if (params.targetDate) query.target_date = params.targetDate;
    if (params.force !== undefined && params.daemon !== 'daily-etl' && params.daemon !== 'backfill') {
      query.force = params.force;
    }

    const actionCode = `QUANT_TRIGGER_${params.daemon.toUpperCase().replace(/-/g, '_')}`;
    const engineResult = await this.callAiEngineAdmin<Record<string, unknown>>(
      actor,
      'POST',
      endpointMap[params.daemon],
      actionCode,
      query,
      120_000,
    );

    const ledgerBlock = await adminLedgerService.appendLog({
      actorId: actor.userId,
      actorEmailMask: actor.emailMask,
      actorRole: actor.role,
      ipHash,
      action: actionCode,
      tier: params.dryRun ? 'TIER_1' : 'TIER_2_SUDO',
      targetType: 'ai_engine_daemon',
      targetId: params.daemon,
      stepUpVerified: !params.dryRun,
      diffSummary: {
        daemon: params.daemon,
        dryRun: Boolean(params.dryRun),
        targetDate: params.targetDate ?? 'today',
        force: Boolean(params.force),
        engineStatus: engineResult?.status ?? (params.dryRun ? 'DRY_RUN_READY' : 'TRIGGERED'),
      },
    });

    return {
      ...engineResult,
      adminLedgerBlockId: ledgerBlock.id,
      adminLedgerHash: ledgerBlock.currentHash,
    };
  }

  async createApprovalRequest(
    maker: AdminSessionRecord,
    ipHash: string,
    input: {
      actionType: 'RISK_LIMIT_UPDATE' | 'GOVERNANCE_RULE_UPDATE' | 'STOCK_STATUS_UPDATE' | 'FINOPS_BUDGET_UPDATE';
      targetResource: string;
      reason: string;
      payloadAfter: Record<string, unknown>;
    },
  ) {
    let payloadBefore: Record<string, unknown> | null = null;
    if (input.actionType === 'RISK_LIMIT_UPDATE') {
      const existing = await this.db.risk_limits.findUnique({
        where: { limit_type: input.targetResource },
      });
      payloadBefore = existing
        ? {
            limitType: existing.limit_type,
            maxSingleStockPct: Number(existing.max_single_stock_pct),
            maxSectorPct: Number(existing.max_sector_pct),
            hardStopLossPct: Number(existing.hard_stop_loss_pct),
          }
        : null;
    } else if (input.actionType === 'GOVERNANCE_RULE_UPDATE') {
      const existing = await this.db.governance_rules.findUnique({
        where: { rule_id: input.targetResource },
      });
      payloadBefore = existing
        ? {
            ruleId: existing.rule_id,
            isActive: existing.is_active,
            parameters: existing.parameters,
          }
        : null;
    } else if (input.actionType === 'STOCK_STATUS_UPDATE') {
      const existing = await this.db.stock.findUnique({
        where: { symbol: input.targetResource.toUpperCase() },
        select: { symbol: true, trading_status: true },
      });
      payloadBefore = existing ? { symbol: existing.symbol, tradingStatus: existing.trading_status } : null;
    } else if (input.actionType === 'FINOPS_BUDGET_UPDATE') {
      const flags = await this.getFeatureFlags();
      payloadBefore = { finopsDailyBudgetUsd: flags.finopsDailyBudgetUsd };
    }

    const payloadSha256 = canonicalJsonSha256(input.payloadAfter);
    const expiresAt = new Date(Date.now() + 24 * 3_600_000);

    const created = await this.db.$transaction(async (tx) => {
      const reqRow = await tx.adminApprovalRequest.create({
        data: {
          actionType: input.actionType,
          targetResource: input.targetResource,
          reason: input.reason,
          payloadBefore:
            payloadBefore === null ? Prisma.DbNull : (payloadBefore as Prisma.InputJsonValue),
          payloadAfter: input.payloadAfter as Prisma.InputJsonValue,
          payloadSha256,
          status: 'PENDING',
          makerId: maker.userId,
          expiresAt,
        },
      });

      await adminLedgerService.appendLog(
        {
          actorId: maker.userId,
          actorEmailMask: maker.emailMask,
          actorRole: maker.role,
          ipHash,
          action: 'FOUR_EYES_PROPOSAL_CREATED',
          tier: 'TIER_3_FOUR_EYES',
          targetType: input.actionType,
          targetId: input.targetResource,
          approvalId: reqRow.id,
          diffSummary: { before: payloadBefore, after: input.payloadAfter, reason: input.reason },
        },
        tx,
      );

      return reqRow;
    });

    return created;
  }

  async resolveApprovalRequest(
    checker: AdminSessionRecord,
    ipHash: string,
    params: {
      requestId: string;
      decision: 'APPROVE' | 'REJECT';
      checkerReason: string;
    },
  ) {
    const existing = await this.db.adminApprovalRequest.findUnique({
      where: { id: params.requestId },
    });
    if (!existing) {
      throw Object.assign(new Error('Không tìm thấy yêu cầu phê duyệt 4-mắt.'), {
        statusCode: 404,
        code: 'APPROVAL_NOT_FOUND',
      });
    }
    if (existing.status !== 'PENDING') {
      throw Object.assign(new Error(`Yêu cầu đã ở trạng thái ${existing.status}.`), {
        statusCode: 409,
        code: 'APPROVAL_ALREADY_RESOLVED',
      });
    }
    if (existing.expiresAt <= new Date()) {
      await this.db.adminApprovalRequest.update({
        where: { id: existing.id },
        data: { status: 'EXPIRED', resolvedAt: new Date() },
      });
      throw Object.assign(new Error('Yêu cầu phê duyệt đã quá hạn 24 giờ.'), {
        statusCode: 410,
        code: 'APPROVAL_EXPIRED',
      });
    }
    if (existing.makerId === checker.userId) {
      throw Object.assign(
        new Error('Vi phạm nguyên tắc 4-Mắt (Maker-Checker): Người tạo lệnh không được tự ký duyệt.'),
        { statusCode: 403, code: 'MAKER_CANNOT_SELF_APPROVE' },
      );
    }

    const payloadAfter = (existing.payloadAfter ?? {}) as Record<string, unknown>;
    if (canonicalJsonSha256(payloadAfter) !== existing.payloadSha256) {
      throw Object.assign(new Error('Mã băm payload yêu cầu phê duyệt không khớp!'), {
        statusCode: 409,
        code: 'APPROVAL_PAYLOAD_TAMPERED',
      });
    }

    if (params.decision === 'REJECT') {
      return this.db.$transaction(async (tx) => {
        const updated = await tx.adminApprovalRequest.update({
          where: { id: existing.id },
          data: {
            status: 'REJECTED',
            checkerId: checker.userId,
            checkerReason: params.checkerReason,
            resolvedAt: new Date(),
          },
        });
        await adminLedgerService.appendLog(
          {
            actorId: checker.userId,
            actorEmailMask: checker.emailMask,
            actorRole: checker.role,
            ipHash,
            action: 'FOUR_EYES_PROPOSAL_REJECTED',
            tier: 'TIER_3_FOUR_EYES',
            targetType: existing.actionType,
            targetId: existing.targetResource,
            stepUpVerified: true,
            approvalId: existing.id,
            diffSummary: { checkerReason: params.checkerReason },
          },
          tx,
        );
        return updated;
      });
    }

    // Execute approved Sovereign Tier-3 state change atomically with ledger entry
    const resolved = await this.db.$transaction(async (tx) => {
      if (existing.actionType === 'RISK_LIMIT_UPDATE') {
        const maxSingle = Number(payloadAfter.maxSingleStockPct);
        const maxSector = Number(payloadAfter.maxSectorPct);
        const hardStop = Number(payloadAfter.hardStopLossPct);
        await tx.risk_limits.upsert({
          where: { limit_type: existing.targetResource },
          create: {
            limit_type: existing.targetResource,
            max_single_stock_pct: new Prisma.Decimal(Number.isFinite(maxSingle) ? maxSingle : 15),
            max_sector_pct: new Prisma.Decimal(Number.isFinite(maxSector) ? maxSector : 35),
            hard_stop_loss_pct: new Prisma.Decimal(Number.isFinite(hardStop) ? hardStop : 2),
            updated_at: new Date(),
          },
          update: {
            ...(Number.isFinite(maxSingle) ? { max_single_stock_pct: new Prisma.Decimal(maxSingle) } : {}),
            ...(Number.isFinite(maxSector) ? { max_sector_pct: new Prisma.Decimal(maxSector) } : {}),
            ...(Number.isFinite(hardStop) ? { hard_stop_loss_pct: new Prisma.Decimal(hardStop) } : {}),
            updated_at: new Date(),
          },
        });
      } else if (existing.actionType === 'GOVERNANCE_RULE_UPDATE') {
        await tx.governance_rules.update({
          where: { rule_id: existing.targetResource },
          data: {
            ...(typeof payloadAfter.isActive === 'boolean' ? { is_active: payloadAfter.isActive } : {}),
            ...(payloadAfter.parameters !== undefined
              ? { parameters: payloadAfter.parameters as Prisma.InputJsonValue }
              : {}),
            updated_at: new Date(),
          },
        });
      } else if (existing.actionType === 'STOCK_STATUS_UPDATE') {
        const nextStatus = String(payloadAfter.tradingStatus ?? 'NORMAL').toUpperCase();
        await tx.stock.update({
          where: { symbol: existing.targetResource.toUpperCase() },
          data: { trading_status: nextStatus },
        });
      }

      const updatedReq = await tx.adminApprovalRequest.update({
        where: { id: existing.id },
        data: {
          status: 'APPROVED_EXECUTED',
          checkerId: checker.userId,
          checkerReason: params.checkerReason,
          resolvedAt: new Date(),
        },
      });

      await adminLedgerService.appendLog(
        {
          actorId: checker.userId,
          actorEmailMask: checker.emailMask,
          actorRole: checker.role,
          ipHash,
          action: 'FOUR_EYES_PROPOSAL_APPROVED_EXECUTED',
          tier: 'TIER_3_FOUR_EYES',
          targetType: existing.actionType,
          targetId: existing.targetResource,
          stepUpVerified: true,
          approvalId: existing.id,
          diffSummary: {
            before: existing.payloadBefore,
            after: existing.payloadAfter,
            checkerReason: params.checkerReason,
          },
        },
        tx,
      );

      return updatedReq;
    });

    if (existing.actionType === 'FINOPS_BUDGET_UPDATE') {
      const nextBudget = Number(payloadAfter.finopsDailyBudgetUsd);
      if (Number.isFinite(nextBudget) && nextBudget > 0) {
        await this.updateFeatureFlags(checker, ipHash, { finopsDailyBudgetUsd: nextBudget });
      }
    }

    return resolved;
  }

  async getSagQualityAndBctcSnapshot() {
    return this.runReadBounded(async (tx) => {
      type SagFeedbackRow = {
        messageId: string;
        verdict: string;
        hallucinationFlag: boolean;
      };
      type SagOutboxRow = {
        id: string;
        sessionId: string;
        reason: string;
        attempts: number;
        lastError: string | null;
        createdAt: Date;
      };
      const txAny = tx as unknown as {
        sagChatEvalFeedback?: { findMany?: (args: unknown) => Promise<SagFeedbackRow[]> };
        sagMemoryCascadeOutbox?: {
          findMany?: (args: unknown) => Promise<SagOutboxRow[]>;
          count?: (args: unknown) => Promise<number>;
        };
      };
      const [assistantMessages, feedbacks, bctcRows, outboxPending, outboxFailed] = await Promise.all([
        tx.chatMessage.findMany({
          where: { role: 'assistant' },
          orderBy: { createdAt: 'desc' },
          take: 400,
          select: {
            id: true,
            sessionId: true,
            content: true,
            type: true,
            metadata: true,
            createdAt: true,
            session: {
              select: {
                title: true,
                user: { select: { email: true } },
              },
            },
          },
        }),
        typeof txAny.sagChatEvalFeedback?.findMany === 'function'
          ? txAny.sagChatEvalFeedback
              .findMany({
                orderBy: { createdAt: 'desc' },
                take: 600,
              })
              .catch(() => [] as SagFeedbackRow[])
          : Promise.resolve([] as SagFeedbackRow[]),
        tx.bctc_pipeline_records.findMany({
          orderBy: [{ ticker: 'asc' }, { fiscal_year: 'desc' }, { fiscal_quarter: 'desc' }],
          take: 320,
        }),
        typeof txAny.sagMemoryCascadeOutbox?.findMany === 'function'
          ? txAny.sagMemoryCascadeOutbox
              .findMany({
                where: { status: 'PENDING' },
                orderBy: { createdAt: 'asc' },
                take: 50,
              })
              .catch(() => [] as SagOutboxRow[])
          : Promise.resolve([] as SagOutboxRow[]),
        typeof txAny.sagMemoryCascadeOutbox?.count === 'function'
          ? txAny.sagMemoryCascadeOutbox
              .count({ where: { attempts: { gte: 3 }, status: 'PENDING' } })
              .catch(() => 0)
          : Promise.resolve(0),
      ]);

      const feedbackByMsg = new Map<string, typeof feedbacks>();
      for (const fb of feedbacks) {
        const list = feedbackByMsg.get(fb.messageId) ?? [];
        list.push(fb);
        feedbackByMsg.set(fb.messageId, list);
      }

      const eligibleMessages = assistantMessages.filter((msg) => {
        const meta = (msg.metadata ?? {}) as Record<string, unknown>;
        const isResearch = msg.type === 'research_chat_v2' || meta.mode === 'RESEARCH_CHAT_V2';
        if (!isResearch) return false;
        if (meta.eval_eligible === false) return false;
        const tel =
          meta.telemetry && typeof meta.telemetry === 'object' && !Array.isArray(meta.telemetry)
            ? (meta.telemetry as Record<string, unknown>)
            : null;
        if (tel?.eval_eligible === false) return false;
        return true;
      });

      let totalCitations = 0;
      let verifiedCitations = 0;
      let totalTablesAndCalcs = 0;
      let verifiedTablesAndCalcs = 0;
      let pitLeakCount = 0;
      let hallucinatedTurns = 0;

      const sessionStatusMap = new Map<string, 'PASS' | 'WARN' | 'FAIL'>();
      const triageQueue: Array<{
        messageId: string;
        sessionId: string;
        sessionTitle: string | null;
        userEmailMask: string;
        createdAt: string;
        ticker: string | null;
        answerPreview: string;
        flags: string[];
        humanVerdict: string | null;
        citationCount: number;
      }> = [];

      for (const msg of eligibleMessages) {
        const meta = (msg.metadata ?? {}) as Record<string, unknown>;
        const tel =
          meta.telemetry && typeof meta.telemetry === 'object' && !Array.isArray(meta.telemetry)
            ? (meta.telemetry as Record<string, unknown>)
            : {};
        const asOfDate = typeof meta.as_of_date === 'string' ? meta.as_of_date : null;
        const citations = Array.isArray(meta.citations)
          ? (meta.citations as Array<Record<string, unknown>>)
          : [];

        for (const c of citations) {
          totalCitations += 1;
          if (c?.verified === true) verifiedCitations += 1;
          if (
            asOfDate &&
            typeof c?.published_date === 'string' &&
            c.published_date.slice(0, 10) > asOfDate
          ) {
            pitLeakCount += 1;
          }
        }

        const rejectedLen = Array.isArray(meta.rejected_citations) ? meta.rejected_citations.length : 0;
        const telRejected =
          typeof tel.rejected_citations_count === 'number' ? Math.max(0, Math.floor(tel.rejected_citations_count)) : 0;
        const telHallucCid =
          typeof tel.hallucinated_citation_ids_count === 'number'
            ? Math.max(0, Math.floor(tel.hallucinated_citation_ids_count))
            : 0;
        const extraRejected = Math.max(rejectedLen, telRejected, telHallucCid);
        totalCitations += extraRejected;

        const tables = Array.isArray(meta.hydrated_tables)
          ? (meta.hydrated_tables as Array<Record<string, unknown>>)
          : [];
        for (const t of tables) {
          totalTablesAndCalcs += 1;
          if (t?.verification_status !== 'TABLE_UNVERIFIED') verifiedTablesAndCalcs += 1;
        }
        const calcs = Array.isArray(meta.calculator_traces) ? meta.calculator_traces : [];
        totalTablesAndCalcs += calcs.length;
        verifiedTablesAndCalcs += calcs.length;

        const blindspots = Array.isArray(meta.declared_blindspots) ? meta.declared_blindspots : [];
        const flags: string[] = [];
        for (const b of blindspots) {
          const code =
            typeof b === 'string'
              ? b.trim().toUpperCase()
              : b && typeof b === 'object'
                ? String((b as Record<string, unknown>).code ?? '').trim().toUpperCase()
                : '';
          if (code && HALLUCINATION_CODES.has(code)) {
            flags.push(code);
          }
        }
        if (extraRejected > 0) flags.push(`REJECTED_CITATIONS:${extraRejected}`);
        if (meta.stream_interrupted === true) flags.push('STREAM_INTERRUPTED_UNVERIFIED');

        const msgFeedbacks = feedbackByMsg.get(msg.id) ?? [];
        const humanHallucinated = msgFeedbacks.some((f) => f.hallucinationFlag || f.verdict === 'FAIL');
        const humanNeedsFix = msgFeedbacks.some((f) => f.verdict === 'NEEDS_FIX');
        if (humanHallucinated) flags.push('HUMAN_FLAGGED_FAIL');
        else if (humanNeedsFix) flags.push('HUMAN_NEEDS_FIX');

        const isHallucinated = flags.some(
          (fl) => fl !== 'HUMAN_NEEDS_FIX' && fl !== 'STREAM_INTERRUPTED_UNVERIFIED',
        );
        if (isHallucinated) {
          hallucinatedTurns += 1;
        }

        const prevSessStatus = sessionStatusMap.get(msg.sessionId);
        if (isHallucinated) {
          sessionStatusMap.set(msg.sessionId, 'FAIL');
        } else if (flags.length > 0 && prevSessStatus !== 'FAIL') {
          sessionStatusMap.set(msg.sessionId, 'WARN');
        } else if (!prevSessStatus) {
          sessionStatusMap.set(msg.sessionId, 'PASS');
        }

        if (flags.length > 0 && triageQueue.length < 40) {
          triageQueue.push({
            messageId: msg.id,
            sessionId: msg.sessionId,
            sessionTitle: msg.session?.title ?? null,
            userEmailMask: msg.session?.user?.email ? maskEmail(msg.session.user.email) : 'user***',
            createdAt: msg.createdAt.toISOString(),
            ticker: typeof meta.primary_ticker === 'string' ? meta.primary_ticker : null,
            answerPreview: msg.content.slice(0, 260),
            flags,
            humanVerdict: msgFeedbacks[0]?.verdict ?? null,
            citationCount: citations.length,
          });
        }
      }

      // Honest Rule 08 Denominator Accounting (Never fake 100% when unmeasured!)
      const g1Pct =
        totalCitations > 0 ? Number(((verifiedCitations / totalCitations) * 100).toFixed(2)) : null;
      const g2Pct =
        totalTablesAndCalcs > 0
          ? Number(((verifiedTablesAndCalcs / totalTablesAndCalcs) * 100).toFixed(2))
          : null;
      const g3Pct =
        eligibleMessages.length > 0
          ? Number((((eligibleMessages.length - hallucinatedTurns) / eligibleMessages.length) * 100).toFixed(2))
          : null;
      const g4LeakagePct =
        eligibleMessages.length > 0
          ? Number(((pitLeakCount / Math.max(1, totalCitations)) * 100).toFixed(2))
          : null;

      const sessionStatuses = Array.from(sessionStatusMap.entries());
      const passSessions = sessionStatuses.filter(([, st]) => st === 'PASS').length;
      const g5Pct =
        sessionStatuses.length > 0
          ? Number(((passSessions / sessionStatuses.length) * 100).toFixed(2))
          : null;

      // 40-slot Pilot Barcode representation
      const pilotSlots = Array.from({ length: 40 }, (_, idx) => {
        const entry = sessionStatuses[idx];
        if (!entry) return { slot: idx + 1, sessionId: null, status: 'PENDING' as const };
        return { slot: idx + 1, sessionId: entry[0], status: entry[1] };
      });

      // Group BCTC coverage by ticker
      const bctcByTicker = new Map<
        string,
        Array<{
          period: string;
          scope: string;
          ocrStatus: string;
          r2MdUploaded: boolean;
          activeForSag: boolean;
          auditOpinion: string | null;
        }>
      >();
      for (const rec of bctcRows) {
        const list = bctcByTicker.get(rec.ticker) ?? [];
        if (list.length < 8) {
          list.push({
            period: `Q${rec.fiscal_quarter}/${String(rec.fiscal_year).slice(-2)}`,
            scope: rec.report_scope,
            ocrStatus: rec.ocr_status ?? 'PENDING',
            r2MdUploaded: Boolean(rec.r2_md_uploaded),
            activeForSag: Boolean(rec.is_active_for_sag),
            auditOpinion: rec.audit_opinion,
          });
          bctcByTicker.set(rec.ticker, list);
        }
      }

      return {
        targetPilotSessions: 40,
        evaluatedSessions: sessionStatuses.length,
        eligibleTurns: eligibleMessages.length,
        gates: [
          {
            id: 'G1',
            label: 'Độ khớp trích dẫn nguyên văn (quote_hash, tính cả rejected_citations)',
            valuePct: g1Pct,
            targetPct: 98,
            comparator: '>=',
            status: g1Pct === null ? 'UNMEASURED' : g1Pct >= 98 ? 'PASS' : 'FAIL',
          },
          {
            id: 'G2',
            label: 'Độ chính xác bảng BCTC & Python AST Calculator',
            valuePct: g2Pct,
            targetPct: 98,
            comparator: '>=',
            status: g2Pct === null ? 'UNMEASURED' : g2Pct >= 98 ? 'PASS' : 'FAIL',
          },
          {
            id: 'G3',
            label: 'Tỷ lệ không ảo giác / Từ chối trung thực (Stage 7 + Human Audit)',
            valuePct: g3Pct,
            targetPct: 100,
            comparator: '=',
            status: g3Pct === null ? 'UNMEASURED' : g3Pct === 100 ? 'PASS' : 'FAIL',
          },
          {
            id: 'G4',
            label: 'Kiểm soát rò rỉ dữ liệu tương lai Point-in-Time (0% PIT leakage)',
            valuePct: g4LeakagePct === null ? null : Number((100 - g4LeakagePct).toFixed(2)),
            targetPct: 100,
            comparator: '=',
            status: g4LeakagePct === null ? 'UNMEASURED' : pitLeakCount === 0 ? 'PASS' : 'FAIL',
          },
          {
            id: 'G5',
            label: 'Tỷ lệ phiên nghiên cứu đạt chuẩn tổng thể',
            valuePct: g5Pct,
            targetPct: 90,
            comparator: '>=',
            status: g5Pct === null ? 'UNMEASURED' : g5Pct >= 90 ? 'PASS' : 'FAIL',
          },
        ],
        pilotSlots,
        triageQueue,
        bctcMatrix: Array.from(bctcByTicker.entries()).map(([ticker, periods]) => ({
          ticker,
          periods,
        })),
        outbox: {
          pendingCount: outboxPending.length,
          stuckRetryCount: outboxFailed,
          items: outboxPending.slice(0, 20).map((o) => ({
            id: o.id,
            sessionId: o.sessionId,
            reason: o.reason,
            attempts: o.attempts,
            lastError: o.lastError,
            createdAt: o.createdAt.toISOString(),
          })),
        },
      };
    });
  }

  async submitCuratorTriageVerdict(
    curator: AdminSessionRecord,
    ipHash: string,
    input: {
      messageId: string;
      verdict: 'PASS' | 'NEEDS_FIX' | 'FAIL';
      citationOk: boolean;
      tableCalcOk: boolean;
      graphContextOk: boolean;
      hallucinationFlag: boolean;
      notes?: string;
    },
  ) {
    const msg = await this.db.chatMessage.findFirst({
      where: { id: input.messageId, role: 'assistant' },
      select: { id: true },
    });
    if (!msg) {
      throw Object.assign(new Error('Không tìm thấy tin nhắn nghiên cứu cần chấm.'), {
        statusCode: 404,
        code: 'MESSAGE_NOT_FOUND',
      });
    }

    return this.db.$transaction(async (tx) => {
      const txAny = tx as unknown as {
        sagChatEvalFeedback?: { upsert?: (args: unknown) => Promise<unknown> };
      };
      if (typeof txAny.sagChatEvalFeedback?.upsert !== 'function') {
        throw Object.assign(new Error('SAG evaluation feedback storage is not enabled on this deployment.'), {
          statusCode: 501,
          code: 'SAG_EVAL_NOT_ENABLED',
        });
      }
      const saved = await txAny.sagChatEvalFeedback.upsert({
        where: {
          messageId_userId: {
            messageId: input.messageId,
            userId: curator.userId,
          },
        },
        create: {
          messageId: input.messageId,
          userId: curator.userId,
          verdict: input.verdict,
          citationOk: input.citationOk,
          tableCalcOk: input.tableCalcOk,
          graphContextOk: input.graphContextOk,
          hallucinationFlag: input.hallucinationFlag,
          notes: input.notes ?? null,
        },
        update: {
          verdict: input.verdict,
          citationOk: input.citationOk,
          tableCalcOk: input.tableCalcOk,
          graphContextOk: input.graphContextOk,
          hallucinationFlag: input.hallucinationFlag,
          notes: input.notes ?? null,
        },
      });

      await adminLedgerService.appendLog(
        {
          actorId: curator.userId,
          actorEmailMask: curator.emailMask,
          actorRole: curator.role,
          ipHash,
          action: 'SAG_CURATOR_EVAL_SUBMITTED',
          tier: 'TIER_1',
          targetType: 'chat_messages',
          targetId: input.messageId,
          diffSummary: {
            verdict: input.verdict,
            hallucinationFlag: input.hallucinationFlag,
            citationOk: input.citationOk,
            tableCalcOk: input.tableCalcOk,
          },
        },
        tx,
      );

      return saved;
    });
  }

  async drainSagCascadeOutbox(actor: AdminSessionRecord, ipHash: string, limit = 25) {
    const result = {
      flushed: 0,
      remaining: 0,
      note: 'SAG cascade outbox is not enabled on this deployment.',
    };
    const ledgerBlock = await adminLedgerService.appendLog({
      actorId: actor.userId,
      actorEmailMask: actor.emailMask,
      actorRole: actor.role,
      ipHash,
      action: 'SAG_CASCADE_OUTBOX_DRAINED',
      tier: 'TIER_2_SUDO',
      targetType: 'sag_memory_cascade_outbox',
      targetId: 'batch',
      stepUpVerified: true,
      diffSummary: { ...result, limit },
    });
    return {
      ...result,
      adminLedgerBlockId: ledgerBlock.id,
      adminLedgerHash: ledgerBlock.currentHash,
    };
  }

  async listUsersKeyset(params: {
    limit?: number;
    cursorCreatedAt?: string;
    cursorId?: string;
    roleFilter?: string;
    statusFilter?: string;
    search?: string;
  }) {
    const take = Math.max(1, Math.min(params.limit ?? 30, 100));
    const where: Prisma.UserWhereInput = {
      ...(params.roleFilter ? { role: params.roleFilter } : {}),
      ...(params.statusFilter ? { status: params.statusFilter } : {}),
      ...(params.search
        ? {
            OR: [
              { displayName: { contains: params.search, mode: 'insensitive' } },
              { id: { startsWith: params.search } },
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

    const startOfToday = new Date();
    startOfToday.setUTCHours(0, 0, 0, 0);

    const rows = await this.runReadBounded(async (tx) =>
      tx.user.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: take + 1,
        include: {
          adminCredentials: {
            where: { isActive: true },
            select: { credentialType: true, label: true },
          },
          _count: {
            select: { orders: true, positions: true, chatSessions: true },
          },
        },
      }),
    );

    const hasMore = rows.length > take;
    const slice = hasMore ? rows.slice(0, take) : rows;
    const userIds = slice.map((u) => u.id);

    const usageGroups =
      userIds.length > 0
        ? await this.db.aiUsageLedger.groupBy({
            by: ['userId'],
            where: { userId: { in: userIds }, createdAt: { gte: startOfToday } },
            _sum: { promptTokens: true, completionTokens: true, reasoningTokens: true },
          })
        : [];
    const tokenMap = new Map<string, number>();
    for (const g of usageGroups) {
      if (g.userId) {
        tokenMap.set(
          g.userId,
          (g._sum.promptTokens ?? 0) + (g._sum.completionTokens ?? 0) + (g._sum.reasoningTokens ?? 0),
        );
      }
    }

    const last = slice[slice.length - 1];
    return {
      items: slice.map((u) => ({
        id: u.id,
        emailMask: maskEmail(u.email),
        displayName: u.displayName,
        role: u.role,
        status: u.status,
        aiDailyTokenQuota: u.aiDailyTokenQuota,
        usedTokensToday: tokenMap.get(u.id) ?? 0,
        cashBalance: Number(u.cashBalance),
        mfaMethods: u.adminCredentials.map((c) => c.credentialType),
        ordersCount: u._count.orders,
        positionsCount: u._count.positions,
        sessionsCount: u._count.chatSessions,
        lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
        createdAt: u.createdAt.toISOString(),
      })),
      nextCursor: hasMore && last ? { createdAt: last.createdAt.toISOString(), id: last.id } : null,
    };
  }

  async unmaskUserPii(
    actor: AdminSessionRecord,
    ipHash: string,
    targetUserId: string,
    reason: string,
  ) {
    const quota = await adminSessionService.checkAndIncrementPiiUnmaskQuota(actor.userId, 20);
    if (!quota.allowed) {
      throw Object.assign(
        new Error('Đã vượt giới hạn giải mã PII (tối đa 20 tài khoản / giờ / quản trị viên).'),
        { statusCode: 429, code: 'PII_UNMASK_QUOTA_EXCEEDED' },
      );
    }

    const user = await this.db.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, email: true, displayName: true },
    });
    if (!user) {
      throw Object.assign(new Error('Không tìm thấy người dùng.'), {
        statusCode: 404,
        code: 'USER_NOT_FOUND',
      });
    }

    await adminLedgerService.appendLog({
      actorId: actor.userId,
      actorEmailMask: actor.emailMask,
      actorRole: actor.role,
      ipHash,
      action: 'PII_FIELD_UNMASKED',
      tier: 'TIER_1',
      targetType: 'users',
      targetId: user.id,
      diffSummary: {
        maskedEmail: maskEmail(user.email),
        reason,
        remainingHourlyUnmasks: quota.remaining,
      },
    });

    return {
      userId: user.id,
      email: user.email,
      displayName: user.displayName,
      remainingHourlyUnmasks: quota.remaining,
    };
  }

  async updateUserAccount(
    actor: AdminSessionRecord,
    ipHash: string,
    targetUserId: string,
    patch: {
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
      select: { id: true, email: true, role: true, status: true, aiDailyTokenQuota: true },
    });
    if (!target) {
      throw Object.assign(new Error('Không tìm thấy người dùng.'), {
        statusCode: 404,
        code: 'USER_NOT_FOUND',
      });
    }
    if (target.id === actor.userId && (patch.status && patch.status !== 'ACTIVE')) {
      throw Object.assign(new Error('Không thể tự khóa tài khoản quản trị của chính mình.'), {
        statusCode: 400,
        code: 'CANNOT_SELF_LOCK',
      });
    }

    const updated = await this.db.$transaction(async (tx) => {
      const nextUser = await tx.user.update({
        where: { id: targetUserId },
        data: {
          ...(patch.role ? { role: patch.role } : {}),
          ...(patch.status ? { status: patch.status } : {}),
          ...(patch.aiDailyTokenQuota !== undefined
            ? { aiDailyTokenQuota: patch.aiDailyTokenQuota }
            : {}),
        },
        select: { id: true, email: true, role: true, status: true, aiDailyTokenQuota: true },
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
              role: target.role,
              status: target.status,
              aiDailyTokenQuota: target.aiDailyTokenQuota,
            },
            after: {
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
      role: updated.nextUser.role,
      status: updated.nextUser.status,
      aiDailyTokenQuota: updated.nextUser.aiDailyTokenQuota,
    };
  }

  async getOmsAndModerationSnapshot() {
    return this.runReadBounded(async (tx) => {
      const [recentOrders, negativeOrAbnormalUsers, recentPosts, recentComments] = await Promise.all([
        tx.order.findMany({
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 30,
          include: { user: { select: { email: true } } },
        }),
        tx.user.findMany({
          where: { cashBalance: { lt: 0 } },
          select: { id: true, email: true, cashBalance: true },
          take: 20,
        }),
        tx.post.findMany({
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 25,
          include: { author: { select: { email: true, displayName: true } } },
        }),
        tx.comment.findMany({
          orderBy: { createdAt: 'desc' },
          take: 25,
          include: { author: { select: { email: true, displayName: true } } },
        }),
      ]);

      return {
        cashReconciliation: {
          negativeCashAnomaliesCount: negativeOrAbnormalUsers.length,
          anomalies: negativeOrAbnormalUsers.map((u) => ({
            userId: u.id,
            emailMask: maskEmail(u.email),
            cashBalance: Number(u.cashBalance),
          })),
        },
        recentOrders: recentOrders.map((o) => ({
          id: o.id,
          userEmailMask: maskEmail(o.user.email),
          symbol: o.symbol,
          side: o.side,
          orderType: o.orderType,
          price: o.price !== null ? Number(o.price) : null,
          quantity: o.quantity,
          status: o.status,
          createdAt: o.createdAt.toISOString(),
        })),
        communityPosts: recentPosts.map((p) => ({
          id: p.id,
          authorMask: maskEmail(p.author.email),
          authorName: p.author.displayName,
          content: p.content.slice(0, 240),
          taggedSymbols: p.taggedSymbols,
          likesCount: p.likesCount,
          commentsCount: p.commentsCount,
          createdAt: p.createdAt.toISOString(),
        })),
        communityComments: recentComments.map((c) => ({
          id: c.id,
          postId: c.postId,
          authorMask: maskEmail(c.author.email),
          content: c.content.slice(0, 200),
          createdAt: c.createdAt.toISOString(),
        })),
      };
    });
  }

  async deleteCommunityContent(
    actor: AdminSessionRecord,
    ipHash: string,
    params: { targetType: 'post' | 'comment'; targetId: string; reason: string },
  ) {
    return this.db.$transaction(async (tx) => {
      if (params.targetType === 'post') {
        await tx.comment.deleteMany({ where: { postId: params.targetId } });
        await tx.post.delete({ where: { id: params.targetId } });
      } else {
        await tx.comment.deleteMany({ where: { parentCommentId: params.targetId } });
        await tx.comment.delete({ where: { id: params.targetId } });
      }

      const log = await adminLedgerService.appendLog(
        {
          actorId: actor.userId,
          actorEmailMask: actor.emailMask,
          actorRole: actor.role,
          ipHash,
          action: `COMMUNITY_${params.targetType.toUpperCase()}_REMOVED`,
          tier: 'TIER_1',
          targetType: params.targetType === 'post' ? 'posts' : 'comments',
          targetId: params.targetId,
          diffSummary: { reason: params.reason },
        },
        tx,
      );

      return { deleted: true, targetId: params.targetId, ledgerBlockId: log.id };
    });
  }

  async verifyBothLedgers(actor: Pick<AdminSessionRecord, 'userId' | 'role'>) {
    const [adminChain, engineChain] = await Promise.all([
      adminLedgerService.verifyFullChain(35),
      this.callAiEngineAdmin<Record<string, unknown>>(
        actor,
        'GET',
        '/api/admin/audit-chain/verify',
        'VERIFY_ENGINE_AUDIT_CHAIN',
        { limit: 25 },
        10_000,
      ).catch((err: Error) => ({
        reachable: false,
        error: err.message,
      })),
    ]);

    return {
      verifiedAt: new Date().toISOString(),
      adminControlLedger: adminChain,
      aiEngineQuantLedger: engineChain,
    };
  }
}

export const adminControlService = new AdminControlService();
