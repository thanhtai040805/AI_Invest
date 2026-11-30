"use client"

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Bot,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Clock,
  Filter,
  Globe,
  ReceiptText,
  RefreshCw,
  Search,
  TrendingUp,
} from "lucide-react"
import {
  adminApi,
  type AdminSessionInfo,
  type DeepOrdersAnalyticsResponse,
} from "@/lib/api/admin"
import { COBALT_VIZ_SLOTS } from "./AdminCharts"
import { CobaltCalendarPicker } from "./CobaltCalendarPicker"
import {
  CobaltAccountSelector,
  CobaltButton,
  CobaltPanel,
  CobaltSelect,
  OdometerValue,
  PanelDataBoundary,
  StatusBadge,
} from "./AdminPrimitives"
import type { StepUpTriggerPayload } from "./UserManagementModule"

function fmtVnd(val: number): string {
  return `${Math.round(val).toLocaleString("vi-VN")} ₫`
}

function fmtCompactVnd(val: number): string {
  const abs = Math.abs(val)
  const sign = val < 0 ? "−" : ""
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(2)} tỷ ₫`
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(1)} tr ₫`
  if (abs >= 1_000) return `${sign}${(abs / 1_000).toFixed(0)}K ₫`
  return `${Math.round(val).toLocaleString("vi-VN")} ₫`
}

function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

// ── Chart 1: Centered Daily Buy vs Sell Column Chart (Symmetrical Single & Paired Days) ──

