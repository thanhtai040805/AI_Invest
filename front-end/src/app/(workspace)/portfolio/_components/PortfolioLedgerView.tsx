"use client"

import React, { useEffect, useMemo, useRef, useState } from "react"
import { ArrowUpDown, Download, Search, X } from "lucide-react"
import { Link } from "@/lib/router"
import { formatShortSectorName } from "@/lib/sector-weights"
import {
  buildOrdersCsv,
  fmtFullDate,
  fmtNumberVi,
  fmtVietnamDateTime,
  fmtVnd,
  shortVnd,
  signedPctVi,
  signedVnd,
  type ClosedStockTrade,
  type NormalizedOrder,
} from "@/lib/portfolio-analytics"

type OrderSortKey = "date" | "symbol" | "quantity" | "price" | "totalValue"

export interface PortfolioLedgerViewProps {
  orders: NormalizedOrder[]
  closedTrades: ClosedStockTrade[]
  asOfDate?: string
  selectedSector: string | null
  onSelectSector: (code: string | null) => void
  onSelectTradeForAudit: (trade: ClosedStockTrade) => void
  onNotify: (msg: string) => void
}

function compactOrderTypeCode(rawType: string): string {
  const t = String(rawType || "LO").toUpperCase()
  if (t === "REPLAY_MARKET" || t === "MARKET" || t === "MP") return "MP"
  if (t === "REPLAY_LIMIT" || t === "LIMIT" || t === "LO") return "LO"
  return t
}

