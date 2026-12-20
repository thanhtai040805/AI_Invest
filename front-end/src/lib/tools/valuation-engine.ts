export interface ValuationInput {
  price: number
  pe: number | null
  pb: number | null
  roePct: number | null
  sectorCode?: string | null
  targetPe: number
  targetPb: number
  /** Expected annual EPS / book growth rate (%) for 2-stage / justified P/B models */
  expectedGrowthPct?: number
  /** Investor required rate of return / cost of equity (%) */
  requiredReturnPct?: number
}

export interface ValuationScenario {
  id: "bear" | "base" | "bull"
  label: string
  fairValue: number
  upsidePct: number
}

export interface SensitivityCell {
  rowValue: number
  colValue: number
  fairValue: number
  upsidePct: number
}

export interface ValuationResult {
  isBankModel: boolean
  impliedEps: number | null
  impliedBvps: number | null
  peFairValue: number | null
  pbFairValue: number | null
  grahamFairValue: number | null
  justifiedPbMultiple: number | null
  justifiedPbFairValue: number | null
  growthFairValue: number | null
  blendedFairValue: number | null
  upsidePct: number | null
  marginOfSafetyPct: number | null
  scenarios: ValuationScenario[]
  sensitivityRows: number[]
  sensitivityCols: number[]
  sensitivityGrid: SensitivityCell[][]
  verdict: "UNDERVALUED" | "FAIR" | "OVERVALUED" | "INSUFFICIENT_DATA"
}

export interface BacktestCandle {
  date: string
  close: number
  volume?: number
}

export interface BacktestPoint {
  date: string
  close: number
  navVnd: number
  investedVnd: number
  returnPct: number
  drawdownPct: number
  savingsNavVnd: number
  benchmarkNavVnd: number | null
}

export interface BacktestSummary {
  strategy: "lump_sum" | "dca_monthly"
  points: BacktestPoint[]
  startDate: string
  endDate: string
  startPrice: number
  endPrice: number
  avgCostPrice: number
  totalShares: number
  totalInvestedVnd: number
  endingCapitalVnd: number
  netProfitVnd: number
  totalReturnPct: number
  cagrPct: number
  maxDrawdownPct: number
  returnToDdRatio: number | null
  annualizedVolatilityPct: number
  winDayPct: number
  bestDayPct: number
  worstDayPct: number
  savingsEndingVnd: number
  alphaVsSavingsPct: number
  benchmarkReturnPct: number | null
  alphaVsBenchmarkPct: number | null
  sessions: number
}

function pos(val: number | null | undefined): number | null {
  return typeof val === "number" && Number.isFinite(val) && val > 0 ? val : null
}

export function isBankSector(sectorCode: string | null | undefined): boolean {
  if (!sectorCode) return false
  const upper = sectorCode.trim().toUpperCase()
  return upper === "BANK" || upper === "BANKS" || upper.includes("NGÂN HÀNG")
}

/**
 * Sector-aware Vietnam HOSE valuation engine:
 * - Banks (VCB, MBB, TCB, CTG...): Justified P/B = (ROE - g) / (r - g) + Sector P/B + P/E anchor.
 *   (Graham Number is intentionally omitted for banks because financial leverage distorts book/earnings multiples.)
 * - Non-Banks (FPT, PTB, HPG, MWG...): Target P/E + Target P/B + Benjamin Graham Number + 2-Stage Growth anchor.
 */
