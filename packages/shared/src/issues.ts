import { z } from 'zod';
import type { LabelDto } from './labels.js';
import { ISSUE_STATUSES, projectDateSchema, type ProjectStatusValue } from './projects.js';
import type { IssueCapabilitiesDto } from './rbac.js';

export { ISSUE_STATUSES };
export type IssueStatusValue = (typeof ISSUE_STATUSES)[number];

export const ISSUE_INITIAL_STATUSES = ['BACKLOG', 'TODO', 'IN_PROGRESS', 'IN_REVIEW'] as const;
export type IssueInitialStatusValue = (typeof ISSUE_INITIAL_STATUSES)[number];

export const ISSUE_TYPES = ['FEATURE', 'BUG', 'IMPROVEMENT', 'TASK', 'TECH_DEBT'] as const;
export type IssueTypeValue = (typeof ISSUE_TYPES)[number];

export const ISSUE_PRIORITIES = ['URGENT', 'HIGH', 'MEDIUM', 'LOW'] as const;
export type IssuePriorityValue = (typeof ISSUE_PRIORITIES)[number];

export const SPRINT_STATUSES = ['PLANNED', 'ACTIVE', 'COMPLETED'] as const;
export type SprintStatusValue = (typeof SPRINT_STATUSES)[number];

export const ISSUE_SORT_FIELDS = [
  'createdAt',
  'updatedAt',
  'priority',
  'dueDate',
  'number',
] as const;
export type IssueSortField = (typeof ISSUE_SORT_FIELDS)[number];

export const ISSUE_ORDERS = ['asc', 'desc'] as const;
export type IssueOrder = (typeof ISSUE_ORDERS)[number];

export const BOARD_DONE_LIMIT = 50;

/**
 * Semantic priority rank used by the board and tests. The database enum is
 * declared in this same order, so ascending Prisma enum order matches it.
 */
export const ISSUE_PRIORITY_RANK: Record<IssuePriorityValue, number> = {
  URGENT: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
};

export function compareIssuePriority(a: IssuePriorityValue, b: IssuePriorityValue): number {
  return ISSUE_PRIORITY_RANK[a] - ISSUE_PRIORITY_RANK[b];
}

export const ISSUE_TRANSITION_MATRIX: Record<IssueStatusValue, readonly IssueStatusValue[]> = {
  BACKLOG: ['TODO'],
  TODO: ['BACKLOG', 'IN_PROGRESS'],
  IN_PROGRESS: ['TODO', 'IN_REVIEW'],
  IN_REVIEW: ['IN_PROGRESS', 'DONE'],
  DONE: ['IN_PROGRESS'],
};

export function getIssueAllowedTransitions(status: IssueStatusValue): IssueStatusValue[] {
  return [...ISSUE_TRANSITION_MATRIX[status]];
}

export function isAllowedIssueTransition(from: IssueStatusValue, to: IssueStatusValue): boolean {
  return ISSUE_TRANSITION_MATRIX[from].includes(to);
}

export const ACTIVITY_TYPES = {
  ISSUE_CREATED: 'issue_created',
  ISSUE_UPDATED: 'issue_updated',
  STATUS_CHANGED: 'status_changed',
  ISSUE_DELETED: 'issue_deleted',
  COMMENT_ADDED: 'comment_added',
  ISSUE_ADDED_TO_SPRINT: 'issue_added_to_sprint',
  ISSUE_REMOVED_FROM_SPRINT: 'issue_removed_from_sprint',
  SPRINT_STARTED: 'sprint_started',
  SPRINT_COMPLETED: 'sprint_completed',
} as const;
export type ActivityTypeValue = (typeof ACTIVITY_TYPES)[keyof typeof ACTIVITY_TYPES];
export const ACTIVITY_TYPE_VALUES = Object.values(ACTIVITY_TYPES) as ActivityTypeValue[];

export const NOTIFICATION_TYPES = {
  ISSUE_ASSIGNED: 'issue_assigned',
  COMMENT_ADDED: 'comment_added',
  STATUS_CHANGED: 'status_changed',
} as const;
export type NotificationTypeValue = (typeof NOTIFICATION_TYPES)[keyof typeof NOTIFICATION_TYPES];
export const NOTIFICATION_TYPE_VALUES = Object.values(
  NOTIFICATION_TYPES,
) as NotificationTypeValue[];

