/**
 * Layer 2 Unmocked Seam & Adversarial Tests for the Community Social Desk Pipeline.
 * Intercepts ONLY at the HTTP transport boundary (fetchImpl) — never mocks
 * XkiroCommunityLlmService, verifier, tokenBudget, or aiPostWriter seams.
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  XkiroCommunityLlmService,
  COMMUNITY_XKIRO_PLUS_FIRST_MODELS,
  COMMUNITY_XKIRO_FREE_MODELS,
} = require('../../dist/services/xkiroCommunityLlm.service');
const { CommunityTokenBudget } = require('../../dist/modules/community/ai/tokenBudget');
const { generateVerifiedAiPost } = require('../../dist/modules/community/aiPostWriter');
const {
  buildInsiderDigestTable,
  generateVerifiedDigestPost,
} = require('../../dist/modules/community/digestGenerator.service');
const { handleCommunityDeskJob } = require('../../dist/services/scheduler.service');

function makeHttpResponse(status, payload) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    async json() {
      return JSON.parse(body);
    },
    async text() {
      return body;
    },
  };
}

function makeChatCompletion(contentObj, promptTokens = 800, completionTokens = 250) {
  return makeHttpResponse(200, {
    choices: [{ message: { content: typeof contentObj === 'string' ? contentObj : JSON.stringify(contentObj) } }],
    usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens },
  });
}

function makeMemBudget(caps = {}) {
  const map = new Map();
  return new CommunityTokenBudget({
    store: {
      async get(k) {
        return map.has(k) ? String(map.get(k)) : null;
      },
      async incrBy(k, n) {
        const next = (map.get(k) ?? 0) + n;
        map.set(k, next);
        return next;
      },
    },
    caps,
    nowFn: () => new Date('2026-12-09T08:00:00Z'),
  });
}

const SAMPLE_PACKET = {
  storyId: 'story-tcb-1',
  storyType: 'EVENT',
  symbols: ['TCB'],
  industry: 'Ngân hàng',
  headline: 'TCB báo lãi quý 3 tăng 26,1% cùng kỳ',
  sourceCount: 2,
  publishedLabel: '09/12 18:08',
  facts: [
    { id: 'F1', label: 'Thị giá TCB', numericValue: 21000, displayValue: '21.000 đ', source: 'market_data_daily' },
    { id: 'F2', label: 'P/E TCB', numericValue: 8.3, displayValue: '8,3x', source: 'financial_ratios' },
    { id: 'F3', label: 'LNST YoY TCB', numericValue: 26.1, displayValue: '+26,1%', source: 'financial_ratios' },
    { id: 'F4', label: 'ROE TCB', numericValue: 15.2, displayValue: '15,2%', source: 'financial_ratios' },
  ],
  articleLeads: [
    { docId: 101, title: 'TCB báo lãi quý 3 tăng 26,1%', source: 'cafef', lead: 'Ngân hàng công bố kết quả quý 3.' },
  ],
};

const VALID_ANALYST = {
  core_claim: 'Lợi nhuận TCB tăng 26,1% trong khi P/E vẫn ở mức 8,3x phản ánh sự thận trọng của thị trường.',
  mechanism: 'Thu nhập lãi thuần tăng giúp ROE duy trì 15,2% nhưng chi phí vốn và dự phòng quyết định độ bền.',
  supporting_fact_ids: ['F1', 'F2', 'F3'],
  strongest_counter: 'Định giá thấp hơn lịch sử có thể phản ánh rủi ro thu hẹp NIM và chất lượng tài sản.',
  counter_fact_ids: ['F4'],
  falsifier: 'Tăng trưởng LNST giảm dưới hai chữ số hoặc tỷ lệ nợ xấu tăng trong quý kế tiếp.',
  open_question: 'Mức tăng lợi nhuận quý 3 của TCB đến nhiều hơn từ tín dụng lõi hay hoàn nhập dự phòng?',
  impact_lean: 'POSITIVE',
  confidence: 'HIGH',
};

const VALID_WRITER_BODY =
  'Cổ phiếu $TCB đang giao dịch quanh 21.000 đ [F1] với P/E 8,3x [F2], dù LNST quý 3/2026 tăng 26,1% [F3] và ROE đạt 15,2% [F4].\n\n' +
  'Luận điểm tích cực cho rằng tốc độ mở rộng lợi nhuận tạo vùng đệm định giá đáng kể cho chu kỳ mới. Ngược lại, góc nhìn thận trọng lưu ý định giá thấp kéo dài thường đi kèm lo ngại về áp lực chi phí vốn và chất lượng tín dụng nếu tăng trưởng chậm lại ở hai quý tới.\n\n' +
  'Theo anh chị, đà tăng lợi nhuận của $TCB đang dựa vào tăng trưởng tín dụng lõi hay giảm chi phí dự phòng?';

test('L2 Seam: Analyst -> Writer -> Verifier -> Critic passes end-to-end with model routing & header assertions', async () => {
  const outbound = [];
  let callIdx = 0;
  const responses = [
    makeChatCompletion(VALID_ANALYST, 900, 260),
    makeChatCompletion({ body: VALID_WRITER_BODY, tickers: ['TCB'] }, 750, 240),
    makeChatCompletion({ specificity: 4.5, debate: 4.2, human_tone: 4.4, fixes: [] }, 400, 80),
  ];

  const budget = makeMemBudget();
  const llm = new XkiroCommunityLlmService({
    apiKeys: ['sk-test-key-1111'],
    baseUrl: 'https://mock.xkiro.local/v1',
    tokenBudget: budget,
    redisAdapter: { isConnected: () => false, incr: async () => 1, get: async () => null, setEx: async () => {} },
    recordUsage: async () => {},
    fetchImpl: async (url, init) => {
      const parsedBody = JSON.parse(init.body);
      outbound.push({ url, auth: init.headers.Authorization, model: parsedBody.model });
      return responses[callIdx++];
    },
  });

  const res = await generateVerifiedAiPost(
    SAMPLE_PACKET,
    'BCTC_QUICK_READ',
    'Đà tăng trưởng đến từ đâu?',
    { llmService: llm, runCritic: true },
  );

  assert.equal(res.ok, true, `Expected PASS, got: ${JSON.stringify(res)}`);
  assert.equal(outbound.length, 3);
  assert.equal(outbound[0].url, 'https://mock.xkiro.local/v1/chat/completions');
  assert.equal(outbound[0].auth, 'Bearer sk-test-key-1111');
  // Analyst & Writer route to plus-first; Critic routes to flash-first
  assert.equal(outbound[0].model, COMMUNITY_XKIRO_PLUS_FIRST_MODELS[0]);
  assert.equal(outbound[1].model, COMMUNITY_XKIRO_PLUS_FIRST_MODELS[0]);
  assert.equal(outbound[2].model, COMMUNITY_XKIRO_FREE_MODELS[0]);
  assert.doesNotMatch(res.displayContent, /\[F\d+\]/);
  assert.equal(res.requiresAdminReview, false);

  const snap = await budget.getSnapshot('2026-12-09');
  assert.equal(snap.used.ai_post, 900 + 260 + 750 + 240 + 400 + 80);
});

test('L2 Adversarial: fabricated number fails Verifier, triggers 1 revision, and fails closed if still hallucinated', async () => {
  const hallucinatedBody =
    'Cổ phiếu $TCB đang giao dịch 21.000 đ [F1] với P/E 8,3x [F2], còn doanh thu quý 3 nhảy vọt 88,8% [F3] và ROE 15,2% [F4]. ' +
    'Nhiều ý kiến cho rằng đà tăng trưởng tạo lợi thế định giá, nhưng phe thận trọng vẫn chờ kiểm chứng chất lượng tài sản và chi phí vốn ở các quý tiếp theo để đánh giá độ bền lợi nhuận. ' +
    'Theo anh chị, đà tăng này có giữ được sang năm sau không?';

  const writerPrompts = [];
  let callIdx = 0;
  const responses = [
    makeChatCompletion(VALID_ANALYST),
    makeChatCompletion({ body: hallucinatedBody, tickers: ['TCB'] }),
    makeChatCompletion({ body: hallucinatedBody, tickers: ['TCB'] }), // still fabricated on retry
  ];

  const llm = new XkiroCommunityLlmService({
    apiKeys: ['sk-test-key-2222'],
    baseUrl: 'https://mock.xkiro.local/v1',
    tokenBudget: makeMemBudget(),
    redisAdapter: { isConnected: () => false, incr: async () => 1, get: async () => null, setEx: async () => {} },
    recordUsage: async () => {},
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      writerPrompts.push(body.messages[1].content);
      return responses[callIdx++];
    },
  });

  const res = await generateVerifiedAiPost(
    SAMPLE_PACKET,
    'BCTC_QUICK_READ',
    'Đà tăng trưởng đến từ đâu?',
    { llmService: llm, runCritic: true },
  );

  assert.equal(res.ok, false);
  assert.equal(res.skipReason, 'VERIFICATION_FAILED:UNSUPPORTED_NUMBER');
  assert.equal(callIdx, 3); // Analyst + Writer #1 + Writer retry #2 (Critic NEVER called)
  assert.match(writerPrompts[2], /UNSUPPORTED_NUMBER/);
});

test('L2 Adversarial: exhausted budget blocks HTTP transport completely (0 fetch calls)', async () => {
  let fetchCalls = 0;
  const emptyBudget = makeMemBudget({ ai_post: 100, total: 100 });
  const llm = new XkiroCommunityLlmService({
    apiKeys: ['sk-test-key-3333'],
    baseUrl: 'https://mock.xkiro.local/v1',
    tokenBudget: emptyBudget,
    redisAdapter: { isConnected: () => false, incr: async () => 1, get: async () => null, setEx: async () => {} },
    recordUsage: async () => {},
    fetchImpl: async () => {
      fetchCalls += 1;
      return makeChatCompletion(VALID_ANALYST);
    },
  });

  const res = await generateVerifiedAiPost(
    SAMPLE_PACKET,
    'BCTC_QUICK_READ',
    'Câu hỏi?',
    { llmService: llm },
  );

  assert.equal(res.ok, false);
  assert.equal(res.skipReason, 'ANALYST_BUDGET_EXHAUSTED');
  assert.equal(fetchCalls, 0);
});

test('L2 Adversarial: LOW confidence from Analyst skips cleanly without calling Writer', async () => {
  let fetchCalls = 0;
  const llm = new XkiroCommunityLlmService({
    apiKeys: ['sk-test-key-4444'],
    baseUrl: 'https://mock.xkiro.local/v1',
    tokenBudget: makeMemBudget(),
    redisAdapter: { isConnected: () => false, incr: async () => 1, get: async () => null, setEx: async () => {} },
    recordUsage: async () => {},
    fetchImpl: async () => {
      fetchCalls += 1;
      return makeChatCompletion({ ...VALID_ANALYST, confidence: 'LOW' });
    },
  });

  const res = await generateVerifiedAiPost(
    SAMPLE_PACKET,
    'QUESTION_OF_DAY',
    'Câu hỏi?',
    { llmService: llm },
  );

  assert.equal(res.ok, false);
  assert.equal(res.skipReason, 'LOW_CONFIDENCE');
  assert.equal(fetchCalls, 1);
});

test('L2 Seam: L4 Digest Intro preserves code-rendered Markdown table untouched', async () => {
  const table = buildInsiderDigestTable([
    { symbol: 'SHB', traderName: 'Nguyễn Huy Tài', traderPosition: 'Phó Tổng GĐ', tradeType: 'BUY', quantity: 2_000_000, closeVnd: 11_000 },
    { symbol: 'PNJ', traderName: 'Trần Phương Ngọc Giao', traderPosition: 'Con', relatedManPosition: 'Chủ tịch HĐQT', tradeType: 'SELL', quantity: 2_456_000, closeVnd: 95_000 },
  ]);
  assert.ok(table);

  const llm = new XkiroCommunityLlmService({
    apiKeys: ['sk-test-key-5555'],
    baseUrl: 'https://mock.xkiro.local/v1',
    tokenBudget: makeMemBudget(),
    redisAdapter: { isConnected: () => false, incr: async () => 1, get: async () => null, setEx: async () => {} },
    recordUsage: async () => {},
    fetchImpl: async () =>
      makeChatCompletion({
        key_pattern: 'Áp lực bán ròng nội bộ tập trung tại $PNJ với 233,3 tỷ đ [F3], đối lập lực mua từ lãnh đạo điều hành $SHB.',
        counter_lens: 'Giao dịch của người liên quan thường phản ánh nhu cầu tài chính cá nhân hơn là thay đổi nội tại doanh nghiệp.',
        intro: 'Tuần này khối bán ròng nội bộ tập trung mạnh ở nhóm bán lẻ với tổng 233,3 tỷ đ [F3], trong khi ngân hàng ghi nhận giao dịch mua từ lãnh đạo điều hành.',
        question: 'Theo anh chị, giao dịch từ người có liên quan có nên được đánh giá ngang với giao dịch trực tiếp của lãnh đạo doanh nghiệp không?',
        pollOptions: ['Đáng chú ý lực mua tại $SHB', 'Thận trọng áp lực bán ở $PNJ', 'Cần soi thêm BCTC quý tới'],
      }),
  });

  const digest = await generateVerifiedDigestPost(table, { llmService: llm });
  assert.equal(digest.ok, true, `Expected PASS, got: ${JSON.stringify(digest)}`);
  assert.ok(digest.displayContent.includes(table.markdownTable));
  assert.doesNotMatch(digest.intro, /\[F\d+\]/);
  assert.equal(digest.pollOptions.length, 3);
  assert.ok(digest.keyPattern.length > 10);
});

test('L2 Seam: real scheduler handler handleCommunityDeskJob rejects unknown types cleanly', async () => {
  const res = await handleCommunityDeskJob('nonexistent-type');
  assert.deepEqual(res, { skipped: 'UNKNOWN_JOB_TYPE:nonexistent-type' });
});

test('L2 Regression: Analyst@3 schema accepts deep Vietnamese output & Cohere gets +1200 max_tokens padding', async () => {
  const { communityAnalystPromptV1 } = require('../../dist/modules/community/ai/prompts/analyst.v1');
  const parsed = communityAnalystPromptV1.schema.parse({
    article_key_facts: ['Thương vụ quy mô gần 20 tỷ USD được ký kết giữa đối tác Việt Nam và Boeing.'],
    core_claim: 'A'.repeat(420),
    mechanism: 'B'.repeat(560),
    financial_transmission: {
      revenue_margin: 'C'.repeat(420),
      cashflow_balance: 'D'.repeat(420),
      sentiment_vs_fundamental: 'E'.repeat(420),
    },
    supporting_fact_ids: ['[F1]', 'A', 'f2'],
    priced_in_check: 'P'.repeat(410),
    strongest_counter: 'S'.repeat(480),
    counter_fact_ids: [],
    falsifier: 'F'.repeat(380),
    verification_checklist: ['V'.repeat(280)],
    open_question: 'Q'.repeat(280) + '?',
    impact_lean: 'MIXED',
    confidence: 'HIGH',
  });
  assert.deepEqual(parsed.supporting_fact_ids, ['F1', 'F2']);
  assert.ok(communityAnalystPromptV1.maxTokens >= 2400);

  let sentMaxTokens = 0;
  const llm = new XkiroCommunityLlmService({
    apiKeys: ['sk-test-key-6666'],
    baseUrl: 'https://mock.xkiro.local/v1',
    models: ['cohere/command-a-plus'],
    tokenBudget: makeMemBudget(),
    redisAdapter: { isConnected: () => false, incr: async () => 1, get: async () => null, setEx: async () => {} },
    recordUsage: async () => {},
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      sentMaxTokens = body.max_tokens;
      return makeChatCompletion({ ok: true });
    },
  });
  const { z } = require('zod');
  const res = await llm.completeJson({
    route: 'triage',
    system: 'test',
    user: 'test',
    schema: z.object({ ok: z.boolean() }),
    maxTokens: 1000,
    temperature: 0,
  });
  assert.equal(res.ok, true);
  assert.equal(sentMaxTokens, 2200, 'cohere/* models must receive +1200 reasoning headroom');
});

test('L2 Regression: Writer revision injects previousDraft and accepts final draft when all numbers are verified', async () => {
  // Missing [F2] tag on 8,3x, though 8,3x is genuinely in packet.facts F2
  const untaggedValidBody =
    'Cổ phiếu $TCB đang giao dịch quanh 21.000 đ [F1] với P/E 8,3x, dù LNST quý 3/2026 tăng 26,1% [F3] và ROE đạt 15,2% [F4].\n\n' +
    'Luận điểm tích cực cho rằng tốc độ mở rộng lợi nhuận tạo vùng đệm định giá đáng kể cho chu kỳ mới. Ngược lại, góc nhìn thận trọng lưu ý định giá thấp kéo dài thường đi kèm lo ngại về áp lực chi phí vốn và chất lượng tín dụng nếu tăng trưởng chậm lại ở hai quý tới.\n\n' +
    'Theo anh chị, đà tăng lợi nhuận của $TCB đang dựa vào tăng trưởng tín dụng lõi hay giảm chi phí dự phòng?';

  const writerPrompts = [];
  let callIdx = 0;
  const responses = [
    makeChatCompletion(VALID_ANALYST),
    makeChatCompletion({ hookTitle: 'TCB lãi tăng 26,1%: Rẻ thật hay bẫy?', body: untaggedValidBody, tickers: ['TCB'] }),
    makeChatCompletion({ hookTitle: 'TCB lãi tăng 26,1%: Rẻ thật hay bẫy?', body: untaggedValidBody, tickers: ['TCB'] }),
    makeChatCompletion({ specificity: 4, analytical_depth: 4, debate: 4, human_tone: 4, fixes: [] }),
  ];

  const llm = new XkiroCommunityLlmService({
    apiKeys: ['sk-test-key-7777'],
    baseUrl: 'https://mock.xkiro.local/v1',
    tokenBudget: makeMemBudget(),
    redisAdapter: { isConnected: () => false, incr: async () => 1, get: async () => null, setEx: async () => {} },
    recordUsage: async () => {},
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      writerPrompts.push(body.messages[1].content);
      return responses[callIdx++];
    },
  });

  const res = await generateVerifiedAiPost(
    SAMPLE_PACKET,
    'BCTC_QUICK_READ',
    'Đà tăng trưởng đến từ đâu?',
    { llmService: llm, runCritic: true },
  );

  assert.equal(res.ok, true, `Expected final pass on verified numbers, got: ${JSON.stringify(res)}`);
  assert.equal(res.revisionsUsed, 1);
  assert.match(writerPrompts[2], /BẢN NHÁP TRƯỚC/, 'Revision prompt must include previousDraft');
  assert.match(writerPrompts[2], /WRONG_FACT_TAG|MISSING_FACT_TAG/);
  assert.doesNotMatch(res.displayContent, /\[F\d+\]|\[A\]/);
  assert.equal(res.requiresAdminReview, false);
});
