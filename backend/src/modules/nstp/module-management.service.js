import prisma from '../../db/prisma.js';
import { normalizeModuleUrls } from './module-url.validation.js';
import { requireComponentType, withDatabase } from './nstp.shared.js';

const toModuleDto = (mod) => ({
  ...mod,
  ...(mod.data || {}),
  data: undefined,
  component: mod.component?.name || mod.data?.component || 'Common',
  status: mod.status || (mod.isPublished ? 'PUBLISHED' : 'DRAFT'),
  completedStudents: mod._count?.progress || 0,
});

const moduleExtraFields = [
  'component', 'courseCode', 'semester', 'schoolYear', 'sourceDocument', 'outcomes',
  'difficulty', 'videoUrl', 'meetingLink', 'documentLink', 'speaker',
  'speakerPosition', 'scheduledDate', 'scheduledTime',
];

function moduleData(payload) {
  return Object.fromEntries(moduleExtraFields
    .filter((field) => payload[field] !== undefined)
    .map((field) => [field, payload[field]]));
}

/**
 * Resolves the component a module write may be attached to.
 *
 * `forcedComponentScope` is the caller's narrowing, and only two values mean
 * "unrestricted": `null` and `undefined`. Those are reachable exclusively from
 * the admin controllers, which pass no third argument. Every coordinator path
 * passes `req.coordinator.allowedComponentIds`, an array the request middleware
 * re-derives from the database.
 *
 * A *present but empty* narrowing therefore means "this actor may reach no
 * component at all" and must deny — it must never be read as "no restriction".
 * That is why the checks below test `Array.isArray(...)` alone: an earlier
 * version also tested `.length`, so an empty array skipped both guards and fell
 * through to an unscoped write. It was unreachable in practice (a coordinator
 * with no components is rejected upstream), but it was still a fail-open
 * spelling of the invariant, and `outsideForcedScope` already gets this right.
 */
async function resolveModuleComponent(client, component, forcedComponentScope = null) {
  // One shape from here on, so the string and array forms cannot drift apart.
  const scope = typeof forcedComponentScope === 'string' ? [forcedComponentScope] : forcedComponentScope;
  if (!component || component === 'Common') {
    // A common (component-less) module is an administrator's write. A narrowed
    // actor has to name a component inside its own scope.
    if (Array.isArray(scope)) {
      const error = new Error('Coordinators must select a component inside their program scope.');
      error.statusCode = 403;
      throw error;
    }
    return null;
  }
  const record = await client.nSTPComponent.findUnique({ where: { type: requireComponentType(component) }, select: { id: true } });
  if (!record) {
    const error = new Error('The selected NSTP component is not configured.');
    error.statusCode = 400;
    throw error;
  }
  if (outsideForcedScope(record.id, scope)) {
    const error = new Error('The selected module component is outside your coordinator scope.');
    error.statusCode = 403;
    throw error;
  }
  return record.id;
}

/**
 * True when `componentId` lies outside the caller's narrowing.
 *
 * Only a nullish scope is unrestricted. An empty array is a real (if empty)
 * allow-list, so `[].includes(anything)` is false and everything is outside it —
 * which is the required reading of "no authorized components".
 */
function outsideForcedScope(componentId, forcedComponentScope) {
  if (forcedComponentScope == null) return false;
  return Array.isArray(forcedComponentScope) ? !forcedComponentScope.includes(componentId) : componentId !== forcedComponentScope;
}

function assertModulePublishable(payload) {
  if (payload.status !== 'PUBLISHED') return;
  if (!String(payload.title || '').trim() || !String(payload.description || '').trim() || !Number(payload.hours)) {
    const error = new Error('A title, description, and valid duration are required before publishing.');
    error.statusCode = 400;
    throw error;
  }
}

function moduleWriteData(payload, componentId) {
  const status = payload.status || 'DRAFT';
  return {
    title: payload.title,
    description: payload.description || '',
    hours: Number(payload.hours),
    order: Number(payload.order) || 0,
    status,
    isPublished: status === 'PUBLISHED',
    componentId,
    data: moduleData(payload),
  };
}

/**
 * How a caller is allowed to read the managed-module collection.
 *
 * The mode is named rather than inferred because an empty component list is a
 * legitimate *restrictive* state — a coordinator with no components resolved —
 * while an administrator's unrestricted read carries no list at all. The former
 * signature expressed both as `[]` and resolved the ambiguity with
 * `managedComponentIds.length ? { componentId: { in: … } } : {}`, so a caller
 * that arrived with an empty list fell through to the unfiltered branch and
 * received every module in the system. Making the mode explicit means the two
 * states can no longer be confused by a caller, a refactor, or a default value.
 */
export const MODULE_ACCESS = Object.freeze({
  /** Administrator. Every module; no component restriction. */
  UNRESTRICTED: 'unrestricted',
  /** Coordinator. Only modules whose componentId is in `componentIds`. */
  COMPONENTS: 'components',
  /** Facilitator. Own modules, plus modules of the components they teach in. */
  INSTRUCTOR: 'instructor',
});

/**
 * Translates an access descriptor into a Prisma filter.
 *
 * Returns `null` to mean "no rows are reachable" — distinct from `{}`, which
 * means "no restriction". Callers must treat the two differently; that
 * distinction is the whole point of this function.
 */
