import { randomUUID } from 'node:crypto';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  getIssueAllowedTransitions,
  isAllowedIssueTransition,
  type IssueStatusValue,
} from '@devtrack/shared/issues';
import { createApp } from '../../src/app.js';
import { env, type AppConfig } from '../../src/config/env.js';
import { closeTestDatabase, getTestPrisma, resetTestDatabase } from './helpers/database.js';

const prisma = getTestPrisma();
const silentLogger = pino({ level: 'silent' });
const COOKIE_NAME = env.sessionCookieName;
const STATUSES: readonly IssueStatusValue[] = [
  'BACKLOG',
  'TODO',
  'IN_PROGRESS',
  'IN_REVIEW',
  'DONE',
];

function createTestApp(overrides: Partial<AppConfig> = {}) {
  const config: AppConfig = {
    ...env,
    ...overrides,
    rateLimits: {
      ...env.rateLimits,
      ...(overrides.rateLimits ?? {}),
    },
  };
  return createApp({
    config,
    logger: silentLogger,
    getPrisma: () => prisma,
    checkDatabase: async () => {
      await prisma.$queryRaw`SELECT 1`;
    },
  });
}

function getSetCookie(headers: Record<string, unknown>): string {
  const header = headers['set-cookie'];
  if (Array.isArray(header)) {
    return header.find((value) => String(value).startsWith(`${COOKIE_NAME}=`)) ?? '';
  }
  return typeof header === 'string' ? header : '';
}

function cookiePair(setCookie: string): string {
  return setCookie.split(';')[0] ?? '';
}

interface RegisteredUser {
  response: request.Response;
  cookie: string;
  userId: string;
  name: string;
  email: string;
}

async function registerUser(
  app: ReturnType<typeof createTestApp>,
  input: { name: string; email: string; organizationName?: string },
): Promise<RegisteredUser> {
  const payload: Record<string, unknown> = {
    name: input.name,
    email: input.email,
    password: 'CorrectHorse1',
  };
  if (input.organizationName !== undefined) {
    payload.organizationName = input.organizationName;
  }
  const response = await request(app).post('/api/auth/register').send(payload);
  const setCookie = getSetCookie(response.headers);
  return {
    response,
    cookie: cookiePair(setCookie),
    userId: response.body?.data?.user?.id as string,
    name: input.name,
    email: input.email,
  };
}

interface RoleOrg {
  owner: RegisteredUser;
  admin: RegisteredUser;
  manager: RegisteredUser;
  developer: RegisteredUser;
  viewer: RegisteredUser;
  organizationId: string;
}

async function setupRoleOrg(app: ReturnType<typeof createTestApp>): Promise<RoleOrg> {
  const owner = await registerUser(app, {
    name: 'Owner User',
    email: 'owner@example.com',
    organizationName: 'Transition Org',
  });
  expect(owner.response.status).toBe(201);
  const organizationId = owner.response.body.data.memberships[0].organizationId as string;

  const admin = await registerUser(app, { name: 'Admin User', email: 'admin@example.com' });
  const manager = await registerUser(app, { name: 'Manager User', email: 'manager@example.com' });
  const developer = await registerUser(app, {
    name: 'Developer User',
    email: 'developer@example.com',
  });
  const viewer = await registerUser(app, { name: 'Viewer User', email: 'viewer@example.com' });

  await prisma.organizationMember.createMany({
    data: [
      { organizationId, userId: admin.userId, role: 'ADMIN' },
      { organizationId, userId: manager.userId, role: 'MANAGER' },
      { organizationId, userId: developer.userId, role: 'DEVELOPER' },
      { organizationId, userId: viewer.userId, role: 'VIEWER' },
    ],
  });

  return { owner, admin, manager, developer, viewer, organizationId };
}

async function createOrgMemberWithoutProject(
  app: ReturnType<typeof createTestApp>,
  organizationId: string,
  email = 'orgmember@example.com',
): Promise<RegisteredUser> {
  const user = await registerUser(app, { name: 'Org Member', email });
  await prisma.organizationMember.create({
    data: { organizationId, userId: user.userId, role: 'DEVELOPER' },
  });
  return user;
}

