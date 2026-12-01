import { enforceTestDatabase } from './test-db-guard.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';

process.env.DATABASE_URL ||= 'postgresql://test:test@localhost:5432/nstp_test';
enforceTestDatabase();

const { placeStudent } = await import('../src/modules/nstp/nstp.service.js');

/** Minimal tx whose only configurable part is section resolution. */
function makeTx(student, { currentSection = null, matchedSection = null, capture } = {}) {
  return {
    studentProfile: {
      findUnique: async () => student,
      update: async ({ data }) => ({ id: student.id, ...data }),
    },
    nSTPComponent: { findFirst: async () => ({ id: 'comp-cwts', type: 'CWTS' }) },
    componentApplicationState: { findFirst: async () => ({ schoolYear: '2025-2026', semester: 'FIRST' }) },
    section: {
      findUnique: async () => currentSection,
      findFirst: async ({ where }) => { if (capture) capture.sectionWhere = where; return matchedSection; },
    },
    enrollment: {
      findFirst: async () => null,
      create: async ({ data }) => ({ id: 'enr', ...data }),
      updateMany: async () => ({ count: 0 }),
    },
  };
}

test('routes by assignedMunicipality (not raw municipality) and scopes the lookup to the cycle', async () => {
  const student = { id: 'sp-1', userId: 'user-1', componentId: null, data: { assignedMunicipality: 'Naval', municipality: 'Caibiran' } };
  const capture = {};
  const tx = makeTx(student, { matchedSection: { id: 'sec-naval' }, capture });

  const result = await placeStudent(tx, { studentId: 'sp-1', canonicalComponent: 'CWTS' });

  assert.equal(capture.sectionWhere.schoolYear, '2025-2026');
  const ors = JSON.stringify(capture.sectionWhere.OR);
  assert.match(ors, /Naval/, 'must route on the registration assignedMunicipality');
  assert.doesNotMatch(ors, /Caibiran/, 'must not route on the raw municipality when assignedMunicipality is present');
  assert.equal(result.student.sectionId, 'sec-naval');
});

test('re-resolves a stale section after a component change', async () => {
  const student = { id: 'sp-1', userId: 'user-1', sectionId: 'sec-old', data: { assignedMunicipality: 'Naval' } };
  const tx = makeTx(student, { currentSection: { componentId: 'comp-lts' }, matchedSection: { id: 'sec-naval' } });

  const result = await placeStudent(tx, { studentId: 'sp-1', canonicalComponent: 'CWTS' });

  assert.equal(result.student.sectionId, 'sec-naval', 'a section from the old component must be replaced');
});

test('keeps the existing section while the component is unchanged', async () => {
  const student = { id: 'sp-1', userId: 'user-1', sectionId: 'sec-naval', data: { assignedMunicipality: 'Naval' } };
  const tx = makeTx(student, { currentSection: { componentId: 'comp-cwts' }, matchedSection: { id: 'sec-other' } });

  const result = await placeStudent(tx, { studentId: 'sp-1', canonicalComponent: 'CWTS' });

  assert.equal(result.student.sectionId, 'sec-naval', 'a still-valid section must not be silently swapped');
});

test('leaves the section unset when no municipality section matches', async () => {
  const student = { id: 'sp-1', userId: 'user-1', data: { assignedMunicipality: 'Nonexistent' } };
  const tx = makeTx(student, { matchedSection: null });

  const result = await placeStudent(tx, { studentId: 'sp-1', canonicalComponent: 'CWTS' });

  assert.equal(result.student.componentId, 'comp-cwts');
  assert.equal(result.student.sectionId, undefined, 'no match must not fabricate a facilitator');
});
