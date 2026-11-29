import { Request, Response, NextFunction } from 'express';

interface LatencyBucket {
  bucketKey: string;
  label: string;
  samples: number[];
  requests: number;
  errors5xx: number;
}

const BUCKET_WINDOW_MS = 5 * 60 * 1000;
const MAX_BUCKETS = 24;
const MAX_SAMPLES_PER_BUCKET = 600;

function formatIctHHMM(tsMs: number): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(tsMs));
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(1));
}

class AdminTelemetryCollector {
  private readonly buckets = new Map<string, LatencyBucket>();
  private totalRequests = 0;
  private total5xx = 0;

  middleware = (req: Request, res: Response, next: NextFunction): void => {
    if (req.path === '/api/v1/admin/telemetry/stream') {
      next();
      return;
    }
    const startNs = process.hrtime.bigint();
    res.on('finish', () => {
      const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
      this.record(elapsedMs, res.statusCode);
    });
    next();
  };

  record(durationMs: number, statusCode: number): void {
    const now = Date.now();
    const slotStart = Math.floor(now / BUCKET_WINDOW_MS) * BUCKET_WINDOW_MS;
    const key = String(slotStart);
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = {
        bucketKey: key,
        label: formatIctHHMM(slotStart),
        samples: [],
        requests: 0,
        errors5xx: 0,
      };
      this.buckets.set(key, bucket);
      while (this.buckets.size > MAX_BUCKETS) {
        const oldestKey = this.buckets.keys().next().value;
        if (!oldestKey) break;
        this.buckets.delete(oldestKey);
      }
    }

    bucket.requests += 1;
    if (statusCode >= 500) {
      bucket.errors5xx += 1;
      this.total5xx += 1;
    }
    this.totalRequests += 1;

    if (bucket.samples.length < MAX_SAMPLES_PER_BUCKET) {
      bucket.samples.push(durationMs);
    } else {
      const replaceIdx = bucket.requests % MAX_SAMPLES_PER_BUCKET;
      bucket.samples[replaceIdx] = durationMs;
    }
  }

  getSnapshot() {
    const series = Array.from(this.buckets.values()).map((b) => {
      const sorted = [...b.samples].sort((x, y) => x - y);
      return {
        hour: b.label,
        timestampMs: Number(b.bucketKey),
        p50: percentile(sorted, 50),
        p95: percentile(sorted, 95),
        p99: percentile(sorted, 99),
        requests: b.requests,
        errors5xx: b.errors5xx,
      };
    });

    const latestSamples = Array.from(this.buckets.values())
      .slice(-3)
      .flatMap((b) => b.samples)
      .sort((a, b) => a - b);

    return {
      currentP50Ms: percentile(latestSamples, 50),
      currentP95Ms: percentile(latestSamples, 95),
      currentP99Ms: percentile(latestSamples, 99),
      totalRequests: this.totalRequests,
      total5xx: this.total5xx,
      series,
    };
  }
}

export const adminTelemetryCollector = new AdminTelemetryCollector();
