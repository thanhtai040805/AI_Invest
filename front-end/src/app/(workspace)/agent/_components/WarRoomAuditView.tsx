"use client"

import React, { useMemo, useState } from "react"
import { ShieldCheck, ShieldAlert } from "lucide-react"
import { displayDate } from "@/lib/financial-date"
import {
  cleanText,
  logOutput,
  logSummary,
  logSymbol,
  object,
  timestamp,
  type RecordData,
} from "@/lib/agent-report"
import { fmtNumberVi } from "@/lib/portfolio-analytics"
import {
  extractGovernanceAudit,
  formatExclusionMetric,
  formatExclusionReason,
  getAgentsForStage,
  localizeWarRoomStatus,
  WAR_ROOM_AGENTS,
  WAR_ROOM_STAGES,
  type WarRoomTone,
} from "@/lib/war-room-analytics"

export interface AuditLogItem {
  agent: string
  entry: RecordData
}

export interface WarRoomAuditViewProps {
  date: string
  activeTicker: string
  logs: AuditLogItem[]
  govEntry?: RecordData
}

const FIELD_LABELS: Record<string, string> = {
  inputs: "Dữ liệu đầu vào",
  outputs: "Kết quả đầu ra",
  computation_trace: "Các bước tính toán",
  factor_raw_metrics: "Kết quả phân tích nhân tố",
  business_quality_evidence: "Bằng chứng chất lượng doanh nghiệp",
  thesis_text: "Luận điểm",
  pre_mortem_scenarios: "Kịch bản rủi ro",
  thesis_statement: "Luận điểm đầu tư",
  debate_challenge_text: "Lý do phản biện",
  kelly_math_steps: "Tính toán phân bổ vốn (Kelly)",
  allocated_weight_pct: "Tỷ trọng phân bổ (%)",
  rationale: "Lý do quyết định",
  es_97_5_inputs: "Đầu vào kiểm soát rủi ro",
  garch_cash_trace: "Kết quả kiểm soát rủi ro",
  slicing_schedule: "Lịch trình thực thi",
  orderbook_depth_snapshot: "Kết quả thực thi",
  filtered_counts: "Kết quả lọc Lớp 0",
  exclusion_log: "Danh sách cổ phiếu loại bỏ",
  resolution_payload: "Hồ sơ quyết định CIO",
  debate_synthesis: "Tổng hợp phán quyết",
  audit_trail_verification: "Kết quả kiểm toán chuỗi",
  ic_rolling_scores: "Điểm hiệu chuẩn IC",
  reward_signals: "Tín hiệu học tăng cường",
  policy_weight_updates: "Cập nhật trọng số",
  pnl_pct: "Biến động vị thế (%)",
  stop_loss_triggered: "Kích hoạt cắt lỗ",
  thesis_invalidated: "Luận điểm mất hiệu lực",
  final_resolution: "Phán quyết cuối",
  verdict: "Kết luận",
  conditions: "Điều kiện thực thi",
  penalty_factor: "Hệ số điều chỉnh Kelly",
  weight_cap: "Trần tỷ trọng NAV",
  action_type: "Hành động",
  status: "Trạng thái",
  thesis_id: "Mã luận điểm",
  order_id: "Mã lệnh",
  decision_hash: "Mã kiểm toán",
  confirming_signals: "Tín hiệu xác nhận",
  invalidation_conditions: "Điều kiện vô hiệu",
  debate_summary: "Tổng hợp quyết định",
  executive_rationale: "Lý do điều hành",
  system_status: "Trạng thái hệ thống",
  failsafe_status: "Chốt an toàn",
  chain_records_verified: "Bản ghi đối soát",
  chain_integrity_valid: "Tính toàn vẹn chuỗi",
  chain_hash: "Mã băm SHA-256",
  prev_hash: "Mã băm trước",
  cr_id: "Mã kiểm định hiệu chuẩn",
  reason: "Lý do",
  approved: "Chấp thuận",
}

