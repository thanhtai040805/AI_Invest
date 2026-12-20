import { ImageResponse } from "next/og"
import { loadVietnameseOgFonts } from "@/lib/seo/og-fonts"
import {
  fetchAgentPortfolioBenchmark,
  fmtSignedPct,
  fmtVndCompact,
} from "@/lib/seo/stock-data"

export const runtime = "nodejs"
export const size = { width: 1200, height: 630 }
export const contentType = "image/png"
export const dynamic = "force-dynamic"
export const alt = "Đấu trường 1 Tỷ — So kè hiệu suất trực tiếp với Quỹ mẫu 12 AI Agents trên AIInvest"

export default async function ArenaOpenGraphImage() {
  const [fonts, aiFund] = await Promise.all([
    loadVietnameseOgFonts(),
    fetchAgentPortfolioBenchmark(),
  ])

  const retColor = (aiFund?.totalReturnPct ?? 0) >= 0 ? "#34d399" : "#f87171"

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "54px 62px",
          background:
            "radial-gradient(circle at 84% 18%, rgba(52,211,153,0.22), transparent 44%), radial-gradient(circle at 14% 88%, rgba(56,189,248,0.18), transparent 44%), #06090f",
          color: "#f8fafc",
          fontFamily: '"Be Vietnam Pro", sans-serif',
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
            <div
              style={{
                width: "40px",
                height: "40px",
                borderRadius: "10px",
                background: "linear-gradient(135deg, #38bdf8, #34d399)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#05080f",
                fontSize: "20px",
                fontWeight: 700,
              }}
            >
              AI
            </div>
            <span style={{ fontSize: "24px", fontWeight: 700 }}>AIInvest</span>
          </div>
          <div
            style={{
              display: "flex",
              padding: "8px 18px",
              borderRadius: "999px",
              border: "1px solid rgba(52,211,153,0.40)",
              background: "rgba(52,211,153,0.12)",
              color: "#6ee7b7",
              fontSize: "15px",
              fontWeight: 700,
            }}
          >
            Đấu trường Thực chiến HOSE · Miễn phí
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div
            style={{
              fontSize: "56px",
              fontWeight: 700,
              lineHeight: 1.15,
              letterSpacing: "-0.03em",
            }}
          >
            Đấu trường 1 Tỷ vs 12 AI Agents
          </div>
          <div style={{ fontSize: "24px", color: "#cbd5e1", lineHeight: 1.45, fontWeight: 500 }}>
            Thực hành đầu tư vốn giả lập 1 tỷ ₫ theo giá HOSE thật và so kè hiệu suất minh bạch cùng Quỹ mẫu 12 AI Agents.
          </div>
        </div>

        <div style={{ display: "flex", gap: "18px" }}>
          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              gap: "6px",
              padding: "20px 24px",
              borderRadius: "14px",
              border: "1px solid rgba(148,163,184,0.22)",
              background: "rgba(15,23,42,0.8)",
            }}
          >
            <span style={{ fontSize: "14px", color: "#94a3b8" }}>NAV Quỹ mẫu 12 AI</span>
            <span style={{ fontSize: "28px", fontWeight: 700, color: "#ffffff" }}>
              {aiFund?.navVnd ? fmtVndCompact(aiFund.navVnd) : "1,00 tỷ ₫"}
            </span>
          </div>
          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              gap: "6px",
              padding: "20px 24px",
              borderRadius: "14px",
              border: "1px solid rgba(148,163,184,0.22)",
              background: "rgba(15,23,42,0.8)",
            }}
          >
            <span style={{ fontSize: "14px", color: "#94a3b8" }}>Tỷ suất tích lũy AI</span>
            <span style={{ fontSize: "28px", fontWeight: 700, color: retColor }}>
              {aiFund?.totalReturnPct != null ? fmtSignedPct(aiFund.totalReturnPct) : "+0,00%"}
            </span>
          </div>
          <div
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              gap: "6px",
              padding: "20px 24px",
              borderRadius: "14px",
              border: "1px solid rgba(148,163,184,0.22)",
              background: "rgba(15,23,42,0.8)",
            }}
          >
            <span style={{ fontSize: "14px", color: "#94a3b8" }}>Vị thế đang mở</span>
            <span style={{ fontSize: "28px", fontWeight: 700, color: "#38bdf8" }}>
              {aiFund?.holdings.length ? aiFund.holdings.slice(0, 4).join(" · ") : "100% Tiền mặt"}
            </span>
          </div>
        </div>
      </div>
    ),
    { ...size, fonts },
  )
}
