import { Prisma, PrismaClient } from '@prisma/client';
import prisma from '../../config/database';
import { config } from '../../config';
import { redisService } from '../../services/redis.service';
import { socketService } from '../../services/socket.service';
import { notificationsService } from '../notifications/notifications.service';
import { estimateAiCostUsd } from '../admin/adminFinops.service';
import { maskEmail } from '../admin/admin.crypto';
import {
  buildVietQrEmvcoPayload,
  classifyOverpaymentSurplus,
  computeEffectiveTokens,
  computeTokenMeterPct,
  evaluatePricingAndCoupon,
  generateCrockfordOrderCode,
  isPlanCampaignActive,
  parseCycleDiscountPct,
  resolveIctWeekWindow,
  resolvePlanTokenWindow,
  type TokenResetPeriod,
} from './billing.math';
import {
  PayOsGatewayError,
  VietQrGatewayManager,
  type NormalizedWebhookPayment,
} from './vietqrGateways';

export class BillingServiceError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export interface TokenMeterSnapshot {
  planCode: string;
  planDisplayName: string;
  resetPeriod: TokenResetPeriod;
  weekKeyIct: string;
  usedEffectiveTokens: number;
  weeklyQuotaTokens: number;
  monthlyEquivalentQuotaTokens: number;
  usedPct: number;
  remainingPct: number;
  nextResetAtIso: string;
  secondsUntilReset: number;
  cacheSavingsPct: number;
  turnCount: number;
  subscriptionEndsAtIso: string | null;
}

export interface ResearchChatStreamAcquireResult {
  allowed: boolean;
  slotId: string;
  weekKeyIct: string;
  reasonCode?: 'USER_SUSPENDED' | 'WEEKLY_TOKEN_QUOTA_REACHED' | 'CONCURRENT_STREAM_LIMIT' | 'SYSTEM_FINOPS_CIRCUIT_OPEN';
  message?: string;
  tokenMeter: TokenMeterSnapshot;
}

export interface ResearchChatBillingLifecycle {
  acquireStreamSlot(userId: string, now?: Date): Promise<ResearchChatStreamAcquireResult>;
  releaseStreamSlot(userId: string, slotId: string): void;
  settleCompletedStream(params: {
    userId: string;
    sessionId: string;
    messageId: string;
    ticker: string | null;
    chatMode: string;
    latencyMs: number;
    metadata: Record<string, unknown>;
    pinnedWeekKeyIct?: string;
    now?: Date;
  }): Promise<TokenMeterSnapshot>;
  recordFailedStreamWaste(params: {
    userId: string;
    sessionId: string | null;
    ticker: string | null;
    chatMode: string;
    latencyMs: number;
    wasteReason: string;
    partialTelemetry?: Record<string, unknown> | null;
  }): Promise<void>;
}

const DEFAULT_PLANS = [
  {
    code: 'FREE',
    displayName: 'Free',
    tagline: 'Trải nghiệm giới hạn cho nhà đầu tư mới tìm hiểu nền tảng.',
    badgeLabel: null,
    listPriceVnd: 0,
    salePriceVnd: null,
    campaignLabel: null,
    campaignEndsAt: null,
    ctaThemeOverride: null,
    weeklyTokenQuota: 187_500,
    cycleDiscountsJson: { '1': 0, '3': 0, '12': 0 },
    entitlementsJson: {
      fullAccess: true,
      generalChat: true,
      moatMode: true,
      deepThinking: true,
      userMemory: true,
    },
    sortOrder: 1,
    isActive: true,
  },
  {
    code: 'PRO',
    displayName: 'Pro',
    tagline: 'Tối ưu cho nhà đầu tư chủ động theo sát doanh nghiệp mỗi ngày.',
    badgeLabel: 'Phổ biến nhất',
    listPriceVnd: 99_000,
    salePriceVnd: 75_000,
    campaignLabel: 'Ưu đãi ra mắt',
    campaignEndsAt: null,
    ctaThemeOverride: null,
    weeklyTokenQuota: 2_200_000,
    cycleDiscountsJson: { '1': 0, '3': 10, '12': 20 },
    entitlementsJson: {
      fullAccess: true,
      generalChat: true,
      moatMode: true,
      deepThinking: true,
      userMemory: true,
    },
    sortOrder: 2,
    isActive: true,
  },
  {
    code: 'PREMIUM',
    displayName: 'Premium',
    tagline: 'Năng lực nghiên cứu cường độ cao cho chuyên viên & nhà đầu tư chuyên sâu.',
    badgeLabel: 'Chuyên sâu',
    listPriceVnd: 249_000,
    salePriceVnd: 199_000,
    campaignLabel: 'Ưu đãi ra mắt',
    campaignEndsAt: null,
    ctaThemeOverride: null,
    weeklyTokenQuota: 7_000_000,
    cycleDiscountsJson: { '1': 0, '3': 10, '12': 20 },
    entitlementsJson: {
      fullAccess: true,
      generalChat: true,
      moatMode: true,
      deepThinking: true,
      userMemory: true,
    },
    sortOrder: 3,
    isActive: true,
  },
] as const;

const MAX_CONCURRENT_STREAMS_PER_USER = 2;
const NEAR_LIMIT_RESERVE_FLOOR_TOKENS = 8_000;
const SYSTEM_DAILY_BUDGET_USD_DEFAULT = 75;
const CATALOG_CACHE_TTL_MS = 15_000;

export interface BillingServiceDeps {
  dbClient?: PrismaClient;
  gatewayManager?: VietQrGatewayManager;
  emitUserBillingEvent?: (userId: string, orderCode: string | null, event: string, data: unknown) => void;
}

export class BillingService implements ResearchChatBillingLifecycle {
  private readonly db: PrismaClient;
  private readonly gatewayManager: VietQrGatewayManager;
  private readonly emitEvent: (userId: string, orderCode: string | null, event: string, data: unknown) => void;

  private readonly activeStreamsByUser = new Map<string, Set<string>>();
  private readonly lastActivePullByOrder = new Map<string, number>();
  private plansCache: { rows: Array<Record<string, any>>; expiresAtMs: number } | null = null;
  private seededPlansOnce = false;
  private reconcileTimer: NodeJS.Timeout | null = null;
  private customUsdVndRate: number = config.billing.usdVndRate;

  constructor(deps: BillingServiceDeps = {}) {
    this.db = deps.dbClient ?? prisma;
    this.gatewayManager = deps.gatewayManager ?? new VietQrGatewayManager();
    this.emitEvent =
      deps.emitUserBillingEvent ??
      ((userId, orderCode, event, data) => {
        socketService.emitBillingEvent(userId, orderCode, event, data);
      });
  }

  startBackgroundWorkers(): void {
    if (this.reconcileTimer) return;
    this.reconcileTimer = setInterval(() => {
      void this.sweepExpiredOrdersAndSubscriptions().catch((err) => {
        console.warn('[BillingService] Background sweep warning:', (err as Error).message);
      });
    }, 60_000);
    this.reconcileTimer.unref?.();
  }

