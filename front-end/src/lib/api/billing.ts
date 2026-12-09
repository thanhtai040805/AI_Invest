import { apiClient, tokenStore } from "./client"
import { clientCached, invalidateClientCache, peekClientCache } from "./cache-store"
import { getSocket } from "../socket"

export type PlanCode = "FREE" | "PRO" | "PREMIUM"

export type CtaSceneKey =
  | "GOLDEN_MORNING_SKY"
  | "CERULEAN_NOON_SKY"
  | "AMBER_SUNSET_SKY"
  | "VELVET_STARLIGHT_NIGHT"
  | "MISTY_RAIN_GLASS"
  | "FESTIVE_ROYAL_GLASS"
  | "MINERAL_FROST_GLASS"
  | "CHAMPAGNE_DUSK_GLASS"
  | "OBSIDIAN_AURA_GLASS"
  | "EMERALD_ACCUMULATION_GLASS"

export interface TokenMeterSnapshot {
  planCode: PlanCode | string
  planDisplayName: string
  weekKeyIct: string
  usedEffectiveTokens: number
  weeklyQuotaTokens: number
  usedPct: number
  remainingPct: number
  nextResetAtIso: string
  secondsUntilReset: number
  cacheSavingsPct: number
  turnCount: number
  subscriptionEndsAtIso: string | null
}

export interface CtaAtmosphere {
  sceneKey: CtaSceneKey
  season: "SPRING" | "SUMMER" | "AUTUMN" | "WINTER"
  regionLabel: "TP.HCM" | "Hà Nội"
  isRainy: boolean
  temperatureC: number | null
  headlineVi: string
  sublineVi: string
}

export interface BillingCatalogPlan {
  code: PlanCode | string
  displayName: string
  tagline: string
  badgeLabel: string | null
  listPriceVnd: number
  salePriceVnd: number | null
  effectiveMonthlyVnd: number
  campaignActive: boolean
  campaignLabel: string | null
  campaignEndsAtIso: string | null
  weeklyTokenQuota: number
  cycleDiscounts: {
    "1": number
    "3": number
    "12": number
  }
  entitlements: Record<string, boolean>
}

export interface ActiveSubscriptionInfo {
  id: string
  planCode: PlanCode | string
  status: string
  cycleMonths: number
  paidAmountVnd: number
  startedAtIso: string
  currentPeriodEndIso: string
}

export interface PendingSurplusOrder {
  orderCode: string
  planCode: string
  surplusVnd: number
  surplusBand: "NONE" | "SELF_SERVICE_EXTEND" | "HIGH_VALUE_LOCKED"
  surplusStatus: string
  proRataExtendDays: number
  createdAtIso: string
}

export interface BillingCatalogResponse {
  plans: BillingCatalogPlan[]
  atmosphere: CtaAtmosphere
  tokenMeter: TokenMeterSnapshot | null
  activeSubscription: ActiveSubscriptionInfo | null
  pendingSurplusOrders: PendingSurplusOrder[]
}

export interface CheckoutQuote {
  planCode: string
  cycleMonths: number
  listAmountVnd: number
  campaignActive: boolean
  campaignLabel: string | null
  campaignDiscountVnd: number
  cycleDiscountPct: number
  cycleDiscountVnd: number
  priceAfterCampaignAndCycleVnd: number
  prorationCreditVnd: number
  couponValid: boolean
  couponRejectionCode: string | null
  couponRejectionMessage: string | null
  couponDiscountVnd: number
  finalAmountVnd: number
  isInstantZeroActivation: boolean
}

