"use client"

import { useState, useEffect, useMemo, useRef } from "react"
import {
  getSocket,
  retainMarket,
  retainMarketHeatmap,
  retainMarketOrderbooks,
  retainMarketSnapshot,
  retainStock,
} from "./socket"
import type { Stock } from "@/types"
import type { ApiMarketIndex, ApiMarketStock } from "@/types"

interface PriceTick { price?: number; close?: number; ref?: number | null; prevClose?: number | null; ceiling?: number; floor?: number; change_pct?: number | null; changePercent?: number | null; volume?: number; matchVolume?: number; isSnapshot?: boolean }
interface OrderBookTick { bids?: RealtimeOrderBookLevel[]; asks?: RealtimeOrderBookLevel[]; receivedAt?: number; source?: string; stale?: boolean; isSnapshot?: boolean }
interface TradeTick { time?: string; price?: number; volume?: number; matchVolume?: number; side?: "BUY" | "SELL"; isSnapshot?: boolean }
interface MarketIndicesTick { indices?: ApiMarketIndex[]; lastUpdate?: string; timestamp?: string; isSnapshot?: boolean }
interface MarketSnapshotTick { stocks?: ApiMarketStock[]; total?: number; liveSymbols?: number; isSnapshot?: boolean }
interface MarketHeatmapTick { sectors?: Array<Record<string, unknown>>; lastUpdate?: string; asOf?: string; isSnapshot?: boolean }
interface MarketBreadthTick { advancers?: number; decliners?: number; unchanged?: number; available?: number; unknown?: number; total?: number; coverage?: number; isSnapshot?: boolean }
interface MarketLiquidityTick { totalValueBillion?: number | null; lastUpdate?: string; source?: string; approximate?: boolean; stale?: boolean; isSnapshot?: boolean }
interface MarketOrderBookTick extends RealtimeOrderBook {
  symbol?: string
  receivedAt?: number
  lastUpdate?: string
  source?: string
  stale?: boolean
}

export interface RealtimeOrderBookLevel {
  price: number
  volume: number
}

export interface RealtimeOrderBook {
  bids: RealtimeOrderBookLevel[]
  asks: RealtimeOrderBookLevel[]
}

interface RealtimeStockOrderBook extends RealtimeOrderBook {
  symbol: string
  receivedAt: number
  stale: boolean
}

export interface RealtimeMarketOrderBook extends RealtimeOrderBook {
  receivedAt: number
  lastUpdate?: string
  stale: boolean
}

export interface RealtimeTrade {
  time: string
  price: number
  volume: number
  side?: "BUY" | "SELL"
}

