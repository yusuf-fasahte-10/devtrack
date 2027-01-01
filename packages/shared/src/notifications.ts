import { z } from 'zod';

const uuidSchema = z.uuid({ error: 'Must be a valid UUID.' });

export const notificationListQuerySchema = z
  .object({
    unreadOnly: z
      .enum(['true', 'false'], { error: 'unreadOnly must be true or false.' })
      .transform((value) => value === 'true')
      .optional(),
    organizationId: uuidSchema.optional(),
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict();

export const notificationIdParamsSchema = z
  .object({
    id: uuidSchema,
  })
  .strict();

export const markAllNotificationsReadSchema = z
  .object({
    organizationId: uuidSchema.optional(),
  })
  .strict();

export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;
export type MarkAllNotificationsReadInput = z.infer<typeof markAllNotificationsReadSchema>;

export interface NotificationActorDto {
  id: string;
  name: string;
}

export interface NotificationIssueRefDto {
  id: string;
  identifier: string;
  title: string;
}

export interface NotificationProjectRefDto {
  id: string;
  key: string;
  name: string;
}

export interface NotificationDto {
  id: string;
  type: string;
  title: string;
  body: string;
  readAt: string | null;
  isSeeded: boolean;
  createdAt: string;
  organizationId: string;
  actor: NotificationActorDto | null;
  issue: NotificationIssueRefDto | null;
  project: NotificationProjectRefDto | null;
}

export interface NotificationUnreadCountDto {
  unreadCount: number;
}

export interface MarkAllNotificationsReadResultDto {
  updatedCount: number;
}
