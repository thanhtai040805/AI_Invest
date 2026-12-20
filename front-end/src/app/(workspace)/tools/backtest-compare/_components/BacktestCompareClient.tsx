"use client"

import { useMemo, useState } from "react"
import NextLink from "next/link"
import { ArrowUpRight, Check, Cpu, Share2, Trophy } from "lucide-react"
import { stockApi } from "@/lib/api"
import { useResource } from "@/lib/api/use-resource"
import {
  computeBuyAndHoldBacktest,
  type BacktestCandle,
} from "@/lib/tools/valuation-engine"
import {
  fmtSignedPct,
  fmtVndCompact,
  fmtVndPrice,
  formatDateVi,
  type AgentPortfolioBenchmark,
  type ScreenerUniverseItem,
} from "@/lib/seo/stock-seo-pure"

const SAMPLE_TICKERS = ["FPT", "HPG", "VCB", "PTB", "MBB", "MWG", "SSI", "VNM"] as const
const CAPITAL_PRESETS = [
  { label: "100 triệu", value: 100_000_000 },
  { label: "500 triệu", value: 500_000_000 },
  { label: "1 tỷ ₫", value: 1_000_000_000 },
] as const
const PERIOD_PRESETS = [
  { id: "3M", label: "3 Tháng (~63 phiên)", sessions: 63 },
  { id: "6M", label: "6 Tháng (~126 phiên)", sessions: 126 },
  { id: "1Y", label: "1 Năm (~250 phiên)", sessions: 250 },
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
  aiFund,
}: {
  stocks: ScreenerUniverseItem[]
  initialSymbol: string
  initialPeriod: PeriodId
  aiFund: AgentPortfolioBenchmark | null
}) {
  const bySymbol = useMemo(() => {
    const map = new Map<string, ScreenerUniverseItem>()
    for (const s of stocks) map.set(s.symbol.toUpperCase(), s)
    return map
  }, [stocks])

  const [symbol, setSymbol] = useState(
    bySymbol.has(initialSymbol) ? initialSymbol : stocks[0]?.symbol || "FPT",
  )
  const [inputVal, setInputVal] = useState(
    bySymbol.has(initialSymbol) ? initialSymbol : stocks[0]?.symbol || "FPT",
  )
  const [period, setPeriod] = useState<PeriodId>(initialPeriod)
  const [capital, setCapital] = useState<number>(1_000_000_000)
  const [copiedSummary, setCopiedSummary] = useState(false)

  const ohlcvRes = useResource(
    () => stockApi.ohlcv(symbol, { interval: "1D", limit: 320 }),
    [symbol],
  )
  const candles = useMemo(() => parseOhlcvResponse(ohlcvRes.data), [ohlcvRes.data])
  const loading = ohlcvRes.loading && candles.length === 0

  const periodSpec = PERIOD_PRESETS.find((p) => p.id === period) ?? PERIOD_PRESETS[2]
  const summary = useMemo(
    () => computeBuyAndHoldBacktest(candles, capital, periodSpec.sessions),
    [candles, capital, periodSpec.sessions],
  )

  const selected = bySymbol.get(symbol) ?? null

  const chooseSymbol = (next: string) => {
    const clean = next.trim().toUpperCase()
    if (!clean) return
    setSymbol(clean)
    setInputVal(clean)
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href)
      url.searchParams.set("symbol", clean)
      url.searchParams.set("period", period)
      window.history.replaceState({}, "", url.toString())
    }
  }

  const chartPath = useMemo(() => {
    if (!summary || summary.points.length < 2) return null
    const W = 760
    const H = 220
    const padX = 12
    const padY = 18
    const navs = summary.points.map((p) => p.navVnd)
    const minV = Math.min(...navs, capital)
    const maxV = Math.max(...navs, capital)
    const span = Math.max(1, maxV - minV)

    const coords = summary.points.map((p, i) => {
      const x = padX + (i / (summary.points.length - 1)) * (W - padX * 2)
      const y = padY + ((maxV - p.navVnd) / span) * (H - padY * 2)
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })

    const baseLineY = padY + ((maxV - capital) / span) * (H - padY * 2)
    const areaPath = `M ${coords[0]} L ${coords.slice(1).join(" L ")} L ${(W - padX).toFixed(1)},${(H - padY).toFixed(1)} L ${padX.toFixed(1)},${(H - padY).toFixed(1)} Z`

    return {
      W,
      H,
      linePoints: coords.join(" "),
      areaPath,
      baseLineY,
      minV,
      maxV,
    }
  }, [summary, capital])

  const handleCopySocial = async () => {
    if (!summary) return
    const shareUrl =
      typeof window !== "undefined"
        ? window.location.href
        : `https://aiinvest.cloud/tools/backtest-compare?symbol=${symbol}&period=${period}`
    const text = `Nếu bỏ ${fmtVndCompact(capital)} vào ${symbol} từ ${formatDateVi(summary.startDate)} đến ${formatDateVi(summary.endDate)}: còn ${fmtVndCompact(summary.endingCapitalVnd)} (${fmtSignedPct(summary.totalReturnPct)}, MaxDD ${fmtSignedPct(summary.maxDrawdownPct)}). Xem chi tiết & so kè 12 AI Agents trên AIInvest: ${shareUrl}`
    try {
      await navigator.clipboard.writeText(text)
      setCopiedSummary(true)
      window.setTimeout(() => setCopiedSummary(false), 2400)
    } catch {
      // Ignore clipboard permission errors
    }
  }

  const isPositive = (summary?.totalReturnPct ?? 0) >= 0
  const strokeColor = isPositive ? "var(--color-gain)" : "var(--color-loss)"

  return (
    <div className="space-y-6">
      {/* Controls Bar */}
      <section className="rounded-[12px] border border-line bg-surface p-5 space-y-4">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[240px_1fr_auto] lg:items-center">
          <form
            onSubmit={(e) => {
              e.preventDefault()
              chooseSymbol(inputVal)
            }}
            className="flex items-center gap-2"
          >
            <label htmlFor="backtest-symbol" className="sr-only">
              Mã cổ phiếu HOSE
            </label>
            <input
              id="backtest-symbol"
              value={inputVal}
              onChange={(e) => setInputVal(e.target.value.toUpperCase())}
              maxLength={5}
              placeholder="FPT, HPG..."
              className="h-9.5 w-full rounded-[8px] border border-line-strong bg-paper px-3 font-mono text-[13px] font-semibold text-ink outline-none focus:border-mineral"
            />
            <button
              type="submit"
              className="btn-primary-tone h-9.5 shrink-0 rounded-[8px] px-3.5 text-[12.5px] font-semibold"
            >
              Tính
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-1.5">
            {SAMPLE_TICKERS.map((sym) => (
              <button
                key={sym}
                type="button"
                onClick={() => chooseSymbol(sym)}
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

          <div className="flex flex-wrap items-center gap-1.5">
            {CAPITAL_PRESETS.map((cap) => (
              <button
                key={cap.value}
                type="button"
                onClick={() => setCapital(cap.value)}
                className={`h-8 rounded-[6px] border px-2.5 text-[12px] font-medium transition-colors ${
                  capital === cap.value
                    ? "border-ink bg-raised text-ink font-semibold"
                    : "border-line bg-paper text-secondary hover:text-ink"
                }`}
              >
                {cap.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3.5">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Khung thời gian mô phỏng">
            {PERIOD_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                role="tab"
                aria-selected={period === p.id}
                onClick={() => setPeriod(p.id)}
                className={`h-8 rounded-[6px] border px-3 text-[12px] font-medium transition-colors ${
                  period === p.id
                    ? "border-mineral bg-mineral/12 text-mineral font-semibold"
                    : "border-line bg-paper text-secondary hover:text-ink"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          {summary && (
            <button
              type="button"
              onClick={() => void handleCopySocial()}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-line-strong bg-paper px-3 text-[12px] font-medium text-ink hover:bg-soft transition-colors"
            >
              {copiedSummary ? (
                <>
                  <Check className="h-3.5 w-3.5 text-gain" aria-hidden="true" />
                  <span className="text-gain">Đã chép tóm tắt chia sẻ</span>
                </>
              ) : (
                <>
                  <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Chép kết quả chia sẻ FB/Zalo</span>
                </>
              )}
            </button>
          )}
        </div>
      </section>

      {/* KPIs + SVG Equity Curve */}
      {loading ? (
        <div className="rounded-[12px] border border-line bg-surface p-8 text-center text-[13px] text-secondary">
          Đang nạp lịch sử giá đóng cửa HOSE cho mã {symbol}…
        </div>
      ) : !summary || !chartPath ? (
        <div className="rounded-[12px] border border-line bg-surface p-8 text-center text-[13px] text-secondary">
          Chưa đủ chuỗi nến lịch sử cho mã <strong className="font-mono text-ink">{symbol}</strong>. Hãy thử mã thanh khoản cao như FPT, HPG, VCB, PTB.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
          <section className="rounded-[12px] border border-line bg-surface p-5 space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2 className="text-[16px] font-semibold text-ink">
                  {symbol} {selected?.name ? `— ${selected.name}` : ""}
                </h2>
                <p className="text-[12px] text-secondary font-mono tnum">
                  {formatDateVi(summary.startDate)} → {formatDateVi(summary.endDate)} ({summary.sessions} phiên giao dịch)
                </p>
              </div>
              <div className="text-right">
                <div className="font-mono text-[22px] font-bold text-ink tnum">
                  {fmtVndCompact(summary.endingCapitalVnd)}
                </div>
                <div
                  className={`font-mono text-[13px] font-semibold tnum ${
                    isPositive ? "text-gain" : "text-loss"
                  }`}
                >
                  {fmtSignedPct(summary.totalReturnPct)} (vốn gốc {fmtVndCompact(capital)})
                </div>
              </div>
            </div>

            <div className="rounded-[10px] border border-line bg-paper/75 p-3">
              <svg
                viewBox={`0 0 ${chartPath.W} ${chartPath.H}`}
                className="w-full h-56 overflow-visible"
                role="img"
                aria-label={`Biểu đồ đường cong tài sản khi đầu tư vào ${symbol}`}
              >
                <defs>
                  <linearGradient id="bt-fill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={strokeColor} stopOpacity="0.22" />
                    <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
                  </linearGradient>
                </defs>
                <line
                  x1="12"
                  x2={chartPath.W - 12}
                  y1={chartPath.baseLineY}
                  y2={chartPath.baseLineY}
                  stroke="var(--color-line-strong)"
                  strokeDasharray="4 4"
                  strokeWidth="1"
                />
                <path d={chartPath.areaPath} fill="url(#bt-fill)" />
                <polyline
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth="2.2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  points={chartPath.linePoints}
                />
              </svg>
              <div className="mt-1 flex items-center justify-between font-mono text-[11px] text-muted tnum">
                <span>Đáy kỳ: {fmtVndCompact(chartPath.minV)}</span>
                <span>Mốc hòa vốn: {fmtVndCompact(capital)}</span>
                <span>Đỉnh kỳ: {fmtVndCompact(chartPath.maxV)}</span>
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-[8px] border border-line bg-paper/60 p-3">
                <dt className="text-[11px] text-muted">Giá đầu / cuối kỳ</dt>
                <dd className="mt-1 font-mono text-[12px] font-semibold text-ink tnum">
                  {fmtVndPrice(summary.startPrice)} → {fmtVndPrice(summary.endPrice)}
                </dd>
              </div>
              <div className="rounded-[8px] border border-line bg-paper/60 p-3">
                <dt className="text-[11px] text-muted">Sụt giảm tối đa (MaxDD)</dt>
                <dd className="mt-1 font-mono text-[13px] font-semibold text-loss tnum">
                  {fmtSignedPct(summary.maxDrawdownPct)}
                </dd>
              </div>
              <div className="rounded-[8px] border border-line bg-paper/60 p-3">
                <dt className="text-[11px] text-muted">Phiên tăng mạnh nhất</dt>
                <dd className="mt-1 font-mono text-[13px] font-semibold text-gain tnum">
                  {fmtSignedPct(summary.bestDayPct)}
                </dd>
              </div>
              <div className="rounded-[8px] border border-line bg-paper/60 p-3">
                <dt className="text-[11px] text-muted">Phiên giảm sâu nhất</dt>
                <dd className="mt-1 font-mono text-[13px] font-semibold text-loss tnum">
                  {fmtSignedPct(summary.worstDayPct)}
                </dd>
              </div>
            </dl>
          </section>

          {/* Right Benchmark Card: Quỹ mẫu 12 AI Agents + Arena CTA */}
          <aside className="rounded-[12px] border border-mineral/30 bg-surface p-5 flex flex-col justify-between space-y-5">
            <div className="space-y-4">
              <div className="inline-flex items-center gap-1.5 rounded-full border border-mineral/30 bg-mineral/10 px-2.5 py-0.5 text-[11px] font-semibold text-mineral">
                <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Mốc chuẩn Quỹ mẫu 12 AI Agents</span>
              </div>

              <h3 className="text-[17px] font-semibold text-ink leading-snug">
                Mua giữ 1 mã hay quản trị danh mục theo kỷ luật 12 AI Agents?
              </h3>

              <p className="text-[13px] leading-relaxed text-secondary">
                Mua giữ đơn lẻ 1 cổ phiếu dễ chịu biến động sâu (MaxDD{" "}
                <strong className="font-mono text-loss">{fmtSignedPct(summary.maxDrawdownPct)}</strong>). Quỹ mẫu 12 AI Agents trên AIInvest giao dịch công khai vốn gốc 1 tỷ ₫ với cơ chế cắt lỗ &amp; phân bổ rủi ro tự động.
              </p>

              {aiFund && (
                <dl className="grid grid-cols-2 gap-3 rounded-[10px] border border-line bg-paper p-3.5">
                  <div>
                    <dt className="text-[11px] text-muted">NAV Quỹ 12 AI</dt>
                    <dd className="mt-1 font-mono text-[15px] font-bold text-ink tnum">
                      {fmtVndCompact(aiFund.navVnd)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[11px] text-muted">Tỷ suất tích lũy</dt>
                    <dd
                      className={`mt-1 font-mono text-[15px] font-bold tnum ${
                        (aiFund.totalReturnPct ?? 0) >= 0 ? "text-gain" : "text-loss"
                      }`}
                    >
                      {fmtSignedPct(aiFund.totalReturnPct)}
                    </dd>
                  </div>
                  <div className="col-span-2 border-t border-line pt-2.5">
                    <dt className="text-[11px] text-muted">Vị thế đang mở công khai</dt>
                    <dd className="mt-1 font-mono text-[12.5px] font-semibold text-mineral">
                      {aiFund.holdings.length > 0 ? aiFund.holdings.join(" · ") : "100% tiền mặt phòng thủ"}
                    </dd>
                  </div>
                </dl>
              )}
            </div>

            <div className="space-y-2">
              <NextLink
                href="/arena"
                className="btn-primary-tone w-full inline-flex h-10 items-center justify-center gap-1.5 rounded-[8px] px-4 text-[13px] font-semibold"
              >
                <Trophy className="h-4 w-4" aria-hidden="true" />
                <span>Thách đấu 12 AI Agents (Vốn 1 tỷ miễn phí)</span>
              </NextLink>
              <NextLink
                href={`/stock/${encodeURIComponent(symbol)}`}
                className="w-full inline-flex h-9.5 items-center justify-center gap-1 rounded-[8px] border border-line-strong bg-paper px-4 text-[12.5px] font-medium text-ink hover:bg-soft transition-colors"
              >
                <span>Xem hồ sơ BCTC &amp; 7-Factor của {symbol}</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </NextLink>
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}
