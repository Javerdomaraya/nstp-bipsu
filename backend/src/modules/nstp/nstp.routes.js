import { Router } from 'express';
import profileTemplatesRouter from '../profileTemplates/profileTemplates.routes.js';
import staffRouter from '../staff/staff.routes.js';
import gradesRouter from '../grades/grades.routes.js';
import { authenticate, requireRole } from '../../middleware/authenticate.js';
import { strictWriteLimiter } from '../../middleware/rateLimit.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { rejectProhibitedCredentialFields, validateRequest } from '../../middleware/validateRequest.js';
import {
  createAssessmentSchema, createModuleSchema, nstpBatchSchema,
  overrideAssessmentAttemptSchema, submitAssessmentSchema,
  startQualifyingExamSchema, submitQualifyingExamSchema,
  updateAssessmentSchema, updateModuleSchema, voidQualifyingExamAttemptSchema,
} from '../../middleware/validationSchemas.js';
import {
  getCurrentCoordinator, getCurrentInstructor, getCurrentStudent,
  requireAssignedSection, requireStudentInAssignedSection,
  getCurrentStaffContext,
} from './nstp.authorization.js';
import {
  adminAccounts, adminAttendanceRecords, adminAttendanceSessions,
  adminAuditLog, adminComponentState,
  adminPendingRegistrations, adminQualifyingResults, adminStudents, adminTrainingGroups,
  getAdminSummaryController, getMyAttendance, getMyProgress,
  getMyQualifyingResults, getComponentCapacities, startMyQualifyingExam, submitMyQualifyingExam, getMyStudentProfile, listCoordinatorClasses,
  listCoordinatorStudents, listInstructorClasses, listInstructorClassStudents,
  listCoordinatorTrainingGroupsController,
  completeMyModule, submitMyAssessment,
  listAdminModules, createAdminModule, updateAdminModule, removeAdminModule,
  listCoordinatorModules, createCoordinatorModule, updateCoordinatorModule, removeCoordinatorModule,
  listStudentModules, listInstructorModules,
  listStaffModules, createStaffModule, updateStaffModule, removeStaffModule,
  listAdminAssessments, createAdminAssessment, updateAdminAssessment, removeAdminAssessment,
  listCoordinatorAssessments, createCoordinatorAssessment, updateCoordinatorAssessment, removeCoordinatorAssessment,
  listInstructorAssessments, createInstructorAssessment, updateInstructorAssessment, removeInstructorAssessment,
  createInstructorModule, updateInstructorModule, removeInstructorModule,
  listStaffAssessments, createStaffAssessment, updateStaffAssessment, removeStaffAssessment,
  listMyAssessments, listAdminAssessmentAttempts, overrideAdminAssessmentAttempt,
  listAdminQualifyingExamAttempts, adminVoidQualifyingExamAttempt,
  listInstructorAttendanceSessions, upsertInstructorAttendanceSession, removeInstructorAttendanceSession,
  listInstructorAttendanceRecords, upsertInstructorAttendanceRecord,
  listStaffAttendanceSessions, listStaffAttendanceRecords,
  patchAdminStudentController,
  listAnnouncementsController,
  createAnnouncementController,
  deleteAnnouncementController,
} from './nstp.controller.js';

const router = Router();
router.use('/', staffRouter);
router.use('/', gradesRouter);
router.use('/admin/profile-templates', profileTemplatesRouter);
const admin = [authenticate, requireRole('ADMIN')];
const staff = [authenticate, requireRole('ADMIN', 'COORDINATOR', 'INSTRUCTOR')];

function adminResource(path, handlers) {
  router.get(`/admin/${path}`, ...admin, asyncHandler(handlers.list));
  router.post(`/admin/${path}`, ...admin, strictWriteLimiter, rejectProhibitedCredentialFields, asyncHandler(handlers.upsert));
  router.post(`/admin/${path}/batch`, ...admin, strictWriteLimiter, rejectProhibitedCredentialFields, validateRequest(nstpBatchSchema), asyncHandler(handlers.batch));
  router.delete(`/admin/${path}/:id`, ...admin, strictWriteLimiter, asyncHandler(handlers.remove));
}

