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

export function resolveDefaultSelectedSectors(
  rankedSeries: ReadonlyArray<{ sector: string }>,
  topCount = 5,
  bottomCount = 3,
): string[] {
  if (rankedSeries.length <= topCount + bottomCount) {
    return rankedSeries.map((item) => item.sector)
  }
  const picked = new Set<string>()
  for (let i = 0; i < Math.min(topCount, rankedSeries.length); i++) {
    picked.add(rankedSeries[i].sector)
  }
  for (let i = Math.max(0, rankedSeries.length - bottomCount); i < rankedSeries.length; i++) {
    picked.add(rankedSeries[i].sector)
  }
  return Array.from(picked)
}

function quantileSorted(sortedAsc: number[], q: number): number {
  if (sortedAsc.length === 0) return 0
  if (sortedAsc.length === 1) return sortedAsc[0]
  const pos = (sortedAsc.length - 1) * q
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  if (lo === hi) return sortedAsc[lo]
  return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (pos - lo)
}

export interface ClampedSectorOutlier {
  sector: string
  label: string
  latestRs: number
}

export interface SectorRsAxisBounds {
  minVal: number
  maxVal: number
  gridLevels: number[]
  clampedOutliers: ClampedSectorOutlier[]
}

export function computeSectorRsAxisBounds(
  visibleSeries: ReadonlyArray<{
    sector: string
    label?: string
    latestRs: number
    rsSeries: number[]
  }>,
  allowOutlierClamp = true,
): SectorRsAxisBounds {
  const finiteSeries = visibleSeries
    .map((s) => {
      const vals = s.rsSeries.filter((v) => Number.isFinite(v))
      return {
        sector: s.sector,
        label: s.label || s.sector,
        latestRs: s.latestRs,
        vals,
        min: vals.length ? Math.min(...vals) : 0,
        max: vals.length ? Math.max(...vals) : 0,
      }
    })
    .filter((s) => s.vals.length > 0)

  if (finiteSeries.length === 0) {
    return { minVal: -10, maxVal: 10, gridLevels: [8, 4, -4, -8], clampedOutliers: [] }
  }

  let coreLo = Math.min(0, ...finiteSeries.map((s) => s.min))
  let coreHi = Math.max(0, ...finiteSeries.map((s) => s.max))
  const clampedOutliers: ClampedSectorOutlier[] = []

  if (allowOutlierClamp && finiteSeries.length >= 4) {
    const sortedMins = finiteSeries.map((s) => s.min).sort((a, b) => a - b)
    const sortedMaxs = finiteSeries.map((s) => s.max).sort((a, b) => a - b)
    const qLow = Math.min(0, quantileSorted(sortedMins, 0.15))
    const qHigh = Math.max(0, quantileSorted(sortedMaxs, 0.85))
    const coreSpan = Math.max(6, qHigh - qLow)
    const lowerFence = qLow - Math.max(8, coreSpan * 1.35)
    const upperFence = qHigh + Math.max(8, coreSpan * 1.35)

    const inliers = finiteSeries.filter((s) => s.min >= lowerFence && s.max <= upperFence)
    if (inliers.length >= 3 && inliers.length < finiteSeries.length) {
      const inlierLo = Math.min(0, ...inliers.map((s) => s.min))
      const inlierHi = Math.max(0, ...inliers.map((s) => s.max))
      const extraHeadroom = Math.max(1.8, (inlierHi - inlierLo) * 0.14)
      let nextLo = inlierLo
      let nextHi = inlierHi
      for (const s of finiteSeries) {
        if (s.min < lowerFence || s.max > upperFence) {
          clampedOutliers.push({
            sector: s.sector,
            label: s.label,
            latestRs: s.latestRs,
          })
          if (s.min < lowerFence) nextLo = Math.min(nextLo, inlierLo - extraHeadroom)
          if (s.max > upperFence) nextHi = Math.max(nextHi, inlierHi + extraHeadroom)
        }
      }
      coreLo = nextLo
      coreHi = nextHi
    }
  }

  const pad = Math.max((coreHi - coreLo) * 0.1, 1.5)
  const minV = coreLo - pad
  const maxV = coreHi + pad
  const rawSpan = Math.max(2, maxV - minV)
  const niceSteps = [0.5, 1, 2, 2.5, 5, 10, 15, 20, 25, 50]
  const niceStep = niceSteps.find((s) => rawSpan / s <= 5.2) ?? 25
  const firstTick = Math.ceil((minV + rawSpan * 0.06) / niceStep) * niceStep
  const lastTick = Math.floor((maxV - rawSpan * 0.06) / niceStep) * niceStep
  const gridLevels: number[] = []
  for (let t = lastTick; t >= firstTick - 1e-6; t -= niceStep) {
    const rounded = Math.abs(t) < 1e-6 ? 0 : Number(t.toFixed(1))
    gridLevels.push(rounded)
  }
  if (minV < 0 && maxV > 0 && !gridLevels.includes(0)) {
    gridLevels.push(0)
    gridLevels.sort((a, b) => b - a)
  }

  return {
    minVal: minV,
    maxVal: maxV,
    gridLevels,
    clampedOutliers,
  }
}

export interface EndpointLabelInput {
  sector: string
  y: number
}

export interface PlacedEndpointLabel<T extends EndpointLabelInput = EndpointLabelInput> {
  item: T
  sector: string
  anchorY: number
  labelY: number
}

export function computeEndpointLabelLayout<T extends EndpointLabelInput>(
  items: ReadonlyArray<T>,
  minY: number,
  maxY: number,
  minGap = 14,
): PlacedEndpointLabel<T>[] {
  if (items.length === 0) return []
  const sorted = [...items]
    .map((item) => ({
      item,
      sector: item.sector,
      anchorY: item.y,
      labelY: Math.max(minY, Math.min(maxY, item.y)),
    }))
    .sort((a, b) => a.anchorY - b.anchorY)

  for (let pass = 0; pass < 4; pass++) {
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].labelY - sorted[i - 1].labelY < minGap) {
        sorted[i].labelY = sorted[i - 1].labelY + minGap
      }
    }
    if (sorted[sorted.length - 1].labelY > maxY) {
      sorted[sorted.length - 1].labelY = maxY
    }
    for (let i = sorted.length - 2; i >= 0; i--) {
      if (sorted[i + 1].labelY - sorted[i].labelY < minGap) {
        sorted[i].labelY = sorted[i + 1].labelY - minGap
      }
    }
    if (sorted[0].labelY < minY) {
      sorted[0].labelY = minY
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].labelY - sorted[i - 1].labelY < minGap) {
          sorted[i].labelY = Math.min(maxY, sorted[i - 1].labelY + minGap)
        }
      }
    }
  }

  return sorted
}
