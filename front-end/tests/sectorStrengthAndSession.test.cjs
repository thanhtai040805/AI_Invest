const test = require('node:test');
const assert = require('node:assert/strict');
const {
  computeSectorStrengthSeries,
  resolveDefaultSelectedSectors,
  computeSectorRsAxisBounds,
  computeEndpointLabelLayout,
} = require('../src/lib/sector-strength.ts');
const { computeTradingSession, formatVnDateIso, isFreshSessionTick, resolveLiveSessionDate, isVnTradingDay } = require('../src/lib/trading-session.ts');

test('computeSectorStrengthSeries slices N+1 dates to compound exactly N daily returns (no off-by-one)', () => {
  // 25 dates: day 0..24, each with +1% sector return and 0% VN-Index return
  const dates = Array.from({ length: 25 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`);
  const vnindexReturns = new Array(25).fill(0);
  const dailyReturns = new Array(25).fill(1);

  const result = computeSectorStrengthSeries({
    dates,
    vnindexReturns,
    sectors: [{ sector: 'BANKS', count: 23, dailyReturns, latestChangePct: 1, topStocks: [] }],
    windowSize: 20,
  });

  // 20-session window MUST have 21 dates (base date at 0% + 20 compounded returns)
  assert.equal(result.dates.length, 21);
  assert.equal(result.dates[0], '2026-11-05');
  assert.equal(result.dates[20], '2026-11-25');
  const banks = result.series[0];
  assert.equal(banks.rsSeries.length, 21);
  assert.equal(banks.rsSeries[0], 0);
  const expected20 = Number(((Math.pow(1.01, 20) - 1) * 100).toFixed(2));
  assert.equal(banks.latestRs, expected20);
});

test('computeSectorStrengthSeries APPENDS live trading day when liveDate > last DB date (never overwrites yesterday)', () => {
  const result = computeSectorStrengthSeries({
    dates: ['2026-11-27', '2026-11-30', '2026-12-01'],
    vnindexReturns: [0.5, 1.0, 2.0],
    sectors: [{
      sector: 'BANKS',
      count: 23,
      dailyReturns: [1.0, 2.0, 3.0],
      latestChangePct: 3.0,
      topStocks: [],
    }],
    windowSize: 20,
    live: {
      isLive: true,
      liveDate: '2026-12-02',
      vnIndexPct: -0.5,
      sectorChangeMap: new Map([['BANKS', 1.5]]),
    },
  });

  // Must keep 2026-12-01 intact AND append 2026-12-02
  assert.deepEqual(result.dates, ['2026-11-27', '2026-11-30', '2026-12-01', '2026-12-02']);
  const banks = result.series[0];
  // Base index 0 (2026-11-27) = 0%; then +2%, +3%, +1.5% vs +1%, +2%, -0.5%
  const expectedSec = ((1.02 * 1.03 * 1.015) - 1) * 100;
  const expectedVn = ((1.01 * 1.02 * 0.995) - 1) * 100;
  assert.equal(banks.latestRs, Number((expectedSec - expectedVn).toFixed(2)));
  assert.equal(banks.latestChangePct, 1.5);
});

test('computeSectorStrengthSeries updates in-place on same day only when live, and ignores stale older snapshots', () => {
  // Same-day live update replaces last bar without duplicating date
  const sameDay = computeSectorStrengthSeries({
    dates: ['2026-12-01', '2026-12-02'],
    vnindexReturns: [1.0, 0.2],
    sectors: [{ sector: 'BANKS', count: 23, dailyReturns: [1.0, 0.5], latestChangePct: 0.5, topStocks: [] }],
    windowSize: 20,
    live: {
      isLive: true,
      liveDate: '2026-12-02',
      vnIndexPct: 0.4,
      sectorChangeMap: new Map([['BANKS', 1.4]]),
    },
  });
  assert.deepEqual(sameDay.dates, ['2026-12-01', '2026-12-02']);
  assert.equal(sameDay.series[0].latestRs, 1.0);

  // Stale / non-live snapshot must NOT overwrite DB close
  const stale = computeSectorStrengthSeries({
    dates: ['2026-12-01', '2026-12-02'],
    vnindexReturns: [1.0, 0.2],
    sectors: [{ sector: 'BANKS', count: 23, dailyReturns: [1.0, 0.5], latestChangePct: 0.5, topStocks: [] }],
    windowSize: 20,
    live: {
      isLive: false,
      liveDate: '2026-12-02',
      vnIndexPct: 5.0,
      sectorChangeMap: new Map([['BANKS', -5.0]]),
    },
  });
  assert.deepEqual(stale.dates, ['2026-12-01', '2026-12-02']);
  assert.equal(stale.series[0].latestRs, 0.3);
});

test('computeSectorStrengthSeries supports multiplicative ratio RS formula ((1+R_theme)/(1+R_vni) - 1)', () => {
  const res = computeSectorStrengthSeries({
    dates: ['2026-11-30', '2026-12-01', '2026-12-02'],
    vnindexReturns: [0.0, 0.0, 10.0],
    sectors: [{ sector: 'NGAN_HANG', label: 'Ngân hàng', count: 23, dailyReturns: [0.0, 10.0, 10.0], latestChangePct: 10.0, topStocks: [] }],
    windowSize: 20,
    formula: 'ratio',
  });
  assert.equal(res.series[0].label, 'Ngân hàng');
  // Theme compounded +21%, VNI compounded +10% -> (1.21 / 1.10 - 1) * 100 = +10.00%
  assert.equal(res.series[0].latestRs, 10.0);
});

test('computeTradingSession disables projection and 15m countdown on weekends and holidays', () => {
  // Saturday 2026-12-05 10:00 ICT
  const sat = computeTradingSession(new Date('2026-12-05T03:00:00Z'));
  assert.equal(sat.isTradingSession, false);
  assert.equal(sat.projectionFactor, 1);
  assert.equal(sat.countdown15m, null);

  // National Day 2026-09-02 10:00 ICT
  const holiday = computeTradingSession(new Date('2026-09-02T03:00:00Z'));
  assert.equal(holiday.isTradingSession, false);
  assert.equal(holiday.projectionFactor, 1);
  assert.equal(holiday.countdown15m, null);

  // Trading Wednesday 2026-12-02 10:05:30 ICT (= 03:05:30 UTC)
  const wed = computeTradingSession(new Date('2026-12-02T03:05:30Z'));
  assert.equal(wed.isTradingSession, true);
  assert.equal(wed.elapsedTradingMin, 65);
  assert.equal(wed.projectionFactor, 255 / 65);
  assert.equal(wed.countdown15m, '09:30');
  assert.equal(formatVnDateIso('2026-12-02T17:30:00Z'), '2026-12-03');
});

test('resolveLiveSessionDate blocks pre-ATO sec_def heatmaps from appending a duplicate session', () => {
  // 08:00 ICT sec_def flush: heatmap is "live" but still carries yesterday's changePercent
  const preOpen = computeTradingSession(new Date('2026-12-02T01:00:00Z'))
  assert.equal(preOpen.sessionStarted, false)
  assert.equal(resolveLiveSessionDate('2026-12-02', preOpen), null)

  // 09:10 ICT (ATO not matched yet) still blocked
  const ato = computeTradingSession(new Date('2026-12-02T02:10:00Z'))
  assert.equal(resolveLiveSessionDate('2026-12-02', ato), null)

  // 09:20 ICT -> allowed for today only
  const morning = computeTradingSession(new Date('2026-12-02T02:20:00Z'))
  assert.equal(morning.sessionStarted, true)
  assert.equal(resolveLiveSessionDate('2026-12-02', morning), '2026-12-02')
  assert.equal(resolveLiveSessionDate('2026-12-01', morning), null)

  // Saturday heatmap must never append
  const sat = computeTradingSession(new Date('2026-12-05T03:00:00Z'))
  assert.equal(resolveLiveSessionDate('2026-12-05', sat), null)
})

test('isFreshSessionTick only accepts same-session DNSE ticks (no dependency on tape isLive)', () => {
  const wed = computeTradingSession(new Date('2026-12-02T03:00:00Z'))
  assert.equal(isFreshSessionTick({ source: 'dnse-ws', stale: false, receivedAt: Date.parse('2026-12-02T02:59:55Z') / 1000 }, wed), true)
  assert.equal(isFreshSessionTick({ source: 'dnse-ws', stale: false, lastUpdate: '2026-12-02T09:59:00+07:00' }, wed), true)
  // Friday tick still cached on Monday morning
  const mon = computeTradingSession(new Date('2026-12-07T02:30:00Z'))
  assert.equal(isFreshSessionTick({ source: 'dnse-ws', stale: false, receivedAt: Date.parse('2026-12-04T07:45:00Z') / 1000 }, mon), false)
  assert.equal(isFreshSessionTick({ source: 'postgres-eod', stale: true, lastUpdate: '2026-12-02T15:00:00+07:00' }, wed), false)
  assert.equal(isFreshSessionTick(null, wed), false)
})

test('isVnTradingDay matches PROD non-trading weekdays observed in 2025-2026', () => {
  for (const day of ['2026-01-02', '2026-04-27', '2026-08-31', '2026-09-01', '2026-09-02', '2025-05-02', '2025-09-01']) {
    assert.equal(isVnTradingDay(new Date(`${day}T03:00:00Z`)), false, day)
  }
  for (const day of ['2026-04-28', '2026-09-03', '2026-02-23']) {
    assert.equal(isVnTradingDay(new Date(`${day}T03:00:00Z`)), true, day)
  }
})

test('resolveDefaultSelectedSectors picks Top 5 leaders + Bottom 3 laggards from 22 ranked themes', () => {
  const ranked22 = Array.from({ length: 22 }, (_, i) => ({ sector: `SEC_${i + 1}`, rank: i + 1 }))
  const picked = resolveDefaultSelectedSectors(ranked22, 5, 3)
  assert.deepEqual(picked, [
    'SEC_1', 'SEC_2', 'SEC_3', 'SEC_4', 'SEC_5',
    'SEC_20', 'SEC_21', 'SEC_22',
  ])

  const shortList = Array.from({ length: 6 }, (_, i) => ({ sector: `S_${i + 1}`, rank: i + 1 }))
  assert.deepEqual(resolveDefaultSelectedSectors(shortList, 5, 3), ['S_1', 'S_2', 'S_3', 'S_4', 'S_5', 'S_6'])
})

test('computeSectorRsAxisBounds prevents a single -50.8% outlier from squashing 21 normal sectors', () => {
  const normalRates = [6.2, 6.1, 3.7, 2.4, 1.7, 0.1, -0.1, -0.6, -0.8, -1.3, -1.4, -2.0, -2.7, -2.8, -3.2, -4.0, -4.6, -4.7, -4.9, -5.5, -6.0]
  const series = [
    ...normalRates.map((r, i) => ({
      sector: `THEME_${i + 1}`,
      label: `Ngành ${i + 1}`,
      latestRs: r,
      rsSeries: [0, r * 0.5, r],
    })),
    {
      sector: 'PHARMA',
      label: 'Y tế & Dược phẩm',
      latestRs: -50.8,
      rsSeries: [0, -20.0, -50.8],
    },
  ]

  const robust = computeSectorRsAxisBounds(series, true)
  assert.equal(robust.clampedOutliers.length, 1)
  assert.equal(robust.clampedOutliers[0].sector, 'PHARMA')
  // Core [-6.0, +6.2] must get healthy resolution instead of minVal = -56
  assert.ok(robust.minVal > -16, `Expected robust minVal > -16, got ${robust.minVal}`)
  assert.ok(robust.maxVal < 16, `Expected robust maxVal < 16, got ${robust.maxVal}`)

  // Full-range mode (allowOutlierClamp = false) includes full -50.8%
  const full = computeSectorRsAxisBounds(series, false)
  assert.equal(full.clampedOutliers.length, 0)
  assert.ok(full.minVal <= -50.8)
})

test('computeEndpointLabelLayout separates colliding right-edge labels while staying within vertical bounds', () => {
  const placed = computeEndpointLabelLayout(
    [
      { sector: 'THEP', y: 200 },
      { sector: 'HOA_CHAT', y: 201 },
      { sector: 'THUY_SAN', y: 202 },
    ],
    20,
    460,
    14,
  )
  assert.equal(placed.length, 3)
  assert.ok(placed[1].labelY - placed[0].labelY >= 13.9)
  assert.ok(placed[2].labelY - placed[1].labelY >= 13.9)
  assert.ok(placed[0].labelY >= 20)
  assert.ok(placed[2].labelY <= 460)
})
