import type { Metadata } from "next"
import NextLink from "next/link"
import { notFound } from "next/navigation"
import { ArrowUpRight, ChevronRight, ExternalLink } from "lucide-react"
import {
  buildStockAnswerSummary,
  buildStockFaqs,
  buildStockJsonLd,
  fetchStockDossier,
  fetchStockOhlcv,
  fmtSignedPct,
  fmtViNumber,
  fmtVndCompact,
  fmtVndPrice,
  formatDateVi,
  normalizeSymbol,
  type StockDossier,
} from "@/lib/seo/stock-data"
import { isBankSector } from "@/lib/tools/valuation-engine"
import { INDEXABLE_ROBOTS, serializeJsonLd, SITE_NAME, SITE_URL } from "@/lib/seo/site"
import { StockProfileActions } from "./_components/StockProfileActions"
import { StockInlineChart } from "./_components/StockInlineChart"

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
    ? `Hồ sơ phân tích cổ phiếu ${dossier.symbol} (${dossier.companyName}, sàn ${dossier.exchange}): ${metricSummary}. Xem biểu đồ, BCTC, cổ tức, khối ngoại và định giá trên ${SITE_NAME}.`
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
      ? INDEXABLE_ROBOTS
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
      title: `${dossier.symbol} (${priceText}) — Hồ sơ Tài chính & Định giá | ${SITE_NAME}`,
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

interface HealthCheck {
  label: string
  detail: string
  status: "good" | "warn" | "neutral"
}

