import type { Metadata } from "next"
import { buildRootEntityJsonLd, serializeJsonLd, SITE_BRAND_VI, SITE_URL } from "@/lib/seo/site"
import { LandingClient } from "./_components/landing/LandingClient"

export const metadata: Metadata = {
  title: SITE_BRAND_VI,
  description:
    "Hiểu doanh nghiệp niêm yết Việt Nam (HOSE) bằng dữ liệu báo cáo tài chính công bố, mô hình định lượng 7-Factor, AI Research trích dẫn nguồn và Quỹ mẫu 12 AI Agents công khai.",
  alternates: {
    canonical: SITE_URL,
  },
}

export default function LandingPage() {
  const entityJsonLd = buildRootEntityJsonLd()
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(entityJsonLd) }}
      />
      <LandingClient />
    </>
  )
}
