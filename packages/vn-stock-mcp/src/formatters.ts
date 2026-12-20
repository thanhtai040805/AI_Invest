import type { ScreenerStockRow, StockOverviewBundle } from "./client.js"

function num(value: unknown): number | null {
  if (value == null || value === "") return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

export function fmtDate(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return "—"
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw.trim())
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`
  return raw.trim()
}

export function fmtNum(value: unknown, digits = 2): string {
  const n = num(value)
  if (n == null) return "—"
  return n.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

export function fmtVndPrice(value: unknown): string {
  const n = num(value)
  if (n == null || n <= 0) return "—"
  const scaled = n < 500 ? Math.round(n * 1000) : Math.round(n)
  return `${scaled.toLocaleString("en-US")} VND`
}

export function fmtVndCompact(value: unknown): string {
  const n = num(value)
  if (n == null) return "—"
  const abs = Math.abs(n)
  const sign = n < 0 ? "-" : ""
  if (abs >= 1e12) return `${sign}${(abs / 1e12).toFixed(2)}T VND`
  if (abs >= 1e9) return `${sign}${(abs / 1e9).toFixed(1)}B VND`
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(1)}M VND`
  return `${sign}${Math.round(abs).toLocaleString("en-US")} VND`
}

export function fmtPct(value: unknown, digits = 2, signed = false): string {
  const n = num(value)
  if (n == null) return "—"
  const prefix = signed && n > 0 ? "+" : ""
  return `${prefix}${n.toFixed(digits)}%`
}

function resolveRoePct(rowVal: unknown, fundVal: unknown): number | null {
  const direct = num(rowVal)
  if (direct != null && Math.abs(direct) <= 500) return direct
  const raw = num(fundVal)
  if (raw == null) return null
  return Math.abs(raw) <= 3 ? raw * 100 : raw
}

export function formatAttributionFooter(url: string): string {
  return [
    "---",
    `Source: **AIInvest** (${url}) — Research & public HOSE disclosure data only; not investment advice.`,
  ].join("\n")
}

