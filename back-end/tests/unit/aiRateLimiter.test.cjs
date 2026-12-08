const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const { aiLimiter } = require('../../dist/middleware/rateLimiter');

function makeMockReqRes(method, path, originalUrl, ip = '127.0.0.10') {
  const req = {
    method,
    path,
    originalUrl,
    headers: {},
    ip,
    app: { get: () => false },
    socket: { remoteAddress: ip },
  };
  const emitter = new EventEmitter();
  const res = Object.assign(emitter, {
    statusCode: 200,
    headersSent: false,
    headers: {},
    body: null,
    setHeader(k, v) {
      this.headers[k] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    send(payload) {
      this.headersSent = true;
      this.body = payload;
      this.emit('sent');
      return this;
    },
    json(payload) {
      this.headersSent = true;
      this.body = payload;
      this.emit('sent');
      return this;
    },
    end(payload) {
      this.headersSent = true;
      if (payload !== undefined) this.body = payload;
      this.emit('sent');
      return this;
    },
  });
  return { req, res };
}

test('POST /research-chat/sessions is exempted from aiLimiter quota', async () => {
  // Fire 14 consecutive session-creation POSTs: none should trigger 429 AI rate limit
  for (let i = 0; i < 14; i += 1) {
    const { req, res } = makeMockReqRes(
      'POST',
      '/research-chat/sessions',
      '/api/v1/ai/research-chat/sessions',
      '10.99.0.5',
    );
    let passedNext = false;
    await new Promise((resolve, reject) => {
      aiLimiter(req, res, (err) => {
        if (err) reject(err);
        else {
          passedNext = true;
          resolve();
        }
      });
      if (res.headersSent) resolve();
    });
    assert.equal(res.statusCode, 200, `Session creation #${i + 1} was rate-limited with ${res.statusCode}`);
    assert.equal(passedNext, true);
  }
});

test('POST /research-chat/sessions/:id/stream remains protected by 10/min aiLimiter quota', async () => {
  let saw429 = false;
  for (let i = 0; i < 12; i += 1) {
    const { req, res } = makeMockReqRes(
      'POST',
      '/research-chat/sessions/sess-1/stream',
      '/api/v1/ai/research-chat/sessions/sess-1/stream',
      '10.99.0.6',
    );
    await new Promise((resolve, reject) => {
      res.once('sent', resolve);
      aiLimiter(req, res, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
    if (res.statusCode === 429) saw429 = true;
  }
  assert.equal(saw429, true, 'LLM stream endpoint must still enforce 10/min rate limit');
});
