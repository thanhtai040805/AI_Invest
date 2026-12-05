import { numeric, object, type RecordData } from "./agent-report"
import { vietnamDate } from "./financial-date"
import {
  fmtNumberVi,
  fmtVnd,
  shortVnd,
  signedPctVi,
  type ClosedStockTrade,
} from "./portfolio-analytics"
import type { PortfolioPosition } from "./use-portfolio"
import {
  localizeCatalystType,
  localizeWarRoomStatus,
  scrubResearchProse,
  type WarRoomTone,
} from "./war-room-analytics"

export interface RawResearchThesis {
  analysis_date?: string | null
  is_replay?: boolean | null
  history_id?: string
  thesis_id: string
  ticker: string
  catalyst_type?: string | null
  target_price_range?: [number, number] | null
  entry_price_estimated?: number | string | null
  target_price?: number | string | null
  timeline_months?: number | string | null
  confirming_signals?: Record<string, string> | null
  invalidation_conditions?: string[] | null
  pre_mortem_scenarios?: string[] | null
  status?: string | null
  reason?: string | null
  created_at?: string | null
  generated_at?: string | null
  catalyst_description?: string | null
  why_now?: string | null
  why_this_stock?: string | null
  counter_verdict?: {
    verdict?: string | null
    cts_score?: number | string | null
    base_cts?: number | string | null
    interaction_multiplier?: number | string | null
    regime_multiplier?: number | string | null
    rationale?: string | null
    holes?: string[] | null
    execution_constraints?: {
      reason?: string | null
      entry_ceiling_price?: number | string | null
      stop_loss_pct_override?: number | string | null
      max_position_size_multiplier?: number | string | null
      tranche_allocation?: number[] | null
    } | null
  } | null
}

export interface ConfirmingSignalItem {
  key: string
  title: string
  passed: boolean
  detail: string
}

export type ThesisLifecycleStage =
  | "holding"
  | "active_buyable"
  | "active_extended"
  | "closed_traded"
  | "invalidated_or_expired"
  | "rejected"

export type ThesisFilterGroup = "all" | "live" | "closed" | "ended"

export interface ResearchLiveContext {
  livePrices?: ReadonlyMap<string, number>
  openPositions?: ReadonlyMap<string, PortfolioPosition>
  closedTrades?: ReadonlyMap<string, ClosedStockTrade>
  resolvedByThesisId?: ReadonlyMap<string, RawResearchThesis>
  referenceDate?: string
}

export interface ResearchThesisView {
  key: string
  thesisId: string
  shortRef: string
  historyId: string | null
  ticker: string
  analysisDate: string
  generatedAt: string
  ageDays: number | null
  isExpiredHorizon: boolean
  isReplay: boolean | null
  statusCode: string
  statusLabel: string
  statusTone: WarRoomTone
  isRejected: boolean
  isSkipped: boolean
  catalystKey: string
  catalystLabel: string
  months: number | null
  // Strictly real price geometry + Live Market Price
  entryVnd: number | null
  livePriceVnd: number | null
  sinceThesisPct: number | null
  stopVnd: number | null
  stopDistancePct: number | null
  ceilingVnd: number | null
  targetBaseVnd: number | null
  targetBullVnd: number | null
  downsidePct: number | null
  upsidePct: number | null
  liveUpsidePct: number | null
  rewardRiskRatio: number | null
  // Live Thesis Lifecycle & Outcome Proof
  lifecycleStage: ThesisLifecycleStage
  lifecyclePriority: number
  lifecycleBadge: string
  lifecycleTone: WarRoomTone
  lifecycleHeadline: string
  canBuyNow: boolean
  avoidedLossPct: number | null
  heldPosition: PortfolioPosition | null
  closedTrade: ClosedStockTrade | null
  // Honest CTS Risk Assessment (0-30 Low, 31-60 Moderate/Conditional, >60 High/Blocked)
  ctsScore: number | null
  ctsRiskLabel: string
  ctsRiskTone: WarRoomTone
  ctsInconsistent: boolean
  constraintNote: string
  counterRationale: string
  holes: string[]
  // Structured Research Narrative
  catalystSummary: string
  whyNow: string
  whyStock: string
  confirmingSignals: ConfirmingSignalItem[]
  preMortems: string[]
  invalidations: string[]
  skipReason: string
  // Deep links across workspace
  warRoomHref: string
  stockHref: string
  tradeHref: string
  tradeActionLabel: string
}

