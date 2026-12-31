import {
  getProjectCapabilities,
  getProjectCapabilitiesDto,
  type OrgRoleValue,
  type ProjectCapabilitiesDto,
  type ProjectCapability,
} from '@devtrack/shared/rbac';
import type { PrismaClient, Project, ProjectMember } from '../generated/prisma/client.js';

export interface ProjectAccess {
  project: Project;
  organizationRole: OrgRoleValue;
  projectMember: ProjectMember | null;
  capabilities: readonly ProjectCapability[];
  capabilityFlags: ProjectCapabilitiesDto;
}

/**
 * Resolve a project only when the caller can see it: org Owner/Admin can see
 * every project in their organization; other roles need an explicit
 * ProjectMember row. Returns undefined for missing or out-of-tenant projects so
 * callers map both cases to 404.
 */
export async function resolveProjectAccess(
  prisma: PrismaClient,
  userId: string,
  projectId: string,
): Promise<ProjectAccess | undefined> {
  const project = await prisma.project.findUnique({ where: { id: projectId } });
  if (!project) {
    return undefined;
  }

  const organizationMember = await prisma.organizationMember.findUnique({
    where: {
      organizationId_userId: {
        organizationId: project.organizationId,
        userId,
      },
    },
  });
  if (!organizationMember) {
    return undefined;
  }

  const role = organizationMember.role;
  let projectMember: ProjectMember | null = null;
  if (role !== 'OWNER' && role !== 'ADMIN') {
    projectMember = await prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId } },
    });
    if (!projectMember) {
      return undefined;
    }
  }

  const isExplicitMember = projectMember !== null;
  return {
    project,
    organizationRole: role,
    projectMember,
    capabilities: getProjectCapabilities(role, isExplicitMember),
    capabilityFlags: getProjectCapabilitiesDto(role, isExplicitMember),
  };
}

/**
 * Project ids the caller can read in an organization. Owner/Admin get every
 * project; other roles get projects with an explicit membership. A non-member
 * gets an empty list rather than another tenant's projects.
 */
export async function resolveAccessibleProjectIds(
  prisma: PrismaClient,
  options: { userId: string; organizationId: string },
): Promise<string[]> {
  const organizationMember = await prisma.organizationMember.findUnique({
    where: {
      organizationId_userId: {
        organizationId: options.organizationId,
        userId: options.userId,
      },
    },
    select: { role: true },
  });
  if (!organizationMember) {
    return [];
  }

  if (organizationMember.role === 'OWNER' || organizationMember.role === 'ADMIN') {
    const projects = await prisma.project.findMany({
      where: { organizationId: options.organizationId },
      select: { id: true },
    });
    return projects.map((project) => project.id);
  }

  const memberships = await prisma.projectMember.findMany({
    where: {
      userId: options.userId,
      project: { organizationId: options.organizationId },
    },
    select: { projectId: true },
  });
  return memberships.map((membership) => membership.projectId);
}
