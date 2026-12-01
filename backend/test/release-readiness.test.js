import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRateLimiter, isRateLimitStoreReady } from '../src/middleware/rateLimit.js';

test('production Redis checks and quota enforcement fail closed on invalid pipeline results', async () => {
  const originalFetch = globalThis.fetch;
  const keys = ['NODE_ENV', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN'];
  const original = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  try {
    process.env.NODE_ENV = 'production';
    process.env.UPSTASH_REDIS_REST_URL = 'https://redis.example.test';
    process.env.UPSTASH_REDIS_REST_TOKEN = 'synthetic';
    let response = [{ error: 'ERR' }, { result: 0 }, { result: -1 }];
    globalThis.fetch = async () => new Response(JSON.stringify(response));
    const limiter = createRateLimiter({ limit: 1, windowMs: 60000, keyPrefix: 'test' });
    let status;
    let passed = false;
    const res = { setHeader() {}, status(value) { status = value; return this; }, json() {} };
    await limiter({ ip: '127.0.0.1' }, res, () => { passed = true; });
    assert.equal(status, 503);
    assert.equal(passed, false);
    response = [{ result: 1 }, { result: 1 }, { result: 59999 }];
    await limiter({ ip: '127.0.0.1' }, res, () => { passed = true; });
    assert.equal(passed, true);
    response = { result: 'PONG' };
    assert.equal(await isRateLimitStoreReady(), true);
    response = { error: 'unavailable' };
    assert.equal(await isRateLimitStoreReady(), false);
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of keys) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
  }
});
