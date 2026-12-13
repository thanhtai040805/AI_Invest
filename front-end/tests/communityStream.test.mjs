import test from "node:test"
import assert from "node:assert/strict"

import {
  extractMentionedTickers,
  formatPointInTimeDelta,
  formatWireClockVi,
  parseDigestContent,
  shouldRevealVoteDistribution,
} from "../src/app/(workspace)/community/_components/streamUtils.ts"
import {
  formatSocialTimeVi,
  getInitials,
  isPollExpired,
  tokenizeRichText,
  validateClientMediaFile,
} from "../src/app/(workspace)/community/_components/mediaClientUtils.ts"

test("shouldRevealVoteDistribution enforces blind-until-voted invariant", () => {
  assert.equal(shouldRevealVoteDistribution(null), false)
  assert.equal(shouldRevealVoteDistribution(undefined), false)
  assert.equal(shouldRevealVoteDistribution(""), false)
  assert.equal(shouldRevealVoteDistribution("BULLISH_LONG_TERM"), true)
  assert.equal(shouldRevealVoteDistribution("SHORT_TERM_NOISE"), true)
  assert.equal(shouldRevealVoteDistribution("FUNDAMENTAL_RISK"), true)
})

test("parseDigestContent separates intro, Markdown table, and outro cleanly", () => {
  const md = [
    "Tuần qua có 3 doanh nghiệp ghi nhận giao dịch nội bộ đáng chú ý.",
    "",
    "| Mã | Giao dịch | Giá trị |",
    "|---|---|---|",
    "| $TCB | Mua 2 triệu cp | 42 tỷ |",
    "| $HPG | Bán 1 triệu cp | 27 tỷ |",
    "",
    "Theo anh chị, động thái mua ròng nội bộ ở $TCB có phản ánh vùng định giá hấp dẫn?",
  ].join("\n")

  const parsed = parseDigestContent(md)
  assert.equal(parsed.intro, "Tuần qua có 3 doanh nghiệp ghi nhận giao dịch nội bộ đáng chú ý.")
  assert.ok(parsed.table)
  assert.deepEqual(parsed.table.headers, ["Mã", "Giao dịch", "Giá trị"])
  assert.equal(parsed.table.rows.length, 2)
  assert.equal(parsed.table.rows[0][0], "$TCB")
  assert.ok(parsed.outro.includes("$TCB"))
})

test("parseDigestContent degrades safely when no table is present", () => {
  const parsed = parseDigestContent("Chỉ là đoạn văn bình thường.")
  assert.equal(parsed.intro, "Chỉ là đoạn văn bình thường.")
  assert.equal(parsed.table, null)
  assert.deepEqual(parsed.sections, [])
  assert.equal(parsed.outro, "")
})

test("parseDigestContent parses multiple labeled sections and preserves first table", () => {
  const md = [
    "Mở đầu phân tích dòng tiền tuần.",
    "",
    "### Bảng Khối ngoại",
    "| Mã | Ròng 5p | Tín hiệu |",
    "|---|---:|---|",
    "| $FPT | -320,5 | Nội hấp thụ (Phân kỳ) |",
    "",
    "### Xoay tua Nhóm ngành",
    "| Nhóm ngành | Diễn biến 5p |",
    "|---|---:|",
    "| Ngân hàng | +3,2% |",
    "",
    "Theo anh chị, nhóm ngành nào sẽ dẫn sóng tuần tới?",
  ].join("\n")

  const parsed = parseDigestContent(md)
  assert.equal(parsed.intro, "Mở đầu phân tích dòng tiền tuần.")
  assert.equal(parsed.sections.length, 2)
  assert.equal(parsed.sections[0].title, "Bảng Khối ngoại")
  assert.equal(parsed.sections[0].table.rows[0][0], "$FPT")
  assert.equal(parsed.sections[1].title, "Xoay tua Nhóm ngành")
  assert.equal(parsed.sections[1].table.rows[0][0], "Ngân hàng")
  assert.equal(parsed.table?.rows[0][0], "$FPT")
  assert.equal(parsed.outro, "Theo anh chị, nhóm ngành nào sẽ dẫn sóng tuần tới?")
})

