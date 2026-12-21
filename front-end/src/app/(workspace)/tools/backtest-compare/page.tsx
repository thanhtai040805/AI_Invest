import type { Metadata } from "next"
import {
  fetchAgentPortfolioBenchmark,
  fetchStockOhlcv,
  fetchStockUniverse,
  formatDateVi,
  isIndexableStock,
  normalizeSymbol,
} from "@/lib/seo/stock-data"
import { SITE_NAME, SITE_URL } from "@/lib/seo/site"
import { pickTopLiquidSymbols } from "@/lib/tools/valuation-engine"
import { ToolsSubHeader } from "../_components/ToolsSubHeader"
import { ToolsGeoSection } from "../_components/ToolsGeoSection"
import { BacktestCompareClient } from "./_components/BacktestCompareClient"

export const dynamic = "force-dynamic"

const CANONICAL = `${SITE_URL}/tools/backtest-compare`

export const metadata: Metadata = {
  title: "Mô phỏng Đầu tư 1 Tỷ & Tích sản DCA Cổ phiếu HOSE vs Gửi Tiết kiệm",
  description:
    "Kiểm chứng hiệu suất lịch sử khi đầu tư 1 lần (Lump-Sum) hoặc tích sản định kỳ (DCA) trên dữ liệu giá đóng cửa HOSE so với gửi tiết kiệm 4–8%/năm, VN-Index và Quỹ mẫu 12 AI Agents trên AIInvest Việt Nam.",
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: `Mô phỏng 1 Tỷ & Tích sản DCA Cổ phiếu HOSE | ${SITE_NAME} Việt Nam`,
    description:
      "Đo lường CAGR, Max Drawdown, độ biến động năm hóa và Alpha so với lãi suất tiết kiệm tùy chọn trên dữ liệu giá lịch sử HOSE.",
    url: CANONICAL,
    siteName: `${SITE_NAME} Việt Nam`,
    locale: "vi_VN",
    type: "website",
  },
}

export default async function BacktestCompareToolPage({
  searchParams,
}: {
  searchParams: Promise<{ symbol?: string; period?: string }>
}) {
  const sp = await searchParams
  const rawPeriod = (sp.period || "1Y").toUpperCase()
  const initialPeriod = rawPeriod === "3M" || rawPeriod === "6M" || rawPeriod === "1Y" ? rawPeriod : "1Y"

  const [universe, aiFund] = await Promise.all([
    fetchStockUniverse(),
    fetchAgentPortfolioBenchmark(),
  ])
  const stocks = universe.stocks
    .filter((s) => isIndexableStock(s))
    .sort((a, b) => Number(b.marketCap ?? 0) - Number(a.marketCap ?? 0))

  const quickSymbols = pickTopLiquidSymbols(stocks, 8)
  const requested = sp.symbol ? normalizeSymbol(sp.symbol) : ""
  const initialSymbol = requested || quickSymbols[0] || stocks[0]?.symbol || ""

  const [initialCandles, initialBenchCandles] = await Promise.all([
    initialSymbol ? fetchStockOhlcv(initialSymbol, 320) : Promise.resolve([]),
    fetchStockOhlcv("VNINDEX", 320),
  ])

  const asOfLabel = universe.asOf ? formatDateVi(universe.asOf) : "gần nhất"
  const metaText = `${stocks.length} mã HOSE · Phiên ${asOfLabel}`

  return (
    <article className="min-h-[calc(100dvh-48px)] bg-surface flex flex-col">
      <ToolsSubHeader activeTab="backtest" metaText={metaText} />

      <div className="flex-1">
        <BacktestCompareClient
          stocks={stocks}
          initialSymbol={initialSymbol}
          initialPeriod={initialPeriod}
          initialCandles={initialCandles}
          initialBenchCandles={initialBenchCandles}
          aiFund={aiFund}
        />
      </div>

      <ToolsGeoSection
        appName="Công cụ Mô phỏng Đầu tư 1 Tỷ & Tích sản DCA Chứng khoán Việt Nam — AIInvest Việt Nam"
        appDescription={`Backtest hiệu suất thực tế đầu tư 1 lần (Lump-Sum) và tích sản định kỳ hàng tháng (DCA) cho ${stocks.length} cổ phiếu HOSE so với lãi suất tiết kiệm 4–8%/năm, VN-Index và Quỹ mẫu 12 AI Agents.`}
        canonicalUrl={CANONICAL}
        heading="So sánh Đầu tư 1 lần (Lump-Sum) vs Tích sản định kỳ (DCA) trên sàn HOSE"
        answerFirstSummary={`Trình mô phỏng lịch sử của AIInvest Việt Nam (aiinvest.cloud) chạy trực tiếp trên chuỗi giá đóng cửa lịch sử của ${stocks.length} cổ phiếu sàn HOSE (cập nhật phiên ${asOfLabel}), tính chính xác CAGR/năm, Max Drawdown, độ biến động năm hóa, giá vốn bình quân khi tích sản mỗi 21 phiên và mức chênh lệch Alpha so với gửi tiết kiệm 4%–8%/năm cùng VN-Index.`}
        faqs={[
          {
            question: "Tích sản định kỳ (DCA) mỗi tháng trên HOSE khác gì giải ngân 1 lần (Lump-Sum)?",
            answer:
              "Giải ngân 1 lần tối ưu khi mua đúng vùng đáy chu kỳ nhưng chịu rủi ro sụt giảm tối đa (Max Drawdown) lớn nếu mua sai thời điểm. Tích sản DCA chia đều vốn giải ngân mỗi 21 phiên giao dịch (~1 tháng), giúp hạ giá vốn bình quân và giảm biên độ tâm lý trong giai đoạn thị trường điều chỉnh.",
          },
          {
            question: "Chỉ số Max Drawdown và Biến động năm hóa nói lên điều gì?",
            answer:
              "Max Drawdown đo mức lỗ lớn nhất từ đỉnh xuống đáy mà nhà đầu tư phải chịu đựng trong kỳ nắm giữ, còn biến động năm hóa (Annualized Volatility) phản ánh mức độ rung lắc giá hàng ngày quy đổi theo 250 phiên/năm.",
          },
          {
            question: "Có thể so sánh hiệu suất tự giao dịch trực tiếp với Quỹ mẫu 12 AI Agents không?",
            answer:
              "Có — tại Đấu trường 1 Tỷ (/arena) của AIInvest Việt Nam, bạn có thể theo dõi công khai toàn bộ lệnh mua/bán của Quỹ mẫu 12 AI Agents và so kè trực tiếp đường cong NAV tài khoản thực tập 1 tỷ đồng.",
          },
        ]}
        relatedLinks={[
          { label: "Đấu trường 1 Tỷ cùng 12 AI Agents", href: "/arena" },
          { label: "Quét Cơ hội Định giá HOSE", href: "/tools/top-factors" },
          { label: "So sánh 2 Cổ phiếu HOSE", href: "/tools/compare" },
        ]}
      />

      <footer className="border-t border-line bg-paper/30 px-5 py-3 text-[12px] text-secondary flex flex-wrap items-center justify-between gap-2">
        <span>
          Mô phỏng tính trên chuỗi giá đóng cửa lịch sử từ cơ sở dữ liệu HOSE (chưa trừ phí giao dịch, thuế bán 0,1% hoặc cổ tức tái đầu tư). Hiệu suất quá khứ không bảo đảm kết quả tương lai.
        </span>
        <span className="font-mono text-[11.5px] text-muted shrink-0">
          Chuỗi giá đóng cửa HOSE · AIInvest Việt Nam
        </span>
      </footer>
    </article>
  )
}
