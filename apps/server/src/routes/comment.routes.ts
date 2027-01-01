import { Router, type Request, type Response } from 'express';
import {
  commentListQuerySchema,
  createCommentSchema,
  type CommentListQuery,
  type CreateCommentInput,
} from '@devtrack/shared/comments';
import { issueIdParamsSchema } from '@devtrack/shared/issues';
import type { AppConfig } from '../config/env.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { asyncHandler } from '../middleware/async-handler.js';
import { getAuthContext, requireAuth } from '../middleware/auth.js';
import { getIssueContext, requireIssueAccess } from '../middleware/issue.js';
import { validate } from '../middleware/validate.js';
import type { CommentService } from '../services/comment.service.js';

export interface CommentRouterDependencies {
  getService: () => CommentService;
  getPrisma: () => PrismaClient;
  config: AppConfig;
}

export function createCommentRouter({
  getService,
  getPrisma,
  config,
}: CommentRouterDependencies): Router {
  const router = Router();
  const auth = requireAuth({ getPrisma, config });

  router.get(
    '/issues/:id/comments',
    auth,
    validate({ params: issueIdParamsSchema, query: commentListQuerySchema }),
    requireIssueAccess({ getPrisma }),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getIssueContext(res);
      const result = await getService().listComments(
        context,
        req.query as unknown as CommentListQuery,
      );
      res.status(200).json({ data: result.items, meta: result.meta });
    }),
  );

  router.post(
    '/issues/:id/comments',
    auth,
    validate({ params: issueIdParamsSchema, body: createCommentSchema }),
    requireIssueAccess({ getPrisma, capability: 'project:comment' }),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getIssueContext(res);
      const authContext = getAuthContext(res);
      const comment = await getService().createComment(
        context,
        authContext.user.id,
        req.body as CreateCommentInput,
      );
      res.status(201).json({ data: comment });
    }),
  );

  return router;
}
