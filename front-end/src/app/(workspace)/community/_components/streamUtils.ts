/**
 * Pure formatting & invariant utilities for the Community Social Desk stream.
 */

import type { CommunityValuationSnapshot, NewsReactionVoteType } from "@/lib/api"

function fmtVi(value: number, digits = 1): string {
  return value.toFixed(digits).replace(".", ",")
}

export interface ParsedDigestTable {
  headers: string[]
  rows: string[][]
}

export interface ParsedDigestContent {
  intro: string
  table: ParsedDigestTable | null
  outro: string
}

/**
 * Blind-until-voted invariant: percentages & consensus bars stay hidden
 * until the viewer casts a vote, preventing early herd anchoring.
 */
export function shouldRevealVoteDistribution(myVote: NewsReactionVoteType | string | null | undefined): boolean {
  return Boolean(myVote)
}

/**
 * Splits a Markdown-based L4 AI_DIGEST post into intro prose, a structured
 * Markdown table (if present), and closing question / commentary.
 */
export function parseDigestContent(raw: string): ParsedDigestContent {
  const lines = (raw || "").replace(/\r\n/g, "\n").split("\n")
  let tableStart = -1
  let tableEnd = -1

  for (let i = 0; i < lines.length - 1; i++) {
    const cur = lines[i].trim()
    const next = lines[i + 1].trim()
    if (cur.startsWith("|") && /^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/.test(next)) {
      tableStart = i
      let j = i + 2
      while (j < lines.length && lines[j].trim().startsWith("|")) {
        j++
      }
      tableEnd = j
      break
    }
  }

  if (tableStart === -1 || tableEnd === -1) {
    return { intro: raw.trim(), table: null, outro: "" }
  }

  const splitRow = (line: string): string[] =>
    line
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim())

  const headers = splitRow(lines[tableStart])
  const rows = lines
    .slice(tableStart + 2, tableEnd)
    .map(splitRow)
    .filter((cells) => cells.some((c) => c.length > 0))

  const intro = lines.slice(0, tableStart).join("\n").trim()
  const outro = lines.slice(tableEnd).join("\n").trim()

  return {
    intro,
    table: headers.length > 0 && rows.length > 0 ? { headers, rows } : null,
    outro,
  }
}

/**
 * Computes a concise point-in-time vs live price delta string for member theses
 * so readers see the valuation frozen when posted plus subsequent price movement.
 */
export function formatPointInTimeDelta(
  frozen: CommunityValuationSnapshot | null | undefined,
  live: CommunityValuationSnapshot | null | undefined,
): {
  deltaPct: number | null
  deltaLabel: string | null
  isPositive: boolean
} {
  if (
    !frozen ||
    !live ||
    frozen.price == null ||
    live.price == null ||
    frozen.price <= 0 ||
    !Number.isFinite(frozen.price) ||
    !Number.isFinite(live.price)
  ) {
    return { deltaPct: null, deltaLabel: null, isPositive: false }
  }

  const deltaPct = ((live.price - frozen.price) / frozen.price) * 100
  if (Math.abs(deltaPct) < 0.2) {
    return { deltaPct, deltaLabel: null, isPositive: deltaPct >= 0 }
  }

  const sign = deltaPct > 0 ? "+" : ""
  return {
    deltaPct,
    deltaLabel: `${sign}${fmtVi(deltaPct, 1)}% từ lúc đăng`,
    isPositive: deltaPct >= 0,
  }
}

/** Extracts unique uppercase $TICKER symbols from composer text. */
export function extractMentionedTickers(text: string): string[] {
  const found = new Set<string>()
  for (const m of (text || "").matchAll(/\$([A-Za-z0-9]{2,6})\b/g)) {
    found.add(m[1].toUpperCase())
  }
  return Array.from(found).slice(0, 10)
}

/** Compact HH:mm (today ICT) or DD/MM timestamp for 1-line Live News Wire rows. */
export function formatWireClockVi(iso?: string | null, nowMs = Date.now()): string {
  if (!iso) return ""
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ""
  try {
    const dayFmt = new Intl.DateTimeFormat("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    })
    const timeFmt = new Intl.DateTimeFormat("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
    const itemDay = dayFmt.format(date)
    const todayDay = dayFmt.format(new Date(nowMs))
    if (itemDay === todayDay) {
      return timeFmt.format(date)
    }
    const [dd, mm] = itemDay.split("/")
    return `${dd}/${mm}`
  } catch {
    return ""
  }
}