export function computeStockValuation(input: ValuationInput): ValuationResult {
  const price = pos(input.price)
  const rawPe = pos(input.pe)
  const pe = rawPe != null && rawPe < 200 ? rawPe : null
  const rawPb = pos(input.pb)
  const pb = rawPb != null && rawPb < 50 ? rawPb : null
  const roePct =
    typeof input.roePct === "number" && Number.isFinite(input.roePct) ? input.roePct : null
  const targetPe = pos(input.targetPe) ?? 12
  const targetPb = pos(input.targetPb) ?? 1.6
  const growthPct = Number.isFinite(input.expectedGrowthPct)
    ? Math.max(0, Math.min(25, Number(input.expectedGrowthPct)))
    : 10
  const reqReturnPct = Number.isFinite(input.requiredReturnPct)
    ? Math.max(8, Math.min(22, Number(input.requiredReturnPct)))
    : 13
  const isBankModel = isBankSector(input.sectorCode)

  if (!price) {
    return {
      isBankModel,
      impliedEps: null,
      impliedBvps: null,
      peFairValue: null,
      pbFairValue: null,
      grahamFairValue: null,
      justifiedPbMultiple: null,
      justifiedPbFairValue: null,
      growthFairValue: null,
      blendedFairValue: null,
      upsidePct: null,
      marginOfSafetyPct: null,
      scenarios: [],
      sensitivityRows: [],
      sensitivityCols: [],
      sensitivityGrid: [],
      verdict: "INSUFFICIENT_DATA",
    }
  }

  const impliedEps = pe ? price / pe : null
  const impliedBvps = pb ? price / pb : null

  const peFairValue = impliedEps ? impliedEps * targetPe : null
  const pbFairValue = impliedBvps ? impliedBvps * targetPb : null
  const grahamFairValue =
    !isBankModel && impliedEps && impliedBvps
      ? Math.sqrt(22.5 * impliedEps * impliedBvps)
      : null

  // Gordon Growth Justified P/B = (ROE - g_terminal) / (r - g_terminal), terminal g capped at min(growth, 7%, r - 2.5%)
  const gTerminal = Math.min(growthPct * 0.5, 7, reqReturnPct - 2.5)
  const justifiedPbMultiple =
    roePct != null && roePct > gTerminal && reqReturnPct > gTerminal
      ? Math.max(0.4, Math.min(6.0, (roePct - gTerminal) / (reqReturnPct - gTerminal)))
      : null
  const justifiedPbFairValue =
    impliedBvps && justifiedPbMultiple ? impliedBvps * justifiedPbMultiple : null

  // 3-year forward EPS compounded at expectedGrowthPct, discounted back to present at reqReturnPct
  const growthFairValue =
    !isBankModel && impliedEps
      ? impliedEps *
        Math.pow(1 + growthPct / 100, 3) *
        targetPe /
        Math.pow(1 + reqReturnPct / 100, 3)
      : null

  const anchors = (
    isBankModel
      ? [pbFairValue, justifiedPbFairValue, peFairValue]
      : [peFairValue, pbFairValue, grahamFairValue, growthFairValue]
  ).filter((v): v is number => v != null && Number.isFinite(v) && v > 0)

  if (anchors.length === 0) {
    return {
      isBankModel,
      impliedEps,
      impliedBvps,
      peFairValue,
      pbFairValue,
      grahamFairValue,
      justifiedPbMultiple,
      justifiedPbFairValue,
      growthFairValue,
      blendedFairValue: null,
      upsidePct: null,
      marginOfSafetyPct: null,
      scenarios: [],
      sensitivityRows: [],
      sensitivityCols: [],
      sensitivityGrid: [],
      verdict: "INSUFFICIENT_DATA",
    }
  }

  const blendedFairValue = anchors.reduce((sum, v) => sum + v, 0) / anchors.length
  const upsidePct = ((blendedFairValue - price) / price) * 100
  const marginOfSafetyPct = ((blendedFairValue - price) / blendedFairValue) * 100

  const bearVal = Math.min(...anchors, blendedFairValue * 0.85)
  const bullVal = Math.max(...anchors, blendedFairValue * 1.15)
  const scenarios: ValuationScenario[] = [
    { id: "bear", label: "Thận trọng", fairValue: bearVal, upsidePct: ((bearVal - price) / price) * 100 },
    { id: "base", label: "Cơ sở", fairValue: blendedFairValue, upsidePct },
    { id: "bull", label: "Lạc quan", fairValue: bullVal, upsidePct: ((bullVal - price) / price) * 100 },
  ]

  // 5x5 Sensitivity Matrix
  // - Non-Bank: Rows = EPS growth % [-4, -2, 0, +3, +6] around expectedGrowthPct, Cols = Target P/E steps
  // - Bank: Rows = ROE % steps around current ROE, Cols = Cost of equity r% [11, 12, 13, 14, 15]
  let sensitivityRows: number[] = []
  let sensitivityCols: number[] = []
  let sensitivityGrid: SensitivityCell[][] = []

  if (isBankModel && impliedBvps && roePct != null) {
    const baseRoe = Math.max(8, Math.round(roePct))
    sensitivityRows = [baseRoe - 4, baseRoe - 2, baseRoe, baseRoe + 2, baseRoe + 4].map((v) =>
      Math.max(4, v),
    )
    sensitivityCols = [11, 12, 13, 14, 15]
    sensitivityGrid = sensitivityRows.map((rowRoe) =>
      sensitivityCols.map((colR) => {
        const gt = Math.min(6, colR - 2.5)
        const mult = Math.max(0.4, Math.min(6, (rowRoe - gt) / (colR - gt)))
        const fv = impliedBvps * mult
        return {
          rowValue: rowRoe,
          colValue: colR,
          fairValue: fv,
          upsidePct: ((fv - price) / price) * 100,
        }
      }),
    )
  } else if (impliedEps) {
    const gBase = Math.round(growthPct)
    sensitivityRows = [
      Math.max(0, gBase - 6),
      Math.max(0, gBase - 3),
      gBase,
      gBase + 3,
      gBase + 6,
    ]
    const peStep = Math.max(1, Math.round(targetPe * 0.15))
    sensitivityCols = [
      Math.max(4, Number((targetPe - peStep * 2).toFixed(1))),
      Math.max(5, Number((targetPe - peStep).toFixed(1))),
      Number(targetPe.toFixed(1)),
      Number((targetPe + peStep).toFixed(1)),
      Number((targetPe + peStep * 2).toFixed(1)),
    ]
    sensitivityGrid = sensitivityRows.map((rowG) =>
      sensitivityCols.map((colPe) => {
        // 1-year forward EPS * Target P/E
        const fv = impliedEps * (1 + rowG / 100) * colPe
        return {
          rowValue: rowG,
          colValue: colPe,
          fairValue: fv,
          upsidePct: ((fv - price) / price) * 100,
        }
      }),
    )
  }

  const verdict: ValuationResult["verdict"] =
    upsidePct >= 15 ? "UNDERVALUED" : upsidePct <= -15 ? "OVERVALUED" : "FAIR"

  return {
    isBankModel,
    impliedEps,
    impliedBvps,
    peFairValue,
    pbFairValue,
    grahamFairValue,
    justifiedPbMultiple,
    justifiedPbFairValue,
    growthFairValue,
    blendedFairValue,
    upsidePct,
    marginOfSafetyPct,
    scenarios,
    sensitivityRows,
    sensitivityCols,
    sensitivityGrid,
    verdict,
  }
}

