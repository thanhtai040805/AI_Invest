import { NextResponse, type NextRequest } from "next/server"
import { CONTENT_SIGNAL_HEADER } from "@/lib/seo/site"

const STOCK_PAGE_RE = /^\/stock\/([A-Za-z0-9]{3,5})\/?$/

function prefersMarkdown(acceptHeader: string | null): boolean {
  if (!acceptHeader) return false
  const lower = acceptHeader.toLowerCase()
  if (!lower.includes("text/markdown")) return false
  const mdIdx = lower.indexOf("text/markdown")
  const htmlIdx = lower.indexOf("text/html")
  return htmlIdx === -1 || mdIdx < htmlIdx
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl
  const accept = request.headers.get("accept")

  // Content negotiation: Serve clean Markdown for AI agents requesting `Accept: text/markdown`
  const stockMatch = STOCK_PAGE_RE.exec(pathname)
  if (stockMatch?.[1] && prefersMarkdown(accept)) {
    const rewriteUrl = request.nextUrl.clone()
    rewriteUrl.pathname = `/stock/${stockMatch[1].toUpperCase()}/md`
    const response = NextResponse.rewrite(rewriteUrl)
    response.headers.set("Vary", "Accept")
    response.headers.set("Content-Signal", CONTENT_SIGNAL_HEADER)
    return response
  }

  const response = NextResponse.next()
  response.headers.set("Content-Signal", CONTENT_SIGNAL_HEADER)
  if (stockMatch) {
    response.headers.set("Vary", "Accept")
  }
  return response
}

export const config = {
  matcher: [
    "/",
    "/stock/:path*",
    "/tools/:path*",
    "/compare/:path*",
    "/replay/:path*",
    "/arena/:path*",
    "/agent/:path*",
    "/discovery/:path*",
    "/sectors/:path*",
    "/research/:path*",
    "/community/:path*",
  ],
}
