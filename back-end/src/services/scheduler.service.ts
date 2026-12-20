import { Queue, Worker } from 'bullmq';
import { config } from '../config';
import { redisService } from './redis.service';
import { aiEngineService } from './aiEngine.service';
import { socketService } from './socket.service';
import { subscriptionService } from './subscription.service';
import { syncStocksFromEngine, backfillOhlcv } from './stockSync.service';
import { autoBackfillIfNeeded } from './backfill.service';
import { submitDailyIndexNow } from './indexNow.service';
import { syncLatestMarketNews } from '../modules/community/newsSync.service';
import { runNewsTriageBatch } from '../modules/community/newsTriage.service';
import {
  runDigestPublishPass,
  runEditorialPublishPass,
  runStoryRankingPass,
} from '../modules/community/editorialDesk.service';
import { runCommunityRetention } from '../modules/community/retention.service';
import { getIctClock } from '../modules/community/cadence';
import {
  computeReplyDelayMs,
  runMemberDataCheckReply,
} from '../modules/community/aiReply.service';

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
let communityDeskQueue: Queue | null = null;
let communityReplyQueue: Queue | null = null;

let marketWorker: Worker | null = null;
let stockWorker: Worker | null = null;
let ohlcvWorker: Worker | null = null;
let communityDeskWorker: Worker | null = null;
let communityReplyWorker: Worker | null = null;
let schedulerStarted = false;

const MAX_REALTIME_SYMBOLS = 30;

