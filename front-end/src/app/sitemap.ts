import type { MetadataRoute } from "next"
import { SITE_URL } from "@/lib/seo/site"
import { fetchStockUniverse, isIndexableStock } from "@/lib/seo/stock-data"

export const dynamic = "force-dynamic"

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const universe = await fetchStockUniverse()
  const lastModified = universe.asOf ? new Date(universe.asOf) : new Date()
  const safeLastMod = Number.isNaN(lastModified.getTime()) ? new Date() : lastModified

  const staticHubs: MetadataRoute.Sitemap = [
    {
      url: SITE_URL,
      lastModified: safeLastMod,
      changeFrequency: "daily",
      priority: 1.0,
    },
    {
      url: `${SITE_URL}/discovery`,
      lastModified: safeLastMod,
      changeFrequency: "daily",
      priority: 0.9,
    },
    {
      url: `${SITE_URL}/arena`,
      lastModified: safeLastMod,
      changeFrequency: "daily",
      priority: 0.9,
    },
    {
      url: `${SITE_URL}/agent`,
      lastModified: safeLastMod,
      changeFrequency: "daily",
      priority: 0.9,
    },
    {
      url: `${SITE_URL}/sectors`,
      lastModified: safeLastMod,
      changeFrequency: "daily",
      priority: 0.8,
    },
    {
      url: `${SITE_URL}/research`,
      lastModified: safeLastMod,
      changeFrequency: "daily",
      priority: 0.8,
    },
    {
      url: `${SITE_URL}/community`,
      lastModified: safeLastMod,
      changeFrequency: "daily",
      priority: 0.75,
    },
    {
      url: `${SITE_URL}/tools`,
      lastModified: safeLastMod,
      changeFrequency: "weekly",
      priority: 0.85,
    },
    {
      url: `${SITE_URL}/tools/valuation`,
      lastModified: safeLastMod,
      changeFrequency: "daily",
      priority: 0.85,
    },
    {
      url: `${SITE_URL}/tools/backtest-compare`,
      lastModified: safeLastMod,
      changeFrequency: "daily",
      priority: 0.85,
    },
    {
      url: `${SITE_URL}/tools/top-factors`,
      lastModified: safeLastMod,
      changeFrequency: "daily",
      priority: 0.85,
    },
    {
      url: `${SITE_URL}/tools/integrations`,
      lastModified: safeLastMod,
      changeFrequency: "weekly",
      priority: 0.75,
    },
  ]

  // YMYL Quality Gate: Only emit rich HOSE stock profiles with real pricing, cap & fundamentals
  const indexableStocks = universe.stocks
    .filter((row) => isIndexableStock(row))
    .sort((a, b) => Number(b.marketCap ?? 0) - Number(a.marketCap ?? 0))

  const stockUrls: MetadataRoute.Sitemap = indexableStocks.map((stock, idx) => ({
    url: `${SITE_URL}/stock/${encodeURIComponent(stock.symbol.toUpperCase())}`,
    lastModified: safeLastMod,
    changeFrequency: "daily",
    priority: idx < 30 ? 0.85 : 0.7,
  }))

  return [...staticHubs, ...stockUrls]
}
