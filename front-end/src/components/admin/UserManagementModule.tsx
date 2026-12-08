"use client"

import { useCallback, useMemo, useState } from "react"
import {
  Activity,
  Check,
  Clock,
  Copy,
  Eye,
  KeyRound,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Unlock,
  UserCog,
  Wallet,
  X,
} from "lucide-react"
import {
  adminApi,
  type AdminSessionInfo,
  type AdminUserItem,
  type AdminUserSummaryKpis,
  type User360DossierResponse,
  type UserActivityAnalytics,
} from "@/lib/api/admin"
import {
  CobaltButton,
  CobaltPanel,
  CobaltSelect,
  HashCopyBadge,
  HoldToConfirmButton,
  PanelDataBoundary,
  StatusBadge,
} from "./AdminPrimitives"

type OmsModerationPayload = Awaited<ReturnType<typeof adminApi.getOmsModeration>>

export interface StepUpTriggerPayload {
  actionType: string
  summary: string
  payload: unknown
  execute: (token: string) => Promise<void>
}

const ALL_ROLES = [
  "USER",
  "AUDITOR_RO",
  "SUPPORT_MOD",
  "RESEARCH_CURATOR",
  "QUANT_OPS",
  "SUPER_ADMIN",
] as const

function fmtVnd(val: number): string {
  return `${Math.round(val).toLocaleString("vi-VN")} ₫`
}

function fmtCompactVnd(val: number): string {
  const abs = Math.abs(val)
  if (abs >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(2)} tỷ ₫`
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(1)} tr ₫`
  return `${Math.round(val).toLocaleString("vi-VN")} ₫`
}

function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "Chưa từng"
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

function fmtDurationMin(minutes: number): string {
  if (minutes <= 0) return "0 phút"
  if (minutes < 60) return `${minutes} phút`
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return m > 0 ? `${h}g ${m}p` : `${h} giờ`
}

function cobaltHeatFillForMinutes(minutes: number): string {
  if (minutes <= 0) return "#F1F5F9"
  if (minutes <= 15) return "#DBEAFE"
  if (minutes <= 45) return "#93C5FD"
  if (minutes <= 120) return "#3B82F6"
  return "#1E56D9"
}