export function PortfolioLedgerView({
  orders,
  closedTrades,
  asOfDate,
  selectedSector,
  onSelectSector,
  onSelectTradeForAudit,
  onNotify,
}: PortfolioLedgerViewProps) {
  const [filterMode, setFilterMode] = useState<"ALL" | "OPEN" | "BUY" | "SELL">("ALL")
  const [search, setSearch] = useState("")
  const [visibleLimit, setVisibleLimit] = useState(30)
  const [sortKey, setSortKey] = useState<OrderSortKey>("date")
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc")

  const openCount = useMemo(() => orders.filter((o) => o.statusMeta.isOpen).length, [orders])
  const buyCount = useMemo(() => orders.filter((o) => o.side === "BUY").length, [orders])
  const sellCount = useMemo(() => orders.filter((o) => o.side === "SELL").length, [orders])

  const closedBySym = useMemo(() => {
    const map = new Map<string, ClosedStockTrade>()
    for (const c of closedTrades) map.set(c.sym, c)
    return map
  }, [closedTrades])

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase()
    const base = orders.filter((ord) => {
      if (selectedSector && ord.sectorCode !== selectedSector) return false
      if (filterMode === "OPEN" && !ord.statusMeta.isOpen) return false
      if (filterMode === "BUY" && ord.side !== "BUY") return false
      if (filterMode === "SELL" && ord.side !== "SELL") return false
      if (q && !ord.symbol.toLowerCase().includes(q) && !ord.sectorLabel.toLowerCase().includes(q)) {
        return false
      }
      return true
    })

    return base.toSorted((a, b) => {
      const mul = sortDir === "asc" ? 1 : -1
      if (sortKey === "symbol") return a.symbol.localeCompare(b.symbol) * mul
      if (sortKey === "date") {
        const ad = a.executedAt || a.createdAt || ""
        const bd = b.executedAt || b.createdAt || ""
        return ad.localeCompare(bd) * mul
      }
      return (a[sortKey] - b[sortKey]) * mul
    })
  }, [orders, selectedSector, filterMode, search, sortKey, sortDir])

  const toggleSort = (key: OrderSortKey) => {
    if (sortKey === key) setSortDir((d) => (d === "desc" ? "asc" : "desc"))
    else {
      setSortKey(key)
      setSortDir(key === "symbol" ? "asc" : "desc")
    }
  }

  const handleExportCsv = () => {
    if (filteredOrders.length === 0) return
    const csv = buildOrdersCsv(filteredOrders)
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `so-lenh-danh-muc-${asOfDate || "ca-nhan"}.csv`
    a.click()
    URL.revokeObjectURL(url)
    onNotify(`Đã xuất ${filteredOrders.length} lệnh đang hiển thị ra tệp CSV.`)
  }

  return (
    <section aria-label="Sổ khớp lệnh chi tiết" className="bg-[var(--color-surface)]">
      {/* 44px Filter & Export Bar */}
      <div className="min-h-[44px] px-5 border-b border-[var(--color-line)] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4 h-11 overflow-x-auto no-scrollbar">
          <div role="tablist" aria-label="Lọc chiều và trạng thái lệnh" className="flex items-center gap-4 h-full">
            {(
              [
                { id: "ALL", label: `Tất cả (${orders.length})` },
                { id: "OPEN", label: `Chờ khớp (${openCount})` },
                { id: "BUY", label: `Mua (${buyCount})` },
                { id: "SELL", label: `Bán (${sellCount})` },
              ] as const
            ).map((tab) => {
              const active = filterMode === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setFilterMode(tab.id)
                    setVisibleLimit(30)
                  }}
                  className={`relative h-full inline-flex items-center text-[12px] whitespace-nowrap transition-colors ${
                    active
                      ? "font-semibold text-[var(--color-ink)] after:absolute after:inset-x-0 after:bottom-0 after:h-[2px] after:bg-[var(--color-ink)]"
                      : "font-medium text-[var(--color-muted)] hover:text-[var(--color-ink)]"
                  }`}
                >
                  {tab.label}
                </button>
              )
            })}
          </div>

          {selectedSector && (
            <button
              type="button"
              onClick={() => onSelectSector(null)}
              className="inline-flex items-center gap-1 rounded-[5px] bg-[var(--color-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--color-ink)] hover:bg-[var(--color-line)] transition-colors whitespace-nowrap"
            >
              <span>Ngành: {formatShortSectorName(selectedSector)}</span>
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 py-1.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[var(--color-muted)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setVisibleLimit(30)
              }}
              placeholder="Tìm mã, ngành…"
              aria-label="Tìm lệnh theo mã cổ phiếu hoặc ngành"
              className="h-7 w-[170px] rounded-[6px] border border-[var(--color-line)] bg-[var(--color-paper)]/55 pl-8 pr-6 text-[11.5px] text-[var(--color-ink)] placeholder:text-[var(--color-muted)] focus:border-[var(--color-ink)] focus:bg-[var(--color-surface)] focus:outline-none focus-visible:ring-1 focus-visible:ring-[var(--color-ink)]/30"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Xóa từ khóa tìm kiếm"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--color-muted)] hover:text-[var(--color-ink)]"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={filteredOrders.length === 0}
            onClick={handleExportCsv}
            title="Xuất đúng danh sách lệnh đang lọc ra tệp CSV"
            className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-[var(--color-line)] px-2.5 text-[11.5px] font-medium text-[var(--color-ink-2)] hover:border-[var(--color-ink)] hover:text-[var(--color-ink)] disabled:opacity-40 transition-colors whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Xuất CSV ({filteredOrders.length})</span>
          </button>
        </div>
      </div>

      {/* Editorial Order Ledger Table */}
      {filteredOrders.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-[12px]">
            <thead className="border-b border-[var(--color-line)] text-[10px] font-mono uppercase tracking-[0.06em] text-[var(--color-muted)] whitespace-nowrap">
              <tr>
                <th className="py-2.5 pl-5 pr-3 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("date")}
                    className={`inline-flex items-center gap-1 hover:text-[var(--color-ink)] ${
                      sortKey === "date" ? "text-[var(--color-ink)] font-semibold" : ""
                    }`}
                  >
                    <span>Thời gian</span>
                    <ArrowUpDown className="h-3 w-3 opacity-55" />
                  </button>
                </th>
                <th className="px-3 py-2.5 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("symbol")}
                    className={`inline-flex items-center gap-1 hover:text-[var(--color-ink)] ${
                      sortKey === "symbol" ? "text-[var(--color-ink)] font-semibold" : ""
                    }`}
                  >
                    <span>Mã · Ngành</span>
                    <ArrowUpDown className="h-3 w-3 opacity-55" />
                  </button>
                </th>
                <th className="px-3 py-2.5 font-medium">Lệnh</th>
                <th className="px-3 py-2.5 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("quantity")}
                    className={`inline-flex items-center gap-1 hover:text-[var(--color-ink)] ${
                      sortKey === "quantity" ? "text-[var(--color-ink)] font-semibold" : ""
                    }`}
                  >
                    <span>Khớp / Đặt</span>
                    <ArrowUpDown className="h-3 w-3 opacity-55" />
                  </button>
                </th>
                <th className="px-3 py-2.5 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("price")}
                    className={`inline-flex items-center gap-1 hover:text-[var(--color-ink)] ${
                      sortKey === "price" ? "text-[var(--color-ink)] font-semibold" : ""
                    }`}
                  >
                    <span>Giá</span>
                    <ArrowUpDown className="h-3 w-3 opacity-55" />
                  </button>
                </th>
                <th className="px-3 py-2.5 text-right font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort("totalValue")}
                    className={`inline-flex items-center gap-1 hover:text-[var(--color-ink)] ${
                      sortKey === "totalValue" ? "text-[var(--color-ink)] font-semibold" : ""
                    }`}
                  >
                    <span>Giá trị</span>
                    <ArrowUpDown className="h-3 w-3 opacity-55" />
                  </button>
                </th>
                <th className="py-2.5 pl-3 pr-5 text-right font-medium">Trạng thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-line)]/55 font-mono tabular-nums whitespace-nowrap">
              {filteredOrders.slice(0, visibleLimit).map((ord, idx) => {
                const isBuy = ord.side === "BUY"
                const relatedTrade = closedBySym.get(ord.symbol)
                const dotCls =
                  ord.statusMeta.tone === "gain"
                    ? "bg-[var(--color-gain)]"
                    : ord.statusMeta.tone === "mineral"
                      ? "bg-[var(--color-mineral)]"
                      : ord.statusMeta.tone === "ref"
                        ? "bg-[var(--color-ref)]"
                        : ord.statusMeta.tone === "ink"
                          ? "bg-[var(--color-ink)]"
                          : ord.statusMeta.tone === "loss"
                            ? "bg-[var(--color-loss)]"
                            : "bg-[var(--color-disabled)]"

                return (
                  <tr
                    key={ord.id}
                    className={`${idx >= 18 ? "cv-row " : ""}group hover:bg-[var(--color-paper)]/75 transition-colors`}
                  >
                    <td className="py-2.5 pl-5 pr-3 text-[var(--color-ink-2)]">
                      {fmtVietnamDateTime(ord.executedAt || ord.createdAt, true)}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="inline-flex items-center gap-2">
                        <Link
                          to={`/stock/${encodeURIComponent(ord.symbol)}`}
                          className="font-bold text-[var(--color-ink)] hover:text-[var(--color-mineral)] hover:underline"
                        >
                          {ord.symbol}
                        </Link>
                        <span className="font-sans text-[11px] text-[var(--color-muted)]">
                          {ord.sectorLabel}
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`font-sans text-[12px] font-semibold ${
                          isBuy ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                        }`}
                      >
                        {isBuy ? "Mua" : "Bán"}
                      </span>
                      <span className="ml-1.5 text-[11px] text-[var(--color-muted)]">
                        {compactOrderTypeCode(ord.orderType)}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right text-[var(--color-ink)]">
                      {fmtNumberVi(ord.filledQuantity)}/{fmtNumberVi(ord.orderQuantity)}
                    </td>
                    <td className="px-3 py-2.5 text-right text-[var(--color-ink)]">
                      {fmtVnd(ord.price)}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right font-medium ${
                        ord.totalValue <= 0
                          ? "text-[var(--color-muted)]"
                          : isBuy
                            ? "text-[var(--color-ink)]"
                            : "text-[var(--color-gain)]"
                      }`}
                    >
                      {ord.totalValue <= 0
                        ? "—"
                        : `${isBuy ? "−" : "+"}${fmtVnd(ord.totalValue)}`}
                    </td>
                    <td className="py-2.5 pl-3 pr-5 text-right">
                      <div className="inline-flex items-center justify-end gap-3">
                        <span className="inline-flex items-center gap-1.5 font-sans text-[11.5px] text-[var(--color-ink-2)]">
                          <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${dotCls}`} />
                          {ord.statusMeta.label}
                        </span>
                        {relatedTrade ? (
                          <button
                            type="button"
                            onClick={() => onSelectTradeForAudit(relatedTrade)}
                            className="font-sans text-[11px] font-medium text-[var(--color-mineral)] hover:text-[var(--color-ink)] hover:underline"
                          >
                            Kiểm toán
                          </button>
                        ) : (
                          <Link
                            to={`/stock/${encodeURIComponent(ord.symbol)}`}
                            className="font-sans text-[11px] font-medium text-[var(--color-muted)] hover:text-[var(--color-ink)] hover:underline"
                          >
                            Biểu đồ
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>

          {filteredOrders.length > visibleLimit && (
            <div className="flex items-center justify-between border-t border-[var(--color-line)] px-5 py-2.5 text-[11.5px] text-[var(--color-muted)]">
              <span>
                Đang hiển thị {visibleLimit} / {filteredOrders.length} lệnh
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setVisibleLimit((n) => n + 30)}
                  className="font-medium text-[var(--color-ink)] hover:underline"
                >
                  Xem thêm 30 lệnh
                </button>
                <button
                  type="button"
                  onClick={() => setVisibleLimit(filteredOrders.length)}
                  className="font-medium text-[var(--color-mineral)] hover:underline"
                >
                  Xem toàn bộ ({filteredOrders.length})
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="py-14 text-center text-[12.5px] text-[var(--color-muted)]">
          Không có lệnh nào khớp với bộ lọc hiện tại.
        </div>
      )}
    </section>
  )
}

export function StockTradeAuditDrawer({
  trade,
  hasResearchDossier = false,
  onClose,
}: {
  trade: ClosedStockTrade | null
  hasResearchDossier?: boolean
  onClose: () => void
}) {
  const drawerRef = useRef<HTMLDivElement>(null)
  const closeBtnRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!trade) return
    const prevFocused = document.activeElement as HTMLElement | null
    closeBtnRef.current?.focus()

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        onClose()
        return
      }
      if (e.key === "Tab" && drawerRef.current) {
        const focusables = drawerRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
        if (focusables.length === 0) return
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }

    window.addEventListener("keydown", onKeyDown)
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      prevFocused?.focus?.()
    }
  }, [trade, onClose])

  if (!trade) return null
  const isWin = trade.pnlVnd >= 0

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="audit-drawer-title"
        className="flex h-full w-full max-w-[560px] flex-col justify-between border-l border-[var(--color-line-strong)] bg-[var(--color-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
          {/* Drawer Header */}
          <div className="flex items-start justify-between gap-3 border-b border-[var(--color-line)] px-6 py-4">
            <div>
              <div className="flex items-center gap-2.5">
                <h2
                  id="audit-drawer-title"
                  className="font-mono text-[20px] font-bold tracking-tight text-[var(--color-ink)]"
                >
                  {trade.sym}
                </h2>
                <span
                  className={`text-[12px] font-semibold ${
                    isWin ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                  }`}
                >
                  {isWin ? "Chốt lời" : "Cắt lỗ"}
                </span>
                <span className="text-[12px] text-[var(--color-muted)]">
                  · {trade.sectorLabel} · {trade.exchange}
                </span>
              </div>
              <p className="mt-0.5 text-[12px] text-[var(--color-muted)]">
                {trade.holdingDays !== null ? `Nắm giữ ${trade.holdingDays} ngày` : "Thương vụ đã tất toán"}{" "}
                ({fmtFullDate(trade.firstDate)} → {fmtFullDate(trade.lastDate)})
              </p>
            </div>
            <button
              ref={closeBtnRef}
              type="button"
              onClick={onClose}
              aria-label="Đóng kiểm toán thương vụ"
              className="inline-flex h-7 w-7 items-center justify-center rounded-[5px] text-[var(--color-muted)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)] transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Flat Hairline KPI Summary (Zero Wrapped Currency Symbols) */}
          <div className="grid grid-cols-3 divide-x divide-[var(--color-line)] border-b border-[var(--color-line)] px-6 py-4">
            <div className="pr-3">
              <div className="text-[11px] text-[var(--color-muted)]">Giá mua → bán TB</div>
              <div className="mt-0.5 font-mono text-[13px] font-semibold text-[var(--color-ink)] whitespace-nowrap tabular-nums">
                {fmtNumberVi(trade.avgBuy)} → {fmtNumberVi(trade.avgSell)} ₫
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-[var(--color-muted)] whitespace-nowrap">
                {fmtNumberVi(trade.matchedQty)} cp
              </div>
            </div>

            <div className="px-3">
              <div className="text-[11px] text-[var(--color-muted)]">Tỷ suất</div>
              <div
                className={`mt-0.5 font-mono text-[15px] font-bold whitespace-nowrap tabular-nums ${
                  isWin ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                }`}
              >
                {signedPctVi(trade.retPct)}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-[var(--color-muted)] whitespace-nowrap">
                {trade.tradesCount} lệnh khớp
              </div>
            </div>

            <div className="pl-3">
              <div className="text-[11px] text-[var(--color-muted)]">Lãi / Lỗ gộp</div>
              <div
                className={`mt-0.5 font-mono text-[15px] font-bold whitespace-nowrap tabular-nums ${
                  isWin ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                }`}
              >
                {signedVnd(trade.pnlVnd)}
              </div>
              <div className="mt-0.5 font-mono text-[11px] text-[var(--color-muted)] whitespace-nowrap">
                Vốn {shortVnd(trade.investedVnd)}
              </div>
            </div>
          </div>

          {/* Order Audit Table (Zero Line-Wrapping on ₫ and Timestamps, Correct Mua Green / Bán Red) */}
          <div className="px-6 py-4">
            <div className="mb-2.5 flex items-center justify-between">
              <h3 className="text-[12px] font-semibold text-[var(--color-ink)]">
                Nhật ký lệnh khớp {trade.sym}
              </h3>
              <span className="font-mono text-[11px] text-[var(--color-muted)]">
                {trade.orders.length} lệnh
              </span>
            </div>

            <div className="overflow-x-auto border-y border-[var(--color-line)]">
              <table className="w-full text-left font-mono text-[11.5px] tabular-nums whitespace-nowrap">
                <thead className="border-b border-[var(--color-line)] text-[10px] uppercase tracking-[0.06em] text-[var(--color-muted)]">
                  <tr>
                    <th className="py-2 pr-2 font-medium">Lệnh</th>
                    <th className="px-2 py-2 text-right font-medium">Khối lượng</th>
                    <th className="px-2 py-2 text-right font-medium">Giá khớp</th>
                    <th className="px-2 py-2 text-right font-medium">Giá trị</th>
                    <th className="py-2 pl-2 text-right font-medium">Thời gian</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-line)]/55">
                  {trade.orders.map((ord) => {
                    const isBuy = ord.side === "BUY"
                    return (
                      <tr key={ord.id} className="hover:bg-[var(--color-paper)]/70">
                        <td className="py-2 pr-2">
                          <span
                            className={`font-sans text-[11.5px] font-semibold ${
                              isBuy ? "text-[var(--color-gain)]" : "text-[var(--color-loss)]"
                            }`}
                          >
                            {isBuy ? "Mua" : "Bán"}
                          </span>
                        </td>
                        <td className="px-2 py-2 text-right text-[var(--color-ink)]">
                          {fmtNumberVi(ord.quantity)} cp
                        </td>
                        <td className="px-2 py-2 text-right text-[var(--color-ink)]">
                          {fmtVnd(ord.price)}
                        </td>
                        <td className="px-2 py-2 text-right font-medium text-[var(--color-ink)]">
                          {fmtVnd(ord.totalValue)}
                        </td>
                        <td className="py-2 pl-2 text-right text-[var(--color-muted)]">
                          {fmtVietnamDateTime(ord.executedAt || ord.createdAt, true)}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Drawer Footer: Direct Clean Handoff to /research (when dossier exists) & /trade */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-line)] px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="h-8.5 rounded-[6px] px-3 text-[12px] font-medium text-[var(--color-muted)] hover:bg-[var(--color-soft)] hover:text-[var(--color-ink)] transition-colors"
          >
            Đóng (Esc)
          </button>
          <div className="flex items-center gap-2">
            {hasResearchDossier && (
              <Link
                to={`/research?ticker=${encodeURIComponent(trade.sym)}`}
                className="inline-flex h-8.5 items-center rounded-[6px] border border-[var(--color-line)] px-3 text-[12px] font-medium text-[var(--color-mineral)] hover:border-[var(--color-ink)] hover:text-[var(--color-ink)] transition-colors"
              >
                Hồ sơ AI →
              </Link>
            )}
            <Link
              to={`/trade?symbol=${encodeURIComponent(trade.sym)}`}
              className="inline-flex h-8.5 items-center rounded-[6px] bg-[var(--color-ink)] px-4 text-[12px] font-semibold text-[var(--color-paper)] hover:opacity-90 transition-opacity"
            >
              Giao dịch {trade.sym} trên Khớp lệnh →
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}