export function useRealtimeStock(
  symbol: string,
  initialStock?: Stock,
  options?: { includeTrades?: boolean },
) {
  const wantTrades = Boolean(options?.includeTrades)
  const activeSym = symbol.trim().toUpperCase()
  const [stock, setStock] = useState<Stock | undefined>(initialStock)
  const [orderbook, setOrderbook] = useState<RealtimeStockOrderBook | null>(null)
  const [tradesState, setTradesState] = useState<{ symbol: string; items: RealtimeTrade[] }>({
    symbol: "",
    items: [],
  })
  const [liveState, setLiveState] = useState<{
    symbol: string
    isLive: boolean
    lastTickAt: Date | null
  }>({
    symbol: "",
    isLive: false,
    lastTickAt: null,
  })
  const [flashState, setFlashState] = useState<{ symbol: string; dir: "gain" | "loss" | null; seq: number }>({
    symbol: "",
    dir: null,
    seq: 0,
  })
  const flashTimeoutRef = useRef<NodeJS.Timeout | null>(null)
  const hasRealtimePriceRef = useRef(false)
  const lastRealtimeMessageAt = useRef(0)

  useEffect(() => {
    hasRealtimePriceRef.current = false
    lastRealtimeMessageAt.current = 0
  }, [activeSym])

  useEffect(() => {
    if (initialStock) {
      setStock((prev) => {
        const initSym = initialStock.symbol.trim().toUpperCase()
        if (!prev || prev.symbol.trim().toUpperCase() !== initSym) {
          return initialStock
        }
        const price = hasRealtimePriceRef.current ? (prev.price ?? initialStock.price) : initialStock.price
        const changePct = hasRealtimePriceRef.current ? prev.changePct : initialStock.changePct
        const volume = hasRealtimePriceRef.current ? (prev.volume ?? initialStock.volume) : initialStock.volume

        if (
          prev.symbol === initialStock.symbol &&
          prev.price === price &&
          prev.changePct === changePct &&
          prev.ref === initialStock.ref &&
          prev.ceiling === initialStock.ceiling &&
          prev.floor === initialStock.floor &&
          prev.volume === volume &&
          prev.name === initialStock.name
        ) {
          return prev
        }
        return {
          ...initialStock,
          price,
          changePct,
          volume,
          ref: hasRealtimePriceRef.current ? prev.ref : initialStock.ref,
          ceiling: prev.ceiling ?? initialStock.ceiling,
          floor: prev.floor ?? initialStock.floor,
        }
      })
    }
  }, [
    initialStock,
    initialStock?.symbol,
    initialStock?.price,
    initialStock?.changePct,
    initialStock?.ref,
    initialStock?.ceiling,
    initialStock?.floor,
    initialStock?.volume,
    initialStock?.name,
  ])

  useEffect(() => {
    if (!activeSym) return

    const sym = activeSym
    const socket = getSocket()

    function onConnect() {
      setLiveState({ symbol: sym, isLive: false, lastTickAt: null })
      lastRealtimeMessageAt.current = 0
    }

    function onDisconnect() {
      setLiveState((prev) => ({
        symbol: sym,
        isLive: false,
        lastTickAt: prev.symbol === sym ? prev.lastTickAt : null,
      }))
    }

    let pendingPrice: PriceTick | null = null
    let pendingBook: OrderBookTick | null = null
    let stockFrameId: number | null = null

    const flushStockFrame = () => {
      stockFrameId = null
      const nextPrice = pendingPrice
      const nextBook = pendingBook
      pendingPrice = null
      pendingBook = null

      if (nextPrice) {
        if (!nextPrice.isSnapshot) {
          hasRealtimePriceRef.current = true
          const now = new Date()
          lastRealtimeMessageAt.current = now.getTime()
          setLiveState((prev) =>
            prev.symbol === sym && prev.isLive ? prev : { symbol: sym, isLive: true, lastTickAt: now },
          )
        }

        setStock((prev) => {
          if (!prev || prev.symbol.trim().toUpperCase() !== sym) return prev
          const newPrice = Number(nextPrice.price ?? nextPrice.close ?? prev.price)
          const oldPrice = Number(prev.price)

          if (oldPrice && newPrice !== oldPrice) {
            if (flashTimeoutRef.current) clearTimeout(flashTimeoutRef.current)
            setFlashState((prevFlash) => ({
              symbol: sym,
              dir: newPrice > oldPrice ? "gain" : "loss",
              seq: prevFlash.seq + 1,
            }))
            flashTimeoutRef.current = setTimeout(
              () => setFlashState((cur) => (cur.symbol === sym ? { ...cur, dir: null } : cur)),
              520,
            )
          }

          const rawRef = nextPrice.ref !== undefined ? nextPrice.ref : nextPrice.prevClose
          const ref = rawRef === undefined ? prev.ref : rawRef === null ? null : Number(rawRef)
          const hasChange = nextPrice.change_pct !== undefined || nextPrice.changePercent !== undefined
          const rawChange = nextPrice.change_pct !== undefined ? nextPrice.change_pct : nextPrice.changePercent
          const changePct = !hasChange
            ? prev.changePct
            : rawChange == null
              ? null
              : Number.isFinite(Number(rawChange))
                ? Number(Number(rawChange).toFixed(2))
                : null

          const nextVol = nextPrice.volume ? String(nextPrice.volume) : prev.volume
          const nextCeil = Number(nextPrice.ceiling || prev.ceiling)
          const nextFloor = Number(nextPrice.floor || prev.floor)
          const resolvedPrice = newPrice || prev.price
          if (
            prev.price === resolvedPrice &&
            prev.ref === ref &&
            prev.ceiling === nextCeil &&
            prev.floor === nextFloor &&
            prev.changePct === changePct &&
            prev.volume === nextVol
          ) {
            return prev
          }

          return {
            ...prev,
            price: resolvedPrice,
            ref,
            ceiling: nextCeil,
            floor: nextFloor,
            changePct,
            volume: nextVol,
          }
        })
      }

      if (nextBook) {
        let receivedAt = Number(nextBook.receivedAt ?? 0)
        if (receivedAt > 0 && receivedAt < 1_000_000_000_000) receivedAt *= 1000
        const age = Date.now() - receivedAt
        if (
          nextBook.source === "dnse-ws" &&
          Number.isFinite(receivedAt) &&
          Array.isArray(nextBook.bids) &&
          Array.isArray(nextBook.asks)
        ) {
          const stale = nextBook.stale === true || !receivedAt || age < -5_000 || age >= 15_000
          if (!nextBook.isSnapshot && !stale) {
            lastRealtimeMessageAt.current = Date.now()
            setLiveState((prev) =>
              prev.symbol === sym && prev.isLive
                ? prev
                : {
                    symbol: sym,
                    isLive: true,
                    lastTickAt: prev.symbol === sym ? prev.lastTickAt : new Date(),
                  },
            )
          }
          setOrderbook({
            symbol: sym,
            bids: nextBook.bids,
            asks: nextBook.asks,
            receivedAt,
            stale,
          })
        }
      }
    }

    function scheduleStockFlush() {
      if (stockFrameId === null) {
        stockFrameId = window.requestAnimationFrame(flushStockFrame)
      }
    }

    function onPrice(data: PriceTick) {
      if (!data) return
      pendingPrice = data
      scheduleStockFlush()
    }

    function onOrderBook(data: OrderBookTick) {
      if (!data) return
      pendingBook = data
      scheduleStockFlush()
    }

    function onTrade(data: TradeTick) {
      if (!data) return
      if (!data.isSnapshot) {
        lastRealtimeMessageAt.current = Date.now()
        setLiveState((prev) => ({
          symbol: sym,
          isLive: true,
          lastTickAt: prev.symbol === sym ? prev.lastTickAt : new Date(),
        }))
      }
      setTradesState((prev) => ({
        symbol: sym,
        items: [
          {
            time: String(data.time || new Date().toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })),
            price: Number(data.price ?? 0),
            volume: Number(data.matchVolume ?? data.volume ?? 0),
            side: data.side,
          },
          ...(prev.symbol === sym ? prev.items.slice(0, 19) : []),
        ],
      }))
    }

    const releaseStock = retainStock(sym)
    if (socket.connected) {
      onConnect()
    }

    socket.on("connect", onConnect)
    socket.on("disconnect", onDisconnect)
    socket.on(`stock:price:${sym}`, onPrice)
    socket.on(`stock:orderbook:${sym}`, onOrderBook)
    if (wantTrades) {
      socket.on(`stock:trades:${sym}`, onTrade)
    }
    const freshnessTimer = window.setInterval(() => {
      if (lastRealtimeMessageAt.current && Date.now() - lastRealtimeMessageAt.current > 30_000) {
        setLiveState((prev) =>
          prev.symbol === sym && !prev.isLive
            ? prev
            : {
                symbol: sym,
                isLive: false,
                lastTickAt: prev.symbol === sym ? prev.lastTickAt : null,
              },
        )
      }
      setOrderbook((current) => {
        if (!current) return current
        const age = Date.now() - current.receivedAt
        const stale = !current.receivedAt || age < -5_000 || age >= 15_000
        return stale === current.stale ? current : { ...current, stale }
      })
    }, 1_000)

    return () => {
      if (stockFrameId !== null) window.cancelAnimationFrame(stockFrameId)
      window.clearInterval(freshnessTimer)
      releaseStock()
      socket.off("connect", onConnect)
      socket.off("disconnect", onDisconnect)
      socket.off(`stock:price:${sym}`, onPrice)
      socket.off(`stock:orderbook:${sym}`, onOrderBook)
      if (wantTrades) {
        socket.off(`stock:trades:${sym}`, onTrade)
      }
      if (flashTimeoutRef.current) clearTimeout(flashTimeoutRef.current)
    }
  }, [activeSym, wantTrades])

  const matchedStock =
    stock?.symbol?.trim().toUpperCase() === activeSym
      ? stock
      : initialStock?.symbol?.trim().toUpperCase() === activeSym
        ? initialStock
        : undefined
  const matchedOrderbook = orderbook?.symbol === activeSym ? orderbook : null
  const matchedTrades = tradesState.symbol === activeSym ? tradesState.items : []
  const matchedIsLive = liveState.symbol === activeSym ? liveState.isLive : false
  const matchedLastTickAt = liveState.symbol === activeSym ? liveState.lastTickAt : null

  return {
    stock: matchedStock,
    orderbook: matchedOrderbook,
    trades: matchedTrades,
    isLive: matchedIsLive,
    lastTickAt: matchedLastTickAt,
    flash: flashState.symbol === activeSym ? flashState.dir : null,
    tickSeq: flashState.symbol === activeSym ? flashState.seq : 0,
  }
}

