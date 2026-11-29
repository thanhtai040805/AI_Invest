const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const bcrypt = require('bcryptjs');

process.env.NODE_ENV = 'test';
process.env.CORS_ORIGIN = 'http://localhost:3000';
process.env.JWT_ACCESS_SECRET = 'test-jwt-access-secret-32-bytes-minimum';
process.env.JWT_REFRESH_SECRET = 'test-jwt-refresh-secret-32-bytes-minimum';
process.env.ADMIN_MFA_ENCRYPTION_KEY = 'test-admin-mfa-aes256-master-key-32b';
process.env.ADMIN_WEBAUTHN_RP_ID = 'localhost';
process.env.AI_ENGINE_ADMIN_TOKEN = 'test-ai-engine-shared-hmac-secret-32b';
process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-service-token-32bytes';

// ── Stateful In-Memory Relational Store Implementing Real Prisma Contracts ──
function createInMemoryPrisma() {
  const state = {
    users: new Map(),
    adminCredentials: [],
    adminAuditLogs: [],
    adminApprovals: [],
    aiUsageLedger: [],
    riskLimits: new Map([
      [
        'DEFAULT',
        {
          limit_type: 'DEFAULT',
          max_single_stock_pct: 15.0,
          max_sector_pct: 35.0,
          hard_stop_loss_pct: 2.0,
          updated_at: new Date(),
        },
      ],
    ]),
    chatMessages: [],
    evalFeedbacks: [],
    bctcRecords: [],
    cascadeOutbox: [],
    refreshTokens: [],
    nextAuditId: 1,
  };

  const db = {
    _state: state,
    $executeRawUnsafe: async () => 1,
    $transaction: async (fn) => fn(db),

    user: {
      count: async () => state.users.size,
      findUnique: async ({ where, include }) => {
        let found = null;
        if (where.id) found = state.users.get(where.id) ?? null;
        else if (where.email) {
          for (const u of state.users.values()) {
            if (u.email === where.email) {
              found = u;
              break;
            }
          }
        }
        if (!found) return null;
        const copy = { ...found };
        if (include?.adminCredentials) {
          copy.adminCredentials = state.adminCredentials.filter(
            (c) => c.userId === found.id && c.isActive,
          );
        }
        return copy;
      },
      findMany: async ({ where, take = 30 } = {}) => {
        let rows = Array.from(state.users.values());
        if (where?.cashBalance?.lt !== undefined) {
          rows = rows.filter((u) => Number(u.cashBalance) < where.cashBalance.lt);
        }
        return rows.slice(0, take).map((u) => ({
          ...u,
          adminCredentials: state.adminCredentials.filter((c) => c.userId === u.id && c.isActive),
          _count: { orders: 0, positions: 0, chatSessions: 0 },
        }));
      },
      update: async ({ where, data }) => {
        const existing = state.users.get(where.id);
        if (!existing) throw new Error('User not found');
        const updated = { ...existing, ...data };
        state.users.set(where.id, updated);
        return updated;
      },
    },

    refreshToken: {
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const rt of state.refreshTokens) {
          if (rt.userId === where.userId && rt.isRevoked === false) {
            Object.assign(rt, data);
            count += 1;
          }
        }
        return { count };
      },
    },

    adminCredential: {
      findMany: async ({ where }) =>
        state.adminCredentials.filter(
          (c) =>
            c.userId === where.userId &&
            (where.credentialType ? c.credentialType === where.credentialType : true) &&
            (where.isActive !== undefined ? c.isActive === where.isActive : true),
        ),
      findFirst: async ({ where }) =>
        state.adminCredentials.find(
          (c) =>
            c.userId === where.userId &&
            c.credentialType === where.credentialType &&
            c.credentialId === where.credentialId &&
            c.isActive === where.isActive,
        ) ?? null,
      create: async ({ data }) => {
        const row = {
          id: crypto.randomUUID(),
          signCount: 0,
          transports: [],
          isActive: true,
          lastUsedAt: null,
          createdAt: new Date(),
          ...data,
        };
        state.adminCredentials.push(row);
        return row;
      },
      update: async ({ where, data }) => {
        const row = state.adminCredentials.find((c) => c.id === where.id);
        if (!row) throw new Error('Credential not found');
        if (data.signCount?.increment) {
          row.signCount += data.signCount.increment;
        } else if (typeof data.signCount === 'number') {
          row.signCount = data.signCount;
        }
        if (data.lastUsedAt) row.lastUsedAt = data.lastUsedAt;
        return row;
      },
    },

    adminAuditLog: {
      findFirst: async ({ orderBy } = {}) => {
        if (state.adminAuditLogs.length === 0) return null;
        return orderBy?.id === 'desc'
          ? state.adminAuditLogs[state.adminAuditLogs.length - 1]
          : state.adminAuditLogs[0];
      },
      findMany: async ({ orderBy, take } = {}) => {
        let list = [...state.adminAuditLogs];
        const isDesc =
          orderBy?.id === 'desc' ||
          (Array.isArray(orderBy) && orderBy[0]?.createdAt === 'desc');
        if (isDesc) list.reverse();
        if (take) list = list.slice(0, take);
        return list;
      },
      create: async ({ data }) => {
        const isNullSentinel =
          data.diffSummary === null ||
          data.diffSummary === undefined ||
          ['DbNull', 'JsonNull', 'AnyNull'].includes(data.diffSummary?.constructor?.name);
        const row = {
          id: state.nextAuditId++,
          ...data,
          diffSummary: isNullSentinel ? null : JSON.parse(JSON.stringify(data.diffSummary)),
        };
        state.adminAuditLogs.push(row);
        return row;
      },
    },

    adminApprovalRequest: {
      count: async ({ where } = {}) =>
        state.adminApprovals.filter((a) => (!where?.status || a.status === where.status)).length,
      findUnique: async ({ where }) =>
        state.adminApprovals.find((a) => a.id === where.id) ?? null,
      findMany: async () =>
        [...state.adminApprovals].reverse().map((a) => ({
          ...a,
          maker: state.users.get(a.makerId) ?? { email: 'maker@aiinvest.vn', role: 'QUANT_OPS' },
          checker: a.checkerId ? state.users.get(a.checkerId) ?? null : null,
        })),
      create: async ({ data }) => {
        const isBeforeNull =
          data.payloadBefore === null ||
          data.payloadBefore === undefined ||
          ['DbNull', 'JsonNull', 'AnyNull'].includes(data.payloadBefore?.constructor?.name);
        const row = {
          id: crypto.randomUUID(),
          checkerId: null,
          checkerReason: null,
          resolvedAt: null,
          createdAt: new Date(),
          ...data,
          payloadBefore: isBeforeNull ? null : JSON.parse(JSON.stringify(data.payloadBefore)),
          payloadAfter: JSON.parse(JSON.stringify(data.payloadAfter)),
        };
        state.adminApprovals.push(row);
        return row;
      },
      update: async ({ where, data }) => {
        const row = state.adminApprovals.find((a) => a.id === where.id);
        if (!row) throw new Error('Approval not found');
        // Mirror PostgreSQL chk_admin_approval_four_eyes constraint!
        const nextChecker = data.checkerId !== undefined ? data.checkerId : row.checkerId;
        if (nextChecker && nextChecker === row.makerId) {
          throw new Error('chk_admin_approval_four_eyes violation: maker_id == checker_id');
        }
        Object.assign(row, data);
        return row;
      },
    },

    risk_limits: {
      findUnique: async ({ where }) => state.riskLimits.get(where.limit_type) ?? null,
      findMany: async () => Array.from(state.riskLimits.values()),
      upsert: async ({ where, create, update }) => {
        const existing = state.riskLimits.get(where.limit_type);
        if (!existing) {
          const created = { ...create };
          state.riskLimits.set(where.limit_type, created);
          return created;
        }
        const merged = { ...existing, ...update };
        state.riskLimits.set(where.limit_type, merged);
        return merged;
      },
    },

    governance_rules: { findMany: async () => [], findUnique: async () => null, update: async () => ({}) },
    portfolio_account: { findFirst: async () => null },
    risk_snapshots: { findFirst: async () => null },
    factor_ic_history: { findFirst: async () => null, findMany: async () => [] },
    violation_reports: { findMany: async () => [] },
    cio_resolutions: { findMany: async () => [] },
    stop_loss_events: { findMany: async () => [] },
    slippage_records: { findMany: async () => [] },

    chatMessage: {
      findMany: async () => state.chatMessages,
      findFirst: async ({ where }) => state.chatMessages.find((m) => m.id === where.id) ?? null,
    },
    sagChatEvalFeedback: {
      findMany: async () => state.evalFeedbacks,
      upsert: async ({ create, update, where }) => {
        const idx = state.evalFeedbacks.findIndex(
          (f) =>
            f.messageId === where.messageId_userId.messageId &&
            f.userId === where.messageId_userId.userId,
        );
        if (idx >= 0) {
          state.evalFeedbacks[idx] = { ...state.evalFeedbacks[idx], ...update };
          return state.evalFeedbacks[idx];
        }
        const row = { id: crypto.randomUUID(), createdAt: new Date(), ...create };
        state.evalFeedbacks.push(row);
        return row;
      },
    },
    bctc_pipeline_records: { findMany: async () => state.bctcRecords },
    sagMemoryCascadeOutbox: {
      count: async () => state.cascadeOutbox.filter((o) => o.status === 'PENDING').length,
      findMany: async () => state.cascadeOutbox.filter((o) => o.status === 'PENDING'),
    },

    aiUsageLedger: {
      create: async ({ data }) => {
        const row = { id: crypto.randomUUID(), createdAt: new Date(), ...data };
        state.aiUsageLedger.push(row);
        return row;
      },
      findMany: async () =>
        state.aiUsageLedger.map((r) => ({
          ...r,
          user: r.userId ? state.users.get(r.userId) ?? null : null,
        })),
      aggregate: async () => ({
        _sum: { promptTokens: 0, completionTokens: 0, reasoningTokens: 0, estimatedCostUsd: 0 },
      }),
      groupBy: async () => [],
    },

    order: { count: async () => 0, findMany: async () => [] },
    post: { findMany: async () => [], delete: async () => ({}) },
    comment: { findMany: async () => [], deleteMany: async () => ({}), delete: async () => ({}) },
  };

  return db;
}

