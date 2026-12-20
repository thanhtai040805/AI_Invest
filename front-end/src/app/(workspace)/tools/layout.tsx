import type { Metadata } from "next"
import type { ReactNode } from "react"
import { SITE_NAME, SITE_URL } from "@/lib/seo/site"

const CANONICAL = `${SITE_URL}/tools`

export const metadata: Metadata = {
  title: "Công cụ Định giá, Mô phỏng 1 Tỷ & Quét Cơ hội HOSE Miễn phí",
  description:
    "Bộ công cụ định giá chứng khoán Việt Nam (HOSE) miễn phí không cần đăng nhập: Định giá P/E · Justified P/B Ngân hàng · Graham, Mô phỏng 1 Tỷ & Tích sản DCA, Quét Cơ hội Chiết khấu Ngành & Magic Formula.",
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: `Công cụ Định giá Cổ phiếu HOSE | ${SITE_NAME}`,
    description:
      "Tính giá trị hợp lý cổ phiếu HOSE, mô phỏng đầu tư 1 tỷ ₫ & tích sản DCA và quét cơ hội định giá theo trung vị ngành.",
    url: CANONICAL,
    siteName: SITE_NAME,
    locale: "vi_VN",
    type: "website",
  },
}

export default function ToolsLayout({ children }: { children: ReactNode }) {
  return children
}