export function useRealtimeMarket(
  initialIndices?: {
    vnIndexVal: string
    vnIndexPct: number | null
    vnIndexChange?: number | null
    vn30Val?: string
    vn30Pct?: number | null
    vn100Val?: string
    vn100Pct?: number | null
    lastUpdate?: string | null
  },
  options?: {
    tape?: boolean
    snapshot?: boolean
    heatmap?: boolean
  },
) {
  const wantTape = options?.tape !== false
  const wantSnapshot = options?.snapshot !== false
  const wantHeatmap = options?.heatmap !== false
  const [indices, setIndices] = useState(initialIndices)
  const [isLive, setIsLive] = useState(false)
  const [heatmapLive, setHeatmapLive] = useState(false)
  const [snapshot, setSnapshot] = useState<MarketSnapshotTick | null>(null)
  const [heatmap, setHeatmap] = useState<MarketHeatmapTick | null>(null)
  const [liquidity, setLiquidity] = useState<MarketLiquidityTick | null>(null)
  const lastIndicesAt = useRef(0)
  const lastHeatmapAt = useRef(0)
  const prevVnIndexRef = useRef<number | null>(null)
  const indexFlashTimeoutRef = useRef<NodeJS.Timeout | null>(null)
  const snapshotFrameRef = useRef<number | null>(null)
  const pendingSnapshotRef = useRef<MarketSnapshotTick | null>(null)
  const heatmapFrameRef = useRef<number | null>(null)
  const pendingHeatmapRef = useRef<MarketHeatmapTick | null>(null)
  const [indexFlash, setIndexFlash] = useState<{ dir: "gain" | "loss" | null; seq: number }>({
    dir: null,
    seq: 0,
  })
  const [breadth, setBreadth] = useState<MarketBreadthTick | null>(null)

  useEffect(() => {
    if (!wantTape || !initialIndices) return
    setIndices((prev) => {
      if (lastIndicesAt.current > 0) return prev
      if (
        prev?.vnIndexVal === initialIndices.vnIndexVal &&
        prev?.vnIndexPct === initialIndices.vnIndexPct &&
        prev?.vn100Val === initialIndices.vn100Val &&
        prev?.vn100Pct === initialIndices.vn100Pct
      ) {
        return prev
      }
      return initialIndices
    })
  }, [
    wantTape,
    initialIndices,
    initialIndices?.vnIndexVal,
    initialIndices?.vnIndexPct,
    initialIndices?.vn100Val,
    initialIndices?.vn100Pct,
  ])

  useEffect(() => {
    if (!wantTape && !wantSnapshot && !wantHeatmap) return
    const socket = getSocket()

    function onConnect() {
      setIsLive(false)
      setHeatmapLive(false)
      lastIndicesAt.current = 0
      lastHeatmapAt.current = 0
    }

    function onDisconnect() {
      setIsLive(false)
      setHeatmapLive(false)
    }

    function onIndices(data: MarketIndicesTick) {
      const list = Array.isArray(data?.indices) ? data.indices : []
      if (!list.length) return

      const indices = list as ApiMarketIndex[]
      const getName = (item: ApiMarketIndex) => String(item.symbol ?? item.name ?? "").toUpperCase().replaceAll("-", "")
      const indexChange = (item: ApiMarketIndex) => {
        const raw = item.changePercent ?? item.change_pct
        const value = raw == null ? NaN : Number(raw)
        return Number.isFinite(value) ? value : null
      }
      const vnIndexItem = indices.find((x) => getName(x) === "VNINDEX")
      const vn30Item =
        indices.find((x) => getName(x) === "VN30") ??
        indices.find((x) => getName(x) === "VN30_ESTIMATED")
      const vn100Item = indices.find((x) => getName(x) === "VN100")
      if (!vnIndexItem && !vn30Item && !vn100Item) return
      if (!data.isSnapshot && vnIndexItem) {
        const receivedAt = Number(vnIndexItem.receivedAt ?? 0) * 1000
        const fresh = receivedAt > 0 && Date.now() - receivedAt < 15_000
        setIsLive(fresh)
        if (fresh) lastIndicesAt.current = receivedAt

        const rawNum = Number(vnIndexItem.value)
        if (Number.isFinite(rawNum) && rawNum > 0) {
          const prevVal = prevVnIndexRef.current
          if (prevVal !== null && prevVal !== rawNum) {
            if (indexFlashTimeoutRef.current) clearTimeout(indexFlashTimeoutRef.current)
            setIndexFlash((cur) => ({
              dir: rawNum > prevVal ? "gain" : "loss",
              seq: cur.seq + 1,
            }))
            indexFlashTimeoutRef.current = setTimeout(
              () => setIndexFlash((cur) => ({ ...cur, dir: null })),
              520,
            )
          }
          prevVnIndexRef.current = rawNum
        }
      }

      const rawVniDiff = vnIndexItem?.change
      const parsedVniDiff =
        rawVniDiff != null && Number.isFinite(Number(rawVniDiff)) ? Number(rawVniDiff) : undefined

      setIndices((prev) => {
        const nextVnIndexVal =
          vnIndexItem && vnIndexItem.value != null && Number.isFinite(Number(vnIndexItem.value)) && Number(vnIndexItem.value) > 0
            ? Number(vnIndexItem.value).toLocaleString("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
            : prev?.vnIndexVal ?? "—"
        const nextVnIndexPct = vnIndexItem ? indexChange(vnIndexItem) : prev?.vnIndexPct ?? null
        const nextVnIndexChange = parsedVniDiff !== undefined ? parsedVniDiff : prev?.vnIndexChange ?? null
        const nextVn30Val =
          vn30Item && vn30Item.value != null && Number.isFinite(Number(vn30Item.value)) && Number(vn30Item.value) > 0
            ? Number(vn30Item.value).toLocaleString("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
            : prev?.vn30Val
        const nextVn30Pct = vn30Item ? indexChange(vn30Item) : prev?.vn30Pct ?? null
        const nextVn100Val =
          vn100Item && vn100Item.value != null && Number.isFinite(Number(vn100Item.value)) && Number(vn100Item.value) > 0
            ? Number(vn100Item.value).toLocaleString("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
            : prev?.vn100Val ?? "—"
        const nextVn100Pct = vn100Item ? indexChange(vn100Item) : prev?.vn100Pct ?? null
        if (
          prev &&
          prev.vnIndexVal === nextVnIndexVal &&
          prev.vnIndexPct === nextVnIndexPct &&
          prev.vnIndexChange === nextVnIndexChange &&
          prev.vn30Val === nextVn30Val &&
          prev.vn30Pct === nextVn30Pct &&
          prev.vn100Val === nextVn100Val &&
          prev.vn100Pct === nextVn100Pct
        ) {
          return prev
        }
        return {
          vnIndexVal: nextVnIndexVal,
          vnIndexPct: nextVnIndexPct,
          vnIndexChange: nextVnIndexChange,
          vn30Val: nextVn30Val,
          vn30Pct: nextVn30Pct,
          vn100Val: nextVn100Val,
          vn100Pct: nextVn100Pct,
          lastUpdate: data.lastUpdate ?? data.timestamp ?? prev?.lastUpdate ?? null,
        }
      })
    }

    function onSnapshot(data: MarketSnapshotTick) {
      if (!Array.isArray(data?.stocks)) return
      pendingSnapshotRef.current = data
      if (snapshotFrameRef.current !== null) return
      snapshotFrameRef.current = window.requestAnimationFrame(() => {
        snapshotFrameRef.current = null
        const nextSnapshot = pendingSnapshotRef.current
        pendingSnapshotRef.current = null
        if (nextSnapshot) setSnapshot(nextSnapshot)
      })
    }

    function onHeatmap(data: MarketHeatmapTick) {
      if (!Array.isArray(data?.sectors)) return
      pendingHeatmapRef.current = data
      if (heatmapFrameRef.current !== null) return
      heatmapFrameRef.current = window.requestAnimationFrame(() => {
        heatmapFrameRef.current = null
        const nextHeatmap = pendingHeatmapRef.current
        pendingHeatmapRef.current = null
        if (!nextHeatmap) return
        setHeatmap(nextHeatmap)
        if (!nextHeatmap.isSnapshot) {
          setHeatmapLive(true)
          lastHeatmapAt.current = Date.now()
        }
      })
    }

    function onBreadth(data: MarketBreadthTick) {
      if (typeof data?.advancers !== "number" || typeof data?.decliners !== "number") return
      setBreadth(data)
    }

    function onLiquidity(data: MarketLiquidityTick) {
      if (!data) {
        setLiquidity(null)
        return
      }
      const value = data.totalValueBillion
      setLiquidity(value == null || Number.isFinite(Number(value)) ? data : { ...data, totalValueBillion: null })
    }

    const freshnessTimer =
      wantTape || wantHeatmap
        ? window.setInterval(() => {
            if (wantTape && lastIndicesAt.current && Date.now() - lastIndicesAt.current > 15_000) {
              setIsLive((prev) => (prev ? false : prev))
            }
            if (wantHeatmap && lastHeatmapAt.current && Date.now() - lastHeatmapAt.current > 15_000) {
              setHeatmapLive((prev) => (prev ? false : prev))
            }
          }, 1_000)
        : null

    const releases: Array<() => void> = []
    if (wantTape) releases.push(retainMarket())
    if (wantSnapshot) releases.push(retainMarketSnapshot())
    if (wantHeatmap) releases.push(retainMarketHeatmap())
    socket.on("connect", onConnect)
    socket.on("disconnect", onDisconnect)
    if (wantTape) {
      socket.on("market:indices", onIndices)
      socket.on("market:breadth", onBreadth)
      socket.on("market:liquidity", onLiquidity)
    }
    if (wantSnapshot) socket.on("market:snapshot", onSnapshot)
    if (wantHeatmap) socket.on("market:heatmap", onHeatmap)
    if (socket.connected) {
      onConnect()
    } else if (releases.length > 0) {
      socket.connect()
    }

    return () => {
      for (const release of releases) release()
      socket.off("connect", onConnect)
      socket.off("disconnect", onDisconnect)
      if (wantTape) {
        socket.off("market:indices", onIndices)
        socket.off("market:breadth", onBreadth)
        socket.off("market:liquidity", onLiquidity)
      }
      if (wantSnapshot) socket.off("market:snapshot", onSnapshot)
      if (wantHeatmap) socket.off("market:heatmap", onHeatmap)
      if (freshnessTimer !== null) window.clearInterval(freshnessTimer)
      if (indexFlashTimeoutRef.current) clearTimeout(indexFlashTimeoutRef.current)
      if (snapshotFrameRef.current !== null) window.cancelAnimationFrame(snapshotFrameRef.current)
      snapshotFrameRef.current = null
      pendingSnapshotRef.current = null
      if (heatmapFrameRef.current !== null) window.cancelAnimationFrame(heatmapFrameRef.current)
      heatmapFrameRef.current = null
      pendingHeatmapRef.current = null
    }
  }, [wantTape, wantSnapshot, wantHeatmap])

  return { indices, isLive, snapshot, heatmap, heatmapLive, breadth, liquidity, indexFlash }
}

export function useRealtimeMarketOrderBooks(
  initial: Record<string, MarketOrderBookTick> = {},
): Record<string, RealtimeMarketOrderBook> {
  const [liveBooks, setLiveBooks] = useState<Record<string, RealtimeMarketOrderBook>>({})
  const [evalNow, setEvalNow] = useState(0)
  const pendingOrderBooks = useRef(new Map<string, RealtimeMarketOrderBook>())
  const updateFrame = useRef<number | null>(null)
  const initialRef = useRef(initial)
  const liveBooksRef = useRef(liveBooks)
  const staleMaskRef = useRef("")

  useEffect(() => {
    initialRef.current = initial
  }, [initial])

  useEffect(() => {
    liveBooksRef.current = liveBooks
  }, [liveBooks])

  useEffect(() => {
    const socket = getSocket()
    const pendingMap = pendingOrderBooks.current
    const initTimer = window.setTimeout(() => setEvalNow(Date.now()), 0)

    function onOrderBook(data: MarketOrderBookTick) {
      const symbol = String(data?.symbol ?? "").trim().toUpperCase()
      if (!symbol || data.source !== "dnse-ws" || !Array.isArray(data.bids) || !Array.isArray(data.asks)) return
      let receivedAt = Number(data.receivedAt ?? 0)
      if (receivedAt > 0 && receivedAt < 1_000_000_000_000) receivedAt *= 1000
      if (!receivedAt || !Number.isFinite(receivedAt)) receivedAt = Date.parse(String(data.lastUpdate ?? "")) || 0
      const nowMs = Date.now()
      const age = nowMs - receivedAt
      pendingMap.set(symbol, {
        bids: data.bids,
        asks: data.asks,
        receivedAt,
        lastUpdate: data.lastUpdate,
        stale: data.stale === true || !receivedAt || age < -5_000 || age >= 15_000,
      })
      if (updateFrame.current !== null) return
      updateFrame.current = window.requestAnimationFrame(() => {
        updateFrame.current = null
        const updates: Record<string, RealtimeMarketOrderBook> = {}
        for (const [updatedSymbol, book] of pendingMap) updates[updatedSymbol] = book
        pendingMap.clear()
        setLiveBooks((current) => ({ ...current, ...updates }))
        setEvalNow(Date.now())
      })
    }

    socket.on("market:orderbook", onOrderBook)
    const release = retainMarketOrderbooks()
    const freshnessTimer = window.setInterval(() => {
      const nowMs = Date.now()
      const symbols = new Set([
        ...Object.keys(initialRef.current),
        ...Object.keys(liveBooksRef.current),
      ])
      if (symbols.size === 0) return
      const maskParts: string[] = []
      for (const symbol of symbols) {
        const live = liveBooksRef.current[symbol]
        const init = initialRef.current[symbol]
        let receivedAt = live?.receivedAt ?? Number(init?.receivedAt ?? 0)
        if (receivedAt > 0 && receivedAt < 1_000_000_000_000) receivedAt *= 1000
        if (!receivedAt && init?.lastUpdate) receivedAt = Date.parse(String(init.lastUpdate)) || 0
        const age = nowMs - receivedAt
        const stale = !receivedAt || age < -5_000 || age >= 15_000
        maskParts.push(`${symbol}:${stale ? 1 : 0}`)
      }
      const nextMask = maskParts.join("|")
      if (nextMask !== staleMaskRef.current) {
        staleMaskRef.current = nextMask
        setEvalNow(nowMs)
      }
    }, 1_000)

    return () => {
      window.clearTimeout(initTimer)
      release()
      socket.off("market:orderbook", onOrderBook)
      window.clearInterval(freshnessTimer)
      if (updateFrame.current !== null) window.cancelAnimationFrame(updateFrame.current)
      updateFrame.current = null
      pendingMap.clear()
    }
  }, [])

  return useMemo(() => {
    const next: Record<string, RealtimeMarketOrderBook> = {}
    for (const [symbol, book] of Object.entries(initial)) {
      let receivedAt = Number(book.receivedAt ?? 0)
      if (receivedAt > 0 && receivedAt < 1_000_000_000_000) receivedAt *= 1000
      if (!receivedAt) receivedAt = Date.parse(String(book.lastUpdate ?? "")) || 0
      if (book.source !== "dnse-ws" || !Array.isArray(book.bids) || !Array.isArray(book.asks)) continue
      const age = evalNow > 0 ? evalNow - receivedAt : 0
      next[symbol] = {
        ...book,
        receivedAt,
        stale:
          book.stale === true ||
          !receivedAt ||
          !Number.isFinite(receivedAt) ||
          (evalNow > 0 && (age < -5_000 || age >= 15_000)),
      }
    }
    for (const [symbol, book] of Object.entries(liveBooks)) {
      if (book.receivedAt >= (next[symbol]?.receivedAt ?? 0)) {
        const age = evalNow > 0 ? evalNow - book.receivedAt : 0
        next[symbol] = {
          ...book,
          stale:
            book.stale === true ||
            !book.receivedAt ||
            (evalNow > 0 && (age < -5_000 || age >= 15_000)),
        }
      }
    }
    return next
  }, [initial, liveBooks, evalNow])
}
