const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  XkiroCommunityLlmService,
  extractAndParseJsonObject,
  maskKeyFingerprint,
  COMMUNITY_XKIRO_FREE_MODELS,
} = require('../../dist/services/xkiroCommunityLlm.service');

const {
  computeNewsReactionBreakdown,
  computeCommunityReputation,
  buildDegradedNewsAnalysisFallback,
  ratioDecimalToPct,
  decodeHtmlEntities,
  extractArticleMetaFromHtml,
  classifyNewsEventCategory,
  isNonInvestmentNoise,
  parseCafefListingHtml,
  parseVnEconomySitemapXml,
  buildTickerDirectory,
  resolveTickerFromText,
  analyzeNewsDocument,
  getNewsDetail,
} = require('../../dist/modules/community/communityEngagement.service');

const prisma = require('../../dist/config/database').default;

const SAMPLE_VALUATION = {
  symbol: 'FPT',
  price: 132000,
  changePct: 1.54,
  pe: 23.4,
  pb: 5.8,
  roe: 27.1,
  debtEquity: 0.45,
  grossMargin: 38.2,
  yoyRevenueGrowth: 20.5,
  yoyEarningsGrowth: 21.8,
  ratioDate: '2026-09-30',
};

const VALID_LLM_JSON = JSON.stringify({
  horizon_tag: 'LONG_TERM_MOAT',
  impact_polarity: 'POSITIVE',
  materiality_level: 'HIGH',
  core_fundamental_takeaway:
    'Hợp đồng chuyển đổi số quy mô lớn củng cố backlog doanh thu phần mềm nước ngoài nhiều năm.',
  bull_case_catalyst:
    'Biên lợi nhuận gộp 38.2% cùng ROE 27.1% giúp dòng tiền tự do tiếp tục mở rộng khi quy mô đơn hàng tăng.',
  bear_case_risk:
    'Chi phí nhân sự kỹ sư cao cấp có thể gây áp lực ngắn hạn lên biên lợi nhuận hoạt động.',
  valuation_context_note:
    'Với P/E 23.4x và tăng trưởng LNST 21.8%, thị trường đã phản ánh kỳ vọng cao nên cần biên an toàn khi tích sản.',
  next_bctc_metric_to_watch: 'Tốc độ tăng trưởng doanh thu ký mới và biên lợi nhuận gộp mảng CNTT nước ngoài.',
});

function makeJsonResponse(status, bodyObj, headers = {}) {
  const bodyStr = typeof bodyObj === 'string' ? bodyObj : JSON.stringify(bodyObj);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name) {
        const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
        return key ? headers[key] : null;
      },
    },
    async json() {
      return JSON.parse(bodyStr);
    },
    async text() {
      return bodyStr;
    },
  };
}

// ── LAYER 1: Pure Unit Invariants ─────────────────────────────────────────────

test('L1: extractAndParseJsonObject strips <think> tags, markdown fences, and trailing commas', () => {
  const raw = `<think>Đang suy luận nội bộ...</think>
\`\`\`json
{
  "horizon_tag": "LONG_TERM_MOAT",
  "impact_polarity": "POSITIVE",
}
\`\`\``;
  const parsed = extractAndParseJsonObject(raw);
  assert.equal(parsed.horizon_tag, 'LONG_TERM_MOAT');
  assert.equal(parsed.impact_polarity, 'POSITIVE');
  assert.equal(maskKeyFingerprint('sk-xt-1234567890abcd'), '***abcd');
});

