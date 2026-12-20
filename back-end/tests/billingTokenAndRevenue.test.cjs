const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

const { config } = require('../dist/config');
const {
  buildVietQrEmvcoPayload,
  classifyOverpaymentSurplus,
  computeAntiArbitrageProration,
  computeEffectiveTokens,
  computeTokenMeterPct,
  crc16CcittFalse,
  evaluatePricingAndCoupon,
  extractOrderCodeFromTransferContent,
  generateCrockfordOrderCode,
  resolveIctMonthWindow,
  resolveIctWeekWindow,
  resolvePlanTokenWindow,
} = require('../dist/modules/billing/billing.math');
const {
  VietQrGatewayManager,
  computePayOsDataSignature,
  resolveBankNameFromBin,
} = require('../dist/modules/billing/vietqrGateways');

function createStubPayOsGateway(checksumKey = 'test-payos-hmac-secret-32bytes-key') {
  let seq = 1;
  const fakeFetch = async (_url, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    const orderCode = String(body.description || `AIISTUB${seq}`);
    const amountVnd = Number(body.amount || 75000);
    const paymentLinkId = `payos-link-${seq++}`;
    const qrCode = buildVietQrEmvcoPayload({
      bankBin: '970426',
      accountNumber: '96886693117242',
      amountVnd,
      transferContent: orderCode,
    });
    return new Response(
      JSON.stringify({
        code: '00',
        data: {
          paymentLinkId,
          qrCode,
          bin: '970426',
          accountNumber: '96886693117242',
          accountName: 'PHAN THANH TAI',
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };
  return new VietQrGatewayManager(fakeFetch, {
    baseUrl: 'https://api-merchant.payos.vn',
    clientId: 'test-client-id',
    apiKey: 'test-api-key',
    checksumKey,
  });
}
const { BillingService } = require('../dist/modules/billing/billing.service');
const { createBillingRouter } = require('../dist/modules/billing/billing.routes');
const { SagResearchChatService } = require('../dist/services/sagResearchChat.service');

/**
 * Stateful in-memory PostgreSQL ACID Simulator supporting row-level transactional state,
 * `$transaction`, `$executeRaw` atomic conditional SQL updates (coupon race & FOR UPDATE locks),
 * unique constraints (P2002), and real relational aggregates for L2/L3 seam tests without external DB.
 */
function createStatefulBillingDb() {
  let idSeq = 1;
  const nextId = (prefix) => `${prefix}-${idSeq++}`;

  const state = {
    users: new Map([
      ['user-free-1', { id: 'user-free-1', email: 'investor1@aiinvest.vn', displayName: 'Minh Trần', role: 'USER', status: 'ACTIVE' }],
      ['user-pro-1', { id: 'user-pro-1', email: 'protrader@aiinvest.vn', displayName: 'Hải Lê', role: 'USER', status: 'ACTIVE' }],
      ['user-race', { id: 'user-race', email: 'race@aiinvest.vn', displayName: 'Race User', role: 'USER', status: 'ACTIVE' }],
    ]),
    billingPlans: new Map(),
    userSubscriptions: [],
    weeklyTokenWindows: new Map(), // key: `${userId}::${weekKeyIct}`
    billingCoupons: new Map(), // key: id
    billingOrders: new Map(), // key: id
    couponRedemptions: [],
    paymentWebhookEvents: new Map(), // key: `${provider}::${gatewayTxId}`
    aiUsageLedger: [],
    billingFunnelEvents: [],
    chatSessions: new Map(),
    chatMessages: [],
  };

  for (let i = 1; i <= 20; i += 1) {
    state.users.set(`racer-${i}`, {
      id: `racer-${i}`,
      email: `racer${i}@aiinvest.vn`,
      displayName: `Racer ${i}`,
      role: 'USER',
      status: 'ACTIVE',
    });
  }

  // Serialize `$transaction(async (tx) => ...)` calls just like PostgreSQL row locks!
  let txChain = Promise.resolve();

  const db = {
    _state: state,

    user: {
      findUnique: async ({ where }) => state.users.get(where.id) ?? null,
      count: async () => state.users.size,
    },

    billingPlan: {
      count: async () => state.billingPlans.size,
      upsert: async ({ where, create, update }) => {
        const existing = state.billingPlans.get(where.code);
        if (existing) {
          const merged = { ...existing, ...update, updatedAt: new Date() };
          state.billingPlans.set(where.code, merged);
          return merged;
        }
        const row = { ...create, updatedAt: new Date() };
        state.billingPlans.set(where.code, row);
        return row;
      },
      findMany: async ({ where } = {}) => {
        let rows = Array.from(state.billingPlans.values());
        if (where?.isActive !== undefined) {
          rows = rows.filter((r) => r.isActive === where.isActive);
        }
        return rows.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
      },
      findUnique: async ({ where }) => state.billingPlans.get(where.code) ?? null,
      update: async ({ where, data }) => {
        const existing = state.billingPlans.get(where.code);
        if (!existing) throw new Error('Plan not found');
        const next = { ...existing, ...data, updatedAt: new Date() };
        state.billingPlans.set(where.code, next);
        return next;
      },
    },

    userSubscription: {
      updateMany: async ({ where, data }) => {
        let count = 0;
        for (const sub of state.userSubscriptions) {
          if (where.userId && sub.userId !== where.userId) continue;
          if (where.sourceOrderId && sub.sourceOrderId !== where.sourceOrderId) continue;
          if (where.status && sub.status !== where.status) continue;
          if (where.currentPeriodEnd?.lte && sub.currentPeriodEnd > where.currentPeriodEnd.lte) continue;
          Object.assign(sub, data, { updatedAt: new Date() });
          count += 1;
        }
        return { count };
      },
      findFirst: async ({ where }) => {
        const matches = state.userSubscriptions.filter((s) => {
          if (where.userId && s.userId !== where.userId) return false;
          if (where.status && s.status !== where.status) return false;
          if (where.currentPeriodEnd?.gt && !(s.currentPeriodEnd > where.currentPeriodEnd.gt)) return false;
          return true;
        });
        matches.sort((a, b) => b.currentPeriodEnd.getTime() - a.currentPeriodEnd.getTime());
        return matches[0] ?? null;
      },
      findMany: async ({ where, include } = {}) => {
        const matches = state.userSubscriptions.filter((s) => {
          if (where?.status && s.status !== where.status) return false;
          if (where?.currentPeriodEnd?.gt && !(s.currentPeriodEnd > where.currentPeriodEnd.gt)) return false;
          return true;
        });
        return matches.map((s) => ({
          ...s,
          ...(include?.user ? { user: state.users.get(s.userId) } : {}),
        }));
      },
      count: async ({ where } = {}) => {
        return state.userSubscriptions.filter((s) => {
          if (where?.status && s.status !== where.status) return false;
          if (where?.currentPeriodEnd?.gte && s.currentPeriodEnd < where.currentPeriodEnd.gte) return false;
          if (where?.currentPeriodEnd?.lte && s.currentPeriodEnd > where.currentPeriodEnd.lte) return false;
          return true;
        }).length;
      },
      create: async ({ data }) => {
        const row = {
          id: nextId('sub'),
          ...data,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        state.userSubscriptions.push(row);
        return row;
      },
      update: async ({ where, data }) => {
        const found = state.userSubscriptions.find((s) => s.id === where.id);
        if (!found) throw new Error('Sub not found');
        Object.assign(found, data, { updatedAt: new Date() });
        return found;
      },
    },

    weeklyTokenWindow: {
      findUnique: async ({ where }) => {
        const key = `${where.userId_weekKeyIct.userId}::${where.userId_weekKeyIct.weekKeyIct}`;
        return state.weeklyTokenWindows.get(key) ?? null;
      },
      findMany: async ({ where } = {}) => {
        const all = Array.from(state.weeklyTokenWindows.values());
        return where?.weekKeyIct ? all.filter((w) => w.weekKeyIct === where.weekKeyIct) : all;
      },
      upsert: async ({ where, create, update }) => {
        const key = `${where.userId_weekKeyIct.userId}::${where.userId_weekKeyIct.weekKeyIct}`;
        const existing = state.weeklyTokenWindows.get(key);
        if (!existing) {
          const row = {
            id: nextId('wtw'),
            planCodeSnapshot: 'FREE',
            quotaSnapshotTokens: 250000,
            usedEffectiveTokens: 0,
            rawPromptTokens: 0,
            rawCachedTokens: 0,
            rawCompletionTokens: 0,
            rawReasoningTokens: 0,
            turnCount: 0,
            resetGeneration: 0,
            ...create,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          state.weeklyTokenWindows.set(key, row);
          return row;
        }
        for (const [k, v] of Object.entries(update)) {
          if (v && typeof v === 'object' && 'increment' in v) {
            existing[k] = (existing[k] ?? 0) + v.increment;
          } else {
            existing[k] = v;
          }
        }
        existing.updatedAt = new Date();
        return existing;
      },
    },

    billingCoupon: {
      findUnique: async ({ where }) => {
        if (where.id) return state.billingCoupons.get(where.id) ?? null;
        if (where.code) {
          return Array.from(state.billingCoupons.values()).find((c) => c.code === where.code) ?? null;
        }
        return null;
      },
      findMany: async () => Array.from(state.billingCoupons.values()),
      create: async ({ data }) => {
        const row = {
          id: nextId('cpn'),
          usedCount: 0,
          reservedCount: 0,
          ...data,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        state.billingCoupons.set(row.id, row);
        return row;
      },
      update: async ({ where, data }) => {
        const existing = state.billingCoupons.get(where.id);
        Object.assign(existing, data, { updatedAt: new Date() });
        return existing;
      },
    },

    billingCouponRedemption: {
      count: async ({ where }) =>
        state.couponRedemptions.filter(
          (r) => r.couponId === where.couponId && r.userId === where.userId,
        ).length,
      findUnique: async ({ where }) =>
        state.couponRedemptions.find((r) => r.orderId === where.orderId) ?? null,
      create: async ({ data }) => {
        const row = { id: nextId('red'), ...data, createdAt: new Date() };
        state.couponRedemptions.push(row);
        return row;
      },
    },

    billingOrder: {
      findUnique: async ({ where }) => {
        if (where.id) return state.billingOrders.get(where.id) ?? null;
        if (where.orderCode) {
          return Array.from(state.billingOrders.values()).find((o) => o.orderCode === where.orderCode) ?? null;
        }
        return null;
      },
      findUniqueOrThrow: async ({ where }) => {
        const found = await db.billingOrder.findUnique({ where });
        if (!found) throw new Error('Order not found');
        return found;
      },
      findFirst: async ({ where }) => {
        return (
          Array.from(state.billingOrders.values()).find((o) => {
            if (where.orderCode && o.orderCode !== where.orderCode) return false;
            if (where.userId && o.userId !== where.userId) return false;
            return true;
          }) ?? null
        );
      },
      findMany: async ({ where, include, take } = {}) => {
        let rows = Array.from(state.billingOrders.values()).filter((o) => {
          if (where?.userId && o.userId !== where.userId) return false;
          if (where?.status) {
            if (typeof where.status === 'string' && o.status !== where.status) return false;
            if (where.status.in && !where.status.in.includes(o.status)) return false;
          }
          if (where?.surplusVnd?.gt !== undefined && !(o.surplusVnd > where.surplusVnd.gt)) return false;
          if (where?.surplusStatus?.in && !where.surplusStatus.in.includes(o.surplusStatus)) return false;
          if (where?.expiresAt?.lte && !(o.expiresAt <= where.expiresAt.lte)) return false;
          if (where?.paidAt?.gte && (!o.paidAt || o.paidAt < where.paidAt.gte)) return false;
          if (where?.paidAt?.lt && (!o.paidAt || o.paidAt >= where.paidAt.lt)) return false;
          if (where?.planCode && o.planCode !== where.planCode) return false;
          return true;
        });
        rows.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        if (take) rows = rows.slice(0, take);
        return rows.map((o) => ({
          ...o,
          ...(include?.user ? { user: state.users.get(o.userId) } : {}),
        }));
      },
      create: async ({ data }) => {
        const row = {
          id: nextId('ord'),
          paidAmountVnd: 0,
          surplusVnd: 0,
          surplusBand: 'NONE',
          surplusStatus: 'NONE',
          refundBankInfo: null,
          deltaEmvcoQrPayload: null,
          paidAt: null,
          ...data,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        state.billingOrders.set(row.id, row);
        return row;
      },
      update: async ({ where, data }) => {
        const row = state.billingOrders.get(where.id);
        Object.assign(row, data, { updatedAt: new Date() });
        return row;
      },
      updateMany: async ({ where, data }) => {
        const row = state.billingOrders.get(where.id);
        if (!row || (where.status && row.status !== where.status)) return { count: 0 };
        Object.assign(row, data, { updatedAt: new Date() });
        return { count: 1 };
      },
    },

    paymentWebhookEvent: {
      findUnique: async ({ where }) => {
        const key = `${where.provider_gatewayTxId.provider}::${where.provider_gatewayTxId.gatewayTxId}`;
        return state.paymentWebhookEvents.get(key) ?? null;
      },
      findMany: async ({ where } = {}) => {
        return Array.from(state.paymentWebhookEvents.values()).filter((w) => {
          if (where?.processStatus?.in && !where.processStatus.in.includes(w.processStatus)) return false;
          return true;
        });
      },
      create: async ({ data }) => {
        const key = `${data.provider}::${data.gatewayTxId}`;
        if (state.paymentWebhookEvents.has(key)) {
          const err = new Error('Unique constraint');
          err.code = 'P2002';
          throw err;
        }
        const row = { id: nextId('wh'), ...data, receivedAt: new Date() };
        state.paymentWebhookEvents.set(key, row);
        return row;
      },
      update: async ({ where, data }) => {
        for (const [, val] of state.paymentWebhookEvents) {
          if (val.id === where.id) {
            Object.assign(val, data);
            return val;
          }
        }
        throw new Error('Webhook event not found');
      },
    },

    aiUsageLedger: {
      aggregate: async ({ where }) => {
        const rows = state.aiUsageLedger.filter(
          (r) => !where?.createdAt?.gte || r.createdAt >= where.createdAt.gte,
        );
        const sum = rows.reduce((s, r) => s + Number(r.estimatedCostUsd ?? 0), 0);
        return { _sum: { estimatedCostUsd: sum } };
      },
      create: async ({ data }) => {
        const row = { id: nextId('aiu'), ...data, createdAt: new Date() };
        state.aiUsageLedger.push(row);
        return row;
      },
      findMany: async () => [...state.aiUsageLedger],
    },

    billingFunnelEvent: {
      create: async ({ data }) => {
        const row = { id: nextId('fnl'), ...data, createdAt: new Date() };
        state.billingFunnelEvents.push(row);
        return row;
      },
      findMany: async () => [...state.billingFunnelEvents],
    },

    chatSession: {
      findFirst: async ({ where }) => {
        const s = state.chatSessions.get(where.id);
        return s && s.userId === where.userId ? s : null;
      },
      create: async ({ data }) => {
        const row = { id: nextId('cs'), parentSessionId: null, ...data, createdAt: new Date() };
        state.chatSessions.set(row.id, row);
        return row;
      },
    },

    chatMessage: {
      findMany: async ({ where }) =>
        state.chatMessages.filter((m) => m.sessionId === where.sessionId),
      create: async ({ data }) => {
        const row = { id: nextId('cm'), ...data, createdAt: new Date() };
        state.chatMessages.push(row);
        return row;
      },
    },

    position: { findMany: async () => [] },
    watchlist: { findMany: async () => [] },
    screenerPreset: { findMany: async () => [] },
    sagMemoryCascadeOutbox: { findMany: async () => [] },

    $executeRaw: async (strings, ...values) => {
      const sql = strings.join('?').replace(/\s+/g, ' ').trim();
      if (sql.includes('SELECT 1 FROM "billing_orders"')) {
        return 1;
      }
      if (sql.includes('SET "reserved_count" = "reserved_count" + 1')) {
        const couponId = values[0];
        const c = state.billingCoupons.get(couponId);
        if (!c || !c.isActive) return 0;
        if (c.maxRedemptions !== null && c.usedCount + c.reservedCount >= c.maxRedemptions) {
          return 0;
        }
        c.reservedCount += 1;
        return 1;
      }
      if (
        sql.includes('SET "reserved_count" = GREATEST(0, "reserved_count" - 1), "used_count" = "used_count" + 1')
      ) {
        const couponId = values[0];
        const c = state.billingCoupons.get(couponId);
        if (c) {
          c.reservedCount = Math.max(0, c.reservedCount - 1);
          c.usedCount += 1;
        }
        return 1;
      }
      if (sql.includes('SET "reserved_count" = GREATEST(0, "reserved_count" - 1)')) {
        const couponId = values[0];
        const c = state.billingCoupons.get(couponId);
        if (c) c.reservedCount = Math.max(0, c.reservedCount - 1);
        return 1;
      }
      if (sql.includes('SET "used_count" = "used_count" + 1')) {
        const couponId = values[0];
        const c = state.billingCoupons.get(couponId);
        if (c) c.usedCount += 1;
        return 1;
      }
      return 1;
    },

    $transaction: async (arg) => {
      if (Array.isArray(arg)) {
        return Promise.all(arg);
      }
      const next = txChain.then(() => arg(db));
      txChain = next.catch(() => {});
      return next;
    },
  };

  return db;
}

// ═════════════════════════════════════════════════════════════════════════════
// LAYER 1 — PURE UNIT TESTS (TOKEN MATH, ICT WEEK, EMVCO CRC16, ANTI-ARBITRAGE)
// ═════════════════════════════════════════════════════════════════════════════

test('L1: EffectiveTokens locks COGS margin with 0.2x KV-cache discount and 2.0x output/reasoning weight', () => {
  const eff = computeEffectiveTokens({
    promptTokens: 20_000,
    cachedTokens: 10_000, // 10k uncached + 10k * 0.2 = 12,000
    completionTokens: 2_000,
    reasoningTokens: 3_000, // (2k + 3k) * 2 = 10,000
  });
  assert.equal(eff, 22_000);
  assert.equal(computeTokenMeterPct(22_000, 250_000), 8.8);
  assert.equal(computeTokenMeterPct(255_000, 250_000), 100);
});

test('L1: resolveIctWeekWindow rolls over strictly at Monday 00:00:00 Asia/Ho_Chi_Minh (UTC+7)', () => {
  // Sunday 2026-12-13 23:59:59 ICT == 2026-12-13T16:59:59Z
  const sunBeforeMidnight = resolveIctWeekWindow(new Date('2026-12-13T16:59:59.000Z'));
  // Monday 2026-12-14 00:00:00 ICT == 2026-12-13T17:00:00Z
  const monAtMidnight = resolveIctWeekWindow(new Date('2026-12-13T17:00:00.000Z'));

  assert.notEqual(sunBeforeMidnight.weekKeyIct, monAtMidnight.weekKeyIct);
  assert.equal(sunBeforeMidnight.secondsUntilReset, 1);
  assert.equal(monAtMidnight.secondsUntilReset, 7 * 86_400);
});

test('L1: Crockford Base32 orderCode excludes 0/O/1/I/L and extracts cleanly from noisy VN bank strings', () => {
  for (let i = 0; i < 30; i += 1) {
    const code = generateCrockfordOrderCode('AII');
    assert.match(code, /^AII[23456789ABCDEFGHJKMNPQRSTVWXYZ]{7}$/);
  }
  assert.equal(
    extractOrderCodeFromTransferContent('MBVCB.7281901.08912.AII K7M9P2X.CT tu 0901234567 NGUYEN VAN A'),
    'AIIK7M9P2X',
  );
  assert.equal(extractOrderCodeFromTransferContent('chuyen tien mua goi khong ghi ma'), null);
});

test('L1: EMVCo Napas247 VietQR generator produces valid TLV tags and exact CRC-16/CCITT-FALSE', () => {
  // Standard CRC-16/CCITT-FALSE check value for "123456789" is 0x29B1
  assert.equal(crc16CcittFalse('123456789'), '29B1');

  const qr = buildVietQrEmvcoPayload({
    bankBin: '970422',
    accountNumber: '888868689999',
    amountVnd: 99_000,
    transferContent: 'AIIK7M9P2X',
  });
  assert.ok(qr.startsWith('00020101021238'));
  assert.ok(qr.includes('A000000727'));
  assert.ok(qr.includes('QRIBFTTA'));
  assert.ok(qr.includes('5303704'));
  assert.ok(qr.includes('540599000'));
  assert.ok(qr.includes('0810AIIK7M9P2X'));
  const withoutCrc = qr.slice(0, -4);
  assert.equal(qr.slice(-4), crc16CcittFalse(withoutCrc));

  // NAPAS BIN -> bank name mapping prevents PayOS MSB/ACB links from showing default "MB Bank"
  assert.equal(resolveBankNameFromBin('970426', 'MB Bank'), 'MSB');
  assert.equal(resolveBankNameFromBin('970416', 'MB Bank'), 'ACB');
  assert.equal(resolveBankNameFromBin('999999', 'Custom Bank'), 'Custom Bank');
});

test('L1: Anti-Arbitrage Proration blocks 0đ/discounted coupon arbitrage & heavy token burn exploits (Case #10)', () => {
  const now = new Date('2026-12-10T00:00:00Z');
  const startedAt = new Date('2026-12-09T00:00:00Z');
  const periodEnd = new Date('2027-01-08T00:00:00Z'); // 29/30 days left

  // Exploit attempt 1: Bought Pro with 100% VIP coupon (paidAmountVnd = 0) -> proration MUST be 0đ
  assert.equal(
    computeAntiArbitrageProration({
      activeSub: { planCode: 'PRO', paidAmountVnd: 0, cycleMonths: 1, startedAt, currentPeriodEnd: periodEnd },
      targetPlanCode: 'PREMIUM',
      currentWeekUsedTokens: 0,
      currentPlanWeeklyQuota: 2_200_000,
      now,
    }),
    0,
  );

  // Exploit attempt 2: Bought Pro for 19,800đ (-80% coupon) and already burned 9.5M tokens -> proration ~0đ
  const burnedCredit = computeAntiArbitrageProration({
    activeSub: { planCode: 'PRO', paidAmountVnd: 19_800, cycleMonths: 1, startedAt, currentPeriodEnd: periodEnd },
    targetPlanCode: 'PREMIUM',
    currentWeekUsedTokens: 9_600_000,
    currentPlanWeeklyQuota: 2_200_000,
    now,
  });
  assert.equal(burnedCredit, 0);

  // Fair normal upgrade: Paid 99,000đ, 15/30 days left (50% time), light token usage (10%) -> ~49,500đ credit
  const fairMidMonth = computeAntiArbitrageProration({
    activeSub: {
      planCode: 'PRO',
      paidAmountVnd: 99_000,
      cycleMonths: 1,
      startedAt: new Date('2026-11-25T00:00:00Z'),
      currentPeriodEnd: new Date('2026-12-25T00:00:00Z'),
    },
    targetPlanCode: 'PREMIUM',
    currentWeekUsedTokens: 200_000,
    currentPlanWeeklyQuota: 2_200_000,
    now,
  });
  assert.equal(fairMidMonth, 49_500);
});

test('L1: 2-Band Overpayment Classifier distinguishes self-service Band A vs High-Value Lock Band B', () => {
  // Band A: Double transfer 2 x 99,000 = 198,000 (surplus 99,000 <= 2 * 99,000) -> +30 days self-service
  const bandA = classifyOverpaymentSurplus({
    finalAmountVnd: 99_000,
    totalPaidAmountVnd: 198_000,
    referenceCycleVnd: 99_000,
    cycleMonths: 1,
  });
  assert.equal(bandA.surplusBand, 'SELF_SERVICE_EXTEND');
  assert.equal(bandA.proRataExtendDays, 30);

  // Band B: Extra-zero typo 990,000 instead of 99,000 (surplus 891,000 > 198,000) -> HIGH_VALUE_LOCKED
  const bandB = classifyOverpaymentSurplus({
    finalAmountVnd: 99_000,
    totalPaidAmountVnd: 990_000,
    referenceCycleVnd: 99_000,
    cycleMonths: 1,
  });
  assert.equal(bandB.surplusBand, 'HIGH_VALUE_LOCKED');
  assert.equal(bandB.proRataExtendDays, 0);
});

// ═════════════════════════════════════════════════════════════════════════════
// LAYER 2 — UNMOCKED SEAM, CONCURRENCY RACE, PAYOS-ONLY GATEWAY & CONFIG PARITY
// ═════════════════════════════════════════════════════════════════════════════

test('L2: PayOS-Only Config & Env Parity across .env templates, docker-compose.yml, and config/index.ts', () => {
  const rootEnv = fs.readFileSync(path.resolve(__dirname, '../../.env.example'), 'utf8');
  const prodEnv = fs.readFileSync(path.resolve(__dirname, '../../.env.production.example'), 'utf8');
  const backendEnv = fs.readFileSync(path.resolve(__dirname, '../.env.example'), 'utf8');
  const composeYml = fs.readFileSync(path.resolve(__dirname, '../../docker-compose.yml'), 'utf8');
  const requiredKeys = [
    'BILLING_USD_VND_RATE',
    'BILLING_ORDER_TTL_MINUTES',
    'PAYOS_BASE_URL',
    'PAYOS_CLIENT_ID',
    'PAYOS_API_KEY',
    'PAYOS_CHECKSUM_KEY',
  ];
  for (const key of requiredKeys) {
    assert.ok(rootEnv.includes(`${key}=`), `Missing ${key} in root .env.example`);
    assert.ok(prodEnv.includes(`${key}=`), `Missing ${key} in .env.production.example`);
    assert.ok(backendEnv.includes(`${key}=`), `Missing ${key} in back-end/.env.example`);
    assert.ok(composeYml.includes(key), `Missing ${key} in docker-compose.yml`);
  }
  for (const legacyKey of ['SEPAY_WEBHOOK_SECRET', 'SEPAY_API_TOKEN', 'BILLING_GATEWAY_PROVIDER']) {
    assert.equal(rootEnv.includes(legacyKey), false, `Legacy ${legacyKey} must be removed from .env.example`);
    assert.equal(backendEnv.includes(legacyKey), false, `Legacy ${legacyKey} must be removed from back-end/.env.example`);
  }
  assert.ok(config.billing.usdVndRate >= 20_000);
});

test('L2: Coupon Race Condition — 15 concurrent checkout requests for last 1 coupon slot yields exactly 1 winner (Case #11)', async () => {
  const db = createStatefulBillingDb();
  const service = new BillingService({
    dbClient: db,
    gatewayManager: createStubPayOsGateway(),
    emitUserBillingEvent: () => {},
  });
  await service.ensureSeedPlans();

  await service.adminUpsertCoupon({
    code: 'ONLY_ONE_LEFT',
    discountType: 'PERCENTAGE',
    discountValue: 30,
    maxRedemptions: 1,
    maxPerUser: 1,
    allowStackWithCampaign: true,
    isActive: true,
  });

  const attempts = await Promise.allSettled(
    Array.from({ length: 15 }, (_, idx) =>
      service.createCheckoutOrder({
        userId: `racer-${idx + 1}`,
        planCode: 'PRO',
        cycleMonths: 1,
        couponCode: 'ONLY_ONE_LEFT',
      }),
    ),
  );

  const winners = attempts.filter((r) => r.status === 'fulfilled');
  const losers = attempts.filter((r) => r.status === 'rejected');
  assert.equal(winners.length, 1);
  assert.equal(losers.length, 14);
  assert.equal(losers[0].reason.code, 'COUPON_QUOTA_EXHAUSTED');
});

test('L2: Webhook Retry Storm — 8 concurrent duplicate PayOS HMAC webhooks over real Express HTTP activate subscription ONCE (Case #4 & #12)', async () => {
  const db = createStatefulBillingDb();
  const emittedEvents = [];
  const checksumKey = 'test-payos-hmac-secret-32bytes-key';
  const gwManager = createStubPayOsGateway(checksumKey);

  const service = new BillingService({
    dbClient: db,
    gatewayManager: gwManager,
    emitUserBillingEvent: (userId, orderCode, event, payload) => {
      emittedEvents.push({ userId, orderCode, event, payload });
    },
  });

  const app = express();
  app.use(express.json());
  app.use('/api/v1/billing', createBillingRouter(service, gwManager));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}/api/v1/billing`;
  const token = jwt.sign({ userId: 'user-free-1' }, config.jwt.accessSecret, { expiresIn: '15m' });

  try {
    // 1. Create Pro order via HTTP POST /orders
    const createRes = await fetch(`${baseUrl}/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ planCode: 'PRO', cycleMonths: 1 }),
    });
    assert.equal(createRes.status, 201);
    const createdOrder = await createRes.json();
    assert.equal(createdOrder.finalAmountVnd, 75_000);

    // 2. Adversarial Case #12: Forged webhook signature MUST fail 401
    const forgedRes = await fetch(`${baseUrl}/webhooks/payos`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: { amount: 75000, description: createdOrder.orderCode, reference: 'TX_FAKE_1' },
        signature: 'deadbeef00000000',
      }),
    });
    assert.equal(forgedRes.status, 401);

    // 3. Fire 8 concurrent valid HMAC webhooks with same reference `TX_STORM_888`
    const payosData = {
      amount: 75_000,
      description: `MBVCB.99812.${createdOrder.orderCode}.CT`,
      orderCode: 123456,
      reference: 'TX_STORM_888',
    };
    const validSignature = computePayOsDataSignature(payosData, checksumKey);

    const stormResponses = await Promise.all(
      Array.from({ length: 8 }, () =>
        fetch(`${baseUrl}/webhooks/payos`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: '00', data: payosData, signature: validSignature }),
        }).then((r) => r.json()),
      ),
    );

    const processedCount = stormResponses.filter((r) => r.processStatus === 'PROCESSED').length;
    const duplicateCount = stormResponses.filter((r) => r.processStatus === 'DUPLICATE').length;
    assert.equal(processedCount, 1);
    assert.equal(duplicateCount, 7);
    assert.equal(db._state.userSubscriptions.length, 1);
    assert.equal(emittedEvents.length, 1);
    assert.equal(emittedEvents[0].event, 'billing:subscription_activated');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

