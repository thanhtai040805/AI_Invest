"use client"

import React, { useState } from "react"
import { TvIcon } from "../icons/tv-icons"
import { roundToHoseTick } from "../adapters/candle-scale"
import { fmtCompactAxisValue, fmtPriceVnd, type PaneLayoutBox } from "../engine/canvas-renderer"
import type {
  TvCandle,
  TvChartSettings,
  TvComparisonSeries,
  TvIndicatorComputed,
  TvTimeframe,
  TvTradingOverlay,
} from "../types"

export interface PaneLegendProps {
  symbol: string
  stockName?: string
  exchange?: string
  timeframe: TvTimeframe
  activeCandle: TvCandle | null
  prevCandle: TvCandle | null
  settings: TvChartSettings
  trading?: TvTradingOverlay
  overlayIndicators: TvIndicatorComputed[]
  subPanes: PaneLayoutBox[]
  comparisons: TvComparisonSeries[]
  hoveredBarIndex: number
  precision?: number
  compact?: boolean
  hideSymbolHeader?: boolean
  hideQuickTrade?: boolean
  defaultCollapseStudies?: boolean
  minimalLegend?: boolean
  isHovering?: boolean
  onToggleIndicatorVisible: (instanceId: string) => void
  onRemoveIndicator: (instanceId: string) => void
  onToggleIndicatorCollapsed: (instanceId: string) => void
  onToggleIndicatorMaximized: (instanceId: string) => void
  onOpenIndicatorSettings: (instanceId: string) => void
  onOpenIndicatorsModal: () => void
  onRemoveComparison: (symbol: string) => void
  onZoomIn: () => void
  onZoomOut: () => void
  onPanLeft: () => void
  onPanRight: () => void
  onResetView: () => void
}

const fmtViPct = (n: number) =>
  `${n >= 0 ? "+" : ""}${n.toLocaleString("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`

const fmtViCompactValue = (val: number): string => {
  if (!Number.isFinite(val)) return "—"
  const abs = Math.abs(val)
  if (abs >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(2).replace(".", ",")} tỷ`
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(1).replace(".", ",")} tr`
  if (abs >= 10_000) return Math.round(val).toLocaleString("vi-VN")
  return fmtCompactAxisValue(val)
}

const formatSubPaneTitleVi = (title: string): string =>
  title.replace(/^Vol\b/i, "KL")

const formatPlotLabelVi = (label: string): string =>
  label === "Vol" ? "KL" : label

