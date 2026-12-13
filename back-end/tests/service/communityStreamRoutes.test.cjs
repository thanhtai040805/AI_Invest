/**
 * Layer 3 Real Express HTTP Router Integration Tests for Community Social Desk.
 * Mounts the real `communityRoutes` + `authMiddleware` + `rateLimiter` on an ephemeral
 * HTTP server and verifies end-to-end HTTP status codes, JSON schemas, Q10 entitlement
 * gating, moderation HELD routing, admin review RBAC, and zero-body wire discipline.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const jwt = require('jsonwebtoken');

const { config } = require('../../dist/config');
const prisma = require('../../dist/config/database').default;
const { redisService } = require('../../dist/services/redis.service');
const { billingService } = require('../../dist/modules/billing/billing.service');
const { xkiroCommunityLlmService } = require('../../dist/services/xkiroCommunityLlm.service');
const communityRoutes = require('../../dist/modules/community/community.routes').default;

function signToken(userId) {
  return jwt.sign({ userId }, config.jwt.accessSecret, { expiresIn: '1h' });
}

async function startServer() {
  const app = express();
  app.use(express.json());
  app.use('/api/v1/community', communityRoutes);
  app.use((err, _req, res, _next) => {
    const status = err?.statusCode || (err?.name === 'ZodError' ? 400 : 500);
    res.status(status).json({ error: err?.message || 'Internal error' });
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, baseUrl: `http://127.0.0.1:${port}/api/v1/community` };
}

test('L3 Routes: /stream, /wire (zero article_content), /composer/hints, /posts, /review, /hide-ai-reply, and Q10 /analyze', async () => {
  const originals = {
    redisIsConnected: redisService.isConnected,
    userFindUnique: prisma.user.findUnique,
    postFindMany: prisma.post.findMany,
    postFindUnique: prisma.post.findUnique,
    postCreate: prisma.post.create,
    postUpdate: prisma.post.update,
    storyFindMany: prisma.communityStory.findMany,
    storyUpdate: prisma.communityStory.update,
    adminCredCount: prisma.adminCredential.count,
    kdFindMany: prisma.knowledge_documents.findMany,
    kdFindUnique: prisma.knowledge_documents.findUnique,
    kdUpdate: prisma.knowledge_documents.update,
    subFindMany: prisma.userSubscription.findMany,
    reactionFindMany: prisma.reaction.findMany,
    newsReactionFindMany: prisma.communityNewsReaction.findMany,
    analysisFindUnique: prisma.communityNewsAnalysis.findUnique,
    analysisUpsert: prisma.communityNewsAnalysis.upsert,
    ratiosFindMany: prisma.financial_ratios.findMany,
    ohlcvFindMany: prisma.ohlcv.findMany,
    stockFindMany: prisma.stock.findMany,
    queryRaw: prisma.$queryRaw,
    getTokenMeter: billingService.getTokenMeterSnapshot,
    recordDeepUsage: billingService.recordCommunityDeepAnalysisUsage,
    analyzeNewsArticle: xkiroCommunityLlmService.analyzeNewsArticle,
  };

  let wireSelectedFields = null;
  let deepUsageCalls = [];
  let currentUserPlan = 'FREE';
  let adminMfaEnrolled = 0;
  const createdPosts = [];

  // Mock boundary adapters (DB + Redis + Billing + External LLM)
  redisService.isConnected = () => false;
  prisma.user.findUnique = async ({ where }) => {
    if (where.id === 'admin-1') return { id: 'admin-1', role: 'SUPER_ADMIN', status: 'ACTIVE' };
    if (where.id === 'user-free') return { id: 'user-free', role: 'USER', status: 'ACTIVE' };
    if (where.id === 'user-pro') return { id: 'user-pro', role: 'USER', status: 'ACTIVE' };
    return null;
  };
  prisma.userSubscription.findMany = async () => [];
  prisma.reaction.findMany = async () => [];
  prisma.communityNewsReaction.findMany = async () => [];
  prisma.communityStory.findMany = async () => [];
  prisma.communityStory.update = async () => ({});
  prisma.adminCredential.count = async () => adminMfaEnrolled;
  prisma.stock.findMany = async () => [];
  prisma.ohlcv.findMany = async () => [];
  prisma.financial_ratios.findMany = async () => [];

  prisma.post.findMany = async () => [
    {
      id: 'post-ai-1',
      authorId: 'bot-1',
      content: 'Thị trường quan tâm $TCB với P/E 8,3x.',
      taggedSymbols: ['TCB'],
      stanceTag: null,
      postKind: 'AI_BRIEF',
      status: 'PUBLISHED',
      metadata: {
        format: 'SIGNAL_BRIEF',
        headline: 'TCB định giá thấp hơn trung bình ngành',
        aiReply: { commentId: 'cmt-ai-1', hiddenByAuthor: false, verdicts: [] },
      },
      createdAt: new Date('2026-12-09T09:00:00Z'),
      author: { id: 'bot-1', displayName: 'AIInvest Research', email: 'bot@aiinvest.com', role: 'BOT' },
      comments: [
        {
          id: 'cmt-ai-1',
          authorId: 'bot-1',
          content: 'AI data check',
          createdAt: new Date('2026-12-09T09:30:00Z'),
          author: { id: 'bot-1', displayName: 'AIInvest Research', email: 'bot@aiinvest.com', role: 'BOT' },
        },
        {
          id: 'cmt-human-1',
          authorId: 'user-pro',
          content: 'Góc nhìn rất sắc nét về NIM quý tới.',
          createdAt: new Date('2026-12-09T09:45:00Z'),
          author: { id: 'user-pro', displayName: 'Minh Anh', email: 'pro@aiinvest.local', role: 'USER' },
        },
      ],
      _count: { comments: 2, reactions: 3 },
    },
  ];

  prisma.post.create = async ({ data }) => {
    const rec = {
      id: `post-new-${createdPosts.length + 1}`,
      ...data,
      createdAt: new Date(),
      author: { id: data.authorId, displayName: 'Test User' },
    };
    createdPosts.push(rec);
    return rec;
  };

  prisma.post.findUnique = async ({ where }) => {
    if (where.id === 'post-held-1') {
      return { id: 'post-held-1', authorId: 'user-free', status: 'HELD', metadata: { moderationFlags: ['PUMP_GUARANTEE'] } };
    }
    if (where.id === 'post-own-1') {
      return {
        id: 'post-own-1',
        authorId: 'user-free',
        status: 'PUBLISHED',
        metadata: { aiReply: { commentId: 'cmt-ai-9', hiddenByAuthor: false } },
      };
    }
    return null;
  };
  prisma.post.update = async ({ where, data }) => ({
    id: where.id,
    status: data.status || 'PUBLISHED',
    postKind: 'USER_THESIS',
  });

  prisma.knowledge_documents.findMany = async (args) => {
    wireSelectedFields = Object.keys(args.select || {});
    return [
      {
        id: 501,
        symbol: 'TCB',
        title: 'TCB báo lãi quý 3 tăng 26% nhờ thu nhập lãi thuần',
        source: 'cafef',
        published_date: new Date('2026-12-09T08:00:00Z'),
        created_at: new Date('2026-12-09T08:00:00Z'),
        event_type: 'EARNINGS',
        materiality: 'HIGH',
        community_tier: 'CANDIDATE',
      },
      {
        id: 502,
        symbol: 'HPG',
        title: 'HPG: Thông báo giao dịch cổ phiếu của người nội bộ Nguyễn Văn A',
        source: 'cafef',
        published_date: new Date('2026-12-09T07:30:00Z'),
        created_at: new Date('2026-12-09T07:30:00Z'),
        event_type: 'OTHER',
        materiality: 'LOW',
        community_tier: 'WIRE',
      },
    ];
  };

  prisma.knowledge_documents.findUnique = async ({ where }) => {
    if (where.id === 901 || where.id === 902) {
      return {
        id: where.id,
        symbol: 'TCB',
        title: 'TCB công bố KQKD quý 3 tăng trưởng mạnh',
        url: `https://cafef.vn/tcb-${where.id}.chn`,
        source: 'cafef',
        published_date: new Date('2026-12-09T08:00:00Z'),
        article_content: 'Ngân hàng Kỹ Thương báo lãi tăng trưởng 26% trong quý 3 với thu nhập lãi thuần cải thiện rõ rệt.'.repeat(6),
        article_pdf_text: null,
        article_images: [],
        community_tier: 'CANDIDATE',
        ai_summary: 'KQKD tích cực',
        materiality: 'HIGH',
        direction: 'POSITIVE',
        business_horizon: 'MEDIUM_TERM',
      };
    }
    return null;
  };
  prisma.knowledge_documents.update = async () => ({});

  prisma.$queryRaw = async (strings) => {
    const sql = Array.isArray(strings) ? strings.join(' ') : String(strings);
    if (sql.includes('FROM financial_ratios')) {
      return [
        {
          symbol: 'TCB',
          ratio_date: new Date('2026-09-30'),
          pe: 8.3,
          pb: 1.25,
          roe: 0.152,
          roa: 0.021,
          gross_margin: null,
          net_margin: 0.32,
          yoy_revenue_growth: 0.184,
          yoy_earnings_growth: 0.261,
          debt_equity: 4.5,
        },
      ];
    }
    return [];
  };

  prisma.communityNewsAnalysis.findUnique = async ({ where }) => {
    if (where.knowledgeDocId === 901) {
      return {
        knowledgeDocId: 901,
        symbol: 'TCB',
        providerSlot: 'xkiro:key1',
        model: 'qwen/qwen3.7-flash:free',
        analysisPayload: {
          scope: 'COMPANY',
          primary_event: 'EARNINGS',
          horizon_tag: 'LONG_TERM_MOAT',
          impact_polarity: 'POSITIVE',
          materiality_level: 'HIGH',
          magnitude: 4,
          evidence_strength: 'HIGH',
          affected_entities: [],
          core_fundamental_takeaway: 'Cached deep analysis payload.',
          bull_case_catalyst: 'Strong NII.',
          bull_case_points: [],
          bear_case_risk: 'NIM compression.',
          bear_case_points: [],
          valuation_context_note: 'P/E 8,3x.',
          next_bctc_metric_to_watch: 'NIM & NPL.',
          bctc_verification_checklist: [],
          evidence_fact_ids: [],
        },
        valuationSnapshot: { symbol: 'TCB', price: 21000, pe: 8.3 },
        createdAt: new Date('2026-12-09T08:15:00Z'),
      };
    }
    return null;
  };

  prisma.communityNewsAnalysis.upsert = async ({ create }) => ({
    ...create,
    createdAt: new Date('2026-12-09T09:00:00Z'),
  });

  billingService.getTokenMeterSnapshot = async () => ({
    planCode: currentUserPlan,
    planDisplayName: currentUserPlan === 'PRO' ? 'Pro' : 'Free',
    usedEffectiveTokens: 1000,
    weeklyQuotaTokens: 500_000,
  });

  billingService.recordCommunityDeepAnalysisUsage = async (entry) => {
    deepUsageCalls.push(entry);
  };

  xkiroCommunityLlmService.analyzeNewsArticle = async () => ({
    ok: true,
    degraded: false,
    providerSlot: 'xkiro:key1',
    model: 'qwen/qwen3.7-flash:free',
    usage: { promptTokens: 1200, completionTokens: 450, latencyMs: 800 },
    payload: {
      scope: 'COMPANY',
      primary_event: 'EARNINGS',
      horizon_tag: 'LONG_TERM_MOAT',
      impact_polarity: 'POSITIVE',
      materiality_level: 'HIGH',
      magnitude: 4,
      evidence_strength: 'HIGH',
      affected_entities: [{ name: 'TCB', type: 'COMPANY', impact: 'POSITIVE' }],
      core_fundamental_takeaway: 'LNST quý 3 tăng 26% tạo vùng đệm định giá khi P/E duy trì ở 8,3x.',
      bull_case_catalyst: 'Tăng trưởng thu nhập lãi thuần tích cực.',
      bull_case_points: ['CASA duy trì cao'],
      bear_case_risk: 'Áp lực chi phí vốn ngắn hạn.',
      bear_case_points: ['Biên NIM chịu sức ép cạnh tranh'],
      valuation_context_note: 'Định giá P/E 8,3x cần quan sát cùng diễn biến chất lượng tài sản quý tới.',
      next_bctc_metric_to_watch: 'Tỷ lệ nợ xấu và chi phí dự phòng.',
      bctc_verification_checklist: ['Theo dõi NIM trên 4,2%'],
      evidence_fact_ids: [],
    },
  });

  const { server, baseUrl } = await startServer();
  try {
    // 1. GET /stream — human comments ordered BEFORE AI reply
    const streamRes = await fetch(`${baseUrl}/stream?tab=hot`);
    assert.equal(streamRes.status, 200);
    const streamData = await streamRes.json();
    assert.equal(streamData.tab, 'hot');
    assert.ok(streamData.items.length >= 1);
    const firstPost = streamData.items.find((i) => i.id === 'post-ai-1');
    assert.ok(firstPost);
    assert.equal(firstPost.topComments[0].authorIsAi, false, 'Human comment MUST precede AI reply');
    assert.equal(firstPost.topComments[1].authorIsAi, true);

    // 2. GET /wire — ZERO article_content selected & routine admin filing grouped separately
    const wireRes = await fetch(`${baseUrl}/wire?filter=material`);
    assert.equal(wireRes.status, 200);
    const wireData = await wireRes.json();
    assert.equal(wireSelectedFields.includes('article_content'), false, 'Wire query must NEVER select article_content');
    assert.equal(wireData.items.length, 1);
    assert.equal(wireData.items[0].docId, 501);
    assert.equal(wireData.adminFilingsCount, 1);
    assert.equal(wireData.adminFilings[0].docId, 502);

    // 3. GET /composer/hints — flags P/E 3x vs DB 8,3x
    const hintRes = await fetch(`${baseUrl}/composer/hints?text=${encodeURIComponent('$TCB đang ở P/E 3x rất rẻ')}`);
    assert.equal(hintRes.status, 200);
    const hintData = await hintRes.json();
    assert.equal(hintData.hints.length, 1);
    assert.equal(hintData.hints[0].ticker, 'TCB');
    assert.equal(hintData.hints[0].systemDisplay, '8,3x');

    // 4. POST /posts — normal thesis PUBLISHED + pump spam HELD
    const freeToken = signToken('user-free');
    const cleanPostRes = await fetch(`${baseUrl}/posts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${freeToken}` },
      body: JSON.stringify({
        content: '$TCB đang giữ ROE ổn định quanh 15% và P/E 8,3x, cần theo dõi thêm chi phí vốn.',
        kind: 'THESIS',
        stanceTag: 'WATCH',
        quotedDocId: 501,
      }),
    });
    assert.equal(cleanPostRes.status, 201);
    const cleanPost = await cleanPostRes.json();
    assert.equal(cleanPost.heldForModeration, false);
    assert.equal(cleanPost.status, 'PUBLISHED');

    const spamPostRes = await fetch(`${baseUrl}/posts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${freeToken}` },
      body: JSON.stringify({
        content: 'Vào room zalo VIP múc siêu cổ x3 tài khoản ngay t.me/vip99',
      }),
    });
    assert.equal(spamPostRes.status, 201);
    const spamPost = await spamPostRes.json();
    assert.equal(spamPost.heldForModeration, true);
    assert.equal(spamPost.status, 'HELD');

    // 5. POST /posts/:id/review — non-admin 403, SUPER_ADMIN 200
    const nonAdminReview = await fetch(`${baseUrl}/posts/post-held-1/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${freeToken}` },
      body: JSON.stringify({ action: 'APPROVE' }),
    });
    assert.equal(nonAdminReview.status, 403);

    const adminToken = signToken('admin-1');
    // When MFA is enrolled, bearer JWT alone MUST be blocked (401 ADMIN_MFA_REQUIRED)
    adminMfaEnrolled = 1;
    const adminNoMfaReview = await fetch(`${baseUrl}/posts/post-held-1/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'APPROVE' }),
    });
    assert.equal(adminNoMfaReview.status, 401);
    assert.equal((await adminNoMfaReview.json()).code, 'ADMIN_MFA_REQUIRED');

    adminMfaEnrolled = 0;
    const adminReview = await fetch(`${baseUrl}/posts/post-held-1/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'APPROVE' }),
    });
    assert.equal(adminReview.status, 200);
    const reviewBody = await adminReview.json();
    assert.equal(reviewBody.post.status, 'PUBLISHED');

    // 6. POST /posts/:id/hide-ai-reply — other user 403, author 200
    const proToken = signToken('user-pro');
    const otherHide = await fetch(`${baseUrl}/posts/post-own-1/hide-ai-reply`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${proToken}` },
    });
    assert.equal(otherHide.status, 403);

    const ownHide = await fetch(`${baseUrl}/posts/post-own-1/hide-ai-reply`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${freeToken}` },
    });
    assert.equal(ownHide.status, 200);
    assert.equal((await ownHide.json()).hidden, true);

    // 7. Q10 Entitlement: FREE user CAN read cached doc 901 (200), BLOCKED on uncached doc 902 (403 PLAN_REQUIRED)
    currentUserPlan = 'FREE';
    const cachedFree = await fetch(`${baseUrl}/news/901/analyze`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${freeToken}` },
    });
    assert.equal(cachedFree.status, 200);
    assert.equal((await cachedFree.json()).cached, true);
    assert.equal(deepUsageCalls.length, 0);

    const uncachedFree = await fetch(`${baseUrl}/news/902/analyze`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${freeToken}` },
    });
    assert.equal(uncachedFree.status, 403);
    const uncachedFreeBody = await uncachedFree.json();
    assert.equal(uncachedFreeBody.code, 'PLAN_REQUIRED');

    // 8. Q10 Entitlement: PRO user succeeds on uncached doc 902 (200) and deducts billing meter
    currentUserPlan = 'PRO';
    const uncachedPro = await fetch(`${baseUrl}/news/902/analyze`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${proToken}` },
    });
    assert.equal(uncachedPro.status, 200);
    const uncachedProBody = await uncachedPro.json();
    assert.equal(uncachedProBody.cached, false);
    assert.equal(uncachedProBody.degraded, false);
    assert.equal(deepUsageCalls.length, 1);
    assert.equal(deepUsageCalls[0].userId, 'user-pro');
    assert.equal(deepUsageCalls[0].promptTokens, 1200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    redisService.isConnected = originals.redisIsConnected;
    prisma.user.findUnique = originals.userFindUnique;
    prisma.post.findMany = originals.postFindMany;
    prisma.post.findUnique = originals.postFindUnique;
    prisma.post.create = originals.postCreate;
    prisma.post.update = originals.postUpdate;
    prisma.communityStory.findMany = originals.storyFindMany;
    prisma.communityStory.update = originals.storyUpdate;
    prisma.adminCredential.count = originals.adminCredCount;
    prisma.knowledge_documents.findMany = originals.kdFindMany;
    prisma.knowledge_documents.findUnique = originals.kdFindUnique;
    prisma.knowledge_documents.update = originals.kdUpdate;
    prisma.userSubscription.findMany = originals.subFindMany;
    prisma.reaction.findMany = originals.reactionFindMany;
    prisma.communityNewsReaction.findMany = originals.newsReactionFindMany;
    prisma.communityNewsAnalysis.findUnique = originals.analysisFindUnique;
    prisma.communityNewsAnalysis.upsert = originals.analysisUpsert;
    prisma.financial_ratios.findMany = originals.ratiosFindMany;
    prisma.ohlcv.findMany = originals.ohlcvFindMany;
    prisma.stock.findMany = originals.stockFindMany;
    prisma.$queryRaw = originals.queryRaw;
    billingService.getTokenMeterSnapshot = originals.getTokenMeter;
    billingService.recordCommunityDeepAnalysisUsage = originals.recordDeepUsage;
    xkiroCommunityLlmService.analyzeNewsArticle = originals.analyzeNewsArticle;
  }
});
