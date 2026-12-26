import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createSseParser,
  normalizeCalculatorInputs,
  normalizeDeclaredBlindspots,
  resolveActivityLogFromMetadata,
} from '../src/lib/api/researchChatHelpers.ts';

import {
  classifyAuditBadge,
  isSafeHttpUrl,
  parseMarkdownBlocks,
  tokenizeInline,
} from '../src/components/research-chat/markdownParser.ts';

import { badgeToInspectorFocus } from '../src/components/research-chat/types.ts';

test('createSseParser parses chunked SSE events across CRLF boundaries and flushes tail', () => {
  const parser = createSseParser();

  const part1 = 'event: stage\r\ndata: {"stage":"routing","status":"running"}\r\n\r\n';
  const part2 = ': keepalive\nevent: delta\ndata: {"text":"Xin "}\n\nevent: delta\ndata: {"text":"chào';
  const part3 = '"}\n\nevent: done\ndata: {"answer":"Xin chào","metadata":{"mode":"RESEARCH_CHAT_V2"}}';

  const frames1 = parser.push(part1);
  assert.equal(frames1.length, 1);
  assert.equal(frames1[0].event, 'stage');
  assert.deepEqual(JSON.parse(frames1[0].data), { stage: 'routing', status: 'running' });

  const frames2 = parser.push(part2);
  assert.equal(frames2.length, 1);
  assert.equal(frames2[0].event, 'delta');
  assert.deepEqual(JSON.parse(frames2[0].data), { text: 'Xin ' });

  const frames3 = parser.push(part3);
  assert.equal(frames3.length, 1);
  assert.equal(frames3[0].event, 'delta');
  assert.deepEqual(JSON.parse(frames3[0].data), { text: 'chào' });

  const flushed = parser.flush();
  assert.equal(flushed.length, 1);
  assert.equal(flushed[0].event, 'done');
  assert.equal(JSON.parse(flushed[0].data).answer, 'Xin chào');
});

test('classifyAuditBadge recognizes citations, tables, calculators, KG tiers, and unverified flags', () => {
  const citOk = classifyAuditBadge('S07·P168 ✓');
  assert.deepEqual(
    { kind: citOk.kind, slot: citOk.slot, page: citOk.page, verified: citOk.verified },
    { kind: 'citation', slot: 'S07', page: 168, verified: true },
  );

  const citBad = classifyAuditBadge('S07_REV_COGS_DETAIL·P42 ✗');
  assert.deepEqual(
    { kind: citBad.kind, slot: citBad.slot, page: citBad.page, verified: citBad.verified },
    { kind: 'citation', slot: 'S07_REV_COGS_DETAIL', page: 42, verified: false },
  );

  const tbl = classifyAuditBadge('Bảng #2');
  assert.deepEqual({ kind: tbl.kind, index: tbl.index }, { kind: 'table', index: 2 });

  const calc = classifyAuditBadge('Calc #1');
  assert.deepEqual({ kind: calc.kind, index: calc.index }, { kind: 'calculator', index: 1 });

  const calcAlt = classifyAuditBadge('calc_03');
  assert.deepEqual({ kind: calcAlt.kind, index: calcAlt.index }, { kind: 'calculator', index: 3 });

  const kg = classifyAuditBadge('KG: CONFIRMED_BOTH');
  assert.deepEqual({ kind: kg.kind, tier: kg.tier }, { kind: 'kg', tier: 'CONFIRMED_BOTH' });

  const unv = classifyAuditBadge('UNVERIFIED_CLAIM');
  assert.equal(unv.kind, 'unverified');
});