const memPrisma = createInMemoryPrisma();
require.cache[require.resolve('../../dist/config/database')] = {
  loaded: true,
  exports: { __esModule: true, default: memPrisma },
};

const adminCrypto = require('../../dist/modules/admin/admin.crypto');
const { estimateAiCostUsd } = require('../../dist/modules/admin/adminFinops.service');
const adminRoutes = require('../../dist/modules/admin/admin.routes').default;

function extractCookiePair(res) {
  const setCookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  for (const raw of setCookies) {
    const first = raw.split(';')[0];
    if (first.startsWith('aiinvest_admin_sid=') || first.startsWith('__Host-aiinvest_admin_sid=')) {
      return first;
    }
  }
  return null;
}

// ── Layer 1: Pure Cryptographic, WebAuthn & FinOps Unit Invariants ─────────

test('L1: AES-256-GCM TOTP encryption round-trips and rejects tampered auth tags', () => {
  const secret = adminCrypto.generateTotpSecretBase32();
  const encrypted = adminCrypto.encryptTotpSecret(secret);
  assert.notEqual(encrypted.ciphertext, secret);
  const decrypted = adminCrypto.decryptTotpSecret(encrypted);
  assert.equal(decrypted, secret);

  const code = adminCrypto.computeTotpCode(secret, 1_700_000_000_000);
  assert.equal(adminCrypto.verifyTotpCode(secret, code, 1_700_000_000_000), true);
  assert.equal(adminCrypto.verifyTotpCode(secret, '000000', 1_700_000_000_000), code === '000000');

  assert.throws(() => {
    adminCrypto.decryptTotpSecret({
      ...encrypted,
      authTag: Buffer.alloc(16, 7).toString('base64url'),
    });
  });
});

