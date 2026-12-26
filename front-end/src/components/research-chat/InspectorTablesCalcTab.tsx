"use client"

import { useEffect, useRef } from "react"
import { AlertOctagon, BarChart3, Calculator, CheckCircle2, ChevronDown, GitBranch, Table2 } from "lucide-react"
import { Pill } from "@/components/ui"
import {
  cleanCalcDescription,
  formatCalcInputLabel,
  formatCalcInputValue,
  getCalcSourceBanner,
  normalizeCalculatorInputs,
  pivotFactSheetInputs,
  splitCalcSummaryItems,
  type CalculatorTrace,
  type HydratedTable,
  type ScenarioTrace,
  type ScreeningResultRow,
} from "@/lib/api/researchChat"
import type { InspectorFocus } from "./types"

function normalizeHeaders(headers: HydratedTable["headers"]): string[][] {
  if (!Array.isArray(headers) || headers.length === 0) return []
  if (Array.isArray(headers[0])) return headers as string[][]
  return [headers as string[]]
}

function normalizeRow(
  row: HydratedTable["rows"][number],
): Array<string | number | null> {
  if (Array.isArray(row)) return row
  if (row && typeof row === "object") {
    const label = row.label != null ? [row.label] : []
    const vals = Array.isArray(row.values)
      ? row.values
      : Array.isArray(row.cells)
        ? row.cells
        : []
    return [...label, ...vals]
  }
  return []
}

function formatCellValue(cell: string | number | null | undefined): string {
  if (cell === null || cell === undefined || cell === "") return "—"
  if (typeof cell === "number") {
    return Number.isFinite(cell) ? cell.toLocaleString("vi-VN") : "—"
  }
  return String(cell)
}

function tableMatchesFocus(table: HydratedTable, idx: number, focus: InspectorFocus | null): boolean {
  if (!focus || focus.tab !== "tables") return false
  if (focus.tableId && table.table_id === focus.tableId) return true
  if (focus.tableIndex != null && idx + 1 === focus.tableIndex) return true
  return false
}

function calcMatchesFocus(calc: CalculatorTrace, idx: number, focus: InspectorFocus | null): boolean {
  if (!focus || focus.tab !== "tables") return false
  if (focus.calcId && calc.calc_id?.toUpperCase() === focus.calcId.toUpperCase()) return true
  if (focus.calcIndex != null && idx + 1 === focus.calcIndex) return true
  return false
}

function scenMatchesFocus(scen: ScenarioTrace, idx: number, focus: InspectorFocus | null): boolean {
  if (!focus || focus.tab !== "tables") return false
  if (focus.scenId && scen.scen_id?.toUpperCase() === focus.scenId.toUpperCase()) return true
  if (focus.scenIndex != null && idx + 1 === focus.scenIndex) return true
  return false
}

function formatRatioPct(val: unknown): string {
  if (typeof val !== "number" || !Number.isFinite(val)) return "—"
  return `${(val * 100).toFixed(2)}%`
}

function formatRatioMult(val: unknown): string {
  if (typeof val !== "number" || !Number.isFinite(val)) return "—"
  return `${val.toFixed(2)}x`
}

