const test = require('node:test');
const assert = require('node:assert/strict');

const {
  moderateMemberPost,
  computePostDuplicateHash,
  isPureAnalysisRequest,
} = require('../../dist/modules/community/memberModeration');
const { computePostHotScore } = require('../../dist/modules/community/communityStream.service');

test('moderateMemberPost: allows clean fundamental thesis as PUBLISHED', () => {
  const res = moderateMemberPost(
    '$TCB đang giao dịch ở P/E 8,3x trong khi ROE đạt 15,2% và tăng trưởng tín dụng quý 3 vẫn duy trì tốt. Điểm cần theo dõi là biên NIM liệu có chịu áp lực từ chi phí huy động cuối năm hay không?',
  );
  assert.equal(res.status, 'PUBLISHED');
  assert.deepEqual(res.flags, []);
});

test('moderateMemberPost: holds telegram/zalo group invite spam as HELD', () => {
  const res = moderateMemberPost(
    'Anh em vào room zalo VIP nhận 3 mã siêu cổ x3 tài khoản ngay tuần này t.me/vipstock99',
  );
  assert.equal(res.status, 'HELD');
  assert.ok(res.flags.includes('EXTERNAL_INVITE_LINK'));
  assert.ok(res.flags.includes('GUARANTEED_RETURN'));
});

test('moderateMemberPost: holds pump-keo, room VIP, and phone solicitation as HELD', () => {
  const res = moderateMemberPost('Kèo thơm phím hàng room VIP inbox zalo 0912345678 cam kết lãi x2 tài khoản');
  assert.equal(res.status, 'HELD');
  assert.ok(res.flags.includes('PUMP_KEO'));
  assert.ok(res.flags.includes('ROOM_VIP'));
  assert.ok(res.flags.includes('GUARANTEED_RETURN'));
  assert.ok(res.flags.includes('PHONE_SOLICITATION'));
});

test('moderateMemberPost: catches Vietnamese diacritic pump phrases (đội lái, kèo nội bộ)', () => {
  const res1 = moderateMemberPost('Nghe nói đội lái chuẩn bị kéo mạnh $TCB trong tuần này.');
  assert.equal(res1.status, 'HELD');
  assert.ok(res1.flags.includes('PUMP_KEO'));

  const res2 = moderateMemberPost('Chia sẻ kèo nội bộ siêu chuẩn cho anh em theo dõi.');
  assert.equal(res2.status, 'HELD');
  assert.ok(res2.flags.includes('PUMP_KEO'));
});

test('computePostDuplicateHash: normalizes whitespace and casing identically per user', () => {
  const h1 = computePostDuplicateHash('user-1', '  $HPG   P/E 12x rất đáng chú ý  ');
  const h2 = computePostDuplicateHash('user-1', '$hpg p/e 12x rất đáng chú ý');
  const h3 = computePostDuplicateHash('user-2', '$hpg p/e 12x rất đáng chú ý');
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
});

test('isPureAnalysisRequest: blocks pure prompt requests with 0 claims, allows theses with claims', () => {
  assert.equal(isPureAnalysisRequest('Phân tích giúp mình $HPG dài hạn với ạ', []), true);
  assert.equal(isPureAnalysisRequest('Đánh giá mã $TCB có nên mua không?', []), true);
  assert.equal(
    isPureAnalysisRequest('Phân tích giúp mình $HPG với P/E 12x', [
      { ticker: 'HPG', metric: 'PE', value: 12, unit: 'x', period: null, quote: 'P/E 12x' },
    ]),
    false,
  );
});

test('computePostHotScore: boosts active debate, counter-theses, quality depth, and pinned session brief', () => {
  const quiet = computePostHotScore({
    commentsCount: 0,
    counterCount: 0,
    votesCount: 0,
    likesCount: 0,
    ageHours: 4,
    contentLength: 30,
    hasTicker: false,
    hasStance: false,
    isCounter: false,
    isAiPost: false,
    isPinnedSessionBrief: false,
  });
  const activeDebate = computePostHotScore({
    commentsCount: 6,
    counterCount: 2,
    votesCount: 10,
    likesCount: 4,
    ageHours: 4,
    contentLength: 350,
    hasTicker: true,
    hasStance: true,
    isCounter: true,
    isAiPost: false,
    isPinnedSessionBrief: false,
  });
  const pinnedBrief = computePostHotScore({
    commentsCount: 1,
    counterCount: 0,
    votesCount: 3,
    likesCount: 1,
    ageHours: 1,
    contentLength: 500,
    hasTicker: true,
    hasStance: false,
    isCounter: false,
    isAiPost: true,
    isPinnedSessionBrief: true,
  });
  assert.ok(activeDebate > quiet * 10);
  assert.ok(pinnedBrief > quiet * 5);
});
