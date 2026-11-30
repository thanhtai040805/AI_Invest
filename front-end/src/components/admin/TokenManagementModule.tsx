"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Coins,
  Cpu,
  Filter,
  Flame,
  RefreshCw,
  Search,
  Sliders,
  UserCheck,
  X,
} from "lucide-react"
import {
  adminApi,
  type AdminSessionInfo,
  type DeepTokenAnalyticsResponse,
} from "@/lib/api/admin"
import { COBALT_VIZ_SLOTS, FinOpsSegmentedBar } from "./AdminCharts"
import { CobaltCalendarPicker } from "./CobaltCalendarPicker"
import {
  CobaltButton,
  CobaltPanel,
  CobaltSelect,
  OdometerValue,
  PanelDataBoundary,
  StatusBadge,
} from "./AdminPrimitives"
import type { StepUpTriggerPayload } from "./UserManagementModule"

function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function fmtCompactTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`
  return n.toLocaleString("vi-VN")
}

function friendlyWorkflowLabel(wf: string): string {
  const map: Record<string, string> = {
    AGENT_04_THESIS_ARCHITECT: "Agent 04 · Kiến trúc Luận điểm",
    AGENT_05_COUNTER_THESIS: "Agent 05 · Phản biện Đối kháng",
    AGENT_03_EQUITY_RESEARCH: "Agent 03 · Định lượng Cổ phiếu",
    RESEARCH_CHAT_GENERAL: "Research Chat SAG v2",
    BCTC_MINERU_OCR: "MinerU BCTC OCR",
  }
  return map[wf] ?? wf
}

function tokenHeatFill(tokens: number): string {
  if (tokens <= 0) return "#F1F5F9"
  if (tokens < 5_000) return "#DBEAFE"
  if (tokens < 25_000) return "#93C5FD"
  if (tokens < 80_000) return "#3B82F6"
  return "#1E56D9"
}

// ── New Centerpiece: 2D Cobalt Token Intensity Heatmap (Day × 24h & User × Day) ──

function TokenConsumptionHeatmapPanel({
  heatmap,
  selectedDate,
  selectedUserId,
  onSelectDate,
  onSelectUser,
}: {
  heatmap: DeepTokenAnalyticsResponse["tokenHeatmap"]
  selectedDate: string | null
  selectedUserId: string
  onSelectDate: (d: string | null) => void
  onSelectUser: (uid: string) => void
}) {
  const [viewMode, setViewMode] = useState<"dayHour" | "userDay">("dayHour")
  const [hoveredCell, setHoveredCell] = useState<{
    primaryLabel: string
    secondaryLabel: string
    tokens: number
    calls?: number
  } | null>(null)

  const dayHourRows = useMemo(
    () => (heatmap?.dayHourRows ?? []).filter((r) => r.totalTokens > 0 || r.calls > 0).slice(-14),
    [heatmap],
  )
  const dates = useMemo(() => (heatmap?.dates ?? []).slice(-21), [heatmap])
  const userDayRows = useMemo(() => heatmap?.userDayRows ?? [], [heatmap])

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b border-[#E2E8F0]">
        <div>
          <div className="flex items-center gap-2">
            <Flame className="w-4 h-4 text-[#1E56D9]" />
            <h3 className="text-[14.5px] font-semibold text-[#0F172A]">
              Bản Đồ Nhiệt Số Lượng Token Tiêu Thụ (Token Intensity Heatmap)
            </h3>
          </div>
          <p className="text-[12px] text-[#64748B] mt-0.5">
            Đo thuần túy sản lượng LLM Token thực tế (không trộn số trang PDF OCR) · Rê chuột soi từng ô hoặc bấm để lọc sâu
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* 5-Stop Cobalt Sequential Scale Legend */}
          <div className="flex items-center gap-1.5 text-[10.5px] font-mono text-[#64748B]">
            <span>0</span>
            {[
              { c: "#F1F5F9", lbl: "0 token" },
              { c: "#DBEAFE", lbl: "< 5K tokens" },
              { c: "#93C5FD", lbl: "5K – 25K tokens" },
              { c: "#3B82F6", lbl: "25K – 80K tokens" },
              { c: "#1E56D9", lbl: "> 80K tokens" },
            ].map((lv) => (
              <span
                key={lv.c}
                title={lv.lbl}
                style={{ backgroundColor: lv.c }}
                className="w-3 h-3 rounded-[2.5px] border border-[#CBD5E1]/70 inline-block"
              />
            ))}
            <span>&gt;80K</span>
          </div>

          <div className="inline-flex rounded-[5px] bg-[#F1F5F9] p-0.5 border border-[#E2E8F0] text-[11px]">
            <button
              type="button"
              onClick={() => {
                setViewMode("dayHour")
                setHoveredCell(null)
              }}
              className={`px-2.5 py-1 rounded-[4px] font-medium transition-colors ${
                viewMode === "dayHour"
                  ? "bg-[#1E56D9] text-white shadow-xs"
                  : "text-[#475569] hover:text-[#0F172A]"
              }`}
            >
              Ngày × 24 Giờ (ICT)
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode("userDay")
                setHoveredCell(null)
              }}
              className={`px-2.5 py-1 rounded-[4px] font-medium transition-colors ${
                viewMode === "userDay"
                  ? "bg-[#1E56D9] text-white shadow-xs"
                  : "text-[#475569] hover:text-[#0F172A]"
              }`}
            >
              Người Dùng × Ngày
            </button>
          </div>
        </div>
      </div>

      {viewMode === "dayHour" ? (
        dayHourRows.length === 0 ? (
          <div className="py-8 text-center text-[12.5px] text-[#64748B]">
            Chưa có phiên tiêu thụ LLM Token trong bộ lọc hiện tại.
          </div>
        ) : (
          <div className="overflow-x-auto pb-1">
            <div className="min-w-[660px] space-y-1">
              {/* 24-Hour Header Axis */}
              <div className="grid grid-cols-[100px_1fr_92px] items-center gap-2.5 text-[10px] font-mono text-[#64748B] pb-0.5">
                <span>Ngày (ICT)</span>
                <div
                  style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}
                  className="grid gap-[3px]"
                >
                  {Array.from({ length: 24 }, (_, hr) => (
                    <span key={`hr-hd-${hr}`} className="text-center leading-none">
                      {hr % 3 === 0 || hr === 23 ? `${String(hr).padStart(2, "0")}h` : ""}
                    </span>
                  ))}
                </div>
                <span className="text-right">Tổng Token</span>
              </div>

              {/* Active Date × 24h Rows */}
              <div className="space-y-1">
                {dayHourRows.map((row) => {
                  const isSel = selectedDate === row.date
                  return (
                    <div
                      key={row.date}
                      className={`grid grid-cols-[100px_1fr_92px] items-center gap-2.5 py-1 px-1.5 rounded-[5px] transition-colors ${
                        isSel ? "bg-[#EFF4FF] ring-1 ring-[#BFDBFE]" : "hover:bg-[#F8FAFC]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelectDate(isSel ? null : row.date)}
                        className="text-left font-mono text-[11.5px] font-medium text-[#0F172A] hover:text-[#1E56D9]"
                      >
                        {row.date}
                      </button>

                      <div
                        style={{ gridTemplateColumns: "repeat(24, minmax(0, 1fr))" }}
                        className="grid gap-[3px]"
                      >
                        {row.hours.map((tok, hr) => (
                          <button
                            key={`${row.date}-${hr}`}
                            type="button"
                            aria-label={`Ngày ${row.date} lúc ${String(hr).padStart(2, "0")}h: ${tok.toLocaleString("vi-VN")} tokens`}
                            onClick={() => onSelectDate(isSel ? null : row.date)}
                            onPointerEnter={() =>
                              setHoveredCell({
                                primaryLabel: `Ngày ${row.date}`,
                                secondaryLabel: `Khung ${String(hr).padStart(2, "0")}:00–${String(hr).padStart(2, "0")}:59 ICT`,
                                tokens: tok,
                              })
                            }
                            onPointerLeave={() => setHoveredCell(null)}
                            style={{ backgroundColor: tokenHeatFill(tok) }}
                            className="h-[20px] rounded-[3px] border border-[#E2E8F0] transition-transform duration-100 hover:scale-115 hover:z-10 hover:border-[#0F172A]"
                          />
                        ))}
                      </div>

                      <span className="font-mono tabular-nums text-right text-[11px] font-semibold text-[#1E56D9] whitespace-nowrap">
                        {fmtCompactTokens(row.totalTokens)} tok
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        )
      ) : userDayRows.length === 0 || dates.length === 0 ? (
        <div className="py-8 text-center text-[12.5px] text-[#64748B]">
          Chưa có dữ liệu ma trận Người dùng × Ngày trong khoảng lọc hiện tại.
        </div>
      ) : (
        <div className="overflow-x-auto pb-1">
          <div className="min-w-[660px] space-y-1">
            <div className="grid grid-cols-[170px_1fr_92px] items-center gap-2.5 text-[10px] font-mono text-[#64748B] pb-0.5">
              <span>Tài khoản</span>
              <div
                style={{ gridTemplateColumns: `repeat(${dates.length}, minmax(0, 1fr))` }}
                className="grid gap-[3px]"
              >
                {dates.map((d, idx) => {
                  const show =
                    dates.length <= 12 ||
                    idx === 0 ||
                    idx === dates.length - 1 ||
                    idx % Math.ceil(dates.length / 7) === 0
                  return (
                    <span key={`ud-hd-${d}`} className="text-center whitespace-nowrap">
                      {show ? d.slice(5) : ""}
                    </span>
                  )
                })}
              </div>
              <span className="text-right">Tổng Token</span>
            </div>

            <div className="space-y-1 max-h-[240px] overflow-y-auto">
              {userDayRows.map((row) => {
                const isActiveU = selectedUserId === row.userId
                const cellByDate = new Map(row.dayCells.map((c) => [c.date, c]))
                return (
                  <div
                    key={row.userId}
                    className={`grid grid-cols-[170px_1fr_92px] items-center gap-2.5 py-1 px-1.5 rounded-[5px] transition-colors ${
                      isActiveU ? "bg-[#EFF4FF] ring-1 ring-[#BFDBFE]" : "hover:bg-[#F8FAFC]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectUser(isActiveU ? "ALL" : row.userId)}
                      className="text-left text-[11.5px] font-medium text-[#0F172A] truncate hover:text-[#1E56D9]"
                      title={`${row.displayName} (${row.emailMask})`}
                    >
                      {row.displayName}
                    </button>

                    <div
                      style={{ gridTemplateColumns: `repeat(${dates.length}, minmax(0, 1fr))` }}
                      className="grid gap-[3px]"
                    >
                      {dates.map((d) => {
                        const cell = cellByDate.get(d)
                        const tok = cell?.tokens ?? 0
                        const calls = cell?.calls ?? 0
                        return (
                          <button
                            key={`${row.userId}-${d}`}
                            type="button"
                            aria-label={`${row.displayName} ngày ${d}: ${tok.toLocaleString("vi-VN")} tokens`}
                            onClick={() => {
                              onSelectUser(row.userId)
                              onSelectDate(d)
                            }}
                            onPointerEnter={() =>
                              setHoveredCell({
                                primaryLabel: row.displayName,
                                secondaryLabel: `Ngày ${d}`,
                                tokens: tok,
                                calls,
                              })
                            }
                            onPointerLeave={() => setHoveredCell(null)}
                            style={{ backgroundColor: tokenHeatFill(tok) }}
                            className="h-[20px] rounded-[3px] border border-[#E2E8F0] transition-transform duration-100 hover:scale-115 hover:z-10 hover:border-[#0F172A]"
                          />
                        )
                      })}
                    </div>

                    <span className="font-mono tabular-nums text-right text-[11px] font-semibold text-[#1E56D9] whitespace-nowrap">
                      {fmtCompactTokens(row.totalTokens)} tok
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {/* Interactive Readout Footer */}
      <div className="px-3 py-2 rounded-[5px] bg-[#F8FAFC] border border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
        {hoveredCell ? (
          <div className="font-mono text-[#0F172A] flex flex-wrap items-center gap-2">
            <StatusBadge tone="cobalt">{hoveredCell.secondaryLabel}</StatusBadge>
            <b>{hoveredCell.primaryLabel}</b>
            <span>·</span>
            <span className="text-[#1E56D9] font-semibold">
              {hoveredCell.tokens.toLocaleString("vi-VN")} tokens
            </span>
            {hoveredCell.calls !== undefined && (
              <span className="text-[#64748B]">({hoveredCell.calls} lượt gọi)</span>
            )}
          </div>
        ) : (
          <span className="text-[#64748B]">
            Rê chuột lên từng ô màu để xem số lượng token chính xác · Bấm vào ô bất kỳ để khóa lọc ngày / tài khoản tương ứng
          </span>
        )}
      </div>

      <table className="sr-only">
        <caption>Bản đồ nhiệt sản lượng token theo ngày</caption>
        <thead>
          <tr>
            <th>Ngày</th>
            <th>Tổng Token</th>
            <th>Số lượt</th>
          </tr>
        </thead>
        <tbody>
          {dayHourRows.map((r) => (
            <tr key={`sr-hm-${r.date}`}>
              <td>{r.date}</td>
              <td>{r.totalTokens}</td>
              <td>{r.calls}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ── Chart 1: Daily Stacked Token Consumption Bar Chart ──────────────────────

function DailyTokenStackedChart({
  series,
  selectedDate,
  onSelectDate,
}: {
  series: DeepTokenAnalyticsResponse["dailySeries"]
  selectedDate: string | null
  onSelectDate: (d: string | null) => void
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)

  const rows = useMemo(
    () => series.filter((r) => r.totalTokens > 0 || r.calls > 0).slice(-24),
    [series],
  )
  const W = 640
  const H = 215
  const pad = { l: 48, r: 16, t: 16, b: 28 }
  const plotW = W - pad.l - pad.r
  const plotH = H - pad.t - pad.b
  const maxY = Math.max(1000, ...rows.map((r) => r.totalTokens))
  const barW = rows.length > 0 ? Math.max(8, Math.min(26, (plotW / rows.length) * 0.56)) : 14
  const xAt = (i: number) => pad.l + ((i + 0.5) / Math.max(1, rows.length)) * plotW
  const hScale = (v: number) => (Math.max(0, v) / maxY) * plotH

  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-[14px] font-semibold text-[#0F172A]">
          Cấu Trúc Tiêu Thụ Token Theo Ngày (Prompt · KV Cache · Output · Reasoning)
        </h3>
        <p className="text-[12px] text-[#64748B]">
          Bấm trực tiếp vào cột của ngày bất kỳ để khóa xem chi tiết ai dùng gì trong ngày đó
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3.5 text-[11.5px] text-[#475569]">
        <span className="inline-flex items-center gap-1.5">
          <i className="w-2.5 h-2.5 rounded-[2px] bg-[#1E56D9] inline-block" />
          Uncached Input
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="w-2.5 h-2.5 rounded-[2px] bg-[#0E856F] inline-block" />
          KV Cached Input
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="w-2.5 h-2.5 rounded-[2px] bg-[#7E3AF2] inline-block" />
          Completion Output
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="w-2.5 h-2.5 rounded-[2px] bg-[#C96A16] inline-block" />
          Reasoning Chain
        </span>
      </div>

      {rows.length === 0 ? (
        <div className="h-[190px] grid place-items-center text-[12.5px] text-[#64748B]">
          Không có bản ghi tiêu thụ LLM token trong khung lọc hiện tại.
        </div>
      ) : (
        <div className="relative">
          <svg
            ref={svgRef}
            viewBox={`0 0 ${W} ${H}`}
            role="img"
            aria-label="Biểu đồ cột chồng tiêu thụ token theo ngày"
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
            {[0, Math.round(maxY * 0.5), maxY].map((tk) => {
              const y = pad.t + plotH - hScale(tk)
              return (
                <g key={tk}>
                  <line x1={pad.l} x2={W - pad.r} y1={y} y2={y} stroke="#EDF1F7" strokeWidth="1" />
                  <text x={pad.l - 6} y={y + 3.5} textAnchor="end" fontSize="10" fill="#64748B" className="font-mono">
                    {fmtCompactTokens(tk)}
                  </text>
                </g>
              )
            })}

            {rows.map((r, i) => {
              const x = xAt(i) - barW / 2
              const hUncached = hScale(r.uncachedPromptTokens)
              const hCached = hScale(r.cachedTokens)
              const hComp = hScale(r.completionTokens)
              const hReas = hScale(r.reasoningTokens)

              const yUncached = pad.t + plotH - hUncached
              const yCached = yUncached - hCached
              const yComp = yCached - hComp
              const yReas = yComp - hReas
              const isSel = selectedDate === r.date

              return (
                <g
                  key={r.date}
                  onClick={() => onSelectDate(isSel ? null : r.date)}
                  className="admin-bar-grow-y"
                >
                  {isSel && (
                    <rect
                      x={x - 4}
                      y={pad.t}
                      width={barW + 8}
                      height={plotH}
                      rx="3"
                      fill="#EFF4FF"
                      stroke="#1E56D9"
                      strokeDasharray="2 2"
                    />
                  )}
                  <rect x={x} y={yUncached} width={barW} height={hUncached} fill="#1E56D9" />
                  <rect x={x} y={yCached} width={barW} height={hCached} fill="#0E856F" />
                  <rect x={x} y={yComp} width={barW} height={hComp} fill="#7E3AF2" />
                  <rect x={x} y={yReas} width={barW} height={hReas} rx="2" fill="#C96A16" />
                </g>
              )
            })}

            {rows.map((r, i) => {
              const step = Math.ceil(rows.length / 7)
              const show =
                rows.length <= 12 ||
                i === 0 ||
                i === rows.length - 1 ||
                (i % step === 0 && rows.length - 1 - i >= Math.max(2, Math.floor(step * 0.6)))
              return show ? (
                <text
                  key={`lbl-${r.date}`}
                  x={xAt(i)}
                  y={H - 7}
                  textAnchor="middle"
                  fontSize="10"
                  fill="#64748B"
                  className="font-mono"
                >
                  {r.date.slice(5)}
                </text>
              ) : null
            })}
          </svg>

          {hoverIdx !== null && rows[hoverIdx] && (
            <div className="pointer-events-none absolute top-1 right-2 rounded-[6px] bg-white/96 border border-[#CBD5E1] px-2.5 py-1.5 shadow-md font-mono tabular-nums text-[11px] text-[#0F172A]">
              <div className="font-semibold text-[#1E56D9]">{rows[hoverIdx].date} · {rows[hoverIdx].calls} lượt</div>
              <div>Tổng: {rows[hoverIdx].totalTokens.toLocaleString("vi-VN")} tokens</div>
              <div>Cache: {rows[hoverIdx].cachedTokens.toLocaleString("vi-VN")} · Out: {rows[hoverIdx].completionTokens.toLocaleString("vi-VN")}</div>
              <div>Chi phí: ${rows[hoverIdx].costUsd.toFixed(5)}</div>
            </div>
          )}

          <table className="sr-only">
            <caption>Bảng tiêu thụ token theo ngày</caption>
            <thead>
              <tr>
                <th>Ngày</th>
                <th>Tổng Token</th>
                <th>Cached Token</th>
                <th>Completion Token</th>
                <th>Chi phí USD</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`sr-tk-${r.date}`}>
                  <td>{r.date}</td>
                  <td>{r.totalTokens}</td>
                  <td>{r.cachedTokens}</td>
                  <td>{r.completionTokens}</td>
                  <td>{r.costUsd}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

// ── Chart 2: Single-Axis Daily Cost USD Area/Line Curve ─────────────────────

function DailyCostUsdCurveChart({
  series,
}: {
  series: DeepTokenAnalyticsResponse["dailySeries"]
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)

  const rows =
    series.length >= 2
      ? series.slice(-28)
      : [
          {
            date: series[0]?.date ?? "T-1",
            costUsd: 0,
            calls: 0,
            totalTokens: 0,
            uncachedPromptTokens: 0,
            cachedTokens: 0,
            completionTokens: 0,
            reasoningTokens: 0,
            ocrPages: 0,
          },
          {
            date: series[0]?.date ?? "Hiện tại",
            costUsd: series[0]?.costUsd ?? 0,
            calls: series[0]?.calls ?? 0,
            totalTokens: series[0]?.totalTokens ?? 0,
            uncachedPromptTokens: 0,
            cachedTokens: 0,
            completionTokens: 0,
            reasoningTokens: 0,
            ocrPages: series[0]?.ocrPages ?? 0,
          },
        ]

  const W = 460
  const H = 215
  const pad = { l: 50, r: 16, t: 18, b: 28 }
  const plotW = W - pad.l - pad.r
  const plotH = H - pad.t - pad.b
  const maxCost = Math.max(0.005, ...rows.map((r) => r.costUsd)) * 1.15

  const xAt = (i: number) => pad.l + (i / Math.max(1, rows.length - 1)) * plotW
  const yAt = (v: number) => pad.t + plotH - (Math.min(maxCost, Math.max(0, v)) / maxCost) * plotH
  const pts = rows.map((r, i) => `${xAt(i).toFixed(1)},${yAt(r.costUsd).toFixed(1)}`).join(" ")
  const area = `${xAt(0).toFixed(1)},${pad.t + plotH} ${pts} ${xAt(rows.length - 1).toFixed(1)},${pad.t + plotH}`

  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-[14px] font-semibold text-[#0F172A]">
          Đường Cong Chi Phí Quy Đổi Theo Ngày ($ USD)
        </h3>
        <p className="text-[12px] text-[#64748B]">
          Tính cả chiết khấu KV Prompt Cache (-80%) và chi phí trang OCR BCTC
        </p>
      </div>

      <div className="relative pt-3">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label="Đường cong chi phí USD AI theo ngày"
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
          {[0, maxCost * 0.5, maxCost].map((tk, idx) => (
            <g key={idx}>
              <line x1={pad.l} x2={W - pad.r} y1={yAt(tk)} y2={yAt(tk)} stroke="#EDF1F7" strokeWidth="1" />
              <text x={pad.l - 6} y={yAt(tk) + 3.5} textAnchor="end" fontSize="9.8" fill="#64748B" className="font-mono">
                ${tk < 0.1 ? tk.toFixed(3) : tk.toFixed(2)}
              </text>
            </g>
          ))}

          <polygon points={area} fill="#0E856F" opacity="0.12" />
          <polyline
            points={pts}
            fill="none"
            stroke="#0E856F"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="admin-line-draw"
          />

          {rows.map((r, i) => (
            <circle
              key={`c-${r.date}-${i}`}
              cx={xAt(i)}
              cy={yAt(r.costUsd)}
              r={hoverIdx === i ? 4.5 : 3}
              fill="#0E856F"
              stroke="#FFFFFF"
              strokeWidth="1.8"
            />
          ))}

          {rows.map((r, i) =>
            i === 0 || i === rows.length - 1 ? (
              <text
                key={`cl-${r.date}-${i}`}
                x={xAt(i)}
                y={H - 7}
                textAnchor="middle"
                fontSize="10"
                fill="#64748B"
                className="font-mono"
              >
                {r.date.slice(5)}
              </text>
            ) : null,
          )}
        </svg>

        {hoverIdx !== null && rows[hoverIdx] && (
          <div className="pointer-events-none absolute top-1 right-2 rounded-[6px] bg-white/96 border border-[#CBD5E1] px-2.5 py-1.5 shadow-md font-mono tabular-nums text-[11px] text-[#0F172A]">
            <div className="font-semibold text-[#0E856F]">{rows[hoverIdx].date}</div>
            <div>Chi phí: ${rows[hoverIdx].costUsd.toFixed(5)}</div>
            <div>{rows[hoverIdx].calls} lượt · {rows[hoverIdx].ocrPages} trang OCR</div>
          </div>
        )}

        <table className="sr-only">
          <caption>Chi phí AI USD theo ngày</caption>
          <thead>
            <tr>
              <th>Ngày</th>
              <th>Chi phí USD</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={`sr-cost-${r.date}-${i}`}>
                <td>{r.date}</td>
                <td>{r.costUsd}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ── Chart 3: Overflow-Proof LLM Token Workflow Donut (Zero OCR Distortion!) ──

function WorkflowDonutChart({
  items,
  ocrPages,
}: {
  items: DeepTokenAnalyticsResponse["workflowBreakdown"]
  ocrPages: number
}) {
  const llmParts = useMemo(
    () => items.filter((i) => i.tokens > 0).slice(0, 6),
    [items],
  )
  const ocrItem = useMemo(
    () => items.find((i) => i.workflow === "BCTC_MINERU_OCR" || i.tokens === 0),
    [items],
  )

  const R = 46
  const C = 2 * Math.PI * R
  const totalLlmTokens = useMemo(
    () => llmParts.reduce((s, p) => s + p.tokens, 0),
    [llmParts],
  )

  const segments = useMemo(() => {
    return llmParts.reduce<
      Array<
        DeepTokenAnalyticsResponse["workflowBreakdown"][number] & {
          segLen: number
          dashOffset: number
          color: string
          pct: number
          nextOffset: number
        }
      >
    >((acc, p, idx) => {
      const prevOffset = acc.length > 0 ? acc[acc.length - 1].nextOffset : 0
      const pct =
        p.tokenSharePct !== undefined
          ? p.tokenSharePct
          : totalLlmTokens > 0
            ? Number(((p.tokens / totalLlmTokens) * 100).toFixed(1))
            : 0
      const ratio = totalLlmTokens > 0 ? p.tokens / totalLlmTokens : 0
      const segLen = Math.max(0, ratio * C - 2)
      acc.push({
        ...p,
        segLen,
        dashOffset: -prevOffset,
        color: COBALT_VIZ_SLOTS[idx % COBALT_VIZ_SLOTS.length],
        pct,
        nextOffset: prevOffset + ratio * C,
      })
      return acc
    }, [])
  }, [C, llmParts, totalLlmTokens])

  return (
    <div className="space-y-3 min-w-0">
      <div>
        <h3 className="text-[14px] font-semibold text-[#0F172A]">
          Tỷ Trọng Token Theo Tác Vụ AI (LLM Workflows)
        </h3>
        <p className="text-[11.5px] text-[#64748B]">
          Tính thuần trên tổng số Token LLM thực tế giữa Chat Nghiên cứu và 12 Agents Định lượng
        </p>
      </div>

      {segments.length === 0 ? (
        <div className="py-8 text-center text-[12px] text-[#64748B]">
          Chưa phát sinh token LLM trong kỳ chọn.
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row items-center gap-4 min-w-0">
          <div className="relative w-[118px] h-[118px] shrink-0 grid place-items-center">
            <svg viewBox="0 0 120 120" className="w-full h-full -rotate-90" aria-hidden="true">
              <circle cx="60" cy="60" r={R} fill="none" stroke="#F1F5F9" strokeWidth="14" />
              {segments.map((seg) => (
                <circle
                  key={seg.workflow}
                  cx="60"
                  cy="60"
                  r={R}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth="14"
                  strokeDasharray={`${seg.segLen} ${C}`}
                  strokeDashoffset={seg.dashOffset}
                  className="transition-all duration-500"
                />
              ))}
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-1">
              <span className="font-mono font-bold text-[14px] text-[#0F172A]">
                {fmtCompactTokens(totalLlmTokens)}
              </span>
              <span className="text-[10px] text-[#64748B]">LLM tokens</span>
            </div>
          </div>

          <div className="flex-1 min-w-0 w-full space-y-2 text-[11.5px] overflow-hidden">
            {segments.map((seg) => (
              <div
                key={seg.workflow}
                className="flex items-center justify-between gap-2 min-w-0"
              >
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <i
                    style={{ backgroundColor: seg.color }}
                    className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                  />
                  <span
                    className="text-[#0F172A] font-medium truncate"
                    title={`${friendlyWorkflowLabel(seg.workflow)} (${seg.calls} lượt · $${seg.costUsd.toFixed(4)})`}
                  >
                    {friendlyWorkflowLabel(seg.workflow)}
                  </span>
                </span>
                <span className="font-mono tabular-nums text-[#334155] shrink-0 text-[11px]">
                  {fmtCompactTokens(seg.tokens)} ({seg.pct}%)
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {ocrItem && ocrPages > 0 && (
        <div className="px-2.5 py-1.5 rounded-[5px] bg-[#F8FAFC] border border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#475569]">
          <span>Ngoại tuyến MinerU PDF OCR (tách riêng 0 token):</span>
          <b className="text-[#0F172A]">
            {ocrPages.toLocaleString("vi-VN")} trang · ${ocrItem.costUsd.toFixed(4)}
          </b>
        </div>
      )}

      <table className="sr-only">
        <caption>Tỷ trọng token theo tác vụ AI</caption>
        <thead>
          <tr>
            <th>Tác vụ</th>
            <th>Tokens</th>
            <th>Tỷ trọng (%)</th>
            <th>Chi phí USD</th>
          </tr>
        </thead>
        <tbody>
          {segments.map((p) => (
            <tr key={`sr-wf-${p.workflow}`}>
              <td>{friendlyWorkflowLabel(p.workflow)}</td>
              <td>{p.tokens}</td>
              <td>{p.pct}%</td>
              <td>{p.costUsd}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ── Main Dedicated Token AI Management & Custom Calendar Analytics Module ───

export function TokenManagementModule({
  session,
  initialUserId = "ALL",
  onRequestStepUp,
  onNotify,
}: {
  session: AdminSessionInfo
  initialUserId?: string
  onRequestStepUp: (cfg: StepUpTriggerPayload) => void
  onNotify: (msg: string) => void
}) {
  const [data, setData] = useState<DeepTokenAnalyticsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [startDate, setStartDate] = useState("2026-08-15")
  const [endDate, setEndDate] = useState(() =>
    new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10),
  )
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [userId, setUserId] = useState<string>(initialUserId)
  const [source, setSource] = useState<
    "ALL" | "EXACT_ONLY" | "RESEARCH_CHAT" | "QUANT_AGENTS" | "MINERU_OCR"
  >("ALL")
  const [search, setSearch] = useState("")

  // Quick User Quota Editor Modal
  const [quotaTarget, setQuotaTarget] = useState<{
    userId: string
    displayName: string
    emailMask: string
    currentQuota: number
  } | null>(null)
  const [newQuotaVal, setNewQuotaVal] = useState(250_000)

  const fetchAnalytics = useCallback(
    async (overrides?: {
      start?: string
      end?: string
      single?: string | null
      uid?: string
      src?: "ALL" | "EXACT_ONLY" | "RESEARCH_CHAT" | "QUANT_AGENTS" | "MINERU_OCR"
      q?: string
    }) => {
      setLoading(true)
      setError(null)
      try {
        const res = await adminApi.getTokenAnalytics({
          startDate: overrides?.start ?? startDate,
          endDate: overrides?.end ?? endDate,
          selectedDate: overrides?.single !== undefined ? overrides.single : selectedDate,
          userId: overrides?.uid ?? userId,
          source: overrides?.src ?? source,
          search: overrides?.q ?? search,
        })
        setData(res)
      } catch (e: unknown) {
        setError((e as { message?: string })?.message ?? "Không thể tải dữ liệu phân tích Token AI.")
      } finally {
        setLoading(false)
      }
    },
    [endDate, search, selectedDate, source, startDate, userId],
  )

  useEffect(() => {
    let active = true
    adminApi
      .getTokenAnalytics({
        startDate: "2026-08-15",
        endDate: new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10),
        userId: initialUserId,
        source: "ALL",
      })
      .then((res) => {
        if (active) {
          setUserId(initialUserId)
          setData(res)
        }
      })
      .catch((e: { message?: string }) => {
        if (active) setError(e?.message ?? "Lỗi tải dữ liệu Token AI.")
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
      (data?.calendarDays ?? []).map((d) => ({
        date: d.date,
        primaryValue: d.totalTokens > 0 ? d.totalTokens : d.ocrPages * 150,
        secondaryCount: d.calls,
        tooltipLabel: `${d.totalTokens.toLocaleString("vi-VN")} tokens · ${d.calls} lượt · $${d.costUsd.toFixed(4)}`,
      })),
    [data],
  )

  const maxUserTokens = useMemo(
    () => Math.max(1, ...(data?.userBreakdown.map((u) => u.periodTokens) ?? [1])),
    [data],
  )

  const canManageUser = session.permissions.includes("iam:manage_user")

  // Token anatomy proportions for the bottom strip of the unified Hero Panel
  const uncachedPrompt = Math.max(
    0,
    (data?.kpis.focusPromptTokens ?? 0) - (data?.kpis.focusCachedTokens ?? 0),
  )
  const cachedPrompt = data?.kpis.focusCachedTokens ?? 0
  const compOut = data?.kpis.focusCompletionTokens ?? 0
  const reasOut = data?.kpis.focusReasoningTokens ?? 0
  const anatomySum = Math.max(1, uncachedPrompt + cachedPrompt + compOut + reasOut)

  return (
    <PanelDataBoundary loading={loading && !data} error={error} onRetry={() => void fetchAnalytics()}>
      {data && (
        <div className="space-y-4">
          {/* Top Hero Row: Custom Cobalt Calendar UI + Unified Command, 6-KPI & Token Anatomy Panel (0px Dead Space!) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
            {/* Left 5 Cols: Bespoke Custom UI Calendar */}
            <CobaltPanel refreshing={loading} className="admin-stagger-enter lg:col-span-5 p-4 h-full">
              <CobaltCalendarPicker
                title="Lịch Chi Tiêu Token AI Hệ Thống"
                unitLabel="token"
                todayYmd={data.filters.todayIct}
                startDate={startDate}
                endDate={endDate}
                selectedDate={selectedDate}
                heatPoints={calendarHeatPoints}
                onSelectSingleDate={(nextSingle) => {
                  setSelectedDate(nextSingle)
                  void fetchAnalytics({ single: nextSingle })
                }}
                onSelectRange={(nextStart, nextEnd) => {
                  setStartDate(nextStart)
                  setEndDate(nextEnd)
                  setSelectedDate(null)
                  void fetchAnalytics({ start: nextStart, end: nextEnd, single: null })
                }}
              />
            </CobaltPanel>

            {/* Right 7 Cols: Single Cohesive Full-Height Panel (Zero Dead Gray Gap!) */}
            <CobaltPanel
              refreshing={loading}
              className="admin-stagger-enter lg:col-span-7 h-full flex flex-col justify-between divide-y divide-[#E2E8F0]"
            >
              {/* Section A: Title + Clean Single-Line h-9 Filter Controls */}
              <div className="p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-7 h-7 rounded-[5px] bg-[#EFF4FF] text-[#1E56D9] grid place-items-center shrink-0">
                      <Coins className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <h2 className="text-[15px] font-bold text-[#0F172A] truncate">
                        Trung Tâm Quản Lý & Kiểm Toán Chi Tiêu Token AI
                      </h2>
                      <p className="text-[11.5px] text-[#64748B] truncate">
                        Theo dõi ai dùng mô hình gì, ngày hôm đó tiêu bao nhiêu token và toàn bộ lịch sử truy vấn
                      </p>
                    </div>
                  </div>

                  <CobaltButton variant="secondary" size="sm" onClick={() => void fetchAnalytics()}>
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
                    Làm mới
                  </CobaltButton>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    void fetchAnalytics()
                  }}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-2 border-t border-[#F1F5F9]"
                >
                  <CobaltSelect
                    ariaLabel="Lọc theo người dùng"
                    size="md"
                    searchable
                    searchPlaceholder="Tìm tài khoản theo tên hoặc email…"
                    minMenuWidth={300}
                    value={userId}
                    onChange={(nextUid) => {
                      setUserId(nextUid)
                      void fetchAnalytics({ uid: nextUid })
                    }}
                    options={[
                      {
                        value: "ALL",
                        label: `Mọi tài khoản (${data.userBreakdown.length})`,
                        sublabel: "Tổng hợp toàn bộ người dùng & Quỹ 12 Agents",
                        tone: "cobalt",
                      },
                      ...data.userBreakdown.map((u) => ({
                        value: u.userId,
                        label: u.displayName,
                        sublabel: `${u.emailMask} · ${u.role}`,
                        badge: `${fmtCompactTokens(u.periodTokens)} tok`,
                        tone: (u.accountType === "MULTI_AGENT_FUND" ? "cobalt" : "neutral") as
                          | "cobalt"
                          | "neutral",
                      })),
                    ]}
                    className="sm:col-span-4"
                  />

                  <CobaltSelect
                    ariaLabel="Lọc theo nguồn đo Token"
                    size="md"
                    minMenuWidth={260}
                    value={source}
                    onChange={(nextVal) => {
                      const nextSrc = nextVal as typeof source
                      setSource(nextSrc)
                      void fetchAnalytics({ src: nextSrc })
                    }}
                    options={[
                      { value: "ALL", label: "Tất cả nguồn AI", sublabel: "Exact + 12 Agents + OCR", tone: "cobalt" },
                      { value: "EXACT_ONLY", label: "Chỉ Token Đo Chính Xác", badge: "EXACT", tone: "good" },
                      { value: "RESEARCH_CHAT", label: "Research Chat SAG v2", tone: "cobalt" },
                      { value: "QUANT_AGENTS", label: "12 Agents Định lượng", tone: "warn" },
                      { value: "MINERU_OCR", label: "MinerU BCTC OCR", badge: "PDF", tone: "neutral" },
                    ]}
                    className="sm:col-span-4"
                  />

                  <div className="sm:col-span-4 flex gap-1.5">
                    <div className="relative flex-1 min-w-0">
                      <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Mã CK, model…"
                        className="w-full h-9 pl-7 pr-2 rounded-[5px] border border-[#CBD5E1] text-[12px]"
                      />
                    </div>
                    <CobaltButton type="submit" variant="cobalt" className="h-9 px-3">
                      <Filter className="w-3.5 h-3.5" />
                    </CobaltButton>
                  </div>
                </form>

                {(selectedDate || userId !== "ALL" || source !== "ALL") && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {selectedDate && <StatusBadge tone="cobalt">Ngày: {selectedDate}</StatusBadge>}
                    {userId !== "ALL" && (
                      <StatusBadge tone="good">
                        User:{" "}
                        {data.userBreakdown.find((u) => u.userId === userId)?.displayName ??
                          userId.slice(0, 8)}
                      </StatusBadge>
                    )}
                    {source !== "ALL" && <StatusBadge tone="warn">Nguồn: {source}</StatusBadge>}
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDate(null)
                        setUserId("ALL")
                        setSource("ALL")
                        setSearch("")
                        void fetchAnalytics({ single: null, uid: "ALL", src: "ALL", q: "" })
                      }}
                      className="text-[11px] text-[#1E56D9] hover:underline ml-1"
                    >
                      Đặt lại bộ lọc
                    </button>
                  </div>
                )}
              </div>

              {/* Section B: 6-Cell Formatted Odometer KPI Matrix */}
              <div className="grid grid-cols-2 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E8F0]">
                <div className="p-3.5">
                  <div className="text-[11.5px] text-[#475569]">
                    {selectedDate ? `Tổng Token (${selectedDate})` : "Tổng Token Trong Kỳ"}
                  </div>
                  <div className="mt-1 text-[21px] font-bold text-[#0F172A]">
                    <OdometerValue value={data.kpis.focusTotalTokens} />
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono text-[#1E56D9]">
                    Exact: {data.kpis.focusExactTokens.toLocaleString("vi-VN")} tok
                  </div>
                </div>

                <div className="p-3.5">
                  <div className="text-[11.5px] text-[#475569]">Chi Phí AI & OCR Quy Đổi</div>
                  <div className="mt-1 text-[21px] font-bold text-[#0E856F]">
                    <OdometerValue value={data.kpis.focusCostUsd} decimals={4} prefix="$" />
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono text-[#64748B]">
                    {data.kpis.focusCalls.toLocaleString("vi-VN")} lượt · {data.kpis.activeConsumersCount} tài khoản
                  </div>
                </div>

                <div className="p-3.5">
                  <div className="text-[11.5px] text-[#475569]">Tỷ Lệ KV Prompt Cache</div>
                  <div className="mt-1 text-[21px] font-bold text-[#1E56D9]">
                    <OdometerValue value={data.kpis.cacheHitRatioPct} decimals={1} suffix="%" />
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono text-[#64748B]">
                    {fmtCompactTokens(data.kpis.focusCachedTokens)} cached /{" "}
                    {fmtCompactTokens(data.kpis.focusPromptTokens)} in
                  </div>
                </div>

                <div className="p-3.5 border-t border-[#E2E8F0]">
                  <div className="text-[11.5px] text-[#475569]">Completion + Reasoning</div>
                  <div className="mt-1 text-[19px] font-bold text-[#0F172A]">
                    <OdometerValue
                      value={data.kpis.focusCompletionTokens + data.kpis.focusReasoningTokens}
                    />
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono text-[#7E3AF2]">
                    Reasoning: {data.kpis.focusReasoningTokens.toLocaleString("vi-VN")} tok
                  </div>
                </div>

                <div className="p-3.5 border-t border-[#E2E8F0]">
                  <div className="text-[11.5px] text-[#475569]">Khối Lượng BCTC OCR</div>
                  <div className="mt-1 text-[19px] font-bold text-[#0F172A]">
                    <OdometerValue value={data.kpis.focusOcrPages} suffix="trang" />
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono text-[#64748B]">
                    MinerU PDF Extraction
                  </div>
                </div>

                <div className="p-3.5 border-t border-[#E2E8F0]">
                  <div className="text-[11.5px] text-[#475569]">Cầu Chì Ngân Sách Hôm Nay</div>
                  <div className="mt-1 text-[19px] font-bold text-[#0F172A]">
                    <OdometerValue value={data.kpis.todayCostUsd} decimals={4} prefix="$" />
                  </div>
                  <div className="mt-0.5 text-[11px] font-mono text-[#0E856F]">
                    Trần: ${data.kpis.dailyBudgetUsd}/ngày ({data.kpis.budgetUtilizationPct}%)
                  </div>
                </div>
              </div>

              {/* Section C: Integrated Token Anatomy Composition Bar (Balances Hero Column Flush!) */}
              <div className="p-3.5 bg-[#F8FAFC]/70 rounded-b-[8px] space-y-2">
                <div className="flex items-center justify-between text-[11.5px]">
                  <span className="font-semibold text-[#0F172A]">
                    Tỷ Trọng Giải Phẫu Token Trong Kỳ (Input Thường · KV Cache · Output · Reasoning)
                  </span>
                  <span className="font-mono text-[#475569]">
                    {data.kpis.focusTotalTokens.toLocaleString("vi-VN")} tok
                  </span>
                </div>

                <div className="flex h-3 rounded-[3.5px] bg-[#E2E8F0] overflow-hidden gap-[1.5px]">
                  {[
                    { key: "unc", v: uncachedPrompt, c: "#1E56D9" },
                    { key: "cac", v: cachedPrompt, c: "#0E856F" },
                    { key: "cmp", v: compOut, c: "#7E3AF2" },
                    { key: "rea", v: reasOut, c: "#C96A16" },
                  ]
                    .filter((seg) => seg.v > 0)
                    .map((seg) => (
                      <div
                        key={seg.key}
                        style={{ flex: seg.v, backgroundColor: seg.c }}
                        className="h-full"
                      />
                    ))}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono text-[#475569]">
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <i className="w-2 h-2 rounded-[2px] bg-[#1E56D9] shrink-0" />
                    In: {fmtCompactTokens(uncachedPrompt)} (
                    {Math.round((uncachedPrompt / anatomySum) * 100)}%)
                  </span>
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <i className="w-2 h-2 rounded-[2px] bg-[#0E856F] shrink-0" />
                    Cache: {fmtCompactTokens(cachedPrompt)} (
                    {Math.round((cachedPrompt / anatomySum) * 100)}%)
                  </span>
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <i className="w-2 h-2 rounded-[2px] bg-[#7E3AF2] shrink-0" />
                    Out: {fmtCompactTokens(compOut)} ({Math.round((compOut / anatomySum) * 100)}%)
                  </span>
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <i className="w-2 h-2 rounded-[2px] bg-[#C96A16] shrink-0" />
                    Reas: {fmtCompactTokens(reasOut)} ({Math.round((reasOut / anatomySum) * 100)}%)
                  </span>
                </div>
              </div>
            </CobaltPanel>
          </div>

          {/* Dedicated 2D Token Intensity Heatmap Section (Replaces Faulty 24h Spike Bar Chart!) */}
          <CobaltPanel className="admin-stagger-enter p-4">
            <TokenConsumptionHeatmapPanel
              heatmap={data.tokenHeatmap}
              selectedDate={selectedDate}
              selectedUserId={userId}
              onSelectDate={(nextD) => {
                setSelectedDate(nextD)
                void fetchAnalytics({ single: nextD })
              }}
              onSelectUser={(nextU) => {
                setUserId(nextU)
                void fetchAnalytics({ uid: nextU })
              }}
            />
          </CobaltPanel>

          {/* Chart Row 1: Daily Stacked Token Consumption + Daily Cost USD Curve */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <CobaltPanel className="admin-stagger-enter lg:col-span-7 p-4">
              <DailyTokenStackedChart
                series={data.dailySeries}
                selectedDate={selectedDate}
                onSelectDate={(nextD) => {
                  setSelectedDate(nextD)
                  void fetchAnalytics({ single: nextD })
                }}
              />
            </CobaltPanel>

            <CobaltPanel className="admin-stagger-enter lg:col-span-5 p-4">
              <DailyCostUsdCurveChart series={data.dailySeries} />
            </CobaltPanel>
          </div>

          {/* Chart Row 2: Balanced 6 + 6 Split — Per-User Token Ranking + Overflow-Proof Workflow & Model Share */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Left 6 Cols: Per-User Token Attribution Horizontal Chart */}
            <CobaltPanel className="admin-stagger-enter lg:col-span-6 p-4 space-y-3 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-[14px] font-semibold text-[#0F172A]">
                    Ai Tiêu Thụ Token Nhiều Nhất? (Click Để Lọc Theo User)
                  </h3>
                  <p className="text-[11.5px] text-[#64748B]">
                    Xếp hạng theo tổng lượng LLM Token tiêu thụ thực tế của từng tài khoản trong kỳ
                  </p>
                </div>
                <UserCheck className="w-4 h-4 text-[#1E56D9] shrink-0" />
              </div>

              <div className="space-y-2">
                {data.userBreakdown.slice(0, 7).map((u, idx) => {
                  const widthPct =
                    u.periodTokens > 0
                      ? Math.max(4, (u.periodTokens / maxUserTokens) * 100)
                      : 0
                  const isActiveUser = userId === u.userId
                  return (
                    <button
                      key={u.userId}
                      type="button"
                      onClick={() => {
                        const next = isActiveUser ? "ALL" : u.userId
                        setUserId(next)
                        void fetchAnalytics({ uid: next })
                      }}
                      className={`w-full text-left p-2 rounded-[5px] border transition-colors min-w-0 ${
                        isActiveUser
                          ? "bg-[#EFF4FF] border-[#1E56D9]"
                          : "bg-[#F8FAFC] border-[#E2E8F0] hover:border-[#CBD5E1]"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-[12px] min-w-0">
                        <span className="font-semibold text-[#0F172A] truncate">
                          {u.displayName}{" "}
                          <span className="font-mono font-normal text-[11px] text-[#64748B]">
                            ({u.emailMask})
                          </span>
                        </span>
                        <span className="font-mono tabular-nums text-[11px] font-semibold text-[#1E56D9] shrink-0">
                          {fmtCompactTokens(u.periodTokens)} tok ({u.shareTokensPct}%) · $
                          {u.periodCostUsd.toFixed(4)}
                        </span>
                      </div>
                      <div className="mt-1.5 h-2 rounded-full bg-[#E2E8F0] overflow-hidden">
                        <div
                          style={{
                            width: `${widthPct}%`,
                            backgroundColor: COBALT_VIZ_SLOTS[idx % COBALT_VIZ_SLOTS.length],
                          }}
                          className="h-full rounded-full admin-bar-grow-x"
                        />
                      </div>
                    </button>
                  )
                })}
              </div>
            </CobaltPanel>

            {/* Right 6 Cols: Workflow Donut + Model Segmented Bar (Strictly Token-Weighted & Zero Overflow!) */}
            <CobaltPanel className="admin-stagger-enter lg:col-span-6 p-4 flex flex-col justify-between space-y-4 min-w-0 overflow-hidden">
              <WorkflowDonutChart
                items={data.workflowBreakdown}
                ocrPages={data.kpis.focusOcrPages}
              />

              <div className="pt-3 border-t border-[#E2E8F0] space-y-2 min-w-0">
                <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[#0F172A]">
                  <Cpu className="w-3.5 h-3.5 text-[#1E56D9] shrink-0" />
                  Tỷ Trọng Token Theo Mô Hình LLM (Models)
                </div>
                <FinOpsSegmentedBar
                  breakdown={data.modelBreakdown}
                  metric="tokens"
                  compactLegend
                />
              </div>
            </CobaltPanel>
          </div>

          {/* Detailed Per-User Table: "Ai dùng gì · Hôm đó / Kỳ đó dùng bao nhiêu" */}
          <CobaltPanel className="admin-stagger-enter p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E2E8F0]">
              <div>
                <h3 className="text-[14.5px] font-semibold text-[#0F172A]">
                  Bảng Phân Tích Chi Tiết Theo Người Dùng: Ai Dùng Mô Hình Gì & Hạn Mức Bao Nhiêu
                </h3>
                <p className="text-[12px] text-[#64748B]">
                  {selectedDate
                    ? `Đang hiển thị số liệu riêng của ngày ${selectedDate} · Bấm vào dòng user để lọc nhật ký bên dưới`
                    : `Đang tổng hợp từ ${startDate} đến ${endDate} · Hỗ trợ chỉnh trực tiếp Hạn mức Quota Token/ngày`}
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-[12px] border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-left text-[10.5px] font-semibold text-[#64748B] uppercase">
                    <th className="py-2 pr-2.5">Người dùng / Quỹ</th>
                    <th className="py-2 px-2">Mô hình & Công cụ Đã Dùng</th>
                    <th className="py-2 px-2 text-right whitespace-nowrap">Lượt gọi</th>
                    <th className="py-2 px-2 text-right whitespace-nowrap">Prompt (Cache)</th>
                    <th className="py-2 px-2 text-right whitespace-nowrap">Output + Reas.</th>
                    <th className="py-2 px-2 text-right whitespace-nowrap">Chi phí USD</th>
                    <th className="py-2 px-2 whitespace-nowrap">Hạn mức / Ngày</th>
                    <th className="py-2 pl-2 text-right whitespace-nowrap sticky right-0 bg-white">
                      Điều chỉnh
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {data.userBreakdown.map((u) => (
                    <tr
                      key={u.userId}
                      onClick={() => {
                        const next = userId === u.userId ? "ALL" : u.userId
                        setUserId(next)
                        void fetchAnalytics({ uid: next })
                      }}
                      className={`cursor-pointer transition-colors ${
                        userId === u.userId ? "bg-[#EFF4FF]/65" : "hover:bg-[#F8FAFC]"
                      }`}
                    >
                      <td className="py-2.5 pr-2.5">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-semibold text-[#0F172A]">{u.displayName}</span>
                          {u.accountType === "MULTI_AGENT_FUND" && (
                            <StatusBadge tone="cobalt">12 AGENTS</StatusBadge>
                          )}
                        </div>
                        <div className="font-mono text-[11px] text-[#64748B]">
                          {u.emailMask} · {u.role}
                        </div>
                      </td>

                      <td className="py-2.5 px-2 max-w-[270px]">
                        {u.modelsUsed.length === 0 ? (
                          <span className="text-[11px] text-[#94A3B8]">Chưa phát sinh trong kỳ</span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {u.modelsUsed.map((m) => (
                              <StatusBadge key={m} tone="cobalt">
                                {m.replace("deepseek-ai/", "")}
                              </StatusBadge>
                            ))}
                            {u.topTickers.slice(0, 3).map((tk) => (
                              <StatusBadge key={tk} tone="neutral">
                                {tk}
                              </StatusBadge>
                            ))}
                          </div>
                        )}
                      </td>

                      <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold">
                        {u.calls.toLocaleString("vi-VN")}
                      </td>

                      <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                        {u.periodPromptTokens.toLocaleString("vi-VN")}{" "}
                        <span className="text-[#0E856F]">
                          ({u.periodCachedTokens.toLocaleString("vi-VN")})
                        </span>
                      </td>

                      <td className="py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                        {(u.periodCompletionTokens + u.periodReasoningTokens).toLocaleString("vi-VN")}
                        {u.periodOcrPages > 0 && (
                          <span className="text-[#7E3AF2] ml-1">· {u.periodOcrPages}p OCR</span>
                        )}
                      </td>

                      <td className="py-2.5 px-2 text-right font-mono tabular-nums font-bold text-[#0E856F] whitespace-nowrap">
                        ${u.periodCostUsd.toFixed(5)}
                      </td>

                      <td className="py-2.5 px-2 font-mono tabular-nums text-[11px] whitespace-nowrap">
                        <div>
                          Hôm nay: <b>{u.usedTokensToday.toLocaleString("vi-VN")}</b> /{" "}
                          {(u.quotaTokens / 1000).toFixed(0)}K
                        </div>
                      </td>

                      <td
                        className="py-2.5 pl-2 text-right whitespace-nowrap sticky right-0 bg-white"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {canManageUser && (
                          <CobaltButton
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setQuotaTarget({
                                userId: u.userId,
                                displayName: u.displayName,
                                emailMask: u.emailMask,
                                currentQuota: u.quotaTokens,
                              })
                              setNewQuotaVal(u.quotaTokens)
                            }}
                          >
                            <Sliders className="w-3.5 h-3.5 text-[#1E56D9]" />
                            Quota
                          </CobaltButton>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CobaltPanel>

          {/* Detailed Chronological Token History Logs */}
          <CobaltPanel className="admin-stagger-enter p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E2E8F0]">
              <div>
                <h3 className="text-[14.5px] font-semibold text-[#0F172A]">
                  Nhật Ký Lịch Sử Tiêu Thụ Token Từng Lượt ({data.logs.length} bản ghi gần nhất khớp bộ lọc)
                </h3>
                <p className="text-[12px] text-[#64748B]">
                  Minh bạch tuyệt đối nguồn đo: EXACT_TELEMETRY / EXACT_LEDGER (đo chính xác từ LLM) và AGENT_PAYLOAD_EST / OCR_PIPELINE
                </p>
              </div>
            </div>

            {data.logs.length === 0 ? (
              <div className="py-8 text-center text-[12.5px] text-[#64748B]">
                Không có lượt gọi AI nào trong ngày / bộ lọc đã chọn. Hãy bấm chọn ngày có vạch màu trên Lịch!
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[420px]">
                <table className="w-full text-[11.5px] border-collapse">
                  <thead className="sticky top-0 bg-white z-10">
                    <tr className="border-b border-[#E2E8F0] text-left text-[10.5px] font-semibold text-[#64748B] uppercase">
                      <th className="py-2 pr-2">Thời gian</th>
                      <th className="py-2 px-2">Người dùng</th>
                      <th className="py-2 px-2">Tác vụ & Mô hình</th>
                      <th className="py-2 px-2">Mã CK</th>
                      <th className="py-2 px-2">Độ chính xác</th>
                      <th className="py-2 px-2 text-right whitespace-nowrap">In / Cache / Out / Reas</th>
                      <th className="py-2 px-2 text-right whitespace-nowrap">Độ trễ</th>
                      <th className="py-2 pl-2 text-right whitespace-nowrap">Chi phí USD</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9] font-mono tabular-nums">
                    {data.logs.map((lg) => (
                      <tr key={lg.id} className="hover:bg-[#F8FAFC]">
                        <td className="py-2 pr-2 text-[#475569] whitespace-nowrap">
                          {fmtDateTime(lg.timestampIso)}
                        </td>
                        <td className="py-2 px-2 font-sans">
                          <div className="font-semibold text-[#0F172A]">{lg.userDisplayName}</div>
                          <div className="font-mono text-[10.5px] text-[#64748B]">{lg.userEmailMask}</div>
                        </td>
                        <td className="py-2 px-2">
                          <div className="font-semibold text-[#0F172A]">
                            {friendlyWorkflowLabel(lg.workflow)}
                          </div>
                          <div className="text-[10.5px] text-[#1E56D9]">{lg.model}</div>
                          {lg.note && (
                            <div className="font-sans text-[10.5px] text-[#64748B] truncate max-w-[250px]">
                              {lg.note}
                            </div>
                          )}
                        </td>
                        <td className="py-2 px-2 font-bold text-[#0F172A]">
                          {lg.ticker ? <StatusBadge tone="cobalt">{lg.ticker}</StatusBadge> : "—"}
                        </td>
                        <td className="py-2 px-2">
                          <StatusBadge
                            tone={
                              lg.precision === "EXACT_TELEMETRY" || lg.precision === "EXACT_LEDGER"
                                ? "good"
                                : lg.precision === "OCR_PIPELINE"
                                  ? "cobalt"
                                  : "neutral"
                            }
                          >
                            {lg.precision}
                          </StatusBadge>
                        </td>
                        <td className="py-2 px-2 text-right whitespace-nowrap">
                          {lg.totalTokens > 0 ? (
                            <>
                              {lg.promptTokens} / <span className="text-[#0E856F]">{lg.cachedTokens}</span> /{" "}
                              {lg.completionTokens} / <span className="text-[#C96A16]">{lg.reasoningTokens}</span>
                            </>
                          ) : (
                            <span>{lg.ocrPages} trang PDF</span>
                          )}
                        </td>
                        <td className="py-2 px-2 text-right text-[#64748B] whitespace-nowrap">
                          {lg.latencyMs > 0 ? `${(lg.latencyMs / 1000).toFixed(1)}s` : "—"}
                        </td>
                        <td className="py-2 pl-2 text-right font-bold text-[#0E856F] whitespace-nowrap">
                          ${lg.costUsd.toFixed(5)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CobaltPanel>
        </div>
      )}

      {/* Modal: Quick Per-User Daily AI Token Quota Adjustment */}
      {quotaTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Điều chỉnh hạn mức Token AI mỗi ngày"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/35 backdrop-blur-[2px]"
        >
          <div className="w-full max-w-md bg-white border border-[#CBD5E1] rounded-[8px] shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-2.5">
              <div>
                <h3 className="text-[15px] font-semibold text-[#0F172A]">
                  Điều Chỉnh Hạn Mức Token AI / Ngày
                </h3>
                <p className="text-[12px] text-[#64748B]">
                  {quotaTarget.displayName} ({quotaTarget.emailMask})
                </p>
              </div>
              <CobaltButton variant="ghost" size="sm" onClick={() => setQuotaTarget(null)}>
                <X className="w-4 h-4" />
              </CobaltButton>
            </div>

            <div className="space-y-2.5 text-[12.5px]">
              <label className="block font-medium text-[#334155]">
                Hạn mức Token tối đa mỗi ngày
                <input
                  type="number"
                  min={0}
                  max={50_000_000}
                  step={50_000}
                  value={newQuotaVal}
                  onChange={(e) => setNewQuotaVal(Number(e.target.value))}
                  className="mt-1 w-full h-9 px-3 rounded-[5px] border border-[#CBD5E1] font-mono text-[14px]"
                />
              </label>

              <div className="flex flex-wrap gap-1.5">
                {[0, 100_000, 250_000, 1_000_000, 5_000_000, 15_000_000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setNewQuotaVal(preset)}
                    className="px-2 py-1 rounded-[4px] bg-[#F1F5F9] hover:bg-[#EFF4FF] font-mono text-[11px] text-[#334155]"
                  >
                    {preset === 0 ? "0 (Khóa AI)" : `${(preset / 1000).toFixed(0)}K`}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0]">
              <CobaltButton variant="secondary" onClick={() => setQuotaTarget(null)}>
                Hủy
              </CobaltButton>
              <CobaltButton
                variant="cobalt"
                onClick={() => {
                  const target = quotaTarget
                  const body = {
                    aiDailyTokenQuota: newQuotaVal,
                    reason: `Cập nhật hạn mức Token AI ngày sang ${newQuotaVal.toLocaleString("en-US")} từ Trung tâm Token AI.`,
                  }
                  setQuotaTarget(null)
                  onRequestStepUp({
                    actionType: "IAM_USER_UPDATE",
                    summary: `Cập nhật Quota Token AI cho ${target.emailMask} → ${newQuotaVal.toLocaleString("vi-VN")}`,
                    payload: { id: target.userId, ...body },
                    execute: async (token) => {
                      await adminApi.updateUser(target.userId, body, token)
                      onNotify(`Đã lưu Quota Token mới cho ${target.displayName}`)
                      await fetchAnalytics()
                    },
                  })
                }}
              >
                Xác thực Sudo & Lưu Quota
              </CobaltButton>
            </div>
          </div>
        </div>
      )}
    </PanelDataBoundary>
  )
}
