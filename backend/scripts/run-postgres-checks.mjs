// Disposable local cluster; never reads the project's database credentials.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

const backend = dirname(dirname(fileURLToPath(import.meta.url)));
const bin = process.env.POSTGRES_BIN || '';
const dir = mkdtempSync(join(tmpdir(), 'nstp-isolated-'));
const data = join(dir, 'data');
const serverLog = join(dir, 'postgres.log');
const passwordFile = join(dir, 'password.txt');
const password = randomBytes(24).toString('hex');
const port = await new Promise((resolve, reject) => {
  const socket = net.createServer();
  socket.on('error', reject);
  socket.listen(0, '127.0.0.1', () => {
    const chosen = socket.address().port;
    socket.close(() => resolve(chosen));
  });
});
const database = 'nstp_isolated_test';
const user = 'nstp_test_runner';
const url = `postgresql://${user}:${password}@127.0.0.1:${port}/${database}`;
const env = { ...process.env, DATABASE_URL: url, DIRECT_URL: url, DATABASE_URL_UNPOOLED: url, NODE_ENV: 'test', JWT_SECRET: randomBytes(32).toString('hex'), PGPASSWORD: password,
  UPSTASH_REDIS_REST_URL: '', UPSTASH_REDIS_REST_TOKEN: '', TRUST_PROXY_HOPS: '0', CORS_ORIGIN: 'http://localhost:5173', COOKIE_SAME_SITE: 'lax' };
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: backend, env, stdio: 'inherit', ...options });
  if (result.error || result.status !== 0) throw new Error(`${command} failed (exit ${result.status ?? 'unknown'})`);
}
const pgCommand = name => bin ? join(bin, name + (process.platform === 'win32' ? '.exe' : '')) : name;
const pg = (name, args) => run(pgCommand(name), args);
const npm = (args) => process.platform === 'win32'
  ? run('cmd.exe', ['/d', '/c', 'npm', ...args])
  : run('npm', args);
