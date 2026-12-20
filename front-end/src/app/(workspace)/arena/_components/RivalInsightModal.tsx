"use client"

import { useEffect, useRef, useState } from "react"
import { ArrowUpRight, Cpu, Lock, Swords, X } from "lucide-react"
import { Link } from "@/lib/router"
import { fmt } from "@/components/ui"
import {
  arenaApi,
  type ArenaPeriod,
  type ArenaRivalInsightResponse,
} from "@/lib/api/arena"
import { fmtShortDate, fmtVnd, signedPctVi } from "@/lib/portfolio-analytics"

interface RivalInsightModalProps {
  targetId: string | null
  period: ArenaPeriod
  isSelf?: boolean
  onClose: () => void
  onSelectDuel: (targetId: string) => void
}

export function RivalInsightModal({
  targetId,
  period,
  isSelf = false,
  onClose,
  onSelectDuel,
}: RivalInsightModalProps) {
  const [data, setData] = useState<ArenaRivalInsightResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const closeBtnRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!targetId) return
    let cancelled = false
    setLoading(true)
    setError(null)
    closeBtnRef.current?.focus()

    arenaApi
      .rivalInsight(targetId, period)
      .then((res) => {
        if (!cancelled) setData(res)
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          const msg =
            err && typeof err === "object" && "message" in err && typeof err.message === "string"
              ? err.message
              : "Không thể tải thông tin danh mục đối thủ."
          setError(msg)
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => {
      cancelled = true
      window.removeEventListener("keydown", onKeyDown)
    }
  }, [targetId, period, onClose])

  if (!targetId) return null

  return (
    <div
      className="backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="rival-insight-title"
        onClick={(e) => e.stopPropagation()}
        className="modal-enter w-full max-w-[600px] rounded-[12px] border border-line-strong bg-surface shadow-2xl overflow-hidden flex flex-col max-h-[85dvh]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {data?.isAiFund && <Cpu className="h-4 w-4 text-mineral shrink-0" aria-hidden="true" />}
              <h2 id="rival-insight-title" className="text-[15px] font-semibold text-ink truncate">
                {data ? data.displayName : "Đang tải hồ sơ đối thủ..."}
              </h2>
              {data && (
                <span className="rounded-full border border-line bg-paper px-2 py-0.5 font-mono text-[10.5px] text-secondary shrink-0">
                  #{data.summary.rank ?? "—"} · {data.summary.tierBadge}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[12px] text-secondary">
              Cơ cấu danh mục công khai và nhịp giao dịch thực chiến trên Đấu trường 1 Tỷ.
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Đóng chi tiết đối thủ"
            className="grid h-7.5 w-7.5 shrink-0 place-items-center rounded-[6px] text-muted hover:bg-soft hover:text-ink transition-colors"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto overscroll-contain space-y-4 flex-1">
          {loading ? (
            <div className="space-y-3">
              <div className="h-16 rounded-[8px] bg-paper relative overflow-hidden">
                <span className="skeleton-shimmer" />
              </div>
              <div className="h-32 rounded-[8px] bg-paper relative overflow-hidden">
                <span className="skeleton-shimmer" />
              </div>
            </div>
          ) : error ? (
            <div className="rounded-[8px] border border-loss/30 bg-loss/10 px-4 py-3 text-[12.5px] text-loss">
              {error}
            </div>
          ) : data ? (
            <>
              {/* Key KPI Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tnum">
                <div className="rounded-[8px] border border-line bg-paper/65 px-3 py-2">
                  <div className="font-sans text-[10.5px] text-muted">NAV hiện tại</div>
                  <div className="mt-0.5 text-[13px] font-bold text-ink">{fmtVnd(data.summary.navVnd)}</div>
                </div>
                <div className="rounded-[8px] border border-line bg-paper/65 px-3 py-2">
                  <div className="font-sans text-[10.5px] text-muted">Tỷ suất kỳ</div>
                  <div
                    className={`mt-0.5 text-[13px] font-bold ${
                      data.summary.returnPct >= 0 ? "text-gain" : "text-loss"
                    }`}
                  >
                    {signedPctVi(data.summary.returnPct, 2)}
                  </div>
                </div>
                <div className="rounded-[8px] border border-line bg-paper/65 px-3 py-2">
                  <div className="font-sans text-[10.5px] text-muted">Max DD</div>
                  <div className="mt-0.5 text-[13px] font-bold text-loss">
                    {signedPctVi(data.summary.maxDrawdownPct, 2)}
                  </div>
                </div>
                <div className="rounded-[8px] border border-line bg-paper/65 px-3 py-2">
                  <div className="font-sans text-[10.5px] text-muted">Hiệu quả R/DD</div>
                  <div className="mt-0.5 text-[13px] font-bold text-mineral">
                    {data.summary.riskScore.toFixed(2).replace(".", ",")}
                  </div>
                </div>
              </div>

              {data.lockedDetail ? (
                <div className="rounded-[10px] border border-gold/35 bg-gold/10 p-4 space-y-3">
                  <div className="flex items-start gap-3">
                    <Lock className="h-4.5 w-4.5 text-gold shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="space-y-1 text-[12.5px]">
                      <div className="font-semibold text-ink">
                        Chi tiết tỷ trọng &amp; lịch sử lệnh cao thủ dành cho gói Pro trở lên
                      </div>
                      <p className="text-secondary leading-relaxed">
                        Bạn vẫn có thể đưa <strong className="text-ink">{data.displayName}</strong> lên biểu đồ So kè 1–1 miễn phí. Nâng cấp Pro để xem chi tiết tỷ trọng từng mã, mức lãi/lỗ đang mở và 8 lệnh khớp gần nhất.
                      </p>
                      {data.summary.topSymbols.length > 0 && (
                        <div className="pt-1 flex items-center gap-1.5 flex-wrap">
                          <span className="text-[11px] text-muted">Nhóm mã chính:</span>
                          {data.summary.topSymbols.map((sym) => (
                            <span
                              key={sym}
                              className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink"
                            >
                              {sym}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <Link
                      to="/billing"
                      onClick={onClose}
                      className="btn-primary-tone inline-flex h-8 items-center gap-1 rounded-[7px] px-3 text-[12px] font-semibold"
                    >
                      <span>Nâng cấp Pro (75k/tháng)</span>
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              ) : (
                <>
                  {/* Open Positions Breakdown */}
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      Cơ cấu vị thế đang mở ({data.openPositions.length} mã)
                    </div>
                    {data.openPositions.length === 0 ? (
                      <div className="rounded-[8px] border border-line bg-paper/45 px-3.5 py-3 text-[12px] text-secondary">
                        Tài khoản hiện đang giữ 100% tiền mặt.
                      </div>
                    ) : (
                      <div className="rounded-[8px] border border-line overflow-hidden">
                        <table className="w-full text-[12px]">
                          <thead>
                            <tr className="bg-soft border-b border-line text-[10.5px] uppercase tracking-wider text-muted">
                              <th className="py-2 px-3 text-left">Mã CP</th>
                              <th className="py-2 px-3 text-right">Tỷ trọng NAV</th>
                              <th className="py-2 px-3 text-right">Lãi/lỗ tạm tính</th>
                              <th className="py-2 px-3 text-right">Xem</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line font-mono tnum">
                            {data.openPositions.map((p) => (
                              <tr key={p.symbol} className="hover:bg-soft/50">
                                <td className="py-2 px-3 font-bold text-ink">{p.symbol}</td>
                                <td className="py-2 px-3 text-right text-ink-2">
                                  {p.weightPct.toFixed(1).replace(".", ",")}%
                                </td>
                                <td
                                  className={`py-2 px-3 text-right font-semibold ${
                                    p.pnlPct >= 0 ? "text-gain" : "text-loss"
                                  }`}
                                >
                                  {signedPctVi(p.pnlPct, 2)}
                                </td>
                                <td className="py-2 px-3 text-right font-sans">
                                  <Link
                                    to={`/trade?symbol=${encodeURIComponent(p.symbol)}`}
                                    onClick={onClose}
                                    className="text-[11.5px] text-mineral hover:underline"
                                  >
                                    Biểu đồ →
                                  </Link>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Recent Executed Trades */}
                  <div className="space-y-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      Lệnh khớp gần đây ({data.recentTrades.length})
                    </div>
                    {data.recentTrades.length === 0 ? (
                      <div className="rounded-[8px] border border-line bg-paper/45 px-3.5 py-3 text-[12px] text-secondary">
                        Chưa có lịch sử lệnh khớp gần đây.
                      </div>
                    ) : (
                      <div className="rounded-[8px] border border-line overflow-hidden divide-y divide-line font-mono text-[11.5px] tnum">
                        {data.recentTrades.map((tr) => (
                          <div key={tr.id} className="px-3.5 py-2 flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                  tr.side === "BUY"
                                    ? "bg-gain/15 text-gain"
                                    : "bg-loss/15 text-loss"
                                }`}
                              >
                                {tr.side === "BUY" ? "MUA" : "BÁN"}
                              </span>
                              <strong className="text-ink">{tr.symbol}</strong>
                              <span className="text-secondary">
                                {fmt(tr.quantity)} CP @ {fmt(tr.price)} ₫
                              </span>
                            </div>
                            <span className="text-muted text-[11px] shrink-0">
                              {fmtShortDate(tr.executedAt)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-line px-5 py-3 bg-paper/55">
          {data && !data.isAiFund ? (
            <Link
              to={`/profile/${encodeURIComponent(data.targetId)}`}
              onClick={onClose}
              className="text-[12px] font-medium text-mineral hover:underline"
            >
              Mở trang hồ sơ đầy đủ →
            </Link>
          ) : (
            <Link
              to="/agent"
              onClick={onClose}
              className="text-[12px] font-medium text-mineral hover:underline"
            >
              Mở AI War Room →
            </Link>
          )}
          <div className="flex items-center gap-2">
            {data && !isSelf && (
              <button
                type="button"
                onClick={() => {
                  onSelectDuel(data.targetId)
                  onClose()
                }}
                className="btn-primary-tone inline-flex h-8 items-center gap-1.5 rounded-[7px] px-3 text-[12px] font-semibold"
              >
                <Swords className="h-3.5 w-3.5" aria-hidden="true" />
                <span>So kè 1–1 trên biểu đồ</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-[7px] border border-line-strong bg-surface px-3 text-[12px] font-medium text-ink hover:bg-soft"
            >
              Đóng
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
