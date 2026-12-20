import type { Metadata } from "next"
import type { ReactNode } from "react"
import { SITE_NAME, SITE_URL } from "@/lib/seo/site"

const CANONICAL = `${SITE_URL}/research`

export const metadata: Metadata = {
  title: "Hồ sơ Luận điểm Đầu tư — Theo dõi hiệu quả khuyến nghị theo phiên",
  description:
    "Kho lưu trữ luận điểm nghiên cứu cổ phiếu HOSE có kiểm chứng hiệu suất theo thời gian thực và đối chiếu dữ liệu báo cáo tài chính.",
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: `Hồ sơ Luận điểm Đầu tư | ${SITE_NAME}`,
    description:
      "Đọc công khai các luận điểm phân tích doanh nghiệp HOSE kèm kiểm chứng kết quả qua từng phiên.",
    url: CANONICAL,
    siteName: SITE_NAME,
    locale: "vi_VN",
    type: "website",
  },
}

export default function ResearchLayout({ children }: { children: ReactNode }) {
  return children
}
