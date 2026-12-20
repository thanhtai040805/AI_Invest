"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Tag,
  X,
} from "lucide-react"
import {
  billingApi,
  publishTokenMeterUpdate,
  watchOrderViaSocket,
  type BillingCatalogPlan,
  type BillingCatalogResponse,
  type BillingOrderItem,
  type CheckoutQuote,
  type TokenMeterSnapshot,
} from "@/lib/api/billing"
import {
  PlanIdentityBadge,
  formatMonthlyTokensVi,
  formatMultiplierVi,
  formatVnd,
} from "./PlanIdentityBadge"
import { VietQrSvg } from "./VietQrSvg"

interface ActivatedReceiptState {
  orderCode: string
  planCode: string
  cycleMonths: number
  paidAmountVnd: number
  surplusVnd: number
  tokenMeter: TokenMeterSnapshot | null
}

interface PricingPanelProps {
  catalog: BillingCatalogResponse
  initialPlanCode?: "PRO" | "PREMIUM"
  initialOrder?: BillingOrderItem | null
  reasonBanner?: string | null
  mode?: "modal" | "inline"
  onClose?: () => void
  onActivated?: (meter: TokenMeterSnapshot) => void
  onOrderChanged?: (order: BillingOrderItem | null) => void
}

function formatCountdown(secondsLeft: number): string {
  const s = Math.max(0, Math.floor(secondsLeft))
  const mm = Math.floor(s / 60)
  const ss = s % 60
  return `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`
}

