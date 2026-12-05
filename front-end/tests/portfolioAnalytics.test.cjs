const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const { fileURLToPath, pathToFileURL } = require("node:url")
const Module = require("node:module")

if (typeof Module.registerHooks === "function") {
  Module.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (
        (specifier.startsWith("./") || specifier.startsWith("../")) &&
        !path.extname(specifier) &&
        context.parentURL
      ) {
        const candidate = path.resolve(path.dirname(fileURLToPath(context.parentURL)), `${specifier}.ts`)
        if (fs.existsSync(candidate)) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true }
        }
      }
      return nextResolve(specifier, context)
    },
  })
}

const {
  buildDailyPnlSessions,
  buildEquitySeries,
  buildMonthlyCalendarGrid,
  buildOrdersCsv,
  buildSectorAttribution,
  buildSessionHeatmapMatrix,
  classifyDailyPnlTier,
  computeSquarifiedTreemap,
  evaluateCharterCompliance,
  fmtPctVi,
  fmtRatioVi,
  normalizeOrdersAndRoundTrips,
  shortVnd,
  signedPctVi,
} = require("../src/lib/portfolio-analytics.ts")

test("Vietnamese numeric formatters use comma decimals exclusively (zero English dots)", () => {
  assert.equal(fmtPctVi(88.5, 1), "88,5%")
  assert.equal(fmtPctVi(-2.66, 2), "−2,66%")
  assert.equal(signedPctVi(6.04, 2), "+6,04%")
  assert.equal(signedPctVi(-7.56, 2), "−7,56%")
  assert.equal(fmtRatioVi(1.8, 1), "1,8×")
  assert.equal(shortVnd(896_994_011), "896,99 tr ₫")
  assert.equal(shortVnd(1_013_704_011), "1,01 tỷ ₫")
  assert.equal(shortVnd(-6_095_000, true), "−6,10 tr ₫")
})

test("normalizeOrdersAndRoundTrips excludes cancelled 0-fill orders from filledOrdersCount", () => {
  const res = normalizeOrdersAndRoundTrips([
    {
      id: "cancel-1",
      symbol: "HPG",
      side: "BUY",
      orderType: "LO",
      quantity: 100,
      filledQuantity: 0,
      price: 21500,
      status: "CANCELLED",
      createdAt: "2026-12-04T15:05:00Z",
    },
    {
      id: "sell-1",
      symbol: "KDH",
      side: "SELL",
      orderType: "REPLAY_MARKET",
      quantity: 4200,
      filledQuantity: 4200,
      price: 14200,
      status: "FILLED_REPLAY",
      createdAt: "2026-11-26T07:15:00Z",
    },
    {
      id: "buy-1",
      symbol: "KDH",
      side: "BUY",
      orderType: "REPLAY_MARKET",
      quantity: 4200,
      filledQuantity: 4200,
      price: 15300,
      status: "FILLED_REPLAY",
      createdAt: "2026-11-10T07:15:00Z",
    },
  ])

  assert.equal(res.normalizedOrders.length, 3)
  assert.equal(res.filledOrdersCount, 2)
  assert.equal(res.closedTrades.length, 1)
  assert.equal(res.closedTrades[0].sym, "KDH")
  assert.equal(res.closedTrades[0].holdingDays, 16)
  assert.equal(res.normalizedOrders[0].totalValue, 0)
})

