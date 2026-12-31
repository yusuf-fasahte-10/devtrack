import type { MembershipDto } from '@devtrack/shared/auth';
import type {
  AddOrganizationMemberInput,
  CreateOrganizationInput,
  MemberDto,
  OrganizationCountsDto,
  OrganizationDetailDto,
  UpdateOrganizationInput,
  UpdateOrganizationMemberInput,
} from '@devtrack/shared/organizations';
import {
  getOrganizationCapabilities,
  hasOrgCapability,
  type OrgRoleValue,
} from '@devtrack/shared/rbac';
import type {
  Organization,
  OrganizationMember,
  Prisma,
  PrismaClient,
  User,
} from '../generated/prisma/client.js';
import { BusinessRuleError, ConflictError, ForbiddenError, NotFoundError } from '../lib/errors.js';
import { isPrismaUniqueConstraintError } from '../lib/prisma-errors.js';
import { nextAvailableSlug, slugifyOrganizationName } from '../lib/slug.js';

export interface OrganizationService {
  listForUser(userId: string): Promise<MembershipDto[]>;
  createForUser(userId: string, input: CreateOrganizationInput): Promise<OrganizationDetailDto>;
  getDetail(organizationId: string, role: OrgRoleValue): Promise<OrganizationDetailDto>;
  updateOrganization(
    organizationId: string,
    role: OrgRoleValue,
    input: UpdateOrganizationInput,
  ): Promise<OrganizationDetailDto>;
  listMembers(organizationId: string): Promise<{ members: MemberDto[]; total: number }>;
  addMember(
    organizationId: string,
    actorRole: OrgRoleValue,
    input: AddOrganizationMemberInput,
  ): Promise<MemberDto>;
  updateMemberRole(
    organizationId: string,
    actorRole: OrgRoleValue,
    targetUserId: string,
    input: UpdateOrganizationMemberInput,
  ): Promise<MemberDto>;
  removeMember(
    organizationId: string,
    actorRole: OrgRoleValue,
    targetUserId: string,
  ): Promise<void>;
}

export interface OrganizationServiceDependencies {
  prisma: PrismaClient;
}

type MemberWithUser = OrganizationMember & {
  user: Pick<User, 'id' | 'name' | 'email'>;
};

export function toMembershipDto(membership: {
  organizationId: string;
  role: OrgRoleValue;
  organization: { name: string; slug: string; isDemoWorkspace: boolean };
}): MembershipDto {
  return {
    organizationId: membership.organizationId,
    organizationName: membership.organization.name,
    organizationSlug: membership.organization.slug,
    isDemoWorkspace: membership.organization.isDemoWorkspace,
    role: membership.role,
  };
}

export async function listUserMemberships(
  prisma: PrismaClient,
  userId: string,
): Promise<MembershipDto[]> {
  const memberships = await prisma.organizationMember.findMany({
    where: { userId },
    select: {
      organizationId: true,
      role: true,
      organization: { select: { name: true, slug: true, isDemoWorkspace: true } },
    },
    orderBy: [{ organization: { name: 'asc' } }, { organizationId: 'asc' }],
  });
  return memberships.map(toMembershipDto);
}

function toMemberDto(membership: OrganizationMember, user: MemberWithUser['user']): MemberDto {
  return {
    userId: user.id,
    name: user.name,
    email: user.email,
    role: membership.role,
    joinedAt: membership.createdAt.toISOString(),
  };
}

function toOrganizationDetailDto(
  organization: Organization,
  role: OrgRoleValue,
  counts: OrganizationCountsDto,
): OrganizationDetailDto {
  return {
    id: organization.id,
    name: organization.name,
    slug: organization.slug,
    isDemoWorkspace: organization.isDemoWorkspace,
    createdAt: organization.createdAt.toISOString(),
    role,
    capabilities: getOrganizationCapabilities(role),
    counts,
  };
}

async function lockOrganization(
  tx: Prisma.TransactionClient,
  organizationId: string,
): Promise<void> {
  // Serialize role changes and removals for one organization so two concurrent
  // requests cannot both demote/remove the last remaining Owner.
  await tx.$queryRaw`
    SELECT "id" FROM "Organization" WHERE "id" = ${organizationId}::uuid FOR UPDATE
  `;
}

/**
 * Create an organization and its first OWNER membership inside the caller's
 * transaction. Used by both registration (optional organizationName) and
 * POST /api/organizations.
 */
export async function createOrganizationWithOwner(
  tx: Prisma.TransactionClient,
  name: string,
  ownerId: string,
): Promise<{ organization: Organization; membership: OrganizationMember }> {
  const baseSlug = slugifyOrganizationName(name);
  const existing = await tx.organization.findMany({
    where: { slug: { startsWith: baseSlug } },
    select: { slug: true },
  });
  const slug = nextAvailableSlug(
    baseSlug,
    existing.map((row) => row.slug),
  );

  const organization = await tx.organization.create({
    data: { name, slug },
  });
  const membership = await tx.organizationMember.create({
    data: {
      organizationId: organization.id,
      userId: ownerId,
      role: 'OWNER',
    },
  });

  return { organization, membership };
}

