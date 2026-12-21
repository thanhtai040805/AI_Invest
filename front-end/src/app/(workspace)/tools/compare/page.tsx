import type { Metadata } from "next"
import { SITE_NAME, SITE_URL } from "@/lib/seo/site"
import { CompareHubView } from "../../compare/_components/CompareHubView"

export const dynamic = "force-dynamic"

const CANONICAL = `${SITE_URL}/tools/compare`

export const metadata: Metadata = {
  title: "So sánh 2 Cổ phiếu HOSE Song song — P/E · P/B · ROE · 7-Factor & Hiệu suất 1 Năm",
  description:
    "So sánh trực diện bất kỳ hai cổ phiếu nào trên sàn HOSE: định giá P/E, P/B, ROE, vốn hóa, BCTC, điểm 7-Factor và biểu đồ hiệu suất tương đối 1 năm cập nhật theo phiên trên AIInvest Việt Nam.",
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: `So sánh 2 Cổ phiếu HOSE Song song | ${SITE_NAME} Việt Nam`,
    description:
      "Đặt song song 2 cổ phiếu cùng ngành trên sàn HOSE (Ngân hàng, Công nghệ, Thép, Chứng khoán, Bất động sản) trên toàn bộ chỉ số BCTC và hiệu suất lịch sử.",
    url: CANONICAL,
    siteName: `${SITE_NAME} Việt Nam`,
    locale: "vi_VN",
    type: "website",
  },
}

export default function ToolsCompareHubPage() {
  return <CompareHubView />
}
