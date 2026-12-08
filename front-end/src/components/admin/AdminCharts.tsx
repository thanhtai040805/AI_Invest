"use client"

import { useEffect, useRef, useState } from "react"
import { CobaltButton, StatusBadge } from "./AdminPrimitives"

// Validated 6-Slot Institutional Cobalt DataViz Palette (validate_palette.js 5/5 PASS on #ffffff)
export const COBALT_VIZ_SLOTS = [
  "#1E56D9", // Slot 1: Institutional Cobalt
  "#0E856F", // Slot 2: Deep Teal
  "#C96A16", // Slot 3: Warm Amber
  "#7E3AF2", // Slot 4: Royal Indigo
  "#C43658", // Slot 5: Crimson
  "#0082A6", // Slot 6: Cerulean
] as const

// ── 1. 40-Slot Segmented Barcode Meter (SAG Pilot & Universe Health) ────────

export function BarcodeSlotMeter({
  slots,
}: {
  slots: Array<{ slot: number; sessionId: string | null; status: "PASS" | "WARN" | "FAIL" | "PENDING" }>
}) {
  const [hovered, setHovered] = useState<{ slot: number; status: string } | null>(null)
  const passCount = slots.filter((s) => s.status === "PASS").length
  const warnCount = slots.filter((s) => s.status === "WARN").length
  const failCount = slots.filter((s) => s.status === "FAIL").length
  const pendingCount = slots.filter((s) => s.status === "PENDING").length

  const colorFor = (st: string) => {
    if (st === "PASS") return "#1E56D9"
    if (st === "WARN") return "#C96A16"
    if (st === "FAIL") return "#C43658"
    return "#DCE3EE"
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-[12px]">
        <span className="font-semibold text-[#0F172A]">Tiến độ 40 Phiên Kiểm định Pilot (Barcode Meter)</span>
        <span className="font-mono tabular-nums text-[#1E56D9]">
          {hovered
            ? `Phiên #${hovered.slot} · ${hovered.status}`
            : `${slots.length - pendingCount}/${slots.length} phiên đã đánh giá`}
        </span>
      </div>

      <div
        role="img"
        aria-label={`Thanh 40 phiên kiểm định: ${passCount} đạt, ${warnCount} cảnh báo, ${failCount} lỗi, ${pendingCount} chờ chấm`}
        className="flex items-center gap-[3px] h-6"
      >
        {slots.map((s) => (
          <span
            key={s.slot}
            onPointerEnter={() => setHovered({ slot: s.slot, status: s.status })}
            onPointerLeave={() => setHovered(null)}
            style={{ backgroundColor: colorFor(s.status) }}
            className="flex-1 h-5 rounded-[2px] transition-transform duration-150 hover:scale-y-125"
          />
        ))}
      </div>

      <div className="grid grid-cols-4 pt-2.5 border-t border-[#E2E8F0] text-[12px]">
        <div>
          <div className="font-mono tabular-nums font-semibold text-[15px] text-[#0F172A]">{passCount}</div>
          <div className="flex items-center gap-1.5 text-[#475569]">
            <i className="w-2 h-2 rounded-[1px] bg-[#1E56D9] inline-block" />
            Đạt chuẩn
          </div>
        </div>
        <div className="pl-3 border-l border-[#E2E8F0]">
          <div className="font-mono tabular-nums font-semibold text-[15px] text-[#0F172A]">{warnCount}</div>
          <div className="flex items-center gap-1.5 text-[#475569]">
            <i className="w-2 h-2 rounded-[1px] bg-[#C96A16] inline-block" />
            Cần xem lại
          </div>
        </div>
        <div className="pl-3 border-l border-[#E2E8F0]">
          <div className="font-mono tabular-nums font-semibold text-[15px] text-[#0F172A]">{failCount}</div>
          <div className="flex items-center gap-1.5 text-[#475569]">
            <i className="w-2 h-2 rounded-[1px] bg-[#C43658] inline-block" />
            Vi phạm G3
          </div>
        </div>
        <div className="pl-3 border-l border-[#E2E8F0]">
          <div className="font-mono tabular-nums font-semibold text-[15px] text-[#0F172A]">{pendingCount}</div>
          <div className="flex items-center gap-1.5 text-[#475569]">
            <i className="w-2 h-2 rounded-[1px] bg-[#DCE3EE] inline-block" />
            Chờ chạy
          </div>
        </div>
      </div>
    </div>
  )
}

// ── 2. Point-to-Point Latency Percentile Chart + WCAG Table Twin ────────────

