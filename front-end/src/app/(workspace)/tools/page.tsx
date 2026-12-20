import NextLink from "next/link"
import { ArrowUpRight, Calculator, Cpu, LineChart, Terminal, Trophy } from "lucide-react"
import { SITE_URL } from "@/lib/seo/site"
import { EmbedWidgetGenerator } from "./_components/EmbedWidgetGenerator"

export const revalidate = 3600

const TOOL_CARDS = [
  {
    href: "/tools/valuation",
    badge: "Định giá nhanh · 0ms",
    title: "Máy tính Định giá Cổ phiếu & Biên an toàn",
    description:
      "Tự động nạp P/E, P/B, ROE thật của hơn 400 mã HOSE để tính giá trị hợp lý theo P/E mục tiêu, P/B ngành và công thức Benjamin Graham.",
    cta: "Mở máy tính định giá",
    icon: Calculator,
  },
  {
    href: "/tools/backtest-compare",
    badge: "So kè 1 Tỷ ₫ · Dữ liệu thật",
    title: "Nếu đầu tư 1 tỷ vào [Mã HOSE] vs Quỹ 12 AI Agents?",
    description:
      "Mô phỏng đường cong tài sản lịch sử của bất kỳ mã HOSE nào trong 3 tháng – 1 năm, đo Max Drawdown và đối chiếu trực tiếp với Quỹ mẫu 12 AI Agents.",
    cta: "Chạy mô phỏng 1 tỷ",
    icon: LineChart,
  },
  {
    href: "/tools/top-factors",
    badge: "Bảng xếp hạng HOSE · Cập nhật phiên",
    title: "Top Cổ phiếu Định giá Hấp dẫn & ROE Cao HOSE",
    description:
      "Tổng hợp bảng xếp hạng cổ phiếu P/E thấp – ROE cao, đầu ngành sinh lời tốt và Bluechip vốn hóa lớn nhất sàn HOSE.",
    cta: "Xem bảng xếp hạng",
    icon: Trophy,
  },
] as const

export default function ToolsHubPage() {
  return (
    <div className="min-h-[calc(100dvh-48px)] bg-paper">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto max-w-[1320px] px-4 py-6 sm:px-6 lg:px-8">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-mineral/30 bg-mineral/10 px-2.5 py-0.5 text-[11px] font-medium text-mineral">
            <span>Công cụ miễn phí · Không cần đăng nhập</span>
          </div>
          <h1 className="mt-2.5 text-[22px] sm:text-[26px] font-semibold tracking-tight text-ink">
            Bộ Công cụ Phân tích &amp; Định giá Chứng khoán HOSE
          </h1>
          <p className="mt-1.5 max-w-2xl text-[13.5px] leading-relaxed text-secondary">
            Toàn bộ công cụ dùng trực tiếp dữ liệu thị trường và BCTC cập nhật từ hệ thống AIInvest — mở công khai cho nhà đầu tư, blogger tài chính và các AI Agents.
          </p>
        </div>
      </header>

      <div className="mx-auto max-w-[1320px] px-4 py-6 sm:px-6 lg:px-8 space-y-6">
        {/* 3 Core Interactive Micro-Tools */}
        <section aria-label="Danh sách công cụ miễn phí" className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {TOOL_CARDS.map((card) => {
            const Icon = card.icon
            return (
              <NextLink
                key={card.href}
                href={card.href}
                className="group flex flex-col justify-between rounded-[12px] border border-line bg-surface p-5 hover:border-mineral/60 transition-colors"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-[8px] border border-line bg-paper text-mineral">
                      <Icon className="h-4.5 w-4.5" aria-hidden="true" />
                    </span>
                    <span className="font-mono text-[10.5px] text-secondary">{card.badge}</span>
                  </div>
                  <h2 className="mt-4 text-[16px] font-semibold text-ink group-hover:text-mineral transition-colors leading-snug">
                    {card.title}
                  </h2>
                  <p className="mt-2 text-[13px] leading-relaxed text-secondary">
                    {card.description}
                  </p>
                </div>

                <div className="mt-5 inline-flex items-center gap-1 text-[12.5px] font-semibold text-mineral">
                  <span>{card.cta}</span>
                  <ArrowUpRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" aria-hidden="true" />
                </div>
              </NextLink>
            )
          })}
        </section>

        {/* Embeddable Stock Card Widget Generator */}
        <EmbedWidgetGenerator siteUrl={SITE_URL} />

        {/* MCP Server Agentic Distribution Banner */}
        <section
          aria-labelledby="mcp-banner-heading"
          className="rounded-[12px] border border-line bg-surface p-5 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between"
        >
          <div className="space-y-1.5 max-w-2xl">
            <div className="inline-flex items-center gap-1.5 text-[12px] font-medium text-teal">
              <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Dành cho Claude Desktop · Cursor · VS Code · AI Agents</span>
            </div>
            <h2 id="mcp-banner-heading" className="text-[16px] font-semibold text-ink">
              Kết nối dữ liệu 400+ mã HOSE trực tiếp vào AI của bạn qua MCP Server
            </h2>
            <p className="text-[13px] leading-relaxed text-secondary">
              Cài gói mã nguồn mở miễn phí <code className="font-mono text-ink">@aiinvest/vn-stock-mcp</code> để AI tra cứu P/E, BCTC, 7-Factor Quant Score và danh mục 12 AI Agents theo thời gian thực mà không cần API key.
            </p>
          </div>
          <div className="shrink-0 rounded-[8px] border border-line bg-paper px-3.5 py-2.5 font-mono text-[12px] text-ink flex items-center gap-2">
            <Terminal className="h-3.5 w-3.5 text-mineral shrink-0" aria-hidden="true" />
            <span>npx -y @aiinvest/vn-stock-mcp</span>
          </div>
        </section>
      </div>
    </div>
  )
}
