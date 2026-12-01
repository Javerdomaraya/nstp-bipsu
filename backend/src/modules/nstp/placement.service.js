import { validateTrackPlacement } from '../../constants/bipsuPrograms.js';

export async function placeStudent(tx, {
  studentId,
  userId,
  canonicalComponent,
  sectionId = null,
  schoolYear,
  semester,
}) {
  let student = null;
  if (studentId) {
    student = await tx.studentProfile.findUnique({ where: { id: studentId }, include: { user: true } });
  } else if (userId) {
    student = await tx.studentProfile.findUnique({ where: { userId }, include: { user: true } });
  }
  if (!student) {
    throw new Error(`Student profile not found for placement: ${studentId || userId}`);
  }

  // Automatic Track Classification Validation
  const degreeProg = student.course || student.data?.degreeProgram || student.user?.data?.degreeProgram;
  const school = student.data?.school || student.user?.data?.school;
  const trackCheck = validateTrackPlacement(degreeProg, school, canonicalComponent);
  if (!trackCheck.valid) {
    const err = new Error(trackCheck.error);
    err.statusCode = 400;
    throw err;
  }

  // Resolve cycle from ComponentApplicationState or section if not explicitly provided
  let cycleSchoolYear = schoolYear;
  let cycleSemester = semester;
  if (cycleSchoolYear === undefined || cycleSemester === undefined) {
    if (sectionId) {
      const sec = await tx.section.findUnique({ where: { id: sectionId } });
      if (cycleSchoolYear === undefined) cycleSchoolYear = sec?.schoolYear ?? null;
      if (cycleSemester === undefined) cycleSemester = sec?.semester ?? null;
    }
    if (!cycleSchoolYear || !cycleSemester) {
      let appState = null;
      try {
        appState = (tx.componentApplicationState?.findFirst
          ? await tx.componentApplicationState.findFirst({
              where: { isCurrent: true },
              orderBy: { updatedAt: 'desc' },
            }) || await tx.componentApplicationState.findFirst({
              orderBy: { updatedAt: 'desc' },
            })
          : null);
      } catch {}
      if (cycleSchoolYear === undefined) cycleSchoolYear = appState?.schoolYear ?? null;
      if (cycleSemester === undefined) cycleSemester = appState?.semester ?? null;
    }
  }

  cycleSchoolYear = cycleSchoolYear || '2025-2026';
  cycleSemester = cycleSemester || '1st Semester';

  const component = await tx.nSTPComponent.findFirst({
    where: {
      OR: [
        { type: canonicalComponent },
        { id: canonicalComponent },
      ],
    },
  });
  const componentId = component?.id || canonicalComponent;

  // Resolve the student's class. The municipality is the routing key the seed
  // encodes into the section name/code, and `section.instructorId` is that
  // municipality's facilitator, so resolving the section resolves the facilitator.
  let assignedSectionId = sectionId || null;
  // A section keeps its meaning only while the student stays on its component:
  // after a programme change it must be re-resolved, or the facilitator grade
  // guard (instructor.componentId === section.componentId) rejects every write.
  if (!assignedSectionId && student.sectionId) {
    const currentSection = await tx.section?.findUnique({ where: { id: student.sectionId }, select: { componentId: true } });
    if (currentSection?.componentId === componentId) assignedSectionId = student.sectionId;
  }
  if (!assignedSectionId) {
    // `assignedMunicipality` is the registration's routing field (non-Biliran
    // residents fall back to Naval); the raw `municipality` is only a fallback.
    const studentMunicipality = student.data?.assignedMunicipality || student.data?.municipality
      || student.user?.data?.assignedMunicipality || student.user?.data?.municipality;
    if (studentMunicipality) {
      const matchedSec = await tx.section.findFirst({
        // shortcut: Section.semester and ComponentApplicationState.semester use
        // different spellings ('FIRST' vs '1st Semester'), so only schoolYear can
        // be matched safely; add the semester clause once the spellings converge.
        where: {
          componentId,
          ...(cycleSchoolYear ? { schoolYear: cycleSchoolYear } : {}),
          OR: [
            { name: { contains: studentMunicipality, mode: 'insensitive' } },
            { code: { contains: studentMunicipality.toUpperCase() } },
          ],
        },
      });
      if (matchedSec) {
        assignedSectionId = matchedSec.id;
      }
    }
  }

  // Single source of component assignment: StudentProfile.componentId
  const profileUpdateData = { componentId };
  if (assignedSectionId) {
    profileUpdateData.sectionId = assignedSectionId;
  }
  const updatedStudent = await tx.studentProfile.update({
    where: { id: student.id },
    data: profileUpdateData,
  });

  // Drop other components' enrollments for this student for that term
  const dropWhere = {
    studentId: student.id,
    componentId: { not: componentId },
    status: { not: 'DROPPED' },
  };
  if (cycleSchoolYear) dropWhere.schoolYear = cycleSchoolYear;
  if (cycleSemester) dropWhere.semester = cycleSemester;

  if (tx.enrollment?.updateMany) {
    await tx.enrollment.updateMany({
      where: dropWhere,
      data: { status: 'DROPPED' },
    });
  }

  // Find existing enrollment in target component for this student and cycle
  const existingEnrollment = await tx.enrollment.findFirst({
    where: {
      studentId: student.id,
      componentId,
      ...(cycleSchoolYear ? { schoolYear: cycleSchoolYear } : {}),
      ...(cycleSemester ? { semester: cycleSemester } : {}),
    },
  });

  let enrollment;
  if (existingEnrollment) {
    enrollment = await tx.enrollment.update({
      where: { id: existingEnrollment.id },
      data: {
        status: 'ACTIVE',
        sectionId: assignedSectionId !== undefined ? assignedSectionId : existingEnrollment.sectionId,
        schoolYear: cycleSchoolYear,
        semester: cycleSemester,
      },
    });
  } else {
    enrollment = await tx.enrollment.create({
      data: {
        studentId: student.id,
        componentId,
        sectionId: assignedSectionId,
        schoolYear: cycleSchoolYear,
        semester: cycleSemester,
        status: 'ACTIVE',
        enrolledAt: new Date(),
      },
    });
  }

  return { student: updatedStudent, enrollment };
}

