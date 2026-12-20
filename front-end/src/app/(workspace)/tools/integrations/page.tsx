import type { Metadata } from "next"
import NextLink from "next/link"
import { ArrowUpRight } from "lucide-react"
import { SITE_NAME, SITE_URL } from "@/lib/seo/site"
import { ToolsSubHeader } from "../_components/ToolsSubHeader"
import { EmbedWidgetGenerator } from "../_components/EmbedWidgetGenerator"

export const dynamic = "force-dynamic"

const CANONICAL = `${SITE_URL}/tools/integrations`

export const metadata: Metadata = {
  title: "Nhúng Widget Giá Cổ phiếu & MCP Server Dữ liệu HOSE",
  description:
    "Nhúng thẻ giá cổ phiếu HOSE trực tiếp vào Blog/Substack bằng iframe miễn phí, hoặc kết nối 400+ mã HOSE vào Claude Desktop, Cursor, VS Code qua @aiinvest/vn-stock-mcp và chuẩn Markdown.",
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

const MCP_TOOLS = [
  { name: "get_stock_profile", desc: "Giá, vốn hóa, P/E, P/B, ROE, 7-Factor & thông tin ngành" },
  { name: "get_financial_statements", desc: "Kết quả kinh doanh, bảng cân đối & lưu chuyển tiền tệ" },
  { name: "get_ohlcv_history", desc: "Lịch sử giá OHLCV theo phiên để tính hiệu suất / kỹ thuật" },
  { name: "screen_hose_stocks", desc: "Sàng lọc cổ phiếu HOSE theo P/E, P/B, ROE, ngành, thanh khoản" },
  { name: "get_ai_fund_portfolio", desc: "Danh mục thực chiến & lệnh khớp của Quỹ mẫu 12 AI Agents" },
  { name: "get_sector_overview", desc: "Tổng quan định giá & diễn biến dòng tiền theo nhóm ngành HOSE" },
] as const

const MCP_CONFIG_SNIPPET = `{
  "mcpServers": {
    "aiinvest-hose": {
      "command": "npx",
      "args": ["-y", "@aiinvest/vn-stock-mcp"]
    }
  }
}`

export default function ToolsIntegrationsPage() {
  return (
    <article className="min-h-[calc(100dvh-48px)] bg-surface flex flex-col">
      <ToolsSubHeader
        activeTab="integrations"
        metaText="Widget nhúng · MCP Server · Markdown Agents"
      />

      <div className="flex-1 divide-y divide-line">
        {/* Embeddable Stock Card Generator */}
        <EmbedWidgetGenerator siteUrl={SITE_URL} />

        {/* Developer / AI Agent Integrations */}
        <section
          aria-labelledby="mcp-server-heading"
          className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-line"
        >
          {/* Left: MCP Server */}
          <div className="p-5 space-y-4">
            <div>
              <h2 id="mcp-server-heading" className="text-[15px] font-semibold text-ink">
                Kết nối dữ liệu HOSE vào AI qua MCP Server
              </h2>
              <p className="mt-1 text-[12.5px] leading-relaxed text-secondary">
                Cài trực tiếp vào Claude Desktop, Cursor hoặc VS Code để trợ lý AI tra cứu BCTC, P/E, ROE và điểm 7-Factor thật theo thời gian thực mà không cần API key.
              </p>
            </div>

            <div className="space-y-2">
              <div className="text-[11.5px] font-semibold uppercase tracking-wider text-muted">
                Cấu hình nhanh (mcp.json / claude_desktop_config.json)
              </div>
              <pre className="overflow-x-auto rounded-[8px] border border-line bg-paper/70 p-3.5 font-mono text-[11.5px] leading-relaxed text-ink-2">
                <code>{MCP_CONFIG_SNIPPET}</code>
              </pre>
            </div>

            <div className="overflow-x-auto border border-line rounded-[8px]">
              <table className="w-full text-left border-collapse text-[12px]">
                <thead>
                  <tr className="border-b border-line bg-paper/50 text-[10.5px] uppercase tracking-wider text-muted">
                    <th scope="col" className="py-2 px-3 font-semibold">Tool MCP (Read-only)</th>
                    <th scope="col" className="py-2 px-3 font-semibold">Dữ liệu trả về</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/70">
                  {MCP_TOOLS.map((t) => (
                    <tr key={t.name}>
                      <td className="py-2 px-3 font-mono font-medium text-mineral whitespace-nowrap">
                        {t.name}
                      </td>
                      <td className="py-2 px-3 text-secondary">{t.desc}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Right: Markdown Content Negotiation & Machine-Readable Endpoints */}
          <div className="p-5 space-y-4">
            <div>
              <h2 className="text-[15px] font-semibold text-ink">
                Đọc hồ sơ cổ phiếu dạng Markdown cho AI Agents &amp; Crawler
              </h2>
              <p className="mt-1 text-[12.5px] leading-relaxed text-secondary">
                Mọi hồ sơ cổ phiếu trên AIInvest hỗ trợ đàm phán nội dung chuẩn <code className="font-mono text-ink">Accept: text/markdown</code> để bot và agent đọc trực tiếp bảng BCTC sạch, tiết kiệm token phân tích.
              </p>
            </div>

            <div className="space-y-2">
              <div className="text-[11.5px] font-semibold uppercase tracking-wider text-muted">
                Ví dụ gọi qua HTTP Header
              </div>
              <pre className="overflow-x-auto rounded-[8px] border border-line bg-paper/70 p-3.5 font-mono text-[11.5px] leading-relaxed text-ink-2">
                <code>{`curl -H "Accept: text/markdown" ${SITE_URL}/stock/FPT`}</code>
              </pre>
            </div>

            <div className="border border-line rounded-[8px] divide-y divide-line text-[12.5px]">
              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <div>
                  <div className="font-mono font-semibold text-ink">/llms.txt</div>
                  <div className="text-[12px] text-secondary">Mục lục chuẩn cho ChatGPT, Claude, Perplexity</div>
                </div>
                <NextLink
                  href="/llms.txt"
                  className="inline-flex items-center gap-1 font-mono text-[11.5px] font-medium text-mineral hover:underline shrink-0"
                >
                  Mở <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </NextLink>
              </div>
              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <div>
                  <div className="font-mono font-semibold text-ink">/stock/FPT/md</div>
                  <div className="text-[12px] text-secondary">Bản Markdown trực tiếp (có thể thay bằng mã HOSE bất kỳ)</div>
                </div>
                <NextLink
                  href="/stock/FPT/md"
                  className="inline-flex items-center gap-1 font-mono text-[11.5px] font-medium text-mineral hover:underline shrink-0"
                >
                  Xem mẫu <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </NextLink>
              </div>
              <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <div>
                  <div className="font-mono font-semibold text-ink">/sitemap.xml</div>
                  <div className="text-[12px] text-secondary">Danh mục tự động 400+ hồ sơ cổ phiếu đủ chuẩn dữ liệu</div>
                </div>
                <NextLink
                  href="/sitemap.xml"
                  className="inline-flex items-center gap-1 font-mono text-[11.5px] font-medium text-mineral hover:underline shrink-0"
                >
                  Kiểm tra <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </NextLink>
              </div>
            </div>
          </div>
        </section>
      </div>

      <footer className="border-t border-line bg-paper/30 px-5 py-3 text-[12px] text-secondary flex flex-wrap items-center justify-between gap-2">
        <span>
          Dữ liệu công khai chỉ-đọc (read-only) theo chính sách Content-Signal: search=yes, ai-input=yes.
        </span>
        <span className="font-mono text-[11.5px] text-muted">
          Nguồn: HOSE · AIInvest
        </span>
      </footer>
    </article>
  )
}