// ═════════════════════════════════════════════════════════════════════════════
// LAYER 3 — ADVERSARIAL USER-JOURNEY E2E (UNDERPAID DELTA QR, LATE REVIVAL,
//           2-BAND OVERPAYMENT, FAIR-BILLING SSE CHAT & ADMIN REVENUE DASHBOARD)
// ═════════════════════════════════════════════════════════════════════════════

test('L3: Underpayment Delta QR -> Settlement, Late Expired Revival, 2-Band Overpayment & Admin Revenue Audit', async () => {
  const db = createStatefulBillingDb();
  const service = new BillingService({
    dbClient: db,
    gatewayManager: createStubPayOsGateway(),
    emitUserBillingEvent: () => {},
  });
  await service.ensureSeedPlans();

  // Journey A (Case #5): Customer orders Pro (75,000đ launch sale) -> underpays 66,000đ -> scans Delta QR 9,000đ -> PAID!
  const ordUnder = await service.createCheckoutOrder({
    userId: 'user-free-1',
    planCode: 'PRO',
    cycleMonths: 1,
  });
  assert.equal(ordUnder.gatewayProvider, 'PAYOS');
  assert.equal(ordUnder.bankName, 'MSB');
  const part1 = await service.processVerifiedPaymentEvent({
    provider: 'PAYOS',
    gatewayTxId: 'PAYOS_TX_PART1',
    orderCode: ordUnder.orderCode,
    amountVnd: 66_000,
    rawTransferContent: ordUnder.orderCode,
    rawPayload: { part: 1 },
  });
  assert.equal(part1.processStatus, 'UNDERPAID_PARTIAL');
  const statusAfterPart1 = await service.getOrderStatusWithOptionalActivePull({
    userId: 'user-free-1',
    orderCode: ordUnder.orderCode,
    activePull: false,
  });
  assert.equal(statusAfterPart1.order.status, 'UNDERPAID');
  assert.equal(statusAfterPart1.order.remainingDeltaVnd, 9_000);
  assert.equal(statusAfterPart1.order.isDeltaQr, true);
  assert.ok(statusAfterPart1.order.emvcoQrPayload.includes('54049000')); // Exact 9,000 VND delta!

  // Now customer scans Delta QR for 9,000đ -> reaches 75,000đ -> activates PRO!
  const part2 = await service.processVerifiedPaymentEvent({
    provider: 'PAYOS',
    gatewayTxId: 'PAYOS_TX_PART2',
    orderCode: ordUnder.orderCode,
    amountVnd: 9_000,
    rawTransferContent: ordUnder.orderCode,
    rawPayload: { part: 2 },
  });
  assert.equal(part2.processStatus, 'PROCESSED');
  const meterPro = await service.getTokenMeterSnapshot('user-free-1');
  assert.equal(meterPro.planCode, 'PRO');
  assert.equal(meterPro.weeklyQuotaTokens, 2_200_000);
  assert.equal(meterPro.usedPct, 0);

  // Journey B (Case #6 Band B): Another customer fat-fingers extra zero (750,000đ on 75,000đ Pro order)
  const ordFatFinger = await service.createCheckoutOrder({
    userId: 'user-pro-1',
    planCode: 'PRO',
    cycleMonths: 1,
  });
  await service.processVerifiedPaymentEvent({
    provider: 'PAYOS',
    gatewayTxId: 'PAYOS_FAT_FINGER',
    orderCode: ordFatFinger.orderCode,
    amountVnd: 750_000,
    rawTransferContent: ordFatFinger.orderCode,
    rawPayload: { fatFinger: true },
  });

  // Attempting 1-click EXTEND_DAYS on 675,000đ surplus MUST be blocked by High-Value Protection Lock!
  await assert.rejects(
    () =>
      service.resolveCustomerSurplus({
        userId: 'user-pro-1',
        orderCode: ordFatFinger.orderCode,
        action: 'EXTEND_DAYS',
      }),
    (err) => err.code === 'HIGH_VALUE_SURPLUS_LOCKED',
  );

  // Journey C (Case #3): Expired order receives late bank transfer 2 hours later -> PAID_LATE_REVIVED!
  const ordLate = await service.createCheckoutOrder({
    userId: 'user-race',
    planCode: 'PREMIUM',
    cycleMonths: 1,
  });
  // Force expiration sweep
  await service.releaseExpiredCouponReservations(new Date(Date.now() + 3600_000));
  const lateRes = await service.processVerifiedPaymentEvent({
    provider: 'PAYOS',
    gatewayTxId: 'PAYOS_LATE_2H',
    orderCode: ordLate.orderCode,
    amountVnd: 199_000,
    rawTransferContent: `CK muon ${ordLate.orderCode}`,
    rawPayload: { late: true },
  });
  assert.equal(lateRes.processStatus, 'PROCESSED');
  assert.equal(lateRes.orderStatus, 'PAID_LATE_REVIVED');
  const meterPrem = await service.getTokenMeterSnapshot('user-race');
  assert.equal(meterPrem.planCode, 'PREMIUM');

  // Journey D (Case #8): Orphan bank transfer without order code lands in UNMATCHED_ORPHAN & surfaces in Admin Dashboard
  const orphanRes = await service.processVerifiedPaymentEvent({
    provider: 'PAYOS',
    gatewayTxId: 'PAYOS_ORPHAN_99',
    orderCode: null,
    amountVnd: 75_000,
    rawTransferContent: 'chuyen khoan quen ghi ma don',
    rawPayload: { orphan: true },
  });
  assert.equal(orphanRes.processStatus, 'UNMATCHED_ORPHAN');

  const adminDash = await service.getAdminRevenueDashboard({ days: 30, usdVndRate: 26_500 });
  // Paid orders: 75k + 75k (fat-finger recognized base) + 199k = 349,000 VND
  assert.equal(adminDash.kpis.netCollectedRevenueVnd, 349_000);
  assert.equal(adminDash.kpis.paidSubscribersCount, 3);
  assert.equal(adminDash.kpis.proSubscribers, 2);
  assert.equal(adminDash.kpis.premiumSubscribers, 1);
  assert.ok(adminDash.orphanWebhooks.some((w) => w.gatewayTxId === 'PAYOS_ORPHAN_99'));
});

