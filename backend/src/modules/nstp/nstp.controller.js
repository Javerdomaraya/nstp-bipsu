
import prisma from '../../db/prisma.js';
import { sendError, sendSuccess } from '../../utils/apiResponse.js';
import { batchUpsertAdminResources, deleteAdminResource, getAdminSummary, listAdminResource, listCoordinatorTrainingGroups, upsertAdminResource, patchAdminStudent, listAnnouncements, createAnnouncement, deleteAnnouncement } from './nstp.service.js';
import { emitCollectionChange, broadcastAnnouncement } from '../../websocket.js';
export { listAdminModules, createAdminModule, updateAdminModule, removeAdminModule, listCoordinatorModules, createCoordinatorModule, updateCoordinatorModule, removeCoordinatorModule, listStudentModules, listInstructorModules, listStaffModules, createStaffModule, updateStaffModule, removeStaffModule, listAdminAssessments, createAdminAssessment, updateAdminAssessment, removeAdminAssessment, listCoordinatorAssessments, createCoordinatorAssessment, updateCoordinatorAssessment, removeCoordinatorAssessment, listInstructorAssessments, createInstructorAssessment, updateInstructorAssessment, removeInstructorAssessment, createInstructorModule, updateInstructorModule, removeInstructorModule, listStaffAssessments, createStaffAssessment, updateStaffAssessment, removeStaffAssessment, listMyAssessments, listAdminAssessmentAttempts, overrideAdminAssessmentAttempt } from './academic-management.controller.js';
import { studentSelfSelect, toStudentSelfProfileDto } from '../auth/user.dto.js';


export * from './qualifying-exam.controller.js';

const ADMIN_RESOURCES = new Set([
  'accounts', 'modules', 'assessments', 'students', 'grades',
  'pending-registrations', 'training-groups', 'attendance-records',
  'attendance-sessions', 'qualifying-results', 'component-state', 'audit-log',
]);

function adminResourceHandlers(resource) {
  if (!ADMIN_RESOURCES.has(resource)) throw new Error(`Unsupported resource: ${resource}`);
  return {
    list: async (req, res) => res.json(await listAdminResource(resource, req.query)),
    upsert: async (req, res) => {
      const payload = req.body || {};
      if (resource === 'grades' && !payload.id) return sendError(res, 'Grade id is required.', 400);
      const lookup = payload.id ? { id: payload.id }
        : payload.studentId ? { studentId: payload.studentId }
          : payload.email ? { email: payload.email }
            : { id: `${resource}-${Date.now()}` };
      const record = await upsertAdminResource(
        resource,
        lookup,
        { ...lookup, ...payload },
        { actor: req.user?.id || req.user?.email || payload.actor || 'admin' }
      );
      emitCollectionChange(resource, 'upserted');
      return res.status(201).json(record);
    },
    batch: async (req, res) => {
      const records = req.body;
      if (!Array.isArray(records) || records.length === 0) {
        return sendError(res, 'Expected a non-empty array of records.', 400);
      }
      let results;
      try {
        results = await batchUpsertAdminResources(resource, records);
      } catch (error) {
        // A batch rejected for an unresolvable component is reported with the
        // offending row positions so the operator can correct the source file.
        // Nothing was written, so this is a clean 400 rather than a partial 207.
        if (error?.code === 'INVALID_COMPONENT') {
          return res.status(400).json({
            success: false, error: error.message, code: error.code, upserted: 0, rows: error.rows || [],
          });
        }
        throw error;
      }
      const failed = results.filter((entry) => entry?.error);
      emitCollectionChange(resource, 'batch-upserted');
      if (failed.length) {
        return res.status(207).json({ success: false, upserted: results.length - failed.length, failed: failed.length, errors: failed });
      }
      return sendSuccess(res, { upserted: results.length });
    },
    remove: async (req, res) => {
      const result = await deleteAdminResource(resource, req.params.id);
      if (!result) return sendError(res, 'Record not found or could not be deleted.', 404);
      emitCollectionChange(resource, 'deleted');
      return sendSuccess(res, { deleted: result.id || req.params.id });
    },
  };
}

