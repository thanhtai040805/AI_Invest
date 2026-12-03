-- P3: Precomputed VSA v2 signals with explicit OOS validation gate (`signal_tier`)

CREATE TABLE IF NOT EXISTS "vsa_signals_daily" (
    "symbol" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "ru_nen" BOOLEAN NOT NULL DEFAULT FALSE,
    "test_cung" BOOLEAN NOT NULL DEFAULT FALSE,
    "dong_tien" BOOLEAN NOT NULL DEFAULT FALSE,
    "mo_mua" BOOLEAN NOT NULL DEFAULT FALSE,
    "vsa_score" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "signal_tier" TEXT NOT NULL DEFAULT 'descriptive',
    "is_liquid" BOOLEAN NOT NULL DEFAULT FALSE,
    "buyforce_ohlc" DOUBLE PRECISION,
    "vol_ratio_ma20" DOUBLE PRECISION,
    "close_adj" DOUBLE PRECISION,
    "close_unadj" DOUBLE PRECISION,
    "ma20" DOUBLE PRECISION,
    "ma50" DOUBLE PRECISION,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

    CONSTRAINT "vsa_signals_daily_pkey" PRIMARY KEY ("symbol", "date")
);

CREATE INDEX IF NOT EXISTS "idx_vsa_signals_daily_date"
    ON "vsa_signals_daily"("date" DESC);
