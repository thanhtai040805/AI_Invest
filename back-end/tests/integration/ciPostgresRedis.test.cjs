/**
 * Real PostgreSQL + Redis Integration Smoke Test (CI Ephemeral Service Containers)
 *
 * Unlike mocked unit/service tests, this suite runs directly against a real
 * TimescaleDB/PostgreSQL instance (after `prisma migrate deploy`) and a real Redis
 * instance with ZERO Prisma or Redis mocks. It validates:
 *   1. Real PostgreSQL connectivity & presence of all migrated core + Virtual Arena tables
 *   2. Real Redis connectivity & cache round-trip
 *   3. Real SQL execution of Virtual Arena (`UNNEST + CROSS JOIN LATERAL`), Notifications
 *      (`dedupe_key` unique idempotency), Replay entitlements, and removed reset route (404)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

const { config } = require('../../dist/config');
const prisma = require('../../dist/config/database').default;
const { redisService } = require('../../dist/services/redis.service');
const { ReadinessState, createReadinessHandler } = require('../../dist/services/readiness.service');
const { notificationsService } = require('../../dist/modules/notifications/notifications.service');
const arenaRoutes = require('../../dist/modules/arena/arena.routes').default;
const notificationsRoutes = require('../../dist/modules/notifications/notifications.routes').default;
const replayRoutes = require('../../dist/modules/replay/replay.routes').default;
const portfolioRoutes = require('../../dist/modules/portfolio/portfolio.routes').default;

test('Real PostgreSQL + Redis integration: schema migrations, cache round-trip, and live HTTP routes', async () => {
  const uniqueSuffix = crypto.randomBytes(6).toString('hex');
  const testEmail = `ci-integration-${uniqueSuffix}@local.invalid`;
  const cacheKey = `ci:integration:probe:${uniqueSuffix}`;
  let createdUserId = null;

  const readinessState = new ReadinessState();
  const app = express();
  app.use(express.json());
  app.get(
    '/api/ready',
    createReadinessHandler({
      checkPostgres: async () => {
        await prisma.$queryRaw`SELECT 1`;
      },
      isRedisConnected: () => redisService.isConnected(),
      state: readinessState,
    }),
  );
  app.use('/api/v1/arena', arenaRoutes);
  app.use('/api/v1/notifications', notificationsRoutes);
  app.use('/api/v1/replay', replayRoutes);
  app.use('/api/v1/portfolio', portfolioRoutes);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}/api/v1`;

  try {
    // 1. Verify real PostgreSQL migrated tables exist (zero mocks)
    const expectedTables = [
      'users',
      'positions',
      'orders',
      'portfolio_nav_history',
      'notifications',
      'portfolio_dividend_payouts',
      'market_replay_runs',
      'chart_drawings',
    ];
    const tableRows = await prisma.$queryRaw`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = ANY(${expectedTables}::text[])
    `;
    const found = new Set(tableRows.map((r) => r.table_name));
    for (const tbl of expectedTables) {
      assert.ok(found.has(tbl), `Expected migrated table "${tbl}" to exist in PostgreSQL`);
    }

    // 2. Verify real Redis connection & JSON cache round-trip
    await redisService.connect();
    assert.equal(redisService.isConnected(), true, 'Redis should connect to ephemeral CI Redis');
    const redisClient = redisService.getClient();
    await redisClient.set(cacheKey, JSON.stringify({ ok: true, id: uniqueSuffix }), 'EX', 30);
    const cachedBack = await redisService.getCache(cacheKey);
    assert.deepEqual(cachedBack, { ok: true, id: uniqueSuffix });
    await redisClient.del(cacheKey);

    // 3. Create real user row in PostgreSQL and sign valid JWT
    const user = await prisma.user.create({
      data: {
        email: testEmail,
        passwordHash: 'ci-integration-not-for-login',
        displayName: `CI Smoke ${uniqueSuffix}`,
        status: 'ACTIVE',
        role: 'USER',
        cashBalance: 1_000_000_000,
        arenaPublic: true,
      },
      select: { id: true },
    });
    createdUserId = user.id;
    const token = jwt.sign({ userId: createdUserId, type: 'access' }, config.jwt.accessSecret, {
      expiresIn: '15m',
    });
    const authHeaders = { Authorization: `Bearer ${token}` };

    // 4. Verify real Notifications dedupe idempotency against Postgres unique index
    const dedupeKey = `ci-dedupe-${uniqueSuffix}`;
    const n1 = await notificationsService.createNotification({
      userId: createdUserId,
      category: 'SYSTEM',
      type: 'CI_INTEGRATION_TEST',
      title: 'Kiểm thử tích hợp CI',
      body: 'Xác minh bảng notifications và dedupe_key trên PostgreSQL thật.',
      link: '/arena',
      dedupeKey,
    });
    const n2 = await notificationsService.createNotification({
      userId: createdUserId,
      category: 'SYSTEM',
      type: 'CI_INTEGRATION_TEST',
      title: 'Kiểm thử tích hợp CI (duplicate)',
      body: 'Bản ghi trùng dedupe_key phải được bỏ qua an toàn.',
      link: '/arena',
      dedupeKey,
    });
    assert.equal(n1.created, true, 'First notification should persist to Postgres');
    assert.ok(n1.notification && n1.notification.id, 'First notification should return created DTO');
    assert.equal(n2.created, false, 'Duplicate dedupe_key must be skipped idempotently');

    const notifRes = await fetch(`${base}/notifications?limit=10`, { headers: authHeaders });
    assert.equal(notifRes.status, 200);
    const notifJson = await notifRes.json();
    assert.equal(notifJson.unreadCount, 1);

    // 5. Verify real Arena SQL (UNNEST + CROSS JOIN LATERAL) on real PostgreSQL 18 + Redis
    const lbRes = await fetch(`${base}/arena/leaderboard?period=30d&sortBy=risk&limit=10`, {
      headers: authHeaders,
    });
    assert.equal(lbRes.status, 200);
    const lbJson = await lbRes.json();
    assert.equal(lbJson.sortBy, 'risk');
    assert.ok(Array.isArray(lbJson.entries) && lbJson.entries.length >= 1);

    const h2hRes = await fetch(`${base}/arena/head-to-head?period=30d`, { headers: authHeaders });
    assert.equal(h2hRes.status, 200);
    const h2hJson = await h2hRes.json();
    assert.equal(h2hJson.opponent.isAiFund, true);

    const rivalAiRes = await fetch(`${base}/arena/rival/AI_12_AGENTS_FUND?period=all`, {
      headers: authHeaders,
    });
    assert.equal(rivalAiRes.status, 200);
    const rivalAiJson = await rivalAiRes.json();
    assert.equal(rivalAiJson.lockedDetail, false);

    // 6. Verify real Replay entitlements & permanently disabled portfolio reset endpoint
    const replayEntRes = await fetch(`${base}/replay/entitlements`, { headers: authHeaders });
    assert.equal(replayEntRes.status, 200);
    const replayEntJson = await replayEntRes.json();
    assert.equal(replayEntJson.planCode, 'FREE');
    assert.equal(replayEntJson.dailyLimit, 3);

    const resetRes = await fetch(`${base}/portfolio/reset`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(resetRes.status, 404, 'Virtual account reset route must remain permanently disabled');

    // 7. Verify real Readiness Probe against live PostgreSQL 18 + Redis 7 and draining transition
    const readyRes = await fetch(`http://127.0.0.1:${port}/api/ready`);
    assert.equal(readyRes.status, 200);
    const readyJson = await readyRes.json();
    assert.equal(readyJson.status, 'ready');
    assert.equal(readyJson.checks.postgres, 'ok');
    assert.equal(readyJson.checks.redis, 'connected');

    readinessState.beginDrain();
    const drainRes = await fetch(`http://127.0.0.1:${port}/api/ready`);
    assert.equal(drainRes.status, 503);
    const drainJson = await drainRes.json();
    assert.equal(drainJson.status, 'draining');
  } finally {
    if (createdUserId) {
      await prisma.notification.deleteMany({ where: { userId: createdUserId } }).catch(() => {});
      await prisma.user
        .update({
          where: { id: createdUserId },
          data: { arenaPublic: false },
        })
        .catch(() => {});
    }
    await new Promise((resolve) => server.close(resolve));
    await redisService.disconnect().catch(() => {});
    await prisma.$disconnect().catch(() => {});
  }
});
