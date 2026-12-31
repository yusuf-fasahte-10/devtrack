import { Router, type Request, type Response } from 'express';
import {
  createLabelSchema,
  labelIdParamsSchema,
  updateLabelSchema,
  type CreateLabelInput,
  type UpdateLabelInput,
} from '@devtrack/shared/labels';
import { organizationIdParamsSchema } from '@devtrack/shared/organizations';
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
import type { LabelService } from '../services/label.service.js';

export interface LabelRouterDependencies {
  getService: () => LabelService;
  getPrisma: () => PrismaClient;
  config: AppConfig;
}

interface LabelParams {
  id: string;
}

export function createLabelRouter({
  getService,
  getPrisma,
  config,
}: LabelRouterDependencies): Router {
  const router = Router();
  const auth = requireAuth({ getPrisma, config });
  const orgMember = requireOrgMember({ getPrisma });

  router.get(
    '/organizations/:id/labels',
    auth,
    validate({ params: organizationIdParamsSchema }),
    orgMember,
    asyncHandler(async (_req: Request, res: Response) => {
      const context = getOrganizationContext(res);
      const labels = await getService().listByOrganization(context.organization.id);
      res.status(200).json({ data: labels });
    }),
  );

  router.post(
    '/organizations/:id/labels',
    auth,
    validate({ params: organizationIdParamsSchema, body: createLabelSchema }),
    orgMember,
    requireOrgCapability('org:manageLabels'),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getOrganizationContext(res);
      const label = await getService().createLabel(
        context.organization.id,
        req.body as CreateLabelInput,
      );
      res.status(201).json({ data: label });
    }),
  );

  router.patch(
    '/labels/:id',
    auth,
    validate({ params: labelIdParamsSchema, body: updateLabelSchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const authContext = getAuthContext(res);
      const params = req.params as unknown as LabelParams;
      const label = await getService().updateLabel(
        authContext.user.id,
        params.id,
        req.body as UpdateLabelInput,
      );
      res.status(200).json({ data: label });
    }),
  );

  router.delete(
    '/labels/:id',
    auth,
    validate({ params: labelIdParamsSchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const authContext = getAuthContext(res);
      const params = req.params as unknown as LabelParams;
      await getService().deleteLabel(authContext.user.id, params.id);
      res.status(204).end();
    }),
  );

  return router;
}
