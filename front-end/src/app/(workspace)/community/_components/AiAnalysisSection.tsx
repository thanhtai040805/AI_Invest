"use client"

import { AlertTriangle, ArrowUpRight, FileSearch, TrendingDown, TrendingUp } from "lucide-react"
import type { AnalyzeNewsApiResponse, NewsEventCategory } from "@/lib/api"
import { openGlobalUpgradeModal } from "@/lib/api/billing"

export const EVENT_CATEGORY_META: Record<
  NewsEventCategory,
  { label: string; shortLabel: string; tone: string }
> = {
  EARNINGS: { label: "KQKD & Lợi nhuận", shortLabel: "KQKD", tone: "gain" },
  DIVIDEND_CAPITAL: { label: "Cổ tức & Vốn", shortLabel: "Cổ tức & Vốn", tone: "teal" },
  PROJECT_CONTRACT: { label: "Dự án & Hợp đồng", shortLabel: "Dự án & M&A", tone: "mineral" },
  LEGAL_GOVERNANCE: { label: "Quản trị & Pháp lý", shortLabel: "Quản trị", tone: "warning" },
  MARKET_FLOW: { label: "Dòng tiền & Chỉ số", shortLabel: "Dòng tiền", tone: "gold" },
  MACRO_POLICY: { label: "Vĩ mô & Chính sách", shortLabel: "Vĩ mô", tone: "neutral" },
}

export const HORIZON_META: Record<string, { label: string; toneClass: string }> = {
  LONG_TERM_MOAT: { label: "Nội tại dài hạn", toneClass: "text-teal" },
  CYCLICAL_SHIFT: { label: "Chuyển pha chu kỳ", toneClass: "text-gold" },
  SHORT_TERM_NOISE: { label: "Nhiễu ngắn hạn", toneClass: "text-secondary" },
}

export const POLARITY_META: Record<string, { label: string; toneClass: string }> = {
  POSITIVE: { label: "Tích cực", toneClass: "text-gain" },
  NEGATIVE: { label: "Tiêu cực", toneClass: "text-loss" },
  NEUTRAL: { label: "Trung lập", toneClass: "text-secondary" },
}

