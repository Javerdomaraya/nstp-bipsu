import bcrypt from 'bcrypt';
import prisma from '../../db/prisma.js';
import { adminAccountSelect, adminStudentSelect, pendingRegistrationSelect, toAdminAccountDto, toAdminStudentDto } from '../auth/user.dto.js';
import { assertPlaintextPassword } from '../auth/passwords.js';
import { NSTP_COMPONENT_NAMES, toComponentType, requireComponentType, withDatabase, classifyDatabaseError } from './nstp.shared.js';
import { normalizeModuleUrls } from './module-url.validation.js';
import { MODULE_ACCESS, listManagedModules } from './module-management.service.js';
import { placeStudent, countDistinctPlacedStudents } from './placement.service.js';
export { NSTP_COMPONENT_TYPES, NSTP_COMPONENT_NAMES, toComponentType, requireComponentType } from './nstp.shared.js';
export * from './module-management.service.js';
export * from './assessment-management.service.js';
export * from './placement.service.js';
import { normalizeSlotLimits, toCanonicalComponentType, DEFAULT_CANONICAL_SLOT_LIMITS } from './component-normalization.js';
import { validateTrackPlacement } from '../../constants/bipsuPrograms.js';

const now = () => new Date().toISOString();

const toUserRole = (role) => {
  const normalized = String(role || '').toLowerCase();
  if (normalized === 'admin') return 'ADMIN';
  if (normalized === 'coordinator') return 'COORDINATOR';
  if (normalized === 'instructor' || normalized === 'facilitator' || normalized === 'speaker') return 'INSTRUCTOR';
  return 'STUDENT';
};

/**
 * Training groups belonging to a coordinator's own components.
 *
 * `TrainingGroup.component` is a display-name string rather than a `componentId`
 * foreign key (prisma/schema.prisma), so the scope is applied by resolving the
 * component ids the server derived for this coordinator into the spellings a row
 * may legitimately use — the stored component name, its enum type, and the
 * canonical label — and filtering on that set inside the query.
 *
 * Two properties matter here. The allow-list is built from ids the server
 * derived from the database (never from the request), and the restriction lives
 * in the `where` clause, so the response cannot contain another program's rows
 * for a client to filter out afterwards.
 */
export async function listCoordinatorTrainingGroups(allowedComponentIds) {
  if (!Array.isArray(allowedComponentIds)) {
    throw new Error('listCoordinatorTrainingGroups requires an array of authorised component ids.');
  }
  const componentIds = [...new Set(allowedComponentIds.filter(Boolean))];
  // No components resolved means no access. Never every group.
  if (!componentIds.length) return [];

  return withDatabase('training-groups', async () => {
    const components = await prisma.nSTPComponent.findMany({
      where: { id: { in: componentIds } },
      select: { name: true, type: true },
    });
    const allowedLabels = [...new Set(
      components.flatMap((component) => [component.name, component.type, NSTP_COMPONENT_NAMES[component.type]])
        .filter(Boolean),
    )];
    if (!allowedLabels.length) return [];
    return prisma.trainingGroup.findMany({
      where: { component: { in: allowedLabels } },
      orderBy: { createdAt: 'desc' },
    });
  });
}

function normalizeFacilitatorMunicipalities(value) {
  if (!Array.isArray(value)) {
    const error = new Error('Facilitators must be assigned to between 1 and 3 municipalities.');
    error.statusCode = 400;
    throw error;
  }

  const municipalities = [...new Set(value.map((municipality) => String(municipality).trim()).filter(Boolean))];
  if (municipalities.length < 1 || municipalities.length > 3) {
    const error = new Error('Facilitators must be assigned to between 1 and 3 municipalities.');
    error.statusCode = 400;
    throw error;
  }
  return municipalities;
}

/**
 * Resolves a student's progress denominator: the published common modules plus
 * the published modules of his own component — the same rule the coordinator
 * roster uses. Returns a lookup so one query serves a whole roster.
 */
async function resolvePublishedModuleTarget() {
  const published = await withDatabase('modules', () => prisma.module.findMany({
    where: { status: 'PUBLISHED' },
    select: { componentId: true },
  }));
  const common = published.filter((module) => !module.componentId).length;
  const perComponent = {};
  for (const module of published) {
    if (module.componentId) perComponent[module.componentId] = (perComponent[module.componentId] || 0) + 1;
  }
  return (componentId) => common + (componentId ? perComponent[componentId] || 0 : 0);
}

