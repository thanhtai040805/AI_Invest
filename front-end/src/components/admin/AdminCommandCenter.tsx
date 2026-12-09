"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import {
  Activity,
  Bot,
  Coins,
  FileCheck2,
  Globe,
  KeyRound,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  ReceiptText,
  Search,
  ShieldCheck,
  TrendingUp,
  Users,
  type LucideIcon,
} from "lucide-react"
import {
  adminApi,
  createBrowserWebAuthnPasskey,
  subscribeAdminTelemetryStream,
  type AdminCredentialSummary,
  type AdminSessionInfo,
  type AdminUserItem,
  type AdminUserSummaryKpis,
  type ExecutiveOverviewResponse,
  type QuantSnapshotResponse,
  type SagSnapshotResponse,
  type SecurityLedgerResponse,
  type UserActivityAnalytics,
} from "@/lib/api/admin"
import { BrandTile } from "../BrandMark"
import { AdminAuthGate } from "./AdminAuthGate"
import { BarcodeSlotMeter } from "./AdminCharts"
import {
  CobaltButton,
  CobaltPanel,
  CobaltSelect,
  HashCopyBadge,
  PanelDataBoundary,
  StatusBadge,
  StepUpSudoModal,
} from "./AdminPrimitives"
import dynamic from "next/dynamic"
import { ExecutiveOverviewModule } from "./ExecutiveOverviewModule"

const OrderBookAnalyticsModule = dynamic(
  () => import("./OrderBookAnalyticsModule").then((m) => m.OrderBookAnalyticsModule),
  { ssr: false }
)
const Quant12AgentsModule = dynamic(
  () => import("./Quant12AgentsModule").then((m) => m.Quant12AgentsModule),
  { ssr: false }
)
const TokenManagementModule = dynamic(
  () => import("./TokenManagementModule").then((m) => m.TokenManagementModule),
  { ssr: false }
)
const TrafficRadarModule = dynamic(
  () => import("./TrafficRadarModule").then((m) => m.TrafficRadarModule),
  { ssr: false }
)
const UserManagementModule = dynamic(
  () => import("./UserManagementModule").then((m) => m.UserManagementModule),
  { ssr: false }
)
const RevenueBillingModule = dynamic(
  () => import("./RevenueBillingModule").then((m) => m.RevenueBillingModule),
  { ssr: false }
)

export type ModuleId =
  | "overview"
  | "traffic"
  | "users"
  | "tokens"
  | "orders"
  | "quant"
  | "sag"
  | "security"
  | "revenue"

interface ModuleDef {
  id: ModuleId
  label: string
  shortHint: string
  icon: LucideIcon
  permission: string
}

const MODULES: ModuleDef[] = [
  { id: "overview", label: "Tổng quan & Hạ tầng", shortHint: "Alt+1", icon: Activity, permission: "telemetry:read" },
  { id: "traffic", label: "Radar Lưu lượng & Hành vi", shortHint: "Alt+2", icon: Globe, permission: "telemetry:read" },
  { id: "users", label: "Quản lý Người dùng", shortHint: "Alt+3", icon: Users, permission: "iam:read" },
  { id: "tokens", label: "Quản lý Token AI", shortHint: "Alt+4", icon: Coins, permission: "finops:read" },
  { id: "orders", label: "Sổ lệnh Người dùng", shortHint: "Alt+5", icon: ReceiptText, permission: "oms:read" },
  { id: "quant", label: "12 Agents & Rủi ro Quỹ", shortHint: "Alt+6", icon: Bot, permission: "quant:read" },
  { id: "sag", label: "Kiểm định SAG & BCTC", shortHint: "Alt+7", icon: FileCheck2, permission: "sag:read" },
  { id: "security", label: "Bảo mật & Sổ cái SHA-256", shortHint: "Alt+8", icon: ShieldCheck, permission: "audit:read" },
  { id: "revenue", label: "Doanh thu & Gói cước", shortHint: "Alt+9", icon: TrendingUp, permission: "finops:read" },
]

function getHosePhaseIct(): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Ho_Chi_Minh",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date())
  const wd = parts.find((p) => p.type === "weekday")?.value ?? "Mon"
  if (wd === "Sat" || wd === "Sun") return "Nghỉ cuối tuần"
  const hh = Number(parts.find((p) => p.type === "hour")?.value ?? 0)
  const mm = Number(parts.find((p) => p.type === "minute")?.value ?? 0)
  const mins = hh * 60 + mm
  if (mins >= 540 && mins < 555) return "Phiên ATO"
  if (mins >= 555 && mins < 690) return "Phiên sáng"
  if (mins >= 690 && mins < 780) return "Nghỉ trưa"
  if (mins >= 780 && mins < 870) return "Phiên chiều"
  if (mins >= 870 && mins < 885) return "Phiên ATC"
  return "Đóng cửa"
}

