// Keep authentication fields out of every API-facing user shape. Prisma
// selections are exported so callers cannot accidentally return raw User rows.
export const adminAccountSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  instructorProfile: {
    select: {
      id: true, employeeNumber: true, department: true, title: true,
      coordinatorId: true, componentId: true, municipalities: true,
      component: { select: { type: true, name: true } },
    },
  },
  coordinatorProfile: {
    select: { id: true, employeeNumber: true, componentId: true, scope: true },
  },
};

export const studentSelfSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  status: true,
  data: true,
  createdAt: true,
  updatedAt: true,
  studentProfile: {
    select: {
      id: true, studentNumber: true, yearLevel: true, course: true,
      sectionId: true, componentId: true, data: true, createdAt: true, updatedAt: true,
      // Read for the component *label*: `componentId` is a cuid the client cannot
      // resolve, and the session needs the name to decide whether the student has
      // been placed at all.
      component: { select: { name: true, type: true } },
    },
  },
  coordinatorProfile: { select: { id: true, employeeNumber: true, scope: true } },
  instructorProfile: { select: { id: true, employeeNumber: true, componentId: true, municipalities: true, component: { select: { type: true, name: true } } } },
};

export const rosterUserSelect = {
  id: true,
  name: true,
  email: true,
};

export const adminStudentSelect = {
  id: true,
  userId: true,
  studentNumber: true,
  yearLevel: true,
  course: true,
  sectionId: true,
  componentId: true,
  data: true,
  createdAt: true,
  updatedAt: true,
  user: { select: { id: true, name: true, email: true, data: true } },
  component: { select: { id: true, name: true, type: true } },
  // `instructor` is read for the facilitator's name: the municipality facilitator
  // who owns a student's section is the authority. `user.data.facilitatorName` is
  // only an optional manual override — nothing writes it automatically.
  section: { select: { id: true, code: true, name: true, schoolYear: true, semester: true, instructor: { select: { user: { select: { name: true } } } } } },
  _count: { select: { moduleProgress: { where: { completedAt: { not: null } } } } },
};

export const pendingRegistrationSelect = {
  id: true, studentId: true, surname: true, firstName: true, middleName: true,
  name: true, email: true, school: true, department: true, degreeProgram: true,
  yearLevel: true, major: true, gender: true, birthdate: true, houseStreetPurok: true,
  barangay: true, province: true, currentAddress: true, cityAddress: true,
  provincialAddress: true, contactNumber: true, municipality: true,
  assignedMunicipality: true, createdAt: true,
};

export function toAdminAccountDto(user) {
  if (!user) return user;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    ...(user.status ? { status: user.status } : {}),
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    instructorProfile: user.instructorProfile || null,
    coordinatorProfile: user.coordinatorProfile || null,
  };
}

export function toStudentSelfProfileDto(user) {
  if (!user) return user;
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    status: user.status,
    data: user.data || {},
    // Same top-level key the login envelope carries, so a restored session and a
    // fresh sign-in agree on whether the student has been placed. Omitted when
    // unplaced, which is what keeps the "awaiting assignment" gate working.
    ...(user.studentProfile?.component?.name ? { component: user.studentProfile.component.name } : {}),
    studentProfile: user.studentProfile || null,
    coordinatorProfile: user.coordinatorProfile || null,
    instructorProfile: user.instructorProfile || null,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

/**
 * @param publishedModuleTarget Published modules a percentage is measured
 *   against: the common ones plus this student's component. `0` means the target
 *   could not be resolved for this response (e.g. a single-row read), in which
 *   case any recorded figure stands in rather than reporting a false zero.
 */
export function toAdminStudentDto(student, publishedModuleTarget = 0) {
  if (!student) return student;
  const user = student.user || {};
  const userData = (user.data && typeof user.data === 'object' && !Array.isArray(user.data)) ? user.data : {};
  const studentData = (student.data && typeof student.data === 'object' && !Array.isArray(student.data)) ? student.data : {};
  const mergedData = { ...userData, ...studentData };

  const componentName = student.component?.name || (student.component?.type ? student.component.type : null);

  // The section already names the municipality facilitator, so a student placed
  // without a `facilitatorName` key in user.data still reports who holds them.
  // An explicit copy wins when present, keeping a manual / coordinator override.
  const facilitatorName = mergedData.facilitatorName || student.section?.instructor?.user?.name || '';

  // Derived from real records, like the coordinator roster: a student who
  // completed all 25 common hours must not read as 0% because nobody typed a
  // number into the admin form.
  const completedModules = student._count?.moduleProgress || 0;
  const progress = publishedModuleTarget > 0
    ? Math.min(100, Math.round((completedModules / publishedModuleTarget) * 100))
    : (typeof mergedData.progress === 'number' ? mergedData.progress : 0);

  return {
    id: student.id,
    userId: user.id || student.userId,
    studentId: student.studentNumber,
    studentNumber: student.studentNumber,
    surname: mergedData.surname || '',
    firstName: mergedData.firstName || '',
    middleName: mergedData.middleName || '',
    name: user.name || mergedData.name || `${mergedData.firstName || ''} ${mergedData.surname || ''}`.trim() || 'Student',
    email: user.email || mergedData.email || '',
    school: mergedData.school || '',
    department: mergedData.department || '',
    course: student.course || mergedData.course || mergedData.degreeProgram || '',
    degreeProgram: student.course || mergedData.degreeProgram || '',
    yearLevel: student.yearLevel || mergedData.yearLevel || '',
    major: mergedData.major || '',
    gender: mergedData.gender || '',
    birthdate: mergedData.birthdate || '',
    houseStreetPurok: mergedData.houseStreetPurok || '',
    barangay: mergedData.barangay || '',
    province: mergedData.province || 'Biliran',
    currentAddress: mergedData.currentAddress || '',
    cityAddress: mergedData.cityAddress || '',
    provincialAddress: mergedData.provincialAddress || '',
    contactNumber: mergedData.contactNumber || '',
    sectionId: student.sectionId,
    section: student.section,
    componentId: student.componentId || student.component?.id,
    component: componentName,
    canonicalComponent: student.component?.type || null,
    status: mergedData.status || (student.sectionId || student.componentId ? 'active' : 'pending'),
    municipality: mergedData.municipality || undefined,
    assignedMunicipality: mergedData.assignedMunicipality || mergedData.municipality || undefined,
    facilitatorName,
    progress,
    assessments: typeof mergedData.assessments === 'number' ? mergedData.assessments : 0,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      data: userData,
    },
    data: mergedData,
    createdAt: student.createdAt,
    updatedAt: student.updatedAt,
  };
}
