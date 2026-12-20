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

export const revalidate = 900

type Props = {
  params: Promise<{ symbol: string }>
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { symbol } = await params
  const clean = normalizeSymbol(symbol)
  return {
    title: `Thẻ giá ${clean} (HOSE) — AIInvest Widget`,
    robots: { index: false, follow: true },
  }
}

export default async function EmbedStockCardPage({ params }: Props) {
  const { symbol } = await params
  const clean = normalizeSymbol(symbol)
  const d = await fetchStockDossier(clean)

  if (!d.exists) {
    notFound()
  }

  const isUp = (d.changePct ?? 0) > 0
  const isDown = (d.changePct ?? 0) < 0
  const chgColor = isUp ? "text-gain" : isDown ? "text-loss" : "text-ref"
  const fullUrl = `${SITE_URL}/stock/${encodeURIComponent(d.symbol)}?utm_source=embed_widget`

  return (
    <div className="min-h-screen bg-surface text-ink p-3.5 flex flex-col justify-between border border-line rounded-[12px]">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-[18px] font-bold tracking-tight text-ink">
              {d.symbol}
            </span>
            <span className="rounded bg-paper border border-line px-1.5 py-0.5 font-mono text-[10px] font-semibold text-secondary">
              {d.exchange}
            </span>
          </div>
          <p className="mt-0.5 text-[12px] text-secondary truncate">{d.companyName}</p>
        </div>

        <div className="text-right shrink-0">
          <div className={`font-mono text-[18px] font-bold tnum leading-tight ${chgColor}`}>
            {fmtVndPrice(d.price)}
          </div>
          <div className={`font-mono text-[11.5px] font-semibold tnum ${chgColor}`}>
            {fmtSignedPct(d.changePct)}
          </div>
        </div>
      </div>

      <dl className="mt-3 grid grid-cols-4 gap-1.5 border-y border-line/80 py-2.5 text-center">
        <div>
          <dt className="text-[10px] uppercase text-muted">P/E</dt>
          <dd className="mt-0.5 font-mono text-[12px] font-semibold text-ink tnum">
            {d.pe != null ? `${fmtViNumber(d.pe, 1)}x` : "—"}
          </dd>
        </div>
        <div>
          <dt className="text-[10px] uppercase text-muted">P/B</dt>
          <dd className="mt-0.5 font-mono text-[12px] font-semibold text-ink tnum">
            {d.pb != null ? `${fmtViNumber(d.pb, 2)}x` : "—"}
          </dd>
        </div>
        <div>
          <dt className="text-[10px] uppercase text-muted">ROE</dt>
          <dd className="mt-0.5 font-mono text-[12px] font-semibold text-teal tnum">
            {d.roePct != null ? `${fmtViNumber(d.roePct, 1)}%` : "—"}
          </dd>
        </div>
        <div>
          <dt className="text-[10px] uppercase text-muted">7-Factor</dt>
          <dd className="mt-0.5 font-mono text-[12px] font-semibold text-mineral tnum">
            {d.factorScores?.total_factor_score != null
              ? fmtViNumber(d.factorScores.total_factor_score, 1)
              : "—"}
          </dd>
        </div>
      </dl>

      <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-muted">
        <span className="font-mono tnum">HOSE · {d.asOf ? formatDateVi(d.asOf) : "Mới nhất"}</span>
        <a
          href={fullUrl}
          target="_blank"
          rel="noopener"
          className="font-medium text-mineral hover:underline"
        >
          Phân tích đầy đủ trên AIInvest →
        </a>
      </div>
    </div>
  )
}