export function UserManagementModule({
  session,
  initialUsers,
  initialSummary,
  initialActivity,
  initialOms,
  loading,
  error,
  onReloadBase,
  onRequestStepUp,
  onNotify,
  onOpenUserTokens,
  onOpenUserOrders,
}: {
  session: AdminSessionInfo
  initialUsers: AdminUserItem[]
  initialSummary?: AdminUserSummaryKpis
  initialActivity?: UserActivityAnalytics
  initialOms: OmsModerationPayload | null
  loading: boolean
  error: string | null
  onReloadBase: () => Promise<void> | void
  onRequestStepUp: (cfg: StepUpTriggerPayload) => void
  onNotify: (msg: string) => void
  onOpenUserTokens?: (userId: string) => void
  onOpenUserOrders?: (userId: string) => void
}) {
  const [subTab, setSubTab] = useState<"directory" | "moderation">("directory")

  // Directory filters & state
  const [search, setSearch] = useState("")
  const [roleFilter, setRoleFilter] = useState("ALL")
  const [statusFilter, setStatusFilter] = useState("ALL")
  const [accountKind, setAccountKind] = useState<"all" | "human" | "system_replay">("all")
  const [filteredUsers, setFilteredUsers] = useState<AdminUserItem[] | null>(null)
  const [summaryOverride, setSummaryOverride] = useState<AdminUserSummaryKpis | undefined>(undefined)
  const [activityOverride, setActivityOverride] = useState<UserActivityAnalytics | undefined>(undefined)
  const [nextCursor, setNextCursor] = useState<{ createdAt: string; id: string } | null>(null)
  const [filtering, setFiltering] = useState(false)
  const [unmaskedEmails, setUnmaskedEmails] = useState<Record<string, string>>({})

  // Online Activity Heatmap Interactive State
  const [inspectedActivityUserId, setInspectedActivityUserId] = useState<string | null>(null)
  const [hoveredHeatCell, setHoveredHeatCell] = useState<{
    displayName: string
    date: string
    minutes: number
    events: number
  } | null>(null)
  const [hoveredHourSlot, setHoveredHourSlot] = useState<{ hour: number; count: number } | null>(null)

  // Create User Modal
  const [createOpen, setCreateOpen] = useState(false)
  const [provisionedSecret, setProvisionedSecret] = useState<{
    emailMask: string
    totpSecretBase32: string
    otpauthUri: string
  } | null>(null)

  // Deep User 360° Drawer
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null)
  const [dossier, setDossier] = useState<User360DossierResponse | null>(null)
  const [dossierLoading, setDossierLoading] = useState(false)
  const [dossierErr, setDossierErr] = useState<string | null>(null)

  const displayUsers = filteredUsers ?? initialUsers
  const summary = summaryOverride ?? initialSummary
  const activity = activityOverride ?? initialActivity

  const runDirectoryQuery = useCallback(
    async (opts?: {
      q?: string
      role?: string
      status?: string
      kind?: "all" | "human" | "system_replay"
      appendCursor?: { createdAt: string; id: string } | null
    }) => {
      setFiltering(true)
      try {
        const res = await adminApi.listUsers({
          search: (opts?.q ?? search).trim() || undefined,
          role: (opts?.role ?? roleFilter) !== "ALL" ? (opts?.role ?? roleFilter) : undefined,
          status: (opts?.status ?? statusFilter) !== "ALL" ? (opts?.status ?? statusFilter) : undefined,
          accountKind: opts?.kind ?? accountKind,
          cursorCreatedAt: opts?.appendCursor?.createdAt,
          cursorId: opts?.appendCursor?.id,
          limit: 50,
        })
        if (res.summary) setSummaryOverride(res.summary)
        if (res.activityAnalytics) setActivityOverride(res.activityAnalytics)
        setNextCursor(res.nextCursor)
        setFilteredUsers((prev) =>
          opts?.appendCursor && prev ? [...prev, ...res.items] : res.items,
        )
      } catch (e: unknown) {
        onNotify((e as { message?: string })?.message ?? "Không thể lọc danh sách người dùng.")
      } finally {
        setFiltering(false)
      }
    },
    [accountKind, onNotify, roleFilter, search, statusFilter],
  )

  const openUser360 = useCallback(async (userId: string) => {
    setSelectedUserId(userId)
    setDossier(null)
    setDossierErr(null)
    setDossierLoading(true)
    try {
      const data = await adminApi.getUserDetail(userId)
      setDossier(data)
    } catch (e: unknown) {
      setDossierErr((e as { message?: string })?.message ?? "Không thể tải Hồ sơ 360° của người dùng.")
    } finally {
      setDossierLoading(false)
    }
  }, [])

  const refreshAll = useCallback(async () => {
    await Promise.all([
      Promise.resolve(onReloadBase()),
      runDirectoryQuery(),
      selectedUserId ? openUser360(selectedUserId) : Promise.resolve(),
    ])
  }, [onReloadBase, openUser360, runDirectoryQuery, selectedUserId])

  const canManage = session.permissions.includes("iam:manage_user")
  const canUnmask = session.permissions.includes("iam:unmask_pii")
  const isSuperAdmin = session.role === "SUPER_ADMIN"

  const investorCount = displayUsers.filter((u) => u.accountType === "INVESTOR" && u.role === "USER").length
  const adminRoleCount = displayUsers.filter((u) => u.role !== "USER").length
  const systemFundCount = displayUsers.filter((u) => u.accountType !== "INVESTOR").length
  const mfaEnrolledCount = displayUsers.filter((u) => u.mfaMethods.length > 0).length

  const activityByUserMap = useMemo(() => {
    const m = new Map<string, UserActivityAnalytics["userRows"][number]>()
    for (const r of activity?.userRows ?? []) {
      m.set(r.userId, r)
    }
    return m
  }, [activity])

  const selectedActivityRow = inspectedActivityUserId
    ? activityByUserMap.get(inspectedActivityUserId) ?? null
    : null

  const activeHourlyProfile = useMemo(() => {
    if (selectedActivityRow) return selectedActivityRow.hourlyProfile
    if (activity?.systemHourlyProfile?.length === 24) return activity.systemHourlyProfile
    return new Array<number>(24).fill(0)
  }, [activity, selectedActivityRow])

  const maxHourlyCount = useMemo(
    () => Math.max(1, ...activeHourlyProfile),
    [activeHourlyProfile],
  )

  const peakHourIndex = useMemo(() => {
    let bestIdx = 0
    let bestVal = -1
    activeHourlyProfile.forEach((v, idx) => {
      if (v > bestVal) {
        bestVal = v
        bestIdx = idx
      }
    })
    return bestVal > 0 ? bestIdx : null
  }, [activeHourlyProfile])

  const activeUsers35dCount = useMemo(
    () => Math.max(1, (activity?.userRows ?? []).filter((r) => r.totalMinutes35d > 0).length),
    [activity],
  )

  const totalEstMinutes35d =
    activity?.totalEstimatedMinutes35d ?? summary?.totalEstimatedMinutes35d ?? 0
  const avgMinutesPerActiveUser = Math.round(totalEstMinutes35d / activeUsers35dCount)

  return (
    <PanelDataBoundary
      loading={loading && displayUsers.length === 0}
      error={error}
      onRetry={onReloadBase}
    >
      <div className="space-y-4">
        {/* Top Pure User Identity, Online Activity & Security KPI Strip (Zero Cash / VND Clutter!) */}
        <CobaltPanel className="admin-stagger-enter grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-[#E2E8F0]">
          <div className="p-4">
            <div className="text-[12px] font-medium text-[#475569]">Tổng Tài Khoản Người Dùng</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-[23px] font-bold font-mono tabular-nums text-[#0F172A]">
                {summary?.totalUsers ?? displayUsers.length}
              </span>
              <span className="text-[11.5px] font-mono text-[#0E856F]">
                {summary?.activeUsers ?? displayUsers.filter((u) => u.status === "ACTIVE").length} đang mở
              </span>
            </div>
            <div className="mt-1 text-[11.5px] text-[#64748B]">
              {investorCount} Nhà đầu tư · {adminRoleCount} Quản trị · {systemFundCount} Quỹ/Replay
            </div>
          </div>

          <div className="p-4">
            <div className="text-[12px] font-medium text-[#475569]">Mức Độ Online & Phiên Hoạt Động</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-[23px] font-bold font-mono tabular-nums text-[#1E56D9]">
                {activity?.activeLast7dUsers ?? summary?.activeLast7dUsers ?? 0}
              </span>
              <span className="text-[12px] text-[#64748B]">user online 7 ngày</span>
            </div>
            <div className="mt-1 text-[11.5px] text-[#64748B]">
              Hôm nay:{" "}
              <b className="text-[#0E856F]">
                {activity?.activeTodayUsers ?? summary?.activeTodayUsers ?? 0} user
              </b>{" "}
              · {(activity?.totalSessions35d ?? summary?.totalSessions35d ?? 0).toLocaleString("vi-VN")} phiên (35d)
            </div>
          </div>

          <div className="p-4">
            <div className="text-[12px] font-medium text-[#475569]">Tổng Thời Gian Online (35 Ngày)</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-[22px] font-bold font-mono tabular-nums text-[#0F172A]">
                ~{fmtDurationMin(totalEstMinutes35d)}
              </span>
            </div>
            <div className="mt-1 text-[11.5px] text-[#64748B]">
              Trung bình ~{fmtDurationMin(avgMinutesPerActiveUser)} / tài khoản có tương tác
            </div>
          </div>

          <div className="p-4">
            <div className="text-[12px] font-medium text-[#475569]">Bảo Mật MFA & Thiết Bị Mở</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="text-[23px] font-bold font-mono tabular-nums text-[#0F172A]">
                {mfaEnrolledCount}
              </span>
              <span className="text-[12px] text-[#64748B]">
                MFA · {(summary?.activeRefreshTokens ?? 0).toLocaleString("vi-VN")} phiên JWT
              </span>
            </div>
            <div className="mt-1 text-[11.5px] text-[#64748B]">
              {summary?.suspendedOrLockedUsers ?? 0} tài khoản đang bị Khóa / Đình chỉ
            </div>
          </div>
        </CobaltPanel>

        {/* User Online/Activity Heatmap Matrix (35 Days) + 24-Hour Online Rhythm & Account Structure */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left 8 Cols: Per-User x 35-Day Daily Online Time Heatmap */}
          <CobaltPanel className="admin-stagger-enter lg:col-span-8 p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2 pb-2.5 border-b border-[#E2E8F0]">
              <div>
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-[#1E56D9]" />
                  <h3 className="text-[14px] font-semibold text-[#0F172A]">
                    Bản Đồ Nhiệt Thời Gian Online & Hoạt Động Theo Ngày (35 Ngày Gần Nhất)
                  </h3>
                </div>
                <p className="text-[11.5px] text-[#64748B] mt-0.5">
                  Đo thời lượng phiên tương tác thực tế của từng tài khoản theo từng ngày · Bấm vào tên người dùng để lọc khung giờ bên phải
                </p>
              </div>

              {/* 5-Stop Cobalt Intensity Legend */}
              <div className="flex items-center gap-1.5 text-[10.5px] font-mono text-[#64748B] shrink-0">
                <span>0p</span>
                {[
                  { c: "#F1F5F9", lbl: "0 phút" },
                  { c: "#DBEAFE", lbl: "1–15 phút" },
                  { c: "#93C5FD", lbl: "16–45 phút" },
                  { c: "#3B82F6", lbl: "46–120 phút" },
                  { c: "#1E56D9", lbl: "> 120 phút" },
                ].map((lv) => (
                  <span
                    key={lv.c}
                    title={lv.lbl}
                    style={{ backgroundColor: lv.c }}
                    className="w-3 h-3 rounded-[2.5px] border border-[#CBD5E1]/70 inline-block"
                  />
                ))}
                <span>&gt;2g</span>
              </div>
            </div>

            {!activity || activity.userRows.length === 0 ? (
              <div className="py-10 text-center text-[12.5px] text-[#64748B]">
                Đang tổng hợp ma trận thời gian hoạt động của người dùng…
              </div>
            ) : (
              <div className="space-y-2">
                <div className="overflow-x-auto pb-1">
                  <div className="min-w-[640px] space-y-1">
                    {/* Date Axis Header */}
                    <div className="grid grid-cols-[164px_1fr_88px] items-center gap-2.5 text-[10px] font-mono text-[#64748B] pb-0.5">
                      <span>Tài khoản</span>
                      <div
                        style={{
                          gridTemplateColumns: `repeat(${activity.dateColumns.length}, minmax(0, 1fr))`,
                        }}
                        className="grid gap-[2px]"
                      >
                        {activity.dateColumns.map((d, idx) => {
                          const showTick =
                            idx === 0 ||
                            idx === activity.dateColumns.length - 1 ||
                            idx % 7 === 0
                          return (
                            <span
                              key={`hd-${d}`}
                              className="text-center leading-none whitespace-nowrap overflow-visible"
                            >
                              {showTick ? d.slice(5) : ""}
                            </span>
                          )
                        })}
                      </div>
                      <span className="text-right">35 ngày</span>
                    </div>

                    {/* Per-User Heatmap Rows */}
                    <div className="space-y-1 max-h-[250px] overflow-y-auto pr-0.5">
                      {activity.userRows.map((row) => {
                        const isSelected = inspectedActivityUserId === row.userId
                        return (
                          <div
                            key={row.userId}
                            className={`grid grid-cols-[164px_1fr_88px] items-center gap-2.5 py-1 px-1.5 rounded-[5px] transition-colors ${
                              isSelected ? "bg-[#EFF4FF] ring-1 ring-[#BFDBFE]" : "hover:bg-[#F8FAFC]"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setInspectedActivityUserId((cur) =>
                                  cur === row.userId ? null : row.userId,
                                )
                              }
                              className="text-left min-w-0 flex items-center gap-1.5"
                              title={`${row.displayName} (${row.emailMask}) — Bấm để xem nhịp độ 24h`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                  row.activeDays35d > 0 ? "bg-[#0E856F]" : "bg-[#CBD5E1]"
                                }`}
                              />
                              <span className="text-[11.5px] font-medium text-[#0F172A] truncate">
                                {row.displayName}
                              </span>
                            </button>

                            <div
                              style={{
                                gridTemplateColumns: `repeat(${row.cells.length}, minmax(0, 1fr))`,
                              }}
                              className="grid gap-[2px]"
                            >
                              {row.cells.map((cell) => (
                                <button
                                  key={`${row.userId}-${cell.date}`}
                                  type="button"
                                  aria-label={`${row.displayName} ngày ${cell.date}: ${cell.minutes} phút, ${cell.events} tương tác`}
                                  onClick={() =>
                                    setInspectedActivityUserId((cur) =>
                                      cur === row.userId ? null : row.userId,
                                    )
                                  }
                                  onPointerEnter={() =>
                                    setHoveredHeatCell({
                                      displayName: row.displayName,
                                      date: cell.date,
                                      minutes: cell.minutes,
                                      events: cell.events,
                                    })
                                  }
                                  onPointerLeave={() => setHoveredHeatCell(null)}
                                  style={{ backgroundColor: cobaltHeatFillForMinutes(cell.minutes) }}
                                  className="h-[17px] rounded-[2.5px] border border-[#E2E8F0]/80 transition-transform duration-100 hover:scale-125 hover:z-10 hover:border-[#0F172A]"
                                />
                              ))}
                            </div>

                            <div className="font-mono tabular-nums text-right text-[10.5px] text-[#334155] whitespace-nowrap">
                              <b>{row.activeDays35d}d</b> · {fmtDurationMin(row.totalMinutes35d)}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </div>

                {/* Live Hover / Selected User Readout Bar */}
                <div className="px-3 py-2 rounded-[5px] bg-[#F8FAFC] border border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
                  {hoveredHeatCell ? (
                    <div className="font-mono text-[#0F172A] flex flex-wrap items-center gap-2">
                      <StatusBadge tone="cobalt">{hoveredHeatCell.date}</StatusBadge>
                      <b>{hoveredHeatCell.displayName}</b>
                      <span>·</span>
                      <span className="text-[#1E56D9] font-semibold">
                        Ước tính online: ~{fmtDurationMin(hoveredHeatCell.minutes)}
                      </span>
                      <span className="text-[#64748B]">
                        ({hoveredHeatCell.events} thao tác ghi nhận)
                      </span>
                    </div>
                  ) : selectedActivityRow ? (
                    <div className="flex flex-wrap items-center gap-2 text-[#0F172A]">
                      <StatusBadge tone="good">Đang lọc nhịp độ 24h</StatusBadge>
                      <b>{selectedActivityRow.displayName}</b>
                      <span className="font-mono text-[#475569]">
                        ({selectedActivityRow.activeDays35d} ngày online · ~
                        {fmtDurationMin(selectedActivityRow.totalMinutes35d)})
                      </span>
                    </div>
                  ) : (
                    <span className="text-[#64748B]">
                      Rê chuột vào từng ô ngày để soi số phút online & số thao tác · Bấm tên người dùng để phân tích giờ hoạt động
                    </span>
                  )}

                  {selectedActivityRow && (
                    <div className="flex items-center gap-1.5">
                      <CobaltButton
                        variant="secondary"
                        size="sm"
                        onClick={() => void openUser360(selectedActivityRow.userId)}
                      >
                        Mở Hồ sơ 360°
                      </CobaltButton>
                      <CobaltButton
                        variant="ghost"
                        size="sm"
                        onClick={() => setInspectedActivityUserId(null)}
                      >
                        Bỏ lọc
                      </CobaltButton>
                    </div>
                  )}
                </div>

                <table className="sr-only">
                  <caption>Thời gian hoạt động ước tính theo người dùng trong 35 ngày</caption>
                  <thead>
                    <tr>
                      <th>Người dùng</th>
                      <th>Số ngày online</th>
                      <th>Tổng phút ước tính</th>
                      <th>Tổng thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activity.userRows.map((r) => (
                      <tr key={`sr-ua-${r.userId}`}>
                        <td>{r.displayName}</td>
                        <td>{r.activeDays35d}</td>
                        <td>{r.totalMinutes35d}</td>
                        <td>{r.totalEvents35d}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CobaltPanel>

          {/* Right 4 Cols: 24-Hour Intraday Online Profile + User Role Composition */}
          <CobaltPanel className="admin-stagger-enter lg:col-span-4 p-4 flex flex-col justify-between space-y-4">
            <div className="space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-[#1E56D9] shrink-0" />
                    <h3 className="text-[13.5px] font-semibold text-[#0F172A] truncate">
                      Khung Giờ Online (00h–23h ICT)
                    </h3>
                  </div>
                  <p className="text-[11.5px] text-[#64748B] truncate">
                    {selectedActivityRow
                      ? `Riêng tài khoản: ${selectedActivityRow.displayName}`
                      : "Tổng hợp toàn bộ người dùng (35 ngày)"}
                  </p>
                </div>
                {peakHourIndex !== null && (
                  <StatusBadge tone="cobalt">
                    Đỉnh: {String(peakHourIndex).padStart(2, "0")}h
                  </StatusBadge>
                )}
              </div>

              {/* Clean 4 Band x 6 Hour Intraday Heat Matrix */}
              <div className="space-y-1.5 pt-1">
                {(
                  [
                    { label: "Đêm 00–05h", start: 0 },
                    { label: "Sáng 06–11h", start: 6 },
                    { label: "Chiều 12–17h", start: 12 },
                    { label: "Tối 18–23h", start: 18 },
                  ] as const
                ).map((band) => (
                  <div
                    key={band.label}
                    className="grid grid-cols-[76px_1fr] items-center gap-2 text-[10.5px]"
                  >
                    <span className="font-mono text-[#64748B] whitespace-nowrap">{band.label}</span>
                    <div className="grid grid-cols-6 gap-1">
                      {[0, 1, 2, 3, 4, 5].map((offset) => {
                        const hr = band.start + offset
                        const count = activeHourlyProfile[hr] ?? 0
                        const ratio = count > 0 ? count / maxHourlyCount : 0
                        const bg =
                          count === 0
                            ? "#F1F5F9"
                            : ratio <= 0.25
                              ? "#DBEAFE"
                              : ratio <= 0.55
                                ? "#93C5FD"
                                : ratio <= 0.8
                                  ? "#3B82F6"
                                  : "#1E56D9"
                        const darkText = ratio > 0.55
                        return (
                          <div
                            key={hr}
                            onPointerEnter={() => setHoveredHourSlot({ hour: hr, count })}
                            onPointerLeave={() => setHoveredHourSlot(null)}
                            style={{ backgroundColor: bg }}
                            className={`h-6 rounded-[3.5px] border border-[#E2E8F0] grid place-items-center font-mono text-[10px] transition-transform hover:scale-105 ${
                              darkText ? "text-white font-semibold" : "text-[#475569]"
                            }`}
                            title={`${String(hr).padStart(2, "0")}:00 ICT — ${count} thao tác`}
                          >
                            {String(hr).padStart(2, "0")}h
                          </div>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>

              <div className="text-[11px] font-mono text-[#475569] min-h-[18px]">
                {hoveredHourSlot
                  ? `Khung ${String(hoveredHourSlot.hour).padStart(2, "0")}:00–${String(hoveredHourSlot.hour).padStart(2, "0")}:59 ICT: ${hoveredHourSlot.count} sự kiện hoạt động`
                  : "Rê chuột vào ô giờ để xem mật độ tương tác"}
              </div>
            </div>

            {/* Bottom: User Population Composition */}
            <div className="pt-3 border-t border-[#E2E8F0] space-y-2.5">
              <div className="text-[12.5px] font-semibold text-[#0F172A]">
                Cơ Cấu Phân Nhóm Định Danh
              </div>

              <div className="flex h-4 rounded-[4px] overflow-hidden gap-[2px]">
                {[
                  { label: "Nhà đầu tư", count: investorCount, color: "#1E56D9" },
                  { label: "Quản trị viên", count: adminRoleCount, color: "#0E856F" },
                  { label: "Quỹ AI & Replay", count: systemFundCount, color: "#7E3AF2" },
                ]
                  .filter((x) => x.count > 0)
                  .map((seg) => (
                    <div
                      key={seg.label}
                      style={{ flex: seg.count, backgroundColor: seg.color }}
                      title={`${seg.label}: ${seg.count} tài khoản`}
                    />
                  ))}
              </div>

              <div className="grid grid-cols-3 gap-2 text-[11px]">
                <div>
                  <div className="font-mono font-bold text-[14px] text-[#0F172A]">{investorCount}</div>
                  <span className="inline-flex items-center gap-1 text-[#475569]">
                    <i className="w-2 h-2 rounded-[2px] bg-[#1E56D9]" />
                    Nhà đầu tư
                  </span>
                </div>
                <div className="pl-2 border-l border-[#E2E8F0]">
                  <div className="font-mono font-bold text-[14px] text-[#0F172A]">{adminRoleCount}</div>
                  <span className="inline-flex items-center gap-1 text-[#475569]">
                    <i className="w-2 h-2 rounded-[2px] bg-[#0E856F]" />
                    Quản trị
                  </span>
                </div>
                <div className="pl-2 border-l border-[#E2E8F0]">
                  <div className="font-mono font-bold text-[14px] text-[#0F172A]">{systemFundCount}</div>
                  <span className="inline-flex items-center gap-1 text-[#475569]">
                    <i className="w-2 h-2 rounded-[2px] bg-[#7E3AF2]" />
                    Quỹ/Replay
                  </span>
                </div>
              </div>

              <table className="sr-only">
                <caption>Cơ cấu nhóm tài khoản người dùng</caption>
                <thead>
                  <tr>
                    <th>Nhóm</th>
                    <th>Số lượng</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Nhà đầu tư</td>
                    <td>{investorCount}</td>
                  </tr>
                  <tr>
                    <td>Quản trị viên</td>
                    <td>{adminRoleCount}</td>
                  </tr>
                  <tr>
                    <td>Quỹ AI & Replay</td>
                    <td>{systemFundCount}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </CobaltPanel>
        </div>

        {/* Sub-Navigation Bar (Strictly User Directory & User Community Moderation — Zero Orders Here!) */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-[6px] bg-white border border-[#E2E8F0] p-1 gap-1">
            {(
              [
                { id: "directory", label: `Danh bạ & Hồ sơ Người dùng 360° (${displayUsers.length})` },
                {
                  id: "moderation",
                  label: `Bài viết & Bình luận Người dùng (${
                    (initialOms?.communityPosts.length ?? 0) +
                    (initialOms?.communityComments.length ?? 0)
                  })`,
                },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`h-8 px-3 rounded-[5px] text-[12.5px] font-medium transition-colors ${
                  subTab === t.id
                    ? "bg-[#1E56D9] text-white"
                    : "text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <CobaltButton variant="secondary" size="sm" onClick={() => void refreshAll()}>
              <RefreshCw className={`w-3.5 h-3.5 ${filtering ? "animate-spin" : ""}`} />
              Làm mới dữ liệu
            </CobaltButton>
            {canManage && (
              <CobaltButton variant="cobalt" size="sm" onClick={() => setCreateOpen(true)}>
                <Plus className="w-3.5 h-3.5" />
                Tạo tài khoản mới
              </CobaltButton>
            )}
          </div>
        </div>

        {/* One-time Provisioned Admin TOTP Banner */}
        {provisionedSecret && (
          <CobaltPanel className="p-4 border-[#1E56D9] bg-[#EFF4FF]/60 space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[13px] font-semibold text-[#1E56D9]">
                  Khóa TOTP khởi tạo một lần cho tài khoản Quản trị viên ({provisionedSecret.emailMask})
                </div>
                <p className="text-[12px] text-[#334155]">
                  Sao chép và bàn giao qua kênh nội bộ bảo mật ngay lập tức. Khóa này được mã hóa AES-256-GCM trong DB và sẽ không hiển thị lại.
                </p>
              </div>
              <CobaltButton variant="ghost" size="sm" onClick={() => setProvisionedSecret(null)}>
                Đã lưu · Đóng
              </CobaltButton>
            </div>
            <div className="p-2.5 rounded-[5px] bg-white border border-[#BFDBFE] font-mono text-[12px] text-[#0F172A] space-y-1 break-all">
              <div>Secret Base32 : {provisionedSecret.totpSecretBase32}</div>
              <div className="text-[11px] text-[#475569]">URI: {provisionedSecret.otpauthUri}</div>
            </div>
          </CobaltPanel>
        )}

        {/* SUB-TAB 1: RICH USER DIRECTORY & 360 INSPECTOR TRIGGER */}
        {subTab === "directory" && (
          <CobaltPanel refreshing={filtering} className="p-4 space-y-3.5">
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void runDirectoryQuery()
              }}
              className="grid grid-cols-1 md:grid-cols-12 gap-2.5 pb-3 border-b border-[#E2E8F0]"
            >
              <div className="md:col-span-5 relative">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Tìm theo Họ tên, Email hoặc UUID tài khoản…"
                  className="w-full h-8 pl-8 pr-3 rounded-[5px] border border-[#CBD5E1] text-[12.5px] focus:outline-none focus:border-[#1E56D9]"
                />
              </div>

              <CobaltSelect
                ariaLabel="Lọc theo phân loại tài khoản"
                size="sm"
                value={accountKind}
                onChange={(nextVal) => {
                  const next = nextVal as "all" | "human" | "system_replay"
                  setAccountKind(next)
                  void runDirectoryQuery({ kind: next })
                }}
                options={[
                  { value: "all", label: "Mọi phân loại", tone: "cobalt" },
                  { value: "human", label: "Nhà đầu tư & Admin", tone: "good" },
                  { value: "system_replay", label: "Quỹ AI & Replay", tone: "neutral" },
                ]}
                className="md:col-span-2"
              />

              <CobaltSelect
                ariaLabel="Lọc theo vai trò"
                size="sm"
                value={roleFilter}
                onChange={(nextRole) => {
                  setRoleFilter(nextRole)
                  void runDirectoryQuery({ role: nextRole })
                }}
                options={[
                  { value: "ALL", label: "Mọi vai trò", tone: "cobalt" },
                  ...ALL_ROLES.map((r) => ({
                    value: r,
                    label: r,
                    tone: (r === "USER" ? "neutral" : "cobalt") as "neutral" | "cobalt",
                  })),
                ]}
                className="md:col-span-2"
              />

              <CobaltSelect
                ariaLabel="Lọc theo trạng thái"
                size="sm"
                value={statusFilter}
                onChange={(nextSt) => {
                  setStatusFilter(nextSt)
                  void runDirectoryQuery({ status: nextSt })
                }}
                options={[
                  { value: "ALL", label: "Mọi trạng thái", tone: "cobalt" },
                  { value: "ACTIVE", label: "ACTIVE (Hoạt động)", tone: "good" },
                  { value: "SUSPENDED", label: "SUSPENDED (Đình chỉ)", tone: "warn" },
                  { value: "LOCKED", label: "LOCKED (Khóa cứng)", tone: "crit" },
                ]}
                className="md:col-span-2"
              />

              <CobaltButton type="submit" variant="cobalt" size="sm" className="md:col-span-1">
                Lọc
              </CobaltButton>
            </form>

            <div className="overflow-x-auto">
              <table className="w-full text-[12px] border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-left text-[10.5px] font-semibold text-[#64748B] uppercase">
                    <th className="py-2 pr-2.5">Người dùng & Định danh</th>
                    <th className="py-2 px-2">Vai trò & Trạng thái</th>
                    <th className="py-2 px-2 whitespace-nowrap">Thời gian Online (35d)</th>
                    <th className="py-2 px-2 whitespace-nowrap">Tương tác Hồ sơ</th>
                    <th className="py-2 px-2 whitespace-nowrap">Quota AI / ngày</th>
                    <th className="py-2 px-2 whitespace-nowrap">Phiên JWT & Truy cập</th>
                    <th className="py-2 pl-2 text-right whitespace-nowrap sticky right-0 bg-white">
                      Điều hành nhanh
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {displayUsers.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-[#64748B]">
                        Không có tài khoản nào khớp bộ lọc hiện tại.
                      </td>
                    </tr>
                  ) : (
                    displayUsers.map((u) => {
                      const quotaPct =
                        u.aiDailyTokenQuota > 0
                          ? Math.min(100, Math.round((u.usedTokensToday / u.aiDailyTokenQuota) * 100))
                          : 0
                      const userAct = activityByUserMap.get(u.id)
                      const recent14Cells = userAct ? userAct.cells.slice(-14) : []
                      const activeDays = u.activeDays35d ?? userAct?.activeDays35d ?? 0
                      const estMinutes =
                        u.estimatedOnlineMinutes35d ?? userAct?.totalMinutes35d ?? 0
                      const lastSeen = u.lastSeenAt ?? userAct?.lastSeenAt ?? u.lastLoginAt

                      return (
                        <tr
                          key={u.id}
                          onClick={() => void openUser360(u.id)}
                          className="group hover:bg-[#F8FAFC] cursor-pointer transition-colors"
                        >
                          <td className="py-2.5 pr-2.5 max-w-[250px]">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold text-[#0F172A] truncate max-w-[185px]">
                                {u.displayName || "Chưa đặt tên hiển thị"}
                              </span>
                              {u.accountType === "MULTI_AGENT_FUND" && (
                                <StatusBadge tone="cobalt">QUỸ 12 AGENTS</StatusBadge>
                              )}
                              {u.accountType === "SYSTEM_REPLAY" && (
                                <StatusBadge tone="neutral">REPLAY</StatusBadge>
                              )}
                            </div>
                            <div className="font-mono text-[11px] text-[#475569] truncate mt-0.5">
                              {unmaskedEmails[u.id] ?? u.emailMask}{" "}
                              <span className="text-[#94A3B8]">· {u.id.slice(0, 8)}</span>
                            </div>
                          </td>

                          <td className="py-2.5 px-2 whitespace-nowrap">
                            <div className="flex items-center gap-1">
                              <StatusBadge tone={u.role === "USER" ? "neutral" : "cobalt"}>
                                {u.role}
                              </StatusBadge>
                              <StatusBadge
                                tone={
                                  u.status === "ACTIVE"
                                    ? "good"
                                    : u.status === "SUSPENDED"
                                      ? "warn"
                                      : "crit"
                                }
                              >
                                {u.status}
                              </StatusBadge>
                            </div>
                            {u.mfaMethods.length > 0 && (
                              <div className="text-[10px] font-mono text-[#0E856F] mt-0.5">
                                MFA: {u.mfaMethods.join("+")}
                              </div>
                            )}
                          </td>

                          <td className="py-2.5 px-2 whitespace-nowrap">
                            <div className="font-mono tabular-nums text-[11.5px] text-[#0F172A]">
                              <b>{activeDays}</b> ngày ·{" "}
                              <span className="text-[#1E56D9] font-semibold">
                                ~{fmtDurationMin(estMinutes)}
                              </span>
                            </div>
                            {recent14Cells.length > 0 && (
                              <div className="mt-1 flex items-center gap-[2px]" title="Nhịp online 14 ngày gần nhất">
                                {recent14Cells.map((c) => (
                                  <span
                                    key={c.date}
                                    style={{ backgroundColor: cobaltHeatFillForMinutes(c.minutes) }}
                                    className="w-2 h-2 rounded-[1.5px] border border-[#CBD5E1]/60 inline-block"
                                  />
                                ))}
                              </div>
                            )}
                          </td>

                          <td className="py-2.5 px-2 text-[11px] font-mono tabular-nums text-[#334155] whitespace-nowrap">
                            <div>
                              <b>{u.sessionsCount}</b> phiên chat · <b>{u.watchlistsCount ?? 0}</b> watchlist
                            </div>
                            <div className="text-[#64748B]">
                              {u.alertsCount ?? 0} cảnh báo · {u.postsCount ?? 0} bài đăng
                            </div>
                          </td>

                          <td className="py-2.5 px-2 w-[120px]">
                            <div className="flex justify-between font-mono tabular-nums text-[10.5px] text-[#475569] whitespace-nowrap">
                              <span>{u.usedTokensToday.toLocaleString("vi-VN")}</span>
                              <span>/ {(u.aiDailyTokenQuota / 1000).toFixed(0)}K</span>
                            </div>
                            <div className="mt-1 h-1.5 rounded-full bg-[#EEF2F7] overflow-hidden">
                              <div
                                style={{ width: `${quotaPct}%` }}
                                className={`h-full rounded-full ${
                                  quotaPct >= 90 ? "bg-[#C43658]" : "bg-[#1E56D9]"
                                }`}
                              />
                            </div>
                          </td>

                          <td className="py-2.5 px-2 text-[11px] text-[#475569] whitespace-nowrap">
                            <div className="font-mono tabular-nums">
                              <b>{u.activeRefreshTokensCount ?? 0}</b> phiên mở
                            </div>
                            <div className="text-[10.5px] text-[#64748B]">
                              {lastSeen ? fmtDateTime(lastSeen) : `Mở TK: ${fmtDateTime(u.createdAt)}`}
                            </div>
                          </td>

                          <td
                            className="py-2.5 pl-2 text-right whitespace-nowrap space-x-1 sticky right-0 bg-white group-hover:bg-[#F8FAFC]"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {canUnmask && !unmaskedEmails[u.id] && (
                              <CobaltButton
                                variant="secondary"
                                size="sm"
                                title="Giải mã Email PII (có ghi sổ cái SHA-256)"
                                onClick={async () => {
                                  const res = await adminApi.unmaskUserPii(
                                    u.id,
                                    "Tra cứu định danh hỗ trợ vận hành trên Danh bạ IAM.",
                                  )
                                  setUnmaskedEmails((prev) => ({ ...prev, [u.id]: res.email }))
                                  onNotify(`Đã mở che PII (còn ${res.remainingHourlyUnmasks} lượt/giờ)`)
                                }}
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </CobaltButton>
                            )}
                            {canManage && u.id !== session.userId && (
                              <CobaltButton
                                variant={u.status === "ACTIVE" ? "danger" : "secondary"}
                                size="sm"
                                title={
                                  u.status === "ACTIVE"
                                    ? "Đình chỉ nhanh tài khoản"
                                    : "Kích hoạt lại tài khoản"
                                }
                                onClick={() => {
                                  const nextStatus = u.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE"
                                  const body = {
                                    status: nextStatus,
                                    revokeSessions: true,
                                    reason: `Chuyển trạng thái sang ${nextStatus} từ Danh bạ IAM.`,
                                  }
                                  onRequestStepUp({
                                    actionType: "IAM_USER_UPDATE",
                                    summary: `${nextStatus === "SUSPENDED" ? "Đình chỉ" : "Mở khóa"} ${u.displayName || u.emailMask}`,
                                    payload: { id: u.id, ...body },
                                    execute: async (token) => {
                                      await adminApi.updateUser(u.id, body, token)
                                      onNotify(`Đã chuyển ${u.emailMask} → ${nextStatus}`)
                                      await refreshAll()
                                    },
                                  })
                                }}
                              >
                                {u.status === "ACTIVE" ? (
                                  <Lock className="w-3.5 h-3.5" />
                                ) : (
                                  <Unlock className="w-3.5 h-3.5" />
                                )}
                              </CobaltButton>
                            )}
                            <CobaltButton
                              variant="cobalt"
                              size="sm"
                              onClick={() => void openUser360(u.id)}
                            >
                              <UserCog className="w-3.5 h-3.5" />
                              Hồ sơ 360°
                            </CobaltButton>
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>

            {nextCursor && (
              <div className="pt-2 border-t border-[#E2E8F0] flex justify-center">
                <CobaltButton
                  variant="secondary"
                  size="sm"
                  onClick={() => void runDirectoryQuery({ appendCursor: nextCursor })}
                >
                  Tải thêm tài khoản tiếp theo (Keyset Cursor)
                </CobaltButton>
              </div>
            )}
          </CobaltPanel>
        )}

        {/* SUB-TAB 2: COMMUNITY MODERATION (USER POSTS & COMMENTS) */}
        {subTab === "moderation" && (
          <CobaltPanel className="p-4 space-y-3">
            <div>
              <h3 className="text-[14.5px] font-semibold text-[#0F172A]">
                Kiểm duyệt Nội dung Cộng đồng (posts & comments)
              </h3>
              <p className="text-[12px] text-[#64748B]">
                Nhấn và giữ 1,4 giây để gỡ bỏ bài đăng hoặc bình luận vi phạm quy tắc đầu tư / thao túng mã cổ phiếu
              </p>
            </div>
            {(initialOms?.communityPosts.length ?? 0) === 0 &&
            (initialOms?.communityComments.length ?? 0) === 0 ? (
              <div className="py-8 text-center text-[12.5px] text-[#64748B]">
                Hiện chưa có bài viết hoặc bình luận cộng đồng nào cần xử lý.
              </div>
            ) : (
              <div className="divide-y divide-[#E2E8F0]">
                {(initialOms?.communityPosts ?? []).map((p) => (
                  <div key={p.id} className="py-3 flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-[12px]">
                        <StatusBadge tone="cobalt">POST</StatusBadge>
                        <span className="font-semibold">{p.authorName || p.authorMask}</span>
                        <span className="text-[#64748B] font-mono">{fmtDateTime(p.createdAt)}</span>
                      </div>
                      <p className="text-[12.5px] text-[#334155]">{p.content}</p>
                    </div>
                    {session.permissions.includes("community:moderate") && (
                      <HoldToConfirmButton
                        label="Giữ · Gỡ bài"
                        variant="danger"
                        onConfirm={async () => {
                          await adminApi.removeCommunityContent(
                            "post",
                            p.id,
                            "Gỡ nội dung vi phạm tiêu chuẩn cộng đồng.",
                          )
                          onNotify("Đã gỡ bài viết và ghi sổ cái kiểm toán")
                          await refreshAll()
                        }}
                      />
                    )}
                  </div>
                ))}
              </div>
            )}
          </CobaltPanel>
        )}
      </div>

      {/* CREATE NEW USER / ADMIN MODAL */}
      {createOpen && (
        <CreateUserModal
          isSuperAdmin={isSuperAdmin}
          onClose={() => setCreateOpen(false)}
          onRequestStepUp={onRequestStepUp}
          onCreated={async (res) => {
            setCreateOpen(false)
            if (res.totpSecretBase32 && res.otpauthUri) {
              setProvisionedSecret({
                emailMask: res.emailMask,
                totpSecretBase32: res.totpSecretBase32,
                otpauthUri: res.otpauthUri,
              })
            }
            onNotify(`Đã khởi tạo tài khoản ${res.displayName || res.emailMask} (${res.role})`)
            await refreshAll()
          }}
        />
      )}

      {/* WIDE SLIDE-OVER USER 360° COMMAND DRAWER */}
      {selectedUserId && (
        <User360CommandDrawer
          session={session}
          userId={selectedUserId}
          dossier={dossier}
          loading={dossierLoading}
          error={dossierErr}
          unmaskedEmail={unmaskedEmails[selectedUserId] ?? null}
          onUnmasked={(email, rem) => {
            setUnmaskedEmails((prev) => ({ ...prev, [selectedUserId]: email }))
            onNotify(`Đã giải mã Email PII (còn ${rem} lượt/giờ)`)
          }}
          onClose={() => {
            setSelectedUserId(null)
            setDossier(null)
          }}
          onJumpToOrders={
            onOpenUserOrders
              ? () => {
                  const uid = selectedUserId
                  setSelectedUserId(null)
                  setDossier(null)
                  onOpenUserOrders(uid)
                }
              : undefined
          }
          onJumpToTokens={
            onOpenUserTokens
              ? () => {
                  const uid = selectedUserId
                  setSelectedUserId(null)
                  setDossier(null)
                  onOpenUserTokens(uid)
                }
              : undefined
          }
          onRequestStepUp={onRequestStepUp}
          onMutated={async (msg, deleted) => {
            onNotify(msg)
            if (deleted) {
              setSelectedUserId(null)
              setDossier(null)
            }
            await refreshAll()
          }}
        />
      )}
    </PanelDataBoundary>
  )
}

// ── Modal: Create User / Admin Account ──────────────────────────────────────

function CreateUserModal({
  isSuperAdmin,
  onClose,
  onRequestStepUp,
  onCreated,
}: {
  isSuperAdmin: boolean
  onClose: () => void
  onRequestStepUp: (cfg: StepUpTriggerPayload) => void
  onCreated: (res: Awaited<ReturnType<typeof adminApi.createUser>>) => Promise<void>
}) {
  const [email, setEmail] = useState("")
  const [displayName, setDisplayName] = useState("")
  const [password, setPassword] = useState("Invest@2026#Secure")
  const [role, setRole] = useState<string>("USER")
  const [cashBalance, setCashBalance] = useState(1_000_000_000)
  const [aiQuota, setAiQuota] = useState(250_000)
  const [reason, setReason] = useState("Khởi tạo tài khoản mới từ Bảng điều hành Quản trị viên.")

  const generateStrongPass = () => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%"
    let out = "AI#"
    for (let i = 0; i < 13; i++) {
      out += chars[Math.floor(Math.random() * chars.length)]
    }
    setPassword(out)
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Tạo tài khoản mới"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0F172A]/35 backdrop-blur-[2px]"
    >
      <div className="w-full max-w-lg bg-white border border-[#CBD5E1] rounded-[8px] shadow-2xl p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-3">
          <div>
            <h3 className="text-[15px] font-semibold text-[#0F172A]">
              Khởi tạo Tài khoản Người dùng / Quản trị viên Mới
            </h3>
            <p className="text-[12px] text-[#64748B]">
              Tự động băm bcrypt-12, cấp vốn VND mô phỏng và ghi khối kiểm toán SHA-256
            </p>
          </div>
          <CobaltButton variant="ghost" size="sm" onClick={onClose}>
            <X className="w-4 h-4" />
          </CobaltButton>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            const body = {
              email: email.trim().toLowerCase(),
              displayName: displayName.trim(),
              password,
              role,
              status: "ACTIVE" as const,
              cashBalance,
              aiDailyTokenQuota: aiQuota,
              enrollInitialTotp: role !== "USER",
              reason: reason.trim(),
            }
            onRequestStepUp({
              actionType: "IAM_USER_CREATE",
              summary: `Tạo tài khoản ${body.email} (${body.role})`,
              payload: {
                email: body.email,
                role: body.role,
                cashBalance: body.cashBalance,
                aiDailyTokenQuota: body.aiDailyTokenQuota,
              },
              execute: async (token) => {
                const created = await adminApi.createUser(body, token)
                await onCreated(created)
              },
            })
          }}
          className="space-y-3 text-[12.5px]"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block font-medium text-[#334155]">
              Địa chỉ Email đăng nhập
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nhadautu@aiinvest.vn"
                className="mt-1 w-full h-8.5 px-2.5 rounded-[5px] border border-[#CBD5E1]"
              />
            </label>
            <label className="block font-medium text-[#334155]">
              Họ và Tên hiển thị
              <input
                type="text"
                required
                minLength={2}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Nguyễn Văn An"
                className="mt-1 w-full h-8.5 px-2.5 rounded-[5px] border border-[#CBD5E1]"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block font-medium text-[#334155]">
              Mật khẩu khởi tạo (&gt;= 8 ký tự)
              <div className="mt-1 flex gap-1.5">
                <input
                  type="text"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="flex-1 h-8.5 px-2.5 rounded-[5px] border border-[#CBD5E1] font-mono text-[12px]"
                />
                <CobaltButton variant="secondary" size="sm" onClick={generateStrongPass}>
                  Tạo mã
                </CobaltButton>
              </div>
            </label>

            <div className="block font-medium text-[#334155]">
              <div>Vai trò hệ thống (RBAC)</div>
              <CobaltSelect
                ariaLabel="Chọn vai trò hệ thống"
                size="md"
                value={role}
                onChange={(nextR) => setRole(nextR)}
                options={[
                  { value: "USER", label: "USER (Nhà đầu tư)", tone: "neutral" },
                  ...(isSuperAdmin
                    ? ALL_ROLES.filter((r) => r !== "USER").map((r) => ({
                        value: r,
                        label: `${r} (Tự cấp TOTP MFA)`,
                        badge: "MFA",
                        tone: "cobalt" as const,
                      }))
                    : []),
                ]}
                className="mt-1 w-full"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-[#334155]">
                Vốn tiền mặt mô phỏng (VND)
                <input
                  type="number"
                  min={0}
                  step={10_000_000}
                  value={cashBalance}
                  onChange={(e) => setCashBalance(Number(e.target.value))}
                  className="mt-1 w-full h-8.5 px-2.5 rounded-[5px] border border-[#CBD5E1] font-mono"
                />
              </label>
              <div className="mt-1 flex flex-wrap gap-1">
                {[100_000_000, 500_000_000, 1_000_000_000, 5_000_000_000].map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => setCashBalance(v)}
                    className="px-1.5 py-0.5 rounded bg-[#F1F5F9] hover:bg-[#EFF4FF] text-[10.5px] font-mono text-[#334155]"
                  >
                    {fmtCompactVnd(v)}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block font-medium text-[#334155]">
                Hạn mức Token AI / ngày
                <input
                  type="number"
                  min={0}
                  step={50_000}
                  value={aiQuota}
                  onChange={(e) => setAiQuota(Number(e.target.value))}
                  className="mt-1 w-full h-8.5 px-2.5 rounded-[5px] border border-[#CBD5E1] font-mono"
                />
              </label>
              <div className="mt-1 flex flex-wrap gap-1">
                {[100_000, 250_000, 1_000_000, 5_000_000].map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => setAiQuota(q)}
                    className="px-1.5 py-0.5 rounded bg-[#F1F5F9] hover:bg-[#EFF4FF] text-[10.5px] font-mono text-[#334155]"
                  >
                    {(q / 1000).toFixed(0)}K
                  </button>
                ))}
              </div>
            </div>
          </div>

          <label className="block font-medium text-[#334155]">
            Lý do khởi tạo (ghi sổ cái kiểm toán)
            <input
              type="text"
              required
              minLength={6}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="mt-1 w-full h-8.5 px-2.5 rounded-[5px] border border-[#CBD5E1]"
            />
          </label>

          <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0]">
            <CobaltButton variant="secondary" onClick={onClose}>
              Hủy
            </CobaltButton>
            <CobaltButton type="submit" variant="cobalt">
              Xác thực Sudo & Tạo Tài khoản
            </CobaltButton>
          </div>
        </form>
      </div>
    </div>
  )
}

// ── Wide Slide-Over User 360° Command Drawer (6 Deep Operational Tabs) ──────

function User360CommandDrawer({
  session,
  userId,
  dossier,
  loading,
  error,
  unmaskedEmail,
  onUnmasked,
  onClose,
  onJumpToOrders,
  onJumpToTokens,
  onRequestStepUp,
  onMutated,
}: {
  session: AdminSessionInfo
  userId: string
  dossier: User360DossierResponse | null
  loading: boolean
  error: string | null
  unmaskedEmail: string | null
  onUnmasked: (email: string, remaining: number) => void
  onClose: () => void
  onJumpToOrders?: () => void
  onJumpToTokens?: () => void
  onRequestStepUp: (cfg: StepUpTriggerPayload) => void
  onMutated: (msg: string, deleted?: boolean) => Promise<void>
}) {
  const [tab, setTab] = useState<
    "controls" | "portfolio" | "sessions" | "ai" | "watchlists" | "audit"
  >("controls")

  // Edit state initialized lazily when dossier arrives via fallback defaults
  const [editName, setEditName] = useState<string | null>(null)
  const [editRole, setEditRole] = useState<string | null>(null)
  const [editStatus, setEditStatus] = useState<string | null>(null)
  const [editQuota, setEditQuota] = useState<number | null>(null)
  const [editRevoke, setEditRevoke] = useState(false)
  const [editReason, setEditReason] = useState("Cập nhật hồ sơ và quyền hạn từ Hồ sơ 360° IAM.")

  // Cash adjustment state
  const [cashMode, setCashMode] = useState<"ADD" | "SUBTRACT" | "SET">("ADD")
  const [cashAmount, setCashAmount] = useState(100_000_000)
  const [cashReason, setCashReason] = useState("Điều chỉnh hạn mức vốn mô phỏng theo yêu cầu vận hành.")

  // Password reset state
  const [customNewPass, setCustomNewPass] = useState("")
  const [resetReason, setResetReason] = useState("Đặt lại mật khẩu hỗ trợ khôi phục tài khoản người dùng.")
  const [issuedTempPassword, setIssuedTempPassword] = useState<string | null>(null)
  const [copiedPass, setCopiedPass] = useState(false)

  const canManage = session.permissions.includes("iam:manage_user")
  const canUnmask = session.permissions.includes("iam:unmask_pii")
  const isSuperAdmin = session.role === "SUPER_ADMIN"
  const isSelf = session.userId === userId

  const p = dossier?.profile
  const effName = editName ?? p?.displayName ?? ""
  const effRole = editRole ?? p?.role ?? "USER"
  const effStatus = editStatus ?? p?.status ?? "ACTIVE"
  const effQuota = editQuota ?? p?.aiDailyTokenQuota ?? 250_000

  const previewCash = p
    ? cashMode === "ADD"
      ? p.cashBalance + cashAmount
      : cashMode === "SUBTRACT"
        ? p.cashBalance - cashAmount
        : cashAmount
    : 0

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Hồ sơ điều hành người dùng 360 độ"
      className="fixed inset-0 z-40 flex justify-end bg-[#0F172A]/30 backdrop-blur-[2px]"
    >
      <div className="w-full max-w-4xl bg-[#F5F7FB] border-l border-[#CBD5E1] h-full flex flex-col shadow-2xl">
        {/* Sticky Drawer Header */}
        <div className="bg-white border-b border-[#E2E8F0] px-5 py-3.5 flex items-start justify-between gap-3 shrink-0">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-[16px] font-bold text-[#0F172A] truncate">
                {p?.displayName || "Hồ sơ Người dùng 360°"}
              </h2>
              {p && (
                <>
                  <StatusBadge tone={p.role === "USER" ? "neutral" : "cobalt"}>
                    {p.role}
                  </StatusBadge>
                  <StatusBadge
                    tone={
                      p.status === "ACTIVE" ? "good" : p.status === "SUSPENDED" ? "warn" : "crit"
                    }
                  >
                    {p.status}
                  </StatusBadge>
                  {p.isMultiAgentFund && (
                    <StatusBadge tone="cobalt">TÀI KHOẢN QUỸ 12 AGENTS</StatusBadge>
                  )}
                </>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2.5 text-[12px] font-mono text-[#475569]">
              <span>Email: {unmaskedEmail ?? p?.emailMask ?? "…"}</span>
              <span>· ID: {userId}</span>
              {canUnmask && !unmaskedEmail && p && (
                <button
                  type="button"
                  onClick={async () => {
                    const res = await adminApi.unmaskUserPii(
                      userId,
                      "Giải mã Email trong Hồ sơ Người dùng 360°.",
                    )
                    onUnmasked(res.email, res.remainingHourlyUnmasks)
                  }}
                  className="text-[#1E56D9] hover:underline font-sans font-medium"
                >
                  [Hiện Email đầy đủ]
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onJumpToTokens && (
              <CobaltButton variant="secondary" size="sm" onClick={onJumpToTokens}>
                Token AI →
              </CobaltButton>
            )}
            {onJumpToOrders && (
              <CobaltButton variant="secondary" size="sm" onClick={onJumpToOrders}>
                Sổ lệnh →
              </CobaltButton>
            )}
            <CobaltButton variant="secondary" size="sm" onClick={onClose}>
              <X className="w-4 h-4" />
              Đóng (ESC)
            </CobaltButton>
          </div>
        </div>

        {/* 6 Operational Tabs */}
        <div className="bg-white border-b border-[#E2E8F0] px-5 flex items-center gap-1 overflow-x-auto shrink-0">
          {(
            [
              { id: "controls", label: "1. Hồ sơ, Quyền & Cấp vốn" },
              {
                id: "portfolio",
                label: `2. Danh mục & Lệnh (${dossier?.positions.length ?? 0}/${dossier?.orders.length ?? 0})`,
              },
              {
                id: "sessions",
                label: `3. Phiên JWT & MFA (${dossier?.sessions.totalActiveRefreshTokens ?? 0})`,
              },
              {
                id: "ai",
                label: `4. Chat AI & Token (${dossier?.chatSessions.length ?? 0})`,
              },
              {
                id: "watchlists",
                label: `5. Watchlist & Cộng đồng (${dossier?.watchlists.length ?? 0})`,
              },
              {
                id: "audit",
                label: `6. Lịch sử Kiểm toán (${dossier?.auditHistory.length ?? 0})`,
              },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`h-10 px-3 text-[12.5px] font-medium border-b-2 whitespace-nowrap transition-colors ${
                tab === t.id
                  ? "border-[#1E56D9] text-[#1E56D9] font-semibold"
                  : "border-transparent text-[#475569] hover:text-[#0F172A]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Scrollable Drawer Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {loading && (
            <div className="py-12 text-center text-[13px] text-[#475569]">
              Đang tổng hợp Hồ sơ 360° từ PostgreSQL (Danh mục, Sổ lệnh, Phiên JWT, Chat AI & Sổ cái)…
            </div>
          )}

          {error && (
            <CobaltPanel className="p-4 text-[#BE123C] text-[12.5px]">{error}</CobaltPanel>
          )}

          {dossier && p && (
            <>
              {/* One-time Reset Password Banner */}
              {issuedTempPassword && (
                <CobaltPanel className="p-4 border-[#0E856F] bg-[#ECFDF5] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[13px] font-semibold text-[#0E856F]">
                      ✓ Đã đặt lại mật khẩu & thu hồi toàn bộ phiên đăng nhập cũ
                    </span>
                    <CobaltButton
                      variant="ghost"
                      size="sm"
                      onClick={() => setIssuedTempPassword(null)}
                    >
                      Ẩn
                    </CobaltButton>
                  </div>
                  <div className="flex items-center justify-between gap-2 p-2.5 rounded-[5px] bg-white border border-[#A7F3D0] font-mono text-[13px]">
                    <span>Mật khẩu tạm mới: {issuedTempPassword}</span>
                    <CobaltButton
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        navigator.clipboard?.writeText(issuedTempPassword).catch(() => {})
                        setCopiedPass(true)
                        window.setTimeout(() => setCopiedPass(false), 1500)
                      }}
                    >
                      {copiedPass ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedPass ? "Đã chép" : "Sao chép"}
                    </CobaltButton>
                  </div>
                </CobaltPanel>
              )}

              {/* TAB 1: PROFILE, RBAC, QUOTA, CASH & PASSWORD CONTROLS */}
              {tab === "controls" && (
                <div className="space-y-4">
                  {/* Account Summary Strip */}
                  <CobaltPanel className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E8F0]">
                    <div className="p-3.5">
                      <div className="text-[11.5px] text-[#64748B]">Tài sản Ước tính</div>
                      <div className="mt-0.5 font-mono font-bold text-[16px] text-[#0F172A]">
                        {fmtCompactVnd(p.estimatedTotalEquity)}
                      </div>
                      <div className="text-[11px] text-[#64748B]">
                        Tiền: {fmtCompactVnd(p.cashBalance)}
                      </div>
                    </div>
                    <div className="p-3.5">
                      <div className="text-[11.5px] text-[#64748B]">Token AI Hôm nay</div>
                      <div className="mt-0.5 font-mono font-bold text-[16px] text-[#1E56D9]">
                        {p.usedTokensToday.toLocaleString("vi-VN")}
                      </div>
                      <div className="text-[11px] text-[#64748B]">
                        Trần: {p.aiDailyTokenQuota.toLocaleString("vi-VN")} / ngày
                      </div>
                    </div>
                    <div className="p-3.5">
                      <div className="text-[11.5px] text-[#64748B]">Tổng Chi phí AI</div>
                      <div className="mt-0.5 font-mono font-bold text-[16px] text-[#0F172A]">
                        ${p.lifetimeAiCostUsd.toFixed(4)}
                      </div>
                      <div className="text-[11px] text-[#64748B]">
                        {p.lifetimeAiCalls} lượt truy vấn AI
                      </div>
                    </div>
                    <div className="p-3.5">
                      <div className="text-[11.5px] text-[#64748B]">Ngày mở tài khoản</div>
                      <div className="mt-0.5 font-mono font-semibold text-[13px] text-[#0F172A]">
                        {fmtDateTime(p.createdAt)}
                      </div>
                      <div className="text-[11px] text-[#64748B]">
                        Login: {fmtDateTime(p.lastLoginAt)}
                      </div>
                    </div>
                  </CobaltPanel>

                  {/* 1A. Edit Profile, Role, Status & AI Quota */}
                  <CobaltPanel className="p-4 space-y-3.5">
                    <div className="flex items-center justify-between border-b border-[#E2E8F0] pb-2.5">
                      <div>
                        <h3 className="text-[14px] font-semibold text-[#0F172A]">
                          Cập nhật Thông tin Hồ sơ, Phân quyền RBAC & Hạn mức Token AI
                        </h3>
                        <p className="text-[12px] text-[#64748B]">
                          Mọi thay đổi vai trò hoặc khóa tài khoản đều tự động hủy các phiên JWT cũ
                        </p>
                      </div>
                      {!isSelf && canManage && (
                        <div className="flex gap-1.5">
                          {p.status === "ACTIVE" ? (
                            <CobaltButton
                              variant="danger"
                              size="sm"
                              onClick={() => {
                                const body = {
                                  status: "SUSPENDED",
                                  revokeSessions: true,
                                  reason: "Đình chỉ nhanh tài khoản từ Hồ sơ 360°.",
                                }
                                onRequestStepUp({
                                  actionType: "IAM_USER_UPDATE",
                                  summary: `Đình chỉ tài khoản ${p.emailMask}`,
                                  payload: { id: userId, ...body },
                                  execute: async (token) => {
                                    await adminApi.updateUser(userId, body, token)
                                    await onMutated(`Đã đình chỉ ${p.emailMask}`)
                                  },
                                })
                              }}
                            >
                              <Lock className="w-3.5 h-3.5" />
                              Đình chỉ nhanh
                            </CobaltButton>
                          ) : (
                            <CobaltButton
                              variant="cobalt"
                              size="sm"
                              onClick={() => {
                                const body = {
                                  status: "ACTIVE",
                                  reason: "Kích hoạt lại tài khoản từ Hồ sơ 360°.",
                                }
                                onRequestStepUp({
                                  actionType: "IAM_USER_UPDATE",
                                  summary: `Kích hoạt lại tài khoản ${p.emailMask}`,
                                  payload: { id: userId, ...body },
                                  execute: async (token) => {
                                    await adminApi.updateUser(userId, body, token)
                                    await onMutated(`Đã mở khóa ${p.emailMask}`)
                                  },
                                })
                              }}
                            >
                              <Unlock className="w-3.5 h-3.5" />
                              Mở khóa ngay
                            </CobaltButton>
                          )}
                        </div>
                      )}
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault()
                        const body = {
                          displayName: effName.trim(),
                          role: effRole,
                          status: effStatus,
                          aiDailyTokenQuota: effQuota,
                          revokeSessions: editRevoke,
                          reason: editReason.trim(),
                        }
                        onRequestStepUp({
                          actionType: "IAM_USER_UPDATE",
                          summary: `Lưu cập nhật hồ sơ & quyền hạn cho ${p.emailMask}`,
                          payload: { id: userId, ...body },
                          execute: async (token) => {
                            await adminApi.updateUser(userId, body, token)
                            await onMutated(`Đã lưu hồ sơ ${p.emailMask}`)
                          },
                        })
                      }}
                      className="space-y-3 text-[12.5px]"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <label className="block font-medium text-[#334155]">
                          Tên hiển thị
                          <input
                            type="text"
                            required
                            value={effName}
                            onChange={(e) => setEditName(e.target.value)}
                            disabled={!canManage}
                            className="mt-1 w-full h-8.5 px-2.5 rounded-[5px] border border-[#CBD5E1]"
                          />
                        </label>

                        <div className="block font-medium text-[#334155]">
                          <div>Vai trò hệ thống</div>
                          <CobaltSelect
                            ariaLabel="Vai trò hệ thống"
                            size="md"
                            value={effRole}
                            onChange={(nextR) => setEditRole(nextR)}
                            disabled={!canManage || isSelf || (!isSuperAdmin && effRole !== "USER")}
                            options={[
                              { value: "USER", label: "USER", tone: "neutral" },
                              ...ALL_ROLES.filter((r) => r !== "USER").map((r) => ({
                                value: r,
                                label: r,
                                tone: "cobalt" as const,
                                disabled: !isSuperAdmin,
                              })),
                            ]}
                            className="mt-1 w-full"
                          />
                        </div>

                        <div className="block font-medium text-[#334155]">
                          <div>Trạng thái tài khoản</div>
                          <CobaltSelect
                            ariaLabel="Trạng thái tài khoản"
                            size="md"
                            value={effStatus}
                            onChange={(nextSt) => setEditStatus(nextSt)}
                            disabled={!canManage || isSelf}
                            options={[
                              { value: "ACTIVE", label: "ACTIVE (Hoạt động)", tone: "good" },
                              { value: "SUSPENDED", label: "SUSPENDED (Tạm đình chỉ)", tone: "warn" },
                              { value: "LOCKED", label: "LOCKED (Khóa an ninh)", tone: "crit" },
                            ]}
                            className="mt-1 w-full"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                        <div>
                          <label className="block font-medium text-[#334155]">
                            Hạn mức Token AI / ngày
                            <input
                              type="number"
                              min={0}
                              max={50_000_000}
                              step={50_000}
                              value={effQuota}
                              onChange={(e) => setEditQuota(Number(e.target.value))}
                              disabled={!canManage}
                              className="mt-1 w-full h-8.5 px-2.5 rounded-[5px] border border-[#CBD5E1] font-mono"
                            />
                          </label>
                          <div className="mt-1 flex flex-wrap gap-1">
                            {[0, 100_000, 250_000, 1_000_000, 5_000_000, 10_000_000].map((q) => (
                              <button
                                key={q}
                                type="button"
                                onClick={() => setEditQuota(q)}
                                className="px-1.5 py-0.5 rounded bg-[#F1F5F9] hover:bg-[#EFF4FF] text-[10.5px] font-mono text-[#334155]"
                              >
                                {q === 0 ? "0 (Chặn AI)" : `${(q / 1000).toFixed(0)}K`}
                              </button>
                            ))}
                          </div>
                        </div>

                        <label className="block font-medium text-[#334155]">
                          Lý do cập nhật (ghi sổ cái)
                          <input
                            type="text"
                            required
                            minLength={6}
                            value={editReason}
                            onChange={(e) => setEditReason(e.target.value)}
                            className="mt-1 w-full h-8.5 px-2.5 rounded-[5px] border border-[#CBD5E1]"
                          />
                        </label>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                        <label className="inline-flex items-center gap-2 text-[12px] text-[#475569]">
                          <input
                            type="checkbox"
                            checked={editRevoke}
                            onChange={(e) => setEditRevoke(e.target.checked)}
                          />
                          Đồng thời cưỡng bức đăng xuất toàn bộ thiết bị của người dùng này
                        </label>
                        {canManage && (
                          <CobaltButton type="submit" variant="cobalt" size="sm">
                            Lưu thay đổi Hồ sơ (Sudo)
                          </CobaltButton>
                        )}
                      </div>
                    </form>
                  </CobaltPanel>

                  {/* 1B. Cash Balance Adjustment + Password Reset Side-by-Side */}
                  {canManage && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {/* Cash Adjustment */}
                      <CobaltPanel className="p-4 space-y-3">
                        <div className="flex items-center gap-2">
                          <Wallet className="w-4 h-4 text-[#1E56D9]" />
                          <h3 className="text-[13.5px] font-semibold text-[#0F172A]">
                            Điều chỉnh Vốn Tiền mặt Mô phỏng (VND)
                          </h3>
                        </div>

                        <div className="grid grid-cols-3 gap-1 bg-[#F1F5F9] p-1 rounded-[5px] text-[11.5px]">
                          {(
                            [
                              { id: "ADD", label: "+ Nạp thêm" },
                              { id: "SUBTRACT", label: "− Khấu trừ" },
                              { id: "SET", label: "= Đặt cố định" },
                            ] as const
                          ).map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => setCashMode(m.id)}
                              className={`h-7 rounded-[4px] font-medium ${
                                cashMode === m.id
                                  ? "bg-white text-[#1E56D9] shadow-xs font-semibold"
                                  : "text-[#475569]"
                              }`}
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>

                        <div>
                          <input
                            type="number"
                            min={0}
                            step={10_000_000}
                            value={cashAmount}
                            onChange={(e) => setCashAmount(Number(e.target.value))}
                            className="w-full h-8.5 px-2.5 rounded-[5px] border border-[#CBD5E1] font-mono text-[13px]"
                          />
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {[50_000_000, 100_000_000, 500_000_000, 1_000_000_000].map((amt) => (
                              <button
                                key={amt}
                                type="button"
                                onClick={() => setCashAmount(amt)}
                                className="px-1.5 py-0.5 rounded bg-[#F1F5F9] hover:bg-[#EFF4FF] text-[10.5px] font-mono"
                              >
                                {fmtCompactVnd(amt)}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="p-2 rounded-[5px] bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[11.5px] flex justify-between">
                          <span>Số dư sau điều chỉnh:</span>
                          <b className={previewCash < 0 ? "text-[#BE123C]" : "text-[#0E856F]"}>
                            {fmtVnd(previewCash)}
                          </b>
                        </div>

                        <input
                          type="text"
                          value={cashReason}
                          onChange={(e) => setCashReason(e.target.value)}
                          placeholder="Lý do điều chỉnh số dư…"
                          className="w-full h-8 px-2.5 rounded-[5px] border border-[#CBD5E1] text-[12px]"
                        />

                        <CobaltButton
                          variant="cobalt"
                          size="sm"
                          disabled={previewCash < 0 || cashReason.trim().length < 6}
                          className="w-full"
                          onClick={() => {
                            const body = {
                              mode: cashMode,
                              amountVnd: cashAmount,
                              reason: cashReason.trim(),
                            }
                            onRequestStepUp({
                              actionType: "IAM_USER_ADJUST_CASH",
                              summary: `Điều chỉnh tiền mặt (${cashMode} ${fmtVnd(cashAmount)}) cho ${p.emailMask}`,
                              payload: { id: userId, ...body },
                              execute: async (token) => {
                                const res = await adminApi.adjustUserCash(userId, body, token)
                                await onMutated(
                                  `Đã cập nhật số dư tiền mặt → ${fmtVnd(res.afterCashVnd)}`,
                                )
                              },
                            })
                          }}
                        >
                          Xác nhận Điều chỉnh Vốn (Sudo)
                        </CobaltButton>
                      </CobaltPanel>

                      {/* Password Reset & Account Deletion */}
                      <CobaltPanel className="p-4 flex flex-col justify-between space-y-3">
                        <div className="space-y-3">
                          <div className="flex items-center gap-2">
                            <KeyRound className="w-4 h-4 text-[#1E56D9]" />
                            <h3 className="text-[13.5px] font-semibold text-[#0F172A]">
                              Đặt lại Mật khẩu & Khôi phục Truy cập
                            </h3>
                          </div>

                          <input
                            type="text"
                            value={customNewPass}
                            onChange={(e) => setCustomNewPass(e.target.value)}
                            placeholder="Để trống để hệ thống tự sinh mật khẩu mạnh 16 ký tự…"
                            className="w-full h-8.5 px-2.5 rounded-[5px] border border-[#CBD5E1] font-mono text-[12px]"
                          />

                          <input
                            type="text"
                            value={resetReason}
                            onChange={(e) => setResetReason(e.target.value)}
                            placeholder="Lý do đặt lại mật khẩu…"
                            className="w-full h-8 px-2.5 rounded-[5px] border border-[#CBD5E1] text-[12px]"
                          />

                          <CobaltButton
                            variant="secondary"
                            size="sm"
                            className="w-full"
                            onClick={() => {
                              const cleanNew = customNewPass.trim()
                              const reason = resetReason.trim()
                              onRequestStepUp({
                                actionType: "IAM_USER_RESET_PASSWORD",
                                summary: `Đặt lại mật khẩu đăng nhập cho ${p.emailMask}`,
                                payload: { id: userId, reason },
                                execute: async (token) => {
                                  const res = await adminApi.resetUserPassword(
                                    userId,
                                    {
                                      ...(cleanNew.length >= 8 ? { newPassword: cleanNew } : {}),
                                      reason,
                                    },
                                    token,
                                  )
                                  if (res.temporaryPassword) {
                                    setIssuedTempPassword(res.temporaryPassword)
                                  }
                                  setCustomNewPass("")
                                  await onMutated(`Đã đặt lại mật khẩu cho ${p.emailMask}`)
                                },
                              })
                            }}
                          >
                            Đặt lại Mật khẩu & Đăng xuất Mọi Thiết bị (Sudo)
                          </CobaltButton>
                        </div>

                        {isSuperAdmin && !isSelf && !p.isMultiAgentFund && (
                          <div className="pt-3 border-t border-[#E2E8F0] flex items-center justify-between gap-2">
                            <div className="text-[11.5px] text-[#64748B]">
                              Xóa tài khoản test rỗng (0 lệnh, 0 vị thế)
                            </div>
                            <CobaltButton
                              variant="danger"
                              size="sm"
                              disabled={dossier.orders.length > 0 || dossier.positions.length > 0}
                              title={
                                dossier.orders.length > 0
                                  ? "Tài khoản đã có lịch sử lệnh, chỉ được phép SUSPENDED/LOCKED"
                                  : "Xóa vĩnh viễn tài khoản rỗng"
                              }
                              onClick={() => {
                                const reason = "Dọn dẹp tài khoản thử nghiệm rỗng không có giao dịch."
                                onRequestStepUp({
                                  actionType: "IAM_USER_DELETE",
                                  summary: `Xóa vĩnh viễn tài khoản rỗng ${p.emailMask}`,
                                  payload: { id: userId, reason },
                                  execute: async (token) => {
                                    await adminApi.deleteUser(userId, reason, token)
                                    await onMutated(`Đã xóa tài khoản ${p.emailMask}`, true)
                                  },
                                })
                              }}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              Xóa tài khoản rỗng
                            </CobaltButton>
                          </div>
                        )}
                      </CobaltPanel>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: PORTFOLIO POSITIONS & USER ORDERS */}
              {tab === "portfolio" && (
                <div className="space-y-4">
                  {dossier.portfolioAccount && (
                    <CobaltPanel className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-[#E2E8F0]">
                      <div className="p-3.5">
                        <div className="text-[11.5px] text-[#64748B]">NAV Tài khoản Quỹ</div>
                        <div className="font-mono font-bold text-[15.5px]">
                          {fmtCompactVnd(dossier.portfolioAccount.totalNav)}
                        </div>
                      </div>
                      <div className="p-3.5">
                        <div className="text-[11.5px] text-[#64748B]">Đỉnh NAV (Peak)</div>
                        <div className="font-mono font-bold text-[15.5px]">
                          {fmtCompactVnd(dossier.portfolioAccount.peakNav)}
                        </div>
                      </div>
                      <div className="p-3.5">
                        <div className="text-[11.5px] text-[#64748B]">Tiền mặt Quỹ</div>
                        <div className="font-mono font-bold text-[15.5px] text-[#1E56D9]">
                          {fmtCompactVnd(dossier.portfolioAccount.cashBalance)}
                        </div>
                      </div>
                      <div className="p-3.5">
                        <div className="text-[11.5px] text-[#64748B]">Tầng Rủi ro Drawdown</div>
                        <StatusBadge
                          tone={dossier.portfolioAccount.drawdownTier === "GREEN" ? "good" : "warn"}
                        >
                          {dossier.portfolioAccount.drawdownTier}
                        </StatusBadge>
                      </div>
                    </CobaltPanel>
                  )}

                  <CobaltPanel className="p-4 space-y-2.5">
                    <h3 className="text-[14px] font-semibold text-[#0F172A]">
                      Vị thế Cổ phiếu Đang Nắm giữ ({dossier.positions.length})
                    </h3>
                    {dossier.positions.length === 0 ? (
                      <div className="py-6 text-center text-[12.5px] text-[#64748B]">
                        Tài khoản hiện đang nắm 100% tiền mặt (0 vị thế cổ phiếu mở).
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-[12px] border-collapse">
                          <thead>
                            <tr className="border-b border-[#E2E8F0] text-left text-[#64748B] uppercase text-[10.5px]">
                              <th className="py-2 pr-3">Mã CK</th>
                              <th className="py-2 px-3 text-right">KL</th>
                              <th className="py-2 px-3 text-right">Giá vốn</th>
                              <th className="py-2 px-3 text-right">Giá tham chiếu</th>
                              <th className="py-2 px-3 text-right">Giá trị TT</th>
                              <th className="py-2 pl-3 text-right">Lãi/Lỗ tạm tính</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#F1F5F9] font-mono tabular-nums">
                            {dossier.positions.map((pos) => (
                              <tr key={pos.id}>
                                <td className="py-2 pr-3 font-bold text-[#0F172A]">
                                  {pos.symbol}{" "}
                                  <span className="font-sans font-normal text-[#64748B]">
                                    · {pos.sector || pos.stockName}
                                  </span>
                                </td>
                                <td className="py-2 px-3 text-right">
                                  {pos.quantity.toLocaleString("vi-VN")}
                                </td>
                                <td className="py-2 px-3 text-right">{fmtVnd(pos.avgPrice)}</td>
                                <td className="py-2 px-3 text-right">{fmtVnd(pos.refPrice)}</td>
                                <td className="py-2 px-3 text-right">{fmtVnd(pos.marketValue)}</td>
                                <td
                                  className={`py-2 pl-3 text-right font-semibold ${
                                    pos.unrealizedPnl >= 0 ? "text-[#0E856F]" : "text-[#BE123C]"
                                  }`}
                                >
                                  {pos.unrealizedPnl >= 0 ? "+" : ""}
                                  {fmtVnd(pos.unrealizedPnl)} ({pos.unrealizedPnlPct}%)
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </CobaltPanel>

                  <CobaltPanel className="p-4 space-y-2.5">
                    <h3 className="text-[14px] font-semibold text-[#0F172A]">
                      Lịch sử Lệnh Giao dịch Gần nhất ({dossier.orders.length})
                    </h3>
                    {dossier.orders.length === 0 ? (
                      <div className="py-6 text-center text-[12.5px] text-[#64748B]">
                        Chưa phát sinh lệnh giao dịch nào trên tài khoản này.
                      </div>
                    ) : (
                      <div className="overflow-x-auto max-h-[320px]">
                        <table className="w-full text-[12px] border-collapse">
                          <thead>
                            <tr className="border-b border-[#E2E8F0] text-left text-[#64748B] uppercase text-[10.5px]">
                              <th className="py-2 pr-3">Thời gian</th>
                              <th className="py-2 px-3">Mã</th>
                              <th className="py-2 px-3">Chiều</th>
                              <th className="py-2 px-3 text-right">KL</th>
                              <th className="py-2 px-3 text-right">Giá</th>
                              <th className="py-2 px-3">Trạng thái</th>
                              <th className="py-2 pl-3 text-right">Thao tác</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#F1F5F9] font-mono tabular-nums">
                            {dossier.orders.map((o) => (
                              <tr key={o.id}>
                                <td className="py-1.5 pr-3 text-[#64748B]">
                                  {fmtDateTime(o.createdAt)}
                                </td>
                                <td className="py-1.5 px-3 font-bold">{o.symbol}</td>
                                <td className="py-1.5 px-3">
                                  <StatusBadge tone={o.side === "BUY" ? "good" : "crit"}>
                                    {o.side} · {o.orderType}
                                  </StatusBadge>
                                </td>
                                <td className="py-1.5 px-3 text-right">
                                  {o.quantity.toLocaleString("vi-VN")}
                                </td>
                                <td className="py-1.5 px-3 text-right">
                                  {o.price !== null ? fmtVnd(o.price) : "MP"}
                                </td>
                                <td className="py-1.5 px-3">
                                  <StatusBadge
                                    tone={
                                      o.status === "FILLED"
                                        ? "good"
                                        : o.status === "CANCELLED"
                                          ? "neutral"
                                          : "warn"
                                    }
                                  >
                                    {o.status}
                                  </StatusBadge>
                                </td>
                                <td className="py-1.5 pl-3 text-right">
                                  {canManage &&
                                    o.status !== "FILLED" &&
                                    o.status !== "CANCELLED" && (
                                      <CobaltButton
                                        variant="danger"
                                        size="sm"
                                        onClick={() => {
                                          const reason = `Hủy lệnh treo ${o.symbol} từ Hồ sơ Người dùng 360°.`
                                          onRequestStepUp({
                                            actionType: "OMS_ADMIN_CANCEL_ORDER",
                                            summary: `Hủy lệnh ${o.symbol} của ${p.emailMask}`,
                                            payload: { orderId: o.id, reason },
                                            execute: async (token) => {
                                              await adminApi.cancelOrder(o.id, reason, token)
                                              await onMutated(`Đã hủy lệnh ${o.symbol}`)
                                            },
                                          })
                                        }}
                                      >
                                        Hủy
                                      </CobaltButton>
                                    )}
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

              {/* TAB 3: ACTIVE SESSIONS & MFA CREDENTIALS */}
              {tab === "sessions" && (
                <div className="space-y-4">
                  <CobaltPanel className="p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-[14px] font-semibold text-[#0F172A]">
                          Phiên Đăng nhập JWT Đang Hiệu lực ({dossier.sessions.totalActiveRefreshTokens})
                        </h3>
                        <p className="text-[12px] text-[#64748B]">
                          Thu hồi tức thì (Tier-1 Containment) khi phát hiện đăng nhập lạ mà không cần chờ Step-Up
                        </p>
                      </div>
                      {canManage && dossier.sessions.totalActiveRefreshTokens > 0 && (
                        <CobaltButton
                          variant="danger"
                          size="sm"
                          onClick={async () => {
                            const res = await adminApi.revokeUserSessions(userId, {
                              reason: "Cưỡng bức đăng xuất toàn bộ thiết bị từ Hồ sơ 360°.",
                            })
                            await onMutated(`Đã thu hồi toàn bộ ${res.revokedCount} phiên JWT`)
                          }}
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          Thu hồi toàn bộ ({dossier.sessions.totalActiveRefreshTokens}) phiên
                        </CobaltButton>
                      )}
                    </div>

                    {dossier.sessions.items.length === 0 ? (
                      <div className="py-6 text-center text-[12.5px] text-[#64748B]">
                        Không có refresh token nào đang mở cho tài khoản này.
                      </div>
                    ) : (
                      <div className="divide-y divide-[#F1F5F9] text-[12px] font-mono">
                        {dossier.sessions.items.map((tok) => (
                          <div
                            key={tok.id}
                            className="py-2 flex items-center justify-between gap-2"
                          >
                            <div>
                              <span className="font-semibold text-[#0F172A]">
                                Token {tok.tokenIdPrefix}
                              </span>
                              <span className="text-[#64748B] ml-2">
                                Cấp: {fmtDateTime(tok.createdAt)} · Hết hạn: {fmtDateTime(tok.expiresAt)}
                              </span>
                            </div>
                            {canManage && (
                              <CobaltButton
                                variant="secondary"
                                size="sm"
                                onClick={async () => {
                                  await adminApi.revokeUserSessions(userId, {
                                    refreshTokenId: tok.id,
                                    reason: "Thu hồi phiên đăng nhập đơn lẻ.",
                                  })
                                  await onMutated("Đã thu hồi 1 phiên đăng nhập")
                                }}
                              >
                                Thu hồi
                              </CobaltButton>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </CobaltPanel>

                  <CobaltPanel className="p-4 space-y-3">
                    <h3 className="text-[14px] font-semibold text-[#0F172A]">
                      Thiết bị Xác thực Đa nhân tố MFA (admin_credentials: {dossier.mfaCredentials.length})
                    </h3>
                    {dossier.mfaCredentials.length === 0 ? (
                      <div className="py-4 text-[12.5px] text-[#64748B]">
                        Tài khoản chưa đăng ký khóa MFA phần cứng hoặc TOTP quản trị.
                      </div>
                    ) : (
                      <div className="divide-y divide-[#F1F5F9] text-[12.5px]">
                        {dossier.mfaCredentials.map((cred) => (
                          <div
                            key={cred.id}
                            className="py-2.5 flex items-center justify-between gap-2"
                          >
                            <div>
                              <div className="flex items-center gap-2">
                                <StatusBadge tone={cred.isActive ? "cobalt" : "neutral"}>
                                  {cred.credentialType}
                                </StatusBadge>
                                <span className="font-medium text-[#0F172A]">{cred.label}</span>
                                {!cred.isActive && <StatusBadge tone="crit">ĐÃ THU HỒI</StatusBadge>}
                              </div>
                              <div className="text-[11.5px] text-[#64748B] font-mono mt-0.5">
                                Lượt ký: {cred.signCount} · Dùng lần cuối: {fmtDateTime(cred.lastUsedAt)}
                              </div>
                            </div>
                            {canManage && cred.isActive && !isSelf && (
                              <CobaltButton
                                variant="danger"
                                size="sm"
                                onClick={() => {
                                  const reason = `Thu hồi thiết bị MFA ${cred.label} theo yêu cầu bảo mật.`
                                  onRequestStepUp({
                                    actionType: "IAM_USER_REVOKE_MFA",
                                    summary: `Thu hồi khóa MFA ${cred.label} của ${p.emailMask}`,
                                    payload: { id: userId, credId: cred.id, reason },
                                    execute: async (token) => {
                                      await adminApi.revokeUserMfa(userId, cred.id, reason, token)
                                      await onMutated("Đã thu hồi thiết bị MFA")
                                    },
                                  })
                                }}
                              >
                                Thu hồi MFA
                              </CobaltButton>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </CobaltPanel>
                </div>
              )}

              {/* TAB 4: AI CHAT SESSIONS & TOKEN USAGE LEDGER */}
              {tab === "ai" && (
                <div className="space-y-4">
                  <CobaltPanel className="p-4 space-y-2.5">
                    <h3 className="text-[14px] font-semibold text-[#0F172A]">
                      Phiên Nghiên cứu Chat AI (chat_sessions: {dossier.chatSessions.length})
                    </h3>
                    {dossier.chatSessions.length === 0 ? (
                      <div className="py-6 text-center text-[12.5px] text-[#64748B]">
                        Người dùng chưa khởi tạo phiên trò chuyện AI nào.
                      </div>
                    ) : (
                      <div className="divide-y divide-[#F1F5F9] text-[12.5px]">
                        {dossier.chatSessions.map((cs) => (
                          <div key={cs.id} className="py-2.5 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[#0F172A]">{cs.title}</span>
                              <span className="font-mono text-[11.5px] text-[#64748B]">
                                {cs.messagesCount} tin nhắn · {fmtDateTime(cs.createdAt)}
                              </span>
                            </div>
                            {cs.lastMessagePreview && (
                              <p className="text-[12px] text-[#475569] line-clamp-2">
                                {cs.lastMessagePreview}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </CobaltPanel>

                  <CobaltPanel className="p-4 space-y-2.5">
                    <h3 className="text-[14px] font-semibold text-[#0F172A]">
                      Sổ cái Tiêu thụ Token AI Chi tiết (ai_usage_ledger: {dossier.aiUsage.length})
                    </h3>
                    {dossier.aiUsage.length === 0 ? (
                      <div className="py-6 text-center text-[12.5px] text-[#64748B]">
                        Chưa có bản ghi tiêu thụ token AI nào.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-[11.5px] font-mono tabular-nums border-collapse">
                          <thead>
                            <tr className="border-b border-[#E2E8F0] text-left text-[#64748B]">
                              <th className="py-1.5 pr-2">Thời gian</th>
                              <th className="py-1.5 px-2">Model</th>
                              <th className="py-1.5 px-2">Mã CK</th>
                              <th className="py-1.5 px-2 text-right">Prompt / Cache / Out</th>
                              <th className="py-1.5 pl-2 text-right">Chi phí USD</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#F1F5F9]">
                            {dossier.aiUsage.map((u) => (
                              <tr key={u.id}>
                                <td className="py-1.5 pr-2 text-[#64748B]">
                                  {fmtDateTime(u.createdAt)}
                                </td>
                                <td className="py-1.5 px-2">{u.model}</td>
                                <td className="py-1.5 px-2 font-bold">{u.ticker || "—"}</td>
                                <td className="py-1.5 px-2 text-right">
                                  {u.promptTokens} / {u.cachedTokens} / {u.completionTokens}
                                </td>
                                <td className="py-1.5 pl-2 text-right text-[#1E56D9] font-semibold">
                                  ${u.estimatedCostUsd.toFixed(5)}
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

              {/* TAB 5: WATCHLISTS, ALERTS & COMMUNITY */}
              {tab === "watchlists" && (
                <div className="space-y-4">
                  <CobaltPanel className="p-4 space-y-2.5">
                    <h3 className="text-[14px] font-semibold text-[#0F172A]">
                      Danh mục Theo dõi (watchlists: {dossier.watchlists.length})
                    </h3>
                    {dossier.watchlists.length === 0 ? (
                      <div className="py-4 text-[12.5px] text-[#64748B]">
                        Chưa tạo danh mục theo dõi cổ phiếu nào.
                      </div>
                    ) : (
                      <div className="divide-y divide-[#F1F5F9]">
                        {dossier.watchlists.map((w) => (
                          <div key={w.id} className="py-2.5 space-y-1.5">
                            <div className="text-[13px] font-semibold text-[#0F172A]">{w.name}</div>
                            <div className="flex flex-wrap gap-1.5">
                              {w.symbols.length === 0 ? (
                                <span className="text-[12px] text-[#64748B]">Danh sách trống</span>
                              ) : (
                                w.symbols.map((sym) => (
                                  <StatusBadge key={sym} tone="cobalt">
                                    {sym}
                                  </StatusBadge>
                                ))
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CobaltPanel>

                  <CobaltPanel className="p-4 space-y-2.5">
                    <h3 className="text-[14px] font-semibold text-[#0F172A]">
                      Cảnh báo Giá (alerts: {dossier.alerts.length}) & Bài đăng ({dossier.community.posts.length})
                    </h3>
                    {dossier.alerts.length === 0 && dossier.community.posts.length === 0 ? (
                      <div className="py-4 text-[12.5px] text-[#64748B]">
                        Chưa có cảnh báo giá hoặc bài đăng cộng đồng nào.
                      </div>
                    ) : (
                      <div className="divide-y divide-[#F1F5F9] text-[12px]">
                        {dossier.alerts.map((a) => (
                          <div key={a.id} className="py-2 flex justify-between font-mono">
                            <span>
                              <b>{a.symbol}</b> · {a.condition} {fmtVnd(a.targetValue)}
                            </span>
                            <StatusBadge tone={a.isActive ? "good" : "neutral"}>
                              {a.isActive ? "ACTIVE" : "TRIGGERED"}
                            </StatusBadge>
                          </div>
                        ))}
                      </div>
                    )}
                  </CobaltPanel>
                </div>
              )}

              {/* TAB 6: ACCOUNT AUDIT TRAIL */}
              {tab === "audit" && (
                <CobaltPanel className="p-4 space-y-2.5">
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-[#1E56D9]" />
                    <h3 className="text-[14px] font-semibold text-[#0F172A]">
                      Nhật ký Kiểm toán SHA-256 Liên quan Tài khoản ({dossier.auditHistory.length})
                    </h3>
                  </div>
                  {dossier.auditHistory.length === 0 ? (
                    <div className="py-6 text-center text-[12.5px] text-[#64748B]">
                      Chưa có sự kiện kiểm toán quản trị nào ghi nhận trên tài khoản này.
                    </div>
                  ) : (
                    <div className="divide-y divide-[#E2E8F0] text-[12px]">
                      {dossier.auditHistory.map((log) => (
                        <div key={log.id} className="py-2.5 space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="font-mono font-bold">#{log.id}</span>
                              <StatusBadge tone="cobalt">{log.tier}</StatusBadge>
                              <span className="font-mono font-semibold text-[#0F172A]">
                                {log.action}
                              </span>
                              <span className="text-[#64748B]">by {log.actorEmailMask}</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-[11px] text-[#64748B]">
                                {fmtDateTime(log.createdAt)}
                              </span>
                              <HashCopyBadge hash={log.currentHash} />
                            </div>
                          </div>
                          {log.diffSummary && (
                            <pre className="p-2 rounded bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[11px] text-[#334155] overflow-x-auto">
                              {JSON.stringify(log.diffSummary, null, 2)}
                            </pre>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </CobaltPanel>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}
