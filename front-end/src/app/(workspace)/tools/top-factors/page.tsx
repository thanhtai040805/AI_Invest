import type { Metadata } from "next"
import NextLink from "next/link"
import { ArrowUpRight, ChevronRight, ShieldCheck } from "lucide-react"
import {
  fetchStockUniverse,
  fmtSignedPct,
  fmtViNumber,
  fmtVndCompact,
  fmtVndPrice,
  formatDateVi,
  isIndexableStock,
  type ScreenerUniverseItem,
} from "@/lib/seo/stock-data"
import { serializeJsonLd, SITE_NAME, SITE_URL } from "@/lib/seo/site"

export const dynamic = "force-dynamic"

const CANONICAL = `${SITE_URL}/tools/top-factors`

export const metadata: Metadata = {
  title: "Top Cổ phiếu HOSE P/E Thấp, ROE Cao & Vốn hóa Đầu ngành",
  description:
    "Bảng xếp hạng tự động cập nhật mỗi phiên các cổ phiếu sàn HOSE có định giá P/E hấp dẫn (ROE > 15%), hiệu quả sinh lời ROE cao nhất và nhóm vốn hóa đầu ngành trên AIInvest.",
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: `Top Cổ phiếu Giá trị & ROE Cao HOSE | ${SITE_NAME}`,
    description:
      "Danh sách sàng lọc định lượng các cổ phiếu HOSE có P/E thấp, ROE vượt trội và vốn hóa dẫn dắt thị trường.",
    url: CANONICAL,
    siteName: SITE_NAME,
    locale: "vi_VN",
    type: "website",
  },
}