test('L1: news 3-way reaction breakdown, community reputation scoring, and ratio scale guards', () => {
  const reactions = computeNewsReactionBreakdown([
    { vote: 'BULLISH_LONG_TERM' },
    { vote: 'BULLISH_LONG_TERM' },
    { vote: 'SHORT_TERM_NOISE' },
    { vote: 'FUNDAMENTAL_RISK' },
  ]);
  assert.equal(reactions.total, 4);
  assert.equal(reactions.pcts.BULLISH_LONG_TERM, 50);
  assert.equal(reactions.pcts.SHORT_TERM_NOISE, 25);
  assert.equal(reactions.pcts.FUNDAMENTAL_RISK, 25);

  const starter = computeCommunityReputation({
    newsCommentsCount: 2,
    newsVotesCount: 3,
    postCount: 0,
    helpfulReactions: 1,
  });
  assert.equal(starter.reputationScore, 2 * 5 + 3 * 2 + 1 * 3);
  assert.equal(starter.rank, 'Thành viên');

  const senior = computeCommunityReputation({
    newsCommentsCount: 10,
    newsVotesCount: 15,
    postCount: 5,
    helpfulReactions: 4,
  });
  assert.equal(senior.reputationScore, 132);
  assert.equal(senior.rank, 'Cố vấn Cộng đồng');

  // Ratio decimal-to-percent scale guard (prevents ROE 0.1% / growth 0.3% 100x bug)
  assert.equal(ratioDecimalToPct(0.260182), 26.02);
  assert.equal(ratioDecimalToPct(-0.059358), -5.94);
  assert.equal(ratioDecimalToPct(1.1), 110);
  assert.equal(ratioDecimalToPct(null), null);

  // HTML entity decoding & nested-div CafeF / VnEconomy body extraction
  assert.equal(decodeHtmlEntities('Th&#x1ECB; tr&#x1B0;&#x1EDD;ng &amp; V&#x129; m&#xF4;'), 'Thị trường & Vĩ mô');
  const nestedHtml = `
    <meta property="og:image" content="https://premedia.vneconomy.vn/test.png" />
    <meta property="og:description" content="Thanh kho&#x1EA3;n &#x111;&#x1EA1;t 14.240 t&#x1EF7; &#x111;&#x1ED3;ng." />
    <div class="detail-content afcbc-body">
      <p>Đoạn mở đầu về cổ phiếu FPT với doanh thu phần mềm nước ngoài tăng trưởng hai chữ số trong quý mới.</p>
      <div class="VCSortableInPreviewMode"><div class="caption-inner">Ảnh minh họa</div></div>
      <p>Đoạn thứ hai sau khối ảnh lồng nhau: ban lãnh đạo kỳ vọng biên lợi nhuận gộp tiếp tục cải thiện nhờ mảng AI và chuyển đổi số.</p>
      <p>Đoạn thứ ba: backlog hợp đồng ký mới vượt kế hoạch cả năm và dòng tiền từ hoạt động kinh doanh duy trì ở mức tích cực.</p>
    </div>
  `;
  const meta = extractArticleMetaFromHtml(nestedHtml);
  assert.equal(meta.ogImage, 'https://premedia.vneconomy.vn/test.png');
  assert.equal(meta.ogDescription, 'Thanh khoản đạt 14.240 tỷ đồng.');
  assert.ok(meta.bodyText && meta.bodyText.includes('Đoạn mở đầu'));
  assert.ok(meta.bodyText && meta.bodyText.includes('Đoạn thứ hai sau khối ảnh lồng nhau'));
  assert.ok(meta.bodyText && meta.bodyText.includes('Đoạn thứ ba'));
});