test('markdownParser strips unsafe javascript/data URLs and parses tables, lists, and inline badges', () => {
  assert.equal(isSafeHttpUrl('https://aiinvest.vn/doc.pdf'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), false);

  const inline = tokenizeInline(
    'Xem **GPM** [click](javascript:alert(1)) tại [S07·P168 ✓] và [Bảng #1] [Calc #1] [KG: CONFIRMED_BOTH].',
  );
  assert.equal(inline.some((t) => t.type === 'link'), false);
  assert.equal(inline.some((t) => t.type === 'bold'), true);
  const badges = inline.filter((t) => t.type === 'badge');
  assert.equal(badges.length, 4);
  assert.deepEqual(
    badges.map((b) => b.kind),
    ['citation', 'table', 'calculator', 'kg'],
  );

  const md = [
    '## Tổng hợp MOAT',
    '',
    '| Chỉ tiêu | 2024 | 2025 |',
    '| --- | --- | --- |',
    '| Biên gộp | 18.2% | 21.48% [Calc #1] |',
    '',
    '- Điểm mạnh lõi [S01·P12 ✓]',
    '> Lưu ý kiểm toán [S05·P30 ✓]',
  ].join('\n');

  const blocks = parseMarkdownBlocks(md);
  assert.deepEqual(
    blocks.map((b) => b.type),
    ['heading', 'table', 'list', 'blockquote'],
  );
  assert.equal(blocks[1].rows.length, 1);
  assert.equal(blocks[1].rows[0][2][1].kind, 'calculator');
});

test('normalizeDeclaredBlindspots and normalizeCalculatorInputs support object and array formats', () => {
  const blindspots = normalizeDeclaredBlindspots([
    { code: 'OUT_OF_PIT_WINDOW', reason: 'Dữ liệu 2026 bị chặn bởi PIT 2025-06-30', scope: 'S13' },
    'Thiếu thuyết minh quý gần nhất',
  ]);
  assert.equal(blindspots.length, 2);
  assert.equal(blindspots[0].code, 'OUT_OF_PIT_WINDOW');
  assert.equal(blindspots[1].code, 'INSUFFICIENT_EVIDENCE');

  const inputsFromObj = normalizeCalculatorInputs({
    rev_2024: { value: 1000, table_id: 'tbl-1', row: 'Doanh thu thuần' },
  });
  assert.equal(inputsFromObj.length, 1);
  assert.equal(inputsFromObj[0].name, 'rev_2024');
  assert.equal(inputsFromObj[0].value, 1000);

  const inputsFromArr = normalizeCalculatorInputs([
    { name: 'rev_2025', value: 1200, source: 'sag_extracted_tables:tbl-1' },
  ]);
  assert.equal(inputsFromArr.length, 1);
  assert.equal(inputsFromArr[0].name, 'rev_2025');
});

