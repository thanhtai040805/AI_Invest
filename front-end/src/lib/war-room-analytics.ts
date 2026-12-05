import {
  approvedOrder,
  cleanText,
  decision as resolutionDecision,
  investmentText,
  numeric,
  object,
  thesisDetails,
  timestamp,
  type RecordData,
} from "./agent-report"
import { displayDate, vietnamDate } from "./financial-date"
import {
  computeLinearAxisBounds,
  fmtNumberVi,
  type LinearAxisBounds,
} from "./portfolio-analytics"
import type { PortfolioPosition, PortfolioSnapshot } from "./use-portfolio"

// Validated via dataviz/scripts/validate_palette.js (--mode light --pairs all, EXIT=0)
export const WAR_ROOM_MACRO_COLORS = {
  breadth20: "#2B6CB0",
  breadth50: "#1F8A68",
  cash: "#C85A32",
  vix: "#3D5D6E",
} as const

// Validated via dataviz/scripts/validate_palette.js (--mode light, EXIT=0)
export const WAR_ROOM_REGIME_COLORS = {
  bull: "#1F8A68",
  range: "#B87D14",
  bear: "#B83B5E",
} as const

export const WAR_ROOM_AGENTS: Record<string, string> = {
  market_surveillance: "01 · Đánh giá thị trường chung",
  universe_discovery: "02 · Lọc cổ phiếu thanh khoản & BCTC",
  equity_research: "03 · Chấm điểm 6 tiêu chí cổ phiếu",
  investment_thesis: "04 · Xây dựng luận điểm đầu tư",
  counter_thesis: "05 · Phản biện & tìm rủi ro",
  portfolio_allocation: "06 · Tính tỷ trọng vốn gợi ý",
  portfolio_risk: "07 · Kiểm tra giới hạn rủi ro",
  trade_execution: "08 · Ghi nhận lệnh quỹ mẫu",
  position_monitoring: "09 · Theo dõi vị thế đang giữ",
  reinforcement_learning: "10 · Tự hiệu chỉnh mô hình",
  system_governance: "11 · Kiểm tra toàn vẹn dữ liệu",
  strategy_cio: "12 · Chốt khuyến nghị cuối cùng",
}

export const WAR_ROOM_STAGES = [
  { key: "all", label: "Tất cả bước", agents: [] as readonly string[] },
  {
    key: "stage1",
    label: "1. Thị trường & Lọc mã",
    agents: ["market_surveillance", "universe_discovery"] as readonly string[],
  },
  {
    key: "stage2",
    label: "2. Chấm điểm & Phản biện",
    agents: [
      "equity_research",
      "investment_thesis",
      "counter_thesis",
      "strategy_cio",
    ] as readonly string[],
  },
  {
    key: "stage3",
    label: "3. Tỷ trọng & Lệnh",
    agents: ["portfolio_allocation", "portfolio_risk", "trade_execution"] as readonly string[],
  },
  {
    key: "stage4",
    label: "4. Theo dõi & Kiểm tra",
    agents: [
      "position_monitoring",
      "reinforcement_learning",
      "system_governance",
    ] as readonly string[],
  },
] as const

export type WarRoomTone = "gain" | "loss" | "warning" | "mineral" | "neutral"

export function getAgentsForStage(stageKey: string): string[] {
  const stage = WAR_ROOM_STAGES.find((s) => s.key === stageKey)
  if (!stage || stage.agents.length === 0) return Object.keys(WAR_ROOM_AGENTS)
  return [...stage.agents]
}

export function localizeWarRoomStatus(raw: unknown): { label: string; tone: WarRoomTone } {
  const code = String(raw || "").trim().toUpperCase()
  if (!code) return { label: "—", tone: "neutral" }

  const map: Record<string, { label: string; tone: WarRoomTone }> = {
    APPROVE: { label: "Phê duyệt", tone: "gain" },
    APPROVED: { label: "Đã duyệt", tone: "gain" },
    APPROVED_ACTIVE: { label: "Đang hiệu lực", tone: "gain" },
    APPROVE_CONDITIONAL: { label: "Duyệt có điều kiện", tone: "warning" },
    CONDITIONAL_APPROVED: { label: "Duyệt có điều kiện", tone: "warning" },
    PROCEED: { label: "Tiếp tục", tone: "gain" },
    PROCEED_WITH_PENALTY: { label: "Duyệt kèm giảm tỷ trọng", tone: "warning" },
    CONDITIONAL: { label: "Có điều kiện", tone: "warning" },
    FORCE_DOWNSIZE: { label: "Hạ tỷ trọng", tone: "loss" },
    CONFIRM_BLOCK: { label: "Chặn đầu tư", tone: "loss" },
    UPHOLD_BLOCK: { label: "Giữ lệnh chặn", tone: "loss" },
    DISCRETIONARY_BLOCK: { label: "Từ chối giải ngân", tone: "loss" },
    BLOCK: { label: "Bị chặn", tone: "loss" },
    REJECT: { label: "Từ chối", tone: "loss" },
    REJECTED: { label: "Bị từ chối", tone: "loss" },
    FAIL: { label: "Không đạt", tone: "loss" },
    FAILED: { label: "Không đạt", tone: "loss" },
    ERROR: { label: "Lỗi", tone: "loss" },
    PASS: { label: "Đạt chuẩn", tone: "gain" },
    COMPLIANT: { label: "Đạt chuẩn", tone: "gain" },
    VALID: { label: "Hợp lệ", tone: "gain" },
    HEALTHY: { label: "Ổn định", tone: "gain" },
    OK: { label: "Ổn định", tone: "gain" },
    ACTIVE: { label: "Đang hoạt động", tone: "mineral" },
    EXECUTED: { label: "Đã khớp", tone: "gain" },
    FILLED: { label: "Đã khớp", tone: "gain" },
    FILLED_REPLAY: { label: "Khớp lịch sử", tone: "mineral" },
    PARTIALLY_FILLED: { label: "Khớp một phần", tone: "warning" },
    PARTIALLY_EXECUTED: { label: "Khớp một phần", tone: "warning" },
    PENDING: { label: "Chờ xử lý", tone: "warning" },
    PENDING_SHADOW: { label: "Chờ khớp mô phỏng", tone: "warning" },
    PENDING_COUNTER_ANALYSIS: { label: "Chờ phản biện", tone: "neutral" },
    WARN: { label: "Cảnh báo", tone: "warning" },
    WARNING: { label: "Cảnh báo", tone: "warning" },
    REDUCE: { label: "Giảm vị thế", tone: "warning" },
    BUY: { label: "Mua", tone: "gain" },
    SELL: { label: "Bán", tone: "loss" },
    HOLD: { label: "Nắm giữ", tone: "neutral" },
    SKIP: { label: "Bỏ qua", tone: "neutral" },
    WAIT_OR_SKIP: { label: "Tạm bỏ qua", tone: "neutral" },
    REBALANCE: { label: "Tái cân bằng", tone: "mineral" },
    OOS_SHARPE_BELOW_GATE: { label: "Sharpe kiểm thử chưa đạt", tone: "warning" },
    BULL_MARKET: { label: "Tăng trưởng", tone: "gain" },
    RANGE_BOUND: { label: "Đi ngang", tone: "warning" },
    BEAR_MARKET: { label: "Phòng thủ", tone: "loss" },
  }

  if (map[code]) return map[code]
  if (/REJECT|BLOCK|FAIL|ERROR|BREACH/.test(code)) return { label: "Không đạt", tone: "loss" }
  if (/PASS|APPROVE|COMPLIANT|EXECUTED|VALID/.test(code)) return { label: "Đạt chuẩn", tone: "gain" }
  if (/CONDITIONAL|WARN|REDUCE|PENDING/.test(code)) return { label: "Cần lưu ý", tone: "warning" }
  return { label: code.replaceAll("_", " "), tone: "neutral" }
}

