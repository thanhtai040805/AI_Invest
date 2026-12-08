"use client"

interface BrandIconProps {
  size?: number
  className?: string
  tone?: "dark" | "light"
}

/**
 * Canonical AIInvest geometric monogram:
 * Crisp architectural "A" apex + electric cyan crossbar (#38BDF8) + molten copper-amber signal dot (#FF6B2C).
 */
export function BrandIcon({
  size = 22,
  className = "",
  tone = "dark",
}: BrandIconProps) {
  const apexStroke = tone === "dark" ? "#FFFFFF" : "#111827"
  const barStroke = tone === "dark" ? "#38BDF8" : "#0284C7"
  const dotFill = tone === "dark" ? "#FF6B2C" : "#EA580C"

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M3.5 19.5L10.8 4.2L15.4 13.8"
        stroke={apexStroke}
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M9.4 14.8H20"
        stroke={barStroke}
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      <circle cx="20" cy="19.2" r="2.1" fill={dotFill} />
    </svg>
  )
}

interface BrandTileProps {
  size?: "sm" | "md" | "lg"
  className?: string
}

const TILE_SIZES: Record<"sm" | "md" | "lg", { box: string; icon: number }> = {
  sm: { box: "h-7 w-7 rounded-[7px]", icon: 15 },
  md: { box: "h-8 w-8 rounded-[8px]", icon: 18 },
  lg: { box: "h-11 w-11 rounded-[12px]", icon: 21 },
}

/**
 * Unified Obsidian App-Icon Tile used in Workspace Sidebar, Admin Control Plane, and OAuth handshake cards.
 * Keeps crisp brand identity consistent on both Light and Dark surfaces.
 */
export function BrandTile({ size = "md", className = "" }: BrandTileProps) {
  const spec = TILE_SIZES[size]
  return (
    <span
      className={`grid shrink-0 place-items-center bg-[#070a10] ring-1 ring-inset ring-white/[0.14] shadow-[0_2px_8px_-2px_rgba(7,10,16,0.38)] ${spec.box} ${className}`}
    >
      <BrandIcon size={spec.icon} tone="dark" />
    </span>
  )
}

export function BrandWordmark({
  tone = "dark",
  className = "",
}: {
  tone?: "dark" | "light"
  className?: string
}) {
  const aiColor = tone === "dark" ? "text-white" : "text-ink"
  const investColor = tone === "dark" ? "text-[#94a3b8]" : "text-secondary"
  return (
    <span className={`font-semibold tracking-[-0.03em] ${aiColor} ${className}`}>
      AI<span className={`font-normal ${investColor}`}>Invest</span>
    </span>
  )
}

export function BrandMark({
  onClick,
  tone = "dark",
  ariaLabel = "AIInvest — Trang chủ",
}: {
  onClick?: () => void
  tone?: "dark" | "light"
  ariaLabel?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group inline-flex items-center gap-2.5 text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#38bdf8]"
      aria-label={ariaLabel}
    >
      <BrandIcon
        size={22}
        tone={tone}
        className="transition-transform duration-300 group-hover:scale-[1.06]"
      />
      <BrandWordmark tone={tone} className="text-[16px]" />
    </button>
  )
}