let startAttempted = false;
let started = false;
try {
  writeFileSync(passwordFile, password + '\n', { mode: 0o600 });
  pg('initdb', ['-D', data, '-U', user, '-A', 'scram-sha-256', '--pwfile=' + passwordFile, '--no-locale', '-E', 'UTF8']);
  rmSync(passwordFile);
  // All clients use loopback TCP; never depend on a writable system socket directory.
  startAttempted = true;
  pg('pg_ctl', ['-D', data, '-l', serverLog, '-o', `-p ${port} -h 127.0.0.1 -c unix_socket_directories=`, '-w', 'start']);
  started = true;
  pg('createdb', ['-h', '127.0.0.1', '-p', String(port), '-U', user, database]);
  npm(['run', 'migrate:deploy']);
  // Rehearse recovery from a real custom-format dump using synthetic data.
  const connection = ['-h', '127.0.0.1', '-p', String(port), '-U', user];
  const recoverySource = 'nstp_backup_source_test';
  const recoveryTarget = 'nstp_backup_restore_test';
  const backup = join(dir, 'recovery.dump');
  pg('createdb', [...connection, '-T', database, recoverySource]);
  pg('psql', [...connection, '-d', recoverySource, '-v', 'ON_ERROR_STOP=1', '-c', "CREATE TABLE recovery_probe (id integer PRIMARY KEY, value text NOT NULL); INSERT INTO recovery_probe VALUES (1, 'synthetic recovery marker');"]);
  pg('pg_dump', [...connection, '-Fc', '--no-owner', '--no-acl', '-f', backup, recoverySource]);
  pg('createdb', [...connection, recoveryTarget]);
  pg('pg_restore', [...connection, '--exit-on-error', '--no-owner', '--no-acl', '-d', recoveryTarget, backup]);
  pg('psql', [...connection, '-d', recoveryTarget, '-v', 'ON_ERROR_STOP=1', '-c', "DO $$ BEGIN IF (SELECT count(*) FROM recovery_probe WHERE id = 1 AND value = 'synthetic recovery marker') <> 1 THEN RAISE EXCEPTION 'Recovery marker missing'; END IF; IF (SELECT count(*) FROM _prisma_migrations WHERE finished_at IS NOT NULL) = 0 THEN RAISE EXCEPTION 'Migration ledger missing'; END IF; END $$;"]);
  const recoveryUrl = new URL(url);
  recoveryUrl.pathname = '/' + recoveryTarget;
  const recoveryEnv = { ...env, DATABASE_URL: recoveryUrl.href, DIRECT_URL: recoveryUrl.href, DATABASE_URL_UNPOOLED: recoveryUrl.href };
  run(process.execPath, ['scripts/verify-schema.mjs'], { env: recoveryEnv });
  console.log('PASS disposable PostgreSQL backup, restore, data marker and schema verification');
  // Tests that mutate real database state must not inherit another test file's
  // application cycle, roster or exam data.
  const files = readdirSync(join(backend, 'test')).filter(file => file.endsWith('.test.js'));
  const real = files.filter(file => file.includes('postgres') || file === 'admin-reassignment-place-student.test.js');
  const offline = files.filter(file => !real.includes(file));
  run(process.execPath, ['--test', '--test-concurrency=1', ...offline.map(file => 'test/' + file)]);
  const failed = [];
  for (const [index, file] of real.entries()) {
    const name = `nstp_case_${index}_test`;
    pg('createdb', ['-h', '127.0.0.1', '-p', String(port), '-U', user, '-T', database, name]);
    const caseUrl = new URL(url);
    caseUrl.pathname = '/' + name;
    const caseEnv = { ...env, DATABASE_URL: caseUrl.href, DIRECT_URL: caseUrl.href, DATABASE_URL_UNPOOLED: caseUrl.href };
    try {
      run(process.execPath, ['--input-type=module', '-e', "import prisma from './src/db/prisma.js'; import { enforceTestDatabase } from './test/test-db-guard.js'; enforceTestDatabase(); await prisma.exam.upsert({ where: { id: 'qualifying-exam-master' }, update: {}, create: { id: 'qualifying-exam-master', title: 'Synthetic Qualifying Exam', totalPoints: 100, questions: { create: { prompt: 'Synthetic question', options: ['A','B'], answer: { correctIndex: 0 }, points: 10, order: 0 } } } }); await prisma.componentApplicationState.upsert({ where: { id: 'default' }, update: { isCurrent: true, applicationClosed: false, schoolYear: '2026-2027', semester: '1st Semester' }, create: { id: 'default', isCurrent: true, applicationClosed: false, schoolYear: '2026-2027', semester: '1st Semester', slotLimits: {} } }); await prisma.$disconnect();"], { env: caseEnv });
      run(process.execPath, ['--test', 'test/' + file], { env: caseEnv });
    } catch {
      failed.push(file);
    }
  }
  if (failed.length) throw new Error('Failed PostgreSQL test files: ' + failed.join(', '));
} catch (error) {
  if (startAttempted) {
    try {
      console.error('Disposable PostgreSQL server log (tail):\n' + readFileSync(serverLog, 'utf8').slice(-16000));
    } catch {
      console.error('PostgreSQL server log was not available.');
    }
  }
  throw error;
} finally {
  if (startAttempted && !started) {
    // pg_ctl may time out after starting the server. Never remove a running cluster.
    const status = spawnSync(pgCommand('pg_ctl'), ['-D', data, 'status'], { cwd: backend, env, stdio: 'ignore' });
    if (status.status === 0) started = true;
    else if (status.status !== 3) throw new Error('Cannot confirm disposable PostgreSQL shutdown; retained temporary directory: ' + dir);
  }
  if (started) {
    pg('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop']);
  }
  rmSync(dir, { recursive: true, force: true });
}