export function localizeRegime(raw: unknown): {
  code: string
  label: string
  short: string
  tone: WarRoomTone
  summary: string
} {
  const code = String(raw || "").trim().toUpperCase()
  if (code === "BULL_MARKET" || code === "BULL") {
    return {
      code,
      label: "Xu hướng tăng trưởng",
      short: "Tăng trưởng",
      tone: "gain",
      summary: "Dòng tiền lan tỏa tích cực; cho phép mở rộng quy mô giải ngân theo hạn mức rủi ro.",
    }
  }
  if (code === "BEAR_MARKET" || code === "BEAR" || code === "CRISIS") {
    return {
      code,
      label: "Phòng thủ · Rủi ro cao",
      short: "Phòng thủ",
      tone: "loss",
      summary: "Áp lực điều chỉnh diện rộng; ưu tiên dự trữ tiền mặt và siết chặt kỷ luật cắt lỗ.",
    }
  }
  if (code === "RANGE_BOUND" || code === "SIDEWAYS") {
    return {
      code,
      label: "Đi ngang · Tích lũy",
      short: "Đi ngang",
      tone: "warning",
      summary: "Thị trường dao động biên hẹp; giữ kỷ luật giá mua trần và ưu tiên doanh nghiệp nền tảng tốt.",
    }
  }
  return {
    code,
    label: "Đang quan sát",
    short: "Quan sát",
    tone: "neutral",
    summary: "Theo dõi độ rộng và biến động thị trường để xác nhận chế độ giao dịch.",
  }
}

export function localizeCatalystType(raw: unknown): string {
  const cleaned = cleanText(String(raw || "")).trim()
  const upper = cleaned.toUpperCase().replace(/\s+/g, "_")
  const map: Record<string, string> = {
    EARNINGS_EXPANSION: "Mở rộng lợi nhuận",
    EARNINGS_SURPRISE: "Đột biến lợi nhuận",
    EARNINGS_GROWTH: "Tăng trưởng lợi nhuận",
    VALUATION_RERATING: "Định giá lại",
    MEAN_REVERSION: "Hồi phục định giá",
    MOMENTUM_BREAKOUT: "Động lượng bứt phá",
    SECTOR_ROTATION: "Xoay vòng dòng tiền ngành",
    FUNDAMENTAL: "Nền tảng cơ bản",
  }
  return map[upper] || cleaned || "Cơ bản doanh nghiệp"
}

export function scrubResearchProse(raw: unknown): string {
  const text = investmentText(raw)
  if (!text) return ""
  return text
    .replace(/\bTHESIS_[A-Za-z0-9_-]+\b/g, "")
    .replace(
      /LLM_FATAL_FLAW\s*:\s*Devil['’]s Advocate flagged a thesis-breaking issue;?\s*the flag blocks independently of CTS\.?/gi,
      "Phản biện độc lập phát hiện lỗ hổng nghiêm trọng làm vô hiệu luận điểm (tự động chặn giải ngân)."
    )
    .replace(/\bLLM_FATAL_FLAW\b\s*:?/gi, "Lỗ hổng trọng yếu:")
    .replace(
      /WAIT_OR_SKIP\s*:\s*DATA_MISSING\s*:\s*Missing fundamental valuation inputs[^.;]*/gi,
      "Tạm bỏ qua: Thiếu dữ liệu định giá cơ bản (P/E và EV/EBITDA chưa đủ điều kiện)"
    )
    .replace(/biên lợi nhuận gộp\s*\(\s*biên lợi nhuận gộp\s*\)/gi, "biên lợi nhuận gộp")
    .replace(/\b(?:PUBLISHED_SECTOR_PEERS_MEDIAN|STANDARD_SWING|RANGE_BOUND|BEAR_MARKET|BULL_MARKET|IDIOSYNCRATIC_VETO|NEUTRAL|PASS)\b/g, (m) => {
      const rep: Record<string, string> = {
        PUBLISHED_SECTOR_PEERS_MEDIAN: "trung vị ngành",
        STANDARD_SWING: "giao dịch ngắn-trung hạn",
        RANGE_BOUND: "thị trường đi ngang",
        BEAR_MARKET: "thị trường phòng thủ",
        BULL_MARKET: "thị trường tăng trưởng",
        IDIOSYNCRATIC_VETO: "ngoại lệ cơ bản riêng lẻ",
        NEUTRAL: "trung tính",
        PASS: "đạt",
      }
      return rep[m] ?? ""
    })
    .replace(/\b(?:thesis_body\.)?(?:fatal_flaw|pre_mortem|exit_conditions|signal_1_factor|signal_2_surveillance|signal_3_macro_hmm|signal_1|signal_2|signal_3|why_now|why_this_stock|sizing_rationale|hard_stop_loss|as_of|period_end)\b\s*[:=]?/gi, (m) => {
      if (/as_of/i.test(m)) return "tại ngày"
      if (/period_end/i.test(m)) return "kỳ báo cáo"
      return ""
    })
    .replace(/\bmacro HMM\b/gi, "xu hướng thị trường")
    .replace(/\bRegime\s*=\s*/gi, "Thị trường: ")
    .replace(/xuất hiện ở cả\s+và\s*\/?\s*;?/gi, "")
    .replace(/(\d+)\.(\d+)(?=%|[x×]|\s*(?:tỷ|triệu|lần|NAV|điểm))/g, "$1,$2")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;:])/g, "$1")
    .trim()
}

