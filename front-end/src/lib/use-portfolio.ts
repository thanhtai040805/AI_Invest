"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { tokenStore } from "./api/client"
import { getSocket, retainStock } from "./socket"

export interface PortfolioPosition {
  id: string; symbol: string; name?: string; sector?: string | null; exchange?: string | null;
  quantity: number; lockedQuantity?: number; sellableQuantity?: number; pendingT2Quantity?: number;
  avgPrice: number;
  currentPrice: number | null; marketValue: number | null; costBasis: number | null;
  pnl: number | null; pnlPercent: number | null; weight: number | null;
  priceAsOf: string | null; priceSource: string; stale: boolean;
}
export interface PortfolioSnapshot {
  summary: {
    accountId: string; nav: number | null; cash: number; lockedCash?: number; buyingPower?: number; openOrdersCount?: number;
    totalCost: number | null;
    openingCash: number | null; realizedPnl: number | null; unrealizedPnl: number | null;
    totalPnl: number | null; totalReturnPct: number | null; ledgerComplete: boolean;
    dailyBaseline: number | null; dailyPnL: number | null; dailyPnLPercent: number | null;
    valuedAt: string; stalePrices: string[];
  }
  positions: PortfolioPosition[];
  performance: {
    equityCurve: { date: string; value: number }[];
    benchmarkCurve?: { date: string; value: number }[];
    asOf: string | null;
  };
  risks: { sharpe: number | null; alpha: number | null; beta: number | null; maxDrawdown: number | null; message: string };
  orders: Record<string, unknown>[];
}
type PriceTick = { price: number; receivedAt: number }

