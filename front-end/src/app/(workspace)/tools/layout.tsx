import type { Metadata } from "next"
import type { ReactNode } from "react"
import { SITE_NAME, SITE_URL } from "@/lib/seo/site"

const CANONICAL = `${SITE_URL}/tools`

export const metadata: Metadata = {
  title: "Công cụ Định giá, Backtest 1 Tỷ & Widget Cổ phiếu HOSE Miễn phí",
  description:
    "Bộ công cụ tài chính miễn phí không cần đăng nhập cho chứng khoán Việt Nam (HOSE): Máy tính định giá P/E – P/B – Graham, So sánh đầu tư 1 tỷ vs 12 AI Agents, Bảng xếp hạng ROE & Widget nhúng blog.",
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: `Công cụ Tài chính HOSE Miễn phí | ${SITE_NAME}`,
    description:
      "Tính nhanh giá trị hợp lý cổ phiếu HOSE, mô phỏng đầu tư 1 tỷ ₫ và nhúng thẻ giá HOSE miễn phí.",
    url: CANONICAL,
    siteName: SITE_NAME,
    locale: "vi_VN",
    type: "website",
  },
}

export default function ToolsLayout({ children }: { children: ReactNode }) {
  return children
}
