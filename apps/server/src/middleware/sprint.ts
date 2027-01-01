import type { RequestHandler, Response } from 'express';
import { hasProjectCapability, type ProjectCapability } from '@devtrack/shared/rbac';
import type { PrismaClient } from '../generated/prisma/client.js';
import { ForbiddenError, NotFoundError, UnauthenticatedError } from '../lib/errors.js';
import type { SprintAccess } from '../services/sprint.service.js';
import { resolveProjectAccess } from '../services/project-access.service.js';
import { asyncHandler } from './async-handler.js';
import { getAuthContext } from './auth.js';

export function getSprintContext(res: Response): SprintAccess {
  const context = res.locals.sprint as SprintAccess | undefined;
  if (!context) {
    throw new Error('Sprint-scoped route is missing sprint context.');
  }
  return context;
}

/**
 * Resolve the :id sprint for the authenticated caller. Missing, cross-tenant
 * and invisible-project sprints all return 404; a visible sprint whose project
 * role lacks the requested capability returns 403.
 */
export function requireSprintAccess(options: {
  getPrisma: () => PrismaClient;
  capability?: ProjectCapability;
}): RequestHandler {
  return asyncHandler(async (req, res, next) => {
    if (!res.locals.auth) {
      throw new UnauthenticatedError('Authentication required.');
    }
    const auth = getAuthContext(res);
    const sprintId = typeof req.params.id === 'string' ? req.params.id : undefined;
    if (!sprintId) {
      throw new NotFoundError('Sprint not found.');
    }

    const prisma = options.getPrisma();
    const sprint = await prisma.sprint.findUnique({ where: { id: sprintId } });
    if (!sprint) {
      throw new NotFoundError('Sprint not found.');
    }

    const access = await resolveProjectAccess(prisma, auth.user.id, sprint.projectId);
    if (!access) {
      throw new NotFoundError('Sprint not found.');
    }

    if (
      options.capability &&
      !hasProjectCapability(
        access.organizationRole,
        access.projectMember !== null,
        options.capability,
      )
    ) {
      throw new ForbiddenError('Your role does not allow this sprint action.');
    }

    res.locals.sprint = { sprint, access } satisfies SprintAccess;
    next();
  });
}
