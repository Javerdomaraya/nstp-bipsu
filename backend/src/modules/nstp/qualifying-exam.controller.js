import crypto from 'node:crypto';
import prisma from '../../db/prisma.js';
import { sendError, sendSuccess } from '../../utils/apiResponse.js';
import { placeStudent, countDistinctPlacedStudents } from './placement.service.js';
import { toCanonicalComponentType, normalizeSlotLimits, DEFAULT_CANONICAL_SLOT_LIMITS, CANONICAL_COMPONENTS, COMPONENT_DISPLAY_NAMES } from './component-normalization.js';
import { getAutomaticTrackRouting } from '../../constants/bipsuPrograms.js';
import { QUALIFYING_EXAM_ID } from '../../seed.js';

export async function getMyQualifyingResults(req, res) {
  const results = await prisma.qualifyingExamResult.findMany({
    where: { userId: req.user.id }, orderBy: { createdAt: 'desc' },
  });
  return sendSuccess(res, results);
}

let allocationLock = Promise.resolve();

export function withAllocationLock(fn) {
  const next = allocationLock.then(() => fn(), () => fn());
  allocationLock = next.catch(() => {});
  return next;
}

export function isLockTimeoutError(error) {
  if (!error) return false;
  const code = error.code || error.meta?.code;
  if (code === '55P03' || code === '57014' || code === '40P01' || code === 'P2034') {
    return true;
  }
  const msg = String(error.message || '');
  return /lock timeout|canceling statement due to lock timeout|lock_not_available|deadlock detected|could not obtain lock/i.test(msg);
}

export async function getComponentCapacities(req, res) {
  const appState = await prisma.componentApplicationState.findFirst({
    where: { isCurrent: true },
    orderBy: { updatedAt: 'desc' },
  }) || await prisma.componentApplicationState.findFirst({
    orderBy: { updatedAt: 'desc' },
  });

  const slotLimits = normalizeSlotLimits(appState?.slotLimits);
  const schoolYear = appState?.schoolYear || '2025-2026';
  const semester = appState?.semester || '1st Semester';
  const applicationClosed = Boolean(appState?.applicationClosed);

  const capacities = {};

  for (const canonical of CANONICAL_COMPONENTS) {
    let placed = 0;
    try {
      placed = await countDistinctPlacedStudents(prisma, {
        canonicalComponent: canonical,
        schoolYear,
        semester,
      });
    } catch {
      placed = 0;
    }

    const limit = slotLimits[canonical] ?? DEFAULT_CANONICAL_SLOT_LIMITS[canonical] ?? 0;
    const remaining = Math.max(0, limit - placed);
    const percentFilled = limit > 0 ? (placed / limit) * 100 : 100;

    let status = 'open';
    if (applicationClosed || remaining === 0) {
      status = 'waitlist-only';
    } else if (percentFilled >= 80) {
      status = 'filling-fast';
    }

    capacities[canonical] = {
      canonical,
      displayName: COMPONENT_DISPLAY_NAMES[canonical] || canonical,
      limit,
      placed,
      remaining,
      percentFilled: Math.round(percentFilled),
      status,
    };
  }

  return sendSuccess(res, {
    schoolYear,
    semester,
    applicationClosed,
    capacities,
  });
}

