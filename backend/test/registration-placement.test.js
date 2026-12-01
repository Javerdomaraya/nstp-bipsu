import { enforceTestDatabase } from './test-db-guard.js';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

process.env.DATABASE_URL ||= 'postgresql://test:test@localhost:5432/nstp_test';
enforceTestDatabase();

const { default: prisma } = await import('../src/db/prisma.js');
const { submitPendingRegistration, approvePendingRegistration } = await import('../src/modules/auth/auth.service.js');

const originals = {
  userFindUnique: prisma.user.findUnique,
  studentFindUnique: prisma.studentProfile.findUnique,
  pendingFindFirst: prisma.pendingRegistration.findFirst,
  pendingCreate: prisma.pendingRegistration.create,
  transaction: prisma.$transaction,
};

afterEach(() => {
  prisma.user.findUnique = originals.userFindUnique;
  prisma.studentProfile.findUnique = originals.studentFindUnique;
  prisma.pendingRegistration.findFirst = originals.pendingFindFirst;
  prisma.pendingRegistration.create = originals.pendingCreate;
  prisma.$transaction = originals.transaction;
});

const BASE_APPLICATION = {
  email: 'applicant@bipsu.edu.ph',
  password: 'Password123!',
  studentId: '21-99999',
  firstName: 'Juan',
  middleName: 'P',
  surname: 'Dela Cruz',
  school: 'School of Criminal Justice Education',
  department: 'School of Criminal Justice Education',
  degreeProgram: 'BS in Criminology',
  yearLevel: '1st Year',
  municipality: 'Caibiran',
  assignedMunicipality: 'Caibiran',
  province: 'Biliran',
};

test('a new registration is rejected when the email or student ID is taken', async () => {
  prisma.user.findUnique = async () => ({ id: 'existing' });
  prisma.studentProfile.findUnique = async () => null;
  prisma.pendingRegistration.findFirst = async () => null;
  await assert.rejects(() => submitPendingRegistration(BASE_APPLICATION), (error) => error.statusCode === 409);
});

test('a registration is stored without any field the table has no column for', async () => {
  prisma.user.findUnique = async () => null;
  prisma.studentProfile.findUnique = async () => null;
  prisma.pendingRegistration.findFirst = async () => null;

  let written = null;
  prisma.pendingRegistration.create = async ({ data }) => { written = data; return { id: data.id, createdAt: new Date() }; };

  await submitPendingRegistration({ ...BASE_APPLICATION, preferredComponent: 'CWTS' });

  // `preferredComponent` is a valid request field but not a pending_registration
  // column, so it must be stripped rather than sent to Prisma.
  assert.equal('preferredComponent' in written, false);
  assert.equal(written.assignedMunicipality, 'Caibiran');
});

test('approval carries the municipality onto the student', async () => {
  const registration = {
    id: 'pending-1', status: 'PENDING', name: 'Juan P Dela Cruz', email: 'applicant@bipsu.edu.ph',
    password: 'hashed', studentId: '21-99999', firstName: 'Juan', middleName: 'P', surname: 'Dela Cruz',
    school: 'School of Arts and Sciences (SAS)', department: 'SAS', degreeProgram: 'BS in Accountancy',
    yearLevel: '1st Year', municipality: 'Caibiran', assignedMunicipality: 'Caibiran',
    province: 'Biliran',
  };
  let created = null;
  const tx = {
    pendingRegistration: { findUnique: async () => registration, update: async () => registration },
    user: { findUnique: async () => null, create: async ({ data }) => { created = data; return { id: 'user-1', email: data.email }; } },
    studentProfile: { findUnique: async () => null },
    auditLogEntry: { create: async () => ({}) },
  };
  prisma.$transaction = async (operation) => operation(tx);

  await approvePendingRegistration('pending-1', 'admin-1');

  // This is the key placeStudent() needs to find the right municipality facilitator.
  assert.equal(created.data.assignedMunicipality, 'Caibiran');
});
