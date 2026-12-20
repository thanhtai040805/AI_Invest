"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  ArrowUpRight,
  FastForward,
  Flag,
  History,
  Pause,
  Play,
  RefreshCw,
  StepForward,
  Trophy,
} from "lucide-react"
import { Link } from "@/lib/router"
import { fmt } from "@/components/ui"
import { useResource } from "@/lib/api/use-resource"
import {
  replayApi,
  type ReplayCompleteResponse,
  type ReplayExecutedTrade,
  type ReplayScenarioMode,
  type ReplaySessionResponse,
  type ReplayTradeInput,
} from "@/lib/api/replay"
import { fmtVnd, signedPctVi } from "@/lib/portfolio-analytics"
import { TradingViewChart, type TvCandle, type TvTradingOverlay } from "@/lib/tv-chart"

function fmtFullDateVi(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!m) return iso
  return `${m[3]}/${m[2]}/${m[1]}`
}

type PageTab = "play" | "history" | "leaderboard"

const SCENARIOS: Array<{ id: ReplayScenarioMode; label: string; hint: string }> = [
  { id: "RANDOM", label: "Ngẫu nhiên bí ẩn", hint: "Ẩn mã & ngày thật" },
  { id: "CRASH_2022", label: "Sóng giảm 2022", hint: "Luyện phòng thủ & cắt lỗ" },
  { id: "BULL_2023", label: "Phục hồi 2023", hint: "Luyện giữ lãi theo xu hướng" },
  { id: "CONSOLIDATION_2024", label: "Tích lũy 2024", hint: "Luyện đánh biên hẹp" },
]

const FEE_RATE = 0.0015
const SELL_TAX_RATE = 0.001
const T2_LOCK_BARS = 2

const GRADE_STYLE: Record<string, string> = {
  S: "border-gold/50 bg-gold/15 text-gold",
  A: "border-gain/45 bg-gain/15 text-gain",
  B: "border-mineral/45 bg-mineral/15 text-mineral",
  C: "border-line-strong bg-soft text-ink-2",
  D: "border-loss/40 bg-loss/12 text-loss",
}

function simulateLocalState(
  session: ReplaySessionResponse | null,
  currentIndex: number,
  trades: ReplayTradeInput[],
) {
  const startingCash = session?.startingCash ?? 1_000_000_000
  if (!session || session.candles.length === 0) {
    return {
      cash: startingCash,
      shares: 0,
      sellableShares: 0,
      pendingT2Shares: 0,
      avgCost: 0,
      nav: startingCash,
      returnPct: 0,
      executed: [] as ReplayExecutedTrade[],
    }
  }

  let cash = startingCash
  let shares = 0
  let avgCost = 0
  const lots: Array<{ unlockBar: number; qty: number }> = []
  const executed: ReplayExecutedTrade[] = []

  for (const tr of trades) {
    if (tr.barIndex > currentIndex) continue
    const bar = session.candles[tr.barIndex]
    if (!bar || bar.close <= 0) continue
    const qty = Math.floor(tr.quantity / 100) * 100
    if (qty < 100) continue

    if (tr.side === "BUY") {
      const gross = qty * bar.close
      const fee = Math.max(10_000, Math.round(gross * FEE_RATE))
      if (gross + fee > cash) continue
      const prevCost = avgCost * shares
      cash -= gross + fee
      shares += qty
      avgCost = shares > 0 ? (prevCost + gross + fee) / shares : 0
      lots.push({ unlockBar: tr.barIndex + T2_LOCK_BARS, qty })
      executed.push({
        barIndex: tr.barIndex,
        side: "BUY",
        quantity: qty,
        price: bar.close,
        fee,
        tax: 0,
        pnlVnd: null,
        pnlPct: null,
      })
    } else {
      const sellableAtBar = lots
        .filter((l) => l.unlockBar <= tr.barIndex && l.qty > 0)
        .reduce((s, l) => s + l.qty, 0)
      const execQty = Math.floor(Math.min(qty, sellableAtBar) / 100) * 100
      if (execQty < 100) continue
      let rem = execQty
      for (const lot of lots) {
        if (lot.unlockBar > tr.barIndex || lot.qty <= 0 || rem <= 0) continue
        const take = Math.min(lot.qty, rem)
        lot.qty -= take
        rem -= take
      }
      const gross = execQty * bar.close
      const fee = Math.max(10_000, Math.round(gross * FEE_RATE))
      const tax = Math.round(gross * SELL_TAX_RATE)
      const proceeds = gross - fee - tax
      const costBasis = avgCost * execQty
      const pnlVnd = Math.round(proceeds - costBasis)
      const pnlPct = costBasis > 0 ? Number(((pnlVnd / costBasis) * 100).toFixed(2)) : 0
      cash += proceeds
      shares = Math.max(0, shares - execQty)
      if (shares === 0) avgCost = 0
      executed.push({
        barIndex: tr.barIndex,
        side: "SELL",
        quantity: execQty,
        price: bar.close,
        fee,
        tax,
        pnlVnd,
        pnlPct,
      })
    }
  }

  const sellableShares = lots
    .filter((l) => l.unlockBar <= currentIndex && l.qty > 0)
    .reduce((s, l) => s + l.qty, 0)
  const pendingT2Shares = Math.max(0, shares - sellableShares)
  const currentClose = session.candles[Math.min(currentIndex, session.candles.length - 1)]?.close ?? 0
  const nav = Math.round(cash + shares * currentClose)
  const returnPct = Number((((nav - startingCash) / startingCash) * 100).toFixed(2))

  return { cash: Math.round(cash), shares, sellableShares, pendingT2Shares, avgCost, nav, returnPct, executed }
}