function StockRankTable({
  id,
  title,
  subtitle,
  rows,
}: {
  id: string
  title: string
  subtitle: string
  rows: ScreenerUniverseItem[]
}) {
  return (
    <section
      aria-labelledby={id}
      className="rounded-[12px] border border-line bg-surface overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-3.5">
        <div>
          <h2 id={id} className="text-[15.5px] font-semibold text-ink">
            {title}
          </h2>
          <p className="text-[12px] text-secondary">{subtitle}</p>
        </div>
        <span className="font-mono text-[11.5px] text-muted tnum">{rows.length} mã tiêu biểu</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-[13px]">
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr className="border-b border-line bg-paper/60 text-[11px] font-semibold uppercase tracking-wider text-muted">
              <th scope="col" className="py-2.5 pl-5 pr-2 w-10">#</th>
              <th scope="col" className="py-2.5 px-3">Mã CP</th>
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
            {rows.map((row, idx) => {
              const chg = row.changePercent ?? null
              const chgClass =
                chg == null ? "text-muted" : chg > 0 ? "text-gain" : chg < 0 ? "text-loss" : "text-ref"
              return (
                <tr key={row.symbol} className="hover:bg-soft/45 transition-colors">
                  <td className="py-2.5 pl-5 pr-2 font-mono text-[11.5px] text-muted tnum">
                    {idx + 1}
                  </td>
                  <td className="py-2.5 px-3 font-mono font-semibold">
                    <NextLink
                      href={`/stock/${encodeURIComponent(row.symbol)}`}
                      className="text-mineral hover:underline"
                    >
                      {row.symbol}
                    </NextLink>
                  </td>
                  <td className="py-2.5 px-3 text-ink-2 max-w-[260px] truncate">
                    <NextLink
                      href={`/stock/${encodeURIComponent(row.symbol)}`}
                      className="hover:text-ink transition-colors"
                    >
                      {row.name || row.symbol}
                    </NextLink>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-ink tnum whitespace-nowrap">
                    {fmtVndPrice(row.price)}
                  </td>
                  <td className={`py-2.5 px-3 text-right font-mono font-medium tnum whitespace-nowrap ${chgClass}`}>
                    {fmtSignedPct(chg)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-ink tnum whitespace-nowrap">
                    {row.pe != null ? `${fmtViNumber(row.pe, 2)}x` : "—"}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-ink tnum whitespace-nowrap">
                    {row.pb != null ? `${fmtViNumber(row.pb, 2)}x` : "—"}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-teal tnum whitespace-nowrap">
                    {row.roe != null ? `${fmtViNumber(row.roe, 1)}%` : "—"}
                  </td>
                  <td className="py-2.5 pl-3 pr-5 text-right font-mono text-secondary tnum whitespace-nowrap">
                    {fmtVndCompact(row.marketCap)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}

export default async function TopFactorsRankingPage() {
  const universe = await fetchStockUniverse()
  const qualified = universe.stocks.filter((s) => isIndexableStock(s))

  const valueQuality = [...qualified]
    .filter(
      (s) =>
        s.pe != null &&
        s.pe > 2 &&
        s.pe <= 15 &&
        s.roe != null &&
        s.roe >= 15 &&
        (s.volume ?? 0) >= 50_000,
    )
    .sort((a, b) => (a.pe ?? 999) - (b.pe ?? 999))
    .slice(0, 15)

  const topRoe = [...qualified]
    .filter((s) => s.roe != null && s.roe >= 12 && s.roe <= 120 && (s.pe ?? 0) > 0)
    .sort((a, b) => (b.roe ?? 0) - (a.roe ?? 0))
    .slice(0, 15)

  const topBluechips = [...qualified]
    .filter((s) => (s.marketCap ?? 0) > 0)
    .sort((a, b) => (b.marketCap ?? 0) - (a.marketCap ?? 0))
    .slice(0, 15)

  const itemListLd = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "Top Cổ phiếu Giá trị P/E Thấp & ROE Cao sàn HOSE",
    url: CANONICAL,
    numberOfItems: valueQuality.length,
    itemListElement: valueQuality.map((stock, idx) => ({
      "@type": "ListItem",
      position: idx + 1,
      name: `${stock.symbol} — ${stock.name || stock.symbol}`,
      url: `${SITE_URL}/stock/${encodeURIComponent(stock.symbol)}`,
    })),
  }

  return (
    <article className="min-h-[calc(100dvh-48px)] bg-paper">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(itemListLd) }}
      />

      <header className="border-b border-line bg-surface">
        <div className="mx-auto max-w-[1320px] px-4 py-5 sm:px-6 lg:px-8">
          <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[12px] text-secondary">
            <NextLink href="/tools" className="hover:text-ink transition-colors">
              Công cụ HOSE
            </NextLink>
            <ChevronRight className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
            <span className="font-medium text-ink">Bảng xếp hạng Định lượng</span>
          </nav>

          <div className="mt-2.5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-[22px] sm:text-[26px] font-semibold tracking-tight text-ink">
                Top Cổ phiếu HOSE Định giá Hấp dẫn &amp; ROE Cao
              </h1>
              <p className="mt-1 text-[13px] text-secondary">
                Cập nhật tự động phiên {universe.asOf ? formatDateVi(universe.asOf) : "gần nhất"} từ{" "}
                <strong className="font-mono text-ink">{qualified.length}</strong> doanh nghiệp đạt chuẩn dữ liệu trên HOSE.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <NextLink
                href="/tools/valuation"
                className="inline-flex h-8.5 items-center gap-1 rounded-[7px] border border-line-strong bg-paper px-3 text-[12.5px] font-medium text-ink hover:bg-soft transition-colors"
              >
                <span>Máy tính Định giá</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </NextLink>
              <NextLink
                href="/discovery"
                className="btn-primary-tone inline-flex h-8.5 items-center gap-1 rounded-[7px] px-3 text-[12.5px] font-semibold"
              >
                <span>Mở Bộ lọc Tùy chỉnh</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </NextLink>
            </div>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1320px] px-4 py-6 sm:px-6 lg:px-8 space-y-6">
        <StockRankTable
          id="rank-value-quality"
          title="1. Cổ phiếu Giá trị Chất lượng (P/E từ 2x–15x, ROE ≥ 15%, thanh khoản ≥ 50K CP)"
          subtitle="Sắp xếp theo P/E từ thấp đến cao nhằm lọc doanh nghiệp sinh lời bền bỉ đang giao dịch ở vùng định giá hợp lý."
          rows={valueQuality}
        />

        <StockRankTable
          id="rank-top-roe"
          title="2. Top Doanh nghiệp Hiệu quả Sinh lời (ROE cao nhất HOSE)"
          subtitle="Những doanh nghiệp tối ưu vốn chủ sở hữu dẫn đầu sàn HOSE theo BCTC gần nhất."
          rows={topRoe}
        />

        {topBluechips.length > 0 && (
          <StockRankTable
            id="rank-bluechips"
            title="3. Nhóm Đầu ngành Vốn hóa lớn nhất HOSE (Bluechip)"
            subtitle="Các cổ phiếu trụ cột dẫn dắt VN-Index và VN30 theo vốn hóa thị trường."
            rows={topBluechips}
          />
        )}

        <footer className="rounded-[10px] border border-line bg-paper/80 px-4 py-3 text-[12px] text-secondary flex items-start gap-2">
          <ShieldCheck className="h-4 w-4 shrink-0 text-mineral mt-0.5" aria-hidden="true" />
          <p>
            Bảng xếp hạng tổng hợp thuần định lượng từ dữ liệu công bố HOSE để phục vụ sàng lọc nghiên cứu; không phải khuyến nghị mua bán chứng khoán.
          </p>
        </footer>
      </div>
    </article>
  )
}