function badgeClass(tone: WarRoomTone): string {
  if (tone === "gain") {
    return "bg-[var(--color-gain-soft)] text-[var(--color-gain)] border border-[var(--color-gain)]/20"
  }
  if (tone === "loss") {
    return "bg-[var(--color-loss-soft)] text-[var(--color-loss)] border border-[var(--color-loss)]/20"
  }
  if (tone === "warning") {
    return "bg-[var(--color-warning)]/12 text-[var(--color-warning)] border border-[var(--color-warning)]/25"
  }
  if (tone === "mineral") {
    return "bg-[var(--color-soft)] text-[var(--color-mineral)] border border-[var(--color-line)]"
  }
  return "bg-[var(--color-paper)] text-[var(--color-ink-2)] border border-[var(--color-line)]"
}

function fmtAuditTime(raw: unknown): string {
  if (!raw || !Number.isFinite(Date.parse(String(raw)))) return "—"
  return new Date(String(raw)).toLocaleString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  })
}

function AuditFieldValue({ value }: { value: unknown }) {
  const [expanded, setExpanded] = useState(false)
  let parsed = value
  if (typeof parsed === "string" && /^[\[{]/.test(parsed.trim())) {
    try {
      parsed = JSON.parse(parsed)
    } catch {
      // Keep original string if not JSON
    }
  }
  if (parsed === null || parsed === undefined || parsed === "") {
    return <span className="text-[var(--color-muted)]">—</span>
  }
  if (typeof parsed === "boolean") {
    return (
      <span className={parsed ? "text-[var(--color-gain)] font-medium" : "text-[var(--color-loss)] font-medium"}>
        {parsed ? "Có / Đạt" : "Không"}
      </span>
    )
  }
  if (typeof parsed === "number") {
    return <span className="font-mono tabular-nums text-[var(--color-ink)]">{fmtNumberVi(parsed, 2)}</span>
  }
  if (typeof parsed === "string") {
    const upper = parsed.trim().toUpperCase()
    if (/^[A-Z0-9_]{2,40}$/.test(upper)) {
      const loc = localizeWarRoomStatus(upper)
      return <span className="text-[var(--color-ink)]">{loc.label}</span>
    }
    return <span className="text-[var(--color-ink-2)] break-words">{cleanText(parsed)}</span>
  }
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) return <span className="text-[var(--color-muted)]">Không có</span>
    const shown = expanded ? parsed : parsed.slice(0, 4)
    return (
      <div className="space-y-1">
        {shown.map((item, idx) => (
          <div key={idx} className="text-[11.5px] leading-relaxed">
            • <AuditFieldValue value={item} />
          </div>
        ))}
        {parsed.length > 4 && (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className="text-[11px] font-medium text-[var(--color-mineral)] hover:underline"
          >
            {expanded ? "Thu gọn" : `Xem thêm ${parsed.length - 4} mục`}
          </button>
        )}
      </div>
    )
  }
  if (typeof parsed === "object") {
    const entries = Object.entries(parsed as RecordData).filter(([, v]) => v !== null && v !== undefined)
    const shown = expanded ? entries : entries.slice(0, 6)
    return (
      <dl className="space-y-1 text-[11.5px]">
        {shown.map(([k, v]) => (
          <div key={k} className="flex flex-wrap gap-x-2 gap-y-0.5">
            <dt className="text-[var(--color-muted)]">{FIELD_LABELS[k] || k.replaceAll("_", " ")}:</dt>
            <dd className="min-w-0 flex-1 text-[var(--color-ink-2)]">
              <AuditFieldValue value={v} />
            </dd>
          </div>
        ))}
        {entries.length > 6 && (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className="text-[11px] font-medium text-[var(--color-mineral)] hover:underline"
          >
            {expanded ? "Thu gọn" : `Xem thêm ${entries.length - 6} trường`}
          </button>
        )}
      </dl>
    )
  }
  return <span>{String(parsed)}</span>
}

