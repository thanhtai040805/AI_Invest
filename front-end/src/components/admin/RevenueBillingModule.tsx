"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  RotateCcw,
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
import type { CtaSceneKey } from "@/lib/api/billing"
import { AtmosphericUpgradeCTA } from "@/components/billing/AtmosphericUpgradeCTA"
import {
  CobaltButton,
  CobaltPanel,
  CobaltSelect,
  OdometerValue,
  PanelDataBoundary,
  StatusBadge,
} from "./AdminPrimitives"
import type { StepUpTriggerPayload } from "./UserManagementModule"

// Validated 4-Slot Categorical Palette (validate_palette.js 5/5 PASS: CVD ΔE 13.7, Normal ΔE 27.1)
const PALETTE = {
  revenueCobalt: "#1E56D9",
  cogsTerracotta: "#C2410C",
  marginTeal: "#0D9488",
  promoViolet: "#7C3AED",
} as const

function fmtVnd(n: number): string {
  return `${Math.round(n).toLocaleString("vi-VN")} ₫`
}

function fmtCompactVnd(n: number): string {
  const abs = Math.abs(n)
  const sign = n < 0 ? "-" : ""
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(2)} tỷ`
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(2)} tr`
  if (abs >= 1_000) return `${sign}${Math.round(abs / 1_000).toLocaleString("vi-VN")}K`
  return `${sign}${Math.round(abs)} ₫`
}

