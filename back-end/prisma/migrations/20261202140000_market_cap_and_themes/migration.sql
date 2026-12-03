-- P1: Point-in-time shares history, VN investment themes, unadjusted market_cap view fix, and legacy zero cleanup

CREATE TABLE IF NOT EXISTS "instrument_shares_history" (
    "symbol" TEXT NOT NULL,
    "effective_date" DATE NOT NULL,
    "shares_outstanding" DECIMAL NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'vietcap_iq',
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

    CONSTRAINT "instrument_shares_history_pkey" PRIMARY KEY ("symbol", "effective_date")
);

CREATE INDEX IF NOT EXISTS "idx_instrument_shares_history_sym_date"
    ON "instrument_shares_history"("symbol", "effective_date" DESC);

CREATE TABLE IF NOT EXISTS "stock_themes" (
    "symbol" TEXT NOT NULL,
    "theme_code" TEXT NOT NULL,
    "theme_label_vi" TEXT NOT NULL,
    "icb_code_lv4" TEXT,
    "source" TEXT NOT NULL DEFAULT 'vietcap_iq_icb4',
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT NOW(),

    CONSTRAINT "stock_themes_pkey" PRIMARY KEY ("symbol")
);

CREATE INDEX IF NOT EXISTS "idx_stock_themes_code"
    ON "stock_themes"("theme_code");

-- Fix: market_data_daily.market_cap is already stored in unadjusted VND (shares * close_unadj * 1000).
-- Multiplying by raw_factor inflated historical market cap by 1.5-5x across splits/dividends.
CREATE OR REPLACE VIEW market_data_daily_calculation AS
WITH price_basis AS (
    SELECT md.*,
           CASE
               WHEN md.close_unadj > 0 THEN md.close_unadj / NULLIF(md.close_adj, 0)
               WHEN md.ticker IN ('VNINDEX', 'VN-INDEX', 'VN30', 'HNXINDEX', 'UPCOMINDEX') AND md.close_adj > 0 THEN 1.0
               ELSE NULL
           END AS raw_factor,
           CASE
               WHEN md.close_unadj > 0 THEN md.close_unadj
               WHEN md.ticker IN ('VNINDEX', 'VN-INDEX', 'VN30', 'HNXINDEX', 'UPCOMINDEX') AND md.close_adj > 0 THEN md.close_adj
               ELSE NULL
           END AS raw_close
    FROM market_data_daily md
)
SELECT ticker, date,
       open_adj * raw_factor AS open,
       high_adj * raw_factor AS high,
       low_adj * raw_factor AS low,
       raw_close AS close,
       vwap * raw_factor AS vwap,
       volume_continuous, volume_atc, volume_ato, volume_total,
       foreign_buy_vol, foreign_sell_vol, foreign_net_vol,
       is_etf_rebalance_day,
       AVG(volume_continuous) OVER (
           PARTITION BY ticker ORDER BY date ROWS BETWEEN 19 PRECEDING AND CURRENT ROW
       ) AS adtv20_continuous,
       market_cap AS market_cap,
       raw_factor AS raw_factor,
       data_source
FROM price_basis
WHERE raw_factor IS NOT NULL;

-- Clear legacy 0 sentinel values so COALESCE/NULL guards distinguish missing market_cap cleanly
UPDATE stocks SET market_cap = NULL WHERE market_cap = 0;
