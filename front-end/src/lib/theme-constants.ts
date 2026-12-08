export type ThemeMode = "dark" | "light"

export const THEME_STORAGE_KEY = "aiinvest:theme"
export const DEFAULT_THEME: ThemeMode = "dark"

export function normalizeTheme(value: string | null | undefined): ThemeMode {
  return value === "light" ? "light" : "dark"
}

/**
 * Synchronous FOUC-prevention script injected in RootLayout <head>.
 * Applies stored user preference (defaulting to Dark Obsidian Slate) before first paint.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var k=${JSON.stringify(THEME_STORAGE_KEY)};var s=localStorage.getItem(k);var t=s==="light"?"light":"dark";document.documentElement.dataset.theme=t;var m=document.querySelector('meta[name="color-scheme"]');if(m)m.content=t;}catch(e){document.documentElement.dataset.theme="dark";}})();`
