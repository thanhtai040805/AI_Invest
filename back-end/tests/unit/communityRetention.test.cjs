const test = require('node:test');
const assert = require('node:assert/strict');

const {
  selectDocRetentionActions,
  compactOldAiPostMetadata,
} = require('../../dist/modules/community/retention.service');

test('L1: selectDocRetentionActions enforces R1/R2/R3 while strictly protecting referenced docs', () => {
  const nowMs = Date.parse('2026-12-09T12:00:00Z');
  const daysAgo = (d) => new Date(nowMs - d * 24 * 60 * 60 * 1000);

  const docs = [
    // R1: unreferenced covered warrant -> DELETE
    { id: 1, title: 'CVNM2601: Quyết định hủy niêm yết chứng quyền có bảo đảm', communityTier: null, publishedDate: daysAgo(2), hasBody: true, bodyBytes: 1200 },
    // R1 protected -> NEVER deleted
    { id: 2, title: 'CHPG2605: Quyết định hủy niêm yết chứng quyền có bảo đảm', communityTier: null, publishedDate: daysAgo(2), hasBody: true, bodyBytes: 1200 },
    // R2: WIRE older than 180d -> DELETE
    { id: 3, title: 'TBD: Thay đổi giấy đăng ký kinh doanh', communityTier: 'WIRE', publishedDate: daysAgo(200), hasBody: false, bodyBytes: 0 },
    // WIRE younger than 180d -> kept (no body to strip)
    { id: 4, title: 'CLW: Nghị quyết số 75 ngày 09/12/2026', communityTier: 'WIRE', publishedDate: daysAgo(45), hasBody: false, bodyBytes: 0 },
    // R3: CANDIDATE older than 30d with body -> strip body only, keep row
    { id: 5, title: 'FPT ký hợp đồng chuyển đổi số lớn', communityTier: 'CANDIDATE', publishedDate: daysAgo(45), hasBody: true, bodyBytes: 4200 },
    // Referenced CANDIDATE older than 30d -> NEVER strip body
    { id: 6, title: 'TCB công bố lợi nhuận vượt kế hoạch', communityTier: 'CANDIDATE', publishedDate: daysAgo(60), hasBody: true, bodyBytes: 3800 },
    // Fresh CANDIDATE < 30d -> untouched
    { id: 7, title: 'HPG khởi công dự án mới', communityTier: 'CANDIDATE', publishedDate: daysAgo(5), hasBody: true, bodyBytes: 3000 },
  ];

  const protectedIds = new Set([2, 6]);
  const plan = selectDocRetentionActions(docs, protectedIds, nowMs);

  assert.deepEqual(plan.r1DeleteIds, [1]);
  assert.deepEqual(plan.r2DeleteIds, [3]);
  assert.deepEqual(plan.r3StripBodyIds, [5]);
  assert.ok(plan.estimatedBytesReclaimed >= 4200 + 1200);
});

test('L1: compactOldAiPostMetadata removes heavy factsPacket while preserving factsHash & factsUsed', () => {
  const orig = {
    factsHash: 'abc12345',
    factsUsed: ['F1', 'F2'],
    factsPacket: [{ id: 'F1', label: 'P/E', displayValue: '8,3x' }],
    format: 'BCTC_QUICK_READ',
  };
  const { changed, compacted } = compactOldAiPostMetadata(orig);
  assert.equal(changed, true);
  assert.equal('factsPacket' in compacted, false);
  assert.equal(compacted.factsHash, 'abc12345');
  assert.deepEqual(compacted.factsUsed, ['F1', 'F2']);

  // Idempotent on already-compacted metadata
  const second = compactOldAiPostMetadata(compacted);
  assert.equal(second.changed, false);
});
