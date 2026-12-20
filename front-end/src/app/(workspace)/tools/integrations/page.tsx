import type { Metadata } from "next"
import { fetchStockUniverse, formatDateVi, isIndexableStock } from "@/lib/seo/stock-data"
import { SITE_NAME, SITE_URL } from "@/lib/seo/site"
import { pickTopLiquidSymbols } from "@/lib/tools/valuation-engine"
import { ToolsSubHeader } from "../_components/ToolsSubHeader"
import { EmbedWidgetGenerator } from "../_components/EmbedWidgetGenerator"
import { IntegrationDocsClient } from "./_components/IntegrationDocsClient"

export const dynamic = "force-dynamic"

const CANONICAL = `${SITE_URL}/tools/integrations`

export const metadata: Metadata = {
  title: "Nhúng Widget Giá Cổ phiếu & MCP Server Dữ liệu HOSE",
  description:
    "Nhúng thẻ giá cổ phiếu HOSE trực tiếp vào Blog/Substack bằng iframe miễn phí, hoặc kết nối dữ liệu HOSE vào Claude Desktop, Cursor, VS Code qua @aiinvest/vn-stock-mcp và chuẩn Markdown.",
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: `Tích hợp Widget & MCP Server HOSE | ${SITE_NAME}`,
    description:
      "Thẻ nhúng giá cổ phiếu HOSE miễn phí cho blogger và gói MCP Server mã nguồn mở cho AI Agents.",
    url: CANONICAL,
    siteName: SITE_NAME,
    locale: "vi_VN",
    type: "website",
  },
}

export default async function ToolsIntegrationsPage() {
  const universe = await fetchStockUniverse()
  const qualified = universe.stocks.filter((s) => isIndexableStock(s))
  const quickSymbols = pickTopLiquidSymbols(qualified, 7)
  const sampleSymbol = quickSymbols[0] || qualified[0]?.symbol || "VNINDEX"
  const asOfLabel = universe.asOf ? formatDateVi(universe.asOf) : "Mới nhất"

  return (
    <article className="min-h-[calc(100dvh-48px)] bg-surface flex flex-col">
      <ToolsSubHeader
        activeTab="integrations"
        metaText={`${qualified.length} mã HOSE · Widget · MCP · Markdown`}
      />

      <div className="flex-1 divide-y divide-line">
        <EmbedWidgetGenerator
          siteUrl={SITE_URL}
          quickSymbols={quickSymbols}
          universeCount={qualified.length}
          asOfLabel={asOfLabel}
        />

        <IntegrationDocsClient
          siteUrl={SITE_URL}
          sampleSymbol={sampleSymbol}
          universeCount={qualified.length}
          asOfLabel={asOfLabel}
        />
      </div>

      <footer className="border-t border-line bg-paper/30 px-5 py-3 text-[12px] text-secondary flex flex-wrap items-center justify-between gap-2">
        <span>
          Dữ liệu công khai chỉ-đọc (read-only) theo chính sách Content-Signal: search=yes, ai-input=yes.
        </span>
        <span className="font-mono text-[11.5px] text-muted">
          Nguồn: HOSE ({qualified.length} mã) · Phiên {asOfLabel}
        </span>
      </footer>
    </article>
  )
}