export function normalizeOhlcvPriceVnd(rawClose: number, seriesMax: number): number {
  if (!Number.isFinite(rawClose) || rawClose <= 0) return 0
  return seriesMax > 0 && seriesMax < 500 ? rawClose * 1000 : rawClose
}

const DEFAULT_ANNUAL_SAVINGS_RATE_PCT = 6
const SESSIONS_PER_YEAR = 250
const SESSIONS_PER_MONTH = 21

/**
 * Selects top quick-pick HOSE tickers directly from the live DB universe,
 * prioritizing largest market cap / liquidity while encouraging sector diversity.
 */
export function pickTopLiquidSymbols(
  stocks: ReadonlyArray<{
    symbol: string
    sector?: string | null
    marketCap?: number | null
    volume?: number | null
    price?: number | null
  }>,
  count = 8,
): string[] {
  const valid = stocks
    .filter((s) => s && s.symbol && Number(s.price ?? 0) > 0)
    .sort((a, b) => {
      const capDiff = Number(b.marketCap ?? 0) - Number(a.marketCap ?? 0)
      if (capDiff !== 0) return capDiff
      return Number(b.volume ?? 0) - Number(a.volume ?? 0)
    })

  const picked: string[] = []
  const seen = new Set<string>()
  const sectorCounts = new Map<string, number>()

  // First pass: at most 2 leaders per sector for broad market coverage
  for (const s of valid) {
    if (picked.length >= count) break
    const sym = s.symbol.toUpperCase()
    if (seen.has(sym)) continue
    const sec = (s.sector || "OTHER").toUpperCase()
    const c = sectorCounts.get(sec) ?? 0
    if (c >= 2) continue
    seen.add(sym)
    sectorCounts.set(sec, c + 1)
    picked.push(sym)
  }

  // Second pass: fill remaining slots by cap/volume if universe is narrow
  for (const s of valid) {
    if (picked.length >= count) break
    const sym = s.symbol.toUpperCase()
    if (seen.has(sym)) continue
    seen.add(sym)
    picked.push(sym)
  }

  return picked
}

/**
 * Simulates either:
 * - `lump_sum`: deploying `totalCapitalVnd` on day 1
 * - `dca_monthly`: deploying equal tranches every 21 HOSE sessions (~1 trading month)
 * Includes configurable savings rate benchmark + optional VN-Index comparison, CAGR, Volatility, and MaxDD.
 */
