/**
 * F3: 5-Stage AI Post Writer (Analyst JSON -> Writer -> 0-token Verifier -> Optional Critic).
 * Enforces strict fail-closed verification: if a draft fails code verification after 1 revision,
 * returns ok=false (story is marked SKIPPED with exact failure code — zero unverified posts).
 */

import {
  xkiroCommunityLlmService,
  type XkiroCommunityLlmService,
} from '../../services/xkiroCommunityLlm.service';
import {
  computeFactsHash,
  formatFactsPacketForPrompt,
  type FactsPacket,
} from './ai/factsPacket';
import {
  communityAnalystPromptV1,
  type AiPostFormat,
  type CommunityAnalystOutput,
} from './ai/prompts/analyst.v1';
import {
  communityCriticPromptV1,
  type CommunityCriticOutput,
} from './ai/prompts/critic.v1';
import { communityWriterPromptV1 } from './ai/prompts/writer.v1';
import {
  stripFactTagsForDisplay,
  verifyAiText,
  type VerifierFailure,
} from './ai/verifier';

export interface GeneratedAiPostSuccess {
  ok: true;
  format: AiPostFormat;
  centralQuestion: string;
  /** Clean prose with [F#] stripped, ready for display. */
  displayContent: string;
  /** Raw tagged prose retained for verification audit. */
  rawTaggedContent: string;
  tickers: string[];
  impactLean: 'POSITIVE' | 'NEGATIVE' | 'MIXED';
  analyst: CommunityAnalystOutput;
  critic: CommunityCriticOutput | null;
  criticAvg: number | null;
  requiresAdminReview: boolean;
  factsUsed: string[];
  factsHash: string;
  revisionsUsed: number;
  tokensUsed: number;
  model: string;
  providerSlot: string;
  promptVersions: {
    analyst: string;
    writer: string;
    critic: string | null;
  };
}

export interface GeneratedAiPostFailure {
  ok: false;
  skipReason: string;
  failures?: VerifierFailure[];
  tokensUsed: number;
}

export type GeneratedAiPostResult = GeneratedAiPostSuccess | GeneratedAiPostFailure;

