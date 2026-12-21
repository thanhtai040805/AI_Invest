import type { Metadata } from "next"
import { Be_Vietnam_Pro, JetBrains_Mono, Source_Serif_4 } from "next/font/google"
import { Providers } from "@/components/providers"
import { DEFAULT_THEME, THEME_INIT_SCRIPT } from "@/lib/theme-constants"
import { INDEXABLE_ROBOTS, SITE_BRAND_VI, SITE_NAME, SITE_URL } from "@/lib/seo/site"
import "./globals.css"

const sans = Be_Vietnam_Pro({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
  variable: "--font-sans-vn",
})
const mono = JetBrains_Mono({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
  variable: "--font-mono-vn",
})
const serif = Source_Serif_4({
  subsets: ["latin", "vietnamese"],
  style: ["normal", "italic"],
  display: "swap",
  preload: false,
  variable: "--font-source-serif",
})

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: SITE_BRAND_VI,
    template: `%s | ${SITE_NAME}`,
  },
  description:
    "Nền tảng trí tuệ đầu tư chứng khoán Việt Nam (HOSE): hồ sơ BCTC 400+ cổ phiếu, chấm điểm định lượng 7-Factor, AI Research trích dẫn nguồn và Quỹ mẫu 12 AI Agents công khai.",
  applicationName: SITE_NAME,
  keywords: [
    "AIInvest",
    "chứng khoán Việt Nam",
    "HOSE",
    "phân tích báo cáo tài chính AI",
    "định giá cổ phiếu",
    "7-Factor Quant",
    "12 AI Agents",
    "đấu trường chứng khoán 1 tỷ",
  ],
  openGraph: {
    type: "website",
    locale: "vi_VN",
    url: SITE_URL,
    siteName: SITE_NAME,
    title: SITE_BRAND_VI,
    description:
      "Hồ sơ tài chính 400+ cổ phiếu HOSE, chấm điểm 7-Factor, AI Research trích dẫn BCTC và Quỹ mẫu 12 AI Agents minh bạch.",
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_BRAND_VI,
    description:
      "Nghiên cứu doanh nghiệp niêm yết Việt Nam (HOSE) dựa trên báo cáo tài chính công bố và mô hình định lượng 7-Factor.",
  },
  alternates: {
    canonical: SITE_URL,
  },
  robots: INDEXABLE_ROBOTS,
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="vi"
      data-theme={DEFAULT_THEME}
      suppressHydrationWarning
      className={`${sans.variable} ${mono.variable} ${serif.variable}`}
    >
      <head>
        <meta name="color-scheme" content="dark light" />
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  )
}
