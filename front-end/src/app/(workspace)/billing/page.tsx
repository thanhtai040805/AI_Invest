"use client"

import { useCallback, useEffect, useState } from "react"
import { AlertCircle, CheckCircle2, Clock, Loader2, ShieldAlert } from "lucide-react"
import { Page } from "@/components/Shell"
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
  const [submitting, setSubmitting] = useState(false)
  const [showRefundForm, setShowRefundForm] = useState(item.surplusBand === "HIGH_VALUE_LOCKED")
  const [bankName, setBankName] = useState("")
  const [accountNumber, setAccountNumber] = useState("")
  const [accountHolder, setAccountHolder] = useState("")
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const handleExtend = async () => {
    setSubmitting(true)
    setMsg(null)
    try {
      const res = await billingApi.resolveSurplus(item.orderCode, { action: "EXTEND_DAYS" })
      setMsg({
        ok: true,
        text: `Đã cộng nối tiếp +${res.addedDays} ngày sử dụng vào gói của bạn!`,
      })
      onResolved()
    } catch (err) {
      const text =
        err && typeof err === "object" && "message" in err
          ? String((err as { message: unknown }).message)
          : "Không thể quy đổi ngày sử dụng."
      setMsg({ ok: false, text })
    } finally {
      setSubmitting(false)
    }
  }

  const handleRefundSubmit = async () => {
    setSubmitting(true)
    setMsg(null)
    try {
      await billingApi.resolveSurplus(item.orderCode, {
        action: "REQUEST_REFUND",
        refundBankName: bankName,
        refundAccountNumber: accountNumber,
        refundAccountHolder: accountHolder,
      })
      setMsg({
        ok: true,
        text: "Đã ghi nhận thông tin nhận hoàn tiền. Bộ phận Tài chính sẽ đối soát và chuyển hoàn cho bạn.",
      })
      onResolved()
    } catch (err) {
      const text =
        err && typeof err === "object" && "message" in err
          ? String((err as { message: unknown }).message)
          : "Vui lòng kiểm tra lại thông tin tài khoản nhận hoàn tiền."
      setMsg({ ok: false, text })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="rounded-[14px] border border-warning/45 bg-warning/8 p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <ShieldAlert className="h-5 w-5 text-warning shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <h3 className="text-[14.5px] font-semibold text-ink">
              {item.surplusBand === "HIGH_VALUE_LOCKED"
                ? `Khoản chuyển thừa ${formatVnd(item.surplusVnd)} (Đơn ${item.orderCode}) đã được khóa bảo vệ an toàn`
                : `Phát hiện khoản chuyển dư ${formatVnd(item.surplusVnd)} ở đơn ${item.orderCode}`}
            </h3>
            <p className="text-[12.5px] text-secondary mt-0.5">
              {item.surplusBand === "HIGH_VALUE_LOCKED"
                ? "Gói cước của bạn đã được kích hoạt đầy đủ. Vì khoản tiền dư vượt 2 lần giá gói, hệ thống tự động khóa bảo vệ để hoàn trả về tài khoản ngân hàng của bạn."
                : item.surplusStatus === "REFUND_REQUESTED"
                  ? "Yêu cầu hoàn trả tiền dư của bạn đang chờ bộ phận Tài chính xử lý."
                  : `Bạn có thể chọn quy đổi nhanh thành +${item.proRataExtendDays} ngày sử dụng nối tiếp hoặc yêu cầu hoàn tiền về ngân hàng.`}
            </p>
          </div>
        </div>
      </div>

      {msg && (
        <div
          className={`rounded-[9px] px-3 py-2 text-[12.5px] ${
            msg.ok ? "bg-gain/12 text-gain" : "bg-critical/12 text-critical"
          }`}
        >
          {msg.text}
        </div>
      )}

      {item.surplusStatus !== "REFUND_REQUESTED" && (
        <div className="flex flex-wrap items-center gap-2.5">
          {item.surplusBand === "SELF_SERVICE_EXTEND" && (
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleExtend()}
              className="h-8.5 px-3.5 rounded-[9px] bg-ink text-paper text-[12.5px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              Quy đổi ngay +{item.proRataExtendDays} ngày sử dụng nối tiếp
            </button>
          )}
          {!showRefundForm && (
            <button
              type="button"
              onClick={() => setShowRefundForm(true)}
              className="h-8.5 px-3.5 rounded-[9px] border border-line-strong bg-surface text-[12.5px] font-medium text-ink hover:bg-soft cursor-pointer"
            >
              Yêu cầu hoàn trả về ngân hàng
            </button>
          )}
        </div>
      )}

      {showRefundForm && item.surplusStatus !== "REFUND_REQUESTED" && (
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 pt-1">
          <input
            type="text"
            value={bankName}
            onChange={(e) => setBankName(e.target.value)}
            placeholder="Tên ngân hàng (VD: Vietcombank)"
            className="h-9 rounded-[8px] border border-line bg-surface px-3 text-[12.5px] text-ink"
          />
          <input
            type="text"
            value={accountNumber}
            onChange={(e) => setAccountNumber(e.target.value)}
            placeholder="Số tài khoản nhận"
            className="h-9 rounded-[8px] border border-line bg-surface px-3 text-[12.5px] font-mono text-ink"
          />
          <input
            type="text"
            value={accountHolder}
            onChange={(e) => setAccountHolder(e.target.value.toUpperCase())}
            placeholder="TÊN CHỦ TÀI KHOẢN"
            className="h-9 rounded-[8px] border border-line bg-surface px-3 text-[12.5px] uppercase text-ink"
          />
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleRefundSubmit()}
            className="h-9 rounded-[8px] bg-ink text-paper text-[12.5px] font-semibold hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            Gửi yêu cầu hoàn tiền
          </button>
        </div>
      )}
    </div>
  )
}

