import type { CreateLabelInput, LabelDto, UpdateLabelInput } from '@devtrack/shared/labels';
import { hasOrgCapability, type OrgRoleValue } from '@devtrack/shared/rbac';
import type { Label, PrismaClient } from '../generated/prisma/client.js';
import { ConflictError, ForbiddenError, NotFoundError } from '../lib/errors.js';
import { isPrismaUniqueConstraintError } from '../lib/prisma-errors.js';

export interface LabelService {
  listByOrganization(organizationId: string): Promise<LabelDto[]>;
  createLabel(organizationId: string, input: CreateLabelInput): Promise<LabelDto>;
  updateLabel(actorId: string, labelId: string, input: UpdateLabelInput): Promise<LabelDto>;
  deleteLabel(actorId: string, labelId: string): Promise<void>;
}

export interface LabelServiceDependencies {
  prisma: PrismaClient;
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

export function createLabelService({ prisma }: LabelServiceDependencies): LabelService {
  async function resolveManageableLabel(actorId: string, labelId: string): Promise<Label> {
    const label = await prisma.label.findUnique({ where: { id: labelId } });
    if (!label) {
      throw new NotFoundError('Label not found.');
    }

    const membership = await prisma.organizationMember.findUnique({
      where: {
        organizationId_userId: { organizationId: label.organizationId, userId: actorId },
      },
      select: { role: true },
    });
    if (!membership) {
      throw new NotFoundError('Label not found.');
    }

    const role: OrgRoleValue = membership.role;
    if (!hasOrgCapability(role, 'org:manageLabels')) {
      throw new ForbiddenError('Your organization role does not allow managing labels.');
    }

    return label;
  }

  return {
    async listByOrganization(organizationId: string): Promise<LabelDto[]> {
      const labels = await prisma.label.findMany({
        where: { organizationId },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      });
      return labels.map(toLabelDto);
    },

    async createLabel(organizationId: string, input: CreateLabelInput): Promise<LabelDto> {
      try {
        const label = await prisma.label.create({
          data: {
            organizationId,
            name: input.name,
            color: input.color,
          },
        });
        return toLabelDto(label);
      } catch (error) {
        if (isPrismaUniqueConstraintError(error)) {
          throw new ConflictError('A label with this name already exists in the organization.');
        }
        throw error;
      }
    },

    async updateLabel(
      actorId: string,
      labelId: string,
      input: UpdateLabelInput,
    ): Promise<LabelDto> {
      const label = await resolveManageableLabel(actorId, labelId);

      const data: { name?: string; color?: string } = {};
      if (input.name !== undefined) {
        data.name = input.name;
      }
      if (input.color !== undefined) {
        data.color = input.color;
      }
      if (Object.keys(data).length === 0) {
        return toLabelDto(label);
      }

      try {
        const updated = await prisma.label.update({
          where: { id: label.id },
          data,
        });
        return toLabelDto(updated);
      } catch (error) {
        if (isPrismaUniqueConstraintError(error)) {
          throw new ConflictError('A label with this name already exists in the organization.');
        }
        throw error;
      }
    },

    async deleteLabel(actorId: string, labelId: string): Promise<void> {
      const label = await resolveManageableLabel(actorId, labelId);
      await prisma.label.delete({ where: { id: label.id } });
    },
  };
}
