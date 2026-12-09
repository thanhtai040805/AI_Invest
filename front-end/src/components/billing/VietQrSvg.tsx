"use client"

import { useMemo } from "react"
import { encodeQrMatrix, qrMatrixToSvgPath } from "@/lib/qrEncoder"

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
        className="grid place-items-center rounded-[12px] border border-line bg-soft text-[12px] text-secondary"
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
      className="rounded-[12px] bg-white p-2.5 border border-[#E2E8F0] shadow-[0_2px_10px_rgba(15,23,42,0.06)] select-none"
    >
      <rect width={encoded.viewBoxSize} height={encoded.viewBoxSize} fill="#FFFFFF" />
      <path d={encoded.pathD} fill="#0F172A" />
    </svg>
  )
}
