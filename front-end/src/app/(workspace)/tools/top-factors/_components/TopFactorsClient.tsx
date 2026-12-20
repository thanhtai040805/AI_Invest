"use client"

import { useMemo, useState } from "react"
import NextLink from "next/link"
import { ArrowUpRight } from "lucide-react"
import { formatSectorName } from "@/lib/sector-weights"
import {
  fmtExactVnd,
  fmtSignedPct,
  fmtViNumber,
  fmtVndPrice,
  type ScreenerUniverseItem,
} from "@/lib/seo/stock-seo-pure"
import {
  scanValuationOpportunities,
  type OpportunityPlaybook,
  type ValuationOpportunityItem,
} from "@/lib/tools/valuation-engine"

const PLAYBOOKS: Array<{
  id: OpportunityPlaybook
  label: string
  formula: string
  description: string
}> = [
  {
    id: "sector_discount",
    label: "Chiết khấu theo Ngành",
    formula: "FV = ½(EPS × P/E_ngành + BVPS × P/B_ngành)",
    description:
      "So sánh định giá từng mã với trung vị chính nhóm ngành đó (chỉ giữ doanh nghiệp ROE đạt chuẩn ngành).",
  },
  {
    id: "magic_formula",
    label: "Magic Formula VN",
    formula: "Điểm = Hạng(E/P = 1÷P/E) + Hạng(ROE)",
    description:
      "Xếp hạng tổng hợp theo trường phái Joel Greenblatt (phi tài chính): đồng thời sinh lời ROE cao và định giá P/E rẻ nhất.",
  },
  {
    id: "bank_justified_pb",
    label: "Ngân hàng Justified P/B",
    formula: "Justified P/B = (ROE − 5%) ÷ (13% − 5%)",
    description:
      "Chuyên biệt cho nhóm Ngân hàng HOSE: đối chiếu P/B thị trường với P/B hợp lý quy đổi từ ROE và chi phí vốn r = 13%.",
  },
  {
    id: "graham_mos",
    label: "Biên an toàn Graham",
    formula: "Giá Graham = √(22,5 × EPS × BVPS)",
    description:
      "Lọc doanh nghiệp phi tài chính có thị giá thấp hơn giá trị nội tại Benjamin Graham tối thiểu 10%.",
  },
]

function median(values: number[]): number | null {
  if (values.length === 0) return null
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2
}