export interface ResearchTrackRecord {
  totalCount: number
  holdingCount: number
  activeCount: number
  closedWinCount: number
  closedAvgWinPct: number | null
  closedLossCount: number
  rejectedAvoidedCount: number
  bestAvoidedTicker: string | null
  bestAvoidedPct: number | null
  expiredOrStoppedCount: number
}

export function extractLivePriceMap(snapshotPayload: unknown): Map<string, number> {
  const map = new Map<string, number>()
  if (!snapshotPayload) return map
  const obj = snapshotPayload as Record<string, unknown>
  const rows = Array.isArray(snapshotPayload)
    ? snapshotPayload
    : Array.isArray(obj.stocks)
      ? obj.stocks
      : Array.isArray(obj.items)
        ? obj.items
        : Array.isArray(obj.data)
          ? obj.data
          : []
  for (const r of rows) {
    const row = object(r)
    const sym = String(row.symbol || row.ticker || "").trim().toUpperCase()
    const rawPx = numeric(row.price ?? row.matchPrice ?? row.close ?? row.refPrice)
    if (!sym || rawPx === null || rawPx <= 0) continue
    const vnd = rawPx < 1000 ? Math.round(rawPx * 1000) : Math.round(rawPx)
    map.set(sym, vnd)
  }
  return map
}

export function classifyCtsRisk(score: number | null): {
  label: string
  tone: WarRoomTone
  guide: string
} {
  if (score === null) {
    return {
      label: "Chưa chấm phản biện",
      tone: "neutral",
      guide: "Thang rủi ro 0–100 (≤ 30 thấp · 31–60 có điều kiện · > 60 chặn đầu tư)",
    }
  }
  if (score > 60) {
    return {
      label: "Rủi ro cao · Vượt ngưỡng chặn",
      tone: "loss",
      guide: "Điểm rủi ro vượt mốc 60/100 — hệ thống tự động chặn giải ngân.",
    }
  }
  if (score >= 31) {
    return {
      label: "Rủi ro trung bình · Có điều kiện",
      tone: "warning",
      guide: "Nằm trong vùng 31–60/100 — giảm 50% quy mô vị thế và siết chặt cắt lỗ.",
    }
  }
  return {
    label: "Rủi ro thấp · An toàn",
    tone: "gain",
    guide: "Điểm rủi ro ≤ 30/100 — đạt chuẩn triển khai theo kỷ luật quản trị vốn.",
  }
}

export function formatShortThesisRef(thesisId: string): string {
  const clean = String(thesisId || "").trim()
  if (!clean) return "#—"
  const parts = clean.split("_")
  const tail = parts[parts.length - 1] || clean
  const short = tail.length >= 6 ? tail.slice(-6) : clean.slice(-6)
  return `#${short}`
}

function stripTriggerPrefix(raw: string): string {
  return scrubResearchProse(raw)
    .replace(/^Trigger\s*\d+\s*[:.-]\s*/i, "")
    .replace(/^Kịch bản\s*\d+\s*[:.-]\s*/i, "")
    .trim()
}

function localizeSignalDetail(raw: string): string {
  const cleaned = String(raw || "")
    .replace(/^\s*(?:PASS|FAIL|WARN)\s*/i, "")
    .trim()
    .replace(/^\((.*)\)$/, "$1")
    .trim()

  const regimeMatch = /Regime\s*=\s*([A-Z_]+)/i.exec(cleaned)
  if (regimeMatch) {
    const code = regimeMatch[1].toUpperCase()
    const regimeLabels: Record<string, string> = {
      BULL_MARKET: "Xu hướng tăng trưởng",
      BULL: "Xu hướng tăng trưởng",
      RANGE_BOUND: "Xu hướng đi ngang",
      SIDEWAYS: "Xu hướng đi ngang",
      BEAR_MARKET: "Xu hướng phòng thủ",
      BEAR: "Xu hướng phòng thủ",
      CRISIS: "Trạng thái khủng hoảng",
    }
    return regimeLabels[code] || "Đang theo dõi bối cảnh thị trường"
  }

  return cleaned
    .replace(/\bF4\s*score\s*=\s*/gi, "Lợi nhuận ")
    .replace(/\bCSS\s*=\s*/gi, "Tổng hợp ")
    .replace(/\bF5\s*Flow\s*=\s*/gi, "Dòng tiền ")
    .replace(/\bF3\s*Momentum\s*=\s*/gi, "Đà tăng ")
    .replace(/,\s*/g, " · ")
    .replace(/(\d+)\.(\d+)/g, "$1,$2")
    .trim()
}

