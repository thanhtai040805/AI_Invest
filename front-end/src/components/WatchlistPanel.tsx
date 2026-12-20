"use client"

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react"
import { ArrowUpRight, Plus, Search, Star, Trash2, X } from "lucide-react"
import { marketApi, workspaceApi } from "@/lib/api"
import { useResource } from "@/lib/api/use-resource"
import { useAuth } from "@/lib/auth"
import { buildSafeNextHref } from "@/lib/public-routes"
import { Link, useRouter } from "@/lib/router"
import { fmt } from "@/components/ui"

export interface WatchlistRecord {
  id: string
  name: string
  symbols: string[]
  createdAt: string
}

interface SnapshotQuoteRow {
  symbol?: string
  name?: string
  price?: number | null
  close?: number | null
  ref?: number | null
  ref_price?: number | null
  ceiling?: number | null
  floor?: number | null
  change_pct?: number | null
  changePercent?: number | null
  volume?: number | null
  sector?: string | null
}

function toVnd(raw: unknown): number {
  const n = Number(raw ?? 0)
  if (!Number.isFinite(n) || n <= 0) return 0
  return n < 500 ? Math.round(n * 1000) : Math.round(n)
}

function hoseToneClass(price: number, ref: number, ceiling: number, floor: number, changePct: number | null): string {
  if (ceiling > 0 && price >= ceiling) return "text-ceiling"
  if (floor > 0 && price <= floor) return "text-floor"
  if (ref > 0 && price === ref) return "text-ref"
  if (changePct != null) {
    if (changePct > 0.001) return "text-gain"
    if (changePct < -0.001) return "text-loss"
    return "text-ref"
  }
  return "text-ink"
}

export interface WatchlistPanelProps {
  /** Current symbol highlighted (e.g. on /trade) */
  activeSymbol?: string
  /** Optional click handler (if omitted, navigates to /trade?symbol=SYM) */
  onSelectSymbol?: (symbol: string) => void
  /** Compact mode for split terminal pane */
  compact?: boolean
}

