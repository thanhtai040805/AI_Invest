"use client"

import { useMemo } from "react"
import { encodeQrMatrix, qrMatrixToSvgPath } from "@/lib/qrEncoder"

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
      ? "h-[17px] px-1.5 text-[9.5px] tracking-[0.04em]"
      : "h-[20px] px-2 text-[10.5px] tracking-[0.04em]"

  if (code === "PREMIUM") {
    return (
      <span
        title="Thành viên AIInvest Premium"
        className={`inline-flex items-center gap-1 rounded-full font-semibold uppercase select-none shrink-0 border border-[#D4A037]/55 bg-[#1B1710] text-[#F7CE68] shadow-[inset_0_1px_0_rgba(255,232,163,0.28)] ${sizeCls}`}
      >
        <svg aria-hidden="true" viewBox="0 0 12 12" className="h-2.5 w-2.5 fill-current shrink-0">
          <path d="M6 1.1L7.35 4.4L10.9 4.75L8.2 7.1L9.0 10.6L6 8.75L3.0 10.6L3.8 7.1L1.1 4.75L4.65 4.4Z" />
        </svg>
        <span>Premium</span>
      </span>
    )
  }

  return (
    <span
      title="Thành viên AIInvest Pro"
      className={`inline-flex items-center gap-1 rounded-full font-semibold uppercase select-none shrink-0 border border-[#3B82F6]/45 bg-[#163B9A] text-[#EFF6FF] shadow-[inset_0_1px_0_rgba(255,255,255,0.26)] ${sizeCls}`}
    >
      <svg aria-hidden="true" viewBox="0 0 12 12" className="h-2.5 w-2.5 fill-current shrink-0">
        <path d="M6 1.2L7.1 4.9L10.8 6L7.1 7.1L6 10.8L4.9 7.1L1.2 6L4.9 4.9Z" />
      </svg>
      <span>Pro</span>
    </span>
  )
}

export function VietQrSvg({
  payload,
  size = 212,
  ariaLabel = "Mã thanh toán VietQR Napas247",
}: {
  payload: string
  size?: number
  ariaLabel?: string
}) {
  const encoded = useMemo(() => {
    if (!payload || !payload.trim()) return null
    try {
      const matrix = encodeQrMatrix(payload.trim())
      return qrMatrixToSvgPath(matrix, 2)
    } catch {
      return null
    }
  }, [payload])

  if (!encoded) {
    return (
      <div
        style={{ width: size, height: size }}
        className="grid place-items-center rounded-[14px] border border-line bg-soft text-[12px] text-secondary"
      >
        Đang khởi tạo mã QR…
      </div>
    )
  }

  return (
    <svg
      role="img"
      aria-label={ariaLabel}
      width={size}
      height={size}
      viewBox={`0 0 ${encoded.viewBoxSize} ${encoded.viewBoxSize}`}
      shapeRendering="crispEdges"
      className="rounded-[12px] bg-white p-2 shadow-[0_6px_24px_rgba(15,23,42,0.12)] select-none"
    >
      <rect width={encoded.viewBoxSize} height={encoded.viewBoxSize} fill="#FFFFFF" />
      <path d={encoded.pathD} fill="#0F172A" />
    </svg>
  )
}

export function formatVnd(amount: number): string {
  return `${Math.round(amount).toLocaleString("vi-VN")}đ`
}

export function formatCompactTokensVi(tokens: number): string {
  if (tokens >= 1_000_000) {
    const val = tokens / 1_000_000
    return `${val % 1 === 0 ? val.toFixed(0) : val.toFixed(1).replace(".", ",")}M`
  }
  if (tokens >= 1_000) {
    return `${Math.round(tokens / 1_000)}K`
  }
  return tokens.toLocaleString("vi-VN")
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
