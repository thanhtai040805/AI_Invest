"use client"

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react"
import { createPortal } from "react-dom"
import {
  Bot,
  Check,
  ChevronDown,
  Globe,
  Loader2,
  Search,
  User,
  X,
} from "lucide-react"

export type CobaltTone = "cobalt" | "good" | "warn" | "crit" | "neutral"

export interface CobaltSelectOption {
  value: string
  label: string
  sublabel?: string
  badge?: string
  tone?: CobaltTone
  disabled?: boolean
  keywords?: string
}

const TONE_DOT_COLOR: Record<CobaltTone, string> = {
  cobalt: "#1E56D9",
  good: "#0E856F",
  warn: "#C96A16",
  crit: "#C43658",
  neutral: "#94A3B8",
}

const TONE_BADGE_CLASS: Record<CobaltTone, string> = {
  cobalt: "bg-[#EFF4FF] text-[#1E56D9] border-[#BFDBFE]",
  good: "bg-[#ECFDF5] text-[#0E856F] border-[#A7F3D0]",
  warn: "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]",
  crit: "bg-[#FFF1F2] text-[#BE123C] border-[#FECDD3]",
  neutral: "bg-[#F1F5F9] text-[#475569] border-[#E2E8F0]",
}

interface PopoverCoords {
  top: number
  left: number
  width: number
  maxHeight: number
}

function computePortalCoords(
  triggerEl: HTMLElement,
  preferredMinWidth: number,
  estimatedHeight = 290,
): PopoverCoords {
  const rect = triggerEl.getBoundingClientRect()
  const vw = window.innerWidth
  const vh = window.innerHeight
  const width = Math.min(vw - 16, Math.max(rect.width, preferredMinWidth))

  let left = rect.left
  if (left + width > vw - 8) {
    left = Math.max(8, vw - width - 8)
  }

  const spaceBelow = vh - rect.bottom - 10
  const spaceAbove = rect.top - 10
  const openUpward = spaceBelow < Math.min(210, estimatedHeight) && spaceAbove > spaceBelow

  if (openUpward) {
    const maxH = Math.min(estimatedHeight, Math.max(150, spaceAbove - 6))
    return {
      top: Math.max(8, rect.top - maxH - 5),
      left,
      width,
      maxHeight: maxH,
    }
  }

  return {
    top: rect.bottom + 5,
    left,
    width,
    maxHeight: Math.min(estimatedHeight, Math.max(160, spaceBelow)),
  }
}

// ── 1. Bespoke Institutional CobaltSelect (Replaces 100% of Native OS Selectors) ──

