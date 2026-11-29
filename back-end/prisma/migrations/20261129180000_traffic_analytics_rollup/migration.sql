-- Additive-only zero-bloat traffic & user behavior analytics tables
-- Tier 2: Compact daily aggregate rollups (~5-15 MB/year)
CREATE TABLE IF NOT EXISTS "analytics_daily_rollups" (
  "day_ict" VARCHAR(10) NOT NULL,
  "metric_type" VARCHAR(32) NOT NULL,
  "metric_key" VARCHAR(120) NOT NULL,
  "hit_count" INTEGER NOT NULL DEFAULT 0,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  CONSTRAINT "analytics_daily_rollups_pkey" PRIMARY KEY ("day_ict", "metric_type", "metric_key")
);

CREATE INDEX IF NOT EXISTS "idx_analytics_rollup_type_day"
  ON "analytics_daily_rollups" ("metric_type", "day_ict" DESC);

-- Tier 3: Authenticated user journey milestones with 30-day rolling TTL purge
CREATE TABLE IF NOT EXISTS "user_activity_events" (
  "id" BIGSERIAL NOT NULL,
  "user_id" TEXT NOT NULL,
  "event_type" VARCHAR(32) NOT NULL,
  "route" VARCHAR(120),
  "ticker" VARCHAR(16),
  "label" VARCHAR(160) NOT NULL,
  "country" VARCHAR(8),
  "device" VARCHAR(24),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),
  CONSTRAINT "user_activity_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "user_activity_events_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "idx_user_activity_user_created"
  ON "user_activity_events" ("user_id", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_user_activity_created_ttl"
  ON "user_activity_events" ("created_at");
