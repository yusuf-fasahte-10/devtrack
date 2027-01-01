import {
  getSprintAllowedUpdateFields,
  VELOCITY_SPRINT_LIMIT,
  calculateCompletionPercent,
  calculateSprintBurndown,
  calculateSprintPointTotals,
  calculateVelocity,
  formatUtcDate,
  parseUtcDateOnly,
  type CreateSprintInput,
  type SprintDetailDto,
  type SprintListQuery,
  type SprintPointTotals,
  type SprintSummaryDto,
  type SprintVelocitySprintDto,
  type UpdateSprintInput,
} from '@devtrack/shared/sprints';
import { ACTIVITY_TYPES, type IssueSummaryDto } from '@devtrack/shared/issues';
import { getSprintCapabilities, hasProjectCapability } from '@devtrack/shared/rbac';
import type {
  Prisma,
  PrismaClient,
  Project,
  Sprint,
  SprintSnapshot,
  SprintStatus,
} from '../generated/prisma/client.js';
import {
  BusinessRuleError,
  ForbiddenError,
  NotFoundError,
  ProjectArchivedError,
  SprintStateInvalidError,
  ValidationError,
} from '../lib/errors.js';
import { isPrismaUniqueConstraintError } from '../lib/prisma-errors.js';
import {
  calculateSprintIssueTotals,
  EMPTY_SPRINT_POINT_TOTALS,
  upsertSprintSnapshot,
} from './sprint-snapshot.service.js';
import { issueDetailsInclude, toIssueSummaryDto } from './issue.service.js';
import { resolveProjectAccess, type ProjectAccess } from './project-access.service.js';

export interface SprintAccess {
  sprint: Sprint;
  access: ProjectAccess;
}

export interface SprintListResult {
  items: SprintSummaryDto[];
  meta: {
    velocity: ReturnType<typeof calculateVelocity>;
  };
}

export interface SprintService {
  listSprints(access: ProjectAccess, query: SprintListQuery): Promise<SprintListResult>;
  createSprint(actorId: string, input: CreateSprintInput): Promise<SprintDetailDto>;
  getSprintDetail(context: SprintAccess): Promise<SprintDetailDto>;
  updateSprint(context: SprintAccess, input: UpdateSprintInput): Promise<SprintDetailDto>;
  startSprint(context: SprintAccess, actorId: string): Promise<SprintDetailDto>;
  completeSprint(context: SprintAccess, actorId: string): Promise<SprintDetailDto>;
}

export interface SprintServiceDependencies {
  prisma: PrismaClient;
}

type SprintRecord = Sprint;

function isProjectArchived(project: { status: string; archivedAt: Date | null }): boolean {
  return project.status === 'ARCHIVED' || project.archivedAt !== null;
}

function finalSnapshotFor(snapshots: readonly SprintSnapshot[]): SprintSnapshot | undefined {
  if (snapshots.length === 0) {
    return undefined;
  }
  return [...snapshots].sort(
    (a, b) =>
      a.snapshotDate.getTime() - b.snapshotDate.getTime() ||
      a.capturedAt.getTime() - b.capturedAt.getTime(),
  )[snapshots.length - 1];
}

function toSprintSummaryDto(
  sprint: SprintRecord,
  totals: SprintPointTotals,
  finalSnapshot: SprintSnapshot | undefined,
): SprintSummaryDto {
  const completed = sprint.status === 'COMPLETED';
  const scopePoints = completed
    ? (finalSnapshot?.scopePoints ?? sprint.committedPoints ?? 0)
    : totals.scopePoints;
  const donePoints = completed
    ? (sprint.completedPoints ?? finalSnapshot?.completedPoints ?? 0)
    : totals.donePoints;
  const completionPercent = completed
    ? calculateCompletionPercent(donePoints, sprint.committedPoints ?? 0)
    : calculateCompletionPercent(donePoints, scopePoints);

  return {
    id: sprint.id,
    projectId: sprint.projectId,
    name: sprint.name,
    goal: sprint.goal,
    status: sprint.status,
    startDate: formatUtcDate(sprint.startDate),
    endDate: formatUtcDate(sprint.endDate),
    startedAt: sprint.startedAt ? sprint.startedAt.toISOString() : null,
    completedAt: sprint.completedAt ? sprint.completedAt.toISOString() : null,
    committedPoints: sprint.committedPoints,
    completedPoints: sprint.completedPoints,
    issueCount: totals.issueCount,
    doneIssueCount: totals.doneIssueCount,
    scopePoints,
    donePoints,
    completionPercent,
  };
}

