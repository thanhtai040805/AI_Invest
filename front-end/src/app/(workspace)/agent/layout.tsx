import type { Metadata } from "next"
import type { ReactNode } from "react"
import { SITE_NAME, SITE_URL } from "@/lib/seo/site"

const CANONICAL = `${SITE_URL}/agent`

export const metadata: Metadata = {
  title: "AI War Room — Quỹ mẫu 12 AI Agents & Phán quyết phiên HOSE",
  description:
    "Theo dõi công khai danh mục, NAV, tranh biện đa tác tử, quản trị rủi ro và lịch sử khớp lệnh thực chiến của Quỹ mẫu 12 AI Agents trên sàn HOSE.",
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: `AI War Room — Quỹ mẫu 12 AI Agents | ${SITE_NAME}`,
    description:
      "Minh bạch từng lệnh giao dịch và luận điểm đầu tư của hệ thống 12 AI Agents trên thị trường chứng khoán Việt Nam.",
    url: CANONICAL,
    siteName: SITE_NAME,
    locale: "vi_VN",
    type: "website",
  },
}

export default function AgentLayout({ children }: { children: ReactNode }) {
  return children
}