/**
 * Activity metadata conventions:
 * - `issue_created`: `{ identifier, title, status, priority, type }`
 * - `issue_updated`: `{ identifier, changes: { [field]: { from, to } } }`
 * - `issue_deleted`: `{ identifier, title }`
 * - `status_changed` (Step 8): `{ from, to }` (analytics reads `metadata.to`)
 */
export interface IssueUpdatedFieldChange {
  from: unknown;
  to: unknown;
}

export interface IssueActivityMetadata {
  identifier?: string;
  title?: string;
  status?: IssueStatusValue;
  priority?: IssuePriorityValue;
  type?: IssueTypeValue;
  changes?: Record<string, IssueUpdatedFieldChange>;
  from?: IssueStatusValue;
  to?: IssueStatusValue;
}

export interface IssueUserRefDto {
  id: string;
  name: string;
}

export interface IssueSprintRefDto {
  id: string;
  name: string;
  status: SprintStatusValue;
}

export interface IssueProjectRefDto {
  id: string;
  key: string;
  name: string;
  status: ProjectStatusValue;
}

export interface IssueCardDto {
  id: string;
  identifier: string;
  projectKey: string;
  number: number;
  title: string;
  type: IssueTypeValue;
  status: IssueStatusValue;
  priority: IssuePriorityValue;
  assignee: IssueUserRefDto | null;
  labels: LabelDto[];
  dueDate: string | null;
  estimate: number | null;
  isOverdue: boolean;
}

export interface IssueSummaryDto extends IssueCardDto {
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  reporter: IssueUserRefDto;
  sprint: IssueSprintRefDto | null;
}

export interface IssueDetailDto extends IssueSummaryDto {
  description: string;
  project: IssueProjectRefDto;
  deletedAt: null;
  capabilities: IssueCapabilitiesDto;
  allowedTransitions: IssueStatusValue[];
}

export interface BoardColumnsDto {
  BACKLOG: IssueCardDto[];
  TODO: IssueCardDto[];
  IN_PROGRESS: IssueCardDto[];
  IN_REVIEW: IssueCardDto[];
  DONE: IssueCardDto[];
}

export type BoardIssueCounts = Record<IssueStatusValue, number>;

export interface BoardMetaDto {
  counts: BoardIssueCounts;
  doneTruncated: boolean;
  sprintFilter: string;
}

export interface BoardDto {
  columns: BoardColumnsDto;
  meta: BoardMetaDto;
}

export interface ActivityActorDto {
  id: string;
  name: string;
}

export interface ActivityIssueRefDto {
  id: string;
  identifier: string;
  title: string;
}

export interface ActivityItemDto {
  id: string;
  type: string;
  metadata: Record<string, unknown>;
  isSeeded: boolean;
  createdAt: string;
  actor: ActivityActorDto | null;
  issue?: ActivityIssueRefDto;
}

const uuidSchema = z.uuid({ error: 'Must be a valid UUID.' });

export const issueTitleSchema = z
  .string()
  .trim()
  .min(1, 'Issue title is required.')
  .max(200, 'Issue title must be at most 200 characters.');

export const issueDescriptionSchema = z
  .string()
  .trim()
  .max(20000, 'Description must be at most 20,000 characters.');

export const issueDueDateSchema = projectDateSchema;

export const issueEstimateSchema = z
  .number({ error: 'Estimate must be a number.' })
  .int('Estimate must be a whole number.')
  .min(0, 'Estimate must be between 0 and 100.')
  .max(100, 'Estimate must be between 0 and 100.');

const issueLabelIdsSchema = z
  .array(uuidSchema)
  .max(50, 'Provide at most 50 labels.')
  .transform((labelIds) => [...new Set(labelIds)]);

export const createIssueSchema = z
  .object({
    projectId: uuidSchema,
    title: issueTitleSchema,
    description: issueDescriptionSchema.optional(),
    type: z.enum(ISSUE_TYPES),
    priority: z.enum(ISSUE_PRIORITIES),
    status: z.enum(ISSUE_INITIAL_STATUSES).optional(),
    assigneeId: uuidSchema.nullable().optional(),
    sprintId: uuidSchema.nullable().optional(),
    labelIds: issueLabelIdsSchema.optional(),
    dueDate: issueDueDateSchema.nullable().optional(),
    estimate: issueEstimateSchema.nullable().optional(),
  })
  .strict();