async function buildSprintDetail(
  db: Prisma.TransactionClient,
  sprintId: string,
  access: ProjectAccess,
): Promise<SprintDetailDto> {
  const sprint = await db.sprint.findUnique({
    where: { id: sprintId },
    include: {
      createdBy: { select: { id: true, name: true, email: true } },
      snapshots: { orderBy: [{ snapshotDate: 'asc' }] },
    },
  });
  if (!sprint) {
    throw new NotFoundError('Sprint not found.');
  }

  const issues = await db.issue.findMany({
    where: { sprintId: sprint.id, deletedAt: null },
    orderBy: [{ number: 'asc' }, { id: 'asc' }],
    include: issueDetailsInclude,
  });
  const now = new Date();
  const totals = calculateSprintPointTotals(issues);
  const finalSnapshot =
    sprint.status === 'COMPLETED' ? finalSnapshotFor(sprint.snapshots) : undefined;
  const summary = toSprintSummaryDto(sprint, totals, finalSnapshot);
  const burndown = calculateSprintBurndown({
    status: summary.status,
    startDate: sprint.startDate,
    endDate: sprint.endDate,
    completedAt: sprint.completedAt,
    committedPoints: sprint.committedPoints,
    completedPoints: sprint.completedPoints,
    snapshots: sprint.snapshots.map((snapshot) => ({
      snapshotDate: snapshot.snapshotDate,
      scopePoints: snapshot.scopePoints,
      completedPoints: snapshot.completedPoints,
      remainingPoints: snapshot.remainingPoints,
    })),
    current: { scopePoints: totals.scopePoints, completedPoints: totals.donePoints },
    now,
  });
  const issueSummaries: IssueSummaryDto[] = issues.map((issue) => toIssueSummaryDto(issue, now));

  return {
    ...summary,
    createdBy: sprint.createdBy,
    issues: issueSummaries,
    capabilities: getSprintCapabilities(
      access.organizationRole,
      access.projectMember !== null,
      summary.status,
      isProjectArchived(access.project),
    ),
    burndown,
  };
}

