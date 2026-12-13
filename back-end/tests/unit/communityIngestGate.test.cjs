const test = require('node:test');
const assert = require('node:assert/strict');

const { classifyIngest } = require('../../dist/modules/community/ingestGate');

// All 25 real titles observed in local DB on 2026-12-09 with fixed expected outcomes
const REAL_TITLES_DEC_09 = [
  ['18 tỷ USD kiều hối về Việt Nam, tiền gửi ngân hàng hay đầu tư gì?', 'CANDIDATE', false],
  ['VietinBank ghi dấu ấn với cú hat-trick giải thưởng uy tín tại VLCA 2026 và AF9', 'WIRE', false],
  ['Một thế lực vừa tung trăm tỷ mua cổ phiếu Việt Nam trong phiên tăng mạnh', 'CANDIDATE', false],
  ['TCB: Báo cáo kết quả giao dịch cổ phiếu của người có liên quan đến người nội bộ Đặng Ngọc Cảnh', 'WIRE', true],
  ['TTF: Thông báo hủy ngày ĐKCC để thực hiện quyền tham dự ĐHĐCĐ bất thường năm 2026', 'WIRE', false],
  ['NO1: Đơn từ nhiệm Thành viên HĐQT - ông Phạm Đình Thoan', 'WIRE', false],
  ['CKG: Báo cáo kết quả giao dịch cổ phiếu của người có liên quan đến người nội bộ Trần Quang Vũ', 'WIRE', true],
  ['TBD: Thay đổi giấy đăng ký kinh doanh', 'WIRE', false],
  ['KAI: Báo cáo kết quả phân phối chứng quyền có bảo đảm/Report on the result of covered warrant distribution', 'SKIP', false],
  ['NAF: Nghị quyết HĐQT số 10 ngày 08/12/2026', 'WIRE', false],
  ['OPC: CBTT ngày ĐKCC lấy ý kiến cổ đông bằng văn bản', 'WIRE', false],
  ['CVNM2601: Quyết định hủy niêm yết chứng quyền có bảo đảm', 'SKIP', false],
  ['OPC: Nghị quyết HĐQT về việc sửa đổi, bổ sung ngành nghề kinh doanh và lấy ý kiến cổ đông bằng văn bản', 'WIRE', false],
  ['CVIB2601: Quyết định hủy niêm yết chứng quyền có bảo đảm', 'SKIP', false],
  ['BAF: Thông báo ngày ĐKCC thực hiện quyền thanh toán lãi trái phiếu', 'WIRE', false],
  ['CMSN2601: Quyết định hủy niêm yết chứng quyền có bảo đảm', 'SKIP', false],
  ['CVHM2604: Quyết định hủy niêm yết chứng quyền có bảo đảm', 'SKIP', false],
  ['CMBB2605: Quyết định hủy niêm yết chứng quyền có bảo đảm', 'SKIP', false],
  ['SD9: Công ty cổ phần HIPT - người có liên quan đến Ủy viên HĐQT - đăng ký mua 500.000 CP', 'WIRE', true],
  ['CCI: Nghị quyết HĐQT về việc tạm ứng cổ tức đợt 1 năm 2026', 'CANDIDATE', false],
  ['CACB2604: Quyết định hủy niêm yết chứng quyền có bảo đảm', 'SKIP', false],
  ['CHPG2605: Quyết định hủy niêm yết chứng quyền có bảo đảm', 'SKIP', false],
  ['CFPT2604: Quyết định hủy niêm yết chứng quyền có bảo đảm', 'SKIP', false],
  ['CLW: Nghị quyết số 75 ngày 09/12/2026', 'WIRE', false],
  ['CLW: Quyết định số 76 ngày 09/12/2026', 'WIRE', false],
];

test('L1: ingestGate classifies all 25 real titles from Dec 09 with exact tier & insider flags', () => {
  for (const [title, expectedTier, expectedInsider] of REAL_TITLES_DEC_09) {
    const decision = classifyIngest(title);
    assert.equal(
      decision.tier,
      expectedTier,
      `Expected tier=${expectedTier} for "${title}", got ${decision.tier} (${decision.reason})`,
    );
    assert.equal(
      decision.insiderEvent,
      expectedInsider,
      `Expected insiderEvent=${expectedInsider} for "${title}"`,
    );
  }
});

test('L1: ingestGate promotes CEO/Chairman changes, M&A, and dividend filings while routing bond/admin/clickbait to WIRE', () => {
  assert.equal(classifyIngest('FPT: Nghị quyết HĐQT bổ nhiệm Tổng Giám đốc mới').tier, 'CANDIDATE');
  assert.equal(classifyIngest('MWG: Thông báo ngày ĐKCC nhận cổ tức tiền mặt 15%').tier, 'CANDIDATE');
  assert.equal(classifyIngest('MWG: Thông báo ngày ĐKCC nhận cổ tức tiền mặt 15%').dividendEvent, true);
  assert.equal(classifyIngest('HPG công bố kết quả kinh doanh quý 4 tăng trưởng 42%').tier, 'CANDIDATE');
  assert.equal(classifyIngest('Cổ đông Nhật Bản chuẩn bị chi hơn 1.300 tỷ đồng để nắm quyền chi phối Thiên Long').tier, 'CANDIDATE');
  assert.equal(classifyIngest('SJG: Nghị quyết HĐQT về việc điều chỉnh kế hoạch sản xuất kinh doanh năm 2026').tier, 'CANDIDATE');

  // Real local corpus administrative & clickbait patterns discovered in Layer 4 audit
  assert.equal(classifyIngest('BID126022: Công bố thông tin Giao dịch với bên có liên quan BIC - Công ty con của BIDV').tier, 'WIRE');
  assert.equal(classifyIngest('MSN123009: Thay đổi nhân sự').tier, 'WIRE');
  assert.equal(classifyIngest('AMV: Nghị quyết Hội đồng quản trị').tier, 'WIRE');
  assert.equal(classifyIngest('ECO: Giấy chứng nhận đăng ký doanh nghiệp thay đổi lần thứ 14').tier, 'WIRE');
  assert.equal(classifyIngest('VDS: Thông báo giấy xác nhận thay đổi nội dung ĐKDN').tier, 'WIRE');
  assert.equal(classifyIngest('VC7: Thay đổi nhân sự').tier, 'WIRE');
  assert.equal(classifyIngest('Ngày 9/12, gửi dưới 100 triệu đồng kỳ hạn 36 tháng tại MB, VPBank nhận được bao nhiêu tiền lãi?').tier, 'WIRE');
  assert.equal(classifyIngest('Chứng khoán Stanley Brothers muốn đổi tên').tier, 'WIRE');
  assert.equal(classifyIngest('Con gái 22 tuổi của Chủ tịch Samsung chính thức đầu quân cho Google, vị trí Chuyên gia Khoa học dữ liệu').tier, 'SKIP');
  assert.equal(classifyIngest('Ái nữ 18 tuổi của tỷ phú lên đường du học Mỹ với học bổng toàn phần').tier, 'SKIP');

  assert.equal(classifyIngest('Kết quả Ngoại hạng Anh hôm nay').tier, 'SKIP');
  assert.equal(classifyIngest('').tier, 'SKIP');
});
