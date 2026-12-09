-- Additive, idempotent migration for Subscription Billing, O(1) Weekly Token Windows, Coupons, VietQR Orders & Admin Revenue Analytics

ALTER TABLE "ai_usage_ledger"
  ADD COLUMN IF NOT EXISTS "effective_tokens" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "is_billable_to_user" BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS "waste_reason" VARCHAR(64);

CREATE TABLE IF NOT EXISTS "billing_plans" (
  "code" VARCHAR(24) PRIMARY KEY,
  "display_name" VARCHAR(64) NOT NULL,
  "tagline" VARCHAR(200) NOT NULL DEFAULT '',
  "badge_label" VARCHAR(48),
  "list_price_vnd" INTEGER NOT NULL DEFAULT 0,
  "sale_price_vnd" INTEGER,
  "campaign_label" VARCHAR(96),
  "campaign_ends_at" TIMESTAMPTZ(6),
  "cta_theme_override" VARCHAR(48),
  "weekly_token_quota" INTEGER NOT NULL,
  "cycle_discounts_json" JSONB NOT NULL DEFAULT '{"1":0,"3":10,"12":20}'::jsonb,
  "entitlements_json" JSONB NOT NULL DEFAULT '{"fullAccess":true,"generalChat":true,"moatMode":true,"deepThinking":true,"userMemory":true}'::jsonb,
  "sort_order" INTEGER NOT NULL DEFAULT 0,
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO "billing_plans" (
  "code", "display_name", "tagline", "badge_label",
  "list_price_vnd", "weekly_token_quota", "sort_order", "is_active"
) VALUES
  ('FREE', 'Free', 'Mở 100% tính năng phân tích cho nhà đầu tư cá nhân trải nghiệm hàng tuần.', NULL, 0, 250000, 1, TRUE),
  ('PRO', 'Pro', 'Hạn mức nghiên cứu rộng x8.8 lần cho nhà đầu tư chủ động theo sát doanh nghiệp mỗi ngày.', 'Phổ biến nhất', 99000, 2200000, 2, TRUE),
  ('PREMIUM', 'Premium', 'Sức mạnh tối đa x28 lần cho nhà đầu tư chuyên sâu, chuyên viên phân tích và tư vấn chứng khoán.', 'Chuyên sâu', 249000, 7000000, 3, TRUE)
ON CONFLICT ("code") DO NOTHING;

CREATE TABLE IF NOT EXISTS "user_subscriptions" (
  "id" TEXT PRIMARY KEY,
  "user_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "plan_code" VARCHAR(24) NOT NULL REFERENCES "billing_plans"("code"),
  "status" VARCHAR(24) NOT NULL DEFAULT 'ACTIVE',
  "cycle_months" INTEGER NOT NULL DEFAULT 1,
  "paid_amount_vnd" INTEGER NOT NULL DEFAULT 0,
  "started_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "current_period_end" TIMESTAMPTZ(6) NOT NULL,
  "source_order_id" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "idx_user_subscriptions_user_active"
  ON "user_subscriptions"("user_id", "status", "current_period_end" DESC);
CREATE INDEX IF NOT EXISTS "idx_user_subscriptions_status_end"
  ON "user_subscriptions"("status", "current_period_end");

CREATE TABLE IF NOT EXISTS "weekly_token_windows" (
  "id" TEXT PRIMARY KEY,
  "user_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "week_key_ict" VARCHAR(16) NOT NULL,
  "plan_code_snapshot" VARCHAR(24) NOT NULL DEFAULT 'FREE',
  "quota_snapshot_tokens" INTEGER NOT NULL DEFAULT 250000,
  "used_effective_tokens" INTEGER NOT NULL DEFAULT 0,
  "raw_prompt_tokens" INTEGER NOT NULL DEFAULT 0,
  "raw_cached_tokens" INTEGER NOT NULL DEFAULT 0,
  "raw_completion_tokens" INTEGER NOT NULL DEFAULT 0,
  "raw_reasoning_tokens" INTEGER NOT NULL DEFAULT 0,
  "turn_count" INTEGER NOT NULL DEFAULT 0,
  "reset_generation" INTEGER NOT NULL DEFAULT 0,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "uq_weekly_token_window_user_week" UNIQUE ("user_id", "week_key_ict")
);

CREATE INDEX IF NOT EXISTS "idx_weekly_token_window_week_used"
  ON "weekly_token_windows"("week_key_ict", "used_effective_tokens" DESC);

CREATE TABLE IF NOT EXISTS "billing_coupons" (
  "id" TEXT PRIMARY KEY,
  "code" VARCHAR(40) NOT NULL UNIQUE,
  "description" VARCHAR(200) NOT NULL DEFAULT '',
  "discount_type" VARCHAR(24) NOT NULL,
  "discount_value" INTEGER NOT NULL,
  "max_discount_vnd" INTEGER,
  "applicable_plans" TEXT[] NOT NULL DEFAULT ARRAY['PRO', 'PREMIUM']::TEXT[],
  "applicable_cycles" INTEGER[] NOT NULL DEFAULT ARRAY[1, 3, 12]::INTEGER[],
  "max_redemptions" INTEGER,
  "used_count" INTEGER NOT NULL DEFAULT 0,
  "reserved_count" INTEGER NOT NULL DEFAULT 0,
  "max_per_user" INTEGER NOT NULL DEFAULT 1,
  "allow_stack_with_campaign" BOOLEAN NOT NULL DEFAULT FALSE,
  "starts_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expires_at" TIMESTAMPTZ(6),
  "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "idx_billing_coupons_active_exp"
  ON "billing_coupons"("is_active", "expires_at");

CREATE TABLE IF NOT EXISTS "billing_orders" (
  "id" TEXT PRIMARY KEY,
  "order_code" VARCHAR(24) NOT NULL UNIQUE,
  "user_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "plan_code" VARCHAR(24) NOT NULL REFERENCES "billing_plans"("code"),
  "cycle_months" INTEGER NOT NULL DEFAULT 1,
  "list_amount_vnd" INTEGER NOT NULL,
  "campaign_discount_vnd" INTEGER NOT NULL DEFAULT 0,
  "proration_credit_vnd" INTEGER NOT NULL DEFAULT 0,
  "coupon_discount_vnd" INTEGER NOT NULL DEFAULT 0,
  "final_amount_vnd" INTEGER NOT NULL,
  "paid_amount_vnd" INTEGER NOT NULL DEFAULT 0,
  "surplus_vnd" INTEGER NOT NULL DEFAULT 0,
  "surplus_band" VARCHAR(24) NOT NULL DEFAULT 'NONE',
  "surplus_status" VARCHAR(32) NOT NULL DEFAULT 'NONE',
  "refund_bank_info" JSONB,
  "coupon_id" TEXT REFERENCES "billing_coupons"("id") ON DELETE SET NULL,
  "coupon_code_snapshot" VARCHAR(40),
  "coupon_reservation_active" BOOLEAN NOT NULL DEFAULT FALSE,
  "status" VARCHAR(32) NOT NULL DEFAULT 'PENDING',
  "gateway_provider" VARCHAR(24) NOT NULL DEFAULT 'DIRECT_EMVCO',
  "gateway_payment_id" VARCHAR(128),
  "bank_bin" VARCHAR(16) NOT NULL DEFAULT '970422',
  "bank_name" VARCHAR(64) NOT NULL DEFAULT 'MB Bank',
  "bank_account_number" VARCHAR(48) NOT NULL DEFAULT '',
  "bank_account_name" VARCHAR(96) NOT NULL DEFAULT 'AIINVEST FINTECH',
  "emvco_qr_payload" TEXT NOT NULL DEFAULT '',
  "delta_emvco_qr_payload" TEXT,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "paid_at" TIMESTAMPTZ(6),
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "idx_billing_orders_user_created"
  ON "billing_orders"("user_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_billing_orders_status_created"
  ON "billing_orders"("status", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_billing_orders_status_expires"
  ON "billing_orders"("status", "expires_at");

CREATE TABLE IF NOT EXISTS "billing_coupon_redemptions" (
  "id" TEXT PRIMARY KEY,
  "coupon_id" TEXT NOT NULL REFERENCES "billing_coupons"("id") ON DELETE CASCADE,
  "user_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "order_id" TEXT NOT NULL UNIQUE REFERENCES "billing_orders"("id") ON DELETE CASCADE,
  "discount_vnd" INTEGER NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "idx_coupon_redemptions_coupon_user"
  ON "billing_coupon_redemptions"("coupon_id", "user_id");

CREATE TABLE IF NOT EXISTS "payment_webhook_events" (
  "id" TEXT PRIMARY KEY,
  "provider" VARCHAR(24) NOT NULL,
  "gateway_tx_id" VARCHAR(128) NOT NULL,
  "order_id" TEXT REFERENCES "billing_orders"("id") ON DELETE SET NULL,
  "order_code" VARCHAR(24),
  "amount_vnd" INTEGER NOT NULL,
  "raw_transfer_content" TEXT NOT NULL DEFAULT '',
  "raw_payload" JSONB NOT NULL,
  "process_status" VARCHAR(32) NOT NULL,
  "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "uq_payment_webhook_provider_tx" UNIQUE ("provider", "gateway_tx_id")
);

CREATE INDEX IF NOT EXISTS "idx_payment_webhook_status_received"
  ON "payment_webhook_events"("process_status", "received_at" DESC);

CREATE TABLE IF NOT EXISTS "billing_funnel_events" (
  "id" TEXT PRIMARY KEY,
  "user_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "stage" VARCHAR(32) NOT NULL,
  "plan_code" VARCHAR(24),
  "order_code" VARCHAR(24),
  "unlock_latency_ms" INTEGER,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "idx_billing_funnel_stage_created"
  ON "billing_funnel_events"("stage", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_billing_funnel_user_created"
  ON "billing_funnel_events"("user_id", "created_at" DESC);
