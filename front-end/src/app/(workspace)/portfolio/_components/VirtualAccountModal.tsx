"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { AlertTriangle, Coins, History, RefreshCw, RotateCcw, X } from "lucide-react"
import { portfolioApi } from "@/lib/api"
import { fmtShortDate, fmtVnd, signedPctVi } from "@/lib/portfolio-analytics"

type ModalTab = "dividends" | "archives" | "reset"

interface DividendItem {
  id: string
  symbol: string
  actionDate: string
  actionType: string
  sharesHeld: number
  cashAmountVnd: number
  bonusShares: number
  note: string | null
  paidAt: string
}

interface ArchiveItem {
  id: string
  seasonNumber: number
  label: string
  startingCash: number
  endingNav: number
  endingCash: number
  totalReturnPct: number
  totalTrades: number
  winRate: number | null
  startedAt: string
  endedAt: string
}

export interface VirtualAccountModalProps {
  isOpen: boolean
  onClose: () => void
  onPortfolioChanged: (toastMessage: string) => void
}

export function VirtualAccountModal({
  isOpen,
  onClose,
  onPortfolioChanged,
}: VirtualAccountModalProps) {
  const [tab, setTab] = useState<ModalTab>("dividends")
  const [dividends, setDividends] = useState<DividendItem[]>([])
  const [totalCashVnd, setTotalCashVnd] = useState(0)
  const [totalBonusShares, setTotalBonusShares] = useState(0)
  const [archives, setArchives] = useState<ArchiveItem[]>([])
  const [loading, setLoading] = useState(false)
  const [syncingDiv, setSyncingDiv] = useState(false)
  const [resetLabel, setResetLabel] = useState("")
  const [confirmingReset, setConfirmingReset] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const closeBtnRef = useRef<HTMLButtonElement>(null)
  const cancelResetBtnRef = useRef<HTMLButtonElement>(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    setErrorMsg(null)
    try {
      const [divRes, archRes] = await Promise.all([
        portfolioApi.getDividends(),
        portfolioApi.getArchives(),
      ])
      setDividends(divRes.items ?? [])
      setTotalCashVnd(divRes.totalCashVnd ?? 0)
      setTotalBonusShares(divRes.totalBonusShares ?? 0)
      setArchives(archRes.archives ?? [])
    } catch {
      setErrorMsg("Không thể tải dữ liệu quản lý tài khoản ảo.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!isOpen) return
    setConfirmingReset(false)
    setStatusMsg(null)
    setErrorMsg(null)
    void loadData()
    closeBtnRef.current?.focus()

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [isOpen, loadData, onClose])

  useEffect(() => {
    if (confirmingReset) {
      cancelResetBtnRef.current?.focus()
    }
  }, [confirmingReset])

  if (!isOpen) return null

  const handleSyncDividends = async () => {
    setSyncingDiv(true)
    setStatusMsg(null)
    setErrorMsg(null)
    try {
      const res = await portfolioApi.syncDividends()
      await loadData()
      if (res.creditedCount > 0) {
        const msg = `Đã hạch toán ${res.creditedCount} quyền cổ tức (+${fmtVnd(res.creditedCashVnd)} tiền mặt${
          res.creditedBonusShares > 0 ? `, +${res.creditedBonusShares.toLocaleString("vi-VN")} CP thưởng` : ""
        }).`
        setStatusMsg(msg)
        onPortfolioChanged(msg)
      } else {
        setStatusMsg("Danh mục hiện chưa có quyền cổ tức mới đủ điều kiện hạch toán.")
      }
    } catch {
      setErrorMsg("Không thể kiểm tra cổ tức lúc này.")
    } finally {
      setSyncingDiv(false)
    }
  }

  const handleExecuteReset = async () => {
    setResetting(true)
    setErrorMsg(null)
    try {
      const res = await portfolioApi.resetAccount(resetLabel.trim() || undefined)
      const label = res?.archive?.label || "Mùa thực tập cũ"
      setResetLabel("")
      setConfirmingReset(false)
      await loadData()
      onPortfolioChanged(
        `Đã lưu "${label}" và làm mới sức mua về 1.000.000.000 ₫.`,
      )
      onClose()
    } catch {
      setErrorMsg("Không thể làm mới tài khoản lúc này.")
    } finally {
      setResetting(false)
    }
  }

  return (
    <div
      className="backdrop-enter fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="virtual-account-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="modal-enter w-full max-w-[600px] rounded-[12px] border border-line-strong bg-surface shadow-2xl overflow-hidden flex flex-col max-h-[85dvh]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h2 id="virtual-account-modal-title" className="text-[15px] font-semibold text-ink">
              Quản lý tài khoản thực tập 1 tỷ ₫
            </h2>
            <p className="mt-0.5 text-[12px] text-secondary">
              Hạch toán cổ tức HOSE tự động, theo dõi kết quả các mùa cũ hoặc làm mới vốn ảo về 1 tỷ ₫.
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại quản lý tài khoản ảo"
            className="grid h-7.5 w-7.5 shrink-0 place-items-center rounded-[6px] text-muted hover:bg-soft hover:text-ink transition-colors"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Underline Tabs */}
        <div className="px-5 border-b border-line flex items-center gap-6 bg-paper/45 shrink-0" role="tablist">
          {(
            [
              { id: "dividends" as const, label: "Cổ tức HOSE", icon: Coins },
              { id: "archives" as const, label: `Mùa đã lưu (${archives.length})`, icon: History },
              { id: "reset" as const, label: "Làm mới 1 tỷ", icon: RotateCcw },
            ] as const
          ).map((t) => {
            const Icon = t.icon
            const active = tab === t.id
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setTab(t.id)
                  setConfirmingReset(false)
                }}
                className={`relative py-3 inline-flex items-center gap-1.5 text-[12.5px] whitespace-nowrap transition-colors ${
                  active
                    ? "font-semibold text-ink after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-ink"
                    : "font-medium text-secondary hover:text-ink"
                }`}
              >
                <Icon className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
                <span>{t.label}</span>
              </button>
            )
          })}
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto overscroll-contain space-y-4 flex-1">
          {statusMsg && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-[8px] border border-gain/30 bg-gain/10 px-3.5 py-2.5 text-[12px] font-medium text-gain"
            >
              {statusMsg}
            </div>
          )}
          {errorMsg && (
            <div
              role="alert"
              className="rounded-[8px] border border-loss/30 bg-loss/10 px-3.5 py-2.5 text-[12px] text-loss"
            >
              {errorMsg}
            </div>
          )}

          {tab === "dividends" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[9px] border border-line bg-paper/65 px-4 py-3">
                <div className="flex items-center gap-5 text-[12px]">
                  <div>
                    <div className="text-[11px] text-muted">Tổng cổ tức tiền đã nhận</div>
                    <div className="mt-0.5 font-mono text-[14px] font-semibold text-gain tnum">
                      {fmtVnd(totalCashVnd)}
                    </div>
                  </div>
                  <div className="h-7 w-px bg-line" aria-hidden="true" />
                  <div>
                    <div className="text-[11px] text-muted">Cổ phiếu thưởng</div>
                    <div className="mt-0.5 font-mono text-[14px] font-semibold text-ink tnum">
                      {totalBonusShares.toLocaleString("vi-VN")} CP
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={syncingDiv}
                  onClick={() => void handleSyncDividends()}
                  className="btn-primary-tone inline-flex h-8.5 items-center gap-1.5 rounded-[7px] px-3.5 text-[12px] font-semibold disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncingDiv ? "animate-spin" : ""}`} aria-hidden="true" />
                  <span>{syncingDiv ? "Đang đối soát…" : "Kiểm tra cổ tức mới"}</span>
                </button>
              </div>

              {loading && dividends.length === 0 ? (
                <div className="h-24 rounded bg-soft relative overflow-hidden">
                  <span className="skeleton-shimmer" />
                </div>
              ) : dividends.length === 0 ? (
                <p className="py-6 text-center text-[12.5px] text-secondary">
                  Chưa có khoản cổ tức nào được hạch toán. Khi cổ phiếu bạn nắm giữ đi qua ngày GDKHQ, tiền mặt (sau thuế 5%) hoặc cổ phiếu thưởng sẽ được cộng tự động.
                </p>
              ) : (
                <div className="rounded-[9px] border border-line overflow-hidden">
                  <table className="w-full text-[12px]">
                    <thead>
                      <tr className="bg-soft text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                        <th className="py-2 px-3 text-left">Mã CP</th>
                        <th className="py-2 px-3 text-left">Ngày GDKHQ</th>
                        <th className="py-2 px-3 text-right">SL hưởng quyền</th>
                        <th className="py-2 px-3 text-right">Thực nhận</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line font-mono tnum">
                      {dividends.map((d) => (
                        <tr key={d.id}>
                          <td className="py-2 px-3 font-semibold text-ink">{d.symbol}</td>
                          <td className="py-2 px-3 text-secondary">{fmtShortDate(d.actionDate)}</td>
                          <td className="py-2 px-3 text-right text-ink-2">
                            {d.sharesHeld.toLocaleString("vi-VN")}
                          </td>
                          <td className="py-2 px-3 text-right text-gain font-semibold">
                            {d.cashAmountVnd > 0 ? `+${fmtVnd(d.cashAmountVnd)}` : ""}
                            {d.cashAmountVnd > 0 && d.bonusShares > 0 ? " · " : ""}
                            {d.bonusShares > 0 ? `+${d.bonusShares.toLocaleString("vi-VN")} CP` : ""}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {tab === "archives" && (
            <div className="space-y-3">
              {loading && archives.length === 0 ? (
                <div className="h-24 rounded bg-soft relative overflow-hidden">
                  <span className="skeleton-shimmer" />
                </div>
              ) : archives.length === 0 ? (
                <p className="py-8 text-center text-[12.5px] text-secondary">
                  Chưa có mùa thực tập cũ nào. Mỗi lần bạn làm mới tài khoản về 1 tỷ ₫, toàn bộ kết quả mùa trước sẽ được lưu lại tại đây để đối chiếu sự tiến bộ.
                </p>
              ) : (
                <div className="rounded-[9px] border border-line overflow-hidden">
                  <table className="w-full text-[12px]">
                    <thead>
                      <tr className="bg-soft text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                        <th className="py-2 px-3 text-left">Mùa</th>
                        <th className="py-2 px-3 text-right">NAV chốt</th>
                        <th className="py-2 px-3 text-right">Tỷ suất</th>
                        <th className="py-2 px-3 text-right">Số lệnh</th>
                        <th className="py-2 px-3 text-right">Chốt ngày</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {archives.map((a) => (
                        <tr key={a.id}>
                          <td className="py-2.5 px-3 font-medium text-ink">{a.label}</td>
                          <td className="py-2.5 px-3 text-right font-mono tnum text-ink">
                            {fmtVnd(a.endingNav)}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono font-semibold tnum ${
                              a.totalReturnPct >= 0 ? "text-gain" : "text-loss"
                            }`}
                          >
                            {signedPctVi(a.totalReturnPct, 2)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tnum text-secondary">
                            {a.totalTrades}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tnum text-muted">
                            {fmtShortDate(a.endedAt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {tab === "reset" && (
            <div className="space-y-4">
              <div className="rounded-[9px] border border-warning/35 bg-warning/10 p-4 flex items-start gap-3">
                <AlertTriangle className="h-4.5 w-4.5 text-warning shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-1 text-[12.5px] text-ink-2 leading-relaxed">
                  <p className="font-semibold text-ink">
                    Làm mới tài khoản thực tập về 1.000.000.000 ₫
                  </p>
                  <p>
                    Hệ thống sẽ tự động lưu lại kết quả hiện tại vào mục <strong>Mùa đã lưu</strong>, hủy toàn bộ lệnh chờ khớp, đóng các vị thế hiện có và cấp lại đúng 1 tỷ ₫ tiền mặt ảo.
                  </p>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="reset-season-label" className="block text-[12px] font-medium text-ink">
                  Tên ghi nhớ cho mùa hiện tại (không bắt buộc)
                </label>
                <input
                  id="reset-season-label"
                  type="text"
                  value={resetLabel}
                  onChange={(e) => setResetLabel(e.target.value)}
                  maxLength={80}
                  placeholder={`VD: Thử nghiệm VSA tháng ${new Date().getMonth() + 1}`}
                  className="h-9 w-full rounded-[7px] border border-line bg-paper px-3 text-[12.5px] text-ink placeholder:text-muted focus:border-mineral focus:outline-none"
                />
              </div>

              {!confirmingReset ? (
                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onClose}
                    className="h-9 rounded-[7px] border border-line px-3.5 text-[12.5px] font-medium text-secondary hover:text-ink transition-colors"
                  >
                    Đóng
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingReset(true)}
                    className="h-9 rounded-[7px] border border-loss/40 bg-loss/12 px-4 text-[12.5px] font-semibold text-loss hover:bg-loss hover:text-white transition-colors"
                  >
                    Tiếp tục làm mới tài khoản
                  </button>
                </div>
              ) : (
                <div className="rounded-[9px] border border-loss/35 bg-loss/8 p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <span className="text-[12px] font-medium text-ink">
                    Xác nhận lưu mùa cũ và đưa tiền mặt về 1 tỷ ₫?
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={resetting}
                      onClick={() => void handleExecuteReset()}
                      className="h-8.5 rounded-[7px] bg-loss px-3.5 text-[12px] font-semibold text-white hover:opacity-90 disabled:opacity-50"
                    >
                      {resetting ? "Đang làm mới…" : "Xác nhận làm mới"}
                    </button>
                    <button
                      ref={cancelResetBtnRef}
                      type="button"
                      disabled={resetting}
                      onClick={() => setConfirmingReset(false)}
                      className="h-8.5 rounded-[7px] border border-line-strong bg-surface px-3.5 text-[12px] font-medium text-ink hover:bg-soft"
                    >
                      Giữ lại
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
