import assert from 'node:assert/strict';
import { test } from 'node:test';
import jwt from 'jsonwebtoken';
import { enforceTestDatabase } from './test-db-guard.js';

enforceTestDatabase();
const { createApp } = await import('../src/app.js');
const { default: prisma } = await import('../src/db/prisma.js');

test('real HTTP workflow: registration, approval, learning, qualifying placement, attendance, released grades, scoped reports and logout', async () => {
  const server = createApp().listen(0, '127.0.0.1');
  try {
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}/api`;
    const token = (id, role) => jwt.sign({ id, role }, process.env.JWT_SECRET);
    const call = async (path, { method = 'GET', body, auth, cookie, expected = 200 } = {}) => {
      const response = await fetch(base + path, {
        method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(auth ? { Authorization: 'Bearer ' + auth } : {}), ...(cookie ? { Cookie: cookie, Origin: 'http://localhost:5173' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const data = response.status === 204 ? null : await response.json();
      assert.equal(response.status, expected, method + ' ' + path + ': ' + JSON.stringify(data));
      return { data, response };
    };
    const admin = await prisma.user.create({ data: { name: 'Synthetic Admin', email: 'admin-phase3@example.test', role: 'ADMIN', passwordHash: 'unused' } });
    const adminToken = token(admin.id, 'ADMIN');
    const cwts = await prisma.nSTPComponent.findUniqueOrThrow({ where: { type: 'CWTS' } });
    const lts = await prisma.nSTPComponent.findUniqueOrThrow({ where: { type: 'LTS' } });
    const facilitator = await prisma.user.create({ data: { name: 'Synthetic Instructor', email: 'instructor-phase3@example.test', role: 'INSTRUCTOR', passwordHash: 'unused', instructorProfile: { create: { componentId: cwts.id } } }, include: { instructorProfile: true } });
    const other = await prisma.user.create({ data: { name: 'Other Instructor', email: 'other-phase3@example.test', role: 'INSTRUCTOR', passwordHash: 'unused', instructorProfile: { create: { componentId: lts.id } } }, include: { instructorProfile: true } });
    const instructorToken = token(facilitator.id, 'INSTRUCTOR');
    const otherToken = token(other.id, 'INSTRUCTOR');
    const coordinator = await prisma.user.create({ data: { name: 'Synthetic Coordinator', email: 'coordinator-phase3@example.test', role: 'COORDINATOR', passwordHash: 'unused', coordinatorProfile: { create: { scope: 'CWTS', componentId: cwts.id } } } });
    const coordinatorToken = token(coordinator.id, 'COORDINATOR');
    const term = { schoolYear: '2026-2027', semester: 'FIRST' };
    const section = await prisma.section.create({ data: { code: 'PHASE3-NAVAL', name: 'CWTS Naval', componentId: cwts.id, instructorId: facilitator.instructorProfile.id, ...term } });
    const otherSection = await prisma.section.create({ data: { code: 'PHASE3-LTS', name: 'LTS', componentId: lts.id, instructorId: other.instructorProfile.id, ...term } });
    const outside = await prisma.user.create({ data: { name: 'Outside Student', email: 'outside-phase3@example.test', passwordHash: 'unused', role: 'STUDENT', studentProfile: { create: { studentNumber: 'OUTSIDE-P3', componentId: lts.id, sectionId: otherSection.id } } }, include: { studentProfile: true } });
    const registration = { firstName: 'Synthetic', surname: 'Student', email: 'student-phase3@example.test', password: 'Synthetic-test-password-42!', studentId: 'PHASE3-STUDENT', degreeProgram: 'BSIT', municipality: 'Naval', assignedMunicipality: 'Naval' };
    await call('/auth/register', { method: 'POST', body: registration, expected: 201 });
    assert.equal(await prisma.user.findUnique({ where: { email: registration.email } }), null);
    const pending = await prisma.pendingRegistration.findFirstOrThrow({ where: { email: registration.email } });
    await call('/auth/admin/registrations/' + pending.id + '/approve', { method: 'POST', auth: adminToken, body: {} });
    const login = await call('/auth/login', { method: 'POST', body: { email: registration.email, password: registration.password } });
    const cookie = login.response.headers.get('set-cookie').split(';')[0];
    assert.match(login.response.headers.get('set-cookie'), /HttpOnly/i);
    const student = await prisma.studentProfile.findUniqueOrThrow({ where: { studentNumber: registration.studentId } });
    await call('/nstp/admin/students', { cookie, expected: 403 });
    const module = (await call('/nstp/admin/modules', { method: 'POST', auth: adminToken, body: { title: 'Synthetic Common Module', description: 'General education fixture', component: 'Common', hours: 25 }, expected: 201 })).data.data;
    const assessment = (await call('/nstp/admin/assessments', { method: 'POST', auth: adminToken, body: { title: 'Synthetic Assessment', moduleId: module.id, questions: [{ prompt: 'Choose A', options: ['A', 'B'], correctIndex: 0 }] }, expected: 201 })).data.data;
    await call('/nstp/admin/modules/' + module.id, { method: 'PATCH', auth: adminToken, body: { status: 'PUBLISHED' } });
    await call('/nstp/admin/assessments/' + assessment.id, { method: 'PATCH', auth: adminToken, body: { status: 'PUBLISHED' } });
    await call('/nstp/students/me/modules/' + module.id + '/complete', { method: 'POST', cookie, body: {}, expected: 409 });
    const assessmentList = (await call('/nstp/students/me/assessments', { cookie })).data;
    const question = assessmentList.find(item => item.id === assessment.id).questions[0];
    assert.equal(question.correctIndex, undefined);
    await call('/nstp/students/me/assessments/' + assessment.id + '/attempts', { method: 'POST', cookie, body: { answers: [{ questionId: question.id, optionIndex: 0 }] }, expected: 201 });
    await call('/nstp/students/me/modules/' + module.id + '/complete', { method: 'POST', cookie, body: {}, expected: 201 });
    const start = await call('/nstp/students/me/qualifying-exam/start', { method: 'POST', cookie, body: { preferredComponent: 'CWTS' }, expected: 201 });
    const attempt = start.data.data;
    const resumed = await call('/nstp/students/me/qualifying-exam/start', { method: 'POST', cookie, body: { preferredComponent: 'CWTS' }, expected: 200 });
    assert.equal(resumed.data.data.attemptId, attempt.attemptId);
    const submitted = await call('/nstp/students/me/qualifying-exam/submit', { method: 'POST', cookie, body: { attemptId: attempt.attemptId, preferredComponent: 'CWTS', answers: attempt.questions.map(q => ({ questionId: q.id, optionIndex: 0 })) }, expected: 201 });
    assert.equal(submitted.data.data.assignedComponent, 'CWTS');
    assert.equal((await prisma.studentProfile.findUniqueOrThrow({ where: { id: student.id } })).sectionId, section.id);
    const roster = (await call('/nstp/instructors/classes/' + section.id + '/students', { auth: instructorToken })).data;
    assert.equal(roster.meta.publishedModuleCount, 1);
    assert.equal(roster.data.find(row => row.id === student.id)._count.moduleProgress, 1);
    const session = (await call('/nstp/instructors/attendance-sessions', { method: 'POST', auth: instructorToken, body: { title: 'Synthetic Session', date: '2026-11-28' }, expected: 201 })).data.data;
    await call('/nstp/instructors/attendance-sessions', { method: 'POST', auth: otherToken, body: { id: session.id, title: 'Unauthorized change' }, expected: 403 });
    const mark = { studentId: student.studentNumber, sessionId: session.id, status: 'present' };
    await call('/nstp/instructors/attendance-records', { method: 'POST', auth: otherToken, body: mark, expected: 403 });
    await call('/nstp/instructors/attendance-records', { method: 'POST', auth: instructorToken, body: { ...mark, studentId: outside.studentProfile.studentNumber }, expected: 403 });
    await call('/nstp/admin/attendance-records', { method: 'POST', auth: instructorToken, body: { id: 'unauthorized', ...mark }, expected: 403 });
    await call('/nstp/instructors/attendance-records', { method: 'POST', auth: instructorToken, body: mark, expected: 201 });
    const attendance = (await call('/nstp/students/me/attendance', { cookie })).data;
    assert.equal(attendance.data.length, 1);
    assert.equal(attendance.data[0].status, 'present');
    assert.equal(attendance.meta.sessions[0].id, session.id);
    const grade = (await call('/nstp/instructors/classes/' + section.id + '/grades', { method: 'POST', auth: instructorToken, body: { studentId: student.id, ...term, gradeInput: { inputType: 'PERCENT', inputValue: 90 } }, expected: 201 })).data.data;
    assert.equal((await call('/nstp/students/me/grades', { cookie })).data.data.length, 0);
    await call('/nstp/admin/grades/' + grade.id + '/release', { method: 'POST', auth: adminToken, body: {} });
    assert.equal((await call('/nstp/students/me/grades', { cookie })).data.data[0].id, grade.id);
    const fixtures = Array.from({ length: 100 }, (_, i) => ({ id: 'phase3-user-' + i, name: 'Synthetic Roster ' + i, email: 'roster-' + i + '@example.test', passwordHash: 'unused', role: 'STUDENT' }));
    await prisma.user.createMany({ data: fixtures });
    await prisma.studentProfile.createMany({ data: fixtures.map((u, i) => ({ id: 'phase3-profile-' + i, userId: u.id, studentNumber: 'PHASE3-' + i, componentId: cwts.id, sectionId: section.id })) });
    await prisma.grade.createMany({ data: [...fixtures.map((_, i) => ({ studentId: 'phase3-profile-' + i, componentId: cwts.id, ...term, percentGrade: 90 })), { studentId: outside.studentProfile.id, componentId: lts.id, ...term, percentGrade: 90 }] });
    const query = '?schoolYear=2026-2027&semester=FIRST&pageSize=100&page=';
    const first = (await call('/nstp/coordinators/grades' + query + '1', { auth: coordinatorToken })).data;
    const second = (await call('/nstp/coordinators/grades' + query + '2', { auth: coordinatorToken })).data;
    assert.equal(first.meta.total, 101);
    assert.equal(first.data.length, 100);
    assert.equal(second.data.length, 1);
    assert.equal(new Set([...first.data, ...second.data].map(row => row.id)).size, 101);
    assert.ok([...first.data, ...second.data].every(row => row.componentId === cwts.id));
    assert.equal((await call('/nstp/admin/grades' + query + '1', { auth: adminToken })).data.meta.total, 102);
    await call('/nstp/instructors/classes/' + otherSection.id + '/grade-roster' + query + '1', { auth: instructorToken, expected: 403 });
    const logout = await call('/auth/logout', { method: 'POST', cookie, body: {}, expected: 204 });
    assert.match(logout.response.headers.get('set-cookie'), /nstp_auth=;/);
    await call('/auth/me', { expected: 401 });
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await prisma.$disconnect();
  }
});
