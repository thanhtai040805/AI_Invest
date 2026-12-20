import type { Metadata } from "next"
import type { ReactNode } from "react"
import { SITE_NAME, SITE_URL } from "@/lib/seo/site"

const CANONICAL = `${SITE_URL}/community`

export const metadata: Metadata = {
  title: "Cộng đồng Đầu tư Chứng khoán Việt Nam & Tin tức Thị trường HOSE",
  description:
    "Thảo luận cổ phiếu HOSE gắn vị thế xác thực từ Đấu trường 1 Tỷ, cập nhật tin tức doanh nghiệp và nhận định thị trường mới nhất trên AIInvest.",
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: `Cộng đồng Đầu tư HOSE | ${SITE_NAME}`,
    description:
      "Góc nhìn nhà đầu tư có vị thế xác thực và dòng tin doanh nghiệp niêm yết Việt Nam.",
    url: CANONICAL,
    siteName: SITE_NAME,
    locale: "vi_VN",
    type: "website",
  },
}

export default function CommunityLayout({ children }: { children: ReactNode }) {
  return children
}
