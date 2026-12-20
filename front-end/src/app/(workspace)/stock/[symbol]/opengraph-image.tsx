import { ImageResponse } from "next/og"
import { loadVietnameseOgFonts } from "@/lib/seo/og-fonts"
import {
  fetchStockDossier,
  fmtSignedPct,
  fmtViNumber,
  fmtVndCompact,
  fmtVndPrice,
  formatDateVi,
  normalizeSymbol,
} from "@/lib/seo/stock-data"

export const runtime = "nodejs"
export const size = { width: 1200, height: 630 }
export const contentType = "image/png"
export const revalidate = 900

export default async function StockOpenGraphImage({
  params,
}: {
  params: Promise<{ symbol: string }>
}) {
  const { symbol: rawSymbol } = await params
  const symbol = normalizeSymbol(rawSymbol)
  const [fonts, d] = await Promise.all([loadVietnameseOgFonts(), fetchStockDossier(symbol)])

  const isUp = (d.changePct ?? 0) > 0
  const isDown = (d.changePct ?? 0) < 0
  const accentColor = isUp ? "#34d399" : isDown ? "#f87171" : "#f5b942"
  const badgeBg = isUp
    ? "rgba(52,211,153,0.14)"
    : isDown
      ? "rgba(248,113,113,0.14)"
      : "rgba(245,185,66,0.14)"

  const metrics = [
    { label: "Vốn hóa", value: fmtVndCompact(d.marketCap), color: "#f8fafc" },
    { label: "P/E", value: d.pe != null ? `${fmtViNumber(d.pe, 2)}x` : "—", color: "#f8fafc" },
    { label: "P/B", value: d.pb != null ? `${fmtViNumber(d.pb, 2)}x` : "—", color: "#f8fafc" },
    {
      label: "ROE",
      value: d.roePct != null ? `${fmtViNumber(d.roePct, 1)}%` : "—",
      color: "#34d399",
    },
    {
      label: "Điểm 7-Factor",
      value:
        d.factorScores?.total_factor_score != null
          ? `${fmtViNumber(d.factorScores.total_factor_score, 1)}/100`
          : "—",
      color: "#38bdf8",
    },
  ]

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "52px 60px",
          background:
            "radial-gradient(circle at 86% 16%, rgba(56,189,248,0.20), transparent 44%), radial-gradient(circle at 10% 90%, rgba(52,211,153,0.14), transparent 42%), #06090f",
          color: "#f8fafc",
          fontFamily: '"Be Vietnam Pro", sans-serif',
        }}
      >
        {/* Top bar */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
            <div
              style={{
                width: "38px",
                height: "38px",
                borderRadius: "9px",
                background: "linear-gradient(135deg, #38bdf8, #34d399)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#05080f",
                fontSize: "19px",
                fontWeight: 700,
              }}
            >
              AI
            </div>
            <span style={{ fontSize: "22px", fontWeight: 700 }}>AIInvest</span>
            <span style={{ fontSize: "16px", color: "#64748b" }}>·</span>
            <span style={{ fontSize: "16px", color: "#94a3b8" }}>Hồ sơ cổ phiếu {d.exchange}</span>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              padding: "7px 16px",
              borderRadius: "999px",
              border: "1px solid rgba(148,163,184,0.25)",
              background: "rgba(15,23,42,0.8)",
              color: "#cbd5e1",
              fontSize: "15px",
              fontWeight: 500,
            }}
          >
            {d.sectorLabel}
          </div>
        </div>

        {/* Main ticker + price hero */}
        <div
          style={{
            display: "flex",
            alignItems: "flex-end",
            justifyContent: "space-between",
            gap: "32px",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "10px", maxWidth: "660px" }}>
            <div
              style={{
                fontSize: "84px",
                fontWeight: 700,
                lineHeight: 1.0,
                letterSpacing: "-0.04em",
                color: "#ffffff",
              }}
            >
              {d.symbol}
            </div>
            <div
              style={{
                fontSize: "26px",
                fontWeight: 500,
                color: "#cbd5e1",
                lineHeight: 1.3,
              }}
            >
              {d.companyName}
            </div>
          </div>

          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "flex-end",
              gap: "12px",
            }}
          >
            <div
              style={{
                fontSize: "62px",
                fontWeight: 700,
                lineHeight: 1.05,
                color: "#ffffff",
              }}
            >
              {fmtVndPrice(d.price)}
            </div>
            <div
              style={{
                display: "flex",
                alignItems: "center",
                padding: "8px 18px",
                borderRadius: "10px",
                background: badgeBg,
                color: accentColor,
                fontSize: "26px",
                fontWeight: 700,
              }}
            >
              {fmtSignedPct(d.changePct)}
            </div>
          </div>
        </div>

        {/* Bottom KPI strip */}
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          <div style={{ display: "flex", gap: "14px" }}>
            {metrics.map((m) => (
              <div
                key={m.label}
                style={{
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  gap: "6px",
                  padding: "16px 18px",
                  borderRadius: "12px",
                  border: "1px solid rgba(148,163,184,0.22)",
                  background: "rgba(15,23,42,0.78)",
                }}
              >
                <span style={{ fontSize: "13px", color: "#94a3b8", fontWeight: 500 }}>
                  {m.label}
                </span>
                <span style={{ fontSize: "24px", color: m.color, fontWeight: 700 }}>
                  {m.value}
                </span>
              </div>
            ))}
          </div>

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              fontSize: "15px",
              color: "#94a3b8",
            }}
          >
            <span>aiinvest.cloud/stock/{d.symbol}</span>
            <span>
              Cập nhật: {d.asOf ? formatDateVi(d.asOf) : "Phiên HOSE gần nhất"} · Nguồn: HOSE &amp; BCTC
            </span>
          </div>
        </div>
      </div>
    ),
    { ...size, fonts },
  )
}