export interface RecentRecommendationItem {
  ticker: string
  date: string
  statusLabel: string
  statusTone: WarRoomTone
  catalystType: string
  summary: string
  entryVnd: number | null
  targetVnd: number | null
  upsidePct: number | null
}

export function extractRecentRecommendations(
  rows: RecordData[],
  limit = 6
): RecentRecommendationItem[] {
  const seen = new Set<string>()
  const items: RecentRecommendationItem[] = []

  for (const row of rows) {
    const ticker = String(row.ticker || "").trim().toUpperCase()
    const date = vietnamDate(row.analysis_date || row.date || timestamp(row))
    if (!ticker || !date || seen.has(ticker)) continue
    seen.add(ticker)

    const report = thesisDetails(row)
    const entryVnd = report.entry && report.entry > 0 ? Math.round(report.entry) : null
    const targetVnd = report.target && report.target > 0 ? Math.round(report.target) : null
    const upsidePct =
      entryVnd !== null && targetVnd !== null && targetVnd > entryVnd
        ? ((targetVnd - entryVnd) / entryVnd) * 100
        : null

    const counterVerdict = object(row.counter_verdict)
    const rawStatus =
      counterVerdict.verdict ||
      row.status ||
      (entryVnd !== null && targetVnd !== null ? "APPROVED" : "")
    const status = localizeWarRoomStatus(rawStatus)

    const summary = scrubResearchProse(
      row.catalyst_description ||
        report.catalyst ||
        row.why_this_stock ||
        report.whyStock ||
        row.why_now ||
        report.whyNow ||
        row.thesis_statement
    )

    items.push({
      ticker,
      date,
      statusLabel: status.label,
      statusTone: status.tone,
      catalystType: localizeCatalystType(row.catalyst_type),
      summary: summary || "Đã hoàn tất phân tích cơ bản và định giá cổ phiếu.",
      entryVnd,
      targetVnd,
      upsidePct,
    })
  }

  return items.sort((a, b) => b.date.localeCompare(a.date)).slice(0, limit)
}

export function localizeGateReasonCode(raw: unknown): string {
  const code = String(raw || "").trim().toUpperCase()
  const map: Record<string, string> = {
    VSA_BEARISH_UPTHRUST: "Xuất hiện nến bán xả mạnh",
    BIG_PICTURE_DISTRIBUTING: "Dòng tiền lớn đang phân phối",
    BIG_PICTURE_WEAK_STRUCTURE: "Cấu trúc giá còn yếu",
    BIG_PICTURE_SCORE_BELOW_55: "Điểm xu hướng lớn chưa đạt",
    BELOW_MA50_TREND_OR_CEILING_TRAP: "Giá dưới xu hướng trung hạn (MA50)",
    RESISTANCE_CAP_WITHOUT_MOMENTUM: "Chạm kháng cự · thiếu xung lực tăng",
    TACTICAL_QUALITY_BELOW_40: "Sức khỏe tài chính dưới ngưỡng",
    LEADER_QUALITY_BELOW_45: "Sức khỏe tài chính chưa đạt nhóm dẫn dắt",
    LEADER_RS20D_NONPOSITIVE: "Yếu hơn thị trường chung (20 phiên)",
    LEADER_BELOW_MA20: "Giá dưới đường ngắn hạn (MA20)",
    LEADER_BELOW_MA50: "Giá dưới đường trung hạn (MA50)",
    PLAYBOOK_SCORE_BELOW_FLOOR: "Điểm chiến lược chưa đủ ngưỡng mở mua",
    CONVICTION_BELOW_B: "Xếp hạng tổng hợp dưới hạng B",
    CSS_BELOW_60: "Điểm chất lượng dưới 60/100",
    CURRENT_PRICE_MISSING_OR_NONPOSITIVE: "Thiếu dữ liệu giá tham chiếu",
  }
  if (map[code]) return map[code]
  if (code.startsWith("ADTV20_BELOW")) return "Thanh khoản chưa đạt ngưỡng quy mô quỹ"
  return "Chưa đạt đủ điều kiện mở mua"
}

export interface SessionCandidateItem {
  ticker: string
  css: number | null
  conviction: string
  priceVnd: number | null
  rs20dPct: number | null
  passedV1: boolean
  enteredThesisStage: boolean
  stageLabel: string
  stageTone: WarRoomTone
  reasonSummary: string
}

export interface SessionScreeningSummary {
  excludedCount: number
  scoredCount: number
  passedV1Count: number
  thesisSkippedCount: number
  isCrisisLockdown: boolean
  candidates: SessionCandidateItem[]
}

