/**
 * Layer 1 + Layer 2 + Layer 3 Verification for Server-Authoritative Market Replay Studio:
 * - L1: Plan tiering rules (FREE/PRO/PREMIUM), ICT day reset window, S/A/B/C/D grading
 * - L2: Strict anti-cheat (0 future candles leaked in network, T+2.5 lock, single-use lock 409,
 *       forfeit excluded from leaderboard, FREE 403 tier gates + 429 3/day cap, cross-user 403)
 * - L3: PRO tier unlocks CRASH_2022 + 60P + server-side auto SL/TP + 100% completion leaderboard entry
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

const { config } = require('../../dist/config');
const prisma = require('../../dist/config/database').default;
const { billingService } = require('../../dist/modules/billing/billing.service');
const {
  computeReplayGrade,
  getPlanReplayRules,
  resolveIctDayWindow,
  _resetLocalReplayStoresForTest,
} = require('../../dist/modules/replay/replay.service');
const replayRoutes = require('../../dist/modules/replay/replay.routes').default;

function signToken(userId) {
  return jwt.sign({ userId }, config.jwt.accessSecret, { expiresIn: '1h' });
}

test('L1 Replay plan rules, ICT day boundary, and S/A/B/C/D grading', () => {
  const free = getPlanReplayRules('FREE');
  assert.equal(free.dailyLimit, 3);
  assert.deepEqual(free.allowedModes, ['RANDOM']);
  assert.deepEqual(free.allowedBarLengths, [40]);
  assert.equal(free.allowSltp, false);
  assert.equal(free.historyLimit, 5);

  const pro = getPlanReplayRules('PRO');
  assert.equal(pro.dailyLimit, null);
  assert.deepEqual(pro.allowedBarLengths, [40, 60, 90]);
  assert.equal(pro.allowSltp, true);
  assert.equal(pro.allowSectorFilter, false);

  const prem = getPlanReplayRules('PREMIUM');
  assert.equal(prem.allowSectorFilter, true);
  assert.equal(prem.historyLimit, 100);

  const day = resolveIctDayWindow(new Date('2026-12-20T17:30:00.000Z')); // 00:30 ICT Dec 21
  assert.equal(day.dayKeyIct, '2026-12-21');

  assert.equal(computeReplayGrade({ returnPct: 18, alphaPct: 7, maxDrawdownPct: -5, totalTrades: 4 }), 'S');
  assert.equal(computeReplayGrade({ returnPct: 10, alphaPct: 1, maxDrawdownPct: -8, totalTrades: 4 }), 'A');
  assert.equal(computeReplayGrade({ returnPct: 0, alphaPct: 0, maxDrawdownPct: -2, totalTrades: 0 }), 'C');
  assert.equal(computeReplayGrade({ returnPct: -12, alphaPct: -15, maxDrawdownPct: -18, totalTrades: 3 }), 'D');
});

test('L2+L3 Server-Authoritative Anti-Cheat, FREE Tier Gates (403/429), Forfeit Exclusion, and PRO Auto SL/TP', async () => {
  _resetLocalReplayStoresForTest();

  const freeUser = '55555555-5555-4555-8555-555555555555';
  const proUser = '66666666-6666-4666-8666-666666666666';
  const tokenFree = signToken(freeUser);
  const tokenPro = signToken(proUser);
  const savedRuns = [];

  // 260 daily bars with rising prices so TP triggers predictably after T+2 unlocks
  const mockBars = Array.from({ length: 260 }, (_, i) => {
    const d = new Date(Date.UTC(2024, 0, 1 + i));
    const px = 20000 + i * 250;
    return {
      time: d,
      open: px - 100,
      high: px + 300,
      low: px - 250,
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
    replayCount: prisma.marketReplayRun.count,
    notifCreate: prisma.notification.create,
    getTokenMeter: billingService.getTokenMeterSnapshot.bind(billingService),
  };

  billingService.getTokenMeterSnapshot = async (uid) => ({
    planCode: uid === proUser ? 'PRO' : 'FREE',
    planDisplayName: uid === proUser ? 'Pro' : 'Free',
    weekKeyIct: '2026-W51',
    usedEffectiveTokens: 0,
    weeklyQuotaTokens: uid === proUser ? 2_200_000 : 187_500,
    usedPct: 0,
    remainingPct: 100,
    nextResetAtIso: new Date().toISOString(),
    secondsUntilReset: 3600,
    cacheSavingsPct: 0,
    turnCount: 0,
    subscriptionEndsAtIso: null,
  });

  prisma.user.findUnique = async ({ where }) => ({
    id: where.id,
    status: 'ACTIVE',
    role: 'USER',
  });
  prisma.$queryRaw = async () => [{ symbol: 'HPG', cnt: 260 }];
  prisma.stock.findUnique = async () => ({
    symbol: 'HPG',
    name: 'Tập đoàn Hòa Phát',
    sector: 'Thép',
    industry: 'Thép',
  });
  prisma.ohlcv.findMany = async () => mockBars;
  prisma.notification.create = async () => ({ id: 'n1' });
  prisma.marketReplayRun.count = async ({ where }) =>
    savedRuns.filter((r) => r.userId === where.userId).length;
  prisma.marketReplayRun.create = async ({ data }) => {
    const row = {
      id: `run-${savedRuns.length + 1}`,
      ...data,
      createdAt: new Date(),
    };
    savedRuns.push(row);
    return row;
  };
  prisma.marketReplayRun.findMany = async ({ where }) => {
    let list = [...savedRuns];
    if (where?.userId) list = list.filter((r) => r.userId === where.userId);
    if (where?.totalTrades?.gte != null) list = list.filter((r) => r.totalTrades >= where.totalTrades.gte);
    if (where?.grade?.in) list = list.filter((r) => where.grade.in.includes(r.grade));
    return list.map((r) => ({
      ...r,
      user: {
        id: r.userId,
        displayName: r.userId === proUser ? 'Pro Trader' : 'Free Trader',
        email: 'trader@aiinvest.local',
      },
    }));
  };

  const app = express();
  app.use(express.json());
  app.use('/api/v1/replay', replayRoutes);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}/api/v1/replay`;

  try {
    // 1. FREE tier gates: CRASH_2022 & 60P MUST fail with 403 PLAN_UPGRADE_REQUIRED
    const blockedMode = await fetch(`${base}/session`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFree}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'CRASH_2022', barsToPlay: 40 }),
    });
    assert.equal(blockedMode.status, 403);
    assert.equal((await blockedMode.json()).code, 'PLAN_UPGRADE_REQUIRED');

    const blockedLen = await fetch(`${base}/session`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFree}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'RANDOM', barsToPlay: 60 }),
    });
    assert.equal(blockedLen.status, 403);

    // 2. FREE starts allowed 40P RANDOM session -> ZERO future candles leaked!
    const startFree = await fetch(`${base}/session`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFree}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'RANDOM', barsToPlay: 40 }),
    });
    assert.equal(startFree.status, 201);
    const freePayload = await startFree.json();
    assert.equal(freePayload.session.mysteryCode, 'HOSE-???');
    // Strictly 150 warmup + 1 current bar = 151 candles (39 future bars stay hidden on server!)
    assert.equal(freePayload.session.candles.length, 151);
    assert.equal(freePayload.session.totalBars, 190);
    assert.equal(freePayload.entitlements.dailyRemaining, 2);

    const freeSessId = freePayload.session.sessionId;

    // 3. Cross-user hijack MUST return 403
    const hijack = await fetch(`${base}/session/${freeSessId}/step`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenPro}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ steps: 1 }),
    });
    assert.equal(hijack.status, 403);

    // 4. FREE SL/TP MUST fail with 403 PLAN_UPGRADE_REQUIRED
    const freeSltp = await fetch(`${base}/session/${freeSessId}/sltp`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${tokenFree}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ stopLossPrice: 10000, takeProfitPrice: 90000 }),
    });
    assert.equal(freeSltp.status, 403);

    // 5. Server-authoritative BUY + T+2.5 lock + Step + SELL
    const buyRes = await fetch(`${base}/session/${freeSessId}/order`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFree}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ side: 'BUY', quantity: 5000 }),
    });
    assert.equal(buyRes.status, 201);
    const buyJson = await buyRes.json();
    assert.equal(buyJson.state.shares, 5000);
    assert.equal(buyJson.state.sellableShares, 0);
    assert.equal(buyJson.state.pendingT2Shares, 5000);

    // Immediate sell blocked by T+2.5
    const blockedSell = await fetch(`${base}/session/${freeSessId}/order`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFree}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ side: 'SELL', quantity: 5000 }),
    });
    assert.equal(blockedSell.status, 400);
    assert.equal((await blockedSell.json()).code, 'T2_SETTLEMENT_LOCKED');

    // Step +2 bars -> receives ONLY 2 newly revealed candles, unlocks shares
    const step2 = await fetch(`${base}/session/${freeSessId}/step`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFree}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ steps: 2 }),
    });
    assert.equal(step2.status, 200);
    const step2Json = await step2.json();
    assert.equal(step2Json.newCandles.length, 2);
    assert.equal(step2Json.state.sellableShares, 5000);

    // Sell succeeds
    const sellRes = await fetch(`${base}/session/${freeSessId}/order`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFree}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ side: 'SELL', quantity: 5000 }),
    });
    assert.equal(sellRes.status, 201);

    // 6. Forfeit mid-game -> reveals remainingCandles, grade='FORFEIT', EXCLUDED from leaderboard, single-use 409!
    const forfeitRes = await fetch(`${base}/session/${freeSessId}/forfeit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFree}` },
    });
    assert.equal(forfeitRes.status, 200);
    const forfeitJson = await forfeitRes.json();
    assert.equal(forfeitJson.completion.forfeited, true);
    assert.equal(forfeitJson.completion.qualifiedForLeaderboard, false);
    assert.equal(forfeitJson.completion.run.grade, 'FORFEIT');
    assert.equal(forfeitJson.remainingCandles.length, 37);

    // Second forfeit / step on finished session MUST return 409
    const replayAttack = await fetch(`${base}/session/${freeSessId}/forfeit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFree}` },
    });
    assert.equal(replayAttack.status, 409);

    // Leaderboard MUST NOT include forfeited run even though it had 2 trades
    const lbAfterForfeit = await (await fetch(`${base}/leaderboard`)).json();
    assert.equal(lbAfterForfeit.entries.length, 0);

    // 7. FREE daily cap: start 2nd and 3rd sessions succeed, 4th MUST fail with 429!
    const s2 = await fetch(`${base}/session`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFree}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'RANDOM', barsToPlay: 40 }),
    });
    assert.equal(s2.status, 201);
    const s3 = await fetch(`${base}/session`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFree}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'RANDOM', barsToPlay: 40 }),
    });
    assert.equal(s3.status, 201);
    const s4 = await fetch(`${base}/session`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenFree}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'RANDOM', barsToPlay: 40 }),
    });
    assert.equal(s4.status, 429);
    assert.equal((await s4.json()).code, 'DAILY_REPLAY_LIMIT_REACHED');

    // 8. PRO user unlocks CRASH_2022 + 40P/60P + server-side auto Take-Profit + 100% completion leaderboard entry!
    const startPro = await fetch(`${base}/session`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenPro}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'CRASH_2022', barsToPlay: 40 }),
    });
    assert.equal(startPro.status, 201);
    const proPayload = await startPro.json();
    const proSessId = proPayload.session.sessionId;
    const entryClose = proPayload.session.candles[proPayload.session.candles.length - 1].close;

    const proBuy = await fetch(`${base}/session/${proSessId}/order`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenPro}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ side: 'BUY', quantity: 10000 }),
    });
    assert.equal(proBuy.status, 201);

    // Set Take-Profit slightly above entry so it auto-triggers once T+2 settles
    const tpRes = await fetch(`${base}/session/${proSessId}/sltp`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${tokenPro}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ stopLossPrice: entryClose - 5000, takeProfitPrice: entryClose + 500 }),
    });
    assert.equal(tpRes.status, 200);

    // Step +5 bars -> auto Take-Profit MUST trigger after T+2 unlocks!
    const proStep5 = await fetch(`${base}/session/${proSessId}/step`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenPro}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ steps: 5 }),
    });
    assert.equal(proStep5.status, 200);
    const proStep5Json = await proStep5.json();
    assert.equal(proStep5Json.autoTriggeredEvents.length, 1);
    assert.equal(proStep5Json.autoTriggeredEvents[0].trigger, 'TAKE_PROFIT');
    assert.equal(proStep5Json.state.shares, 0);

    // Step through remaining bars to 100% completion -> auto-grades and enters leaderboard!
    let finalCompletion = null;
    for (let k = 0; k < 10; k++) {
      const r = await fetch(`${base}/session/${proSessId}/step`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${tokenPro}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ steps: 5 }),
      });
      assert.equal(r.status, 200);
      const j = await r.json();
      if (j.completion) {
        finalCompletion = j.completion;
        break;
      }
    }
    assert.ok(finalCompletion, 'PRO session should auto-complete at 100% bars');
    assert.equal(finalCompletion.forfeited, false);
    assert.equal(finalCompletion.qualifiedForLeaderboard, true);
    assert.ok(['S', 'A', 'B', 'C', 'D'].includes(finalCompletion.run.grade));

    const lbAfterPro = await (await fetch(`${base}/leaderboard`)).json();
    assert.equal(lbAfterPro.entries.length, 1);
    assert.equal(lbAfterPro.entries[0].displayName, 'Pro Trader');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    prisma.user.findUnique = originals.userFindUnique;
    prisma.$queryRaw = originals.queryRaw;
    prisma.stock.findUnique = originals.stockFindUnique;
    prisma.ohlcv.findMany = originals.ohlcvFindMany;
    prisma.marketReplayRun.create = originals.replayCreate;
    prisma.marketReplayRun.findMany = originals.replayFindMany;
    prisma.marketReplayRun.count = originals.replayCount;
    prisma.notification.create = originals.notifCreate;
    billingService.getTokenMeterSnapshot = originals.getTokenMeter;
  }
});