test("formatPointInTimeDelta formats positive/negative movement with Vietnamese commas and omits noise < 0.2%", () => {
  const base = {
    symbol: "TCB",
    price: 20000,
    changePct: 0,
    pe: 8.3,
    pb: 1.2,
    roe: 15.2,
    debtEquity: 4.5,
    grossMargin: null,
    yoyRevenueGrowth: null,
    yoyEarningsGrowth: null,
    ratioDate: "2026-09-30",
  }

  const up = formatPointInTimeDelta(base, { ...base, price: 21500 })
  assert.equal(up.isPositive, true)
  assert.equal(up.deltaLabel, "+7,5% từ lúc đăng")

  const down = formatPointInTimeDelta(base, { ...base, price: 19200 })
  assert.equal(down.isPositive, false)
  assert.equal(down.deltaLabel, "-4,0% từ lúc đăng")

  const flat = formatPointInTimeDelta(base, { ...base, price: 20020 })
  assert.equal(flat.deltaLabel, null)
})

test("extractMentionedTickers extracts deduplicated uppercase tickers", () => {
  assert.deepEqual(
    extractMentionedTickers("So sánh $tcb và $HPG, theo dõi thêm $TCB quý tới."),
    ["TCB", "HPG"],
  )
})

test("formatWireClockVi shows HH:mm for same ICT day and DD/MM for older dates", () => {
  const now = Date.parse("2026-12-10T05:00:00Z") // 12:00 ICT on 10/12
  assert.equal(formatWireClockVi("2026-12-10T02:15:00Z", now), "09:15")
  assert.equal(formatWireClockVi("2026-12-08T08:00:00Z", now), "08/12")
})

test("validateClientMediaFile accepts JPEG/PNG/WebP and strictly rejects video & unsupported types", () => {
  assert.equal(validateClientMediaFile({ type: "image/png", name: "chart.png", size: 120_000 }).ok, true)
  assert.equal(validateClientMediaFile({ type: "image/webp", name: "tcb.webp", size: 95_000 }).ok, true)
  assert.equal(validateClientMediaFile({ type: "image/jpeg", name: "photo.jpg", size: 500_000 }).ok, true)

  const mp4 = validateClientMediaFile({ type: "video/mp4", name: "clip.mp4", size: 500_000 })
  assert.equal(mp4.ok, false)
  if (!mp4.ok) assert.equal(mp4.code, "VIDEO_NOT_SUPPORTED")

  const mov = validateClientMediaFile({ type: "", name: "screen.MOV", size: 200_000 })
  assert.equal(mov.ok, false)
  if (!mov.ok) assert.equal(mov.code, "VIDEO_NOT_SUPPORTED")

  const svg = validateClientMediaFile({ type: "image/svg+xml", name: "xss.svg", size: 1200 })
  assert.equal(svg.ok, false)
  if (!svg.ok) assert.equal(svg.code, "UNSUPPORTED_MEDIA_TYPE")
})

test("formatSocialTimeVi, getInitials, and tokenizeRichText work deterministically", () => {
  const now = Date.parse("2026-12-13T10:00:00Z")
  assert.equal(formatSocialTimeVi("2026-12-13T09:59:30Z", now), "Vừa xong")
  assert.equal(formatSocialTimeVi("2026-12-13T09:52:00Z", now), "8p")
  assert.equal(formatSocialTimeVi("2026-12-13T07:00:00Z", now), "3g")
  assert.equal(formatSocialTimeVi("2026-12-12T08:00:00Z", now), "Hôm qua")

  assert.equal(getInitials("Nguyễn Minh Billing"), "NB")
  assert.equal(getInitials("Hải"), "HẢ")

  const segs = tokenizeRichText("Theo dõi $pnj và $TCB quý tới")
  assert.equal(segs.filter((s) => s.kind === "ticker").map((s) => s.symbol).join(","), "PNJ,TCB")
})

test("isPollExpired honors backend isExpired contract and client clock fallback", () => {
  const now = Date.parse("2026-12-13T10:00:00Z")
  assert.equal(isPollExpired({ isExpired: true, endsAt: "2026-12-20T10:00:00Z" }, now), true)
  assert.equal(isPollExpired({ isExpired: false, endsAt: "2026-12-13T09:59:00Z" }, now), true)
  assert.equal(isPollExpired({ isExpired: false, endsAt: "2026-12-15T10:00:00Z" }, now), false)
  assert.equal(isPollExpired({ isExpired: false, endsAt: null }, now), false)
})
