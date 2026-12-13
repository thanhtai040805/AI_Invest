/**
 * F1: News Triage Service (prompt community.triage@1).
 * Scores untriaged CANDIDATE articles using the shared Xkiro gateway, applies
 * post-LLM code guards (valid tickers, wire materiality cap), and persists
 * results back into knowledge_documents so both Community and AI agents benefit.
 */

import prisma from '../../config/database';
import { config } from '../../config';
import { redisService } from '../../services/redis.service';
import {
  xkiroCommunityLlmService,
  type XkiroCommunityLlmService,
} from '../../services/xkiroCommunityLlm.service';
import { classifyIngest } from './ingestGate';
import { stripScrapedNewsNoise } from './ai/untrusted';
import {
  communityTriagePromptV1,
  type CommunityTriageOutput,
} from './ai/prompts/triage.v1';
import { communityTokenBudget, type CommunityTokenBudget } from './ai/tokenBudget';

export interface TriagedArticleRecord {
  docId: number;
  symbol: string;
  title: string;
  output: CommunityTriageOutput;
  triageOverridden: boolean;
  providerSlot: string;
  model: string;
  tokensUsed: number;
}

export interface TriageBatchSummary {
  mode: string;
  scanned: number;
  succeeded: number;
  failed: number;
  skippedBudget: boolean;
  overriddenCount: number;
  tokensUsed: number;
  records: TriagedArticleRecord[];
}

function materialityToScore(level: 'HIGH' | 'MEDIUM' | 'LOW'): number {
  if (level === 'HIGH') return 1.0;
  if (level === 'MEDIUM') return 0.6;
  return 0.2;
}

function directionToImpact(direction: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL', magnitude: number): number {
  const scaled = Math.min(5, Math.max(1, magnitude)) / 5;
  if (direction === 'POSITIVE') return Number(scaled.toFixed(2));
  if (direction === 'NEGATIVE') return Number((-scaled).toFixed(2));
  return 0;
}

/**
 * Pure post-LLM guard: restricts affected_tickers to known listed stocks and
 * prevents administrative WIRE filings from ever receiving HIGH materiality.
 */
export function applyPostTriageGuards(
  title: string,
  rawOutput: CommunityTriageOutput,
  validTickers: Set<string>,
): { output: CommunityTriageOutput; overridden: boolean } {
  const decision = classifyIngest(title);
  const filteredTickers = Array.from(
    new Set(
      (rawOutput.affected_tickers || [])
        .map((t) => t.trim().toUpperCase())
        .filter((t) => validTickers.has(t)),
    ),
  ).slice(0, 5);

  let materiality = rawOutput.materiality;
  let magnitude = rawOutput.magnitude;
  let overridden = false;

  if (decision.tier === 'WIRE' && materiality === 'HIGH') {
    materiality = 'MEDIUM';
    magnitude = Math.min(magnitude, 3);
    overridden = true;
  }

  return {
    output: {
      ...rawOutput,
      materiality,
      magnitude,
      affected_tickers: filteredTickers,
    },
    overridden,
  };
}

