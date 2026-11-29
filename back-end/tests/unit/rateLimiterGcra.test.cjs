const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const jwt = require('jsonwebtoken');

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-32-bytes-minimum!!';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-32-bytes-minimum!';
process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-service-token-32bytes';
process.env.AI_ENGINE_ADMIN_TOKEN = 'test-ai-engine-admin-token-32bytes!';
process.env.ADMIN_MFA_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const {
  BoundedLocalGcraStore,
  createGcraRateLimiter,
  defaultLocalGcraStore,
  normalizeIpAddress,
  resolveVerifiedUserId,
  GCRA_LUA_SCRIPT,
  CONCURRENCY_ACQUIRE_LUA_SCRIPT,
} = require('../../dist/middleware/gcraEngine');
const {
  aiLimiter,
  authLimiter,
  orderWriteLimiter,
} = require('../../dist/middleware/rateLimiter');

function createMockRes() {
  const res = new EventEmitter();
  res.statusCode = 200;
  res.headers = {};
  res.body = null;
  res.headersSent = false;
  res.setHeader = (k, v) => {
    res.headers[String(k).toLowerCase()] = v;
  };
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (payload) => {
    res.body = payload;
    res.headersSent = true;
    return res;
  };
  res.send = (payload) => {
    res.body = payload;
    res.headersSent = true;
    return res;
  };
  return res;
}

function invokeMiddleware(middleware, req) {
  return new Promise((resolve) => {
    const res = createMockRes();
    let settled = false;
    const done = (blocked) => {
      if (settled) return;
      settled = true;
      resolve({ blocked, statusCode: res.statusCode, headers: res.headers, body: res.body, res });
    };
    const origJson = res.json;
    res.json = (payload) => {
      origJson(payload);
      done(true);
      return res;
    };
    middleware(req, res, () => done(false));
  });
}

test('L1: GCRA math enforces exact burst, refill interval, cost weight, and eliminates 2x boundary spikes', () => {
  const store = new BoundedLocalGcraStore(100, false);
  const emission = 6_000; // 10 req / 60s
  const burst = 4;
  const limitMs = emission * burst; // 24,000ms

  // 4 immediate requests at t = 1_000_000 succeed
  for (let i = 0; i < 4; i += 1) {
    const d = store.evaluate('rl:test:u1', emission, limitMs, 1, burst, 1_000_000);
    assert.equal(d.allowed, true);
    assert.equal(d.remaining, 3 - i);
  }

  // 5th immediate request is rejected with exact 6000ms retry-after
  const fifth = store.evaluate('rl:test:u1', emission, limitMs, 1, burst, 1_000_000);
  assert.equal(fifth.allowed, false);
  assert.equal(fifth.remaining, 0);
  assert.equal(fifth.retryAfterMs, 6_000);

  // Still blocked 1ms before refill
  const early = store.evaluate('rl:test:u1', emission, limitMs, 1, burst, 1_005_999);
  assert.equal(early.allowed, false);
  assert.equal(early.retryAfterMs, 1);

  // Accepted exactly at t + 6000ms
  const refilled = store.evaluate('rl:test:u1', emission, limitMs, 1, burst, 1_006_000);
  assert.equal(refilled.allowed, true);
  assert.equal(refilled.remaining, 0);

  // Cost-weighted check: cost=3 consumes 3 of 4 burst units, next cost=3 requires 12s wait
  const c1 = store.evaluate('rl:test:weighted', emission, limitMs, 3, burst, 2_000_000);
  assert.equal(c1.allowed, true);
  assert.equal(c1.remaining, 1);
  const c2 = store.evaluate('rl:test:weighted', emission, limitMs, 3, burst, 2_000_000);
  assert.equal(c2.allowed, false);
  assert.equal(c2.retryAfterMs, 12_000);

  // Boundary spike immunity: across a 60s window around a minute mark (59.9s -> 60.1s),
  // a Fixed Window would allow 20 requests; GCRA caps strictly at burst (4) in 200ms!
  let allowedAcrossBoundary = 0;
  for (let i = 0; i < 10; i += 1) {
    const r = store.evaluate('rl:test:boundary', emission, limitMs, 1, burst, 59_900);
    if (r.allowed) allowedAcrossBoundary += 1;
  }
  for (let i = 0; i < 10; i += 1) {
    const r = store.evaluate('rl:test:boundary', emission, limitMs, 1, burst, 60_100);
    if (r.allowed) allowedAcrossBoundary += 1;
  }
  assert.equal(allowedAcrossBoundary, 4);
});