async function downloadQrAsPng(svgEl: SVGSVGElement | null, filename: string) {
  if (!svgEl) return
  const serializer = new XMLSerializer()
  const source = serializer.serializeToString(svgEl)
  const svgBlob = new Blob([source], { type: "image/svg+xml;charset=utf-8" })
  const url = URL.createObjectURL(svgBlob)
  try {
    const img = new Image()
    img.crossOrigin = "anonymous"
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error("QR image load failed"))
      img.src = url
    })
    const canvas = document.createElement("canvas")
    const scale = 3
    canvas.width = 240 * scale
    canvas.height = 240 * scale
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    ctx.fillStyle = "#FFFFFF"
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 16 * scale, 16 * scale, 208 * scale, 208 * scale)
    const pngUrl = canvas.toDataURL("image/png")
    const a = document.createElement("a")
    a.href = pngUrl
    a.download = filename
    document.body.appendChild(a)
    a.click()
    a.remove()
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function PricingAndCheckoutPanel({
  catalog,
  initialPlanCode,
  initialOrder = null,
  reasonBanner,
  mode = "modal",
  onClose,
  onActivated,
  onOrderChanged,
}: PricingPanelProps) {
  const router = useRouter()
  const currentPlanCode = (catalog.tokenMeter?.planCode ?? "FREE").toUpperCase()
  const recommendedTarget: "PRO" | "PREMIUM" =
    initialPlanCode ?? (currentPlanCode === "PRO" ? "PREMIUM" : "PRO")

  const [cycleMonths, setCycleMonths] = useState<1 | 3 | 12>(1)
  const [couponOpen, setCouponOpen] = useState(false)
  const [couponInput, setCouponInput] = useState("")
  const [appliedCoupon, setAppliedCoupon] = useState<string | null>(null)
  const [unappliedCouponWarning, setUnappliedCouponWarning] = useState<string | null>(null)
  const [quotes, setQuotes] = useState<{ PRO: CheckoutQuote | null; PREMIUM: CheckoutQuote | null }>({
    PRO: null,
    PREMIUM: null,
  })
  const [quoteLoading, setQuoteLoading] = useState(false)
  const [creatingPlan, setCreatingPlan] = useState<"PRO" | "PREMIUM" | null>(null)
  const [orderError, setOrderError] = useState<string | null>(null)
  const [activeOrder, setActiveOrder] = useState<BillingOrderItem | null>(initialOrder)
  const [manualCheckError, setManualCheckError] = useState<string | null>(null)
  const [activatedReceipt, setActivatedReceipt] = useState<ActivatedReceiptState | null>(null)
  const [copiedField, setCopiedField] = useState<string | null>(null)
  const [checkingNow, setCheckingNow] = useState(false)
  const [secondsLeft, setSecondsLeft] = useState(900)
  const qrContainerRef = useRef<HTMLDivElement>(null)
  const onActivatedRef = useRef(onActivated)
  onActivatedRef.current = onActivated
  const onOrderChangedRef = useRef(onOrderChanged)
  onOrderChangedRef.current = onOrderChanged

  useEffect(() => {
    setActiveOrder(initialOrder)
    if (initialOrder) {
      setActivatedReceipt(null)
      setOrderError(null)
      setManualCheckError(null)
    }
  }, [initialOrder])

  const completeActivation = useCallback(
    (order: BillingOrderItem, freshMeter?: TokenMeterSnapshot | null) => {
      if (freshMeter) {
        publishTokenMeterUpdate(freshMeter)
        onActivatedRef.current?.(freshMeter)
      }
      setActivatedReceipt({
        orderCode: order.orderCode,
        planCode: order.planCode,
        cycleMonths: order.cycleMonths,
        paidAmountVnd: order.paidAmountVnd > 0 ? order.paidAmountVnd : order.finalAmountVnd,
        surplusVnd: order.surplusVnd ?? 0,
        tokenMeter: freshMeter ?? null,
      })
      setActiveOrder(null)
      setManualCheckError(null)
      setOrderError(null)
    },
    [],
  )

  useEffect(() => {
    onOrderChangedRef.current?.(activeOrder)
  }, [activeOrder])

  // Fetch live itemized quotes for BOTH Pro & Premium in parallel (1-click checkout, zero card-selection friction)
  useEffect(() => {
    let cancelled = false
    setQuoteLoading(true)
    setOrderError(null)
    Promise.all([
      billingApi.previewCheckout({
        planCode: "PRO",
        cycleMonths,
        couponCode: appliedCoupon,
      }),
      billingApi.previewCheckout({
        planCode: "PREMIUM",
        cycleMonths,
        couponCode: appliedCoupon,
      }),
    ])
      .then(([proQuote, premiumQuote]) => {
        if (!cancelled) {
          setQuotes({ PRO: proQuote, PREMIUM: premiumQuote })
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setQuotes({ PRO: null, PREMIUM: null })
          setOrderError(err?.message || "Không thể kết nối dịch vụ báo giá lúc này.")
        }
      })
      .finally(() => {
        if (!cancelled) setQuoteLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [cycleMonths, appliedCoupon])

  const primaryQuote = quotes[recommendedTarget] ?? quotes.PREMIUM ?? quotes.PRO

  const handleApplyCoupon = () => {
    const clean = couponInput.trim().toUpperCase()
    setUnappliedCouponWarning(null)
    if (!clean) {
      setAppliedCoupon(null)
      return
    }
    setAppliedCoupon(clean)
    void billingApi.trackFunnel("COUPON_APPLIED", recommendedTarget)
  }

  const handleStartOrder = async (targetCode: "PRO" | "PREMIUM") => {
    const trimmedInput = couponInput.trim().toUpperCase()
    if (trimmedInput && trimmedInput !== (appliedCoupon ?? "")) {
      setCouponOpen(true)
      setUnappliedCouponWarning(
        `Bạn đã nhập mã "${trimmedInput}" nhưng chưa bấm Áp dụng. Hãy bấm Áp dụng hoặc xóa mã để tiếp tục.`,
      )
      return
    }
    const targetQuote = quotes[targetCode]
    if (appliedCoupon && targetQuote && !targetQuote.couponValid) {
      setCouponOpen(true)
      setUnappliedCouponWarning(
        targetQuote.couponRejectionMessage ||
          `Mã "${appliedCoupon}" không hợp lệ cho gói ${targetCode}. Hãy xóa hoặc đổi mã khác.`,
      )
      return
    }

    setUnappliedCouponWarning(null)
    setCreatingPlan(targetCode)
    setOrderError(null)
    setManualCheckError(null)
    setActivatedReceipt(null)
    try {
      const order = await billingApi.createOrder({
        planCode: targetCode,
        cycleMonths,
        couponCode: appliedCoupon && targetQuote?.couponValid ? appliedCoupon : null,
      })
      if (order.status === "PAID" || order.finalAmountVnd === 0) {
        completeActivation(order, order.tokenMeter ?? null)
      } else {
        setActiveOrder(order)
      }
    } catch (err: unknown) {
      const msg =
        (err as { message?: string })?.message || "Không thể khởi tạo mã VietQR lúc này."
      setOrderError(msg)
    } finally {
      setCreatingPlan(null)
    }
  }

  const activeOrderCode = activeOrder?.orderCode ?? null
  const activeOrderStatus = activeOrder?.status ?? null
  const activeOrderExpiresAt = activeOrder?.expiresAtIso ?? null

  const checkLiveOrderStatus = useCallback(
    async (orderCode: string, pullMode: "none" | "silent" | "manual") => {
      const isManual = pullMode === "manual"
      const activePull = pullMode !== "none"
      try {
        if (isManual) {
          setCheckingNow(true)
          setManualCheckError(null)
        }
        const res = await billingApi.getOrderStatus(orderCode, activePull)
        if (res.tokenMeter) {
          publishTokenMeterUpdate(res.tokenMeter)
        }
        if (
          res.order.status === "PAID" ||
          res.order.status === "PAID_LATE_REVIVED" ||
          res.order.status === "OVERPAID_FLAGGED"
        ) {
          completeActivation(res.order, res.tokenMeter ?? null)
          return
        }
        setActiveOrder(res.order)
        if (isManual && res.order.status === "PENDING") {
          setManualCheckError(
            "Chưa ghi nhận giao dịch về tài khoản ngân hàng. Nếu bạn vừa chuyển xong, vui lòng đợi 5–10 giây rồi bấm kiểm tra lại.",
          )
        }
      } catch (err: unknown) {
        if (isManual) {
          setManualCheckError(
            (err as { message?: string })?.message ||
              "Không thể kiểm tra trạng thái lúc này do lỗi kết nối. Vui lòng thử lại sau vài giây.",
          )
        }
      } finally {
        if (isManual) setCheckingNow(false)
      }
    },
    [completeActivation],
  )

  // Resilient 3-channel unlock (Socket.IO webhook + mobile wake-up + silent Active Pull polling)
  useEffect(() => {
    if (
      !activeOrderCode ||
      (activeOrderStatus !== "PENDING" && activeOrderStatus !== "UNDERPAID")
    ) {
      return
    }

    watchOrderViaSocket(activeOrderCode)

    const onSocketActivated = (e: Event) => {
      const detail = (
        e as CustomEvent<{ order?: BillingOrderItem; tokenMeter?: TokenMeterSnapshot }>
      ).detail
      if (detail?.order?.orderCode === activeOrderCode) {
        completeActivation(detail.order, detail.tokenMeter ?? null)
      }
    }

    const onSocketUpdated = (e: Event) => {
      const detail = (e as CustomEvent<{ order?: BillingOrderItem }>).detail
      if (detail?.order?.orderCode === activeOrderCode) {
        setActiveOrder(detail.order)
      }
    }

    let lastWakePull = 0
    const onWakeUp = () => {
      if (document.visibilityState === "visible") {
        const now = Date.now()
        if (now - lastWakePull < 2000) return
        lastWakePull = now
        void checkLiveOrderStatus(activeOrderCode, "silent")
      }
    }

    window.addEventListener("aiinvest:billing-order-activated", onSocketActivated)
    window.addEventListener("aiinvest:billing-order-updated", onSocketUpdated)
    document.addEventListener("visibilitychange", onWakeUp)
    window.addEventListener("focus", onWakeUp)

    const startedAt = Date.now()
    let pollTimer: ReturnType<typeof setTimeout> | null = null
    let disposed = false
    const schedulePoll = () => {
      if (disposed) return
      const elapsed = Date.now() - startedAt
      // Backend safely throttles Active Pull to 4.5s/order; 5s silent pull auto-unlocks even if webhook is delayed or offline
      const delay = elapsed < 120_000 ? 5_000 : elapsed < 300_000 ? 8_000 : 12_000
      pollTimer = setTimeout(async () => {
        if (disposed) return
        await checkLiveOrderStatus(activeOrderCode, "silent")
        schedulePoll()
      }, delay)
    }
    schedulePoll()

    const expiresMs = activeOrderExpiresAt
      ? new Date(activeOrderExpiresAt).getTime()
      : Date.now() + 900_000
    const tickCountdown = () => {
      setSecondsLeft(Math.max(0, Math.floor((expiresMs - Date.now()) / 1000)))
    }
    tickCountdown()
    const countdownTimer = setInterval(tickCountdown, 1000)

    return () => {
      disposed = true
      if (pollTimer) clearTimeout(pollTimer)
      clearInterval(countdownTimer)
      window.removeEventListener("aiinvest:billing-order-activated", onSocketActivated)
      window.removeEventListener("aiinvest:billing-order-updated", onSocketUpdated)
      document.removeEventListener("visibilitychange", onWakeUp)
      window.removeEventListener("focus", onWakeUp)
    }
  }, [activeOrderCode, activeOrderStatus, activeOrderExpiresAt, checkLiveOrderStatus, completeActivation])

  const copyText = async (field: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setCopiedField(field)
      setTimeout(() => setCopiedField((prev) => (prev === field ? null : prev)), 1800)
    } catch {
      // Clipboard unavailable
    }
  }

  const freePlan = useMemo(
    () => catalog.plans.find((p) => p.code.toUpperCase() === "FREE"),
    [catalog.plans],
  )
  const proPlan = useMemo(
    () => catalog.plans.find((p) => p.code.toUpperCase() === "PRO"),
    [catalog.plans],
  )
  const premiumPlan = useMemo(
    () => catalog.plans.find((p) => p.code.toUpperCase() === "PREMIUM"),
    [catalog.plans],
  )

  const freeWeekly = freePlan?.weeklyTokenQuota ?? 187_500
  const proWeekly = proPlan?.weeklyTokenQuota ?? 2_200_000
  const premiumWeekly = premiumPlan?.weeklyTokenQuota ?? 7_000_000

  const freeMonthlyLabel = formatMonthlyTokensVi(freeWeekly)
  const proMonthlyLabel = formatMonthlyTokensVi(proWeekly)
  const premiumMonthlyLabel = formatMonthlyTokensVi(premiumWeekly)
  const proVsFreeMult = formatMultiplierVi(proWeekly, freeWeekly)
  const premVsFreeMult = formatMultiplierVi(premiumWeekly, freeWeekly)
  const premVsProMult = formatMultiplierVi(premiumWeekly, proWeekly)

  const renderPlanColumn = (plan: BillingCatalogPlan) => {
    const code = plan.code.toUpperCase() as "FREE" | "PRO" | "PREMIUM"
    const isFree = code === "FREE"
    const isPro = code === "PRO"
    const isPremium = code === "PREMIUM"
    const isCurrent = currentPlanCode === code
    const isRecommended = !isFree && recommendedTarget === code
    const cycleDiscPct = isFree
      ? 0
      : (plan.cycleDiscounts[String(cycleMonths) as "1" | "3" | "12"] ?? 0)
    const displayMonthly = isFree
      ? 0
      : Math.round(plan.effectiveMonthlyVnd * (1 - cycleDiscPct / 100))

    const cardQuote = isFree ? null : quotes[code]
    const totalSavedVnd = cardQuote
      ? cardQuote.prorationCreditVnd +
        cardQuote.campaignDiscountVnd +
        cardQuote.cycleDiscountVnd +
        (cardQuote.couponValid ? cardQuote.couponDiscountVnd : 0)
      : 0

    // Quiet single typographic eyebrow (NO boxed badges, NO decorative dots)
    const eyebrowText = isCurrent
      ? "Gói hiện tại"
      : isPro
        ? plan.badgeLabel || "Phổ biến nhất"
        : isPremium
          ? "Chuyên sâu"
          : null

    // Concise 1-line proration/savings note right above CTA (ZERO nested boxes!)
    const checkoutNote = isFree
      ? "Miễn phí mãi mãi, không cần thẻ"
      : quoteLoading && !cardQuote
        ? "Đang tính thực thanh toán…"
        : cardQuote && cardQuote.prorationCreditVnd > 0
          ? `Đã trừ ${formatVnd(cardQuote.prorationCreditVnd)} giá trị gói hiện tại`
          : cardQuote && cardQuote.couponValid && cardQuote.couponDiscountVnd > 0
            ? `Đã áp mã ${appliedCoupon} (−${formatVnd(cardQuote.couponDiscountVnd)})`
            : cardQuote && cycleMonths > 1 && totalSavedVnd > 0
              ? `Tổng ${cycleMonths} tháng: ${formatVnd(cardQuote.finalAmountVnd)} (tiết kiệm ${formatVnd(totalSavedVnd)})`
              : "Thanh toán VietQR một lần"

    // Crisp 1-click action label
    const ctaLabel = isFree
      ? isCurrent
        ? "Đang sử dụng"
        : "Gói cơ bản"
      : isCurrent
        ? cardQuote && cycleMonths > 1
          ? `Gia hạn ${plan.displayName} · ${formatVnd(cardQuote.finalAmountVnd)}`
          : `Gia hạn ${plan.displayName}`
        : cardQuote && (cardQuote.prorationCreditVnd > 0 || cardQuote.couponDiscountVnd > 0 || cycleMonths > 1)
          ? `Nâng cấp ${plan.displayName} · ${formatVnd(cardQuote.finalAmountVnd)}`
          : `Nâng cấp ${plan.displayName}`

    // Asymmetric feature lists with ZERO repetition of the quota line above
    const features: string[] = isFree
      ? [
          `Hạn mức ${freeMonthlyLabel} tokens cấp trọn theo tháng, không ngắt quãng`,
          "Tra cứu tổng quan doanh nghiệp & định giá nhanh",
          "Phù hợp trải nghiệm phân tích 5–10 câu hỏi sâu mỗi tháng",
        ]
      : isPro
        ? [
            "Soi sâu BCTC 4 quý, chuỗi giá trị & lợi thế cạnh tranh (MOAT)",
            "Phân tích liền mạch cả danh mục không đứt mạch giữa phiên",
            "Mở khóa toàn bộ hạn mức tuần mới tức thì ngay khi kích hoạt",
            "Lưu trữ và đối chiếu lịch sử luận điểm nghiên cứu dài hạn",
            "Huy hiệu Pro định danh trên Hồ sơ & Cộng đồng",
          ]
        : [
            "Suy luận đa tầng toàn danh mục & so sánh định giá liên ngành",
            "Đọc trọn vẹn hồ sơ vĩ mô, BCTC & kịch bản định giá nhiều quý",
            `Dư địa phân tích gấp ${premVsProMult} Pro cho cường độ làm việc mỗi ngày`,
            "Mở khóa toàn bộ hạn mức tuần mới tức thì ngay khi nâng cấp",
            "Ưu tiên xử lý ổn định suốt khung giờ cao điểm phiên HOSE",
            "Huy hiệu Premium vàng đồng độc quyền trên Hồ sơ & Cộng đồng",
          ]

    return (
      <article
        key={plan.code}
        className={`flex flex-col rounded-[14px] border p-6 sm:p-7 transition-colors ${
          isPremium
            ? "border-line-strong border-t-2 border-t-gold bg-surface"
            : isRecommended
              ? "border-line-strong border-t-2 border-t-teal bg-surface"
              : isFree
                ? "border-line bg-surface/65"
                : "border-line bg-surface"
        }`}
      >
        {/* Row 1: Tier Name + Quiet Typographic Eyebrow */}
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-[18px] font-semibold tracking-[-0.02em] text-ink">
            {plan.displayName}
          </h3>
          {eyebrowText && (
            <span
              className={`text-[11px] font-semibold tracking-[0.04em] uppercase ${
                isCurrent
                  ? "text-muted"
                  : isPremium
                    ? "text-gold"
                    : "text-teal"
              }`}
            >
              {eyebrowText}
            </span>
          )}
        </div>

        {/* Row 2: Concise Positioning */}
        <p className="mt-2 min-h-[38px] text-[13px] leading-[1.5] text-secondary">
          {isFree
            ? "Trải nghiệm giới hạn cho nhà đầu tư mới tìm hiểu nền tảng."
            : isPro
              ? "Tối ưu cho nhà đầu tư chủ động theo sát doanh nghiệp mỗi ngày."
              : "Năng lực nghiên cứu cường độ cao cho chuyên viên & nhà đầu tư chuyên sâu."}
        </p>

        {/* Row 3: Price Anchor Line (original price crossed out + launch promo) & Clean Sans Price */}
        <div className="mt-5">
          <div className="min-h-[18px] flex items-center gap-2 text-[12px] leading-none tnum">
            {!isFree &&
            (plan.campaignActive || cycleDiscPct > 0) &&
            plan.listPriceVnd > displayMonthly ? (
              <>
                <span className="text-muted line-through">
                  {formatVnd(plan.listPriceVnd)}
                </span>
                {plan.campaignActive && plan.campaignLabel ? (
                  <span className="font-semibold text-gain">
                    {plan.campaignLabel}
                  </span>
                ) : cycleDiscPct > 0 ? (
                  <span className="font-semibold text-gain">
                    Tiết kiệm {cycleDiscPct}%
                  </span>
                ) : null}
              </>
            ) : (
              <span className="text-muted">
                {isFree ? "Không cần thẻ thanh toán" : "Giá niêm yết tiêu chuẩn"}
              </span>
            )}
          </div>

          <div className="mt-1.5 flex items-baseline gap-1.5 flex-wrap">
            <span className="text-[32px] font-semibold tracking-[-0.035em] leading-none text-ink tnum">
              {isFree ? "0 ₫" : formatVnd(displayMonthly)}
            </span>
            <span className="text-[13px] text-muted">
              {isFree ? "/ vĩnh viễn" : "/ tháng"}
            </span>
          </div>
        </div>

        {/* Row 4: Fixed 2-line Quota & Multiplier Stack (locks all 3 CTA buttons onto exact horizontal baseline) */}
        <div className="mt-3 space-y-0.5 text-[13px] leading-[1.4] tnum">
          <div className="font-semibold text-ink">
            ~{isFree ? freeMonthlyLabel : isPro ? proMonthlyLabel : premiumMonthlyLabel} tokens / tháng
          </div>
          <div
            className={`text-[12px] font-medium ${
              isPremium ? "text-gold" : isPro ? "text-teal" : "text-muted"
            }`}
          >
            {isFree
              ? "Giới hạn trải nghiệm cơ bản"
              : isPro
                ? `Gấp ${proVsFreeMult} gói Free`
                : `Gấp ${premVsFreeMult} Free · ${premVsProMult} Pro`}
          </div>
        </div>

        {/* Row 5: Quiet Single-Line Checkout / Proration Caption (zero nested box!) */}
        <p
          className={`mt-4 min-h-[18px] truncate text-[12px] leading-snug tnum ${
            cardQuote && (cardQuote.prorationCreditVnd > 0 || cardQuote.couponDiscountVnd > 0)
              ? "font-medium text-gain"
              : "text-muted"
          }`}
          title={checkoutNote}
        >
          {checkoutNote}
        </p>

        {/* Row 6: Primary CTA ABOVE the feature list (Claude × Linear × Stripe baseline alignment) */}
        <div className="mt-3">
          <button
            type="button"
            disabled={isFree || creatingPlan !== null}
            onClick={() => {
              if (!isFree) void handleStartOrder(code)
            }}
            className={`min-h-[44px] w-full rounded-[9px] px-4 py-2.5 text-[13px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mineral tnum ${
              isFree
                ? "cursor-default border border-line bg-paper/60 text-muted"
                : isRecommended
                  ? "btn-primary-tone cursor-pointer"
                  : "cursor-pointer border border-line-strong bg-paper text-ink hover:bg-soft"
            }`}
          >
            {creatingPlan === code ? (
              <span className="inline-flex items-center justify-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin" />
                Đang tạo mã VietQR…
              </span>
            ) : (
              ctaLabel
            )}
          </button>
        </div>

        {/* Hairline Divider + Asymmetric Feature List */}
        <div className="my-6 border-t border-line" />

        <ul className="space-y-3 text-[13px] leading-[1.5] text-ink-2">
          {features.map((text, idx) => (
            <li key={idx} className="flex items-start gap-2.5">
              <Check
                className={`mt-1 h-3.5 w-3.5 shrink-0 ${
                  isPremium ? "text-gold" : isPro ? "text-teal" : "text-muted"
                }`}
              />
              <span>{text}</span>
            </li>
          ))}
        </ul>
      </article>
    )
  }

  return (
    <div className="space-y-5">
      {reasonBanner && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-warning/35 bg-surface px-4 py-3 text-[12.5px] text-ink"
        >
          <span className="font-medium">{reasonBanner}</span>
          <span className="text-[12px] text-secondary">
            Câu hỏi bạn đang soạn vẫn được giữ nguyên.
          </span>
        </div>
      )}

      {orderError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[10px] border border-loss/35 bg-surface px-4 py-3 text-[12.5px] text-loss"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{orderError}</span>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════
          STATE C — PAYMENT SUCCESS & INSTANT ACTIVATION RECEIPT
         ══════════════════════════════════════════════════════════════════ */}
      {activatedReceipt ? (
        (() => {
          const matchedPlan = catalog.plans.find(
            (p) => p.code.toUpperCase() === activatedReceipt.planCode.toUpperCase(),
          )
          const planDisplay =
            matchedPlan?.displayName ??
            (activatedReceipt.planCode.toUpperCase() === "PREMIUM" ? "Premium" : "Pro")
          const weeklyQuota =
            activatedReceipt.tokenMeter?.weeklyQuotaTokens ??
            matchedPlan?.weeklyTokenQuota ??
            (activatedReceipt.planCode.toUpperCase() === "PREMIUM" ? 7_000_000 : 2_200_000)

          return (
            <div
              role="status"
              aria-live="polite"
              className="rounded-[14px] border border-line-strong bg-surface p-6 sm:p-8 text-ink"
            >
              <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between border-b border-line pb-5">
                <div className="flex items-start gap-3.5">
                  <div className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-gain/30 bg-gain/12 text-gain">
                    <CheckCircle2 className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-gain">
                        Thanh toán đã xác nhận
                      </span>
                      <PlanIdentityBadge planCode={activatedReceipt.planCode} size="xs" />
                    </div>
                    <h3 className="mt-1 text-[21px] sm:text-[23px] font-semibold tracking-[-0.025em] text-ink">
                      Đã kích hoạt thành công AIInvest {planDisplay}
                    </h3>
                    <p className="mt-1 text-[13px] text-secondary">
                      Toàn bộ hạn mức nghiên cứu AI mới và quyền lợi gói {planDisplay} đã sẵn sàng sử dụng ngay bây giờ.
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-line rounded-[10px] border border-line bg-paper/55">
                <div className="p-3.5">
                  <div className="text-[11px] text-muted">Gói dịch vụ</div>
                  <div className="mt-1 text-[14.5px] font-semibold text-ink">
                    {planDisplay} · {activatedReceipt.cycleMonths} tháng
                  </div>
                </div>
                <div className="p-3.5">
                  <div className="text-[11px] text-muted">Mã biên lai</div>
                  <div className="mt-1 font-mono text-[14px] font-semibold text-ink">
                    {activatedReceipt.orderCode}
                  </div>
                </div>
                <div className="p-3.5">
                  <div className="text-[11px] text-muted">Số tiền đã nhận</div>
                  <div className="mt-1 text-[14.5px] font-semibold text-gain tnum">
                    {formatVnd(activatedReceipt.paidAmountVnd)}
                  </div>
                </div>
                <div className="p-3.5">
                  <div className="text-[11px] text-muted">Hạn mức mới</div>
                  <div className="mt-1 text-[14.5px] font-semibold text-ink tnum">
                    ~{formatMonthlyTokensVi(weeklyQuota)}
                    <span className="ml-1 text-[11.5px] font-normal text-secondary">tokens/tháng</span>
                  </div>
                </div>
              </div>

              {activatedReceipt.surplusVnd > 0 && (
                <div className="mt-4 flex items-start gap-2.5 rounded-[10px] border border-warning/35 bg-warning/10 px-4 py-3 text-[12.5px] text-ink">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                  <span>
                    Hệ thống ghi nhận khoản chuyển thừa{" "}
                    <strong className="tnum">{formatVnd(activatedReceipt.surplusVnd)}</strong>. Bạn có thể quy đổi thêm ngày sử dụng hoặc yêu cầu hoàn tiền ngay tại trang Gói cước.
                  </span>
                </div>
              )}

              <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
                <span className="inline-flex items-center gap-1.5 text-[12px] text-muted">
                  <ShieldCheck className="h-3.5 w-3.5 text-gain" />
                  <span>Không tự động gia hạn · Biên lai đã lưu trong Lịch sử giao dịch</span>
                </span>

                <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={() => {
                      setActivatedReceipt(null)
                      if (mode === "modal") {
                        onClose?.()
                        router.push("/billing")
                      }
                    }}
                    className="inline-flex min-h-[42px] flex-1 sm:flex-none items-center justify-center rounded-[9px] border border-line-strong bg-paper px-4 text-[13px] font-medium text-ink-2 transition-colors hover:bg-soft hover:text-ink cursor-pointer"
                  >
                    {mode === "modal" ? "Xem gói cước & biên lai" : "Về tổng quan gói cước"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActivatedReceipt(null)
                      if (mode === "modal") {
                        onClose?.()
                      }
                      router.push("/research-chat")
                    }}
                    className="btn-primary-tone inline-flex min-h-[42px] flex-1 sm:flex-none items-center justify-center gap-2 rounded-[9px] px-5 text-[13px] font-semibold cursor-pointer"
                  >
                    <span>Bắt đầu phân tích AI ngay</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          )
        })()
      ) : activeOrder ? (
        <div className="rounded-[14px] border border-line-strong bg-surface p-5 sm:p-6 text-ink">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-[12px] text-secondary">
                <span className="font-semibold text-ink">
                  Gói {activeOrder.planCode} · {activeOrder.cycleMonths} tháng
                </span>
                <span className="text-line-strong">·</span>
                <span className="inline-flex items-center gap-1 text-muted">
                  <ShieldCheck className="h-3.5 w-3.5 text-gain" />
                  Thanh toán một lần · Không gia hạn tự động
                </span>
              </div>
              <div className="flex flex-wrap items-baseline gap-2.5">
                <span className="text-[28px] font-semibold tracking-[-0.03em] text-ink tnum">
                  {formatVnd(
                    activeOrder.isDeltaQr
                      ? activeOrder.remainingDeltaVnd
                      : activeOrder.finalAmountVnd,
                  )}
                </span>
                <span className="text-[12.5px] text-secondary">
                  Quét VietQR bằng ứng dụng Ngân hàng bất kỳ
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setActiveOrder(null)
                setManualCheckError(null)
              }}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[8px] border border-line bg-paper px-3 py-1.5 text-[12px] font-medium text-ink-2 transition-colors hover:border-line-strong hover:text-ink"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Đổi gói / Mã giảm giá</span>
            </button>
          </div>

          {activeOrder.status === "UNDERPAID" && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2.5 rounded-[10px] border border-warning/40 bg-warning/10 px-4 py-3 text-[12.5px] text-ink"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <div>
                <p className="font-semibold tnum">
                  Đã nhận {formatVnd(activeOrder.paidAmountVnd)} — còn thiếu{" "}
                  {formatVnd(activeOrder.remainingDeltaVnd)}
                </p>
                <p className="mt-0.5 text-secondary">
                  Mã VietQR bên dưới đã tự động điền đúng số tiền còn thiếu với cùng nội dung chuyển khoản.
                </p>
              </div>
            </div>
          )}

          <div className="mt-5 grid grid-cols-1 gap-6 md:grid-cols-[240px_1fr]">
            <div className="flex flex-col items-center gap-3">
              <div ref={qrContainerRef} className="rounded-[12px] bg-white p-2 border border-line">
                <VietQrSvg
                  payload={activeOrder.emvcoQrPayload}
                  size={208}
                  ariaLabel={`Mã VietQR thanh toán đơn ${activeOrder.orderCode}`}
                />
              </div>

              <button
                type="button"
                onClick={() => {
                  const svg = qrContainerRef.current?.querySelector("svg") ?? null
                  void downloadQrAsPng(svg, `AIInvest-VietQR-${activeOrder.orderCode}.png`)
                }}
                className="btn-primary-tone sm:hidden inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[9px] px-4 text-[13px] font-semibold"
              >
                <Download className="h-4 w-4" />
                <span>Lưu ảnh QR để mở app Ngân hàng</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const svg = qrContainerRef.current?.querySelector("svg") ?? null
                  void downloadQrAsPng(svg, `AIInvest-VietQR-${activeOrder.orderCode}.png`)
                }}
                className="hidden sm:inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-[8px] border border-line bg-paper px-3 text-[12px] font-medium text-ink-2 transition-colors hover:border-line-strong hover:text-ink"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Lưu ảnh QR về máy</span>
              </button>
            </div>

            <div className="flex flex-col justify-between gap-4">
              <div className="divide-y divide-line rounded-[10px] border border-line bg-paper/55 px-4">
                <div className="flex items-center justify-between gap-3 py-3.5">
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-muted">
                      Nội dung chuyển khoản (Bắt buộc)
                    </div>
                    <div className="mt-0.5 font-mono text-[16.5px] font-bold tracking-[0.04em] text-ink">
                      {activeOrder.orderCode}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyText("code", activeOrder.orderCode)}
                    className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-[8px] border border-line bg-surface px-3 text-[12px] font-medium text-ink transition-colors hover:border-line-strong"
                  >
                    {copiedField === "code" ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-gain" />
                        <span>Đã chép</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 text-secondary" />
                        <span>Sao chép</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-3 py-3.5">
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-muted">
                      Số tiền cần chuyển chính xác
                    </div>
                    <div className="mt-0.5 text-[16px] font-semibold text-gain tnum">
                      {formatVnd(
                        activeOrder.isDeltaQr
                          ? activeOrder.remainingDeltaVnd
                          : activeOrder.finalAmountVnd,
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void copyText(
                        "amount",
                        String(
                          activeOrder.isDeltaQr
                            ? activeOrder.remainingDeltaVnd
                            : activeOrder.finalAmountVnd,
                        ),
                      )
                    }
                    className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-[8px] border border-line bg-surface px-3 text-[12px] font-medium text-ink transition-colors hover:border-line-strong"
                  >
                    {copiedField === "amount" ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-gain" />
                        <span>Đã chép</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 text-secondary" />
                        <span>Sao chép</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-3 py-3.5">
                  <div className="min-w-0">
                    <div className="text-[11px] font-medium text-muted">
                      Ngân hàng thụ hưởng · {activeOrder.bankName}
                    </div>
                    <div className="mt-0.5 font-mono text-[14.5px] font-semibold text-ink tnum">
                      {activeOrder.bankAccountNumber}
                    </div>
                    <div className="text-[11.5px] text-secondary">
                      {activeOrder.bankAccountName}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyText("account", activeOrder.bankAccountNumber)}
                    className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-[8px] border border-line bg-surface px-3 text-[12px] font-medium text-ink transition-colors hover:border-line-strong"
                  >
                    {copiedField === "account" ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-gain" />
                        <span>Đã chép</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 text-secondary" />
                        <span>Chép STK</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <span className="sr-only" aria-live="polite">
                {copiedField ? "Đã sao chép thông tin chuyển khoản vào bộ nhớ tạm" : ""}
              </span>

              {manualCheckError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-[9px] border border-warning/35 bg-warning/10 px-3.5 py-2.5 text-[12px] text-ink"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
                  <span>{manualCheckError}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                <div
                  aria-live="polite"
                  className="flex items-center gap-2 text-[12.5px] text-secondary"
                >
                  {secondsLeft > 0 ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-mineral" />
                      <span>
                        Đang chờ xác nhận tự động{" "}
                        <span className="font-mono font-semibold text-ink tnum">
                          ({formatCountdown(secondsLeft)})
                        </span>
                      </span>
                    </>
                  ) : (
                    <>
                      <Clock className="h-3.5 w-3.5 text-warning" />
                      <span className="text-warning font-medium">
                        Mã QR đã hết hạn — hãy tạo đơn mới nếu chưa chuyển.
                      </span>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  disabled={checkingNow}
                  onClick={() => void checkLiveOrderStatus(activeOrder.orderCode, "manual")}
                  className="btn-primary-tone inline-flex min-h-[44px] w-full sm:w-auto items-center justify-center gap-2 rounded-[9px] px-4 py-2 text-[13px] font-semibold"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${checkingNow ? "animate-spin" : ""}`} />
                  <span>Tôi đã chuyển khoản — Kiểm tra ngay</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* ══════════════════════════════════════════════════════════════════
           STATE B — FRAMELESS EDITORIAL PRICING GRID (CLAUDE × LINEAR)
           Zero outer container, zero nested boxes, clean sans numerals
           ══════════════════════════════════════════════════════════════════ */
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Minimalist Segmented Billing Cycle Control */}
            <div
              role="radiogroup"
              aria-label="Chu kỳ thanh toán"
              className="inline-flex max-w-full items-center gap-1 rounded-[9px] border border-line bg-soft p-1"
            >
              {([1, 3, 12] as const).map((m) => {
                const active = cycleMonths === m
                const savePct = m === 3 ? 10 : m === 12 ? 20 : 0
                return (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setCycleMonths(m)}
                    className={`inline-flex min-h-[34px] items-center gap-1 whitespace-nowrap rounded-[6px] px-3 sm:px-3.5 py-1 text-[12.5px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mineral ${
                      active
                        ? "bg-surface text-ink font-semibold shadow-xs border border-line/70"
                        : "text-secondary hover:text-ink"
                    }`}
                  >
                    <span>{m} tháng</span>
                    {savePct > 0 && (
                      <span className="text-[11px] font-semibold text-gain tnum">−{savePct}%</span>
                    )}
                  </button>
                )
              })}
            </div>

            {/* Quiet Progressive Coupon Control */}
            <div className="flex items-center gap-2">
              {appliedCoupon && primaryQuote?.couponValid ? (
                <div
                  className="inline-flex items-center gap-1.5 rounded-[8px] border border-gain/35 bg-surface px-2.5 py-1.5 text-[12px] text-gain font-medium"
                  aria-live="polite"
                >
                  <Tag className="h-3.5 w-3.5" />
                  <span className="font-mono font-semibold">{appliedCoupon}</span>
                  <span className="tnum">(−{formatVnd(primaryQuote.couponDiscountVnd)})</span>
                  <button
                    type="button"
                    onClick={() => {
                      setAppliedCoupon(null)
                      setCouponInput("")
                      setUnappliedCouponWarning(null)
                    }}
                    className="ml-0.5 rounded p-0.5 text-secondary hover:text-ink"
                    aria-label="Gỡ mã ưu đãi"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : !couponOpen ? (
                <button
                  type="button"
                  onClick={() => setCouponOpen(true)}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[8px] px-2.5 text-[12.5px] font-medium text-secondary transition-colors hover:bg-soft hover:text-ink"
                >
                  <Tag className="h-3.5 w-3.5" />
                  <span>Có mã ưu đãi?</span>
                </button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={couponInput}
                    onChange={(e) => {
                      setCouponInput(e.target.value.toUpperCase())
                      setUnappliedCouponWarning(null)
                    }}
                    onKeyDown={(e) => {
                      if (
                        e.key === "Enter" &&
                        !e.nativeEvent.isComposing &&
                        e.keyCode !== 229
                      ) {
                        e.preventDefault()
                        handleApplyCoupon()
                      }
                    }}
                    aria-label="Nhập mã ưu đãi"
                    placeholder="Nhập mã ưu đãi"
                    className="h-9 w-[152px] sm:w-[172px] rounded-[8px] border border-line-strong bg-surface px-2.5 font-mono text-[12px] text-ink placeholder:font-sans placeholder:text-muted focus:border-mineral focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleApplyCoupon}
                    className="h-9 rounded-[8px] border border-line-strong bg-surface px-3 text-[12px] font-semibold text-ink hover:bg-soft"
                  >
                    Áp dụng
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCouponOpen(false)
                      setCouponInput("")
                      setAppliedCoupon(null)
                      setUnappliedCouponWarning(null)
                    }}
                    aria-label="Đóng ô nhập mã ưu đãi"
                    className="grid h-9 w-8 place-items-center rounded-[8px] text-secondary hover:text-ink"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {(unappliedCouponWarning ||
            (appliedCoupon &&
              primaryQuote &&
              !primaryQuote.couponValid &&
              primaryQuote.couponRejectionMessage)) && (
            <div
              role="alert"
              aria-live="polite"
              className="flex items-center gap-2 rounded-[9px] border border-warning/40 bg-surface px-3.5 py-2.5 text-[12px] text-ink"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning" />
              <span>{unappliedCouponWarning || primaryQuote?.couponRejectionMessage}</span>
            </div>
          )}

          {/* Frameless 3-Column Pricing Grid directly on canvas */}
          <div className={`grid grid-cols-1 gap-5 md:grid-cols-3 ${mode === "inline" ? "pt-1" : ""}`}>
            {freePlan && renderPlanColumn(freePlan)}
            {proPlan && renderPlanColumn(proPlan)}
            {premiumPlan && renderPlanColumn(premiumPlan)}
          </div>
        </>
      )}
    </div>
  )
}

export function UpgradeCheckoutModal({
  open,
  catalog,
  initialPlanCode,
  initialOrder = null,
  reasonBanner,
  onClose,
  onActivated,
}: {
  open: boolean
  catalog: BillingCatalogResponse | null
  initialPlanCode?: "PRO" | "PREMIUM"
  initialOrder?: BillingOrderItem | null
  reasonBanner?: string | null
  onClose: () => void
  onActivated?: (meter: TokenMeterSnapshot) => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [liveCatalog, setLiveCatalog] = useState<BillingCatalogResponse | null>(catalog)
  const [pendingOrderActive, setPendingOrderActive] = useState(false)
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false)

  useEffect(() => {
    if (catalog) setLiveCatalog(catalog)
  }, [catalog])

  useEffect(() => {
    if (!open) {
      setPendingOrderActive(false)
      setConfirmCloseOpen(false)
      return
    }
    void billingApi.trackFunnel("MODAL_OPENED", initialPlanCode ?? "PRO")
    if (!liveCatalog) {
      void billingApi.getCatalog().then(setLiveCatalog).catch(() => {})
    }
  }, [open, initialPlanCode, liveCatalog])

  const requestSafeClose = useCallback(() => {
    if (pendingOrderActive) {
      setConfirmCloseOpen(true)
      return
    }
    onClose()
  }, [pendingOrderActive, onClose])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open) {
      if (!dialog.open) dialog.showModal()
    } else if (dialog.open) {
      dialog.close()
    }
  }, [open])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || !open) return

    const onCancel = (e: Event) => {
      e.preventDefault()
      requestSafeClose()
    }

    const supportsClosedBy = "closedBy" in HTMLDialogElement.prototype
    let pointerDownOnBackdrop = false
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return
      const rect = dialog.getBoundingClientRect()
      pointerDownOnBackdrop =
        e.target === dialog &&
        (e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom)
    }
    const onPointerUp = (e: PointerEvent) => {
      if (e.button !== 0) return
      if (pointerDownOnBackdrop && e.target === dialog) {
        requestSafeClose()
      }
      pointerDownOnBackdrop = false
    }

    dialog.addEventListener("cancel", onCancel)
    if (!supportsClosedBy || pendingOrderActive) {
      dialog.addEventListener("pointerdown", onPointerDown)
      dialog.addEventListener("pointerup", onPointerUp)
    }
    return () => {
      dialog.removeEventListener("cancel", onCancel)
      dialog.removeEventListener("pointerdown", onPointerDown)
      dialog.removeEventListener("pointerup", onPointerUp)
    }
  }, [open, pendingOrderActive, requestSafeClose])

  const activeCatalog = liveCatalog ?? catalog
  const currentPlanCode = (activeCatalog?.tokenMeter?.planCode ?? "FREE").toUpperCase()
  const modalHeading =
    currentPlanCode === "PRO"
      ? "Nâng cấp lên AIInvest Premium"
      : currentPlanCode === "PREMIUM"
        ? "Gia hạn gói AIInvest Premium"
        : "Chọn gói nghiên cứu AIInvest"

  return (
    <dialog
      ref={dialogRef}
      {...(pendingOrderActive ? { closedby: "none" } : { closedby: "any" })}
      aria-labelledby="upgrade-checkout-modal-title"
      onClose={() => {
        if (open) onClose()
      }}
      className="fixed inset-0 m-auto max-h-[92dvh] w-[min(1000px,calc(100vw-20px))] max-w-none overflow-y-auto overscroll-contain rounded-[16px] border border-line-strong bg-paper p-0 text-ink shadow-[0_24px_64px_rgba(15,23,42,0.28)] backdrop:bg-[#080C12]/68 backdrop:backdrop-blur-[2px]"
    >
      {open && (
        <div className="bg-paper">
          {/* Clean Sticky Editorial Header */}
          <div className="sticky top-0 z-20 flex items-center justify-between gap-4 border-b border-line bg-surface px-5 sm:px-6 py-4">
            <div className="min-w-0">
              <h2
                id="upgrade-checkout-modal-title"
                className="truncate text-[17.5px] font-semibold tracking-[-0.02em] text-ink"
              >
                {modalHeading}
              </h2>
              <p className="mt-0.5 text-[12.5px] text-secondary">
                Thanh toán VietQR một lần · Kích hoạt tức thì · Không tự động gia hạn
              </p>
            </div>

            <button
              type="button"
              onClick={requestSafeClose}
              aria-label="Đóng cửa sổ nâng cấp"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] border border-line bg-paper text-secondary transition-colors hover:border-line-strong hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mineral"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {confirmCloseOpen && (
            <div
              role="alertdialog"
              aria-label="Xác nhận đóng cửa sổ thanh toán"
              className="mx-5 sm:mx-6 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-warning/45 bg-surface px-4 py-3 text-[12.5px] text-ink"
            >
              <span className="font-medium">
                Đơn VietQR đang chờ xác nhận. Nếu bạn đã chuyển khoản, hệ thống vẫn tự kích hoạt và bạn có thể mở lại QR ở trang Gói cước.
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmCloseOpen(false)}
                  className="btn-primary-tone h-8 rounded-[8px] px-3 text-[12px] font-semibold"
                >
                  Tiếp tục xem QR
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmCloseOpen(false)
                    setPendingOrderActive(false)
                    onClose()
                  }}
                  className="h-8 rounded-[8px] border border-line bg-paper px-3 text-[12px] font-medium text-ink-2 hover:text-ink"
                >
                  Đóng tạm
                </button>
              </div>
            </div>
          )}

          <div className="p-5 sm:p-6">
            {activeCatalog ? (
              <PricingAndCheckoutPanel
                catalog={activeCatalog}
                initialPlanCode={initialPlanCode}
                initialOrder={initialOrder}
                reasonBanner={reasonBanner}
                mode="modal"
                onClose={onClose}
                onOrderChanged={(ord) =>
                  setPendingOrderActive(
                    Boolean(ord && (ord.status === "PENDING" || ord.status === "UNDERPAID")),
                  )
                }
                onActivated={(meter) => {
                  setPendingOrderActive(false)
                  void billingApi.getCatalog(true).then(setLiveCatalog).catch(() => {})
                  onActivated?.(meter)
                }}
              />
            ) : (
              <div className="flex items-center justify-center gap-2 py-16 text-[13px] text-secondary">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Đang tải bảng giá AIInvest…</span>
              </div>
            )}
          </div>
        </div>
      )}
    </dialog>
  )
}
