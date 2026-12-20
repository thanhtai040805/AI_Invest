import test from "node:test"
import assert from "node:assert/strict"
import {
  computeBuyAndHoldBacktest,
  computeStockValuation,
  normalizeOhlcvPriceVnd,
} from "../src/lib/tools/valuation-engine.ts"

test("computeStockValuation calculates P/E, P/B, Graham Number, and Margin of Safety accurately", () => {
  const res = computeStockValuation({
    price: 45_000,
    pe: 9,
    pb: 2,
    roePct: 24,
    targetPe: 15,
    targetPb: 2.5,
  })
  // EPS = 5,000; BVPS = 22,500
  assert.equal(res.impliedEps, 5000)
  assert.equal(res.impliedBvps, 22500)
  assert.equal(res.peFairValue, 75000)
  assert.equal(res.pbFairValue, 56250)
  // Graham = sqrt(22.5 * 5000 * 22500) = 50,311.53
  assert.ok(Math.abs((res.grahamFairValue ?? 0) - 50311.53) < 1)
  assert.equal(res.verdict, "UNDERVALUED")
  assert.ok((res.upsidePct ?? 0) > 30)
  assert.ok((res.marginOfSafetyPct ?? 0) > 20)
})

test("computeStockValuation handles missing fundamentals safely", () => {
  const res = computeStockValuation({
    price: 12000,
    pe: null,
    pb: null,
    roePct: null,
    targetPe: 12,
    targetPb: 1.5,
  })
  assert.equal(res.verdict, "INSUFFICIENT_DATA")
  assert.equal(res.blendedFairValue, null)
})

test("computeBuyAndHoldBacktest scales kVND series, calculates return and Max Drawdown accurately", () => {
  assert.equal(normalizeOhlcvPriceVnd(45.6, 52), 45600)
  assert.equal(normalizeOhlcvPriceVnd(45600, 52000), 45600)

  const candles = [
    { date: "2026-01-02", close: 20 },
    { date: "2026-01-03", close: 25 }, // peak +25%
    { date: "2026-01-04", close: 20 }, // -20% drawdown from peak
    { date: "2026-01-05", close: 24 }, // +20% total return
  ]
  const bt = computeBuyAndHoldBacktest(candles, 1_000_000_000, 10)
  assert.ok(bt)
  assert.equal(bt.startPrice, 20000)
  assert.equal(bt.endPrice, 24000)
  assert.equal(bt.endingCapitalVnd, 1_200_000_000)
  assert.ok(Math.abs(bt.totalReturnPct - 20) < 0.01)
  assert.ok(Math.abs(bt.maxDrawdownPct - -20) < 0.01)
  assert.ok(Math.abs(bt.bestDayPct - 25) < 0.01)
  assert.ok(Math.abs(bt.worstDayPct - -20) < 0.01)
})