test('L1: BoundedLocalGcraStore enforces hard LRU cap to prevent OOM under IP flood', () => {
  const store = new BoundedLocalGcraStore(50, false);
  for (let i = 0; i < 200; i += 1) {
    store.evaluate(`rl:flood:ip:10.0.${Math.floor(i / 250)}.${i % 250}`, 1000, 5000, 1, 5, 1_000_000 + i);
  }
  assert.equal(store.size(), 50);
});

test('L1: IPv6 /64 normalization and verified JWT identity isolate users behind Vietnam CGNAT', async () => {
  assert.equal(normalizeIpAddress('::ffff:14.161.22.10'), '14.161.22.10');
  assert.equal(
    normalizeIpAddress('2001:db8:abcd:1234:1111::1'),
    normalizeIpAddress('2001:0db8:abcd:1234:ffff:eeee:dddd:cccc'),
  );

  const tokenA = jwt.sign({ userId: 'user-cgnat-a', type: 'access' }, process.env.JWT_ACCESS_SECRET);
  const tokenB = jwt.sign({ userId: 'user-cgnat-b', type: 'access' }, process.env.JWT_ACCESS_SECRET);
  const forgedToken = jwt.sign({ userId: 'user-forged', type: 'access' }, 'wrong-attacker-secret');

  assert.equal(resolveVerifiedUserId({ headers: { authorization: `Bearer ${tokenA}` } }), 'user-cgnat-a');
  assert.equal(resolveVerifiedUserId({ headers: { authorization: `Bearer ${forgedToken}` } }), null);

  defaultLocalGcraStore.clear();
  const limiter = createGcraRateLimiter({
    name: 'test_cgnat_order',
    rate: 2,
    windowMs: 60_000,
    burst: 2,
    storeOverride: { evalGcra: async () => null },
  });

  // User A exhausts burst (2/2) from shared CGNAT IP 14.161.22.10
  for (let i = 0; i < 2; i += 1) {
    const out = await invokeMiddleware(limiter, {
      ip: '14.161.22.10',
      headers: { authorization: `Bearer ${tokenA}` },
    });
    assert.equal(out.blocked, false);
    assert.match(out.headers['ratelimit-policy'], /^2;w=60;burst=2$/);
    assert.match(out.headers.ratelimit, /limit=2, remaining=\d+, reset=\d+/);
  }
  const blockedA = await invokeMiddleware(limiter, {
    ip: '14.161.22.10',
    headers: { authorization: `Bearer ${tokenA}` },
  });
  assert.equal(blockedA.blocked, true);
  assert.equal(blockedA.statusCode, 429);
  assert.ok(Number(blockedA.headers['retry-after']) >= 1);

  // User B on the EXACT SAME CGNAT IP is completely unaffected!
  const allowedB = await invokeMiddleware(limiter, {
    ip: '14.161.22.10',
    headers: { authorization: `Bearer ${tokenB}` },
  });
  assert.equal(allowedB.blocked, false);
});

test('L1: Distributed Concurrency Lease caps parallel streams, releases on close, and self-heals expired leases', async () => {
  defaultLocalGcraStore.clear();
  let now = 5_000_000;
  const limiter = createGcraRateLimiter({
    name: 'test_conc_ai',
    rate: 100,
    windowMs: 60_000,
    burst: 100,
    maxConcurrent: 2,
    concurrencyLeaseMs: 10_000,
    storeOverride: { evalGcra: async () => null },
    nowProvider: () => now,
  });

  const req = { ip: '198.51.100.20', headers: {} };
  const s1 = await invokeMiddleware(limiter, req);
  const s2 = await invokeMiddleware(limiter, req);
  const s3 = await invokeMiddleware(limiter, req);
  assert.equal(s1.blocked, false);
  assert.equal(s2.blocked, false);
  assert.equal(s3.blocked, true);
  assert.equal(s3.statusCode, 429);
  assert.equal(s3.body.code, 'CONCURRENCY_LIMIT_EXCEEDED');

  // Releasing stream 1 via response 'close' immediately frees a slot
  s1.res.emit('close');
  await new Promise((r) => setImmediate(r));
  const s4 = await invokeMiddleware(limiter, req);
  assert.equal(s4.blocked, false);

  // Simulate process crash (neither s2 nor s4 calls close): advancing clock past TTL heals cleanly
  now += 10_500;
  const s5 = await invokeMiddleware(limiter, req);
  assert.equal(s5.blocked, false);
});

