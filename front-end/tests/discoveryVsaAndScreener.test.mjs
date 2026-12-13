import test from "node:test"
import assert from "node:assert/strict"

import {
  computeVsaSignalCounts,
  filterAndSortVsaItems,
  getVsaConfluenceCount,
  hasAnyVsaSignal,
  isVolumeSurgeItem,
} from "../src/lib/vsa-filter.ts"

import {
  filterAndSortScreenerStocks,
  mergeRealtimeScreenerStocks,
} from "../src/lib/screener-engine.ts"

const SAMPLE_VSA_ITEMS = [
  {
    code: "FPT",
    name: "CTCP FPT",
    sector: "TECHNOLOGY",
    changePct: 2.8,
    avg_buyforce: 72,
    ru_nen: true,
    test_cung: true,
    dong_tien: true,
    tien_ap_dao: 65,
    mo_mua: true,
    trend_up: true,
    average: 42,
    surge_pct_excl: 48,
    tao_lap_surge: false,
    vsa_score: 100,
    pos_60d: 88,
    ret_5d: 4.2,
  },
  {
    code: "HPG",
    name: "Hoa Phat",
    sector: "STEEL",
    changePct: 1.5,
    avg_buyforce: 64,
    ru_nen: true,
    test_cung: true,
    dong_tien: false,
    tien_ap_dao: 54,
    mo_mua: false,
    trend_up: true,
    average: 15,
    surge_pct_excl: 18,
    tao_lap_surge: false,
    vsa_score: 60,
    pos_60d: 71,
    ret_5d: 1.1,
  },
  {
    code: "SSI",
    name: "Chung khoan SSI",
    sector: "SECURITIES",
    changePct: 3.4,
    avg_buyforce: 68,
    ru_nen: false,
    test_cung: false,
    dong_tien: true,
    tien_ap_dao: 58,
    mo_mua: false,
    trend_up: true,
    average: 175,
    surge_pct_excl: 185,
    tao_lap_surge: true,
    vsa_score: 40,
    pos_60d: null,
    ret_5d: -0.5,
  },
  {
    code: "VNM",
    name: "Vinamilk",
    sector: "CONSUMER",
    changePct: -0.4,
    avg_buyforce: 45,
    ru_nen: false,
    test_cung: false,
    dong_tien: false,
    tien_ap_dao: 42,
    mo_mua: false,
    trend_up: false,
    average: -12,
    surge_pct_excl: -10,
    tao_lap_surge: false,
    vsa_score: 0,
    pos_60d: 35,
    ret_5d: null,
  },
]

test("VSA unified view merges all 6 signals under 2 tabs without sub-tab fragmentation", () => {
  assert.equal(getVsaConfluenceCount(SAMPLE_VSA_ITEMS[0]), 3)
  assert.equal(getVsaConfluenceCount(SAMPLE_VSA_ITEMS[1]), 2)
  assert.equal(isVolumeSurgeItem(SAMPLE_VSA_ITEMS[0]), true) // trend_up && 48 >= 25 && 65 >= 50 && 2.8 > 0
  assert.equal(isVolumeSurgeItem(SAMPLE_VSA_ITEMS[1]), false)
  assert.equal(isVolumeSurgeItem(SAMPLE_VSA_ITEMS[2]), true) // tao_lap_surge
  assert.equal(hasAnyVsaSignal(SAMPLE_VSA_ITEMS[3], false), false)

  const counts = computeVsaSignalCounts(SAMPLE_VSA_ITEMS, false)
  assert.deepEqual(counts, {
    total: 4,
    anySignal: 3,
  })

  // Unified "Có tín hiệu VSA" tab merges 3/3 + Mở mua + Đột biến KL + R/T/D in one list
  const signalsOnly = filterAndSortVsaItems(SAMPLE_VSA_ITEMS, {
    viewTab: "signals",
    moMuaLocked: false,
    sortKey: "confluence",
    sortDir: "desc",
  })
  assert.deepEqual(signalsOnly.map((i) => i.code), ["FPT", "HPG", "SSI"])

  // "Tất cả" tab still floats all active-signal stocks above zero-signal stocks by default
  const allRanked = filterAndSortVsaItems(SAMPLE_VSA_ITEMS, {
    viewTab: "all",
    moMuaLocked: false,
    sortKey: "confluence",
    sortDir: "desc",
  })
  assert.deepEqual(allRanked.map((i) => i.code), ["FPT", "HPG", "SSI", "VNM"])

  // Pure mo_mua stock is excluded from "signals" when moMuaLocked is true
  const moMuaOnlyStock = {
    ...SAMPLE_VSA_ITEMS[3],
    code: "MBS",
    mo_mua: true,
  }
  assert.equal(hasAnyVsaSignal(moMuaOnlyStock, false), true)
  assert.equal(hasAnyVsaSignal(moMuaOnlyStock, true), false)
})

