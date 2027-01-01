import { z } from 'zod';
import { SPRINT_STATUSES, type IssueSummaryDto, type SprintStatusValue } from './issues.js';
import { projectDateSchema } from './projects.js';
import type { SprintCapabilitiesDto } from './rbac.js';

export { SPRINT_STATUSES };
export type { SprintStatusValue };

export const SPRINT_NAME_MAX_LENGTH = 100;
export const SPRINT_GOAL_MAX_LENGTH = 500;
export const VELOCITY_SPRINT_LIMIT = 6;

const uuidSchema = z.uuid({ error: 'Must be a valid UUID.' });

export const sprintNameSchema = z
  .string()
  .trim()
  .min(1, 'Sprint name is required.')
  .max(SPRINT_NAME_MAX_LENGTH, `Sprint name must be at most ${SPRINT_NAME_MAX_LENGTH} characters.`);

export const sprintGoalSchema = z
  .string()
  .trim()
  .max(SPRINT_GOAL_MAX_LENGTH, `Sprint goal must be at most ${SPRINT_GOAL_MAX_LENGTH} characters.`);

function addSprintDateRangeIssue(
  value: { startDate?: string; endDate?: string },
  ctx: z.RefinementCtx,
): void {
  if (value.startDate && value.endDate && value.endDate < value.startDate) {
    ctx.addIssue({
      code: 'custom',
      path: ['endDate'],
      message: 'endDate must be on or after startDate.',
    });
  }
}

export const createSprintSchema = z
  .object({
    projectId: uuidSchema,
    name: sprintNameSchema,
    goal: sprintGoalSchema.optional(),
    startDate: projectDateSchema,
    endDate: projectDateSchema,
  })
  .strict()
  .superRefine(addSprintDateRangeIssue);

export const updateSprintSchema = z
  .object({
    name: sprintNameSchema.optional(),
    goal: sprintGoalSchema.optional(),
    startDate: projectDateSchema.optional(),
    endDate: projectDateSchema.optional(),
  })
  .strict()
  .superRefine(addSprintDateRangeIssue);

export const sprintListQuerySchema = z
  .object({
    status: z.enum(SPRINT_STATUSES).optional(),
  })
  .strict();

export const sprintIdParamsSchema = z
  .object({
    id: uuidSchema,
  })
  .strict();

export type CreateSprintInput = z.infer<typeof createSprintSchema>;
export type UpdateSprintInput = z.infer<typeof updateSprintSchema>;
export type SprintListQuery = z.infer<typeof sprintListQuerySchema>;

export type SprintUpdateField = 'name' | 'goal' | 'startDate' | 'endDate';

export function getSprintAllowedUpdateFields(
  status: SprintStatusValue,
): readonly SprintUpdateField[] {
  if (status === 'PLANNED') {
    return ['name', 'goal', 'startDate', 'endDate'];
  }
  if (status === 'ACTIVE') {
    return ['goal', 'endDate'];
  }
  return [];
}

export interface SprintSummaryDto {
  id: string;
  projectId: string;
  name: string;
  goal: string;
  status: SprintStatusValue;
  startDate: string;
  endDate: string;
  startedAt: string | null;
  completedAt: string | null;
  committedPoints: number | null;
  completedPoints: number | null;
  issueCount: number;
  doneIssueCount: number;
  scopePoints: number;
  donePoints: number;
  completionPercent: number;
}

export interface SprintCreatorDto {
  id: string;
  name: string;
  email: string;
}

export interface SprintVelocitySprintDto {
  id: string;
  name: string;
  completedAt: string;
  completedPoints: number;
}

export interface SprintVelocityDto {
  averageCompletedPoints: number;
  completedSprintCount: number;
  sprints: SprintVelocitySprintDto[];
}

export interface SprintListMetaDto {
  velocity: SprintVelocityDto;
}

export interface SprintBurndownIdealPointDto {
  date: string;
  remainingPoints: number;
}

export interface SprintBurndownActualPointDto {
  date: string;
  scopePoints: number;
  completedPoints: number;
  remainingPoints: number;
}

export interface SprintBurndownDto {
  baselinePoints: number;
  scopePoints: number;
  completedPoints: number;
  remainingPoints: number;
  ideal: SprintBurndownIdealPointDto[];
  actual: SprintBurndownActualPointDto[];
}

export interface SprintDetailDto extends SprintSummaryDto {
  createdBy: SprintCreatorDto;
  issues: IssueSummaryDto[];
  capabilities: SprintCapabilitiesDto;
  burndown: SprintBurndownDto;
}

export interface SprintPointTotals {
  issueCount: number;
  doneIssueCount: number;
  scopePoints: number;
  donePoints: number;
}

export interface SprintSnapshotPointsInput {
  snapshotDate: Date | string;
  scopePoints: number;
  completedPoints: number;
  remainingPoints: number;
}

export interface SprintBurndownInput {
  status: SprintStatusValue;
  startDate: Date | string;
  endDate: Date | string;
  completedAt: Date | string | null;
  committedPoints: number | null;
  completedPoints: number | null;
  snapshots: readonly SprintSnapshotPointsInput[];
  current: {
    scopePoints: number;
    completedPoints: number;
  };
  now?: Date;
}

const MS_PER_DAY = 86_400_000;

export function formatUtcDate(value: Date | string): string {
  if (typeof value === 'string') {
    return value.slice(0, 10);
  }
  return value.toISOString().slice(0, 10);
}