export function CobaltSelect({
  value,
  onChange,
  options,
  ariaLabel,
  placeholder = "Chọn mục…",
  size = "md",
  searchable,
  searchPlaceholder = "Tìm nhanh trong danh sách…",
  disabled = false,
  leadingIcon,
  minMenuWidth = 210,
  monoTrigger = false,
  className = "",
}: {
  value: string
  onChange: (nextValue: string) => void
  options: CobaltSelectOption[]
  ariaLabel?: string
  placeholder?: string
  size?: "xs" | "sm" | "md"
  searchable?: boolean
  searchPlaceholder?: string
  disabled?: boolean
  leadingIcon?: ReactNode
  minMenuWidth?: number
  monoTrigger?: boolean
  className?: string
}) {
  const listboxId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [activeIdx, setActiveIdx] = useState<number>(0)
  const [coords, setCoords] = useState<PopoverCoords | null>(null)

  const isSearchEnabled = searchable ?? options.length >= 8

  const selectedOption = useMemo(
    () => options.find((o) => o.value === value) ?? null,
    [options, value],
  )

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter((o) => {
      const hay = `${o.label} ${o.sublabel ?? ""} ${o.badge ?? ""} ${o.keywords ?? ""} ${o.value}`.toLowerCase()
      return hay.includes(q)
    })
  }, [options, query])

  const syncPosition = useCallback(() => {
    const el = triggerRef.current
    if (!el) return
    setCoords(computePortalCoords(el, minMenuWidth, isSearchEnabled ? 320 : 276))
  }, [isSearchEnabled, minMenuWidth])

  const closeMenu = useCallback(() => {
    setOpen(false)
    setQuery("")
  }, [])

  const openMenu = useCallback(() => {
    if (disabled) return
    const currentIdx = options.findIndex((o) => o.value === value && !o.disabled)
    setActiveIdx(currentIdx >= 0 ? currentIdx : 0)
    syncPosition()
    setOpen(true)
  }, [disabled, options, syncPosition, value])

  useLayoutEffect(() => {
    if (!open) return
    syncPosition()
    if (isSearchEnabled) {
      const raf = requestAnimationFrame(() => searchInputRef.current?.focus())
      return () => cancelAnimationFrame(raf)
    }
  }, [isSearchEnabled, open, syncPosition])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) {
        return
      }
      closeMenu()
    }
    const onViewportChange = () => syncPosition()

    window.addEventListener("mousedown", onPointerDown)
    window.addEventListener("resize", onViewportChange)
    window.addEventListener("scroll", onViewportChange, true)
    return () => {
      window.removeEventListener("mousedown", onPointerDown)
      window.removeEventListener("resize", onViewportChange)
      window.removeEventListener("scroll", onViewportChange, true)
    }
  }, [closeMenu, open, syncPosition])

  const selectAtIndex = (idx: number) => {
    const opt = filteredOptions[idx]
    if (!opt || opt.disabled) return
    onChange(opt.value)
    closeMenu()
    triggerRef.current?.focus()
  }

  const handleKeyDown = (e: ReactKeyboardEvent) => {
    if (disabled) return
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
        e.preventDefault()
        openMenu()
      }
      return
    }

    if (e.key === "Escape") {
      e.preventDefault()
      e.stopPropagation()
      closeMenu()
      triggerRef.current?.focus()
      return
    }
    if (e.key === "ArrowDown") {
      e.preventDefault()
      setActiveIdx((cur) => {
        for (let step = 1; step <= filteredOptions.length; step++) {
          const cand = (cur + step) % Math.max(1, filteredOptions.length)
          if (!filteredOptions[cand]?.disabled) return cand
        }
        return cur
      })
      return
    }
    if (e.key === "ArrowUp") {
      e.preventDefault()
      setActiveIdx((cur) => {
        const len = Math.max(1, filteredOptions.length)
        for (let step = 1; step <= len; step++) {
          const cand = (cur - step + len) % len
          if (!filteredOptions[cand]?.disabled) return cand
        }
        return cur
      })
      return
    }
    if (e.key === "Enter") {
      e.preventDefault()
      selectAtIndex(activeIdx)
    }
  }

  const sizeClass =
    size === "xs"
      ? "h-7 px-2 text-[11px] rounded-[4px] gap-1.5"
      : size === "sm"
        ? "h-8 px-2.5 text-[12px] rounded-[5px] gap-2"
        : "h-9 px-2.5 text-[12.5px] rounded-[5px] gap-2"

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listboxId : undefined}
        disabled={disabled}
        onClick={() => (open ? closeMenu() : openMenu())}
        onKeyDown={handleKeyDown}
        className={`group inline-flex items-center justify-between bg-white border text-left transition-[border-color,box-shadow,background-color] duration-[120ms] select-none disabled:opacity-50 disabled:pointer-events-none ${sizeClass} ${
          open
            ? "border-[#1E56D9] ring-3 ring-[#1E56D9]/12 text-[#0F172A]"
            : "border-[#CBD5E1] hover:border-[#94A3B8] hover:bg-[#FAFBFD] text-[#0F172A] shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_1px_2px_rgba(15,23,42,0.03)]"
        } ${className}`}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0 flex-1">
          {leadingIcon ? (
            <span className="text-[#1E56D9] shrink-0">{leadingIcon}</span>
          ) : selectedOption?.tone ? (
            <span
              style={{ backgroundColor: TONE_DOT_COLOR[selectedOption.tone] }}
              className="w-2 h-2 rounded-full shrink-0"
            />
          ) : null}

          <span
            className={`truncate font-medium ${
              monoTrigger ? "font-mono" : ""
            } ${selectedOption ? "text-[#0F172A]" : "text-[#64748B]"}`}
          >
            {selectedOption ? selectedOption.label : placeholder}
          </span>

          {selectedOption?.badge && size !== "xs" && (
            <span
              className={`hidden sm:inline-flex items-center px-1.5 h-[18px] rounded-[3.5px] border font-mono text-[10px] font-semibold shrink-0 ${
                TONE_BADGE_CLASS[selectedOption.tone ?? "cobalt"]
              }`}
            >
              {selectedOption.badge}
            </span>
          )}
        </span>

        <span
          className={`w-[18px] h-[18px] rounded-[3.5px] grid place-items-center shrink-0 transition-colors ${
            open
              ? "bg-[#EFF4FF] text-[#1E56D9]"
              : "bg-[#F8FAFC] text-[#64748B] group-hover:bg-[#EFF4FF] group-hover:text-[#1E56D9]"
          }`}
        >
          <ChevronDown
            className={`w-3.5 h-3.5 transition-transform duration-150 ${
              open ? "rotate-180" : ""
            }`}
          />
        </span>
      </button>

      {open &&
        coords &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            style={{
              position: "fixed",
              top: coords.top,
              left: coords.left,
              width: coords.width,
              zIndex: 9999,
            }}
            onKeyDown={handleKeyDown}
            className="popover-enter bg-white/98 backdrop-blur-md border border-[#CBD5E1] rounded-[7px] shadow-[0_14px_34px_-8px_rgba(15,23,42,0.18),0_3px_8px_-2px_rgba(15,23,42,0.06)] overflow-hidden flex flex-col"
          >
            {isSearchEnabled && (
              <div className="p-2 border-b border-[#E2E8F0] bg-[#F8FAFC]/80 flex items-center gap-2 shrink-0">
                <Search className="w-3.5 h-3.5 text-[#1E56D9] shrink-0" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value)
                    setActiveIdx(0)
                  }}
                  placeholder={searchPlaceholder}
                  className="flex-1 min-w-0 bg-transparent text-[12px] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("")
                      setActiveIdx(0)
                      searchInputRef.current?.focus()
                    }}
                    className="text-[#64748B] hover:text-[#0F172A]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            <div
              id={listboxId}
              role="listbox"
              aria-label={ariaLabel}
              style={{ maxHeight: isSearchEnabled ? coords.maxHeight - 44 : coords.maxHeight }}
              className="p-1 overflow-y-auto space-y-0.5"
            >
              {filteredOptions.length === 0 ? (
                <div className="py-5 px-3 text-center text-[12px] text-[#64748B]">
                  Không tìm thấy lựa chọn phù hợp.
                </div>
              ) : (
                filteredOptions.map((opt, idx) => {
                  const isSelected = opt.value === value
                  const isActive = idx === activeIdx
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={opt.disabled}
                      onPointerEnter={() => setActiveIdx(idx)}
                      onClick={() => selectAtIndex(idx)}
                      className={`relative w-full px-2.5 py-1.5 rounded-[5px] flex items-center justify-between gap-2 text-left transition-colors disabled:opacity-40 disabled:pointer-events-none ${
                        isSelected
                          ? "bg-[#EFF4FF] text-[#1E56D9] font-semibold"
                          : isActive
                            ? "bg-[#F1F5F9] text-[#0F172A]"
                            : "text-[#334155] hover:bg-[#F8FAFC]"
                      }`}
                    >
                      {isSelected && (
                        <span className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-r bg-[#1E56D9]" />
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {opt.tone && (
                            <span
                              style={{ backgroundColor: TONE_DOT_COLOR[opt.tone] }}
                              className="w-2 h-2 rounded-full shrink-0"
                            />
                          )}
                          <span
                            className={`text-[12px] truncate ${
                              monoTrigger ? "font-mono" : ""
                            }`}
                          >
                            {opt.label}
                          </span>
                        </div>
                        {opt.sublabel && (
                          <div className="text-[10.5px] font-mono text-[#64748B] truncate mt-0.5">
                            {opt.sublabel}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {opt.badge && (
                          <span
                            className={`px-1.5 py-0.5 rounded-[3.5px] border font-mono text-[10px] font-semibold ${
                              TONE_BADGE_CLASS[opt.tone ?? "neutral"]
                            }`}
                          >
                            {opt.badge}
                          </span>
                        )}
                        {isSelected && <Check className="w-3.5 h-3.5 text-[#1E56D9]" />}
                      </div>
                    </button>
                  )
                })
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}

// ── 2. Scalable Enterprise Account Command Picker (10 to 100,000+ Accounts) ──

export interface OrderAccountPickerItem {
  userId: string
  displayName: string
  emailMask: string
  role: string
  status: string
  accountType: "MULTI_AGENT_FUND" | "SYSTEM_REPLAY" | "INVESTOR"
  cashBalance: number
  ordersCount: number
}

function fmtVndShort(val: number): string {
  const abs = Math.abs(val)
  if (abs >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(2)} tỷ ₫`
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(1)} tr ₫`
  return `${Math.round(val).toLocaleString("vi-VN")} ₫`
}

export function CobaltAccountSelector({
  selectedUserId,
  defaultBotUserId,
  totalSystemOrders,
  totalSystemUsers,
  accounts,
  onSelectAccount,
  onRemoteSearch,
}: {
  selectedUserId: string
  defaultBotUserId: string
  totalSystemOrders: number
  totalSystemUsers: number
  accounts: OrderAccountPickerItem[]
  onSelectAccount: (userId: string) => void
  onRemoteSearch?: (
    query: string,
    kind: "ALL" | "WITH_ORDERS" | "INVESTOR" | "SYSTEM",
  ) => Promise<OrderAccountPickerItem[]>
}) {
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [kindTab, setKindTab] = useState<"ALL" | "WITH_ORDERS" | "INVESTOR" | "SYSTEM">("ALL")
  const [remoteItems, setRemoteItems] = useState<OrderAccountPickerItem[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [coords, setCoords] = useState<PopoverCoords | null>(null)

  const botAccount = useMemo(
    () =>
      accounts.find((a) => a.userId === defaultBotUserId) ??
      accounts.find((a) => a.accountType === "MULTI_AGENT_FUND") ??
      null,
    [accounts, defaultBotUserId],
  )

  const mergedPool = useMemo(() => {
    const map = new Map<string, OrderAccountPickerItem>()
    for (const a of accounts) map.set(a.userId, a)
    for (const r of remoteItems ?? []) {
      const existing = map.get(r.userId)
      map.set(r.userId, existing ? { ...existing, ...r } : r)
    }
    return Array.from(map.values())
  }, [accounts, remoteItems])

  const activeAccount = useMemo(
    () => (selectedUserId === "ALL" ? null : mergedPool.find((a) => a.userId === selectedUserId) ?? null),
    [mergedPool, selectedUserId],
  )

  const syncPosition = useCallback(() => {
    const el = triggerRef.current
    if (!el) return
    setCoords(computePortalCoords(el, 430, 390))
  }, [])

  useLayoutEffect(() => {
    if (!open) return
    syncPosition()
    const raf = requestAnimationFrame(() => inputRef.current?.focus())
    return () => cancelAnimationFrame(raf)
  }, [open, syncPosition])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (triggerRef.current?.contains(t) || menuRef.current?.contains(t)) return
      setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false)
    }
    const onMove = () => syncPosition()
    window.addEventListener("mousedown", onDown)
    window.addEventListener("keydown", onKey)
    window.addEventListener("resize", onMove)
    window.addEventListener("scroll", onMove, true)
    return () => {
      window.removeEventListener("mousedown", onDown)
      window.removeEventListener("keydown", onKey)
      window.removeEventListener("resize", onMove)
      window.removeEventListener("scroll", onMove, true)
    }
  }, [open, syncPosition])

  // Debounced server-side account search for 10,000+ user scalability
  useEffect(() => {
    if (!open || !onRemoteSearch) return
    const q = query.trim()
    if (!q && kindTab === "ALL") {
      let raf = 0
      raf = requestAnimationFrame(() => {
        setRemoteItems(null)
        setSearching(false)
      })
      return () => cancelAnimationFrame(raf)
    }

    let cancelled = false
    const timer = window.setTimeout(() => {
      setSearching(true)
      onRemoteSearch(q, kindTab)
        .then((items) => {
          if (!cancelled) setRemoteItems(items)
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setSearching(false)
        })
    }, 180)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [kindTab, onRemoteSearch, open, query])

  const filteredList = useMemo(() => {
    const q = query.trim().toLowerCase()
    const source = remoteItems ?? accounts
    return source.filter((item) => {
      if (kindTab === "WITH_ORDERS" && item.ordersCount <= 0) return false
      if (kindTab === "INVESTOR" && item.accountType !== "INVESTOR") return false
      if (kindTab === "SYSTEM" && item.accountType === "INVESTOR") return false
      if (!q) return true
      const hay = `${item.displayName} ${item.emailMask} ${item.userId} ${item.role}`.toLowerCase()
      return hay.includes(q)
    })
  }, [accounts, kindTab, query, remoteItems])

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label="Tìm và chọn tài khoản phân tích sổ lệnh"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`group w-full h-11 px-3 rounded-[6px] bg-white border flex items-center justify-between gap-2.5 text-left transition-all duration-[120ms] ${
          open
            ? "border-[#1E56D9] ring-3 ring-[#1E56D9]/12"
            : "border-[#CBD5E1] hover:border-[#1E56D9] shadow-[inset_0_1px_0_rgba(255,255,255,0.95),0_1px_2px_rgba(15,23,42,0.03)]"
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span
            className={`w-7 h-7 rounded-[5px] grid place-items-center shrink-0 ${
              selectedUserId === "ALL"
                ? "bg-[#ECFDF5] text-[#0E856F]"
                : activeAccount?.accountType === "MULTI_AGENT_FUND"
                  ? "bg-[#1E56D9] text-white"
                  : "bg-[#EFF4FF] text-[#1E56D9]"
            }`}
          >
            {selectedUserId === "ALL" ? (
              <Globe className="w-4 h-4" />
            ) : activeAccount?.accountType === "MULTI_AGENT_FUND" ? (
              <Bot className="w-4 h-4" />
            ) : (
              <User className="w-4 h-4" />
            )}
          </span>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-[13px] font-bold text-[#0F172A] truncate">
                {selectedUserId === "ALL"
                  ? "Toàn bộ Tài khoản Hệ thống"
                  : activeAccount?.displayName ?? "Đang tải tài khoản…"}
              </span>
              {activeAccount?.accountType === "MULTI_AGENT_FUND" && (
                <span className="px-1.5 py-0.5 rounded-[3px] bg-[#EFF4FF] border border-[#BFDBFE] text-[#1E56D9] font-mono text-[9.5px] font-bold shrink-0">
                  BOT MẶC ĐỊNH
                </span>
              )}
            </div>
            <div className="font-mono text-[10.5px] text-[#64748B] truncate">
              {selectedUserId === "ALL"
                ? `${totalSystemOrders.toLocaleString("vi-VN")} lệnh · ${totalSystemUsers.toLocaleString("vi-VN")} tài khoản`
                : activeAccount
                  ? `${activeAccount.emailMask} · ${activeAccount.ordersCount} lệnh · Vốn ${fmtVndShort(activeAccount.cashBalance)}`
                  : selectedUserId}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="hidden sm:inline-flex items-center gap-1 px-2 h-6 rounded-[4px] bg-[#F8FAFC] border border-[#E2E8F0] text-[11px] font-medium text-[#475569] group-hover:border-[#BFDBFE] group-hover:text-[#1E56D9]">
            <Search className="w-3 h-3" />
            Đổi / Tìm TK
          </span>
          <ChevronDown
            className={`w-4 h-4 text-[#64748B] transition-transform duration-150 ${
              open ? "rotate-180 text-[#1E56D9]" : ""
            }`}
          />
        </div>
      </button>

      {open &&
        coords &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            style={{
              position: "fixed",
              top: coords.top,
              left: coords.left,
              width: coords.width,
              zIndex: 9999,
            }}
            className="popover-enter bg-white/99 backdrop-blur-md border border-[#CBD5E1] rounded-[8px] shadow-[0_18px_42px_-10px_rgba(15,23,42,0.22),0_4px_10px_-2px_rgba(15,23,42,0.06)] overflow-hidden flex flex-col"
          >
            {/* Live Server + Client Search Input */}
            <div className="p-2.5 border-b border-[#E2E8F0] bg-[#F8FAFC] space-y-2">
              <div className="relative flex items-center">
                <Search className="w-3.5 h-3.5 text-[#1E56D9] absolute left-2.5" />
                <input
                  ref={inputRef}
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Tìm nhanh theo Tên, Email hoặc UUID (hỗ trợ hàng chục nghìn user)…"
                  className="w-full h-8.5 pl-8 pr-8 rounded-[5px] bg-white border border-[#CBD5E1] text-[12px] text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#1E56D9]"
                />
                {searching ? (
                  <Loader2 className="w-3.5 h-3.5 text-[#1E56D9] animate-spin absolute right-2.5" />
                ) : query ? (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("")
                      inputRef.current?.focus()
                    }}
                    className="absolute right-2.5 text-[#64748B] hover:text-[#0F172A]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                ) : null}
              </div>

              {/* Quick Segment Filter Pills */}
              <div className="flex items-center gap-1 text-[11px]">
                {(
                  [
                    { id: "ALL", label: "Mọi tài khoản" },
                    { id: "WITH_ORDERS", label: "Đã có lệnh" },
                    { id: "INVESTOR", label: "Nhà đầu tư" },
                    { id: "SYSTEM", label: "Bot & Replay" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setKindTab(tab.id)}
                    className={`px-2 py-1 rounded-[4px] font-medium transition-colors ${
                      kindTab === tab.id
                        ? "bg-[#1E56D9] text-white"
                        : "bg-white border border-[#E2E8F0] text-[#475569] hover:text-[#0F172A]"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Pinned Quick Shortcuts (Bot Default + System Aggregate) */}
            {!query.trim() && (
              <div className="p-1.5 border-b border-[#F1F5F9] bg-[#EFF4FF]/35 grid grid-cols-2 gap-1.5">
                {botAccount && (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectAccount(botAccount.userId)
                      setOpen(false)
                    }}
                    className={`px-2.5 py-1.5 rounded-[5px] border text-left flex items-center justify-between gap-1.5 transition-colors ${
                      selectedUserId === botAccount.userId
                        ? "bg-[#1E56D9] text-white border-[#1E56D9]"
                        : "bg-white text-[#0F172A] border-[#BFDBFE] hover:bg-[#EFF4FF]"
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold truncate">
                      <Bot className="w-3.5 h-3.5 shrink-0" />
                      {botAccount.displayName} (Mặc định)
                    </span>
                    <span className="font-mono text-[10px] opacity-85 shrink-0">
                      {botAccount.ordersCount} lệnh
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    onSelectAccount("ALL")
                    setOpen(false)
                  }}
                  className={`px-2.5 py-1.5 rounded-[5px] border text-left flex items-center justify-between gap-1.5 transition-colors ${
                    selectedUserId === "ALL"
                      ? "bg-[#1E56D9] text-white border-[#1E56D9]"
                      : "bg-white text-[#0F172A] border-[#E2E8F0] hover:bg-[#F8FAFC]"
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold truncate">
                    <Globe className="w-3.5 h-3.5 shrink-0" />
                    Gộp Toàn Hệ Thống
                  </span>
                  <span className="font-mono text-[10px] opacity-85 shrink-0">
                    {totalSystemOrders} lệnh
                  </span>
                </button>
              </div>
            )}

            {/* Virtual-Ready Scrollable Account Results */}
            <div className="max-h-[250px] overflow-y-auto p-1 space-y-0.5">
              {filteredList.length === 0 ? (
                <div className="py-8 text-center text-[12px] text-[#64748B]">
                  Không tìm thấy tài khoản nào khớp từ khóa &ldquo;{query}&rdquo;.
                </div>
              ) : (
                filteredList.map((acc) => {
                  const isSel = selectedUserId === acc.userId
                  return (
                    <button
                      key={acc.userId}
                      type="button"
                      onClick={() => {
                        onSelectAccount(acc.userId)
                        setOpen(false)
                      }}
                      className={`w-full px-2.5 py-2 rounded-[5px] flex items-center justify-between gap-2 text-left transition-colors ${
                        isSel
                          ? "bg-[#EFF4FF] text-[#1E56D9]"
                          : "hover:bg-[#F8FAFC] text-[#0F172A]"
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[12px] font-semibold truncate">
                            {acc.displayName}
                          </span>
                          {acc.accountType === "MULTI_AGENT_FUND" && (
                            <span className="px-1.5 py-0.5 rounded-[3px] bg-[#1E56D9] text-white font-mono text-[9.5px] font-bold shrink-0">
                              BOT 12 AGENTS
                            </span>
                          )}
                          {acc.accountType === "SYSTEM_REPLAY" && (
                            <span className="px-1.5 py-0.5 rounded-[3px] bg-[#F1F5F9] text-[#475569] border border-[#E2E8F0] font-mono text-[9.5px] shrink-0">
                              REPLAY
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[10.5px] text-[#64748B] truncate mt-0.5">
                          {acc.emailMask} · Vốn {fmtVndShort(acc.cashBalance)} · {acc.userId.slice(0, 8)}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span
                          className={`px-2 py-0.5 rounded-[4px] font-mono text-[10.5px] font-semibold border ${
                            acc.ordersCount > 0
                              ? "bg-[#EFF4FF] text-[#1E56D9] border-[#BFDBFE]"
                              : "bg-[#F8FAFC] text-[#64748B] border-[#E2E8F0]"
                          }`}
                        >
                          {acc.ordersCount} lệnh
                        </span>
                        {isSel && <Check className="w-3.5 h-3.5 text-[#1E56D9]" />}
                      </div>
                    </button>
                  )
                })
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}