export async function runNewsTriageBatch(
  options: {
    limit?: number;
    maxAgeDays?: number;
    forceRun?: boolean;
    llmService?: XkiroCommunityLlmService;
    tokenBudget?: CommunityTokenBudget;
  } = {},
): Promise<TriageBatchSummary> {
  const mode = config.communityDesk.triageMode;
  if (!options.forceRun && mode === 'off') {
    return {
      mode,
      scanned: 0,
      succeeded: 0,
      failed: 0,
      skippedBudget: false,
      overriddenCount: 0,
      tokensUsed: 0,
      records: [],
    };
  }

  const limit = Math.min(Math.max(options.limit ?? 10, 1), 40);
  const maxAgeDays = options.maxAgeDays ?? 5;
  const cutoff = new Date(Date.now() - maxAgeDays * 24 * 60 * 60 * 1000);
  const llm = options.llmService ?? xkiroCommunityLlmService;
  const budget = options.tokenBudget ?? communityTokenBudget;

  const [rawCandidates, stocks] = await Promise.all([
    prisma.knowledge_documents.findMany({
      where: {
        doc_type: { in: ['news', 'analyst_report'] },
        triaged_at: null,
        published_date: { gte: cutoff },
        OR: [{ community_tier: 'CANDIDATE' }, { community_tier: null }],
      },
      orderBy: [{ published_date: 'desc' }, { id: 'desc' }],
      take: limit * 3,
      select: {
        id: true,
        symbol: true,
        title: true,
        source: true,
        published_date: true,
        article_content: true,
        ai_summary: true,
        community_tier: true,
      },
    }),
    prisma.stock.findMany({
      select: { symbol: true, industry: true },
    }),
  ]);

  const validTickers = new Set(stocks.map((s) => s.symbol.toUpperCase()));
  const industryBySymbol = new Map(stocks.map((s) => [s.symbol.toUpperCase(), s.industry]));

  // Backfill community_tier on legacy rows and filter strictly to CANDIDATE items
  const SHADOW_TRIAGE_TTL_SEC = 7 * 24 * 60 * 60;
  const isShadowOnly = mode === 'shadow' && !options.forceRun;
  const toTriage: typeof rawCandidates = [];
  for (const row of rawCandidates) {
    const decision = classifyIngest(row.title);
    if (!row.community_tier) {
      await prisma.knowledge_documents
        .update({
          where: { id: row.id },
          data: { community_tier: decision.tier },
        })
        .catch(() => {});
    }
    if (decision.tier !== 'CANDIDATE') continue;
    if (isShadowOnly && redisService.isConnected()) {
      const alreadyShadowed = await redisService
        .getClient()
        .get(`community:triage:shadow:${row.id}`)
        .catch(() => null);
      if (alreadyShadowed) continue;
    }
    toTriage.push(row);
    if (toTriage.length >= limit) break;
  }

  const records: TriagedArticleRecord[] = [];
  let succeeded = 0;
  let failed = 0;
  let skippedBudget = false;
  let overriddenCount = 0;
  let tokensUsed = 0;

  for (const doc of toTriage) {
    const cleanBody = stripScrapedNewsNoise(doc.article_content || doc.ai_summary || '', doc.title);
    const symbol = (doc.symbol || 'GENERAL').trim().toUpperCase();
    const userPrompt = communityTriagePromptV1.buildUser({
      symbol,
      industry: industryBySymbol.get(symbol) ?? null,
      source: doc.source || 'cafef',
      publishedDate: doc.published_date ? doc.published_date.toISOString().slice(0, 10) : 'không rõ',
      title: doc.title,
      body: cleanBody || doc.title,
    });

    const llmRes = await llm.completeJson({
      route: communityTriagePromptV1.route,
      budgetPurpose: 'triage',
      system: communityTriagePromptV1.system,
      user: userPrompt,
      schema: communityTriagePromptV1.schema,
      maxTokens: communityTriagePromptV1.maxTokens,
      temperature: communityTriagePromptV1.temperature,
      ticker: symbol,
    });

    if (!llmRes.ok) {
      if (llmRes.reason === 'BUDGET_EXHAUSTED') {
        skippedBudget = true;
        break;
      }
      failed += 1;
      continue;
    }

    const { output, overridden } = applyPostTriageGuards(doc.title, llmRes.data, validTickers);
    if (overridden) {
      overriddenCount += 1;
      await budget.recordCounter('triage', 'ok', 'triage_override');
    }

    const docTokens = llmRes.usage.promptTokens + llmRes.usage.completionTokens;
    tokensUsed += docTokens;

    if (mode !== 'shadow' || options.forceRun) {
      await prisma.knowledge_documents
        .update({
          where: { id: doc.id },
          data: {
            community_tier: 'CANDIDATE',
            materiality: output.materiality,
            materiality_score: materialityToScore(output.materiality),
            magnitude: output.magnitude,
            direction: output.direction,
            investment_impact: directionToImpact(output.direction, output.magnitude),
            surprise_score: output.surprise_score,
            evidence_strength: output.evidence_strength,
            business_horizon: output.business_horizon,
            event_type: output.primary_event,
            affected_entities: {
              tickers: output.affected_tickers,
              scope: output.scope,
              discussability: output.discussability,
              retail_relevance: output.retail_relevance,
              why: output.why,
              promptVersion: communityTriagePromptV1.promptTag,
            } as unknown as object,
            ...(doc.ai_summary ? {} : { ai_summary: output.why }),
            triaged_at: new Date(),
          },
        })
        .catch((err) => {
          console.warn(
            `[CommunityDesk] Failed to persist triage for doc=${doc.id}:`,
            err instanceof Error ? err.message : err,
          );
        });
    } else if (redisService.isConnected()) {
      await redisService
        .getClient()
        .set(
          `community:triage:shadow:${doc.id}`,
          JSON.stringify({ docId: doc.id, symbol, output, triagedAt: new Date().toISOString() }),
          'EX',
          SHADOW_TRIAGE_TTL_SEC,
        )
        .catch(() => {});
    }

    succeeded += 1;
    records.push({
      docId: doc.id,
      symbol,
      title: doc.title,
      output,
      triageOverridden: overridden,
      providerSlot: llmRes.providerSlot,
      model: llmRes.model,
      tokensUsed: docTokens,
    });
  }

  console.log(
    `[CommunityDesk] triage mode=${mode} scanned=${toTriage.length} ok=${succeeded} fail=${failed} overrides=${overriddenCount} tokens=${tokensUsed} budgetStopped=${skippedBudget}`,
  );

  return {
    mode,
    scanned: toTriage.length,
    succeeded,
    failed,
    skippedBudget,
    overriddenCount,
    tokensUsed,
    records,
  };
}