export const PaneLegend: React.FC<PaneLegendProps> = ({
  symbol,
  stockName,
  exchange = "HOSE",
  timeframe,
  activeCandle,
  prevCandle,
  settings,
  trading,
  overlayIndicators,
  subPanes,
  comparisons,
  hoveredBarIndex,
  precision = 0,
  compact = false,
  hideSymbolHeader = false,
  hideQuickTrade = false,
  defaultCollapseStudies = false,
  minimalLegend = false,
  isHovering = false,
  onToggleIndicatorVisible,
  onRemoveIndicator,
  onToggleIndicatorCollapsed,
  onToggleIndicatorMaximized,
  onOpenIndicatorSettings,
  onOpenIndicatorsModal,
  onRemoveComparison,
  onZoomIn,
  onZoomOut,
  onPanLeft,
  onPanRight,
  onResetView,
}) => {
  const [legendCollapsed, setLegendCollapsed] = useState(false)
  const [studiesCollapsed, setStudiesCollapsed] = useState(defaultCollapseStudies)

  const refBase = prevCandle?.close ?? trading?.refPrice ?? activeCandle?.open ?? 0
  const closeVal = activeCandle?.close ?? trading?.currentPrice ?? 0
  const changeAbs = refBase > 0 ? closeVal - refBase : 0
  const changePct = refBase > 0 ? (changeAbs / refBase) * 100 : 0

  const getPriceColorClass = (price: number) => {
    if (trading?.ceilingPrice && Math.abs(price - trading.ceilingPrice) < 1) {
      return "text-[var(--color-ceiling)]"
    }
    if (trading?.floorPrice && Math.abs(price - trading.floorPrice) < 1) {
      return "text-[var(--color-floor)]"
    }
    if (changeAbs > 0) return "text-[var(--color-gain)]"
    if (changeAbs < 0) return "text-[var(--color-loss)]"
    return "text-[var(--color-ref)]"
  }

  const priceColorClass = getPriceColorClass(closeVal)

  const formatVolume = (vol: number) => {
    if (!Number.isFinite(vol) || vol <= 0) return "—"
    if (vol >= 1_000_000) return `${(vol / 1_000_000).toFixed(2).replace(".", ",")} tr`
    if (vol >= 1_000) return `${(vol / 1_000).toFixed(1).replace(".", ",")} K`
    return `${Math.round(vol).toLocaleString("vi-VN")}`
  }

  // Strictly real exchange orderbook depth (never fabricate ±50 VND off-hours prices)
  const bidPrice =
    trading?.bestBidPrice && trading.bestBidPrice > 0
      ? roundToHoseTick(trading.bestBidPrice, precision > 0)
      : 0
  const askPrice =
    trading?.bestAskPrice && trading.bestAskPrice > 0
      ? roundToHoseTick(trading.bestAskPrice, precision > 0)
      : 0
  const hasRealBidAsk = bidPrice > 0 || askPrice > 0
  const spread = askPrice > 0 && bidPrice > 0 && askPrice >= bidPrice ? askPrice - bidPrice : 0

  if (compact) {
    if (!isHovering || !activeCandle) return null
    return (
      <div
        data-name="legend-compact-hover"
        className="absolute top-1 left-2 z-10 inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded bg-[var(--color-surface)]/92 text-[var(--color-ink)] text-[10px] font-mono tabular-nums whitespace-nowrap pointer-events-none select-none max-w-[calc(100%-86px)] overflow-hidden shadow-2xs"
      >
        <span>
          <span className="opacity-55 mr-0.5">O</span>
          <span className={priceColorClass}>{fmtPriceVnd(activeCandle.open, precision)}</span>
        </span>
        <span>
          <span className="opacity-55 mr-0.5">H</span>
          <span className={priceColorClass}>{fmtPriceVnd(activeCandle.high, precision)}</span>
        </span>
        <span>
          <span className="opacity-55 mr-0.5">L</span>
          <span className={priceColorClass}>{fmtPriceVnd(activeCandle.low, precision)}</span>
        </span>
        <span>
          <span className="opacity-55 mr-0.5">C</span>
          <span className={`font-semibold ${priceColorClass}`}>
            {fmtPriceVnd(activeCandle.close, precision)}
          </span>
        </span>
        <span className={`font-semibold ${priceColorClass}`}>({fmtViPct(changePct)})</span>
      </div>
    )
  }

  return (
    <>
      {/* Main Pane Legend Overlay (Top-Left) */}
      <div
        id="legend"
        data-name="legend"
        className="absolute top-2 left-2.5 z-10 flex flex-col gap-1 max-w-[calc(100%-92px)] pointer-events-none select-none"
      >
        {/* Row 1: OHLCV (+ Symbol/TF only when not already shown in Workspace Header) */}
        <div
          data-name="legend-source-item"
          className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 px-2 py-0.5 rounded-[5px] pointer-events-auto w-fit transition-colors bg-[var(--color-surface)]/88 text-[var(--color-ink)] hover:bg-[var(--color-surface)]/98 backdrop-blur-[2px] border border-transparent hover:border-[var(--color-line)]"
        >
          <button
            type="button"
            onClick={() => setLegendCollapsed((v) => !v)}
            title={legendCollapsed ? "Mở rộng chú giải" : "Thu gọn chú giải"}
            className="w-4 h-4 flex items-center justify-center rounded hover:bg-[var(--color-soft)] text-[var(--color-muted)] hover:text-[var(--color-ink)]"
          >
            <TvIcon
              name="legend-sources-wrapper"
              size={13}
              className={`transition-transform ${legendCollapsed ? "-rotate-90" : ""}`}
            />
          </button>

          {!hideSymbolHeader ? (
            <div data-name="legend-series-item" className="flex items-center gap-1.5">
              <span className="font-bold text-[12.5px] tracking-tight">{symbol}</span>
              {stockName && !stockName.startsWith("Cổ phiếu ") && (
                <span className="hidden xl:inline text-[11px] text-[var(--color-muted)] max-w-[150px] truncate">
                  {stockName}
                </span>
              )}
              <span className="text-[11px] text-[var(--color-muted)]">·</span>
              <span className="text-[11px] font-mono font-semibold text-[var(--color-ink-2)]">{timeframe}</span>
              <span className="text-[11px] text-[var(--color-muted)]">·</span>
              <span className="text-[10px] font-mono font-semibold px-1.5 py-0.2 rounded bg-[var(--color-soft)] text-[var(--color-muted)]">
                {exchange}
              </span>
            </div>
          ) : (
            <span className="text-[10.5px] font-mono font-semibold text-[var(--color-muted)]">
              {timeframe}
            </span>
          )}

          {activeCandle && settings.showSeriesOHLC && (
            <div className="flex flex-wrap items-center gap-x-2 text-[11px] font-mono tabular-nums">
              {!compact && (
                <>
                  <span>
                    <span className="text-[var(--color-muted)] mr-0.5">O</span>
                    <span className={priceColorClass}>{fmtPriceVnd(activeCandle.open, precision)}</span>
                  </span>
                  <span>
                    <span className="text-[var(--color-muted)] mr-0.5">H</span>
                    <span className={priceColorClass}>{fmtPriceVnd(activeCandle.high, precision)}</span>
                  </span>
                  <span>
                    <span className="text-[var(--color-muted)] mr-0.5">L</span>
                    <span className={priceColorClass}>{fmtPriceVnd(activeCandle.low, precision)}</span>
                  </span>
                </>
              )}
              <span>
                <span className="text-[var(--color-muted)] mr-0.5">C</span>
                <span className={`font-semibold ${priceColorClass}`}>
                  {fmtPriceVnd(activeCandle.close, precision)}
                </span>
              </span>
              {settings.showBarChangeValues && (
                <span className={`font-semibold ${priceColorClass}`}>
                  {changeAbs >= 0 ? "+" : ""}
                  {fmtPriceVnd(changeAbs, precision)} ({fmtViPct(changePct)})
                </span>
              )}
              {!compact && (
                <span>
                  <span className="text-[var(--color-muted)] mr-0.5">KL</span>
                  <span className="font-semibold text-[var(--color-ink-2)]">
                    {formatVolume(activeCandle.volume)}
                  </span>
                </span>
              )}
            </div>
          )}

          {/* In minimal execution mode, surface collapsed studies inline on Row 1 (zero floating boxes over candles) */}
          {minimalLegend && !compact && !legendCollapsed && overlayIndicators.length > 0 && (
            <>
              <span className="text-[var(--color-line-strong)]">·</span>
              <button
                type="button"
                onClick={() => setStudiesCollapsed((v) => !v)}
                title={studiesCollapsed ? "Hiện chi tiết chỉ báo" : "Thu gọn chỉ báo"}
                className="inline-flex items-center gap-1.5 text-[10.5px] font-medium text-[var(--color-muted)] hover:text-[var(--color-ink)] transition-colors"
              >
                {overlayIndicators.slice(0, 3).map((ind) => (
                  <span key={ind.instance.instanceId} className="inline-flex items-center gap-1">
                    <span
                      className="h-1.5 w-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: ind.instance.color }}
                    />
                    <span className={ind.instance.visible ? "" : "line-through opacity-50"}>
                      {ind.title}
                    </span>
                  </span>
                ))}
                {overlayIndicators.length > 3 && <span>+{overlayIndicators.length - 3}</span>}
              </button>
            </>
          )}
        </div>

        {/* Row 2: Live Best Bid / Best Ask Quick Fill (Hidden when dedicated T-Board is already docked beside chart) */}
        {!compact && !hideQuickTrade && !legendCollapsed && trading && precision === 0 && hasRealBidAsk && (
          <div className="inline-flex items-center gap-1 pointer-events-auto w-fit">
            {bidPrice > 0 && (
              <button
                type="button"
                onClick={() => {
                  trading.onChangeOrderSide?.("SELL")
                  trading.onPickPriceFromChart(bidPrice)
                }}
                title="Đặt lệnh BÁN tại giá chào mua tốt nhất"
                className="flex items-center gap-1.5 px-2 py-0.5 rounded-[5px] border border-[var(--color-loss)]/40 bg-[var(--color-surface)]/92 hover:bg-[var(--color-loss)] text-[var(--color-loss)] hover:text-[var(--color-paper)] transition-colors text-[11px] font-mono tabular-nums shadow-2xs"
              >
                <span className="font-bold">{fmtPriceVnd(bidPrice, precision)}</span>
                <span className="font-sans font-bold text-[9.5px] uppercase tracking-wider">
                  BÁN
                </span>
              </button>
            )}

            {spread > 0 && (
              <span className="text-[10px] font-mono tabular-nums text-[var(--color-muted)] px-0.5">
                {fmtPriceVnd(spread, precision)}
              </span>
            )}

            {askPrice > 0 && (
              <button
                type="button"
                onClick={() => {
                  trading.onChangeOrderSide?.("BUY")
                  trading.onPickPriceFromChart(askPrice)
                }}
                title="Đặt lệnh MUA tại giá chào bán tốt nhất"
                className="flex items-center gap-1.5 px-2 py-0.5 rounded-[5px] border border-[var(--color-gain)]/40 bg-[var(--color-surface)]/92 hover:bg-[var(--color-gain)] text-[var(--color-gain)] hover:text-[var(--color-paper)] transition-colors text-[11px] font-mono tabular-nums shadow-2xs"
              >
                <span className="font-bold">{fmtPriceVnd(askPrice, precision)}</span>
                <span className="font-sans font-bold text-[9.5px] uppercase tracking-wider">
                  MUA
                </span>
              </button>
            )}
          </div>
        )}

        {/* Row 3: Comparison Symbols */}
        {!legendCollapsed &&
          comparisons.map((comp) => {
            const lastComp = comp.candles[comp.candles.length - 1]
            const firstComp = comp.candles[0]
            const pct =
              firstComp && lastComp && firstComp.close > 0
                ? ((lastComp.close - firstComp.close) / firstComp.close) * 100
                : 0
            return (
              <div
                key={comp.symbol}
                className="inline-flex items-center gap-2 px-2 py-0.5 rounded-[5px] text-[11px] pointer-events-auto w-fit bg-[var(--color-surface)]/88 text-[var(--color-ink)]"
              >
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: comp.color }}
                />
                <span className="font-semibold">{comp.symbol}</span>
                <span className="font-mono tabular-nums text-[var(--color-ink-2)]">
                  {lastComp ? fmtPriceVnd(lastComp.close) : "—"} ({fmtViPct(pct)})
                </span>
                <button
                  type="button"
                  onClick={() => onRemoveComparison(comp.symbol)}
                  className="opacity-65 hover:opacity-100 text-[var(--color-loss)]"
                  title="Gỡ mã so sánh"
                >
                  ✕
                </button>
              </div>
            )
          })}

        {/* Row 4+: Active Main-Pane Overlay Indicators (with Collapsible Group Header when >= 2) */}
        {!compact && !legendCollapsed && overlayIndicators.length > 0 && (
          <>
            {!studiesCollapsed &&
              overlayIndicators.map((comp) => (
                <div
                  key={comp.instance.instanceId}
                  data-name="legend-source-item"
                  className={`group inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[5px] text-[11px] leading-tight pointer-events-auto w-fit max-w-full transition-colors bg-[var(--color-surface)]/88 text-[var(--color-ink)] hover:bg-[var(--color-surface)] ${
                    !comp.instance.visible ? "opacity-50 line-through" : ""
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: comp.instance.color }}
                  />
                  <span className="font-semibold whitespace-nowrap">{comp.title}</span>

                  {settings.showIndicatorValues && comp.instance.visible && (
                    <div className="hidden sm:flex items-center gap-1.5 font-mono tabular-nums text-[10.5px] truncate">
                      {comp.plots.slice(0, 3).map((p) => {
                        const v = p.values[hoveredBarIndex]
                        if (v === null || v === undefined || !Number.isFinite(v)) return null
                        return (
                          <span key={p.key} style={{ color: p.color }} className="whitespace-nowrap">
                            {comp.plots.length > 1 ? `${p.label}: ` : ""}
                            {fmtCompactAxisValue(v)}
                          </span>
                        )
                      })}
                    </div>
                  )}

                  {/* Action Icons: Hide/Show, Settings, Remove */}
                  <div className="flex items-center gap-0.5 opacity-70 group-hover:opacity-100 transition-opacity ml-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onToggleIndicatorVisible(comp.instance.instanceId)}
                      title={comp.instance.visible ? "Ẩn chỉ báo" : "Hiện chỉ báo"}
                      className="p-0.5 rounded hover:bg-[var(--color-soft)]"
                    >
                      <TvIcon name="legend-show-hide-action" size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenIndicatorSettings(comp.instance.instanceId)}
                      title="Cài đặt thông số chỉ báo"
                      className="p-0.5 rounded hover:bg-[var(--color-soft)]"
                    >
                      <TvIcon name="legend-settings-action" size={14} />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveIndicator(comp.instance.instanceId)}
                      title="Gỡ chỉ báo khỏi biểu đồ"
                      className="p-0.5 rounded hover:bg-[var(--color-loss-soft)] text-[var(--color-loss)]"
                    >
                      <TvIcon name="legend-delete-action" size={14} />
                    </button>
                  </div>
                </div>
              ))}

            {!minimalLegend && (
              <div className="inline-flex items-center gap-1 pointer-events-auto w-fit">
                {overlayIndicators.length >= 2 && (
                  <button
                    type="button"
                    onClick={() => setStudiesCollapsed((v) => !v)}
                    title={studiesCollapsed ? "Hiện danh sách chỉ báo trên biểu đồ" : "Thu gọn danh sách chỉ báo"}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[5px] border border-[var(--color-line)] bg-[var(--color-surface)]/92 text-[10.5px] font-medium text-[var(--color-ink-2)] hover:text-[var(--color-ink)] transition-colors"
                  >
                    <TvIcon
                      name="legend-sources-wrapper"
                      size={12}
                      className={`transition-transform ${studiesCollapsed ? "-rotate-90" : "rotate-180"}`}
                    />
                    <span>{overlayIndicators.length} chỉ báo</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={onOpenIndicatorsModal}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-[5px] border border-[var(--color-line)] bg-[var(--color-surface)]/92 text-[10.5px] font-medium text-[var(--color-ink-2)] hover:text-[var(--color-ink)] transition-colors"
                >
                  <span>+ Chỉ báo</span>
                </button>
              </div>
            )}
          </>
        )}

        {!minimalLegend && !legendCollapsed && overlayIndicators.length === 0 && (
          <button
            type="button"
            onClick={onOpenIndicatorsModal}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[5px] border border-[var(--color-line)] bg-[var(--color-surface)]/92 text-[10.5px] font-medium text-[var(--color-ink-2)] hover:text-[var(--color-ink)] pointer-events-auto w-fit transition-colors"
          >
            <span>+ Thêm chỉ báo</span>
          </button>
        )}
      </div>

      {/* Sub-Pane Headers (Positioned cleanly at the top-left of each sub-pane) */}
      {subPanes.map((pane) => {
        const comp = pane.computed
        if (!comp) return null
        return (
          <div
            key={pane.id}
            style={{ top: `${pane.top + 2}px` }}
            className="absolute left-2.5 z-10 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[5px] text-[11px] leading-tight pointer-events-auto select-none group transition-colors max-w-[calc(100%-92px)] bg-[var(--color-surface)]/88 text-[var(--color-ink)] backdrop-blur-[2px]"
          >
            <span
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{ backgroundColor: comp.instance.color }}
            />
            <span className="font-semibold text-[11px] whitespace-nowrap">
              {formatSubPaneTitleVi(comp.title)}
            </span>

            {settings.showIndicatorValues && comp.instance.visible && !comp.instance.collapsed && (
              <div className="hidden sm:flex items-center gap-2 font-mono tabular-nums text-[10.5px] truncate">
                {comp.subCandles?.[hoveredBarIndex]?.close != null && (
                  <span
                    style={{ color: comp.subCandles[hoveredBarIndex].color }}
                    className="font-semibold whitespace-nowrap"
                  >
                    {fmtViCompactValue(comp.subCandles[hoveredBarIndex].close!)}
                  </span>
                )}
                {comp.plots.map((p) => {
                  const v = p.values[hoveredBarIndex]
                  if (v === null || v === undefined || !Number.isFinite(v)) return null
                  return (
                    <span
                      key={p.key}
                      style={{ color: p.pointColors?.[hoveredBarIndex] || p.color }}
                      className="whitespace-nowrap"
                    >
                      {formatPlotLabelVi(p.label)}: {fmtViCompactValue(v)}
                    </span>
                  )
                })}
              </div>
            )}

            {/* Sub-pane controls: Hover-reveal cleanly to keep chart canvas quiet */}
            <div className="flex items-center gap-0.5 opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto transition-opacity ml-0.5 shrink-0">
              <button
                type="button"
                onClick={() => onToggleIndicatorVisible(comp.instance.instanceId)}
                title={comp.instance.visible ? "Ẩn chỉ báo" : "Hiện chỉ báo"}
                className="p-0.5 rounded hover:bg-[var(--color-soft)]"
              >
                <TvIcon name="legend-show-hide-action" size={14} />
              </button>
              <button
                type="button"
                onClick={() => onOpenIndicatorSettings(comp.instance.instanceId)}
                title="Cài đặt thông số"
                className="p-0.5 rounded hover:bg-[var(--color-soft)]"
              >
                <TvIcon name="legend-settings-action" size={14} />
              </button>
              <button
                type="button"
                onClick={() => onToggleIndicatorCollapsed(comp.instance.instanceId)}
                title={comp.instance.collapsed ? "Mở rộng ngăn chỉ báo" : "Thu gọn ngăn chỉ báo"}
                className="p-0.5 rounded hover:bg-[var(--color-soft)]"
              >
                <TvIcon name="pane-button-collapse" size={13} />
              </button>
              <button
                type="button"
                onClick={() => onToggleIndicatorMaximized(comp.instance.instanceId)}
                title={comp.instance.maximized ? "Khôi phục kích thước" : "Phóng to ngăn chỉ báo"}
                className="p-0.5 rounded hover:bg-[var(--color-soft)]"
              >
                <TvIcon name="pane-button-maximize" size={13} />
              </button>
              <button
                type="button"
                onClick={() => onRemoveIndicator(comp.instance.instanceId)}
                title="Đóng ngăn chỉ báo"
                className="p-0.5 rounded hover:bg-[var(--color-loss-soft)] text-[var(--color-loss)]"
              >
                <TvIcon name="pane-button-close" size={13} />
              </button>
            </div>
          </div>
        )
      })}

      {/* Floating Bottom-Center Control Bar (Hover-Reveal) */}
      <div
        data-name="control-bar"
        className="absolute bottom-8 left-1/2 -translate-x-1/2 z-10 flex items-center gap-0.5 px-1.5 py-0.5 rounded-[7px] border border-[var(--color-line-strong)] bg-[var(--color-surface)]/96 text-[var(--color-ink)] shadow-md whitespace-nowrap opacity-0 pointer-events-none group-hover/tvcanvas:opacity-90 group-hover/tvcanvas:pointer-events-auto hover:!opacity-100 transition-opacity duration-150 select-none"
      >
        <button
          type="button"
          onClick={onZoomOut}
          title="Thu nhỏ biểu đồ"
          className="w-6 h-6 shrink-0 rounded flex items-center justify-center hover:bg-[var(--color-soft)] transition-colors"
        >
          <TvIcon name="control-bar" size={16} />
        </button>
        <button
          type="button"
          onClick={onZoomIn}
          title="Phóng to biểu đồ"
          className="w-6 h-6 shrink-0 rounded flex items-center justify-center hover:bg-[var(--color-soft)] transition-colors"
        >
          <TvIcon name="control-bar-zoom-in-button" size={16} />
        </button>
        <div className="w-px h-3.5 shrink-0 bg-[var(--color-line)] mx-0.5" />
        <button
          type="button"
          onClick={onPanLeft}
          title="Cuộn sang trái (Lịch sử)"
          className="w-6 h-6 shrink-0 rounded flex items-center justify-center hover:bg-[var(--color-soft)] transition-colors"
        >
          <TvIcon name="control-bar-scroll-left-button" size={15} className="-scale-x-100" />
        </button>
        <button
          type="button"
          onClick={onPanRight}
          title="Cuộn sang phải (Hiện tại)"
          className="w-6 h-6 shrink-0 rounded flex items-center justify-center hover:bg-[var(--color-soft)] transition-colors"
        >
          <TvIcon name="control-bar-scroll-right-button" size={15} />
        </button>
        <div className="w-px h-3.5 shrink-0 bg-[var(--color-line)] mx-0.5" />
        <button
          type="button"
          onClick={onResetView}
          title="Đặt lại khung nhìn chuẩn"
          className="px-1.5 h-6 shrink-0 rounded flex items-center gap-1 whitespace-nowrap hover:bg-[var(--color-soft)] text-[10.5px] font-medium transition-colors"
        >
          <TvIcon name="control-bar-reset-scale-button" size={15} />
          <span className="hidden sm:inline whitespace-nowrap">Mặc định</span>
        </button>
      </div>
    </>
  )
}
