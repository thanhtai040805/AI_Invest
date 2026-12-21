import { getScreenerUniverse } from '../modules/screener/screener.service';
import { redisService } from './redis.service';

const DEFAULT_INDEXNOW_KEY = 'aiinvest-hose-indexnow-2026';
const INDEXNOW_ENDPOINTS = [
  'https://api.indexnow.org/indexnow',
  'https://yandex.com/indexnow',
] as const;
const VALID_SYMBOL_RE = /^[A-Z0-9]{3,5}$/;

export interface IndexNowSubmitResult {
  submitted: boolean;
  reason?: string;
  statusCode?: number;
  urlCount: number;
}

function resolveSiteUrl(): string {
  return (process.env.SITE_URL || process.env.NEXT_PUBLIC_SITE_URL || 'https://aiinvest.cloud')
    .trim()
    .replace(/\/+$/, '');
}

function resolveIndexNowKey(): string {
  return (process.env.INDEXNOW_KEY || DEFAULT_INDEXNOW_KEY).trim();
}

function isIndexNowEnabled(): boolean {
  const flag = (process.env.INDEXNOW_ENABLED || 'true').trim().toLowerCase();
  if (flag === 'false' || flag === '0' || flag === 'off') return false;
  return process.env.NODE_ENV === 'production' || process.env.INDEXNOW_FORCE === 'true';
}

export async function buildIndexNowUrlList(): Promise<string[]> {
  const siteUrl = resolveSiteUrl();
  const baseUrls = [
    siteUrl,
    `${siteUrl}/discovery`,
    `${siteUrl}/arena`,
    `${siteUrl}/agent`,
    `${siteUrl}/sectors`,
    `${siteUrl}/research`,
    `${siteUrl}/community`,
    `${siteUrl}/tools`,
    `${siteUrl}/tools/valuation`,
    `${siteUrl}/tools/backtest-compare`,
    `${siteUrl}/tools/top-factors`,
    `${siteUrl}/tools/compare`,
    `${siteUrl}/replay`,
  ];

  try {
    const universe = await getScreenerUniverse();
    const stocks = Array.isArray(universe?.stocks) ? universe.stocks : [];
    const qualifiedStocks = stocks.filter((s: any) => {
      const sym = String(s?.symbol || '').toUpperCase();
      const price = Number(s?.price ?? 0);
      const cap = Number(s?.marketCap ?? 0);
      const pe = Number(s?.pe ?? 0);
      const pb = Number(s?.pb ?? 0);
      const hasRoe = s?.roe != null && Number.isFinite(Number(s.roe));
      const hasAnyFundamental = pe > 0 || pb > 0 || hasRoe;
      const hasCoreTriplet = pe > 0 && pb > 0 && hasRoe;
      return (
        VALID_SYMBOL_RE.test(sym) &&
        price > 0 &&
        ((cap > 0 && hasAnyFundamental) || hasCoreTriplet)
      );
    });

    const qualified = qualifiedStocks.map(
      (s: any) => `${siteUrl}/stock/${encodeURIComponent(String(s.symbol).toUpperCase())}`,
    );

    // Dynamically build top same-sector head-to-head comparison URLs (zero hardcoded tickers)
    const bySector = new Map<string, any[]>();
    for (const s of qualifiedStocks) {
      const sec = String(s?.sector || '').trim();
      if (!sec) continue;
      const bucket = bySector.get(sec);
      if (bucket) bucket.push(s);
      else bySector.set(sec, [s]);
    }
    const sectorBuckets: Array<{ weight: number; slugs: string[] }> = [];
    const seenPairs = new Set<string>();
    for (const list of bySector.values()) {
      const leaders = [...list]
        .sort((a, b) => {
          const capA = Number(a?.marketCap ?? 0);
          const capB = Number(b?.marketCap ?? 0);
          if (capA !== capB) return capB - capA;
          return Number(b?.volume ?? 0) * Number(b?.price ?? 0) - Number(a?.volume ?? 0) * Number(a?.price ?? 0);
        })
        .slice(0, 6);
      if (leaders.length < 2) continue;

      const indexOrder: Array<[number, number]> = [];
      for (let i = 0; i + 1 < leaders.length; i += 2) indexOrder.push([i, i + 1]);
      for (let gap = 2; gap < leaders.length; gap++) {
        for (let i = 0; i + gap < leaders.length; i++) indexOrder.push([i, i + gap]);
      }
      for (let i = 1; i + 1 < leaders.length; i += 2) indexOrder.push([i, i + 1]);

      const slugs: string[] = [];
      for (const [i, j] of indexOrder) {
        if (slugs.length >= 8) break;
        const symA = String(leaders[i].symbol).toUpperCase();
        const symB = String(leaders[j].symbol).toUpperCase();
        const key = symA < symB ? `${symA}:${symB}` : `${symB}:${symA}`;
        if (seenPairs.has(key)) continue;
        seenPairs.add(key);
        slugs.push(`${symA}-vs-${symB}`);
      }
      const weight = leaders.reduce(
        (sum, item) => sum + Math.max(Number(item?.marketCap ?? 0), Number(item?.volume ?? 0) * Number(item?.price ?? 0)),
        0,
      );
      if (slugs.length > 0) sectorBuckets.push({ weight, slugs });
    }
    sectorBuckets.sort((a, b) => b.weight - a.weight);
    const compareUrls: string[] = [];
    let round = 0;
    while (compareUrls.length < 72) {
      let added = false;
      for (const bucket of sectorBuckets) {
        if (compareUrls.length >= 72) break;
        if (round < bucket.slugs.length) {
          compareUrls.push(`${siteUrl}/compare/${encodeURIComponent(bucket.slugs[round]!)}`);
          added = true;
        }
      }
      if (!added) break;
      round++;
    }

    return [...baseUrls, ...compareUrls, ...qualified];
  } catch {
    return baseUrls;
  }
}

