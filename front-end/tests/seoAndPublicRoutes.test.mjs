import test from "node:test"
import assert from "node:assert/strict"
import { isPublicReadonlyPath, buildSafeNextHref } from "../src/lib/public-routes.ts"
import { classifyAcquisitionSource } from "../src/lib/acquisition-attribution.ts"
import { buildRootEntityJsonLd, serializeJsonLd } from "../src/lib/seo/site.ts"
import {
  buildStockAnswerSummary,
  buildStockFaqs,
  buildStockJsonLd,
  buildStockMarkdown,
  formatDateVi,
  isIndexableStock,
  normalizePercentRatio,
} from "../src/lib/seo/stock-seo-pure.ts"
import {
  buildComparisonAnswerSummary,
  buildComparisonFaqs,
  buildComparisonJsonLd,
  computeRelativeReturnSeries,
  generateTopSectorComparisonPairs,
  parseComparisonPairSlug,
  pickDiverseQuickPairs,
} from "../src/lib/seo/compare-pure.ts"

test("isPublicReadonlyPath allows ungated public workspace routes and protects private routes", () => {
  for (const path of [
    "/stock/FPT",
    "/stock/HPG/md",
    "/tools",
    "/tools/valuation",
    "/tools/compare",
    "/compare",
    "/compare/VCB-vs-BID",
    "/replay",
    "/arena",
    "/agent",
    "/discovery",
    "/sectors",
    "/community",
    "/research",
    "/research?ticker=FPT",
  ]) {
    assert.equal(isPublicReadonlyPath(path), true, `Expected public: ${path}`)
  }

  for (const path of [
    "/research-chat",
    "/research-chat?ticker=FPT",
    "/portfolio",
    "/billing",
    "/trade",
    "/admin",
    "/login",
    "/signup",
    "/",
    "",
  ]) {
    assert.equal(isPublicReadonlyPath(path), false, `Expected gated/non-workspace: ${path}`)
  }
})

test("buildSafeNextHref preserves safe relative targets and blocks open redirects", () => {
  assert.equal(buildSafeNextHref("/login", "/stock/FPT"), "/login?next=%2Fstock%2FFPT")
  assert.equal(buildSafeNextHref("/signup", "/arena"), "/signup?next=%2Farena")
  assert.equal(buildSafeNextHref("/login", "//evil.com"), "/login")
  assert.equal(buildSafeNextHref("/login", "https://evil.com"), "/login")
  assert.equal(buildSafeNextHref("/login", "/login?next=/arena"), "/login")
})

test("isIndexableStock enforces YMYL Quality Gate against thin tickers", () => {
  assert.equal(
    isIndexableStock({
      symbol: "FPT",
      price: 47050,
      marketCap: 88_723_485_838_400,
      pe: 9.62,
      pb: 2.32,
      roe: 26.02,
    }),
    true,
  )

  // Full core triplet (pe + pb + roe + price) qualifies even if marketCap is temporarily missing
  assert.equal(
    isIndexableStock({
      symbol: "FPT",
      price: 45600,
      marketCap: null,
      pe: 9.62,
      pb: 2.32,
      roe: 26.02,
    }),
    true,
  )

  // Missing fundamentals -> must be noindex
  assert.equal(
    isIndexableStock({
      symbol: "THIN",
      price: 12000,
      marketCap: 500_000_000_000,
      pe: null,
      pb: null,
      roe: null,
    }),
    false,
  )

  // Zero price or cap -> must be noindex
  assert.equal(
    isIndexableStock({
      symbol: "ZERO",
      price: 0,
      marketCap: 1_000_000_000,
      pe: 10,
    }),
    false,
  )

  // Invalid symbol
  assert.equal(
    isIndexableStock({
      symbol: "../../etc",
      price: 10000,
      marketCap: 1_000_000_000,
      pe: 10,
    }),
    false,
  )
})

test("formatDateVi formats ISO dates cleanly in Vietnamese dd/MM/yyyy", () => {
  assert.equal(formatDateVi("2026-12-03T00:00:00.000Z"), "03/12/2026")
  assert.equal(formatDateVi("2026-12-18"), "18/12/2026")
  assert.equal(formatDateVi(null), "—")
})

