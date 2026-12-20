import prisma from '../../config/database';
import { redisService } from '../../services/redis.service';
import { hasMarketPrice } from '../../services/marketQuote.service';
import { parseFiniteNumber } from '../market/market.utils';

export interface ScreenerFilterInput {
  exchange?: string;
  peMin?: number;
  peMax?: number;
  pbMin?: number;
  pbMax?: number;
  roeMin?: number;
  roeMax?: number;
  rsiMin?: number;
  rsiMax?: number;
  deMin?: number;
  deMax?: number;
  marketCapMin?: number;
  marketCapMax?: number;
  volumeMin?: number;
  sort?: string;
  sortDir?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
}

export interface ScreenerPresetItem {
  id: string;
  name: string;
  filters: Record<string, number | string>;
}

export interface ScreenerUniverseRow {
  symbol: string;
  name: string;
  exchange: string;
  sector: string;
  industry: string | null;
  price: number | null;
  changePercent: number | null;
  volume: number | null;
  marketCap: number | null;
  sharesOutstanding: number | null;
  ref: number | null;
  pe: number | null;
  pb: number | null;
  roe: number | null;
  de: number | null;
  rsi: number | null;
  signal: string;
}

export interface ScreenerUniverseResponse {
  stocks: ScreenerUniverseRow[];
  total: number;
  asOf: string | null;
  source: string;
  quoteSource: string;
  liveQuoteCount: number;
}

export interface ScreenerFilterResponse {
  stocks: ScreenerUniverseRow[];
  total: number;
  asOf: string | null;
  source: string;
  quoteSource: string;
  liveQuoteCount: number;
}

export const BUILTIN_SCREENER_PRESETS: ScreenerPresetItem[] = [
  { id: 'valuation', name: 'Valuation', filters: { peMax: 15, roeMin: 12, pbMax: 3 } },
  { id: 'growth', name: 'Growth', filters: { roeMin: 15, peMax: 25 } },
  { id: 'technical', name: 'Technical', filters: { rsiMin: 30, rsiMax: 70 } },
  { id: 'dividend', name: 'Dividend', filters: { roeMin: 10, peMax: 12 } },
  { id: 'momentum', name: 'Momentum', filters: { rsiMin: 55 } },
];

const SORTABLE_NUMERIC_KEYS = new Set([
  'price',
  'changePercent',
  'volume',
  'marketCap',
  'pe',
  'pb',
  'roe',
  'de',
  'rsi',
]);

function normalizePriceVnd(raw: number | null): number | null {
  if (raw === null || raw <= 0) return null;
  return raw < 500 ? Math.round(raw * 1000) : Math.round(raw);
}

function normalizeRoePercent(raw: number | null): number | null {
  if (raw === null) return null;
  const pct = Math.abs(raw) <= 1 ? raw * 100 : raw;
  return Number(pct.toFixed(2));
}

function roundOrNull(raw: number | null, digits: number): number | null {
  if (raw === null) return null;
  return Number(raw.toFixed(digits));
}

function sanitizePe(raw: number | null): number | null {
  if (raw === null || !Number.isFinite(raw) || raw <= 0 || raw >= 500) return null;
  return Number(raw.toFixed(2));
}

function sanitizePb(raw: number | null): number | null {
  if (raw === null || !Number.isFinite(raw) || raw <= 0 || raw >= 100) return null;
  return Number(raw.toFixed(2));
}

function reconcileTtmRoePercent(
  rawRoe: number | null,
  pe: number | null,
  pb: number | null,
): number | null {
  const normalized = normalizeRoePercent(rawRoe);
  // Accounting identity: TTM ROE ≈ (P/B) / (P/E).
  // Some quarterly ETL snapshots store 1-quarter ROE (e.g. 0.5%–5% for banks) instead of TTM.
  if (pe !== null && pe > 0 && pb !== null && pb > 0) {
    const impliedPct = (pb / pe) * 100;
    if (Number.isFinite(impliedPct) && impliedPct > 0 && impliedPct <= 150) {
      if (normalized === null || (normalized > 0 && impliedPct >= 5 && normalized < impliedPct * 0.45)) {
        return Number(impliedPct.toFixed(2));
      }
    }
  }
  return normalized;
}

