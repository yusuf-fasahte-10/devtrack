import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  ACTIVITY_TYPES,
  BOARD_DONE_LIMIT,
  NOTIFICATION_TYPES,
  boardQuerySchema,
  compareIssuePriority,
  createEmptyBoardColumns,
  createEmptyBoardCounts,
  createIssueSchema,
  getIssueAllowedTransitions,
  isAllowedIssueTransition,
  isIssueOverdue,
  issueIdParamsSchema,
  issueListQuerySchema,
  normalizeMultiValueFilter,
  projectActivityQuerySchema,
  transitionIssueSchema,
  updateIssueSchema,
  type IssuePriorityValue,
} from '@devtrack/shared/issues';
import { getIssueCapabilities } from '@devtrack/shared/rbac';

const UUID_A = '550e8400-e29b-41d4-a716-446655440000';
const UUID_B = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
const UUID_C = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

describe('shared issue schemas', () => {
  const validCreate = {
    projectId: UUID_A,
    title: 'Fix login crash',
    description: 'Crashes on submit',
    type: 'BUG',
    priority: 'HIGH',
  };

  it('parses and trims issue creation fields', () => {
    const parsed = createIssueSchema.parse({
      ...validCreate,
      title: '  Fix login crash  ',
      description: '  Crashes on submit  ',
      status: 'TODO',
      assigneeId: UUID_B,
      sprintId: UUID_C,
      labelIds: [UUID_B, UUID_C, UUID_B],
      dueDate: '2026-02-28',
      estimate: 0,
    });
    expect(parsed).toMatchObject({
      projectId: UUID_A,
      title: 'Fix login crash',
      description: 'Crashes on submit',
      type: 'BUG',
      priority: 'HIGH',
      status: 'TODO',
      assigneeId: UUID_B,
      sprintId: UUID_C,
      labelIds: [UUID_B, UUID_C],
      dueDate: '2026-02-28',
      estimate: 0,
    });

    expect(
      createIssueSchema.parse({
        ...validCreate,
        assigneeId: null,
        sprintId: null,
        dueDate: null,
        estimate: 100,
      }),
    ).toMatchObject({
      assigneeId: null,
      sprintId: null,
      dueDate: null,
      estimate: 100,
    });
  });

  it('rejects invalid creation fields, Done initial status and client ownership fields', () => {
    const invalidPayloads: Record<string, unknown>[] = [
      { ...validCreate, projectId: 'not-a-uuid' },
      { ...validCreate, title: '' },
      { ...validCreate, title: '   ' },
      { ...validCreate, title: 'x'.repeat(201) },
      { ...validCreate, description: 'x'.repeat(20001) },
      { ...validCreate, type: 'EPIC' },
      { ...validCreate, priority: 'CRITICAL' },
      { ...validCreate, status: 'DONE' },
      { ...validCreate, dueDate: '2026-02-30' },
      { ...validCreate, dueDate: '2026-2-3' },
      { ...validCreate, estimate: -1 },
      { ...validCreate, estimate: 101 },
      { ...validCreate, estimate: 1.5 },
      { ...validCreate, estimate: '3' },
      { ...validCreate, assigneeId: 'not-a-uuid' },
      { ...validCreate, labelIds: ['not-a-uuid'] },
      { ...validCreate, organizationId: UUID_B },
      { ...validCreate, reporterId: UUID_B },
      { ...validCreate, number: 10 },
      { ...validCreate, deletedAt: '2026-01-01T00:00:00.000Z' },
      { ...validCreate, unknown: true },
    ];
    for (const payload of invalidPayloads) {
      expect(createIssueSchema.safeParse(payload).success, JSON.stringify(payload)).toBe(false);
    }

    expect(
      createIssueSchema.safeParse({
        ...validCreate,
        title: 'x'.repeat(200),
        description: 'x'.repeat(20000),
        dueDate: '2026-02-28',
        estimate: 100,
      }).success,
    ).toBe(true);
  });

  it('validates editable update fields and rejects status or immutable ownership fields', () => {
    expect(
      updateIssueSchema.parse({
        title: '  Renamed  ',
        description: '',
        type: 'TASK',
        priority: 'URGENT',
        assigneeId: null,
        sprintId: null,
        labelIds: [UUID_A, UUID_A],
        dueDate: null,
        estimate: null,
      }),
    ).toEqual({
      title: 'Renamed',
      description: '',
      type: 'TASK',
      priority: 'URGENT',
      assigneeId: null,
      sprintId: null,
      labelIds: [UUID_A],
      dueDate: null,
      estimate: null,
    });
    expect(updateIssueSchema.parse({})).toEqual({});

    for (const forbidden of [
      { status: 'DONE' },
      { reporterId: UUID_A },
      { number: 2 },
      { projectId: UUID_A },
      { organizationId: UUID_A },
      { deletedAt: null },
      { unknown: 'field' },
      { title: '' },
      { estimate: 101 },
      { dueDate: '2026-13-01' },
    ]) {
      expect(updateIssueSchema.safeParse(forbidden).success).toBe(false);
    }

    const patchStatus = updateIssueSchema.safeParse({ status: 'DONE' });
    expect(patchStatus.success).toBe(false);
    if (!patchStatus.success) {
      expect(patchStatus.error.issues[0]?.path).toEqual(['status']);
      expect(patchStatus.error.issues[0]?.message).toContain('POST /api/issues/:id/transitions');
    }
  });

  it('parses strict transition bodies for every status and rejects invalid input', () => {
    for (const toStatus of ['BACKLOG', 'TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE']) {
      expect(transitionIssueSchema.parse({ toStatus })).toEqual({ toStatus });
    }

    for (const invalid of [
      {},
      { toStatus: 'NOPE' },
      { toStatus: 'done' },
      { toStatus: null },
      { toStatus: 'TODO', fromStatus: 'BACKLOG' },
      { toStatus: 'TODO', unknown: true },
      { toStatus: 'TODO', organizationId: UUID_A },
    ]) {
      expect(transitionIssueSchema.safeParse(invalid).success, JSON.stringify(invalid)).toBe(false);
    }
  });

  it('parses list query filters including comma-separated and repeated values', () => {
    expect(issueListQuerySchema.safeParse({}).success).toBe(false);
    expect(issueListQuerySchema.safeParse({ status: 'TODO' }).success).toBe(false);

    const comma = issueListQuerySchema.parse({
      projectId: UUID_A,
      organizationId: UUID_B,
      q: '  login  ',
      status: 'TODO, DONE,TODO',
      priority: 'URGENT',
      type: 'BUG',
      assigneeId: 'unassigned',
      sprintId: 'active',
      labelIds: `${UUID_A}, ${UUID_B},${UUID_A}`,
      sort: 'priority',
      order: 'asc',
      page: '2',
      pageSize: '50',
    });
    expect(comma).toMatchObject({
      projectId: UUID_A,
      organizationId: UUID_B,
      q: 'login',
      status: ['TODO', 'DONE'],
      priority: 'URGENT',
      type: 'BUG',
      assigneeId: 'unassigned',
      sprintId: 'active',
      labelIds: [UUID_A, UUID_B],
      sort: 'priority',
      order: 'asc',
      page: 2,
      pageSize: 50,
    });

    const repeated = issueListQuerySchema.parse({
      organizationId: UUID_A,
      status: ['BACKLOG', 'IN_PROGRESS'],
      labelIds: [UUID_A, UUID_B],
      sprintId: 'none',
      assigneeId: UUID_C,
    });
    expect(repeated.status).toEqual(['BACKLOG', 'IN_PROGRESS']);
    expect(repeated.labelIds).toEqual([UUID_A, UUID_B]);
    expect(repeated.sprintId).toBe('none');
    expect(repeated.assigneeId).toBe(UUID_C);

    for (const invalid of [
      { projectId: 'bad' },
      { projectId: UUID_A, status: 'NOPE' },
      { projectId: UUID_A, status: 'TODO,' },
      { projectId: UUID_A, status: [] },
      { projectId: UUID_A, priority: 'NOPE' },
      { projectId: UUID_A, type: 'NOPE' },
      { projectId: UUID_A, assigneeId: 'nobody' },
      { projectId: UUID_A, sprintId: 'current' },
      { projectId: UUID_A, labelIds: 'bad' },
      { projectId: UUID_A, labelIds: [] },
      { projectId: UUID_A, sort: 'title' },
      { projectId: UUID_A, order: 'up' },
      { projectId: UUID_A, page: '0' },
      { projectId: UUID_A, pageSize: '101' },
      { projectId: UUID_A, q: 'x'.repeat(101) },
      { projectId: UUID_A, unknown: 'x' },
    ]) {
      expect(issueListQuerySchema.safeParse(invalid).success, JSON.stringify(invalid)).toBe(false);
    }
  });

  it('normalizes multi-value filter inputs without hiding non-string values', () => {
    expect(normalizeMultiValueFilter(undefined)).toBeUndefined();
    expect(normalizeMultiValueFilter('A, B')).toEqual(['A', 'B']);
    expect(normalizeMultiValueFilter(['A,B', 'C'])).toEqual(['A', 'B', 'C']);
    expect(normalizeMultiValueFilter(['A', 2])).toEqual(['A', 2]);
    expect(normalizeMultiValueFilter(42)).toBe(42);
  });

  it('validates board, project activity and issue id inputs', () => {
    expect(boardQuerySchema.parse({})).toEqual({});
    expect(boardQuerySchema.parse({ sprint: 'active' })).toEqual({ sprint: 'active' });
    expect(boardQuerySchema.parse({ sprint: 'backlog' })).toEqual({ sprint: 'backlog' });
    expect(boardQuerySchema.parse({ sprint: UUID_A })).toEqual({ sprint: UUID_A });
    for (const invalid of [{ sprint: 'current' }, { sprint: 'bad' }, { unknown: 'x' }]) {
      expect(boardQuerySchema.safeParse(invalid).success).toBe(false);
    }

    expect(projectActivityQuerySchema.parse({ page: '2', pageSize: '100' })).toEqual({
      page: 2,
      pageSize: 100,
    });
    for (const invalid of [{ page: '0' }, { pageSize: '101' }, { unknown: 'x' }]) {
      expect(projectActivityQuerySchema.safeParse(invalid).success).toBe(false);
    }

    expect(issueIdParamsSchema.parse({ id: UUID_A })).toEqual({ id: UUID_A });
    expect(() => issueIdParamsSchema.parse({ id: 'bad' })).toThrow(ZodError);
  });
});

