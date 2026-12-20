const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const {
  BUILTIN_SCREENER_PRESETS,
  applyLiveQuoteToScreenerRow,
  filterAndSortScreenerRows,
  getScreenerUniverse,
  mapScreenerUniverseRow,
  screenStocksDirect,
} = require('../../dist/modules/screener/screener.service');
const screenerRoutes = require('../../dist/modules/screener/screener.routes').default;
const prisma = require('../../dist/config/database').default;
const { redisService } = require('../../dist/services/redis.service');

test('mapScreenerUniverseRow normalizes VND prices, marketCap, ROE, and preserves nulls without fake defaults', () => {
  const row = mapScreenerUniverseRow({
    symbol: 'fpt',
    name: 'CTCP FPT',
    exchange: 'HOSE',
    sector: 'TECHNOLOGY',
    industry: 'Software',
    shares_outstanding: 1_460_000_000,
    latest_close_unadj: 132.5,
    prev_close: 130.0,
    latest_volume: 3_250_000,
    pe: 22.456,
    pb: 5.123,
    roe: 0.274, // decimal stored in DB -> must become 27.4%
    de: null,
    rsi: 58.34,
  });

  assert.equal(row.symbol, 'FPT');
  assert.equal(row.price, 132_500);
  assert.equal(row.ref, 130_000);
  assert.equal(row.changePercent, 1.92);
  assert.equal(row.volume, 3_250_000);
  assert.equal(row.marketCap, Math.round(1_460_000_000 * 132_500));
  assert.equal(row.pe, 22.46);
  assert.equal(row.pb, 5.12);
  assert.equal(row.roe, 27.4);
  assert.equal(row.de, null);
  assert.equal(row.rsi, 58.3);

  // Missing fundamentals stay null (never fake pe=15 / roe=18 defaults)
  const sparse = mapScreenerUniverseRow({
    symbol: 'VCB',
    name: 'Vietcombank',
    exchange: 'HOSE',
    latest_close_unadj: 92_000,
    prev_close: 91_000,
    latest_volume: 1_100_000,
    pe: null,
    pb: 3.1,
    roe: 19.2, // already in percent (> 1)
    de: null,
    rsi: null,
  });
  assert.equal(sparse.price, 92_000);
  assert.equal(sparse.pe, null);
  assert.equal(sparse.roe, 19.2);
  assert.equal(sparse.de, null);
  assert.equal(sparse.rsi, null);

  // Corrupted year-leak pe=2025 is rejected and 1-quarter bank ROE is reconciled with P/B ÷ P/E
  const corruptedYearPe = mapScreenerUniverseRow({
    symbol: 'BID',
    name: 'BIDV',
    exchange: 'HOSE',
    latest_close_unadj: 24_850,
    prev_close: 24_900,
    latest_volume: 2_000_000,
    pe: 2025,
    pb: 1.55,
    roe: 0.0417,
  });
  assert.equal(corruptedYearPe.pe, null);
  assert.equal(corruptedYearPe.pb, 1.55);

  const bankQuarterlyRoe = mapScreenerUniverseRow({
    symbol: 'VCB',
    name: 'Vietcombank',
    exchange: 'HOSE',
    latest_close_unadj: 49_200,
    prev_close: 49_500,
    latest_volume: 2_189_300,
    pe: 12.48,
    pb: 2.09,
    roe: 0.0055, // corrupted 0.55% single-quarter snapshot -> implied TTM ROE = 2.09/12.48 = 16.75%
  });
  assert.equal(bankQuarterlyRoe.pe, 12.48);
  assert.equal(bankQuarterlyRoe.pb, 2.09);
  assert.equal(bankQuarterlyRoe.roe, 16.75);
});

test('applyLiveQuoteToScreenerRow updates live price/change/marketCap and preserves EOD volume when tick volume is 0', () => {
  const base = mapScreenerUniverseRow({
    symbol: 'HPG',
    name: 'Hoa Phat',
    exchange: 'HOSE',
    shares_outstanding: 6_000_000_000,
    latest_close_unadj: 27.0,
    prev_close: 26.5,
    latest_volume: 18_500_000,
    pe: 14.2,
    pb: 1.5,
    roe: 11.4,
    de: 0.72,
    rsi: 49.5,
  });

  const live = applyLiveQuoteToScreenerRow(base, {
    price: 27.5,
    changePercent: 3.77,
    volume: 24_000_000,
  });
  assert.equal(live.price, 27_500);
  assert.equal(live.changePercent, 3.77);
  assert.equal(live.volume, 24_000_000);
  assert.equal(live.marketCap, 6_000_000_000 * 27_500);

  // Pre-market zero-volume tick must not erase EOD volume
  const premarket = applyLiveQuoteToScreenerRow(base, {
    price: 27_000,
    changePercent: 0,
    volume: 0,
  });
  assert.equal(premarket.volume, 18_500_000);

  // Invalid quote is ignored cleanly
  assert.deepEqual(applyLiveQuoteToScreenerRow(base, { price: 0 }), base);
});

