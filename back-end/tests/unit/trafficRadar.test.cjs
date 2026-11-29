const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-32-bytes-minimum!!';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-32-bytes-minimum!';
process.env.INTERNAL_SERVICE_TOKEN = 'test-internal-service-token-32bytes';
process.env.AI_ENGINE_ADMIN_TOKEN = 'test-ai-engine-admin-token-32bytes!';
process.env.ADMIN_MFA_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const {
  resolveGeoFromHeaders,
  parseUserAgent,
  translateRequestToHuman,
  maskIpForDisplay,
  normalizeBeaconRoute,
  normalizeBeaconTicker,
  normalizeFrictionPath,
  sanitizeControlChars,
  trafficRadarService,
} = require('../../dist/modules/admin/trafficRadar.service');

const {
  ipBlockService,
  computeBanIpHash,
} = require('../../dist/modules/admin/ipBlock.service');

test('L1: Cloudflare CF-IPCountry + CF-RAY PoP resolves exact Vietnamese cities and global regions', () => {
  const hanoi = resolveGeoFromHeaders('VN', 'a620ca4f2fe1fce0-HAN');
  assert.equal(hanoi.country, 'VN');
  assert.equal(hanoi.cityLabel, 'Hà Nội, VN');
  assert.ok(hanoi.lat > 20 && hanoi.lat < 22);

  const hcm = resolveGeoFromHeaders('VN', 'a620ca4f2fe1fce0-SGN');
  assert.equal(hcm.cityLabel, 'TP. Hồ Chí Minh, VN');
  assert.ok(hcm.lat > 10 && hcm.lat < 12);

  // Vietnam user routed through Singapore PoP remains attributed to Vietnam
  const vnViaSin = resolveGeoFromHeaders('VN', 'a620ca4f2fe1fce0-SIN');
  assert.equal(vnViaSin.country, 'VN');
  assert.equal(vnViaSin.countryName, 'Việt Nam');

  const us = resolveGeoFromHeaders('US', 'abc123-LAX');
  assert.equal(us.country, 'US');
  assert.equal(us.countryName, 'Hoa Kỳ');
});

