"use client"

import { API_BASE, tokenStore } from "./api/client"
import {
  getOrCaptureFirstTouchAttribution,
  type AcquisitionAttribution,
} from "./acquisition-attribution"

export interface ClientBeaconEvent {
  eventType:
    | "PAGE_VIEW"
    | "TICKER_VIEW"
    | "SEARCH"
    | "AI_QUERY"
    | "ORDER_SUBMIT"
    | "LOGIN"
    | "SIGNUP"
  route?: string
  ticker?: string
  label?: string
  attribution?: AcquisitionAttribution
}

const ROUTE_TITLES: Record<string, string> = {
  "/agent": "Mở phòng chiến lược AI War Room",
  "/research": "Đọc hồ sơ Luận điểm đầu tư",
  "/research-chat": "Mở trợ lý AI Doanh Nghiệp",
  "/discovery": "Mở Bộ lọc cổ phiếu HOSE",
  "/sectors": "Xem Dòng tiền & Bản đồ ngành",
  "/trade": "Mở màn hình Giao dịch & Biểu đồ",
  "/portfolio": "Xem Danh mục & Sổ lệnh",
  "/arena": "Mở Đấu trường 1 Tỷ",
  "/community": "Mở Cộng đồng Đầu tư",
  "/stock": "Xem Hồ sơ Cổ phiếu HOSE",
}

const pending: ClientBeaconEvent[] = []
let flushTimer: ReturnType<typeof setTimeout> | null = null
let lastSignature = ""
let lastSignatureTs = 0

function flushBeaconQueue(): void {
  if (flushTimer) {
    clearTimeout(flushTimer)
    flushTimer = null
  }
  if (typeof window === "undefined" || pending.length === 0) return
  const batch = pending.splice(0, 10)
  const token = tokenStore.get()
  const headers: Record<string, string> = { "Content-Type": "application/json" }
  if (token) headers.Authorization = `Bearer ${token}`

  void fetch(`${API_BASE}/workspace/telemetry/events`, {
    method: "POST",
    headers,
    body: JSON.stringify({ events: batch }),
    credentials: "include",
    keepalive: true,
  }).catch(() => {
    // Telemetry is strictly best-effort and must never impact UX
  })
}

export function trackUserActivity(event: ClientBeaconEvent): void {
  if (typeof window === "undefined") return
  const sig = `${event.eventType}|${event.route ?? ""}|${event.ticker ?? ""}`
  const now = Date.now()
  if (sig === lastSignature && now - lastSignatureTs < 4_000) return
  lastSignature = sig
  lastSignatureTs = now

  const label =
    event.label ??
    (event.ticker
      ? `Mở chi tiết cổ phiếu ${event.ticker}`
      : event.route && ROUTE_TITLES[event.route]
        ? ROUTE_TITLES[event.route]
        : `Mở trang ${event.route ?? "/"}`)

  const shouldAttachAttribution =
    event.eventType === "PAGE_VIEW" ||
    event.eventType === "SIGNUP" ||
    event.eventType === "LOGIN"
  const attribution =
    event.attribution ?? (shouldAttachAttribution ? (getOrCaptureFirstTouchAttribution() ?? undefined) : undefined)

  pending.push({ ...event, label, ...(attribution ? { attribution } : {}) })
  if (event.eventType === "SIGNUP" || event.eventType === "LOGIN" || pending.length >= 5) {
    flushBeaconQueue()
  } else if (!flushTimer) {
    flushTimer = setTimeout(flushBeaconQueue, 4_000)
  }
}