export function InspectorTablesCalcTab({
  tables,
  calculators,
  scenarios = [],
  screeningResults = [],
  focus,
}: {
  tables: HydratedTable[]
  calculators: CalculatorTrace[]
  scenarios?: ScenarioTrace[]
  screeningResults?: ScreeningResultRow[]
  focus: InspectorFocus | null
}) {
  const tableRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const calcRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const scenRefs = useRef<Record<string, HTMLDivElement | null>>({})

  useEffect(() => {
    if (!focus || focus.tab !== "tables") return
    const sIdx = scenarios.findIndex((s, i) => scenMatchesFocus(s, i, focus))
    if (sIdx >= 0) {
      const k = scenarios[sIdx].scen_id || `scen-${sIdx}`
      scenRefs.current[k]?.scrollIntoView({ behavior: "smooth", block: "nearest" })
      return
    }
    const tblIdx = tables.findIndex((t, i) => tableMatchesFocus(t, i, focus))
    if (tblIdx >= 0) {
      const k = tables[tblIdx].table_id || `tbl-${tblIdx}`
      tableRefs.current[k]?.scrollIntoView({ behavior: "smooth", block: "nearest" })
      return
    }
    const cIdx = calculators.findIndex((c, i) => calcMatchesFocus(c, i, focus))
    if (cIdx >= 0) {
      const k = calculators[cIdx].calc_id || `calc-${cIdx}`
      calcRefs.current[k]?.scrollIntoView({ behavior: "smooth", block: "nearest" })
    }
  }, [focus, tables, calculators, scenarios])

  if (tables.length === 0 && calculators.length === 0 && scenarios.length === 0 && screeningResults.length === 0) {
    return (
      <div className="py-12 text-center text-[13px] text-muted">
        Chưa có bảng 2D hydrated, bảng sàng lọc định lượng, kịch bản độ nhạy hoặc phép tính Python Calculator nào trong câu trả lời này.
      </div>
    )
  }

  return (
    <div className="space-y-5">
      {/* Section 0: PIT Quantitative Screening Leaderboard */}
      {screeningResults.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-muted">
            <BarChart3 className="h-3.5 w-3.5 text-teal" aria-hidden="true" />
            <span>Bảng Sàng lọc Định lượng PIT ({screeningResults.length} mã)</span>
          </div>
          <div className="rounded-[9px] border border-line bg-surface overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-[12px]">
                <thead>
                  <tr className="border-b border-line bg-paper">
                    <th className="px-2.5 py-2 text-left font-semibold text-ink whitespace-nowrap">Mã</th>
                    <th className="px-2.5 py-2 text-left font-semibold text-ink whitespace-nowrap">FY</th>
                    <th className="px-2.5 py-2 text-right font-semibold text-ink whitespace-nowrap">P/E</th>
                    <th className="px-2.5 py-2 text-right font-semibold text-ink whitespace-nowrap">P/B</th>
                    <th className="px-2.5 py-2 text-right font-semibold text-ink whitespace-nowrap">ROE</th>
                    <th className="px-2.5 py-2 text-right font-semibold text-ink whitespace-nowrap">Biên gộp</th>
                    <th className="px-2.5 py-2 text-right font-semibold text-ink whitespace-nowrap">Nợ vay/VCSH</th>
                    <th className="px-2.5 py-2 text-right font-semibold text-ink whitespace-nowrap">Tổng nợ/VCSH</th>
                    <th className="px-2.5 py-2 text-left font-semibold text-ink whitespace-nowrap">Nguồn</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {screeningResults.map((row, idx) => (
                    <tr key={`${row.ticker}-${idx}`} className="hover:bg-soft/35">
                      <td className="px-2.5 py-1.5 font-mono font-semibold text-ink whitespace-nowrap">
                        {row.ticker}
                      </td>
                      <td className="px-2.5 py-1.5 font-mono text-secondary whitespace-nowrap">
                        {row.fiscal_year ? `FY${row.fiscal_year}` : "—"}
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono tnum text-secondary">
                        {formatRatioMult(row.pe)}
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono tnum text-secondary">
                        {formatRatioMult(row.pb)}
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono tnum text-ink font-medium">
                        {formatRatioPct(row.roe)}
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono tnum text-secondary">
                        {formatRatioPct(row.gross_margin)}
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono tnum text-secondary">
                        {formatRatioMult(row.debt_to_equity)}
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono tnum text-secondary">
                        {formatRatioMult(row.liabilities_to_equity)}
                      </td>
                      <td className="px-2.5 py-1.5 font-mono text-[10.5px] text-muted whitespace-nowrap">
                        {row.source_kind || "CORE_DB_PIT"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
      {/* Section 0.5: Scenario & Sensitivity Traces (Explicit Assumptions) */}
      {scenarios.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-muted">
            <GitBranch className="h-3.5 w-3.5 text-ceiling" aria-hidden="true" />
            <span>Kịch bản &amp; Độ nhạy — Giả định tường minh ({scenarios.length})</span>
          </div>

          {scenarios.map((scen, idx) => {
            const key = scen.scen_id || `scen-${idx}`
            const highlighted = scenMatchesFocus(scen, idx, focus)
            const inputs = normalizeCalculatorInputs(scen.inputs)
            const assumptions = Array.isArray(scen.assumptions) ? scen.assumptions : []
            const cleanTitle = cleanCalcDescription(scen.description, key)

            return (
              <div
                key={key}
                ref={(el) => {
                  scenRefs.current[key] = el
                }}
                className={`rounded-[9px] border p-3.5 space-y-2.5 overflow-hidden transition-all ${
                  highlighted
                    ? "border-ceiling bg-ceiling/8 ring-2 ring-ceiling/25"
                    : "border-ceiling/30 bg-surface"
                }`}
              >
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="flex items-start gap-2 min-w-0">
                    <span className="shrink-0 pt-0.5">
                      <Pill tone="ceiling">
                        <span className="font-mono">{scen.scen_id || `SCEN-${idx + 1}`}</span>
                      </Pill>
                    </span>
                    <span className="text-[13px] font-semibold text-ink leading-snug break-words min-w-0">
                      {cleanTitle}
                    </span>
                  </div>
                  {scen.formatted && (
                    <div className="shrink-0 font-mono text-[14px] font-bold text-ceiling tnum whitespace-nowrap">
                      {scen.formatted}
                    </div>
                  )}
                </div>

                {scen.formula && (
                  <div className="rounded-[6px] border border-line bg-paper px-2.5 py-1.5 font-mono text-[11.5px] text-ink overflow-x-auto whitespace-nowrap">
                    {scen.formula}
                  </div>
                )}

                {assumptions.length > 0 && (
                  <div className="rounded-[7px] border border-ceiling/25 bg-ceiling/5 overflow-hidden">
                    <div className="px-2.5 py-1.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-ceiling border-b border-ceiling/20">
                      Bảng giả định đầu vào
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-[11.5px]">
                        <thead>
                          <tr className="border-b border-ceiling/15 bg-paper/70">
                            <th className="px-2.5 py-1.5 text-left font-semibold text-ink whitespace-nowrap">Biến</th>
                            <th className="px-2.5 py-1.5 text-right font-semibold text-ink whitespace-nowrap">Giá trị</th>
                            <th className="px-2.5 py-1.5 text-left font-semibold text-ink">Cơ sở / Lý do</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-ceiling/15">
                          {assumptions.map((a, aIdx) => (
                            <tr key={`${key}-a-${aIdx}`}>
                              <td className="px-2.5 py-1.5 font-mono text-ink whitespace-nowrap">{a.name}</td>
                              <td className="px-2.5 py-1.5 text-right font-mono font-semibold text-ceiling tnum whitespace-nowrap">
                                {Number.isFinite(a.value) ? a.value.toLocaleString("vi-VN", { maximumFractionDigits: 4 }) : "—"}
                              </td>
                              <td className="px-2.5 py-1.5 text-secondary leading-snug">{a.rationale}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {inputs.length > 0 && (
                  <details className="group rounded-[7px] border border-line/80 bg-soft/35">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] font-medium text-secondary hover:text-ink">
                      <span>Tham số gốc của kịch bản ({inputs.length})</span>
                      <ChevronDown
                        className="h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-180"
                        aria-hidden="true"
                      />
                    </summary>
                    <div className="border-t border-line/70 p-2 flex flex-col gap-1">
                      {inputs.map((inp) => {
                        const fmt = formatCalcInputValue(inp.value, {
                          unit: inp.unit,
                          name: inp.name,
                        })
                        return (
                          <div
                            key={inp.name}
                            className="flex items-baseline justify-between gap-3 rounded-[5px] bg-paper/80 px-2 py-1 text-[11.5px] min-w-0 overflow-hidden"
                          >
                            <span title={inp.name} className="text-secondary truncate min-w-0">
                              {formatCalcInputLabel(inp.name)}
                            </span>
                            <span
                              title={fmt.fullTitle}
                              className="shrink-0 font-mono font-semibold text-ink tnum whitespace-nowrap"
                            >
                              {fmt.display}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  </details>
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Section 1: Verified Quantitative & Financial Calculation Traces */}
      {calculators.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-muted">
            <Calculator className="h-3.5 w-3.5 text-gold" aria-hidden="true" />
            <span>Số liệu & Phép tính đối chiếu ({calculators.length})</span>
          </div>

          {calculators.map((calc, idx) => {
            const key = calc.calc_id || `calc-${idx}`
            const highlighted = calcMatchesFocus(calc, idx, focus)
            const inputs = normalizeCalculatorInputs(calc.inputs)
            const pivoted = pivotFactSheetInputs(inputs, calc.formula)
            const sourceBanner = getCalcSourceBanner(calc.formula)
            const summaryItems = splitCalcSummaryItems(calc.formatted)
            const shortFormatted =
              calc.formatted && summaryItems.length === 0 ? calc.formatted.trim() : ""
            const cleanTitle = cleanCalcDescription(calc.description, calc.label)

            return (
              <div
                key={key}
                ref={(el) => {
                  calcRefs.current[key] = el
                }}
                className={`rounded-[9px] border p-3.5 space-y-2.5 overflow-hidden transition-all ${
                  highlighted
                    ? "border-gold bg-gold/8 ring-2 ring-gold/25"
                    : "border-line bg-surface"
                }`}
              >
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="flex items-start gap-2 min-w-0">
                    <span className="shrink-0 pt-0.5">
                      <Pill tone="gold">
                        <span className="font-mono">{calc.calc_id || `CALC-${idx + 1}`}</span>
                      </Pill>
                    </span>
                    <span className="text-[13px] font-semibold text-ink leading-snug break-words min-w-0">
                      {cleanTitle}
                    </span>
                  </div>
                  {shortFormatted && (
                    <div className="shrink-0 font-mono text-[14px] font-bold text-teal tnum whitespace-nowrap">
                      {shortFormatted}
                    </div>
                  )}
                </div>

                {sourceBanner.isInternalCode ? (
                  (sourceBanner.label || pivoted?.unitLabel) && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
                      {sourceBanner.label && <span>{sourceBanner.label}</span>}
                      {pivoted?.unitLabel && (
                        <span className="font-mono text-[10.5px] text-secondary">
                          {pivoted.unitLabel}
                        </span>
                      )}
                    </div>
                  )
                ) : (
                  calc.formula && (
                    <div className="rounded-[6px] border border-line bg-paper px-2.5 py-1.5 font-mono text-[11.5px] text-ink overflow-x-auto whitespace-nowrap">
                      {calc.formula}
                    </div>
                  )
                )}

                {pivoted ? (
                  <div
                    tabIndex={0}
                    role="region"
                    aria-label={cleanTitle}
                    className="max-h-[340px] overflow-auto rounded-[7px] border border-line bg-paper focus:outline-none focus:ring-1 focus:ring-mineral"
                  >
                    <table className="w-full border-separate border-spacing-0 text-[11.5px]">
                      <thead className="sticky top-0 z-20 bg-paper">
                        <tr>
                          <th
                            scope="col"
                            className="sticky left-0 z-30 border-b border-r border-line bg-paper px-2.5 py-2 text-left font-semibold text-ink whitespace-nowrap min-w-[132px]"
                          >
                            Chỉ tiêu
                          </th>
                          {pivoted.periods.map((period) => (
                            <th
                              key={period}
                              scope="col"
                              className="border-b border-line bg-paper px-2.5 py-2 text-right font-mono font-semibold text-ink whitespace-nowrap"
                            >
                              {period}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {pivoted.rows.map((row) => (
                          <tr key={row.metricKey} className="group hover:bg-soft/40">
                            <th
                              scope="row"
                              title={row.metricKey}
                              className="sticky left-0 z-10 border-b border-r border-line/70 bg-surface group-hover:bg-soft px-2.5 py-1.5 text-left font-medium text-secondary whitespace-nowrap max-w-[168px] truncate"
                            >
                              {row.label}
                            </th>
                            {pivoted.periods.map((period) => {
                              const cell = row.cells[period]
                              return (
                                <td
                                  key={period}
                                  title={cell?.fullTitle}
                                  className="border-b border-line/70 px-2.5 py-1.5 text-right font-mono tnum text-ink whitespace-nowrap"
                                >
                                  {cell ? cell.display : "—"}
                                </td>
                              )
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : summaryItems.length > 0 ? (
                  <div className="space-y-2">
                    <ul className="divide-y divide-line/60 rounded-[7px] border border-line bg-paper">
                      {summaryItems.map((line, lineIdx) => (
                        <li
                          key={`${key}-sum-${lineIdx}`}
                          className="px-2.5 py-1.5 text-[12px] leading-relaxed text-ink break-words"
                        >
                          {line}
                        </li>
                      ))}
                    </ul>
                    {inputs.length > 0 && (
                      <details className="group rounded-[7px] border border-line/80 bg-soft/35">
                        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-2.5 py-1.5 text-[11px] font-medium text-secondary hover:text-ink">
                          <span>Chi tiết tham số đối chiếu ({inputs.length})</span>
                          <ChevronDown
                            className="h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-180"
                            aria-hidden="true"
                          />
                        </summary>
                        <div className="border-t border-line/70 p-2 flex flex-col gap-1">
                          {inputs.map((inp) => {
                            const fmt = formatCalcInputValue(inp.value, {
                              unit: inp.unit,
                              name: inp.name,
                            })
                            return (
                              <div
                                key={inp.name}
                                className="flex items-baseline justify-between gap-3 rounded-[5px] bg-paper/80 px-2 py-1 text-[11.5px] min-w-0 overflow-hidden"
                              >
                                <span
                                  title={inp.name}
                                  className="text-secondary truncate min-w-0"
                                >
                                  {formatCalcInputLabel(inp.name)}
                                </span>
                                <span
                                  title={fmt.fullTitle}
                                  className="shrink-0 font-mono font-semibold text-ink tnum whitespace-nowrap"
                                >
                                  {fmt.display}
                                </span>
                              </div>
                            )
                          })}
                        </div>
                      </details>
                    )}
                  </div>
                ) : (
                  inputs.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      {inputs.map((inp) => {
                        const fmt = formatCalcInputValue(inp.value, {
                          unit: inp.unit,
                          name: inp.name,
                        })
                        return (
                          <div
                            key={inp.name}
                            className="rounded-[6px] border border-line bg-soft/60 px-2.5 py-1.5 text-[11.5px] min-w-0 overflow-hidden"
                          >
                            <div className="flex items-baseline justify-between gap-3 min-w-0">
                              <span
                                title={inp.name}
                                className="font-medium text-secondary truncate min-w-0"
                              >
                                {formatCalcInputLabel(inp.name)}
                              </span>
                              <span
                                title={fmt.fullTitle}
                                className="shrink-0 font-mono font-semibold text-ink tnum whitespace-nowrap"
                              >
                                {fmt.display}
                              </span>
                            </div>
                            {(inp.table_id || inp.row || inp.source) && (
                              <div className="mt-0.5 text-[10.5px] text-muted truncate">
                                {[inp.row, inp.source, inp.table_id ? `tbl:${inp.table_id.slice(0, 8)}` : null]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )
                )}
              </div>
            )
          })}
        </div>
      )}

      {/* Section 2: Hydrated 2D Tables */}
      {tables.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-muted">
            <Table2 className="h-3.5 w-3.5 text-mineral" aria-hidden="true" />
            <span>Bảng Báo cáo tài chính đối chiếu ({tables.length})</span>
          </div>

          {tables.map((tbl, idx) => {
            const key = tbl.table_id || `tbl-${idx}`
            const highlighted = tableMatchesFocus(tbl, idx, focus)
            const headerRows = normalizeHeaders(tbl.headers)
            const bodyRows = Array.isArray(tbl.rows) ? tbl.rows.map(normalizeRow) : []
            const status = String(tbl.verification_status ?? "VERIFIED").toUpperCase()
            const isUnverified = status === "TABLE_UNVERIFIED"
            const statusTone = isUnverified ? "loss" : status === "PARTIAL" ? "warning" : "gain"

            return (
              <div
                key={key}
                ref={(el) => {
                  tableRefs.current[key] = el
                }}
                className={`rounded-[9px] border overflow-hidden transition-all ${
                  highlighted
                    ? "border-mineral bg-surface ring-2 ring-mineral/20"
                    : "border-line bg-surface"
                }`}
              >
                <div className="border-b border-line bg-soft/65 px-3.5 py-2.5 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-[13px] font-semibold text-ink">
                      <span className="font-mono text-mineral mr-1.5">#{idx + 1}</span>
                      {tbl.title}
                    </div>
                    <Pill tone={statusTone}>
                      {isUnverified ? (
                        <AlertOctagon className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      )}
                      <span>{status}</span>
                    </Pill>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-secondary">
                    {tbl.sub_doc_slot && <span>Slot: {tbl.sub_doc_slot}</span>}
                    {tbl.page_from != null && (
                      <span>
                        Trang: {tbl.page_from}
                        {tbl.page_to && tbl.page_to !== tbl.page_from ? `–${tbl.page_to}` : ""}
                      </span>
                    )}
                    <span>
                      Đơn vị: {tbl.unit_raw || tbl.unit || "—"} ({tbl.currency || "VND"})
                    </span>
                    {tbl.unit_multiplier != null && (
                      <span>×{tbl.unit_multiplier.toLocaleString("en-US")}</span>
                    )}
                    {tbl.sanity_error_ratio != null && (
                      <span>
                        Sai số tổng dọc: {(tbl.sanity_error_ratio * 100).toFixed(3)}%
                      </span>
                    )}
                  </div>

                  {isUnverified && (
                    <div className="rounded-[6px] border border-loss/35 bg-loss/10 px-2.5 py-1.5 text-[11.5px] text-loss">
                      Cảnh báo Fail-Closed: Bảng không đạt cổng kiểm định số học (Arithmetic Sanity Gate). Python Calculator bị chặn không tự nội suy từ bảng này.
                    </div>
                  )}
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-[12px]">
                    {headerRows.length > 0 && (
                      <thead>
                        {headerRows.map((hRow, hIdx) => (
                          <tr key={`${key}-hr-${hIdx}`} className="border-b border-line bg-paper">
                            {hRow.map((col, cIdx) => (
                              <th
                                key={`${key}-hc-${hIdx}-${cIdx}`}
                                className={`px-3 py-2 font-semibold text-ink whitespace-nowrap ${
                                  cIdx === 0 ? "text-left" : "text-right"
                                }`}
                              >
                                {col}
                              </th>
                            ))}
                          </tr>
                        ))}
                      </thead>
                    )}
                    <tbody className="divide-y divide-line">
                      {bodyRows.map((cells, rIdx) => (
                        <tr key={`${key}-r-${rIdx}`} className="hover:bg-soft/35">
                          {cells.map((cell, cIdx) => (
                            <td
                              key={`${key}-c-${rIdx}-${cIdx}`}
                              className={`px-3 py-1.5 ${
                                cIdx === 0
                                  ? "text-left font-medium text-ink"
                                  : "text-right font-mono tnum text-secondary whitespace-nowrap"
                              }`}
                            >
                              {formatCellValue(cell)}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {tbl.footnotes_text && (
                  <div className="border-t border-line bg-paper/75 px-3.5 py-2 text-[11.5px] text-secondary leading-relaxed">
                    <span className="font-semibold text-ink">Ghi chú bảng: </span>
                    {tbl.footnotes_text}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
