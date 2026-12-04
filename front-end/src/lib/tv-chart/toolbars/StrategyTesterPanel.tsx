"use client"

import React, { useMemo, useState } from "react"
import type { TvIndicatorComputed } from "../types"

export interface StrategyTesterPanelProps {
  strategyIndicators: TvIndicatorComputed[]
  isDark?: boolean
  isOpen: boolean
  onToggleOpen: () => void
  onOpenSettings?: (instanceId: string) => void
  onRemoveStrategy?: (instanceId: string) => void
}

export const StrategyTesterPanel: React.FC<StrategyTesterPanelProps> = ({
  strategyIndicators,
  isOpen,
  onToggleOpen,
  onOpenSettings,
  onRemoveStrategy,
}) => {
  const [selectedIdx, setSelectedIdx] = useState(0)
  const [activeTab, setActiveTab] = useState<"overview" | "trades">("overview")

  const currentStrategy =
    strategyIndicators[Math.min(selectedIdx, Math.max(0, strategyIndicators.length - 1))]
  const report = currentStrategy?.strategyReport

  const svgPath = useMemo(() => {
    if (!report || !report.equityCurve.length) return ""
    const pts = report.equityCurve
      .map((v, idx) => (v != null ? { idx, v } : null))
      .filter((x): x is { idx: number; v: number } => x !== null)
    if (pts.length < 2) return ""
    const minV = Math.min(0, ...pts.map((p) => p.v))
    const maxV = Math.max(1, ...pts.map((p) => p.v))
    const span = Math.max(1e-3, maxV - minV)
    const w = 320
    const h = 54
    return pts
      .map((p, k) => {
        const x = (k / (pts.length - 1)) * w
        const y = h - ((p.v - minV) / span) * (h - 8) - 4
        return `${k === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`
      })
      .join(" ")
  }, [report])

  if (strategyIndicators.length === 0 || !report) return null

  const fmtPctVi = (n: number, digits = 2) =>
    `${n >= 0 ? "+" : ""}${n.toLocaleString("vi-VN", { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`

  return (
    <div
      data-name="strategy-tester-panel"
      className="shrink-0 border-t border-[var(--color-line-strong)] bg-[var(--color-surface)] text-[var(--color-ink)] select-none"
    >
      {/* Slim Header Bar */}
      <div className="h-8 px-3 flex items-center justify-between gap-2 border-b border-[var(--color-line)]/70">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onToggleOpen}
            className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--color-mineral)] hover:text-[var(--color-ink)] shrink-0"
          >
            <span>{isOpen ? "▾" : "▸"}</span>
            <span>Kiểm thử Chiến lược</span>
          </button>

          {strategyIndicators.length > 1 ? (
            <select
              value={Math.min(selectedIdx, strategyIndicators.length - 1)}
              onChange={(e) => setSelectedIdx(Number(e.target.value))}
              className="h-6 px-2 rounded-[5px] text-[11px] font-semibold border border-[var(--color-line)] bg-[var(--color-soft)] text-[var(--color-ink)] outline-none"
            >
              {strategyIndicators.map((st, idx) => (
                <option key={st.instance.instanceId} value={idx}>
                  {st.meta.name}
                </option>
              ))}
            </select>
          ) : (
            <span className="text-[11.5px] font-medium text-[var(--color-ink-2)] max-w-[260px] truncate">
              · {currentStrategy.meta.name}
            </span>
          )}

          <span
            className={`px-1.5 py-0.5 rounded font-mono tabular-nums text-[10.5px] font-semibold shrink-0 ${
              report.netProfitPct >= 0
                ? "bg-[var(--color-gain-soft)] text-[var(--color-gain)]"
                : "bg-[var(--color-loss-soft)] text-[var(--color-loss)]"
            }`}
          >
            {fmtPctVi(report.netProfitPct)}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isOpen && (
            <div className="flex items-center gap-1 mr-1">
              <button
                type="button"
                onClick={() => setActiveTab("overview")}
                className={`h-6 px-2.5 rounded-[5px] text-[10.5px] font-semibold transition-colors ${
                  activeTab === "overview"
                    ? "bg-[var(--color-ink)] text-[var(--color-paper)]"
                    : "text-[var(--color-muted)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)]"
                }`}
              >
                Hiệu suất
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("trades")}
                className={`h-6 px-2.5 rounded-[5px] text-[10.5px] font-semibold transition-colors ${
                  activeTab === "trades"
                    ? "bg-[var(--color-ink)] text-[var(--color-paper)]"
                    : "text-[var(--color-muted)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)]"
                }`}
              >
                Giao dịch ({report.totalTrades})
              </button>
            </div>
          )}

          {onOpenSettings && currentStrategy && (
            <button
              type="button"
              onClick={() => onOpenSettings(currentStrategy.instance.instanceId)}
              title="Tham số chiến lược"
              className="h-6 px-2 rounded-[5px] text-[10.5px] font-medium text-[var(--color-ink-2)] hover:bg-[var(--color-soft)]"
            >
              ⚙ Tham số
            </button>
          )}
          {onRemoveStrategy && currentStrategy && (
            <button
              type="button"
              onClick={() => onRemoveStrategy(currentStrategy.instance.instanceId)}
              title="Gỡ chiến lược khỏi biểu đồ"
              className="h-6 px-2 rounded-[5px] text-[10.5px] font-semibold text-[var(--color-loss)] hover:bg-[var(--color-loss-soft)]"
            >
              ✕ Gỡ
            </button>
          )}
          <button
            type="button"
            onClick={onToggleOpen}
            className="h-6 px-1.5 rounded-[5px] text-[10.5px] text-[var(--color-muted)] hover:text-[var(--color-ink)]"
          >
            {isOpen ? "Thu gọn" : "Mở rộng"}
          </button>
        </div>
      </div>

      {/* Collapsible Body */}
      {isOpen && (
        <div className="px-3.5 py-2.5">
          {activeTab === "overview" ? (
            <div className="flex flex-wrap lg:flex-nowrap items-center justify-between gap-4">
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-3 flex-1 min-w-0 font-mono tabular-nums">
                <div>
                  <div className="font-sans text-[10px] uppercase tracking-wider text-[var(--color-muted)]">Lợi nhuận ròng</div>
                  <div
                    className={`text-[13px] font-bold mt-0.5 ${
                      report.netProfitPct >= 0 ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                    }`}
                  >
                    {fmtPctVi(report.netProfitPct)}
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[10px] uppercase tracking-wider text-[var(--color-muted)]">Tổng lệnh</div>
                  <div className="text-[13px] font-bold mt-0.5">
                    {report.totalTrades}
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[10px] uppercase tracking-wider text-[var(--color-muted)]">Tỷ lệ thắng</div>
                  <div className="text-[13px] font-bold mt-0.5 text-[var(--color-mineral)]">
                    {report.winRatePct.toLocaleString("vi-VN", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[10px] uppercase tracking-wider text-[var(--color-muted)]">Profit Factor</div>
                  <div className="text-[13px] font-bold mt-0.5">
                    {report.profitFactor.toLocaleString("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[10px] uppercase tracking-wider text-[var(--color-muted)]">Sụt giảm tối đa</div>
                  <div className="text-[13px] font-bold mt-0.5 text-[var(--color-loss)]">
                    −{Math.abs(report.maxDrawdownPct).toLocaleString("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%
                  </div>
                </div>
                <div>
                  <div className="font-sans text-[10px] uppercase tracking-wider text-[var(--color-muted)]">Sharpe</div>
                  <div className="text-[13px] font-bold mt-0.5">
                    {report.sharpeRatio.toLocaleString("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </div>
                </div>
              </div>

              {/* Mini Equity Curve SVG */}
              <div className="w-full lg:w-[290px] h-[52px] rounded-[6px] border border-[var(--color-line)] bg-[var(--color-paper)]/65 px-2 py-1 shrink-0 flex items-center justify-center">
                {svgPath ? (
                  <svg viewBox="0 0 320 54" className="w-full h-full overflow-visible">
                    <path
                      d={svgPath}
                      fill="none"
                      stroke={report.netProfitPct >= 0 ? "#247350" : "#AD4846"}
                      strokeWidth="1.8"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                ) : (
                  <span className="text-[10.5px] text-[var(--color-muted)]">Chưa đủ giao dịch vẽ đường vốn</span>
                )}
              </div>
            </div>
          ) : (
            <div className="max-h-[124px] overflow-y-auto">
              <table className="w-full text-left text-[11px] font-mono tabular-nums">
                <thead className="sticky top-0 bg-[var(--color-surface)] border-b border-[var(--color-line)] text-[10px] uppercase text-[var(--color-muted)]">
                  <tr>
                    <th className="py-1 pr-2">#</th>
                    <th className="py-1 px-2">Tín hiệu</th>
                    <th className="py-1 px-2">Ngày vào</th>
                    <th className="py-1 px-2 text-right">Giá vào</th>
                    <th className="py-1 px-2">Ngày đóng</th>
                    <th className="py-1 px-2 text-right">Giá đóng</th>
                    <th className="py-1 px-2 text-right">Lãi/Lỗ</th>
                    <th className="py-1 pl-2 text-right">Lũy kế</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-line)]/60">
                  {report.trades
                    .slice()
                    .reverse()
                    .map((tr) => (
                      <tr key={tr.tradeNo} className="hover:bg-[var(--color-soft)]/60">
                        <td className="py-1 pr-2 text-[var(--color-muted)]">#{tr.tradeNo}</td>
                        <td className="py-1 px-2 font-semibold text-[var(--color-mineral)]">{tr.signalName}</td>
                        <td className="py-1 px-2 text-[var(--color-ink-2)]">{tr.entryDate.slice(0, 10)}</td>
                        <td className="py-1 px-2 text-right">
                          {Math.round(tr.entryPrice).toLocaleString("vi-VN")}
                        </td>
                        <td className="py-1 px-2 text-[var(--color-ink-2)]">{tr.exitDate.slice(0, 10)}</td>
                        <td className="py-1 px-2 text-right">
                          {Math.round(tr.exitPrice).toLocaleString("vi-VN")}
                        </td>
                        <td
                          className={`py-1 px-2 text-right font-bold ${
                            tr.pnlPct >= 0 ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                          }`}
                        >
                          {fmtPctVi(tr.pnlPct)}
                        </td>
                        <td
                          className={`py-1 pl-2 text-right font-semibold ${
                            tr.cumPnlPct >= 0 ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                          }`}
                        >
                          {fmtPctVi(tr.cumPnlPct)}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
