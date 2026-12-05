"use client"
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import type { ApiProblem } from "./client"
import {
  subscribeClientCache,
  withBypassClientCache,
  withSyncCacheObserver,
} from "./index"

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect

export function useResource<T>(loader: () => Promise<T>, deps: readonly unknown[] = []) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<ApiProblem | null>(null)
  const [loading, setLoading] = useState(true)
  const [fetching, setFetching] = useState(false)
  const requestId = useRef(0)
  const loaderRef = useRef(loader)
  const hasDataRef = useRef(false)
  const cacheUnsubsRef = useRef<(() => void)[]>([])
  const dependencyKey = JSON.stringify(deps)

  const clearSubs = useCallback(() => {
    cacheUnsubsRef.current.forEach((fn) => fn())
    cacheUnsubsRef.current = []
  }, [])

  const execute = useCallback(
    async (forceRefresh: boolean) => {
      const id = ++requestId.current
      clearSubs()
      let syncHydrated = false
      const observedKeys = new Set<string>()

      if (!forceRefresh) {
        let syncVal: T | undefined
        let hitCount = 0
        const promise = withSyncCacheObserver((key, val) => {
          observedKeys.add(key)
          hitCount += 1
          syncVal = val as T
        }, () => loaderRef.current())

        // Single-resource loader resolved synchronously from warm memCache BEFORE first paint
        if (hitCount === 1 && syncVal !== undefined && syncVal !== null) {
          syncHydrated = true
          hasDataRef.current = true
          setData(syncVal)
          setLoading(false)
          setError(null)
          for (const key of observedKeys) {
            cacheUnsubsRef.current.push(
              subscribeClientCache(key, (freshVal) => {
                if (id === requestId.current && freshVal !== null && freshVal !== undefined) {
                  hasDataRef.current = true
                  setData(freshVal as T)
                }
              })
            )
          }
        }

        if (!syncHydrated) {
          if (!hasDataRef.current) setLoading(true)
          setFetching(true)
          setError(null)
        }

        try {
          const result = await promise
          if (id === requestId.current && !syncHydrated) {
            hasDataRef.current = result !== null && result !== undefined
            setData(result)
          }
        } catch (value) {
          if (id === requestId.current) setError(value as ApiProblem)
        } finally {
          if (id === requestId.current) {
            setLoading(false)
            setFetching(false)
          }
        }
        return
      }

      // Explicit manual reload: bypass memCache (still deduplicates concurrent inFlight!)
      if (!hasDataRef.current) setLoading(true)
      setFetching(true)
      setError(null)
      try {
        const result = await withBypassClientCache(() => loaderRef.current())
        if (id === requestId.current) {
          hasDataRef.current = result !== null && result !== undefined
          setData(result)
        }
      } catch (value) {
        if (id === requestId.current) setError(value as ApiProblem)
      } finally {
        if (id === requestId.current) {
          setLoading(false)
          setFetching(false)
        }
      }
    },
    [clearSubs]
  )

  const reload = useCallback(() => execute(true), [execute])

  useIsomorphicLayoutEffect(() => {
    loaderRef.current = loader
  }, [loader])

  // Pre-paint synchronous cache hydration prevents 1-frame skeleton flashes on route/tab transitions.
  useIsomorphicLayoutEffect(() => {
    const requests = requestId
    void execute(false)
    return () => {
      requests.current++
      clearSubs()
    }
  }, [execute, clearSubs, dependencyKey])

  return { data, error, loading, fetching, reload }
}
