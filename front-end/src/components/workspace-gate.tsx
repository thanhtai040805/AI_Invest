"use client"

import { useEffect, type ReactNode } from "react"
import { usePathname, useRouter } from "next/navigation"
import { useAuth } from "@/lib/auth"
import { buildSafeNextHref, isPublicReadonlyPath } from "@/lib/public-routes"

export function WorkspaceGate({ children }: { children: ReactNode }) {
  const { authed, loading } = useAuth()
  const router = useRouter()
  const pathname = usePathname()
  const isPublic = isPublicReadonlyPath(pathname)

  useEffect(() => {
    if (!isPublic && !loading && !authed) {
      const search = typeof window !== "undefined" ? window.location.search : ""
      const nextTarget = `${pathname || "/agent"}${search}`
      router.replace(buildSafeNextHref("/login", nextTarget))
    }
  }, [authed, loading, isPublic, pathname, router])

  // Public read-only routes MUST render children immediately during SSR and anonymous browsing
  // so both first-time visitors and non-JS search/AI crawlers receive full real content.
  if (isPublic) {
    return children
  }

  if (loading || !authed) {
    return (
      <div className="min-h-dvh bg-paper p-6">
        <div className="mx-auto h-12 max-w-6xl animate-pulse rounded-lg bg-soft" />
      </div>
    )
  }

  return children
}
