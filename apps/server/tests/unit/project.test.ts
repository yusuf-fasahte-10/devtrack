import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  addProjectMembersSchema,
  calculateProjectProgress,
  createEmptyStatusCounts,
  createProjectSchema,
  projectIdParamsSchema,
  projectListQuerySchema,
  projectMemberParamsSchema,
  updateProjectSchema,
} from '@devtrack/shared/projects';
import { createLabelSchema, labelIdParamsSchema, updateLabelSchema } from '@devtrack/shared/labels';
import { getProjectDetailCapabilities } from '@devtrack/shared/rbac';

const UUID_A = '550e8400-e29b-41d4-a716-446655440000';
const UUID_B = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
const UUID_C = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

describe('project progress and count helpers', () => {
  it('computes rounded completion percent and handles zero issues', () => {
    expect(calculateProjectProgress(0, 0)).toEqual({
      totalIssues: 0,
      doneIssues: 0,
      percent: 0,
    });
    expect(calculateProjectProgress(6, 2)).toEqual({
      totalIssues: 6,
      doneIssues: 2,
      percent: 33,
    });
    expect(calculateProjectProgress(3, 1)).toEqual({
      totalIssues: 3,
      doneIssues: 1,
      percent: 33,
    });
    expect(calculateProjectProgress(3, 2)).toEqual({
      totalIssues: 3,
      doneIssues: 2,
      percent: 67,
    });
    expect(calculateProjectProgress(4, 4)).toEqual({
      totalIssues: 4,
      doneIssues: 4,
      percent: 100,
    });
  });

  it('builds zeroed status counts for every issue status', () => {
    expect(createEmptyStatusCounts()).toEqual({
      BACKLOG: 0,
      TODO: 0,
      IN_PROGRESS: 0,
      IN_REVIEW: 0,
      DONE: 0,
    });
  });
});