export function formatStockOverviewMarkdown(
  bundle: StockOverviewBundle,
  siteUrl: string,
): string {
  const u = bundle.universeRow
  const q = bundle.quote
  const f = bundle.fundamentals as Record<string, Record<string, unknown> | unknown> | null
  const inc = (f?.income_statement as Record<string, unknown> | undefined) ?? null
  const bs = (f?.balance_sheet as Record<string, unknown> | undefined) ?? null
  const cf = (f?.cash_flow as Record<string, unknown> | undefined) ?? null
  const ratios = (f?.ratios as Record<string, unknown> | undefined) ?? null
  const fs = bundle.factorScores
  const ff = bundle.foreignFlow

  const price = num(q?.price ?? q?.close ?? u?.price)
  const changePct = num(q?.changePercent ?? q?.change_pct ?? u?.changePercent)
  const pe = num(u?.pe ?? ratios?.pe_ratio ?? f?.pe)
  const pb = num(u?.pb ?? ratios?.pb_ratio ?? f?.pb)
  const roePct = resolveRoePct(u?.roe, ratios?.roe ?? f?.roe)
  const de = num(u?.de ?? ratios?.debt_to_equity ?? f?.de)
  const marketCap = num(u?.marketCap ?? f?.market_cap)

  const companyName =
    (u?.name && u.name !== bundle.symbol ? u.name : null) ||
    (typeof bundle.profile?.name === "string" &&
    bundle.profile.name.toUpperCase() !== bundle.symbol
      ? bundle.profile.name
      : null) ||
    bundle.symbol

  const pageUrl = `${siteUrl}/stock/${encodeURIComponent(bundle.symbol)}`
  const lines: string[] = [
    `# ${bundle.symbol} — ${companyName} (${u?.exchange || "HOSE"})`,
    "",
    `- **Updated:** ${fmtDate(bundle.asOf)} | **Sector:** ${u?.industry || u?.sector || "HOSE"}`,
    `- **Full Profile & Charts:** ${pageUrl}`,
    "",
    "## Price & Valuation",
    "",
    "| Metric | Value |",
    "| :--- | ---: |",
    `| Price | ${fmtVndPrice(price)} (${fmtPct(changePct, 2, true)}) |`,
    `| Volume | ${num(q?.volume ?? u?.volume) != null ? Math.round(num(q?.volume ?? u?.volume)!).toLocaleString("en-US") : "—"} |`,
    `| Market Cap | ${fmtVndCompact(marketCap)} |`,
    `| P/E | ${pe != null ? `${fmtNum(pe, 2)}x` : "—"} |`,
    `| P/B | ${pb != null ? `${fmtNum(pb, 2)}x` : "—"} |`,
    `| ROE | ${fmtPct(roePct, 2)} |`,
    `| Debt / Equity | ${fmtNum(de, 2)} |`,
    `| RSI (14) | ${fmtNum(u?.rsi, 1)} |`,
    "",
  ]

  if (fs) {
    lines.push(
      "## AIInvest 7-Factor Quant Score (0–100)",
      "",
      "| Factor | Score |",
      "| :--- | ---: |",
      `| **Total Score** | **${fmtNum(fs.total_factor_score, 1)}** (Percentile: ${fs.factor_percentile ?? "—"}) |`,
      `| Value | ${fmtNum(fs.value_score, 1)} |`,
      `| Growth | ${fmtNum(fs.growth_score, 1)} |`,
      `| Quality | ${fmtNum(fs.quality_score, 1)} |`,
      `| Momentum | ${fmtNum(fs.momentum_score, 1)} |`,
      `| Low Volatility | ${fmtNum(fs.low_vol_score, 1)} |`,
      `| Size | ${fmtNum(fs.size_score, 1)} |`,
      `| Dividend | ${fmtNum(fs.dividend_score, 1)} |`,
      "",
    )
  }

  if (inc || bs || cf) {
    lines.push(
      `## Latest Financials (Period: ${fmtDate(inc?.period ?? bs?.period ?? cf?.period)})`,
      "",
      "| Line Item | Value |",
      "| :--- | ---: |",
    )
    if (inc) {
      lines.push(
        `| Revenue | ${fmtVndCompact(inc.revenue)} |`,
        `| Gross Profit | ${fmtVndCompact(inc.gross_profit)} |`,
        `| Operating Income (EBIT) | ${fmtVndCompact(inc.operating_income)} |`,
        `| Net Income | ${fmtVndCompact(inc.net_income)} |`,
        `| EBITDA | ${fmtVndCompact(inc.ebitda)} |`,
      )
    }
    if (bs) {
      lines.push(
        `| Total Assets | ${fmtVndCompact(bs.total_assets)} |`,
        `| Total Liabilities | ${fmtVndCompact(bs.total_liabilities)} |`,
        `| Total Equity | ${fmtVndCompact(bs.total_equity)} |`,
        `| Cash & Equivalents | ${fmtVndCompact(bs.cash_and_equivalents)} |`,
      )
    }
    if (cf) {
      lines.push(
        `| Operating Cash Flow (CFO) | ${fmtVndCompact(cf.CFO)} |`,
        `| Investing Cash Flow (CFI) | ${fmtVndCompact(cf.CFI)} |`,
        `| Financing Cash Flow (CFF) | ${fmtVndCompact(cf.CFF)} |`,
      )
    }
    lines.push("")
  }

  if (ff) {
    lines.push(
      "## Foreign Flow",
      "",
      `- Net Foreign Qty: ${num(ff.net_foreign_qty) != null ? Math.round(num(ff.net_foreign_qty)!).toLocaleString("en-US") : "—"}`,
      `- Net Foreign Value: ${fmtVndCompact(ff.net_foreign_value)}`,
      `- Foreign Ownership: ${fmtPct(ff.foreign_ownership_pct, 1)} (Remaining room: ${fmtPct(ff.room_foreign, 1)})`,
      "",
    )
  }

  if (bundle.dividends.length > 0) {
    lines.push("## Recent Dividends", "")
    for (const d of bundle.dividends) {
      const amt =
        num(d.value) != null && num(d.value)! > 0
          ? `${Math.round(num(d.value)!).toLocaleString("en-US")} VND`
          : num(d.ratio) != null && num(d.ratio)! > 0
            ? `${(num(d.ratio)! * 100).toFixed(1)}% stock`
            : "—"
      lines.push(`- ${fmtDate(d.exDate)}: ${amt}${d.note ? ` — ${String(d.note)}` : ""}`)
    }
    lines.push("")
  }

  lines.push(formatAttributionFooter(pageUrl))
  return lines.join("\n")
}

export function formatStockTableMarkdown(
  title: string,
  rows: ScreenerStockRow[],
  siteUrl: string,
  asOf?: string | null,
  extraScores?: Map<string, number | null>,
): string {
  const lines: string[] = [
    `# ${title}`,
    "",
    `> Updated: ${fmtDate(asOf)} | Matches shown: ${rows.length}`,
    "",
  ]

  if (rows.length === 0) {
    lines.push("No HOSE stocks matched the requested criteria.", "")
    lines.push(formatAttributionFooter(`${siteUrl}/discovery`))
    return lines.join("\n")
  }

  const hasScore = Boolean(extraScores && extraScores.size > 0)
  lines.push(
    hasScore
      ? "| Symbol | Company | Price | Chg% | Market Cap | P/E | P/B | ROE | 7-Factor | Link |"
      : "| Symbol | Company | Price | Chg% | Market Cap | P/E | P/B | ROE | Link |",
    hasScore
      ? "| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :--- |"
      : "| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |",
  )

  for (const r of rows) {
    const sym = String(r.symbol || "").toUpperCase()
    const url = `${siteUrl}/stock/${encodeURIComponent(sym)}`
    const name = String(r.name || sym).replace(/\|/g, "/")
    const baseCols = [
      `**${sym}**`,
      name,
      fmtVndPrice(r.price),
      fmtPct(r.changePercent, 2, true),
      fmtVndCompact(r.marketCap),
      r.pe != null ? `${fmtNum(r.pe, 2)}x` : "—",
      r.pb != null ? `${fmtNum(r.pb, 2)}x` : "—",
      fmtPct(r.roe, 1),
    ]
    if (hasScore) {
      const sc = extraScores?.get(sym) ?? null
      baseCols.push(sc != null ? fmtNum(sc, 1) : "—")
    }
    baseCols.push(`[Profile](${url})`)
    lines.push(`| ${baseCols.join(" | ")} |`)
  }

  lines.push("", formatAttributionFooter(`${siteUrl}/discovery`))
  return lines.join("\n")
}

