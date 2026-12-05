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
  buildMacroSeries,
  buildSessionMonitoredPositions,
  buildSessionScreeningSummary,
  buildTickerVerdictDossier,
  extractGovernanceAudit,
  extractRecentRecommendations,
  formatExclusionMetric,
  getAgentsForStage,
  localizeRegime,
  localizeWarRoomStatus,
  scrubResearchProse,
} = require("../src/lib/war-room-analytics.ts")

test("buildTickerVerdictDossier NEVER fabricates fallback stop/ceiling/target prices when missing", () => {
  const d = buildTickerVerdictDossier({
    ticker: "FPT",
    thesis: {
      thesis_id: "t-1",
      ticker: "FPT",
      entry_price_estimated: 100_000,
      // target_price, hard_stop_loss_price, entry_ceiling_price intentionally omitted!
    },
    riskLogs: [],
  })

  assert.equal(d.entryVnd, 100_000)
  assert.equal(d.stopVnd, null)
  assert.equal(d.ceilingVnd, null)
  assert.equal(d.targetVnd, null)
  assert.equal(d.downsidePct, null)
  assert.equal(d.upsidePct, null)
  assert.equal(d.rewardRiskRatio, null)
  // Step 01 must NOT hardcode passed when neither udEntry nor eqEntry exists
  assert.equal(d.checklist[0].state, "pending")
})

test("buildTickerVerdictDossier keeps blocked orders at 0 shares / 0 VND (never hallucinates sizing)", () => {
  const d = buildTickerVerdictDossier({
    ticker: "DHC",
    thesis: {
      thesis_id: "t-dhc",
      ticker: "DHC",
      entry_price_estimated: 36_100,
      target_price: 45_000,
    },
    counter: {
      thesis_id: "t-dhc",
      execution_constraints: { stop_loss_pct_override: 0.05, entry_ceiling_price: 36_500 },
    },
    plan: {
      decision_id: "d-dhc",
      ticker: "DHC",
      action: "BUY",
      target_shares: 1300,
      allocated_weight_pct: 4.63,
    },
    riskLogs: [
      {
        es_97_5_inputs: { proposed_order: { decision_id: "d-dhc", side: "BUY" } },
        garch_cash_trace: { decision: { action: "BLOCK", approved_shares: 0, rationale: "Độ rộng thấp" } },
      },
    ],
    summary: { nav: 1_000_000_000, openingCash: 1_000_000_000 },
  })

  assert.equal(d.isBlockedOrZero, true)
  assert.equal(d.sizingShares, 0)
  assert.equal(d.allocatedVnd, 0)
  assert.equal(d.allocatedWeightPct, 0)
  assert.equal(d.maxLossVnd, 0)
  assert.equal(d.expectedGainVnd, 0)
  assert.equal(d.verdictCategory, "blocked")
  assert.match(d.actionSummary, /Chưa nên mua DHC/)
})

