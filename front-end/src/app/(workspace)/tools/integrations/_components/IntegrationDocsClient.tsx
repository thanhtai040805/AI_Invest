"use client"

import { useState } from "react"
import NextLink from "next/link"
import { ArrowUpRight, Check, Copy } from "lucide-react"

type McpClientId = "claude" | "cursor" | "vscode"

const MCP_CLIENTS: Array<{ id: McpClientId; label: string; configPath: string }> = [
  { id: "claude", label: "Claude Desktop", configPath: "claude_desktop_config.json" },
  { id: "cursor", label: "Cursor", configPath: ".cursor/mcp.json" },
  { id: "vscode", label: "VS Code", configPath: ".vscode/mcp.json" },
]

/**
 * Verbatim read-only tool catalog matching packages/vn-stock-mcp/src/server.ts.
 */
const REAL_MCP_TOOLS = [
  {
    name: "get_hose_stock_overview",
    params: "symbol",
    desc: "Giá, P/E, P/B, ROE, BCTC mới nhất, điểm 7-Factor Quant, khối ngoại & cổ tức",
  },
  {
    name: "screen_hose_stocks",
    params: "sector, peMax, pbMax, roeMin, sortBy",
    desc: "Sàng lọc & xếp hạng toàn bộ cổ phiếu HOSE theo ngành, định giá và vốn hóa",
  },
  {
    name: "compare_hose_stocks",
    params: "symbols (2–6 mã)",
    desc: "So sánh đối chiếu 2–6 mã HOSE song song trên P/E, P/B, ROE và điểm 7-Factor",
  },
  {
    name: "get_hose_sector_strength",
    params: "—",
    desc: "Chỉ số VN-Index / VN30 và sức mạnh luân chuyển dòng tiền theo nhóm ngành",
  },
  {
    name: "get_ai_fund_benchmark",
    params: "period (all | 7d | 30d | ytd)",
    desc: "NAV, hiệu suất, MaxDD và vị thế thực chiến công khai của Quỹ 12 AI Agents",
  },
  {
    name: "search_hose_stocks",
    params: "query, limit",
    desc: "Tra cứu mã cổ phiếu HOSE theo tên doanh nghiệp tiếng Việt hoặc từ khóa ngành",
  },
] as const

function buildMcpSnippet(client: McpClientId): string {
  if (client === "vscode") {
    return JSON.stringify(
      {
        servers: {
          "aiinvest-vn-stock": {
            type: "stdio",
            command: "npx",
            args: ["-y", "@aiinvest/vn-stock-mcp"],
          },
        },
      },
      null,
      2,
    )
  }
  return JSON.stringify(
    {
      mcpServers: {
        "aiinvest-vn-stock": {
          command: "npx",
          args: ["-y", "@aiinvest/vn-stock-mcp"],
        },
      },
    },
    null,
    2,
  )
}