test('L1: News sync parsers, noise filter, title-first category classifier, and ticker resolution', () => {
  assert.equal(isNonInvestmentNoise('Tử vi 12 con giáp hôm nay cực chuẩn'), true);
  assert.equal(isNonInvestmentNoise('VCB báo lãi quý 4 tăng 18% nhờ thu nhập lãi thuần'), false);

  assert.equal(classifyNewsEventCategory('Lãi suất huy động ổn định, Ngân hàng Nhà nước hỗ trợ thanh khoản'), 'MACRO_POLICY');
  assert.equal(classifyNewsEventCategory('Tín dụng cuối năm áp sát mục tiêu 15%, ưu tiên vốn cho sản xuất'), 'MACRO_POLICY');
  assert.equal(classifyNewsEventCategory('Masan High-Tech Materials sắp chi hơn 3.000 tỷ tạm ứng cổ tức'), 'DIVIDEND_CAPITAL');
  assert.equal(classifyNewsEventCategory('HPG nâng công suất dự án thép Dung Quất 2'), 'PROJECT_CONTRACT');
  assert.equal(classifyNewsEventCategory('PNJ bổ nhiệm Phó Tổng Giám đốc mới'), 'LEGAL_GOVERNANCE');
  assert.equal(classifyNewsEventCategory('Khối ngoại mua ròng trở lại trên VN30'), 'MARKET_FLOW');
  assert.equal(classifyNewsEventCategory('FPT báo lợi nhuận sau thuế tăng 22%'), 'EARNINGS');

  const dir = buildTickerDirectory([
    { symbol: 'PNJ', shortName: 'Vàng bạc Đá quý Phú Nhuận' },
    { symbol: 'VCB', shortName: 'Ngân hàng Ngoại thương Việt Nam' },
    { symbol: 'TIN', shortName: 'VietCredit' },
  ]);
  assert.equal(resolveTickerFromText('20 ngày đổi chính sách của PNJ', '', dir), 'PNJ');
  assert.equal(resolveTickerFromText('Lãi suất huy động ổn định, Ngân hàng Nhà nước bơm thanh khoản', 'Tin tức vĩ mô chung', dir), 'GENERAL');

  const cafefHtml = `
    <div class="tlitem box-category-item">
      <a href="/pnj-cong-bo-kqkd-quy-4-1882612081200001.chn" title="PNJ công bố KQKD quý 4 khả quan"><img src="https://cafefcdn.com/pnj.jpg" /></a>
      <div class="knswli-right">
        <h3><a href="/pnj-cong-bo-kqkd-quy-4-1882612081200001.chn" title="PNJ công bố KQKD quý 4 khả quan">PNJ công bố KQKD quý 4 khả quan</a></h3>
        <span class="time" title="08/12/2026 14:30">08/12/2026</span>
        <p class="sapo">Doanh thu bán lẻ phục hồi mạnh trong mùa cao điểm.</p>
      </div>
    </div>
  `;
  const cafefItems = parseCafefListingHtml(cafefHtml);
  assert.equal(cafefItems.length, 1);
  assert.equal(cafefItems[0].url, 'https://cafef.vn/pnj-cong-bo-kqkd-quy-4-1882612081200001.chn');
  assert.equal(cafefItems[0].coverImage, 'https://cafefcdn.com/pnj.jpg');

  const sitemapXml = `
    <urlset>
      <url>
        <loc>https://vneconomy.vn/tin-chung-khoan-hom-nay.htm</loc>
        <lastmod>2026-12-08T08:15:00+07:00</lastmod>
        <image:image><image:loc>https://premedia.vneconomy.vn/chart.jpg</image:loc></image:image>
      </url>
    </urlset>
  `;
  const vnItems = parseVnEconomySitemapXml(sitemapXml);
  assert.equal(vnItems.length, 1);
  assert.equal(vnItems[0].image, 'https://premedia.vneconomy.vn/chart.jpg');
});

// ── LAYER 2: Unmocked Seam — Dual-Key Xkiro Rotation, Failover & Ledger ──────

test('L2: XkiroCommunityLlmService round-robins across 2 keys, fails over on 429, and never leaks raw keys', async () => {
  const outboundCalls = [];
  const ledgerRows = [];
  let now = 1_700_000_000_000;

  const svc = new XkiroCommunityLlmService({
    apiKeys: ['sk-xt-secret-key-one-1111', 'sk-xt-secret-key-two-2222'],
    baseUrl: 'https://api.xkiro.com/v1',
    nowFn: () => now,
    redisAdapter: {
      isConnected: () => false,
      incr: async () => 1,
      get: async () => null,
      setEx: async () => {},
    },
    recordUsage: async (entry) => {
      ledgerRows.push(entry);
    },
    fetchImpl: async (url, init) => {
      const auth = init.headers.Authorization;
      const body = JSON.parse(init.body);
      outboundCalls.push({ url, auth, model: body.model });
      return makeJsonResponse(200, {
        choices: [{ message: { content: VALID_LLM_JSON } }],
        usage: { prompt_tokens: 320, completion_tokens: 180 },
      });
    },
  });

  const input = {
    docId: 101,
    symbol: 'FPT',
    title: 'FPT ký hợp đồng chuyển đổi số 100 triệu USD tại Nhật Bản',
    content: 'FPT Software ký kết hợp đồng cung cấp dịch vụ chuyển đổi số dài hạn trị giá 100 triệu USD.',
    valuation: SAMPLE_VALUATION,
    userId: 'user-1',
  };

  // Call 1 -> Key #1 (slot_1), Call 2 -> Key #2 (slot_2), Call 3 -> wraps back to Key #1 (slot_1)
  const r1 = await svc.analyzeNewsArticle(input);
  const r2 = await svc.analyzeNewsArticle(input);
  const r3 = await svc.analyzeNewsArticle(input);

  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(r3.ok, true);
  assert.equal(r1.providerSlot, 'xkiro:slot_1');
  assert.equal(r2.providerSlot, 'xkiro:slot_2');
  assert.equal(r3.providerSlot, 'xkiro:slot_1');
  assert.equal(outboundCalls[0].auth, 'Bearer sk-xt-secret-key-one-1111');
  assert.equal(outboundCalls[1].auth, 'Bearer sk-xt-secret-key-two-2222');
  assert.equal(outboundCalls[2].auth, 'Bearer sk-xt-secret-key-one-1111');
  assert.equal(outboundCalls[0].model, COMMUNITY_XKIRO_FREE_MODELS[0]);

  // Verify ledger records masked slot only — zero raw secret leak
  assert.equal(ledgerRows.length, 3);
  assert.equal(ledgerRows[0].provider, 'xkiro:slot_1');
  assert.equal(ledgerRows[1].provider, 'xkiro:slot_2');
  assert.equal(JSON.stringify(ledgerRows).includes('sk-xt-'), false);
});

