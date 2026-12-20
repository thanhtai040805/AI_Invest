export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL || "https://aiinvest.cloud"
).replace(/\/+$/, "")

export const SITE_NAME = "AIInvest"
export const SITE_BRAND_VI = "AIInvest — Trí tuệ đầu tư Việt Nam"

export const CONTENT_SIGNAL_HEADER = "search=yes, ai-input=yes, ai-train=no"

export const INDEXNOW_KEY = (
  process.env.INDEXNOW_KEY || "a11nve5t2026h0se1ndexn0wkey9c4e"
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
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${SITE_URL}/#organization`,
        name: "AIInvest",
        alternateName: ["AIInvest Việt Nam", "AIInvest HOSE", "aiinvest.cloud"],
        url: SITE_URL,
        logo: {
          "@type": "ImageObject",
          url: `${SITE_URL}/opengraph-image`,
          width: 1200,
          height: 630,
        },
        description:
          "Nền tảng trí tuệ đầu tư và nghiên cứu doanh nghiệp niêm yết Việt Nam (HOSE) dựa trên báo cáo tài chính công bố, mô hình định lượng 7-Factor và hệ thống 12 AI Agents.",
        areaServed: {
          "@type": "Country",
          name: "Vietnam",
        },
        knowsLanguage: ["vi-VN", "en"],
        sameAs: ["https://github.com/thanhtai040805/AI_Invest"],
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
        name: "AIInvest — Nền tảng Phân tích BCTC & Định lượng HOSE",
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
            "Gói FREE miễn phí gồm 750.000 token AI phân tích BCTC mỗi tháng, hồ sơ 400+ mã HOSE và Đấu trường thực tập 1 tỷ ₫ cùng 12 AI Agents.",
        },
        featureList: [
          "Hồ sơ tài chính & định lượng 7-Factor cho hơn 400 cổ phiếu HOSE",
          "AI Research hỏi đáp trực tiếp trên Báo cáo tài chính có trích dẫn nguồn",
          "Quỹ mẫu 12 AI Agents công khai minh bạch NAV và lịch sử giao dịch",
          "Đấu trường thực tập 1 tỷ ₫ so kè hiệu suất trực tiếp với 12 AI Agents",
          "Bộ lọc cổ phiếu HOSE & bản đồ dòng tiền nhóm ngành",
        ],
      },
    ],
  }
}
