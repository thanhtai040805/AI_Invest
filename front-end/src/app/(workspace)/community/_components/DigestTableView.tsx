"use client"

import { ArrowUpRight } from "lucide-react"
import { Link } from "@/lib/router"
import { parseDigestContent, type ParsedDigestTable } from "./streamUtils"
import { tokenizeRichText } from "./mediaClientUtils"

function DigestProse({
  text,
  onSelectSymbol,
}: {
  text: string
  onSelectSymbol?: (sym: string) => void
}) {
  const segs = tokenizeRichText(text)
  return (
    <p className="whitespace-pre-wrap text-[14.5px] sm:text-[15px] leading-[1.66] text-ink text-pretty break-words">
      {segs.map((s, idx) =>
        s.kind === "ticker" && s.symbol ? (
          <button
            key={idx}
            type="button"
            onClick={() => onSelectSymbol?.(s.symbol!)}
            className="font-mono font-semibold text-mineral hover:underline cursor-pointer"
          >
            {s.value}
          </button>
        ) : (
          <span key={idx}>{s.value}</span>
        ),
      )}
    </p>
  )
}

function isNumericCell(cell: string): boolean {
  return /^[+-]?\d[\d.,]*\s*(?:%|x|đ|tỷ)?$/.test(cell.trim())
}

function getSemanticToneClass(cell: string): string {
  const s = cell.trim()
  if (/^\+\d/.test(s)) return "text-gain font-medium"
  if (/^-\d/.test(s)) return "text-loss font-medium"
  if (
    /Dòng tiền khỏe|Gom bền bỉ|Nội hấp thụ|Dẫn sóng|Giữ nhịp tốt hơn VNI|Lãnh đạo trực tiếp|FCF \+/i.test(s)
  ) {
    return "text-teal font-medium"
  }
  if (
    /Nghi ESOP|Đã chạy nóng|Đột biến 1 phiên|Pha loãng|Nội chốt lời/i.test(s)
  ) {
    return "text-gold font-medium"
  }
  if (
    /Thoái sạch|Thoái \d+%|Lưu ý FCF|Cảnh báo Beneish|DT giảm|Xả bền bỉ|Tụt hậu/i.test(s)
  ) {
    return "text-loss font-medium"
  }
  return "text-ink-2"
}

function StructuredTable({
  table,
  onSelectSymbol,
}: {
  table: ParsedDigestTable
  onSelectSymbol?: (sym: string) => void
}) {
  const numericCols = table.headers.map(
    (_, i) => i > 0 && table.rows.some((r) => r[i] && r[i] !== "—" && isNumericCell(r[i])),
  )

  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-soft/20 px-3 py-1.5">
      <table className="w-full border-collapse text-left text-[12.5px]">
        <thead>
          <tr className="border-b border-line text-muted">
            {table.headers.map((h, i) => {
              const numericCol = numericCols[i]
              return (
                <th
                  key={i}
                  className={`py-2 font-medium whitespace-nowrap ${
                    i === 0
                      ? "pr-3"
                      : i === table.headers.length - 1
                        ? `pl-3 ${numericCol ? "text-right" : "text-left"}`
                        : `px-2.5 ${numericCol ? "text-right" : "text-left"}`
                  }`}
                >
                  {h}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-line/60">
          {table.rows.map((cells, rIdx) => (
            <tr key={rIdx} className="hover:bg-soft/40">
              {cells.map((cell, cIdx) => {
                const tickerMatch = cIdx === 0 ? cell.match(/^\$?([A-Z0-9]{2,6})$/) : null
                const isLast = cIdx === cells.length - 1
                const numeric = cIdx > 0 && (isNumericCell(cell) || (cell.trim() === "—" && numericCols[cIdx]))
                const toneClass = cIdx > 0 ? getSemanticToneClass(cell) : "text-ink"
                return (
                  <td
                    key={cIdx}
                    className={`py-2 align-top ${
                      cIdx === 0
                        ? tickerMatch
                          ? "pr-3 font-mono font-semibold text-mineral whitespace-nowrap"
                          : "pr-3 font-medium text-ink whitespace-nowrap"
                        : isLast
                          ? `pl-3 ${numeric ? "text-right font-mono tnum whitespace-nowrap" : "whitespace-nowrap"} ${toneClass}`
                          : `px-2.5 ${numeric ? "text-right font-mono tnum whitespace-nowrap" : ""} ${toneClass}`
                    }`}
                  >
                    {tickerMatch ? (
                      <button
                        type="button"
                        onClick={() => onSelectSymbol?.(tickerMatch[1])}
                        className="hover:underline cursor-pointer"
                      >
                        ${tickerMatch[1]}
                      </button>
                    ) : (
                      cell
                    )}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function getDigestExploreLink(
  digestType?: string | null,
): { to: string; label: string } | null {
  if (digestType === "FOREIGN_FLOW" || digestType === "FOREIGN_FLOW_WEEKLY") {
    return { to: "/sectors", label: "Xem bản đồ Sóng ngành" }
  }
  if (digestType === "EARNINGS_RADAR" || digestType === "DIVIDEND_CALENDAR" || digestType === "DIVIDEND_WEEKLY") {
    return { to: "/discovery", label: "Mở Bộ lọc HOSE" }
  }
  return null
}

/**
 * Shared HTML multi-section table renderer for L4 AI_DIGEST posts so both feed cards
 * and CommentsSheetModal render structured data cleanly (never raw Markdown pipes).
 */
export function DigestTableView({
  content,
  periodLabel,
  sourceNote,
  digestType,
  onSelectSymbol,
}: {
  content: string
  periodLabel?: string | null
  sourceNote?: string | null
  digestType?: string | null
  onSelectSymbol?: (sym: string) => void
}) {
  const parsed = parseDigestContent(content)
  const exploreLink = getDigestExploreLink(digestType)

  return (
    <div className="space-y-3.5">
      {(periodLabel || sourceNote) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line/70 bg-soft/35 px-3 py-1.5 text-[11.5px] text-secondary">
          <div className="flex flex-wrap items-center gap-2 font-mono tnum">
            {periodLabel && (
              <span>
                Kỳ dữ liệu: <strong className="font-semibold text-ink">{periodLabel}</strong>
              </span>
            )}
            {periodLabel && sourceNote && <span className="text-muted">·</span>}
            {sourceNote && <span className="text-muted">Nguồn: {sourceNote}</span>}
          </div>
          {exploreLink && (
            <Link
              to={exploreLink.to}
              className="inline-flex items-center gap-0.5 font-sans font-medium text-mineral hover:underline"
            >
              <span>{exploreLink.label}</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          )}
        </div>
      )}

      {parsed.intro && <DigestProse text={parsed.intro} onSelectSymbol={onSelectSymbol} />}

      {parsed.sections.map((sec, sIdx) => (
        <div key={sIdx} className="space-y-2">
          {sec.title && (
            <h3 className="text-[12.5px] font-semibold tracking-tight text-ink">
              {sec.title}
            </h3>
          )}
          <StructuredTable table={sec.table} onSelectSymbol={onSelectSymbol} />
        </div>
      ))}

      {parsed.outro && <DigestProse text={parsed.outro} onSelectSymbol={onSelectSymbol} />}
    </div>
  )
}