describe('shared project schemas', () => {
  it('validates project keys as 2 to 6 uppercase letters or digits starting with a letter', () => {
    expect(createProjectSchema.parse({ organizationId: UUID_A, key: 'DEV', name: 'Dev' }).key).toBe(
      'DEV',
    );
    expect(createProjectSchema.parse({ organizationId: UUID_A, key: 'A1', name: 'Dev' }).key).toBe(
      'A1',
    );
    expect(
      createProjectSchema.parse({ organizationId: UUID_A, key: 'A12345', name: 'Dev' }).key,
    ).toBe('A12345');

    for (const key of ['D', 'A123456', 'dev', '1DEV', 'DE-V', 'DE V', ' DEV', 'DEV ', '']) {
      expect(() => createProjectSchema.parse({ organizationId: UUID_A, key, name: 'Dev' })).toThrow(
        ZodError,
      );
    }
  });

  it('validates create payload fields, dates and strict unknown fields', () => {
    const parsed = createProjectSchema.parse({
      organizationId: UUID_A,
      key: 'PAY',
      name: '  Payment Gateway  ',
      description: '  Card processing  ',
      status: 'ACTIVE',
      startDate: '2026-01-01',
      targetDate: '2026-06-30',
      memberIds: [UUID_B],
    });
    expect(parsed).toMatchObject({
      organizationId: UUID_A,
      key: 'PAY',
      name: 'Payment Gateway',
      description: 'Card processing',
      status: 'ACTIVE',
      startDate: '2026-01-01',
      targetDate: '2026-06-30',
      memberIds: [UUID_B],
    });

    expect(
      createProjectSchema.safeParse({
        organizationId: UUID_A,
        key: 'PAY',
        name: 'Payment',
        startDate: '2026-02-01',
        targetDate: '2026-02-01',
      }).success,
    ).toBe(true);
    expect(
      createProjectSchema.safeParse({
        organizationId: UUID_A,
        key: 'PAY',
        name: 'Payment',
        startDate: '2026-03-01',
        targetDate: '2026-02-01',
      }).success,
    ).toBe(false);
    expect(
      createProjectSchema.safeParse({
        organizationId: UUID_A,
        key: 'PAY',
        name: 'Payment',
        startDate: '2026-02-30',
      }).success,
    ).toBe(false);
    expect(
      createProjectSchema.safeParse({
        organizationId: UUID_A,
        key: 'PAY',
        name: 'Payment',
        status: 'ARCHIVED',
      }).success,
    ).toBe(false);
    expect(() =>
      createProjectSchema.parse({
        organizationId: UUID_A,
        key: 'PAY',
        name: 'Payment',
        createdById: UUID_B,
      }),
    ).toThrow(ZodError);
    expect(() =>
      createProjectSchema.parse({
        organizationId: UUID_A,
        key: 'PAY',
        name: 'Payment',
        archivedAt: '2026-01-01T00:00:00.000Z',
      }),
    ).toThrow(ZodError);
    expect(() =>
      createProjectSchema.parse({
        organizationId: UUID_A,
        key: 'PAY',
        name: 'Payment',
        memberIds: [],
      }),
    ).toThrow(ZodError);
    expect(() =>
      createProjectSchema.parse({
        organizationId: UUID_A,
        key: 'PAY',
        name: 'Payment',
        memberIds: ['not-a-uuid'],
      }),
    ).toThrow(ZodError);
    expect(
      createProjectSchema.safeParse({
        organizationId: 'not-a-uuid',
        key: 'PAY',
        name: 'Payment',
      }).success,
    ).toBe(false);
    expect(() =>
      createProjectSchema.parse({
        organizationId: UUID_A,
        key: 'PAY',
        name: 'Payment',
        memberIds: Array.from({ length: 51 }, () => UUID_B),
      }),
    ).toThrow(ZodError);
  });

  it('rejects immutable and unknown fields on project updates', () => {
    expect(
      updateProjectSchema.parse({
        name: 'Renamed',
        description: '',
        status: 'ON_HOLD',
        startDate: null,
        targetDate: '2026-12-31',
      }),
    ).toEqual({
      name: 'Renamed',
      description: '',
      status: 'ON_HOLD',
      startDate: null,
      targetDate: '2026-12-31',
    });
    expect(() => updateProjectSchema.parse({ key: 'NEW' })).toThrow(ZodError);
    expect(() => updateProjectSchema.parse({ organizationId: UUID_A })).toThrow(ZodError);
    expect(() => updateProjectSchema.parse({ status: 'ARCHIVED' })).toThrow(ZodError);
    expect(() =>
      updateProjectSchema.parse({ startDate: '2026-05-01', targetDate: '2026-04-30' }),
    ).toThrow(ZodError);
    expect(updateProjectSchema.parse({})).toEqual({});
  });

  it('parses strict project list query parameters', () => {
    expect(projectListQuerySchema.parse({ organizationId: UUID_A })).toEqual({
      organizationId: UUID_A,
    });
    expect(
      projectListQuerySchema.parse({
        organizationId: UUID_A,
        status: 'ARCHIVED',
        q: ' pay ',
        includeArchived: 'true',
        page: '2',
        pageSize: '50',
        sort: 'targetDate',
        order: 'asc',
      }),
    ).toEqual({
      organizationId: UUID_A,
      status: 'ARCHIVED',
      q: 'pay',
      includeArchived: true,
      page: 2,
      pageSize: 50,
      sort: 'targetDate',
      order: 'asc',
    });
    expect(() => projectListQuerySchema.parse({})).toThrow(ZodError);
    expect(() => projectListQuerySchema.parse({ organizationId: 'bad' })).toThrow(ZodError);
    expect(() =>
      projectListQuerySchema.parse({ organizationId: UUID_A, includeArchived: 'yes' }),
    ).toThrow(ZodError);
    expect(() => projectListQuerySchema.parse({ organizationId: UUID_A, page: '0' })).toThrow(
      ZodError,
    );
    expect(() => projectListQuerySchema.parse({ organizationId: UUID_A, pageSize: '101' })).toThrow(
      ZodError,
    );
    expect(() => projectListQuerySchema.parse({ organizationId: UUID_A, sort: 'key' })).toThrow(
      ZodError,
    );
    expect(() => projectListQuerySchema.parse({ organizationId: UUID_A, order: 'up' })).toThrow(
      ZodError,
    );
    expect(() => projectListQuerySchema.parse({ organizationId: UUID_A, ownerId: UUID_B })).toThrow(
      ZodError,
    );
  });

  it('validates project id and member payloads', () => {
    expect(projectIdParamsSchema.parse({ id: UUID_A })).toEqual({ id: UUID_A });
    expect(projectMemberParamsSchema.parse({ id: UUID_A, userId: UUID_B })).toEqual({
      id: UUID_A,
      userId: UUID_B,
    });
    expect(() => projectIdParamsSchema.parse({ id: 'bad' })).toThrow(ZodError);
    expect(() => projectMemberParamsSchema.parse({ id: UUID_A, userId: 'bad' })).toThrow(ZodError);

    expect(addProjectMembersSchema.parse({ userIds: [UUID_B, UUID_C] })).toEqual({
      userIds: [UUID_B, UUID_C],
    });
    expect(() => addProjectMembersSchema.parse({ userIds: [] })).toThrow(ZodError);
    expect(() => addProjectMembersSchema.parse({ userIds: ['bad'] })).toThrow(ZodError);
    expect(() =>
      addProjectMembersSchema.parse({ userIds: Array.from({ length: 51 }, () => UUID_B) }),
    ).toThrow(ZodError);
    expect(() => addProjectMembersSchema.parse({ userIds: [UUID_B], projectId: UUID_A })).toThrow(
      ZodError,
    );
  });
});

