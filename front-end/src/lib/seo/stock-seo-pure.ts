export interface ScreenerUniverseItem {
  symbol: string
  name?: string | null
  exchange?: string | null
  sector?: string | null
  industry?: string | null
  price?: number | null
  changePercent?: number | null
  volume?: number | null
  marketCap?: number | null
  sharesOutstanding?: number | null
  ref?: number | null
  pe?: number | null
  pb?: number | null
  roe?: number | null
  de?: number | null
  rsi?: number | null
  signal?: string | null
}

export interface StockFundamentalsPayload {
  symbol?: string
  source?: string | null
  income_statement?: {
    period?: string | null
    revenue?: number | null
    cost_of_revenue?: number | null
    gross_profit?: number | null
    operating_income?: number | null
    net_income?: number | null
    income_tax?: number | null
    interest_expense?: number | null
    ebitda?: number | null
  } | null
  balance_sheet?: {
    period?: string | null
    total_assets?: number | null
    total_liabilities?: number | null
    total_equity?: number | null
    cash_and_equivalents?: number | null
    inventory?: number | null
    receivables?: number | null
    payables?: number | null
    short_term_debt?: number | null
    long_term_debt?: number | null
  } | null
  cash_flow?: {
    period?: string | null
    CFO?: number | null
    CFI?: number | null
    CFF?: number | null
    capital_expenditures?: number | null
    dividends_paid?: number | null
  } | null
  ratios?: {
    pe_ratio?: number | null
    pb_ratio?: number | null
    roe?: number | null
    roa?: number | null
    debt_to_equity?: number | null
    eps_basic?: number | null
    bvps?: number | null
    dividend_yield?: number | null
    beta?: number | null
  } | null
  market_cap?: number | null
  pe?: number | null
  pb?: number | null
  roe?: number | null
  roa?: number | null
  de?: number | null
  dividend_yield?: number | null
}

export interface StockFactorScoresPayload {
  symbol?: string
  factor_scores?: {
    value_score?: number | null
    momentum_score?: number | null
    quality_score?: number | null
    low_vol_score?: number | null
    size_score?: number | null
    growth_score?: number | null
    dividend_score?: number | null
    total_factor_score?: number | null
    factor_rank?: string | number | null
    factor_percentile?: number | null
  } | null
}

export interface StockDividendItem {
  exDate?: string | null
  type?: string | null
  value?: number | null
  ratio?: number | null
  currency?: string | null
  recordDate?: string | null
  note?: string | null
  source?: string | null
}

export interface StockForeignFlowPayload {
  symbol?: string
  foreign_flow?: {
    foreign_buy_qty?: number | null
    foreign_sell_qty?: number | null
    foreign_buy_value?: number | null
    foreign_sell_value?: number | null
    net_foreign_qty?: number | null
    net_foreign_value?: number | null
    foreign_ownership_pct?: number | null
    room_foreign?: number | null
  } | null
}

export interface StockNewsItem {
  id?: string | number
  title?: string | null
  url?: string | null
  source?: string | null
  doc_type?: string | null
  published_date?: string | null
  created_at?: string | null
  ai_summary?: string | null
}

export interface StockSentimentPayload {
  symbol?: string
  sentiment?: {
    sentiment_1d?: number | null
    sentiment_5d?: number | null
    news_count_5d?: number | null
    impact_5d?: number | null
    materiality_5d?: number | null
    news_count?: number | null
  } | null
}

export interface AgentPortfolioBenchmark {
  navVnd: number | null
  totalReturnPct: number | null
  positionCount: number | null
  holdings: string[]
}

export interface StockDossier {
  symbol: string
  exists: boolean
  indexable: boolean
  companyName: string
  exchange: string
  sectorCode: string | null
  sectorLabel: string
  industryLabel: string | null
  asOf: string | null
  lastUpdate: string | null
  price: number | null
  refPrice: number | null
  ceilingPrice: number | null
  floorPrice: number | null
  change: number | null
  changePct: number | null
  volume: number | null
  marketCap: number | null
  sharesOutstanding: number | null
  pe: number | null
  pb: number | null
  roePct: number | null
  roaPct: number | null
  debtToEquity: number | null
  rsi14: number | null
  signal: string | null
  fundamentals: StockFundamentalsPayload | null
  factorScores: StockFactorScoresPayload["factor_scores"]
  dividends: StockDividendItem[]
  foreignFlow: StockForeignFlowPayload["foreign_flow"]
  news: StockNewsItem[]
  sentiment: StockSentimentPayload["sentiment"]
  peers: ScreenerUniverseItem[]
  sectorMedianPe: number | null
  sectorMedianRoe: number | null
  aiFund: AgentPortfolioBenchmark | null
  heldByAiFund: boolean
}

