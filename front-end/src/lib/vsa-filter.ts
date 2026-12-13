export type VsaViewTab = "all" | "signals"

export type VsaSortKey =
  | "confluence"
  | "code"
  | "changePct"
  | "ru_nen"
  | "test_cung"
  | "dong_tien"
  | "avg_buyforce"
  | "pos_60d"
  | "ret_5d"
  | "tien_ap_dao"
  | "surge"

export type VsaSortDir = "asc" | "desc"

export interface VsaFilterableItem {
  code: string
  name: string
  sector: string
  changePct: number
  avg_buyforce: number
  ru_nen: boolean
  ru_nen_meta?: string | null
  test_cung: boolean
  test_cung_meta?: string | null
  dong_tien: boolean
  dong_tien_meta?: string | null
  tien_ap_dao: number
  mo_mua: boolean
  trend_up: boolean
  average: number
  surge_pct_excl?: number
  tao_lap_surge?: boolean
  vsa_score?: number
  bottom_score?: number | null
  pos_60d?: number | null
  ret_5d?: number | null
}

const VI_CODE_COLLATOR = new Intl.Collator("vi", {
  numeric: true,
  sensitivity: "base",
})

export function isVolumeSurgeItem(
  item: Pick<
    VsaFilterableItem,
    "tao_lap_surge" | "trend_up" | "surge_pct_excl" | "average" | "tien_ap_dao" | "changePct"
  >,
): boolean {
  if (item.tao_lap_surge) return true
  const surge = item.surge_pct_excl ?? item.average
  return Boolean(item.trend_up && surge >= 25 && item.tien_ap_dao >= 50 && item.changePct > 0)
}

export function getVsaConfluenceCount(
  item: Pick<VsaFilterableItem, "ru_nen" | "test_cung" | "dong_tien">,
): number {
  return (
    Number(Boolean(item.ru_nen)) +
    Number(Boolean(item.test_cung)) +
    Number(Boolean(item.dong_tien))
  )
}

export function hasAnyVsaSignal(
  item: VsaFilterableItem,
  moMuaLocked: boolean,
): boolean {
  return Boolean(
    item.ru_nen ||
      item.test_cung ||
      item.dong_tien ||
      isVolumeSurgeItem(item) ||
      (!moMuaLocked && item.mo_mua),
  )
}

export interface VsaSignalCounts {
  total: number
  anySignal: number
}

export function computeVsaSignalCounts(
  items: readonly VsaFilterableItem[],
  moMuaLocked: boolean,
): VsaSignalCounts {
  let anySignal = 0
  for (const item of items) {
    if (hasAnyVsaSignal(item, moMuaLocked)) anySignal += 1
  }
  return {
    total: items.length,
    anySignal,
  }
}

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

function extractLeadingMetric(meta: string | null | undefined): number | null {
  if (!meta) return null
  const match = String(meta).match(/(\d+(?:\.\d+)?)/)
  if (!match) return null
  const parsed = Number(match[1])
  return Number.isFinite(parsed) ? parsed : null
}

function compareNullableNumber(
  a: number | null,
  b: number | null,
  dir: 1 | -1,
): number {
  if (a === null && b === null) return 0
  if (a === null) return 1
  if (b === null) return -1
  if (a !== b) return dir * (a - b)
  return 0
}

function comparePillarSignal(
  activeA: boolean,
  metricA: number | null,
  activeB: boolean,
  metricB: number | null,
  dir: 1 | -1,
  lowerIsStronger = false,
): number {
  if (activeA !== activeB) return activeA ? -1 : 1
  if (!activeA) return 0
  const effectiveDir: 1 | -1 = lowerIsStronger ? (dir === -1 ? 1 : -1) : dir
  return compareNullableNumber(metricA, metricB, effectiveDir)
}

