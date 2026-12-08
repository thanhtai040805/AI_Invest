"use client"

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react"
import { flushSync } from "react-dom"
import {
  DEFAULT_THEME,
  THEME_STORAGE_KEY,
  normalizeTheme,
  type ThemeMode,
} from "./theme-constants"

export {
  DEFAULT_THEME,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  normalizeTheme,
  type ThemeMode,
} from "./theme-constants"

const THEME_CHANGE_EVENT = "aiinvest:theme-change"

function readClientTheme(): ThemeMode {
  if (typeof document !== "undefined") {
    const attr = document.documentElement.dataset.theme
    if (attr === "light" || attr === "dark") return attr
  }
  if (typeof window !== "undefined") {
    try {
      const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
      if (stored === "light" || stored === "dark") return stored
    } catch {
      // Ignore storage access errors in private browsing
    }
  }
  return DEFAULT_THEME
}

function applyThemeToDom(next: ThemeMode): void {
  if (typeof document === "undefined") return
  document.documentElement.dataset.theme = next
  let meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')
  if (!meta) {
    meta = document.createElement("meta")
    meta.name = "color-scheme"
    document.head.appendChild(meta)
  }
  meta.content = next
}

function subscribeTheme(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => {}
  const onCustom = () => onStoreChange()
  const onStorage = (event: StorageEvent) => {
    if (event.key === THEME_STORAGE_KEY) {
      applyThemeToDom(normalizeTheme(event.newValue))
      onStoreChange()
    }
  }
  window.addEventListener(THEME_CHANGE_EVENT, onCustom)
  window.addEventListener("storage", onStorage)
  return () => {
    window.removeEventListener(THEME_CHANGE_EVENT, onCustom)
    window.removeEventListener("storage", onStorage)
  }
}

interface ThemeContextValue {
  theme: ThemeMode
  isDark: boolean
  setTheme: (next: ThemeMode) => void
  toggleTheme: () => void
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const transitionSeqRef = useRef(0)
  const theme = useSyncExternalStore(
    subscribeTheme,
    readClientTheme,
    () => DEFAULT_THEME,
  )

  useEffect(() => {
    applyThemeToDom(theme)
  }, [theme])

  const setTheme = useCallback((next: ThemeMode) => {
    const commit = () => {
      applyThemeToDom(next)
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, next)
      } catch {
        // Theme still applies in-memory if storage is blocked
      }
      window.dispatchEvent(new Event(THEME_CHANGE_EVENT))
    }

    if (typeof document === "undefined" || typeof window === "undefined") {
      commit()
      return
    }

    const current = readClientTheme()
    if (current === next) {
      commit()
      return
    }

    const prefersReducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches

    const doc = document as Document & {
      startViewTransition?: (cb: () => void) => { finished: Promise<void> }
    }

    if (prefersReducedMotion || typeof doc.startViewTransition !== "function") {
      commit()
      return
    }

    const root = document.documentElement
    const seq = ++transitionSeqRef.current
    root.dataset.themeTransition = next === "light" ? "to-light" : "to-dark"
    root.classList.add("theme-switching")

    try {
      const transition = doc.startViewTransition(() => {
        flushSync(() => {
          commit()
        })
      })
      transition.finished
        .catch(() => {})
        .finally(() => {
          if (transitionSeqRef.current === seq) {
            root.classList.remove("theme-switching")
            delete root.dataset.themeTransition
          }
        })
    } catch {
      if (transitionSeqRef.current === seq) {
        root.classList.remove("theme-switching")
        delete root.dataset.themeTransition
      }
      commit()
    }
  }, [])

  const toggleTheme = useCallback(() => {
    const current = readClientTheme()
    setTheme(current === "dark" ? "light" : "dark")
  }, [setTheme])

  return (
    <ThemeContext.Provider
      value={{
        theme,
        isDark: theme === "dark",
        setTheme,
        toggleTheme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  )
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext)
  if (ctx) return ctx
  // Safe fallback if a component renders outside ThemeProvider (e.g. unit test)
  return {
    theme: DEFAULT_THEME,
    isDark: DEFAULT_THEME === "dark",
    setTheme: () => {},
    toggleTheme: () => {},
  }
}
