import type { Metadata } from "next"
import type { ReactNode } from "react"
import { SITE_NAME, SITE_URL } from "@/lib/seo/site"

const CANONICAL = `${SITE_URL}/discovery`

export const metadata: Metadata = {
  title: "Bộ lọc cổ phiếu HOSE — Sàng lọc P/E, P/B, ROE, VSA & Siêu cổ phiếu",
  description:
    "Sàng lọc miễn phí hơn 400 cổ phiếu niêm yết trên sàn HOSE theo P/E, P/B, ROE, RSI, đòn bẩy tài chính và tín hiệu dòng tiền VSA cập nhật hàng phiên.",
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: `Bộ lọc 400+ cổ phiếu HOSE | ${SITE_NAME}`,
    description:
      "Lọc nhanh cổ phiếu giá trị, tăng trưởng và tín hiệu VSA trên toàn bộ sàn HOSE không cần đăng nhập.",
    url: CANONICAL,
    siteName: SITE_NAME,
    locale: "vi_VN",
    type: "website",
  },
}

export default function DiscoveryLayout({ children }: { children: ReactNode }) {
  return children
}
