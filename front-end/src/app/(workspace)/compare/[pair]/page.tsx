import type { Metadata } from "next"
import NextLink from "next/link"
import { notFound } from "next/navigation"
import { ArrowUpRight } from "lucide-react"
import {
  fetchStockDossier,
  fetchStockOhlcv,
  fetchStockUniverse,
  fmtSignedPct,
  fmtViNumber,
  fmtVndCompact,
  fmtVndPrice,
  formatDateVi,
  isIndexableStock,
} from "@/lib/seo/stock-data"
import {
  buildComparisonAnswerSummary,
  buildComparisonFaqs,
  buildComparisonJsonLd,
  computeRelativeReturnSeries,
  generateTopSectorComparisonPairs,
  parseComparisonPairSlug,
  pickDiverseQuickPairs,
} from "@/lib/seo/compare-pure"
import { isBankSector } from "@/lib/tools/valuation-engine"
import { INDEXABLE_ROBOTS, serializeJsonLd, SITE_NAME, SITE_URL } from "@/lib/seo/site"
import { ToolsSubHeader } from "../../tools/_components/ToolsSubHeader"
import { ComparePairPicker } from "../_components/ComparePairPicker"
import { CompareDualChart } from "../_components/CompareDualChart"

export const dynamic = "force-dynamic"

type PageProps = {
  params: Promise<{ pair: string }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { pair } = await params
  const parsed = parseComparisonPairSlug(pair)
  if (!parsed) {
    return {
      title: "Không tìm thấy cặp so sánh cổ phiếu",
      robots: { index: false, follow: false },
    }
  }

  const [symA, symB] = parsed
  const [a, b] = await Promise.all([fetchStockDossier(symA), fetchStockDossier(symB)])
  if (!a.exists || !b.exists) {
    return {
      title: `Không tìm thấy dữ liệu so sánh ${symA} và ${symB}`,
      robots: { index: false, follow: false },
    }
  }

  const canonical = `${SITE_URL}/compare/${encodeURIComponent(`${a.symbol}-vs-${b.symbol}`)}`
  const title = `So sánh cổ phiếu ${a.symbol} và ${b.symbol} — P/E, P/B, ROE, 7-Factor & Hiệu suất 1 năm`
  const description = buildComparisonAnswerSummary(a, b, null, null)

  return {
    title,
    description,
    alternates: { canonical },
    robots:
      a.indexable && b.indexable
        ? INDEXABLE_ROBOTS
        : { index: false, follow: true },
    openGraph: {
      title: `${a.symbol} vs ${b.symbol} — So sánh Định giá & Hiệu suất HOSE | ${SITE_NAME} Việt Nam`,
      description,
      url: canonical,
      siteName: `${SITE_NAME} Việt Nam`,
      locale: "vi_VN",
      type: "article",
    },
    twitter: {
      card: "summary_large_image",
      title: `So sánh ${a.symbol} vs ${b.symbol} (HOSE) | ${SITE_NAME} Việt Nam`,
      description,
    },
  }
}

interface CompareRow {
  label: string
  valA: string
  valB: string
  winner: "A" | "B" | null
  note?: string
}

function pickWinner(
  a: number | null,
  b: number | null,
  higherIsBetter: boolean,
): "A" | "B" | null {
  if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b) || a === b) return null
  if (higherIsBetter) return a > b ? "A" : "B"
  return a < b ? "A" : "B"
}

