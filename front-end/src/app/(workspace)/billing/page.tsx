"use client"

import { useCallback, useEffect, useState } from "react"
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  QrCode,
  ReceiptText,
  RefreshCw,
  ShieldAlert,
} from "lucide-react"
import {
  billingApi,
  subscribeTokenMeterUpdates,
  type BillingCatalogResponse,
  type BillingOrderItem,
  type PendingSurplusOrder,
} from "@/lib/api/billing"
import {
  PlanIdentityBadge,
  formatCompactTokensVi,
  formatMonthlyTokensVi,
  formatVnd,
} from "@/components/billing/PlanIdentityBadge"
import { PricingAndCheckoutPanel } from "@/components/billing/UpgradeCheckoutModal"

function SurplusResolutionCard({
  item,
  onResolved,
}: {
  item: PendingSurplusOrder
  onResolved: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [showRefundForm, setShowRefundForm] = useState(item.surplusBand === "HIGH_VALUE_LOCKED")
  const [confirmingRefund, setConfirmingRefund] = useState(false)
  const [bankName, setBankName] = useState("")
  const [accountNumber, setAccountNumber] = useState("")
  const [accountHolder, setAccountHolder] = useState("")
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const submitExtend = async () => {
    setBusy(true)
    setErr(null)
    try {
      const res = await billingApi.resolveSurplus(item.orderCode, {
        action: "EXTEND_DAYS",
      })
      setMsg(
        `Đã quy đổi ${formatVnd(item.surplusVnd)} thành +${res.addedDays ?? item.proRataExtendDays} ngày sử dụng thành công.`,
      )
      setTimeout(() => onResolved(), 1800)
    } catch (e: unknown) {
      setErr((e as { message?: string })?.message || "Không thể quy đổi ngày sử dụng lúc này.")
    } finally {
      setBusy(false)
    }
  }

  const handlePrepareRefund = (e: React.FormEvent) => {
    e.preventDefault()
    setErr(null)
    if (!bankName.trim() || !accountNumber.trim() || !accountHolder.trim()) {
      setErr("Vui lòng nhập đầy đủ Ngân hàng, Số tài khoản và Tên chủ tài khoản.")
      return
    }
    if (accountNumber.replace(/\s+/g, "").length < 6) {
      setErr("Số tài khoản nhận hoàn tiền phải từ 6 ký tự trở lên.")
      return
    }
    setConfirmingRefund(true)
  }

  const submitRefund = async () => {
    setBusy(true)
    setErr(null)
    try {
      await billingApi.resolveSurplus(item.orderCode, {
        action: "REQUEST_REFUND",
        refundBankName: bankName.trim(),
        refundAccountNumber: accountNumber.replace(/\s+/g, ""),
        refundAccountHolder: accountHolder.trim().toUpperCase(),
      })
      setConfirmingRefund(false)
      setMsg(
        `Đã ghi nhận yêu cầu hoàn trả ${formatVnd(item.surplusVnd)} về ${bankName.trim()} · ${accountNumber.trim()}. Kế toán AIInvest sẽ xử lý trong 1–2 ngày làm việc.`,
      )
      setTimeout(() => onResolved(), 2600)
    } catch (e: unknown) {
      setErr((e as { message?: string })?.message || "Không thể gửi yêu cầu hoàn tiền lúc này.")
    } finally {
      setBusy(false)
    }
  }

  const isLocked = item.surplusBand === "HIGH_VALUE_LOCKED"

  return (
    <div className="rounded-[14px] border border-warning/40 bg-surface p-5 space-y-4">
      <div className="flex items-start gap-3">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-warning" />
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-semibold text-ink">
            {isLocked
              ? `Khoản chuyển thừa ${formatVnd(item.surplusVnd)} (Đơn ${item.orderCode}) đang được khóa bảo vệ an toàn`
              : `Phát hiện khoản chuyển dư ${formatVnd(item.surplusVnd)} ở đơn ${item.orderCode}`}
          </div>
          <p className="mt-1 text-[12.5px] text-secondary leading-relaxed">
            {isLocked
              ? "Do khoản chuyển thừa có giá trị lớn (dễ do gõ dư số 0), hệ thống không tự động trừ hay quy đổi. Vui lòng nhập tài khoản nhận hoàn tiền bên dưới — đội ngũ Tài chính sẽ đối soát và chuyển hoàn trong 1–2 ngày làm việc."
              : `Bạn có thể chọn tự động quy đổi thành +${item.proRataExtendDays} ngày sử dụng ngay lập tức hoặc yêu cầu hoàn tiền về tài khoản ngân hàng.`}
          </p>
        </div>
      </div>

      {msg && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-2 rounded-[9px] border border-gain/35 bg-gain/10 px-3.5 py-2.5 text-[12.5px] font-medium text-gain"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{msg}</span>
        </div>
      )}

      {err && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-[9px] border border-loss/35 bg-loss/10 px-3.5 py-2.5 text-[12.5px] text-loss"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{err}</span>
        </div>
      )}

      {!msg && (
        <div className="space-y-3">
          {!isLocked && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void submitExtend()}
                className="btn-primary-tone min-h-[38px] rounded-[9px] px-4 text-[12.5px] font-semibold"
              >
                Quy đổi +{item.proRataExtendDays} ngày sử dụng
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setShowRefundForm((v) => !v)
                  setConfirmingRefund(false)
                }}
                className="min-h-[38px] rounded-[9px] border border-line bg-paper px-3.5 text-[12.5px] font-medium text-ink-2 hover:border-line-strong hover:text-ink"
              >
                {showRefundForm ? "Ẩn biểu mẫu hoàn tiền" : "Yêu cầu hoàn tiền ngân hàng"}
              </button>
            </div>
          )}

          {showRefundForm && !confirmingRefund && (
            <form onSubmit={handlePrepareRefund} className="grid grid-cols-1 gap-3 sm:grid-cols-3 pt-1">
              <div className="space-y-1">
                <label
                  htmlFor={`refund-bank-${item.orderCode}`}
                  className="block text-[11.5px] font-medium text-secondary"
                >
                  Ngân hàng nhận
                </label>
                <input
                  id={`refund-bank-${item.orderCode}`}
                  type="text"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="VD: Vietcombank, MB Bank"
                  className="h-9 w-full rounded-[8px] border border-line bg-paper px-3 text-[12.5px] text-ink placeholder:text-muted focus:border-mineral focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor={`refund-acc-${item.orderCode}`}
                  className="block text-[11.5px] font-medium text-secondary"
                >
                  Số tài khoản
                </label>
                <input
                  id={`refund-acc-${item.orderCode}`}
                  type="text"
                  inputMode="numeric"
                  value={accountNumber}
                  onChange={(e) => setAccountNumber(e.target.value)}
                  placeholder="Nhập chính xác STK"
                  className="h-9 w-full rounded-[8px] border border-line bg-paper px-3 font-mono text-[12.5px] text-ink placeholder:font-sans placeholder:text-muted focus:border-mineral focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label
                  htmlFor={`refund-holder-${item.orderCode}`}
                  className="block text-[11.5px] font-medium text-secondary"
                >
                  Tên chủ tài khoản
                </label>
                <input
                  id={`refund-holder-${item.orderCode}`}
                  type="text"
                  value={accountHolder}
                  onChange={(e) => setAccountHolder(e.target.value)}
                  placeholder="NGUYEN VAN A"
                  className="h-9 w-full rounded-[8px] border border-line bg-paper px-3 text-[12.5px] uppercase text-ink placeholder:normal-case placeholder:text-muted focus:border-mineral focus:outline-none"
                />
              </div>

              <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[11.5px] text-muted">
                  Thời gian đối soát & chuyển hoàn dự kiến: 1–2 ngày làm việc.
                </span>
                <div className="flex items-center gap-2">
                  {!isLocked && (
                    <button
                      type="button"
                      onClick={() => setShowRefundForm(false)}
                      className="h-9 rounded-[8px] border border-line bg-paper px-3 text-[12px] font-medium text-ink-2 hover:text-ink"
                    >
                      Hủy
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={busy}
                    className="btn-primary-tone h-9 rounded-[8px] px-4 text-[12.5px] font-semibold"
                  >
                    Tiếp tục xác nhận STK
                  </button>
                </div>
              </div>
            </form>
          )}

          {showRefundForm && confirmingRefund && (
            <div className="rounded-[10px] border border-line-strong bg-paper p-3.5 space-y-2.5 text-[12.5px]">
              <p className="font-semibold text-ink">
                Vui lòng kiểm tra lại thông tin tài khoản nhận hoàn tiền ({formatVnd(item.surplusVnd)}):
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[12px]">
                <div>
                  <span className="text-muted">Ngân hàng:</span>{" "}
                  <strong className="text-ink">{bankName.trim()}</strong>
                </div>
                <div>
                  <span className="text-muted">Số TK:</span>{" "}
                  <strong className="font-mono text-ink tnum">{accountNumber.trim()}</strong>
                </div>
                <div>
                  <span className="text-muted">Chủ TK:</span>{" "}
                  <strong className="text-ink">{accountHolder.trim().toUpperCase()}</strong>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void submitRefund()}
                  className="btn-primary-tone h-9 rounded-[8px] px-4 text-[12.5px] font-semibold"
                >
                  {busy ? "Đang gửi yêu cầu…" : "Xác nhận gửi yêu cầu hoàn tiền"}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmingRefund(false)}
                  className="h-9 rounded-[8px] border border-line bg-surface px-3 text-[12px] font-medium text-ink-2 hover:text-ink"
                >
                  Chỉnh sửa lại
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function renderOrderStatusPill(status: string) {
  const s = status.toUpperCase()
  if (s === "PAID" || s === "PAID_LATE_REVIVED") {
    return (
      <span className="inline-flex items-center gap-1 rounded-[6px] bg-gain/12 px-2 py-0.5 text-[11px] font-semibold text-gain">
        <CheckCircle2 className="h-3 w-3" />
        Đã thanh toán
      </span>
    )
  }
  if (s === "OVERPAID_FLAGGED") {
    return (
      <span className="inline-flex items-center gap-1 rounded-[6px] bg-warning/15 px-2 py-0.5 text-[11px] font-semibold text-ink border border-warning/35">
        <AlertTriangle className="h-3 w-3 text-warning" />
        Chuyển dư · Đang xử lý
      </span>
    )
  }
  if (s === "UNDERPAID") {
    return (
      <span className="inline-flex items-center gap-1 rounded-[6px] bg-warning/15 px-2 py-0.5 text-[11px] font-semibold text-ink border border-warning/35">
        <Clock className="h-3 w-3 text-warning" />
        Còn thiếu · Chờ quét bù
      </span>
    )
  }
  if (s === "PENDING") {
    return (
      <span className="inline-flex items-center gap-1 rounded-[6px] bg-mineral/12 px-2 py-0.5 text-[11px] font-semibold text-mineral">
        <Clock className="h-3 w-3" />
        Chờ thanh toán
      </span>
    )
  }
  if (s === "REFUNDED") {
    return (
      <span className="inline-flex items-center gap-1 rounded-[6px] bg-soft px-2 py-0.5 text-[11px] font-semibold text-secondary">
        Đã hoàn tiền
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-[6px] bg-soft px-2 py-0.5 text-[11px] font-medium text-muted">
      Hết hạn / Thay thế
    </span>
  )
}

export default function BillingWorkspacePage() {
  const [catalog, setCatalog] = useState<BillingCatalogResponse | null>(null)
  const [orders, setOrders] = useState<BillingOrderItem[]>([])
  const [resumedOrder, setResumedOrder] = useState<BillingOrderItem | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const reloadAll = useCallback(async (forceCatalog = true) => {
    setLoading(true)
    setLoadError(null)
    try {
      const [cat, ord] = await Promise.all([
        billingApi.getCatalog(forceCatalog),
        billingApi.listOrders(25).catch(() => []),
      ])
      setCatalog(cat)
      setOrders(ord)
    } catch (err: unknown) {
      setLoadError(
        (err as { message?: string })?.message ||
          "Không thể tải thông tin gói cước và hạn mức lúc này.",
      )
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reloadAll(false)
    const unsub = subscribeTokenMeterUpdates((meter) => {
      setCatalog((prev) => (prev ? { ...prev, tokenMeter: meter } : prev))
    })
    return unsub
  }, [reloadAll])

  const meter = catalog?.tokenMeter
  const activeSub = catalog?.activeSubscription
  const livePendingOrders = orders.filter(
    (o) =>
      (o.status === "PENDING" || o.status === "UNDERPAID") &&
      new Date(o.expiresAtIso).getTime() > Date.now(),
  )

  return (
    <div className="mx-auto max-w-[1100px] px-4 sm:px-6 py-7 sm:py-8 space-y-8">
      {/* Editorial Page Header (Frameless — zero card wrapper) */}
      <header className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-[22px] sm:text-[24px] font-semibold tracking-[-0.03em] text-ink">
              Gói cước & Hạn mức
            </h1>
            <p className="mt-1 text-[13px] text-secondary">
              Thanh toán VietQR một lần · Kích hoạt tức thì · Không tự động gia hạn
            </p>
          </div>
          {livePendingOrders.length > 0 && !resumedOrder && (
            <button
              type="button"
              onClick={() => setResumedOrder(livePendingOrders[0])}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] border border-line-strong bg-surface px-3 text-[12.5px] font-medium text-ink transition-colors hover:bg-soft"
            >
              <QrCode className="h-3.5 w-3.5 text-mineral" />
              <span>Mở lại QR đơn {livePendingOrders[0].orderCode}</span>
            </button>
          )}
        </div>

        {/* Frameless Horizontal Subscription Metrics Strip (hairline rules only) */}
        {catalog && (
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 border-y border-line py-4 sm:grid-cols-4">
            <div>
              <div className="text-[11.5px] text-muted">Gói hiện tại</div>
              <div className="mt-1 flex items-center gap-2">
                <span className="text-[17px] font-semibold tracking-[-0.02em] text-ink">
                  {meter?.planDisplayName ?? "Free"}
                </span>
                <PlanIdentityBadge planCode={meter?.planCode} size="xs" />
              </div>
              <div className="mt-0.5 text-[11.5px] text-secondary tnum">
                {activeSub
                  ? `Hiệu lực đến ${new Date(activeSub.currentPeriodEndIso).toLocaleDateString("vi-VN")}`
                  : "Gói miễn phí vĩnh viễn"}
              </div>
            </div>

            {meter && (() => {
              const isMonthly =
                meter.resetPeriod === "MONTHLY" ||
                (!meter.resetPeriod && meter.planCode.toUpperCase() === "FREE")
              const monthlyScale =
                typeof meter.monthlyEquivalentQuotaTokens === "number" &&
                meter.monthlyEquivalentQuotaTokens > 0
                  ? formatCompactTokensVi(meter.monthlyEquivalentQuotaTokens)
                  : isMonthly
                    ? formatCompactTokensVi(meter.weeklyQuotaTokens)
                    : formatMonthlyTokensVi(meter.weeklyQuotaTokens)

              return (
                <>
                  <div>
                    <div className="text-[11.5px] text-muted">Quy mô hạn mức</div>
                    <div className="mt-1 text-[17px] font-semibold tracking-[-0.02em] text-ink tnum">
                      ~{monthlyScale}
                      <span className="ml-1 text-[12px] font-normal text-secondary">tokens / tháng</span>
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-secondary">
                      {isMonthly ? "Cấp trọn gói theo tháng" : "Phân bổ định kỳ hàng tuần"}
                    </div>
                  </div>

                  <div>
                    <div className="text-[11.5px] text-muted">
                      {isMonthly ? "Đã dùng tháng này" : "Đã dùng tuần này"}
                    </div>
                    <div className="mt-1.5 flex items-center gap-2.5">
                      <div className="h-1.5 flex-1 max-w-[112px] overflow-hidden rounded-full bg-soft">
                        <div
                          className="h-full rounded-full bg-mineral transition-all duration-300"
                          style={{ width: `${Math.min(100, Math.max(0, meter.usedPct))}%` }}
                        />
                      </div>
                      <span className="text-[14px] font-semibold text-ink tnum">
                        {Math.round(meter.usedPct)}%
                      </span>
                    </div>
                    <div className="mt-1 text-[11.5px] text-secondary tnum">
                      Còn lại {Math.round(meter.remainingPct)}%
                    </div>
                  </div>

                  <div>
                    <div className="text-[11.5px] text-muted">Chu kỳ làm mới</div>
                    <div className="mt-1 text-[15px] font-semibold text-ink">
                      {isMonthly ? "Ngày 01, 00:00" : "Thứ Hai, 00:00"}
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-secondary">
                      {isMonthly ? "Tự động cấp lại hàng tháng" : "Tự động cấp lại hàng tuần"}
                    </div>
                  </div>
                </>
              )
            })()}
          </div>
        )}
      </header>

      {/* Loading State */}
      {loading && !catalog && (
        <div className="rounded-[12px] border border-line bg-surface p-8 text-center text-[13px] text-secondary">
          Đang tải bảng gói cước và lịch sử giao dịch…
        </div>
      )}

      {/* Error State (never render blank null) */}
      {!loading && loadError && !catalog && (
        <div
          role="alert"
          className="rounded-[12px] border border-loss/35 bg-surface p-8 text-center space-y-3"
        >
          <AlertTriangle className="mx-auto h-6 w-6 text-loss" />
          <p className="text-[14px] font-semibold text-ink">{loadError}</p>
          <button
            type="button"
            onClick={() => void reloadAll(true)}
            className="btn-primary-tone inline-flex h-9 items-center gap-1.5 rounded-[8px] px-4 text-[12.5px] font-semibold"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Thử lại</span>
          </button>
        </div>
      )}

      {catalog && (
        <>
          {/* Pending Overpayment / Surplus Resolution Cards */}
          {catalog.pendingSurplusOrders.length > 0 && (
            <section className="space-y-3" aria-label="Xử lý khoản chuyển dư">
              {catalog.pendingSurplusOrders.map((item) => (
                <SurplusResolutionCard
                  key={item.orderCode}
                  item={item}
                  onResolved={() => void reloadAll(true)}
                />
              ))}
            </section>
          )}

          {/* Frameless Pricing Columns + VietQR Voucher */}
          <section aria-label="Chọn gói dịch vụ">
            <PricingAndCheckoutPanel
              catalog={catalog}
              initialOrder={resumedOrder}
              mode="inline"
              onOrderChanged={(ord) => {
                if (!ord) setResumedOrder(null)
              }}
              onActivated={() => {
                setResumedOrder(null)
                void reloadAll(true)
              }}
            />
          </section>

          {/* Receipt & VietQR Order History */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <ReceiptText className="h-4 w-4 text-secondary" />
                <h2 className="text-[15px] font-semibold tracking-[-0.015em] text-ink">
                  Lịch sử giao dịch & Biên lai VietQR
                </h2>
              </div>
              <span className="text-[12px] text-muted tnum">{orders.length} giao dịch gần nhất</span>
            </div>

            <div className="rounded-[12px] border border-line bg-surface overflow-hidden">
              {orders.length === 0 ? (
                <div className="px-5 py-10 text-center text-[13px] text-secondary">
                  Chưa có giao dịch nâng cấp nào. Khi bạn tạo mã VietQR, biên lai và trạng thái đối soát sẽ hiển thị minh bạch tại đây.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[12.5px]">
                    <thead className="border-b border-line bg-paper/60 text-[11px] font-medium text-muted">
                      <tr>
                        <th scope="col" className="px-4 py-2.5">Mã đơn</th>
                        <th scope="col" className="px-4 py-2.5">Gói & Chu kỳ</th>
                        <th scope="col" className="px-4 py-2.5">Ưu đãi / Khấu trừ</th>
                        <th scope="col" className="px-4 py-2.5 text-right">Cần thanh toán</th>
                        <th scope="col" className="px-4 py-2.5 text-right">Đã nhận</th>
                        <th scope="col" className="px-4 py-2.5">Trạng thái</th>
                        <th scope="col" className="px-4 py-2.5 text-right">Thao tác / Thời gian</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {orders.map((o) => {
                        const totalDiscount =
                          o.campaignDiscountVnd + o.prorationCreditVnd + o.couponDiscountVnd
                        const canResumeQr =
                          (o.status === "PENDING" || o.status === "UNDERPAID") &&
                          new Date(o.expiresAtIso).getTime() > Date.now()
                        return (
                          <tr key={o.id} className="hover:bg-paper/45 transition-colors">
                            <td className="px-4 py-3 font-mono font-semibold text-ink">
                              {o.orderCode}
                            </td>
                            <td className="px-4 py-3 text-ink">
                              <span className="font-semibold">{o.planCode}</span>
                              <span className="text-secondary"> · {o.cycleMonths} tháng</span>
                            </td>
                            <td className="px-4 py-3 text-secondary">
                              {totalDiscount > 0 ? (
                                <span className="text-gain font-medium tnum">
                                  −{formatVnd(totalDiscount)}
                                  {o.couponCodeSnapshot ? ` (${o.couponCodeSnapshot})` : ""}
                                </span>
                              ) : (
                                <span>—</span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right font-semibold text-ink tnum">
                              {formatVnd(o.finalAmountVnd)}
                            </td>
                            <td className="px-4 py-3 text-right text-ink-2 tnum">
                              {formatVnd(o.paidAmountVnd)}
                            </td>
                            <td className="px-4 py-3">{renderOrderStatusPill(o.status)}</td>
                            <td className="px-4 py-3 text-right">
                              {canResumeQr ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setResumedOrder(o)
                                    window.scrollTo({ top: 180, behavior: "smooth" })
                                  }}
                                  className="inline-flex h-7 items-center gap-1 rounded-[7px] border border-mineral/35 bg-mineral/10 px-2.5 text-[11.5px] font-semibold text-mineral hover:bg-mineral/15"
                                >
                                  <QrCode className="h-3 w-3" />
                                  <span>{o.status === "UNDERPAID" ? "Quét bù" : "Mở lại QR"}</span>
                                </button>
                              ) : (
                                <span className="text-[11.5px] text-muted tnum">
                                  {new Date(o.createdAtIso).toLocaleString("vi-VN", {
                                    hour: "2-digit",
                                    minute: "2-digit",
                                    day: "2-digit",
                                    month: "2-digit",
                                    year: "numeric",
                                  })}
                                </span>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  )
}