test('classifyAuditBadge and tokenizeInline parse [MEM:M#], [PORT:<SYM>], [SESS:S#] and UNVERIFIED_CLAIM variants without breaking existing badges', () => {
  const memOk = classifyAuditBadge('MEM:M1');
  assert.deepEqual(
    { kind: memOk.kind, refId: memOk.refId, index: memOk.index, verified: memOk.verified, label: memOk.label },
    { kind: 'memory', refId: 'M1', index: 1, verified: true, label: 'MEM:M1' },
  );

  const memBad = classifyAuditBadge('MEM:M99 UNVERIFIED_CLAIM');
  assert.deepEqual(
    { kind: memBad.kind, refId: memBad.refId, verified: memBad.verified, label: memBad.label },
    { kind: 'memory', refId: 'M99', verified: false, label: 'MEM:M99 UNVERIFIED' },
  );

  const portOk = classifyAuditBadge('PORT:FPT');
  assert.deepEqual(
    { kind: portOk.kind, refId: portOk.refId, verified: portOk.verified, label: portOk.label },
    { kind: 'portfolio', refId: 'FPT', verified: true, label: 'PORT:FPT' },
  );

  const portBad = classifyAuditBadge('PORT:XYZ UNVERIFIED_CLAIM');
  assert.deepEqual(
    { kind: portBad.kind, refId: portBad.refId, verified: portBad.verified, label: portBad.label },
    { kind: 'portfolio', refId: 'XYZ', verified: false, label: 'PORT:XYZ UNVERIFIED' },
  );

  const sessOk = classifyAuditBadge('SESS:S2');
  assert.deepEqual(
    { kind: sessOk.kind, refId: sessOk.refId, index: sessOk.index, verified: sessOk.verified, label: sessOk.label },
    { kind: 'session', refId: 'S2', index: 2, verified: true, label: 'SESS:S2' },
  );

  const sessBad = classifyAuditBadge('SESS:S99 UNVERIFIED_CLAIM');
  assert.deepEqual(
    { kind: sessBad.kind, refId: sessBad.refId, verified: sessBad.verified, label: sessBad.label },
    { kind: 'session', refId: 'S99', verified: false, label: 'SESS:S99 UNVERIFIED' },
  );

  // Coexistence with all existing badges in one sentence
  const tokens = tokenizeInline(
    'Theo [MEM:M1] và danh mục [PORT:FPT], đối chiếu phiên [SESS:S1] cùng [C1] [TBL:tbl_1] [CALC-1] [SCR:FPT] [KG:TRUE_PEER] [DISC-1].',
  );
  const badges = tokens.filter((t) => t.type === 'badge');
  assert.deepEqual(
    badges.map((b) => [b.kind, b.refId ?? b.tier ?? b.label]),
    [
      ['memory', 'M1'],
      ['portfolio', 'FPT'],
      ['session', 'S1'],
      ['citation', 'C1'],
      ['table', 'tbl_1'],
      ['calculator', 'CALC-1'],
      ['table', 'SCR:FPT'],
      ['kg', 'TRUE_PEER'],
      ['unverified', 'DISC-1'],
    ],
  );

  // Inspector focus routing for memory, portfolio, and session badges
  assert.deepEqual(badgeToInspectorFocus(memOk, 100), {
    tab: 'memory',
    memoryBadgeId: 'M1',
    nonce: 100,
  });
  assert.deepEqual(badgeToInspectorFocus(portOk, 101), {
    tab: 'memory',
    portfolioSymbol: 'FPT',
    nonce: 101,
  });
  assert.deepEqual(badgeToInspectorFocus(sessOk, 102), {
    tab: 'memory',
    sessionBadgeId: 'S2',
    nonce: 102,
  });
});

test('tokenizeInline preserves badges immediately followed by parenthetical text while still stripping unsafe links', () => {
  const tokens = tokenizeInline(
    'Theo [MEM:M1](đã ghim) và [PORT:FPT](1.000 CP), đối chiếu [SESS:S1](phiên 10/05) [C1](tr. 168), xem [tài liệu](https://aiinvest.vn/doc) và [bad](javascript:alert(1)).',
  );
  const badges = tokens.filter((t) => t.type === 'badge');
  assert.deepEqual(
    badges.map((b) => [b.kind, b.refId]),
    [
      ['memory', 'M1'],
      ['portfolio', 'FPT'],
      ['session', 'S1'],
      ['citation', 'C1'],
    ],
  );
  const fullText = tokens
    .filter((t) => t.type === 'text')
    .map((t) => t.text)
    .join('');
  assert.match(fullText, /\(đã ghim\)/);
  assert.match(fullText, /\(1\.000 CP\)/);
  assert.match(fullText, /\(phiên 10\/05\)/);
  assert.match(fullText, /\(tr\. 168\)/);
  assert.doesNotMatch(fullText, /javascript:/);

  const links = tokens.filter((t) => t.type === 'link');
  assert.equal(links.length, 1);
  assert.equal(links[0].href, 'https://aiinvest.vn/doc');

  const wl = classifyAuditBadge('PORT:WATCHLIST');
  const presets = classifyAuditBadge('PORT:PRESETS');
  assert.deepEqual({ kind: wl.kind, refId: wl.refId }, { kind: 'portfolio', refId: 'WATCHLIST' });
  assert.deepEqual({ kind: presets.kind, refId: presets.refId }, { kind: 'portfolio', refId: 'PRESETS' });
});