export function CobaltLatencyChart({
  series,
}: {
  series: Array<{ hour: string; p50: number; p95: number; p99: number; requests: number }>
}) {
  const [mode, setMode] = useState<"chart" | "table">("chart")
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)

  const rows =
    series.length >= 2
      ? series
      : [
          { hour: "T-5m", p50: series[0]?.p50 ?? 0, p95: series[0]?.p95 ?? 0, p99: series[0]?.p99 ?? 0, requests: series[0]?.requests ?? 0 },
          { hour: "Hiện tại", p50: series[0]?.p50 ?? 0, p95: series[0]?.p95 ?? 0, p99: series[0]?.p99 ?? 0, requests: series[0]?.requests ?? 0 },
        ]

  const W = 620
  const H = 205
  const pad = { l: 38, r: 44, t: 16, b: 26 }
  const plotW = W - pad.l - pad.r
  const plotH = H - pad.t - pad.b
  const rawMax = Math.max(40, ...rows.map((r) => r.p99))
  const maxY = Math.ceil(rawMax / 20) * 20

  const xAt = (i: number) => pad.l + (i / Math.max(1, rows.length - 1)) * plotW
  const yAt = (v: number) => pad.t + plotH - (Math.min(maxY, Math.max(0, v)) / maxY) * plotH

  const pts = (key: "p50" | "p95" | "p99") =>
    rows.map((r, i) => `${xAt(i).toFixed(1)},${yAt(r[key]).toFixed(1)}`).join(" ")

  const yTicks = [0, Math.round(maxY * 0.33), Math.round(maxY * 0.66), maxY]

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-semibold text-[#0F172A]">
            Độ trễ Phản hồi Cổng BFF theo Phân vị (P50 / P95 / P99)
          </h3>
          <p className="text-[12px] text-[#64748B]">
            Đo thực tế trên từng HTTP request · Nối điểm-tới-điểm chuẩn xác, không làm trơn giả tạo
          </p>
        </div>
        <CobaltButton
          variant="secondary"
          size="sm"
          onClick={() => setMode((m) => (m === "chart" ? "table" : "chart"))}
        >
          {mode === "chart" ? "Bảng số liệu (WCAG)" : "Xem biểu đồ"}
        </CobaltButton>
      </div>

      {/* Mandatory Multi-Series Legend (Text uses neutral tokens, swatch carries series color) */}
      <div className="flex flex-wrap items-center gap-4 text-[12px] text-[#475569]">
        <span className="inline-flex items-center gap-1.5">
          <i className="w-3 h-[3px] rounded-full bg-[#1E56D9] inline-block" />
          P95 Chuẩn vận hành
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="w-3 h-[3px] rounded-full bg-[#0E856F] inline-block" />
          P50 Trung vị
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="w-3 h-[3px] rounded-full bg-[#C96A16] inline-block" />
          P99 Đỉnh tải
        </span>
      </div>

      {mode === "table" ? (
        <div className="overflow-x-auto max-h-[210px] border-t border-[#E2E8F0]">
          <table className="w-full text-[12px] font-mono tabular-nums border-collapse">
            <thead>
              <tr className="border-b border-[#E2E8F0] text-[#64748B] text-left">
                <th className="py-2 pr-3">Khung giờ</th>
                <th className="py-2 px-3">P50 (ms)</th>
                <th className="py-2 px-3">P95 (ms)</th>
                <th className="py-2 px-3">P99 (ms)</th>
                <th className="py-2 pl-3 text-right">Requests</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {rows.map((r, i) => (
                <tr key={`${r.hour}-${i}`}>
                  <td className="py-1.5 pr-3 text-[#0F172A]">{r.hour}</td>
                  <td className="py-1.5 px-3">{r.p50}</td>
                  <td className="py-1.5 px-3 font-semibold">{r.p95}</td>
                  <td className="py-1.5 px-3">{r.p99}</td>
                  <td className="py-1.5 pl-3 text-right">{r.requests}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative min-h-[205px]">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label="Biểu đồ đường phân vị độ trễ P50, P95 và P99"
            className="w-full h-auto block select-none cursor-crosshair"
            onPointerMove={(e) => {
              const el = svgRef.current
              if (!el) return
              const rect = el.getBoundingClientRect()
              const relX = ((e.clientX - rect.left) / rect.width) * W
              const ratio = Math.max(0, Math.min(1, (relX - pad.l) / plotW))
              setHoverIdx(Math.round(ratio * (rows.length - 1)))
            }}
            onPointerLeave={() => setHoverIdx(null)}
          >
            {yTicks.map((t) => (
              <g key={t}>
                <line x1={pad.l} x2={W - pad.r} y1={yAt(t)} y2={yAt(t)} stroke="#EDF1F7" strokeWidth="1" />
                <text
                  x={pad.l - 7}
                  y={yAt(t) + 3.5}
                  textAnchor="end"
                  fontSize="10.5"
                  fill="#64748B"
                  className="font-mono tabular-nums"
                >
                  {t}
                </text>
              </g>
            ))}

            <polygon
              points={`${xAt(0)},${yAt(0)} ${pts("p95")} ${xAt(rows.length - 1)},${yAt(0)}`}
              fill="#1E56D9"
              opacity="0.09"
            />

            <polyline
              points={pts("p50")}
              fill="none"
              stroke="#0E856F"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <polyline
              points={pts("p99")}
              fill="none"
              stroke="#C96A16"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <polyline
              points={pts("p95")}
              fill="none"
              stroke="#1E56D9"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* Endpoint markers with 2px white surface ring */}
            {(
              [
                { k: "p95", c: "#1E56D9" },
                { k: "p50", c: "#0E856F" },
                { k: "p99", c: "#C96A16" },
              ] as const
            ).map((s) => {
              const lastVal = rows[rows.length - 1][s.k]
              return (
                <circle
                  key={s.k}
                  cx={xAt(rows.length - 1)}
                  cy={yAt(lastVal)}
                  r="4"
                  fill={s.c}
                  stroke="#FFFFFF"
                  strokeWidth="2"
                />
              )
            })}

            {rows.map((r, i) =>
              i === 0 || i === rows.length - 1 || i === Math.floor(rows.length / 2) ? (
                <text
                  key={`${r.hour}-${i}`}
                  x={xAt(i)}
                  y={H - 6}
                  textAnchor="middle"
                  fontSize="10.5"
                  fill="#64748B"
                  className="font-mono tabular-nums"
                >
                  {r.hour}
                </text>
              ) : null,
            )}

            {hoverIdx !== null && rows[hoverIdx] && (
              <g>
                <line
                  x1={xAt(hoverIdx)}
                  x2={xAt(hoverIdx)}
                  y1={pad.t}
                  y2={H - pad.b}
                  stroke="#94A3B8"
                  strokeWidth="1"
                />
                <circle
                  cx={xAt(hoverIdx)}
                  cy={yAt(rows[hoverIdx].p95)}
                  r="4.5"
                  fill="#1E56D9"
                  stroke="#FFFFFF"
                  strokeWidth="2"
                />
              </g>
            )}
          </svg>

          {hoverIdx !== null && rows[hoverIdx] && (
            <div className="pointer-events-none absolute top-2 right-3 rounded-[6px] bg-white/95 border border-[#CBD5E1] px-2.5 py-1.5 shadow-md font-mono tabular-nums text-[11px] text-[#0F172A]">
              <div className="font-semibold mb-0.5">{rows[hoverIdx].hour}</div>
              <div>P95: {rows[hoverIdx].p95} ms · P50: {rows[hoverIdx].p50} ms</div>
              <div>P99: {rows[hoverIdx].p99} ms · {rows[hoverIdx].requests} reqs</div>
            </div>
          )}

          <table className="sr-only">
            <caption>Bảng số liệu độ trễ P50, P95 và P99 theo khung giờ</caption>
            <thead>
              <tr>
                <th>Khung giờ</th>
                <th>P50 (ms)</th>
                <th>P95 (ms)</th>
                <th>P99 (ms)</th>
                <th>Requests</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`sr-${r.hour}-${i}`}>
                  <td>{r.hour}</td>
                  <td>{r.p50}</td>
                  <td>{r.p95}</td>
                  <td>{r.p99}</td>
                  <td>{r.requests}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ── 3. Diverging Horizontal Bar Chart (Rolling 20d Factor IC vs Zero Baseline) ──

export function DivergingFactorIcChart({
  items,
}: {
  items: Array<{ factorName: string; rolling20dIc: number; rolling60dIc: number; cdcDecayFlag: boolean }>
}) {
  const maxAbs = Math.max(0.08, ...items.map((i) => Math.abs(i.rolling20dIc)))

  return (
    <div className="space-y-2.5">
      {items.map((item) => {
        const pct = Math.min(1, Math.abs(item.rolling20dIc) / maxAbs) * 50
        const pos = item.rolling20dIc >= 0
        return (
          <div
            key={item.factorName}
            className="grid grid-cols-[minmax(120px,175px)_1fr_72px] items-center gap-3 text-[12px]"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="truncate font-medium text-[#0F172A]">{item.factorName}</span>
              {item.cdcDecayFlag && <StatusBadge tone="crit">CDC</StatusBadge>}
            </div>
            <div className="relative h-5 rounded-[4px] bg-[#F1F5F9]">
              <div className="absolute left-1/2 top-0 bottom-0 w-[1.5px] bg-[#94A3B8] z-10" />
              <div
                style={{
                  left: pos ? "50%" : `calc(50% - ${pct}%)`,
                  width: `${pct}%`,
                  backgroundColor: pos ? "#1E56D9" : "#C43658",
                }}
                className={`absolute top-1 bottom-1 transition-all duration-200 ${
                  pos ? "rounded-r-[3px]" : "rounded-l-[3px]"
                }`}
              />
            </div>
            <div
              className={`font-mono tabular-nums text-right font-semibold ${
                pos ? "text-[#0F172A]" : "text-[#BE123C]"
              }`}
            >
              {pos ? `+${item.rolling20dIc.toFixed(3)}` : item.rolling20dIc.toFixed(3)}
            </div>
          </div>
        )
      })}
    </div>
  )
}

// ── 4. 28px Tall Segmented Bar (Part-to-Whole Attribution, 2px White Gaps, Zero Overflow) ──

function fmtCompactTok(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return n.toLocaleString("vi-VN")
}

export function FinOpsSegmentedBar({
  breakdown,
  metric = "cost",
  compactLegend = false,
}: {
  breakdown: Array<{
    model: string
    costUsd: number
    sharePct: number
    tokenSharePct?: number
    tokens: number
    calls: number
  }>
  metric?: "cost" | "tokens"
  compactLegend?: boolean
}) {
  const filtered =
    metric === "tokens" ? breakdown.filter((b) => b.tokens > 0) : breakdown
  const parts = filtered.slice(0, 6)
  useEffect(() => {}, [breakdown])

  if (parts.length === 0) {
    return (
      <div className="text-[12px] text-[#64748B] py-3">
        Chưa phát sinh token LLM trong khung thời gian đã chọn.
      </div>
    )
  }

  return (
    <div className="space-y-2.5 min-w-0">
      <div
        role="img"
        aria-label={
          metric === "tokens"
            ? "Thanh phân đoạn tỷ trọng token theo mô hình LLM"
            : "Thanh phân đoạn chi phí AI theo mô hình"
        }
        className="flex items-stretch gap-[2px] h-[26px] w-full overflow-hidden"
      >
        {parts.map((part, idx) => {
          const pct =
            metric === "tokens"
              ? (part.tokenSharePct ?? part.sharePct)
              : part.sharePct
          const bg = COBALT_VIZ_SLOTS[idx % COBALT_VIZ_SLOTS.length]
          const cleanName = part.model.replace("deepseek-ai/", "")
          return (
            <div
              key={part.model}
              style={{ flex: Math.max(3, pct), backgroundColor: bg }}
              title={
                metric === "tokens"
                  ? `${cleanName}: ${part.tokens.toLocaleString("vi-VN")} tokens (${pct}%) · $${part.costUsd.toFixed(4)}`
                  : `${cleanName}: $${part.costUsd.toFixed(4)} (${pct}%)`
              }
              className="min-w-0 rounded-[4px] flex items-center px-2 text-white font-mono tabular-nums text-[11px] font-semibold overflow-hidden"
            >
              {pct >= 14 ? `${pct}%` : ""}
            </div>
          )
        })}
      </div>

      <div
        className={
          compactLegend
            ? "space-y-1.5 pt-2 border-t border-[#E2E8F0] text-[11.5px] min-w-0"
            : "grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 pt-2 border-t border-[#E2E8F0] text-[12px] min-w-0"
        }
      >
        {parts.map((part, idx) => {
          const pct =
            metric === "tokens"
              ? (part.tokenSharePct ?? part.sharePct)
              : part.sharePct
          const cleanName = part.model.replace("deepseek-ai/", "")
          return (
            <div key={part.model} className="flex items-center justify-between gap-2 min-w-0">
              <span className="inline-flex items-center gap-1.5 min-w-0 text-[#0F172A]">
                <i
                  style={{ backgroundColor: COBALT_VIZ_SLOTS[idx % COBALT_VIZ_SLOTS.length] }}
                  className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                />
                <span className="truncate font-mono text-[11.5px]" title={part.model}>
                  {cleanName}
                </span>
              </span>
              <span className="font-mono tabular-nums text-[#475569] shrink-0 text-[11px]">
                {metric === "tokens"
                  ? `${fmtCompactTok(part.tokens)} tok (${pct}%)`
                  : `$${part.costUsd.toFixed(4)} (${pct}%)`}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
