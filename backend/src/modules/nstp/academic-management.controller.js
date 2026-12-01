import { sendSuccess } from '../../utils/apiResponse.js';
import { listManagedModules, MODULE_ACCESS, listPublishedModules, createManagedModule, updateManagedModule, removeManagedModule } from './module-management.service.js';
import { listManagedAssessments, listStudentAssessments, createManagedAssessment, updateManagedAssessment, removeManagedAssessment, listAssessmentAttempts, overrideAssessmentAttempt } from './assessment-management.service.js';
import { emitCollectionChange } from '../../websocket.js';

export async function listAdminModules(req, res) {
  // Administrator reads are unrestricted, and say so. The route already enforces
  // requireRole('ADMIN').
  return res.json(await listManagedModules({ mode: MODULE_ACCESS.UNRESTRICTED }));
}

export async function createAdminModule(req, res) {
  const module = await createManagedModule(req.user.id, req.validated.body);
  emitCollectionChange('modules', 'created');
  return sendSuccess(res, module, 201);
}

export async function updateAdminModule(req, res) {
  const module = await updateManagedModule(req.user.id, req.params.id, req.validated.body);
  emitCollectionChange('modules', 'updated');
  return sendSuccess(res, module);
}

export async function removeAdminModule(req, res) {
  const result = await removeManagedModule(req.user.id, req.params.id);
  emitCollectionChange('modules', result.archived ? 'archived' : 'deleted');
  return sendSuccess(res, result);
}

export async function listCoordinatorModules(req, res) {
  // Component-restricted. If the middleware ever resolved an empty component
  // list this returns nothing, not everything.
  return res.json(await listManagedModules({
    mode: MODULE_ACCESS.COMPONENTS,
    componentIds: req.coordinator.allowedComponentIds,
  }));
}

export async function createCoordinatorModule(req, res) {
  const module = await createManagedModule(req.user.id, req.validated.body, req.coordinator.allowedComponentIds);
  emitCollectionChange('modules', 'created');
  return sendSuccess(res, module, 201);
}

export async function updateCoordinatorModule(req, res) {
  const module = await updateManagedModule(req.user.id, req.params.id, req.validated.body, req.coordinator.allowedComponentIds);
  emitCollectionChange('modules', 'updated');
  return sendSuccess(res, module);
}

export async function removeCoordinatorModule(req, res) {
  const result = await removeManagedModule(req.user.id, req.params.id, req.coordinator.allowedComponentIds);
  emitCollectionChange('modules', result.archived ? 'archived' : 'deleted');
  return sendSuccess(res, result);
}

export async function listStudentModules(req, res) {
  return res.json(await listPublishedModules([req.student.componentId]));
}

export async function listInstructorModules(req, res) {
  return res.json(await listManagedModules({
    mode: MODULE_ACCESS.INSTRUCTOR,
    instructorId: req.instructor.id,
    componentIds: (req.instructor.sections || []).map((section) => section.componentId),
  }));
}

export async function listStaffModules(req, res) {
  const role = req.user?.role;
  if (role === 'COORDINATOR') {
    return listCoordinatorModules(req, res);
  }
  if (role === 'INSTRUCTOR') {
    return listInstructorModules(req, res);
  }
  return listAdminModules(req, res);
}

export async function createStaffModule(req, res) {
  const role = req.user?.role;
  if (role === 'COORDINATOR') {
    return createCoordinatorModule(req, res);
  }
  return createAdminModule(req, res);
}

export async function updateStaffModule(req, res) {
  const role = req.user?.role;
  if (role === 'COORDINATOR') {
    return updateCoordinatorModule(req, res);
  }
  return updateAdminModule(req, res);
}

export async function removeStaffModule(req, res) {
  const role = req.user?.role;
  if (role === 'COORDINATOR') {
    return removeCoordinatorModule(req, res);
  }
  return removeAdminModule(req, res);
}

const adminActor = (req) => ({ userId: req.user.id, name: req.user.name || 'Administrator', role: 'ADMIN' });

const coordinatorActor = (req) => ({ userId: req.user.id, name: req.user.name || 'Coordinator', role: 'COORDINATOR', componentIds: req.coordinator.allowedComponentIds });

const instructorActor = (req) => ({
  userId: req.user.id,
  name: req.user.name || 'Facilitator',
  role: 'INSTRUCTOR',
  instructorId: req.instructor.id,
  componentIds: [...new Set((req.instructor.sections || []).map((section) => section.componentId))],
});