test('L1: Internal service bypass, dual-layer authLimiter, orderWriteLimiter, and aiLimiter exemptions', async () => {
  defaultLocalGcraStore.clear();

  // 1. Verified internal token bypasses orderWriteLimiter
  for (let i = 0; i < 8; i += 1) {
    const out = await invokeMiddleware(orderWriteLimiter, {
      ip: '172.18.0.5',
      headers: { 'x-internal-token': process.env.INTERNAL_SERVICE_TOKEN },
    });
    assert.equal(out.blocked, false);
  }

  // 2. Forged internal token does NOT bypass orderWriteLimiter (burst=4 -> 5th blocked)
  let orderBlocks = 0;
  for (let i = 0; i < 6; i += 1) {
    const out = await invokeMiddleware(orderWriteLimiter, {
      ip: '172.18.0.6',
      headers: { 'x-internal-token': 'wrong-token-value-12345678901234567' },
    });
    if (out.blocked) orderBlocks += 1;
  }
  assert.equal(orderBlocks, 2);

  // 3. Dual-layer authLimiter blocks credential stuffing against 1 email across rotating IPs
  let acctBlocked = null;
  for (let i = 0; i < 7; i += 1) {
    const out = await invokeMiddleware(authLimiter, {
      ip: `203.0.113.${i + 1}`,
      headers: {},
      body: { email: 'victim@aiinvest.cloud' },
    });
    if (out.blocked) {
      acctBlocked = out;
      break;
    }
  }
  assert.ok(acctBlocked, 'Expected 6th rotating-IP attempt against same email to be blocked');
  assert.equal(acctBlocked.statusCode, 429);
  assert.equal(acctBlocked.body.code, 'AUTH_ACCOUNT_RATE_LIMITED');

  // 4. Backward-compatibility: aiLimiter exempts GET, memory CRUD, and session DELETE
  for (let i = 0; i < 12; i += 1) {
    const getOut = await invokeMiddleware(aiLimiter, {
      method: 'GET',
      path: '/research-chat/sessions',
      originalUrl: '/api/v1/ai/research-chat/sessions',
      ip: '10.0.0.50',
      headers: {},
    });
    assert.equal(getOut.blocked, false);

    const memOut = await invokeMiddleware(aiLimiter, {
      method: 'PATCH',
      path: '/research-chat/memories/m1',
      originalUrl: '/api/v1/ai/research-chat/memories/m1',
      ip: '10.0.0.50',
      headers: {},
    });
    assert.equal(memOut.blocked, false);
  }
});

test('L2: Lua scripts and Nginx edge config satisfy PROD 429, Anti-Slowloris, HTTP/2, and Anti-Spoof contracts', () => {
  assert.match(GCRA_LUA_SCRIPT, /redis\.call\('TIME'\)/);
  assert.match(GCRA_LUA_SCRIPT, /PSETEX/);
  assert.match(CONCURRENCY_ACQUIRE_LUA_SCRIPT, /ZREMRANGEBYSCORE/);

  const repoRoot = path.resolve(__dirname, '../../..');
  const nginxDockerfile = fs.readFileSync(path.join(repoRoot, 'nginx/Dockerfile'), 'utf8');
  assert.match(nginxDockerfile, /^FROM nginx:1\.30-alpine/m);
  assert.doesNotMatch(nginxDockerfile, /nginx:1\.27/);

  const nginx = fs.readFileSync(path.join(repoRoot, 'nginx/nginx.conf'), 'utf8');
  assert.match(nginx, /worker_connections 4096;/);
  assert.match(nginx, /http2 on;/);
  assert.match(nginx, /real_ip_header CF-Connecting-IP;/);
  assert.match(nginx, /set_real_ip_from 173\.245\.48\.0\/20;/);
  assert.match(nginx, /limit_req_status 429;/);
  assert.match(nginx, /limit_conn_status 429;/);
  assert.match(nginx, /limit_conn_zone \$binary_remote_addr zone=addr_conn_zone/);
  assert.match(nginx, /zone=public_auth_zone/);
  assert.match(nginx, /zone=public_api_zone/);
  assert.match(nginx, /zone=ws_handshake_zone/);
  assert.match(nginx, /proxy_set_header X-Forwarded-For \$remote_addr;/);
  assert.doesNotMatch(nginx, /\$proxy_add_x_forwarded_for/);
  assert.match(nginx, /location \/api\/v1\/admin\/auth\//);
  assert.match(nginx, /X-Robots-Tag "noindex, nofollow"/);
  assert.match(nginx, /X-Frame-Options "DENY"/);
});
