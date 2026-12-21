"use client"

import { useMemo, useState } from "react"
import NextLink from "next/link"
import { ArrowUpRight, Check, Download, Share2, Trophy } from "lucide-react"
import { stockApi } from "@/lib/api"
import { useResource } from "@/lib/api/use-resource"
import { downloadInstitutionalSharePng } from "@/lib/share-card-canvas"
import {
  computeBacktestSimulation,
  pickTopLiquidSymbols,
  type BacktestCandle,
} from "@/lib/tools/valuation-engine"
import {
  fmtSignedPct,
  fmtViNumber,
  fmtVndCompact,
  fmtVndPrice,
  formatDateVi,
  type AgentPortfolioBenchmark,
  type ScreenerUniverseItem,
} from "@/lib/seo/stock-seo-pure"

const CAPITAL_PRESETS = [
  { label: "100 triệu", value: 100_000_000 },
  { label: "500 triệu", value: 500_000_000 },
  { label: "1 tỷ ₫", value: 1_000_000_000 },
] as const
const SAVINGS_RATE_PRESETS = [4, 5, 6, 7, 8] as const
const PERIOD_PRESETS = [
  { id: "3M", label: "3 Tháng", sessions: 63 },
  { id: "6M", label: "6 Tháng", sessions: 126 },
  { id: "1Y", label: "1 Năm", sessions: 250 },
] as const

type PeriodId = (typeof PERIOD_PRESETS)[number]["id"]

function parseOhlcvResponse(raw: unknown): BacktestCandle[] {
  const arr = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as { data?: unknown[] } | null)?.data)
      ? (raw as { data: unknown[] }).data
      : Array.isArray((raw as { candles?: unknown[] } | null)?.candles)
        ? (raw as { candles: unknown[] }).candles
        : []

  const out: BacktestCandle[] = []
  for (const item of arr as Array<Record<string, unknown>>) {
    const close = Number(item.close ?? item.c)
    const rawDate = item.date ?? item.timestamp ?? item.time
    let dateStr = ""
    if (typeof rawDate === "string") {
      dateStr = rawDate.slice(0, 10)
    } else if (typeof rawDate === "number" && Number.isFinite(rawDate)) {
      const ms = rawDate > 1e12 ? rawDate : rawDate * 1000
      dateStr = new Date(ms).toISOString().slice(0, 10)
    }
    if (dateStr && Number.isFinite(close) && close > 0) {
      out.push({ date: dateStr, close })
    }
  }
  return out
}

