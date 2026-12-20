"use client"

import { useEffect, useRef, useState } from "react"
import { ArrowUpRight, Lock, X } from "lucide-react"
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

const PERIOD_LABEL: Record<ArenaPeriod, string> = {
  "30d": "30 ngày",
  "90d": "90 ngày",
  all: "Toàn kỳ",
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
              : "Không thể tải dữ liệu tài khoản lúc này."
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
      className="backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="rival-insight-title"
        onClick={(e) => e.stopPropagation()}
        className="modal-enter w-full max-w-[620px] rounded-[10px] border border-line-strong bg-surface shadow-2xl overflow-hidden flex flex-col max-h-[86dvh]"
      >
        {/* Header — single clear identity + factual metadata line */}
        <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
          <div className="min-w-0">
            <h2
              id="rival-insight-title"
              className="text-[16px] font-semibold tracking-[-0.015em] text-ink truncate"
            >
              {data ? data.displayName : "Đang tải tài khoản…"}
            </h2>
            {data && (
              <p className="mt-1 flex flex-wrap items-center gap-x-2 text-[12px] text-muted">
                <span className="font-mono tnum text-ink-2">
                  Hạng #{data.summary.rank ?? "—"}
                </span>
                <span aria-hidden="true">·</span>
                <span>{data.summary.tierBadge}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tnum">{data.summary.totalTrades} lệnh</span>
                <span aria-hidden="true">·</span>
                <span>Kỳ {PERIOD_LABEL[period].toLowerCase()}</span>
              </p>
            )}
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Đóng cửa sổ"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] text-muted hover:bg-soft hover:text-ink transition-colors"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Frameless Ledger Body */}
        <div className="overflow-y-auto overscroll-contain flex-1">
          {loading ? (
            <div className="px-6 py-6 space-y-4">
              <div className="h-12 bg-soft/70 relative overflow-hidden">
                <span className="skeleton-shimmer" />
              </div>
              <div className="h-40 bg-soft/50 relative overflow-hidden">
                <span className="skeleton-shimmer" />
              </div>
            </div>
          ) : error ? (
            <div className="px-6 py-5 text-[12.5px] text-loss">{error}</div>
          ) : data ? (
            <>
              {/* Frameless Horizontal Metric Rail — no nested boxes */}
              <div className="grid grid-cols-2 sm:grid-cols-12 border-b border-line divide-y sm:divide-y-0 sm:divide-x divide-line">
                <div className="sm:col-span-5 px-6 py-3.5">
                  <div className="text-[11px] text-muted">Tài sản ròng (NAV)</div>
                  <div className="mt-1 font-mono text-[16px] font-semibold tracking-[-0.02em] text-ink tnum whitespace-nowrap">
                    {fmtVnd(data.summary.navVnd)}
                  </div>
                </div>
                <div className="sm:col-span-3 px-5 py-3.5">
                  <div className="text-[11px] text-muted">Tỷ suất kỳ</div>
                  <div
                    className={`mt-1 font-mono text-[15px] font-semibold tnum whitespace-nowrap ${
                      data.summary.returnPct > 0
                        ? "text-gain"
                        : data.summary.returnPct < 0
                          ? "text-loss"
                          : "text-ink"
                    }`}
                  >
                    {signedPctVi(data.summary.returnPct, 2)}
                  </div>
                </div>
                <div className="sm:col-span-2 px-4 py-3.5">
                  <div className="text-[11px] text-muted">Max DD</div>
                  <div className="mt-1 font-mono text-[14px] font-semibold text-loss tnum whitespace-nowrap">
                    {signedPctVi(data.summary.maxDrawdownPct, 2)}
                  </div>
                </div>
                <div className="sm:col-span-2 px-4 py-3.5">
                  <div className="text-[11px] text-muted">R/DD</div>
                  <div className="mt-1 font-mono text-[14px] font-semibold text-ink tnum whitespace-nowrap">
                    {data.summary.riskScore.toFixed(2).replace(".", ",")}
                  </div>
                </div>
              </div>

              {data.lockedDetail ? (
                <div className="px-6 py-5 space-y-4">
                  <div className="flex items-start gap-3">
                    <Lock className="h-4 w-4 text-muted shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="space-y-1.5 text-[12.5px]">
                      <div className="font-semibold text-ink">
                        Chi tiết danh mục và lịch sử lệnh thuộc gói Pro
                      </div>
                      <p className="text-secondary leading-relaxed">
                        Bạn vẫn có thể đưa <span className="font-medium text-ink">{data.displayName}</span> lên biểu đồ so kè 1–1 miễn phí. Gói Pro mở khóa tỷ trọng từng mã, mức lãi/lỗ đang mở và 8 lệnh khớp gần nhất.
                      </p>
                    </div>
                  </div>

                  {data.summary.topSymbols.length > 0 && (
                    <div className="pt-3 border-t border-line flex items-center justify-between gap-3 text-[12px]">
                      <span className="text-muted">Nhóm mã đang nắm giữ</span>
                      <div className="flex items-center gap-1.5 flex-wrap justify-end">
                        {data.summary.topSymbols.map((sym) => (
                          <span
                            key={sym}
                            className="font-mono text-[11.5px] font-semibold text-ink"
                          >
                            {sym}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="pt-1 flex justify-end">
                    <Link
                      to="/billing"
                      onClick={onClose}
                      className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-mineral hover:underline"
                    >
                      <span>Xem gói Pro (75.000 ₫/tháng)</span>
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              ) : (
                <>
                  {/* Open Positions — edge-to-edge ledger section */}
                  <section className="border-b border-line">
                    <div className="px-6 pt-4 pb-2 flex items-baseline justify-between">
                      <h3 className="text-[12px] font-semibold text-ink">
                        Vị thế đang mở
                      </h3>
                      <span className="font-mono text-[11px] text-muted tnum">
                        {data.openPositions.length === 0
                          ? "100% tiền mặt"
                          : `${data.openPositions.length} mã`}
                      </span>
                    </div>

                    {data.openPositions.length === 0 ? (
                      <p className="px-6 pb-4 text-[12.5px] text-secondary">
                        Hiện không nắm giữ cổ phiếu nào.
                      </p>
                    ) : (
                      <table className="w-full text-[12.5px]">
                        <thead>
                          <tr className="border-y border-line bg-paper/55 text-[10.5px] font-medium text-muted">
                            <th className="py-1.5 pl-6 pr-3 text-left font-medium">Mã CP</th>
                            <th className="py-1.5 px-3 text-right font-medium">Tỷ trọng</th>
                            <th className="py-1.5 px-3 text-right font-medium">Lãi / lỗ</th>
                            <th className="py-1.5 pr-6 pl-3 text-right font-medium" />
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line font-mono tnum">
                          {data.openPositions.map((p) => (
                            <tr key={p.symbol} className="hover:bg-soft/45 transition-colors">
                              <td className="py-2.5 pl-6 pr-3 font-semibold text-ink">
                                {p.symbol}
                              </td>
                              <td className="py-2.5 px-3 text-right text-ink-2">
                                {p.weightPct.toFixed(1).replace(".", ",")}%
                              </td>
                              <td
                                className={`py-2.5 px-3 text-right font-medium ${
                                  p.pnlPct >= 0 ? "text-gain" : "text-loss"
                                }`}
                              >
                                {signedPctVi(p.pnlPct, 2)}
                              </td>
                              <td className="py-2.5 pr-6 pl-3 text-right font-sans">
                                <Link
                                  to={`/trade?symbol=${encodeURIComponent(p.symbol)}`}
                                  onClick={onClose}
                                  className="text-[11.5px] text-mineral hover:underline"
                                >
                                  Biểu đồ
                                </Link>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </section>

                  {/* Recent Executed Trades — clean aligned ledger table */}
                  <section>
                    <div className="px-6 pt-4 pb-2 flex items-baseline justify-between">
                      <h3 className="text-[12px] font-semibold text-ink">
                        Lệnh khớp gần đây
                      </h3>
                      <span className="font-mono text-[11px] text-muted tnum">
                        {data.recentTrades.length} lệnh mới nhất
                      </span>
                    </div>

                    {data.recentTrades.length === 0 ? (
                      <p className="px-6 pb-5 text-[12.5px] text-secondary">
                        Chưa có giao dịch khớp trong lịch sử.
                      </p>
                    ) : (
                      <table className="w-full text-[12.5px]">
                        <thead>
                          <tr className="border-y border-line bg-paper/55 text-[10.5px] text-muted">
                            <th className="py-1.5 pl-6 pr-3 text-left font-medium">Ngày</th>
                            <th className="py-1.5 px-3 text-left font-medium">Lệnh</th>
                            <th className="py-1.5 px-3 text-left font-medium">Mã</th>
                            <th className="py-1.5 px-3 text-right font-medium">Khối lượng</th>
                            <th className="py-1.5 pr-6 pl-3 text-right font-medium">Giá khớp</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line font-mono tnum">
                          {data.recentTrades.map((tr) => (
                            <tr key={tr.id} className="hover:bg-soft/45 transition-colors">
                              <td className="py-2.5 pl-6 pr-3 text-[12px] text-muted whitespace-nowrap">
                                {fmtShortDate(tr.executedAt)}
                              </td>
                              <td
                                className={`py-2.5 px-3 font-sans text-[11.5px] font-semibold whitespace-nowrap ${
                                  tr.side === "BUY" ? "text-gain" : "text-loss"
                                }`}
                              >
                                {tr.side === "BUY" ? "Mua" : "Bán"}
                              </td>
                              <td className="py-2.5 px-3 font-semibold text-ink whitespace-nowrap">
                                <Link
                                  to={`/trade?symbol=${encodeURIComponent(tr.symbol)}`}
                                  onClick={onClose}
                                  className="hover:text-mineral hover:underline"
                                >
                                  {tr.symbol}
                                </Link>
                              </td>
                              <td className="py-2.5 px-3 text-right text-ink-2 whitespace-nowrap">
                                {fmt(tr.quantity)}
                              </td>
                              <td className="py-2.5 pr-6 pl-3 text-right font-medium text-ink whitespace-nowrap">
                                {fmt(tr.price)} ₫
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </section>
                </>
              )}
            </>
          ) : null}
        </div>

        {/* Footer — quiet hairline bar */}
        <div className="flex items-center justify-between gap-3 border-t border-line px-6 py-3 bg-surface">
          {data && !data.isAiFund ? (
            <Link
              to={`/profile/${encodeURIComponent(data.targetId)}`}
              onClick={onClose}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-secondary hover:text-ink transition-colors"
            >
              <span>Trang hồ sơ</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          ) : (
            <Link
              to="/agent"
              onClick={onClose}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-secondary hover:text-ink transition-colors"
            >
              <span>AI War Room</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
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
                className="btn-primary-tone inline-flex h-8 items-center rounded-[6px] px-3.5 text-[12px] font-semibold"
              >
                So kè trên biểu đồ
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-[6px] border border-line-strong bg-surface px-3.5 text-[12px] font-medium text-ink hover:bg-soft transition-colors"
            >
              Đóng
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