function buildFactualHealthChecks(d: StockDossier): HealthCheck[] {
  const checks: HealthCheck[] = []
  const isBank = isBankSector(d.sectorCode)

  // 1. Valuation vs Sector Median
  if (d.pe != null && d.pe > 0 && d.sectorMedianPe != null && d.sectorMedianPe > 0) {
    const diffPct = ((d.pe - d.sectorMedianPe) / d.sectorMedianPe) * 100
    if (diffPct <= -12) {
      checks.push({
        label: "Định giá thấp hơn ngành",
        detail: `P/E ${fmtViNumber(d.pe, 2)}x chiết khấu ${fmtViNumber(Math.abs(diffPct), 1)}% so với trung vị ${d.sectorLabel} (${fmtViNumber(d.sectorMedianPe, 2)}x).`,
        status: "good",
      })
    } else if (diffPct >= 20) {
      checks.push({
        label: "Định giá cao hơn ngành",
        detail: `P/E ${fmtViNumber(d.pe, 2)}x cao hơn ${fmtViNumber(diffPct, 1)}% so với trung vị ${d.sectorLabel} (${fmtViNumber(d.sectorMedianPe, 2)}x).`,
        status: "warn",
      })
    } else {
      checks.push({
        label: "Định giá tương đương ngành",
        detail: `P/E ${fmtViNumber(d.pe, 2)}x nằm sát trung vị ngành ${d.sectorLabel} (${fmtViNumber(d.sectorMedianPe, 2)}x).`,
        status: "neutral",
      })
    }
  } else if (d.pb != null && d.pb > 0) {
    checks.push({
      label: "Định giá theo tài sản ròng",
      detail: `Giao dịch ở mức P/B ${fmtViNumber(d.pb, 2)}x trên sàn ${d.exchange}.`,
      status: d.pb <= 1.2 ? "good" : "neutral",
    })
  }

  // 2. Profitability (ROE)
  if (d.roePct != null) {
    if (d.roePct >= 15) {
      checks.push({
        label: "Hiệu quả sinh lời vượt trội",
        detail: `ROE đạt ${fmtViNumber(d.roePct, 2)}% (vượt ngưỡng chất lượng ≥15%${
          d.sectorMedianRoe != null ? `, trung vị ngành ${fmtViNumber(d.sectorMedianRoe, 1)}%` : ""
        }).`,
        status: "good",
      })
    } else if (d.roePct < 8) {
      checks.push({
        label: "Hiệu quả sinh lời khiêm tốn",
        detail: `ROE hiện ở mức ${fmtViNumber(d.roePct, 2)}%, cần đối chiếu biên lợi nhuận và chu kỳ ngành.`,
        status: "warn",
      })
    } else {
      checks.push({
        label: "Sinh lời ổn định",
        detail: `ROE đạt ${fmtViNumber(d.roePct, 2)}%${
          d.sectorMedianRoe != null ? ` so với trung vị ngành ${fmtViNumber(d.sectorMedianRoe, 1)}%` : ""
        }.`,
        status: "neutral",
      })
    }
  }

  // 3. Financial Leverage (Sector-aware: banks use deposit leverage)
  if (d.debtToEquity != null) {
    if (isBank) {
      checks.push({
        label: "Đặc thù đòn bẩy ngân hàng",
        detail: `Ngành Ngân hàng vận hành trên nguồn tiền gửi khách hàng; nên đánh giá thêm P/B (${d.pb != null ? `${fmtViNumber(d.pb, 2)}x` : "—"}) và ROE thay vì chỉ nhìn Nợ/VCSH.`,
        status: "neutral",
      })
    } else if (d.debtToEquity <= 1.0) {
      checks.push({
        label: "Cấu trúc tài chính thận trọng",
        detail: `Tỷ lệ Nợ/Vốn chủ sở hữu ${fmtViNumber(d.debtToEquity, 2)} lần nằm trong vùng kiểm soát an toàn.`,
        status: "good",
      })
    } else if (d.debtToEquity > 2.0) {
      checks.push({
        label: "Đòn bẩy tài chính cao",
        detail: `Nợ/Vốn chủ sở hữu đạt ${fmtViNumber(d.debtToEquity, 2)} lần — cần theo dõi chi phí lãi vay và dòng tiền trả nợ.`,
        status: "warn",
      })
    } else {
      checks.push({
        label: "Đòn bẩy trung bình",
        detail: `Nợ/Vốn chủ sở hữu ở mức ${fmtViNumber(d.debtToEquity, 2)} lần.`,
        status: "neutral",
      })
    }
  }

  // 4. Cash Flow Quality (CFO vs Net Income)
  const cfo = d.fundamentals?.cash_flow?.CFO
  const netInc = d.fundamentals?.income_statement?.net_income
  if (cfo != null && netInc != null && netInc > 0) {
    const ratio = cfo / netInc
    if (ratio >= 0.8) {
      checks.push({
        label: "Dòng tiền xác nhận lợi nhuận",
        detail: `CFO (${fmtVndCompact(cfo)}) đạt ${fmtViNumber(ratio * 100, 0)}% lợi nhuận sau thuế (${fmtVndCompact(netInc)}).`,
        status: "good",
      })
    } else if (cfo < 0) {
      checks.push({
        label: "Dòng tiền kinh doanh âm",
        detail: `CFO kỳ gần nhất ${fmtVndCompact(cfo)} dù LNST dương — cần kiểm tra khoản phải thu và tồn kho.`,
        status: "warn",
      })
    } else {
      checks.push({
        label: "Dòng tiền kinh doanh dương",
        detail: `CFO kỳ gần nhất đạt ${fmtVndCompact(cfo)} so với LNST ${fmtVndCompact(netInc)}.`,
        status: "neutral",
      })
    }
  }

  // 5. Foreign flow / AI Fund status
  if (d.heldByAiFund) {
    checks.push({
      label: "Có mặt trong Quỹ mẫu 12 AI Agents",
      detail: `Đang là vị thế mở công khai trong danh mục thực chiến 1 tỷ ₫ của hệ thống 12 AI Agents.`,
      status: "good",
    })
  } else if (d.foreignFlow?.foreign_ownership_pct != null) {
    checks.push({
      label: "Sở hữu khối ngoại",
      detail: `Khối ngoại nắm ${fmtViNumber(d.foreignFlow.foreign_ownership_pct, 1)}% (room còn lại ${
        d.foreignFlow.room_foreign != null ? `${fmtViNumber(d.foreignFlow.room_foreign, 1)}%` : "—"
      }).`,
      status: "neutral",
    })
  }

  return checks.slice(0, 5)
}