export default function ReplayStudioPage() {
  const [pageTab, setPageTab] = useState<PageTab>("play")
  const [scenario, setScenario] = useState<ReplayScenarioMode>("RANDOM")
  const [barsToPlay, setBarsToPlay] = useState<40 | 60 | 90>(60)

  const [session, setSession] = useState<ReplaySessionResponse | null>(null)
  const [loadingSession, setLoadingSession] = useState(false)
  const [sessionError, setSessionError] = useState<string | null>(null)

  const [currentIndex, setCurrentIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speedMs, setSpeedMs] = useState<900 | 480 | 220>(480)

  const [side, setSide] = useState<"BUY" | "SELL">("BUY")
  const [qtyInput, setQtyInput] = useState("1000")
  const [trades, setTrades] = useState<ReplayTradeInput[]>([])
  const [tradeFeedback, setTradeFeedback] = useState<string | null>(null)

  const [completing, setCompleting] = useState(false)
  const [result, setResult] = useState<ReplayCompleteResponse | null>(null)
  const gameEpochRef = useRef(0)

  const historyRes = useResource(() => replayApi.history(), [])
  const lbRes = useResource(() => replayApi.leaderboard(25), [])

  const startNewGame = useCallback(
    async (nextScenario: ReplayScenarioMode = scenario, nextBars: 40 | 60 | 90 = barsToPlay) => {
      const epoch = ++gameEpochRef.current
      setLoadingSession(true)
      setSessionError(null)
      setPlaying(false)
      setSession(null)
      setCurrentIndex(0)
      setResult(null)
      setTrades([])
      setTradeFeedback(null)
      setSide("BUY")
      try {
        const res = await replayApi.startSession({ mode: nextScenario, barsToPlay: nextBars })
        if (gameEpochRef.current !== epoch) return
        setSession(res)
        setCurrentIndex(res.warmupBars)
        const startClose = res.candles[res.warmupBars]?.close ?? 25_000
        const defaultQty = Math.max(100, Math.floor((250_000_000 / Math.max(1000, startClose)) / 100) * 100)
        setQtyInput(String(defaultQty))
      } catch (err: unknown) {
        if (gameEpochRef.current !== epoch) return
        const msg =
          err && typeof err === "object" && "message" in err && typeof err.message === "string"
            ? err.message
            : "Không thể khởi tạo ván thực tập mới."
        setSessionError(msg)
      } finally {
        if (gameEpochRef.current === epoch) {
          setLoadingSession(false)
        }
      }
    },
    [scenario, barsToPlay],
  )

  useEffect(() => {
    void startNewGame("RANDOM", 60)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const lastBarIndex = session ? session.candles.length - 1 : 0
  const isAtEnd = Boolean(session && currentIndex >= lastBarIndex)
  const barsElapsed = session
    ? Math.min(session.barsToPlay, Math.max(1, currentIndex - session.warmupBars + 1))
    : 0

  const sim = useMemo(
    () => simulateLocalState(session, currentIndex, trades),
    [session, currentIndex, trades],
  )

  const currentCandle = session?.candles[currentIndex] ?? null

  const visibleTvCandles = useMemo<TvCandle[]>(() => {
    if (!session || session.candles.length === 0) return []
    const end = Math.min(session.candles.length - 1, Math.max(0, currentIndex))
    return session.candles.slice(0, end + 1).map((c) => ({
      // Keep timestamp = 0 so TradingViewCanvas X-axis always renders blind label ("Phiên N") without leaking real calendar dates
      timestamp: 0,
      date: c.label,
      label: c.label,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
    }))
  }, [session, currentIndex])

  const tvTradingOverlay = useMemo<TvTradingOverlay | undefined>(() => {
    if (!session || !currentCandle) return undefined
    const prevClose =
      session.candles[Math.max(0, currentIndex - 1)]?.close ?? currentCandle.open
    const activeSym = result ? result.reveal.symbol : session.mysteryCode
    return {
      symbol: activeSym,
      stockName: result ? result.reveal.stockName : "Dữ liệu lịch sử ẩn danh",
      exchange: "HOSE",
      currentPrice: currentCandle.close,
      refPrice: prevClose,
      ceilingPrice: Math.round((prevClose * 1.07) / 10) * 10,
      floorPrice: Math.round((prevClose * 0.93) / 10) * 10,
      isLive: false,
      orderSide: side,
      orderPrice: 0,
      hasDraftOrder: false,
      positionAvgPrice: sim.shares > 0 ? sim.avgCost : null,
      positionQuantity: sim.shares > 0 ? sim.shares : null,
      tradeMarkers: sim.executed.map((t) => ({
        barIndex: t.barIndex,
        side: t.side,
        price: t.price,
        quantity: t.quantity,
        pnlPct: t.pnlPct,
      })),
      onPickPriceFromChart: () => {},
    }
  }, [session, currentCandle, currentIndex, result, side, sim.shares, sim.avgCost, sim.executed])

  const finishGame = useCallback(async () => {
    if (!session || loadingSession || completing || result) return
    const epoch = gameEpochRef.current
    setPlaying(false)
    setCompleting(true)
    try {
      const done = await replayApi.completeSession({
        sessionToken: session.sessionToken,
        trades,
      })
      if (gameEpochRef.current !== epoch) return
      setCurrentIndex(session.candles.length - 1)
      setResult(done)
      void historyRes.reload()
      void lbRes.reload()
    } catch (err: unknown) {
      if (gameEpochRef.current !== epoch) return
      const msg =
        err && typeof err === "object" && "message" in err && typeof err.message === "string"
          ? err.message
          : "Không thể chốt và chấm điểm ván thực tập."
      setTradeFeedback(msg)
    } finally {
      if (gameEpochRef.current === epoch) {
        setCompleting(false)
      }
    }
  }, [session, loadingSession, completing, result, trades, historyRes, lbRes])

  // Auto-step playback timer
  useEffect(() => {
    if (!playing || !session || result) return
    const timer = window.setInterval(() => {
      setCurrentIndex((idx) => {
        if (idx >= session.candles.length - 1) {
          setPlaying(false)
          return idx
        }
        return idx + 1
      })
    }, speedMs)
    return () => window.clearInterval(timer)
  }, [playing, session, result, speedMs])

  // Auto-complete when user steps onto the final bar
  useEffect(() => {
    if (!loadingSession && session && isAtEnd && !result && !completing && barsElapsed >= session.barsToPlay) {
      void finishGame()
    }
  }, [loadingSession, session, isAtEnd, result, completing, barsElapsed, finishGame])

  // Keyboard shortcuts (Space = Play/Pause, ArrowRight = Step +1)
  useEffect(() => {
    if (pageTab !== "play" || !session || result) return
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")) {
        return
      }
      if (e.code === "Space") {
        e.preventDefault()
        setPlaying((p) => !p)
      } else if (e.key === "ArrowRight") {
        e.preventDefault()
        setPlaying(false)
        setCurrentIndex((idx) => Math.min(session.candles.length - 1, idx + 1))
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [pageTab, session, result])

  const parsedQty = Math.max(0, Math.floor(Number(qtyInput.replace(/[^\d]/g, "")) / 100) * 100)

  const handleQuickPct = (pct: number) => {
    if (!currentCandle || currentCandle.close <= 0) return
    if (side === "BUY") {
      const budget = sim.cash * (pct / 100)
      const maxQty = Math.floor(budget / (currentCandle.close * (1 + FEE_RATE)) / 100) * 100
      setQtyInput(String(Math.max(0, maxQty)))
    } else {
      const sellQty = Math.floor((sim.sellableShares * (pct / 100)) / 100) * 100
      setQtyInput(String(Math.max(0, sellQty)))
    }
  }

  const handlePlaceReplayOrder = () => {
    if (!session || !currentCandle || result) return
    if (parsedQty < 100) {
      setTradeFeedback("Khối lượng tối thiểu là 100 cổ phiếu (bội số lô 100).")
      return
    }
    if (side === "BUY") {
      const cost = parsedQty * currentCandle.close + Math.max(10_000, Math.round(parsedQty * currentCandle.close * FEE_RATE))
      if (cost > sim.cash) {
        setTradeFeedback("Sức mua tiền mặt không đủ cho khối lượng này.")
        return
      }
    } else {
      if (parsedQty > sim.sellableShares) {
        setTradeFeedback(
          sim.pendingT2Shares > 0
            ? `Chỉ có ${fmt(sim.sellableShares)} CP khả dụng (${fmt(sim.pendingT2Shares)} CP đang chờ T+2.5).`
            : "Không đủ cổ phiếu khả dụng để bán.",
        )
        return
      }
    }
    setTrades((prev) => [...prev, { barIndex: currentIndex, side, quantity: parsedQty }])
    setTradeFeedback(
      `Đã khớp ${side === "BUY" ? "MUA" : "BÁN"} ${fmt(parsedQty)} CP @ ${fmt(currentCandle.close)} ₫ (${currentCandle.label}).`,
    )
  }

  return (
    <div className="relative w-full min-h-[calc(100dvh-48px)] lg:h-[calc(100dvh-48px)] bg-surface flex flex-col">
      {/* Unified 48px Frameless Workspace Header */}
      <header className="min-h-[48px] px-5 border-b border-line bg-surface flex flex-wrap items-center justify-between gap-x-5 gap-y-2 shrink-0">
        <div className="flex items-baseline gap-2.5 py-1.5">
          <h1 className="text-[15px] font-semibold tracking-tight text-ink whitespace-nowrap">
            Phòng tập Nến
          </h1>
          <span className="hidden sm:inline text-[12px] text-muted whitespace-nowrap">
            Tua nhanh lịch sử HOSE · Luật T+2.5
          </span>
        </div>

        <div role="tablist" aria-label="Chế độ phòng tập nến" className="flex items-center gap-6 h-12">
          {(
            [
              { id: "play" as const, label: "Thực chiến" },
              { id: "history" as const, label: `Lịch sử (${historyRes.data?.totalRuns ?? 0})` },
              { id: "leaderboard" as const, label: "Top điểm cao" },
            ] as const
          ).map((t) => {
            const active = pageTab === t.id
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setPageTab(t.id)}
                className={`relative h-full inline-flex items-center text-[12.5px] whitespace-nowrap transition-colors ${
                  active
                    ? "font-semibold text-ink after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-ink"
                    : "font-medium text-muted hover:text-ink"
                }`}
              >
                {t.label}
              </button>
            )
          })}
        </div>

        <div className="flex items-center gap-2 py-1.5 shrink-0">
          <select
            aria-label="Chọn kịch bản lịch sử"
            value={scenario}
            onChange={(e) => {
              const next = e.target.value as ReplayScenarioMode
              setScenario(next)
              setPageTab("play")
              void startNewGame(next, barsToPlay)
            }}
            className="h-8 rounded-[6px] border border-line bg-paper px-2.5 text-[12px] font-medium text-ink whitespace-nowrap focus:border-mineral focus:outline-none"
          >
            {SCENARIOS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>

          <div
            role="group"
            aria-label="Số phiên thực tập"
            className="hidden sm:inline-flex h-8 items-center rounded-[6px] border border-line bg-paper p-0.5 font-mono text-[11px] shrink-0"
          >
            {([40, 60, 90] as const).map((cnt) => (
              <button
                key={cnt}
                type="button"
                onClick={() => {
                  setBarsToPlay(cnt)
                  setPageTab("play")
                  void startNewGame(scenario, cnt)
                }}
                title={`${cnt} phiên lịch sử`}
                className={`h-full rounded-[4px] px-2 font-semibold transition-colors tnum ${
                  barsToPlay === cnt
                    ? "bg-soft text-ink"
                    : "text-muted hover:text-ink"
                }`}
              >
                {cnt}P
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={loadingSession}
            onClick={() => {
              setPageTab("play")
              void startNewGame(scenario, barsToPlay)
            }}
            className="btn-primary-tone inline-flex h-8 items-center gap-1.5 rounded-[6px] px-3 text-[12px] font-semibold whitespace-nowrap disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingSession ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>Ván mới</span>
          </button>
        </div>
      </header>

      {/* TAB 1: LIVE REPLAY TERMINAL */}
      {pageTab === "play" && (
        <div className="flex-1 min-h-0 flex flex-col">
          {/* Reveal Result Banner when game completes */}
          {result && (
            <section
              aria-label="Kết quả chấm điểm và lật bài mã cổ phiếu"
              className="px-5 py-4 border-b border-line bg-paper/75 flex flex-wrap items-center justify-between gap-4"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <span
                  className={`grid h-12 w-12 shrink-0 place-items-center rounded-[10px] border font-mono text-[22px] font-bold ${
                    GRADE_STYLE[result.run.grade] ?? GRADE_STYLE.B
                  }`}
                >
                  {result.run.grade}
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-[15px] font-semibold text-ink">
                      Lật bài:{" "}
                      <span className="font-mono font-bold text-mineral">{result.reveal.symbol}</span>
                    </h2>
                    {result.reveal.stockName &&
                      result.reveal.stockName.trim().toUpperCase() !== result.reveal.symbol.trim().toUpperCase() && (
                        <span className="text-[12.5px] text-secondary truncate">
                          {result.reveal.stockName}
                        </span>
                      )}
                    <span className="font-mono text-[11.5px] text-muted tnum">
                      ({fmtFullDateVi(result.reveal.startDate)} – {fmtFullDateVi(result.reveal.endDate)})
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[12px] tnum">
                    <span>
                      Bạn:{" "}
                      <strong className={result.run.returnPct >= 0 ? "text-gain" : "text-loss"}>
                        {signedPctVi(result.run.returnPct, 2)}
                      </strong>
                    </span>
                    <span>
                      Mua &amp; Giữ:{" "}
                      <strong className={result.run.buyHoldPct >= 0 ? "text-ink" : "text-loss"}>
                        {signedPctVi(result.run.buyHoldPct, 2)}
                      </strong>
                    </span>
                    <span>
                      Chênh lệch Alpha:{" "}
                      <strong className={result.run.alphaPct >= 0 ? "text-gain" : "text-loss"}>
                        {signedPctVi(result.run.alphaPct, 2)}
                      </strong>
                    </span>
                    <span className="text-secondary">
                      Max DD {signedPctVi(result.run.maxDrawdownPct, 2)} · {result.run.totalTrades} lệnh
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <Link
                  to={`/trade?symbol=${encodeURIComponent(result.reveal.symbol)}`}
                  className="inline-flex h-8.5 items-center gap-1 rounded-[7px] border border-line-strong bg-surface px-3 text-[12px] font-medium text-ink hover:border-mineral hover:text-mineral transition-colors"
                >
                  <span>Xem {result.reveal.symbol} hiện tại</span>
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
                <button
                  type="button"
                  onClick={() => void startNewGame(scenario, barsToPlay)}
                  className="btn-primary-tone inline-flex h-8.5 items-center gap-1.5 rounded-[7px] px-3.5 text-[12px] font-semibold"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Chơi ván mới</span>
                </button>
              </div>
            </section>
          )}

          {sessionError && !session ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
              <p className="text-[13.5px] text-loss">{sessionError}</p>
              <button
                type="button"
                onClick={() => void startNewGame(scenario, barsToPlay)}
                className="btn-primary-tone h-8.5 rounded-[7px] px-4 text-[12px] font-semibold"
              >
                Thử khởi tạo lại
              </button>
            </div>
          ) : loadingSession || !session ? (
            <div className="flex-1 p-5 grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-9 h-[460px] rounded bg-paper relative overflow-hidden">
                <span className="skeleton-shimmer" />
              </div>
              <div className="lg:col-span-3 h-[460px] rounded bg-paper relative overflow-hidden">
                <span className="skeleton-shimmer" />
              </div>
            </div>
          ) : (
            <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_344px] divide-y lg:divide-y-0 lg:divide-x divide-line">
              {/* LEFT PANE: Authentic AIInvest TradingView Canvas Chart (287+ Indicators & 68 Drawing Tools) + Transport Controls */}
              <div className="flex flex-col min-w-0 min-h-0">
                <div className="flex-1 min-h-[460px] flex flex-col min-w-0">
                  <TradingViewChart
                    symbol={result ? result.reveal.symbol : session.mysteryCode}
                    controlledCandles={visibleTvCandles}
                    controlledSessionKey={session.sessionToken}
                    externalReplayMode
                    trading={tvTradingOverlay}
                    frameless
                    fillHeight
                    hideSymbolSearch
                    hideQuickTrade
                  />
                </div>

                {/* Bottom Transport Control Bar */}
                <div className="px-4 py-2 border-t border-line bg-paper/70 flex flex-wrap items-center justify-between gap-3 shrink-0">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={Boolean(result) || isAtEnd}
                      onClick={() => setPlaying((p) => !p)}
                      className="btn-primary-tone inline-flex h-8 items-center gap-1.5 rounded-[7px] px-3 text-[12px] font-semibold disabled:opacity-45"
                    >
                      {playing ? (
                        <>
                          <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Tạm dừng</span>
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Tự chạy</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={Boolean(result) || isAtEnd}
                      onClick={() => {
                        setPlaying(false)
                        setCurrentIndex((i) => Math.min(lastBarIndex, i + 1))
                      }}
                      title="Phím mũi tên phải (→)"
                      className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-line-strong bg-surface px-2.5 text-[12px] font-medium text-ink hover:bg-soft disabled:opacity-45"
                    >
                      <StepForward className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>+1 phiên</span>
                    </button>

                    <button
                      type="button"
                      disabled={Boolean(result) || isAtEnd}
                      onClick={() => {
                        setPlaying(false)
                        setCurrentIndex((i) => Math.min(lastBarIndex, i + 5))
                      }}
                      className="inline-flex h-8 items-center gap-1 rounded-[7px] border border-line bg-surface px-2 text-[12px] font-medium text-secondary hover:text-ink hover:bg-soft disabled:opacity-45"
                    >
                      <FastForward className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>+5</span>
                    </button>

                    <div className="hidden sm:inline-flex items-center rounded-[7px] border border-line bg-surface p-0.5 font-mono text-[11px]">
                      {(
                        [
                          { ms: 900 as const, label: "0.5x" },
                          { ms: 480 as const, label: "1x" },
                          { ms: 220 as const, label: "2x" },
                        ] as const
                      ).map((sp) => (
                        <button
                          key={sp.ms}
                          type="button"
                          onClick={() => setSpeedMs(sp.ms)}
                          className={`rounded-[5px] px-2 py-1 transition-colors ${
                            speedMs === sp.ms
                              ? "bg-raised font-semibold text-ink"
                              : "text-muted hover:text-ink"
                          }`}
                        >
                          {sp.label}
                        </button>
                      ))}
                    </div>

                    <div className="hidden md:flex items-center gap-2 pl-2 border-l border-line">
                      <span className="font-mono text-[11px] text-secondary tnum whitespace-nowrap">
                        Phiên <strong className="text-ink">{barsElapsed}</strong>/{session.barsToPlay}
                      </span>
                      <div className="w-20 h-1.5 rounded-full bg-soft overflow-hidden">
                        <div
                          className="h-full bg-mineral transition-[width] duration-150"
                          style={{
                            width: `${Math.min(100, Math.round((barsElapsed / Math.max(1, session.barsToPlay)) * 100))}%`,
                          }}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="hidden md:inline text-[11px] text-muted">
                      Phím tắt: <kbd className="font-mono border border-line rounded px-1">Space</kbd> chạy ·{" "}
                      <kbd className="font-mono border border-line rounded px-1">→</kbd> +1 phiên
                    </span>
                    {!result && (
                      <button
                        type="button"
                        disabled={completing}
                        onClick={() => void finishGame()}
                        className="inline-flex h-8.5 items-center gap-1.5 rounded-[7px] border border-line-strong bg-surface px-3 text-[12px] font-medium text-ink hover:border-mineral hover:text-mineral disabled:opacity-50 transition-colors"
                      >
                        <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{completing ? "Đang chấm điểm…" : "Chốt ván & Lật bài"}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* RIGHT PANE: 1B Virtual Order Ticket + T+2.5 Queue + Session Log */}
              <aside
                aria-label="Phiếu đặt lệnh phòng tập"
                className="flex flex-col bg-surface min-h-0"
              >
                {/* Live Session Stats */}
                <div className="p-4 border-b border-line space-y-2.5 bg-paper/35">
                  <div className="flex items-baseline justify-between">
                    <span className="text-[11.5px] font-medium text-secondary">NAV ván tập</span>
                    <span
                      className={`font-mono text-[13px] font-semibold tnum ${
                        sim.returnPct >= 0 ? "text-gain" : "text-loss"
                      }`}
                    >
                      {signedPctVi(sim.returnPct, 2)}
                    </span>
                  </div>
                  <div className="text-[22px] font-semibold tracking-tight text-ink leading-none">
                    {fmtVnd(sim.nav)}
                  </div>
                  <div className="pt-1.5 grid grid-cols-2 gap-2 text-[11.5px] font-mono tnum">
                    <div className="rounded-[7px] border border-line bg-surface px-2.5 py-1.5">
                      <div className="font-sans text-[10.5px] text-muted">Sức mua tiền mặt</div>
                      <div className="mt-0.5 font-semibold text-ink">{fmtVnd(sim.cash)}</div>
                    </div>
                    <div className="rounded-[7px] border border-line bg-surface px-2.5 py-1.5">
                      <div className="font-sans text-[10.5px] text-muted">
                        Đang giữ ({sim.pendingT2Shares > 0 ? `T+2.5: ${fmt(sim.pendingT2Shares)}` : "Sẵn sàng"})
                      </div>
                      <div className="mt-0.5 font-semibold text-ink">
                        {fmt(sim.shares)} CP
                      </div>
                    </div>
                  </div>
                </div>

                {/* Order Ticket */}
                <div className="p-4 border-b border-line space-y-3">
                  <div className="grid grid-cols-2 gap-1.5 rounded-[8px] bg-soft p-1">
                    <button
                      type="button"
                      onClick={() => setSide("BUY")}
                      className={`h-8 rounded-[6px] text-[12.5px] font-semibold transition-colors ${
                        side === "BUY" ? "bg-gain text-white" : "text-secondary hover:text-ink"
                      }`}
                    >
                      MUA
                    </button>
                    <button
                      type="button"
                      onClick={() => setSide("SELL")}
                      className={`h-8 rounded-[6px] text-[12.5px] font-semibold transition-colors ${
                        side === "SELL" ? "bg-loss text-white" : "text-secondary hover:text-ink"
                      }`}
                    >
                      BÁN
                    </button>
                  </div>

                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-secondary">Giá khớp phiên hiện tại</span>
                    <span className="font-mono font-semibold text-ink tnum">
                      {currentCandle ? `${fmt(currentCandle.close)} ₫` : "—"}
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="replay-qty" className="flex items-center justify-between text-[11.5px] text-secondary">
                      <span>Khối lượng (bội số 100 CP)</span>
                      <span className="font-mono tnum text-muted">
                        {side === "SELL" ? `Khả dụng: ${fmt(sim.sellableShares)}` : "Phí 0,15%"}
                      </span>
                    </label>
                    <input
                      id="replay-qty"
                      type="text"
                      inputMode="numeric"
                      value={qtyInput}
                      onChange={(e) => setQtyInput(e.target.value.replace(/[^\d]/g, ""))}
                      className="h-9 w-full rounded-[7px] border border-line bg-paper px-3 font-mono text-[13px] font-semibold text-ink tnum focus:border-mineral focus:outline-none"
                    />
                    <div className="grid grid-cols-4 gap-1.5">
                      {[25, 50, 75, 100].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => handleQuickPct(pct)}
                          className="h-7 rounded-[5px] border border-line bg-paper font-mono text-[11px] font-medium text-ink-2 hover:border-ink hover:text-ink transition-colors"
                        >
                          {pct}%
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11.5px] text-muted font-mono tnum">
                    <span className="font-sans">Giá trị lệnh ước tính</span>
                    <span className="text-ink-2">
                      {currentCandle ? fmtVnd(parsedQty * currentCandle.close) : "—"}
                    </span>
                  </div>

                  <button
                    type="button"
                    disabled={Boolean(result) || parsedQty < 100}
                    onClick={handlePlaceReplayOrder}
                    className={`h-9.5 w-full rounded-[8px] text-[13px] font-semibold text-white transition-opacity disabled:opacity-45 ${
                      side === "BUY" ? "bg-gain hover:opacity-92" : "bg-loss hover:opacity-92"
                    }`}
                  >
                    {side === "BUY" ? "Khớp lệnh MUA" : "Khớp lệnh BÁN"} ({fmt(parsedQty)} CP)
                  </button>

                  {tradeFeedback && (
                    <p
                      role="status"
                      aria-live="polite"
                      className="text-[11.5px] text-secondary leading-snug"
                    >
                      {tradeFeedback}
                    </p>
                  )}
                </div>

                {/* Session Executed Trade Log */}
                <div className="flex-1 min-h-[160px] flex flex-col overflow-hidden">
                  <div className="px-4 py-2 border-b border-line bg-paper/45 flex items-center justify-between text-[11.5px]">
                    <span className="font-semibold text-ink">Lệnh trong ván ({sim.executed.length})</span>
                    {sim.shares > 0 && (
                      <span className="font-mono text-muted tnum">
                        Giá vốn {fmt(Math.round(sim.avgCost))} ₫
                      </span>
                    )}
                  </div>
                  <div className="flex-1 overflow-y-auto divide-y divide-line">
                    {sim.executed.length === 0 ? (
                      <div className="px-4 py-8 text-center text-[12px] text-muted">
                        Chưa có lệnh nào trong ván này. Bấm MUA khi thấy tín hiệu đẹp, sau 2 phiên (T+2.5) sẽ bán được.
                      </div>
                    ) : (
                      [...sim.executed].reverse().map((t, i) => (
                        <div
                          key={`${t.barIndex}-${t.side}-${i}`}
                          className="px-4 py-2 flex items-center justify-between gap-2 text-[11.5px] font-mono tnum"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                t.side === "BUY" ? "bg-gain/15 text-gain" : "bg-loss/15 text-loss"
                              }`}
                            >
                              {t.side === "BUY" ? "MUA" : "BÁN"}
                            </span>
                            <span className="text-ink font-medium">{fmt(t.quantity)}</span>
                            <span className="text-muted">@ {fmt(t.price)}</span>
                          </div>
                          <div className="text-right shrink-0">
                            {t.pnlPct != null ? (
                              <span className={t.pnlPct >= 0 ? "text-gain font-semibold" : "text-loss font-semibold"}>
                                {signedPctVi(t.pnlPct, 1)}
                              </span>
                            ) : (
                              <span className="text-muted">P{t.barIndex + 1}</span>
                            )}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </aside>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: PERSONAL REPLAY HISTORY */}
      {pageTab === "history" && (
        <section aria-label="Lịch sử phòng tập nến của bạn" className="flex-1 flex flex-col">
          {historyRes.data && (
            <div className="px-5 py-3 border-b border-line bg-paper/45 flex flex-wrap items-center gap-6 text-[12.5px]">
              <span>
                Tổng số ván:{" "}
                <strong className="font-mono text-ink tnum">{historyRes.data.totalRuns}</strong>
              </span>
              {historyRes.data.bestReturnPct != null && (
                <span>
                  Thành tích tốt nhất:{" "}
                  <strong className="font-mono text-gain tnum">
                    {signedPctVi(historyRes.data.bestReturnPct, 2)}
                  </strong>
                </span>
              )}
              {historyRes.data.avgAlphaPct != null && (
                <span>
                  Alpha TB vs Buy &amp; Hold:{" "}
                  <strong
                    className={`font-mono tnum ${
                      historyRes.data.avgAlphaPct >= 0 ? "text-gain" : "text-loss"
                    }`}
                  >
                    {signedPctVi(historyRes.data.avgAlphaPct, 2)}
                  </strong>
                </span>
              )}
            </div>
          )}

          {!historyRes.data || historyRes.data.runs.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center p-12 text-center space-y-2">
              <History className="h-8 w-8 text-muted" strokeWidth={1.5} aria-hidden="true" />
              <p className="text-[13.5px] font-medium text-ink">Chưa có ván thực tập nào được lưu</p>
              <p className="text-[12px] text-secondary max-w-sm">
                Hoàn thành 1 ván ở tab Thực chiến (hoặc bấm Chốt ván &amp; Lật bài) để xem bảng chấm điểm lưu tại đây.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead>
                  <tr className="bg-soft text-[10.5px] font-semibold uppercase tracking-wider text-muted border-b border-line">
                    <th className="py-2.5 pl-5 pr-3 text-left">Hạng</th>
                    <th className="py-2.5 px-3 text-left">Mã lật bài</th>
                    <th className="py-2.5 px-3 text-left">Giai đoạn thật</th>
                    <th className="py-2.5 px-3 text-right">Bạn đạt</th>
                    <th className="py-2.5 px-3 text-right">Mua &amp; Giữ</th>
                    <th className="py-2.5 px-3 text-right">Alpha</th>
                    <th className="py-2.5 px-3 text-right">Max DD</th>
                    <th className="py-2.5 pr-5 pl-3 text-right">Số lệnh</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line font-mono tnum">
                  {historyRes.data.runs.map((r) => (
                    <tr key={r.id} className="hover:bg-soft/60">
                      <td className="py-2.5 pl-5 pr-3">
                        <span
                          className={`inline-grid h-6 w-6 place-items-center rounded-[5px] border text-[11.5px] font-bold ${
                            GRADE_STYLE[r.grade] ?? GRADE_STYLE.B
                          }`}
                        >
                          {r.grade}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-bold text-ink">{r.symbol}</td>
                      <td className="py-2.5 px-3 text-secondary">
                        {fmtFullDateVi(r.startDate)} – {fmtFullDateVi(r.endDate)}
                      </td>
                      <td className={`py-2.5 px-3 text-right font-semibold ${r.returnPct >= 0 ? "text-gain" : "text-loss"}`}>
                        {signedPctVi(r.returnPct, 2)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-secondary">
                        {signedPctVi(r.buyHoldPct, 2)}
                      </td>
                      <td className={`py-2.5 px-3 text-right font-semibold ${r.alphaPct >= 0 ? "text-gain" : "text-loss"}`}>
                        {signedPctVi(r.alphaPct, 2)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-loss">
                        {signedPctVi(r.maxDrawdownPct, 2)}
                      </td>
                      <td className="py-2.5 pr-5 pl-3 text-right text-secondary">{r.totalTrades}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 3: REPLAY LEADERBOARD */}
      {pageTab === "leaderboard" && (
        <section aria-label="Bảng xếp hạng Phòng tập Nến" className="flex-1 flex flex-col">
          {!lbRes.data || lbRes.data.entries.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center p-12 text-center space-y-2">
              <Trophy className="h-8 w-8 text-gold" strokeWidth={1.5} aria-hidden="true" />
              <p className="text-[13.5px] font-medium text-ink">Chưa có kỷ lục Phòng tập Nến nào</p>
              <p className="text-[12px] text-secondary max-w-sm">
                Hoàn thành ván tập với ít nhất 2 lệnh khớp để ghi danh lên bảng điểm cao toàn sàn.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[12.5px]">
                <thead>
                  <tr className="bg-soft text-[10.5px] font-semibold uppercase tracking-wider text-muted border-b border-line">
                    <th className="py-2.5 pl-5 pr-3 text-left w-14">#</th>
                    <th className="py-2.5 px-3 text-left">Nhà đầu tư</th>
                    <th className="py-2.5 px-3 text-left">Mã &amp; Giai đoạn</th>
                    <th className="py-2.5 px-3 text-right">Lợi nhuận</th>
                    <th className="py-2.5 px-3 text-right">Alpha vs B&amp;H</th>
                    <th className="py-2.5 px-3 text-right">Max DD</th>
                    <th className="py-2.5 pr-5 pl-3 text-right">Hạng</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {lbRes.data.entries.map((e) => (
                    <tr key={e.id} className="hover:bg-soft/60">
                      <td className="py-2.5 pl-5 pr-3 font-mono font-semibold tnum text-ink">
                        #{e.rank}
                      </td>
                      <td className="py-2.5 px-3 font-medium text-ink">
                        <Link
                          to={`/profile/${encodeURIComponent(e.userId)}`}
                          className="hover:text-mineral hover:underline"
                        >
                          {e.displayName}
                        </Link>
                      </td>
                      <td className="py-2.5 px-3 font-mono tnum text-secondary">
                        <strong className="text-ink">{e.symbol}</strong> · {fmtFullDateVi(e.startDate)}–{fmtFullDateVi(e.endDate)}
                      </td>
                      <td className={`py-2.5 px-3 text-right font-mono font-semibold tnum ${e.returnPct >= 0 ? "text-gain" : "text-loss"}`}>
                        {signedPctVi(e.returnPct, 2)}
                      </td>
                      <td className={`py-2.5 px-3 text-right font-mono font-semibold tnum ${e.alphaPct >= 0 ? "text-gain" : "text-loss"}`}>
                        {signedPctVi(e.alphaPct, 2)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tnum text-loss">
                        {signedPctVi(e.maxDrawdownPct, 2)}
                      </td>
                      <td className="py-2.5 pr-5 pl-3 text-right">
                        <span
                          className={`inline-grid h-6 w-6 place-items-center rounded-[5px] border font-mono text-[11.5px] font-bold ${
                            GRADE_STYLE[e.grade] ?? GRADE_STYLE.B
                          }`}
                        >
                          {e.grade}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
