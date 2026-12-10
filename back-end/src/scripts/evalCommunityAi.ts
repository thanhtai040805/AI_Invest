/**
 * Manual Layer 4 Real-Data Shadow Evaluation Runner for the Community Social Desk.
 * Usage:
 *   npm run build && node dist/scripts/evalCommunityAi.js [--limit=12] [--posts=4] [--digest-days=60]
 *
 * Runs strictly in shadow / dry_run modes:
 * 1. Audits ingestGate tier distribution across recent local news docs
 * 2. Triages up to N untriaged CANDIDATE docs with real Xkiro LLM pool
 * 3. Runs L1 -> L2 -> L3 clustering & deterministic ranking
 * 4. Generates 3-5 verified AI post drafts (status=DRAFT) + 1 L4 Insider Digest draft (status=DRAFT)
 * 5. Runs retention in dry_run mode and prints exact per-rule impact
 * 6. Prints full Vietnamese drafts + verification & critic metrics + actual token spend
 */

import prisma from '../config/database';
import { classifyIngest } from '../modules/community/ingestGate';
import { runNewsTriageBatch } from '../modules/community/newsTriage.service';
import {
  runDigestPublishPass,
  runEditorialPublishPass,
  runStoryRankingPass,
} from '../modules/community/editorialDesk.service';
import { runCommunityRetention } from '../modules/community/retention.service';
import { communityTokenBudget } from '../modules/community/ai/tokenBudget';

function readArgInt(flag: string, fallback: number): number {
  const hit = process.argv.find((a) => a.startsWith(`${flag}=`));
  if (!hit) return fallback;
  const n = parseInt(hit.split('=')[1] || '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

async function main() {
  const triageLimit = readArgInt('--limit', 12);
  const maxPosts = readArgInt('--posts', 4);
  const digestLookbackDays = readArgInt('--digest-days', 60);

  console.log('=== 1. INGEST GATE AUDIT (Recent 7d Local News) ===');
  const recentDocs = await prisma.knowledge_documents.findMany({
    where: {
      doc_type: { in: ['news', 'analyst_report'] },
      published_date: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
    },
    orderBy: [{ published_date: 'desc' }, { id: 'desc' }],
    select: { id: true, symbol: true, title: true, community_tier: true },
  });

  const tierCounts = { SKIP: 0, WIRE: 0, CANDIDATE: 0, INSIDER: 0 };
  for (const d of recentDocs) {
    const dec = classifyIngest(d.title);
    tierCounts[dec.tier] += 1;
    if (dec.insiderEvent) tierCounts.INSIDER += 1;
  }
  console.log(JSON.stringify({ totalRecent7d: recentDocs.length, ...tierCounts }, null, 2));

  console.log('\n=== 2. LIVE LLM TRIAGE (CANDIDATE ONLY) ===');
  const triageRes = await runNewsTriageBatch({
    limit: triageLimit,
    maxAgeDays: 7,
    forceRun: true,
  });
  console.log(
    JSON.stringify(
      {
        scanned: triageRes.scanned,
        succeeded: triageRes.succeeded,
        failed: triageRes.failed,
        overriddenCount: triageRes.overriddenCount,
        tokensUsed: triageRes.tokensUsed,
        skippedBudget: triageRes.skippedBudget,
      },
      null,
      2,
    ),
  );

  console.log('\n=== 3. CLUSTERING (L1 -> L2 -> L3) & STORY RANKING ===');
  const rankRes = await runStoryRankingPass({ lookbackHours: 168, minScore: 0.4 });
  console.log(
    JSON.stringify(
      {
        triagedDocsLoaded: rankRes.triagedDocsLoaded,
        clusteredCount: rankRes.clusteredCount,
        selectedCount: rankRes.selectedCount,
        topStories: rankRes.topStories,
      },
      null,
      2,
    ),
  );

  console.log('\n=== 4. 5-STAGE AI POST DRAFTS (SHADOW MODE) ===');
  const publishRes = await runEditorialPublishPass({
    modeOverride: 'shadow',
    bypassCadence: true,
    maxToPublish: maxPosts,
    runCritic: true,
  });
  console.log(
    JSON.stringify(
      {
        attempted: publishRes.attempted,
        drafted: publishRes.drafted,
        skipped: publishRes.skipped,
        tokensUsed: publishRes.tokensUsed,
      },
      null,
      2,
    ),
  );
  for (const o of publishRes.outcomes) {
    console.log('\n------------------------------------------------------------');
    console.log(`[${o.status}] format=${o.format ?? '-'} criticAvg=${o.criticAvg ?? '-'} skip=${o.skipReason ?? '-'}`);
    console.log(`Headline: ${o.headline}`);
    if (o.displayContent) {
      console.log('\n' + o.displayContent);
    }
  }

  console.log('\n=== 5. L4 INSIDER DIGEST DRAFT (SHADOW MODE) ===');
  const digestRes = await runDigestPublishPass('INSIDER_DIGEST', {
    modeOverride: 'shadow',
    lookbackDays: digestLookbackDays,
  });
  console.log(
    JSON.stringify(
      {
        ok: digestRes.ok,
        status: digestRes.status,
        skipReason: digestRes.skipReason,
        tokensUsed: digestRes.tokensUsed,
      },
      null,
      2,
    ),
  );
  if (digestRes.displayContent) {
    console.log('\n' + digestRes.displayContent);
  }

  console.log('\n=== 6. RETENTION DRY RUN ===');
  const retentionRes = await runCommunityRetention({ modeOverride: 'dry_run' });
  console.log(JSON.stringify(retentionRes, null, 2));

  console.log('\n=== 7. DAILY TOKEN BUDGET SNAPSHOT ===');
  const budgetSnap = await communityTokenBudget.getSnapshot();
  console.log(JSON.stringify(budgetSnap, null, 2));
}

main()
  .catch((err) => {
    console.error('[evalCommunityAi] Fatal error:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