test("classifyAcquisitionSource identifies AI search, organic, social, MCP/GitHub, and direct visits", () => {
  assert.deepEqual(
    classifyAcquisitionSource({ referrer: "https://chatgpt.com/c/123", landingPath: "/stock/PTB" }),
    { channel: "ai_search", platform: "chatgpt", landingRoute: "/stock/PTB", utmSource: undefined },
  )
  assert.deepEqual(
    classifyAcquisitionSource({ referrer: "https://www.perplexity.ai/search/abc", landingPath: "/arena" }),
    { channel: "ai_search", platform: "perplexity", landingRoute: "/arena", utmSource: undefined },
  )
  assert.deepEqual(
    classifyAcquisitionSource({ referrer: "https://gemini.google.com/app", landingPath: "/stock/FPT" }),
    { channel: "ai_search", platform: "gemini", landingRoute: "/stock/FPT", utmSource: undefined },
  )
  assert.deepEqual(
    classifyAcquisitionSource({ referrer: "https://claude.ai/chat/1", landingPath: "/agent" }),
    { channel: "ai_search", platform: "claude", landingRoute: "/agent", utmSource: undefined },
  )
  assert.deepEqual(
    classifyAcquisitionSource({ referrer: "", search: "?utm_source=mcp", landingPath: "/stock/FPT" }),
    { channel: "developer", platform: "mcp", landingRoute: "/stock/FPT", utmSource: "mcp" },
  )
  assert.deepEqual(
    classifyAcquisitionSource({ referrer: "https://www.youtube.com/watch?v=xyz", landingPath: "/arena" }),
    { channel: "social", platform: "youtube", landingRoute: "/arena", utmSource: undefined },
  )
  assert.deepEqual(
    classifyAcquisitionSource({ referrer: "https://aiinvest.cloud/discovery", landingPath: "/stock/FPT", ownHost: "aiinvest.cloud" }),
    { channel: "direct", platform: "direct", landingRoute: "/stock/FPT" },
  )
})

test("normalizePercentRatio handles both percentage and decimal ROE inputs", () => {
  assert.equal(normalizePercentRatio(26.02, 0.2602), 26.02)
  assert.equal(normalizePercentRatio(null, 0.2602), 26.02)
  assert.equal(normalizePercentRatio(null, 18.5), 18.5)
  assert.equal(normalizePercentRatio(null, null), null)
})

