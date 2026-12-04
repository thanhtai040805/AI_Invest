const test = require("node:test")
const assert = require("node:assert/strict")

const {
  computeOrderFinancials,
  computeQuickLotQuantity,
  evaluateLotInput,
  formatGroupedIntInput,
  formatOrderTypeVi,
  getHoseTickStepVnd,
  resolveStockDisplayName,
  resolveTradeOrderStatusMeta,
  stripNonDigits,
} = require("../src/lib/trade-terminal.ts")

test("resolveTradeOrderStatusMeta maps FILLED_REPLAY and EXECUTED as filled instead of cancelled", () => {
  const replay = resolveTradeOrderStatusMeta("FILLED_REPLAY", 4200)
  assert.equal(replay.label, "Khớp lịch sử")
  assert.equal(replay.isFilled, true)
  assert.equal(replay.isCancelled, false)

  const liveFilled = resolveTradeOrderStatusMeta("FILLED", 100)
  assert.equal(liveFilled.label, "Đã khớp")
  assert.equal(liveFilled.isFilled, true)

  const cancelledPartial = resolveTradeOrderStatusMeta("CANCELLED", 200)
  assert.equal(cancelledPartial.label, "Hủy phần dư")
  assert.equal(cancelledPartial.isCancelled, true)

  const cancelledZero = resolveTradeOrderStatusMeta("CANCELLED", 0)
  assert.equal(cancelledZero.label, "Đã hủy")
})

test("formatOrderTypeVi translates REPLAY_MARKET cleanly without leaking raw DB enum", () => {
  assert.equal(formatOrderTypeVi("REPLAY_MARKET"), "MP · Lịch sử")
  assert.equal(formatOrderTypeVi("REPLAY_LIMIT"), "LO · Lịch sử")
  assert.equal(formatOrderTypeVi("LO"), "LO")
  assert.equal(formatOrderTypeVi("MP"), "MP")
})

test("evaluateLotInput preserves previewQuantity on odd-lot input (150 CP) and labels odd lots", () => {
  const odd = evaluateLotInput("150")
  assert.equal(odd.validLotQty, false)
  assert.equal(odd.previewQuantity, 150)
  assert.match(odd.lotLabel, /lẻ lô/)

  const fin = computeOrderFinancials("BUY", 45_600, odd.previewQuantity)
  assert.equal(fin.gross, 6_840_000)
  assert.equal(fin.totalCostOrProceeds, 6_850_000)

  const valid = evaluateLotInput("200")
  assert.equal(valid.validLotQty, true)
  assert.equal(valid.lotLabel, "2 lô")
})

test("computeQuickLotQuantity returns null when sellable/buyable base is below 1 lot (100 CP)", () => {
  assert.equal(computeQuickLotQuantity(0, 0.25), null)
  assert.equal(computeQuickLotQuantity(80, 1), null)
  assert.equal(computeQuickLotQuantity(19_600, 0.25), 4_900)
  assert.equal(computeQuickLotQuantity(19_600, 1), 19_600)
})

test("getHoseTickStepVnd and resolveStockDisplayName enforce HOSE rules and clean Vietnamese names", () => {
  assert.equal(getHoseTickStepVnd(9_500), 10)
  assert.equal(getHoseTickStepVnd(20_100), 50)
  assert.equal(getHoseTickStepVnd(236_000), 100)

  assert.equal(resolveStockDisplayName("HPG", "Cổ phiếu HPG"), "Tập đoàn Hòa Phát")
  assert.equal(resolveStockDisplayName("KDH", "KDH"), "Nhà Khang Điền")
  assert.equal(resolveStockDisplayName("FPT", "CTCP FPT"), "CTCP FPT")
})

test("formatGroupedIntInput and stripNonDigits format VND/lot inputs with Vietnamese dot separators", () => {
  assert.equal(formatGroupedIntInput("20000"), "20.000")
  assert.equal(formatGroupedIntInput("1000"), "1.000")
  assert.equal(formatGroupedIntInput(""), "")
  assert.equal(stripNonDigits("20.050 ₫"), "20050")
})
