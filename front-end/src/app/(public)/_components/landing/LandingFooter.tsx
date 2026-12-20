"use client"

import { ArrowUpRight } from "lucide-react"
import { BrandMark } from "./LandingHeader"

interface LandingFooterProps {
  onNavigate: (to: string) => void
}

const EXPLORE_LINKS = [
  { label: "Bộ lọc cổ phiếu HOSE", href: "/discovery" },
  { label: "Công cụ Định giá & Backtest", href: "/tools" },
  { label: "Đấu trường 12 AI Agents", href: "/arena" },
  { label: "AI War Room (Quỹ mẫu)", href: "/agent" },
  { label: "Dòng tiền nhóm ngành", href: "/sectors" },
  { label: "Cộng đồng đầu tư", href: "/community" },
]

const FEATURED_HOSE_TICKERS = [
  { symbol: "FPT", label: "Cổ phiếu FPT" },
  { symbol: "HPG", label: "Cổ phiếu HPG" },
  { symbol: "VCB", label: "Cổ phiếu VCB" },
  { symbol: "MBB", label: "Cổ phiếu MBB" },
  { symbol: "SSI", label: "Cổ phiếu SSI" },
  { symbol: "MWG", label: "Cổ phiếu MWG" },
] as const

export function LandingFooter({ onNavigate }: LandingFooterProps) {
  return (
    <footer
      id="footer"
      className="landing-cv-section relative scroll-mt-[84px] overflow-hidden border-t border-white/10 bg-black pt-16 lg:pt-24"
    >
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/25 to-transparent" />
      <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-0 h-[280px] w-[860px] -translate-x-1/2 bg-[radial-gradient(closest-side,rgba(56,189,248,0.16),rgba(52,211,153,0.06)_52%,transparent_100%)]" />
      <div className="relative z-10 mx-auto max-w-[1280px] px-5 sm:px-8 lg:px-10">
        <div className="beam-border-shell beam-border-shell-block mb-16 rounded-[24px] lg:mb-24">
        <div className="relative overflow-hidden rounded-[22.5px] border border-white/[0.08] bg-[#070a10] px-6 py-12 sm:px-10 sm:py-16 lg:flex lg:items-end lg:justify-between lg:gap-12">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_100%_at_0%_100%,rgba(255,107,44,0.16),transparent_60%),radial-gradient(55%_100%_at_100%_0%,rgba(56,189,248,0.18),transparent_60%)]" />
          <div className="relative max-w-[660px]">
            <h2 className="text-[clamp(30px,3.8vw,48px)] font-semibold leading-[1.18] tracking-[-0.035em] text-white">
              Bắt đầu từ doanh nghiệp<br className="hidden sm:block" /> bạn muốn hiểu.
            </h2>
            <p className="mt-5 max-w-[49ch] text-[15px] leading-[1.75] text-[#a9b9c9] sm:text-base">
              Đặt câu hỏi, đọc bằng chứng và xem xét rủi ro trước khi đi đến quyết định của riêng bạn.
            </p>
          </div>
          <div className="relative mt-8 flex flex-wrap items-center gap-4 lg:mt-0 lg:shrink-0 lg:pb-1">
            <button
              type="button"
              onClick={() => onNavigate("/signup")}
              className="lm-btn lm-btn-solid h-12 px-6 text-[14px]"
            >
              <span>Tạo tài khoản</span>
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </button>
            <a href="#ai-showcase" className="inline-flex min-h-12 items-center gap-2 px-2 text-[14px] text-[#b4c4d4] underline-offset-4 hover:text-white hover:underline">
              Xem phân tích mẫu
            </a>
          </div>
        </div>
        </div>

        <div className="grid grid-cols-2 gap-x-6 gap-y-10 border-t border-white/10 pt-10 lg:grid-cols-[2fr_1fr_1fr_1fr] lg:gap-12">
          <div className="col-span-2 lg:col-span-1">
            <BrandMark onClick={() => onNavigate("/")} />
            <p className="mt-4 max-w-[35ch] text-[14px] leading-[1.75] text-[#99aabc]">
              Không gian nghiên cứu doanh nghiệp niêm yết Việt Nam, từ báo cáo tài chính đến luận điểm đầu tư.
            </p>
            <div className="mt-5 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 font-mono text-[11.5px] text-[#cfdbe6]">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[#34d399]" />
              12 tác tử · 4 tầng xử lý
            </div>
          </div>
          <nav aria-label="Khám phá nền tảng">
            <h3 className="text-[14px] font-semibold text-[#e4edf6]">Khám phá</h3>
            <ul className="mt-3 space-y-1 text-[13px] text-[#a9b9c9] sm:text-[14px]">
              {EXPLORE_LINKS.map((item) => (
                <li key={item.href}>
                  <a href={item.href} className="inline-flex min-h-9 items-center py-1 transition-colors hover:text-white">
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <nav aria-label="Hồ sơ cổ phiếu tiêu biểu HOSE">
            <h3 className="text-[14px] font-semibold text-[#e4edf6]">Hồ sơ HOSE</h3>
            <ul className="mt-3 space-y-1 text-[13px] text-[#a9b9c9] sm:text-[14px]">
              {FEATURED_HOSE_TICKERS.map((item) => (
                <li key={item.symbol}>
                  <a
                    href={`/stock/${item.symbol}`}
                    className="inline-flex min-h-9 items-center py-1 transition-colors hover:text-white"
                  >
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <nav aria-label="Tài khoản">
            <h3 className="text-[14px] font-semibold text-[#e4edf6]">Tài khoản</h3>
            <ul className="mt-3 space-y-1 text-[13px] text-[#a9b9c9] sm:text-[14px]">
              <li>
                <button type="button" onClick={() => onNavigate("/signup")} className="inline-flex min-h-9 items-center py-1 transition-colors hover:text-white">
                  Tạo tài khoản
                </button>
              </li>
              <li>
                <button type="button" onClick={() => onNavigate("/login")} className="inline-flex min-h-9 items-center py-1 transition-colors hover:text-white">
                  Đăng nhập
                </button>
              </li>
            </ul>
          </nav>
        </div>

        <div className="mt-12 flex flex-col items-start justify-between gap-4 border-t border-white/10 py-6 text-[12px] text-[#8fa2b5] sm:flex-row sm:items-center">
          <p className="shrink-0">© 2026 AIInvest</p>
          <p className="max-w-[68ch] leading-[1.7] sm:text-right">
            AIInvest hỗ trợ nghiên cứu từ dữ liệu công bố công khai. Nội dung phân tích không phải khuyến nghị mua bán chứng khoán.
          </p>
        </div>
      </div>

      <div aria-hidden="true" className="footer-monument-wrap relative mx-auto max-w-[1440px] overflow-hidden px-3 pt-2">
        <div className="footer-monument-wordmark text-center text-[clamp(64px,16.5vw,236px)]">AIINVEST</div>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black via-black/65 to-transparent" />
      </div>
    </footer>
  )
}
