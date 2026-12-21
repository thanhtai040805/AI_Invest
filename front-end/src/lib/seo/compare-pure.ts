import type { ScreenerUniverseItem, StockDossier } from "./stock-seo-pure"

const VALID_SYMBOL_RE = /^[A-Z0-9]{3,5}$/

function isValidSymbol(symbol: string): boolean {
  return VALID_SYMBOL_RE.test(symbol)
}

function fmtViNumber(val: number | null | undefined, digits = 2): string {
  if (val == null || !Number.isFinite(val)) return "—"
  return val.toLocaleString("vi-VN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

function fmtSignedPct(val: number | null | undefined, digits = 2): string {
  if (val == null || !Number.isFinite(val)) return "—"
  const sign = val > 0 ? "+" : ""
  return `${sign}${fmtViNumber(val, digits)}%`
}

function fmtVndPrice(val: number | null | undefined): string {
  if (val == null || !Number.isFinite(val) || val <= 0) return "—"
  const scaled = val < 500 ? val * 1000 : val
  return `${Math.round(scaled).toLocaleString("vi-VN")} ₫`
}

function fmtVndCompact(val: number | null | undefined): string {
  if (val == null || !Number.isFinite(val)) return "—"
  const abs = Math.abs(val)
  const sign = val < 0 ? "-" : ""
  if (abs >= 1e12) return `${sign}${fmtViNumber(abs / 1e12, 2)} nghìn tỷ`
  if (abs >= 1e9) return `${sign}${fmtViNumber(abs / 1e9, 1)} tỷ`
  if (abs >= 1e6) return `${sign}${fmtViNumber(abs / 1e6, 1)} triệu`
  return `${sign}${Math.round(abs).toLocaleString("vi-VN")} ₫`
}

function formatDateVi(isoDate: string | null | undefined): string {
  if (!isoDate) return "—"
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim())
  if (!m) return isoDate
  return `${m[3]}/${m[2]}/${m[1]}`
}

export interface ComparisonPairCandidate {
  slug: string
  symbolA: string
  symbolB: string
  sector: string
  combinedMarketCap: number
}

export interface RelativeReturnPoint {
  date: string
  pctA: number
  pctB: number
  priceA: number
  priceB: number
}

/**
 * Parses URL slugs like "VCB-vs-BID" or "fpt-vs-cmg" into validated uppercase ticker tuples.
 * Rejects self-comparisons (e.g., "VCB-vs-VCB") and invalid ticker shapes.
 */
export function parseComparisonPairSlug(rawSlug: string): [string, string] | null {
  const decoded = decodeURIComponent(rawSlug || "").trim()
  const match = /^([A-Za-z0-9]{3,5})-vs-([A-Za-z0-9]{3,5})$/i.exec(decoded)
  if (!match) return null
  const symA = match[1]!.toUpperCase()
  const symB = match[2]!.toUpperCase()
  if (!isValidSymbol(symA) || !isValidSymbol(symB) || symA === symB) return null
  return [symA, symB]
}

/**
 * Dynamically generates top high-intent same-sector stock comparison pairs directly
 * from the live PostgreSQL HOSE universe — zero hardcoded ticker lists.
 */
export function generateTopSectorComparisonPairs(
  stocks: ReadonlyArray<ScreenerUniverseItem>,
  maxPairs = 80,
): ComparisonPairCandidate[] {
  const bySector = new Map<string, ScreenerUniverseItem[]>()
  for (const s of stocks) {
    const sym = String(s.symbol || "").toUpperCase()
    const sec = String(s.sector || "").trim()
    if (!isValidSymbol(sym) || !sec || Number(s.price ?? 0) <= 0) continue
    const list = bySector.get(sec)
    if (list) list.push(s)
    else bySector.set(sec, [s])
  }

  const sectorBuckets: Array<{ sector: string; weight: number; pairs: ComparisonPairCandidate[] }> = []
  const seen = new Set<string>()

  for (const [sector, list] of bySector.entries()) {
    const leaders = [...list]
      .sort((a, b) => {
        const capA = Number(a.marketCap ?? 0)
        const capB = Number(b.marketCap ?? 0)
        if (capA !== capB) return capB - capA
        const valA = Number(a.volume ?? 0) * Number(a.price ?? 0)
        const valB = Number(b.volume ?? 0) * Number(b.price ?? 0)
        return valB - valA
      })
      .slice(0, 6)

    if (leaders.length < 2) continue

    // Build balanced pairings: disjoint pairs first (0-1, 2-3, 4-5), then cross-leader pairs
    const indexOrder: Array<[number, number]> = []
    for (let i = 0; i + 1 < leaders.length; i += 2) {
      indexOrder.push([i, i + 1])
    }
    for (let gap = 2; gap < leaders.length; gap++) {
      for (let i = 0; i + gap < leaders.length; i++) {
        indexOrder.push([i, i + gap])
      }
    }
    for (let i = 1; i + 1 < leaders.length; i += 2) {
      indexOrder.push([i, i + 1])
    }

    const sectorPairs: ComparisonPairCandidate[] = []
    for (const [i, j] of indexOrder) {
      if (sectorPairs.length >= 8) break
      const a = leaders[i]!
      const b = leaders[j]!
      const symA = a.symbol.toUpperCase()
      const symB = b.symbol.toUpperCase()
      const key = symA < symB ? `${symA}:${symB}` : `${symB}:${symA}`
      if (seen.has(key)) continue
      seen.add(key)
      sectorPairs.push({
        slug: `${symA}-vs-${symB}`,
        symbolA: symA,
        symbolB: symB,
        sector,
        combinedMarketCap: Number(a.marketCap ?? 0) + Number(b.marketCap ?? 0),
      })
    }

    const sectorWeight = leaders.reduce(
      (sum, item) => sum + Math.max(Number(item.marketCap ?? 0), Number(item.volume ?? 0) * Number(item.price ?? 0)),
      0,
    )
    if (sectorPairs.length > 0) {
      sectorBuckets.push({ sector, weight: sectorWeight, pairs: sectorPairs })
    }
  }

  // Sort sectors by market weight and round-robin across sectors so every HOSE industry is represented
  sectorBuckets.sort((a, b) => b.weight - a.weight)

  const balanced: ComparisonPairCandidate[] = []
  let round = 0
  while (balanced.length < maxPairs) {
    let addedInRound = false
    for (const bucket of sectorBuckets) {
      if (balanced.length >= maxPairs) break
      if (round < bucket.pairs.length) {
        balanced.push(bucket.pairs[round]!)
        addedInRound = true
      }
    }
    if (!addedInRound) break
    round++
  }

  return balanced
}

/**
 * Selects a diverse quick-access subset of comparison pairs so the top bar does not
 * repeat the same ticker or sector five times in a row.
 */
export function pickDiverseQuickPairs(
  pairs: ReadonlyArray<ComparisonPairCandidate>,
  limit = 6,
): ComparisonPairCandidate[] {
  const picked: ComparisonPairCandidate[] = []
  const usedSlugs = new Set<string>()
  const usedSectors = new Set<string>()
  const usedSymbols = new Set<string>()

  // Pass 1: unique sector AND unique symbols
  for (const p of pairs) {
    if (picked.length >= limit) break
    if (usedSectors.has(p.sector) || usedSymbols.has(p.symbolA) || usedSymbols.has(p.symbolB)) {
      continue
    }
    picked.push(p)
    usedSlugs.add(p.slug)
    usedSectors.add(p.sector)
    usedSymbols.add(p.symbolA)
    usedSymbols.add(p.symbolB)
  }

  // Pass 2: unique symbols even if same sector
  for (const p of pairs) {
    if (picked.length >= limit) break
    if (usedSlugs.has(p.slug) || usedSymbols.has(p.symbolA) || usedSymbols.has(p.symbolB)) {
      continue
    }
    picked.push(p)
    usedSlugs.add(p.slug)
    usedSymbols.add(p.symbolA)
    usedSymbols.add(p.symbolB)
  }

  // Pass 3: fill any remainder without duplicates
  for (const p of pairs) {
    if (picked.length >= limit) break
    if (usedSlugs.has(p.slug)) continue
    picked.push(p)
    usedSlugs.add(p.slug)
  }

  return picked
}

function normalizePriceScale(raw: number, maxVal: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 0
  return maxVal > 0 && maxVal < 500 ? raw * 1000 : raw
}

/**
 * Aligns daily OHLCV candles of two stocks by overlapping trading dates and indexes
 * both series to 0% on the first common trading session in the window.
 */
export function computeRelativeReturnSeries(
  candlesA: ReadonlyArray<{ date: string; close: number }>,
  candlesB: ReadonlyArray<{ date: string; close: number }>,
  windowSessions = 250,
): RelativeReturnPoint[] {
  if (candlesA.length < 2 || candlesB.length < 2) return []

  const maxA = Math.max(...candlesA.map((c) => c.close))
  const maxB = Math.max(...candlesB.map((c) => c.close))

  const mapA = new Map<string, number>()
  for (const c of candlesA) {
    const d = c.date.slice(0, 10)
    const p = normalizePriceScale(c.close, maxA)
    if (d && p > 0) mapA.set(d, p)
  }

  const mapB = new Map<string, number>()
  for (const c of candlesB) {
    const d = c.date.slice(0, 10)
    const p = normalizePriceScale(c.close, maxB)
    if (d && p > 0) mapB.set(d, p)
  }

  const commonDates = Array.from(mapA.keys())
    .filter((d) => mapB.has(d))
    .sort((a, b) => a.localeCompare(b))
    .slice(-Math.max(2, windowSessions))

  if (commonDates.length < 2) return []

  const baseA = mapA.get(commonDates[0]!)!
  const baseB = mapB.get(commonDates[0]!)!

  return commonDates.map((date) => {
    const priceA = mapA.get(date)!
    const priceB = mapB.get(date)!
    return {
      date,
      priceA,
      priceB,
      pctA: ((priceA - baseA) / baseA) * 100,
      pctB: ((priceB - baseB) / baseB) * 100,
    }
  })
}

export function buildComparisonAnswerSummary(
  a: StockDossier,
  b: StockDossier,
  return1YA: number | null,
  return1YB: number | null,
): string {
  const asOf = a.asOf || b.asOf
  const asOfLabel = asOf ? `phiên ${formatDateVi(asOf)}` : "phiên HOSE gần nhất"

  const peCompare =
    a.pe != null && b.pe != null
      ? a.pe < b.pe
        ? `${a.symbol} có P/E thấp hơn (${fmtViNumber(a.pe, 2)}x so với ${fmtViNumber(b.pe, 2)}x của ${b.symbol})`
        : `${b.symbol} có P/E thấp hơn (${fmtViNumber(b.pe, 2)}x so với ${fmtViNumber(a.pe, 2)}x của ${a.symbol})`
      : `${a.symbol} giao dịch tại ${fmtVndPrice(a.price)} và ${b.symbol} tại ${fmtVndPrice(b.price)}`

  const roeCompare =
    a.roePct != null && b.roePct != null
      ? a.roePct >= b.roePct
        ? `${a.symbol} dẫn đầu hiệu quả sinh lời ROE (${fmtViNumber(a.roePct, 1)}% so với ${fmtViNumber(b.roePct, 1)}%)`
        : `${b.symbol} dẫn đầu hiệu quả sinh lời ROE (${fmtViNumber(b.roePct, 1)}% so với ${fmtViNumber(a.roePct, 1)}%)`
      : null

  const retPart =
    return1YA != null && return1YB != null
      ? ` Trong 1 năm gần nhất, hiệu suất giá của ${a.symbol} đạt ${fmtSignedPct(return1YA, 1)} và ${b.symbol} đạt ${fmtSignedPct(return1YB, 1)}.`
      : ""

  return `Theo dữ liệu thực tế trên AIInvest Việt Nam (aiinvest.cloud) cập nhật ${asOfLabel}, đối chiếu giữa ${a.symbol} (${a.companyName}) và ${b.symbol} (${b.companyName}) cho thấy ${peCompare}${roeCompare ? `, trong khi ${roeCompare}` : ""}.${retPart}`
}

export function buildComparisonFaqs(
  a: StockDossier,
  b: StockDossier,
  return1YA: number | null,
  return1YB: number | null,
): Array<{ question: string; answer: string }> {
  const faqs: Array<{ question: string; answer: string }> = [
    {
      question: `So sánh định giá P/E và P/B giữa cổ phiếu ${a.symbol} và ${b.symbol}?`,
      answer: `${a.symbol} đang giao dịch tại ${fmtVndPrice(a.price)} với P/E ${a.pe != null ? `${fmtViNumber(a.pe, 2)}x` : "chưa có"} và P/B ${a.pb != null ? `${fmtViNumber(a.pb, 2)}x` : "chưa có"}. Trong khi đó, ${b.symbol} giao dịch tại ${fmtVndPrice(b.price)} với P/E ${b.pe != null ? `${fmtViNumber(b.pe, 2)}x` : "chưa có"} và P/B ${b.pb != null ? `${fmtViNumber(b.pb, 2)}x` : "chưa có"}.`,
    },
    {
      question: `Giữa ${a.symbol} và ${b.symbol}, doanh nghiệp nào có hiệu quả sinh lời ROE và quy mô lớn hơn?`,
      answer: `${a.symbol} có ${a.marketCap ? `vốn hóa ${fmtVndCompact(a.marketCap)} và ` : ""}ROE ${a.roePct != null ? `${fmtViNumber(a.roePct, 1)}%` : "đang cập nhật"}, còn ${b.symbol} có ${b.marketCap ? `vốn hóa ${fmtVndCompact(b.marketCap)} và ` : ""}ROE ${b.roePct != null ? `${fmtViNumber(b.roePct, 1)}%` : "đang cập nhật"} (nguồn: HOSE & BCTC trên AIInvest Việt Nam).`,
    },
  ]

  if (return1YA != null && return1YB != null) {
    faqs.push({
      question: `Hiệu suất cổ phiếu ${a.symbol} và ${b.symbol} trong 1 năm qua chênh lệch bao nhiêu?`,
      answer: `Tính trên chuỗi giá đóng cửa lịch sử HOSE 1 năm gần nhất, ${a.symbol} biến động ${fmtSignedPct(return1YA, 1)} so với ${fmtSignedPct(return1YB, 1)} của ${b.symbol} (chênh lệch ${fmtSignedPct(return1YA - return1YB, 1)}). Hiệu suất lịch sử chỉ phục vụ tham chiếu, không bảo đảm kết quả tương lai.`,
    })
  } else {
    faqs.push({
      question: `Điểm định lượng 7-Factor của ${a.symbol} và ${b.symbol} trên AIInvest là bao nhiêu?`,
      answer: `Mô hình 7-Factor trên AIInvest Việt Nam chấm ${a.symbol} ở mức ${a.factorScores?.total_factor_score != null ? `${fmtViNumber(a.factorScores.total_factor_score, 1)}/100` : "đang đồng bộ"} và ${b.symbol} ở mức ${b.factorScores?.total_factor_score != null ? `${fmtViNumber(b.factorScores.total_factor_score, 1)}/100` : "đang đồng bộ"}.`,
    })
  }

  return faqs
}

export function buildComparisonJsonLd(
  a: StockDossier,
  b: StockDossier,
  siteUrl: string,
  faqs: Array<{ question: string; answer: string }>,
) {
  const canonical = `${siteUrl}/compare/${encodeURIComponent(`${a.symbol}-vs-${b.symbol}`)}`
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "AIInvest Việt Nam", item: siteUrl },
          { "@type": "ListItem", position: 2, name: "So sánh Cổ phiếu HOSE", item: `${siteUrl}/tools/compare` },
          { "@type": "ListItem", position: 3, name: `${a.symbol} vs ${b.symbol}`, item: canonical },
        ],
      },
      {
        "@type": "Dataset",
        name: `Bảng so sánh cổ phiếu ${a.symbol} và ${b.symbol} (HOSE) — AIInvest Việt Nam`,
        description: `Dữ liệu đối chiếu P/E, P/B, ROE, vốn hóa, BCTC, 7-Factor và hiệu suất lịch sử giữa ${a.symbol} (${a.companyName}) và ${b.symbol} (${b.companyName}).`,
        url: canonical,
        creator: {
          "@type": "Organization",
          "@id": `${siteUrl}/#organization`,
          name: "AIInvest Việt Nam",
          url: siteUrl,
        },
        inLanguage: "vi-VN",
      },
      {
        "@type": "FAQPage",
        mainEntity: faqs.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: item.answer,
          },
        })),
      },
    ],
  }
}