export interface StockFaqItem {
  question: string
  answer: string
}

const VALID_SYMBOL_RE = /^[A-Z0-9]{3,5}$/

export function normalizeSymbol(raw: string): string {
  return decodeURIComponent(raw || "").trim().toUpperCase()
}

export function isValidSymbol(symbol: string): boolean {
  return VALID_SYMBOL_RE.test(symbol)
}

export function finiteNum(val: unknown): number | null {
  if (val == null || val === "") return null
  const n = Number(val)
  return Number.isFinite(n) ? n : null
}

export function normalizePercentRatio(
  screenerPct: number | null,
  fundamentalRatio: number | null,
): number | null {
  if (screenerPct != null && Math.abs(screenerPct) <= 500) {
    return screenerPct
  }
  if (fundamentalRatio != null) {
    return Math.abs(fundamentalRatio) <= 3 ? fundamentalRatio * 100 : fundamentalRatio
  }
  return null
}

/**
 * YMYL Scaled Content Abuse Quality Gate.
 * Only index HOSE tickers that have real market pricing plus either:
 * - market cap and at least one core fundamental ratio (P/E, P/B, or ROE), OR
 * - all three core fundamental ratios (P/E, P/B, and ROE) populated.
 */
export function isIndexableStock(row: ScreenerUniverseItem | null | undefined): boolean {
  if (!row || !isValidSymbol(String(row.symbol || "").toUpperCase())) return false
  const price = finiteNum(row.price)
  const marketCap = finiteNum(row.marketCap)
  const pe = finiteNum(row.pe)
  const pb = finiteNum(row.pb)
  const roe = finiteNum(row.roe)
  if (price == null || price <= 0) return false
  const hasAnyFundamental = (pe != null && pe > 0) || (pb != null && pb > 0) || roe != null
  if (marketCap != null && marketCap > 0 && hasAnyFundamental) return true
  return pe != null && pe > 0 && pb != null && pb > 0 && roe != null
}

export function formatDateVi(raw: string | null | undefined): string {
  if (!raw) return "—"
  const isoDay = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw.trim())
  if (isoDay) {
    return `${isoDay[3]}/${isoDay[2]}/${isoDay[1]}`
  }
  const dt = new Date(raw)
  if (Number.isNaN(dt.getTime())) return raw
  return dt.toLocaleDateString("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  })
}

export function toIsoDateOnly(raw: string | null | undefined): string {
  if (!raw) return new Date().toISOString().slice(0, 10)
  const isoDay = /^(\d{4}-\d{2}-\d{2})/.exec(raw.trim())
  if (isoDay?.[1]) return isoDay[1]
  const dt = new Date(raw)
  return Number.isNaN(dt.getTime()) ? new Date().toISOString().slice(0, 10) : dt.toISOString().slice(0, 10)
}

export function fmtViNumber(value: number | null | undefined, digits = 2): string {
  if (value == null || !Number.isFinite(value)) return "—"
  return value.toLocaleString("vi-VN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

export function fmtVndPrice(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || value <= 0) return "—"
  const scaled = value < 500 ? Math.round(value * 1000) : Math.round(value)
  return `${scaled.toLocaleString("vi-VN")} ₫`
}

/**
 * Formats an exact VND amount (EPS, BVPS, computed Fair Value) without ever
 * scaling numbers below 500 by 1,000.
 */
export function fmtExactVnd(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || value <= 0) return "—"
  return `${Math.round(value).toLocaleString("vi-VN")} ₫`
}

export function fmtVndCompact(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—"
  const abs = Math.abs(value)
  const sign = value < 0 ? "-" : ""
  if (abs >= 1e12) {
    return `${sign}${(abs / 1e12).toLocaleString("vi-VN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} nghìn tỷ ₫`
  }
  if (abs >= 1e9) {
    return `${sign}${(abs / 1e9).toLocaleString("vi-VN", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })} tỷ ₫`
  }
  if (abs >= 1e6) {
    return `${sign}${(abs / 1e6).toLocaleString("vi-VN", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    })} triệu ₫`
  }
  return `${sign}${Math.round(abs).toLocaleString("vi-VN")} ₫`
}

