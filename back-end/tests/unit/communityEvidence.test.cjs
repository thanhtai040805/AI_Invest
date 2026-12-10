const test = require('node:test');
const assert = require('node:assert/strict');

const {
  computeFundamentalTrend,
  computePeerBenchmark,
  computeEventStudy,
  computeRiskFlags,
} = require('../../dist/modules/community/evidence/evidenceBuilder');

test('L1: computeFundamentalTrend requires >=4 quarters and detects 3-quarter rising leverage', () => {
  assert.equal(computeFundamentalTrend([
    { ratioDate: '2026-09-30', pe: 8.3, pb: 1.2, roePct: 15.2, grossMarginPct: 40, debtEquity: 1.5, yoyRevenuePct: 12, yoyEarningsPct: 20 },
  ]), null);

  const trend = computeFundamentalTrend([
    { ratioDate: '2026-09-30', pe: 8.3, pb: 1.27, roePct: 15.2, grossMarginPct: 69.8, debtEquity: 1.6, yoyRevenuePct: 17.9, yoyEarningsPct: 26.1 },
    { ratioDate: '2026-06-30', pe: 8.8, pb: 1.26, roePct: 14.5, grossMarginPct: 68.0, debtEquity: 1.4, yoyRevenuePct: 17.8, yoyEarningsPct: 21.7 },
    { ratioDate: '2026-03-31', pe: 8.3, pb: 1.17, roePct: 14.0, grossMarginPct: 67.0, debtEquity: 1.2, yoyRevenuePct: 14.7, yoyEarningsPct: 15.6 },
    { ratioDate: '2025-12-31', pe: 9.8, pb: 1.38, roePct: 13.0, grossMarginPct: 66.0, debtEquity: 1.1, yoyRevenuePct: 25.4, yoyEarningsPct: 104.1 },
  ]);

  assert.ok(trend);
  assert.equal(trend.peMedian3y, 8.6);
  assert.equal(trend.debtEquityRising3q, true);
  assert.equal(trend.roeDelta4qPct, 2.2);
});

test('L1: computePeerBenchmark omits when industry has <4 valid peers', () => {
  assert.equal(
    computePeerBenchmark('Ngân hàng', 8.3, [
      { symbol: 'TCB', pe: 8.3, roePct: 15.2 },
      { symbol: 'MBB', pe: 6.5, roePct: 20.1 },
      { symbol: 'ACB', pe: 7.0, roePct: 21.0 },
    ]),
    null,
  );

  const bench = computePeerBenchmark('Ngân hàng', 8.3, [
    { symbol: 'TCB', pe: 8.3, roePct: 15.2 },
    { symbol: 'MBB', pe: 6.5, roePct: 20.1 },
    { symbol: 'ACB', pe: 7.0, roePct: 21.0 },
    { symbol: 'VCB', pe: 14.2, roePct: 19.5 },
  ]);
  assert.ok(bench);
  assert.equal(bench.peerCount, 4);
  assert.equal(bench.peMedian, 7.7);
  assert.equal(bench.pePercentile, 75);
});

test('L1: computeEventStudy strictly returns null when N < 3 (honest sample guard)', () => {
  assert.equal(
    computeEventStudy([
      { ret1dExcessPct: 1.2, ret5dExcessPct: 2.1, ret20dExcessPct: 5.0 },
      { ret1dExcessPct: -0.5, ret5dExcessPct: -1.0, ret20dExcessPct: 1.0 },
    ]),
    null,
  );

  const study = computeEventStudy([
    { ret1dExcessPct: 1.0, ret5dExcessPct: 2.0, ret20dExcessPct: 5.0 },
    { ret1dExcessPct: -0.2, ret5dExcessPct: -1.0, ret20dExcessPct: -2.0 },
    { ret1dExcessPct: 0.4, ret5dExcessPct: 1.5, ret20dExcessPct: 3.0 },
  ]);
  assert.ok(study);
  assert.equal(study.sampleCount, 3);
  assert.equal(study.medianRet5dExcessPct, 1.5);
  assert.equal(study.winRate5dPct, 67);
  assert.equal(study.smallSampleNote, true);
});

test('L1: computeRiskFlags flags Beneish, qualified audit opinion, and rising D/E', () => {
  const clean = computeRiskFlags({
    beneishScore: -2.4,
    beneishStatus: 'SAFE',
    auditOpinion: 'UNQUALIFIED',
    debtEquityRising3q: false,
  });
  assert.equal(clean.hasRiskFlag, false);

  const risky = computeRiskFlags({
    beneishScore: -1.1,
    beneishStatus: 'HIGH_RISK',
    auditOpinion: 'Chấp nhận toàn phần có đoạn nhấn mạnh',
    debtEquityRising3q: true,
    latestDebtEquity: 1.85,
  });
  assert.equal(risky.hasRiskFlag, true);
  assert.equal(risky.flags.length, 3);
});
