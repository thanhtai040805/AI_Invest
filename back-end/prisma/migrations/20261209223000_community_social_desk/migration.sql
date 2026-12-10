-- Additive migration for Community Social Desk pipeline:
-- 1. posts.status & posts.metadata (structured factsUsed, verification, quote links, promptVersion)
-- 2. knowledge_documents.community_tier (SKIP | WIRE | CANDIDATE)
-- 3. community_stories (clustered stories, triage community axes, code-computed rank, editorial status)

ALTER TABLE "posts"
    ADD COLUMN IF NOT EXISTS "status" VARCHAR(16) NOT NULL DEFAULT 'PUBLISHED',
    ADD COLUMN IF NOT EXISTS "metadata" JSONB;

CREATE INDEX IF NOT EXISTS "idx_posts_status_kind_created"
    ON "posts"("status", "post_kind", "created_at" DESC);

ALTER TABLE "knowledge_documents"
    ADD COLUMN IF NOT EXISTS "community_tier" VARCHAR(12);

CREATE INDEX IF NOT EXISTS "idx_kd_tier_published"
    ON "knowledge_documents"("community_tier", "published_date" DESC);

CREATE TABLE IF NOT EXISTS "community_stories" (
    "id" TEXT NOT NULL,
    "day_ict" VARCHAR(10) NOT NULL,
    "cluster_key" VARCHAR(160) NOT NULL,
    "story_type" VARCHAR(24) NOT NULL,
    "symbols" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "headline" TEXT NOT NULL,
    "primary_doc_id" INTEGER,
    "doc_ids" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
    "triage" JSONB,
    "score" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "status" VARCHAR(16) NOT NULL DEFAULT 'CANDIDATE',
    "skip_reason" VARCHAR(64),
    "post_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "community_stories_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_comm_stories_day_cluster"
    ON "community_stories"("day_ict", "cluster_key");

CREATE UNIQUE INDEX IF NOT EXISTS "community_stories_post_id_key"
    ON "community_stories"("post_id");

CREATE INDEX IF NOT EXISTS "idx_comm_stories_status_score"
    ON "community_stories"("status", "score" DESC);

CREATE INDEX IF NOT EXISTS "idx_comm_stories_day_status"
    ON "community_stories"("day_ict", "status");