export async function startMyQualifyingExam(req, res) {
  const studentId = req.student?.id;
  if (!studentId) {
    return sendError(res, 'Student profile not found.', 404);
  }

  // 1. Verify an active qualifying application cycle is currently open
  const openStates = await prisma.componentApplicationState.findMany({
    where: { isCurrent: true },
  });

  if (openStates.length === 0) {
    return sendError(res, 'No active qualifying application cycle is currently open.', 409);
  }
  if (openStates.length > 1) {
    return sendError(res, 'Multiple active qualifying application cycles found.', 500);
  }
  const appState = openStates[0];
  if (appState.applicationClosed || !appState.schoolYear || !appState.semester) {
    return sendError(res, 'No active qualifying application cycle is currently open.', 409);
  }

  // 2. Verify 25 common module hours completed
  const completedProgress = await prisma.moduleProgress.findMany({
    where: {
      studentId,
      completedAt: { not: null },
      module: {
        componentId: null,
      },
    },
    include: {
      module: {
        select: { hours: true },
      },
    },
  });
  const completedHours = completedProgress.reduce((sum, item) => sum + (Number(item.module?.hours) || 0), 0);
  if (completedHours < 25) {
    return sendError(res, `Cannot start exam before completing 25 hours of common modules (completed: ${completedHours} hrs).`, 400);
  }

  const now = new Date();

  // If student already has an active, unexpired attempt, resume it
  const activeAttempt = await prisma.qualifyingExamAttempt.findFirst({
    where: {
      userId: req.user.id,
      status: 'STARTED',
      expiresAt: { gt: now },
    },
  });

  if (activeAttempt) {
    const exam = await prisma.exam.findFirst({
      where: {
        OR: [
          { id: activeAttempt.examId || QUALIFYING_EXAM_ID },
          { id: QUALIFYING_EXAM_ID },
          { title: { contains: 'Qualifying' } },
        ],
      },
      include: {
        questions: {
          orderBy: { order: 'asc' },
        },
      },
    });

    if (!exam || !exam.questions || exam.questions.length === 0) {
      return sendError(res, 'Qualifying exam is not currently available.', 404);
    }

    const sanitizedQuestions = exam.questions.map((q, idx) => ({
      id: q.id,
      prompt: q.prompt,
      options: q.options,
      order: q.order ?? idx,
    }));

    return sendSuccess(res, {
      attemptId: activeAttempt.id,
      examTitle: exam?.title || 'Qualifying Examination',
      serverNow: new Date().toISOString(),
      expiresAt: activeAttempt.expiresAt.toISOString(),
      questions: sanitizedQuestions,
    }, 200);
  }

  // Ensure any past-due STARTED attempt is marked EXPIRED
  await prisma.qualifyingExamAttempt.updateMany({
    where: {
      userId: req.user.id,
      status: 'STARTED',
      expiresAt: { lte: now },
    },
    data: { status: 'EXPIRED' },
  });

  // 3. Retake policy: cannot exceed allowed attempts (1 attempt allowed)
  const existingAttempts = await prisma.qualifyingExamAttempt.count({
    where: {
      userId: req.user.id,
      status: { not: 'VOIDED' },
    },
  });
  if (existingAttempts >= 1) {
    return sendError(res, 'Cannot exceed maximum allowed qualifying exam attempts (maximum 1 attempt).', 400);
  }

  // 3. Find master qualifying exam
  const exam = await prisma.exam.findFirst({
    where: {
      OR: [
        { id: QUALIFYING_EXAM_ID },
        { title: { contains: 'Qualifying' } },
      ],
    },
    include: {
      questions: {
        orderBy: { order: 'asc' },
      },
    },
  });

  if (!exam || !exam.questions || exam.questions.length === 0) {
    return sendError(res, 'Qualifying exam is not currently available.', 404);
  }

  const sanitizedQuestions = exam.questions.map((q, idx) => ({
    id: q.id,
    prompt: q.prompt,
    options: q.options,
    order: q.order ?? idx,
  }));

  const startedAt = new Date();
  const expiresAt = new Date(startedAt.getTime() + 60 * 60 * 1000); // 60-minute limit
  const preferredComponent = toCanonicalComponentType(req.body.preferredComponent) || req.body.preferredComponent;

  const attempt = await prisma.qualifyingExamAttempt.create({
    data: {
      userId: req.user.id,
      userName: req.user.name || 'Student',
      userEmail: req.user.email || '',
      examId: exam.id,
      preferredComponent,
      answers: { servedQuestionIds: sanitizedQuestions.map((q) => q.id) },
      attemptNumber: 1,
      startedAt,
      expiresAt,
      status: 'STARTED',
    },
  });

  return sendSuccess(res, {
    attemptId: attempt.id,
    examTitle: exam.title,
    serverNow: new Date().toISOString(),
    expiresAt: attempt.expiresAt.toISOString(),
    questions: sanitizedQuestions,
  }, 201);
}