// Administrative resources are intentionally explicit: clients cannot select a
// model/collection through a URL parameter.
adminResource('accounts', adminAccounts);
adminResource('students', adminStudents);
router.patch('/admin/students/:id', ...admin, strictWriteLimiter, asyncHandler(patchAdminStudentController));

router.get('/admin/modules', ...admin, asyncHandler(listAdminModules));
router.post('/admin/modules', ...admin, strictWriteLimiter, validateRequest(createModuleSchema), asyncHandler(createAdminModule));
router.patch('/admin/modules/:id', ...admin, strictWriteLimiter, validateRequest(updateModuleSchema), asyncHandler(updateAdminModule));
router.delete('/admin/modules/:id', ...admin, strictWriteLimiter, asyncHandler(removeAdminModule));

router.get('/admin/assessments', ...admin, asyncHandler(listAdminAssessments));
router.post('/admin/assessments', ...admin, strictWriteLimiter, validateRequest(createAssessmentSchema), asyncHandler(createAdminAssessment));
router.patch('/admin/assessments/:id', ...admin, strictWriteLimiter, validateRequest(updateAssessmentSchema), asyncHandler(updateAdminAssessment));
router.delete('/admin/assessments/:id', ...admin, strictWriteLimiter, asyncHandler(removeAdminAssessment));

router.get('/admin/assessment-attempts', ...admin, asyncHandler(listAdminAssessmentAttempts));
router.post('/admin/assessment-attempts/:id/override', ...admin, strictWriteLimiter, validateRequest(overrideAssessmentAttemptSchema), asyncHandler(overrideAdminAssessmentAttempt));
adminResource('pending-registrations', adminPendingRegistrations);
adminResource('training-groups', adminTrainingGroups);

// Attendance records & sessions: Staff read access
router.get('/admin/attendance-records', ...staff, asyncHandler(getCurrentStaffContext), asyncHandler(listStaffAttendanceRecords));
router.post('/admin/attendance-records', ...admin, strictWriteLimiter, rejectProhibitedCredentialFields, asyncHandler(adminAttendanceRecords.upsert));
router.post('/admin/attendance-records/batch', ...admin, strictWriteLimiter, rejectProhibitedCredentialFields, validateRequest(nstpBatchSchema), asyncHandler(adminAttendanceRecords.batch));
router.delete('/admin/attendance-records/:id', ...admin, strictWriteLimiter, asyncHandler(adminAttendanceRecords.remove));

router.get('/admin/attendance-sessions', ...staff, asyncHandler(getCurrentStaffContext), asyncHandler(listStaffAttendanceSessions));
router.post('/admin/attendance-sessions', ...admin, strictWriteLimiter, rejectProhibitedCredentialFields, asyncHandler(adminAttendanceSessions.upsert));
router.post('/admin/attendance-sessions/batch', ...admin, strictWriteLimiter, rejectProhibitedCredentialFields, validateRequest(nstpBatchSchema), asyncHandler(adminAttendanceSessions.batch));
router.delete('/admin/attendance-sessions/:id', ...admin, strictWriteLimiter, asyncHandler(adminAttendanceSessions.remove));

adminResource('qualifying-results', adminQualifyingResults);
router.get('/admin/qualifying-exam/attempts', ...admin, asyncHandler(listAdminQualifyingExamAttempts));
router.post('/admin/qualifying-exam/attempts/:id/void', ...admin, strictWriteLimiter, validateRequest(voidQualifyingExamAttemptSchema), asyncHandler(adminVoidQualifyingExamAttempt));
adminResource('component-state', adminComponentState);
adminResource('audit-log', adminAuditLog);
router.get('/admin/summary', ...admin, asyncHandler(getAdminSummaryController));

