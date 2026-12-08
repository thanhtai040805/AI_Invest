"use client"

import { useMemo, useRef, useState, type CSSProperties } from "react"
import {
  Activity,
  ArrowUpRight,
  Coins,
  Database,
  HardDrive,
  Layers,
  ReceiptText,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Users,
} from "lucide-react"
import {
  adminApi,
  type AdminSessionInfo,
  type ExecutiveOverviewResponse,
} from "@/lib/api/admin"
import { COBALT_VIZ_SLOTS, CobaltLatencyChart } from "./AdminCharts"
import { DataQualityCard } from "./DataQualityCard"
import {
  CobaltButton,
  CobaltPanel,
  HashCopyBadge,
  OdometerValue,
  PanelDataBoundary,
  StatusBadge,
} from "./AdminPrimitives"

function fmtCompactVnd(val: number): string {
  const abs = Math.abs(val)
  if (abs >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(2)} tỷ ₫`
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(1)} tr ₫`
  return `${Math.round(val).toLocaleString("vi-VN")} ₫`
}

// ── 240° Precision Radial Arc Gauge (GPU stroke-dashoffset transition) ──────

function RadialArcGauge({
  label,
  sublabel,
  pct,
  color,
}: {
  label: string
  sublabel: string
  pct: number
  color: string
}) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0))
  const R = 36
  const C = 2 * Math.PI * R
  const arcLen = C * (240 / 360)
  const filledLen = arcLen * (clamped / 100)

  return (
    <div className="flex items-center gap-3 py-2">
      <div className="relative w-[86px] h-[74px] shrink-0 grid place-items-center">
        <svg viewBox="0 0 92 82" className="w-full h-full overflow-visible" aria-hidden="true">
          {/* Background 240° track */}
          <circle
            cx="46"
            cy="46"
            r={R}
            fill="none"
            stroke="#E2E8F0"
            strokeWidth="6.5"
            strokeLinecap="round"
            strokeDasharray={`${arcLen} ${C}`}
            transform="rotate(150 46 46)"
          />
          {/* Active filled 240° arc */}
          <circle
            cx="46"
            cy="46"
            r={R}
            fill="none"
            stroke={color}
            strokeWidth="6.5"
            strokeLinecap="round"
            strokeDasharray={`${filledLen} ${C}`}
            transform="rotate(150 46 46)"
            className="transition-[stroke-dasharray] duration-500 ease-[var(--ease-out-expo)]"
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center pt-1">
          <span className="font-mono tabular-nums text-[14px] font-bold text-[#0F172A]">
            {clamped.toFixed(1)}%
          </span>
        </div>
      </div>

      <div className="min-w-0">
        <div className="text-[12.5px] font-semibold text-[#0F172A] truncate">{label}</div>
        <div className="text-[11.5px] text-[#64748B] font-mono tabular-nums">{sublabel}</div>
      </div>
    </div>
  )
}

// ── Synchronized Two-Panel Platform Pulse Chart (Zero Dual-Axis!) ───────────

