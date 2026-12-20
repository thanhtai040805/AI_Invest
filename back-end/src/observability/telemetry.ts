import crypto from 'crypto';
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import morgan from 'morgan';
import { context, trace } from '@opentelemetry/api';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { OTLPMetricExporter } from '@opentelemetry/exporter-metrics-otlp-http';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { ExpressInstrumentation } from '@opentelemetry/instrumentation-express';
import { IORedisInstrumentation } from '@opentelemetry/instrumentation-ioredis';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { ATTR_SERVICE_NAME, ATTR_SERVICE_VERSION } from '@opentelemetry/semantic-conventions';

export interface TelemetryStatus {
  enabled: boolean;
  serviceName: string;
  logFormat: 'combined' | 'json';
}

const W3C_TRACEPARENT_RE = /^[0-9a-f]{2}-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/i;
const SAFE_REQUEST_ID_RE = /^[A-Za-z0-9._-]{8,64}$/;
const SILENT_PROBE_PATHS = new Set(['/api/health', '/api/ready']);

let sdkInstance: NodeSDK | null = null;
let initialized = false;
let telemetryEnabled = false;
let activeServiceName = 'aiinvest-backend';

/**
 * Parses standard OTEL_EXPORTER_OTLP_HEADERS (`k1=v1,k2=v2`) while preserving
 * trailing `=` characters inside Base64 Basic Auth credentials.
 */
export function parseOtlpHeaders(raw?: string): Record<string, string> {
  const headers: Record<string, string> = {};
  if (!raw || !raw.trim()) return headers;

  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    const value = trimmed.slice(eqIndex + 1).trim();
    if (key && value) {
      headers[key] = decodeURIComponent(value);
    }
  }
  return headers;
}

/**
 * Resolves standard OTLP/HTTP signal endpoints (`.../v1/traces`, `.../v1/metrics`)
 * from either an OpenObserve base org URL (`http://openobserve:5080/api/default`)
 * or a standard OTel Collector URL (`http://otel-collector:4318`).
 */
export function resolveOtlpSignalUrl(
  baseEndpoint: string,
  signal: 'traces' | 'metrics',
  explicitOverride?: string,
): string {
  const override = explicitOverride?.trim();
  if (override) return override;

  const cleanBase = baseEndpoint.trim().replace(/\/+$/, '');
  const suffix = `/v1/${signal}`;
  if (cleanBase.endsWith(suffix)) return cleanBase;
  return `${cleanBase}${suffix}`;
}

export function resolveLogFormat(env: NodeJS.ProcessEnv = process.env): 'combined' | 'json' {
  return env.LOG_FORMAT?.trim().toLowerCase() === 'json' ? 'json' : 'combined';
}

export function getTelemetryStatus(env: NodeJS.ProcessEnv = process.env): TelemetryStatus {
  return {
    enabled: telemetryEnabled,
    serviceName: activeServiceName,
    logFormat: resolveLogFormat(env),
  };
}

/**
 * Initializes OpenTelemetry NodeSDK strictly opt-in when OTEL_EXPORTER_OTLP_ENDPOINT
 * (or a signal-specific override) is configured. Zero overhead when unset.
 */
export function initTelemetry(env: NodeJS.ProcessEnv = process.env): TelemetryStatus {
  if (initialized) return getTelemetryStatus(env);
  initialized = true;

  activeServiceName = (env.OTEL_SERVICE_NAME || 'aiinvest-backend').trim() || 'aiinvest-backend';
  const disabled = env.OTEL_SDK_DISABLED?.trim().toLowerCase() === 'true';
  const baseEndpoint = (env.OTEL_EXPORTER_OTLP_ENDPOINT || '').trim();
  const tracesOverride = (env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT || '').trim();
  const metricsOverride = (env.OTEL_EXPORTER_OTLP_METRICS_ENDPOINT || '').trim();

  if (disabled || (!baseEndpoint && !tracesOverride && !metricsOverride)) {
    telemetryEnabled = false;
    return getTelemetryStatus(env);
  }

  try {
    const headers = parseOtlpHeaders(env.OTEL_EXPORTER_OTLP_HEADERS);
    const tracesUrl = resolveOtlpSignalUrl(baseEndpoint, 'traces', tracesOverride);
    const metricsUrl = resolveOtlpSignalUrl(baseEndpoint, 'metrics', metricsOverride);
    const exportIntervalMs = Math.max(
      10_000,
      Number.parseInt(env.OTEL_METRIC_EXPORT_INTERVAL || '30000', 10) || 30_000,
    );

    const resource = resourceFromAttributes({
      [ATTR_SERVICE_NAME]: activeServiceName,
      [ATTR_SERVICE_VERSION]: env.npm_package_version || '1.0.0',
      'deployment.environment.name': env.NODE_ENV || 'development',
    });

    const sdk = new NodeSDK({
      resource,
      traceExporter: new OTLPTraceExporter({
        url: tracesUrl,
        headers,
      }),
      metricReaders: [
        new PeriodicExportingMetricReader({
          exporter: new OTLPMetricExporter({
            url: metricsUrl,
            headers,
          }),
          exportIntervalMillis: exportIntervalMs,
        }),
      ],
      instrumentations: [
        new HttpInstrumentation({
          ignoreIncomingRequestHook: (req) => {
            const pathOnly = (req.url || '').split('?')[0];
            return SILENT_PROBE_PATHS.has(pathOnly);
          },
        }),
        new ExpressInstrumentation(),
        new IORedisInstrumentation(),
      ],
    });

    sdk.start();
    sdkInstance = sdk;
    telemetryEnabled = true;
    console.log(
      `[Telemetry] OpenTelemetry OTLP enabled (service=${activeServiceName}, traces=${tracesUrl})`,
    );
  } catch (err) {
    telemetryEnabled = false;
    sdkInstance = null;
    console.warn('[Telemetry] OpenTelemetry initialization failed — continuing without OTLP:', err);
  }

  return getTelemetryStatus(env);
}

