#!/usr/bin/env node
/**
 * Live IndexNow submission & Search/AI Discovery verification script for aiinvest.cloud.
 * Usage:
 *   node scripts/submit-indexnow.mjs                  # Dry-check + real IndexNow ping to Bing/Yandex
 *   node scripts/submit-indexnow.mjs --dry-run        # Inspect sitemap & key without submitting
 */

const SITE_URL = (process.env.SITE_URL || "https://aiinvest.cloud").replace(/\/+$/, "")
const DRY_RUN = process.argv.includes("--dry-run")

async function main() {
  const host = new URL(SITE_URL).hostname
  console.log(`[IndexNow] Target host: ${host} (${DRY_RUN ? "DRY-RUN" : "LIVE SUBMIT"})`)

  // 1. Fetch live key from /indexnow-key.txt to guarantee origin verification passes
  const keyLocation = `${SITE_URL}/indexnow-key.txt`
  const keyResp = await fetch(keyLocation, { headers: { "User-Agent": "AIInvest-SEO-Verify/1.0" } })
  if (!keyResp.ok) {
    throw new Error(`Key verification file ${keyLocation} returned HTTP ${keyResp.status}`)
  }
  const key = (await keyResp.text()).trim()
  if (!/^[a-zA-Z0-9-]{8,128}$/.test(key)) {
    throw new Error(`Invalid IndexNow key format at ${keyLocation}: "${key}"`)
  }
  console.log(`[IndexNow] Verified keyLocation=${keyLocation} (key len=${key.length})`)

  // 2. Fetch live /sitemap.xml and extract all <loc> URLs
  const smResp = await fetch(`${SITE_URL}/sitemap.xml`, {
    headers: { "User-Agent": "AIInvest-SEO-Verify/1.0" },
  })
  if (!smResp.ok) {
    throw new Error(`Sitemap ${SITE_URL}/sitemap.xml returned HTTP ${smResp.status}`)
  }
  const smXml = await smResp.text()
  const urls = Array.from(smXml.matchAll(/<loc>([^<]+)<\/loc>/g), (m) => m[1].trim()).filter((u) =>
    u.startsWith(`https://${host}`),
  )
  console.log(`[IndexNow] Extracted ${urls.length} URLs from live sitemap.xml`)
  if (urls.length === 0) {
    throw new Error("No valid URLs extracted from sitemap.xml")
  }

  if (DRY_RUN) {
    console.log("[IndexNow] Dry-run complete. Sample URLs:", urls.slice(0, 10))
    return
  }

  // 3. Submit batch to IndexNow federated hubs (shared across Bing / ChatGPT Search / Yandex / Seznam)
  const endpoints = [
    "https://api.indexnow.org/indexnow",
    "https://yandex.com/indexnow",
  ]
  let anyAccepted = false
  for (const endpoint of endpoints) {
    const submitResp = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        host,
        key,
        keyLocation,
        urlList: urls.slice(0, 10_000),
      }),
    })
    const respText = await submitResp.text().catch(() => "")
    console.log(
      `[IndexNow] POST ${endpoint} -> HTTP ${submitResp.status}${respText ? ` | ${respText.slice(0, 200)}` : ""}`,
    )
    if (submitResp.status >= 200 && submitResp.status < 300) {
      anyAccepted = true
      break
    }
  }
  if (!anyAccepted) {
    process.exitCode = 1
  }
}

main().catch((err) => {
  console.error("[IndexNow] FAILED:", err.message || err)
  process.exit(1)
})