export const adminAccounts = adminResourceHandlers('accounts');
export const adminStudents = adminResourceHandlers('students');
export const adminPendingRegistrations = adminResourceHandlers('pending-registrations');
export const adminTrainingGroups = adminResourceHandlers('training-groups');
export const adminAttendanceRecords = adminResourceHandlers('attendance-records');
export const adminAttendanceSessions = adminResourceHandlers('attendance-sessions');
export const adminQualifyingResults = adminResourceHandlers('qualifying-results');
export const adminComponentState = adminResourceHandlers('component-state');
export const adminAuditLog = adminResourceHandlers('audit-log');

export async function getAdminSummaryController(req, res) {
  return res.json(await getAdminSummary());
}

export async function getMyStudentProfile(req, res) {
  const user = await prisma.user.findUnique({
    where: { id: req.user.id },
    select: studentSelfSelect,
  });
  return sendSuccess(res, toStudentSelfProfileDto(user));
}

export async function getMyProgress(req, res) {
  const [progress, storedAttempts] = await Promise.all([
    prisma.moduleProgress.findMany({ where: { studentId: req.student.id }, orderBy: { updatedAt: 'desc' } }),
    prisma.submission.findMany({
      where: { studentId: req.student.id, quizId: { not: null } },
      orderBy: { submittedAt: 'desc' },
      take: 100,
      select: { id: true, quizId: true, score: true, submittedAt: true, content: true, quiz: { select: { data: true } } },
    }),
  ]);
  const attempts = storedAttempts.map((attempt) => {
    const computedPassed = Number(attempt.score || 0) >= Number(attempt.quiz?.data?.passingScore ?? 70);
    const manualStatus = attempt.content?.override?.status;
    return {
      id: attempt.id,
      quizId: attempt.quizId,
      score: attempt.score,
      submittedAt: attempt.submittedAt,
      passed: manualStatus === 'passed' ? true : manualStatus === 'failed' ? false : computedPassed,
      ...(manualStatus ? { manualStatus } : {}),
    };
  });
  return sendSuccess(res, { progress, attempts });
}

export async function completeMyModule(req, res) {
  const module = await prisma.module.findFirst({
    where: {
      id: req.params.moduleId,
      status: 'PUBLISHED',
      OR: [{ componentId: null }, ...(req.student.componentId ? [{ componentId: req.student.componentId }] : [])],
    },
    include: {
      quizzes: {
        where: { status: 'PUBLISHED' },
        include: { submissions: { where: { studentId: req.student.id }, select: { score: true, content: true } } },
      },
    },
  });
  if (!module) return sendError(res, 'Module is not available for completion.', 404);
  const requiredAssessments = module.quizzes.filter((quiz) => quiz.data?.type !== 'exam');
  if (!requiredAssessments.length) {
    return sendError(res, 'Module has no published assessment and cannot be marked complete.', 409);
  }
  const incompleteAssessment = requiredAssessments.find((quiz) => {
    const passingScore = Number(quiz.data?.passingScore ?? 70);
    return !quiz.submissions.some((submission) => {
      const manualStatus = submission.content?.override?.status;
      if (manualStatus === 'passed') return true;
      if (manualStatus === 'failed' || manualStatus === 'review') return false;
      return Number(submission.score || 0) >= passingScore;
    });
  });
  if (incompleteAssessment) return sendError(res, 'Pass the published module assessment before marking this module complete.', 409);
  const progress = await prisma.moduleProgress.upsert({
    where: { studentId_moduleId: { studentId: req.student.id, moduleId: module.id } },
    update: { completedAt: new Date() },
    create: { studentId: req.student.id, moduleId: module.id, completedAt: new Date() },
  });
  return sendSuccess(res, progress, 201);
}