function startBullWorkers(): void {
  if (schedulerStarted || !redisService.isConnected()) return;
  schedulerStarted = true;

  marketQueue = new Queue('market-sync', { connection: REDIS_CONNECTION });
  stockQueue = new Queue('stock-sync', { connection: REDIS_CONNECTION });
  ohlcvQueue = new Queue('ohlcv-backfill', { connection: REDIS_CONNECTION });
  communityDeskQueue = new Queue('community-desk', { connection: REDIS_CONNECTION });
  communityReplyQueue = new Queue('community-reply', { connection: REDIS_CONNECTION });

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
      if (type === 'seo-indexnow-eod') {
        const summary = await submitDailyIndexNow();
        console.log(
          `[Scheduler] IndexNow EOD ping: submitted=${summary.submitted} urls=${summary.urlCount}${summary.statusCode ? ` status=${summary.statusCode}` : ''}${summary.reason ? ` reason=${summary.reason}` : ''}`,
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

  communityDeskWorker = new Worker(
    'community-desk',
    async (job) => {
      const { type } = job.data as { type: string };
      return handleCommunityDeskJob(type);
    },
    { connection: REDIS_CONNECTION, concurrency: 1 },
  );

  communityDeskWorker.on('failed', (job, err) => {
    console.error(`[CommunityDesk] job ${job?.name || job?.id} failed:`, err.message);
  });

  communityReplyWorker = new Worker(
    'community-reply',
    async (job) => {
      const { postId } = job.data as { postId: string };
      return runMemberDataCheckReply(postId);
    },
    { connection: REDIS_CONNECTION, concurrency: 1 },
  );

  communityReplyWorker.on('failed', (job, err) => {
    console.error(`[CommunityDesk] reply job ${job?.id} failed:`, err.message);
  });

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
  if (!marketQueue || !stockQueue || !communityDeskQueue) return;
  for (const queue of [marketQueue, stockQueue, communityDeskQueue]) {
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

  await stockQueue.add('seo-indexnow-eod', { type: 'seo-indexnow-eod' }, {
    repeat: { pattern: '45 15 * * 1-5', tz: 'Asia/Ho_Chi_Minh' },
    removeOnComplete: 3,
    removeOnFail: 3,
  });

  await marketQueue.add('eod-backfill-check', { type: 'eod-backfill-check' }, {
    repeat: { every: 15 * 60 * 1000 },
    removeOnComplete: 3,
    removeOnFail: 3,
  });

  // Community Editorial Desk recurring pipeline (ICT-aware)
  await communityDeskQueue.add('community-triage', { type: 'triage' }, {
    repeat: { every: 10 * 60 * 1000 },
    removeOnComplete: 3,
    removeOnFail: 5,
  });
  await communityDeskQueue.add('community-rank', { type: 'rank' }, {
    repeat: { every: 15 * 60 * 1000 },
    removeOnComplete: 3,
    removeOnFail: 5,
  });
  await communityDeskQueue.add('community-publish-check', { type: 'publish-window' }, {
    repeat: { every: 15 * 60 * 1000 },
    removeOnComplete: 5,
    removeOnFail: 5,
  });
  await communityDeskQueue.add('community-digest-foreign', { type: 'digest-foreign' }, {
    repeat: { pattern: '0 16 * * 5', tz: 'Asia/Ho_Chi_Minh' },
    removeOnComplete: 3,
    removeOnFail: 5,
  });
  await communityDeskQueue.add('community-digest-insider', { type: 'digest-insider' }, {
    repeat: { pattern: '30 9 * * 6', tz: 'Asia/Ho_Chi_Minh' },
    removeOnComplete: 3,
    removeOnFail: 5,
  });
  await communityDeskQueue.add('community-digest-dividend', { type: 'digest-dividend' }, {
    repeat: { pattern: '0 19 * * 0', tz: 'Asia/Ho_Chi_Minh' },
    removeOnComplete: 3,
    removeOnFail: 5,
  });
  await communityDeskQueue.add('community-digest-earnings', { type: 'digest-earnings' }, {
    repeat: { pattern: '0 20 * * 3', tz: 'Asia/Ho_Chi_Minh' },
    removeOnComplete: 3,
    removeOnFail: 5,
  });
  await communityDeskQueue.add('community-retention', { type: 'retention' }, {
    repeat: { pattern: '0 3 * * 0', tz: 'Asia/Ho_Chi_Minh' },
    removeOnComplete: 3,
    removeOnFail: 5,
  });

  console.log('[Scheduler] Recurring jobs scheduled');
}

/** Real production job dispatcher exported for Layer 2 seam tests as well as BullMQ worker. */
export async function handleCommunityDeskJob(type: string): Promise<unknown> {
  if (type === 'triage') {
    const clock = getIctClock(new Date());
    if (clock.hour < 7 || clock.hour >= 22) {
      return { skipped: 'OUTSIDE_TRIAGE_HOURS_ICT' };
    }
    return runNewsTriageBatch({ limit: 10 });
  }
  if (type === 'rank') {
    return runStoryRankingPass();
  }
  if (type === 'publish-window') {
    return runEditorialPublishPass();
  }
  if (type === 'digest-foreign') {
    return runDigestPublishPass('FOREIGN_FLOW');
  }
  if (type === 'digest-insider') {
    return runDigestPublishPass('INSIDER_DIGEST');
  }
  if (type === 'digest-dividend') {
    return runDigestPublishPass('DIVIDEND_CALENDAR');
  }
  if (type === 'digest-earnings') {
    return runDigestPublishPass('EARNINGS_RADAR');
  }
  if (type === 'retention') {
    return runCommunityRetention();
  }
  return { skipped: `UNKNOWN_JOB_TYPE:${type}` };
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

/** Enqueue delayed F5 AI data-check reply (30m ICT daytime, or 07:30 ICT next morning). */
export async function queueMemberAiReply(postId: string, now: Date = new Date()): Promise<string | null> {
  if (!communityReplyQueue) return null;
  const delay = computeReplyDelayMs(now);
  const job = await communityReplyQueue.add(
    'member-ai-reply',
    { postId },
    {
      jobId: `reply-${postId}`,
      delay,
      removeOnComplete: 20,
      removeOnFail: 20,
    },
  );
  return job.id ?? null;
}

export function shutdownScheduler(): void {
  marketWorker?.close();
  stockWorker?.close();
  ohlcvWorker?.close();
  communityDeskWorker?.close();
  communityReplyWorker?.close();
  void marketQueue?.close();
  void stockQueue?.close();
  void ohlcvQueue?.close();
  void communityDeskQueue?.close();
  void communityReplyQueue?.close();
}
