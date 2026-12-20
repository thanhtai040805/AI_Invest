import type { Metadata } from "next"
import {
  fetchAgentPortfolioBenchmark,
  fetchStockUniverse,
  isIndexableStock,
  normalizeSymbol,
} from "@/lib/seo/stock-data"
import { SITE_NAME, SITE_URL } from "@/lib/seo/site"
import { ToolsSubHeader } from "../_components/ToolsSubHeader"
import { BacktestCompareClient } from "./_components/BacktestCompareClient"

export const dynamic = "force-dynamic"

const CANONICAL = `${SITE_URL}/tools/backtest-compare`

export const metadata: Metadata = {
  title: "Mô phỏng Đầu tư 1 Tỷ & Tích sản DCA Cổ phiếu HOSE vs Gửi Tiết kiệm",
  description:
    "Kiểm chứng hiệu suất lịch sử khi đầu tư 1 lần (Lump-Sum) hoặc tích sản định kỳ (DCA) vào hơn 400 mã HOSE so với gửi tiết kiệm 6%/năm, VN-Index và Quỹ mẫu 12 AI Agents.",
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: `Mô phỏng 1 Tỷ & Tích sản DCA Cổ phiếu HOSE | ${SITE_NAME}`,
    description:
      "Đo lường CAGR, Max Drawdown, độ biến động năm hóa và Alpha so với tiết kiệm 6%/năm trên dữ liệu giá lịch sử HOSE.",
    url: CANONICAL,
    siteName: SITE_NAME,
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
  const initialSymbol = sp.symbol ? normalizeSymbol(sp.symbol) : "FPT"
  const rawPeriod = (sp.period || "1Y").toUpperCase()
  const initialPeriod = rawPeriod === "3M" || rawPeriod === "6M" || rawPeriod === "1Y" ? rawPeriod : "1Y"

  const [universe, aiFund] = await Promise.all([
    fetchStockUniverse(),
    fetchAgentPortfolioBenchmark(),
  ])
  const stocks = universe.stocks
    .filter((s) => isIndexableStock(s))
    .sort((a, b) => Number(b.marketCap ?? 0) - Number(a.marketCap ?? 0))

  return (
    <article className="min-h-[calc(100dvh-48px)] bg-surface flex flex-col">
      <ToolsSubHeader
        activeTab="backtest"
        metaText="Lump-Sum · DCA định kỳ · Tiết kiệm 6%/năm"
      />

      <div className="flex-1">
        <BacktestCompareClient
          stocks={stocks}
          initialSymbol={initialSymbol}
          initialPeriod={initialPeriod}
          aiFund={aiFund}
        />
      </div>

      <footer className="border-t border-line bg-paper/30 px-5 py-3 text-[12px] text-secondary flex flex-wrap items-center justify-between gap-2">
        <span>
          Mô phỏng tính trên chuỗi giá đóng cửa lịch sử (chưa trừ phí giao dịch, thuế bán 0,1% hoặc cổ tức tái đầu tư). Hiệu suất quá khứ không bảo đảm kết quả tương lai.
        </span>
        <span className="font-mono text-[11.5px] text-muted shrink-0">
          Chuỗi giá đóng cửa HOSE · AIInvest
        </span>
      </footer>
    </article>
  )
}
