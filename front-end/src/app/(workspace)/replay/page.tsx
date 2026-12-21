"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import dynamic from "next/dynamic"
import {
  ArrowUpRight,
  Download,
  FastForward,
  Flag,
  Lock,
  Pause,
  Play,
  RefreshCw,
  StepForward,
  X,
} from "lucide-react"
import { Link } from "@/lib/router"
import { useAuth } from "@/lib/auth"
import { openSoftAuthModal } from "@/components/SoftAuthModal"
import { downloadInstitutionalSharePng } from "@/lib/share-card-canvas"
import { fmt } from "@/components/ui"
import {
  replayApi,
  type PublicReplaySession,
  type ReplayCandle,
  type ReplayCompletionResult,
  type ReplayEntitlements,
  type ReplayHistoryResponse,
  type ReplayLeaderboardResponse,
  type ReplayLiveState,
  type ReplayScenarioMode,
} from "@/lib/api/replay"
import { fmtVnd, signedPctVi } from "@/lib/portfolio-analytics"
import {
  TradingViewChart,
  type TvCandle,
  type TvOpenOrderOverlay,
  type TvTradingOverlay,
} from "@/lib/tv-chart"

const ReplayRulesModal = dynamic(
  () => import("./_components/ReplayRulesModal").then((m) => m.ReplayRulesModal),
  { ssr: false },
)

function fmtFullDateVi(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!m) return iso
  return `${m[3]}/${m[2]}/${m[1]}`
}

function fmtResetTimeVi(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "00:00 ngày mai"
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit",
  }).format(d)
}

function extractApiError(err: unknown, fallback: string): {
  message: string
  code?: string
  status?: number
} {
  if (err && typeof err === "object") {
    const e = err as {
      message?: string
      code?: string
      status?: number
      response?: { status?: number; data?: { error?: string; code?: string } }
    }
    const respData = e.response?.data
    return {
      message: respData?.error || (typeof e.message === "string" && e.message) || fallback,
      code: respData?.code || e.code,
      status: e.response?.status ?? e.status,
    }
  }
  return { message: fallback }
}

type PageTab = "play" | "history" | "leaderboard"

const SCENARIOS: Array<{ id: ReplayScenarioMode; label: string; proOnly: boolean }> = [
  { id: "RANDOM", label: "Ngẫu nhiên bí ẩn", proOnly: false },
  { id: "CRASH_2022", label: "Sóng giảm 2022", proOnly: true },
  { id: "BULL_2023", label: "Phục hồi 2023", proOnly: true },
  { id: "CONSOLIDATION_2024", label: "Tích lũy 2024", proOnly: true },
]

const GRADE_STYLE: Record<string, string> = {
  S: "border-gold/50 bg-gold/15 text-gold",
  A: "border-gain/45 bg-gain/15 text-gain",
  B: "border-mineral/45 bg-mineral/15 text-mineral",
  C: "border-line-strong bg-soft text-ink-2",
  D: "border-loss/40 bg-loss/12 text-loss",
  FORFEIT: "border-warning/40 bg-warning/10 text-warning",
}

const FEE_RATE = 0.0015

