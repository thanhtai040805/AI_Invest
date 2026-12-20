const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

const {
  parseOtlpHeaders,
  resolveOtlpSignalUrl,
  extractW3cTraceId,
  initTelemetry,
  shutdownTelemetry,
  createTraceContextMiddleware,
  createHttpAccessLogMiddleware,
} = require('../../dist/observability/telemetry');
const { trace } = require('@opentelemetry/api');

async function withServer(app, fn) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('parseOtlpHeaders preserves Base64 padding (=) inside Authorization Basic headers', () => {
  const parsed = parseOtlpHeaders('Authorization=Basic dXNlcjpwYXNz==, stream-name=aiinvest_traces');
  assert.deepEqual(parsed, {
    Authorization: 'Basic dXNlcjpwYXNz==',
    'stream-name': 'aiinvest_traces',
  });
  assert.deepEqual(parseOtlpHeaders(''), {});
  assert.deepEqual(parseOtlpHeaders(undefined), {});
});

test('resolveOtlpSignalUrl builds OpenObserve and standard OTLP URLs cleanly', () => {
  assert.equal(
    resolveOtlpSignalUrl('http://openobserve:5080/api/default/', 'traces'),
    'http://openobserve:5080/api/default/v1/traces',
  );
  assert.equal(
    resolveOtlpSignalUrl('http://openobserve:5080/api/default', 'metrics'),
    'http://openobserve:5080/api/default/v1/metrics',
  );
  assert.equal(
    resolveOtlpSignalUrl('http://otel-collector:4318/v1/traces', 'traces'),
    'http://otel-collector:4318/v1/traces',
  );
  assert.equal(
    resolveOtlpSignalUrl('http://ignored:4318', 'traces', 'http://custom:5080/api/org/v1/traces'),
    'http://custom:5080/api/org/v1/traces',
  );
});

test('extractW3cTraceId parses valid W3C traceparent and rejects all-zero/malformed headers', () => {
  assert.equal(
    extractW3cTraceId('00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'),
    '4bf92f3577b34da6a3ce929d0e0e4736',
  );
  assert.equal(
    extractW3cTraceId('00-00000000000000000000000000000000-00f067aa0ba902b7-01'),
    null,
  );
  assert.equal(extractW3cTraceId('invalid-header'), null);
});

test('initTelemetry stays strictly disabled (0-overhead) when OTEL_EXPORTER_OTLP_ENDPOINT is unset', () => {
  const status = initTelemetry({ NODE_ENV: 'test', OTEL_EXPORTER_OTLP_ENDPOINT: '' });
  assert.equal(status.enabled, false);
  assert.equal(status.serviceName, 'aiinvest-backend');
});

test('Trace context & JSON access logger correlate trace_id, suppress healthy probes, and log 503 probes', async () => {
  const emitted = [];
  const app = express();
  app.use(createTraceContextMiddleware());
  app.use(
    createHttpAccessLogMiddleware({
      format: 'json',
      isProduction: true,
      serviceName: 'aiinvest-backend',
      writeLine: (line) => emitted.push(JSON.parse(line)),
    }),
  );

  app.get('/api/ping', (_req, res) => res.json({ ok: true }));
  app.get('/api/ready', (req, res) => {
    if (req.query.fail === '1') {
      res.status(503).json({ status: 'draining' });
      return;
    }
    res.status(200).json({ status: 'ready' });
  });

  await withServer(app, async (base) => {
    const w3cTraceId = '4bf92f3577b34da6a3ce929d0e0e4736';
    const pingRes = await fetch(`${base}/api/ping`, {
      headers: {
        traceparent: `00-${w3cTraceId}-00f067aa0ba902b7-01`,
        'x-request-id': 'req-test-123456',
      },
    });
    assert.equal(pingRes.status, 200);
    assert.equal(pingRes.headers.get('x-trace-id'), w3cTraceId);
    assert.equal(pingRes.headers.get('x-request-id'), 'req-test-123456');

    // Healthy readiness probe should NOT spam structured logs
    const readyOk = await fetch(`${base}/api/ready`);
    assert.equal(readyOk.status, 200);

    // Unhealthy/draining readiness probe (503) MUST be logged as error
    const readyFail = await fetch(`${base}/api/ready?fail=1`);
    assert.equal(readyFail.status, 503);
  });

  assert.equal(emitted.length, 2, 'Expected /api/ping and failing /api/ready (200 probe suppressed)');
  assert.equal(emitted[0].event, 'http_request');
  assert.equal(emitted[0].path, '/api/ping');
  assert.equal(emitted[0].status, 200);
  assert.equal(emitted[0].level, 'info');
  assert.equal(emitted[0].trace_id, '4bf92f3577b34da6a3ce929d0e0e4736');
  assert.equal(emitted[0].request_id, 'req-test-123456');
  assert.equal(typeof emitted[0].duration_ms, 'number');

  assert.equal(emitted[1].path, '/api/ready');
  assert.equal(emitted[1].status, 503);
  assert.equal(emitted[1].level, 'error');
});

test('Real NodeSDK + OTLPTraceExporter wire test: sends traces with Basic Auth header to local OTLP receiver', async () => {
  const receivedRequests = [];
  const collector = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      receivedRequests.push({
        url: req.url,
        auth: req.headers.authorization,
        bytes: Buffer.concat(chunks).length,
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{}');
    });
  });

  await new Promise((resolve) => collector.listen(0, '127.0.0.1', resolve));
  const { port } = collector.address();

  try {
    // Load a fresh module copy so the module-level `initialized` guard starts clean.
    const modulePath = require.resolve('../../dist/observability/telemetry');
    delete require.cache[modulePath];
    const freshTelemetry = require('../../dist/observability/telemetry');

    const status = freshTelemetry.initTelemetry({
      NODE_ENV: 'test',
      OTEL_SERVICE_NAME: 'aiinvest-backend-wire-test',
      OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${port}/api/default`,
      OTEL_EXPORTER_OTLP_HEADERS: 'Authorization=Basic dXNlcjpwYXNz==',
      OTEL_METRIC_EXPORT_INTERVAL: '60000',
    });
    assert.equal(status.enabled, true);
    assert.equal(status.serviceName, 'aiinvest-backend-wire-test');

    const tracer = trace.getTracer('wire-test');
    tracer.startActiveSpan('test.virtual_arena.query', (span) => {
      span.setAttribute('aiinvest.module', 'observability');
      span.end();
    });

    await freshTelemetry.shutdownTelemetry();

    const traceReq = receivedRequests.find((r) => r.url === '/api/default/v1/traces');
    assert.ok(traceReq, `Expected OTLP POST to /api/default/v1/traces, got: ${JSON.stringify(receivedRequests)}`);
    assert.equal(traceReq.auth, 'Basic dXNlcjpwYXNz==');
    assert.ok(traceReq.bytes > 0, 'OTLP trace payload must be non-empty');
  } finally {
    await shutdownTelemetry().catch(() => {});
    await new Promise((resolve) => collector.close(resolve));
  }
});