describe('issue priority and transition rules', () => {
  it('orders priority semantically Urgent to Low rather than alphabetically', () => {
    const priorities: IssuePriorityValue[] = ['LOW', 'URGENT', 'MEDIUM', 'HIGH'];
    expect(priorities.sort(compareIssuePriority)).toEqual(['URGENT', 'HIGH', 'MEDIUM', 'LOW']);
    expect(compareIssuePriority('URGENT', 'LOW')).toBeLessThan(0);
    expect(compareIssuePriority('MEDIUM', 'MEDIUM')).toBe(0);
  });

  it('returns allowed transitions from the API matrix and protects the source arrays', () => {
    const expected = {
      BACKLOG: ['TODO'],
      TODO: ['BACKLOG', 'IN_PROGRESS'],
      IN_PROGRESS: ['TODO', 'IN_REVIEW'],
      IN_REVIEW: ['IN_PROGRESS', 'DONE'],
      DONE: ['IN_PROGRESS'],
    } as const;
    for (const [from, allowed] of Object.entries(expected)) {
      expect(getIssueAllowedTransitions(from as keyof typeof expected)).toEqual(allowed);
    }
    const backlog = getIssueAllowedTransitions('BACKLOG');
    backlog.push('DONE');
    expect(getIssueAllowedTransitions('BACKLOG')).toEqual(['TODO']);

    expect(isAllowedIssueTransition('BACKLOG', 'TODO')).toBe(true);
    expect(isAllowedIssueTransition('BACKLOG', 'DONE')).toBe(false);
    expect(isAllowedIssueTransition('IN_REVIEW', 'DONE')).toBe(true);
    expect(isAllowedIssueTransition('DONE', 'TODO')).toBe(false);
    expect(isAllowedIssueTransition('TODO', 'TODO')).toBe(false);
  });

  it('derives issue capabilities from role, membership and archived state', () => {
    expect(getIssueCapabilities('OWNER', false)).toEqual({
      canEdit: true,
      canTransition: true,
      canDelete: true,
      canComment: true,
    });
    expect(getIssueCapabilities('MANAGER', true)).toEqual({
      canEdit: true,
      canTransition: true,
      canDelete: false,
      canComment: true,
    });
    expect(getIssueCapabilities('DEVELOPER', true)).toEqual({
      canEdit: true,
      canTransition: true,
      canDelete: false,
      canComment: true,
    });
    expect(getIssueCapabilities('VIEWER', true)).toEqual({
      canEdit: false,
      canTransition: false,
      canDelete: false,
      canComment: false,
    });
    expect(getIssueCapabilities('OWNER', false, true)).toEqual({
      canEdit: false,
      canTransition: false,
      canDelete: false,
      canComment: false,
    });
    expect(getIssueCapabilities('MANAGER', false)).toEqual({
      canEdit: false,
      canTransition: false,
      canDelete: false,
      canComment: false,
    });
  });

  it('computes overdue flags, empty board shapes and shared type constants', () => {
    const now = new Date('2026-06-15T12:00:00.000Z');
    expect(isIssueOverdue(null, 'TODO', now)).toBe(false);
    expect(isIssueOverdue('2026-06-14', 'TODO', now)).toBe(true);
    expect(isIssueOverdue('2026-06-15', 'TODO', now)).toBe(false);
    expect(isIssueOverdue('2026-06-16', 'TODO', now)).toBe(false);
    expect(isIssueOverdue('2026-01-01', 'DONE', now)).toBe(false);

    expect(createEmptyBoardCounts()).toEqual({
      BACKLOG: 0,
      TODO: 0,
      IN_PROGRESS: 0,
      IN_REVIEW: 0,
      DONE: 0,
    });
    expect(createEmptyBoardColumns()).toEqual({
      BACKLOG: [],
      TODO: [],
      IN_PROGRESS: [],
      IN_REVIEW: [],
      DONE: [],
    });
    expect(BOARD_DONE_LIMIT).toBe(50);
    expect(ACTIVITY_TYPES).toMatchObject({
      ISSUE_CREATED: 'issue_created',
      ISSUE_UPDATED: 'issue_updated',
      ISSUE_DELETED: 'issue_deleted',
      STATUS_CHANGED: 'status_changed',
    });
    expect(NOTIFICATION_TYPES.ISSUE_ASSIGNED).toBe('issue_assigned');
  });
});
