"use client"

import { useMemo, useState } from "react"
import dynamic from "next/dynamic"
import {
  ArrowLeft,
  ArrowUpRight,
  Cpu,
  Download,
  Eye,
  EyeOff,
  RefreshCw,
  Search,
  Swords,
  Trophy,
  X,
} from "lucide-react"
import { Link } from "@/lib/router"
import { useAuth } from "@/lib/auth"
import { useResource } from "@/lib/api/use-resource"
import { downloadInstitutionalSharePng } from "@/lib/share-card-canvas"
import {
  arenaApi,
  type ArenaPeriod,
  type ArenaSortBy,
} from "@/lib/api/arena"
import { PlanIdentityBadge } from "@/components/billing/PlanIdentityBadge"
import { fmtVnd, signedPctVi } from "@/lib/portfolio-analytics"
import { ArenaHeadToHeadChart } from "./_components/ArenaHeadToHeadChart"

const ArenaRulesModal = dynamic(
  () => import("./_components/ArenaRulesModal").then((m) => m.ArenaRulesModal),
  { ssr: false },
)
const RivalInsightModal = dynamic(
  () => import("./_components/RivalInsightModal").then((m) => m.RivalInsightModal),
  { ssr: false },
)

const AI_FUND_ID = "AI_12_AGENTS_FUND"

const PERIOD_TABS: Array<{ id: ArenaPeriod; label: string }> = [
  { id: "30d", label: "30 ngày" },
  { id: "90d", label: "90 ngày" },
  { id: "all", label: "Toàn kỳ" },
]

const SORT_OPTIONS: Array<{ id: ArenaSortBy; label: string; hint: string }> = [
  { id: "return", label: "Lợi nhuận %", hint: "Xếp theo tốc độ tăng trưởng NAV trong kỳ" },
  {
    id: "risk",
    label: "Hiệu quả R/DD",
    hint: "Return / max(3%, |Max DD|) — thưởng hiệu suất cao đi kèm kiểm soát rủi ro chặt",
  },
  { id: "drawdown", label: "Ít sụt giảm", hint: "Xếp theo mức sụt giảm tối đa (Max DD) thấp nhất" },
]

type TableFilter = "all" | "qualified" | "beats_ai"

function fmtRiskScore(val: number): string {
  const safe = Number.isFinite(val) ? val : 0
  return safe.toFixed(2).replace(".", ",")
}