export function computeBacktestSimulation(
  rawCandles: BacktestCandle[],
  totalCapitalVnd: number,
  windowSessions: number,
  strategy: "lump_sum" | "dca_monthly" = "lump_sum",
  benchmarkCandles: BacktestCandle[] = [],
  annualSavingsRatePct = DEFAULT_ANNUAL_SAVINGS_RATE_PCT,
): BacktestSummary | null {
  const capital = pos(totalCapitalVnd) ?? 1_000_000_000
  const cleaned = rawCandles
    .filter((c) => c && typeof c.date === "string" && Number.isFinite(c.close) && c.close > 0)
    .sort((a, b) => a.date.localeCompare(b.date))

  if (cleaned.length < 2) return null

  const slice = cleaned.slice(-Math.max(2, windowSessions))
  const maxRaw = Math.max(...slice.map((c) => c.close))
  const normalized = slice.map((c) => ({
    date: c.date.slice(0, 10),
    close: normalizeOhlcvPriceVnd(c.close, maxRaw),
  }))

  const startPrice = normalized[0]!.close
  if (startPrice <= 0) return null

  // Align optional benchmark (e.g. VNINDEX) by date
  const benchMap = new Map<string, number>()
  for (const b of benchmarkCandles) {
    if (b && typeof b.date === "string" && Number.isFinite(b.close) && b.close > 0) {
      benchMap.set(b.date.slice(0, 10), b.close)
    }
  }
  const firstBenchClose = benchMap.get(normalized[0]!.date) ?? null

  // Determine DCA schedule indices (every 21 sessions)
  const dcaIndices = new Set<number>()
  if (strategy === "dca_monthly") {
    for (let i = 0; i < normalized.length; i += SESSIONS_PER_MONTH) {
      dcaIndices.add(i)
    }
  } else {
    dcaIndices.add(0)
  }
  const trancheVnd = capital / Math.max(1, dcaIndices.size)
  const safeSavingsRate = Number.isFinite(annualSavingsRatePct)
    ? Math.max(0, Math.min(25, annualSavingsRatePct)) / 100
    : DEFAULT_ANNUAL_SAVINGS_RATE_PCT / 100
  const dailySavingsFactor = Math.pow(1 + safeSavingsRate, 1 / SESSIONS_PER_YEAR)

  let shares = 0
  let totalInvested = 0
  let savingsNav = 0
  let benchUnits = 0
  let peakReturnRatio = 1
  let maxDrawdownPct = 0
  let bestDayPct = Number.NEGATIVE_INFINITY
  let worstDayPct = Number.POSITIVE_INFINITY
  let upDays = 0
  const dailyReturns: number[] = []
  let lastBenchClose = firstBenchClose

  const points: BacktestPoint[] = normalized.map((c, idx) => {
    const benchClose = benchMap.get(c.date) ?? lastBenchClose
    if (benchClose != null) lastBenchClose = benchClose

    if (idx > 0) {
      savingsNav *= dailySavingsFactor
      const prevClose = normalized[idx - 1]!.close
      if (prevClose > 0) {
        const dayRet = (c.close - prevClose) / prevClose
        dailyReturns.push(dayRet)
        const dayPct = dayRet * 100
        if (dayPct > 0) upDays += 1
        if (dayPct > bestDayPct) bestDayPct = dayPct
        if (dayPct < worstDayPct) worstDayPct = dayPct
      }
    }

    if (dcaIndices.has(idx)) {
      totalInvested += trancheVnd
      shares += trancheVnd / c.close
      savingsNav += trancheVnd
      if (benchClose != null && benchClose > 0) {
        benchUnits += trancheVnd / benchClose
      }
    }

    const navVnd = shares * c.close
    const ratio = totalInvested > 0 ? navVnd / totalInvested : 1
    if (ratio > peakReturnRatio) peakReturnRatio = ratio
    const ddPct = peakReturnRatio > 0 ? ((ratio - peakReturnRatio) / peakReturnRatio) * 100 : 0
    if (ddPct < maxDrawdownPct) maxDrawdownPct = ddPct

    const benchmarkNavVnd =
      benchUnits > 0 && benchClose != null && benchClose > 0 ? benchUnits * benchClose : null

    return {
      date: c.date,
      close: c.close,
      navVnd,
      investedVnd: totalInvested,
      returnPct: (ratio - 1) * 100,
      drawdownPct: ddPct,
      savingsNavVnd: savingsNav,
      benchmarkNavVnd,
    }
  })

  const last = points[points.length - 1]!
  const years = Math.max(0.05, (points.length - 1) / SESSIONS_PER_YEAR)
  const finalRatio = totalInvested > 0 ? last.navVnd / totalInvested : 1
  const cagrPct = (Math.pow(Math.max(0.01, finalRatio), 1 / years) - 1) * 100

  let annualizedVolatilityPct = 0
  if (dailyReturns.length >= 2) {
    const mean = dailyReturns.reduce((s, r) => s + r, 0) / dailyReturns.length
    const variance =
      dailyReturns.reduce((s, r) => s + (r - mean) * (r - mean), 0) / (dailyReturns.length - 1)
    annualizedVolatilityPct = Math.sqrt(Math.max(0, variance)) * Math.sqrt(SESSIONS_PER_YEAR) * 100
  }

  const savingsReturnPct =
    totalInvested > 0 ? ((last.savingsNavVnd - totalInvested) / totalInvested) * 100 : 0
  const benchmarkReturnPct =
    last.benchmarkNavVnd != null && totalInvested > 0
      ? ((last.benchmarkNavVnd - totalInvested) / totalInvested) * 100
      : null

  return {
    strategy,
    points,
    startDate: points[0]!.date,
    endDate: last.date,
    startPrice,
    endPrice: last.close,
    avgCostPrice: shares > 0 ? totalInvested / shares : startPrice,
    totalShares: shares,
    totalInvestedVnd: totalInvested,
    endingCapitalVnd: last.navVnd,
    netProfitVnd: last.navVnd - totalInvested,
    totalReturnPct: last.returnPct,
    cagrPct,
    maxDrawdownPct,
    returnToDdRatio:
      maxDrawdownPct < -0.1 ? Number((last.returnPct / Math.abs(maxDrawdownPct)).toFixed(2)) : null,
    annualizedVolatilityPct,
    winDayPct: dailyReturns.length > 0 ? (upDays / dailyReturns.length) * 100 : 0,
    bestDayPct: Number.isFinite(bestDayPct) ? bestDayPct : 0,
    worstDayPct: Number.isFinite(worstDayPct) ? worstDayPct : 0,
    savingsEndingVnd: last.savingsNavVnd,
    alphaVsSavingsPct: last.returnPct - savingsReturnPct,
    benchmarkReturnPct,
    alphaVsBenchmarkPct:
      benchmarkReturnPct != null ? last.returnPct - benchmarkReturnPct : null,
    sessions: points.length,
  }
}

