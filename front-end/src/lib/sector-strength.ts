export interface SectorStrengthStockLike {
  symbol: string
  name: string
  price: number
  changePct: number | null
  rs20d: number
}

export type RelativeStrengthFormula = "ratio" | "spread"

export interface SectorStrengthInputItem {
  sector: string
  label?: string
  count: number
  liquidMembers?: number
  dailyReturns: number[]
  latestChangePct: number | null
  weighting?: "cap" | "equal"
  capCoverage?: number
  degraded?: boolean
  topStocks?: SectorStrengthStockLike[]
}

export interface LiveSectorOverlay {
  isLive: boolean
  liveDate: string | null
  vnIndexPct: number | null
  sectorChangeMap: Map<string, number>
}

export interface ComputedSectorSeriesItem {
  sector: string
  label?: string
  count: number
  liquidMembers?: number
  rsSeries: number[]
  cumReturnSeries: number[]
  latestRs: number
  latestCumReturn: number
  latestChangePct: number | null
  weighting?: "cap" | "equal"
  capCoverage?: number
  degraded?: boolean
  rank: number
  topStocks: SectorStrengthStockLike[]
}

export interface ComputedSectorStrength {
  dates: string[]
  series: ComputedSectorSeriesItem[]
  liveAppended: boolean
}

export function computeSectorStrengthSeries({
  dates: allDates,
  vnindexReturns: allVn,
  sectors,
  windowSize,
  formula = "spread",
  live,
}: {
  dates: string[]
  vnindexReturns: number[]
  sectors: SectorStrengthInputItem[]
  windowSize: number
  formula?: RelativeStrengthFormula
  live?: LiveSectorOverlay | null
}): ComputedSectorStrength {
  if (!allDates.length || !sectors.length) {
    return { dates: [], series: [], liveAppended: false }
  }

  const lastDbDate = allDates[allDates.length - 1]
  const liveDate = live?.isLive ? live.liveDate : null
  const shouldAppendLive = Boolean(liveDate && lastDbDate && liveDate > lastDbDate)
  const shouldUpdateToday = Boolean(liveDate && lastDbDate && liveDate === lastDbDate)

  // Build extended arrays before slicing so an N-return window always has N+1 dates
  // (index 0 = base session at 0%, indices 1..N = N compounded daily returns).
  const fullDates = shouldAppendLive && liveDate ? [...allDates, liveDate] : [...allDates]
  const fullVn = [...allVn]
  while (fullVn.length < allDates.length) fullVn.push(0)

  const liveVn =
    live?.vnIndexPct != null && Number.isFinite(Number(live.vnIndexPct))
      ? Number(live.vnIndexPct)
      : null

  if (shouldAppendLive) {
    fullVn.push(liveVn ?? 0)
  } else if (shouldUpdateToday && liveVn !== null && fullVn.length > 0) {
    fullVn[fullVn.length - 1] = liveVn
  }

  const targetPoints = Math.max(2, windowSize + 1)
  const sliceLen = Math.min(targetPoints, fullDates.length)
  if (sliceLen < 2) {
    return { dates: [], series: [], liveAppended: false }
  }

  const dates = fullDates.slice(-sliceLen)
  const vnSlice = fullVn.slice(-sliceLen)

  const baseSeries = sectors.map((item) => {
    const fullSec = [...(item.dailyReturns || [])]
    while (fullSec.length < allDates.length) fullSec.push(0)

    const liveChg = live?.sectorChangeMap.get(item.sector)
    const hasLiveChg = liveChg !== undefined && Number.isFinite(liveChg)

    if (shouldAppendLive) {
      fullSec.push(hasLiveChg ? liveChg : 0)
    } else if (shouldUpdateToday && hasLiveChg && fullSec.length > 0) {
      fullSec[fullSec.length - 1] = liveChg
    }

    const secSlice = fullSec.slice(-sliceLen)
    let sectorFactor = 1.0
    let vnFactor = 1.0
    const rsSeries: number[] = []
    const cumReturnSeries: number[] = []

    for (let i = 0; i < sliceLen; i++) {
      if (i > 0) {
        const rSec = Number(secSlice[i] ?? 0) / 100
        const rVn = Number(vnSlice[i] ?? 0) / 100
        sectorFactor *= 1 + rSec
        vnFactor *= 1 + rVn
      }
      const cumSecPct = (sectorFactor - 1) * 100
      const cumVnPct = (vnFactor - 1) * 100
      const rawRs =
        formula === "ratio"
          ? vnFactor > 0
            ? (sectorFactor / vnFactor - 1) * 100
            : 0
          : cumSecPct - cumVnPct
      const rs = Number(rawRs.toFixed(2))
      rsSeries.push(rs)
      cumReturnSeries.push(Number(cumSecPct.toFixed(2)))
    }

    const latestRs = rsSeries[rsSeries.length - 1] ?? 0
    const latestCumReturn = cumReturnSeries[cumReturnSeries.length - 1] ?? 0
    const latestChangePct =
      (shouldAppendLive || shouldUpdateToday) && hasLiveChg
        ? liveChg
        : item.latestChangePct

    return {
      sector: item.sector,
      label: item.label,
      count: item.count,
      liquidMembers: item.liquidMembers,
      rsSeries,
      cumReturnSeries,
      latestRs,
      latestCumReturn,
      latestChangePct,
      weighting: item.weighting,
      capCoverage: item.capCoverage,
      degraded: item.degraded,
      topStocks: item.topStocks || [],
    }
  })

  const ranked = [...baseSeries]
    .sort((a, b) => b.latestRs - a.latestRs)
    .map((item, idx) => ({ ...item, rank: idx + 1 }))

  return {
    dates,
    series: ranked,
    liveAppended: shouldAppendLive,
  }
}