test('filterAndSortScreenerRows enforces bounds, rejects null only on filtered fields, and sorts nulls last', () => {
  const rows = [
    mapScreenerUniverseRow({ symbol: 'AAA', exchange: 'HOSE', latest_close_unadj: 10, prev_close: 10, latest_volume: 500_000, pe: 8, pb: 1.1, roe: 16, de: 0.4, rsi: 45 }),
    mapScreenerUniverseRow({ symbol: 'BBB', exchange: 'HOSE', latest_close_unadj: 20, prev_close: 19, latest_volume: 800_000, pe: null, pb: 1.8, roe: 21, de: null, rsi: 62 }),
    mapScreenerUniverseRow({ symbol: 'CCC', exchange: 'HOSE', latest_close_unadj: 30, prev_close: 31, latest_volume: 50_000, pe: 12, pb: 2.0, roe: 18, de: 0.3, rsi: 30 }),
  ];

  // Filter without PE allows BBB (pe=null)
  const byRoe = filterAndSortScreenerRows(rows, { roeMin: 15, volumeMin: 100_000, sort: 'pe', sortDir: 'asc' });
  assert.deepEqual(byRoe.stocks.map((s) => s.symbol), ['AAA', 'BBB']);
  assert.equal(byRoe.total, 2);

  // Filter WITH peMax excludes BBB (pe=null)
  const byPe = filterAndSortScreenerRows(rows, { peMax: 15, volumeMin: 100_000 });
  assert.deepEqual(byPe.stocks.map((s) => s.symbol), ['AAA']);
});

test('getScreenerUniverse & screenStocksDirect fuse DB LATERAL rows with Redis MGET live quotes', async () => {
  const mockDbRows = [
    {
      symbol: 'FPT',
      name: 'CTCP FPT',
      exchange: 'HOSE',
      sector: 'TECHNOLOGY',
      industry: 'IT',
      shares_outstanding: 1_000_000_000,
      latest_close_unadj: 130.0,
      prev_close: 128.0,
      latest_volume: 2_000_000,
      as_of: new Date('2026-12-12'),
      pe: 20,
      pb: 4.5,
      roe: 0.25,
      de: 0.5,
      rsi: 55.2,
    },
    {
      symbol: 'MBB',
      name: 'MB Bank',
      exchange: 'HOSE',
      sector: 'BANKS',
      industry: 'Banks',
      shares_outstanding: 5_000_000_000,
      latest_close_unadj: 24.0,
      prev_close: 23.5,
      latest_volume: 15_000_000,
      as_of: new Date('2026-12-13'),
      pe: 7.2,
      pb: 1.2,
      roe: 22.1,
      de: null,
      rsi: 48.0,
    },
  ];

  const universe = await getScreenerUniverse('HOSE', {
    queryRows: async () => mockDbRows,
    getQuotes: async () => [{ price: 133_000, changePercent: 3.91, volume: 3_500_000 }, null],
  });

  assert.equal(universe.total, 2);
  assert.equal(universe.asOf, '2026-12-13');
  assert.equal(universe.source, 'postgres-lateral');
  assert.equal(universe.quoteSource, 'redis-dnse-live');
  assert.equal(universe.liveQuoteCount, 1);
  assert.equal(universe.stocks[0].price, 133_000);
  assert.equal(universe.stocks[0].changePercent, 3.91);
  assert.equal(universe.stocks[1].price, 24_000);

  const filtered = await screenStocksDirect(
    { peMax: 15, roeMin: 15, sort: 'roe', sortDir: 'desc' },
    {
      queryRows: async () => mockDbRows,
      getQuotes: async () => [null, null],
    },
  );
  assert.equal(filtered.total, 1);
  assert.equal(filtered.stocks[0].symbol, 'MBB');
  assert.equal(filtered.quoteSource, 'postgres-eod');
});

test('Express screener router serves /presets/builtin, /universe, and /filter over HTTP without ai-engine hop', async () => {
  const originalQueryRaw = prisma.$queryRaw;
  const originalGetCacheMany = redisService.getCacheMany;
  prisma.$queryRaw = async () => [
    {
      symbol: 'ACB',
      name: 'Asia Commercial Bank',
      exchange: 'HOSE',
      sector: 'BANKS',
      industry: 'Banks',
      shares_outstanding: 4_400_000_000,
      latest_close_unadj: 25.5,
      prev_close: 25.0,
      latest_volume: 9_000_000,
      as_of: new Date('2026-12-13'),
      pe: 6.8,
      pb: 1.4,
      roe: 21.5,
      de: null,
      rsi: 51.0,
    },
  ];
  redisService.getCacheMany = async () => [null];

  const app = express();
  app.use(express.json());
  app.use('/api/v1/screener', screenerRoutes);
  app.use((err, _req, res, _next) => {
    res.status(err?.name === 'ZodError' ? 400 : 500).json({ error: err?.message || 'err' });
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const presetsRes = await fetch(`http://127.0.0.1:${port}/api/v1/screener/presets/builtin`);
    assert.equal(presetsRes.status, 200);
    const presetsBody = await presetsRes.json();
    assert.equal(presetsBody.length, BUILTIN_SCREENER_PRESETS.length);

    const universeRes = await fetch(`http://127.0.0.1:${port}/api/v1/screener/universe`);
    assert.equal(universeRes.status, 200);
    const universeBody = await universeRes.json();
    assert.equal(universeBody.total, 1);
    assert.equal(universeBody.stocks[0].symbol, 'ACB');
    assert.equal(universeBody.source, 'postgres-lateral');

    const filterRes = await fetch(`http://127.0.0.1:${port}/api/v1/screener/filter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ peMax: 10, roeMin: 15 }),
    });
    assert.equal(filterRes.status, 200);
    const filterBody = await filterRes.json();
    assert.equal(filterBody.total, 1);
    assert.equal(filterBody.stocks[0].symbol, 'ACB');

    // Adversarial payload rejected with 400
    const badRes = await fetch(`http://127.0.0.1:${port}/api/v1/screener/filter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ peMax: 'not-a-number' }),
    });
    assert.equal(badRes.status, 400);
  } finally {
    prisma.$queryRaw = originalQueryRaw;
    redisService.getCacheMany = originalGetCacheMany;
    await new Promise((resolve) => server.close(resolve));
  }
});
