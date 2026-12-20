/**
 * Layer 1 + Layer 2 + Layer 3 Verification for Notifications Center:
 * - L1: link sanitization (blocks javascript:/open redirects), symbol normalization, HOSE T+2.5 unlock math
 * - L2: NotificationsService persistence, P2002 dedupe idempotency, socket push, IDOR protection
 * - L3: Real Express router (/api/v1/notifications) with JWT auth, 401 fail-closed, 400 invalid UUID, read/delete flow
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const express = require('express');
const jwt = require('jsonwebtoken');

const { config } = require('../../dist/config');
const prisma = require('../../dist/config/database').default;
const {
  NotificationsService,
  sanitizeNotificationLink,
  normalizeNotificationSymbol,
  computeHoseT25UnlockAt,
} = require('../../dist/modules/notifications/notifications.service');
const notificationsRoutes = require('../../dist/modules/notifications/notifications.routes').default;

function signToken(userId) {
  return jwt.sign({ userId }, config.jwt.accessSecret, { expiresIn: '1h' });
}

test('L1 Notifications helpers: link sanitizer, symbol normalizer, HOSE T+2.5 weekday skip', () => {
  assert.equal(sanitizeNotificationLink('/trade?symbol=FPT'), '/trade?symbol=FPT');
  assert.equal(sanitizeNotificationLink('//evil.com/phish'), null);
  assert.equal(sanitizeNotificationLink('javascript:alert(1)'), null);
  assert.equal(sanitizeNotificationLink('https://external.example'), null);

  assert.equal(normalizeNotificationSymbol(' hpg '), 'HPG');
  assert.equal(normalizeNotificationSymbol('<script>'), null);

  // Friday 2026-12-18 10:00 ICT (03:00 UTC) -> +2 weekdays skips Sat/Sun -> Tuesday 2026-12-22 13:00 ICT (06:00 UTC)
  const fridayBuy = new Date('2026-12-18T03:00:00.000Z');
  const unlock = computeHoseT25UnlockAt(fridayBuy);
  assert.equal(unlock.toISOString(), '2026-12-22T06:00:00.000Z');
});

test('L2 NotificationsService: dedupe idempotency, socket push, category counts, and IDOR guard', async () => {
  const rows = [];
  const emitted = [];

  const db = {
    notification: {
      create: async ({ data }) => {
        if (data.dedupeKey && rows.some((r) => r.userId === data.userId && r.dedupeKey === data.dedupeKey)) {
          const err = new Error('Unique constraint failed');
          err.code = 'P2002';
          throw err;
        }
        const row = {
          id: crypto.randomUUID(),
          userId: data.userId,
          category: data.category,
          type: data.type,
          title: data.title,
          body: data.body,
          link: data.link ?? null,
          symbol: data.symbol ?? null,
          dedupeKey: data.dedupeKey ?? null,
          metadata: data.metadata ?? null,
          readAt: null,
          createdAt: new Date(Date.now() + rows.length * 1000),
        };
        rows.push(row);
        return row;
      },
      findMany: async ({ where, take }) => {
        return rows
          .filter((r) => r.userId === where.userId)
          .filter((r) => !where.category || r.category === where.category)
          .filter((r) => (where.readAt === null ? r.readAt === null : true))
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .slice(0, take);
      },
      groupBy: async ({ where }) => {
        const counts = new Map();
        for (const r of rows) {
          if (r.userId !== where.userId || r.readAt !== null) continue;
          counts.set(r.category, (counts.get(r.category) ?? 0) + 1);
        }
        return [...counts.entries()].map(([category, count]) => ({ category, _count: { _all: count } }));
      },
      findFirst: async ({ where }) => rows.find((r) => r.id === where.id && r.userId === where.userId) ?? null,
      update: async ({ where, data }) => {
        const target = rows.find((r) => r.id === where.id);
        Object.assign(target, data);
        return target;
      },
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const r of rows) {
          if (r.userId !== where.userId) continue;
          if (where.readAt === null && r.readAt !== null) continue;
          if (where.category && r.category !== where.category) continue;
          Object.assign(r, data);
          count++;
        }
        return { count };
      },
      deleteMany: async ({ where }) => {
        const before = rows.length;
        for (let i = rows.length - 1; i >= 0; i--) {
          if (rows[i].id === where.id && rows[i].userId === where.userId) rows.splice(i, 1);
        }
        return { count: before - rows.length };
      },
    },
    order: { findMany: async () => [] },
    position: { findMany: async () => [] },
    userSubscription: { findFirst: async () => null },
    market_regimes: { findFirst: async () => null },
  };

  const svc = new NotificationsService({
    db,
    emitFn: (userId, payload) => emitted.push({ userId, payload }),
  });

  await svc.notifyOrderEvent({
    userId: 'user-a',
    orderId: 'ord-1',
    symbol: 'fpt',
    side: 'BUY',
    status: 'FILLED',
    filledQuantity: 500,
    totalQuantity: 500,
    avgPrice: 132500,
  });
  // Duplicate order fill event must dedupe cleanly
  await svc.notifyOrderEvent({
    userId: 'user-a',
    orderId: 'ord-1',
    symbol: 'FPT',
    side: 'BUY',
    status: 'FILLED',
    filledQuantity: 500,
    totalQuantity: 500,
    avgPrice: 132500,
  });
  await svc.createNotification({
    userId: 'user-a',
    category: 'COMMUNITY',
    type: 'POST_COMMENT',
    title: 'Bình luận mới',
    body: 'Rất đồng tình với góc nhìn về FPT.',
    link: '/community',
  });

  assert.equal(emitted.length, 2);
  assert.equal(emitted[0].payload.symbol, 'FPT');

  const listed = await svc.listForUser('user-a');
  assert.equal(listed.unreadCount, 2);
  assert.equal(listed.categoryCounts.TRADE, 1);
  assert.equal(listed.categoryCounts.COMMUNITY, 1);

  // IDOR: user-b cannot mark read or delete user-a's notification
  await assert.rejects(() => svc.markRead('user-b', listed.items[0].id), { code: 'NOTIFICATION_NOT_FOUND' });
  await assert.rejects(() => svc.deleteNotification('user-b', listed.items[0].id), { code: 'NOTIFICATION_NOT_FOUND' });

  // Category-scoped markAllRead only clears TRADE
  const clearedTrade = await svc.markAllRead('user-a', 'TRADE');
  assert.equal(clearedTrade.updatedCount, 1);
  assert.equal(clearedTrade.unreadCount, 1);

  const afterDelete = await svc.deleteNotification('user-a', listed.items[0].id);
  assert.equal(afterDelete.unreadCount, 0);
});

test('L3 Notifications HTTP routes: auth fail-closed, UUID validation, list/read/read-all/delete', async () => {
  const userId = '11111111-1111-4111-8111-111111111111';
  const notifId = '22222222-2222-4222-8222-222222222222';
  const store = [
    {
      id: notifId,
      userId,
      category: 'BILLING',
      type: 'BILLING_ACTIVATED',
      title: 'Kích hoạt gói PRO thành công',
      body: 'Đã mở hạn mức tuần mới.',
      link: '/billing',
      symbol: null,
      dedupeKey: 'bill-1',
      metadata: null,
      readAt: null,
      createdAt: new Date(),
    },
  ];

  const originals = {
    userFindUnique: prisma.user.findUnique,
    notifFindMany: prisma.notification.findMany,
    notifGroupBy: prisma.notification.groupBy,
    notifFindFirst: prisma.notification.findFirst,
    notifUpdate: prisma.notification.update,
    notifUpdateMany: prisma.notification.updateMany,
    notifDeleteMany: prisma.notification.deleteMany,
    notifCreate: prisma.notification.create,
    orderFindMany: prisma.order.findMany,
    positionFindMany: prisma.position.findMany,
    subFindFirst: prisma.userSubscription.findFirst,
    regimeFindFirst: prisma.market_regimes.findFirst,
  };

  prisma.user.findUnique = async () => ({ id: userId, status: 'ACTIVE', role: 'USER' });
  prisma.order.findMany = async () => [];
  prisma.position.findMany = async () => [];
  prisma.userSubscription.findFirst = async () => null;
  prisma.market_regimes.findFirst = async () => null;
  prisma.notification.create = async () => store[0];
  prisma.notification.findMany = async ({ where }) =>
    store.filter((r) => r.userId === where.userId && (!where.category || r.category === where.category));
  prisma.notification.groupBy = async ({ where }) => {
    const unread = store.filter((r) => r.userId === where.userId && r.readAt === null);
    return unread.length ? [{ category: 'BILLING', _count: { _all: unread.length } }] : [];
  };
  prisma.notification.findFirst = async ({ where }) =>
    store.find((r) => r.id === where.id && r.userId === where.userId) ?? null;
  prisma.notification.update = async ({ where, data }) => {
    const row = store.find((r) => r.id === where.id);
    Object.assign(row, data);
    return row;
  };
  prisma.notification.updateMany = async ({ where, data }) => {
    let count = 0;
    for (const r of store) {
      if (r.userId === where.userId && r.readAt === null) {
        Object.assign(r, data);
        count++;
      }
    }
    return { count };
  };
  prisma.notification.deleteMany = async ({ where }) => {
    const idx = store.findIndex((r) => r.id === where.id && r.userId === where.userId);
    if (idx < 0) return { count: 0 };
    store.splice(idx, 1);
    return { count: 1 };
  };

  const app = express();
  app.use(express.json());
  app.use('/api/v1/notifications', notificationsRoutes);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}/api/v1/notifications`;
  const token = signToken(userId);

  try {
    // 401 without token
    const unauth = await fetch(base);
    assert.equal(unauth.status, 401);

    // 200 list
    const listRes = await fetch(`${base}?category=ALL`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(listRes.status, 200);
    const listJson = await listRes.json();
    assert.equal(listJson.unreadCount, 1);
    assert.equal(listJson.items[0].id, notifId);

    // 400 malformed UUID
    const badRes = await fetch(`${base}/not-a-uuid/read`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(badRes.status, 400);

    // 200 mark read
    const readRes = await fetch(`${base}/${notifId}/read`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(readRes.status, 200);
    const readJson = await readRes.json();
    assert.equal(readJson.unreadCount, 0);

    // 200 delete
    const delRes = await fetch(`${base}/${notifId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(delRes.status, 200);
    assert.equal(store.length, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    prisma.user.findUnique = originals.userFindUnique;
    prisma.notification.findMany = originals.notifFindMany;
    prisma.notification.groupBy = originals.notifGroupBy;
    prisma.notification.findFirst = originals.notifFindFirst;
    prisma.notification.update = originals.notifUpdate;
    prisma.notification.updateMany = originals.notifUpdateMany;
    prisma.notification.deleteMany = originals.notifDeleteMany;
    prisma.notification.create = originals.notifCreate;
    prisma.order.findMany = originals.orderFindMany;
    prisma.position.findMany = originals.positionFindMany;
    prisma.userSubscription.findFirst = originals.subFindFirst;
    prisma.market_regimes.findFirst = originals.regimeFindFirst;
  }
});
