import type { Request, Response, NextFunction, RequestHandler } from 'express';

export interface ReadinessSnapshot {
  status: 'ready' | 'draining' | 'not_ready';
  timestamp: string;
  uptimeSeconds: number;
  checks: {
    postgres: 'ok' | 'error' | 'skipped';
    redis: 'connected' | 'fallback';
    draining: boolean;
  };
  error?: string;
}

export class ReadinessState {
  private draining = false;
  private drainingSince: string | null = null;

  isDraining(): boolean {
    return this.draining;
  }

  getDrainingSince(): string | null {
    return this.drainingSince;
  }

  beginDrain(): void {
    if (!this.draining) {
      this.draining = true;
      this.drainingSince = new Date().toISOString();
    }
  }

  reset(): void {
    this.draining = false;
    this.drainingSince = null;
  }
}

export const readinessState = new ReadinessState();

export interface ReadinessDependencies {
  checkPostgres: () => Promise<void>;
  isRedisConnected: () => boolean;
  state?: ReadinessState;
  timeoutMs?: number;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`Readiness probe timed out after ${timeoutMs}ms`)), timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function evaluateReadiness(
  deps: ReadinessDependencies,
): Promise<{ statusCode: 200 | 503; body: ReadinessSnapshot }> {
  const state = deps.state ?? readinessState;
  const timeoutMs = deps.timeoutMs ?? 2000;
  const timestamp = new Date().toISOString();
  const uptimeSeconds = Math.round(process.uptime());
  const redisStatus: 'connected' | 'fallback' = deps.isRedisConnected() ? 'connected' : 'fallback';

  if (state.isDraining()) {
    return {
      statusCode: 503,
      body: {
        status: 'draining',
        timestamp,
        uptimeSeconds,
        checks: {
          postgres: 'skipped',
          redis: redisStatus,
          draining: true,
        },
      },
    };
  }

  try {
    await withTimeout(deps.checkPostgres(), timeoutMs);
    return {
      statusCode: 200,
      body: {
        status: 'ready',
        timestamp,
        uptimeSeconds,
        checks: {
          postgres: 'ok',
          redis: redisStatus,
          draining: false,
        },
      },
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Database readiness check failed';
    return {
      statusCode: 503,
      body: {
        status: 'not_ready',
        timestamp,
        uptimeSeconds,
        checks: {
          postgres: 'error',
          redis: redisStatus,
          draining: false,
        },
        error: message,
      },
    };
  }
}

/**
 * Forces HTTP/1.1 keep-alive connections from Nginx to close cleanly after
 * completing their current in-flight response once graceful draining begins.
 */
export function createGracefulDrainMiddleware(state: ReadinessState = readinessState): RequestHandler {
  return (_req: Request, res: Response, next: NextFunction): void => {
    if (state.isDraining()) {
      res.setHeader('Connection', 'close');
    }
    next();
  };
}

/**
 * Kubernetes / Docker Compose Readiness Probe (`GET /api/ready`).
 * Distinct from Liveness (`GET /api/health`): returns 503 immediately on SIGTERM
 * draining or when PostgreSQL cannot answer a lightweight `SELECT 1`.
 */
export function createReadinessHandler(deps: ReadinessDependencies): RequestHandler {
  return async (_req: Request, res: Response): Promise<void> => {
    res.setHeader('Cache-Control', 'no-store');
    const result = await evaluateReadiness(deps);
    res.status(result.statusCode).json(result.body);
  };
}
