import type { Metadata } from "next"
import NextLink from "next/link"
import { notFound } from "next/navigation"
import { ArrowUpRight, ChevronRight, Cpu, ExternalLink, Info, ShieldCheck } from "lucide-react"
import {
  buildStockAnswerSummary,
  buildStockFaqs,
  buildStockJsonLd,
  fetchStockDossier,
  fmtSignedPct,
  fmtViNumber,
  fmtVndCompact,
  fmtVndPrice,
  formatDateVi,
  normalizeSymbol,
} from "@/lib/seo/stock-data"
import { serializeJsonLd, SITE_NAME, SITE_URL } from "@/lib/seo/site"
import { StockProfileActions } from "./_components/StockProfileActions"

export const revalidate = 900

type PageProps = {
  params: Promise<{ symbol: string }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { symbol: rawSymbol } = await params
  const symbol = normalizeSymbol(rawSymbol)
  const dossier = await fetchStockDossier(symbol)

  if (!dossier.exists) {
    return {
      title: `Không tìm thấy mã ${symbol}`,
      robots: { index: false, follow: false },
    }
  }

  const canonical = `${SITE_URL}/stock/${encodeURIComponent(dossier.symbol)}`
  const priceText = fmtVndPrice(dossier.price)
  const peText = dossier.pe != null ? `P/E ${fmtViNumber(dossier.pe, 2)}x` : null
  const roeText = dossier.roePct != null ? `ROE ${fmtViNumber(dossier.roePct, 1)}%` : null
  const scoreText =
    dossier.factorScores?.total_factor_score != null
      ? `7-Factor ${fmtViNumber(dossier.factorScores.total_factor_score, 1)}/100`
      : null
  const metricSummary = [priceText !== "—" ? `Giá ${priceText}` : null, peText, roeText, scoreText]
    .filter(Boolean)
    .join(" · ")

  const title = `Cổ phiếu ${dossier.symbol} (${dossier.companyName}) — Giá, BCTC, P/E, ROE & 7-Factor`
  const description = metricSummary
    ? `Hồ sơ phân tích cổ phiếu ${dossier.symbol} (${dossier.companyName}, sàn ${dossier.exchange}): ${metricSummary}. Xem BCTC, cổ tức, khối ngoại và hỏi AI Research trên ${SITE_NAME}.`
    : buildStockAnswerSummary(dossier)

  return {
    title,
    description,
    alternates: {
      canonical,
      types: {
        "text/markdown": `${canonical}/md`,
      },
    },
    robots: dossier.indexable
      ? { index: true, follow: true }
      : { index: false, follow: true },
    openGraph: {
      title: `${dossier.symbol} — ${dossier.companyName} | ${SITE_NAME}`,
      description,
      url: canonical,
      siteName: SITE_NAME,
      locale: "vi_VN",
      type: "article",
    },
    twitter: {
      card: "summary_large_image",
      title: `${dossier.symbol} (${priceText}) — Hồ sơ Tài chính & 7-Factor | ${SITE_NAME}`,
      description,
    },
  }
}

function priceToneClass(
  price: number | null,
  ref: number | null,
  ceiling: number | null,
  floor: number | null,
  changePct: number | null,
): string {
  if (price != null && ceiling != null && ceiling > 0 && price >= ceiling) return "text-ceiling"
  if (price != null && floor != null && floor > 0 && price <= floor) return "text-floor"
  if (price != null && ref != null && ref > 0 && price === ref) return "text-ref"
  if (changePct != null) {
    if (changePct > 0.001) return "text-gain"
    if (changePct < -0.001) return "text-loss"
    return "text-ref"
  }
  return "text-ink"
}