export const updateIssueSchema = z
  .object({
    title: issueTitleSchema.optional(),
    description: issueDescriptionSchema.optional(),
    type: z.enum(ISSUE_TYPES).optional(),
    priority: z.enum(ISSUE_PRIORITIES).optional(),
    assigneeId: uuidSchema.nullable().optional(),
    sprintId: uuidSchema.nullable().optional(),
    labelIds: issueLabelIdsSchema.optional(),
    dueDate: issueDueDateSchema.nullable().optional(),
    estimate: issueEstimateSchema.nullable().optional(),
    status: z
      .never({
        error: 'Issue status cannot be changed with PATCH; use POST /api/issues/:id/transitions.',
      })
      .optional(),
  })
  .strict();

export const transitionIssueSchema = z
  .object({
    toStatus: z.enum(ISSUE_STATUSES),
  })
  .strict();

/**
 * Normalize comma-separated and repeated query parameters into a token list.
 * Non-string values are returned untouched so Zod still rejects them.
 */
export function normalizeMultiValueFilter(value: unknown): string[] | unknown {
  if (value === undefined) {
    return undefined;
  }
  const items = Array.isArray(value) ? value : [value];
  if (!items.every((item) => typeof item === 'string')) {
    return value;
  }
  return items.flatMap((item) => (item as string).split(',')).map((item) => item.trim());
}

function optionalMultiEnumFilter<T extends readonly [string, ...string[]]>(values: T) {
  return z.preprocess(
    normalizeMultiValueFilter,
    z
      .array(z.enum(values))
      .min(1)
      .transform((items) => [...new Set(items)])
      .optional(),
  );
}

function optionalUuidListFilter() {
  return z.preprocess(
    normalizeMultiValueFilter,
    z
      .array(uuidSchema)
      .min(1, 'Provide at least one label.')
      .max(50, 'Provide at most 50 labels.')
      .transform((items) => [...new Set(items)])
      .optional(),
  );
}

export const issueListQuerySchema = z
  .object({
    projectId: uuidSchema.optional(),
    organizationId: uuidSchema.optional(),
    q: z.string().trim().max(100, 'Search query must be at most 100 characters.').optional(),
    status: optionalMultiEnumFilter(ISSUE_STATUSES),
    priority: z.enum(ISSUE_PRIORITIES).optional(),
    type: z.enum(ISSUE_TYPES).optional(),
    assigneeId: z.union([uuidSchema, z.literal('unassigned')]).optional(),
    sprintId: z.union([uuidSchema, z.literal('none'), z.literal('active')]).optional(),
    labelIds: optionalUuidListFilter(),
    sort: z.enum(ISSUE_SORT_FIELDS).optional(),
    order: z.enum(ISSUE_ORDERS).optional(),
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.projectId && !value.organizationId) {
      ctx.addIssue({
        code: 'custom',
        path: ['projectId'],
        message: 'Provide projectId or organizationId.',
      });
    }
  });

export const boardQuerySchema = z
  .object({
    sprint: z.union([z.literal('active'), z.literal('backlog'), uuidSchema]).optional(),
  })
  .strict();

export const projectActivityQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
  })
  .strict();

export const issueIdParamsSchema = z
  .object({
    id: uuidSchema,
  })
  .strict();

export type CreateIssueInput = z.infer<typeof createIssueSchema>;
export type UpdateIssueInput = z.infer<typeof updateIssueSchema>;
export type TransitionIssueInput = z.infer<typeof transitionIssueSchema>;
export type IssueListQuery = z.infer<typeof issueListQuerySchema>;
export type BoardQuery = z.infer<typeof boardQuerySchema>;
export type ProjectActivityQuery = z.infer<typeof projectActivityQuerySchema>;

export function isIssueOverdue(
  dueDate: string | null,
  status: IssueStatusValue,
  now: Date = new Date(),
): boolean {
  if (!dueDate || status === 'DONE') {
    return false;
  }
  return dueDate < now.toISOString().slice(0, 10);
}

export function createEmptyBoardCounts(): BoardIssueCounts {
  return {
    BACKLOG: 0,
    TODO: 0,
    IN_PROGRESS: 0,
    IN_REVIEW: 0,
    DONE: 0,
  };
}

export function createEmptyBoardColumns(): BoardColumnsDto {
  return {
    BACKLOG: [],
    TODO: [],
    IN_PROGRESS: [],
    IN_REVIEW: [],
    DONE: [],
  };
}
