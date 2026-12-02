-- P2: Precomputed VN investment theme daily indices (`cap_25` capped market-cap + `equal`)

CREATE TABLE IF NOT EXISTS "theme_index_daily" (
    "date" DATE NOT NULL,
    "theme_code" TEXT NOT NULL,
    "theme_label_vi" TEXT NOT NULL,
    "weighting" TEXT NOT NULL,
    "ret_1d" DOUBLE PRECISION NOT NULL,
    "level" DOUBLE PRECISION NOT NULL,
    "vni_ret_1d" DOUBLE PRECISION,
    "n_members" INTEGER NOT NULL,
    "liquid_members" INTEGER NOT NULL,
    "cap_coverage" DOUBLE PRECISION NOT NULL,
    "degraded" BOOLEAN NOT NULL DEFAULT FALSE,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

    CONSTRAINT "theme_index_daily_pkey" PRIMARY KEY ("date", "theme_code", "weighting")
);

CREATE INDEX IF NOT EXISTS "idx_theme_index_daily_w_date"
    ON "theme_index_daily"("weighting", "date" DESC);
