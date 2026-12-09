"use client"

import { AlertTriangle, Sparkles, TrendingDown, TrendingUp } from "lucide-react"
import { Button, Pill } from "@/components/ui"
import type {
  AnalyzeNewsApiResponse,
  NewsEventCategory,
} from "@/lib/api"

export const EVENT_CATEGORY_META: Record<
  NewsEventCategory,
  { label: string; tone: string }
> = {
  EARNINGS: { label: "KQKD & Lợi nhuận", tone: "gain" },
  DIVIDEND_CAPITAL: { label: "Cổ tức & Vốn", tone: "teal" },
  PROJECT_CONTRACT: { label: "Dự án & Hợp đồng", tone: "mineral" },
  LEGAL_GOVERNANCE: { label: "Quản trị & Pháp lý", tone: "warning" },
  MARKET_FLOW: { label: "Dòng tiền & Chỉ số", tone: "gold" },
  MACRO_POLICY: { label: "Vĩ mô & Chính sách", tone: "neutral" },
}

export const HORIZON_META: Record<string, { label: string; tone: string }> = {
  LONG_TERM_MOAT: { label: "Nội tại Dài hạn", tone: "teal" },
  CYCLICAL_SHIFT: { label: "Chuyển pha Chu kỳ", tone: "gold" },
  SHORT_TERM_NOISE: { label: "Nhiễu Ngắn hạn", tone: "neutral" },
}