test('createSseParser parses thought, tool_call, and tool_result frames and resolveActivityLogFromMetadata falls back cleanly', () => {
  const parser = createSseParser();
  const payload = [
    'event: thought\ndata: {"id":"t-1","type":"thought","kind":"plan","title":"Bước 1","text":"Đang lập kế hoạch"}\n\n',
    'event: tool_call\ndata: {"call_id":"c-1","type":"tool_call","tool":"search_corporate_filings","status":"running","tickers":["FPT"]}\n\n',
    'event: tool_result\ndata: {"call_id":"c-1","type":"tool_call","tool":"search_corporate_filings","status":"done","crag_grade":"CORRECT","selected_documents":[{"citation_id":"C1","ticker":"FPT","sub_doc_slot":"BCTC_AUDITED","page":8}]}\n\n',
  ].join('');
  const frames = parser.push(payload);
  assert.deepEqual(
    frames.map((f) => f.event),
    ['thought', 'tool_call', 'tool_result'],
  );
  const tr = JSON.parse(frames[2].data);
  assert.equal(tr.crag_grade, 'CORRECT');
  assert.equal(tr.selected_documents[0].citation_id, 'C1');

  // Persisted activity_log takes precedence
  const fromLog = resolveActivityLogFromMetadata({
    activity_log: [{ id: 'a1', type: 'thought', title: 'Suy luận', text: 'OK' }],
    tool_traces: [{ tool: 'search_corporate_filings', returned_count: 4 }],
  });
  assert.equal(fromLog.length, 1);
  assert.equal(fromLog[0].id, 'a1');

  // Legacy message without activity_log degrades gracefully to tool_traces + citations
  const fallback = resolveActivityLogFromMetadata({
    route_intent: 'fact_lookup',
    as_of_date: '2026-11-25',
    tool_traces: [{ tool: 'search_corporate_filings', recall_count: 20, returned_count: 6, crag_grade: 'CORRECT' }],
    citations: [{ citation_id: 'C1', sub_doc_slot: 'BCTC_AUDITED', page: 5, quote: 'q', verified: true }],
  });
  assert.equal(fallback.length, 3);
  assert.equal(fallback[0].type, 'routing');
  assert.equal(fallback[1].type, 'tool_call');
  assert.equal(fallback[1].crag_grade, 'CORRECT');
  assert.equal(fallback[2].type, 'verification');
});

test('resolveActivityLogFromMetadata deduplicates running+done tool pairs and coalesces appended reasoning chunks', () => {
  const resolved = resolveActivityLogFromMetadata({
    activity_log: [
      {
        id: 'brief-reasoning-1',
        type: 'thought',
        kind: 'reasoning',
        title: 'Phân tích câu hỏi',
        text: 'Bước 1: kiểm tra nợ ngắn hạn ',
        append: true,
        timestamp_ms: 120,
      },
      {
        id: 'brief-reasoning-1',
        type: 'thought',
        kind: 'reasoning',
        title: 'Phân tích câu hỏi',
        text: 'và tồn kho của FRT.',
        append: true,
        timestamp_ms: 240,
      },
      {
        id: 'doc-K1-1',
        call_id: 'doc-K1-1',
        type: 'tool_call',
        tool: 'search_disclosures',
        label: 'Tra cứu thuyết minh (K1)',
        status: 'running',
        tickers: ['FRT'],
        timestamp_ms: 300,
      },
      {
        id: 'doc-K1-1',
        call_id: 'doc-K1-1',
        type: 'tool_call',
        tool: 'search_disclosures',
        label: 'Tra cứu thuyết minh (K1)',
        status: 'done',
        duration_ms: 185,
        summary: 'Chọn lọc 4 đoạn cho K1',
        completed_at_ms: 485,
      },
      {
        id: 'card-K1',
        type: 'thought',
        kind: 'verdict_card',
        verdict_status: 'PARTIAL',
        title: 'Thẻ kết luận [K1] · PARTIAL',
        text: 'Sơ bộ',
      },
      {
        id: 'card-K1',
        type: 'thought',
        kind: 'verdict_card',
        verdict_status: 'CONFIRMED',
        escalated: true,
        title: 'Thẻ kết luận [K1] · CONFIRMED · Đã đào sâu vòng 2',
        text: 'Đã xác minh đầy đủ',
      },
    ],
  });

  assert.equal(resolved.length, 3);
  assert.equal(resolved[0].id, 'brief-reasoning-1');
  assert.equal(resolved[0].text, 'Bước 1: kiểm tra nợ ngắn hạn và tồn kho của FRT.');
  assert.equal(resolved[1].id, 'doc-K1-1');
  assert.equal(resolved[1].status, 'done');
  assert.deepEqual(resolved[1].tickers, ['FRT']);
  assert.equal(resolved[1].summary, 'Chọn lọc 4 đoạn cho K1');
  assert.equal(resolved[2].id, 'card-K1');
  assert.equal(resolved[2].verdict_status, 'CONFIRMED');
  assert.equal(resolved[2].escalated, true);
});

