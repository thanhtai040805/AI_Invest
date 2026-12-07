"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Button, CustomSelect, Panel, Pill, Tabs, type SelectOption } from "@/components/ui"
import { Link } from "@/lib/router"
import {
  classifyVnTheme,
  formatSectorName,
  formatShortSectorName,
  getSectorColor,
  resolveThemeParam,
} from "@/lib/sector-weights"
import { computeTradingSession, isFreshSessionTick } from "@/lib/trading-session"
import { useRealtimeMarket } from "@/lib/use-realtime"
import type { ApiMarketStock } from "@/types"

export interface SuperStockItem {
  code: string
  symbol: string
  name: string
  sector: string
  close: number
  price: number
  changePct: number
  avg_buyforce: number
  buyforce_method?: string
  order_flow_sessions?: number
  order_flow_required_sessions?: number
  order_flow_side_verified?: boolean
  vsa_version?: "v2" | "legacy_fallback"
  signal_tier?: "validated" | "descriptive"
  ru_nen: boolean
  ru_nen_meta?: string | null
  test_cung: boolean
  test_cung_meta?: string | null
  dong_tien: boolean
  dong_tien_meta?: string | null
  tien_ap_dao: number
  max_buy: number
  max_buy_excl?: number
  mo_mua: boolean
  indicators_missing?: boolean
  predict_vol: number
  vol_ma10?: number
  vol_ma10_excl?: number
  vol_ma20?: number
  trend_up: boolean
  average: number
  surge_pct_excl?: number
  tao_lap_surge?: boolean
  freq?: string
  avg_profit?: number
  rsi?: number | null
  mfi?: number | null
  vsa_score?: number
  bottom_score?: number | null
  trading_score?: number | null
  trading_top5_signal?: boolean
  pos_60d?: number | null
  buyforce_20d?: number | null
  atr5_to_atr20?: number | null
  atr_20?: number | null
  ret_5d?: number | null
  vni_above_ma50?: boolean
}

export interface SuperStocksPayload {
  items?: SuperStockItem[]
  total?: number
  vsaVersion?: "v2" | "legacy_fallback"
  vsaAsOf?: string | null
  vsaStale?: boolean
  signalTier?: "validated" | "descriptive"
  tradingModel?: "quiet_leader_r2_20d" | "locked"
  tradingSignalTier?: "validated_oos_20d" | "locked"
  marketRegimeUp?: boolean
  tradingEligibleCount?: number
  tradingTop5Count?: number
  buyforceMethod?: string
  orderFlowSessions?: number
  orderFlowRequiredSessions?: number
  orderFlowSideVerified?: boolean
  indicatorsMissingCount?: number
  asOf?: string | null
  quoteSource?: string
  liveQuoteCount?: number
}

export function formatCompactVol(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—"
  if (n >= 1_000_000) {
    return `${Number((n / 1_000_000).toFixed(2))}M`
  }
  if (n >= 1_000) {
    return `${Number((n / 1_000).toFixed(1))}k`
  }
  return n.toLocaleString("vi-VN")
}

function formatDateVi(isoDate?: string | null): string {
  if (!isoDate) return ""
  const parts = String(isoDate).slice(0, 10).split("-")
  if (parts.length !== 3) return String(isoDate).slice(0, 10)
  return `${parts[2]}/${parts[1]}/${parts[0]}`
}

function VsaHeaderTip({
  label,
  title,
  formula,
  detail,
}: {
  label: string
  title: string
  formula: string
  detail: string
}) {
  const triggerRef = useRef<HTMLDivElement>(null)
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null)

  const openTip = () => {
    const el = triggerRef.current
    if (!el || typeof window === "undefined") return
    const rect = el.getBoundingClientRect()
    const tipW = 260
    const rawLeft = rect.left + rect.width / 2 - tipW / 2
    const clampedLeft = Math.max(12, Math.min(window.innerWidth - tipW - 12, rawLeft))
    setCoords({ left: clampedLeft, top: rect.bottom + 6 })
  }

  return (
    <div
      ref={triggerRef}
      onMouseEnter={openTip}
      onMouseLeave={() => setCoords(null)}
      onFocus={openTip}
      onBlur={() => setCoords(null)}
      className="group/htip relative inline-flex items-center gap-1 cursor-help whitespace-nowrap"
    >
      <span>{label}</span>
      <span
        aria-hidden
        className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border border-line-strong font-mono text-[9px] font-semibold text-muted transition-colors group-hover/htip:border-ink group-hover/htip:bg-ink group-hover/htip:text-paper"
      >
        ?
      </span>
      {coords &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="tooltip"
            style={{ left: coords.left, top: coords.top }}
            className="popover-enter pointer-events-none fixed z-[80] w-[260px] rounded-[8px] border border-line-strong bg-surface p-3 text-left normal-case tracking-normal shadow-[0_12px_30px_rgba(24,32,29,0.14)]"
          >
            <div className="text-[11.5px] font-semibold text-ink">{title}</div>
            <div className="mt-1 inline-block rounded-[4px] bg-soft px-1.5 py-0.5 font-mono text-[10px] font-medium text-mineral">
              {formula}
            </div>
            <p className="mt-1.5 text-[11px] leading-relaxed text-secondary font-normal">
              {detail}
            </p>
          </div>,
          document.body,
        )}
    </div>
  )
}

function DeltaChip({ value }: { value: number }) {
  const pos = value > 0
  const neg = value < 0
  return (
    <span
      className={`inline-flex items-center justify-center rounded-[4px] px-1.5 py-0.5 font-mono text-[11px] font-medium tnum leading-none ${
        pos
          ? "bg-gain/10 text-gain"
          : neg
            ? "bg-loss/10 text-loss"
            : "bg-soft text-secondary"
      }`}
    >
      {pos ? "+" : ""}
      {value.toFixed(2)}%
    </span>
  )
}

function SectorDotLabel({ sector }: { sector: string }) {
  const full = formatSectorName(sector)
  const short = formatShortSectorName(sector)
  const color = getSectorColor(sector)
  return (
    <span
      className="inline-flex items-center gap-1.5 text-[11px] text-secondary truncate max-w-[165px]"
      title={full}
    >
      <span
        className="w-[6px] h-[6px] rounded-full shrink-0"
        style={{ backgroundColor: color }}
        aria-hidden
      />
      <span className="truncate">{short}</span>
    </span>
  )
}

function BuyforceCell({ value, method }: { value: number; method?: string }) {
  const isRatio = method === "order_flow_42d"
  const width = isRatio
    ? Math.min(100, Math.max(0, Math.min(value, 200) / 2))
    : Math.min(100, Math.max(0, value))
  const barColor = isRatio
    ? value >= 120
      ? "bg-teal"
      : value >= 100
        ? "bg-mineral"
        : "bg-muted/55"
    : width >= 60
      ? "bg-teal"
      : width >= 48
        ? "bg-mineral"
        : "bg-muted/55"

  return (
    <div className="flex items-center gap-2.5 min-w-[104px]">
      <span className="w-9 text-right font-mono text-[12px] font-semibold text-ink tnum">
        {value}%
      </span>
      <div className="relative flex-1 h-[5px] rounded-[1.5px] bg-soft overflow-hidden">
        <div
          className={`h-full w-full origin-left rounded-[1.5px] transition-transform duration-[200ms] ease-[var(--ease-out-expo)] ${barColor}`}
          style={{ transform: `scaleX(${width / 100})` }}
        />
        <span className="pointer-events-none absolute left-1/2 inset-y-0 w-px bg-surface/85" aria-hidden />
        <span className="pointer-events-none absolute left-3/4 inset-y-0 w-px bg-surface/85" aria-hidden />
      </div>
    </div>
  )
}

