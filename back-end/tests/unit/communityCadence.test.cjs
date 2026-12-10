const test = require('node:test');
const assert = require('node:assert/strict');

const { evaluateCadence, isVnTradingDay } = require('../../dist/modules/community/cadence');

test('L1: evaluateCadence enforces quiet hours (22:00-07:00 ICT), daily cap, and 90m spacing', () => {
  // 23:10 ICT on a Wednesday (UTC 16:10)
  const quiet = evaluateCadence({
    now: new Date('2026-12-09T16:10:00Z'),
    postsPublishedToday: 0,
    breakingPostsToday: 0,
    lastAiPostAt: null,
    topStoryScore: 0.95,
    topStoryMateriality: 'HIGH',
    topStoryAgeHours: 0.5,
  });
  assert.equal(quiet.allow, false);
  assert.equal(quiet.reason, 'QUIET_HOURS_ICT');

  // Daily cap = 5
  const capped = evaluateCadence({
    now: new Date('2026-12-09T08:20:00Z'), // 15:20 ICT
    postsPublishedToday: 5,
    breakingPostsToday: 0,
    lastAiPostAt: new Date('2026-12-09T05:00:00Z'),
    topStoryScore: 0.9,
    topStoryMateriality: 'HIGH',
    topStoryAgeHours: 1,
  });
  assert.equal(capped.allow, false);
  assert.equal(capped.reason, 'DAILY_CAP_REACHED');

  // 90m spacing violation (only 40m since last post)
  const tooClose = evaluateCadence({
    now: new Date('2026-12-09T08:20:00Z'), // 15:20 ICT
    postsPublishedToday: 2,
    breakingPostsToday: 0,
    lastAiPostAt: new Date('2026-12-09T07:40:00Z'),
    topStoryScore: 0.9,
    topStoryMateriality: 'HIGH',
    topStoryAgeHours: 1,
  });
  assert.equal(tooClose.allow, false);
  assert.equal(tooClose.reason, 'MIN_SPACING_90M');
});

test('L1: evaluateCadence handles pre-open, conditional mid-session, breaking slot, and non-trading days', () => {
  // Saturday (2026-12-12 08:15 ICT = 01:15Z) -> not trading day, score 0.65 does NOT trigger session brief
  assert.equal(isVnTradingDay(new Date('2026-12-12T01:15:00Z')), false);
  const satQuiet = evaluateCadence({
    now: new Date('2026-12-12T01:15:00Z'),
    postsPublishedToday: 0,
    breakingPostsToday: 0,
    lastAiPostAt: null,
    topStoryScore: 0.65,
    topStoryMateriality: 'MEDIUM',
    topStoryAgeHours: 1,
  });
  assert.equal(satQuiet.allow, false);

  // Wednesday 08:15 ICT (01:15Z) -> PRE_OPEN triggers when score >= 0.55
  const preOpen = evaluateCadence({
    now: new Date('2026-12-09T01:15:00Z'),
    postsPublishedToday: 0,
    breakingPostsToday: 0,
    lastAiPostAt: null,
    topStoryScore: 0.6,
    topStoryMateriality: 'MEDIUM',
    topStoryAgeHours: 3,
  });
  assert.equal(preOpen.allow, true);
  assert.equal(preOpen.slot, 'PRE_OPEN');

  // Wednesday 11:40 ICT (04:40Z) -> MID_SESSION stays silent if score=0.60 and VNI calm
  const midQuiet = evaluateCadence({
    now: new Date('2026-12-09T04:40:00Z'),
    postsPublishedToday: 1,
    breakingPostsToday: 0,
    lastAiPostAt: new Date('2026-12-09T01:15:00Z'),
    topStoryScore: 0.6,
    topStoryMateriality: 'MEDIUM',
    topStoryAgeHours: 1,
    vniAbsChangePct: 0.3,
  });
  assert.equal(midQuiet.allow, false);
  assert.equal(midQuiet.reason, 'MID_SESSION_QUIET');

  // Wednesday 14:00 ICT (07:00Z) -> BREAKING triggers when score >= 0.80 & HIGH & fresh <= 6h
  const breaking = evaluateCadence({
    now: new Date('2026-12-09T07:00:00Z'),
    postsPublishedToday: 1,
    breakingPostsToday: 0,
    lastAiPostAt: new Date('2026-12-09T01:15:00Z'),
    topStoryScore: 0.85,
    topStoryMateriality: 'HIGH',
    topStoryAgeHours: 1.5,
  });
  assert.equal(breaking.allow, true);
  assert.equal(breaking.slot, 'BREAKING');

  // Second breaking same day blocked
  const breaking2 = evaluateCadence({
    now: new Date('2026-12-09T10:00:00Z'), // 17:00 ICT
    postsPublishedToday: 2,
    breakingPostsToday: 1,
    lastAiPostAt: new Date('2026-12-09T07:00:00Z'),
    topStoryScore: 0.9,
    topStoryMateriality: 'HIGH',
    topStoryAgeHours: 1,
  });
  assert.equal(breaking2.allow, false);
});
