"use client"

import { useMemo, useState } from "react"
import NextLink from "next/link"
import { ArrowUpRight, Check, Download, MessageSquareText, RotateCcw, Share2 } from "lucide-react"
import { useAuth } from "@/lib/auth"
import { openSoftAuthModal } from "@/components/SoftAuthModal"
import { downloadInstitutionalSharePng } from "@/lib/share-card-canvas"
import { computeStockValuation, pickTopLiquidSymbols } from "@/lib/tools/valuation-engine"
import { formatSectorName } from "@/lib/sector-weights"
import {
  fmtExactVnd,
  fmtSignedPct,
  fmtViNumber,
  fmtVndCompact,
  fmtVndPrice,
  type ScreenerUniverseItem,
} from "@/lib/seo/stock-seo-pure"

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

  const quickSymbols = useMemo(() => pickTopLiquidSymbols(stocks, 8), [stocks])
  const defaultSym = bySymbol.has(initialSymbol)
    ? initialSymbol
    : quickSymbols[0] || stocks[0]?.symbol || ""
  const [symbol, setSymbol] = useState(defaultSym)
  const [query, setQuery] = useState(defaultSym)
  const [customTargetPe, setCustomTargetPe] = useState<number | null>(null)
  const [customTargetPb, setCustomTargetPb] = useState<number | null>(null)
  const [expectedGrowthPct, setExpectedGrowthPct] = useState<number>(10)
  const [requiredReturnPct, setRequiredReturnPct] = useState<number>(13)
  const [copied, setCopied] = useState(false)

  const selected = bySymbol.get(symbol) ?? stocks[0] ?? null

  const sameSectorPeers = useMemo(() => {
    if (!selected?.sector) return []
    return stocks
      .filter((s) => s.sector === selected.sector)
      .sort((a, b) => Number(b.marketCap ?? 0) - Number(a.marketCap ?? 0))
  }, [selected, stocks])

  const sectorMedians = useMemo(() => {
    const medPe = medianOf(
      sameSectorPeers.map((p) => Number(p.pe)).filter((n) => Number.isFinite(n) && n > 1 && n < 80),
    )
    const medPb = medianOf(
      sameSectorPeers
        .map((p) => Number(p.pb))
        .filter((n) => Number.isFinite(n) && n > 0.2 && n < 15),
    )
    return {
      pe: Number((medPe ?? 13.0).toFixed(1)),
      pb: Number((medPb ?? 1.6).toFixed(2)),
    }
  }, [sameSectorPeers])

  const targetPe = customTargetPe ?? sectorMedians.pe
  const targetPb = customTargetPb ?? sectorMedians.pb

  const valuation = useMemo(
    () =>
      computeStockValuation({
        price: Number(selected?.price ?? 0),
        pe: selected?.pe ?? null,
        pb: selected?.pb ?? null,
        roePct: selected?.roe ?? null,
        sectorCode: selected?.sector ?? null,
        targetPe,
        targetPb,
        expectedGrowthPct,
        requiredReturnPct,
      }),
    [selected, targetPe, targetPb, expectedGrowthPct, requiredReturnPct],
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

  const handleReset = () => {
    setCustomTargetPe(null)
    setCustomTargetPb(null)
    setExpectedGrowthPct(10)
    setRequiredReturnPct(13)
  }

  const handleCopyShare = async () => {
    try {
      const shareUrl =
        typeof window !== "undefined"
          ? window.location.href
          : `https://aiinvest.cloud/tools/valuation?symbol=${symbol}`
      await navigator.clipboard.writeText(shareUrl)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Ignore clipboard permission errors
    }
  }

  const handleDownloadPng = () => {
    if (!selected) return
    const upside = valuation.upsidePct
    const mos = valuation.marginOfSafetyPct
    downloadInstitutionalSharePng({
      filename: `aiinvest-dinh-gia-${selected.symbol}`,
      kicker: `ĐỊNH GIÁ ${valuation.isBankModel ? "NGÂN HÀNG · JUSTIFIED P/B" : "ĐA PHƯƠNG PHÁP"} · HOSE`,
      title: `${selected.symbol} — ${fmtExactVnd(valuation.blendedFairValue)}`,
      subtitle: `${selected.name || selected.symbol} · Ngành ${sectorDisplay}`,
      headlineLabel: "Dư địa vs thị giá",
      headlineValue: fmtSignedPct(upside, 1),
      headlineTone: upside == null ? "default" : upside >= 0 ? "gain" : "loss",
      subHeadline: `Thị giá ${fmtVndPrice(selected.price)}`,
      metrics: [
        {
          label: "Biên an toàn (MoS)",
          value: mos != null && mos > 0 ? `+${fmtViNumber(mos, 1)}%` : "Không có",
          tone: mos != null && mos >= 20 ? "teal" : mos != null && mos > 0 ? "default" : "loss",
        },
        {
          label: "P/E hiện tại / Mục tiêu",
          value: `${selected.pe != null ? `${fmtViNumber(selected.pe, 1)}x` : "—"} / ${fmtViNumber(targetPe, 1)}x`,
        },
        {
          label: "P/B · ROE",
          value: `${selected.pb != null ? `${fmtViNumber(selected.pb, 2)}x` : "—"} · ${selected.roe != null ? `${fmtViNumber(selected.roe, 1)}%` : "—"}`,
          tone: "teal",
        },
        {
          label: "Kịch bản Thận trọng – Lạc quan",
          value:
            valuation.scenarios.length >= 3
              ? `${Math.round(valuation.scenarios[0]!.fairValue).toLocaleString("vi-VN")} – ${Math.round(valuation.scenarios[2]!.fairValue).toLocaleString("vi-VN")}`
              : "—",
          tone: "mineral",
        },
      ],
      footerLeft: `aiinvest.cloud/tools/valuation?symbol=${selected.symbol}`,
      footerRight: `Tham chiếu nghiên cứu · g=${expectedGrowthPct}% · r=${requiredReturnPct}%`,
    })
  }

  // Football Field Valuation Bar coordinates
  const rangeBar = useMemo(() => {
    const currentPrice = Number(selected?.price ?? 0)
    if (!currentPrice || valuation.scenarios.length < 3) return null
    const bear = valuation.scenarios[0]!.fairValue
    const base = valuation.scenarios[1]!.fairValue
    const bull = valuation.scenarios[2]!.fairValue
    const minAxis = Math.min(bear, currentPrice) * 0.85
    const maxAxis = Math.max(bull, currentPrice) * 1.12
    const span = Math.max(1, maxAxis - minAxis)
    const pct = (val: number) => Math.max(2, Math.min(98, ((val - minAxis) / span) * 100))
    return {
      bearPct: pct(bear),
      basePct: pct(base),
      bullPct: pct(bull),
      pricePct: pct(currentPrice),
      bear,
      base,
      bull,
      currentPrice,
    }
  }, [selected?.price, valuation.scenarios])

  const verdictText =
    valuation.verdict === "UNDERVALUED"
      ? { label: "Chiết khấu hấp dẫn so với giả định", cls: "text-gain" }
      : valuation.verdict === "OVERVALUED"
        ? { label: "Cao hơn vùng định giá mục tiêu", cls: "text-loss" }
        : valuation.verdict === "FAIR"
          ? { label: "Gần vùng giá trị hợp lý", cls: "text-mineral" }
          : { label: "Thiếu dữ liệu P/E & P/B", cls: "text-muted" }

  const sectorDisplay = selected?.sector ? formatSectorName(selected.sector) : "HOSE"

  return (
    <div className="flex flex-col divide-y divide-line">
      {/* Row 1: Flat Ticker Selector & Live Snapshot Toolbar */}
      <div className="px-5 py-3 bg-paper/35 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-44 sm:w-52">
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
              placeholder="Gõ mã cổ phiếu HOSE…"
              className="h-8 w-full rounded-[6px] border border-line-strong bg-surface px-2.5 font-mono text-[12.5px] font-semibold text-ink outline-none focus:border-mineral"
            />
            {suggestions.length > 0 && (
              <div className="absolute left-0 right-0 top-9.5 z-40 rounded-[8px] border border-line-strong bg-surface shadow-xl overflow-hidden">
                {suggestions.map((item) => (
                  <button
                    key={item.symbol}
                    type="button"
                    onClick={() => selectStock(item.symbol)}
                    className="w-full px-3 py-2 text-left text-[12px] hover:bg-soft flex items-center justify-between gap-2"
                  >
                    <span className="font-mono font-semibold text-mineral">{item.symbol}</span>
                    <span className="truncate text-secondary">{item.name || item.symbol}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {quickSymbols.map((sym) => (
              <button
                key={sym}
                type="button"
                onClick={() => selectStock(sym)}
                className={`h-7.5 rounded-[5px] border px-2 font-mono text-[11.5px] font-semibold transition-colors ${
                  symbol === sym
                    ? "border-ink bg-raised text-ink"
                    : "border-transparent bg-surface/70 text-secondary hover:border-line hover:text-ink"
                }`}
              >
                {sym}
              </button>
            ))}
          </div>
        </div>

        {selected && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] font-mono tnum">
            <span className="font-sans text-secondary truncate max-w-[220px]">
              <strong className="font-mono text-ink mr-1.5">{selected.symbol}</strong>
              {selected.name || selected.symbol}
            </span>
            <span>
              Giá <strong className="text-ink">{fmtVndPrice(selected.price)}</strong>
            </span>
            <span>
              P/E <strong className="text-ink">{selected.pe != null ? `${fmtViNumber(selected.pe, 2)}x` : "—"}</strong>
            </span>
            <span>
              P/B <strong className="text-ink">{selected.pb != null ? `${fmtViNumber(selected.pb, 2)}x` : "—"}</strong>
            </span>
            <span>
              ROE <strong className="text-teal">{selected.roe != null ? `${fmtViNumber(selected.roe, 1)}%` : "—"}</strong>
            </span>
            <span className="hidden md:inline text-muted">{sectorDisplay}</span>
          </div>
        )}
      </div>

      {/* Row 2: Main 2-Column Frameless Workbench (Assumptions Left | Valuation & Football Field Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] divide-y lg:divide-y-0 lg:divide-x divide-line">
        {/* Left: Interactive Assumptions */}
        <section className="p-5 lg:p-6 space-y-5 bg-surface">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-line/80">
            <div>
              <h2 className="text-[14px] font-semibold text-ink">Tham số Định giá</h2>
              <p className="text-[11.5px] text-secondary">
                {valuation.isBankModel
                  ? "Tự động áp dụng mô hình Ngân hàng (Justified P/B theo ROE)"
                  : "Mô hình đa phương pháp: P/E, P/B, Graham & Chiết khấu 3 năm"}
              </p>
            </div>
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex h-7 items-center gap-1 rounded-[5px] border border-line px-2 text-[11.5px] text-secondary hover:border-ink hover:text-ink transition-colors shrink-0"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              <span>Mặc định</span>
            </button>
          </div>

          <div className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between text-[12.5px]">
                <label htmlFor="target-pe-range" className="font-medium text-ink">
                  P/E mục tiêu <span className="text-muted font-normal">(Ngành {fmtViNumber(sectorMedians.pe, 1)}x)</span>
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
            </div>

            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between text-[12.5px]">
                <label htmlFor="target-pb-range" className="font-medium text-ink">
                  P/B mục tiêu <span className="text-muted font-normal">(Ngành {fmtViNumber(sectorMedians.pb, 2)}x)</span>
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
            </div>

            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between text-[12.5px]">
                <label htmlFor="growth-range" className="font-medium text-ink">
                  Tăng trưởng lợi nhuận kỳ vọng (g)
                </label>
                <span className="font-mono font-bold text-ink tnum">{expectedGrowthPct}%/năm</span>
              </div>
              <input
                id="growth-range"
                type="range"
                min={0}
                max={25}
                step={1}
                value={expectedGrowthPct}
                onChange={(e) => setExpectedGrowthPct(Number(e.target.value))}
                className="w-full accent-[var(--color-mineral)]"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between text-[12.5px]">
                <label htmlFor="discount-range" className="font-medium text-ink">
                  Lợi suất kỳ vọng / Chi phí vốn (r)
                </label>
                <span className="font-mono font-bold text-ink tnum">{requiredReturnPct}%/năm</span>
              </div>
              <input
                id="discount-range"
                type="range"
                min={9}
                max={20}
                step={0.5}
                value={requiredReturnPct}
                onChange={(e) => setRequiredReturnPct(Number(e.target.value))}
                className="w-full accent-[var(--color-mineral)]"
              />
            </div>
          </div>

          {/* Implied Fundamentals Readout */}
          <dl className="grid grid-cols-2 border-t border-line pt-4 gap-4 text-[12px]">
            <div>
              <dt className="text-muted">EPS quy đổi (Giá ÷ P/E)</dt>
              <dd className="mt-0.5 font-mono text-[14px] font-semibold text-ink tnum">
                {fmtExactVnd(valuation.impliedEps)}
              </dd>
            </div>
            <div>
              <dt className="text-muted">BVPS quy đổi (Giá ÷ P/B)</dt>
              <dd className="mt-0.5 font-mono text-[14px] font-semibold text-ink tnum">
                {fmtExactVnd(valuation.impliedBvps)}
              </dd>
            </div>
          </dl>

          {valuation.isBankModel && (
            <p className="border-t border-line/80 pt-3 text-[11.5px] leading-relaxed text-secondary">
              Lưu ý nghiệp vụ: Do đặc thù đòn bẩy tiền gửi của ngành Ngân hàng, công thức Benjamin Graham được tự động thay thế bằng{" "}
              <strong className="text-ink font-medium">Justified P/B = (ROE − g) ÷ (r − g)</strong>.
            </p>
          )}
        </section>

        {/* Right: Valuation Output + Football Field Bar + Breakdown Table */}
        <section className="flex flex-col divide-y divide-line bg-surface">
          {/* Headline KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-line">
            <div className="px-5 py-4 lg:px-6">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                Giá trị hợp lý (Cơ sở)
              </div>
              <div className="mt-1 font-mono text-[24px] font-bold text-ink tnum leading-tight">
                {fmtExactVnd(valuation.blendedFairValue)}
              </div>
              <div className={`mt-1 text-[12px] font-medium ${verdictText.cls}`}>
                {verdictText.label}
              </div>
            </div>
            <div className="px-5 py-4 lg:px-6">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                Dư địa vs Giá hiện tại
              </div>
              <div
                className={`mt-1 font-mono text-[24px] font-bold tnum leading-tight ${
                  (valuation.upsidePct ?? 0) >= 0 ? "text-gain" : "text-loss"
                }`}
              >
                {fmtSignedPct(valuation.upsidePct, 1)}
              </div>
              <div className="mt-1 font-mono text-[11.5px] text-secondary tnum">
                Thị giá: {fmtVndPrice(selected?.price)}
              </div>
            </div>
            <div className="px-5 py-4 lg:px-6">
              <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                Biên an toàn (Margin of Safety)
              </div>
              {valuation.marginOfSafetyPct == null ? (
                <div className="mt-1 font-mono text-[24px] font-bold text-muted tnum leading-tight">
                  —
                </div>
              ) : valuation.marginOfSafetyPct > 0 ? (
                <div
                  className={`mt-1 font-mono text-[24px] font-bold tnum leading-tight ${
                    valuation.marginOfSafetyPct >= 20 ? "text-teal" : "text-ink"
                  }`}
                >
                  +{fmtViNumber(valuation.marginOfSafetyPct, 1)}%
                </div>
              ) : (
                <div className="mt-1 font-mono text-[20px] font-bold text-loss tnum leading-tight">
                  Không có
                </div>
              )}
              <div className="mt-1 text-[11.5px] text-secondary">
                {valuation.marginOfSafetyPct != null && valuation.marginOfSafetyPct >= 20
                  ? "Đạt chuẩn phòng thủ ≥ 20%"
                  : valuation.marginOfSafetyPct != null && valuation.marginOfSafetyPct > 0
                    ? "Dưới ngưỡng phòng thủ 20%"
                    : "Thị giá đang cao hơn giá hợp lý"}
              </div>
            </div>
          </div>

          {/* Football Field 3-Scenario Range Bar */}
          {rangeBar && (
            <div className="px-5 py-4 lg:px-6 space-y-3 bg-paper/25">
              <div className="flex flex-wrap items-baseline justify-between gap-2 text-[12px]">
                <span className="font-semibold text-ink">Dải định giá 3 kịch bản (Thận trọng · Cơ sở · Lạc quan)</span>
                <span className="font-mono text-secondary tnum">
                  {fmtExactVnd(rangeBar.bear)} — {fmtExactVnd(rangeBar.bull)}
                </span>
              </div>

              <div className="relative pt-6 pb-2">
                {/* Price pin */}
                <div
                  className="absolute top-0 -translate-x-1/2 flex flex-col items-center"
                  style={{ left: `${rangeBar.pricePct}%` }}
                >
                  <span className="rounded bg-ink px-1.5 py-0.5 font-mono text-[10px] font-semibold text-surface whitespace-nowrap tnum">
                    Giá HT {fmtVndPrice(rangeBar.currentPrice)}
                  </span>
                </div>

                {/* Track */}
                <div className="relative h-2.5 w-full rounded-full bg-soft overflow-hidden">
                  <div
                    className="absolute inset-y-0 rounded-full bg-mineral/35"
                    style={{
                      left: `${rangeBar.bearPct}%`,
                      width: `${Math.max(4, rangeBar.bullPct - rangeBar.bearPct)}%`,
                    }}
                  />
                  {/* Base marker */}
                  <div
                    className="absolute inset-y-0 w-[3px] bg-mineral"
                    style={{ left: `${rangeBar.basePct}%` }}
                  />
                  {/* Current price dot */}
                  <div
                    className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 h-3.5 w-3.5 rounded-full bg-ink border-2 border-surface"
                    style={{ left: `${rangeBar.pricePct}%` }}
                  />
                </div>

                <div className="mt-2 grid grid-cols-3 text-[11.5px] font-mono tnum">
                  <div>
                    <span className="text-muted">Thận trọng: </span>
                    <strong className="text-ink">{fmtExactVnd(rangeBar.bear)}</strong>
                  </div>
                  <div className="text-center">
                    <span className="text-muted">Cơ sở: </span>
                    <strong className="text-mineral">{fmtExactVnd(rangeBar.base)}</strong>
                  </div>
                  <div className="text-right">
                    <span className="text-muted">Lạc quan: </span>
                    <strong className="text-ink">{fmtExactVnd(rangeBar.bull)}</strong>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Method Breakdown Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[13px]">
              <thead>
                <tr className="border-b border-line bg-paper/45 text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                  <th scope="col" className="py-2 pl-5 pr-3 lg:pl-6">Phương pháp</th>
                  <th scope="col" className="py-2 px-3">Cơ sở tính</th>
                  <th scope="col" className="py-2 px-3 text-right">Giá hợp lý</th>
                  <th scope="col" className="py-2 pl-3 pr-5 lg:pr-6 text-right">So với giá HT</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/65">
                <tr>
                  <td className="py-2.5 pl-5 pr-3 lg:pl-6 font-medium text-ink">P/E mục tiêu</td>
                  <td className="py-2.5 px-3 font-mono text-[12px] text-secondary">
                    EPS × {fmtViNumber(targetPe, 1)}x
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-ink tnum">
                    {fmtExactVnd(valuation.peFairValue)}
                  </td>
                  <td className="py-2.5 pl-3 pr-5 lg:pr-6 text-right font-mono text-[12px] tnum">
                    {valuation.peFairValue && selected?.price
                      ? fmtSignedPct(((valuation.peFairValue - selected.price) / selected.price) * 100, 1)
                      : "—"}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pl-5 pr-3 lg:pl-6 font-medium text-ink">P/B mục tiêu</td>
                  <td className="py-2.5 px-3 font-mono text-[12px] text-secondary">
                    BVPS × {fmtViNumber(targetPb, 2)}x
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-ink tnum">
                    {fmtExactVnd(valuation.pbFairValue)}
                  </td>
                  <td className="py-2.5 pl-3 pr-5 lg:pr-6 text-right font-mono text-[12px] tnum">
                    {valuation.pbFairValue && selected?.price
                      ? fmtSignedPct(((valuation.pbFairValue - selected.price) / selected.price) * 100, 1)
                      : "—"}
                  </td>
                </tr>
                {valuation.isBankModel ? (
                  <tr>
                    <td className="py-2.5 pl-5 pr-3 lg:pl-6 font-medium text-ink">Justified P/B (Ngân hàng)</td>
                    <td className="py-2.5 px-3 font-mono text-[12px] text-secondary">
                      BVPS × {fmtViNumber(valuation.justifiedPbMultiple, 2)}x (từ ROE &amp; r)
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-ink tnum">
                      {fmtExactVnd(valuation.justifiedPbFairValue)}
                    </td>
                    <td className="py-2.5 pl-3 pr-5 lg:pr-6 text-right font-mono text-[12px] tnum">
                      {valuation.justifiedPbFairValue && selected?.price
                        ? fmtSignedPct(
                            ((valuation.justifiedPbFairValue - selected.price) / selected.price) * 100,
                            1,
                          )
                        : "—"}
                    </td>
                  </tr>
                ) : (
                  <>
                    <tr>
                      <td className="py-2.5 pl-5 pr-3 lg:pl-6 font-medium text-ink">Chỉ số Benjamin Graham</td>
                      <td className="py-2.5 px-3 font-mono text-[12px] text-secondary">
                        √(22,5 × EPS × BVPS)
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold text-ink tnum">
                        {fmtExactVnd(valuation.grahamFairValue)}
                      </td>
                      <td className="py-2.5 pl-3 pr-5 lg:pr-6 text-right font-mono text-[12px] tnum">
                        {valuation.grahamFairValue && selected?.price
                          ? fmtSignedPct(
                              ((valuation.grahamFairValue - selected.price) / selected.price) * 100,
                              1,
                            )
                          : "—"}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2.5 pl-5 pr-3 lg:pl-6 font-medium text-ink">Chiết khấu Tăng trưởng 3 năm</td>
                      <td className="py-2.5 px-3 font-mono text-[12px] text-secondary">
                        EPS(1+{expectedGrowthPct}%)³ × {fmtViNumber(targetPe, 1)} ÷ (1+{requiredReturnPct}%)³
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold text-ink tnum">
                        {fmtExactVnd(valuation.growthFairValue)}
                      </td>
                      <td className="py-2.5 pl-3 pr-5 lg:pr-6 text-right font-mono text-[12px] tnum">
                        {valuation.growthFairValue && selected?.price
                          ? fmtSignedPct(
                              ((valuation.growthFairValue - selected.price) / selected.price) * 100,
                              1,
                            )
                          : "—"}
                      </td>
                    </tr>
                  </>
                )}
              </tbody>
            </table>
          </div>

          {/* Action Bar */}
          <div className="px-5 py-3.5 lg:px-6 flex flex-wrap items-center gap-2 bg-paper/25">
            {authed ? (
              <NextLink
                href={`/research-chat?ticker=${encodeURIComponent(symbol)}`}
                className="btn-primary-tone inline-flex h-8 items-center gap-1.5 rounded-[6px] px-3 text-[12px] font-semibold"
              >
                <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Hỏi AI kiểm tra rủi ro {symbol}</span>
              </NextLink>
            ) : (
              <button
                type="button"
                onClick={() =>
                  openSoftAuthModal({
                    title: `Hỏi AI kiểm tra chất lượng lợi nhuận ${symbol}`,
                    description: `Tạo tài khoản miễn phí để nhận 750.000 token AI/tháng kiểm tra dòng tiền, khoản phải thu và rủi ro BCTC của ${symbol}.`,
                    nextPath: `/research-chat?ticker=${encodeURIComponent(symbol)}`,
                  })
                }
                className="btn-primary-tone inline-flex h-8 items-center gap-1.5 rounded-[6px] px-3 text-[12px] font-semibold"
              >
                <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Hỏi AI kiểm tra rủi ro {symbol}</span>
              </button>
            )}
            <NextLink
              href={`/stock/${encodeURIComponent(symbol)}`}
              className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-line bg-surface px-2.5 text-[12px] font-medium text-ink-2 hover:border-ink hover:text-ink transition-colors"
            >
              <span>Hồ sơ đầy đủ {symbol}</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </NextLink>
            <NextLink
              href={`/tools/backtest-compare?symbol=${encodeURIComponent(symbol)}`}
              className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-line bg-surface px-2.5 text-[12px] font-medium text-ink-2 hover:border-ink hover:text-ink transition-colors"
            >
              <span>Mô phỏng 1 tỷ {symbol}</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </NextLink>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadPng}
                disabled={!selected || valuation.blendedFairValue == null}
                className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-line bg-surface px-2.5 text-[12px] font-medium text-ink-2 hover:border-ink hover:text-ink disabled:opacity-45 transition-colors"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Tải ảnh PNG</span>
              </button>
              <button
                type="button"
                onClick={() => void handleCopyShare()}
                className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-line bg-surface px-2.5 text-[12px] text-secondary hover:text-ink transition-colors"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-gain" aria-hidden="true" />
                    <span className="text-gain">Đã chép link</span>
                  </>
                ) : (
                  <>
                    <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Chia sẻ</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* Row 3: 5x5 Sensitivity Matrix + Same-Sector Peer Switcher */}
      <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-line">
        {valuation.sensitivityGrid.length > 0 && (
          <section className="p-5 lg:p-6 space-y-3">
            <div>
              <h2 className="text-[14px] font-semibold text-ink">
                Ma trận Độ nhạy Giá hợp lý (5×5)
              </h2>
              <p className="text-[12px] text-secondary">
                {valuation.isBankModel
                  ? "Hàng: ROE dự phóng (%) · Cột: Chi phí vốn yêu cầu r (%)"
                  : "Hàng: Tăng trưởng EPS năm tới (%) · Cột: P/E mục tiêu (x)"}
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-center border-collapse font-mono text-[11.5px] tnum">
                <thead>
                  <tr className="border-b border-line text-muted">
                    <th scope="col" className="py-2 pr-2 text-left font-sans text-[11px] font-medium">
                      {valuation.isBankModel ? "ROE \\ r" : "g \\ P/E"}
                    </th>
                    {valuation.sensitivityCols.map((col) => (
                      <th key={col} scope="col" className="py-2 px-1.5 font-semibold text-ink-2">
                        {valuation.isBankModel ? `${col}%` : `${fmtViNumber(col, 1)}x`}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/60">
                  {valuation.sensitivityGrid.map((row, rIdx) => (
                    <tr key={valuation.sensitivityRows[rIdx]}>
                      <th scope="row" className="py-2 pr-2 text-left font-semibold text-ink-2 whitespace-nowrap">
                        {valuation.sensitivityRows[rIdx]}%
                      </th>
                      {row.map((cell, cIdx) => {
                        const isCenter = rIdx === 2 && cIdx === 2
                        const tone =
                          cell.upsidePct >= 15
                            ? "bg-gain/12 text-gain"
                            : cell.upsidePct <= -15
                              ? "bg-loss/10 text-loss"
                              : "text-ink"
                        return (
                          <td
                            key={`${rIdx}-${cIdx}`}
                            title={`Chênh lệch ${fmtSignedPct(cell.upsidePct, 1)} so với giá hiện tại`}
                            className={`py-2 px-1.5 ${tone} ${
                              isCenter ? "ring-1 ring-inset ring-ink font-bold" : ""
                            }`}
                          >
                            {Math.round(cell.fairValue).toLocaleString("vi-VN")}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Peer Quick-Switch Benchmarking */}
        <section className="p-5 lg:p-6 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <h2 className="text-[14px] font-semibold text-ink">
                Đối chiếu nhanh ngành {sectorDisplay}
              </h2>
              <p className="text-[12px] text-secondary">
                Bấm bất kỳ mã cùng ngành nào để chuyển ngay sang tính định giá
              </p>
            </div>
            <span className="font-mono text-[11px] text-muted tnum">
              {sameSectorPeers.length} mã
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-[12.5px]">
              <thead>
                <tr className="border-b border-line text-[10.5px] uppercase tracking-wider text-muted">
                  <th scope="col" className="py-2 pr-2">Mã</th>
                  <th scope="col" className="py-2 px-2 text-right">Giá</th>
                  <th scope="col" className="py-2 px-2 text-right">P/E</th>
                  <th scope="col" className="py-2 px-2 text-right">P/B</th>
                  <th scope="col" className="py-2 px-2 text-right">ROE</th>
                  <th scope="col" className="py-2 pl-2 text-right">Vốn hóa</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {sameSectorPeers.slice(0, 7).map((peer) => {
                  const active = peer.symbol.toUpperCase() === symbol
                  return (
                    <tr
                      key={peer.symbol}
                      onClick={() => selectStock(peer.symbol)}
                      className={`cursor-pointer transition-colors ${
                        active ? "bg-mineral/8 font-medium" : "hover:bg-soft/50"
                      }`}
                    >
                      <td className="py-2 pr-2 font-mono font-semibold text-mineral whitespace-nowrap">
                        {peer.symbol}
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-ink tnum whitespace-nowrap">
                        {fmtVndPrice(peer.price)}
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-ink tnum whitespace-nowrap">
                        {peer.pe != null ? `${fmtViNumber(peer.pe, 1)}x` : "—"}
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-ink tnum whitespace-nowrap">
                        {peer.pb != null ? `${fmtViNumber(peer.pb, 2)}x` : "—"}
                      </td>
                      <td className="py-2 px-2 text-right font-mono text-teal tnum whitespace-nowrap">
                        {peer.roe != null ? `${fmtViNumber(peer.roe, 1)}%` : "—"}
                      </td>
                      <td className="py-2 pl-2 text-right font-mono text-secondary tnum whitespace-nowrap">
                        {fmtVndCompact(peer.marketCap)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  )
}