export function mapScreenerUniverseRow(raw: Record<string, unknown>): ScreenerUniverseRow {
  const symbol = String(raw.symbol ?? '').trim().toUpperCase();
  const name = String(raw.name ?? symbol).trim() || symbol;
  const exchange = String(raw.exchange ?? 'HOSE').trim().toUpperCase() || 'HOSE';
  const sector = String(raw.sector ?? raw.industry ?? '').trim();
  const industry = raw.industry != null && String(raw.industry).trim() !== ''
    ? String(raw.industry).trim()
    : null;

  const closeRaw = parseFiniteNumber(raw.latest_close_unadj) ?? parseFiniteNumber(raw.latest_close_adj);
  const prevRaw = parseFiniteNumber(raw.prev_close) ?? parseFiniteNumber(raw.ref_price);
  const priceVnd = normalizePriceVnd(closeRaw);
  const refVnd = normalizePriceVnd(prevRaw);

  let changePercent: number | null = null;
  if (priceVnd !== null && refVnd !== null && refVnd > 0) {
    changePercent = Number((((priceVnd - refVnd) / refVnd) * 100).toFixed(2));
  }

  const latestVolRaw = parseFiniteNumber(raw.latest_volume);
  const volume = latestVolRaw !== null && latestVolRaw >= 0 ? Math.round(latestVolRaw) : null;

  const sharesRaw = parseFiniteNumber(raw.shares_outstanding);
  const sharesOutstanding = sharesRaw !== null && sharesRaw > 0 ? sharesRaw : null;
  const fallbackCapRaw = parseFiniteNumber(raw.stock_market_cap);
  const marketCap = sharesOutstanding !== null && priceVnd !== null
    ? Math.round(sharesOutstanding * priceVnd)
    : fallbackCapRaw !== null && fallbackCapRaw > 0
      ? Math.round(fallbackCapRaw)
      : null;

  const pe = sanitizePe(parseFiniteNumber(raw.pe));
  const pb = sanitizePb(parseFiniteNumber(raw.pb));
  const roe = reconcileTtmRoePercent(parseFiniteNumber(raw.roe), pe, pb);

  return {
    symbol,
    name,
    exchange,
    sector,
    industry,
    price: priceVnd,
    changePercent,
    volume,
    marketCap,
    sharesOutstanding,
    ref: refVnd,
    pe,
    pb,
    roe,
    de: roundOrNull(parseFiniteNumber(raw.de), 2),
    rsi: roundOrNull(parseFiniteNumber(raw.rsi), 1),
    signal: 'THEO DÕI',
  };
}

export function applyLiveQuoteToScreenerRow(
  row: ScreenerUniverseRow,
  quote: Record<string, unknown> | null | undefined,
): ScreenerUniverseRow {
  if (!hasMarketPrice(quote)) return row;

  const livePriceVnd = normalizePriceVnd(parseFiniteNumber(quote.price ?? quote.close)) ?? row.price;
  const liveRefVnd = normalizePriceVnd(parseFiniteNumber(quote.ref ?? quote.refPrice)) ?? row.ref;
  const liveChgRaw = parseFiniteNumber(quote.changePercent ?? quote.change_pct);

  let changePercent = row.changePercent;
  if (liveChgRaw !== null) {
    changePercent = Number(liveChgRaw.toFixed(2));
  } else if (livePriceVnd !== null && liveRefVnd !== null && liveRefVnd > 0) {
    changePercent = Number((((livePriceVnd - liveRefVnd) / liveRefVnd) * 100).toFixed(2));
  }

  const liveVolRaw = parseFiniteNumber(quote.volume ?? quote.totalVolume);
  const volume = liveVolRaw !== null && liveVolRaw > 0 ? Math.round(liveVolRaw) : row.volume;

  const marketCap = row.sharesOutstanding !== null && livePriceVnd !== null
    ? Math.round(row.sharesOutstanding * livePriceVnd)
    : row.marketCap;

  return {
    ...row,
    price: livePriceVnd,
    ref: liveRefVnd,
    changePercent,
    volume,
    marketCap,
  };
}

function inRange(value: number | null, min?: number, max?: number): boolean {
  if (min === undefined && max === undefined) return true;
  if (value === null || !Number.isFinite(value)) return false;
  if (min !== undefined && value < min) return false;
  if (max !== undefined && value > max) return false;
  return true;
}

export function passesScreenerFilters(row: ScreenerUniverseRow, f: ScreenerFilterInput): boolean {
  if (f.exchange) {
    const reqEx = f.exchange.trim().toUpperCase();
    const rowEx = row.exchange.toUpperCase();
    const isHoseMatch = (reqEx === 'HOSE' || reqEx === 'HSX') && (rowEx === 'HOSE' || rowEx === 'HSX');
    if (!isHoseMatch && rowEx !== reqEx) return false;
  }
  if (!inRange(row.pe, f.peMin, f.peMax)) return false;
  if (!inRange(row.pb, f.pbMin, f.pbMax)) return false;
  if (!inRange(row.roe, f.roeMin, f.roeMax)) return false;
  if (!inRange(row.rsi, f.rsiMin, f.rsiMax)) return false;
  if (!inRange(row.de, f.deMin, f.deMax)) return false;

  if (f.marketCapMin !== undefined || f.marketCapMax !== undefined) {
    if (row.marketCap === null || !Number.isFinite(row.marketCap) || row.marketCap <= 0) {
      return false;
    }
    if (f.marketCapMin !== undefined && row.marketCap < f.marketCapMin) return false;
    if (f.marketCapMax !== undefined && row.marketCap > f.marketCapMax) return false;
  }

  if (f.volumeMin !== undefined) {
    if (row.volume === null || !Number.isFinite(row.volume) || row.volume < f.volumeMin) {
      return false;
    }
  }

  return true;
}