export function formatDateVi(iso?: string | null): string {
  if (!iso) return ""
  try {
    return new Date(iso).toLocaleString("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    })
  } catch {
    return ""
  }
}

export function AiAnalysisSection({
  symbol,
  aiState,
  analyzing,
  aiError,
  aiErrorCode,
  onTrigger,
}: {
  symbol: string
  aiState: AnalyzeNewsApiResponse | null
  analyzing: boolean
  aiError?: string
  aiErrorCode?: string | null
  onTrigger: () => void
}) {
  const isMacro = symbol === "GENERAL" || symbol === "MACRO"
  const isPlanGated = aiErrorCode === "PLAN_REQUIRED" || aiErrorCode === "WEEKLY_TOKEN_QUOTA_REACHED"

  if (analyzing && !aiState) {
    return (
      <div className="py-8 max-w-[60ch] space-y-3" aria-live="polite">
        <div className="h-[2px] w-full overflow-hidden rounded-full bg-line">
          <div className="h-full w-1/2 animate-pulse bg-mineral rounded-full" />
        </div>
        <p className="text-[14px] font-medium text-ink">
          Đang tổng hợp bài viết cùng dữ liệu BCTC 4 quý…
        </p>
        <p className="text-[13px] leading-relaxed text-secondary text-pretty">
          Hệ thống đang đối chiếu nội dung bài báo với doanh thu, biên lợi nhuận, cấu trúc vốn và diễn biến giá gần nhất. Quá trình này thường mất 15–25 giây.
        </p>
      </div>
    )
  }

  if (!aiState) {
    return (
      <div className="py-8 max-w-[58ch] space-y-4">
        <div className="flex items-start gap-3">
          <FileSearch className="w-5 h-5 text-mineral shrink-0 mt-0.5" aria-hidden />
          <div className="space-y-1.5">
            <h2 className="text-[16px] font-semibold text-ink text-balance">
              Ghi chú phân tích cơ bản từ AIInvest
            </h2>
            <p className="text-[13.5px] leading-[1.65] text-secondary text-pretty">
              {isMacro
                ? "Tách bạch bản chất chính sách vĩ mô, kênh truyền dẫn sang các nhóm ngành niêm yết và điểm cần theo dõi cho chiến lược phân bổ vốn."
                : `Đọc toàn văn sự kiện của $${symbol} đặt cạnh BCTC 4 quý gần nhất: phân tách cơ chế tác động lên biên lợi nhuận, dòng tiền, luận điểm tích sản và góc nhìn phản biện.`}
            </p>
          </div>
        </div>

        {aiError && (
          <div
            role="alert"
            className={`pl-3.5 py-1 border-l-2 space-y-2 ${
              isPlanGated ? "border-gold text-ink-2" : "border-loss text-loss"
            }`}
          >
            <p className="text-[13px] leading-relaxed text-pretty">{aiError}</p>
            {isPlanGated && (
              <button
                type="button"
                onClick={() =>
                  openGlobalUpgradeModal({
                    initialPlanCode: "PRO",
                    reasonBanner:
                      aiErrorCode === "WEEKLY_TOKEN_QUOTA_REACHED"
                        ? "Bạn đã dùng hết hạn mức tuần hiện tại. Nâng cấp để tiếp tục tạo phân tích chuyên sâu."
                        : "Tạo phân tích chuyên sâu mới dành cho thành viên Pro và Premium. Toàn bộ phân tích đã lưu vẫn mở miễn phí.",
                  })
                }
                className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-mineral hover:underline cursor-pointer"
              >
                <span>Xem gói Pro &amp; Premium</span>
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden />
              </button>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 pl-8">
          {!isPlanGated && (
            <button
              type="button"
              onClick={onTrigger}
              disabled={analyzing}
              className="btn-primary-tone inline-flex h-9 items-center gap-2 rounded-[7px] px-4 text-[13px] font-semibold cursor-pointer disabled:opacity-50"
            >
              Chạy phân tích chuyên sâu
            </button>
          )}
          <span className="text-[12px] text-muted">
            {isPlanGated
              ? "Bài viết đã có phân tích trên hệ thống luôn mở miễn phí cho mọi thành viên."
              : "Mất khoảng 15–25 giây · Kết quả được lưu chung cho cộng đồng"}
          </span>
        </div>
      </div>
    )
  }

  const polarity = POLARITY_META[aiState.analysis.impact_polarity] ?? POLARITY_META.NEUTRAL
  const horizon = HORIZON_META[aiState.analysis.horizon_tag]
  const evidenceLabel =
    aiState.analysis.evidence_strength === "HIGH"
      ? "Cao"
      : aiState.analysis.evidence_strength === "LOW"
        ? "Thấp"
        : "Trung bình"

  return (
    <div className="space-y-6 max-w-[70ch]">
      {aiState.degraded && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-l-2 border-warning pl-3.5 py-1 text-[12.5px] text-warning">
          <span className="inline-flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden />
            Hệ thống AI tạm quá tải — đang hiển thị bản phân loại rút gọn.
          </span>
          <button
            type="button"
            onClick={onTrigger}
            disabled={analyzing}
            className="font-semibold text-ink hover:text-mineral underline underline-offset-2 cursor-pointer"
          >
            {analyzing ? "Đang phân tích lại…" : "Chạy lại phân tích"}
          </button>
        </div>
      )}

      {aiError && (
        <p role="alert" className="text-[13px] text-loss border-l-2 border-loss pl-3">
          {aiError}
        </p>
      )}

      {/* Calm Research Memo Metadata Bar */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pb-4 border-b border-line text-[12.5px]">
        <span className={`font-semibold ${polarity.toneClass}`}>{polarity.label}</span>
        {horizon && (
          <>
            <span className="text-muted">·</span>
            <span className={`font-medium ${horizon.toneClass}`}>{horizon.label}</span>
          </>
        )}
        {aiState.analysis.magnitude != null && (
          <>
            <span className="text-muted">·</span>
            <span className="text-secondary">
              Mức tác động{" "}
              <strong className="font-mono tnum font-semibold text-ink">
                {aiState.analysis.magnitude}/5
              </strong>
            </span>
          </>
        )}
        {aiState.analysis.evidence_strength && (
          <>
            <span className="text-muted">·</span>
            <span className="text-secondary">
              Chứng cứ <strong className="font-medium text-ink">{evidenceLabel}</strong>
            </span>
          </>
        )}
      </div>

      {/* Executive Takeaway */}
      <section className="space-y-2">
        <h3 className="text-[12.5px] font-semibold text-muted">
          Bản chất sự kiện &amp; số liệu cốt lõi
        </h3>
        <p className="font-serif text-[17px] sm:text-[18px] leading-[1.58] text-ink text-pretty">
          {aiState.analysis.core_fundamental_takeaway}
        </p>
      </section>

      {/* Affected Entities (inline dot list, zero pill soup) */}
      {Array.isArray(aiState.analysis.affected_entities) &&
        aiState.analysis.affected_entities.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12.5px]">
            <span className="text-muted">Đối tượng chịu tác động:</span>
            {aiState.analysis.affected_entities.map((ent, idx) => {
              const dotCls =
                ent.impact === "POSITIVE"
                  ? "bg-gain"
                  : ent.impact === "NEGATIVE"
                    ? "bg-loss"
                    : "bg-muted"
              return (
                <span key={`${ent.name}-${idx}`} className="inline-flex items-center gap-1.5 text-ink">
                  <span className={`w-1.5 h-1.5 rounded-full ${dotCls}`} aria-hidden />
                  <span className="font-medium">{ent.name}</span>
                </span>
              )
            })}
          </div>
        )}

      {/* 3-Channel Financial Transmission — Frameless Hairline Columns */}
      {aiState.analysis.financial_transmission && (
        <section className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-line border-y border-line py-5">
          <div className="pb-4 md:pb-0 md:pr-5 space-y-1.5">
            <h4 className="text-[12.5px] font-semibold text-ink">Doanh thu &amp; Biên LN</h4>
            <p className="text-[13px] leading-[1.62] text-ink-2 text-pretty">
              {aiState.analysis.financial_transmission.revenue_and_margin}
            </p>
          </div>
          <div className="py-4 md:py-0 md:px-5 space-y-1.5">
            <h4 className="text-[12.5px] font-semibold text-ink">Dòng tiền &amp; Cấu trúc vốn</h4>
            <p className="text-[13px] leading-[1.62] text-ink-2 text-pretty">
              {aiState.analysis.financial_transmission.cashflow_and_balance_sheet}
            </p>
          </div>
          <div className="pt-4 md:pt-0 md:pl-5 space-y-1.5">
            <h4 className="text-[12.5px] font-semibold text-ink">Tâm lý vs. Nội tại</h4>
            <p className="text-[13px] leading-[1.62] text-ink-2 text-pretty">
              {aiState.analysis.financial_transmission.sentiment_vs_fundamental}
            </p>
          </div>
        </section>
      )}

      {/* Bull vs Devil's Advocate Bear — Frameless Editorial Split */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-2">
          <h4 className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-gain">
            <TrendingUp className="w-3.5 h-3.5 shrink-0" aria-hidden />
            Động lực tích sản
          </h4>
          <p className="text-[13.5px] leading-[1.62] text-ink-2 text-pretty">
            {aiState.analysis.bull_case_catalyst}
          </p>
          {Array.isArray(aiState.analysis.bull_case_points) &&
            aiState.analysis.bull_case_points.length > 0 && (
              <ul className="list-disc pl-4 space-y-1.5 text-[13px] leading-[1.58] text-secondary">
                {aiState.analysis.bull_case_points.map((pt, i) => (
                  <li key={i}>{pt}</li>
                ))}
              </ul>
            )}
        </div>

        <div className="space-y-2 md:border-l md:border-line md:pl-6">
          <h4 className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-loss">
            <TrendingDown className="w-3.5 h-3.5 shrink-0" aria-hidden />
            Rủi ro &amp; Phản biện
          </h4>
          <p className="text-[13.5px] leading-[1.62] text-ink-2 text-pretty">
            {aiState.analysis.bear_case_risk}
          </p>
          {Array.isArray(aiState.analysis.bear_case_points) &&
            aiState.analysis.bear_case_points.length > 0 && (
              <ul className="list-disc pl-4 space-y-1.5 text-[13px] leading-[1.58] text-secondary">
                {aiState.analysis.bear_case_points.map((pt, i) => (
                  <li key={i}>{pt}</li>
                ))}
              </ul>
            )}
        </div>
      </section>

      {/* Valuation Context & Next Quarter Verification Checklist */}
      <section className="border-t border-line pt-5 space-y-4">
        <div className="space-y-1">
          <h4 className="text-[13px] font-semibold text-ink">
            {isMacro ? "Chiến lược phân bổ & dòng tiền" : "Đặt cạnh định giá & kỷ luật tích sản"}
          </h4>
          <p className="text-[13.5px] leading-[1.65] text-ink-2 text-pretty">
            {aiState.analysis.valuation_context_note}
          </p>
        </div>

        <div className="space-y-1.5">
          <h4 className="text-[13px] font-semibold text-ink">
            Tiêu điểm kiểm chứng kỳ BCTC tới
          </h4>
          <p className="text-[13.5px] font-medium text-mineral text-pretty">
            {aiState.analysis.next_bctc_metric_to_watch}
          </p>
          {Array.isArray(aiState.analysis.bctc_verification_checklist) &&
            aiState.analysis.bctc_verification_checklist.length > 0 && (
              <ul className="list-disc pl-4 pt-1 space-y-1 text-[13px] leading-[1.58] text-secondary">
                {aiState.analysis.bctc_verification_checklist.map((chk, i) => (
                  <li key={i}>{chk}</li>
                ))}
              </ul>
            )}
        </div>
      </section>
    </div>
  )
}