test('Broker timeline helpers hide dev routing/empty Stage 7, suppress greeting/clarification accordions, and scrub JSON jargon', async () => {
  const helpers = await import('../src/lib/api/researchChatHelpers.ts');
  assert.equal(typeof helpers.filterBrokerActivityItems, 'function');
  assert.equal(typeof helpers.hasSubstantiveResearchActivity, 'function');
  assert.equal(typeof helpers.cleanVisibleReasoningText, 'function');

  // 1) Pure greeting / clarification turn (saved in older DB session) -> hidden completely!
  const legacyGreetingLog = [
    { id: 'routing-1', type: 'routing', title: 'Định tuyến Tier-0 (Kev-4b)', text: 'Ý định: direct_reply' },
    {
      id: 'brief-reasoning-1',
      type: 'thought',
      kind: 'reasoning',
      title: 'Phân tích câu hỏi & thiết kế đề bài',
      text: "Tôi cần xuất ra JSON 'Đề bài nghiên cứu'.\n- Không thể xác định user_concern, answer_shape.\n- Budget tier: standard.",
    },
    { id: 'brief-1', type: 'thought', kind: 'plan', title: 'Đề bài phân tích trung tâm', text: 'Trọng tâm: Chào hỏi\nCần làm rõ tiêu chí.' },
    {
      id: 'verification-stage7',
      type: 'verification',
      title: 'Kiểm chứng Quote Hash & Số học (Stage 7)',
      text: '0 trích dẫn khớp gốc · 0 loại bỏ · 0 số liệu chưa khớp · tỷ lệ xác thực 100%',
      verified_citations: 0,
      rejected_citations: 0,
      unsupported_numeric_claims: 0,
    },
  ];
  assert.equal(helpers.hasSubstantiveResearchActivity(legacyGreetingLog), false);

  // 2) Real research turn -> keeps genuine analytical steps, drops routing & 0-data verification, scrubs leaked JSON lines
  const realTurnLog = [
    ...legacyGreetingLog.slice(0, 2),
    {
      id: 'quant-K1',
      call_id: 'quant-K1',
      type: 'tool_call',
      tool: 'get_financial_statements',
      label: 'Kiểm chứng số liệu BCTC & KPI (K1)',
      status: 'done',
      calc_result: { calc_id: 'CALC-1', formula: 'a/b', formatted: '18,2%' },
    },
    {
      id: 'card-K1',
      type: 'thought',
      kind: 'verdict_card',
      verdict_status: 'CONFIRMED',
      title: 'Thẻ kết luận [K1] · CONFIRMED',
      text: 'Nợ vay ngắn hạn VHM trong tầm kiểm soát [CALC-1].',
    },
    legacyGreetingLog[3],
  ];
  assert.equal(helpers.hasSubstantiveResearchActivity(realTurnLog), true);
  const filtered = helpers.filterBrokerActivityItems(realTurnLog);
  assert.equal(filtered.some((i) => i.type === 'routing'), false);
  // Verification step has 0 citations, though turn has 1 calc -> filterBrokerActivityItems either hides 0-citation legacy text or humanizes
  assert.equal(filtered.some((i) => String(i.title || '').includes('Kev-4b')), false);
  assert.equal(filtered.some((i) => String(i.title || '').includes('Stage 7')), false);

  const scrubbed = helpers.cleanVisibleReasoningText(
    "Tôi cần xuất ra JSON 'Đề bài nghiên cứu'.\n- Cần kiểm tra nợ vay ngắn hạn và dòng tiền từ HĐKD của VHM trong Q3/2026.\n- Không thể xác định user_concern, answer_shape.\n- Budget tier: standard."
  );
  assert.equal(scrubbed.includes('JSON'), false);
  assert.equal(scrubbed.includes('user_concern'), false);
  assert.equal(scrubbed.includes('Budget tier'), false);
  assert.equal(scrubbed.includes('nợ vay ngắn hạn'), true);
});