/** Backwards-compatible alias kept for existing callers/tests. */
export function computeBuyAndHoldBacktest(
  rawCandles: BacktestCandle[],
  initialCapitalVnd: number,
  windowSessions: number,
): BacktestSummary | null {
  return computeBacktestSimulation(rawCandles, initialCapitalVnd, windowSessions, "lump_sum")
}

export type OpportunityPlaybook =
  | "sector_discount"
  | "magic_formula"
  | "bank_justified_pb"
  | "graham_mos"

export interface OpportunityInputStock {
  symbol: string
  name?: string | null
  sector?: string | null
  price?: number | null
  changePercent?: number | null
  volume?: number | null
  marketCap?: number | null
  pe?: number | null
  pb?: number | null
  roe?: number | null
}

export interface ValuationOpportunityItem {
  symbol: string
  name: string
  sector: string
  price: number
  changePercent: number | null
  pe: number | null
  pb: number | null
  roe: number | null
  marketCap: number | null
  sectorMedianPe: number | null
  sectorMedianPb: number | null
  sectorMedianRoe: number | null
  peDiscountVsSectorPct: number | null
  pbDiscountVsSectorPct: number | null
  justifiedPb: number | null
  grahamValueVnd: number | null
  fairValueVnd: number
  upsidePct: number
  marginOfSafetyPct: number
  eyRank: number | null
  roeRank: number | null
  magicCombinedRank: number | null
}

export interface ValuationOpportunityScan {
  sectorDiscount: ValuationOpportunityItem[]
  magicFormula: ValuationOpportunityItem[]
  bankJustifiedPb: ValuationOpportunityItem[]
  grahamMos: ValuationOpportunityItem[]
}