export function parseConfirmingSignals(
  signals: Record<string, string> | null | undefined
): ConfirmingSignalItem[] {
  if (!signals || typeof signals !== "object") return []

  const meta: Record<string, { order: number; title: string }> = {
    signal_1_factor: { order: 1, title: "1. Cơ bản & Lợi nhuận" },
    signal_2_surveillance: { order: 2, title: "2. Dòng tiền & Đà tăng" },
    signal_3_macro_hmm: { order: 3, title: "3. Bối cảnh thị trường" },
  }

  return Object.entries(signals)
    .filter(([, val]) => typeof val === "string" && val.trim().length > 0)
    .sort(([a], [b]) => (meta[a]?.order ?? 99) - (meta[b]?.order ?? 99))
    .map(([key, val]) => {
      const passed = /^\s*PASS\b/i.test(val) || !/FAIL|BLOCK|REJECT/i.test(val)
      return {
        key,
        title: meta[key]?.title || key.replaceAll("_", " "),
        passed,
        detail: localizeSignalDetail(val),
      }
    })
}

function computeAgeDays(analysisDate: string, referenceDate: string): number | null {
  if (!analysisDate || !referenceDate) return null
  const t0 = Date.parse(`${analysisDate}T00:00:00Z`)
  const t1 = Date.parse(`${referenceDate}T00:00:00Z`)
  if (!Number.isFinite(t0) || !Number.isFinite(t1)) return null
  return Math.max(0, Math.round((t1 - t0) / 86_400_000))
}

