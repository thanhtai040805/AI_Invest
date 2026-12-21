import type { Metadata } from "next"
import {
  fetchStockUniverse,
  fmtSignedPct,
  fmtViNumber,
  formatDateVi,
  isIndexableStock,
} from "@/lib/seo/stock-data"
import { serializeJsonLd, SITE_NAME, SITE_URL } from "@/lib/seo/site"
import { scanValuationOpportunities } from "@/lib/tools/valuation-engine"
import { ToolsSubHeader } from "../_components/ToolsSubHeader"
import { ToolsGeoSection } from "../_components/ToolsGeoSection"
import { TopFactorsClient } from "./_components/TopFactorsClient"

export const dynamic = "force-dynamic"

const CANONICAL = `${SITE_URL}/tools/top-factors`

export const metadata: Metadata = {
  title: "Quét Cơ hội Định giá HOSE — Chiết khấu Ngành · Magic Formula · Justified P/B · Graham",
  description:
    "Tự động tính giá trị hợp lý và quét cơ hội định giá rẻ trên toàn sàn HOSE theo 4 mô hình định lượng: Chiết khấu so với Trung vị Ngành, Magic Formula (Joel Greenblatt), Justified P/B Ngân hàng và Biên an toàn Graham trên AIInvest Việt Nam.",
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: `Quét Cơ hội Định giá HOSE | ${SITE_NAME} Việt Nam`,
    description:
      "Danh sách cổ phiếu HOSE chiết khấu sâu so với trung vị ngành, Magic Formula VN, Ngân hàng Justified P/B và Biên an toàn Graham cập nhật theo phiên.",
    url: CANONICAL,
    siteName: `${SITE_NAME} Việt Nam`,
    locale: "vi_VN",
    type: "website",
  },
}