async function setupProject(
  app: ReturnType<typeof createTestApp>,
  owner: RegisteredUser,
  organizationId: string,
  options: {
    key?: string;
    name?: string;
    memberIds?: string[];
    status?: string;
  } = {},
) {
  const response = await request(app)
    .post('/api/projects')
    .set('Cookie', owner.cookie)
    .send({
      organizationId,
      key: options.key ?? 'DEV',
      name: options.name ?? 'Developer Portal',
      status: options.status ?? 'ACTIVE',
      ...(options.memberIds ? { memberIds: options.memberIds } : {}),
    });
  expect(response.status).toBe(201);
  return response.body.data as { id: string; key: string; name: string };
}

function postIssue(
  app: ReturnType<typeof createTestApp>,
  cookie: string,
  body: Record<string, unknown>,
) {
  return request(app).post('/api/issues').set('Cookie', cookie).send(body);
}

function postTransition(
  app: ReturnType<typeof createTestApp>,
  cookie: string,
  issueId: string,
  body: Record<string, unknown>,
) {
  return request(app).post(`/api/issues/${issueId}/transitions`).set('Cookie', cookie).send(body);
}

beforeEach(async () => {
  await resetTestDatabase();
});

afterAll(async () => {
  await closeTestDatabase();
});

describe('issue status transitions', () => {
  it('allows every matrix edge, rejects every disallowed edge without side effects, and keeps same-state no-ops', async () => {
    const app = createTestApp();
    const { owner, developer, organizationId } = await setupRoleOrg(app);
    const project = await setupProject(app, owner, organizationId, {
      memberIds: [developer.userId],
    });
    const fixed = new Date('2026-01-01T00:00:00.000Z');

    type Case = { id: string; from: IssueStatusValue; to: IssueStatusValue };
    const allowedCases: Case[] = [];
    const disallowedCases: Case[] = [];
    const noopCases: Case[] = [];
    const issueRows: Array<{
      id: string;
      organizationId: string;
      projectId: string;
      number: number;
      title: string;
      type: 'TASK';
      status: IssueStatusValue;
      priority: 'MEDIUM';
      reporterId: string;
      completedAt: Date | null;
      createdAt: Date;
      updatedAt: Date;
    }> = [];
    let nextNumber = 1;

    for (const from of STATUSES) {
      for (const to of STATUSES) {
        const id = randomUUID();
        if (from === to) {
          noopCases.push({ id, from, to });
        } else if (isAllowedIssueTransition(from, to)) {
          allowedCases.push({ id, from, to });
        } else {
          disallowedCases.push({ id, from, to });
        }
        issueRows.push({
          id,
          organizationId,
          projectId: project.id,
          number: nextNumber,
          title: `Transition ${from} to ${to}`,
          type: 'TASK',
          status: from,
          priority: 'MEDIUM',
          reporterId: owner.userId,
          completedAt: from === 'DONE' ? fixed : null,
          createdAt: fixed,
          updatedAt: fixed,
        });
        nextNumber += 1;
      }
    }
    await prisma.issue.createMany({ data: issueRows });
    await prisma.project.update({
      where: { id: project.id },
      data: { issueCounter: issueRows.length },
    });

    const startedAt = Date.now();
    for (const testCase of allowedCases) {
      const response = await postTransition(app, developer.cookie, testCase.id, {
        toStatus: testCase.to,
      });
      expect(response.status, `${testCase.from} -> ${testCase.to}`).toBe(200);
      expect(response.body.data).toMatchObject({
        id: testCase.id,
        status: testCase.to,
        allowedTransitions: getIssueAllowedTransitions(testCase.to),
      });
      if (testCase.to === 'DONE') {
        expect(response.body.data.completedAt).toEqual(expect.any(String));
        expect(new Date(response.body.data.completedAt as string).getTime()).toBeGreaterThanOrEqual(
          startedAt,
        );
      } else {
        expect(response.body.data.completedAt).toBeNull();
      }
      expect(new Date(response.body.data.updatedAt as string).getTime()).toBeGreaterThan(
        fixed.getTime(),
      );
    }

    const storedAllowed = await prisma.issue.findMany({
      where: { id: { in: allowedCases.map((testCase) => testCase.id) } },
    });
    const storedAllowedById = new Map(storedAllowed.map((issue) => [issue.id, issue]));
    for (const testCase of allowedCases) {
      const row = storedAllowedById.get(testCase.id);
      expect(row?.status, `${testCase.from} -> ${testCase.to}`).toBe(testCase.to);
      expect(row?.completedAt !== null).toBe(testCase.to === 'DONE');
      expect(row?.updatedAt.getTime()).toBeGreaterThan(fixed.getTime());
    }

    const allowedActivities = await prisma.activity.findMany({
      where: { issueId: { in: allowedCases.map((testCase) => testCase.id) } },
    });
    expect(allowedActivities).toHaveLength(allowedCases.length);
    for (const testCase of allowedCases) {
      const activity = allowedActivities.find((item) => item.issueId === testCase.id);
      expect(activity).toMatchObject({
        type: 'status_changed',
        actorId: developer.userId,
        projectId: project.id,
        organizationId,
        isSeeded: false,
        metadata: { from: testCase.from, to: testCase.to },
      });
    }

    for (const testCase of disallowedCases) {
      const response = await postTransition(app, developer.cookie, testCase.id, {
        toStatus: testCase.to,
      });
      expect(response.status, `${testCase.from} -> ${testCase.to}`).toBe(422);
      expect(response.body.error).toMatchObject({
        code: 'INVALID_TRANSITION',
        message: `Cannot move an issue from ${testCase.from} to ${testCase.to}.`,
        details: {
          from: testCase.from,
          to: testCase.to,
          allowed: getIssueAllowedTransitions(testCase.from),
        },
        requestId: expect.any(String),
      });
      expect(response.headers['x-request-id']).toBe(response.body.error.requestId);
    }

    const storedDisallowed = await prisma.issue.findMany({
      where: { id: { in: disallowedCases.map((testCase) => testCase.id) } },
    });
    const storedDisallowedById = new Map(storedDisallowed.map((issue) => [issue.id, issue]));
    for (const testCase of disallowedCases) {
      const row = storedDisallowedById.get(testCase.id);
      expect(row?.status, `${testCase.from} -> ${testCase.to}`).toBe(testCase.from);
      expect(row?.completedAt?.toISOString() ?? null).toBe(
        testCase.from === 'DONE' ? fixed.toISOString() : null,
      );
      expect(row?.updatedAt.toISOString(), `${testCase.from} -> ${testCase.to}`).toBe(
        fixed.toISOString(),
      );
    }
    expect(
      await prisma.activity.count({
        where: { issueId: { in: disallowedCases.map((testCase) => testCase.id) } },
      }),
    ).toBe(0);

    for (const testCase of noopCases) {
      const response = await postTransition(app, developer.cookie, testCase.id, {
        toStatus: testCase.from,
      });
      expect(response.status, `no-op ${testCase.from}`).toBe(200);
      expect(response.body.data).toMatchObject({
        id: testCase.id,
        status: testCase.from,
        allowedTransitions: getIssueAllowedTransitions(testCase.from),
        updatedAt: fixed.toISOString(),
      });
      expect(response.body.data.completedAt).toBe(
        testCase.from === 'DONE' ? fixed.toISOString() : null,
      );
    }
    expect(
      await prisma.activity.count({
        where: { issueId: { in: noopCases.map((testCase) => testCase.id) } },
      }),
    ).toBe(0);

    const raceId = randomUUID();
    await prisma.issue.create({
      data: {
        id: raceId,
        organizationId,
        projectId: project.id,
        number: nextNumber,
        title: 'Concurrent transition target',
        type: 'TASK',
        status: 'TODO',
        priority: 'MEDIUM',
        reporterId: owner.userId,
        createdAt: fixed,
        updatedAt: fixed,
      },
    });
    const [toProgress, toBacklog] = await Promise.all([
      postTransition(app, developer.cookie, raceId, { toStatus: 'IN_PROGRESS' }),
      postTransition(app, developer.cookie, raceId, { toStatus: 'BACKLOG' }),
    ]);
    expect([toProgress.status, toBacklog.status].sort()).toEqual([200, 422]);
    const winnerStatus: IssueStatusValue = toProgress.status === 200 ? 'IN_PROGRESS' : 'BACKLOG';
    const loser = toProgress.status === 422 ? toProgress : toBacklog;
    const loserTarget: IssueStatusValue = toProgress.status === 422 ? 'IN_PROGRESS' : 'BACKLOG';
    expect(loser.body.error).toMatchObject({
      code: 'INVALID_TRANSITION',
      details: {
        from: winnerStatus,
        to: loserTarget,
        allowed: getIssueAllowedTransitions(winnerStatus),
      },
    });
    const raceRow = await prisma.issue.findUniqueOrThrow({ where: { id: raceId } });
    expect(raceRow.status).toBe(winnerStatus);
    const raceActivities = await prisma.activity.findMany({ where: { issueId: raceId } });
    expect(raceActivities).toHaveLength(1);
    expect(raceActivities[0]).toMatchObject({
      type: 'status_changed',
      actorId: developer.userId,
      metadata: { from: 'TODO', to: winnerStatus },
    });
  }, 300_000);

  it('enforces roles, validation, archived, missing/soft-deleted/cross-tenant issues and PATCH status rejection', async () => {
    const app = createTestApp();
    const { owner, admin, manager, developer, viewer, organizationId } = await setupRoleOrg(app);
    const project = await setupProject(app, owner, organizationId, {
      memberIds: [manager.userId, developer.userId, viewer.userId],
    });
    const outsider = await registerUser(app, {
      name: 'Outsider',
      email: 'transition.outsider@example.com',
      organizationName: 'Other Org',
    });
    const otherOrganizationId = outsider.response.body.data.memberships[0].organizationId as string;
    const otherProject = await setupProject(app, outsider, otherOrganizationId, {
      key: 'OUT',
      name: 'Outsider Project',
    });
    const nonMember = await createOrgMemberWithoutProject(
      app,
      organizationId,
      'transition.detached@example.com',
    );
    const fixed = new Date('2026-01-01T00:00:00.000Z');

    const actorIssues = [
      { actor: owner, key: 'owner' },
      { actor: admin, key: 'admin' },
      { actor: manager, key: 'manager' },
      { actor: developer, key: 'developer' },
    ].map((entry, index) => ({ ...entry, id: randomUUID(), number: index + 1 }));
    await prisma.issue.createMany({
      data: actorIssues.map((entry) => ({
        id: entry.id,
        organizationId,
        projectId: project.id,
        number: entry.number,
        title: `Transition by ${entry.key}`,
        type: 'TASK' as const,
        status: 'BACKLOG' as const,
        priority: 'MEDIUM' as const,
        reporterId: owner.userId,
        createdAt: fixed,
        updatedAt: fixed,
      })),
    });

    for (const entry of actorIssues) {
      const response = await postTransition(app, entry.actor.cookie, entry.id, {
        toStatus: 'TODO',
      });
      expect(response.status, entry.key).toBe(200);
      expect(response.body.data).toMatchObject({ id: entry.id, status: 'TODO' });
      const activity = await prisma.activity.findFirst({ where: { issueId: entry.id } });
      expect(activity).toMatchObject({
        type: 'status_changed',
        actorId: entry.actor.userId,
        metadata: { from: 'BACKLOG', to: 'TODO' },
      });
    }

    await prisma.project.update({
      where: { id: project.id },
      data: { issueCounter: 10 },
    });
    const viewerIssueId = randomUUID();
    await prisma.issue.create({
      data: {
        id: viewerIssueId,
        organizationId,
        projectId: project.id,
        number: 10,
        title: 'Viewer cannot transition',
        type: 'TASK',
        status: 'BACKLOG',
        priority: 'MEDIUM',
        reporterId: owner.userId,
        createdAt: fixed,
        updatedAt: fixed,
      },
    });
    const viewerTransition = await postTransition(app, viewer.cookie, viewerIssueId, {
      toStatus: 'TODO',
    });
    expect(viewerTransition.status).toBe(403);
    expect(viewerTransition.body.error).toMatchObject({
      code: 'FORBIDDEN',
      requestId: expect.any(String),
    });
    expect(viewerTransition.headers['x-request-id']).toBe(viewerTransition.body.error.requestId);
    const viewerStored = await prisma.issue.findUniqueOrThrow({ where: { id: viewerIssueId } });
    expect(viewerStored.status).toBe('BACKLOG');
    expect(await prisma.activity.count({ where: { issueId: viewerIssueId } })).toBe(0);
    const viewerDetail = await request(app)
      .get(`/api/issues/${viewerIssueId}`)
      .set('Cookie', viewer.cookie);
    expect(viewerDetail.status).toBe(200);
    expect(viewerDetail.body.data.capabilities.canTransition).toBe(false);

    const outsiderIssue = await prisma.issue.create({
      data: {
        organizationId: otherOrganizationId,
        projectId: otherProject.id,
        number: 1,
        title: 'Outsider issue',
        type: 'TASK',
        status: 'BACKLOG',
        priority: 'MEDIUM',
        reporterId: outsider.userId,
      },
    });
    for (const [label, actor, issueId] of [
      ['unknown', developer, randomUUID()],
      ['invisible project', nonMember, viewerIssueId],
      ['cross-tenant issue', owner, outsiderIssue.id],
      ['outsider on tenant issue', outsider, viewerIssueId],
    ] as const) {
      const response = await postTransition(app, actor.cookie, issueId, { toStatus: 'TODO' });
      expect(response.status, label).toBe(404);
      expect(response.body.error, label).toMatchObject({
        code: 'NOT_FOUND',
        requestId: expect.any(String),
      });
      expect(response.headers['x-request-id']).toBe(response.body.error.requestId);
    }
    expect(await prisma.activity.count({ where: { issueId: outsiderIssue.id } })).toBe(0);

    const softDeleted = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Soft-deleted transition target',
      type: 'TASK',
      priority: 'LOW',
    });
    expect(softDeleted.status).toBe(201);
    const softDeletedId = softDeleted.body.data.id as string;
    const deleted = await request(app)
      .delete(`/api/issues/${softDeletedId}`)
      .set('Cookie', owner.cookie);
    expect(deleted.status).toBe(204);
    const deletedTransition = await postTransition(app, developer.cookie, softDeletedId, {
      toStatus: 'TODO',
    });
    expect(deletedTransition.status).toBe(404);
    expect(deletedTransition.body.error.code).toBe('NOT_FOUND');
    expect(
      await prisma.activity.count({ where: { issueId: softDeletedId, type: 'status_changed' } }),
    ).toBe(0);

    const viewerActivityBefore = await prisma.activity.count({ where: { issueId: viewerIssueId } });
    const invalidBodies: Record<string, unknown>[] = [
      {},
      { toStatus: 'NOPE' },
      { toStatus: 'done' },
      { toStatus: null },
      { toStatus: 'TODO', fromStatus: 'BACKLOG' },
      { toStatus: 'TODO', unknown: true },
      { toStatus: 'TODO', organizationId },
    ];
    for (const body of invalidBodies) {
      const response = await postTransition(app, developer.cookie, viewerIssueId, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.body.error, JSON.stringify(body)).toMatchObject({
        code: 'VALIDATION_ERROR',
        requestId: expect.any(String),
      });
    }
    const missingBody = await request(app)
      .post(`/api/issues/${viewerIssueId}/transitions`)
      .set('Cookie', developer.cookie);
    expect(missingBody.status).toBe(400);
    expect(missingBody.body.error.code).toBe('VALIDATION_ERROR');
    const invalidId = await postTransition(app, developer.cookie, 'not-a-uuid', {
      toStatus: 'TODO',
    });
    expect(invalidId.status).toBe(400);
    expect(invalidId.body.error.code).toBe('VALIDATION_ERROR');
    const noAuth = await request(app)
      .post(`/api/issues/${viewerIssueId}/transitions`)
      .send({ toStatus: 'TODO' });
    expect(noAuth.status).toBe(401);
    expect(noAuth.body.error.code).toBe('UNAUTHENTICATED');

    const patchStatus = await request(app)
      .patch(`/api/issues/${viewerIssueId}`)
      .set('Cookie', developer.cookie)
      .send({ status: 'DONE' });
    expect(patchStatus.status).toBe(400);
    expect(patchStatus.body.error.code).toBe('VALIDATION_ERROR');
    expect((patchStatus.body.error.details.fieldErrors.status as string[])[0]).toContain(
      'POST /api/issues/:id/transitions',
    );
    expect(await prisma.activity.count({ where: { issueId: viewerIssueId } })).toBe(
      viewerActivityBefore,
    );
    const afterRejectedRequests = await prisma.issue.findUniqueOrThrow({
      where: { id: viewerIssueId },
    });
    expect(afterRejectedRequests.status).toBe('BACKLOG');
    expect(afterRejectedRequests.updatedAt.toISOString()).toBe(fixed.toISOString());

    const archived = await request(app)
      .delete(`/api/projects/${project.id}`)
      .set('Cookie', owner.cookie);
    expect(archived.status).toBe(204);
    const archivedTransition = await postTransition(app, developer.cookie, viewerIssueId, {
      toStatus: 'TODO',
    });
    expect(archivedTransition.status).toBe(409);
    expect(archivedTransition.body.error).toMatchObject({
      code: 'PROJECT_ARCHIVED',
      requestId: expect.any(String),
    });
    const archivedStored = await prisma.issue.findUniqueOrThrow({ where: { id: viewerIssueId } });
    expect(archivedStored.status).toBe('BACKLOG');
    expect(await prisma.activity.count({ where: { issueId: viewerIssueId } })).toBe(
      viewerActivityBefore,
    );
    const archivedDetail = await request(app)
      .get(`/api/issues/${viewerIssueId}`)
      .set('Cookie', developer.cookie);
    expect(archivedDetail.status).toBe(200);
    expect(archivedDetail.body.data.capabilities.canTransition).toBe(false);
  }, 300_000);

  it('reflects transitions in board columns, counts and the Done column', async () => {
    const app = createTestApp();
    const { owner, developer, viewer, organizationId } = await setupRoleOrg(app);
    const project = await setupProject(app, owner, organizationId, {
      memberIds: [developer.userId, viewer.userId],
    });

    const toDone = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Move through to Done',
      type: 'TASK',
      priority: 'HIGH',
      status: 'TODO',
    });
    expect(toDone.status).toBe(201);
    const toDoneId = toDone.body.data.id as string;
    const toTodo = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Move Backlog to Todo',
      type: 'BUG',
      priority: 'LOW',
      status: 'BACKLOG',
    });
    expect(toTodo.status).toBe(201);
    const toTodoId = toTodo.body.data.id as string;

    const initialBoard = await request(app)
      .get(`/api/projects/${project.id}/board`)
      .set('Cookie', viewer.cookie);
    expect(initialBoard.status).toBe(200);
    expect(initialBoard.body.data.meta.counts).toEqual({
      BACKLOG: 1,
      TODO: 1,
      IN_PROGRESS: 0,
      IN_REVIEW: 0,
      DONE: 0,
    });

    for (const toStatus of ['IN_PROGRESS', 'IN_REVIEW', 'DONE'] as const) {
      const response = await postTransition(app, developer.cookie, toDoneId, { toStatus });
      expect(response.status).toBe(200);
      expect(response.body.data.status).toBe(toStatus);
    }
    const toTodoResponse = await postTransition(app, developer.cookie, toTodoId, {
      toStatus: 'TODO',
    });
    expect(toTodoResponse.status).toBe(200);

    const board = await request(app)
      .get(`/api/projects/${project.id}/board`)
      .set('Cookie', viewer.cookie);
    expect(board.status).toBe(200);
    expect(board.body.data.meta.counts).toEqual({
      BACKLOG: 0,
      TODO: 1,
      IN_PROGRESS: 0,
      IN_REVIEW: 0,
      DONE: 1,
    });
    expect(board.body.data.columns.TODO.map((card: { id: string }) => card.id)).toEqual([toTodoId]);
    expect(board.body.data.columns.TODO[0]).toMatchObject({ status: 'TODO' });
    expect(board.body.data.columns.DONE.map((card: { id: string }) => card.id)).toEqual([toDoneId]);
    expect(board.body.data.columns.DONE[0]).toMatchObject({
      status: 'DONE',
      title: 'Move through to Done',
    });
    expect(board.body.data.columns.BACKLOG).toEqual([]);
    expect(board.body.data.columns.IN_PROGRESS).toEqual([]);
    expect(board.body.data.columns.IN_REVIEW).toEqual([]);
  }, 300_000);
});