export function normalizeResearchThesis(
  rawInput: RawResearchThesis,
  options?: { isHistory?: boolean; context?: ResearchLiveContext }
): ResearchThesisView {
  // Cross-enrich history row from resolved latest thesis when thesis_id matches (eliminates HDC Tab 1 vs Tab 2 mismatch!)
  const matchedResolved = options?.context?.resolvedByThesisId?.get(rawInput.thesis_id)
  const raw: RawResearchThesis = matchedResolved
    ? {
        ...rawInput,
        status:
          rawInput.status && rawInput.status !== "PENDING_COUNTER_ANALYSIS" && rawInput.status !== "UNKNOWN"
            ? rawInput.status
            : matchedResolved.status ?? rawInput.status,
        counter_verdict: rawInput.counter_verdict ?? matchedResolved.counter_verdict,
        entry_price_estimated: rawInput.entry_price_estimated ?? matchedResolved.entry_price_estimated,
        target_price: rawInput.target_price ?? matchedResolved.target_price,
        timeline_months: rawInput.timeline_months ?? matchedResolved.timeline_months,
      }
    : rawInput

  const ticker = String(raw.ticker || "").trim().toUpperCase()
  const generatedAt = String(raw.generated_at || raw.created_at || "")
  const analysisDate = vietnamDate(raw.analysis_date || generatedAt)
  const refDate = options?.context?.referenceDate || vietnamDate()
  const statusCode = String(raw.status || "").trim().toUpperCase()
  const verdict = raw.counter_verdict ?? null
  const verdictCode = String(verdict?.verdict || "").trim().toUpperCase()

  const isSkipped = statusCode === "WAIT_OR_SKIP"
  const isRejected =
    statusCode === "REJECTED" ||
    statusCode === "BLOCK" ||
    verdictCode === "BLOCK" ||
    verdictCode === "REJECT"

  let statusLabel: string
  let statusTone: WarRoomTone
  if (isSkipped) {
    statusLabel = "Tạm bỏ qua"
    statusTone = "neutral"
  } else if (isRejected) {
    statusLabel = "Bị từ chối"
    statusTone = "loss"
  } else if (options?.isHistory && statusCode === "PENDING_COUNTER_ANALYSIS") {
    statusLabel = "Bản lưu đề xuất"
    statusTone = "mineral"
  } else {
    const loc = localizeWarRoomStatus(statusCode || verdictCode || "APPROVED")
    statusLabel = loc.label
    statusTone = loc.tone
  }

  // Real prices (NEVER fabricate stop/ceiling/target)
  const rawEntry = numeric(raw.entry_price_estimated)
  const entryVnd = rawEntry !== null && rawEntry > 0 ? Math.round(rawEntry) : null

  const rawTarget = numeric(raw.target_price)
  const range0 = Array.isArray(raw.target_price_range) ? numeric(raw.target_price_range[0]) : null
  const range1 = Array.isArray(raw.target_price_range) ? numeric(raw.target_price_range[1]) : null

  const targetBaseVnd =
    rawTarget !== null && rawTarget > 0
      ? Math.round(rawTarget)
      : range0 !== null && range0 > 0
        ? Math.round(range0)
        : null
  const targetBullVnd =
    range1 !== null && range1 > 0 && (targetBaseVnd === null || Math.round(range1) > targetBaseVnd)
      ? Math.round(range1)
      : null

  const ec = object(verdict?.execution_constraints as RecordData | undefined)
  const rawCeiling = numeric(ec.entry_ceiling_price)
  const ceilingVnd = rawCeiling !== null && rawCeiling > 0 ? Math.round(rawCeiling) : null

  const stopOverride = numeric(ec.stop_loss_pct_override)
  const stopVnd =
    entryVnd !== null && stopOverride !== null && stopOverride > 0 && stopOverride < 1
      ? Math.round(entryVnd * (1 - stopOverride))
      : null

  const heldPosition = options?.context?.openPositions?.get(ticker) ?? null
  const closedTrade = options?.context?.closedTrades?.get(ticker) ?? null
  const rawLivePx =
    options?.context?.livePrices?.get(ticker) ??
    (heldPosition?.currentPrice && heldPosition.currentPrice > 0
      ? Math.round(heldPosition.currentPrice)
      : null)
  const livePriceVnd = rawLivePx !== null && rawLivePx > 0 ? rawLivePx : null

  const sinceThesisPct =
    entryVnd !== null && livePriceVnd !== null
      ? ((livePriceVnd - entryVnd) / entryVnd) * 100
      : null
  const stopDistancePct =
    livePriceVnd !== null && stopVnd !== null && livePriceVnd > 0
      ? ((livePriceVnd - stopVnd) / livePriceVnd) * 100
      : null

  const downsidePct =
    entryVnd !== null && stopVnd !== null && entryVnd > stopVnd
      ? ((entryVnd - stopVnd) / entryVnd) * 100
      : null
  const upsidePct =
    entryVnd !== null && targetBaseVnd !== null && targetBaseVnd > entryVnd
      ? ((targetBaseVnd - entryVnd) / entryVnd) * 100
      : null
  const liveUpsidePct =
    livePriceVnd !== null && targetBaseVnd !== null
      ? ((targetBaseVnd - livePriceVnd) / livePriceVnd) * 100
      : upsidePct
  const rewardRiskRatio =
    upsidePct !== null && downsidePct !== null && downsidePct > 0
      ? upsidePct / downsidePct
      : null

  const months = numeric(raw.timeline_months)
  const ageDays = computeAgeDays(analysisDate, refDate)
  const horizonMaxDays = Math.max(30, Math.round((months ?? 1) * 32))
  const isExpiredHorizon = ageDays !== null && ageDays > horizonMaxDays
  const brokeHardStop = livePriceVnd !== null && stopVnd !== null && livePriceVnd <= stopVnd
  const aboveBuyCeiling = livePriceVnd !== null && ceilingVnd !== null && livePriceVnd > ceilingVnd

  // Determine exact 6-Stage Live Thesis Lifecycle
  let lifecycleStage: ThesisLifecycleStage
  let lifecyclePriority: number
  let lifecycleBadge: string
  let lifecycleTone: WarRoomTone
  let lifecycleHeadline: string
  let canBuyNow = false
  const avoidedLossPct =
    isRejected && sinceThesisPct !== null && sinceThesisPct < -1 ? sinceThesisPct : null

  if (isRejected) {
    lifecycleStage = "rejected"
    lifecyclePriority = 6
    lifecycleBadge =
      avoidedLossPct !== null
        ? `AI chặn · Né ${signedPctVi(avoidedLossPct, 1)}`
        : "AI từ chối"
    lifecycleTone = "loss"
    lifecycleHeadline =
      avoidedLossPct !== null && entryVnd !== null && livePriceVnd !== null
        ? `Phản biện độc lập đã bác bỏ hồ sơ ngày ${analysisDate.split("-").reverse().join("/")} ở vùng ${fmtVnd(entryVnd)} — thị giá nay giảm về ${fmtVnd(livePriceVnd)} (giúp né đợt sụt giảm ${signedPctVi(avoidedLossPct, 1)}).`
        : "Hồ sơ bị từ chối ở vòng phản biện độc lập do phát hiện lỗ hổng trọng yếu — không khuyến nghị giải ngân."
  } else if (heldPosition && heldPosition.quantity > 0) {
    lifecycleStage = "holding"
    lifecyclePriority = 1
    lifecycleBadge = "Đang nắm giữ · Quỹ AI"
    lifecycleTone = "mineral"
    canBuyNow =
      !aboveBuyCeiling &&
      !brokeHardStop &&
      (ageDays === null || ageDays <= 5) &&
      (stopDistancePct === null || stopDistancePct > 2.5)
    const proxNote =
      stopVnd !== null && stopDistancePct !== null
        ? stopDistancePct <= 1.0
          ? ` — đang sát mốc cắt lỗ ${fmtVnd(stopVnd)} (cách ${fmtNumberVi(Math.max(0, stopDistancePct), 2)}%)`
          : ` · mốc cắt lỗ bảo vệ ${fmtVnd(stopVnd)}`
        : ""
    lifecycleHeadline = `Quỹ mẫu AI đang nắm giữ ${fmtNumberVi(heldPosition.quantity)} cp (giá vốn ${fmtVnd(heldPosition.avgPrice)}, thị giá ${fmtVnd(heldPosition.currentPrice)}, ${signedPctVi(heldPosition.pnlPercent, 2)})${proxNote}.`
  } else if (closedTrade) {
    lifecycleStage = "closed_traded"
    lifecyclePriority = 4
    const won = closedTrade.pnlVnd >= 0
    lifecycleBadge = won
      ? `Đã chốt lời ${signedPctVi(closedTrade.retPct, 1)}`
      : `Đã cắt lỗ ${signedPctVi(closedTrade.retPct, 1)}`
    lifecycleTone = won ? "gain" : "loss"
    lifecycleHeadline = won
      ? `Quỹ mẫu AI đã giải ngân và tất toán thành công thương vụ này: lãi thực tế ${signedPctVi(closedTrade.retPct, 1)} (${shortVnd(closedTrade.pnlVnd, true)})${closedTrade.holdingDays !== null ? ` sau ${closedTrade.holdingDays} ngày nắm giữ` : ""}.`
      : `Quỹ mẫu AI đã đóng vị thế theo kỷ luật cắt lỗ tại ${signedPctVi(closedTrade.retPct, 1)} (${shortVnd(closedTrade.pnlVnd, true)})${livePriceVnd !== null ? ` — thị giá hiện tại ${fmtVnd(livePriceVnd)}` : ""}.`
  } else if (brokeHardStop || isExpiredHorizon) {
    lifecycleStage = "invalidated_or_expired"
    lifecyclePriority = 5
    lifecycleBadge = brokeHardStop ? "Đã gãy cắt lỗ" : `Hết chu kỳ ${months ?? 1}T`
    lifecycleTone = "neutral"
    lifecycleHeadline = brokeHardStop
      ? `Luận điểm đã khép lại: thị giá hiện tại (${fmtVnd(livePriceVnd)}) đã xuyên thủng mốc cắt lỗ kỷ luật ${fmtVnd(stopVnd)} (${signedPctVi(sinceThesisPct, 1)} so với lúc phân tích) — không áp dụng mua theo vùng giá cũ.`
      : `Luận điểm lập từ ${ageDays} ngày trước đã vượt quá chu kỳ mục tiêu ${months ?? 1} tháng — chỉ dùng làm tư liệu tham khảo cơ bản.`
  } else if (aboveBuyCeiling) {
    lifecycleStage = "active_extended"
    lifecyclePriority = 3
    lifecycleBadge = "Vượt trần mua"
    lifecycleTone = "warning"
    lifecycleHeadline = `Thị giá hôm nay (${fmtVnd(livePriceVnd)}) đã cao hơn Giá mua tối đa ${fmtVnd(ceilingVnd)} — tuân thủ kỷ luật không mua đuổi, chờ nhịp điều chỉnh về vùng hợp lý.`
  } else {
    lifecycleStage = "active_buyable"
    lifecyclePriority = 2
    lifecycleBadge = "Còn hiệu lực"
    lifecycleTone = "gain"
    canBuyNow = true
    lifecycleHeadline = `Luận điểm còn trong chu kỳ hiệu lực${livePriceVnd !== null ? ` · Thị giá hiện tại ${fmtVnd(livePriceVnd)}` : ""}${stopVnd !== null ? ` · Cắt lỗ kỷ luật dưới ${fmtVnd(stopVnd)}` : ""}.`
  }

  // Honest CTS Risk Assessment (0-100, lower is safer; > 60 blocks)
  const ctsScore = numeric(verdict?.cts_score)
  const ctsMeta = classifyCtsRisk(ctsScore)

  const baseCts = numeric(verdict?.base_cts)
  const intMult = numeric(verdict?.interaction_multiplier)
  const regMult = numeric(verdict?.regime_multiplier)
  const expectedCts =
    baseCts !== null && intMult !== null && regMult !== null
      ? Math.min(100, Math.round(baseCts * intMult * regMult * 10) / 10)
      : null
  const ctsInconsistent =
    ctsScore !== null && expectedCts !== null && Math.abs(expectedCts - ctsScore) > 0.1

  const rawConstraintReason = typeof ec.reason === "string" ? ec.reason.trim() : ""
  let constraintNote = ""
  if (isRejected) {
    constraintNote =
      "Hồ sơ bị từ chối ở vòng phản biện độc lập do phát hiện lỗ hổng trọng yếu — không khuyến nghị giải ngân."
  } else if (rawConstraintReason) {
    constraintNote = scrubResearchProse(
      rawConstraintReason
        .replace(/Phán quyết\s+CONDITIONAL\s*\(CTS\s*=\s*[\d.,]+\)\s*:\s*/i, "Điều kiện thực thi: ")
        .replace(/Ngoại lệ Bắt đáy Capitulation\s*:\s*/i, "Chiến lược giải ngân theo đợt: ")
        .replace(/stop-loss/gi, "cắt lỗ")
    )
  }

  const holes = (Array.isArray(verdict?.holes) ? verdict.holes : [])
    .map((h) => scrubResearchProse(h))
    .filter(Boolean)

  const counterRationale = scrubResearchProse(verdict?.rationale)
  const catalystSummary = scrubResearchProse(raw.catalyst_description)
  const whyNow = scrubResearchProse(raw.why_now)
  const whyStock = scrubResearchProse(raw.why_this_stock)
  const preMortems = (Array.isArray(raw.pre_mortem_scenarios) ? raw.pre_mortem_scenarios : [])
    .map((s) => stripTriggerPrefix(String(s || "")))
    .filter(Boolean)
  const invalidations = (Array.isArray(raw.invalidation_conditions) ? raw.invalidation_conditions : [])
    .map((s) => stripTriggerPrefix(String(s || "")))
    .filter(Boolean)

  const rawSkipReason = String(raw.reason || "")
  const skipReason = isSkipped
    ? /DATA_MISSING|Missing fundamental valuation inputs/i.test(rawSkipReason)
      ? "Thiếu dữ liệu định giá cơ bản (P/E và EV/EBITDA chưa đủ điều kiện để lập luận điểm)."
      : scrubResearchProse(rawSkipReason) ||
        "Thiếu dữ liệu định giá cơ bản hoặc chưa đạt ngưỡng 3 tín hiệu độc lập trong phiên."
    : ""

  const catalystRaw = String(raw.catalyst_type || "").trim()
  const catalystKey = catalystRaw ? catalystRaw.toUpperCase().replace(/\s+/g, "_") : "FUNDAMENTAL"
  const catalystLabel = localizeCatalystType(catalystRaw)

  const warRoomHref = analysisDate
    ? `/agent?date=${encodeURIComponent(analysisDate)}&ticker=${encodeURIComponent(ticker)}`
    : "/agent"
  const stockHref = `/stock/${encodeURIComponent(ticker)}`

  // NEVER pre-fill stale historical ceiling price on closed, expired, stopped-out, extended, or rejected theses!
  const safePriceVnd = livePriceVnd ?? ceilingVnd ?? entryVnd
  const priceParam =
    canBuyNow && safePriceVnd ? `&price=${encodeURIComponent(String(safePriceVnd))}` : ""
  const tradeHref = canBuyNow
    ? `/trade?symbol=${encodeURIComponent(ticker)}&side=BUY${priceParam}`
    : `/trade?symbol=${encodeURIComponent(ticker)}`
  const tradeActionLabel = canBuyNow
    ? `Đặt lệnh mua ${ticker} →`
    : `Xem ${ticker} hiện tại →`

  return {
    key: raw.history_id ? `hist-${raw.history_id}` : `thesis-${raw.thesis_id}-${ticker}`,
    thesisId: raw.thesis_id,
    shortRef: formatShortThesisRef(raw.thesis_id),
    historyId: raw.history_id ? String(raw.history_id) : null,
    ticker,
    analysisDate,
    generatedAt,
    ageDays,
    isExpiredHorizon,
    isReplay: typeof raw.is_replay === "boolean" ? raw.is_replay : null,
    statusCode,
    statusLabel,
    statusTone,
    isRejected,
    isSkipped,
    catalystKey,
    catalystLabel,
    months,
    entryVnd,
    livePriceVnd,
    sinceThesisPct,
    stopVnd,
    stopDistancePct,
    ceilingVnd,
    targetBaseVnd,
    targetBullVnd,
    downsidePct,
    upsidePct,
    liveUpsidePct,
    rewardRiskRatio,
    lifecycleStage,
    lifecyclePriority,
    lifecycleBadge,
    lifecycleTone,
    lifecycleHeadline,
    canBuyNow,
    avoidedLossPct,
    heldPosition,
    closedTrade,
    ctsScore,
    ctsRiskLabel: ctsMeta.label,
    ctsRiskTone: ctsMeta.tone,
    ctsInconsistent,
    constraintNote,
    counterRationale,
    holes,
    catalystSummary,
    whyNow,
    whyStock,
    confirmingSignals: parseConfirmingSignals(raw.confirming_signals),
    preMortems,
    invalidations,
    skipReason,
    warRoomHref,
    stockHref,
    tradeHref,
    tradeActionLabel,
  }
}