function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`
  return String(n)
}

const CTA_SCENE_OPTIONS: Array<{ value: string; label: string; sceneKey: CtaSceneKey }> = [
  { value: "", label: "Tự động theo Thời tiết & Khung giờ thực", sceneKey: "CERULEAN_NOON_SKY" },
  { value: "GOLDEN_MORNING_SKY", label: "Kính Nắng Sớm Ban Mai", sceneKey: "GOLDEN_MORNING_SKY" },
  { value: "CERULEAN_NOON_SKY", label: "Kính Ngọc Lam Giữa Ngày", sceneKey: "CERULEAN_NOON_SKY" },
  { value: "AMBER_SUNSET_SKY", label: "Kính Ráng Chiều Hoàng Hôn", sceneKey: "AMBER_SUNSET_SKY" },
  { value: "VELVET_STARLIGHT_NIGHT", label: "Kính Đêm Sao Tĩnh Lặng", sceneKey: "VELVET_STARLIGHT_NIGHT" },
  { value: "MISTY_RAIN_GLASS", label: "Kính Sương Mưa Đọng Giọt", sceneKey: "MISTY_RAIN_GLASS" },
  { value: "FESTIVE_ROYAL_GLASS", label: "Kính Lễ Hội Vàng Kim (Tết / Sự kiện)", sceneKey: "FESTIVE_ROYAL_GLASS" },
]

/**
 * Paired Single-Axis Chart (Strict DataViz Compliance: NEVER dual-axis on one plot!):
 * Top Plot: Net Revenue (VND) vs AI COGS (VND) grouped bars with 2px gap & 4px rounded tops.
 * Bottom Aligned Plot: Gross Margin (%) single-axis curve (0%..100%).
 */
function RevenueVsCogsPairedChart({
  series,
}: {
  series: AdminRevenueDashboardResponse["dailySeries"]
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null)
  const visible = series.slice(-21)
  const maxVnd = useMemo(
    () => Math.max(100_000, ...visible.map((d) => Math.max(d.netRevenueVnd, d.aiCogsVnd))),
    [visible],
  )

  const hovered = hoverIdx !== null ? visible[hoverIdx] ?? null : null

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-[14px] font-semibold text-[#0F172A]">
            Doanh Thu Thực Thu vs. Giá Vốn AI Hàng Ngày & Biên Lợi Nhuận Gộp
          </h3>
          <p className="text-[11.5px] text-[#64748B]">
            Hai hệ trục độc lập đồng bộ ngày (tránh sai lệch thị giác trục kép) · Rê chuột để soi từng phiên
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-[#334155]">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[2px]" style={{ backgroundColor: PALETTE.revenueCobalt }} />
            <span>Doanh thu thuần</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-[2px]" style={{ backgroundColor: PALETTE.cogsTerracotta }} />
            <span>Giá vốn AI (COGS)</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: PALETTE.marginTeal }} />
            <span>Biên lãi gộp (%)</span>
          </span>
        </div>
      </div>

      <div className="h-6 flex items-center justify-between rounded-[6px] bg-[#F8FAFC] px-3 text-[11.5px] font-mono tabular-nums text-[#0F172A]">
        {hovered ? (
          <>
            <span className="font-semibold">{hovered.date}</span>
            <span>Thu: {fmtVnd(hovered.netRevenueVnd)}</span>
            <span>Vốn AI: {fmtVnd(hovered.aiCogsVnd)}</span>
            <span>
              Lãi gộp: {fmtVnd(hovered.grossProfitVnd)}
              {hovered.grossMarginPct !== null ? ` (${hovered.grossMarginPct}%)` : ""}
            </span>
          </>
        ) : (
          <span className="font-sans text-[#64748B]">
            Rê chuột lên cột ngày bất kỳ để xem đối chiếu Doanh thu — Giá vốn AI — Lãi gộp
          </span>
        )}
      </div>

      {/* Plot 1: Single-Axis VND Magnitude */}
      <div className="relative h-40 w-full flex items-end gap-1 pt-4 pb-1 px-1.5 border-b border-[#E2E8F0] overflow-hidden">
        {visible.map((d, idx) => {
          const revH = Math.round((d.netRevenueVnd / maxVnd) * 124)
          const cogsH = Math.round((d.aiCogsVnd / maxVnd) * 124)
          const isHov = hoverIdx === idx
          return (
            <div
              key={d.date}
              onPointerEnter={() => setHoverIdx(idx)}
              onPointerLeave={() => setHoverIdx(null)}
              className={`flex-1 min-w-0 h-full flex items-end justify-center gap-[2px] rounded-t-[4px] px-0.5 cursor-pointer transition-colors ${
                isHov ? "bg-[#EFF4FF]" : ""
              }`}
            >
              <div
                style={{
                  height: `${Math.max(d.netRevenueVnd > 0 ? 4 : 1, revH)}px`,
                  backgroundColor: PALETTE.revenueCobalt,
                }}
                className="w-2 max-w-[44%] rounded-t-[4px] transition-all"
              />
              <div
                style={{
                  height: `${Math.max(d.aiCogsVnd > 0 ? 4 : 1, cogsH)}px`,
                  backgroundColor: PALETTE.cogsTerracotta,
                }}
                className="w-2 max-w-[44%] rounded-t-[4px] transition-all"
              />
            </div>
          )
        })}
      </div>

      {/* Plot 2: Aligned Single-Axis Gross Margin % Strip */}
      <div className="flex items-center gap-1 px-1.5 pt-1 overflow-hidden">
        {visible.map((d, idx) => {
          const m = d.grossMarginPct
          const clamped = m === null ? null : Math.max(0, Math.min(100, m))
          return (
            <div
              key={`m-${d.date}`}
              onPointerEnter={() => setHoverIdx(idx)}
              onPointerLeave={() => setHoverIdx(null)}
              className="flex-1 min-w-0 flex flex-col items-center gap-1 cursor-pointer"
            >
              <div className="h-8 w-2 rounded-full bg-[#F1F5F9] flex items-end overflow-hidden">
                {clamped !== null && (
                  <div
                    style={{
                      height: `${Math.max(12, clamped)}%`,
                      backgroundColor: m !== null && m < 30 ? PALETTE.cogsTerracotta : PALETTE.marginTeal,
                    }}
                    className="w-full rounded-full"
                  />
                )}
              </div>
              <span className="text-[9.5px] font-mono tabular-nums text-[#64748B]">
                {d.date.slice(8)}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function MrrWaterfallPanel({
  waterfall,
}: {
  waterfall: AdminRevenueDashboardResponse["mrrWaterfall"]
}) {
  const items = [
    { label: "MRR Đầu kỳ", value: waterfall.openingMrrVnd, color: "#475569", prefix: "" },
    { label: "Thuê bao mới", value: waterfall.newMrrVnd, color: PALETTE.revenueCobalt, prefix: "+" },
    { label: "Nâng cấp gói", value: waterfall.expansionMrrVnd, color: PALETTE.marginTeal, prefix: "+" },
    { label: "Hết hạn / Rời bỏ", value: waterfall.churnedMrrVnd, color: PALETTE.cogsTerracotta, prefix: "-" },
    { label: "MRR Cuối kỳ", value: waterfall.closingMrrVnd, color: "#0F172A", prefix: "" },
  ]
  const maxVal = Math.max(100_000, ...items.map((i) => Math.abs(i.value)))

  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-[14px] font-semibold text-[#0F172A]">
          Cấu Thành Biến Động Doanh Thu Định Kỳ (MRR Waterfall)
        </h3>
        <p className="text-[11.5px] text-[#64748B]">
          Bóc tách động lực tăng trưởng thuê bao định kỳ chuẩn hóa theo tháng
        </p>
      </div>

      <div className="space-y-2.5 pt-1">
        {items.map((it) => {
          const widthPct = Math.min(100, Math.max(it.value > 0 ? 4 : 1, (Math.abs(it.value) / maxVal) * 100))
          return (
            <div key={it.label} className="space-y-1">
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-medium text-[#334155]">{it.label}</span>
                <span className="font-mono font-semibold tabular-nums text-[#0F172A]">
                  {it.prefix}
                  {fmtVnd(it.value)}
                </span>
              </div>
              <div className="h-2.5 w-full rounded-full bg-[#F1F5F9] overflow-hidden">
                <div
                  style={{ width: `${widthPct}%`, backgroundColor: it.color }}
                  className="h-full rounded-full transition-all duration-300"
                />
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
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

  // Reconciliation order filter
  const [orderStatusFilter, setOrderStatusFilter] = useState("ALL")
  const [manualMatchOrderCode, setManualMatchOrderCode] = useState<Record<string, string>>({})

  const canWrite = session.permissions.includes("finops:quota")

  const applyPlanToForm = useCallback(
    (plans: AdminRevenueDashboardResponse["plans"], code: "FREE" | "PRO" | "PREMIUM") => {
      const p = plans.find((x) => x.code === code)
      if (!p) return
      setPlanListPrice(p.listPriceVnd)
      setPlanSalePrice(p.salePriceVnd !== null ? String(p.salePriceVnd) : "")
      setPlanCampaignLabel(p.campaignLabel ?? "")
      setPlanCampaignEnds(p.campaignEndsAtIso ? p.campaignEndsAtIso.slice(0, 16) : "")
      setPlanWeeklyQuota(p.weeklyTokenQuota)
      setPlanCtaTheme(p.ctaThemeOverride ?? "")
      setDisc3m(p.cycleDiscounts["3"])
      setDisc12m(p.cycleDiscounts["12"])
    },
    [],
  )

  const loadDashboard = useCallback(
    async (fxOverride?: number) => {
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
        applyPlanToForm(snap.plans, editingPlanCode)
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
        applyPlanToForm(snap.plans, editingPlanCode)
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
        void loadDashboard()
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

  const filteredOrders = useMemo(() => {
    if (!data) return []
    if (orderStatusFilter === "ALL") return data.recentOrders
    return data.recentOrders.filter((o) => o.status === orderStatusFilter)
  }, [data, orderStatusFilter])

  const previewSceneKey: CtaSceneKey =
    CTA_SCENE_OPTIONS.find((o) => o.value === planCtaTheme)?.sceneKey ?? "CERULEAN_NOON_SKY"

  return (
    <PanelDataBoundary loading={loading && !data} error={error} onRetry={() => void loadDashboard()}>
      {data && (
        <div className="space-y-4">
          {/* Sub-Navigation & Global Filter Bar */}
          <CobaltPanel className="p-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "analytics", label: "Tổng quan Lãi/Lỗ & Radar", icon: TrendingUp },
                  { id: "plans", label: "Bảng giá & Liquid-Glass CTA Studio", icon: Sparkles },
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
                    onClick={() => setSubTab(t.id)}
                    className={`inline-flex items-center gap-1.5 h-8.5 px-3 rounded-[6px] text-[12.5px] font-medium transition-colors cursor-pointer ${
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
              <CobaltSelect
                value={String(days)}
                onChange={(v) => setDays(Number(v))}
                options={[
                  { value: "7", label: "7 ngày qua" },
                  { value: "30", label: "30 ngày qua" },
                  { value: "90", label: "90 ngày qua" },
                ]}
              />
              <CobaltSelect
                value={planFilter}
                onChange={setPlanFilter}
                options={[
                  { value: "ALL", label: "Tất cả gói" },
                  { value: "PRO", label: "Chỉ gói Pro" },
                  { value: "PREMIUM", label: "Chỉ gói Premium" },
                ]}
              />
              <div className="inline-flex items-center gap-1 rounded-[6px] border border-[#CBD5E1] bg-white px-2 h-8 text-[11.5px]">
                <span className="text-[#64748B]">USD/VND:</span>
                <input
                  type="number"
                  value={fxInput}
                  onChange={(e) => setFxInput(e.target.value)}
                  onBlur={() => void loadDashboard(Number(fxInput) || 26_500)}
                  className="w-16 font-mono font-semibold text-[#0F172A] outline-none tabular-nums"
                />
              </div>
              <CobaltButton variant="secondary" size="sm" onClick={() => void loadDashboard()}>
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              </CobaltButton>
            </div>
          </CobaltPanel>

          {subTab === "analytics" && (
            <>
              {/* 6 Executive KPI Strip */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-6 gap-3">
                <CobaltPanel className="p-3.5 space-y-1">
                  <div className="text-[11.5px] font-medium text-[#64748B]">Doanh thu thuần thực thu</div>
                  <div className="text-[19px] font-bold font-mono tabular-nums text-[#0F172A]">
                    <OdometerValue value={data.kpis.netCollectedRevenueVnd} suffix="₫" />
                  </div>
                  <div className="text-[11px] text-[#475569] tabular-nums">
                    {data.kpis.revenueGrowthPct >= 0 ? "+" : ""}
                    {data.kpis.revenueGrowthPct}% so kỳ trước · Hoàn: {fmtCompactVnd(data.kpis.refundedVnd)}
                  </div>
                </CobaltPanel>

                <CobaltPanel className="p-3.5 space-y-1">
                  <div className="text-[11.5px] font-medium text-[#64748B]">Lãi gộp AI & Biên gộp</div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-[20px] font-bold font-mono tabular-nums text-[#0F172A]">
                      {fmtCompactVnd(data.kpis.grossProfitVnd)}
                    </span>
                    <StatusBadge
                      tone={
                        data.kpis.grossMarginPct >= 65
                          ? "good"
                          : data.kpis.grossMarginPct >= 40
                            ? "warn"
                            : "crit"
                      }
                    >
                      {data.kpis.grossMarginPct}%
                    </StatusBadge>
                  </div>
                  <div className="text-[11px] text-[#475569] tabular-nums">
                    Vốn Paid: {fmtCompactVnd(data.kpis.paidUsersAiCostVnd)} · Nuôi Free:{" "}
                    {fmtCompactVnd(data.kpis.freeUsersAiCostVnd)}
                  </div>
                </CobaltPanel>

                <CobaltPanel className="p-3.5 space-y-1">
                  <div className="text-[11.5px] font-medium text-[#64748B]">MRR / ARR định kỳ</div>
                  <div className="text-[19px] font-bold font-mono tabular-nums text-[#1E56D9]">
                    <OdometerValue value={data.kpis.mrrVnd} suffix="₫" />
                  </div>
                  <div className="text-[11px] text-[#475569] tabular-nums">
                    ARR: {fmtCompactVnd(data.kpis.arrVnd)} / năm
                  </div>
                </CobaltPanel>

                <CobaltPanel className="p-3.5 space-y-1">
                  <div className="text-[11.5px] font-medium text-[#64748B]">Thuê bao & Chuyển đổi</div>
                  <div className="text-[20px] font-bold font-mono tabular-nums text-[#0F172A]">
                    {data.kpis.paidSubscribersCount}{" "}
                    <span className="text-[12px] font-normal text-[#64748B]">
                      ({data.kpis.proSubscribers} Pro · {data.kpis.premiumSubscribers} Prem)
                    </span>
                  </div>
                  <div className="text-[11px] text-[#475569] tabular-nums">
                    Conv: {data.kpis.freeToPaidConversionPct}% · Churn: {data.kpis.churnRatePct}%
                  </div>
                </CobaltPanel>

                <CobaltPanel className="p-3.5 space-y-1">
                  <div className="text-[11.5px] font-medium text-[#64748B]">Trợ giá Sale & Coupon</div>
                  <div className="text-[20px] font-bold font-mono tabular-nums text-[#0F172A]">
                    {fmtCompactVnd(data.kpis.promoBurnTotalVnd)}
                  </div>
                  <div className="text-[11px] text-[#0D9488] tabular-nums">
                    Thu về từ đơn có mã: {fmtCompactVnd(data.kpis.couponDrivenNetRevenueVnd)}
                  </div>
                </CobaltPanel>

                <CobaltPanel className="p-3.5 space-y-1">
                  <div className="text-[11.5px] font-medium text-[#64748B]">Đối soát & Hao hụt Stream</div>
                  <div className="flex items-center gap-2">
                    <span className="text-[20px] font-bold font-mono tabular-nums text-[#0F172A]">
                      {data.kpis.attentionItemsCount}
                    </span>
                    <StatusBadge tone={data.kpis.attentionItemsCount === 0 ? "good" : "warn"}>
                      {data.kpis.attentionItemsCount === 0 ? "Khớp 100%" : "Cần rà soát"}
                    </StatusBadge>
                  </div>
                  <div className="text-[11px] text-[#475569] tabular-nums">
                    Hao hụt lỗi stream: {fmtCompactVnd(data.kpis.wastedAiCostVnd)} ({data.kpis.wasteRatioPct}%)
                  </div>
                </CobaltPanel>
              </div>

              {/* Charts Row 1: Revenue vs COGS Paired Chart + MRR Waterfall */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <CobaltPanel className="lg:col-span-8 p-4">
                  <RevenueVsCogsPairedChart series={data.dailySeries} />
                </CobaltPanel>
                <CobaltPanel className="lg:col-span-4 p-4">
                  <MrrWaterfallPanel waterfall={data.mrrWaterfall} />
                </CobaltPanel>
              </div>

              {/* Charts Row 2: Subscriber Unit Economics Radar + Paywall Funnel */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <CobaltPanel className="lg:col-span-8 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-[14px] font-semibold text-[#0F172A]">
                        Radar Lãi/Lỗ Từng Thuê Bao (Subscriber Unit Economics Matrix)
                      </h3>
                      <p className="text-[11.5px] text-[#64748B]">
                        Sắp xếp từ biên lợi nhuận thấp nhất lên cao nhất để phát hiện tức thời tài khoản tiêu thụ vượt biên (&lt; 30%)
                      </p>
                    </div>
                    <StatusBadge tone="cobalt">{data.subscriberEconomics.length} thuê bao Active</StatusBadge>
                  </div>

                  {data.subscriberEconomics.length === 0 ? (
                    <div className="py-10 text-center text-[12.5px] text-[#64748B]">
                      Chưa có thuê bao trả phí đang hoạt động trong bộ lọc hiện tại.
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
                          {data.subscriberEconomics.map((sub) => (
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
                              <td className="py-2 px-2 text-right font-mono text-[#C2410C]">
                                {fmtVnd(sub.aiCogsVnd)}
                              </td>
                              <td className="py-2 px-2 text-right font-mono font-semibold text-[#0F172A]">
                                {fmtVnd(sub.netProfitVnd)}
                              </td>
                              <td className="py-2 px-2 text-right">
                                <StatusBadge
                                  tone={sub.lowMarginAlert ? "crit" : sub.marginPct < 55 ? "warn" : "good"}
                                >
                                  {sub.marginPct}%
                                </StatusBadge>
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-[#334155]">
                                {sub.weekUsedPct}% ({fmtTokens(sub.weekUsedTokens)})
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
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CobaltPanel>

                <CobaltPanel className="lg:col-span-4 p-4 space-y-3">
                  <div>
                    <h3 className="text-[14px] font-semibold text-[#0F172A]">
                      Phễu Chuyển Đổi Paywall & Độ Trễ VietQR
                    </h3>
                    <p className="text-[11.5px] text-[#64748B]">
                      Đo hành trình từ lúc chạm ngưỡng đồng hồ đến khi tiền về mở khóa
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] p-2.5">
                      <div className="text-[10.5px] text-[#64748B]">Tốc độ mở khóa P50</div>
                      <div className="text-[16px] font-mono font-bold text-[#0F172A] tabular-nums">
                        {data.funnel.p50UnlockSeconds !== null ? `${data.funnel.p50UnlockSeconds}s` : "—"}
                      </div>
                    </div>
                    <div className="rounded-[6px] bg-[#F8FAFC] border border-[#E2E8F0] p-2.5">
                      <div className="text-[10.5px] text-[#64748B]">Tốc độ mở khóa P95</div>
                      <div className="text-[16px] font-mono font-bold text-[#0F172A] tabular-nums">
                        {data.funnel.p95UnlockSeconds !== null ? `${data.funnel.p95UnlockSeconds}s` : "—"}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2.5 pt-1">
                    {(() => {
                      const topCount = Math.max(1, ...data.funnel.stages.map((s) => s.count))
                      return data.funnel.stages.map((st) => (
                        <div key={st.key} className="space-y-1">
                          <div className="flex items-center justify-between text-[12px]">
                            <span className="text-[#334155]">{st.label}</span>
                            <span className="font-mono font-semibold tabular-nums text-[#0F172A]">
                              {st.count.toLocaleString("vi-VN")}
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-[#F1F5F9] overflow-hidden">
                            <div
                              style={{
                                width: `${Math.max(st.count > 0 ? 4 : 0, (st.count / topCount) * 100)}%`,
                                backgroundColor: PALETTE.revenueCobalt,
                              }}
                              className="h-full rounded-full"
                            />
                          </div>
                        </div>
                      ))
                    })()}
                  </div>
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
                      Cấu Hình Trực Tiếp Gói Cước, Giá Chiến Dịch & Cảnh Kính CTA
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
                      placeholder="VD: 79000"
                      className="w-full h-9 rounded-[6px] border border-[#CBD5E1] px-3 font-mono text-[#0F172A] disabled:bg-[#F1F5F9]"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="font-medium text-[#334155]">Nhãn chiến dịch hiển thị</span>
                    <input
                      type="text"
                      disabled={editingPlanCode === "FREE" || !canWrite}
                      value={planCampaignLabel}
                      onChange={(e) => setPlanCampaignLabel(e.target.value)}
                      placeholder="VD: Ưu đãi Khai Xuân -20%"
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

                  <label className="space-y-1">
                    <span className="font-medium text-[#334155]">Hạn mức Token Quy đổi / Tuần</span>
                    <input
                      type="number"
                      disabled={!canWrite}
                      value={planWeeklyQuota}
                      onChange={(e) => setPlanWeeklyQuota(Number(e.target.value))}
                      className="w-full h-9 rounded-[6px] border border-[#CBD5E1] px-3 font-mono text-[#0F172A]"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="font-medium text-[#334155]">Chủ đề Kính Khí Quyển CTA</span>
                    <select
                      disabled={!canWrite}
                      value={planCtaTheme}
                      onChange={(e) => setPlanCtaTheme(e.target.value)}
                      className="w-full h-9 rounded-[6px] border border-[#CBD5E1] px-2.5 text-[#0F172A] bg-white"
                    >
                      {CTA_SCENE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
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
                <div>
                  <h3 className="text-[14.5px] font-semibold text-[#0F172A]">
                    Xem Trước Trực Tiếp Liquid-Glass CTA & Kiểm Định Biên Lãi
                  </h3>
                  <p className="text-[12px] text-[#64748B]">
                    Mô phỏng chính xác giao diện kính quang học người dùng nhìn thấy
                  </p>
                </div>

                <AtmosphericUpgradeCTA
                  atmosphere={{
                    sceneKey: previewSceneKey,
                    season: "WINTER",
                    regionLabel: "TP.HCM",
                    isRainy: previewSceneKey === "MISTY_RAIN_GLASS",
                    temperatureC: 27,
                    headlineVi:
                      previewSceneKey === "FESTIVE_ROYAL_GLASS"
                        ? "Ưu đãi đặc biệt mùa lễ hội"
                        : previewSceneKey === "MISTY_RAIN_GLASS"
                          ? "TP.HCM đang đón mưa dịu"
                          : "Nâng cấp trải nghiệm phân tích AIInvest",
                    sublineVi: "Mở rộng hạn mức nghiên cứu chuyên sâu · Thanh toán VietQR tức thời 3 giây",
                  }}
                  proPlan={{
                    code: "PRO",
                    displayName: "Pro",
                    tagline: "",
                    badgeLabel: "Phổ biến nhất",
                    listPriceVnd: editingPlanCode === "PRO" ? planListPrice : 99_000,
                    salePriceVnd:
                      editingPlanCode === "PRO" && planSalePrice.trim()
                        ? Number(planSalePrice)
                        : null,
                    effectiveMonthlyVnd:
                      editingPlanCode === "PRO" && planSalePrice.trim()
                        ? Number(planSalePrice)
                        : editingPlanCode === "PRO"
                          ? planListPrice
                          : 99_000,
                    campaignActive: Boolean(editingPlanCode === "PRO" && planSalePrice.trim()),
                    campaignLabel: planCampaignLabel.trim() || null,
                    campaignEndsAtIso: null,
                    weeklyTokenQuota: planWeeklyQuota,
                    cycleDiscounts: { "1": 0, "3": disc3m, "12": disc12m },
                    entitlements: { fullAccess: true },
                  }}
                  currentPlanCode="FREE"
                  variant="popover"
                  onUpgradeClick={() => {}}
                />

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
                    <label className="space-y-1">
                      <span className="font-medium text-[#334155]">Hình thức giảm</span>
                      <select
                        value={cpType}
                        onChange={(e) => setCpType(e.target.value as "PERCENTAGE" | "FIXED_VND")}
                        className="w-full h-9 rounded-[6px] border border-[#CBD5E1] px-2.5 bg-white text-[#0F172A]"
                      >
                        <option value="PERCENTAGE">Theo phần trăm (%)</option>
                        <option value="FIXED_VND">Trừ tiền mặt (VND)</option>
                      </select>
                    </label>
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
                        className="w-full h-9 rounded-[6px] border border-[#CBD5E1] px-3 font-mono text-[#0F172A]"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="font-medium text-[#334155]">Tổng số lượt dùng tối đa</span>
                      <input
                        type="number"
                        value={cpMaxUses}
                        onChange={(e) => setCpMaxUses(e.target.value)}
                        placeholder="Để trống = Không giới hạn"
                        className="w-full h-9 rounded-[6px] border border-[#CBD5E1] px-3 font-mono text-[#0F172A]"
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
                            <td className="py-2.5 px-2 font-mono font-semibold text-[#0D9488]">
                              {c.discountType === "PERCENTAGE"
                                ? `-${c.discountValue}%`
                                : `-${fmtVnd(c.discountValue)}`}
                            </td>
                            <td className="py-2.5 px-2 font-mono text-[#334155]">
                              {c.usedCount} đã thanh toán
                              {c.reservedCount > 0 ? ` (+${c.reservedCount} giữ QR)` : ""} /{" "}
                              {c.maxRedemptions ?? "∞"}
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
                    <AlertTriangle className="w-4 h-4 text-[#D97706]" />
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
                            <td className="py-2 px-2 text-right font-mono font-semibold text-[#0D9488]">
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
                  <CobaltSelect
                    value={orderStatusFilter}
                    onChange={setOrderStatusFilter}
                    options={[
                      { value: "ALL", label: "Tất cả trạng thái" },
                      { value: "PAID", label: "Đã thanh toán (PAID)" },
                      { value: "PAID_LATE_REVIVED", label: "Tiền về muộn tự phục hồi" },
                      { value: "OVERPAID_FLAGGED", label: "Chuyển dư / Chuyển đúp" },
                      { value: "UNDERPAID", label: "Chuyển thiếu (UNDERPAID)" },
                      { value: "PENDING", label: "Đang chờ quét QR" },
                      { value: "REFUNDED", label: "Đã hoàn tiền" },
                    ]}
                  />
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
                                  <span className="ml-1 text-[10.5px] font-mono text-[#0D9488]">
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
                                    <span className="font-mono font-semibold text-[#D97706]">
                                      +{fmtVnd(o.surplusVnd)} ({o.surplusStatus})
                                    </span>
                                    {bankObj && (
                                      <div className="font-mono text-[#475569]">
                                        {bankObj.bankName} · {bankObj.accountNumber} ·{" "}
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
                                  {o.status}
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
                                      <CobaltButton
                                        variant="ghost"
                                        size="sm"
                                        onClick={() =>
                                          triggerReconcile({
                                            action: "FULL_ORDER_REFUND",
                                            orderCode: o.orderCode,
                                            summary: `Hoàn tiền toàn phần & thu hồi gói đơn ${o.orderCode}`,
                                          })
                                        }
                                      >
                                        Hoàn hủy đơn
                                      </CobaltButton>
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
