"use client"

import { useCallback, useState } from "react"
import {
  Activity,
  FileSearch,
  Gavel,
  Layers,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  Sliders,
  X,
} from "lucide-react"
import {
  adminApi,
  type AdminSessionInfo,
  type QuantSnapshotResponse,
  type UniverseStockItem,
} from "@/lib/api/admin"
import { DivergingFactorIcChart } from "./AdminCharts"
import {
  CobaltButton,
  CobaltPanel,
  CobaltSelect,
  HashCopyBadge,
  HoldToConfirmButton,
  PanelDataBoundary,
  StatusBadge,
} from "./AdminPrimitives"
import type { StepUpTriggerPayload } from "./UserManagementModule"

function fmtVndCompact(val: number): string {
  const abs = Math.abs(val)
  if (abs >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(2)} tỷ ₫`
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(1)} tr ₫`
  return `${Math.round(val).toLocaleString("vi-VN")} ₫`
}

function fmtPrice(val: number | null | undefined): string {
  if (val === null || val === undefined) return "—"
  return `${Math.round(val).toLocaleString("vi-VN")} ₫`
}

const CP1252_EXT: Record<number, number> = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85,
  0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a,
  0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92,
  0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97,
  0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c,
  0x017e: 0x9e, 0x0178: 0x9f,
}

function cleanLegacyMojibakeDisplay(text: string): string {
  if (!/(?:Ã.|á»|Æ°|Ä‘|Ä\u0090)/.test(text)) return text
  try {
    const bytes = new Uint8Array(text.length)
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i)
      if (code <= 0xff) bytes[i] = code
      else if (CP1252_EXT[code] !== undefined) bytes[i] = CP1252_EXT[code]
      else return text
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    return text
  }
}

function fmtDateShort(iso: string | null | undefined): string {
  if (!iso) return "Chưa chạy"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  })
}

const LAYER_LABELS: Record<string, { label: string; tone: "cobalt" | "good" | "warn" | "neutral" }> = {
  SURVEILLANCE: { label: "Tầng 1 · Giám sát & Lọc Gian lận", tone: "neutral" },
  ALPHA_RESEARCH: { label: "Tầng 2 · Phân tích & Phản biện CTS", tone: "cobalt" },
  CIO_ALLOCATION: { label: "Tầng 3 · Trọng tài CIO & Kelly/Risk", tone: "good" },
  EXECUTION_GOV: { label: "Tầng 4 · Khớp lệnh, Cắt lỗ & Hiến pháp", tone: "warn" },
}