test('L1: WebAuthn ES256 assertion verifies real P-256 hardware signature and catches cloned signCount', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const spkiDer = publicKey.export({ format: 'der', type: 'spki' });
  const pem = adminCrypto.spkiBase64UrlToPem(Buffer.from(spkiDer).toString('base64url'));

  const challenge = crypto.randomBytes(32).toString('base64url');
  const clientDataBytes = Buffer.from(
    JSON.stringify({
      type: 'webauthn.get',
      challenge,
      origin: 'http://localhost:3000',
    }),
    'utf8',
  );

  const rpIdHash = crypto.createHash('sha256').update('localhost', 'utf8').digest();
  const flags = Buffer.from([0x05]); // UP (0x01) + UV (0x04)
  const signCountBuf = Buffer.alloc(4);
  signCountBuf.writeUInt32BE(12, 0);
  const authData = Buffer.concat([rpIdHash, flags, signCountBuf]);

  const clientHash = crypto.createHash('sha256').update(clientDataBytes).digest();
  const signature = crypto.sign('sha256', Buffer.concat([authData, clientHash]), privateKey);

  const ok = adminCrypto.verifyWebAuthnAssertion({
    expectedChallenge: challenge,
    expectedOriginList: ['http://localhost:3000'],
    expectedRpId: 'localhost',
    publicKeyPem: pem,
    coseAlgorithm: -7,
    previousSignCount: 11,
    clientDataJSONBase64Url: clientDataBytes.toString('base64url'),
    authenticatorDataBase64Url: authData.toString('base64url'),
    signatureBase64Url: signature.toString('base64url'),
  });
  assert.equal(ok.newSignCount, 12);
  assert.equal(ok.userVerified, true);

  // Replay / Cloned authenticator with non-increasing signCount MUST fail closed
  assert.throws(() => {
    adminCrypto.verifyWebAuthnAssertion({
      expectedChallenge: challenge,
      expectedOriginList: ['http://localhost:3000'],
      expectedRpId: 'localhost',
      publicKeyPem: pem,
      coseAlgorithm: -7,
      previousSignCount: 12,
      clientDataJSONBase64Url: clientDataBytes.toString('base64url'),
      authenticatorDataBase64Url: authData.toString('base64url'),
      signatureBase64Url: signature.toString('base64url'),
    });
  }, /WEBAUTHN_CLONED_AUTHENTICATOR/);
});

