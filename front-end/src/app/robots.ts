import type { MetadataRoute } from "next"
import { SITE_URL } from "@/lib/seo/site"

const DISALLOW_PRIVATE = [
  "/admin",
  "/api/",
  "/portfolio",
  "/billing",
  "/research-chat",
  "/trade",
  "/profile/",
  "/login",
  "/signup",
]

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: [
          "Googlebot",
          "Bingbot",
          "OAI-SearchBot",
          "ChatGPT-User",
          "PerplexityBot",
          "Perplexity-User",
          "ClaudeBot",
          "Claude-User",
          "Applebot",
          "Google-Extended",
          "Google-Agent",
          "DuckDuckBot",
          "Yandex",
        ],
        allow: [
          "/",
          "/stock/",
          "/tools",
          "/tools/",
          "/compare/",
          "/replay",
          "/arena",
          "/agent",
          "/discovery",
          "/sectors",
          "/research",
          "/community",
          "/llms.txt",
        ],
        disallow: DISALLOW_PRIVATE,
      },
      {
        userAgent: "*",
        allow: "/",
        disallow: DISALLOW_PRIVATE,
      },
    ],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  }
}