export function AdminCommandCenter() {
  const [booting, setBooting] = useState(true)
  const [session, setSession] = useState<AdminSessionInfo | null>(null)
  const [credentials, setCredentials] = useState<AdminCredentialSummary[]>([])
  const [activeModule, setActiveModule] = useState<ModuleId>("overview")
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [sseLive, setSseLive] = useState(false)
  const [cmdOpen, setCmdOpen] = useState(false)
  const [cmdQuery, setCmdQuery] = useState("")
  const [mfaDrawerOpen, setMfaDrawerOpen] = useState(false)
  const [toastMsg, setToastMsg] = useState<string | null>(null)

  // Cross-module deep-link user filters (Orders defaults to BotAI fund account)
  const [focusedTokenUserId, setFocusedTokenUserId] = useState<string>("ALL")
  const [focusedOrderUserId, setFocusedOrderUserId] = useState<string>("BOT_DEFAULT")

  // Step-Up Sudo state
  const [stepUpConfig, setStepUpConfig] = useState<{
    actionType: string
    summary: string
    payload: unknown
    execute: (token: string) => Promise<void>
  } | null>(null)

  // Module datasets
  const [overview, setOverview] = useState<ExecutiveOverviewResponse | null>(null)
  const [overviewLoading, setOverviewLoading] = useState(false)
  const [overviewErr, setOverviewErr] = useState<string | null>(null)

  const [quant, setQuant] = useState<QuantSnapshotResponse | null>(null)
  const [quantLoading, setQuantLoading] = useState(false)
  const [quantErr, setQuantErr] = useState<string | null>(null)

  const [sag, setSag] = useState<SagSnapshotResponse | null>(null)
  const [sagLoading, setSagLoading] = useState(false)
  const [sagErr, setSagErr] = useState<string | null>(null)
  const [selectedTriageMsg, setSelectedTriageMsg] = useState<SagSnapshotResponse["triageQueue"][number] | null>(null)
  const [triageNotes, setTriageNotes] = useState("")

  const [users, setUsers] = useState<AdminUserItem[]>([])
  const [usersSummary, setUsersSummary] = useState<AdminUserSummaryKpis | undefined>(undefined)
  const [usersActivity, setUsersActivity] = useState<UserActivityAnalytics | undefined>(undefined)
  const [omsData, setOmsData] = useState<Awaited<ReturnType<typeof adminApi.getOmsModeration>> | null>(null)
  const [iamLoading, setIamLoading] = useState(false)
  const [iamErr, setIamErr] = useState<string | null>(null)

  const [ledger, setLedger] = useState<SecurityLedgerResponse | null>(null)
  const [ledgerLoading, setLedgerLoading] = useState(false)
  const [ledgerErr, setLedgerErr] = useState<string | null>(null)
  const [expandedBlockId, setExpandedBlockId] = useState<number | null>(null)
  const [chainVerifyResult, setChainVerifyResult] = useState<{
    isValid: boolean
    recordsChecked: number
    headHash: string
  } | null>(null)

  // Self-service TOTP setup state
  const [totpSetup, setTotpSetup] = useState<{ secretBase32: string; otpauthUri: string } | null>(null)
  const [totpConfirmCode, setTotpConfirmCode] = useState("")

  const notify = useCallback((msg: string) => {
    setToastMsg(msg)
    window.setTimeout(() => setToastMsg((cur) => (cur === msg ? null : cur)), 3400)
  }, [])

  const visibleModules = useMemo(() => {
    if (!session) return []
    return MODULES.filter((m) => session.permissions.includes(m.permission))
  }, [session])

  const loadOverview = useCallback(async () => {
    setOverviewLoading(true)
    setOverviewErr(null)
    try {
      const data = await adminApi.getOverview()
      setOverview(data)
    } catch (e: unknown) {
      setOverviewErr((e as { message?: string })?.message ?? "Lỗi tải dữ liệu tổng quan.")
    } finally {
      setOverviewLoading(false)
    }
  }, [])

  const loadQuant = useCallback(async () => {
    setQuantLoading(true)
    setQuantErr(null)
    try {
      setQuant(await adminApi.getQuant())
    } catch (e: unknown) {
      setQuantErr((e as { message?: string })?.message ?? "Lỗi tải dữ liệu 12 Agents.")
    } finally {
      setQuantLoading(false)
    }
  }, [])

  const loadSag = useCallback(async () => {
    setSagLoading(true)
    setSagErr(null)
    try {
      setSag(await adminApi.getSag())
    } catch (e: unknown) {
      setSagErr((e as { message?: string })?.message ?? "Lỗi tải dữ liệu kiểm định SAG.")
    } finally {
      setSagLoading(false)
    }
  }, [])

  const canReadOms = Boolean(session?.permissions.includes("oms:read"))
  const canReadTelemetry = Boolean(session?.permissions.includes("telemetry:read"))
  const sessionUserId = session?.userId ?? null

  const fetchIamWithPerm = useCallback(async (allowOms: boolean) => {
    setIamLoading(true)
    setIamErr(null)
    try {
      const [uRes, oRes] = await Promise.all([
        adminApi.listUsers(),
        allowOms ? adminApi.getOmsModeration() : Promise.resolve(null),
      ])
      setUsers(uRes.items)
      if (uRes.summary) setUsersSummary(uRes.summary)
      if (uRes.activityAnalytics) setUsersActivity(uRes.activityAnalytics)
      setOmsData(oRes)
    } catch (e: unknown) {
      setIamErr((e as { message?: string })?.message ?? "Lỗi tải dữ liệu người dùng.")
    } finally {
      setIamLoading(false)
    }
  }, [])

  const loadUsersDirectory = useCallback(
    async (sessOverride?: AdminSessionInfo | null) => {
      const allowOms = sessOverride ? sessOverride.permissions.includes("oms:read") : canReadOms
      await fetchIamWithPerm(allowOms)
    },
    [canReadOms, fetchIamWithPerm],
  )

  const loadSecurityLedger = useCallback(async () => {
    setLedgerLoading(true)
    setLedgerErr(null)
    try {
      setLedger(await adminApi.getSecurityLedger())
    } catch (e: unknown) {
      setLedgerErr((e as { message?: string })?.message ?? "Lỗi tải sổ cái bảo mật.")
    } finally {
      setLedgerLoading(false)
    }
  }, [])

  const selectModule = useCallback(
    (nextModule: ModuleId, sessOverride?: AdminSessionInfo | null) => {
      setActiveModule(nextModule)
      if (nextModule === "overview") void loadOverview()
      else if (nextModule === "users") void loadUsersDirectory(sessOverride)
      else if (nextModule === "quant") void loadQuant()
      else if (nextModule === "sag") void loadSag()
      else if (nextModule === "security") void loadSecurityLedger()
    },
    [loadOverview, loadUsersDirectory, loadQuant, loadSag, loadSecurityLedger],
  )

  // Initial session hydration via HttpOnly cookie (React 19 Strict Mode safe)
  useEffect(() => {
    let active = true
    adminApi
      .getSession()
      .then((res) => {
        if (!active) return
        setSession(res.session)
        setCredentials(res.credentials)
        const firstAllowed =
          MODULES.find((m) => res.session.permissions.includes(m.permission))?.id ?? "overview"
        setActiveModule(firstAllowed)
        if (firstAllowed === "overview") void loadOverview()
        else if (firstAllowed === "users") void fetchIamWithPerm(res.session.permissions.includes("oms:read"))
        else if (firstAllowed === "quant") void loadQuant()
        else if (firstAllowed === "sag") void loadSag()
        else if (firstAllowed === "security") void loadSecurityLedger()
      })
      .catch(() => {
        if (active) setSession(null)
      })
      .finally(() => {
        if (active) setBooting(false)
      })
    return () => {
      active = false
    }
  }, [loadOverview, fetchIamWithPerm, loadQuant, loadSag, loadSecurityLedger])

  useEffect(() => {
    if (!sessionUserId || !canReadTelemetry) return
    return subscribeAdminTelemetryStream(
      (delta) => {
        setOverview((prev) =>
          prev
            ? {
                ...prev,
                timestamp: delta.timestamp,
                takeaway: delta.takeaway,
                kpis: { ...prev.kpis, ...delta.kpis },
                services: delta.services,
              }
            : prev,
        )
      },
      (connected) => setSseLive(connected),
    )
  }, [sessionUserId, canReadTelemetry])

  // Global Keyboard Shortcuts (Ctrl+K, [, Alt+1..8, ESC)
  useEffect(() => {
    if (!session) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        setCmdOpen((o) => !o)
        return
      }
      if (e.key === "Escape") {
        setCmdOpen(false)
        setSelectedTriageMsg(null)
        setMfaDrawerOpen(false)
        return
      }
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return
      if (e.key === "[") {
        setSidebarCollapsed((c) => !c)
      } else if (e.altKey && /^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1
        const target = visibleModules[idx]
        if (target) selectModule(target.id)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [session, visibleModules, selectModule])

  if (booting) {
    return (
      <div className="min-h-dvh bg-[#F5F7FB] grid place-items-center text-[13px] font-medium text-[#475569]">
        Đang xác minh phiên Zero-Trust Control Plane…
      </div>
    )
  }

  if (!session) {
    return (
      <AdminAuthGate
        onAuthenticated={(s) => {
          setSession(s)
          const firstAllowed =
            MODULES.find((m) => s.permissions.includes(m.permission))?.id ?? "overview"
          selectModule(firstAllowed, s)
          adminApi.getSession().then((r) => setCredentials(r.credentials)).catch(() => {})
        }}
      />
    )
  }

  const hosePhase = getHosePhaseIct()

  const commandActions = [
    ...visibleModules.map((m) => ({
      label: `Mở phân hệ: ${m.label}`,
      badge: m.shortHint,
      run: () => selectModule(m.id),
    })),
    {
      label: "Kiểm toán toàn vẹn chuỗi băm SHA-256 (GENESIS → HEAD)",
      badge: "AUDIT",
      run: async () => {
        selectModule("security")
        const res = await adminApi.verifyCryptographicChains()
        setChainVerifyResult(res.adminControlLedger)
        notify(`Đã xác thực ${res.adminControlLedger.recordsChecked} khối SHA-256`)
      },
    },
    {
      label: "Đăng ký khóa cứng Passkey FIDO2 / TOTP dự phòng",
      badge: "MFA",
      run: () => setMfaDrawerOpen(true),
    },
  ].filter((c) => !cmdQuery.trim() || c.label.toLowerCase().includes(cmdQuery.trim().toLowerCase()))

  return (
    <div className="min-h-dvh bg-[#F5F7FB] text-[#0F172A] flex">
      {/* Stationary-Icon Left Sidebar */}
      <aside
        aria-label="Điều hướng Control Plane"
        className={`hidden md:flex md:sticky md:top-0 md:h-dvh shrink-0 bg-white border-r border-[#E2E8F0] flex-col transition-[width] duration-[160ms] ease-[var(--ease-out-expo)] ${
          sidebarCollapsed ? "w-14" : "w-[232px]"
        }`}
      >
        <div className="h-13 border-b border-[#E2E8F0] px-3 flex items-center gap-2.5 shrink-0 overflow-hidden">
          <BrandTile size="md" />
          {!sidebarCollapsed && (
            <div className="min-w-0">
              <div className="text-[13.5px] font-semibold text-[#0F172A] truncate">Sovereign Admin</div>
              <div className="text-[10.5px] font-mono text-[#1E56D9] truncate">{session.role}</div>
            </div>
          )}
        </div>

        <nav className="flex-1 py-3 px-2 space-y-1 overflow-y-auto">
          {visibleModules.map((mod) => {
            const Icon = mod.icon
            const active = activeModule === mod.id
            return (
              <button
                key={mod.id}
                type="button"
                onClick={() => {
                  if (mod.id === "tokens") setFocusedTokenUserId("ALL")
                  if (mod.id === "orders") setFocusedOrderUserId("BOT_DEFAULT")
                  selectModule(mod.id)
                }}
                title={sidebarCollapsed ? `${mod.label} (${mod.shortHint})` : undefined}
                className={`relative w-full h-9 rounded-[5px] flex items-center transition-colors duration-[120ms] ${
                  active
                    ? "bg-[#EFF4FF] text-[#1E56D9] font-semibold"
                    : "text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
                }`}
              >
                {active && (
                  <span className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-r bg-[#1E56D9]" />
                )}
                <span className="w-10 h-9 grid place-items-center shrink-0">
                  <Icon className="w-[17px] h-[17px]" strokeWidth={1.85} />
                </span>
                {!sidebarCollapsed && (
                  <span className="text-[12.5px] truncate pr-2">{mod.label}</span>
                )}
              </button>
            )
          })}
        </nav>

        <div className="p-2 border-t border-[#E2E8F0]">
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            className="w-full h-8 rounded-[5px] flex items-center text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A] text-[12px]"
          >
            <span className="w-10 grid place-items-center shrink-0">
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </span>
            {!sidebarCollapsed && <span>Thu gọn menu ([)</span>}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Translucent Frosted White Sticky Header */}
        <header className="sticky top-0 z-30 h-13 px-4 md:px-6 bg-white/84 backdrop-blur-md border-b border-[#E2E8F0] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <CobaltSelect
              ariaLabel="Chọn phân hệ quản trị"
              size="sm"
              value={activeModule}
              onChange={(nextVal) => selectModule(nextVal as ModuleId)}
              options={visibleModules.map((m) => ({
                value: m.id,
                label: m.label,
                badge: m.shortHint,
                tone: "cobalt",
              }))}
              className="md:hidden min-w-[185px]"
            />

            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 h-6 rounded-[4px] bg-[#F0F4FA] border border-[#E2E8F0] text-[11.5px] font-medium text-[#334155]">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  sseLive ? "bg-[#0E856F] pulse-subtle" : "bg-[#94A3B8]"
                }`}
              />
              {sseLive ? "SSE Live" : "Snapshot"} · HOSE: {hosePhase}
            </span>

            <StatusBadge tone="neutral">Rule 06: SAG_CLOSED</StatusBadge>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCmdOpen(true)}
              className="h-8 px-2.5 rounded-[5px] border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] flex items-center gap-2 text-[12px] text-[#475569]"
            >
              <Search className="w-3.5 h-3.5 text-[#64748B]" />
              <span className="hidden sm:inline">Bảng lệnh nhanh…</span>
              <kbd className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-[#F1F5F9] border border-[#E2E8F0]">
                Ctrl K
              </kbd>
            </button>

            <CobaltButton
              variant="secondary"
              size="sm"
              onClick={() => setMfaDrawerOpen(true)}
              title="Quản lý khóa bảo mật MFA"
            >
              <KeyRound className="w-3.5 h-3.5 text-[#1E56D9]" />
              <span className="hidden lg:inline">{session.emailMask}</span>
            </CobaltButton>

            <CobaltButton
              variant="ghost"
              size="sm"
              onClick={async () => {
                await adminApi.logout()
                setSession(null)
              }}
              title="Đăng xuất phiên quản trị"
            >
              <LogOut className="w-3.5 h-3.5 text-[#BE123C]" />
            </CobaltButton>
          </div>
        </header>

        {/* Toast Notification */}
        {toastMsg && (
          <div className="fixed bottom-4 right-4 z-50 px-3.5 py-2 rounded-[6px] bg-[#0F172A] text-white text-[12.5px] font-medium shadow-lg">
            {toastMsg}
          </div>
        )}

        {/* Active Module Workspace */}
        <main className="max-w-[1400px] w-full mx-auto p-4 md:p-6 space-y-4">
          {/* MODULE 1: REDESIGNED EXECUTIVE PULSE & INFRASTRUCTURE NOC */}
          {activeModule === "overview" && (
            <ExecutiveOverviewModule
              session={session}
              overview={overview}
              loading={overviewLoading}
              error={overviewErr}
              onReload={loadOverview}
              onNavigateModule={(nextMod) => selectModule(nextMod)}
              onNotify={notify}
            />
          )}

          {/* MODULE 2: GLOBAL TRAFFIC RADAR (3D GLOBE) & USER BEHAVIOR JOURNEY */}
          {activeModule === "traffic" && (
            <TrafficRadarModule
              canReadIam={session.permissions.includes("iam:read")}
              canManageIpBlock={session.permissions.includes("iam:manage_user")}
            />
          )}

          {/* MODULE 2: STRICTLY DEDICATED USER & PROFILE 360° MANAGEMENT */}
          {activeModule === "users" && (
            <UserManagementModule
              session={session}
              initialUsers={users}
              initialSummary={usersSummary}
              initialActivity={usersActivity}
              initialOms={omsData}
              loading={iamLoading}
              error={iamErr}
              onReloadBase={loadUsersDirectory}
              onRequestStepUp={setStepUpConfig}
              onNotify={notify}
              onOpenUserTokens={(uid) => {
                setFocusedTokenUserId(uid)
                selectModule("tokens")
              }}
              onOpenUserOrders={(uid) => {
                setFocusedOrderUserId(uid)
                selectModule("orders")
              }}
            />
          )}

          {/* MODULE 3: DEDICATED TOKEN AI EXPENDITURE & CUSTOM CALENDAR ANALYTICS */}
          {activeModule === "tokens" && (
            <TokenManagementModule
              session={session}
              initialUserId={focusedTokenUserId}
              onRequestStepUp={setStepUpConfig}
              onNotify={notify}
            />
          )}

          {/* MODULE 3B: SUBSCRIPTION REVENUE, UNIT ECONOMICS, LIVE PLAN/CTA STUDIO & VIETQR RECONCILIATION */}
          {activeModule === "revenue" && (
            <RevenueBillingModule
              session={session}
              onRequestStepUp={setStepUpConfig}
              onNotify={notify}
            />
          )}

          {/* MODULE 4: DEDICATED PER-USER ORDER BOOK & TRADING ANALYTICS */}
          {activeModule === "orders" && (
            <OrderBookAnalyticsModule
              session={session}
              initialUserId={focusedOrderUserId}
              onRequestStepUp={setStepUpConfig}
              onNotify={notify}
            />
          )}

          {/* MODULE 5: 12-AGENT QUANT ORGANIZATION, THESES, CONSTITUTION & 411-STOCK UNIVERSE */}
          {activeModule === "quant" && (
            <Quant12AgentsModule
              session={session}
              quant={quant}
              loading={quantLoading}
              error={quantErr}
              onReload={loadQuant}
              onRequestStepUp={setStepUpConfig}
              onNotify={notify}
            />
          )}

          {/* MODULE 6: SAG V2 EXIT GATE G1-G5, TRIAGE & BCTC */}
          {activeModule === "sag" && (
            <PanelDataBoundary loading={sagLoading && !sag} error={sagErr} onRetry={loadSag}>
              {sag && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    <CobaltPanel className="lg:col-span-5 p-4">
                      <BarcodeSlotMeter slots={sag.pilotSlots} />
                    </CobaltPanel>

                    <CobaltPanel className="lg:col-span-7 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <h3 className="text-[14.5px] font-semibold text-[#0F172A]">
                            Bảng Điểm Cổng Xuất Phiên Phase 1 (Exit Gate G1–G5)
                          </h3>
                          <p className="text-[12px] text-[#64748B]">
                            Chống thiên lệch sống sót Rule 08 · Hiển thị trung thực UNMEASURED khi n = 0
                          </p>
                        </div>
                        <StatusBadge tone="cobalt">{sag.eligibleTurns} lượt đủ chuẩn</StatusBadge>
                      </div>

                      <div className="space-y-2.5">
                        {sag.gates.map((g) => (
                          <div key={g.id} className="space-y-1">
                            <div className="flex items-center justify-between gap-2 text-[12px]">
                              <span className="text-[#0F172A]">
                                <b>{g.id}</b> · {g.label}
                              </span>
                              <span className="font-mono tabular-nums font-semibold shrink-0">
                                {g.valuePct === null
                                  ? "UNMEASURED"
                                  : `${g.valuePct}% (Đích ${g.comparator} ${g.targetPct}%)`}
                              </span>
                            </div>
                            <div className="relative h-2.5 rounded-full bg-[#EEF2F7]">
                              <div
                                style={{
                                  width: `${g.valuePct === null ? 0 : Math.min(100, g.valuePct)}%`,
                                  backgroundColor:
                                    g.status === "PASS"
                                      ? "#1E56D9"
                                      : g.status === "FAIL"
                                        ? "#C43658"
                                        : "#94A3B8",
                                }}
                                className="h-full rounded-full transition-all duration-300"
                              />
                              <span
                                style={{ left: `${Math.min(99.5, g.targetPct)}%` }}
                                className="absolute -top-0.5 -bottom-0.5 w-[2px] bg-[#0F172A]"
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </CobaltPanel>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    <CobaltPanel className="lg:col-span-7 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <h3 className="text-[14px] font-semibold text-[#0F172A]">
                          Hàng đợi Hậu kiểm Ảo giác & Blindspots ({sag.triageQueue.length})
                        </h3>
                      </div>
                      {sag.triageQueue.length === 0 ? (
                        <div className="py-8 text-center text-[12.5px] text-[#64748B]">
                          0 ca cảnh báo ảo giác tồn đọng trong tập tin nhắn hiện tại.
                        </div>
                      ) : (
                        <div className="divide-y divide-[#E2E8F0]">
                          {sag.triageQueue.map((item) => (
                            <div
                              key={item.messageId}
                              className="py-2.5 flex items-start justify-between gap-3 text-[12.5px]"
                            >
                              <div className="min-w-0 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {item.ticker && <StatusBadge tone="cobalt">{item.ticker}</StatusBadge>}
                                  {Array.from(new Set(item.flags)).map((fl, flIdx) => (
                                    <StatusBadge key={`${fl}-${flIdx}`} tone="crit">
                                      {fl}
                                    </StatusBadge>
                                  ))}
                                </div>
                                <p className="text-[#334155] line-clamp-2">{item.answerPreview}</p>
                              </div>
                              <CobaltButton
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                  setSelectedTriageMsg(item)
                                  setTriageNotes("")
                                }}
                              >
                                Chấm điểm
                              </CobaltButton>
                            </div>
                          ))}
                        </div>
                      )}
                    </CobaltPanel>

                    <CobaltPanel className="lg:col-span-5 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <h3 className="text-[14px] font-semibold text-[#0F172A]">
                            Outbox Xóa Bộ Nhớ (sag_memory_cascade_outbox)
                          </h3>
                          <p className="text-[12px] text-[#64748B]">
                            Đang chờ: {sag.outbox.pendingCount} · Lỗi lặp (&gt;=3): {sag.outbox.stuckRetryCount}
                          </p>
                        </div>
                        {session.permissions.includes("sag:outbox_drain") && (
                          <CobaltButton
                            variant="cobalt"
                            size="sm"
                            onClick={() =>
                              setStepUpConfig({
                                actionType: "SAG_OUTBOX_DRAIN",
                                summary: "Xả hàng đợi đồng bộ xóa bộ nhớ Qdrant (25 bản ghi)",
                                payload: { limit: 25 },
                                execute: async (token) => {
                                  const res = await adminApi.drainSagOutbox(25, token)
                                  notify(`Đã xử lý ${res.processed} mục Outbox (${res.sent} thành công)`)
                                  void loadSag()
                                },
                              })
                            }
                          >
                            Xả Outbox (Sudo)
                          </CobaltButton>
                        )}
                      </div>

                      <div className="border-t border-[#E2E8F0] pt-2.5">
                        <div className="text-[12px] font-semibold text-[#0F172A] mb-2">
                          Độ phủ Đường ống BCTC (bctc_pipeline_records: {sag.bctcMatrix.length} mã)
                        </div>
                        <div className="max-h-[210px] overflow-y-auto divide-y divide-[#F1F5F9] text-[12px]">
                          {sag.bctcMatrix.slice(0, 12).map((row) => (
                            <div key={row.ticker} className="py-1.5 flex items-center justify-between gap-2">
                              <span className="font-mono font-bold text-[#0F172A]">{row.ticker}</span>
                              <div className="flex flex-wrap gap-1 justify-end">
                                {row.periods.slice(0, 5).map((p, i) => (
                                  <span
                                    key={`${p.period}-${i}`}
                                    className={`px-1.5 py-0.5 rounded-[3px] font-mono text-[10.5px] ${
                                      p.activeForSag
                                        ? "bg-[#EFF4FF] text-[#1E56D9]"
                                        : "bg-[#F1F5F9] text-[#64748B]"
                                    }`}
                                  >
                                    {p.period}
                                  </span>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </CobaltPanel>
                  </div>
                </div>
              )}
            </PanelDataBoundary>
          )}

          {/* MODULE 7: SECURITY CENTER & IMMUTABLE SHA-256 LEDGER */}
          {activeModule === "security" && (
            <PanelDataBoundary
              loading={ledgerLoading && !ledger}
              error={ledgerErr}
              onRetry={loadSecurityLedger}
            >
              {ledger && (
                <div className="space-y-4">
                  <CobaltPanel className="p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-[14.5px] font-semibold text-[#0F172A]">
                          Sổ Cái Kiểm Toán Bất Biến SHA-256 (admin_audit_logs)
                        </h3>
                        <p className="text-[12px] text-[#64748B]">
                          Khóa PostgreSQL trg_admin_audit_logs_immutable cấm UPDATE/DELETE · Bấm dòng để soi Diff
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {chainVerifyResult && (
                          <StatusBadge tone={chainVerifyResult.isValid ? "good" : "crit"}>
                            {chainVerifyResult.isValid
                              ? `✓ Khớp 100% (${chainVerifyResult.recordsChecked} khối)`
                              : "✗ Phát hiện giả mạo chuỗi băm!"}
                          </StatusBadge>
                        )}
                        <CobaltButton
                          variant="cobalt"
                          size="sm"
                          onClick={async () => {
                            const res = await adminApi.verifyCryptographicChains()
                            setChainVerifyResult(res.adminControlLedger)
                            notify(
                              `Kiểm toán hoàn tất: ${res.adminControlLedger.recordsChecked} khối hợp lệ`,
                            )
                          }}
                        >
                          Kiểm toán Chuỗi Băm GENESIS → HEAD
                        </CobaltButton>
                      </div>
                    </div>

                    <div className="divide-y divide-[#E2E8F0]">
                      {ledger.items.map((b) => {
                        const open = expandedBlockId === b.id
                        return (
                          <div key={b.id}>
                            <div
                              onClick={() => setExpandedBlockId(open ? null : b.id)}
                              className="py-2.5 flex flex-wrap items-center justify-between gap-2 cursor-pointer hover:bg-[#F8FAFC] px-2 -mx-2 rounded-[4px] text-[12.5px]"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono font-bold text-[#0F172A]">#{b.id}</span>
                                <StatusBadge
                                  tone={
                                    b.tier === "TIER_3_FOUR_EYES"
                                      ? "warn"
                                      : b.tier === "TIER_2_SUDO"
                                        ? "cobalt"
                                        : "neutral"
                                  }
                                >
                                  {b.tier}
                                </StatusBadge>
                                <span className="font-mono font-medium text-[#0F172A]">{b.action}</span>
                                <span className="text-[#64748B]">by {b.actorEmailMask}</span>
                              </div>
                              <HashCopyBadge hash={b.currentHash} />
                            </div>

                            <div data-open={open ? "true" : "false"} className="admin-inline-expand">
                              <div className="overflow-hidden min-h-0">
                                <div className="px-3 py-2.5 bg-[#F8FAFC] border-t border-[#E2E8F0] font-mono text-[11px] text-[#334155] space-y-1">
                                  <div>prev_hash: {b.previousHash}</div>
                                  <div>curr_hash: {b.currentHash}</div>
                                  {b.diffSummary && <div>diff: {JSON.stringify(b.diffSummary)}</div>}
                                </div>
                              </div>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </CobaltPanel>
                </div>
              )}
            </PanelDataBoundary>
          )}
        </main>
      </div>

      {/* SAG Curator Triage Slide-Over Drawer */}
      {selectedTriageMsg && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex justify-end bg-[#0F172A]/30 backdrop-blur-[2px]"
        >
          <div className="w-full max-w-lg bg-white border-l border-[#CBD5E1] h-full p-5 flex flex-col justify-between overflow-y-auto">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-[15px] font-semibold text-[#0F172A]">
                  Hậu kiểm Tin nhắn Nghiên cứu SAG
                </h3>
                <CobaltButton variant="ghost" size="sm" onClick={() => setSelectedTriageMsg(null)}>
                  Đóng
                </CobaltButton>
              </div>
              <div className="p-3 rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] text-[12.5px] text-[#334155]">
                {selectedTriageMsg.answerPreview}
              </div>
              <label className="block text-[12.5px] font-medium text-[#334155]">
                Ghi chú hậu kiểm
                <textarea
                  rows={3}
                  value={triageNotes}
                  onChange={(e) => setTriageNotes(e.target.value)}
                  className="mt-1 w-full rounded-[5px] border border-[#CBD5E1] p-2 text-[12.5px]"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-4 border-t border-[#E2E8F0]">
              <CobaltButton
                variant="danger"
                onClick={async () => {
                  await adminApi.submitSagTriage({
                    messageId: selectedTriageMsg.messageId,
                    verdict: "FAIL",
                    citationOk: false,
                    tableCalcOk: false,
                    graphContextOk: true,
                    hallucinationFlag: true,
                    notes: triageNotes,
                  })
                  setSelectedTriageMsg(null)
                  notify("Đã ghi nhận FAIL (Ảo giác) vào Cổng G3")
                  void loadSag()
                }}
              >
                Xác nhận Lỗi Ảo giác (FAIL)
              </CobaltButton>
              <CobaltButton
                variant="cobalt"
                onClick={async () => {
                  await adminApi.submitSagTriage({
                    messageId: selectedTriageMsg.messageId,
                    verdict: "PASS",
                    citationOk: true,
                    tableCalcOk: true,
                    graphContextOk: true,
                    hallucinationFlag: false,
                    notes: triageNotes,
                  })
                  setSelectedTriageMsg(null)
                  notify("Đã xác nhận PASS cho lượt trả lời")
                  void loadSag()
                }}
              >
                Đạt chuẩn (PASS)
              </CobaltButton>
            </div>
          </div>
        </div>
      )}

      {/* Self-Service Passkey FIDO2 & Backup TOTP Drawer */}
      {mfaDrawerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex justify-end bg-[#0F172A]/30 backdrop-blur-[2px]"
        >
          <div className="w-full max-w-md bg-white border-l border-[#CBD5E1] h-full p-5 space-y-5 overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold text-[#0F172A]">
                Khóa Bảo Mật Quản Trị ({credentials.length})
              </h3>
              <CobaltButton variant="ghost" size="sm" onClick={() => setMfaDrawerOpen(false)}>
                Đóng
              </CobaltButton>
            </div>

            <div className="divide-y divide-[#E2E8F0] border-y border-[#E2E8F0]">
              {credentials.map((c) => (
                <div key={c.id} className="py-2.5 flex items-center justify-between text-[12.5px]">
                  <div>
                    <div className="font-medium text-[#0F172A]">{c.label}</div>
                    <div className="text-[11px] text-[#64748B] font-mono">{c.type}</div>
                  </div>
                  <StatusBadge tone="good">Đang bật</StatusBadge>
                </div>
              ))}
            </div>

            <div className="space-y-2.5">
              <CobaltButton
                variant="cobalt"
                className="w-full"
                onClick={async () => {
                  try {
                    const chal = await adminApi.enrollWebAuthnChallenge()
                    const pk = await createBrowserWebAuthnPasskey(chal)
                    await adminApi.registerWebAuthnPasskey({
                      challengeId: chal.challengeId,
                      label: "Hardware Passkey (FIDO2)",
                      ...pk,
                    })
                    const refreshed = await adminApi.getSession()
                    setCredentials(refreshed.credentials)
                    notify("Đã đăng ký khóa Passkey FIDO2 thành công")
                  } catch (e: unknown) {
                    notify((e as { message?: string })?.message ?? "Không thể đăng ký Passkey")
                  }
                }}
              >
                <KeyRound className="w-3.5 h-3.5" />
                Thêm khóa cứng Passkey / TouchID / Windows Hello
              </CobaltButton>

              {!totpSetup ? (
                <CobaltButton
                  variant="secondary"
                  className="w-full"
                  onClick={async () => {
                    setTotpSetup(await adminApi.generateTotpSetup())
                  }}
                >
                  Tạo mã TOTP Authenticator dự phòng mới
                </CobaltButton>
              ) : (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault()
                    await adminApi.activateTotpSetup(totpSetup.secretBase32, totpConfirmCode)
                    setTotpSetup(null)
                    setTotpConfirmCode("")
                    const refreshed = await adminApi.getSession()
                    setCredentials(refreshed.credentials)
                    notify("Đã kích hoạt TOTP mã hóa AES-256-GCM")
                  }}
                  className="p-3 rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5 text-[12px]"
                >
                  <div className="font-mono break-all text-[#0F172A]">
                    Secret: <b>{totpSetup.secretBase32}</b>
                  </div>
                  <input
                    type="text"
                    maxLength={6}
                    placeholder="Nhập 6 số xác nhận…"
                    value={totpConfirmCode}
                    onChange={(e) => setTotpConfirmCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    className="w-full h-8 px-2.5 rounded-[5px] border border-[#CBD5E1] font-mono bg-white"
                  />
                  <CobaltButton type="submit" variant="cobalt" size="sm" disabled={totpConfirmCode.length !== 6}>
                    Kích hoạt TOTP
                  </CobaltButton>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Ctrl+K Admin Command Console */}
      {cmdOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] px-4 bg-[#0F172A]/30 backdrop-blur-[2px]"
        >
          <div className="w-full max-w-lg bg-white border border-[#CBD5E1] rounded-[8px] shadow-2xl overflow-hidden">
            <div className="px-3.5 py-2.5 border-b border-[#E2E8F0] flex items-center gap-2.5">
              <Search className="w-4 h-4 text-[#64748B]" />
              <input
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                placeholder="Nhập lệnh điều hành (ví dụ: Người dùng, Token AI, Sổ lệnh, SHA-256)…"
                className="flex-1 text-[13.5px] outline-none bg-transparent text-[#0F172A]"
              />
              <CobaltButton variant="ghost" size="sm" onClick={() => setCmdOpen(false)}>
                ESC
              </CobaltButton>
            </div>
            <div className="p-1.5 max-h-[300px] overflow-y-auto">
              {commandActions.map((act, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    void act.run()
                    setCmdOpen(false)
                  }}
                  className="w-full px-3 h-9 rounded-[5px] flex items-center justify-between text-left text-[12.5px] text-[#0F172A] hover:bg-[#EFF4FF] hover:text-[#1E56D9]"
                >
                  <span>{act.label}</span>
                  <StatusBadge tone="cobalt">{act.badge}</StatusBadge>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Step-Up Sudo Modal */}
      <StepUpSudoModal
        open={Boolean(stepUpConfig)}
        actionType={stepUpConfig?.actionType ?? ""}
        actionSummary={stepUpConfig?.summary ?? ""}
        payload={stepUpConfig?.payload ?? {}}
        onClose={() => setStepUpConfig(null)}
        onVerified={async (token) => {
          if (stepUpConfig) await stepUpConfig.execute(token)
        }}
      />
    </div>
  )
}
