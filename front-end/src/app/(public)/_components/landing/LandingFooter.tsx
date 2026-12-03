"use client"

import { ArrowUpRight, ShieldCheck } from "lucide-react"
import { BrandMark } from "./LandingHeader"

interface LandingFooterProps {
  onNavigate: (to: string) => void
}

export function LandingFooter({ onNavigate }: LandingFooterProps) {
  return (
    <footer
      id="footer"
      className="landing-cv-section relative scroll-mt-[84px] overflow-hidden bg-black pt-20 lg:pt-28"
    >
      {/* Subtle atmospheric top horizon glow (Kresna / Stark Minimal inspiration) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-white/25 to-transparent"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-0 h-[280px] w-[860px] -translate-x-1/2 bg-[radial-gradient(closest-side,rgba(56,189,248,0.16),rgba(52,211,153,0.06)_52%,transparent_100%)]"
      />

      <div className="relative z-10 mx-auto max-w-[1320px] px-5 sm:px-8 lg:px-10">
        {/* Pre-Footer Flagship CTA Band */}
        <div className="beam-border-shell beam-border-shell-block rounded-[24px]">
          <div className="relative overflow-hidden rounded-[22.5px] border border-white/[0.08] bg-[#070a10] px-6 py-14 sm:px-12 sm:py-16 lg:flex lg:items-center lg:justify-between lg:gap-12">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_100%_at_0%_100%,rgba(255,107,44,0.16),transparent_60%),radial-gradient(55%_100%_at_100%_0%,rgba(56,189,248,0.18),transparent_60%)]"
            />
            <div className="relative max-w-xl">
              <h2 className="text-[clamp(30px,3.8vw,50px)] font-semibold leading-[1.06] tracking-[-0.036em] text-white">
                Khoảng lặng lý tính giữa{" "}
                <em className="font-serif font-normal italic text-[#b8c9da]">tín hiệu</em> và{" "}
                <em className="font-serif font-normal italic text-[#b8c9da]">quyết định.</em>
              </h2>
              <p className="mt-4 max-w-[48ch] text-[15px] leading-[1.65] text-[#9eb0c2]">
                Trải nghiệm AI phân tích doanh nghiệp, máy quét BCTC và hội đồng 12 tác tử kiểm
                định rủi ro T+2.5 ngay trên không gian làm việc AIInvest.
              </p>
            </div>

            <div className="relative mt-8 flex flex-wrap items-center gap-3 lg:mt-0 lg:shrink-0">
              <button
                type="button"
                onClick={() => onNavigate("/signup")}
                className="lm-btn lm-btn-solid h-12 px-6 text-[14px]"
              >
                <span>Tạo tài khoản miễn phí</span>
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate("/login")}
                className="lm-btn lm-btn-ghost h-12 px-6 text-[14px]"
              >
                Đăng nhập
              </button>
            </div>
          </div>
        </div>

        {/* Multi-Column Architectural SaaS Sitemap */}
        <div className="mt-16 grid grid-cols-1 gap-10 border-t border-white/[0.08] pt-14 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
          {/* Col 1: Brand & System Status */}
          <div>
            <BrandMark onClick={() => onNavigate("/")} />
            <p className="mt-4 max-w-[34ch] text-[13.5px] leading-[1.68] text-[#8d9eae]">
              Nền tảng trí tuệ đầu tư chứng khoán Việt Nam dựa trên bằng chứng thực tế, hội đồng
              phản biện định lượng và kỷ luật quản trị rủi ro sàn HOSE.
            </p>
            <div className="mt-5 inline-flex items-center gap-2 rounded-full border border-white/[0.1] bg-white/[0.03] px-3 py-1.5 font-mono text-[11.5px] text-[#cfdbe6]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#34d399] animate-pulse" />
              <span>HOSE · 12 Tác tử trực tuyến</span>
            </div>
          </div>

          {/* Col 2: Nền tảng */}
          <div>
            <div className="font-mono text-[11.5px] font-medium uppercase tracking-[0.1em] text-[#7c8b9a]">
              Nền tảng
            </div>
            <ul className="mt-4 space-y-2.5 text-[13.5px] text-[#a2b0be]">
              <li>
                <a href="#ai-showcase" className="transition-colors hover:text-white">
                  AI phân tích doanh nghiệp
                </a>
              </li>
              <li>
                <a href="#scanner" className="transition-colors hover:text-white">
                  Máy quét bằng chứng BCTC
                </a>
              </li>
              <li>
                <a href="#agents" className="transition-colors hover:text-white">
                  Kiến trúc 12 Tác tử
                </a>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate("/signup")}
                  className="transition-colors hover:text-white"
                >
                  AI War Room
                </button>
              </li>
            </ul>
          </div>

          {/* Col 3: Công nghệ định lượng */}
          <div>
            <div className="font-mono text-[11.5px] font-medium uppercase tracking-[0.1em] text-[#7c8b9a]">
              Định lượng
            </div>
            <ul className="mt-4 space-y-2.5 text-[13.5px] text-[#a2b0be]">
              <li>
                <a href="#agents" className="transition-colors hover:text-white">
                  Chấm điểm 6 nhân tố CSS
                </a>
              </li>
              <li>
                <a href="#agents" className="transition-colors hover:text-white">
                  Phản biện độc lập CTS
                </a>
              </li>
              <li>
                <a href="#scanner" className="transition-colors hover:text-white">
                  Kiểm định Beneish M-Score
                </a>
              </li>
              <li>
                <a href="#agents" className="transition-colors hover:text-white">
                  Cổng rủi ro T+2.5 &amp; SHA-256
                </a>
              </li>
            </ul>
          </div>

          {/* Col 4: Không gian làm việc */}
          <div>
            <div className="font-mono text-[11.5px] font-medium uppercase tracking-[0.1em] text-[#7c8b9a]">
              Truy cập
            </div>
            <ul className="mt-4 space-y-2.5 text-[13.5px] text-[#a2b0be]">
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate("/signup")}
                  className="transition-colors hover:text-white"
                >
                  Tạo tài khoản mới
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate("/login")}
                  className="transition-colors hover:text-white"
                >
                  Đăng nhập
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate("/research")}
                  className="transition-colors hover:text-white"
                >
                  Hồ sơ luận điểm
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate("/discovery")}
                  className="transition-colors hover:text-white"
                >
                  Lọc cổ phiếu HOSE
                </button>
              </li>
            </ul>
          </div>
        </div>

        {/* Legal & Compliance Strip */}
        <div className="mt-14 flex flex-col items-start justify-between gap-4 border-t border-white/[0.08] py-6 text-[12px] text-[#7c8b9a] sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#34d399]" aria-hidden="true" />
            <span>© 2026 AIInvest · Thị trường chứng khoán Việt Nam</span>
          </div>
          <p className="max-w-xl leading-relaxed sm:text-right">
            Công cụ hỗ trợ nghiên cứu định lượng dựa trên dữ liệu công bố công khai, không cấu
            thành khuyến nghị mua bán chứng khoán.
          </p>
        </div>
      </div>

      {/* Monumental Edge-to-Edge Watermark (Stark Minimal / Kresna / Driftbar pattern) */}
      <div
        aria-hidden="true"
        className="footer-monument-wrap relative mx-auto max-w-[1440px] overflow-hidden px-3 pt-2"
      >
        <div className="footer-monument-wordmark text-center text-[clamp(64px,16.5vw,236px)]">
          AIINVEST
        </div>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black via-black/65 to-transparent" />
      </div>
    </footer>
  )
}
