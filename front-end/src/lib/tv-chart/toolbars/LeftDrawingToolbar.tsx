"use client"

import React, { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { TV_DRAWING_GROUPS, TV_DRAWING_TOOL_MAP } from "../drawings/tool-groups"
import { TvIcon } from "../icons/tv-icons"
import type { TvDrawingGroupId, TvDrawingToolId, TvMagnetMode } from "../types"

export interface LeftDrawingToolbarProps {
  activeTool: TvDrawingToolId
  magnetMode: TvMagnetMode
  keepDrawing: boolean
  lockAllDrawings: boolean
  hideAllDrawings: boolean
  drawingsCount: number
  isZoomMode?: boolean
  isDark: boolean
  onSelectTool: (tool: TvDrawingToolId) => void
  onCycleMagnetMode: () => void
  onToggleKeepDrawing: () => void
  onToggleLockAll: () => void
  onToggleHideAll: () => void
  onClearDrawings: () => void
  onClearIndicators: () => void
  onZoomIn: () => void
  onZoomOut?: () => void
  onToggleZoomMode?: () => void
}

export function LeftDrawingToolbar({
  activeTool,
  magnetMode,
  keepDrawing,
  lockAllDrawings,
  hideAllDrawings,
  drawingsCount,
  isZoomMode = false,
  onSelectTool,
  onCycleMagnetMode,
  onToggleKeepDrawing,
  onToggleLockAll,
  onToggleHideAll,
  onClearDrawings,
  onClearIndicators,
  onZoomIn,
  onZoomOut,
  onToggleZoomMode,
}: LeftDrawingToolbarProps) {
  const [openGroupId, setOpenGroupId] = useState<TvDrawingGroupId | null>(null)
  const [removeMenuOpen, setRemoveMenuOpen] = useState(false)
  const [flyoutAnchor, setFlyoutAnchor] = useState<{ top: number; left: number }>({ top: 120, left: 96 })
  const [lastSelectedPerGroup, setLastSelectedPerGroup] = useState<Record<TvDrawingGroupId, TvDrawingToolId>>({
    cursors: "cursor_cross",
    trend_lines: "LineToolTrendLine",
    gann_fibonacci: "LineToolFibRetracement",
    patterns: "LineTool5PointsPattern",
    prediction_measurement: "LineToolRiskRewardLong",
    geometric_shapes: "LineToolRectangle",
    annotation: "LineToolText",
  })

  const toolbarRef = useRef<HTMLDivElement>(null)
  const flyoutPortalRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      const target = e.target as Node
      if (toolbarRef.current?.contains(target)) return
      if (flyoutPortalRef.current?.contains(target)) return
      setOpenGroupId(null)
      setRemoveMenuOpen(false)
    }
    document.addEventListener("mousedown", handleOutside)
    return () => document.removeEventListener("mousedown", handleOutside)
  }, [])

  const openFlyoutFromEl = (el: HTMLElement, groupId: TvDrawingGroupId | null, isRemove = false) => {
    const rect = el.getBoundingClientRect()
    const maxTop = typeof window !== "undefined" ? Math.max(56, window.innerHeight - (isRemove ? 150 : 380)) : rect.top
    setFlyoutAnchor({
      left: Math.round(rect.right + 6),
      top: Math.round(Math.min(rect.top, maxTop)),
    })
    if (isRemove) {
      setRemoveMenuOpen((prev) => !prev)
      setOpenGroupId(null)
    } else if (groupId) {
      setOpenGroupId((prev) => (prev === groupId ? null : groupId))
      setRemoveMenuOpen(false)
    }
  }

  const handleChooseTool = (group: TvDrawingGroupId, toolId: TvDrawingToolId) => {
    setLastSelectedPerGroup((prev) => ({ ...prev, [group]: toolId }))
    onSelectTool(toolId)
    setOpenGroupId(null)
  }

  const activeFlyoutGroup = openGroupId ? TV_DRAWING_GROUPS.find((g) => g.id === openGroupId) ?? null : null

  return (
    <div
      ref={toolbarRef}
      id="drawing-toolbar"
      className="relative flex h-full min-h-0 w-[38px] shrink-0 flex-col items-center gap-0.5 border-r border-[var(--color-line)] bg-[var(--color-surface)] py-1 text-[var(--color-ink)] select-none overflow-y-auto no-scrollbar"
    >
      {/* 7 Drawing Tool Groups */}
      {TV_DRAWING_GROUPS.map((group) => {
        const currentGroupToolId = lastSelectedPerGroup[group.id] || group.tools[0].id
        const currentToolDef = TV_DRAWING_TOOL_MAP[currentGroupToolId] || group.tools[0]
        const isGroupActive = group.tools.some((t) => t.id === activeTool)
        const isFlyoutOpen = openGroupId === group.id

        return (
          <div key={group.id} className="relative flex w-full shrink-0 justify-center">
            <div className="group relative flex items-center">
              <button
                type="button"
                data-name={group.dataName}
                title={`${currentToolDef.viName} (Bấm mũi tên để mở nhóm ${group.viLabel})`}
                onClick={(e) => {
                  if (activeTool === currentToolDef.id) {
                    openFlyoutFromEl(e.currentTarget, group.id)
                  } else {
                    handleChooseTool(group.id, currentToolDef.id)
                  }
                }}
                className={`flex h-[26px] w-[26px] items-center justify-center rounded-[5px] transition-colors ${
                  isGroupActive
                    ? "bg-[var(--color-ink)] text-[var(--color-paper)]"
                    : "text-[var(--color-ink-2)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)]"
                }`}
              >
                <TvIcon name={currentToolDef.iconName} size={19} />
              </button>

              <button
                type="button"
                aria-label={`Mở nhóm ${group.viLabel}`}
                title={`Mở danh sách: ${group.viLabel} (${group.tools.length} công cụ)`}
                onClick={(e) => {
                  e.stopPropagation()
                  openFlyoutFromEl(e.currentTarget.parentElement ?? e.currentTarget, group.id)
                }}
                className={`absolute -right-1 bottom-0 flex h-3 w-3 items-center justify-center rounded-full text-[7.5px] transition-opacity ${
                  isFlyoutOpen
                    ? "bg-[var(--color-ink)] text-[var(--color-paper)] opacity-100"
                    : "bg-[var(--color-soft)] text-[var(--color-muted)] opacity-70 hover:opacity-100"
                }`}
              >
                ▸
              </button>
            </div>
          </div>
        )
      })}

      <span className="my-0.5 h-[1px] w-5 shrink-0 bg-[var(--color-line)]" />

      {/* Quick Measure Tool */}
      <button
        type="button"
        data-name="measure"
        title="Thước đo nhanh Giá & Thời gian"
        onClick={() =>
          onSelectTool(
            activeTool === "LineToolDateAndPriceRange" ? "cursor_cross" : "LineToolDateAndPriceRange"
          )
        }
        className={`flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[5px] transition-colors ${
          activeTool === "LineToolDateAndPriceRange"
            ? "bg-[var(--color-ink)] text-[var(--color-paper)]"
            : "text-[var(--color-ink-2)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)]"
        }`}
      >
        <TvIcon name="measure" size={19} />
      </button>

      {/* Box Zoom */}
      <button
        type="button"
        data-name="zoom"
        title="Phóng to vùng chọn (Kéo khung trên biểu đồ, Esc để thoát)"
        onClick={() => {
          if (onToggleZoomMode) onToggleZoomMode()
          else onZoomIn()
        }}
        className={`flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[5px] transition-colors ${
          isZoomMode
            ? "bg-[var(--color-ink)] text-[var(--color-paper)]"
            : "text-[var(--color-ink-2)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)]"
        }`}
      >
        <TvIcon name="zoom" size={19} />
      </button>

      {/* Zoom Out */}
      {onZoomOut && (
        <button
          type="button"
          data-name="zoom-out"
          title="Thu nhỏ biểu đồ"
          onClick={onZoomOut}
          className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[5px] text-[var(--color-ink-2)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)] transition-colors"
        >
          <TvIcon name="zoom-out" size={19} />
        </button>
      )}

      <span className="my-0.5 h-[1px] w-5 shrink-0 bg-[var(--color-line)]" />

      {/* Magnet Mode */}
      <button
        type="button"
        data-name="magnet-button"
        title={`Chế độ Nam châm bắt dính OHLC: ${
          magnetMode === "off" ? "Đang tắt" : magnetMode === "weak" ? "Nam châm nhẹ" : "Nam châm mạnh"
        }`}
        onClick={onCycleMagnetMode}
        className={`relative flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[5px] transition-colors ${
          magnetMode !== "off"
            ? "bg-[var(--color-mineral)]/15 text-[var(--color-mineral)]"
            : "text-[var(--color-ink-2)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)]"
        }`}
      >
        <TvIcon name="magnet-button" size={19} />
        {magnetMode === "strong" && (
          <span className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-[var(--color-mineral)]" />
        )}
      </button>

      {/* Stay in Drawing Mode */}
      <button
        type="button"
        data-name="drawginmode"
        title={`Giữ chế độ vẽ liên tục: ${keepDrawing ? "Đang bật" : "Đang tắt"}`}
        onClick={onToggleKeepDrawing}
        className={`flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[5px] transition-colors ${
          keepDrawing
            ? "bg-[var(--color-mineral)]/15 text-[var(--color-mineral)]"
            : "text-[var(--color-ink-2)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)]"
        }`}
      >
        <TvIcon name="drawginmode" size={19} />
      </button>

      {/* Lock All Drawings */}
      <button
        type="button"
        data-name="lock-all"
        title={lockAllDrawings ? "Mở khóa tất cả công cụ vẽ" : "Khóa tất cả công cụ vẽ"}
        onClick={onToggleLockAll}
        className={`flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[5px] transition-colors ${
          lockAllDrawings
            ? "bg-[var(--color-ref)]/15 text-[var(--color-ref)]"
            : "text-[var(--color-ink-2)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)]"
        }`}
      >
        <TvIcon name="lock-all" size={19} />
      </button>

      {/* Hide All Drawings */}
      <button
        type="button"
        data-name="hide-all"
        title={hideAllDrawings ? "Hiện lại các nét vẽ" : "Ẩn tất cả nét vẽ trên biểu đồ"}
        onClick={onToggleHideAll}
        className={`flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[5px] transition-colors ${
          hideAllDrawings
            ? "bg-[var(--color-mineral)]/15 text-[var(--color-mineral)]"
            : "text-[var(--color-ink-2)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)]"
        }`}
      >
        <TvIcon name="legend-show-hide-action" size={17} />
      </button>

      {/* Remove Objects Menu */}
      <button
        type="button"
        data-name="removeAllDrawingTools"
        title={`Xóa đối tượng (${drawingsCount} nét vẽ)`}
        onClick={(e) => openFlyoutFromEl(e.currentTarget, null, true)}
        className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[5px] text-[var(--color-ink-2)] hover:bg-[var(--color-loss-soft)] hover:text-[var(--color-loss)] transition-colors"
      >
        <TvIcon name="removeAllDrawingTools" size={19} />
      </button>

      {/* Portal Flyout for Drawing Groups (Escapes overflow clipping) */}
      {typeof document !== "undefined" &&
        activeFlyoutGroup &&
        createPortal(
          <div
            ref={flyoutPortalRef}
            style={{ top: `${flyoutAnchor.top}px`, left: `${flyoutAnchor.left}px` }}
            className="fixed z-[9990] w-[260px] max-h-[360px] overflow-y-auto rounded-[8px] border border-[var(--color-line-strong)] bg-[var(--color-surface)] p-1.5 text-[var(--color-ink)] shadow-xl"
          >
            <div className="mb-1 border-b border-[var(--color-line)]/70 px-2 pb-1 text-[10.5px] font-semibold uppercase tracking-wider text-[var(--color-muted)]">
              {activeFlyoutGroup.viLabel} ({activeFlyoutGroup.tools.length})
            </div>
            <div className="space-y-0.5">
              {activeFlyoutGroup.tools.map((tool) => {
                const isToolSelected = activeTool === tool.id
                return (
                  <button
                    key={tool.id}
                    type="button"
                    onClick={() => handleChooseTool(activeFlyoutGroup.id, tool.id)}
                    className={`flex w-full items-center justify-between gap-2 rounded-[5px] px-2 py-1.5 text-left text-[12px] transition-colors ${
                      isToolSelected
                        ? "bg-[var(--color-ink)] text-[var(--color-paper)] font-semibold"
                        : "hover:bg-[var(--color-soft)]"
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <TvIcon name={tool.iconName} size={19} />
                      <span className="truncate">{tool.viName}</span>
                    </span>
                    {tool.shortcut && (
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] ${
                          isToolSelected
                            ? "bg-white/15 text-[var(--color-paper)]"
                            : "bg-[var(--color-soft)] text-[var(--color-muted)]"
                        }`}
                      >
                        {tool.shortcut}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </div>,
          document.body
        )}

      {/* Portal Flyout for Remove Menu */}
      {typeof document !== "undefined" &&
        removeMenuOpen &&
        createPortal(
          <div
            ref={flyoutPortalRef}
            style={{ top: `${flyoutAnchor.top}px`, left: `${flyoutAnchor.left}px` }}
            className="fixed z-[9990] w-[220px] rounded-[8px] border border-[var(--color-line-strong)] bg-[var(--color-surface)] p-1.5 text-[12px] text-[var(--color-ink)] shadow-xl"
          >
            <button
              type="button"
              onClick={() => {
                onClearDrawings()
                setRemoveMenuOpen(false)
              }}
              className="flex w-full items-center justify-between rounded-[5px] px-2.5 py-1.5 text-left hover:bg-[var(--color-soft)]"
            >
              <span>Xóa tất cả công cụ vẽ</span>
              <span className="font-mono text-[11px] text-[var(--color-muted)]">{drawingsCount}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClearIndicators()
                setRemoveMenuOpen(false)
              }}
              className="flex w-full items-center justify-between rounded-[5px] px-2.5 py-1.5 text-left hover:bg-[var(--color-soft)]"
            >
              <span>Xóa tất cả chỉ báo</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClearDrawings()
                onClearIndicators()
                setRemoveMenuOpen(false)
              }}
              className="flex w-full items-center justify-between rounded-[5px] px-2.5 py-1.5 text-left font-semibold text-[var(--color-loss)] hover:bg-[var(--color-loss-soft)]"
            >
              <span>Xóa cả nét vẽ & chỉ báo</span>
            </button>
          </div>,
          document.body
        )}
    </div>
  )
}