export async function shutdownTelemetry(): Promise<void> {
  const sdk = sdkInstance;
  sdkInstance = null;
  telemetryEnabled = false;
  if (!sdk) return;
  try {
    await sdk.shutdown();
    console.log('[Telemetry] OpenTelemetry flushed and shut down cleanly');
  } catch (err) {
    console.warn('[Telemetry] OpenTelemetry shutdown warning:', err);
  }
}

export function extractW3cTraceId(headerValue?: string | string[]): string | null {
  const raw = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (!raw) return null;
  const match = W3C_TRACEPARENT_RE.exec(raw.trim());
  if (!match) return null;
  const traceId = match[1].toLowerCase();
  return /^0+$/.test(traceId) ? null : traceId;
}

export function getActiveTraceContext(): { traceId: string; spanId: string } | null {
  const span = trace.getSpan(context.active());
  if (!span) return null;
  const sc = span.spanContext();
  if (!sc?.traceId || /^0+$/.test(sc.traceId)) return null;
  return { traceId: sc.traceId, spanId: sc.spanId };
}

export interface CorrelatedRequest extends Request {
  requestId?: string;
  traceId?: string;
  spanId?: string;
}

/**
 * Propagates or generates request/trace correlation IDs and exposes them via
 * `X-Request-Id` and `X-Trace-Id` headers for end-to-end debugging.
 */
export function createTraceContextMiddleware(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const correlated = req as CorrelatedRequest;
    const incomingReqId = req.headers['x-request-id'];
    const rawReqId = Array.isArray(incomingReqId) ? incomingReqId[0] : incomingReqId;
    const requestId =
      rawReqId && SAFE_REQUEST_ID_RE.test(rawReqId.trim())
        ? rawReqId.trim()
        : crypto.randomBytes(8).toString('hex');

    const active = getActiveTraceContext();
    const traceId =
      active?.traceId ||
      extractW3cTraceId(req.headers.traceparent) ||
      crypto.randomBytes(16).toString('hex');

    correlated.requestId = requestId;
    correlated.traceId = traceId;
    if (active?.spanId) {
      correlated.spanId = active.spanId;
    }

    res.setHeader('X-Request-Id', requestId);
    res.setHeader('X-Trace-Id', traceId);
    next();
  };
}

export interface AccessLogOptions {
  format: 'combined' | 'json';
  isProduction: boolean;
  serviceName?: string;
  writeLine?: (line: string) => void;
}

/**
 * Structured JSON access logger (with `trace_id` & `duration_ms`) for Vector + OpenObserve,
 * falling back to standard Morgan formatting when `LOG_FORMAT` is not `json`.
 */
export function createHttpAccessLogMiddleware(options: AccessLogOptions): RequestHandler {
  if (options.format !== 'json') {
    return morgan(options.isProduction ? 'combined' : 'dev');
  }

  const service = options.serviceName || activeServiceName;
  const writeLine = options.writeLine || ((line: string) => process.stdout.write(`${line}\n`));

  return (req: Request, res: Response, next: NextFunction): void => {
    const startNs = process.hrtime.bigint();
    res.on('finish', () => {
      const pathOnly = (req.originalUrl || req.url || '').split('?')[0];
      const status = res.statusCode;

      // Suppress noisy 200 Docker probe traffic while always logging 5xx/503 probe failures.
      if (SILENT_PROBE_PATHS.has(pathOnly) && status < 400) {
        return;
      }

      const durationMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
      const correlated = req as CorrelatedRequest;
      const active = getActiveTraceContext();
      const level = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';

      const record = {
        timestamp: new Date().toISOString(),
        level,
        event: 'http_request',
        service,
        method: req.method,
        path: pathOnly,
        status,
        duration_ms: Math.round(durationMs * 100) / 100,
        request_id: correlated.requestId || null,
        trace_id: active?.traceId || correlated.traceId || null,
        span_id: active?.spanId || correlated.spanId || null,
        ip: req.ip || req.socket?.remoteAddress || null,
        content_length: res.getHeader('content-length') || null,
      };
      writeLine(JSON.stringify(record));
    });
    next();
  };
}