// Public / student track capacity query for enrollment transparency
router.get('/components/capacity', asyncHandler(getComponentCapacities));

router.get('/students/me', authenticate, requireRole('STUDENT'), asyncHandler(getCurrentStudent), asyncHandler(getMyStudentProfile));
router.get('/students/me/modules', authenticate, requireRole('STUDENT'), asyncHandler(getCurrentStudent), asyncHandler(listStudentModules));
router.get('/students/me/progress', authenticate, requireRole('STUDENT'), asyncHandler(getCurrentStudent), asyncHandler(getMyProgress));
router.get('/students/me/assessments', authenticate, requireRole('STUDENT'), asyncHandler(getCurrentStudent), asyncHandler(listMyAssessments));
router.post('/students/me/modules/:moduleId/complete', authenticate, requireRole('STUDENT'), strictWriteLimiter, asyncHandler(getCurrentStudent), asyncHandler(completeMyModule));
router.post('/students/me/assessments/:assessmentId/attempts', authenticate, requireRole('STUDENT'), strictWriteLimiter, asyncHandler(getCurrentStudent), validateRequest(submitAssessmentSchema), asyncHandler(submitMyAssessment));
router.get('/students/me/attendance', authenticate, requireRole('STUDENT'), asyncHandler(getCurrentStudent), asyncHandler(getMyAttendance));
router.get('/students/me/qualifying-results', authenticate, requireRole('STUDENT'), asyncHandler(getMyQualifyingResults));
router.post('/students/me/qualifying-exam/start', authenticate, requireRole('STUDENT'), strictWriteLimiter, asyncHandler(getCurrentStudent), validateRequest(startQualifyingExamSchema), asyncHandler(startMyQualifyingExam));
router.post('/students/me/qualifying-exam/submit', authenticate, requireRole('STUDENT'), strictWriteLimiter, asyncHandler(getCurrentStudent), validateRequest(submitQualifyingExamSchema), asyncHandler(submitMyQualifyingExam));

router.get('/instructors/classes', authenticate, requireRole('INSTRUCTOR'), asyncHandler(getCurrentInstructor), asyncHandler(listInstructorClasses));
router.get('/instructors/modules', authenticate, requireRole('INSTRUCTOR'), asyncHandler(getCurrentInstructor), asyncHandler(listInstructorModules));
router.post('/instructors/modules', authenticate, requireRole('INSTRUCTOR'), strictWriteLimiter, asyncHandler(getCurrentInstructor), validateRequest(createModuleSchema), asyncHandler(createInstructorModule));
router.patch('/instructors/modules/:id', authenticate, requireRole('INSTRUCTOR'), strictWriteLimiter, asyncHandler(getCurrentInstructor), validateRequest(updateModuleSchema), asyncHandler(updateInstructorModule));
router.delete('/instructors/modules/:id', authenticate, requireRole('INSTRUCTOR'), strictWriteLimiter, asyncHandler(getCurrentInstructor), asyncHandler(removeInstructorModule));
router.get('/instructors/assessments', authenticate, requireRole('INSTRUCTOR'), asyncHandler(getCurrentInstructor), asyncHandler(listInstructorAssessments));
router.post('/instructors/assessments', authenticate, requireRole('INSTRUCTOR'), strictWriteLimiter, asyncHandler(getCurrentInstructor), validateRequest(createAssessmentSchema), asyncHandler(createInstructorAssessment));
router.patch('/instructors/assessments/:id', authenticate, requireRole('INSTRUCTOR'), strictWriteLimiter, asyncHandler(getCurrentInstructor), validateRequest(updateAssessmentSchema), asyncHandler(updateInstructorAssessment));
router.delete('/instructors/assessments/:id', authenticate, requireRole('INSTRUCTOR'), strictWriteLimiter, asyncHandler(getCurrentInstructor), asyncHandler(removeInstructorAssessment));
router.get('/instructors/classes/:classId/students', authenticate, requireRole('INSTRUCTOR'), asyncHandler(getCurrentInstructor), asyncHandler(requireAssignedSection), asyncHandler(listInstructorClassStudents));
router.get('/instructors/attendance-sessions', authenticate, requireRole('INSTRUCTOR'), asyncHandler(getCurrentInstructor), asyncHandler(listInstructorAttendanceSessions));
router.post('/instructors/attendance-sessions', authenticate, requireRole('INSTRUCTOR'), strictWriteLimiter, asyncHandler(getCurrentInstructor), asyncHandler(upsertInstructorAttendanceSession));
router.delete('/instructors/attendance-sessions/:id', authenticate, requireRole('INSTRUCTOR'), strictWriteLimiter, asyncHandler(getCurrentInstructor), asyncHandler(removeInstructorAttendanceSession));
router.get('/instructors/attendance-records', authenticate, requireRole('INSTRUCTOR'), asyncHandler(getCurrentInstructor), asyncHandler(listInstructorAttendanceRecords));
router.post('/instructors/attendance-records', authenticate, requireRole('INSTRUCTOR'), strictWriteLimiter, asyncHandler(getCurrentInstructor), asyncHandler(upsertInstructorAttendanceRecord));

