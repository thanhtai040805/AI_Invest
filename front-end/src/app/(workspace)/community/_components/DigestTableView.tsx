"use client"

import { parseDigestContent } from "./streamUtils"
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

/**
 * Shared HTML table renderer for L4 AI_DIGEST posts so both feed cards
 * and CommentsSheetModal render structured data cleanly (never raw Markdown pipes).
 */
export function DigestTableView({
  content,
  onSelectSymbol,
}: {
  content: string
  onSelectSymbol?: (sym: string) => void
}) {
  const parsed = parseDigestContent(content)
  return (
    <div className="space-y-3.5">
      {parsed.intro && <DigestProse text={parsed.intro} onSelectSymbol={onSelectSymbol} />}
      {parsed.table && (
        <div className="overflow-x-auto rounded-xl border border-line bg-soft/20 px-3 py-1.5">
          <table className="w-full border-collapse text-left text-[12.5px]">
            <thead>
              <tr className="border-b border-line text-muted">
                {parsed.table.headers.map((h, i) => (
                  <th
                    key={i}
                    className={`py-2 font-medium whitespace-nowrap ${
                      i === 0
                        ? "pr-3"
                        : i === parsed.table!.headers.length - 1
                          ? "pl-3 text-right"
                          : "px-2.5"
                    }`}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line/60">
              {parsed.table.rows.map((cells, rIdx) => (
                <tr key={rIdx} className="hover:bg-soft/40">
                  {cells.map((cell, cIdx) => {
                    const tickerMatch = cIdx === 0 ? cell.match(/^\$?([A-Z0-9]{2,6})$/) : null
                    const isLast = cIdx === cells.length - 1
                    return (
                      <td
                        key={cIdx}
                        className={`py-2 align-top ${
                          cIdx === 0
                            ? "pr-3 font-mono font-semibold text-mineral whitespace-nowrap"
                            : isLast
                              ? "pl-3 text-right font-mono tnum text-ink-2 whitespace-nowrap"
                              : "px-2.5 text-ink-2"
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
      )}
      {parsed.outro && <DigestProse text={parsed.outro} onSelectSymbol={onSelectSymbol} />}
    </div>
  )
}