function statusBadgeForOrder(status: string) {
  switch (status) {
    case "PAID":
    case "PAID_LATE_REVIVED":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-gain/14 px-2.5 py-0.5 text-[11px] font-medium text-gain">
          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
          <span>Đã thanh toán</span>
        </span>
      )
    case "OVERPAID_FLAGGED":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-2.5 py-0.5 text-[11px] font-medium text-warning">
          <AlertCircle className="h-3 w-3" aria-hidden="true" />
          <span>Đã kích hoạt (Có tiền dư)</span>
        </span>
      )
    case "UNDERPAID":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-warning/15 px-2.5 py-0.5 text-[11px] font-medium text-warning">
          <Clock className="h-3 w-3" aria-hidden="true" />
          <span>Chờ quét bù phần thiếu</span>
        </span>
      )
    case "PENDING":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-soft px-2.5 py-0.5 text-[11px] font-medium text-secondary">
          <Clock className="h-3 w-3" aria-hidden="true" />
          <span>Chờ thanh toán</span>
        </span>
      )
    case "REFUNDED":
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-soft px-2.5 py-0.5 text-[11px] font-medium text-muted">
          Đã hoàn tiền
        </span>
      )
    default:
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-soft px-2.5 py-0.5 text-[11px] font-medium text-muted">
          Hết hạn / Thay thế
        </span>
      )
  }
}

