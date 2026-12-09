"use client"

import type { CSSProperties, ReactNode } from "react"
import { ArrowUpRight } from "lucide-react"
import type { CtaAtmosphere, CtaSceneKey } from "@/lib/api/billing"
import {
  formatMonthlyTokensVi,
  formatMultiplierVi,
  formatVnd,
} from "./PlanIdentityBadge"

export const OPTICAL_SCENE_META: Record<
  CtaSceneKey,
  { labelVi: string; category: "weather" | "custom" }
> = {
  GOLDEN_MORNING_SKY: { labelVi: "Ban mai", category: "weather" },
  CERULEAN_NOON_SKY: { labelVi: "Trời quang", category: "weather" },
  AMBER_SUNSET_SKY: { labelVi: "Hoàng hôn", category: "weather" },
  VELVET_STARLIGHT_NIGHT: { labelVi: "Đêm sao", category: "weather" },
  MISTY_RAIN_GLASS: { labelVi: "Sương mưa", category: "weather" },
  FESTIVE_ROYAL_GLASS: { labelVi: "Lễ hội", category: "weather" },
  MINERAL_FROST_GLASS: { labelVi: "Sương Khoáng Mineral", category: "custom" },
  CHAMPAGNE_DUSK_GLASS: { labelVi: "Bạch Kim Hoàng Hôn", category: "custom" },
  OBSIDIAN_AURA_GLASS: { labelVi: "Đêm Obsidian", category: "custom" },
  EMERALD_ACCUMULATION_GLASS: { labelVi: "Lục Bảo Tích Sản", category: "custom" },
}

export function resolveSceneKey(atmosphere?: CtaAtmosphere | null): CtaSceneKey {
  const key = atmosphere?.sceneKey
  if (key && key in OPTICAL_SCENE_META) return key
  return "MINERAL_FROST_GLASS"
}

/**
 * Clean, frameless passthrough container retained for import compatibility.
 */
export function AtmosphericWeatherStage({
  children,
  className = "",
  style,
}: {
  atmosphere?: CtaAtmosphere | null
  children: ReactNode
  className?: string
  dimmed?: boolean
  style?: CSSProperties
}) {
  return (
    <div className={className} style={style}>
      {children}
    </div>
  )
}

export interface AtmosphericUpgradeCTAProps {
  atmosphere?: CtaAtmosphere | null
  currentPlanCode?: string | null
  targetPlanCode?: "PRO" | "PREMIUM"
  priceVnd?: number
  listPriceVnd?: number
  campaignLabel?: string | null
  targetWeeklyQuota?: number
  freeWeeklyQuota?: number
  proWeeklyQuota?: number
  variant: "sidebar" | "popover"
  collapsed?: boolean
  onClick: () => void
  className?: string
}

/**
 * Institutional Quiet Luxury Upgrade CTA (Claude × Linear × Private Wealth).
 */
