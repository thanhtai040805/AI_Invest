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

export interface ParsedDigestSection {
  title: string | null
  table: ParsedDigestTable
}

export interface ParsedDigestContent {
  intro: string
  table: ParsedDigestTable | null
  sections: ParsedDigestSection[]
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
 * Splits a Markdown-based L4 AI_DIGEST post into intro prose, one or more
 * structured Markdown tables (with optional `### Title` subheadings), and
 * closing question / commentary. Preserves `table` (first table) for compatibility.
 */
export function parseDigestContent(raw: string): ParsedDigestContent {
  const lines = (raw || "").replace(/\r\n/g, "\n").split("\n")
  const splitRow = (line: string): string[] =>
    line
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim())

  const blocks: Array<{
    headingStart: number
    title: string | null
    start: number
    end: number
    table: ParsedDigestTable
  }> = []

  let i = 0
  while (i < lines.length - 1) {
    const cur = lines[i].trim()
    const next = lines[i + 1].trim()
    if (cur.startsWith("|") && /^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/.test(next)) {
      let j = i + 2
      while (j < lines.length && lines[j].trim().startsWith("|")) {
        j++
      }
      const headers = splitRow(lines[i])
      const rows = lines
        .slice(i + 2, j)
        .map(splitRow)
        .filter((cells) => cells.some((c) => c.length > 0))

      if (headers.length > 0 && rows.length > 0) {
        let headingStart = i
        let title: string | null = null
        let k = i - 1
        while (k >= 0 && lines[k].trim() === "") k--
        if (k >= 0 && /^#{2,4}\s+/.test(lines[k].trim())) {
          title = lines[k].trim().replace(/^#{2,4}\s+/, "").trim()
          headingStart = k
        }
        blocks.push({ headingStart, title, start: i, end: j, table: { headers, rows } })
      }
      i = j
      continue
    }
    i++
  }

  if (blocks.length === 0) {
    return { intro: raw.trim(), table: null, sections: [], outro: "" }
  }

  const intro = lines.slice(0, blocks[0].headingStart).join("\n").trim()
  const outro = lines.slice(blocks[blocks.length - 1].end).join("\n").trim()
  const sections: ParsedDigestSection[] = blocks.map((b) => ({
    title: b.title,
    table: b.table,
  }))

  return {
    intro,
    table: sections[0]?.table ?? null,
    sections,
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
