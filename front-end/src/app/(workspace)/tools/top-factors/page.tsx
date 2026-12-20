import type { Metadata } from "next"
import {
  fetchStockUniverse,
  formatDateVi,
  isIndexableStock,
} from "@/lib/seo/stock-data"
import { serializeJsonLd, SITE_NAME, SITE_URL } from "@/lib/seo/site"
import { scanValuationOpportunities } from "@/lib/tools/valuation-engine"
import { ToolsSubHeader } from "../_components/ToolsSubHeader"
import { TopFactorsClient } from "./_components/TopFactorsClient"

export const dynamic = "force-dynamic"

const CANONICAL = `${SITE_URL}/tools/top-factors`

export const metadata: Metadata = {
  title: "Quét Cơ hội Định giá HOSE — Chiết khấu Ngành · Magic Formula · Justified P/B · Graham",
  description:
    "Tự động tính giá trị hợp lý và quét cơ hội định giá rẻ trên toàn sàn HOSE theo 4 mô hình định lượng: Chiết khấu so với Trung vị Ngành, Magic Formula (Joel Greenblatt), Justified P/B Ngân hàng và Biên an toàn Graham.",
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: `Quét Cơ hội Định giá HOSE | ${SITE_NAME}`,
    description:
      "Danh sách cổ phiếu HOSE chiết khấu sâu so với trung vị ngành, Magic Formula VN, Ngân hàng Justified P/B và Biên an toàn Graham cập nhật theo phiên.",
    url: CANONICAL,
    siteName: SITE_NAME,
    locale: "vi_VN",
    type: "website",
  },
}

export default async function TopFactorsRankingPage() {
  const universe = await fetchStockUniverse()
  const qualified = universe.stocks.filter((s) => isIndexableStock(s))
  const scan = scanValuationOpportunities(qualified)

  const itemListSource =
    scan.sectorDiscount.length > 0 ? scan.sectorDiscount : scan.magicFormula

  const itemListLd = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "Top Cơ hội Định giá Cổ phiếu HOSE (Chiết khấu Ngành & Magic Formula)",
    url: CANONICAL,
    numberOfItems: itemListSource.length,
    itemListElement: itemListSource.slice(0, 15).map((stock, idx) => ({
      "@type": "ListItem",
      position: idx + 1,
      name: `${stock.symbol} — ${stock.name} (Dư địa ước tính ${stock.upsidePct.toFixed(1)}%)`,
      url: `${SITE_URL}/stock/${encodeURIComponent(stock.symbol)}`,
    })),
  }

  const metaText = `${qualified.length} mã HOSE · Phiên ${universe.asOf ? formatDateVi(universe.asOf) : "gần nhất"}`

  return (
    <article className="min-h-[calc(100dvh-48px)] bg-surface flex flex-col">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(itemListLd) }}
      />

      <ToolsSubHeader activeTab="rankings" metaText={metaText} />

      <div className="flex-1">
        <TopFactorsClient stocks={qualified} />
      </div>

      <footer className="border-t border-line bg-paper/30 px-5 py-3 text-[12px] text-secondary flex flex-wrap items-center justify-between gap-2">
        <span>
          Giá trị hợp lý và biên an toàn được tính tự động từ trung vị ngành và hệ số tài chính công bố HOSE nhằm hỗ trợ sàng lọc nghiên cứu; không phải khuyến nghị mua bán chứng khoán.
        </span>
        <span className="font-mono text-[11.5px] text-muted shrink-0">
          Mô hình Định lượng HOSE · AIInvest
        </span>
      </footer>
    </article>
  )
}
