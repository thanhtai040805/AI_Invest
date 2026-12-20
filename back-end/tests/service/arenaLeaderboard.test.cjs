/**
 * Layer 1 + Layer 3 Verification for 1B Arena (Period Returns, Risk Sorting, 1-v-1 Rival Duel, Rival Insight Tier Gate):
 * - L1: resolveTierBadge, computeMaxDrawdownPct, computePeriodReturnPct, computeNavSeriesMaxDrawdownPct, computeRiskAdjustedScore
 * - L3: /api/v1/arena/{leaderboard?period&sortBy, head-to-head?opponentId, rival/:targetId, privacy, verified-position/:symbol}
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
  isInternalSystemAccount,
  resolveTierBadge,
  computeMaxDrawdownPct,
  computeNavSeriesMaxDrawdownPct,
  computePeriodReturnPct,
  computeRiskAdjustedScore,
  AI_FUND_COMPETITOR_ID,
} = require('../../dist/modules/arena/arena.service');
const arenaRoutes = require('../../dist/modules/arena/arena.routes').default;

function signToken(userId) {
  return jwt.sign({ userId }, config.jwt.accessSecret, { expiresIn: '1h' });
}

test('L1 Arena pure helpers: tier badge, period return, NAV max drawdown, and risk-adjusted score', () => {
  assert.equal(
    resolveTierBadge({ isAiFund: true, returnPct: 12, aiReturnPct: 12, qualified: true }),
    'Chuẩn 12 AI Agents',
  );
  assert.equal(
    resolveTierBadge({ isAiFund: false, returnPct: 15, aiReturnPct: 8, qualified: false }),
    'Tân binh',
  );
  assert.equal(
    resolveTierBadge({ isAiFund: false, returnPct: 15, aiReturnPct: 8, qualified: true }),
    'Chinh phục AI',
  );
  assert.equal(
    resolveTierBadge({ isAiFund: false, returnPct: 6, aiReturnPct: 8, qualified: true }),
    'Kỷ luật Vàng',
  );

  assert.equal(computeMaxDrawdownPct([0, 10, 20, 5, -4, 8]), -20);
  assert.equal(computeMaxDrawdownPct([0, 2, 5, 9]), 0);

  // Period-anchored return: baseNav = 1.2B -> current = 1.32B => +10.00% (NOT +32% all-time!)
  assert.equal(computePeriodReturnPct(1_320_000_000, 1_200_000_000), 10);
  assert.equal(computeNavSeriesMaxDrawdownPct([1_000_000_000, 1_200_000_000, 1_080_000_000, 1_150_000_000]), -10);

  // Risk-adjusted score: +12% / max(3, |-4%|) = 3.00 vs +12% / max(3, |-20%|) = 0.60
  assert.equal(computeRiskAdjustedScore(12, -4), 3);
  assert.equal(computeRiskAdjustedScore(12, -20), 0.6);

  assert.equal(isInternalSystemAccount({ email: 'replay-abc@local.invalid', role: 'USER' }), true);
  assert.equal(isInternalSystemAccount({ email: 'local-replay-1@aiinvest.internal', role: 'USER' }), true);
  assert.equal(isInternalSystemAccount({ email: 'bot@aiinvest.com', role: 'USER' }), true);
  assert.equal(isInternalSystemAccount({ email: 'investor@gmail.com', role: 'USER' }), false);
});

test('L3 Arena HTTP routes: period returns, risk sorting, rival duel, rival insight tier gate, and verified position', async () => {
  const userFree = '44444444-4444-4444-8444-444444444444';
  const userPro = '77777777-7777-4777-8777-777777777777';
  const tokenFree = signToken(userFree);
  const tokenPro = signToken(userPro);
  let arenaPublicFlag = true;

  const originals = {
    userFindUnique: prisma.user.findUnique,
    userFindMany: prisma.user.findMany,
    userUpdate: prisma.user.update,
    positionFindMany: prisma.position.findMany,
    positionFindFirst: prisma.position.findFirst,
    orderGroupBy: prisma.order.groupBy,
    orderCount: prisma.order.count,
    orderFindMany: prisma.order.findMany,
    subFindMany: prisma.userSubscription.findMany,
    aiAccFindUnique: prisma.portfolio_account.findUnique,
    navFindFirst: prisma.portfolio_nav_history.findFirst,
    navFindMany: prisma.portfolio_nav_history.findMany,
    paperFindMany: prisma.paper_trades.findMany,
    paperCount: prisma.paper_trades.count,
    stockFindMany: prisma.stock.findMany,
    queryRaw: prisma.$queryRaw,
    notifFindUnique: prisma.notification.findUnique,
    notifCreate: prisma.notification.create,
    getTokenMeter: billingService.getTokenMeterSnapshot.bind(billingService),
  };

  billingService.getTokenMeterSnapshot = async (uid) => ({
    planCode: uid === userPro ? 'PRO' : 'FREE',
    planDisplayName: uid === userPro ? 'Pro' : 'Free',
    weekKeyIct: '2026-W51',
    usedEffectiveTokens: 0,
    weeklyQuotaTokens: 2_200_000,
    usedPct: 0,
    remainingPct: 100,
    nextResetAtIso: new Date().toISOString(),
    secondsUntilReset: 3600,
    cacheSavingsPct: 0,
    turnCount: 0,
    subscriptionEndsAtIso: null,
  });

  prisma.notification.findUnique = async () => ({ id: 'existing' });
  prisma.notification.create = async () => ({ id: 'n1' });

  prisma.user.findUnique = async ({ where }) => ({
    id: where.id ?? userFree,
    status: 'ACTIVE',
    role: 'USER',
    arenaPublic: arenaPublicFlag,
    cashBalance: 900_000_000,
  });
  prisma.user.findMany = async () => [
    {
      id: userFree,
      displayName: 'Nguyễn Minh Quân',
      email: 'quan@aiinvest.local',
      role: 'USER',
      cashBalance: 900_000_000,
      winRate: 66.7,
      arenaPublic: arenaPublicFlag,
    },
    {
      id: userPro,
      displayName: 'Lê Thảo Vy',
      email: 'vy@aiinvest.local',
      role: 'USER',
      cashBalance: 1_120_000_000,
      winRate: 75.0,
      arenaPublic: true,
    },
  ];
  prisma.user.update = async ({ data }) => {
    if (typeof data.arenaPublic === 'boolean') arenaPublicFlag = data.arenaPublic;
    return { id: userFree, arenaPublic: arenaPublicFlag };
  };
  prisma.position.findMany = async ({ where }) => {
    if (where?.userId === userPro || where?.userId !== undefined && where?.userId !== userFree) return [];
    return [{ userId: userFree, symbol: 'FPT', quantity: 2000, avgPrice: 100000 }];
  };
  prisma.position.findFirst = async () => ({
    symbol: 'FPT',
    quantity: 2000,
    avgPrice: 100000,
  });
  prisma.order.groupBy = async () => [
    { userId: userFree, _count: { _all: 5 } },
    { userId: userPro, _count: { _all: 6 } },
  ];
  prisma.order.count = async () => 12;
  prisma.order.findMany = async () => [
    {
      id: 'ord-1',
      symbol: 'FPT',
      side: 'BUY',
      quantity: 2000,
      price: 100000,
      createdAt: new Date('2026-12-10T04:00:00Z'),
    },
  ];
  prisma.userSubscription.findMany = async () => [{ userId: userPro, planCode: 'PRO' }];
  prisma.portfolio_account.findUnique = async () => ({
    account_id: 'MAIN_FUND',
    total_nav: 1_080_000_000,
    drawdown_tier: 'GREEN',
  });
  prisma.portfolio_nav_history.findFirst = async () => null;
  // userFree had volatile peak 1.3B -> trough 1.04B (-20% DD), while userPro rose steadily (0% DD)
  prisma.portfolio_nav_history.findMany = async ({ where }) => {
    if (where?.account_id?.in) {
      return [
        { account_id: userFree, total_nav: 1_300_000_000 },
        { account_id: userFree, total_nav: 1_040_000_000 },
        { account_id: userPro, total_nav: 1_050_000_000 },
        { account_id: userPro, total_nav: 1_120_000_000 },
      ];
    }
    return [];
  };
  prisma.paper_trades.findMany = async () => [
    { id: 1, ticker: 'MWG', action: 'BUY', status: 'OPEN', price: 65000, quantity: 3000, date: new Date() },
  ];
  prisma.paper_trades.count = async () => 12;
  prisma.stock.findMany = async () => [{ symbol: 'FPT', refPrice: 120000 }];
  prisma.$queryRaw = async () => [{ ticker: 'FPT', px: 120000 }];

  const app = express();
  app.use(express.json());
  app.use('/api/v1/arena', arenaRoutes);
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}/api/v1/arena`;

  try {
    // 1. Head-to-head requires auth
    const unauthH2h = await fetch(`${base}/head-to-head`);
    assert.equal(unauthH2h.status, 401);

    // 2. Default sort (return): userFree (+14%) > userPro (+12%) > AI Fund (+8%)
    const lbReturn = await (
      await fetch(`${base}/leaderboard?period=all&sortBy=return`, {
        headers: { Authorization: `Bearer ${tokenFree}` },
      })
    ).json();
    assert.equal(lbReturn.entries[0].id, userFree);
    assert.equal(lbReturn.entries[0].returnPct, 14);
    assert.equal(lbReturn.entries[0].maxDrawdownPct, -20);
    assert.equal(lbReturn.entries[1].id, userPro);
    assert.equal(lbReturn.entries[1].maxDrawdownPct, 0);

    // 3. Risk-adjusted sort (sortBy=risk): steady userPro (12/3=4.0) overtakes volatile userFree (14/20=0.7)!
    const lbRisk = await (
      await fetch(`${base}/leaderboard?period=all&sortBy=risk`, {
        headers: { Authorization: `Bearer ${tokenFree}` },
      })
    ).json();
    assert.equal(lbRisk.entries[0].id, userPro);
    assert.equal(lbRisk.entries[0].riskScore, 4);

    // 4. Custom 1-v-1 Rival Duel via opponentId
    const h2hRival = await (
      await fetch(`${base}/head-to-head?period=all&opponentId=${userPro}`, {
        headers: { Authorization: `Bearer ${tokenFree}` },
      })
    ).json();
    assert.equal(h2hRival.opponent.id, userPro);
    assert.equal(h2hRival.opponent.displayName, 'Lê Thảo Vy');

    // 5. Rival Insight tier gate: FREE inspecting userPro -> lockedDetail=true; PRO inspecting userFree -> full positions & trades!
    const freePeek = await (
      await fetch(`${base}/rival/${userPro}`, {
        headers: { Authorization: `Bearer ${tokenFree}` },
      })
    ).json();
    assert.equal(freePeek.lockedDetail, true);
    assert.equal(freePeek.openPositions.length, 0);

    const freeAiPeek = await (
      await fetch(`${base}/rival/${AI_FUND_COMPETITOR_ID}`, {
        headers: { Authorization: `Bearer ${tokenFree}` },
      })
    ).json();
    assert.equal(freeAiPeek.lockedDetail, false);
    assert.equal(freeAiPeek.isAiFund, true);
    assert.ok(freeAiPeek.recentTrades.length >= 1);

    const proPeek = await (
      await fetch(`${base}/rival/${userFree}`, {
        headers: { Authorization: `Bearer ${tokenPro}` },
      })
    ).json();
    assert.equal(proPeek.lockedDetail, false);
    assert.equal(proPeek.openPositions.length, 1);
    assert.equal(proPeek.openPositions[0].symbol, 'FPT');
    assert.equal(proPeek.recentTrades.length, 1);

    // 6. Verified position proof & Privacy toggle
    const vpJson = await (
      await fetch(`${base}/verified-position/fpt`, {
        headers: { Authorization: `Bearer ${tokenFree}` },
      })
    ).json();
    assert.equal(vpJson.verifiedPosition.pnlPct, 20);

    const privRes = await fetch(`${base}/privacy`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${tokenFree}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ arenaPublic: false }),
    });
    assert.equal(privRes.status, 200);
    assert.equal((await privRes.json()).arenaPublic, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    prisma.user.findUnique = originals.userFindUnique;
    prisma.user.findMany = originals.userFindMany;
    prisma.user.update = originals.userUpdate;
    prisma.position.findMany = originals.positionFindMany;
    prisma.position.findFirst = originals.positionFindFirst;
    prisma.order.groupBy = originals.orderGroupBy;
    prisma.order.count = originals.orderCount;
    prisma.order.findMany = originals.orderFindMany;
    prisma.userSubscription.findMany = originals.subFindMany;
    prisma.portfolio_account.findUnique = originals.aiAccFindUnique;
    prisma.portfolio_nav_history.findFirst = originals.navFindFirst;
    prisma.portfolio_nav_history.findMany = originals.navFindMany;
    prisma.paper_trades.findMany = originals.paperFindMany;
    prisma.paper_trades.count = originals.paperCount;
    prisma.stock.findMany = originals.stockFindMany;
    prisma.$queryRaw = originals.queryRaw;
    prisma.notification.findUnique = originals.notifFindUnique;
    prisma.notification.create = originals.notifCreate;
    billingService.getTokenMeterSnapshot = originals.getTokenMeter;
  }
});
