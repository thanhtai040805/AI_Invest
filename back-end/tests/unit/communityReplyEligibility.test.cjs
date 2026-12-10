const test = require('node:test');
const assert = require('node:assert/strict');

const {
  checkReplyEligibility,
  computeReplyDelayMs,
} = require('../../dist/modules/community/aiReply.service');

const BASE_CTX = {
  status: 'PUBLISHED',
  allowAiReply: true,
  authorIsBot: false,
  humanCommentsCount: 0,
  contentLength: 180,
  validSymbolsCount: 1,
  authorAccountAgeHours: 72,
  authorRepliesToday: 0,
  globalRepliesToday: 5,
  now: new Date('2026-12-09T03:00:00Z'), // 10:00 ICT
};

test('checkReplyEligibility: passes when all 10 criteria are satisfied', () => {
  const res = checkReplyEligibility(BASE_CTX);
  assert.equal(res.eligible, true);
  assert.equal(res.reason, 'ELIGIBLE');
});

test('checkReplyEligibility: blocks every single disqualified condition explicitly', () => {
  const cases = [
    [{ status: 'HELD' }, 'POST_NOT_PUBLISHED'],
    [{ allowAiReply: false }, 'AUTHOR_DISABLED_AI_REPLY'],
    [{ authorIsBot: true }, 'BOT_AUTHOR'],
    [{ humanCommentsCount: 1 }, 'HUMAN_ALREADY_REPLIED'],
    [{ contentLength: 90 }, 'POST_TOO_SHORT'],
    [{ validSymbolsCount: 0 }, 'NO_VALID_SYMBOL'],
    [{ authorAccountAgeHours: 12 }, 'AUTHOR_ACCOUNT_TOO_NEW'],
    [{ authorRepliesToday: 1 }, 'AUTHOR_DAILY_CAP'],
    [{ globalRepliesToday: 20 }, 'GLOBAL_DAILY_CAP'],
    [{ now: new Date('2026-12-09T16:00:00Z') }, 'QUIET_HOURS_ICT'], // 23:00 ICT
    [{ now: new Date('2026-12-09T23:30:00Z') }, 'QUIET_HOURS_ICT'], // 06:30 ICT
  ];
  for (const [override, expectedReason] of cases) {
    const res = checkReplyEligibility({ ...BASE_CTX, ...override });
    assert.equal(res.eligible, false, `Expected ineligible for ${expectedReason}`);
    assert.equal(res.reason, expectedReason);
  }
});

test('computeReplyDelayMs: returns exact 30 minutes during daytime ICT', () => {
  // 10:00 ICT -> 10:30 ICT
  const delay = computeReplyDelayMs(new Date('2026-12-09T03:00:00Z'));
  assert.equal(delay, 30 * 60 * 1000);
});

test('computeReplyDelayMs: defers overnight posts cleanly to 07:30 ICT next morning', () => {
  // 21:45 ICT (14:45 UTC) + 30m = 22:15 ICT (quiet hours) -> defer to 07:30 ICT next day (+9h15m after 22:15 = 9h45m total)
  const postTime = new Date('2026-12-09T14:45:00Z');
  const delay = computeReplyDelayMs(postTime);
  const fireAt = new Date(postTime.getTime() + delay);
  // 07:30 ICT = 00:30 UTC on 2026-12-10
  assert.equal(fireAt.toISOString(), '2026-12-10T00:30:00.000Z');
});

test('computeReplyDelayMs: defers early-morning 02:15 ICT post to 07:30 ICT same morning', () => {
  // 02:15 ICT = 19:15 UTC previous day -> 07:30 ICT = 00:30 UTC
  const postTime = new Date('2026-12-09T19:15:00Z');
  const delay = computeReplyDelayMs(postTime);
  const fireAt = new Date(postTime.getTime() + delay);
  assert.equal(fireAt.toISOString(), '2026-12-10T00:30:00.000Z');
});
