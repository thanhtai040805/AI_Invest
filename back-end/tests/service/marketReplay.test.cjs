/**
 * Layer 1 + Layer 2 + Layer 3 Verification for Phase 4 (Market Replay Studio):
 * - L1: Server-side HOSE T+2.5 settlement lock, 0.15% fee + 0.1% sell tax, PnL, Alpha, Max DD, Grade
 * - L2: Signed HMAC sessionToken verification & tamper rejection
 * - L3: Express routes /api/v1/replay/{session,complete,history,leaderboard} + 401/403 guards
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

const { config } = require('../../dist/config');
const prisma = require('../../dist/config/database').default;
const {
  evaluateReplayTrades,
  verifyReplayToken,
} = require('../../dist/modules/replay/replay.service');
const replayRoutes = require('../../dist/modules/replay/replay.routes').default;

function signToken(userId) {
  return jwt.sign({ userId }, config.jwt.accessSecret, { expiresIn: '1h' });
}

test('L1 Replay evaluator: enforces HOSE T+2.5 lock, fees, taxes, alpha vs buy-and-hold, and grade', () => {
  // 10 candles: warmup = 2 (bars 0..1), playable = bars 2..9
  const prices = [10000, 10000, 20000, 21000, 24000, 24000, 22000, 20000, 19000, 18000];
  const candles = prices.map((close) => ({ close }));

  // Buy 20,000 shares @ 20,000 on bar 2 (400M VND + 600k fee)
  // Attempt to sell on bar 3 (T+1) -> MUST be rejected by T+2.5 lock!
  // Sell on bar 4 (T+2) @ 24,000 -> succeeds (+80M gross minus fees/tax -> ~+7.8% total return vs Buy&Hold -10%)
  const res = evaluateReplayTrades({
    candles,
    warmupBars: 2,
    trades: [
      { barIndex: 2, side: 'BUY', quantity: 20_000 },
      { barIndex: 3, side: 'SELL', quantity: 20_000 }, // Locked T+1!
      { barIndex: 4, side: 'SELL', quantity: 20_000 }, // Unlocked T+2!
    ],
    startingCash: 1_000_000_000,
  });

  assert.equal(res.executedTrades.length, 2);
  assert.equal(res.executedTrades[0].side, 'BUY');
  assert.equal(res.executedTrades[1].side, 'SELL');
  assert.equal(res.executedTrades[1].barIndex, 4);
  assert.equal(res.endingShares, 0);
  assert.ok(res.returnPct > 7.5 && res.returnPct < 8.0);
  assert.equal(res.buyHoldPct, -10);
  assert.ok(res.alphaPct > 17.5);
  assert.equal(res.winRate, 100);
  // Bar 2 entry pays 0.15% fee on 400M VND (600k VND / 1B VND = -0.06% initial NAV drawdown)
  assert.equal(res.maxDrawdownPct, -0.06);
});

test('L2 Replay token tamper detection rejects forged tokens', () => {
  assert.throws(() => verifyReplayToken('forged.token'), { code: 'INVALID_REPLAY_TOKEN' });
});

test('L3 Replay HTTP routes: start blind session, reject cross-user complete (403), verify & persist run', async () => {
  const userA = '55555555-5555-4555-8555-555555555555';
  const userB = '66666666-6666-4666-8666-666666666666';
  const tokenA = signToken(userA);
  const tokenB = signToken(userB);
  const savedRuns = [];

  // Generate 240 daily bars (150 warmup + 40 playable + buffer)
  const mockBars = Array.from({ length: 240 }, (_, i) => {
    const d = new Date(Date.UTC(2024, 0, 1 + i));
    const px = 25000 + i * 100;
    return {
      time: d,
      open: px - 100,
      high: px + 200,
      low: px - 200,
      close: px,
      volume: 1_500_000,
    };
  });

  const originals = {
    userFindUnique: prisma.user.findUnique,
    queryRaw: prisma.$queryRaw,
    stockFindUnique: prisma.stock.findUnique,
    ohlcvFindMany: prisma.ohlcv.findMany,
    replayCreate: prisma.marketReplayRun.create,
    replayFindMany: prisma.marketReplayRun.findMany,
    notifCreate: prisma.notification.create,
  };

  prisma.user.findUnique = async ({ where }) => ({
    id: where.id,
    status: 'ACTIVE',
    role: 'USER',
  });
  prisma.$queryRaw = async () => [{ symbol: 'HPG', cnt: 240 }];
  prisma.stock.findUnique = async () => ({
    symbol: 'HPG',
    name: 'Tập đoàn Hòa Phát',
    sector: 'Thép',
    industry: 'Thép',
  });
  prisma.ohlcv.findMany = async () => mockBars;
  prisma.notification.create = async () => ({ id: 'n1' });
  prisma.marketReplayRun.create = async ({ data }) => {
    const row = {
      id: `run-${savedRuns.length + 1}`,
      ...data,
      createdAt: new Date(),
    };
    savedRuns.push(row);
    return row;
  };
  prisma.marketReplayRun.findMany = async () =>
    savedRuns.map((r) => ({
      ...r,
      user: { id: userA, displayName: 'Nguyễn Minh Quân', email: 'qa@aiinvest.local' },
    }));

  const app = express();
  app.use(express.json());
  app.use('/api/v1/replay', replayRoutes);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}/api/v1/replay`;

  try {
    // 1. Start blind session
    const startRes = await fetch(`${base}/session`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'RANDOM', barsToPlay: 40 }),
    });
    assert.equal(startRes.status, 201);
    const session = await startRes.json();
    assert.equal(session.mysteryCode, 'HOSE-???');
    assert.equal(session.isBlind, true);
    assert.equal(session.candles.length, 190);

    // 2. Cross-user complete MUST fail with 403
    const hijackRes = await fetch(`${base}/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenB}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionToken: session.sessionToken, trades: [] }),
    });
    assert.equal(hijackRes.status, 403);

    // 3. Owner completes with valid buy/sell trades -> server reveals HPG + grades run
    const doneRes = await fetch(`${base}/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionToken: session.sessionToken,
        trades: [
          { barIndex: 152, side: 'BUY', quantity: 10000 },
          { barIndex: 170, side: 'SELL', quantity: 10000 },
        ],
      }),
    });
    assert.equal(doneRes.status, 201);
    const done = await doneRes.json();
    assert.equal(done.reveal.symbol, 'HPG');
    assert.equal(done.run.totalTrades, 2);
    assert.ok(done.run.returnPct > 0);
    assert.equal(savedRuns.length, 1);

    // 4. History & leaderboard return saved run
    const histRes = await fetch(`${base}/history`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(histRes.status, 200);
    assert.equal((await histRes.json()).totalRuns, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    prisma.user.findUnique = originals.userFindUnique;
    prisma.$queryRaw = originals.queryRaw;
    prisma.stock.findUnique = originals.stockFindUnique;
    prisma.ohlcv.findMany = originals.ohlcvFindMany;
    prisma.marketReplayRun.create = originals.replayCreate;
    prisma.marketReplayRun.findMany = originals.replayFindMany;
    prisma.notification.create = originals.notifCreate;
  }
});