export function buildResearchTrackRecord(items: ResearchThesisView[]): ResearchTrackRecord {
  let holdingCount = 0
  let activeCount = 0
  let closedWinCount = 0
  let closedWinSumPct = 0
  let closedLossCount = 0
  let rejectedAvoidedCount = 0
  let bestAvoidedTicker: string | null = null
  let bestAvoidedPct: number | null = null
  let expiredOrStoppedCount = 0

  for (const item of items) {
    if (item.lifecycleStage === "holding") {
      holdingCount += 1
    } else if (
      item.lifecycleStage === "active_buyable" ||
      item.lifecycleStage === "active_extended"
    ) {
      activeCount += 1
    } else if (item.lifecycleStage === "closed_traded" && item.closedTrade) {
      if (item.closedTrade.pnlVnd >= 0) {
        closedWinCount += 1
        closedWinSumPct += item.closedTrade.retPct
      } else {
        closedLossCount += 1
      }
    } else if (item.lifecycleStage === "rejected") {
      if (item.avoidedLossPct !== null && item.avoidedLossPct < -1) {
        rejectedAvoidedCount += 1
        if (bestAvoidedPct === null || item.avoidedLossPct < bestAvoidedPct) {
          bestAvoidedPct = item.avoidedLossPct
          bestAvoidedTicker = item.ticker
        }
      }
    } else {
      expiredOrStoppedCount += 1
    }
  }

  return {
    totalCount: items.length,
    holdingCount,
    activeCount,
    closedWinCount,
    closedAvgWinPct: closedWinCount > 0 ? closedWinSumPct / closedWinCount : null,
    closedLossCount,
    rejectedAvoidedCount,
    bestAvoidedTicker,
    bestAvoidedPct,
    expiredOrStoppedCount,
  }
}

