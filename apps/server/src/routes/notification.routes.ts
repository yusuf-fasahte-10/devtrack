import { Router, type Request, type Response } from 'express';
import {
  markAllNotificationsReadSchema,
  notificationIdParamsSchema,
  notificationListQuerySchema,
  type MarkAllNotificationsReadInput,
  type NotificationListQuery,
} from '@devtrack/shared/notifications';
import type { AppConfig } from '../config/env.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { asyncHandler } from '../middleware/async-handler.js';
import { getAuthContext, requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import type { NotificationService } from '../services/notification.service.js';

export interface NotificationRouterDependencies {
  getService: () => NotificationService;
  getPrisma: () => PrismaClient;
  config: AppConfig;
}

export function createNotificationRouter({
  getService,
  getPrisma,
  config,
}: NotificationRouterDependencies): Router {
  const router = Router();
  const auth = requireAuth({ getPrisma, config });

  router.get(
    '/',
    auth,
    validate({ query: notificationListQuerySchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getAuthContext(res);
      const result = await getService().listNotifications(
        context.user.id,
        req.query as unknown as NotificationListQuery,
      );
      res.status(200).json({ data: result.items, meta: result.meta });
    }),
  );

  router.get(
    '/unread-count',
    auth,
    asyncHandler(async (_req: Request, res: Response) => {
      const context = getAuthContext(res);
      const unreadCount = await getService().getUnreadCount(context.user.id);
      res.status(200).json({ data: { unreadCount } });
    }),
  );

  router.patch(
    '/:id/read',
    auth,
    validate({ params: notificationIdParamsSchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getAuthContext(res);
      const params = req.params as unknown as { id: string };
      const notification = await getService().markNotificationRead(context.user.id, params.id);
      res.status(200).json({ data: notification });
    }),
  );

  router.post(
    '/read-all',
    auth,
    validate({ body: markAllNotificationsReadSchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getAuthContext(res);
      const updatedCount = await getService().markAllRead(
        context.user.id,
        req.body as MarkAllNotificationsReadInput,
      );
      res.status(200).json({ data: { updatedCount } });
    }),
  );

  return router;
}
