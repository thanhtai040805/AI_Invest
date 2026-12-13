import test from "node:test"
import assert from "node:assert/strict"

import {
  formatDecimalVi,
  formatEditorialTimeVi,
  isGenericPublisherLogo,
  prepareArticleParagraphs,
  scrubEditorialText,
} from "../src/app/(workspace)/community/_components/editorialUtils.ts"

test("scrubEditorialText strips CafeF portal nav boilerplate, repeated titles, and mid-word clips", () => {
  const title =
    "TCB: Báo cáo kết quả giao dịch cổ phiếu của người có liên quan đến người nội bộ Đặng Ngọc Cảnh"
  const raw = `${title} Bảng giá điện tử Danh mục đầu tư Watchlist Thoát Đổi mật khẩu MỚI NHẤT! Đặng Ngọc Cảnh báo cáo kết quả giao dịch cổ phiếu của người có liên quan đến người nội bộ Ngâ`

  const cleaned = scrubEditorialText(raw, title)
  assert.equal(
    cleaned,
    "Đặng Ngọc Cảnh báo cáo kết quả giao dịch cổ phiếu của người có liên quan đến người nội bộ…",
  )
})

test("scrubEditorialText strips CafeF Center Building site footer boilerplate completely", () => {
  const raw =
    "Địa chỉ: Tầng 21 Tòa nhà Center Building. Số 1 Nguyễn Huy Tưởng, Thanh Xuân, Hà Nội. Chịu trách nhiệm nội dung: Ông Nguyễn Thế Tân © Copyright 2007 -"
  assert.equal(scrubEditorialText(raw, "TBD: Thay đổi giấy đăng ký kinh doanh"), "")
})

test("scrubEditorialText strips inline CafeF author/date byline and duplicate lead sentence", () => {
  const title = "Một thế lực vừa tung trăm tỷ mua cổ phiếu Việt Nam trong phiên tăng mạnh"
  const raw =
    "Tự doanh CTCK mua ròng 159 tỷ đồng trên HoSE. An Thái | 09-12-2026 - 18:08 PM | Thị trường chứng khoán Tự doanh CTCK mua ròng 159 tỷ đồng trên HoSE. Sau phiên giảm với thanh khoản đột biến, thị trường chịu áp lực bán."

  const cleaned = scrubEditorialText(raw, title)
  assert.equal(
    cleaned,
    "Tự doanh CTCK mua ròng 159 tỷ đồng trên HoSE. Sau phiên giảm với thanh khoản đột biến, thị trường chịu áp lực bán.",
  )
})

test("scrubEditorialText strips truncated duplicate lead sentence (VietinBank pattern)", () => {
  const raw =
    "Trong 2 ngày 03-04/12/2026, Ngân hàng TMCP Công Thương Việt Nam (VietinBank - mã CK: CTG) đã được vinh danh 3 giải thưởng uy tín. Trong 2 ngày 03-04/12/2026, Ngân hàng TMCP Công Thương Việ"
  const cleaned = scrubEditorialText(raw)
  assert.equal(
    cleaned,
    "Trong 2 ngày 03-04/12/2026, Ngân hàng TMCP Công Thương Việt Nam (VietinBank - mã CK: CTG) đã được vinh danh 3 giải thưởng uy tín.",
  )
})

test("prepareArticleParagraphs deduplicates repeated lead paragraphs and removes raw bylines", () => {
  const title = "Kiều hối đạt 18 tỷ USD trong năm nay"
  const paragraphs = [
    "Kiều hối tiếp tục là nguồn ngoại tệ quan trọng của Việt Nam với quy mô khoảng 18 tỷ USD.",
    "Theo Ngọc Mai | 09-12-2026 - 20:12 PM | Tài chính - ngân hàng",
    "Kiều hối tiếp tục là nguồn ngoại tệ quan trọng của Việt Nam với quy mô khoảng 18 tỷ USD.",
    "Dòng tiền này đóng góp đáng kể vào cân đối thanh toán và ổn định tỷ giá.",
  ]

  const cleaned = prepareArticleParagraphs(paragraphs, title)
  assert.equal(cleaned.length, 2)
  assert.equal(
    cleaned[0],
    "Kiều hối tiếp tục là nguồn ngoại tệ quan trọng của Việt Nam với quy mô khoảng 18 tỷ USD.",
  )
  assert.equal(
    cleaned[1],
    "Dòng tiền này đóng góp đáng kể vào cân đối thanh toán và ổn định tỷ giá.",
  )
})

test("isGenericPublisherLogo filters CafeF placeholder share cards while preserving real article thumbnails", () => {
  assert.equal(isGenericPublisherLogo("https://cafefcdn.com/web_images/cafeF-1200x630.jpg"), true)
  assert.equal(isGenericPublisherLogo("https://example.com/assets/site-logo.png"), true)
  assert.equal(isGenericPublisherLogo(null), true)
  assert.equal(
    isGenericPublisherLogo(
      "https://cafefcdn.com/zoom/250_157/203337114487263232/2026/12/9/avatar1796821920939-1796821924696162751044.webp",
    ),
    false,
  )
  assert.equal(
    isGenericPublisherLogo(
      "https://cafefcdn.com/zoom/250_157/203337114487263232/2026/12/9/photo1796803229547.jpg",
    ),
    false,
  )
})

test("formatEditorialTimeVi and formatDecimalVi follow Vietnamese editorial conventions", () => {
  const now = Date.parse("2026-12-09T14:30:00.000Z")
  assert.equal(formatEditorialTimeVi("2026-12-09T14:12:00.000Z", now), "18 phút trước")
  assert.match(formatEditorialTimeVi("2026-12-09T09:08:00.000Z", now), /16:08 hôm nay/)
  assert.match(formatEditorialTimeVi("2026-12-08T11:08:00.000Z", now), /18:08 · 08\/12/)
  assert.equal(formatDecimalVi(8.3, 1), "8,3")
  assert.equal(formatDecimalVi(1.45, 2), "1,45")
})