test("buildEquitySeries keeps linear bounds aligned with ticks, window-matched Alpha, and unclamped deep drawdown", () => {
  const curve = [
    { date: "2026-10-01", value: 1_000_000_000 },
    { date: "2026-10-02", value: 1_100_000_000 },
    { date: "2026-10-03", value: 770_000_000 }, // -30% drawdown from 1.1B peak
  ]
  const vni = [
    { date: "2026-10-01", value: 1300 },
    { date: "2026-10-02", value: 1326 }, // +2%
    { date: "2026-10-03", value: 1235 }, // -5%
  ]

  const built = buildEquitySeries(curve, vni, 1_000_000_000, 60)
  const last = built.series[built.series.length - 1]
  // Window-matched Alpha = (-23%) - (-5%) = -18%
  assert.equal(Number(last.alphaSpreadPct.toFixed(2)), -18)
  // Top tick strictly encloses rawMax; bottom tick encloses rawMin
  assert.ok(built.navBounds.max > 1_100_000_000)
  assert.ok(built.navBounds.min < 770_000_000)
  assert.equal(built.navBounds.ticks[0], built.navBounds.min)
  assert.equal(built.navBounds.ticks[2], built.navBounds.max)
  // Deep -30% drawdown is NOT clamped at -15%
  assert.equal(Math.round(last.ddPct), -30)
  assert.ok(built.minDrawdownPct <= -30)

  // Full-history mode ("all") preserves all sessions without slicing to 60 and anchors return to openingCash
  const longCurve = Array.from({ length: 79 }, (_, idx) => ({
    date: `2026-08-${String((idx % 28) + 1).padStart(2, "0")}`,
    value: 1_000_000_000 + (idx + 1) * 100_000,
  }))
  const full = buildEquitySeries(longCurve, undefined, 1_000_000_000, "all")
  assert.equal(full.series.length, 79)
  assert.ok(Math.abs(full.series[78].windowPortRetPct - 0.79) < 0.01)
  const sliced60 = buildEquitySeries(longCurve, undefined, 1_000_000_000, 60)
  assert.equal(sliced60.series.length, 60)
})

test("buildSectorAttribution preserves 100% of sectors (no silent slice truncation) and separates open vs all", () => {
  const positions = [
    { symbol: "NAB", sector: "BANKS", quantity: 4800, avgPrice: 13063, currentPrice: 12400, marketValue: 59_520_000, costBasis: 62_702_400, pnl: -3_182_400, pnlPercent: -5.08, weight: 5.87 },
  ]
  const closed = [
    { sym: "PVT", sectorCode: "VAN_TAI_CANG_BIEN", sectorLabel: "Vận tải & Cảng", exchange: "HOSE", buyQty: 1000, sellQty: 1000, matchedQty: 1000, avgBuy: 20000, avgSell: 24000, investedVnd: 20_000_000, retPct: 20, pnlVnd: 4_000_000, tradesCount: 2, holdingDays: 10, firstDate: "", lastDate: "", orders: [] },
    { sym: "DHC", sectorCode: "CONG_NGHIEP_THIET_BI", sectorLabel: "Công nghiệp & TB", exchange: "HOSE", buyQty: 1000, sellQty: 1000, matchedQty: 1000, avgBuy: 30000, avgSell: 31000, investedVnd: 30_000_000, retPct: 3.3, pnlVnd: 1_000_000, tradesCount: 2, holdingDays: 10, firstDate: "", lastDate: "", orders: [] },
    { sym: "BSR", sectorCode: "DAU_KHI", sectorLabel: "Dầu khí", exchange: "HOSE", buyQty: 1000, sellQty: 1000, matchedQty: 1000, avgBuy: 20000, avgSell: 20500, investedVnd: 20_000_000, retPct: 2.5, pnlVnd: 500_000, tradesCount: 2, holdingDays: 10, firstDate: "", lastDate: "", orders: [] },
    { sym: "DCM", sectorCode: "PHAN_BON_HOA_CHAT", sectorLabel: "Phân bón & HC", exchange: "HOSE", buyQty: 1000, sellQty: 1000, matchedQty: 1000, avgBuy: 30000, avgSell: 30300, investedVnd: 30_000_000, retPct: 1, pnlVnd: 300_000, tradesCount: 2, holdingDays: 10, firstDate: "", lastDate: "", orders: [] },
    { sym: "FPT", sectorCode: "CONG_NGHE_TRUYEN_THONG", sectorLabel: "Công nghệ & TT", exchange: "HOSE", buyQty: 100, sellQty: 100, matchedQty: 100, avgBuy: 100000, avgSell: 102000, investedVnd: 10_000_000, retPct: 2, pnlVnd: 200_000, tradesCount: 2, holdingDays: 10, firstDate: "", lastDate: "", orders: [] },
    { sym: "KDH", sectorCode: "BDS_DAN_CU", sectorLabel: "BĐS Dân cư", exchange: "HOSE", buyQty: 4000, sellQty: 4000, matchedQty: 4000, avgBuy: 15000, avgSell: 13900, investedVnd: 60_000_000, retPct: -7.2, pnlVnd: -4_400_000, tradesCount: 2, holdingDays: 15, firstDate: "", lastDate: "", orders: [] },
  ]

  const allSectors = buildSectorAttribution(positions, closed, "all")
  assert.equal(allSectors.length, 7)
  const weightSum = allSectors.reduce((s, item) => s + item.weightPct, 0)
  assert.ok(Math.abs(weightSum - 100) < 0.01)
  assert.equal(allSectors[0].sectorCode, "BDS_DAN_CU") // Largest capital sector never hidden!

  const openOnly = buildSectorAttribution(positions, closed, "open")
  assert.equal(openOnly.length, 1)
  assert.equal(openOnly[0].sectorCode, "NGAN_HANG")
  assert.equal(Math.round(openOnly[0].weightPct), 100)
})

