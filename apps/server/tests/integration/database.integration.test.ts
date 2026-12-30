import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  closeTestDatabase,
  getTestDatabaseUrl,
  getTestPrisma,
  resetTestDatabase,
} from './helpers/database.js';

const prisma = getTestPrisma();
const pool = new Pool({ connectionString: getTestDatabaseUrl(), max: 2 });

interface Fixture {
  userId: string;
  organizationId: string;
  projectId: string;
}

async function createFixture(projectKey = 'DEV'): Promise<Fixture> {
  const suffix = randomUUID();
  const user = await prisma.user.create({
    data: {
      id: randomUUID(),
      name: 'Ada Lovelace',
      email: `ada-${suffix}@example.com`,
      passwordHash: 'scrypt$test',
    },
  });
  const organization = await prisma.organization.create({
    data: {
      id: randomUUID(),
      name: 'Analysis Engines',
      slug: `analysis-${suffix}`,
    },
  });
  await prisma.organizationMember.create({
    data: {
      id: randomUUID(),
      organizationId: organization.id,
      userId: user.id,
      role: 'OWNER',
    },
  });
  const project = await prisma.project.create({
    data: {
      id: randomUUID(),
      organizationId: organization.id,
      key: projectKey,
      name: 'Developer Portal',
      createdById: user.id,
    },
  });

  return {
    userId: user.id,
    organizationId: organization.id,
    projectId: project.id,
  };
}

async function expectSqlError(
  sql: string,
  params: unknown[],
  expectedCode: string,
  expectedConstraint: string,
): Promise<void> {
  try {
    await pool.query(sql, params);
  } catch (error) {
    const pgError = error as { code?: string; constraint?: string; message?: string };
    expect(pgError.code).toBe(expectedCode);
    expect(pgError.constraint).toBe(expectedConstraint);
    return;
  }
  throw new Error(
    `Expected SQL error ${expectedCode} (${expectedConstraint}) but the statement succeeded.`,
  );
}

async function insertSprint(
  fixture: Fixture,
  status: 'PLANNED' | 'ACTIVE' | 'COMPLETED',
  options: { startDate?: string; endDate?: string } = {},
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO "Sprint"
       (id, "organizationId", "projectId", name, goal, "startDate", "endDate", status, "createdById", "updatedAt")
     VALUES ($1, $2, $3, 'Sprint 1', '', $4, $5, $6::"SprintStatus", $7, NOW())`,
    [
      id,
      fixture.organizationId,
      fixture.projectId,
      options.startDate ?? '2026-01-05',
      options.endDate ?? '2026-01-19',
      status,
      fixture.userId,
    ],
  );
  return id;
}

async function insertIssue(
  fixture: Fixture,
  options: { number: number; estimate?: number | null },
): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO "Issue"
       (id, "organizationId", "projectId", number, title, type, "reporterId", estimate, "updatedAt")
     VALUES ($1, $2, $3, $4, 'Check constraint issue', 'TASK'::"IssueType", $5, $6, NOW())`,
    [
      id,
      fixture.organizationId,
      fixture.projectId,
      options.number,
      fixture.userId,
      options.estimate ?? null,
    ],
  );
  return id;
}

beforeEach(async () => {
  await resetTestDatabase();
});

afterAll(async () => {
  await pool.end();
  await closeTestDatabase();
});

