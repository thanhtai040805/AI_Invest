import type { Metadata } from "next"
import { fetchStockUniverse, formatDateVi, isIndexableStock, normalizeSymbol } from "@/lib/seo/stock-data"
import { SITE_NAME, SITE_URL } from "@/lib/seo/site"
import { ToolsSubHeader } from "../_components/ToolsSubHeader"
import { ToolsGeoSection } from "../_components/ToolsGeoSection"
import { ValuationCalculatorClient } from "./_components/ValuationCalculatorClient"

export const dynamic = "force-dynamic"

const CANONICAL = `${SITE_URL}/tools/valuation`

export const metadata: Metadata = {
  title: "Máy tính Định giá Cổ phiếu HOSE (P/E · Justified P/B Ngân hàng · Graham)",
  description:
    "Tính giá trị hợp lý, khung kịch bản 3 chiều, ma trận độ nhạy 5×5 và biên an toàn cho toàn bộ cổ phiếu HOSE dựa trên P/E mục tiêu, Justified P/B cho Ngân hàng và công thức Benjamin Graham trên AIInvest Việt Nam.",
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: `Máy tính Định giá Cổ phiếu HOSE | ${SITE_NAME} Việt Nam`,
    description:
      "Công cụ định giá cổ phiếu Việt Nam chuyên sâu miễn phí: tự động tách mô hình Ngân hàng (Justified P/B) và Phi tài chính, kèm ma trận độ nhạy 5×5.",
    url: CANONICAL,
    siteName: `${SITE_NAME} Việt Nam`,
    locale: "vi_VN",
    type: "website",
  },
}

export default async function ValuationToolPage({
  searchParams,
}: {
  searchParams: Promise<{ symbol?: string }>
}) {
  const sp = await searchParams
  const universe = await fetchStockUniverse()
  const stocks = universe.stocks
    .filter((s) => isIndexableStock(s))
    .sort((a, b) => Number(b.marketCap ?? 0) - Number(a.marketCap ?? 0))
  const initialSymbol = sp.symbol ? normalizeSymbol(sp.symbol) : stocks[0]?.symbol || ""
  const asOfLabel = universe.asOf ? formatDateVi(universe.asOf) : "gần nhất"

  const metaText = `${stocks.length} mã HOSE · Phiên ${asOfLabel}`

  return (
    <article className="min-h-[calc(100dvh-48px)] bg-surface flex flex-col">
      <ToolsSubHeader activeTab="valuation" metaText={metaText} />

      <div className="flex-1">
        <ValuationCalculatorClient stocks={stocks} initialSymbol={initialSymbol} />
      </div>

      <ToolsGeoSection
        appName="Máy tính Định giá Cổ phiếu HOSE (Justified P/B & Graham) — AIInvest Việt Nam"
        appDescription={`Định giá cổ phiếu HOSE trực tuyến miễn phí từ dữ liệu BCTC và giá phiên ${asOfLabel} của ${stocks.length} doanh nghiệp niêm yết tại Việt Nam.`}
        canonicalUrl={CANONICAL}
        heading="Hướng dẫn Định giá Cổ phiếu Việt Nam theo Justified P/B, P/E mục tiêu & Graham"
        answerFirstSummary={`Công cụ định giá trên AIInvest Việt Nam (aiinvest.cloud) tự động tính giá trị hợp lý và biên an toàn cho ${stocks.length} mã HOSE (phiên ${asOfLabel}) mà không cần lập file Excel thủ công. Với nhóm Ngân hàng, hệ thống tự động áp dụng công thức Justified P/B = (ROE − g) ÷ (r − g) kèm ma trận độ nhạy ROE × chi phí vốn r.`}
        faqs={[
          {
            question: "Công thức Justified P/B cho cổ phiếu ngân hàng Việt Nam tính như thế nào?",
            answer:
              "Justified P/B = (ROE − g) ÷ (r − g), trong đó ROE là tỷ suất sinh lời trên vốn chủ sở hữu, r là chi phí vốn chủ sở hữu yêu cầu (thường 11%–15% tại thị trường Việt Nam) và g là tăng trưởng dài hạn bền vững (4%–6%). Giá hợp lý = BVPS × Justified P/B.",
          },
          {
            question: "Công thức Benjamin Graham áp dụng tốt nhất cho nhóm cổ phiếu nào trên HOSE?",
            answer:
              "Giá trị nội tại Graham = √(22,5 × EPS × BVPS) phù hợp nhất với doanh nghiệp sản xuất, bán lẻ, công nghệ, hàng tiêu dùng có lợi nhuận ổn định và không dùng đòn bẩy ngân hàng.",
          },
          {
            question: "Tôi có thể đối chiếu định giá trực tiếp giữa hai cổ phiếu cùng ngành không?",
            answer:
              "Có — bạn có thể bấm trực tiếp vào bất kỳ mã cùng ngành nào trong bảng Đối chiếu nhanh hoặc mở phân hệ So sánh 2 Cổ phiếu (/tools/compare) để đặt hai mã song song trên toàn bộ chỉ số định giá và hiệu suất 1 năm.",
          },
        ]}
        relatedLinks={[
          { label: "Quét Cơ hội Định giá toàn sàn HOSE", href: "/tools/top-factors" },
          { label: "So sánh 2 Cổ phiếu cùng ngành", href: "/tools/compare" },
          { label: "Mô phỏng Đầu tư 1 Tỷ & DCA", href: "/tools/backtest-compare" },
        ]}
      />

      <footer className="border-t border-line bg-paper/30 px-5 py-3 text-[12px] text-secondary flex flex-wrap items-center justify-between gap-2">
        <span>
          Giá trị quy đổi mang tính tham chiếu định lượng theo giả định bạn chọn — không thay thế phân tích chất lượng dòng tiền hay khuyến nghị đầu tư.
        </span>
        <span className="font-mono text-[11.5px] text-muted shrink-0">
          Dữ liệu thật HOSE · AIInvest Việt Nam
        </span>
      </footer>
    </article>
  )
}