test("evaluateCharterCompliance flags both closed stop-loss breaches and open weight/stop breaches", () => {
  const report = evaluateCharterCompliance(
    [
      { symbol: "NAB", quantity: 4800, avgPrice: 13063, currentPrice: 12400, pnlPercent: -5.08, weight: 18.2 },
    ],
    [
      { sym: "KDH", retPct: -7.2, pnlVnd: -4_620_000 },
    ],
    { styleTarget: "SWING", favoriteSectors: ["NGAN_HANG"], maxPosWeightPct: 15, maxStopLossPct: 5 }
  )

  assert.equal(report.stopLossBreached, true)
  assert.equal(report.worstClosedLoss.sym, "KDH")
  assert.equal(report.overweightPositions.length, 1)
  assert.equal(report.openStopLossBreaches.length, 1)
})

test("buildOrdersCsv exports strictly the filtered slice provided", () => {
  const { normalizedOrders } = normalizeOrdersAndRoundTrips([
    { id: "1", symbol: "KDH", side: "SELL", orderType: "MP", quantity: 100, filledQuantity: 100, price: 14200, status: "FILLED", createdAt: "2026-11-26T07:15:00Z" },
    { id: "2", symbol: "CTG", side: "BUY", orderType: "LO", quantity: 100, filledQuantity: 100, price: 31250, status: "FILLED", createdAt: "2026-11-13T06:12:00Z" },
  ])
  const kdhOnly = normalizedOrders.filter((o) => o.symbol === "KDH")
  const csv = buildOrdersCsv(kdhOnly)
  const lines = csv.trim().split("\n")
  assert.equal(lines.length, 2)
  assert.match(lines[1], /KDH/)
  assert.doesNotMatch(csv, /CTG/)
})

test("buildDailyPnlSessions computes UTC-safe weekdays, diverging tiers, and links VN-date orders", () => {
  const { normalizedOrders } = normalizeOrdersAndRoundTrips([
    { id: "o1", symbol: "PVT", side: "SELL", orderType: "LO", quantity: 1000, filledQuantity: 1000, price: 28500, status: "FILLED", executedAt: "2026-11-02T07:30:00Z" },
    { id: "o2", symbol: "KDH", side: "SELL", orderType: "MP", quantity: 500, filledQuantity: 0, price: 14200, status: "CANCELLED", createdAt: "2026-11-03T07:00:00Z" },
  ])
  const curve = [
    { date: "2026-11-02", value: 1_015_000_000 }, // Mon (+1.5% => tier +3)
    { date: "2026-11-03", value: 1_015_000_000 }, // Tue (0% => tier 0)
    { date: "2026-11-04", value: 1_009_000_000 }, // Wed (-0.59% => tier -2)
  ]
  const { sessions, months, stats } = buildDailyPnlSessions(curve, 1_000_000_000, normalizedOrders)
  assert.deepEqual(months, ["2026-11"])
  assert.equal(sessions.length, 3)
  assert.equal(sessions[0].weekday, 0) // 2026-11-02 is Monday UTC
  assert.equal(sessions[0].tier, 3)
  assert.equal(sessions[0].orders.length, 1) // filled PVT order linked
  assert.equal(sessions[1].tier, 0)
  assert.equal(sessions[1].orders.length, 0) // 0-fill cancelled order excluded
  assert.equal(sessions[2].tier, -2)
  assert.equal(stats.winDays, 1)
  assert.equal(stats.lossDays, 1)
  assert.equal(stats.flatDays, 1)
  assert.equal(stats.bestDay.date, "2026-11-02")
  assert.equal(stats.worstDay.date, "2026-11-04")
  assert.equal(classifyDailyPnlTier(400, 0.0004), 0)
})