test("SEO/GEO generators produce disambiguated Entity JSON-LD, FAQPage, and Markdown", () => {
  const rootLd = buildRootEntityJsonLd()
  const serialized = serializeJsonLd(rootLd)
  assert.match(serialized, /AIInvest Việt Nam/)
  assert.match(serialized, /Vietnam/)
  assert.equal(serializeJsonLd({ x: "<script>" }).includes("<script>"), false)

  const sampleDossier = {
    symbol: "FPT",
    exists: true,
    indexable: true,
    companyName: "CTCP FPT",
    exchange: "HOSE",
    sectorCode: "TECHNOLOGY",
    sectorLabel: "Công nghệ thông tin",
    industryLabel: "Công nghệ và thông tin",
    asOf: "2026-12-18",
    lastUpdate: "2026-12-18T15:00:00+07:00",
    price: 47050,
    refPrice: 47750,
    ceilingPrice: 51000,
    floorPrice: 44450,
    change: -700,
    changePct: -1.47,
    volume: 8062600,
    marketCap: 88_723_485_838_400,
    sharesOutstanding: 1_885_727_648,
    pe: 9.62,
    pb: 2.32,
    roePct: 26.02,
    roaPct: 13.46,
    debtToEquity: 0.71,
    rsi14: 54.3,
    signal: "THEO DÕI",
    fundamentals: {
      income_statement: {
        period: "2026-09-30",
        revenue: 13_823_172_315_922,
        gross_profit: 4_264_341_695_286,
        operating_income: 3_026_965_833_429,
        net_income: 2_729_313_537_249,
        ebitda: 3_247_317_732_169,
      },
      balance_sheet: {
        period: "2026-09-30",
        total_assets: 75_329_492_718_303,
        total_liabilities: 31_290_111_378_462,
        total_equity: 44_039_381_339_841,
        cash_and_equivalents: 5_219_553_844_688,
      },
      cash_flow: { period: "2026-09-30", CFO: 2_097_643_895_402 },
    },
    factorScores: {
      value_score: 57.9,
      momentum_score: 44.8,
      quality_score: 20.4,
      low_vol_score: 63.8,
      size_score: 86.5,
      growth_score: 68.5,
      dividend_score: 33.3,
      total_factor_score: 50.1,
      factor_percentile: 50,
    },
    dividends: [{ exDate: "2026-11-27", type: "DIVIDEND", value: 1000, note: "Đợt 1 2026" }],
    foreignFlow: { net_foreign_qty: -100000, net_foreign_value: -2_500_000_000, foreign_ownership_pct: 22, room_foreign: 27 },
    news: [],
    sentiment: null,
    peers: [{ symbol: "CMG", name: "CTCP Tập đoàn Công nghệ CMC", price: 42000, pe: 18.2, pb: 3.1, roe: 15.4, marketCap: 8_000_000_000_000 }],
    sectorMedianPe: 18.2,
    sectorMedianRoe: 15.4,
    aiFund: { navVnd: 1_012_084_011, totalReturnPct: 1.21, positionCount: 2, holdings: ["NAB", "CTG"] },
    heldByAiFund: false,
  }

  const summary = buildStockAnswerSummary(sampleDossier)
  assert.match(summary, /FPT/)
  assert.match(summary, /47\.050 ₫/)
  assert.match(summary, /7-Factor/)

  const faqs = buildStockFaqs(sampleDossier)
  assert.ok(faqs.length >= 4)

  const stockLd = buildStockJsonLd(sampleDossier, faqs)
  assert.equal(stockLd["@graph"].length, 4)

  const md = buildStockMarkdown(sampleDossier)
  assert.match(md, /^# FPT — CTCP FPT \(HOSE\)/)
  assert.match(md, /## Điểm định lượng 7-Factor/)
  assert.match(md, /\[CMG — CTCP Tập đoàn Công nghệ CMC\]/)
})

test("compare-pure parses pair slugs, generates DB sector pairs, aligns relative returns, and builds GEO JSON-LD", () => {
  assert.deepEqual(parseComparisonPairSlug("vcb-vs-bid"), ["VCB", "BID"])
  assert.deepEqual(parseComparisonPairSlug("FPT-vs-CMG"), ["FPT", "CMG"])
  assert.equal(parseComparisonPairSlug("VCB-vs-VCB"), null)
  assert.equal(parseComparisonPairSlug("VCB-BID"), null)
  assert.equal(parseComparisonPairSlug("../../etc-vs-FPT"), null)

  const pairs = generateTopSectorComparisonPairs([
    { symbol: "VCB", sector: "BANK", price: 65000, marketCap: 500_000_000_000_000 },
    { symbol: "BID", sector: "BANK", price: 45000, marketCap: 300_000_000_000_000 },
    { symbol: "MBB", sector: "BANK", price: 24000, marketCap: 150_000_000_000_000 },
    { symbol: "FPT", sector: "TECH", price: 110000, marketCap: 160_000_000_000_000 },
    { symbol: "CMG", sector: "TECH", price: 42000, marketCap: 8_000_000_000_000 },
    { symbol: "ZERO", sector: "BANK", price: 0, marketCap: 999_000_000_000_000 },
    { symbol: "NOSEC", sector: "", price: 20000, marketCap: 999_000_000_000_000 },
  ])
  assert.equal(pairs[0]?.slug, "VCB-vs-BID")
  assert.ok(pairs.some((p) => p.slug === "FPT-vs-CMG"))
  assert.equal(pairs.some((p) => p.symbolA === "ZERO" || p.symbolB === "ZERO"), false)
  assert.equal(pairs.some((p) => p.symbolA === "NOSEC" || p.symbolB === "NOSEC"), false)

  const diverse = pickDiverseQuickPairs(pairs, 2)
  assert.equal(diverse.length, 2)
  assert.notEqual(diverse[0].sector, diverse[1].sector)

  const rel = computeRelativeReturnSeries(
    [
      { date: "2026-01-02", close: 100 },
      { date: "2026-01-03", close: 110 },
      { date: "2026-01-06", close: 120 },
    ],
    [
      { date: "2026-01-02", close: 50_000 },
      { date: "2026-01-06", close: 55_000 },
    ],
  )
  assert.equal(rel.length, 2)
  assert.equal(rel[0]?.pctA, 0)
  assert.equal(rel[0]?.pctB, 0)
  assert.equal(Math.round(rel[1].pctA), 20)
  assert.equal(Math.round(rel[1].pctB), 10)
  assert.equal(rel[0]?.priceA, 100_000)

  const dossierA = {
    symbol: "VCB",
    exists: true,
    indexable: true,
    companyName: "Ngân hàng TMCP Ngoại thương Việt Nam",
    exchange: "HOSE",
    sectorCode: "BANK",
    sectorLabel: "Ngân hàng",
    industryLabel: "Ngân hàng",
    asOf: "2026-12-18",
    lastUpdate: null,
    price: 65000,
    refPrice: 64500,
    ceilingPrice: 69000,
    floorPrice: 60000,
    change: 500,
    changePct: 0.78,
    volume: 2_000_000,
    marketCap: 500_000_000_000_000,
    sharesOutstanding: null,
    pe: 12.5,
    pb: 2.1,
    roePct: 18.2,
    roaPct: 1.8,
    debtToEquity: null,
    rsi14: 55,
    signal: null,
    fundamentals: null,
    factorScores: { total_factor_score: 72.4 },
    dividends: [],
    foreignFlow: null,
    news: [],
    sentiment: null,
    peers: [],
    sectorMedianPe: 10.5,
    sectorMedianRoe: 17.0,
    aiFund: null,
    heldByAiFund: false,
  }
  const dossierB = {
    ...dossierA,
    symbol: "BID",
    companyName: "Ngân hàng TMCP Đầu tư và Phát triển Việt Nam",
    price: 45000,
    pe: 10.8,
    pb: 1.9,
    roePct: 16.5,
    marketCap: 300_000_000_000_000,
    factorScores: { total_factor_score: 64.1 },
  }

  const cmpSummary = buildComparisonAnswerSummary(dossierA, dossierB, 14.2, 8.6)
  assert.match(cmpSummary, /AIInvest Việt Nam/)
  assert.match(cmpSummary, /VCB/)
  assert.match(cmpSummary, /BID/)

  const cmpFaqs = buildComparisonFaqs(dossierA, dossierB, 14.2, 8.6)
  assert.equal(cmpFaqs.length, 3)

  const cmpLd = buildComparisonJsonLd(dossierA, dossierB, "https://aiinvest.cloud", cmpFaqs)
  assert.equal(cmpLd["@graph"].length, 3)
  assert.match(serializeJsonLd(cmpLd), /Dataset/)
  assert.match(serializeJsonLd(cmpLd), /FAQPage/)
})