async function lockSprintRow(
  tx: Prisma.TransactionClient,
  sprintId: string,
): Promise<SprintRecord> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM "Sprint"
    WHERE "id" = ${sprintId}::uuid
    FOR UPDATE
  `;
  if (!rows[0]) {
    throw new NotFoundError('Sprint not found.');
  }
  const sprint = await tx.sprint.findUnique({ where: { id: sprintId } });
  if (!sprint) {
    throw new NotFoundError('Sprint not found.');
  }
  return sprint;
}

async function resolveProjectForSprint(
  tx: Prisma.TransactionClient,
  sprint: SprintRecord,
  access: ProjectAccess,
): Promise<Project> {
  const project = await tx.project.findUnique({ where: { id: sprint.projectId } });
  if (!project || project.organizationId !== access.project.organizationId) {
    throw new NotFoundError('Sprint not found.');
  }
  return project;
}

export function createSprintService({ prisma }: SprintServiceDependencies): SprintService {
  async function listSprints(
    access: ProjectAccess,
    query: SprintListQuery,
  ): Promise<SprintListResult> {
    const { project } = access;
    const sprints = await prisma.sprint.findMany({
      where: {
        projectId: project.id,
        organizationId: project.organizationId,
        ...(query.status ? { status: query.status as SprintStatus } : {}),
      },
      orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
    });

    const sprintIds = sprints.map((sprint) => sprint.id);
    const completedIds = sprints
      .filter((sprint) => sprint.status === 'COMPLETED')
      .map((sprint) => sprint.id);

    const groups =
      sprintIds.length === 0
        ? []
        : await prisma.issue.groupBy({
            by: ['sprintId', 'status'],
            where: { sprintId: { in: sprintIds }, deletedAt: null },
            _count: { _all: true },
            _sum: { estimate: true },
          });

    const totalsBySprint = new Map<string, SprintPointTotals>();
    for (const group of groups) {
      if (!group.sprintId) {
        continue;
      }
      const current = totalsBySprint.get(group.sprintId) ?? { ...EMPTY_SPRINT_POINT_TOTALS };
      const count = group._count._all;
      const points = group._sum.estimate ?? 0;
      current.issueCount += count;
      current.scopePoints += points;
      if (group.status === 'DONE') {
        current.doneIssueCount += count;
        current.donePoints += points;
      }
      totalsBySprint.set(group.sprintId, current);
    }

    const snapshots =
      completedIds.length === 0
        ? []
        : await prisma.sprintSnapshot.findMany({
            where: { sprintId: { in: completedIds } },
            orderBy: [{ snapshotDate: 'asc' }],
          });
    const finalSnapshots = new Map<string, SprintSnapshot>();
    for (const snapshot of snapshots) {
      const existing = finalSnapshots.get(snapshot.sprintId);
      if (!existing || snapshot.snapshotDate >= existing.snapshotDate) {
        finalSnapshots.set(snapshot.sprintId, snapshot);
      }
    }

    const completedSprints = await prisma.sprint.findMany({
      where: {
        projectId: project.id,
        organizationId: project.organizationId,
        status: 'COMPLETED',
        completedAt: { not: null },
      },
      orderBy: [{ completedAt: 'desc' }, { id: 'asc' }],
      take: VELOCITY_SPRINT_LIMIT,
      select: { id: true, name: true, completedAt: true, completedPoints: true },
    });
    const velocitySprints: SprintVelocitySprintDto[] = completedSprints.map((sprint) => ({
      id: sprint.id,
      name: sprint.name,
      completedAt: sprint.completedAt!.toISOString(),
      completedPoints: sprint.completedPoints ?? 0,
    }));

    return {
      items: sprints.map((sprint) =>
        toSprintSummaryDto(
          sprint,
          totalsBySprint.get(sprint.id) ?? EMPTY_SPRINT_POINT_TOTALS,
          finalSnapshots.get(sprint.id),
        ),
      ),
      meta: { velocity: calculateVelocity(velocitySprints) },
    };
  }

  async function createSprint(actorId: string, input: CreateSprintInput): Promise<SprintDetailDto> {
    const access = await resolveProjectAccess(prisma, actorId, input.projectId);
    if (!access) {
      throw new NotFoundError('Project not found.');
    }
    if (
      !hasProjectCapability(
        access.organizationRole,
        access.projectMember !== null,
        'project:manageSprints',
      )
    ) {
      throw new ForbiddenError('Your role does not allow creating sprints in this project.');
    }
    if (isProjectArchived(access.project)) {
      throw new ProjectArchivedError();
    }

    return prisma.$transaction(async (tx) => {
      const project = await tx.project.findUnique({ where: { id: access.project.id } });
      if (!project) {
        throw new NotFoundError('Project not found.');
      }
      if (isProjectArchived(project)) {
        throw new ProjectArchivedError();
      }
      const created = await tx.sprint.create({
        data: {
          organizationId: project.organizationId,
          projectId: project.id,
          name: input.name,
          goal: input.goal ?? '',
          startDate: parseUtcDateOnly(input.startDate),
          endDate: parseUtcDateOnly(input.endDate),
          status: 'PLANNED',
          createdById: actorId,
        },
      });
      return buildSprintDetail(tx, created.id, { ...access, project });
    });
  }

  async function getSprintDetail(context: SprintAccess): Promise<SprintDetailDto> {
    // Refresh the project so capability flags reflect the current archived state.
    const project = await prisma.project.findUnique({
      where: { id: context.sprint.projectId },
    });
    if (!project) {
      throw new NotFoundError('Sprint not found.');
    }
    return buildSprintDetail(prisma, context.sprint.id, {
      ...context.access,
      project,
    });
  }

  async function updateSprint(
    context: SprintAccess,
    input: UpdateSprintInput,
  ): Promise<SprintDetailDto> {
    return prisma.$transaction(async (tx) => {
      const current = await lockSprintRow(tx, context.sprint.id);
      const project = await resolveProjectForSprint(tx, current, context.access);
      if (isProjectArchived(project)) {
        throw new ProjectArchivedError();
      }
      if (current.status === 'COMPLETED') {
        throw new SprintStateInvalidError('Completed sprints are immutable.');
      }

      const allowedFields = getSprintAllowedUpdateFields(current.status);
      for (const key of Object.keys(input) as Array<keyof UpdateSprintInput>) {
        if (!allowedFields.includes(key)) {
          throw new ValidationError(
            `Field ${key} cannot be updated when the sprint is ${current.status}.`,
            {
              fieldErrors: {
                [key]: [`${key} cannot be updated when the sprint is ${current.status}.`],
              },
            },
          );
        }
      }

      const nextStartDate =
        input.startDate !== undefined ? parseUtcDateOnly(input.startDate) : current.startDate;
      const nextEndDate =
        input.endDate !== undefined ? parseUtcDateOnly(input.endDate) : current.endDate;
      if (formatUtcDate(nextEndDate) < formatUtcDate(nextStartDate)) {
        throw new ValidationError('endDate must be on or after startDate.', {
          fieldErrors: { endDate: ['endDate must be on or after startDate.'] },
        });
      }
      if (current.status === 'ACTIVE') {
        const today = formatUtcDate(new Date());
        if (formatUtcDate(nextEndDate) < today) {
          throw new ValidationError('endDate must be on or after today.', {
            fieldErrors: { endDate: ['endDate must be on or after today.'] },
          });
        }
      }

      const data: Prisma.SprintUpdateInput = {};
      if (input.name !== undefined) {
        data.name = input.name;
      }
      if (input.goal !== undefined) {
        data.goal = input.goal;
      }
      if (input.startDate !== undefined) {
        data.startDate = nextStartDate;
      }
      if (input.endDate !== undefined) {
        data.endDate = nextEndDate;
      }
      if (Object.keys(data).length === 0) {
        return buildSprintDetail(tx, current.id, { ...context.access, project });
      }
      await tx.sprint.update({ where: { id: current.id }, data });
      return buildSprintDetail(tx, current.id, { ...context.access, project });
    });
  }

  async function startSprint(context: SprintAccess, actorId: string): Promise<SprintDetailDto> {
    try {
      return await prisma.$transaction(
        async (tx) => {
          const current = await lockSprintRow(tx, context.sprint.id);
          const project = await resolveProjectForSprint(tx, current, context.access);
          if (isProjectArchived(project)) {
            throw new ProjectArchivedError();
          }
          if (current.status !== 'PLANNED') {
            throw new SprintStateInvalidError('Only planned sprints can be started.');
          }
          const today = formatUtcDate(new Date());
          if (formatUtcDate(current.startDate) > today) {
            throw new BusinessRuleError('A sprint cannot start before its start date.');
          }
          const otherActive = await tx.sprint.findFirst({
            where: {
              projectId: current.projectId,
              status: 'ACTIVE',
              id: { not: current.id },
            },
            select: { id: true },
          });
          if (otherActive) {
            throw new SprintStateInvalidError(
              'A project can only have one active sprint at a time.',
            );
          }

          const now = new Date();
          const totals = await calculateSprintIssueTotals(tx, current.id);
          await tx.sprint.update({
            where: { id: current.id },
            data: {
              status: 'ACTIVE',
              startedAt: now,
              committedPoints: totals.scopePoints,
            },
          });
          await upsertSprintSnapshot(tx, current.id, totals, now);
          await tx.activity.create({
            data: {
              organizationId: project.organizationId,
              projectId: project.id,
              issueId: null,
              actorId,
              type: ACTIVITY_TYPES.SPRINT_STARTED,
              metadata: {
                sprintId: current.id,
                name: current.name,
              },
              isSeeded: false,
            },
          });
          return buildSprintDetail(tx, current.id, { ...context.access, project });
        },
        { maxWait: 30_000, timeout: 60_000 },
      );
    } catch (error) {
      if (isPrismaUniqueConstraintError(error)) {
        throw new SprintStateInvalidError('A project can only have one active sprint at a time.');
      }
      throw error;
    }
  }

  async function completeSprint(context: SprintAccess, actorId: string): Promise<SprintDetailDto> {
    return prisma.$transaction(
      async (tx) => {
        const current = await lockSprintRow(tx, context.sprint.id);
        const project = await resolveProjectForSprint(tx, current, context.access);
        if (isProjectArchived(project)) {
          throw new ProjectArchivedError();
        }
        if (current.status !== 'ACTIVE') {
          throw new SprintStateInvalidError('Only active sprints can be completed.');
        }

        const now = new Date();
        const totals = await calculateSprintIssueTotals(tx, current.id);
        // Persist the final snapshot before clearing incomplete issue links.
        await upsertSprintSnapshot(tx, current.id, totals, now);
        await tx.sprint.update({
          where: { id: current.id },
          data: {
            status: 'COMPLETED',
            completedAt: now,
            completedPoints: totals.donePoints,
          },
        });
        await tx.issue.updateMany({
          where: {
            sprintId: current.id,
            status: { not: 'DONE' },
            deletedAt: null,
          },
          data: { sprintId: null },
        });
        await tx.activity.create({
          data: {
            organizationId: project.organizationId,
            projectId: project.id,
            issueId: null,
            actorId,
            type: ACTIVITY_TYPES.SPRINT_COMPLETED,
            metadata: {
              sprintId: current.id,
              name: current.name,
              committedPoints: current.committedPoints,
              completedPoints: totals.donePoints,
            },
            isSeeded: false,
          },
        });
        return buildSprintDetail(tx, current.id, { ...context.access, project });
      },
      { maxWait: 30_000, timeout: 60_000 },
    );
  }

  return {
    listSprints,
    createSprint,
    getSprintDetail,
    updateSprint,
    startSprint,
    completeSprint,
  };
}
