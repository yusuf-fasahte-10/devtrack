import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  addOrganizationMemberSchema,
  createOrganizationSchema,
  organizationIdParamsSchema,
  organizationMemberParamsSchema,
  updateOrganizationMemberSchema,
  updateOrganizationSchema,
} from '@devtrack/shared/organizations';
import { nextAvailableSlug, slugifyOrganizationName } from '../../src/lib/slug.js';

describe('organization slug helpers', () => {
  it('builds lowercase URL-safe slugs from names', () => {
    expect(slugifyOrganizationName('Acme Engineering')).toBe('acme-engineering');
    expect(slugifyOrganizationName('  Crème & Co.  ')).toBe('creme-co');
    expect(slugifyOrganizationName('A---B')).toBe('a-b');
    expect(slugifyOrganizationName('!!!')).toBe('organization');
    expect(slugifyOrganizationName('a'.repeat(100))).toHaveLength(60);
  });

  it('appends numeric suffixes when a slug is already taken', () => {
    expect(nextAvailableSlug('acme', [])).toBe('acme');
    expect(nextAvailableSlug('acme', ['other'])).toBe('acme');
    expect(nextAvailableSlug('acme', ['acme'])).toBe('acme-2');
    expect(nextAvailableSlug('acme', ['acme', 'acme-2', 'acme-3'])).toBe('acme-4');
    expect(nextAvailableSlug('acme', ['acme-2'])).toBe('acme');
  });
});

describe('shared organization schemas', () => {
  it('validates organization create and update payloads strictly', () => {
    expect(createOrganizationSchema.parse({ name: '  Acme Engineering  ' })).toEqual({
      name: 'Acme Engineering',
    });
    expect(() => createOrganizationSchema.parse({ name: '   ' })).toThrow(ZodError);
    expect(() => createOrganizationSchema.parse({ name: 'Acme', slug: 'custom-slug' })).toThrow(
      ZodError,
    );
    expect(updateOrganizationSchema.parse({})).toEqual({});
    expect(updateOrganizationSchema.parse({ name: 'Renamed' })).toEqual({ name: 'Renamed' });
    expect(() => updateOrganizationSchema.parse({ name: '' })).toThrow(ZodError);
  });

  it('normalizes member email and validates roles and ids', () => {
    expect(
      addOrganizationMemberSchema.parse({
        email: '  Member@Example.COM ',
        role: 'DEVELOPER',
      }),
    ).toEqual({ email: 'member@example.com', role: 'DEVELOPER' });
    expect(() =>
      addOrganizationMemberSchema.parse({ email: 'member@example.com', role: 'SUPERADMIN' }),
    ).toThrow(ZodError);
    expect(() =>
      addOrganizationMemberSchema.parse({
        email: 'member@example.com',
        role: 'VIEWER',
        organizationId: '550e8400-e29b-41d4-a716-446655440000',
      }),
    ).toThrow(ZodError);
    expect(updateOrganizationMemberSchema.parse({ role: 'OWNER' })).toEqual({ role: 'OWNER' });
    expect(() => updateOrganizationMemberSchema.parse({ role: 'NOPE' })).toThrow(ZodError);
  });

  it('validates organization and member UUID params', () => {
    const orgId = '550e8400-e29b-41d4-a716-446655440000';
    const userId = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
    expect(organizationIdParamsSchema.parse({ id: orgId })).toEqual({ id: orgId });
    expect(organizationMemberParamsSchema.parse({ id: orgId, userId })).toEqual({
      id: orgId,
      userId,
    });
    expect(() => organizationIdParamsSchema.parse({ id: 'not-a-uuid' })).toThrow(ZodError);
    expect(() => organizationMemberParamsSchema.parse({ id: orgId, userId: 'bad' })).toThrow(
      ZodError,
    );
  });
});