export function filterAndSortScreenerRows(
  rows: ScreenerUniverseRow[],
  filters: ScreenerFilterInput,
): { stocks: ScreenerUniverseRow[]; total: number } {
  const matched = rows.filter((row) => passesScreenerFilters(row, filters));

  const sortKey = filters.sort && SORTABLE_NUMERIC_KEYS.has(filters.sort)
    ? filters.sort
    : filters.sort === 'symbol'
      ? 'symbol'
      : 'changePercent';
  const dir = filters.sortDir === 'asc' ? 1 : -1;

  matched.sort((a, b) => {
    if (sortKey === 'symbol') {
      return dir * a.symbol.localeCompare(b.symbol);
    }
    const av = a[sortKey as keyof ScreenerUniverseRow] as number | null;
    const bv = b[sortKey as keyof ScreenerUniverseRow] as number | null;
    const aValid = typeof av === 'number' && Number.isFinite(av);
    const bValid = typeof bv === 'number' && Number.isFinite(bv);
    if (!aValid && !bValid) return a.symbol.localeCompare(b.symbol);
    if (!aValid) return 1;
    if (!bValid) return -1;
    if (av !== bv) return dir * (av - bv);
    return a.symbol.localeCompare(b.symbol);
  });

  const offset = Math.max(0, Math.floor(filters.offset ?? 0));
  const limit = filters.limit !== undefined ? Math.max(1, Math.min(1000, Math.floor(filters.limit))) : 50;
  return {
    stocks: matched.slice(offset, offset + limit),
    total: matched.length,
  };
}