test("buildMonthlyCalendarGrid and buildSessionHeatmapMatrix roll up Mon-Fri weeks accurately", () => {
  const { sessions } = buildDailyPnlSessions(
    [
      { date: "2026-10-30", value: 1_000_000_000 }, // Fri Oct
      { date: "2026-11-02", value: 1_005_000_000 }, // Mon Nov (+5M)
      { date: "2026-11-03", value: 1_003_000_000 }, // Tue Nov (-2M)
    ],
    1_000_000_000,
    []
  )
  const grid = buildMonthlyCalendarGrid(sessions, "2026-11")
  assert.ok(grid.weeks.length >= 4)
  assert.equal(grid.weeks[0].days.length, 5)
  assert.equal(grid.weeks[0].weekPnlVnd, 3_000_000)
  assert.equal(grid.monthPnlVnd, 3_000_000)
  assert.equal(grid.monthWinDays, 1)
  assert.equal(grid.monthLossDays, 1)

  const heatmap = buildSessionHeatmapMatrix(sessions, 12)
  assert.equal(heatmap.length, 2) // 2 ISO weeks: Oct 26 week + Nov 2 week
  assert.equal(heatmap[0].monthLabel, "T10")
  assert.equal(heatmap[1].monthLabel, "T11")
  assert.equal(heatmap[0].days[4].date, "2026-10-30")
  assert.equal(heatmap[1].days[0].date, "2026-11-02")

  // Cross-month week (Mon Nov 30 + Tue Dec 01) must still emit the new month label T12
  const { sessions: decSessions } = buildDailyPnlSessions(
    [
      { date: "2026-11-27", value: 1_000_000_000 },
      { date: "2026-11-30", value: 1_001_000_000 },
      { date: "2026-12-01", value: 1_002_000_000 },
    ],
    1_000_000_000,
    []
  )
  const decHeatmap = buildSessionHeatmapMatrix(decSessions, 12)
  assert.equal(decHeatmap.length, 2)
  assert.equal(decHeatmap[0].monthLabel, "T11")
  assert.equal(decHeatmap[1].monthLabel, "T12")
})

test("computeSquarifiedTreemap conserves 100% area with zero overlaps and clean aspect ratios", () => {
  const input = [
    { item: "BDS", weight: 24.9 },
    { item: "VT", weight: 22.6 },
    { item: "NH", weight: 20.0 },
    { item: "DK", weight: 14.4 },
    { item: "PB", weight: 10.1 },
    { item: "CN", weight: 8.0 },
  ]
  const rects = computeSquarifiedTreemap(input, 540, 256)
  assert.equal(rects.length, 6)

  const totalArea = rects.reduce((s, r) => s + r.w * r.h, 0)
  assert.ok(Math.abs(totalArea - 540 * 256) < 0.5)

  for (let i = 0; i < rects.length; i++) {
    const a = rects[i]
    assert.ok(a.w > 60 && a.h > 60, `Tile ${a.item} too narrow: ${a.w}x${a.h}`)
    for (let j = i + 1; j < rects.length; j++) {
      const b = rects[j]
      const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)
      const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)
      assert.ok(overlapX <= 0.01 || overlapY <= 0.01, `Tiles ${a.item} and ${b.item} overlap`)
    }
  }
})
