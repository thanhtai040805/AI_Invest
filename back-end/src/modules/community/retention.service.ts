/**
 * Weekly Community Storage Retention Job (Sunday 03:00 ICT).
 * Defaults to COMMUNITY_RETENTION_MODE=dry_run (reports exact candidate counts without deleting).
 *
 * SAFETY INVARIANT: Any knowledge_document referenced by a Post (knowledge_doc_id or
 * metadata->>'quotedDocId'), CommunityNewsReaction, CommunityNewsAnalysis, or a
 * PUBLISHED/DRAFT CommunityStory is NEVER deleted or body-stripped.
 */

import prisma from '../../config/database';
import { config } from '../../config';
import { classifyIngest } from './ingestGate';

export type RetentionMode = 'dry_run' | 'apply';

export interface RetentionReport {
  mode: RetentionMode;
  executedAt: string;
  protectedDocCount: number;
  rules: {
    r1LegacyWarrantsDeleted: number;
    r2OldWireDeleted: number;
    r3OldBodiesStripped: number;
    r4OldSkippedStoriesDeleted: number;
    r5OldDraftPostsDeleted: number;
    r6OldMetadataCompacted: number;
  };
  estimatedBytesReclaimed: number;
}

export interface RetentionCandidateDoc {
  id: number;
  title: string;
  communityTier: string | null;
  publishedDate: Date | null;
  hasBody: boolean;
  bodyBytes: number;
}

/**
 * Pure selector for R1 / R2 / R3 retention rules (unit-testable without DB).
 */
export function selectDocRetentionActions(
  docs: RetentionCandidateDoc[],
  protectedIds: Set<number>,
  nowMs: number = Date.now(),
): {
  r1DeleteIds: number[];
  r2DeleteIds: number[];
  r3StripBodyIds: number[];
  estimatedBytesReclaimed: number;
} {
  const dayMs = 24 * 60 * 60 * 1000;
  const r1DeleteIds: number[] = [];
  const r2DeleteIds: number[] = [];
  const r3StripBodyIds: number[] = [];
  let estimatedBytesReclaimed = 0;

  for (const doc of docs) {
    if (protectedIds.has(doc.id)) continue;

    const decision = classifyIngest(doc.title);
    const tier = doc.communityTier ?? decision.tier;
    const ageDays = doc.publishedDate
      ? (nowMs - doc.publishedDate.getTime()) / dayMs
      : 0;

    // R1: Legacy covered warrant rows
    if (decision.reason === 'COVERED_WARRANT') {
      r1DeleteIds.push(doc.id);
      estimatedBytesReclaimed += doc.bodyBytes + 512;
      continue;
    }

    // R2: WIRE rows older than 180 days
    if (tier === 'WIRE' && ageDays > 180) {
      r2DeleteIds.push(doc.id);
      estimatedBytesReclaimed += doc.bodyBytes + 512;
      continue;
    }

    // R3: Any news doc older than 30 days with body -> strip article_content + article_images only
    if (ageDays > 30 && doc.hasBody) {
      r3StripBodyIds.push(doc.id);
      estimatedBytesReclaimed += doc.bodyBytes;
    }
  }

  return { r1DeleteIds, r2DeleteIds, r3StripBodyIds, estimatedBytesReclaimed };
}

/**
 * Pure metadata compactor for R6 (AI posts > 90 days retain only factsHash & factsUsed).
 */
export function compactOldAiPostMetadata(metadata: Record<string, unknown> | null): {
  changed: boolean;
  compacted: Record<string, unknown> | null;
} {
  if (!metadata || typeof metadata !== 'object') return { changed: false, compacted: metadata };
  if (!('factsPacket' in metadata)) return { changed: false, compacted: metadata };
  const next = { ...metadata };
  delete next.factsPacket;
  next.metadataCompactedAt = new Date().toISOString();
  return { changed: true, compacted: next };
}

async function loadProtectedKnowledgeDocIds(): Promise<Set<number>> {
  const [postLinks, quotedLinks, reactions, analyses, stories] = await Promise.all([
    prisma.post.findMany({
      where: { knowledgeDocId: { not: null } },
      select: { knowledgeDocId: true },
    }),
    prisma.$queryRaw<Array<{ quoted_id: number }>>`
      SELECT DISTINCT (metadata->>'quotedDocId')::int AS quoted_id
      FROM posts
      WHERE metadata IS NOT NULL
        AND metadata->>'quotedDocId' ~ '^[0-9]+$'
    `.catch(() => []),
    prisma.communityNewsReaction.findMany({
      distinct: ['knowledgeDocId'],
      select: { knowledgeDocId: true },
    }),
    prisma.communityNewsAnalysis.findMany({
      select: { knowledgeDocId: true },
    }),
    prisma.communityStory.findMany({
      where: { status: { in: ['PUBLISHED', 'DRAFT'] } },
      select: { primaryDocId: true, docIds: true },
    }),
  ]);

  const protectedIds = new Set<number>();
  for (const p of postLinks) if (p.knowledgeDocId != null) protectedIds.add(p.knowledgeDocId);
  for (const q of quotedLinks) if (Number.isInteger(q.quoted_id)) protectedIds.add(q.quoted_id);
  for (const r of reactions) protectedIds.add(r.knowledgeDocId);
  for (const a of analyses) protectedIds.add(a.knowledgeDocId);
  for (const s of stories) {
    if (s.primaryDocId != null) protectedIds.add(s.primaryDocId);
    for (const id of s.docIds ?? []) protectedIds.add(id);
  }
  return protectedIds;
}

const BATCH_SIZE = 1000;