export function buildSessionScreeningSummary(params: {
  eqEntries: RecordData[]
  itEntries: RecordData[]
  udEntry?: RecordData
  limit?: number
}): SessionScreeningSummary {
  const { eqEntries, itEntries, udEntry, limit = 6 } = params

  const udCounts = object(udEntry?.filtered_counts)
  const excludedCount = Array.isArray(udCounts.exclusion_log)
    ? udCounts.exclusion_log.length
    : Array.isArray(udEntry?.exclusion_log)
      ? udEntry.exclusion_log.length
      : 0

  // Map tickers that entered Stage 2 (investment_thesis) and were skipped/deferred on this date
  const itByTicker = new Map<string, { status: string; reason: string }>()
  for (const row of itEntries) {
    const t = String(row.ticker || "").trim().toUpperCase()
    if (!t || itByTicker.has(t)) continue
    let body: RecordData = {}
    if (typeof row.thesis_text === "string" && row.thesis_text.trim().startsWith("{")) {
      try {
        body = JSON.parse(row.thesis_text) as RecordData
      } catch {
        body = {}
      }
    } else if (row.thesis_text && typeof row.thesis_text === "object") {
      body = row.thesis_text as RecordData
    }
    const status = String(body.status || body.verdict || row.status || "WAIT_OR_SKIP").toUpperCase()
    const rawReason = String(body.reason || body.rationale || body.message || "")
    const cleanReason =
      /WAIT_OR_SKIP.*DATA_MISSING|Missing fundamental valuation inputs/i.test(rawReason)
        ? "Thiếu dữ liệu định giá cơ bản (P/E và EV/EBITDA chưa đủ điều kiện)"
        : scrubResearchProse(rawReason) || "Chưa đủ điều kiện định giá để mở khuyến nghị"
    itByTicker.set(t, { status, reason: cleanReason })
  }

  // Deduplicate Vòng 1 scored candidates (newest per ticker)
  const seenEq = new Set<string>()
  const allCandidates: SessionCandidateItem[] = []
  let passedV1Count = 0

  for (const row of eqEntries) {
    const ticker = String(row.ticker || "").trim().toUpperCase()
    if (!ticker || seenEq.has(ticker)) continue
    seenEq.add(ticker)

    const metrics = object(row.factor_raw_metrics)
    const gate = object(metrics.research_gate)
    const css = numeric(metrics.css) ?? numeric(gate.css)
    const conviction = String(metrics.conviction || gate.conviction || "")
    const rawPrice = numeric(gate.current_price) ?? numeric(metrics.current_price)
    const priceVnd = rawPrice !== null && rawPrice > 0 ? Math.round(rawPrice) : null
    const rawRs20 = numeric(metrics.rs_20d)
    const rs20dPct = rawRs20 !== null ? (Math.abs(rawRs20) <= 5 ? rawRs20 * 100 : rawRs20) : null
    const passedV1 = Boolean(gate.eligible_for_thesis)
    if (passedV1) passedV1Count += 1

    const itInfo = itByTicker.get(ticker)
    const rawReasons = Array.isArray(gate.reason_codes) ? gate.reason_codes : []
    const localizedReasons = [
      ...new Set(rawReasons.map((c) => localizeGateReasonCode(c)).filter(Boolean)),
    ]

    let stageLabel: string
    let stageTone: WarRoomTone
    let reasonSummary: string

    if (itInfo) {
      stageLabel = "Vào vòng luận điểm · Tạm bỏ qua"
      stageTone = "warning"
      reasonSummary = itInfo.reason
    } else if (passedV1) {
      stageLabel = "Đạt vòng chấm điểm"
      stageTone = "mineral"
      reasonSummary = "Đạt tiêu chí kỹ thuật & cơ bản nhưng chưa đủ slot hoặc ngân sách giải ngân trong phiên."
    } else {
      stageLabel = "Chưa đạt tiêu chí mua"
      stageTone = "neutral"
      reasonSummary =
        localizedReasons.length > 0
          ? localizedReasons.slice(0, 2).join(" · ")
          : "Chưa đạt cấu trúc xu hướng an toàn để mở mua mới."
    }

    allCandidates.push({
      ticker,
      css,
      conviction,
      priceVnd,
      rs20dPct,
      passedV1,
      enteredThesisStage: Boolean(itInfo),
      stageLabel,
      stageTone,
      reasonSummary,
    })
  }

  // Sort: Stage-2 skipped candidates first (most directly relevant), then highest CSS score
  allCandidates.sort((a, b) => {
    if (a.enteredThesisStage !== b.enteredThesisStage) return a.enteredThesisStage ? -1 : 1
    if (a.passedV1 !== b.passedV1) return a.passedV1 ? -1 : 1
    return (b.css ?? -1) - (a.css ?? -1)
  })

  return {
    excludedCount,
    scoredCount: allCandidates.length,
    passedV1Count,
    thesisSkippedCount: itByTicker.size,
    isCrisisLockdown: allCandidates.length === 0 && excludedCount === 0,
    candidates: allCandidates.slice(0, limit),
  }
}

export interface SessionMonitoredPosition {
  ticker: string
  pnlPct: number | null
  stopLossTriggered: boolean
  thesisInvalidated: boolean
  checkedAt: string
}

export function buildSessionMonitoredPositions(pmEntries: RecordData[]): SessionMonitoredPosition[] {
  const byTicker = new Map<string, SessionMonitoredPosition>()

  for (const row of pmEntries) {
    const ticker = String(row.ticker || "").trim().toUpperCase()
    if (!ticker || ticker === "PORTFOLIO") continue
    const stop = Boolean(row.stop_loss_triggered)
    const inv = Boolean(row.thesis_invalidated)
    const pnl = numeric(row.pnl_pct)
    const checkedAt = String(row.created_at || row.generated_at || "")
    const existing = byTicker.get(ticker)
    if (!existing) {
      byTicker.set(ticker, {
        ticker,
        pnlPct: pnl,
        stopLossTriggered: stop,
        thesisInvalidated: inv,
        checkedAt,
      })
    } else if ((stop && !existing.stopLossTriggered) || (inv && !existing.thesisInvalidated)) {
      byTicker.set(ticker, {
        ...existing,
        stopLossTriggered: existing.stopLossTriggered || stop,
        thesisInvalidated: existing.thesisInvalidated || inv,
      })
    }
  }

  return [...byTicker.values()].sort((a, b) => {
    const aAlert = a.stopLossTriggered || a.thesisInvalidated ? 1 : 0
    const bAlert = b.stopLossTriggered || b.thesisInvalidated ? 1 : 0
    if (aAlert !== bAlert) return bAlert - aAlert
    return a.ticker.localeCompare(b.ticker)
  })
}

export function formatExclusionReason(reason: unknown): string {
  const code = String(reason || "").trim().toUpperCase()
  if (code.includes("ADTV") || code.includes("LIQUIDITY")) return "Thanh khoản thấp (< 15 tỷ/phiên)"
  if (code.includes("BENEISH") || code.includes("M_SCORE") || code.includes("ACCOUNTING")) {
    return "Cảnh báo rủi ro BCTC"
  }
  if (code.includes("LISTING_AGE") || code.includes("AGE")) return "Niêm yết < 12 tháng"
  if (code.includes("DATA") || code.includes("MISSING")) return "Thiếu dữ liệu BCTC"
  return "Chưa đạt bộ lọc an toàn"
}

