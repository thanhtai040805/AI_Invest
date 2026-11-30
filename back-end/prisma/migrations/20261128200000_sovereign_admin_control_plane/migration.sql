-- Sovereign Admin Control Plane Migration
-- Additive RBAC, WebAuthn/TOTP Credentials, Four-Eyes Maker-Checker Approvals,
-- Append-Only Cryptographic SHA-256 Admin Audit Ledger, and AI FinOps Usage Ledger.

-- 1. Extend users table with RBAC role, lifecycle status, daily AI token quota, and last_login_at
ALTER TABLE "users"
    ADD COLUMN IF NOT EXISTS "role" VARCHAR(32) NOT NULL DEFAULT 'USER',
    ADD COLUMN IF NOT EXISTS "status" VARCHAR(24) NOT NULL DEFAULT 'ACTIVE',
    ADD COLUMN IF NOT EXISTS "ai_daily_token_quota" INTEGER NOT NULL DEFAULT 250000,
    ADD COLUMN IF NOT EXISTS "last_login_at" TIMESTAMPTZ(6);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_users_role_valid'
    ) THEN
        ALTER TABLE "users"
            ADD CONSTRAINT "chk_users_role_valid"
            CHECK ("role" IN ('USER', 'AUDITOR_RO', 'SUPPORT_MOD', 'RESEARCH_CURATOR', 'QUANT_OPS', 'SUPER_ADMIN'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chk_users_status_valid'
    ) THEN
        ALTER TABLE "users"
            ADD CONSTRAINT "chk_users_status_valid"
            CHECK ("status" IN ('ACTIVE', 'SUSPENDED', 'LOCKED'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS "idx_users_role_status" ON "users"("role", "status");
CREATE INDEX IF NOT EXISTS "idx_users_created_keyset" ON "users"("created_at" DESC, "id" DESC);

-- 2. Admin Credentials (WebAuthn FIDO2 Passkeys + AES-256-GCM Encrypted TOTP)
CREATE TABLE IF NOT EXISTS "admin_credentials" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "credential_type" VARCHAR(24) NOT NULL,
    "label" VARCHAR(120) NOT NULL DEFAULT 'Primary Security Key',
    "credential_id" TEXT,
    "public_key_pem" TEXT,
    "cose_algorithm" INTEGER,
    "sign_count" INTEGER NOT NULL DEFAULT 0,
    "transports" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "totp_ciphertext" TEXT,
    "totp_iv" TEXT,
    "totp_auth_tag" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT TRUE,
    "last_used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_credentials_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "admin_credentials_user_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE,
    CONSTRAINT "chk_admin_credential_type" CHECK ("credential_type" IN ('WEBAUTHN', 'TOTP'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "admin_credentials_credential_id_key" ON "admin_credentials"("credential_id");
CREATE INDEX IF NOT EXISTS "idx_admin_credentials_user_active" ON "admin_credentials"("user_id", "is_active");

-- 3. Four-Eyes Maker-Checker Approval Requests
CREATE TABLE IF NOT EXISTS "admin_approval_requests" (
    "id" TEXT NOT NULL,
    "action_type" VARCHAR(64) NOT NULL,
    "target_resource" VARCHAR(128) NOT NULL,
    "reason" TEXT NOT NULL,
    "payload_before" JSONB,
    "payload_after" JSONB NOT NULL,
    "payload_sha256" VARCHAR(64) NOT NULL,
    "status" VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    "maker_id" TEXT NOT NULL,
    "checker_id" TEXT,
    "checker_reason" TEXT,
    "execution_error" TEXT,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "resolved_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_approval_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "admin_approval_maker_fkey" FOREIGN KEY ("maker_id") REFERENCES "users"("id") ON DELETE RESTRICT,
    CONSTRAINT "admin_approval_checker_fkey" FOREIGN KEY ("checker_id") REFERENCES "users"("id") ON DELETE RESTRICT,
    CONSTRAINT "chk_admin_approval_four_eyes" CHECK ("checker_id" IS NULL OR "maker_id" <> "checker_id"),
    CONSTRAINT "chk_admin_approval_status" CHECK ("status" IN ('PENDING', 'APPROVED_EXECUTED', 'REJECTED', 'EXPIRED', 'EXECUTION_FAILED'))
);

CREATE INDEX IF NOT EXISTS "idx_admin_approvals_status_created" ON "admin_approval_requests"("status", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_admin_approvals_maker" ON "admin_approval_requests"("maker_id", "created_at" DESC);

-- 4. Immutable Cryptographic SHA-256 Admin Audit Ledger
CREATE TABLE IF NOT EXISTS "admin_audit_logs" (
    "id" SERIAL NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_id" TEXT,
    "actor_email_mask" VARCHAR(128) NOT NULL,
    "actor_role" VARCHAR(32) NOT NULL,
    "ip_hash" VARCHAR(64) NOT NULL,
    "action" VARCHAR(64) NOT NULL,
    "tier" VARCHAR(24) NOT NULL,
    "target_type" VARCHAR(64) NOT NULL,
    "target_id" VARCHAR(128),
    "step_up_verified" BOOLEAN NOT NULL DEFAULT FALSE,
    "approval_id" VARCHAR(64),
    "diff_summary" JSONB,
    "previous_hash" VARCHAR(64) NOT NULL,
    "current_hash" VARCHAR(64) NOT NULL,

    CONSTRAINT "admin_audit_logs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "admin_audit_logs_actor_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "admin_audit_logs_current_hash_key" ON "admin_audit_logs"("current_hash");
CREATE INDEX IF NOT EXISTS "idx_admin_audit_created_keyset" ON "admin_audit_logs"("created_at" DESC, "id" DESC);
CREATE INDEX IF NOT EXISTS "idx_admin_audit_action_created" ON "admin_audit_logs"("action", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_admin_audit_actor_created" ON "admin_audit_logs"("actor_id", "created_at" DESC);

-- Enforce WORM Append-Only Invariant at PostgreSQL Engine Level
CREATE OR REPLACE FUNCTION prevent_admin_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'IMMUTABLE_ADMIN_AUDIT_LEDGER: % on admin_audit_logs is strictly prohibited', TG_OP
        USING ERRCODE = '55000';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS "trg_admin_audit_logs_immutable" ON "admin_audit_logs";
CREATE TRIGGER "trg_admin_audit_logs_immutable"
    BEFORE UPDATE OR DELETE OR TRUNCATE ON "admin_audit_logs"
    FOR EACH STATEMENT
    EXECUTE FUNCTION prevent_admin_audit_log_mutation();

-- 5. AI Token & FinOps Usage Ledger
CREATE TABLE IF NOT EXISTS "ai_usage_ledger" (
    "id" TEXT NOT NULL,
    "user_id" TEXT,
    "session_id" TEXT,
    "message_id" TEXT,
    "workflow" VARCHAR(48) NOT NULL,
    "provider" VARCHAR(32) NOT NULL DEFAULT 'deepinfra',
    "model" VARCHAR(96) NOT NULL,
    "ticker" VARCHAR(16),
    "prompt_tokens" INTEGER NOT NULL DEFAULT 0,
    "cached_tokens" INTEGER NOT NULL DEFAULT 0,
    "completion_tokens" INTEGER NOT NULL DEFAULT 0,
    "reasoning_tokens" INTEGER NOT NULL DEFAULT 0,
    "ocr_pages" INTEGER NOT NULL DEFAULT 0,
    "latency_ms" INTEGER NOT NULL DEFAULT 0,
    "estimated_cost_usd" DECIMAL(12, 6) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_usage_ledger_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ai_usage_ledger_user_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS "idx_ai_usage_created_desc" ON "ai_usage_ledger"("created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_ai_usage_user_created" ON "ai_usage_ledger"("user_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_ai_usage_model_created" ON "ai_usage_ledger"("model", "created_at" DESC);

-- Keyset pagination indexes on existing high-volume tables for O(log N) admin queries
CREATE INDEX IF NOT EXISTS "idx_orders_created_keyset" ON "orders"("created_at" DESC, "id" DESC);
CREATE INDEX IF NOT EXISTS "idx_posts_created_keyset" ON "posts"("created_at" DESC, "id" DESC);