export function fmtSignedPct(value: number | null | undefined, digits = 2): string {
  if (value == null || !Number.isFinite(value)) return "—"
  const prefix = value > 0 ? "+" : ""
  return `${prefix}${fmtViNumber(value, digits)}%`
}

export function buildStockAnswerSummary(d: StockDossier): string {
  const parts: string[] = []
  const asOfLabel = d.asOf ? `phiên ${formatDateVi(d.asOf)}` : "phiên giao dịch gần nhất"

  parts.push(
    `Cổ phiếu ${d.symbol} (${d.companyName}, sàn ${d.exchange}, ngành ${d.sectorLabel}) giao dịch tại mức ${fmtVndPrice(d.price)}${
      d.changePct != null ? ` (${fmtSignedPct(d.changePct)})` : ""
    } cập nhật ${asOfLabel}.`,
  )

  const metrics: string[] = []
  if (d.marketCap != null && d.marketCap > 0) metrics.push(`vốn hóa ${fmtVndCompact(d.marketCap)}`)
  if (d.pe != null && d.pe > 0) metrics.push(`P/E ${fmtViNumber(d.pe, 2)}x`)
  if (d.pb != null && d.pb > 0) metrics.push(`P/B ${fmtViNumber(d.pb, 2)}x`)
  if (d.roePct != null) metrics.push(`ROE ${fmtViNumber(d.roePct, 2)}%`)

  if (metrics.length > 0) {
    parts.push(`Chỉ số tài chính nổi bật: ${metrics.join(", ")}.`)
  }

  if (d.factorScores?.total_factor_score != null) {
    parts.push(
      `Theo mô hình định lượng 7-Factor của AIInvest, ${d.symbol} đạt ${fmtViNumber(d.factorScores.total_factor_score, 1)}/100 điểm${
        d.factorScores.factor_percentile != null
          ? ` (phân vị ${Math.round(d.factorScores.factor_percentile)}/100 trên HOSE)`
          : ""
      }.`,
    )
  }

  return parts.join(" ")
}