function moduleAccessFilter(access) {
  const mode = access?.mode;
  if (mode === MODULE_ACCESS.UNRESTRICTED) return {};

  if (mode === MODULE_ACCESS.COMPONENTS) {
    if (!Array.isArray(access.componentIds)) {
      throw new Error('MODULE_ACCESS.COMPONENTS requires a componentIds array.');
    }
    const componentIds = [...new Set(access.componentIds.filter(Boolean))];
    // An authorised-component list that resolved to nothing means no access.
    // It must never widen into an unfiltered read.
    if (!componentIds.length) return null;
    return { componentId: { in: componentIds } };
  }

  if (mode === MODULE_ACCESS.INSTRUCTOR) {
    if (!access.instructorId) throw new Error('MODULE_ACCESS.INSTRUCTOR requires an instructorId.');
    const componentIds = [...new Set((access.componentIds || []).filter(Boolean))];
    // A facilitator with no sections still owns modules they authored, so an
    // empty component list narrows the OR rather than emptying the result.
    return {
      OR: [
        { instructorId: access.instructorId },
        ...(componentIds.length ? [{ componentId: { in: componentIds } }] : []),
        { componentId: null },
      ],
    };
  }

  throw new Error(`listManagedModules requires an explicit access mode; received ${JSON.stringify(mode ?? null)}.`);
}

/**
 * Lists modules for a staff member. `access` is required and must be one of the
 * `MODULE_ACCESS` shapes; there is deliberately no default, because a default
 * would have to pick between unrestricted and no-access and either choice is
 * wrong for some caller.
 */
export async function listManagedModules(access) {
  const where = moduleAccessFilter(access);
  if (where === null) return [];
  return withDatabase('modules', async () => {
    const modules = await prisma.module.findMany({
      ...(Object.keys(where).length ? { where } : {}),
      orderBy: [{ order: 'asc' }, { createdAt: 'desc' }],
      include: {
        component: { select: { id: true, name: true, type: true } },
        _count: { select: { progress: { where: { completedAt: { not: null } } } } },
      },
    });
    return modules.map(toModuleDto);
  });
}

export async function listPublishedModules(componentIds = []) {
  const allowedComponentIds = [...new Set(componentIds.filter(Boolean))];
  return withDatabase('modules', async () => {
    const modules = await prisma.module.findMany({
      where: {
        status: 'PUBLISHED',
        OR: [{ componentId: null }, ...(allowedComponentIds.length ? [{ componentId: { in: allowedComponentIds } }] : [])],
      },
      orderBy: [{ order: 'asc' }, { createdAt: 'desc' }],
      include: {
        component: { select: { id: true, name: true, type: true } },
        _count: { select: { progress: { where: { completedAt: { not: null } } } } },
      },
    });
    return modules.map(toModuleDto);
  });
}

export async function createManagedModule(actorId, payload, forcedComponentId = null) {
  const normalized = normalizeModuleUrls(payload);
  return withDatabase('modules', () => prisma.$transaction(async (tx) => {
    const componentId = await resolveModuleComponent(tx, normalized.component, forcedComponentId);
    const created = await tx.module.create({
      data: moduleWriteData({ ...normalized, status: 'DRAFT' }, componentId),
      include: { component: { select: { id: true, name: true, type: true } } },
    });
    await tx.auditLogEntry.create({
      data: { id: crypto.randomUUID(), actor: actorId, action: 'MODULE_CREATED', detail: JSON.stringify({ moduleId: created.id, status: created.status }) },
    });
    return toModuleDto(created);
  }));
}

export async function updateManagedModule(actorId, id, patch, forcedComponentId = null) {
  const normalized = normalizeModuleUrls(patch);
  return withDatabase('modules', () => prisma.$transaction(async (tx) => {
    const existing = await tx.module.findUnique({ where: { id }, include: { component: true } });
    if (!existing) {
      const error = new Error('Module not found.');
      error.statusCode = 404;
      throw error;
    }
    if (outsideForcedScope(existing.componentId, forcedComponentId)) {
      const error = new Error('You cannot modify a module outside your assigned component.');
      error.statusCode = 403;
      throw error;
    }
    const existingDto = toModuleDto(existing);
    const merged = { ...existingDto, ...normalized };
    assertModulePublishable(merged);
    const componentId = await resolveModuleComponent(tx, merged.component, forcedComponentId);
    const updated = await tx.module.update({
      where: { id },
      data: moduleWriteData(merged, componentId),
      include: { component: { select: { id: true, name: true, type: true } } },
    });
    await tx.auditLogEntry.create({
      data: { id: crypto.randomUUID(), actor: actorId, action: 'MODULE_UPDATED', detail: JSON.stringify({ moduleId: id, previousStatus: existing.status, status: updated.status }) },
    });
    return toModuleDto(updated);
  }));
}

export async function removeManagedModule(actorId, id, forcedComponentId = null) {
  return withDatabase('modules', () => prisma.$transaction(async (tx) => {
    const existing = await tx.module.findUnique({
      where: { id },
      include: { _count: { select: { lessons: true, quizzes: true, assignments: true, exams: true, grades: true, progress: true } } },
    });
    if (!existing) {
      const error = new Error('Module not found.');
      error.statusCode = 404;
      throw error;
    }
    if (outsideForcedScope(existing.componentId, forcedComponentId)) {
      const error = new Error('You cannot delete a module outside your assigned component.');
      error.statusCode = 403;
      throw error;
    }
    const hasReferences = Object.values(existing._count).some((count) => count > 0);
    if (hasReferences) {
      await tx.module.update({ where: { id }, data: { status: 'ARCHIVED', isPublished: false } });
    } else {
      await tx.module.delete({ where: { id } });
    }
    await tx.auditLogEntry.create({
      data: { id: crypto.randomUUID(), actor: actorId, action: hasReferences ? 'MODULE_ARCHIVED' : 'MODULE_DELETED', detail: JSON.stringify({ moduleId: id }) },
    });
    return { id, archived: hasReferences };
  }));
}