export function formatExclusionMetric(reason: unknown, detail: unknown): {
  actual: string
  threshold: string
} {
  const raw = cleanText(String(detail || "")).trim()
  const code = String(reason || "").toUpperCase()

  const vndMatch = raw.match(/\(([\d,.\s]+)\s*VND\)/i)
  if (vndMatch) {
    const num = Number(vndMatch[1].replace(/,/g, "").trim())
    if (Number.isFinite(num) && num > 0) {
      if (num >= 1_000_000_000) {
        return {
          actual: `GTGD TB 20P: ${fmtNumberVi(num / 1_000_000_000, 2)} tỷ`,
          threshold: "Chuẩn ≥ 15 tỷ",
        }
      }
      return {
        actual: `GTGD TB 20P: ${fmtNumberVi(num / 1_000_000, 1)} triệu`,
        threshold: "Chuẩn ≥ 15 tỷ",
      }
    }
  }

  const mScoreMatch = raw.match(/M-Score\s*\(([-\d.]+)\)/i)
  if (mScoreMatch) {
    const val = Number(mScoreMatch[1])
    if (Number.isFinite(val)) {
      return {
        actual: `M-Score: ${fmtNumberVi(val, 2)}`,
        threshold: "Chuẩn ≤ −1,78",
      }
    }
  }

  const ageMatch = raw.match(/\(([\d.]+)\s*tháng\)/i)
  if (ageMatch) {
    const val = Number(ageMatch[1])
    return {
      actual: `Niêm yết: ${Number.isFinite(val) ? fmtNumberVi(val, 1) : ageMatch[1].replace(".", ",")} tháng`,
      threshold: "Chuẩn ≥ 12 tháng",
    }
  }

  if (code.includes("ADTV") || code.includes("LIQUIDITY")) {
    return { actual: "Thanh khoản dưới ngưỡng", threshold: "Chuẩn ≥ 15 tỷ" }
  }
  if (code.includes("BENEISH") || code.includes("M_SCORE")) {
    return {
      actual: /thiếu/i.test(raw) ? "Thiếu dữ liệu tính M-Score" : "Vượt ngưỡng M-Score",
      threshold: "Chuẩn ≤ −1,78",
    }
  }
  if (/thiếu/i.test(raw)) {
    return { actual: "Thiếu dữ liệu BCTC chuẩn", threshold: "Bộ lọc an toàn" }
  }
  return { actual: raw || "Không đạt điều kiện", threshold: "Bộ lọc an toàn" }
}

export interface MacroPoint {
  fullDate: string
  shortDate: string
  breadth20: number
  breadth50: number
  cash: number
  vix: number | null
  pBull: number
  pRange: number
  pBear: number
}

export function buildMacroSeries(
  msHistory: RecordData[],
  msEntry?: RecordData,
  selectedDate?: string
): {
  points: MacroPoint[]
  vixBounds: LinearAxisBounds
  regimeProbabilities: { bull: number; range: number; bear: number }
} {
  const rawHistory = msHistory.length > 0 ? msHistory : msEntry ? [msEntry] : []
  const filtered = selectedDate
    ? rawHistory.filter((r) => vietnamDate(r.analysis_date || r.date || timestamp(r)) <= selectedDate)
    : rawHistory

  const uniqueByDay = new Map<string, RecordData>()
  for (const row of filtered) {
    const d = vietnamDate(row.analysis_date || row.date || timestamp(row))
    if (d && !uniqueByDay.has(d)) uniqueByDay.set(d, row)
  }

  const normalizeHmm = (probs: RecordData) => {
    const rawBull = Math.max(0, (numeric(probs.BULL_MARKET ?? probs.BULL) ?? 0) * 100)
    const rawRange = Math.max(0, (numeric(probs.RANGE_BOUND ?? probs.SIDEWAYS) ?? 0) * 100)
    const rawBear = Math.max(0, (numeric(probs.BEAR_MARKET ?? probs.BEAR ?? probs.CRISIS) ?? 0) * 100)
    const total = rawBull + rawRange + rawBear
    if (total <= 0) return { bull: 0, range: 0, bear: 0 }
    return {
      bull: (rawBull / total) * 100,
      range: (rawRange / total) * 100,
      bear: (rawBear / total) * 100,
    }
  }

  const points: MacroPoint[] = [...uniqueByDay.entries()]
    .slice(0, 15)
    .reverse()
    .map(([d, row]) => {
      const out = object(row.outputs)
      const hmm = normalizeHmm(object(out.hmm_probabilities))
      const b20 = numeric(out.breadth_above_ma20_pct) ?? 0
      const b50 = numeric(out.breadth_above_ma50_pct) ?? 0
      const cash = numeric(out.garch_cash_target_pct) ?? 0
      const vix = numeric(out.vix_vn_analog)
      return {
        fullDate: d,
        shortDate: displayDate(d).slice(0, 5),
        breadth20: Math.max(0, Math.min(100, b20)),
        breadth50: Math.max(0, Math.min(100, b50)),
        cash: Math.max(0, Math.min(100, cash)),
        vix: vix !== null && vix >= 0 ? vix : null,
        pBull: hmm.bull,
        pRange: hmm.range,
        pBear: hmm.bear,
      }
    })

  const vixVals = points.map((p) => p.vix).filter((v): v is number => v !== null)
  const vixBounds = computeLinearAxisBounds(vixVals.length > 0 ? vixVals : [10, 25], 6)

  const msOut = object(msEntry?.outputs)
  const currentHmm = normalizeHmm(object(msOut.hmm_probabilities))
  const fallbackHmm =
    points.length > 0
      ? {
          bull: points[points.length - 1].pBull,
          range: points[points.length - 1].pRange,
          bear: points[points.length - 1].pBear,
        }
      : { bull: 0, range: 0, bear: 0 }

  return {
    points,
    vixBounds,
    regimeProbabilities:
      currentHmm.bull + currentHmm.range + currentHmm.bear > 0 ? currentHmm : fallbackHmm,
  }
}

export interface TickerVerdictDossier {
  ticker: string
  verdictCategory: "approved" | "conditional" | "blocked" | "pending"
  cioDecision: { label: string; tone: WarRoomTone; code: string } | null
  orderDecision: ReturnType<typeof approvedOrder>
  months: number | null
  valuationMeasures: string[]
  entryVnd: number | null
  stopVnd: number | null
  ceilingVnd: number | null
  targetVnd: number | null
  bullTargetVnd: number | null
  downsidePct: number | null
  upsidePct: number | null
  rewardRiskRatio: number | null
  // Honest Kelly & Real-VND sizing (ZERO fabricated fallback prices or blocked-order hallucinations)
  isBlockedOrZero: boolean
  isHeldPositionSizing: boolean
  sizingShares: number
  sizingPriceVnd: number | null
  allocatedVnd: number
  allocatedWeightPct: number | null
  maxLossVnd: number
  maxLossNavPct: number | null
  expectedGainVnd: number
  expectedGainNavPct: number | null
  hardCapLossNavPct: number
  exceedsHardCap: boolean
  safetyMultiple: number | null
  stopBarPct: number
  targetBarPct: number
  // Honest 3-step checklist
  checklist: {
    step: string
    title: string
    status: string
    state: "pass" | "warn" | "fail" | "pending"
    detail: string
  }[]
  // Quant 6-factor profile
  css: number | null
  conviction: string
  percentile: number | null
  factors: { key: string; label: string; score: number | null }[]
  fundamentals: { pe: number | null; pb: number | null; roe: number | null; de: number | null }
  hasFundamentals: boolean
  // Concise research brief (scrubbed)
  catalystType: string
  catalystSummary: string
  whyNow: string
  whyStock: string
  ctsScore: number | null
  holes: string[]
  counterRationale: string
  invalidations: string[]
  // Trade handoff URL & plain-Vietnamese action sentence
  actionSummary: string
  tradeHref: string
  tradeActionLabel: string
}

