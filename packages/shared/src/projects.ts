import { z } from 'zod';
import type { ProjectDetailCapabilitiesDto } from './rbac.js';

export const PROJECT_STATUSES = ['PLANNED', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'ARCHIVED'] as const;
export type ProjectStatusValue = (typeof PROJECT_STATUSES)[number];

export const PROJECT_WRITABLE_STATUSES = ['PLANNED', 'ACTIVE', 'ON_HOLD', 'COMPLETED'] as const;
export type ProjectWritableStatusValue = (typeof PROJECT_WRITABLE_STATUSES)[number];

export const PROJECT_SORT_FIELDS = ['name', 'createdAt', 'targetDate', 'updatedAt'] as const;
export type ProjectSortField = (typeof PROJECT_SORT_FIELDS)[number];

export const PROJECT_ORDERS = ['asc', 'desc'] as const;
export type ProjectOrder = (typeof PROJECT_ORDERS)[number];

export const ISSUE_STATUSES = ['BACKLOG', 'TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE'] as const;
export type IssueStatusValue = (typeof ISSUE_STATUSES)[number];

const uuidSchema = z.uuid({ error: 'Must be a valid UUID.' });

export const projectKeySchema = z
  .string()
  .regex(
    /^[A-Z][A-Z0-9]{1,5}$/,
    'Project key must be 2 to 6 uppercase letters or digits and start with a letter.',
  );

export const projectNameSchema = z
  .string()
  .trim()
  .min(1, 'Project name is required.')
  .max(120, 'Project name must be at most 120 characters.');

export const projectDescriptionSchema = z
  .string()
  .trim()
  .max(2000, 'Description must be at most 2000 characters.');

export const projectDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must use YYYY-MM-DD format.')
  .refine((value) => {
    const [year, month, day] = value.split('-').map(Number) as [number, number, number];
    const date = new Date(0);
    date.setUTCHours(0, 0, 0, 0);
    date.setUTCFullYear(year, month - 1, day);
    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    );
  }, 'Date must be a valid calendar date.');

const memberIdsSchema = z
  .array(uuidSchema)
  .min(1, 'Provide at least one member.')
  .max(50, 'Provide at most 50 members.');

function addDateRangeIssue(
  value: { startDate?: string | null; targetDate?: string | null },
  ctx: z.RefinementCtx,
): void {
  if (value.startDate && value.targetDate && value.targetDate < value.startDate) {
    ctx.addIssue({
      code: 'custom',
      path: ['targetDate'],
      message: 'targetDate must be on or after startDate.',
    });
  }
}

export const createProjectSchema = z
  .object({
    organizationId: uuidSchema,
    key: projectKeySchema,
    name: projectNameSchema,
    description: projectDescriptionSchema.optional(),
    status: z.enum(PROJECT_WRITABLE_STATUSES).optional(),
    startDate: projectDateSchema.optional(),
    targetDate: projectDateSchema.optional(),
    memberIds: memberIdsSchema.optional(),
  })
  .strict()
  .superRefine(addDateRangeIssue);

export const updateProjectSchema = z
  .object({
    name: projectNameSchema.optional(),
    description: projectDescriptionSchema.optional(),
    status: z.enum(PROJECT_WRITABLE_STATUSES).optional(),
    startDate: projectDateSchema.nullable().optional(),
    targetDate: projectDateSchema.nullable().optional(),
  })
  .strict()
  .superRefine(addDateRangeIssue);

export const projectListQuerySchema = z
  .object({
    organizationId: uuidSchema,
    status: z.enum(PROJECT_STATUSES).optional(),
    q: z.string().trim().max(100, 'Search query must be at most 100 characters.').optional(),
    includeArchived: z
      .enum(['true', 'false'], { error: 'includeArchived must be true or false.' })
      .transform((value) => value === 'true')
      .optional(),
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
    sort: z.enum(PROJECT_SORT_FIELDS).optional(),
    order: z.enum(PROJECT_ORDERS).optional(),
  })
  .strict();

export const projectIdParamsSchema = z
  .object({
    id: uuidSchema,
  })
  .strict();

export const projectMemberParamsSchema = z
  .object({
    id: uuidSchema,
    userId: uuidSchema,
  })
  .strict();

export const addProjectMembersSchema = z
  .object({
    userIds: z
      .array(uuidSchema)
      .min(1, 'Provide at least one user.')
      .max(50, 'Provide at most 50 users.'),
  })
  .strict();

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type ProjectListQuery = z.infer<typeof projectListQuerySchema>;
export type AddProjectMembersInput = z.infer<typeof addProjectMembersSchema>;

export interface ProjectProgressDto {
  totalIssues: number;
  doneIssues: number;
  percent: number;
}

export interface ProjectActiveSprintDto {
  id: string;
  name: string;
  endDate: string;
}

export interface ProjectSummaryDto {
  id: string;
  key: string;
  name: string;
  description: string;
  status: ProjectStatusValue;
  startDate: string | null;
  targetDate: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  progress: ProjectProgressDto;
  activeSprint: ProjectActiveSprintDto | null;
  memberCount: number;
}

export interface ProjectCreatorDto {
  id: string;
  name: string;
  email: string;
}

export interface ProjectMemberDto {
  userId: string;
  name: string;
  email: string;
  addedAt: string;
}

export type ProjectStatusCounts = Record<IssueStatusValue, number>;

export interface ProjectDetailDto extends ProjectSummaryDto {
  createdBy: ProjectCreatorDto;
  members: ProjectMemberDto[];
  statusCounts: ProjectStatusCounts;
  capabilities: ProjectDetailCapabilitiesDto;
}

export function calculateProjectProgress(
  totalIssues: number,
  doneIssues: number,
): ProjectProgressDto {
  const total = Math.max(0, Math.trunc(totalIssues));
  const done = Math.max(0, Math.min(total, Math.trunc(doneIssues)));
  if (total === 0) {
    return { totalIssues: 0, doneIssues: 0, percent: 0 };
  }
  return {
    totalIssues: total,
    doneIssues: done,
    percent: Math.round((done / total) * 100),
  };
}

export function createEmptyStatusCounts(): ProjectStatusCounts {
  return {
    BACKLOG: 0,
    TODO: 0,
    IN_PROGRESS: 0,
    IN_REVIEW: 0,
    DONE: 0,
  };
}