export function TopFactorsClient({ stocks }: { stocks: ScreenerUniverseItem[] }) {
  const [playbook, setPlaybook] = useState<OpportunityPlaybook>("sector_discount")
  const [bankR, setBankR] = useState<number>(13)
  const [bankG, setBankG] = useState<number>(5)

  const scan = useMemo(
    () =>
      scanValuationOpportunities(stocks, {
        bankCostOfEquityPct: bankR,
        bankTerminalGrowthPct: bankG,
      }),
    [stocks, bankR, bankG],
  )

  const rows: ValuationOpportunityItem[] = useMemo(() => {
    if (playbook === "sector_discount") return scan.sectorDiscount
    if (playbook === "magic_formula") return scan.magicFormula
    if (playbook === "bank_justified_pb") return scan.bankJustifiedPb
    return scan.grahamMos
  }, [playbook, scan])

  const activeSpec = PLAYBOOKS.find((p) => p.id === playbook) ?? PLAYBOOKS[0]!

  const summaryStats = useMemo(() => {
    const top = rows.slice(0, 15)
    const medUpside = median(top.map((r) => r.upsidePct))
    const medMos = median(top.map((r) => r.marginOfSafetyPct))
    const peDiscs = top
      .map((r) => r.peDiscountVsSectorPct)
      .filter((v): v is number => v != null && Number.isFinite(v))
    const avgPeDisc =
      peDiscs.length > 0 ? peDiscs.reduce((a, b) => a + b, 0) / peDiscs.length : null
    const avgJustPb =
      playbook === "bank_justified_pb"
        ? median(
            top
              .map((r) => r.justifiedPb)
              .filter((v): v is number => v != null && Number.isFinite(v)),
          )
        : null
    return { count: rows.length, medUpside, medMos, avgPeDisc, avgJustPb }
  }, [rows, playbook])

  return (
    <div className="flex flex-col divide-y divide-line">
      {/* Row 1: Institutional Playbook Switcher + Role Clarity Link to /discovery */}
      <div className="px-5 py-3 bg-paper/35 flex flex-wrap items-center justify-between gap-3">
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="tablist"
          aria-label="Mô hình quét cơ hội định giá"
        >
          {PLAYBOOKS.map((item) => {
            const active = item.id === playbook
            const count =
              item.id === "sector_discount"
                ? scan.sectorDiscount.length
                : item.id === "magic_formula"
                  ? scan.magicFormula.length
                  : item.id === "bank_justified_pb"
                    ? scan.bankJustifiedPb.length
                    : scan.grahamMos.length
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setPlaybook(item.id)}
                className={`h-8 rounded-[6px] border px-3 text-[12px] font-medium transition-colors inline-flex items-center gap-1.5 ${
                  active
                    ? "border-ink bg-raised text-ink font-semibold"
                    : "border-line bg-surface text-secondary hover:border-line-strong hover:text-ink"
                }`}
              >
                <span>{item.label}</span>
                <span className="font-mono text-[10.5px] text-muted tnum">{count}</span>
              </button>
            )
          })}
        </div>

        <NextLink
          href="/discovery"
          className="inline-flex items-center gap-1 text-[12px] text-secondary hover:text-ink transition-colors whitespace-nowrap"
        >
          <span>Lọc thủ công theo RSI · Khối lượng?</span>
          <span className="font-medium text-mineral">Mở Bộ lọc HOSE</span>
          <ArrowUpRight className="h-3.5 w-3.5 text-mineral" aria-hidden="true" />
        </NextLink>
      </div>

      {/* Row 2: 4-KPI Quantitative Model Strip */}
      <dl className="grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-line bg-surface">
        <div className="px-5 py-3 min-w-0">
          <dt className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
            Công thức mô hình
          </dt>
          <dd
            className="mt-0.5 font-mono text-[12px] font-semibold text-ink truncate"
            title={
              playbook === "bank_justified_pb"
                ? `Justified P/B = (ROE − ${bankG}%) ÷ (${bankR}% − ${bankG}%)`
                : activeSpec.formula
            }
          >
            {playbook === "bank_justified_pb"
              ? `Justified P/B = (ROE − ${bankG}%) ÷ (${bankR}% − ${bankG}%)`
              : activeSpec.formula}
          </dd>
        </div>
        <div className="px-5 py-3 min-w-0">
          <dt className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
            Cơ hội đạt chuẩn
          </dt>
          <dd className="mt-0.5 font-mono text-[14px] font-bold text-ink tnum">
            {summaryStats.count} mã HOSE
          </dd>
        </div>
        <div className="px-5 py-3 min-w-0">
          <dt className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
            Dư địa trung vị (Top 15)
          </dt>
          <dd
            className={`mt-0.5 font-mono text-[14px] font-bold tnum ${
              (summaryStats.medUpside ?? 0) >= 0 ? "text-gain" : "text-loss"
            }`}
          >
            {fmtSignedPct(summaryStats.medUpside, 1)}
          </dd>
        </div>
        <div className="px-5 py-3 min-w-0">
          <dt className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
            {playbook === "bank_justified_pb"
              ? "Justified P/B trung vị"
              : playbook === "graham_mos"
                ? "Biên an toàn trung vị"
                : "Chiết khấu P/E TB vs Ngành"}
          </dt>
          <dd className="mt-0.5 font-mono text-[14px] font-bold text-teal tnum">
            {playbook === "bank_justified_pb"
              ? summaryStats.avgJustPb != null
                ? `${fmtViNumber(summaryStats.avgJustPb, 2)}x`
                : "—"
              : playbook === "graham_mos"
                ? summaryStats.medMos != null
                  ? `+${fmtViNumber(summaryStats.medMos, 1)}%`
                  : "—"
                : fmtSignedPct(summaryStats.avgPeDisc, 1)}
          </dd>
        </div>
      </dl>

      {/* Row 3: Concise model methodology strip (+ live Bank r/g parameters when Bank playbook active) */}
      <div className="px-5 py-2.5 bg-paper/20 flex flex-wrap items-center justify-between gap-3 text-[12px] text-secondary">
        <span>
          {playbook === "bank_justified_pb"
            ? `Chuyên biệt cho nhóm Ngân hàng HOSE: đối chiếu P/B thị trường với P/B hợp lý quy đổi từ ROE theo giả định r = ${bankR}% và g = ${bankG}%.`
            : activeSpec.description}
        </span>

        {playbook === "bank_justified_pb" ? (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <label className="inline-flex items-center gap-1.5 rounded-[5px] border border-line bg-surface px-2 h-7 text-[11.5px] text-secondary">
              <span>Chi phí vốn r</span>
              <select
                aria-label="Chi phí vốn yêu cầu r cho mô hình ngân hàng"
                value={bankR}
                onChange={(e) => setBankR(Number(e.target.value))}
                className="bg-transparent font-mono font-semibold text-ink outline-none cursor-pointer"
              >
                {[11, 12, 13, 14, 15].map((v) => (
                  <option key={v} value={v} className="bg-surface text-ink">
                    {v}%
                  </option>
                ))}
              </select>
            </label>
            <label className="inline-flex items-center gap-1.5 rounded-[5px] border border-line bg-surface px-2 h-7 text-[11.5px] text-secondary">
              <span>Tăng trưởng g</span>
              <select
                aria-label="Tăng trưởng dài hạn g cho mô hình ngân hàng"
                value={bankG}
                onChange={(e) => setBankG(Number(e.target.value))}
                className="bg-transparent font-mono font-semibold text-ink outline-none cursor-pointer"
              >
                {[3, 4, 5, 6, 7].map((v) => (
                  <option key={v} value={v} className="bg-surface text-ink">
                    {v}%
                  </option>
                ))}
              </select>
            </label>
          </div>
        ) : (
          <span className="font-mono text-[11px] text-muted shrink-0">
            Bấm &ldquo;Chỉnh giả định&rdquo; ở bất kỳ mã nào để mở Ma trận Độ nhạy 5×5
          </span>
        )}
      </div>

      {/* Row 4: Full-Width Valuation Opportunity Table */}
      <div className="overflow-x-auto bg-surface">
        <table className="w-full text-left border-collapse text-[13px]">
          <caption className="sr-only">{activeSpec.label}</caption>
          <thead>
            <tr className="border-b border-line bg-paper/45 text-[10.5px] font-semibold uppercase tracking-wider text-muted">
              <th scope="col" className="py-2.5 pl-5 pr-2 w-10">#</th>
              <th scope="col" className="py-2.5 px-3">Mã CP</th>
              <th scope="col" className="py-2.5 px-3">Doanh nghiệp</th>
              {playbook !== "bank_justified_pb" && (
                <th scope="col" className="py-2.5 px-3 hidden xl:table-cell">Ngành</th>
              )}
              <th scope="col" className="py-2.5 px-3 text-right">Giá HT</th>
              <th scope="col" className="py-2.5 px-3 text-right">
                {playbook === "graham_mos" ? "Giá Graham" : "Giá hợp lý"}
              </th>
              <th scope="col" className="py-2.5 px-3 text-right">
                {playbook === "graham_mos" ? "Biên an toàn" : "Dư địa"}
              </th>
              {playbook === "sector_discount" && (
                <>
                  <th scope="col" className="py-2.5 px-3 text-right">P/E (vs Ngành)</th>
                  <th scope="col" className="py-2.5 px-3 text-right">P/B (vs Ngành)</th>
                  <th scope="col" className="py-2.5 px-3 text-right">ROE</th>
                </>
              )}
              {playbook === "magic_formula" && (
                <>
                  <th scope="col" className="py-2.5 px-3 text-right">P/E (Hạng E/P)</th>
                  <th scope="col" className="py-2.5 px-3 text-right">ROE (Hạng)</th>
                  <th scope="col" className="py-2.5 px-3 text-right">Điểm MF</th>
                </>
              )}
              {playbook === "bank_justified_pb" && (
                <>
                  <th scope="col" className="py-2.5 px-3 text-right">P/B TT</th>
                  <th scope="col" className="py-2.5 px-3 text-right">Justified P/B</th>
                  <th scope="col" className="py-2.5 px-3 text-right">ROE</th>
                  <th scope="col" className="py-2.5 px-3 text-right">P/E</th>
                </>
              )}
              {playbook === "graham_mos" && (
                <>
                  <th scope="col" className="py-2.5 px-3 text-right">P/E</th>
                  <th scope="col" className="py-2.5 px-3 text-right">P/B</th>
                  <th scope="col" className="py-2.5 px-3 text-right">ROE</th>
                </>
              )}
              <th scope="col" className="py-2.5 pl-3 pr-5 text-right">Phân tích</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/65">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={11} className="py-10 text-center text-[13px] text-secondary">
                  Chưa có cổ phiếu đạt ngưỡng lọc cho mô hình này trong phiên hiện tại.
                </td>
              </tr>
            ) : (
              rows.map((row, idx) => {
                const primaryMetric =
                  playbook === "graham_mos" ? row.marginOfSafetyPct : row.upsidePct
                const metricTone =
                  primaryMetric >= 15
                    ? "text-gain"
                    : primaryMetric > 0
                      ? "text-teal"
                      : "text-loss"
                const barWidth = Math.max(0, Math.min(100, Math.round(primaryMetric)))

                return (
                  <tr key={row.symbol} className="hover:bg-soft/40 transition-colors">
                    <td className="py-2.5 pl-5 pr-2 font-mono text-[11.5px] text-muted tnum">
                      {idx + 1}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-semibold whitespace-nowrap">
                      <NextLink
                        href={`/stock/${encodeURIComponent(row.symbol)}`}
                        className="text-mineral hover:underline"
                      >
                        {row.symbol}
                      </NextLink>
                    </td>
                    <td className="py-2.5 px-3 text-ink-2 max-w-[230px] truncate">
                      <NextLink
                        href={`/stock/${encodeURIComponent(row.symbol)}`}
                        className="hover:text-ink transition-colors"
                      >
                        {row.name}
                      </NextLink>
                    </td>
                    {playbook !== "bank_justified_pb" && (
                      <td className="py-2.5 px-3 text-[12px] text-secondary hidden xl:table-cell whitespace-nowrap">
                        {row.sector ? formatSectorName(row.sector) : "—"}
                      </td>
                    )}
                    <td className="py-2.5 px-3 text-right font-mono text-ink tnum whitespace-nowrap">
                      {fmtVndPrice(row.price)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-ink tnum whitespace-nowrap">
                      {fmtExactVnd(row.fairValueVnd)}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-2">
                        <div className="hidden sm:block w-12 h-1.5 rounded-full bg-soft overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              primaryMetric >= 0 ? "bg-gain" : "bg-loss"
                            }`}
                            style={{ width: `${barWidth}%` }}
                          />
                        </div>
                        <span className={`font-mono font-semibold tnum ${metricTone}`}>
                          {playbook === "graham_mos"
                            ? `+${fmtViNumber(primaryMetric, 1)}%`
                            : fmtSignedPct(primaryMetric, 1)}
                        </span>
                      </div>
                    </td>

                    {playbook === "sector_discount" && (
                      <>
                        <td className="py-2.5 px-3 text-right font-mono tnum whitespace-nowrap">
                          <span className="text-ink">{fmtViNumber(row.pe, 1)}x</span>{" "}
                          <span className="text-[11px] text-gain">
                            ({fmtSignedPct(row.peDiscountVsSectorPct, 0)})
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tnum whitespace-nowrap">
                          <span className="text-ink">{fmtViNumber(row.pb, 2)}x</span>{" "}
                          <span
                            className={`text-[11px] ${
                              (row.pbDiscountVsSectorPct ?? 0) <= 0 ? "text-gain" : "text-muted"
                            }`}
                          >
                            ({fmtSignedPct(row.pbDiscountVsSectorPct, 0)})
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-teal tnum whitespace-nowrap">
                          {row.roe != null ? `${fmtViNumber(row.roe, 1)}%` : "—"}
                        </td>
                      </>
                    )}

                    {playbook === "magic_formula" && (
                      <>
                        <td className="py-2.5 px-3 text-right font-mono tnum whitespace-nowrap">
                          <span className="text-ink">{fmtViNumber(row.pe, 1)}x</span>{" "}
                          <span className="text-[11px] text-muted">#{row.eyRank}</span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tnum whitespace-nowrap">
                          <span className="font-semibold text-teal">{fmtViNumber(row.roe, 1)}%</span>{" "}
                          <span className="text-[11px] text-muted">#{row.roeRank}</span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-ink tnum whitespace-nowrap">
                          {row.magicCombinedRank ?? "—"}
                        </td>
                      </>
                    )}

                    {playbook === "bank_justified_pb" && (
                      <>
                        <td className="py-2.5 px-3 text-right font-mono text-ink tnum whitespace-nowrap">
                          {row.pb != null ? `${fmtViNumber(row.pb, 2)}x` : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-mineral tnum whitespace-nowrap">
                          {row.justifiedPb != null ? `${fmtViNumber(row.justifiedPb, 2)}x` : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-teal tnum whitespace-nowrap">
                          {row.roe != null ? `${fmtViNumber(row.roe, 1)}%` : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-secondary tnum whitespace-nowrap">
                          {row.pe != null ? `${fmtViNumber(row.pe, 1)}x` : "—"}
                        </td>
                      </>
                    )}

                    {playbook === "graham_mos" && (
                      <>
                        <td className="py-2.5 px-3 text-right font-mono text-ink tnum whitespace-nowrap">
                          {row.pe != null ? `${fmtViNumber(row.pe, 1)}x` : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-ink tnum whitespace-nowrap">
                          {row.pb != null ? `${fmtViNumber(row.pb, 2)}x` : "—"}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-teal tnum whitespace-nowrap">
                          {row.roe != null ? `${fmtViNumber(row.roe, 1)}%` : "—"}
                        </td>
                      </>
                    )}

                    <td className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap">
                      <NextLink
                        href={`/tools/valuation?symbol=${encodeURIComponent(row.symbol)}`}
                        className="inline-flex items-center gap-0.5 text-[12px] font-medium text-mineral hover:underline"
                      >
                        <span>Chỉnh giả định</span>
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </NextLink>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