test("buildTickerVerdictDossier marks CIO/Counter-blocked stocks (no plan/risk log, e.g. HDC) as blocked with 0 shares and non-buy CTA", () => {
  const d = buildTickerVerdictDossier({
    ticker: "HDC",
    thesis: {
      thesis_id: "t-hdc",
      ticker: "HDC",
      entry_price_estimated: 12_850,
      target_price: 42_228,
    },
    counter: {
      thesis_id: "t-hdc",
      verdict: "BLOCK",
      holes: [
        "LLM_FATAL_FLAW: Devil's Advocate flagged a thesis-breaking issue; the flag blocks independently of CTS.",
      ],
    },
    resolution: {
      thesis_id: "t-hdc",
      final_resolution: "CONFIRM_BLOCK",
    },
    riskLogs: [],
  })

  assert.equal(d.verdictCategory, "blocked")
  assert.equal(d.isBlockedOrZero, true)
  assert.equal(d.sizingShares, 0)
  assert.equal(d.allocatedWeightPct, 0)
  assert.match(d.actionSummary, /Chưa nên mua HDC/)
  assert.match(d.tradeActionLabel, /Xem HDC trên Khớp lệnh/)
  assert.doesNotMatch(d.holes[0], /LLM_FATAL_FLAW|Devil's Advocate/)
  assert.match(d.holes[0], /lỗ hổng nghiêm trọng/)
})

test("buildTickerVerdictDossier flags >2% NAV risk breach honestly and scales inverted R:R < 1 bars accurately", () => {
  // Inverted setup: Entry 20,000, Stop 14,000 (-30%), Target 22,000 (+10%) -> R:R = 0.33:1
  // 5,000 shares on 1B NAV -> maxLoss = 30M (3.0% NAV > 2% hard cap!), gain = 10M (1.0% NAV)
  const d = buildTickerVerdictDossier({
    ticker: "BAD",
    thesis: {
      thesis_id: "t-bad",
      ticker: "BAD",
      entry_price_estimated: 20_000,
      target_price: 22_000,
    },
    counter: {
      thesis_id: "t-bad",
      execution_constraints: { stop_loss_pct_override: 0.3, entry_ceiling_price: 20_500 },
    },
    plan: { decision_id: "d-bad", ticker: "BAD", action: "BUY" },
    riskLogs: [
      {
        es_97_5_inputs: { proposed_order: { decision_id: "d-bad", side: "BUY" } },
        garch_cash_trace: { decision: { action: "PASS", approved_shares: 5000, price: 20_000 } },
      },
    ],
    summary: { nav: 1_000_000_000, openingCash: 1_000_000_000 },
  })

  assert.equal(d.exceedsHardCap, true)
  assert.equal(d.safetyMultiple, null) // Must NEVER clamp a >2% breach into "safe 1x"
  assert.equal(d.maxLossVnd, 30_000_000)
  assert.equal(d.expectedGainVnd, 10_000_000)
  // Loss bar must be LONGER than Target bar (100% vs 33.3%), NOT equal 100%!
  assert.equal(d.stopBarPct, 100)
  assert.ok(d.targetBarPct > 33 && d.targetBarPct < 34)
})

test("buildMacroSeries preserves unclamped >80% breadth, separates VIX axis, and normalizes HMM probabilities", () => {
  const { points, vixBounds, regimeProbabilities } = buildMacroSeries(
    [
      {
        analysis_date: "2026-10-02",
        outputs: {
          breadth_above_ma20_pct: 91.5,
          breadth_above_ma50_pct: 84.2,
          garch_cash_target_pct: 12.0,
          vix_vn_analog: 16.4,
          hmm_probabilities: { BULL_MARKET: 0.72, RANGE_BOUND: 0.18, BEAR_MARKET: 0.10 },
        },
      },
      {
        analysis_date: "2026-10-01",
        outputs: {
          breadth_above_ma20_pct: 85.0,
          breadth_above_ma50_pct: 80.0,
          garch_cash_target_pct: 15.0,
          vix_vn_analog: 18.2,
          hmm_probabilities: { BULL_MARKET: 0.6, RANGE_BOUND: 0.2, BEAR_MARKET: 0.2 },
        },
      },
    ],
    undefined,
    "2026-10-02"
  )

  assert.equal(points.length, 2)
  assert.equal(points[0].fullDate, "2026-10-01")
  assert.equal(points[1].breadth20, 91.5) // NOT clamped at 80!
  assert.equal(points[1].breadth50, 84.2)
  assert.equal(points[1].vix, 16.4)
  assert.ok(vixBounds.max > 18.2 && vixBounds.min < 16.4)
  assert.equal(
    Math.round(regimeProbabilities.bull + regimeProbabilities.range + regimeProbabilities.bear),
    100
  )
})

test("Localization, prose scrubbing, stage-scoped agents, exclusion metrics, and governance audit work cleanly", () => {
  assert.equal(localizeWarRoomStatus("PROCEED_WITH_PENALTY").label, "Duyệt kèm giảm tỷ trọng")
  assert.equal(localizeWarRoomStatus("COMPLIANT").tone, "gain")
  assert.equal(localizeRegime("BEAR_MARKET").tone, "loss")

  const scrubbed = scrubResearchProse(
    "fatal_flaw: Rủi ro biên lãi tại THESIS_HOSE_PVP_2026Q4_1043f596fb294d1c so với PUBLISHED_SECTOR_PEERS_MEDIAN"
  )
  assert.doesNotMatch(scrubbed, /fatal_flaw|THESIS_HOSE|PUBLISHED_SECTOR/)
  assert.match(scrubbed, /trung vị ngành/)

  // Exclusion metric should NOT slice mid-word
  const ex = formatExclusionMetric("DATA_MISSING", "Thiếu dữ liệu BCTC để tính Beneish M-Score")
  assert.equal(ex.actual, "Thiếu dữ liệu BCTC chuẩn")

  // Stage-scoped agents only include agents belonging to that stage
  const s1 = getAgentsForStage("stage1")
  assert.deepEqual(s1, ["market_surveillance", "universe_discovery"])

  // Governance audit extracts real Merkle chain fields
  const gov = extractGovernanceAudit({
    audit_trail_verification: {
      system_status: "COMPLIANT",
      chain_integrity_valid: true,
      chain_records_verified: 1420,
      failsafe_status: "OK",
      chain_hash: "9f8e7d6c5b4a3210abcdef",
    },
  })
  assert.equal(gov.hasData, true)
  assert.equal(gov.chainIntegrityValid, true)
  assert.equal(gov.recordsVerified, 1420)
  assert.equal(gov.systemStatusLabel, "Đạt chuẩn")

  // Scrub duplicate parenthetical, broken clause, and English decimal percent/multiple
  const cleanedLeak = scrubResearchProse(
    "biên lợi nhuận gộp (biên lợi nhuận gộp) đạt 6.5% và 3.0x xuất hiện ở cả và /; tại as_of 2026-09-17"
  )
  assert.doesNotMatch(cleanedLeak, /\(biên lợi nhuận gộp\)|xuất hiện ở cả|as_of|6\.5%|3\.0x/)
  assert.match(cleanedLeak, /6,5%/)
  assert.match(cleanedLeak, /3,0x/)

  // Recent recommendations extractor deduplicates tickers, sorts newest date first, computes real upside
  const recent = extractRecentRecommendations([
    {
      ticker: "DHC",
      analysis_date: "2026-09-15",
      status: "APPROVED",
      catalyst_type: "VALUATION_RERATING",
      catalyst_description: "Định giá thấp hơn 2.5x trung vị ngành",
      entry_price_estimated: 36_000,
      target_price: 45_000,
    },
    {
      ticker: "PVP",
      analysis_date: "2026-09-17",
      status: "APPROVED_ACTIVE",
      catalyst_type: "EARNINGS_EXPANSION",
      catalyst_description: "Cước vận tải tăng trưởng 12.5%",
      entry_price_estimated: 18_500,
      target_price: 22_500,
    },
    {
      ticker: "PVP",
      analysis_date: "2026-09-10",
      status: "APPROVED",
      entry_price_estimated: 18_000,
      target_price: 21_000,
    },
  ])
  assert.equal(recent.length, 2)
  assert.equal(recent[0].ticker, "PVP")
  assert.equal(recent[0].date, "2026-09-17")
  assert.ok(recent[0].upsidePct > 21 && recent[0].upsidePct < 22)
  assert.match(recent[0].summary, /12,5%/)
  assert.equal(recent[1].ticker, "DHC")
})

test("Empty/phantom dossier guard and ROE decimal normalization work cleanly", () => {
  const ghost = buildTickerVerdictDossier({
    ticker: "DIG",
    riskLogs: [],
    eqEntry: { factor_raw_metrics: { roe: 0.196898 } },
  })
  assert.equal(ghost.isBlockedOrZero, true)
  assert.match(ghost.tradeActionLabel, /Xem DIG trên Khớp lệnh/)
  assert.doesNotMatch(ghost.tradeActionLabel, /Đặt lệnh mua/)
  assert.ok(ghost.fundamentals.roe > 19.6 && ghost.fundamentals.roe < 19.7)
})

test("buildSessionScreeningSummary & buildSessionMonitoredPositions accurately reflect 30/11 screening, 04/12 WAIT_OR_SKIP, 26/11 STOP-LOSS, and 27/11 CRISIS", () => {
  // Screening-only day with Stage-2 WAIT_OR_SKIP (like 04/12 SAB + HPG)
  const s = buildSessionScreeningSummary({
    udEntry: { filtered_counts: { exclusion_log: [{ ticker: "AAA" }, { ticker: "BBB" }] } },
    eqEntries: [
      {
        ticker: "HPG",
        factor_raw_metrics: {
          css: 73.83,
          conviction: "B",
          research_gate: {
            eligible_for_thesis: false,
            current_price: 20150,
            reason_codes: ["BIG_PICTURE_DISTRIBUTING", "BELOW_MA50_TREND_OR_CEILING_TRAP"],
          },
        },
      },
      {
        ticker: "SAB",
        factor_raw_metrics: {
          css: 68.97,
          conviction: "B",
          research_gate: { eligible_for_thesis: true, current_price: 43900, reason_codes: [] },
        },
      },
    ],
    itEntries: [
      {
        ticker: "SAB",
        thesis_text: JSON.stringify({
          status: "WAIT_OR_SKIP",
          reason: "WAIT_OR_SKIP: DATA_MISSING: Missing fundamental valuation inputs (both pe_comp_price and ev_ebitda_comp_price are <= 0)",
        }),
      },
    ],
  })

  assert.equal(s.excludedCount, 2)
  assert.equal(s.scoredCount, 2)
  assert.equal(s.passedV1Count, 1)
  assert.equal(s.thesisSkippedCount, 1)
  assert.equal(s.isCrisisLockdown, false)
  // Stage-2 skipped candidate (SAB) floats first with plain Vietnamese reason
  assert.equal(s.candidates[0].ticker, "SAB")
  assert.equal(s.candidates[0].enteredThesisStage, true)
  assert.match(s.candidates[0].reasonSummary, /Thiếu dữ liệu định giá/)
  assert.equal(s.candidates[1].ticker, "HPG")
  assert.match(s.candidates[1].reasonSummary, /Dòng tiền lớn đang phân phối/)

  // Crisis lockdown day (like 27/11: 0 scored, 0 excluded)
  const crisis = buildSessionScreeningSummary({ eqEntries: [], itEntries: [] })
  assert.equal(crisis.isCrisisLockdown, true)

  // Position monitoring on 26/11 (KDH stop-loss alert floats first; PORTFOLIO excluded)
  const monitored = buildSessionMonitoredPositions([
    { ticker: "PORTFOLIO", pnl_pct: "0", stop_loss_triggered: false },
    { ticker: "NAB", pnl_pct: "-2.68", stop_loss_triggered: false },
    { ticker: "KDH", pnl_pct: "-7.19", stop_loss_triggered: true },
    { ticker: "CTG", pnl_pct: "-5.12", stop_loss_triggered: false },
  ])
  assert.equal(monitored.length, 3)
  assert.equal(monitored[0].ticker, "KDH")
  assert.equal(monitored[0].stopLossTriggered, true)
  assert.equal(monitored[0].pnlPct, -7.19)
})