export async function submitMyAssessment(req, res) {
  const quiz = await prisma.quiz.findFirst({
    where: {
      id: req.params.assessmentId,
      status: 'PUBLISHED',
      module: { status: 'PUBLISHED', OR: [{ componentId: null }, ...(req.student.componentId ? [{ componentId: req.student.componentId }] : [])] },
    },
    include: { questions: { orderBy: { order: 'asc' } } },
  });
  if (!quiz) return sendError(res, 'Assessment is not available.', 404);
  const definition = quiz.data || {};
  const legacyQuestions = Array.isArray(definition.questions) ? definition.questions : [];
  const questions = quiz.questions.length ? quiz.questions.map((question) => ({ id: question.id, options: question.options, correctIndex: question.answer?.correctIndex })) : legacyQuestions;
  const answers = req.validated?.body?.answers || req.body?.answers || [];
  const expectedCount = Number(definition.questionsToShow || 0) || questions.length;

  if (expectedCount === 0 || !questions.length) {
    return sendError(res, 'Assessment has no questions configured.', 400);
  }

  if (answers.length > expectedCount) {
    return sendError(res, `Submitted answers count (${answers.length}) exceeds expected count (${expectedCount}).`, 400);
  }

  const uniqueQuestionIds = new Set(answers.map((answer) => answer.questionId));
  if (answers.length !== expectedCount || uniqueQuestionIds.size !== answers.length) {
    return sendError(res, 'Invalid assessment answers: count must match expected total and duplicates are rejected.', 400);
  }

  const questionMap = new Map(questions.map((question) => [question.id, question]));
  let correct = 0;
  for (const answer of answers) {
    const question = questionMap.get(answer.questionId);
    if (!question || answer.optionIndex >= question.options.length) {
      return sendError(res, 'Invalid assessment answers: question does not belong to this assessment or option is invalid.', 400);
    }
    if (Number(answer.optionIndex) === Number(question.correctIndex)) correct += 1;
  }

  const rawScore = Math.round((correct / expectedCount) * 100);
  const score = Math.min(100, Math.max(0, rawScore));

  const attemptNumber = await prisma.submission.count({ where: { studentId: req.student.id, quizId: quiz.id } }) + 1;
  const servedQuestionIds = questions.slice(0, expectedCount).map((q) => q.id);
  const attempt = await prisma.submission.create({
    data: {
      studentId: req.student.id,
      quizId: quiz.id,
      content: { answers, attemptNumber, servedQuestionIds },
      score,
      status: 'GRADED',
      gradedAt: new Date(),
    },
  });
  return sendSuccess(res, { id: attempt.id, assessmentId: quiz.id, attemptNumber, score, correct, total: expectedCount, passed: score >= Number(definition.passingScore || 0), submittedAt: attempt.submittedAt }, 201);
}

export async function getMyAttendance(req, res) {
  const records = await prisma.attendanceRecord.findMany({
    where: { studentId: { in: [req.student.id, req.user.id, req.student.studentNumber].filter(Boolean) } }, orderBy: { updatedAt: 'desc' },
  });
  const sessions = await prisma.attendanceSession.findMany({
    where: { id: { in: [...new Set(records.map(record => record.sessionId))] } },
    orderBy: { date: 'desc' },
  });
  // Only sessions with this student's recorded attendance are disclosed.
  return sendSuccess(res, records, 200, { sessions });
}

export async function listInstructorClasses(req, res) {
  const sections = await prisma.section.findMany({ where: { instructorId: req.instructor.id } });
  return sendSuccess(res, sections);
}

export async function listInstructorClassStudents(req, res) {
  const publishedModules = { status: 'PUBLISHED', OR: [{ componentId: null }, { componentId: req.section.componentId }] };
  const [students, publishedModuleCount] = await Promise.all([prisma.studentProfile.findMany({
    where: { sectionId: req.section.id },
    include: { user: { select: { id: true, name: true, email: true, data: true } }, component: true, section: true,
      _count: { select: { moduleProgress: { where: { completedAt: { not: null }, module: publishedModules } }, submissions: true } } },
  }), prisma.module.count({ where: publishedModules })]);
  return sendSuccess(res, students, 200, { publishedModuleCount });
}

// The `where` clause below is the only scope authority: allowedComponentIds is
// re-derived from the database by getCurrentCoordinator on every request and is
// never taken from the client. The extra `include`s only add the component and
// section labels the coordinator UI needs so it does not have to fetch the
// unscoped student list and filter in the browser.
export async function listCoordinatorStudents(req, res) {
  const students = await prisma.studentProfile.findMany({
    where: { componentId: { in: req.coordinator.allowedComponentIds } },
    include: {
      user: { select: { id: true, name: true, email: true, data: true } },
      component: { select: { id: true, type: true, name: true } },
      section: { select: { id: true, code: true, name: true, schoolYear: true, semester: true } },
      _count: {
        select: {
          moduleProgress: { where: { completedAt: { not: null } } },
          submissions: true,
        },
      },
    },
    orderBy: [{ createdAt: 'desc' }],
  });
  return sendSuccess(res, students);
}

