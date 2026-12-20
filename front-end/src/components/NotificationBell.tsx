"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import {
  ArrowLeftRight,
  Bell,
  CheckCheck,
  Cpu,
  CreditCard,
  MessageSquare,
  RefreshCw,
  X,
} from "lucide-react"
import { useAuth } from "@/lib/auth"
import { useRouter } from "@/lib/router"
import { getSocket } from "@/lib/socket"
import { tokenStore } from "@/lib/api/client"
import {
  notificationsApi,
  type NotificationCategory,
  type NotificationFilterCategory,
  type NotificationItem,
} from "@/lib/api/notifications"

const CATEGORY_TABS: Array<{ id: NotificationFilterCategory; label: string }> = [
  { id: "ALL", label: "Tất cả" },
  { id: "TRADE", label: "Giao dịch" },
  { id: "COMMUNITY", label: "Cộng đồng" },
  { id: "BILLING", label: "Gói cước" },
  { id: "SYSTEM", label: "Hệ thống" },
]

function formatRelativeTimeVi(iso: string): string {
  const ts = new Date(iso).getTime()
  if (!Number.isFinite(ts)) return ""
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (diffSec < 45) return "Vừa xong"
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `${diffMin} phút trước`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `${diffHr} giờ trước`
  const diffDay = Math.floor(diffHr / 24)
  if (diffDay === 1) return "Hôm qua"
  if (diffDay < 7) return `${diffDay} ngày trước`
  return new Date(ts).toLocaleDateString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
  })
}

function CategoryIcon({ category, type }: { category: NotificationCategory; type: string }) {
  if (category === "TRADE") {
    const isCancel = type === "ORDER_CANCELLED"
    return (
      <span
        className={`grid h-8 w-8 shrink-0 place-items-center rounded-[8px] border ${
          isCancel
            ? "border-warning/25 bg-warning/10 text-warning"
            : "border-gain/25 bg-gain/10 text-gain"
        }`}
      >
        <ArrowLeftRight className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
      </span>
    )
  }
  if (category === "COMMUNITY") {
    return (
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] border border-mineral/25 bg-mineral/10 text-mineral">
        <MessageSquare className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
      </span>
    )
  }
  if (category === "BILLING") {
    return (
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] border border-gold/25 bg-gold/10 text-gold">
        <CreditCard className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
      </span>
    )
  }
  return (
    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] border border-teal/25 bg-teal/10 text-teal">
      <Cpu className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
    </span>
  )
}

const EMPTY_COUNTS: Record<NotificationFilterCategory, number> = {
  ALL: 0,
  TRADE: 0,
  COMMUNITY: 0,
  BILLING: 0,
  SYSTEM: 0,
}

