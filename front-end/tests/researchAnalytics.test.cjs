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
        const candidate = path.resolve(
          path.dirname(fileURLToPath(context.parentURL)),
          `${specifier}.ts`
        )
        if (fs.existsSync(candidate)) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true }
        }
      }
      return nextResolve(specifier, context)
    },
  })
}

const {
  buildResearchTrackRecord,
  classifyCtsRisk,
  extractLivePriceMap,
  filterAndSortTheses,
  formatShortThesisRef,
  normalizeResearchThesis,
  parseConfirmingSignals,
} = require("../src/lib/research-analytics.ts")

test("classifyCtsRisk accurately reflects lower-is-safer CTS thresholds (<=30 low, 31-60 conditional, >60 block)", () => {
  assert.equal(classifyCtsRisk(24.5).tone, "gain")
  assert.equal(classifyCtsRisk(33.3).tone, "warning")
  assert.equal(classifyCtsRisk(60.0).tone, "warning")
  assert.equal(classifyCtsRisk(60.1).tone, "loss")
})

test("normalizeResearchThesis extracts real prices, unique short ref, 3 signals, pre-mortems, and strips Trigger prefixes", () => {
  const item = normalizeResearchThesis(
    {
      thesis_id: "THESIS_HOSE_NAB_2026Q4_863e8fff95d548fa",
      ticker: "NAB",
      analysis_date: "2026-11-13",
      status: "CONDITIONAL_APPROVED",
      catalyst_type: "Sector Rotation",
      entry_price_estimated: "13050",
      target_price: "17818",
      target_price_range: [17818, 18709],
      timeline_months: 1,
      confirming_signals: {
        signal_1_factor: "PASS (F4 score=60.9/100, CSS=71.9)",
        signal_2_surveillance: "PASS (F5 Flow=65.3, F3 Momentum=73.2)",
        signal_3_macro_hmm: "PASS (Regime=RANGE_BOUND)",
      },
      pre_mortem_scenarios: ["Rủi ro NIM co hẹp", "Rủi ro nợ xấu tăng"],
      invalidation_conditions: ["Trigger 1: NIM giảm > 30 bps", "Trigger 2: Bán ròng > 5 phiên"],
      counter_verdict: {
        verdict: "CONDITIONAL",
        cts_score: 33.3,
        execution_constraints: {
          entry_ceiling_price: 13311,
          stop_loss_pct_override: 0.05,
          reason: "Phán quyết CONDITIONAL (CTS=33.3): Ép giảm 50% quy mô vị thế, siết stop-loss cứng 5%.",
        },
      },
    },
    { context: { referenceDate: "2026-12-04" } }
  )

  assert.equal(item.shortRef, "#d548fa")
  assert.equal(formatShortThesisRef("THESIS_HOSE_NAB_2026Q4_863e8fff95d548fa"), "#d548fa")
  assert.equal(item.catalystLabel, "Xoay vòng dòng tiền ngành")
  assert.equal(item.entryVnd, 13050)
  assert.equal(item.stopVnd, 12398)
  assert.equal(item.ceilingVnd, 13311)
  assert.equal(item.targetBaseVnd, 17818)
  assert.equal(item.targetBullVnd, 18709)
  assert.ok(item.upsidePct > 36 && item.upsidePct < 37)
  assert.ok(item.rewardRiskRatio > 7 && item.rewardRiskRatio < 8)
  assert.equal(item.confirmingSignals.length, 3)
  assert.equal(item.confirmingSignals[0].detail, "Lợi nhuận 60,9/100 · Tổng hợp 71,9")
  assert.equal(item.confirmingSignals[1].detail, "Dòng tiền 65,3 · Đà tăng 73,2")
  assert.equal(item.confirmingSignals[2].detail, "Xu hướng đi ngang")
  assert.equal(item.preMortems.length, 2)
  assert.doesNotMatch(item.invalidations[0], /^Trigger\s*1/i)
  assert.equal(item.invalidations[0], "NIM giảm hơn 0,30 điểm phần trăm")
  assert.doesNotMatch(item.constraintNote, /CONDITIONAL|stop-loss/)
  assert.equal(item.warRoomHref, "/agent?date=2026-11-13&ticker=NAB")
})

