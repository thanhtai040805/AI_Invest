import './observability/bootstrap';
import express from 'express';
import http from 'http';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';

(BigInt.prototype as any).toJSON = function () {
  return Number(this);
};
import { config } from './config';
import prisma from './config/database';
import { errorHandler } from './middleware/errorHandler';
import {
  aiLimiter,
  aiReadLimiter,
  marketLimiter,
  screenerLimiter,
  portfolioLimiter,
  adminApiLimiter,
} from './middleware/rateLimiter';
import { socketService } from './services/socket.service';
import { redisService } from './services/redis.service';
import { initScheduler, shutdownScheduler } from './services/scheduler.service';
import { dnseRelayService } from './services/dnseRelay.service';
import { aiEngineService } from './services/aiEngine.service';
import { autoBackfillIfNeeded } from './services/backfill.service';
import {
  createGracefulDrainMiddleware,
  createReadinessHandler,
  readinessState,
} from './services/readiness.service';
import {
  createHttpAccessLogMiddleware,
  createTraceContextMiddleware,
  getTelemetryStatus,
  resolveLogFormat,
  shutdownTelemetry,
} from './observability/telemetry';


// Route modules
import authRoutes from './modules/auth/auth.routes';
import marketRoutes, { warmMarketCaches } from './modules/market/market.routes';
import stockRoutes from './modules/stock/stock.routes';
import stockAdminRoutes from './modules/stock/stock.admin.routes';
import screenerRoutes from './modules/screener/screener.routes';
import portfolioRoutes from './modules/portfolio/portfolio.routes';
import aiRoutes from './modules/ai/ai.routes';
import communityRoutes from './modules/community/community.routes';
import workspaceRoutes from './modules/workspace/workspace.routes';
import billingRoutes, { RawBodyRequest } from './modules/billing/billing.routes';
import { billingService } from './modules/billing/billing.service';
import notificationsRoutes from './modules/notifications/notifications.routes';
import arenaRoutes from './modules/arena/arena.routes';
import replayRoutes from './modules/replay/replay.routes';
import adminRoutes from './modules/admin/admin.routes';
import { adminTelemetryCollector } from './modules/admin/adminTelemetry.collector';
import { trafficRadarService } from './modules/admin/trafficRadar.service';
import { ipBlockService } from './modules/admin/ipBlock.service';

const app = express();
app.set('trust proxy', 1);
app.use(createGracefulDrainMiddleware(readinessState));
app.use(createTraceContextMiddleware());
const server = http.createServer(app);

// ── Security Middleware ────────────────────────────────
const isProduction = config.nodeEnv === 'production';

app.use(helmet({
  contentSecurityPolicy: isProduction
    ? {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'data:', 'https:'],
          connectSrc: ["'self'", config.aiEngineUrl, config.corsOrigin],
          frameSrc: ["'none'"],
          objectSrc: ["'none'"],
        },
      }
    : false,
  crossOriginEmbedderPolicy: false,
  hsts: isProduction ? { maxAge: 31536000, includeSubDomains: true, preload: true } : false,
}));

const corsOrigins = config.corsOrigin.includes(',')
  ? config.corsOrigin.split(',').map((o) => o.trim())
  : config.corsOrigin;

app.use(cors({
  origin: corsOrigins,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
  exposedHeaders: ['RateLimit', 'RateLimit-Policy', 'Retry-After', 'X-Request-Id', 'X-Trace-Id'],
  maxAge: 86400,
}));

app.use(
  compression({
    filter: (req, res) => {
      if (req.headers.accept === 'text/event-stream' || req.path.endsWith('/stream')) {
        return false;
      }
      return compression.filter(req, res);
    },
  }),
);
app.use(
  express.json({
    limit: '10mb',
    verify: (req, _res, buf) => {
      const r = req as RawBodyRequest;
      if (r.originalUrl && r.originalUrl.startsWith('/api/v1/billing/webhooks')) {
        r.rawBody = Buffer.from(buf);
      }
    },
  }),
);
app.use(
  createHttpAccessLogMiddleware({
    format: resolveLogFormat(),
    isProduction,
  }),
);
app.use(adminTelemetryCollector.middleware);
app.use(trafficRadarService.middleware);
app.use(ipBlockService.middleware);

// ── Liveness & Readiness Probes ───────────────────────
// Liveness (/api/health): confirms Node.js event loop is responsive.
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
    dataProvider: config.dnse.enabled ? 'dnse' : 'legacy-poll',
    dnseRelay: config.dnse.enabled,
    aiEngine: aiEngineService.circuitBreakerStats,
    socketClients: socketService.getActiveConnections(),
  });
});

// Readiness (/api/ready): returns 503 immediately during SIGTERM graceful drain
// or when PostgreSQL cannot answer a lightweight ping. Used by Docker & rolling surge.
app.get(
  '/api/ready',
  createReadinessHandler({
    checkPostgres: async () => {
      await prisma.$queryRaw`SELECT 1`;
    },
    isRedisConnected: () => redisService.isConnected(),
    state: readinessState,
  }),
);