export async function listCoordinatorClasses(req, res) {
  const sections = await prisma.section.findMany({
    where: { componentId: { in: req.coordinator.allowedComponentIds } },
    include: {
      component: { select: { id: true, type: true, name: true } },
      instructor: { select: { id: true, user: { select: { id: true, name: true, email: true } } } },
      _count: { select: { students: true } },
    },
    orderBy: [{ schoolYear: 'desc' }, { code: 'asc' }],
  });
  return sendSuccess(res, sections);
}

/**
 * Coordinator-scoped training groups. Follows the same chain as the students and
 * classes handlers above: `authenticate` -> `requireRole('COORDINATOR')` ->
 * `getCurrentCoordinator` (which re-derives `allowedComponentIds` from the
 * database) -> a component-restricted query. The client receives only its own
 * program's rows; nothing is narrowed in the browser.
 */
export async function listCoordinatorTrainingGroupsController(req, res) {
  return sendSuccess(res, await listCoordinatorTrainingGroups(req.coordinator.allowedComponentIds));
}

export async function listInstructorAttendanceSessions(req, res) {
  const sessions = await prisma.attendanceSession.findMany({
    where: { facilitatorId: { in: [req.instructor.id, req.user.id] } },
    orderBy: { createdAt: 'desc' },
  });
  return sendSuccess(res, sessions);
}

export async function upsertInstructorAttendanceSession(req, res) {
  const payload = req.body || {};
  const id = payload.id || `ats-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const date = payload.date || new Date().toISOString().split('T')[0];
  const title = payload.title || `NSTP Session - ${date}`;
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || typeof title !== 'string' || title.length > 200) {
    return sendError(res, 'A valid session date and title are required.', 400);
  }
  const existing = await prisma.attendanceSession.findUnique({ where: { id } });
  if (existing && ![req.instructor.id, req.user.id].includes(existing.facilitatorId)) {
    return sendError(res, 'Attendance session is not assigned to you.', 403);
  }
  const session = await prisma.attendanceSession.upsert({
    where: { id, facilitatorId: { in: [req.instructor.id, req.user.id] } },
    update: { date, title },
    create: {
      id,
      date,
      title,
      facilitatorId: req.instructor.id,
      createdAt: new Date(),
    },
  });
  return sendSuccess(res, session, 201);
}

export async function removeInstructorAttendanceSession(req, res) {
  const session = await prisma.attendanceSession.findFirst({
    where: { id: req.params.id, facilitatorId: { in: [req.instructor.id, req.user.id] } },
  });
  if (!session) return sendError(res, 'Attendance session not found.', 404);
  await prisma.attendanceRecord.deleteMany({ where: { sessionId: session.id } });
  await prisma.attendanceSession.delete({ where: { id: session.id } });
  return sendSuccess(res, { deleted: session.id });
}

export async function listInstructorAttendanceRecords(req, res) {
  const records = await prisma.attendanceRecord.findMany({
    where: { facilitatorId: { in: [req.instructor.id, req.user.id] } },
    orderBy: { updatedAt: 'desc' },
  });
  return sendSuccess(res, records);
}

export async function listStaffAttendanceSessions(req, res) {
  const role = req.user?.role;
  if (role === 'ADMIN') {
    const sessions = await prisma.attendanceSession.findMany({ orderBy: { createdAt: 'desc' } });
    return res.json(sessions);
  }
  if (role === 'COORDINATOR') {
    const allowedComponentIds = req.coordinator?.allowedComponentIds || [];
    const facilitators = await prisma.instructorProfile.findMany({
      where: {
        OR: [
          { coordinatorId: req.coordinator?.id },
          ...(allowedComponentIds.length ? [
            { componentId: { in: allowedComponentIds } },
            { sections: { some: { componentId: { in: allowedComponentIds } } } },
          ] : []),
        ],
      },
      select: { id: true, userId: true },
    });
    const facilitatorIds = facilitators.flatMap((f) => [f.id, f.userId].filter(Boolean));
    const sessions = await prisma.attendanceSession.findMany({
      where: facilitatorIds.length ? { facilitatorId: { in: facilitatorIds } } : undefined,
      orderBy: { createdAt: 'desc' },
    });
    return res.json(sessions);
  }
  if (role === 'INSTRUCTOR') {
    const sessions = await prisma.attendanceSession.findMany({
      where: { facilitatorId: { in: [req.instructor?.id, req.user?.id].filter(Boolean) } },
      orderBy: { createdAt: 'desc' },
    });
    return res.json(sessions);
  }
  return sendError(res, 'Access denied.', 403);
}

export async function listStaffAttendanceRecords(req, res) {
  const role = req.user?.role;
  if (role === 'ADMIN') {
    const records = await prisma.attendanceRecord.findMany({ orderBy: { updatedAt: 'desc' } });
    return res.json(records);
  }
  if (role === 'COORDINATOR') {
    const allowedComponentIds = req.coordinator?.allowedComponentIds || [];
    const facilitators = await prisma.instructorProfile.findMany({
      where: {
        OR: [
          { coordinatorId: req.coordinator?.id },
          ...(allowedComponentIds.length ? [
            { componentId: { in: allowedComponentIds } },
            { sections: { some: { componentId: { in: allowedComponentIds } } } },
          ] : []),
        ],
      },
      select: { id: true, userId: true },
    });
    const facilitatorIds = facilitators.flatMap((f) => [f.id, f.userId].filter(Boolean));
    const records = await prisma.attendanceRecord.findMany({
      where: facilitatorIds.length ? { facilitatorId: { in: facilitatorIds } } : undefined,
      orderBy: { updatedAt: 'desc' },
    });
    return res.json(records);
  }
  if (role === 'INSTRUCTOR') {
    const records = await prisma.attendanceRecord.findMany({
      where: { facilitatorId: { in: [req.instructor?.id, req.user?.id].filter(Boolean) } },
      orderBy: { updatedAt: 'desc' },
    });
    return res.json(records);
  }
  return sendError(res, 'Access denied.', 403);
}

export async function upsertInstructorAttendanceRecord(req, res) {
  const payload = req.body || {};
  const id = payload.id || `atr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  if (typeof payload.studentId !== 'string' || typeof payload.sessionId !== 'string' || !['present', 'absent', 'late', 'excused'].includes(payload.status)) {
    return sendError(res, 'studentId, sessionId, and status are required.', 400);
  }
  const ownerIds = [req.instructor.id, req.user.id];
  const [session, student] = await Promise.all([
    prisma.attendanceSession.findFirst({ where: { id: payload.sessionId, facilitatorId: { in: ownerIds } } }),
    prisma.studentProfile.findFirst({ where: { studentNumber: payload.studentId, section: { instructorId: req.instructor.id } } }),
  ]);
  if (!session || !student) return sendError(res, 'Attendance is restricted to your own sessions and assigned students.', 403);
  const existing = await prisma.attendanceRecord.findFirst({
    where: {
      studentId: { in: [student.studentNumber, student.id, student.userId] },
      sessionId: payload.sessionId,
      facilitatorId: { in: ownerIds },
    },
  });
  let record;
  if (existing) {
    record = await prisma.attendanceRecord.update({
      where: { id: existing.id },
      data: { studentId: student.studentNumber, status: payload.status, updatedAt: new Date() },
    });
  } else {
    record = await prisma.attendanceRecord.create({
      data: {
        id,
        studentId: student.studentNumber,
        sessionId: payload.sessionId,
        status: payload.status,
        facilitatorId: req.instructor.id,
        updatedAt: new Date(),
        createdAt: new Date(),
      },
    });
  }
  return sendSuccess(res, record, 201);
}

