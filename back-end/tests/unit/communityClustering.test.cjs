const test = require('node:test');
const assert = require('node:assert/strict');

const {
  clusterL1CrossSource,
  buildL2TickerTimelines,
  buildL3SectorThemes,
} = require('../../dist/modules/community/storyClustering');
const {
  buildInsiderDigestTable,
  buildDividendCalendarTable,
  buildForeignFlowDigestTable,
} = require('../../dist/modules/community/digestGenerator.service');

test('L1: clusterL1CrossSource merges same-event cross-source articles within 36h and chooses richer primary', () => {
  const baseDate = new Date('2026-12-09T10:00:00Z');
  const docs = [
    {
      id: 1,
      symbol: 'FPT',
      industry: 'Công nghệ',
      title: 'FPT ký hợp đồng chuyển đổi số quy mô 225 triệu USD tại Nhật Bản',
      source: 'cafef',
      publishedAt: baseDate,
      bodyLength: 400,
      eventType: 'CONTRACT',
      scope: 'COMPANY',
      materiality: 'HIGH',
      direction: 'POSITIVE',
      magnitude: 4,
      surprise: 0.7,
      discussability: 0.8,
      retailRelevance: 0.9,
      evidenceStrength: 'HIGH',
    },
    {
      id: 2,
      symbol: 'FPT',
      industry: 'Công nghệ',
      title: 'FPT ký hợp đồng chuyển đổi số 225 triệu USD tại thị trường Nhật Bản',
      source: 'vneconomy',
      publishedAt: new Date(baseDate.getTime() + 2 * 3600 * 1000),
      bodyLength: 1800,
      eventType: 'CONTRACT',
      scope: 'COMPANY',
      materiality: 'HIGH',
      direction: 'POSITIVE',
      magnitude: 5,
      surprise: 0.8,
      discussability: 0.85,
      retailRelevance: 0.9,
      evidenceStrength: 'HIGH',
    },
  ];

  const stories = clusterL1CrossSource(docs);
  assert.equal(stories.length, 1);
  assert.equal(stories[0].sourceCount, 2);
  assert.equal(stories[0].primaryDocId, 2);
  assert.deepEqual(stories[0].docIds.sort((a, b) => a - b), [1, 2]);
  assert.equal(stories[0].magnitude, 5);
});

test('L1: buildL2TickerTimelines groups >=2 distinct events of same ticker within 72h with bonus', () => {
  const t0 = new Date('2026-12-09T09:00:00Z');
  const l1 = clusterL1CrossSource([
    {
      id: 10,
      symbol: 'TCB',
      industry: 'Ngân hàng',
      title: 'TCB công bố tăng trưởng tín dụng quý 4 đạt 18%',
      source: 'cafef',
      publishedAt: t0,
      bodyLength: 1200,
      eventType: 'EARNINGS',
      scope: 'COMPANY',
      materiality: 'HIGH',
      direction: 'POSITIVE',
      magnitude: 4,
      surprise: 0.6,
      discussability: 0.7,
      retailRelevance: 0.8,
      evidenceStrength: 'HIGH',
    },
    {
      id: 11,
      symbol: 'TCB',
      industry: 'Ngân hàng',
      title: 'TCB đề xuất kế hoạch chia cổ tức tiền mặt tỷ lệ 15%',
      source: 'vneconomy',
      publishedAt: new Date(t0.getTime() + 10 * 3600 * 1000),
      bodyLength: 1300,
      eventType: 'DIVIDEND',
      scope: 'COMPANY',
      materiality: 'HIGH',
      direction: 'POSITIVE',
      magnitude: 4,
      surprise: 0.5,
      discussability: 0.75,
      retailRelevance: 0.85,
      evidenceStrength: 'HIGH',
    },
  ]);

  assert.equal(l1.length, 2);
  const l2 = buildL2TickerTimelines(l1);
  assert.equal(l2.length, 1);
  assert.equal(l2[0].storyType, 'TICKER_TIMELINE');
  assert.equal(l2[0].timelineBonus, 0.05);
  assert.equal(l2[0].docIds.length, 2);
});

test('L1: buildL3SectorThemes detects sector-wide trend when >=3 tickers in same industry share eventType', () => {
  const t0 = new Date('2026-12-09T08:00:00Z');
  const make = (id, symbol) => ({
    id,
    symbol,
    industry: 'Ngân hàng',
    title: `${symbol} chốt quyền tạm ứng cổ tức tiền mặt đợt 1`,
    source: 'cafef',
    publishedAt: t0,
    bodyLength: 1000,
    eventType: 'DIVIDEND',
    scope: 'COMPANY',
    materiality: 'MEDIUM',
    direction: 'POSITIVE',
    magnitude: 3,
    surprise: 0.4,
    discussability: 0.6,
    retailRelevance: 0.8,
    evidenceStrength: 'HIGH',
  });

  const l1 = clusterL1CrossSource([make(1, 'TCB'), make(2, 'MBB'), make(3, 'ACB')]);
  const themes = buildL3SectorThemes(l1);
  assert.equal(themes.length, 1);
  assert.equal(themes[0].storyType, 'SECTOR_THEME');
  assert.equal(themes[0].symbols.length, 3);
});

test('L1: L4 pure digest builders enforce thresholds and render deterministic tables', () => {
  const insider = buildInsiderDigestTable([
    {
      symbol: 'SHB',
      traderName: 'Nguyễn Huy Tài',
      traderPosition: 'Phó Tổng GĐ',
      tradeType: 'BUY',
      quantity: 2_000_000,
      closeVnd: 11_000, // 22B >= 5B
    },
    {
      symbol: 'PNJ',
      traderName: 'Trần Phương Ngọc Giao',
      traderPosition: 'Con',
      relatedManPosition: 'Chủ tịch HĐQT',
      tradeType: 'SELL',
      quantity: 2_456_000,
      closeVnd: 95_000, // 233.3B >= 5B
    },
    {
      symbol: 'TINY',
      traderName: 'A',
      traderPosition: 'KTT',
      tradeType: 'BUY',
      quantity: 1_000,
      closeVnd: 10_000, // 0.01B < 5B -> excluded
    },
  ]);
  assert.ok(insider);
  assert.deepEqual(insider.symbols, ['SHB', 'PNJ']);
  assert.match(insider.markdownTable, /\$SHB/);
  assert.match(insider.markdownTable, /\$PNJ/);
  assert.doesNotMatch(insider.markdownTable, /TINY/);

  const div = buildDividendCalendarTable([
    { symbol: 'REE', actionType: 'DIVIDEND', valueVnd: 2000, closeVnd: 65000, recordDate: '2026-12-15' }, // 3.1%
    { symbol: 'LOW', actionType: 'DIVIDEND', valueVnd: 200, closeVnd: 50000, recordDate: '2026-12-15' }, // 0.4% -> excluded
  ]);
  assert.ok(div);
  assert.deepEqual(div.symbols, ['REE']);

  const foreign = buildForeignFlowDigestTable([
    { symbol: 'HPG', net5dBil: 145.5, avg20dBil: 40.2 },
    { symbol: 'VHM', net5dBil: -210.4, avg20dBil: -95.0 },
    { symbol: 'SMALL', net5dBil: 12.0, avg20dBil: 5.0 },
  ]);
  assert.ok(foreign);
  assert.deepEqual(foreign.symbols, ['HPG', 'VHM']);
});