export function buildStockFaqs(d: StockDossier): StockFaqItem[] {
  const faqs: StockFaqItem[] = []
  const period = d.fundamentals?.income_statement?.period
    ? formatDateVi(d.fundamentals.income_statement.period)
    : d.asOf
      ? formatDateVi(d.asOf)
      : "kỳ gần nhất"

  faqs.push({
    question: `Cổ phiếu ${d.symbol} (${d.companyName}) hiện có giá, P/E, P/B và ROE bao nhiêu?`,
    answer: `Tính đến ${d.asOf ? formatDateVi(d.asOf) : "phiên gần nhất"} trên sàn ${d.exchange}, cổ phiếu ${d.symbol} có giá ${fmtVndPrice(d.price)}${
      d.changePct != null ? ` (${fmtSignedPct(d.changePct)})` : ""
    }, vốn hóa ${fmtVndCompact(d.marketCap)}, P/E ${d.pe != null ? `${fmtViNumber(d.pe, 2)} lần` : "chưa có dữ liệu"}, P/B ${
      d.pb != null ? `${fmtViNumber(d.pb, 2)} lần` : "chưa có dữ liệu"
    } và ROE ${d.roePct != null ? `${fmtViNumber(d.roePct, 2)}%` : "chưa có dữ liệu"} (Nguồn: dữ liệu thị trường HOSE & BCTC ${period} tổng hợp trên AIInvest).`,
  })

  if (d.sectorMedianPe != null || d.sectorMedianRoe != null) {
    faqs.push({
      question: `Định giá và hiệu quả sinh lời của ${d.symbol} so với nhóm ngành ${d.sectorLabel} ra sao?`,
      answer: `Trong nhóm ngành ${d.sectorLabel} trên HOSE, trung vị P/E của các doanh nghiệp đầu ngành là ${
        d.sectorMedianPe != null ? `${fmtViNumber(d.sectorMedianPe, 2)} lần` : "—"
      } (so với ${d.symbol}: ${d.pe != null ? `${fmtViNumber(d.pe, 2)} lần` : "—"}) và trung vị ROE là ${
        d.sectorMedianRoe != null ? `${fmtViNumber(d.sectorMedianRoe, 2)}%` : "—"
      } (so với ${d.symbol}: ${d.roePct != null ? `${fmtViNumber(d.roePct, 2)}%` : "—"}).`,
    })
  }

  if (d.factorScores?.total_factor_score != null) {
    faqs.push({
      question: `Điểm định lượng 7-Factor của cổ phiếu ${d.symbol} trên AIInvest là bao nhiêu?`,
      answer: `${d.symbol} đạt tổng điểm định lượng ${fmtViNumber(d.factorScores.total_factor_score, 1)}/100 trên AIInvest (Giá trị: ${fmtViNumber(d.factorScores.value_score, 1)}, Tăng trưởng: ${fmtViNumber(d.factorScores.growth_score, 1)}, Chất lượng: ${fmtViNumber(d.factorScores.quality_score, 1)}, Động lượng: ${fmtViNumber(d.factorScores.momentum_score, 1)}, Biến động thấp: ${fmtViNumber(d.factorScores.low_vol_score, 1)}, Quy mô: ${fmtViNumber(d.factorScores.size_score, 1)}, Cổ tức: ${fmtViNumber(d.factorScores.dividend_score, 1)}).`,
    })
  }

  const latestCashDiv = d.dividends.find((x) => x.value != null && x.value > 0)
  const latestStockDiv = d.dividends.find((x) => x.ratio != null && x.ratio > 0)
  faqs.push({
    question: `Cổ phiếu ${d.symbol} có lịch sử chia cổ tức gần đây không?`,
    answer:
      latestCashDiv || latestStockDiv
        ? `Theo dữ liệu sự kiện quyền trên AIInvest, ${d.symbol} ghi nhận ${
            latestCashDiv
              ? `đợt cổ tức tiền mặt gần nhất ngày GDKHQ ${latestCashDiv.exDate || "—"} mức ${Math.round(latestCashDiv.value!).toLocaleString("vi-VN")} ₫/CP`
              : ""
          }${latestCashDiv && latestStockDiv ? " và " : ""}${
            latestStockDiv
              ? `đợt cổ tức/thưởng cổ phiếu ngày GDKHQ ${latestStockDiv.exDate || "—"} tỷ lệ ${fmtViNumber(latestStockDiv.ratio! * 100, 1)}%`
              : ""
          }.`
        : `Hiện chưa ghi nhận lịch chi trả cổ tức mới trong dữ liệu công bố gần nhất của ${d.symbol} trên AIInvest.`,
  })

  faqs.push({
    question: `Làm sao phân tích sâu BCTC ${d.symbol} và so kè giao dịch giả lập trên AIInvest?`,
    answer: `Bạn có thể mở trực tiếp AI Research trên AIInvest để đặt câu hỏi chuyên sâu trên báo cáo tài chính của ${d.symbol} (gói FREE miễn phí 750.000 token/tháng) hoặc thực hành đặt lệnh với vốn giả lập 1 tỷ ₫ trên Đấu trường so kè cùng Quỹ mẫu 12 AI Agents.`,
  })

  return faqs
}

function defaultSiteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || "https://aiinvest.cloud").replace(/\/+$/, "")
}

export function buildStockJsonLd(
  d: StockDossier,
  faqs: StockFaqItem[],
  siteUrl = defaultSiteUrl(),
) {
  const pageUrl = `${siteUrl}/stock/${encodeURIComponent(d.symbol)}`
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Corporation",
        "@id": `${pageUrl}#corporation`,
        name: d.companyName,
        alternateName: d.symbol,
        tickerSymbol: `${d.exchange}:${d.symbol}`,
        url: pageUrl,
        industry: d.industryLabel || d.sectorLabel,
      },
      {
        "@type": "Dataset",
        "@id": `${pageUrl}#dataset`,
        name: `Dữ liệu tài chính & điểm định lượng 7-Factor cổ phiếu ${d.symbol} (${d.companyName})`,
        description: buildStockAnswerSummary(d),
        url: pageUrl,
        inLanguage: "vi-VN",
        dateModified: toIsoDateOnly(d.lastUpdate || d.asOf),
        creator: { "@id": `${siteUrl}/#organization` },
        isAccessibleForFree: true,
        variableMeasured: [
          "Giá đóng cửa (VND)",
          "P/E",
          "P/B",
          "ROE (%)",
          "Vốn hóa thị trường (VND)",
          "Điểm định lượng 7-Factor AIInvest",
        ],
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Trang chủ", item: siteUrl },
          { "@type": "ListItem", position: 2, name: "Bộ lọc HOSE", item: `${siteUrl}/discovery` },
          { "@type": "ListItem", position: 3, name: `Cổ phiếu ${d.symbol}`, item: pageUrl },
        ],
      },
      {
        "@type": "FAQPage",
        mainEntity: faqs.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: item.answer,
          },
        })),
      },
    ],
  }
}

