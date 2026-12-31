import { z } from 'zod';
import type { OrgRoleValue } from './rbac.js';

export { ORG_ROLES, type OrgRoleValue } from './rbac.js';

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72;

/**
 * Small blocklist of very common passwords/patterns. Combined with the
 * letter+digit rule this keeps registration resistant to trivial guessing
 * without imposing opaque policy rules users cannot see.
 */
const COMMON_PASSWORDS = new Set([
  '12345678',
  '123456789',
  '1234567890',
  'abc12345',
  'admin123',
  'letmein1',
  'password',
  'password1',
  'password12',
  'password123',
  'qwerty123',
  'welcome1',
  'iloveyou1',
]);

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1, 'Email is required.')
  .max(254, 'Email is too long.')
  .pipe(z.email({ error: 'Enter a valid email address.' }));

export const displayNameSchema = z
  .string()
  .trim()
  .min(1, 'Name is required.')
  .max(100, 'Name must be at most 100 characters.');

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`)
  .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters.`)
  .refine(
    (value) => /[A-Za-z]/.test(value) && /\d/.test(value),
    'Password must include at least one letter and one number.',
  )
  .refine((value) => !COMMON_PASSWORDS.has(value.toLowerCase()), 'Choose a less common password.');

/** Organization display name shared by registration and organization routes. */
export const organizationNameSchema = z
  .string()
  .trim()
  .min(1, 'Organization name is required.')
  .max(100, 'Organization name must be at most 100 characters.');

export const registerSchema = z
  .object({
    name: displayNameSchema,
    email: emailSchema,
    password: passwordSchema,
    /**
     * When supplied, the user, organization and initial Owner membership are
     * created in one transaction and returned in the auth payload.
     */
    organizationName: organizationNameSchema.optional(),
  })
  .strict();

export const loginSchema = z
  .object({
    email: emailSchema,
    password: z
      .string()
      .min(1, 'Password is required.')
      .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters.`),
  })
  .strict();

export const updateMeSchema = z
  .object({
    name: displayNameSchema,
  })
  .strict();

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type UpdateMeInput = z.infer<typeof updateMeSchema>;

export interface AuthUserDto {
  id: string;
  name: string;
  email: string;
  isDemo: boolean;
  createdAt: string;
}

export interface MembershipDto {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  isDemoWorkspace: boolean;
  role: OrgRoleValue;
}

export interface AuthPayloadDto {
  user: AuthUserDto;
  memberships: MembershipDto[];
  unreadCount: number;
}
