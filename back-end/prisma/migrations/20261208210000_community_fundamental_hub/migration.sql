-- AlterTable: extend posts with fundamental hub thread linking & stance tag
ALTER TABLE "posts"
    ADD COLUMN IF NOT EXISTS "post_kind" VARCHAR(24) NOT NULL DEFAULT 'USER_THESIS',
    ADD COLUMN IF NOT EXISTS "stance_tag" VARCHAR(24),
    ADD COLUMN IF NOT EXISTS "knowledge_doc_id" INTEGER,
    ADD COLUMN IF NOT EXISTS "prediction_poll_id" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "posts_knowledge_doc_id_key" ON "posts"("knowledge_doc_id");
CREATE UNIQUE INDEX IF NOT EXISTS "posts_prediction_poll_id_key" ON "posts"("prediction_poll_id");
CREATE INDEX IF NOT EXISTS "idx_posts_kind_created" ON "posts"("post_kind", "created_at" DESC);

-- CreateTable: cached Xkiro fundamental analysis per knowledge_documents.id (write-once, read-many)
CREATE TABLE IF NOT EXISTS "community_news_analyses" (
    "knowledge_doc_id" INTEGER NOT NULL,
    "symbol" VARCHAR(16) NOT NULL,
    "provider_slot" VARCHAR(32) NOT NULL,
    "model" VARCHAR(96) NOT NULL,
    "horizon_tag" VARCHAR(32) NOT NULL,
    "impact_polarity" VARCHAR(16) NOT NULL,
    "materiality_level" VARCHAR(16) NOT NULL,
    "analysis_payload" JSONB NOT NULL,
    "valuation_snapshot" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "community_news_analyses_pkey" PRIMARY KEY ("knowledge_doc_id")
);

CREATE INDEX IF NOT EXISTS "idx_comm_news_analysis_sym_created"
    ON "community_news_analyses"("symbol", "created_at" DESC);

-- CreateTable: 3-way fundamental reaction per news item
CREATE TABLE IF NOT EXISTS "community_news_reactions" (
    "id" TEXT NOT NULL,
    "knowledge_doc_id" INTEGER NOT NULL,
    "user_id" TEXT NOT NULL,
    "vote" VARCHAR(32) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "community_news_reactions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "community_news_reactions_user_id_fkey"
        FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_comm_news_reaction_doc_user"
    ON "community_news_reactions"("knowledge_doc_id", "user_id");
CREATE INDEX IF NOT EXISTS "idx_comm_news_reaction_doc"
    ON "community_news_reactions"("knowledge_doc_id");

-- CreateTable: daily blind-unlock valuation conviction votes (UNDERVALUED / FAIR / OVERVALUED)
CREATE TABLE IF NOT EXISTS "community_valuation_votes" (
    "id" TEXT NOT NULL,
    "symbol" VARCHAR(16) NOT NULL,
    "user_id" TEXT NOT NULL,
    "day_ict" VARCHAR(10) NOT NULL,
    "stance" VARCHAR(16) NOT NULL,
    "ref_price_at_vote" DECIMAL(12, 2),
    "pe_at_vote" DOUBLE PRECISION,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "community_valuation_votes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "community_valuation_votes_user_id_fkey"
        FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_comm_val_vote_sym_user_day"
    ON "community_valuation_votes"("symbol", "user_id", "day_ict");
CREATE INDEX IF NOT EXISTS "idx_comm_val_vote_sym_day"
    ON "community_valuation_votes"("symbol", "day_ict" DESC);
CREATE INDEX IF NOT EXISTS "idx_comm_val_vote_user_day"
    ON "community_valuation_votes"("user_id", "day_ict" DESC);

-- CreateTable: quarterly fundamental earnings prediction polls
CREATE TABLE IF NOT EXISTS "community_earnings_polls" (
    "id" TEXT NOT NULL,
    "symbol" VARCHAR(16) NOT NULL,
    "fiscal_year" INTEGER NOT NULL,
    "fiscal_quarter" INTEGER NOT NULL,
    "metric_type" VARCHAR(32) NOT NULL,
    "question_vi" TEXT NOT NULL,
    "context_summary_vi" TEXT NOT NULL,
    "options_json" JSONB NOT NULL,
    "baseline_value" DOUBLE PRECISION,
    "status" VARCHAR(16) NOT NULL DEFAULT 'OPEN',
    "locks_at" TIMESTAMPTZ(6) NOT NULL,
    "resolved_at" TIMESTAMPTZ(6),
    "actual_value" DOUBLE PRECISION,
    "winning_option_key" VARCHAR(32),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "community_earnings_polls_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_comm_poll_sym_period_metric"
    ON "community_earnings_polls"("symbol", "fiscal_year", "fiscal_quarter", "metric_type");
CREATE INDEX IF NOT EXISTS "idx_comm_poll_status_locks"
    ON "community_earnings_polls"("status", "locks_at" DESC);

-- CreateTable: user predictions on quarterly earnings polls
CREATE TABLE IF NOT EXISTS "community_earnings_votes" (
    "id" TEXT NOT NULL,
    "poll_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "option_key" VARCHAR(32) NOT NULL,
    "is_correct" BOOLEAN,
    "points_awarded" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "community_earnings_votes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "community_earnings_votes_poll_id_fkey"
        FOREIGN KEY ("poll_id") REFERENCES "community_earnings_polls"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "community_earnings_votes_user_id_fkey"
        FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_comm_poll_vote_poll_user"
    ON "community_earnings_votes"("poll_id", "user_id");
CREATE INDEX IF NOT EXISTS "idx_comm_poll_vote_user_correct"
    ON "community_earnings_votes"("user_id", "is_correct");
