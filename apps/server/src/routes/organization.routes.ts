import { Router, type Request, type Response } from 'express';
import {
  addOrganizationMemberSchema,
  createOrganizationSchema,
  organizationIdParamsSchema,
  organizationMemberParamsSchema,
  updateOrganizationMemberSchema,
  updateOrganizationSchema,
  type AddOrganizationMemberInput,
  type CreateOrganizationInput,
  type UpdateOrganizationInput,
  type UpdateOrganizationMemberInput,
} from '@devtrack/shared/organizations';
import type { AppConfig } from '../config/env.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { asyncHandler } from '../middleware/async-handler.js';
import { getAuthContext, requireAuth } from '../middleware/auth.js';
import {
  getOrganizationContext,
  requireOrgCapability,
  requireOrgMember,
} from '../middleware/organization.js';
import { validate } from '../middleware/validate.js';
import type { OrganizationService } from '../services/organization.service.js';

export interface OrganizationRouterDependencies {
  getService: () => OrganizationService;
  getPrisma: () => PrismaClient;
  config: AppConfig;
}

interface OrganizationMemberParams {
  id: string;
  userId: string;
}

export function createOrganizationRouter({
  getService,
  getPrisma,
  config,
}: OrganizationRouterDependencies): Router {
  const router = Router();
  const auth = requireAuth({ getPrisma, config });
  const orgMember = requireOrgMember({ getPrisma });

  router.get(
    '/',
    auth,
    asyncHandler(async (_req: Request, res: Response) => {
      const context = getAuthContext(res);
      const memberships = await getService().listForUser(context.user.id);
      res.status(200).json({ data: memberships });
    }),
  );

  router.post(
    '/',
    auth,
    validate({ body: createOrganizationSchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getAuthContext(res);
      const detail = await getService().createForUser(
        context.user.id,
        req.body as CreateOrganizationInput,
      );
      res.status(201).json({ data: detail });
    }),
  );

  router.get(
    '/:id',
    auth,
    validate({ params: organizationIdParamsSchema }),
    orgMember,
    asyncHandler(async (_req: Request, res: Response) => {
      const context = getOrganizationContext(res);
      const detail = await getService().getDetail(context.organization.id, context.role);
      res.status(200).json({ data: detail });
    }),
  );

  router.patch(
    '/:id',
    auth,
    validate({ params: organizationIdParamsSchema, body: updateOrganizationSchema }),
    orgMember,
    requireOrgCapability('org:update'),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getOrganizationContext(res);
      const detail = await getService().updateOrganization(
        context.organization.id,
        context.role,
        req.body as UpdateOrganizationInput,
      );
      res.status(200).json({ data: detail });
    }),
  );

  router.get(
    '/:id/members',
    auth,
    validate({ params: organizationIdParamsSchema }),
    orgMember,
    requireOrgCapability('org:view'),
    asyncHandler(async (_req: Request, res: Response) => {
      const context = getOrganizationContext(res);
      const result = await getService().listMembers(context.organization.id);
      res.status(200).json({ data: result.members, meta: { total: result.total } });
    }),
  );

  router.post(
    '/:id/members',
    auth,
    validate({ params: organizationIdParamsSchema, body: addOrganizationMemberSchema }),
    orgMember,
    requireOrgCapability('org:manageMembers'),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getOrganizationContext(res);
      const member = await getService().addMember(
        context.organization.id,
        context.role,
        req.body as AddOrganizationMemberInput,
      );
      res.status(201).json({ data: member });
    }),
  );

  router.patch(
    '/:id/members/:userId',
    auth,
    validate({ params: organizationMemberParamsSchema, body: updateOrganizationMemberSchema }),
    orgMember,
    requireOrgCapability('org:manageMembers'),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getOrganizationContext(res);
      const params = req.params as unknown as OrganizationMemberParams;
      const member = await getService().updateMemberRole(
        context.organization.id,
        context.role,
        params.userId,
        req.body as UpdateOrganizationMemberInput,
      );
      res.status(200).json({ data: member });
    }),
  );

  router.delete(
    '/:id/members/:userId',
    auth,
    validate({ params: organizationMemberParamsSchema }),
    orgMember,
    requireOrgCapability('org:manageMembers'),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getOrganizationContext(res);
      const params = req.params as unknown as OrganizationMemberParams;
      await getService().removeMember(context.organization.id, context.role, params.userId);
      res.status(204).end();
    }),
  );

  return router;
}