app.get('/api/health/detailed', async (_req, res) => {
  try {
    const streamStatus = await aiEngineService.getStreamStatus().catch(() => null);
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      dataProvider: config.dnse.enabled ? 'dnse' : 'legacy-poll',
      dnseRelay: config.dnse.enabled,
      aiEngine: {
        circuitBreaker: aiEngineService.circuitBreakerStats,
        stream: streamStatus,
      },
      socket: {
        activeConnections: socketService.getActiveConnections(),
      },
      telemetry: getTelemetryStatus(),
    });
  } catch {
    res.json({
      status: 'degraded',
      timestamp: new Date().toISOString(),
      aiEngine: 'unreachable',
    });
  }
});

// ── API Routes (dedicated per-tier GCRA rate limiting — no global override) ─
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/market', marketLimiter, marketRoutes);
app.use('/api/v1/stock', marketLimiter, stockRoutes);
app.use('/api/v1/stock', marketLimiter, stockAdminRoutes);
app.use('/api/v1/screener', screenerLimiter, screenerRoutes);
app.use('/api/v1/portfolio', portfolioLimiter, portfolioRoutes);
app.use('/api/v1/ai', aiReadLimiter, aiLimiter, aiRoutes);
app.use('/api/v1/community', portfolioLimiter, communityRoutes);
app.use('/api/v1/workspace', portfolioLimiter, workspaceRoutes);
app.use('/api/v1/billing', portfolioLimiter, billingRoutes);
app.use('/api/v1/notifications', portfolioLimiter, notificationsRoutes);
app.use('/api/v1/arena', portfolioLimiter, arenaRoutes);
app.use('/api/v1/replay', portfolioLimiter, replayRoutes);
app.use('/api/v1/admin', adminApiLimiter, adminRoutes);

// ── Error Handler ─────────────────────────────────────
app.use(errorHandler);

// ── Socket.IO ─────────────────────────────────────────
socketService.init(server);

// ── Bootstrap ─────────────────────────────────────────
async function bootstrap(): Promise<void> {
  try {
    await redisService.connect();
    await dnseRelayService.start();
    initScheduler();
  } catch (err) {
    console.warn('[Bootstrap] Redis/scheduler unavailable — API runs without cache/jobs:', err);
  }

  // Idempotency check: auto-backfill if today's session data is missing
  try {
    const result = await autoBackfillIfNeeded();
    console.log(`[Bootstrap] ${result.reason}`);
  } catch (err: any) {
    console.warn('[Bootstrap] Auto-backfill check failed:', err.message);
  }

  server.listen(config.port, () => {
    trafficRadarService.startBackgroundWorkers();
    billingService.startBackgroundWorkers();
    console.log(`
  ╔══════════════════════════════════════════════╗
  ║   AIInvest Backend v1.0                      ║
  ║   Port: ${config.port}                              ║
  ║   Env:  ${config.nodeEnv}                     ║
  ║   CORS: ${config.corsOrigin}            ║
  ║   Security: ${isProduction ? 'production' : 'development'}                    ║
  ╚══════════════════════════════════════════════╝
    `);
    void warmMarketCaches().catch((err) => console.warn('[Bootstrap] Market cache warm failed:', err));
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

// Graceful shutdown with zero-drop connection draining
let shutdownPromise: Promise<void> | null = null;

function resolveDrainDelayMs(): number {
  const raw = process.env.SHUTDOWN_DRAIN_DELAY_MS;
  if (raw !== undefined && raw.trim() !== '') {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.min(parsed, 15_000);
  }
  return isProduction ? 2_000 : 0;
}

async function shutdown(signal: string): Promise<void> {
  if (shutdownPromise) return shutdownPromise;

  shutdownPromise = (async () => {
    console.log(`[Shutdown] Received ${signal} — entering readiness drain state...`);
    readinessState.beginDrain();

    // Hard safety guard below Docker stop_grace_period (30s)
    const hardExitTimer = setTimeout(() => {
      console.error('[Shutdown] Graceful drain exceeded 20s deadline — forcing exit');
      process.exit(1);
    }, 20_000);
    hardExitTimer.unref?.();

    const drainDelayMs = resolveDrainDelayMs();
    if (drainDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, drainDelayMs));
    }

    // Stop background job producers before closing HTTP/DB connections
    shutdownScheduler();
    billingService.shutdown();
    await trafficRadarService.shutdown().catch((err) => console.warn('[Shutdown] trafficRadar error:', err));
    await dnseRelayService.stop().catch((err) => console.warn('[Shutdown] dnseRelay error:', err));

    // Close active HTTP listener while allowing in-flight requests to complete
    const httpClosePromise = new Promise<void>((resolve) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(() => resolve());
      if (typeof server.closeIdleConnections === 'function') {
        server.closeIdleConnections();
      }
    });

    // Close WebSockets so clients reconnect cleanly to the new replica behind Nginx
    socketService.shutdown();
    await httpClosePromise;

    await shutdownTelemetry();
    await redisService.disconnect().catch((err) => console.warn('[Shutdown] Redis disconnect error:', err));
    await prisma.$disconnect().catch((err) => console.warn('[Shutdown] Prisma disconnect error:', err));

    clearTimeout(hardExitTimer);
    console.log('[Shutdown] Clean exit complete');
    process.exit(0);
  })();

  return shutdownPromise;
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

export default app;