export async function getScreenerUniverse(
  exchange?: string,
  deps?: {
    queryRows?: (exchangeUpper: string, isHose: boolean) => Promise<Array<Record<string, unknown>>>;
    getQuotes?: (keys: string[]) => Promise<Array<Record<string, unknown> | null>>;
  },
): Promise<ScreenerUniverseResponse> {
  const normalizedExchange = (exchange?.trim().toUpperCase() || 'HOSE');
  const isHose = normalizedExchange === 'HOSE' || normalizedExchange === 'HSX';

  const rawRows = deps?.queryRows
    ? await deps.queryRows(normalizedExchange, isHose)
    : await prisma.$queryRaw<Array<Record<string, unknown>>>`
        WITH latest_d AS (
          SELECT COALESCE(
            (SELECT date FROM market_data_daily WHERE ticker = 'VCB' ORDER BY date DESC LIMIT 1),
            (SELECT MAX(date) FROM market_data_daily)
          ) AS max_date
        )
        SELECT
          s.symbol,
          COALESCE(im.name, s.name, s.symbol) AS name,
          s.exchange,
          COALESCE(s.sector, s.industry, '') AS sector,
          s.industry,
          s.market_cap::float8 AS stock_market_cap,
          im.shares_outstanding::float8 AS shares_outstanding,
          s.ref_price::float8 AS ref_price,
          curr.date AS as_of,
          curr.close_unadj::float8 AS latest_close_unadj,
          curr.close_adj::float8 AS latest_close_adj,
          curr.volume_total::float8 AS latest_volume,
          prev.close_ref::float8 AS prev_close,
          ti.rsi_14 AS rsi,
          COALESCE(rq.pe, ry.pe)::float8 AS pe,
          COALESCE(rq.pb, ry.pb)::float8 AS pb,
          COALESCE(rq.roe, ry.roe)::float8 AS roe,
          COALESCE(rq_de.debt_equity, rq.debt_equity, ry.debt_equity)::float8 AS de
        FROM stocks s
        CROSS JOIN latest_d ld
        LEFT JOIN instrument_master im ON im.symbol = s.symbol
        LEFT JOIN LATERAL (
          SELECT d.date,
                 COALESCE(NULLIF(d.close_unadj, 0), NULLIF(d.close_adj, 0)) AS close_unadj,
                 d.close_adj,
                 COALESCE(d.volume_total, 0) AS volume_total
          FROM market_data_daily d
          WHERE d.ticker = s.symbol
            AND (ld.max_date IS NULL OR d.date <= ld.max_date)
          ORDER BY d.date DESC
          LIMIT 1
        ) curr ON TRUE
        LEFT JOIN LATERAL (
          SELECT COALESCE(NULLIF(d.close_unadj, 0), NULLIF(d.close_adj, 0)) AS close_ref
          FROM market_data_daily d
          WHERE d.ticker = s.symbol
            AND d.date < curr.date
          ORDER BY d.date DESC
          LIMIT 1
        ) prev ON curr.date IS NOT NULL
        LEFT JOIN LATERAL (
          SELECT CASE
                   WHEN jsonb_typeof(t.indicators->'rsi_14') = 'number'
                   THEN (t.indicators->>'rsi_14')::float8
                   WHEN t.indicators->>'rsi_14' ~ '^-?[0-9]+(\\.[0-9]+)?$'
                   THEN (t.indicators->>'rsi_14')::float8
                   ELSE NULL
                 END AS rsi_14
          FROM technical_indicators t
          WHERE t.symbol = s.symbol
          ORDER BY t.calc_date DESC
          LIMIT 1
        ) ti ON TRUE
        LEFT JOIN LATERAL (
          SELECT r.pe, r.pb, r.roe, r.debt_equity
          FROM financial_ratios r
          WHERE r.symbol = s.symbol
            AND r.frequency = 'quarterly'
            AND r.ratio_date <= CURRENT_DATE
            AND r.pe IS NOT NULL AND r.pe > 0 AND r.pe < 500
          ORDER BY r.ratio_date DESC
          LIMIT 1
        ) rq ON TRUE
        LEFT JOIN LATERAL (
          SELECT r.debt_equity
          FROM financial_ratios r
          WHERE r.symbol = s.symbol
            AND r.frequency = 'quarterly'
            AND r.ratio_date <= CURRENT_DATE
            AND r.debt_equity IS NOT NULL
          ORDER BY r.ratio_date DESC
          LIMIT 1
        ) rq_de ON TRUE
        LEFT JOIN LATERAL (
          SELECT
            CASE WHEN r.pe > 0 AND r.pe < 500 THEN r.pe ELSE NULL END AS pe,
            CASE WHEN r.pb > 0 AND r.pb < 100 THEN r.pb ELSE NULL END AS pb,
            r.roe,
            r.debt_equity
          FROM financial_ratios r
          WHERE r.symbol = s.symbol
            AND r.frequency = 'yearly'
            AND r.ratio_date <= CURRENT_DATE
            AND ((r.pe IS NOT NULL AND r.pe > 0 AND r.pe < 500) OR (r.pb IS NOT NULL AND r.pb > 0 AND r.pb < 100))
          ORDER BY r.ratio_date DESC
          LIMIT 1
        ) ry ON (rq.pe IS NULL OR rq.pb IS NULL OR rq.roe IS NULL OR rq.debt_equity IS NULL)
        WHERE (
          (${isHose}::boolean AND s.exchange IN ('HOSE', 'HSX'))
          OR (NOT ${isHose}::boolean AND UPPER(s.exchange) = ${normalizedExchange})
        )
        ORDER BY s.symbol ASC
      `;

  let maxAsOf: string | null = null;
  const baseRows = rawRows.map((raw) => {
    const rawAsOf = raw.as_of;
    if (rawAsOf) {
      const iso = rawAsOf instanceof Date
        ? rawAsOf.toISOString().slice(0, 10)
        : String(rawAsOf).slice(0, 10);
      if (iso && (!maxAsOf || iso > maxAsOf)) {
        maxAsOf = iso;
      }
    }
    return mapScreenerUniverseRow(raw);
  });

  const keys = baseRows.map((row) => `stock:${row.symbol}:quote`);
  const quotes = keys.length
    ? await (deps?.getQuotes
      ? deps.getQuotes(keys)
      : redisService.getCacheMany<Record<string, unknown>>(keys).catch(() => []))
    : [];

  let liveQuoteCount = 0;
  const merged = baseRows.map((row, idx) => {
    const quote = quotes[idx];
    if (!hasMarketPrice(quote)) return row;
    liveQuoteCount += 1;
    return applyLiveQuoteToScreenerRow(row, quote);
  });

  return {
    stocks: merged,
    total: merged.length,
    asOf: maxAsOf,
    source: 'postgres-lateral',
    quoteSource: liveQuoteCount > 0 ? 'redis-dnse-live' : 'postgres-eod',
    liveQuoteCount,
  };
}

export async function screenStocksDirect(
  filters: ScreenerFilterInput,
  deps?: Parameters<typeof getScreenerUniverse>[1],
): Promise<ScreenerFilterResponse> {
  const universe = await getScreenerUniverse(filters.exchange, deps);
  const { stocks, total } = filterAndSortScreenerRows(universe.stocks, filters);
  return {
    stocks,
    total,
    asOf: universe.asOf,
    source: universe.source,
    quoteSource: universe.quoteSource,
    liveQuoteCount: universe.liveQuoteCount,
  };
}
