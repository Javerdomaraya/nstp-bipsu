import { enforceTestDatabase } from './test-db-guard.js';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

process.env.DATABASE_URL ||= 'postgresql://test:test@localhost:5432/nstp_test';
enforceTestDatabase();

const { default: prisma } = await import('../src/db/prisma.js');
const { getUserById } = await import('../src/modules/auth/auth.service.js');

const originalUserFindUnique = prisma.user.findUnique;
const originalAttemptFindFirst = prisma.qualifyingExamAttempt.findFirst;

let attemptQueries = 0;

afterEach(() => {
  prisma.user.findUnique = originalUserFindUnique;
  prisma.qualifyingExamAttempt.findFirst = originalAttemptFindFirst;
  attemptQueries = 0;
});

const studentRow = (data, role = 'STUDENT', studentProfile = {}) => ({
  id: 'user-1',
  name: 'Javer Domaraya',
  email: 'student.cwts@bipsu.edu.ph',
  role,
  status: 'ACTIVE',
  data,
  createdAt: new Date('2026-10-21T16:21:19.397Z'),
  updatedAt: new Date('2026-11-05T16:42:56.775Z'),
  studentProfile: { id: 'prof-1', studentNumber: '21-10042', componentId: null, sectionId: null, data: {}, component: null, ...studentProfile },
  coordinatorProfile: null,
  instructorProfile: null,
});

const stubAttempt = (attempt) => {
  prisma.qualifyingExamAttempt.findFirst = async () => {
    attemptQueries += 1;
    return attempt;
  };
};

test('a submission with no account flag still reports the exam as taken', async () => {
  prisma.user.findUnique = async () => studentRow({ preferredComponent: 'CWTS', generalEducationComplete: true });
  stubAttempt({ score: 13, status: 'not-qualified' });

  const profile = await getUserById('user-1');

  assert.equal(profile.data.examTaken, true);
  assert.equal(profile.data.examScore, 13);
  assert.equal(profile.data.componentAccessStatus, 'not-qualified');
  // The flags it fills must not disturb the enrolment keys already recorded.
  assert.equal(profile.data.preferredComponent, 'CWTS');
  assert.equal(profile.data.generalEducationComplete, true);
});

test('a recorded flag stays authoritative and skips the lookup', async () => {
  prisma.user.findUnique = async () => studentRow({ examTaken: true, examScore: 92 });
  stubAttempt({ score: 13, status: 'not-qualified' });

  const profile = await getUserById('user-1');

  assert.equal(profile.data.examScore, 92);
  assert.equal(attemptQueries, 0, 'a present flag must not cost a query');
});

test('a cleared flag means not taken, so a voided attempt does not revive it', async () => {
  // The VOIDED row is excluded by the query itself, so the stub returns nothing
  // for a student whose only attempt was voided.
  prisma.user.findUnique = async () => studentRow({ examTaken: false });
  stubAttempt(null);

  const profile = await getUserById('user-1');

  assert.equal(profile.data.examTaken, false);
  assert.equal('examScore' in profile.data, false);
});

test('the gap-fill counts only a submitted, non-voided attempt', async () => {
  prisma.user.findUnique = async () => studentRow({});
  let captured;
  prisma.qualifyingExamAttempt.findFirst = async (args) => {
    captured = args;
    return { score: 7, status: 'waitlisted' };
  };

  await getUserById('user-1');

  assert.deepEqual(captured.where.status, { not: 'VOIDED' });
  assert.deepEqual(captured.where.submittedAt, { not: null });
  assert.equal(captured.where.userId, 'user-1');
});

test('a non-student session never runs the qualifying lookup', async () => {
  prisma.user.findUnique = async () => studentRow({}, 'COORDINATOR');
  stubAttempt({ score: 1, status: 'not-qualified' });

  await getUserById('user-1');

  assert.equal(attemptQueries, 0);
});

test('a placed student session carries the assigned component label', async () => {
  // The client cannot resolve `componentId` (a cuid) to a programme, so the
  // session has to carry the name or every enrolled student reads as unplaced.
  prisma.user.findUnique = async () => studentRow(
    { examTaken: true, preferredComponent: 'CWTS', generalEducationComplete: true },
    'STUDENT',
    { componentId: 'comp-cwts', sectionId: 'sec-1', component: { name: 'CWTS', type: 'CWTS' } },
  );
  stubAttempt(null);

  const profile = await getUserById('user-1');

  assert.equal(profile.component, 'CWTS');
});

test('an unplaced student session omits the component key entirely', async () => {
  // Absence is the signal the assignment gate keys off; a null or '' would read
  // as "assigned" once normalised on the client.
  prisma.user.findUnique = async () => studentRow({ examTaken: true, preferredComponent: 'CWTS' });
  stubAttempt(null);

  const profile = await getUserById('user-1');

  assert.equal('component' in profile, false);
});