export function WatchlistPanel({ activeSymbol, onSelectSymbol, compact = false }: WatchlistPanelProps) {
  const { authed, loading: authLoading } = useAuth()
  const { path, navigate } = useRouter()
  const listsRes = useResource<WatchlistRecord[]>(
    () => (authed ? workspaceApi.watchlists() : Promise.resolve([])),
    [authed],
  )
  const snapshotRes = useResource<{ stocks?: SnapshotQuoteRow[] }>(() => marketApi.snapshot(), [])

  const watchlists = useMemo(() => listsRes.data ?? [], [listsRes.data])
  const [selectedListId, setSelectedListId] = useState<string>("")
  const [creatingList, setCreatingList] = useState(false)
  const [newListName, setNewListName] = useState("")
  const [symbolQuery, setSymbolQuery] = useState("")
  const [searchHits, setSearchHits] = useState<Array<{ symbol: string; name?: string }>>([])
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<string | null>(null)

  const activeList = useMemo(() => {
    if (watchlists.length === 0) return null
    return watchlists.find((w) => w.id === selectedListId) ?? watchlists[0]
  }, [watchlists, selectedListId])

  useEffect(() => {
    if (!feedback) return
    const t = window.setTimeout(() => setFeedback(null), 3200)
    return () => window.clearTimeout(t)
  }, [feedback])

  useEffect(() => {
    const q = symbolQuery.trim()
    if (!q) {
      setSearchHits([])
      return
    }
    let cancelled = false
    const timer = window.setTimeout(() => {
      marketApi
        .search(q)
        .then((rows) => {
          if (cancelled) return
          const arr = Array.isArray(rows) ? rows : []
          setSearchHits(
            arr.slice(0, 6).map((r: { symbol?: string; name?: string }) => ({
              symbol: String(r.symbol || "").toUpperCase(),
              name: r.name,
            })),
          )
        })
        .catch(() => {
          if (!cancelled) setSearchHits([])
        })
    }, 180)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [symbolQuery])

  const quoteBySymbol = useMemo(() => {
    const map = new Map<string, SnapshotQuoteRow>()
    for (const row of snapshotRes.data?.stocks ?? []) {
      const sym = String(row.symbol || "").trim().toUpperCase()
      if (sym) map.set(sym, row)
    }
    return map
  }, [snapshotRes.data?.stocks])

  const handleCreateList = async (e: FormEvent) => {
    e.preventDefault()
    const clean = newListName.trim()
    if (!clean || busy) return
    setBusy(true)
    try {
      const initial = activeSymbol ? [activeSymbol.toUpperCase()] : []
      const created = await workspaceApi.createWatchlist(clean, initial)
      setSelectedListId(created.id)
      setNewListName("")
      setCreatingList(false)
      setFeedback(`Đã tạo danh sách "${clean}".`)
      void listsRes.reload()
    } catch {
      setFeedback("Không thể tạo danh sách theo dõi lúc này.")
    } finally {
      setBusy(false)
    }
  }

  const handleDeleteList = async (list: WatchlistRecord) => {
    if (busy) return
    setBusy(true)
    try {
      await workspaceApi.deleteWatchlist(list.id)
      if (selectedListId === list.id) setSelectedListId("")
      setFeedback(`Đã xóa danh sách "${list.name}".`)
      void listsRes.reload()
    } catch {
      setFeedback("Không thể xóa danh sách theo dõi.")
    } finally {
      setBusy(false)
    }
  }

  const handleAddSymbol = useCallback(
    async (rawSym: string) => {
      const sym = rawSym.trim().toUpperCase()
      if (!/^[A-Z0-9]{2,6}$/.test(sym) || busy) return
      setBusy(true)
      try {
        if (!activeList) {
          const created = await workspaceApi.createWatchlist("Theo dõi chính", [sym])
          setSelectedListId(created.id)
          setFeedback(`Đã tạo danh sách và thêm ${sym}.`)
        } else {
          const existing = activeList.symbols.map((s) => s.toUpperCase())
          if (existing.includes(sym)) {
            setFeedback(`${sym} đã có trong "${activeList.name}".`)
            return
          }
          await workspaceApi.updateWatchlist(activeList.id, {
            symbols: [...existing, sym],
          })
          setFeedback(`Đã thêm ${sym} vào "${activeList.name}".`)
        }
        setSymbolQuery("")
        setSearchHits([])
        void listsRes.reload()
      } catch {
        setFeedback(`Không thể thêm ${sym} vào danh sách.`)
      } finally {
        setBusy(false)
      }
    },
    [activeList, busy, listsRes],
  )

  const handleRemoveSymbol = async (sym: string) => {
    if (!activeList || busy) return
    setBusy(true)
    try {
      const next = activeList.symbols.filter((s) => s.toUpperCase() !== sym.toUpperCase())
      await workspaceApi.updateWatchlist(activeList.id, { symbols: next })
      setFeedback(`Đã gỡ ${sym} khỏi "${activeList.name}".`)
      void listsRes.reload()
    } catch {
      setFeedback(`Không thể gỡ ${sym}.`)
    } finally {
      setBusy(false)
    }
  }

  const openTicker = (sym: string) => {
    if (onSelectSymbol) onSelectSymbol(sym)
    else navigate(`/trade?symbol=${encodeURIComponent(sym)}`)
  }

  const symbols = activeList?.symbols ?? []

  if (!authLoading && !authed) {
    return (
      <section
        aria-label="Danh sách cổ phiếu theo dõi"
        className={`flex-1 min-h-0 flex flex-col items-center justify-center text-center px-6 py-16 bg-surface ${compact ? "" : "min-h-[420px]"}`}
      >
        <div className="max-w-md space-y-3">
          <div className="mx-auto grid h-11 w-11 place-items-center rounded-full border border-line bg-paper text-gold">
            <Star className="h-5 w-5" aria-hidden="true" />
          </div>
          <h2 className="text-[16px] font-semibold text-ink">
            Lưu danh sách cổ phiếu HOSE của riêng bạn
          </h2>
          <p className="text-[13px] leading-relaxed text-secondary">
            Đăng nhập tài khoản miễn phí để tạo nhiều nhóm theo dõi, nhận cảnh báo biến động và mở khóa 750.000 token AI phân tích BCTC mỗi tháng.
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
            <Link
              to={buildSafeNextHref("/signup", path)}
              className="btn-primary-tone inline-flex h-9 items-center rounded-[7px] px-4 text-[12.5px] font-semibold"
            >
              Tạo tài khoản miễn phí
            </Link>
            <Link
              to={buildSafeNextHref("/login", path)}
              className="inline-flex h-9 items-center rounded-[7px] border border-line-strong bg-paper px-4 text-[12.5px] font-medium text-ink hover:bg-soft transition-colors"
            >
              Đăng nhập
            </Link>
          </div>
        </div>
      </section>
    )
  }

  return (
    <section
      aria-label="Danh sách cổ phiếu theo dõi"
      className={`flex-1 min-h-0 flex flex-col bg-surface ${compact ? "" : "min-h-[460px]"}`}
    >
      {/* Top Watchlist Selector & Add Bar */}
      <div className="px-5 py-2.5 border-b border-line flex flex-wrap items-center justify-between gap-3 bg-paper/45 shrink-0">
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          {watchlists.map((wl) => {
            const isSel = activeList?.id === wl.id
            return (
              <button
                key={wl.id}
                type="button"
                onClick={() => setSelectedListId(wl.id)}
                className={`inline-flex items-center gap-1.5 h-7.5 rounded-[7px] border px-2.5 text-[12px] transition-colors ${
                  isSel
                    ? "border-ink bg-raised text-ink font-semibold"
                    : "border-line bg-surface text-secondary hover:border-line-strong hover:text-ink font-medium"
                }`}
              >
                <Star
                  className={`h-3 w-3 ${isSel ? "text-gold fill-gold" : "text-muted"}`}
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                <span className="max-w-[140px] truncate">{wl.name}</span>
                <span className="tnum font-mono text-[10.5px] text-muted">
                  {wl.symbols.length}
                </span>
              </button>
            )
          })}

          {!creatingList ? (
            <button
              type="button"
              onClick={() => setCreatingList(true)}
              className="inline-flex items-center gap-1 h-7.5 rounded-[7px] border border-dashed border-line-strong px-2.5 text-[12px] font-medium text-secondary hover:border-ink hover:text-ink transition-colors"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Danh sách mới</span>
            </button>
          ) : (
            <form onSubmit={(e) => void handleCreateList(e)} className="inline-flex items-center gap-1.5">
              <input
                type="text"
                autoFocus
                value={newListName}
                onChange={(e) => setNewListName(e.target.value)}
                placeholder="VD: Chờ mua, Ngân hàng…"
                maxLength={60}
                className="h-7.5 w-44 rounded-[6px] border border-mineral bg-surface px-2.5 text-[12px] text-ink placeholder:text-muted focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy || !newListName.trim()}
                className="btn-primary-tone h-7.5 rounded-[6px] px-2.5 text-[11.5px] font-semibold disabled:opacity-45"
              >
                Tạo
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatingList(false)
                  setNewListName("")
                }}
                aria-label="Hủy tạo danh sách"
                className="grid h-7.5 w-7.5 place-items-center rounded-[6px] text-muted hover:bg-soft hover:text-ink"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </form>
          )}
        </div>

        {/* Add Symbol Input + Delete active list */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted"
              aria-hidden="true"
            />
            <input
              type="text"
              value={symbolQuery}
              onChange={(e) => setSymbolQuery(e.target.value.toUpperCase())}
              onKeyDown={(e) => {
                if (e.key === "Enter" && symbolQuery.trim()) {
                  e.preventDefault()
                  void handleAddSymbol(searchHits[0]?.symbol || symbolQuery)
                }
              }}
              placeholder="Thêm mã CP (VD: FPT)…"
              aria-label="Tìm và thêm mã cổ phiếu vào danh sách theo dõi"
              className="h-7.5 w-48 sm:w-56 rounded-[6px] border border-line bg-surface pl-8 pr-2.5 font-mono text-[12px] text-ink placeholder:font-sans placeholder:text-muted focus:border-mineral focus:outline-none"
            />
            {searchHits.length > 0 && (
              <div className="popover-enter absolute right-0 top-full mt-1 w-64 rounded-[9px] border border-line-strong bg-surface shadow-xl shadow-black/20 z-30 py-1">
                {searchHits.map((hit) => (
                  <button
                    key={hit.symbol}
                    type="button"
                    onClick={() => void handleAddSymbol(hit.symbol)}
                    className="w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left hover:bg-soft transition-colors"
                  >
                    <span className="font-mono text-[12px] font-bold text-ink">{hit.symbol}</span>
                    <span className="text-[11px] text-secondary truncate flex-1">{hit.name || ""}</span>
                    <Plus className="h-3.5 w-3.5 text-mineral shrink-0" aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}
          </div>

          {activeList && watchlists.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDeleteList(activeList)}
              title={`Xóa danh sách "${activeList.name}"`}
              aria-label={`Xóa danh sách ${activeList.name}`}
              className="grid h-7.5 w-7.5 place-items-center rounded-[6px] border border-line text-muted hover:border-loss/40 hover:bg-loss/10 hover:text-loss transition-colors"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          aria-live="polite"
          className="px-5 py-1.5 border-b border-line bg-soft/65 text-[12px] text-ink-2 shrink-0"
        >
          {feedback}
        </div>
      )}

      {/* Watchlist Table */}
      <div className="flex-1 min-h-0 overflow-auto">
        {listsRes.loading && watchlists.length === 0 ? (
          <div className="p-5 space-y-2.5">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-10 rounded bg-soft relative overflow-hidden">
                <span className="skeleton-shimmer" />
              </div>
            ))}
          </div>
        ) : symbols.length === 0 ? (
          <div className="px-6 py-12 text-center space-y-2">
            <p className="text-[13.5px] font-semibold text-ink">
              {activeList
                ? `Danh sách "${activeList.name}" chưa có mã nào`
                : "Chưa có danh sách theo dõi nào"}
            </p>
            <p className="text-[12px] text-secondary max-w-sm mx-auto">
              Gõ mã cổ phiếu HOSE ở ô phía trên để gom các mã quan tâm và theo dõi giá trực tiếp.
            </p>
            <div className="pt-2 flex flex-wrap justify-center gap-1.5">
              {["FPT", "HPG", "MBB", "VCB", "MWG"].map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => void handleAddSymbol(sym)}
                  className="inline-flex items-center gap-1 rounded-[6px] border border-line bg-surface px-2.5 py-1 font-mono text-[11.5px] font-semibold text-ink hover:border-mineral hover:text-mineral transition-colors"
                >
                  <Plus className="h-3 w-3" aria-hidden="true" />
                  {sym}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <table className="w-full border-separate border-spacing-0 text-[12.5px]">
            <thead>
              <tr className="bg-soft text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted">
                <th className="sticky top-0 z-10 bg-soft border-b border-line py-2.5 pl-5 pr-3 text-left">
                  Mã CP
                </th>
                <th className="sticky top-0 z-10 bg-soft border-b border-line py-2.5 px-3 text-right">
                  Giá khớp
                </th>
                <th className="sticky top-0 z-10 bg-soft border-b border-line py-2.5 px-3 text-right">
                  Biến động
                </th>
                <th className="sticky top-0 z-10 bg-soft border-b border-line py-2.5 px-3 text-right hidden sm:table-cell">
                  Tham chiếu
                </th>
                <th className="sticky top-0 z-10 bg-soft border-b border-line py-2.5 px-3 text-right hidden md:table-cell">
                  Khối lượng
                </th>
                <th className="sticky top-0 z-10 bg-soft border-b border-line py-2.5 pr-5 pl-3 text-right">
                  Thao tác
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {symbols.map((rawSym) => {
                const sym = rawSym.toUpperCase()
                const q = quoteBySymbol.get(sym)
                const price = toVnd(q?.price ?? q?.close)
                const ref = toVnd(q?.ref ?? q?.ref_price)
                const ceiling = toVnd(q?.ceiling)
                const floor = toVnd(q?.floor)
                const pct =
                  typeof q?.change_pct === "number"
                    ? q.change_pct
                    : typeof q?.changePercent === "number"
                      ? q.changePercent
                      : ref > 0 && price > 0
                        ? ((price - ref) / ref) * 100
                        : null
                const vol = Number(q?.volume ?? 0)
                const tone = hoseToneClass(price, ref, ceiling, floor, pct)
                const isActive = activeSymbol?.toUpperCase() === sym

                return (
                  <tr
                    key={sym}
                    onClick={() => openTicker(sym)}
                    className={`cursor-pointer transition-colors ${
                      isActive ? "bg-mineral/[0.08]" : "hover:bg-soft/65"
                    }`}
                  >
                    <td className="border-b border-line/70 py-2.5 pl-5 pr-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-[13px] font-bold text-ink">{sym}</span>
                        {isActive && (
                          <span className="rounded bg-mineral/15 px-1.5 py-0.25 text-[10px] font-medium text-mineral">
                            Đang xem
                          </span>
                        )}
                      </div>
                      {q?.name && (
                        <div className="text-[11px] text-muted truncate max-w-[200px]">{q.name}</div>
                      )}
                    </td>
                    <td className={`border-b border-line/70 py-2.5 px-3 text-right font-mono font-semibold tnum ${tone}`}>
                      {price > 0 ? fmt(price) : "—"}
                    </td>
                    <td className={`border-b border-line/70 py-2.5 px-3 text-right font-mono font-medium tnum ${tone}`}>
                      {pct != null
                        ? `${pct > 0 ? "+" : ""}${pct.toFixed(2).replace(".", ",")}%`
                        : "—"}
                    </td>
                    <td className="border-b border-line/70 py-2.5 px-3 text-right font-mono text-ref tnum hidden sm:table-cell">
                      {ref > 0 ? fmt(ref) : "—"}
                    </td>
                    <td className="border-b border-line/70 py-2.5 px-3 text-right font-mono text-secondary tnum hidden md:table-cell">
                      {vol > 0 ? fmt(Math.round(vol)) : "—"}
                    </td>
                    <td
                      className="border-b border-line/70 py-2.5 pr-5 pl-3 text-right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openTicker(sym)}
                          title={`Mở biểu đồ & đặt lệnh ${sym}`}
                          className="inline-flex items-center gap-1 rounded-[6px] border border-line px-2 py-1 text-[11px] font-medium text-ink-2 hover:border-ink hover:text-ink transition-colors"
                        >
                          <span>Giao dịch</span>
                          <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveSymbol(sym)}
                          title={`Gỡ ${sym}`}
                          aria-label={`Gỡ ${sym} khỏi danh sách theo dõi`}
                          className="grid h-6.5 w-6.5 place-items-center rounded-[6px] text-muted hover:bg-loss/10 hover:text-loss transition-colors"
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  )
}
