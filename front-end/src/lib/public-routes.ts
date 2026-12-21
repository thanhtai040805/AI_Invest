/**
 * Public Read-Only workspace route policy (Ungated PLG + SEO/GEO crawlability).
 *
 * Routes matching these prefixes render directly for both unauthenticated human visitors
 * and non-JS search/AI crawlers. Interactive write actions (order placement, AI chat,
 * watchlists, community posts) trigger the SoftAuthModal instead of hard-blocking reads.
 */

export const PUBLIC_READONLY_EXACT_OR_SUBPATH = [
  "/stock",
  "/tools",
  "/compare",
  "/replay",
  "/arena",
  "/agent",
  "/discovery",
  "/sectors",
  "/community",
  "/research",
] as const

export function isPublicReadonlyPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false
  const clean = pathname.split("?")[0]?.split("#")[0] || ""
  return PUBLIC_READONLY_EXACT_OR_SUBPATH.some(
    (prefix) => clean === prefix || clean.startsWith(`${prefix}/`),
  )
}

export function buildSafeNextHref(base: "/login" | "/signup", currentPath: string | null | undefined): string {
  if (!currentPath || !currentPath.startsWith("/") || currentPath.startsWith("//")) {
    return base
  }
  if (currentPath === "/" || currentPath.startsWith("/login") || currentPath.startsWith("/signup")) {
    return base
  }
  return `${base}?next=${encodeURIComponent(currentPath)}`
}
