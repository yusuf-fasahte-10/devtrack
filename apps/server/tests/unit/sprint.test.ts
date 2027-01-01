import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import {
  addUtcDays,
  calculateCompletionPercent,
  calculateSprintBurndown,
  calculateSprintPointTotals,
  calculateVelocity,
  createSprintSchema,
  differenceInUtcDays,
  enumerateUtcDates,
  formatUtcDate,
  getSprintAllowedUpdateFields,
  getTodayUtcDate,
  parseUtcDateOnly,
  sprintIdParamsSchema,
  sprintListQuerySchema,
  updateSprintSchema,
} from '@devtrack/shared/sprints';
import { getSprintCapabilities } from '@devtrack/shared/rbac';

const UUID_A = '550e8400-e29b-41d4-a716-446655440000';
const UUID_B = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';

describe('shared sprint schemas', () => {
  const validCreate = {
    projectId: UUID_A,
    name: 'Sprint 1',
    startDate: '2027-01-01',
    endDate: '2027-01-14',
  };

  it('parses and trims sprint create/update payloads', () => {
    expect(
      createSprintSchema.parse({
        ...validCreate,
        name: '  Sprint One  ',
        goal: '  Ship sprints  ',
      }),
    ).toEqual({
      projectId: UUID_A,
      name: 'Sprint One',
      goal: 'Ship sprints',
      startDate: '2027-01-01',
      endDate: '2027-01-14',
    });

    expect(
      createSprintSchema.parse({
        ...validCreate,
        startDate: '2027-01-14',
        endDate: '2027-01-14',
      }),
    ).toMatchObject({ startDate: '2027-01-14', endDate: '2027-01-14' });

    expect(
      updateSprintSchema.parse({
        name: '  Renamed  ',
        goal: '  New goal  ',
        startDate: '2027-01-02',
        endDate: '2027-01-15',
      }),
    ).toEqual({
      name: 'Renamed',
      goal: 'New goal',
      startDate: '2027-01-02',
      endDate: '2027-01-15',
    });
    expect(updateSprintSchema.parse({})).toEqual({});
  });

  it('rejects invalid dates, invalid ranges, ownership fields and unknown fields', () => {
    const invalidCreate: Record<string, unknown>[] = [
      { ...validCreate, projectId: 'not-a-uuid' },
      { ...validCreate, name: '' },
      { ...validCreate, name: '   ' },
      { ...validCreate, name: 'x'.repeat(101) },
      { ...validCreate, goal: 'x'.repeat(501) },
      { ...validCreate, startDate: '2027-02-30' },
      { ...validCreate, endDate: '2027-1-2' },
      { ...validCreate, startDate: '2027-01-15', endDate: '2027-01-14' },
      { ...validCreate, organizationId: UUID_B },
      { ...validCreate, status: 'ACTIVE' },
      { ...validCreate, createdById: UUID_B },
      { ...validCreate, committedPoints: 10 },
      { ...validCreate, unknown: true },
    ];
    for (const payload of invalidCreate) {
      expect(createSprintSchema.safeParse(payload).success, JSON.stringify(payload)).toBe(false);
    }

    const invalidUpdate: Record<string, unknown>[] = [
      { name: '' },
      { goal: 'x'.repeat(501) },
      { startDate: 'not-a-date' },
      { endDate: '2027-02-30' },
      { startDate: '2027-01-15', endDate: '2027-01-14' },
      { status: 'ACTIVE' },
      { committedPoints: 5 },
      { completedPoints: 5 },
      { projectId: UUID_B },
      { organizationId: UUID_B },
      { unknown: true },
    ];
    for (const payload of invalidUpdate) {
      expect(updateSprintSchema.safeParse(payload).success, JSON.stringify(payload)).toBe(false);
    }
    expect(() => createSprintSchema.parse({ ...validCreate, extra: 1 })).toThrow(ZodError);
  });

  it('validates list status filters and sprint id params strictly', () => {
    expect(sprintListQuerySchema.parse({})).toEqual({});
    expect(sprintListQuerySchema.parse({ status: 'ACTIVE' })).toEqual({ status: 'ACTIVE' });
    for (const value of ['active', 'DONE', 'ACTIVE,PLANNED']) {
      expect(sprintListQuerySchema.safeParse({ status: value }).success).toBe(false);
    }
    expect(sprintListQuerySchema.safeParse({ status: 'ACTIVE', unknown: 'x' }).success).toBe(false);

    expect(sprintIdParamsSchema.parse({ id: UUID_A })).toEqual({ id: UUID_A });
    expect(sprintIdParamsSchema.safeParse({ id: 'not-a-uuid' }).success).toBe(false);
    expect(sprintIdParamsSchema.safeParse({ id: UUID_A, extra: true }).success).toBe(false);
  });

  it('exposes state-specific update field rules', () => {
    expect(getSprintAllowedUpdateFields('PLANNED')).toEqual([
      'name',
      'goal',
      'startDate',
      'endDate',
    ]);
    expect(getSprintAllowedUpdateFields('ACTIVE')).toEqual(['goal', 'endDate']);
    expect(getSprintAllowedUpdateFields('COMPLETED')).toEqual([]);
  });
});