test('L2: Account 429 quota error on Key #1 immediately fails over to Key #2 on the same fast model & keeps Key #1 on cooldown', async () => {
  const outboundCalls = [];
  let now = 1_700_000_000_000;

  const svc = new XkiroCommunityLlmService({
    apiKeys: ['sk-xt-quota-burned-1111', 'sk-xt-healthy-key-2222'],
    baseUrl: 'https://api.xkiro.com/v1',
    nowFn: () => now,
    redisAdapter: {
      isConnected: () => false,
      incr: async () => 1,
      get: async () => null,
      setEx: async () => {},
    },
    recordUsage: async () => {},
    fetchImpl: async (_url, init) => {
      const auth = init.headers.Authorization;
      const body = JSON.parse(init.body);
      outboundCalls.push({ auth, model: body.model });
      if (auth.includes('quota-burned')) {
        return makeJsonResponse(429, { error: 'Daily quota exceeded for account' }, { 'Retry-After': '900' });
      }
      return makeJsonResponse(200, {
        choices: [{ message: { content: VALID_LLM_JSON } }],
        usage: { prompt_tokens: 300, completion_tokens: 150 },
      });
    },
  });

  const input = {
    docId: 102,
    symbol: 'FPT',
    title: 'FPT công bố KQKD tăng trưởng 21%',
    content: 'Lợi nhuận sau thuế tăng trưởng 21% nhờ mảng công nghệ.',
    valuation: SAMPLE_VALUATION,
  };

  // First call tries Key #1 -> 429 account quota -> immediately fails over to Key #2 on SAME primary model
  const first = await svc.analyzeNewsArticle(input);
  assert.equal(first.ok, true);
  assert.equal(first.providerSlot, 'xkiro:slot_2');
  assert.equal(first.model, COMMUNITY_XKIRO_FREE_MODELS[0]);
  assert.equal(outboundCalls.length, 2);
  assert.equal(outboundCalls[0].model, outboundCalls[1].model);

  // Second call should skip cooled-down Key #1 completely (0 wasted calls to Key #1)
  const second = await svc.analyzeNewsArticle(input);
  assert.equal(second.ok, true);
  assert.equal(second.providerSlot, 'xkiro:slot_2');
  assert.equal(outboundCalls.length, 3);
  assert.equal(outboundCalls[2].auth, 'Bearer sk-xt-healthy-key-2222');
});