export function buildTickerVerdictDossier(params: {
  ticker: string
  thesis?: RecordData
  counter?: RecordData
  resolution?: RecordData
  plan?: RecordData
  riskLogs: RecordData[]
  eqEntry?: RecordData
  msEntry?: RecordData
  udEntry?: RecordData
  valuedPosition?: PortfolioPosition
  summary?: PortfolioSnapshot["summary"]
}): TickerVerdictDossier {
  const {
    ticker,
    thesis,
    counter,
    resolution,
    plan,
    riskLogs,
    eqEntry,
    msEntry,
    udEntry,
    valuedPosition,
    summary,
  } = params

  const matchedCounter =
    thesis?.thesis_id && counter?.thesis_id === thesis.thesis_id ? counter : undefined
  const matchedResolution =
    thesis?.thesis_id && resolution?.thesis_id === thesis.thesis_id ? resolution : undefined
  const report = thesis ? thesisDetails(thesis) : undefined
  const orderDecision = approvedOrder(plan, riskLogs)
  const rawCio = matchedResolution ? resolutionDecision(matchedResolution) : null
  const cioDecision = rawCio
    ? {
        label: rawCio.label,
        tone: localizeWarRoomStatus(rawCio.code).tone,
        code: rawCio.code,
      }
    : null

  const isCounterBlocked = /BLOCK|REJECT/i.test(String(matchedCounter?.verdict || ""))
  const isThesisRejected = /REJECT|BLOCK/i.test(String(thesis?.status || ""))

  const verdictCategory: TickerVerdictDossier["verdictCategory"] =
    orderDecision.code === "BLOCK" ||
    isCounterBlocked ||
    isThesisRejected ||
    (cioDecision && ["CONFIRM_BLOCK", "UPHOLD_BLOCK", "DISCRETIONARY_BLOCK", "FORCE_DOWNSIZE", "REJECT", "BLOCK"].includes(cioDecision.code))
      ? "blocked"
      : cioDecision?.code === "APPROVE" && orderDecision.code === "BUY"
        ? "approved"
        : cioDecision && ["PROCEED_WITH_PENALTY", "APPROVE_CONDITIONAL", "APPROVE"].includes(cioDecision.code)
          ? "conditional"
          : "pending"

  const constraints = object(matchedCounter?.execution_constraints)
  const stopOverride = numeric(constraints.stop_loss_pct_override)
  const storedStop = numeric(object(report?.body.exit_conditions).hard_stop_loss_price)

  const entryVnd = report?.entry && report.entry > 0 ? Math.round(report.entry) : null
  // STRICTLY REAL STOP LOSS — ZERO fabricated `* 0.95` fallback!
  const stopVnd =
    entryVnd !== null && stopOverride !== null && stopOverride > 0 && stopOverride < 1
      ? Math.round(entryVnd * (1 - stopOverride))
      : storedStop !== null && storedStop > 0
        ? Math.round(storedStop)
        : null

  // STRICTLY REAL CEILING — ZERO fabricated `* 1.02` fallback!
  const rawCeiling = numeric(constraints.entry_ceiling_price)
  const ceilingVnd =
    rawCeiling !== null && rawCeiling > 0
      ? Math.round(rawCeiling)
      : orderDecision.price !== null && orderDecision.price > 0
        ? Math.round(orderDecision.price)
        : null

  // STRICTLY REAL TARGET — ZERO fabricated `* 1.2226` fallback!
  const targetVnd = report?.target && report.target > 0 ? Math.round(report.target) : null
  const targetDetails = object(report?.body.price_target)
  const rawBull = numeric(targetDetails.bull_case)
  const bullTargetVnd = rawBull !== null && rawBull > 0 ? Math.round(rawBull) : null
  const valuationMethod =
    typeof targetDetails.valuation_method === "string" ? targetDetails.valuation_method : ""
  const valuationMeasures = [...new Set(valuationMethod.match(/EV\/EBITDA|PE|P\/B|DCF/g) || [])]

  const downsidePct =
    entryVnd !== null && stopVnd !== null && entryVnd > stopVnd
      ? ((entryVnd - stopVnd) / entryVnd) * 100
      : null
  const upsidePct =
    entryVnd !== null && targetVnd !== null && targetVnd > entryVnd
      ? ((targetVnd - entryVnd) / entryVnd) * 100
      : null
  const rewardRiskRatio =
    upsidePct !== null && downsidePct !== null && downsidePct > 0
      ? upsidePct / downsidePct
      : null

  // Honest Real-VND Sizing: NEVER hallucinate shares on BLOCKED (CIO, Counter-Thesis, Risk, OR Empty/Unappraised) or 0-share decisions!
  const navVnd = numeric(summary?.nav) ?? numeric(summary?.openingCash)
  const isUnappraisedEmpty = !thesis && !plan
  const isBlockedOrZero =
    isUnappraisedEmpty ||
    verdictCategory === "blocked" ||
    orderDecision.code === "BLOCK" ||
    orderDecision.shares === 0
  const approvedQty =
    !isBlockedOrZero && orderDecision.shares !== null && orderDecision.shares > 0
      ? orderDecision.shares
      : 0
  const heldQty = valuedPosition && valuedPosition.quantity > 0 ? valuedPosition.quantity : 0
  const isHeldPositionSizing = approvedQty === 0 && !isBlockedOrZero && heldQty > 0
  const sizingShares = isBlockedOrZero ? 0 : approvedQty > 0 ? approvedQty : heldQty
  const sizingPriceVnd =
    orderDecision.price !== null && orderDecision.price > 0
      ? Math.round(orderDecision.price)
      : entryVnd ?? (valuedPosition?.currentPrice ?? valuedPosition?.avgPrice ?? null)

  const allocatedVnd =
    sizingShares > 0 && sizingPriceVnd !== null ? Math.round(sizingShares * sizingPriceVnd) : 0
  const allocatedWeightPct = isBlockedOrZero
    ? 0
    : navVnd !== null && navVnd > 0 && allocatedVnd > 0
      ? (allocatedVnd / navVnd) * 100
      : orderDecision.weight ?? numeric(plan?.allocated_weight_pct)

  const maxLossVnd =
    sizingShares > 0 && sizingPriceVnd !== null && stopVnd !== null && sizingPriceVnd > stopVnd
      ? Math.round(sizingShares * (sizingPriceVnd - stopVnd))
      : 0
  const expectedGainVnd =
    sizingShares > 0 && sizingPriceVnd !== null && targetVnd !== null && targetVnd > sizingPriceVnd
      ? Math.round(sizingShares * (targetVnd - sizingPriceVnd))
      : 0

  const maxLossNavPct =
    navVnd !== null && navVnd > 0 && maxLossVnd > 0 ? (maxLossVnd / navVnd) * 100 : null
  const expectedGainNavPct =
    navVnd !== null && navVnd > 0 && expectedGainVnd > 0 ? (expectedGainVnd / navVnd) * 100 : null

  const hardCapLossNavPct = 2.0
  // HONEST CAP CHECK: Never clamp a >2% breach into "An toàn gấp 1 lần"!
  const exceedsHardCap = maxLossNavPct !== null && maxLossNavPct > hardCapLossNavPct
  const safetyMultiple =
    maxLossNavPct !== null && maxLossNavPct > 0 && !exceedsHardCap
      ? hardCapLossNavPct / maxLossNavPct
      : null

  // TRUE PROPORTIONAL RISK vs REWARD BAR SCALING (no 100% cap hiding inverted R:R < 1!)
  const maxBarVnd = Math.max(maxLossVnd, expectedGainVnd)
  const stopBarPct = maxBarVnd > 0 ? (maxLossVnd / maxBarVnd) * 100 : 0
  const targetBarPct = maxBarVnd > 0 ? (expectedGainVnd / maxBarVnd) * 100 : 0

  // Quant 6-factor profile
  const eqMetrics = object(eqEntry?.factor_raw_metrics)
  const researchGate = object(eqMetrics.research_gate)
  const css = numeric(eqMetrics.css) ?? numeric(researchGate.css)
  const conviction = String(eqMetrics.conviction || researchGate.conviction || "")
  const percentile = numeric(eqMetrics.percentile) ?? numeric(researchGate.percentile)
  const factors = [
    { key: "f1_value", label: "Định giá hấp dẫn", score: numeric(eqMetrics.f1_value) },
    { key: "f2_quality", label: "Sức khỏe tài chính", score: numeric(eqMetrics.f2_quality) },
    { key: "f3_momentum", label: "Đà tăng giá", score: numeric(eqMetrics.f3_momentum) },
    { key: "f4_earnings", label: "Tăng trưởng lợi nhuận", score: numeric(eqMetrics.f4_earnings) },
    { key: "f5_flow", label: "Dòng tiền lớn", score: numeric(eqMetrics.f5_flow) },
    { key: "f6_technical", label: "Tín hiệu kỹ thuật", score: numeric(eqMetrics.f6_technical) },
  ]
  const rawRoe = numeric(eqMetrics.roe)
  const normalizedRoe = rawRoe !== null && Math.abs(rawRoe) <= 2 ? rawRoe * 100 : rawRoe
  const fundamentals = {
    pe: numeric(eqMetrics.pe),
    pb: numeric(eqMetrics.pb),
    roe: normalizedRoe,
    de: numeric(eqMetrics.de),
  }
  const hasFundamentals =
    fundamentals.pe !== null ||
    fundamentals.pb !== null ||
    fundamentals.roe !== null ||
    fundamentals.de !== null

  // Honest 3-step execution checklist (ZERO hardcoded passed: true!)
  const udCounts = object(udEntry?.filtered_counts)
  const exclusions = Array.isArray(udCounts.exclusion_log)
    ? (udCounts.exclusion_log as RecordData[])
    : Array.isArray(udEntry?.exclusion_log)
      ? (udEntry.exclusion_log as RecordData[])
      : []
  const excludedRecord = exclusions.find(
    (ex) => String(ex.ticker || "").trim().toUpperCase() === ticker.toUpperCase()
  )
  const step1State: "pass" | "fail" | "pending" = excludedRecord
    ? "fail"
    : udEntry || eqEntry
      ? "pass"
      : "pending"

  const step2State: "pass" | "warn" | "pending" =
    entryVnd !== null && ceilingVnd !== null
      ? entryVnd <= ceilingVnd
        ? "pass"
        : "warn"
      : "pending"

  const msOut = object(msEntry?.outputs)
  const breadthMa20 =
    numeric(msOut.breadth_above_ma20_pct) ??
    (numeric(object(msEntry?.macro_raw_metrics).pct_above_ma20) !== null
      ? numeric(object(msEntry?.macro_raw_metrics).pct_above_ma20)! * 100
      : null)
  const step3State: "pass" | "warn" | "pending" =
    breadthMa20 === null ? "pending" : breadthMa20 >= 50 ? "pass" : "warn"

  const bqScore =
    numeric(object(report?.body.business_quality).score) ?? numeric(eqMetrics.f2_quality)

  const checklist: TickerVerdictDossier["checklist"] = [
    {
      step: "01",
      title: "Doanh nghiệp & Thanh khoản",
      status:
        step1State === "fail"
          ? "Chưa đạt"
          : step1State === "pass"
            ? "Đạt chuẩn"
            : "Chưa có dữ liệu",
      state: step1State,
      detail:
        step1State === "fail"
          ? `Không đạt bộ lọc an toàn: ${formatExclusionReason(excludedRecord?.reason)}.`
          : step1State === "pass"
            ? `Thanh khoản tốt (≥ 15 tỷ/phiên) và báo cáo tài chính minh bạch${bqScore !== null ? ` (điểm tài chính ${fmtNumberVi(bqScore, 1)}/100)` : ""}.`
            : "Chưa có dữ liệu kiểm tra doanh nghiệp cho phiên này.",
    },
    {
      step: "02",
      title: "Vùng giá mua hợp lý",
      status:
        step2State === "pass"
          ? "Trong vùng mua"
          : step2State === "warn"
            ? "Đã vượt giá mua tối đa"
            : "Chưa có vùng giá",
      state: step2State,
      detail:
        entryVnd !== null && ceilingVnd !== null
          ? `Giá hiện tại (${fmtNumberVi(entryVnd)} ₫) ${entryVnd <= ceilingVnd ? "đang nằm trong" : "đã vượt"} mức mua tối đa ${fmtNumberVi(ceilingVnd)} ₫${downsidePct !== null ? ` · Cắt lỗ −${fmtNumberVi(downsidePct, 1)}%` : ""}.`
          : "Chưa có đủ dữ liệu giá phân tích và mức mua tối đa.",
    },
    {
      step: "03",
      title: "Sức khỏe thị trường chung",
      status:
        step3State === "pass"
          ? "Thị trường ủng hộ"
          : step3State === "warn"
            ? `Còn yếu (${fmtNumberVi(breadthMa20, 1)}% / 50%)`
            : "Chưa có dữ liệu",
      state: step3State,
      detail:
        breadthMa20 === null
          ? "Chưa có dữ liệu sức khỏe thị trường trong phiên."
          : breadthMa20 >= 50
            ? `${fmtNumberVi(breadthMa20, 1)}% cổ phiếu toàn sàn giữ đà tăng (≥ 50%), thuận lợi để giải ngân.`
            : isBlockedOrZero
              ? `Mới có ${fmtNumberVi(breadthMa20, 1)}% cổ phiếu toàn sàn giữ đà tăng (< 50%); AI tạm chặn lệnh mua để bảo vệ vốn.`
              : `Mới có ${fmtNumberVi(breadthMa20, 1)}% cổ phiếu toàn sàn giữ đà tăng (< 50%); chỉ nên mua thăm dò tỷ trọng nhỏ, không mua đuổi.`,
    },
  ]

  // Concise scrubbed research brief (strictly matching thesis_id!)
  const rawSnap = object(thesis?.thesis_snapshot)
  const snapBody =
    rawSnap.thesis_id && rawSnap.thesis_id !== thesis?.thesis_id ? {} : object(rawSnap.thesis_body)
  const catalystType = localizeCatalystType(
    thesis?.catalyst_type || object(snapBody.catalyst).primary_type || rawSnap.catalyst_type
  )
  const catalystSummary = scrubResearchProse(
    report?.catalyst || thesis?.catalyst_description || thesis?.thesis_statement
  )
  const whyNow = scrubResearchProse(report?.whyNow || thesis?.why_now)
  const whyStock = scrubResearchProse(report?.whyStock || thesis?.why_this_stock)
  const ctsScore = numeric(matchedCounter?.cts_score)
  const holes = (Array.isArray(matchedCounter?.holes) ? matchedCounter.holes : [])
    .map((h) => scrubResearchProse(typeof h === "string" ? h : JSON.stringify(h)))
    .filter(Boolean)
  const counterRationale = scrubResearchProse(
    matchedCounter?.rationale || object(matchedCounter?.llm_review).rationale
  )
  const invalidations = (report?.risks || [])
    .map((r) => scrubResearchProse(r))
    .filter(Boolean)

  const tradeSide =
    orderDecision.code === "SELL" || orderDecision.code === "REDUCE" ? "SELL" : "BUY"
  const priceParam =
    !isBlockedOrZero && (ceilingVnd ?? entryVnd)
      ? `&price=${encodeURIComponent(String(ceilingVnd ?? entryVnd))}`
      : ""
  const tradeHref = `/trade?symbol=${encodeURIComponent(ticker)}&side=${tradeSide}${priceParam}`
  const tradeActionLabel = isBlockedOrZero
    ? `Xem ${ticker} trên Khớp lệnh →`
    : tradeSide === "SELL"
      ? `Đặt lệnh bán ${ticker} →`
      : `Đặt lệnh mua ${ticker} →`

  // 1-sentence plain-Vietnamese recommendation answering "Nên làm gì với mã này?"
  const actionSummary = isBlockedOrZero
    ? `Chưa nên mua ${ticker} (tỷ trọng 0%) — AI tạm đứng ngoài để bảo vệ vốn vì phản biện phát hiện rủi ro hoặc điều kiện thị trường chưa đạt chuẩn.`
    : tradeSide === "SELL"
      ? `Cân nhắc hạ tỷ trọng / bán ${ticker} theo kỷ luật quản trị rủi ro.`
      : `Có thể mua thăm dò ${ticker}${allocatedWeightPct !== null && allocatedWeightPct > 0 ? ` tối đa ${fmtNumberVi(allocatedWeightPct, 1)}% tài sản` : ""}${ceilingVnd !== null ? ` ở vùng giá ≤ ${fmtNumberVi(ceilingVnd)} ₫` : ""}${stopVnd !== null ? ` — cắt lỗ dứt khoát nếu thủng ${fmtNumberVi(stopVnd)} ₫` : ""}${targetVnd !== null ? `, kỳ vọng mục tiêu ${fmtNumberVi(targetVnd)} ₫` : ""}.`

  return {
    ticker,
    verdictCategory,
    cioDecision,
    orderDecision,
    months: report?.months ?? null,
    valuationMeasures,
    entryVnd,
    stopVnd,
    ceilingVnd,
    targetVnd,
    bullTargetVnd,
    downsidePct,
    upsidePct,
    rewardRiskRatio,
    isBlockedOrZero,
    isHeldPositionSizing,
    sizingShares,
    sizingPriceVnd,
    allocatedVnd,
    allocatedWeightPct,
    maxLossVnd,
    maxLossNavPct,
    expectedGainVnd,
    expectedGainNavPct,
    hardCapLossNavPct,
    exceedsHardCap,
    safetyMultiple,
    stopBarPct,
    targetBarPct,
    checklist,
    css,
    conviction,
    percentile,
    factors,
    fundamentals,
    hasFundamentals,
    catalystType,
    catalystSummary,
    whyNow,
    whyStock,
    ctsScore,
    holes,
    counterRationale,
    invalidations,
    actionSummary,
    tradeHref,
    tradeActionLabel,
  }
}

