const test = require('node:test');
const assert = require('node:assert/strict');

const {
  extractMemberClaimsRegex,
  evaluateClaimVerdicts,
} = require('../../dist/modules/community/memberModeration');

test('extractMemberClaimsRegex: extracts Vietnamese decimals, negative YoY, and periods accurately', () => {
  const text =
    'Mình thấy $TCB hiện có P/E 8,3x, ROE 15,2% và tăng trưởng LNST YoY -12,5% trong Q3/2026.';
  const claims = extractMemberClaimsRegex(text, ['TCB'], 5);
  const byMetric = Object.fromEntries(claims.map((c) => [c.metric, c]));

  assert.equal(byMetric.PE?.value, 8.3);
  assert.equal(byMetric.ROE?.value, 15.2);
  assert.equal(byMetric.EARNINGS_YOY?.value, -12.5);
  assert.equal(byMetric.EARNINGS_YOY?.period, 'Q3/2026');
});

test('extractMemberClaimsRegex: binds metrics to nearest $SYMBOL in multi-ticker posts', () => {
  const text = 'So sánh $VCB có P/B 2,4x còn $TCB có P/E 7,5x với biên gộp 42%.';
  const claims = extractMemberClaimsRegex(text, ['VCB', 'TCB'], 5);
  const pb = claims.find((c) => c.metric === 'PB');
  const pe = claims.find((c) => c.metric === 'PE');
  assert.equal(pb?.ticker, 'VCB');
  assert.equal(pb?.value, 2.4);
  assert.equal(pe?.ticker, 'TCB');
  assert.equal(pe?.value, 7.5);
});

test('evaluateClaimVerdicts: computes MATCH, NEAR, MISMATCH, sign-flip MISMATCH, STALE, and NO_DATA deterministically', () => {
  const metricsMap = new Map([
    [
      'TCB',
      {
        symbol: 'TCB',
        ratioDate: '2026-09-30',
        pe: 8.3,
        pb: 1.25,
        roe: 15.2,
        roa: 2.1,
        grossMargin: null,
        netMargin: 32.0,
        revenueYoy: 18.0,
        earningsYoy: -10.0,
        debtEquity: 4.5,
        dividendYield: null,
      },
    ],
  ]);

  const verdicts = evaluateClaimVerdicts(
    [
      // <= 10% diff -> MATCH
      { ticker: 'TCB', metric: 'PE', value: 8.5, unit: 'x', period: 'Q3/2026', quote: 'P/E 8,5x' },
      // 10-25% diff -> NEAR (1.25 vs 1.48 => 18.4%)
      { ticker: 'TCB', metric: 'PB', value: 1.48, unit: 'x', period: 'Q3/2026', quote: 'P/B 1,48x' },
      // > 25% diff -> MISMATCH (15.2 vs 25.0)
      { ticker: 'TCB', metric: 'ROE', value: 25.0, unit: '%', period: 'Q3/2026', quote: 'ROE 25%' },
      // Sign flip (+10% vs -10%) -> MISMATCH
      { ticker: 'TCB', metric: 'EARNINGS_YOY', value: 10.0, unit: '%', period: 'Q3/2026', quote: 'LNST +10%' },
      // Older period (Q1/2026 vs 2026-09-30 Q3) with matching value -> STALE
      { ticker: 'TCB', metric: 'REVENUE_YOY', value: 18.0, unit: '%', period: 'Q1/2026', quote: 'DT Q1/2026 +18%' },
      // Missing DB metric -> NO_DATA
      { ticker: 'TCB', metric: 'GROSS_MARGIN', value: 45.0, unit: '%', period: null, quote: 'biên gộp 45%' },
    ],
    metricsMap,
  );

  assert.equal(verdicts[0].verdict, 'MATCH');
  assert.equal(verdicts[1].verdict, 'NEAR');
  assert.equal(verdicts[2].verdict, 'MISMATCH');
  assert.equal(verdicts[3].verdict, 'MISMATCH');
  assert.equal(verdicts[4].verdict, 'STALE');
  assert.equal(verdicts[5].verdict, 'NO_DATA');
  assert.equal(verdicts[0].id, 'C1');
  assert.equal(verdicts[2].systemDisplay, '15,2%');
});
