import { fetchStockUniverse, formatDateVi, isIndexableStock, normalizeSymbol } from "@/lib/seo/stock-data"
import { SITE_URL } from "@/lib/seo/site"
import { ToolsSubHeader } from "./_components/ToolsSubHeader"
import { ToolsGeoSection } from "./_components/ToolsGeoSection"
import { ValuationCalculatorClient } from "./valuation/_components/ValuationCalculatorClient"

export const dynamic = "force-dynamic"

export default async function ToolsHubPage({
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
        appName="Máy tính Định giá Cổ phiếu HOSE — AIInvest Việt Nam"
        appDescription={`Công cụ định giá cổ phiếu Việt Nam miễn phí trên AIInvest Việt Nam (aiinvest.cloud), tự động nạp dữ liệu thật ${stocks.length} mã sàn HOSE phiên ${asOfLabel} theo P/E mục tiêu, Justified P/B Ngân hàng, Benjamin Graham và Ma trận độ nhạy 5×5.`}
        canonicalUrl={`${SITE_URL}/tools`}
        heading="Phương pháp Định giá Cổ phiếu HOSE trên AIInvest Việt Nam (aiinvest.cloud)"
        answerFirstSummary={`AIInvest Việt Nam (aiinvest.cloud) cung cấp máy tính định giá cổ phiếu trực tuyến miễn phí cho ${stocks.length} doanh nghiệp niêm yết sàn HOSE (cập nhật phiên ${asOfLabel}). Hệ thống tự động tách mô hình Justified P/B = (ROE − g) ÷ (r − g) cho cổ phiếu Ngân hàng và mô hình tổng hợp P/E mục tiêu, P/B trung vị ngành, Benjamin Graham cùng Chiết khấu tăng trưởng 3 năm cho doanh nghiệp phi tài chính.`}
        faqs={[
          {
            question: "Vì sao cổ phiếu Ngân hàng Việt Nam dùng Justified P/B thay cho công thức Graham?",
            answer:
              "Ngân hàng hoạt động với đòn bẩy tiền gửi đặc thù khiến tỷ lệ Nợ/VCSH luôn ở mức cao (6–16 lần). Công thức Justified P/B = (ROE − g) ÷ (r − g) quy đổi trực tiếp năng lực sinh lời ROE và chi phí vốn chủ sở hữu r thành hệ số P/B hợp lý chính xác hơn công thức Benjamin Graham.",
          },
          {
            question: "Biên an toàn (Margin of Safety) bao nhiêu phần trăm được xem là phòng thủ?",
            answer:
              "Theo nguyên tắc đầu tư giá trị của Benjamin Graham, biên an toàn từ 20% trở lên (thị giá thấp hơn ít nhất 20% so với giá trị hợp lý kịch bản cơ sở) giúp giảm thiểu sai số giả định tăng trưởng và rủi ro chu kỳ ngành.",
          },
          {
            question: "Ma trận độ nhạy 5×5 giúp kiểm chứng giả định định giá như thế nào?",
            answer:
              "Thay vì phụ thuộc vào một con số giá mục tiêu đơn lẻ, Ma trận 5×5 hiển thị đồng thời 25 tổ hợp giá hợp lý khi thay đổi tốc độ tăng trưởng EPS và P/E mục tiêu (hoặc ROE và chi phí vốn r đối với nhóm Ngân hàng).",
          },
        ]}
        relatedLinks={[
          { label: "Quét Cơ hội Định giá (Magic Formula & Chiết khấu Ngành)", href: "/tools/top-factors" },
          { label: "Mô phỏng Đầu tư 1 Tỷ & Tích sản DCA", href: "/tools/backtest-compare" },
          { label: "So sánh 2 Cổ phiếu HOSE", href: "/tools/compare" },
          { label: "Phòng tập Nến HOSE miễn phí", href: "/replay" },
        ]}
      />

      <footer className="border-t border-line bg-paper/30 px-5 py-3 text-[12px] text-secondary flex flex-wrap items-center justify-between gap-2">
        <span>
          Định giá sử dụng mô hình P/E mục tiêu, P/B trung vị ngành, Graham (phi tài chính) và Justified P/B (ngân hàng) — chỉ phục vụ tham chiếu định lượng, không phải khuyến nghị đầu tư.
        </span>
        <span className="font-mono text-[11.5px] text-muted shrink-0">
          Dữ liệu thật HOSE · AIInvest Việt Nam
        </span>
      </footer>
    </article>
  )
}