test('L3: SagResearchChatService + BillingService enforces Fair-Billing (0% deduction on failed stream) and HTTP 402 at 100% weekly meter', async () => {
  const db = createStatefulBillingDb();
  const billing = new BillingService({ dbClient: db, emitUserBillingEvent: () => {} });
  await billing.ensureSeedPlans();

  // 1. Upstream 502 Failure -> MUST deduct 0% from user meter (Fair-Billing)
  const failingSag = new SagResearchChatService({
    prismaClient: db,
    sagApiUrl: 'http://sag-mock',
    sagBffServiceToken: 'test-token-32bytes',
    billingLifecycle: billing,
    fetchImpl: async () => new Response('Bad Gateway', { status: 502 }),
  });

  const makeMockRes = () => {
    const chunks = [];
    const listeners = {};
    return {
      chunks,
      writableEnded: false,
      status() { return this; },
      setHeader() {},
      flushHeaders() {},
      on(evt, fn) { listeners[evt] = fn; },
      off() {},
      write(chunk) { chunks.push(String(chunk)); },
      end() { this.writableEnded = true; },
    };
  };

  const res1 = makeMockRes();
  await failingSag.streamResearchChat('user-free-1', { query: 'Phân tích FPT' }, res1);
  await new Promise((r) => setImmediate(r));

  const meterAfterFail = await billing.getTokenMeterSnapshot('user-free-1');
  assert.equal(meterAfterFail.usedEffectiveTokens, 0);
  assert.equal(meterAfterFail.usedPct, 0);
  assert.equal(db._state.aiUsageLedger.length, 1);
  assert.equal(db._state.aiUsageLedger[0].isBillableToUser, false);

  // 2. Successful SSE `done` consuming 260,000 effective tokens on FREE monthly pool (750,000/month)
  // User is NOT cut off after 1-2 prompts (~34.7% used, still allowed to continue researching!)
  const sseBody260k =
    'event: done\n' +
    `data: ${JSON.stringify({
      answer: 'Báo cáo phân tích FPT hoàn chỉnh [C1].',
      metadata: {
        telemetry: {
          prompt_tokens: 180_000,
          cached_tokens: 0,
          completion_tokens: 40_000, // 180k + 2*40k = 260k effective tokens
          llm_model: 'deepseek-ai/DeepSeek-V4-Flash-0731',
        },
      },
    })}\n\n`;

  const okSag = new SagResearchChatService({
    prismaClient: db,
    sagApiUrl: 'http://sag-mock',
    sagBffServiceToken: 'test-token-32bytes',
    billingLifecycle: billing,
    fetchImpl: async () =>
      new Response(new ReadableStream({
        start(ctrl) {
          ctrl.enqueue(new TextEncoder().encode(sseBody260k));
          ctrl.close();
        },
      }), { status: 200 }),
  });

  const res2 = makeMockRes();
  await okSag.streamResearchChat('user-free-1', { query: 'Phân tích sâu biên gộp FPT' }, res2);

  const meterAfterTurn1 = await billing.getTokenMeterSnapshot('user-free-1');
  assert.equal(meterAfterTurn1.resetPeriod, 'MONTHLY');
  assert.equal(meterAfterTurn1.weeklyQuotaTokens, 750_000);
  assert.equal(meterAfterTurn1.monthlyEquivalentQuotaTokens, 750_000);
  assert.match(meterAfterTurn1.weekKeyIct, /^\d{4}-M\d{2}$/);
  assert.equal(meterAfterTurn1.usedEffectiveTokens, 260_000);
  assert.ok(meterAfterTurn1.usedPct > 30 && meterAfterTurn1.usedPct < 40);

  // 3. Additional turns pushing cumulative monthly usage past 750,000 -> reaches 100%
  await okSag.streamResearchChat('user-free-1', { query: 'Phân tích câu 2 FPT' }, makeMockRes());
  const res3 = makeMockRes();
  await okSag.streamResearchChat('user-free-1', { query: 'Phân tích câu 3 FPT' }, res3);

  const joinedSse = res3.chunks.join('');
  assert.ok(joinedSse.includes('"tokenMeter"'));
  assert.ok(joinedSse.includes('"usedPct":100'));

  // 4. Next turn MUST be blocked pre-flight with 402 WEEKLY_TOKEN_QUOTA_REACHED + monthly message!
  await assert.rejects(
    () => okSag.streamResearchChat('user-free-1', { query: 'Câu hỏi vượt hạn mức tháng' }, makeMockRes()),
    (err) =>
      err.statusCode === 402 &&
      err.code === 'WEEKLY_TOKEN_QUOTA_REACHED' &&
      err.details?.tokenMeter?.usedPct === 100 &&
      err.details?.tokenMeter?.resetPeriod === 'MONTHLY' &&
      /hạn mức tháng/i.test(err.message),
  );

  // 5. Admin reset on FREE user resets their monthly YYYY-Mmm meter cleanly back to 0%!
  await billing.adminExecuteReconciliation({
    action: 'RESET_USER_WEEKLY_METER',
    targetUserId: 'user-free-1',
  });
  const meterAfterAdminReset = await billing.getTokenMeterSnapshot('user-free-1');
  assert.equal(meterAfterAdminReset.usedEffectiveTokens, 0);
  assert.equal(meterAfterAdminReset.usedPct, 0);
  assert.equal(meterAfterAdminReset.resetPeriod, 'MONTHLY');
});