test('filterBrokerActivityItems normalizes legacy blank/raw tool_call rows and hides internal verification/repair banners', async () => {
  const helpers = await import('../src/lib/api/researchChatHelpers.ts');
  const legacyBrokenLog = [
    {
      id: 'tool-1',
      type: 'tool_call',
      title: 'search_corporate_filings (FOUND)',
      text: 'HPG · BCTC_AUDITED doanh thu mảng thép',
      status: 'done',
    },
    {
      id: 'tool-2',
      type: 'tool_call',
      title: 'load_analysis_method (LOADED)',
      text: 'mix_shift_margin',
      status: 'done',
    },
    {
      id: 'tool-blank',
      type: 'tool_call',
      status: 'done',
    },
    {
      id: 'verification-stage7-repair',
      type: 'thought',
      kind: 'verification_repair',
      title: 'Rà soát & chuẩn hóa độ chính xác số liệu',
      text: 'Đã đối chiếu và hiệu chỉnh câu chữ khớp hoàn toàn với số liệu báo cáo gốc.',
    },
    {
      id: 'verification-stage7',
      type: 'verification',
      title: 'Đối chiếu chéo số liệu & nguồn trích dẫn',
      text: 'Đã kiểm chứng: 8 phép tính định lượng · 6 trích dẫn báo cáo gốc · 5 bảng BCTC · 3 số liệu cần lưu ý',
      verified_citations: 6,
      unsupported_numeric_claims: 3,
    },
  ];

  const filtered = helpers.filterBrokerActivityItems(legacyBrokenLog);
  assert.equal(filtered.length, 2);
  assert.equal(filtered[0].tool, 'search_corporate_filings');
  assert.equal(filtered[0].label, 'Đọc thuyết minh và báo cáo công bố');
  assert.equal((filtered[0].args_preview || '').includes('BCTC_AUDITED'), false);
  assert.equal((filtered[0].args_preview || '').includes('BCTC kiểm toán'), true);
  assert.equal(filtered[1].tool, 'load_analysis_method');
  assert.equal(filtered[1].label, 'Kiểm tra tác động cơ cấu lên biên lợi nhuận');
  assert.equal(filtered.some((i) => i.id === 'tool-blank'), false);
  assert.equal(filtered.some((i) => i.kind === 'verification_repair'), false);
  assert.equal(filtered.some((i) => i.type === 'verification'), false);
});

