-- P4: Daily active buy/sell order flow accumulated from DNSE `TradeExtra` ticks (`buyforce_42d`)

CREATE TABLE IF NOT EXISTS "daily_order_flow" (
    "symbol" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "buy_active_vol" BIGINT NOT NULL DEFAULT 0,
    "sell_active_vol" BIGINT NOT NULL DEFAULT 0,
    "unknown_vol" BIGINT NOT NULL DEFAULT 0,
    "buy_active_val" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "sell_active_val" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "source" TEXT NOT NULL DEFAULT 'dnse_trade_extra',
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

    CONSTRAINT "daily_order_flow_pkey" PRIMARY KEY ("symbol", "date")
);

CREATE INDEX IF NOT EXISTS "idx_daily_order_flow_date"
    ON "daily_order_flow"("date" DESC);
