import assert from 'node:assert/strict';
import { test } from 'node:test';
import jwt from 'jsonwebtoken';
import { enforceTestDatabase } from './test-db-guard.js';

enforceTestDatabase();
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'synthetic-campus-rate-limit-secret';
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;
const { createApp } = await import('../src/app.js');

test('authenticated NSTP requests have individual budgets on a shared campus IP; anonymous and invalid tokens share an IP budget', async () => {
  const server = createApp().listen(0, '127.0.0.1');
  try {
    await new Promise(resolve => server.once('listening', resolve));
    const url = `http://127.0.0.1:${server.address().port}/api/nstp/phase-three-probe`;
    const token = id => jwt.sign({ id, role: 'STUDENT' }, process.env.JWT_SECRET, { algorithm: 'HS256' });
    const request = value => fetch(url, { headers: value ? { Authorization: 'Bearer ' + value } : {} });
    for (let i = 0; i < 300; i++) assert.equal((await request(token('student-a'))).status, 404);
    assert.equal((await request(token('student-a'))).status, 429);
    assert.equal((await request(token('student-b'))).status, 404);
    assert.equal((await request()).status, 404);
    for (let i = 0; i < 299; i++) assert.equal((await request('invalid-' + i)).status, 404);
    assert.equal((await request('invalid-new')).status, 429);
    assert.equal((await request(token('student-b'))).status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
