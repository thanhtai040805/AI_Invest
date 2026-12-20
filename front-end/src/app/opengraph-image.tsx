import { ImageResponse } from "next/og"
import { loadVietnameseOgFonts } from "@/lib/seo/og-fonts"

export const runtime = "nodejs"
export const size = { width: 1200, height: 630 }
export const contentType = "image/png"
export const alt = "AIInvest — Trí tuệ đầu tư Việt Nam | Phân tích BCTC & 12 AI Agents trên HOSE"

export default async function RootOpenGraphImage() {
  const fonts = await loadVietnameseOgFonts()

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "56px 64px",
          background:
            "radial-gradient(circle at 88% 14%, rgba(56,189,248,0.22), transparent 45%), radial-gradient(circle at 12% 88%, rgba(52,211,153,0.16), transparent 45%), #06090f",
          color: "#f8fafc",
          fontFamily: '"Be Vietnam Pro", sans-serif',
        }}
      >
        {/* Top brand bar */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
            <div
              style={{
                width: "44px",
                height: "44px",
                borderRadius: "10px",
                background: "linear-gradient(135deg, #38bdf8, #34d399)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#05080f",
                fontSize: "22px",
                fontWeight: 700,
              }}
            >
              AI
            </div>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <span style={{ fontSize: "24px", fontWeight: 700, letterSpacing: "-0.02em" }}>
                AIInvest
              </span>
              <span style={{ fontSize: "14px", color: "#94a3b8" }}>aiinvest.cloud</span>
            </div>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              padding: "8px 18px",
              borderRadius: "999px",
              border: "1px solid rgba(56,189,248,0.35)",
              background: "rgba(56,189,248,0.10)",
              color: "#7dd3fc",
              fontSize: "15px",
              fontWeight: 700,
            }}
          >
            Chứng khoán Việt Nam · HOSE
          </div>
        </div>

        {/* Center Headline */}
        <div style={{ display: "flex", flexDirection: "column", gap: "18px", maxWidth: "980px" }}>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              fontSize: "54px",
              fontWeight: 700,
              lineHeight: 1.15,
              letterSpacing: "-0.03em",
              color: "#ffffff",
            }}
          >
            <span>Hiểu doanh nghiệp.</span>
            <span>Đầu tư có cơ sở.</span>
          </div>
          <div
            style={{
              fontSize: "24px",
              lineHeight: 1.45,
              color: "#cbd5e1",
              fontWeight: 500,
            }}
          >
            Hồ sơ BCTC 400+ mã HOSE, chấm điểm định lượng 7-Factor, AI Research trích dẫn nguồn và Quỹ mẫu 12 AI Agents công khai.
          </div>
        </div>

        {/* Bottom 3 metric pills */}
        <div style={{ display: "flex", gap: "20px" }}>
          {[
            { label: "Dữ liệu HOSE", value: "400+ Doanh nghiệp" },
            { label: "Định lượng độc quyền", value: "7-Factor Quant" },
            { label: "Miễn phí mỗi tháng", value: "750K Token AI" },
          ].map((stat) => (
            <div
              key={stat.label}
              style={{
                flex: 1,
                display: "flex",
                flexDirection: "column",
                gap: "6px",
                padding: "18px 22px",
                borderRadius: "14px",
                border: "1px solid rgba(148,163,184,0.22)",
                background: "rgba(15,23,42,0.72)",
              }}
            >
              <span style={{ fontSize: "14px", color: "#94a3b8", fontWeight: 500 }}>
                {stat.label}
              </span>
              <span style={{ fontSize: "24px", color: "#f8fafc", fontWeight: 700 }}>
                {stat.value}
              </span>
            </div>
          ))}
        </div>
      </div>
    ),
    { ...size, fonts },
  )
}