export default function ArenaPage() {
  const { user } = useAuth()
  const [period, setPeriod] = useState<ArenaPeriod>("all")
  const [sortBy, setSortBy] = useState<ArenaSortBy>("return")
  const [filter, setFilter] = useState<TableFilter>("all")
  const [search, setSearch] = useState("")
  const [opponentId, setOpponentId] = useState<string | null>(null)
  const [rulesOpen, setRulesOpen] = useState(false)
  const [inspectTargetId, setInspectTargetId] = useState<string | null>(null)
  const [privacyBusy, setPrivacyBusy] = useState(false)
  const [privacyOverride, setPrivacyOverride] = useState<boolean | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const lbRes = useResource(
    () => arenaApi.leaderboard(period, 40, sortBy),
    [period, sortBy],
  )
  const h2hRes = useResource(
    () => (user ? arenaApi.headToHead(period, opponentId) : Promise.resolve(null)),
    [period, opponentId, user?.id],
  )

  const leaderboard = lbRes.data
  const h2h = h2hRes.data
  const arenaPublic = privacyOverride ?? leaderboard?.me?.arenaPublic ?? true

  const activeOpponent = h2h?.opponent ?? null
  const isCustomRival = Boolean(opponentId && activeOpponent && !activeOpponent.isAiFund)
  const activeOpponentName = activeOpponent?.displayName ?? "Quỹ mẫu 12 AI Agents"
  const activeOpponentShort =
    activeOpponent && !activeOpponent.isAiFund
      ? activeOpponent.displayName
      : "12 AI Agents"

  const filteredEntries = useMemo(() => {
    const raw = leaderboard?.entries ?? []
    const q = search.trim().toLowerCase()
    return raw.filter((row) => {
      if (filter === "qualified" && !row.qualified && !row.isAiFund) return false
      if (filter === "beats_ai" && !row.beatsAi && !row.isAiFund) return false
      if (q) {
        const nameHit = row.displayName.toLowerCase().includes(q)
        const symHit = row.topSymbols.some((s) => s.toLowerCase().includes(q))
        return nameHit || symHit
      }
      return true
    })
  }, [leaderboard?.entries, filter, search])

  const handleSelectDuel = (targetId: string) => {
    if (user && targetId === user.id) return
    const nextId = targetId === AI_FUND_ID ? null : targetId
    setOpponentId(nextId)
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" })
    }
  }

  const handleTogglePrivacy = async () => {
    if (!user || privacyBusy) return
    const next = !arenaPublic
    setPrivacyBusy(true)
    setPrivacyOverride(next)
    try {
      await arenaApi.updatePrivacy(next)
      setNotice(
        next
          ? "Đã bật công khai thành tích Đấu trường trên BXH và hồ sơ cá nhân."
          : "Đã chuyển thành tích Đấu trường sang chế độ riêng tư.",
      )
      void lbRes.reload()
    } catch {
      setPrivacyOverride(!next)
      setNotice("Không thể cập nhật trạng thái hiển thị lúc này.")
    } finally {
      setPrivacyBusy(false)
    }
  }

  const alphaVsOpponent = h2h?.alphaVsAiPct ?? leaderboard?.me?.alphaVsAiPct ?? 0
  const myRiskScore = h2h?.myRiskScore ?? leaderboard?.me?.riskScore ?? 0
  const opponentRiskScore =
    h2h?.aiRiskScore ?? activeOpponent?.riskScore ?? leaderboard?.aiFund?.riskScore ?? 0
  const myMaxDd = h2h?.myMaxDrawdownPct ?? leaderboard?.me?.maxDrawdownPct ?? 0
  const opponentMaxDd =
    h2h?.aiMaxDrawdownPct ??
    activeOpponent?.maxDrawdownPct ??
    leaderboard?.aiFund?.maxDrawdownPct ??
    0
  const opponentTrades = activeOpponent?.totalTrades ?? leaderboard?.aiFund?.totalTrades ?? 0
  const opponentOpenPositions =
    activeOpponent?.openPositionsCount ??
    h2h?.aiOpenPositions ??
    leaderboard?.aiFund?.openPositionsCount ??
    0

  const handleDownloadArenaCard = () => {
    const periodLabel = period === "30d" ? "30 ngày" : period === "90d" ? "90 ngày" : "Toàn kỳ"
    if (user && (h2h || leaderboard?.me)) {
      const myRet = h2h?.myReturnPct ?? leaderboard?.me?.returnPct ?? 0
      const oppRet = h2h?.aiReturnPct ?? leaderboard?.aiFund?.returnPct ?? 0
      const myNav = h2h?.myNav ?? leaderboard?.me?.navVnd ?? 1_000_000_000
      const myRank = h2h?.myRank ?? leaderboard?.me?.rank ?? null
      const totalComp = h2h?.totalCompetitors ?? leaderboard?.totalCompetitors ?? 0
      downloadInstitutionalSharePng({
        filename: `aiinvest-dau-truong-${period}`,
        kicker: `ĐẤU TRƯỜNG 1 TỶ · ${periodLabel.toUpperCase()}`,
        title: `So kè với ${activeOpponentShort}`,
        subtitle: `Tài khoản 1 tỷ ₫ khớp lệnh giá HOSE thực · Luật T+2.5`,
        headlineLabel: `Alpha vs ${activeOpponentShort}`,
        headlineValue: signedPctVi(alphaVsOpponent, 2),
        headlineTone: alphaVsOpponent >= 0 ? "gain" : "loss",
        subHeadline: `Bạn ${signedPctVi(myRet, 2)} · ${activeOpponentShort} ${signedPctVi(oppRet, 2)}`,
        metrics: [
          { label: "NAV hiện tại", value: fmtVnd(myNav) },
          {
            label: "Hạng Đấu trường",
            value: myRank ? `#${myRank} / ${totalComp}` : `— / ${totalComp}`,
            tone: "mineral",
          },
          {
            label: "Hiệu quả R/DD",
            value: fmtRiskScore(myRiskScore),
            tone: "teal",
          },
          {
            label: "Max Drawdown",
            value: signedPctVi(myMaxDd, 2),
            tone: "loss",
          },
        ],
        footerLeft: "aiinvest.cloud/arena",
        footerRight: `${leaderboard?.seasonLabel || "HOSE"} · Đối soát minh bạch công khai`,
      })
      return
    }

    const ai = leaderboard?.aiFund
    if (!ai) return
    downloadInstitutionalSharePng({
      filename: `aiinvest-quy-12-ai-agents-${period}`,
      kicker: `QUỸ MẪU 12 AI AGENTS · ${periodLabel.toUpperCase()}`,
      title: "Đấu trường 1 Tỷ HOSE",
      subtitle: `${leaderboard?.totalCompetitors ?? 0} tài khoản so kè công khai · ${leaderboard?.beatingAiCount ?? 0} đang vượt Quỹ AI`,
      headlineLabel: "Hiệu suất Quỹ 12 AI",
      headlineValue: signedPctVi(ai.returnPct, 2),
      headlineTone: ai.returnPct >= 0 ? "gain" : "loss",
      subHeadline: `NAV ${fmtVnd(ai.navVnd)}`,
      metrics: [
        { label: "Hiệu quả R/DD", value: fmtRiskScore(ai.riskScore), tone: "mineral" },
        { label: "Max Drawdown", value: signedPctVi(ai.maxDrawdownPct, 2), tone: "loss" },
        { label: "Lệnh đã khớp", value: `${ai.totalTrades} lệnh` },
        { label: "Vị thế mở", value: `${ai.openPositionsCount} mã`, tone: "teal" },
      ],
      footerLeft: "aiinvest.cloud/arena",
      footerRight: `${leaderboard?.seasonLabel || "HOSE"} · Công khai 100% lịch sử khớp lệnh`,
    })
  }

  return (
    <div className="relative w-full min-h-[calc(100dvh-48px)] bg-surface flex flex-col">
      {(lbRes.fetching || h2hRes.fetching) && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-0 inset-x-0 h-[1.5px] z-20 overflow-hidden bg-mineral/15"
        >
          <span className="skeleton-shimmer" />
        </div>
      )}

      {/* Unified 48px Frameless Workspace Header */}
      <header className="min-h-[48px] px-5 border-b border-line bg-surface flex flex-wrap items-center justify-between gap-x-5 gap-y-2 shrink-0">
        <div className="flex items-baseline gap-2.5 py-1.5">
          <h1 className="text-[15px] font-semibold tracking-tight text-ink whitespace-nowrap">
            Đấu trường 1 Tỷ
          </h1>
          {leaderboard && (
            <span className="hidden sm:inline font-mono text-[11.5px] text-muted tnum whitespace-nowrap">
              {leaderboard.totalCompetitors} tài khoản · {leaderboard.beatingAiCount} đang vượt Quỹ AI
            </span>
          )}
        </div>

        {/* Period Underline Tabs */}
        <div role="tablist" aria-label="Khung thời gian đấu trường" className="flex items-center gap-6 h-12">
          {PERIOD_TABS.map((tab) => {
            const active = period === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setPeriod(tab.id)}
                className={`relative h-full inline-flex items-center text-[12.5px] whitespace-nowrap transition-colors ${
                  active
                    ? "font-semibold text-ink after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-ink"
                    : "font-medium text-muted hover:text-ink"
                }`}
              >
                {tab.label}
              </button>
            )
          })}
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-2 py-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setRulesOpen(true)}
            className="inline-flex h-7.5 items-center rounded-[6px] border border-line px-2.5 text-[12px] font-medium text-ink-2 hover:border-ink hover:text-ink transition-colors"
          >
            Thể lệ
          </button>
          {user && (
            <button
              type="button"
              disabled={privacyBusy}
              onClick={() => void handleTogglePrivacy()}
              title={
                arenaPublic
                  ? "Thành tích đang công khai trên BXH — bấm để ẩn"
                  : "Thành tích đang ẩn khỏi BXH — bấm để công khai"
              }
              className="inline-flex h-7.5 items-center gap-1.5 rounded-[6px] border border-line px-2.5 text-[12px] font-medium text-ink-2 hover:border-ink hover:text-ink transition-colors"
            >
              {arenaPublic ? (
                <Eye className="h-3.5 w-3.5 text-gain" aria-hidden="true" />
              ) : (
                <EyeOff className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">{arenaPublic ? "Công khai" : "Riêng tư"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleDownloadArenaCard}
            disabled={!leaderboard}
            className="inline-flex h-7.5 items-center gap-1.5 rounded-[6px] border border-line px-2.5 text-[12px] font-medium text-ink-2 hover:border-ink hover:text-ink disabled:opacity-50 transition-colors"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden lg:inline">Tải thẻ PNG</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void lbRes.reload()
              void h2hRes.reload()
            }}
            disabled={lbRes.fetching}
            aria-label="Làm mới bảng xếp hạng"
            className="inline-flex h-7.5 items-center gap-1.5 rounded-[6px] border border-line px-2.5 text-[12px] font-medium text-ink-2 hover:border-ink hover:text-ink disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${lbRes.fetching ? "animate-spin" : ""}`} aria-hidden="true" />
            <span className="hidden md:inline">Làm mới</span>
          </button>
          <Link
            to="/trade"
            className="btn-primary-tone inline-flex h-7.5 items-center rounded-[6px] px-3 text-[12px] font-semibold"
          >
            Vào giao dịch
          </Link>
        </div>
      </header>

      {notice && (
        <div
          role="status"
          aria-live="polite"
          className="px-5 py-2 border-b border-line bg-soft/65 flex items-center justify-between gap-3 text-[12px] text-ink-2"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Đóng thông báo"
            className="text-muted hover:text-ink"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Top Head-to-Head 1-v-1 Band: You vs 12 AI Agents Fund or Selected Rival */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-line border-b border-line">
        {/* Left 8 cols: 1-v-1 Equity Comparison */}
        <section
          aria-label={`So kè trực tiếp với ${activeOpponentName}`}
          className="lg:col-span-8 min-w-0 px-5 py-4 space-y-3"
        >
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[13.5px] font-semibold text-ink">
                  So kè 1–1 với {activeOpponentName}
                </h2>
                {isCustomRival && (
                  <button
                    type="button"
                    onClick={() => setOpponentId(null)}
                    className="inline-flex h-6 items-center gap-1 rounded-full border border-mineral/35 bg-mineral/10 px-2.5 text-[11px] font-medium text-mineral hover:bg-mineral/18 transition-colors"
                  >
                    <ArrowLeft className="h-3 w-3" aria-hidden="true" />
                    <span>Quay lại Quỹ 12 AI Agents</span>
                  </button>
                )}
              </div>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                <span
                  className={`text-[28px] font-semibold leading-none tracking-[-0.025em] ${
                    alphaVsOpponent >= 0 ? "text-gain" : "text-loss"
                  }`}
                >
                  {signedPctVi(alphaVsOpponent, 2)}
                </span>
                <span className="text-[12.5px] text-secondary">
                  {alphaVsOpponent >= 0
                    ? `đang dẫn trước ${activeOpponentShort}`
                    : `đang bám đuổi ${activeOpponentShort}`}
                </span>
                {leaderboard?.seasonLabel && (
                  <span className="font-mono text-[11px] text-muted">
                    · {leaderboard.seasonLabel}
                  </span>
                )}
              </div>
            </div>

            {h2h && (
              <div className="flex items-center gap-4 text-[12px] font-mono tnum">
                <div>
                  <div className="font-sans text-[11px] text-muted">Hạng của bạn</div>
                  <div className="mt-0.5 font-semibold text-ink">
                    {h2h.myRank ? `#${h2h.myRank}` : "—"} / {h2h.totalCompetitors}
                  </div>
                </div>
                <span className="h-7 w-px bg-line" aria-hidden="true" />
                <div>
                  <div className="font-sans text-[11px] text-muted">Max DD của bạn</div>
                  <div className="mt-0.5 font-semibold text-loss">
                    {signedPctVi(myMaxDd, 2)}
                  </div>
                </div>
                <span className="h-7 w-px bg-line" aria-hidden="true" />
                <div>
                  <div className="font-sans text-[11px] text-muted truncate max-w-[130px]">
                    Max DD {isCustomRival ? "đối thủ" : "Quỹ AI"}
                  </div>
                  <div className="mt-0.5 font-semibold text-secondary">
                    {signedPctVi(opponentMaxDd, 2)}
                  </div>
                </div>
              </div>
            )}
          </div>

          {h2hRes.loading && !h2h ? (
            <div className="h-[228px] rounded bg-paper relative overflow-hidden">
              <span className="skeleton-shimmer" />
            </div>
          ) : (
            <ArenaHeadToHeadChart
              series={h2h?.series ?? []}
              opponentLabel={activeOpponentName}
            />
          )}
        </section>

        {/* Right 4 cols: Frameless Accounting Scorecard (zero nested cards) */}
        <section
          aria-label={`Bảng đối chiếu chỉ số với ${activeOpponentName}`}
          className="lg:col-span-4 min-w-0 flex flex-col justify-between bg-surface"
        >
          <div>
            <div className="px-5 py-3.5 border-b border-line flex items-center justify-between gap-2">
              <h2 className="text-[13.5px] font-semibold text-ink truncate">
                Đối chiếu hai tài khoản 1 tỷ
              </h2>
              {isCustomRival && activeOpponent ? (
                <button
                  type="button"
                  onClick={() => setInspectTargetId(activeOpponent.id)}
                  className="inline-flex shrink-0 items-center gap-0.5 text-[11.5px] font-medium text-mineral hover:underline"
                >
                  <span>Soi danh mục</span>
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </button>
              ) : (
                <Link
                  to="/agent"
                  className="inline-flex shrink-0 items-center gap-0.5 text-[11.5px] font-medium text-mineral hover:underline"
                >
                  <span>Xem Quỹ AI</span>
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </Link>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="border-b border-line bg-paper/55 text-[10.5px] font-medium text-muted">
                    <th className="py-2 pl-5 pr-2 text-left font-medium">Chỉ tiêu</th>
                    <th className="py-2 px-2 text-right font-semibold text-gain">Bạn</th>
                    <th className="py-2 pr-5 pl-2 text-right font-semibold text-mineral max-w-[125px] truncate">
                      {activeOpponentShort}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line font-mono tnum">
                  <tr>
                    <td className="py-2.5 pl-5 pr-2 font-sans text-secondary whitespace-nowrap">
                      NAV hiện tại
                    </td>
                    <td className="py-2.5 px-2 text-right text-[11.5px] font-semibold text-ink whitespace-nowrap">
                      {fmtVnd(h2h?.myNav ?? leaderboard?.me?.navVnd ?? 1_000_000_000)}
                    </td>
                    <td className="py-2.5 pr-5 pl-2 text-right text-[11.5px] font-semibold text-ink whitespace-nowrap">
                      {fmtVnd(h2h?.aiNav ?? leaderboard?.aiFund?.navVnd ?? 1_000_000_000)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pl-5 pr-2 font-sans text-secondary whitespace-nowrap">
                      {period === "all"
                        ? "Tỷ suất toàn kỳ"
                        : `Tỷ suất ${period === "30d" ? "30 ngày" : "90 ngày"}`}
                    </td>
                    <td
                      className={`py-2.5 px-2 text-right font-semibold whitespace-nowrap ${
                        (h2h?.myReturnPct ?? 0) >= 0 ? "text-gain" : "text-loss"
                      }`}
                    >
                      {signedPctVi(h2h?.myReturnPct ?? leaderboard?.me?.returnPct ?? 0, 2)}
                    </td>
                    <td
                      className={`py-2.5 pr-5 pl-2 text-right font-semibold whitespace-nowrap ${
                        (h2h?.aiReturnPct ?? 0) >= 0 ? "text-mineral" : "text-loss"
                      }`}
                    >
                      {signedPctVi(h2h?.aiReturnPct ?? leaderboard?.aiFund?.returnPct ?? 0, 2)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pl-5 pr-2 font-sans text-secondary whitespace-nowrap">
                      Hiệu quả R/DD
                    </td>
                    <td className="py-2.5 px-2 text-right font-semibold text-ink whitespace-nowrap">
                      {fmtRiskScore(myRiskScore)}
                    </td>
                    <td className="py-2.5 pr-5 pl-2 text-right font-semibold text-mineral whitespace-nowrap">
                      {fmtRiskScore(opponentRiskScore)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pl-5 pr-2 font-sans text-secondary whitespace-nowrap">
                      Lệnh trong kỳ
                    </td>
                    <td className="py-2.5 px-2 text-right text-ink whitespace-nowrap">
                      {h2h?.myTrades ?? leaderboard?.me?.totalTrades ?? 0}
                    </td>
                    <td className="py-2.5 pr-5 pl-2 text-right text-ink whitespace-nowrap">
                      {opponentTrades}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pl-5 pr-2 font-sans text-secondary whitespace-nowrap">
                      Vị thế đang mở
                    </td>
                    <td className="py-2.5 px-2 text-right text-ink whitespace-nowrap">
                      {leaderboard?.me?.openPositionsCount ?? 0} mã
                    </td>
                    <td className="py-2.5 pr-5 pl-2 text-right text-ink whitespace-nowrap">
                      {opponentOpenPositions} mã
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <p className="px-5 py-3 border-t border-line text-[11.5px] leading-relaxed text-muted">
            Vốn gốc <span className="font-medium text-ink">1 tỷ ₫</span> cố định, khớp theo giá HOSE thực &amp; luật T+2.5. Kỳ 30/90 ngày tính từ NAV đầu kỳ; tối thiểu{" "}
            <span className="font-medium text-ink">{leaderboard?.qualifyMinTrades ?? 3} lệnh khớp</span> để xếp danh hiệu.{" "}
            <button
              type="button"
              onClick={() => setRulesOpen(true)}
              className="font-medium text-mineral hover:underline"
            >
              Xem thể lệ
            </button>
          </p>
        </section>
      </div>

      {/* Main Leaderboard Section */}
      <section aria-label="Bảng xếp hạng Đấu trường 1 Tỷ" className="flex-1 flex flex-col min-w-0">
        {/* Filter + Sort + Search Bar */}
        <div className="px-5 py-2.5 border-b border-line flex flex-wrap items-center justify-between gap-3 bg-paper/45">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: "all" as const, label: "Tất cả" },
                { id: "qualified" as const, label: "Đủ điều kiện (≥ 3 lệnh)" },
                { id: "beats_ai" as const, label: "Đang vượt Quỹ AI" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilter(opt.id)}
                className={`h-7.5 rounded-[7px] border px-2.5 text-[12px] transition-colors ${
                  filter === opt.id
                    ? "border-ink bg-raised text-ink font-semibold"
                    : "border-line bg-surface text-secondary hover:border-line-strong hover:text-ink font-medium"
                }`}
              >
                {opt.label}
              </button>
            ))}

            <span className="hidden md:inline-block h-5 w-px bg-line mx-1" aria-hidden="true" />

            <div
              role="group"
              aria-label="Tiêu chí xếp hạng bảng đấu trường"
              className="inline-flex items-center rounded-[7px] border border-line bg-surface p-0.5"
            >
              {SORT_OPTIONS.map((opt) => {
                const active = sortBy === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    title={opt.hint}
                    aria-pressed={active}
                    onClick={() => setSortBy(opt.id)}
                    className={`h-6.5 rounded-[5px] px-2.5 text-[11.5px] transition-colors whitespace-nowrap ${
                      active
                        ? "bg-raised text-ink font-semibold"
                        : "text-secondary hover:text-ink font-medium"
                    }`}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted"
              aria-hidden="true"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm nhà đầu tư hoặc mã CP…"
              aria-label="Tìm nhà đầu tư hoặc mã cổ phiếu trên bảng xếp hạng"
              className="h-7.5 w-56 rounded-[6px] border border-line bg-surface pl-8 pr-3 text-[12px] text-ink placeholder:text-muted focus:border-mineral focus:outline-none"
            />
          </div>
        </div>

        {/* Leaderboard Table */}
        <div className="flex-1 overflow-x-auto">
          {lbRes.loading && !leaderboard ? (
            <div className="p-5 space-y-2.5">
              {[1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="h-11 rounded bg-soft relative overflow-hidden">
                  <span className="skeleton-shimmer" />
                </div>
              ))}
            </div>
          ) : lbRes.error && !leaderboard ? (
            <div className="px-6 py-16 text-center space-y-3">
              <p className="text-[13px] text-loss">
                {lbRes.error.message || "Không tải được bảng xếp hạng Đấu trường."}
              </p>
              <button
                type="button"
                onClick={() => void lbRes.reload()}
                className="btn-primary-tone h-8.5 rounded-[7px] px-4 text-[12px] font-semibold"
              >
                Thử lại
              </button>
            </div>
          ) : filteredEntries.length === 0 ? (
            <div className="px-6 py-14 text-center text-[13px] text-secondary">
              Không tìm thấy tài khoản nào khớp bộ lọc hiện tại.
            </div>
          ) : (
            <table className="w-full border-separate border-spacing-0 text-[12.5px]">
              <thead>
                <tr className="bg-soft text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted">
                  <th className="py-2.5 pl-5 pr-3 text-left border-b border-line w-14">Hạng</th>
                  <th className="py-2.5 px-3 text-left border-b border-line">Nhà đầu tư</th>
                  <th className="py-2.5 px-3 text-right border-b border-line">NAV</th>
                  <th className="py-2.5 px-3 text-right border-b border-line">
                    {period === "all" ? "Tỷ suất" : `Tỷ suất ${period === "30d" ? "30N" : "90N"}`}
                  </th>
                  <th className="py-2.5 px-3 text-right border-b border-line hidden md:table-cell">
                    Max DD
                  </th>
                  <th
                    className="py-2.5 px-3 text-right border-b border-line hidden xl:table-cell"
                    title="Return / max(3%, |Max DD|)"
                  >
                    Hiệu quả
                  </th>
                  <th className="py-2.5 px-3 text-right border-b border-line hidden sm:table-cell">
                    So với AI
                  </th>
                  <th className="py-2.5 px-3 text-left border-b border-line hidden lg:table-cell">
                    Danh mục
                  </th>
                  <th className="py-2.5 px-3 text-right border-b border-line hidden sm:table-cell">
                    Danh hiệu
                  </th>
                  <th className="py-2.5 pr-5 pl-2 text-right border-b border-line">Đối chiếu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredEntries.map((row) => {
                  const isActiveDuelTarget =
                    (opponentId === null && row.isAiFund) || opponentId === row.id
                  return (
                    <tr
                      key={row.id}
                      className={`transition-colors ${
                        row.isAiFund
                          ? "bg-mineral/[0.07] hover:bg-mineral/[0.11]"
                          : row.isMe
                            ? "bg-gain/[0.06] hover:bg-gain/[0.10]"
                            : isActiveDuelTarget
                              ? "bg-mineral/[0.05] hover:bg-mineral/[0.09]"
                              : "hover:bg-soft/65"
                      }`}
                    >
                      <td className="py-3 pl-5 pr-3 font-mono font-semibold tnum text-ink">
                        <span className="inline-flex items-center gap-1.5">
                          {row.rank <= 3 && !row.isAiFund && (
                            <Trophy
                              className={`h-3.5 w-3.5 ${
                                row.rank === 1
                                  ? "text-gold"
                                  : row.rank === 2
                                    ? "text-secondary"
                                    : "text-warning"
                              }`}
                              aria-hidden="true"
                            />
                          )}
                          #{row.rank}
                        </span>
                      </td>

                      <td className="py-3 px-3">
                        <div className="flex items-center gap-2 min-w-0">
                          {row.isAiFund ? (
                            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-mineral/40 bg-mineral/15 text-mineral">
                              <Cpu className="h-3.5 w-3.5" aria-hidden="true" />
                            </span>
                          ) : (
                            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-line-strong bg-soft text-[11px] font-semibold text-ink">
                              {row.displayName
                                .trim()
                                .split(/\s+/)
                                .slice(-2)
                                .map((w) => w[0]?.toUpperCase())
                                .join("") || "ND"}
                            </span>
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {row.isAiFund ? (
                                <Link
                                  to="/agent"
                                  className="font-semibold text-mineral hover:underline truncate"
                                >
                                  {row.displayName}
                                </Link>
                              ) : (
                                <Link
                                  to={`/profile/${encodeURIComponent(row.id)}`}
                                  className="font-medium text-ink hover:text-mineral hover:underline truncate"
                                >
                                  {row.displayName}
                                </Link>
                              )}
                              {row.isMe && (
                                <span className="rounded bg-gain/15 px-1.5 py-0.25 text-[10px] font-semibold text-gain">
                                  Bạn
                                </span>
                              )}
                              {row.planCode && row.planCode !== "FREE" && (
                                <PlanIdentityBadge planCode={row.planCode} size="xs" />
                              )}
                            </div>
                            <div className="text-[10.5px] font-mono text-muted tnum">
                              {row.totalTrades} lệnh{row.winRate != null ? ` · Win ${row.winRate}%` : ""}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-3 text-right font-mono font-semibold tnum text-ink whitespace-nowrap">
                        {fmtVnd(row.navVnd)}
                      </td>

                      <td
                        title={
                          period !== "all"
                            ? `Toàn kỳ từ 1 tỷ: ${signedPctVi(row.allTimeReturnPct, 2)}`
                            : undefined
                        }
                        className={`py-3 px-3 text-right font-mono font-semibold tnum whitespace-nowrap ${
                          row.returnPct > 0
                            ? "text-gain"
                            : row.returnPct < 0
                              ? "text-loss"
                              : "text-secondary"
                        }`}
                      >
                        {signedPctVi(row.returnPct, 2)}
                      </td>

                      <td className="py-3 px-3 text-right font-mono tnum text-loss whitespace-nowrap hidden md:table-cell">
                        {signedPctVi(row.maxDrawdownPct, 2)}
                      </td>

                      <td className="py-3 px-3 text-right font-mono font-medium tnum text-ink-2 whitespace-nowrap hidden xl:table-cell">
                        {fmtRiskScore(row.riskScore)}
                      </td>

                      <td
                        className={`py-3 px-3 text-right font-mono font-medium tnum whitespace-nowrap hidden sm:table-cell ${
                          row.isAiFund
                            ? "text-muted"
                            : row.alphaVsAiPct >= 0
                              ? "text-gain"
                              : "text-loss"
                        }`}
                      >
                        {row.isAiFund ? "Mốc chuẩn" : signedPctVi(row.alphaVsAiPct, 2)}
                      </td>

                      <td className="py-3 px-3 hidden lg:table-cell whitespace-nowrap">
                        {row.topSymbols.length > 0 ? (
                          <div className="flex items-center gap-1 flex-wrap">
                            {row.topSymbols.map((sym) => (
                              <Link
                                key={sym}
                                to={`/trade?symbol=${encodeURIComponent(sym)}`}
                                className="rounded border border-line bg-paper px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-ink-2 hover:border-mineral hover:text-mineral transition-colors"
                              >
                                {sym}
                              </Link>
                            ))}
                          </div>
                        ) : (
                          <span className="text-[11.5px] text-muted">100% tiền mặt</span>
                        )}
                      </td>

                      <td className="py-3 px-3 text-right hidden sm:table-cell whitespace-nowrap">
                        <span
                          className={`text-[12px] font-medium whitespace-nowrap ${
                            row.isAiFund
                              ? "text-mineral font-semibold"
                              : row.beatsAi && row.qualified
                                ? "text-gain font-semibold"
                                : row.qualified
                                  ? "text-ink-2"
                                  : "text-muted"
                          }`}
                        >
                          {row.tierBadge}
                        </span>
                      </td>

                      <td className="py-3 pr-5 pl-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setInspectTargetId(row.id)}
                            title={`Soi danh mục & lịch sử lệnh của ${row.displayName}`}
                            className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-line bg-surface px-2 text-[11px] font-medium text-ink-2 whitespace-nowrap hover:border-ink hover:text-ink transition-colors"
                          >
                            <Eye className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>Soi</span>
                          </button>
                          {!row.isMe && user && (
                            <button
                              type="button"
                              onClick={() => handleSelectDuel(row.id)}
                              title={`So kè đường cong NAV 1–1 với ${row.displayName}`}
                              className={`inline-flex h-7 items-center gap-1 rounded-[6px] border px-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                                isActiveDuelTarget
                                  ? "border-mineral bg-mineral/14 text-mineral font-semibold"
                                  : "border-line bg-surface text-ink-2 hover:border-mineral hover:text-mineral"
                              }`}
                            >
                              <Swords className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span className="hidden md:inline">
                                {isActiveDuelTarget ? "Đang so kè" : "So kè"}
                              </span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {rulesOpen && <ArenaRulesModal isOpen={rulesOpen} onClose={() => setRulesOpen(false)} />}

      {inspectTargetId && (
        <RivalInsightModal
          targetId={inspectTargetId}
          period={period}
          isSelf={Boolean(user && inspectTargetId === user.id)}
          onClose={() => setInspectTargetId(null)}
          onSelectDuel={handleSelectDuel}
        />
      )}
    </div>
  )
}