export function buildStockMarkdown(d: StockDossier, siteUrl = defaultSiteUrl()): string {
  const inc = d.fundamentals?.income_statement
  const bs = d.fundamentals?.balance_sheet
  const cf = d.fundamentals?.cash_flow
  const fs = d.factorScores
  const ff = d.foreignFlow
  const pageUrl = `${siteUrl}/stock/${encodeURIComponent(d.symbol)}`

  const lines: string[] = [
    `# ${d.symbol} — ${d.companyName} (${d.exchange})`,
    "",
    `> **Nguồn:** AIInvest (${pageUrl}) | **Cập nhật:** ${d.asOf ? formatDateVi(d.asOf) : "N/A"} | **Ngành:** ${d.sectorLabel}${d.industryLabel ? ` (${d.industryLabel})` : ""}`,
    "",
    "## Tóm tắt định lượng",
    "",
    buildStockAnswerSummary(d),
    "",
    "## Chỉ số thị trường & định giá",
    "",
    "| Chỉ tiêu | Giá trị |",
    "| :--- | ---: |",
    `| Giá hiện tại | ${fmtVndPrice(d.price)} |`,
    `| Biến động phiên | ${fmtSignedPct(d.changePct)} |`,
    `| Tham chiếu / Trần / Sàn | ${fmtVndPrice(d.refPrice)} / ${fmtVndPrice(d.ceilingPrice)} / ${fmtVndPrice(d.floorPrice)} |`,
    `| Khối lượng giao dịch | ${d.volume != null ? Math.round(d.volume).toLocaleString("vi-VN") : "—"} CP |`,
    `| Vốn hóa thị trường | ${fmtVndCompact(d.marketCap)} |`,
    `| P/E | ${d.pe != null ? `${fmtViNumber(d.pe, 2)}x` : "—"} |`,
    `| P/B | ${d.pb != null ? `${fmtViNumber(d.pb, 2)}x` : "—"} |`,
    `| ROE | ${d.roePct != null ? `${fmtViNumber(d.roePct, 2)}%` : "—"} |`,
    `| ROA | ${d.roaPct != null ? `${fmtViNumber(d.roaPct, 2)}%` : "—"} |`,
    `| Nợ / Vốn chủ sở hữu (D/E) | ${d.debtToEquity != null ? fmtViNumber(d.debtToEquity, 2) : "—"} |`,
    `| RSI (14) | ${d.rsi14 != null ? fmtViNumber(d.rsi14, 1) : "—"} |`,
    "",
  ]

  if (fs) {
    lines.push(
      "## Điểm định lượng 7-Factor (AIInvest Quant)",
      "",
      "| Nhân tố | Điểm (/100) |",
      "| :--- | ---: |",
      `| **Tổng điểm (Total Factor Score)** | **${fmtViNumber(fs.total_factor_score, 1)}** |`,
      `| Giá trị (Value) | ${fmtViNumber(fs.value_score, 1)} |`,
      `| Tăng trưởng (Growth) | ${fmtViNumber(fs.growth_score, 1)} |`,
      `| Chất lượng (Quality) | ${fmtViNumber(fs.quality_score, 1)} |`,
      `| Động lượng (Momentum) | ${fmtViNumber(fs.momentum_score, 1)} |`,
      `| Biến động thấp (Low Volatility) | ${fmtViNumber(fs.low_vol_score, 1)} |`,
      `| Quy mô (Size) | ${fmtViNumber(fs.size_score, 1)} |`,
      `| Cổ tức (Dividend) | ${fmtViNumber(fs.dividend_score, 1)} |`,
      "",
    )
  }

  if (inc || bs || cf) {
    lines.push(
      `## Báo cáo tài chính gần nhất (Kỳ ${inc?.period || bs?.period || cf?.period || "—"})`,
      "",
      "| Khoản mục | Giá trị |",
      "| :--- | ---: |",
    )
    if (inc) {
      lines.push(
        `| Doanh thu thuần | ${fmtVndCompact(inc.revenue)} |`,
        `| Lợi nhuận gộp | ${fmtVndCompact(inc.gross_profit)} |`,
        `| Lợi nhuận hoạt động (EBIT) | ${fmtVndCompact(inc.operating_income)} |`,
        `| Lợi nhuận sau thuế (LNST) | ${fmtVndCompact(inc.net_income)} |`,
        `| EBITDA | ${fmtVndCompact(inc.ebitda)} |`,
      )
    }
    if (bs) {
      lines.push(
        `| Tổng tài sản | ${fmtVndCompact(bs.total_assets)} |`,
        `| Tổng nợ phải trả | ${fmtVndCompact(bs.total_liabilities)} |`,
        `| Vốn chủ sở hữu | ${fmtVndCompact(bs.total_equity)} |`,
        `| Tiền & tương đương tiền | ${fmtVndCompact(bs.cash_and_equivalents)} |`,
      )
    }
    if (cf) {
      lines.push(
        `| Dòng tiền kinh doanh (CFO) | ${fmtVndCompact(cf.CFO)} |`,
        `| Dòng tiền đầu tư (CFI) | ${fmtVndCompact(cf.CFI)} |`,
        `| Dòng tiền tài chính (CFF) | ${fmtVndCompact(cf.CFF)} |`,
      )
    }
    lines.push("")
  }

  if (ff) {
    lines.push(
      "## Giao dịch khối ngoại",
      "",
      `- Mua ròng khối ngoại (KL): ${ff.net_foreign_qty != null ? Math.round(ff.net_foreign_qty).toLocaleString("vi-VN") : "—"} CP`,
      `- Giá trị mua ròng: ${fmtVndCompact(ff.net_foreign_value)}`,
      `- Tỷ lệ sở hữu nước ngoài: ${ff.foreign_ownership_pct != null ? `${fmtViNumber(ff.foreign_ownership_pct, 2)}%` : "—"} (Room còn lại: ${ff.room_foreign != null ? `${fmtViNumber(ff.room_foreign, 2)}%` : "—"})`,
      "",
    )
  }

  if (d.dividends.length > 0) {
    lines.push("## Lịch sử cổ tức gần đây", "", "| Ngày GDKHQ | Loại | Giá trị / Tỷ lệ | Ghi chú |", "| :--- | :--- | ---: | :--- |")
    for (const div of d.dividends.slice(0, 5)) {
      const valText =
        div.value != null && div.value > 0
          ? `${Math.round(div.value).toLocaleString("vi-VN")} ₫`
          : div.ratio != null && div.ratio > 0
            ? `${fmtViNumber(div.ratio * 100, 1)}%`
            : "—"
      lines.push(`| ${div.exDate || "—"} | ${div.type || "—"} | ${valText} | ${(div.note || "").replace(/\|/g, "/")} |`)
    }
    lines.push("")
  }

  if (d.peers.length > 0) {
    lines.push(
      `## Cổ phiếu cùng ngành (${d.sectorLabel})`,
      "",
      ...d.peers.slice(0, 6).map(
        (p) =>
          `- [${p.symbol} — ${p.name || p.symbol}](${siteUrl}/stock/${encodeURIComponent(p.symbol)}): Giá ${fmtVndPrice(p.price)}, P/E ${p.pe != null ? `${fmtViNumber(p.pe, 2)}x` : "—"}, ROE ${p.roe != null ? `${fmtViNumber(p.roe, 2)}%` : "—"}`,
      ),
      "",
    )
  }

  lines.push(
    "---",
    `**Miễn trừ trách nhiệm:** Dữ liệu được tổng hợp tự động từ nguồn công bố HOSE & BCTC doanh nghiệp phục vụ nghiên cứu, không phải khuyến nghị mua bán chứng khoán.`,
    `**Liên kết đầy đủ & AI Research:** ${pageUrl}`,
  )

  return lines.join("\n")
}