export default async function StockProfilePage({ params }: PageProps) {
  const { symbol: rawSymbol } = await params
  const symbol = normalizeSymbol(rawSymbol)
  const [dossier, ohlcv] = await Promise.all([
    fetchStockDossier(symbol),
    fetchStockOhlcv(symbol, 280),
  ])

  if (!dossier.exists) {
    notFound()
  }

  const summaryText = buildStockAnswerSummary(dossier)
  const faqs = buildStockFaqs(dossier)
  const jsonLd = buildStockJsonLd(dossier, faqs)
  const healthChecks = buildFactualHealthChecks(dossier)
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
        { key: "value", label: "Giá trị (Value)", score: fs.value_score },
        { key: "growth", label: "Tăng trưởng (Growth)", score: fs.growth_score },
        { key: "quality", label: "Chất lượng (Quality)", score: fs.quality_score },
        { key: "momentum", label: "Động lượng (Momentum)", score: fs.momentum_score },
        { key: "low_vol", label: "Ổn định (Low-Vol)", score: fs.low_vol_score },
        { key: "size", label: "Quy mô (Size)", score: fs.size_score },
        { key: "dividend", label: "Cổ tức (Dividend)", score: fs.dividend_score },
      ]
    : []

  const peerRowsWithSelf = [
    {
      symbol: dossier.symbol,
      name: dossier.companyName,
      price: dossier.price,
      changePercent: dossier.changePct,
      pe: dossier.pe,
      pb: dossier.pb,
      roe: dossier.roePct,
      marketCap: dossier.marketCap,
      isSelf: true,
    },
    ...dossier.peers.map((p) => ({ ...p, isSelf: false })),
  ]

  return (
    <article className="w-full min-h-[calc(100dvh-48px)] bg-surface flex flex-col">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />

      {/* Band 1: Unified Frameless Header Bar */}
      <header className="border-b border-line bg-surface px-5 py-3.5 lg:px-6">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div className="min-w-0 space-y-1">
            <nav
              aria-label="Breadcrumb"
              className="flex flex-wrap items-center gap-1 text-[11.5px] text-muted"
            >
              <NextLink href="/discovery" className="hover:text-ink transition-colors">
                HOSE
              </NextLink>
              <ChevronRight className="h-3 w-3" aria-hidden="true" />
              <NextLink href="/sectors" className="hover:text-ink transition-colors">
                {dossier.sectorLabel}
              </NextLink>
              <ChevronRight className="h-3 w-3" aria-hidden="true" />
              <span className="font-mono font-medium text-secondary">{dossier.symbol}</span>
            </nav>

            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h1 className="text-[20px] sm:text-[22px] font-semibold tracking-tight text-ink leading-tight">
                {dossier.symbol}{" "}
                <span className="font-normal text-secondary">— {dossier.companyName}</span>
              </h1>
              <span className={`font-mono text-[20px] sm:text-[22px] font-bold tnum leading-none ${tone}`}>
                {fmtVndPrice(dossier.price)}
              </span>
              {dossier.changePct != null && (
                <span className={`font-mono text-[13px] font-semibold tnum ${tone}`}>
                  {dossier.change != null
                    ? `${dossier.change > 0 ? "+" : ""}${Math.round(dossier.change).toLocaleString("vi-VN")} (`
                    : ""}
                  {fmtSignedPct(dossier.changePct)}
                  {dossier.change != null ? ")" : ""}
                </span>
              )}
              <span className="font-mono text-[11px] text-muted tnum">
                {dossier.asOf ? formatDateVi(dossier.asOf) : "Mới nhất"} · {dossier.exchange}
              </span>
            </div>
          </div>

          <StockProfileActions symbol={dossier.symbol} companyName={dossier.companyName} />
        </div>
      </header>

      {/* Band 2: Full-Width Hairline KPI Strip (Zero Nested Cards) */}
      <dl className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-[1.15fr_0.75fr_0.75fr_0.85fr_0.85fr_0.9fr_1.5fr_1fr] border-b border-line divide-x divide-y lg:divide-y-0 divide-line bg-paper/35">
        <div className="px-4 py-2.5 min-w-0">
          <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted truncate">Vốn hóa</dt>
          <dd className="mt-0.5 font-mono text-[13px] font-semibold text-ink tnum whitespace-nowrap">
            {fmtVndCompact(dossier.marketCap)}
          </dd>
        </div>
        <div className="px-4 py-2.5 min-w-0">
          <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted truncate">P/E</dt>
          <dd className="mt-0.5 font-mono text-[13px] font-semibold text-ink tnum whitespace-nowrap">
            {dossier.pe != null ? `${fmtViNumber(dossier.pe, 2)}x` : "—"}
          </dd>
        </div>
        <div className="px-4 py-2.5 min-w-0">
          <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted truncate">P/B</dt>
          <dd className="mt-0.5 font-mono text-[13px] font-semibold text-ink tnum whitespace-nowrap">
            {dossier.pb != null ? `${fmtViNumber(dossier.pb, 2)}x` : "—"}
          </dd>
        </div>
        <div className="px-4 py-2.5 min-w-0">
          <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted truncate">ROE</dt>
          <dd className="mt-0.5 font-mono text-[13px] font-semibold text-teal tnum whitespace-nowrap">
            {dossier.roePct != null ? `${fmtViNumber(dossier.roePct, 2)}%` : "—"}
          </dd>
        </div>
        <div className="px-4 py-2.5 min-w-0">
          <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted truncate">Nợ / VCSH</dt>
          <dd className="mt-0.5 font-mono text-[13px] font-semibold text-ink tnum whitespace-nowrap">
            {dossier.debtToEquity != null ? fmtViNumber(dossier.debtToEquity, 2) : "—"}
          </dd>
        </div>
        <div className="px-4 py-2.5 min-w-0">
          <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted truncate">KL phiên</dt>
          <dd className="mt-0.5 font-mono text-[13px] font-semibold text-ink tnum whitespace-nowrap">
            {dossier.volume != null ? Math.round(dossier.volume).toLocaleString("vi-VN") : "—"}
          </dd>
        </div>
        <div className="px-4 py-2.5 min-w-0 overflow-hidden">
          <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted truncate">Trần / TC / Sàn</dt>
          <dd className="mt-0.5 font-mono text-[11px] font-medium tnum whitespace-nowrap truncate">
            <span className="text-ceiling">{dossier.ceilingPrice ? Math.round(dossier.ceilingPrice).toLocaleString("vi-VN") : "—"}</span>
            <span className="text-muted"> / </span>
            <span className="text-ref">{dossier.refPrice ? Math.round(dossier.refPrice).toLocaleString("vi-VN") : "—"}</span>
            <span className="text-muted"> / </span>
            <span className="text-floor">{dossier.floorPrice ? Math.round(dossier.floorPrice).toLocaleString("vi-VN") : "—"}</span>
          </dd>
        </div>
        <div className="px-4 py-2.5 min-w-0">
          <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted truncate">Điểm 7-Factor</dt>
          <dd className="mt-0.5 font-mono text-[13px] font-semibold text-mineral tnum whitespace-nowrap">
            {fs?.total_factor_score != null ? `${fmtViNumber(fs.total_factor_score, 1)}/100` : "—"}
          </dd>
        </div>
      </dl>

      {/* Band 3: Inline Interactive Price Chart + Factual Health Diagnosis */}
      <section className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] border-b border-line divide-y lg:divide-y-0 lg:divide-x divide-line">
        <div className="p-5 lg:p-6 space-y-4">
          <StockInlineChart symbol={dossier.symbol} initialCandles={ohlcv} />
          <div className="border-t border-line/80 pt-3.5">
            <p className="text-[13.5px] leading-[1.7] text-ink-2 max-w-[74ch]">{summaryText}</p>
          </div>
        </div>

        <div className="p-5 lg:p-6 flex flex-col justify-between space-y-4">
          <div>
            <div className="flex items-baseline justify-between gap-2 pb-3 border-b border-line/80">
              <h2 className="text-[14px] font-semibold text-ink">Chẩn đoán Dữ liệu Thực tế</h2>
              {(dossier.sectorMedianPe != null || dossier.sectorMedianRoe != null) && (
                <span className="font-mono text-[11px] text-muted tnum">
                  Ngành: P/E {fmtViNumber(dossier.sectorMedianPe, 1)}x · ROE {fmtViNumber(dossier.sectorMedianRoe, 1)}%
                </span>
              )}
            </div>

            <ul className="divide-y divide-line/65">
              {healthChecks.map((item) => {
                const dotColor =
                  item.status === "good"
                    ? "bg-gain"
                    : item.status === "warn"
                      ? "bg-warning"
                      : "bg-muted"
                return (
                  <li key={item.label} className="py-2.5 flex items-start gap-2.5">
                    <span
                      aria-hidden="true"
                      className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dotColor}`}
                    />
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-ink">{item.label}</div>
                      <p className="mt-0.5 text-[12px] leading-relaxed text-secondary">
                        {item.detail}
                      </p>
                    </div>
                  </li>
                )
              })}
            </ul>
          </div>

          <div className="border-t border-line pt-3 flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <NextLink
              href={`/tools/valuation?symbol=${encodeURIComponent(dossier.symbol)}`}
              className="inline-flex items-center gap-1 font-medium text-mineral hover:underline"
            >
              <span>Tính giá trị hợp lý &amp; ma trận độ nhạy {dossier.symbol}</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </NextLink>
            <NextLink
              href={`/tools/backtest-compare?symbol=${encodeURIComponent(dossier.symbol)}`}
              className="inline-flex items-center gap-1 text-secondary hover:text-ink transition-colors"
            >
              <span>Mô phỏng 1 tỷ</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </NextLink>
          </div>
        </div>
      </section>

      {/* Band 4: Semantic Financial Statements + 7-Factor Quant Matrix */}
      <section className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] border-b border-line divide-y lg:divide-y-0 lg:divide-x divide-line">
        <div className="overflow-hidden">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-5 py-3 lg:px-6">
            <div>
              <h2 className="text-[14px] font-semibold text-ink">
                Báo cáo tài chính &amp; Hiệu quả sinh lời
              </h2>
              <p className="text-[11.5px] text-secondary">
                Kỳ gần nhất: {finPeriod ? formatDateVi(finPeriod) : "Đang đồng bộ"} · Đơn vị: VND
              </p>
            </div>
            {dossier.rsi14 != null && (
              <span className="font-mono text-[11.5px] text-secondary tnum">
                RSI(14): <strong className="text-ink">{fmtViNumber(dossier.rsi14, 1)}</strong>
              </span>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[13px]">
              <caption className="sr-only">
                Bảng tổng hợp báo cáo tài chính của cổ phiếu {dossier.symbol}
              </caption>
              <thead>
                <tr className="border-b border-line bg-paper/45 text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  <th scope="col" className="py-2 pl-5 pr-3 lg:pl-6">Chỉ tiêu</th>
                  <th scope="col" className="py-2 px-3 text-right">Giá trị</th>
                  <th scope="col" className="py-2 pl-3 pr-5 lg:pr-6 text-right">Đối chiếu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/65">
                <tr>
                  <th scope="row" className="py-2.5 pl-5 pr-3 lg:pl-6 font-medium text-ink">Doanh thu thuần</th>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-ink tnum">
                    {fmtVndCompact(inc?.revenue)}
                  </td>
                  <td className="py-2.5 pl-3 pr-5 lg:pr-6 text-right text-[12px] text-secondary">
                    Kỳ {inc?.period ? formatDateVi(inc.period) : "—"}
                  </td>
                </tr>
                <tr>
                  <th scope="row" className="py-2.5 pl-5 pr-3 lg:pl-6 font-medium text-ink">Lợi nhuận gộp</th>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-ink tnum">
                    {fmtVndCompact(inc?.gross_profit)}
                  </td>
                  <td className="py-2.5 pl-3 pr-5 lg:pr-6 text-right font-mono text-[12px] text-secondary tnum">
                    {grossMarginPct != null ? `Biên ${fmtViNumber(grossMarginPct, 1)}%` : "—"}
                  </td>
                </tr>
                <tr>
                  <th scope="row" className="py-2.5 pl-5 pr-3 lg:pl-6 font-medium text-ink">Lợi nhuận hoạt động (EBIT)</th>
                  <td className="py-2.5 px-3 text-right font-mono text-ink tnum">
                    {fmtVndCompact(inc?.operating_income)}
                  </td>
                  <td className="py-2.5 pl-3 pr-5 lg:pr-6 text-right font-mono text-[12px] text-secondary tnum">
                    EBITDA: {fmtVndCompact(inc?.ebitda)}
                  </td>
                </tr>
                <tr>
                  <th scope="row" className="py-2.5 pl-5 pr-3 lg:pl-6 font-medium text-ink">Lợi nhuận sau thuế</th>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-gain tnum">
                    {fmtVndCompact(inc?.net_income)}
                  </td>
                  <td className="py-2.5 pl-3 pr-5 lg:pr-6 text-right font-mono text-[12px] text-secondary tnum">
                    {netMarginPct != null ? `Biên ròng ${fmtViNumber(netMarginPct, 1)}%` : "—"}
                  </td>
                </tr>
                <tr>
                  <th scope="row" className="py-2.5 pl-5 pr-3 lg:pl-6 font-medium text-ink">Tổng tài sản</th>
                  <td className="py-2.5 px-3 text-right font-mono text-ink tnum">
                    {fmtVndCompact(bs?.total_assets)}
                  </td>
                  <td className="py-2.5 pl-3 pr-5 lg:pr-6 text-right font-mono text-[12px] text-secondary tnum">
                    ROA: {dossier.roaPct != null ? `${fmtViNumber(dossier.roaPct, 2)}%` : "—"}
                  </td>
                </tr>
                <tr>
                  <th scope="row" className="py-2.5 pl-5 pr-3 lg:pl-6 font-medium text-ink">Vốn chủ sở hữu</th>
                  <td className="py-2.5 px-3 text-right font-mono text-ink tnum">
                    {fmtVndCompact(bs?.total_equity)}
                  </td>
                  <td className="py-2.5 pl-3 pr-5 lg:pr-6 text-right font-mono text-[12px] text-secondary tnum">
                    Nợ PT: {fmtVndCompact(bs?.total_liabilities)}
                  </td>
                </tr>
                <tr>
                  <th scope="row" className="py-2.5 pl-5 pr-3 lg:pl-6 font-medium text-ink">Tiền &amp; tương đương tiền</th>
                  <td className="py-2.5 px-3 text-right font-mono text-ink tnum">
                    {fmtVndCompact(bs?.cash_and_equivalents)}
                  </td>
                  <td className="py-2.5 pl-3 pr-5 lg:pr-6 text-right font-mono text-[12px] text-secondary tnum">
                    Vay ngắn hạn: {fmtVndCompact(bs?.short_term_debt)}
                  </td>
                </tr>
                <tr>
                  <th scope="row" className="py-2.5 pl-5 pr-3 lg:pl-6 font-medium text-ink">Dòng tiền kinh doanh (CFO)</th>
                  <td
                    className={`py-2.5 px-3 text-right font-mono font-semibold tnum ${
                      (cf?.CFO ?? 0) >= 0 ? "text-gain" : "text-loss"
                    }`}
                  >
                    {fmtVndCompact(cf?.CFO)}
                  </td>
                  <td className="py-2.5 pl-3 pr-5 lg:pr-6 text-right font-mono text-[12px] text-secondary tnum">
                    CapEx: {fmtVndCompact(cf?.capital_expenditures)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Right: 7-Factor Quant Score + 12 AI Agents Benchmark */}
        <div className="flex flex-col divide-y divide-line">
          <div className="p-5 lg:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-[14px] font-semibold text-ink">Chấm điểm Định lượng 7-Factor</h2>
                <p className="mt-0.5 text-[11.5px] text-secondary">
                  Thang điểm chuẩn hóa 0–100 trên toàn sàn HOSE
                </p>
              </div>
              {fs?.total_factor_score != null && (
                <div className="text-right shrink-0">
                  <div className="font-mono text-[20px] font-bold text-mineral tnum leading-none">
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
              <div className="mt-4 space-y-2.5">
                {factorRows.map((row) => {
                  const pct = Math.max(0, Math.min(100, Number(row.score ?? 0)))
                  const barColor =
                    pct >= 65 ? "bg-gain" : pct >= 40 ? "bg-mineral" : "bg-warning"
                  return (
                    <div key={row.key} className="grid grid-cols-[150px_1fr_42px] items-center gap-3 text-[12.5px]">
                      <span className="text-ink-2 truncate">{row.label}</span>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-soft">
                        <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
                      </div>
                      <span className="text-right font-mono font-semibold text-ink tnum">
                        {fmtViNumber(row.score, 1)}
                      </span>
                    </div>
                  )
                })}
              </div>
            ) : (
              <p className="mt-4 text-[12.5px] text-secondary">
                Đang đồng bộ chuỗi dữ liệu 7 nhân tố cho mã {dossier.symbol}.
              </p>
            )}
          </div>

          {dossier.aiFund && (
            <div className="p-5 lg:p-6 bg-paper/30">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-[13.5px] font-semibold text-ink">Mốc chuẩn Quỹ mẫu 12 AI Agents</h2>
                <span
                  className={`font-mono text-[12.5px] font-semibold tnum ${
                    (dossier.aiFund.totalReturnPct ?? 0) >= 0 ? "text-gain" : "text-loss"
                  }`}
                >
                  {fmtSignedPct(dossier.aiFund.totalReturnPct)}
                </span>
              </div>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-secondary">
                {dossier.heldByAiFund
                  ? `${dossier.symbol} hiện nằm trong danh mục thực chiến công khai của Quỹ mẫu 12 AI Agents (NAV ${fmtVndCompact(dossier.aiFund.navVnd)}).`
                  : `Quỹ mẫu 12 AI Agents hiện nắm ${dossier.aiFund.holdings.length > 0 ? dossier.aiFund.holdings.join(", ") : "tiền mặt"} với NAV ${fmtVndCompact(dossier.aiFund.navVnd)}.`}
              </p>
              <div className="mt-2.5 flex flex-wrap items-center gap-4 text-[12px] font-medium">
                <NextLink href="/arena" className="inline-flex items-center gap-1 text-mineral hover:underline">
                  <span>So kè trên Đấu trường 1 Tỷ</span>
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </NextLink>
                <NextLink href="/agent" className="inline-flex items-center gap-1 text-secondary hover:text-ink transition-colors">
                  <span>Mở AI War Room</span>
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </NextLink>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Band 5: Foreign Flow & Dividends | Corporate Filings */}
      <section className="grid grid-cols-1 lg:grid-cols-2 border-b border-line divide-y lg:divide-y-0 lg:divide-x divide-line">
        <div>
          <div className="border-b border-line px-5 py-3 lg:px-6">
            <h2 className="text-[14px] font-semibold text-ink">Giao dịch khối ngoại &amp; Cổ tức</h2>
          </div>

          {ff && (
            <dl className="grid grid-cols-2 sm:grid-cols-4 border-b border-line divide-x divide-y sm:divide-y-0 divide-line bg-paper/30">
              <div className="px-4 py-2.5">
                <dt className="text-[10px] uppercase text-muted">Mua ròng KL</dt>
                <dd
                  className={`mt-0.5 font-mono text-[12.5px] font-semibold tnum ${
                    (ff.net_foreign_qty ?? 0) >= 0 ? "text-gain" : "text-loss"
                  }`}
                >
                  {ff.net_foreign_qty != null
                    ? `${ff.net_foreign_qty > 0 ? "+" : ""}${Math.round(ff.net_foreign_qty).toLocaleString("vi-VN")}`
                    : "—"}
                </dd>
              </div>
              <div className="px-4 py-2.5">
                <dt className="text-[10px] uppercase text-muted">Mua ròng GT</dt>
                <dd
                  className={`mt-0.5 font-mono text-[12.5px] font-semibold tnum ${
                    (ff.net_foreign_value ?? 0) >= 0 ? "text-gain" : "text-loss"
                  }`}
                >
                  {fmtVndCompact(ff.net_foreign_value)}
                </dd>
              </div>
              <div className="px-4 py-2.5">
                <dt className="text-[10px] uppercase text-muted">Sở hữu NN</dt>
                <dd className="mt-0.5 font-mono text-[12.5px] font-semibold text-ink tnum">
                  {ff.foreign_ownership_pct != null ? `${fmtViNumber(ff.foreign_ownership_pct, 1)}%` : "—"}
                </dd>
              </div>
              <div className="px-4 py-2.5">
                <dt className="text-[10px] uppercase text-muted">Room còn</dt>
                <dd className="mt-0.5 font-mono text-[12.5px] font-semibold text-ink tnum">
                  {ff.room_foreign != null ? `${fmtViNumber(ff.room_foreign, 1)}%` : "—"}
                </dd>
              </div>
            </dl>
          )}

          <div className="p-5 lg:p-6">
            {dossier.dividends.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[12.5px]">
                  <caption className="sr-only">Lịch sử cổ tức {dossier.symbol}</caption>
                  <thead>
                    <tr className="border-b border-line text-[10.5px] uppercase tracking-wider text-muted">
                      <th scope="col" className="pb-2 pr-3">GDKHQ</th>
                      <th scope="col" className="pb-2 px-2">Sự kiện quyền</th>
                      <th scope="col" className="pb-2 pl-2 text-right">Giá trị</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line/60">
                    {dossier.dividends.slice(0, 6).map((div, idx) => (
                      <tr key={`${div.exDate || idx}-${div.type || idx}`}>
                        <td className="py-2 pr-3 font-mono text-secondary tnum whitespace-nowrap">
                          {div.exDate ? formatDateVi(div.exDate) : "—"}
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
                Chưa ghi nhận sự kiện cổ tức mới trong kỳ gần nhất.
              </p>
            )}
          </div>
        </div>

        <div>
          <div className="border-b border-line px-5 py-3 lg:px-6">
            <h2 className="text-[14px] font-semibold text-ink">
              Công bố thông tin &amp; Tài liệu {dossier.symbol}
            </h2>
          </div>
          <div className="divide-y divide-line/60">
            {dossier.news.length > 0 ? (
              dossier.news.slice(0, 7).map((item, idx) => {
                const rawDate = (item.published_date || item.created_at || "").slice(0, 10)
                const safeUrl = item.url && /^https?:\/\//i.test(item.url) ? item.url : null
                return (
                  <div key={`${item.id ?? idx}`} className="px-5 py-2.5 lg:px-6 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      {safeUrl ? (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer nofollow"
                          className="inline-flex items-start gap-1.5 text-[13px] font-medium text-ink hover:text-mineral transition-colors leading-snug"
                        >
                          <span>{item.title || `Tài liệu doanh nghiệp ${dossier.symbol}`}</span>
                          <ExternalLink className="h-3 w-3 shrink-0 mt-1 text-muted" aria-hidden="true" />
                        </a>
                      ) : (
                        <p className="text-[13px] font-medium text-ink leading-snug">
                          {item.title || `Tài liệu doanh nghiệp ${dossier.symbol}`}
                        </p>
                      )}
                      {item.ai_summary && (
                        <p className="mt-0.5 text-[12px] text-secondary line-clamp-2">{item.ai_summary}</p>
                      )}
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-muted tnum">
                      {rawDate ? formatDateVi(rawDate) : "—"}
                    </span>
                  </div>
                )
              })
            ) : (
              <div className="p-5 lg:p-6 text-[12.5px] text-muted">
                Chưa ghi nhận tài liệu công bố mới cho mã {dossier.symbol}.
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Band 6: Peer Benchmarking Table (Target stock highlighted on row 1) */}
      {dossier.peers.length > 0 && (
        <section className="border-b border-line">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3 lg:px-6">
            <div>
              <h2 className="text-[14px] font-semibold text-ink">
                So sánh trực tiếp cùng ngành {dossier.sectorLabel}
              </h2>
              <p className="text-[11.5px] text-secondary">
                Đối chiếu P/E, P/B, ROE của {dossier.symbol} với các doanh nghiệp đầu ngành trên HOSE
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {dossier.peers[0] && (
                <NextLink
                  href={`/compare/${encodeURIComponent(`${dossier.symbol}-vs-${dossier.peers[0].symbol}`)}`}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-mineral hover:underline"
                >
                  <span>So sánh {dossier.symbol} vs {dossier.peers[0].symbol}</span>
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </NextLink>
              )}
              <NextLink
                href="/discovery"
                className="inline-flex items-center gap-1 text-[12px] font-medium text-secondary hover:text-ink transition-colors"
              >
                <span>Mở Bộ lọc HOSE</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </NextLink>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[13px]">
              <caption className="sr-only">
                So sánh định giá {dossier.symbol} với nhóm ngành {dossier.sectorLabel}
              </caption>
              <thead>
                <tr className="border-b border-line bg-paper/45 text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  <th scope="col" className="py-2 pl-5 pr-3 lg:pl-6">Mã CP</th>
                  <th scope="col" className="py-2 px-3">Doanh nghiệp</th>
                  <th scope="col" className="py-2 px-3 text-right">Giá</th>
                  <th scope="col" className="py-2 px-3 text-right">Biến động</th>
                  <th scope="col" className="py-2 px-3 text-right">P/E</th>
                  <th scope="col" className="py-2 px-3 text-right">P/B</th>
                  <th scope="col" className="py-2 px-3 text-right">ROE</th>
                  <th scope="col" className="py-2 px-3 text-right">Vốn hóa</th>
                  <th scope="col" className="py-2 pl-3 pr-5 lg:pr-6 text-right">Công cụ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/65">
                {peerRowsWithSelf.map((peer) => {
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
                    <tr
                      key={peer.symbol}
                      className={peer.isSelf ? "bg-mineral/7" : "hover:bg-soft/45 transition-colors"}
                    >
                      <td className="py-2.5 pl-5 pr-3 lg:pl-6 font-mono font-semibold whitespace-nowrap">
                        {peer.isSelf ? (
                          <span className="text-ink">{peer.symbol}</span>
                        ) : (
                          <NextLink
                            href={`/stock/${encodeURIComponent(peer.symbol)}`}
                            className="text-mineral hover:underline"
                          >
                            {peer.symbol}
                          </NextLink>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-ink-2 max-w-[260px] truncate">
                        {peer.isSelf ? (
                          <span className="font-medium text-ink">{peer.name || peer.symbol}</span>
                        ) : (
                          <NextLink
                            href={`/stock/${encodeURIComponent(peer.symbol)}`}
                            className="hover:text-ink transition-colors"
                          >
                            {peer.name || peer.symbol}
                          </NextLink>
                        )}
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
                      <td className="py-2.5 px-3 text-right font-mono text-secondary tnum whitespace-nowrap">
                        {fmtVndCompact(peer.marketCap)}
                      </td>
                      <td className="py-2.5 pl-3 pr-5 lg:pr-6 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-2.5 text-[12px] font-medium">
                          {!peer.isSelf && (
                            <NextLink
                              href={`/compare/${encodeURIComponent(`${dossier.symbol}-vs-${peer.symbol}`)}`}
                              className="text-mineral hover:underline"
                            >
                              So sánh
                            </NextLink>
                          )}
                          <NextLink
                            href={`/tools/valuation?symbol=${encodeURIComponent(peer.symbol)}`}
                            className="text-secondary hover:text-ink transition-colors"
                          >
                            Định giá
                          </NextLink>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Band 7: Data-Backed FAQ (Matches JSON-LD FAQPage 1-to-1) */}
      <section className="border-b border-line px-5 py-5 lg:px-6">
        <h2 className="text-[14px] font-semibold text-ink">
          Câu hỏi thường gặp về cổ phiếu {dossier.symbol}
        </h2>
        <div className="mt-2 divide-y divide-line/65 max-w-[88ch]">
          {faqs.map((faq) => (
            <details key={faq.question} className="py-2.5" open>
              <summary className="cursor-pointer list-none text-[13px] font-medium text-ink">
                {faq.question}
              </summary>
              <p className="mt-1.5 text-[12.5px] leading-[1.7] text-secondary">{faq.answer}</p>
            </details>
          ))}
        </div>
      </section>

      {/* Band 8: YMYL Transparency Footer (with discreet developer Markdown link) */}
      <footer className="px-5 py-4 lg:px-6 bg-paper/40 text-[11.5px] leading-relaxed text-muted flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-[85ch]">
          Dữ liệu <span className="font-mono text-secondary">{dossier.symbol}</span> được tổng hợp tự động từ công bố HOSE &amp; BCTC doanh nghiệp (kỳ{" "}
          {finPeriod ? formatDateVi(finPeriod) : "gần nhất"}, giá {dossier.asOf ? formatDateVi(dossier.asOf) : "mới nhất"}). Chỉ phục vụ nghiên cứu và đối chiếu số liệu, không phải khuyến nghị mua bán chứng khoán.
        </p>
        <a
          href={`/stock/${encodeURIComponent(dossier.symbol)}/md`}
          className="shrink-0 font-mono text-[11px] text-muted hover:text-ink transition-colors"
        >
          Bản dữ liệu Markdown
        </a>
      </footer>
    </article>
  )
}
