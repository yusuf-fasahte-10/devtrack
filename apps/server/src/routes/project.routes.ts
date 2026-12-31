import { Router, type Request, type Response } from 'express';
import {
  addProjectMembersSchema,
  createProjectSchema,
  projectIdParamsSchema,
  projectListQuerySchema,
  projectMemberParamsSchema,
  updateProjectSchema,
  type AddProjectMembersInput,
  type CreateProjectInput,
  type ProjectListQuery,
  type UpdateProjectInput,
} from '@devtrack/shared/projects';
import type { AppConfig } from '../config/env.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { asyncHandler } from '../middleware/async-handler.js';
import { getAuthContext, requireAuth } from '../middleware/auth.js';
import { getProjectContext, requireProjectAccess } from '../middleware/project.js';
import { validate } from '../middleware/validate.js';
import type { ProjectService } from '../services/project.service.js';

export interface ProjectRouterDependencies {
  getService: () => ProjectService;
  getPrisma: () => PrismaClient;
  config: AppConfig;
}

interface ProjectMemberParams {
  id: string;
  userId: string;
}

export function createProjectRouter({
  getService,
  getPrisma,
  config,
}: ProjectRouterDependencies): Router {
  const router = Router();
  const auth = requireAuth({ getPrisma, config });
  const projectRead = requireProjectAccess({ getPrisma });

  router.get(
    '/',
    auth,
    validate({ query: projectListQuerySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getAuthContext(res);
      const result = await getService().listProjects(
        context.user.id,
        req.query as unknown as ProjectListQuery,
      );
      res.status(200).json({ data: result.items, meta: result.meta });
    }),
  );

  router.post(
    '/',
    auth,
    validate({ body: createProjectSchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getAuthContext(res);
      const detail = await getService().createProject(
        context.user.id,
        req.body as CreateProjectInput,
      );
      res.status(201).json({ data: detail });
    }),
  );

  router.get(
    '/:id',
    auth,
    validate({ params: projectIdParamsSchema }),
    projectRead,
    asyncHandler(async (_req: Request, res: Response) => {
      const context = getProjectContext(res);
      const detail = await getService().getProjectDetail(
        context.project.id,
        context.organizationRole,
        context.projectMember !== null,
      );
      res.status(200).json({ data: detail });
    }),
  );

  router.patch(
    '/:id',
    auth,
    validate({ params: projectIdParamsSchema, body: updateProjectSchema }),
    projectRead,
    asyncHandler(async (req: Request, res: Response) => {
      const context = getProjectContext(res);
      const detail = await getService().updateProject(context, req.body as UpdateProjectInput);
      res.status(200).json({ data: detail });
    }),
  );

  router.delete(
    '/:id',
    auth,
    validate({ params: projectIdParamsSchema }),
    requireProjectAccess({ getPrisma, capability: 'project:archive' }),
    asyncHandler(async (_req: Request, res: Response) => {
      const context = getProjectContext(res);
      await getService().archiveProject(context);
      res.status(204).end();
    }),
  );

  router.get(
    '/:id/members',
    auth,
    validate({ params: projectIdParamsSchema }),
    projectRead,
    asyncHandler(async (_req: Request, res: Response) => {
      const context = getProjectContext(res);
      const members = await getService().listProjectMembers(context.project.id);
      res.status(200).json({ data: members });
    }),
  );

  router.post(
    '/:id/members',
    auth,
    validate({ params: projectIdParamsSchema, body: addProjectMembersSchema }),
    requireProjectAccess({ getPrisma, capability: 'project:manageMembers' }),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getProjectContext(res);
      const authContext = getAuthContext(res);
      const members = await getService().addProjectMembers(
        context,
        authContext.user.id,
        req.body as AddProjectMembersInput,
      );
      res.status(201).json({ data: members });
    }),
  );

  router.delete(
    '/:id/members/:userId',
    auth,
    validate({ params: projectMemberParamsSchema }),
    requireProjectAccess({ getPrisma, capability: 'project:manageMembers' }),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getProjectContext(res);
      const params = req.params as unknown as ProjectMemberParams;
      await getService().removeProjectMember(context, params.userId);
      res.status(204).end();
    }),
  );

  return router;
}