export interface BillingOrderItem {
  id: string
  orderCode: string
  planCode: string
  cycleMonths: number
  listAmountVnd: number
  campaignDiscountVnd: number
  prorationCreditVnd: number
  couponDiscountVnd: number
  couponCodeSnapshot: string | null
  finalAmountVnd: number
  paidAmountVnd: number
  remainingDeltaVnd: number
  surplusVnd: number
  surplusBand: "NONE" | "SELF_SERVICE_EXTEND" | "HIGH_VALUE_LOCKED"
  surplusStatus: string
  proRataExtendDays: number
  status:
    | "PENDING"
    | "PAID"
    | "UNDERPAID"
    | "EXPIRED"
    | "SUPERSEDED"
    | "PAID_LATE_REVIVED"
    | "OVERPAID_FLAGGED"
    | "REFUNDED"
    | string
  gatewayProvider: string
  bankBin: string
  bankName: string
  bankAccountNumber: string
  bankAccountName: string
  emvcoQrPayload: string
  isDeltaQr: boolean
  expiresAtIso: string
  paidAtIso: string | null
  createdAtIso: string
  quote?: CheckoutQuote
  tokenMeter?: TokenMeterSnapshot
  degradedGatewayFallback?: boolean
}

const BILLING_SYNC_EVENT = "aiinvest:billing-meter-sync"
const BILLING_OPEN_MODAL_EVENT = "aiinvest:billing-open-upgrade"

export interface OpenUpgradeModalDetail {
  initialPlanCode?: "PRO" | "PREMIUM"
  reasonBanner?: string
  initialOrder?: BillingOrderItem | null
}

const BILLING_CATALOG_CACHE_KEY = "billing:catalog"
let socketListenersBound = false

function ensureBillingSocketBridge() {
  if (typeof window === "undefined" || socketListenersBound) return
  socketListenersBound = true
  const sock = getSocket()

  sock.on(
    "billing:subscription_activated",
    (payload: { order?: BillingOrderItem; tokenMeter?: TokenMeterSnapshot }) => {
      if (payload?.tokenMeter) {
        publishTokenMeterUpdate(payload.tokenMeter)
      }
      window.dispatchEvent(new CustomEvent("aiinvest:billing-order-activated", { detail: payload }))
    },
  )

  sock.on(
    "billing:order_updated",
    (payload: { order?: BillingOrderItem; tokenMeter?: TokenMeterSnapshot }) => {
      if (payload?.tokenMeter) {
        publishTokenMeterUpdate(payload.tokenMeter)
      }
      window.dispatchEvent(new CustomEvent("aiinvest:billing-order-updated", { detail: payload }))
    },
  )
}

export function watchOrderViaSocket(orderCode: string) {
  if (typeof window === "undefined") return
  ensureBillingSocketBridge()
  const sock = getSocket()
  if (!sock.connected) sock.connect()
  sock.emit("billing:watch_order", {
    orderCode,
    token: tokenStore.get() ?? undefined,
  })
}

export function publishTokenMeterUpdate(meter: TokenMeterSnapshot) {
  const existing = peekClientCache<BillingCatalogResponse>(BILLING_CATALOG_CACHE_KEY)
  if (existing) {
    existing.tokenMeter = meter
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<TokenMeterSnapshot>(BILLING_SYNC_EVENT, { detail: meter }))
  }
}

export function subscribeTokenMeterUpdates(cb: (meter: TokenMeterSnapshot) => void): () => void {
  if (typeof window === "undefined") return () => {}
  ensureBillingSocketBridge()
  const handler = (e: Event) => {
    const detail = (e as CustomEvent<TokenMeterSnapshot>).detail
    if (detail) cb(detail)
  }
  window.addEventListener(BILLING_SYNC_EVENT, handler)
  return () => window.removeEventListener(BILLING_SYNC_EVENT, handler)
}

export function openGlobalUpgradeModal(detail: OpenUpgradeModalDetail = {}) {
  if (typeof window === "undefined") return
  window.dispatchEvent(new CustomEvent<OpenUpgradeModalDetail>(BILLING_OPEN_MODAL_EVENT, { detail }))
}

