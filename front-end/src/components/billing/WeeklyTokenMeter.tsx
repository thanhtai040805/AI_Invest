"use client"

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Link } from "@/lib/router"
import type {
  BillingCatalogPlan,
  TokenMeterSnapshot,
} from "@/lib/api/billing"
import { AtmosphericUpgradeCTA } from "./AtmosphericUpgradeCTA"
import {
  PlanIdentityBadge,
  formatCompactTokensVi,
  formatMonthlyTokensVi,
  formatResetCountdownVi,
} from "./PlanIdentityBadge"

interface WeeklyTokenMeterProps {
  meter: TokenMeterSnapshot
  freePlan?: BillingCatalogPlan | null
  proPlan?: BillingCatalogPlan | null
  premiumPlan?: BillingCatalogPlan | null
  onRequestUpgrade: (targetPlan: "PRO" | "PREMIUM") => void
}

export function WeeklyTokenMeter({
  meter,
  freePlan,
  proPlan,
  premiumPlan,
  onRequestUpgrade,
}: WeeklyTokenMeterProps) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const popoverId = useId()
  const [coords, setCoords] = useState<{
    top?: number
    bottom?: number
    left: number
    placement: "above" | "below"
  } | null>(null)

  const updateCoords = () => {
    const el = triggerRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const popoverWidth = Math.min(340, window.innerWidth - 24)
    const spaceBelow = window.innerHeight - rect.bottom
    const spaceAbove = rect.top
    // Prefer opening BELOW when plenty of room below (e.g. centered empty chat so it never covers the hero headline),
    // otherwise open ABOVE (e.g. bottom-docked active conversation composer).
    const openBelow = spaceBelow >= 280 || spaceAbove < 300
    const left = Math.max(
      12,
      Math.min(rect.right - popoverWidth, window.innerWidth - popoverWidth - 12),
    )
    if (openBelow) {
      setCoords({
        top: Math.min(rect.bottom + 10, window.innerHeight - 24),
        left,
        placement: "below",
      })
    } else {
      setCoords({
        bottom: Math.max(12, window.innerHeight - rect.top + 10),
        left,
        placement: "above",
      })
    }
  }

  useLayoutEffect(() => {
    if (!open) return
    updateCoords()
    const onResize = () => updateCoords()
    window.addEventListener("resize", onResize)
    window.addEventListener("scroll", onResize, true)
    return () => {
      window.removeEventListener("resize", onResize)
      window.removeEventListener("scroll", onResize, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    // Move focus into portaled dialog so keyboard Tab reaches Upgrade CTA & Billing link cleanly
    const raf = requestAnimationFrame(() => {
      popoverRef.current?.focus({ preventScroll: true })
    })
    const onDocDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener("mousedown", onDocDown)
    document.addEventListener("keydown", onKey)
    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener("mousedown", onDocDown)
      document.removeEventListener("keydown", onKey)
    }
  }, [open])

  const usedPct = Math.max(0, Math.min(100, meter.usedPct))
  const remainingPct = Math.max(0, Math.min(100, meter.remainingPct))
  const isAtCap = usedPct >= 100
  const isWarning = usedPct >= 80 && !isAtCap
  const isPremium = meter.planCode.toUpperCase() === "PREMIUM"
  const isMonthly =
    meter.resetPeriod === "MONTHLY" ||
    (!meter.resetPeriod && meter.planCode.toUpperCase() === "FREE")
  const periodLabel = isMonthly ? "tháng" : "tuần"
  const monthlyScaleLabel =
    typeof meter.monthlyEquivalentQuotaTokens === "number" &&
    meter.monthlyEquivalentQuotaTokens > 0
      ? formatCompactTokensVi(meter.monthlyEquivalentQuotaTokens)
      : isMonthly
        ? formatCompactTokensVi(meter.weeklyQuotaTokens)
        : formatMonthlyTokensVi(meter.weeklyQuotaTokens)
  const nextTargetPlan: "PRO" | "PREMIUM" =
    meter.planCode.toUpperCase() === "PRO" ? "PREMIUM" : "PRO"
  const nextPlan = nextTargetPlan === "PREMIUM" ? premiumPlan : proPlan

  const radius = 7
  const circumference = 2 * Math.PI * radius
  const dashOffset = circumference * (1 - usedPct / 100)

  const ringStroke = isAtCap
    ? "var(--color-critical)"
    : isWarning
      ? "var(--color-warning)"
      : "var(--color-mineral)"

  const pillClasses = isAtCap
    ? "border-critical/45 bg-critical/10 text-critical hover:bg-critical/15"
    : isWarning
      ? "border-warning/45 bg-warning/10 text-ink hover:bg-warning/15"
      : "border-line bg-surface/90 text-ink-2 hover:border-line-strong hover:text-ink"

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? popoverId : undefined}
        title={`Hạn mức ${periodLabel} gói ${meter.planDisplayName}: đã dùng ${Math.round(usedPct)}%`}
        className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mineral ${pillClasses}`}
      >
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" className="-rotate-90 shrink-0">
          <circle
            cx="9"
            cy="9"
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeOpacity={0.28}
            strokeWidth="2.1"
          />
          <circle
            cx="9"
            cy="9"
            r={radius}
            fill="none"
            stroke={ringStroke}
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            style={{ transition: "stroke-dashoffset 280ms ease-out" }}
          />
        </svg>
        <span className="tnum">
          <span className="hidden sm:inline text-muted mr-1">Đã dùng</span>
          <span className="font-semibold">{Math.round(usedPct)}%</span>
        </span>
        {isAtCap && (
          <span className="hidden sm:inline font-sans font-semibold text-critical">· Nâng cấp</span>
        )}
      </button>

      {open &&
        coords &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            id={popoverId}
            ref={popoverRef}
            role="dialog"
            tabIndex={-1}
            aria-label={`Hạn mức nghiên cứu AI hàng ${periodLabel}`}
            style={{
              position: "fixed",
              top: coords.top,
              bottom: coords.bottom,
              left: coords.left,
              width: "min(340px, calc(100vw - 24px))",
            }}
            className={`popover-enter z-[80] rounded-[14px] border border-line-strong bg-surface p-3.5 text-ink shadow-[0_18px_46px_rgba(15,23,42,0.22)] focus:outline-none ${
              coords.placement === "below" ? "origin-top-right" : "origin-bottom-right"
            }`}
          >
            {/* Quiet Luxury Quota Header */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[12.5px] font-semibold text-ink">
                  Hạn mức {periodLabel} này
                </span>
                <PlanIdentityBadge planCode={meter.planCode} size="xs" />
              </div>
              <span className="text-[12px] font-semibold text-ink tnum">
                Đã dùng {Math.round(usedPct)}%
              </span>
            </div>

            {/* Accessible Progress Bar */}
            <div
              role="progressbar"
              aria-label={`Tỷ lệ hạn mức ${periodLabel} đã sử dụng`}
              aria-valuenow={Math.round(usedPct)}
              aria-valuemin={0}
              aria-valuemax={100}
              className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-soft"
            >
              <div
                className="h-full rounded-full transition-[width] duration-300"
                style={{
                  width: `${Math.max(usedPct > 0 ? 4 : 0, usedPct)}%`,
                  background: ringStroke,
                }}
              />
            </div>

            <div className="mt-2 flex items-center justify-between gap-2 text-[11.5px] text-secondary">
              <span>
                Còn lại{" "}
                <strong className="text-ink tnum">{Math.round(remainingPct)}%</strong>
              </span>
              <span className="truncate">
                Cấp lại sau{" "}
                <strong className="text-ink tnum">
                  {formatResetCountdownVi(meter.secondsUntilReset)}
                </strong>
              </span>
            </div>

            {/* Monthly tier framing */}
            <div className="mt-2.5 flex items-center justify-between border-t border-line pt-2.5 text-[11.5px]">
              <span className="text-muted">Quy mô gói {meter.planDisplayName}</span>
              <span className="font-semibold text-ink tnum">
                ~{monthlyScaleLabel}{" "}
                <span className="font-normal text-secondary">tokens / tháng</span>
              </span>
            </div>

            {/* Compact Upgrade Block (hidden for Premium) */}
            {!isPremium && (
              <div className="mt-3">
                <AtmosphericUpgradeCTA
                  currentPlanCode={meter.planCode}
                  targetPlanCode={nextTargetPlan}
                  priceVnd={nextPlan?.effectiveMonthlyVnd}
                  listPriceVnd={nextPlan?.listPriceVnd}
                  campaignLabel={nextPlan?.campaignActive ? nextPlan.campaignLabel : null}
                  targetWeeklyQuota={nextPlan?.weeklyTokenQuota}
                  freeWeeklyQuota={freePlan?.weeklyTokenQuota ?? 187_500}
                  proWeeklyQuota={proPlan?.weeklyTokenQuota ?? 2_200_000}
                  variant="popover"
                  onClick={() => {
                    setOpen(false)
                    onRequestUpgrade(nextTargetPlan)
                  }}
                />
              </div>
            )}

            <div className="mt-2.5 flex items-center justify-between border-t border-line pt-2 text-[11.5px]">
              <span className="text-muted">
                {isMonthly
                  ? "Cấp lại 00:00 ngày 01 hàng tháng"
                  : "Cấp lại 00:00 Thứ Hai hàng tuần"}
              </span>
              <Link
                to="/billing"
                onClick={() => setOpen(false)}
                className="font-semibold text-mineral hover:underline"
              >
                Quản lý gói
              </Link>
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}
