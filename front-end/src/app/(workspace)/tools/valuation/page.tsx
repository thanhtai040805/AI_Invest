import type { Metadata } from "next"
import NextLink from "next/link"
import { ChevronRight, ShieldCheck } from "lucide-react"
import { fetchStockUniverse, isIndexableStock, normalizeSymbol } from "@/lib/seo/stock-data"
import { SITE_NAME, SITE_URL } from "@/lib/seo/site"
import { ValuationCalculatorClient } from "./_components/ValuationCalculatorClient"

export const revalidate = 900

const CANONICAL = `${SITE_URL}/tools/valuation`

export const metadata: Metadata = {
  title: "Máy tính Định giá Cổ phiếu HOSE (P/E · P/B · Công thức Graham)",
  description:
    "Tính nhanh giá trị hợp lý và biên an toàn cho hơn 400 cổ phiếu HOSE dựa trên P/E mục tiêu, P/B trung vị ngành và chỉ số Benjamin Graham từ số liệu thật trên AIInvest.",
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: `Máy tính Định giá Cổ phiếu HOSE | ${SITE_NAME}`,
    description:
      "Công cụ định giá cổ phiếu Việt Nam miễn phí: tự động nạp P/E, P/B, ROE thật và tính ngay biên an toàn.",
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
  const initialSymbol = sp.symbol ? normalizeSymbol(sp.symbol) : "FPT"
  const universe = await fetchStockUniverse()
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
            <span className="font-medium text-ink">Máy tính Định giá</span>
          </nav>
          <h1 className="mt-2 text-[22px] sm:text-[26px] font-semibold tracking-tight text-ink">
            Máy tính Định giá Cổ phiếu HOSE &amp; Biên an toàn
          </h1>
          <p className="mt-1 text-[13px] text-secondary">
            Tự động nạp P/E, P/B, ROE thật từ HOSE để so sánh với trung vị ngành và công thức Benjamin Graham trong 1 giây.
          </p>
        </div>
      </header>

      <div className="mx-auto max-w-[1320px] px-4 py-6 sm:px-6 lg:px-8 space-y-6">
        <ValuationCalculatorClient stocks={stocks} initialSymbol={initialSymbol} />

        <footer className="rounded-[10px] border border-line bg-paper/80 px-4 py-3 text-[12px] text-secondary flex items-start gap-2">
          <ShieldCheck className="h-4 w-4 shrink-0 text-mineral mt-0.5" aria-hidden="true" />
          <p>
            Giá trị quy đổi chỉ mang tính tham chiếu định lượng theo giả định P/E, P/B bạn chọn — không thay thế phân tích chất lượng dòng tiền, triển vọng ngành hay khuyến nghị đầu tư.
          </p>
        </footer>
      </div>
    </article>
  )
}
