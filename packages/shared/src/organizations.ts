import { z } from 'zod';
import { emailSchema, organizationNameSchema } from './auth.js';
import { ORG_ROLES, type OrgRoleValue, type OrganizationCapabilitiesDto } from './rbac.js';

export const createOrganizationSchema = z
  .object({
    name: organizationNameSchema,
  })
  .strict();

export const updateOrganizationSchema = z
  .object({
    name: organizationNameSchema.optional(),
  })
  .strict();

const organizationIdSchema = z.uuid({ error: 'Organization id must be a valid UUID.' });
const userIdSchema = z.uuid({ error: 'User id must be a valid UUID.' });

export const organizationIdParamsSchema = z
  .object({
    id: organizationIdSchema,
  })
  .strict();

export const organizationMemberParamsSchema = z
  .object({
    id: organizationIdSchema,
    userId: userIdSchema,
  })
  .strict();

export const addOrganizationMemberSchema = z
  .object({
    email: emailSchema,
    role: z.enum(ORG_ROLES),
  })
  .strict();

export const updateOrganizationMemberSchema = z
  .object({
    role: z.enum(ORG_ROLES),
  })
  .strict();

export type CreateOrganizationInput = z.infer<typeof createOrganizationSchema>;
export type UpdateOrganizationInput = z.infer<typeof updateOrganizationSchema>;
export type AddOrganizationMemberInput = z.infer<typeof addOrganizationMemberSchema>;
export type UpdateOrganizationMemberInput = z.infer<typeof updateOrganizationMemberSchema>;

export interface OrganizationCountsDto {
  members: number;
  projects: number;
}

export interface OrganizationDetailDto {
  id: string;
  name: string;
  slug: string;
  isDemoWorkspace: boolean;
  createdAt: string;
  role: OrgRoleValue;
  capabilities: OrganizationCapabilitiesDto;
  counts: OrganizationCountsDto;
}

export interface MemberDto {
  userId: string;
  name: string;
  email: string;
  role: OrgRoleValue;
  joinedAt: string;
}

export interface MemberListMeta {
  total: number;
}
