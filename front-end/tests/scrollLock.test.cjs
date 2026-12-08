const test = require('node:test');
const assert = require('node:assert/strict');
const { acquireBodyScrollLock, resetBodyScrollLockForTest } = require('../src/lib/scroll-lock.ts');

test('nested child-then-parent scroll locks restore original body overflow on close (no permanent hidden leak)', () => {
  const body = { style: { overflow: '' } };
  resetBodyScrollLockForTest();

  // Exact React 18/19 sequence that previously froze all pages:
  // 1. Child StockDetailModal mounts & locks first
  const releaseChild = acquireBodyScrollLock(body);
  assert.equal(body.style.overflow, 'hidden');

  // 2. Parent Shell effect runs second while body.style.overflow is already 'hidden'
  const releaseParent = acquireBodyScrollLock(body);
  assert.equal(body.style.overflow, 'hidden');

  // 3. On modal close: child unmounts first, then parent effect cleans up second
  releaseChild();
  assert.equal(body.style.overflow, 'hidden'); // parent still holds lock momentarily
  releaseParent();
  assert.equal(body.style.overflow, ''); // MUST restore '' and never stay stuck on 'hidden'!

  // Calling release idempotently a second time is a safe no-op
  releaseChild();
  releaseParent();
  assert.equal(body.style.overflow, '');
});

test('preserves non-hidden pre-existing inline overflow and recovers cleanly even if external code mutated style', () => {
  const body = { style: { overflow: 'clip' } };
  resetBodyScrollLockForTest();

  const r1 = acquireBodyScrollLock(body);
  assert.equal(body.style.overflow, 'hidden');
  r1();
  assert.equal(body.style.overflow, 'clip');

  // Guard: even if body already had stale 'hidden' when lock count was 0, releasing clears 'hidden' to ''
  body.style.overflow = 'hidden';
  const r2 = acquireBodyScrollLock(body);
  r2();
  assert.equal(body.style.overflow, '');
});