export async function countDistinctPlacedStudents(tx, {
  canonicalComponent,
  currentStudentId,
  currentUserId,
  schoolYear,
  semester,
}) {
  const component = await tx.nSTPComponent.findFirst({
    where: {
      OR: [
        { type: canonicalComponent },
        { id: canonicalComponent },
      ],
    },
  });
  const componentId = component?.id || canonicalComponent;

  if (tx.studentProfile?.count && !tx.enrollment?.findMany) {
    const where = {
      componentId,
      ...(currentStudentId ? { id: { not: currentStudentId } } : {}),
      ...(currentUserId ? { userId: { not: currentUserId } } : {}),
    };
    if (schoolYear || semester) {
      where.enrollments = {
        some: {
          status: 'ACTIVE',
          section: {
            ...(schoolYear ? { schoolYear } : {}),
            ...(semester ? { semester } : {}),
          },
        },
      };
    }
    return await tx.studentProfile.count({ where });
  }

  // Resolve open cycle from ComponentApplicationState if not explicitly provided
  let cycleSchoolYear = schoolYear;
  let cycleSemester = semester;
  if (cycleSchoolYear === undefined || cycleSemester === undefined) {
    let appState = null;
    try {
      appState = await tx.componentApplicationState?.findFirst?.({
        where: { applicationClosed: false },
        orderBy: { updatedAt: 'desc' },
      });
    } catch {}
    if (cycleSchoolYear === undefined) cycleSchoolYear = appState?.schoolYear ?? null;
    if (cycleSemester === undefined) cycleSemester = appState?.semester ?? null;
  }

  if (!cycleSchoolYear || !cycleSemester) {
    const err = new Error('Cannot place student: no active qualifying application cycle is open.');
    err.statusCode = 409;
    throw err;
  }

  const where = {
    componentId,
    status: 'ACTIVE',
  };

  if (cycleSchoolYear) {
    where.schoolYear = cycleSchoolYear;
  }
  if (cycleSemester) {
    where.semester = cycleSemester;
  }

  if (currentStudentId) {
    where.studentId = { not: currentStudentId };
  } else if (currentUserId) {
    where.student = { userId: { not: currentUserId } };
  }

  // Count distinct placed students with ACTIVE enrollments for that cycle
  const activeEnrollments = tx.enrollment?.findMany
    ? await tx.enrollment.findMany({
        where,
        distinct: ['studentId'],
        select: { studentId: true },
      })
    : [];

  return activeEnrollments.length;
}
