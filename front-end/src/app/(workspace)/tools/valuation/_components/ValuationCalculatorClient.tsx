"use client"

import { useMemo, useState } from "react"
import NextLink from "next/link"
import { ArrowUpRight, Check, MessageSquareText, RotateCcw, Share2 } from "lucide-react"
import { useAuth } from "@/lib/auth"
import { openSoftAuthModal } from "@/components/SoftAuthModal"
import { computeStockValuation } from "@/lib/tools/valuation-engine"
import {
  fmtSignedPct,
  fmtViNumber,
  fmtVndCompact,
  fmtVndPrice,
  type ScreenerUniverseItem,
} from "@/lib/seo/stock-seo-pure"

const POPULAR_PICKS = ["FPT", "PTB", "HPG", "VCB", "MBB", "MWG", "SSI", "VNM"] as const

function medianOf(nums: number[]): number | null {
  if (nums.length === 0) return null
  const s = [...nums].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2
}

export function ValuationCalculatorClient({
  stocks,
  initialSymbol,
}: {
  stocks: ScreenerUniverseItem[]
  initialSymbol: string
}) {
  const { authed } = useAuth()
  const bySymbol = useMemo(() => {
    const map = new Map<string, ScreenerUniverseItem>()
    for (const s of stocks) map.set(s.symbol.toUpperCase(), s)
    return map
  }, [stocks])

  const defaultSym = bySymbol.has(initialSymbol) ? initialSymbol : stocks[0]?.symbol || "FPT"
  const [symbol, setSymbol] = useState(defaultSym)
  const [query, setQuery] = useState(defaultSym)
  const [customTargetPe, setCustomTargetPe] = useState<number | null>(null)
  const [customTargetPb, setCustomTargetPb] = useState<number | null>(null)
  const [copied, setCopied] = useState(false)

  const selected = bySymbol.get(symbol) ?? stocks[0] ?? null

  const sectorMedians = useMemo(() => {
    if (!selected?.sector) return { pe: 13.5, pb: 1.8 }
    const peers = stocks.filter((s) => s.sector === selected.sector)
    const medPe = medianOf(
      peers.map((p) => Number(p.pe)).filter((n) => Number.isFinite(n) && n > 1 && n < 80),
    )
    const medPb = medianOf(
      peers.map((p) => Number(p.pb)).filter((n) => Number.isFinite(n) && n > 0.2 && n < 15),
    )
    return {
      pe: Number((medPe ?? 13.5).toFixed(1)),
      pb: Number((medPb ?? 1.8).toFixed(2)),
    }
  }, [selected, stocks])

  const targetPe = customTargetPe ?? sectorMedians.pe
  const targetPb = customTargetPb ?? sectorMedians.pb

  const valuation = useMemo(
    () =>
      computeStockValuation({
        price: Number(selected?.price ?? 0),
        pe: selected?.pe ?? null,
        pb: selected?.pb ?? null,
        roePct: selected?.roe ?? null,
        targetPe,
        targetPb,
      }),
    [selected, targetPe, targetPb],
  )

  const suggestions = useMemo(() => {
    const q = query.trim().toUpperCase()
    if (!q || q === symbol) return []
    return stocks
      .filter(
        (s) =>
          s.symbol.toUpperCase().includes(q) ||
          (s.name || "").toUpperCase().includes(q),
      )
      .slice(0, 6)
  }, [query, symbol, stocks])

  const selectStock = (nextSym: string) => {
    const upper = nextSym.trim().toUpperCase()
    if (!bySymbol.has(upper)) return
    setSymbol(upper)
    setQuery(upper)
    setCustomTargetPe(null)
    setCustomTargetPb(null)
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href)
      url.searchParams.set("symbol", upper)
      window.history.replaceState({}, "", url.toString())
    }
  }

  const handleCopyShare = async () => {
    try {
      const shareUrl =
        typeof window !== "undefined" ? window.location.href : `https://aiinvest.cloud/tools/valuation?symbol=${symbol}`
      await navigator.clipboard.writeText(shareUrl)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Ignore clipboard errors
    }
  }

  const verdictBadge =
    valuation.verdict === "UNDERVALUED"
      ? { label: "Hấp dẫn hơn giá thị trường", cls: "border-gain/35 bg-gain/12 text-gain" }
      : valuation.verdict === "OVERVALUED"
        ? { label: "Cao hơn vùng định giá mục tiêu", cls: "border-loss/35 bg-loss/12 text-loss" }
        : valuation.verdict === "FAIR"
          ? { label: "Gần vùng giá trị hợp lý", cls: "border-mineral/35 bg-mineral/12 text-mineral" }
          : { label: "Thiếu dữ liệu P/E & P/B", cls: "border-line bg-soft text-secondary" }

  return (
    <div className="space-y-6">
      {/* Ticker Picker Strip */}
      <section className="rounded-[12px] border border-line bg-surface p-5 space-y-3.5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:max-w-xs">
            <label htmlFor="valuation-symbol-input" className="sr-only">
              Tìm mã cổ phiếu HOSE
            </label>
            <input
              id="valuation-symbol-input"
              value={query}
              onChange={(e) => setQuery(e.target.value.toUpperCase())}
              onKeyDown={(e) => {
                if (e.key === "Enter" && bySymbol.has(query.trim().toUpperCase())) {
                  selectStock(query)
                }
              }}
              placeholder="Gõ mã HOSE (vd: FPT, PTB, HPG)..."
              className="h-9.5 w-full rounded-[8px] border border-line-strong bg-paper px-3 font-mono text-[13px] font-semibold text-ink outline-none focus:border-mineral"
            />
            {suggestions.length > 0 && (
              <div className="absolute left-0 right-0 top-11 z-30 rounded-[8px] border border-line-strong bg-surface shadow-xl overflow-hidden">
                {suggestions.map((item) => (
                  <button
                    key={item.symbol}
                    type="button"
                    onClick={() => selectStock(item.symbol)}
                    className="w-full px-3 py-2 text-left text-[12.5px] hover:bg-soft flex items-center justify-between gap-2"
                  >
                    <span className="font-mono font-semibold text-mineral">{item.symbol}</span>
                    <span className="truncate text-secondary">{item.name || item.symbol}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {POPULAR_PICKS.filter((p) => bySymbol.has(p)).map((sym) => (
              <button
                key={sym}
                type="button"
                onClick={() => selectStock(sym)}
                className={`h-8 rounded-[6px] border px-2.5 font-mono text-[12px] font-semibold transition-colors ${
                  symbol === sym
                    ? "border-mineral bg-mineral/15 text-mineral"
                    : "border-line bg-paper text-secondary hover:text-ink"
                }`}
              >
                {sym}
              </button>
            ))}
          </div>
        </div>

        {selected && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3.5 text-[13px]">
            <div>
              <span className="font-mono text-[16px] font-bold text-ink">{selected.symbol}</span>
              <span className="ml-2 text-secondary">{selected.name || selected.symbol}</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[12.5px] tnum">
              <span>
                Giá: <strong className="text-ink">{fmtVndPrice(selected.price)}</strong>
              </span>
              <span>
                P/E: <strong className="text-ink">{selected.pe != null ? `${fmtViNumber(selected.pe, 2)}x` : "—"}</strong>
              </span>
              <span>
                P/B: <strong className="text-ink">{selected.pb != null ? `${fmtViNumber(selected.pb, 2)}x` : "—"}</strong>
              </span>
              <span>
                ROE: <strong className="text-teal">{selected.roe != null ? `${fmtViNumber(selected.roe, 1)}%` : "—"}</strong>
              </span>
              <span>
                Vốn hóa: <strong className="text-secondary">{fmtVndCompact(selected.marketCap)}</strong>
              </span>
            </div>
          </div>
        )}
      </section>

      {/* Sliders + Valuation Output Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
        {/* Assumption Controls */}
        <section className="rounded-[12px] border border-line bg-surface p-5 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[15px] font-semibold text-ink">Giả định Định giá Mục tiêu</h2>
            <button
              type="button"
              onClick={() => {
                setCustomTargetPe(null)
                setCustomTargetPb(null)
              }}
              className="inline-flex items-center gap-1 text-[12px] text-secondary hover:text-ink transition-colors"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Về trung vị ngành</span>
            </button>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-[13px]">
              <label htmlFor="target-pe-range" className="font-medium text-ink">
                P/E mục tiêu (Trung vị ngành: {fmtViNumber(sectorMedians.pe, 1)}x)
              </label>
              <span className="font-mono font-bold text-mineral tnum">{fmtViNumber(targetPe, 1)}x</span>
            </div>
            <input
              id="target-pe-range"
              type="range"
              min={4}
              max={30}
              step={0.5}
              value={targetPe}
              onChange={(e) => setCustomTargetPe(Number(e.target.value))}
              className="w-full accent-[var(--color-mineral)]"
            />
            <div className="flex justify-between font-mono text-[11px] text-muted">
              <span>4,0x (Thận trọng)</span>
              <span>15,0x</span>
              <span>30,0x (Tăng trưởng)</span>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-[13px]">
              <label htmlFor="target-pb-range" className="font-medium text-ink">
                P/B mục tiêu (Trung vị ngành: {fmtViNumber(sectorMedians.pb, 2)}x)
              </label>
              <span className="font-mono font-bold text-mineral tnum">{fmtViNumber(targetPb, 2)}x</span>
            </div>
            <input
              id="target-pb-range"
              type="range"
              min={0.5}
              max={6}
              step={0.1}
              value={targetPb}
              onChange={(e) => setCustomTargetPb(Number(e.target.value))}
              className="w-full accent-[var(--color-mineral)]"
            />
            <div className="flex justify-between font-mono text-[11px] text-muted">
              <span>0,5x</span>
              <span>2,0x</span>
              <span>6,0x</span>
            </div>
          </div>

          <dl className="grid grid-cols-2 gap-3 border-t border-line pt-4 text-[12.5px]">
            <div className="rounded-[8px] border border-line bg-paper/65 p-3">
              <dt className="text-[11px] text-muted">EPS quy đổi (Giá ÷ P/E)</dt>
              <dd className="mt-1 font-mono font-semibold text-ink tnum">
                {fmtVndPrice(valuation.impliedEps)}
              </dd>
            </div>
            <div className="rounded-[8px] border border-line bg-paper/65 p-3">
              <dt className="text-[11px] text-muted">BVPS quy đổi (Giá ÷ P/B)</dt>
              <dd className="mt-1 font-mono font-semibold text-ink tnum">
                {fmtVndPrice(valuation.impliedBvps)}
              </dd>
            </div>
          </dl>
        </section>

        {/* Results Panel */}
        <section className="rounded-[12px] border border-line bg-surface p-5 flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[15px] font-semibold text-ink">Kết quả Định giá Hợp lý</h2>
              <span className={`rounded-full border px-2.5 py-0.5 text-[11.5px] font-semibold ${verdictBadge.cls}`}>
                {verdictBadge.label}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-[10px] border border-mineral/30 bg-paper p-3.5">
                <div className="text-[11px] uppercase tracking-wider text-muted">Giá trị hợp lý BQ</div>
                <div className="mt-1.5 font-mono text-[22px] font-bold text-ink tnum">
                  {fmtVndPrice(valuation.blendedFairValue)}
                </div>
              </div>
              <div className="rounded-[10px] border border-line bg-paper p-3.5">
                <div className="text-[11px] uppercase tracking-wider text-muted">Chênh lệch vs Giá HT</div>
                <div
                  className={`mt-1.5 font-mono text-[22px] font-bold tnum ${
                    (valuation.upsidePct ?? 0) >= 0 ? "text-gain" : "text-loss"
                  }`}
                >
                  {fmtSignedPct(valuation.upsidePct, 1)}
                </div>
              </div>
              <div className="rounded-[10px] border border-line bg-paper p-3.5">
                <div className="text-[11px] uppercase tracking-wider text-muted">Biên an toàn (MoS)</div>
                <div
                  className={`mt-1.5 font-mono text-[22px] font-bold tnum ${
                    (valuation.marginOfSafetyPct ?? 0) >= 0 ? "text-teal" : "text-loss"
                  }`}
                >
                  {fmtSignedPct(valuation.marginOfSafetyPct, 1)}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[13px]">
                <thead>
                  <tr className="border-b border-line text-[11px] uppercase tracking-wider text-muted">
                    <th scope="col" className="py-2 pr-3">Phương pháp</th>
                    <th scope="col" className="py-2 px-3">Công thức</th>
                    <th scope="col" className="py-2 pl-3 text-right">Giá hợp lý</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/65">
                  <tr>
                    <td className="py-2.5 pr-3 font-medium text-ink">Định giá P/E mục tiêu</td>
                    <td className="py-2.5 px-3 font-mono text-[12px] text-secondary">
                      EPS × {fmtViNumber(targetPe, 1)}
                    </td>
                    <td className="py-2.5 pl-3 text-right font-mono font-semibold text-ink tnum">
                      {fmtVndPrice(valuation.peFairValue)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-3 font-medium text-ink">Định giá P/B mục tiêu</td>
                    <td className="py-2.5 px-3 font-mono text-[12px] text-secondary">
                      BVPS × {fmtViNumber(targetPb, 2)}
                    </td>
                    <td className="py-2.5 pl-3 text-right font-mono font-semibold text-ink tnum">
                      {fmtVndPrice(valuation.pbFairValue)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-3 font-medium text-ink">Chỉ số Benjamin Graham</td>
                    <td className="py-2.5 px-3 font-mono text-[12px] text-secondary">
                      √(22,5 × EPS × BVPS)
                    </td>
                    <td className="py-2.5 pl-3 text-right font-mono font-semibold text-ink tnum">
                      {fmtVndPrice(valuation.grahamFairValue)}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
            {authed ? (
              <NextLink
                href={`/research-chat?ticker=${encodeURIComponent(symbol)}`}
                className="btn-primary-tone inline-flex h-9 items-center gap-1.5 rounded-[7px] px-3.5 text-[12.5px] font-semibold"
              >
                <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Hỏi AI kiểm tra rủi ro {symbol}</span>
              </NextLink>
            ) : (
              <button
                type="button"
                onClick={() =>
                  openSoftAuthModal({
                    title: `Hỏi AI kiểm tra rủi ro định giá ${symbol}`,
                    description: `Mở tài khoản miễn phí để nhận 750.000 token AI/tháng kiểm tra chất lượng lợi nhuận và rủi ro BCTC của ${symbol}.`,
                    nextPath: `/research-chat?ticker=${encodeURIComponent(symbol)}`,
                  })
                }
                className="btn-primary-tone inline-flex h-9 items-center gap-1.5 rounded-[7px] px-3.5 text-[12.5px] font-semibold"
              >
                <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Hỏi AI kiểm tra rủi ro {symbol}</span>
              </button>
            )}
            <NextLink
              href={`/stock/${encodeURIComponent(symbol)}`}
              className="inline-flex h-9 items-center gap-1 rounded-[7px] border border-line-strong bg-paper px-3 text-[12.5px] font-medium text-ink hover:bg-soft transition-colors"
            >
              <span>Xem Hồ sơ {symbol}</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </NextLink>
            <button
              type="button"
              onClick={() => void handleCopyShare()}
              className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-[7px] border border-line bg-surface px-3 text-[12px] text-secondary hover:text-ink transition-colors"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-gain" aria-hidden="true" />
                  <span className="text-gain">Đã chép link</span>
                </>
              ) : (
                <>
                  <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Chia sẻ kết quả</span>
                </>
              )}
            </button>
          </div>
        </section>
      </div>
    </div>
  )
}