test('L1: resolveIctMonthWindow & resolvePlanTokenWindow anchor FREE monthly reset to Day 1 00:00 ICT and keep PRO/PREMIUM weekly', () => {
  // 2026-12-31 23:59:59 ICT == 2026-12-31T16:59:59.000Z
  const decEnd = resolveIctMonthWindow(new Date('2026-12-31T16:59:59.000Z'));
  assert.equal(decEnd.monthKeyIct, '2026-M12');
  assert.equal(decEnd.monthStartsAtIso, '2026-11-30T17:00:00.000Z');
  assert.equal(decEnd.nextResetAtIso, '2026-12-31T17:00:00.000Z');
  assert.equal(decEnd.secondsUntilReset, 1);

  // 1 second later -> 2027-01-01 00:00:00 ICT == 2026-12-31T17:00:00.000Z
  const janStart = resolveIctMonthWindow(new Date('2026-12-31T17:00:00.000Z'));
  assert.equal(janStart.monthKeyIct, '2027-M01');
  assert.equal(janStart.nextResetAtIso, '2027-01-31T17:00:00.000Z');

  // Leap year Feb 2028
  const febLeap = resolveIctMonthWindow(new Date('2028-02-29T10:00:00.000Z'));
  assert.equal(febLeap.monthKeyIct, '2028-M02');
  assert.equal(febLeap.nextResetAtIso, '2028-02-29T17:00:00.000Z');

  // Plan window differentiation
  const now = new Date('2026-12-20T07:00:00.000Z');
  const freeWin = resolvePlanTokenWindow('FREE', 187_500, now);
  assert.equal(freeWin.resetPeriod, 'MONTHLY');
  assert.equal(freeWin.windowKeyIct, '2026-M12');
  assert.equal(freeWin.periodQuotaTokens, 750_000);
  assert.equal(freeWin.monthlyEquivalentQuotaTokens, 750_000);

  const proWin = resolvePlanTokenWindow('PRO', 2_200_000, now);
  assert.equal(proWin.resetPeriod, 'WEEKLY');
  assert.match(proWin.windowKeyIct, /^\d{4}-W\d{2}$/);
  assert.equal(proWin.periodQuotaTokens, 2_200_000);
  assert.equal(proWin.monthlyEquivalentQuotaTokens, 8_800_000);
});
