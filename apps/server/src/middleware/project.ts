import type { RequestHandler, Response } from 'express';
import {
  hasProjectCapability,
  type ProjectCapability,
  type ProjectCapabilitiesDto,
} from '@devtrack/shared/rbac';
import type { PrismaClient } from '../generated/prisma/client.js';
import { ForbiddenError, NotFoundError, UnauthenticatedError } from '../lib/errors.js';
import { resolveProjectAccess, type ProjectAccess } from '../services/project-access.service.js';
import { asyncHandler } from './async-handler.js';
import { getAuthContext } from './auth.js';

export interface ProjectContext extends ProjectAccess {
  capabilityFlags: ProjectCapabilitiesDto;
}

export function getProjectContext(res: Response): ProjectContext {
  const context = res.locals.project as ProjectContext | undefined;
  if (!context) {
    throw new Error('Project-scoped route is missing project context.');
  }
  return context;
}

/**
 * Resolve the :id project for the authenticated caller. Invisible and missing
 * projects both return 404; a visible project lacking the requested capability
 * returns 403.
 */
export function requireProjectAccess(options: {
  getPrisma: () => PrismaClient;
  capability?: ProjectCapability;
}): RequestHandler {
  return asyncHandler(async (req, res, next) => {
    if (!res.locals.auth) {
      throw new UnauthenticatedError('Authentication required.');
    }
    const auth = getAuthContext(res);
    const projectId = typeof req.params.id === 'string' ? req.params.id : undefined;
    if (!projectId) {
      throw new NotFoundError('Project not found.');
    }

    const access = await resolveProjectAccess(options.getPrisma(), auth.user.id, projectId);
    if (!access) {
      throw new NotFoundError('Project not found.');
    }

    if (
      options.capability &&
      !hasProjectCapability(
        access.organizationRole,
        access.projectMember !== null,
        options.capability,
      )
    ) {
      throw new ForbiddenError('Your role does not allow this project action.');
    }

    res.locals.project = access satisfies ProjectContext;
    next();
  });
}