export function createOrganizationService({
  prisma,
}: OrganizationServiceDependencies): OrganizationService {
  async function getDetail(
    organizationId: string,
    role: OrgRoleValue,
  ): Promise<OrganizationDetailDto> {
    const [organization, members, projects] = await Promise.all([
      prisma.organization.findUnique({ where: { id: organizationId } }),
      prisma.organizationMember.count({ where: { organizationId } }),
      prisma.project.count({ where: { organizationId } }),
    ]);

    if (!organization) {
      throw new NotFoundError('Organization not found.');
    }

    return toOrganizationDetailDto(organization, role, { members, projects });
  }

  return {
    async listForUser(userId: string): Promise<MembershipDto[]> {
      return listUserMemberships(prisma, userId);
    },

    async createForUser(
      userId: string,
      input: CreateOrganizationInput,
    ): Promise<OrganizationDetailDto> {
      const result = await prisma.$transaction((tx) =>
        createOrganizationWithOwner(tx, input.name, userId),
      );
      return toOrganizationDetailDto(result.organization, result.membership.role, {
        members: 1,
        projects: 0,
      });
    },

    getDetail,

    async updateOrganization(
      organizationId: string,
      role: OrgRoleValue,
      input: UpdateOrganizationInput,
    ): Promise<OrganizationDetailDto> {
      if (input.name === undefined) {
        return getDetail(organizationId, role);
      }

      const organization = await prisma.organization.update({
        where: { id: organizationId },
        data: { name: input.name },
      });
      const [members, projects] = await Promise.all([
        prisma.organizationMember.count({ where: { organizationId } }),
        prisma.project.count({ where: { organizationId } }),
      ]);
      return toOrganizationDetailDto(organization, role, { members, projects });
    },

    async listMembers(organizationId: string): Promise<{ members: MemberDto[]; total: number }> {
      const members = await prisma.organizationMember.findMany({
        where: { organizationId },
        include: { user: { select: { id: true, name: true, email: true } } },
        orderBy: [{ user: { name: 'asc' } }, { userId: 'asc' }],
      });
      return {
        members: members.map((membership) => toMemberDto(membership, membership.user)),
        total: members.length,
      };
    },

    async addMember(
      organizationId: string,
      actorRole: OrgRoleValue,
      input: AddOrganizationMemberInput,
    ): Promise<MemberDto> {
      if (input.role === 'OWNER' && !hasOrgCapability(actorRole, 'org:manageOwners')) {
        throw new ForbiddenError('Only an organization owner can grant the Owner role.');
      }

      const user = await prisma.user.findUnique({
        where: { email: input.email },
        select: { id: true, name: true, email: true },
      });
      if (!user) {
        throw new NotFoundError('No registered user found with this email.');
      }

      const existing = await prisma.organizationMember.findUnique({
        where: {
          organizationId_userId: { organizationId, userId: user.id },
        },
        select: { id: true },
      });
      if (existing) {
        throw new ConflictError('This user is already a member of the organization.');
      }

      try {
        const membership = await prisma.organizationMember.create({
          data: { organizationId, userId: user.id, role: input.role },
        });
        return toMemberDto(membership, user);
      } catch (error) {
        if (isPrismaUniqueConstraintError(error)) {
          throw new ConflictError('This user is already a member of the organization.');
        }
        throw error;
      }
    },

    async updateMemberRole(
      organizationId: string,
      actorRole: OrgRoleValue,
      targetUserId: string,
      input: UpdateOrganizationMemberInput,
    ): Promise<MemberDto> {
      return prisma.$transaction(async (tx) => {
        await lockOrganization(tx, organizationId);

        const target = await tx.organizationMember.findUnique({
          where: {
            organizationId_userId: { organizationId, userId: targetUserId },
          },
          include: { user: { select: { id: true, name: true, email: true } } },
        });
        if (!target) {
          throw new NotFoundError('Organization member not found.');
        }

        const touchesOwner = target.role === 'OWNER' || input.role === 'OWNER';
        if (touchesOwner && !hasOrgCapability(actorRole, 'org:manageOwners')) {
          throw new ForbiddenError('Only an organization owner can change the Owner role.');
        }

        if (target.role === 'OWNER' && input.role !== 'OWNER') {
          const ownerCount = await tx.organizationMember.count({
            where: { organizationId, role: 'OWNER' },
          });
          if (ownerCount <= 1) {
            throw new BusinessRuleError('An organization must keep at least one Owner.');
          }
        }

        if (target.role === input.role) {
          return toMemberDto(target, target.user);
        }

        const updated = await tx.organizationMember.update({
          where: { id: target.id },
          data: { role: input.role },
          include: { user: { select: { id: true, name: true, email: true } } },
        });
        return toMemberDto(updated, updated.user);
      });
    },

    async removeMember(
      organizationId: string,
      actorRole: OrgRoleValue,
      targetUserId: string,
    ): Promise<void> {
      await prisma.$transaction(async (tx) => {
        await lockOrganization(tx, organizationId);

        const target = await tx.organizationMember.findUnique({
          where: {
            organizationId_userId: { organizationId, userId: targetUserId },
          },
        });
        if (!target) {
          throw new NotFoundError('Organization member not found.');
        }

        if (target.role === 'OWNER') {
          if (!hasOrgCapability(actorRole, 'org:manageOwners')) {
            throw new ForbiddenError('Only an organization owner can remove an Owner.');
          }
          const ownerCount = await tx.organizationMember.count({
            where: { organizationId, role: 'OWNER' },
          });
          if (ownerCount <= 1) {
            throw new BusinessRuleError('An organization must keep at least one Owner.');
          }
        }

        // Remove the member's project memberships in this organization and
        // unassign their issues in this organization only.
        await tx.projectMember.deleteMany({
          where: {
            userId: targetUserId,
            project: { organizationId },
          },
        });
        await tx.issue.updateMany({
          where: { organizationId, assigneeId: targetUserId },
          data: { assigneeId: null },
        });
        await tx.organizationMember.delete({ where: { id: target.id } });
      });
    },
  };
}
