export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL || "https://aiinvest.cloud"
).replace(/\/+$/, "")

export const SITE_NAME = "AIInvest"
export const SITE_BRAND_VI = "AIInvest — Trí tuệ đầu tư Việt Nam"

export const CONTENT_SIGNAL_HEADER = "search=yes, ai-input=yes, ai-train=no"

export const INDEXABLE_ROBOTS = {
  index: true,
  follow: true,
  googleBot: {
    index: true,
    follow: true,
    "max-image-preview": "large" as const,
    "max-snippet": -1,
    "max-video-preview": -1,
  },
}

export const INDEXNOW_KEY = (
  process.env.INDEXNOW_KEY || "aiinvest-hose-indexnow-2026"
).trim()

export function getInternalApiBase(): string {
  const internal = process.env.INTERNAL_API_URL?.trim()
  if (internal) {
    const clean = internal.replace(/\/+$/, "")
    return clean.endsWith("/api/v1") ? clean : `${clean}/api/v1`
  }
  const proxyTarget = process.env.API_PROXY_TARGET?.trim()
  if (proxyTarget) {
    const clean = proxyTarget.replace(/\/+$/, "")
    return clean.endsWith("/api/v1") ? clean : `${clean}/api/v1`
  }
  const publicApi = process.env.NEXT_PUBLIC_API_URL?.trim()
  if (publicApi && /^https?:\/\//i.test(publicApi)) {
    return publicApi.replace(/\/+$/, "")
  }
  return "http://127.0.0.1:3001/api/v1"
}

export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c")
}

/**
 * Root Entity Disambiguation JSON-LD graph.
 * Explicitly identifies AIInvest as a Vietnam HOSE financial intelligence platform
 * at aiinvest.cloud to prevent entity collision with US-based AInvest (ainvest.com).
 */
export function buildRootEntityJsonLd() {
  const extraSameAs = (process.env.NEXT_PUBLIC_SAME_AS_URLS || "")
    .split(",")
    .map((u) => u.trim())
    .filter((u) => /^https?:\/\//i.test(u))
  const sameAs = Array.from(
    new Set(["https://github.com/thanhtai040805/AI_Invest", ...extraSameAs]),
  )

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${SITE_URL}/#organization`,
        name: "AIInvest Việt Nam",
        alternateName: ["AIInvest", "AIInvest HOSE", "AIInvest VN", "aiinvest.cloud"],
        url: SITE_URL,
        logo: {
          "@type": "ImageObject",
          url: `${SITE_URL}/opengraph-image`,
          width: 1200,
          height: 630,
        },
        description:
          "AIInvest Việt Nam (aiinvest.cloud) là nền tảng trí tuệ đầu tư và định lượng cho thị trường chứng khoán Việt Nam (sàn HOSE), cung cấp hồ sơ BCTC, chấm điểm 7-Factor, công cụ định giá Justified P/B – Magic Formula – Graham, Phòng tập Nến và Quỹ mẫu 12 AI Agents công khai.",
        disambiguatingDescription:
          "Nền tảng phân tích chứng khoán Việt Nam (sàn HOSE, đơn vị VND) tại aiinvest.cloud; độc lập và không liên quan đến AInvest (ainvest.com) tại Hoa Kỳ.",
        areaServed: {
          "@type": "Country",
          name: "Vietnam",
        },
        knowsLanguage: ["vi-VN", "en"],
        sameAs,
      },
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        url: SITE_URL,
        name: SITE_BRAND_VI,
        inLanguage: "vi-VN",
        publisher: { "@id": `${SITE_URL}/#organization` },
        potentialAction: {
          "@type": "SearchAction",
          target: {
            "@type": "EntryPoint",
            urlTemplate: `${SITE_URL}/stock/{search_term_string}`,
          },
          "query-input": "required name=search_term_string",
        },
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE_URL}/#app`,
        name: "AIInvest Việt Nam — Nền tảng Định giá, Phân tích BCTC & Định lượng HOSE",
        applicationCategory: "FinanceApplication",
        operatingSystem: "Web",
        inLanguage: "vi-VN",
        url: SITE_URL,
        publisher: { "@id": `${SITE_URL}/#organization` },
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "VND",
          description:
            "Gói FREE miễn phí gồm 750.000 token AI phân tích BCTC mỗi tháng, hồ sơ 400+ mã HOSE, bộ công cụ định giá Justified P/B – Magic Formula – DCA, Phòng tập Nến và Đấu trường thực tập 1 tỷ ₫ cùng 12 AI Agents.",
        },
        featureList: [
          "Hồ sơ tài chính & định lượng 7-Factor cho toàn bộ cổ phiếu HOSE đạt chuẩn dữ liệu",
          "Máy tính định giá Justified P/B Ngân hàng, P/E – P/B mục tiêu, Benjamin Graham & Ma trận độ nhạy 5×5",
          "Quét cơ hội định giá Chiết khấu Ngành & Magic Formula (Joel Greenblatt) toàn sàn HOSE",
          "Mô phỏng đầu tư 1 lần (Lump-Sum) & Tích sản định kỳ (DCA) đối chiếu gửi tiết kiệm & VN-Index",
          "So sánh trực diện 2 cổ phiếu HOSE song song trên BCTC, định giá và hiệu suất 1 năm",
          "Phòng tập Nến HOSE miễn phí & Đấu trường 1 tỷ ₫ so kè cùng Quỹ mẫu 12 AI Agents",
        ],
      },
    ],
  }
}
