import type { Metadata } from "next"
import type { ReactNode } from "react"
import { SITE_NAME, SITE_URL } from "@/lib/seo/site"

const CANONICAL = `${SITE_URL}/arena`

export const metadata: Metadata = {
  title: "Đấu trường 1 Tỷ — So kè hiệu suất cùng Quỹ mẫu 12 AI Agents",
  description:
    "Bảng xếp hạng thực chiến chứng khoán HOSE với vốn giả lập 1 tỷ ₫. Theo dõi NAV, tỷ suất sinh lời, Max Drawdown và so kè trực tiếp với Quỹ mẫu 12 AI Agents công khai.",
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: `Đấu trường 1 Tỷ vs 12 AI Agents | ${SITE_NAME}`,
    description:
      "So kè danh mục thực chiến 1 tỷ ₫ theo giá HOSE thật với Quỹ mẫu 12 AI Agents công khai minh bạch.",
    url: CANONICAL,
    siteName: SITE_NAME,
    locale: "vi_VN",
    type: "website",
  },
}

export default function ArenaLayout({ children }: { children: ReactNode }) {
  return children
}