function DailyBuySellBarChart({
  series,
  selectedDate,
  onSelectDate,
}: {
  series: DeepOrdersAnalyticsResponse["dailyOrderFlow"]
  selectedDate: string | null
  onSelectDate: (d: string | null) => void
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)

  const rows = series.slice(-26)
  const W = 640
  const H = 220
  const pad = { l: 56, r: 16, t: 16, b: 28 }
  const plotW = W - pad.l - pad.r
  const plotH = H - pad.t - pad.b
  const maxVal = Math.max(1_000_000, ...rows.map((r) => Math.max(r.buyValueVnd, r.sellValueVnd)))

  const groupW = rows.length > 0 ? plotW / rows.length : plotW
  const pairBarW = Math.max(4, Math.min(13, groupW * 0.32))
  const singleBarW = Math.max(6, Math.min(20, groupW * 0.42))
  const xCenter = (i: number) => pad.l + (i + 0.5) * groupW
  const hScale = (v: number) => (Math.max(0, v) / maxVal) * plotH

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-semibold text-[#0F172A]">
            Giá Trị Mua Vào vs Bán Ra Theo Ngày Giao Dịch (VND)
          </h3>
          <p className="text-[12px] text-[#64748B]">
            Bấm vào phiên bất kỳ trên biểu đồ để lọc sổ lệnh đúng ngày giao dịch đó
          </p>
        </div>
        <div className="flex items-center gap-3.5 text-[11.5px] text-[#475569]">
          <span className="inline-flex items-center gap-1.5">
            <i className="w-2.5 h-2.5 rounded-[2px] bg-[#0E856F] inline-block" />
            Giá trị MUA
          </span>
          <span className="inline-flex items-center gap-1.5">
            <i className="w-2.5 h-2.5 rounded-[2px] bg-[#C43658] inline-block" />
            Giá trị BÁN
          </span>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="h-[190px] grid place-items-center text-[12.5px] text-[#64748B]">
          Người dùng này chưa phát sinh lệnh giao dịch trong khoảng thời gian đang chọn.
        </div>
      ) : (
        <div className="relative">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label="Biểu đồ so sánh giá trị lệnh mua và bán theo ngày"
            className="w-full h-auto block select-none cursor-pointer"
            onPointerMove={(e) => {
              const el = svgRef.current
              if (!el) return
              const rect = el.getBoundingClientRect()
              const relX = ((e.clientX - rect.left) / rect.width) * W
              const idx = Math.floor(((relX - pad.l) / plotW) * rows.length)
              setHoverIdx(Math.max(0, Math.min(rows.length - 1, idx)))
            }}
            onPointerLeave={() => setHoverIdx(null)}
          >
            {[0, maxVal * 0.5, maxVal].map((tk, idx) => {
              const y = pad.t + plotH - hScale(tk)
              return (
                <g key={idx}>
                  <line x1={pad.l} x2={W - pad.r} y1={y} y2={y} stroke="#EDF1F7" strokeWidth="1" />
                  <text x={pad.l - 6} y={y + 3.5} textAnchor="end" fontSize="9.8" fill="#64748B" className="font-mono">
                    {fmtCompactVnd(tk).replace(" ₫", "")}
                  </text>
                </g>
              )
            })}

            {rows.map((r, i) => {
              const cx = xCenter(i)
              const hasBuy = r.buyValueVnd > 0 || r.buyOrders > 0
              const hasSell = r.sellValueVnd > 0 || r.sellOrders > 0
              const bothSides = hasBuy && hasSell
              const hBuy = hasBuy ? Math.max(3.5, hScale(r.buyValueVnd)) : 0
              const hSell = hasSell ? Math.max(3.5, hScale(r.sellValueVnd)) : 0
              const isSel = selectedDate === r.date
              const selW = bothSides ? pairBarW * 2 + 12 : singleBarW + 12

              return (
                <g
                  key={r.date}
                  onClick={() => onSelectDate(isSel ? null : r.date)}
                  className="admin-bar-grow-y"
                >
                  {isSel && (
                    <rect
                      x={cx - selW / 2}
                      y={pad.t}
                      width={selW}
                      height={plotH}
                      rx="3.5"
                      fill="#EFF4FF"
                      stroke="#1E56D9"
                      strokeDasharray="2 2"
                    />
                  )}
                  {bothSides ? (
                    <>
                      <rect
                        x={cx - pairBarW - 1}
                        y={pad.t + plotH - hBuy}
                        width={pairBarW}
                        height={hBuy}
                        rx="2"
                        fill="#0E856F"
                      />
                      <rect
                        x={cx + 1}
                        y={pad.t + plotH - hSell}
                        width={pairBarW}
                        height={hSell}
                        rx="2"
                        fill="#C43658"
                      />
                    </>
                  ) : hasBuy ? (
                    <rect
                      x={cx - singleBarW / 2}
                      y={pad.t + plotH - hBuy}
                      width={singleBarW}
                      height={hBuy}
                      rx="2.5"
                      fill="#0E856F"
                    />
                  ) : hasSell ? (
                    <rect
                      x={cx - singleBarW / 2}
                      y={pad.t + plotH - hSell}
                      width={singleBarW}
                      height={hSell}
                      rx="2.5"
                      fill="#C43658"
                    />
                  ) : null}
                </g>
              )
            })}

            {rows.map((r, i) => {
              const step = Math.ceil(rows.length / 7)
              const showLabel =
                rows.length <= 12 ||
                i === 0 ||
                i === rows.length - 1 ||
                (i % step === 0 && rows.length - 1 - i >= Math.max(2, Math.floor(step * 0.6)))
              return showLabel ? (
                <text
                  key={`xl-${r.date}`}
                  x={xCenter(i)}
                  y={H - 7}
                  textAnchor="middle"
                  fontSize="9.8"
                  fill={selectedDate === r.date ? "#1E56D9" : "#64748B"}
                  fontWeight={selectedDate === r.date ? "700" : "400"}
                  className="font-mono"
                >
                  {r.date.slice(5)}
                </text>
              ) : null
            })}
          </svg>

          {hoverIdx !== null && rows[hoverIdx] && (
            <div className="pointer-events-none absolute top-1 right-2 rounded-[6px] bg-white/96 border border-[#CBD5E1] px-2.5 py-1.5 shadow-md font-mono tabular-nums text-[11px] text-[#0F172A]">
              <div className="font-semibold text-[#1E56D9]">{rows[hoverIdx].date}</div>
              <div className="text-[#0E856F]">
                MUA ({rows[hoverIdx].buyOrders}): {fmtCompactVnd(rows[hoverIdx].buyValueVnd)}
              </div>
              <div className="text-[#BE123C]">
                BÁN ({rows[hoverIdx].sellOrders}): {fmtCompactVnd(rows[hoverIdx].sellValueVnd)}
              </div>
              <div>Phí & Thuế: {fmtVnd(rows[hoverIdx].feesAndTaxesVnd)}</div>
            </div>
          )}

          <table className="sr-only">
            <caption>Giá trị lệnh mua và bán theo ngày</caption>
            <thead>
              <tr>
                <th>Ngày</th>
                <th>Giá trị Mua VND</th>
                <th>Giá trị Bán VND</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`sr-bs-${r.date}`}>
                  <td>{r.date}</td>
                  <td>{r.buyValueVnd}</td>
                  <td>{r.sellValueVnd}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ── Chart 2: Order Ticket Size Tier Distribution (Replaces Jagged Net Flow Line!) ──

function OrderSizeTierChart({
  tiers,
  orders,
}: {
  tiers: DeepOrdersAnalyticsResponse["orderSizeTiers"]
  orders: DeepOrdersAnalyticsResponse["orders"]
}) {
  const [hoveredTierKey, setHoveredTierKey] = useState<string | null>(null)

  const computedTiers = useMemo(() => {
    if (tiers && tiers.length > 0) return tiers
    const defs = [
      { tierKey: "UNDER_3M", label: "Dưới 3 tr ₫", min: 0, max: 3_000_000 },
      { tierKey: "3M_8M", label: "3 – 8 tr ₫", min: 3_000_000, max: 8_000_000 },
      { tierKey: "8M_20M", label: "8 – 20 tr ₫", min: 8_000_000, max: 20_000_000 },
      { tierKey: "20M_50M", label: "20 – 50 tr ₫", min: 20_000_000, max: 50_000_000 },
      { tierKey: "OVER_50M", label: "Trên 50 tr ₫", min: 50_000_000, max: Number.POSITIVE_INFINITY },
    ]
    const totalCountAll = Math.max(1, orders.length)
    return defs.map((d) => {
      let buyCount = 0
      let sellCount = 0
      let buyValueVnd = 0
      let sellValueVnd = 0
      for (const o of orders) {
        if (o.grossValueVnd >= d.min && o.grossValueVnd < d.max) {
          if (o.side === "BUY") {
            buyCount += 1
            buyValueVnd += o.grossValueVnd
          } else {
            sellCount += 1
            sellValueVnd += o.grossValueVnd
          }
        }
      }
      const totalCount = buyCount + sellCount
      return {
        tierKey: d.tierKey,
        label: d.label,
        buyCount,
        sellCount,
        totalCount,
        buyValueVnd,
        sellValueVnd,
        totalValueVnd: buyValueVnd + sellValueVnd,
        sharePct: Number(((totalCount / totalCountAll) * 100).toFixed(1)),
      }
    })
  }, [orders, tiers])

  const maxTierValue = useMemo(
    () => Math.max(1, ...computedTiers.map((t) => t.totalValueVnd)),
    [computedTiers],
  )

  const hoveredTier = computedTiers.find((t) => t.tierKey === hoveredTierKey) ?? null

  return (
    <div className="space-y-3 h-full flex flex-col justify-between">
      <div>
        <h3 className="text-[14px] font-semibold text-[#0F172A]">
          Phân Tầng Quy Mô Giá Trị Lệnh (MUA vs BÁN)
        </h3>
        <p className="text-[12px] text-[#64748B]">
          Giải phẫu khẩu vị quy mô vốn trên mỗi lệnh từ lô nhỏ đến lệnh khối lượng lớn
        </p>
      </div>

      <div className="space-y-2.5 py-1">
        {computedTiers.map((tier) => {
          const buyW = (tier.buyValueVnd / maxTierValue) * 100
          const sellW = (tier.sellValueVnd / maxTierValue) * 100
          return (
            <div
              key={tier.tierKey}
              onPointerEnter={() => setHoveredTierKey(tier.tierKey)}
              onPointerLeave={() => setHoveredTierKey(null)}
              className="space-y-1 p-1.5 -mx-1.5 rounded-[5px] hover:bg-[#F8FAFC] transition-colors"
            >
              <div className="flex items-center justify-between gap-2 text-[11.5px]">
                <span className="font-semibold text-[#0F172A]">{tier.label}</span>
                <span className="font-mono tabular-nums text-[#475569] text-[11px]">
                  <b className="text-[#0F172A]">{tier.totalCount} lệnh</b> ({tier.sharePct}%) ·{" "}
                  {fmtCompactVnd(tier.totalValueVnd)}
                </span>
              </div>

              <div className="h-3.5 rounded-[3px] bg-[#F1F5F9] flex overflow-hidden">
                {tier.buyValueVnd > 0 && (
                  <div
                    style={{ width: `${Math.max(2.5, buyW)}%` }}
                    className="h-full bg-[#0E856F] admin-bar-grow-x"
                    title={`MUA (${tier.buyCount} lệnh): ${fmtCompactVnd(tier.buyValueVnd)}`}
                  />
                )}
                {tier.sellValueVnd > 0 && (
                  <div
                    style={{ width: `${Math.max(2.5, sellW)}%` }}
                    className="h-full bg-[#C43658] admin-bar-grow-x"
                    title={`BÁN (${tier.sellCount} lệnh): ${fmtCompactVnd(tier.sellValueVnd)}`}
                  />
                )}
              </div>
            </div>
          )
        })}
      </div>

      <div className="px-2.5 py-1.5 rounded-[5px] bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[11px] text-[#475569] min-h-[28px] flex items-center justify-between gap-2">
        {hoveredTier ? (
          <>
            <b className="text-[#0F172A]">{hoveredTier.label}:</b>
            <span>
              <span className="text-[#0E856F] font-semibold">
                Mua {hoveredTier.buyCount} ({fmtCompactVnd(hoveredTier.buyValueVnd)})
              </span>{" "}
              ·{" "}
              <span className="text-[#BE123C] font-semibold">
                Bán {hoveredTier.sellCount} ({fmtCompactVnd(hoveredTier.sellValueVnd)})
              </span>
            </span>
          </>
        ) : (
          <span>Rê chuột vào từng phân tầng để xem chi tiết tỷ lệ Mua / Bán</span>
        )}
      </div>

      <table className="sr-only">
        <caption>Phân tầng quy mô giá trị lệnh mua và bán</caption>
        <thead>
          <tr>
            <th>Phân tầng</th>
            <th>Lệnh Mua</th>
            <th>Lệnh Bán</th>
            <th>Tổng giá trị VND</th>
          </tr>
        </thead>
        <tbody>
          {computedTiers.map((t) => (
            <tr key={`sr-tr-${t.tierKey}`}>
              <td>{t.label}</td>
              <td>{t.buyCount}</td>
              <td>{t.sellCount}</td>
              <td>{t.totalValueVnd}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ── Chart 3: User / Account NAV vs Cash Allocation Curve ────────────────────

function AccountNavCurveChart({
  navHistory,
}: {
  navHistory: DeepOrdersAnalyticsResponse["portfolioSnapshot"]["navHistory"]
}) {
  if (navHistory.length < 2) {
    return (
      <div className="h-[165px] grid place-items-center text-center text-[12px] text-[#64748B] px-4">
        Tài khoản đang chọn chưa có chuỗi lịch sử biến động NAV nhiều ngày (portfolio_nav_history).
      </div>
    )
  }

  const W = 520
  const H = 175
  const pad = { l: 56, r: 14, t: 14, b: 24 }
  const plotW = W - pad.l - pad.r
  const plotH = H - pad.t - pad.b
  const allVals = navHistory.flatMap((n) => [n.totalNav, n.cashBalance])
  const minY = Math.min(...allVals) * 0.96
  const maxY = Math.max(1, ...allVals) * 1.03
  const span = Math.max(1, maxY - minY)

  const xAt = (i: number) => pad.l + (i / (navHistory.length - 1)) * plotW
  const yAt = (v: number) => pad.t + plotH - ((v - minY) / span) * plotH

  const navPts = navHistory.map((n, i) => `${xAt(i).toFixed(1)},${yAt(n.totalNav).toFixed(1)}`).join(" ")
  const cashPts = navHistory.map((n, i) => `${xAt(i).toFixed(1)},${yAt(n.cashBalance).toFixed(1)}`).join(" ")

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-4 text-[11.5px] text-[#475569]">
        <span className="inline-flex items-center gap-1.5">
          <i className="w-3 h-[3px] rounded-full bg-[#1E56D9] inline-block" />
          Tổng NAV (VND)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="w-3 h-[3px] rounded-full bg-[#0E856F] inline-block" />
          Số dư Tiền mặt (VND)
        </span>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Đường cong tổng tài sản ròng NAV và số dư tiền mặt"
        className="w-full h-auto block select-none"
      >
        {[minY, (minY + maxY) / 2, maxY].map((tk, idx) => (
          <g key={idx}>
            <line x1={pad.l} x2={W - pad.r} y1={yAt(tk)} y2={yAt(tk)} stroke="#EDF1F7" strokeWidth="1" />
            <text x={pad.l - 6} y={yAt(tk) + 3.5} textAnchor="end" fontSize="9.5" fill="#64748B" className="font-mono">
              {fmtCompactVnd(tk).replace(" ₫", "")}
            </text>
          </g>
        ))}

        <polyline
          points={cashPts}
          fill="none"
          stroke="#0E856F"
          strokeWidth="1.7"
          strokeDasharray="4 2"
        />
        <polyline
          points={navPts}
          fill="none"
          stroke="#1E56D9"
          strokeWidth="2.3"
          className="admin-line-draw"
        />

        <text x={xAt(0)} y={H - 5} fontSize="9.5" fill="#64748B" className="font-mono">
          {navHistory[0].date.slice(5)}
        </text>
        <text
          x={xAt(navHistory.length - 1)}
          y={H - 5}
          textAnchor="end"
          fontSize="9.5"
          fill="#64748B"
          className="font-mono"
        >
          {navHistory[navHistory.length - 1].date.slice(5)}
        </text>
      </svg>

      <table className="sr-only">
        <caption>Chuỗi lịch sử NAV và tiền mặt</caption>
        <thead>
          <tr>
            <th>Ngày</th>
            <th>Tổng NAV</th>
            <th>Tiền mặt</th>
          </tr>
        </thead>
        <tbody>
          {navHistory.map((n) => (
            <tr key={`sr-nav-${n.date}`}>
              <td>{n.date}</td>
              <td>{n.totalNav}</td>
              <td>{n.cashBalance}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ── Main Dedicated Per-User Order Book & Trading Analytics Module ───────────

export function OrderBookAnalyticsModule({
  session,
  initialUserId = "BOT_DEFAULT",
  onRequestStepUp,
  onNotify,
}: {
  session: AdminSessionInfo
  initialUserId?: string
  onRequestStepUp: (cfg: StepUpTriggerPayload) => void
  onNotify: (msg: string) => void
}) {
  const [data, setData] = useState<DeepOrdersAnalyticsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [userId, setUserId] = useState<string>(initialUserId)
  const [startDate, setStartDate] = useState("2026-08-01")
  const [endDate, setEndDate] = useState(() =>
    new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10),
  )
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [symbol, setSymbol] = useState("")
  const [side, setSide] = useState<"ALL" | "BUY" | "SELL">("ALL")
  const [status, setStatus] = useState("ALL")
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null)

  const fetchOrders = useCallback(
    async (overrides?: {
      uid?: string
      start?: string
      end?: string
      single?: string | null
      sym?: string
      sd?: "ALL" | "BUY" | "SELL"
      st?: string
    }) => {
      setLoading(true)
      setError(null)
      try {
        const res = await adminApi.getOrdersAnalytics({
          userId: overrides?.uid ?? userId,
          startDate: overrides?.start ?? startDate,
          endDate: overrides?.end ?? endDate,
          selectedDate: overrides?.single !== undefined ? overrides.single : selectedDate,
          symbol: overrides?.sym ?? symbol,
          side: overrides?.sd ?? side,
          status: overrides?.st ?? status,
        })
        setUserId(res.filters.userId)
        setData(res)
      } catch (e: unknown) {
        setError((e as { message?: string })?.message ?? "Không thể tải dữ liệu Sổ lệnh & Phân tích giao dịch.")
      } finally {
        setLoading(false)
      }
    },
    [endDate, selectedDate, side, startDate, status, symbol, userId],
  )

  useEffect(() => {
    let active = true
    adminApi
      .getOrdersAnalytics({
        userId: initialUserId,
        startDate: "2026-08-01",
        endDate: new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10),
      })
      .then((res) => {
        if (active) {
          setUserId(res.filters.userId)
          setData(res)
        }
      })
      .catch((e: { message?: string }) => {
        if (active) setError(e?.message ?? "Lỗi tải Sổ lệnh.")
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [initialUserId])

  const calendarHeatPoints = useMemo(
    () =>
      (data?.calendarDays ?? []).map((c) => ({
        date: c.date,
        primaryValue: c.grossValueVnd,
        secondaryCount: c.orderCount,
        tooltipLabel: `${c.orderCount} lệnh (Mua ${c.buyCount} / Bán ${c.sellCount}) · ${fmtCompactVnd(c.grossValueVnd)}`,
      })),
    [data],
  )

  const maxTickerValue = useMemo(
    () => Math.max(1, ...(data?.topTickers.map((t) => t.totalValueVnd) ?? [1])),
    [data],
  )

  const maxSessionCount = useMemo(
    () => Math.max(1, ...(data?.sessionBreakdown.map((s) => s.count) ?? [1])),
    [data],
  )

  const maxPosPnlAbs = useMemo(
    () =>
      Math.max(
        5,
        ...(data?.portfolioSnapshot.positions.map((p) => Math.abs(p.unrealizedPnlPct)) ?? [5]),
      ),
    [data],
  )

  const canManage = session.permissions.includes("iam:manage_user")
  const totalSystemOrders = useMemo(
    () =>
      data?.filters.totalSystemOrders ??
      (data?.usersWithTrading ?? []).reduce((s, u) => s + u.ordersCount, 0),
    [data],
  )
  const totalSystemUsers = data?.filters.totalSystemUsers ?? data?.usersWithTrading.length ?? 0
  const defaultBotUserId =
    data?.filters.defaultBotUserId ??
    data?.usersWithTrading.find((u) => u.accountType === "MULTI_AGENT_FUND")?.userId ??
    ""
  const selectedTrader = useMemo(
    () =>
      userId === "ALL"
        ? null
        : (data?.usersWithTrading ?? []).find((u) => u.userId === userId) ?? null,
    [data, userId],
  )

  const handleRemoteAccountSearch = useCallback(
    async (q: string, kind: "ALL" | "WITH_ORDERS" | "INVESTOR" | "SYSTEM") => {
      const res = await adminApi.searchOrderAccounts({ search: q, kind, limit: 35 })
      return res.items
    },
    [],
  )

  return (
    <PanelDataBoundary loading={loading && !data} error={error} onRetry={() => void fetchOrders()}>
      {data && (
        <div className="space-y-4">
          {/* Scalable Bot-Default Account Command Bar (Replaces Unscalable Horizontal Card Strip!) */}
          <CobaltPanel refreshing={loading} className="admin-stagger-enter p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-[5px] bg-[#EFF4FF] text-[#1E56D9] grid place-items-center">
                  <ReceiptText className="w-4 h-4" />
                </span>
                <div>
                  <h2 className="text-[15px] font-bold text-[#0F172A]">
                    Phân Tích Sổ Lệnh & Hành Vi Giao Dịch Từng Tài Khoản
                  </h2>
                  <p className="text-[11.5px] text-[#64748B]">
                    Mặc định mở tài khoản BotAI (Quỹ 12 Agents) · Hỗ trợ tìm kiếm trực tiếp theo Tên, Email hoặc UUID ở quy mô hàng chục nghìn người dùng
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <CobaltButton
                  variant={calendarOpen ? "cobalt" : "secondary"}
                  size="sm"
                  onClick={() => setCalendarOpen((o) => !o)}
                >
                  <CalendarDays className="w-3.5 h-3.5" />
                  {selectedDate ? `Ngày: ${selectedDate}` : `${startDate} → ${endDate}`}
                </CobaltButton>

                <CobaltButton variant="secondary" size="sm" onClick={() => void fetchOrders()}>
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
                  Làm mới
                </CobaltButton>
              </div>
            </div>

            {/* Searchable Enterprise Account Picker + Active Account Context & Quick Switchers */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center pt-1">
              <div className="lg:col-span-6">
                <CobaltAccountSelector
                  selectedUserId={userId}
                  defaultBotUserId={defaultBotUserId}
                  totalSystemOrders={totalSystemOrders}
                  totalSystemUsers={totalSystemUsers}
                  accounts={data.usersWithTrading}
                  onSelectAccount={(nextUid) => {
                    setUserId(nextUid)
                    void fetchOrders({ uid: nextUid })
                  }}
                  onRemoteSearch={handleRemoteAccountSearch}
                />
              </div>

              <div className="lg:col-span-6 h-11 px-3 rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] flex items-center justify-between gap-2 overflow-hidden">
                <div className="min-w-0 font-mono text-[11px] text-[#334155] truncate">
                  {selectedTrader ? (
                    <span>
                      Vốn: <b className="text-[#0F172A]">{fmtCompactVnd(selectedTrader.cashBalance)}</b>{" "}
                      · Khớp:{" "}
                      <b className="text-[#0E856F]">
                        {selectedTrader.filledCount}/{selectedTrader.ordersCount}
                      </b>{" "}
                      · {selectedTrader.uniqueTickersCount} mã CK
                    </span>
                  ) : (
                    <span>
                      Tổng hợp toàn sàn: <b className="text-[#0F172A]">{totalSystemOrders} lệnh</b> trên{" "}
                      <b>{totalSystemUsers} tài khoản</b>
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {defaultBotUserId && (
                    <CobaltButton
                      variant={userId === defaultBotUserId ? "cobalt" : "secondary"}
                      size="sm"
                      onClick={() => {
                        setUserId(defaultBotUserId)
                        void fetchOrders({ uid: defaultBotUserId })
                      }}
                    >
                      <Bot className="w-3.5 h-3.5" />
                      BotAI
                    </CobaltButton>
                  )}
                  <CobaltButton
                    variant={userId === "ALL" ? "cobalt" : "secondary"}
                    size="sm"
                    onClick={() => {
                      setUserId("ALL")
                      void fetchOrders({ uid: "ALL" })
                    }}
                  >
                    <Globe className="w-3.5 h-3.5" />
                    Toàn sàn
                  </CobaltButton>
                </div>
              </div>
            </div>

            {/* Expandable Custom Cobalt Calendar Drawer inside Top Panel */}
            <div data-open={calendarOpen ? "true" : "false"} className="admin-inline-expand">
              <div className="overflow-hidden min-h-0">
                <div className="pt-3 mt-2 border-t border-[#E2E8F0] max-w-md">
                  <CobaltCalendarPicker
                    title="Lịch Giao Dịch Sổ Lệnh"
                    unitLabel="lệnh"
                    todayYmd={data.filters.todayIct}
                    startDate={startDate}
                    endDate={endDate}
                    selectedDate={selectedDate}
                    heatPoints={calendarHeatPoints}
                    onSelectSingleDate={(nextD) => {
                      setSelectedDate(nextD)
                      void fetchOrders({ single: nextD })
                    }}
                    onSelectRange={(s, e) => {
                      setStartDate(s)
                      setEndDate(e)
                      setSelectedDate(null)
                      void fetchOrders({ start: s, end: e, single: null })
                    }}
                  />
                </div>
              </div>
            </div>

            {/* Multi-Filter Search Bar with Custom CobaltSelects */}
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void fetchOrders()
              }}
              className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-2.5 border-t border-[#E2E8F0]"
            >
              <div className="sm:col-span-4 relative">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={symbol}
                  onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                  placeholder="Lọc mã cổ phiếu (VD: HPG, PVT, FPT)…"
                  className="w-full h-9 pl-8 pr-2.5 rounded-[5px] border border-[#CBD5E1] font-mono text-[12px] uppercase focus:outline-none focus:border-[#1E56D9]"
                />
              </div>

              <CobaltSelect
                ariaLabel="Lọc chiều mua bán"
                size="md"
                value={side}
                onChange={(nextVal) => {
                  const nextSide = nextVal as "ALL" | "BUY" | "SELL"
                  setSide(nextSide)
                  void fetchOrders({ sd: nextSide })
                }}
                options={[
                  { value: "ALL", label: "Mọi chiều (MUA + BÁN)", tone: "cobalt" },
                  { value: "BUY", label: "Chỉ lệnh MUA (BUY)", badge: "MUA", tone: "good" },
                  { value: "SELL", label: "Chỉ lệnh BÁN (SELL)", badge: "BÁN", tone: "crit" },
                ]}
                className="sm:col-span-3"
              />

              <CobaltSelect
                ariaLabel="Lọc trạng thái khớp lệnh"
                size="md"
                value={status}
                onChange={(nextSt) => {
                  setStatus(nextSt)
                  void fetchOrders({ st: nextSt })
                }}
                options={[
                  { value: "ALL", label: "Mọi trạng thái lệnh", tone: "cobalt" },
                  { value: "FILLED_ALL", label: "Đã khớp (FILLED & REPLAY)", tone: "good" },
                  { value: "OPEN_ALL", label: "Đang treo (PENDING / SHADOW)", tone: "warn" },
                  { value: "CANCELLED", label: "Đã hủy (CANCELLED)", tone: "neutral" },
                ]}
                className="sm:col-span-3"
              />

              <div className="sm:col-span-2 flex gap-1.5">
                <CobaltButton type="submit" variant="cobalt" className="flex-1 h-9">
                  <Filter className="w-3.5 h-3.5" />
                  Lọc
                </CobaltButton>
                {(symbol || side !== "ALL" || status !== "ALL" || selectedDate) && (
                  <CobaltButton
                    variant="ghost"
                    className="h-9"
                    onClick={() => {
                      setSymbol("")
                      setSide("ALL")
                      setStatus("ALL")
                      setSelectedDate(null)
                      void fetchOrders({ sym: "", sd: "ALL", st: "ALL", single: null })
                    }}
                  >
                    Xóa
                  </CobaltButton>
                )}
              </div>
            </form>
          </CobaltPanel>

          {/* 6-Cell Trading KPI Matrix */}
          <CobaltPanel
            refreshing={loading}
            className="admin-stagger-enter grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 divide-y md:divide-y-0 md:divide-x divide-[#E2E8F0]"
          >
            <div className="p-3.5">
              <div className="text-[11.5px] text-[#475569]">Tổng Lệnh & Tỷ Lệ Khớp</div>
              <div className="mt-1 text-[22px] font-bold text-[#0F172A]">
                <OdometerValue value={data.kpis.totalOrders} suffix="lệnh" />
              </div>
              <div className="mt-0.5 text-[11px] font-mono text-[#0E856F]">
                Khớp {data.kpis.filledOrders} ({data.kpis.fillRatePct}%) · Hủy {data.kpis.cancelledOrders}
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-[11.5px] text-[#475569]">Tổng Giá Trị MUA Gộp</div>
              <div className="mt-1 text-[19px] font-bold font-mono tabular-nums text-[#0E856F] flex items-center gap-1">
                <ArrowUpRight className="w-4 h-4 shrink-0" />
                {fmtCompactVnd(data.kpis.grossBuyVnd)}
              </div>
              <div className="mt-0.5 text-[11px] font-mono text-[#64748B]">
                TB lệnh: {fmtCompactVnd(data.kpis.avgOrderValueVnd)}
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-[11.5px] text-[#475569]">Tổng Giá Trị BÁN Gộp</div>
              <div className="mt-1 text-[19px] font-bold font-mono tabular-nums text-[#BE123C] flex items-center gap-1">
                <ArrowDownRight className="w-4 h-4 shrink-0" />
                {fmtCompactVnd(data.kpis.grossSellVnd)}
              </div>
              <div className="mt-0.5 text-[11px] font-mono text-[#64748B]">
                KL: {data.kpis.totalVolumeShares.toLocaleString("vi-VN")} CP
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-[11.5px] text-[#475569]">Dòng Tiền Đặt Lệnh Ròng</div>
              <div
                className={`mt-1 text-[19px] font-bold font-mono tabular-nums ${
                  data.kpis.netFlowVnd >= 0 ? "text-[#1E56D9]" : "text-[#C96A16]"
                }`}
              >
                {fmtCompactVnd(data.kpis.netFlowVnd)}
              </div>
              <div className="mt-0.5 text-[11px] font-mono text-[#64748B]">
                Trên {data.kpis.uniqueTickersCount} mã cổ phiếu
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-[11.5px] text-[#475569]">Phí Môi Giới & Thuế Bán</div>
              <div className="mt-1 text-[19px] font-bold font-mono tabular-nums text-[#0F172A]">
                {fmtCompactVnd(data.kpis.totalBrokerageFeeVnd + data.kpis.totalTransferTaxVnd)}
              </div>
              <div className="mt-0.5 text-[10.5px] font-mono text-[#64748B]">
                Phí {fmtCompactVnd(data.kpis.totalBrokerageFeeVnd)} · Thuế {fmtCompactVnd(data.kpis.totalTransferTaxVnd)}
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-[11.5px] text-[#475569]">Trượt Giá Thực Khớp TB</div>
              <div className="mt-1 text-[21px] font-bold text-[#1E56D9]">
                <OdometerValue value={data.kpis.avgSlippageBps} decimals={2} suffix="bps" />
              </div>
              <div className="mt-0.5 text-[11px] font-mono text-[#64748B]">
                Đang treo: {data.kpis.openOrders} lệnh
              </div>
            </div>
          </CobaltPanel>

          {/* Chart Row 1: Daily Buy vs Sell Bar Chart + Cumulative Net Flow Curve */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <CobaltPanel className="admin-stagger-enter lg:col-span-7 p-4">
              <DailyBuySellBarChart
                series={data.dailyOrderFlow}
                selectedDate={selectedDate}
                onSelectDate={(nextD) => {
                  setSelectedDate(nextD)
                  void fetchOrders({ single: nextD })
                }}
              />
            </CobaltPanel>

            <CobaltPanel className="admin-stagger-enter lg:col-span-5 p-4">
              <OrderSizeTierChart tiers={data.orderSizeTiers} orders={data.orders} />
            </CobaltPanel>
          </div>

          {/* Chart Row 2: Top 12 Traded Tickers + Status/OrderType Breakdown + HOSE Session Timing */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Chart 3: Top Traded Tickers Horizontal Stacked Buy/Sell Bars */}
            <CobaltPanel className="admin-stagger-enter lg:col-span-5 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-[14px] font-semibold text-[#0F172A]">
                    Top Mã Cổ Phiếu Giao Dịch Nhiều Nhất (Click Lọc Mã)
                  </h3>
                  <p className="text-[11.5px] text-[#64748B]">
                    Thanh chồng tỷ lệ giá trị MUA (xanh) và BÁN (đỏ) trên từng cổ phiếu
                  </p>
                </div>
                <BarChart3 className="w-4 h-4 text-[#1E56D9]" />
              </div>

              {data.topTickers.length === 0 ? (
                <div className="py-8 text-center text-[12px] text-[#64748B]">Chưa có dữ liệu mã giao dịch.</div>
              ) : (
                <div className="space-y-2">
                  {data.topTickers.slice(0, 9).map((tk) => {
                    const buyW = (tk.buyValueVnd / maxTickerValue) * 100
                    const sellW = (tk.sellValueVnd / maxTickerValue) * 100
                    const activeSym = symbol === tk.symbol
                    return (
                      <button
                        key={tk.symbol}
                        type="button"
                        onClick={() => {
                          const nextSym = activeSym ? "" : tk.symbol
                          setSymbol(nextSym)
                          void fetchOrders({ sym: nextSym })
                        }}
                        className={`w-full grid grid-cols-[54px_1fr_118px] items-center gap-2.5 text-[12px] p-1.5 rounded-[5px] border transition-colors ${
                          activeSym
                            ? "bg-[#EFF4FF] border-[#1E56D9]"
                            : "border-transparent hover:bg-[#F8FAFC]"
                        }`}
                      >
                        <span className="font-mono font-bold text-[#0F172A] text-left">{tk.symbol}</span>
                        <div className="h-4 rounded-[3px] bg-[#F1F5F9] flex overflow-hidden">
                          {buyW > 0 && (
                            <div
                              style={{ width: `${Math.max(2, buyW)}%` }}
                              className="h-full bg-[#0E856F] admin-bar-grow-x"
                            />
                          )}
                          {sellW > 0 && (
                            <div
                              style={{ width: `${Math.max(2, sellW)}%` }}
                              className="h-full bg-[#C43658] admin-bar-grow-x"
                            />
                          )}
                        </div>
                        <span className="font-mono tabular-nums text-right text-[11px] text-[#334155] whitespace-nowrap">
                          {fmtCompactVnd(tk.totalValueVnd)} ({tk.orderCount})
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}

              <table className="sr-only">
                <caption>Top cổ phiếu theo giá trị giao dịch</caption>
                <thead>
                  <tr>
                    <th>Mã CK</th>
                    <th>Số lệnh</th>
                    <th>Tổng giá trị VND</th>
                  </tr>
                </thead>
                <tbody>
                  {data.topTickers.map((t) => (
                    <tr key={`sr-tk-${t.symbol}`}>
                      <td>{t.symbol}</td>
                      <td>{t.orderCount}</td>
                      <td>{t.totalValueVnd}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CobaltPanel>

            {/* Chart 4: Status & Order Type Breakdown */}
            <CobaltPanel className="admin-stagger-enter lg:col-span-3 p-4 flex flex-col justify-between space-y-4">
              <div className="space-y-2.5">
                <h3 className="text-[14px] font-semibold text-[#0F172A]">
                  Cơ Cấu Trạng Thái Lệnh
                </h3>
                {data.statusBreakdown.length === 0 ? (
                  <div className="text-[12px] text-[#64748B]">0 lệnh</div>
                ) : (
                  <>
                    <div className="flex h-6 rounded-[4px] overflow-hidden gap-[2px]">
                      {data.statusBreakdown.map((s, idx) => (
                        <div
                          key={s.status}
                          style={{
                            flex: Math.max(3, s.sharePct),
                            backgroundColor: COBALT_VIZ_SLOTS[idx % COBALT_VIZ_SLOTS.length],
                          }}
                          title={`${s.status}: ${s.count} lệnh (${s.sharePct}%)`}
                        />
                      ))}
                    </div>
                    <div className="space-y-1.5 text-[11.5px]">
                      {data.statusBreakdown.map((s, idx) => (
                        <div key={s.status} className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5">
                            <i
                              style={{ backgroundColor: COBALT_VIZ_SLOTS[idx % COBALT_VIZ_SLOTS.length] }}
                              className="w-2.5 h-2.5 rounded-[2px]"
                            />
                            <span className="font-mono text-[#0F172A]">{s.status}</span>
                          </span>
                          <span className="font-mono tabular-nums text-[#475569]">
                            {s.count} ({s.sharePct}%)
                          </span>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>

              <div className="pt-3 border-t border-[#E2E8F0] space-y-2">
                <h4 className="text-[12.5px] font-semibold text-[#0F172A]">
                  Phân Loại Lệnh Đặt (Order Type)
                </h4>
                <div className="space-y-1.5 text-[11.5px]">
                  {data.orderTypeBreakdown.map((tp) => (
                    <div key={tp.orderType} className="space-y-1">
                      <div className="flex justify-between font-mono">
                        <span className="text-[#0F172A] font-medium">{tp.orderType}</span>
                        <span className="text-[#64748B]">
                          {tp.count} lệnh · {tp.sharePct}%
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-[#EEF2F7] overflow-hidden">
                        <div
                          style={{ width: `${tp.sharePct}%` }}
                          className="h-full bg-[#7E3AF2] rounded-full admin-bar-grow-x"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </CobaltPanel>

            {/* Chart 5: HOSE Intraday Session Habits */}
            <CobaltPanel className="admin-stagger-enter lg:col-span-4 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-[14px] font-semibold text-[#0F172A]">
                    Thói Quen Khung Giờ Đặt Lệnh (Phiên HOSE)
                  </h3>
                  <p className="text-[11.5px] text-[#64748B]">
                    Mật độ vào lệnh theo phiên ATO, Sáng, Chiều, ATC và Ngoài giờ
                  </p>
                </div>
                <Clock className="w-4 h-4 text-[#1E56D9]" />
              </div>

              <div className="space-y-2.5 pt-1">
                {data.sessionBreakdown.map((ss) => {
                  const buyPct = (ss.buyCount / maxSessionCount) * 100
                  const sellPct = (ss.sellCount / maxSessionCount) * 100
                  return (
                    <div key={ss.sessionLabel} className="space-y-1 text-[11.5px]">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-[#0F172A]">{ss.sessionLabel}</span>
                        <span className="font-mono tabular-nums text-[#475569]">
                          <b>{ss.count}</b> lệnh ({fmtCompactVnd(ss.valueVnd)})
                        </span>
                      </div>
                      <div className="h-3.5 rounded-[3px] bg-[#F1F5F9] flex overflow-hidden">
                        {ss.buyCount > 0 && (
                          <div
                            style={{ width: `${Math.max(3, buyPct)}%` }}
                            className="h-full bg-[#0E856F] admin-bar-grow-x"
                            title={`MUA: ${ss.buyCount}`}
                          />
                        )}
                        {ss.sellCount > 0 && (
                          <div
                            style={{ width: `${Math.max(3, sellPct)}%` }}
                            className="h-full bg-[#C43658] admin-bar-grow-x"
                            title={`BÁN: ${ss.sellCount}`}
                          />
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </CobaltPanel>
          </div>

          {/* Chart Row 3: Account NAV History Curve + Open Positions Diverging PnL % Chart */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <CobaltPanel className="admin-stagger-enter lg:col-span-6 p-4 space-y-2">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-[14px] font-semibold text-[#0F172A]">
                    Đường Cong Tài Sản Ròng NAV & Tỷ Trọng Tiền Mặt
                  </h3>
                  <p className="text-[11.5px] text-[#64748B]">
                    Đối chiếu hiệu quả tài sản ròng thực tế song hành cùng lịch sử khớp lệnh
                  </p>
                </div>
                <TrendingUp className="w-4 h-4 text-[#1E56D9]" />
              </div>
              <AccountNavCurveChart navHistory={data.portfolioSnapshot.navHistory} />
            </CobaltPanel>

            <CobaltPanel className="admin-stagger-enter lg:col-span-6 p-4 space-y-3">
              <div>
                <h3 className="text-[14px] font-semibold text-[#0F172A]">
                  Danh Mục Vị Thế Đang Nắm Giữ & Lãi/Lỗ Tạm Tính (positions:{" "}
                  {data.portfolioSnapshot.positions.length})
                </h3>
                <p className="text-[11.5px] text-[#64748B]">
                  Biểu đồ phân kỳ 0% lãi/lỗ tạm tính của các mã đang nằm trong danh mục
                </p>
              </div>

              {data.portfolioSnapshot.positions.length === 0 ? (
                <div className="py-10 text-center text-[12.5px] text-[#64748B]">
                  Tài khoản đang chọn hiện giữ 100% tiền mặt (0 vị thế cổ phiếu mở).
                </div>
              ) : (
                <div className="space-y-2 max-h-[175px] overflow-y-auto pr-1">
                  {data.portfolioSnapshot.positions.map((pos) => {
                    const pctWidth = Math.min(1, Math.abs(pos.unrealizedPnlPct) / maxPosPnlAbs) * 50
                    const isGain = pos.unrealizedPnlPct >= 0
                    return (
                      <div
                        key={pos.id}
                        className="grid grid-cols-[95px_1fr_125px] items-center gap-2.5 text-[12px]"
                      >
                        <div className="font-mono">
                          <b className="text-[#0F172A]">{pos.symbol}</b>{" "}
                          <span className="text-[10.5px] text-[#64748B]">
                            {pos.quantity.toLocaleString("vi-VN")}
                          </span>
                        </div>
                        <div className="relative h-4 rounded-[3px] bg-[#F1F5F9]">
                          <div className="absolute left-1/2 top-0 bottom-0 w-[1.5px] bg-[#94A3B8] z-10" />
                          <div
                            style={{
                              left: isGain ? "50%" : `calc(50% - ${pctWidth}%)`,
                              width: `${Math.max(2, pctWidth)}%`,
                              backgroundColor: isGain ? "#0E856F" : "#C43658",
                            }}
                            className="absolute top-0.5 bottom-0.5 rounded-[2px] transition-all duration-300"
                          />
                        </div>
                        <div
                          className={`font-mono tabular-nums text-right text-[11px] font-semibold whitespace-nowrap ${
                            isGain ? "text-[#0E856F]" : "text-[#BE123C]"
                          }`}
                        >
                          {isGain ? "+" : ""}
                          {pos.unrealizedPnlPct}% ({fmtCompactVnd(pos.unrealizedPnl)})
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </CobaltPanel>
          </div>

          {/* Full Expandable Order Book + Execution Receipt Table */}
          <CobaltPanel className="admin-stagger-enter p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E2E8F0]">
              <div>
                <h3 className="text-[14.5px] font-semibold text-[#0F172A]">
                  Sổ Lệnh Chi Tiết & Biên Lai Thực Khớp (orders ⋈ order_executions: {data.orders.length} lệnh)
                </h3>
                <p className="text-[12px] text-[#64748B]">
                  Bấm vào bất kỳ dòng lệnh nào để bung Biên lai Khớp lệnh, Lý do vào/ra lệnh, Cây nến phiên và Cấu trúc kỹ thuật MA10/20/50/200
                </p>
              </div>
            </div>

            {data.orders.length === 0 ? (
              <div className="py-10 text-center text-[12.5px] text-[#64748B]">
                Không có lệnh giao dịch nào khớp điều kiện lọc hiện tại.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[12px] border-collapse">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-left text-[10.5px] font-semibold text-[#64748B] uppercase">
                      <th className="py-2 pr-2">Thời gian</th>
                      <th className="py-2 px-2">Người dùng</th>
                      <th className="py-2 px-2">Mã</th>
                      <th className="py-2 px-2">Chiều / Loại</th>
                      <th className="py-2 px-2 text-right whitespace-nowrap">KL (CP)</th>
                      <th className="py-2 px-2 text-right whitespace-nowrap">Giá đặt / Khớp</th>
                      <th className="py-2 px-2 text-right whitespace-nowrap">Giá trị Gộp</th>
                      <th className="py-2 px-2 text-right whitespace-nowrap">Phí + Thuế</th>
                      <th className="py-2 px-2">Trạng thái</th>
                      <th className="py-2 pl-2 text-right whitespace-nowrap sticky right-0 bg-white">
                        Chi tiết / Hủy
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {data.orders.map((o) => {
                      const isOpenRow = expandedOrderId === o.id
                      const canCancel = canManage && !o.isFilled && o.status !== "CANCELLED"
                      const ctx = o.decisionContext
                      const reasonText =
                        ctx && typeof ctx.reason === "string" ? ctx.reason : null

                      return (
                        <Fragment key={o.id}>
                          <tr
                            onClick={() => setExpandedOrderId(isOpenRow ? null : o.id)}
                            className={`cursor-pointer transition-colors ${
                              isOpenRow ? "bg-[#EFF4FF]/60" : "hover:bg-[#F8FAFC]"
                            }`}
                          >
                            <td className="py-2.5 pr-2 font-mono text-[11px] text-[#475569] whitespace-nowrap">
                              <div>{fmtDateTime(o.createdAt)}</div>
                              <div className="text-[10px] text-[#94A3B8]">{o.sessionLabel}</div>
                            </td>

                            <td className="py-2.5 px-2">
                              <div className="font-semibold text-[#0F172A] truncate max-w-[155px]">
                                {o.userDisplayName}
                              </div>
                              <div className="font-mono text-[10.5px] text-[#64748B]">
                                {o.userEmailMask}
                              </div>
                            </td>

                            <td className="py-2.5 px-2 font-mono font-bold text-[#0F172A]">
                              {o.symbol}
                            </td>

                            <td className="py-2.5 px-2 whitespace-nowrap">
                              <StatusBadge tone={o.side === "BUY" ? "good" : "crit"}>
                                {o.side} · {o.orderType}
                              </StatusBadge>
                            </td>

                            <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold">
                              {o.quantity.toLocaleString("vi-VN")}
                            </td>

                            <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                              <div>{o.executedPrice !== null ? fmtVnd(o.executedPrice) : o.orderPrice !== null ? fmtVnd(o.orderPrice) : "MP"}</div>
                              {o.slippageBps !== 0 && (
                                <div className="text-[10px] text-[#C96A16]">
                                  Slippage: {o.slippageBps} bps
                                </div>
                              )}
                            </td>

                            <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-[#0F172A] whitespace-nowrap">
                              {fmtCompactVnd(o.grossValueVnd)}
                            </td>

                            <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[11px] text-[#64748B] whitespace-nowrap">
                              {o.brokerageFeeVnd + o.transferTaxVnd > 0
                                ? fmtVnd(o.brokerageFeeVnd + o.transferTaxVnd)
                                : "0 ₫"}
                            </td>

                            <td className="py-2.5 px-2 whitespace-nowrap">
                              <StatusBadge
                                tone={
                                  o.isFilled
                                    ? "good"
                                    : o.status === "CANCELLED"
                                      ? "neutral"
                                      : "warn"
                                }
                              >
                                {o.status}
                              </StatusBadge>
                            </td>

                            <td
                              className="py-2.5 pl-2 text-right whitespace-nowrap space-x-1 sticky right-0 bg-white"
                              onClick={(e) => e.stopPropagation()}
                            >
                              {canCancel && (
                                <CobaltButton
                                  variant="danger"
                                  size="sm"
                                  onClick={() => {
                                    const reason = `Hủy khẩn cấp lệnh treo ${o.symbol} (${o.side}) từ Trung tâm Sổ lệnh.`
                                    onRequestStepUp({
                                      actionType: "OMS_ADMIN_CANCEL_ORDER",
                                      summary: `Hủy lệnh ${o.side} ${o.quantity} ${o.symbol} của ${o.userDisplayName}`,
                                      payload: { orderId: o.id, reason },
                                      execute: async (token) => {
                                        await adminApi.cancelOrder(o.id, reason, token)
                                        onNotify(`Đã hủy lệnh ${o.symbol} & ghi sổ cái SHA-256`)
                                        await fetchOrders()
                                      },
                                    })
                                  }}
                                >
                                  Hủy (Sudo)
                                </CobaltButton>
                              )}
                              <CobaltButton
                                variant="ghost"
                                size="sm"
                                onClick={() => setExpandedOrderId(isOpenRow ? null : o.id)}
                              >
                                {isOpenRow ? (
                                  <ChevronUp className="w-3.5 h-3.5 text-[#1E56D9]" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                )}
                              </CobaltButton>
                            </td>
                          </tr>

                          {isOpenRow && (
                            <tr className="bg-[#F8FAFC]">
                              <td colSpan={10} className="p-3.5 border-b border-[#E2E8F0]">
                                <div className="space-y-2 text-[12px]">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="font-mono text-[11.5px] text-[#334155]">
                                      <b>Order UUID:</b> {o.id} · <b>Chế độ khớp:</b>{" "}
                                      {o.executionMode ?? "OMS_LIVE"} · <b>Biến động tiền mặt ròng:</b>{" "}
                                      <span className="text-[#1E56D9] font-semibold">
                                        {fmtVnd(o.cashDeltaVnd)}
                                      </span>
                                    </div>
                                    <div className="font-mono text-[11px] text-[#64748B]">
                                      Phí MG: {fmtVnd(o.brokerageFeeVnd)} · Thuế chuyển nhượng:{" "}
                                      {fmtVnd(o.transferTaxVnd)}
                                    </div>
                                  </div>

                                  {reasonText && (
                                    <div className="p-2.5 rounded-[5px] bg-white border border-[#CBD5E1] text-[#0F172A]">
                                      <span className="font-semibold text-[#1E56D9] mr-1.5">
                                        Lý do & Tín hiệu Quyết định:
                                      </span>
                                      {reasonText}
                                    </div>
                                  )}

                                  {ctx && (
                                    <pre className="p-2.5 rounded-[5px] bg-white border border-[#E2E8F0] font-mono text-[11px] text-[#334155] max-h-[200px] overflow-auto">
                                      {JSON.stringify(ctx, null, 2)}
                                    </pre>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CobaltPanel>
        </div>
      )}
    </PanelDataBoundary>
  )
}