export interface GovernanceAuditSummary {
  hasData: boolean
  systemStatusLabel: string
  systemStatusTone: WarRoomTone
  chainIntegrityValid: boolean | null
  recordsVerified: number | null
  failsafeLabel: string | null
  chainHashShort: string | null
}

export function extractGovernanceAudit(govEntry?: RecordData): GovernanceAuditSummary {
  if (!govEntry) {
    return {
      hasData: false,
      systemStatusLabel: "Chưa có bản ghi",
      systemStatusTone: "neutral",
      chainIntegrityValid: null,
      recordsVerified: null,
      failsafeLabel: null,
      chainHashShort: null,
    }
  }
  const audit = object(govEntry.audit_trail_verification)
  const rawStatus = audit.system_status ?? govEntry.status
  const statusMeta = localizeWarRoomStatus(rawStatus)
  const validRaw = audit.chain_integrity_valid
  const chainIntegrityValid = typeof validRaw === "boolean" ? validRaw : null
  const recordsVerified = numeric(audit.chain_records_verified)
  const failsafeRaw = audit.failsafe_status
  const failsafeLabel = failsafeRaw ? localizeWarRoomStatus(failsafeRaw).label : null
  const hashRaw = String(audit.chain_hash || govEntry.chain_hash || "").trim()

  return {
    hasData: true,
    systemStatusLabel: statusMeta.label,
    systemStatusTone: statusMeta.tone,
    chainIntegrityValid,
    recordsVerified,
    failsafeLabel,
    chainHashShort: hashRaw ? `${hashRaw.slice(0, 10)}…` : null,
  }
}
