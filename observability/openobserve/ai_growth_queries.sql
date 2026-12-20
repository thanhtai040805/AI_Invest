-- =============================================================================
-- AIInvest Growth, AI Crawler & AI Referral Attribution Queries for OpenObserve
-- Dashboard URL (via Tailscale): http://linux26939:5080
-- Stream: aiinvest_logs
-- =============================================================================

-- 1. AI Search Crawlers & MCP Agent Traffic (HTTP 200 vs 403/404 health check)
SELECT
  ai_bot,
  ai_bot_category,
  http_status,
  COUNT(*) AS hits
FROM "aiinvest_logs"
WHERE service = 'nginx'
  AND ai_bot IS NOT NULL
GROUP BY ai_bot, ai_bot_category, http_status
ORDER BY hits DESC;

-- 2. Top /stock/[symbol] Pages Crawled by Search & AI Bots
SELECT
  http_path,
  ai_bot,
  COUNT(*) AS crawls
FROM "aiinvest_logs"
WHERE service = 'nginx'
  AND ai_bot IS NOT NULL
  AND http_path LIKE '/stock/%'
GROUP BY http_path, ai_bot
ORDER BY crawls DESC
LIMIT 50;

-- 3. Human Visits by AI Referral, Organic Search, Social & Developer Channels
SELECT
  referral_channel,
  referral_platform,
  COUNT(*) AS page_hits
FROM "aiinvest_logs"
WHERE service = 'nginx'
  AND ai_bot_category = 'human'
  AND referral_channel != 'direct'
  AND http_path NOT LIKE '/_next/%'
  AND http_path NOT LIKE '/api/%'
GROUP BY referral_channel, referral_platform
ORDER BY page_hits DESC;

-- 4. Verified Account Signups & Activations Attributed by Channel/Platform
SELECT
  action,
  channel,
  platform,
  landingRoute,
  utmSource,
  COUNT(*) AS events
FROM "aiinvest_logs"
WHERE event = 'ai_attribution'
GROUP BY action, channel, platform, landingRoute, utmSource
ORDER BY events DESC;