export function subscribeOpenUpgradeModal(cb: (detail: OpenUpgradeModalDetail) => void): () => void {
  if (typeof window === "undefined") return () => {}
  const handler = (e: Event) => {
    cb((e as CustomEvent<OpenUpgradeModalDetail>).detail ?? {})
  }
  window.addEventListener(BILLING_OPEN_MODAL_EVENT, handler)
  return () => window.removeEventListener(BILLING_OPEN_MODAL_EVENT, handler)
}

export const billingApi = {
  getCatalog: async (force = false): Promise<BillingCatalogResponse> => {
    ensureBillingSocketBridge()
    if (force) {
      invalidateClientCache(BILLING_CATALOG_CACHE_KEY)
    }
    return clientCached<BillingCatalogResponse>(BILLING_CATALOG_CACHE_KEY, 30_000, async () => {
      const { data } = await apiClient.get<BillingCatalogResponse>("/billing/catalog")
      if (data.tokenMeter) {
        publishTokenMeterUpdate(data.tokenMeter)
      }
      return data
    })
  },

  getMeter: async (): Promise<TokenMeterSnapshot> => {
    const { data } = await apiClient.get<{ tokenMeter: TokenMeterSnapshot }>("/billing/meter")
    publishTokenMeterUpdate(data.tokenMeter)
    return data.tokenMeter
  },

  trackFunnel: async (stage: "MODAL_OPENED" | "COUPON_APPLIED", planCode?: string) => {
    await apiClient.post("/billing/funnel", { stage, planCode }).catch(() => {})
  },

  previewCheckout: async (payload: {
    planCode: "PRO" | "PREMIUM"
    cycleMonths: 1 | 3 | 12
    couponCode?: string | null
  }): Promise<CheckoutQuote> => {
    const { data } = await apiClient.post<{ quote: CheckoutQuote }>("/billing/checkout/preview", payload)
    return data.quote
  },

  createOrder: async (payload: {
    planCode: "PRO" | "PREMIUM"
    cycleMonths: 1 | 3 | 12
    couponCode?: string | null
  }): Promise<BillingOrderItem> => {
    const { data } = await apiClient.post<BillingOrderItem>("/billing/orders", payload)
    if (data.tokenMeter) {
      publishTokenMeterUpdate(data.tokenMeter)
      invalidateClientCache(BILLING_CATALOG_CACHE_KEY)
    }
    return data
  },

  getOrderStatus: async (
    orderCode: string,
    activePull = false,
  ): Promise<{ order: BillingOrderItem; tokenMeter: TokenMeterSnapshot }> => {
    const { data } = await apiClient.get<{ order: BillingOrderItem; tokenMeter: TokenMeterSnapshot }>(
      `/billing/orders/${encodeURIComponent(orderCode)}/status${activePull ? "?pull=1" : ""}`,
    )
    if (data.tokenMeter) {
      publishTokenMeterUpdate(data.tokenMeter)
    }
    if (
      data.order.status === "PAID" ||
      data.order.status === "PAID_LATE_REVIVED" ||
      data.order.status === "OVERPAID_FLAGGED"
    ) {
      invalidateClientCache(BILLING_CATALOG_CACHE_KEY)
    }
    return data
  },

  listOrders: async (limit = 20): Promise<BillingOrderItem[]> => {
    const { data } = await apiClient.get<{ orders: BillingOrderItem[] }>(`/billing/orders?limit=${limit}`)
    return data.orders
  },

  resolveSurplus: async (
    orderCode: string,
    payload: {
      action: "EXTEND_DAYS" | "REQUEST_REFUND"
      refundBankName?: string
      refundAccountNumber?: string
      refundAccountHolder?: string
    },
  ) => {
    const { data } = await apiClient.post<{
      surplusStatus: string
      addedDays: number
      newPeriodEndIso: string | null
    }>(`/billing/orders/${encodeURIComponent(orderCode)}/surplus`, payload)
    invalidateClientCache(BILLING_CATALOG_CACHE_KEY)
    return data
  },
}
