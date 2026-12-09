"use client"

import { useId, useMemo, useState } from "react"
import { ArrowDownRight, ArrowUpRight, AlertTriangle } from "lucide-react"
import type { AdminRevenueDashboardResponse } from "@/lib/api/admin"
import { CobaltPanel, OdometerValue, StatusBadge } from "./AdminPrimitives"

/**
 * Validated 5-Slot Institutional Cobalt DataViz Palette
 * (validate_palette.js ALL 5/5 PASS on #FFFFFF: Normal ΔE 22.9, CVD ΔE 9.9, Contrast >= 3:1)
 */
export const FINOPS_PALETTE = {
  cobalt: "#1E56D9", // Slot 1: Net Revenue / Paid Users / Funnel
  teal: "#0E856F", // Slot 2: Gross Margin / Expansion / Healthy >= 65%
  amber: "#C96A16", // Slot 3: AI COGS / Free Subsidy / Churn / Watch 30-64%
  indigo: "#7E3AF2", // Slot 4: Premium Tier / Promo
  crimson: "#C43658", // Slot 5: Stream Waste / Critical Margin < 30%
  slate: "#475569", // Neutral baseline (Opening MRR)
  ink: "#0F172A", // Primary ink (Closing MRR / Values)
} as const

export function fmtFinOpsVnd(n: number): string {
  return `${Math.round(n).toLocaleString("vi-VN")}\u00A0₫`
}

export function fmtFinOpsCompactVnd(n: number): string {
  const abs = Math.abs(n)
  const sign = n < 0 ? "−" : ""
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(2).replace(".", ",")} tỷ`
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(2).replace(".", ",")} tr`
  if (abs >= 1_000) return `${sign}${Math.round(abs / 1_000).toLocaleString("vi-VN")}K`
  return `${sign}${Math.round(abs)}\u00A0₫`
}

function formatShortDate(isoDate: string): string {
  // isoDate: YYYY-MM-DD -> DD/MM
  const parts = isoDate.split("-")
  if (parts.length !== 3) return isoDate
  return `${parts[2]}/${parts[1]}`
}

/**
 * Micro SVG Area Sparkline (2px stroke + soft gradient fill) for Executive Ribbon KPIs.
 */
