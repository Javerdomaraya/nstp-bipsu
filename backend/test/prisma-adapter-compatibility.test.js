import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { PrismaNeon } from '@prisma/adapter-neon';

test('the Prisma client accepts the Neon PostgreSQL adapter without a live connection', async () => {
  const adapter = new PrismaNeon({ host: '127.0.0.1', port: 1, user: 'synthetic', password: 'synthetic', database: 'nstp_test', ssl: false });
  const client = new PrismaClient({ adapter });
  try {
    assert.equal(typeof client.$queryRaw, 'function');
    assert.equal(adapter.provider, 'postgres');
  } finally {
    await client.$disconnect();
  }
});