export const POLARITY_META: Record<string, { label: string; tone: string }> = {
  POSITIVE: { label: "Tích cực", tone: "gain" },
  NEGATIVE: { label: "Tiêu cực", tone: "loss" },
  NEUTRAL: { label: "Trung lập", tone: "neutral" },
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
  aiOpen,
  analyzing,
  aiError,
  onTrigger,
}: {
  symbol: string
  aiState: AnalyzeNewsApiResponse | null
  aiOpen: boolean
  analyzing: boolean
  aiError?: string
  onTrigger: () => void
}) {
  return (
    <div className="rounded-[9px] border border-mineral/25 bg-mineral/[0.04] p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-[12px] font-semibold text-mineral">
          <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden />
          <span>Phân tích Chuyên sâu từ AI</span>
          {aiState?.analysis.magnitude && (
            <span className="font-mono text-[10.5px] font-medium text-ink/80 rounded bg-surface px-1.5 py-0.5 border border-line">
              Mức tác động {aiState.analysis.magnitude}/5
            </span>
          )}
          {aiState?.analysis.evidence_strength && (
            <span className="font-mono text-[10.5px] font-normal text-secondary rounded bg-surface px-1.5 py-0.5 border border-line">
              Chứng cứ:{" "}
              {aiState.analysis.evidence_strength === "HIGH"
                ? "Cao"
                : aiState.analysis.evidence_strength === "LOW"
                  ? "Thấp"
                  : "Trung bình"}
            </span>
          )}
        </div>
        <Button
          size="sm"
          variant={aiOpen && aiState ? "ghost" : "secondary"}
          onClick={onTrigger}
          disabled={analyzing}
        >
          {analyzing
            ? "Đang đọc toàn văn & BCTC…"
            : aiState && !aiState.degraded
              ? aiOpen
                ? "Thu gọn"
                : "Xem phân tích AI"
              : "AI Phân tích sâu"}
        </Button>
      </div>

      {analyzing && !aiState && (
        <p className="mt-2 text-[11.5px] text-secondary">
          Đang tổng hợp nội dung bài báo cùng dữ liệu BCTC 4 quý gần nhất và diễn biến giá (thường mất 15–25 giây)…
        </p>
      )}

      {aiError && (
        <p role="alert" className="mt-2 text-[12px] text-loss">
          {aiError}
        </p>
      )}

      {aiOpen && aiState && (
        <div className="mt-3 pt-3 border-t border-mineral/15 space-y-3 text-[12.5px] leading-relaxed">
          {aiState.degraded && (
            <div className="flex items-center gap-1.5 rounded-[6px] border border-warning/35 bg-warning/10 px-2.5 py-1.5 text-[11.5px] text-warning">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden />
              <span>
                Hệ thống AI đang quá tải tạm thời — hiển thị bản tóm tắt phân loại sẵn có.
              </span>
            </div>
          )}

          {Array.isArray(aiState.analysis.affected_entities) && aiState.analysis.affected_entities.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-muted">Đối tượng chịu tác động:</span>
              {aiState.analysis.affected_entities.map((ent, idx) => (
                <Pill
                  key={`${ent.name}-${idx}`}
                  tone={ent.impact === "POSITIVE" ? "gain" : ent.impact === "NEGATIVE" ? "loss" : "neutral"}
                >
                  {ent.name}
                </Pill>
              ))}
            </div>
          )}

          {/* Executive Takeaway */}
          <div className="rounded-[8px] border border-line/80 bg-surface/75 p-3">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-mineral mb-1">
              Bản chất sự kiện &amp; Số liệu cốt lõi
            </div>
            <p className="text-ink font-medium">{aiState.analysis.core_fundamental_takeaway}</p>
          </div>

          {/* 3-Channel Financial Transmission */}
          {aiState.analysis.financial_transmission && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              <div className="rounded-[7px] border border-line bg-paper/75 p-2.5">
                <div className="text-[10.5px] font-semibold uppercase tracking-wide text-muted mb-1">
                  Doanh thu &amp; Biên LN
                </div>
                <p className="text-[12px] text-ink-2">
                  {aiState.analysis.financial_transmission.revenue_and_margin}
                </p>
              </div>
              <div className="rounded-[7px] border border-line bg-paper/75 p-2.5">
                <div className="text-[10.5px] font-semibold uppercase tracking-wide text-muted mb-1">
                  Dòng tiền &amp; Cấu trúc vốn
                </div>
                <p className="text-[12px] text-ink-2">
                  {aiState.analysis.financial_transmission.cashflow_and_balance_sheet}
                </p>
              </div>
              <div className="rounded-[7px] border border-line bg-paper/75 p-2.5">
                <div className="text-[10.5px] font-semibold uppercase tracking-wide text-muted mb-1">
                  Tâm lý vs. Nội tại
                </div>
                <p className="text-[12px] text-ink-2">
                  {aiState.analysis.financial_transmission.sentiment_vs_fundamental}
                </p>
              </div>
            </div>
          )}

          {/* Balanced Bull vs Devil's Advocate Bear */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            <div className="rounded-[7px] border border-gain/25 bg-gain/[0.04] p-2.5 space-y-1.5">
              <div className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-gain">
                <TrendingUp className="w-3 h-3" aria-hidden />
                Cơ hội &amp; Động lực Tích sản
              </div>
              <p className="text-ink-2 text-[12px]">{aiState.analysis.bull_case_catalyst}</p>
              {Array.isArray(aiState.analysis.bull_case_points) &&
                aiState.analysis.bull_case_points.length > 0 && (
                  <ul className="list-disc pl-4 space-y-1 text-[11.5px] text-ink-2">
                    {aiState.analysis.bull_case_points.map((pt, i) => (
                      <li key={i}>{pt}</li>
                    ))}
                  </ul>
                )}
            </div>
            <div className="rounded-[7px] border border-loss/25 bg-loss/[0.04] p-2.5 space-y-1.5">
              <div className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-loss">
                <TrendingDown className="w-3 h-3" aria-hidden />
                Rủi ro &amp; Góc nhìn Phản biện
              </div>
              <p className="text-ink-2 text-[12px]">{aiState.analysis.bear_case_risk}</p>
              {Array.isArray(aiState.analysis.bear_case_points) &&
                aiState.analysis.bear_case_points.length > 0 && (
                  <ul className="list-disc pl-4 space-y-1 text-[11.5px] text-ink-2">
                    {aiState.analysis.bear_case_points.map((pt, i) => (
                      <li key={i}>{pt}</li>
                    ))}
                  </ul>
                )}
            </div>
          </div>

          {/* Valuation Stance + Verification Checklist */}
          <div className="rounded-[7px] border border-line bg-surface px-3 py-2.5 text-[12px] space-y-2">
            <div>
              <span className="font-semibold text-ink">
                {symbol === "GENERAL" || symbol === "MACRO"
                  ? "Chiến lược phân bổ & dòng tiền: "
                  : "Đặt cạnh định giá & kỷ luật tích sản: "}
              </span>
              <span className="text-secondary">{aiState.analysis.valuation_context_note}</span>
            </div>
            <div>
              <span className="font-semibold text-ink">Tiêu điểm kiểm chứng kỳ tới: </span>
              <span className="text-mineral font-medium">{aiState.analysis.next_bctc_metric_to_watch}</span>
              {Array.isArray(aiState.analysis.bctc_verification_checklist) &&
                aiState.analysis.bctc_verification_checklist.length > 0 && (
                  <ul className="mt-1 list-disc pl-4 space-y-0.5 text-[11.5px] text-secondary">
                    {aiState.analysis.bctc_verification_checklist.map((chk, i) => (
                      <li key={i}>{chk}</li>
                    ))}
                  </ul>
                )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