test('L1: FinOps pricing discounts cached prompt tokens accurately', () => {
  const uncachedCost = estimateAiCostUsd({
    model: 'deepseek-ai/DeepSeek-V4-Flash-0731',
    promptTokens: 1_000_000,
    cachedTokens: 0,
    completionTokens: 0,
  });
  const cachedCost = estimateAiCostUsd({
    model: 'deepseek-ai/DeepSeek-V4-Flash-0731',
    promptTokens: 1_000_000,
    cachedTokens: 800_000,
    completionTokens: 0,
  });
  assert.equal(uncachedCost, 0.14);
  assert.ok(cachedCost < uncachedCost);
});

// ── Layer 2: Config, Nginx & Rule 06 Separation Parity Contract ────────────

test('L2: Environment templates, Docker Compose, and Nginx stay in strict parity without touching Rule 06', () => {
  const repoRoot = path.resolve(__dirname, '../../..');
  const envExample = fs.readFileSync(path.join(repoRoot, '.env.example'), 'utf8');
  const envProd = fs.readFileSync(path.join(repoRoot, '.env.production.example'), 'utf8');
  const compose = fs.readFileSync(path.join(repoRoot, 'docker-compose.yml'), 'utf8');
  const nginx = fs.readFileSync(path.join(repoRoot, 'nginx/nginx.conf'), 'utf8');
  const migrationSql = fs.readFileSync(
    path.join(repoRoot, 'back-end/prisma/migrations/20261128200000_sovereign_admin_control_plane/migration.sql'),
    'utf8',
  );

  for (const key of ['ADMIN_MFA_ENCRYPTION_KEY', 'ADMIN_WEBAUTHN_RP_ID']) {
    assert.match(envExample, new RegExp(`^${key}=`, 'm'));
    assert.match(envProd, new RegExp(`^${key}=`, 'm'));
    assert.match(compose, new RegExp(key));
  }

  // Rule 06 check: ai-engine block in compose must have 0 SAG dependencies
  const aiEngineCompose = compose.split('  ai-engine:')[1].split('  backend:')[0];
  assert.equal(aiEngineCompose.includes('sag-api'), false);

  // Nginx hardening checks
  assert.match(nginx, /location \/api\/v1\/admin\/auth\//);
  assert.match(nginx, /Cache-Control "private, no-store, max-age=0"/);
  assert.match(nginx, /X-Robots-Tag "noindex, nofollow"/);

  // PostgreSQL immutable trigger & 4-eyes CHECK constraint present in migration
  assert.match(migrationSql, /trg_admin_audit_logs_immutable/);
  assert.match(migrationSql, /chk_admin_approval_four_eyes/);
});

// ── Layer 3: Full User-Journey & Adversarial HTTP Vertical Slice E2E ───────

test('L3: End-to-End Zero-Trust Auth, CSRF, RBAC, Step-Up Sudo, 4-Eyes Maker-Checker, Honest G1-G5 & Ledger Tamper Detection', async (t) => {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/admin', adminRoutes);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());

  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}/api/v1/admin`;

  // Seed accounts: 1 ordinary USER, 1 AUDITOR_RO, 1 QUANT_OPS (Maker), 1 SUPER_ADMIN (Checker)
  const passwordHash = await bcrypt.hash('StrongAdminPass!2026', 10);
  const totpSecretQuant = adminCrypto.generateTotpSecretBase32();
  const totpSecretSuper = adminCrypto.generateTotpSecretBase32();
  const totpSecretAudit = adminCrypto.generateTotpSecretBase32();

  const seedAdmin = (id, email, role, secret) => {
    memPrisma._state.users.set(id, {
      id,
      email,
      passwordHash,
      displayName: role,
      role,
      status: 'ACTIVE',
      aiDailyTokenQuota: 250000,
      cashBalance: 1000000000,
      lastLoginAt: null,
      createdAt: new Date(),
    });
    if (secret) {
      const enc = adminCrypto.encryptTotpSecret(secret);
      memPrisma._state.adminCredentials.push({
        id: crypto.randomUUID(),
        userId: id,
        credentialType: 'TOTP',
        label: 'Test TOTP',
        totpCiphertext: enc.ciphertext,
        totpIv: enc.iv,
        totpAuthTag: enc.authTag,
        signCount: 0,
        transports: [],
        isActive: true,
        lastUsedAt: null,
        createdAt: new Date(),
      });
    }
  };

  seedAdmin('usr-normal', 'trader@gmail.com', 'USER', null);
  seedAdmin('usr-nomfa', 'nomfa@aiinvest.vn', 'QUANT_OPS', null);
  seedAdmin('usr-auditor', 'auditor@aiinvest.vn', 'AUDITOR_RO', totpSecretAudit);
  seedAdmin('usr-quant', 'quant@aiinvest.vn', 'QUANT_OPS', totpSecretQuant);
  seedAdmin('usr-super', 'super@aiinvest.vn', 'SUPER_ADMIN', totpSecretSuper);

  // 1. Ordinary USER rejected with 403 ADMIN_ACCESS_FORBIDDEN
  const normalRes = await fetch(`${baseUrl}/auth/challenge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'trader@gmail.com', password: 'StrongAdminPass!2026' }),
  });
  assert.equal(normalRes.status, 403);
  assert.equal((await normalRes.json()).code, 'ADMIN_ACCESS_FORBIDDEN');

  // 2. Admin without enrolled MFA rejected fail-closed with 403 ADMIN_MFA_NOT_ENROLLED
  const noMfaRes = await fetch(`${baseUrl}/auth/challenge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'nomfa@aiinvest.vn', password: 'StrongAdminPass!2026' }),
  });
  assert.equal(noMfaRes.status, 403);
  assert.equal((await noMfaRes.json()).code, 'ADMIN_MFA_NOT_ENROLLED');

  // Helper to complete 2-step MFA login over HTTP
  const loginWithTotp = async (email, totpSecret) => {
    const cRes = await fetch(`${baseUrl}/auth/challenge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'StrongAdminPass!2026' }),
    });
    assert.equal(cRes.status, 200);
    const { challengeId } = await cRes.json();

    const vRes = await fetch(`${baseUrl}/auth/verify-totp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challengeId, code: adminCrypto.computeTotpCode(totpSecret) }),
    });
    assert.equal(vRes.status, 200);
    const cookie = extractCookiePair(vRes);
    assert.ok(cookie, 'HttpOnly admin session cookie must be issued');
    const body = await vRes.json();
    return { cookie, csrfToken: body.session.csrfToken, session: body.session };
  };

  const auditor = await loginWithTotp('auditor@aiinvest.vn', totpSecretAudit);
  const quant = await loginWithTotp('quant@aiinvest.vn', totpSecretQuant);
  const superAdmin = await loginWithTotp('super@aiinvest.vn', totpSecretSuper);

  // 3. CSRF & Evil Origin Defense
  const missingCsrfRes = await fetch(`${baseUrl}/feature-flags`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Cookie: superAdmin.cookie },
    body: JSON.stringify({ researchMaxConcurrency: 8 }),
  });
  assert.equal(missingCsrfRes.status, 403);
  assert.equal((await missingCsrfRes.json()).code, 'ADMIN_CSRF_TOKEN_INVALID');

  const evilOriginRes = await fetch(`${baseUrl}/feature-flags`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Cookie: superAdmin.cookie,
      'X-Admin-CSRF': superAdmin.csrfToken,
      Origin: 'https://evil-attacker.example',
    },
    body: JSON.stringify({ researchMaxConcurrency: 8 }),
  });
  assert.equal(evilOriginRes.status, 403);
  assert.equal((await evilOriginRes.json()).code, 'ADMIN_CSRF_ORIGIN_DENIED');

  // 4. RBAC Least-Privilege Enforcement (AUDITOR_RO can read, cannot unmask PII or propose rules)
  const audOverview = await fetch(`${baseUrl}/overview`, { headers: { Cookie: auditor.cookie } });
  assert.equal(audOverview.status, 200);
  const overviewBody = await audOverview.json();
  assert.ok(overviewBody.pgInternals, 'Enriched Executive Overview must expose PostgreSQL internals');
  assert.ok(Array.isArray(overviewBody.platformPulseSeries), 'Overview must expose platformPulseSeries');

  // Verify dedicated Token AI & Orders Analytics endpoints (RBAC + telemetry aggregation)
  const tokAnalyticsRes = await fetch(`${baseUrl}/tokens/analytics?source=ALL`, {
    headers: { Cookie: auditor.cookie },
  });
  assert.equal(tokAnalyticsRes.status, 200);
  const tokAnalytics = await tokAnalyticsRes.json();
  assert.ok(Array.isArray(tokAnalytics.calendarDays));
  assert.ok(Array.isArray(tokAnalytics.userBreakdown));

  const ordAnalyticsRes = await fetch(`${baseUrl}/orders/analytics?userId=ALL`, {
    headers: { Cookie: auditor.cookie },
  });
  assert.equal(ordAnalyticsRes.status, 200);
  const ordAnalytics = await ordAnalyticsRes.json();
  assert.ok(Array.isArray(ordAnalytics.usersWithTrading));
  assert.ok(Array.isArray(ordAnalytics.dailyOrderFlow));

  const audUnmask = await fetch(`${baseUrl}/users/usr-normal/unmask-pii`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: auditor.cookie,
      'X-Admin-CSRF': auditor.csrfToken,
    },
    body: JSON.stringify({ reason: 'Unauthorized attempt by read-only auditor' }),
  });
  assert.equal(audUnmask.status, 403);
  assert.equal((await audUnmask.json()).code, 'ADMIN_INSUFFICIENT_PERMISSION');

  // 5. Honest Rule 08 SAG Gate Accounting: 0 turns -> UNMEASURED (never fake 100%)
  const emptySagRes = await fetch(`${baseUrl}/sag`, { headers: { Cookie: auditor.cookie } });
  assert.equal(emptySagRes.status, 200);
  const emptySag = await emptySagRes.json();
  const g3Empty = emptySag.gates.find((g) => g.id === 'G3');
  assert.equal(g3Empty.valuePct, null);
  assert.equal(g3Empty.status, 'UNMEASURED');

  // Seed 1 research turn with 3 verified citations + 1 Stage-7 rejected citation -> G1 MUST be 75%, NOT 100%!
  memPrisma._state.chatMessages.push({
    id: crypto.randomUUID(),
    sessionId: crypto.randomUUID(),
    role: 'assistant',
    type: 'research_chat_v2',
    content: 'Phân tích biên lợi nhuận gộp HPG quý 3.',
    createdAt: new Date(),
    session: { title: 'HPG Q3', user: { email: 'trader@gmail.com' } },
    metadata: {
      mode: 'RESEARCH_CHAT_V2',
      primary_ticker: 'HPG',
      citations: [{ verified: true }, { verified: true }, { verified: true }],
      rejected_citations: [{ citation_id: 'C99', rejection_reason: 'HALLUCINATED_CITATION_ID' }],
      declared_blindspots: ['HALLUCINATED_CITATION_ID'],
    },
  });

  const seededSagRes = await fetch(`${baseUrl}/sag`, { headers: { Cookie: auditor.cookie } });
  const seededSag = await seededSagRes.json();
  const g1Seeded = seededSag.gates.find((g) => g.id === 'G1');
  assert.equal(g1Seeded.valuePct, 75);
  assert.equal(g1Seeded.status, 'FAIL');
  assert.equal(seededSag.triageQueue.length, 1);

  // 6. Maker-Checker 4-Eyes Enforcement + Payload-Bound Step-Up Sudo
  const propRes = await fetch(`${baseUrl}/approvals`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: quant.cookie,
      'X-Admin-CSRF': quant.csrfToken,
    },
    body: JSON.stringify({
      actionType: 'RISK_LIMIT_UPDATE',
      targetResource: 'DEFAULT',
      reason: 'Giảm trần tỷ trọng đơn mã xuống 12.5% phòng biến động vĩ mô.',
      payloadAfter: { maxSingleStockPct: 12.5 },
    }),
  });
  assert.equal(propRes.status, 201);
  const proposal = await propRes.json();

  const obtainStepUpToken = async (adminCtx, totpSecret, actionType, payload) => {
    const sc = await fetch(`${baseUrl}/auth/step-up/challenge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: adminCtx.cookie,
        'X-Admin-CSRF': adminCtx.csrfToken,
      },
      body: JSON.stringify({ actionType, payload }),
    });
    assert.equal(sc.status, 200);
    const { challengeId } = await sc.json();
    const sv = await fetch(`${baseUrl}/auth/step-up/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: adminCtx.cookie,
        'X-Admin-CSRF': adminCtx.csrfToken,
      },
      body: JSON.stringify({
        challengeId,
        method: 'TOTP',
        code: adminCrypto.computeTotpCode(totpSecret),
      }),
    });
    assert.equal(sv.status, 200);
    return (await sv.json()).stepUpToken;
  };

  // 6a. Calling resolve WITHOUT Step-Up token returns 428 STEP_UP_SUDO_REQUIRED
  const resolveBody = { decision: 'APPROVE', checkerReason: 'Đồng ý hạ trần rủi ro đơn mã.' };
  const noSudoRes = await fetch(`${baseUrl}/approvals/${proposal.id}/resolve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: superAdmin.cookie,
      'X-Admin-CSRF': superAdmin.csrfToken,
    },
    body: JSON.stringify(resolveBody),
  });
  assert.equal(noSudoRes.status, 428);

  // 6b. Maker attempting to self-approve their OWN proposal -> 403 MAKER_CANNOT_SELF_APPROVE
  const makerStepUp = await obtainStepUpToken(quant, totpSecretQuant, 'FOUR_EYES_RESOLVE', {
    id: proposal.id,
    ...resolveBody,
  });
  const selfApproveRes = await fetch(`${baseUrl}/approvals/${proposal.id}/resolve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: quant.cookie,
      'X-Admin-CSRF': quant.csrfToken,
      'X-Admin-StepUp-Token': makerStepUp,
    },
    body: JSON.stringify(resolveBody),
  });
  assert.equal(selfApproveRes.status, 403);
  assert.equal((await selfApproveRes.json()).code, 'MAKER_CANNOT_SELF_APPROVE');

  // 6c. Payload-mismatch Step-Up token (signed for REJECT, sent with APPROVE) -> 403
  const wrongBoundToken = await obtainStepUpToken(superAdmin, totpSecretSuper, 'FOUR_EYES_RESOLVE', {
    id: proposal.id,
    decision: 'REJECT',
    checkerReason: 'Different payload',
  });
  const mismatchRes = await fetch(`${baseUrl}/approvals/${proposal.id}/resolve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: superAdmin.cookie,
      'X-Admin-CSRF': superAdmin.csrfToken,
      'X-Admin-StepUp-Token': wrongBoundToken,
    },
    body: JSON.stringify(resolveBody),
  });
  assert.equal(mismatchRes.status, 403);

  // 6d. Distinct Checker (SUPER_ADMIN) with exact payload-bound Step-Up token -> 200 APPROVED_EXECUTED!
  const checkerStepUp = await obtainStepUpToken(superAdmin, totpSecretSuper, 'FOUR_EYES_RESOLVE', {
    id: proposal.id,
    ...resolveBody,
  });
  const okApproveRes = await fetch(`${baseUrl}/approvals/${proposal.id}/resolve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Cookie: superAdmin.cookie,
      'X-Admin-CSRF': superAdmin.csrfToken,
      'X-Admin-StepUp-Token': checkerStepUp,
    },
    body: JSON.stringify(resolveBody),
  });
  assert.equal(okApproveRes.status, 200);
  assert.equal(Number(memPrisma._state.riskLimits.get('DEFAULT').max_single_stock_pct), 12.5);

  // 7. Cryptographic SHA-256 Chain Verification & 1-Bit Tamper Detection
  const verifyCleanRes = await fetch(`${baseUrl}/security/verify-chains`, {
    method: 'POST',
    headers: {
      Cookie: superAdmin.cookie,
      'X-Admin-CSRF': superAdmin.csrfToken,
    },
  });
  assert.equal(verifyCleanRes.status, 200);
  const cleanReport = await verifyCleanRes.json();
  assert.equal(cleanReport.adminControlLedger.isValid, true);
  assert.ok(cleanReport.adminControlLedger.recordsChecked >= 5);

  // Simulate direct storage tampering on block #2
  memPrisma._state.adminAuditLogs[1].action = 'TAMPERED_ACTION_NAME';
  const verifyTamperedRes = await fetch(`${baseUrl}/security/verify-chains`, {
    method: 'POST',
    headers: {
      Cookie: superAdmin.cookie,
      'X-Admin-CSRF': superAdmin.csrfToken,
    },
  });
  const tamperedReport = await verifyTamperedRes.json();
  assert.equal(tamperedReport.adminControlLedger.isValid, false);
  assert.equal(tamperedReport.adminControlLedger.tamperedBlockId, 2);
});
