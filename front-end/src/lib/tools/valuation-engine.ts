export interface ValuationInput {
  price: number
  pe: number | null
  pb: number | null
  roePct: number | null
  targetPe: number
  targetPb: number
}

export interface ValuationResult {
  impliedEps: number | null
  impliedBvps: number | null
  peFairValue: number | null
  pbFairValue: number | null
  grahamFairValue: number | null
  blendedFairValue: number | null
  upsidePct: number | null
  marginOfSafetyPct: number | null
  verdict: "UNDERVALUED" | "FAIR" | "OVERVALUED" | "INSUFFICIENT_DATA"
}

export interface BacktestCandle {
  date: string
  close: number
}

export interface BacktestPoint {
  date: string
  close: number
  navVnd: number
  returnPct: number
}

export interface BacktestSummary {
  points: BacktestPoint[]
  startDate: string
  endDate: string
  startPrice: number
  endPrice: number
  initialCapitalVnd: number
  endingCapitalVnd: number
  totalReturnPct: number
  maxDrawdownPct: number
  bestDayPct: number
  worstDayPct: number
  sessions: number
}

function pos(val: number | null | undefined): number | null {
  return typeof val === "number" && Number.isFinite(val) && val > 0 ? val : null
}

/**
 * Deterministic stock valuation calculator using P/E target, P/B target, and Benjamin Graham Number.
 * Note: Implies trailing EPS = price / PE and BVPS = price / PB directly from live HOSE ratios.
 */
export function computeStockValuation(input: ValuationInput): ValuationResult {
  const price = pos(input.price)
  const pe = pos(input.pe)
  const pb = pos(input.pb)
  const targetPe = pos(input.targetPe)
  const targetPb = pos(input.targetPb)

  if (!price) {
    return {
      impliedEps: null,
      impliedBvps: null,
      peFairValue: null,
      pbFairValue: null,
      grahamFairValue: null,
      blendedFairValue: null,
      upsidePct: null,
      marginOfSafetyPct: null,
      verdict: "INSUFFICIENT_DATA",
    }
  }

  const impliedEps = pe ? price / pe : null
  const impliedBvps = pb ? price / pb : null

  const peFairValue = impliedEps && targetPe ? impliedEps * targetPe : null
  const pbFairValue = impliedBvps && targetPb ? impliedBvps * targetPb : null
  const grahamFairValue =
    impliedEps && impliedBvps ? Math.sqrt(22.5 * impliedEps * impliedBvps) : null

  const anchors = [peFairValue, pbFairValue, grahamFairValue].filter(
    (v): v is number => v != null && Number.isFinite(v) && v > 0,
  )

  if (anchors.length === 0) {
    return {
      impliedEps,
      impliedBvps,
      peFairValue,
      pbFairValue,
      grahamFairValue,
      blendedFairValue: null,
      upsidePct: null,
      marginOfSafetyPct: null,
      verdict: "INSUFFICIENT_DATA",
    }
  }

  const blendedFairValue = anchors.reduce((sum, v) => sum + v, 0) / anchors.length
  const upsidePct = ((blendedFairValue - price) / price) * 100
  const marginOfSafetyPct = ((blendedFairValue - price) / blendedFairValue) * 100

  const verdict: ValuationResult["verdict"] =
    upsidePct >= 15 ? "UNDERVALUED" : upsidePct <= -15 ? "OVERVALUED" : "FAIR"

  return {
    impliedEps,
    impliedBvps,
    peFairValue,
    pbFairValue,
    grahamFairValue,
    blendedFairValue,
    upsidePct,
    marginOfSafetyPct,
    verdict,
  }
}

export function normalizeOhlcvPriceVnd(rawClose: number, seriesMax: number): number {
  if (!Number.isFinite(rawClose) || rawClose <= 0) return 0
  return seriesMax > 0 && seriesMax < 500 ? rawClose * 1000 : rawClose
}

/**
 * Simulates investing `initialCapitalVnd` into a HOSE stock over the provided OHLCV window.
 */
export function computeBuyAndHoldBacktest(
  rawCandles: BacktestCandle[],
  initialCapitalVnd: number,
  windowSessions: number,
): BacktestSummary | null {
  const capital = pos(initialCapitalVnd) ?? 1_000_000_000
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

  let peakNav = capital
  let maxDrawdownPct = 0
  let bestDayPct = Number.NEGATIVE_INFINITY
  let worstDayPct = Number.POSITIVE_INFINITY

  const points: BacktestPoint[] = normalized.map((c, idx) => {
    const ratio = c.close / startPrice
    const navVnd = capital * ratio
    const returnPct = (ratio - 1) * 100

    if (navVnd > peakNav) peakNav = navVnd
    const dd = peakNav > 0 ? ((navVnd - peakNav) / peakNav) * 100 : 0
    if (dd < maxDrawdownPct) maxDrawdownPct = dd

    if (idx > 0) {
      const prevClose = normalized[idx - 1]!.close
      if (prevClose > 0) {
        const dayChg = ((c.close - prevClose) / prevClose) * 100
        if (dayChg > bestDayPct) bestDayPct = dayChg
        if (dayChg < worstDayPct) worstDayPct = dayChg
      }
    }

    return {
      date: c.date,
      close: c.close,
      navVnd,
      returnPct,
    }
  })

  const last = points[points.length - 1]!
  return {
    points,
    startDate: points[0]!.date,
    endDate: last.date,
    startPrice,
    endPrice: last.close,
    initialCapitalVnd: capital,
    endingCapitalVnd: last.navVnd,
    totalReturnPct: last.returnPct,
    maxDrawdownPct,
    bestDayPct: Number.isFinite(bestDayPct) ? bestDayPct : 0,
    worstDayPct: Number.isFinite(worstDayPct) ? worstDayPct : 0,
    sessions: points.length,
  }
}