function AuditRow({ agent, entry, index }: { agent: string; entry: RecordData; index: number }) {
  const [opened, setOpened] = useState(false)
  const [showAllEx, setShowAllEx] = useState(false)
  const out = logOutput(agent, entry)
  const rawStatus = out.status || out.alert_level || out.verdict || out.final_resolution
  const statusMeta = rawStatus != null ? localizeWarRoomStatus(rawStatus) : null
  const ticker = logSymbol(agent, entry)

  const ignoredKeys = new Set([
    "id",
    "created_at",
    "generated_at",
    "date",
    "analysis_date",
    "ticker",
    "is_replay",
  ])
  const detailEntries = opened
    ? Object.entries(entry).filter(([k, v]) => {
        if (ignoredKeys.has(k)) return false
        if (agent === "universe_discovery" && k === "exclusion_log" && object(entry.filtered_counts).exclusion_log) {
          return false
        }
        return v !== null && v !== undefined
      })
    : []

  return (
    <details
      onToggle={(e) => setOpened(e.currentTarget.open)}
      className={`${index >= 10 ? "cv-log " : ""}group px-5 py-3 open:bg-[var(--color-paper)]/45 transition-colors`}
    >
      <summary className="cursor-pointer list-none focus-visible:outline-2 focus-visible:outline-[var(--color-mineral)] rounded">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="text-[12px] font-semibold text-[var(--color-ink)]">
            {WAR_ROOM_AGENTS[agent] || agent}
          </span>
          <span className="rounded-[4px] bg-[var(--color-soft)] px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-[var(--color-ink-2)]">
            {ticker || "Hệ thống"}
          </span>
          <time className="font-mono text-[11px] text-[var(--color-muted)] tabular-nums">
            {fmtAuditTime(timestamp(entry))}
          </time>
          {statusMeta && (
            <span className={`rounded-[4px] px-1.5 py-0.5 text-[10.5px] font-medium ${badgeClass(statusMeta.tone)}`}>
              {statusMeta.label}
            </span>
          )}
          <span className="ml-auto text-[11.5px] font-medium text-[var(--color-mineral)] group-open:hidden">
            Chi tiết ↓
          </span>
          <span className="ml-auto hidden text-[11.5px] font-medium text-[var(--color-mineral)] group-open:inline">
            Thu gọn ↑
          </span>
        </div>
        <p className="mt-1 max-w-[110ch] text-[12px] leading-relaxed text-[var(--color-ink-2)]">
          {logSummary(agent, entry)}
        </p>
      </summary>

      {opened && (
        <div className="mt-3 pt-3 border-t border-[var(--color-line)]/80 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-[12px]">
            {detailEntries.map(([key, value]) => {
              if (key === "exclusion_log" && Array.isArray(value) && value.length > 0) {
                const list = value as RecordData[]
                const shown = showAllEx ? list : list.slice(0, 6)
                return (
                  <div key={key} className="md:col-span-2">
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[11.5px] font-semibold text-[var(--color-ink)]">
                        {FIELD_LABELS[key]} ({list.length} mã)
                      </span>
                      {list.length > 6 && (
                        <button
                          type="button"
                          aria-expanded={showAllEx}
                          onClick={() => setShowAllEx((v) => !v)}
                          className="text-[11px] font-medium text-[var(--color-mineral)] hover:underline"
                        >
                          {showAllEx ? "Thu gọn 6 mã" : `Xem đủ ${list.length} mã`}
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {shown.map((item, i) => {
                        const metric = formatExclusionMetric(item.reason, item.detail)
                        return (
                          <div
                            key={i}
                            className="border-l-2 border-[var(--color-line-strong)] pl-2.5 py-0.5 text-[11.5px]"
                          >
                            <span className="font-mono font-bold text-[var(--color-ink)]">
                              {String(item.ticker || "—")}
                            </span>{" "}
                            <span className="text-[var(--color-warning)]">
                              {formatExclusionReason(item.reason)}
                            </span>
                            <div className="font-mono text-[10.5px] text-[var(--color-muted)]">
                              {metric.actual}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              }

              const wide =
                (value !== null && typeof value === "object") ||
                (typeof value === "string" && value.length > 90)
              return (
                <div key={key} className={wide ? "md:col-span-2" : ""}>
                  <div className="text-[11px] font-semibold text-[var(--color-ink)] mb-1">
                    {FIELD_LABELS[key] || key.replaceAll("_", " ")}
                  </div>
                  <AuditFieldValue value={value} />
                </div>
              )
            })}
          </div>

          <details className="pt-2 border-t border-[var(--color-line)]/50">
            <summary className="cursor-pointer text-[11px] font-medium text-[var(--color-muted)] hover:text-[var(--color-ink)]">
              Xem JSON gốc · #{String(entry.id ?? index)}
            </summary>
            <pre className="mt-2 max-h-72 overflow-auto rounded-[6px] bg-[var(--color-paper)] p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all text-[var(--color-ink-2)]">
              {JSON.stringify(entry, null, 2)}
            </pre>
          </details>
        </div>
      )}
    </details>
  )
}

const PIPELINE_EXECUTION_ORDER: Record<string, number> = {
  market_surveillance: 1,
  reinforcement_learning: 2,
  universe_discovery: 3,
  equity_research: 4,
  investment_thesis: 5,
  counter_thesis: 6,
  strategy_cio: 7,
  portfolio_allocation: 8,
  portfolio_risk: 9,
  trade_execution: 10,
  position_monitoring: 11,
  system_governance: 12,
}

export function WarRoomAuditView({
  date,
  activeTicker,
  logs,
  govEntry,
}: WarRoomAuditViewProps) {
  const [stageFilter, setStageFilter] = useState<string>("all")
  const [agentFilter, setAgentFilter] = useState<string>("all")
  const [scopeFilter, setScopeFilter] = useState<"all" | "symbol" | "system">("all")
  const [hideHeartbeats, setHideHeartbeats] = useState<boolean>(true)
  const [sortOrder, setSortOrder] = useState<"pipeline" | "newest">("pipeline")
  const [visibleLimit, setVisibleLimit] = useState<number>(30)

  const gov = useMemo(() => extractGovernanceAudit(govEntry), [govEntry])

  const heartbeatCount = useMemo(
    () => logs.filter((l) => l.agent === "position_monitoring").length,
    [logs]
  )

  const baseLogs = useMemo(() => {
    return logs.filter((log) => {
      if (hideHeartbeats && log.agent === "position_monitoring" && agentFilter !== "position_monitoring") {
        return false
      }
      if (scopeFilter === "symbol") {
        return !!activeTicker && logSymbol(log.agent, log.entry) === activeTicker
      }
      if (scopeFilter === "system") {
        return !logSymbol(log.agent, log.entry)
      }
      return true
    })
  }, [logs, hideHeartbeats, agentFilter, scopeFilter, activeTicker])

  const stageAgents = useMemo(() => getAgentsForStage(stageFilter), [stageFilter])

  const stageFilteredLogs = useMemo(() => {
    if (stageFilter === "all") return baseLogs
    return baseLogs.filter((l) => stageAgents.includes(l.agent))
  }, [baseLogs, stageFilter, stageAgents])

  const shownLogs = useMemo(() => {
    const filtered =
      agentFilter === "all"
        ? stageFilteredLogs
        : stageFilteredLogs.filter((l) => l.agent === agentFilter)
    if (sortOrder === "newest") return filtered
    return filtered.toSorted((a, b) => {
      const stepA = PIPELINE_EXECUTION_ORDER[a.agent] ?? 99
      const stepB = PIPELINE_EXECUTION_ORDER[b.agent] ?? 99
      if (stepA !== stepB) return stepA - stepB
      return (Date.parse(timestamp(a.entry)) || 0) - (Date.parse(timestamp(b.entry)) || 0)
    })
  }, [stageFilteredLogs, agentFilter, sortOrder])

  const hasFilters =
    stageFilter !== "all" || agentFilter !== "all" || scopeFilter !== "all"

  return (
    <div className="divide-y divide-[var(--color-line)] bg-[var(--color-surface)]">
      {/* Top Strip: Real Governance & Merkle Chain Integrity (Previously Unused govEntry!) */}
      <div className="px-5 py-3 bg-[var(--color-paper)]/45 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-[12px]">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--color-ink)]">
            {gov.chainIntegrityValid === false ? (
              <ShieldAlert className="h-4 w-4 text-[var(--color-loss)]" />
            ) : (
              <ShieldCheck className="h-4 w-4 text-[var(--color-gain)]" />
            )}
            Minh bạch quy trình phân tích AI{date ? ` · ${displayDate(date)}` : ""}
          </span>
          <span className={`rounded-[4px] px-1.5 py-0.5 text-[11px] font-medium ${badgeClass(gov.systemStatusTone)}`}>
            {gov.systemStatusLabel}
          </span>
          {gov.chainIntegrityValid !== null && (
            <span className="text-[11.5px] text-[var(--color-ink-2)]">
              Đối soát dữ liệu:{" "}
              <strong
                className={
                  gov.chainIntegrityValid ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                }
              >
                {gov.chainIntegrityValid ? "Toàn vẹn" : "Cảnh báo lệch băm"}
              </strong>
            </span>
          )}
          {gov.recordsVerified !== null && (
            <span className="font-mono text-[11.5px] text-[var(--color-muted)] tabular-nums">
              {fmtNumberVi(gov.recordsVerified)} bản ghi đã xác thực
            </span>
          )}
          {gov.chainHashShort && (
            <span className="font-mono text-[11px] text-[var(--color-muted)]">
              Mã kiểm chứng: {gov.chainHashShort}
            </span>
          )}
        </div>

        <span className="font-mono text-[11.5px] text-[var(--color-muted)] tabular-nums">
          Hiển thị {shownLogs.length}/{logs.length} bản ghi
        </span>
      </div>

      {/* Unified Filter Bar (Stage Tabs + Stage-Scoped Agent Select + Heartbeat Filter) */}
      <div className="px-5 border-b border-[var(--color-line)] flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Lọc theo chặng xử lý AI"
          className="flex items-center gap-4 h-11 overflow-x-auto no-scrollbar"
        >
          {WAR_ROOM_STAGES.map((st) => {
            const active = stageFilter === st.key
            const count =
              st.key === "all"
                ? baseLogs.length
                : baseLogs.filter((l) => (st.agents as readonly string[]).includes(l.agent)).length
            return (
              <button
                key={st.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setStageFilter(st.key)
                  setAgentFilter("all")
                  setVisibleLimit(30)
                }}
                className={`relative h-full inline-flex items-center gap-1 text-[12px] whitespace-nowrap transition-colors ${
                  active
                    ? "font-semibold text-[var(--color-ink)] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[var(--color-ink)]"
                    : "font-medium text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                }`}
              >
                <span>{st.label}</span>
                <span className="font-mono text-[10.5px] font-normal text-[var(--color-muted)] tabular-nums">
                  ({count})
                </span>
              </button>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 py-2">
          <select
            aria-label="Chọn bộ phận phân tích"
            value={agentFilter}
            onChange={(e) => {
              const next = e.target.value
              setAgentFilter(next)
              if (next === "position_monitoring") setHideHeartbeats(false)
              setVisibleLimit(30)
            }}
            className="h-7.5 rounded-[6px] border border-[var(--color-line)] bg-[var(--color-surface)] px-2.5 text-[11.5px] text-[var(--color-ink)] focus:border-[var(--color-ink)] focus:outline-none"
          >
            <option value="all">Tất cả bước phân tích</option>
            {stageAgents.map((code) => {
              const c = stageFilteredLogs.filter((l) => l.agent === code).length
              return (
                <option key={code} value={code}>
                  {WAR_ROOM_AGENTS[code] || code} ({c})
                </option>
              )
            })}
          </select>

          <select
            aria-label="Phạm vi nhật ký"
            value={scopeFilter}
            onChange={(e) => {
              setScopeFilter(e.target.value as "all" | "symbol" | "system")
              setVisibleLimit(30)
            }}
            className="h-7.5 rounded-[6px] border border-[var(--color-line)] bg-[var(--color-surface)] px-2.5 text-[11.5px] text-[var(--color-ink)] focus:border-[var(--color-ink)] focus:outline-none"
          >
            <option value="all">Toàn bộ phạm vi</option>
            {activeTicker && <option value="symbol">Riêng mã {activeTicker}</option>}
            <option value="system">Chỉ bản ghi toàn thị trường</option>
          </select>

          <button
            type="button"
            onClick={() => setSortOrder((s) => (s === "pipeline" ? "newest" : "pipeline"))}
            className="h-7.5 rounded-[6px] border border-[var(--color-line)] bg-[var(--color-surface)] px-2.5 text-[11.5px] font-medium text-[var(--color-ink-2)] hover:border-[var(--color-ink)] hover:text-[var(--color-ink)] transition-colors whitespace-nowrap"
          >
            {sortOrder === "pipeline" ? "Thứ tự: Bước 01 → 12" : "Thứ tự: Mới nhất trước"}
          </button>

          {heartbeatCount > 0 && (
            <button
              type="button"
              aria-pressed={hideHeartbeats}
              onClick={() => {
                setHideHeartbeats((v) => !v)
                setVisibleLimit(30)
              }}
              className={`h-7.5 rounded-[6px] border px-2.5 text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                hideHeartbeats
                  ? "border-[var(--color-ink)] bg-[var(--color-soft)] text-[var(--color-ink)]"
                  : "border-[var(--color-line)] text-[var(--color-muted)] hover:text-[var(--color-ink)]"
              }`}
            >
              {hideHeartbeats
                ? `Đang ẩn ${heartbeatCount} nhịp theo dõi định kỳ`
                : `Ẩn nhịp theo dõi định kỳ (${heartbeatCount})`}
            </button>
          )}

          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setStageFilter("all")
                setAgentFilter("all")
                setScopeFilter("all")
                setVisibleLimit(30)
              }}
              className="text-[11.5px] font-medium text-[var(--color-mineral)] hover:underline whitespace-nowrap"
            >
              Xóa lọc
            </button>
          )}
        </div>
      </div>

      {/* Audit Ledger Rows */}
      {shownLogs.length > 0 ? (
        <div className="divide-y divide-[var(--color-line)]/70">
          {shownLogs.slice(0, visibleLimit).map((log, idx) => (
            <AuditRow
              key={`${log.agent}-${String(log.entry.id ?? idx)}-${date}`}
              agent={log.agent}
              entry={log.entry}
              index={idx}
            />
          ))}
          {shownLogs.length > visibleLimit && (
            <div className="px-5 py-3 text-center">
              <button
                type="button"
                onClick={() => setVisibleLimit((n) => n + 30)}
                className="h-8 rounded-[6px] border border-[var(--color-line)] px-4 text-[12px] font-medium text-[var(--color-ink-2)] hover:border-[var(--color-ink)] hover:text-[var(--color-ink)] transition-colors"
              >
                Xem thêm {Math.min(30, shownLogs.length - visibleLimit)} bản ghi (còn{" "}
                {shownLogs.length - visibleLimit})
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="px-5 py-12 text-center text-[12.5px] text-[var(--color-muted)]">
          Không có bản ghi nhật ký nào khớp bộ lọc hiện tại.
        </div>
      )}
    </div>
  )
}
