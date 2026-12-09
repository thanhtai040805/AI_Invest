"use client"

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Loader2,
  RefreshCw,
  Tag,
  X,
} from "lucide-react"
import {
  billingApi,
  watchOrderViaSocket,
  type BillingCatalogPlan,
  type BillingCatalogResponse,
  type BillingOrderItem,
  type CheckoutQuote,
  type TokenMeterSnapshot,
} from "@/lib/api/billing"
import { encodeQrMatrix } from "@/lib/qrEncoder"
import {
  AtmosphericWeatherStage,
  getAtmosphereVisuals,
} from "./AtmosphericUpgradeCTA"
import {
  PlanIdentityBadge,
  VietQrSvg,
  formatCompactTokensVi,
  formatVnd,
} from "./PlanIdentityBadge"

function downloadQrAsPng(payload: string, orderCode: string, amountVnd: number) {
  try {
    const matrix = encodeQrMatrix(payload)
    const quiet = 4
    const scale = 10
    const total = (matrix.length + quiet * 2) * scale
    const canvas = document.createElement("canvas")
    canvas.width = total
    canvas.height = total + 56
    const ctx = canvas.getContext("2d")
    if (!ctx) return

    ctx.fillStyle = "#FFFFFF"
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = "#0F172A"
    for (let r = 0; r < matrix.length; r += 1) {
      for (let c = 0; c < matrix.length; c += 1) {
        if (matrix[r]?.[c]) {
          ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale)
        }
      }
    }
    ctx.font = "600 14px system-ui, sans-serif"
    ctx.textAlign = "center"
    ctx.fillText(
      `AIInvest · ${orderCode} · ${amountVnd.toLocaleString("vi-VN")} VND`,
      canvas.width / 2,
      total + 28,
    )
    const link = document.createElement("a")
    link.download = `AIInvest-VietQR-${orderCode}.png`
    link.href = canvas.toDataURL("image/png")
    link.click()
  } catch {
    // Ignore canvas export error
  }
}