test('cleanVisibleReasoningText scrubs internal prompt/tool tokens and deduplicateActivityLog finalizes layered thinking cleanly', async () => {
  const helpers = await import('../src/lib/api/researchChatHelpers.ts');
  const dirtyThink =
    'Theo Story-First, đọc CORE_FINANCIAL_SNAPSHOT rồi gọi search_corporate_filings trên BCTN_CORE thay vì khuôn mẫu báo cáo 7 mục.';
  const clean = helpers.cleanVisibleReasoningText(dirtyThink);
  assert.equal(clean.includes('Story-First'), false);
  assert.equal(clean.includes('CORE_FINANCIAL_SNAPSHOT'), false);
  assert.equal(clean.includes('search_corporate_filings'), false);
  assert.equal(clean.includes('BCTN_CORE'), false);
  assert.equal(clean.includes('khuôn mẫu báo cáo 7 mục'), false);
  assert.equal(clean.includes('Báo cáo thường niên'), true);

  const coalesced = helpers.deduplicateActivityLog([
    {
      id: 'thinking-round-1',
      type: 'thought',
      kind: 'reasoning',
      title: 'Định hướng phân tích MWG',
      text: 'Cần kiểm tra ',
      append: true,
      status: 'running',
      timestamp_ms: 100,
    },
    {
      id: 'thinking-round-1',
      type: 'thought',
      kind: 'reasoning',
      title: 'Định hướng phân tích MWG',
      text: 'biên gộp Bách Hóa Xanh.',
      append: true,
      status: 'running',
      timestamp_ms: 220,
    },
    {
      id: 'thinking-round-1',
      type: 'thought',
      kind: 'reasoning',
      title: 'Định hướng phân tích MWG',
      text: 'Cần kiểm tra biên gộp Bách Hóa Xanh.',
      append: false,
      status: 'done',
      timestamp_ms: 350,
    },
  ]);
  assert.equal(coalesced.length, 1);
  assert.equal(coalesced[0].status, 'done');
  assert.equal(coalesced[0].text, 'Cần kiểm tra biên gộp Bách Hóa Xanh.');
});

test('extractFollowUpSuggestions extracts trailing clickable next-step questions and leaves regular prose untouched', async () => {
  const helpers = await import('../src/lib/api/researchChatHelpers.ts');
  const md = [
    '## Mạch chính MWG',
    '',
    'DMX phát hành riêng lẻ 166,4 triệu cổ phiếu [C32].',
    '',
    '---',
    '',
    '### Hướng đào sâu tiếp theo',
    '- **Định giá DMX IPO:** Mức pha loãng 13% và kế hoạch chia cổ tức bằng cổ phiếu DMX tác động ra sao tới cổ đông MWG? [C4]',
    '- So sánh định giá P/E và biên lợi nhuận của MWG với FRT và DGW?',
    '- Bóc tách khoản hàng tồn kho tăng 45,4% YoY xem có áp lực lên dòng tiền Q4/2026 không?',
  ].join('\n');

  const { body, suggestions } = helpers.extractFollowUpSuggestions(md);
  assert.equal(body.includes('Hướng đào sâu tiếp theo'), false);
  assert.equal(body.includes('DMX phát hành riêng lẻ'), true);
  assert.equal(suggestions.length, 3);
  assert.equal(suggestions[0].includes('[C4]'), false);
  assert.equal(suggestions[0].includes('**'), false);
  assert.match(suggestions[1], /So sánh định giá P\/E/);

  const plain = 'Doanh thu Q3/2026 của MWG đạt 52.614 tỷ đồng [CALC-1].';
  assert.deepEqual(helpers.extractFollowUpSuggestions(plain), { body: plain, suggestions: [] });
});