export function IntegrationDocsClient({
  siteUrl,
  sampleSymbol,
  universeCount,
  asOfLabel,
}: {
  siteUrl: string
  sampleSymbol: string
  universeCount: number
  asOfLabel: string
}) {
  const [client, setClient] = useState<McpClientId>("claude")
  const [copiedKey, setCopiedKey] = useState<"mcp" | "curl" | null>(null)

  const mcpSnippet = buildMcpSnippet(client)
  const activeClient = MCP_CLIENTS.find((c) => c.id === client) ?? MCP_CLIENTS[0]!
  const curlSnippet = `curl -H "Accept: text/markdown" ${siteUrl}/stock/${encodeURIComponent(sampleSymbol)}`

  const copyText = async (key: "mcp" | "curl", text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKey(key)
      window.setTimeout(() => setCopiedKey(null), 2000)
    } catch {
      // Ignore clipboard errors
    }
  }

  return (
    <section
      aria-labelledby="mcp-server-heading"
      className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-line"
    >
      {/* Left: MCP Server Setup + Verbatim 6 Tools */}
      <div className="p-5 lg:p-6 space-y-4">
        <div>
          <h2 id="mcp-server-heading" className="text-[15px] font-semibold text-ink">
            Kết nối dữ liệu HOSE vào AI qua MCP Server
          </h2>
          <p className="mt-1 text-[12.5px] leading-relaxed text-secondary">
            Gắn gói <code className="font-mono text-ink">@aiinvest/vn-stock-mcp</code> để trợ lý AI truy vấn trực tiếp{" "}
            <strong className="font-mono text-ink">{universeCount}</strong> mã HOSE thật (cập nhật phiên{" "}
            <span className="font-mono text-ink">{asOfLabel}</span>) mà không cần API key.
          </p>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-[6px] border border-line bg-paper/50 p-0.5">
              {MCP_CLIENTS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setClient(c.id)}
                  className={`rounded-[4px] px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                    client === c.id
                      ? "bg-raised text-ink font-semibold"
                      : "text-secondary hover:text-ink"
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => void copyText("mcp", mcpSnippet)}
              className="inline-flex h-7.5 items-center gap-1.5 rounded-[6px] border border-line bg-paper/50 px-2.5 text-[11.5px] font-medium text-ink hover:border-line-strong hover:bg-raised transition-colors"
            >
              {copiedKey === "mcp" ? (
                <>
                  <Check className="h-3.5 w-3.5 text-gain" aria-hidden="true" />
                  <span className="text-gain">Đã chép</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-secondary" aria-hidden="true" />
                  <span>Chép cấu hình</span>
                </>
              )}
            </button>
          </div>

          <div className="font-mono text-[11px] text-muted">{activeClient.configPath}</div>
          <pre className="rounded-[8px] border border-line bg-paper/65 p-3.5 font-mono text-[11.5px] leading-relaxed text-ink-2 overflow-x-auto">
            <code>{mcpSnippet}</code>
          </pre>
        </div>

        <div className="overflow-x-auto border border-line rounded-[8px]">
          <table className="w-full text-left border-collapse text-[12px]">
            <thead>
              <tr className="border-b border-line bg-paper/45 text-[10.5px] uppercase tracking-wider text-muted">
                <th scope="col" className="py-2 px-3 font-semibold">Tool MCP</th>
                <th scope="col" className="py-2 px-3 font-semibold hidden sm:table-cell">Tham số</th>
                <th scope="col" className="py-2 px-3 font-semibold">Dữ liệu trả về</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/70">
              {REAL_MCP_TOOLS.map((t) => (
                <tr key={t.name} className="hover:bg-soft/35 transition-colors">
                  <td className="py-2 px-3 font-mono font-medium text-mineral whitespace-nowrap">
                    {t.name}
                  </td>
                  <td className="py-2 px-3 font-mono text-[11px] text-muted whitespace-nowrap hidden sm:table-cell">
                    {t.params}
                  </td>
                  <td className="py-2 px-3 text-secondary">{t.desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Right: Markdown Negotiation & Machine-Readable Endpoints */}
      <div className="p-5 lg:p-6 space-y-4">
        <div>
          <h2 className="text-[15px] font-semibold text-ink">
            Đọc hồ sơ cổ phiếu dạng Markdown cho AI Agents &amp; Crawler
          </h2>
          <p className="mt-1 text-[12.5px] leading-relaxed text-secondary">
            Toàn bộ hồ sơ cổ phiếu hỗ trợ đàm phán nội dung HTTP{" "}
            <code className="font-mono text-ink">Accept: text/markdown</code> để bot và agent đọc trực tiếp bảng BCTC sạch thay vì phải tách HTML.
          </p>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[11px] uppercase tracking-wider text-muted">
              Thử nghiệm nhanh qua cURL
            </span>
            <button
              type="button"
              onClick={() => void copyText("curl", curlSnippet)}
              className="inline-flex h-7.5 items-center gap-1.5 rounded-[6px] border border-line bg-paper/50 px-2.5 text-[11.5px] font-medium text-ink hover:border-line-strong hover:bg-raised transition-colors"
            >
              {copiedKey === "curl" ? (
                <>
                  <Check className="h-3.5 w-3.5 text-gain" aria-hidden="true" />
                  <span className="text-gain">Đã chép</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-secondary" aria-hidden="true" />
                  <span>Sao chép lệnh</span>
                </>
              )}
            </button>
          </div>
          <pre className="rounded-[8px] border border-line bg-paper/65 p-3.5 font-mono text-[11.5px] leading-relaxed text-ink-2 whitespace-pre-wrap break-all">
            <code>{curlSnippet}</code>
          </pre>
        </div>

        <div className="border border-line rounded-[8px] divide-y divide-line text-[12.5px]">
          <div className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-soft/30 transition-colors">
            <div>
              <div className="font-mono font-semibold text-ink">/llms.txt</div>
              <div className="text-[12px] text-secondary">
                Mục lục hướng dẫn chuẩn cho ChatGPT Search, Perplexity, Claude và Gemini
              </div>
            </div>
            <NextLink
              href="/llms.txt"
              className="inline-flex items-center gap-1 font-mono text-[11.5px] font-medium text-mineral hover:underline shrink-0"
            >
              Mở <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </NextLink>
          </div>
          <div className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-soft/30 transition-colors">
            <div>
              <div className="font-mono font-semibold text-ink">/stock/{sampleSymbol}/md</div>
              <div className="text-[12px] text-secondary">
                Bản Markdown trực tiếp (thay <code className="font-mono text-ink">{sampleSymbol}</code> bằng bất kỳ mã nào trong {universeCount} mã HOSE)
              </div>
            </div>
            <NextLink
              href={`/stock/${encodeURIComponent(sampleSymbol)}/md`}
              className="inline-flex items-center gap-1 font-mono text-[11.5px] font-medium text-mineral hover:underline shrink-0"
            >
              Xem mẫu <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </NextLink>
          </div>
          <div className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-soft/30 transition-colors">
            <div>
              <div className="font-mono font-semibold text-ink">/sitemap.xml</div>
              <div className="text-[12px] text-secondary">
                Danh mục tự động {universeCount} hồ sơ cổ phiếu HOSE đạt chuẩn dữ liệu &amp; các trang công cụ
              </div>
            </div>
            <NextLink
              href="/sitemap.xml"
              className="inline-flex items-center gap-1 font-mono text-[11.5px] font-medium text-mineral hover:underline shrink-0"
            >
              Kiểm tra <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </NextLink>
          </div>
          <div className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-soft/30 transition-colors">
            <div>
              <div className="font-mono font-semibold text-ink">/robots.txt</div>
              <div className="text-[12px] text-secondary">
                Chính sách mở chỉ-đọc cho Googlebot, Bingbot, OAI-SearchBot, PerplexityBot và ClaudeBot
              </div>
            </div>
            <NextLink
              href="/robots.txt"
              className="inline-flex items-center gap-1 font-mono text-[11.5px] font-medium text-mineral hover:underline shrink-0"
            >
              Xem <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </NextLink>
          </div>
        </div>
      </div>
    </section>
  )
}