function MiniSparkline({
  values,
  stroke,
  ariaLabel,
}: {
  values: number[]
  stroke: string
  ariaLabel: string
}) {
  const gradId = useId().replace(/:/g, "")
  const pts =
    values.length >= 2 ? values : values.length === 1 ? [values[0], values[0]] : [0, 0]
  const w = 132
  const h = 34
  const padY = 4
  const min = Math.min(0, ...pts)
  const max = Math.max(1, ...pts)
  const span = Math.max(1, max - min)

  const coords = pts.map((v, i) => {
    const x = pts.length === 1 ? w : (i / (pts.length - 1)) * w
    const y = h - padY - ((v - min) / span) * (h - padY * 2)
    return { x, y }
  })

  const lineD = coords.map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ")
  const areaD = `${lineD} L${w},${h} L0,${h} Z`
  const last = coords[coords.length - 1]

  return (
    <svg
      role="img"
      aria-label={ariaLabel}
      viewBox={`0 0 ${w} ${h}`}
      className="h-[34px] w-full max-w-[140px] overflow-visible"
    >
      <defs>
        <linearGradient id={`spark-${gradId}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.18" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0.01" />
        </linearGradient>
      </defs>
      <path d={areaD} fill={`url(#spark-${gradId})`} />
      <path d={lineD} fill="none" stroke={stroke} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
      {last && (
        <circle cx={last.x} cy={last.y} r="2.75" fill={stroke} stroke="#FFFFFF" strokeWidth="1.5" />
      )}
    </svg>
  )
}

/**
 * 1. EXECUTIVE FINOPS RIBBON + AI COST COMPOSITION BAR
 * Replaces 6 lifeless static boxes with 1 architectural 4-column executive strip + sparklines
 * and an integrated 3-segment AI cost efficiency bar (Paid vs Free Subsidy vs Stream Waste).
 */
export function ExecutiveFinOpsRibbon({
  data,
  onJumpReconcile,
}: {
  data: AdminRevenueDashboardResponse
  onJumpReconcile: () => void
}) {
  const [hoveredCostKey, setHoveredCostKey] = useState<string | null>(null)
  const { kpis, dailySeries } = data
  const recent = dailySeries.slice(-21)
  const revSpark = recent.map((d) => d.netRevenueVnd)
  const profitSpark = recent.map((d) => d.grossProfitVnd)

  const totalSubs = Math.max(1, kpis.proSubscribers + kpis.premiumSubscribers)
  const proSharePct = Math.round((kpis.proSubscribers / totalSubs) * 100)
  const premSharePct = kpis.paidSubscribersCount > 0 ? 100 - proSharePct : 0

  const costSegments = useMemo(() => {
    const paid = Math.max(0, kpis.paidUsersAiCostVnd)
    const free = Math.max(0, kpis.freeUsersAiCostVnd)
    const waste = Math.max(0, kpis.wastedAiCostVnd)
    const total = Math.max(1, paid + free + waste)
    return [
      {
        key: "paid",
        label: "Phục vụ khách trả phí",
        value: paid,
        pct: Math.round((paid / total) * 1000) / 10,
        color: FINOPS_PALETTE.cobalt,
      },
      {
        key: "free",
        label: "Chi phí nuôi tài khoản Free",
        value: free,
        pct: Math.round((free / total) * 1000) / 10,
        color: FINOPS_PALETTE.amber,
      },
      {
        key: "waste",
        label: "Hao hụt lỗi stream",
        value: waste,
        pct: Math.round((waste / total) * 1000) / 10,
        color: FINOPS_PALETTE.crimson,
      },
    ]
  }, [kpis.paidUsersAiCostVnd, kpis.freeUsersAiCostVnd, kpis.wastedAiCostVnd])

  const totalCostPool = kpis.paidUsersAiCostVnd + kpis.freeUsersAiCostVnd + kpis.wastedAiCostVnd
  const costToRevenuePct =
    kpis.netCollectedRevenueVnd > 0
      ? Math.round((kpis.totalAiCostVnd / kpis.netCollectedRevenueVnd) * 1000) / 10
      : null

  return (
    <CobaltPanel className="overflow-hidden">
      {/* Unified 4-column Architectural KPI Ribbon */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E8F0]">
        {/* Col 1: Net Collected Revenue + Sparkline */}
        <div className="p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[11.5px] font-medium text-[#64748B]">Doanh thu thuần thực thu</div>
              <div className="mt-1 text-[21px] font-bold font-mono tabular-nums text-[#0F172A] leading-tight">
                <OdometerValue value={kpis.netCollectedRevenueVnd} suffix="₫" />
              </div>
            </div>
            <span
              className={`inline-flex items-center gap-0.5 rounded-[5px] px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                kpis.revenueGrowthPct >= 0
                  ? "bg-[#ECFDF5] text-[#0E856F]"
                  : "bg-[#FFF1F2] text-[#BE123C]"
              }`}
            >
              {kpis.revenueGrowthPct >= 0 ? (
                <ArrowUpRight className="h-3 w-3" />
              ) : (
                <ArrowDownRight className="h-3 w-3" />
              )}
              {kpis.revenueGrowthPct >= 0 ? "+" : ""}
              {kpis.revenueGrowthPct}%
            </span>
          </div>

          <MiniSparkline
            values={revSpark}
            stroke={FINOPS_PALETTE.cobalt}
            ariaLabel="Xu hướng doanh thu thuần 21 ngày gần nhất"
          />

          <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-[#475569] tabular-nums">
            <span>
              Mới: <strong className="font-mono text-[#0F172A]">{fmtFinOpsCompactVnd(kpis.newSubRevenueVnd)}</strong>
            </span>
            <span>
              Nâng cấp: <strong className="font-mono text-[#0F172A]">{fmtFinOpsCompactVnd(kpis.upgradeRevenueVnd)}</strong>
            </span>
          </div>
        </div>

        {/* Col 2: Gross Profit & Margin + Sparkline */}
        <div className="p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[11.5px] font-medium text-[#64748B]">Lãi gộp AI & Biên gộp</div>
              <div className="mt-1 text-[21px] font-bold font-mono tabular-nums text-[#0F172A] leading-tight">
                {fmtFinOpsCompactVnd(kpis.grossProfitVnd)}
              </div>
            </div>
            <StatusBadge
              tone={
                kpis.grossMarginPct >= 65
                  ? "good"
                  : kpis.grossMarginPct >= 40
                    ? "warn"
                    : "crit"
              }
            >
              Biên {kpis.grossMarginPct}%
            </StatusBadge>
          </div>

          <MiniSparkline
            values={profitSpark}
            stroke={kpis.grossMarginPct < 40 ? FINOPS_PALETTE.crimson : FINOPS_PALETTE.teal}
            ariaLabel="Xu hướng lãi gộp AI 21 ngày gần nhất"
          />

          <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-[#475569] tabular-nums">
            <span>
              Tổng vốn AI: <strong className="font-mono text-[#0F172A]">{fmtFinOpsCompactVnd(kpis.totalAiCostVnd)}</strong>
            </span>
            <span>
              {costToRevenuePct !== null ? `COGS/Thu: ${costToRevenuePct}%` : "Mục tiêu biên ≥65%"}
            </span>
          </div>
        </div>

        {/* Col 3: MRR / ARR + Pro/Premium Mix Bar */}
        <div className="p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[11.5px] font-medium text-[#64748B]">MRR định kỳ & Quy mô ARR</div>
              <div className="mt-1 text-[21px] font-bold font-mono tabular-nums text-[#0F172A] leading-tight">
                <OdometerValue value={kpis.mrrVnd} suffix="₫" />
              </div>
            </div>
            <span className="font-mono text-[11px] font-medium text-[#64748B] tabular-nums">
              ARR {fmtFinOpsCompactVnd(kpis.arrVnd)}
            </span>
          </div>

          {/* Pro vs Premium Subscriber Mix Proportion Bar */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-[#475569] tabular-nums">
              <span>
                <strong className="font-mono text-[#0F172A]">{kpis.paidSubscribersCount}</strong> thuê bao trả phí
              </span>
              <span>
                {kpis.proSubscribers} Pro · {kpis.premiumSubscribers} Premium
              </span>
            </div>
            <div
              role="img"
              aria-label={`Tỷ trọng thuê bao: ${kpis.proSubscribers} Pro (${proSharePct}%), ${kpis.premiumSubscribers} Premium (${premSharePct}%)`}
              className="flex h-2 w-full gap-[2px] overflow-hidden rounded-[3px] bg-[#F1F5F9]"
            >
              {kpis.proSubscribers > 0 && (
                <span
                  style={{ width: `${proSharePct}%`, backgroundColor: FINOPS_PALETTE.cobalt }}
                  className="h-full rounded-l-[3px]"
                />
              )}
              {kpis.premiumSubscribers > 0 && (
                <span
                  style={{ width: `${premSharePct}%`, backgroundColor: FINOPS_PALETTE.indigo }}
                  className="h-full rounded-r-[3px]"
                />
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-[#475569] tabular-nums">
            <span>
              Chuyển đổi Free→Paid:{" "}
              <strong className="font-mono text-[#0F172A]">{kpis.freeToPaidConversionPct}%</strong>
            </span>
            <span>
              Rời bỏ: <strong className="font-mono text-[#0F172A]">{kpis.churnRatePct}%</strong>
            </span>
          </div>
        </div>

        {/* Col 4: Promo ROI & Reconciliation Pulse */}
        <div className="p-4 flex flex-col justify-between gap-2.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-[11.5px] font-medium text-[#64748B]">Trợ giá Sale & Coupon</div>
              <div className="mt-1 text-[21px] font-bold font-mono tabular-nums text-[#0F172A] leading-tight">
                {fmtFinOpsCompactVnd(kpis.promoBurnTotalVnd)}
              </div>
            </div>
            {kpis.attentionItemsCount > 0 ? (
              <button
                type="button"
                onClick={onJumpReconcile}
                className="inline-flex items-center gap-1 rounded-[5px] border border-[#FCD34D] bg-[#FFFBEB] px-2 py-0.5 text-[11px] font-semibold text-[#B45309] hover:bg-[#FEF3C7] cursor-pointer"
              >
                <AlertTriangle className="h-3 w-3" />
                <span>{kpis.attentionItemsCount} cần soát</span>
              </button>
            ) : (
              <StatusBadge tone="good">Đối soát 100%</StatusBadge>
            )}
          </div>

          <div className="space-y-1 text-[11px] text-[#475569] tabular-nums">
            <div className="flex items-center justify-between">
              <span>Thu thuần từ đơn có mã</span>
              <strong className="font-mono text-[#0E856F]">
                {fmtFinOpsCompactVnd(kpis.couponDrivenNetRevenueVnd)}
              </strong>
            </div>
            <div className="flex items-center justify-between">
              <span>Trợ giá Sale / Coupon</span>
              <span className="font-mono text-[#0F172A]">
                {fmtFinOpsCompactVnd(kpis.campaignSubsidyVnd)} / {fmtFinOpsCompactVnd(kpis.couponSubsidyVnd)}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px] text-[#475569] tabular-nums">
            <span>Hoàn tiền kỳ này</span>
            <strong className="font-mono text-[#0F172A]">{fmtFinOpsCompactVnd(kpis.refundedVnd)}</strong>
          </div>
        </div>
      </div>

      {/* Bottom Integrated Strip: 3-Segment AI Cost Efficiency Breakdown */}
      <div className="border-t border-[#E2E8F0] bg-[#F8FAFC]/80 px-4 py-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
          <span className="font-semibold text-[#0F172A]">
            Phân Bổ Chi Phí AI Theo Hiệu Quả Kinh Doanh
          </span>
          <span className="font-mono tabular-nums text-[#475569]">
            Tổng chi phí AI kỳ này: <strong className="text-[#0F172A]">{fmtFinOpsVnd(totalCostPool)}</strong>
            {kpis.totalAiCostUsd > 0 ? ` ($${kpis.totalAiCostUsd.toFixed(2)})` : ""}
          </span>
        </div>

        <div
          role="img"
          aria-label={`Phân bổ chi phí AI: Khách trả phí ${costSegments[0].pct}%, Nuôi Free ${costSegments[1].pct}%, Hao hụt stream ${costSegments[2].pct}%`}
          className="flex h-2.5 w-full gap-[2px] overflow-hidden rounded-[4px] bg-[#E2E8F0]"
        >
          {totalCostPool > 0 &&
            costSegments.map((seg) =>
              seg.value > 0 ? (
                <button
                  key={seg.key}
                  type="button"
                  onPointerEnter={() => setHoveredCostKey(seg.key)}
                  onPointerLeave={() => setHoveredCostKey(null)}
                  onFocus={() => setHoveredCostKey(seg.key)}
                  onBlur={() => setHoveredCostKey(null)}
                  aria-label={`${seg.label}: ${fmtFinOpsVnd(seg.value)} (${seg.pct}%)`}
                  style={{
                    width: `${Math.max(2, seg.pct)}%`,
                    backgroundColor: seg.color,
                    opacity: hoveredCostKey && hoveredCostKey !== seg.key ? 0.45 : 1,
                  }}
                  className="h-full transition-opacity duration-150 cursor-pointer"
                />
              ) : null,
            )}
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[11.5px] text-[#334155] tabular-nums">
          {costSegments.map((seg) => (
            <span
              key={`leg-${seg.key}`}
              onPointerEnter={() => setHoveredCostKey(seg.key)}
              onPointerLeave={() => setHoveredCostKey(null)}
              className={`inline-flex items-center gap-1.5 transition-opacity ${
                hoveredCostKey && hoveredCostKey !== seg.key ? "opacity-50" : "opacity-100"
              }`}
            >
              <span
                className="h-2.5 w-2.5 rounded-[2px] shrink-0"
                style={{ backgroundColor: seg.color }}
              />
              <span>{seg.label}:</span>
              <strong className="font-mono text-[#0F172A]">{fmtFinOpsCompactVnd(seg.value)}</strong>
              <span className="font-mono text-[#64748B]">({seg.pct}%)</span>
            </span>
          ))}
        </div>

        <table className="sr-only">
          <caption>Phân bổ chi phí AI theo nhóm sử dụng</caption>
          <thead>
            <tr>
              <th scope="col">Nhóm chi phí</th>
              <th scope="col">Giá trị (VND)</th>
              <th scope="col">Tỷ trọng (%)</th>
            </tr>
          </thead>
          <tbody>
            {costSegments.map((seg) => (
              <tr key={`sr-cost-${seg.key}`}>
                <td>{seg.label}</td>
                <td>{fmtFinOpsVnd(seg.value)}</td>
                <td>{seg.pct}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </CobaltPanel>
  )
}

/**
 * 2. PAIRED SINGLE-AXIS SVG CHART: Revenue vs AI COGS (Top) + Gross Margin % Curve (Bottom)
 * Strict DataViz compliance: NEVER dual-axis. Synchronized vertical crosshair & 65% target line.
 */
export function RevenueCogsMarginSvgChart({
  series,
}: {
  series: AdminRevenueDashboardResponse["dailySeries"]
}) {
  const gradId = useId().replace(/:/g, "")
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const visible = series.slice(-21)

  const maxVnd = useMemo(
    () => Math.max(100_000, ...visible.map((d) => Math.max(d.netRevenueVnd, d.aiCogsVnd))),
    [visible],
  )

  // Shared horizontal coordinate system across Top & Bottom SVGs
  const W = 720
  const PAD_L = 56
  const PAD_R = 14
  const PLOT_W = W - PAD_L - PAD_R
  const TOP_H = 176
  const TOP_PAD_T = 14
  const TOP_PAD_B = 18
  const TOP_INNER_H = TOP_H - TOP_PAD_T - TOP_PAD_B

  const BOT_H = 114
  const BOT_PAD_T = 12
  const BOT_PAD_B = 24
  const BOT_INNER_H = BOT_H - BOT_PAD_T - BOT_PAD_B

  const count = Math.max(1, visible.length)
  const slotW = PLOT_W / count
  const barW = Math.max(4, Math.min(11, slotW * 0.34))
  const barGap = 2

  const centerX = (idx: number) => PAD_L + idx * slotW + slotW / 2
  const yForVnd = (val: number) =>
    TOP_PAD_T + TOP_INNER_H - Math.min(1, Math.max(0, val / maxVnd)) * TOP_INNER_H
  const yForPct = (pct: number) =>
    BOT_PAD_T + BOT_INNER_H - (Math.min(100, Math.max(0, pct)) / 100) * BOT_INNER_H

  // Build contiguous SVG margin curve segments (only across days where grossMarginPct !== null)
  const marginPoints = visible
    .map((d, idx) => ({
      idx,
      x: centerX(idx),
      pct: d.grossMarginPct,
      y: d.grossMarginPct !== null ? yForPct(d.grossMarginPct) : null,
    }))
    .filter((p): p is { idx: number; x: number; pct: number; y: number } => p.pct !== null && p.y !== null)

  const marginLineD = marginPoints
    .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(" ")
  const marginAreaD =
    marginPoints.length >= 2
      ? `${marginLineD} L${marginPoints[marginPoints.length - 1].x.toFixed(1)},${(BOT_PAD_T + BOT_INNER_H).toFixed(1)} L${marginPoints[0].x.toFixed(1)},${(BOT_PAD_T + BOT_INNER_H).toFixed(1)} Z`
      : ""

  const hovered = hoverIdx !== null ? visible[hoverIdx] ?? null : null
  const hoveredX = hoverIdx !== null ? centerX(hoverIdx) : null
  const labelEvery = count > 14 ? 3 : count > 8 ? 2 : 1

  return (
    <div className="space-y-3">
      {/* Header & Legend */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-semibold text-[#0F172A]">
            Doanh Thu Thực Thu, Giá Vốn AI & Đường Cong Biên Lãi Gộp
          </h3>
          <p className="text-[11.5px] text-[#64748B]">
            Hai hệ trục độc lập đồng bộ ngày ({visible.length} phiên) · Đường đứt đoạn là chuẩn biên lãi mục tiêu 65%
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-[#334155]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[2px]" style={{ backgroundColor: FINOPS_PALETTE.cobalt }} />
            <span>Doanh thu thuần</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[2px]" style={{ backgroundColor: FINOPS_PALETTE.amber }} />
            <span>Giá vốn AI</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: FINOPS_PALETTE.teal }} />
            <span>Biên lãi gộp (%)</span>
          </span>
        </div>
      </div>

      {/* Interactive Crosshair Readout Strip */}
      <div className="min-h-8 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-[11.5px] tabular-nums text-[#0F172A]">
        {hovered ? (
          <>
            <span className="font-mono font-semibold text-[#0F172A]">
              Ngày {formatShortDate(hovered.date)} ({hovered.date})
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-[1px]" style={{ backgroundColor: FINOPS_PALETTE.cobalt }} />
              <span className="text-[#475569]">Thu:</span>
              <strong className="font-mono">{fmtFinOpsVnd(hovered.netRevenueVnd)}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-[1px]" style={{ backgroundColor: FINOPS_PALETTE.amber }} />
              <span className="text-[#475569]">Vốn AI:</span>
              <strong className="font-mono">{fmtFinOpsVnd(hovered.aiCogsVnd)}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: FINOPS_PALETTE.teal }} />
              <span className="text-[#475569]">Lãi gộp:</span>
              <strong className="font-mono">
                {fmtFinOpsVnd(hovered.grossProfitVnd)}
                {hovered.grossMarginPct !== null ? ` (${hovered.grossMarginPct}%)` : ""}
              </strong>
            </span>
          </>
        ) : (
          <span className="text-[#64748B]">
            Rê chuột hoặc nhấn Tab lên từng ngày để đối chiếu Doanh thu thuần, Giá vốn AI và Biên lãi gộp
          </span>
        )}
      </div>

      {/* Top Plot: Single-Axis VND Grouped Bars */}
      <div className="relative">
        <svg
          role="img"
          aria-label="Biểu đồ cột ghép Doanh thu thuần và Giá vốn AI theo ngày"
          viewBox={`0 0 ${W} ${TOP_H}`}
          className="w-full h-auto block select-none"
          onPointerLeave={() => setHoverIdx(null)}
        >
          {/* Recessive horizontal gridlines + Y ticks */}
          {[0, 0.5, 1].map((ratio) => {
            const val = maxVnd * ratio
            const y = yForVnd(val)
            return (
              <g key={`top-grid-${ratio}`}>
                <line
                  x1={PAD_L}
                  x2={W - PAD_R}
                  y1={y}
                  y2={y}
                  stroke={ratio === 0 ? "#CBD5E1" : "#E2E8F0"}
                  strokeDasharray={ratio === 0 ? undefined : "3 3"}
                  strokeWidth="1"
                />
                <text
                  x={PAD_L - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  fill="#64748B"
                  fontSize="10"
                  fontFamily="var(--font-mono)"
                >
                  {ratio === 0 ? "0 ₫" : fmtFinOpsCompactVnd(val)}
                </text>
              </g>
            )
          })}

          {/* Synchronized vertical hover band */}
          {hoveredX !== null && (
            <rect
              x={hoveredX - slotW / 2}
              y={TOP_PAD_T}
              width={slotW}
              height={TOP_INNER_H}
              fill="#EFF4FF"
              rx="4"
            />
          )}

          {/* Grouped Bars (2px gap, 4px rounded tops anchored to baseline) */}
          {visible.map((d, idx) => {
            const cx = centerX(idx)
            const baseY = yForVnd(0)
            const revY = d.netRevenueVnd > 0 ? Math.min(baseY - 3, yForVnd(d.netRevenueVnd)) : baseY
            const cogsY = d.aiCogsVnd > 0 ? Math.min(baseY - 3, yForVnd(d.aiCogsVnd)) : baseY
            const revH = Math.max(0, baseY - revY)
            const cogsH = Math.max(0, baseY - cogsY)
            const isDim = hoverIdx !== null && hoverIdx !== idx

            return (
              <g key={d.date} opacity={isDim ? 0.55 : 1}>
                {revH > 0 ? (
                  <rect
                    x={cx - barW - barGap / 2}
                    y={revY}
                    width={barW}
                    height={revH}
                    rx="3"
                    fill={FINOPS_PALETTE.cobalt}
                  />
                ) : (
                  <line
                    x1={cx - barW - barGap / 2}
                    x2={cx - barGap / 2}
                    y1={baseY - 0.5}
                    y2={baseY - 0.5}
                    stroke="#CBD5E1"
                    strokeWidth="1"
                  />
                )}
                {cogsH > 0 ? (
                  <rect
                    x={cx + barGap / 2}
                    y={cogsY}
                    width={barW}
                    height={cogsH}
                    rx="3"
                    fill={FINOPS_PALETTE.amber}
                  />
                ) : (
                  <line
                    x1={cx + barGap / 2}
                    x2={cx + barW + barGap / 2}
                    y1={baseY - 0.5}
                    y2={baseY - 0.5}
                    stroke="#CBD5E1"
                    strokeWidth="1"
                  />
                )}
                {/* Full-column hover hit target */}
                <rect
                  x={cx - slotW / 2}
                  y={TOP_PAD_T}
                  width={slotW}
                  height={TOP_INNER_H}
                  fill="transparent"
                  className="cursor-pointer"
                  onPointerEnter={() => setHoverIdx(idx)}
                />
              </g>
            )
          })}
        </svg>

        {/* Bottom Aligned Plot: Single-Axis Gross Margin % Curve + 65% Benchmark */}
        <svg
          role="img"
          aria-label="Đường cong biên lợi nhuận gộp theo ngày với mốc mục tiêu 65%"
          viewBox={`0 0 ${W} ${BOT_H}`}
          className="w-full h-auto block select-none mt-1"
          onPointerLeave={() => setHoverIdx(null)}
        >
          <defs>
            <linearGradient id={`margin-area-${gradId}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={FINOPS_PALETTE.teal} stopOpacity="0.18" />
              <stop offset="100%" stopColor={FINOPS_PALETTE.teal} stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* 0%, 65% Target, 100% Gridlines */}
          {[
            { pct: 0, stroke: "#CBD5E1", dash: undefined, label: "0%" },
            { pct: 65, stroke: "#0E856F", dash: "4 3", label: "65%" },
            { pct: 100, stroke: "#E2E8F0", dash: "2 3", label: "100%" },
          ].map((g) => {
            const y = yForPct(g.pct)
            return (
              <g key={`bot-grid-${g.pct}`}>
                <line
                  x1={PAD_L}
                  x2={W - PAD_R}
                  y1={y}
                  y2={y}
                  stroke={g.stroke}
                  strokeOpacity={g.pct === 65 ? 0.55 : 1}
                  strokeDasharray={g.dash}
                  strokeWidth="1"
                />
                <text
                  x={PAD_L - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  fill={g.pct === 65 ? "#0E856F" : "#64748B"}
                  fontSize="9.5"
                  fontWeight={g.pct === 65 ? "600" : "400"}
                  fontFamily="var(--font-mono)"
                >
                  {g.label}
                </text>
              </g>
            )
          })}

          {/* Vertical crosshair aligned with top plot */}
          {hoveredX !== null && (
            <line
              x1={hoveredX}
              x2={hoveredX}
              y1={BOT_PAD_T}
              y2={BOT_PAD_T + BOT_INNER_H}
              stroke="#94A3B8"
              strokeDasharray="3 3"
              strokeWidth="1"
            />
          )}

          {/* Area & 2px Margin Curve */}
          {marginAreaD && <path d={marginAreaD} fill={`url(#margin-area-${gradId})`} />}
          {marginLineD && (
            <path
              d={marginLineD}
              fill="none"
              stroke={FINOPS_PALETTE.teal}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Data markers with 2px white ring */}
          {marginPoints.map((pt) => {
            const isHov = hoverIdx === pt.idx
            const dotColor =
              pt.pct < 30
                ? FINOPS_PALETTE.crimson
                : pt.pct < 65
                  ? FINOPS_PALETTE.amber
                  : FINOPS_PALETTE.teal
            return (
              <circle
                key={`mpt-${pt.idx}`}
                cx={pt.x}
                cy={pt.y}
                r={isHov ? 5 : 3.25}
                fill={dotColor}
                stroke="#FFFFFF"
                strokeWidth="2"
              />
            )
          })}

          {/* X-axis dates + interactive columns */}
          {visible.map((d, idx) => {
            const cx = centerX(idx)
            const showDate = idx % labelEvery === 0 || idx === visible.length - 1
            return (
              <g key={`x-${d.date}`}>
                {showDate && (
                  <text
                    x={cx}
                    y={BOT_H - 6}
                    textAnchor="middle"
                    fill={hoverIdx === idx ? "#0F172A" : "#64748B"}
                    fontWeight={hoverIdx === idx ? "600" : "400"}
                    fontSize="9.5"
                    fontFamily="var(--font-mono)"
                  >
                    {formatShortDate(d.date)}
                  </text>
                )}
                <rect
                  x={cx - slotW / 2}
                  y={BOT_PAD_T}
                  width={slotW}
                  height={BOT_INNER_H + 16}
                  fill="transparent"
                  className="cursor-pointer"
                  onPointerEnter={() => setHoverIdx(idx)}
                />
              </g>
            )
          })}
        </svg>

        {/* Keyboard-accessible day selector strip (sr-only focusable buttons for keyboard users) */}
        <div className="sr-only">
          {visible.map((d, idx) => (
            <button
              key={`kb-${d.date}`}
              type="button"
              onFocus={() => setHoverIdx(idx)}
              onBlur={() => setHoverIdx(null)}
            >
              {`${d.date}: Doanh thu ${fmtFinOpsVnd(d.netRevenueVnd)}, Vốn AI ${fmtFinOpsVnd(d.aiCogsVnd)}, Lãi gộp ${fmtFinOpsVnd(d.grossProfitVnd)}`}
            </button>
          ))}
        </div>
      </div>

      <table className="sr-only">
        <caption>Bảng số liệu Doanh thu thuần, Giá vốn AI và Biên lợi nhuận gộp theo ngày</caption>
        <thead>
          <tr>
            <th scope="col">Ngày</th>
            <th scope="col">Doanh thu thuần</th>
            <th scope="col">Giá vốn AI</th>
            <th scope="col">Lãi gộp</th>
            <th scope="col">Biên lãi gộp (%)</th>
          </tr>
        </thead>
        <tbody>
          {visible.map((d) => (
            <tr key={`sr-${d.date}`}>
              <td>{d.date}</td>
              <td>{fmtFinOpsVnd(d.netRevenueVnd)}</td>
              <td>{fmtFinOpsVnd(d.aiCogsVnd)}</td>
              <td>{fmtFinOpsVnd(d.grossProfitVnd)}</td>
              <td>{d.grossMarginPct !== null ? `${d.grossMarginPct}%` : "N/A"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * 3. TRUE STEPPED SVG MRR BRIDGE WATERFALL CHART
 * Opening (grounded) -> +New (steps up) -> +Expansion (steps up) -> -Churn (steps down) -> Closing (grounded)
 * with dashed connector bridges and net change callout.
 */
export function MrrBridgeWaterfallSvg({
  waterfall,
}: {
  waterfall: AdminRevenueDashboardResponse["mrrWaterfall"]
}) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null)

  const open = Math.max(0, waterfall.openingMrrVnd)
  const addNew = Math.max(0, waterfall.newMrrVnd)
  const addExp = Math.max(0, waterfall.expansionMrrVnd)
  const subChurn = Math.max(0, waterfall.churnedMrrVnd)
  const close = Math.max(0, waterfall.closingMrrVnd)
  const netDelta = close - open

  const afterNew = open + addNew
  const afterExp = afterNew + addExp
  const peak = Math.max(100_000, open, afterNew, afterExp, close)

  const bars = [
    {
      key: "open",
      label: "Đầu kỳ",
      from: 0,
      to: open,
      displayVal: fmtFinOpsCompactVnd(open),
      fullVal: fmtFinOpsVnd(open),
      color: FINOPS_PALETTE.slate,
      bridgeFromY: open,
    },
    {
      key: "new",
      label: "+Mới",
      from: open,
      to: afterNew,
      displayVal: addNew > 0 ? `+${fmtFinOpsCompactVnd(addNew)}` : "0",
      fullVal: `+${fmtFinOpsVnd(addNew)}`,
      color: FINOPS_PALETTE.cobalt,
      bridgeFromY: afterNew,
    },
    {
      key: "exp",
      label: "+Nâng cấp",
      from: afterNew,
      to: afterExp,
      displayVal: addExp > 0 ? `+${fmtFinOpsCompactVnd(addExp)}` : "0",
      fullVal: `+${fmtFinOpsVnd(addExp)}`,
      color: FINOPS_PALETTE.teal,
      bridgeFromY: afterExp,
    },
    {
      key: "churn",
      label: "−Rời bỏ",
      from: Math.max(0, afterExp - subChurn),
      to: afterExp,
      displayVal: subChurn > 0 ? `−${fmtFinOpsCompactVnd(subChurn)}` : "0",
      fullVal: `−${fmtFinOpsVnd(subChurn)}`,
      color: FINOPS_PALETTE.amber,
      bridgeFromY: Math.max(0, afterExp - subChurn),
    },
    {
      key: "close",
      label: "Cuối kỳ",
      from: 0,
      to: close,
      displayVal: fmtFinOpsCompactVnd(close),
      fullVal: fmtFinOpsVnd(close),
      color: FINOPS_PALETTE.ink,
      bridgeFromY: close,
    },
  ]

  const W = 380
  const H = 228
  const PAD_L = 12
  const PAD_R = 12
  const PAD_T = 26
  const PAD_B = 34
  const INNER_H = H - PAD_T - PAD_B
  const colW = (W - PAD_L - PAD_R) / bars.length
  const barW = Math.min(44, colW * 0.56)

  const yPos = (val: number) => PAD_T + INNER_H - (Math.max(0, val) / peak) * INNER_H
  const activeBar = bars.find((b) => b.key === hoveredKey) ?? null

  return (
    <div className="space-y-3 flex flex-col h-full justify-between">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-semibold text-[#0F172A]">
            Cầu Biến Động MRR Định Kỳ
          </h3>
          <p className="text-[11.5px] text-[#64748B]">
            Động lực tăng trưởng thuê bao chuẩn hóa theo tháng
          </p>
        </div>
        <span
          className={`shrink-0 rounded-[5px] px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
            netDelta >= 0
              ? "bg-[#ECFDF5] text-[#0E856F]"
              : "bg-[#FFF1F2] text-[#BE123C]"
          }`}
        >
          {netDelta >= 0 ? "+" : ""}
          {fmtFinOpsCompactVnd(netDelta)} ròng
        </span>
      </div>

      {/* Stepped Bridge SVG */}
      <svg
        role="img"
        aria-label={`Biểu đồ cầu MRR: Đầu kỳ ${fmtFinOpsVnd(open)}, Mới +${fmtFinOpsVnd(addNew)}, Nâng cấp +${fmtFinOpsVnd(addExp)}, Rời bỏ -${fmtFinOpsVnd(subChurn)}, Cuối kỳ ${fmtFinOpsVnd(close)}`}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto block select-none"
        onPointerLeave={() => setHoveredKey(null)}
      >
        {/* Baseline */}
        <line
          x1={PAD_L}
          x2={W - PAD_R}
          y1={yPos(0)}
          y2={yPos(0)}
          stroke="#CBD5E1"
          strokeWidth="1"
        />

        {/* Subtle 50% reference line */}
        <line
          x1={PAD_L}
          x2={W - PAD_R}
          y1={yPos(peak / 2)}
          y2={yPos(peak / 2)}
          stroke="#E2E8F0"
          strokeDasharray="3 3"
          strokeWidth="1"
        />

        {/* Dashed connector bridges between consecutive steps */}
        {bars.slice(0, -1).map((b, i) => {
          const x1 = PAD_L + i * colW + colW / 2 + barW / 2
          const x2 = PAD_L + (i + 1) * colW + colW / 2 - barW / 2
          const y = yPos(b.bridgeFromY)
          return (
            <line
              key={`br-${b.key}`}
              x1={x1}
              x2={x2}
              y1={y}
              y2={y}
              stroke="#94A3B8"
              strokeDasharray="2.5 2.5"
              strokeWidth="1"
            />
          )
        })}

        {/* Waterfall Bars + Direct Value Labels */}
        {bars.map((b, i) => {
          const cx = PAD_L + i * colW + colW / 2
          const yTop = yPos(b.to)
          const yBot = yPos(b.from)
          const rawH = Math.abs(yBot - yTop)
          const barH = b.to === b.from ? 2 : Math.max(4, rawH)
          const drawY = b.to === b.from ? yTop - 1 : yTop
          const isHov = hoveredKey === b.key
          const isDim = hoveredKey !== null && !isHov

          return (
            <g
              key={b.key}
              opacity={isDim ? 0.5 : 1}
              className="cursor-pointer"
              onPointerEnter={() => setHoveredKey(b.key)}
            >
              <rect
                x={cx - barW / 2}
                y={drawY}
                width={barW}
                height={barH}
                rx="3"
                fill={b.color}
              />
              <text
                x={cx}
                y={Math.max(12, drawY - 6)}
                textAnchor="middle"
                fill="#0F172A"
                fontSize="10"
                fontWeight="600"
                fontFamily="var(--font-mono)"
              >
                {b.displayVal}
              </text>
              <text
                x={cx}
                y={H - 12}
                textAnchor="middle"
                fill={isHov ? "#0F172A" : "#475569"}
                fontSize="10.5"
                fontWeight={isHov ? "600" : "500"}
              >
                {b.label}
              </text>
            </g>
          )
        })}
      </svg>

      {/* Bottom contextual readout */}
      <div className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-[11.5px] flex items-center justify-between gap-2 tabular-nums">
        {activeBar ? (
          <>
            <span className="font-medium text-[#334155]">{activeBar.label}</span>
            <strong className="font-mono text-[#0F172A]">{activeBar.fullVal}</strong>
          </>
        ) : (
          <>
            <span className="text-[#64748B]">MRR Cuối kỳ</span>
            <strong className="font-mono text-[#0F172A]">{fmtFinOpsVnd(close)}</strong>
          </>
        )}
      </div>

      <table className="sr-only">
        <caption>Cấu thành biến động MRR</caption>
        <thead>
          <tr>
            <th scope="col">Thành phần</th>
            <th scope="col">Giá trị</th>
          </tr>
        </thead>
        <tbody>
          {bars.map((b) => (
            <tr key={`sr-wf-${b.key}`}>
              <td>{b.label}</td>
              <td>{b.fullVal}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * 4. TAPERED SVG PAYWALL CONVERSION FUNNEL WITH STEP-TO-STEP DROP-OFF CALLOUTS
 */
export function PaywallConversionFunnelSvg({
  funnel,
}: {
  funnel: AdminRevenueDashboardResponse["funnel"]
}) {
  const [hoveredStage, setHoveredStage] = useState<string | null>(null)
  const stages = funnel.stages
  const topCount = Math.max(1, ...stages.map((s) => s.count))

  // Find the steepest drop-off step so founder sees the #1 leak immediately
  const stepConversions = stages.map((st, idx) => {
    if (idx === 0) return { ...st, stepPct: 100 as number | null, dropCount: 0 }
    const prev = stages[idx - 1].count
    const stepPct = prev > 0 ? Math.round((st.count / prev) * 1000) / 10 : null
    return { ...st, stepPct, dropCount: Math.max(0, prev - st.count) }
  })

  const bottleneck = stepConversions
    .slice(1)
    .filter((s) => s.stepPct !== null)
    .sort((a, b) => (a.stepPct ?? 100) - (b.stepPct ?? 100))[0] ?? null

  const overallConversionPct =
    stages.length >= 2 && stages[0].count > 0
      ? Math.round((stages[stages.length - 1].count / stages[0].count) * 1000) / 10
      : null

  return (
    <div className="space-y-3.5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-semibold text-[#0F172A]">
            Phễu Chuyển Đổi Paywall & Độ Trễ VietQR
          </h3>
          <p className="text-[11.5px] text-[#64748B]">
            Tỷ lệ đi tiếp từng chặng từ chạm hạn mức đến mở khóa gói
          </p>
        </div>
        {overallConversionPct !== null && (
          <StatusBadge tone={overallConversionPct >= 15 ? "good" : "cobalt"}>
            Tổng {overallConversionPct}%
          </StatusBadge>
        )}
      </div>

      {/* P50 / P95 VietQR Unlock Latency Strip */}
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 flex items-baseline justify-between">
          <span className="text-[11px] text-[#64748B]">Mở khóa P50</span>
          <strong className="font-mono text-[14.5px] font-bold text-[#0F172A] tabular-nums">
            {funnel.p50UnlockSeconds !== null ? `${funnel.p50UnlockSeconds}s` : "—"}
          </strong>
        </div>
        <div className="rounded-[6px] border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 flex items-baseline justify-between">
          <span className="text-[11px] text-[#64748B]">Mở khóa P95</span>
          <strong className="font-mono text-[14.5px] font-bold text-[#0F172A] tabular-nums">
            {funnel.p95UnlockSeconds !== null ? `${funnel.p95UnlockSeconds}s` : "—"}
          </strong>
        </div>
      </div>

      {/* Tapered Center-Aligned Funnel with Inter-Stage Drop-Off Badges */}
      <div
        role="img"
        aria-label="Phễu chuyển đổi Paywall kèm tỷ lệ chuyển tiếp từng bước"
        className="space-y-1.5"
      >
        {stepConversions.map((st, idx) => {
          const widthPct = st.count > 0 ? Math.max(14, Math.round((st.count / topCount) * 100)) : 6
          const isLast = idx === stepConversions.length - 1
          const isBottleneck = bottleneck?.key === st.key && (st.stepPct ?? 100) < 60
          const isHov = hoveredStage === st.key

          return (
            <div key={st.key} className="space-y-1">
              {idx > 0 && (
                <div className="flex items-center justify-center gap-2 text-[10.5px] tabular-nums">
                  <span className="h-2.5 w-px bg-[#CBD5E1]" />
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono font-semibold ${
                      isBottleneck
                        ? "bg-[#FFFBEB] text-[#B45309] border border-[#FDE68A]"
                        : "bg-[#F1F5F9] text-[#475569]"
                    }`}
                  >
                    {st.stepPct !== null ? `↓ ${st.stepPct}% đi tiếp` : "—"}
                    {isBottleneck ? " · Điểm nghẽn" : ""}
                  </span>
                </div>
              )}

              <div
                onPointerEnter={() => setHoveredStage(st.key)}
                onPointerLeave={() => setHoveredStage(null)}
                className={`rounded-[6px] border px-2.5 py-2 transition-colors ${
                  isHov ? "border-[#94A3B8] bg-[#F8FAFC]" : "border-[#E2E8F0] bg-white"
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="font-medium text-[#334155] truncate">{st.label}</span>
                  <span className="font-mono font-bold text-[#0F172A] tabular-nums shrink-0">
                    {st.count.toLocaleString("vi-VN")}
                  </span>
                </div>
                <div className="mt-1.5 flex justify-center">
                  <div className="h-2 w-full rounded-full bg-[#F1F5F9] flex justify-center overflow-hidden">
                    <div
                      style={{
                        width: `${widthPct}%`,
                        backgroundColor: isLast ? FINOPS_PALETTE.teal : FINOPS_PALETTE.cobalt,
                        opacity: isLast ? 1 : Math.max(0.76, 1 - idx * 0.08),
                      }}
                      className="h-full rounded-full transition-all duration-300"
                    />
                  </div>
                </div>
              </div>
            </div>
          )
        })}
      </div>

      <table className="sr-only">
        <caption>Phễu chuyển đổi Paywall và tỷ lệ chuyển tiếp từng bước</caption>
        <thead>
          <tr>
            <th scope="col">Bước</th>
            <th scope="col">Số lượt</th>
            <th scope="col">Tỷ lệ từ bước trước</th>
          </tr>
        </thead>
        <tbody>
          {stepConversions.map((st) => (
            <tr key={`sr-fn-${st.key}`}>
              <td>{st.label}</td>
              <td>{st.count}</td>
              <td>{st.stepPct !== null ? `${st.stepPct}%` : "N/A"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * 5. SUBSCRIBER MARGIN HEALTH DISTRIBUTION STRIP + FILTER CONTROLS
 */
export type MarginZoneFilter = "ALL" | "CRIT" | "WATCH" | "HEALTHY"

export function SubscriberMarginHealthStrip({
  subscribers,
  zoneFilter,
  onChangeZone,
}: {
  subscribers: AdminRevenueDashboardResponse["subscriberEconomics"]
  zoneFilter: MarginZoneFilter
  onChangeZone: (z: MarginZoneFilter) => void
}) {
  const total = subscribers.length
  const critCount = subscribers.filter((s) => s.lowMarginAlert || s.marginPct < 30).length
  const watchCount = subscribers.filter((s) => !s.lowMarginAlert && s.marginPct >= 30 && s.marginPct < 65).length
  const healthyCount = Math.max(0, total - critCount - watchCount)

  const zones: Array<{
    key: MarginZoneFilter
    label: string
    count: number
    pct: number
    color: string
  }> = [
    {
      key: "HEALTHY",
      label: "Lãi khỏe ≥65%",
      count: healthyCount,
      pct: total > 0 ? Math.round((healthyCount / total) * 100) : 0,
      color: FINOPS_PALETTE.teal,
    },
    {
      key: "WATCH",
      label: "Theo dõi 30–64%",
      count: watchCount,
      pct: total > 0 ? Math.round((watchCount / total) * 100) : 0,
      color: FINOPS_PALETTE.amber,
    },
    {
      key: "CRIT",
      label: "Đốt vượt biên <30%",
      count: critCount,
      pct: total > 0 ? Math.round((critCount / total) * 100) : 0,
      color: FINOPS_PALETTE.crimson,
    },
  ]

  return (
    <div className="space-y-2.5">
      {total > 0 && (
        <div
          role="img"
          aria-label={`Phân bố sức khỏe biên lãi thuê bao: ${healthyCount} lãi khỏe, ${watchCount} theo dõi, ${critCount} cảnh báo`}
          className="flex h-2 w-full gap-[2px] overflow-hidden rounded-[4px] bg-[#F1F5F9]"
        >
          {zones.map((z) =>
            z.count > 0 ? (
              <span
                key={`z-${z.key}`}
                style={{ width: `${Math.max(4, z.pct)}%`, backgroundColor: z.color }}
                className="h-full"
              />
            ) : null,
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
        <button
          type="button"
          onClick={() => onChangeZone("ALL")}
          className={`inline-flex items-center gap-1 rounded-[5px] border px-2 py-1 font-medium cursor-pointer transition-colors ${
            zoneFilter === "ALL"
              ? "border-[#1E56D9] bg-[#EFF4FF] text-[#1E56D9]"
              : "border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC]"
          }`}
        >
          <span>Tất cả</span>
          <span className="font-mono font-semibold">{total}</span>
        </button>

        {zones.map((z) => (
          <button
            key={z.key}
            type="button"
            onClick={() => onChangeZone(zoneFilter === z.key ? "ALL" : z.key)}
            className={`inline-flex items-center gap-1.5 rounded-[5px] border px-2 py-1 font-medium cursor-pointer transition-colors ${
              zoneFilter === z.key
                ? "border-[#0F172A] bg-[#F8FAFC] text-[#0F172A]"
                : "border-[#E2E8F0] bg-white text-[#475569] hover:bg-[#F8FAFC]"
            }`}
          >
            <span className="h-2 w-2 rounded-[2px]" style={{ backgroundColor: z.color }} />
            <span>{z.label}</span>
            <span className="font-mono font-semibold text-[#0F172A]">{z.count}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