export default function BillingWorkspacePage() {
  const [catalog, setCatalog] = useState<BillingCatalogResponse | null>(null)
  const [orders, setOrders] = useState<BillingOrderItem[]>([])
  const [loading, setLoading] = useState(true)

  const reloadAll = useCallback(async () => {
    try {
      const [cat, ord] = await Promise.all([billingApi.getCatalog(true), billingApi.listOrders(25)])
      setCatalog(cat)
      setOrders(ord)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void reloadAll()
    return subscribeTokenMeterUpdates((meter) => {
      setCatalog((prev) => (prev ? { ...prev, tokenMeter: meter } : prev))
    })
  }, [reloadAll])

  const meter = catalog?.tokenMeter
  const sub = catalog?.activeSubscription

  return (
    <Page
      title="Gói cước & Hạn mức Token AI"
      meta="Thanh toán VietQR Napas247 tức thời · Minh bạch hạn mức theo tuần"
      fetching={loading}
    >
      {loading && !catalog ? (
        <div className="py-20 flex items-center justify-center gap-2 text-[13.5px] text-secondary">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>Đang đồng bộ thông tin thuê bao…</span>
        </div>
      ) : catalog ? (
        <div className="space-y-6">
          {/* Current Subscription Summary Strip (Clean — Token Meter belongs in Research Chat) */}
          {meter && (
            <section className="rounded-[16px] border border-line-strong bg-surface px-5 py-4 flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="text-[12px] text-secondary">Gói hiện tại của bạn</div>
                <div className="flex items-center gap-2 pt-0.5">
                  <span className="text-[20px] font-semibold text-ink">{meter.planDisplayName}</span>
                  <PlanIdentityBadge planCode={meter.planCode} />
                </div>
                <div className="text-[12px] text-muted tnum">
                  {sub
                    ? `Hiệu lực đến: ${new Date(sub.currentPeriodEndIso).toLocaleDateString("vi-VN")}`
                    : "Gói miễn phí làm mới hạn mức hàng tuần"}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-5 sm:gap-7 text-[12.5px]">
                <div>
                  <div className="text-[11px] text-muted">Hạn mức gói hàng tuần</div>
                  <div className="mt-0.5 font-mono text-[15px] font-semibold text-ink tnum">
                    {formatCompactTokensVi(meter.weeklyQuotaTokens)}{" "}
                    <span className="font-sans text-[12px] font-normal text-secondary">tokens / tuần</span>
                  </div>
                </div>
                <div className="h-8 w-px bg-line hidden sm:block" aria-hidden="true" />
                <div>
                  <div className="text-[11px] text-muted">Làm mới hạn mức</div>
                  <div className="mt-0.5 text-[13.5px] font-medium text-ink">Thứ Hai 00:00 hàng tuần</div>
                </div>
              </div>
            </section>
          )}

          {/* Pending Overpayment Surplus Self-Service Resolution */}
          {catalog.pendingSurplusOrders.map((item) => (
            <SurplusResolutionCard
              key={item.orderCode}
              item={item}
              onResolved={() => void reloadAll()}
            />
          ))}

          {/* Dynamic Pricing, Coupon Bar & Instant VietQR Checkout */}
          <section>
            <PricingAndCheckoutPanel
              catalog={catalog}
              initialPlanCode={meter?.planCode === "PRO" ? "PREMIUM" : "PRO"}
              onActivated={() => void reloadAll()}
              onOrderCreated={() => void reloadAll()}
            />
          </section>

          {/* VietQR Order & Receipt History */}
          <section className="rounded-[16px] border border-line bg-surface overflow-hidden">
            <div className="px-5 py-3.5 border-b border-line flex items-center justify-between">
              <h2 className="text-[15.5px] font-semibold text-ink">Lịch sử Giao dịch & Biên lai VietQR</h2>
              <span className="text-[12px] text-muted tnum">{orders.length} giao dịch gần nhất</span>
            </div>

            {orders.length === 0 ? (
              <div className="px-5 py-10 text-center text-[13px] text-secondary">
                Chưa có giao dịch thanh toán nào phát sinh.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[12.5px]">
                  <thead>
                    <tr className="border-b border-line bg-soft/50 text-[11.5px] font-medium text-secondary">
                      <th className="py-2.5 px-4">Mã đơn</th>
                      <th className="py-2.5 px-4">Gói & Chu kỳ</th>
                      <th className="py-2.5 px-4">Ưu đãi / Khấu trừ</th>
                      <th className="py-2.5 px-4 text-right">Cần thanh toán</th>
                      <th className="py-2.5 px-4 text-right">Đã nhận</th>
                      <th className="py-2.5 px-4">Trạng thái</th>
                      <th className="py-2.5 px-4 text-right">Thời gian</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line tnum">
                    {orders.map((o) => {
                      const totalDiscount =
                        o.campaignDiscountVnd + o.prorationCreditVnd + o.couponDiscountVnd
                      return (
                        <tr key={o.id} className="hover:bg-soft/35 transition-colors">
                          <td className="py-2.5 px-4 font-mono font-semibold text-ink">{o.orderCode}</td>
                          <td className="py-2.5 px-4">
                            <span className="font-medium text-ink">{o.planCode}</span>
                            <span className="text-secondary ml-1.5">· {o.cycleMonths} tháng</span>
                          </td>
                          <td className="py-2.5 px-4 text-secondary">
                            {totalDiscount > 0 ? (
                              <span className="text-gain">
                                -{formatVnd(totalDiscount)}
                                {o.couponCodeSnapshot ? ` (${o.couponCodeSnapshot})` : ""}
                              </span>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono text-ink">
                            {formatVnd(o.finalAmountVnd)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono text-ink">
                            {formatVnd(o.paidAmountVnd)}
                          </td>
                          <td className="py-2.5 px-4">{statusBadgeForOrder(o.status)}</td>
                          <td className="py-2.5 px-4 text-right text-secondary">
                            {new Date(o.paidAtIso || o.createdAtIso).toLocaleString("vi-VN", {
                              day: "2-digit",
                              month: "2-digit",
                              year: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      ) : null}
    </Page>
  )
}
