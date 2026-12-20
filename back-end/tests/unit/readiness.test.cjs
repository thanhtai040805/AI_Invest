const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

const {
  ReadinessState,
  createGracefulDrainMiddleware,
  createReadinessHandler,
} = require('../../dist/services/readiness.service');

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

test('Readiness probe returns 200 ready when PostgreSQL responds and service is not draining', async () => {
  const state = new ReadinessState();
  const app = express();
  app.use(createGracefulDrainMiddleware(state));
  app.get(
    '/api/ready',
    createReadinessHandler({
      checkPostgres: async () => {},
      isRedisConnected: () => true,
      state,
    }),
  );

  await withServer(app, async (base) => {
    const res = await fetch(`${base}/api/ready`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const body = await res.json();
    assert.equal(body.status, 'ready');
    assert.equal(body.checks.postgres, 'ok');
    assert.equal(body.checks.redis, 'connected');
    assert.equal(body.checks.draining, false);
  });
});

test('Readiness probe degrades gracefully to 200 when Redis is in fallback mode but PostgreSQL is healthy', async () => {
  const state = new ReadinessState();
  const app = express();
  app.get(
    '/api/ready',
    createReadinessHandler({
      checkPostgres: async () => {},
      isRedisConnected: () => false,
      state,
    }),
  );

  await withServer(app, async (base) => {
    const res = await fetch(`${base}/api/ready`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, 'ready');
    assert.equal(body.checks.postgres, 'ok');
    assert.equal(body.checks.redis, 'fallback');
  });
});

test('Readiness probe returns 503 not_ready when PostgreSQL fails or times out', async () => {
  const state = new ReadinessState();
  const app = express();
  app.get(
    '/api/ready',
    createReadinessHandler({
      checkPostgres: async () => {
        throw new Error('ECONNREFUSED');
      },
      isRedisConnected: () => true,
      state,
      timeoutMs: 200,
    }),
  );

  await withServer(app, async (base) => {
    const res = await fetch(`${base}/api/ready`);
    assert.equal(res.status, 503);
    const body = await res.json();
    assert.equal(body.status, 'not_ready');
    assert.equal(body.checks.postgres, 'error');
    assert.match(body.error, /ECONNREFUSED/);
  });
});

test('Readiness probe flips immediately to 503 draining on SIGTERM drain and sets Connection: close', async () => {
  const state = new ReadinessState();
  let dbCalls = 0;
  const app = express();
  app.use(createGracefulDrainMiddleware(state));
  app.get(
    '/api/ready',
    createReadinessHandler({
      checkPostgres: async () => {
        dbCalls += 1;
      },
      isRedisConnected: () => true,
      state,
    }),
  );

  await withServer(app, async (base) => {
    state.beginDrain();
    const res = await fetch(`${base}/api/ready`);
    assert.equal(res.status, 503);
    assert.equal(res.headers.get('connection'), 'close');
    const body = await res.json();
    assert.equal(body.status, 'draining');
    assert.equal(body.checks.postgres, 'skipped');
    assert.equal(body.checks.draining, true);
    assert.equal(dbCalls, 0, 'Draining probe must short-circuit without hitting PostgreSQL');
  });
});