export function AtmosphericUpgradeCTA({
  currentPlanCode = "FREE",
  targetPlanCode,
  priceVnd,
  listPriceVnd,
  campaignLabel,
  targetWeeklyQuota,
  freeWeeklyQuota = 187_500,
  proWeeklyQuota = 2_200_000,
  variant,
  collapsed = false,
  onClick,
  className = "",
}: AtmosphericUpgradeCTAProps) {
  const cur = (currentPlanCode ?? "FREE").toUpperCase()
  const resolvedTarget: "PRO" | "PREMIUM" = targetPlanCode ?? (cur === "PRO" ? "PREMIUM" : "PRO")
  const isPremiumTarget = resolvedTarget === "PREMIUM"
  const resolvedPrice = priceVnd ?? (isPremiumTarget ? 199_000 : 75_000)
  const showStrikeList =
    typeof listPriceVnd === "number" && listPriceVnd > resolvedPrice
  const resolvedWeeklyQuota = targetWeeklyQuota ?? (isPremiumTarget ? 7_000_000 : 2_200_000)
  const monthlyLabel = formatMonthlyTokensVi(resolvedWeeklyQuota)
  const multVsFree = formatMultiplierVi(resolvedWeeklyQuota, freeWeeklyQuota)
  const multVsPro = formatMultiplierVi(resolvedWeeklyQuota, proWeeklyQuota)

  const multiplierShort = isPremiumTarget
    ? cur === "PRO"
      ? `×${multVsPro.replace("×", "")} Pro`
      : `×${multVsFree.replace("×", "")} Free`
    : `×${multVsFree.replace("×", "")} Free`

  if (variant === "sidebar" && collapsed) {
    return (
      <button
        type="button"
        onClick={onClick}
        title={
          isPremiumTarget
            ? `Lên Premium · ~${monthlyLabel} tokens/tháng (${multiplierShort}) · ${formatVnd(resolvedPrice)}/tháng`
            : `Mở khóa Pro · ~${monthlyLabel} tokens/tháng (${multiplierShort}) · ${formatVnd(resolvedPrice)}/tháng`
        }
        aria-label={isPremiumTarget ? "Nâng cấp gói AIInvest Premium" : "Nâng cấp gói AIInvest Pro"}
        className={`group mx-auto flex h-9 w-9 items-center justify-center rounded-[8px] border border-line bg-paper text-ink transition-colors duration-150 hover:border-line-strong hover:bg-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mineral ${className}`}
      >
        <ArrowUpRight
          className={`h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 ${
            isPremiumTarget ? "text-gold" : "text-teal"
          }`}
        />
      </button>
    )
  }

  if (variant === "sidebar") {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`group relative w-full overflow-hidden rounded-[9px] border border-line bg-paper/80 pl-3.5 pr-2.5 py-2.5 text-left transition-colors duration-150 hover:border-line-strong hover:bg-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mineral ${className}`}
      >
        {/* Architectural 2.5px left accent rule */}
        <span
          aria-hidden="true"
          className={`absolute inset-y-2 left-0 w-[2.5px] rounded-r-full ${
            isPremiumTarget ? "bg-gold" : "bg-teal"
          }`}
        />

        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[12.5px] font-semibold tracking-[-0.01em] text-ink">
            {isPremiumTarget ? "Lên Premium" : "Mở khóa Pro"}
          </span>
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-muted transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink" />
        </div>

        <div className="mt-1 text-[11.5px] leading-snug text-secondary tnum">
          <span className="font-medium text-ink">~{monthlyLabel}</span> tokens/tháng ·{" "}
          <span className={`font-semibold ${isPremiumTarget ? "text-gold" : "text-teal"}`}>
            {multiplierShort}
          </span>
        </div>

        <div className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-[11px] text-muted tnum">
          <span className="whitespace-nowrap font-medium text-ink">
            {formatVnd(resolvedPrice)}
          </span>
          {showStrikeList && (
            <span className="whitespace-nowrap line-through opacity-70">
              {formatVnd(listPriceVnd!)}
            </span>
          )}
          <span className="whitespace-nowrap">/ tháng</span>
        </div>

        {campaignLabel && (
          <div className="mt-0.5 text-[10.5px] font-medium text-gain truncate">
            {campaignLabel}
          </div>
        )}
      </button>
    )
  }

  // Popover variant: seamless quiet-luxury tonal band inside WeeklyTokenMeter popover
  return (
    <div
      className={`rounded-[10px] border border-line bg-paper/75 p-3 space-y-2 ${className}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span
          className={`text-[11px] font-semibold tracking-[0.01em] tnum ${
            isPremiumTarget ? "text-gold" : "text-teal"
          }`}
        >
          {isPremiumTarget
            ? `Gấp ${multVsPro} gói Pro · ${multVsFree} gói Free`
            : `Gấp ${multVsFree} gói Free`}
        </span>
        {campaignLabel && (
          <span className="text-[10.5px] font-semibold text-gain shrink-0">{campaignLabel}</span>
        )}
      </div>

      <div>
        <p className="text-[12.5px] font-semibold leading-snug text-ink tnum">
          {isPremiumTarget
            ? `~${monthlyLabel} tokens/tháng cùng Premium`
            : `~${monthlyLabel} tokens/tháng cùng Pro`}
        </p>
        <p className="mt-0.5 text-[11.5px] leading-snug text-secondary">
          {isPremiumTarget
            ? "Phân tích đa tầng toàn danh mục & so sánh liên ngành không gián đoạn."
            : "Soi sâu BCTC 4 quý & MOAT liền mạch, mở khóa hạn mức tuần mới tức thì."}
        </p>
      </div>

      <div className="flex items-center justify-between gap-2 pt-0.5">
        <div className="min-w-0 tnum">
          {showStrikeList && (
            <div className="text-[10.5px] leading-none text-muted line-through whitespace-nowrap">
              {formatVnd(listPriceVnd!)}
            </div>
          )}
          <div className="mt-0.5 flex items-baseline gap-1 whitespace-nowrap">
            <span className="text-[13.5px] font-semibold leading-tight text-ink">
              {formatVnd(resolvedPrice)}
            </span>
            <span className="text-[11px] font-normal text-muted">/ tháng</span>
          </div>
        </div>
        <button
          type="button"
          onClick={onClick}
          className="btn-primary-tone inline-flex h-8 items-center gap-1 whitespace-nowrap rounded-[8px] px-3 text-[11.5px] font-semibold shrink-0"
        >
          <span>{isPremiumTarget ? "Lên Premium" : "Nâng cấp Pro"}</span>
          <ArrowUpRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )
}
