import test from "node:test"
import assert from "node:assert/strict"
import {
  computeBacktestSimulation,
  computeBuyAndHoldBacktest,
  computeStockValuation,
  isBankSector,
  normalizeOhlcvPriceVnd,
  pickTopLiquidSymbols,
  scanValuationOpportunities,
} from "../src/lib/tools/valuation-engine.ts"

test("computeStockValuation handles non-bank stocks with 3 scenarios and 5x5 sensitivity grid", () => {
  const res = computeStockValuation({
    price: 45_000,
    pe: 9,
    pb: 2,
    roePct: 24,
    sectorCode: "TECHNOLOGY",
    targetPe: 15,
    targetPb: 2.5,
    expectedGrowthPct: 12,
    requiredReturnPct: 13,
  })
  assert.equal(res.isBankModel, false)
  assert.equal(res.impliedEps, 5000)
  assert.equal(res.impliedBvps, 22500)
  assert.equal(res.peFairValue, 75000)
  assert.equal(res.pbFairValue, 56250)
  assert.ok(Math.abs((res.grahamFairValue ?? 0) - 50311.53) < 1)
  assert.equal(res.scenarios.length, 3)
  assert.equal(res.sensitivityRows.length, 5)
  assert.equal(res.sensitivityCols.length, 5)
  assert.equal(res.sensitivityGrid.length, 5)
  assert.equal(res.verdict, "UNDERVALUED")
})

test("computeStockValuation switches automatically to Justified P/B model for Vietnam banks", () => {
  assert.equal(isBankSector("BANK"), true)
  const res = computeStockValuation({
    price: 25_000,
    pe: 6.5,
    pb: 1.25,
    roePct: 21,
    sectorCode: "BANK",
    targetPe: 8,
    targetPb: 1.6,
    expectedGrowthPct: 12,
    requiredReturnPct: 13,
  })
  assert.equal(res.isBankModel, true)
  assert.equal(res.grahamFairValue, null)
  assert.ok(res.justifiedPbMultiple != null && res.justifiedPbMultiple > 1.5)
  assert.ok(res.justifiedPbFairValue != null && res.justifiedPbFairValue > 30_000)
  assert.equal(res.sensitivityGrid.length, 5)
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

test("computeBacktestSimulation supports Lump-Sum and Monthly DCA with savings benchmark & volatility", () => {
  assert.equal(normalizeOhlcvPriceVnd(45.6, 52), 45600)
  assert.equal(normalizeOhlcvPriceVnd(45600, 52000), 45600)

  const candles = [
    { date: "2026-01-02", close: 20 },
    { date: "2026-01-03", close: 25 },
    { date: "2026-01-04", close: 20 },
    { date: "2026-01-05", close: 24 },
  ]
  const bt = computeBuyAndHoldBacktest(candles, 1_000_000_000, 10)
  assert.ok(bt)
  assert.equal(bt.startPrice, 20000)
  assert.equal(bt.endPrice, 24000)
  assert.equal(bt.endingCapitalVnd, 1_200_000_000)
  assert.ok(Math.abs(bt.totalReturnPct - 20) < 0.01)
  assert.ok(Math.abs(bt.maxDrawdownPct - -20) < 0.01)
  assert.ok(bt.annualizedVolatilityPct > 0)
  assert.ok(bt.savingsEndingVnd >= 1_000_000_000)

  // Monthly DCA over 45 monotonic sessions buys at index 0, 21, 42
  const longCandles = Array.from({ length: 45 }, (_, i) => ({
    date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
    close: i < 25 ? 20_000 : 30_000,
  }))
  const dca = computeBacktestSimulation(longCandles, 900_000_000, 45, "dca_monthly")
  assert.ok(dca)
  assert.equal(dca.strategy, "dca_monthly")
  assert.equal(Math.round(dca.totalInvestedVnd), 900_000_000)
  // Tranches: 300M @ 20k (15k sh) + 300M @ 20k (15k sh) + 300M @ 30k (10k sh) = 40k shares * 30k = 1.2B
  assert.ok(Math.abs(dca.endingCapitalVnd - 1_200_000_000) < 10)
})

test("scanValuationOpportunities computes Sector Discount, Magic Formula, Bank Justified P/B, and Graham MoS", () => {
  const sample = [
    { symbol: "FPT", name: "FPT", sector: "TECHNOLOGY", price: 45_600, pe: 9.6, pb: 2.3, roe: 26, volume: 2_000_000 },
    { symbol: "CMG", name: "CMC", sector: "TECHNOLOGY", price: 40_000, pe: 22.0, pb: 3.5, roe: 14, volume: 400_000 },
    { symbol: "ELC", name: "ELCOM", sector: "TECHNOLOGY", price: 24_000, pe: 18.0, pb: 2.8, roe: 15, volume: 300_000 },
    { symbol: "PTB", name: "Phu Tai", sector: "INDUSTRIAL_GOODS", price: 28_500, pe: 5.1, pb: 0.82, roe: 16, volume: 80_000 },
    { symbol: "GMD", name: "Gemadept", sector: "INDUSTRIAL_GOODS", price: 65_000, pe: 14.0, pb: 2.1, roe: 15, volume: 900_000 },
    { symbol: "HAH", name: "Hai An", sector: "INDUSTRIAL_GOODS", price: 45_000, pe: 11.0, pb: 1.8, roe: 16, volume: 900_000 },
    { symbol: "MBB", name: "MB Bank", sector: "BANKS", price: 18_350, pe: 6.44, pb: 1.29, roe: 20.0, volume: 10_000_000 },
    { symbol: "VCB", name: "Vietcombank", sector: "BANKS", price: 49_200, pe: 12.48, pb: 2.09, roe: 16.75, volume: 3_000_000 },
  ]
  const scan = scanValuationOpportunities(sample)
  assert.ok(scan.sectorDiscount.some((x) => x.symbol === "FPT" || x.symbol === "PTB"))
  assert.ok(scan.magicFormula.length >= 2)
  assert.equal(scan.magicFormula.some((x) => x.symbol === "MBB"), false) // financials excluded from Magic Formula
  assert.equal(scan.bankJustifiedPb.length, 2)
  assert.equal(scan.bankJustifiedPb[0].symbol, "MBB") // MBB ROE 20% -> Justified P/B 1.875x vs 1.29x = higher upside than VCB
  assert.ok(scan.grahamMos.some((x) => x.symbol === "PTB"))
  assert.equal(scan.grahamMos.some((x) => x.symbol === "MBB"), false) // financials excluded from Graham

  // Adjustable Bank r/g changes Justified P/B dynamically
  const strictScan = scanValuationOpportunities(sample, {
    bankCostOfEquityPct: 15,
    bankTerminalGrowthPct: 4,
  })
  assert.ok(
    (strictScan.bankJustifiedPb[0].justifiedPb ?? 0) < (scan.bankJustifiedPb[0].justifiedPb ?? 0),
  )

  // Dynamic DB-driven quick-pick selector respects sector diversity + liquidity/cap
  const picks = pickTopLiquidSymbols(sample, 5)
  assert.equal(picks.length, 5)
  assert.ok(picks.includes("MBB"))
})
