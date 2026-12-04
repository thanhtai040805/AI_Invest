"use client"

import React, { useState } from "react"
import { createPortal } from "react-dom"
import { TvIcon } from "../icons/tv-icons"
import type { TvChartSettings } from "../types"

export interface ChartSettingsModalProps {
  isOpen: boolean
  settings: TvChartSettings
  onClose: () => void
  onUpdateSettings: (patch: Partial<TvChartSettings>) => void
  onResetSettings: () => void
}

export const DEFAULT_TV_CHART_SETTINGS: TvChartSettings = {
  theme: "light",
  showGrid: true,
  showWatermark: true,
  showHoseBands: false,
  showOrderLine: true,
  showPositionLine: true,
  showOpenOrders: true,
  showCrosshairLabels: true,
  showSessionBreaks: false,
  showBarChangeValues: true,
  showSeriesOHLC: true,
  showIndicatorValues: true,
  upColor: "#247350",
  downColor: "#AD4846",
  borderUpColor: "#247350",
  borderDownColor: "#AD4846",
  wickUpColor: "#247350",
  wickDownColor: "#AD4846",
  rightOffsetBars: 6,
}

export const ChartSettingsModal: React.FC<ChartSettingsModalProps> = ({
  isOpen,
  settings,
  onClose,
  onUpdateSettings,
  onResetSettings,
}) => {
  const [tab, setTab] = useState<"symbol" | "trading" | "appearance" | "status">("symbol")

  if (!isOpen || typeof document === "undefined") return null

  const applyColorPreset = (up: string, down: string) => {
    onUpdateSettings({
      upColor: up,
      downColor: down,
      borderUpColor: up,
      borderDownColor: down,
      wickUpColor: up,
      wickDownColor: down,
    })
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/40 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        data-name="chart-settings-dialog"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-[10px] border border-[var(--color-line-strong)] bg-[var(--color-surface)] text-[var(--color-ink)] shadow-2xl overflow-hidden flex flex-col max-h-[86vh]"
      >
        {/* Header */}
        <div className="px-5 py-3 border-b border-[var(--color-line)] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <TvIcon name="header-toolbar-properties" size={18} className="text-[var(--color-mineral)]" />
            <h3 className="font-semibold text-[14px] tracking-tight">Cài đặt hiển thị biểu đồ</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng cài đặt biểu đồ"
            className="w-7 h-7 rounded-[6px] flex items-center justify-center text-[var(--color-muted)] hover:text-[var(--color-ink)] hover:bg-[var(--color-soft)] transition-colors"
          >
            ✕
          </button>
        </div>

        {/* Body */}
        <div className="grid grid-cols-1 sm:grid-cols-12 min-h-[320px]">
          {/* Left Tabs */}
          <div className="sm:col-span-4 border-r border-[var(--color-line)] bg-[var(--color-paper)]/60 p-2.5 flex flex-col gap-1">
            {(
              [
                { id: "symbol", label: "Mã & Thân nến" },
                { id: "trading", label: "Giao dịch & Biên độ HOSE" },
                { id: "appearance", label: "Lưới & Khung nhìn" },
                { id: "status", label: "Dòng chú giải (OHLC)" },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`px-3 py-2 rounded-[6px] text-[12.5px] text-left transition-colors ${
                  tab === t.id
                    ? "bg-[var(--color-ink)] text-[var(--color-paper)] font-semibold"
                    : "text-[var(--color-ink-2)] hover:text-[var(--color-ink)] hover:bg-[var(--color-soft)] font-medium"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Right Content */}
          <div className="sm:col-span-8 p-4 space-y-4 text-[12.5px]">
            {tab === "symbol" && (
              <>
                <div>
                  <div className="font-semibold text-[var(--color-ink)] mb-2">Bộ màu nến</div>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => applyColorPreset("#247350", "#AD4846")}
                      className="p-2.5 rounded-[6px] border border-[var(--color-line)] hover:border-[var(--color-ink)] flex flex-col items-center gap-1.5 transition-colors"
                    >
                      <div className="flex gap-1">
                        <span className="w-4 h-4 rounded-[3px] bg-[#247350]" />
                        <span className="w-4 h-4 rounded-[3px] bg-[#AD4846]" />
                      </div>
                      <span className="text-[11px] font-medium">AIInvest Chuẩn</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => applyColorPreset("#1F8A68", "#C85A32")}
                      className="p-2.5 rounded-[6px] border border-[var(--color-line)] hover:border-[var(--color-ink)] flex flex-col items-center gap-1.5 transition-colors"
                    >
                      <div className="flex gap-1">
                        <span className="w-4 h-4 rounded-[3px] bg-[#1F8A68]" />
                        <span className="w-4 h-4 rounded-[3px] bg-[#C85A32]" />
                      </div>
                      <span className="text-[11px] font-medium">Mineral Tương phản</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => applyColorPreset("#16A34A", "#DC2626")}
                      className="p-2.5 rounded-[6px] border border-[var(--color-line)] hover:border-[var(--color-ink)] flex flex-col items-center gap-1.5 transition-colors"
                    >
                      <div className="flex gap-1">
                        <span className="w-4 h-4 rounded-[3px] bg-[#16A34A]" />
                        <span className="w-4 h-4 rounded-[3px] bg-[#DC2626]" />
                      </div>
                      <span className="text-[11px] font-medium">Bảng điện HOSE</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-3 border-t border-[var(--color-line)]">
                  <label className="flex items-center justify-between p-2 rounded-[6px] border border-[var(--color-line)]">
                    <span>Thân nến Tăng</span>
                    <input
                      type="color"
                      value={settings.upColor}
                      onChange={(e) =>
                        onUpdateSettings({
                          upColor: e.target.value,
                          borderUpColor: e.target.value,
                          wickUpColor: e.target.value,
                        })
                      }
                      className="w-7 h-5 cursor-pointer bg-transparent border-0"
                    />
                  </label>
                  <label className="flex items-center justify-between p-2 rounded-[6px] border border-[var(--color-line)]">
                    <span>Thân nến Giảm</span>
                    <input
                      type="color"
                      value={settings.downColor}
                      onChange={(e) =>
                        onUpdateSettings({
                          downColor: e.target.value,
                          borderDownColor: e.target.value,
                          wickDownColor: e.target.value,
                        })
                      }
                      className="w-7 h-5 cursor-pointer bg-transparent border-0"
                    />
                  </label>
                </div>
              </>
            )}

            {tab === "trading" && (
              <div className="space-y-3">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div>
                    <div className="font-semibold">
                      Đường biên độ HOSE (Trần / Tham chiếu / Sàn)
                    </div>
                    <div className="text-[11px] text-[var(--color-muted)]">
                      Hiển thị đường nét đứt Tím (+7%), Vàng (TC), Xanh sàn (-7%)
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.showHoseBands}
                    onChange={(e) => onUpdateSettings({ showHoseBands: e.target.checked })}
                    className="w-4 h-4 accent-[var(--color-mineral)]"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 cursor-pointer pt-2.5 border-t border-[var(--color-line)]">
                  <div>
                    <div className="font-semibold">
                      Đường Giá đặt lệnh trực quan (Kéo thả trên biểu đồ)
                    </div>
                    <div className="text-[11px] text-[var(--color-muted)]">
                      Kéo đường lệnh Mua/Bán lên xuống để cập nhật giá giới hạn
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.showOrderLine}
                    onChange={(e) => onUpdateSettings({ showOrderLine: e.target.checked })}
                    className="w-4 h-4 accent-[var(--color-mineral)]"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 cursor-pointer pt-2.5 border-t border-[var(--color-line)]">
                  <div>
                    <div className="font-semibold">Đường Giá vốn vị thế đang nắm giữ</div>
                    <div className="text-[11px] text-[var(--color-muted)]">
                      Hiển thị mức giá bình quân danh mục và khối lượng cổ phiếu
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.showPositionLine}
                    onChange={(e) => onUpdateSettings({ showPositionLine: e.target.checked })}
                    className="w-4 h-4 accent-[var(--color-mineral)]"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 cursor-pointer pt-2.5 border-t border-[var(--color-line)]">
                  <div>
                    <div className="font-semibold">Hiển thị các lệnh đang chờ khớp trên biểu đồ</div>
                    <div className="text-[11px] text-[var(--color-muted)]">
                      Vẽ đường ngang cho các lệnh LO đang chờ khớp của mã này
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.showOpenOrders}
                    onChange={(e) => onUpdateSettings({ showOpenOrders: e.target.checked })}
                    className="w-4 h-4 accent-[var(--color-mineral)]"
                  />
                </label>
              </div>
            )}

            {tab === "appearance" && (
              <div className="space-y-3">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <span className="font-semibold">Hiển thị đường lưới dọc & ngang</span>
                  <input
                    type="checkbox"
                    checked={settings.showGrid}
                    onChange={(e) => onUpdateSettings({ showGrid: e.target.checked })}
                    className="w-4 h-4 accent-[var(--color-mineral)]"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 cursor-pointer pt-2.5 border-t border-[var(--color-line)]">
                  <span className="font-semibold">Hình mờ mã cổ phiếu trên nền nến (Watermark)</span>
                  <input
                    type="checkbox"
                    checked={settings.showWatermark}
                    onChange={(e) => onUpdateSettings({ showWatermark: e.target.checked })}
                    className="w-4 h-4 accent-[var(--color-mineral)]"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 pt-2.5 border-t border-[var(--color-line)]">
                  <span className="font-semibold">Khoảng đệm bên phải nến cuối (số thanh)</span>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={settings.rightOffsetBars}
                    onChange={(e) =>
                      onUpdateSettings({
                        rightOffsetBars: Math.max(0, Math.min(30, Number(e.target.value) || 0)),
                      })
                    }
                    className="w-16 px-2 py-1 rounded-[6px] border border-[var(--color-line-strong)] bg-[var(--color-surface)] font-mono text-center focus:border-[var(--color-ink)] focus:outline-none"
                  />
                </label>
              </div>
            )}

            {tab === "status" && (
              <div className="space-y-3">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <span className="font-semibold">Hiển thị giá Mở / Cao / Thấp / Đóng (OHLC)</span>
                  <input
                    type="checkbox"
                    checked={settings.showSeriesOHLC}
                    onChange={(e) => onUpdateSettings({ showSeriesOHLC: e.target.checked })}
                    className="w-4 h-4 accent-[var(--color-mineral)]"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 cursor-pointer pt-2.5 border-t border-[var(--color-line)]">
                  <span className="font-semibold">Hiển thị mức thay đổi giá và % phiên</span>
                  <input
                    type="checkbox"
                    checked={settings.showBarChangeValues}
                    onChange={(e) => onUpdateSettings({ showBarChangeValues: e.target.checked })}
                    className="w-4 h-4 accent-[var(--color-mineral)]"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 cursor-pointer pt-2.5 border-t border-[var(--color-line)]">
                  <span className="font-semibold">Hiển thị giá trị số của các chỉ báo kỹ thuật</span>
                  <input
                    type="checkbox"
                    checked={settings.showIndicatorValues}
                    onChange={(e) => onUpdateSettings({ showIndicatorValues: e.target.checked })}
                    className="w-4 h-4 accent-[var(--color-mineral)]"
                  />
                </label>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[var(--color-line)] flex items-center justify-between text-[12.5px]">
          <button
            type="button"
            onClick={onResetSettings}
            className="px-3 py-1.5 rounded-[6px] border border-[var(--color-line-strong)] bg-[var(--color-surface)] hover:border-[var(--color-ink)] font-medium transition-colors"
          >
            Khôi phục mặc định
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-[6px] bg-[var(--color-ink)] text-[var(--color-paper)] font-semibold hover:opacity-90 transition-opacity"
          >
            Đóng
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