test('L2: Exhausting both keys across all models returns explicit degraded=true (zero silent fail-open)', async () => {
  const svc = new XkiroCommunityLlmService({
    apiKeys: ['sk-xt-dead-1', 'sk-xt-dead-2'],
    baseUrl: 'https://api.xkiro.com/v1',
    redisAdapter: {
      isConnected: () => false,
      incr: async () => 1,
      get: async () => null,
      setEx: async () => {},
    },
    recordUsage: async () => {},
    fetchImpl: async () => makeJsonResponse(429, { error: 'Account quota exceeded' }),
  });

  const res = await svc.analyzeNewsArticle({
    docId: 103,
    symbol: 'HPG',
    title: 'HPG cập nhật tiến độ Dung Quất 2',
    content: 'Tiến độ xây dựng đạt 80%.',
    valuation: SAMPLE_VALUATION,
  });

  assert.equal(res.ok, false);
  assert.equal(res.degraded, true);
  assert.equal(res.reason, 'XKIRO_POOL_EXHAUSTED');

  const fallback = buildDegradedNewsAnalysisFallback(
    { title: 'HPG cập nhật tiến độ Dung Quất 2', materiality: 'HIGH', direction: 'POSITIVE', business_horizon: 'LONG' },
    SAMPLE_VALUATION,
  );
  assert.equal(fallback.horizon_tag, 'LONG_TERM_MOAT');
  assert.equal(fallback.materiality_level, 'HIGH');
});

// ── LAYER 2/3: Single-Flight DB Cache & Adversarial Poll Lock ────────────────