export function PricingAndCheckoutPanel({
  catalog,
  initialPlanCode = "PRO",
  reasonBanner,
  hideHeroBanner = false,
  embeddedInStage = false,
  onActivated,
  onOrderCreated,
}: {
  catalog: BillingCatalogResponse
  initialPlanCode?: "PRO" | "PREMIUM"
  reasonBanner?: string | null
  hideHeroBanner?: boolean
  embeddedInStage?: boolean
  onActivated?: (meter: TokenMeterSnapshot) => void
  onOrderCreated?: (order: BillingOrderItem) => void
}) {
  const [selectedPlan, setSelectedPlan] = useState<"PRO" | "PREMIUM">(initialPlanCode)
  const [cycleMonths, setCycleMonths] = useState<1 | 3 | 12>(1)
  const [couponInput, setCouponInput] = useState("")
  const [appliedCoupon, setAppliedCoupon] = useState<string | null>(null)
  const [quote, setQuote] = useState<CheckoutQuote | null>(null)
  const [quoteLoading, setQuoteLoading] = useState(false)
  const [couponFeedback, setCouponFeedback] = useState<{ ok: boolean; text: string } | null>(null)

  const [activeOrder, setActiveOrder] = useState<BillingOrderItem | null>(null)
  const [creatingOrder, setCreatingOrder] = useState(false)
  const [checkingPull, setCheckingPull] = useState(false)
  const [orderError, setOrderError] = useState<string | null>(null)
  const [copiedField, setCopiedField] = useState<string | null>(null)
  const [remainingOrderSec, setRemainingOrderSec] = useState<number>(900)
  const [paidSuccessBanner, setPaidSuccessBanner] = useState<string | null>(null)

  useEffect(() => {
    if (activeOrder && activeOrder.status !== "PAID" && activeOrder.status !== "PAID_LATE_REVIVED") {
      return
    }
    let cancelled = false
    async function runPreview() {
      await Promise.resolve()
      if (cancelled) return
      setQuoteLoading(true)
      try {
        const q = await billingApi.previewCheckout({
          planCode: selectedPlan,
          cycleMonths,
          couponCode: appliedCoupon,
        })
        if (cancelled) return
        setQuote(q)
        if (appliedCoupon) {
          if (q.couponValid) {
            setCouponFeedback({
              ok: true,
              text: `Đã áp mã ${appliedCoupon} · Giảm ${formatVnd(q.couponDiscountVnd)}`,
            })
          } else {
            setCouponFeedback({
              ok: false,
              text: q.couponRejectionMessage || "Mã giảm giá không hợp lệ.",
            })
          }
        } else {
          setCouponFeedback(null)
        }
      } catch (err) {
        if (cancelled) return
        const msg =
          err && typeof err === "object" && "message" in err
            ? String((err as { message: unknown }).message)
            : "Không thể tính tạm tính gói cước."
        setCouponFeedback({ ok: false, text: msg })
      } finally {
        if (!cancelled) setQuoteLoading(false)
      }
    }
    void runPreview()
    return () => {
      cancelled = true
    }
  }, [selectedPlan, cycleMonths, appliedCoupon, activeOrder])

  const handleApplyCoupon = () => {
    const clean = couponInput.trim().toUpperCase()
    if (!clean) {
      setAppliedCoupon(null)
      setCouponFeedback(null)
      setOrderError(null)
      return
    }
    setOrderError(null)
    setAppliedCoupon(clean)
  }

  const handleClearCoupon = () => {
    setCouponInput("")
    setAppliedCoupon(null)
    setCouponFeedback(null)
    setOrderError(null)
  }

  const handleStartOrder = async (planOverride?: "PRO" | "PREMIUM") => {
    const target = planOverride ?? selectedPlan
    setSelectedPlan(target)
    setCreatingOrder(true)
    setOrderError(null)
    setPaidSuccessBanner(null)
    const validCouponToSubmit = appliedCoupon && quote?.couponValid ? appliedCoupon : null
    try {
      const created = await billingApi.createOrder({
        planCode: target,
        cycleMonths,
        couponCode: validCouponToSubmit,
      })
      onOrderCreated?.(created)
      if (created.status === "PAID") {
        setPaidSuccessBanner(
          `Đã kích hoạt ngay gói ${created.planCode} (${created.cycleMonths} tháng). Hạn mức tuần đã làm mới về 0%!`,
        )
        if (created.tokenMeter) {
          onActivated?.(created.tokenMeter)
        }
        return
      }
      setActiveOrder(created)
      watchOrderViaSocket(created.orderCode)
    } catch (err) {
      const msg =
        err && typeof err === "object" && "message" in err
          ? String((err as { message: unknown }).message)
          : "Không thể tạo mã thanh toán VietQR."
      setOrderError(msg)
    } finally {
      setCreatingOrder(false)
    }
  }

  const checkLiveOrderStatus = useCallback(
    async (orderCode: string, activePull = false) => {
      if (activePull) setCheckingPull(true)
      try {
        const res = await billingApi.getOrderStatus(orderCode, activePull)
        setActiveOrder(res.order)
        if (
          res.order.status === "PAID" ||
          res.order.status === "PAID_LATE_REVIVED" ||
          res.order.status === "OVERPAID_FLAGGED"
        ) {
          setPaidSuccessBanner(
            `Thanh toán thành công đơn ${res.order.orderCode} · Gói ${res.order.planCode} đã sẵn sàng!`,
          )
          onActivated?.(res.tokenMeter)
        }
      } catch {
        // Silent background poll tolerance
      } finally {
        if (activePull) setCheckingPull(false)
      }
    },
    [onActivated],
  )

  // 3-Channel Resilient Unlock: (1) Socket.IO events + (2) 0ms Visibility/Focus Wakeup + (3) Adaptive Poll
  useEffect(() => {
    if (!activeOrder) return
    const isTerminalPaid =
      activeOrder.status === "PAID" ||
      activeOrder.status === "PAID_LATE_REVIVED" ||
      activeOrder.status === "OVERPAID_FLAGGED"
    if (isTerminalPaid) return

    const orderCode = activeOrder.orderCode
    watchOrderViaSocket(orderCode)

    const onSocketActivated = (e: Event) => {
      const detail = (e as CustomEvent<{ order?: BillingOrderItem; tokenMeter?: TokenMeterSnapshot }>).detail
      if (detail?.order && detail.order.orderCode === orderCode) {
        setActiveOrder(detail.order)
        setPaidSuccessBanner(
          `Thanh toán thành công đơn ${detail.order.orderCode} · Gói ${detail.order.planCode} đã mở khóa!`,
        )
        if (detail.tokenMeter) onActivated?.(detail.tokenMeter)
      }
    }

    const onSocketUpdated = (e: Event) => {
      const detail = (e as CustomEvent<{ order?: BillingOrderItem }>).detail
      if (detail?.order && detail.order.orderCode === orderCode) {
        setActiveOrder(detail.order)
      }
    }

    const onWakeUp = () => {
      if (document.visibilityState === "visible") {
        void checkLiveOrderStatus(orderCode, true)
      }
    }

    window.addEventListener("aiinvest:billing-order-activated", onSocketActivated)
    window.addEventListener("aiinvest:billing-order-updated", onSocketUpdated)
    document.addEventListener("visibilitychange", onWakeUp)
    window.addEventListener("focus", onWakeUp)

    const createdMs = new Date(activeOrder.createdAtIso).getTime()
    const pollTimer = window.setInterval(() => {
      const elapsedSec = (Date.now() - createdMs) / 1000
      if (elapsedSec <= 95 || Math.floor(elapsedSec) % 6 < 3) {
        void checkLiveOrderStatus(orderCode, false)
      }
    }, 3000)

    const countdownTimer = window.setInterval(() => {
      const left = Math.max(
        0,
        Math.ceil((new Date(activeOrder.expiresAtIso).getTime() - Date.now()) / 1000),
      )
      setRemainingOrderSec(left)
    }, 1000)

    return () => {
      window.removeEventListener("aiinvest:billing-order-activated", onSocketActivated)
      window.removeEventListener("aiinvest:billing-order-updated", onSocketUpdated)
      document.removeEventListener("visibilitychange", onWakeUp)
      window.removeEventListener("focus", onWakeUp)
      window.clearInterval(pollTimer)
      window.clearInterval(countdownTimer)
    }
  }, [activeOrder, checkLiveOrderStatus, onActivated])

  const copyText = async (label: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val)
      setCopiedField(label)
      window.setTimeout(() => setCopiedField((prev) => (prev === label ? null : prev)), 1800)
    } catch {
      // Ignore clipboard permission errors
    }
  }

  const currentPlanCode = (catalog.tokenMeter?.planCode ?? "FREE").toUpperCase()
  const proPlan = catalog.plans.find((p) => p.code === "PRO") ?? null
  const premiumPlan = catalog.plans.find((p) => p.code === "PREMIUM") ?? null
  const sceneKey = catalog.atmosphere?.sceneKey ?? "CERULEAN_NOON_SKY"
  const glass = getAtmosphereVisuals(sceneKey)
  const activeCampaignLabel =
    (selectedPlan === "PREMIUM" ? premiumPlan?.campaignLabel : proPlan?.campaignLabel) ??
    proPlan?.campaignLabel ??
    null
  const weatherPillLabel =
    catalog.atmosphere?.temperatureC != null
      ? `${catalog.atmosphere.regionLabel} · ${Math.round(catalog.atmosphere.temperatureC)}°C`
      : glass.badgeText

  const renderPlanCard = (plan: BillingCatalogPlan) => {
    const code = plan.code.toUpperCase()
    const isFree = code === "FREE"
    const isCurrent = currentPlanCode === code
    const isSelected = !isFree && selectedPlan === code

    const cycleDiscountPct =
      cycleMonths === 3
        ? plan.cycleDiscounts["3"]
        : cycleMonths === 12
          ? plan.cycleDiscounts["12"]
          : plan.cycleDiscounts["1"]

    const baseMonthly = plan.effectiveMonthlyVnd
    const discountedMonthly = Math.floor((baseMonthly * (100 - cycleDiscountPct)) / 100)
    const showStrikeMonthly =
      !isFree && (plan.campaignActive || cycleDiscountPct > 0) && plan.listPriceVnd > discountedMonthly

    // If this card is currently selected and has a valid coupon quote, reflect final net amount
    const selectedFinalVnd = isSelected && quote ? quote.finalAmountVnd : discountedMonthly * cycleMonths

    return (
      <div
        key={code}
        onClick={() => {
          if (!isFree) setSelectedPlan(code as "PRO" | "PREMIUM")
        }}
        style={{
          background: isSelected ? glass.cardSelectedBg : glass.cardBg,
          borderColor: isSelected ? glass.cardSelectedBorder : glass.cardBorder,
          boxShadow: isSelected
            ? glass.cardSelectedGlow
            : "inset 0 1px 0 rgba(255, 255, 255, 0.22), 0 10px 28px -12px rgba(0, 0, 0, 0.45)",
          backdropFilter: "blur(20px) saturate(150%)",
          WebkitBackdropFilter: "blur(20px) saturate(150%)",
        }}
        className={`group relative overflow-hidden flex flex-col justify-between rounded-[18px] border p-5 transition-all duration-200 ${
          isFree ? "" : "cursor-pointer hover:-translate-y-0.5"
        }`}
      >
        {isSelected && (
          <span
            aria-hidden="true"
            className="liquid-glass-sheen pointer-events-none absolute inset-y-0 left-0 w-24 bg-white/14 blur-[4px]"
          />
        )}
        <div className="relative z-10">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-[17px] font-semibold text-white tracking-tight">{plan.displayName}</h3>
              {code !== "FREE" && <PlanIdentityBadge planCode={code} size="xs" />}
            </div>
            {plan.campaignLabel ? (
              <span
                style={{ background: glass.pillBg, color: glass.pillText }}
                className="rounded-full border border-white/20 px-2.5 py-0.5 text-[11px] font-medium backdrop-blur-sm"
              >
                {plan.campaignLabel}
              </span>
            ) : plan.badgeLabel ? (
              <span className="rounded-full border border-white/22 bg-white/12 px-2.5 py-0.5 text-[11px] font-medium text-white/95 backdrop-blur-sm">
                {plan.badgeLabel}
              </span>
            ) : null}
          </div>

          <p className="mt-1.5 text-[12.5px] text-white/78 leading-relaxed min-h-[38px]">
            {plan.tagline}
          </p>

          <div className="mt-3.5 pt-3.5 border-t border-white/15">
            {isFree ? (
              <div className="flex items-baseline gap-1.5">
                <span className="text-[26px] font-semibold font-mono text-white tnum">0đ</span>
                <span className="text-[12px] text-white/65">/ vĩnh viễn</span>
              </div>
            ) : (
              <div>
                <div className="flex flex-wrap items-baseline gap-2">
                  <span className="text-[26px] font-semibold font-mono text-white tnum">
                    {formatVnd(
                      isSelected && quote && appliedCoupon && quote.couponValid
                        ? Math.round(selectedFinalVnd / cycleMonths)
                        : discountedMonthly,
                    )}
                  </span>
                  <span className="text-[12px] text-white/72">/ tháng</span>
                  {showStrikeMonthly && (
                    <span className="text-[12.5px] font-mono text-white/50 line-through tnum">
                      {formatVnd(plan.listPriceVnd)}
                    </span>
                  )}
                </div>
                {cycleMonths > 1 && (
                  <div className="mt-0.5 text-[11.5px] text-white/75 tnum">
                    Thanh toán {cycleMonths} tháng: <strong className="text-white">{formatVnd(selectedFinalVnd)}</strong>
                    {cycleDiscountPct > 0 && (
                      <span className="ml-1.5 text-emerald-300 font-medium">(-{cycleDiscountPct}%)</span>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <ul className="mt-4 space-y-2.5 text-[12.5px] text-white/88">
            <li className="flex items-start gap-2">
              <Check className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Hạn mức <strong className="font-mono text-white tnum">{formatCompactTokensVi(plan.weeklyTokenQuota)}</strong>{" "}
                tokens quy đổi / tuần
              </span>
            </li>
            <li className="flex items-start gap-2">
              <Check className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
              <span>Mở 100% chế độ phân tích doanh nghiệp, MOAT & suy luận sâu</span>
            </li>
            <li className="flex items-start gap-2">
              <Check className="h-4 w-4 text-emerald-300 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {isFree
                  ? "Tự động làm mới 0% mỗi Thứ Hai 00:00"
                  : `Huy hiệu ${plan.displayName} trên Hồ sơ & Cộng đồng + Reset 0% ngay khi nâng cấp`}
              </span>
            </li>
          </ul>
        </div>

        <div className="relative z-10 mt-5 pt-2">
          {isFree ? (
            <div className="h-9.5 rounded-[10px] border border-white/16 bg-white/8 grid place-items-center text-[12.5px] font-medium text-white/75 backdrop-blur-sm">
              {isCurrent ? "Gói mặc định hiện tại" : "Gói cơ bản"}
            </div>
          ) : (
            <button
              type="button"
              disabled={creatingOrder}
              onClick={(e) => {
                e.stopPropagation()
                void handleStartOrder(code as "PRO" | "PREMIUM")
              }}
              className={`w-full h-10 rounded-[11px] text-[13px] font-semibold transition-all cursor-pointer disabled:opacity-50 ${
                isSelected
                  ? "bg-white text-slate-950 shadow-[0_8px_22px_rgba(0,0,0,0.28)] hover:bg-white/92"
                  : "border border-white/28 bg-white/14 text-white backdrop-blur-md hover:bg-white/24"
              }`}
            >
              {creatingOrder && isSelected ? (
                <span className="inline-flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Đang tạo mã VietQR…</span>
                </span>
              ) : isCurrent ? (
                `Gia hạn thêm ${plan.displayName}`
              ) : (
                `Chọn gói ${plan.displayName}`
              )}
            </button>
          )}
        </div>
      </div>
    )
  }

  const innerContent = (
    <div className="space-y-4">
      {!hideHeroBanner && (
        <div className="flex flex-wrap items-center justify-between gap-3 pb-1">
          <div className="space-y-1 max-w-[600px]">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                style={{ color: glass.titleColor }}
                className="text-[17px] sm:text-[18.5px] font-semibold tracking-tight leading-snug"
              >
                {catalog.atmosphere?.headlineVi ?? "Nâng cấp trải nghiệm phân tích AIInvest"}
              </h2>
              <span
                style={{ background: glass.pillBg, color: glass.pillText }}
                className="rounded-full border border-white/22 px-2.5 py-0.5 text-[11px] font-medium tnum backdrop-blur-sm"
              >
                {activeCampaignLabel || weatherPillLabel}
              </span>
              {activeCampaignLabel && (
                <span className="rounded-full border border-white/16 bg-black/22 px-2.5 py-0.5 text-[11px] font-medium text-white/85 tnum backdrop-blur-sm">
                  {weatherPillLabel}
                </span>
              )}
            </div>
            <p style={{ color: glass.subColor }} className="text-[13px] leading-relaxed">
              {catalog.atmosphere?.sublineVi ??
                "Mở khóa hạn mức Token tuần gấp 8.8 đến 28 lần · Thanh toán VietQR kích hoạt tự động trong 3 giây."}
            </p>
          </div>
        </div>
      )}

      {reasonBanner && (
        <div className="rounded-[12px] border border-amber-300/45 bg-amber-950/55 backdrop-blur-md px-3.5 py-2.5 text-[12.5px] text-amber-50 flex items-center justify-between gap-3">
          <span>{reasonBanner}</span>
          <span className="text-[11.5px] text-amber-200/90 shrink-0">Câu hỏi của bạn vẫn đang được giữ nguyên</span>
        </div>
      )}

      {paidSuccessBanner && (
        <div
          role="status"
          className="rounded-[12px] border border-emerald-300/45 bg-emerald-950/60 backdrop-blur-md px-4 py-3 text-[13px] text-emerald-50 flex items-center gap-2.5"
        >
          <CheckCircle2 className="h-5 w-5 text-emerald-300 shrink-0" aria-hidden="true" />
          <span className="font-medium">{paidSuccessBanner}</span>
        </div>
      )}

      {orderError && (
        <div
          role="alert"
          className="rounded-[12px] border border-rose-300/45 bg-rose-950/60 backdrop-blur-md px-3.5 py-2.5 text-[12.5px] text-rose-100"
        >
          {orderError}
        </div>
      )}

      {/* Active VietQR Scan View — Price & QR first, frosted optical glass over weather sky */}
      {activeOrder &&
      activeOrder.status !== "PAID" &&
      activeOrder.status !== "PAID_LATE_REVIVED" &&
      activeOrder.status !== "OVERPAID_FLAGGED" ? (() => {
        const payableNowVnd =
          activeOrder.status === "UNDERPAID"
            ? activeOrder.remainingDeltaVnd
            : activeOrder.finalAmountVnd
        return (
          <div
            style={{
              background: "rgba(9, 17, 32, 0.56)",
              borderColor: "rgba(255, 255, 255, 0.24)",
              boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.34), 0 18px 44px -14px rgba(0, 0, 0, 0.5)",
              backdropFilter: "blur(22px) saturate(150%)",
              WebkitBackdropFilter: "blur(22px) saturate(150%)",
            }}
            className="rounded-[18px] border p-5 space-y-5 text-white"
          >
            {/* Step 1: Price & Plan Hero Header */}
            <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-white/15">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <PlanIdentityBadge planCode={activeOrder.planCode} size="xs" />
                  <span className="text-[12.5px] font-medium text-white/80">
                    {activeOrder.status === "UNDERPAID"
                      ? "Thanh toán bù phần còn thiếu"
                      : `Gói ${activeOrder.planCode} · ${activeOrder.cycleMonths} tháng`}
                  </span>
                </div>
                <div className="flex flex-wrap items-baseline gap-2.5 pt-0.5">
                  <span className="text-[28px] font-mono font-bold tracking-tight text-emerald-300 tnum leading-none">
                    {formatVnd(payableNowVnd)}
                  </span>
                  <span className="text-[12.5px] text-white/75">
                    Quét VietQR bằng ứng dụng Ngân hàng bất kỳ
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveOrder(null)}
                className="rounded-[9px] border border-white/24 bg-white/10 px-3 h-8 text-[12px] font-medium text-white/90 hover:bg-white/20 cursor-pointer shrink-0 whitespace-nowrap backdrop-blur-sm"
              >
                Đổi gói / Mã giảm giá
              </button>
            </div>

            {activeOrder.status === "UNDERPAID" && (
              <div className="rounded-[11px] border border-amber-300/45 bg-amber-950/55 px-3.5 py-2.5 text-[12.5px] text-amber-50 flex items-start gap-2.5">
                <AlertTriangle className="h-4 w-4 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  Hệ thống đã ghi nhận <strong className="font-mono tnum">{formatVnd(activeOrder.paidAmountVnd)}</strong>{" "}
                  trên tổng <strong className="font-mono tnum">{formatVnd(activeOrder.finalAmountVnd)}</strong>. Bạn chỉ
                  cần quét mã QR bên dưới để chuyển bù đúng{" "}
                  <strong className="font-mono text-amber-300 tnum">{formatVnd(activeOrder.remainingDeltaVnd)}</strong> là
                  gói sẽ kích hoạt ngay!
                </div>
              </div>
            )}

            {/* Step 2: QR Hero (left/top) + Clean Single-Column Bank Details (right/bottom) */}
            <div className="grid grid-cols-1 lg:grid-cols-[248px_minmax(0,1fr)] gap-6 items-start">
              <div className="flex flex-col items-center gap-3 rounded-[15px] border border-white/20 bg-white/10 p-4 backdrop-blur-md">
                <VietQrSvg
                  payload={activeOrder.emvcoQrPayload}
                  size={212}
                  ariaLabel={`Mã VietQR đơn ${activeOrder.orderCode}`}
                />
                <button
                  type="button"
                  onClick={() => downloadQrAsPng(activeOrder.emvcoQrPayload, activeOrder.orderCode, payableNowVnd)}
                  className="inline-flex items-center justify-center gap-1.5 w-full rounded-[9px] border border-white/25 bg-white/12 px-3 h-8.5 text-[12px] font-medium text-white hover:bg-white/22 cursor-pointer whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Lưu ảnh QR về máy</span>
                </button>
              </div>

              <div className="min-w-0 space-y-2.5">
                <div className="text-[11.5px] font-medium text-white/75">
                  Hoặc chuyển khoản thủ công theo đúng thông tin dưới đây:
                </div>

                {/* Row 1: Transfer Content (Mandatory) */}
                <div className="rounded-[12px] border border-sky-300/45 bg-sky-500/16 px-3.5 py-2.5 flex items-center justify-between gap-3 backdrop-blur-sm">
                  <div className="min-w-0">
                    <div className="text-[11px] text-sky-100/90">Nội dung chuyển khoản (Bắt buộc)</div>
                    <div className="text-[16px] font-mono font-bold text-white tracking-wide mt-0.5 break-all">
                      {activeOrder.orderCode}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyText("code", activeOrder.orderCode)}
                    className="h-8 px-3 rounded-[8px] bg-white text-slate-950 text-[12px] font-semibold shrink-0 whitespace-nowrap cursor-pointer hover:bg-white/90"
                  >
                    {copiedField === "code" ? "Đã chép" : "Sao chép"}
                  </button>
                </div>

                {/* Row 2: Exact Payable Amount */}
                <div className="rounded-[12px] border border-white/18 bg-white/8 px-3.5 py-2.5 flex items-center justify-between gap-3 backdrop-blur-sm">
                  <div className="min-w-0">
                    <div className="text-[11px] text-white/65">Số tiền cần chuyển</div>
                    <div className="text-[15.5px] font-mono font-semibold text-emerald-300 tnum mt-0.5">
                      {formatVnd(payableNowVnd)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyText("amt", String(payableNowVnd))}
                    className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[8px] border border-white/22 bg-white/10 text-[11.5px] font-medium text-white/90 hover:bg-white/20 shrink-0 whitespace-nowrap cursor-pointer"
                  >
                    {copiedField === "amt" ? (
                      "Đã chép"
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Sao chép</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Row 3: Bank Account Number & Beneficiary */}
                <div className="rounded-[12px] border border-white/18 bg-white/8 px-3.5 py-2.5 flex items-center justify-between gap-3 backdrop-blur-sm">
                  <div className="min-w-0">
                    <div className="text-[11px] text-white/65">
                      Ngân hàng thụ hưởng · <span className="text-white/90 font-medium">{activeOrder.bankName}</span>
                    </div>
                    <div className="text-[15px] font-mono font-semibold text-white tnum mt-0.5 break-all">
                      {activeOrder.bankAccountNumber}
                    </div>
                    <div className="text-[11.5px] text-white/70 mt-0.5 truncate">{activeOrder.bankAccountName}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyText("acct", activeOrder.bankAccountNumber)}
                    className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[8px] border border-white/22 bg-white/10 text-[11.5px] font-medium text-white/90 hover:bg-white/20 shrink-0 whitespace-nowrap cursor-pointer"
                  >
                    {copiedField === "acct" ? (
                      "Đã chép"
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Chép STK</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Footer Status + Active Pull Verification */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <div className="flex items-center gap-2 text-[12px] text-white/80 tnum min-w-0">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-300 shrink-0" aria-hidden="true" />
                    <span>
                      {remainingOrderSec > 0
                        ? `Đang chờ xác nhận tự động (${Math.floor(remainingOrderSec / 60)}:${String(
                            remainingOrderSec % 60,
                          ).padStart(2, "0")})`
                        : "Mã hiển thị đã quá 15 phút — nếu bạn đã chuyển tiền, hệ thống vẫn tự kích hoạt khi tiền về"}
                    </span>
                  </div>

                  <button
                    type="button"
                    disabled={checkingPull}
                    onClick={() => void checkLiveOrderStatus(activeOrder.orderCode, true)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-[10px] border border-white/28 bg-white/14 px-3.5 h-9 text-[12.5px] font-medium text-white hover:bg-white/24 disabled:opacity-50 cursor-pointer whitespace-nowrap backdrop-blur-sm"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${checkingPull ? "animate-spin" : ""}`} aria-hidden="true" />
                    <span>Tôi đã chuyển khoản — Kiểm tra ngay</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )
      })() : (
        <>
          {/* Cycle Selector & Dynamic Promo Code Frosted Glass Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-white/20 bg-black/26 backdrop-blur-md p-2.5">
            <div className="inline-flex items-center rounded-[10px] bg-black/28 border border-white/12 p-1 gap-1">
              {([1, 3, 12] as const).map((m) => {
                const disc = proPlan?.cycleDiscounts[String(m) as "1" | "3" | "12"] ?? 0
                const active = cycleMonths === m
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setCycleMonths(m)}
                    className={`h-8 px-3 rounded-[8px] text-[12.5px] font-medium transition-colors cursor-pointer ${
                      active
                        ? "bg-white text-slate-950 shadow-sm"
                        : "text-white/80 hover:text-white hover:bg-white/10"
                    }`}
                  >
                    <span>{m} tháng</span>
                    {disc > 0 && (
                      <span
                        className={`ml-1 text-[11px] font-mono tnum ${
                          active ? "text-emerald-700 font-semibold" : "text-emerald-300"
                        }`}
                      >
                        -{disc}%
                      </span>
                    )}
                  </button>
                )
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 flex-1 sm:flex-initial justify-end">
              {appliedCoupon && quote?.couponValid ? (
                <div className="inline-flex items-center gap-2 rounded-full border border-emerald-300/45 bg-emerald-500/20 px-3 h-8.5 text-[12px] font-medium text-emerald-100 backdrop-blur-sm">
                  <Tag className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
                  <span className="tnum">
                    {appliedCoupon} (-{formatVnd(quote.couponDiscountVnd)})
                  </span>
                  <button
                    type="button"
                    onClick={handleClearCoupon}
                    aria-label="Gỡ mã giảm giá"
                    className="hover:opacity-75 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={couponInput}
                    onChange={(e) => {
                      const next = e.target.value.toUpperCase()
                      setCouponInput(next)
                      if (!next.trim()) {
                        setAppliedCoupon(null)
                        setCouponFeedback(null)
                        setOrderError(null)
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault()
                        handleApplyCoupon()
                      }
                    }}
                    placeholder="Mã giảm giá (nếu có)"
                    aria-label="Nhập mã giảm giá"
                    className="h-8.5 w-44 rounded-[8px] border border-white/22 bg-black/28 px-3 text-[12.5px] font-mono uppercase text-white placeholder:font-sans placeholder:normal-case placeholder:text-white/55 focus:border-white/50 focus:outline-none backdrop-blur-sm"
                  />
                  <button
                    type="button"
                    disabled={quoteLoading || !couponInput.trim()}
                    onClick={handleApplyCoupon}
                    className="h-8.5 px-3 rounded-[8px] border border-white/25 bg-white/14 text-[12.5px] font-medium text-white hover:bg-white/24 disabled:opacity-40 cursor-pointer backdrop-blur-sm"
                  >
                    Áp dụng
                  </button>
                </div>
              )}
            </div>
          </div>

          {couponFeedback && !quote?.couponValid && (
            <div className="rounded-[9px] border border-rose-300/40 bg-rose-950/55 px-3 py-1.5 text-[12px] text-rose-100 backdrop-blur-sm">
              {couponFeedback.text}
            </div>
          )}

          {/* Proration & Net Breakdown Frosted Receipt Bar */}
          {quote && (quote.prorationCreditVnd > 0 || quote.couponDiscountVnd > 0 || quote.campaignDiscountVnd > 0) && (
            <div className="rounded-[12px] border border-white/20 bg-black/30 backdrop-blur-md px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12.5px] tnum text-white/85">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span>
                  Giá niêm yết ({selectedPlan} · {cycleMonths} tháng):{" "}
                  <strong className="font-mono text-white">{formatVnd(quote.listAmountVnd)}</strong>
                </span>
                {quote.campaignDiscountVnd + quote.cycleDiscountVnd > 0 && (
                  <span className="text-emerald-300">
                    Ưu đãi gói: -{formatVnd(quote.campaignDiscountVnd + quote.cycleDiscountVnd)}
                  </span>
                )}
                {quote.prorationCreditVnd > 0 && (
                  <span className="text-sky-300">
                    Khấu trừ gói hiện tại: -{formatVnd(quote.prorationCreditVnd)}
                  </span>
                )}
                {quote.couponDiscountVnd > 0 && (
                  <span className="text-emerald-300">Mã {appliedCoupon}: -{formatVnd(quote.couponDiscountVnd)}</span>
                )}
              </div>
              <div className="font-semibold text-white">
                Thực thanh toán: <span className="font-mono text-[14.5px] text-emerald-300">{formatVnd(quote.finalAmountVnd)}</span>
              </div>
            </div>
          )}

          {/* 3-Column Full-Card Optical Weather Glassmorphism Plan Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {catalog.plans.map((p) => renderPlanCard(p))}
          </div>
        </>
      )}
    </div>
  )

  if (embeddedInStage) {
    return innerContent
  }

  return (
    <AtmosphericWeatherStage atmosphere={catalog.atmosphere} className="rounded-[22px] p-5 sm:p-6">
      {innerContent}
    </AtmosphericWeatherStage>
  )
}

export function UpgradeCheckoutModal({
  open,
  catalog,
  initialPlanCode = "PRO",
  reasonBanner,
  onClose,
  onActivated,
}: {
  open: boolean
  catalog: BillingCatalogResponse | null
  initialPlanCode?: "PRO" | "PREMIUM"
  reasonBanner?: string | null
  onClose: () => void
  onActivated?: (meter: TokenMeterSnapshot) => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal()
      void billingApi.trackFunnel("MODAL_OPENED", initialPlanCode)
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open, initialPlanCode])

  // Progressive enhancement fallback for closedby="any" light-dismiss in Safari
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || !open) return
    let pressedOutside = false
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect()
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
    }
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e)
    }
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close()
      }
      pressedOutside = false
    }
    const onNativeClose = () => {
      dialog.returnValue = ""
      onClose()
    }
    dialog.addEventListener("pointerdown", onDown)
    dialog.addEventListener("pointerup", onUp)
    dialog.addEventListener("close", onNativeClose)
    return () => {
      dialog.removeEventListener("pointerdown", onDown)
      dialog.removeEventListener("pointerup", onUp)
      dialog.removeEventListener("close", onNativeClose)
    }
  }, [open, onClose])

  const activeCatalog = useMemo(() => catalog, [catalog])
  const modalGlass = getAtmosphereVisuals(activeCatalog?.atmosphere?.sceneKey)
  const modalCampaignLabel =
    activeCatalog?.plans.find((p) => p.code === initialPlanCode)?.campaignLabel ??
    activeCatalog?.plans.find((p) => p.code === "PRO")?.campaignLabel ??
    null
  const modalWeatherBadge =
    activeCatalog?.atmosphere?.temperatureC != null
      ? `${activeCatalog.atmosphere.regionLabel} · ${Math.round(activeCatalog.atmosphere.temperatureC)}°C`
      : modalGlass.badgeText

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
      className="m-auto w-[min(980px,calc(100vw-24px))] max-h-[calc(100dvh-28px)] rounded-[22px] border-0 bg-transparent p-0 text-white shadow-[0_32px_90px_rgba(0,0,0,0.58)] overflow-y-auto"
    >
      <AtmosphericWeatherStage
        atmosphere={activeCatalog?.atmosphere ?? null}
        className="rounded-[22px] min-h-full"
      >
        {/* Seamless Frosted Glass Modal Header over the unified full-modal weather sky */}
        <div className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-white/15 bg-black/22 backdrop-blur-xl px-5 sm:px-6 py-4">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1
                id={titleId}
                style={{ color: modalGlass.titleColor }}
                className="text-[17px] sm:text-[18.5px] font-semibold tracking-tight leading-snug"
              >
                Nâng cấp Gói cước & Hạn mức Nghiên cứu AI
              </h1>
              <span
                style={{ background: modalGlass.pillBg, color: modalGlass.pillText }}
                className="rounded-full border border-white/22 px-2.5 py-0.5 text-[11px] font-medium tnum shrink-0"
              >
                {modalCampaignLabel || modalWeatherBadge}
              </span>
              {modalCampaignLabel && (
                <span className="rounded-full border border-white/16 bg-black/24 px-2.5 py-0.5 text-[11px] font-medium text-white/85 tnum shrink-0">
                  {modalWeatherBadge}
                </span>
              )}
            </div>
            <p style={{ color: modalGlass.subColor }} className="text-[12.5px] leading-snug truncate">
              {activeCatalog?.atmosphere?.sublineVi ??
                "Mở rộng hạn mức phân tích doanh nghiệp · Thanh toán VietQR kích hoạt tự động"}
            </p>
          </div>
          <form method="dialog" className="shrink-0">
            <button
              type="submit"
              value="close"
              autoFocus
              aria-label="Đóng cửa sổ nâng cấp"
              className="grid h-8.5 w-8.5 place-items-center rounded-full border border-white/25 bg-black/25 text-white/90 backdrop-blur-md hover:bg-white/20 hover:text-white cursor-pointer transition-colors"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </form>
        </div>

        <div className="p-5 sm:p-6">
          {activeCatalog ? (
            <PricingAndCheckoutPanel
              key={initialPlanCode}
              catalog={activeCatalog}
              initialPlanCode={initialPlanCode}
              reasonBanner={reasonBanner}
              hideHeroBanner
              embeddedInStage
              onActivated={(meter) => {
                onActivated?.(meter)
              }}
            />
          ) : (
            <div className="py-16 flex items-center justify-center gap-2 text-[13px] text-white/80">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Đang tải bảng gói cước…</span>
            </div>
          )}
        </div>
      </AtmosphericWeatherStage>
    </dialog>
  )
}
