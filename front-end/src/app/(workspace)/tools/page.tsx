import { fetchStockUniverse, formatDateVi, isIndexableStock, normalizeSymbol } from "@/lib/seo/stock-data"
import { ToolsSubHeader } from "./_components/ToolsSubHeader"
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

  const metaText = `${stocks.length} mã HOSE · Phiên ${universe.asOf ? formatDateVi(universe.asOf) : "gần nhất"}`

  return (
    <article className="min-h-[calc(100dvh-48px)] bg-surface flex flex-col">
      <ToolsSubHeader activeTab="valuation" metaText={metaText} />

      <div className="flex-1">
        <ValuationCalculatorClient stocks={stocks} initialSymbol={initialSymbol} />
      </div>

      <footer className="border-t border-line bg-paper/30 px-5 py-3 text-[12px] text-secondary flex flex-wrap items-center justify-between gap-2">
        <span>
          Định giá sử dụng mô hình P/E mục tiêu, P/B trung vị ngành, Graham (phi tài chính) và Justified P/B (ngân hàng) — chỉ phục vụ tham chiếu định lượng, không phải khuyến nghị đầu tư.
        </span>
        <span className="font-mono text-[11.5px] text-muted shrink-0">
          Dữ liệu thật HOSE · AIInvest
        </span>
      </footer>
    </article>
  )
}