export async function generateVerifiedAiPost(
  packet: FactsPacket,
  format: AiPostFormat,
  centralQuestion: string,
  options: {
    llmService?: XkiroCommunityLlmService;
    runCritic?: boolean;
    minWords?: number;
    maxWords?: number;
  } = {},
): Promise<GeneratedAiPostResult> {
  const llm = options.llmService ?? xkiroCommunityLlmService;
  const runCritic = options.runCritic ?? true;
  const minWords = options.minWords ?? 85;
  const maxWords = options.maxWords ?? 175;
  const formattedPacket = formatFactsPacketForPrompt(packet);
  const factsHash = computeFactsHash(packet);
  const validFactIds = new Set(packet.facts.map((f) => f.id));
  const primaryTicker = packet.symbols[0] ?? 'GENERAL';
  let tokensUsed = 0;

  // ── Stage 3: LLM Analyst (reasoning JSON only, temperature 0.2) ────────────
  const analystRes = await llm.completeJson({
    route: communityAnalystPromptV1.route,
    budgetPurpose: 'ai_post',
    system: communityAnalystPromptV1.system,
    user: communityAnalystPromptV1.buildUser({
      format,
      centralQuestion,
      formattedPacket,
    }),
    schema: communityAnalystPromptV1.schema,
    maxTokens: communityAnalystPromptV1.maxTokens,
    temperature: communityAnalystPromptV1.temperature,
    ticker: primaryTicker,
  });

  if (!analystRes.ok) {
    return {
      ok: false,
      skipReason: `ANALYST_${analystRes.reason}`,
      tokensUsed,
    };
  }
  tokensUsed += analystRes.usage.promptTokens + analystRes.usage.completionTokens;
  const analyst = analystRes.data;

  // Code gate after Analyst: reject LOW confidence or hallucinated F# references
  if (analyst.confidence === 'LOW') {
    return { ok: false, skipReason: 'LOW_CONFIDENCE', tokensUsed };
  }
  const citedByAnalyst = [...analyst.supporting_fact_ids, ...analyst.counter_fact_ids];
  if (validFactIds.size > 0 && citedByAnalyst.some((id) => !validFactIds.has(id as `F${number}`))) {
    return { ok: false, skipReason: 'HALLUCINATED_FACT_ID', tokensUsed };
  }

  // ── Stage 4 & 5: Writer + 0-Token Code Verifier (max 1 revision) ───────────
  let revisionFeedback: string[] | undefined;
  let revisionsUsed = 0;
  let lastFailures: VerifierFailure[] = [];
  let acceptedBody = '';
  let acceptedTickers: string[] = [];
  let acceptedFactsUsed: string[] = [];
  let writerModel = analystRes.model;
  let writerSlot = analystRes.providerSlot;

  for (let attempt = 0; attempt < 2; attempt++) {
    const writerRes = await llm.completeJson({
      route: communityWriterPromptV1.route,
      budgetPurpose: 'ai_post',
      system: communityWriterPromptV1.system,
      user: communityWriterPromptV1.buildUser({
        format,
        analyst,
        formattedPacket,
        revisionFeedback,
      }),
      schema: communityWriterPromptV1.schema,
      maxTokens: communityWriterPromptV1.maxTokens,
      temperature: attempt === 0 ? communityWriterPromptV1.temperature : 0.35,
      ticker: primaryTicker,
    });

    if (!writerRes.ok) {
      return { ok: false, skipReason: `WRITER_${writerRes.reason}`, tokensUsed };
    }
    tokensUsed += writerRes.usage.promptTokens + writerRes.usage.completionTokens;
    writerModel = writerRes.model;
    writerSlot = writerRes.providerSlot;

    const articleSourceText = [
      packet.headline,
      ...packet.articleLeads.map((l) => `${l.title} ${l.lead}`),
    ].join(' ');

    const ver = verifyAiText(writerRes.data.body, {
      facts: packet.facts,
      allowedSymbols: packet.symbols,
      minWords,
      maxWords,
      allowArticleTag: true,
      articleSourceText,
      requireSingleClosingQuestion: true,
    });

    if (ver.ok) {
      acceptedBody = writerRes.data.body;
      acceptedTickers = Array.from(
        new Set(
          [...packet.symbols, ...writerRes.data.tickers]
            .map((s) => s.trim().toUpperCase())
            .filter((s) => packet.symbols.includes(s)),
        ),
      );
      acceptedFactsUsed = ver.factsUsed;
      break;
    }

    lastFailures = ver.failures;
    if (attempt === 0) {
      revisionsUsed = 1;
      revisionFeedback = ver.failures.map((f) => `[${f.code}] ${f.detail}`);
    } else {
      return {
        ok: false,
        skipReason: `VERIFICATION_FAILED:${lastFailures[0]?.code ?? 'UNKNOWN'}`,
        failures: lastFailures,
        tokensUsed,
      };
    }
  }

  // ── Optional Critic Quality Gate (runs only after code Verifier passed) ────
  let critic: CommunityCriticOutput | null = null;
  let criticAvg: number | null = null;
  let requiresAdminReview = false;

  if (runCritic) {
    const criticRes = await llm.completeJson({
      route: communityCriticPromptV1.route,
      budgetPurpose: 'ai_post',
      system: communityCriticPromptV1.system,
      user: communityCriticPromptV1.buildUser({
        format,
        body: stripFactTagsForDisplay(acceptedBody),
      }),
      schema: communityCriticPromptV1.schema,
      maxTokens: communityCriticPromptV1.maxTokens,
      temperature: communityCriticPromptV1.temperature,
      ticker: primaryTicker,
    });

    if (criticRes.ok) {
      tokensUsed += criticRes.usage.promptTokens + criticRes.usage.completionTokens;
      critic = criticRes.data;
      criticAvg = Number(
        ((critic.specificity + critic.debate + critic.human_tone) / 3).toFixed(2),
      );

      // Single critic-guided rewrite if average < 3.5 and we haven't revised yet
      if (criticAvg < 3.5 && critic.fixes.length > 0 && revisionsUsed === 0) {
        revisionsUsed = 1;
        const rewriteRes = await llm.completeJson({
          route: communityWriterPromptV1.route,
          budgetPurpose: 'ai_post',
          system: communityWriterPromptV1.system,
          user: communityWriterPromptV1.buildUser({
            format,
            analyst,
            formattedPacket,
            revisionFeedback: critic.fixes,
          }),
          schema: communityWriterPromptV1.schema,
          maxTokens: communityWriterPromptV1.maxTokens,
          temperature: 0.45,
          ticker: primaryTicker,
        });

        if (rewriteRes.ok) {
          tokensUsed += rewriteRes.usage.promptTokens + rewriteRes.usage.completionTokens;
          const reVer = verifyAiText(rewriteRes.data.body, {
            facts: packet.facts,
            allowedSymbols: packet.symbols,
            minWords,
            maxWords,
            requireSingleClosingQuestion: true,
          });
          if (reVer.ok) {
            acceptedBody = rewriteRes.data.body;
            acceptedFactsUsed = reVer.factsUsed;
            const reCritic = await llm.completeJson({
              route: communityCriticPromptV1.route,
              budgetPurpose: 'ai_post',
              system: communityCriticPromptV1.system,
              user: communityCriticPromptV1.buildUser({
                format,
                body: stripFactTagsForDisplay(acceptedBody),
              }),
              schema: communityCriticPromptV1.schema,
              maxTokens: communityCriticPromptV1.maxTokens,
              temperature: communityCriticPromptV1.temperature,
              ticker: primaryTicker,
            });
            if (reCritic.ok) {
              tokensUsed += reCritic.usage.promptTokens + reCritic.usage.completionTokens;
              critic = reCritic.data;
              criticAvg = Number(
                ((critic.specificity + critic.debate + critic.human_tone) / 3).toFixed(2),
              );
            }
          }
        }
      }

      if (criticAvg !== null && criticAvg < 3.5) {
        requiresAdminReview = true;
      }
    }
  }

  return {
    ok: true,
    format,
    centralQuestion,
    displayContent: stripFactTagsForDisplay(acceptedBody),
    rawTaggedContent: acceptedBody,
    tickers: acceptedTickers,
    impactLean: analyst.impact_lean,
    analyst,
    critic,
    criticAvg,
    requiresAdminReview,
    factsUsed: acceptedFactsUsed,
    factsHash,
    revisionsUsed,
    tokensUsed,
    model: writerModel,
    providerSlot: writerSlot,
    promptVersions: {
      analyst: communityAnalystPromptV1.promptTag,
      writer: communityWriterPromptV1.promptTag,
      critic: critic ? communityCriticPromptV1.promptTag : null,
    },
  };
}
