import type { Metadata } from "next"
import { fetchStockUniverse, formatDateVi, isIndexableStock, normalizeSymbol } from "@/lib/seo/stock-data"
import { SITE_NAME, SITE_URL } from "@/lib/seo/site"
import { ToolsSubHeader } from "../_components/ToolsSubHeader"
import { ValuationCalculatorClient } from "./_components/ValuationCalculatorClient"

export const dynamic = "force-dynamic"

const CANONICAL = `${SITE_URL}/tools/valuation`

export const metadata: Metadata = {
  title: "Máy tính Định giá Cổ phiếu HOSE (P/E · Justified P/B · Graham)",
  description:
    "Tính giá trị hợp lý, khung kịch bản 3 chiều, ma trận độ nhạy và biên an toàn cho hơn 400 cổ phiếu HOSE dựa trên P/E mục tiêu, Justified P/B cho Ngân hàng và công thức Benjamin Graham.",
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: `Máy tính Định giá Cổ phiếu HOSE | ${SITE_NAME}`,
    description:
      "Công cụ định giá cổ phiếu Việt Nam chuyên sâu: tự động tách mô hình Ngân hàng (Justified P/B) và Phi tài chính, kèm ma trận độ nhạy 5×5.",
    url: CANONICAL,
    siteName: SITE_NAME,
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

  const metaText = `${stocks.length} mã HOSE · Phiên ${universe.asOf ? formatDateVi(universe.asOf) : "gần nhất"}`

  return (
    <article className="min-h-[calc(100dvh-48px)] bg-surface flex flex-col">
      <ToolsSubHeader activeTab="valuation" metaText={metaText} />

      <div className="flex-1">
        <ValuationCalculatorClient stocks={stocks} initialSymbol={initialSymbol} />
      </div>

      <footer className="border-t border-line bg-paper/30 px-5 py-3 text-[12px] text-secondary flex flex-wrap items-center justify-between gap-2">
        <span>
          Giá trị quy đổi mang tính tham chiếu định lượng theo giả định bạn chọn — không thay thế phân tích chất lượng dòng tiền hay khuyến nghị đầu tư.
        </span>
        <span className="font-mono text-[11.5px] text-muted shrink-0">
          Dữ liệu thật HOSE · AIInvest
        </span>
      </footer>
    </article>
  )
}
