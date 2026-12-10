const test = require('node:test');
const assert = require('node:assert/strict');

const {
  computeStoryScore,
  selectStoriesWithDiversity,
  decidePostFormat,
} = require('../../dist/modules/community/storyRanker');

function makeStory(overrides = {}) {
  return {
    clusterKey: `ev:${overrides.symbols?.[0] || 'TCB'}:${Math.random().toString(16).slice(2, 8)}`,
    storyType: 'EVENT',
    symbols: ['TCB'],
    industry: 'Ngân hàng',
    headline: 'TCB công bố kết quả kinh doanh tăng trưởng mạnh',
    primaryDocId: 100,
    docIds: [100],
    sourceCount: 2,
    primarySource: 'vneconomy',
    publishedAt: new Date('2026-12-09T09:00:00Z'),
    eventType: 'EARNINGS',
    scope: 'COMPANY',
    materiality: 'HIGH',
    direction: 'POSITIVE',
    magnitude: 4,
    surprise: 0.7,
    discussability: 0.8,
    retailRelevance: 0.85,
    evidenceStrength: 'HIGH',
    why: 'Tăng trưởng vượt kỳ vọng',
    timelineBonus: 0,
    ...overrides,
  };
}

test('L1: computeStoryScore applies freshness decay and market/audience signals deterministically', () => {
  const nowMs = Date.parse('2026-12-09T11:00:00Z'); // 2 hours old
  const fresh = computeStoryScore(
    makeStory(),
    { absReturn1dPct: 4.5, volumeSpikeRatio: 2.4, watcherCount: 30 },
    nowMs,
  );
  const stale = computeStoryScore(
    makeStory({ publishedAt: new Date('2026-12-08T11:00:00Z') }), // 24 hours old
    { absReturn1dPct: 4.5, volumeSpikeRatio: 2.4, watcherCount: 30 },
    nowMs,
  );

  assert.ok(fresh.score > 0.65, `Expected fresh high-impact story > 0.65, got ${fresh.score}`);
  assert.ok(fresh.score > stale.score * 2.5, '24h stale story must decay steeply below fresh story');
});

test('L1: selectStoriesWithDiversity enforces max 1 per ticker and max 2 per industry', () => {
  const nowMs = Date.parse('2026-12-09T10:00:00Z');
  const pool = [
    computeStoryScore(makeStory({ symbols: ['TCB'], industry: 'Ngân hàng', magnitude: 5 }), {}, nowMs),
    computeStoryScore(makeStory({ symbols: ['TCB'], industry: 'Ngân hàng', magnitude: 4 }), {}, nowMs),
    computeStoryScore(makeStory({ symbols: ['MBB'], industry: 'Ngân hàng', magnitude: 4 }), {}, nowMs),
    computeStoryScore(makeStory({ symbols: ['ACB'], industry: 'Ngân hàng', magnitude: 4 }), {}, nowMs),
    computeStoryScore(makeStory({ symbols: ['FPT'], industry: 'Công nghệ', magnitude: 4 }), {}, nowMs),
  ];

  const selected = selectStoriesWithDiversity(pool, {
    minScore: 0.5,
    maxPerTicker: 1,
    maxPerIndustry: 2,
    maxTotal: 5,
  });

  const syms = selected.map((s) => s.symbols[0]);
  assert.equal(syms.filter((s) => s === 'TCB').length, 1);
  assert.equal(selected.filter((s) => s.industry === 'Ngân hàng').length, 2);
  assert.ok(syms.includes('FPT'));
});

test('L1: decidePostFormat follows priority order and avoids repeating same format consecutively', () => {
  const riskFirst = decidePostFormat({
    story: makeStory({ direction: 'POSITIVE' }),
    hasRiskFlag: true,
    quarterlyRatioCount: 8,
    lastPublishedFormat: null,
  });
  assert.equal(riskFirst.format, 'RISK_CHECK');

  // If RISK_CHECK was just used, falls through cleanly to BCTC_QUICK_READ
  const noRepeat = decidePostFormat({
    story: makeStory({ direction: 'POSITIVE' }),
    hasRiskFlag: true,
    quarterlyRatioCount: 8,
    lastPublishedFormat: 'RISK_CHECK',
  });
  assert.equal(noRepeat.format, 'BCTC_QUICK_READ');

  // COUNTER_VIEW capped at 2/day
  const cappedCounter = decidePostFormat({
    story: makeStory({ eventType: 'OTHER', discussability: 0.9 }),
    hasRiskFlag: false,
    quarterlyRatioCount: 0,
    counterViewCountToday: 2,
  });
  assert.equal(cappedCounter.format, 'QUESTION_OF_DAY');

  const macroLink = decidePostFormat({
    story: makeStory({ scope: 'MACRO', eventType: 'MACRO', discussability: 0.5 }),
    hasRiskFlag: false,
    quarterlyRatioCount: 0,
  });
  assert.equal(macroLink.format, 'MACRO_LINK');
});
