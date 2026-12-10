import test from "node:test"
import assert from "node:assert/strict"

import {
  extractMentionedTickers,
  formatPointInTimeDelta,
  formatWireClockVi,
  parseDigestContent,
  shouldRevealVoteDistribution,
} from "../src/app/(workspace)/community/_components/streamUtils.ts"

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
  assert.equal(parsed.outro, "")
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
