import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// The integration runner is exercised as a real process by CI.
const source = readFileSync(new URL('../scripts/run-postgres-checks.mjs', import.meta.url), 'utf8');

test('disposable PostgreSQL explicitly disables the system Unix socket directory', () => {
  assert.match(source, /unix_socket_directories=/);
});

test('startup failure emits the server log before deleting the temporary cluster', () => {
  assert.match(source, /catch[\s\S]*readFileSync\(serverLog[\s\S]*finally[\s\S]*rmSync\(dir/);
});