describe('shared label schemas', () => {
  it('validates label name, color and strict payloads', () => {
    expect(createLabelSchema.parse({ name: '  bug  ', color: '#ff0000' })).toEqual({
      name: 'bug',
      color: '#ff0000',
    });
    expect(createLabelSchema.parse({ name: 'Bug', color: '#A1b2C3' }).color).toBe('#A1b2C3');
    for (const color of [
      'red',
      '#fff',
      '#GGGGGG',
      '123456',
      '#1234567',
      ' #123456',
      '#123456 ',
      '',
    ]) {
      expect(() => createLabelSchema.parse({ name: 'Bug', color })).toThrow(ZodError);
    }
    expect(() => createLabelSchema.parse({ name: '', color: '#123456' })).toThrow(ZodError);
    expect(() => createLabelSchema.parse({ name: 'a'.repeat(41), color: '#123456' })).toThrow(
      ZodError,
    );
    expect(() =>
      createLabelSchema.parse({ name: 'Bug', color: '#123456', organizationId: UUID_A }),
    ).toThrow(ZodError);
    expect(createLabelSchema.parse({ name: 'a'.repeat(40), color: '#123456' }).name).toHaveLength(
      40,
    );
  });

  it('validates label updates and label UUID params', () => {
    expect(updateLabelSchema.parse({})).toEqual({});
    expect(updateLabelSchema.parse({ name: 'Renamed' })).toEqual({ name: 'Renamed' });
    expect(updateLabelSchema.parse({ color: '#00ff00' })).toEqual({ color: '#00ff00' });
    expect(() => updateLabelSchema.parse({ color: 'green' })).toThrow(ZodError);
    expect(() => updateLabelSchema.parse({ organizationId: UUID_A })).toThrow(ZodError);
    expect(labelIdParamsSchema.parse({ id: UUID_A })).toEqual({ id: UUID_A });
    expect(() => labelIdParamsSchema.parse({ id: 'bad' })).toThrow(ZodError);
  });
});

describe('project detail capabilities', () => {
  it('maps the API capability keys and derives label management from the org role', () => {
    expect(getProjectDetailCapabilities('OWNER', false)).toEqual({
      canEdit: true,
      canManageMembers: true,
      canArchive: true,
      canRestore: true,
      canCreateIssue: true,
      canManageSprints: true,
      canManageLabels: true,
    });
    expect(getProjectDetailCapabilities('MANAGER', true)).toEqual({
      canEdit: true,
      canManageMembers: true,
      canArchive: false,
      canRestore: false,
      canCreateIssue: true,
      canManageSprints: true,
      canManageLabels: true,
    });
    expect(getProjectDetailCapabilities('MANAGER', false)).toEqual({
      canEdit: false,
      canManageMembers: false,
      canArchive: false,
      canRestore: false,
      canCreateIssue: false,
      canManageSprints: false,
      canManageLabels: false,
    });
    expect(getProjectDetailCapabilities('DEVELOPER', true)).toEqual({
      canEdit: false,
      canManageMembers: false,
      canArchive: false,
      canRestore: false,
      canCreateIssue: true,
      canManageSprints: false,
      canManageLabels: false,
    });
    expect(getProjectDetailCapabilities('VIEWER', true)).toEqual({
      canEdit: false,
      canManageMembers: false,
      canArchive: false,
      canRestore: false,
      canCreateIssue: false,
      canManageSprints: false,
      canManageLabels: false,
    });
  });

  it('turns archived projects read-only except for restore by Owner/Admin', () => {
    expect(getProjectDetailCapabilities('OWNER', true, true)).toEqual({
      canEdit: false,
      canManageMembers: false,
      canArchive: false,
      canRestore: true,
      canCreateIssue: false,
      canManageSprints: false,
      canManageLabels: true,
    });
    expect(getProjectDetailCapabilities('ADMIN', false, true)).toEqual({
      canEdit: false,
      canManageMembers: false,
      canArchive: false,
      canRestore: true,
      canCreateIssue: false,
      canManageSprints: false,
      canManageLabels: true,
    });
    expect(getProjectDetailCapabilities('MANAGER', true, true)).toEqual({
      canEdit: false,
      canManageMembers: false,
      canArchive: false,
      canRestore: false,
      canCreateIssue: false,
      canManageSprints: false,
      canManageLabels: true,
    });
  });
});
