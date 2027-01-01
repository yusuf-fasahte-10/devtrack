import type {
  ActivityItemDto,
  BoardColumnsDto,
  BoardDto,
  BoardIssueCounts,
  BoardQuery,
  CreateIssueInput,
  IssueCardDto,
  IssueDetailDto,
  IssueListQuery,
  IssuePriorityValue,
  IssueProjectRefDto,
  IssueStatusValue,
  IssueSummaryDto,
  IssueTypeValue,
  ProjectActivityQuery,
  SprintStatusValue,
  TransitionIssueInput,
  UpdateIssueInput,
} from '@devtrack/shared/issues';
import {
  ACTIVITY_TYPES,
  BOARD_DONE_LIMIT,
  compareIssuePriority,
  createEmptyBoardColumns,
  createEmptyBoardCounts,
  getIssueAllowedTransitions,
  isAllowedIssueTransition,
  isIssueOverdue,
  NOTIFICATION_TYPES,
} from '@devtrack/shared/issues';
import type { LabelDto } from '@devtrack/shared/labels';
import { getIssueCapabilities, hasProjectCapability } from '@devtrack/shared/rbac';
import type {
  Issue,
  IssueLabel,
  IssueStatus,
  Label,
  Prisma,
  PrismaClient,
  ProjectStatus,
} from '../generated/prisma/client.js';
import {
  BusinessRuleError,
  ForbiddenError,
  InvalidTransitionError,
  NotFoundError,
  ProjectArchivedError,
  ValidationError,
} from '../lib/errors.js';
import {
  resolveAccessibleProjectIds,
  resolveProjectAccess,
  type ProjectAccess,
} from './project-access.service.js';
import { syncActiveSprintSnapshots } from './sprint-snapshot.service.js';

export interface IssueAccess {
  issue: Issue;
  access: ProjectAccess;
}