test("6-stage live lifecycle engine classifies holding, extended, closed win/loss, expired/stopped-out, and rejected avoided loss accurately", () => {
  const livePrices = extractLivePriceMap({
    stocks: [
      { symbol: "NAB", price: 12400 },
      { symbol: "NT2", price: 23.15 }, // kVND auto-converted to 23150
      { symbol: "VVS", price: 57200 },
      { symbol: "HDC", price: 10650 },
      { symbol: "PVP", price: 16850 },
      { symbol: "KDH", price: 14000 },
    ],
  })
  assert.equal(livePrices.get("NT2"), 23150)

  const openPositions = new Map([
    [
      "NAB",
      {
        symbol: "NAB",
        quantity: 4400,
        avgPrice: 13063,
        currentPrice: 12400,
        pnl: -2917200,
        pnlPercent: -5.08,
      },
    ],
  ])
  const closedTrades = new Map([
    ["PVP", { sym: "PVP", pnlVnd: 10370000, retPct: 19.3, holdingDays: 21 }],
    ["KDH", { sym: "KDH", pnlVnd: -3960000, retPct: -7.19, holdingDays: 13 }],
  ])

  const resolvedHdc = {
    thesis_id: "THESIS_HOSE_HDC_2026Q4_206231e8578c4bcb",
    ticker: "HDC",
    analysis_date: "2026-11-13",
    status: "REJECTED",
    catalyst_type: "Undervaluation",
    entry_price_estimated: 12850,
    target_price: 42228,
    counter_verdict: {
      verdict: "BLOCK",
      cts_score: 35.3,
      holes: [
        "LLM_FATAL_FLAW: Devil's Advocate flagged a thesis-breaking issue; the flag blocks independently of CTS.",
      ],
    },
  }
  const resolvedByThesisId = new Map([[resolvedHdc.thesis_id, resolvedHdc]])

  const context = {
    livePrices,
    openPositions,
    closedTrades,
    resolvedByThesisId,
    referenceDate: "2026-12-04",
  }

  // 1. Holding near stop (NAB: live 12400 vs stop 12398 -> 0.016%)
  const nab = normalizeResearchThesis(
    {
      thesis_id: "t-nab",
      ticker: "NAB",
      analysis_date: "2026-11-13",
      status: "CONDITIONAL_APPROVED",
      entry_price_estimated: 13050,
      target_price: 17818,
      timeline_months: 1,
      counter_verdict: {
        execution_constraints: { entry_ceiling_price: 13311, stop_loss_pct_override: 0.05 },
      },
    },
    { context }
  )
  assert.equal(nab.lifecycleStage, "holding")
  assert.equal(nab.canBuyNow, false)
  assert.ok(nab.stopDistancePct !== null && nab.stopDistancePct < 0.05)
  assert.match(nab.lifecycleHeadline, /sát mốc cắt lỗ/)

  // 2. Extended above ceiling (NT2: live 23150 > ceiling 22454) -> canBuyNow MUST be false!
  const nt2 = normalizeResearchThesis(
    {
      thesis_id: "t-nt2",
      ticker: "NT2",
      analysis_date: "2026-11-20",
      status: "APPROVED",
      entry_price_estimated: 21800,
      target_price: 26000,
      timeline_months: 1,
      counter_verdict: {
        execution_constraints: { entry_ceiling_price: 22454, stop_loss_pct_override: 0.05 },
      },
    },
    { context }
  )
  assert.equal(nt2.lifecycleStage, "active_extended")
  assert.equal(nt2.canBuyNow, false)
  assert.doesNotMatch(nt2.tradeHref, /price=/)

  // 3. Closed winning trade (PVP: +19.3%)
  const pvp = normalizeResearchThesis(
    {
      thesis_id: "t-pvp",
      ticker: "PVP",
      analysis_date: "2026-09-17",
      status: "APPROVED",
      entry_price_estimated: 18500,
      target_price: 22500,
      timeline_months: 1,
    },
    { context }
  )
  assert.equal(pvp.lifecycleStage, "closed_traded")
  assert.match(pvp.lifecycleBadge, /\+19,3%/)
  assert.equal(pvp.canBuyNow, false)
  assert.doesNotMatch(pvp.tradeHref, /price=/)

  // 4. Closed cut-loss trade (KDH: -7.2%)
  const kdh = normalizeResearchThesis(
    {
      thesis_id: "t-kdh",
      ticker: "KDH",
      analysis_date: "2026-11-13",
      status: "CONDITIONAL_APPROVED",
      entry_price_estimated: 16200,
      target_price: 21000,
      timeline_months: 1,
    },
    { context }
  )
  assert.equal(kdh.lifecycleStage, "closed_traded")
  assert.match(kdh.lifecycleBadge, /Đã cắt lỗ/)

  // 5. Expired & crashed stock (VVS: entry 99900, target 217500, live 57200 = -42.7%)
  const vvs = normalizeResearchThesis(
    {
      thesis_id: "t-vvs",
      ticker: "VVS",
      analysis_date: "2026-08-13",
      status: "APPROVED",
      entry_price_estimated: 99900,
      target_price: 217500,
      timeline_months: 1,
      counter_verdict: {
        execution_constraints: { stop_loss_pct_override: 0.07 },
      },
    },
    { context }
  )
  assert.equal(vvs.lifecycleStage, "invalidated_or_expired")
  assert.equal(vvs.canBuyNow, false)
  assert.doesNotMatch(vvs.tradeHref, /price=/)

  // 6. Rejected HDC AND Tab 2 History row cross-enrichment (fixes Tab 1 vs Tab 2 contradiction!)
  const hdcHistoryRow = normalizeResearchThesis(
    {
      history_id: "22291",
      thesis_id: "THESIS_HOSE_HDC_2026Q4_206231e8578c4bcb",
      ticker: "HDC",
      analysis_date: "2026-11-13",
      status: "PENDING_COUNTER_ANALYSIS",
      entry_price_estimated: 12850,
      target_price: 42228,
    },
    { isHistory: true, context }
  )
  assert.equal(hdcHistoryRow.isRejected, true)
  assert.equal(hdcHistoryRow.statusLabel, "Bị từ chối")
  assert.equal(hdcHistoryRow.lifecycleStage, "rejected")
  assert.ok(hdcHistoryRow.avoidedLossPct !== null && hdcHistoryRow.avoidedLossPct < -17)
  assert.match(hdcHistoryRow.lifecycleBadge, /Né −17,1%/)

  // Upside sort MUST NEVER put crashed/expired VVS or rejected HDC ahead of live valid theses!
  const sortedUpside = filterAndSortTheses([vvs, hdcHistoryRow, nt2, nab, pvp, kdh], {
    query: "",
    lifecycleGroup: "all",
    catalystFilter: "all",
    sortBy: "upside",
  })
  assert.equal(sortedUpside[0].ticker, "NAB")
  assert.equal(sortedUpside[1].ticker, "NT2")
  assert.equal(sortedUpside[sortedUpside.length - 1].ticker, "HDC")

  // Track record summary counts
  const tr = buildResearchTrackRecord([nab, nt2, pvp, kdh, vvs, hdcHistoryRow])
  assert.equal(tr.totalCount, 6)
  assert.equal(tr.holdingCount, 1)
  assert.equal(tr.activeCount, 1)
  assert.equal(tr.closedWinCount, 1)
  assert.equal(tr.closedLossCount, 1)
  assert.equal(tr.bestAvoidedTicker, "HDC")
  assert.equal(tr.expiredOrStoppedCount, 1)
  assert.equal(parseConfirmingSignals(null).length, 0)
})
