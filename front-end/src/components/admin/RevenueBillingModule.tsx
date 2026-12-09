"use client"

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  RotateCcw,
  Search,
  Sliders,
  Sparkles,
  Tag,
  TrendingUp,
  Wallet,
} from "lucide-react"
import {
  adminApi,
  type AdminRevenueDashboardResponse,
  type AdminSessionInfo,
} from "@/lib/api/admin"
import { AtmosphericUpgradeCTA } from "@/components/billing/AtmosphericUpgradeCTA"
import { formatMonthlyTokensVi } from "@/components/billing/PlanIdentityBadge"
import {
  CobaltButton,
  CobaltPanel,
  CobaltSelect,
  HoldToConfirmButton,
  PanelDataBoundary,
  StatusBadge,
} from "./AdminPrimitives"
import {
  ExecutiveFinOpsRibbon,
  FINOPS_PALETTE,
  MrrBridgeWaterfallSvg,
  PaywallConversionFunnelSvg,
  RevenueCogsMarginSvgChart,
  SubscriberMarginHealthStrip,
  fmtFinOpsVnd as fmtVnd,
  type MarginZoneFilter,
} from "./RevenueFinOpsCharts"
import type { StepUpTriggerPayload } from "./UserManagementModule"

function isoToLocalDatetimeInput(iso: string | null | undefined): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function formatAdminOrderStatusVi(status: string): string {
  switch (status.toUpperCase()) {
    case "PAID":
      return "Đã thanh toán"
    case "PAID_LATE_REVIVED":
      return "Tiền về muộn (Đã phục hồi)"
    case "OVERPAID_FLAGGED":
      return "Chuyển dư / Cần xử lý"
    case "UNDERPAID":
      return "Chuyển thiếu · Chờ bù"
    case "PENDING":
      return "Chờ quét QR"
    case "REFUNDED":
      return "Đã hoàn tiền"
    case "EXPIRED":
      return "Hết hạn"
    case "SUPERSEDED":
      return "Đã thay thế"
    default:
      return status
  }
}

function formatSurplusStatusVi(status: string): string {
  switch (status.toUpperCase()) {
    case "PENDING_USER_CHOICE":
    case "SELF_SERVICE_EXTEND":
      return "Chờ KH chọn"
    case "HIGH_VALUE_LOCKED":
      return "Khóa chờ hoàn tiền"
    case "REFUND_REQUESTED":
      return "KH đã gửi STK hoàn"
    case "REFUNDED":
      return "Đã hoàn tiền dư"
    case "EXTENDED_DAYS":
      return "Đã quy đổi ngày"
    default:
      return status
  }
}