export function filterAndSortVsaItems<T extends VsaFilterableItem>(
  items: readonly T[],
  options: {
    viewTab: VsaViewTab
    moMuaLocked: boolean
    sectorFilter?: string
    searchQuery?: string
    sortKey: VsaSortKey
    sortDir: VsaSortDir
  },
): T[] {
  const {
    viewTab,
    moMuaLocked,
    sectorFilter = "",
    searchQuery = "",
    sortKey,
    sortDir,
  } = options
  const q = searchQuery.trim().toUpperCase()

  const filtered = items.filter((item) => {
    if (sectorFilter && item.sector !== sectorFilter) return false
    if (q && !item.code.toUpperCase().includes(q) && !item.name.toUpperCase().includes(q)) {
      return false
    }
    if (viewTab === "signals" && !hasAnyVsaSignal(item, moMuaLocked)) {
      return false
    }
    return true
  })

  const dir: 1 | -1 = sortDir === "asc" ? 1 : -1

  return filtered.toSorted((a, b) => {
    if (sortKey === "code") {
      return dir * VI_CODE_COLLATOR.compare(a.code, b.code)
    }

    if (sortKey === "confluence") {
      const confDiff = getVsaConfluenceCount(a) - getVsaConfluenceCount(b)
      if (confDiff !== 0) return dir * confDiff

      if (!moMuaLocked) {
        const buyDiff = Number(Boolean(a.mo_mua)) - Number(Boolean(b.mo_mua))
        if (buyDiff !== 0) return dir * buyDiff
      }

      const scoreDiff = (a.vsa_score ?? 0) - (b.vsa_score ?? 0)
      if (scoreDiff !== 0) return dir * scoreDiff

      const surgeDiff = Number(isVolumeSurgeItem(a)) - Number(isVolumeSurgeItem(b))
      if (surgeDiff !== 0) return dir * surgeDiff

      const bfDiff = (a.avg_buyforce ?? 0) - (b.avg_buyforce ?? 0)
      if (bfDiff !== 0) return dir * bfDiff

      return VI_CODE_COLLATOR.compare(a.code, b.code)
    }

    let cmp = 0
    switch (sortKey) {
      case "changePct":
        cmp = compareNullableNumber(finiteOrNull(a.changePct), finiteOrNull(b.changePct), dir)
        break
      case "ru_nen":
        cmp = comparePillarSignal(
          Boolean(a.ru_nen),
          extractLeadingMetric(a.ru_nen_meta),
          Boolean(b.ru_nen),
          extractLeadingMetric(b.ru_nen_meta),
          dir,
          false,
        )
        break
      case "test_cung":
        // Lower volume % vs MA10 indicates drier supply (stronger signal)
        cmp = comparePillarSignal(
          Boolean(a.test_cung),
          extractLeadingMetric(a.test_cung_meta),
          Boolean(b.test_cung),
          extractLeadingMetric(b.test_cung_meta),
          dir,
          true,
        )
        break
      case "dong_tien":
        cmp = comparePillarSignal(
          Boolean(a.dong_tien),
          extractLeadingMetric(a.dong_tien_meta),
          Boolean(b.dong_tien),
          extractLeadingMetric(b.dong_tien_meta),
          dir,
          false,
        )
        break
      case "avg_buyforce":
        cmp = compareNullableNumber(finiteOrNull(a.avg_buyforce), finiteOrNull(b.avg_buyforce), dir)
        break
      case "pos_60d":
        cmp = compareNullableNumber(finiteOrNull(a.pos_60d), finiteOrNull(b.pos_60d), dir)
        break
      case "ret_5d":
        cmp = compareNullableNumber(finiteOrNull(a.ret_5d), finiteOrNull(b.ret_5d), dir)
        break
      case "tien_ap_dao":
        cmp = compareNullableNumber(finiteOrNull(a.tien_ap_dao), finiteOrNull(b.tien_ap_dao), dir)
        break
      case "surge":
        cmp = compareNullableNumber(
          finiteOrNull(a.surge_pct_excl ?? a.average),
          finiteOrNull(b.surge_pct_excl ?? b.average),
          dir,
        )
        break
    }

    if (cmp !== 0) return cmp
    const confTie = getVsaConfluenceCount(b) - getVsaConfluenceCount(a)
    if (confTie !== 0) return confTie
    return VI_CODE_COLLATOR.compare(a.code, b.code)
  })
}
