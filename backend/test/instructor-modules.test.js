import { enforceTestDatabase } from './test-db-guard.js';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

process.env.DATABASE_URL ||= 'postgresql://test:test@localhost:5432/nstp_test';
enforceTestDatabase();

const { default: prisma } = await import('../src/db/prisma.js');
const { createInstructorModule } = await import('../src/modules/nstp/nstp.controller.js');

const originalTransaction = prisma.$transaction;
const originalComponentFindUnique = prisma.nSTPComponent?.findUnique;
const originalModuleCreate = prisma.module?.create;
const originalAuditCreate = prisma.auditLogEntry?.create;

afterEach(() => {
  prisma.$transaction = originalTransaction;
  if (originalComponentFindUnique) prisma.nSTPComponent.findUnique = originalComponentFindUnique;
  if (originalModuleCreate) prisma.module.create = originalModuleCreate;
  if (originalAuditCreate) prisma.auditLogEntry.create = originalAuditCreate;
});

const mockResponse = () => ({
  statusCode: null,
  body: null,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
});

// tx runs through the same client, the way the other service tests do it.
const wireTransaction = () => { prisma.$transaction = async (operation) => operation(prisma); };

const baseRequest = (componentIds) => ({
  user: { id: 'user-fac-1', name: 'Scoped Facilitator' },
  instructor: { id: 'instr-1', sections: componentIds.map((componentId) => ({ componentId })) },
  params: {},
  validated: {
    body: {
      title: 'CWTS Module 1', description: 'Community immersion', component: 'CWTS',
      hours: 3, difficulty: 'Beginner', status: 'DRAFT', order: 0,
    },
  },
});

test('a facilitator can create a module inside their own component', async () => {
  wireTransaction();
  prisma.nSTPComponent.findUnique = async () => ({ id: 'comp-cwts' });
  prisma.module.create = async ({ data }) => ({
    id: 'mod-1', ...data, component: { id: 'comp-cwts', name: 'CWTS', type: 'CWTS' },
  });
  prisma.auditLogEntry.create = async () => ({});

  const res = mockResponse();
  await createInstructorModule(baseRequest(['comp-cwts']), res);

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.data.id, 'mod-1');
  assert.equal(res.body.data.component, 'CWTS');
});

test('a facilitator cannot create a module outside their component', async () => {
  wireTransaction();
  prisma.nSTPComponent.findUnique = async () => ({ id: 'comp-cwts' });
  prisma.module.create = async () => assert.fail('must not write outside the facilitator scope');
  prisma.auditLogEntry.create = async () => ({});

  await assert.rejects(
    () => createInstructorModule(baseRequest(['comp-lts']), mockResponse()),
    (error) => error.statusCode === 403,
  );
});