export interface IssueListResult {
  items: IssueSummaryDto[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface ProjectActivityResult {
  items: ActivityItemDto[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface IssueService {
  listIssues(userId: string, query: IssueListQuery): Promise<IssueListResult>;
  createIssue(actorId: string, input: CreateIssueInput): Promise<IssueDetailDto>;
  getIssueDetail(context: IssueAccess): Promise<IssueDetailDto>;
  updateIssue(
    context: IssueAccess,
    actorId: string,
    input: UpdateIssueInput,
  ): Promise<IssueDetailDto>;
  transitionIssue(
    context: IssueAccess,
    actorId: string,
    input: TransitionIssueInput,
  ): Promise<IssueDetailDto>;
  deleteIssue(context: IssueAccess, actorId: string): Promise<void>;
  getBoard(access: ProjectAccess, query: BoardQuery): Promise<BoardDto>;
  listProjectActivity(
    access: ProjectAccess,
    query: ProjectActivityQuery,
  ): Promise<ProjectActivityResult>;
  listIssueActivity(
    context: IssueAccess,
    query: ProjectActivityQuery,
  ): Promise<ProjectActivityResult>;
}

export interface IssueServiceDependencies {
  prisma: PrismaClient;
}

const issueCardInclude = {
  assignee: { select: { id: true, name: true } },
  labels: { include: { label: true } },
} satisfies Prisma.IssueInclude;

export const issueDetailsInclude = {
  project: {
    select: { id: true, key: true, name: true, status: true },
  },
  reporter: { select: { id: true, name: true } },
  assignee: { select: { id: true, name: true } },
  sprint: { select: { id: true, name: true, status: true } },
  labels: { include: { label: true } },
} satisfies Prisma.IssueInclude;

type IssueCardRecord = Prisma.IssueGetPayload<{ include: typeof issueCardInclude }>;
type IssueDetailRecord = Prisma.IssueGetPayload<{ include: typeof issueDetailsInclude }>;

type IssueLabelRecord = IssueLabel & { label: Label };

type ProjectReference = {
  id: string;
  organizationId: string;
  key: string;
  status: ProjectStatus | string;
  archivedAt: Date | null;
};

function formatDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function parseDateOnly(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function isProjectArchived(project: { status: string; archivedAt: Date | null }): boolean {
  return project.status === 'ARCHIVED' || project.archivedAt !== null;
}

function toLabelDto(label: Label): LabelDto {
  return {
    id: label.id,
    name: label.name,
    color: label.color,
    createdAt: label.createdAt.toISOString(),
    updatedAt: label.updatedAt.toISOString(),
  };
}

function toLabelDtos(labels: IssueLabelRecord[]): LabelDto[] {
  return labels
    .map((issueLabel) => toLabelDto(issueLabel.label))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

function toIssueCardDto(
  issue: IssueCardRecord,
  projectKey: string,
  now: Date = new Date(),
): IssueCardDto {
  const status = issue.status as IssueStatusValue;
  const dueDate = issue.dueDate ? formatDateOnly(issue.dueDate) : null;
  return {
    id: issue.id,
    identifier: `${projectKey}-${issue.number}`,
    projectKey,
    number: issue.number,
    title: issue.title,
    type: issue.type as IssueTypeValue,
    status,
    priority: issue.priority as IssuePriorityValue,
    assignee: issue.assignee ? { id: issue.assignee.id, name: issue.assignee.name } : null,
    labels: toLabelDtos(issue.labels),
    dueDate,
    estimate: issue.estimate,
    isOverdue: isIssueOverdue(dueDate, status, now),
  };
}

export function toIssueSummaryDto(
  issue: IssueDetailRecord,
  now: Date = new Date(),
): IssueSummaryDto {
  const projectKey = issue.project.key;
  const dueDate = issue.dueDate ? formatDateOnly(issue.dueDate) : null;
  const status = issue.status as IssueStatusValue;
  return {
    id: issue.id,
    identifier: `${projectKey}-${issue.number}`,
    projectKey,
    number: issue.number,
    title: issue.title,
    type: issue.type as IssueTypeValue,
    status,
    priority: issue.priority as IssuePriorityValue,
    assignee: issue.assignee ? { id: issue.assignee.id, name: issue.assignee.name } : null,
    labels: toLabelDtos(issue.labels),
    dueDate,
    estimate: issue.estimate,
    isOverdue: isIssueOverdue(dueDate, status, now),
    createdAt: issue.createdAt.toISOString(),
    updatedAt: issue.updatedAt.toISOString(),
    completedAt: issue.completedAt ? issue.completedAt.toISOString() : null,
    reporter: { id: issue.reporter.id, name: issue.reporter.name },
    sprint: issue.sprint
      ? {
          id: issue.sprint.id,
          name: issue.sprint.name,
          status: issue.sprint.status as SprintStatusValue,
        }
      : null,
  };
}

function toIssueDetailDto(
  issue: IssueDetailRecord,
  access: ProjectAccess,
  now: Date = new Date(),
): IssueDetailDto {
  const project: IssueProjectRefDto = {
    id: issue.project.id,
    key: issue.project.key,
    name: issue.project.name,
    status: issue.project.status as ProjectStatus,
  };
  const isExplicitMember = access.projectMember !== null;
  return {
    ...toIssueSummaryDto(issue, now),
    description: issue.description,
    project,
    deletedAt: null,
    capabilities: getIssueCapabilities(
      access.organizationRole,
      isExplicitMember,
      isProjectArchived(access.project),
    ),
    allowedTransitions: getIssueAllowedTransitions(issue.status as IssueStatusValue),
  };
}

function toActivityItemDto(
  activity: {
    id: string;
    type: string;
    metadata: Prisma.JsonValue;
    isSeeded: boolean;
    createdAt: Date;
    actor: { id: string; name: string } | null;
    issue: { id: string; number: number; title: string } | null;
  },
  projectKey: string,
): ActivityItemDto {
  const rawMetadata = activity.metadata;
  const metadata =
    rawMetadata !== null && typeof rawMetadata === 'object' && !Array.isArray(rawMetadata)
      ? (rawMetadata as Record<string, unknown>)
      : {};
  const item: ActivityItemDto = {
    id: activity.id,
    type: activity.type,
    metadata,
    isSeeded: activity.isSeeded,
    createdAt: activity.createdAt.toISOString(),
    actor: activity.actor ? { id: activity.actor.id, name: activity.actor.name } : null,
  };
  if (activity.issue) {
    item.issue = {
      id: activity.issue.id,
      identifier: `${projectKey}-${activity.issue.number}`,
      title: activity.issue.title,
    };
  }
  return item;
}

async function validateAssigneeReference(
  tx: Prisma.TransactionClient,
  project: { id: string; organizationId: string },
  assigneeId: string,
): Promise<void> {
  const [organizationMember, projectMember] = await Promise.all([
    tx.organizationMember.findUnique({
      where: {
        organizationId_userId: {
          organizationId: project.organizationId,
          userId: assigneeId,
        },
      },
      select: { userId: true },
    }),
    tx.projectMember.findUnique({
      where: {
        projectId_userId: { projectId: project.id, userId: assigneeId },
      },
      select: { userId: true },
    }),
  ]);
  if (!organizationMember) {
    throw new NotFoundError('User not found.');
  }
  if (!projectMember) {
    throw new BusinessRuleError('Assignee must be a member of the project.');
  }
}

async function validateSprintReference(
  tx: Prisma.TransactionClient,
  project: { id: string; organizationId: string },
  sprintId: string,
): Promise<void> {
  const sprint = await tx.sprint.findFirst({
    where: {
      id: sprintId,
      projectId: project.id,
      organizationId: project.organizationId,
    },
    select: { id: true },
  });
  if (!sprint) {
    throw new NotFoundError('Sprint not found.');
  }
}

async function validateLabelReferences(
  tx: Prisma.TransactionClient,
  project: { organizationId: string },
  labelIds: string[],
): Promise<void> {
  const uniqueLabelIds = [...new Set(labelIds)];
  if (uniqueLabelIds.length === 0) {
    return;
  }
  const labels = await tx.label.findMany({
    where: {
      id: { in: uniqueLabelIds },
      organizationId: project.organizationId,
    },
    select: { id: true },
  });
  if (labels.length !== uniqueLabelIds.length) {
    throw new NotFoundError('Label not found.');
  }
}

async function createAssignmentNotification(
  tx: Prisma.TransactionClient,
  params: {
    project: { id: string; organizationId: string; key: string };
    issue: { id: string; number: number; title: string };
    assigneeId: string;
    actorId: string;
  },
): Promise<void> {
  const actor = await tx.user.findUnique({
    where: { id: params.actorId },
    select: { name: true },
  });
  const identifier = `${params.project.key}-${params.issue.number}`;
  await tx.notification.create({
    data: {
      organizationId: params.project.organizationId,
      userId: params.assigneeId,
      actorId: params.actorId,
      issueId: params.issue.id,
      projectId: params.project.id,
      type: NOTIFICATION_TYPES.ISSUE_ASSIGNED,
      title: `Assigned to you: ${identifier}`,
      body: `${actor?.name ?? 'Someone'} assigned "${params.issue.title}" to you.`,
      isSeeded: false,
    },
  });
}

function sameStringSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  return a.every((value, index) => value === b[index]);
}

export function createIssueService({ prisma }: IssueServiceDependencies): IssueService {
  return {
    async listIssues(userId: string, query: IssueListQuery): Promise<IssueListResult> {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 20;

      let projectAccess: ProjectAccess | undefined;
      let accessibleProjectIds: string[] | undefined;

      if (query.projectId) {
        projectAccess = await resolveProjectAccess(prisma, userId, query.projectId);
        if (!projectAccess) {
          throw new NotFoundError('Project not found.');
        }
      }

      if (query.organizationId) {
        const organizationMember = await prisma.organizationMember.findUnique({
          where: {
            organizationId_userId: {
              organizationId: query.organizationId,
              userId,
            },
          },
          select: { role: true },
        });
        if (!organizationMember) {
          throw new NotFoundError('Organization not found.');
        }
        if (projectAccess && projectAccess.project.organizationId !== query.organizationId) {
          throw new ValidationError('projectId does not belong to organizationId.', {
            fieldErrors: { projectId: ['projectId does not belong to organizationId.'] },
          });
        }
        if (!projectAccess) {
          accessibleProjectIds = await resolveAccessibleProjectIds(prisma, {
            userId,
            organizationId: query.organizationId,
          });
        }
      }

      if (accessibleProjectIds && accessibleProjectIds.length === 0) {
        return {
          items: [],
          meta: { page, pageSize, total: 0, totalPages: 0 },
        };
      }

      const and: Prisma.IssueWhereInput[] = [];
      if (projectAccess) {
        and.push({ projectId: projectAccess.project.id });
      } else if (accessibleProjectIds) {
        and.push({ projectId: { in: accessibleProjectIds } });
      }
      if (query.organizationId) {
        and.push({ organizationId: query.organizationId });
      }
      if (query.q) {
        const q = query.q;
        const search: Prisma.IssueWhereInput[] = [
          { title: { contains: q, mode: 'insensitive' } },
          { description: { contains: q, mode: 'insensitive' } },
        ];
        const identifierMatch = /^([A-Za-z][A-Za-z0-9]{1,5})-(\d+)$/.exec(q);
        if (identifierMatch) {
          const key = identifierMatch[1]!.toUpperCase();
          const number = Number(identifierMatch[2]);
          if (Number.isSafeInteger(number) && number > 0) {
            search.push({ project: { key }, number });
          }
        }
        and.push({ OR: search });
      }
      if (query.status && query.status.length > 0) {
        and.push({ status: { in: query.status as IssueStatus[] } });
      }
      if (query.priority) {
        and.push({ priority: query.priority });
      }
      if (query.type) {
        and.push({ type: query.type });
      }
      if (query.assigneeId === 'unassigned') {
        and.push({ assigneeId: null });
      } else if (query.assigneeId) {
        and.push({ assigneeId: query.assigneeId });
      }
      if (query.sprintId === 'none') {
        and.push({ sprintId: null });
      } else if (query.sprintId === 'active') {
        and.push({ sprint: { status: 'ACTIVE' } });
      } else if (query.sprintId) {
        and.push({ sprintId: query.sprintId });
      }
      if (query.labelIds) {
        for (const labelId of query.labelIds) {
          and.push({ labels: { some: { labelId } } });
        }
      }

      const where: Prisma.IssueWhereInput = {
        deletedAt: null,
        ...(and.length > 0 ? { AND: and } : {}),
      };

      const sort = query.sort ?? 'createdAt';
      const order = query.order ?? (sort === 'createdAt' || sort === 'updatedAt' ? 'desc' : 'asc');
      let orderBy: Prisma.IssueOrderByWithRelationInput[];
      switch (sort) {
        case 'priority':
          orderBy = [{ priority: order }, { id: 'asc' }];
          break;
        case 'number':
          orderBy = [{ number: order }, { id: 'asc' }];
          break;
        case 'dueDate':
          orderBy = [{ dueDate: { sort: order, nulls: 'last' } }, { id: 'asc' }];
          break;
        case 'updatedAt':
          orderBy = [{ updatedAt: order }, { id: 'asc' }];
          break;
        case 'createdAt':
        default:
          orderBy = [{ createdAt: order }, { id: 'asc' }];
          break;
      }

      const [issues, total] = await prisma.$transaction([
        prisma.issue.findMany({
          where,
          orderBy,
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: issueDetailsInclude,
        }),
        prisma.issue.count({ where }),
      ]);

      const now = new Date();
      return {
        items: issues.map((issue) => toIssueSummaryDto(issue, now)),
        meta: {
          page,
          pageSize,
          total,
          totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
        },
      };
    },

    async createIssue(actorId: string, input: CreateIssueInput): Promise<IssueDetailDto> {
      const access = await resolveProjectAccess(prisma, actorId, input.projectId);
      if (!access) {
        throw new NotFoundError('Project not found.');
      }
      if (
        !hasProjectCapability(
          access.organizationRole,
          access.projectMember !== null,
          'project:createIssue',
        )
      ) {
        throw new ForbiddenError('Your role does not allow creating issues in this project.');
      }
      if (isProjectArchived(access.project)) {
        throw new ProjectArchivedError();
      }

      const labelIds = [...new Set(input.labelIds ?? [])];
      const projectReference: ProjectReference = {
        id: access.project.id,
        organizationId: access.project.organizationId,
        key: access.project.key,
        status: access.project.status,
        archivedAt: access.project.archivedAt,
      };

      const createdIssueId = await prisma.$transaction(
        async (tx) => {
          // Validate reference ownership before taking the project row lock so
          // concurrent creates only queue on the short increment/insert path.
          if (input.assigneeId) {
            await validateAssigneeReference(tx, projectReference, input.assigneeId);
          }
          if (input.sprintId) {
            await validateSprintReference(tx, projectReference, input.sprintId);
          }
          await validateLabelReferences(tx, projectReference, labelIds);

          const rows = await tx.$queryRaw<
            Array<{
              issueCounter: number;
              organizationId: string;
              key: string;
              status: ProjectStatus;
              archivedAt: Date | null;
            }>
          >`
            UPDATE "Project"
            SET "issueCounter" = "issueCounter" + 1
            WHERE "id" = ${input.projectId}::uuid
            RETURNING "issueCounter", "organizationId", "key", "status", "archivedAt"
          `;
          const projectRow = rows[0];
          if (!projectRow) {
            throw new NotFoundError('Project not found.');
          }
          if (isProjectArchived(projectRow)) {
            throw new ProjectArchivedError();
          }
          const currentProjectReference: ProjectReference = {
            id: input.projectId,
            organizationId: projectRow.organizationId,
            key: projectRow.key,
            status: projectRow.status,
            archivedAt: projectRow.archivedAt,
          };

          const issue = await tx.issue.create({
            data: {
              organizationId: currentProjectReference.organizationId,
              projectId: currentProjectReference.id,
              number: projectRow.issueCounter,
              title: input.title,
              description: input.description ?? '',
              type: input.type,
              status: input.status ?? 'BACKLOG',
              priority: input.priority,
              reporterId: actorId,
              assigneeId: input.assigneeId ?? null,
              sprintId: input.sprintId ?? null,
              dueDate: input.dueDate ? parseDateOnly(input.dueDate) : null,
              estimate: input.estimate ?? null,
            },
          });

          if (labelIds.length > 0) {
            await tx.issueLabel.createMany({
              data: labelIds.map((labelId) => ({ issueId: issue.id, labelId })),
              skipDuplicates: true,
            });
          }

          await syncActiveSprintSnapshots(tx, [issue.sprintId]);

          await tx.activity.create({
            data: {
              organizationId: currentProjectReference.organizationId,
              projectId: currentProjectReference.id,
              issueId: issue.id,
              actorId,
              type: ACTIVITY_TYPES.ISSUE_CREATED,
              metadata: {
                identifier: `${currentProjectReference.key}-${issue.number}`,
                title: issue.title,
                status: issue.status,
                priority: issue.priority,
                type: issue.type,
              },
              isSeeded: false,
            },
          });

          if (issue.assigneeId && issue.assigneeId !== actorId) {
            await createAssignmentNotification(tx, {
              project: currentProjectReference,
              issue,
              assigneeId: issue.assigneeId,
              actorId,
            });
          }

          return issue.id;
        },
        { maxWait: 30_000, timeout: 60_000 },
      );

      const created = await prisma.issue.findUniqueOrThrow({
        where: { id: createdIssueId },
        include: issueDetailsInclude,
      });
      return toIssueDetailDto(created, access);
    },

    async getIssueDetail(context: IssueAccess): Promise<IssueDetailDto> {
      const issue = await prisma.issue.findFirst({
        where: { id: context.issue.id, deletedAt: null },
        include: issueDetailsInclude,
      });
      if (!issue) {
        throw new NotFoundError('Issue not found.');
      }
      return toIssueDetailDto(issue, context.access);
    },

    async updateIssue(
      context: IssueAccess,
      actorId: string,
      input: UpdateIssueInput,
    ): Promise<IssueDetailDto> {
      if (isProjectArchived(context.access.project)) {
        throw new ProjectArchivedError();
      }

      const updatedIssueId = await prisma.$transaction(async (tx) => {
        const currentIssue = await tx.issue.findFirst({
          where: { id: context.issue.id, deletedAt: null },
        });
        if (!currentIssue) {
          throw new NotFoundError('Issue not found.');
        }
        const projectRow = await tx.project.findUnique({
          where: { id: currentIssue.projectId },
          select: {
            id: true,
            organizationId: true,
            key: true,
            status: true,
            archivedAt: true,
          },
        });
        if (!projectRow) {
          throw new NotFoundError('Issue not found.');
        }
        if (isProjectArchived(projectRow)) {
          throw new ProjectArchivedError();
        }

        if (input.assigneeId !== undefined && input.assigneeId !== null) {
          await validateAssigneeReference(tx, projectRow, input.assigneeId);
        }
        if (input.sprintId !== undefined && input.sprintId !== null) {
          await validateSprintReference(tx, projectRow, input.sprintId);
        }
        let nextLabelIds: string[] | undefined;
        if (input.labelIds !== undefined) {
          nextLabelIds = [...new Set(input.labelIds)];
          await validateLabelReferences(tx, projectRow, nextLabelIds);
        }

        const changes: Record<string, { from: unknown; to: unknown }> = {};
        const data: Prisma.IssueUncheckedUpdateInput = {};

        if (input.title !== undefined && input.title !== currentIssue.title) {
          changes.title = { from: currentIssue.title, to: input.title };
          data.title = input.title;
        }
        if (input.description !== undefined && input.description !== currentIssue.description) {
          changes.description = { from: currentIssue.description, to: input.description };
          data.description = input.description;
        }
        if (input.type !== undefined && input.type !== currentIssue.type) {
          changes.type = { from: currentIssue.type, to: input.type };
          data.type = input.type;
        }
        if (input.priority !== undefined && input.priority !== currentIssue.priority) {
          changes.priority = { from: currentIssue.priority, to: input.priority };
          data.priority = input.priority;
        }
        if (input.assigneeId !== undefined && input.assigneeId !== currentIssue.assigneeId) {
          changes.assigneeId = { from: currentIssue.assigneeId, to: input.assigneeId };
          data.assigneeId = input.assigneeId;
        }
        if (input.sprintId !== undefined && input.sprintId !== currentIssue.sprintId) {
          changes.sprintId = { from: currentIssue.sprintId, to: input.sprintId };
          data.sprintId = input.sprintId;
        }
        if (input.dueDate !== undefined) {
          const currentDueDate = currentIssue.dueDate ? formatDateOnly(currentIssue.dueDate) : null;
          if (input.dueDate !== currentDueDate) {
            changes.dueDate = { from: currentDueDate, to: input.dueDate };
            data.dueDate = input.dueDate === null ? null : parseDateOnly(input.dueDate);
          }
        }
        if (input.estimate !== undefined && input.estimate !== currentIssue.estimate) {
          changes.estimate = { from: currentIssue.estimate, to: input.estimate };
          data.estimate = input.estimate;
        }

        let labelsChanged = false;
        if (nextLabelIds !== undefined) {
          const currentLabelIds = (
            await tx.issueLabel.findMany({
              where: { issueId: currentIssue.id },
              select: { labelId: true },
            })
          )
            .map((row) => row.labelId)
            .sort();
          const sortedNextLabelIds = [...nextLabelIds].sort();
          if (!sameStringSet(currentLabelIds, sortedNextLabelIds)) {
            changes.labelIds = { from: currentLabelIds, to: sortedNextLabelIds };
            labelsChanged = true;
          }
        }

        if (Object.keys(changes).length === 0) {
          return currentIssue.id;
        }

        data.updatedAt = new Date();
        await tx.issue.update({
          where: { id: currentIssue.id },
          data,
        });

        if (labelsChanged && nextLabelIds) {
          await tx.issueLabel.deleteMany({ where: { issueId: currentIssue.id } });
          if (nextLabelIds.length > 0) {
            await tx.issueLabel.createMany({
              data: nextLabelIds.map((labelId) => ({
                issueId: currentIssue.id,
                labelId,
              })),
              skipDuplicates: true,
            });
          }
        }

        const sprintOrEstimateChanged =
          (input.sprintId !== undefined && input.sprintId !== currentIssue.sprintId) ||
          (input.estimate !== undefined && input.estimate !== currentIssue.estimate);
        if (sprintOrEstimateChanged) {
          const nextSprintId =
            input.sprintId !== undefined ? input.sprintId : currentIssue.sprintId;
          await syncActiveSprintSnapshots(tx, [currentIssue.sprintId, nextSprintId]);
        }

        await tx.activity.create({
          data: {
            organizationId: projectRow.organizationId,
            projectId: projectRow.id,
            issueId: currentIssue.id,
            actorId,
            type: ACTIVITY_TYPES.ISSUE_UPDATED,
            metadata: {
              identifier: `${projectRow.key}-${currentIssue.number}`,
              changes,
            } as unknown as Prisma.InputJsonValue,
            isSeeded: false,
          },
        });

        const nextAssignee =
          input.assigneeId !== undefined ? input.assigneeId : currentIssue.assigneeId;
        if (
          input.assigneeId !== undefined &&
          nextAssignee !== null &&
          nextAssignee !== currentIssue.assigneeId &&
          nextAssignee !== actorId
        ) {
          await createAssignmentNotification(tx, {
            project: projectRow,
            issue: {
              id: currentIssue.id,
              number: currentIssue.number,
              title: input.title ?? currentIssue.title,
            },
            assigneeId: nextAssignee,
            actorId,
          });
        }

        return currentIssue.id;
      });

      const updated = await prisma.issue.findUniqueOrThrow({
        where: { id: updatedIssueId },
        include: issueDetailsInclude,
      });
      return toIssueDetailDto(updated, context.access);
    },

    async transitionIssue(
      context: IssueAccess,
      actorId: string,
      input: TransitionIssueInput,
    ): Promise<IssueDetailDto> {
      if (isProjectArchived(context.access.project)) {
        throw new ProjectArchivedError();
      }

      return prisma.$transaction(
        async (tx) => {
          // Lock the issue row so concurrent transitions serialize and cannot
          // write stale status or duplicate activity from an outdated read.
          const lockedRows = await tx.$queryRaw<
            Array<{
              id: string;
              projectId: string;
              status: IssueStatus;
              number: number;
              sprintId: string | null;
            }>
          >`
            SELECT "id", "projectId", "status", "number", "sprintId"
            FROM "Issue"
            WHERE "id" = ${context.issue.id}::uuid AND "deletedAt" IS NULL
            FOR UPDATE
          `;
          const locked = lockedRows[0];
          if (!locked) {
            throw new NotFoundError('Issue not found.');
          }

          const projectRow = await tx.project.findUnique({
            where: { id: locked.projectId },
          });
          if (!projectRow) {
            throw new NotFoundError('Issue not found.');
          }
          if (isProjectArchived(projectRow)) {
            throw new ProjectArchivedError();
          }

          const freshAccess: ProjectAccess = { ...context.access, project: projectRow };
          const currentStatus = locked.status as IssueStatusValue;
          const toStatus = input.toStatus;

          if (currentStatus === toStatus) {
            const current = await tx.issue.findUniqueOrThrow({
              where: { id: locked.id },
              include: issueDetailsInclude,
            });
            return toIssueDetailDto(current, freshAccess);
          }

          if (!isAllowedIssueTransition(currentStatus, toStatus)) {
            throw new InvalidTransitionError(
              currentStatus,
              toStatus,
              getIssueAllowedTransitions(currentStatus),
            );
          }

          const now = new Date();
          await tx.issue.update({
            where: { id: locked.id },
            data: {
              status: toStatus,
              completedAt: toStatus === 'DONE' ? now : null,
              updatedAt: now,
            },
          });

          await syncActiveSprintSnapshots(tx, [locked.sprintId], now);

          await tx.activity.create({
            data: {
              organizationId: projectRow.organizationId,
              projectId: projectRow.id,
              issueId: locked.id,
              actorId,
              type: ACTIVITY_TYPES.STATUS_CHANGED,
              metadata: { from: currentStatus, to: toStatus },
              isSeeded: false,
            },
          });

          const updated = await tx.issue.findUniqueOrThrow({
            where: { id: locked.id },
            include: issueDetailsInclude,
          });
          return toIssueDetailDto(updated, freshAccess, now);
        },
        { maxWait: 30_000, timeout: 60_000 },
      );
    },

    async deleteIssue(context: IssueAccess, actorId: string): Promise<void> {
      if (isProjectArchived(context.access.project)) {
        throw new ProjectArchivedError();
      }

      await prisma.$transaction(async (tx) => {
        const currentIssue = await tx.issue.findFirst({
          where: { id: context.issue.id, deletedAt: null },
        });
        if (!currentIssue) {
          throw new NotFoundError('Issue not found.');
        }
        const projectRow = await tx.project.findUnique({
          where: { id: currentIssue.projectId },
          select: {
            id: true,
            organizationId: true,
            key: true,
            status: true,
            archivedAt: true,
          },
        });
        if (!projectRow) {
          throw new NotFoundError('Issue not found.');
        }
        if (isProjectArchived(projectRow)) {
          throw new ProjectArchivedError();
        }

        await tx.issue.update({
          where: { id: currentIssue.id },
          data: { deletedAt: new Date() },
        });

        await syncActiveSprintSnapshots(tx, [currentIssue.sprintId]);

        await tx.activity.create({
          data: {
            organizationId: projectRow.organizationId,
            projectId: projectRow.id,
            issueId: currentIssue.id,
            actorId,
            type: ACTIVITY_TYPES.ISSUE_DELETED,
            metadata: {
              identifier: `${projectRow.key}-${currentIssue.number}`,
              title: currentIssue.title,
            },
            isSeeded: false,
          },
        });
      });
    },

    async getBoard(access: ProjectAccess, query: BoardQuery): Promise<BoardDto> {
      const project = access.project;
      const sprintFilter = query.sprint ?? 'all';
      const columns: BoardColumnsDto = createEmptyBoardColumns();
      const counts: BoardIssueCounts = createEmptyBoardCounts();
      const meta = {
        counts,
        doneTruncated: false,
        sprintFilter,
      };

      let sprintIdFilter: string | null | undefined;
      if (query.sprint === 'active') {
        const activeSprint = await prisma.sprint.findFirst({
          where: {
            projectId: project.id,
            organizationId: project.organizationId,
            status: 'ACTIVE',
          },
          select: { id: true },
        });
        if (!activeSprint) {
          return { columns, meta };
        }
        sprintIdFilter = activeSprint.id;
      } else if (query.sprint === 'backlog') {
        sprintIdFilter = null;
      } else if (query.sprint) {
        const sprint = await prisma.sprint.findFirst({
          where: {
            id: query.sprint,
            projectId: project.id,
            organizationId: project.organizationId,
          },
          select: { id: true },
        });
        if (!sprint) {
          throw new ValidationError('Invalid sprint filter.', {
            fieldErrors: { sprint: ['Sprint not found in this project.'] },
          });
        }
        sprintIdFilter = sprint.id;
      }

      const issues = await prisma.issue.findMany({
        where: {
          projectId: project.id,
          deletedAt: null,
          ...(sprintIdFilter !== undefined ? { sprintId: sprintIdFilter } : {}),
        },
        include: issueCardInclude,
      });

      const byStatus: Record<IssueStatusValue, IssueCardRecord[]> = {
        BACKLOG: [],
        TODO: [],
        IN_PROGRESS: [],
        IN_REVIEW: [],
        DONE: [],
      };
      for (const issue of issues) {
        const status = issue.status as IssueStatusValue;
        byStatus[status].push(issue);
        counts[status] += 1;
      }

      const comparePriorityUpdatedId = (a: IssueCardRecord, b: IssueCardRecord): number => {
        const priorityDiff = compareIssuePriority(
          a.priority as IssuePriorityValue,
          b.priority as IssuePriorityValue,
        );
        if (priorityDiff !== 0) {
          return priorityDiff;
        }
        const updatedDiff = b.updatedAt.getTime() - a.updatedAt.getTime();
        if (updatedDiff !== 0) {
          return updatedDiff;
        }
        return a.id.localeCompare(b.id);
      };

      const compareDone = (a: IssueCardRecord, b: IssueCardRecord): number => {
        const aCompleted = a.completedAt ? a.completedAt.getTime() : Number.NEGATIVE_INFINITY;
        const bCompleted = b.completedAt ? b.completedAt.getTime() : Number.NEGATIVE_INFINITY;
        if (aCompleted !== bCompleted) {
          return bCompleted - aCompleted;
        }
        const updatedDiff = b.updatedAt.getTime() - a.updatedAt.getTime();
        if (updatedDiff !== 0) {
          return updatedDiff;
        }
        return a.id.localeCompare(b.id);
      };

      const now = new Date();
      const toCard = (issue: IssueCardRecord) => toIssueCardDto(issue, project.key, now);

      columns.BACKLOG = byStatus.BACKLOG.sort(comparePriorityUpdatedId).map(toCard);
      columns.TODO = byStatus.TODO.sort(comparePriorityUpdatedId).map(toCard);
      columns.IN_PROGRESS = byStatus.IN_PROGRESS.sort(comparePriorityUpdatedId).map(toCard);
      columns.IN_REVIEW = byStatus.IN_REVIEW.sort(comparePriorityUpdatedId).map(toCard);
      const sortedDone = byStatus.DONE.sort(compareDone);
      meta.doneTruncated = sortedDone.length > BOARD_DONE_LIMIT;
      columns.DONE = sortedDone.slice(0, BOARD_DONE_LIMIT).map(toCard);

      return { columns, meta };
    },

    async listProjectActivity(
      access: ProjectAccess,
      query: ProjectActivityQuery,
    ): Promise<ProjectActivityResult> {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 20;
      const where: Prisma.ActivityWhereInput = {
        projectId: access.project.id,
        organizationId: access.project.organizationId,
      };
      const [activities, total] = await prisma.$transaction([
        prisma.activity.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: {
            actor: { select: { id: true, name: true } },
            issue: { select: { id: true, number: true, title: true } },
          },
        }),
        prisma.activity.count({ where }),
      ]);

      return {
        items: activities.map((activity) => toActivityItemDto(activity, access.project.key)),
        meta: {
          page,
          pageSize,
          total,
          totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
        },
      };
    },

    async listIssueActivity(context, query) {
      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 20;
      const where: Prisma.ActivityWhereInput = {
        issueId: context.issue.id,
        organizationId: context.issue.organizationId,
      };
      const [activities, total] = await prisma.$transaction([
        prisma.activity.findMany({
          where,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: {
            actor: { select: { id: true, name: true } },
            issue: { select: { id: true, number: true, title: true } },
          },
        }),
        prisma.activity.count({ where }),
      ]);

      return {
        items: activities.map((activity) =>
          toActivityItemDto(activity, context.access.project.key),
        ),
        meta: {
          page,
          pageSize,
          total,
          totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
        },
      };
    },
  };
}
