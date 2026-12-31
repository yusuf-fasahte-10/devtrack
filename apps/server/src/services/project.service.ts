import {
  calculateProjectProgress,
  createEmptyStatusCounts,
  type AddProjectMembersInput,
  type CreateProjectInput,
  type ProjectDetailDto,
  type ProjectListQuery,
  type ProjectMemberDto,
  type ProjectStatusCounts,
  type ProjectSummaryDto,
  type UpdateProjectInput,
} from '@devtrack/shared/projects';
import {
  getProjectDetailCapabilities,
  hasOrgCapability,
  hasProjectCapability,
  type OrgRoleValue,
} from '@devtrack/shared/rbac';
import type {
  IssueStatus,
  Prisma,
  PrismaClient,
  Project,
  ProjectMember,
  ProjectStatus,
  Sprint,
  User,
} from '../generated/prisma/client.js';
import {
  BusinessRuleError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ProjectArchivedError,
} from '../lib/errors.js';
import { isPrismaUniqueConstraintError } from '../lib/prisma-errors.js';
import type { ProjectAccess } from './project-access.service.js';

export interface ProjectListResult {
  items: ProjectSummaryDto[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export interface ProjectService {
  listProjects(userId: string, query: ProjectListQuery): Promise<ProjectListResult>;
  createProject(userId: string, input: CreateProjectInput): Promise<ProjectDetailDto>;
  getProjectDetail(
    projectId: string,
    organizationRole: OrgRoleValue,
    isExplicitMember: boolean,
  ): Promise<ProjectDetailDto>;
  updateProject(access: ProjectAccess, input: UpdateProjectInput): Promise<ProjectDetailDto>;
  archiveProject(access: ProjectAccess): Promise<void>;
  listProjectMembers(projectId: string): Promise<ProjectMemberDto[]>;
  addProjectMembers(
    access: ProjectAccess,
    actorId: string,
    input: AddProjectMembersInput,
  ): Promise<ProjectMemberDto[]>;
  removeProjectMember(access: ProjectAccess, targetUserId: string): Promise<void>;
}

export interface ProjectServiceDependencies {
  prisma: PrismaClient;
}

type MemberWithUser = ProjectMember & {
  user: Pick<User, 'id' | 'name' | 'email'>;
};

type ProjectWithSummaryRelations = Project & {
  _count: { members: number };
  sprints: Pick<Sprint, 'id' | 'name' | 'endDate'>[];
};

function formatDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function parseDateOnly(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

function toProjectMemberDto(member: MemberWithUser): ProjectMemberDto {
  return {
    userId: member.user.id,
    name: member.user.name,
    email: member.user.email,
    addedAt: member.createdAt.toISOString(),
  };
}

function toProjectSummaryDto(
  project: ProjectWithSummaryRelations,
  progress: { totalIssues: number; doneIssues: number; percent: number },
): ProjectSummaryDto {
  const activeSprint = project.sprints[0];
  return {
    id: project.id,
    key: project.key,
    name: project.name,
    description: project.description,
    status: project.status as ProjectStatusValue,
    startDate: project.startDate ? formatDateOnly(project.startDate) : null,
    targetDate: project.targetDate ? formatDateOnly(project.targetDate) : null,
    archivedAt: project.archivedAt ? project.archivedAt.toISOString() : null,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
    progress,
    activeSprint: activeSprint
      ? {
          id: activeSprint.id,
          name: activeSprint.name,
          endDate: formatDateOnly(activeSprint.endDate),
        }
      : null,
    memberCount: project._count.members,
  };
}

// Keep the status type name local to avoid importing runtime enum values from
// the generated client at module evaluation time.
type ProjectStatusValue = ProjectStatus;

export function createProjectService({ prisma }: ProjectServiceDependencies): ProjectService {
  async function getProjectDetail(
    projectId: string,
    organizationRole: OrgRoleValue,
    isExplicitMember: boolean,
  ): Promise<ProjectDetailDto> {
    const [project, statusGroups] = await Promise.all([
      prisma.project.findUnique({
        where: { id: projectId },
        include: {
          createdBy: { select: { id: true, name: true, email: true } },
          members: {
            include: { user: { select: { id: true, name: true, email: true } } },
            orderBy: [{ user: { name: 'asc' } }, { userId: 'asc' }],
          },
          sprints: {
            where: { status: 'ACTIVE' },
            take: 1,
            select: { id: true, name: true, endDate: true },
          },
          _count: { select: { members: true } },
        },
      }),
      prisma.issue.groupBy({
        by: ['status'],
        where: { projectId, deletedAt: null },
        _count: { _all: true },
      }),
    ]);

    if (!project) {
      throw new NotFoundError('Project not found.');
    }

    const statusCounts = createEmptyStatusCounts();
    for (const group of statusGroups) {
      statusCounts[group.status as IssueStatus] = group._count._all;
    }
    const doneIssues = statusCounts.DONE;
    const totalIssues = Object.values(statusCounts).reduce((sum, count) => sum + count, 0);

    const summary = toProjectSummaryDto(project, calculateProjectProgress(totalIssues, doneIssues));

    return {
      ...summary,
      createdBy: project.createdBy,
      members: project.members.map(toProjectMemberDto),
      statusCounts,
      capabilities: getProjectDetailCapabilities(
        organizationRole,
        isExplicitMember,
        project.status === 'ARCHIVED' || project.archivedAt !== null,
      ),
    };
  }

  return {
    async listProjects(userId: string, query: ProjectListQuery): Promise<ProjectListResult> {
      const membership = await prisma.organizationMember.findUnique({
        where: {
          organizationId_userId: { organizationId: query.organizationId, userId },
        },
        select: { role: true },
      });
      if (!membership) {
        throw new NotFoundError('Organization not found.');
      }

      const page = query.page ?? 1;
      const pageSize = query.pageSize ?? 20;
      const sort = query.sort ?? 'updatedAt';
      const order = query.order ?? (sort === 'name' ? 'asc' : 'desc');
      const includeArchived = query.includeArchived ?? false;

      const and: Prisma.ProjectWhereInput[] = [];
      if (query.status) {
        and.push({ status: query.status });
      }
      if (!includeArchived) {
        and.push({ archivedAt: null }, { status: { not: 'ARCHIVED' } });
      }
      if (query.q) {
        and.push({
          OR: [
            { name: { contains: query.q, mode: 'insensitive' } },
            { key: { contains: query.q, mode: 'insensitive' } },
          ],
        });
      }
      if (membership.role !== 'OWNER' && membership.role !== 'ADMIN') {
        and.push({ members: { some: { userId } } });
      }

      const where: Prisma.ProjectWhereInput = {
        organizationId: query.organizationId,
        ...(and.length > 0 ? { AND: and } : {}),
      };

      const [projects, total] = await prisma.$transaction([
        prisma.project.findMany({
          where,
          orderBy: [{ [sort]: order }, { id: 'asc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          include: {
            _count: { select: { members: true } },
            sprints: {
              where: { status: 'ACTIVE' },
              take: 1,
              select: { id: true, name: true, endDate: true },
            },
          },
        }),
        prisma.project.count({ where }),
      ]);

      const projectIds = projects.map((project) => project.id);
      const statusGroups =
        projectIds.length === 0
          ? []
          : await prisma.issue.groupBy({
              by: ['projectId', 'status'],
              where: { projectId: { in: projectIds }, deletedAt: null },
              _count: { _all: true },
            });

      const progressByProject = new Map<string, { totalIssues: number; doneIssues: number }>();
      for (const group of statusGroups) {
        const current = progressByProject.get(group.projectId) ?? {
          totalIssues: 0,
          doneIssues: 0,
        };
        current.totalIssues += group._count._all;
        if (group.status === 'DONE') {
          current.doneIssues += group._count._all;
        }
        progressByProject.set(group.projectId, current);
      }

      const items = projects.map((project) => {
        const counts = progressByProject.get(project.id) ?? {
          totalIssues: 0,
          doneIssues: 0,
        };
        return toProjectSummaryDto(
          project,
          calculateProjectProgress(counts.totalIssues, counts.doneIssues),
        );
      });

      return {
        items,
        meta: {
          page,
          pageSize,
          total,
          totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
        },
      };
    },

    async createProject(userId: string, input: CreateProjectInput): Promise<ProjectDetailDto> {
      const membership = await prisma.organizationMember.findUnique({
        where: {
          organizationId_userId: { organizationId: input.organizationId, userId },
        },
        select: { role: true },
      });
      if (!membership) {
        throw new NotFoundError('Organization not found.');
      }
      if (!hasOrgCapability(membership.role, 'org:createProject')) {
        throw new ForbiddenError('Your organization role does not allow creating projects.');
      }

      const requestedMemberIds = [...new Set(input.memberIds ?? [])];
      const allUserIds = [...new Set([userId, ...requestedMemberIds])];

      let project: Project;
      try {
        project = await prisma.$transaction(async (tx) => {
          const organizationMembers = await tx.organizationMember.findMany({
            where: {
              organizationId: input.organizationId,
              userId: { in: allUserIds },
            },
            select: { userId: true },
          });
          if (organizationMembers.length !== allUserIds.length) {
            throw new NotFoundError(
              'One or more selected users are not members of the organization.',
            );
          }

          const created = await tx.project.create({
            data: {
              organizationId: input.organizationId,
              key: input.key,
              name: input.name,
              description: input.description ?? '',
              status: input.status ?? 'PLANNED',
              startDate: input.startDate ? parseDateOnly(input.startDate) : null,
              targetDate: input.targetDate ? parseDateOnly(input.targetDate) : null,
              createdById: userId,
            },
          });

          await tx.projectMember.createMany({
            data: allUserIds.map((memberUserId) => ({
              projectId: created.id,
              userId: memberUserId,
              addedById: userId,
            })),
            skipDuplicates: true,
          });

          return created;
        });
      } catch (error) {
        if (isPrismaUniqueConstraintError(error)) {
          throw new ConflictError('A project with this key already exists in the organization.');
        }
        throw error;
      }

      return getProjectDetail(project.id, membership.role, true);
    },

    getProjectDetail,

    async updateProject(
      access: ProjectAccess,
      input: UpdateProjectInput,
    ): Promise<ProjectDetailDto> {
      const { project, organizationRole, projectMember } = access;
      const isExplicitMember = projectMember !== null;
      const keys = Object.keys(input);
      const isArchived = project.status === 'ARCHIVED' || project.archivedAt !== null;

      if (isArchived) {
        const isSoleStatusRestore =
          keys.length === 1 && keys[0] === 'status' && input.status !== undefined;
        if (!isSoleStatusRestore) {
          throw new ProjectArchivedError();
        }
        if (!hasProjectCapability(organizationRole, isExplicitMember, 'project:restore')) {
          throw new ForbiddenError(
            'Only an organization owner or admin can restore an archived project.',
          );
        }

        const restored = await prisma.project.update({
          where: { id: project.id },
          data: { status: input.status as ProjectStatus, archivedAt: null },
        });
        return getProjectDetail(restored.id, organizationRole, isExplicitMember);
      }

      if (!hasProjectCapability(organizationRole, isExplicitMember, 'project:edit')) {
        throw new ForbiddenError('Your role does not allow editing this project.');
      }

      const nextStartDate =
        input.startDate !== undefined
          ? input.startDate === null
            ? null
            : parseDateOnly(input.startDate)
          : project.startDate;
      const nextTargetDate =
        input.targetDate !== undefined
          ? input.targetDate === null
            ? null
            : parseDateOnly(input.targetDate)
          : project.targetDate;
      if (
        nextStartDate !== null &&
        nextTargetDate !== null &&
        nextTargetDate.getTime() < nextStartDate.getTime()
      ) {
        throw new BusinessRuleError('targetDate must be on or after startDate.');
      }

      const data: Prisma.ProjectUpdateInput = {};
      if (input.name !== undefined) {
        data.name = input.name;
      }
      if (input.description !== undefined) {
        data.description = input.description;
      }
      if (input.status !== undefined) {
        data.status = input.status;
      }
      if (input.startDate !== undefined) {
        data.startDate = nextStartDate;
      }
      if (input.targetDate !== undefined) {
        data.targetDate = nextTargetDate;
      }

      if (Object.keys(data).length === 0) {
        return getProjectDetail(project.id, organizationRole, isExplicitMember);
      }

      const updated = await prisma.project.update({
        where: { id: project.id },
        data,
      });
      return getProjectDetail(updated.id, organizationRole, isExplicitMember);
    },

    async archiveProject(access: ProjectAccess): Promise<void> {
      if (access.project.status === 'ARCHIVED' && access.project.archivedAt !== null) {
        return;
      }
      await prisma.project.update({
        where: { id: access.project.id },
        data: {
          status: 'ARCHIVED',
          archivedAt: access.project.archivedAt ?? new Date(),
        },
      });
    },

    async listProjectMembers(projectId: string): Promise<ProjectMemberDto[]> {
      const members = await prisma.projectMember.findMany({
        where: { projectId },
        include: { user: { select: { id: true, name: true, email: true } } },
        orderBy: [{ user: { name: 'asc' } }, { userId: 'asc' }],
      });
      return members.map(toProjectMemberDto);
    },

    async addProjectMembers(
      access: ProjectAccess,
      actorId: string,
      input: AddProjectMembersInput,
    ): Promise<ProjectMemberDto[]> {
      if (access.project.status === 'ARCHIVED' || access.project.archivedAt !== null) {
        throw new ProjectArchivedError();
      }

      const uniqueUserIds = [...new Set(input.userIds)];
      await prisma.$transaction(async (tx) => {
        const organizationMembers = await tx.organizationMember.findMany({
          where: {
            organizationId: access.project.organizationId,
            userId: { in: uniqueUserIds },
          },
          select: { userId: true },
        });
        if (organizationMembers.length !== uniqueUserIds.length) {
          throw new NotFoundError(
            'One or more selected users are not members of the organization.',
          );
        }

        await tx.projectMember.createMany({
          data: uniqueUserIds.map((userId) => ({
            projectId: access.project.id,
            userId,
            addedById: actorId,
          })),
          skipDuplicates: true,
        });
      });

      const members = await prisma.projectMember.findMany({
        where: { projectId: access.project.id, userId: { in: uniqueUserIds } },
        include: { user: { select: { id: true, name: true, email: true } } },
      });
      const byUserId = new Map(members.map((member) => [member.userId, member]));
      return input.userIds.map((userId) => toProjectMemberDto(byUserId.get(userId)!));
    },

    async removeProjectMember(access: ProjectAccess, targetUserId: string): Promise<void> {
      if (access.project.status === 'ARCHIVED' || access.project.archivedAt !== null) {
        throw new ProjectArchivedError();
      }

      await prisma.$transaction(async (tx) => {
        const membership = await tx.projectMember.findUnique({
          where: {
            projectId_userId: { projectId: access.project.id, userId: targetUserId },
          },
        });
        if (!membership) {
          throw new NotFoundError('Project member not found.');
        }
        if (access.project.createdById === targetUserId) {
          throw new BusinessRuleError('The project creator cannot be removed from the project.');
        }

        await tx.issue.updateMany({
          where: { projectId: access.project.id, assigneeId: targetUserId },
          data: { assigneeId: null },
        });
        await tx.projectMember.delete({ where: { id: membership.id } });
      });
    },
  };
}

// Re-export the counts type so callers can type status-count fixtures without
// reaching into the shared package directly.
export type { ProjectStatusCounts };
