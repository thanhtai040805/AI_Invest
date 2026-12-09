"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Link } from "@/lib/router"
import type {
  BillingCatalogPlan,
  CtaAtmosphere,
  TokenMeterSnapshot,
} from "@/lib/api/billing"
import { AtmosphericUpgradeCTA } from "./AtmosphericUpgradeCTA"
import {
  PlanIdentityBadge,
  formatCompactTokensVi,
  formatResetCountdownVi,
} from "./PlanIdentityBadge"

export function WeeklyTokenMeter({
  meter,
  atmosphere,
  proPlan,
  premiumPlan,
  onRequestUpgrade,
}: {
  meter: TokenMeterSnapshot | null
  atmosphere: CtaAtmosphere | null
  proPlan?: BillingCatalogPlan | null
  premiumPlan?: BillingCatalogPlan | null
  onRequestUpgrade: (targetPlan: "PRO" | "PREMIUM") => void
}) {
  const [open, setOpen] = useState(false)
  const [popoverPos, setPopoverPos] = useState<{ left: number; bottom: number } | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)

  const recomputePosition = useCallback(() => {
    const trigger = containerRef.current
    if (!trigger || typeof window === "undefined") return
    const rect = trigger.getBoundingClientRect()
    const popoverW = Math.min(316, window.innerWidth - 24)
    const idealLeft = rect.right - popoverW
    const clampedLeft = Math.max(12, Math.min(window.innerWidth - popoverW - 12, idealLeft))
    const bottom = Math.max(12, window.innerHeight - rect.top + 10)
    setPopoverPos({ left: clampedLeft, bottom })
  }, [])

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (
        containerRef.current &&
        !containerRef.current.contains(target) &&
        (!popoverRef.current || !popoverRef.current.contains(target))
      ) {
        setOpen(false)
      }
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false)
    }
    window.addEventListener("resize", recomputePosition)
    window.addEventListener("scroll", recomputePosition, true)
    document.addEventListener("mousedown", handlePointerDown)
    document.addEventListener("keydown", handleKey)
    return () => {
      window.removeEventListener("resize", recomputePosition)
      window.removeEventListener("scroll", recomputePosition, true)
      document.removeEventListener("mousedown", handlePointerDown)
      document.removeEventListener("keydown", handleKey)
    }
  }, [open, recomputePosition])

  if (!meter) return null

  const pct = Math.max(0, Math.min(100, meter.usedPct))
  const isLimitReached = pct >= 100
  const isWarning = !isLimitReached && pct >= 80

  const radius = 7.5
  const circumference = 2 * Math.PI * radius
  const dashOffset = circumference - (pct / 100) * circumference

  const ringStroke = isLimitReached
    ? "var(--color-critical)"
    : isWarning
      ? "var(--color-warning)"
      : "var(--color-mineral)"

  const pillClasses = isLimitReached
    ? "border-critical/45 bg-critical/10 text-critical hover:bg-critical/15"
    : isWarning
      ? "border-warning/45 bg-warning/10 text-warning hover:bg-warning/15"
      : "border-line bg-surface/75 text-secondary hover:border-line-strong hover:text-ink"

  const displayPctLabel =
    pct === 0 ? "0%" : pct >= 100 ? "100%" : pct < 1 ? "<1%" : `${Math.round(pct)}%`

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => {
          if (!open) recomputePosition()
          setOpen((prev) => !prev)
        }}
        aria-expanded={open}
        aria-label={`Đồng hồ hạn mức Token tuần: đã dùng ${displayPctLabel}`}
        title={`Đã dùng ${displayPctLabel} hạn mức tuần (${meter.planDisplayName})`}
        className={`inline-flex items-center gap-1.5 h-8 rounded-full border px-2.5 text-[12px] font-mono tnum transition-colors cursor-pointer select-none ${pillClasses}`}
      >
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" className="-rotate-90 shrink-0">
          <circle
            cx="10"
            cy="10"
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeOpacity="0.18"
            strokeWidth="2.2"
          />
          <circle
            cx="10"
            cy="10"
            r={radius}
            fill="none"
            stroke={ringStroke}
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            className="transition-[stroke-dashoffset] duration-300"
          />
        </svg>
        <span className="font-medium">{displayPctLabel}</span>
        {isLimitReached && (
          <span className="font-sans text-[11.5px] font-medium pl-0.5">· Nâng cấp</span>
        )}
      </button>

      {open &&
        popoverPos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            style={{
              position: "fixed",
              left: `${popoverPos.left}px`,
              bottom: `${popoverPos.bottom}px`,
              width: "min(316px, calc(100vw - 24px))",
            }}
            className="popover-enter rounded-[16px] border border-line-strong bg-surface p-3.5 shadow-[0_16px_42px_rgba(10,15,24,0.34)] z-[80]"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[13px] font-semibold text-ink">Hạn mức tuần này</span>
                {meter.planCode.toUpperCase() === "FREE" ? (
                  <span className="rounded-full border border-line bg-soft px-2 py-0.5 text-[10px] font-medium text-secondary">
                    Free
                  </span>
                ) : (
                  <PlanIdentityBadge planCode={meter.planCode} size="xs" />
                )}
              </div>
              <span className="font-mono text-[13px] font-semibold text-ink tnum">
                {pct.toFixed(pct % 1 === 0 ? 0 : 1)}%
              </span>
            </div>

            <div className="mt-2.5 h-2 w-full rounded-full bg-soft overflow-hidden">
              <div
                style={{
                  width: `${Math.min(100, Math.max(pct > 0 ? 2 : 0, pct))}%`,
                  backgroundColor: ringStroke,
                }}
                className="h-full rounded-full transition-[width] duration-300"
              />
            </div>

            <div className="mt-2 flex items-center justify-between text-[11.5px] text-secondary">
              <span>Còn lại {meter.remainingPct.toFixed(meter.remainingPct % 1 === 0 ? 0 : 1)}%</span>
              <span className="tnum">Làm mới sau {formatResetCountdownVi(meter.secondsUntilReset)}</span>
            </div>

            <div className="mt-2 rounded-[9px] bg-soft/75 px-2.5 py-1.5 text-[11px] text-muted flex items-center justify-between gap-2 tnum">
              <span>
                {formatCompactTokensVi(meter.usedEffectiveTokens)} /{" "}
                {formatCompactTokensVi(meter.weeklyQuotaTokens)} tokens quy đổi
              </span>
              {meter.cacheSavingsPct > 0 && (
                <span className="text-gain font-medium">-{meter.cacheSavingsPct}% nhờ đệm</span>
              )}
            </div>

            {meter.planCode.toUpperCase() !== "PREMIUM" && (
              <div className="mt-3">
                <AtmosphericUpgradeCTA
                  atmosphere={atmosphere}
                  proPlan={proPlan}
                  premiumPlan={premiumPlan}
                  currentPlanCode={meter.planCode}
                  variant="popover"
                  onUpgradeClick={(plan) => {
                    setOpen(false)
                    onRequestUpgrade(plan)
                  }}
                />
              </div>
            )}

            <div className="mt-2.5 pt-2 border-t border-line flex items-center justify-between text-[11.5px]">
              <span className="text-muted">Reset 00:00 Thứ Hai hàng tuần</span>
              <Link
                to="/billing"
                onClick={() => setOpen(false)}
                className="font-medium text-mineral hover:underline"
              >
                Quản lý gói
              </Link>
            </div>
          </div>,
          document.body,
        )}
    </div>
  )
}