export async function submitMyQualifyingExam(req, res) {
  // Reject if client attempts to submit a score
  if (req.body?.score !== undefined) {
    return sendError(res, 'Submitting a score is not allowed. Exam scores are computed server-side.', 400);
  }

  const { attemptId, answers } = req.body;
  const canonicalPreferred = toCanonicalComponentType(req.body.preferredComponent) || req.body.preferredComponent;

  const uniqueQuestionIds = new Set((answers || []).map((ans) => ans.questionId));
  if (uniqueQuestionIds.size !== (answers || []).length) {
    return sendError(res, 'Duplicate question answers are not allowed.', 400);
  }

  const attempt = await prisma.qualifyingExamAttempt.findFirst({
    where: {
      id: attemptId,
      userId: req.user.id,
    },
  });

  if (!attempt) {
    return sendError(res, 'Qualifying exam attempt not found.', 404);
  }

  if (attempt.status !== 'STARTED') {
    return sendError(res, 'Exam attempt has already been submitted or completed.', 400);
  }

  const now = new Date();
  if (now.getTime() > new Date(attempt.expiresAt).getTime()) {
    await prisma.qualifyingExamAttempt.update({
      where: { id: attempt.id },
      data: { status: 'EXPIRED' },
    });
    return sendError(res, 'Exam has expired. Submission rejected.', 400);
  }

  const exam = await prisma.exam.findFirst({
    where: {
      OR: [
        { id: attempt.examId || QUALIFYING_EXAM_ID },
        { id: QUALIFYING_EXAM_ID },
        { title: { contains: 'Qualifying' } },
      ],
    },
    include: { questions: true },
  });

  if (!exam || !exam.questions || exam.questions.length === 0) {
    return sendError(res, 'Master exam questions could not be loaded.', 500);
  }

  const totalQuestions = exam.questions.length;
  if ((answers || []).length > totalQuestions) {
    return sendError(res, `Submitted answers count (${(answers || []).length}) exceeds total question count (${totalQuestions}).`, 400);
  }

  const servedIds = attempt.answers?.servedQuestionIds;
  if (Array.isArray(servedIds) && servedIds.length > 0) {
    const servedSet = new Set(servedIds);
    for (const ans of (answers || [])) {
      if (!servedSet.has(ans.questionId)) {
        return sendError(res, 'Submitted answer contains a question ID not in the served question set.', 400);
      }
    }
  }

  const questionMap = new Map(exam.questions.map((q) => [q.id, q]));
  let correct = 0;
  for (const ans of (answers || [])) {
    const q = questionMap.get(ans.questionId);
    if (!q) {
      return sendError(res, 'Submitted answer contains a question ID not belonging to this exam.', 400);
    }
    const correctIndex = q.answer?.correctIndex;
    if (correctIndex !== undefined && Number(ans.optionIndex) === Number(correctIndex)) {
      correct += 1;
    }
  }
  // Score computed strictly before acquiring locks or starting transaction
  const rawScore = Math.round((correct / totalQuestions) * 100);
  const score = Math.min(100, Math.max(0, rawScore));

  const MAX_LOCK_RETRIES = 3;
  for (let attemptNum = 1; attemptNum <= MAX_LOCK_RETRIES; attemptNum++) {
    try {
      const result = await withAllocationLock(async () => {
        return await prisma.$transaction(async (tx) => {
          try {
            await tx.$executeRawUnsafe('SET LOCAL statement_timeout = 5000;');
            const lockTimeoutMs = Number(process.env.QUALIFYING_LOCK_TIMEOUT_MS) || 4000;
            await tx.$executeRawUnsafe(`SET LOCAL lock_timeout = ${lockTimeoutMs};`);
          } catch {
            // Fallback for mock/test environments
          }

          // Atomic attempt claim: only one concurrent submission can transition the attempt from STARTED
          const claimResult = typeof tx.qualifyingExamAttempt?.updateMany === 'function'
            ? await tx.qualifyingExamAttempt.updateMany({
                where: {
                  id: attempt.id,
                  userId: req.user.id,
                  status: 'STARTED',
                },
                data: {
                  status: 'SUBMITTING',
                },
              })
            : { count: 1 };

          if (claimResult.count === 0) {
            const err = new Error('Exam attempt has already been submitted or completed.');
            err.statusCode = 400;
            throw err;
          }

          let appState = null;
          let locked = null;
          try {
            locked = await tx.$queryRaw`
              SELECT id, "slotLimits", "qualifyingScore", "applicationClosed", "schoolYear", "semester", "isCurrent"
              FROM component_application_state
              WHERE "isCurrent" = true
              FOR UPDATE
            `;
          } catch (rawErr) {
            if (isLockTimeoutError(rawErr)) {
              throw rawErr;
            }
            const fallbackRows = await tx.componentApplicationState.findMany({
              where: { isCurrent: true },
            });
            locked = fallbackRows;
          }

          if (Array.isArray(locked)) {
            if (locked.length === 0) {
              const notFoundError = new Error("Component application state row not found for row locking.");
              notFoundError.code = 'ROW_LOCK_ZERO_ROWS';
              notFoundError.statusCode = 409;
              throw notFoundError;
            }
            if (locked.length > 1) {
              const multipleRowsError = new Error("Multiple active component application state rows found for row locking.");
              multipleRowsError.code = 'ROW_LOCK_MULTIPLE_ROWS';
              multipleRowsError.statusCode = 500;
              throw multipleRowsError;
            }
            appState = locked[0];
          }

          if (!appState || appState.applicationClosed || !appState.schoolYear || !appState.semester) {
            const closedErr = new Error('No active qualifying application cycle is currently open.');
            closedErr.statusCode = 409;
            throw closedErr;
          }

      // Enforce automatic track routing for Criminology and Teacher Education
      const degreeProg = req.student?.course || req.user?.data?.degreeProgram;
      const school = req.user?.data?.school;
      const autoTrack = getAutomaticTrackRouting(degreeProg, school);

      let targetCanonicalComponent = canonicalPreferred;
      if (autoTrack === 'MTS') {
        const norm = String(canonicalPreferred || '').toUpperCase();
        targetCanonicalComponent = norm.includes('NAVY') ? 'MTS_NAVY' : 'MTS_ARMY';
      } else if (autoTrack === 'LTS') {
        targetCanonicalComponent = 'LTS';
      }

      const slotLimits = normalizeSlotLimits(appState?.slotLimits);
      const qualifyingScore = appState?.qualifyingScore ?? 70;
      const slotLimit = slotLimits[targetCanonicalComponent] ?? DEFAULT_CANONICAL_SLOT_LIMITS[targetCanonicalComponent] ?? 0;

      // Count quota strictly from ACTIVE enrollments of that cycle
      const assignedCount = await countDistinctPlacedStudents(tx, {
        canonicalComponent: targetCanonicalComponent,
        currentStudentId: req.student?.id,
        currentUserId: req.user?.id,
        schoolYear: appState?.schoolYear,
        semester: appState?.semester,
      });

      const passed = score >= qualifyingScore;
      let status;
      let assignedComponent;
      let rank;

      if (passed && assignedCount < slotLimit) {
        status = 'assigned-preferred';
        assignedComponent = targetCanonicalComponent;
        rank = assignedCount + 1;
        await placeStudent(tx, {
          studentId: req.student?.id,
          userId: req.user?.id,
          canonicalComponent: targetCanonicalComponent,
          schoolYear: appState?.schoolYear,
          semester: appState?.semester,
        });
      } else {
        status = passed ? 'waitlisted' : 'not-qualified';
        assignedComponent = null;
        rank = null;
      }

      const submittedAt = new Date();

      await tx.qualifyingExamAttempt.update({
        where: { id: attempt.id },
        data: {
          score,
          answers,
          submittedAt,
          status,
          assignedComponent,
          rank,
        },
      });

      const existingResult = await tx.qualifyingExamResult.findFirst({
        where: { userId: req.user.id },
      });
      const resultId = existingResult?.id || `qxr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      const examResult = await tx.qualifyingExamResult.upsert({
        where: { id: resultId },
        update: {
          score,
          preferredComponent: canonicalPreferred,
          timestamp: submittedAt.toISOString(),
          assignedComponent,
          rank,
          status,
          attemptNumber: attempt.attemptNumber || 1,
          startedAt: attempt.startedAt,
          expiresAt: attempt.expiresAt,
          submittedAt,
        },
        create: {
          id: resultId,
          userId: req.user.id,
          userName: req.user.name || attempt.userName || 'Student',
          userEmail: req.user.email || attempt.userEmail || '',
          preferredComponent: canonicalPreferred,
          score,
          timestamp: submittedAt.toISOString(),
          assignedComponent,
          rank,
          status,
          attemptNumber: attempt.attemptNumber || 1,
          startedAt: attempt.startedAt,
          expiresAt: attempt.expiresAt,
          submittedAt,
        },
      });

      // The outcome is written to the account, not only returned: /auth/me
      // rebuilds the session from this row, so a student who failed would drop
      // back into the qualifying funnel on every refresh instead of waiting for
      // the coordinator. `component` is stored as the display label because that
      // is the spelling the client's `toNstpComponent` accepts back.
      // Re-read inside the transaction: `authenticate` puts only { id, email,
      // role } on req.user, and a JSON column is replaced wholesale, so merging
      // that absent copy would drop preferredComponent/generalEducationComplete.
      const account = await tx.user.findUnique({
        where: { id: req.user.id },
        select: { data: true },
      });
      const accountData = (account?.data && typeof account.data === 'object' && !Array.isArray(account.data))
        ? account.data
        : {};
      await tx.user.update({
        where: { id: req.user.id },
        data: {
          data: {
            ...accountData,
            examTaken: true,
            examScore: score,
            componentAccessStatus: status,
            ...(assignedComponent ? { component: COMPONENT_DISPLAY_NAMES[assignedComponent] || assignedComponent } : {}),
          },
        },
      });

      return {
        id: examResult.id,
        attemptId: attempt.id,
        score,
        passed,
        assignedComponent,
        status,
        rank,
        submittedAt: submittedAt.toISOString(),
      };
    }, {
      maxWait: 5000,
      timeout: 10000,
    });
  });

      return sendSuccess(res, result, 201);
    } catch (error) {
      if (isLockTimeoutError(error)) {
        if (attemptNum < MAX_LOCK_RETRIES) {
          const delayMs = 50 * Math.pow(2, attemptNum);
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
        res.set('Retry-After', '2');
        return sendError(res, 'System is temporarily busy allocating component placement quotas. Please retry shortly.', 503);
      }
      if (error.statusCode === 409) {
        return sendError(res, error.message || 'No active qualifying application cycle is currently open.', 409);
      }
      if (error.statusCode === 400 || error.message?.includes('already been submitted') || error.message?.includes('already been completed')) {
        return sendError(res, error.message || 'Exam attempt has already been submitted or completed.', 400);
      }
      throw error;
    }
  }
}

export async function listAdminQualifyingExamAttempts(req, res) {
  const { userId } = req.query || {};
  const where = userId ? { userId: String(userId) } : {};
  const attempts = await prisma.qualifyingExamAttempt.findMany({
    where,
    orderBy: { createdAt: 'desc' },
  });
  return sendSuccess(res, attempts);
}

export async function adminVoidQualifyingExamAttempt(req, res) {
  const actorId = req.user?.id;
  if (!actorId) {
    return sendError(res, 'Authentication required.', 401);
  }

  const { id } = req.params;
  const { reason, unplace = false } = req.validated?.body ?? req.body ?? {};

  if (!reason || typeof reason !== 'string' || !reason.trim()) {
    return sendError(res, 'Reason is required for voiding an exam attempt.', 400);
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const attempt = await tx.qualifyingExamAttempt.findUnique({
        where: { id },
      });

      if (!attempt) {
        const err = new Error('Qualifying exam attempt not found.');
        err.statusCode = 404;
        throw err;
      }

      if (attempt.status === 'VOIDED') {
        const err = new Error('Qualifying exam attempt is already voided.');
        err.statusCode = 409;
        throw err;
      }

      // Atomic status claim
      const claim = await tx.qualifyingExamAttempt.updateMany({
        where: {
          id,
          status: { not: 'VOIDED' },
        },
        data: {
          status: 'VOIDED',
        },
      });

      if (claim.count === 0) {
        const err = new Error('Qualifying exam attempt is already voided.');
        err.statusCode = 409;
        throw err;
      }

      let unplaced = false;
      if (unplace) {
        // Refuse unplace if a newer attempt exists
        const newerAttempt = await tx.qualifyingExamAttempt.findFirst({
          where: {
            userId: attempt.userId,
            id: { not: attempt.id },
            createdAt: { gt: attempt.createdAt },
          },
        });
        if (newerAttempt) {
          const err = new Error('Cannot unplace student: a newer qualifying exam attempt exists.');
          err.statusCode = 409;
          throw err;
        }

        // Refuse unplace if any grades exist for this student
        const student = await tx.studentProfile.findFirst({
          where: { userId: attempt.userId },
        });

        if (student) {
          const gradeCount = await tx.grade.count({
            where: { studentId: student.id },
          });
          if (gradeCount > 0) {
            const err = new Error('Cannot unplace student: academic grades already exist for this student.');
            err.statusCode = 409;
            throw err;
          }

          await tx.studentProfile.update({
            where: { id: student.id },
            data: { componentId: null },
          });

          await tx.enrollment.updateMany({
            where: { studentId: student.id, status: 'ACTIVE' },
            data: { status: 'DROPPED' },
          });
          unplaced = true;
        }
      }

      // The result marked voided rather than deleted
      await tx.qualifyingExamResult.updateMany({
        where: { userId: attempt.userId },
        data: { status: 'voided' },
      });

      // Release the account flags a submission wrote. Without this the student
      // stays parked on "awaiting assignment" and can never reach the exam the
      // void was meant to give him back. Placement data is only dropped when the
      // attempt is being unplaced with it.
      const account = await tx.user.findUnique({
        where: { id: attempt.userId },
        select: { data: true },
      });
      const accountData = (account?.data && typeof account.data === 'object' && !Array.isArray(account.data))
        ? account.data
        : {};
      await tx.user.update({
        where: { id: attempt.userId },
        data: {
          data: {
            ...accountData,
            examTaken: false,
            ...(unplaced ? { component: null, componentAccessStatus: 'voided' } : {}),
          },
        },
      });

      // Record AuditLogEntry with score in audit detail and crypto.randomUUID()
      const auditId = crypto.randomUUID();
      const audit = await tx.auditLogEntry.create({
        data: {
          id: auditId,
          actor: actorId,
          action: 'QUALIFYING_ATTEMPT_VOID',
          detail: JSON.stringify({
            attemptId: id,
            userId: attempt.userId,
            score: attempt.score,
            previousStatus: attempt.status,
            previousAssignedComponent: attempt.assignedComponent,
            reason: reason.trim(),
            unplaced,
          }),
        },
      });

      return { voidedAttemptId: id, auditId, unplaced };
    });

    return sendSuccess(res, {
      message: 'Qualifying exam attempt voided successfully.',
      attemptId: result.voidedAttemptId,
      auditLogId: result.auditId,
      unplaced: result.unplaced,
    });
  } catch (error) {
    if (error.statusCode) {
      return sendError(res, error.message, error.statusCode);
    }
    throw error;
  }
}