function QuietLeaderScoreCell({ value }: { value: number | null | undefined }) {
  if (value == null || !Number.isFinite(value)) {
    return <span className="font-mono text-[11.5px] text-muted">—</span>
  }
  const width = Math.min(100, Math.max(0, value))
  const barColor = value >= 75 ? "bg-teal" : value >= 55 ? "bg-mineral" : "bg-muted/55"
  return (
    <div className="flex items-center gap-2.5 min-w-[108px]">
      <span className="w-9 text-right font-mono text-[12px] font-semibold text-ink tnum">
        {value.toFixed(1)}
      </span>
      <div className="relative flex-1 h-[5px] rounded-[1.5px] bg-soft overflow-hidden">
        <div
          className={`h-full w-full origin-left rounded-[1.5px] transition-transform duration-[200ms] ease-[var(--ease-out-expo)] ${barColor}`}
          style={{ transform: `scaleX(${width / 100})` }}
        />
        <span className="pointer-events-none absolute left-1/2 inset-y-0 w-px bg-surface/85" aria-hidden />
        <span className="pointer-events-none absolute left-3/4 inset-y-0 w-px bg-surface/85" aria-hidden />
      </div>
    </div>
  )
}

function RangeTrack60d({ value }: { value: number | null | undefined }) {
  if (value == null || !Number.isFinite(value)) {
    return <span className="font-mono text-[11px] text-disabled">—</span>
  }
  const pct = Math.max(0, Math.min(100, value))
  const dotTone = pct >= 75 ? "bg-teal" : pct >= 35 ? "bg-mineral" : "bg-loss/85"
  const textTone = pct >= 75 ? "text-teal font-semibold" : pct < 25 ? "text-loss" : "text-ink"

  return (
    <div
      title={`Vị trí giá đạt ${pct.toFixed(1)}% trong biên độ Đáy–Đỉnh 60 phiên`}
      className="inline-flex items-center gap-2.5 min-w-[104px]"
    >
      <div className="relative flex-1 h-[3px] rounded-full bg-line/70">
        <span
          className="absolute left-0 top-0 bottom-0 rounded-full bg-ink/20"
          style={{ width: `${pct}%` }}
        />
        <span
          className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 h-[7px] w-[7px] rounded-full ring-2 ring-surface ${dotTone}`}
          style={{ left: `${pct}%` }}
        />
      </div>
      <span className={`w-10 text-right font-mono text-[11.5px] tnum ${textTone}`}>
        {pct.toFixed(0)}%
      </span>
    </div>
  )
}

function cleanVsaMeta(raw: string | null | undefined, fallback: string): string {
  const s = raw || fallback
  return s.replace(/\s*\(VSA v2\)\s*$/i, "").trim() || s
}

function VsaStructureCell({
  row,
  placeBelow = false,
}: {
  row: SuperStockItem
  placeBelow?: boolean
}) {
  const cellRef = useRef<HTMLDivElement>(null)
  const [tipPos, setTipPos] = useState<{ left: number; top: number; below: boolean } | null>(null)

  const activeSignals: Array<{
    code: "R" | "T" | "D"
    label: string
    detail: string
    tone: "teal" | "mineral" | "gain"
    desc: string
  }> = []

  if (row.dong_tien) {
    activeSignals.push({
      code: "D",
      label: "Dòng tiền",
      detail: cleanVsaMeta(row.dong_tien_meta, "Pocket Pivot"),
      tone: "gain",
      desc: "Phiên tăng đóng cửa ≥60% biên độ kèm khối lượng ≥1.45×MA10 trong nền 10 phiên.",
    })
  }
  if (row.ru_nen) {
    activeSignals.push({
      code: "R",
      label: "Rũ nến",
      detail: cleanVsaMeta(row.ru_nen_meta, "Rũ chân"),
      tone: "teal",
      desc: "Bóng nến dưới rút chân ≥50% biên độ quét hỗ trợ 5–10 phiên rồi kéo đóng cửa ≥60%.",
    })
  }
  if (row.test_cung) {
    activeSignals.push({
      code: "T",
      label: "Test cung",
      detail: cleanVsaMeta(row.test_cung_meta, "Cạn cung"),
      tone: "mineral",
      desc: "Phiên biên độ hẹp ≤1.85%, rút chân đỡ giá kèm khối lượng cạn kiệt ≤68% MA10.",
    })
  }

  const showTip = () => {
    if (activeSignals.length === 0 || typeof window === "undefined" || !cellRef.current) return
    const rect = cellRef.current.getBoundingClientRect()
    const tipW = 265
    const left = Math.max(12, Math.min(window.innerWidth - tipW - 12, rect.left))
    const below = placeBelow || rect.top < 170
    setTipPos({ left, top: below ? rect.bottom + 6 : rect.top - 6, below })
  }

  const primary = activeSignals[0]

  return (
    <div
      ref={cellRef}
      onMouseEnter={showTip}
      onMouseLeave={() => setTipPos(null)}
      className="group/vsa relative inline-flex items-center gap-2.5 min-w-0"
    >
      <span
        className="inline-flex items-center gap-[3px] shrink-0 font-mono text-[9px] font-semibold select-none"
        aria-label={`Hội tụ ${activeSignals.length}/3 tín hiệu VSA`}
      >
        <span
          title="Rũ nến (10P)"
          className={`inline-grid h-[16px] w-[16px] place-items-center rounded-[3px] ${
            row.ru_nen ? "bg-teal text-white" : "bg-soft text-disabled"
          }`}
        >
          R
        </span>
        <span
          title="Test cung (10P)"
          className={`inline-grid h-[16px] w-[16px] place-items-center rounded-[3px] ${
            row.test_cung ? "bg-mineral text-white" : "bg-soft text-disabled"
          }`}
        >
          T
        </span>
        <span
          title="Dòng tiền (10P)"
          className={`inline-grid h-[16px] w-[16px] place-items-center rounded-[3px] ${
            row.dong_tien ? "bg-gain text-white" : "bg-soft text-disabled"
          }`}
        >
          D
        </span>
      </span>

      {primary ? (
        <div className="flex items-center gap-1.5 min-w-0 cursor-help">
          <span
            className={`font-mono text-[11.5px] font-semibold truncate group-hover/vsa:underline decoration-dotted underline-offset-4 ${
              primary.tone === "gain"
                ? "text-gain"
                : primary.tone === "mineral"
                  ? "text-mineral"
                  : "text-teal"
            }`}
          >
            {primary.detail}
          </span>
          {activeSignals.length > 1 && (
            <span className="font-mono text-[10px] font-semibold text-muted shrink-0">
              +{activeSignals.length - 1}
            </span>
          )}
        </div>
      ) : (
        <span className="text-[11.5px] text-disabled truncate">—</span>
      )}

      {activeSignals.length > 0 &&
        tipPos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="tooltip"
            style={{
              left: tipPos.left,
              top: tipPos.top,
              transform: tipPos.below ? "none" : "translateY(-100%)",
            }}
            className="popover-enter pointer-events-none fixed z-[80] w-[265px] rounded-[8px] border border-line-strong bg-surface p-3 text-left normal-case tracking-normal shadow-[0_12px_30px_rgba(24,32,29,0.14)] space-y-2"
          >
            {activeSignals.map((sig) => (
              <div key={sig.code}>
                <div
                  className={`text-[11px] font-semibold ${
                    sig.tone === "gain"
                      ? "text-gain"
                      : sig.tone === "mineral"
                        ? "text-mineral"
                        : "text-teal"
                  }`}
                >
                  {sig.label} · <span className="font-mono">{sig.detail}</span>
                </div>
                <p className="mt-0.5 text-[10.5px] leading-relaxed text-secondary">{sig.desc}</p>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </div>
  )
}

function VsaMetricBadgeInline({
  ok,
  meta,
  fallbackLabel,
  tone,
}: {
  ok: boolean
  meta?: string | null
  fallbackLabel: string
  tone: "teal" | "mineral" | "gain"
}) {
  if (!ok) {
    return <span className="font-mono text-[11.5px] text-muted">Chưa kích hoạt</span>
  }
  return (
    <span className="inline-flex items-center gap-1.5 font-mono text-[11.5px] font-semibold">
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          tone === "gain" ? "bg-gain" : tone === "mineral" ? "bg-mineral" : "bg-teal"
        }`}
      />
      <span className={tone === "gain" ? "text-gain" : tone === "mineral" ? "text-mineral" : "text-teal"}>
        {cleanVsaMeta(meta, fallbackLabel)}
      </span>
    </span>
  )
}