/** Reuse symbol subscriptions; batch live ticks at 1Hz, zero idle re-renders when prices & staleness are unchanged. */
export function usePortfolio(base: PortfolioSnapshot | null | undefined, reload: () => Promise<void>) {
  const [live, setLive] = useState<{ accountId: string; ticks: Record<string, PriceTick> } | null>(null)
  const [evalNow, setEvalNow] = useState(0)
  const liveRef = useRef<{ accountId: string; ticks: Record<string, PriceTick> } | null>(null)
  const baseRef = useRef(base)
  const staleMaskRef = useRef("")

  const accountId = base?.summary.accountId
  const symbols = base?.positions.map(p => p.symbol).toSorted().join(",") ?? ""

  useEffect(() => {
    baseRef.current = base
  }, [base])

  useEffect(() => {
    liveRef.current = live
  }, [live])

  useEffect(() => {
    if (!accountId) return
    const socket = getSocket()
    const pending: Record<string, PriceTick> = {}
    const releases = symbols.split(",").filter(Boolean).map(symbol => {
      const event = `stock:price:${symbol}`
      const listener = (raw: { price?: number; receivedAt?: number; source?: string; stale?: boolean }) => {
        const price = Number(raw.price)
        let receivedAt = Number(raw.receivedAt)
        if (receivedAt > 0 && receivedAt < 1e12) receivedAt *= 1000
        const age = Date.now() - receivedAt
        if (raw.source !== "dnse-ws" || raw.stale || !Number.isFinite(price) || price <= 0 ||
          !Number.isFinite(receivedAt) || age < -1000 || age > 30_000) return
        if (!pending[symbol] || receivedAt >= pending[symbol].receivedAt) pending[symbol] = { price, receivedAt }
      }
      socket.on(event, listener)
      const release = retainStock(symbol)
      return () => { socket.off(event, listener); release() }
    })
    let elapsed = 0
    const timer = setInterval(() => {
      const nowMs = Date.now()
      const pendingKeys = Object.keys(pending)
      if (pendingKeys.length > 0) {
        const batch = { ...pending }
        for (const symbol of pendingKeys) delete pending[symbol]
        setLive(previous => {
          const ticks = previous?.accountId === accountId ? { ...previous.ticks } : {}
          let changed = previous?.accountId !== accountId
          for (const [symbol, tick] of Object.entries(batch)) {
            const prevTick = ticks[symbol]
            if (!prevTick || tick.receivedAt >= prevTick.receivedAt) {
              if (!prevTick || prevTick.price !== tick.price || prevTick.receivedAt !== tick.receivedAt) {
                changed = true
              }
              ticks[symbol] = tick
            }
          }
          if (!changed && previous) return previous
          const next = { accountId, ticks }
          liveRef.current = next
          return next
        })
        setEvalNow(nowMs)
      }

      // Only trigger a re-render for staleness when at least one position's boolean stale flag flips
      const curBase = baseRef.current
      if (curBase?.positions.length) {
        const curLive = liveRef.current
        const nextMask = curBase.positions
          .map(pos => {
            const tick = curLive?.accountId === accountId ? curLive.ticks[pos.symbol] : undefined
            const newer = tick && tick.receivedAt > Date.parse(pos.priceAsOf ?? "")
            const useTick = Boolean(tick && (newer || !pos.priceAsOf))
            const receivedAt = useTick ? tick!.receivedAt : Date.parse(pos.priceAsOf ?? "")
            const isStale = useTick ? nowMs - receivedAt > 30_000 : Boolean(pos.stale) || nowMs - receivedAt > 30_000
            return `${pos.symbol}:${isStale ? 1 : 0}`
          })
          .join("|")
        if (nextMask !== staleMaskRef.current) {
          staleMaskRef.current = nextMask
          setEvalNow(nowMs)
        }
      }

      if (++elapsed % 60 === 0 && document.visibilityState === "visible") void reload()
    }, 1000)
    const syncAccountRoom = () => {
      const tok = tokenStore.get()
      if (tok) socket.emit("subscribe:portfolio", tok)
    }
    const reconnect = () => { syncAccountRoom(); void reload() }
    const onOrderUpdated = () => { void reload() }
    if (!socket.connected) socket.connect()
    else syncAccountRoom()
    socket.on("connect", reconnect)
    socket.on("portfolio:order_updated", onOrderUpdated)
    return () => {
      clearInterval(timer)
      socket.off("connect", reconnect)
      socket.off("portfolio:order_updated", onOrderUpdated)
      releases.forEach(release => release())
    }
  }, [accountId, symbols, reload])

  return useMemo(() => {
    if (!base) return null
    const refNow = evalNow || Date.parse(base.summary.valuedAt) || 0
    const positions = base.positions.map(position => {
      const tick = live?.accountId === accountId ? live.ticks[position.symbol] : undefined
      const newer = tick && tick.receivedAt > Date.parse(position.priceAsOf ?? "")
      const useTick = tick && (newer || !position.priceAsOf)
      const receivedAt = useTick ? tick.receivedAt : Date.parse(position.priceAsOf ?? "")
      const currentPrice = useTick ? tick.price : position.currentPrice
      const marketValue = currentPrice === null ? null : currentPrice * position.quantity
      const pnl = marketValue === null || position.costBasis === null ? null : marketValue - position.costBasis
      return { ...position, currentPrice, marketValue, pnl,
        pnlPercent: pnl !== null && position.costBasis ? pnl / position.costBasis * 100 : null,
        priceAsOf: useTick ? new Date(tick.receivedAt).toISOString() : position.priceAsOf,
        priceSource: useTick ? "dnse-ws" : position.priceSource,
        stale: useTick
          ? refNow > 0 && refNow - receivedAt > 30_000
          : position.stale || (refNow > 0 && refNow - receivedAt > 30_000) }
    })
    const marketValue = positions.some(p => p.marketValue === null) ? null : positions.reduce((sum, p) => sum + p.marketValue!, 0)
    const nav = marketValue === null ? null : base.summary.cash + marketValue
    const unrealizedPnl = marketValue === null || base.summary.totalCost === null ? null : marketValue - base.summary.totalCost
    const totalPnl = unrealizedPnl === null || base.summary.realizedPnl === null ? null : unrealizedPnl + base.summary.realizedPnl
    const dailyPnL = nav === null || base.summary.dailyBaseline === null ? null : nav - base.summary.dailyBaseline
    const summary = { ...base.summary, nav, unrealizedPnl, totalPnl, dailyPnL,
      dailyPnLPercent: dailyPnL !== null && base.summary.dailyBaseline ? dailyPnL / base.summary.dailyBaseline * 100 : null,
      totalReturnPct: totalPnl !== null && base.summary.openingCash ? totalPnl / base.summary.openingCash * 100 : null,
      stalePrices: positions.filter(p => p.stale).map(p => p.symbol) }
    return { ...base, summary, positions: positions.map(p => ({ ...p, weight: nav && p.marketValue !== null ? p.marketValue / nav * 100 : null })) }
  }, [base, live, evalNow, accountId])
}