export function BacktestCompareClient({
  stocks,
  initialSymbol,
  initialPeriod,
  initialCandles = [],
  initialBenchCandles = [],
  aiFund,
}: {
  stocks: ScreenerUniverseItem[]
  initialSymbol: string
  initialPeriod: PeriodId
  initialCandles?: BacktestCandle[]
  initialBenchCandles?: BacktestCandle[]
  aiFund: AgentPortfolioBenchmark | null
}) {
  const bySymbol = useMemo(() => {
    const map = new Map<string, ScreenerUniverseItem>()
    for (const s of stocks) map.set(s.symbol.toUpperCase(), s)
    return map
  }, [stocks])

  const quickTickers = useMemo(() => pickTopLiquidSymbols(stocks, 8), [stocks])
  const startSymbol = bySymbol.has(initialSymbol)
    ? initialSymbol
    : quickTickers[0] || stocks[0]?.symbol || ""

  const [symbol, setSymbol] = useState(startSymbol)
  const [inputVal, setInputVal] = useState(startSymbol)
  const [period, setPeriod] = useState<PeriodId>(initialPeriod)
  const [strategy, setStrategy] = useState<"lump_sum" | "dca_monthly">("lump_sum")
  const [capital, setCapital] = useState<number>(1_000_000_000)
  const [savingsRatePct, setSavingsRatePct] = useState<number>(6)
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const [copiedSummary, setCopiedSummary] = useState(false)

  const ohlcvRes = useResource(
    () => (symbol ? stockApi.ohlcv(symbol, { interval: "1D", limit: 320 }) : Promise.resolve([])),
    [symbol],
  )
  const vnIndexRes = useResource(
    () =>
      initialBenchCandles.length > 0
        ? Promise.resolve(null)
        : stockApi.ohlcv("VNINDEX", { interval: "1D", limit: 320 }).catch(() => null),
    [initialBenchCandles.length],
  )

  const candles = useMemo(() => {
    const fetched = parseOhlcvResponse(ohlcvRes.data)
    if (fetched.length >= 2) return fetched
    if (symbol === startSymbol && initialCandles.length >= 2) return initialCandles
    return fetched
  }, [ohlcvRes.data, symbol, startSymbol, initialCandles])

  const benchCandles = useMemo(() => {
    const fetched = parseOhlcvResponse(vnIndexRes.data)
    return fetched.length >= 2 ? fetched : initialBenchCandles
  }, [vnIndexRes.data, initialBenchCandles])

  const loading = ohlcvRes.loading && candles.length === 0

  const periodSpec = PERIOD_PRESETS.find((p) => p.id === period) ?? PERIOD_PRESETS[2]
  const summary = useMemo(
    () =>
      computeBacktestSimulation(
        candles,
        capital,
        periodSpec.sessions,
        strategy,
        benchCandles,
        savingsRatePct,
      ),
    [candles, capital, periodSpec.sessions, strategy, benchCandles, savingsRatePct],
  )

  const selected = bySymbol.get(symbol) ?? null

  const chooseSymbol = (next: string) => {
    const clean = next.trim().toUpperCase()
    if (!clean) return
    setSymbol(clean)
    setInputVal(clean)
    setHoverIdx(null)
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href)
      url.searchParams.set("symbol", clean)
      url.searchParams.set("period", period)
      window.history.replaceState({}, "", url.toString())
    }
  }

  const chartGeom = useMemo(() => {
    if (!summary || summary.points.length < 2) return null
    const W = 780
    const H = 240
    const padX = 10
    const padY = 18

    const allVals: number[] = []
    for (const p of summary.points) {
      allVals.push(p.navVnd, p.savingsNavVnd)
      if (p.benchmarkNavVnd != null) allVals.push(p.benchmarkNavVnd)
    }
    const minV = Math.min(...allVals)
    const maxV = Math.max(...allVals)
    const span = Math.max(1, maxV - minV)

    const toX = (i: number) => padX + (i / (summary.points.length - 1)) * (W - padX * 2)
    const toY = (v: number) => padY + ((maxV - v) / span) * (H - padY * 2)

    const pts = summary.points.map((p, i) => ({
      x: toX(i),
      y: toY(p.navVnd),
      sy: toY(p.savingsNavVnd),
      by: p.benchmarkNavVnd != null ? toY(p.benchmarkNavVnd) : null,
      ...p,
    }))

    const stockLine = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")
    const savingsLine = pts.map((p) => `${p.x.toFixed(1)},${p.sy.toFixed(1)}`).join(" ")
    const benchPts = pts.filter((p) => p.by != null)
    const benchLine =
      benchPts.length >= 2
        ? benchPts.map((p) => `${p.x.toFixed(1)},${p.by!.toFixed(1)}`).join(" ")
        : null
    const areaPath = `M ${pts[0]!.x.toFixed(1)},${pts[0]!.y.toFixed(1)} L ${pts
      .slice(1)
      .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(" L ")} L ${pts[pts.length - 1]!.x.toFixed(1)},${(H - padY).toFixed(1)} L ${pts[0]!.x.toFixed(1)},${(H - padY).toFixed(1)} Z`

    return { W, H, pts, stockLine, savingsLine, benchLine, areaPath, minV, maxV }
  }, [summary])

  const activePoint =
    chartGeom && hoverIdx != null && chartGeom.pts[hoverIdx]
      ? chartGeom.pts[hoverIdx]
      : chartGeom
        ? chartGeom.pts[chartGeom.pts.length - 1]
        : null

  const handleCopySocial = async () => {
    if (!summary) return
    const shareUrl =
      typeof window !== "undefined"
        ? window.location.href
        : `https://aiinvest.cloud/tools/backtest-compare?symbol=${symbol}&period=${period}`
    const stratLabel = strategy === "dca_monthly" ? "tích sản định kỳ hàng tháng" : "giải ngân 1 lần"
    const text = `Mô phỏng ${stratLabel} tổng ${fmtVndCompact(capital)} vào ${symbol} (${formatDateVi(summary.startDate)} → ${formatDateVi(summary.endDate)}): đạt ${fmtVndCompact(summary.endingCapitalVnd)} (${fmtSignedPct(summary.totalReturnPct)}, CAGR ${fmtSignedPct(summary.cagrPct, 1)}/năm, MaxDD ${fmtSignedPct(summary.maxDrawdownPct)}). Xem trên AIInvest: ${shareUrl}`
    try {
      await navigator.clipboard.writeText(text)
      setCopiedSummary(true)
      window.setTimeout(() => setCopiedSummary(false), 2400)
    } catch {
      // Ignore clipboard permission errors
    }
  }

  const handleDownloadPng = () => {
    if (!summary) return
    const stratLabel = strategy === "dca_monthly" ? "Tích sản định kỳ (DCA)" : "Giải ngân 1 lần"
    downloadInstitutionalSharePng({
      filename: `aiinvest-backtest-${symbol}-${period.toLowerCase()}`,
      kicker: `MÔ PHỎNG LỊCH SỬ HOSE · ${periodSpec.label.toUpperCase()}`,
      title: `${symbol} · ${fmtVndCompact(summary.endingCapitalVnd)}`,
      subtitle: `${stratLabel} tổng ${fmtVndCompact(capital)} (${formatDateVi(summary.startDate)} → ${formatDateVi(summary.endDate)})`,
      headlineLabel: "Tổng tỷ suất",
      headlineValue: fmtSignedPct(summary.totalReturnPct),
      headlineTone: summary.totalReturnPct >= 0 ? "gain" : "loss",
      subHeadline: `CAGR ${fmtSignedPct(summary.cagrPct, 1)}/năm`,
      metrics: [
        {
          label: "Lãi / lỗ ròng",
          value: `${summary.netProfitVnd >= 0 ? "+" : ""}${fmtVndCompact(summary.netProfitVnd)}`,
          tone: summary.netProfitVnd >= 0 ? "gain" : "loss",
        },
        {
          label: "Max Drawdown",
          value: fmtSignedPct(summary.maxDrawdownPct),
          tone: "loss",
        },
        {
          label: `Vs Tiết kiệm ${savingsRatePct}%`,
          value: fmtSignedPct(summary.alphaVsSavingsPct, 1),
          tone: summary.alphaVsSavingsPct >= 0 ? "teal" : "loss",
        },
        {
          label: "Giá vốn bình quân",
          value: fmtVndPrice(summary.avgCostPrice),
          tone: "mineral",
        },
      ],
      footerLeft: `aiinvest.cloud/tools/backtest-compare?symbol=${symbol}&period=${period}`,
      footerRight: `${summary.sessions} phiên HOSE · Chỉ phục vụ tham chiếu lịch sử`,
    })
  }

  const isPositive = (summary?.totalReturnPct ?? 0) >= 0
  const strokeColor = isPositive ? "var(--color-gain)" : "var(--color-loss)"

  return (
    <div className="flex flex-col divide-y divide-line">
      {/* Row 1: Compact Institutional Controls Bar */}
      <div className="px-5 py-3 bg-paper/35 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              chooseSymbol(inputVal)
            }}
            className="flex items-center gap-1.5"
          >
            <label htmlFor="backtest-symbol" className="sr-only">
              Mã cổ phiếu HOSE
            </label>
            <input
              id="backtest-symbol"
              value={inputVal}
              onChange={(e) => setInputVal(e.target.value.toUpperCase())}
              maxLength={5}
              placeholder="Nhập mã CP…"
              className="h-8 w-24 rounded-[6px] border border-line-strong bg-surface px-2.5 font-mono text-[12.5px] font-semibold text-ink outline-none focus:border-mineral"
            />
            <button
              type="submit"
              className="btn-primary-tone h-8 rounded-[6px] px-3 text-[12px] font-semibold"
            >
              Chạy
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-1">
            {quickTickers.map((sym) => (
              <button
                key={sym}
                type="button"
                onClick={() => chooseSymbol(sym)}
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

        <div className="flex flex-wrap items-center gap-2">
          {/* Lump-sum vs Monthly DCA toggle */}
          <div
            role="tablist"
            aria-label="Chiến lược giải ngân"
            className="inline-flex rounded-[6px] border border-line bg-surface p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={strategy === "lump_sum"}
              onClick={() => setStrategy("lump_sum")}
              className={`h-7 rounded-[4px] px-2.5 text-[11.5px] font-medium transition-colors ${
                strategy === "lump_sum"
                  ? "bg-raised text-ink font-semibold"
                  : "text-secondary hover:text-ink"
              }`}
            >
              Giải ngân 1 lần
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={strategy === "dca_monthly"}
              onClick={() => setStrategy("dca_monthly")}
              className={`h-7 rounded-[4px] px-2.5 text-[11.5px] font-medium transition-colors ${
                strategy === "dca_monthly"
                  ? "bg-raised text-ink font-semibold"
                  : "text-secondary hover:text-ink"
              }`}
            >
              Tích sản định kỳ (DCA)
            </button>
          </div>

          <div className="inline-flex rounded-[6px] border border-line bg-surface p-0.5">
            {CAPITAL_PRESETS.map((cap) => (
              <button
                key={cap.value}
                type="button"
                onClick={() => setCapital(cap.value)}
                className={`h-7 rounded-[4px] px-2 text-[11.5px] font-mono tnum transition-colors ${
                  capital === cap.value
                    ? "bg-raised text-ink font-semibold"
                    : "text-secondary hover:text-ink"
                }`}
              >
                {cap.label}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-[6px] border border-line bg-surface p-0.5">
            {PERIOD_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setPeriod(p.id)
                  setHoverIdx(null)
                }}
                className={`h-7 rounded-[4px] px-2 text-[11.5px] font-medium transition-colors ${
                  period === p.id
                    ? "bg-raised text-ink font-semibold"
                    : "text-secondary hover:text-ink"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <label className="inline-flex items-center gap-1.5 rounded-[6px] border border-line bg-surface px-2 h-8 text-[11.5px] text-secondary">
            <span>Tiết kiệm</span>
            <select
              aria-label="Lãi suất gửi tiết kiệm tham chiếu"
              value={savingsRatePct}
              onChange={(e) => setSavingsRatePct(Number(e.target.value))}
              className="bg-transparent font-mono font-semibold text-ink outline-none cursor-pointer"
            >
              {SAVINGS_RATE_PRESETS.map((rate) => (
                <option key={rate} value={rate} className="bg-surface text-ink">
                  {rate}%/năm
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {/* Row 2: Main Chart + Quant Metrics | 12 AI Agents Benchmark */}
      {loading ? (
        <div className="p-8 bg-surface space-y-3">
          <div className="h-5 w-64 rounded bg-soft relative overflow-hidden">
            <span className="skeleton-shimmer" />
          </div>
          <div className="h-60 w-full rounded bg-paper relative overflow-hidden">
            <span className="skeleton-shimmer" />
          </div>
        </div>
      ) : !summary || !chartGeom ? (
        <div className="p-10 text-center text-[13px] text-secondary bg-surface">
          Chưa đủ chuỗi nến lịch sử cho mã <strong className="font-mono text-ink">{symbol}</strong>.
          {quickTickers.length > 0 && ` Thử chọn ${quickTickers.slice(0, 4).join(", ")} ở thanh trên.`}
        </div>
      ) : (
        <>
          {/* Full-width 8-Metric Institutional Performance Strip */}
          <dl className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 divide-x divide-y lg:divide-y-0 divide-line bg-surface">
            <div className="px-3.5 py-3 min-w-0">
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted truncate">Tài sản cuối kỳ</dt>
              <dd className="mt-0.5 font-mono text-[13px] font-bold text-ink tnum whitespace-nowrap">
                {fmtVndCompact(summary.endingCapitalVnd)}
              </dd>
            </div>
            <div className="px-3.5 py-3 min-w-0">
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted truncate">Tổng tỷ suất</dt>
              <dd
                className={`mt-0.5 font-mono text-[13px] font-bold tnum whitespace-nowrap ${
                  isPositive ? "text-gain" : "text-loss"
                }`}
              >
                {fmtSignedPct(summary.totalReturnPct)}
              </dd>
            </div>
            <div className="px-3.5 py-3 min-w-0">
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted truncate">CAGR / năm</dt>
              <dd
                className={`mt-0.5 font-mono text-[13px] font-semibold tnum whitespace-nowrap ${
                  summary.cagrPct >= 0 ? "text-gain" : "text-loss"
                }`}
              >
                {fmtSignedPct(summary.cagrPct, 1)}
              </dd>
            </div>
            <div className="px-3.5 py-3 min-w-0">
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted truncate">Max Drawdown</dt>
              <dd className="mt-0.5 font-mono text-[13px] font-semibold text-loss tnum whitespace-nowrap">
                {fmtSignedPct(summary.maxDrawdownPct)}
              </dd>
            </div>
            <div className="px-3.5 py-3 min-w-0">
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted truncate">Giá vốn BQ</dt>
              <dd className="mt-0.5 font-mono text-[13px] font-semibold text-ink tnum whitespace-nowrap">
                {fmtVndPrice(summary.avgCostPrice)}
              </dd>
            </div>
            <div className="px-3.5 py-3 min-w-0">
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted truncate">Biến động năm</dt>
              <dd className="mt-0.5 font-mono text-[13px] font-semibold text-ink tnum whitespace-nowrap">
                {fmtViNumber(summary.annualizedVolatilityPct, 1)}%
              </dd>
            </div>
            <div className="px-3.5 py-3 min-w-0">
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted truncate">Phiên tăng giá</dt>
              <dd className="mt-0.5 font-mono text-[13px] font-semibold text-ink tnum whitespace-nowrap">
                {fmtViNumber(summary.winDayPct, 1)}%
              </dd>
            </div>
            <div className="px-3.5 py-3 min-w-0">
              <dt className="text-[10px] font-semibold uppercase tracking-wider text-muted truncate">
                Vs Tiết kiệm {savingsRatePct}%
              </dt>
              <dd
                className={`mt-0.5 font-mono text-[13px] font-semibold tnum whitespace-nowrap ${
                  summary.alphaVsSavingsPct >= 0 ? "text-gain" : "text-loss"
                }`}
              >
                {fmtSignedPct(summary.alphaVsSavingsPct, 1)}
              </dd>
            </div>
          </dl>

          <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] divide-y lg:divide-y-0 lg:divide-x divide-line bg-surface">
            {/* Left: Interactive Multi-Series SVG Equity Curve */}
            <section className="p-5 lg:p-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <h2 className="text-[14.5px] font-semibold text-ink">
                    {symbol} {selected?.name ? `— ${selected.name}` : ""}{" "}
                    <span className="font-normal text-secondary">
                      ({strategy === "dca_monthly" ? "Tích sản hàng tháng" : "Giải ngân 1 lần"})
                    </span>
                  </h2>
                  {activePoint && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[12px] tnum text-secondary">
                      <span>{formatDateVi(activePoint.date)}</span>
                      <span>
                        NAV <strong className="text-ink">{fmtVndCompact(activePoint.navVnd)}</strong>
                      </span>
                      <span className={activePoint.returnPct >= 0 ? "text-gain font-semibold" : "text-loss font-semibold"}>
                        {fmtSignedPct(activePoint.returnPct)}
                      </span>
                      <span>
                        Tiết kiệm {savingsRatePct}%:{" "}
                        <strong className="text-ink-2">{fmtVndCompact(activePoint.savingsNavVnd)}</strong>
                      </span>
                      {activePoint.drawdownPct < -0.5 && (
                        <span className="text-loss">DD {fmtSignedPct(activePoint.drawdownPct, 1)}</span>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadPng}
                    className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-line bg-surface px-2.5 text-[12px] font-medium text-ink-2 hover:border-ink hover:text-ink transition-colors"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Tải ảnh PNG</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopySocial()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-line bg-surface px-2.5 text-[12px] font-medium text-secondary hover:border-ink hover:text-ink transition-colors"
                  >
                    {copiedSummary ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-gain" aria-hidden="true" />
                        <span className="text-gain">Đã chép tóm tắt</span>
                      </>
                    ) : (
                      <>
                        <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Chép kết quả chia sẻ</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="relative">
                <svg
                  viewBox={`0 0 ${chartGeom.W} ${chartGeom.H}`}
                  className="w-full h-60 select-none"
                  role="img"
                  aria-label={`Đường cong tài sản mô phỏng đầu tư vào ${symbol}`}
                  onMouseLeave={() => setHoverIdx(null)}
                  onMouseMove={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect()
                    if (rect.width <= 0) return
                    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
                    setHoverIdx(Math.round(ratio * (chartGeom.pts.length - 1)))
                  }}
                >
                  <defs>
                    <linearGradient id="bt-equity-fill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor={strokeColor} stopOpacity="0.18" />
                      <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
                    </linearGradient>
                  </defs>

                  <path d={chartGeom.areaPath} fill="url(#bt-equity-fill)" />

                  {/* Savings 6%/yr reference line */}
                  <polyline
                    fill="none"
                    stroke="var(--color-muted)"
                    strokeWidth="1.4"
                    strokeDasharray="4 4"
                    points={chartGeom.savingsLine}
                  />

                  {/* Optional VN-Index benchmark */}
                  {chartGeom.benchLine && (
                    <polyline
                      fill="none"
                      stroke="var(--color-mineral)"
                      strokeWidth="1.6"
                      strokeDasharray="2 3"
                      points={chartGeom.benchLine}
                    />
                  )}

                  {/* Stock Equity Curve */}
                  <polyline
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth="2.2"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    points={chartGeom.stockLine}
                  />

                  {hoverIdx != null && chartGeom.pts[hoverIdx] && (
                    <>
                      <line
                        x1={chartGeom.pts[hoverIdx]!.x}
                        x2={chartGeom.pts[hoverIdx]!.x}
                        y1={12}
                        y2={chartGeom.H - 12}
                        stroke="var(--color-line-strong)"
                        strokeDasharray="3 3"
                        strokeWidth="1"
                      />
                      <circle
                        cx={chartGeom.pts[hoverIdx]!.x}
                        cy={chartGeom.pts[hoverIdx]!.y}
                        r="4.5"
                        fill={strokeColor}
                        stroke="var(--color-surface)"
                        strokeWidth="2"
                      />
                    </>
                  )}
                </svg>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-muted tnum">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="inline-flex items-center gap-1.5 text-ink-2">
                      <span className="h-0.5 w-3.5 inline-block" style={{ backgroundColor: strokeColor }} />
                      {symbol}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="h-0.5 w-3.5 inline-block border-t border-dashed border-muted" />
                      Tiết kiệm {savingsRatePct}%/năm ({fmtVndCompact(summary.savingsEndingVnd)})
                    </span>
                    {chartGeom.benchLine && summary.benchmarkReturnPct != null && (
                      <span className="inline-flex items-center gap-1.5 text-mineral">
                        <span className="h-0.5 w-3.5 inline-block border-t border-dashed border-mineral" />
                        VN-Index ({fmtSignedPct(summary.benchmarkReturnPct, 1)})
                      </span>
                    )}
                  </div>
                  <span>
                    {formatDateVi(summary.startDate)} → {formatDateVi(summary.endDate)} ({summary.sessions} phiên)
                  </span>
                </div>
              </div>
            </section>

            {/* Right: Institutional Benchmark & 12 AI Agents Comparison */}
            <aside className="p-5 lg:p-6 flex flex-col justify-between space-y-5 bg-paper/20">
              <div className="space-y-4">
                <div className="border-b border-line/80 pb-2.5">
                  <h3 className="text-[14px] font-semibold text-ink">
                    Đối chiếu Quản trị Rủi ro cùng Quỹ 12 AI Agents
                  </h3>
                  <p className="mt-1 text-[12px] leading-relaxed text-secondary">
                    Nắm giữ đơn lẻ <strong className="font-mono text-ink">{symbol}</strong> chịu mức sụt giảm tối đa{" "}
                    <strong className="font-mono text-loss">{fmtSignedPct(summary.maxDrawdownPct)}</strong> (phiên xấu nhất{" "}
                    <strong className="font-mono text-loss">{fmtSignedPct(summary.worstDayPct)}</strong>). Quỹ mẫu 12 AI Agents vận hành kỷ luật cắt lỗ và kiểm soát tỷ trọng tự động trên sàn HOSE.
                  </p>
                </div>

                {aiFund && (
                  <dl className="divide-y divide-line/70 text-[12.5px]">
                    <div className="py-2 flex items-center justify-between">
                      <dt className="text-secondary">NAV Quỹ mẫu 12 AI (vốn gốc 1 tỷ)</dt>
                      <dd className="font-mono font-semibold text-ink tnum">{fmtVndCompact(aiFund.navVnd)}</dd>
                    </div>
                    <div className="py-2 flex items-center justify-between">
                      <dt className="text-secondary">Tỷ suất tích lũy công khai</dt>
                      <dd
                        className={`font-mono font-semibold tnum ${
                          (aiFund.totalReturnPct ?? 0) >= 0 ? "text-gain" : "text-loss"
                        }`}
                      >
                        {fmtSignedPct(aiFund.totalReturnPct)}
                      </dd>
                    </div>
                    <div className="py-2 flex items-center justify-between">
                      <dt className="text-secondary">Vị thế đang nắm giữ</dt>
                      <dd className="font-mono font-semibold text-mineral">
                        {aiFund.holdings.length > 0 ? aiFund.holdings.join(" · ") : "100% tiền mặt"}
                      </dd>
                    </div>
                  </dl>
                )}

                <dl className="divide-y divide-line/70 border-t border-line/80 pt-2 text-[12px]">
                  <div className="py-1.5 flex items-center justify-between">
                    <dt className="text-muted">Số cổ phiếu tích lũy ({symbol})</dt>
                    <dd className="font-mono text-ink tnum">{Math.round(summary.totalShares).toLocaleString("vi-VN")} CP</dd>
                  </div>
                  <div className="py-1.5 flex items-center justify-between">
                    <dt className="text-muted">Lãi / lỗ ròng quy đổi</dt>
                    <dd className={`font-mono font-semibold tnum ${isPositive ? "text-gain" : "text-loss"}`}>
                      {summary.netProfitVnd >= 0 ? "+" : ""}
                      {fmtVndCompact(summary.netProfitVnd)}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="space-y-2 pt-2">
                <NextLink
                  href="/arena"
                  className="btn-primary-tone w-full inline-flex h-9 items-center justify-center gap-1.5 rounded-[6px] px-3 text-[12.5px] font-semibold"
                >
                  <Trophy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Thi đấu 1 tỷ cùng 12 AI Agents</span>
                </NextLink>
                <NextLink
                  href={`/stock/${encodeURIComponent(symbol)}`}
                  className="w-full inline-flex h-8.5 items-center justify-center gap-1 rounded-[6px] border border-line bg-surface px-3 text-[12px] font-medium text-ink-2 hover:border-ink hover:text-ink transition-colors"
                >
                  <span>Xem hồ sơ BCTC &amp; 7-Factor {symbol}</span>
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </NextLink>
              </div>
            </aside>
          </div>
        </>
      )}
    </div>
  )
}
