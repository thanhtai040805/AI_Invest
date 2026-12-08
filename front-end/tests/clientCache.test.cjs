const test = require('node:test');
const assert = require('node:assert/strict');
const {
  clearAllClientCache,
  clientCached,
  deduplicatedInFlight,
  invalidateClientCache,
  peekClientCache,
  subscribeClientCache,
  withBypassClientCache,
  withSyncCacheObserver,
} = require('../src/lib/api/cache-store.ts');

test('clientCached hydrates synchronously via withSyncCacheObserver and deduplicates concurrent callers', async () => {
  clearAllClientCache();
  let calls = 0;
  const loader = () =>
    clientCached('portfolio:snapshot', 10_000, async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 10));
      return { nav: 105_000_000, version: calls };
    });

  const [r1, r2] = await Promise.all([loader(), loader()]);
  assert.equal(calls, 1);
  assert.deepEqual(r1, r2);
  assert.deepEqual(peekClientCache('portfolio:snapshot'), { nav: 105_000_000, version: 1 });

  let syncKey = null;
  let syncVal = null;
  withSyncCacheObserver(
    (key, val) => {
      syncKey = key;
      syncVal = val;
    },
    () => {
      void loader();
    }
  );
  assert.equal(syncKey, 'portfolio:snapshot');
  assert.deepEqual(syncVal, { nav: 105_000_000, version: 1 });
  assert.equal(calls, 1);
});

test('withBypassClientCache forces fresh network fetch and notifies subscribers while invalidateClientCache clears prefix', async () => {
  clearAllClientCache();
  let calls = 0;
  const load = () =>
    clientCached('portfolio:orders', 60_000, async () => {
      calls += 1;
      return { count: calls };
    });

  assert.deepEqual(await load(), { count: 1 });

  const seenUpdates = [];
  const unsub = subscribeClientCache('portfolio:orders', (val) => seenUpdates.push(val));

  const forced = await withBypassClientCache(() => load());
  assert.deepEqual(forced, { count: 2 });
  assert.equal(calls, 2);
  assert.deepEqual(seenUpdates, [{ count: 2 }]);

  unsub();
  invalidateClientCache('portfolio:');
  assert.equal(peekClientCache('portfolio:orders'), undefined);
});

test('deduplicatedInFlight coalesces parallel calls without retaining value after completion', async () => {
  let runs = 0;
  const fetchMe = () =>
    deduplicatedInFlight('auth:me', async () => {
      runs += 1;
      await new Promise((r) => setTimeout(r, 10));
      return { id: 'u1', seq: runs };
    });

  const [a, b] = await Promise.all([fetchMe(), fetchMe()]);
  assert.equal(runs, 1);
  assert.deepEqual(a, b);

  const c = await fetchMe();
  assert.equal(runs, 2);
  assert.equal(c.seq, 2);
});