router.get('/coordinators/component/students', authenticate, requireRole('COORDINATOR'), asyncHandler(getCurrentCoordinator), asyncHandler(listCoordinatorStudents));
router.get('/coordinators/component/classes', authenticate, requireRole('COORDINATOR'), asyncHandler(getCurrentCoordinator), asyncHandler(listCoordinatorClasses));
router.get('/coordinators/component/training-groups', authenticate, requireRole('COORDINATOR'), asyncHandler(getCurrentCoordinator), asyncHandler(listCoordinatorTrainingGroupsController));
router.get('/coordinators/modules', authenticate, requireRole('COORDINATOR'), asyncHandler(getCurrentCoordinator), asyncHandler(listCoordinatorModules));
router.get('/coordinators/assessments', authenticate, requireRole('COORDINATOR'), asyncHandler(getCurrentCoordinator), asyncHandler(listCoordinatorAssessments));
router.post('/coordinators/assessments', authenticate, requireRole('COORDINATOR'), strictWriteLimiter, asyncHandler(getCurrentCoordinator), validateRequest(createAssessmentSchema), asyncHandler(createCoordinatorAssessment));
router.patch('/coordinators/assessments/:id', authenticate, requireRole('COORDINATOR'), strictWriteLimiter, asyncHandler(getCurrentCoordinator), validateRequest(updateAssessmentSchema), asyncHandler(updateCoordinatorAssessment));
router.delete('/coordinators/assessments/:id', authenticate, requireRole('COORDINATOR'), strictWriteLimiter, asyncHandler(getCurrentCoordinator), asyncHandler(removeCoordinatorAssessment));
router.post('/coordinators/modules', authenticate, requireRole('COORDINATOR'), strictWriteLimiter, asyncHandler(getCurrentCoordinator), validateRequest(createModuleSchema), asyncHandler(createCoordinatorModule));
router.patch('/coordinators/modules/:id', authenticate, requireRole('COORDINATOR'), strictWriteLimiter, asyncHandler(getCurrentCoordinator), validateRequest(updateModuleSchema), asyncHandler(updateCoordinatorModule));
router.delete('/coordinators/modules/:id', authenticate, requireRole('COORDINATOR'), strictWriteLimiter, asyncHandler(getCurrentCoordinator), asyncHandler(removeCoordinatorModule));

router.get('/announcements', authenticate, asyncHandler(listAnnouncementsController));
router.post('/announcements', authenticate, requireRole('ADMIN', 'COORDINATOR', 'INSTRUCTOR'), strictWriteLimiter, asyncHandler(createAnnouncementController));
router.delete('/announcements/:id', authenticate, requireRole('ADMIN', 'COORDINATOR', 'INSTRUCTOR'), strictWriteLimiter, asyncHandler(deleteAnnouncementController));

export default router;