test('Inspector calc helpers pivot fact_sheet inputs into chronological billion-VND matrix and clean internal labels', async () => {
  const helpers = await import('../src/lib/api/researchChatHelpers.ts');

  const rawInputs = helpers.normalizeCalculatorInputs({
    'cfo@Q3/2026': { value: -531282181152, unit: 'VND' },
    'revenue_net@Q3/2026': { value: 52613578800211, unit: 'VND' },
    'revenue_net@Q3/2025': { value: 39852507152646, unit: 'VND' },
    'st_investments@Q3/2026': { value: 53314856677219, unit: 'VND' },
    'lt_borrowings@Q3/2026': { value: 0, unit: 'VND' },
  });

  const pivoted = helpers.pivotFactSheetInputs(rawInputs, 'fact_sheet');
  assert.ok(pivoted);
  assert.deepEqual(pivoted.periods, ['Q3/2025', 'Q3/2026']);
  assert.equal(pivoted.unitLabel, 'Đơn vị: tỷ đồng');
  assert.equal(pivoted.rows[0].metricKey, 'revenue_net');
  assert.equal(pivoted.rows[0].label, 'Doanh thu thuần');
  assert.match(pivoted.rows[0].cells['Q3/2026'].display, /52\.613,6|52,613\.6/);
  assert.ok(pivoted.rows[0].cells['Q3/2026'].fullTitle?.includes('VND'));
  assert.equal(
    pivoted.rows.find((r) => r.metricKey === 'lt_borrowings')?.cells['Q3/2026'].display,
    '0',
  );

  assert.equal(
    helpers.cleanCalcDescription('Bảng số liệu chuẩn hóa MWG (Core PG, PIT 2026-12-13)'),
    'Bảng số liệu chuẩn hóa MWG (BCTC chuẩn hóa · PIT 2026-12-13)',
  );
  assert.equal(helpers.getCalcSourceBanner('fact_sheet').isInternalCode, true);
  assert.equal(helpers.getCalcSourceBanner('CORE_DB:macro_indicators+market_regimes').isInternalCode, true);
  assert.equal(helpers.getCalcSourceBanner('a / b').isInternalCode, false);

  assert.equal(helpers.formatCalcInputLabel('cur:npat@Q3/2026'), 'LN sau thuế · Q3/2026 (kỳ này)');
  assert.equal(
    helpers.formatCalcInputLabel('vninbr_interbank_rate_change_1m_pct_bps'),
    'VNIBOR 1T (biến động 1T, bps)',
  );
  assert.equal(
    helpers.formatCalcInputValue(89, { unit: 'bps', name: 'vninbr_interbank_rate_change_1m_pct_bps' }).display,
    '89 bps',
  );
  assert.equal(
    helpers.formatCalcInputValue(1302678, { unit: 'raw', name: 'insider_net_shares_6m' }).display.endsWith(' cp'),
    true,
  );
  assert.equal(
    helpers.splitCalcSummaryItems('VNIBOR 1T: 6.41% | Tỷ giá USD/VND: 25,705 VND/USD | CPI: 3.45%').length,
    3,
  );
});





test('classifyAuditBadge and badgeToInspectorFocus handle [SCEN-n] and unverified [SCEN-99 UNVERIFIED_CLAIM]', () => {
  const scen = classifyAuditBadge('SCEN-2');
  assert.deepEqual(
    { kind: scen.kind, refId: scen.refId, index: scen.index, verified: scen.verified },
    { kind: 'scenario', refId: 'SCEN-2', index: 2, verified: true },
  );
  const focus = badgeToInspectorFocus(scen, 7);
  assert.deepEqual(focus, { tab: 'tables', scenIndex: 2, scenId: 'SCEN-2', nonce: 7 });

  const badScen = classifyAuditBadge('SCEN-99 UNVERIFIED_CLAIM');
  assert.deepEqual(
    { kind: badScen.kind, refId: badScen.refId, verified: badScen.verified },
    { kind: 'unverified', refId: 'SCEN-99', verified: false },
  );

  const newsOk = classifyAuditBadge('NEWS-1');
  assert.deepEqual(
    { kind: newsOk.kind, refId: newsOk.refId, index: newsOk.index, verified: newsOk.verified },
    { kind: 'news', refId: 'NEWS-1', index: 1, verified: true },
  );
  const newsBad = classifyAuditBadge('NEWS-99 UNVERIFIED_CLAIM');
  assert.deepEqual(
    { kind: newsBad.kind, refId: newsBad.refId, verified: newsBad.verified },
    { kind: 'unverified', refId: 'NEWS-99', verified: false },
  );
});