function PlatformPulseDualPanelChart({
  series,
}: {
  series: Array<{ date: string; ordersCount: number; grossOrderVnd: number; aiWorkloadsCount: number }>
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)

  const rows =
    series.length >= 2
      ? series
      : [
          { date: "T-1", ordersCount: 0, grossOrderVnd: 0, aiWorkloadsCount: 0 },
          {
            date: series[0]?.date ?? "Hôm nay",
            ordersCount: series[0]?.ordersCount ?? 0,
            grossOrderVnd: series[0]?.grossOrderVnd ?? 0,
            aiWorkloadsCount: series[0]?.aiWorkloadsCount ?? 0,
          },
        ]

  const W = 600
  const H = 224
  const pad = { l: 42, r: 16, topA: 14, botA: 98, topB: 122, botB: 202 }
  const plotW = W - pad.l - pad.r
  const hA = pad.botA - pad.topA
  const hB = pad.botB - pad.topB

  const maxOrders = Math.max(4, ...rows.map((r) => r.ordersCount))
  const maxAi = Math.max(10, ...rows.map((r) => r.aiWorkloadsCount))

  const xAt = (i: number) => pad.l + ((i + 0.5) / rows.length) * plotW
  const barW = Math.max(6, Math.min(22, (plotW / rows.length) * 0.62))
  const yOrder = (v: number) => pad.botA - (Math.min(maxOrders, Math.max(0, v)) / maxOrders) * hA
  const yAi = (v: number) => pad.botB - (Math.min(maxAi, Math.max(0, v)) / maxAi) * hB

  const aiPoints = rows.map((r, i) => `${xAt(i).toFixed(1)},${yAi(r.aiWorkloadsCount).toFixed(1)}`).join(" ")
  const aiArea = `${xAt(0).toFixed(1)},${pad.botB} ${aiPoints} ${xAt(rows.length - 1).toFixed(1)},${pad.botB}`

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-semibold text-[#0F172A]">
            Nhịp Đập Giao Dịch OMS & Tác Vụ AI Theo Phiên (Synchronized Panels)
          </h3>
          <p className="text-[12px] text-[#64748B]">
            2 thang đo độc lập đồng bộ trục thời gian: Khớp lệnh OMS (trên) & Lượt chạy AI/12 Agents (dưới)
          </p>
        </div>
        <div className="flex items-center gap-3 text-[11.5px] text-[#475569]">
          <span className="inline-flex items-center gap-1.5">
            <i className="w-2.5 h-2.5 rounded-[2px] bg-[#0E856F] inline-block" />
            Lệnh OMS
          </span>
          <span className="inline-flex items-center gap-1.5">
            <i className="w-3 h-[3px] rounded-full bg-[#1E56D9] inline-block" />
            Tác vụ AI & Agents
          </span>
        </div>
      </div>

      <div className="relative">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label="Biểu đồ đồng bộ số lượng lệnh OMS và số lượt tác vụ AI theo ngày"
          className="w-full h-auto block select-none cursor-crosshair"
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
          {/* Panel A Grid: Orders */}
          {[0, Math.round(maxOrders / 2), maxOrders].map((tk) => (
            <g key={`oa-${tk}`}>
              <line x1={pad.l} x2={W - pad.r} y1={yOrder(tk)} y2={yOrder(tk)} stroke="#EDF1F7" strokeWidth="1" />
              <text x={pad.l - 6} y={yOrder(tk) + 3.5} textAnchor="end" fontSize="10" fill="#64748B" className="font-mono">
                {tk}
              </text>
            </g>
          ))}

          {rows.map((r, i) => {
            const bh = Math.max(r.ordersCount > 0 ? 3 : 0, pad.botA - yOrder(r.ordersCount))
            return (
              <rect
                key={`ord-${r.date}`}
                x={xAt(i) - barW / 2}
                y={pad.botA - bh}
                width={barW}
                height={bh}
                rx="2.5"
                fill={hoverIdx === i ? "#0B6B59" : "#0E856F"}
                className="admin-bar-grow-y"
              />
            )
          })}

          {/* Divider Label between Panel A & Panel B */}
          <line x1={pad.l} x2={W - pad.r} y1={109} y2={109} stroke="#CBD5E1" strokeDasharray="3 3" strokeWidth="1" />

          {/* Panel B Grid: AI & Agent Runs */}
          {[0, Math.round(maxAi / 2), maxAi].map((tk) => (
            <g key={`ai-${tk}`}>
              <line x1={pad.l} x2={W - pad.r} y1={yAi(tk)} y2={yAi(tk)} stroke="#EDF1F7" strokeWidth="1" />
              <text x={pad.l - 6} y={yAi(tk) + 3.5} textAnchor="end" fontSize="10" fill="#64748B" className="font-mono">
                {tk}
              </text>
            </g>
          ))}

          <polygon points={aiArea} fill="#1E56D9" opacity="0.1" />
          <polyline
            points={aiPoints}
            fill="none"
            stroke="#1E56D9"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="admin-line-draw"
          />

          {rows.map((r, i) => (
            <circle
              key={`pt-${r.date}`}
              cx={xAt(i)}
              cy={yAi(r.aiWorkloadsCount)}
              r={hoverIdx === i ? 4.2 : 2.6}
              fill="#1E56D9"
              stroke="#FFFFFF"
              strokeWidth="1.6"
            />
          ))}

          {/* X-axis Dates */}
          {rows.map((r, i) =>
            i === 0 || i === rows.length - 1 || i === Math.floor(rows.length / 2) ? (
              <text
                key={`xl-${r.date}`}
                x={xAt(i)}
                y={H - 5}
                textAnchor="middle"
                fontSize="10"
                fill="#64748B"
                className="font-mono"
              >
                {r.date.slice(5)}
              </text>
            ) : null,
          )}

          {/* Synchronized Crosshair across Both Panels */}
          {hoverIdx !== null && rows[hoverIdx] && (
            <line
              x1={xAt(hoverIdx)}
              x2={xAt(hoverIdx)}
              y1={pad.topA}
              y2={pad.botB}
              stroke="#64748B"
              strokeWidth="1"
              strokeDasharray="2 2"
            />
          )}
        </svg>

        {hoverIdx !== null && rows[hoverIdx] && (
          <div className="pointer-events-none absolute top-1 right-2 rounded-[6px] bg-white/96 border border-[#CBD5E1] px-2.5 py-1.5 shadow-md font-mono tabular-nums text-[11px] text-[#0F172A]">
            <div className="font-semibold text-[#1E56D9]">{rows[hoverIdx].date}</div>
            <div>Lệnh OMS: {rows[hoverIdx].ordersCount} ({fmtCompactVnd(rows[hoverIdx].grossOrderVnd)})</div>
            <div>Tác vụ AI/Agent: {rows[hoverIdx].aiWorkloadsCount.toLocaleString("vi-VN")} lượt</div>
          </div>
        )}

        <table className="sr-only">
          <caption>Nhịp đập lệnh OMS và tác vụ AI theo ngày</caption>
          <thead>
            <tr>
              <th>Ngày</th>
              <th>Số lệnh OMS</th>
              <th>Giá trị lệnh VND</th>
              <th>Tác vụ AI</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`sr-p-${r.date}`}>
                <td>{r.date}</td>
                <td>{r.ordersCount}</td>
                <td>{r.grossOrderVnd}</td>
                <td>{r.aiWorkloadsCount}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── Interactive Animated 5-Tier Architecture & Data-Flow Topology SVG ───────

function LiveArchitectureTopologyDiagram({
  overview,
}: {
  overview: ExecutiveOverviewResponse
}) {
  const [selectedNodeIdx, setSelectedNodeIdx] = useState<number>(0)

  const svcByPrefix = (prefix: string) =>
    overview.services.find((s) => s.name.toLowerCase().startsWith(prefix.toLowerCase()))

  const pgSvc = svcByPrefix("postgres")
  const redisSvc = svcByPrefix("redis")
  const bffSvc = svcByPrefix("backend")
  const aiSvc = svcByPrefix("ai-engine")
  const sagSvc = svcByPrefix("sag-api")

  const nodes = [
    {
      id: "bff",
      title: "Express BFF Gateway",
      sub: `P95 ${overview.kpis.bffP95Ms}ms · WS ${overview.kpis.socketConnections}`,
      zone: "Tier 2 · Zero-Trust",
      status: bffSvc?.status ?? "good",
      detail: bffSvc?.detail ?? "HttpOnly Cookie + CSRF + Step-Up Sudo 180s",
      x: 220,
      y: 96,
      w: 174,
      h: 64,
    },
    {
      id: "pg",
      title: "PostgreSQL 16 Core",
      sub: `${overview.kpis.pgLatencyMs}ms · ${overview.kpis.pgDbSizeGb ?? 0}GB`,
      zone: "Tier 5 · WORM Ledger",
      status: pgSvc?.status ?? "good",
      detail: pgSvc?.detail ?? "Core Relational & Quant Store",
      x: 500,
      y: 12,
      w: 224,
      h: 52,
    },
    {
      id: "redis",
      title: "Redis 512MB Cache",
      sub: `${overview.kpis.redisUtilizationPct}% · noeviction`,
      zone: "Tier 5 · State & PubSub",
      status: redisSvc?.status ?? "degraded",
      detail: redisSvc?.detail ?? "Session & Quote Snapshot Store",
      x: 500,
      y: 74,
      w: 224,
      h: 52,
    },
    {
      id: "ai",
      title: "12-Agent Quant Engine",
      sub: aiSvc?.status === "good" ? "ONLINE · :8000" : "DEGRADED",
      zone: "Tier 3 · FastAPI HMAC",
      status: aiSvc?.status ?? "degraded",
      detail: aiSvc?.detail ?? "12 Institutional Agents & Risk Gate",
      x: 500,
      y: 136,
      w: 224,
      h: 52,
    },
    {
      id: "sag",
      title: "SAG v2 Research Engine",
      sub: `Outbox: ${overview.kpis.pendingOutbox}`,
      zone: "Isolated Profile",
      status: sagSvc?.status ?? "degraded",
      detail: sagSvc?.detail ?? "Isolated Financial Evidence RAG",
      x: 500,
      y: 204,
      w: 224,
      h: 52,
    },
  ]

  const colorForStatus = (st: string) => {
    if (st === "good") return "#0E856F"
    if (st === "warn") return "#C96A16"
    if (st === "crit") return "#C43658"
    return "#64748B"
  }

  const activeNode = nodes[selectedNodeIdx] ?? nodes[0]

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[14.5px] font-semibold text-[#0F172A]">
            Sơ Đồ Kiến Trúc 5 Tầng & Luồng Dữ Liệu Trực Tiếp (Interactive Topology)
          </h3>
          <p className="text-[12px] text-[#64748B]">
            Xung gói tin thời gian thực qua Cổng Zero-Trust BFF · Bấm vào từng nút hạ tầng để soi thông số sâu
          </p>
        </div>
        <StatusBadge tone="cobalt">Socket.IO: {overview.kpis.socketConnections} kết nối</StatusBadge>
      </div>

      <div className="rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] p-2.5 overflow-x-auto">
        <svg
          viewBox="0 0 744 268"
          role="img"
          aria-label="Sơ đồ kiến trúc 5 tầng AIInvest và trạng thái kết nối trực tiếp"
          className="w-full min-w-[620px] h-auto block select-none"
        >
          {/* Subtle architectural dot-grid background */}
          <defs>
            <pattern id="cobalt-grid" width="18" height="18" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="0.85" fill="#CBD5E1" opacity="0.65" />
            </pattern>
          </defs>
          <rect x="0" y="0" width="744" height="268" fill="url(#cobalt-grid)" rx="4" />

          {/* Client Entry Node */}
          <g>
            <rect
              x="14"
              y="98"
              width="144"
              height="60"
              rx="6"
              fill="#FFFFFF"
              stroke="#1E56D9"
              strokeWidth="1.4"
            />
            <circle cx="30" cy="118" r="4" fill="#1E56D9" />
            <circle cx="30" cy="118" r="4" fill="#1E56D9" className="admin-radar-ring" />
            <text x="41" y="122" fontSize="11.5" fontWeight="700" fill="#0F172A">
              Admin & Web UI
            </text>
            <text x="26" y="142" fontSize="10" fill="#475569" className="font-mono">
              Next.js :3000 · SSE
            </text>
          </g>

          {/* Wire: Client -> BFF */}
          <path d="M 158 128 L 220 128" fill="none" stroke="#BFDBFE" strokeWidth="2" />
          <path
            d="M 158 128 L 220 128"
            fill="none"
            stroke="#1E56D9"
            strokeWidth="2.4"
            strokeLinecap="round"
            className="admin-flow-packet"
          />

          {/* Wires: BFF -> 4 Downstream Subsystems */}
          {[
            { yEnd: 38, st: pgSvc?.status ?? "good" },
            { yEnd: 100, st: redisSvc?.status ?? "degraded" },
            { yEnd: 162, st: aiSvc?.status ?? "degraded" },
            { yEnd: 230, st: sagSvc?.status ?? "degraded" },
          ].map((w, idx) => {
            const d = `M 394 128 C 446 128, 444 ${w.yEnd}, 500 ${w.yEnd}`
            const live = w.st === "good"
            return (
              <g key={idx}>
                <path d={d} fill="none" stroke="#CBD5E1" strokeWidth="1.6" />
                {live && (
                  <path
                    d={d}
                    fill="none"
                    stroke={idx === 0 ? "#1E56D9" : idx === 2 ? "#0E856F" : "#7E3AF2"}
                    strokeWidth="2.3"
                    strokeLinecap="round"
                    className="admin-flow-packet"
                  />
                )}
              </g>
            )
          })}

          {/* Rule 06 Hard Isolation Barrier between AI-Engine and SAG-API */}
          <line
            x1="494"
            x2="730"
            y1="196"
            y2="196"
            stroke="#C43658"
            strokeWidth="1.3"
            strokeDasharray="4 3"
          />
          <rect x="548" y="187" width="128" height="17" rx="3" fill="#FFF1F2" stroke="#FECDD3" />
          <text x="612" y="198.5" textAnchor="middle" fontSize="9.2" fontWeight="700" fill="#BE123C" className="font-mono">
            RULE 06: 0 KẾT NỐI
          </text>

          {/* Interactive Service Nodes */}
          {nodes.map((n, idx) => {
            const selected = selectedNodeIdx === idx
            const dotColor = colorForStatus(n.status)
            return (
              <g
                key={n.id}
                onClick={() => setSelectedNodeIdx(idx)}
                className="cursor-pointer"
              >
                <rect
                  x={n.x}
                  y={n.y}
                  width={n.w}
                  height={n.h}
                  rx="6"
                  fill={selected ? "#EFF4FF" : "#FFFFFF"}
                  stroke={selected ? "#1E56D9" : "#CBD5E1"}
                  strokeWidth={selected ? "1.8" : "1.1"}
                />
                <circle cx={n.x + 14} cy={n.y + 19} r="4" fill={dotColor} />
                {n.status === "good" && (
                  <circle cx={n.x + 14} cy={n.y + 19} r="4" fill={dotColor} className="admin-radar-ring" />
                )}
                <text x={n.x + 25} y={n.y + 23} fontSize="11.5" fontWeight="700" fill="#0F172A">
                  {n.title}
                </text>
                <text x={n.x + 14} y={n.y + 41} fontSize="10" fill="#475569" className="font-mono">
                  {n.sub}
                </text>
              </g>
            )
          })}
        </svg>
      </div>

      {/* Selected Node Live Inspector Bar */}
      <div className="px-3 py-2 rounded-[5px] bg-[#EFF4FF]/65 border border-[#BFDBFE] flex flex-wrap items-center justify-between gap-2 text-[12px]">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge tone={activeNode.status === "good" ? "good" : activeNode.status === "warn" ? "warn" : "neutral"}>
            {activeNode.status.toUpperCase()}
          </StatusBadge>
          <span className="font-semibold text-[#0F172A]">{activeNode.title}</span>
          <span className="text-[#475569]">({activeNode.zone}):</span>
          <span className="font-mono text-[#1E56D9]">{activeNode.detail}</span>
        </div>
      </div>
    </div>
  )
}

// ── Main Redesigned Executive Overview & Infrastructure NOC Module ──────────

export function ExecutiveOverviewModule({
  session,
  overview,
  loading,
  error,
  onReload,
  onNavigateModule,
  onNotify,
}: {
  session: AdminSessionInfo
  overview: ExecutiveOverviewResponse | null
  loading: boolean
  error: string | null
  onReload: () => Promise<void> | void
  onNavigateModule: (mod: "users" | "tokens" | "orders" | "quant" | "sag" | "security") => void
  onNotify: (msg: string) => void
}) {
  const [tableMetricMode, setTableMetricMode] = useState<"size" | "rows">("size")
  const [savingFlag, setSavingFlag] = useState(false)
  const [budgetDraft, setBudgetDraft] = useState<number | null>(null)

  const topTables = useMemo(() => overview?.pgInternals?.topTables ?? [], [overview])
  const maxTableSizeMb = useMemo(
    () => Math.max(1, ...topTables.map((t) => t.sizeMb)),
    [topTables],
  )
  const maxTableRows = useMemo(
    () => Math.max(1, ...topTables.map((t) => t.liveRows)),
    [topTables],
  )

  const canManageFlags = session.permissions.includes("flags:manage")

  return (
    <PanelDataBoundary loading={loading && !overview} error={error} onRetry={onReload}>
      {overview && (
        <div className="space-y-4">
          {/* Row 1: Synthesized Live Takeaway + Quick Navigation Launchers */}
          <CobaltPanel
            refreshing={loading}
            className="admin-stagger-enter px-4 py-3 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-7 h-7 rounded-[5px] bg-[#EFF4FF] text-[#1E56D9] grid place-items-center shrink-0">
                <Activity className="w-4 h-4" />
              </span>
              <div className="text-[12.5px] text-[#0F172A] min-w-0">
                <span className="font-semibold text-[#1E56D9] mr-1.5">Trung tâm Chỉ huy Trực tiếp:</span>
                <span>{overview.takeaway}</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <CobaltButton variant="secondary" size="sm" onClick={() => onNavigateModule("users")}>
                <Users className="w-3.5 h-3.5 text-[#1E56D9]" />
                Người dùng ({overview.kpis.totalUsers ?? 0})
                <ArrowUpRight className="w-3 h-3 opacity-60" />
              </CobaltButton>
              <CobaltButton variant="secondary" size="sm" onClick={() => onNavigateModule("tokens")}>
                <Coins className="w-3.5 h-3.5 text-[#0E856F]" />
                Token AI
                <ArrowUpRight className="w-3 h-3 opacity-60" />
              </CobaltButton>
              <CobaltButton variant="secondary" size="sm" onClick={() => onNavigateModule("orders")}>
                <ReceiptText className="w-3.5 h-3.5 text-[#7E3AF2]" />
                Sổ lệnh ({overview.kpis.totalOrders ?? 0})
                <ArrowUpRight className="w-3 h-3 opacity-60" />
              </CobaltButton>
              <CobaltButton variant="ghost" size="sm" onClick={onReload}>
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
                Làm mới
              </CobaltButton>
            </div>
          </CobaltPanel>

          {/* Row 2: 6-Cell Precision Odometer KPI Matrix (Single 8px Panel, 1px Hairline Dividers, Zero Nested Cards) */}
          <CobaltPanel
            refreshing={loading}
            className="admin-stagger-enter grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 divide-y md:divide-y-0 md:divide-x divide-[#E2E8F0]"
          >
            <div className="p-3.5">
              <div className="text-[11.5px] font-medium text-[#475569]">Độ trễ Cổng BFF (P95)</div>
              <div className="mt-1 text-[22px] font-bold text-[#0F172A]">
                <OdometerValue value={overview.kpis.bffP95Ms} decimals={1} suffix="ms" />
              </div>
              <div className="mt-1 text-[11px] font-mono text-[#0E856F]">
                P50 {overview.kpis.bffP50Ms}ms · P99 {overview.kpis.bffP99Ms}ms
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-[11.5px] font-medium text-[#475569]">Kho Dữ liệu PostgreSQL 16</div>
              <div className="mt-1 text-[22px] font-bold text-[#1E56D9]">
                <OdometerValue value={overview.kpis.pgDbSizeGb ?? 0} decimals={2} suffix="GB" />
              </div>
              <div className="mt-1 text-[11px] font-mono text-[#475569]">
                {((overview.kpis.pgTotalRows ?? 0) / 1_000_000).toFixed(2)}M dòng · {overview.kpis.pgLatencyMs}ms
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-[11.5px] font-medium text-[#475569]">Shared Buffer & Giao dịch</div>
              <div className="mt-1 text-[22px] font-bold text-[#0F172A]">
                <OdometerValue value={overview.kpis.pgBufferHitPct ?? 99} decimals={1} suffix="%" />
              </div>
              <div className="mt-1 text-[11px] font-mono text-[#0E856F]">
                {overview.pgInternals?.activeBackends ?? 1} kết nối · Commit {overview.pgInternals?.commitSuccessPct ?? 100}%
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-[11.5px] font-medium text-[#475569]">Bộ nhớ Redis (noeviction)</div>
              <div className="mt-1 text-[22px] font-bold text-[#0F172A]">
                <OdometerValue value={overview.kpis.redisUtilizationPct} decimals={1} suffix="%" />
              </div>
              <div className="mt-1.5 h-1.5 rounded-full bg-[#E2E8F0] overflow-hidden">
                <div
                  style={{
                    width: `${Math.min(100, overview.kpis.redisUtilizationPct)}%`,
                    backgroundColor:
                      overview.kpis.redisUtilizationPct >= 85
                        ? "#C43658"
                        : overview.kpis.redisUtilizationPct >= 70
                          ? "#C96A16"
                          : "#1E56D9",
                  }}
                  className="h-full transition-all duration-300"
                />
              </div>
              <div className="mt-1 text-[10.5px] font-mono text-[#64748B]">
                {overview.kpis.redisUsedMb}/{overview.kpis.redisMaxMb} MB
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-[11.5px] font-medium text-[#475569]">Tài khoản & Sổ lệnh OMS</div>
              <div className="mt-1 text-[22px] font-bold text-[#0F172A]">
                <OdometerValue value={overview.kpis.totalOrders ?? 0} suffix="lệnh" />
              </div>
              <div className="mt-1 text-[11px] font-mono text-[#475569]">
                {overview.kpis.totalUsers ?? 0} users · {overview.kpis.openPositions ?? 0} vị thế mở
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-[11.5px] font-medium text-[#475569]">Sổ cái Bất biến SHA-256</div>
              <div className="mt-1 text-[22px] font-bold text-[#0F172A]">
                <OdometerValue value={overview.kpis.latestLedgerBlockId} prefix="#" />
              </div>
              <div className="mt-1 flex items-center gap-1.5">
                <HashCopyBadge hash={overview.kpis.latestLedgerHash} />
              </div>
            </div>
          </CobaltPanel>

          {/* Row 3: Interactive Animated 5-Tier Topology SVG + 3 Radial 240° Gauges */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <CobaltPanel
              style={{ "--stagger-idx": 1 } as CSSProperties}
              className="admin-stagger-enter lg:col-span-8 p-4"
            >
              <LiveArchitectureTopologyDiagram overview={overview} />
            </CobaltPanel>

            <CobaltPanel
              style={{ "--stagger-idx": 2 } as CSSProperties}
              className="admin-stagger-enter lg:col-span-4 p-4 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between pb-2.5 border-b border-[#E2E8F0]">
                  <div>
                    <h3 className="text-[14px] font-semibold text-[#0F172A]">
                      Đồng Hồ Hiệu Suất Lõi Hạ Tầng
                    </h3>
                    <p className="text-[11.5px] text-[#64748B]">
                      Đo trực tiếp từ pg_stat_database & đường ống BCTC
                    </p>
                  </div>
                  <Database className="w-4 h-4 text-[#1E56D9]" />
                </div>

                <div className="divide-y divide-[#F1F5F9] mt-1">
                  <RadialArcGauge
                    label="PG16 Buffer Cache Hit"
                    sublabel={`${overview.pgInternals?.activeBackends ?? 1} phiên kết nối trực tiếp`}
                    pct={overview.pgInternals?.bufferCacheHitPct ?? 99}
                    color="#1E56D9"
                  />
                  <RadialArcGauge
                    label="Tỷ Lệ Commit Giao Dịch"
                    sublabel={`${((overview.pgInternals?.commits ?? 0) / 1_000_000).toFixed(2)}M commits · ${overview.pgInternals?.rollbacks ?? 0} rollback`}
                    pct={overview.pgInternals?.commitSuccessPct ?? 100}
                    color="#0E856F"
                  />
                  <RadialArcGauge
                    label="Độ Phủ BCTC MinerU OCR"
                    sublabel={`${overview.bctcPipeline?.ocrCompleted ?? 0}/${overview.bctcPipeline?.totalRecords ?? 0} báo cáo hoàn tất`}
                    pct={overview.bctcPipeline?.ocrCoveragePct ?? 0}
                    color="#7E3AF2"
                  />
                </div>
              </div>

              <div className="pt-2.5 border-t border-[#E2E8F0] flex items-center justify-between text-[11.5px] font-mono text-[#475569]">
                <span>Khối kiểm toán 12 Agents:</span>
                <b className="text-[#0F172A]">
                  {(overview.kpis.quantAuditBlocks ?? 0).toLocaleString("vi-VN")} blocks
                </b>
              </div>

              <table className="sr-only">
                <caption>Chỉ số đồng hồ hiệu suất lõi hạ tầng</caption>
                <thead>
                  <tr>
                    <th>Chỉ số</th>
                    <th>Tỷ lệ (%)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>PG16 Buffer Cache Hit</td>
                    <td>{overview.pgInternals?.bufferCacheHitPct ?? 0}%</td>
                  </tr>
                  <tr>
                    <td>Tỷ lệ Commit Giao dịch</td>
                    <td>{overview.pgInternals?.commitSuccessPct ?? 100}%</td>
                  </tr>
                  <tr>
                    <td>Độ phủ BCTC MinerU OCR</td>
                    <td>{overview.bctcPipeline?.ocrCoveragePct ?? 0}%</td>
                  </tr>
                </tbody>
              </table>
            </CobaltPanel>
          </div>

          {/* Row 4: Synchronized Latency Percentiles + Multi-Day Platform Activity Pulse */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <CobaltPanel
              style={{ "--stagger-idx": 3 } as CSSProperties}
              className="admin-stagger-enter lg:col-span-6 p-4"
            >
              <CobaltLatencyChart series={overview.latencySeries} />
            </CobaltPanel>

            <CobaltPanel
              style={{ "--stagger-idx": 4 } as CSSProperties}
              className="admin-stagger-enter lg:col-span-6 p-4"
            >
              <PlatformPulseDualPanelChart series={overview.platformPulseSeries ?? []} />
            </CobaltPanel>
          </div>

          {/* Row 5: Top 10 PostgreSQL Storage Footprint + Live Runtime Flags & Recent SHA-256 Stream */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Top 10 PostgreSQL Tables Horizontal Density Bar Matrix */}
            <CobaltPanel
              style={{ "--stagger-idx": 5 } as CSSProperties}
              className="admin-stagger-enter lg:col-span-7 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E2E8F0]">
                <div className="flex items-center gap-2">
                  <HardDrive className="w-4 h-4 text-[#1E56D9]" />
                  <div>
                    <h3 className="text-[14px] font-semibold text-[#0F172A]">
                      Phân Bổ Dung Lượng & Bản Ghi Top 10 Bảng PostgreSQL (pg_stat_user_tables)
                    </h3>
                    <p className="text-[11.5px] text-[#64748B]">
                      Tổng kho định lượng: {overview.pgInternals?.dbSizeGb ?? 0} GB ·{" "}
                      {(overview.pgInternals?.totalTrackedRows ?? 0).toLocaleString("vi-VN")} bản ghi trực tuyến
                    </p>
                  </div>
                </div>

                <div className="inline-flex rounded-[5px] bg-[#F1F5F9] p-0.5 border border-[#E2E8F0] text-[11px]">
                  <button
                    type="button"
                    onClick={() => setTableMetricMode("size")}
                    className={`px-2.5 py-1 rounded-[4px] font-medium ${
                      tableMetricMode === "size" ? "bg-[#1E56D9] text-white" : "text-[#475569]"
                    }`}
                  >
                    Dung lượng (MB)
                  </button>
                  <button
                    type="button"
                    onClick={() => setTableMetricMode("rows")}
                    className={`px-2.5 py-1 rounded-[4px] font-medium ${
                      tableMetricMode === "rows" ? "bg-[#1E56D9] text-white" : "text-[#475569]"
                    }`}
                  >
                    Số dòng (Rows)
                  </button>
                </div>
              </div>

              {topTables.length === 0 ? (
                <div className="py-8 text-center text-[12.5px] text-[#64748B]">
                  Đang thu thập thông tin phân vùng lưu trữ PostgreSQL…
                </div>
              ) : (
                <div className="space-y-2">
                  {topTables.map((tb, idx) => {
                    const ratio =
                      tableMetricMode === "size"
                        ? (tb.sizeMb / maxTableSizeMb) * 100
                        : (tb.liveRows / maxTableRows) * 100
                    const color = COBALT_VIZ_SLOTS[idx % COBALT_VIZ_SLOTS.length]
                    return (
                      <div
                        key={tb.tableName}
                        className="grid grid-cols-[minmax(145px,195px)_1fr_145px] items-center gap-2.5 text-[12px]"
                      >
                        <div className="font-mono font-medium text-[#0F172A] truncate" title={tb.tableName}>
                          {tb.tableName}
                        </div>
                        <div className="h-4 rounded-[3px] bg-[#F1F5F9] overflow-hidden">
                          <div
                            style={{
                              width: `${Math.max(2.5, ratio)}%`,
                              backgroundColor: color,
                            }}
                            className="h-full rounded-[3px] admin-bar-grow-x"
                          />
                        </div>
                        <div className="font-mono tabular-nums text-right text-[11px] text-[#334155] whitespace-nowrap">
                          <b>{tb.sizeMb.toLocaleString("vi-VN")} MB</b> · {(tb.liveRows / 1000).toFixed(1)}K
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              <table className="sr-only">
                <caption>Top 10 bảng PostgreSQL theo dung lượng và số dòng</caption>
                <thead>
                  <tr>
                    <th>Tên bảng</th>
                    <th>Dung lượng MB</th>
                    <th>Số bản ghi</th>
                  </tr>
                </thead>
                <tbody>
                  {topTables.map((tb) => (
                    <tr key={`sr-tb-${tb.tableName}`}>
                      <td>{tb.tableName}</td>
                      <td>{tb.sizeMb}</td>
                      <td>{tb.liveRows}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CobaltPanel>

            {/* Live Runtime Feature Flags + Recent SHA-256 Ledger Stream */}
            <CobaltPanel
              style={{ "--stagger-idx": 6 } as CSSProperties}
              className="admin-stagger-enter lg:col-span-5 p-4 flex flex-col justify-between space-y-4"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between pb-2 border-b border-[#E2E8F0]">
                  <div className="flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-[#1E56D9]" />
                    <h3 className="text-[14px] font-semibold text-[#0F172A]">
                      Cờ Điều Hành Trực Tuyến (Runtime Flags)
                    </h3>
                  </div>
                  <StatusBadge tone="neutral">Redis Pub/Sub</StatusBadge>
                </div>

                <div className="divide-y divide-[#F1F5F9] text-[12.5px]">
                  <div className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-medium text-[#0F172A]">Chế độ Suy luận Sâu (Thinking Mode)</div>
                      <div className="text-[11px] text-[#64748B]">Cho phép chuỗi reasoning trên Research Chat</div>
                    </div>
                    <CobaltButton
                      variant={overview.featureFlags.researchChatThinkingEnabled ? "cobalt" : "secondary"}
                      size="sm"
                      disabled={!canManageFlags || savingFlag}
                      onClick={async () => {
                        setSavingFlag(true)
                        try {
                          await adminApi.updateFeatureFlags({
                            researchChatThinkingEnabled: !overview.featureFlags.researchChatThinkingEnabled,
                          })
                          onNotify("Đã cập nhật cờ Thinking Mode & phát quảng bá Redis")
                          await onReload()
                        } finally {
                          setSavingFlag(false)
                        }
                      }}
                    >
                      {overview.featureFlags.researchChatThinkingEnabled ? "ĐANG BẬT" : "ĐANG TẮT"}
                    </CobaltButton>
                  </div>

                  <div className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-medium text-[#0F172A]">Mở Đăng ký Tài khoản Mới</div>
                      <div className="text-[11px] text-[#64748B]">Khóa nhanh khi phát hiện bot spam đăng ký</div>
                    </div>
                    <CobaltButton
                      variant={overview.featureFlags.newRegistrationsEnabled ? "cobalt" : "danger"}
                      size="sm"
                      disabled={!canManageFlags || savingFlag}
                      onClick={async () => {
                        setSavingFlag(true)
                        try {
                          await adminApi.updateFeatureFlags({
                            newRegistrationsEnabled: !overview.featureFlags.newRegistrationsEnabled,
                          })
                          onNotify("Đã cập nhật trạng thái cổng đăng ký người dùng")
                          await onReload()
                        } finally {
                          setSavingFlag(false)
                        }
                      }}
                    >
                      {overview.featureFlags.newRegistrationsEnabled ? "CHO PHÉP" : "ĐÃ KHÓA"}
                    </CobaltButton>
                  </div>

                  <div className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-medium text-[#0F172A]">Trần Cầu Chì Ngân Sách AI / Ngày</div>
                      <div className="text-[11px] text-[#64748B]">Tự ngắt mạch khi vượt hạn mức USD</div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={1}
                        max={5000}
                        aria-label="Trần ngân sách AI mỗi ngày USD"
                        value={budgetDraft ?? overview.featureFlags.finopsDailyBudgetUsd}
                        onChange={(e) => setBudgetDraft(Number(e.target.value))}
                        disabled={!canManageFlags}
                        className="w-20 h-7 px-2 rounded-[4px] border border-[#CBD5E1] font-mono text-[12px] text-right"
                      />
                      {canManageFlags && budgetDraft !== null && budgetDraft !== overview.featureFlags.finopsDailyBudgetUsd && (
                        <CobaltButton
                          variant="cobalt"
                          size="sm"
                          disabled={savingFlag}
                          onClick={async () => {
                            setSavingFlag(true)
                            try {
                              await adminApi.updateFeatureFlags({ finopsDailyBudgetUsd: budgetDraft })
                              setBudgetDraft(null)
                              onNotify("Đã lưu trần ngân sách AI mới")
                              await onReload()
                            } finally {
                              setSavingFlag(false)
                            }
                          }}
                        >
                          Lưu
                        </CobaltButton>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Mini Stream of Latest WORM Audit Blocks */}
              <div className="pt-3 border-t border-[#E2E8F0] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#0F172A]">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#0E856F]" />
                    Khối Kiểm Toán SHA-256 Gần Nhất
                  </span>
                  <button
                    type="button"
                    onClick={() => onNavigateModule("security")}
                    className="text-[11.5px] font-medium text-[#1E56D9] hover:underline inline-flex items-center gap-1"
                  >
                    <Layers className="w-3 h-3" />
                    Sổ cái đầy đủ
                  </button>
                </div>

                <div className="divide-y divide-[#F1F5F9] text-[11.5px]">
                  {(overview.recentAuditEvents ?? []).slice(0, 4).map((ev) => (
                    <div key={ev.id} className="py-1.5 flex items-center justify-between gap-2">
                      <div className="min-w-0 truncate">
                        <span className="font-mono font-bold text-[#0F172A] mr-1.5">#{ev.id}</span>
                        <span className="font-mono text-[#1E56D9]">{ev.action}</span>
                      </div>
                      <HashCopyBadge hash={ev.currentHash} />
                    </div>
                  ))}
                </div>
              </div>
            </CobaltPanel>
          </div>

          {/* Row 6: Production Rate Limit Shield (Nginx Edge + Redis Lua GCRA + Concurrency) */}
          {overview.rateLimit && (
            <CobaltPanel className="p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-[13.5px] font-bold text-[#0F172A]">
                    Lá Chắn Rate Limit Đa Tầng (Nginx Edge + Redis Lua GCRA)
                  </h3>
                  <p className="text-[11.5px] text-[#64748B]">
                    {overview.rateLimit.algorithm} · Verified JWT Identity + IPv6 /64 + Lease Concurrency
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge tone={overview.rateLimit.mode === "enforce" ? "good" : "warn"}>
                    MODE: {overview.rateLimit.mode.toUpperCase()}
                  </StatusBadge>
                  <StatusBadge tone={overview.rateLimit.backend === "redis" ? "cobalt" : "warn"}>
                    STORE: {overview.rateLimit.backend.toUpperCase()}
                  </StatusBadge>
                  <StatusBadge tone={overview.rateLimit.totalBlocked429 > 0 ? "warn" : "neutral"}>
                    429 BLOCKED: {overview.rateLimit.totalBlocked429.toLocaleString("vi-VN")}
                  </StatusBadge>
                  {overview.rateLimit.totalShadowBlocked > 0 && (
                    <StatusBadge tone="neutral">
                      SHADOW: {overview.rateLimit.totalShadowBlocked.toLocaleString("vi-VN")}
                    </StatusBadge>
                  )}
                </div>
              </div>

              {overview.rateLimit.byPolicy.length === 0 ? (
                <div className="px-3 py-2.5 rounded-[5px] bg-[#F8FAFC] border border-[#E2E8F0] text-[12px] text-[#475569]">
                  Chưa có yêu cầu nào chạm ngưỡng chặn 429 kể từ lần khởi động gần nhất — toàn bộ chính sách GCRA (Auth, Orders, Market, Screener, AI Concurrency, Admin, Socket.IO) đang vận hành ổn định.
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  <div className="rounded-[5px] border border-[#E2E8F0] overflow-hidden">
                    <table className="w-full text-left text-[11.5px]">
                      <thead className="bg-[#F8FAFC] text-[#64748B] border-b border-[#E2E8F0]">
                        <tr>
                          <th className="py-1.5 px-2.5 font-semibold">Chính sách</th>
                          <th className="py-1.5 px-2.5 font-semibold text-right">429 Chặn</th>
                          <th className="py-1.5 px-2.5 font-semibold text-right">Concurrency</th>
                          <th className="py-1.5 px-2.5 font-semibold text-right">Shadow</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9] font-mono">
                        {overview.rateLimit.byPolicy.slice(0, 8).map((p) => (
                          <tr key={p.policy}>
                            <td className="py-1.5 px-2.5 text-[#0F172A] font-medium">{p.policy}</td>
                            <td className="py-1.5 px-2.5 text-right text-[#B91C1C]">{p.blocked}</td>
                            <td className="py-1.5 px-2.5 text-right text-[#D97706]">{p.concurrencyBlocked}</td>
                            <td className="py-1.5 px-2.5 text-right text-[#64748B]">{p.shadowBlocked}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="rounded-[5px] border border-[#E2E8F0] p-2.5 space-y-1.5 text-[11.5px]">
                    <div className="font-semibold text-[#0F172A]">Sự kiện chặn 429 gần nhất</div>
                    <div className="divide-y divide-[#F1F5F9] font-mono">
                      {overview.rateLimit.recentEvents.slice(0, 6).map((ev, idx) => (
                        <div key={`${ev.timestamp}-${idx}`} className="py-1 flex items-center justify-between gap-2">
                          <span className="truncate text-[#0F172A]">
                            [{ev.reason}] <span className="text-[#1E56D9]">{ev.policy}</span> · {ev.keyPreview}
                          </span>
                          <span className="text-[#64748B] shrink-0">
                            {ev.shadowOnly ? "SHADOW" : "429"}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </CobaltPanel>
          )}

          <DataQualityCard />
        </div>
      )}
    </PanelDataBoundary>
  )
}
