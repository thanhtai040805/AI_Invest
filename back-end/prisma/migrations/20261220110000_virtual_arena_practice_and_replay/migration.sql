-- AlterTable: Add personal_charter and arena_public on users
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "personal_charter" JSONB;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "arena_public" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable: portfolio_reset_archives
CREATE TABLE IF NOT EXISTS "portfolio_reset_archives" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "season_number" INTEGER NOT NULL,
    "label" VARCHAR(80) NOT NULL,
    "starting_cash" DECIMAL(18,2) NOT NULL DEFAULT 1000000000,
    "ending_nav" DECIMAL(18,2) NOT NULL,
    "ending_cash" DECIMAL(18,2) NOT NULL,
    "total_return_pct" DOUBLE PRECISION NOT NULL,
    "total_trades" INTEGER NOT NULL DEFAULT 0,
    "win_rate" DOUBLE PRECISION,
    "positions_snapshot" JSONB NOT NULL DEFAULT '[]',
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "ended_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "portfolio_reset_archives_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "idx_portfolio_reset_user_season"
    ON "portfolio_reset_archives"("user_id", "season_number" DESC);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'portfolio_reset_archives_user_id_fkey') THEN
        ALTER TABLE "portfolio_reset_archives"
            ADD CONSTRAINT "portfolio_reset_archives_user_id_fkey"
            FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- CreateTable: portfolio_dividend_payouts
CREATE TABLE IF NOT EXISTS "portfolio_dividend_payouts" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "symbol" VARCHAR(16) NOT NULL,
    "action_date" DATE NOT NULL,
    "action_type" VARCHAR(48) NOT NULL,
    "shares_held" INTEGER NOT NULL,
    "cash_amount_vnd" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "bonus_shares" INTEGER NOT NULL DEFAULT 0,
    "note" VARCHAR(240),
    "paid_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "portfolio_dividend_payouts_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_portfolio_dividend_payout"
    ON "portfolio_dividend_payouts"("user_id", "symbol", "action_date", "action_type");
CREATE INDEX IF NOT EXISTS "idx_portfolio_dividend_user_paid"
    ON "portfolio_dividend_payouts"("user_id", "paid_at" DESC);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'portfolio_dividend_payouts_user_id_fkey') THEN
        ALTER TABLE "portfolio_dividend_payouts"
            ADD CONSTRAINT "portfolio_dividend_payouts_user_id_fkey"
            FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- CreateTable: market_replay_runs
CREATE TABLE IF NOT EXISTS "market_replay_runs" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "symbol" VARCHAR(16) NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "bars_played" INTEGER NOT NULL,
    "starting_cash" DECIMAL(18,2) NOT NULL DEFAULT 1000000000,
    "ending_nav" DECIMAL(18,2) NOT NULL,
    "return_pct" DOUBLE PRECISION NOT NULL,
    "buy_hold_pct" DOUBLE PRECISION NOT NULL,
    "alpha_pct" DOUBLE PRECISION NOT NULL,
    "max_drawdown_pct" DOUBLE PRECISION NOT NULL,
    "total_trades" INTEGER NOT NULL DEFAULT 0,
    "win_rate" DOUBLE PRECISION,
    "difficulty" VARCHAR(24) NOT NULL DEFAULT 'RANDOM',
    "grade" VARCHAR(8) NOT NULL DEFAULT 'B',
    "trades_log" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "market_replay_runs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "idx_market_replay_user_created"
    ON "market_replay_runs"("user_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_market_replay_return_desc"
    ON "market_replay_runs"("return_pct" DESC);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'market_replay_runs_user_id_fkey') THEN
        ALTER TABLE "market_replay_runs"
            ADD CONSTRAINT "market_replay_runs_user_id_fkey"
            FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