export function parseUtcDateOnly(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

export function addUtcDays(value: Date | string, days: number): Date {
  const date = parseUtcDateOnly(formatUtcDate(value));
  date.setUTCDate(date.getUTCDate() + days);
  return date;
}

export function differenceInUtcDays(start: Date | string, end: Date | string): number {
  const startTime = parseUtcDateOnly(formatUtcDate(start)).getTime();
  const endTime = parseUtcDateOnly(formatUtcDate(end)).getTime();
  return Math.round((endTime - startTime) / MS_PER_DAY);
}

export function enumerateUtcDates(start: Date | string, end: Date | string): string[] {
  const startDate = formatUtcDate(start);
  const endDate = formatUtcDate(end);
  if (startDate > endDate) {
    return [];
  }
  const dates: string[] = [];
  let current = parseUtcDateOnly(startDate);
  const endTimestamp = parseUtcDateOnly(endDate).getTime();
  while (current.getTime() <= endTimestamp) {
    dates.push(formatUtcDate(current));
    current = addUtcDays(current, 1);
  }
  return dates;
}

export function getTodayUtcDate(now: Date = new Date()): string {
  return formatUtcDate(now);
}

export function calculateSprintPointTotals(
  issues: readonly { status: string; estimate: number | null | undefined }[],
): SprintPointTotals {
  let doneIssueCount = 0;
  let scopePoints = 0;
  let donePoints = 0;
  for (const issue of issues) {
    const estimate = issue.estimate ?? 0;
    scopePoints += estimate;
    if (issue.status === 'DONE') {
      doneIssueCount += 1;
      donePoints += estimate;
    }
  }
  return {
    issueCount: issues.length,
    doneIssueCount,
    scopePoints,
    donePoints,
  };
}

export function calculateCompletionPercent(completedPoints: number, scopePoints: number): number {
  if (scopePoints <= 0 || completedPoints <= 0) {
    return 0;
  }
  return Math.round((completedPoints / scopePoints) * 100);
}

export function calculateVelocity(sprints: readonly SprintVelocitySprintDto[]): SprintVelocityDto {
  const selected = sprints.slice(0, VELOCITY_SPRINT_LIMIT);
  const completedSprintCount = selected.length;
  const total = selected.reduce((sum, sprint) => sum + sprint.completedPoints, 0);
  const averageCompletedPoints =
    completedSprintCount === 0 ? 0 : Math.round((total / completedSprintCount) * 100) / 100;
  return {
    averageCompletedPoints,
    completedSprintCount,
    sprints: [...selected],
  };
}

function roundPoints(value: number): number {
  return Math.round(value * 100) / 100;
}

function buildIdealLine(
  startDate: string,
  endDate: string,
  baselinePoints: number,
): SprintBurndownIdealPointDto[] {
  const dates = enumerateUtcDates(startDate, endDate);
  const totalDays = differenceInUtcDays(startDate, endDate);
  return dates.map((date) => {
    const offset = differenceInUtcDays(startDate, date);
    const remainingPoints =
      totalDays <= 0 || offset >= totalDays
        ? 0
        : roundPoints(baselinePoints * (1 - offset / totalDays));
    return { date, remainingPoints };
  });
}

export function calculateSprintBurndown(input: SprintBurndownInput): SprintBurndownDto {
  const startDate = formatUtcDate(input.startDate);
  const endDate = formatUtcDate(input.endDate);
  const today = getTodayUtcDate(input.now ?? new Date());
  const baselinePoints = input.committedPoints ?? 0;
  const completionDate = input.completedAt ? formatUtcDate(input.completedAt) : endDate;
  const actualEndDate =
    input.status === 'COMPLETED' ? (completionDate < today ? completionDate : today) : today;

  const snapshotsByDate = new Map<string, SprintSnapshotPointsInput>();
  for (const snapshot of input.snapshots) {
    const date = formatUtcDate(snapshot.snapshotDate);
    if (date < startDate || date > actualEndDate) {
      continue;
    }
    snapshotsByDate.set(date, snapshot);
  }
  const sortedSnapshots = [...snapshotsByDate.entries()]
    .map(([date, snapshot]) => ({ date, snapshot }))
    .sort((a, b) => a.date.localeCompare(b.date));

  let scopePoints: number;
  let completedPoints: number;
  if (input.status === 'COMPLETED') {
    const finalSnapshot = sortedSnapshots.at(-1)?.snapshot;
    scopePoints = finalSnapshot?.scopePoints ?? baselinePoints;
    completedPoints = input.completedPoints ?? finalSnapshot?.completedPoints ?? 0;
  } else {
    scopePoints = input.current.scopePoints;
    completedPoints = input.current.completedPoints;
  }
  const remainingPoints = Math.max(0, scopePoints - completedPoints);

  const actual: SprintBurndownActualPointDto[] = [];
  if (input.status !== 'PLANNED' && sortedSnapshots.length > 0) {
    const firstDate = sortedSnapshots[0]!.date;
    const lastDate = actualEndDate;
    if (firstDate <= lastDate) {
      let pointer = 0;
      let currentSnapshot = sortedSnapshots[0]!.snapshot;
      for (const date of enumerateUtcDates(firstDate, lastDate)) {
        while (pointer + 1 < sortedSnapshots.length && sortedSnapshots[pointer + 1]!.date <= date) {
          pointer += 1;
          currentSnapshot = sortedSnapshots[pointer]!.snapshot;
        }
        if (sortedSnapshots[pointer]!.date === date) {
          currentSnapshot = sortedSnapshots[pointer]!.snapshot;
        }
        actual.push({
          date,
          scopePoints: currentSnapshot.scopePoints,
          completedPoints: currentSnapshot.completedPoints,
          remainingPoints: currentSnapshot.remainingPoints,
        });
      }
    }
  }

  return {
    baselinePoints,
    scopePoints,
    completedPoints,
    remainingPoints,
    ideal: buildIdealLine(startDate, endDate, baselinePoints),
    actual,
  };
}