function ExpectedBuyBadge({
  moMua,
  close,
  indicatorsMissing = false,
}: {
  moMua: boolean
  close: number
  indicatorsMissing?: boolean
}) {
  const formatted = close.toLocaleString("vi-VN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  if (moMua) {
    return (
      <div className="inline-flex items-center justify-end gap-2 whitespace-nowrap tnum">
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal">
          <span className="h-1.5 w-1.5 rounded-full bg-teal" aria-hidden />
          Mở mua
        </span>
        <span className="font-mono text-[12.5px] font-semibold text-ink">{formatted}</span>
      </div>
    )
  }
  return (
    <div
      title={indicatorsMissing ? "Thiếu chỉ báo kỹ thuật — tạm khóa trạng thái Mở mua" : undefined}
      className="inline-flex items-center justify-end gap-2 whitespace-nowrap tnum"
    >
      {indicatorsMissing && <span className="text-[10.5px] text-warning">Thiếu CB</span>}
      <span className="font-mono text-[13px] font-semibold text-ink">{formatted}</span>
    </div>
  )
}

function ExpectedVolCell({
  vol,
  trendUp,
  average,
}: {
  vol: number
  trendUp: boolean
  average: number
}) {
  return (
    <div className="inline-flex items-center justify-end gap-2 font-mono text-[12px] whitespace-nowrap tnum">
      <span title={vol.toLocaleString("vi-VN")} className="text-ink font-medium">
        {formatCompactVol(vol)}
      </span>
      <span
        className={`w-12 text-right text-[11px] font-semibold ${
          average >= 0 && trendUp
            ? "text-gain"
            : average < 0
              ? "text-loss"
              : "text-secondary"
        }`}
      >
        {average >= 0 ? "+" : ""}
        {average}%
      </span>
    </div>
  )
}

