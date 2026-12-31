import type { RequestHandler, Response } from 'express';
import { hasProjectCapability, type ProjectCapability } from '@devtrack/shared/rbac';
import type { PrismaClient } from '../generated/prisma/client.js';
import { ForbiddenError, NotFoundError, UnauthenticatedError } from '../lib/errors.js';
import type { IssueAccess } from '../services/issue.service.js';
import { resolveProjectAccess } from '../services/project-access.service.js';
import { asyncHandler } from './async-handler.js';
import { getAuthContext } from './auth.js';

export function getIssueContext(res: Response): IssueAccess {
  const context = res.locals.issue as IssueAccess | undefined;
  if (!context) {
    throw new Error('Issue-scoped route is missing issue context.');
  }
  return context;
}

/**
 * Resolve the :id issue for the authenticated caller. Missing, soft-deleted,
 * cross-tenant and invisible-project issues all return 404; a visible issue
 * whose project role lacks the requested capability returns 403.
 */
export function requireIssueAccess(options: {
  getPrisma: () => PrismaClient;
  capability?: ProjectCapability;
}): RequestHandler {
  return asyncHandler(async (req, res, next) => {
    if (!res.locals.auth) {
      throw new UnauthenticatedError('Authentication required.');
    }
    const auth = getAuthContext(res);
    const issueId = typeof req.params.id === 'string' ? req.params.id : undefined;
    if (!issueId) {
      throw new NotFoundError('Issue not found.');
    }

    const prisma = options.getPrisma();
    const issue = await prisma.issue.findFirst({
      where: { id: issueId, deletedAt: null },
    });
    if (!issue) {
      throw new NotFoundError('Issue not found.');
    }

    const access = await resolveProjectAccess(prisma, auth.user.id, issue.projectId);
    if (!access) {
      throw new NotFoundError('Issue not found.');
    }

    if (
      options.capability &&
      !hasProjectCapability(
        access.organizationRole,
        access.projectMember !== null,
        options.capability,
      )
    ) {
      throw new ForbiddenError('Your role does not allow this issue action.');
    }

    res.locals.issue = { issue, access } satisfies IssueAccess;
    next();
  });
}
