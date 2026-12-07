import { redirect } from "next/navigation"

export default async function StockDetailRedirectPage({
  params,
}: {
  params: Promise<{ symbol: string }>
}) {
  const { symbol } = await params
  const cleanSymbol = (symbol || "HPG").trim().toUpperCase()
  redirect(`/trade?symbol=${encodeURIComponent(cleanSymbol)}`)
}
