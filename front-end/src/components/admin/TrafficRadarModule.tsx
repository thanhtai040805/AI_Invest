"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import {
  Activity,
  AlertTriangle,
  Ban,
  Bot,
  CheckCircle2,
  Clock,
  Database,
  Globe,
  Laptop,
  MapPin,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Sparkles,
  Tablet,
  TrendingUp,
  UserCheck,
  Users,
  X,
} from "lucide-react"
import {
  adminApi,
  type BlockedIpItem,
  type TrafficCohortSummary,
  type TrafficRadarSnapshot,
  type UserJourneyResponse,
} from "@/lib/api/admin"
import {
  CobaltButton,
  CobaltPanel,
  CobaltSelect,
  PanelDataBoundary,
  StatusBadge,
} from "./AdminPrimitives"
import { CobeGeoGlobe } from "./CobeGeoGlobe"

const FEATURE_LABELS: Record<string, string> = {
  "/agent": "AI War Room (12 Agents)",
  "/trade": "Giao dịch & Biểu đồ",
  "/portfolio": "Danh mục & Sổ lệnh",
  "/research": "Hồ sơ Luận điểm",
  "/discovery": "Bộ lọc Cổ phiếu HOSE",
  "/sectors": "Dòng tiền & Bản đồ Ngành",
  "/login": "Trang Đăng nhập",
  "/signup": "Trang Đăng ký",
  "/": "Trang chủ",
}

const DEVICE_LABELS: Record<string, string> = {
  DESKTOP: "Máy tính",
  MOBILE: "Điện thoại",
  TABLET: "Máy tính bảng",
  BOT: "Bot / Script",
}

function formatIctTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

function formatIctDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(iso))
  } catch {
    return iso
  }
}

function DeviceIcon({ device }: { device: string }) {
  if (device === "MOBILE") return <Smartphone className="w-3.5 h-3.5 text-[#1E56D9]" />
  if (device === "TABLET") return <Tablet className="w-3.5 h-3.5 text-[#0E856F]" />
  if (device === "BOT") return <Bot className="w-3.5 h-3.5 text-[#DC2626]" />
  return <Laptop className="w-3.5 h-3.5 text-[#334155]" />
}

const BLOCK_TTL_OPTIONS: Array<{ minutes: 15 | 60 | 1440 | 10080; label: string; hint: string }> = [
  { minutes: 15, label: "15 phút", hint: "An toàn CGNAT VN" },
  { minutes: 60, label: "1 giờ", hint: "Chặn bot ngắn hạn" },
  { minutes: 1440, label: "24 giờ", hint: "IP quét liên tục" },
  { minutes: 10080, label: "7 ngày", hint: "Bot nước ngoài" },
]

function formatRemainingTtl(seconds: number): string {
  if (seconds <= 60) return `còn ${Math.max(1, seconds)} giây`
  const mins = Math.ceil(seconds / 60)
  if (mins < 60) return `còn ${mins} phút`
  const hrs = Math.floor(mins / 60)
  const remMins = mins % 60
  if (hrs < 24) return remMins > 0 ? `còn ${hrs}g ${remMins}p` : `còn ${hrs} giờ`
  const days = Math.floor(hrs / 24)
  const remHrs = hrs % 24
  return remHrs > 0 ? `còn ${days} ngày ${remHrs}g` : `còn ${days} ngày`
}

type CohortTierKey = "order" | "research" | "active" | "dormant"

const COHORT_TIER_META: Record<
  CohortTierKey,
  { fill: string; stroke: string; mutedStroke: string; description: string }
> = {
  order: {
    fill: "#0E856F",
    stroke: "#0E856F",
    mutedStroke: "#0E856F",
    description: "Nhà đầu tư đã phát sinh lệnh giao dịch trong kỳ",
  },
  research: {
    fill: "#1E56D9",
    stroke: "#1E56D9",
    mutedStroke: "#1E56D9",
    description: "Đã soi mã cổ phiếu, lọc cổ phiếu hoặc phân tích AI",
  },
  active: {
    fill: "#D97706",
    stroke: "#D97706",
    mutedStroke: "#D97706",
    description: "Đã đăng nhập / ghé xem trang nhưng chưa soi mã hay đặt lệnh",
  },
  dormant: {
    fill: "#EDF2F7",
    stroke: "#CBD5E1",
    mutedStroke: "#CBD5E1",
    description: "Tài khoản đã đăng ký nhưng chưa quay lại trong kỳ",
  },
}

/**
 * Hamilton largest-remainder allocation into exactly 100 geometric cells.
 * Guarantees any non-zero active cohort always receives at least 1 visible cell.
 */
function allocate100WaffleCells(
  tiers: TrafficCohortSummary["tiers"],
): Array<{ idx: number; col: number; row: number; tierKey: CohortTierKey }> {
  const total = tiers.reduce((acc, t) => acc + t.count, 0)
  if (total <= 0) {
    return Array.from({ length: 100 }, (_, idx) => ({
      idx,
      col: Math.floor(idx / 5),
      row: idx % 5,
      tierKey: "dormant" as const,
    }))
  }

  const exact = tiers.map((t) => (t.count / total) * 100)
  const counts = exact.map((val, i) => {
    const base = Math.floor(val)
    return tiers[i].count > 0 && base === 0 ? 1 : base
  })

  let sum = counts.reduce((a, b) => a + b, 0)
  if (sum < 100) {
    const remainders = exact
      .map((val, i) => ({ i, rem: val - Math.floor(val) }))
      .sort((a, b) => b.rem - a.rem)
    let ptr = 0
    while (sum < 100 && remainders.length > 0) {
      counts[remainders[ptr % remainders.length].i] += 1
      sum += 1
      ptr += 1
    }
  } else if (sum > 100) {
    while (sum > 100) {
      let maxIdx = -1
      let maxVal = 1
      for (let i = 0; i < counts.length; i += 1) {
        if (counts[i] > maxVal) {
          maxVal = counts[i]
          maxIdx = i
        }
      }
      if (maxIdx === -1) break
      counts[maxIdx] -= 1
      sum -= 1
    }
  }

  const flatKeys: CohortTierKey[] = []
  for (let i = 0; i < tiers.length; i += 1) {
    for (let k = 0; k < counts[i]; k += 1) {
      flatKeys.push(tiers[i].key)
    }
  }
  while (flatKeys.length < 100) flatKeys.push("dormant")

  // Column-major fill (20 columns x 5 rows): every full column = 5%, every 5 columns = 25%
  return Array.from({ length: 100 }, (_, idx) => ({
    idx,
    col: Math.floor(idx / 5),
    row: idx % 5,
    tierKey: flatKeys[idx],
  }))
}

/**
 * Visual 2 (Unique non-funnel, non-circular form):
 * 100-Cell Architectural Cohort Waffle Matrix (20x5 unit-dot grid) + Editorial Hero Activation Stat.
 * Validated CVD-safe 3-accent palette (#0E856F, #1E56D9, #D97706) + architectural slate neutral.
 */