export async function patchAdminStudentController(req, res) {
  try {
    const student = await patchAdminStudent(req.params.id, req.body || {});
    emitCollectionChange('students', 'updated');
    return res.status(200).json(student);
  } catch (error) {
    if (error.statusCode) {
      return sendError(res, error.message, error.statusCode);
    }
    throw error;
  }
}

export async function listAnnouncementsController(req, res) {
  const notices = await listAnnouncements(req.user);
  return res.status(200).json(notices);
}

export async function createAnnouncementController(req, res) {
  try {
    const { title, message, audience, priority } = req.body || {};
    const created = await createAnnouncement({
      title,
      message,
      audience,
      priority,
      userId: req.user.id,
    });
    broadcastAnnouncement('announcement:created', created);
    return res.status(201).json(created);
  } catch (error) {
    if (error.statusCode) {
      return sendError(res, error.message, error.statusCode);
    }
    throw error;
  }
}

export async function deleteAnnouncementController(req, res) {
  try {
    const result = await deleteAnnouncement(req.params.id, req.user);
    broadcastAnnouncement('announcement:deleted', { id: req.params.id });
    return res.status(200).json(result);
  } catch (error) {
    if (error.statusCode) {
      return sendError(res, error.message, error.statusCode);
    }
    throw error;
  }
}
