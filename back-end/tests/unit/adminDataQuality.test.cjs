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
  assert.equal(snap.metrics.length, 8);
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