const VI_PRICE_2DEC_FORMATTER = new Intl.NumberFormat("vi-VN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})
const SUPER_STOCK_THEME_CACHE = new Map<string, string>()

function getCachedSuperStockTheme(code: string, rawSector: string): string {
  const key = `${code}:${rawSector}`
  const hit = SUPER_STOCK_THEME_CACHE.get(key)
  if (hit !== undefined) return hit
  const resolved = classifyVnTheme(code, rawSector)
  SUPER_STOCK_THEME_CACHE.set(key, resolved)
  return resolved
}

function Intraday15mCountdown() {
  const [countdown, setCountdown] = useState<string | null>(null)
  useEffect(() => {
    let timerId: number | undefined
    const tick = () => {
      const next = computeTradingSession(new Date()).countdown15m
      setCountdown((prev) => (prev === next ? prev : next))
      timerId = window.setTimeout(tick, next ? 1_000 : 30_000)
    }
    timerId = window.setTimeout(tick, 0)
    return () => {
      if (timerId !== undefined) window.clearTimeout(timerId)
    }
  }, [])
  if (!countdown) return null
  return <Pill tone="gold">Chu kỳ 15p · {countdown}</Pill>
}

function TradingStatusPriceCell({
  top5Signal,
  marketRegimeUp,
  close,
  changePct,
}: {
  top5Signal: boolean
  marketRegimeUp: boolean
  close: number
  changePct: number
}) {
  const formatted = Number.isFinite(close) ? VI_PRICE_2DEC_FORMATTER.format(close) : "—"
  return (
    <div className="inline-flex items-center justify-end gap-2 whitespace-nowrap tnum">
      {top5Signal && marketRegimeUp && (
        <span
          title="Thuộc Top-5 điểm R2 vượt cổng kiểm định OOS 2026 (khung 20 phiên, vượt trội VN-Index +2.09%, Bonferroni p = 0.0002)."
          className="inline-flex items-center gap-1 rounded-[4px] bg-teal/12 px-1.5 py-0.5 text-[10.5px] font-semibold text-teal"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-teal" aria-hidden />
          OOS 20P
        </span>
      )}
      <span className="font-mono text-[13px] font-semibold text-ink">{formatted}</span>
      <DeltaChip value={changePct} />
    </div>
  )
}

export function SuperStocksSpotlight({
  data,
  loading,
}: {
  data?: SuperStocksPayload | null
  loading?: boolean
}) {
  return <SuperStocksTable data={data} loading={loading} showVolumeSurge />
}

const STRATEGY_TABS = [
  "Danh mục Siêu phẩm (Tích lũy & Dòng tiền)",
  "Danh mục Trading (Dẫn dắt Nén nền · 20P)",
]

function VsaMethodologyPopover({
  isTradingR2View,
  data,
  isQuietLeaderReady,
}: {
  isTradingR2View: boolean
  data?: SuperStocksPayload | null
  isQuietLeaderReady: boolean
}) {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false)
    }
    document.addEventListener("mousedown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("mousedown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [open])

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        aria-label="Phương pháp định lượng VSA và R2"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex h-8 items-center gap-1 rounded-[6px] px-2 text-[12px] font-medium transition-colors whitespace-nowrap ${
          open ? "bg-soft text-ink" : "text-secondary hover:bg-soft/75 hover:text-ink"
        }`}
      >
        <span className="font-mono text-[11px] text-muted" aria-hidden>
          ⓘ
        </span>
        <span>Phương pháp</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Chi tiết phương pháp định lượng"
          className="popover-enter absolute right-0 top-full mt-2 z-30 w-[340px] sm:w-[390px] rounded-[8px] border border-line-strong bg-surface shadow-[0_14px_34px_rgba(24,32,29,0.14)] divide-y divide-line text-left"
        >
          {isTradingR2View ? (
            <>
              <div className="px-4 py-3">
                <div className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted">
                  1 · Cổng lọc xu hướng Stage 2
                </div>
                <p className="mt-1 text-[12px] leading-relaxed text-secondary">
                  Chỉ xét mã HOSE có GTGD bình quân 20P{" "}
                  <span className="font-mono text-ink">≥ 3 tỷ đồng</span>, giá trên{" "}
                  <span className="font-mono text-ink">MA50 &amp; MA200</span>, tăng 5P{" "}
                  <span className="font-mono text-ink">&lt; +8%</span> và KL{" "}
                  <span className="font-mono text-ink">&lt; 1.8×MA10</span>.
                </p>
              </div>
              <div className="px-4 py-3">
                <div className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted">
                  2 · Công thức Điểm R2 (0–100)
                </div>
                <div className="mt-1 inline-block rounded-[4px] bg-soft px-2 py-0.5 font-mono text-[10.5px] text-mineral">
                  25% Vị trí 60P + 25% BF20 + 25% Nén VCP + 25% ATR20 thấp
                </div>
              </div>
              <div className="px-4 py-3">
                <div className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted">
                  3 · Kiểm định OOS 2026 &amp; Cổng MA50
                </div>
                <p className="mt-1 text-[12px] leading-relaxed text-secondary">
                  Top-5 điểm R2 khi <span className="font-mono text-ink">VN-Index &gt; MA50</span> đạt alpha tương đối{" "}
                  <span className="font-mono text-gain">+2.09%</span> (20P, p = 0.0002). Tự khóa phòng thủ khi VN-Index dưới MA50.
                </p>
              </div>
            </>
          ) : (
            <>
              <div className="px-4 py-3">
                <div className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted">
                  1 · Cấu trúc nến VSA v2 (R · T · D)
                </div>
                <p className="mt-1 text-[12px] leading-relaxed text-secondary">
                  Quét 3 trụ cột 10 phiên: <strong className="text-ink">R</strong> (Rũ nến bóng dưới ≥ 50%),{" "}
                  <strong className="text-ink">T</strong> (Test cung KL ≤ 68% MA10),{" "}
                  <strong className="text-ink">D</strong> (Dòng tiền ≥ 1.45×MA10).{" "}
                  {isQuietLeaderReady
                    ? "Tín hiệu Mở mua định lượng dùng mô hình R2 tại tab Trading R2."
                    : ""}
                </p>
              </div>
              <div className="px-4 py-3">
                <div className="text-[10.5px] font-semibold uppercase tracking-[0.1em] text-muted">
                  2 · Nguồn dữ liệu Lực mua
                </div>
                <p className="mt-1 text-[12px] leading-relaxed text-secondary">
                  {data?.buyforceMethod === "order_flow_42d"
                    ? "Tỷ lệ mua/bán chủ động trực tiếp qua 42 phiên sổ lệnh DNSE."
                    : `Ước tính từ nến OHLC (70% BVC + 30% MFI14) trong thời gian tích lũy sổ lệnh DNSE (${data?.orderFlowSessions ?? 0}/${data?.orderFlowRequiredSessions ?? 42} phiên).`}
                </p>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

export function SuperStocksTable({
  data,
  loading,
  initialSector = "",
  showVolumeSurge = false,
  liveStocks,
  controlledStrategy,
  onSwitchStrategy,
}: {
  data?: SuperStocksPayload | null
  loading?: boolean
  initialSector?: string
  showVolumeSurge?: boolean
  liveStocks?: ApiMarketStock[]
  controlledStrategy?: "sieu_pham" | "trading"
  onSwitchStrategy?: (next: "sieu_pham" | "trading") => void
}) {
  const { snapshot: wsSnapshot, isLive: wsLive } = useRealtimeMarket(undefined, { tape: false, heatmap: false })
  const [strategyTab, setStrategyTab] = useState<string>(STRATEGY_TABS[0])
  const strategy = controlledStrategy ?? (strategyTab === STRATEGY_TABS[1] ? "trading" : "sieu_pham")
  const [quickFilter, setQuickFilter] = useState<string>("all")
  const [tradingFilter, setTradingFilter] = useState<"all" | "top5">("all")
  const [sectorFilter, setSectorFilter] = useState<string>(() => resolveThemeParam(initialSector))
  const [prevInitialSector, setPrevInitialSector] = useState<string>(initialSector)
  const [prevStrategy, setPrevStrategy] = useState<string>(strategy)
  const [searchQuery, setSearchQuery] = useState<string>("")
  const [page, setPage] = useState<number>(1)
  const [expandSurges, setExpandSurges] = useState<boolean>(false)
  const pageSize = 15

  if (initialSector !== prevInitialSector) {
    setPrevInitialSector(initialSector)
    setSectorFilter(resolveThemeParam(initialSector))
    setPage(1)
  }

  if (strategy !== prevStrategy) {
    setPrevStrategy(strategy)
    setPage(1)
  }

  const allItems = useMemo(() => {
    const base = Array.isArray(data?.items) ? data!.items! : []
    const streamList = liveStocks ?? wsSnapshot?.stocks
    if (!streamList || !streamList.length) return base

    const bySymbol = new Map<string, ApiMarketStock>()
    for (const st of streamList) {
      const sym = String(st.symbol ?? "").toUpperCase()
      if (sym) bySymbol.set(sym, st)
    }

    const session = computeTradingSession()

    return base.map((item) => {
      const live = bySymbol.get(item.code.toUpperCase())
      if (!live) return item
      const rawPrice = Number(live.price ?? 0)
      const closeK =
        rawPrice > 500
          ? Number((rawPrice / 1000).toFixed(2))
          : rawPrice > 0
            ? Number(rawPrice.toFixed(2))
            : item.close
      const rawChg = live.changePercent ?? live.change_pct
      const changePct =
        rawChg != null && Number.isFinite(Number(rawChg))
          ? Number(Number(rawChg).toFixed(2))
          : item.changePct
      const rawVol = Number(live.volume ?? 0)
      const effectiveFactor = isFreshSessionTick(live, session) ? session.projectionFactor : 1
      const predictVol = rawVol > 0 ? Math.round(rawVol * effectiveFactor) : item.predict_vol
      const volMa10 = Math.max(1, item.vol_ma10 ?? item.vol_ma20 ?? 1)
      const volMa10Excl = Math.max(1, item.vol_ma10_excl ?? volMa10)
      const predRounded = predictVol >= 1_000_000 ? Math.round(predictVol / 1000) * 1000 : predictVol
      const average = Math.round(((predRounded - volMa10) / volMa10) * 100)
      const surgePctExcl = Math.round(((predRounded - volMa10Excl) / volMa10Excl) * 100)
      return {
        ...item,
        close: closeK,
        changePct,
        predict_vol: predictVol,
        average,
        surge_pct_excl: surgePctExcl,
        tao_lap_surge: changePct > 0 && volMa10Excl >= 500_000 && surgePctExcl >= 160,
        trend_up: predRounded >= volMa10,
      }
    })
  }, [data, liveStocks, wsSnapshot?.stocks])

  const allVolumeSurges = useMemo(
    () =>
      allItems
        .filter((it) => {
          const surge = it.surge_pct_excl ?? it.average
          if (it.tao_lap_surge) return true
          return it.trend_up && surge >= 25 && it.tien_ap_dao >= 50 && it.changePct > 0
        })
        .sort((a, b) => {
          if (Boolean(b.tao_lap_surge) !== Boolean(a.tao_lap_surge)) {
            return b.tao_lap_surge ? 1 : -1
          }
          return (b.surge_pct_excl ?? b.average) - (a.surge_pct_excl ?? a.average)
        }),
    [allItems],
  )

  const displayedSurges = useMemo(
    () => (expandSurges ? allVolumeSurges : allVolumeSurges.slice(0, 12)),
    [allVolumeSurges, expandSurges],
  )

  const isQuietLeaderReady = data?.tradingModel === "quiet_leader_r2_20d"
  const marketRegimeUp = Boolean(data?.marketRegimeUp)
  const isTradingR2View = strategy === "trading" && isQuietLeaderReady
  const effectiveTradingFilter: "all" | "top5" = marketRegimeUp ? tradingFilter : "all"

  const itemsWithTheme = useMemo(
    () =>
      allItems.map((it) => ({
        ...it,
        sector: getCachedSuperStockTheme(it.code, it.sector),
      })),
    [allItems],
  )

  const tradingEligibleItems = useMemo(
    () =>
      itemsWithTheme
        .filter((it) => it.trading_score != null && Number.isFinite(it.trading_score))
        .sort((a, b) => {
          if (marketRegimeUp) {
            const sigDiff = Number(Boolean(b.trading_top5_signal)) - Number(Boolean(a.trading_top5_signal))
            if (sigDiff !== 0) return sigDiff
          }
          const diff = (b.trading_score ?? -1) - (a.trading_score ?? -1)
          return diff !== 0 ? diff : a.code.localeCompare(b.code)
        }),
    [itemsWithTheme, marketRegimeUp],
  )

  const tradingRankMap = useMemo(() => {
    const map = new Map<string, number>()
    tradingEligibleItems.forEach((it, idx) => map.set(it.code, idx + 1))
    return map
  }, [tradingEligibleItems])

  const sectorOptions = useMemo<SelectOption[]>(() => {
    const source = isTradingR2View ? tradingEligibleItems : itemsWithTheme
    const counts = new Map<string, number>()
    source.forEach((it) => {
      if (it.sector) counts.set(it.sector, (counts.get(it.sector) ?? 0) + 1)
    })
    const sorted = Array.from(counts.entries()).sort((a, b) =>
      formatSectorName(a[0]).localeCompare(formatSectorName(b[0]), "vi"),
    )
    return [
      { value: "", label: `Tất cả chủ đề (${sorted.length})`, meta: `${source.length}` },
      ...sorted.map(([sec, count]) => ({
        value: sec,
        label: formatSectorName(sec),
        meta: `${count}`,
      })),
    ]
  }, [itemsWithTheme, tradingEligibleItems, isTradingR2View])

  const stats = useMemo(() => {
    const moMuaCount = allItems.filter((i) => i.mo_mua).length
    const comboCount = allItems.filter((i) => i.ru_nen && i.test_cung && i.dong_tien).length
    const ruNenCount = allItems.filter((i) => i.ru_nen).length
    const testCungCount = allItems.filter((i) => i.test_cung).length
    const dongTienCount = allItems.filter((i) => i.dong_tien).length
    const taoLapCount = allVolumeSurges.length
    const tradingEligibleCount = tradingEligibleItems.length
    const tradingTop5Count = tradingEligibleItems.filter((i) => i.trading_top5_signal && marketRegimeUp).length
    return {
      moMuaCount,
      comboCount,
      ruNenCount,
      testCungCount,
      dongTienCount,
      taoLapCount,
      tradingEligibleCount,
      tradingTop5Count,
    }
  }, [allItems, allVolumeSurges.length, tradingEligibleItems, marketRegimeUp])

  const isVsaMoMuaLocked = data?.vsaVersion === "v2" && data?.signalTier !== "validated"

  const effectiveSectorFilter = useMemo(() => {
    if (!sectorFilter) return ""
    return sectorOptions.some((opt) => opt.value === sectorFilter) ? sectorFilter : ""
  }, [sectorFilter, sectorOptions])

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toUpperCase()
    if (isTradingR2View) {
      return tradingEligibleItems.filter((item) => {
        if (effectiveSectorFilter && item.sector !== effectiveSectorFilter) return false
        if (q && !item.code.toUpperCase().includes(q) && !item.name.toUpperCase().includes(q)) return false
        if (effectiveTradingFilter === "top5" && !item.trading_top5_signal) return false
        return true
      })
    }

    const list = itemsWithTheme.filter((item) => {
      if (effectiveSectorFilter && item.sector !== effectiveSectorFilter) return false
      if (q && !item.code.toUpperCase().includes(q) && !item.name.toUpperCase().includes(q)) return false
      if (quickFilter === "mo_mua" && !item.mo_mua) return false
      if (quickFilter === "tao_lap" && !(item.tao_lap_surge || (item.trend_up && (item.surge_pct_excl ?? item.average) >= 25 && item.tien_ap_dao >= 50 && item.changePct > 0))) return false
      if (quickFilter === "ru_nen" && !item.ru_nen) return false
      if (quickFilter === "test_cung" && !item.test_cung) return false
      if (quickFilter === "dong_tien" && !item.dong_tien) return false
      if (quickFilter === "full_combo" && !(item.ru_nen && item.test_cung && item.dong_tien)) return false
      return true
    })

    if (quickFilter === "tao_lap") {
      return list.toSorted((a, b) => (b.surge_pct_excl ?? b.average) - (a.surge_pct_excl ?? a.average))
    }
    if (strategy === "trading") {
      return list.toSorted((a, b) => (b.bottom_score ?? 0) - (a.bottom_score ?? 0))
    }
    return list.toSorted((a, b) => (b.vsa_score ?? 0) - (a.vsa_score ?? 0))
  }, [
    itemsWithTheme,
    tradingEligibleItems,
    isTradingR2View,
    effectiveTradingFilter,
    effectiveSectorFilter,
    searchQuery,
    quickFilter,
    strategy,
  ])

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / pageSize))
  const currentPage = Math.min(page, totalPages)
  const pagedItems = filteredItems.slice((currentPage - 1) * pageSize, currentPage * pageSize)

  const isRealtimeActive = Boolean(
    (wsLive || data?.quoteSource === "redis-dnse-live") && computeTradingSession().isTradingSession,
  )
  const tradingLocked = strategy === "trading" && data?.vsaVersion === "v2" && !isQuietLeaderReady

  const switchToStrategy = (next: "sieu_pham" | "trading") => {
    if (onSwitchStrategy) {
      onSwitchStrategy(next)
    } else {
      setStrategyTab(next === "trading" ? STRATEGY_TABS[1] : STRATEGY_TABS[0])
    }
    setPage(1)
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-surface">
      {showVolumeSurge && displayedSurges.length > 0 && (
        <div className="border-b border-line bg-surface">
          <div className="px-5 py-3 border-b border-line/70 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h3 className="text-[13.5px] font-semibold text-ink tracking-tight">
                Tạo lập đẩy giá · Đột biến khối lượng dự kiến
              </h3>
              <span className="font-mono text-[11px] text-muted tnum">
                {displayedSurges.length}/{allVolumeSurges.length} mã
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <Intraday15mCountdown />
              <button
                type="button"
                onClick={() => {
                  const isFilteringSurge = !isTradingR2View && quickFilter === "tao_lap"
                  if (isTradingR2View) {
                    switchToStrategy("sieu_pham")
                    setQuickFilter("tao_lap")
                  } else {
                    setQuickFilter(isFilteringSurge ? "all" : "tao_lap")
                  }
                  setPage(1)
                }}
                className="text-[11.5px] font-medium text-mineral hover:underline"
              >
                {!isTradingR2View && quickFilter === "tao_lap"
                  ? `Đang lọc ${allVolumeSurges.length} mã ✓`
                  : `Lọc ${allVolumeSurges.length} mã xuống bảng ↓`}
              </button>
              {allVolumeSurges.length > 12 && (
                <button
                  type="button"
                  onClick={() => setExpandSurges((v) => !v)}
                  className="font-mono text-[11px] font-medium text-muted hover:text-ink"
                >
                  {expandSurges ? "Thu gọn" : `Mở tất cả (${allVolumeSurges.length})`}
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 divide-x divide-y divide-line/70 max-h-[240px] overflow-y-auto overscroll-contain">
            {displayedSurges.map((item) => (
              <Link
                key={item.code}
                to={`/stock/${encodeURIComponent(item.code)}`}
                className="px-4 py-2.5 hover:bg-paper/75 transition-colors flex items-center justify-between gap-2 min-w-0"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[13px] font-semibold text-ink">{item.code}</span>
                    <span className="font-mono text-[10.5px] text-gain tnum">
                      +{item.changePct.toFixed(1)}%
                    </span>
                  </div>
                  <div className="text-[10.5px] text-muted truncate mt-0.5">
                    {formatShortSectorName(item.sector)}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-mono text-[12px] font-semibold text-gain tnum whitespace-nowrap">
                    +{(item.surge_pct_excl ?? item.average).toFixed(0)}% KL
                  </div>
                  <div className="font-mono text-[10.5px] text-secondary tnum mt-0.5 whitespace-nowrap">
                    {formatCompactVol(item.predict_vol)}
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </div>
      )}

      {!controlledStrategy && (
        <div className="px-5 pt-2 border-b border-line bg-surface">
          <Tabs
            tabs={STRATEGY_TABS}
            active={strategyTab}
            onChange={(t) => {
              setStrategyTab(t)
              setPage(1)
            }}
          />
        </div>
      )}

      {/* Flat Frameless Sub-Toolbar (44px) */}
      {!tradingLocked && (
        <div className="px-5 min-h-[44px] border-b border-line/80 bg-surface flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 shrink-0">
          {!isTradingR2View ? (
            <div
              className="flex flex-wrap items-center gap-1 py-1.5"
              role="tablist"
              aria-label="Bộ lọc nhanh tín hiệu VSA"
            >
              {(
                [
                  { key: "all", label: "Tất cả", count: itemsWithTheme.length },
                  ...(!isVsaMoMuaLocked ? [{ key: "mo_mua", label: "Mở mua", count: stats.moMuaCount }] : []),
                  { key: "tao_lap", label: "Đột biến KL", count: stats.taoLapCount },
                  { key: "ru_nen", label: "Rũ nến", count: stats.ruNenCount },
                  { key: "test_cung", label: "Test cung", count: stats.testCungCount },
                  { key: "dong_tien", label: "Dòng tiền", count: stats.dongTienCount },
                  ...(stats.comboCount > 0
                    ? [{ key: "full_combo", label: "Hội tụ 3/3", count: stats.comboCount }]
                    : []),
                ]
              ).map((chip) => {
                const isActive = quickFilter === chip.key
                return (
                  <button
                    key={chip.key}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => {
                      setQuickFilter(isActive && chip.key !== "all" ? "all" : chip.key)
                      setPage(1)
                    }}
                    className={`h-7 px-2.5 rounded-[6px] border inline-flex items-center gap-1.5 text-[12px] transition-colors whitespace-nowrap ${
                      isActive
                        ? "pill-active-tone font-medium"
                        : "border-transparent text-secondary hover:bg-soft hover:text-ink"
                    }`}
                  >
                    <span>{chip.label}</span>
                    <span
                      className={`font-mono text-[11px] tnum ${
                        isActive ? "opacity-75" : "text-muted"
                      }`}
                    >
                      {chip.count}
                    </span>
                  </button>
                )
              })}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3 py-1.5">
              <div
                className="flex items-center gap-1"
                role="tablist"
                aria-label="Bộ lọc chế độ Trading R2"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveTradingFilter === "all"}
                  onClick={() => {
                    setTradingFilter("all")
                    setPage(1)
                  }}
                  className={`h-7 px-2.5 rounded-[6px] border inline-flex items-center gap-1.5 text-[12px] transition-colors whitespace-nowrap ${
                    effectiveTradingFilter === "all"
                      ? "pill-active-tone font-medium"
                      : "border-transparent text-secondary hover:bg-soft hover:text-ink"
                  }`}
                >
                  <span>Vượt cổng Stage 2</span>
                  <span
                    className={`font-mono text-[11px] tnum ${
                      effectiveTradingFilter === "all" ? "opacity-75" : "text-muted"
                    }`}
                  >
                    {stats.tradingEligibleCount}
                  </span>
                </button>

                {marketRegimeUp && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={effectiveTradingFilter === "top5"}
                    onClick={() => {
                      setTradingFilter(effectiveTradingFilter === "top5" ? "all" : "top5")
                      setPage(1)
                    }}
                    className={`h-7 px-2.5 rounded-[6px] inline-flex items-center gap-1.5 text-[12px] transition-colors whitespace-nowrap ${
                      effectiveTradingFilter === "top5"
                        ? "bg-teal text-white font-medium"
                        : "text-teal hover:bg-teal/10"
                    }`}
                  >
                    <span>Tín hiệu OOS 20P</span>
                    <span className="font-mono text-[11px] tnum">{stats.tradingTop5Count}</span>
                  </button>
                )}
              </div>

              <span className="h-3.5 w-px bg-line hidden sm:inline-block" aria-hidden="true" />

              <span className="inline-flex items-center gap-1.5 text-[12px] text-secondary">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    marketRegimeUp ? "bg-gain" : "bg-muted"
                  }`}
                  aria-hidden
                />
                {marketRegimeUp
                  ? "VN-Index > MA50 · Mở Top-5 OOS 20P"
                  : data?.vsaStale
                    ? `Dữ liệu ${formatDateVi(data.vsaAsOf)} chờ đồng bộ · Khóa mở mua`
                    : "VN-Index ≤ MA50 · Chế độ Phòng thủ (khóa nhãn mở mua OOS 20P)"}
              </span>
            </div>
          )}

          {/* Right Inline Controls */}
          <div className="flex flex-wrap items-center gap-2 py-1.5">
            <div className="relative w-44 sm:w-52">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value)
                  setPage(1)
                }}
                placeholder="Tìm mã hoặc tên…"
                aria-label="Tìm mã hoặc tên doanh nghiệp"
                className="h-7.5 w-full rounded-[6px] bg-soft/75 hover:bg-soft focus:bg-surface pl-2.5 pr-7 text-[12px] text-ink outline-none ring-1 ring-transparent focus:ring-ink/25 transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label="Xóa từ khóa tìm kiếm"
                  onClick={() => {
                    setSearchQuery("")
                    setPage(1)
                  }}
                  className="absolute right-1 top-1/2 -translate-y-1/2 grid h-5 w-5 place-items-center rounded text-muted hover:text-ink"
                >
                  ×
                </button>
              )}
            </div>

            <CustomSelect
              value={effectiveSectorFilter}
              onChange={(v) => {
                setSectorFilter(v)
                setPage(1)
              }}
              options={sectorOptions}
              ariaLabel="Lọc theo chủ đề ngành"
              align="right"
              className="w-52"
            />

            {(effectiveSectorFilter ||
              (!isTradingR2View && quickFilter !== "all") ||
              (isTradingR2View && effectiveTradingFilter !== "all") ||
              searchQuery) && (
              <button
                type="button"
                onClick={() => {
                  setSectorFilter("")
                  setQuickFilter("all")
                  setTradingFilter("all")
                  setSearchQuery("")
                  setPage(1)
                }}
                className="h-7.5 px-2 text-[11.5px] font-medium text-mineral hover:underline underline-offset-2 whitespace-nowrap"
              >
                Đặt lại
              </button>
            )}

            <VsaMethodologyPopover
              isTradingR2View={isTradingR2View}
              data={data}
              isQuietLeaderReady={isQuietLeaderReady}
            />
          </div>
        </div>
      )}

      {/* Full-Bleed Pure-White Edge-to-Edge Table */}
      <div className="flex-1 min-h-0 flex flex-col bg-surface">
        {loading && allItems.length === 0 ? (
          <div className="p-5 space-y-2.5">
            {Array.from({ length: 12 }).map((_, idx) => (
              <div key={idx} className="h-10 rounded-[5px] bg-soft/65 animate-pulse" />
            ))}
          </div>
        ) : tradingLocked ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-16 max-w-lg mx-auto space-y-3">
            <div className="text-[14px] font-semibold text-ink">Danh mục Bắt đáy tạm khóa</div>
            <p className="text-[12.5px] leading-relaxed text-secondary">
              Điểm bắt đáy cũ có kỳ vọng âm trong kiểm định ngoài mẫu (OOS 2026) nên đã được tắt ở VSA v2.
            </p>
            <Button size="sm" variant="secondary" onClick={() => switchToStrategy("sieu_pham")}>
              Chuyển sang Siêu phẩm VSA
            </Button>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-16 space-y-3">
            <div className="text-[14px] font-medium text-ink">
              {isTradingR2View && stats.tradingEligibleCount === 0
                ? "Chưa có cổ phiếu đạt đồng thời cổng Stage 2 (> MA50 & > MA200)"
                : "Không có cổ phiếu nào khớp bộ lọc đang chọn"}
            </div>
            {(effectiveSectorFilter || quickFilter !== "all" || searchQuery) && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setSectorFilter("")
                  setQuickFilter("all")
                  setTradingFilter("all")
                  setSearchQuery("")
                  setPage(1)
                }}
              >
                Đặt lại bộ lọc
              </Button>
            )}
          </div>
        ) : strategy === "sieu_pham" ? (
          <div className="flex-1 overflow-x-auto overscroll-x-contain">
            <table className="w-full min-w-[960px] text-[12px] border-separate border-spacing-0">
              <thead className="sticky top-0 z-10 bg-surface">
                <tr className="text-[11px] font-medium text-muted whitespace-nowrap">
                  <th className="pl-5 pr-3 py-2.5 text-left font-medium border-b border-line">
                    Mã / Chủ đề
                  </th>
                  <th className="px-3 py-2.5 text-right font-medium border-b border-line">
                    Giá · Biến động
                  </th>
                  <th className="px-3 py-2.5 text-left font-medium border-b border-line">
                    <VsaHeaderTip
                      label={data?.buyforceMethod === "order_flow_42d" ? "Lực mua (42P)" : "Lực mua"}
                      title={
                        data?.buyforceMethod === "order_flow_42d"
                          ? "Lực mua chủ động từ sổ lệnh DNSE (42 phiên)"
                          : "Lực mua ước tính từ nến OHLC"
                      }
                      formula={
                        data?.buyforceMethod === "order_flow_42d"
                          ? "Σ Mua chủ động / Σ Bán chủ động × 100%"
                          : "70% BVC(10P) + 30% MFI(14)"
                      }
                      detail="Đo áp lực mua tích lũy trong nền giá; vạch mảnh đánh dấu ngưỡng 50% và 75%."
                    />
                  </th>
                  <th className="px-3 py-2.5 text-left font-medium border-b border-line">
                    <VsaHeaderTip
                      label="Cấu trúc VSA (10P)"
                      title="Ma trận 3 trụ cột VSA (R · T · D)"
                      formula="R: Rũ nến | T: Test cung ≤68% | D: Pocket Pivot ≥1.45x"
                      detail="Hợp nhất 3 tín hiệu nến trong 10 phiên gần nhất. Di chuột để xem chi tiết kích hoạt."
                    />
                  </th>
                  <th className="px-3 py-2.5 text-left font-medium border-b border-line">
                    <VsaHeaderTip
                      label="Vị trí giá 60P"
                      title="Vị trí giá trong biên độ 60 phiên"
                      formula="(Close − Low_60P) / (High_60P − Low_60P)"
                      detail="Chấm tiến sát mép phải (≥75%) thể hiện cổ phiếu giữ giá gần đỉnh 3 tháng."
                    />
                  </th>
                  <th className="px-3 py-2.5 text-right font-medium border-b border-line">
                    Xu hướng 5P
                  </th>
                  <th className="px-3 py-2.5 text-right font-medium border-b border-line">
                    Tiền áp đảo
                  </th>
                  <th className="pl-3 pr-5 py-2.5 text-right font-medium border-b border-line">
                    KL dự kiến
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/65">
                {pagedItems.map((row, rowIdx) => (
                  <tr key={row.code} className="group hover:bg-paper/75 transition-colors">
                    <td className="pl-5 pr-3 py-2.5 whitespace-nowrap">
                      <Link
                        to={`/stock/${encodeURIComponent(row.code)}`}
                        className="inline-flex flex-col gap-0.5"
                      >
                        <span className="font-mono text-[13px] font-semibold text-ink group-hover:underline">
                          {row.code}
                        </span>
                        <SectorDotLabel sector={row.sector} />
                      </Link>
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-2">
                        <ExpectedBuyBadge
                          moMua={row.mo_mua}
                          close={row.close}
                          indicatorsMissing={Boolean(row.indicators_missing)}
                        />
                        <DeltaChip value={row.changePct} />
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <BuyforceCell value={row.avg_buyforce} method={row.buyforce_method} />
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <VsaStructureCell row={row} placeBelow={rowIdx < 2} />
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <RangeTrack60d value={row.pos_60d} />
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-[12px] tnum whitespace-nowrap">
                      {row.ret_5d != null && Number.isFinite(row.ret_5d) ? (
                        <span
                          className={
                            row.ret_5d > 0
                              ? "text-gain font-medium"
                              : row.ret_5d < 0
                                ? "text-loss"
                                : "text-secondary"
                          }
                        >
                          {row.ret_5d > 0 ? "+" : ""}
                          {row.ret_5d.toFixed(2)}%
                        </span>
                      ) : (
                        <span className="text-disabled">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-[12px] tnum whitespace-nowrap">
                      <span className={row.tien_ap_dao >= 55 ? "text-gain font-semibold" : "text-secondary"}>
                        {row.tien_ap_dao}%
                      </span>
                    </td>
                    <td className="pl-3 pr-5 py-2.5 text-right whitespace-nowrap">
                      <ExpectedVolCell
                        vol={row.predict_vol}
                        trendUp={row.trend_up}
                        average={row.average}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : isTradingR2View ? (
          <div className="flex-1 overflow-x-auto overscroll-x-contain">
            <table className="w-full min-w-[940px] text-[12px] border-separate border-spacing-0">
              <thead className="sticky top-0 z-10 bg-surface">
                <tr className="text-[11px] font-medium text-muted whitespace-nowrap">
                  <th className="pl-5 pr-3 py-2.5 text-left font-medium border-b border-line">
                    Hạng · Mã / Chủ đề
                  </th>
                  <th className="px-3 py-2.5 text-right font-medium border-b border-line">
                    Giá · Biến động
                  </th>
                  <th className="px-3 py-2.5 text-left font-medium w-[16%] border-b border-line">
                    <VsaHeaderTip
                      label="Điểm R2 (0–100)"
                      title="R2 Quiet Leader · Xếp hạng Dẫn dắt Nén nền"
                      formula="25% pos_60d + 25% BF20 + 25% (−ATR5/20) + 25% (−ATR20)"
                      detail="Xếp hạng phân vị 4 trụ cột trong nhóm đạt Stage 2. Rank IC OOS 2026 (20P) = +0.1603."
                    />
                  </th>
                  <th className="px-3 py-2.5 text-left font-medium border-b border-line">
                    <VsaHeaderTip
                      label="Vị trí giá 60P"
                      title="Vị trí giá trong biên độ 60 phiên"
                      formula="(Close − Low_60P) / (High_60P − Low_60P)"
                      detail="Đo sức mạnh giữ nền sát đỉnh 3 tháng."
                    />
                  </th>
                  <th className="px-3 py-2.5 text-left font-medium w-[15%] border-b border-line">
                    <VsaHeaderTip
                      label="Lực mua 20P"
                      title="Áp lực mua tích lũy 20 phiên"
                      formula="70% BVC(20P) + 30% MFI(14)"
                      detail="Ước lượng tỷ trọng khối lượng mua tích lũy qua 20 phiên."
                    />
                  </th>
                  <th className="px-3 py-2.5 text-right font-medium border-b border-line">
                    <VsaHeaderTip
                      label="Nén VCP"
                      title="Tỷ số co hẹp biến động"
                      formula="ATR(5) / ATR(20)"
                      detail="Tỷ số thấp (< 0.85x) chứng tỏ biên độ dao động đang nén chặt."
                    />
                  </th>
                  <th className="px-3 py-2.5 text-right font-medium border-b border-line">
                    <VsaHeaderTip
                      label="ATR20"
                      title="Biên độ thực trung bình 20 phiên"
                      formula="Mean(TrueRange / PrevClose, 20P)"
                      detail="Biến động thấp và ổn định giúp tối ưu lợi suất điều chỉnh rủi ro."
                    />
                  </th>
                  <th className="pl-3 pr-5 py-2.5 text-right font-medium border-b border-line">
                    KL dự kiến
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/65">
                {pagedItems.map((row) => {
                  const rank = tradingRankMap.get(row.code) ?? null
                  const isTop5 = rank !== null && rank <= 5
                  const isActiveTop5 = marketRegimeUp && Boolean(row.trading_top5_signal)
                  const isTight = row.atr5_to_atr20 != null && row.atr5_to_atr20 <= 0.85
                  return (
                    <tr key={row.code} className="group hover:bg-paper/75 transition-colors">
                      <td className="pl-5 pr-3 py-2.5 whitespace-nowrap">
                        <div className="flex items-center gap-3">
                          <span
                            className={`w-5 font-mono text-[11px] tnum ${
                              isActiveTop5
                                ? "text-teal font-semibold"
                                : isTop5
                                  ? "text-ink font-semibold"
                                  : "text-muted"
                            }`}
                          >
                            {rank !== null ? String(rank).padStart(2, "0") : "—"}
                          </span>
                          <Link
                            to={`/stock/${encodeURIComponent(row.code)}`}
                            className="inline-flex flex-col gap-0.5"
                          >
                            <span className="font-mono text-[13px] font-semibold text-ink group-hover:underline">
                              {row.code}
                            </span>
                            <SectorDotLabel sector={row.sector} />
                          </Link>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <TradingStatusPriceCell
                          top5Signal={Boolean(row.trading_top5_signal)}
                          marketRegimeUp={marketRegimeUp}
                          close={row.close}
                          changePct={row.changePct}
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <QuietLeaderScoreCell value={row.trading_score} />
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <RangeTrack60d value={row.pos_60d} />
                      </td>
                      <td className="px-3 py-2.5">
                        {row.buyforce_20d != null && Number.isFinite(row.buyforce_20d) ? (
                          <BuyforceCell
                            value={Math.round(row.buyforce_20d)}
                            method="ohlc_bvc_mfi_estimate"
                          />
                        ) : (
                          <span className="font-mono text-[11.5px] text-muted">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-[12px] tnum whitespace-nowrap">
                        {row.atr5_to_atr20 != null && Number.isFinite(row.atr5_to_atr20) ? (
                          <span className={isTight ? "text-teal font-semibold" : "text-secondary"}>
                            {row.atr5_to_atr20.toFixed(2)}x
                          </span>
                        ) : (
                          <span className="text-disabled">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-[12px] text-secondary tnum whitespace-nowrap">
                        {row.atr_20 != null && Number.isFinite(row.atr_20)
                          ? `${row.atr_20.toFixed(2)}%`
                          : "—"}
                      </td>
                      <td className="pl-3 pr-5 py-2.5 text-right whitespace-nowrap">
                        <ExpectedVolCell
                          vol={row.predict_vol}
                          trendUp={row.trend_up}
                          average={row.average}
                        />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="flex-1 overflow-x-auto overscroll-x-contain">
            <table className="w-full min-w-[880px] text-[12px] border-separate border-spacing-0">
              <thead className="sticky top-0 z-10 bg-surface">
                <tr className="text-[11px] font-medium text-muted whitespace-nowrap">
                  <th className="px-5 py-2.5 text-left font-medium border-b border-line">Mã / Chủ đề</th>
                  <th className="px-3 py-2.5 text-left font-medium w-[20%] border-b border-line">Lực mua</th>
                  <th className="px-3 py-2.5 text-center font-medium border-b border-line">RSI / MFI</th>
                  <th className="px-3 py-2.5 text-center font-medium border-b border-line">Tần suất nổ Vol</th>
                  <th className="px-3 py-2.5 text-right font-medium border-b border-line">Biên độ 20P</th>
                  <th className="px-3 py-2.5 text-right font-medium border-b border-line">KL tối đa</th>
                  <th className="px-3 py-2.5 text-right font-medium border-b border-line">Giá</th>
                  <th className="px-5 py-2.5 text-right font-medium border-b border-line">KL dự kiến</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/65">
                {pagedItems.map((row) => (
                  <tr key={row.code} className="group hover:bg-paper/75 transition-colors">
                    <td className="px-5 py-2.5">
                      <Link
                        to={`/stock/${encodeURIComponent(row.code)}`}
                        className="inline-flex flex-col gap-0.5"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[13px] font-semibold text-ink group-hover:underline">
                            {row.code}
                          </span>
                          <DeltaChip value={row.changePct} />
                        </div>
                        <SectorDotLabel sector={row.sector} />
                      </Link>
                    </td>
                    <td className="px-3 py-2.5">
                      <BuyforceCell value={row.avg_buyforce} method={row.buyforce_method} />
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono text-[11.5px] text-secondary tnum">
                      RSI {row.rsi != null ? row.rsi.toFixed(1) : "—"} · MFI{" "}
                      {row.mfi != null ? row.mfi.toFixed(0) : "—"}
                    </td>
                    <td className="px-3 py-2.5 text-center font-mono text-[11.5px] text-secondary">
                      {row.freq || "—"}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono font-medium text-ink tnum">
                      {row.avg_profit ?? 0}%
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-secondary tnum">
                      {row.max_buy.toLocaleString("vi-VN")}
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <ExpectedBuyBadge
                        moMua={row.mo_mua}
                        close={row.close}
                        indicatorsMissing={Boolean(row.indicators_missing)}
                      />
                    </td>
                    <td className="px-5 py-2.5 text-right">
                      <ExpectedVolCell
                        vol={row.predict_vol}
                        trendUp={row.trend_up}
                        average={row.average}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Frameless Bottom Status & Pagination Strip */}
        {!tradingLocked && allItems.length > 0 && (
          <div className="mt-auto px-5 py-2.5 border-t border-line bg-surface flex flex-wrap items-center justify-between gap-3 text-[12px] shrink-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="inline-flex items-center gap-2 font-mono text-[11.5px] text-secondary tnum">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isRealtimeActive ? "bg-gain pulse-subtle" : "bg-muted"
                  }`}
                />
                <span>
                  {isRealtimeActive ? "Trực tiếp HOSE" : `EOD ${formatDateVi(data?.asOf)}`}
                  {" · "}
                  {filteredItems.length > 0
                    ? `${(currentPage - 1) * pageSize + 1}–${Math.min(currentPage * pageSize, filteredItems.length)} / ${filteredItems.length} mã`
                    : "0 mã khớp"}
                  {filteredItems.length !==
                  (isTradingR2View ? tradingEligibleItems.length : itemsWithTheme.length)
                    ? ` (trên ${isTradingR2View ? tradingEligibleItems.length : itemsWithTheme.length})`
                    : ""}
                </span>
              </span>

              {!isTradingR2View && isVsaMoMuaLocked && isQuietLeaderReady && (
                <button
                  type="button"
                  onClick={() => switchToStrategy("trading")}
                  className="text-[11.5px] font-medium text-mineral hover:underline underline-offset-2 whitespace-nowrap"
                >
                  Xem {stats.tradingEligibleCount} mã Stage 2 (Trading R2) →
                </button>
              )}
            </div>

            {totalPages > 1 && (
              <div className="flex items-center gap-2">
                <span className="font-mono text-[11.5px] text-muted tnum mr-1">
                  Trang {currentPage}/{totalPages}
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={currentPage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  ← Trước
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={currentPage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Tiếp →
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * Dải chẩn đoán VSA & Dòng tiền trên trang chi tiết cổ phiếu /stock/[symbol]
 */
export function StockVsaStrip({ item }: { item?: SuperStockItem | null }) {
  if (!item) return null
  return (
    <Panel flush className="mb-4">
      <div className="px-5 py-3.5 border-b border-line flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[13.5px] font-semibold text-ink">
            Chẩn đoán cấu trúc VSA &amp; Dòng tiền ({item.code})
          </h3>
          <p className="text-[11.5px] text-muted">
            Mô tả cấu trúc nến 10–20 phiên (Lực mua ước tính OHLC, Rũ nến, Test cung ≤68% MA10, hạn mức 3.0% MA10).
          </p>
        </div>
        <ExpectedBuyBadge
          moMua={item.mo_mua}
          close={item.close}
          indicatorsMissing={Boolean(item.indicators_missing)}
        />
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 divide-x divide-y lg:divide-y-0 divide-line text-[12px]">
        <div className="px-4 py-3">
          <div className="text-[10.5px] uppercase tracking-wide text-muted">
            {item.buyforce_method === "order_flow_42d" ? "Lực mua chủ động" : "Lực mua ước tính"}
          </div>
          <div className="mt-1.5">
            <BuyforceCell value={item.avg_buyforce} method={item.buyforce_method} />
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[10.5px] uppercase tracking-wide text-muted">Rũ nến (10P)</div>
          <div className="mt-1.5">
            <VsaMetricBadgeInline ok={item.ru_nen} meta={item.ru_nen_meta} fallbackLabel="Đã rũ chân" tone="teal" />
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[10.5px] uppercase tracking-wide text-muted">Test cung (10P)</div>
          <div className="mt-1.5">
            <VsaMetricBadgeInline ok={item.test_cung} meta={item.test_cung_meta} fallbackLabel="Cạn cung" tone="mineral" />
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[10.5px] uppercase tracking-wide text-muted">Dòng tiền</div>
          <div className="mt-1.5">
            <VsaMetricBadgeInline ok={item.dong_tien} meta={item.dong_tien_meta} fallbackLabel="Tiền vào" tone="gain" />
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[10.5px] uppercase tracking-wide text-muted">Tiền áp đảo (20P)</div>
          <div className="mt-1 font-mono text-[15px] font-semibold text-ink tnum">
            {item.tien_ap_dao}%
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[10.5px] uppercase tracking-wide text-muted">KL mua tối đa</div>
          <div className="mt-1 font-mono text-[14px] font-medium text-ink tnum">
            {item.max_buy.toLocaleString("vi-VN")} CP
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="text-[10.5px] uppercase tracking-wide text-muted">KL khớp dự kiến</div>
          <div className="mt-1">
            <ExpectedVolCell vol={item.predict_vol} trendUp={item.trend_up} average={item.average} />
          </div>
        </div>
      </div>
    </Panel>
  )
}