export async function listAdminAssessments(req, res) {
  return res.json(await listManagedAssessments(adminActor(req)));
}

export async function createAdminAssessment(req, res) {
  const assessment = await createManagedAssessment(adminActor(req), req.validated.body);
  emitCollectionChange('assessments', 'created');
  return sendSuccess(res, assessment, 201);
}

export async function updateAdminAssessment(req, res) {
  const assessment = await updateManagedAssessment(adminActor(req), req.params.id, req.validated.body);
  emitCollectionChange('assessments', 'updated');
  return sendSuccess(res, assessment);
}

export async function removeAdminAssessment(req, res) {
  const result = await removeManagedAssessment(adminActor(req), req.params.id);
  emitCollectionChange('assessments', result.archived ? 'archived' : 'deleted');
  return sendSuccess(res, result);
}

export async function listCoordinatorAssessments(req, res) {
  return res.json(await listManagedAssessments(coordinatorActor(req)));
}

export async function createCoordinatorAssessment(req, res) {
  return sendSuccess(res, await createManagedAssessment(coordinatorActor(req), req.validated.body), 201);
}

export async function updateCoordinatorAssessment(req, res) {
  return sendSuccess(res, await updateManagedAssessment(coordinatorActor(req), req.params.id, req.validated.body));
}

export async function removeCoordinatorAssessment(req, res) {
  return sendSuccess(res, await removeManagedAssessment(coordinatorActor(req), req.params.id));
}

export async function listInstructorAssessments(req, res) {
  return res.json(await listManagedAssessments(instructorActor(req)));
}

export async function createInstructorAssessment(req, res) {
  return sendSuccess(res, await createManagedAssessment(instructorActor(req), req.validated.body), 201);
}

export async function updateInstructorAssessment(req, res) {
  return sendSuccess(res, await updateManagedAssessment(instructorActor(req), req.params.id, req.validated.body));
}

export async function removeInstructorAssessment(req, res) {
  return sendSuccess(res, await removeManagedAssessment(instructorActor(req), req.params.id));
}

// Facilitator module authoring. The third argument narrows every write to the
// components the facilitator actually teaches (derived from their sections), so
// an instructor can never create or edit a module outside their own programme.
export async function createInstructorModule(req, res) {
  const actor = instructorActor(req);
  return sendSuccess(res, await createManagedModule(actor.userId, req.validated.body, actor.componentIds), 201);
}

export async function updateInstructorModule(req, res) {
  const actor = instructorActor(req);
  return sendSuccess(res, await updateManagedModule(actor.userId, req.params.id, req.validated.body, actor.componentIds));
}

export async function removeInstructorModule(req, res) {
  const actor = instructorActor(req);
  return sendSuccess(res, await removeManagedModule(actor.userId, req.params.id, actor.componentIds));
}

export async function listStaffAssessments(req, res) {
  const role = req.user?.role;
  if (role === 'COORDINATOR') {
    return listCoordinatorAssessments(req, res);
  }
  if (role === 'INSTRUCTOR') {
    return listInstructorAssessments(req, res);
  }
  return listAdminAssessments(req, res);
}

export async function createStaffAssessment(req, res) {
  const role = req.user?.role;
  if (role === 'COORDINATOR') {
    return createCoordinatorAssessment(req, res);
  }
  if (role === 'INSTRUCTOR') {
    return createInstructorAssessment(req, res);
  }
  return createAdminAssessment(req, res);
}

export async function updateStaffAssessment(req, res) {
  const role = req.user?.role;
  if (role === 'COORDINATOR') {
    return updateCoordinatorAssessment(req, res);
  }
  if (role === 'INSTRUCTOR') {
    return updateInstructorAssessment(req, res);
  }
  return updateAdminAssessment(req, res);
}

export async function removeStaffAssessment(req, res) {
  const role = req.user?.role;
  if (role === 'COORDINATOR') {
    return removeCoordinatorAssessment(req, res);
  }
  if (role === 'INSTRUCTOR') {
    return removeInstructorAssessment(req, res);
  }
  return removeAdminAssessment(req, res);
}

export async function listMyAssessments(req, res) {
  return res.json(await listStudentAssessments(req.student.componentId));
}

export async function listAdminAssessmentAttempts(req, res) {
  return res.json(await listAssessmentAttempts());
}

export async function overrideAdminAssessmentAttempt(req, res) {
  return sendSuccess(res, await overrideAssessmentAttempt(adminActor(req), req.params.id, req.validated.body.status, req.validated.body.reason));
}