function medianNum(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

function isFinancialSector(sectorCode: string | null | undefined): boolean {
  if (!sectorCode) return false
  const upper = sectorCode.trim().toUpperCase()
  return (
    isBankSector(upper) ||
    upper === "FINANCIAL_SERVICES" ||
    upper === "INSURANCE" ||
    upper.includes("CHỨNG KHOÁN") ||
    upper.includes("BẢO HIỂM")
  )
}

export interface ValuationOpportunityOptions {
  bankCostOfEquityPct?: number
  bankTerminalGrowthPct?: number
}

/**
 * Cross-sectional HOSE Valuation Opportunity Scanner.
 * Computes derived intrinsic value models NOT available in the raw /discovery screener:
 * 1. Sector Relative Value (P/E & P/B discount vs own sector median + ROE >= sector median)
 * 2. Magic Formula VN (Joel Greenblatt: Rank(Earnings Yield) + Rank(ROE))
 * 3. Bank Justified P/B = (ROE - g) / (r - g) vs Market P/B
 * 4. Benjamin Graham Margin of Safety = (sqrt(22.5 * EPS * BVPS) - Price) / Graham (non-financials)
 */
export function scanValuationOpportunities(
  stocks: OpportunityInputStock[],
  options: ValuationOpportunityOptions = {},
): ValuationOpportunityScan {
  const bankR = Number.isFinite(options.bankCostOfEquityPct)
    ? Math.max(9, Math.min(20, Number(options.bankCostOfEquityPct)))
    : 13
  const bankG = Number.isFinite(options.bankTerminalGrowthPct)
    ? Math.max(1, Math.min(bankR - 2, Number(options.bankTerminalGrowthPct)))
    : 5
  // 1. Compute sector medians from valid stocks per sector
  const sectorBuckets = new Map<string, { pe: number[]; pb: number[]; roe: number[] }>()
  for (const s of stocks) {
    const sec = (s.sector || "").trim()
    if (!sec) continue
    let bucket = sectorBuckets.get(sec)
    if (!bucket) {
      bucket = { pe: [], pb: [], roe: [] }
      sectorBuckets.set(sec, bucket)
    }
    if (typeof s.pe === "number" && Number.isFinite(s.pe) && s.pe > 1 && s.pe < 120) {
      bucket.pe.push(s.pe)
    }
    if (typeof s.pb === "number" && Number.isFinite(s.pb) && s.pb > 0.1 && s.pb < 20) {
      bucket.pb.push(s.pb)
    }
    if (typeof s.roe === "number" && Number.isFinite(s.roe) && s.roe > -50 && s.roe < 150) {
      bucket.roe.push(s.roe)
    }
  }

  const sectorStats = new Map<
    string,
    { medPe: number | null; medPb: number | null; medRoe: number | null }
  >()
  for (const [sec, b] of sectorBuckets.entries()) {
    sectorStats.set(sec, {
      medPe: medianNum(b.pe),
      medPb: medianNum(b.pb),
      medRoe: medianNum(b.roe),
    })
  }

  const normalized = stocks
    .filter((s) => {
      const p = pos(s.price)
      return p != null && p > 0
    })
    .map((s) => {
      const rawPrice = Number(s.price)
      const price = rawPrice < 500 ? Math.round(rawPrice * 1000) : Math.round(rawPrice)
      const pe = pos(s.pe) != null && Number(s.pe) < 150 ? Number(s.pe) : null
      const pb = pos(s.pb) != null && Number(s.pb) < 30 ? Number(s.pb) : null
      const roe =
        typeof s.roe === "number" && Number.isFinite(s.roe) && s.roe > -80 && s.roe < 150
          ? s.roe
          : null
      const sector = (s.sector || "").trim()
      const st = sectorStats.get(sector) ?? { medPe: null, medPb: null, medRoe: null }
      const impliedEps = pe ? price / pe : null
      const impliedBvps = pb ? price / pb : null
      const grahamValueVnd =
        !isFinancialSector(sector) && impliedEps && impliedBvps
          ? Math.sqrt(22.5 * impliedEps * impliedBvps)
          : null
      // Bank Justified P/B: (ROE - g) / (r - g)
      const justifiedPb =
        isBankSector(sector) && roe != null && roe > bankG + 0.5
          ? Math.max(0.5, Math.min(4.5, (roe - bankG) / (bankR - bankG)))
          : null

      return {
        symbol: String(s.symbol || "").toUpperCase(),
        name: (s.name || s.symbol || "").trim(),
        sector,
        price,
        changePercent:
          typeof s.changePercent === "number" && Number.isFinite(s.changePercent)
            ? s.changePercent
            : null,
        volume: typeof s.volume === "number" && Number.isFinite(s.volume) ? s.volume : 0,
        marketCap: pos(s.marketCap),
        pe,
        pb,
        roe,
        impliedEps,
        impliedBvps,
        grahamValueVnd,
        justifiedPb,
        sectorMedianPe: st.medPe,
        sectorMedianPb: st.medPb,
        sectorMedianRoe: st.medRoe,
      }
    })

  // Playbook 1: Sector Relative Value (Discount vs own sector median + ROE >= sector median)
  const sectorDiscount: ValuationOpportunityItem[] = []
  for (const s of normalized) {
    if (
      s.pe == null ||
      s.pe < 2.5 ||
      s.pb == null ||
      s.roe == null ||
      s.roe < 10 ||
      s.volume < 20_000 ||
      s.sectorMedianPe == null ||
      s.sectorMedianPb == null ||
      s.impliedEps == null ||
      s.impliedBvps == null
    ) {
      continue
    }
    const peDiscount = ((s.pe - s.sectorMedianPe) / s.sectorMedianPe) * 100
    const pbDiscount = ((s.pb - s.sectorMedianPb) / s.sectorMedianPb) * 100
    const roeFloor = s.sectorMedianRoe != null ? Math.max(10, s.sectorMedianRoe * 0.9) : 12
    if (peDiscount >= -5 || s.roe < roeFloor) continue

    const peFair = s.impliedEps * s.sectorMedianPe
    const pbFair = s.impliedBvps * s.sectorMedianPb
    const fairValueVnd = (peFair + pbFair) / 2
    const upsidePct = ((fairValueVnd - s.price) / s.price) * 100
    if (upsidePct < 8 || upsidePct > 250) continue

    sectorDiscount.push({
      symbol: s.symbol,
      name: s.name,
      sector: s.sector,
      price: s.price,
      changePercent: s.changePercent,
      pe: s.pe,
      pb: s.pb,
      roe: s.roe,
      marketCap: s.marketCap,
      sectorMedianPe: s.sectorMedianPe,
      sectorMedianPb: s.sectorMedianPb,
      sectorMedianRoe: s.sectorMedianRoe,
      peDiscountVsSectorPct: peDiscount,
      pbDiscountVsSectorPct: pbDiscount,
      justifiedPb: s.justifiedPb,
      grahamValueVnd: s.grahamValueVnd,
      fairValueVnd,
      upsidePct,
      marginOfSafetyPct: ((fairValueVnd - s.price) / fairValueVnd) * 100,
      eyRank: null,
      roeRank: null,
      magicCombinedRank: null,
    })
  }
  sectorDiscount.sort((a, b) => b.upsidePct - a.upsidePct)

  // Playbook 2: Magic Formula VN (Joel Greenblatt: Rank(1/PE) + Rank(ROE))
  const magicPool = normalized.filter(
    (s) =>
      !isFinancialSector(s.sector) &&
      s.pe != null &&
      s.pe >= 3 &&
      s.pe <= 35 &&
      s.roe != null &&
      s.roe >= 12 &&
      s.roe <= 90 &&
      s.volume >= 30_000,
  )
  const byEy = [...magicPool].sort((a, b) => (a.pe ?? 999) - (b.pe ?? 999))
  const byRoe = [...magicPool].sort((a, b) => (b.roe ?? 0) - (a.roe ?? 0))
  const eyRankMap = new Map<string, number>()
  const roeRankMap = new Map<string, number>()
  byEy.forEach((s, idx) => eyRankMap.set(s.symbol, idx + 1))
  byRoe.forEach((s, idx) => roeRankMap.set(s.symbol, idx + 1))

  const magicFormula: ValuationOpportunityItem[] = magicPool
    .map((s) => {
      const eyRank = eyRankMap.get(s.symbol) ?? magicPool.length
      const roeRank = roeRankMap.get(s.symbol) ?? magicPool.length
      const targetPe = s.sectorMedianPe ? Math.min(20, Math.max(8, s.sectorMedianPe)) : 12
      const peFair = s.impliedEps ? s.impliedEps * targetPe : s.price
      const fairValueVnd = s.grahamValueVnd ? (peFair + s.grahamValueVnd) / 2 : peFair
      const upsidePct = ((fairValueVnd - s.price) / s.price) * 100
      return {
        symbol: s.symbol,
        name: s.name,
        sector: s.sector,
        price: s.price,
        changePercent: s.changePercent,
        pe: s.pe,
        pb: s.pb,
        roe: s.roe,
        marketCap: s.marketCap,
        sectorMedianPe: s.sectorMedianPe,
        sectorMedianPb: s.sectorMedianPb,
        sectorMedianRoe: s.sectorMedianRoe,
        peDiscountVsSectorPct:
          s.pe && s.sectorMedianPe ? ((s.pe - s.sectorMedianPe) / s.sectorMedianPe) * 100 : null,
        pbDiscountVsSectorPct:
          s.pb && s.sectorMedianPb ? ((s.pb - s.sectorMedianPb) / s.sectorMedianPb) * 100 : null,
        justifiedPb: null,
        grahamValueVnd: s.grahamValueVnd,
        fairValueVnd,
        upsidePct,
        marginOfSafetyPct: fairValueVnd > 0 ? ((fairValueVnd - s.price) / fairValueVnd) * 100 : 0,
        eyRank,
        roeRank,
        magicCombinedRank: eyRank + roeRank,
      }
    })
    .sort((a, b) => (a.magicCombinedRank ?? 9999) - (b.magicCombinedRank ?? 9999))

  // Playbook 3: Bank Justified P/B Valuation Gap
  const bankJustifiedPb: ValuationOpportunityItem[] = []
  for (const s of normalized) {
    if (!isBankSector(s.sector) || s.pb == null || s.roe == null || s.impliedBvps == null || s.justifiedPb == null) {
      continue
    }
    const fairValueVnd = s.impliedBvps * s.justifiedPb
    const upsidePct = ((fairValueVnd - s.price) / s.price) * 100
    bankJustifiedPb.push({
      symbol: s.symbol,
      name: s.name,
      sector: s.sector,
      price: s.price,
      changePercent: s.changePercent,
      pe: s.pe,
      pb: s.pb,
      roe: s.roe,
      marketCap: s.marketCap,
      sectorMedianPe: s.sectorMedianPe,
      sectorMedianPb: s.sectorMedianPb,
      sectorMedianRoe: s.sectorMedianRoe,
      peDiscountVsSectorPct:
        s.pe && s.sectorMedianPe ? ((s.pe - s.sectorMedianPe) / s.sectorMedianPe) * 100 : null,
      pbDiscountVsSectorPct:
        s.pb && s.sectorMedianPb ? ((s.pb - s.sectorMedianPb) / s.sectorMedianPb) * 100 : null,
      justifiedPb: s.justifiedPb,
      grahamValueVnd: null,
      fairValueVnd,
      upsidePct,
      marginOfSafetyPct: fairValueVnd > 0 ? ((fairValueVnd - s.price) / fairValueVnd) * 100 : 0,
      eyRank: null,
      roeRank: null,
      magicCombinedRank: null,
    })
  }
  bankJustifiedPb.sort((a, b) => b.upsidePct - a.upsidePct)

  // Playbook 4: Benjamin Graham Margin of Safety (Non-Financials)
  const grahamMos: ValuationOpportunityItem[] = []
  for (const s of normalized) {
    if (
      isFinancialSector(s.sector) ||
      s.grahamValueVnd == null ||
      s.pe == null ||
      s.pe < 2.5 ||
      s.pb == null ||
      s.roe == null ||
      s.roe < 10 ||
      s.volume < 20_000
    ) {
      continue
    }
    const fairValueVnd = s.grahamValueVnd
    const upsidePct = ((fairValueVnd - s.price) / s.price) * 100
    const marginOfSafetyPct = ((fairValueVnd - s.price) / fairValueVnd) * 100
    if (marginOfSafetyPct < 10 || upsidePct > 250) continue

    grahamMos.push({
      symbol: s.symbol,
      name: s.name,
      sector: s.sector,
      price: s.price,
      changePercent: s.changePercent,
      pe: s.pe,
      pb: s.pb,
      roe: s.roe,
      marketCap: s.marketCap,
      sectorMedianPe: s.sectorMedianPe,
      sectorMedianPb: s.sectorMedianPb,
      sectorMedianRoe: s.sectorMedianRoe,
      peDiscountVsSectorPct:
        s.pe && s.sectorMedianPe ? ((s.pe - s.sectorMedianPe) / s.sectorMedianPe) * 100 : null,
      pbDiscountVsSectorPct:
        s.pb && s.sectorMedianPb ? ((s.pb - s.sectorMedianPb) / s.sectorMedianPb) * 100 : null,
      justifiedPb: null,
      grahamValueVnd: fairValueVnd,
      fairValueVnd,
      upsidePct,
      marginOfSafetyPct,
      eyRank: null,
      roeRank: null,
      magicCombinedRank: null,
    })
  }
  grahamMos.sort((a, b) => b.marginOfSafetyPct - a.marginOfSafetyPct)

  return {
    sectorDiscount: sectorDiscount.slice(0, 25),
    magicFormula: magicFormula.slice(0, 25),
    bankJustifiedPb: bankJustifiedPb.slice(0, 25),
    grahamMos: grahamMos.slice(0, 25),
  }
}