export default async function StockProfilePage({ params }: PageProps) {
  const { symbol: rawSymbol } = await params
  const symbol = normalizeSymbol(rawSymbol)
  const dossier = await fetchStockDossier(symbol)

  if (!dossier.exists) {
    notFound()
  }

  const summaryText = buildStockAnswerSummary(dossier)
  const faqs = buildStockFaqs(dossier)
  const jsonLd = buildStockJsonLd(dossier, faqs)
  const tone = priceToneClass(
    dossier.price,
    dossier.refPrice,
    dossier.ceilingPrice,
    dossier.floorPrice,
    dossier.changePct,
  )

  const inc = dossier.fundamentals?.income_statement
  const bs = dossier.fundamentals?.balance_sheet
  const cf = dossier.fundamentals?.cash_flow
  const fs = dossier.factorScores
  const ff = dossier.foreignFlow
  const finPeriod = inc?.period || bs?.period || cf?.period || null

  const grossMarginPct =
    inc?.revenue && inc.gross_profit && inc.revenue > 0
      ? (inc.gross_profit / inc.revenue) * 100
      : null
  const netMarginPct =
    inc?.revenue && inc.net_income && inc.revenue > 0
      ? (inc.net_income / inc.revenue) * 100
      : null

  const factorRows = fs
    ? [
        { key: "value", label: "Giá trị (Value)", score: fs.value_score, hint: "Định giá P/E, P/B so với nền tảng" },
        { key: "growth", label: "Tăng trưởng (Growth)", score: fs.growth_score, hint: "Đà tăng doanh thu & lợi nhuận" },
        { key: "quality", label: "Chất lượng (Quality)", score: fs.quality_score, hint: "ROE, biên lợi nhuận, đòn bẩy" },
        { key: "momentum", label: "Động lượng (Momentum)", score: fs.momentum_score, hint: "Xu hướng giá trung hạn" },
        { key: "low_vol", label: "Ổn định (Low-Vol)", score: fs.low_vol_score, hint: "Mức kiểm soát biến động giá" },
        { key: "size", label: "Quy mô (Size)", score: fs.size_score, hint: "Vốn hóa & thanh khoản HOSE" },
        { key: "dividend", label: "Cổ tức (Dividend)", score: fs.dividend_score, hint: "Tính đều đặn chi trả cổ tức" },
      ]
    : []

  return (
    <article className="w-full min-h-[calc(100dvh-48px)] bg-paper">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />

      {/* Top Sticky-Friendly Breadcrumb + Header Band */}
      <header className="border-b border-line bg-surface">
        <div className="mx-auto max-w-[1320px] px-4 py-4 sm:px-6 lg:px-8">
          <nav
            aria-label="Breadcrumb"
            className="flex flex-wrap items-center gap-1.5 text-[12px] text-secondary"
          >
            <NextLink href="/" className="hover:text-ink transition-colors">
              Trang chủ
            </NextLink>
            <ChevronRight className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
            <NextLink href="/discovery" className="hover:text-ink transition-colors">
              Bộ lọc HOSE
            </NextLink>
            <ChevronRight className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
            <NextLink href="/sectors" className="hover:text-ink transition-colors">
              {dossier.sectorLabel}
            </NextLink>
            <ChevronRight className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
            <span className="font-mono font-semibold text-ink">{dossier.symbol}</span>
          </nav>

          <div className="mt-3 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-[5px] border border-line-strong bg-paper px-2 py-0.5 font-mono text-[11px] font-semibold tracking-wide text-ink">
                  {dossier.exchange}
                </span>
                <span className="rounded-[5px] border border-mineral/25 bg-mineral/10 px-2 py-0.5 text-[11.5px] font-medium text-mineral">
                  {dossier.sectorLabel}
                </span>
                {dossier.signal && (
                  <span className="rounded-[5px] border border-line bg-soft px-2 py-0.5 font-mono text-[11px] text-secondary">
                    Tín hiệu: {dossier.signal}
                  </span>
                )}
                {dossier.heldByAiFund && (
                  <NextLink
                    href="/agent"
                    className="inline-flex items-center gap-1 rounded-[5px] border border-teal/35 bg-teal/10 px-2 py-0.5 text-[11.5px] font-semibold text-teal hover:bg-teal/15 transition-colors"
                  >
                    <Cpu className="h-3 w-3" aria-hidden="true" />
                    <span>Đang có trong Quỹ 12 AI Agents</span>
                  </NextLink>
                )}
              </div>

              <h1 className="text-[22px] sm:text-[26px] font-semibold tracking-tight text-ink leading-tight">
                {dossier.symbol}{" "}
                <span className="font-normal text-secondary">— {dossier.companyName}</span>
              </h1>

              <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1.5 pt-0.5">
                <span className={`font-mono text-[28px] sm:text-[32px] font-bold tnum leading-none ${tone}`}>
                  {fmtVndPrice(dossier.price)}
                </span>
                {dossier.changePct != null && (
                  <span className={`font-mono text-[14px] font-semibold tnum ${tone}`}>
                    {dossier.change != null
                      ? `${dossier.change > 0 ? "+" : ""}${Math.round(dossier.change).toLocaleString("vi-VN")} ₫ (`
                      : ""}
                    {fmtSignedPct(dossier.changePct)}
                    {dossier.change != null ? ")" : ""}
                  </span>
                )}
                <span className="font-mono text-[11.5px] text-muted tnum">
                  Cập nhật: {dossier.asOf ? formatDateVi(dossier.asOf) : "phiên gần nhất"} · Nguồn: HOSE
                </span>
              </div>
            </div>

            <StockProfileActions symbol={dossier.symbol} companyName={dossier.companyName} />
          </div>

          {/* Core Session & Valuation Strip */}
          <dl className="mt-4 grid grid-cols-2 gap-2.5 border-t border-line pt-4 sm:grid-cols-4 lg:grid-cols-8">
            <div className="rounded-[8px] border border-line/80 bg-paper/65 px-3 py-2">
              <dt className="text-[10.5px] font-medium uppercase tracking-wider text-muted">Vốn hóa</dt>
              <dd className="mt-1 font-mono text-[13px] font-semibold text-ink tnum">
                {fmtVndCompact(dossier.marketCap)}
              </dd>
            </div>
            <div className="rounded-[8px] border border-line/80 bg-paper/65 px-3 py-2">
              <dt className="text-[10.5px] font-medium uppercase tracking-wider text-muted">P/E</dt>
              <dd className="mt-1 font-mono text-[13px] font-semibold text-ink tnum">
                {dossier.pe != null ? `${fmtViNumber(dossier.pe, 2)}x` : "—"}
              </dd>
            </div>
            <div className="rounded-[8px] border border-line/80 bg-paper/65 px-3 py-2">
              <dt className="text-[10.5px] font-medium uppercase tracking-wider text-muted">P/B</dt>
              <dd className="mt-1 font-mono text-[13px] font-semibold text-ink tnum">
                {dossier.pb != null ? `${fmtViNumber(dossier.pb, 2)}x` : "—"}
              </dd>
            </div>
            <div className="rounded-[8px] border border-line/80 bg-paper/65 px-3 py-2">
              <dt className="text-[10.5px] font-medium uppercase tracking-wider text-muted">ROE</dt>
              <dd className="mt-1 font-mono text-[13px] font-semibold text-teal tnum">
                {dossier.roePct != null ? `${fmtViNumber(dossier.roePct, 2)}%` : "—"}
              </dd>
            </div>
            <div className="rounded-[8px] border border-line/80 bg-paper/65 px-3 py-2">
              <dt className="text-[10.5px] font-medium uppercase tracking-wider text-muted">Nợ / VCSH</dt>
              <dd className="mt-1 font-mono text-[13px] font-semibold text-ink tnum">
                {dossier.debtToEquity != null ? fmtViNumber(dossier.debtToEquity, 2) : "—"}
              </dd>
            </div>
            <div className="rounded-[8px] border border-line/80 bg-paper/65 px-3 py-2">
              <dt className="text-[10.5px] font-medium uppercase tracking-wider text-muted">KL phiên</dt>
              <dd className="mt-1 font-mono text-[13px] font-semibold text-ink tnum">
                {dossier.volume != null ? Math.round(dossier.volume).toLocaleString("vi-VN") : "—"}
              </dd>
            </div>
            <div className="rounded-[8px] border border-line/80 bg-paper/65 px-3 py-2">
              <dt className="text-[10.5px] font-medium uppercase tracking-wider text-muted">Trần / TC / Sàn</dt>
              <dd className="mt-1 font-mono text-[11.5px] font-medium tnum whitespace-nowrap">
                <span className="text-ceiling">{dossier.ceilingPrice ? Math.round(dossier.ceilingPrice).toLocaleString("vi-VN") : "—"}</span>
                <span className="text-muted"> / </span>
                <span className="text-ref">{dossier.refPrice ? Math.round(dossier.refPrice).toLocaleString("vi-VN") : "—"}</span>
                <span className="text-muted"> / </span>
                <span className="text-floor">{dossier.floorPrice ? Math.round(dossier.floorPrice).toLocaleString("vi-VN") : "—"}</span>
              </dd>
            </div>
            <div className="rounded-[8px] border border-line/80 bg-paper/65 px-3 py-2">
              <dt className="text-[10.5px] font-medium uppercase tracking-wider text-muted">7-Factor</dt>
              <dd className="mt-1 font-mono text-[13px] font-semibold text-mineral tnum">
                {fs?.total_factor_score != null ? `${fmtViNumber(fs.total_factor_score, 1)}/100` : "—"}
              </dd>
            </div>
          </dl>
        </div>
      </header>

      {/* Main Content Container */}
      <div className="mx-auto max-w-[1320px] px-4 py-6 sm:px-6 lg:px-8 space-y-6">
        {/* Answer-First Executive Summary (Princeton GEO Block) */}
        <section
          aria-labelledby="stock-summary-heading"
          className="rounded-[12px] border border-line bg-surface p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2
              id="stock-summary-heading"
              className="text-[15px] font-semibold text-ink tracking-tight"
            >
              Tổng quan định lượng cổ phiếu {dossier.symbol}
            </h2>
            {(dossier.sectorMedianPe != null || dossier.sectorMedianRoe != null) && (
              <span className="font-mono text-[11.5px] text-secondary tnum">
                Trung vị ngành {dossier.sectorLabel}: P/E {fmtViNumber(dossier.sectorMedianPe, 2)}x · ROE{" "}
                {fmtViNumber(dossier.sectorMedianRoe, 1)}%
              </span>
            )}
          </div>
          <p className="mt-2.5 text-[14px] leading-[1.75] text-ink-2">{summaryText}</p>
        </section>

        {/* 2-Column Primary Grid: Financials + 7-Factor Quant */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
          {/* Left Column: Semantic Financial Statements */}
          <section
            aria-labelledby="stock-financials-heading"
            className="rounded-[12px] border border-line bg-surface overflow-hidden"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5">
              <div>
                <h2 id="stock-financials-heading" className="text-[15px] font-semibold text-ink">
                  Báo cáo tài chính &amp; Hiệu quả sinh lời
                </h2>
                <p className="text-[12px] text-secondary">
                  Kỳ báo cáo gần nhất: {finPeriod ? formatDateVi(finPeriod) : "Đang đồng bộ"} · Đơn vị: VND
                </p>
              </div>
              {dossier.rsi14 != null && (
                <span className="rounded-[6px] border border-line bg-paper px-2.5 py-1 font-mono text-[11.5px] text-secondary tnum">
                  RSI(14): <strong className="text-ink">{fmtViNumber(dossier.rsi14, 1)}</strong>
                </span>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[13px]">
                <caption className="sr-only">
                  Bảng tổng hợp kết quả kinh doanh, bảng cân đối kế toán và lưu chuyển tiền tệ của {dossier.symbol}
                </caption>
                <thead>
                  <tr className="border-b border-line bg-paper/60 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    <th scope="col" className="py-2.5 pl-5 pr-3">Chỉ tiêu tài chính</th>
                    <th scope="col" className="py-2.5 px-3 text-right">Giá trị</th>
                    <th scope="col" className="py-2.5 pl-3 pr-5 text-right">Ghi chú</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/70">
                  <tr>
                    <th scope="row" className="py-2.5 pl-5 pr-3 font-medium text-ink">Doanh thu thuần</th>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-ink tnum">
                      {fmtVndCompact(inc?.revenue)}
                    </td>
                    <td className="py-2.5 pl-3 pr-5 text-right text-[12px] text-secondary">
                      Kỳ {inc?.period ? formatDateVi(inc.period) : "—"}
                    </td>
                  </tr>
                  <tr>
                    <th scope="row" className="py-2.5 pl-5 pr-3 font-medium text-ink">Lợi nhuận gộp</th>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-ink tnum">
                      {fmtVndCompact(inc?.gross_profit)}
                    </td>
                    <td className="py-2.5 pl-3 pr-5 text-right font-mono text-[12px] text-secondary tnum">
                      {grossMarginPct != null ? `Biên ${fmtViNumber(grossMarginPct, 1)}%` : "—"}
                    </td>
                  </tr>
                  <tr>
                    <th scope="row" className="py-2.5 pl-5 pr-3 font-medium text-ink">Lợi nhuận hoạt động (EBIT)</th>
                    <td className="py-2.5 px-3 text-right font-mono text-ink tnum">
                      {fmtVndCompact(inc?.operating_income)}
                    </td>
                    <td className="py-2.5 pl-3 pr-5 text-right font-mono text-[12px] text-secondary tnum">
                      EBITDA: {fmtVndCompact(inc?.ebitda)}
                    </td>
                  </tr>
                  <tr>
                    <th scope="row" className="py-2.5 pl-5 pr-3 font-medium text-ink">Lợi nhuận sau thuế (LNST)</th>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-gain tnum">
                      {fmtVndCompact(inc?.net_income)}
                    </td>
                    <td className="py-2.5 pl-3 pr-5 text-right font-mono text-[12px] text-secondary tnum">
                      {netMarginPct != null ? `Biên ròng ${fmtViNumber(netMarginPct, 1)}%` : "—"}
                    </td>
                  </tr>
                  <tr>
                    <th scope="row" className="py-2.5 pl-5 pr-3 font-medium text-ink">Tổng tài sản</th>
                    <td className="py-2.5 px-3 text-right font-mono text-ink tnum">
                      {fmtVndCompact(bs?.total_assets)}
                    </td>
                    <td className="py-2.5 pl-3 pr-5 text-right font-mono text-[12px] text-secondary tnum">
                      ROA: {dossier.roaPct != null ? `${fmtViNumber(dossier.roaPct, 2)}%` : "—"}
                    </td>
                  </tr>
                  <tr>
                    <th scope="row" className="py-2.5 pl-5 pr-3 font-medium text-ink">Vốn chủ sở hữu</th>
                    <td className="py-2.5 px-3 text-right font-mono text-ink tnum">
                      {fmtVndCompact(bs?.total_equity)}
                    </td>
                    <td className="py-2.5 pl-3 pr-5 text-right font-mono text-[12px] text-secondary tnum">
                      Nợ PT: {fmtVndCompact(bs?.total_liabilities)}
                    </td>
                  </tr>
                  <tr>
                    <th scope="row" className="py-2.5 pl-5 pr-3 font-medium text-ink">Tiền &amp; tương đương tiền</th>
                    <td className="py-2.5 px-3 text-right font-mono text-ink tnum">
                      {fmtVndCompact(bs?.cash_and_equivalents)}
                    </td>
                    <td className="py-2.5 pl-3 pr-5 text-right font-mono text-[12px] text-secondary tnum">
                      Nợ vay ngắn hạn: {fmtVndCompact(bs?.short_term_debt)}
                    </td>
                  </tr>
                  <tr>
                    <th scope="row" className="py-2.5 pl-5 pr-3 font-medium text-ink">Dòng tiền kinh doanh (CFO)</th>
                    <td
                      className={`py-2.5 px-3 text-right font-mono font-semibold tnum ${
                        (cf?.CFO ?? 0) >= 0 ? "text-gain" : "text-loss"
                      }`}
                    >
                      {fmtVndCompact(cf?.CFO)}
                    </td>
                    <td className="py-2.5 pl-3 pr-5 text-right font-mono text-[12px] text-secondary tnum">
                      CapEx: {fmtVndCompact(cf?.capital_expenditures)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {/* Right Column: Proprietary 7-Factor Quant Score + 12 AI Agents Benchmark */}
          <div className="space-y-6">
            <section
              aria-labelledby="stock-factors-heading"
              className="rounded-[12px] border border-line bg-surface p-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 id="stock-factors-heading" className="text-[15px] font-semibold text-ink">
                    Chấm điểm Định lượng 7-Factor
                  </h2>
                  <p className="mt-0.5 text-[12px] text-secondary">
                    Thang điểm chuẩn hóa 0–100 độc quyền của AIInvest trên sàn HOSE
                  </p>
                </div>
                {fs?.total_factor_score != null && (
                  <div className="text-right shrink-0">
                    <div className="font-mono text-[22px] font-bold text-mineral tnum leading-none">
                      {fmtViNumber(fs.total_factor_score, 1)}
                    </div>
                    <div className="mt-1 font-mono text-[10.5px] text-muted tnum">
                      {fs.factor_percentile != null
                        ? `Phân vị ${Math.round(fs.factor_percentile)}/100`
                        : "Tổng điểm"}
                    </div>
                  </div>
                )}
              </div>

              {factorRows.length > 0 ? (
                <div className="mt-4 space-y-3">
                  {factorRows.map((row) => {
                    const pct = Math.max(0, Math.min(100, Number(row.score ?? 0)))
                    const barColor =
                      pct >= 65 ? "bg-gain" : pct >= 40 ? "bg-mineral" : "bg-warning"
                    return (
                      <div key={row.key} className="space-y-1">
                        <div className="flex items-baseline justify-between gap-2 text-[12.5px]">
                          <span className="font-medium text-ink">{row.label}</span>
                          <span className="font-mono font-semibold text-ink tnum">
                            {fmtViNumber(row.score, 1)}
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-soft">
                          <div
                            className={`h-full rounded-full ${barColor}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <p className="text-[11px] text-muted">{row.hint}</p>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <p className="mt-4 text-[13px] text-secondary">
                  Chưa đủ chuỗi lịch sử tài chính để chấm đầy đủ 7 nhân tố cho mã {dossier.symbol}.
                </p>
              )}
            </section>

            {/* Quỹ mẫu 12 AI Agents Callout */}
            {dossier.aiFund && (
              <section
                aria-labelledby="ai-fund-callout-heading"
                className="rounded-[12px] border border-mineral/30 bg-surface p-5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-2 text-[13px] font-semibold text-ink">
                    <Cpu className="h-4 w-4 text-mineral" aria-hidden="true" />
                    <h2 id="ai-fund-callout-heading">Mốc chuẩn Quỹ mẫu 12 AI Agents</h2>
                  </div>
                  <span
                    className={`font-mono text-[12.5px] font-semibold tnum ${
                      (dossier.aiFund.totalReturnPct ?? 0) >= 0 ? "text-gain" : "text-loss"
                    }`}
                  >
                    {fmtSignedPct(dossier.aiFund.totalReturnPct)}
                  </span>
                </div>
                <p className="mt-2 text-[12.5px] leading-relaxed text-secondary">
                  {dossier.heldByAiFund
                    ? `${dossier.symbol} hiện đang nằm trong danh mục thực chiến công khai của Quỹ mẫu 12 AI Agents (NAV hiện tại ${fmtVndCompact(dossier.aiFund.navVnd)}).`
                    : `Quỹ mẫu 12 AI Agents hiện nắm giữ ${dossier.aiFund.holdings.length > 0 ? dossier.aiFund.holdings.join(", ") : "tiền mặt"} với NAV ${fmtVndCompact(dossier.aiFund.navVnd)}. Bạn có thể so kè danh mục 1 tỷ ₫ trực tiếp với 12 AI Agents.`}
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-3 text-[12.5px] font-medium">
                  <NextLink
                    href="/arena"
                    className="inline-flex items-center gap-1 text-mineral hover:underline"
                  >
                    <span>Vào Đấu trường 1 Tỷ</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </NextLink>
                  <NextLink
                    href="/agent"
                    className="inline-flex items-center gap-1 text-secondary hover:text-ink transition-colors"
                  >
                    <span>Xem AI War Room</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </NextLink>
                </div>
              </section>
            )}
          </div>
        </div>

        {/* 2-Column Secondary Grid: Foreign Flow & Dividends + Recent Filings/News */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Foreign Flow & Dividends */}
          <section
            aria-labelledby="stock-flow-div-heading"
            className="rounded-[12px] border border-line bg-surface overflow-hidden"
          >
            <div className="border-b border-line px-5 py-3.5">
              <h2 id="stock-flow-div-heading" className="text-[15px] font-semibold text-ink">
                Giao dịch khối ngoại &amp; Lịch sử cổ tức
              </h2>
            </div>

            <div className="p-5 space-y-5">
              {ff && (
                <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-[8px] border border-line/80 bg-paper/60 p-2.5">
                    <dt className="text-[10.5px] text-muted uppercase">Mua ròng KL</dt>
                    <dd
                      className={`mt-1 font-mono text-[13px] font-semibold tnum ${
                        (ff.net_foreign_qty ?? 0) >= 0 ? "text-gain" : "text-loss"
                      }`}
                    >
                      {ff.net_foreign_qty != null
                        ? `${ff.net_foreign_qty > 0 ? "+" : ""}${Math.round(ff.net_foreign_qty).toLocaleString("vi-VN")}`
                        : "—"}
                    </dd>
                  </div>
                  <div className="rounded-[8px] border border-line/80 bg-paper/60 p-2.5">
                    <dt className="text-[10.5px] text-muted uppercase">Mua ròng GT</dt>
                    <dd
                      className={`mt-1 font-mono text-[13px] font-semibold tnum ${
                        (ff.net_foreign_value ?? 0) >= 0 ? "text-gain" : "text-loss"
                      }`}
                    >
                      {fmtVndCompact(ff.net_foreign_value)}
                    </dd>
                  </div>
                  <div className="rounded-[8px] border border-line/80 bg-paper/60 p-2.5">
                    <dt className="text-[10.5px] text-muted uppercase">Sở hữu NN</dt>
                    <dd className="mt-1 font-mono text-[13px] font-semibold text-ink tnum">
                      {ff.foreign_ownership_pct != null ? `${fmtViNumber(ff.foreign_ownership_pct, 1)}%` : "—"}
                    </dd>
                  </div>
                  <div className="rounded-[8px] border border-line/80 bg-paper/60 p-2.5">
                    <dt className="text-[10.5px] text-muted uppercase">Room còn lại</dt>
                    <dd className="mt-1 font-mono text-[13px] font-semibold text-ink tnum">
                      {ff.room_foreign != null ? `${fmtViNumber(ff.room_foreign, 1)}%` : "—"}
                    </dd>
                  </div>
                </dl>
              )}

              <div>
                <h3 className="text-[13px] font-semibold text-ink mb-2">Sự kiện cổ tức gần đây</h3>
                {dossier.dividends.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-[12.5px]">
                      <caption className="sr-only">Lịch sử chi trả cổ tức của {dossier.symbol}</caption>
                      <thead>
                        <tr className="border-b border-line text-[10.5px] uppercase tracking-wider text-muted">
                          <th scope="col" className="py-2 pr-3">GDKHQ</th>
                          <th scope="col" className="py-2 px-2">Chi tiết</th>
                          <th scope="col" className="py-2 pl-2 text-right">Giá trị</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line/60">
                        {dossier.dividends.slice(0, 6).map((div, idx) => (
                          <tr key={`${div.exDate || idx}-${div.type || idx}`}>
                            <td className="py-2 pr-3 font-mono text-secondary tnum whitespace-nowrap">
                              {div.exDate || "—"}
                            </td>
                            <td className="py-2 px-2 text-ink-2">
                              {div.note || (div.type === "STOCK_DIVIDEND" ? "Cổ tức bằng cổ phiếu" : "Cổ tức tiền mặt")}
                            </td>
                            <td className="py-2 pl-2 text-right font-mono font-semibold text-ink tnum whitespace-nowrap">
                              {div.value != null && div.value > 0
                                ? `${Math.round(div.value).toLocaleString("vi-VN")} ₫`
                                : div.ratio != null && div.ratio > 0
                                  ? `${fmtViNumber(div.ratio * 100, 1)}%`
                                  : "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-[12.5px] text-muted">
                    Chưa có sự kiện cổ tức mới trong giai đoạn cập nhật gần nhất.
                  </p>
                )}
              </div>
            </div>
          </section>

          {/* Corporate Filings & News */}
          <section
            aria-labelledby="stock-filings-heading"
            className="rounded-[12px] border border-line bg-surface overflow-hidden"
          >
            <div className="border-b border-line px-5 py-3.5">
              <h2 id="stock-filings-heading" className="text-[15px] font-semibold text-ink">
                Công bố thông tin &amp; Tài liệu {dossier.symbol}
              </h2>
            </div>
            <div className="divide-y divide-line/60">
              {dossier.news.length > 0 ? (
                dossier.news.slice(0, 7).map((item, idx) => {
                  const dateLabel = (item.published_date || item.created_at || "").slice(0, 10)
                  const safeUrl =
                    item.url && /^https?:\/\//i.test(item.url) ? item.url : null
                  return (
                    <div key={`${item.id ?? idx}`} className="px-5 py-3 flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        {safeUrl ? (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer nofollow"
                            className="inline-flex items-start gap-1.5 text-[13px] font-medium text-ink hover:text-mineral transition-colors leading-snug"
                          >
                            <span>{item.title || `Tài liệu doanh nghiệp ${dossier.symbol}`}</span>
                            <ExternalLink className="h-3.5 w-3.5 shrink-0 mt-0.5 text-muted" aria-hidden="true" />
                          </a>
                        ) : (
                          <p className="text-[13px] font-medium text-ink leading-snug">
                            {item.title || `Tài liệu doanh nghiệp ${dossier.symbol}`}
                          </p>
                        )}
                        {item.ai_summary && (
                          <p className="text-[12px] text-secondary line-clamp-2">{item.ai_summary}</p>
                        )}
                      </div>
                      <span className="shrink-0 font-mono text-[11px] text-muted tnum">
                        {dateLabel || "—"}
                      </span>
                    </div>
                  )
                })
              ) : (
                <div className="p-5 text-[13px] text-muted">
                  Chưa ghi nhận tài liệu mới gần đây cho mã {dossier.symbol}.
                </div>
              )}
            </div>
          </section>
        </div>

        {/* Peer Comparison Table (Internal Link Graph for Crawlers + Peer Benchmarking) */}
        {dossier.peers.length > 0 && (
          <section
            aria-labelledby="stock-peers-heading"
            className="rounded-[12px] border border-line bg-surface overflow-hidden"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5">
              <div>
                <h2 id="stock-peers-heading" className="text-[15px] font-semibold text-ink">
                  So sánh cổ phiếu cùng ngành {dossier.sectorLabel} trên HOSE
                </h2>
                <p className="text-[12px] text-secondary">
                  Top doanh nghiệp vốn hóa lớn cùng ngành để đối chiếu P/E, P/B và ROE
                </p>
              </div>
              <NextLink
                href="/discovery"
                className="inline-flex items-center gap-1 text-[12.5px] font-medium text-mineral hover:underline"
              >
                <span>Mở toàn bộ Bộ lọc HOSE</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </NextLink>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[13px]">
                <caption className="sr-only">
                  So sánh chỉ số định giá của {dossier.symbol} với các doanh nghiệp cùng ngành {dossier.sectorLabel}
                </caption>
                <thead>
                  <tr className="border-b border-line bg-paper/60 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    <th scope="col" className="py-2.5 pl-5 pr-3">Mã CP</th>
                    <th scope="col" className="py-2.5 px-3">Doanh nghiệp</th>
                    <th scope="col" className="py-2.5 px-3 text-right">Giá</th>
                    <th scope="col" className="py-2.5 px-3 text-right">Biến động</th>
                    <th scope="col" className="py-2.5 px-3 text-right">P/E</th>
                    <th scope="col" className="py-2.5 px-3 text-right">P/B</th>
                    <th scope="col" className="py-2.5 px-3 text-right">ROE</th>
                    <th scope="col" className="py-2.5 pl-3 pr-5 text-right">Vốn hóa</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/70">
                  {dossier.peers.map((peer) => {
                    const pChg = peer.changePercent ?? null
                    const chgClass =
                      pChg == null
                        ? "text-muted"
                        : pChg > 0
                          ? "text-gain"
                          : pChg < 0
                            ? "text-loss"
                            : "text-ref"
                    return (
                      <tr key={peer.symbol} className="hover:bg-soft/45 transition-colors">
                        <td className="py-2.5 pl-5 pr-3 font-mono font-semibold">
                          <NextLink
                            href={`/stock/${encodeURIComponent(peer.symbol)}`}
                            className="text-mineral hover:underline"
                          >
                            {peer.symbol}
                          </NextLink>
                        </td>
                        <td className="py-2.5 px-3 text-ink-2 max-w-[260px] truncate">
                          <NextLink
                            href={`/stock/${encodeURIComponent(peer.symbol)}`}
                            className="hover:text-ink transition-colors"
                          >
                            {peer.name || peer.symbol}
                          </NextLink>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-ink tnum whitespace-nowrap">
                          {fmtVndPrice(peer.price)}
                        </td>
                        <td className={`py-2.5 px-3 text-right font-mono font-medium tnum whitespace-nowrap ${chgClass}`}>
                          {fmtSignedPct(pChg)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-ink tnum whitespace-nowrap">
                          {peer.pe != null ? `${fmtViNumber(peer.pe, 2)}x` : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-ink tnum whitespace-nowrap">
                          {peer.pb != null ? `${fmtViNumber(peer.pb, 2)}x` : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-teal tnum whitespace-nowrap">
                          {peer.roe != null ? `${fmtViNumber(peer.roe, 1)}%` : "—"}
                        </td>
                        <td className="py-2.5 pl-3 pr-5 text-right font-mono text-secondary tnum whitespace-nowrap">
                          {fmtVndCompact(peer.marketCap)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Data-Backed FAQ Section (Matches JSON-LD FAQPage 1-to-1) */}
        <section
          aria-labelledby="stock-faq-heading"
          className="rounded-[12px] border border-line bg-surface p-5"
        >
          <h2 id="stock-faq-heading" className="text-[15px] font-semibold text-ink">
            Câu hỏi thường gặp về cổ phiếu {dossier.symbol}
          </h2>
          <div className="mt-3 divide-y divide-line/70">
            {faqs.map((faq) => (
              <details key={faq.question} className="group py-3" open>
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-[13.5px] font-medium text-ink">
                  <span>{faq.question}</span>
                  <Info className="h-3.5 w-3.5 shrink-0 text-muted group-open:text-mineral" aria-hidden="true" />
                </summary>
                <p className="mt-2 text-[13px] leading-[1.7] text-secondary">{faq.answer}</p>
              </details>
            ))}
          </div>
        </section>

        {/* YMYL E-E-A-T Transparency & Disclaimer Footer */}
        <footer className="rounded-[10px] border border-line bg-paper/80 px-4 py-3.5 text-[12px] leading-relaxed text-secondary flex items-start gap-2.5">
          <ShieldCheck className="h-4 w-4 shrink-0 text-mineral mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <p>
              <strong className="font-semibold text-ink">Nguồn dữ liệu &amp; Minh bạch:</strong> Số liệu giá, khối lượng, khối ngoại và BCTC của{" "}
              <span className="font-mono font-medium text-ink">{dossier.symbol}</span> được tổng hợp tự động từ dữ liệu công bố công khai sàn HOSE và báo cáo tài chính doanh nghiệp (kỳ{" "}
              {finPeriod ? formatDateVi(finPeriod) : "gần nhất"}, cập nhật giá {dossier.asOf ? formatDateVi(dossier.asOf) : "phiên gần nhất"}). Điểm định lượng 7-Factor được tính toán bằng mô hình định lượng nội bộ của AIInvest.
            </p>
            <p className="text-muted">
              Thông tin trên trang chỉ phục vụ mục đích nghiên cứu, học thuật và đối chiếu số liệu; không cấu thành khuyến nghị mua, bán hay nắm giữ chứng khoán.
            </p>
          </div>
        </footer>
      </div>
    </article>
  )
}
