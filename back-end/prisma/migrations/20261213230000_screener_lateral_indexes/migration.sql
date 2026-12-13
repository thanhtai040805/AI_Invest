-- Optimize LATERAL LIMIT 1 screener queries across HOSE universe without full-history scans
CREATE INDEX IF NOT EXISTS "idx_stocks_exchange_symbol"
  ON "stocks" ("exchange", "symbol");

CREATE INDEX IF NOT EXISTS "idx_technical_indicators_sym_date_desc"
  ON "technical_indicators" ("symbol", "calc_date" DESC);

CREATE INDEX IF NOT EXISTS "idx_financial_ratios_sym_freq_date_desc"
  ON "financial_ratios" ("symbol", "frequency", "ratio_date" DESC);