export function NotificationBell() {
  const { user } = useAuth()
  const { navigate } = useRouter()

  const [open, setOpen] = useState(false)
  const [category, setCategory] = useState<NotificationFilterCategory>("ALL")
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [items, setItems] = useState<NotificationItem[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [categoryCounts, setCategoryCounts] =
    useState<Record<NotificationFilterCategory, number>>(EMPTY_COUNTS)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [liveToast, setLiveToast] = useState<NotificationItem | null>(null)

  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const tabListRef = useRef<HTMLDivElement>(null)
  const toastTimerRef = useRef<number | null>(null)
  const openRef = useRef(open)

  useEffect(() => {
    openRef.current = open
  }, [open])

  const loadUnreadSummary = useCallback(async () => {
    if (!user?.id) return
    try {
      const summary = await notificationsApi.unreadCount()
      setUnreadCount(summary.unreadCount)
      setCategoryCounts({ ...EMPTY_COUNTS, ...summary.categoryCounts })
    } catch {
      // Quietly tolerate transient network error on background poll
    }
  }, [user?.id])

  const loadNotifications = useCallback(
    async (opts?: { append?: boolean; cursor?: string }) => {
      if (!user?.id) return
      const isAppend = Boolean(opts?.append && opts?.cursor)
      if (isAppend) setLoadingMore(true)
      else setLoading(true)
      setError(null)
      try {
        const res = await notificationsApi.list({
          category,
          unreadOnly,
          limit: 20,
          cursor: opts?.cursor,
        })
        setItems((prev) => {
          if (!isAppend) return res.items
          const seen = new Set(prev.map((p) => p.id))
          return [...prev, ...res.items.filter((it) => !seen.has(it.id))]
        })
        setUnreadCount(res.unreadCount)
        setCategoryCounts({ ...EMPTY_COUNTS, ...res.categoryCounts })
        setNextCursor(res.nextCursor)
      } catch (err: unknown) {
        const msg =
          err && typeof err === "object" && "message" in err && typeof err.message === "string"
            ? err.message
            : "Không thể tải danh sách thông báo."
        setError(msg)
      } finally {
        setLoading(false)
        setLoadingMore(false)
      }
    },
    [user?.id, category, unreadOnly],
  )

  // Initial unread summary + lightweight safety resync (Socket.IO pushes live updates in real time)
  useEffect(() => {
    if (!user?.id) return
    let lastVisFetch = Date.now()
    void loadUnreadSummary()
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        lastVisFetch = Date.now()
        void loadUnreadSummary()
      }
    }, 180_000)
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastVisFetch > 30_000) {
        lastVisFetch = Date.now()
        void loadUnreadSummary()
      }
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [user?.id, loadUnreadSummary])

  // Realtime Socket.IO listener for instant notifications
  useEffect(() => {
    if (!user?.id) return
    const socket = getSocket()
    const subscribe = () => {
      const token = tokenStore.get()
      if (token) socket.emit("subscribe:notifications", token)
    }
    if (socket.connected) subscribe()
    else socket.connect()

    const onNotification = (incoming: NotificationItem) => {
      if (!incoming || !incoming.id) return
      setUnreadCount((c) => c + 1)
      setCategoryCounts((prev) => ({
        ...prev,
        ALL: prev.ALL + 1,
        [incoming.category]: (prev[incoming.category] ?? 0) + 1,
      }))
      setItems((prev) => {
        if (prev.some((p) => p.id === incoming.id)) return prev
        return [incoming, ...prev]
      })
      if (!openRef.current) {
        setLiveToast(incoming)
        if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
        toastTimerRef.current = window.setTimeout(() => {
          setLiveToast(null)
          toastTimerRef.current = null
        }, 5500)
      }
    }

    socket.on("connect", subscribe)
    socket.on("notification:new", onNotification)
    return () => {
      socket.off("connect", subscribe)
      socket.off("notification:new", onNotification)
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current)
    }
  }, [user?.id])

  // Fetch full list whenever popover opens or filter changes
  useEffect(() => {
    if (!open || !user?.id) return
    void loadNotifications()
  }, [open, user?.id, loadNotifications])

  // Translate vertical mouse-wheel scrolling to horizontal scroll on narrow screens without passive warning
  useEffect(() => {
    if (!open) return
    const el = tabListRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth > el.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault()
        el.scrollLeft += e.deltaY
      }
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => el.removeEventListener("wheel", onWheel)
  }, [open])

  // Light dismiss on outside click & Escape with focus return
  useEffect(() => {
    if (!open) return
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        setOpen(false)
        triggerRef.current?.focus()
      }
    }
    document.addEventListener("mousedown", onDocClick)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("mousedown", onDocClick)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [open])

  const handleOpenNotification = async (item: NotificationItem) => {
    if (!item.readAt) {
      const nowIso = new Date().toISOString()
      setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, readAt: nowIso } : it)))
      setUnreadCount((c) => Math.max(0, c - 1))
      setCategoryCounts((prev) => ({
        ...prev,
        ALL: Math.max(0, prev.ALL - 1),
        [item.category]: Math.max(0, (prev[item.category] ?? 0) - 1),
      }))
      void notificationsApi.markRead(item.id).catch(() => void loadUnreadSummary())
    }
    setOpen(false)
    setLiveToast(null)
    if (item.link) {
      navigate(item.link)
    }
  }

  const handleMarkAllRead = async () => {
    if (unreadCount === 0) return
    const nowIso = new Date().toISOString()
    setItems((prev) =>
      prev.map((it) =>
        category === "ALL" || it.category === category ? { ...it, readAt: it.readAt ?? nowIso } : it,
      ),
    )
    try {
      const res = await notificationsApi.markAllRead(category)
      setUnreadCount(res.unreadCount)
      void loadUnreadSummary()
    } catch {
      void loadNotifications()
    }
  }

  const handleDelete = async (e: React.MouseEvent, item: NotificationItem) => {
    e.stopPropagation()
    setItems((prev) => prev.filter((it) => it.id !== item.id))
    if (!item.readAt) {
      setUnreadCount((c) => Math.max(0, c - 1))
      setCategoryCounts((prev) => ({
        ...prev,
        ALL: Math.max(0, prev.ALL - 1),
        [item.category]: Math.max(0, (prev[item.category] ?? 0) - 1),
      }))
    }
    try {
      const res = await notificationsApi.remove(item.id)
      setUnreadCount(res.unreadCount)
    } catch {
      void loadNotifications()
    }
  }

  if (!user) return null

  const badgeText = unreadCount > 99 ? "99+" : String(unreadCount)

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          setLiveToast(null)
          setOpen((v) => !v)
        }}
        aria-label={unreadCount > 0 ? `Thông báo (${unreadCount} chưa đọc)` : "Thông báo"}
        aria-expanded={open}
        className={`relative grid h-8 w-8 place-items-center rounded-full border transition-[background-color,border-color,color,transform] duration-[120ms] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-mineral ${
          open
            ? "border-ink/45 bg-raised text-ink"
            : "border-line-strong bg-soft text-ink hover:border-ink/40 hover:bg-raised"
        }`}
      >
        <Bell className="h-[15px] w-[15px]" strokeWidth={1.85} aria-hidden="true" />
        {unreadCount > 0 && (
          <span
            aria-hidden="true"
            className="tnum font-mono absolute -top-1 -right-1 min-w-[17px] h-[17px] px-1 rounded-full bg-loss text-white text-[9.5px] font-bold leading-none grid place-items-center ring-2 ring-surface"
          >
            {badgeText}
          </span>
        )}
      </button>

      {open && (
        <section
          aria-label="Trung tâm thông báo"
          className="popover-enter origin-top-right fixed sm:absolute right-3 sm:right-0 top-[54px] sm:top-auto sm:mt-2 w-[calc(100vw-24px)] sm:w-[432px] rounded-[12px] border border-line-strong bg-surface shadow-2xl shadow-black/25 z-50 overflow-hidden flex flex-col"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-line">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="text-[13.5px] font-semibold text-ink tracking-tight whitespace-nowrap">Thông báo</h2>
              {unreadCount > 0 && (
                <span className="tnum font-mono rounded-full bg-soft border border-line px-2 py-0.5 text-[10.5px] font-medium text-ink whitespace-nowrap">
                  {unreadCount} mới
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setUnreadOnly((v) => !v)}
                aria-pressed={unreadOnly}
                className={`rounded-full px-2 py-0.5 text-[11px] font-medium border transition-colors whitespace-nowrap ${
                  unreadOnly
                    ? "border-mineral/45 bg-mineral/12 text-mineral"
                    : "border-line bg-paper text-secondary hover:text-ink"
                }`}
              >
                Chưa đọc
              </button>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleMarkAllRead()}
                  title="Đánh dấu tất cả đã đọc"
                  aria-label="Đánh dấu tất cả đã đọc"
                  className="inline-flex items-center gap-1 rounded-[7px] px-2 py-1 text-[11.5px] font-medium text-mineral hover:bg-soft transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-mineral"
                >
                  <CheckCheck className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} aria-hidden="true" />
                  <span className="hidden sm:inline">Đọc tất cả</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setOpen(false)
                  triggerRef.current?.focus()
                }}
                aria-label="Đóng thông báo"
                className="grid h-7 w-7 place-items-center rounded-[7px] text-secondary hover:bg-soft hover:text-ink transition-colors"
              >
                <X className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Full-width category tabs (all 5 fit cleanly; mouse-wheel translates horizontally on narrow screens) */}
          <div className="border-b border-line bg-paper/55">
            <div
              ref={tabListRef}
              role="tablist"
              aria-label="Lọc nhóm thông báo"
              className="flex items-center justify-between gap-2.5 sm:gap-3.5 px-3.5 overflow-x-auto touch-pan-x scroll-smooth no-scrollbar"
            >
              {CATEGORY_TABS.map((tab) => {
                const active = category === tab.id
                const count = categoryCounts[tab.id] ?? 0
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={(e) => {
                      setCategory(tab.id)
                      e.currentTarget.scrollIntoView({
                        behavior: "smooth",
                        block: "nearest",
                        inline: "nearest",
                      })
                    }}
                    className={`relative shrink-0 py-2.5 text-[11.5px] sm:text-[12px] whitespace-nowrap transition-colors flex items-center gap-1 ${
                      active
                        ? "font-semibold text-ink after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-ink"
                        : "font-medium text-secondary hover:text-ink"
                    }`}
                  >
                    <span>{tab.label}</span>
                    {count > 0 && tab.id !== "ALL" && (
                      <span className="tnum font-mono text-[10px] text-mineral font-semibold">
                        {count}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          </div>

          {/* List body */}
          <div className="max-h-[420px] overflow-y-auto overscroll-contain">
            {loading && items.length === 0 ? (
              <div className="p-3.5 space-y-3" role="status" aria-label="Đang tải thông báo">
                {[1, 2, 3].map((idx) => (
                  <div key={idx} className="flex items-start gap-3">
                    <div className="h-8 w-8 rounded-[8px] bg-soft shrink-0 relative overflow-hidden">
                      <span className="skeleton-shimmer" />
                    </div>
                    <div className="flex-1 space-y-2">
                      <div className="h-3.5 w-3/4 rounded bg-soft relative overflow-hidden">
                        <span className="skeleton-shimmer" />
                      </div>
                      <div className="h-3 w-full rounded bg-soft relative overflow-hidden">
                        <span className="skeleton-shimmer" />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : error ? (
              <div className="px-5 py-10 text-center space-y-2.5">
                <p className="text-[12.5px] text-loss">{error}</p>
                <button
                  type="button"
                  onClick={() => void loadNotifications()}
                  className="inline-flex items-center gap-1.5 rounded-[7px] border border-line-strong bg-soft px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-raised transition-colors"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Thử lại</span>
                </button>
              </div>
            ) : items.length === 0 ? (
              <div className="px-6 py-11 text-center space-y-1.5">
                <div className="mx-auto grid h-10 w-10 place-items-center rounded-full bg-soft border border-line text-muted mb-2">
                  <Bell className="h-4.5 w-4.5" strokeWidth={1.6} aria-hidden="true" />
                </div>
                <p className="text-[13px] font-medium text-ink">
                  {unreadOnly ? "Không còn thông báo chưa đọc" : "Chưa có thông báo nào"}
                </p>
                <p className="text-[12px] text-secondary leading-relaxed">
                  Lệnh khớp T+2.5, tương tác cộng đồng, cập nhật gói cước và phiên AI War Room mới sẽ xuất hiện tại đây.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {items.map((item) => {
                  const isUnread = !item.readAt
                  return (
                    <li key={item.id} className="group relative">
                      <div
                        role="button"
                        tabIndex={0}
                        onClick={() => void handleOpenNotification(item)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault()
                            void handleOpenNotification(item)
                          }
                        }}
                        className={`flex items-start gap-3 px-4 py-3 text-left transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-mineral ${
                          isUnread
                            ? "bg-mineral/[0.045] hover:bg-mineral/[0.08]"
                            : "bg-surface hover:bg-soft/75"
                        }`}
                      >
                        <CategoryIcon category={item.category} type={item.type} />
                        <div className="min-w-0 flex-1 pr-5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {isUnread && (
                              <span
                                aria-label="Chưa đọc"
                                className="h-1.5 w-1.5 rounded-full bg-mineral shrink-0"
                              />
                            )}
                            <span
                              className={`text-[12.5px] leading-snug ${
                                isUnread ? "font-semibold text-ink" : "font-medium text-ink-2"
                              }`}
                            >
                              {item.title}
                            </span>
                            {item.symbol && (
                              <span className="font-mono text-[10.5px] font-semibold px-1.5 py-0.25 rounded bg-soft border border-line text-mineral shrink-0">
                                {item.symbol}
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-[12px] text-secondary leading-relaxed line-clamp-2">
                            {item.body}
                          </p>
                          <div className="mt-1 flex items-center gap-2 text-[11px] text-muted">
                            <span className="tnum">{formatRelativeTimeVi(item.createdAt)}</span>
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => void handleDelete(e, item)}
                        aria-label={`Xóa thông báo: ${item.title}`}
                        className="absolute top-2.5 right-2.5 grid h-6 w-6 place-items-center rounded-[6px] text-muted hover:bg-raised hover:text-ink transition-opacity opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 focus-visible:opacity-100"
                      >
                        <X className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}

            {nextCursor && (
              <div className="border-t border-line p-2.5 text-center bg-paper/45">
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void loadNotifications({ append: true, cursor: nextCursor })}
                  className="w-full rounded-[7px] py-1.5 text-[12px] font-medium text-mineral hover:bg-soft transition-colors disabled:opacity-50"
                >
                  {loadingMore ? "Đang tải thêm…" : "Xem thông báo cũ hơn"}
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Non-intrusive live toast when a real-time notification arrives while closed */}
      {typeof document !== "undefined" &&
        liveToast &&
        !open &&
        createPortal(
          <div
            role="status"
            aria-live="polite"
            className="popover-enter fixed bottom-4 right-4 z-[85] w-[340px] max-w-[calc(100vw-32px)] rounded-[11px] border border-line-strong bg-surface p-3.5 shadow-2xl shadow-black/30 flex items-start gap-3"
          >
            <CategoryIcon category={liveToast.category} type={liveToast.type} />
            <button
              type="button"
              onClick={() => void handleOpenNotification(liveToast)}
              className="min-w-0 flex-1 text-left"
            >
              <div className="text-[12.5px] font-semibold text-ink leading-snug line-clamp-1">
                {liveToast.title}
              </div>
              <p className="mt-0.5 text-[11.5px] text-secondary leading-relaxed line-clamp-2">
                {liveToast.body}
              </p>
            </button>
            <button
              type="button"
              onClick={() => setLiveToast(null)}
              aria-label="Đóng thông báo nhanh"
              className="grid h-6 w-6 shrink-0 place-items-center rounded-[6px] text-muted hover:bg-soft hover:text-ink"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>,
          document.body,
        )}
    </div>
  )
}
