import { ImageResponse } from "next/og"
import { loadVietnameseOgFonts } from "@/lib/seo/og-fonts"
import {
  fetchStockDossier,
  fmtViNumber,
  fmtVndCompact,
  fmtVndPrice,
  formatDateVi,
} from "@/lib/seo/stock-data"
import { parseComparisonPairSlug } from "@/lib/seo/compare-pure"

export const runtime = "nodejs"
export const size = { width: 1200, height: 630 }
export const contentType = "image/png"
export const dynamic = "force-dynamic"

export default async function CompareOpenGraphImage({
  params,
}: {
  params: Promise<{ pair: string }>
}) {
  const { pair } = await params
  const parsed = parseComparisonPairSlug(pair)
  const [symA, symB] = parsed ?? ["HOSE", "HOSE"]
  const [fonts, a, b] = await Promise.all([
    loadVietnameseOgFonts(),
    fetchStockDossier(symA),
    fetchStockDossier(symB),
  ])

  const asOfLabel = formatDateVi(a.asOf || b.asOf)

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "48px 56px",
          background:
            "radial-gradient(circle at 20% 20%, rgba(56,189,248,0.18), transparent 44%), radial-gradient(circle at 82% 80%, rgba(45,212,191,0.16), transparent 44%), #06090f",
          color: "#f8fafc",
          fontFamily: '"Be Vietnam Pro", sans-serif',
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
            <div
              style={{
                width: "36px",
                height: "36px",
                borderRadius: "8px",
                background: "linear-gradient(135deg, #38bdf8, #34d399)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "#05080f",
                fontSize: "18px",
                fontWeight: 700,
              }}
            >
              AI
            </div>
            <span style={{ fontSize: "21px", fontWeight: 700 }}>AIInvest Việt Nam</span>
            <span style={{ fontSize: "16px", color: "#64748b" }}>·</span>
            <span style={{ fontSize: "16px", color: "#94a3b8" }}>So sánh Cổ phiếu HOSE</span>
          </div>
          <span style={{ fontSize: "15px", color: "#94a3b8" }}>Phiên {asOfLabel}</span>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "24px" }}>
          {[
            { d: a, color: "#38bdf8" },
            { d: b, color: "#f5b942" },
          ].map(({ d, color }) => (
            <div
              key={d.symbol}
              style={{
                flex: 1,
                display: "flex",
                flexDirection: "column",
                gap: "14px",
                padding: "28px 32px",
                borderRadius: "14px",
                border: "1px solid rgba(148,163,184,0.22)",
                background: "rgba(15,23,42,0.82)",
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                <span style={{ fontSize: "52px", fontWeight: 700, color }}>{d.symbol}</span>
                <span style={{ fontSize: "30px", fontWeight: 700, color: "#ffffff" }}>
                  {fmtVndPrice(d.price)}
                </span>
              </div>
              <div style={{ fontSize: "18px", color: "#cbd5e1" }}>{d.companyName}</div>
              <div style={{ display: "flex", gap: "20px", marginTop: "6px" }}>
                <div style={{ display: "flex", flexDirection: "column" }}>
                  <span style={{ fontSize: "13px", color: "#94a3b8" }}>P/E</span>
                  <span style={{ fontSize: "24px", fontWeight: 700 }}>
                    {d.pe != null ? `${fmtViNumber(d.pe, 1)}x` : "—"}
                  </span>
                </div>
                <div style={{ display: "flex", flexDirection: "column" }}>
                  <span style={{ fontSize: "13px", color: "#94a3b8" }}>P/B</span>
                  <span style={{ fontSize: "24px", fontWeight: 700 }}>
                    {d.pb != null ? `${fmtViNumber(d.pb, 2)}x` : "—"}
                  </span>
                </div>
                <div style={{ display: "flex", flexDirection: "column" }}>
                  <span style={{ fontSize: "13px", color: "#94a3b8" }}>ROE</span>
                  <span style={{ fontSize: "24px", fontWeight: 700, color: "#34d399" }}>
                    {d.roePct != null ? `${fmtViNumber(d.roePct, 1)}%` : "—"}
                  </span>
                </div>
                {d.marketCap != null && d.marketCap > 0 && (
                  <div style={{ display: "flex", flexDirection: "column" }}>
                    <span style={{ fontSize: "13px", color: "#94a3b8" }}>Vốn hóa</span>
                    <span style={{ fontSize: "20px", fontWeight: 700 }}>
                      {fmtVndCompact(d.marketCap)}
                    </span>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", fontSize: "15px", color: "#94a3b8" }}>
          <span>aiinvest.cloud/compare/{a.symbol}-vs-{b.symbol}</span>
          <span>Định giá · BCTC · 7-Factor · Hiệu suất 1 năm</span>
        </div>
      </div>
    ),
    { ...size, fonts },
  )
}
