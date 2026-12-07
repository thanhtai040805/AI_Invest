interface ClientCacheEntry {
  value: unknown
  expiresAt: number
  staleUntil: number
}

const memCache = new Map<string, ClientCacheEntry>()
const inFlight = new Map<string, Promise<unknown>>()
const cacheSubscribers = new Map<string, Set<(value: unknown) => void>>()

let bypassCacheDepth = 0
let syncHitObserver: ((key: string, value: unknown) => void) | null = null

export function isBypassingClientCache(): boolean {
  return bypassCacheDepth > 0
}

export function notifySyncCacheHit(key: string, value: unknown): void {
  syncHitObserver?.(key, value)
}

export function withBypassClientCache<T>(fn: () => T): T {
  bypassCacheDepth += 1
  try {
    return fn()
  } finally {
    bypassCacheDepth -= 1
  }
}

export function withSyncCacheObserver<T>(
  observer: (key: string, value: unknown) => void,
  fn: () => T
): T {
  const prev = syncHitObserver
  syncHitObserver = observer
  try {
    return fn()
  } finally {
    syncHitObserver = prev
  }
}

export function subscribeClientCache(key: string, listener: (value: unknown) => void): () => void {
  let set = cacheSubscribers.get(key)
  if (!set) {
    set = new Set()
    cacheSubscribers.set(key, set)
  }
  set.add(listener)
  return () => {
    const cur = cacheSubscribers.get(key)
    if (!cur) return
    cur.delete(listener)
    if (cur.size === 0) cacheSubscribers.delete(key)
  }
}

export function invalidateClientCache(prefix: string): void {
  for (const key of Array.from(memCache.keys())) {
    if (key === prefix || key.startsWith(prefix)) {
      memCache.delete(key)
    }
  }
}

export function clearAllClientCache(): void {
  memCache.clear()
}

export function peekClientCache<T>(key: string): T | undefined {
  const hit = memCache.get(key)
  if (!hit) return undefined
  if (Date.now() < hit.staleUntil) return hit.value as T
  return undefined
}

export function deduplicatedInFlight<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const active = inFlight.get(key) as Promise<T> | undefined
  if (active) return active
  const p = fetcher().finally(() => {
    inFlight.delete(key)
  })
  inFlight.set(key, p)
  return p
}

export function clientCached<T>(key: string, ttlMs: number, fetcher: () => Promise<T>): Promise<T> {
  const now = Date.now()
  const hit = bypassCacheDepth === 0 ? memCache.get(key) : undefined
  const run = (): Promise<T> => {
    const active = inFlight.get(key) as Promise<T> | undefined
    if (active) return active
    const p = fetcher()
      .then((val) => {
        if (val !== null && val !== undefined) {
          memCache.set(key, {
            value: val,
            expiresAt: Date.now() + ttlMs,
            staleUntil: Date.now() + Math.max(120_000, ttlMs * 6),
          })
          const listeners = cacheSubscribers.get(key)
          if (listeners) {
            listeners.forEach((cb) => cb(val))
          }
        }
        return val
      })
      .finally(() => {
        inFlight.delete(key)
      })
    inFlight.set(key, p)
    return p
  }

  if (hit) {
    if (now < hit.expiresAt) {
      syncHitObserver?.(key, hit.value)
      return Promise.resolve(hit.value as T)
    }
    if (now < hit.staleUntil) {
      syncHitObserver?.(key, hit.value)
      void run().catch(() => undefined)
      return Promise.resolve(hit.value as T)
    }
    memCache.delete(key)
  }

  return run()
}