  shutdown(): void {
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }
  }

  invalidateCatalogCache(): void {
    this.plansCache = null;
    if (redisService.isConnected()) {
      void redisService.deleteCache('billing:plans:v1').catch(() => {});
    }
  }

  private invalidateUserMeterCache(userId: string): void {
    if (redisService.isConnected()) {
      void redisService.deleteCache(`billing:meter:v1:${userId}`).catch(() => {});
    }
  }

  async ensureSeedPlans(): Promise<void> {
    if (this.seededPlansOnce) return;
    const existingCount = await this.db.billingPlan.count();
    if (existingCount >= 3) {
      this.seededPlansOnce = true;
      return;
    }
    for (const p of DEFAULT_PLANS) {
      await this.db.billingPlan.upsert({
        where: { code: p.code },
        create: {
          code: p.code,
          displayName: p.displayName,
          tagline: p.tagline,
          badgeLabel: p.badgeLabel,
          listPriceVnd: p.listPriceVnd,
          salePriceVnd: p.salePriceVnd,
          campaignLabel: p.campaignLabel,
          campaignEndsAt: p.campaignEndsAt,
          ctaThemeOverride: p.ctaThemeOverride,
          weeklyTokenQuota: p.weeklyTokenQuota,
          cycleDiscountsJson: p.cycleDiscountsJson as Prisma.InputJsonValue,
          entitlementsJson: p.entitlementsJson as Prisma.InputJsonValue,
          sortOrder: p.sortOrder,
          isActive: p.isActive,
        },
        update: {},
      });
    }
    this.seededPlansOnce = true;
  }

  async listActivePlans(now: Date = new Date()) {
    await this.ensureSeedPlans();
    if (this.plansCache && now.getTime() < this.plansCache.expiresAtMs) {
      return this.plansCache.rows;
    }
    const rows = await this.db.billingPlan.findMany({
      where: { isActive: true },
      orderBy: { sortOrder: 'asc' },
    });
    this.plansCache = { rows, expiresAtMs: now.getTime() + CATALOG_CACHE_TTL_MS };
    return rows;
  }

  private async resolveActiveSubscriptionForUser(userId: string, now: Date = new Date()) {
    // Opportunistically mark past-due active subscriptions as EXPIRED (Soft Downgrade to FREE)
    await this.db.userSubscription.updateMany({
      where: {
        userId,
        status: 'ACTIVE',
        currentPeriodEnd: { lte: now },
      },
      data: {
        status: 'EXPIRED',
      },
    });

    return this.db.userSubscription.findFirst({
      where: {
        userId,
        status: 'ACTIVE',
        currentPeriodEnd: { gt: now },
      },
      orderBy: [{ currentPeriodEnd: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async getTokenMeterSnapshot(userId: string, now: Date = new Date()): Promise<TokenMeterSnapshot> {
    const cacheKey = `billing:meter:v1:${userId}`;
    if (redisService.isConnected()) {
      try {
        const cached = await redisService.getCache<TokenMeterSnapshot>(cacheKey);
        if (cached && cached.resetPeriod) {
          const expectedWindow = resolvePlanTokenWindow(
            cached.planCode,
            cached.resetPeriod === 'MONTHLY'
              ? Math.max(1, Math.round(cached.weeklyQuotaTokens / 4))
              : cached.weeklyQuotaTokens,
            now,
          );
          if (cached.weekKeyIct === expectedWindow.windowKeyIct) {
            if (
              !cached.subscriptionEndsAtIso ||
              new Date(cached.subscriptionEndsAtIso).getTime() > now.getTime()
            ) {
              return {
                ...cached,
                secondsUntilReset: expectedWindow.secondsUntilReset,
              };
            }
          }
        }
      } catch {
        // Transparent fallback to PostgreSQL when Redis fails
      }
    }

    const [plans, activeSub] = await Promise.all([
      this.listActivePlans(now),
      this.resolveActiveSubscriptionForUser(userId, now),
    ]);

    const activePlanCode = activeSub?.planCode?.toUpperCase() || 'FREE';
    const planObj =
      plans.find((p) => p.code.toUpperCase() === activePlanCode) ??
      plans.find((p) => p.code === 'FREE') ??
      DEFAULT_PLANS[0];

    const windowInfo = resolvePlanTokenWindow(planObj.code, planObj.weeklyTokenQuota, now);
    const windowRow = await this.db.weeklyTokenWindow.findUnique({
      where: {
        userId_weekKeyIct: {
          userId,
          weekKeyIct: windowInfo.windowKeyIct,
        },
      },
    });

    const periodQuotaTokens = windowInfo.periodQuotaTokens;
    const usedEffectiveTokens = Math.max(0, windowRow?.usedEffectiveTokens ?? 0);
    const usedPct = computeTokenMeterPct(usedEffectiveTokens, periodQuotaTokens);
    const rawPrompt = windowRow?.rawPromptTokens ?? 0;
    const rawCached = windowRow?.rawCachedTokens ?? 0;
    const cacheSavingsPct =
      rawPrompt > 0 ? Math.min(80, Math.round(((rawCached * 0.8) / rawPrompt) * 100)) : 0;

    const snapshot: TokenMeterSnapshot = {
      planCode: planObj.code,
      planDisplayName: planObj.displayName,
      resetPeriod: windowInfo.resetPeriod,
      weekKeyIct: windowInfo.windowKeyIct,
      usedEffectiveTokens,
      weeklyQuotaTokens: periodQuotaTokens,
      monthlyEquivalentQuotaTokens: windowInfo.monthlyEquivalentQuotaTokens,
      usedPct,
      remainingPct: Math.max(0, Math.round((100 - usedPct) * 10) / 10),
      nextResetAtIso: windowInfo.nextResetAtIso,
      secondsUntilReset: windowInfo.secondsUntilReset,
      cacheSavingsPct,
      turnCount: windowRow?.turnCount ?? 0,
      subscriptionEndsAtIso: activeSub ? activeSub.currentPeriodEnd.toISOString() : null,
    };

    if (redisService.isConnected()) {
      void redisService.setCache(cacheKey, snapshot, 25).catch(() => {});
    }
    return snapshot;
  }

  /**
   * O(1) Pre-flight Gate + Concurrency Limiter for `/api/v1/ai/research-chat/stream`
   */
  async acquireStreamSlot(userId: string, now: Date = new Date()): Promise<ResearchChatStreamAcquireResult> {
    const slotId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const [user, meter, todaySysAgg] = await Promise.all([
      this.db.user.findUnique({
        where: { id: userId },
        select: { status: true },
      }),
      this.getTokenMeterSnapshot(userId, now),
      this.getSystemSpentTodayUsd(now),
    ]);

    if (user && user.status !== 'ACTIVE') {
      return {
        allowed: false,
        slotId,
        weekKeyIct: meter.weekKeyIct,
        reasonCode: 'USER_SUSPENDED',
        message: 'Tài khoản của bạn đang tạm khóa.',
        tokenMeter: meter,
      };
    }

    if (todaySysAgg >= SYSTEM_DAILY_BUDGET_USD_DEFAULT) {
      return {
        allowed: false,
        slotId,
        weekKeyIct: meter.weekKeyIct,
        reasonCode: 'SYSTEM_FINOPS_CIRCUIT_OPEN',
        message: 'Hệ thống AI đang bảo trì hạn mức an toàn. Vui lòng thử lại sau ít phút.',
        tokenMeter: meter,
      };
    }

    const periodLabelVi = meter.resetPeriod === 'MONTHLY' ? 'tháng' : 'tuần';

    if (meter.usedEffectiveTokens >= meter.weeklyQuotaTokens) {
      void this.recordFunnelEvent(userId, 'METER_100', meter.planCode).catch(() => {});
      return {
        allowed: false,
        slotId,
        weekKeyIct: meter.weekKeyIct,
        reasonCode: 'WEEKLY_TOKEN_QUOTA_REACHED',
        message: `Bạn đã dùng hết 100% hạn mức ${periodLabelVi} của gói ${meter.planDisplayName}. Nâng cấp gói để tiếp tục phân tích ngay.`,
        tokenMeter: meter,
      };
    }

    const activeSet = this.activeStreamsByUser.get(userId) ?? new Set<string>();
    if (activeSet.size >= MAX_CONCURRENT_STREAMS_PER_USER) {
      return {
        allowed: false,
        slotId,
        weekKeyIct: meter.weekKeyIct,
        reasonCode: 'CONCURRENT_STREAM_LIMIT',
        message: 'Bạn đang có 2 phiên phân tích chạy song song. Vui lòng đợi phiên trước hoàn tất.',
        tokenMeter: meter,
      };
    }

    // Adversarial Case #14: Multi-tab burst at 98%+ meter
    if (
      activeSet.size > 0 &&
      meter.usedEffectiveTokens + NEAR_LIMIT_RESERVE_FLOOR_TOKENS >= meter.weeklyQuotaTokens
    ) {
      return {
        allowed: false,
        slotId,
        weekKeyIct: meter.weekKeyIct,
        reasonCode: 'WEEKLY_TOKEN_QUOTA_REACHED',
        message: `Hạn mức ${periodLabelVi} sắp chạm 100% khi đang có câu hỏi khác xử lý. Vui lòng chờ câu hiện tại hoàn tất hoặc nâng cấp gói.`,
        tokenMeter: meter,
      };
    }

    activeSet.add(slotId);
    this.activeStreamsByUser.set(userId, activeSet);

    return {
      allowed: true,
      slotId,
      weekKeyIct: meter.weekKeyIct,
      tokenMeter: meter,
    };
  }

  releaseStreamSlot(userId: string, slotId: string): void {
    const activeSet = this.activeStreamsByUser.get(userId);
    if (!activeSet) return;
    activeSet.delete(slotId);
    if (activeSet.size === 0) {
      this.activeStreamsByUser.delete(userId);
    }
  }

  private async getSystemSpentTodayUsd(now: Date): Promise<number> {
    const cacheKey = 'billing:sys_spent_today_usd:v1';
    if (redisService.isConnected()) {
      try {
        const cached = await redisService.getCache<number>(cacheKey);
        if (typeof cached === 'number' && Number.isFinite(cached)) return cached;
      } catch {
        // Fallback to PostgreSQL
      }
    }
    const startOfUtcDay = new Date(now);
    startOfUtcDay.setUTCHours(0, 0, 0, 0);
    const agg = await this.db.aiUsageLedger.aggregate({
      where: { createdAt: { gte: startOfUtcDay } },
      _sum: { estimatedCostUsd: true },
    });
    const spent = Number(agg._sum.estimatedCostUsd ?? 0);
    if (redisService.isConnected()) {
      void redisService.setCache(cacheKey, spent, 20).catch(() => {});
    }
    return spent;
  }

  /**
   * Fair-Billing Post-Stream Settlement:
   * Invoked strictly on SSE `done`. Atomically increments `WeeklyTokenWindow` and returns fresh `TokenMeterSnapshot`.
   */
  async settleCompletedStream(params: {
    userId: string;
    sessionId: string;
    messageId: string;
    ticker: string | null;
    chatMode: string;
    latencyMs: number;
    metadata: Record<string, unknown>;
    pinnedWeekKeyIct?: string;
    now?: Date;
  }): Promise<TokenMeterSnapshot> {
    const now = params.now ?? new Date();
    const tel =
      params.metadata.telemetry &&
      typeof params.metadata.telemetry === 'object' &&
      !Array.isArray(params.metadata.telemetry)
        ? (params.metadata.telemetry as Record<string, unknown>)
        : {};

    const num = (v: unknown) =>
      typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0;

    const promptTokens = num(tel.prompt_tokens ?? tel.input_tokens ?? params.metadata.prompt_tokens);
    const cachedTokens = num(tel.cached_tokens ?? tel.prompt_cache_hit_tokens ?? 0);
    const completionTokens = num(
      tel.completion_tokens ?? tel.output_tokens ?? params.metadata.completion_tokens,
    );
    const reasoningTokens = num(params.metadata.reasoning_tokens ?? tel.reasoning_tokens ?? 0);
    const model =
      typeof tel.llm_model === 'string' && tel.llm_model.trim()
        ? tel.llm_model.trim()
        : 'deepseek-ai/DeepSeek-V4-Flash-0731';

    const effectiveTokens = computeEffectiveTokens({
      promptTokens,
      cachedTokens,
      completionTokens,
      reasoningTokens,
    });

    const rawCost = tel.cost_usd ?? tel.estimated_cost_usd ?? tel.total_cost_usd;
    const costUsd =
      typeof rawCost === 'number' && Number.isFinite(rawCost) && rawCost >= 0
        ? Number(rawCost.toFixed(6))
        : estimateAiCostUsd({
            model,
            promptTokens,
            cachedTokens,
            completionTokens,
            reasoningTokens,
          });

    const [plans, activeSub] = await Promise.all([
      this.listActivePlans(now),
      this.resolveActiveSubscriptionForUser(params.userId, now),
    ]);
    const activePlanCode = activeSub?.planCode?.toUpperCase() || 'FREE';
    const planObj =
      plans.find((p) => p.code.toUpperCase() === activePlanCode) ??
      plans.find((p) => p.code === 'FREE') ??
      DEFAULT_PLANS[0];

    const windowInfo = resolvePlanTokenWindow(planObj.code, planObj.weeklyTokenQuota, now);
    const weekKeyIct = params.pinnedWeekKeyIct || windowInfo.windowKeyIct;

    await this.db.$transaction([
      this.db.aiUsageLedger.create({
        data: {
          userId: params.userId,
          sessionId: params.sessionId,
          messageId: params.messageId,
          workflow: `RESEARCH_CHAT_${params.chatMode.toUpperCase()}`,
          provider: 'deepinfra',
          model,
          ticker: params.ticker ? params.ticker.slice(0, 16).toUpperCase() : null,
          promptTokens,
          cachedTokens,
          completionTokens,
          reasoningTokens,
          ocrPages: 0,
          effectiveTokens,
          isBillableToUser: true,
          wasteReason: null,
          latencyMs: Math.max(0, Math.floor(params.latencyMs)),
          estimatedCostUsd: new Prisma.Decimal(costUsd),
        },
      }),
      this.db.weeklyTokenWindow.upsert({
        where: {
          userId_weekKeyIct: {
            userId: params.userId,
            weekKeyIct,
          },
        },
        create: {
          userId: params.userId,
          weekKeyIct,
          planCodeSnapshot: planObj.code,
          quotaSnapshotTokens: windowInfo.periodQuotaTokens,
          usedEffectiveTokens: effectiveTokens,
          rawPromptTokens: promptTokens,
          rawCachedTokens: cachedTokens,
          rawCompletionTokens: completionTokens,
          rawReasoningTokens: reasoningTokens,
          turnCount: 1,
        },
        update: {
          planCodeSnapshot: planObj.code,
          quotaSnapshotTokens: windowInfo.periodQuotaTokens,
          usedEffectiveTokens: { increment: effectiveTokens },
          rawPromptTokens: { increment: promptTokens },
          rawCachedTokens: { increment: cachedTokens },
          rawCompletionTokens: { increment: completionTokens },
          rawReasoningTokens: { increment: reasoningTokens },
          turnCount: { increment: 1 },
        },
      }),
    ]);

    this.invalidateUserMeterCache(params.userId);
    const freshMeter = await this.getTokenMeterSnapshot(params.userId, now);
    const periodWord = freshMeter.resetPeriod === 'MONTHLY' ? 'tháng' : 'tuần';

    if (freshMeter.usedPct >= 100) {
      void this.recordFunnelEvent(params.userId, 'METER_100', freshMeter.planCode).catch(() => {});
      notificationsService.notifyAsync({
        userId: params.userId,
        category: 'BILLING',
        type: 'QUOTA_WARNING',
        title: `Đã dùng hết 100% hạn mức AI ${periodWord} (${freshMeter.planCode})`,
        body: `Hạn mức token sẽ tự động làm mới vào đầu ${periodWord} tới hoặc bạn có thể nâng cấp gói ngay.`,
        link: '/billing',
        dedupeKey: `quota_100:${weekKeyIct}:${freshMeter.planCode}`,
      });
    } else if (freshMeter.usedPct >= 80) {
      void this.recordFunnelEvent(params.userId, 'METER_80', freshMeter.planCode).catch(() => {});
      notificationsService.notifyAsync({
        userId: params.userId,
        category: 'BILLING',
        type: 'QUOTA_WARNING',
        title: `Đã dùng ${Math.round(freshMeter.usedPct)}% hạn mức AI ${periodWord}`,
        body: `Bạn đã dùng phần lớn hạn mức gói ${freshMeter.planCode} ${periodWord} này. Theo dõi chi tiết tại Gói & Hạn mức.`,
        link: '/billing',
        dedupeKey: `quota_80:${weekKeyIct}:${freshMeter.planCode}`,
      });
    }

    return freshMeter;
  }

  /**
   * Records billable Community Deep Analysis (F6) usage on a Pro/Premium user's WeeklyTokenWindow.
   */
  async recordCommunityDeepAnalysisUsage(params: {
    userId: string;
    ticker: string | null;
    model: string;
    promptTokens: number;
    completionTokens: number;
    latencyMs: number;
    now?: Date;
  }): Promise<TokenMeterSnapshot> {
    const now = params.now ?? new Date();
    const promptTokens = Math.max(0, Math.floor(params.promptTokens));
    const completionTokens = Math.max(0, Math.floor(params.completionTokens));
    const effectiveTokens = computeEffectiveTokens({
      promptTokens,
      cachedTokens: 0,
      completionTokens,
      reasoningTokens: 0,
    });
    const [plans, activeSub] = await Promise.all([
      this.listActivePlans(now),
      this.resolveActiveSubscriptionForUser(params.userId, now),
    ]);
    const activePlanCode = activeSub?.planCode?.toUpperCase() || 'FREE';
    const planObj =
      plans.find((p) => p.code.toUpperCase() === activePlanCode) ??
      plans.find((p) => p.code === 'FREE') ??
      DEFAULT_PLANS[0];
    const windowInfo = resolvePlanTokenWindow(planObj.code, planObj.weeklyTokenQuota, now);

    await this.db.$transaction([
      this.db.aiUsageLedger.create({
        data: {
          userId: params.userId,
          workflow: 'COMMUNITY_DEEP_ANALYSIS',
          provider: 'xkiro',
          model: params.model,
          ticker: params.ticker ? params.ticker.slice(0, 16).toUpperCase() : null,
          promptTokens,
          cachedTokens: 0,
          completionTokens,
          reasoningTokens: 0,
          ocrPages: 0,
          effectiveTokens,
          isBillableToUser: true,
          wasteReason: null,
          latencyMs: Math.max(0, Math.floor(params.latencyMs)),
          estimatedCostUsd: new Prisma.Decimal(0),
        },
      }),
      this.db.weeklyTokenWindow.upsert({
        where: {
          userId_weekKeyIct: {
            userId: params.userId,
            weekKeyIct: windowInfo.windowKeyIct,
          },
        },
        create: {
          userId: params.userId,
          weekKeyIct: windowInfo.windowKeyIct,
          planCodeSnapshot: planObj.code,
          quotaSnapshotTokens: windowInfo.periodQuotaTokens,
          usedEffectiveTokens: effectiveTokens,
          rawPromptTokens: promptTokens,
          rawCachedTokens: 0,
          rawCompletionTokens: completionTokens,
          rawReasoningTokens: 0,
          turnCount: 1,
        },
        update: {
          planCodeSnapshot: planObj.code,
          quotaSnapshotTokens: windowInfo.periodQuotaTokens,
          usedEffectiveTokens: { increment: effectiveTokens },
          rawPromptTokens: { increment: promptTokens },
          rawCompletionTokens: { increment: completionTokens },
          turnCount: { increment: 1 },
        },
      }),
    ]);

    this.invalidateUserMeterCache(params.userId);
    return this.getTokenMeterSnapshot(params.userId, now);
  }

  /**
   * Fair-Billing Failed Stream Waste Accounting:
   * Deducts 0% from user's WeeklyTokenWindow while recording any leaked upstream cost for Admin FinOps.
   */
  async recordFailedStreamWaste(params: {
    userId: string;
    sessionId: string | null;
    ticker: string | null;
    chatMode: string;
    latencyMs: number;
    wasteReason: string;
    partialTelemetry?: Record<string, unknown> | null;
  }): Promise<void> {
    const tel = params.partialTelemetry ?? {};
    const num = (v: unknown) =>
      typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0;

    const promptTokens = num(tel.prompt_tokens ?? tel.input_tokens);
    const cachedTokens = num(tel.cached_tokens ?? 0);
    const completionTokens = num(tel.completion_tokens ?? tel.output_tokens);
    const reasoningTokens = num(tel.reasoning_tokens ?? 0);
    const model =
      typeof tel.llm_model === 'string' && tel.llm_model.trim()
        ? tel.llm_model.trim()
        : 'deepseek-ai/DeepSeek-V4-Flash-0731';

    const costUsd = estimateAiCostUsd({
      model,
      promptTokens,
      cachedTokens,
      completionTokens,
      reasoningTokens,
    });

    await this.db.aiUsageLedger.create({
      data: {
        userId: params.userId,
        sessionId: params.sessionId,
        messageId: null,
        workflow: `RESEARCH_CHAT_${params.chatMode.toUpperCase()}`,
        provider: 'deepinfra',
        model,
        ticker: params.ticker ? params.ticker.slice(0, 16).toUpperCase() : null,
        promptTokens,
        cachedTokens,
        completionTokens,
        reasoningTokens,
        ocrPages: 0,
        effectiveTokens: 0,
        isBillableToUser: false,
        wasteReason: params.wasteReason.slice(0, 64),
        latencyMs: Math.max(0, Math.floor(params.latencyMs)),
        estimatedCostUsd: new Prisma.Decimal(costUsd),
      },
    });
  }

  async recordFunnelEvent(
    userId: string,
    stage: 'METER_80' | 'METER_100' | 'MODAL_OPENED' | 'COUPON_APPLIED' | 'QR_CREATED' | 'ORDER_PAID',
    planCode?: string | null,
    orderCode?: string | null,
    unlockLatencyMs?: number | null,
  ): Promise<void> {
    await this.db.billingFunnelEvent.create({
      data: {
        userId,
        stage,
        planCode: planCode ?? null,
        orderCode: orderCode ?? null,
        unlockLatencyMs: typeof unlockLatencyMs === 'number' ? Math.max(0, Math.round(unlockLatencyMs)) : null,
      },
    });
  }

  async getPublicCatalogAndUserState(
    userId: string | null,
    now: Date = new Date(),
  ) {
    const plans = await this.listActivePlans(now);

    const formattedPlans = plans.map((p) => {
      const campaignActive = isPlanCampaignActive(p as any, now);
      const effectiveMonthlyVnd = campaignActive ? (p.salePriceVnd ?? p.listPriceVnd) : p.listPriceVnd;
      return {
        code: p.code,
        displayName: p.displayName,
        tagline: p.tagline,
        badgeLabel: p.badgeLabel,
        listPriceVnd: p.listPriceVnd,
        salePriceVnd: campaignActive ? p.salePriceVnd : null,
        effectiveMonthlyVnd,
        campaignActive,
        campaignLabel: campaignActive ? p.campaignLabel : null,
        campaignEndsAtIso: campaignActive && p.campaignEndsAt ? new Date(p.campaignEndsAt).toISOString() : null,
        weeklyTokenQuota: p.weeklyTokenQuota,
        cycleDiscounts: {
          '1': parseCycleDiscountPct(p.cycleDiscountsJson, 1),
          '3': parseCycleDiscountPct(p.cycleDiscountsJson, 3),
          '12': parseCycleDiscountPct(p.cycleDiscountsJson, 12),
        },
        entitlements: p.entitlementsJson,
      };
    });

    if (!userId) {
      return {
        plans: formattedPlans,
        tokenMeter: null,
        activeSubscription: null,
        pendingSurplusOrders: [],
      };
    }

    const [tokenMeter, activeSub, pendingSurplusOrders] = await Promise.all([
      this.getTokenMeterSnapshot(userId, now),
      this.resolveActiveSubscriptionForUser(userId, now),
      this.db.billingOrder.findMany({
        where: {
          userId,
          surplusVnd: { gt: 0 },
          surplusStatus: { in: ['HOLD_PENDING_CHOICE', 'REFUND_REQUESTED'] },
        },
        orderBy: { createdAt: 'desc' },
        take: 5,
      }),
    ]);

    return {
      plans: formattedPlans,
      tokenMeter,
      activeSubscription: activeSub
        ? {
            id: activeSub.id,
            planCode: activeSub.planCode,
            status: activeSub.status,
            cycleMonths: activeSub.cycleMonths,
            paidAmountVnd: activeSub.paidAmountVnd,
            startedAtIso: activeSub.startedAt.toISOString(),
            currentPeriodEndIso: activeSub.currentPeriodEnd.toISOString(),
          }
        : null,
      pendingSurplusOrders: pendingSurplusOrders.map((o) => {
        const surplusInfo = classifyOverpaymentSurplus({
          finalAmountVnd: o.finalAmountVnd,
          totalPaidAmountVnd: o.paidAmountVnd,
          referenceCycleVnd: Math.max(10_000, o.listAmountVnd - o.campaignDiscountVnd),
          cycleMonths: o.cycleMonths,
        });
        return {
          orderCode: o.orderCode,
          planCode: o.planCode,
          surplusVnd: o.surplusVnd,
          surplusBand: o.surplusBand,
          surplusStatus: o.surplusStatus,
          proRataExtendDays: surplusInfo.proRataExtendDays,
          createdAtIso: o.createdAt.toISOString(),
        };
      }),
    };
  }

  async previewCheckout(params: {
    userId: string;
    planCode: string;
    cycleMonths: number;
    couponCode?: string | null;
    now?: Date;
  }) {
    const now = params.now ?? new Date();
    const plans = await this.listActivePlans(now);
    const targetPlan = plans.find((p) => p.code.toUpperCase() === params.planCode.trim().toUpperCase());
    if (!targetPlan || targetPlan.code === 'FREE') {
      throw new BillingServiceError(400, 'INVALID_PLAN', 'Gói cước không hợp lệ để thanh toán.');
    }

    const [activeSub, meter] = await Promise.all([
      this.resolveActiveSubscriptionForUser(params.userId, now),
      this.getTokenMeterSnapshot(params.userId, now),
    ]);

    const cleanCouponCode = (params.couponCode ?? '').trim().toUpperCase();
    let coupon = null;
    let userRedemptionCount = 0;
    if (cleanCouponCode) {
      coupon = await this.db.billingCoupon.findUnique({
        where: { code: cleanCouponCode },
      });
      if (coupon) {
        userRedemptionCount = await this.db.billingCouponRedemption.count({
          where: { couponId: coupon.id, userId: params.userId },
        });
      }
    }

    const currentPlanObj =
      plans.find((p) => p.code === (activeSub?.planCode ?? 'FREE')) ?? DEFAULT_PLANS[0];

    const quote = evaluatePricingAndCoupon({
      plan: targetPlan as any,
      cycleMonths: params.cycleMonths,
      activeSub: activeSub as any,
      currentWeekUsedTokens: meter.usedEffectiveTokens,
      currentPlanWeeklyQuota: currentPlanObj.weeklyTokenQuota,
      coupon: coupon as any,
      couponRequestedCode: cleanCouponCode || null,
      userRedemptionCount,
      now,
    });

    if (cleanCouponCode && quote.couponValid) {
      void this.recordFunnelEvent(params.userId, 'COUPON_APPLIED', targetPlan.code).catch(() => {});
    }

    return quote;
  }

  /**
   * Creates an ACID Checkout Order:
   * - Supersedes older PENDING orders of the same user (releasing their coupon reservations).
   * - Atomically reserves coupon quota (`(usedCount + reservedCount) < maxRedemptions`).
   * - If 100% VIP coupon (`finalAmountVnd === 0`), activates subscription immediately without QR!
   * - Otherwise creates VietQR order (PayOS with instant local EMVCo fallback).
   */
  async createCheckoutOrder(params: {
    userId: string;
    planCode: string;
    cycleMonths: number;
    couponCode?: string | null;
    now?: Date;
  }) {
    const now = params.now ?? new Date();
    await this.releaseExpiredCouponReservations(now);

    const plans = await this.listActivePlans(now);
    const targetPlan = plans.find((p) => p.code.toUpperCase() === params.planCode.trim().toUpperCase());
    if (!targetPlan || targetPlan.code === 'FREE') {
      throw new BillingServiceError(400, 'INVALID_PLAN', 'Gói cước không hợp lệ.');
    }

    const cleanCouponCode = (params.couponCode ?? '').trim().toUpperCase();
    let orderCode = generateCrockfordOrderCode('AII');
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const clash = await this.db.billingOrder.findUnique({ where: { orderCode }, select: { id: true } });
      if (!clash) break;
      orderCode = generateCrockfordOrderCode('AII');
    }

    const ttlMs = config.billing.orderTtlMinutes * 60_000;
    const expiresAt = new Date(now.getTime() + ttlMs);

    const txResult = await this.db.$transaction(async (tx) => {
      // 1. Supersede previous PENDING orders for this user & release their held coupon reservations
      const oldPendings = await tx.billingOrder.findMany({
        where: { userId: params.userId, status: 'PENDING' },
      });
      for (const old of oldPendings) {
        await tx.billingOrder.update({
          where: { id: old.id },
          data: { status: 'SUPERSEDED', couponReservationActive: false },
        });
        if (old.couponId && old.couponReservationActive) {
          await tx.$executeRaw`
            UPDATE "billing_coupons"
            SET "reserved_count" = GREATEST(0, "reserved_count" - 1)
            WHERE "id" = ${old.couponId}
          `;
        }
      }

      const activeSub = await tx.userSubscription.findFirst({
        where: { userId: params.userId, status: 'ACTIVE', currentPeriodEnd: { gt: now } },
        orderBy: [{ currentPeriodEnd: 'desc' }, { createdAt: 'desc' }],
      });
      const weekInfo = resolveIctWeekWindow(now);
      const weekRow = await tx.weeklyTokenWindow.findUnique({
        where: { userId_weekKeyIct: { userId: params.userId, weekKeyIct: weekInfo.weekKeyIct } },
      });

      let coupon = null;
      let userRedemptionCount = 0;
      if (cleanCouponCode) {
        coupon = await tx.billingCoupon.findUnique({ where: { code: cleanCouponCode } });
        if (coupon) {
          userRedemptionCount = await tx.billingCouponRedemption.count({
            where: { couponId: coupon.id, userId: params.userId },
          });
        }
      }

      const currentPlanObj =
        plans.find((p) => p.code === (activeSub?.planCode ?? 'FREE')) ?? DEFAULT_PLANS[0];

      const quote = evaluatePricingAndCoupon({
        plan: targetPlan as any,
        cycleMonths: params.cycleMonths,
        activeSub: activeSub as any,
        currentWeekUsedTokens: weekRow?.usedEffectiveTokens ?? 0,
        currentPlanWeeklyQuota: currentPlanObj.weeklyTokenQuota,
        coupon: coupon as any,
        couponRequestedCode: cleanCouponCode || null,
        userRedemptionCount,
        now,
      });

      if (cleanCouponCode && !quote.couponValid) {
        throw new BillingServiceError(
          409,
          quote.couponRejectionCode || 'COUPON_INVALID',
          quote.couponRejectionMessage || 'Mã ưu đãi không hợp lệ.',
        );
      }

      // 2. Atomic Coupon Quota Reservation (Adversarial Case #11: 20 concurrent requests for last 1 slot)
      let reservedCouponId: string | null = null;
      if (coupon && quote.couponValid && quote.couponDiscountVnd > 0) {
        const updatedRows = await tx.$executeRaw`
          UPDATE "billing_coupons"
          SET "reserved_count" = "reserved_count" + 1,
              "updated_at" = CURRENT_TIMESTAMP
          WHERE "id" = ${coupon.id}
            AND "is_active" = TRUE
            AND ("max_redemptions" IS NULL OR ("used_count" + "reserved_count") < "max_redemptions")
        `;
        if (Number(updatedRows) !== 1) {
          throw new BillingServiceError(
            409,
            'COUPON_QUOTA_EXHAUSTED',
            'Lượt cuối cùng của mã ưu đãi vừa được người khác sử dụng.',
          );
        }
        reservedCouponId = coupon.id;
      }

      // 3. Handle 100% Free VIP/Tester Coupon (`finalAmountVnd === 0`) immediately!
      if (quote.isInstantZeroActivation) {
        const paidOrder = await tx.billingOrder.create({
          data: {
            orderCode,
            userId: params.userId,
            planCode: quote.planCode,
            cycleMonths: quote.cycleMonths,
            listAmountVnd: quote.listAmountVnd,
            campaignDiscountVnd: quote.campaignDiscountVnd + quote.cycleDiscountVnd,
            prorationCreditVnd: quote.prorationCreditVnd,
            couponDiscountVnd: quote.couponDiscountVnd,
            finalAmountVnd: 0,
            paidAmountVnd: 0,
            couponId: reservedCouponId,
            couponCodeSnapshot: reservedCouponId ? cleanCouponCode : null,
            couponReservationActive: false,
            status: 'PAID',
            gatewayProvider: 'VIP_COUPON',
            bankBin: '',
            bankName: '',
            bankAccountNumber: '',
            bankAccountName: '',
            emvcoQrPayload: '',
            expiresAt,
            paidAt: now,
          },
        });

        if (reservedCouponId) {
          await tx.$executeRaw`
            UPDATE "billing_coupons"
            SET "reserved_count" = GREATEST(0, "reserved_count" - 1),
                "used_count" = "used_count" + 1
            WHERE "id" = ${reservedCouponId}
          `;
          await tx.billingCouponRedemption.create({
            data: {
              couponId: reservedCouponId,
              userId: params.userId,
              orderId: paidOrder.id,
              discountVnd: quote.couponDiscountVnd,
            },
          });
        }

        const sub = await this.activateSubscriptionInsideTx(tx, {
          userId: params.userId,
          targetPlanCode: quote.planCode,
          targetPlanWeeklyQuota: targetPlan.weeklyTokenQuota,
          cycleMonths: quote.cycleMonths,
          paidAmountVnd: 0,
          sourceOrderId: paidOrder.id,
          now,
        });

        return { order: paidOrder, quote, instantActivated: true, subscription: sub };
      }

      const pendingOrder = await tx.billingOrder.create({
        data: {
          orderCode,
          userId: params.userId,
          planCode: quote.planCode,
          cycleMonths: quote.cycleMonths,
          listAmountVnd: quote.listAmountVnd,
          campaignDiscountVnd: quote.campaignDiscountVnd + quote.cycleDiscountVnd,
          prorationCreditVnd: quote.prorationCreditVnd,
          couponDiscountVnd: quote.couponDiscountVnd,
          finalAmountVnd: quote.finalAmountVnd,
          paidAmountVnd: 0,
          couponId: reservedCouponId,
          couponCodeSnapshot: reservedCouponId ? cleanCouponCode : null,
          couponReservationActive: Boolean(reservedCouponId),
          status: 'PENDING',
          gatewayProvider: 'PAYOS',
          bankBin: '',
          bankName: '',
          bankAccountNumber: '',
          bankAccountName: '',
          emvcoQrPayload: '',
          expiresAt,
        },
      });

      return { order: pendingOrder, quote, instantActivated: false, subscription: null };
    });

    if (txResult.instantActivated) {
      this.invalidateUserMeterCache(params.userId);
      const freshMeter = await this.getTokenMeterSnapshot(params.userId, now);
      void this.recordFunnelEvent(params.userId, 'ORDER_PAID', txResult.order.planCode, txResult.order.orderCode, 0).catch(() => {});
      this.emitEvent(params.userId, txResult.order.orderCode, 'billing:subscription_activated', {
        orderCode: txResult.order.orderCode,
        planCode: txResult.order.planCode,
        status: 'PAID',
        tokenMeter: freshMeter,
      });
      return {
        ...this.serializeOrderForClient(txResult.order),
        quote: txResult.quote,
        tokenMeter: freshMeter,
      };
    }

    // 4. Generate dynamic VietQR payment request via PayOS
    const numericOrderRef = Number(`${Date.now()}`.slice(-9)) * 10 + Math.floor(Math.random() * 9);
    let qrInfo;
    try {
      qrInfo = await this.gatewayManager.createVietQrOrder({
        orderCode: txResult.order.orderCode,
        numericOrderRef,
        amountVnd: txResult.order.finalAmountVnd,
        description: txResult.order.orderCode,
        expiresAt,
      });
    } catch (err) {
      // Roll back the pending order & coupon reservation cleanly when PayOS is unreachable/unconfigured
      await this.db.$transaction(async (tx) => {
        await tx.billingOrder.update({
          where: { id: txResult.order.id },
          data: { status: 'EXPIRED', couponReservationActive: false },
        });
        if (txResult.order.couponId && txResult.order.couponReservationActive) {
          await tx.$executeRaw`
            UPDATE billing_coupons
            SET reserved_count = GREATEST(0, reserved_count - 1), updated_at = NOW()
            WHERE id = ${txResult.order.couponId}
          `;
        }
      });
      const detail = err instanceof PayOsGatewayError ? err.message : (err as Error).message;
      throw new BillingServiceError(
        503,
        'PAYOS_UNAVAILABLE',
        detail || 'Cổng thanh toán PayOS tạm thời gián đoạn. Vui lòng thử lại sau ít phút.',
      );
    }

    const finalizedOrder = await this.db.billingOrder.update({
      where: { id: txResult.order.id },
      data: {
        gatewayProvider: qrInfo.gatewayProvider,
        gatewayPaymentId: qrInfo.gatewayPaymentId,
        bankBin: qrInfo.bankBin,
        bankName: qrInfo.bankName,
        bankAccountNumber: qrInfo.bankAccountNumber,
        bankAccountName: qrInfo.bankAccountName,
        emvcoQrPayload: qrInfo.emvcoQrPayload,
      },
    });

    void this.recordFunnelEvent(params.userId, 'QR_CREATED', finalizedOrder.planCode, finalizedOrder.orderCode).catch(() => {});

    return {
      ...this.serializeOrderForClient(finalizedOrder),
      quote: txResult.quote,
    };
  }

  private async activateSubscriptionInsideTx(
    tx: Prisma.TransactionClient,
    params: {
      userId: string;
      targetPlanCode: string;
      targetPlanWeeklyQuota: number;
      cycleMonths: number;
      paidAmountVnd: number;
      sourceOrderId: string;
      now: Date;
    },
  ) {
    const existingActive = await tx.userSubscription.findFirst({
      where: {
        userId: params.userId,
        status: 'ACTIVE',
        currentPeriodEnd: { gt: params.now },
      },
      orderBy: [{ currentPeriodEnd: 'desc' }, { createdAt: 'desc' }],
    });

    const addedMs = Math.max(1, params.cycleMonths) * 30 * 86_400_000;
    let newPeriodEnd: Date;
    let isUpgradeReset = true;

    if (
      existingActive &&
      existingActive.planCode.toUpperCase() === params.targetPlanCode.toUpperCase()
    ) {
      // Adversarial Case #16: Early Renewal of the SAME tier extends sequentially without losing remaining days!
      const anchorMs = Math.max(params.now.getTime(), existingActive.currentPeriodEnd.getTime());
      newPeriodEnd = new Date(anchorMs + addedMs);
      isUpgradeReset = false;

      const updatedSub = await tx.userSubscription.update({
        where: { id: existingActive.id },
        data: {
          currentPeriodEnd: newPeriodEnd,
          paidAmountVnd: existingActive.paidAmountVnd + params.paidAmountVnd,
          cycleMonths: existingActive.cycleMonths + params.cycleMonths,
          sourceOrderId: params.sourceOrderId,
        },
      });
      return updatedSub;
    }

    // Tier Upgrade (e.g. FREE -> PRO, FREE -> PREMIUM, PRO -> PREMIUM)
    if (existingActive) {
      await tx.userSubscription.update({
        where: { id: existingActive.id },
        data: { status: 'SUPERSEDED' },
      });
    }

    newPeriodEnd = new Date(params.now.getTime() + addedMs);
    const createdSub = await tx.userSubscription.create({
      data: {
        userId: params.userId,
        planCode: params.targetPlanCode.toUpperCase(),
        status: 'ACTIVE',
        cycleMonths: params.cycleMonths,
        paidAmountVnd: params.paidAmountVnd,
        startedAt: params.now,
        currentPeriodEnd: newPeriodEnd,
        sourceOrderId: params.sourceOrderId,
      },
    });

    if (isUpgradeReset) {
      // Reset Weekly Token Meter immediately to 0% on tier upgrade!
      const weekInfo = resolveIctWeekWindow(params.now);
      await tx.weeklyTokenWindow.upsert({
        where: {
          userId_weekKeyIct: {
            userId: params.userId,
            weekKeyIct: weekInfo.weekKeyIct,
          },
        },
        create: {
          userId: params.userId,
          weekKeyIct: weekInfo.weekKeyIct,
          planCodeSnapshot: params.targetPlanCode.toUpperCase(),
          quotaSnapshotTokens: params.targetPlanWeeklyQuota,
          usedEffectiveTokens: 0,
          resetGeneration: 1,
        },
        update: {
          planCodeSnapshot: params.targetPlanCode.toUpperCase(),
          quotaSnapshotTokens: params.targetPlanWeeklyQuota,
          usedEffectiveTokens: 0,
          resetGeneration: { increment: 1 },
        },
      });
    }

    return createdSub;
  }

  /**
   * Core ACID Webhook & Pull Settlement Engine:
   * Defeats Duplicate Storms, Underpayment (generates Delta QR!), Late Revivals (`EXPIRED -> PAID_LATE_REVIVED`),
   * Double-Transfer / Fat-Finger Overpayments (2-Band Surplus Resolution), and Orphan Transfers (`UNMATCHED_ORPHAN`).
   */
  async processVerifiedPaymentEvent(
    payment: NormalizedWebhookPayment,
    now: Date = new Date(),
  ): Promise<{
    processStatus:
      | 'PROCESSED'
      | 'DUPLICATE'
      | 'UNDERPAID_PARTIAL'
      | 'OVERPAID_EXTRA'
      | 'UNMATCHED_ORPHAN';
    orderCode: string | null;
    orderStatus: string | null;
  }> {
    if (payment.amountVnd <= 0) {
      return { processStatus: 'DUPLICATE', orderCode: payment.orderCode, orderStatus: null };
    }

    const plans = await this.listActivePlans(now);

    try {
      const outcome = await this.db.$transaction(async (tx) => {
        // 1. Idempotency Guard Layer 1: Unique (provider, gatewayTxId)
        const existingTx = await tx.paymentWebhookEvent.findUnique({
          where: {
            provider_gatewayTxId: {
              provider: payment.provider,
              gatewayTxId: payment.gatewayTxId,
            },
          },
        });
        if (existingTx) {
          return {
            processStatus: 'DUPLICATE' as const,
            orderCode: existingTx.orderCode,
            orderStatus: null,
            userIdToNotify: null as string | null,
            activated: false,
            updatedOrder: null as any,
          };
        }

        // 2. Match target order by Crockford orderCode (Case #7 & #8)
        const matchedOrder = payment.orderCode
          ? await tx.billingOrder.findUnique({ where: { orderCode: payment.orderCode } })
          : null;

        if (!matchedOrder) {
          await tx.paymentWebhookEvent.create({
            data: {
              provider: payment.provider,
              gatewayTxId: payment.gatewayTxId,
              orderId: null,
              orderCode: payment.orderCode,
              amountVnd: payment.amountVnd,
              rawTransferContent: payment.rawTransferContent,
              rawPayload: payment.rawPayload as Prisma.InputJsonValue,
              processStatus: 'UNMATCHED_ORPHAN',
            },
          });
          return {
            processStatus: 'UNMATCHED_ORPHAN' as const,
            orderCode: payment.orderCode,
            orderStatus: null,
            userIdToNotify: null,
            activated: false,
            updatedOrder: null,
          };
        }

        // Row-level serialize concurrent webhooks for the SAME order
        await tx.$executeRaw`SELECT 1 FROM "billing_orders" WHERE "id" = ${matchedOrder.id} FOR UPDATE`;
        const freshOrder = await tx.billingOrder.findUniqueOrThrow({ where: { id: matchedOrder.id } });
        const targetPlan =
          plans.find((p) => p.code.toUpperCase() === freshOrder.planCode.toUpperCase()) ??
          DEFAULT_PLANS[1];

        const nextPaidAmountVnd = freshOrder.paidAmountVnd + payment.amountVnd;
        const alreadyPaidBefore =
          freshOrder.status === 'PAID' ||
          freshOrder.status === 'PAID_LATE_REVIVED' ||
          freshOrder.status === 'OVERPAID_FLAGGED';

        // Case #6B: Second real-money transfer arriving on an ALREADY PAID order!
        if (alreadyPaidBefore) {
          const surplusInfo = classifyOverpaymentSurplus({
            finalAmountVnd: freshOrder.finalAmountVnd,
            totalPaidAmountVnd: nextPaidAmountVnd,
            referenceCycleVnd: Math.max(10_000, freshOrder.listAmountVnd - freshOrder.campaignDiscountVnd),
            cycleMonths: freshOrder.cycleMonths,
          });

          const updatedOrder = await tx.billingOrder.update({
            where: { id: freshOrder.id },
            data: {
              paidAmountVnd: nextPaidAmountVnd,
              surplusVnd: surplusInfo.surplusVnd,
              surplusBand: surplusInfo.surplusBand,
              surplusStatus:
                surplusInfo.surplusBand === 'HIGH_VALUE_LOCKED'
                  ? 'REFUND_REQUESTED'
                  : 'HOLD_PENDING_CHOICE',
              status: 'OVERPAID_FLAGGED',
            },
          });

          await tx.paymentWebhookEvent.create({
            data: {
              provider: payment.provider,
              gatewayTxId: payment.gatewayTxId,
              orderId: freshOrder.id,
              orderCode: freshOrder.orderCode,
              amountVnd: payment.amountVnd,
              rawTransferContent: payment.rawTransferContent,
              rawPayload: payment.rawPayload as Prisma.InputJsonValue,
              processStatus: 'OVERPAID_EXTRA',
            },
          });

          return {
            processStatus: 'OVERPAID_EXTRA' as const,
            orderCode: freshOrder.orderCode,
            orderStatus: updatedOrder.status,
            userIdToNotify: freshOrder.userId,
            activated: false,
            updatedOrder,
          };
        }

        // Case #5: Underpayment (paid < finalAmountVnd) -> Move to UNDERPAID & build Delta VietQR!
        if (nextPaidAmountVnd < freshOrder.finalAmountVnd) {
          const remainingDeltaVnd = freshOrder.finalAmountVnd - nextPaidAmountVnd;
          const deltaQr =
            freshOrder.bankBin && freshOrder.bankAccountNumber
              ? buildVietQrEmvcoPayload({
                  bankBin: freshOrder.bankBin,
                  accountNumber: freshOrder.bankAccountNumber,
                  amountVnd: remainingDeltaVnd,
                  transferContent: freshOrder.orderCode,
                })
              : freshOrder.emvcoQrPayload;

          const updatedOrder = await tx.billingOrder.update({
            where: { id: freshOrder.id },
            data: {
              paidAmountVnd: nextPaidAmountVnd,
              status: 'UNDERPAID',
              deltaEmvcoQrPayload: deltaQr,
            },
          });

          await tx.paymentWebhookEvent.create({
            data: {
              provider: payment.provider,
              gatewayTxId: payment.gatewayTxId,
              orderId: freshOrder.id,
              orderCode: freshOrder.orderCode,
              amountVnd: payment.amountVnd,
              rawTransferContent: payment.rawTransferContent,
              rawPayload: payment.rawPayload as Prisma.InputJsonValue,
              processStatus: 'UNDERPAID_PARTIAL',
            },
          });

          return {
            processStatus: 'UNDERPAID_PARTIAL' as const,
            orderCode: freshOrder.orderCode,
            orderStatus: updatedOrder.status,
            userIdToNotify: freshOrder.userId,
            activated: false,
            updatedOrder,
          };
        }

        // Payment reaches or exceeds finalAmountVnd!
        // Covers PENDING -> PAID, UNDERPAID -> PAID, EXPIRED -> PAID_LATE_REVIVED (Case #3), SUPERSEDED -> PAID_LATE_REVIVED (Case #9),
        // AND single-transfer Overpayment (e.g. fat-finger 990,000d instead of 99,000d -> Case #6)!
        const wasLateOrSuperseded =
          freshOrder.status === 'EXPIRED' || freshOrder.status === 'SUPERSEDED';

        const surplusInfo = classifyOverpaymentSurplus({
          finalAmountVnd: freshOrder.finalAmountVnd,
          totalPaidAmountVnd: nextPaidAmountVnd,
          referenceCycleVnd: Math.max(10_000, freshOrder.listAmountVnd - freshOrder.campaignDiscountVnd),
          cycleMonths: freshOrder.cycleMonths,
        });

        const nextStatus =
          surplusInfo.surplusVnd > 0
            ? 'OVERPAID_FLAGGED'
            : wasLateOrSuperseded
              ? 'PAID_LATE_REVIVED'
              : 'PAID';

        // Finalize coupon redemption if order had a coupon
        if (freshOrder.couponId) {
          if (freshOrder.couponReservationActive) {
            await tx.$executeRaw`
              UPDATE "billing_coupons"
              SET "reserved_count" = GREATEST(0, "reserved_count" - 1),
                  "used_count" = "used_count" + 1
              WHERE "id" = ${freshOrder.couponId}
            `;
          } else {
            await tx.$executeRaw`
              UPDATE "billing_coupons"
              SET "used_count" = "used_count" + 1
              WHERE "id" = ${freshOrder.couponId}
            `;
          }

          const existingRedemption = await tx.billingCouponRedemption.findUnique({
            where: { orderId: freshOrder.id },
          });
          if (!existingRedemption) {
            await tx.billingCouponRedemption.create({
              data: {
                couponId: freshOrder.couponId,
                userId: freshOrder.userId,
                orderId: freshOrder.id,
                discountVnd: freshOrder.couponDiscountVnd,
              },
            });
          }
        }

        const updatedOrder = await tx.billingOrder.update({
          where: { id: freshOrder.id },
          data: {
            paidAmountVnd: nextPaidAmountVnd,
            surplusVnd: surplusInfo.surplusVnd,
            surplusBand: surplusInfo.surplusBand,
            surplusStatus:
              surplusInfo.surplusVnd === 0
                ? 'NONE'
                : surplusInfo.surplusBand === 'HIGH_VALUE_LOCKED'
                  ? 'REFUND_REQUESTED'
                  : 'HOLD_PENDING_CHOICE',
            couponReservationActive: false,
            deltaEmvcoQrPayload: null,
            status: nextStatus,
            paidAt: now,
          },
        });

        await this.activateSubscriptionInsideTx(tx, {
          userId: freshOrder.userId,
          targetPlanCode: freshOrder.planCode,
          targetPlanWeeklyQuota: targetPlan.weeklyTokenQuota,
          cycleMonths: freshOrder.cycleMonths,
          paidAmountVnd: freshOrder.finalAmountVnd,
          sourceOrderId: freshOrder.id,
          now,
        });

        await tx.paymentWebhookEvent.create({
          data: {
            provider: payment.provider,
            gatewayTxId: payment.gatewayTxId,
            orderId: freshOrder.id,
            orderCode: freshOrder.orderCode,
            amountVnd: payment.amountVnd,
            rawTransferContent: payment.rawTransferContent,
            rawPayload: payment.rawPayload as Prisma.InputJsonValue,
            processStatus: 'PROCESSED',
          },
        });

        return {
          processStatus: 'PROCESSED' as const,
          orderCode: freshOrder.orderCode,
          orderStatus: updatedOrder.status,
          userIdToNotify: freshOrder.userId,
          activated: true,
          updatedOrder,
        };
      });

      if (outcome.userIdToNotify && outcome.updatedOrder) {
        this.invalidateUserMeterCache(outcome.userIdToNotify);
        const freshMeter = await this.getTokenMeterSnapshot(outcome.userIdToNotify, now);
        const serialized = this.serializeOrderForClient(outcome.updatedOrder);

        if (outcome.activated) {
          const latencyMs = Math.max(
            0,
            now.getTime() - new Date(outcome.updatedOrder.createdAt).getTime(),
          );
          void this.recordFunnelEvent(
            outcome.userIdToNotify,
            'ORDER_PAID',
            outcome.updatedOrder.planCode,
            outcome.updatedOrder.orderCode,
            latencyMs,
          ).catch(() => {});

          this.emitEvent(
            outcome.userIdToNotify,
            outcome.updatedOrder.orderCode,
            'billing:subscription_activated',
            {
              order: serialized,
              tokenMeter: freshMeter,
            },
          );
          notificationsService.notifyAsync({
            userId: outcome.userIdToNotify,
            category: 'BILLING',
            type: 'BILLING_ACTIVATED',
            title: `Kích hoạt gói ${outcome.updatedOrder.planCode} thành công`,
            body: `Đơn ${outcome.updatedOrder.orderCode} (${outcome.updatedOrder.cycleMonths} tháng) đã thanh toán và mở toàn bộ hạn mức tuần mới.`,
            link: '/billing',
            dedupeKey: `billing_activated:${outcome.updatedOrder.orderCode}`,
          });
          if (outcome.orderStatus === 'OVERPAID_FLAGGED' && (outcome.updatedOrder.surplusVnd ?? 0) > 0) {
            const surplusVnd = outcome.updatedOrder.surplusVnd;
            notificationsService.notifyAsync({
              userId: outcome.userIdToNotify,
              category: 'BILLING',
              type: 'BILLING_OVERPAID',
              title: `Đơn ${outcome.updatedOrder.orderCode} có khoản chuyển dư ${surplusVnd.toLocaleString('vi-VN')} ₫`,
              body: 'Gói đã kích hoạt. Bạn có thể vào Gói & Hạn mức để quy đổi tiền dư sang ngày sử dụng hoặc yêu cầu hoàn tiền.',
              link: '/billing',
              dedupeKey: `billing_overpaid:${outcome.updatedOrder.orderCode}:${surplusVnd}`,
            });
          }
        } else {
          this.emitEvent(
            outcome.userIdToNotify,
            outcome.updatedOrder.orderCode,
            'billing:order_updated',
            {
              order: serialized,
              tokenMeter: freshMeter,
            },
          );
          if (outcome.processStatus === 'UNDERPAID_PARTIAL') {
            const deltaVnd = Math.max(
              0,
              outcome.updatedOrder.finalAmountVnd - outcome.updatedOrder.paidAmountVnd,
            );
            notificationsService.notifyAsync({
              userId: outcome.userIdToNotify,
              category: 'BILLING',
              type: 'BILLING_UNDERPAID',
              title: `Đơn ${outcome.updatedOrder.orderCode} chuyển thiếu ${deltaVnd.toLocaleString('vi-VN')} ₫`,
              body: `Hệ thống đã ghi nhận ${outcome.updatedOrder.paidAmountVnd.toLocaleString('vi-VN')} ₫. Vui lòng quét mã QR bù chênh lệch tại Gói & Hạn mức để kích hoạt ngay.`,
              link: '/billing',
              dedupeKey: `billing_underpaid:${outcome.updatedOrder.orderCode}:${outcome.updatedOrder.paidAmountVnd}`,
            });
          } else if (outcome.processStatus === 'OVERPAID_EXTRA' || outcome.orderStatus === 'OVERPAID_FLAGGED') {
            const surplusVnd = Math.max(0, outcome.updatedOrder.surplusVnd ?? 0);
            notificationsService.notifyAsync({
              userId: outcome.userIdToNotify,
              category: 'BILLING',
              type: 'BILLING_OVERPAID',
              title: `Phát hiện khoản chuyển dư ${surplusVnd.toLocaleString('vi-VN')} ₫ (Đơn ${outcome.updatedOrder.orderCode})`,
              body: 'Vào trang Gói & Hạn mức để quy đổi khoản tiền dư sang ngày sử dụng hoặc gửi thông tin nhận hoàn tiền.',
              link: '/billing',
              dedupeKey: `billing_overpaid:${outcome.updatedOrder.orderCode}:${surplusVnd}`,
            });
          }
        }
      }

      return {
        processStatus: outcome.processStatus,
        orderCode: outcome.orderCode,
        orderStatus: outcome.orderStatus,
      };
    } catch (err) {
      // Handle race where two identical gatewayTxId webhooks hit INSERT simultaneously (P2002 unique constraint)
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        return { processStatus: 'DUPLICATE', orderCode: payment.orderCode, orderStatus: null };
      }
      throw err;
    }
  }

  /**
   * Customer-triggered or Mobile-Wakeup Order Status Check + Active Gateway Pull (Case #1 & #2)
   */
  async getOrderStatusWithOptionalActivePull(params: {
    userId: string;
    orderCode: string;
    activePull: boolean;
    now?: Date;
  }) {
    const now = params.now ?? new Date();
    let order = await this.db.billingOrder.findFirst({
      where: { orderCode: params.orderCode.trim().toUpperCase(), userId: params.userId },
    });
    if (!order) {
      throw new BillingServiceError(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn thanh toán.');
    }

    const canPull =
      params.activePull &&
      (order.status === 'PENDING' || order.status === 'UNDERPAID' || order.status === 'EXPIRED');

    if (canPull) {
      const lastPull = this.lastActivePullByOrder.get(order.orderCode) ?? 0;
      if (now.getTime() - lastPull >= 4500) {
        this.lastActivePullByOrder.set(order.orderCode, now.getTime());
        const pulled = await this.gatewayManager.pullTransactionForOrder({
          orderCode: order.orderCode,
          gatewayPaymentId: order.gatewayPaymentId,
        });
        if (pulled.foundPaid) {
          const txs =
            pulled.transactions && pulled.transactions.length > 0
              ? pulled.transactions
              : pulled.gatewayTxId && pulled.amountVnd
                ? [
                    {
                      gatewayTxId: pulled.gatewayTxId,
                      amountVnd: pulled.amountVnd,
                      rawTransferContent: pulled.rawTransferContent ?? order.orderCode,
                    },
                  ]
                : [];
          for (const txItem of txs) {
            await this.processVerifiedPaymentEvent(
              {
                provider: 'PAYOS',
                gatewayTxId: txItem.gatewayTxId,
                orderCode: order.orderCode,
                amountVnd: txItem.amountVnd,
                rawTransferContent: txItem.rawTransferContent,
                rawPayload: pulled.rawPayload ?? { source: 'active_pull' },
              },
              now,
            );
          }
          order = await this.db.billingOrder.findUniqueOrThrow({ where: { id: order.id } });
        }
      }
    }

    const tokenMeter = await this.getTokenMeterSnapshot(params.userId, now);
    return {
      order: this.serializeOrderForClient(order),
      tokenMeter,
    };
  }

  /**
   * Customer Self-Service Surplus Resolution (Spec v2.1 Case #6):
   * - `EXTEND_DAYS`: Allowed strictly when `surplusBand === 'SELF_SERVICE_EXTEND'`, adds `+proRataExtendDays` to active subscription.
   * - `REQUEST_REFUND`: Allowed for BOTH Band A and Band B, stores bank recipient info for Admin `Alt+9` Step-Up refund.
   */
  async resolveCustomerSurplus(params: {
    userId: string;
    orderCode: string;
    action: 'EXTEND_DAYS' | 'REQUEST_REFUND';
    refundBankName?: string;
    refundAccountNumber?: string;
    refundAccountHolder?: string;
    now?: Date;
  }) {
    const now = params.now ?? new Date();
    const order = await this.db.billingOrder.findFirst({
      where: { orderCode: params.orderCode.trim().toUpperCase(), userId: params.userId },
    });
    if (!order || order.surplusVnd <= 0) {
      throw new BillingServiceError(404, 'NO_SURPLUS_AVAILABLE', 'Đơn hàng không có khoản tiền dư chờ xử lý.');
    }
    if (order.surplusStatus === 'EXTENDED_DAYS' || order.surplusStatus === 'REFUNDED') {
      throw new BillingServiceError(409, 'SURPLUS_ALREADY_RESOLVED', 'Khoản tiền dư này đã được xử lý trước đó.');
    }

    if (params.action === 'EXTEND_DAYS') {
      if (order.surplusBand === 'HIGH_VALUE_LOCKED') {
        throw new BillingServiceError(
          403,
          'HIGH_VALUE_SURPLUS_LOCKED',
          'Khoản tiền thừa lớn hơn 2 lần giá gói đã được khóa bảo vệ an toàn. Vui lòng chọn nhận hoàn tiền về tài khoản ngân hàng.',
        );
      }

      const surplusInfo = classifyOverpaymentSurplus({
        finalAmountVnd: order.finalAmountVnd,
        totalPaidAmountVnd: order.paidAmountVnd,
        referenceCycleVnd: Math.max(10_000, order.listAmountVnd - order.campaignDiscountVnd),
        cycleMonths: order.cycleMonths,
      });

      const updatedSub = await this.db.$transaction(async (tx) => {
        const sub = await tx.userSubscription.findFirst({
          where: { userId: params.userId, status: 'ACTIVE' },
          orderBy: { currentPeriodEnd: 'desc' },
        });
        if (!sub) {
          throw new BillingServiceError(409, 'NO_ACTIVE_SUBSCRIPTION', 'Không tìm thấy gói đang hoạt động để cộng ngày.');
        }

        const anchorMs = Math.max(now.getTime(), sub.currentPeriodEnd.getTime());
        const nextEnd = new Date(anchorMs + surplusInfo.proRataExtendDays * 86_400_000);

        await tx.billingOrder.update({
          where: { id: order.id },
          data: { surplusStatus: 'EXTENDED_DAYS' },
        });

        return tx.userSubscription.update({
          where: { id: sub.id },
          data: {
            currentPeriodEnd: nextEnd,
            paidAmountVnd: sub.paidAmountVnd + order.surplusVnd,
          },
        });
      });

      this.invalidateUserMeterCache(params.userId);
      notificationsService.notifyAsync({
        userId: params.userId,
        category: 'BILLING',
        type: 'BILLING_SURPLUS_EXTENDED',
        title: `Đã quy đổi khoản dư thành +${surplusInfo.proRataExtendDays} ngày sử dụng`,
        body: `Khoản chuyển dư ${order.surplusVnd.toLocaleString('vi-VN')} ₫ ở đơn ${order.orderCode} đã được cộng thẳng vào chu kỳ gói hiện tại.`,
        link: '/billing',
        dedupeKey: `billing_surplus_ext:${order.orderCode}`,
      });
      return {
        surplusStatus: 'EXTENDED_DAYS',
        addedDays: surplusInfo.proRataExtendDays,
        newPeriodEndIso: updatedSub.currentPeriodEnd.toISOString(),
      };
    }

    // REQUEST_REFUND
    if (!params.refundBankName?.trim() || !params.refundAccountNumber?.trim() || !params.refundAccountHolder?.trim()) {
      throw new BillingServiceError(
        400,
        'MISSING_REFUND_BANK_INFO',
        'Vui lòng điền đầy đủ Ngân hàng, Số tài khoản và Tên chủ tài khoản nhận hoàn tiền.',
      );
    }

    await this.db.billingOrder.update({
      where: { id: order.id },
      data: {
        surplusStatus: 'REFUND_REQUESTED',
        refundBankInfo: {
          bankName: params.refundBankName.trim(),
          accountNumber: params.refundAccountNumber.trim(),
          accountHolder: params.refundAccountHolder.trim().toUpperCase(),
          requestedAtIso: now.toISOString(),
        } as Prisma.InputJsonValue,
      },
    });

    notificationsService.notifyAsync({
      userId: params.userId,
      category: 'BILLING',
      type: 'BILLING_REFUND_REQUESTED',
      title: `Đã tiếp nhận yêu cầu hoàn trả ${order.surplusVnd.toLocaleString('vi-VN')} ₫`,
      body: `Yêu cầu hoàn tiền dư đơn ${order.orderCode} về ${params.refundBankName.trim()} đã được ghi nhận và chuyển bộ phận kế toán đối soát.`,
      link: '/billing',
      dedupeKey: `billing_refund_req:${order.orderCode}`,
    });

    return {
      surplusStatus: 'REFUND_REQUESTED',
      addedDays: 0,
      newPeriodEndIso: null,
    };
  }

  async listUserOrders(userId: string, limit = 20) {
    const rows = await this.db.billingOrder.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(50, Math.max(1, limit)),
    });
    return rows.map((r) => this.serializeOrderForClient(r));
  }

  private serializeOrderForClient(order: Record<string, any>) {
    const remainingDeltaVnd = Math.max(0, order.finalAmountVnd - order.paidAmountVnd);
    const surplusInfo = classifyOverpaymentSurplus({
      finalAmountVnd: order.finalAmountVnd,
      totalPaidAmountVnd: order.paidAmountVnd,
      referenceCycleVnd: Math.max(10_000, order.listAmountVnd - order.campaignDiscountVnd),
      cycleMonths: order.cycleMonths,
    });

    return {
      id: order.id,
      orderCode: order.orderCode,
      planCode: order.planCode,
      cycleMonths: order.cycleMonths,
      listAmountVnd: order.listAmountVnd,
      campaignDiscountVnd: order.campaignDiscountVnd,
      prorationCreditVnd: order.prorationCreditVnd,
      couponDiscountVnd: order.couponDiscountVnd,
      couponCodeSnapshot: order.couponCodeSnapshot,
      finalAmountVnd: order.finalAmountVnd,
      paidAmountVnd: order.paidAmountVnd,
      remainingDeltaVnd,
      surplusVnd: order.surplusVnd,
      surplusBand: order.surplusBand,
      surplusStatus: order.surplusStatus,
      proRataExtendDays: surplusInfo.proRataExtendDays,
      status: order.status,
      gatewayProvider: order.gatewayProvider,
      bankBin: order.bankBin,
      bankName: order.bankName,
      bankAccountNumber: order.bankAccountNumber,
      bankAccountName: order.bankAccountName,
      emvcoQrPayload:
        order.status === 'UNDERPAID' && order.deltaEmvcoQrPayload
          ? order.deltaEmvcoQrPayload
          : order.emvcoQrPayload,
      isDeltaQr: order.status === 'UNDERPAID' && Boolean(order.deltaEmvcoQrPayload),
      expiresAtIso: new Date(order.expiresAt).toISOString(),
      paidAtIso: order.paidAt ? new Date(order.paidAt).toISOString() : null,
      createdAtIso: new Date(order.createdAt).toISOString(),
    };
  }

  async releaseExpiredCouponReservations(now: Date = new Date()): Promise<number> {
    const expiredPendings = await this.db.billingOrder.findMany({
      where: {
        status: 'PENDING',
        expiresAt: { lte: now },
      },
      take: 100,
    });
    if (expiredPendings.length === 0) return 0;

    let released = 0;
    for (const ord of expiredPendings) {
      await this.db.$transaction(async (tx) => {
        const updated = await tx.billingOrder.updateMany({
          where: { id: ord.id, status: 'PENDING' },
          data: { status: 'EXPIRED', couponReservationActive: false },
        });
        if (updated.count === 1 && ord.couponId && ord.couponReservationActive) {
          await tx.$executeRaw`
            UPDATE "billing_coupons"
            SET "reserved_count" = GREATEST(0, "reserved_count" - 1)
            WHERE "id" = ${ord.couponId}
          `;
          released += 1;
        }
      });
    }
    return released;
  }

  async sweepExpiredOrdersAndSubscriptions(now: Date = new Date()): Promise<void> {
    await this.releaseExpiredCouponReservations(now);
    await this.db.userSubscription.updateMany({
      where: { status: 'ACTIVE', currentPeriodEnd: { lte: now } },
      data: { status: 'EXPIRED' },
    });
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // ADMIN REVENUE, UNIT ECONOMICS, LIVE PLAN STUDIO, COUPON STUDIO & RECONCILE
  // ═══════════════════════════════════════════════════════════════════════════

  async getAdminRevenueDashboard(params: {
    days?: number;
    planFilter?: string;
    usdVndRate?: number;
    now?: Date;
  }) {
    const now = params.now ?? new Date();
    await this.ensureSeedPlans();
    const windowDays = Math.max(1, Math.min(params.days ?? 30, 180));
    const fxRate =
      params.usdVndRate && params.usdVndRate >= 20_000 && params.usdVndRate <= 40_000
        ? Math.round(params.usdVndRate)
        : this.customUsdVndRate;
    this.customUsdVndRate = fxRate;

    const since = new Date(now.getTime() - windowDays * 86_400_000);
    const prevSince = new Date(since.getTime() - windowDays * 86_400_000);
    const weekInfo = resolveIctWeekWindow(now);

    const [
      plans,
      coupons,
      paidOrdersInWindow,
      paidOrdersPrevWindow,
      recentOrders,
      orphanWebhooks,
      activeSubs,
      expiredSubsInWindow,
      totalUsersCount,
      usageRows,
      weekWindows,
      funnelRows,
    ] = await Promise.all([
      this.db.billingPlan.findMany({ orderBy: { sortOrder: 'asc' } }),
      this.db.billingCoupon.findMany({ orderBy: { createdAt: 'desc' } }),
      this.db.billingOrder.findMany({
        where: {
          status: { in: ['PAID', 'PAID_LATE_REVIVED', 'OVERPAID_FLAGGED', 'REFUNDED'] },
          paidAt: { gte: since },
          ...(params.planFilter && params.planFilter !== 'ALL'
            ? { planCode: params.planFilter.toUpperCase() }
            : {}),
        },
        include: { user: { select: { id: true, email: true, displayName: true } } },
        orderBy: { paidAt: 'desc' },
      }),
      this.db.billingOrder.findMany({
        where: {
          status: { in: ['PAID', 'PAID_LATE_REVIVED', 'OVERPAID_FLAGGED'] },
          paidAt: { gte: prevSince, lt: since },
        },
        select: { finalAmountVnd: true },
      }),
      this.db.billingOrder.findMany({
        include: { user: { select: { id: true, email: true, displayName: true } } },
        orderBy: { createdAt: 'desc' },
        take: 80,
      }),
      this.db.paymentWebhookEvent.findMany({
        where: { processStatus: { in: ['UNMATCHED_ORPHAN', 'UNDERPAID_PARTIAL', 'OVERPAID_EXTRA'] } },
        orderBy: { receivedAt: 'desc' },
        take: 40,
      }),
      this.db.userSubscription.findMany({
        where: { status: 'ACTIVE', currentPeriodEnd: { gt: now } },
        include: { user: { select: { id: true, email: true, displayName: true, role: true } } },
      }),
      this.db.userSubscription.count({
        where: { status: 'EXPIRED', currentPeriodEnd: { gte: since, lte: now } },
      }),
      this.db.user.count({ where: { role: 'USER' } }),
      this.db.aiUsageLedger.findMany({
        where: { createdAt: { gte: since } },
        select: {
          userId: true,
          estimatedCostUsd: true,
          effectiveTokens: true,
          promptTokens: true,
          cachedTokens: true,
          completionTokens: true,
          reasoningTokens: true,
          isBillableToUser: true,
          wasteReason: true,
          createdAt: true,
        },
      }),
      this.db.weeklyTokenWindow.findMany({
        where: { weekKeyIct: weekInfo.weekKeyIct },
      }),
      this.db.billingFunnelEvent.findMany({
        where: { createdAt: { gte: since } },
        select: { stage: true, userId: true, unlockLatencyMs: true },
      }),
    ]);

    // 1. Net Collected Revenue, Refunds, Promo Burn
    let grossCollectedVnd = 0;
    let refundedVnd = 0;
    let campaignSubsidyVnd = 0;
    let couponSubsidyVnd = 0;
    let couponDrivenNetRevenueVnd = 0;
    let newSubRevenueVnd = 0;
    let upgradeRevenueVnd = 0;

    for (const o of paidOrdersInWindow) {
      if (o.status === 'REFUNDED') {
        refundedVnd += o.paidAmountVnd;
        continue;
      }
      const netOrderRecognized =
        o.surplusStatus === 'EXTENDED_DAYS' ? o.paidAmountVnd : o.finalAmountVnd;
      grossCollectedVnd += netOrderRecognized;
      campaignSubsidyVnd += o.campaignDiscountVnd;
      couponSubsidyVnd += o.couponDiscountVnd;
      if (o.couponDiscountVnd > 0) {
        couponDrivenNetRevenueVnd += netOrderRecognized;
      }
      if (o.prorationCreditVnd > 0) {
        upgradeRevenueVnd += netOrderRecognized;
      } else {
        newSubRevenueVnd += netOrderRecognized;
      }
    }

    const prevNetRevenueVnd = paidOrdersPrevWindow.reduce((s, r) => s + r.finalAmountVnd, 0);
    const revenueGrowthPct =
      prevNetRevenueVnd > 0
        ? Math.round(((grossCollectedVnd - prevNetRevenueVnd) / prevNetRevenueVnd) * 1000) / 10
        : grossCollectedVnd > 0
          ? 100
          : 0;

    // 2. AI COGS (Paid vs Free vs Wasted Failed Streams)
    const activeSubByUser = new Map<string, (typeof activeSubs)[number]>();
    for (const s of activeSubs) {
      activeSubByUser.set(s.userId, s);
    }

    let totalAiCostUsd = 0;
    let paidUsersAiCostUsd = 0;
    let freeUsersAiCostUsd = 0;
    let wastedAiCostUsd = 0;
    const aiCostUsdByUser = new Map<string, number>();
    const aiCostVndByDay = new Map<string, number>();

    for (const u of usageRows) {
      const costUsd = Number(u.estimatedCostUsd ?? 0);
      totalAiCostUsd += costUsd;
      if (!u.isBillableToUser) {
        wastedAiCostUsd += costUsd;
      }
      if (u.userId) {
        aiCostUsdByUser.set(u.userId, (aiCostUsdByUser.get(u.userId) ?? 0) + costUsd);
        if (activeSubByUser.has(u.userId)) {
          paidUsersAiCostUsd += costUsd;
        } else {
          freeUsersAiCostUsd += costUsd;
        }
      } else {
        freeUsersAiCostUsd += costUsd;
      }

      const dayKey = new Date(u.createdAt.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
      aiCostVndByDay.set(dayKey, (aiCostVndByDay.get(dayKey) ?? 0) + costUsd * fxRate);
    }

    const totalAiCostVnd = Math.round(totalAiCostUsd * fxRate);
    const paidUsersAiCostVnd = Math.round(paidUsersAiCostUsd * fxRate);
    const freeUsersAiCostVnd = Math.round(freeUsersAiCostUsd * fxRate);
    const wastedAiCostVnd = Math.round(wastedAiCostUsd * fxRate);
    const wasteRatioPct =
      totalAiCostUsd > 0 ? Math.round((wastedAiCostUsd / totalAiCostUsd) * 1000) / 10 : 0;

    const grossProfitVnd = grossCollectedVnd - totalAiCostVnd;
    const grossMarginPct =
      grossCollectedVnd > 0
        ? Math.round((grossProfitVnd / grossCollectedVnd) * 1000) / 10
        : 0;

    // 3. MRR, ARR & MRR Waterfall
    let mrrVnd = 0;
    let proSubscribers = 0;
    let premiumSubscribers = 0;
    for (const s of activeSubs) {
      const monthlyNormalized = Math.round(s.paidAmountVnd / Math.max(1, s.cycleMonths));
      mrrVnd += monthlyNormalized;
      if (s.planCode.toUpperCase() === 'PREMIUM') premiumSubscribers += 1;
      else if (s.planCode.toUpperCase() === 'PRO') proSubscribers += 1;
    }
    const paidSubscribersCount = proSubscribers + premiumSubscribers;
    const arrVnd = mrrVnd * 12;
    const freeToPaidConversionPct =
      totalUsersCount > 0
        ? Math.round((paidSubscribersCount / totalUsersCount) * 1000) / 10
        : 0;
    const churnDenom = paidSubscribersCount + expiredSubsInWindow;
    const churnRatePct =
      churnDenom > 0 ? Math.round((expiredSubsInWindow / churnDenom) * 1000) / 10 : 0;

    // 4. Daily Time-Series (Single-axis VND bars + aligned single-axis Margin % series per DataViz Law)
    const revenueVndByDay = new Map<string, number>();
    for (const o of paidOrdersInWindow) {
      if (o.status === 'REFUNDED' || !o.paidAt) continue;
      const dayKey = new Date(o.paidAt.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
      revenueVndByDay.set(dayKey, (revenueVndByDay.get(dayKey) ?? 0) + o.finalAmountVnd);
    }

    const dailySeries: Array<{
      date: string;
      netRevenueVnd: number;
      aiCogsVnd: number;
      grossProfitVnd: number;
      grossMarginPct: number | null;
    }> = [];
    for (let i = Math.min(windowDays, 30) - 1; i >= 0; i -= 1) {
      const d = new Date(now.getTime() - i * 86_400_000 + 7 * 3_600_000);
      const dayKey = d.toISOString().slice(0, 10);
      const rev = Math.round(revenueVndByDay.get(dayKey) ?? 0);
      const cogs = Math.round(aiCostVndByDay.get(dayKey) ?? 0);
      const profit = rev - cogs;
      dailySeries.push({
        date: dayKey,
        netRevenueVnd: rev,
        aiCogsVnd: cogs,
        grossProfitVnd: profit,
        grossMarginPct: rev > 0 ? Math.round((profit / rev) * 1000) / 10 : null,
      });
    }

    // 5. Subscriber Unit Economics Matrix ("Whale & Margin Radar")
    const weekWindowByUser = new Map(weekWindows.map((w) => [w.userId, w]));
    const planQuotaMap = new Map(plans.map((p) => [p.code.toUpperCase(), p.weeklyTokenQuota]));

    const subscriberEconomics = activeSubs
      .map((s) => {
        const cogsVnd = Math.round((aiCostUsdByUser.get(s.userId) ?? 0) * fxRate);
        const monthlyRevVnd = Math.round(s.paidAmountVnd / Math.max(1, s.cycleMonths));
        const netMarginVnd = monthlyRevVnd - cogsVnd;
        const marginPct =
          monthlyRevVnd > 0 ? Math.round((netMarginVnd / monthlyRevVnd) * 1000) / 10 : 100;
        const wk = weekWindowByUser.get(s.userId);
        const quota = planQuotaMap.get(s.planCode.toUpperCase()) ?? 2_200_000;
        const weekUsedPct = computeTokenMeterPct(wk?.usedEffectiveTokens ?? 0, quota);

        return {
          userId: s.userId,
          displayName: s.user.displayName || maskEmail(s.user.email),
          emailMask: maskEmail(s.user.email),
          planCode: s.planCode,
          cycleMonths: s.cycleMonths,
          monthlyRevenueVnd: monthlyRevVnd,
          aiCogsVnd: cogsVnd,
          netProfitVnd: netMarginVnd,
          marginPct,
          lowMarginAlert: monthlyRevVnd > 0 && marginPct < 30,
          weekUsedPct,
          weekUsedTokens: wk?.usedEffectiveTokens ?? 0,
          weekQuotaTokens: quota,
          periodEndIso: s.currentPeriodEnd.toISOString(),
        };
      })
      .sort((a, b) => a.marginPct - b.marginPct);

    // 6. Paywall Funnel & P50/P95 Unlock Latency SLA
    const stageCounts: Record<string, number> = {
      METER_80: 0,
      METER_100: 0,
      MODAL_OPENED: 0,
      COUPON_APPLIED: 0,
      QR_CREATED: 0,
      ORDER_PAID: 0,
    };
    const unlockLatenciesMs: number[] = [];
    for (const f of funnelRows) {
      stageCounts[f.stage] = (stageCounts[f.stage] ?? 0) + 1;
      if (f.stage === 'ORDER_PAID' && typeof f.unlockLatencyMs === 'number' && f.unlockLatencyMs > 0) {
        unlockLatenciesMs.push(f.unlockLatencyMs);
      }
    }
    unlockLatenciesMs.sort((a, b) => a - b);
    const p50UnlockSeconds =
      unlockLatenciesMs.length > 0
        ? Math.round((unlockLatenciesMs[Math.floor(unlockLatenciesMs.length * 0.5)]! / 1000) * 10) / 10
        : null;
    const p95UnlockSeconds =
      unlockLatenciesMs.length > 0
        ? Math.round((unlockLatenciesMs[Math.floor(unlockLatenciesMs.length * 0.95)]! / 1000) * 10) / 10
        : null;

    const attentionOrdersCount = recentOrders.filter(
      (o) =>
        o.status === 'UNDERPAID' ||
        (o.status === 'OVERPAID_FLAGGED' && o.surplusStatus !== 'EXTENDED_DAYS'),
    ).length;

    const churnedMrrEstimateVnd = expiredSubsInWindow * 99_000;
    const newMrrInWindowVnd = Math.round(newSubRevenueVnd);
    const expansionMrrVnd = Math.round(upgradeRevenueVnd);
    const openingMrrVnd = Math.max(0, mrrVnd - newMrrInWindowVnd - expansionMrrVnd + churnedMrrEstimateVnd);

    return {
      windowDays,
      usdVndRate: fxRate,
      kpis: {
        netCollectedRevenueVnd: grossCollectedVnd,
        refundedVnd,
        revenueGrowthPct,
        newSubRevenueVnd,
        upgradeRevenueVnd,
        totalAiCostUsd: Number(totalAiCostUsd.toFixed(4)),
        totalAiCostVnd,
        paidUsersAiCostVnd,
        freeUsersAiCostVnd,
        grossProfitVnd,
        grossMarginPct,
        mrrVnd,
        arrVnd,
        paidSubscribersCount,
        proSubscribers,
        premiumSubscribers,
        totalUsersCount,
        freeToPaidConversionPct,
        churnRatePct,
        promoBurnTotalVnd: campaignSubsidyVnd + couponSubsidyVnd,
        campaignSubsidyVnd,
        couponSubsidyVnd,
        couponDrivenNetRevenueVnd,
        attentionItemsCount: attentionOrdersCount + orphanWebhooks.filter((w) => w.processStatus === 'UNMATCHED_ORPHAN').length,
        wastedAiCostVnd,
        wasteRatioPct,
      },
      mrrWaterfall: {
        openingMrrVnd,
        newMrrVnd: newMrrInWindowVnd,
        expansionMrrVnd,
        churnedMrrVnd: churnedMrrEstimateVnd,
        closingMrrVnd: mrrVnd,
      },
      dailySeries,
      subscriberEconomics,
      funnel: {
        stages: [
          { key: 'METER_80', label: 'Chạm 80% hạn mức tuần', count: stageCounts.METER_80 ?? 0 },
          { key: 'METER_100', label: 'Chạm 100% hạn mức tuần', count: stageCounts.METER_100 ?? 0 },
          { key: 'MODAL_OPENED', label: 'Mở bảng nâng cấp', count: stageCounts.MODAL_OPENED ?? 0 },
          { key: 'QR_CREATED', label: 'Sinh mã VietQR', count: stageCounts.QR_CREATED ?? 0 },
          { key: 'ORDER_PAID', label: 'Thanh toán thành công', count: stageCounts.ORDER_PAID ?? 0 },
        ],
        p50UnlockSeconds,
        p95UnlockSeconds,
      },
      plans: plans.map((p) => ({
        code: p.code,
        displayName: p.displayName,
        tagline: p.tagline,
        badgeLabel: p.badgeLabel,
        listPriceVnd: p.listPriceVnd,
        salePriceVnd: p.salePriceVnd,
        campaignLabel: p.campaignLabel,
        campaignEndsAtIso: p.campaignEndsAt ? p.campaignEndsAt.toISOString() : null,
        campaignActiveNow: isPlanCampaignActive(p as any, now),
        ctaThemeOverride: p.ctaThemeOverride,
        weeklyTokenQuota: p.weeklyTokenQuota,
        cycleDiscounts: {
          '1': parseCycleDiscountPct(p.cycleDiscountsJson, 1),
          '3': parseCycleDiscountPct(p.cycleDiscountsJson, 3),
          '12': parseCycleDiscountPct(p.cycleDiscountsJson, 12),
        },
        worstCaseMonthlyCogsVnd: Math.round((p.weeklyTokenQuota * 4.33 / 1_000_000) * 0.155 * fxRate),
        updatedAtIso: p.updatedAt.toISOString(),
      })),
      coupons: coupons.map((c) => ({
        id: c.id,
        code: c.code,
        description: c.description,
        discountType: c.discountType,
        discountValue: c.discountValue,
        maxDiscountVnd: c.maxDiscountVnd,
        applicablePlans: c.applicablePlans,
        applicableCycles: c.applicableCycles,
        maxRedemptions: c.maxRedemptions,
        usedCount: c.usedCount,
        reservedCount: c.reservedCount,
        maxPerUser: c.maxPerUser,
        allowStackWithCampaign: c.allowStackWithCampaign,
        startsAtIso: c.startsAt.toISOString(),
        expiresAtIso: c.expiresAt ? c.expiresAt.toISOString() : null,
        isActive: c.isActive,
      })),
      recentOrders: recentOrders.map((o) => ({
        ...this.serializeOrderForClient(o),
        userId: o.userId,
        userDisplayName: o.user.displayName || maskEmail(o.user.email),
        userEmailMask: maskEmail(o.user.email),
        refundBankInfo: o.refundBankInfo,
      })),
      orphanWebhooks: orphanWebhooks.map((w) => ({
        id: w.id,
        provider: w.provider,
        gatewayTxId: w.gatewayTxId,
        orderCode: w.orderCode,
        amountVnd: w.amountVnd,
        rawTransferContent: w.rawTransferContent,
        processStatus: w.processStatus,
        receivedAtIso: w.receivedAt.toISOString(),
      })),
    };
  }

  async adminUpdatePlan(input: {
    code: string;
    displayName?: string;
    tagline?: string;
    badgeLabel?: string | null;
    listPriceVnd?: number;
    salePriceVnd?: number | null;
    campaignLabel?: string | null;
    campaignEndsAtIso?: string | null;
    ctaThemeOverride?: string | null;
    weeklyTokenQuota?: number;
    cycleDiscounts?: { '1'?: number; '3'?: number; '12'?: number };
  }) {
    await this.ensureSeedPlans();
    const code = input.code.trim().toUpperCase();
    const before = await this.db.billingPlan.findUnique({ where: { code } });
    if (!before) {
      throw new BillingServiceError(404, 'PLAN_NOT_FOUND', `Plan ${code} does not exist`);
    }

    const nextCycleJson = input.cycleDiscounts
      ? {
          '1': Math.max(0, Math.min(80, Math.round(input.cycleDiscounts['1'] ?? 0))),
          '3': Math.max(0, Math.min(80, Math.round(input.cycleDiscounts['3'] ?? 10))),
          '12': Math.max(0, Math.min(80, Math.round(input.cycleDiscounts['12'] ?? 20))),
        }
      : undefined;

    const after = await this.db.billingPlan.update({
      where: { code },
      data: {
        ...(input.displayName !== undefined ? { displayName: input.displayName.trim() } : {}),
        ...(input.tagline !== undefined ? { tagline: input.tagline.trim() } : {}),
        ...(input.badgeLabel !== undefined ? { badgeLabel: input.badgeLabel?.trim() || null } : {}),
        ...(input.listPriceVnd !== undefined && code !== 'FREE'
          ? { listPriceVnd: Math.max(0, Math.round(input.listPriceVnd)) }
          : {}),
        ...(input.salePriceVnd !== undefined
          ? {
              salePriceVnd:
                input.salePriceVnd === null || code === 'FREE'
                  ? null
                  : Math.max(0, Math.round(input.salePriceVnd)),
            }
          : {}),
        ...(input.campaignLabel !== undefined
          ? { campaignLabel: input.campaignLabel?.trim() || null }
          : {}),
        ...(input.campaignEndsAtIso !== undefined
          ? { campaignEndsAt: input.campaignEndsAtIso ? new Date(input.campaignEndsAtIso) : null }
          : {}),
        ...(input.ctaThemeOverride !== undefined
          ? { ctaThemeOverride: input.ctaThemeOverride?.trim() || null }
          : {}),
        ...(input.weeklyTokenQuota !== undefined
          ? { weeklyTokenQuota: Math.max(10_000, Math.round(input.weeklyTokenQuota)) }
          : {}),
        ...(nextCycleJson ? { cycleDiscountsJson: nextCycleJson as Prisma.InputJsonValue } : {}),
      },
    });

    this.invalidateCatalogCache();
    return { before, after };
  }

  async adminUpsertCoupon(input: {
    id?: string;
    code: string;
    description?: string;
    discountType: 'PERCENTAGE' | 'FIXED_VND';
    discountValue: number;
    maxDiscountVnd?: number | null;
    applicablePlans?: string[];
    applicableCycles?: number[];
    maxRedemptions?: number | null;
    maxPerUser?: number;
    allowStackWithCampaign?: boolean;
    startsAtIso?: string;
    expiresAtIso?: string | null;
    isActive?: boolean;
  }) {
    const cleanCode = input.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (cleanCode.length < 3) {
      throw new BillingServiceError(400, 'INVALID_COUPON_CODE', 'Mã giảm giá phải từ 3 ký tự trở lên.');
    }

    const discountValue =
      input.discountType === 'PERCENTAGE'
        ? Math.max(1, Math.min(100, Math.round(input.discountValue)))
        : Math.max(1000, Math.round(input.discountValue));

    const dataPayload = {
      code: cleanCode,
      description: (input.description ?? '').trim().slice(0, 200),
      discountType: input.discountType,
      discountValue,
      maxDiscountVnd:
        input.maxDiscountVnd !== null && input.maxDiscountVnd !== undefined && input.maxDiscountVnd > 0
          ? Math.round(input.maxDiscountVnd)
          : null,
      applicablePlans: (input.applicablePlans ?? ['PRO', 'PREMIUM']).map((p) => p.toUpperCase()),
      applicableCycles: input.applicableCycles ?? [1, 3, 12],
      maxRedemptions:
        input.maxRedemptions !== null && input.maxRedemptions !== undefined && input.maxRedemptions > 0
          ? Math.round(input.maxRedemptions)
          : null,
      maxPerUser: Math.max(1, Math.round(input.maxPerUser ?? 1)),
      allowStackWithCampaign: Boolean(input.allowStackWithCampaign),
      startsAt: input.startsAtIso ? new Date(input.startsAtIso) : new Date(),
      expiresAt: input.expiresAtIso ? new Date(input.expiresAtIso) : null,
      isActive: input.isActive ?? true,
    };

    if (input.id) {
      const before = await this.db.billingCoupon.findUnique({ where: { id: input.id } });
      if (!before) {
        throw new BillingServiceError(404, 'COUPON_NOT_FOUND', 'Không tìm thấy mã giảm giá.');
      }
      const after = await this.db.billingCoupon.update({
        where: { id: input.id },
        data: dataPayload,
      });
      return { before, after };
    }

    const existing = await this.db.billingCoupon.findUnique({ where: { code: cleanCode } });
    if (existing) {
      const after = await this.db.billingCoupon.update({
        where: { id: existing.id },
        data: dataPayload,
      });
      return { before: existing, after };
    }

    const created = await this.db.billingCoupon.create({ data: dataPayload });
    return { before: null, after: created };
  }

  /**
   * Step-Up Sudo Protected Admin Reconciliation Actions:
   * - `MANUAL_SETTLE_ORDER`: Force-settles a PENDING/UNDERPAID/EXPIRED order (or binds an UNMATCHED_ORPHAN webhook).
   * - `MARK_SURPLUS_REFUNDED`: Marks an overpaid surplus as refunded to customer bank.
   * - `FULL_ORDER_REFUND`: Refunds the entire order and revokes its active subscription.
   * - `RESET_USER_WEEKLY_METER`: Resets a user's current weekly token meter to 0%.
   */
  async adminExecuteReconciliation(params: {
    action: 'MANUAL_SETTLE_ORDER' | 'MARK_SURPLUS_REFUNDED' | 'FULL_ORDER_REFUND' | 'RESET_USER_WEEKLY_METER';
    orderCode?: string;
    orphanWebhookId?: string;
    targetUserId?: string;
    now?: Date;
  }) {
    const now = params.now ?? new Date();
    const plans = await this.listActivePlans(now);

    if (params.action === 'RESET_USER_WEEKLY_METER') {
      if (!params.targetUserId) {
        throw new BillingServiceError(400, 'MISSING_USER_ID', 'Cần targetUserId để reset đồng hồ hạn mức.');
      }
      const targetSub = await this.resolveActiveSubscriptionForUser(params.targetUserId, now);
      const targetPlanCode = targetSub?.planCode?.toUpperCase() || 'FREE';
      const targetPlan =
        plans.find((p) => p.code.toUpperCase() === targetPlanCode) ??
        plans.find((p) => p.code === 'FREE') ??
        DEFAULT_PLANS[0];
      const windowInfo = resolvePlanTokenWindow(targetPlan.code, targetPlan.weeklyTokenQuota, now);
      const periodWord = windowInfo.resetPeriod === 'MONTHLY' ? 'tháng' : 'tuần';

      const before = await this.db.weeklyTokenWindow.findUnique({
        where: { userId_weekKeyIct: { userId: params.targetUserId, weekKeyIct: windowInfo.windowKeyIct } },
      });
      const after = await this.db.weeklyTokenWindow.upsert({
        where: { userId_weekKeyIct: { userId: params.targetUserId, weekKeyIct: windowInfo.windowKeyIct } },
        create: {
          userId: params.targetUserId,
          weekKeyIct: windowInfo.windowKeyIct,
          planCodeSnapshot: targetPlan.code,
          quotaSnapshotTokens: windowInfo.periodQuotaTokens,
          usedEffectiveTokens: 0,
          resetGeneration: 1,
        },
        update: {
          planCodeSnapshot: targetPlan.code,
          quotaSnapshotTokens: windowInfo.periodQuotaTokens,
          usedEffectiveTokens: 0,
          resetGeneration: { increment: 1 },
        },
      });
      this.invalidateUserMeterCache(params.targetUserId);
      notificationsService.notifyAsync({
        userId: params.targetUserId,
        category: 'BILLING',
        type: 'BILLING_QUOTA_RESET',
        title: `Hạn mức AI ${periodWord} của bạn vừa được làm mới về 0%`,
        body: `Quản trị viên đã đặt lại đồng hồ token ${periodWord} này. Bạn có thể tiếp tục phân tích doanh nghiệp ngay.`,
        link: '/billing',
        dedupeKey: `billing_meter_reset:${windowInfo.windowKeyIct}:${after.resetGeneration}`,
      });
      return { before, after };
    }

    if (!params.orderCode) {
      throw new BillingServiceError(400, 'MISSING_ORDER_CODE', 'Cần mã đơn hàng orderCode.');
    }

    const order = await this.db.billingOrder.findUnique({
      where: { orderCode: params.orderCode.trim().toUpperCase() },
    });
    if (!order) {
      throw new BillingServiceError(404, 'ORDER_NOT_FOUND', 'Không tìm thấy đơn hàng.');
    }

    if (params.action === 'MANUAL_SETTLE_ORDER') {
      const targetPlan =
        plans.find((p) => p.code.toUpperCase() === order.planCode.toUpperCase()) ?? DEFAULT_PLANS[1];

      const after = await this.db.$transaction(async (tx) => {
        if (params.orphanWebhookId) {
          await tx.paymentWebhookEvent.update({
            where: { id: params.orphanWebhookId },
            data: {
              orderId: order.id,
              orderCode: order.orderCode,
              processStatus: 'MANUALLY_MATCHED',
            },
          });
        }
        const updated = await tx.billingOrder.update({
          where: { id: order.id },
          data: {
            status: 'PAID',
            paidAmountVnd: Math.max(order.paidAmountVnd, order.finalAmountVnd),
            deltaEmvcoQrPayload: null,
            paidAt: order.paidAt ?? now,
          },
        });
        await this.activateSubscriptionInsideTx(tx, {
          userId: order.userId,
          targetPlanCode: order.planCode,
          targetPlanWeeklyQuota: targetPlan.weeklyTokenQuota,
          cycleMonths: order.cycleMonths,
          paidAmountVnd: order.finalAmountVnd,
          sourceOrderId: order.id,
          now,
        });
        return updated;
      });

      this.invalidateUserMeterCache(order.userId);
      const freshMeter = await this.getTokenMeterSnapshot(order.userId, now);
      this.emitEvent(order.userId, order.orderCode, 'billing:subscription_activated', {
        order: this.serializeOrderForClient(after),
        tokenMeter: freshMeter,
      });
      notificationsService.notifyAsync({
        userId: order.userId,
        category: 'BILLING',
        type: 'BILLING_ACTIVATED',
        title: `Gói ${order.planCode} đã được kích hoạt (Đơn ${order.orderCode})`,
        body: `Đơn hàng ${order.orderCode} (${order.cycleMonths} tháng) đã hoàn tất đối soát và mở khóa toàn bộ quyền lợi gói ${order.planCode}.`,
        link: '/billing',
        dedupeKey: `billing_manual_settle:${order.orderCode}`,
      });
      return { before: order, after };
    }

    if (params.action === 'MARK_SURPLUS_REFUNDED') {
      const after = await this.db.billingOrder.update({
        where: { id: order.id },
        data: {
          surplusStatus: 'REFUNDED',
          status: 'PAID',
        },
      });
      notificationsService.notifyAsync({
        userId: order.userId,
        category: 'BILLING',
        type: 'BILLING_SURPLUS_REFUNDED',
        title: `Đã hoàn tiền dư ${order.surplusVnd.toLocaleString('vi-VN')} ₫ (Đơn ${order.orderCode})`,
        body: `Khoản chuyển dư ở đơn ${order.orderCode} đã được kế toán AIInvest chuyển hoàn về tài khoản ngân hàng của bạn.`,
        link: '/billing',
        dedupeKey: `billing_surplus_refunded:${order.orderCode}`,
      });
      return { before: order, after };
    }

    // FULL_ORDER_REFUND
    const after = await this.db.$transaction(async (tx) => {
      await tx.userSubscription.updateMany({
        where: { sourceOrderId: order.id, status: 'ACTIVE' },
        data: { status: 'REFUNDED' },
      });
      return tx.billingOrder.update({
        where: { id: order.id },
        data: {
          status: 'REFUNDED',
          surplusStatus: order.surplusVnd > 0 ? 'REFUNDED' : order.surplusStatus,
        },
      });
    });
    this.invalidateUserMeterCache(order.userId);
    notificationsService.notifyAsync({
      userId: order.userId,
      category: 'BILLING',
      type: 'BILLING_ORDER_REFUNDED',
      title: `Đơn hàng ${order.orderCode} đã được hoàn tiền`,
      body: `Hệ thống đã hoàn tất xử lý hoàn tiền cho đơn ${order.orderCode} và điều chỉnh trạng thái gói tương ứng.`,
      link: '/billing',
      dedupeKey: `billing_order_refunded:${order.orderCode}`,
    });
    return { before: order, after };
  }
}

export const billingService = new BillingService();
