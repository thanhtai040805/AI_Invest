import { Prisma, PrismaClient } from '@prisma/client';
import prisma from '../../config/database';
import { maskEmail } from './admin.crypto';

interface ModelRateCard {
  promptPerMillionUsd: number;
  cachedPerMillionUsd: number;
  completionPerMillionUsd: number;
}

const MODEL_PRICING: Record<string, ModelRateCard> = {
  'deepseek-ai/deepseek-v4-flash': {
    promptPerMillionUsd: 0.14,
    cachedPerMillionUsd: 0.028,
    completionPerMillionUsd: 0.28,
  },
  'deepseek-ai/deepseek-v4-flash-0731': {
    promptPerMillionUsd: 0.14,
    cachedPerMillionUsd: 0.028,
    completionPerMillionUsd: 0.28,
  },
  'qwen/qwen3-embedding-0.6b': {
    promptPerMillionUsd: 0.02,
    cachedPerMillionUsd: 0.02,
    completionPerMillionUsd: 0,
  },
  'qwen/qwen3-reranker-0.6b': {
    promptPerMillionUsd: 0.03,
    cachedPerMillionUsd: 0.03,
    completionPerMillionUsd: 0,
  },
  'kev-4b': {
    promptPerMillionUsd: 0.04,
    cachedPerMillionUsd: 0.01,
    completionPerMillionUsd: 0.06,
  },
};

const MINERU_COST_PER_PAGE_USD = 0.0015;

export function estimateAiCostUsd(params: {
  model: string;
  promptTokens: number;
  cachedTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  ocrPages?: number;
}): number {
  const key = params.model.trim().toLowerCase();
  const card = MODEL_PRICING[key] ?? MODEL_PRICING['deepseek-ai/deepseek-v4-flash-0731'];
  const cached = Math.max(0, Math.min(params.promptTokens, params.cachedTokens ?? 0));
  const uncachedPrompt = Math.max(0, params.promptTokens - cached);
  const totalCompletion = Math.max(0, (params.completionTokens ?? 0) + (params.reasoningTokens ?? 0));
  const ocrCost = Math.max(0, params.ocrPages ?? 0) * MINERU_COST_PER_PAGE_USD;

  const llmCost =
    (uncachedPrompt / 1_000_000) * card.promptPerMillionUsd +
    (cached / 1_000_000) * card.cachedPerMillionUsd +
    (totalCompletion / 1_000_000) * card.completionPerMillionUsd;

  return Number((llmCost + ocrCost).toFixed(6));
}

export class AdminFinOpsService {
  private readonly db: PrismaClient;

  constructor(dbClient: PrismaClient = prisma) {
    this.db = dbClient;
  }

  async checkUserDailyQuota(
    userId: string,
    systemDailyBudgetUsd = 75,
  ): Promise<{
    allowed: boolean;
    reasonCode?: 'USER_SUSPENDED' | 'USER_DAILY_TOKEN_QUOTA_EXCEEDED' | 'SYSTEM_FINOPS_CIRCUIT_OPEN';
    usedTokensToday: number;
    quotaTokens: number;
    systemSpentTodayUsd: number;
  }> {
    const startOfUtcDay = new Date();
    startOfUtcDay.setUTCHours(0, 0, 0, 0);

    const [user, userAgg, sysAgg] = await Promise.all([
      this.db.user.findUnique({
        where: { id: userId },
        select: { status: true, aiDailyTokenQuota: true },
      }),
      this.db.aiUsageLedger.aggregate({
        where: { userId, createdAt: { gte: startOfUtcDay } },
        _sum: {
          promptTokens: true,
          completionTokens: true,
          reasoningTokens: true,
        },
      }),
      this.db.aiUsageLedger.aggregate({
        where: { createdAt: { gte: startOfUtcDay } },
        _sum: { estimatedCostUsd: true },
      }),
    ]);

    if (user && user.status !== 'ACTIVE') {
      return {
        allowed: false,
        reasonCode: 'USER_SUSPENDED',
        usedTokensToday: 0,
        quotaTokens: user.aiDailyTokenQuota,
        systemSpentTodayUsd: 0,
      };
    }

    const quotaTokens = user?.aiDailyTokenQuota ?? 250_000;
    const usedTokensToday =
      (userAgg._sum.promptTokens ?? 0) +
      (userAgg._sum.completionTokens ?? 0) +
      (userAgg._sum.reasoningTokens ?? 0);
    const systemSpentTodayUsd = Number(sysAgg._sum.estimatedCostUsd ?? 0);

    if (systemSpentTodayUsd >= systemDailyBudgetUsd) {
      return {
        allowed: false,
        reasonCode: 'SYSTEM_FINOPS_CIRCUIT_OPEN',
        usedTokensToday,
        quotaTokens,
        systemSpentTodayUsd,
      };
    }

    if (usedTokensToday >= quotaTokens) {
      return {
        allowed: false,
        reasonCode: 'USER_DAILY_TOKEN_QUOTA_EXCEEDED',
        usedTokensToday,
        quotaTokens,
        systemSpentTodayUsd,
      };
    }

    return {
      allowed: true,
      usedTokensToday,
      quotaTokens,
      systemSpentTodayUsd,
    };
  }

  async recordUsageFromResearchMetadata(params: {
    userId: string;
    sessionId: string;
    messageId: string;
    ticker: string | null;
    chatMode: string;
    latencyMs: number;
    metadata: Record<string, unknown>;
  }): Promise<void> {
    const tel =
      params.metadata.telemetry &&
      typeof params.metadata.telemetry === 'object' &&
      !Array.isArray(params.metadata.telemetry)
        ? (params.metadata.telemetry as Record<string, unknown>)
        : {};

    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0);