export async function submitDailyIndexNow(opts?: {
  force?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<IndexNowSubmitResult> {
  if (!opts?.force && !isIndexNowEnabled()) {
    return { submitted: false, reason: 'DISABLED_IN_NON_PROD', urlCount: 0 };
  }

  const siteUrl = resolveSiteUrl();
  const host = new URL(siteUrl).hostname;
  if (host === 'localhost' || host === '127.0.0.1') {
    return { submitted: false, reason: 'LOCALHOST_SKIPPED', urlCount: 0 };
  }

  const todayKey = `seo:indexnow:submitted:${new Date().toISOString().slice(0, 10)}`;
  if (!opts?.force && redisService.isConnected()) {
    const already = await redisService.getCache<string>(todayKey);
    if (already) {
      return { submitted: false, reason: 'ALREADY_SUBMITTED_TODAY', urlCount: 0 };
    }
  }

  const urlList = await buildIndexNowUrlList();
  if (urlList.length === 0) {
    return { submitted: false, reason: 'EMPTY_URL_LIST', urlCount: 0 };
  }

  const key = resolveIndexNowKey();
  const keyLocation = `${siteUrl}/indexnow-key.txt`;
  const doFetch = opts?.fetchImpl ?? fetch;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  const payload = JSON.stringify({
    host,
    key,
    keyLocation,
    urlList: urlList.slice(0, 10_000),
  });
  let lastStatus: number | undefined;
  try {
    for (const endpoint of INDEXNOW_ENDPOINTS) {
      const res = await doFetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: payload,
        signal: controller.signal,
      });
      lastStatus = res.status;
      const ok = res.status >= 200 && res.status < 300;
      if (ok) {
        if (redisService.isConnected()) {
          await redisService.setCache(todayKey, new Date().toISOString(), 12 * 3600);
        }
        return {
          submitted: true,
          statusCode: res.status,
          urlCount: urlList.length,
        };
      }
    }
    return {
      submitted: false,
      statusCode: lastStatus,
      reason: lastStatus ? `HTTP_${lastStatus}` : 'NO_ACCEPTED_ENDPOINT',
      urlCount: urlList.length,
    };
  } catch (err) {
    return {
      submitted: false,
      reason: err instanceof Error ? err.message : 'FETCH_ERROR',
      urlCount: urlList.length,
    };
  } finally {
    clearTimeout(timeout);
  }
}
