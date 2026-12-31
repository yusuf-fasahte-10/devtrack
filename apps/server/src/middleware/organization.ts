import type { RequestHandler, Response } from 'express';
import {
  getOrganizationCapabilities,
  hasOrgCapability,
  type OrgCapability,
  type OrganizationCapabilitiesDto,
} from '@devtrack/shared/rbac';
import type { Organization, OrganizationMember, PrismaClient } from '../generated/prisma/client.js';
import { ForbiddenError, NotFoundError, UnauthenticatedError } from '../lib/errors.js';
import { asyncHandler } from './async-handler.js';
import { getAuthContext } from './auth.js';

export interface OrganizationContext {
  organization: Organization;
  membership: OrganizationMember;
  role: OrganizationMember['role'];
  capabilities: OrganizationCapabilitiesDto;
}

export function getOrganizationContext(res: Response): OrganizationContext {
  const context = res.locals.organization as OrganizationContext | undefined;
  if (!context) {
    throw new Error('Organization-scoped route is missing organization context.');
  }
  return context;
}

/**
 * Resolve the caller's membership from the :id route parameter. A caller who
 * is not a member receives 404 so cross-tenant organization existence is not
 * confirmed.
 */
export function requireOrgMember(options: { getPrisma: () => PrismaClient }): RequestHandler {
  return asyncHandler(async (req, res, next) => {
    if (!res.locals.auth) {
      throw new UnauthenticatedError('Authentication required.');
    }
    const auth = getAuthContext(res);
    const organizationId = typeof req.params.id === 'string' ? req.params.id : undefined;
    if (!organizationId) {
      throw new NotFoundError('Organization not found.');
    }

    const membership = await options.getPrisma().organizationMember.findUnique({
      where: {
        organizationId_userId: { organizationId, userId: auth.user.id },
      },
      include: { organization: true },
    });

    if (!membership) {
      throw new NotFoundError('Organization not found.');
    }

    res.locals.organization = {
      organization: membership.organization,
      membership,
      role: membership.role,
      capabilities: getOrganizationCapabilities(membership.role),
    } satisfies OrganizationContext;
    next();
  });
}

export function requireOrgCapability(capability: OrgCapability): RequestHandler {
  return (_req, res, next) => {
    const context = getOrganizationContext(res);
    if (!hasOrgCapability(context.role, capability)) {
      next(new ForbiddenError('Your organization role does not allow this action.'));
      return;
    }
    next();
  };
}
