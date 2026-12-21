import type { Metadata } from "next"
import type { ReactNode } from "react"
import { serializeJsonLd, SITE_NAME, SITE_URL } from "@/lib/seo/site"

const CANONICAL = `${SITE_URL}/replay`

export const metadata: Metadata = {
  title: "Phòng tập Nến HOSE Miễn phí — Luyện đọc biểu đồ nến & luật T+2.5",
  description:
    "Luyện đọc nến chứng khoán Việt Nam miễn phí (Bar Replay) trên dữ liệu lịch sử sàn HOSE ẩn mã cổ phiếu, áp dụng luật T+2.5, chấm hạng S/A/B/C/D và đối chiếu Mua & Giữ trên AIInvest Việt Nam.",
  alternates: { canonical: CANONICAL },
  openGraph: {
    title: `Phòng tập Nến HOSE Miễn phí (Bar Replay) | ${SITE_NAME}`,
    description:
      "Thực hành đọc nến ẩn mã trên dữ liệu lịch sử sàn HOSE với vốn giả lập 1 tỷ ₫, luật T+2.5 và bảng xếp hạng công khai.",
    url: CANONICAL,
    siteName: SITE_NAME,
    locale: "vi_VN",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: `Phòng tập Nến HOSE Miễn phí | ${SITE_NAME}`,
    description:
      "Luyện đọc biểu đồ nến chứng khoán Việt Nam miễn phí theo từng phiên lịch sử HOSE ẩn mã, chấm điểm Alpha & Max Drawdown.",
  },
}

const REPLAY_JSON_LD = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "AIInvest Việt Nam", item: SITE_URL },
        { "@type": "ListItem", position: 2, name: "Phòng tập Nến HOSE", item: CANONICAL },
      ],
    },
    {
      "@type": "SoftwareApplication",
      name: "Phòng tập Nến HOSE Miễn phí — AIInvest Việt Nam",
      applicationCategory: "FinanceApplication",
      operatingSystem: "Web",
      url: CANONICAL,
      inLanguage: "vi-VN",
      isAccessibleForFree: true,
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "VND",
      },
      publisher: {
        "@type": "Organization",
        "@id": `${SITE_URL}/#organization`,
        name: "AIInvest Việt Nam",
        url: SITE_URL,
      },
      description:
        "Công cụ Bar Replay luyện đọc biểu đồ nến lịch sử sàn HOSE miễn phí, ẩn tên cổ phiếu chống thiên kiến nhìn trước tương lai, mô phỏng khớp lệnh T+2.5 và chấm điểm S/A/B/C/D.",
    },
    {
      "@type": "FAQPage",
      mainEntity: [
        {
          "@type": "Question",
          name: "Phòng tập Nến HOSE trên AIInvest Việt Nam có miễn phí không?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Có. Tài khoản miễn phí trên AIInvest Việt Nam được thực hành 3 ván luyện đọc nến ẩn mã (40 phiên lịch sử HOSE/ván) mỗi ngày hoàn toàn miễn phí, không cần trả phí Bar Replay hàng tháng.",
          },
        },
        {
          "@type": "Question",
          name: "Phòng tập Nến có áp dụng luật T+2.5 và phí giao dịch thật của HOSE không?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Có. Mọi lệnh mua bán trong Phòng tập Nến đều được máy chủ đối soát từng bước theo bội số lô 100 cổ phiếu, phí giao dịch 0,15% và quy tắc cổ phiếu về tài khoản sau 2 phiên (T+2.5) mới được bán.",
          },
        },
        {
          "@type": "Question",
          name: "Cách tính điểm hạng S/A/B/C/D và điều kiện lên Top điểm cao là gì?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Điểm hạng dựa trên tỷ suất lợi nhuận ròng, Alpha vượt trội so với chiến lược Mua & Giữ cùng giai đoạn và mức sụt giảm tối đa (Max Drawdown). Để ghi danh Top điểm cao, ván tập cần hoàn thành 100% số phiên với tối thiểu 2 lệnh khớp.",
          },
        },
      ],
    },
  ],
}

export default function ReplayLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(REPLAY_JSON_LD) }}
      />
      {children}
    </>
  )
}