describe('sprint date helpers', () => {
  it('formats, parses, adds and enumerates UTC calendar dates', () => {
    expect(formatUtcDate(new Date('2027-01-01T23:59:59.999Z'))).toBe('2027-01-01');
    expect(formatUtcDate('2027-02-03')).toBe('2027-02-03');
    expect(parseUtcDateOnly('2027-01-01').toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(formatUtcDate(addUtcDays('2027-01-01', 14))).toBe('2027-01-15');
    expect(formatUtcDate(addUtcDays(new Date('2026-12-31T18:00:00.000Z'), 1))).toBe('2027-01-01');
    expect(differenceInUtcDays('2027-01-01', '2027-01-15')).toBe(14);
    expect(enumerateUtcDates('2027-01-01', '2027-01-03')).toEqual([
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
    ]);
    expect(enumerateUtcDates('2027-01-03', '2027-01-01')).toEqual([]);
    expect(getTodayUtcDate(new Date('2027-01-01T00:30:00.000Z'))).toBe('2027-01-01');
  });
});

describe('sprint metric helpers', () => {
  it('calculates point totals and completion percent from current issues', () => {
    expect(
      calculateSprintPointTotals([
        { status: 'TODO', estimate: 5 },
        { status: 'DONE', estimate: 3 },
        { status: 'IN_PROGRESS', estimate: null },
        { status: 'DONE', estimate: undefined },
      ]),
    ).toEqual({ issueCount: 4, doneIssueCount: 2, scopePoints: 8, donePoints: 3 });
    expect(calculateSprintPointTotals([])).toEqual({
      issueCount: 0,
      doneIssueCount: 0,
      scopePoints: 0,
      donePoints: 0,
    });
    expect(calculateCompletionPercent(3, 8)).toBe(38);
    expect(calculateCompletionPercent(10, 5)).toBe(200);
    expect(calculateCompletionPercent(0, 10)).toBe(0);
    expect(calculateCompletionPercent(10, 0)).toBe(0);
  });

  it('calculates velocity over at most six completed sprints with an average', () => {
    expect(calculateVelocity([])).toEqual({
      averageCompletedPoints: 0,
      completedSprintCount: 0,
      sprints: [],
    });
    const sprints = Array.from({ length: 8 }, (_, index) => ({
      id: `sprint-${index}`,
      name: `Sprint ${index}`,
      completedAt: `2026-12-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`,
      completedPoints: index + 1,
    }));
    const velocity = calculateVelocity(sprints);
    expect(velocity.completedSprintCount).toBe(6);
    expect(velocity.sprints.map((sprint) => sprint.id)).toEqual([
      'sprint-0',
      'sprint-1',
      'sprint-2',
      'sprint-3',
      'sprint-4',
      'sprint-5',
    ]);
    expect(velocity.averageCompletedPoints).toBe(3.5);

    const rounded = calculateVelocity([
      { id: 'a', name: 'A', completedAt: '2026-12-01T00:00:00.000Z', completedPoints: 10 },
      { id: 'b', name: 'B', completedAt: '2026-12-02T00:00:00.000Z', completedPoints: 20 },
      { id: 'c', name: 'C', completedAt: '2026-12-03T00:00:00.000Z', completedPoints: 25 },
    ]);
    expect(rounded.averageCompletedPoints).toBe(18.33);
  });

  it('builds an ideal line from baseline at start to zero at end', () => {
    const result = calculateSprintBurndown({
      status: 'PLANNED',
      startDate: '2027-01-01',
      endDate: '2027-01-04',
      completedAt: null,
      committedPoints: 30,
      completedPoints: null,
      snapshots: [
        {
          snapshotDate: '2027-01-01',
          scopePoints: 30,
          completedPoints: 0,
          remainingPoints: 30,
        },
      ],
      current: { scopePoints: 30, completedPoints: 0 },
      now: new Date('2027-01-02T10:00:00.000Z'),
    });
    expect(result.ideal).toEqual([
      { date: '2027-01-01', remainingPoints: 30 },
      { date: '2027-01-02', remainingPoints: 20 },
      { date: '2027-01-03', remainingPoints: 10 },
      { date: '2027-01-04', remainingPoints: 0 },
    ]);
    expect(result.actual).toEqual([]);
  });

  it('uses only persisted snapshots up to today and carries forward gaps', () => {
    const result = calculateSprintBurndown({
      status: 'ACTIVE',
      startDate: '2027-01-01',
      endDate: '2027-01-06',
      completedAt: null,
      committedPoints: 20,
      completedPoints: null,
      snapshots: [
        {
          snapshotDate: '2027-01-01',
          scopePoints: 20,
          completedPoints: 0,
          remainingPoints: 20,
        },
        {
          snapshotDate: '2027-01-03',
          scopePoints: 20,
          completedPoints: 8,
          remainingPoints: 12,
        },
        {
          snapshotDate: '2027-01-05',
          scopePoints: 25,
          completedPoints: 15,
          remainingPoints: 10,
        },
      ],
      current: { scopePoints: 25, completedPoints: 15 },
      now: new Date('2027-01-04T15:00:00.000Z'),
    });
    expect(result).toMatchObject({
      baselinePoints: 20,
      scopePoints: 25,
      completedPoints: 15,
      remainingPoints: 10,
    });
    expect(result.actual).toEqual([
      { date: '2027-01-01', scopePoints: 20, completedPoints: 0, remainingPoints: 20 },
      { date: '2027-01-02', scopePoints: 20, completedPoints: 0, remainingPoints: 20 },
      { date: '2027-01-03', scopePoints: 20, completedPoints: 8, remainingPoints: 12 },
      { date: '2027-01-04', scopePoints: 20, completedPoints: 8, remainingPoints: 12 },
    ]);
    expect(result.actual.some((point) => point.date > '2027-01-04')).toBe(false);
  });

  it('ends completed burndown at the completion date and uses stored final values', () => {
    const result = calculateSprintBurndown({
      status: 'COMPLETED',
      startDate: '2027-01-01',
      endDate: '2027-01-10',
      completedAt: new Date('2027-01-03T12:00:00.000Z'),
      committedPoints: 20,
      completedPoints: 11,
      snapshots: [
        {
          snapshotDate: '2027-01-01',
          scopePoints: 20,
          completedPoints: 0,
          remainingPoints: 20,
        },
        {
          snapshotDate: '2027-01-03',
          scopePoints: 24,
          completedPoints: 11,
          remainingPoints: 13,
        },
        {
          snapshotDate: '2027-01-04',
          scopePoints: 99,
          completedPoints: 99,
          remainingPoints: 0,
        },
      ],
      current: { scopePoints: 5, completedPoints: 5 },
      now: new Date('2027-01-05T00:00:00.000Z'),
    });
    expect(result).toMatchObject({
      baselinePoints: 20,
      scopePoints: 24,
      completedPoints: 11,
      remainingPoints: 13,
    });
    expect(result.actual).toEqual([
      { date: '2027-01-01', scopePoints: 20, completedPoints: 0, remainingPoints: 20 },
      { date: '2027-01-02', scopePoints: 20, completedPoints: 0, remainingPoints: 20 },
      { date: '2027-01-03', scopePoints: 24, completedPoints: 11, remainingPoints: 13 },
    ]);
    expect(result.ideal.at(-1)).toEqual({ date: '2027-01-10', remainingPoints: 0 });
  });
});

describe('sprint RBAC capabilities', () => {
  it('grants lifecycle capabilities only to project managers for editable states', () => {
    expect(getSprintCapabilities('OWNER', false, 'PLANNED')).toEqual({
      canEdit: true,
      canStart: true,
      canComplete: false,
    });
    expect(getSprintCapabilities('ADMIN', false, 'ACTIVE')).toEqual({
      canEdit: true,
      canStart: false,
      canComplete: true,
    });
    expect(getSprintCapabilities('MANAGER', true, 'PLANNED')).toEqual({
      canEdit: true,
      canStart: true,
      canComplete: false,
    });
    expect(getSprintCapabilities('DEVELOPER', true, 'PLANNED')).toEqual({
      canEdit: false,
      canStart: false,
      canComplete: false,
    });
    expect(getSprintCapabilities('VIEWER', true, 'ACTIVE')).toEqual({
      canEdit: false,
      canStart: false,
      canComplete: false,
    });
    for (const status of ['PLANNED', 'ACTIVE', 'COMPLETED'] as const) {
      expect(getSprintCapabilities('OWNER', false, status, true)).toEqual({
        canEdit: false,
        canStart: false,
        canComplete: false,
      });
    }
    expect(getSprintCapabilities('OWNER', false, 'COMPLETED')).toEqual({
      canEdit: false,
      canStart: false,
      canComplete: false,
    });
  });
});