describe('database schema', () => {
  it('creates every domain table and keeps Prisma migration history', async () => {
    const result = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
    );
    const tables = result.rows.map((row) => row.table_name);

    expect(tables).toEqual(
      expect.arrayContaining([
        'User',
        'Organization',
        'OrganizationMember',
        'RefreshToken',
        'RateLimitBucket',
        'Project',
        'ProjectMember',
        'Label',
        'Issue',
        'IssueLabel',
        'Sprint',
        'SprintSnapshot',
        'Comment',
        'Activity',
        'Notification',
        '_prisma_migrations',
      ]),
    );
    expect(tables).not.toContain('ServicePing');

    const migrations = await pool.query<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM "_prisma_migrations" WHERE finished_at IS NOT NULL',
    );
    expect(migrations.rows[0]?.count).toBeGreaterThanOrEqual(1);
  });

  it('creates the expected indexes including the partial unique active-sprint index', async () => {
    const result = await pool.query<{ indexname: string; indexdef: string }>(
      `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public'`,
    );
    const indexes = new Map(result.rows.map((row) => [row.indexname, row.indexdef]));

    const expectedIndexes = [
      'User_email_key',
      'Organization_slug_key',
      'OrganizationMember_organizationId_userId_key',
      'OrganizationMember_userId_idx',
      'RefreshToken_tokenHash_key',
      'RefreshToken_userId_expiresAt_idx',
      'RefreshToken_familyId_idx',
      'Project_organizationId_key_key',
      'Project_organizationId_status_idx',
      'Project_organizationId_archivedAt_idx',
      'ProjectMember_projectId_userId_key',
      'ProjectMember_userId_idx',
      'Label_organizationId_name_key',
      'Issue_projectId_number_key',
      'Issue_organizationId_status_idx',
      'Issue_projectId_status_idx',
      'Issue_assigneeId_idx',
      'Issue_sprintId_idx',
      'Issue_organizationId_updatedAt_idx',
      'Issue_projectId_deletedAt_idx',
      'IssueLabel_labelId_idx',
      'Sprint_projectId_status_idx',
      'Sprint_one_active_per_project_key',
      'SprintSnapshot_sprintId_snapshotDate_key',
      'Comment_issueId_createdAt_idx',
      'Activity_organizationId_createdAt_idx',
      'Activity_issueId_createdAt_idx',
      'Activity_projectId_createdAt_idx',
      'Activity_actorId_idx',
      'Notification_userId_readAt_createdAt_idx',
      'Notification_userId_createdAt_idx',
      'Notification_organizationId_createdAt_idx',
    ];

    for (const indexName of expectedIndexes) {
      expect(indexes.has(indexName), `missing index ${indexName}`).toBe(true);
    }

    const partialIndex = indexes.get('Sprint_one_active_per_project_key') ?? '';
    expect(partialIndex).toMatch(/UNIQUE/i);
    expect(partialIndex).toMatch(/WHERE/i);
    expect(partialIndex).toMatch(/ACTIVE/);
  });

  it('installs the raw-SQL check constraints', async () => {
    const result = await pool.query<{ conname: string }>(
      `SELECT conname
       FROM pg_constraint
       WHERE contype = 'c' AND connamespace = 'public'::regnamespace`,
    );
    const constraints = result.rows.map((row) => row.conname);

    expect(constraints).toEqual(
      expect.arrayContaining([
        'Project_issueCounter_non_negative',
        'Project_key_format',
        'Project_dates_valid',
        'Label_color_hex',
        'Issue_number_positive',
        'Issue_estimate_range',
        'Sprint_dates_valid',
        'Sprint_committedPoints_non_negative',
        'Sprint_completedPoints_non_negative',
        'SprintSnapshot_points_non_negative',
        'SprintSnapshot_remaining_matches',
        'Comment_body_length',
      ]),
    );
  });
});