test('L1: User-Agent parser, IP masking, and Vietnamese human translator classify bots, probes, and tickers', () => {
  assert.equal(parseUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1').device, 'MOBILE');
  assert.equal(parseUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131.0.0.0 Safari/537.36').browser, 'Chrome');
  assert.equal(parseUserAgent('python-requests/2.32.3').isBot, true);

  assert.equal(maskIpForDisplay('14.161.22.98'), '14.161.22.•••');
  assert.equal(maskIpForDisplay('2001:ee0:7b22:d0e0::1'), '2001:ee0:7b22:•••');

  const hpg = translateRequestToHuman('GET', '/api/v1/stock/HPG/ohlcv');
  assert.equal(hpg.ticker, 'HPG');
  assert.equal(hpg.eventType, 'TICKER_VIEW');
  assert.match(hpg.label, /HPG/);

  const probe = translateRequestToHuman('GET', '/.env');
  assert.equal(probe.suspiciousReason, 'SENSITIVE_PATH_PROBE');
  assert.equal(probe.eventType, null);
});

test('L1: Anti-DB-Bloat guards enforce 500-item RAM ring cap, zero bot DB events, 5s dedup, and 120/h user cap', () => {
  // Flood 650 bot probes: must stay strictly capped at 500 in RAM and queue 0 user DB events
  for (let i = 0; i < 650; i += 1) {
    trafficRadarService.captureHttpRequest(
      {
        method: 'GET',
        originalUrl: '/wp-login.php',
        path: '/wp-login.php',
        ip: `198.51.100.${i % 250}`,
        headers: {
          'user-agent': 'zgrab/0.x',
          'cf-ipcountry': 'RU',
          'cf-ray': `probe-${i}-FRA`,
        },
      },
      404,
      3.2,
    );
  }
  assert.equal(trafficRadarService.ringBuffer.length, 500);
  assert.equal(trafficRadarService.pendingUserEvents.length, 0);

  // Deduplication: identical event within 5s only queues once
  const first = trafficRadarService.enqueueUserEvent({
    userId: 'user-dedup-test',
    eventType: 'TICKER_VIEW',
    route: '/trade',
    ticker: 'FPT',
    label: 'Xem biểu đồ FPT',
    country: 'VN',
    device: 'DESKTOP',
  });
  const duplicate = trafficRadarService.enqueueUserEvent({
    userId: 'user-dedup-test',
    eventType: 'TICKER_VIEW',
    route: '/trade',
    ticker: 'FPT',
    label: 'Xem biểu đồ FPT',
    country: 'VN',
    device: 'DESKTOP',
  });
  assert.equal(first, true);
  assert.equal(duplicate, false);

  // Hourly per-user ceiling: max 120 distinct events/user/hour
  let accepted = 0;
  for (let i = 0; i < 150; i += 1) {
    const ok = trafficRadarService.enqueueUserEvent({
      userId: 'user-cap-test',
      eventType: 'TICKER_VIEW',
      route: '/trade',
      ticker: `SYM${i}`,
      label: `Xem SYM${i}`,
      country: 'VN',
      device: 'DESKTOP',
    });
    if (ok) accepted += 1;
  }
  assert.equal(accepted, 120);
});

test('L1: Temporary TTL IP Block enforces 403 on public routes, bypasses /admin, expires cleanly, and blocks self-lockout/loopback', async () => {
  ipBlockService.clearLocalStateForTests();
  const attackerIp = '185.220.101.44';
  const adminIp = '14.161.22.98';
  const adminIpHash = computeBanIpHash(adminIp);
  const t0 = 1_796_000_000_000;

  // 1. Hard anti-self-lockout rejection
  await assert.rejects(
    () =>
      ipBlockService.blockIp({
        rawIp: adminIp,
        durationMinutes: 15,
        reason: 'Self lockout test',
        actorEmailMask: 'ad***@aiinvest.vn',
        actorRole: 'SUPER_ADMIN',
        actorSessionIpHash: adminIpHash,
        actorRequestIp: adminIp,
        nowMs: t0,
      }),
    (err) => err && err.code === 'SELF_LOCKOUT_FORBIDDEN' && err.statusCode === 400,
  );

  // 2. Loopback protection rejection
  await assert.rejects(
    () =>
      ipBlockService.blockIp({
        rawIp: '127.0.0.1',
        durationMinutes: 15,
        reason: 'Loopback block attempt',
        actorEmailMask: 'ad***@aiinvest.vn',
        actorRole: 'SUPER_ADMIN',
        actorSessionIpHash: adminIpHash,
        actorRequestIp: adminIp,
        nowMs: t0,
      }),
    (err) => err && err.code === 'LOOPBACK_BLOCK_FORBIDDEN' && err.statusCode === 400,
  );

  // 3. Block attacker IP for 15 minutes
  const record = await ipBlockService.blockIp({
    rawIp: attackerIp,
    country: 'RU',
    countryName: 'Nga',
    durationMinutes: 15,
    reason: 'Quét lỗ hổng /wp-login.php liên tục',
    actorEmailMask: 'ad***@aiinvest.vn',
    actorRole: 'SUPER_ADMIN',
    actorSessionIpHash: adminIpHash,
    actorRequestIp: adminIp,
    nowMs: t0,
  });
  assert.equal(record.ipMasked, '185.220.101.•••');
  assert.equal(record.durationMinutes, 15);

  // Active before expiry
  const activeBefore = await ipBlockService.checkIpBlocked(attackerIp, t0 + 60_000);
  assert.ok(activeBefore);
  assert.equal(activeBefore.country, 'RU');

  // Auto-expired after 15m + 1s (without manual unblock)
  const afterExpiry = await ipBlockService.checkIpBlocked(attackerIp, t0 + 15 * 60_000 + 1_000);
  assert.equal(afterExpiry, null);

  // 4. Re-block with real current time and verify Express middleware behavior
  const liveRec = await ipBlockService.blockIp({
    rawIp: attackerIp,
    country: 'RU',
    countryName: 'Nga',
    durationMinutes: 15,
    reason: 'Test middleware 403',
    actorEmailMask: 'ad***@aiinvest.vn',
    actorRole: 'SUPER_ADMIN',
    actorSessionIpHash: adminIpHash,
    actorRequestIp: adminIp,
  });

  // Public endpoint must receive HTTP 403 IP_BLOCKED
  const publicResult = await new Promise((resolve) => {
    const headers = {};
    const req = {
      originalUrl: '/api/v1/market/overview',
      path: '/api/v1/market/overview',
      ip: attackerIp,
      headers: {},
    };
    const res = {
      setHeader(k, v) {
        headers[k] = v;
      },
      status(code) {
        return {
          json(body) {
            resolve({ blocked: true, status: code, body, headers });
          },
        };
      },
    };
    ipBlockService.middleware(req, res, () => resolve({ blocked: false }));
  });
  assert.equal(publicResult.blocked, true);
  assert.equal(publicResult.status, 403);
  assert.equal(publicResult.body.code, 'IP_BLOCKED');
  assert.ok(Number(publicResult.headers['Retry-After']) > 0);

  // Admin control plane MUST remain reachable (anti-lockout bypass invariant)
  const adminBypass = await new Promise((resolve) => {
    const req = {
      originalUrl: '/api/v1/admin/traffic/radar',
      path: '/api/v1/admin/traffic/radar',
      ip: attackerIp,
      headers: {},
    };
    const res = {
      status() {
        return { json() { resolve({ passed: false }); } };
      },
    };
    ipBlockService.middleware(req, res, () => resolve({ passed: true }));
  });
  assert.equal(adminBypass.passed, true);

  // 5. Unblock restores immediate public access
  const unblocked = await ipBlockService.unblockIp(liveRec.ipHash);
  assert.equal(unblocked.removed, true);
  assert.equal(await ipBlockService.checkIpBlocked(attackerIp), null);
});

test('L1: Security regressions — Tor/XX geo attribution, null-byte sanitization, beacon allowlist, and bounded FRICTION buckets', async () => {
  // 1. Tor (T1) and unknown/direct-IP traffic must NOT be misattributed to Vietnam (VN)
  const tor = resolveGeoFromHeaders('T1', 'abc-FRA', false);
  assert.equal(tor.country, 'TOR');
  assert.match(tor.countryName, /Tor/);

  const unknownPublic = resolveGeoFromHeaders('XX', undefined, false);
  assert.equal(unknownPublic.country, 'UNK');

  const missingPublic = resolveGeoFromHeaders(undefined, undefined, false);
  assert.equal(missingPublic.country, 'UNK');

  const localDev = resolveGeoFromHeaders(undefined, undefined, true);
  assert.equal(localDev.country, 'VN');

  // 2. Null-byte & control character sanitization + strict beacon allowlist
  assert.equal(sanitizeControlChars('/trade\u0000\u0007'), '/trade');
  assert.equal(normalizeBeaconRoute('/trade\u0000'), '/trade');
  assert.equal(normalizeBeaconRoute('/random-poison-route-999'), null);
  assert.equal(normalizeBeaconTicker('HPG\u0000'), 'HPG');
  assert.equal(normalizeBeaconTicker('FAKE TICKER!'), null);

  // Poisoned unauthenticated beacon must write 0 invalid keys and 0 null bytes into pendingRollups
  const beforeSize = trafficRadarService.pendingRollups.size;
  const beaconRes = trafficRadarService.ingestClientBeacon(
    {
      ip: '198.51.100.77',
      headers: { 'user-agent': 'Mozilla/5.0 Chrome/131.0' },
    },
    [
      { eventType: 'PAGE_VIEW', route: '/evil-random-path-xyz', ticker: 'BAD!!TICKER', label: 'x\u0000y' },
    ],
  );
  assert.equal(beaconRes.accepted, 0);
  assert.equal(trafficRadarService.pendingRollups.size, beforeSize);
  for (const key of trafficRadarService.pendingRollups.keys()) {
    assert.equal(/\u0000/.test(key), false);
  }

  // 3. FRICTION path normalization collapses random 429 paths into a single bounded bucket
  assert.equal(normalizeFrictionPath('/api/v1/market/random-uuid-1234', 429), '/api/v1/market/*');
  assert.equal(normalizeFrictionPath('/api/v1/market/another-random-9999', 429), '/api/v1/market/*');
  assert.equal(normalizeFrictionPath('/api/v1/stock/HPG/fundamentals', 500), '/api/v1/stock/:sym/fundamentals');

  // 4. RBAC fail-closed: getRadarSnapshot without canReadIam redacts selectableUsers and userId/emailMask
  trafficRadarService.captureHttpRequest(
    {
      method: 'GET',
      originalUrl: '/api/v1/stock/FPT/ohlcv',
      path: '/api/v1/stock/FPT/ohlcv',
      ip: '14.161.22.99',
      userId: '00000000-0000-0000-0000-000000000001',
      headers: { 'cf-ipcountry': 'VN', 'cf-ray': 'rbac-test-HAN', 'user-agent': 'Mozilla/5.0 Chrome/131.0' },
    },
    200,
    12.5,
  );
  const redactedSnap = await trafficRadarService.getRadarSnapshot({ days: 7, canReadIam: false });
  assert.deepEqual(redactedSnap.selectableUsers, []);
  for (const s of redactedSnap.onlineSessions) {
    assert.equal(s.userId, null);
    assert.equal(s.emailMask, null);
  }
  for (const k of redactedSnap.recentKnocks) {
    assert.equal(k.userId, null);
    assert.equal(k.userEmailMask, null);
  }
});