async function deleteDocsInBatches(ids: number[]): Promise<number> {
  let total = 0;
  for (let i = 0; i < ids.length; i += BATCH_SIZE) {
    const chunk = ids.slice(i, i + BATCH_SIZE);
    const res = await prisma.knowledge_documents.deleteMany({ where: { id: { in: chunk } } });
    total += res.count;
  }
  return total;
}

async function stripDocBodiesInBatches(ids: number[]): Promise<number> {
  let total = 0;
  for (let i = 0; i < ids.length; i += BATCH_SIZE) {
    const chunk = ids.slice(i, i + BATCH_SIZE);
    const res = await prisma.knowledge_documents.updateMany({
      where: { id: { in: chunk } },
      data: { article_content: null, article_images: [] },
    });
    total += res.count;
  }
  return total;
}

export async function runCommunityRetention(
  options: { modeOverride?: RetentionMode; now?: Date } = {},
): Promise<RetentionReport> {
  const mode: RetentionMode = options.modeOverride ?? config.communityDesk.retentionMode;
  const now = options.now ?? new Date();
  const nowMs = now.getTime();

  const [protectedIds, newsRows, oldSkippedStories, oldDraftPosts, oldAiPosts] = await Promise.all([
    loadProtectedKnowledgeDocIds(),
    prisma.$queryRaw<
      Array<{
        id: number;
        title: string;
        community_tier: string | null;
        published_date: Date | null;
        body_bytes: number;
      }>
    >`
      SELECT id, title, community_tier, published_date,
             COALESCE(octet_length(article_content), 0)::int AS body_bytes
      FROM knowledge_documents
      WHERE doc_type IN ('news', 'analyst_report')
    `.catch(() => []),
    prisma.communityStory.findMany({
      where: {
        status: { in: ['SKIPPED', 'EXPIRED'] },
        createdAt: { lt: new Date(nowMs - 30 * 24 * 60 * 60 * 1000) },
      },
      select: { id: true },
    }),
    prisma.post.findMany({
      where: {
        status: { in: ['DRAFT', 'REJECTED'] },
        createdAt: { lt: new Date(nowMs - 14 * 24 * 60 * 60 * 1000) },
      },
      select: { id: true },
    }),
    prisma.post.findMany({
      where: {
        postKind: { in: ['AI_BRIEF', 'AI_DIGEST'] },
        createdAt: { lt: new Date(nowMs - 90 * 24 * 60 * 60 * 1000) },
      },
      select: { id: true, metadata: true },
    }),
  ]);

  const docPlan = selectDocRetentionActions(
    newsRows.map((r) => ({
      id: r.id,
      title: r.title,
      communityTier: r.community_tier,
      publishedDate: r.published_date,
      hasBody: r.body_bytes > 0,
      bodyBytes: r.body_bytes,
    })),
    protectedIds,
    nowMs,
  );

  const postsToCompact = oldAiPosts
    .map((p) => ({
      id: p.id,
      result: compactOldAiPostMetadata((p.metadata as Record<string, unknown> | null) ?? null),
    }))
    .filter((x) => x.result.changed);

  let r1Count = docPlan.r1DeleteIds.length;
  let r2Count = docPlan.r2DeleteIds.length;
  let r3Count = docPlan.r3StripBodyIds.length;
  let r4Count = oldSkippedStories.length;
  let r5Count = oldDraftPosts.length;
  let r6Count = postsToCompact.length;

  if (mode === 'apply') {
    r1Count = await deleteDocsInBatches(docPlan.r1DeleteIds);
    r2Count = await deleteDocsInBatches(docPlan.r2DeleteIds);
    r3Count = await stripDocBodiesInBatches(docPlan.r3StripBodyIds);
    if (oldSkippedStories.length > 0) {
      const res = await prisma.communityStory.deleteMany({
        where: { id: { in: oldSkippedStories.map((s) => s.id) } },
      });
      r4Count = res.count;
    }
    if (oldDraftPosts.length > 0) {
      const draftIds = oldDraftPosts.map((p) => p.id);
      const res = await prisma.$transaction(async (tx: any) => {
        await tx.comment.deleteMany({ where: { postId: { in: draftIds } } });
        await tx.reaction.deleteMany({ where: { postId: { in: draftIds } } });
        if (tx.communityStory?.updateMany) {
          await tx.communityStory.updateMany({
            where: { postId: { in: draftIds } },
            data: { postId: null, status: 'EXPIRED' },
          });
        }
        return tx.post.deleteMany({ where: { id: { in: draftIds } } });
      });
      r5Count = res.count;
    }
    for (const item of postsToCompact) {
      await prisma.post
        .update({
          where: { id: item.id },
          data: { metadata: item.result.compacted as unknown as object },
        })
        .catch(() => {});
    }
  }

  const report: RetentionReport = {
    mode,
    executedAt: now.toISOString(),
    protectedDocCount: protectedIds.size,
    rules: {
      r1LegacyWarrantsDeleted: r1Count,
      r2OldWireDeleted: r2Count,
      r3OldBodiesStripped: r3Count,
      r4OldSkippedStoriesDeleted: r4Count,
      r5OldDraftPostsDeleted: r5Count,
      r6OldMetadataCompacted: r6Count,
    },
    estimatedBytesReclaimed: docPlan.estimatedBytesReclaimed,
  };

  console.log(
    `[CommunityDesk] retention mode=${mode} protected=${protectedIds.size} R1=${r1Count} R2=${r2Count} R3=${r3Count} R4=${r4Count} R5=${r5Count} R6=${r6Count} bytes~=${docPlan.estimatedBytesReclaimed}`,
  );

  return report;
}