export default function ReplayStudioPage() {
  const { authed, loading: authLoading } = useAuth()
  const [pageTab, setPageTab] = useState<PageTab>("play")
  const [rulesOpen, setRulesOpen] = useState(false)

  const promptGuestReplayAuth = useCallback(() => {
    openSoftAuthModal({
      title: "Bắt đầu luyện đọc nến HOSE miễn phí",
      description:
        "Tạo tài khoản miễn phí để nhận 3 ván luyện nến ẩn mã mỗi ngày với vốn giả lập 1 tỷ ₫, luật T+2.5 thật và xếp hạng S/A/B/C/D.",
      nextPath: "/replay",
    })
  }, [])

  const [entitlements, setEntitlements] = useState<ReplayEntitlements | null>(null)
  const [scenario, setScenario] = useState<ReplayScenarioMode>("RANDOM")
  const [barsToPlay, setBarsToPlay] = useState<40 | 60 | 90>(40)

  const [session, setSession] = useState<PublicReplaySession | null>(null)
  const [candles, setCandles] = useState<ReplayCandle[]>([])
  const [liveState, setLiveState] = useState<ReplayLiveState | null>(null)
  const [loadingSession, setLoadingSession] = useState(true)
  const [sessionError, setSessionError] = useState<string | null>(null)
  const [dailyLimitReached, setDailyLimitReached] = useState(false)
  const [upgradeHint, setUpgradeHint] = useState<string | null>(null)

  const [playing, setPlaying] = useState(false)
  const [speedMs, setSpeedMs] = useState<900 | 480 | 240>(480)
  const [stepping, setStepping] = useState(false)

  const [side, setSide] = useState<"BUY" | "SELL">("BUY")
  const [qtyInput, setQtyInput] = useState("1000")
  const [ordering, setOrdering] = useState(false)
  const [tradeFeedback, setTradeFeedback] = useState<string | null>(null)

  const [slInput, setSlInput] = useState("")
  const [tpInput, setTpInput] = useState("")
  const [savingSltp, setSavingSltp] = useState(false)

  const [confirmingForfeit, setConfirmingForfeit] = useState(false)
  const [forfeiting, setForfeiting] = useState(false)
  const [result, setResult] = useState<ReplayCompletionResult | null>(null)

  const epochRef = useRef(0)
  const steppingRef = useRef(false)

  // Lazy-loaded tab data: NEVER fire history/leaderboard on initial mount while viewing Thực chiến!
  const [historyData, setHistoryData] = useState<ReplayHistoryResponse | null>(null)
  const [historySettled, setHistorySettled] = useState(false)
  const [lbData, setLbData] = useState<ReplayLeaderboardResponse | null>(null)
  const [lbSettled, setLbSettled] = useState(false)

  const reloadHistory = useCallback(async () => {
    try {
      setHistoryData(await replayApi.history())
    } catch {
      // Non-fatal
    } finally {
      setHistorySettled(true)
    }
  }, [])

  const reloadLeaderboard = useCallback(async () => {
    try {
      setLbData(await replayApi.leaderboard(25))
    } catch {
      // Non-fatal
    } finally {
      setLbSettled(true)
    }
  }, [])

  useEffect(() => {
    if (authLoading) return
    let cancelled = false
    if (pageTab === "history" && authed && !historyData && !historySettled) {
      replayApi
        .history()
        .then((data) => {
          if (!cancelled) setHistoryData(data)
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setHistorySettled(true)
        })
    } else if ((pageTab === "leaderboard" || !authed) && !lbData && !lbSettled) {
      replayApi
        .leaderboard(25)
        .then((data) => {
          if (!cancelled) setLbData(data)
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setLbSettled(true)
        })
    }
    return () => {
      cancelled = true
    }
  }, [authLoading, authed, pageTab, historyData, historySettled, lbData, lbSettled])

  const historyLoading = pageTab === "history" && authed && !historySettled && !historyData
  const lbLoading = (pageTab === "leaderboard" || !authed) && !lbSettled && !lbData

  const applyActiveSession = useCallback((sess: PublicReplaySession) => {
    setSession(sess)
    setCandles(sess.candles)
    setLiveState(sess.state)
    setScenario(sess.mode)
    setBarsToPlay(sess.barsToPlay >= 90 ? 90 : sess.barsToPlay >= 60 ? 60 : 40)
    setResult(null)
    setConfirmingForfeit(false)
    setPlaying(false)
    setSide("BUY")
    setTradeFeedback(null)
    setDailyLimitReached(false)
    setSlInput(sess.state.stopLossPrice ? String(sess.state.stopLossPrice) : "")
    setTpInput(sess.state.takeProfitPrice ? String(sess.state.takeProfitPrice) : "")
    const curClose = sess.candles[sess.candles.length - 1]?.close ?? 25_000
    const defaultQty = Math.max(100, Math.floor(250_000_000 / Math.max(1000, curClose) / 100) * 100)
    setQtyInput(String(defaultQty))
  }, [])

  const startNewGame = useCallback(
    async (
      nextScenario: ReplayScenarioMode = scenario,
      nextBars: 40 | 60 | 90 = barsToPlay,
    ) => {
      const epoch = ++epochRef.current
      setLoadingSession(true)
      setSessionError(null)
      setUpgradeHint(null)
      setPlaying(false)
      setConfirmingForfeit(false)
      setResult(null)
      setTradeFeedback(null)
      try {
        const res = await replayApi.startSession({ mode: nextScenario, barsToPlay: nextBars })
        if (epochRef.current !== epoch) return
        setEntitlements(res.entitlements)
        applyActiveSession(res.session)
      } catch (err: unknown) {
        if (epochRef.current !== epoch) return
        const parsed = extractApiError(err, "Không thể khởi tạo ván thực tập mới.")
        if (parsed.code === "DAILY_REPLAY_LIMIT_REACHED" || parsed.status === 429) {
          setDailyLimitReached(true)
          setSession(null)
          setCandles([])
          setLiveState(null)
          setSessionError(parsed.message)
          void replayApi.entitlements().then(setEntitlements).catch(() => {})
        } else if (parsed.code === "PLAN_UPGRADE_REQUIRED" || parsed.status === 403) {
          setUpgradeHint(parsed.message)
        } else {
          setSessionError(parsed.message)
        }
      } finally {
        if (epochRef.current === epoch) {
          setLoadingSession(false)
        }
      }
    },
    [scenario, barsToPlay, applyActiveSession],
  )

  // Initial mount: resume unfinished session for signed-in users; keep public guest view zero-401
  useEffect(() => {
    if (authLoading || !authed) return
    let cancelled = false
    const init = async () => {
      setLoadingSession(true)
      try {
        const activeRes = await replayApi.active()
        if (cancelled) return
        setEntitlements(activeRes.entitlements)
        if (activeRes.session) {
          applyActiveSession(activeRes.session)
          setLoadingSession(false)
          return
        }
        if (
          activeRes.entitlements.dailyLimit != null &&
          (activeRes.entitlements.dailyRemaining ?? 0) <= 0
        ) {
          setDailyLimitReached(true)
          setLoadingSession(false)
          return
        }
        const defaultLen: 40 | 60 | 90 = activeRes.entitlements.allowedBarLengths.includes(60)
          ? 60
          : 40
        setBarsToPlay(defaultLen)
        const started = await replayApi.startSession({ mode: "RANDOM", barsToPlay: defaultLen })
        if (cancelled) return
        setEntitlements(started.entitlements)
        applyActiveSession(started.session)
      } catch (err: unknown) {
        if (cancelled) return
        const parsed = extractApiError(err, "Không thể tải Phòng tập Nến.")
        if (parsed.code === "DAILY_REPLAY_LIMIT_REACHED" || parsed.status === 429) {
          setDailyLimitReached(true)
        } else {
          setSessionError(parsed.message)
        }
      } finally {
        if (!cancelled) setLoadingSession(false)
      }
    }
    void init()
    return () => {
      cancelled = true
    }
  }, [authLoading, authed, applyActiveSession])

  const currentIndex = liveState?.currentIndex ?? 0
  const lastBarIndex = session ? session.totalBars - 1 : 0
  const isAtEnd = Boolean(session && currentIndex >= lastBarIndex)
  const barsElapsed = session
    ? result && !result.forfeited
      ? session.barsToPlay
      : Math.min(session.barsToPlay, Math.max(1, currentIndex - session.warmupBars + 1))
    : 0
  const currentCandle = candles[candles.length - 1] ?? null

  const performStep = useCallback(
    async (steps: 1 | 5) => {
      if (!session || result || isAtEnd || steppingRef.current) return
      const epoch = epochRef.current
      steppingRef.current = true
      setStepping(true)
      setConfirmingForfeit(false)
      try {
        const res = await replayApi.step(session.sessionId, steps)
        if (epochRef.current !== epoch) return
        if (res.newCandles.length > 0) {
          setCandles((prev) => [...prev, ...res.newCandles])
        }
        setLiveState(res.state)
        if (res.state.shares === 0) {
          setSlInput("")
          setTpInput("")
        }
        if (res.autoTriggeredEvents.length > 0) {
          const ev = res.autoTriggeredEvents[res.autoTriggeredEvents.length - 1]
          const tag = ev.trigger === "STOP_LOSS" ? "Cắt lỗ (SL)" : "Chốt lời (TP)"
          setTradeFeedback(
            `Tự động kích hoạt ${tag}: bán ${fmt(ev.quantity)} CP @ ${fmt(ev.price)} ₫ (${signedPctVi(ev.pnlPct ?? 0, 1)}).`,
          )
        }
        if (res.completion) {
          setPlaying(false)
          setResult(res.completion)
          if (historyData) void reloadHistory()
          if (lbData) void reloadLeaderboard()
          void replayApi.entitlements().then(setEntitlements).catch(() => {})
        }
      } catch (err: unknown) {
        if (epochRef.current !== epoch) return
        setPlaying(false)
        setTradeFeedback(extractApiError(err, "Không thể tua nến lúc này.").message)
      } finally {
        steppingRef.current = false
        if (epochRef.current === epoch) setStepping(false)
      }
    },
    [session, result, isAtEnd, historyData, lbData, reloadHistory, reloadLeaderboard],
  )

  // Clean sequential server-stepped auto-play loop (never overlaps HTTP calls)
  useEffect(() => {
    if (!playing || !session || result || isAtEnd || stepping) return
    const timer = window.setTimeout(() => {
      void performStep(1)
    }, speedMs)
    return () => window.clearTimeout(timer)
  }, [playing, session, result, isAtEnd, stepping, speedMs, performStep])

  // Keyboard shortcuts: Space = play/pause, ArrowRight = +1 bar
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (pageTab !== "play" || !session || result || rulesOpen) return
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return
      if (e.code === "Space") {
        e.preventDefault()
        if (!isAtEnd) setPlaying((p) => !p)
      } else if (e.code === "ArrowRight") {
        e.preventDefault()
        setPlaying(false)
        void performStep(1)
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [pageTab, session, result, rulesOpen, isAtEnd, performStep])

  const handleForfeit = useCallback(async () => {
    if (!session || forfeiting || result) return
    const epoch = epochRef.current
    setPlaying(false)
    setForfeiting(true)
    try {
      const res = await replayApi.forfeit(session.sessionId)
      if (epochRef.current !== epoch) return
      if (res.remainingCandles.length > 0) {
        setCandles((prev) => [...prev, ...res.remainingCandles])
      }
      setLiveState(res.state)
      setResult(res.completion)
      setConfirmingForfeit(false)
      if (historyData) void reloadHistory()
      if (lbData) void reloadLeaderboard()
      void replayApi.entitlements().then(setEntitlements).catch(() => {})
    } catch (err: unknown) {
      if (epochRef.current !== epoch) return
      setTradeFeedback(extractApiError(err, "Không thể lật bài ván này.").message)
    } finally {
      if (epochRef.current === epoch) setForfeiting(false)
    }
  }, [session, forfeiting, result, historyData, lbData, reloadHistory, reloadLeaderboard])

  const handlePlaceOrder = async () => {
    if (!session || !liveState || !currentCandle || result || ordering) return
    const parsedQty = Math.floor(Number(qtyInput.replace(/\D/g, "")) / 100) * 100
    if (!Number.isFinite(parsedQty) || parsedQty < 100) {
      setTradeFeedback("Khối lượng tối thiểu là 100 cổ phiếu (bội số 100).")
      return
    }
    setPlaying(false)
    setOrdering(true)
    setTradeFeedback(null)
    try {
      const res = await replayApi.placeOrder(session.sessionId, { side, quantity: parsedQty })
      setLiveState(res.state)
      setTradeFeedback(res.message)
      if (res.state.shares === 0) {
        setSlInput("")
        setTpInput("")
      }
    } catch (err: unknown) {
      setTradeFeedback(extractApiError(err, "Không thể khớp lệnh lúc này.").message)
    } finally {
      setOrdering(false)
    }
  }

  const handleSaveSltp = async (override?: { sl: number | null; tp: number | null }) => {
    if (!session || !liveState || result || savingSltp) return
    if (!entitlements?.allowSltp) {
      setUpgradeHint("Đặt sẵn Cắt lỗ (SL) & Chốt lời (TP) tự động là đặc quyền gói Pro trở lên.")
      return
    }
    const sl =
      override !== undefined
        ? override.sl
        : slInput.trim()
          ? Math.round(Number(slInput.replace(/\D/g, "")))
          : null
    const tp =
      override !== undefined
        ? override.tp
        : tpInput.trim()
          ? Math.round(Number(tpInput.replace(/\D/g, "")))
          : null

    setSavingSltp(true)
    try {
      const res = await replayApi.updateSltp(session.sessionId, {
        stopLossPrice: sl && sl > 0 ? sl : null,
        takeProfitPrice: tp && tp > 0 ? tp : null,
      })
      setLiveState(res.state)
      setSlInput(res.state.stopLossPrice ? String(res.state.stopLossPrice) : "")
      setTpInput(res.state.takeProfitPrice ? String(res.state.takeProfitPrice) : "")
      setTradeFeedback(
        res.state.stopLossPrice || res.state.takeProfitPrice
          ? `Đã cập nhật tự động: ${res.state.stopLossPrice ? `SL ${fmt(res.state.stopLossPrice)} ₫` : ""}${
              res.state.stopLossPrice && res.state.takeProfitPrice ? " · " : ""
            }${res.state.takeProfitPrice ? `TP ${fmt(res.state.takeProfitPrice)} ₫` : ""}.`
          : "Đã xóa ngưỡng Cắt lỗ / Chốt lời tự động.",
      )
    } catch (err: unknown) {
      setTradeFeedback(extractApiError(err, "Không thể cập nhật SL/TP.").message)
    } finally {
      setSavingSltp(false)
    }
  }

  const applyQtyPercent = (pct: number) => {
    if (!currentCandle || !liveState || currentCandle.close <= 0) return
    if (side === "BUY") {
      const budget = liveState.cash * (pct / 100)
      const maxShares = Math.floor(budget / (currentCandle.close * (1 + FEE_RATE)) / 100) * 100
      setQtyInput(String(Math.max(0, maxShares)))
    } else {
      const sharesToSell = Math.floor((liveState.sellableShares * (pct / 100)) / 100) * 100
      setQtyInput(String(Math.max(0, sharesToSell)))
    }
  }

  const visibleTvCandles = useMemo<TvCandle[]>(() => {
    return candles.map((c) => ({
      timestamp: 0,
      date: c.label,
      label: c.label,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
      volume: c.volume,
    }))
  }, [candles])

  const tvTradingOverlay = useMemo<TvTradingOverlay | undefined>(() => {
    if (!session || !currentCandle || !liveState) return undefined
    const prevClose = candles[Math.max(0, candles.length - 2)]?.close ?? currentCandle.open
    const activeSym = result ? result.reveal.symbol : session.mysteryCode

    // Render active Stop-Loss & Take-Profit right on TradingView Canvas using native openOrders tags
    const sltpLines: TvOpenOrderOverlay[] = []
    if (!result && liveState.shares > 0) {
      if (liveState.stopLossPrice && liveState.stopLossPrice > 0) {
        sltpLines.push({
          id: "replay-sl",
          side: "SELL",
          orderType: "SL",
          price: liveState.stopLossPrice,
          quantity: liveState.shares,
          status: "PENDING",
        })
      }
      if (liveState.takeProfitPrice && liveState.takeProfitPrice > 0) {
        sltpLines.push({
          id: "replay-tp",
          side: "BUY", // Renders in green/gain tone cleanly for Take-Profit line
          orderType: "TP",
          price: liveState.takeProfitPrice,
          quantity: liveState.shares,
          status: "PENDING",
        })
      }
    }

    return {
      symbol: activeSym,
      stockName: result ? result.reveal.stockName : "Dữ liệu lịch sử ẩn danh · Cấp từng phiên",
      exchange: "HOSE",
      currentPrice: currentCandle.close,
      refPrice: prevClose,
      ceilingPrice: Math.round((prevClose * 1.07) / 10) * 10,
      floorPrice: Math.round((prevClose * 0.93) / 10) * 10,
      isLive: false,
      orderSide: side,
      orderPrice: 0,
      hasDraftOrder: false,
      positionAvgPrice: liveState.shares > 0 ? liveState.avgCost : null,
      positionQuantity: liveState.shares > 0 ? liveState.shares : null,
      openOrders: sltpLines,
      tradeMarkers: liveState.executedTrades.map((t) => ({
        barIndex: t.barIndex,
        side: t.side,
        price: t.price,
        quantity: t.quantity,
        pnlPct: t.pnlPct,
      })),
      onPickPriceFromChart: () => {},
    }
  }, [session, candles, currentCandle, liveState, result, side])

  const planCode = entitlements?.planCode ?? "FREE"
  const isProOrAbove = planCode === "PRO" || planCode === "PREMIUM"
  const parsedQty = Math.floor(Number(qtyInput.replace(/\D/g, "")) / 100) * 100 || 0
  const estValue = currentCandle ? parsedQty * currentCandle.close : 0

  const handleDownloadResultCard = () => {
    if (!result) return
    downloadInstitutionalSharePng({
      filename: `aiinvest-phong-tap-nen-${result.reveal.symbol}`,
      kicker: `PHÒNG TẬP NẾN HOSE · HẠNG ${result.forfeited ? "BỎ CUỘC" : result.run.grade}`,
      title: `Lật bài ${result.reveal.symbol} — ${signedPctVi(result.run.returnPct, 2)}`,
      subtitle: `${fmtFullDateVi(result.reveal.startDate)} – ${fmtFullDateVi(result.reveal.endDate)} · Vốn giả lập 1 tỷ ₫ · Luật T+2.5`,
      headlineLabel: "Alpha vs Mua & Giữ",
      headlineValue: signedPctVi(result.run.alphaPct, 2),
      headlineTone: result.run.alphaPct >= 0 ? "gain" : "loss",
      subHeadline: `Mua & Giữ ${signedPctVi(result.run.buyHoldPct, 2)}`,
      metrics: [
        {
          label: "Xếp hạng ván tập",
          value: result.forfeited ? "Bỏ cuộc" : `Hạng ${result.run.grade}`,
          tone: result.run.grade === "S" || result.run.grade === "A" ? "teal" : "mineral",
        },
        {
          label: "Lợi nhuận của bạn",
          value: signedPctVi(result.run.returnPct, 2),
          tone: result.run.returnPct >= 0 ? "gain" : "loss",
        },
        {
          label: "Max Drawdown",
          value: signedPctVi(result.run.maxDrawdownPct, 2),
          tone: "loss",
        },
        {
          label: "Số lệnh khớp",
          value: `${result.run.totalTrades} lệnh`,
        },
      ],
      footerLeft: "aiinvest.cloud/replay",
      footerRight: "Luyện đọc nến HOSE ẩn mã miễn phí · AIInvest Việt Nam",
    })
  }

  return (
    <div
      className={
        authed
          ? "relative w-full min-h-[calc(100dvh-48px)] lg:h-[calc(100dvh-48px)] bg-surface flex flex-col"
          : "relative w-full min-h-[calc(100dvh-48px)] bg-surface flex flex-col"
      }
    >
      {/* Unified 48px Frameless Workspace Header */}
      <header className="min-h-[48px] px-4 sm:px-5 border-b border-line bg-surface flex flex-wrap items-center justify-between gap-x-4 gap-y-2 shrink-0">
        <div className="flex items-center gap-2.5 py-1.5">
          <h1 className="text-[15px] font-semibold tracking-tight text-ink whitespace-nowrap">
            Phòng tập Nến
          </h1>
          <button
            type="button"
            onClick={() => setRulesOpen(true)}
            className="inline-flex h-6.5 items-center rounded-[5px] border border-line bg-surface px-2 text-[11.5px] font-medium text-secondary hover:border-line-strong hover:text-ink transition-colors whitespace-nowrap"
          >
            Luật chơi &amp; Điểm
          </button>
        </div>

        <div role="tablist" aria-label="Chế độ phòng tập nến" className="flex items-center gap-5 h-12">
          {(
            [
              { id: "play" as const, label: "Thực chiến" },
              {
                id: "history" as const,
                label: historyData ? `Lịch sử (${historyData.totalRuns})` : "Lịch sử",
              },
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
                onClick={() => {
                  if (t.id === "history" && !authed) {
                    promptGuestReplayAuth()
                    return
                  }
                  setPageTab(t.id)
                }}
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
          {/* Tier & Daily Quota Pill */}
          {entitlements && (
            <Link
              to="/billing"
              title={
                entitlements.dailyLimit != null
                  ? `Gói ${entitlements.planDisplayName}: còn ${entitlements.dailyRemaining}/${entitlements.dailyLimit} ván hôm nay. Bấm để nâng cấp Pro không giới hạn.`
                  : `Gói ${entitlements.planDisplayName}: không giới hạn số ván thực tập.`
              }
              className={`hidden xl:inline-flex h-8 items-center gap-1.5 rounded-[6px] border px-2.5 font-mono text-[11px] font-medium whitespace-nowrap transition-colors tnum ${
                entitlements.dailyLimit != null
                  ? (entitlements.dailyRemaining ?? 0) === 0
                    ? "border-loss/40 bg-loss/10 text-loss"
                    : "border-line bg-paper text-secondary hover:border-mineral hover:text-ink"
                  : "border-mineral/35 bg-mineral/10 text-mineral"
              }`}
            >
              <span>
                {entitlements.dailyLimit != null
                  ? `Free · ${entitlements.dailyRemaining}/${entitlements.dailyLimit} ván`
                  : `${entitlements.planDisplayName} · Không giới hạn`}
              </span>
            </Link>
          )}

          {/* Scenario Selector (shows Pro lock for Free users) */}
          <select
            aria-label="Chọn kịch bản lịch sử"
            value={scenario}
            onChange={(e) => {
              if (!authed) {
                promptGuestReplayAuth()
                return
              }
              const next = e.target.value as ReplayScenarioMode
              const allowed = entitlements?.allowedModes.includes(next) ?? next === "RANDOM"
              if (!allowed) {
                setUpgradeHint(
                  "Các kịch bản chuyên đề (Sóng giảm 2022, Phục hồi 2023, Tích lũy 2024) dành cho gói Pro trở lên.",
                )
                return
              }
              setScenario(next)
              setPageTab("play")
              void startNewGame(next, barsToPlay)
            }}
            className="h-8 rounded-[6px] border border-line bg-paper px-2.5 text-[12px] font-medium text-ink whitespace-nowrap focus:border-mineral focus:outline-none"
          >
            {SCENARIOS.map((s) => {
              const locked = s.proOnly && !isProOrAbove
              return (
                <option key={s.id} value={s.id}>
                  {locked ? `${s.label} (Pro)` : s.label}
                </option>
              )
            })}
          </select>

          {/* Bar Length Segmented Pill (40P free; 60P/90P Pro+) */}
          <div
            role="group"
            aria-label="Số phiên thực tập"
            className="hidden sm:inline-flex h-8 items-center rounded-[6px] border border-line bg-paper p-0.5 font-mono text-[11px] shrink-0"
          >
            {([40, 60, 90] as const).map((cnt) => {
              const locked = entitlements ? !entitlements.allowedBarLengths.includes(cnt) : cnt > 40
              return (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => {
                    if (!authed) {
                      promptGuestReplayAuth()
                      return
                    }
                    if (locked) {
                      setUpgradeHint(`Độ dài ${cnt} phiên dành cho gói Pro trở lên (gói Free hỗ trợ 40P).`)
                      return
                    }
                    setBarsToPlay(cnt)
                    setPageTab("play")
                    void startNewGame(scenario, cnt)
                  }}
                  title={locked ? `${cnt} phiên — Dành cho gói Pro` : `${cnt} phiên lịch sử`}
                  className={`h-full inline-flex items-center gap-0.5 rounded-[4px] px-2 font-semibold transition-colors tnum ${
                    barsToPlay === cnt && !locked
                      ? "bg-soft text-ink"
                      : locked
                        ? "text-muted/65 hover:text-ink"
                        : "text-muted hover:text-ink"
                  }`}
                >
                  <span>{cnt}P</span>
                  {locked && <Lock className="h-2.5 w-2.5 text-gold" aria-hidden="true" />}
                </button>
              )
            })}
          </div>

          <button
            type="button"
            disabled={authed && loadingSession}
            onClick={() => {
              if (!authed) {
                promptGuestReplayAuth()
                return
              }
              setPageTab("play")
              void startNewGame(scenario, barsToPlay)
            }}
            className="btn-primary-tone inline-flex h-8 items-center gap-1.5 rounded-[6px] px-3 text-[12px] font-semibold whitespace-nowrap disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${authed && loadingSession ? "animate-spin" : ""}`} aria-hidden="true" />
            <span>{authed ? "Ván mới" : "Bắt đầu miễn phí"}</span>
          </button>
        </div>
      </header>

      {/* Non-blocking Plan Upgrade Strip when Free user clicks a Pro control */}
      {upgradeHint && (
        <div
          role="status"
          className="px-5 py-2 border-b border-gold/30 bg-gold/10 flex flex-wrap items-center justify-between gap-2 text-[12px] shrink-0"
        >
          <div className="flex items-center gap-2 text-ink min-w-0">
            <Lock className="h-3.5 w-3.5 text-gold shrink-0" aria-hidden="true" />
            <span>{upgradeHint}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Link
              to="/billing"
              className="inline-flex items-center gap-1 rounded-[5px] bg-ink px-2.5 py-1 text-[11.5px] font-semibold text-paper hover:opacity-90 transition-opacity"
            >
              <span>Nâng cấp Pro (75k/tháng)</span>
              <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
            </Link>
            <button
              type="button"
              onClick={() => setUpgradeHint(null)}
              aria-label="Đóng gợi ý nâng cấp"
              className="p-1 text-muted hover:text-ink"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: LIVE REPLAY TERMINAL */}
      {pageTab === "play" && (
        <div className="flex-1 min-h-0 flex flex-col">
          {/* Reveal Result Banner when game finishes (Completed or Forfeited) */}
          {result && (
            <section
              aria-label="Kết quả chấm điểm và lật bài mã cổ phiếu"
              className="px-5 py-3 border-b border-line bg-paper/55 flex flex-wrap items-center justify-between gap-4 shrink-0"
            >
              <div className="flex items-center gap-4 min-w-0">
                <span
                  className={`inline-flex items-center justify-center min-w-[38px] px-2 h-9 shrink-0 rounded-[6px] border font-mono font-bold ${
                    result.forfeited ? "text-[11px]" : "text-[18px]"
                  } ${GRADE_STYLE[result.run.grade] ?? GRADE_STYLE.B}`}
                >
                  {result.forfeited ? "Bỏ cuộc" : result.run.grade}
                </span>
                <div className="min-w-0">
                  <div className="flex items-baseline gap-2 flex-wrap">
                    <h2 className="text-[14px] font-semibold text-ink">
                      Lật bài{" "}
                      <span className="font-mono font-bold text-mineral">{result.reveal.symbol}</span>
                    </h2>
                    {result.reveal.stockName &&
                      result.reveal.stockName.trim().toUpperCase() !==
                        result.reveal.symbol.trim().toUpperCase() && (
                        <span className="text-[12px] text-secondary truncate">
                          {result.reveal.stockName}
                        </span>
                      )}
                    <span className="font-mono text-[11.5px] text-muted tnum">
                      {fmtFullDateVi(result.reveal.startDate)} – {fmtFullDateVi(result.reveal.endDate)}
                    </span>
                    <span
                      className={`text-[11.5px] font-medium ${
                        result.qualifiedForLeaderboard ? "text-gain" : "text-muted"
                      }`}
                    >
                      ·{" "}
                      {result.forfeited
                        ? "Bỏ cuộc sớm (không tính Top)"
                        : result.qualifiedForLeaderboard
                          ? "Đã ghi danh Top điểm cao"
                          : "Cần ≥ 2 lệnh để vào Top"}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[12px] tnum">
                    <span>
                      Bạn{" "}
                      <strong className={result.run.returnPct >= 0 ? "text-gain" : "text-loss"}>
                        {signedPctVi(result.run.returnPct, 2)}
                      </strong>
                    </span>
                    <span>
                      Mua &amp; Giữ{" "}
                      <strong className={result.run.buyHoldPct >= 0 ? "text-ink" : "text-loss"}>
                        {signedPctVi(result.run.buyHoldPct, 2)}
                      </strong>
                    </span>
                    <span>
                      Alpha{" "}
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

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleDownloadResultCard}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-line bg-surface px-2.5 text-[12px] font-medium text-ink-2 hover:border-ink hover:text-ink transition-colors"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Tải thẻ PNG</span>
                </button>
                <Link
                  to={`/trade?symbol=${encodeURIComponent(result.reveal.symbol)}`}
                  className="inline-flex h-8 items-center gap-1 rounded-[6px] border border-line-strong bg-surface px-3 text-[12px] font-medium text-ink hover:border-ink transition-colors"
                >
                  <span>Xem {result.reveal.symbol}</span>
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
                <button
                  type="button"
                  onClick={() => void startNewGame(scenario, barsToPlay)}
                  className="btn-primary-tone inline-flex h-8 items-center rounded-[6px] px-3.5 text-[12px] font-semibold"
                >
                  Chơi ván mới
                </button>
              </div>
            </section>
          )}

          {/* Public Ungated Guest Preview (SSR-crawlable + Zero 401 + Live Top Records) */}
          {!authed ? (
            <div className="flex-1 flex flex-col divide-y divide-line">
              <section className="px-5 py-7 lg:px-6 bg-paper/25">
                <div className="max-w-3xl space-y-3">
                  <h2 className="text-[20px] sm:text-[22px] font-semibold tracking-tight text-ink leading-snug">
                    Luyện đọc biểu đồ nến lịch sử sàn HOSE ẩn mã — miễn phí 3 ván mỗi ngày
                  </h2>
                  <p className="text-[13.5px] leading-[1.7] text-ink-2">
                    Phòng tập Nến trên AIInvest Việt Nam lấy ngẫu nhiên một chuỗi phiên giao dịch thực trên sàn HOSE, ẩn hoàn toàn tên cổ phiếu và mốc thời gian để loại bỏ thiên kiến nhìn trước tương lai. Bạn giao dịch với tài khoản giả lập{" "}
                    <strong className="font-mono text-ink">1 tỷ ₫</strong> theo đúng{" "}
                    <strong className="text-ink">luật T+2.5</strong>, phí 0,15% và nhận chấm điểm hạng{" "}
                    <strong className="font-mono text-ink">S / A / B / C / D</strong> đối chiếu trực tiếp với Mua &amp; Giữ.
                  </p>
                  <div className="pt-1 flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={promptGuestReplayAuth}
                      className="btn-primary-tone inline-flex h-9 items-center gap-1.5 rounded-[6px] px-4 text-[12.5px] font-semibold"
                    >
                      <Play className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Bắt đầu ván luyện nến miễn phí</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setRulesOpen(true)}
                      className="inline-flex h-9 items-center rounded-[6px] border border-line bg-surface px-3.5 text-[12.5px] font-medium text-ink-2 hover:border-ink hover:text-ink transition-colors"
                    >
                      Xem luật chơi &amp; cách tính hạng
                    </button>
                    <Link
                      to="/arena"
                      className="inline-flex h-9 items-center gap-1 px-2 text-[12.5px] font-medium text-mineral hover:underline"
                    >
                      <span>Xem Đấu trường 1 Tỷ</span>
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              </section>

              <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-line bg-surface">
                <div className="px-5 py-4 lg:px-6">
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Ẩn mã &amp; chống nhìn trước
                  </dt>
                  <dd className="mt-1 text-[12.5px] leading-relaxed text-secondary">
                    Máy chủ cấp từng phiên lịch sử thật của sàn HOSE — chỉ lật bài tên cổ phiếu và giai đoạn sau khi kết thúc ván.
                  </dd>
                </div>
                <div className="px-5 py-4 lg:px-6">
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Chuẩn luật HOSE T+2.5
                  </dt>
                  <dd className="mt-1 text-[12.5px] leading-relaxed text-secondary">
                    Đặt lệnh lô chẵn 100 CP, phí khớp 0,15%, cổ phiếu về tài khoản sau 2 phiên mới được bán — sát thực chiến thị trường Việt Nam.
                  </dd>
                </div>
                <div className="px-5 py-4 lg:px-6">
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Chấm điểm Alpha &amp; Max DD
                  </dt>
                  <dd className="mt-1 text-[12.5px] leading-relaxed text-secondary">
                    Xếp hạng S/A/B/C/D dựa trên tỷ suất thực đạt, mức vượt trội (Alpha) so với Mua &amp; Giữ và độ sụt giảm tài sản tối đa.
                  </dd>
                </div>
                <div className="px-5 py-4 lg:px-6">
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Miễn phí mỗi ngày
                  </dt>
                  <dd className="mt-1 text-[12.5px] leading-relaxed text-secondary">
                    Gói Free nhận 3 ván 40 phiên mỗi ngày (0₫) — không cần mua gói Bar Replay quốc tế đắt đỏ để rèn phản xạ giao dịch.
                  </dd>
                </div>
              </dl>

              <section aria-label="Kỷ lục Phòng tập Nến công khai" className="flex flex-col">
                <div className="px-5 py-3 lg:px-6 border-b border-line bg-paper/35 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-[14px] font-semibold text-ink">
                      Kỷ lục Phòng tập Nến HOSE công khai
                    </h2>
                    <p className="text-[12px] text-secondary">
                      Các ván hoàn thành 100% số phiên với tối thiểu 2 lệnh khớp, đối soát trực tiếp trên máy chủ
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPageTab("leaderboard")}
                    className="inline-flex items-center gap-1 text-[12px] font-medium text-mineral hover:underline"
                  >
                    <span>Xem toàn bộ Top điểm cao</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>

                {lbLoading && !lbData ? (
                  <div className="p-5 space-y-2">
                    {[1, 2, 3].map((i) => (
                      <div key={i} className="h-9 rounded bg-paper relative overflow-hidden">
                        <span className="skeleton-shimmer" />
                      </div>
                    ))}
                  </div>
                ) : lbData && lbData.entries.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-[12.5px]">
                      <thead>
                        <tr className="bg-soft/75 text-[10.5px] font-semibold uppercase tracking-wider text-muted border-b border-line">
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
                        {lbData.entries.slice(0, 10).map((e) => (
                          <tr key={e.id} className="hover:bg-soft/50">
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
                              <Link
                                to={`/stock/${encodeURIComponent(e.symbol)}`}
                                className="font-bold text-ink hover:text-mineral hover:underline"
                              >
                                {e.symbol}
                              </Link>{" "}
                              · {fmtFullDateVi(e.startDate)}–{fmtFullDateVi(e.endDate)}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-mono font-semibold tnum ${
                                e.returnPct >= 0 ? "text-gain" : "text-loss"
                              }`}
                            >
                              {signedPctVi(e.returnPct, 2)}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-mono font-semibold tnum ${
                                e.alphaPct >= 0 ? "text-gain" : "text-loss"
                              }`}
                            >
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
                ) : (
                  <div className="px-5 py-8 text-[12.5px] text-secondary">
                    Chưa có kỷ lục hợp lệ trong kỳ này. Tạo tài khoản miễn phí để trở thành người đầu tiên ghi danh hạng S trên Phòng tập Nến HOSE.
                  </div>
                )}
              </section>

              <section className="px-5 py-5 lg:px-6 bg-paper/20">
                <h2 className="text-[14px] font-semibold text-ink">
                  Câu hỏi thường gặp về Phòng tập Nến HOSE
                </h2>
                <div className="mt-2 divide-y divide-line/65 max-w-[88ch]">
                  <details className="py-2.5" open>
                    <summary className="cursor-pointer list-none text-[13px] font-medium text-ink">
                      Phòng tập Nến HOSE trên AIInvest Việt Nam có miễn phí không?
                    </summary>
                    <p className="mt-1.5 text-[12.5px] leading-[1.7] text-secondary">
                      Có. Tài khoản miễn phí nhận 3 ván luyện đọc nến ẩn mã (40 phiên/ván) mỗi ngày hoàn toàn miễn phí — thay thế hiệu quả cho tính năng Bar Replay trả phí hàng tháng.
                    </p>
                  </details>
                  <details className="py-2.5" open>
                    <summary className="cursor-pointer list-none text-[13px] font-medium text-ink">
                      Phòng tập Nến có áp dụng luật T+2.5 và phí giao dịch thật của HOSE không?
                    </summary>
                    <p className="mt-1.5 text-[12.5px] leading-[1.7] text-secondary">
                      Có. Lệnh khớp theo lô chẵn 100 CP, phí 0,15% và cổ phiếu chỉ bán được sau khi về tài khoản theo luật T+2.5 của thị trường Việt Nam.
                    </p>
                  </details>
                  <details className="py-2.5" open>
                    <summary className="cursor-pointer list-none text-[13px] font-medium text-ink">
                      Cách tính hạng S/A/B/C/D và điều kiện vào Top điểm cao là gì?
                    </summary>
                    <p className="mt-1.5 text-[12.5px] leading-[1.7] text-secondary">
                      Điểm hạng đánh giá đồng thời lợi nhuận ròng, Alpha vượt trội so với Mua &amp; Giữ và mức sụt giảm tối đa (Max Drawdown). Ván hoàn thành 100% số phiên với từ 2 lệnh khớp trở lên sẽ tự động ghi danh Top điểm cao.
                    </p>
                  </details>
                </div>
              </section>
            </div>
          ) : dailyLimitReached && !session ? (
            <div className="flex-1 flex items-center justify-center p-6">
              <div className="w-full max-w-[460px] space-y-4">
                <div className="space-y-1.5">
                  <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-ink">
                    Đã dùng hết {entitlements?.dailyLimit ?? 3}/{entitlements?.dailyLimit ?? 3} ván hôm nay
                  </h2>
                  <p className="text-[12.5px] text-secondary leading-relaxed">
                    Lượt miễn phí sẽ làm mới vào{" "}
                    <span className="font-mono font-medium text-ink">
                      {entitlements ? fmtResetTimeVi(entitlements.nextResetAtIso) : "00:00 ngày mai"}
                    </span>
                    . Gói Pro (75.000 ₫/tháng) mở không giới hạn số ván, toàn bộ kịch bản 2022–2024, độ dài 60P/90P và SL/TP tự động.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <Link
                    to="/billing"
                    className="btn-primary-tone inline-flex h-8.5 items-center gap-1 rounded-[6px] px-4 text-[12.5px] font-semibold"
                  >
                    <span>Nâng cấp gói Pro</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => setPageTab("history")}
                    className="inline-flex h-8.5 items-center rounded-[6px] border border-line-strong bg-surface px-3.5 text-[12.5px] font-medium text-ink hover:bg-soft transition-colors"
                  >
                    Xem lịch sử ván tập
                  </button>
                </div>
              </div>
            </div>
          ) : sessionError && !session ? (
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
          ) : loadingSession || !session || !liveState ? (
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
              {/* LEFT PANE: Server-Fed TradingView Canvas Chart + Transport Bar */}
              <div className="flex flex-col min-w-0 min-h-0">
                <div className="flex-1 min-h-[460px] flex flex-col min-w-0">
                  <TradingViewChart
                    symbol={result ? result.reveal.symbol : session.mysteryCode}
                    controlledCandles={visibleTvCandles}
                    controlledSessionKey={session.sessionId}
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
                      disabled={Boolean(result) || isAtEnd || stepping}
                      onClick={() => {
                        setPlaying(false)
                        void performStep(1)
                      }}
                      title="Phím mũi tên phải (→)"
                      className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-line-strong bg-surface px-2.5 text-[12px] font-medium text-ink hover:bg-soft disabled:opacity-45"
                    >
                      <StepForward className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>+1 phiên</span>
                    </button>

                    <button
                      type="button"
                      disabled={Boolean(result) || isAtEnd || stepping}
                      onClick={() => {
                        setPlaying(false)
                        void performStep(5)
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
                          { ms: 240 as const, label: "2x" },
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

                  <div className="flex items-center gap-2">
                    <span className="hidden xl:inline text-[11px] text-muted">
                      Phím tắt: <kbd className="rounded border border-line px-1 py-0.5 font-mono text-[10px]">Space</kbd> chạy ·{" "}
                      <kbd className="rounded border border-line px-1 py-0.5 font-mono text-[10px]">→</kbd> +1 phiên
                    </span>
                    {!result &&
                      (confirmingForfeit ? (
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] text-warning hidden sm:inline">
                            Bỏ cuộc sẽ không tính Top?
                          </span>
                          <button
                            type="button"
                            disabled={forfeiting}
                            onClick={() => void handleForfeit()}
                            className="h-8 rounded-[6px] bg-loss px-2.5 text-[11.5px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
                          >
                            {forfeiting ? "Đang lật..." : "Xác nhận lật bài"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmingForfeit(false)}
                            className="h-8 rounded-[6px] border border-line bg-surface px-2 text-[11.5px] text-secondary hover:text-ink"
                          >
                            Hủy
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setPlaying(false)
                            setConfirmingForfeit(true)
                          }}
                          title="Xem trước đáp án ngay — ván bỏ cuộc sớm sẽ không được tính vào Top điểm cao"
                          className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-line-strong bg-surface px-3 text-[12px] font-medium text-secondary hover:border-warning/50 hover:text-warning transition-colors"
                        >
                          <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Bỏ cuộc &amp; Lật bài</span>
                        </button>
                      ))}
                  </div>
                </div>
              </div>

              {/* RIGHT PANE: Practice 1B Account, Order Ticket, Auto SL/TP & Trade Log */}
              <aside className="flex flex-col min-w-0 bg-surface overflow-y-auto">
                {/* NAV Summary — frameless ledger style matching /trade & /portfolio */}
                <div className="px-4 py-3.5 border-b border-line space-y-3">
                  <div>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[12px] font-medium text-muted">
                        Tài sản ván tập
                      </span>
                      <span
                        className={`font-mono text-[12px] font-semibold tnum ${
                          liveState.returnPct > 0
                            ? "text-gain"
                            : liveState.returnPct < 0
                              ? "text-loss"
                              : "text-secondary"
                        }`}
                      >
                        {signedPctVi(liveState.returnPct, 2)}
                      </span>
                    </div>
                    <div className="mt-1 text-[22px] font-semibold leading-none tracking-[-0.02em] text-ink">
                      {fmtVnd(liveState.nav)}
                    </div>
                  </div>

                  <dl className="pt-2.5 border-t border-line/80 space-y-1.5 text-[12px]">
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-muted">Sức mua tiền mặt</dt>
                      <dd className="font-mono font-medium text-ink tnum whitespace-nowrap">
                        {fmtVnd(liveState.cash)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="text-muted">
                        Đang giữ
                        {liveState.pendingT2Shares > 0 && (
                          <span className="ml-1 text-[11px] text-warning">(chờ T+2.5)</span>
                        )}
                      </dt>
                      <dd className="font-mono font-medium text-ink tnum whitespace-nowrap">
                        {fmt(liveState.shares)} CP
                      </dd>
                    </div>
                    {liveState.shares > 0 && (
                      <div className="flex items-center justify-between gap-2 text-[11.5px]">
                        <dt className="text-muted">Giá vốn · Khả dụng</dt>
                        <dd className="font-mono text-secondary tnum whitespace-nowrap">
                          {fmt(Math.round(liveState.avgCost))} ₫ ·{" "}
                          <span className="font-medium text-ink">{fmt(liveState.sellableShares)}</span>
                        </dd>
                      </div>
                    )}
                  </dl>
                </div>

                {/* Order Ticket */}
                <div className="px-4 py-3.5 border-b border-line space-y-3">
                  <div className="grid grid-cols-2 rounded-[8px] border border-line bg-paper p-0.5 text-[12px] font-semibold">
                    <button
                      type="button"
                      onClick={() => setSide("BUY")}
                      className={`h-8 rounded-[6px] transition-colors ${
                        side === "BUY" ? "bg-gain text-white" : "text-secondary hover:text-ink"
                      }`}
                    >
                      MUA
                    </button>
                    <button
                      type="button"
                      onClick={() => setSide("SELL")}
                      className={`h-8 rounded-[6px] transition-colors ${
                        side === "SELL" ? "bg-loss text-white" : "text-secondary hover:text-ink"
                      }`}
                    >
                      BÁN
                    </button>
                  </div>

                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-secondary">Giá khớp đóng cửa</span>
                    <span className="font-mono font-bold text-ink tnum">
                      {currentCandle ? `${fmt(currentCandle.close)} ₫` : "—"}
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11.5px]">
                      <label htmlFor="replay-qty" className="text-secondary">
                        Khối lượng (bội số 100 CP)
                      </label>
                      <span className="font-mono text-[11px] text-muted tnum">
                        {side === "SELL" ? `Khả dụng: ${fmt(liveState.sellableShares)}` : "Phí 0,15%"}
                      </span>
                    </div>
                    <input
                      id="replay-qty"
                      type="text"
                      inputMode="numeric"
                      value={qtyInput}
                      onChange={(e) => setQtyInput(e.target.value.replace(/[^\d]/g, ""))}
                      className="h-9 w-full rounded-[7px] border border-line-strong bg-paper px-3 font-mono text-[13px] font-semibold text-ink tnum focus:border-mineral focus:outline-none"
                    />
                    <div className="grid grid-cols-4 gap-1.5">
                      {[25, 50, 75, 100].map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => applyQtyPercent(p)}
                          className="h-7 rounded-[5px] border border-line bg-paper font-mono text-[11px] font-medium text-secondary hover:border-mineral hover:text-ink transition-colors"
                        >
                          {p}%
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11.5px] text-secondary">
                    <span>Giá trị lệnh ước tính</span>
                    <span className="font-mono font-semibold text-ink tnum">{fmtVnd(estValue)}</span>
                  </div>

                  <button
                    type="button"
                    disabled={
                      Boolean(result) ||
                      ordering ||
                      !currentCandle ||
                      parsedQty < 100 ||
                      (side === "SELL" && liveState.sellableShares < 100)
                    }
                    onClick={() => void handlePlaceOrder()}
                    className={`w-full h-9.5 rounded-[8px] text-[12.5px] font-semibold text-white transition-opacity disabled:opacity-40 ${
                      side === "BUY" ? "bg-gain hover:opacity-95" : "bg-loss hover:opacity-95"
                    }`}
                  >
                    {ordering
                      ? "Đang khớp trên server..."
                      : side === "BUY"
                        ? `Khớp lệnh MUA (${fmt(parsedQty)} CP)`
                        : `Khớp lệnh BÁN (${fmt(parsedQty)} CP)`}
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

                {/* Auto SL / TP Control — frameless section without nested card or badge noise */}
                <div className="px-4 py-3 border-b border-line space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-ink">
                      Cắt lỗ / Chốt lời tự động
                    </span>
                    {!entitlements?.allowSltp && (
                      <Link
                        to="/billing"
                        className="text-[11px] font-medium text-mineral hover:underline whitespace-nowrap"
                      >
                        Mở khóa Pro
                      </Link>
                    )}
                  </div>

                  {entitlements?.allowSltp ? (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <div className="flex items-center justify-between text-[11px] text-muted mb-1">
                            <span>Cắt lỗ (SL)</span>
                            {currentCandle && (
                              <button
                                type="button"
                                onClick={() =>
                                  setSlInput(
                                    String(Math.round((currentCandle.close * 0.93) / 10) * 10),
                                  )
                                }
                                className="font-mono text-loss hover:underline"
                              >
                                -7%
                              </button>
                            )}
                          </div>
                          <input
                            type="text"
                            inputMode="numeric"
                            placeholder="VD: 24500"
                            value={slInput}
                            onChange={(e) => setSlInput(e.target.value.replace(/[^\d]/g, ""))}
                            className="h-8 w-full rounded-[6px] border border-line bg-paper px-2.5 font-mono text-[12px] text-ink tnum focus:border-loss focus:outline-none"
                          />
                        </div>
                        <div>
                          <div className="flex items-center justify-between text-[11px] text-muted mb-1">
                            <span>Chốt lời (TP)</span>
                            {currentCandle && (
                              <button
                                type="button"
                                onClick={() =>
                                  setTpInput(
                                    String(Math.round((currentCandle.close * 1.15) / 10) * 10),
                                  )
                                }
                                className="font-mono text-gain hover:underline"
                              >
                                +15%
                              </button>
                            )}
                          </div>
                          <input
                            type="text"
                            inputMode="numeric"
                            placeholder="VD: 31000"
                            value={tpInput}
                            onChange={(e) => setTpInput(e.target.value.replace(/[^\d]/g, ""))}
                            className="h-8 w-full rounded-[6px] border border-line bg-paper px-2.5 font-mono text-[12px] text-ink tnum focus:border-gain focus:outline-none"
                          />
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={Boolean(result) || savingSltp}
                          onClick={() => void handleSaveSltp()}
                          className="flex-1 h-7.5 rounded-[6px] border border-line-strong bg-surface text-[11.5px] font-medium text-ink hover:bg-soft disabled:opacity-45 transition-colors"
                        >
                          {savingSltp ? "Đang lưu..." : "Áp dụng SL/TP"}
                        </button>
                        {(liveState.stopLossPrice || liveState.takeProfitPrice) && (
                          <button
                            type="button"
                            disabled={Boolean(result) || savingSltp}
                            onClick={() => void handleSaveSltp({ sl: null, tp: null })}
                            className="h-7.5 rounded-[6px] border border-line px-2 text-[11px] text-muted hover:text-loss"
                          >
                            Xóa
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11.5px] text-secondary leading-relaxed">
                      Tự động quét mức cắt lỗ và chốt lời mỗi phiên mới sau khi hàng về T+2.5.
                    </p>
                  )}
                </div>

                {/* Executed Trade Log — clean aligned tabular ledger */}
                <div className="flex-1 min-h-[140px] flex flex-col">
                  <div className="px-4 py-2.5 border-b border-line flex items-baseline justify-between">
                    <span className="text-[12px] font-semibold text-ink">
                      Lệnh trong ván
                    </span>
                    <span className="font-mono text-[11px] text-muted tnum">
                      {liveState.executedTrades.length}
                    </span>
                  </div>
                  <div className="flex-1 overflow-y-auto">
                    {liveState.executedTrades.length === 0 ? (
                      <p className="px-4 py-5 text-[12px] text-muted leading-relaxed">
                        Chưa có lệnh khớp. Hàng mua về tài khoản sau 2 phiên theo luật T+2.5.
                      </p>
                    ) : (
                      <table className="w-full text-[11.5px] font-mono tnum">
                        <tbody className="divide-y divide-line">
                          {[...liveState.executedTrades].reverse().map((t, idx) => (
                            <tr key={`${t.barIndex}-${idx}`}>
                              <td className="py-2 pl-4 pr-2 text-muted whitespace-nowrap">
                                P{t.barIndex + 1}
                              </td>
                              <td
                                className={`py-2 px-1.5 font-sans font-semibold whitespace-nowrap ${
                                  t.side === "BUY" ? "text-gain" : "text-loss"
                                }`}
                              >
                                {t.side === "BUY" ? "Mua" : "Bán"}
                                {t.trigger === "STOP_LOSS"
                                  ? " (SL)"
                                  : t.trigger === "TAKE_PROFIT"
                                    ? " (TP)"
                                    : ""}
                              </td>
                              <td className="py-2 px-1.5 text-right text-ink whitespace-nowrap">
                                {fmt(t.quantity)} × {fmt(t.price)}
                              </td>
                              <td className="py-2 pr-4 pl-1.5 text-right whitespace-nowrap">
                                {t.pnlPct != null ? (
                                  <span
                                    className={
                                      t.pnlPct >= 0
                                        ? "text-gain font-semibold"
                                        : "text-loss font-semibold"
                                    }
                                  >
                                    {signedPctVi(t.pnlPct, 1)}
                                  </span>
                                ) : (
                                  <span className="text-muted">—</span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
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
        <section aria-label="Lịch sử phòng tập nến của bạn" className="flex-1 flex flex-col overflow-y-auto">
          {historyData && (
            <div className="px-5 py-3 border-b border-line bg-paper/45 flex flex-wrap items-center justify-between gap-4 text-[12.5px]">
              <div className="flex flex-wrap items-center gap-6">
                <span>
                  Tổng số ván:{" "}
                  <strong className="font-mono text-ink tnum">{historyData.totalRuns}</strong>
                </span>
                {historyData.bestReturnPct != null && (
                  <span>
                    Thành tích tốt nhất:{" "}
                    <strong className="font-mono text-gain tnum">
                      {signedPctVi(historyData.bestReturnPct, 2)}
                    </strong>
                  </span>
                )}
                {historyData.avgAlphaPct != null && (
                  <span>
                    Alpha TB vs Buy &amp; Hold:{" "}
                    <strong
                      className={`font-mono tnum ${
                        historyData.avgAlphaPct >= 0 ? "text-gain" : "text-loss"
                      }`}
                    >
                      {signedPctVi(historyData.avgAlphaPct, 2)}
                    </strong>
                  </span>
                )}
              </div>
              <span className="font-mono text-[11px] text-muted">
                Hiển thị {historyData.visibleCount} / {historyData.totalRuns} (Giới hạn gói {historyData.planCode}: {historyData.historyLimit})
              </span>
            </div>
          )}

          {historyLoading && !historyData ? (
            <div className="p-6 space-y-2.5">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-10 rounded bg-paper relative overflow-hidden">
                  <span className="skeleton-shimmer" />
                </div>
              ))}
            </div>
          ) : !historyData || historyData.runs.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center p-12 text-center space-y-1.5">
              <p className="text-[13.5px] font-medium text-ink">Chưa có ván thực tập nào được lưu</p>
              <p className="text-[12px] text-secondary max-w-sm">
                Đi trọn vẹn 100% số phiên ở tab Thực chiến để nhận hạng S/A/B/C/D và ghi danh lên Top điểm cao.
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
                  {historyData.runs.map((r) => (
                    <tr key={r.id} className="hover:bg-soft/60">
                      <td className="py-2.5 pl-5 pr-3">
                        <span
                          className={`inline-grid h-6 min-w-[24px] px-1.5 place-items-center rounded-[5px] border font-bold ${
                            r.forfeited ? "text-[10px]" : "text-[11.5px]"
                          } ${GRADE_STYLE[r.grade] ?? GRADE_STYLE.B}`}
                        >
                          {r.forfeited ? "Bỏ cuộc" : r.grade}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 font-bold text-ink">{r.symbol}</td>
                      <td className="py-2.5 px-3 text-secondary">
                        {fmtFullDateVi(r.startDate)} – {fmtFullDateVi(r.endDate)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-semibold ${
                          r.returnPct >= 0 ? "text-gain" : "text-loss"
                        }`}
                      >
                        {signedPctVi(r.returnPct, 2)}
                      </td>
                      <td className="py-2.5 px-3 text-right text-secondary">
                        {signedPctVi(r.buyHoldPct, 2)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-semibold ${
                          r.alphaPct >= 0 ? "text-gain" : "text-loss"
                        }`}
                      >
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

              {historyData.lockedOlderCount > 0 && (
                <div className="px-5 py-3.5 border-t border-line bg-paper/55 flex flex-wrap items-center justify-between gap-3 text-[12px]">
                  <span className="text-secondary flex items-center gap-2">
                    <Lock className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
                    <span>
                      Còn <strong className="text-ink">{historyData.lockedOlderCount}</strong> ván cũ hơn đang được lưu trữ. Nâng cấp Pro để xem toàn bộ lịch sử.
                    </span>
                  </span>
                  <Link
                    to="/billing"
                    className="inline-flex items-center gap-1 font-semibold text-mineral hover:underline"
                  >
                    <span>Nâng cấp Pro</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: REPLAY LEADERBOARD */}
      {pageTab === "leaderboard" && (
        <section aria-label="Bảng xếp hạng Phòng tập Nến" className="flex-1 flex flex-col overflow-y-auto">
          <div className="px-5 py-2.5 border-b border-line bg-paper/45 flex flex-wrap items-center justify-between gap-2 text-[12px] text-secondary">
            <span>
              Chỉ ghi nhận các ván <strong className="text-ink">hoàn thành 100% số phiên</strong>, có tối thiểu{" "}
              <strong className="text-ink">2 lệnh khớp</strong> và được đối soát từng bước từ server (loại trừ ván bỏ cuộc sớm).
            </span>
          </div>
          {lbLoading && !lbData ? (
            <div className="p-6 space-y-2.5">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-10 rounded bg-paper relative overflow-hidden">
                  <span className="skeleton-shimmer" />
                </div>
              ))}
            </div>
          ) : !lbData || lbData.entries.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center p-12 text-center space-y-1.5">
              <p className="text-[13.5px] font-medium text-ink">Chưa có kỷ lục Phòng tập Nến hợp lệ</p>
              <p className="text-[12px] text-secondary max-w-sm">
                Hoàn thành trọn vẹn 100% ván tập với ít nhất 2 lệnh khớp để ghi danh lên bảng điểm cao toàn sàn.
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
                  {lbData.entries.map((e) => (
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
                        <strong className="text-ink">{e.symbol}</strong> ·{" "}
                        {fmtFullDateVi(e.startDate)}–{fmtFullDateVi(e.endDate)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono font-semibold tnum ${
                          e.returnPct >= 0 ? "text-gain" : "text-loss"
                        }`}
                      >
                        {signedPctVi(e.returnPct, 2)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono font-semibold tnum ${
                          e.alphaPct >= 0 ? "text-gain" : "text-loss"
                        }`}
                      >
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

      {/* Rules, Grading & Plan Comparison Modal (code-split on demand) */}
      {rulesOpen && (
        <ReplayRulesModal
          isOpen={rulesOpen}
          planCode={planCode}
          onClose={() => setRulesOpen(false)}
        />
      )}
    </div>
  )
}
