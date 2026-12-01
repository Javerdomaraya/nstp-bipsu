import assert from 'node:assert/strict';
import { test } from 'node:test';

const { toAdminStudentDto } = await import('../src/modules/auth/user.dto.js');

const student = (overrides = {}) => ({
  id: 'prof-1',
  userId: 'user-1',
  studentNumber: '21-10042',
  yearLevel: '1st Year',
  course: 'BS in Computer Science',
  sectionId: 'sec-1',
  componentId: 'comp-cwts',
  data: {},
  user: { id: 'user-1', name: 'Javer Domaraya', email: 'student.cwts@bipsu.edu.ph', data: { municipality: 'Naval' } },
  component: { id: 'comp-cwts', name: 'CWTS', type: 'CWTS' },
  section: {
    id: 'sec-1', code: 'CWTS-1A', name: 'CWTS Section 1A - Naval',
    schoolYear: '2025-2026', semester: 'FIRST',
    instructor: { user: { name: 'Engr. Juan Dela Cruz' } },
  },
  _count: { moduleProgress: 0 },
  ...overrides,
});

test('the facilitator is read from the section instructor when user.data has no copy', () => {
  const dto = toAdminStudentDto(student());

  assert.equal(dto.facilitatorName, 'Engr. Juan Dela Cruz');
  assert.equal(dto.component, 'CWTS');
  assert.equal(dto.municipality, 'Naval');
});

test('an explicit facilitatorName still wins', () => {
  const dto = toAdminStudentDto(student({
    user: { id: 'user-1', name: 'Javer Domaraya', email: 's@bipsu.edu.ph', data: { facilitatorName: 'Override Facilitator' } },
  }));

  assert.equal(dto.facilitatorName, 'Override Facilitator');
});

test('a section with no instructor reports an empty facilitator, not "undefined"', () => {
  const dto = toAdminStudentDto(student({
    section: { id: 'sec-1', code: 'CWTS-1A', name: 'Vacant', schoolYear: '2025-2026', semester: 'FIRST', instructor: null },
  }));

  assert.equal(dto.facilitatorName, '');
});

test('a student with no section at all still maps', () => {
  const dto = toAdminStudentDto(student({ sectionId: null, section: null }));

  assert.equal(dto.facilitatorName, '');
});
