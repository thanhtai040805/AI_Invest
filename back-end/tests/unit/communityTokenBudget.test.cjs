const test = require('node:test');
const assert = require('node:assert/strict');

const { CommunityTokenBudget } = require('../../dist/modules/community/ai/tokenBudget');

function makeMemoryStore() {
  const data = new Map();
  return {
    data,
    async get(key) {
      return data.has(key) ? String(data.get(key)) : null;
    },
    async incrBy(key, amount) {
      const next = (data.get(key) ?? 0) + amount;
      data.set(key, next);
      return next;
    },
  };
}

test('L1: CommunityTokenBudget enforces per-purpose cap and total cap with zero silent bypass', async () => {
  const store = makeMemoryStore();
  const budget = new CommunityTokenBudget({
    store,
    caps: { triage: 10_000, ai_post: 8_000, total: 15_000 },
    nowFn: () => new Date('2026-12-09T06:00:00Z'),
  });

  // Under triage cap (6k <= 10k)
  assert.equal(await budget.reserve('triage', 6_000), true);
  await budget.commit('triage', 4_500, 1_500);

  // Would exceed triage cap (6k + 5k > 10k)
  assert.equal(await budget.reserve('triage', 5_000), false);

  // ai_post still has room (6k total + 7k = 13k <= 15k)
  assert.equal(await budget.reserve('ai_post', 7_000), true);
  await budget.commit('ai_post', 5_000, 2_000);

  // Would exceed total cap (13k + 3k = 16k > 15k) even though triage < 10k
  assert.equal(await budget.reserve('triage', 3_000), false);

  const snap = await budget.getSnapshot('2026-12-09');
  assert.equal(snap.used.triage, 6_000);
  assert.equal(snap.used.ai_post, 7_000);
  assert.equal(snap.used.total, 13_000);
});
