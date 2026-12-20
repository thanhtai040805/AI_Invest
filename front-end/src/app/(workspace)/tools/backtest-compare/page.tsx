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
import { BacktestCompareClient } from "./_components/BacktestCompareClient"

export const dynamic = "force-dynamic"

const CANONICAL = `${SITE_URL}/tools/backtest-compare`

export const metadata: Metadata = {
  title: "Mô phỏng Đầu tư 1 Tỷ & Tích sản DCA Cổ phiếu HOSE vs Gửi Tiết kiệm",
  description:
    "Kiểm chứng hiệu suất lịch sử khi đầu tư 1 lần (Lump-Sum) hoặc tích sản định kỳ (DCA) trên dữ liệu giá đóng cửa HOSE so với gửi tiết kiệm, VN-Index và Quỹ mẫu 12 AI Agents.",
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: `Mô phỏng 1 Tỷ & Tích sản DCA Cổ phiếu HOSE | ${SITE_NAME}`,
    description:
      "Đo lường CAGR, Max Drawdown, độ biến động năm hóa và Alpha so với lãi suất tiết kiệm tùy chọn trên dữ liệu giá lịch sử HOSE.",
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

  const metaText = `${stocks.length} mã HOSE · Phiên ${universe.asOf ? formatDateVi(universe.asOf) : "gần nhất"}`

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

      <footer className="border-t border-line bg-paper/30 px-5 py-3 text-[12px] text-secondary flex flex-wrap items-center justify-between gap-2">
        <span>
          Mô phỏng tính trên chuỗi giá đóng cửa lịch sử từ cơ sở dữ liệu HOSE (chưa trừ phí giao dịch, thuế bán 0,1% hoặc cổ tức tái đầu tư). Hiệu suất quá khứ không bảo đảm kết quả tương lai.
        </span>
        <span className="font-mono text-[11.5px] text-muted shrink-0">
          Chuỗi giá đóng cửa HOSE · AIInvest
        </span>
      </footer>
    </article>
  )
}
