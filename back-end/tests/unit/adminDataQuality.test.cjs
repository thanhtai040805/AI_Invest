const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DATA_QUALITY_MIN_COVERAGE,
  evaluateDataQualitySnapshot,
} = require('../../dist/modules/admin/dataQuality.service.js');

test('evaluateDataQualitySnapshot reports healthy when all core coverages >= 95% and zero mcap=0 rows', () => {
  assert.equal(DATA_QUALITY_MIN_COVERAGE, 0.95);
  const snap = evaluateDataQualitySnapshot({
    hoseTotal: 412,
    stocksMcapPositive: 410,
    stocksMcapZero: 0,
    latestDate: '2026-12-02',
    latestOhlcvCount: 370,
    prevOhlcvCount: 375,
    latestMddMcapPositive: 368,
    latestIndicatorsCount: 366,
    themesMappedCount: 412,
    themeIndexLatestDate: '2026-12-02',
    themeIndexActiveThemes: 22,
    themeIndexDegradedThemes: 0,
    vsaLatestDate: '2026-12-02',
    vsaRowsCount: 370,
    vsaSignalTier: 'descriptive',
    orderFlowMaxSessions: 12,
    orderFlowMatureSymbols: 0,
  });
  assert.equal(snap.overallStatus, 'healthy');
  assert.equal(snap.alerts.length, 0);
  assert.equal(snap.metrics.length, 9);
});

test('evaluateDataQualitySnapshot reports DNSE side-diagnostic agreement (healthy >=70%, critical <=30%, Redis error warning)', () => {
  const base = {
    hoseTotal: 412,
    stocksMcapPositive: 410,
    stocksMcapZero: 0,
    latestDate: '2026-12-02',
    latestOhlcvCount: 370,
    prevOhlcvCount: 375,
    latestMddMcapPositive: 368,
    latestIndicatorsCount: 366,
    themesMappedCount: 412,
    themeIndexLatestDate: '2026-12-02',
    themeIndexActiveThemes: 22,
    themeIndexDegradedThemes: 0,
    vsaLatestDate: '2026-12-02',
    vsaRowsCount: 370,
    vsaSignalTier: 'descriptive',
    orderFlowMaxSessions: 5,
    orderFlowMatureSymbols: 0,
  };

  // 75% agreement -> healthy
  const healthy = evaluateDataQualitySnapshot({
    ...base,
    orderFlowSideDiag: { date: '2026-12-02', buyBuy: 450, sellSell: 300, buySell: 150, sellBuy: 100 },
  });
  const mHealthy = healthy.metrics.find((m) => m.key === 'order_flow_side_diag');
  assert.ok(mHealthy);
  assert.equal(mHealthy.status, 'healthy');
  assert.equal(mHealthy.coverage, 0.75);
  assert.equal(healthy.overallStatus, 'healthy');

  // 20% agreement -> critical (suspected inverted DNSE side polarity)
  const inverted = evaluateDataQualitySnapshot({
    ...base,
    orderFlowSideDiag: { date: '2026-12-02', buyBuy: 100, sellSell: 100, buySell: 400, sellBuy: 400 },
  });
  const mInv = inverted.metrics.find((m) => m.key === 'order_flow_side_diag');
  assert.equal(mInv.status, 'critical');
  assert.equal(mInv.coverage, 0.2);
  assert.equal(inverted.overallStatus, 'critical');
  assert.ok(inverted.alerts.some((a) => a.includes('đảo chiều') || a.includes('DNSE')));

  // Redis error -> explicit warning with reason (never silent)
  const redisErr = evaluateDataQualitySnapshot({
    ...base,
    orderFlowSideDiag: { date: '2026-12-02', buyBuy: 0, sellSell: 0, buySell: 0, sellBuy: 0, error: 'Redis offline' },
  });
  const mErr = redisErr.metrics.find((m) => m.key === 'order_flow_side_diag');
  assert.equal(mErr.status, 'warning');
  assert.ok(mErr.detail.includes('Redis offline'));
  assert.ok(redisErr.alerts.some((a) => a.includes('Redis offline')));
});

test('evaluateDataQualitySnapshot emits alerts and critical status when market_cap or indicators drop below 95%', () => {
  const snap = evaluateDataQualitySnapshot({
    hoseTotal: 412,
    stocksMcapPositive: 1,
    stocksMcapZero: 406,
    latestDate: '2026-12-02',
    latestOhlcvCount: 300,
    prevOhlcvCount: 370,
    latestMddMcapPositive: 0,
    latestIndicatorsCount: 250,
    themesMappedCount: 0,
    themeIndexLatestDate: null,
    themeIndexActiveThemes: 0,
    themeIndexDegradedThemes: 0,
    vsaLatestDate: null,
    vsaRowsCount: 0,
    vsaSignalTier: 'descriptive',
    orderFlowMaxSessions: 0,
    orderFlowMatureSymbols: 0,
  });
  assert.equal(snap.overallStatus, 'critical');
  assert.ok(snap.alerts.some((a) => a.includes('stocks.market_cap = 0')));
  assert.ok(snap.alerts.some((a) => a.includes('< 95%')));
});
