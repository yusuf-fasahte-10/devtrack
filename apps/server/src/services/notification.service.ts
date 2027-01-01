import type {
  MarkAllNotificationsReadInput,
  NotificationDto,
  NotificationListQuery,
} from '@devtrack/shared/notifications';
import type { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { NotFoundError } from '../lib/errors.js';

export interface NotificationListResult {
  items: NotificationDto[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    unreadCount: number;
  };
}

export interface NotificationService {
  listNotifications(userId: string, query: NotificationListQuery): Promise<NotificationListResult>;
  getUnreadCount(userId: string): Promise<number>;
  markNotificationRead(userId: string, notificationId: string): Promise<NotificationDto>;
  markAllRead(userId: string, input: MarkAllNotificationsReadInput): Promise<number>;
}

export interface NotificationServiceDependencies {
  prisma: PrismaClient;
}

const notificationInclude = {
  actor: { select: { id: true, name: true } },
  project: { select: { id: true, key: true, name: true } },
  issue: {
    select: {
      id: true,
      number: true,
      title: true,
      project: { select: { id: true, key: true, name: true } },
    },
  },
} satisfies Prisma.NotificationInclude;

type NotificationRecord = Prisma.NotificationGetPayload<{ include: typeof notificationInclude }>;

function toNotificationDto(notification: NotificationRecord): NotificationDto {
  const project = notification.project ?? notification.issue?.project ?? null;
  const issue = notification.issue
    ? {
        id: notification.issue.id,
        identifier: `${notification.issue.project.key}-${notification.issue.number}`,
        title: notification.issue.title,
      }
    : null;

  return {
    id: notification.id,
    type: notification.type,
    title: notification.title,
    body: notification.body,
    readAt: notification.readAt ? notification.readAt.toISOString() : null,
    isSeeded: notification.isSeeded,
    createdAt: notification.createdAt.toISOString(),
    organizationId: notification.organizationId,
    actor: notification.actor ? { id: notification.actor.id, name: notification.actor.name } : null,
    issue,
    project: project ? { id: project.id, key: project.key, name: project.name } : null,
  };
}

export function createNotificationService({
  prisma,
}: NotificationServiceDependencies): NotificationService {
  return {
    async listNotifications(userId, query) {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 20;
      const where: Prisma.NotificationWhereInput = {
        userId,
        ...(query.unreadOnly ? { readAt: null } : {}),
        ...(query.organizationId ? { organizationId: query.organizationId } : {}),
      };

      const [notifications, total, unreadCount] = await prisma.$transaction([
        prisma.notification.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: notificationInclude,
        }),
        prisma.notification.count({ where }),
        prisma.notification.count({ where: { userId, readAt: null } }),
      ]);

      return {
        items: notifications.map(toNotificationDto),
        meta: {
          page,
          pageSize,
          total,
          totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
          unreadCount,
        },
      };
    },

    async getUnreadCount(userId) {
      return prisma.notification.count({ where: { userId, readAt: null } });
    },

    async markNotificationRead(userId, notificationId) {
      await prisma.notification.updateMany({
        where: { id: notificationId, userId, readAt: null },
        data: { readAt: new Date() },
      });
      const notification = await prisma.notification.findFirst({
        where: { id: notificationId, userId },
        include: notificationInclude,
      });
      if (!notification) {
        throw new NotFoundError('Notification not found.');
      }
      return toNotificationDto(notification);
    },

    async markAllRead(userId, input) {
      const result = await prisma.notification.updateMany({
        where: {
          userId,
          readAt: null,
          ...(input.organizationId ? { organizationId: input.organizationId } : {}),
        },
        data: { readAt: new Date() },
      });
      return result.count;
    },
  };
}
