"use client"

import { useMemo, useState } from "react"
import {
  ArrowUpRight,
  Cpu,
  Eye,
  EyeOff,
  RefreshCw,
  Search,
  ShieldCheck,
  Trophy,
  X,
} from "lucide-react"
import { Link } from "@/lib/router"
import { useAuth } from "@/lib/auth"
import { useResource } from "@/lib/api/use-resource"
import { arenaApi, type ArenaPeriod } from "@/lib/api/arena"
import { PlanIdentityBadge } from "@/components/billing/PlanIdentityBadge"
import { fmtVnd, signedPctVi } from "@/lib/portfolio-analytics"
import { ArenaHeadToHeadChart } from "./_components/ArenaHeadToHeadChart"

const PERIOD_TABS: Array<{ id: ArenaPeriod; label: string }> = [
  { id: "30d", label: "30 ngày" },
  { id: "90d", label: "90 ngày" },
  { id: "all", label: "Toàn kỳ" },
]

type TableFilter = "all" | "qualified" | "beats_ai"

export default function ArenaPage() {
  const { user } = useAuth()
  const [period, setPeriod] = useState<ArenaPeriod>("all")
  const [filter, setFilter] = useState<TableFilter>("all")
  const [search, setSearch] = useState("")
  const [privacyBusy, setPrivacyBusy] = useState(false)
  const [privacyOverride, setPrivacyOverride] = useState<boolean | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const lbRes = useResource(() => arenaApi.leaderboard(period, 40), [period])
  const h2hRes = useResource(() => (user ? arenaApi.headToHead(period) : Promise.resolve(null)), [
    period,
    user?.id,
  ])

  const leaderboard = lbRes.data
  const h2h = h2hRes.data
  const arenaPublic = privacyOverride ?? leaderboard?.me?.arenaPublic ?? true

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

  const alphaVsAi = h2h?.alphaVsAiPct ?? leaderboard?.me?.alphaVsAiPct ?? 0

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

      {/* Top Head-to-Head 1-v-1 Band: You vs 12 AI Agents Fund */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-line border-b border-line">
        {/* Left 8 cols: 1-v-1 Equity Comparison */}
        <section
          aria-label="So kè trực tiếp với Quỹ mẫu 12 AI Agents"
          className="lg:col-span-8 min-w-0 px-5 py-4 space-y-3"
        >
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-[13.5px] font-semibold text-ink">
                So kè 1–1 với Quỹ mẫu 12 AI Agents
              </h2>
              <div className="mt-1 flex items-baseline gap-2.5">
                <span
                  className={`text-[28px] font-semibold leading-none tracking-[-0.025em] ${
                    alphaVsAi >= 0 ? "text-gain" : "text-loss"
                  }`}
                >
                  {signedPctVi(alphaVsAi, 2)}
                </span>
                <span className="text-[12.5px] text-secondary">
                  {alphaVsAi >= 0 ? "đang dẫn trước Quỹ AI" : "đang bám đuổi Quỹ AI"}
                </span>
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
                    {signedPctVi(h2h.myMaxDrawdownPct, 2)}
                  </div>
                </div>
                <span className="h-7 w-px bg-line" aria-hidden="true" />
                <div>
                  <div className="font-sans text-[11px] text-muted">Max DD Quỹ AI</div>
                  <div className="mt-0.5 font-semibold text-secondary">
                    {signedPctVi(h2h.aiMaxDrawdownPct, 2)}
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
            <ArenaHeadToHeadChart series={h2h?.series ?? []} />
          )}
        </section>

        {/* Right 4 cols: Crisp Side-by-Side Scorecard */}
        <section
          aria-label="Bảng đối chiếu chỉ số với Quỹ mẫu AI"
          className="lg:col-span-4 min-w-0 px-5 py-4 flex flex-col justify-between gap-4 bg-paper/35"
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-[13.5px] font-semibold text-ink">Đối chiếu hai tài khoản 1 tỷ</h2>
              <Link
                to="/agent"
                className="inline-flex items-center gap-0.5 text-[11.5px] font-medium text-mineral hover:underline"
              >
                <span>Xem Quỹ AI</span>
                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
              </Link>
            </div>

            <div className="rounded-[9px] border border-line bg-surface overflow-hidden">
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="bg-soft text-[10.5px] font-semibold uppercase tracking-wider text-muted border-b border-line">
                    <th className="py-2 px-3 text-left">Chỉ tiêu</th>
                    <th className="py-2 px-3 text-right text-gain">Bạn</th>
                    <th className="py-2 px-3 text-right text-mineral">12 AI Agents</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line font-mono tnum">
                  <tr>
                    <td className="py-2.5 px-3 font-sans text-secondary">NAV hiện tại</td>
                    <td className="py-2.5 px-3 text-right font-semibold text-ink">
                      {fmtVnd(h2h?.myNav ?? leaderboard?.me?.navVnd ?? 1_000_000_000)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-semibold text-ink">
                      {fmtVnd(h2h?.aiNav ?? leaderboard?.aiFund?.navVnd ?? 1_000_000_000)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 font-sans text-secondary">Tỷ suất vốn</td>
                    <td
                      className={`py-2.5 px-3 text-right font-semibold ${
                        (h2h?.myReturnPct ?? 0) >= 0 ? "text-gain" : "text-loss"
                      }`}
                    >
                      {signedPctVi(h2h?.myReturnPct ?? leaderboard?.me?.returnPct ?? 0, 2)}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-semibold ${
                        (h2h?.aiReturnPct ?? 0) >= 0 ? "text-mineral" : "text-loss"
                      }`}
                    >
                      {signedPctVi(h2h?.aiReturnPct ?? leaderboard?.aiFund?.returnPct ?? 0, 2)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 font-sans text-secondary">Lệnh đã khớp</td>
                    <td className="py-2.5 px-3 text-right text-ink">
                      {h2h?.myTrades ?? leaderboard?.me?.totalTrades ?? 0}
                    </td>
                    <td className="py-2.5 px-3 text-right text-ink">
                      {leaderboard?.aiFund?.totalTrades ?? 0}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3 font-sans text-secondary">Vị thế đang mở</td>
                    <td className="py-2.5 px-3 text-right text-ink">
                      {leaderboard?.me?.openPositionsCount ?? 0} mã
                    </td>
                    <td className="py-2.5 px-3 text-right text-ink">
                      {leaderboard?.aiFund?.openPositionsCount ?? 0} mã
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div className="rounded-[9px] border border-line bg-surface px-3.5 py-3 flex items-start gap-2.5 text-[12px] text-secondary">
            <ShieldCheck className="h-4 w-4 text-teal shrink-0 mt-0.5" aria-hidden="true" />
            <p className="leading-relaxed">
              Mọi tài khoản đều bắt đầu từ <strong className="text-ink">1 tỷ ₫</strong> và khớp trên giá HOSE thực theo quy tắc T+2.5. Hoàn tất từ <strong className="text-ink">3 lệnh khớp</strong> để đủ chuẩn xếp hạng huy hiệu mùa giải.
            </p>
          </div>
        </section>
      </div>

      {/* Main Leaderboard Section */}
      <section aria-label="Bảng xếp hạng Đấu trường 1 Tỷ" className="flex-1 flex flex-col min-w-0">
        {/* Filter Bar */}
        <div className="px-5 py-2.5 border-b border-line flex flex-wrap items-center justify-between gap-3 bg-paper/45">
          <div className="flex items-center gap-2">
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
                  <th className="py-2.5 px-3 text-right border-b border-line">Tài sản ròng (NAV)</th>
                  <th className="py-2.5 px-3 text-right border-b border-line">Tỷ suất</th>
                  <th className="py-2.5 px-3 text-right border-b border-line hidden sm:table-cell">
                    So với AI
                  </th>
                  <th className="py-2.5 px-3 text-right border-b border-line hidden md:table-cell">
                    Số lệnh
                  </th>
                  <th className="py-2.5 px-3 text-left border-b border-line hidden lg:table-cell">
                    Danh mục nắm giữ
                  </th>
                  <th className="py-2.5 pr-5 pl-3 text-right border-b border-line">Danh hiệu</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredEntries.map((row) => (
                  <tr
                    key={row.id}
                    className={`transition-colors ${
                      row.isAiFund
                        ? "bg-mineral/[0.07] hover:bg-mineral/[0.11]"
                        : row.isMe
                          ? "bg-gain/[0.06] hover:bg-gain/[0.10]"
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
                        </div>
                      </div>
                    </td>

                    <td className="py-3 px-3 text-right font-mono font-semibold tnum text-ink">
                      {fmtVnd(row.navVnd)}
                    </td>

                    <td
                      className={`py-3 px-3 text-right font-mono font-semibold tnum ${
                        row.returnPct > 0
                          ? "text-gain"
                          : row.returnPct < 0
                            ? "text-loss"
                            : "text-secondary"
                      }`}
                    >
                      {signedPctVi(row.returnPct, 2)}
                    </td>

                    <td
                      className={`py-3 px-3 text-right font-mono font-medium tnum hidden sm:table-cell ${
                        row.isAiFund
                          ? "text-muted"
                          : row.alphaVsAiPct >= 0
                            ? "text-gain"
                            : "text-loss"
                      }`}
                    >
                      {row.isAiFund ? "Mốc chuẩn" : signedPctVi(row.alphaVsAiPct, 2)}
                    </td>

                    <td className="py-3 px-3 text-right font-mono tnum text-secondary hidden md:table-cell">
                      {row.totalTrades}
                    </td>

                    <td className="py-3 px-3 hidden lg:table-cell">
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

                    <td className="py-3 pr-5 pl-3 text-right">
                      <span
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-medium whitespace-nowrap ${
                          row.isAiFund
                            ? "border-mineral/35 bg-mineral/12 text-mineral"
                            : row.beatsAi && row.qualified
                              ? "border-gain/35 bg-gain/12 text-gain"
                              : row.qualified
                                ? "border-line-strong bg-soft text-ink-2"
                                : "border-line bg-paper text-muted"
                        }`}
                      >
                        {row.tierBadge}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  )
}