function UserCohortWaffleChart({
  cohort,
  days,
}: {
  cohort: TrafficCohortSummary
  days: number
}) {
  const [hoveredTier, setHoveredTier] = useState<CohortTierKey | null>(null)
  const cells = useMemo(() => allocate100WaffleCells(cohort.tiers), [cohort.tiers])

  const tierMap = useMemo(() => {
    const m = new Map<CohortTierKey, TrafficCohortSummary["tiers"][number]>()
    for (const t of cohort.tiers) m.set(t.key, t)
    return m
  }, [cohort.tiers])

  const spotlightTier = useMemo(() => {
    if (hoveredTier) return tierMap.get(hoveredTier) ?? cohort.tiers[0]
    return (
      cohort.tiers.find((t) => t.key !== "dormant" && t.count > 0) ??
      cohort.tiers[cohort.tiers.length - 1]
    )
  }, [hoveredTier, tierMap, cohort.tiers])

  const dormantTier = tierMap.get("dormant")
  const orderTier = tierMap.get("order")
  const researchTier = tierMap.get("research")

  const diagnosticTakeaway = useMemo(() => {
    if (cohort.totalRegistered === 0) {
      return "Chưa có tài khoản đăng ký trong hệ thống để tính độ sâu tương tác."
    }
    if ((dormantTier?.sharePct ?? 0) >= 60) {
      return `${dormantTier?.count ?? 0}/${cohort.totalRegistered} tài khoản (${dormantTier?.sharePct ?? 0}%) chưa quay lại trong ${days} ngày — điểm ưu tiên nhất là kéo người dùng cũ quay lại.`
    }
    if ((orderTier?.count ?? 0) === 0 && (researchTier?.count ?? 0) > 0) {
      return `${researchTier?.count ?? 0} tài khoản đã soi mã & dùng AI nhưng chưa phát sinh lệnh đặt — nên kiểm tra điểm ma sát ở luồng đặt lệnh.`
    }
    return `${cohort.activationRatePct}% tài khoản đã hoạt động trong ${days} ngày · ${cohort.aiAdoptionOfActivePct}% nhóm hoạt động đã sử dụng phân tích AI / soi mã.`
  }, [cohort, dormantTier, orderTier, researchTier, days])

  return (
    <div className="space-y-3">
      {/* Editorial Hero Activation Row (Proportional figure — no tabular-nums on hero per dataviz spec) */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-baseline gap-2.5">
          <span className="text-[30px] font-bold tracking-tight text-[#0F172A] leading-none">
            {cohort.activationRatePct}%
          </span>
          <div className="leading-tight">
            <div className="text-[12px] font-semibold text-[#0F172A]">
              tài khoản đã kích hoạt ({cohort.activatedCount}/{cohort.totalRegistered})
            </div>
            <div className="text-[11px] text-[#64748B]">
              +{cohort.newUsersPeriod} tài khoản mới · ~{cohort.guestSessionsEstimate} phiên khách vãng lai
            </div>
          </div>
        </div>

        {/* Dynamic Hover / Focus Spotlight Pill (strict ink typography + swatch identity) */}
        {spotlightTier && (
          <div className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1.5 text-right min-w-[190px]">
            <div className="flex items-center justify-end gap-1.5 text-[11px] font-semibold text-[#0F172A]">
              <span
                className="w-2.5 h-2.5 rounded-[3px] shrink-0 border"
                style={{
                  backgroundColor: COHORT_TIER_META[spotlightTier.key].fill,
                  borderColor: COHORT_TIER_META[spotlightTier.key].stroke,
                }}
              />
              <span>{spotlightTier.label}</span>
            </div>
            <div className="font-mono text-[11px] text-[#475569] tabular-nums mt-0.5">
              <strong className="text-[#0F172A]">{spotlightTier.count.toLocaleString("vi-VN")}</strong> tài khoản ({spotlightTier.sharePct}%)
            </div>
          </div>
        )}
      </div>

      {/* Precision 20x5 Geometric Unit-Dot Cohort Waffle Matrix (100 cells = 100%) */}
      <div className="rounded-[6px] border border-[#E2E8F0] bg-white px-3 pt-3 pb-2">
        <svg
          viewBox="0 0 600 138"
          className="w-full h-auto block select-none"
          role="img"
          aria-label={`Bản đồ 100 ô độ sâu tương tác của ${cohort.totalRegistered} tài khoản trong ${days} ngày`}
        >
          {cells.map((cell) => {
            const meta = COHORT_TIER_META[cell.tierKey]
            const isSpotlight = hoveredTier === cell.tierKey
            const isDimmed = hoveredTier !== null && !isSpotlight
            const x = cell.col * 30 + 3
            const y = cell.row * 23 + 4
            return (
              <rect
                key={cell.idx}
                x={x}
                y={y}
                width={24}
                height={18}
                rx={4.5}
                fill={meta.fill}
                stroke={isSpotlight ? "#0F172A" : meta.mutedStroke}
                strokeWidth={isSpotlight ? 1.4 : cell.tierKey === "dormant" ? 0.85 : 0}
                opacity={isDimmed ? 0.22 : 1}
                className="cursor-pointer transition-all duration-150"
                onMouseEnter={() => setHoveredTier(cell.tierKey)}
                onMouseLeave={() => setHoveredTier(null)}
              >
                <title>
                  {`${tierMap.get(cell.tierKey)?.label ?? cell.tierKey}: ${tierMap.get(cell.tierKey)?.count ?? 0} tài khoản (${tierMap.get(cell.tierKey)?.sharePct ?? 0}%)`}
                </title>
              </rect>
            )
          })}

          {/* Subtle Quarter Scale Ticks (0%, 25%, 50%, 75%, 100%) — no heavy axes or dashed gridlines */}
          {[
            { pct: "0%", x: 15, anchor: "start" as const },
            { pct: "25%", x: 5 * 30, anchor: "middle" as const },
            { pct: "50%", x: 10 * 30, anchor: "middle" as const },
            { pct: "75%", x: 15 * 30, anchor: "middle" as const },
            { pct: "100%", x: 597, anchor: "end" as const },
          ].map((tick) => (
            <text
              key={tick.pct}
              x={tick.x}
              y={133}
              textAnchor={tick.anchor}
              fontSize="9.5"
              fill="#94A3B8"
              className="font-mono"
            >
              {tick.pct}
            </text>
          ))}
        </svg>
      </div>

      {/* Interactive Hairline 4-Tier Legend (strict ink tokens — color carried by swatch only) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
        {cohort.tiers.map((tier) => {
          const meta = COHORT_TIER_META[tier.key]
          const isActive = hoveredTier === tier.key
          return (
            <button
              key={tier.key}
              type="button"
              onMouseEnter={() => setHoveredTier(tier.key)}
              onMouseLeave={() => setHoveredTier(null)}
              onFocus={() => setHoveredTier(tier.key)}
              onBlur={() => setHoveredTier(null)}
              title={meta.description}
              className={`text-left px-2 py-1.5 rounded-[5px] border transition-colors ${
                isActive
                  ? "border-[#0F172A]/25 bg-[#F8FAFC]"
                  : "border-transparent hover:border-[#E2E8F0] hover:bg-[#F8FAFC]/70"
              }`}
            >
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-[#334155]">
                <span
                  className="w-2.5 h-2.5 rounded-[3px] shrink-0 border"
                  style={{ backgroundColor: meta.fill, borderColor: meta.stroke }}
                />
                <span className="truncate">{tier.shortLabel}</span>
              </div>
              <div className="mt-1 flex items-baseline gap-1.5 font-mono tabular-nums">
                <span className="text-[14px] font-bold text-[#0F172A]">
                  {tier.count.toLocaleString("vi-VN")}
                </span>
                <span className="text-[10.5px] text-[#64748B]">({tier.sharePct}%)</span>
              </div>
            </button>
          )
        })}
      </div>

      {/* 1-Line Plain-Vietnamese Diagnostic Insight */}
      <div className="pt-2 border-t border-[#F1F5F9] text-[11.5px] text-[#475569] flex items-center gap-2">
        <span className="w-1.5 h-1.5 rounded-full bg-[#1E56D9] shrink-0" />
        <span>{diagnosticTakeaway}</span>
      </div>

      <table className="sr-only">
        <caption>Độ sâu tương tác người dùng trong {days} ngày</caption>
        <thead>
          <tr>
            <th>Nhóm tương tác</th>
            <th>Số tài khoản</th>
            <th>Tỷ lệ</th>
          </tr>
        </thead>
        <tbody>
          {cohort.tiers.map((t) => (
            <tr key={t.key}>
              <td>{t.label}</td>
              <td>{t.count}</td>
              <td>{t.sharePct}%</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Visual 3 (Unique form): Dual-Ring Concentric Sunburst (Traffic Class + Device) & Browser Lollipop Bars. */
function TrafficSunburstChart({
  trafficClasses,
  devices,
  browsers,
}: {
  trafficClasses: Array<{ key: string; label: string; count: number }>
  devices: Array<{ key: string; count: number }>
  browsers: Array<{ key: string; count: number }>
}) {
  const [hoverInfo, setHoverInfo] = useState<{
    title: string
    count: number
    pct: string
    color: string
  } | null>(null)

  const totalClass = Math.max(1, trafficClasses.reduce((a, b) => a + b.count, 0))
  const totalDevice = Math.max(1, devices.reduce((a, b) => a + b.count, 0))
  const maxBrowser = Math.max(1, ...browsers.map((b) => b.count))
  const totalBrowser = Math.max(1, browsers.reduce((a, b) => a + b.count, 0))

  const buildRing = (
    items: Array<{ key: string; label: string; count: number; color: string }>,
    total: number,
    radius: number,
  ) => {
    const circ = 2 * Math.PI * radius
    let accOffset = 0
    return items
      .filter((it) => it.count > 0)
      .map((it) => {
        const frac = it.count / total
        const len = Math.max(4, frac * circ - 4)
        const dashOffset = -accOffset
        accOffset += frac * circ
        return {
          ...it,
          pct: (frac * 100).toFixed(1),
          dashArray: `${len} ${Math.max(0, circ - len)}`,
          dashOffset,
        }
      })
  }

  const classStyled = trafficClasses.map((seg) => ({
    key: seg.key,
    label:
      seg.key === "USER" ? "Đã đăng nhập" : seg.key === "GUEST" ? "Khách vãng lai" : "Bot / 429",
    count: seg.count,
    color: seg.key === "USER" ? "#0E856F" : seg.key === "GUEST" ? "#1E56D9" : "#DC2626",
  }))

  const deviceColorMap: Record<string, string> = {
    DESKTOP: "#334155",
    MOBILE: "#2563EB",
    TABLET: "#0D9488",
    BOT: "#F43F5E",
  }
  const deviceStyled = devices.slice(0, 4).map((d) => ({
    key: d.key,
    label: DEVICE_LABELS[d.key] ?? d.key,
    count: d.count,
    color: deviceColorMap[d.key] ?? "#64748B",
  }))

  const innerArcs = buildRing(classStyled, totalClass, 45)
  const outerArcs = buildRing(deviceStyled, totalDevice, 66)

  const browserColors = ["#1E56D9", "#0E856F", "#6366F1", "#DC2626", "#D97706"]

  return (
    <div className="space-y-3">
      {/* Top: Interactive Dual-Ring Radial Sunburst + Synced Legend */}
      <div className="flex flex-col sm:flex-row items-center gap-4">
        <div className="relative w-[164px] h-[164px] shrink-0">
          <svg
            viewBox="0 0 164 164"
            className="w-full h-full -rotate-90"
            role="img"
            aria-label="Biểu đồ vòng đồng tâm phân loại lưu lượng và thiết bị"
          >
            {/* Background tracks */}
            <circle cx="82" cy="82" r="66" fill="none" stroke="#F1F5F9" strokeWidth="10" />
            <circle cx="82" cy="82" r="45" fill="none" stroke="#F1F5F9" strokeWidth="14" />

            {/* Outer Ring: Devices */}
            {outerArcs.map((arc) => (
              <circle
                key={`out-${arc.key}`}
                cx="82"
                cy="82"
                r="66"
                fill="none"
                stroke={arc.color}
                strokeWidth={hoverInfo?.title === arc.label ? 12 : 9.5}
                strokeLinecap="round"
                strokeDasharray={arc.dashArray}
                strokeDashoffset={arc.dashOffset}
                className="cursor-pointer transition-all duration-200"
                opacity={hoverInfo && hoverInfo.title !== arc.label ? 0.35 : 0.92}
                onMouseEnter={() =>
                  setHoverInfo({
                    title: arc.label,
                    count: arc.count,
                    pct: arc.pct,
                    color: arc.color,
                  })
                }
                onMouseLeave={() => setHoverInfo(null)}
              />
            ))}

            {/* Inner Ring: Traffic Class */}
            {innerArcs.map((arc) => (
              <circle
                key={`in-${arc.key}`}
                cx="82"
                cy="82"
                r="45"
                fill="none"
                stroke={arc.color}
                strokeWidth={hoverInfo?.title === arc.label ? 16 : 13.5}
                strokeLinecap="butt"
                strokeDasharray={arc.dashArray}
                strokeDashoffset={arc.dashOffset}
                className="cursor-pointer transition-all duration-200"
                opacity={hoverInfo && hoverInfo.title !== arc.label ? 0.35 : 1}
                onMouseEnter={() =>
                  setHoverInfo({
                    title: arc.label,
                    count: arc.count,
                    pct: arc.pct,
                    color: arc.color,
                  })
                }
                onMouseLeave={() => setHoverInfo(null)}
              />
            ))}
          </svg>

          {/* Dynamic Center Readout */}
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-4">
            {hoverInfo ? (
              <>
                <span
                  className="font-mono text-[16px] font-bold leading-none tabular-nums"
                  style={{ color: hoverInfo.color }}
                >
                  {hoverInfo.pct}%
                </span>
                <span className="text-[10px] font-semibold text-[#0F172A] mt-1 leading-tight truncate max-w-[72px]">
                  {hoverInfo.title}
                </span>
                <span className="font-mono text-[9.5px] text-[#64748B]">
                  {hoverInfo.count.toLocaleString("vi-VN")} lượt
                </span>
              </>
            ) : (
              <>
                <span className="font-mono text-[18px] font-bold text-[#0F172A] leading-none tabular-nums">
                  {trafficClasses.reduce((a, b) => a + b.count, 0).toLocaleString("vi-VN")}
                </span>
                <span className="text-[10px] text-[#64748B] mt-1">Tổng lượt</span>
              </>
            )}
          </div>
        </div>

        {/* Synced Dual Ring Legend */}
        <div className="flex-1 w-full space-y-2.5 text-[11.5px]">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] mb-1">
              Vòng trong · Phân loại
            </div>
            <div className="space-y-1">
              {classStyled.map((item) => {
                const pct = ((item.count / totalClass) * 100).toFixed(1)
                return (
                  <div
                    key={item.key}
                    onMouseEnter={() =>
                      setHoverInfo({ title: item.label, count: item.count, pct, color: item.color })
                    }
                    onMouseLeave={() => setHoverInfo(null)}
                    className="flex items-center justify-between px-1.5 py-0.5 rounded hover:bg-[#F8FAFC] cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5 text-[#0F172A] font-medium">
                      <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: item.color }} />
                      {item.label}
                    </span>
                    <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                      {item.count.toLocaleString("vi-VN")}{" "}
                      <span className="text-[10px] font-normal text-[#64748B]">({pct}%)</span>
                    </span>
                  </div>
                )
              })}
            </div>
          </div>

          <div className="pt-2 border-t border-[#F1F5F9]">
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#64748B] mb-1">
              Vòng ngoài · Thiết bị
            </div>
            <div className="grid grid-cols-2 gap-x-3 gap-y-1">
              {deviceStyled.map((d) => {
                const pct = ((d.count / totalDevice) * 100).toFixed(0)
                return (
                  <div
                    key={d.key}
                    onMouseEnter={() =>
                      setHoverInfo({ title: d.label, count: d.count, pct, color: d.color })
                    }
                    onMouseLeave={() => setHoverInfo(null)}
                    className="flex items-center justify-between text-[11px] hover:bg-[#F8FAFC] rounded px-1 py-0.5 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1 text-[#334155] truncate">
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: d.color }} />
                      {d.label}
                    </span>
                    <span className="font-mono font-semibold text-[#0F172A]">{d.count}</span>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Bottom: Browser Lollipop Proportional Sparkbars */}
      <div className="pt-2.5 border-t border-[#E2E8F0]">
        <div className="text-[10.5px] font-bold uppercase tracking-wider text-[#64748B] mb-2">
          Phân bổ Trình duyệt
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-2">
          {browsers.slice(0, 4).map((b, idx) => {
            const widthPct = Math.max(8, Math.round((b.count / maxBrowser) * 100))
            const sharePct = Math.round((b.count / totalBrowser) * 100)
            const barColor = browserColors[idx % browserColors.length]
            return (
              <div key={b.key} className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#334155] font-medium truncate">{b.key}</span>
                  <span className="font-mono text-[10.5px] text-[#0F172A] font-semibold tabular-nums">
                    {b.count} <span className="text-[#64748B] font-normal">({sharePct}%)</span>
                  </span>
                </div>
                <div className="relative h-1.5 w-full rounded-full bg-[#F1F5F9]">
                  <div
                    className="h-full rounded-full relative transition-all duration-500"
                    style={{ width: `${widthPct}%`, backgroundColor: barColor }}
                  >
                    <span
                      className="absolute right-0 top-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full ring-2 ring-white"
                      style={{ backgroundColor: barColor }}
                    />
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      <table className="sr-only">
        <caption>Phân loại lưu lượng, thiết bị và trình duyệt</caption>
        <thead>
          <tr>
            <th>Nhóm</th>
            <th>Số lượt</th>
          </tr>
        </thead>
        <tbody>
          {classStyled.map((c) => (
            <tr key={c.key}>
              <td>{c.label}</td>
              <td>{c.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Visual 4 (Unique form): Proportional Cobalt Mosaic Tile Map for Hot Stock Tickers. */
function HotTickersTileMap({
  tickers,
  topFeatures,
}: {
  tickers: Array<{ key: string; count: number }>
  topFeatures: Array<{ key: string; count: number }>
}) {
  const maxTicker = Math.max(1, ...tickers.map((t) => t.count))
  const totalFeatureHits = Math.max(1, topFeatures.reduce((a, b) => a + b.count, 0))

  return (
    <div className="space-y-4">
      <div>
        <div className="text-[11.5px] font-semibold text-[#334155] mb-2 flex items-center justify-between">
          <span>Cổ phiếu được nhà đầu tư soi nhiều nhất</span>
          <span className="font-mono text-[10.5px] text-[#64748B]">{tickers.length} mã nổi bật</span>
        </div>

        {tickers.length === 0 ? (
          <div className="rounded-[5px] border border-dashed border-[#CBD5E1] bg-[#F8FAFC] px-3 py-5 text-center text-[12px] text-[#64748B]">
            Chưa có lượt soi mã cổ phiếu mới trong khoảng thời gian đã chọn. Khi người dùng mở biểu đồ hoặc chi tiết mã, bản đồ nhiệt mã cổ phiếu sẽ tự hiển thị tại đây.
          </div>
        ) : (
          <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
            {tickers.slice(0, 12).map((t, idx) => {
              const intensity = t.count / maxTicker
              const isHero = idx < 2
              const bg =
                intensity >= 0.7
                  ? "bg-[#1E56D9] text-white border-[#1E56D9]"
                  : intensity >= 0.35
                    ? "bg-[#EFF4FF] text-[#1E3A8A] border-[#BFDBFE]"
                    : "bg-[#F8FAFC] text-[#0F172A] border-[#E2E8F0]"
              return (
                <div
                  key={t.key}
                  className={`rounded-[6px] border p-2.5 flex flex-col justify-between transition-transform duration-150 hover:-translate-y-0.5 ${bg} ${
                    isHero ? "sm:col-span-2" : ""
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono text-[14px] font-bold tracking-tight">{t.key}</span>
                    <TrendingUp className="w-3.5 h-3.5 opacity-75" />
                  </div>
                  <div className="mt-2 flex items-baseline justify-between gap-1">
                    <span className="font-mono text-[12px] font-semibold tabular-nums">
                      {t.count.toLocaleString("vi-VN")} lượt
                    </span>
                    <span className="text-[10px] opacity-75">#{idx + 1}</span>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Top Visited Features Pill Matrix */}
      <div className="pt-3 border-t border-[#E2E8F0]">
        <div className="text-[11.5px] font-semibold text-[#334155] mb-2">
          Khu vực / Tính năng thu hút người dùng nhất
        </div>
        {topFeatures.length === 0 ? (
          <div className="text-[12px] text-[#64748B]">Đang thu thập lượt ghé thăm các tính năng...</div>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {topFeatures.slice(0, 8).map((f) => {
              const pct = Math.round((f.count / totalFeatureHits) * 100)
              return (
                <div
                  key={f.key}
                  className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-[5px] border border-[#E2E8F0] bg-white text-[11.5px]"
                >
                  <span className="font-medium text-[#0F172A]">
                    {FEATURE_LABELS[f.key] ?? f.key}
                  </span>
                  <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-[#EFF4FF] text-[#1E56D9] font-semibold">
                    {f.count.toLocaleString("vi-VN")} ({pct}%)
                  </span>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

export function TrafficRadarModule({
  canReadIam = true,
  canManageIpBlock = true,
}: {
  canReadIam?: boolean
  canManageIpBlock?: boolean
}) {
  const [days, setDays] = useState<number>(7)
  const [filter, setFilter] = useState<"ALL" | "USER" | "GUEST" | "BOT_PROBE" | "FRICTION">("ALL")
  const [selectedCountry, setSelectedCountry] = useState<string>("ALL")
  const [focusCoords, setFocusCoords] = useState<[number, number] | null>([16.0544, 108.2022])
  const [data, setData] = useState<TrafficRadarSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // User Journey Timeline Inspector
  const [selectedUserId, setSelectedUserId] = useState<string>("")
  const [journey, setJourney] = useState<UserJourneyResponse | null>(null)
  const [loadedJourneyKey, setLoadedJourneyKey] = useState<string>("")

  // Temporary TTL IP Block State (Redis TTL — zero DB bloat)
  const [blockTarget, setBlockTarget] = useState<{
    mode: "knock" | "manual"
    ipHash?: string
    ipMasked?: string
    country?: string
    countryName?: string
  } | null>(null)
  const [blockRawIp, setBlockRawIp] = useState("")
  const [blockDurationMin, setBlockDurationMin] = useState<15 | 60 | 1440 | 10080>(60)
  const [blockReason, setBlockReason] = useState("")
  const [blockSubmitting, setBlockSubmitting] = useState(false)
  const [unblockingHash, setUnblockingHash] = useState<string | null>(null)
  const [blockNotice, setBlockNotice] = useState<{ tone: "good" | "crit"; text: string } | null>(null)

  const openBlockFromKnock = useCallback((ev: TrafficRadarSnapshot["recentKnocks"][number]) => {
    setBlockNotice(null)
    setBlockRawIp("")
    setBlockTarget({
      mode: "knock",
      ipHash: ev.ipHash,
      ipMasked: ev.ipMasked,
      country: ev.country,
      countryName: ev.countryName,
    })
    setBlockDurationMin(ev.country === "VN" ? 15 : 60)
    setBlockReason(
      ev.isSuspicious
        ? `Chặn tạm IP nghi vấn (${ev.label.slice(0, 80)})`
        : `Tạm khóa IP có hành vi bất thường (${ev.ipMasked})`,
    )
  }, [])

  const openManualBlock = useCallback(() => {
    setBlockNotice(null)
    setBlockRawIp("")
    setBlockTarget({ mode: "manual", country: "UNK", countryName: "Nhập thủ công" })
    setBlockDurationMin(15)
    setBlockReason("")
  }, [])

  const handleConfirmBlockIp = useCallback(async () => {
    if (!blockTarget) return
    const reasonTrim = blockReason.trim()
    if (reasonTrim.length < 4) {
      setBlockNotice({ tone: "crit", text: "Vui lòng nhập lý do chặn IP tối thiểu 4 ký tự." })
      return
    }
    if (blockTarget.mode === "manual" && !blockRawIp.trim()) {
      setBlockNotice({ tone: "crit", text: "Vui lòng nhập địa chỉ IPv4 hoặc IPv6 hợp lệ." })
      return
    }
    setBlockSubmitting(true)
    setBlockNotice(null)
    try {
      const res = await adminApi.blockTrafficIp({
        ...(blockTarget.mode === "manual"
          ? { rawIp: blockRawIp.trim() }
          : {
              ipHash: blockTarget.ipHash,
              ipMasked: blockTarget.ipMasked,
              country: blockTarget.country,
              countryName: blockTarget.countryName,
            }),
        durationMinutes: blockDurationMin,
        reason: reasonTrim,
      })
      setData((prev) => {
        if (!prev) return prev
        const activeSet = new Set(res.activeBans.map((b) => b.ipHash))
        return {
          ...prev,
          kpis: { ...prev.kpis, blockedIpsCount: res.activeBans.length },
          blockedIps: res.activeBans,
          recentKnocks: prev.recentKnocks.map((k) => ({
            ...k,
            isBlocked: activeSet.has(k.ipHash),
          })),
        }
      })
      const ttlLabel =
        BLOCK_TTL_OPTIONS.find((o) => o.minutes === blockDurationMin)?.label ?? `${blockDurationMin} phút`
      setBlockNotice({
        tone: "good",
        text: `Đã tạm chặn ${res.blocked.ipMasked} trong ${ttlLabel} (tự mở khi hết hạn · đã ghi Sổ cái SHA-256).`,
      })
      setBlockTarget(null)
      setBlockRawIp("")
      setBlockReason("")
    } catch (e: unknown) {
      const err = e as { message?: string }
      setBlockNotice({
        tone: "crit",
        text: err?.message ?? "Không thể chặn địa chỉ IP này.",
      })
    } finally {
      setBlockSubmitting(false)
    }
  }, [blockTarget, blockReason, blockRawIp, blockDurationMin])

  const handleUnblockIp = useCallback(async (ban: Pick<BlockedIpItem, "ipHash" | "ipMasked">) => {
    setUnblockingHash(ban.ipHash)
    setBlockNotice(null)
    try {
      const res = await adminApi.unblockTrafficIp(ban.ipHash)
      setData((prev) => {
        if (!prev) return prev
        const activeSet = new Set(res.activeBans.map((b) => b.ipHash))
        return {
          ...prev,
          kpis: { ...prev.kpis, blockedIpsCount: res.activeBans.length },
          blockedIps: res.activeBans,
          recentKnocks: prev.recentKnocks.map((k) => ({
            ...k,
            isBlocked: activeSet.has(k.ipHash),
          })),
        }
      })
      setBlockNotice({
        tone: "good",
        text: `Đã gỡ chặn IP ${ban.ipMasked} (đã ghi Sổ cái SHA-256).`,
      })
    } catch (e: unknown) {
      const err = e as { message?: string }
      setBlockNotice({
        tone: "crit",
        text: err?.message ?? "Không thể gỡ chặn IP.",
      })
    } finally {
      setUnblockingHash(null)
    }
  }, [])

  const loadRadar = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await adminApi.getTrafficRadar({
        days,
        filter,
        country: selectedCountry,
      })
      setData(res)
      if (canReadIam) {
        const activeUid =
          res.onlineSessions.find((s) => s.userId)?.userId ??
          res.selectableUsers[0]?.id ??
          ""
        if (activeUid) setSelectedUserId((prev) => prev || activeUid)
      }
    } catch (e: unknown) {
      const err = e as { message?: string }
      setError(err?.message ?? "Không thể tải dữ liệu Radar Lưu lượng.")
    } finally {
      setLoading(false)
    }
  }, [days, filter, selectedCountry, canReadIam])

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      try {
        const res = await adminApi.getTrafficRadar({
          days,
          filter,
          country: selectedCountry,
        })
        if (cancelled) return
        setData(res)
        setError(null)
        if (canReadIam) {
          const activeUid =
            res.onlineSessions.find((s) => s.userId)?.userId ??
            res.selectableUsers[0]?.id ??
            ""
          if (activeUid) setSelectedUserId((prev) => prev || activeUid)
        }
      } catch (e: unknown) {
        if (cancelled) return
        const err = e as { message?: string }
        setError(err?.message ?? "Không thể tải dữ liệu Radar Lưu lượng.")
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [days, filter, selectedCountry, canReadIam])

  // Gentle 15s live auto-refresh while tab is visible
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadRadar()
      }
    }, 15_000)
    return () => clearInterval(timer)
  }, [loadRadar])

  const activeJourneyKey = canReadIam && selectedUserId ? `${selectedUserId}:${days}` : ""
  const journeyLoading = Boolean(activeJourneyKey && loadedJourneyKey !== activeJourneyKey)

  useEffect(() => {
    if (!canReadIam || !selectedUserId) return
    let cancelled = false
    const reqKey = `${selectedUserId}:${days}`
    const run = async () => {
      try {
        const res = await adminApi.getUserJourney(selectedUserId, Math.max(days, 14))
        if (!cancelled) setJourney(res)
      } catch {
        if (!cancelled) setJourney(null)
      } finally {
        if (!cancelled) setLoadedJourneyKey(reqKey)
      }
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [canReadIam, selectedUserId, days])

  const handleSelectCountry = useCallback(
    (code: string) => {
      setSelectedCountry(code)
      if (code === "ALL") {
        setFocusCoords([16.0544, 108.2022])
        return
      }
      const hit = data?.countries.find((c) => c.code === code)
      if (hit) {
        setFocusCoords([hit.lat, hit.lng])
      }
    },
    [data],
  )

  const userSelectOptions = useMemo(
    () =>
      (data?.selectableUsers ?? []).map((u) => ({
        value: u.id,
        label: `${u.displayName} (${u.emailMask})`,
        hint: u.role,
      })),
    [data],
  )

  return (
    <PanelDataBoundary loading={loading && !data} error={error} onRetry={loadRadar}>
      {data && (
        <div className="space-y-4">
          {/* Header Command Bar */}
          <CobaltPanel
            refreshing={loading}
            className="admin-stagger-enter px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-[6px] bg-[#EFF4FF] text-[#1E56D9] grid place-items-center shrink-0">
                <Globe className="w-4 h-4" />
              </span>
              <div className="min-w-0">
                <div className="text-[14px] font-bold text-[#0F172A] flex items-center gap-2">
                  <span>Radar Lưu Lượng Toàn Cầu & Hành Vi Người Dùng</span>
                  <StatusBadge tone="good">
                    <Radio className="w-2.5 h-2.5 mr-1 inline" />
                    LIVE CLOUDFLARE EDGE
                  </StatusBadge>
                </div>
                <p className="text-[11.5px] text-[#64748B]">
                  Theo dõi trực tiếp ai đang gõ cửa, họ đến từ đâu, đang xem cổ phiếu gì — tự động chống phình DB (Ring Buffer RAM + Rollup + TTL {data.storageGuard.retentionDays} ngày)
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-[5px] border border-[#CBD5E1] bg-white p-0.5">
                {[
                  { v: 1, l: "24 giờ" },
                  { v: 7, l: "7 ngày" },
                  { v: 30, l: "30 ngày" },
                ].map((opt) => (
                  <button
                    key={opt.v}
                    type="button"
                    onClick={() => setDays(opt.v)}
                    className={`px-2.5 py-1 rounded-[4px] text-[11.5px] font-semibold transition-colors ${
                      days === opt.v
                        ? "bg-[#1E56D9] text-white"
                        : "text-[#475569] hover:text-[#0F172A]"
                    }`}
                  >
                    {opt.l}
                  </button>
                ))}
              </div>
              <CobaltButton variant="secondary" size="sm" onClick={() => void loadRadar()}>
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
                Làm mới
              </CobaltButton>
            </div>
          </CobaltPanel>

          {/* Row 1: HERO — 3D Cloudflare Dotted Globe (Left) + Live Presence & Geo Directory (Right) */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* Hero Visual 1: Interactive 3D WebGL Dotted Globe */}
            <CobaltPanel className="xl:col-span-5 p-4 flex flex-col justify-between bg-gradient-to-b from-white to-[#F8FAFC]">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-[13.5px] font-bold text-[#0F172A]">
                    Bản Đồ Cầu Truy Cập Thời Gian Thực
                  </h2>
                  <p className="text-[11.5px] text-[#64748B]">
                    Kéo chuột để xoay · Bấm quốc gia bên phải để phóng tới nguồn truy cập
                  </p>
                </div>
                <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-[#EFF4FF] text-[#1E56D9] font-semibold whitespace-nowrap shrink-0">
                  {data.kpis.countriesCount} quốc gia
                </span>
              </div>

              <div className="py-2 flex-1 flex items-center justify-center">
                <CobeGeoGlobe
                  markers={data.globeMarkers}
                  focusCoords={focusCoords}
                  selectedCode={selectedCountry}
                  onSelectCountry={handleSelectCountry}
                />
              </div>

              {/* Compact Anti-DB-Bloat Guarantee Strip */}
              <div className="mt-2 pt-2.5 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#475569]">
                <span className="inline-flex items-center gap-1.5 font-medium text-[#0E856F]">
                  <Database className="w-3.5 h-3.5" />
                  An toàn DB: ~{data.storageGuard.estimatedDbKb} KB ({data.storageGuard.rollupRows} rollup · {data.storageGuard.userEventRows} hành trình TTL {data.storageGuard.retentionDays}d)
                </span>
                <span className="font-mono text-[10.5px] text-[#64748B]">
                  RAM Buffer: {data.storageGuard.ringBufferUsed}/{data.storageGuard.ringBufferCap} ({data.storageGuard.ringBufferRamKb} KB)
                </span>
              </div>
            </CobaltPanel>

            {/* Hero Right: 4 KPIs + Country Focus Selector + Live Online Presence */}
            <div className="xl:col-span-7 flex flex-col gap-4 min-h-0">
              {/* KPI Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 shrink-0">
                <CobaltPanel className="p-3">
                  <div className="text-[11px] text-[#64748B] flex items-center justify-between">
                    <span>Đang Online</span>
                    <span className="w-2 h-2 rounded-full bg-[#0E856F] animate-pulse" />
                  </div>
                  <div className="mt-1 font-mono text-[22px] font-bold text-[#0E856F] tabular-nums">
                    {data.kpis.onlineNow}
                  </div>
                  <div className="text-[10.5px] text-[#64748B]">
                    {data.kpis.onlineAuthenticated} đã login · {data.kpis.socketConnections} socket
                  </div>
                </CobaltPanel>

                <CobaltPanel className="p-3">
                  <div className="text-[11px] text-[#64748B]">Lượt gõ cửa ({days}d)</div>
                  <div className="mt-1 font-mono text-[22px] font-bold text-[#1E56D9] tabular-nums">
                    {data.kpis.totalHitsPeriod.toLocaleString("vi-VN")}
                  </div>
                  <div className="text-[10.5px] text-[#64748B]">
                    {data.kpis.humanHitsPeriod.toLocaleString("vi-VN")} người dùng thật
                  </div>
                </CobaltPanel>

                <CobaltPanel className="p-3">
                  <div className="text-[11px] text-[#64748B]">Bot / Dò quét / 429</div>
                  <div className="mt-1 font-mono text-[22px] font-bold text-[#DC2626] tabular-nums">
                    {data.kpis.botProbesPeriod.toLocaleString("vi-VN")}
                  </div>
                  <div className="text-[10.5px] text-[#64748B]">
                    0 KB ghi vào DB (chỉ RAM)
                  </div>
                </CobaltPanel>

                <CobaltPanel className="p-3">
                  <div className="text-[11px] text-[#64748B]">Cảnh báo chậm / Lỗi</div>
                  <div className="mt-1 font-mono text-[22px] font-bold text-[#D97706] tabular-nums">
                    {data.kpis.frictionEventsPeriod.toLocaleString("vi-VN")}
                  </div>
                  <div className="text-[10.5px] text-[#64748B]">
                    HTTP 5xx, 429 hoặc &gt;1 giây
                  </div>
                </CobaltPanel>
              </div>

              {/* Split: Clickable Country Directory + Live Online Users (full-height flush scroll) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 flex-1 min-h-0">
                <CobaltPanel className="p-3.5 flex flex-col min-h-0">
                  <div className="flex items-center justify-between mb-2 shrink-0">
                    <h3 className="text-[12.5px] font-bold text-[#0F172A] inline-flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-[#1E56D9]" />
                      Nguồn truy cập theo Quốc gia
                    </h3>
                    {selectedCountry !== "ALL" && (
                      <button
                        type="button"
                        onClick={() => handleSelectCountry("ALL")}
                        className="text-[11px] font-medium text-[#1E56D9] hover:underline"
                      >
                        Bỏ lọc ({selectedCountry})
                      </button>
                    )}
                  </div>
                  <div className="relative flex-1 min-h-[280px]">
                    <div className="md:absolute md:inset-0 max-h-[320px] md:max-h-none overflow-y-auto overscroll-contain pr-1 space-y-1 [scrollbar-width:thin] [scrollbar-color:#CBD5E1_transparent]">
                      {data.countries.length === 0 ? (
                        <div className="py-6 text-center text-[12px] text-[#64748B]">
                          Đang lắng nghe tín hiệu địa lý từ Cloudflare (`CF-IPCountry`)...
                        </div>
                      ) : (
                        data.countries.map((c) => {
                          const active = selectedCountry === c.code
                          const subText =
                            c.onlineCount > 0
                              ? `${c.onlineCount} đang online${c.code === "VN" && c.cityLabel !== c.name ? ` · ${c.cityLabel.replace(", VN", "")}` : ""}`
                              : c.botHits > 0
                                ? `${c.botHits} bot / dò quét bị gắn cờ`
                                : c.pop
                                  ? `Cụm Cloudflare ${c.pop}`
                                  : "Lưu lượng hợp lệ"
                          const barColor =
                            c.tone === "crimson"
                              ? "rgba(220,38,38,0.08)"
                              : c.tone === "emerald"
                                ? "rgba(14,133,111,0.09)"
                                : "rgba(30,86,217,0.08)"
                          return (
                            <button
                              key={c.code}
                              type="button"
                              onClick={() => handleSelectCountry(active ? "ALL" : c.code)}
                              className={`relative w-full py-2 px-2.5 rounded-[5px] border flex items-center justify-between gap-2 text-left overflow-hidden transition-colors ${
                                active
                                  ? "border-[#1E56D9] bg-[#EFF4FF]/70"
                                  : "border-transparent hover:border-[#E2E8F0] hover:bg-[#F8FAFC]"
                              }`}
                            >
                              {/* Subtle proportional traffic share background bar */}
                              <span
                                aria-hidden="true"
                                className="pointer-events-none absolute inset-y-0 left-0 transition-all duration-300"
                                style={{
                                  width: `${Math.max(4, Math.min(100, c.sharePct))}%`,
                                  backgroundColor: barColor,
                                }}
                              />
                              <div className="relative z-10 min-w-0 flex items-center gap-2">
                                <span
                                  className={`w-2 h-2 rounded-full shrink-0 ${
                                    c.tone === "crimson"
                                      ? "bg-[#DC2626]"
                                      : c.tone === "emerald"
                                        ? "bg-[#0E856F]"
                                        : "bg-[#1E56D9]"
                                  }`}
                                />
                                <div className="min-w-0">
                                  <div className="text-[12px] font-semibold text-[#0F172A] truncate">
                                    {c.name}{" "}
                                    <span className="font-mono text-[10.5px] font-normal text-[#64748B]">
                                      ({c.code}{c.pop ? ` · ${c.pop}` : ""})
                                    </span>
                                  </div>
                                  <div
                                    className={`text-[10.5px] truncate ${
                                      c.botHits > 0 && c.onlineCount === 0
                                        ? "text-[#BE123C] font-medium"
                                        : c.onlineCount > 0
                                          ? "text-[#0E856F] font-medium"
                                          : "text-[#64748B]"
                                    }`}
                                  >
                                    {subText}
                                  </div>
                                </div>
                              </div>
                              <div className="relative z-10 text-right shrink-0">
                                <div className="font-mono text-[12px] font-bold text-[#0F172A] tabular-nums">
                                  {c.hits.toLocaleString("vi-VN")}
                                </div>
                                <div className="font-mono text-[10px] text-[#1E56D9]">{c.sharePct}%</div>
                              </div>
                            </button>
                          )
                        })
                      )}
                    </div>
                  </div>
                </CobaltPanel>

                {/* Live Online Presence Cards */}
                <CobaltPanel className="p-3.5 flex flex-col min-h-0">
                  <div className="flex items-center justify-between mb-2 shrink-0">
                    <h3 className="text-[12.5px] font-bold text-[#0F172A] inline-flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-[#0E856F]" />
                      Ai đang Online (5 phút gần nhất)
                    </h3>
                    <StatusBadge tone="good">{data.onlineSessions.length} phiên</StatusBadge>
                  </div>
                  <div className="relative flex-1 min-h-[280px]">
                    <div className="md:absolute md:inset-0 max-h-[320px] md:max-h-none overflow-y-auto overscroll-contain pr-1 space-y-2 [scrollbar-width:thin] [scrollbar-color:#CBD5E1_transparent]">
                      {data.onlineSessions.length === 0 ? (
                        <div className="py-6 text-center text-[12px] text-[#64748B]">
                          Chưa có phiên người dùng công khai nào trong 5 phút qua.
                        </div>
                      ) : (
                        data.onlineSessions.map((s) => (
                          <div
                            key={s.key}
                            className="rounded-[5px] border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-2 flex items-start justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <DeviceIcon device={s.device} />
                                <span className="text-[12px] font-semibold text-[#0F172A] truncate">
                                  {s.displayName}
                                </span>
                                {s.activeTicker && (
                                  <span className="px-1.5 py-0.5 rounded bg-[#1E56D9] text-white font-mono text-[10px] font-bold">
                                    {s.activeTicker}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-[#475569] truncate mt-0.5">
                                {s.currentLabel}
                              </div>
                              <div className="text-[10px] text-[#64748B] mt-0.5 font-mono">
                                {s.cityLabel} · {s.browser} · {s.activeMinutes}p
                              </div>
                            </div>
                            {s.userId && (
                              <button
                                type="button"
                                onClick={() => setSelectedUserId(s.userId!)}
                                className="shrink-0 text-[10.5px] font-semibold text-[#1E56D9] hover:underline"
                              >
                                Hành trình →
                              </button>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </CobaltPanel>
              </div>
            </div>
          </div>

          {/* Row 2: 100-Cell Architectural Cohort Waffle Matrix (Left) + Dual-Ring Concentric Sunburst (Right) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <CobaltPanel className="lg:col-span-7 p-4 flex flex-col justify-between">
              <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
                <div>
                  <h3 className="text-[13.5px] font-bold text-[#0F172A]">
                    Bản Đồ Độ Sâu Tương Tác Người Dùng
                  </h3>
                  <p className="text-[11.5px] text-[#64748B]">
                    Mỗi ô = 1% tổng tài khoản — tách rõ ai đang đặt lệnh, soi mã AI hay ngủ đông (rê chuột để soi)
                  </p>
                </div>
                <StatusBadge tone="cobalt">COHORT {days}D</StatusBadge>
              </div>
              {data.cohortSummary && (
                <UserCohortWaffleChart cohort={data.cohortSummary} days={days} />
              )}
            </CobaltPanel>

            {/* Visual 3 (Unique form): Dual-Ring Concentric Sunburst + Browser Lollipop Sparkbars */}
            <CobaltPanel className="lg:col-span-5 p-4 flex flex-col justify-between gap-3">
              <div>
                <h3 className="text-[13.5px] font-bold text-[#0F172A]">
                  Phân Loại Lưu Lượng &amp; Thiết Bị
                </h3>
                <p className="text-[11.5px] text-[#64748B]">
                  Biểu đồ vòng đồng tâm tách người thật, thiết bị và trình duyệt (rê chuột để soi)
                </p>
              </div>
              <TrafficSunburstChart
                trafficClasses={data.trafficClassBreakdown}
                devices={data.deviceBreakdown}
                browsers={data.browserBreakdown}
              />
            </CobaltPanel>
          </div>

          {/* Row 3: Hot Tickers Tile Mosaic (Left) + Plain-Vietnamese User Journey Timeline (Right) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <CobaltPanel className="lg:col-span-6 p-4">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h3 className="text-[13.5px] font-bold text-[#0F172A]">
                    Tâm Điểm Cổ Phiếu & Tính Năng ({days} ngày)
                  </h3>
                  <p className="text-[11.5px] text-[#64748B]">
                    Ô càng đậm màu &amp; lớn thể hiện mức độ quan tâm cao nhất của người dùng
                  </p>
                </div>
                <Sparkles className="w-4 h-4 text-[#1E56D9]" />
              </div>
              <HotTickersTileMap tickers={data.hotTickers} topFeatures={data.topFeatures} />
            </CobaltPanel>

            {/* Visual 5 (Unique form): User Journey Story Timeline */}
            <CobaltPanel className="lg:col-span-6 p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-[13.5px] font-bold text-[#0F172A] inline-flex items-center gap-1.5">
                    <UserCheck className="w-4 h-4 text-[#0E856F]" />
                    Hành Trình Chi Tiết Từng Người Dùng
                  </h3>
                  <p className="text-[11.5px] text-[#64748B]">
                    Dịch hoạt động thành tiếng Việt dễ hiểu (tự dọn sau {data.storageGuard.retentionDays} ngày)
                  </p>
                </div>
                {canReadIam && (
                  <div className="w-full sm:w-64">
                    <CobaltSelect
                      ariaLabel="Chọn người dùng để xem hành trình"
                      value={selectedUserId}
                      onChange={setSelectedUserId}
                      options={userSelectOptions}
                      searchable
                      placeholder="Chọn tài khoản..."
                    />
                  </div>
                )}
              </div>

              {!canReadIam ? (
                <div className="py-10 text-center text-[12px] text-[#64748B]">
                  Vai trò quản trị hiện tại không có quyền <code className="font-mono">iam:read</code> để xem hành trình chi tiết từng tài khoản.
                </div>
              ) : journeyLoading ? (
                <div className="py-10 text-center text-[12px] text-[#64748B]">
                  Đang tải dòng thời gian hành vi...
                </div>
              ) : !journey ? (
                <div className="py-10 text-center text-[12px] text-[#64748B]">
                  Chọn một tài khoản để xem họ đã làm gì trên AIInvest.
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="grid grid-cols-4 gap-2 text-center">
                    <div className="rounded-[5px] bg-[#F8FAFC] border border-[#E2E8F0] p-2">
                      <div className="font-mono text-[15px] font-bold text-[#0F172A]">{journey.stats.totalActions}</div>
                      <div className="text-[10px] text-[#64748B]">Hành động</div>
                    </div>
                    <div className="rounded-[5px] bg-[#F8FAFC] border border-[#E2E8F0] p-2">
                      <div className="font-mono text-[15px] font-bold text-[#1E56D9]">{journey.stats.activeDaysCount}</div>
                      <div className="text-[10px] text-[#64748B]">Ngày hoạt động</div>
                    </div>
                    <div className="rounded-[5px] bg-[#F8FAFC] border border-[#E2E8F0] p-2">
                      <div className="font-mono text-[15px] font-bold text-[#0E856F]">{journey.stats.ordersCount}</div>
                      <div className="text-[10px] text-[#64748B]">Lệnh đặt</div>
                    </div>
                    <div className="rounded-[5px] bg-[#F8FAFC] border border-[#E2E8F0] p-2">
                      <div className="font-mono text-[15px] font-bold text-[#7C3AED]">{journey.stats.aiRunsCount}</div>
                      <div className="text-[10px] text-[#64748B]">Lượt AI</div>
                    </div>
                  </div>

                  {journey.favoriteTickers.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="text-[#64748B]">Hay soi nhất:</span>
                      {journey.favoriteTickers.map((ft) => (
                        <span
                          key={ft.ticker}
                          className="px-2 py-0.5 rounded bg-[#EFF4FF] text-[#1E56D9] font-mono font-semibold"
                        >
                          {ft.ticker} ({ft.count})
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="max-h-[250px] overflow-y-auto pr-1 space-y-2 border-l-2 border-[#DBEAFE] ml-2 pl-3">
                    {journey.timeline.length === 0 ? (
                      <div className="text-[12px] text-[#64748B] py-4">
                        Tài khoản này chưa phát sinh hoạt động mới trong {journey.windowDays} ngày gần đây.
                      </div>
                    ) : (
                      journey.timeline.slice(0, 30).map((item) => {
                        const badgeTone =
                          item.category === "ORDER"
                            ? "good"
                            : item.category === "AI"
                              ? "cobalt"
                              : item.category === "TICKER"
                                ? "warn"
                                : "neutral"
                        return (
                          <div key={item.id} className="relative flex items-start justify-between gap-2 text-[12px]">
                            <span className="absolute -left-[17px] top-1.5 w-2 h-2 rounded-full bg-[#1E56D9] ring-2 ring-white" />
                            <div className="min-w-0">
                              <div className="font-medium text-[#0F172A]">{item.label}</div>
                              <div className="text-[10.5px] text-[#64748B] font-mono">
                                {formatIctDateTime(item.timestamp)}
                                {item.country ? ` · ${item.country}` : ""}
                                {item.device ? ` · ${DEVICE_LABELS[item.device] ?? item.device}` : ""}
                              </div>
                            </div>
                            <StatusBadge tone={badgeTone}>{item.category}</StatusBadge>
                          </div>
                        )
                      })
                    )}
                  </div>
                </div>
              )}
            </CobaltPanel>
          </div>

          {/* Row 4: Live "Ai đang gõ cửa?" Knock Feed + Temporary TTL IP Block Shield */}
          <CobaltPanel className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-[13.5px] font-bold text-[#0F172A] inline-flex items-center gap-1.5">
                  <Activity className="w-4 h-4 text-[#1E56D9]" />
                  Dòng Sự Kiện &ldquo;Ai Đang Gõ Cửa?&rdquo; &amp; Lá Chắn Chặn IP Tạm (TTL)
                </h3>
                <p className="text-[11.5px] text-[#64748B]">
                  Cập nhật tự động mỗi 15 giây · Chứa {data.storageGuard.ringBufferUsed}/{data.storageGuard.ringBufferCap} lượt gần nhất trong RAM · Chặn IP lưu Redis TTL (0 KB DB)
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { k: "ALL", l: "Tất cả" },
                    { k: "USER", l: "Người dùng thật" },
                    { k: "GUEST", l: "Khách vãng lai" },
                    { k: "BOT_PROBE", l: "Bot / Dò quét / 429" },
                    { k: "FRICTION", l: "Lỗi & Chậm (>1s)" },
                  ] as const
                ).map((pill) => (
                  <button
                    key={pill.k}
                    type="button"
                    onClick={() => setFilter(pill.k)}
                    className={`px-2.5 py-1 rounded-[5px] text-[11.5px] font-semibold border transition-colors ${
                      filter === pill.k
                        ? "bg-[#1E56D9] text-white border-[#1E56D9]"
                        : "bg-white text-[#475569] border-[#CBD5E1] hover:bg-[#F8FAFC]"
                    }`}
                  >
                    {pill.l}
                  </button>
                ))}
                {canManageIpBlock && (
                  <button
                    type="button"
                    onClick={openManualBlock}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[5px] text-[11.5px] font-semibold border border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C] hover:bg-[#FEE2E2] transition-colors"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    Chặn IP thủ công
                  </button>
                )}
              </div>
            </div>

            {/* Action feedback notice */}
            {blockNotice && (
              <div
                className={`rounded-[6px] border px-3 py-2 flex items-center justify-between gap-2 text-[11.5px] ${
                  blockNotice.tone === "good"
                    ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]"
                    : "border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]"
                }`}
              >
                <span className="inline-flex items-center gap-1.5 font-medium">
                  {blockNotice.tone === "good" ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  ) : (
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                  )}
                  {blockNotice.text}
                </span>
                <button
                  type="button"
                  onClick={() => setBlockNotice(null)}
                  className="opacity-70 hover:opacity-100"
                  aria-label="Đóng thông báo"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Inline Temporary TTL IP Block Composer */}
            {canManageIpBlock && blockTarget && (
              <div className="rounded-[6px] border border-[#FECACA] bg-[#FFFBFB] p-3.5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="w-7 h-7 rounded-[5px] bg-[#FEE2E2] text-[#DC2626] grid place-items-center shrink-0">
                      <Ban className="w-4 h-4" />
                    </span>
                    <div>
                      <div className="text-[12.5px] font-bold text-[#0F172A]">
                        {blockTarget.mode === "manual"
                          ? "Tạm chặn địa chỉ IP thủ công (TTL)"
                          : `Tạm chặn IP ${blockTarget.ipMasked} (${blockTarget.countryName ?? blockTarget.country})`}
                      </div>
                      <div className="text-[11px] text-[#64748B]">
                        Lệnh chặn có hiệu lực tức thì (HTTP 403) trên API công khai, tự mở khi hết hạn và ghi vào Sổ cái SHA-256.
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setBlockTarget(null)}
                    className="p-1 rounded hover:bg-[#F1F5F9] text-[#64748B]"
                    aria-label="Hủy chặn IP"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Mandatory Vietnam CGNAT Caution */}
                {(blockTarget.country === "VN" || blockTarget.mode === "manual") && (
                  <div className="rounded-[5px] border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 flex items-start gap-2 text-[11px] text-[#92400E]">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-[#D97706] mt-0.5" />
                    <span>
                      <strong>Cảnh báo CGNAT Việt Nam:</strong> Mạng 4G/5G và FTTH (Viettel, VNPT, FPT) thường chia sẻ chung 1 IP công cộng cho nhiều nhà đầu tư. Khuyến nghị chọn <strong>15 phút</strong> hoặc <strong>1 giờ</strong> để tránh chặn nhầm khách hàng thật.
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                  {blockTarget.mode === "manual" && (
                    <div className="md:col-span-4">
                      <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                        Địa chỉ IPv4 / IPv6
                      </label>
                      <input
                        type="text"
                        value={blockRawIp}
                        onChange={(e) => setBlockRawIp(e.target.value)}
                        placeholder="Ví dụ: 185.220.101.44"
                        className="w-full px-2.5 py-1.5 rounded-[5px] border border-[#CBD5E1] bg-white text-[12px] font-mono text-[#0F172A] focus:outline-none focus:border-[#1E56D9]"
                      />
                    </div>
                  )}

                  <div className={blockTarget.mode === "manual" ? "md:col-span-4" : "md:col-span-6"}>
                    <div className="text-[11px] font-semibold text-[#334155] mb-1">
                      Thời lượng tạm khóa (tự động hết hạn)
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {BLOCK_TTL_OPTIONS.map((opt) => (
                        <button
                          key={opt.minutes}
                          type="button"
                          onClick={() => setBlockDurationMin(opt.minutes)}
                          title={opt.hint}
                          className={`px-2 py-1.5 rounded-[5px] text-[11.5px] font-semibold border transition-colors ${
                            blockDurationMin === opt.minutes
                              ? "bg-[#DC2626] text-white border-[#DC2626]"
                              : "bg-white text-[#334155] border-[#CBD5E1] hover:bg-[#F8FAFC]"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className={blockTarget.mode === "manual" ? "md:col-span-4" : "md:col-span-6"}>
                    <label className="block text-[11px] font-semibold text-[#334155] mb-1">
                      Lý do chặn (lưu Sổ cái SHA-256)
                    </label>
                    <input
                      type="text"
                      value={blockReason}
                      onChange={(e) => setBlockReason(e.target.value)}
                      placeholder="Ví dụ: Bot quét lỗ hổng /wp-login.php liên tục"
                      className="w-full px-2.5 py-1.5 rounded-[5px] border border-[#CBD5E1] bg-white text-[12px] text-[#0F172A] focus:outline-none focus:border-[#1E56D9]"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#FEE2E2]">
                  <span className="text-[10.5px] text-[#64748B] inline-flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#0E856F]" />
                    Chống tự khóa: Không thể chặn IP Admin hiện tại, loopback và trang /admin luôn giữ quyền truy cập.
                  </span>
                  <div className="flex items-center gap-2">
                    <CobaltButton
                      variant="secondary"
                      size="sm"
                      onClick={() => setBlockTarget(null)}
                      disabled={blockSubmitting}
                    >
                      Hủy
                    </CobaltButton>
                    <button
                      type="button"
                      onClick={() => void handleConfirmBlockIp()}
                      disabled={blockSubmitting}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[5px] text-[12px] font-semibold bg-[#DC2626] text-white hover:bg-[#B91C1C] disabled:opacity-60 transition-colors"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      {blockSubmitting ? "Đang áp dụng..." : "Xác nhận tạm chặn IP"}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Active Temporarily Blocked IPs Strip */}
            {(data.blockedIps?.length ?? 0) > 0 && (
              <div className="rounded-[6px] border border-[#FECACA] bg-[#FEF2F2]/70 px-3 py-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[11.5px] font-bold text-[#991B1B] inline-flex items-center gap-1.5">
                    <ShieldOff className="w-3.5 h-3.5 text-[#DC2626]" />
                    Đang tạm chặn {data.blockedIps!.length} IP (Redis TTL · tự mở khi hết hạn)
                  </div>
                  <span className="font-mono text-[10px] text-[#991B1B]/80">0 KB PostgreSQL</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {data.blockedIps!.map((ban) => (
                    <div
                      key={ban.ipHash}
                      className="inline-flex items-center gap-2 rounded-[5px] border border-[#FCA5A5] bg-white px-2.5 py-1.5 text-[11px]"
                    >
                      <span className="font-mono font-bold text-[#0F172A]">{ban.ipMasked}</span>
                      <span className="px-1.5 py-0.5 rounded bg-[#FEF2F2] text-[#B91C1C] font-mono text-[10px] font-semibold">
                        {ban.country} · {formatRemainingTtl(ban.remainingSeconds)}
                      </span>
                      <span className="text-[#475569] max-w-[200px] truncate" title={ban.reason}>
                        {ban.reason}
                      </span>
                      {ban.blockedHits > 0 && (
                        <span className="font-mono text-[10px] text-[#64748B]">
                          ({ban.blockedHits} lượt bị chặn)
                        </span>
                      )}
                      {canManageIpBlock && (
                        <button
                          type="button"
                          disabled={unblockingHash === ban.ipHash}
                          onClick={() => void handleUnblockIp(ban)}
                          className="ml-1 px-2 py-0.5 rounded border border-[#CBD5E1] bg-[#F8FAFC] text-[10.5px] font-semibold text-[#1E56D9] hover:border-[#1E56D9] hover:bg-[#EFF4FF] disabled:opacity-50"
                        >
                          {unblockingHash === ban.ipHash ? "..." : "Gỡ chặn"}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Friction Highlights Banner (only when slow/5xx/429 paths exist) */}
            {data.frictionAlerts.length > 0 && (
              <div className="rounded-[5px] border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 flex flex-wrap items-center gap-2 text-[11.5px] text-[#92400E]">
                <AlertTriangle className="w-4 h-4 shrink-0 text-[#D97706]" />
                <span className="font-semibold">Điểm nghẽn cần chú ý:</span>
                {data.frictionAlerts.slice(0, 4).map((fa) => (
                  <span key={`${fa.kind}-${fa.path}`} className="font-mono px-1.5 py-0.5 rounded bg-white border border-[#FCD34D]">
                    [{fa.kind}] {fa.path} ({fa.count}×)
                  </span>
                ))}
              </div>
            )}

            <div className="overflow-x-auto rounded-[6px] border border-[#E2E8F0]">
              <table className="w-full text-left text-[11.5px]">
                <thead className="bg-[#F8FAFC] text-[#64748B] border-b border-[#E2E8F0]">
                  <tr>
                    <th className="py-2 px-3 font-semibold">Giờ (ICT)</th>
                    <th className="py-2 px-3 font-semibold">Phân loại &amp; Ai gõ cửa</th>
                    <th className="py-2 px-3 font-semibold">Quốc gia / IP</th>
                    <th className="py-2 px-3 font-semibold">Hành động</th>
                    <th className="py-2 px-3 font-semibold text-right">Trạng thái &amp; ms</th>
                    <th className="py-2 px-3 font-semibold text-right">CF-RAY</th>
                    <th className="py-2 px-3 font-semibold text-right">Bảo vệ IP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {data.recentKnocks.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-[#64748B]">
                        Không có lượt truy cập nào khớp bộ lọc hiện tại.
                      </td>
                    </tr>
                  ) : (
                    data.recentKnocks.slice(0, 35).map((ev) => {
                      const statusTone =
                        ev.statusCode >= 500 || ev.statusCode === 429 || ev.statusCode === 403 || ev.isSuspicious
                          ? "crit"
                          : ev.statusCode >= 400 || ev.durationMs >= 1000
                            ? "warn"
                            : "good"
                      return (
                        <tr key={ev.id} className="hover:bg-[#F8FAFC]">
                          <td className="py-2 px-3 font-mono text-[#475569] whitespace-nowrap">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3 h-3 opacity-60" />
                              {formatIctTime(ev.timestamp)}
                            </span>
                          </td>
                          <td className="py-2 px-3">
                            <div className="flex items-center gap-1.5">
                              {ev.trafficClass === "BOT_PROBE" ? (
                                <ShieldAlert className="w-3.5 h-3.5 text-[#DC2626] shrink-0" />
                              ) : (
                                <DeviceIcon device={ev.device} />
                              )}
                              <span className="font-semibold text-[#0F172A]">
                                {ev.userDisplayName ??
                                  (ev.trafficClass === "BOT_PROBE" ? "Bot / Dò quét" : "Khách vãng lai")}
                              </span>
                              {ev.userEmailMask && (
                                <span className="font-mono text-[10.5px] text-[#64748B]">
                                  ({ev.userEmailMask})
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <div className="font-medium text-[#0F172A]">{ev.cityLabel}</div>
                            <div className="font-mono text-[10.5px] text-[#64748B]">{ev.ipMasked}</div>
                          </td>
                          <td className="py-2 px-3">
                            <div className="font-medium text-[#0F172A]">{ev.label}</div>
                            <div className="font-mono text-[10px] text-[#64748B] truncate max-w-[240px]">
                              {ev.method} {ev.path}
                            </div>
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap">
                            <StatusBadge tone={statusTone}>
                              {ev.statusCode} · {ev.durationMs}ms
                            </StatusBadge>
                          </td>
                          <td className="py-2 px-3 text-right font-mono text-[10.5px] text-[#64748B] whitespace-nowrap">
                            {ev.cfRay ? ev.cfRay.slice(-12) : "local"}
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap">
                            {ev.isBlocked ? (
                              canManageIpBlock ? (
                                <button
                                  type="button"
                                  disabled={unblockingHash === ev.ipHash}
                                  onClick={() => void handleUnblockIp({ ipHash: ev.ipHash, ipMasked: ev.ipMasked })}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#FCA5A5] bg-[#FEF2F2] text-[10.5px] font-semibold text-[#B91C1C] hover:bg-[#FEE2E2]"
                                >
                                  <ShieldOff className="w-3 h-3" />
                                  Đang chặn · Gỡ
                                </button>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#FEF2F2] text-[10.5px] font-semibold text-[#B91C1C]">
                                  <ShieldOff className="w-3 h-3" />
                                  Đang chặn
                                </span>
                              )
                            ) : ev.isCurrentAdminIp ? (
                              <span
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#EFF4FF] text-[10.5px] font-medium text-[#1E56D9]"
                                title="Được bảo vệ chống tự khóa"
                              >
                                <ShieldCheck className="w-3 h-3" />
                                IP của bạn
                              </span>
                            ) : ev.isLoopback ? (
                              <span
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#F1F5F9] text-[10.5px] font-medium text-[#64748B]"
                                title="Địa chỉ nội bộ localhost được bảo vệ"
                              >
                                Nội bộ
                              </span>
                            ) : canManageIpBlock ? (
                              <button
                                type="button"
                                onClick={() => openBlockFromKnock(ev)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#CBD5E1] bg-white text-[10.5px] font-semibold text-[#475569] hover:border-[#DC2626] hover:text-[#DC2626] hover:bg-[#FEF2F2] transition-colors"
                              >
                                <Ban className="w-3 h-3" />
                                Chặn IP
                              </button>
                            ) : (
                              <span className="text-[10.5px] text-[#94A3B8]">Chỉ xem</span>
                            )}
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </CobaltPanel>
        </div>
      )}
    </PanelDataBoundary>
  )
}
