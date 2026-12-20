/**
 * Layer 1 + Layer 2 + Layer 3 Verification for Phase 2:
 * - L1: PersonalCharter normalization & Vietnam dividend entitlement math (5% PIT + stock split bonus shares)
 * - L3: Express routes for /api/v1/portfolio/{charter,dividends} & /api/v1/workspace/chart-drawings/:symbol (+ verify /reset & /archives are disabled 404)
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

const { config } = require('../../dist/config');
const prisma = require('../../dist/config/database').default;
const {
  normalizePersonalCharter,
  computeDividendEntitlement,
  DEFAULT_PERSONAL_CHARTER,
} = require('../../dist/modules/portfolio/portfolioPractice.service');
const portfolioRoutes = require('../../dist/modules/portfolio/portfolio.routes').default;
const workspaceRoutes = require('../../dist/modules/workspace/workspace.routes').default;

function signToken(userId) {
  return jwt.sign({ userId }, config.jwt.accessSecret, { expiresIn: '1h' });
}

test('L1 Phase 2 pure math: charter validation & VN cash/stock dividend entitlement', () => {
  const clean = normalizePersonalCharter({
    styleTarget: 'T_PLUS',
    favoriteSectors: ['ngan_hang', 'ngan_hang', 'cong_nghe', 'ban_le', 'thep'],
    maxPosWeightPct: 30,
    maxStopLossPct: 5,
  });
  assert.equal(clean.styleTarget, 'T_PLUS');
  assert.deepEqual(clean.favoriteSectors, ['NGAN_HANG', 'CONG_NGHE', 'BAN_LE']);
  assert.equal(clean.maxPosWeightPct, 30);
  assert.equal(clean.maxStopLossPct, 5);

  // Out-of-range fallback to safe defaults
  const fallback = normalizePersonalCharter({ maxPosWeightPct: 999, maxStopLossPct: 0 });
  assert.equal(fallback.maxPosWeightPct, DEFAULT_PERSONAL_CHARTER.maxPosWeightPct);
  assert.equal(fallback.maxStopLossPct, DEFAULT_PERSONAL_CHARTER.maxStopLossPct);

  // Cash dividend: 1,000 shares * 1,500 VND * (1 - 5% PIT) = 1,425,000 VND
  const cashDiv = computeDividendEntitlement({
    sharesHeld: 1000,
    actionType: 'CASH_DIVIDEND',
    value: 1500,
  });
  assert.equal(cashDiv.cashAmountVnd, 1_425_000);
  assert.equal(cashDiv.bonusShares, 0);

  // Stock dividend: 1,000 shares * 15% = 150 bonus shares
  const stockDiv = computeDividendEntitlement({
    sharesHeld: 1000,
    actionType: 'STOCK_DIVIDEND',
    ratio: 15,
  });
  assert.equal(stockDiv.cashAmountVnd, 0);
  assert.equal(stockDiv.bonusShares, 150);
});

test('L3 Phase 2 routes: Cloud ChartDrawings PUT/GET + PersonalCharter PUT/GET + fail-closed limits', async () => {
  const userId = '33333333-3333-4333-8333-333333333333';
  const token = signToken(userId);
  let storedCharter = null;
  const drawingMap = new Map();

  const originals = {
    userFindUnique: prisma.user.findUnique,
    userUpdate: prisma.user.update,
    chartFindUnique: prisma.chartDrawing.findUnique,
    chartUpsert: prisma.chartDrawing.upsert,
  };

  prisma.user.findUnique = async ({ select }) => {
    if (select && select.personalCharter) return { personalCharter: storedCharter };
    return { id: userId, status: 'ACTIVE', role: 'USER' };
  };
  prisma.user.update = async ({ data }) => {
    if (data.personalCharter !== undefined) storedCharter = data.personalCharter;
    return { id: userId, personalCharter: storedCharter };
  };
  prisma.chartDrawing.findUnique = async ({ where }) => {
    const k = `${where.userId_symbol_timeframe.userId}:${where.userId_symbol_timeframe.symbol}:${where.userId_symbol_timeframe.timeframe}`;
    return drawingMap.get(k) ?? null;
  };
  prisma.chartDrawing.upsert = async ({ where, create, update }) => {
    const k = `${where.userId_symbol_timeframe.userId}:${where.userId_symbol_timeframe.symbol}:${where.userId_symbol_timeframe.timeframe}`;
    const next = {
      symbol: create.symbol,
      timeframe: create.timeframe,
      drawings: update.drawings ?? create.drawings,
      updatedAt: new Date(),
    };
    drawingMap.set(k, next);
    return next;
  };

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api/v1/portfolio', portfolioRoutes);
  app.use('/api/v1/workspace', workspaceRoutes);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}/api/v1`;

  try {
    // Charter PUT + GET
    const putCharter = await fetch(`${base}/portfolio/charter`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        styleTarget: 'POSITION',
        favoriteSectors: ['CONG_NGHE', 'NGAN_HANG'],
        maxPosWeightPct: 20,
        maxStopLossPct: 8,
      }),
    });
    assert.equal(putCharter.status, 200);
    const getCharter = await fetch(`${base}/portfolio/charter`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(getCharter.status, 200);
    const charterJson = await getCharter.json();
    assert.equal(charterJson.isCustom, true);
    assert.equal(charterJson.charter.styleTarget, 'POSITION');
    assert.equal(charterJson.charter.maxStopLossPct, 8);

    // Chart drawings PUT + GET
    const putDraw = await fetch(`${base}/workspace/chart-drawings/fpt`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        timeframe: '1D',
        drawings: [{ id: 'd1', tool: 'trend_line', points: [{ time: 1700000000, price: 120000 }] }],
      }),
    });
    assert.equal(putDraw.status, 200);

    const getDraw = await fetch(`${base}/workspace/chart-drawings/FPT?timeframe=1D`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(getDraw.status, 200);
    const drawJson = await getDraw.json();
    assert.equal(drawJson.symbol, 'FPT');
    assert.equal(drawJson.drawings.length, 1);

    // Reject oversized >150 drawings cleanly
    const tooMany = await fetch(`${base}/workspace/chart-drawings/FPT`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeframe: '1D', drawings: Array.from({ length: 151 }, (_, i) => ({ id: i })) }),
    });
    assert.equal(tooMany.status, 400);

    // Account reset & season archives MUST remain permanently unavailable (404)
    const resetRes = await fetch(`${base}/portfolio/reset`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(resetRes.status, 404);
    const archivesRes = await fetch(`${base}/portfolio/archives`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(archivesRes.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    prisma.user.findUnique = originals.userFindUnique;
    prisma.user.update = originals.userUpdate;
    prisma.chartDrawing.findUnique = originals.chartFindUnique;
    prisma.chartDrawing.upsert = originals.chartUpsert;
  }
});