export function formatAiFundBenchmarkMarkdown(
  portfolio: Record<string, unknown> | null,
  leaderboard: Record<string, unknown> | null,
  period: string,
  siteUrl: string,
): string {
  const summary = (portfolio?.summary as Record<string, unknown> | undefined) ?? null
  const aiFund = (leaderboard?.aiFund as Record<string, unknown> | undefined) ?? null
  const holdings = Array.isArray(summary?.holdings)
    ? summary.holdings.map((h) => String(h).toUpperCase())
    : Array.isArray(aiFund?.topSymbols)
      ? aiFund.topSymbols.map((h) => String(h).toUpperCase())
      : []

  const navVnd = aiFund?.navVnd ?? summary?.nav ?? summary?.totalEquity
  const returnPct = aiFund?.returnPct ?? summary?.totalReturnPct
  const maxDd = aiFund?.maxDrawdownPct
  const totalTrades = aiFund?.totalTrades
  const asOf = leaderboard?.asOf

  const lines: string[] = [
    `# AIInvest — 12 AI Agents Transparent Model Fund (HOSE)`,
    "",
    `> Period: \`${period}\` | As of: ${fmtDate(asOf)} | Live Arena: ${siteUrl}/arena`,
    "",
    "| Metric | Value |",
    "| :--- | ---: |",
    `| Current NAV (Starting 1B VND) | ${num(navVnd) != null ? `${Math.round(num(navVnd)!).toLocaleString("en-US")} VND` : "—"} |`,
    `| Period Return | ${fmtPct(returnPct, 2, true)} |`,
    `| Max Drawdown | ${fmtPct(maxDd, 2)} |`,
    `| Executed Trades | ${num(totalTrades) ?? "—"} |`,
    `| Open Holdings | ${holdings.length > 0 ? holdings.map((h) => `[${h}](${siteUrl}/stock/${encodeURIComponent(h)})`).join(", ") : "100% Cash"} |`,
    "",
    `- Full AI War Room & thesis log: ${siteUrl}/agent`,
    `- Challenge the 12 AI Agents on the 1B VND Arena: ${siteUrl}/arena`,
    "",
    formatAttributionFooter(`${siteUrl}/arena`),
  ]

  return lines.join("\n")
}

export function formatSectorStrengthMarkdown(
  indices: unknown,
  sectorStrength: unknown,
  siteUrl: string,
): string {
  const lines: string[] = ["# Vietnam HOSE Indices & Sector Strength", ""]

  const idxList = Array.isArray(indices)
    ? indices
    : Array.isArray((indices as { data?: unknown[] } | null)?.data)
      ? (indices as { data: unknown[] }).data
      : Array.isArray((indices as { indices?: unknown[] } | null)?.indices)
        ? (indices as { indices: unknown[] }).indices
        : []

  if (idxList.length > 0) {
    lines.push("## Market Indices", "")
    for (const item of idxList.slice(0, 6) as Array<Record<string, unknown>>) {
      const code = String(item.symbol ?? item.code ?? item.name ?? "")
      const val = num(item.value ?? item.close ?? item.price)
      const pct = num(item.changePct ?? item.changePercent ?? item.change_pct)
      if (code && val != null) {
        lines.push(`- **${code}**: ${fmtNum(val, 2)} (${fmtPct(pct, 2, true)})`)
      }
    }
    lines.push("")
  }

  const rawSectors =
    (sectorStrength as { sectors?: Array<Record<string, unknown>> } | null)?.sectors ??
    (Array.isArray(sectorStrength) ? (sectorStrength as Array<Record<string, unknown>>) : [])

  if (rawSectors.length > 0) {
    lines.push(
      "## HOSE Sector Strength",
      "",
      "| Sector | Return 1M | Return 1W | Stocks |",
      "| :--- | ---: | ---: | ---: |",
    )
    for (const s of rawSectors.slice(0, 15)) {
      const name = String(s.name ?? s.label ?? s.sector ?? "—").replace(/\|/g, "/")
      const r1m = num(s.return1m ?? s.change1m ?? s.return_1m ?? s.rs ?? s.score)
      const r1w = num(s.return1w ?? s.change1w ?? s.return_1w ?? s.changePercent)
      const count = num(s.stockCount ?? s.count ?? s.tickersCount)
      lines.push(
        `| ${name} | ${r1m != null ? fmtPct(r1m, 2, true) : "—"} | ${r1w != null ? fmtPct(r1w, 2, true) : "—"} | ${count ?? "—"} |`,
      )
    }
    lines.push("")
  } else {
    lines.push("Sector strength snapshot is currently refreshing.", "")
  }

  lines.push(formatAttributionFooter(`${siteUrl}/sectors`))
  return lines.join("\n")
}