test('L3: analyzeNewsDocument injects 4Q financial context, writes once to DB, and serves cache with 0 Xkiro calls', async () => {
  const origFindAnalysis = prisma.communityNewsAnalysis.findUnique;
  const origUpsertAnalysis = prisma.communityNewsAnalysis.upsert;
  const origFindDoc = prisma.knowledge_documents.findUnique;
  const origFindDocs = prisma.knowledge_documents.findMany;
  const origUpdateDoc = prisma.knowledge_documents.update;
  const origRatiosFindMany = prisma.financial_ratios.findMany;
  const origOhlcvFindMany = prisma.ohlcv.findMany;
  const origStockFindMany = prisma.stock.findMany;
  const origNewsReactionsFindMany = prisma.communityNewsReaction.findMany;
  const origPostFindUnique = prisma.post.findUnique;
  const origQueryRaw = prisma.$queryRaw;

  const savedStore = new Map();
  let outboundLlmCalls = 0;
  let capturedPromptText = '';

  const fullArticleText =
    'FPT đầu tư trung tâm dữ liệu mới với quy mô lớn nhằm đáp ứng nhu cầu hạ tầng điện toán AI tại khu vực châu Á.\n\n'.repeat(
      12,
    );

  try {
    prisma.communityNewsAnalysis.findUnique = async ({ where }) => savedStore.get(where.knowledgeDocId) ?? null;
    prisma.communityNewsAnalysis.upsert = async ({ where, create }) => {
      const record = { ...create, createdAt: new Date(), updatedAt: new Date() };
      savedStore.set(where.knowledgeDocId, record);
      return record;
    };
    prisma.knowledge_documents.findUnique = async ({ where }) => ({
      id: where.id,
      symbol: 'FPT',
      title: 'FPT mở rộng trung tâm dữ liệu AI',
      url: null,
      source: 'cafef',
      published_date: new Date('2026-12-08T00:00:00Z'),
      article_content: fullArticleText,
      article_pdf_text: null,
      article_images: ['https://cafefcdn.com/fpt-ai.jpg'],
      ai_summary: 'FPT đầu tư trung tâm dữ liệu AI.',
      materiality: 'HIGH',
      direction: 'POSITIVE',
      business_horizon: 'LONG',
    });
    prisma.knowledge_documents.findMany = async () => [
      { title: 'Nghị quyết ĐHĐCĐ thường niên 2026 FPT', doc_type: 'agm_resolution', published_date: new Date('2026-04-20T00:00:00Z') },
    ];
    prisma.knowledge_documents.update = async () => ({});
    prisma.financial_ratios.findMany = async () => [
      { ratio_date: new Date('2026-09-30'), pe: 23.4, pb: 5.8, roe: 0.271, gross_margin: 0.382, yoy_revenue_growth: 0.205, yoy_earnings_growth: 0.218 },
      { ratio_date: new Date('2026-06-30'), pe: 22.1, pb: 5.5, roe: 0.265, gross_margin: 0.378, yoy_revenue_growth: 0.19, yoy_earnings_growth: 0.201 },
    ];
    prisma.ohlcv.findMany = async () => [
      { time: new Date('2026-12-08'), close: 132 },
      { time: new Date('2026-12-07'), close: 131 },
      { time: new Date('2026-12-06'), close: 130 },
      { time: new Date('2026-12-05'), close: 129 },
      { time: new Date('2026-12-04'), close: 128 },
      { time: new Date('2026-12-03'), close: 125 },
    ];
    prisma.stock.findMany = async () => [{ symbol: 'FPT', refPrice: 132000 }];
    prisma.communityNewsReaction.findMany = async () => [];
    prisma.post.findUnique = async () => null;
    prisma.$queryRaw = async () => [];

    const testLlm = new XkiroCommunityLlmService({
      apiKeys: ['sk-xt-cache-test-1'],
      redisAdapter: { isConnected: () => false, incr: async () => 1, get: async () => null, setEx: async () => {} },
      recordUsage: async () => {},
      fetchImpl: async (_url, init) => {
        outboundLlmCalls += 1;
        const body = JSON.parse(init.body);
        capturedPromptText = body.messages.map((m) => m.content).join('\n');
        return makeJsonResponse(200, {
          choices: [{ message: { content: VALID_LLM_JSON } }],
          usage: { prompt_tokens: 200, completion_tokens: 100 },
        });
      },
    });

    const first = await analyzeNewsDocument(9001, 'user-a', testLlm);
    assert.equal(first.cached, false);
    assert.equal(first.degraded, false);
    assert.equal(outboundLlmCalls, 1);
    assert.ok(capturedPromptText.includes('2026-09-30'), '4Q ratio context must be injected in Xkiro prompt');
    assert.ok(capturedPromptText.includes('ĐHĐCĐ'), 'Official corporate disclosure must be injected in Xkiro prompt');

    const second = await analyzeNewsDocument(9001, 'user-b', testLlm);
    assert.equal(second.cached, true);
    assert.equal(second.degraded, false);
    assert.equal(outboundLlmCalls, 1, 'Second request must reuse DB cache with 0 LLM calls');

    // Verify getNewsDetail exposes split paragraphs, 4Q ratios, 5D momentum, and cached AI
    const detail = await getNewsDetail(9001, 'user-b');
    assert.equal(detail.paragraphs.length, 12);
    assert.equal(detail.quarterlyHistory.length, 2);
    assert.equal(detail.officialDisclosures.length, 1);
    assert.ok(detail.aiAnalysis && detail.aiAnalysis.payload.core_fundamental_takeaway.length > 10);
  } finally {
    prisma.communityNewsAnalysis.findUnique = origFindAnalysis;
    prisma.communityNewsAnalysis.upsert = origUpsertAnalysis;
    prisma.knowledge_documents.findUnique = origFindDoc;
    prisma.knowledge_documents.findMany = origFindDocs;
    prisma.knowledge_documents.update = origUpdateDoc;
    prisma.financial_ratios.findMany = origRatiosFindMany;
    prisma.ohlcv.findMany = origOhlcvFindMany;
    prisma.stock.findMany = origStockFindMany;
    prisma.communityNewsReaction.findMany = origNewsReactionsFindMany;
    prisma.post.findUnique = origPostFindUnique;
    prisma.$queryRaw = origQueryRaw;
  }
});

// ── LAYER 2: Config & Secret Hygiene Parity Contract ─────────────────────────

test('L2 Config Parity: COMMUNITY_XKIRO_API_KEYS declared across env templates & compose with zero committed secrets', () => {
  const repoRoot = path.resolve(__dirname, '../../..');
  const files = [
    path.join(repoRoot, '.env.example'),
    path.join(repoRoot, '.env.production.example'),
    path.join(repoRoot, 'back-end', '.env.example'),
    path.join(repoRoot, 'docker-compose.yml'),
  ];
  for (const filePath of files) {
    const content = fs.readFileSync(filePath, 'utf8');
    assert.ok(content.includes('COMMUNITY_XKIRO_API_KEYS'), `Missing COMMUNITY_XKIRO_API_KEYS in ${filePath}`);
    assert.ok(content.includes('COMMUNITY_XKIRO_BASE_URL'), `Missing COMMUNITY_XKIRO_BASE_URL in ${filePath}`);
    assert.equal(content.includes('sk-xt-'), false, `Hardcoded secret detected in ${filePath}`);
  }
});
