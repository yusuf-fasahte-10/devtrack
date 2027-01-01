import {
  calculateSprintPointTotals,
  formatUtcDate,
  type SprintPointTotals,
} from '@devtrack/shared/sprints';
import type { Prisma } from '../generated/prisma/client.js';

export const EMPTY_SPRINT_POINT_TOTALS: SprintPointTotals = {
  issueCount: 0,
  doneIssueCount: 0,
  scopePoints: 0,
  donePoints: 0,
};

/**
 * Current point totals for a sprint from its non-deleted issues. Null
 * estimates count as zero scope and zero completion points.
 */
export async function calculateSprintIssueTotals(
  tx: Prisma.TransactionClient,
  sprintId: string,
): Promise<SprintPointTotals> {
  const issues = await tx.issue.findMany({
    where: { sprintId, deletedAt: null },
    select: { status: true, estimate: true },
  });
  return calculateSprintPointTotals(issues);
}

/**
 * Upsert the UTC-day snapshot for a sprint. Only the row for `now`'s UTC
 * calendar date is touched; past snapshot dates are never rewritten.
 */
export async function upsertSprintSnapshot(
  tx: Prisma.TransactionClient,
  sprintId: string,
  totals: Pick<SprintPointTotals, 'scopePoints' | 'donePoints'>,
  now: Date = new Date(),
): Promise<void> {
  const snapshotDate = new Date(`${formatUtcDate(now)}T00:00:00.000Z`);
  const scopePoints = totals.scopePoints;
  const completedPoints = totals.donePoints;
  const remainingPoints = scopePoints - completedPoints;
  await tx.sprintSnapshot.upsert({
    where: {
      sprintId_snapshotDate: { sprintId, snapshotDate },
    },
    update: {
      scopePoints,
      completedPoints,
      remainingPoints,
      capturedAt: now,
    },
    create: {
      sprintId,
      snapshotDate,
      scopePoints,
      completedPoints,
      remainingPoints,
      capturedAt: now,
    },
  });
}

/**
 * Refresh today's snapshot for every referenced sprint that is currently
 * ACTIVE. Planned and completed sprints are ignored, and missing ids are
 * harmless (for example a cleared sprint assignment).
 */
export async function syncActiveSprintSnapshots(
  tx: Prisma.TransactionClient,
  sprintIds: Array<string | null | undefined>,
  now: Date = new Date(),
): Promise<void> {
  const uniqueIds = [
    ...new Set(sprintIds.filter((id): id is string => typeof id === 'string' && id.length > 0)),
  ];
  if (uniqueIds.length === 0) {
    return;
  }
  const activeSprints = await tx.sprint.findMany({
    where: { id: { in: uniqueIds }, status: 'ACTIVE' },
    select: { id: true },
  });
  for (const sprint of activeSprints) {
    const totals = await calculateSprintIssueTotals(tx, sprint.id);
    await upsertSprintSnapshot(tx, sprint.id, totals, now);
  }
}