export type ResearchSortKey = "smart" | "newest" | "upside" | "lowest_risk"

export function matchesLifecycleGroup(
  item: ResearchThesisView,
  group: ThesisFilterGroup
): boolean {
  if (group === "all") return true
  if (group === "live") {
    return (
      item.lifecycleStage === "holding" ||
      item.lifecycleStage === "active_buyable" ||
      item.lifecycleStage === "active_extended"
    )
  }
  if (group === "closed") {
    return item.lifecycleStage === "closed_traded"
  }
  return (
    item.lifecycleStage === "invalidated_or_expired" || item.lifecycleStage === "rejected"
  )
}

export function filterAndSortTheses(
  items: ResearchThesisView[],
  params: {
    query: string
    lifecycleGroup: ThesisFilterGroup
    catalystFilter: string
    sortBy: ResearchSortKey
  }
): ResearchThesisView[] {
  const q = params.query.trim().toLowerCase()
  const filtered = items.filter((item) => {
    if (!matchesLifecycleGroup(item, params.lifecycleGroup)) return false
    if (params.catalystFilter !== "all" && item.catalystKey !== params.catalystFilter) return false
    if (
      q &&
      !item.ticker.toLowerCase().includes(q) &&
      !item.catalystLabel.toLowerCase().includes(q) &&
      !item.catalystSummary.toLowerCase().includes(q)
    ) {
      return false
    }
    return true
  })

  const isLiveValid = (i: ResearchThesisView) =>
    i.lifecycleStage === "holding" ||
    i.lifecycleStage === "active_buyable" ||
    i.lifecycleStage === "active_extended"

  return [...filtered].sort((a, b) => {
    if (params.sortBy === "smart") {
      if (a.lifecyclePriority !== b.lifecyclePriority) {
        return a.lifecyclePriority - b.lifecyclePriority
      }
      if (a.lifecycleStage === "closed_traded" && b.lifecycleStage === "closed_traded") {
        return (b.closedTrade?.retPct ?? 0) - (a.closedTrade?.retPct ?? 0)
      }
      return b.analysisDate.localeCompare(a.analysisDate) || a.ticker.localeCompare(b.ticker)
    }

    if (params.sortBy === "upside") {
      // NEVER rank expired/stopped-out/rejected stocks above live valid theses!
      const aLive = isLiveValid(a) ? 1 : 0
      const bLive = isLiveValid(b) ? 1 : 0
      if (aLive !== bLive) return bLive - aLive
      if (a.isRejected !== b.isRejected) return a.isRejected ? 1 : -1
      const aUp = a.liveUpsidePct ?? -Infinity
      const bUp = b.liveUpsidePct ?? -Infinity
      if (aUp !== bUp) return bUp - aUp
    } else if (params.sortBy === "lowest_risk") {
      const aLive = isLiveValid(a) ? 1 : 0
      const bLive = isLiveValid(b) ? 1 : 0
      if (aLive !== bLive) return bLive - aLive
      if (a.isRejected !== b.isRejected) return a.isRejected ? 1 : -1
      const aRisk = a.ctsScore ?? Infinity
      const bRisk = b.ctsScore ?? Infinity
      if (aRisk !== bRisk) return aRisk - bRisk
      return (b.liveUpsidePct ?? -Infinity) - (a.liveUpsidePct ?? -Infinity)
    }

    // newest: within same date, still put live/allocated ahead of rejected!
    const dateCmp = b.analysisDate.localeCompare(a.analysisDate)
    if (dateCmp !== 0) return dateCmp
    if (a.lifecyclePriority !== b.lifecyclePriority) {
      return a.lifecyclePriority - b.lifecyclePriority
    }
    return a.ticker.localeCompare(b.ticker)
  })
}

export function formatCtsScoreShort(score: number | null): string {
  return score !== null ? `${fmtNumberVi(score, 1)}/100` : "—"
}
