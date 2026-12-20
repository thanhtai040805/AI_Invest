export type AcquisitionChannel =
  | "ai_search"
  | "organic_search"
  | "social"
  | "developer"
  | "referral"
  | "direct"

export type AcquisitionPlatform =
  | "chatgpt"
  | "perplexity"
  | "gemini"
  | "claude"
  | "copilot"
  | "google"
  | "bing"
  | "coccoc"
  | "facebook"
  | "zalo"
  | "youtube"
  | "tiktok"
  | "reddit"
  | "f319"
  | "github"
  | "mcp"
  | "direct"
  | "other"

export interface AcquisitionAttribution {
  channel: AcquisitionChannel
  platform: AcquisitionPlatform
  landingRoute: string
  utmSource?: string
}

const STORAGE_KEY = "aiinvest:first_touch_attribution_v1"

function sanitizeToken(raw: string | null | undefined, maxLen = 32): string | undefined {
  if (!raw) return undefined
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "")
    .slice(0, maxLen)
  return clean || undefined
}

function sanitizeLandingRoute(rawPath: string | null | undefined): string {
  const clean = String(rawPath || "/").split("?")[0]?.split("#")[0] || "/"
  if (!clean.startsWith("/")) return "/"
  return clean.slice(0, 60)
}

export function classifyAcquisitionSource(input: {
  referrer?: string | null
  search?: string | null
  landingPath?: string | null
  ownHost?: string | null
}): AcquisitionAttribution {
  const landingRoute = sanitizeLandingRoute(input.landingPath)
  const params = new URLSearchParams(input.search || "")
  const utmSource = sanitizeToken(params.get("utm_source"))
  const refRaw = (input.referrer || "").trim()

  let refHost = ""
  if (refRaw) {
    try {
      refHost = new URL(refRaw).hostname.toLowerCase()
    } catch {
      refHost = refRaw.toLowerCase()
    }
  }

  const ownHost = (input.ownHost || "aiinvest.cloud").toLowerCase()
  const isInternal = Boolean(refHost && (refHost === ownHost || refHost.endsWith(`.${ownHost}`)))
  const signal = utmSource || (isInternal ? "" : refHost)

  if (!signal) {
    return { channel: "direct", platform: "direct", landingRoute }
  }

  if (signal.includes("chatgpt") || signal.includes("openai")) {
    return { channel: "ai_search", platform: "chatgpt", landingRoute, utmSource }
  }
  if (signal.includes("perplexity")) {
    return { channel: "ai_search", platform: "perplexity", landingRoute, utmSource }
  }
  if (signal.includes("gemini.google") || signal === "gemini") {
    return { channel: "ai_search", platform: "gemini", landingRoute, utmSource }
  }
  if (signal.includes("claude.ai") || signal === "claude") {
    return { channel: "ai_search", platform: "claude", landingRoute, utmSource }
  }
  if (signal.includes("copilot.microsoft") || signal === "copilot") {
    return { channel: "ai_search", platform: "copilot", landingRoute, utmSource }
  }
  if (signal.includes("mcp") || signal.includes("smithery") || signal.includes("pulsemcp")) {
    return { channel: "developer", platform: "mcp", landingRoute, utmSource }
  }
  if (signal.includes("github")) {
    return { channel: "developer", platform: "github", landingRoute, utmSource }
  }
  if (signal.includes("google.")) {
    return { channel: "organic_search", platform: "google", landingRoute, utmSource }
  }
  if (signal.includes("bing.")) {
    return { channel: "organic_search", platform: "bing", landingRoute, utmSource }
  }
  if (signal.includes("coccoc")) {
    return { channel: "organic_search", platform: "coccoc", landingRoute, utmSource }
  }
  if (signal.includes("facebook") || signal.includes("fb.com") || signal === "fb") {
    return { channel: "social", platform: "facebook", landingRoute, utmSource }
  }
  if (signal.includes("zalo")) {
    return { channel: "social", platform: "zalo", landingRoute, utmSource }
  }
  if (signal.includes("youtube") || signal.includes("youtu.be")) {
    return { channel: "social", platform: "youtube", landingRoute, utmSource }
  }
  if (signal.includes("tiktok")) {
    return { channel: "social", platform: "tiktok", landingRoute, utmSource }
  }
  if (signal.includes("reddit")) {
    return { channel: "social", platform: "reddit", landingRoute, utmSource }
  }
  if (signal.includes("f319")) {
    return { channel: "social", platform: "f319", landingRoute, utmSource }
  }

  return { channel: "referral", platform: "other", landingRoute, utmSource }
}

/**
 * Privacy-respecting first-touch attribution stored strictly in sessionStorage (zero cookies).
 */
export function getOrCaptureFirstTouchAttribution(): AcquisitionAttribution | null {
  if (typeof window === "undefined") return null
  try {
    const existing = window.sessionStorage.getItem(STORAGE_KEY)
    if (existing) {
      const parsed = JSON.parse(existing) as Partial<AcquisitionAttribution>
      if (parsed && typeof parsed.channel === "string" && typeof parsed.platform === "string") {
        return {
          channel: parsed.channel as AcquisitionChannel,
          platform: parsed.platform as AcquisitionPlatform,
          landingRoute: sanitizeLandingRoute(parsed.landingRoute),
          ...(parsed.utmSource ? { utmSource: parsed.utmSource } : {}),
        }
      }
    }
    const fresh = classifyAcquisitionSource({
      referrer: document.referrer,
      search: window.location.search,
      landingPath: window.location.pathname,
      ownHost: window.location.hostname,
    })
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(fresh))
    return fresh
  } catch {
    return null
  }
}
