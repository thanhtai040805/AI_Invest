import { NextResponse } from "next/server"
import { CONTENT_SIGNAL_HEADER } from "@/lib/seo/site"
import { buildStockMarkdown, fetchStockDossier, normalizeSymbol } from "@/lib/seo/stock-data"

export const revalidate = 900

export async function GET(
  _request: Request,
  context: { params: Promise<{ symbol: string }> },
) {
  const { symbol: rawSymbol } = await context.params
  const symbol = normalizeSymbol(rawSymbol)
  const dossier = await fetchStockDossier(symbol)

  if (!dossier.exists) {
    return new NextResponse(`# 404 — Không tìm thấy mã cổ phiếu ${symbol}\n`, {
      status: 404,
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "Cache-Control": "public, max-age=300",
      },
    })
  }

  const markdown = buildStockMarkdown(dossier)
  const approxTokens = Math.max(1, Math.ceil(markdown.length / 4))

  return new NextResponse(markdown, {
    status: 200,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Content-Signal": CONTENT_SIGNAL_HEADER,
      "X-Markdown-Tokens": String(approxTokens),
      Vary: "Accept",
      "Cache-Control": "public, s-maxage=900, stale-while-revalidate=3600",
    },
  })
}