function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`
  return String(n)
}

const PREVIEW_THEME_VARS: Record<"light" | "dark", CSSProperties> = {
  light: {
    "--color-paper": "#f5f6f3",
    "--color-surface": "#ffffff",
    "--color-soft": "#eef1ef",
    "--color-raised": "#e8ecea",
    "--color-line": "#d7ddd9",
    "--color-line-strong": "#c4ccc7",
    "--color-ink": "#18201d",
    "--color-ink-2": "#47544f",
    "--color-secondary": "#47544f",
    "--color-muted": "#5d6964",
    "--color-mineral": "#3d5d6e",
    "--color-teal": "#35574e",
    "--color-gold": "#8a6829",
    "--color-gain": "#247350",
  } as CSSProperties,
  dark: {
    "--color-paper": "#0b0e14",
    "--color-surface": "#11161f",
    "--color-soft": "#171d28",
    "--color-raised": "#1e2634",
    "--color-line": "#202938",
    "--color-line-strong": "#2d394c",
    "--color-ink": "#edf2f7",
    "--color-ink-2": "#c2cedb",
    "--color-secondary": "#9aa8b8",
    "--color-muted": "#768699",
    "--color-mineral": "#38bdf8",
    "--color-teal": "#2dd4bf",
    "--color-gold": "#f5b942",
    "--color-gain": "#34d399",
  } as CSSProperties,
}

export function RevenueBillingModule({
  session,
  onRequestStepUp,
  onNotify,
}: {
  session: AdminSessionInfo
  onRequestStepUp: (cfg: StepUpTriggerPayload) => void
  onNotify: (msg: string) => void
}) {
  const [subTab, setSubTab] = useState<"analytics" | "plans" | "coupons" | "reconcile">("analytics")
  const [days, setDays] = useState(30)
  const [planFilter, setPlanFilter] = useState("ALL")
  const [fxInput, setFxInput] = useState("26500")
  const [data, setData] = useState<AdminRevenueDashboardResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Live Plan Studio form state
  const [editingPlanCode, setEditingPlanCode] = useState<"FREE" | "PRO" | "PREMIUM">("PRO")
  const [planListPrice, setPlanListPrice] = useState(99_000)
  const [planSalePrice, setPlanSalePrice] = useState<string>("")
  const [planCampaignLabel, setPlanCampaignLabel] = useState("")
  const [planCampaignEnds, setPlanCampaignEnds] = useState("")
  const [planWeeklyQuota, setPlanWeeklyQuota] = useState(2_200_000)
  const [planCtaTheme, setPlanCtaTheme] = useState("")
  const [disc3m, setDisc3m] = useState(10)
  const [disc12m, setDisc12m] = useState(20)

  // Coupon Studio form state
  const [cpCode, setCpCode] = useState("")
  const [cpDesc, setCpDesc] = useState("")
  const [cpType, setCpType] = useState<"PERCENTAGE" | "FIXED_VND">("PERCENTAGE")
  const [cpValue, setCpValue] = useState(20)
  const [cpMaxVnd, setCpMaxVnd] = useState("")
  const [cpMaxUses, setCpMaxUses] = useState("100")
  const [cpAllowStack, setCpAllowStack] = useState(false)

  // Reconciliation order filter & Margin radar zone filter
  const [marginZoneFilter, setMarginZoneFilter] = useState<MarginZoneFilter>("ALL")
  const [previewTheme, setPreviewTheme] = useState<"light" | "dark">("light")
  const [orderStatusFilter, setOrderStatusFilter] = useState("ALL")
  const [orderSearch, setOrderSearch] = useState("")
  const [manualMatchOrderCode, setManualMatchOrderCode] = useState<Record<string, string>>({})
  const planFormInitializedRef = useRef(false)

  const canWrite = session.permissions.includes("finops:quota")

  const applyPlanToForm = useCallback(
    (plans: AdminRevenueDashboardResponse["plans"], code: "FREE" | "PRO" | "PREMIUM") => {
      const p = plans.find((x) => x.code === code)
      if (!p) return
      setPlanListPrice(p.listPriceVnd)
      setPlanSalePrice(p.salePriceVnd !== null ? String(p.salePriceVnd) : "")
      setPlanCampaignLabel(p.campaignLabel ?? "")
      setPlanCampaignEnds(isoToLocalDatetimeInput(p.campaignEndsAtIso))
      setPlanWeeklyQuota(p.weeklyTokenQuota)
      setPlanCtaTheme(p.ctaThemeOverride ?? "")
      setDisc3m(p.cycleDiscounts["3"])
      setDisc12m(p.cycleDiscounts["12"])
    },
    [],
  )

  const loadDashboard = useCallback(
    async (fxOverride?: number, rehydratePlanForm = false) => {
      setLoading(true)
      setError(null)
      try {
        const parsedFx = fxOverride ?? (Number(fxInput) || 26_500)
        const snap = await adminApi.getRevenueDashboard({
          days,
          plan: planFilter,
          usdVndRate: parsedFx,
        })
        setData(snap)
        setFxInput(String(snap.usdVndRate))
        if (rehydratePlanForm || !planFormInitializedRef.current) {
          applyPlanToForm(snap.plans, editingPlanCode)
          planFormInitializedRef.current = true
        }
      } catch (err) {
        setError((err as { message?: string })?.message ?? "Không thể tải dữ liệu Doanh thu & Gói cước.")
      } finally {
        setLoading(false)
      }
    },
    [days, planFilter, fxInput, applyPlanToForm, editingPlanCode],
  )

  useEffect(() => {
    let cancelled = false
    async function fetchInitial() {
      await Promise.resolve()
      if (cancelled) return
      setLoading(true)
      setError(null)
      try {
        const snap = await adminApi.getRevenueDashboard({
          days,
          plan: planFilter,
          usdVndRate: Number(fxInput) || 26_500,
        })
        if (cancelled) return
        setData(snap)
        setFxInput(String(snap.usdVndRate))
        if (!planFormInitializedRef.current) {
          applyPlanToForm(snap.plans, editingPlanCode)
          planFormInitializedRef.current = true
        }
      } catch (err) {
        if (!cancelled) {
          setError((err as { message?: string })?.message ?? "Không thể tải dữ liệu Doanh thu & Gói cước.")
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    void fetchInitial()
    return () => {
      cancelled = true
    }
  }, [days, planFilter]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleSavePlan = () => {
    const saleVal = planSalePrice.trim() === "" ? null : Math.max(0, Math.round(Number(planSalePrice)))
    const endsIso = planCampaignEnds.trim() ? new Date(planCampaignEnds).toISOString() : null
    const ctaOverride = planCtaTheme.trim() || null

    const body = {
      listPriceVnd: editingPlanCode === "FREE" ? 0 : Math.round(planListPrice),
      salePriceVnd: editingPlanCode === "FREE" ? null : saleVal,
      campaignLabel: planCampaignLabel.trim() || null,
      campaignEndsAtIso: endsIso,
      ctaThemeOverride: ctaOverride,
      weeklyTokenQuota: Math.max(10_000, Math.round(planWeeklyQuota)),
      cycleDiscounts: { "1": 0, "3": disc3m, "12": disc12m },
    }

    onRequestStepUp({
      actionType: "BILLING_PLAN_UPDATE",
      summary: `Cập nhật cấu hình trực tiếp gói ${editingPlanCode} (Giá: ${fmtVnd(
        saleVal ?? body.listPriceVnd,
      )}, Hạn mức tuần: ${fmtTokens(body.weeklyTokenQuota)})`,
      payload: {
        code: editingPlanCode,
        listPriceVnd: body.listPriceVnd,
        salePriceVnd: body.salePriceVnd,
        weeklyTokenQuota: body.weeklyTokenQuota,
        ctaThemeOverride: body.ctaThemeOverride,
      },
      execute: async (token) => {
        await adminApi.updateBillingPlan(editingPlanCode, body, token)
        onNotify(`Đã phát hành cấu hình mới cho gói ${editingPlanCode} mà không cần deploy code!`)
        void loadDashboard(undefined, true)
      },
    })
  }

  const handleCreateCoupon = () => {
    const cleanCode = cpCode.trim().toUpperCase()
    if (cleanCode.length < 3) {
      onNotify("Mã giảm giá cần tối thiểu 3 ký tự.")
      return
    }
    const body = {
      code: cleanCode,
      description: cpDesc.trim(),
      discountType: cpType,
      discountValue: Math.round(cpValue),
      maxDiscountVnd: cpMaxVnd.trim() ? Math.round(Number(cpMaxVnd)) : null,
      maxRedemptions: cpMaxUses.trim() ? Math.round(Number(cpMaxUses)) : null,
      allowStackWithCampaign: cpAllowStack,
      isActive: true,
    }

    onRequestStepUp({
      actionType: "BILLING_COUPON_UPSERT",
      summary: `Phát hành mã giảm giá ${cleanCode} (${
        cpType === "PERCENTAGE" ? `-${body.discountValue}%` : `-${fmtVnd(body.discountValue)}`
      })`,
      payload: {
        code: cleanCode,
        discountType: body.discountType,
        discountValue: body.discountValue,
        isActive: true,
      },
      execute: async (token) => {
        await adminApi.upsertBillingCoupon(body, token)
        setCpCode("")
        setCpDesc("")
        onNotify(`Đã lưu mã giảm giá ${cleanCode}!`)
        void loadDashboard()
      },
    })
  }

  const handleToggleCoupon = (c: AdminRevenueDashboardResponse["coupons"][number]) => {
    const nextActive = !c.isActive
    onRequestStepUp({
      actionType: "BILLING_COUPON_UPSERT",
      summary: `${nextActive ? "Kích hoạt lại" : "Tạm dừng"} mã giảm giá ${c.code}`,
      payload: {
        code: c.code,
        discountType: c.discountType,
        discountValue: c.discountValue,
        isActive: nextActive,
      },
      execute: async (token) => {
        await adminApi.upsertBillingCoupon(
          {
            id: c.id,
            code: c.code,
            description: c.description,
            discountType: c.discountType,
            discountValue: c.discountValue,
            maxDiscountVnd: c.maxDiscountVnd,
            maxRedemptions: c.maxRedemptions,
            allowStackWithCampaign: c.allowStackWithCampaign,
            isActive: nextActive,
          },
          token,
        )
        onNotify(`Đã ${nextActive ? "bật" : "tạm dừng"} mã ${c.code}`)
        void loadDashboard()
      },
    })
  }

  const triggerReconcile = (params: {
    action:
      | "MANUAL_SETTLE_ORDER"
      | "MARK_SURPLUS_REFUNDED"
      | "FULL_ORDER_REFUND"
      | "RESET_USER_WEEKLY_METER"
    orderCode?: string
    orphanWebhookId?: string
    targetUserId?: string
    summary: string
  }) => {
    onRequestStepUp({
      actionType: "BILLING_RECONCILE_ACTION",
      summary: params.summary,
      payload: {
        action: params.action,
        orderCode: params.orderCode ?? null,
        targetUserId: params.targetUserId ?? null,
      },
      execute: async (token) => {
        await adminApi.executeBillingReconcile(
          {
            action: params.action,
            orderCode: params.orderCode,
            orphanWebhookId: params.orphanWebhookId,
            targetUserId: params.targetUserId,
            reason: params.summary,
          },
          token,
        )
        onNotify(`Đã thực thi: ${params.summary}`)
        void loadDashboard()
      },
    })
  }

  // Coupon Margin Guardrail Calculator
  const couponGuardrail = useMemo(() => {
    const proRef = data?.plans.find((p) => p.code === "PRO")
    const proBase = proRef ? (proRef.salePriceVnd ?? proRef.listPriceVnd) : 99_000
    const worstCogs = proRef?.worstCaseMonthlyCogsVnd ?? 39_100
    let disc = cpType === "PERCENTAGE" ? Math.floor((proBase * cpValue) / 100) : cpValue
    if (cpMaxVnd.trim() && Number(cpMaxVnd) > 0) {
      disc = Math.min(disc, Number(cpMaxVnd))
    }
    const netPro = Math.max(0, proBase - disc)
    const worstProfit = netPro - worstCogs
    const worstMarginPct = netPro > 0 ? Math.round((worstProfit / netPro) * 1000) / 10 : -100
    return { proBase, netPro, worstCogs, worstProfit, worstMarginPct }
  }, [data?.plans, cpType, cpValue, cpMaxVnd])

  const filteredSubscribers = useMemo(() => {
    if (!data) return []
    if (marginZoneFilter === "ALL") return data.subscriberEconomics
    return data.subscriberEconomics.filter((sub) => {
      const isCrit = sub.lowMarginAlert || sub.marginPct < 30
      if (marginZoneFilter === "CRIT") return isCrit
      if (marginZoneFilter === "WATCH") return !isCrit && sub.marginPct < 65
      return !isCrit && sub.marginPct >= 65
    })
  }, [data, marginZoneFilter])

  const filteredOrders = useMemo(() => {
    if (!data) return []
    const q = orderSearch.trim().toLowerCase()
    return data.recentOrders.filter((o) => {
      if (orderStatusFilter !== "ALL" && o.status !== orderStatusFilter) return false
      if (!q) return true
      return (
        o.orderCode.toLowerCase().includes(q) ||
        o.userDisplayName.toLowerCase().includes(q) ||
        o.userEmailMask.toLowerCase().includes(q)
      )
    })
  }, [data, orderStatusFilter, orderSearch])

  return (
    <PanelDataBoundary loading={loading && !data} error={error} onRetry={() => void loadDashboard()}>
      {data && (
        <div className="space-y-4">
          {/* Sub-Navigation & Scoped Filter Bar */}
          <CobaltPanel className="p-3 flex flex-wrap items-center justify-between gap-3">
            <div role="tablist" aria-label="Phân hệ Doanh thu và Gói cước" className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "analytics", label: "Tổng quan Lãi/Lỗ & Radar", icon: TrendingUp },
                  { id: "plans", label: "Bảng giá & Cấu hình Gói cước", icon: Sparkles },
                  { id: "coupons", label: `Mã Giảm Giá (${data.coupons.length})`, icon: Tag },
                  {
                    id: "reconcile",
                    label: `Đối soát VietQR (${data.kpis.attentionItemsCount} cần chú ý)`,
                    icon: Wallet,
                  },
                ] as const
              ).map((t) => {
                const Icon = t.icon
                const active = subTab === t.id
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSubTab(t.id)}
                    className={`inline-flex items-center gap-1.5 h-8.5 px-3 rounded-[6px] text-[12.5px] font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E56D9] ${
                      active
                        ? "bg-[#1E56D9] text-white"
                        : "text-[#334155] hover:bg-[#F1F5F9]"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t.label}</span>
                  </button>
                )
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {subTab === "analytics" && (
                <>
                  <CobaltSelect
                    ariaLabel="Khoảng thời gian thống kê"
                    value={String(days)}
                    onChange={(v) => setDays(Number(v))}
                    options={[
                      { value: "7", label: "7 ngày qua" },
                      { value: "30", label: "30 ngày qua" },
                      { value: "90", label: "90 ngày qua" },
                    ]}
                  />
                  <CobaltSelect
                    ariaLabel="Lọc theo gói thuê bao"
                    value={planFilter}
                    onChange={setPlanFilter}
                    options={[
                      { value: "ALL", label: "Tất cả gói" },
                      { value: "PRO", label: "Chỉ gói Pro" },
                      { value: "PREMIUM", label: "Chỉ gói Premium" },
                    ]}
                  />
                </>
              )}
              <label className="inline-flex items-center gap-1 rounded-[6px] border border-[#CBD5E1] bg-white px-2 h-8 text-[11.5px] focus-within:border-[#1E56D9]">
                <span className="text-[#64748B]">USD/VND:</span>
                <input
                  type="number"
                  aria-label="Tỷ giá quy đổi USD sang VND"
                  value={fxInput}
                  onChange={(e) => setFxInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                      e.preventDefault()
                      void loadDashboard(Number(fxInput) || 26_500)
                    }
                  }}
                  onBlur={() => void loadDashboard(Number(fxInput) || 26_500)}
                  className="w-16 font-mono font-semibold text-[#0F172A] outline-none tabular-nums"
                />
              </label>
              <CobaltButton
                variant="secondary"
                size="sm"
                title="Làm mới dữ liệu tài chính"
                ariaLabel="Làm mới dữ liệu tài chính"
                onClick={() => void loadDashboard()}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
              </CobaltButton>
            </div>
          </CobaltPanel>

          {subTab === "analytics" && (
            <>
              {/* 1. Connected 4-Column CFO Executive Ribbon + 21-day Sparklines + AI Cost Efficiency Bar */}
              <ExecutiveFinOpsRibbon
                data={data}
                onJumpReconcile={() => setSubTab("reconcile")}
              />

              {/* 2. Charts Row 1: Paired Single-Axis Revenue/COGS + Margin Curve SVG & Stepped MRR Bridge Waterfall */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <CobaltPanel className="lg:col-span-8 p-4">
                  <RevenueCogsMarginSvgChart series={data.dailySeries} />
                </CobaltPanel>
                <CobaltPanel className="lg:col-span-4 p-4">
                  <MrrBridgeWaterfallSvg waterfall={data.mrrWaterfall} />
                </CobaltPanel>
              </div>

              {/* 3. Charts Row 2: Subscriber Margin Health Strip + Radar Table & Tapered Paywall Funnel */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <CobaltPanel className="lg:col-span-8 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-[14px] font-semibold text-[#0F172A]">
                        Radar Lãi/Lỗ Từng Thuê Bao
                      </h3>
                      <p className="text-[11.5px] text-[#64748B]">
                        Sắp xếp từ biên lợi nhuận thấp nhất lên cao nhất để phát hiện tức thời tài khoản tiêu thụ vượt biên (&lt; 30%)
                      </p>
                    </div>
                    <StatusBadge tone="cobalt">{data.subscriberEconomics.length} thuê bao Active</StatusBadge>
                  </div>

                  <SubscriberMarginHealthStrip
                    subscribers={data.subscriberEconomics}
                    zoneFilter={marginZoneFilter}
                    onChangeZone={setMarginZoneFilter}
                  />

                  {data.subscriberEconomics.length === 0 ? (
                    <div className="py-10 text-center text-[12.5px] text-[#64748B]">
                      Chưa có thuê bao trả phí đang hoạt động trong bộ lọc hiện tại.
                    </div>
                  ) : filteredSubscribers.length === 0 ? (
                    <div className="py-8 text-center text-[12.5px] text-[#64748B]">
                      Không có thuê bao nào nằm trong nhóm biên lãi đang chọn.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-[12px] tabular-nums">
                        <thead>
                          <tr className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                            <th className="py-2 pr-3">Nhà đầu tư</th>
                            <th className="py-2 px-2">Gói</th>
                            <th className="py-2 px-2 text-right">Thực thu/tháng</th>
                            <th className="py-2 px-2 text-right">Vốn AI kỳ này</th>
                            <th className="py-2 px-2 text-right">Lãi ròng</th>
                            <th className="py-2 px-2 text-right">Margin %</th>
                            <th className="py-2 px-2 text-right">Đồng hồ tuần</th>
                            {canWrite && <th className="py-2 pl-2 text-right">Thao tác</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#F1F5F9]">
                          {filteredSubscribers.map((sub) => {
                            const costRatioPct =
                              sub.monthlyRevenueVnd > 0
                                ? Math.min(100, Math.max(2, Math.round((sub.aiCogsVnd / sub.monthlyRevenueVnd) * 100)))
                                : sub.aiCogsVnd > 0
                                  ? 100
                                  : 0
                            const costBarColor =
                              sub.lowMarginAlert || sub.marginPct < 30
                                ? FINOPS_PALETTE.crimson
                                : sub.marginPct < 65
                                  ? FINOPS_PALETTE.amber
                                  : FINOPS_PALETTE.teal
                            const weekBarPct = Math.min(100, Math.max(0, sub.weekUsedPct))
                            return (
                              <tr key={sub.userId} className="hover:bg-[#F8FAFC]">
                                <td className="py-2 pr-3">
                                  <div className="font-medium text-[#0F172A]">{sub.displayName}</div>
                                  <div className="text-[10.5px] font-mono text-[#64748B]">{sub.emailMask}</div>
                                </td>
                                <td className="py-2 px-2">
                                  <StatusBadge tone={sub.planCode === "PREMIUM" ? "warn" : "cobalt"}>
                                    {sub.planCode} ({sub.cycleMonths}M)
                                  </StatusBadge>
                                </td>
                                <td className="py-2 px-2 text-right font-mono text-[#0F172A]">
                                  {fmtVnd(sub.monthlyRevenueVnd)}
                                </td>
                                <td className="py-2 px-2 text-right">
                                  <div className="font-mono text-[#C2410C]">{fmtVnd(sub.aiCogsVnd)}</div>
                                  <div
                                    title={`Vốn AI bằng ${costRatioPct}% doanh thu tháng`}
                                    className="mt-1 ml-auto h-1 w-14 rounded-full bg-[#F1F5F9] overflow-hidden"
                                  >
                                    <div
                                      style={{ width: `${costRatioPct}%`, backgroundColor: costBarColor }}
                                      className="h-full rounded-full"
                                    />
                                  </div>
                                </td>
                                <td className="py-2 px-2 text-right font-mono font-semibold text-[#0F172A]">
                                  {fmtVnd(sub.netProfitVnd)}
                                </td>
                                <td className="py-2 px-2 text-right">
                                  <StatusBadge
                                    tone={sub.lowMarginAlert || sub.marginPct < 30 ? "crit" : sub.marginPct < 65 ? "warn" : "good"}
                                  >
                                    {sub.marginPct}%
                                  </StatusBadge>
                                </td>
                                <td className="py-2 px-2 text-right">
                                  <div className="font-mono text-[#334155]">
                                    {sub.weekUsedPct}% ({fmtTokens(sub.weekUsedTokens)})
                                  </div>
                                  <div className="mt-1 ml-auto h-1 w-16 rounded-full bg-[#F1F5F9] overflow-hidden">
                                    <div
                                      style={{
                                        width: `${weekBarPct}%`,
                                        backgroundColor:
                                          weekBarPct >= 90
                                            ? FINOPS_PALETTE.crimson
                                            : weekBarPct >= 70
                                              ? FINOPS_PALETTE.amber
                                              : FINOPS_PALETTE.cobalt,
                                      }}
                                      className="h-full rounded-full"
                                    />
                                  </div>
                                </td>
                                {canWrite && (
                                  <td className="py-2 pl-2 text-right">
                                    <CobaltButton
                                      variant="ghost"
                                      size="sm"
                                      onClick={() =>
                                        triggerReconcile({
                                          action: "RESET_USER_WEEKLY_METER",
                                          targetUserId: sub.userId,
                                          summary: `Làm mới đồng hồ Token tuần về 0% cho ${sub.emailMask}`,
                                        })
                                      }
                                    >
                                      <RotateCcw className="w-3 h-3 mr-1" />
                                      Reset 0%
                                    </CobaltButton>
                                  </td>
                                )}
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CobaltPanel>

                <CobaltPanel className="lg:col-span-4 p-4">
                  <PaywallConversionFunnelSvg funnel={data.funnel} />
                </CobaltPanel>
              </div>
            </>
          )}

          {/* TAB 2: LIVE PLAN & LIQUID-GLASS CTA STUDIO */}
          {subTab === "plans" && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <CobaltPanel className="lg:col-span-7 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E2E8F0]">
                  <div>
                    <h3 className="text-[15px] font-semibold text-[#0F172A]">
                      Cấu Hình Trực Tiếp Gói Cước & Giá Chiến Dịch
                    </h3>
                    <p className="text-[12px] text-[#64748B]">
                      Mọi thay đổi phát hành có hiệu lực tức thời trên toàn sàn mà không cần sửa code hay build lại
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {(["FREE", "PRO", "PREMIUM"] as const).map((code) => (
                      <CobaltButton
                        key={code}
                        variant={editingPlanCode === code ? "cobalt" : "secondary"}
                        size="sm"
                        onClick={() => {
                          setEditingPlanCode(code)
                          applyPlanToForm(data.plans, code)
                        }}
                      >
                        {code}
                      </CobaltButton>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-[12.5px]">
                  <label className="space-y-1">
                    <span className="font-medium text-[#334155]">Giá gốc niêm yết (VND / tháng)</span>
                    <input
                      type="number"
                      disabled={editingPlanCode === "FREE" || !canWrite}
                      value={planListPrice}
                      onChange={(e) => setPlanListPrice(Number(e.target.value))}
                      className="w-full h-9 rounded-[6px] border border-[#CBD5E1] px-3 font-mono text-[#0F172A] disabled:bg-[#F1F5F9]"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="font-medium text-[#334155]">
                      Giá Sale chiến dịch (Để trống nếu không chạy Sale)
                    </span>
                    <input
                      type="number"
                      disabled={editingPlanCode === "FREE" || !canWrite}
                      value={planSalePrice}
                      onChange={(e) => setPlanSalePrice(e.target.value)}
                      placeholder="VD: 75000"
                      className="w-full h-9 rounded-[6px] border border-[#CBD5E1] px-3 font-mono text-[#0F172A] placeholder:font-sans disabled:bg-[#F1F5F9]"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="font-medium text-[#334155]">Nhãn chiến dịch hiển thị</span>
                    <input
                      type="text"
                      disabled={editingPlanCode === "FREE" || !canWrite}
                      value={planCampaignLabel}
                      onChange={(e) => setPlanCampaignLabel(e.target.value)}
                      placeholder="VD: Ưu đãi ra mắt"
                      className="w-full h-9 rounded-[6px] border border-[#CBD5E1] px-3 text-[#0F172A] disabled:bg-[#F1F5F9]"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="font-medium text-[#334155]">Tự động tắt Sale vào thời điểm</span>
                    <input
                      type="datetime-local"
                      disabled={editingPlanCode === "FREE" || !canWrite}
                      value={planCampaignEnds}
                      onChange={(e) => setPlanCampaignEnds(e.target.value)}
                      className="w-full h-9 rounded-[6px] border border-[#CBD5E1] px-3 font-mono text-[#0F172A] disabled:bg-[#F1F5F9]"
                    />
                  </label>

                  <label className="space-y-1 sm:col-span-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-[#334155]">Hạn mức Token Quy đổi / Tuần</span>
                      <span className="text-[11.5px] font-medium text-[#1E56D9] tabular-nums">
                        Hiển thị trên bảng giá: ~{formatMonthlyTokensVi(planWeeklyQuota)} tokens / tháng
                      </span>
                    </div>
                    <input
                      type="number"
                      disabled={!canWrite}
                      value={planWeeklyQuota}
                      onChange={(e) => setPlanWeeklyQuota(Number(e.target.value))}
                      className="w-full h-9 rounded-[6px] border border-[#CBD5E1] px-3 font-mono text-[#0F172A]"
                    />
                  </label>

                  {editingPlanCode !== "FREE" && (
                    <>
                      <label className="space-y-1">
                        <span className="font-medium text-[#334155]">Chiết khấu chu kỳ 3 tháng (%)</span>
                        <input
                          type="number"
                          disabled={!canWrite}
                          value={disc3m}
                          onChange={(e) => setDisc3m(Number(e.target.value))}
                          className="w-full h-9 rounded-[6px] border border-[#CBD5E1] px-3 font-mono text-[#0F172A]"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="font-medium text-[#334155]">Chiết khấu chu kỳ 12 tháng (%)</span>
                        <input
                          type="number"
                          disabled={!canWrite}
                          value={disc12m}
                          onChange={(e) => setDisc12m(Number(e.target.value))}
                          className="w-full h-9 rounded-[6px] border border-[#CBD5E1] px-3 font-mono text-[#0F172A]"
                        />
                      </label>
                    </>
                  )}
                </div>

                {canWrite && (
                  <div className="pt-2 flex justify-end">
                    <CobaltButton variant="cobalt" onClick={handleSavePlan}>
                      <Sliders className="w-3.5 h-3.5 mr-1.5" />
                      Lưu & Phát hành trực tiếp (Step-Up Sudo)
                    </CobaltButton>
                  </div>
                )}
              </CobaltPanel>

              {/* Live Preview & Margin Guardrail Panel */}
              <CobaltPanel className="lg:col-span-5 p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-[14.5px] font-semibold text-[#0F172A]">
                      Xem Trước Trực Tiếp CTA ({editingPlanCode}) & Biên Lãi
                    </h3>
                    <p className="text-[12px] text-[#64748B]">
                      Đúng gói đang chỉnh sửa, hạn mức quy đổi tháng và giá hiệu lực
                    </p>
                  </div>
                  <div className="inline-flex rounded-[6px] border border-[#CBD5E1] bg-[#F8FAFC] p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setPreviewTheme("light")}
                      className={`rounded-[4px] px-2 py-1 font-medium transition-colors cursor-pointer ${
                        previewTheme === "light"
                          ? "bg-white text-[#0F172A] shadow-xs"
                          : "text-[#64748B] hover:text-[#0F172A]"
                      }`}
                    >
                      Sáng
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewTheme("dark")}
                      className={`rounded-[4px] px-2 py-1 font-medium transition-colors cursor-pointer ${
                        previewTheme === "dark"
                          ? "bg-[#0F172A] text-white"
                          : "text-[#64748B] hover:text-[#0F172A]"
                      }`}
                    >
                      Tối
                    </button>
                  </div>
                </div>

                {(() => {
                  const previewTarget: "PRO" | "PREMIUM" =
                    editingPlanCode === "PREMIUM" ? "PREMIUM" : "PRO"
                  const freeRef = data.plans.find((p) => p.code === "FREE")
                  const proRef = data.plans.find((p) => p.code === "PRO")
                  const livePrice =
                    editingPlanCode === "FREE"
                      ? (proRef?.salePriceVnd ?? proRef?.listPriceVnd ?? 75_000)
                      : planSalePrice.trim() !== ""
                        ? Number(planSalePrice)
                        : planListPrice
                  const liveListPrice =
                    editingPlanCode === "FREE"
                      ? (proRef?.listPriceVnd ?? 99_000)
                      : planListPrice
                  const liveWeeklyQuota =
                    editingPlanCode === "FREE"
                      ? (proRef?.weeklyTokenQuota ?? 2_200_000)
                      : planWeeklyQuota
                  const liveFreeWeekly =
                    editingPlanCode === "FREE"
                      ? planWeeklyQuota
                      : (freeRef?.weeklyTokenQuota ?? 187_500)
                  const liveProWeekly =
                    editingPlanCode === "PRO"
                      ? planWeeklyQuota
                      : (proRef?.weeklyTokenQuota ?? 2_200_000)
                  return (
                    <div
                      style={PREVIEW_THEME_VARS[previewTheme]}
                      className={`rounded-[10px] border p-3.5 space-y-3 ${
                        previewTheme === "dark"
                          ? "border-[#202938] bg-[#11161F]"
                          : "border-[#E2E8F0] bg-[#FFFFFF]"
                      }`}
                    >
                      <AtmosphericUpgradeCTA
                        currentPlanCode={previewTarget === "PREMIUM" ? "PRO" : "FREE"}
                        targetPlanCode={previewTarget}
                        priceVnd={livePrice}
                        listPriceVnd={liveListPrice}
                        campaignLabel={planCampaignLabel.trim() || null}
                        targetWeeklyQuota={liveWeeklyQuota}
                        freeWeeklyQuota={liveFreeWeekly}
                        proWeeklyQuota={liveProWeekly}
                        variant="popover"
                        onClick={() => {}}
                      />
                      <div className="max-w-[232px]">
                        <div
                          className={`mb-1 text-[10.5px] font-medium ${
                            previewTheme === "dark" ? "text-[#9AA8B8]" : "text-[#64748B]"
                          }`}
                        >
                          Bản thu gọn trên thanh điều hướng (Sidebar):
                        </div>
                        <AtmosphericUpgradeCTA
                          currentPlanCode={previewTarget === "PREMIUM" ? "PRO" : "FREE"}
                          targetPlanCode={previewTarget}
                          priceVnd={livePrice}
                          listPriceVnd={liveListPrice}
                          campaignLabel={planCampaignLabel.trim() || null}
                          targetWeeklyQuota={liveWeeklyQuota}
                          freeWeeklyQuota={liveFreeWeekly}
                          proWeeklyQuota={liveProWeekly}
                          variant="sidebar"
                          onClick={() => {}}
                        />
                      </div>
                    </div>
                  )
                })()}

                {(() => {
                  const worstMonthlyCogs = Math.round(
                    ((planWeeklyQuota * 4.33) / 1_000_000) * 0.155 * data.usdVndRate,
                  )
                  const activePrice =
                    planSalePrice.trim() !== "" ? Number(planSalePrice) : planListPrice
                  const worstProfit = activePrice - worstMonthlyCogs
                  const worstPct =
                    activePrice > 0 ? Math.round((worstProfit / activePrice) * 1000) / 10 : 0

                  return (
                    <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3.5 space-y-2 text-[12px] tabular-nums">
                      <div className="font-semibold text-[#0F172A]">
                        Kiểm định Rủi ro Giá vốn Kịch Trần (100% Burn cả 4,33 tuần)
                      </div>
                      <div className="flex justify-between text-[#475569]">
                        <span>Tổng Token tối đa / tháng:</span>
                        <strong className="font-mono text-[#0F172A]">
                          {fmtTokens(Math.round(planWeeklyQuota * 4.33))} tokens
                        </strong>
                      </div>
                      <div className="flex justify-between text-[#475569]">
                        <span>Giá vốn AI tối đa (100% quota):</span>
                        <strong className="font-mono text-[#C2410C]">{fmtVnd(worstMonthlyCogs)}</strong>
                      </div>
                      {editingPlanCode !== "FREE" && (
                        <div className="flex justify-between items-center pt-1.5 border-t border-[#E2E8F0]">
                          <span>Lãi gộp kịch bản xấu nhất:</span>
                          <StatusBadge tone={worstProfit > 0 ? (worstPct >= 35 ? "good" : "warn") : "crit"}>
                            {fmtVnd(worstProfit)} ({worstPct}%)
                          </StatusBadge>
                        </div>
                      )}
                    </div>
                  )
                })()}
              </CobaltPanel>
            </div>
          )}

          {/* TAB 3: COUPON STUDIO WITH MARGIN GUARDRAIL */}
          {subTab === "coupons" && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {canWrite && (
                <CobaltPanel className="lg:col-span-5 p-5 space-y-3.5">
                  <div>
                    <h3 className="text-[14.5px] font-semibold text-[#0F172A]">
                      Tạo / Cập Nhật Mã Giảm Giá (Không Cần Sửa Code)
                    </h3>
                    <p className="text-[12px] text-[#64748B]">
                      Hỗ trợ mã giảm %, giảm tiền mặt VND hoặc mã tặng VIP 100% (kích hoạt 0đ không cần QR)
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12.5px]">
                    <label className="space-y-1">
                      <span className="font-medium text-[#334155]">Mã Coupon (In hoa)</span>
                      <input
                        type="text"
                        value={cpCode}
                        onChange={(e) => setCpCode(e.target.value.toUpperCase())}
                        placeholder="VD: KHAIXUAN20"
                        className="w-full h-9 rounded-[6px] border border-[#CBD5E1] px-3 font-mono uppercase text-[#0F172A]"
                      />
                    </label>
                    <div className="space-y-1">
                      <span className="block font-medium text-[#334155]">Hình thức giảm</span>
                      <CobaltSelect
                        ariaLabel="Hình thức giảm giá"
                        value={cpType}
                        onChange={(v) => setCpType(v as "PERCENTAGE" | "FIXED_VND")}
                        className="w-full"
                        options={[
                          { value: "PERCENTAGE", label: "Theo phần trăm (%)" },
                          { value: "FIXED_VND", label: "Trừ tiền mặt (VND)" },
                        ]}
                      />
                    </div>
                    <label className="space-y-1">
                      <span className="font-medium text-[#334155]">
                        Mức giảm ({cpType === "PERCENTAGE" ? "1–100%" : "VND"})
                      </span>
                      <input
                        type="number"
                        value={cpValue}
                        onChange={(e) => setCpValue(Number(e.target.value))}
                        className="w-full h-9 rounded-[6px] border border-[#CBD5E1] px-3 font-mono text-[#0F172A]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-medium text-[#334155]">Trần giảm tối đa VND (Tùy chọn)</span>
                      <input
                        type="number"
                        value={cpMaxVnd}
                        onChange={(e) => setCpMaxVnd(e.target.value)}
                        placeholder="Không giới hạn"
                        className="w-full h-9 rounded-[6px] border border-[#CBD5E1] px-3 font-mono text-[#0F172A] placeholder:font-sans"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-medium text-[#334155]">Tổng số lượt dùng tối đa</span>
                      <input
                        type="number"
                        value={cpMaxUses}
                        onChange={(e) => setCpMaxUses(e.target.value)}
                        placeholder="Để trống = Không giới hạn"
                        className="w-full h-9 rounded-[6px] border border-[#CBD5E1] px-3 font-mono text-[#0F172A] placeholder:font-sans"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-medium text-[#334155]">Ghi chú nội bộ</span>
                      <input
                        type="text"
                        value={cpDesc}
                        onChange={(e) => setCpDesc(e.target.value)}
                        placeholder="VD: Tri ân khách hàng"
                        className="w-full h-9 rounded-[6px] border border-[#CBD5E1] px-3 text-[#0F172A]"
                      />
                    </label>
                  </div>

                  <label className="flex items-center gap-2 text-[12px] text-[#334155] pt-1">
                    <input
                      type="checkbox"
                      checked={cpAllowStack}
                      onChange={(e) => setCpAllowStack(e.target.checked)}
                    />
                    <span>Cho phép cộng gộp chồng lên Giá Sale chiến dịch toàn sàn</span>
                  </label>

                  {/* Margin Guardrail Box */}
                  <div className="rounded-[8px] border border-[#E2E8F0] bg-[#F8FAFC] p-3 text-[12px] space-y-1 tabular-nums">
                    <div className="font-semibold text-[#0F172A]">
                      Máy tính Bảo vệ Biên lợi nhuận trên Gói Pro ({fmtVnd(couponGuardrail.proBase)})
                    </div>
                    <div className="flex justify-between text-[#475569]">
                      <span>Thực thu sau mã:</span>
                      <strong className="font-mono text-[#0F172A]">{fmtVnd(couponGuardrail.netPro)}</strong>
                    </div>
                    <div className="flex justify-between items-center">
                      <span>Lãi gộp nếu user đốt 100% quota cả tháng:</span>
                      <StatusBadge
                        tone={
                          couponGuardrail.worstProfit >= 15_000
                            ? "good"
                            : couponGuardrail.worstProfit >= 0
                              ? "warn"
                              : "crit"
                        }
                      >
                        {fmtVnd(couponGuardrail.worstProfit)} ({couponGuardrail.worstMarginPct}%)
                      </StatusBadge>
                    </div>
                  </div>

                  <CobaltButton variant="cobalt" onClick={handleCreateCoupon}>
                    Phát hành Mã Giảm Giá (Step-Up Sudo)
                  </CobaltButton>
                </CobaltPanel>
              )}

              <CobaltPanel className={`${canWrite ? "lg:col-span-7" : "lg:col-span-12"} p-5 space-y-3`}>
                <h3 className="text-[14.5px] font-semibold text-[#0F172A]">
                  Danh Sách Mã Giảm Giá ({data.coupons.length})
                </h3>
                {data.coupons.length === 0 ? (
                  <div className="py-10 text-center text-[12.5px] text-[#64748B]">
                    Chưa có mã giảm giá nào được tạo.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-[12px] tabular-nums">
                      <thead>
                        <tr className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                          <th className="py-2 pr-3">Mã</th>
                          <th className="py-2 px-2">Mức giảm</th>
                          <th className="py-2 px-2">Đã dùng / Giới hạn</th>
                          <th className="py-2 px-2">Cộng gộp Sale</th>
                          <th className="py-2 px-2">Trạng thái</th>
                          {canWrite && <th className="py-2 pl-2 text-right">Điều khiển</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9]">
                        {data.coupons.map((c) => (
                          <tr key={c.id} className="hover:bg-[#F8FAFC]">
                            <td className="py-2.5 pr-3">
                              <div className="font-mono font-bold text-[#0F172A]">{c.code}</div>
                              {c.description && (
                                <div className="text-[10.5px] text-[#64748B]">{c.description}</div>
                              )}
                            </td>
                            <td className="py-2.5 px-2 font-mono font-semibold text-[#0E856F]">
                              {c.discountType === "PERCENTAGE"
                                ? `-${c.discountValue}%`
                                : `-${fmtVnd(c.discountValue)}`}
                            </td>
                            <td className="py-2.5 px-2 text-[#334155]">
                              <span className="font-mono font-semibold">{c.usedCount}</span> đã thanh toán
                              {c.reservedCount > 0 ? (
                                <>
                                  {" "}
                                  (<span className="font-mono">+{c.reservedCount}</span> giữ QR)
                                </>
                              ) : (
                                ""
                              )}{" "}
                              / <span className="font-mono">{c.maxRedemptions ?? "∞"}</span>
                            </td>
                            <td className="py-2.5 px-2 text-[#475569]">
                              {c.allowStackWithCampaign ? "Có" : "Không"}
                            </td>
                            <td className="py-2.5 px-2">
                              <StatusBadge tone={c.isActive ? "good" : "neutral"}>
                                {c.isActive ? "Đang mở" : "Tạm dừng"}
                              </StatusBadge>
                            </td>
                            {canWrite && (
                              <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                                <CobaltButton
                                  variant="secondary"
                                  size="sm"
                                  className="whitespace-nowrap"
                                  onClick={() => handleToggleCoupon(c)}
                                >
                                  {c.isActive ? "Tạm dừng" : "Mở lại"}
                                </CobaltButton>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CobaltPanel>
            </div>
          )}

          {/* TAB 4: VIETQR RECONCILIATION & EXCEPTION GOVERNANCE */}
          {subTab === "reconcile" && (
            <div className="space-y-4">
              {/* Unmatched Orphan Bank Transfers */}
              {data.orphanWebhooks.length > 0 && (
                <CobaltPanel className="p-4 space-y-3 border-[#F59E0B]">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-[#B45309]" />
                    <h3 className="text-[14px] font-semibold text-[#0F172A]">
                      Giao Dịch Ngân Hàng Cần Rà Soát / Thiếu Mã Đơn ({data.orphanWebhooks.length})
                    </h3>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-[12px] tabular-nums">
                      <thead>
                        <tr className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                          <th className="py-2 pr-3">Cổng / Mã GD</th>
                          <th className="py-2 px-2 text-right">Số tiền nhận</th>
                          <th className="py-2 px-2">Nội dung chuyển khoản gốc</th>
                          <th className="py-2 px-2">Phân loại</th>
                          {canWrite && <th className="py-2 pl-2 text-right">Khớp tay vào Mã đơn</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9]">
                        {data.orphanWebhooks.map((w) => (
                          <tr key={w.id}>
                            <td className="py-2 pr-3 font-mono text-[#0F172A]">
                              {w.provider} · {w.gatewayTxId}
                            </td>
                            <td className="py-2 px-2 text-right font-mono font-semibold text-[#0E856F]">
                              {fmtVnd(w.amountVnd)}
                            </td>
                            <td className="py-2 px-2 font-mono text-[11px] text-[#334155]">
                              {w.rawTransferContent || "—"}
                            </td>
                            <td className="py-2 px-2">
                              <StatusBadge tone="warn">{w.processStatus}</StatusBadge>
                            </td>
                            {canWrite && (
                              <td className="py-2 pl-2 text-right">
                                <div className="inline-flex items-center gap-1.5">
                                  <input
                                    type="text"
                                    aria-label={`Nhập mã đơn cần khớp cho giao dịch ${w.gatewayTxId}`}
                                    placeholder="AII..."
                                    value={manualMatchOrderCode[w.id] ?? w.orderCode ?? ""}
                                    onChange={(e) =>
                                      setManualMatchOrderCode((prev) => ({
                                        ...prev,
                                        [w.id]: e.target.value.toUpperCase(),
                                      }))
                                    }
                                    className="h-7 w-28 rounded border border-[#CBD5E1] px-2 font-mono text-[11.5px] uppercase"
                                  />
                                  <CobaltButton
                                    variant="cobalt"
                                    size="sm"
                                    onClick={() => {
                                      const targetCode = (
                                        manualMatchOrderCode[w.id] ??
                                        w.orderCode ??
                                        ""
                                      ).trim()
                                      if (!targetCode) {
                                        onNotify("Vui lòng nhập mã đơn AII... cần khớp.")
                                        return
                                      }
                                      triggerReconcile({
                                        action: "MANUAL_SETTLE_ORDER",
                                        orderCode: targetCode,
                                        orphanWebhookId: w.id,
                                        summary: `Khớp giao dịch ngân hàng ${w.gatewayTxId} (${fmtVnd(
                                          w.amountVnd,
                                        )}) vào đơn ${targetCode}`,
                                      })
                                    }}
                                  >
                                    Khớp & Kích hoạt
                                  </CobaltButton>
                                </div>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </CobaltPanel>
              )}

              {/* Full Order Ledger */}
              <CobaltPanel className="p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-[14.5px] font-semibold text-[#0F172A]">
                    Sổ Cái Đơn Hàng VietQR & Xử Lý Tiền Dư / Hoàn Tiền ({filteredOrders.length})
                  </h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
                      <input
                        type="search"
                        aria-label="Tìm theo mã đơn, tên hoặc email khách hàng"
                        value={orderSearch}
                        onChange={(e) => setOrderSearch(e.target.value)}
                        placeholder="Tìm mã đơn / khách hàng…"
                        className="h-8 w-52 rounded-[6px] border border-[#CBD5E1] bg-white pl-8 pr-2.5 text-[12px] text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#1E56D9] focus:outline-none"
                      />
                    </div>
                    <CobaltSelect
                      ariaLabel="Lọc trạng thái đơn hàng"
                      value={orderStatusFilter}
                      onChange={setOrderStatusFilter}
                      options={[
                        { value: "ALL", label: "Tất cả trạng thái" },
                        { value: "PAID", label: "Đã thanh toán" },
                        { value: "PAID_LATE_REVIVED", label: "Tiền về muộn tự phục hồi" },
                        { value: "OVERPAID_FLAGGED", label: "Chuyển dư / Chuyển đúp" },
                        { value: "UNDERPAID", label: "Chuyển thiếu" },
                        { value: "PENDING", label: "Đang chờ quét QR" },
                        { value: "REFUNDED", label: "Đã hoàn tiền" },
                      ]}
                    />
                  </div>
                </div>

                {filteredOrders.length === 0 ? (
                  <div className="py-10 text-center text-[12.5px] text-[#64748B]">
                    Không có đơn hàng nào khớp bộ lọc trạng thái.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-[12px] tabular-nums">
                      <thead>
                        <tr className="border-b border-[#E2E8F0] text-[11px] text-[#64748B]">
                          <th className="py-2 pr-3">Mã đơn</th>
                          <th className="py-2 px-2">Khách hàng</th>
                          <th className="py-2 px-2">Gói</th>
                          <th className="py-2 px-2 text-right">Cần thu</th>
                          <th className="py-2 px-2 text-right">Thực nhận</th>
                          <th className="py-2 px-2">Tiền dư / STK Hoàn</th>
                          <th className="py-2 px-2">Trạng thái</th>
                          {canWrite && <th className="py-2 pl-2 text-right">Thao tác Sudo</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1F5F9]">
                        {filteredOrders.map((o) => {
                          const bankObj =
                            o.refundBankInfo && typeof o.refundBankInfo === "object"
                              ? (o.refundBankInfo as Record<string, string>)
                              : null
                          return (
                            <tr key={o.id} className="hover:bg-[#F8FAFC]">
                              <td className="py-2.5 pr-3 font-mono font-bold text-[#0F172A]">
                                {o.orderCode}
                              </td>
                              <td className="py-2.5 px-2">
                                <div className="text-[#0F172A] font-medium">{o.userDisplayName}</div>
                                <div className="text-[10.5px] font-mono text-[#64748B]">
                                  {o.userEmailMask}
                                </div>
                              </td>
                              <td className="py-2.5 px-2 font-medium text-[#334155]">
                                {o.planCode} · {o.cycleMonths}M
                                {o.couponCodeSnapshot && (
                                  <span className="ml-1 text-[10.5px] font-mono text-[#0E856F]">
                                    ({o.couponCodeSnapshot})
                                  </span>
                                )}
                              </td>
                              <td className="py-2.5 px-2 text-right font-mono text-[#0F172A]">
                                {fmtVnd(o.finalAmountVnd)}
                              </td>
                              <td className="py-2.5 px-2 text-right font-mono font-semibold text-[#0F172A]">
                                {fmtVnd(o.paidAmountVnd)}
                              </td>
                              <td className="py-2.5 px-2 text-[11px]">
                                {o.surplusVnd > 0 ? (
                                  <div>
                                    <span className="font-mono font-semibold text-[#B45309]">
                                      +{fmtVnd(o.surplusVnd)}{" "}
                                      <span className="font-sans">({formatSurplusStatusVi(o.surplusStatus)})</span>
                                    </span>
                                    {bankObj && (
                                      <div className="text-[#475569]">
                                        {bankObj.bankName} ·{" "}
                                        <span className="font-mono">{bankObj.accountNumber}</span> ·{" "}
                                        {bankObj.accountHolder}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  "—"
                                )}
                              </td>
                              <td className="py-2.5 px-2">
                                <StatusBadge
                                  tone={
                                    o.status === "PAID" || o.status === "PAID_LATE_REVIVED"
                                      ? "good"
                                      : o.status === "OVERPAID_FLAGGED" || o.status === "UNDERPAID"
                                        ? "warn"
                                        : "neutral"
                                  }
                                >
                                  {formatAdminOrderStatusVi(o.status)}
                                </StatusBadge>
                              </td>
                              {canWrite && (
                                <td className="py-2.5 pl-2 text-right">
                                  <div className="inline-flex flex-wrap justify-end gap-1">
                                    {(o.status === "PENDING" ||
                                      o.status === "UNDERPAID" ||
                                      o.status === "EXPIRED") && (
                                      <CobaltButton
                                        variant="cobalt"
                                        size="sm"
                                        onClick={() =>
                                          triggerReconcile({
                                            action: "MANUAL_SETTLE_ORDER",
                                            orderCode: o.orderCode,
                                            summary: `Kích hoạt thủ công đơn ${o.orderCode} (${o.planCode})`,
                                          })
                                        }
                                      >
                                        <CheckCircle2 className="w-3 h-3 mr-1" />
                                        Kích hoạt
                                      </CobaltButton>
                                    )}
                                    {o.surplusVnd > 0 &&
                                      o.surplusStatus !== "REFUNDED" &&
                                      o.surplusStatus !== "EXTENDED_DAYS" && (
                                        <CobaltButton
                                          variant="secondary"
                                          size="sm"
                                          onClick={() =>
                                            triggerReconcile({
                                              action: "MARK_SURPLUS_REFUNDED",
                                              orderCode: o.orderCode,
                                              summary: `Xác nhận đã chuyển hoàn tiền dư ${fmtVnd(
                                                o.surplusVnd,
                                              )} của đơn ${o.orderCode}`,
                                            })
                                          }
                                        >
                                          Đã hoàn tiền dư
                                        </CobaltButton>
                                      )}
                                    {(o.status === "PAID" ||
                                      o.status === "PAID_LATE_REVIVED" ||
                                      o.status === "OVERPAID_FLAGGED") && (
                                      <HoldToConfirmButton
                                        variant="danger"
                                        label="Giữ hoàn hủy"
                                        doneLabel="Đang mở Sudo"
                                        onConfirm={() =>
                                          triggerReconcile({
                                            action: "FULL_ORDER_REFUND",
                                            orderCode: o.orderCode,
                                            summary: `Hoàn tiền toàn phần & thu hồi gói đơn ${o.orderCode}`,
                                          })
                                        }
                                      />
                                    )}
                                  </div>
                                </td>
                              )}
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </CobaltPanel>
            </div>
          )}
        </div>
      )}
    </PanelDataBoundary>
  )
}