export function Quant12AgentsModule({
  session,
  quant,
  loading,
  error,
  onReload,
  onRequestStepUp,
  onNotify,
}: {
  session: AdminSessionInfo
  quant: QuantSnapshotResponse | null
  loading: boolean
  error: string | null
  onReload: () => Promise<void> | void
  onRequestStepUp: (cfg: StepUpTriggerPayload) => void
  onNotify: (msg: string) => void
}) {
  const [subTab, setSubTab] = useState<
    "agents" | "theses" | "constitution" | "universe" | "forensics"
  >("agents")

  // Pipeline trigger controls
  const [targetDate, setTargetDate] = useState("")
  const [forceRun, setForceRun] = useState(false)

  // Agent Execution Trace Drawer
  const [traceAgentKey, setTraceAgentKey] = useState<string | null>(null)
  const [traceTicker, setTraceTicker] = useState("")
  const [traceData, setTraceData] = useState<{
    agent: { key: string; code: string; name: string; table: string; mission: string }
    items: Array<Record<string, unknown>>
  } | null>(null)
  const [traceLoading, setTraceLoading] = useState(false)

  // Theses & Verdicts filters
  const [thesisSearch, setThesisSearch] = useState("")
  const [verdictFilter, setVerdictFilter] = useState("ALL")
  const [expandedThesisId, setExpandedThesisId] = useState<string | null>(null)

  // Constitution & Risk Limits editing
  const [editingRule, setEditingRule] = useState<{
    ruleId: string
    ruleName: string
    isActive: boolean
    paramsJson: string
  } | null>(null)
  const [expandedApprovalId, setExpandedApprovalId] = useState<string | null>(null)
  const [limitSingle, setLimitSingle] = useState<string | null>(null)
  const [limitSector, setLimitSector] = useState<string | null>(null)
  const [limitStop, setLimitStop] = useState<string | null>(null)
  const [limitReason, setLimitReason] = useState(
    "Hiệu chỉnh hạn mức rủi ro danh mục theo biến động thanh khoản HOSE.",
  )

  // Universe 411 Stocks state
  const [universeItems, setUniverseItems] = useState<UniverseStockItem[] | null>(null)
  const [universeLoading, setUniverseLoading] = useState(false)
  const [uniSearch, setUniSearch] = useState("")
  const [uniGroup, setUniGroup] = useState("ALL")
  const [uniStatus, setUniStatus] = useState("ALL")
  const [uniBeneish, setUniBeneish] = useState("ALL")

  // NAV Chart Table toggle
  const [navTableMode, setNavTableMode] = useState(false)

  const openAgentTrace = useCallback(
    async (agentKey: string, tickerFilter?: string) => {
      setTraceAgentKey(agentKey)
      setTraceLoading(true)
      try {
        const res = await adminApi.getAgentLogs(agentKey, 25, tickerFilter)
        setTraceData(res)
      } catch (e: unknown) {
        onNotify((e as { message?: string })?.message ?? "Không thể tải nhật ký thực thi Agent.")
      } finally {
        setTraceLoading(false)
      }
    },
    [onNotify],
  )

  const loadUniverse = useCallback(
    async (overrides?: {
      q?: string
      group?: string
      status?: string
      beneish?: string
    }) => {
      setUniverseLoading(true)
      try {
        const res = await adminApi.listUniverseStocks({
          search: (overrides?.q ?? uniSearch).trim() || undefined,
          universeGroup: overrides?.group ?? uniGroup,
          tradingStatus: overrides?.status ?? uniStatus,
          beneishStatus: overrides?.beneish ?? uniBeneish,
          limit: 80,
        })
        setUniverseItems(res.items)
      } catch (e: unknown) {
        onNotify((e as { message?: string })?.message ?? "Không thể tải danh sách cổ phiếu HOSE.")
      } finally {
        setUniverseLoading(false)
      }
    },
    [onNotify, uniBeneish, uniGroup, uniSearch, uniStatus],
  )

  const canTrigger = session.permissions.includes("quant:trigger")
  const canPropose = session.permissions.includes("quant:propose_rule")
  const canApprove = session.permissions.includes("quant:approve_rule")
  const isSuperAdmin = session.role === "SUPER_ADMIN"

  const deep = quant?.deep
  const primaryFund =
    deep?.fundAccounts.find((f) => f.isPrimaryMultiAgent) ??
    deep?.fundAccounts[0] ??
    (quant?.fundAccount
      ? {
          ...quant.fundAccount,
          isPrimaryMultiAgent: true,
          drawdownPct:
            quant.fundAccount.peakNav > 0
              ? Number(
                  (
                    ((quant.fundAccount.totalNav - quant.fundAccount.peakNav) /
                      quant.fundAccount.peakNav) *
                    100
                  ).toFixed(2),
                )
              : 0,
        }
      : null)

  const activeRuleCount = quant?.governanceRules.filter((g) => g.isActive).length ?? 0
  const totalAgentRuns = deep?.agents.reduce((s, a) => s + a.totalRuns, 0) ?? 0

  const baseLimit = quant?.riskLimits[0] ?? {
    limitType: "HOSE_EQUITY",
    maxSingleStockPct: 15,
    maxSectorPct: 35,
    hardStopLossPct: 2,
  }
  const effSingle = limitSingle ?? String(baseLimit.maxSingleStockPct)
  const effSector = limitSector ?? String(baseLimit.maxSectorPct)
  const effStop = limitStop ?? String(baseLimit.hardStopLossPct)

  const filteredTheses = (deep?.theses ?? []).filter((t) => {
    if (thesisSearch.trim() && !t.ticker.includes(thesisSearch.trim().toUpperCase())) return false
    if (verdictFilter !== "ALL") {
      const v = t.counterVerdict?.verdict ?? "PENDING"
      if (v !== verdictFilter) return false
    }
    return true
  })

  return (
    <PanelDataBoundary loading={loading && !quant} error={error} onRetry={onReload}>
      {quant && (
        <div className="space-y-4">
          {/* Top Sovereign Fund & 12-Agent Vital Strip (Zero Nested Card-in-Card) */}
          <CobaltPanel className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 divide-y lg:divide-y-0 md:divide-x divide-[#E2E8F0]">
            <div className="p-3.5">
              <div className="text-[11.5px] font-medium text-[#475569]">NAV Quỹ 12 Agents</div>
              <div className="mt-1 text-[19px] font-bold font-mono tabular-nums text-[#0F172A]">
                {primaryFund ? fmtVndCompact(primaryFund.totalNav) : "—"}
              </div>
              <div className="text-[11px] font-mono text-[#64748B]">
                Peak: {primaryFund ? fmtVndCompact(primaryFund.peakNav) : "—"} (
                {primaryFund?.drawdownPct ?? 0}%)
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-[11.5px] font-medium text-[#475569]">Tiền mặt & ES 97.5%</div>
              <div className="mt-1 text-[19px] font-bold font-mono tabular-nums text-[#1E56D9]">
                {primaryFund ? fmtVndCompact(primaryFund.cashBalance) : "—"}
              </div>
              <div className="text-[11px] font-mono text-[#64748B]">
                ES97.5: {quant.latestRisk?.es975 ?? "—"}% · GARCH Cash:{" "}
                {quant.latestRisk?.garchCashTarget ?? "—"}%
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-[11.5px] font-medium text-[#475569]">Chế độ Vĩ mô HMM</div>
              <div className="mt-1">
                <StatusBadge tone="cobalt">
                  {deep?.latestRegime?.currentRegime ?? "NORMAL"}
                </StatusBadge>
              </div>
              <div className="mt-1 text-[11px] font-mono text-[#64748B]">
                VIX VN: {deep?.latestRegime?.vixVnAnalog ?? "—"} · &gt;MA50:{" "}
                {deep?.latestRegime?.breadthAboveMa50Pct ?? "—"}%
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-[11.5px] font-medium text-[#475569]">Tổng Lượt Chạy 12 Agents</div>
              <div className="mt-1 text-[19px] font-bold font-mono tabular-nums text-[#0F172A]">
                {totalAgentRuns.toLocaleString("vi-VN")}
              </div>
              <div className="text-[11px] text-[#64748B]">
                {(deep?.agentAuditBlocksCount ?? 0).toLocaleString("vi-VN")} khối băm audit_logs
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-[11.5px] font-medium text-[#475569]">Hiến pháp Rủi ro</div>
              <div className="mt-1 text-[19px] font-bold font-mono tabular-nums text-[#0E856F]">
                {activeRuleCount}/{quant.governanceRules.length}
              </div>
              <div className="text-[11px] text-[#64748B]">
                Điều luật đang bật · {quant.approvals.filter((a) => a.status === "PENDING").length}{" "}
                chờ duyệt 4-mắt
              </div>
            </div>

            <div className="p-3.5">
              <div className="text-[11.5px] font-medium text-[#475569]">Vũ trụ Cổ phiếu HOSE</div>
              <div className="mt-1 text-[19px] font-bold font-mono tabular-nums text-[#0F172A]">
                {deep?.universeSummary.total ?? 411} mã
              </div>
              <div className="text-[11px] font-mono text-[#64748B]">
                A:{deep?.universeSummary.group_a ?? 0} · B:{deep?.universeSummary.group_b ?? 0} · Khóa:{" "}
                {deep?.universeSummary.halted_or_restricted ?? 0}
              </div>
            </div>
          </CobaltPanel>

          {/* 5 Deep Sub-Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap rounded-[6px] bg-white border border-[#E2E8F0] p-1 gap-1">
              {(
                [
                  { id: "agents", label: "1. Ma trận 12 Agents & Điều phối" },
                  {
                    id: "theses",
                    label: `2. Luận điểm, Phản biện CTS & CIO (${deep?.theses.length ?? 0})`,
                  },
                  {
                    id: "constitution",
                    label: `3. Hiến pháp DIEU_1..6 & Kelly/RL (${quant.governanceRules.length})`,
                  },
                  {
                    id: "universe",
                    label: `4. Vũ trụ ${deep?.universeSummary.total ?? 411} Mã HOSE & Beneish`,
                  },
                  {
                    id: "forensics",
                    label: `5. Lệnh Kelly, Cắt lỗ & Vi phạm (${
                      (quant.violations.length ?? 0) + (quant.stopLosses?.length ?? 0)
                    })`,
                  },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setSubTab(t.id)
                    if (t.id === "universe" && universeItems === null) {
                      void loadUniverse()
                    }
                  }}
                  className={`h-8 px-3 rounded-[5px] text-[12px] font-medium transition-colors ${
                    subTab === t.id
                      ? "bg-[#1E56D9] text-white"
                      : "text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <CobaltButton variant="secondary" size="sm" onClick={() => void onReload()}>
              <RefreshCw className="w-3.5 h-3.5" />
              Đồng bộ Trạng thái
            </CobaltButton>
          </div>

          {/* SUB-TAB 1: ALL 12 AGENTS MATRIX + NAV TRAJECTORY + DAEMON DISPATCHER */}
          {subTab === "agents" && (
            <div className="space-y-4">
              {/* Daemon Orchestration Bar with Target Date & Force */}
              <CobaltPanel className="p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3">
                  <div>
                    <h3 className="text-[14.5px] font-semibold text-[#0F172A]">
                      Trung tâm Kích hoạt Chu trình Tự hành (ai-engine Daemons)
                    </h3>
                    <p className="text-[12px] text-[#64748B]">
                      Hỗ trợ chạy kiểm thử không ghi lệnh (Dry-Run giữ 1,4s) hoặc thực thi thật có chữ ký HMAC-SHA256 + chống phát lại jti
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[12px]">
                    <label className="inline-flex items-center gap-1.5 text-[#475569]">
                      Ngày phân tích:
                      <input
                        type="date"
                        value={targetDate}
                        onChange={(e) => setTargetDate(e.target.value)}
                        className="h-8 px-2 rounded-[5px] border border-[#CBD5E1] font-mono text-[12px]"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1.5 text-[#475569] px-2 h-8 rounded-[5px] border border-[#E2E8F0] bg-[#F8FAFC]">
                      <input
                        type="checkbox"
                        checked={forceRun}
                        onChange={(e) => setForceRun(e.target.checked)}
                      />
                      Ghi đè khóa phiên (force)
                    </label>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 md:divide-x divide-[#E2E8F0]">
                  {(
                    [
                      {
                        id: "daily-pipeline",
                        title: "DailyInvestmentPipeline",
                        desc: "Chu trình 12 Agents quyết định đầu tư sáng HOSE",
                      },
                      {
                        id: "daily-etl",
                        title: "DailyETLPipeline (14 bước)",
                        desc: "Đồng bộ OHLCV, Khối ngoại, GARCH & Factor Scores",
                      },
                      {
                        id: "eod-pipeline",
                        title: "EODLearningDaemon",
                        desc: "Đối soát T+2.5, tính IC Decay & học tăng cường RL",
                      },
                      {
                        id: "backfill",
                        title: "Historical Backfill Worker",
                        desc: "Bù khuyết dữ liệu lịch sử thị trường & chỉ báo",
                      },
                    ] as const
                  ).map((d, idx) => (
                    <div key={d.id} className={`py-2 ${idx > 0 ? "md:pl-3" : ""} pr-2 space-y-2`}>
                      <div>
                        <div className="font-mono font-semibold text-[12.5px] text-[#0F172A]">
                          {d.title}
                        </div>
                        <div className="text-[11.5px] text-[#64748B]">{d.desc}</div>
                      </div>
                      {canTrigger && (
                        <div className="flex items-center gap-1.5">
                          <HoldToConfirmButton
                            label="Giữ · Dry-Run"
                            doneLabel="Dry-Run OK"
                            onConfirm={async () => {
                              await adminApi.triggerQuantDryRun(d.id, targetDate || undefined)
                              onNotify(`Dry-run ${d.title} hoàn tất an toàn`)
                            }}
                          />
                          <CobaltButton
                            variant="cobalt"
                            size="sm"
                            onClick={() => {
                              const body = {
                                daemon: d.id,
                                ...(targetDate ? { targetDate } : {}),
                                ...(forceRun ? { force: true } : {}),
                              }
                              onRequestStepUp({
                                actionType: "QUANT_DAEMON_TRIGGER",
                                summary: `Kích hoạt chạy thật ${d.title}${targetDate ? ` (${targetDate})` : ""}`,
                                payload: { ...body, dryRun: false },
                                execute: async (token) => {
                                  await adminApi.triggerQuantLive(body, token)
                                  onNotify(`Đã kích hoạt ${d.title} và ghi sổ cái SHA-256`)
                                  await Promise.resolve(onReload())
                                },
                              })
                            }}
                          >
                            <Play className="w-3 h-3" />
                            Chạy (Sudo)
                          </CobaltButton>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </CobaltPanel>

              {/* 12 Autonomous Agents Roster Grid */}
              <CobaltPanel className="p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-2.5">
                  <div>
                    <h3 className="text-[14.5px] font-semibold text-[#0F172A]">
                       Sơ đồ Tổ chức 12 Autonomous Quant Agents (Bấm vào từng Agent để soi Nhật ký & Toán học gốc)
                    </h3>
                    <p className="text-[12px] text-[#64748B]">
                      Đọc trực tiếp từ 12 bảng log_* trong PostgreSQL · Ranh giới Rule 06: 0 kết nối sang SAG (SAG_CLOSED)
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 border-t border-l border-[#E2E8F0]">
                  {(deep?.agents ?? []).map((ag) => {
                    const layerMeta = LAYER_LABELS[ag.layer] ?? {
                      label: ag.layer,
                      tone: "neutral" as const,
                    }
                    return (
                      <div
                        key={ag.key}
                        className="p-3.5 border-r border-b border-[#E2E8F0] flex flex-col justify-between gap-3 hover:bg-[#F8FAFC] transition-colors"
                      >
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono font-bold text-[12px] text-[#1E56D9]">
                              {ag.code}
                            </span>
                            <StatusBadge tone={layerMeta.tone}>{ag.layer}</StatusBadge>
                          </div>
                          <div className="font-semibold text-[13.5px] text-[#0F172A]">
                            {ag.name}
                          </div>
                          <p className="text-[12px] text-[#475569] leading-relaxed">{ag.mission}</p>
                        </div>

                        <div className="pt-2 border-t border-[#F1F5F9] flex items-center justify-between gap-2">
                          <div className="text-[11px] font-mono text-[#64748B]">
                            <div>
                              <b className="text-[#0F172A]">
                                {ag.totalRuns.toLocaleString("vi-VN")}
                              </b>{" "}
                              bản ghi ({ag.table})
                            </div>
                            <div>Gần nhất: {fmtDateShort(ag.latestAt)}</div>
                          </div>
                          <CobaltButton
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setTraceTicker("")
                              void openAgentTrace(ag.key)
                            }}
                          >
                            <FileSearch className="w-3.5 h-3.5 text-[#1E56D9]" />
                            Soi Trace
                          </CobaltButton>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </CobaltPanel>

              {/* Fund NAV History Chart + Multi-Account Table */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <CobaltPanel className="lg:col-span-7 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-[14px] font-semibold text-[#0F172A]">
                        Đường cong NAV & Tỷ trọng Tiền mặt Quỹ Multi-Agent (portfolio_nav_history)
                      </h3>
                      <p className="text-[12px] text-[#64748B]">
                        {deep?.navHistory.length ?? 0} phiên EOD được ghi nhận trong CSDL
                      </p>
                    </div>
                    <CobaltButton
                      variant="secondary"
                      size="sm"
                      onClick={() => setNavTableMode((m) => !m)}
                    >
                      {navTableMode ? "Xem biểu đồ" : "Bảng số liệu (WCAG)"}
                    </CobaltButton>
                  </div>

                  {!deep || deep.navHistory.length < 2 ? (
                    <div className="py-8 text-center text-[12.5px] text-[#64748B]">
                      Chưa đủ chuỗi lịch sử NAV để vẽ đồ thị.
                    </div>
                  ) : navTableMode ? (
                    <div className="max-h-[220px] overflow-y-auto border-t border-[#E2E8F0]">
                      <table className="w-full text-[12px] font-mono tabular-nums border-collapse">
                        <thead>
                          <tr className="border-b border-[#E2E8F0] text-left text-[#64748B]">
                            <th className="py-1.5 pr-3">Ngày</th>
                            <th className="py-1.5 px-3 text-right">Tổng NAV</th>
                            <th className="py-1.5 pl-3 text-right">Tiền mặt</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1F5F9]">
                          {[...deep.navHistory].reverse().map((r) => (
                            <tr key={r.date}>
                              <td className="py-1.5 pr-3">{r.date}</td>
                              <td className="py-1.5 px-3 text-right font-semibold">
                                {fmtVndCompact(r.totalNav)}
                              </td>
                              <td className="py-1.5 pl-3 text-right">
                                {fmtVndCompact(r.cashBalance)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <NavTrajectorySvg series={deep.navHistory} />
                  )}
                </CobaltPanel>

                <CobaltPanel className="lg:col-span-5 p-4 space-y-3">
                  <div>
                    <h3 className="text-[14px] font-semibold text-[#0F172A]">
                      Các Tài khoản Quỹ & Replay (portfolio_account: {deep?.fundAccounts.length ?? 0})
                    </h3>
                    <p className="text-[12px] text-[#64748B]">
                      Đối chiếu NAV, Đỉnh lịch sử và Tầng Drawdown
                    </p>
                  </div>
                  <div className="divide-y divide-[#F1F5F9] text-[12px] max-h-[240px] overflow-y-auto">
                    {(deep?.fundAccounts ?? []).map((acc) => (
                      <div key={acc.accountId} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <span className="font-mono font-semibold text-[#0F172A]">
                              {acc.accountId.slice(0, 12)}…
                            </span>
                            {acc.isPrimaryMultiAgent && (
                              <StatusBadge tone="cobalt">MAIN FUND</StatusBadge>
                            )}
                          </div>
                          <div className="font-mono text-[11px] text-[#64748B]">
                            Cash: {fmtVndCompact(acc.cashBalance)} · DD: {acc.drawdownPct}%
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-mono font-bold text-[#0F172A]">
                            {fmtVndCompact(acc.totalNav)}
                          </div>
                          <StatusBadge tone={acc.drawdownTier === "GREEN" ? "good" : "warn"}>
                            {acc.drawdownTier}
                          </StatusBadge>
                        </div>
                      </div>
                    ))}
                  </div>
                </CobaltPanel>
              </div>
            </div>
          )}

          {/* SUB-TAB 2: INVESTMENT THESES, ADVERSARIAL CTS VERDICTS & CIO DIRECTIVES */}
          {subTab === "theses" && (
            <div className="space-y-4">
              {/* CIO Strategic Directives */}
              {(deep?.cioDirectives.length ?? 0) > 0 && (
                <CobaltPanel className="p-4 space-y-2.5">
                  <div className="flex items-center gap-2">
                    <Gavel className="w-4 h-4 text-[#1E56D9]" />
                    <h3 className="text-[14px] font-semibold text-[#0F172A]">
                      Chỉ thị Chiến lược CIO Hiện hành (cio_strategic_directives)
                    </h3>
                  </div>
                  <div className="divide-y divide-[#E2E8F0] text-[12.5px]">
                    {deep!.cioDirectives.slice(0, 3).map((d) => (
                      <div key={d.directiveId} className="py-2.5 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <StatusBadge tone="cobalt">{d.macroRegime}</StatusBadge>
                            <StatusBadge tone="good">
                              Khẩu vị: {d.riskAppetite} · Tiền mặt mục tiêu: {d.strategicCashTargetPct}%
                            </StatusBadge>
                            <span className="font-mono text-[11.5px] text-[#64748B]">
                              Hiệu lực: {d.effectiveFrom} ({d.policyVersion})
                            </span>
                          </div>
                          {d.decisionHash && <HashCopyBadge hash={d.decisionHash} />}
                        </div>
                        <p className="text-[#334155]">
                          {cleanLegacyMojibakeDisplay(d.rationale)}
                        </p>
                      </div>
                    ))}
                  </div>
                </CobaltPanel>
              )}

              {/* Theses & Counter-Thesis Verdicts Inspector */}
              <CobaltPanel className="p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E2E8F0]">
                  <div>
                    <h3 className="text-[14.5px] font-semibold text-[#0F172A]">
                      Luận điểm Đầu tư (Agent 04) & Phán quyết Phản biện Đối kháng CTS (Agent 05)
                    </h3>
                    <p className="text-[12px] text-[#64748B]">
                      Bấm vào từng luận điểm để mở toàn văn Lập luận Phản biện, Lỗ hổng (Blindspot Holes), Điều kiện Vô hiệu & Ràng buộc Giải ngân
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={thesisSearch}
                      onChange={(e) => setThesisSearch(e.target.value)}
                      placeholder="Tìm mã CK (HPG, SSI…)"
                      className="h-8 w-40 px-2.5 rounded-[5px] border border-[#CBD5E1] text-[12px] font-mono uppercase"
                    />
                    <CobaltSelect
                      ariaLabel="Lọc phán quyết phản biện"
                      size="sm"
                      minMenuWidth={220}
                      value={verdictFilter}
                      onChange={(nextV) => setVerdictFilter(nextV)}
                      options={[
                        { value: "ALL", label: "Mọi phán quyết CTS", tone: "cobalt" },
                        { value: "APPROVED", label: "APPROVED (Thông qua)", tone: "good" },
                        { value: "CONDITIONAL", label: "CONDITIONAL (Có điều kiện)", tone: "warn" },
                        { value: "REJECTED", label: "REJECTED (Bác bỏ)", tone: "crit" },
                        { value: "PENDING", label: "Chờ phản biện", tone: "neutral" },
                      ]}
                      className="min-w-[195px]"
                    />
                  </div>
                </div>

                <div className="divide-y divide-[#E2E8F0]">
                  {filteredTheses.length === 0 ? (
                    <div className="py-8 text-center text-[12.5px] text-[#64748B]">
                      Không có luận điểm nào khớp bộ lọc.
                    </div>
                  ) : (
                    filteredTheses.map((t) => {
                      const isOpen = expandedThesisId === t.thesisId
                      const upsidePct =
                        t.entryPrice && t.targetPrice && t.entryPrice > 0
                          ? (((t.targetPrice - t.entryPrice) / t.entryPrice) * 100).toFixed(1)
                          : null
                      const cv = t.counterVerdict

                      return (
                        <div key={t.thesisId}>
                          <div
                            onClick={() => setExpandedThesisId(isOpen ? null : t.thesisId)}
                            className="py-3 flex flex-wrap items-center justify-between gap-3 cursor-pointer hover:bg-[#F8FAFC] px-2 -mx-2 rounded-[4px]"
                          >
                            <div className="space-y-1 max-w-3xl">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono font-bold text-[14px] text-[#0F172A]">
                                  {t.ticker}
                                </span>
                                {t.catalystType && (
                                  <StatusBadge tone="cobalt">{t.catalystType}</StatusBadge>
                                )}
                                {cv ? (
                                  <StatusBadge
                                    tone={
                                      cv.verdict === "APPROVED"
                                        ? "good"
                                        : cv.verdict === "CONDITIONAL"
                                          ? "warn"
                                          : "crit"
                                    }
                                  >
                                    CTS {cv.ctsScore} · {cv.verdict}
                                  </StatusBadge>
                                ) : (
                                  <StatusBadge tone="neutral">{t.status}</StatusBadge>
                                )}
                                <span className="text-[11.5px] font-mono text-[#64748B]">
                                  {fmtDateShort(t.createdAt)} · Kỳ hạn {t.timelineMonths ?? 3}T
                                </span>
                              </div>
                              <p className="text-[12.5px] text-[#334155] line-clamp-2">
                                {t.catalystDescription || "Luận điểm định lượng đa nhân tố."}
                              </p>
                            </div>

                            <div className="text-right font-mono tabular-nums text-[12px]">
                              <div>
                                Mua: <b>{fmtPrice(t.entryPrice)}</b> → Đích:{" "}
                                <b className="text-[#0E856F]">{fmtPrice(t.targetPrice)}</b>
                              </div>
                              {upsidePct && (
                                <div className="text-[11px] text-[#1E56D9] font-semibold">
                                  Kỳ vọng: +{upsidePct}%
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Flush 0fr -> 1fr Deep Thesis & Counter-Thesis Unfold */}
                          <div
                            data-open={isOpen ? "true" : "false"}
                            className="admin-inline-expand"
                          >
                            <div className="overflow-hidden min-h-0">
                              <div className="p-3.5 bg-[#F8FAFC] border-t border-[#E2E8F0] space-y-3 text-[12px]">
                                {cv?.rationale && (
                                  <div>
                                    <div className="font-semibold text-[#0F172A] mb-1">
                                      Lập luận Phản biện Đối kháng (Agent 05 Devil’s Advocate):
                                    </div>
                                    <p className="text-[#334155] leading-relaxed">{cv.rationale}</p>
                                  </div>
                                )}

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                  <div>
                                    <div className="font-semibold text-[#BE123C] mb-1">
                                      Điều kiện Vô hiệu Luận điểm (Invalidation Triggers):
                                    </div>
                                    <pre className="p-2 rounded bg-white border border-[#E2E8F0] font-mono text-[11px] whitespace-pre-wrap">
                                      {JSON.stringify(t.invalidationConditions, null, 2)}
                                    </pre>
                                  </div>
                                  <div>
                                    <div className="font-semibold text-[#1E56D9] mb-1">
                                      Lỗ hổng & Ràng buộc Giải ngân (Execution Constraints):
                                    </div>
                                    <pre className="p-2 rounded bg-white border border-[#E2E8F0] font-mono text-[11px] whitespace-pre-wrap">
                                      {JSON.stringify(
                                        {
                                          holes: cv?.holes ?? [],
                                          constraints: cv?.executionConstraints ?? {},
                                        },
                                        null,
                                        2,
                                      )}
                                    </pre>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>
              </CobaltPanel>
            </div>
          )}

          {/* SUB-TAB 3: CONSTITUTION (9 GOVERNANCE RULES), RISK LIMITS, 4-EYES & KELLY/RL */}
          {subTab === "constitution" && (
            <div className="space-y-4">
              {/* 9 Sovereign Governance Rules Table */}
              <CobaltPanel className="p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-2.5">
                  <div>
                    <h3 className="text-[14.5px] font-semibold text-[#0F172A]">
                      Hiến pháp 9 Điều Luật Quản trị Hệ thống (governance_rules)
                    </h3>
                    <p className="text-[12px] text-[#64748B]">
                      SUPER_ADMIN có thể bật/tắt hoặc hiệu chỉnh tham số JSON trực tiếp qua Step-Up Sudo; QUANT_OPS gửi đề xuất 4-Mắt
                    </p>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-[12.5px] border-collapse">
                    <thead>
                      <tr className="border-b border-[#E2E8F0] text-left text-[11px] font-semibold text-[#64748B] uppercase">
                        <th className="py-2 pr-3">Mã Điều Luật</th>
                        <th className="py-2 px-3">Tên Quy tắc & Phạm vi</th>
                        <th className="py-2 px-3">Trạng thái</th>
                        <th className="py-2 px-3">Tham số Hiệu lực (parameters)</th>
                        <th className="py-2 pl-3 text-right">Điều khiển</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9]">
                      {quant.governanceRules.map((rule) => (
                        <tr key={rule.ruleId} className="hover:bg-[#F8FAFC]">
                          <td className="py-2.5 pr-3 font-mono font-bold text-[#1E56D9]">
                            {rule.ruleId}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-[#0F172A]">{rule.ruleName}</div>
                            <StatusBadge tone="neutral">{rule.ruleCategory}</StatusBadge>
                          </td>
                          <td className="py-2.5 px-3">
                            <StatusBadge tone={rule.isActive ? "good" : "crit"}>
                              {rule.isActive ? "ACTIVE" : "DISABLED"}
                            </StatusBadge>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11.5px] text-[#334155] max-w-md truncate">
                            {JSON.stringify(rule.parameters)}
                          </td>
                          <td className="py-2.5 pl-3 text-right whitespace-nowrap space-x-1.5">
                            {(canApprove || canPropose) && (
                              <CobaltButton
                                variant="secondary"
                                size="sm"
                                onClick={() =>
                                  setEditingRule({
                                    ruleId: rule.ruleId,
                                    ruleName: rule.ruleName,
                                    isActive: rule.isActive,
                                    paramsJson: JSON.stringify(rule.parameters ?? {}, null, 2),
                                  })
                                }
                              >
                                <Sliders className="w-3.5 h-3.5" />
                                Cấu hình
                              </CobaltButton>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </CobaltPanel>

              {/* Risk Limits (HOSE_EQUITY) + 4-Eyes Queue */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <CobaltPanel className="lg:col-span-5 p-4 space-y-3">
                  <div>
                    <h3 className="text-[14px] font-semibold text-[#0F172A]">
                      Trần Rủi ro Danh mục (risk_limits: {baseLimit.limitType})
                    </h3>
                    <p className="text-[12px] text-[#64748B]">
                      Kiểm soát tỷ trọng tối đa mỗi cổ phiếu, mỗi ngành và ngưỡng cắt lỗ cứng NAV
                    </p>
                  </div>

                  <div className="grid grid-cols-3 gap-2.5 text-[12px]">
                    <label className="block font-medium text-[#334155]">
                      Đơn mã (%)
                      <input
                        type="number"
                        step="0.5"
                        min="1"
                        max="50"
                        value={effSingle}
                        onChange={(e) => setLimitSingle(e.target.value)}
                        className="mt-1 w-full h-8.5 px-2 rounded-[5px] border border-[#CBD5E1] font-mono"
                      />
                    </label>
                    <label className="block font-medium text-[#334155]">
                      Đơn ngành (%)
                      <input
                        type="number"
                        step="1"
                        min="5"
                        max="100"
                        value={effSector}
                        onChange={(e) => setLimitSector(e.target.value)}
                        className="mt-1 w-full h-8.5 px-2 rounded-[5px] border border-[#CBD5E1] font-mono"
                      />
                    </label>
                    <label className="block font-medium text-[#334155]">
                      Hard Stop (%)
                      <input
                        type="number"
                        step="0.25"
                        min="0.5"
                        max="15"
                        value={effStop}
                        onChange={(e) => setLimitStop(e.target.value)}
                        className="mt-1 w-full h-8.5 px-2 rounded-[5px] border border-[#CBD5E1] font-mono"
                      />
                    </label>
                  </div>

                  <input
                    type="text"
                    value={limitReason}
                    onChange={(e) => setLimitReason(e.target.value)}
                    placeholder="Lý do hiệu chỉnh trần rủi ro…"
                    className="w-full h-8 px-2.5 rounded-[5px] border border-[#CBD5E1] text-[12px]"
                  />

                  <div className="flex flex-wrap gap-2">
                    {isSuperAdmin && (
                      <CobaltButton
                        variant="cobalt"
                        size="sm"
                        onClick={() => {
                          const body = {
                            maxSingleStockPct: Number(effSingle),
                            maxSectorPct: Number(effSector),
                            hardStopLossPct: Number(effStop),
                            reason: limitReason.trim(),
                          }
                          onRequestStepUp({
                            actionType: "QUANT_DIRECT_RISK_LIMIT",
                            summary: `Áp dụng trực tiếp Trần Rủi ro ${baseLimit.limitType}`,
                            payload: { limitType: baseLimit.limitType, ...body },
                            execute: async (token) => {
                              await adminApi.updateRiskLimitDirect(baseLimit.limitType, body, token)
                              onNotify("Đã cập nhật trực tiếp Trần rủi ro và ghi sổ cái SHA-256")
                              await Promise.resolve(onReload())
                            },
                          })
                        }}
                      >
                        Áp dụng trực tiếp (Sudo)
                      </CobaltButton>
                    )}
                    {canPropose && (
                      <CobaltButton
                        variant="secondary"
                        size="sm"
                        onClick={async () => {
                          await adminApi.proposeApproval({
                            actionType: "RISK_LIMIT_UPDATE",
                            targetResource: baseLimit.limitType,
                            reason: limitReason.trim(),
                            payloadAfter: {
                              maxSingleStockPct: Number(effSingle),
                              maxSectorPct: Number(effSector),
                              hardStopLossPct: Number(effStop),
                            },
                          })
                          onNotify("Đã gửi Đề xuất 4-Mắt (chờ Quản trị viên thứ 2 đồng ký)")
                          await Promise.resolve(onReload())
                        }}
                      >
                        Gửi đề xuất 4-Mắt (Maker)
                      </CobaltButton>
                    )}
                  </div>
                </CobaltPanel>

                {/* 4-Eyes Queue */}
                <CobaltPanel className="lg:col-span-7 p-4 space-y-3">
                  <div>
                    <h3 className="text-[14px] font-semibold text-[#0F172A]">
                      Hàng đợi Phê duyệt 4-Mắt Maker-Checker ({quant.approvals.length})
                    </h3>
                    <p className="text-[12px] text-[#64748B]">
                      Ràng buộc SQL maker_id &lt;&gt; checker_id · Bấm dòng để mở phẳng JSON Diff
                    </p>
                  </div>

                  <div className="divide-y divide-[#E2E8F0] max-h-[230px] overflow-y-auto">
                    {quant.approvals.length === 0 ? (
                      <div className="py-8 text-center text-[12.5px] text-[#64748B]">
                        0 đề xuất 4-mắt đang chờ duyệt.
                      </div>
                    ) : (
                      quant.approvals.map((app) => {
                        const isOpen = expandedApprovalId === app.id
                        const canCheck =
                          app.status === "PENDING" && app.makerId !== session.userId && canApprove
                        return (
                          <div key={app.id}>
                            <div
                              onClick={() => setExpandedApprovalId(isOpen ? null : app.id)}
                              className="py-2.5 flex flex-wrap items-center justify-between gap-2 cursor-pointer hover:bg-[#F8FAFC] text-[12px]"
                            >
                              <div className="flex items-center gap-2">
                                <StatusBadge
                                  tone={
                                    app.status === "APPROVED_EXECUTED"
                                      ? "good"
                                      : app.status === "PENDING"
                                        ? "warn"
                                        : "crit"
                                  }
                                >
                                  {app.status}
                                </StatusBadge>
                                <span className="font-mono font-semibold">{app.actionType}</span>
                                <span>→ {app.targetResource}</span>
                                <span className="text-[#64748B]">({app.makerEmailMask})</span>
                              </div>
                              <div
                                className="flex items-center gap-1.5"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {canCheck && (
                                  <CobaltButton
                                    variant="cobalt"
                                    size="sm"
                                    onClick={() => {
                                      const body = {
                                        decision: "APPROVE" as const,
                                        checkerReason: "Đã thẩm định chéo thông số hợp lệ.",
                                      }
                                      onRequestStepUp({
                                        actionType: "FOUR_EYES_RESOLVE",
                                        summary: `Đồng ký thực thi ${app.actionType}`,
                                        payload: { id: app.id, ...body },
                                        execute: async (token) => {
                                          await adminApi.resolveApproval(app.id, body, token)
                                          onNotify("Đã đồng ký 4-Mắt & thực thi nguyên tử")
                                          await Promise.resolve(onReload())
                                        },
                                      })
                                    }}
                                  >
                                    Đồng ký
                                  </CobaltButton>
                                )}
                                <HashCopyBadge hash={app.payloadSha256} />
                              </div>
                            </div>
                            <div
                              data-open={isOpen ? "true" : "false"}
                              className="admin-inline-expand"
                            >
                              <div className="overflow-hidden min-h-0">
                                <div className="p-2.5 bg-[#F8FAFC] border-t border-[#E2E8F0] font-mono text-[11px] space-y-1">
                                  <div className="text-[#BE123C]">
                                    − Before: {JSON.stringify(app.payloadBefore)}
                                  </div>
                                  <div className="text-[#0E856F]">
                                    + After : {JSON.stringify(app.payloadAfter)}
                                  </div>
                                  <div className="font-sans text-[#475569]">
                                    Lý do: {app.reason}
                                  </div>
                                </div>
                              </div>
                            </div>
                          </div>
                        )
                      })
                    )}
                  </div>
                </CobaltPanel>
              </div>

              {/* Factor IC + Kelly Matrix + RL Weights */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <CobaltPanel className="lg:col-span-5 p-4 space-y-3">
                  <h3 className="text-[14px] font-semibold text-[#0F172A]">
                    Hệ số Thông tin Nhân tố (Rolling 20d IC)
                  </h3>
                  {quant.factorIc.length > 0 ? (
                    <DivergingFactorIcChart items={quant.factorIc} />
                  ) : (
                    <div className="py-6 text-center text-[12px] text-[#64748B]">
                      Chưa có dữ liệu IC.
                    </div>
                  )}
                </CobaltPanel>

                <CobaltPanel className="lg:col-span-7 p-4 space-y-3">
                  <h3 className="text-[14px] font-semibold text-[#0F172A]">
                    Trọng số Học tăng cường RL (rl_factor_weights) & Ma trận Quarter-Kelly (kelly_win_rate_matrix)
                  </h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[11.5px] font-mono tabular-nums border-collapse">
                      <thead>
                        <tr className="border-b border-[#E2E8F0] text-left text-[#64748B]">
                          <th className="py-1.5 pr-2">Regime</th>
                          <th className="py-1.5 px-2">F1 Val</th>
                          <th className="py-1.5 px-2">F2 Qual</th>
                          <th className="py-1.5 px-2">F3 Mom</th>
                          <th className="py-1.5 px-2">F4 Earn</th>
                          <th className="py-1.5 px-2">F5 Flow</th>
                          <th className="py-1.5 px-2">F6 Tech</th>
                          <th className="py-1.5 pl-2 text-right">Epoch</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9]">
                        {(deep?.rlWeights ?? []).map((r) => (
                          <tr key={r.regime}>
                            <td className="py-1.5 pr-2 font-bold text-[#0F172A]">{r.regime}</td>
                            <td className="py-1.5 px-2">{r.f1Value.toFixed(2)}</td>
                            <td className="py-1.5 px-2">{r.f2Quality.toFixed(2)}</td>
                            <td className="py-1.5 px-2">{r.f3Momentum.toFixed(2)}</td>
                            <td className="py-1.5 px-2">{r.f4Earnings.toFixed(2)}</td>
                            <td className="py-1.5 px-2">{r.f5Flow.toFixed(2)}</td>
                            <td className="py-1.5 px-2">{r.f6Technical.toFixed(2)}</td>
                            <td className="py-1.5 pl-2 text-right">#{r.learningEpoch}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {(deep?.kellyMatrix.length ?? 0) > 0 && (
                    <div className="pt-2 border-t border-[#E2E8F0] flex flex-wrap gap-3 text-[11.5px] font-mono">
                      {deep!.kellyMatrix.map((k) => (
                        <span
                          key={`${k.regime}-${k.convictionTier}`}
                          className="px-2 py-1 rounded bg-[#F8FAFC] border border-[#E2E8F0]"
                        >
                          <b>
                            {k.regime} · Tier {k.convictionTier}
                          </b>
                          : p={(k.winRateP * 100).toFixed(1)}% · b={k.payoffRatioB}x (n={k.sampleCount})
                        </span>
                      ))}
                    </div>
                  )}
                </CobaltPanel>
              </div>
            </div>
          )}

          {/* SUB-TAB 4: HOSE 411 STOCK UNIVERSE & BENEISH / TRADING STATUS KILL-SWITCH */}
          {subTab === "universe" && (
            <CobaltPanel refreshing={universeLoading} className="p-4 space-y-3.5">
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  void loadUniverse()
                }}
                className="grid grid-cols-1 md:grid-cols-12 gap-2.5 pb-3 border-b border-[#E2E8F0]"
              >
                <div className="md:col-span-4 relative">
                  <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={uniSearch}
                    onChange={(e) => setUniSearch(e.target.value)}
                    placeholder="Tìm mã CK, tên doanh nghiệp hoặc ngành…"
                    className="w-full h-8 pl-8 pr-3 rounded-[5px] border border-[#CBD5E1] text-[12.5px]"
                  />
                </div>

                <CobaltSelect
                  ariaLabel="Lọc nhóm Universe"
                  size="sm"
                  value={uniGroup}
                  onChange={(nextGrp) => {
                    setUniGroup(nextGrp)
                    void loadUniverse({ group: nextGrp })
                  }}
                  options={[
                    { value: "ALL", label: "Mọi nhóm (A/B/C)", tone: "cobalt" },
                    { value: "A", label: "Nhóm A (Bluechip lõi)", badge: "Grp A", tone: "cobalt" },
                    { value: "B", label: "Nhóm B (Tiêu chuẩn)", badge: "Grp B", tone: "good" },
                    { value: "C", label: "Nhóm C (Hạn chế)", badge: "Grp C", tone: "neutral" },
                  ]}
                  className="md:col-span-2"
                />

                <CobaltSelect
                  ariaLabel="Lọc trạng thái giao dịch"
                  size="sm"
                  value={uniStatus}
                  onChange={(nextSt) => {
                    setUniStatus(nextSt)
                    void loadUniverse({ status: nextSt })
                  }}
                  options={[
                    { value: "ALL", label: "Mọi trạng thái giao dịch", tone: "cobalt" },
                    { value: "NORMAL", label: "NORMAL (Cho phép Agents)", tone: "good" },
                    { value: "RESTRICTED", label: "RESTRICTED (Hạn chế mở mua)", tone: "warn" },
                    { value: "HALTED", label: "HALTED (Đình chỉ giao dịch)", tone: "crit" },
                    { value: "BLACKLISTED", label: "BLACKLISTED (Cấm vĩnh viễn)", tone: "crit" },
                  ]}
                  className="md:col-span-3"
                />

                <CobaltSelect
                  ariaLabel="Lọc cổng Beneish"
                  size="sm"
                  value={uniBeneish}
                  onChange={(nextBen) => {
                    setUniBeneish(nextBen)
                    void loadUniverse({ beneish: nextBen })
                  }}
                  options={[
                    { value: "ALL", label: "Mọi Beneish Gate", tone: "cobalt" },
                    { value: "PASS", label: "Beneish PASS", tone: "good" },
                    { value: "PENDING", label: "PENDING", tone: "neutral" },
                    { value: "WARNING", label: "WARNING / FAIL", tone: "crit" },
                  ]}
                  className="md:col-span-2"
                />

                <CobaltButton type="submit" variant="cobalt" size="sm" className="md:col-span-1">
                  Lọc
                </CobaltButton>
              </form>

              <div className="overflow-x-auto">
                <table className="w-full text-[12.5px] border-collapse">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-left text-[11px] font-semibold text-[#64748B] uppercase">
                      <th className="py-2 pr-3">Mã CK & Doanh nghiệp</th>
                      <th className="py-2 px-3">Ngành</th>
                      <th className="py-2 px-3 text-right">Giá TC</th>
                      <th className="py-2 px-3">Nhóm</th>
                      <th className="py-2 px-3">Beneish M-Score</th>
                      <th className="py-2 px-3">Kiểm toán</th>
                      <th className="py-2 px-3">Trạng thái Quỹ</th>
                      <th className="py-2 pl-3 text-right">Khóa / Chuyển Nhóm</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {(universeItems ?? []).map((st) => (
                      <tr key={st.symbol} className="hover:bg-[#F8FAFC]">
                        <td className="py-2 pr-3">
                          <div className="font-mono font-bold text-[#0F172A]">{st.symbol}</div>
                          <div className="text-[11.5px] text-[#64748B] truncate max-w-[220px]">
                            {st.name}
                          </div>
                        </td>
                        <td className="py-2 px-3 text-[12px] text-[#334155]">{st.sector}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {fmtPrice(st.refPrice)}
                        </td>
                        <td className="py-2 px-3">
                          <StatusBadge tone={st.universeGroup === "A" ? "cobalt" : "neutral"}>
                            Group {st.universeGroup}
                          </StatusBadge>
                        </td>
                        <td className="py-2 px-3 font-mono text-[11.5px]">
                          <StatusBadge
                            tone={
                              st.beneishStatus === "PASS"
                                ? "good"
                                : st.beneishStatus === "PENDING"
                                  ? "neutral"
                                  : "crit"
                            }
                          >
                            {st.beneishStatus}
                            {st.beneishScore !== null ? ` (${st.beneishScore.toFixed(2)})` : ""}
                          </StatusBadge>
                        </td>
                        <td className="py-2 px-3 font-mono text-[11.5px] text-[#475569]">
                          {st.auditOpinion}
                        </td>
                        <td className="py-2 px-3">
                          <StatusBadge
                            tone={
                              st.tradingStatus === "NORMAL"
                                ? "good"
                                : st.tradingStatus === "RESTRICTED"
                                  ? "warn"
                                  : "crit"
                            }
                          >
                            {st.tradingStatus}
                          </StatusBadge>
                        </td>
                        <td className="py-2 pl-3 text-right whitespace-nowrap">
                          {canApprove && (
                            <div className="inline-flex items-center gap-1">
                              <CobaltSelect
                                ariaLabel={`Đổi trạng thái ${st.symbol}`}
                                size="xs"
                                monoTrigger
                                minMenuWidth={185}
                                value={st.tradingStatus}
                                onChange={(nextVal) => {
                                  if (nextVal === st.tradingStatus) return
                                  const nextStatus = nextVal as
                                    | "NORMAL"
                                    | "RESTRICTED"
                                    | "HALTED"
                                    | "BLACKLISTED"
                                  const reason = `Chuyển trạng thái giao dịch mã ${st.symbol} sang ${nextStatus} trên cổng Universe.`
                                  onRequestStepUp({
                                    actionType: "QUANT_STOCK_UNIVERSE_OVERRIDE",
                                    summary: `Đặt trạng thái mã ${st.symbol} → ${nextStatus}`,
                                    payload: { symbol: st.symbol, tradingStatus: nextStatus, reason },
                                    execute: async (token) => {
                                      await adminApi.updateUniverseStock(
                                        st.symbol,
                                        { tradingStatus: nextStatus, reason },
                                        token,
                                      )
                                      onNotify(`Đã cập nhật ${st.symbol} → ${nextStatus}`)
                                      await loadUniverse()
                                    },
                                  })
                                }}
                                options={[
                                  { value: "NORMAL", label: "NORMAL", tone: "good" },
                                  { value: "RESTRICTED", label: "RESTRICTED", tone: "warn" },
                                  { value: "HALTED", label: "HALTED", tone: "crit" },
                                  { value: "BLACKLISTED", label: "BLACKLISTED", tone: "crit" },
                                ]}
                              />

                              <CobaltSelect
                                ariaLabel={`Đổi nhóm ${st.symbol}`}
                                size="xs"
                                monoTrigger
                                minMenuWidth={155}
                                value={st.universeGroup}
                                onChange={(nextVal) => {
                                  if (nextVal === st.universeGroup) return
                                  const nextGrp = nextVal as "A" | "B" | "C"
                                  const reason = `Chuyển nhóm Universe mã ${st.symbol} sang Group ${nextGrp}.`
                                  onRequestStepUp({
                                    actionType: "QUANT_STOCK_UNIVERSE_OVERRIDE",
                                    summary: `Chuyển mã ${st.symbol} sang Group ${nextGrp}`,
                                    payload: { symbol: st.symbol, universeGroup: nextGrp, reason },
                                    execute: async (token) => {
                                      await adminApi.updateUniverseStock(
                                        st.symbol,
                                        { universeGroup: nextGrp, reason },
                                        token,
                                      )
                                      onNotify(`Đã chuyển ${st.symbol} → Group ${nextGrp}`)
                                      await loadUniverse()
                                    },
                                  })
                                }}
                                options={[
                                  { value: "A", label: "Grp A", sublabel: "Bluechip lõi", tone: "cobalt" },
                                  { value: "B", label: "Grp B", sublabel: "Tiêu chuẩn", tone: "good" },
                                  { value: "C", label: "Grp C", sublabel: "Hạn chế", tone: "neutral" },
                                ]}
                              />
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CobaltPanel>
          )}

          {/* SUB-TAB 5: KELLY DECISIONS, CAMPAIGNS, STOP-LOSSES & RULE VIOLATIONS */}
          {subTab === "forensics" && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* Kelly Portfolio Decisions */}
                <CobaltPanel className="lg:col-span-7 p-4 space-y-2.5">
                  <div className="flex items-center gap-2">
                    <Layers className="w-4 h-4 text-[#1E56D9]" />
                    <h3 className="text-[14px] font-semibold text-[#0F172A]">
                      Quyết định Phân bổ Danh mục Quarter-Kelly (portfolio_decisions: {deep?.recentDecisions.length ?? 0})
                    </h3>
                  </div>
                  <div className="max-h-[280px] overflow-y-auto divide-y divide-[#F1F5F9] text-[12px]">
                    {(deep?.recentDecisions ?? []).map((d) => (
                      <div key={d.decisionId} className="py-2 space-y-1">
                        <div className="flex items-center justify-between gap-2 font-mono">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-[#0F172A]">{d.ticker}</span>
                            <StatusBadge tone={d.action === "BUY" ? "good" : "warn"}>
                              {d.action}
                            </StatusBadge>
                            <span>
                              {d.targetShares.toLocaleString("vi-VN")} CP ({d.allocatedWeightPct}% NAV)
                            </span>
                          </div>
                          <span className="text-[#64748B]">{d.date}</span>
                        </div>
                        <p className="text-[#475569] line-clamp-2">{d.rationale}</p>
                      </div>
                    ))}
                  </div>
                </CobaltPanel>

                {/* Violations & Stop Loss Events */}
                <CobaltPanel className="lg:col-span-5 p-4 space-y-3">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-[#BE123C]" />
                    <h3 className="text-[14px] font-semibold text-[#0F172A]">
                      Báo cáo Vi phạm Quy chế ({quant.violations.length}) & Sự kiện Cắt lỗ ({quant.stopLosses?.length ?? 0})
                    </h3>
                  </div>

                  <div className="max-h-[280px] overflow-y-auto divide-y divide-[#F1F5F9] text-[12px]">
                    {quant.violations.map((v) => (
                      <div key={v.reportId} className="py-2 space-y-1">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-1.5 font-mono">
                            <StatusBadge tone="crit">{v.violatedRule}</StatusBadge>
                            {v.ticker && <b>{v.ticker}</b>}
                          </div>
                          <span className="text-[11px] text-[#64748B]">{v.issuingAgent}</span>
                        </div>
                        <p className="text-[#334155]">{v.reason}</p>
                      </div>
                    ))}

                    {(quant.stopLosses ?? []).map((sl) => (
                      <div
                        key={sl.eventId}
                        className="py-2 flex items-center justify-between font-mono text-[11.5px]"
                      >
                        <span>
                          <b className="text-[#BE123C]">STOP-LOSS · {sl.ticker}</b> @{" "}
                          {fmtPrice(sl.triggeredPrice)}
                        </span>
                        <span className="text-[#64748B]">
                          {sl.lossPctNav}% NAV · {fmtDateShort(sl.triggeredAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                </CobaltPanel>
              </div>
            </div>
          )}
        </div>
      )}

      {/* EDIT GOVERNANCE RULE MODAL */}
      {editingRule && (
        <EditGovernanceRuleModal
          rule={editingRule}
          isSuperAdmin={isSuperAdmin}
          canPropose={canPropose}
          onClose={() => setEditingRule(null)}
          onRequestStepUp={onRequestStepUp}
          onSaved={async (msg) => {
            setEditingRule(null)
            onNotify(msg)
            await Promise.resolve(onReload())
          }}
        />
      )}

      {/* AGENT EXECUTION TRACE LOGS DRAWER */}
      {traceAgentKey && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Nhật ký thực thi chi tiết của Agent"
          className="fixed inset-0 z-40 flex justify-end bg-[#0F172A]/30 backdrop-blur-[2px]"
        >
          <div className="w-full max-w-3xl bg-white border-l border-[#CBD5E1] h-full flex flex-col shadow-2xl">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-[#1E56D9]" />
                  <h3 className="text-[15px] font-bold text-[#0F172A]">
                    {traceData ? `${traceData.agent.code} · ${traceData.agent.name}` : "Đang tải Trace…"}
                  </h3>
                </div>
                {traceData && (
                  <p className="text-[12px] text-[#64748B] font-mono">
                    Bảng nguồn PostgreSQL: {traceData.agent.table} ({traceData.items.length} bản ghi gần nhất)
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={traceTicker}
                  onChange={(e) => setTraceTicker(e.target.value)}
                  placeholder="Lọc mã CK…"
                  className="h-8 w-28 px-2 rounded-[5px] border border-[#CBD5E1] font-mono text-[12px] uppercase"
                />
                <CobaltButton
                  variant="secondary"
                  size="sm"
                  onClick={() => void openAgentTrace(traceAgentKey, traceTicker)}
                >
                  Lọc
                </CobaltButton>
                <CobaltButton
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setTraceAgentKey(null)
                    setTraceData(null)
                  }}
                >
                  <X className="w-4 h-4" />
                </CobaltButton>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-[#F5F7FB]">
              {traceLoading ? (
                <div className="py-12 text-center text-[13px] text-[#475569]">
                  Đang truy xuất nhật ký toán học & suy luận gốc của Agent…
                </div>
              ) : !traceData || traceData.items.length === 0 ? (
                <div className="py-12 text-center text-[13px] text-[#64748B]">
                  Không có bản ghi thực thi nào khớp điều kiện lọc.
                </div>
              ) : (
                traceData.items.map((row, idx) => (
                  <CobaltPanel key={String(row.id ?? idx)} className="p-3.5 space-y-2">
                    <div className="flex items-center justify-between text-[12px] font-mono border-b border-[#F1F5F9] pb-1.5">
                      <span className="font-bold text-[#1E56D9]">
                        Record #{String(row.id ?? idx + 1)}
                        {typeof row.ticker === "string" ? ` · ${row.ticker}` : ""}
                      </span>
                      <span className="text-[#64748B]">
                        {String(row.created_at ?? row.date ?? "")}
                      </span>
                    </div>
                    <pre className="font-mono text-[11px] text-[#334155] overflow-x-auto max-h-[240px] whitespace-pre-wrap">
                      {JSON.stringify(row, null, 2)}
                    </pre>
                  </CobaltPanel>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </PanelDataBoundary>
  )
}

// ── Clean SVG Trajectory Chart for Multi-Agent Fund NAV & Cash ───────────────

function NavTrajectorySvg({
  series,
}: {
  series: Array<{ date: string; totalNav: number; cashBalance: number }>
}) {
  const W = 640
  const H = 195
  const pad = { l: 58, r: 16, t: 14, b: 26 }
  const plotW = W - pad.l - pad.r
  const plotH = H - pad.t - pad.b

  const vals = series.flatMap((s) => [s.totalNav, s.cashBalance])
  const minV = Math.min(...vals) * 0.98
  const maxV = Math.max(...vals, minV + 1) * 1.01

  const xAt = (i: number) => pad.l + (i / Math.max(1, series.length - 1)) * plotW
  const yAt = (v: number) => pad.t + plotH - ((v - minV) / Math.max(1, maxV - minV)) * plotH

  const navPts = series.map((s, i) => `${xAt(i).toFixed(1)},${yAt(s.totalNav).toFixed(1)}`).join(" ")
  const cashPts = series
    .map((s, i) => `${xAt(i).toFixed(1)},${yAt(s.cashBalance).toFixed(1)}`)
    .join(" ")

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-4 text-[11.5px] text-[#475569]">
        <span className="inline-flex items-center gap-1.5">
          <i className="w-3 h-[3px] rounded-full bg-[#1E56D9] inline-block" />
          Tổng NAV Quỹ
        </span>
        <span className="inline-flex items-center gap-1.5">
          <i className="w-3 h-[3px] rounded-full bg-[#0E856F] inline-block" />
          Số dư Tiền mặt
        </span>
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Biểu đồ lịch sử NAV và Tiền mặt Quỹ 12 Agents"
        className="w-full h-auto block"
      >
        {[0, 0.5, 1].map((t) => {
          const val = minV + (maxV - minV) * t
          return (
            <g key={t}>
              <line
                x1={pad.l}
                x2={W - pad.r}
                y1={yAt(val)}
                y2={yAt(val)}
                stroke="#EDF1F7"
                strokeWidth="1"
              />
              <text
                x={pad.l - 6}
                y={yAt(val) + 3.5}
                textAnchor="end"
                fontSize="10"
                fill="#64748B"
                className="font-mono"
              >
                {(val / 1_000_000_000).toFixed(2)}B
              </text>
            </g>
          )
        })}
        <polygon
          points={`${xAt(0)},${yAt(minV)} ${navPts} ${xAt(series.length - 1)},${yAt(minV)}`}
          fill="#1E56D9"
          opacity="0.08"
        />
        <polyline
          points={cashPts}
          fill="none"
          stroke="#0E856F"
          strokeWidth="1.7"
          strokeLinejoin="round"
        />
        <polyline
          points={navPts}
          fill="none"
          stroke="#1E56D9"
          strokeWidth="2.2"
          strokeLinejoin="round"
        />
        <text x={pad.l} y={H - 6} fontSize="10" fill="#64748B" className="font-mono">
          {series[0]?.date}
        </text>
        <text
          x={W - pad.r}
          y={H - 6}
          textAnchor="end"
          fontSize="10"
          fill="#64748B"
          className="font-mono"
        >
          {series[series.length - 1]?.date}
        </text>
      </svg>
    </div>
  )
}

// ── Modal: Configure Governance Rule (Direct Sudo OR 4-Eyes Proposal) ────────

function EditGovernanceRuleModal({
  rule,
  isSuperAdmin,
  canPropose,
  onClose,
  onRequestStepUp,
  onSaved,
}: {
  rule: { ruleId: string; ruleName: string; isActive: boolean; paramsJson: string }
  isSuperAdmin: boolean
  canPropose: boolean
  onClose: () => void
  onRequestStepUp: (cfg: StepUpTriggerPayload) => void
  onSaved: (msg: string) => Promise<void>
}) {
  const [isActive, setIsActive] = useState(rule.isActive)
  const [paramsText, setParamsText] = useState(rule.paramsJson)
  const [reason, setReason] = useState(`Hiệu chỉnh tham số điều luật ${rule.ruleId} trên Control Plane.`)
  const [jsonErr, setJsonErr] = useState<string | null>(null)

  const parseJsonSafe = (): Record<string, unknown> | null => {
    try {
      const parsed = JSON.parse(paramsText)
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        setJsonErr("Tham số phải là một JSON Object hợp lệ.")
        return null
      }
      setJsonErr(null)
      return parsed as Record<string, unknown>
    } catch {
      setJsonErr("Cú pháp JSON không hợp lệ. Vui lòng kiểm tra dấu ngoặc/phẩy.")
      return null
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Cấu hình điều luật ${rule.ruleId}`}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/35 backdrop-blur-[2px]"
    >
      <div className="w-full max-w-lg bg-white border border-[#CBD5E1] rounded-[8px] shadow-2xl p-5 space-y-3.5">
        <div className="flex items-start justify-between border-b border-[#E2E8F0] pb-2.5">
          <div>
            <div className="font-mono text-[12px] font-bold text-[#1E56D9]">{rule.ruleId}</div>
            <h3 className="text-[14.5px] font-semibold text-[#0F172A]">{rule.ruleName}</h3>
          </div>
          <CobaltButton variant="ghost" size="sm" onClick={onClose}>
            <X className="w-4 h-4" />
          </CobaltButton>
        </div>

        <label className="inline-flex items-center gap-2 text-[12.5px] font-medium text-[#0F172A]">
          <input
            type="checkbox"
            checked={isActive}
            onChange={(e) => setIsActive(e.target.checked)}
          />
          Kích hoạt thực thi điều luật này (is_active = true)
        </label>

        <label className="block text-[12.5px] font-medium text-[#334155]">
          Tham số JSON (parameters)
          <textarea
            rows={6}
            value={paramsText}
            onChange={(e) => setParamsText(e.target.value)}
            className="mt-1 w-full p-2.5 rounded-[5px] border border-[#CBD5E1] font-mono text-[12px]"
          />
        </label>

        {jsonErr && <div className="text-[12px] text-[#BE123C]">{jsonErr}</div>}

        <label className="block text-[12.5px] font-medium text-[#334155]">
          Lý do thay đổi (ghi sổ cái SHA-256)
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="mt-1 w-full h-8.5 px-2.5 rounded-[5px] border border-[#CBD5E1] text-[12px]"
          />
        </label>

        <div className="flex flex-wrap justify-end gap-2 pt-2.5 border-t border-[#E2E8F0]">
          <CobaltButton variant="secondary" size="sm" onClick={onClose}>
            Hủy
          </CobaltButton>
          {canPropose && (
            <CobaltButton
              variant="secondary"
              size="sm"
              onClick={async () => {
                const parsed = parseJsonSafe()
                if (!parsed) return
                await adminApi.proposeApproval({
                  actionType: "GOVERNANCE_RULE_UPDATE",
                  targetResource: rule.ruleId,
                  reason: reason.trim(),
                  payloadAfter: { isActive, parameters: parsed },
                })
                await onSaved(`Đã gửi đề xuất 4-Mắt cho ${rule.ruleId}`)
              }}
            >
              Gửi Đề xuất 4-Mắt
            </CobaltButton>
          )}
          {isSuperAdmin && (
            <CobaltButton
              variant="cobalt"
              size="sm"
              onClick={() => {
                const parsed = parseJsonSafe()
                if (!parsed) return
                const body = { isActive, parameters: parsed, reason: reason.trim() }
                onRequestStepUp({
                  actionType: "QUANT_DIRECT_RULE_UPDATE",
                  summary: `Cập nhật trực tiếp điều luật ${rule.ruleId}`,
                  payload: { ruleId: rule.ruleId, ...body },
                  execute: async (token) => {
                    await adminApi.updateGovernanceRuleDirect(rule.ruleId, body, token)
                    await onSaved(`Đã cập nhật trực tiếp điều luật ${rule.ruleId}`)
                  },
                })
              }}
            >
              Áp dụng trực tiếp (Sudo)
            </CobaltButton>
          )}
        </div>
      </div>
    </div>
  )
}
