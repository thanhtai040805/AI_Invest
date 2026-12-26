-- Additive migration for Free World-Data Hub (Macro Forecasts, Commodity Prices, Trade Flows, Policy Events)
-- Non-destructive: does NOT modify any existing tables.

CREATE TABLE IF NOT EXISTS "commodity_prices" (
    "price_date" DATE NOT NULL,
    "symbol" TEXT NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "unit" TEXT,
    "source" TEXT,
    "created_at" TIMESTAMPTZ(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commodity_prices_pkey" PRIMARY KEY ("price_date", "symbol")
);

CREATE INDEX IF NOT EXISTS "idx_commodity_prices_symbol_date"
    ON "commodity_prices" ("symbol", "price_date" DESC);

CREATE TABLE IF NOT EXISTS "macro_forecasts" (
    "vintage" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "indicator" TEXT NOT NULL,
    "target_year" INTEGER NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "unit" TEXT,
    "source" TEXT,
    "published_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "macro_forecasts_pkey" PRIMARY KEY ("vintage", "country", "indicator", "target_year")
);

CREATE INDEX IF NOT EXISTS "idx_macro_forecasts_country_ind_year"
    ON "macro_forecasts" ("country", "indicator", "target_year");

CREATE TABLE IF NOT EXISTS "trade_flows" (
    "period" TEXT NOT NULL,
    "reporter" TEXT NOT NULL,
    "partner" TEXT NOT NULL,
    "hs_code" TEXT NOT NULL,
    "flow" TEXT NOT NULL,
    "value_usd" DOUBLE PRECISION NOT NULL,
    "source" TEXT,
    "created_at" TIMESTAMPTZ(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trade_flows_pkey" PRIMARY KEY ("period", "reporter", "partner", "hs_code", "flow")
);

CREATE INDEX IF NOT EXISTS "idx_trade_flows_rep_hs_period"
    ON "trade_flows" ("reporter", "hs_code", "period" DESC);

CREATE TABLE IF NOT EXISTS "policy_events" (
    "id" TEXT NOT NULL,
    "published_at" TIMESTAMPTZ(6) NOT NULL,
    "source" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "countries" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "hs_codes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "event_type" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "policy_events_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "idx_policy_events_published_at"
    ON "policy_events" ("published_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_policy_events_type_published"
    ON "policy_events" ("event_type", "published_at" DESC);