describe('test database reset helper', () => {
  it('truncates all domain tables while preserving migration history', async () => {
    const fixture = await createFixture();
    await insertSprint(fixture, 'PLANNED');
    await insertIssue(fixture, { number: 1 });

    const before = await pool.query<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM "_prisma_migrations"',
    );
    expect(before.rows[0]?.count).toBeGreaterThanOrEqual(1);

    await resetTestDatabase();

    const tables = [
      'User',
      'Organization',
      'OrganizationMember',
      'RefreshToken',
      'RateLimitBucket',
      'Project',
      'ProjectMember',
      'Label',
      'Issue',
      'IssueLabel',
      'Sprint',
      'SprintSnapshot',
      'Comment',
      'Activity',
      'Notification',
    ];
    for (const table of tables) {
      const result = await pool.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM "${table}"`,
      );
      expect(result.rows[0]?.count, `${table} should be empty after reset`).toBe(0);
    }

    const after = await pool.query<{ count: number }>(
      'SELECT COUNT(*)::int AS count FROM "_prisma_migrations"',
    );
    expect(after.rows[0]?.count).toBe(before.rows[0]?.count);
  });
});

describe('uniqueness constraints', () => {
  it('rejects duplicate lowercase emails, project keys per org and issue numbers per project', async () => {
    const fixture = await createFixture('DEV');
    const secondOrg = await prisma.organization.create({
      data: { id: randomUUID(), name: 'Second Org', slug: `second-${randomUUID()}` },
    });

    // Same project key in a different organization is allowed.
    await prisma.project.create({
      data: {
        id: randomUUID(),
        organizationId: secondOrg.id,
        key: 'DEV',
        name: 'Another Developer Portal',
        createdById: fixture.userId,
      },
    });

    await expectSqlError(
      `INSERT INTO "Project"
         (id, "organizationId", key, name, "createdById", "updatedAt")
       VALUES ($1, $2, 'DEV', 'Duplicate key', $3, NOW())`,
      [randomUUID(), fixture.organizationId, fixture.userId],
      '23505',
      'Project_organizationId_key_key',
    );

    const existingUser = await prisma.user.findUniqueOrThrow({ where: { id: fixture.userId } });
    await expectSqlError(
      `INSERT INTO "User" (id, name, email, "passwordHash", "updatedAt")
       VALUES ($1, 'Duplicate Email', $2, 'scrypt$test', NOW())`,
      [randomUUID(), existingUser.email],
      '23505',
      'User_email_key',
    );

    await insertIssue(fixture, { number: 1 });
    await expectSqlError(
      `INSERT INTO "Issue"
         (id, "organizationId", "projectId", number, title, type, "reporterId", "updatedAt")
       VALUES ($1, $2, $3, 1, 'Duplicate number', 'TASK'::"IssueType", $4, NOW())`,
      [randomUUID(), fixture.organizationId, fixture.projectId, fixture.userId],
      '23505',
      'Issue_projectId_number_key',
    );

    await prisma.label.create({
      data: {
        id: randomUUID(),
        organizationId: fixture.organizationId,
        name: 'backend',
        color: '#112233',
      },
    });
    await expectSqlError(
      `INSERT INTO "Label" (id, "organizationId", name, color, "updatedAt")
       VALUES ($1, $2, 'backend', '#445566', NOW())`,
      [randomUUID(), fixture.organizationId],
      '23505',
      'Label_organizationId_name_key',
    );
  });
});

describe('sprint and snapshot constraints', () => {
  it('allows at most one ACTIVE sprint per project via the partial unique index', async () => {
    const fixture = await createFixture();
    const otherFixture = await createFixture('OPS');

    const activeSprintId = await insertSprint(fixture, 'ACTIVE');
    await expectSqlError(
      `INSERT INTO "Sprint"
         (id, "organizationId", "projectId", name, goal, "startDate", "endDate", status, "createdById", "updatedAt")
       VALUES ($1, $2, $3, 'Second active', '', '2026-02-01', '2026-02-14', 'ACTIVE'::"SprintStatus", $4, NOW())`,
      [randomUUID(), fixture.organizationId, fixture.projectId, fixture.userId],
      '23505',
      'Sprint_one_active_per_project_key',
    );

    // Planned and completed sprints are not limited; another project can be active.
    await insertSprint(fixture, 'PLANNED');
    await insertSprint(fixture, 'COMPLETED');
    await insertSprint(fixture, 'COMPLETED');
    await insertSprint(otherFixture, 'ACTIVE');

    // Completing the active sprint frees the slot for a new active sprint.
    await pool.query(`UPDATE "Sprint" SET status = 'COMPLETED'::"SprintStatus" WHERE id = $1`, [
      activeSprintId,
    ]);
    await insertSprint(fixture, 'ACTIVE');
  });

  it('rejects invalid sprint dates, negative points and inconsistent snapshots', async () => {
    const fixture = await createFixture();

    await expectSqlError(
      `INSERT INTO "Sprint"
         (id, "organizationId", "projectId", name, goal, "startDate", "endDate", "createdById", "updatedAt")
       VALUES ($1, $2, $3, 'Bad dates', '', '2026-02-10', '2026-02-01', $4, NOW())`,
      [randomUUID(), fixture.organizationId, fixture.projectId, fixture.userId],
      '23514',
      'Sprint_dates_valid',
    );

    const sprintId = await insertSprint(fixture, 'PLANNED');
    await expectSqlError(
      `UPDATE "Sprint" SET "committedPoints" = -1 WHERE id = $1`,
      [sprintId],
      '23514',
      'Sprint_committedPoints_non_negative',
    );
    await expectSqlError(
      `UPDATE "Sprint" SET "completedPoints" = -1 WHERE id = $1`,
      [sprintId],
      '23514',
      'Sprint_completedPoints_non_negative',
    );

    await expectSqlError(
      `INSERT INTO "SprintSnapshot"
         (id, "sprintId", "snapshotDate", "scopePoints", "completedPoints", "remainingPoints")
       VALUES ($1, $2, '2026-01-06', 10, 3, 6)`,
      [randomUUID(), sprintId],
      '23514',
      'SprintSnapshot_remaining_matches',
    );
    await expectSqlError(
      `INSERT INTO "SprintSnapshot"
         (id, "sprintId", "snapshotDate", "scopePoints", "completedPoints", "remainingPoints")
       VALUES ($1, $2, '2026-01-07', -1, 0, -1)`,
      [randomUUID(), sprintId],
      '23514',
      'SprintSnapshot_points_non_negative',
    );

    await pool.query(
      `INSERT INTO "SprintSnapshot"
         (id, "sprintId", "snapshotDate", "scopePoints", "completedPoints", "remainingPoints")
       VALUES ($1, $2, '2026-01-08', 10, 4, 6)`,
      [randomUUID(), sprintId],
    );
    await expectSqlError(
      `INSERT INTO "SprintSnapshot"
         (id, "sprintId", "snapshotDate", "scopePoints", "completedPoints", "remainingPoints")
       VALUES ($1, $2, '2026-01-08', 10, 5, 5)`,
      [randomUUID(), sprintId],
      '23505',
      'SprintSnapshot_sprintId_snapshotDate_key',
    );
  });
});

describe('project, label, issue and comment checks', () => {
  it('rejects invalid project fields', async () => {
    const fixture = await createFixture('DEV');

    await expectSqlError(
      `UPDATE "Project" SET "issueCounter" = -1 WHERE id = $1`,
      [fixture.projectId],
      '23514',
      'Project_issueCounter_non_negative',
    );
    await expectSqlError(
      `UPDATE "Project" SET key = 'dev' WHERE id = $1`,
      [fixture.projectId],
      '23514',
      'Project_key_format',
    );
    await expectSqlError(
      `UPDATE "Project" SET "startDate" = '2026-02-10', "targetDate" = '2026-02-01' WHERE id = $1`,
      [fixture.projectId],
      '23514',
      'Project_dates_valid',
    );
  });

  it('rejects invalid label colors, issue numbers/estimates and comment bodies', async () => {
    const fixture = await createFixture();

    await expectSqlError(
      `INSERT INTO "Label" (id, "organizationId", name, color, "updatedAt")
       VALUES ($1, $2, 'bad-color', 'red', NOW())`,
      [randomUUID(), fixture.organizationId],
      '23514',
      'Label_color_hex',
    );

    await expectSqlError(
      `INSERT INTO "Issue"
         (id, "organizationId", "projectId", number, title, type, "reporterId", "updatedAt")
       VALUES ($1, $2, $3, 0, 'Zero number', 'TASK'::"IssueType", $4, NOW())`,
      [randomUUID(), fixture.organizationId, fixture.projectId, fixture.userId],
      '23514',
      'Issue_number_positive',
    );
    await expectSqlError(
      `INSERT INTO "Issue"
         (id, "organizationId", "projectId", number, title, type, "reporterId", estimate, "updatedAt")
       VALUES ($1, $2, $3, 1, 'Too big', 'TASK'::"IssueType", $4, 101, NOW())`,
      [randomUUID(), fixture.organizationId, fixture.projectId, fixture.userId],
      '23514',
      'Issue_estimate_range',
    );

    const issueId = await insertIssue(fixture, { number: 2, estimate: 0 });
    await expectSqlError(
      `INSERT INTO "Comment" (id, "organizationId", "issueId", "authorId", body)
       VALUES ($1, $2, $3, $4, '')`,
      [randomUUID(), fixture.organizationId, issueId, fixture.userId],
      '23514',
      'Comment_body_length',
    );
    await expectSqlError(
      `INSERT INTO "Comment" (id, "organizationId", "issueId", "authorId", body)
       VALUES ($1, $2, $3, $4, $5)`,
      [randomUUID(), fixture.organizationId, issueId, fixture.userId, 'x'.repeat(5001)],
      '23514',
      'Comment_body_length',
    );
  });

  it('accepts boundary values within the documented constraints', async () => {
    const fixture = await createFixture('OPS');

    // Project dates equal is valid; issue estimates 0..100 are valid.
    await pool.query(
      `UPDATE "Project" SET "startDate" = '2026-03-01', "targetDate" = '2026-03-01' WHERE id = $1`,
      [fixture.projectId],
    );
    await insertIssue(fixture, { number: 1, estimate: 0 });
    await insertIssue(fixture, { number: 2, estimate: 100 });

    // Sprint start == end and zero points are valid.
    const sprintId = await insertSprint(fixture, 'PLANNED', {
      startDate: '2026-03-01',
      endDate: '2026-03-01',
    });
    await pool.query(
      `UPDATE "Sprint" SET "committedPoints" = 0, "completedPoints" = 0 WHERE id = $1`,
      [sprintId],
    );

    // Snapshot with 0/0/0 and 10/10/0 are valid.
    await pool.query(
      `INSERT INTO "SprintSnapshot"
         (id, "sprintId", "snapshotDate", "scopePoints", "completedPoints", "remainingPoints")
       VALUES ($1, $2, '2026-03-01', 0, 0, 0), ($3, $2, '2026-03-02', 10, 10, 0)`,
      [randomUUID(), sprintId, randomUUID()],
    );

    // Comment body length 1 and 5000 are valid.
    const issueId = await insertIssue(fixture, { number: 3, estimate: null });
    await pool.query(
      `INSERT INTO "Comment" (id, "organizationId", "issueId", "authorId", body)
       VALUES ($1, $2, $3, $4, $5), ($6, $2, $3, $4, $7)`,
      [
        randomUUID(),
        fixture.organizationId,
        issueId,
        fixture.userId,
        'a',
        randomUUID(),
        'b'.repeat(5000),
      ],
    );
  });
});
