import { Queue, Worker } from 'bullmq';
import { config } from '../config';
import { redisService } from './redis.service';
import { aiEngineService } from './aiEngine.service';
import { socketService } from './socket.service';
import { subscriptionService } from './subscription.service';
import { syncStocksFromEngine, backfillOhlcv } from './stockSync.service';
import { autoBackfillIfNeeded } from './backfill.service';
import { syncLatestMarketNews } from '../modules/community/newsSync.service';

function parseRedisConnection(): { host: string; port: number; username?: string; password?: string; db?: number } {
  const url = new URL(config.redisUrl);
  return {
    host: url.hostname || 'localhost',
    port: parseInt(url.port || '6379', 10),
    username: url.username || undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db: url.pathname.length > 1 ? Number(url.pathname.slice(1)) : undefined,
  };
}

const REDIS_CONNECTION = parseRedisConnection();

let marketQueue: Queue | null = null;
let stockQueue: Queue | null = null;
let ohlcvQueue: Queue | null = null;

let marketWorker: Worker | null = null;
let stockWorker: Worker | null = null;
let ohlcvWorker: Worker | null = null;
let schedulerStarted = false;

const MAX_REALTIME_SYMBOLS = 30;

function startBullWorkers(): void {
  if (schedulerStarted || !redisService.isConnected()) return;
  schedulerStarted = true;

  marketQueue = new Queue('market-sync', { connection: REDIS_CONNECTION });
  stockQueue = new Queue('stock-sync', { connection: REDIS_CONNECTION });
  ohlcvQueue = new Queue('ohlcv-backfill', { connection: REDIS_CONNECTION });

  marketWorker = new Worker(
    'market-sync',
    async (job) => {
      const { type } = job.data;

      if (type === 'indices') {
        const data = await aiEngineService.getIndices();
        await redisService.setCache('market:indices', data, config.cacheTtl.indices);
        socketService.emitMarketIndices(data);
      }

      if (type === 'breadth') {
        const data = await aiEngineService.getMarketBreadth();
        await redisService.setCache('market:breadth', data, config.cacheTtl.breadth);
        socketService.emitMarketBreadth(data);
      }

      if (type === 'snapshot') {
        const data = await aiEngineService.getMarketSnapshot();
        await redisService.setCache('market:snapshot', data, config.cacheTtl.snapshot);
        socketService.emitMarketSnapshot(data);
      }

      if (type === 'stock-ticks') {
        const symbols = (await subscriptionService.getSubscribedSymbols()).slice(0, MAX_REALTIME_SYMBOLS);
        if (symbols.length === 0) return;

        await Promise.all(
          symbols.map(async (symbol) => {
            try {
              const [quote, orderbook] = await Promise.all([
                aiEngineService.getQuote(symbol),
                aiEngineService.getOrderBook(symbol),
              ]);
              if (Number((quote as any)?.price ?? 0) > 0) {
                await redisService.setCache(`stock:${symbol}:quote`, quote, 0);
              }
              socketService.emitStockPrice(symbol, quote);
              socketService.emitOrderBook(symbol, orderbook);
            } catch (err) {
              console.error(`[Scheduler] Realtime tick failed for ${symbol}:`, err);
            }
          }),
        );
      }

      if (type === 'eod-backfill-check') {
        const result = await autoBackfillIfNeeded();
        if (result.triggered || result.reason.startsWith('Backfill failed:')) {
          console.log(`[Scheduler] ${result.reason}`);
        }
      }
    },
    { connection: REDIS_CONNECTION, concurrency: 3 },
  );

  stockWorker = new Worker(
    'stock-sync',
    async (job) => {
      const { type } = job.data;
      if (type === 'daily') {
        const count = await syncStocksFromEngine();
        console.log(`[Scheduler] Synced ${count} stocks to database`);
      }
      if (type === 'community-news-sync') {
        const summary = await syncLatestMarketNews();
        console.log(
          `[Scheduler] Community live news sync: fetched=${summary.fetched} inserted=${summary.inserted} updated=${summary.updated}`,
        );
      }
    },
    { connection: REDIS_CONNECTION, concurrency: 1 },
  );

  ohlcvWorker = new Worker(
    'ohlcv-backfill',
    async (job) => {
      const { symbol, interval, start, end } = job.data;
      const count = await backfillOhlcv(symbol, interval ?? '1D', start, end);
      console.log(`[Scheduler] Backfilled ${count} OHLCV rows for ${symbol}`);
      return { symbol, count };
    },
    { connection: REDIS_CONNECTION, concurrency: 2 },
  );

  marketWorker.on('failed', (job, err) => {
    console.error(`[Scheduler] market-sync job ${job?.id} failed:`, err.message);
  });

  void scheduleRecurringJobs();
  console.log('[Scheduler] Workers initialized');
}

export function initScheduler(): void {
  if (redisService.isConnected()) {
    startBullWorkers();
  } else {
    console.log('[Scheduler] Redis offline — BullMQ workers deferred until Redis connects');
    redisService.onConnected(async () => {
      startBullWorkers();
    });
  }
}

async function scheduleRecurringJobs(): Promise<void> {
  if (!marketQueue || !stockQueue) return;
  for (const queue of [marketQueue, stockQueue]) {
    const existing = await queue.getRepeatableJobs();
    for (const job of existing) {
      await queue.removeRepeatableByKey(job.key);
    }
  }

  // Skip background HTTP polling in both DNSE relay mode and local static DB/Redis view mode
  if (!config.dnse.enabled) {
    console.log('[Scheduler] Realtime market poll skipped (DNSE_ENABLED=false — static DB/Redis view mode)');
  } else {
    console.log('[Scheduler] Market poll skipped — DNSE WebSocket relay active');
  }

  await stockQueue.add('daily-stock-sync', { type: 'daily' }, {
    repeat: { every: 24 * 60 * 60 * 1000 },
    removeOnComplete: 3,
    removeOnFail: 3,
  });

  await stockQueue.add('community-news-sync', { type: 'community-news-sync' }, {
    repeat: { every: 20 * 60 * 1000 },
    removeOnComplete: 3,
    removeOnFail: 3,
  });

  await marketQueue.add('eod-backfill-check', { type: 'eod-backfill-check' }, {
    repeat: { every: 15 * 60 * 1000 },
    removeOnComplete: 3,
    removeOnFail: 3,
  });

  console.log('[Scheduler] Recurring jobs scheduled');
}

/** Queue OHLCV history backfill for a symbol */
export async function queueOhlcvBackfill(
  symbol: string,
  options?: { interval?: string; start?: string; end?: string },
): Promise<string> {
  if (!ohlcvQueue) {
    const count = await backfillOhlcv(symbol.toUpperCase(), options?.interval ?? '1D', options?.start, options?.end);
    return `inline-${symbol.toUpperCase()}-${count}`;
  }
  const job = await ohlcvQueue.add('backfill', {
    symbol: symbol.toUpperCase(),
    interval: options?.interval ?? '1D',
    start: options?.start,
    end: options?.end,
  });
  return job.id ?? '';
}

export function shutdownScheduler(): void {
  marketWorker?.close();
  stockWorker?.close();
  ohlcvWorker?.close();
  void marketQueue?.close();
  void stockQueue?.close();
  void ohlcvQueue?.close();
}