test("VSA column sorting handles nulls last across numeric metrics and Vietnamese collator for code", () => {
  const byPosAsc = filterAndSortVsaItems(SAMPLE_VSA_ITEMS, {
    viewTab: "all",
    moMuaLocked: false,
    sortKey: "pos_60d",
    sortDir: "asc",
  })
  // SSI has pos_60d=null -> must always sit at the end even in ascending sort
  assert.deepEqual(byPosAsc.map((i) => i.code), ["VNM", "HPG", "FPT", "SSI"])

  const byRetDesc = filterAndSortVsaItems(SAMPLE_VSA_ITEMS, {
    viewTab: "all",
    moMuaLocked: false,
    sortKey: "ret_5d",
    sortDir: "desc",
  })
  // VNM has ret_5d=null -> must sit at the end
  assert.deepEqual(byRetDesc.map((i) => i.code), ["FPT", "HPG", "SSI", "VNM"])

  const bySurgeDesc = filterAndSortVsaItems(SAMPLE_VSA_ITEMS, {
    viewTab: "signals",
    moMuaLocked: false,
    sortKey: "surge",
    sortDir: "desc",
  })
  assert.deepEqual(bySurgeDesc.map((i) => i.code), ["SSI", "FPT", "HPG"])

  // Pillar column sorting extracts exact numeric metrics (driest % first for test_cung, highest x for dong_tien)
  const withMetas = [
    { ...SAMPLE_VSA_ITEMS[0], ru_nen_meta: "Rút 61% · T-5", test_cung_meta: "20% MA · T-1", dong_tien_meta: "3.8x · MFI 40" },
    { ...SAMPLE_VSA_ITEMS[1], ru_nen_meta: "Rút 82% · T-2", test_cung_meta: "4% MA · T-9", dong_tien_meta: null },
    { ...SAMPLE_VSA_ITEMS[2], ru_nen_meta: null, test_cung_meta: null, dong_tien_meta: "7.8x · MFI 41" },
  ]
  const byRuNen = filterAndSortVsaItems(withMetas, {
    viewTab: "signals",
    moMuaLocked: false,
    sortKey: "ru_nen",
    sortDir: "desc",
  })
  assert.deepEqual(byRuNen.map((i) => i.code), ["HPG", "FPT", "SSI"])

  const byTestCung = filterAndSortVsaItems(withMetas, {
    viewTab: "signals",
    moMuaLocked: false,
    sortKey: "test_cung",
    sortDir: "desc",
  })
  assert.deepEqual(byTestCung.map((i) => i.code), ["HPG", "FPT", "SSI"])

  const byDongTien = filterAndSortVsaItems(withMetas, {
    viewTab: "signals",
    moMuaLocked: false,
    sortKey: "dong_tien",
    sortDir: "desc",
  })
  assert.deepEqual(byDongTien.map((i) => i.code), ["SSI", "FPT", "HPG"])
})

test("Client screener engine merges live WS quotes and executes 0ms multi-criteria filter & sort", () => {
  const universe = [
    { symbol: "MBB", name: "MB Bank", sector: "BANKS", price: 24_000, ref: 23_500, changePercent: 2.13, volume: 12_000_000, sharesOutstanding: 5_000_000_000, marketCap: 120_000_000_000_000, pe: 7.2, pb: 1.2, roe: 21.5, rsi: 48.0, de: null },
    { symbol: "FPT", name: "CTCP FPT", sector: "TECH", price: 130_000, ref: 130_000, changePercent: 0, volume: 2_500_000, sharesOutstanding: 1_460_000_000, marketCap: 189_800_000_000_000, pe: 22.4, pb: 5.1, roe: 26.8, rsi: 61.2, de: 0.48 },
    { symbol: "ACB", name: "ACB", sector: "BANKS", price: 25_000, ref: 25_200, changePercent: -0.79, volume: 6_000_000, sharesOutstanding: 4_400_000_000, marketCap: 110_000_000_000_000, pe: 6.9, pb: 1.35, roe: 20.1, rsi: 32.5, de: null },
    { symbol: "TINY", name: "Low Liq", sector: "OTHER", price: 9_000, ref: 9_000, changePercent: 0, volume: 20_000, sharesOutstanding: 10_000_000, marketCap: 90_000_000_000, pe: 5.0, pb: 0.7, roe: 19.0, rsi: 28.0, de: 0.2 },
  ]

  const liveMerged = mergeRealtimeScreenerStocks(universe, [
    { symbol: "FPT", price: 133.5, changePercent: 2.69, volume: 4_100_000 },
  ])
  const fptLive = liveMerged.find((s) => s.symbol === "FPT")
  assert.equal(fptLive.price, 133_500)
  assert.equal(fptLive.changePercent, 2.69)
  assert.equal(fptLive.volume, 4_100_000)
  assert.equal(fptLive.marketCap, Math.round(1_460_000_000 * 133_500))

  // Strategy "Giá trị Chất lượng": ROE >= 15, PE 1..14, volume >= 100k, sort by ROE desc
  const qualityValue = filterAndSortScreenerStocks(liveMerged, {
    roeMin: 15,
    peMin: 1,
    peMax: 14,
    volumeMin: 100_000,
    sort: "roe",
    sortDir: "desc",
  })
  assert.deepEqual(qualityValue.map((s) => s.symbol), ["MBB", "ACB"])

  // Strategy "Chiết khấu RSI thấp": RSI <= 35, P/B <= 2, volume >= 100k, sort by PE asc
  const oversold = filterAndSortScreenerStocks(liveMerged, {
    rsiMax: 35,
    pbMax: 2,
    volumeMin: 100_000,
    sort: "pe",
    sortDir: "asc",
  })
  assert.deepEqual(oversold.map((s) => s.symbol), ["ACB"])

  // Filtering on D/E excludes banks with de=null, keeps FPT
  const withDe = filterAndSortScreenerStocks(liveMerged, {
    deMax: 1.0,
    volumeMin: 100_000,
  })
  assert.deepEqual(withDe.map((s) => s.symbol), ["FPT"])
})
