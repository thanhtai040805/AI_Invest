import type { Metadata } from "next"
import type { ReactNode } from "react"
import { SITE_NAME, SITE_URL } from "@/lib/seo/site"

const CANONICAL = `${SITE_URL}/sectors`

export const metadata: Metadata = {
  title: "Dòng tiền Nhóm ngành HOSE — Sức mạnh tương đối & Bản đồ dẫn dắt",
  description:
    "Theo dõi luân chuyển dòng tiền và sức mạnh tương đối (RS) giữa các nhóm ngành Ngân hàng, Chứng khoán, Bất động sản, Thép, Công nghệ, Bán lẻ trên HOSE.",
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: `Dòng tiền Nhóm ngành HOSE | ${SITE_NAME}`,
    description:
      "Bản đồ luân chuyển dòng tiền và sức mạnh tương đối nhóm ngành chứng khoán Việt Nam.",
    url: CANONICAL,
    siteName: SITE_NAME,
    locale: "vi_VN",
    type: "website",
  },
}

export default function SectorsLayout({ children }: { children: ReactNode }) {
  return children
}
