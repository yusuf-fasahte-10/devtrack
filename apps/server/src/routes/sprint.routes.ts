import { Router, type Request, type Response } from 'express';
import {
  createSprintSchema,
  sprintIdParamsSchema,
  sprintListQuerySchema,
  updateSprintSchema,
  type CreateSprintInput,
  type SprintListQuery,
  type UpdateSprintInput,
} from '@devtrack/shared/sprints';
import { projectIdParamsSchema } from '@devtrack/shared/projects';
import type { AppConfig } from '../config/env.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { asyncHandler } from '../middleware/async-handler.js';
import { getAuthContext, requireAuth } from '../middleware/auth.js';
import { getProjectContext, requireProjectAccess } from '../middleware/project.js';
import { getSprintContext, requireSprintAccess } from '../middleware/sprint.js';
import { validate } from '../middleware/validate.js';
import type { SprintService } from '../services/sprint.service.js';

export interface SprintRouterDependencies {
  getService: () => SprintService;
  getPrisma: () => PrismaClient;
  config: AppConfig;
}

export function createSprintRouter({
  getService,
  getPrisma,
  config,
}: SprintRouterDependencies): Router {
  const router = Router();
  const auth = requireAuth({ getPrisma, config });
  const sprintRead = requireSprintAccess({ getPrisma });
  const sprintManage = requireSprintAccess({ getPrisma, capability: 'project:manageSprints' });

  router.get(
    '/projects/:id/sprints',
    auth,
    validate({ params: projectIdParamsSchema, query: sprintListQuerySchema }),
    requireProjectAccess({ getPrisma }),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getProjectContext(res);
      const result = await getService().listSprints(
        context,
        req.query as unknown as SprintListQuery,
      );
      res.status(200).json({ data: result.items, meta: result.meta });
    }),
  );

  router.post(
    '/sprints',
    auth,
    validate({ body: createSprintSchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getAuthContext(res);
      const detail = await getService().createSprint(
        context.user.id,
        req.body as CreateSprintInput,
      );
      res.status(201).json({ data: detail });
    }),
  );

  router.get(
    '/sprints/:id',
    auth,
    validate({ params: sprintIdParamsSchema }),
    sprintRead,
    asyncHandler(async (_req: Request, res: Response) => {
      const context = getSprintContext(res);
      const detail = await getService().getSprintDetail(context);
      res.status(200).json({ data: detail });
    }),
  );

  router.patch(
    '/sprints/:id',
    auth,
    validate({ params: sprintIdParamsSchema, body: updateSprintSchema }),
    sprintManage,
    asyncHandler(async (req: Request, res: Response) => {
      const context = getSprintContext(res);
      const detail = await getService().updateSprint(context, req.body as UpdateSprintInput);
      res.status(200).json({ data: detail });
    }),
  );

  router.post(
    '/sprints/:id/start',
    auth,
    validate({ params: sprintIdParamsSchema }),
    sprintManage,
    asyncHandler(async (req: Request, res: Response) => {
      const context = getSprintContext(res);
      const authContext = getAuthContext(res);
      const detail = await getService().startSprint(context, authContext.user.id);
      res.status(200).json({ data: detail });
    }),
  );

  router.post(
    '/sprints/:id/complete',
    auth,
    validate({ params: sprintIdParamsSchema }),
    sprintManage,
    asyncHandler(async (req: Request, res: Response) => {
      const context = getSprintContext(res);
      const authContext = getAuthContext(res);
      const detail = await getService().completeSprint(context, authContext.user.id);
      res.status(200).json({ data: detail });
    }),
  );

  return router;
}