    const promptTokens = num(tel.prompt_tokens ?? tel.input_tokens ?? params.metadata.prompt_tokens);
    const cachedTokens = num(tel.cached_tokens ?? tel.prompt_cache_hit_tokens ?? 0);
    const completionTokens = num(tel.completion_tokens ?? tel.output_tokens ?? params.metadata.completion_tokens);
    const reasoningTokens = num(params.metadata.reasoning_tokens ?? tel.reasoning_tokens ?? 0);
    const model =
      typeof tel.llm_model === 'string' && tel.llm_model.trim()
        ? tel.llm_model.trim()
        : 'deepseek-ai/DeepSeek-V4-Flash-0731';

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

    await this.db.aiUsageLedger.create({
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
        latencyMs: Math.max(0, Math.floor(params.latencyMs)),
        estimatedCostUsd: new Prisma.Decimal(costUsd),
      },
    });
  }

  async getFinOpsSummary(days = 7, dailyBudgetUsd = 75) {
    const windowDays = Math.max(1, Math.min(days, 90));
    const since = new Date(Date.now() - windowDays * 24 * 3_600_000);
    const startOfToday = new Date();
    startOfToday.setUTCHours(0, 0, 0, 0);

    const rows = await this.db.aiUsageLedger.findMany({
      where: { createdAt: { gte: since } },
      include: {
        user: { select: { email: true, role: true, aiDailyTokenQuota: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    let totalPrompt = 0;
    let totalCached = 0;
    let totalCompletion = 0;
    let totalReasoning = 0;
    let totalOcrPages = 0;
    let totalCostUsd = 0;
    let todayCostUsd = 0;

    const byModel = new Map<string, { model: string; costUsd: number; tokens: number; calls: number }>();
    const byDay = new Map<string, { date: string; costUsd: number; tokens: number; cachedTokens: number }>();
    const byUser = new Map<
      string,
      { userId: string; emailMask: string; role: string; tokens: number; costUsd: number; quota: number }
    >();

    for (const r of rows) {
      const cost = Number(r.estimatedCostUsd);
      const tokens = r.promptTokens + r.completionTokens + r.reasoningTokens;
      totalPrompt += r.promptTokens;
      totalCached += r.cachedTokens;
      totalCompletion += r.completionTokens;
      totalReasoning += r.reasoningTokens;
      totalOcrPages += r.ocrPages;
      totalCostUsd += cost;
      if (r.createdAt >= startOfToday) {
        todayCostUsd += cost;
      }

      const m = byModel.get(r.model) ?? { model: r.model, costUsd: 0, tokens: 0, calls: 0 };
      m.costUsd += cost;
      m.tokens += tokens;
      m.calls += 1;
      byModel.set(r.model, m);

      const dayKey = r.createdAt.toISOString().slice(0, 10);
      const d = byDay.get(dayKey) ?? { date: dayKey, costUsd: 0, tokens: 0, cachedTokens: 0 };
      d.costUsd += cost;
      d.tokens += tokens;
      d.cachedTokens += r.cachedTokens;
      byDay.set(dayKey, d);

      if (r.userId) {
        const u = byUser.get(r.userId) ?? {
          userId: r.userId,
          emailMask: r.user?.email ? maskEmail(r.user.email) : 'deleted***@user',
          role: r.user?.role ?? 'USER',
          tokens: 0,
          costUsd: 0,
          quota: r.user?.aiDailyTokenQuota ?? 250_000,
        };
        u.tokens += tokens;
        u.costUsd += cost;
        byUser.set(r.userId, u);
      }
    }

    const cacheHitRatioPct =
      totalPrompt > 0 ? Number(((totalCached / totalPrompt) * 100).toFixed(1)) : 0;

    const modelBreakdown = Array.from(byModel.values())
      .sort((a, b) => b.costUsd - a.costUsd)
      .map((item) => ({
        model: item.model,
        costUsd: Number(item.costUsd.toFixed(4)),
        sharePct: totalCostUsd > 0 ? Number(((item.costUsd / totalCostUsd) * 100).toFixed(1)) : 0,
        tokens: item.tokens,
        calls: item.calls,
      }));

    const dailySeries = Array.from(byDay.values())
      .sort((a, b) => (a.date < b.date ? -1 : 1))
      .map((d) => ({
        date: d.date,
        costUsd: Number(d.costUsd.toFixed(4)),
        tokens: d.tokens,
        cachedTokens: d.cachedTokens,
      }));

    const topConsumers = Array.from(byUser.values())
      .sort((a, b) => b.tokens - a.tokens)
      .slice(0, 15)
      .map((u) => ({
        ...u,
        costUsd: Number(u.costUsd.toFixed(4)),
      }));

    return {
      windowDays,
      dailyBudgetUsd,
      todayCostUsd: Number(todayCostUsd.toFixed(4)),
      budgetUtilizationPct:
        dailyBudgetUsd > 0 ? Number(((todayCostUsd / dailyBudgetUsd) * 100).toFixed(1)) : 0,
      totalCostUsd: Number(totalCostUsd.toFixed(4)),
      totalPromptTokens: totalPrompt,
      totalCachedTokens: totalCached,
      totalCompletionTokens: totalCompletion,
      totalReasoningTokens: totalReasoning,
      totalOcrPages,
      cacheHitRatioPct,
      totalCalls: rows.length,
      modelBreakdown,
      dailySeries,
      topConsumers,
    };
  }
}

export const adminFinOpsService = new AdminFinOpsService();