// These functions deliberately receive a resource name only from server-side
// route handlers. Never pass a client-controlled collection name here.
export async function listAdminResource(name, filters = {}) {
  if (name === 'accounts') {
    const role = filters.role ? String(filters.role).toUpperCase() : null;
    if (role && !['ADMIN', 'COORDINATOR', 'INSTRUCTOR', 'STUDENT'].includes(role)) {
      const error = new Error('Invalid account role filter.');
      error.statusCode = 400;
      throw error;
    }
    const accounts = await withDatabase(name, () => prisma.user.findMany({
      ...(role ? { where: { role } } : {}),
      orderBy: { createdAt: 'desc' },
      select: adminAccountSelect,
    }));
    return accounts.map(toAdminAccountDto);
  }

  if (name === 'modules') {
    // Reached only from admin-only route handlers (see the note above this
    // function), so the unrestricted mode is stated rather than implied.
    return listManagedModules({ mode: MODULE_ACCESS.UNRESTRICTED });
  }

  if (name === 'students') {
    const target = await resolvePublishedModuleTarget();
    const students = await withDatabase(name, () => prisma.studentProfile.findMany({
      orderBy: { createdAt: 'desc' },
      select: adminStudentSelect,
    }));
    return students.map((student) => toAdminStudentDto(student, target(student.componentId)));
  }

  if (name === 'grades') {
    return withDatabase(name, async () => prisma.grade.findMany({ orderBy: { createdAt: 'desc' } }));
  }

  if (name === 'assessments') {
    return withDatabase(name, async () => {
      const quizzes = await prisma.quiz.findMany({
        orderBy: { createdAt: 'desc' },
        include: { module: true, questions: true },
      });
      return quizzes.map((quiz) => ({
        ...quiz,
        ...(quiz.data || {}),
        data: undefined,
      }));
    });
  }

  const simpleList = (model) => withDatabase(name, () => model.findMany({ orderBy: { createdAt: 'desc' } }));

  if (name === 'pending-registrations') {
    return withDatabase(name, () => prisma.pendingRegistration.findMany({
      where: { status: 'PENDING' }, orderBy: { createdAt: 'desc' }, select: pendingRegistrationSelect,
    }));
  }
  if (name === 'training-groups') return simpleList(prisma.trainingGroup);
  if (name === 'attendance-records') return simpleList(prisma.attendanceRecord);
  if (name === 'attendance-sessions') return simpleList(prisma.attendanceSession);
  if (name === 'qualifying-results') return simpleList(prisma.qualifyingExamResult);
  if (name === 'component-state') {
    return withDatabase(name, async () => {
      const records = await prisma.componentApplicationState.findMany();
      return records.map((rec) => ({
        ...rec,
        slotLimits: normalizeSlotLimits(rec.slotLimits),
      }));
    });
  }
  if (name === 'audit-log') return simpleList(prisma.auditLogEntry);

  return [];
}