export default async function ComparePairPage({ params }: PageProps) {
  const { pair } = await params
  const parsed = parseComparisonPairSlug(pair)
  if (!parsed) notFound()

  const [symA, symB] = parsed
  const [a, b, candlesA, candlesB, universe] = await Promise.all([
    fetchStockDossier(symA),
    fetchStockDossier(symB),
    fetchStockOhlcv(symA, 260),
    fetchStockOhlcv(symB, 260),
    fetchStockUniverse(),
  ])

  if (!a.exists || !b.exists) notFound()

  const relSeries = computeRelativeReturnSeries(candlesA, candlesB, 250)
  const lastRel = relSeries.length > 0 ? relSeries[relSeries.length - 1]! : null
  const return1YA = lastRel ? lastRel.pctA : null
  const return1YB = lastRel ? lastRel.pctB : null

  const summary = buildComparisonAnswerSummary(a, b, return1YA, return1YB)
  const faqs = buildComparisonFaqs(a, b, return1YA, return1YB)
  const jsonLd = buildComparisonJsonLd(a, b, SITE_URL, faqs)

  const qualified = universe.stocks.filter((s) => isIndexableStock(s))
  const allPairs = generateTopSectorComparisonPairs(qualified, 72)
  const nonCurrentPairs = allPairs.filter(
    (p) =>
      p.slug !== `${a.symbol}-vs-${b.symbol}` &&
      p.slug !== `${b.symbol}-vs-${a.symbol}`,
  )
  const rawSiblingPairs = nonCurrentPairs.filter(
    (p) =>
      p.sector === a.sectorCode ||
      p.sector === b.sectorCode ||
      p.symbolA === a.symbol ||
      p.symbolA === b.symbol,
  )
  const siblingPairs = pickDiverseQuickPairs(rawSiblingPairs, 8)
  const quickBarPairs = pickDiverseQuickPairs(nonCurrentPairs, 6)

  const incA = a.fundamentals?.income_statement
  const incB = b.fundamentals?.income_statement
  const grossMarginA =
    incA?.revenue && incA.gross_profit && incA.revenue > 0
      ? (incA.gross_profit / incA.revenue) * 100
      : null
  const grossMarginB =
    incB?.revenue && incB.gross_profit && incB.revenue > 0
      ? (incB.gross_profit / incB.revenue) * 100
      : null
  const netMarginA =
    incA?.revenue && incA.net_income && incA.revenue > 0
      ? (incA.net_income / incA.revenue) * 100
      : null
  const netMarginB =
    incB?.revenue && incB.net_income && incB.revenue > 0
      ? (incB.net_income / incB.revenue) * 100
      : null

  const involvesBank = isBankSector(a.sectorCode) || isBankSector(b.sectorCode)

  const candidateRows: Array<CompareRow & { hideIfBothNull?: boolean; hasData?: boolean }> = [
    {
      label: "Thị giá phiên gần nhất",
      valA: fmtVndPrice(a.price),
      valB: fmtVndPrice(b.price),
      winner: null,
    },
    {
      label: "Biến động phiên",
      valA: fmtSignedPct(a.changePct),
      valB: fmtSignedPct(b.changePct),
      winner: pickWinner(a.changePct, b.changePct, true),
    },
    {
      label: "Hiệu suất giá 1 năm",
      valA: fmtSignedPct(return1YA, 1),
      valB: fmtSignedPct(return1YB, 1),
      winner: pickWinner(return1YA, return1YB, true),
    },
    {
      label: "Vốn hóa thị trường",
      valA: fmtVndCompact(a.marketCap),
      valB: fmtVndCompact(b.marketCap),
      winner: pickWinner(a.marketCap, b.marketCap, true),
      hideIfBothNull: true,
      hasData: a.marketCap != null || b.marketCap != null,
    },
    {
      label: "P/E (Định giá lợi nhuận)",
      valA: a.pe != null ? `${fmtViNumber(a.pe, 2)}x` : "—",
      valB: b.pe != null ? `${fmtViNumber(b.pe, 2)}x` : "—",
      winner: pickWinner(a.pe && a.pe > 0 ? a.pe : null, b.pe && b.pe > 0 ? b.pe : null, false),
      note: "Thấp hơn = rẻ hơn theo lợi nhuận",
    },
    {
      label: "P/B (Định giá sổ sách)",
      valA: a.pb != null ? `${fmtViNumber(a.pb, 2)}x` : "—",
      valB: b.pb != null ? `${fmtViNumber(b.pb, 2)}x` : "—",
      winner: pickWinner(a.pb && a.pb > 0 ? a.pb : null, b.pb && b.pb > 0 ? b.pb : null, false),
      note: "Thấp hơn = chiết khấu sổ sách",
    },
    {
      label: "ROE (Hiệu quả vốn chủ)",
      valA: a.roePct != null ? `${fmtViNumber(a.roePct, 1)}%` : "—",
      valB: b.roePct != null ? `${fmtViNumber(b.roePct, 1)}%` : "—",
      winner: pickWinner(a.roePct, b.roePct, true),
    },
    {
      label: "Nợ / Vốn chủ sở hữu",
      valA: a.debtToEquity != null ? `${fmtViNumber(a.debtToEquity, 2)}x` : "—",
      valB: b.debtToEquity != null ? `${fmtViNumber(b.debtToEquity, 2)}x` : "—",
      winner: involvesBank ? null : pickWinner(a.debtToEquity, b.debtToEquity, false),
      note: involvesBank ? "Đặc thù đòn bẩy tiền gửi của ngành Ngân hàng" : undefined,
    },
    {
      label: "Điểm định lượng 7-Factor",
      valA:
        a.factorScores?.total_factor_score != null
          ? `${fmtViNumber(a.factorScores.total_factor_score, 1)}/100`
          : "—",
      valB:
        b.factorScores?.total_factor_score != null
          ? `${fmtViNumber(b.factorScores.total_factor_score, 1)}/100`
          : "—",
      winner: pickWinner(
        a.factorScores?.total_factor_score ?? null,
        b.factorScores?.total_factor_score ?? null,
        true,
      ),
      hideIfBothNull: true,
      hasData:
        a.factorScores?.total_factor_score != null || b.factorScores?.total_factor_score != null,
    },
    {
      label: "Biên lợi nhuận gộp",
      valA: grossMarginA != null ? `${fmtViNumber(grossMarginA, 1)}%` : "—",
      valB: grossMarginB != null ? `${fmtViNumber(grossMarginB, 1)}%` : "—",
      winner: pickWinner(grossMarginA, grossMarginB, true),
      hideIfBothNull: true,
      hasData: grossMarginA != null || grossMarginB != null,
    },
    {
      label: "Biên lợi nhuận ròng",
      valA: netMarginA != null ? `${fmtViNumber(netMarginA, 1)}%` : "—",
      valB: netMarginB != null ? `${fmtViNumber(netMarginB, 1)}%` : "—",
      winner: pickWinner(netMarginA, netMarginB, true),
      hideIfBothNull: true,
      hasData: netMarginA != null || netMarginB != null,
    },
    {
      label: "RSI (14 phiên)",
      valA: a.rsi14 != null ? fmtViNumber(a.rsi14, 1) : "—",
      valB: b.rsi14 != null ? fmtViNumber(b.rsi14, 1) : "—",
      winner: null,
    },
  ]

  const rows: CompareRow[] = candidateRows.filter((r) => !r.hideIfBothNull || r.hasData)

  const asOfLabel = formatDateVi(a.asOf || b.asOf)

  return (
    <article className="min-h-[calc(100dvh-48px)] bg-surface flex flex-col">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />

      <ToolsSubHeader
        activeTab="compare"
        metaText={`${a.symbol} vs ${b.symbol} · Phiên ${asOfLabel}`}
      />

      <ComparePairPicker
        initialA={a.symbol}
        initialB={b.symbol}
        quickPairs={quickBarPairs}
      />

      {/* Headline Pair Summary (Answer-First GEO) */}
      <section className="px-5 py-4 lg:px-6 border-b border-line bg-surface space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-[19px] sm:text-[21px] font-semibold tracking-tight text-ink">
            So sánh cổ phiếu <span className="font-mono text-mineral">{a.symbol}</span> và{" "}
            <span className="font-mono text-gold">{b.symbol}</span>{" "}
            <span className="font-normal text-[14px] text-secondary">
              ({a.sectorLabel === b.sectorLabel ? a.sectorLabel : `${a.sectorLabel} · ${b.sectorLabel}`})
            </span>
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <NextLink
              href={`/tools/valuation?symbol=${encodeURIComponent(a.symbol)}`}
              className="inline-flex h-7.5 items-center gap-1 rounded-[6px] border border-line px-2.5 font-medium text-ink-2 hover:border-mineral hover:text-mineral transition-colors"
            >
              <span>Định giá {a.symbol}</span>
              <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </NextLink>
            <NextLink
              href={`/tools/valuation?symbol=${encodeURIComponent(b.symbol)}`}
              className="inline-flex h-7.5 items-center gap-1 rounded-[6px] border border-line px-2.5 font-medium text-ink-2 hover:border-gold hover:text-gold transition-colors"
            >
              <span>Định giá {b.symbol}</span>
              <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </NextLink>
          </div>
        </div>
        <p className="text-[13.5px] leading-[1.7] text-ink-2 max-w-[90ch]">{summary}</p>
      </section>

      {/* Main Split: Dual Relative Chart + Comparison Matrix */}
      <div className="divide-y divide-line">
        <CompareDualChart
          symbolA={a.symbol}
          symbolB={b.symbol}
          nameA={a.companyName}
          nameB={b.companyName}
          candlesA={candlesA}
          candlesB={candlesB}
          peA={a.pe}
          peB={b.pe}
          roeA={a.roePct}
          roeB={b.roePct}
          asOfLabel={asOfLabel}
        />

        <section aria-labelledby="compare-matrix-heading" className="bg-surface">
          <div className="px-5 py-3 lg:px-6 border-b border-line flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="compare-matrix-heading" className="text-[14px] font-semibold text-ink">
              Bảng đối chiếu {rows.length} chỉ tiêu định giá &amp; chất lượng BCTC
            </h2>
            <span className="font-mono text-[11px] text-muted">
              Ô tô màu xanh thể hiện mã vượt trội hơn ở chỉ tiêu định lượng tương ứng
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-line bg-paper/45 text-[11px] font-semibold uppercase tracking-wider text-muted">
                  <th scope="col" className="py-2.5 pl-5 pr-3 lg:pl-6 w-[38%]">Chỉ tiêu</th>
                  <th scope="col" className="py-2.5 px-4 text-right w-[31%]">
                    <NextLink
                      href={`/stock/${encodeURIComponent(a.symbol)}`}
                      className="font-mono text-mineral hover:underline"
                    >
                      {a.symbol}
                    </NextLink>{" "}
                    <span className="hidden sm:inline font-normal normal-case text-secondary">
                      — {a.companyName}
                    </span>
                  </th>
                  <th scope="col" className="py-2.5 pl-4 pr-5 lg:pr-6 text-right w-[31%]">
                    <NextLink
                      href={`/stock/${encodeURIComponent(b.symbol)}`}
                      className="font-mono text-gold hover:underline"
                    >
                      {b.symbol}
                    </NextLink>{" "}
                    <span className="hidden sm:inline font-normal normal-case text-secondary">
                      — {b.companyName}
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/65">
                {rows.map((row) => (
                  <tr key={row.label} className="hover:bg-soft/35 transition-colors">
                    <th scope="row" className="py-2.5 pl-5 pr-3 lg:pl-6 font-medium text-ink">
                      <div>{row.label}</div>
                      {row.note && (
                        <div className="text-[11px] font-normal text-muted">{row.note}</div>
                      )}
                    </th>
                    <td
                      className={`py-2.5 px-4 text-right font-mono tnum whitespace-nowrap ${
                        row.winner === "A"
                          ? "bg-gain/10 text-gain font-semibold"
                          : "text-ink"
                      }`}
                    >
                      {row.valA}
                    </td>
                    <td
                      className={`py-2.5 pl-4 pr-5 lg:pr-6 text-right font-mono tnum whitespace-nowrap ${
                        row.winner === "B"
                          ? "bg-gain/10 text-gain font-semibold"
                          : "text-ink"
                      }`}
                    >
                      {row.valB}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Hub-and-Spoke Related Same-Sector Comparisons + FAQs */}
        <section className="px-5 py-5 lg:px-6 bg-paper/20 space-y-5">
          {siblingPairs.length > 0 && (
            <div className="space-y-2.5">
              <h2 className="text-[13.5px] font-semibold text-ink">
                Các cặp so sánh cùng nhóm ngành liên quan
              </h2>
              <div className="flex flex-wrap gap-2">
                {siblingPairs.map((sp) => (
                  <NextLink
                    key={sp.slug}
                    href={`/compare/${encodeURIComponent(sp.slug)}`}
                    className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-line bg-surface px-3 font-mono text-[12px] font-semibold text-ink hover:border-mineral hover:text-mineral transition-colors"
                  >
                    <span>
                      {sp.symbolA} vs {sp.symbolB}
                    </span>
                    <ArrowUpRight className="h-3 w-3 text-muted" aria-hidden="true" />
                  </NextLink>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-x-6 gap-y-4 border-t border-line/70 pt-4">
            {faqs.map((item) => (
              <div key={item.question} className="space-y-1">
                <h3 className="text-[13px] font-semibold text-ink leading-snug">{item.question}</h3>
                <p className="text-[12.5px] leading-relaxed text-secondary">{item.answer}</p>
              </div>
            ))}
          </div>
        </section>
      </div>

      <footer className="border-t border-line bg-paper/30 px-5 py-3 text-[12px] text-secondary flex flex-wrap items-center justify-between gap-2">
        <span>
          Bảng đối chiếu tổng hợp thuần định lượng từ dữ liệu công bố HOSE nhằm hỗ trợ nghiên cứu; không phải khuyến nghị mua bán chứng khoán.
        </span>
        <span className="font-mono text-[11.5px] text-muted shrink-0">
          Nguồn: HOSE · AIInvest Việt Nam
        </span>
      </footer>
    </article>
  )
}
