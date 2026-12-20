import type { Metadata } from "next"
import { notFound } from "next/navigation"
import {
  fetchStockDossier,
  fmtSignedPct,
  fmtViNumber,
  fmtVndPrice,
  formatDateVi,
  normalizeSymbol,
} from "@/lib/seo/stock-data"
import { SITE_URL } from "@/lib/seo/site"

export const dynamic = "force-dynamic"

type Props = {
  params: Promise<{ symbol: string }>
  searchParams: Promise<{ theme?: string }>
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { symbol } = await params
  const clean = normalizeSymbol(symbol)
  return {
    title: `Thẻ giá ${clean} (HOSE) — AIInvest Widget`,
    robots: { index: false, follow: true },
  }
}

export default async function EmbedStockCardPage({ params, searchParams }: Props) {
  const [{ symbol }, sp] = await Promise.all([params, searchParams])
  const clean = normalizeSymbol(symbol)
  const isLight = (sp.theme || "").toLowerCase() === "light"
  const d = await fetchStockDossier(clean)

  if (!d.exists) {
    notFound()
  }

  const isUp = (d.changePct ?? 0) > 0
  const isDown = (d.changePct ?? 0) < 0

  // Explicit isolated palette so the iframe renders identically on dark or light host sites
  const palette = isLight
    ? {
        bg: "#ffffff",
        subBg: "#f5f6f3",
        border: "#d7ddd9",
        ink: "#18201d",
        secondary: "#47544f",
        muted: "#5d6964",
        mineral: "#3d5d6e",
        teal: "#35574e",
        gain: "#247350",
        loss: "#ad4846",
        ref: "#8f6414",
      }
    : {
        bg: "#11161f",
        subBg: "#171d28",
        border: "#253042",
        ink: "#edf2f7",
        secondary: "#9aa8b8",
        muted: "#768699",
        mineral: "#38bdf8",
        teal: "#2dd4bf",
        gain: "#34d399",
        loss: "#f87171",
        ref: "#facc15",
      }

  const chgColor = isUp ? palette.gain : isDown ? palette.loss : palette.ref
  const fullUrl = `${SITE_URL}/stock/${encodeURIComponent(d.symbol)}?utm_source=embed_widget`

  return (
    <div
      style={{
        backgroundColor: palette.bg,
        color: palette.ink,
        borderColor: palette.border,
      }}
      className="min-h-screen p-3.5 flex flex-col justify-between border rounded-[10px]"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-[18px] font-bold tracking-tight">
              {d.symbol}
            </span>
            <span
              style={{
                backgroundColor: palette.subBg,
                borderColor: palette.border,
                color: palette.secondary,
              }}
              className="rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold"
            >
              {d.exchange}
            </span>
          </div>
          <p style={{ color: palette.secondary }} className="mt-0.5 text-[12px] truncate">
            {d.companyName}
          </p>
        </div>

        <div className="text-right shrink-0">
          <div
            style={{ color: chgColor }}
            className="font-mono text-[18px] font-bold tnum leading-tight"
          >
            {fmtVndPrice(d.price)}
          </div>
          <div style={{ color: chgColor }} className="font-mono text-[11.5px] font-semibold tnum">
            {fmtSignedPct(d.changePct)}
          </div>
        </div>
      </div>

      <dl
        style={{ borderColor: palette.border }}
        className="mt-3 grid grid-cols-4 gap-1.5 border-y py-2.5 text-center"
      >
        <div>
          <dt style={{ color: palette.muted }} className="text-[10px] uppercase">
            P/E
          </dt>
          <dd className="mt-0.5 font-mono text-[12px] font-semibold tnum">
            {d.pe != null ? `${fmtViNumber(d.pe, 1)}x` : "—"}
          </dd>
        </div>
        <div>
          <dt style={{ color: palette.muted }} className="text-[10px] uppercase">
            P/B
          </dt>
          <dd className="mt-0.5 font-mono text-[12px] font-semibold tnum">
            {d.pb != null ? `${fmtViNumber(d.pb, 2)}x` : "—"}
          </dd>
        </div>
        <div>
          <dt style={{ color: palette.muted }} className="text-[10px] uppercase">
            ROE
          </dt>
          <dd style={{ color: palette.teal }} className="mt-0.5 font-mono text-[12px] font-semibold tnum">
            {d.roePct != null ? `${fmtViNumber(d.roePct, 1)}%` : "—"}
          </dd>
        </div>
        <div>
          <dt style={{ color: palette.muted }} className="text-[10px] uppercase">
            7-Factor
          </dt>
          <dd
            style={{ color: palette.mineral }}
            className="mt-0.5 font-mono text-[12px] font-semibold tnum"
          >
            {d.factorScores?.total_factor_score != null
              ? fmtViNumber(d.factorScores.total_factor_score, 1)
              : "—"}
          </dd>
        </div>
      </dl>

      <div
        style={{ color: palette.muted }}
        className="mt-2.5 flex items-center justify-between gap-2 text-[11px]"
      >
        <span className="font-mono tnum">
          {d.exchange} · {d.asOf ? formatDateVi(d.asOf) : "Mới nhất"}
        </span>
        <a
          href={fullUrl}
          target="_blank"
          rel="noopener"
          style={{ color: palette.mineral }}
          className="font-medium hover:underline"
        >
          Hồ sơ đầy đủ trên AIInvest →
        </a>
      </div>
    </div>
  )
}