export async function upsertAdminResource(name, lookup, payload, context = {}) {
  if (Object.hasOwn(payload || {}, 'passwordHash')) {
    const error = new Error('passwordHash is not accepted. Supply a plaintext password through the approved provisioning flow.');
    error.statusCode = 400;
    throw error;
  }
  const nextPayload = { ...payload, updatedAt: payload.updatedAt || now() };

  try {
    if (name === 'accounts') {
      if (toUserRole(nextPayload.role) === 'COORDINATOR') {
        const error = new Error('Coordinator accounts must be managed through the dedicated coordinator endpoint.');
        error.statusCode = 400;
        throw error;
      }
      const profileData = nextPayload.data || {};
      const explicitFields = ['surname', 'firstName', 'middleName', 'school', 'department', 'degreeProgram', 'yearLevel', 'major', 'gender', 'birthdate', 'houseStreetPurok', 'barangay', 'municipality', 'municipalities', 'province', 'provincialAddress', 'contactNumber', 'currentAddress', 'cityAddress', 'title', 'bio', 'generalEducationComplete', 'preferredComponent', 'examTaken', 'examScore', 'component', 'componentAccessStatus'];
      for (const field of explicitFields) {
        if (nextPayload[field] !== undefined) profileData[field] = nextPayload[field];
      }
      const existingUser = nextPayload.email
        ? await prisma.user.findUnique({ where: { email: nextPayload.email }, select: { id: true } })
        : null;
      if (!existingUser && nextPayload.password === undefined) {
        const error = new Error('A password of at least 8 characters is required when creating an account.');
        error.statusCode = 400;
        throw error;
      }
      if (nextPayload.password !== undefined) assertPlaintextPassword(nextPayload.password);
      const passwordHash = nextPayload.password ? await bcrypt.hash(nextPayload.password, 10) : undefined;
      const userRole = toUserRole(nextPayload.role);
      if (userRole === 'COORDINATOR') delete profileData.municipalities;
      if (userRole === 'INSTRUCTOR') profileData.municipalities = normalizeFacilitatorMunicipalities(profileData.municipalities);
      const user = await prisma.user.upsert({
        where: { email: nextPayload.email },
        update: {
          name: nextPayload.name,
          role: userRole,
          data: profileData,
          ...(passwordHash ? { passwordHash } : {}),
        },
        create: {
          id: nextPayload.id,
          name: nextPayload.name || nextPayload.email,
          email: nextPayload.email,
          passwordHash,
          role: userRole,
          data: profileData,
        },
        select: { id: true },
      });

      if (userRole === 'INSTRUCTOR') {
        await prisma.instructorProfile.upsert({
          where: { userId: user.id },
          update: {
            employeeNumber: profileData.employeeNumber || `fac-${user.id.slice(0, 8)}`,
            department: profileData.department || null,
            title: profileData.title || null,
          },
          create: {
            userId: user.id,
            employeeNumber: profileData.employeeNumber || `fac-${user.id.slice(0, 8)}`,
            department: profileData.department || null,
            title: profileData.title || null,
          },
        });
      }

      // No coordinator branch here on purpose. Coordinator provisioning is
      // rejected at the top of this resource (`Coordinator accounts must be
      // managed through the dedicated coordinator endpoint`), so any code keyed
      // on `userRole === 'COORDINATOR'` below that guard is unreachable. A dead
      // branch used to resolve `profileData.component` through the old
      // CWTS-defaulting `toComponentType`, which is exactly the kind of path
      // that gets revived by accident; the real flow is
      // `staff.service.js#createCoordinator`, which validates the scope.

      return toAdminAccountDto(await prisma.user.findUnique({ where: { id: user.id }, select: adminAccountSelect }));
    }

    if (name === 'modules') {
      const normalizedModulePayload = normalizeModuleUrls(nextPayload);
      const moduleKnownFields = ['id', 'title', 'description', 'hours', 'published', 'isPublished', 'status', 'order', 'componentId', 'updatedAt', 'createdAt', 'data'];
      const moduleExtras = {};
      for (const key of Object.keys(normalizedModulePayload)) {
        if (!moduleKnownFields.includes(key)) moduleExtras[key] = normalizedModulePayload[key];
      }
      const updatedModuleData = { ...(normalizedModulePayload.data || {}), ...moduleExtras };
      const moduleStatus = normalizedModulePayload.status || (normalizedModulePayload.published ?? normalizedModulePayload.isPublished ? 'PUBLISHED' : 'DRAFT');
      return await prisma.module.upsert({
        where: { id: normalizedModulePayload.id },
        update: {
          title: normalizedModulePayload.title,
          description: normalizedModulePayload.description,
          hours: Number(normalizedModulePayload.hours) || null,
          status: moduleStatus,
          isPublished: moduleStatus === 'PUBLISHED',
          data: updatedModuleData,
        },
        create: {
          id: normalizedModulePayload.id,
          title: normalizedModulePayload.title || 'Untitled module',
          description: normalizedModulePayload.description,
          hours: Number(normalizedModulePayload.hours) || null,
          status: moduleStatus,
          isPublished: moduleStatus === 'PUBLISHED',
          data: updatedModuleData,
        },
      });
    }

    if (name === 'assessments') {
      if (!nextPayload.moduleId) {
        const error = new Error('A valid module is required for every assessment.');
        error.statusCode = 400;
        throw error;
      }
      const knownFields = ['id', 'title', 'description', 'moduleId', 'questions', 'updatedAt', 'createdAt'];
      const extras = {};
      for (const key of Object.keys(nextPayload)) {
        if (!knownFields.includes(key)) extras[key] = nextPayload[key];
      }
      const updatedQuizData = { ...(nextPayload.data || {}), ...extras };
      return await prisma.quiz.upsert({
        where: { id: nextPayload.id || 'none' },
        update: {
          title: nextPayload.title,
          ...(nextPayload.description !== undefined ? { instructions: nextPayload.description } : {}),
          ...(nextPayload.status ? { status: String(nextPayload.status).toUpperCase() } : {}),
          data: updatedQuizData,
        },
        create: {
          id: nextPayload.id,
          title: nextPayload.title || 'Untitled assessment',
          moduleId: nextPayload.moduleId,
          status: String(nextPayload.status || 'DRAFT').toUpperCase(),
          ...(nextPayload.description !== undefined ? { instructions: nextPayload.description } : {}),
          data: updatedQuizData,
        },
      });
    }

    if (name === 'students') {
      // Resolved first, before any row is written. There is no transaction
      // around this branch, so validating the component after the user upsert
      // would leave a real account behind whenever the component was rejected —
      // a partially created student. The old code could not fail here at all: an
      // unrecognised component became 'CWTS' and the record was filed under a
      // live program.
      const componentType = requireComponentType(nextPayload.component);
      const existingUser = nextPayload.email
        ? await prisma.user.findUnique({ where: { email: nextPayload.email }, select: { id: true } })
        : null;
      if (!existingUser && nextPayload.password === undefined) {
        const error = new Error('A password of at least 8 characters is required when creating a student account.');
        error.statusCode = 400;
        throw error;
      }
      if (nextPayload.password !== undefined) assertPlaintextPassword(nextPayload.password);
      const studentPasswordHash = nextPayload.password ? await bcrypt.hash(nextPayload.password, 10) : undefined;
      const user = await prisma.user.upsert({
        where: { email: nextPayload.email },
        update: { name: nextPayload.name, role: 'STUDENT' },
        create: {
          name: nextPayload.name || nextPayload.email,
          email: nextPayload.email,
          passwordHash: studentPasswordHash,
          role: 'STUDENT',
        },
        select: { id: true },
      });

      const component = await prisma.nSTPComponent.upsert({
        where: { type: componentType },
        update: {},
        // The name comes from the canonical table, never from the payload. The
        // previous `nextPayload.component || 'CWTS'` let arbitrary import text
        // become a component's display name.
        create: { type: componentType, name: NSTP_COMPONENT_NAMES[componentType] },
      });

      const studentKnownFields = ['id', 'studentId', 'studentNumber', 'userId', 'componentId', 'component', 'course', 'yearLevel', 'sectionId', 'email', 'password', 'name', 'updatedAt', 'createdAt'];
      const studentExtras = {};
      for (const key of Object.keys(nextPayload)) {
        if (!studentKnownFields.includes(key)) studentExtras[key] = nextPayload[key];
      }
      const updatedStudentData = { ...(nextPayload.data || {}), ...studentExtras };

      const studentProfile = await prisma.studentProfile.upsert({
        where: { studentNumber: nextPayload.studentId || nextPayload.studentNumber },
        update: {
          userId: user.id,
          course: nextPayload.course,
          yearLevel: nextPayload.yearLevel,
          data: updatedStudentData,
        },
        create: {
          id: nextPayload.id,
          userId: user.id,
          studentNumber: nextPayload.studentId || nextPayload.studentNumber,
          course: nextPayload.course,
          yearLevel: nextPayload.yearLevel,
          data: updatedStudentData,
        },
      });

      // Route component placement through placeStudent to guarantee StudentProfile.componentId
      // and ACTIVE Enrollment stay synchronized
      if (componentType) {
        await placeStudent(prisma, {
          studentId: studentProfile.id,
          canonicalComponent: componentType,
        });
      }

      return await prisma.studentProfile.findUnique({
        where: { id: studentProfile.id },
      });
    }

    const upsertSimple = (model, where) => model.upsert({
      where: where || { id: nextPayload.id || 'none' },
      update: { ...nextPayload, updatedAt: undefined },
      create: { ...nextPayload, updatedAt: undefined },
    });

    if (name === 'pending-registrations') {
      const regPayload = { ...nextPayload };
      if (regPayload.password) {
        assertPlaintextPassword(regPayload.password);
        regPayload.password = await bcrypt.hash(regPayload.password, 10);
      }
      const { updatedAt, ...regClean } = regPayload;
      return await prisma.pendingRegistration.upsert({
        where: { id: regClean.id || 'none' },
        update: regClean,
        create: regClean,
      });
    }
    if (name === 'grades') {
      if (!nextPayload.id || !nextPayload.studentId) {
        const error = new Error('Grade id and studentId are required.');
        error.statusCode = 400;
        throw error;
      }
      const { id, updatedAt, ...gradeData } = nextPayload;
      return prisma.grade.upsert({
        where: { id },
        update: gradeData,
        create: { id, ...gradeData },
      });
    }
    if (name === 'training-groups') return await upsertSimple(prisma.trainingGroup);
    if (name === 'attendance-records') return await upsertSimple(prisma.attendanceRecord);
    if (name === 'attendance-sessions') return await upsertSimple(prisma.attendanceSession);
    if (name === 'qualifying-results') {
      const actorId = context?.actor?.id || context?.actor?.userId || (typeof context?.actor === 'string' ? context.actor : (nextPayload.actor || 'admin'));

      return await prisma.$transaction(async (tx) => {
        let student = null;
        let user = null;
        if (nextPayload.userId) {
          student = await tx.studentProfile.findFirst({
            where: { userId: nextPayload.userId },
          });
          user = await tx.user.findUnique({
            where: { id: nextPayload.userId },
          });
        } else if (nextPayload.studentId) {
          student = await tx.studentProfile.findUnique({
            where: { id: nextPayload.studentId },
          });
          if (student?.userId) {
            user = await tx.user.findUnique({
              where: { id: student.userId },
            });
          }
        }

        const allowedResultFields = [
          'id', 'userId', 'userName', 'userEmail', 'preferredComponent',
          'score', 'timestamp', 'assignedComponent', 'rank', 'status',
          'adminOverride', 'attemptNumber', 'startedAt', 'expiresAt', 'submittedAt',
        ];
        const cleanResultData = {};
        for (const [k, v] of Object.entries(nextPayload)) {
          if (allowedResultFields.includes(k) && v !== undefined) {
            cleanResultData[k] = v;
          }
        }

        const rawAssigned = nextPayload.assignedComponent !== undefined ? nextPayload.assignedComponent : nextPayload.component;
        const isUnassign = rawAssigned === null ||
          rawAssigned === '' ||
          rawAssigned === 'none' ||
          rawAssigned === 'unassigned' ||
          (nextPayload.status === 'waitlisted' && (!rawAssigned || rawAssigned === 'none'));

        const targetUserId = nextPayload.userId || student?.userId;

        if (isUnassign) {
          if (student) {
            await tx.studentProfile.update({
              where: { id: student.id },
              data: { componentId: null },
            });
            await tx.enrollment.updateMany({
              where: { studentId: student.id, status: 'ACTIVE' },
              data: { status: 'DROPPED' },
            });
          }

          if (targetUserId) {
            await tx.qualifyingExamAttempt.updateMany({
              where: { userId: targetUserId },
              data: {
                assignedComponent: null,
                status: nextPayload.status || 'waitlisted',
                rank: null,
              },
            });
          }

          cleanResultData.assignedComponent = null;
          cleanResultData.status = nextPayload.status || 'waitlisted';
          cleanResultData.adminOverride = false;
          cleanResultData.rank = null;

          let existing = null;
          if (nextPayload.id) {
            existing = await tx.qualifyingExamResult.findUnique({ where: { id: nextPayload.id } });
          }
          if (!existing && targetUserId) {
            existing = await tx.qualifyingExamResult.findFirst({ where: { userId: targetUserId } });
          }

          let result;
          if (existing) {
            result = await tx.qualifyingExamResult.update({
              where: { id: existing.id },
              data: cleanResultData,
            });
          } else {
            result = await tx.qualifyingExamResult.create({
              data: {
                id: nextPayload.id || `qxr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                userId: targetUserId,
                userName: nextPayload.userName || user?.name || 'Student',
                userEmail: nextPayload.userEmail || user?.email || 'student@bipsu.edu.ph',
                preferredComponent: nextPayload.preferredComponent || 'CWTS',
                score: nextPayload.score ?? 75,
                timestamp: nextPayload.timestamp || new Date().toISOString(),
                ...cleanResultData,
              },
            });
          }

          await tx.auditLogEntry.create({
            data: {
              id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
              actor: actorId,
              action: 'QUALIFYING_UNASSIGN',
              detail: JSON.stringify({
                userId: targetUserId,
                studentId: student?.id,
                reason: nextPayload.reason || 'Admin unassigned student component',
              }),
            },
          });

          return result;
        }

        const canonicalComp = toCanonicalComponentType(rawAssigned) || toComponentType(rawAssigned);
        if (!canonicalComp) {
          const err = new Error(`Invalid component type: ${rawAssigned}`);
          err.statusCode = 400;
          throw err;
        }

        const degreeProg = student?.course || user?.data?.degreeProgram || nextPayload.degreeProgram;
        const school = user?.data?.school || user?.data?.department || nextPayload.school;
        const trackCheck = validateTrackPlacement(degreeProg, school, canonicalComp);
        if (!trackCheck.valid) {
          const err = new Error(trackCheck.error);
          err.statusCode = 400;
          throw err;
        }

        const appState = await tx.componentApplicationState.findFirst({
          where: { isCurrent: true },
          orderBy: { updatedAt: 'desc' },
        }) || await tx.componentApplicationState.findFirst({
          orderBy: { updatedAt: 'desc' },
        });

        const cycleSchoolYear = appState?.schoolYear || '2025-2026';
        const cycleSemester = appState?.semester || '1st Semester';

        const slotLimits = normalizeSlotLimits(appState?.slotLimits);
        const slotLimit = slotLimits[canonicalComp] ?? DEFAULT_CANONICAL_SLOT_LIMITS[canonicalComp] ?? 0;

        const currentPlacedCount = await countDistinctPlacedStudents(tx, {
          canonicalComponent: canonicalComp,
          currentUserId: targetUserId,
          currentStudentId: student?.id,
          schoolYear: cycleSchoolYear,
          semester: cycleSemester,
        });

        const isQuotaExceeded = currentPlacedCount >= slotLimit;
        const isOverride = Boolean(nextPayload.adminOverride || isQuotaExceeded);

        await placeStudent(tx, {
          userId: targetUserId,
          studentId: student?.id,
          canonicalComponent: canonicalComp,
          schoolYear: cycleSchoolYear,
          semester: cycleSemester,
        });

        const attemptStatus = nextPayload.status || (isOverride ? 'manual-approved' : 'assigned-alternative');
        if (targetUserId) {
          await tx.qualifyingExamAttempt.updateMany({
            where: { userId: targetUserId },
            data: {
              assignedComponent: canonicalComp,
              status: attemptStatus,
            },
          });
        }

        cleanResultData.assignedComponent = canonicalComp;
        cleanResultData.status = attemptStatus;
        cleanResultData.adminOverride = isOverride;

        let existing = null;
        if (nextPayload.id) {
          existing = await tx.qualifyingExamResult.findUnique({ where: { id: nextPayload.id } });
        }
        if (!existing && targetUserId) {
          existing = await tx.qualifyingExamResult.findFirst({ where: { userId: targetUserId } });
        }

        let result;
        if (existing) {
          result = await tx.qualifyingExamResult.update({
            where: { id: existing.id },
            data: cleanResultData,
          });
        } else {
          result = await tx.qualifyingExamResult.create({
            data: {
              id: nextPayload.id || `qxr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              userId: targetUserId,
              userName: nextPayload.userName || user?.name || 'Student',
              userEmail: nextPayload.userEmail || user?.email || 'student@bipsu.edu.ph',
              preferredComponent: nextPayload.preferredComponent || canonicalComp,
              score: nextPayload.score ?? 75,
              timestamp: nextPayload.timestamp || new Date().toISOString(),
              ...cleanResultData,
            },
          });
        }

        if (isOverride) {
          await tx.auditLogEntry.create({
            data: {
              id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
              actor: actorId,
              action: 'QUALIFYING_QUOTA_OVERRIDE',
              detail: JSON.stringify({
                userId: targetUserId,
                studentId: student?.id,
                component: canonicalComp,
                currentCount: currentPlacedCount,
                slotLimit,
                reason: nextPayload.reason || 'Admin quota override placement',
                adminOverride: true,
              }),
            },
          });
        } else {
          await tx.auditLogEntry.create({
            data: {
              id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
              actor: actorId,
              action: 'QUALIFYING_ADMIN_REASSIGNMENT',
              detail: JSON.stringify({
                userId: targetUserId,
                studentId: student?.id,
                component: canonicalComp,
                reason: nextPayload.reason || 'Admin reassigned student component',
              }),
            },
          });
        }

        return result;
      });
    }
    if (name === 'component-state') {
      const statePayload = {
        ...nextPayload,
        slotLimits: normalizeSlotLimits(nextPayload.slotLimits),
      };
      return await prisma.componentApplicationState.upsert({
        where: { id: statePayload.id || 'default' },
        update: statePayload,
        create: { id: statePayload.id || 'default', ...statePayload },
      });
    }
    if (name === 'audit-log') return await upsertSimple(prisma.auditLogEntry);
  } catch (error) {
    console.warn(`Prisma ${name} upsert failed: ${error?.message || error}`);
    throw classifyDatabaseError(error, name);
  }
}

export async function deleteAdminResource(name, id) {
  try {
    const modelMap = {
      accounts: prisma.user,
      modules: prisma.module,
      assessments: prisma.quiz,
      students: prisma.studentProfile,
      grades: prisma.grade,
      'pending-registrations': prisma.pendingRegistration,
      'training-groups': prisma.trainingGroup,
      'attendance-records': prisma.attendanceRecord,
      'attendance-sessions': prisma.attendanceSession,
      'qualifying-results': prisma.qualifyingExamResult,
      'component-state': prisma.componentApplicationState,
      'audit-log': prisma.auditLogEntry,
    };
    if (name === 'students') {
      const student = await prisma.studentProfile.findFirst({
        where: { OR: [{ id }, { userId: id }] },
      });
      if (student) {
        return await prisma.studentProfile.delete({ where: { id: student.id } });
      }
      return null;
    }
    const model = modelMap[name];
    if (model) {
      return await model.delete({ where: { id } });
    }
    if (name === 'notices' || name === 'supportTickets') {
      const items = fallback[name] || [];
      const index = items.findIndex((item) => item.id === id);
      if (index >= 0) items.splice(index, 1);
      return { id, deleted: index >= 0 };
    }
    return null;
  } catch (error) {
    console.warn(`Prisma ${name} delete failed: ${error?.message || error}`);
    throw classifyDatabaseError(error, name);
  }
}

/**
 * Resources whose rows carry an NSTP component that must resolve to a canonical
 * type before anything is written. `students` is the sensitive one: a student's
 * component decides which coordinator sees the record. `training-groups` is
 * included because its component column is what scopes the coordinator report.
 */
const COMPONENT_BEARING_RESOURCES = Object.freeze({
  students: { required: true },
  'training-groups': { required: false },
  accounts: { required: false },
});

/**
 * Finds every row whose component cannot be resolved, identified by its 1-based
 * position in the submitted batch so an operator can locate it in the source
 * file.
 *
 * `required: true` also rejects a missing or blank value; the looser resources
 * only reject a value that was supplied and is wrong, because their component is
 * optional metadata rather than the authorisation-relevant assignment.
 */
export function findInvalidComponentRows(name, records) {
  const rule = COMPONENT_BEARING_RESOURCES[name];
  if (!rule) return [];
  const invalid = [];
  records.forEach((payload, index) => {
    const supplied = payload?.component;
    const blank = supplied === undefined || supplied === null || String(supplied).trim() === '';
    if (blank && !rule.required) return;
    if (!blank && toComponentType(supplied) !== null) return;
    invalid.push({
      row: index + 1,
      value: blank ? '' : String(supplied),
      id: payload?.id,
      studentId: payload?.studentId,
      email: payload?.email,
    });
  });
  return invalid;
}

export async function batchUpsertAdminResources(name, records) {
  // The whole batch is validated before the first write. Two reasons: a bad
  // component must never be guessed into a real program, and an import that
  // fails halfway leaves the operator with a partially applied spreadsheet and
  // no clear way to tell which rows landed. Rejecting up front keeps the file
  // atomic with respect to this class of error.
  const invalidComponents = findInvalidComponentRows(name, records);
  if (invalidComponents.length) {
    const preview = invalidComponents.slice(0, 5)
      .map((entry) => `row ${entry.row}${entry.value ? ` ("${entry.value}")` : ' (blank)'}`)
      .join(', ');
    const error = new Error(
      `${invalidComponents.length} row(s) have an unrecognised NSTP component: ${preview}`
      + `${invalidComponents.length > 5 ? ', …' : ''}. `
      + `Use one of: ${Object.values(NSTP_COMPONENT_NAMES).join(', ')}. No records were imported.`,
    );
    error.statusCode = 400;
    error.code = 'INVALID_COMPONENT';
    error.rows = invalidComponents;
    throw error;
  }

  const results = [];
  for (const payload of records) {
    const lookup = payload.id
      ? { id: payload.id }
      : payload.studentId
        ? { studentId: payload.studentId }
        : payload.email
          ? { email: payload.email }
          : { id: `${name}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}` };
    try {
      const result = await upsertAdminResource(name, lookup, { ...lookup, ...payload });
      results.push(result);
    } catch (err) {
      if (err?.statusCode === 503) throw err;
      results.push({ error: err.message || 'Unknown error', email: payload.email, id: payload.id });
    }
  }
  return results;
}

export async function getAdminSummary() {
  const [students, modules, assessments, grades] = await Promise.all([
    listAdminResource('students'),
    listAdminResource('modules'),
    listAdminResource('assessments'),
    listAdminResource('grades'),
  ]);

  return {
    students: students.length,
    learningHours: modules.reduce((sum, module) => sum + (Number(module.hours) || 0), 0),
    assessments: assessments.length,
    releasedGrades: grades.filter((grade) => grade.isReleased || grade.released).length,
    totalGradeRecords: grades.length,
    reportsGenerated: 12,
    updatedAt: now(),
  };
}

export async function patchAdminStudent(id, patch = {}) {
  const student = await prisma.studentProfile.findFirst({
    where: {
      OR: [
        { id },
        { userId: id },
        { studentNumber: id },
      ],
    },
    include: {
      user: true,
      component: true,
    },
  });

  if (!student) {
    const error = new Error(`Student not found: ${id}`);
    error.statusCode = 404;
    throw error;
  }

  // Handle component update / placement
  if (patch.component !== undefined || patch.componentId !== undefined) {
    const targetComp = patch.component !== undefined ? patch.component : patch.componentId;
    if (!targetComp) {
      await prisma.studentProfile.update({
        where: { id: student.id },
        data: { componentId: null },
      });
      await prisma.enrollment.updateMany({
        where: { studentId: student.id, status: 'ACTIVE' },
        data: { status: 'DROPPED' },
      });
      const userData = (student.user?.data || {});
      delete userData.component;
      await prisma.user.update({
        where: { id: student.userId },
        data: { data: userData },
      });
    } else {
      const canonicalComponent = toCanonicalComponentType(targetComp);
      if (canonicalComponent) {
        await placeStudent(prisma, {
          studentId: student.id,
          canonicalComponent,
        });
        const userData = (student.user?.data || {});
        userData.component = targetComp;
        await prisma.user.update({
          where: { id: student.userId },
          data: { data: userData },
        });
      }
    }
  }

  // Handle student profile updates
  const updateData = {};
  if (patch.course !== undefined) updateData.course = patch.course;
  if (patch.degreeProgram !== undefined && patch.course === undefined) updateData.course = patch.degreeProgram;
  if (patch.yearLevel !== undefined) updateData.yearLevel = patch.yearLevel;
  if (patch.sectionId !== undefined) updateData.sectionId = patch.sectionId;

  const existingData = (student.data && typeof student.data === 'object' && !Array.isArray(student.data)) ? student.data : {};
  const patchData = (patch.data && typeof patch.data === 'object' && !Array.isArray(patch.data)) ? patch.data : {};
  const studentExtras = {};
  const ignoredFields = ['id', 'studentId', 'studentNumber', 'userId', 'component', 'componentId', 'course', 'degreeProgram', 'yearLevel', 'sectionId', 'user', 'createdAt', 'updatedAt', 'data'];
  for (const [key, value] of Object.entries(patch)) {
    if (!ignoredFields.includes(key)) {
      studentExtras[key] = value;
    }
  }

  const mergedData = { ...existingData, ...patchData, ...studentExtras };
  updateData.data = mergedData;

  await prisma.studentProfile.update({
    where: { id: student.id },
    data: updateData,
  });

  if (patch.name || patch.email) {
    await prisma.user.update({
      where: { id: student.userId },
      data: {
        ...(patch.name ? { name: patch.name } : {}),
        ...(patch.email ? { email: patch.email } : {}),
      },
    });
  }

  const refreshed = await prisma.studentProfile.findUnique({
    where: { id: student.id },
    select: adminStudentSelect,
  });

  // Same denominator as the roster, otherwise the saved row would come back with
  // a different percentage than the list it replaces.
  const target = await resolvePublishedModuleTarget();
  return toAdminStudentDto(refreshed, target(refreshed?.componentId));
}

export async function listAnnouncements(user) {
  const where = {};
  if (user && user.role !== 'ADMIN') {
    const roleAudience = user.role.toLowerCase();
    const audienceList = ['all', roleAudience];
    if (roleAudience === 'instructor') audienceList.push('facilitator');
    where.audience = { in: audienceList };
  }
  const announcements = await prisma.announcement.findMany({
    where,
    orderBy: { createdAt: 'desc' },
    include: {
      author: {
        select: { id: true, name: true, role: true },
      },
    },
  });

  return announcements.map((a) => ({
    id: a.id,
    title: a.title,
    message: a.message,
    audience: a.audience,
    priority: a.priority,
    createdBy: a.author?.name || a.createdBy,
    createdById: a.createdBy,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  }));
}

export async function createAnnouncement({ title, message, audience = 'all', priority = 'normal', userId }) {
  if (!title || !message) {
    const error = new Error('Title and message are required.');
    error.statusCode = 400;
    throw error;
  }

  const announcement = await prisma.announcement.create({
    data: {
      title,
      message,
      audience: audience.toLowerCase(),
      priority: priority.toLowerCase(),
      createdBy: userId,
    },
    include: {
      author: {
        select: { id: true, name: true, role: true },
      },
    },
  });

  return {
    id: announcement.id,
    title: announcement.title,
    message: announcement.message,
    audience: announcement.audience,
    priority: announcement.priority,
    createdBy: announcement.author?.name || announcement.createdBy,
    createdById: announcement.createdBy,
    createdAt: announcement.createdAt.toISOString(),
    updatedAt: announcement.updatedAt.toISOString(),
  };
}

export async function deleteAnnouncement(id, user) {
  const announcement = await prisma.announcement.findUnique({
    where: { id },
  });

  if (!announcement) {
    const error = new Error('Announcement not found.');
    error.statusCode = 404;
    throw error;
  }

  if (user.role !== 'ADMIN' && announcement.createdBy !== user.id) {
    const error = new Error('Unauthorized to delete this announcement.');
    error.statusCode = 403;
    throw error;
  }

  await prisma.announcement.delete({
    where: { id },
  });

  return { id, deleted: true };
}
