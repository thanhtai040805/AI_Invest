import type { Metadata } from "next"
import NextLink from "next/link"
import { ChevronRight, ShieldCheck } from "lucide-react"
import {
  fetchAgentPortfolioBenchmark,
  fetchStockUniverse,
  isIndexableStock,
  normalizeSymbol,
} from "@/lib/seo/stock-data"
import { SITE_NAME, SITE_URL } from "@/lib/seo/site"
import { BacktestCompareClient } from "./_components/BacktestCompareClient"

export const revalidate = 900

const CANONICAL = `${SITE_URL}/tools/backtest-compare`

export const metadata: Metadata = {
  title: "Mô phỏng Đầu tư 1 Tỷ ₫ vào Cổ phiếu HOSE vs Quỹ 12 AI Agents",
  description:
    "Kiểm chứng hiệu suất thực tế nếu đầu tư 1 tỷ ₫ vào FPT, HPG, VCB, PTB hay bất kỳ mã HOSE nào trong 3 tháng – 1 năm và đối chiếu rủi ro với Quỹ mẫu 12 AI Agents.",
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: `Nếu bạn đầu tư 1 tỷ vào cổ phiếu HOSE? | ${SITE_NAME}`,
    description:
      "Công cụ mô phỏng lịch sử lợi nhuận, Max Drawdown cổ phiếu HOSE và so kè cùng Quỹ mẫu 12 AI Agents.",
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
    <article className="min-h-[calc(100dvh-48px)] bg-paper">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto max-w-[1320px] px-4 py-5 sm:px-6 lg:px-8">
          <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[12px] text-secondary">
            <NextLink href="/tools" className="hover:text-ink transition-colors">
              Công cụ HOSE
            </NextLink>
            <ChevronRight className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
            <span className="font-medium text-ink">Mô phỏng Đầu tư 1 Tỷ</span>
          </nav>
          <h1 className="mt-2 text-[22px] sm:text-[26px] font-semibold tracking-tight text-ink">
            Nếu bạn đầu tư 1 tỷ vào cổ phiếu HOSE?
          </h1>
          <p className="mt-1 text-[13px] text-secondary">
            Đo lường lợi nhuận thực tế, mức sụt giảm tối đa (Max Drawdown) từ dữ liệu giá lịch sử HOSE và đối chiếu cùng Quỹ mẫu 12 AI Agents.
          </p>
        </div>
      </header>

      <div className="mx-auto max-w-[1320px] px-4 py-6 sm:px-6 lg:px-8 space-y-6">
        <BacktestCompareClient
          stocks={stocks}
          initialSymbol={initialSymbol}
          initialPeriod={initialPeriod}
          aiFund={aiFund}
        />

        <footer className="rounded-[10px] border border-line bg-paper/80 px-4 py-3 text-[12px] text-secondary flex items-start gap-2">
          <ShieldCheck className="h-4 w-4 shrink-0 text-mineral mt-0.5" aria-hidden="true" />
          <p>
            Mô phỏng dựa trên chuỗi giá đóng cửa lịch sử (chưa tính phí giao dịch, thuế bán 0,1% hoặc cổ tức tái đầu tư). Hiệu suất quá khứ không bảo đảm kết quả tương lai.
          </p>
        </footer>
      </div>
    </article>
  )
}
