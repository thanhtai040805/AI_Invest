"use client"

/**
 * Refined Quiet-Luxury identity badges & billing display formatters.
 * Strictly zero qrEncoder / canvas dependencies so importing this file across
 * Shell, Community, Profile, and Admin adds < 1 KB to the route bundle.
 */

export function PlanIdentityBadge({
  planCode,
  size = "sm",
}: {
  planCode?: string | null
  size?: "xs" | "sm"
}) {
  const code = (planCode ?? "FREE").toUpperCase()
  if (code !== "PRO" && code !== "PREMIUM") return null

  const sizeCls =
    size === "xs"
      ? "h-[18px] px-1.5 text-[9.5px] tracking-[0.06em]"
      : "h-[20px] px-2 text-[10px] tracking-[0.06em]"

  if (code === "PREMIUM") {
    return (
      <span
        title="Thành viên AIInvest Premium"
        className={`inline-flex items-center gap-1 rounded-[5px] font-semibold uppercase select-none shrink-0 border border-gold/45 bg-gold/12 text-gold ${sizeCls}`}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 10 10"
          className="h-[8px] w-[8px] fill-current shrink-0"
        >
          <path d="M5 0.8L8.8 5L5 9.2L1.2 5Z" />
        </svg>
        <span>Premium</span>
      </span>
    )
  }

  return (
    <span
      title="Thành viên AIInvest Pro"
      className={`inline-flex items-center gap-1 rounded-[5px] font-semibold uppercase select-none shrink-0 border border-teal/35 bg-teal/10 text-teal ${sizeCls}`}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 10 10"
        className="h-[7px] w-[7px] fill-current shrink-0"
      >
        <rect x="2.2" y="2.2" width="5.6" height="5.6" rx="1" transform="rotate(45 5 5)" />
      </svg>
      <span>Pro</span>
    </span>
  )
}

export function formatVnd(amount: number): string {
  return `${Math.round(amount).toLocaleString("vi-VN")}\u00A0₫`
}

export function formatCompactTokensVi(tokens: number): string {
  if (tokens >= 1_000_000) {
    const val = tokens / 1_000_000
    const rounded = Math.round(val * 10) / 10
    return `${rounded % 1 === 0 ? rounded.toFixed(0) : rounded.toFixed(1).replace(".", ",")}M`
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}K`
  }
  return tokens.toLocaleString("vi-VN")
}

/**
 * Convert weekly quota into monthly marketing equivalent (4 weeks / month).
 * e.g. 250K/week -> "1M", 2.2M/week -> "8,8M", 7M/week -> "28M".
 */
export function formatMonthlyTokensVi(weeklyQuota: number): string {
  return formatCompactTokensVi(Math.max(0, weeklyQuota) * 4)
}

/**
 * Format clean Vietnamese multiplier string (e.g. 8.8 -> "8,8×", 28 -> "28×", 3.18 -> "3,2×").
 */
export function formatMultiplierVi(targetQuota: number, baseQuota: number): string {
  if (!Number.isFinite(targetQuota) || !Number.isFinite(baseQuota) || baseQuota <= 0) {
    return "1×"
  }
  const ratio = targetQuota / baseQuota
  const rounded = Math.round(ratio * 10) / 10
  return `${rounded % 1 === 0 ? rounded.toFixed(0) : rounded.toFixed(1).replace(".", ",")}×`
}

export function formatResetCountdownVi(secondsUntilReset: number): string {
  const sec = Math.max(0, Math.floor(secondsUntilReset))
  const days = Math.floor(sec / 86_400)
  const hours = Math.floor((sec % 86_400) / 3_600)
  const mins = Math.floor((sec % 3_600) / 60)
  if (days > 0) return `${days} ngày ${hours} giờ`
  if (hours > 0) return `${hours} giờ ${mins} phút`
  return `${Math.max(1, mins)} phút`
}
