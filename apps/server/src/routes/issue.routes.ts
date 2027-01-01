import { Router, type Request, type Response } from 'express';
import {
  boardQuerySchema,
  createIssueSchema,
  issueIdParamsSchema,
  issueListQuerySchema,
  projectActivityQuerySchema,
  transitionIssueSchema,
  updateIssueSchema,
  type BoardQuery,
  type CreateIssueInput,
  type IssueListQuery,
  type ProjectActivityQuery,
  type TransitionIssueInput,
  type UpdateIssueInput,
} from '@devtrack/shared/issues';
import { projectIdParamsSchema } from '@devtrack/shared/projects';
import type { AppConfig } from '../config/env.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { asyncHandler } from '../middleware/async-handler.js';
import { getAuthContext, requireAuth } from '../middleware/auth.js';
import { getIssueContext, requireIssueAccess } from '../middleware/issue.js';
import { getProjectContext, requireProjectAccess } from '../middleware/project.js';
import { validate } from '../middleware/validate.js';
import type { IssueService } from '../services/issue.service.js';

export interface IssueRouterDependencies {
  getService: () => IssueService;
  getPrisma: () => PrismaClient;
  config: AppConfig;
}

interface IssueParams {
  id: string;
}

export function createIssueRouter({
  getService,
  getPrisma,
  config,
}: IssueRouterDependencies): Router {
  const router = Router();
  const auth = requireAuth({ getPrisma, config });
  const issueRead = requireIssueAccess({ getPrisma });

  router.get(
    '/issues',
    auth,
    validate({ query: issueListQuerySchema }),
    asyncHandler(async (_req: Request, res: Response) => {
      const context = getAuthContext(res);
      const result = await getService().listIssues(
        context.user.id,
        _req.query as unknown as IssueListQuery,
      );
      res.status(200).json({ data: result.items, meta: result.meta });
    }),
  );

  router.post(
    '/issues',
    auth,
    validate({ body: createIssueSchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getAuthContext(res);
      const detail = await getService().createIssue(context.user.id, req.body as CreateIssueInput);
      res.status(201).json({ data: detail });
    }),
  );

  router.get(
    '/issues/:id',
    auth,
    validate({ params: issueIdParamsSchema }),
    issueRead,
    asyncHandler(async (_req: Request, res: Response) => {
      const context = getIssueContext(res);
      const detail = await getService().getIssueDetail(context);
      res.status(200).json({ data: detail });
    }),
  );

  router.patch(
    '/issues/:id',
    auth,
    validate({ params: issueIdParamsSchema, body: updateIssueSchema }),
    requireIssueAccess({ getPrisma, capability: 'project:editIssue' }),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getIssueContext(res);
      const authContext = getAuthContext(res);
      const detail = await getService().updateIssue(
        context,
        authContext.user.id,
        req.body as UpdateIssueInput,
      );
      res.status(200).json({ data: detail });
    }),
  );

  router.post(
    '/issues/:id/transitions',
    auth,
    validate({ params: issueIdParamsSchema, body: transitionIssueSchema }),
    requireIssueAccess({ getPrisma, capability: 'project:transitionIssue' }),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getIssueContext(res);
      const authContext = getAuthContext(res);
      const detail = await getService().transitionIssue(
        context,
        authContext.user.id,
        req.body as TransitionIssueInput,
      );
      res.status(200).json({ data: detail });
    }),
  );

  router.delete(
    '/issues/:id',
    auth,
    validate({ params: issueIdParamsSchema }),
    requireIssueAccess({ getPrisma, capability: 'project:deleteIssue' }),
    asyncHandler(async (_req: Request, res: Response) => {
      const context = getIssueContext(res);
      const authContext = getAuthContext(res);
      await getService().deleteIssue(context, authContext.user.id);
      res.status(204).end();
    }),
  );

  router.get(
    '/issues/:id/activity',
    auth,
    validate({ params: issueIdParamsSchema, query: projectActivityQuerySchema }),
    issueRead,
    asyncHandler(async (req: Request, res: Response) => {
      const context = getIssueContext(res);
      const result = await getService().listIssueActivity(
        context,
        req.query as unknown as ProjectActivityQuery,
      );
      res.status(200).json({ data: result.items, meta: result.meta });
    }),
  );

  router.get(
    '/projects/:id/board',
    auth,
    validate({ params: projectIdParamsSchema, query: boardQuerySchema }),
    requireProjectAccess({ getPrisma }),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getProjectContext(res);
      const board = await getService().getBoard(context, req.query as unknown as BoardQuery);
      res.status(200).json({ data: board });
    }),
  );

  router.get(
    '/projects/:id/activity',
    auth,
    validate({ params: projectIdParamsSchema, query: projectActivityQuerySchema }),
    requireProjectAccess({ getPrisma }),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getProjectContext(res);
      const result = await getService().listProjectActivity(
        context,
        req.query as unknown as ProjectActivityQuery,
      );
      res.status(200).json({ data: result.items, meta: result.meta });
    }),
  );

  return router;
}

export type { IssueParams };
