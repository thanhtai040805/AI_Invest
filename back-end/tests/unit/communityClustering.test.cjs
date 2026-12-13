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
  buildEarningsRadarTable,
  previousVnTradingDay,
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

test('L1: Institutional Insider Digest classifies ESOP cluster, full exit, plan %, and upcoming radar', () => {
  const res = buildInsiderDigestTable(
    [
      { symbol: 'BVB', traderName: 'Nguyễn A', traderPosition: 'Phó TGĐ', tradeType: 'BUY', quantity: 500_000, closeVnd: 12_000, tradeDate: '2026-11-08' },
      { symbol: 'BVB', traderName: 'Trần B', traderPosition: 'HĐQT', tradeType: 'BUY', quantity: 600_000, closeVnd: 12_000, tradeDate: '2026-11-08' },
      { symbol: 'BVB', traderName: 'Lê C', traderPosition: 'KTT', tradeType: 'BUY', quantity: 400_000, closeVnd: 12_000, tradeDate: '2026-11-08' },
      {
        symbol: 'MSN',
        traderName: 'Nguyễn Yến Linh',
        traderPosition: 'Con gái',
        relatedManPosition: 'Chủ tịch HĐQT',
        tradeType: 'SELL',
        quantity: 8_496_800,
        beforeVolume: 8_496_800,
        afterVolume: 0,
        planSellVolume: 8_496_800,
        closeVnd: 67_000,
        tradeDate: '2026-11-17',
      },
    ],
    5,
    {
      upcomingPlans: [
        { symbol: 'MWG', traderName: 'Quỹ X', traderPosition: 'Tổ chức nội bộ', tradeType: 'SELL', planVolume: 1_000_000, closeVnd: 62_000, planEndDate: '2026-12-25' },
      ],
    },
  );
  assert.ok(res);
  assert.match(res.markdownTable, /Nghi ESOP/);
  assert.match(res.markdownTable, /Thoái sạch/);
  assert.match(res.markdownTable, /Khớp 100% KH/);
  assert.match(res.markdownTable, /### Radar đăng ký sắp giao dịch/);
  assert.match(res.markdownTable, /\$MWG/);
  assert.equal(res.periodLabel, '08/11 – 17/11');
});

test('L1: Institutional Dividend & Rights Filter fixes STOCK_DIVIDEND units, includes RIGHTS, and flags dividend traps', () => {
  assert.equal(previousVnTradingDay('2026-12-07'), '2026-12-04'); // Monday -> previous Friday
  const res = buildDividendCalendarTable([
    {
      symbol: 'SAB',
      actionType: 'DIVIDEND',
      valueVnd: 3000,
      closeVnd: 55000,
      actionDate: '2026-12-28',
      recordDate: '2026-12-29',
      ret20dPct: 2.1,
      fcfYieldPct: 6.5,
      debtEquity: 0.4,
      roePct: 18.2,
    },
    {
      symbol: 'TRAP',
      actionType: 'DIVIDEND',
      valueVnd: 2500,
      closeVnd: 30000,
      actionDate: '2026-12-22',
      recordDate: '2026-12-23',
      ret20dPct: 1.0,
      fcfYieldPct: -8.5,
      debtEquity: 3.2,
      roePct: 8.0,
    },
    {
      symbol: 'DPR',
      actionType: 'STOCK_DIVIDEND',
      valueVnd: null,
      ratioPct: 100,
      closeVnd: 42000,
      actionDate: '2026-12-09',
      recordDate: '2026-12-10',
    },
    {
      symbol: 'SJS',
      actionType: 'RIGHTS',
      valueVnd: null,
      ratioPct: 67.2,
      closeVnd: 68000,
      actionDate: '2026-12-04',
      recordDate: '2026-12-07',
    },
  ]);
  assert.ok(res);
  assert.match(res.markdownTable, /Dòng tiền khỏe/);
  assert.match(res.markdownTable, /Lưu ý FCF âm \/ Nợ cao/);
  assert.match(res.markdownTable, /Tỉ lệ 100,0%/);
  assert.doesNotMatch(res.markdownTable, /\$DPR \| CP thưởng \| .* đ /);
  assert.match(res.markdownTable, /Pha loãng 67,2%/);
  assert.match(res.markdownTable, /Pha loãng quyền mua/);
});

test('L1: Institutional Foreign Flow Digest detects Domestic-Foreign Divergence, ETF spikes & Sector Rotation', () => {
  const res = buildForeignFlowDigestTable(
    [
      { symbol: 'FPT', net5dBil: -320.5, avg20dBil: -110.0, buyDays5d: 0, sellDays5d: 5, maxSingleDaySharePct: 35, liquiditySharePct: 18.2, priceRet5dPct: 2.8 },
      { symbol: 'HPG', net5dBil: 190.4, avg20dBil: 60.0, buyDays5d: 5, sellDays5d: 0, maxSingleDaySharePct: 28, liquiditySharePct: 9.4, priceRet5dPct: 3.1 },
      { symbol: 'MSN', net5dBil: -140.0, avg20dBil: -20.0, buyDays5d: 1, sellDays5d: 4, maxSingleDaySharePct: 92, liquiditySharePct: 24.0, priceRet5dPct: -0.5 },
    ],
    30,
    {
      periodLabel: '12/11 – 18/11',
      vniRet5dPct: 1.45,
      breadthAboveMa50Pct: 62.4,
      topSectors: [{ industry: 'Ngân hàng', ret5dPct: 3.2, stockCount: 23 }],
      bottomSectors: [{ industry: 'Bất động sản', ret5dPct: -2.1, stockCount: 60 }],
    },
  );
  assert.ok(res);
  assert.match(res.markdownTable, /Nội hấp thụ \(Phân kỳ\)/);
  assert.match(res.markdownTable, /Gom bền bỉ 5\/5p/);
  assert.match(res.markdownTable, /Đột biến 1 phiên \(ETF\/TT\)/);
  assert.match(res.markdownTable, /### Xoay tua Nhóm ngành nổi bật/);
  assert.equal(res.periodLabel, '12/11 – 18/11');
});

test('L1: Event-Driven Earnings Radar enforces >=10 filings gate and separates Quality Beat vs Quality Watch', () => {
  const mk = (symbol, overrides = {}) => ({
    symbol,
    publishedDate: '2026-11-15',
    ratioDate: '2026-09-30',
    yoyRevenuePct: 8,
    yoyEarningsPct: 9,
    roePct: 10,
    grossMarginPct: 20,
    pe: 12,
    fcfYieldPct: 2,
    debtEquity: 0.8,
    beneishStatus: 'PASS',
    ...overrides,
  });

  // Below threshold (only 5 filings) -> MUST skip cleanly (0 spam outside earnings season)
  assert.equal(buildEarningsRadarTable([mk('A'), mk('B'), mk('C'), mk('D'), mk('E')], 10), null);

  const filings = [
    mk('FPT', { yoyRevenuePct: 24.5, yoyEarningsPct: 31.2, roePct: 22.4, fcfYieldPct: 5.1 }),
    mk('TCO', { yoyRevenuePct: -47.6, yoyEarningsPct: 327.3, roePct: 3.5, fcfYieldPct: -21.2 }),
    mk('WARN', { yoyRevenuePct: 10.0, yoyEarningsPct: 45.0, roePct: 14.0, fcfYieldPct: 1.0, beneishStatus: 'FAIL' }),
    ...Array.from({ length: 8 }, (_, i) => mk(`M${i}`)),
  ];
  const radar = buildEarningsRadarTable(filings, 10);
  assert.ok(radar);
  assert.match(radar.markdownTable, /### Tăng trưởng thực chất/);
  assert.match(radar.markdownTable, /\$FPT/);
  assert.match(radar.markdownTable, /### Cảnh báo chất lượng lợi nhuận/);
  assert.match(radar.markdownTable, /\$TCO/);
  assert.match(radar.markdownTable, /\$WARN/);
  assert.match(radar.markdownTable, /Cảnh báo Beneish/);
});

test('L1: Insider digest parses Vietnamese "Bán" rows and Dividend filter preserves non-cash slots past 10 cash rows', () => {
  const vnSell = buildInsiderDigestTable([
    {
      symbol: 'VHM',
      traderName: 'Nguyễn Văn B',
      traderPosition: 'Phó TGĐ',
      tradeType: 'Bán',
      quantity: 1_500_000,
      closeVnd: 40_000,
      tradeDate: '2026-12-10',
    },
  ]);
  assert.ok(vnSell, 'Vietnamese "Bán" row MUST NOT be silently dropped');
  assert.deepEqual(vnSell.symbols, ['VHM']);
  assert.match(vnSell.markdownTable, /\$VHM/);
  assert.match(vnSell.markdownTable, /Bán/);

  // 12 high-yield cash dividends + 1 RIGHTS + 1 STOCK_DIVIDEND: non-cash MUST survive without premature slice(0, 10)
  const manyCash = Array.from({ length: 12 }, (_, i) => ({
    symbol: `C${i + 1}`,
    actionType: 'DIVIDEND',
    valueVnd: 3000 - i * 50,
    closeVnd: 30000,
    actionDate: `2026-12-${String(10 + i).padStart(2, '0')}`,
    recordDate: `2026-12-${String(11 + i).padStart(2, '0')}`,
  }));
  const divRes = buildDividendCalendarTable([
    ...manyCash,
    {
      symbol: 'RTS',
      actionType: 'RIGHTS',
      valueVnd: null,
      ratioPct: 50,
      closeVnd: 25000,
      actionDate: '2026-12-20',
      recordDate: '2026-12-21',
    },
    {
      symbol: 'STK',
      actionType: 'STOCK_DIVIDEND',
      valueVnd: null,
      ratioPct: 20,
      closeVnd: 28000,
      actionDate: '2026-12-21',
      recordDate: '2026-12-22',
    },
  ]);
  assert.ok(divRes);
  assert.ok(divRes.symbols.includes('RTS'), 'RIGHTS row must be preserved alongside >=10 cash rows');
  assert.ok(divRes.symbols.includes('STK'), 'STOCK_DIVIDEND row must be preserved alongside >=10 cash rows');
});