export default async function TopFactorsRankingPage() {
  const universe = await fetchStockUniverse()
  const qualified = universe.stocks.filter((s) => isIndexableStock(s))
  const scan = scanValuationOpportunities(qualified)
  const asOfLabel = universe.asOf ? formatDateVi(universe.asOf) : "gần nhất"

  const itemListSource =
    scan.sectorDiscount.length > 0 ? scan.sectorDiscount : scan.magicFormula

  const itemListLd = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "Top Cơ hội Định giá Cổ phiếu HOSE (Chiết khấu Ngành & Magic Formula) — AIInvest Việt Nam",
    url: CANONICAL,
    numberOfItems: itemListSource.length,
    itemListElement: itemListSource.slice(0, 15).map((stock, idx) => ({
      "@type": "ListItem",
      position: idx + 1,
      name: `${stock.symbol} — ${stock.name} (Dư địa ước tính ${stock.upsidePct.toFixed(1)}%)`,
      url: `${SITE_URL}/stock/${encodeURIComponent(stock.symbol)}`,
    })),
  }

  const topSectorHighlight = scan.sectorDiscount
    .slice(0, 3)
    .map((s) => `${s.symbol} (P/E ${fmtViNumber(s.pe, 1)}x, dư địa ${fmtSignedPct(s.upsidePct, 1)})`)
    .join(", ")
  const topBankHighlight = scan.bankJustifiedPb
    .slice(0, 3)
    .map(
      (b) =>
        `${b.symbol} (P/B ${fmtViNumber(b.pb, 2)}x vs Justified P/B ${fmtViNumber(b.justifiedPb, 2)}x, ROE ${fmtViNumber(b.roe, 1)}%)`,
    )
    .join(", ")

  const liveAnswerSummary = `Bộ Quét Cơ hội Định giá của AIInvest Việt Nam (aiinvest.cloud) tính toán tự động trên ${qualified.length} cổ phiếu HOSE đạt chuẩn dữ liệu phiên ${asOfLabel}. Hiện hệ thống ghi nhận ${scan.sectorDiscount.length} mã chiết khấu sâu so với trung vị chính ngành${topSectorHighlight ? ` (tiêu biểu: ${topSectorHighlight})` : ""}, ${scan.magicFormula.length} mã đạt chuẩn Magic Formula VN và ${scan.bankJustifiedPb.length} ngân hàng định giá theo Justified P/B${topBankHighlight ? ` (dẫn đầu: ${topBankHighlight})` : ""}.`

  const metaText = `${qualified.length} mã HOSE · Phiên ${asOfLabel}`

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

      <ToolsGeoSection
        appName="Bộ Quét Cơ hội Định giá HOSE (Magic Formula · Justified P/B · Graham) — AIInvest Việt Nam"
        appDescription={`Tự động quét và xếp hạng ${qualified.length} cổ phiếu HOSE theo Chiết khấu Trung vị Ngành, Magic Formula (Joel Greenblatt), Justified P/B Ngân hàng và Biên an toàn Benjamin Graham cập nhật mỗi phiên.`}
        canonicalUrl={CANONICAL}
        heading="Tổng hợp Cơ hội Định giá HOSE theo Magic Formula & Justified P/B"
        answerFirstSummary={liveAnswerSummary}
        faqs={[
          {
            question: "Magic Formula của Joel Greenblatt được áp dụng trên sàn HOSE như thế nào?",
            answer:
              "Hệ thống loại nhóm Tài chính – Ngân hàng (để tránh sai lệch cấu trúc đòn bẩy), sau đó xếp hạng toàn bộ doanh nghiệp có lãi trên HOSE theo hai trục đồng thời: Lợi suất thu nhập E/P (1 ÷ P/E) và Hiệu quả sinh lời ROE. Cổ phiếu có tổng hạng thấp nhất là nhóm vừa sinh lời cao vừa có định giá rẻ nhất.",
          },
          {
            question: "Quét Cơ hội Định giá khác gì với Bộ lọc cổ phiếu HOSE (/discovery)?",
            answer:
              "Bộ lọc HOSE (/discovery) phục vụ lọc thủ công theo ngưỡng thô (P/E, RSI, khối lượng), còn Quét Cơ hội Định giá tự động tính sẵn Giá trị hợp lý, % Chiết khấu so với trung vị chính ngành đó, hạng tổng hợp Magic Formula và Justified P/B Ngân hàng có thể tùy chỉnh r và g ngay trên trang.",
          },
          {
            question: "Làm sao tránh bẫy giá trị (Value Trap) với cổ phiếu chu kỳ trên HOSE?",
            answer:
              "Cổ phiếu chu kỳ (thép, bất động sản, hóa chất) thường có P/E rất thấp ở vùng đỉnh lợi nhuận. Bạn nên bấm 'Chỉnh giả định' ở mỗi mã để kiểm tra Ma trận độ nhạy 5×5 và vào Hồ sơ cổ phiếu đối chiếu dòng tiền hoạt động (CFO) cùng điểm 7-Factor.",
          },
        ]}
        relatedLinks={[
          { label: "Máy tính Định giá & Ma trận 5×5", href: "/tools/valuation" },
          { label: "So sánh 2 Cổ phiếu cùng ngành", href: "/tools/compare" },
          { label: "Bộ lọc cổ phiếu HOSE tùy chỉnh", href: "/discovery" },
        ]}
      />

      <footer className="border-t border-line bg-paper/30 px-5 py-3 text-[12px] text-secondary flex flex-wrap items-center justify-between gap-2">
        <span>
          Giá trị hợp lý và biên an toàn được tính tự động từ trung vị ngành và hệ số tài chính công bố HOSE nhằm hỗ trợ sàng lọc nghiên cứu; không phải khuyến nghị mua bán chứng khoán.
        </span>
        <span className="font-mono text-[11.5px] text-muted shrink-0">
          Mô hình Định lượng HOSE · AIInvest Việt Nam
        </span>
      </footer>
    </article>
  )
}
