/**
 * Layer 1 + Layer 3 Verification for Phase 3 (1B Arena, Head-to-Head vs AI Fund, Verified Position):
 * - L1: resolveTierBadge, computeMaxDrawdownPct
 * - L3: /api/v1/arena/leaderboard, /head-to-head (401 without auth), /privacy, /verified-position/:symbol
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

const { config } = require('../../dist/config');
const prisma = require('../../dist/config/database').default;
const {
  isInternalSystemAccount,
  resolveTierBadge,
  computeMaxDrawdownPct,
  AI_FUND_COMPETITOR_ID,
} = require('../../dist/modules/arena/arena.service');
const arenaRoutes = require('../../dist/modules/arena/arena.routes').default;

function signToken(userId) {
  return jwt.sign({ userId }, config.jwt.accessSecret, { expiresIn: '1h' });
}

test('L1 Arena pure helpers: tier badge hierarchy & max drawdown calculation', () => {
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

  // Peak +20% (1.20) -> trough -4% (0.96) => (0.96 - 1.20) / 1.20 = -20.00%
  assert.equal(computeMaxDrawdownPct([0, 10, 20, 5, -4, 8]), -20);
  assert.equal(computeMaxDrawdownPct([0, 2, 5, 9]), 0);

  // Exclude internal replay & bot accounts from public Arena leaderboard
  assert.equal(isInternalSystemAccount({ email: 'replay-abc@local.invalid', role: 'USER' }), true);
  assert.equal(isInternalSystemAccount({ email: 'local-replay-1@aiinvest.internal', role: 'USER' }), true);
  assert.equal(isInternalSystemAccount({ email: 'bot@aiinvest.com', role: 'USER' }), true);
  assert.equal(isInternalSystemAccount({ email: 'investor@gmail.com', role: 'USER' }), false);
});

test('L3 Arena HTTP routes: leaderboard ranking vs AI Fund, privacy toggle, verified position proof', async () => {
  const userA = '44444444-4444-4444-8444-444444444444';
  const tokenA = signToken(userA);
  let arenaPublicFlag = true;

  const originals = {
    userFindUnique: prisma.user.findUnique,
    userFindMany: prisma.user.findMany,
    userUpdate: prisma.user.update,
    positionFindMany: prisma.position.findMany,
    positionFindFirst: prisma.position.findFirst,
    orderGroupBy: prisma.order.groupBy,
    orderFindMany: prisma.order.findMany,
    subFindMany: prisma.userSubscription.findMany,
    aiAccFindUnique: prisma.portfolio_account.findUnique,
    navFindFirst: prisma.portfolio_nav_history.findFirst,
    navFindMany: prisma.portfolio_nav_history.findMany,
    paperFindMany: prisma.paper_trades.findMany,
    paperCount: prisma.paper_trades.count,
    stockFindMany: prisma.stock.findMany,
    queryRaw: prisma.$queryRaw,
  };

  prisma.user.findUnique = async ({ where }) => ({
    id: where.id ?? userA,
    status: 'ACTIVE',
    role: 'USER',
    arenaPublic: arenaPublicFlag,
    cashBalance: 900_000_000,
  });
  prisma.user.findMany = async () => [
    {
      id: userA,
      displayName: 'Nguyễn Minh Quân',
      email: 'quan@aiinvest.local',
      cashBalance: 900_000_000,
      winRate: 66.7,
      arenaPublic: arenaPublicFlag,
    },
  ];
  prisma.user.update = async ({ data }) => {
    if (typeof data.arenaPublic === 'boolean') arenaPublicFlag = data.arenaPublic;
    return { id: userA, arenaPublic: arenaPublicFlag };
  };
  prisma.position.findMany = async () => [
    { userId: userA, symbol: 'FPT', quantity: 2000, avgPrice: 100000 },
  ];
  prisma.position.findFirst = async () => ({
    symbol: 'FPT',
    quantity: 2000,
    avgPrice: 100000,
  });
  prisma.order.groupBy = async () => [{ userId: userA, _count: { _all: 5 } }];
  prisma.order.findMany = async () => [];
  prisma.userSubscription.findMany = async () => [{ userId: userA, planCode: 'PRO' }];
  prisma.portfolio_account.findUnique = async () => ({
    account_id: 'MAIN_FUND',
    total_nav: 1_080_000_000,
    drawdown_tier: 'GREEN',
  });
  prisma.portfolio_nav_history.findFirst = async () => null;
  prisma.portfolio_nav_history.findMany = async () => [];
  prisma.paper_trades.findMany = async () => [{ ticker: 'MWG' }];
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
    // Head-to-head requires auth
    const unauthH2h = await fetch(`${base}/head-to-head`);
    assert.equal(unauthH2h.status, 401);

    // Leaderboard ranks userA (NAV = 900M + 2000*120k = 1.14B -> +14%) ahead of AI Fund (+8%)
    const lbRes = await fetch(`${base}/leaderboard?period=all`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(lbRes.status, 200);
    const lb = await lbRes.json();
    assert.equal(lb.entries[0].id, userA);
    assert.equal(lb.entries[0].returnPct, 14);
    assert.equal(lb.entries[0].beatsAi, true);
    assert.equal(lb.entries[1].id, AI_FUND_COMPETITOR_ID);
    assert.equal(lb.entries[1].returnPct, 8);

    // Verified position lookup computes +20% server-side from real DB position
    const vpRes = await fetch(`${base}/verified-position/fpt`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(vpRes.status, 200);
    const vpJson = await vpRes.json();
    assert.equal(vpJson.verifiedPosition.symbol, 'FPT');
    assert.equal(vpJson.verifiedPosition.status, 'HOLDING');
    assert.equal(vpJson.verifiedPosition.pnlPct, 20);

    // Privacy toggle
    const privRes = await fetch(`${base}/privacy`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${tokenA}`, 'Content-Type': 'application/json' },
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
    prisma.order.findMany = originals.orderFindMany;
    prisma.userSubscription.findMany = originals.subFindMany;
    prisma.portfolio_account.findUnique = originals.aiAccFindUnique;
    prisma.portfolio_nav_history.findFirst = originals.navFindFirst;
    prisma.portfolio_nav_history.findMany = originals.navFindMany;
    prisma.paper_trades.findMany = originals.paperFindMany;
    prisma.paper_trades.count = originals.paperCount;
    prisma.stock.findMany = originals.stockFindMany;
    prisma.$queryRaw = originals.queryRaw;
  }
});
