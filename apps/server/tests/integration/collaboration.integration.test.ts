import { randomUUID } from 'node:crypto';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { env, type AppConfig } from '../../src/config/env.js';
import { closeTestDatabase, getTestPrisma, resetTestDatabase } from './helpers/database.js';

const prisma = getTestPrisma();
const silentLogger = pino({ level: 'silent' });
const COOKIE_NAME = env.sessionCookieName;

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
    organizationName: 'Collaboration Org',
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
  expect(response.status, JSON.stringify(response.body)).toBe(201);
  return response.body.data as { id: string; key: string; name: string };
}

function postIssue(
  app: ReturnType<typeof createTestApp>,
  cookie: string,
  body: Record<string, unknown>,
) {
  return request(app).post('/api/issues').set('Cookie', cookie).send(body);
}

async function createDirectUser(name: string, email: string) {
  return prisma.user.create({
    data: {
      id: randomUUID(),
      name,
      email,
      passwordHash: 'not-used-by-tests',
      isDemo: false,
    },
  });
}

async function createForeignIssue(organizationName: string) {
  const userId = randomUUID();
  await prisma.user.create({
    data: {
      id: userId,
      name: `${organizationName} User`,
      email: `${userId}@example.com`,
      passwordHash: 'not-used-by-tests',
    },
  });
  const organization = await prisma.organization.create({
    data: { name: organizationName, slug: `foreign-${randomUUID().slice(0, 8)}` },
  });
  const project = await prisma.project.create({
    data: {
      organizationId: organization.id,
      key: 'OUT',
      name: `${organizationName} Project`,
      status: 'ACTIVE',
      createdById: userId,
    },
  });
  const issue = await prisma.issue.create({
    data: {
      organizationId: organization.id,
      projectId: project.id,
      number: 1,
      title: `${organizationName} issue`,
      type: 'TASK',
      priority: 'LOW',
      reporterId: userId,
    },
  });
  return { organization, project, issue, userId };
}

beforeEach(async () => {
  await resetTestDatabase();
});

afterAll(async () => {
  await closeTestDatabase();
});

describe('issue comments and notifications', () => {
  it('creates comments atomically, lists oldest first, enforces roles and leaves no writes on failure', async () => {
    const app = createTestApp();
    const { owner, admin, manager, developer, viewer, organizationId } = await setupRoleOrg(app);
    const project = await setupProject(app, owner, organizationId, {
      memberIds: [manager.userId, developer.userId, viewer.userId],
    });
    const nonMember = await createOrgMemberWithoutProject(
      app,
      organizationId,
      'collab.detached@example.com',
    );

    const createdIssue = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Discussion target',
      type: 'BUG',
      priority: 'HIGH',
      assigneeId: manager.userId,
    });
    expect(createdIssue.status).toBe(201);
    const issueId = createdIssue.body.data.id as string;

    const seedDate = new Date('2026-01-01T00:00:00.000Z');
    const seededComment = await prisma.comment.create({
      data: {
        organizationId,
        issueId,
        authorId: developer.userId,
        body: 'Earlier sample history',
        isSeeded: true,
        createdAt: seedDate,
      },
    });

    const countState = async () => {
      const [comments, activities, notifications] = await Promise.all([
        prisma.comment.count({ where: { issueId } }),
        prisma.activity.count({ where: { issueId, type: 'comment_added' } }),
        prisma.notification.count({ where: { issueId, type: 'comment_added' } }),
      ]);
      return { comments, activities, notifications };
    };

    const first = await request(app)
      .post(`/api/issues/${issueId}/comments`)
      .set('Cookie', admin.cookie)
      .send({ body: '  <b>First</b> & "quoted"\nsecond line  ' });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.data).toMatchObject({
      id: expect.any(String),
      body: '<b>First</b> & "quoted"\nsecond line',
      isSeeded: false,
      createdAt: expect.any(String),
      author: { id: admin.userId, name: 'Admin User', isDemo: false },
      issueId,
    });
    expect(Object.keys(first.body.data).sort()).toEqual(
      ['author', 'body', 'createdAt', 'id', 'isSeeded', 'issueId'].sort(),
    );

    const firstActivities = await prisma.activity.findMany({
      where: { issueId, type: 'comment_added' },
    });
    expect(firstActivities).toHaveLength(1);
    expect(firstActivities[0]).toMatchObject({
      organizationId,
      projectId: project.id,
      issueId,
      actorId: admin.userId,
      isSeeded: false,
      metadata: {
        identifier: 'DEV-1',
        commentId: first.body.data.id,
        preview: '<b>First</b> & "quoted" second line',
      },
    });
    const firstNotifications = await prisma.notification.findMany({
      where: { issueId, type: 'comment_added' },
    });
    expect(firstNotifications).toHaveLength(2);
    expect(firstNotifications.map((item) => item.userId).sort()).toEqual(
      [developer.userId, manager.userId].sort(),
    );
    for (const notification of firstNotifications) {
      expect(notification).toMatchObject({
        organizationId,
        actorId: admin.userId,
        issueId,
        projectId: project.id,
        type: 'comment_added',
        title: 'New comment on DEV-1',
        isSeeded: false,
        readAt: null,
      });
      expect(notification.body).toContain('Admin User');
      expect(notification.body).toContain('First');
    }

    const second = await request(app)
      .post(`/api/issues/${issueId}/comments`)
      .set('Cookie', developer.cookie)
      .send({ body: 'Second comment' });
    expect(second.status).toBe(201);
    const secondNotifications = await prisma.notification.findMany({
      where: { issueId, type: 'comment_added', body: { contains: 'Second comment' } },
    });
    expect(secondNotifications.map((item) => item.userId).sort()).toEqual(
      [admin.userId, manager.userId].sort(),
    );
    expect(secondNotifications.some((item) => item.userId === developer.userId)).toBe(false);

    const third = await request(app)
      .post(`/api/issues/${issueId}/comments`)
      .set('Cookie', manager.cookie)
      .send({ body: 'Third reply' });
    expect(third.status).toBe(201);
    const thirdNotifications = await prisma.notification.findMany({
      where: { issueId, type: 'comment_added', body: { contains: 'Third reply' } },
    });
    expect(thirdNotifications.map((item) => item.userId).sort()).toEqual(
      [admin.userId, developer.userId].sort(),
    );
    expect(thirdNotifications.some((item) => item.userId === manager.userId)).toBe(false);
    expect(await countState()).toEqual({ comments: 4, activities: 3, notifications: 6 });

    const viewerPost = await request(app)
      .post(`/api/issues/${issueId}/comments`)
      .set('Cookie', viewer.cookie)
      .send({ body: 'Viewer cannot comment' });
    expect(viewerPost.status).toBe(403);
    expect(viewerPost.body.error).toMatchObject({
      code: 'FORBIDDEN',
      requestId: expect.any(String),
    });
    expect(await countState()).toEqual({ comments: 4, activities: 3, notifications: 6 });

    const viewerList = await request(app)
      .get(`/api/issues/${issueId}/comments?page=1&pageSize=2`)
      .set('Cookie', viewer.cookie);
    expect(viewerList.status).toBe(200);
    expect(viewerList.body.meta).toEqual({ page: 1, pageSize: 2, total: 4, totalPages: 2 });
    expect(viewerList.body.data).toHaveLength(2);
    expect(viewerList.body.data[0]).toMatchObject({
      id: seededComment.id,
      body: 'Earlier sample history',
      isSeeded: true,
      issueId,
      author: { id: developer.userId, name: 'Developer User', isDemo: false },
    });
    expect(viewerList.body.data[1]).toMatchObject({
      id: first.body.data.id,
      body: '<b>First</b> & "quoted"\nsecond line',
      isSeeded: false,
    });
    expect(
      new Date(viewerList.body.data[0].createdAt).getTime() <=
        new Date(viewerList.body.data[1].createdAt).getTime(),
    ).toBe(true);

    const pageTwo = await request(app)
      .get(`/api/issues/${issueId}/comments?page=2&pageSize=2`)
      .set('Cookie', viewer.cookie);
    expect(pageTwo.status).toBe(200);
    expect(pageTwo.body.meta).toEqual({ page: 2, pageSize: 2, total: 4, totalPages: 2 });
    expect(pageTwo.body.data.map((item: { id: string }) => item.id)).toEqual([
      second.body.data.id,
      third.body.data.id,
    ]);
    const pageThree = await request(app)
      .get(`/api/issues/${issueId}/comments?page=3&pageSize=2`)
      .set('Cookie', viewer.cookie);
    expect(pageThree.status).toBe(200);
    expect(pageThree.body.data).toEqual([]);
    expect(pageThree.body.meta).toEqual({ page: 3, pageSize: 2, total: 4, totalPages: 2 });

    const nonMemberGet = await request(app)
      .get(`/api/issues/${issueId}/comments`)
      .set('Cookie', nonMember.cookie);
    expect(nonMemberGet.status).toBe(404);
    expect(nonMemberGet.body.error.code).toBe('NOT_FOUND');
    const nonMemberPost = await request(app)
      .post(`/api/issues/${issueId}/comments`)
      .set('Cookie', nonMember.cookie)
      .send({ body: 'Invisible project' });
    expect(nonMemberPost.status).toBe(404);
    expect(nonMemberPost.body.error.code).toBe('NOT_FOUND');

    const foreign = await createForeignIssue('Foreign Tenant');
    const crossTenantGet = await request(app)
      .get(`/api/issues/${foreign.issue.id}/comments`)
      .set('Cookie', owner.cookie);
    expect(crossTenantGet.status).toBe(404);
    expect(crossTenantGet.body.error.code).toBe('NOT_FOUND');
    const crossTenantPost = await request(app)
      .post(`/api/issues/${foreign.issue.id}/comments`)
      .set('Cookie', owner.cookie)
      .send({ body: 'Cross tenant write' });
    expect(crossTenantPost.status).toBe(404);
    expect(crossTenantPost.body.error.code).toBe('NOT_FOUND');

    const missingId = randomUUID();
    const missingGet = await request(app)
      .get(`/api/issues/${missingId}/comments`)
      .set('Cookie', developer.cookie);
    expect(missingGet.status).toBe(404);
    const missingPost = await request(app)
      .post(`/api/issues/${missingId}/comments`)
      .set('Cookie', developer.cookie)
      .send({ body: 'Missing issue' });
    expect(missingPost.status).toBe(404);

    const softDeletedIssue = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Soft-deleted comments target',
      type: 'TASK',
      priority: 'LOW',
    });
    expect(softDeletedIssue.status).toBe(201);
    const softDeletedId = softDeletedIssue.body.data.id as string;
    await prisma.issue.update({ where: { id: softDeletedId }, data: { deletedAt: new Date() } });
    const softDeletedGet = await request(app)
      .get(`/api/issues/${softDeletedId}/comments`)
      .set('Cookie', developer.cookie);
    expect(softDeletedGet.status).toBe(404);
    const softDeletedPost = await request(app)
      .post(`/api/issues/${softDeletedId}/comments`)
      .set('Cookie', developer.cookie)
      .send({ body: 'Deleted issue' });
    expect(softDeletedPost.status).toBe(404);
    expect(
      await prisma.comment.count({
        where: { issueId: { in: [foreign.issue.id, softDeletedId, missingId] } },
      }),
    ).toBe(0);

    const beforeInvalid = await countState();
    const invalidBodies: Record<string, unknown>[] = [
      {},
      { body: '   ' },
      { body: 'x'.repeat(5001) },
      { body: 42 },
      { body: 'ok', unknown: true },
      { body: 'ok', authorId: developer.userId },
    ];
    for (const body of invalidBodies) {
      const response = await request(app)
        .post(`/api/issues/${issueId}/comments`)
        .set('Cookie', developer.cookie)
        .send(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.body.error, JSON.stringify(body)).toMatchObject({
        code: 'VALIDATION_ERROR',
        requestId: expect.any(String),
      });
      expect(response.headers['x-request-id']).toBe(response.body.error.requestId);
    }
    const missingBody = await request(app)
      .post(`/api/issues/${issueId}/comments`)
      .set('Cookie', developer.cookie);
    expect(missingBody.status).toBe(400);
    expect(missingBody.body.error.code).toBe('VALIDATION_ERROR');
    expect(await countState()).toEqual(beforeInvalid);

    const invalidUuid = await request(app)
      .post('/api/issues/not-a-uuid/comments')
      .set('Cookie', developer.cookie)
      .send({ body: 'Bad id' });
    expect(invalidUuid.status).toBe(400);
    expect(invalidUuid.body.error.code).toBe('VALIDATION_ERROR');
    const noAuthGet = await request(app).get(`/api/issues/${issueId}/comments`);
    expect(noAuthGet.status).toBe(401);
    expect(noAuthGet.body.error.code).toBe('UNAUTHENTICATED');
    const noAuthPost = await request(app)
      .post(`/api/issues/${issueId}/comments`)
      .send({ body: 'No session' });
    expect(noAuthPost.status).toBe(401);
    expect(noAuthPost.body.error.code).toBe('UNAUTHENTICATED');

    const archived = await request(app)
      .delete(`/api/projects/${project.id}`)
      .set('Cookie', owner.cookie);
    expect(archived.status).toBe(204);
    const archivedPost = await request(app)
      .post(`/api/issues/${issueId}/comments`)
      .set('Cookie', developer.cookie)
      .send({ body: 'Archived project comment' });
    expect(archivedPost.status).toBe(409);
    expect(archivedPost.body.error).toMatchObject({
      code: 'PROJECT_ARCHIVED',
      requestId: expect.any(String),
    });
    expect(archivedPost.headers['x-request-id']).toBe(archivedPost.body.error.requestId);
    expect(await countState()).toEqual(beforeInvalid);
    const archivedList = await request(app)
      .get(`/api/issues/${issueId}/comments`)
      .set('Cookie', viewer.cookie);
    expect(archivedList.status).toBe(200);
    expect(archivedList.body.meta.total).toBe(4);
  }, 420_000);

  it('lists issue activity newest first with pagination, seeded flags, actor/issue context and access checks', async () => {
    const app = createTestApp();
    const { owner, admin, developer, viewer, organizationId } = await setupRoleOrg(app);
    const project = await setupProject(app, owner, organizationId, {
      memberIds: [developer.userId, viewer.userId],
    });
    const nonMember = await createOrgMemberWithoutProject(
      app,
      organizationId,
      'activity.detached@example.com',
    );
    const fixed = new Date('2026-01-01T00:00:00.000Z');
    const issueId = randomUUID();
    await prisma.issue.create({
      data: {
        id: issueId,
        organizationId,
        projectId: project.id,
        number: 1,
        title: 'Activity target',
        type: 'BUG',
        priority: 'HIGH',
        reporterId: developer.userId,
        createdAt: fixed,
        updatedAt: fixed,
      },
    });
    await prisma.issue.create({
      data: {
        organizationId,
        projectId: project.id,
        number: 2,
        title: 'Other issue in project',
        type: 'TASK',
        priority: 'LOW',
        reporterId: owner.userId,
        createdAt: fixed,
        updatedAt: fixed,
      },
    });
    const otherIssue = await prisma.issue.findFirstOrThrow({
      where: { projectId: project.id, number: 2 },
    });
    await prisma.issue.create({
      data: {
        organizationId,
        projectId: project.id,
        number: 3,
        title: 'Soft-deleted activity target',
        type: 'TASK',
        priority: 'LOW',
        reporterId: owner.userId,
        deletedAt: new Date('2026-01-02T00:00:00.000Z'),
        createdAt: fixed,
        updatedAt: fixed,
      },
    });

    const ids = {
      old: '00000000-0000-4000-8000-000000000001',
      tieLow: '00000000-0000-4000-8000-000000000002',
      tieHigh: '00000000-0000-4000-8000-000000000003',
      newest: '00000000-0000-4000-8000-000000000004',
      other: '00000000-0000-4000-8000-000000000005',
    };
    await prisma.activity.createMany({
      data: [
        {
          id: ids.old,
          organizationId,
          projectId: project.id,
          issueId,
          actorId: owner.userId,
          type: 'issue_created',
          metadata: { identifier: 'DEV-1', title: 'Activity target' },
          isSeeded: true,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
        },
        {
          id: ids.tieLow,
          organizationId,
          projectId: project.id,
          issueId,
          actorId: null,
          type: 'issue_updated',
          metadata: { identifier: 'DEV-1', changes: {} },
          isSeeded: false,
          createdAt: new Date('2026-01-02T00:00:00.000Z'),
        },
        {
          id: ids.tieHigh,
          organizationId,
          projectId: project.id,
          issueId,
          actorId: developer.userId,
          type: 'status_changed',
          metadata: { from: 'TODO', to: 'IN_PROGRESS' },
          isSeeded: false,
          createdAt: new Date('2026-01-02T00:00:00.000Z'),
        },
        {
          id: ids.newest,
          organizationId,
          projectId: project.id,
          issueId,
          actorId: admin.userId,
          type: 'comment_added',
          metadata: { identifier: 'DEV-1', commentId: randomUUID(), preview: 'hi' },
          isSeeded: false,
          createdAt: new Date('2026-01-03T00:00:00.000Z'),
        },
        {
          id: ids.other,
          organizationId,
          projectId: project.id,
          issueId: otherIssue.id,
          actorId: owner.userId,
          type: 'issue_created',
          metadata: { identifier: 'DEV-2', title: 'Other issue in project' },
          isSeeded: false,
          createdAt: new Date('2025-12-31T00:00:00.000Z'),
        },
      ],
    });

    const pageOne = await request(app)
      .get(`/api/issues/${issueId}/activity?page=1&pageSize=2`)
      .set('Cookie', viewer.cookie);
    expect(pageOne.status).toBe(200);
    expect(pageOne.body.meta).toEqual({ page: 1, pageSize: 2, total: 4, totalPages: 2 });
    expect(pageOne.body.data.map((item: { id: string }) => item.id)).toEqual([
      ids.newest,
      ids.tieHigh,
    ]);
    expect(Object.keys(pageOne.body.data[0]).sort()).toEqual(
      ['actor', 'createdAt', 'id', 'isSeeded', 'issue', 'metadata', 'type'].sort(),
    );
    expect(pageOne.body.data[0]).toMatchObject({
      id: ids.newest,
      type: 'comment_added',
      metadata: { identifier: 'DEV-1', preview: 'hi' },
      isSeeded: false,
      createdAt: '2026-01-03T00:00:00.000Z',
      actor: { id: admin.userId, name: 'Admin User' },
      issue: { id: issueId, identifier: 'DEV-1', title: 'Activity target' },
    });

    const pageTwo = await request(app)
      .get(`/api/issues/${issueId}/activity?page=2&pageSize=2`)
      .set('Cookie', viewer.cookie);
    expect(pageTwo.status).toBe(200);
    expect(pageTwo.body.meta).toEqual({ page: 2, pageSize: 2, total: 4, totalPages: 2 });
    expect(pageTwo.body.data.map((item: { id: string }) => item.id)).toEqual([ids.tieLow, ids.old]);
    expect(pageTwo.body.data[0].actor).toBeNull();
    expect(pageTwo.body.data[0].isSeeded).toBe(false);
    expect(pageTwo.body.data[1]).toMatchObject({
      id: ids.old,
      type: 'issue_created',
      metadata: { identifier: 'DEV-1', title: 'Activity target' },
      isSeeded: true,
      actor: { id: owner.userId, name: 'Owner User' },
    });

    const pageThree = await request(app)
      .get(`/api/issues/${issueId}/activity?page=3&pageSize=2`)
      .set('Cookie', viewer.cookie);
    expect(pageThree.status).toBe(200);
    expect(pageThree.body.data).toEqual([]);
    expect(pageThree.body.meta).toEqual({ page: 3, pageSize: 2, total: 4, totalPages: 2 });

    const projectActivity = await request(app)
      .get(`/api/projects/${project.id}/activity?page=1&pageSize=10`)
      .set('Cookie', viewer.cookie);
    expect(projectActivity.status).toBe(200);
    expect(projectActivity.body.meta.total).toBe(5);
    expect(projectActivity.body.data.map((item: { id: string }) => item.id)).toEqual([
      ids.newest,
      ids.tieHigh,
      ids.tieLow,
      ids.old,
      ids.other,
    ]);

    const nonMemberGet = await request(app)
      .get(`/api/issues/${issueId}/activity`)
      .set('Cookie', nonMember.cookie);
    expect(nonMemberGet.status).toBe(404);
    const foreign = await createForeignIssue('Foreign Activity Tenant');
    const crossTenant = await request(app)
      .get(`/api/issues/${foreign.issue.id}/activity`)
      .set('Cookie', owner.cookie);
    expect(crossTenant.status).toBe(404);
    const softDeleted = await prisma.issue.findFirstOrThrow({
      where: { projectId: project.id, number: 3 },
    });
    const softDeletedGet = await request(app)
      .get(`/api/issues/${softDeleted.id}/activity`)
      .set('Cookie', developer.cookie);
    expect(softDeletedGet.status).toBe(404);
    const missingGet = await request(app)
      .get(`/api/issues/${randomUUID()}/activity`)
      .set('Cookie', developer.cookie);
    expect(missingGet.status).toBe(404);
    const noAuth = await request(app).get(`/api/issues/${issueId}/activity`);
    expect(noAuth.status).toBe(401);
    const invalidUuid = await request(app)
      .get('/api/issues/not-a-uuid/activity')
      .set('Cookie', viewer.cookie);
    expect(invalidUuid.status).toBe(400);
    const invalidQuery = await request(app)
      .get(`/api/issues/${issueId}/activity?pageSize=101`)
      .set('Cookie', viewer.cookie);
    expect(invalidQuery.status).toBe(400);
    expect(invalidQuery.body.error.code).toBe('VALIDATION_ERROR');

    const liveComment = await request(app)
      .post(`/api/issues/${issueId}/comments`)
      .set('Cookie', developer.cookie)
      .send({ body: 'Live timeline comment' });
    expect(liveComment.status).toBe(201);
    const liveTimeline = await request(app)
      .get(`/api/issues/${issueId}/activity?page=1&pageSize=1`)
      .set('Cookie', viewer.cookie);
    expect(liveTimeline.status).toBe(200);
    expect(liveTimeline.body.meta).toEqual({ page: 1, pageSize: 1, total: 5, totalPages: 5 });
    expect(liveTimeline.body.data[0]).toMatchObject({
      type: 'comment_added',
      isSeeded: false,
      actor: { id: developer.userId, name: 'Developer User' },
      issue: { id: issueId, identifier: 'DEV-1', title: 'Activity target' },
      metadata: {
        identifier: 'DEV-1',
        commentId: liveComment.body.data.id,
        preview: 'Live timeline comment',
      },
    });
  }, 420_000);

  it('scopes notification lists, reads and read-all to the recipient with unread metadata', async () => {
    const app = createTestApp();
    const caller = await registerUser(app, {
      name: 'Notification Caller',
      email: 'notif.caller@example.com',
      organizationName: 'Notification Org',
    });
    expect(caller.response.status).toBe(201);
    const organizationA = caller.response.body.data.memberships[0].organizationId as string;

    const otherUser = await createDirectUser('Other Recipient', 'notif.other@example.com');
    await prisma.organizationMember.create({
      data: { organizationId: organizationA, userId: otherUser.id, role: 'DEVELOPER' },
    });
    const organizationB = await prisma.organization.create({
      data: { name: 'Second Notification Org', slug: `notif-second-${randomUUID().slice(0, 8)}` },
    });
    await prisma.organizationMember.create({
      data: { organizationId: organizationB.id, userId: caller.userId, role: 'VIEWER' },
    });
    const project = await prisma.project.create({
      data: {
        organizationId: organizationA,
        key: 'DEV',
        name: 'Developer Portal',
        status: 'ACTIVE',
        createdById: caller.userId,
      },
    });
    const issue = await prisma.issue.create({
      data: {
        organizationId: organizationA,
        projectId: project.id,
        number: 1,
        title: 'Notification issue',
        type: 'BUG',
        priority: 'HIGH',
        reporterId: caller.userId,
      },
    });

    const fixedReadAt = new Date('2026-01-10T00:00:00.000Z');
    const notifications = {
      first: randomUUID(),
      read: randomUUID(),
      secondOrg: randomUUID(),
      orgAUnread: randomUUID(),
      secondOrgUnread: randomUUID(),
      otherUser: randomUUID(),
    };
    await prisma.notification.createMany({
      data: [
        {
          id: notifications.first,
          organizationId: organizationA,
          userId: caller.userId,
          actorId: otherUser.id,
          issueId: issue.id,
          projectId: project.id,
          type: 'comment_added',
          title: 'First notification',
          body: 'First body',
          isSeeded: false,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
        },
        {
          id: notifications.read,
          organizationId: organizationA,
          userId: caller.userId,
          type: 'comment_added',
          title: 'Already read notification',
          body: 'Read body',
          isSeeded: true,
          readAt: fixedReadAt,
          createdAt: new Date('2026-01-02T00:00:00.000Z'),
        },
        {
          id: notifications.secondOrg,
          organizationId: organizationB.id,
          userId: caller.userId,
          type: 'issue_assigned',
          title: 'Second org notification',
          body: 'Second org body',
          isSeeded: false,
          createdAt: new Date('2026-01-03T00:00:00.000Z'),
        },
        {
          id: notifications.orgAUnread,
          organizationId: organizationA,
          userId: caller.userId,
          actorId: otherUser.id,
          issueId: issue.id,
          projectId: project.id,
          type: 'comment_added',
          title: 'Fourth notification',
          body: 'Fourth body',
          isSeeded: false,
          createdAt: new Date('2026-01-04T00:00:00.000Z'),
        },
        {
          id: notifications.secondOrgUnread,
          organizationId: organizationB.id,
          userId: caller.userId,
          type: 'comment_added',
          title: 'Fifth notification',
          body: 'Fifth body',
          isSeeded: false,
          createdAt: new Date('2026-01-05T00:00:00.000Z'),
        },
        {
          id: notifications.otherUser,
          organizationId: organizationA,
          userId: otherUser.id,
          actorId: caller.userId,
          type: 'issue_assigned',
          title: 'Other user notification',
          body: 'Other user body',
          isSeeded: false,
          createdAt: new Date('2026-01-06T00:00:00.000Z'),
        },
      ],
    });

    const list = await request(app).get('/api/notifications').set('Cookie', caller.cookie);
    expect(list.status).toBe(200);
    expect(list.body.meta).toEqual({
      page: 1,
      pageSize: 20,
      total: 5,
      totalPages: 1,
      unreadCount: 4,
    });
    expect(list.body.data.map((item: { id: string }) => item.id)).toEqual([
      notifications.secondOrgUnread,
      notifications.orgAUnread,
      notifications.secondOrg,
      notifications.read,
      notifications.first,
    ]);
    expect(list.body.data.some((item: { id: string }) => item.id === notifications.otherUser)).toBe(
      false,
    );
    expect(Object.keys(list.body.data[0]).sort()).toEqual(
      [
        'actor',
        'body',
        'createdAt',
        'id',
        'isSeeded',
        'issue',
        'organizationId',
        'project',
        'readAt',
        'title',
        'type',
      ].sort(),
    );
    const linked = list.body.data.find(
      (item: { id: string }) => item.id === notifications.orgAUnread,
    );
    expect(linked).toMatchObject({
      id: notifications.orgAUnread,
      type: 'comment_added',
      title: 'Fourth notification',
      body: 'Fourth body',
      readAt: null,
      isSeeded: false,
      createdAt: '2026-01-04T00:00:00.000Z',
      organizationId: organizationA,
      actor: { id: otherUser.id, name: 'Other Recipient' },
      issue: { id: issue.id, identifier: 'DEV-1', title: 'Notification issue' },
      project: { id: project.id, key: 'DEV', name: 'Developer Portal' },
    });
    const unlinked = list.body.data.find(
      (item: { id: string }) => item.id === notifications.secondOrg,
    );
    expect(unlinked).toMatchObject({
      actor: null,
      issue: null,
      project: null,
      organizationId: organizationB.id,
    });
    const alreadyRead = list.body.data.find(
      (item: { id: string }) => item.id === notifications.read,
    );
    expect(alreadyRead).toMatchObject({
      isSeeded: true,
      readAt: fixedReadAt.toISOString(),
    });

    const unreadOnly = await request(app)
      .get('/api/notifications?unreadOnly=true')
      .set('Cookie', caller.cookie);
    expect(unreadOnly.status).toBe(200);
    expect(unreadOnly.body.meta.total).toBe(4);
    expect(unreadOnly.body.meta.unreadCount).toBe(4);
    expect(unreadOnly.body.data.map((item: { id: string }) => item.id)).toEqual([
      notifications.secondOrgUnread,
      notifications.orgAUnread,
      notifications.secondOrg,
      notifications.first,
    ]);
    expect(
      unreadOnly.body.data.every((item: { readAt: string | null }) => item.readAt === null),
    ).toBe(true);

    const orgFilter = await request(app)
      .get(`/api/notifications?organizationId=${organizationA}`)
      .set('Cookie', caller.cookie);
    expect(orgFilter.status).toBe(200);
    expect(orgFilter.body.meta).toMatchObject({ total: 3, totalPages: 1, unreadCount: 4 });
    expect(orgFilter.body.data.map((item: { id: string }) => item.id)).toEqual([
      notifications.orgAUnread,
      notifications.read,
      notifications.first,
    ]);
    expect(
      orgFilter.body.data.every(
        (item: { organizationId: string }) => item.organizationId === organizationA,
      ),
    ).toBe(true);

    const pageTwo = await request(app)
      .get('/api/notifications?page=2&pageSize=2')
      .set('Cookie', caller.cookie);
    expect(pageTwo.status).toBe(200);
    expect(pageTwo.body.meta).toEqual({
      page: 2,
      pageSize: 2,
      total: 5,
      totalPages: 3,
      unreadCount: 4,
    });
    expect(pageTwo.body.data.map((item: { id: string }) => item.id)).toEqual([
      notifications.secondOrg,
      notifications.read,
    ]);
    const pageFour = await request(app)
      .get('/api/notifications?page=4&pageSize=2')
      .set('Cookie', caller.cookie);
    expect(pageFour.status).toBe(200);
    expect(pageFour.body.data).toEqual([]);
    expect(pageFour.body.meta.page).toBe(4);
    expect(pageFour.body.meta.totalPages).toBe(3);

    const unreadCount = await request(app)
      .get('/api/notifications/unread-count')
      .set('Cookie', caller.cookie);
    expect(unreadCount.status).toBe(200);
    expect(unreadCount.body).toEqual({ data: { unreadCount: 4 } });

    const markRead = await request(app)
      .patch(`/api/notifications/${notifications.secondOrg}/read`)
      .set('Cookie', caller.cookie);
    expect(markRead.status).toBe(200);
    expect(markRead.body.data).toMatchObject({
      id: notifications.secondOrg,
      readAt: expect.any(String),
    });
    const firstReadAt = markRead.body.data.readAt as string;
    const markReadAgain = await request(app)
      .patch(`/api/notifications/${notifications.secondOrg}/read`)
      .set('Cookie', caller.cookie);
    expect(markReadAgain.status).toBe(200);
    expect(markReadAgain.body.data.readAt).toBe(firstReadAt);
    const storedMarked = await prisma.notification.findUniqueOrThrow({
      where: { id: notifications.secondOrg },
    });
    expect(storedMarked.readAt?.toISOString()).toBe(firstReadAt);
    const unreadCountAfterOne = await request(app)
      .get('/api/notifications/unread-count')
      .set('Cookie', caller.cookie);
    expect(unreadCountAfterOne.body).toEqual({ data: { unreadCount: 3 } });

    const crossUserRead = await request(app)
      .patch(`/api/notifications/${notifications.otherUser}/read`)
      .set('Cookie', caller.cookie);
    expect(crossUserRead.status).toBe(404);
    expect(crossUserRead.body.error).toMatchObject({
      code: 'NOT_FOUND',
      requestId: expect.any(String),
    });
    const missingRead = await request(app)
      .patch(`/api/notifications/${randomUUID()}/read`)
      .set('Cookie', caller.cookie);
    expect(missingRead.status).toBe(404);
    const invalidIdRead = await request(app)
      .patch('/api/notifications/not-a-uuid/read')
      .set('Cookie', caller.cookie);
    expect(invalidIdRead.status).toBe(400);
    expect(invalidIdRead.body.error.code).toBe('VALIDATION_ERROR');
    const otherBefore = await prisma.notification.findUniqueOrThrow({
      where: { id: notifications.otherUser },
    });
    expect(otherBefore.readAt).toBeNull();

    const noAuthList = await request(app).get('/api/notifications');
    expect(noAuthList.status).toBe(401);
    const noAuthCount = await request(app).get('/api/notifications/unread-count');
    expect(noAuthCount.status).toBe(401);
    const noAuthReadAll = await request(app).post('/api/notifications/read-all').send({});
    expect(noAuthReadAll.status).toBe(401);

    for (const query of ['unreadOnly=yes', 'organizationId=bad', 'unknown=1']) {
      const response = await request(app)
        .get(`/api/notifications?${query}`)
        .set('Cookie', caller.cookie);
      expect(response.status, query).toBe(400);
      expect(response.body.error.code, query).toBe('VALIDATION_ERROR');
    }
    for (const body of [{ organizationId: 'bad' }, { userId: caller.userId }]) {
      const response = await request(app)
        .post('/api/notifications/read-all')
        .set('Cookie', caller.cookie)
        .send(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
    }

    const readAllOrgA = await request(app)
      .post('/api/notifications/read-all')
      .set('Cookie', caller.cookie)
      .send({ organizationId: organizationA });
    expect(readAllOrgA.status).toBe(200);
    expect(readAllOrgA.body).toEqual({ data: { updatedCount: 2 } });
    const afterOrgA = await prisma.notification.findMany({
      where: { userId: caller.userId },
    });
    const byId = new Map(afterOrgA.map((item) => [item.id, item]));
    expect(byId.get(notifications.first)?.readAt).not.toBeNull();
    expect(byId.get(notifications.orgAUnread)?.readAt).not.toBeNull();
    expect(byId.get(notifications.read)?.readAt?.toISOString()).toBe(fixedReadAt.toISOString());
    expect(byId.get(notifications.secondOrg)?.readAt?.toISOString()).toBe(firstReadAt);
    expect(byId.get(notifications.secondOrgUnread)?.readAt).toBeNull();
    const otherDuring = await prisma.notification.findUniqueOrThrow({
      where: { id: notifications.otherUser },
    });
    expect(otherDuring.readAt).toBeNull();
    const unreadCountAfterOrgA = await request(app)
      .get('/api/notifications/unread-count')
      .set('Cookie', caller.cookie);
    expect(unreadCountAfterOrgA.body).toEqual({ data: { unreadCount: 1 } });

    const readAllGlobal = await request(app)
      .post('/api/notifications/read-all')
      .set('Cookie', caller.cookie);
    expect(readAllGlobal.status).toBe(200);
    expect(readAllGlobal.body).toEqual({ data: { updatedCount: 1 } });
    const afterGlobal = await prisma.notification.findUniqueOrThrow({
      where: { id: notifications.secondOrgUnread },
    });
    expect(afterGlobal.readAt).not.toBeNull();
    const otherAfter = await prisma.notification.findUniqueOrThrow({
      where: { id: notifications.otherUser },
    });
    expect(otherAfter.readAt).toBeNull();
    const unreadCountAfterAll = await request(app)
      .get('/api/notifications/unread-count')
      .set('Cookie', caller.cookie);
    expect(unreadCountAfterAll.body).toEqual({ data: { unreadCount: 0 } });

    const readAllAgain = await request(app)
      .post('/api/notifications/read-all')
      .set('Cookie', caller.cookie)
      .send({});
    expect(readAllAgain.status).toBe(200);
    expect(readAllAgain.body).toEqual({ data: { updatedCount: 0 } });
  }, 420_000);

  it('rolls back comment, activity and notification writes when a transaction step fails', async () => {
    const app = createTestApp();
    const owner = await registerUser(app, {
      name: 'Rollback Owner',
      email: 'rollback.owner@example.com',
      organizationName: 'Rollback Org',
    });
    expect(owner.response.status).toBe(201);
    const organizationId = owner.response.body.data.memberships[0].organizationId as string;
    const reporter = await createDirectUser('Rollback Reporter', 'rollback.reporter@example.com');
    const project = await prisma.project.create({
      data: {
        organizationId,
        key: 'RB',
        name: 'Rollback Project',
        status: 'ACTIVE',
        createdById: owner.userId,
      },
    });
    const issue = await prisma.issue.create({
      data: {
        organizationId,
        projectId: project.id,
        number: 1,
        title: 'Rollback target',
        type: 'TASK',
        priority: 'MEDIUM',
        reporterId: reporter.id,
      },
    });

    await prisma.$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION devtrack_test_fail_comment_notification()
      RETURNS trigger AS $$
      BEGIN
        IF NEW."type" = 'comment_added' THEN
          RAISE EXCEPTION 'forced notification failure';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;
    `);
    await prisma.$executeRawUnsafe(`
      CREATE TRIGGER devtrack_test_fail_comment_notification_trigger
      BEFORE INSERT ON "Notification"
      FOR EACH ROW EXECUTE FUNCTION devtrack_test_fail_comment_notification();
    `);

    try {
      const failed = await request(app)
        .post(`/api/issues/${issue.id}/comments`)
        .set('Cookie', owner.cookie)
        .send({ body: 'Should roll back' });
      expect(failed.status).toBe(500);
      expect(failed.body.error).toMatchObject({
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred.',
        requestId: expect.any(String),
      });
      expect(failed.headers['x-request-id']).toBe(failed.body.error.requestId);
    } finally {
      await prisma.$executeRawUnsafe(
        'DROP TRIGGER IF EXISTS devtrack_test_fail_comment_notification_trigger ON "Notification"',
      );
      await prisma.$executeRawUnsafe(
        'DROP FUNCTION IF EXISTS devtrack_test_fail_comment_notification()',
      );
    }

    expect(await prisma.comment.count({ where: { issueId: issue.id } })).toBe(0);
    expect(
      await prisma.activity.count({ where: { issueId: issue.id, type: 'comment_added' } }),
    ).toBe(0);
    expect(
      await prisma.notification.count({ where: { issueId: issue.id, type: 'comment_added' } }),
    ).toBe(0);

    const recovered = await request(app)
      .post(`/api/issues/${issue.id}/comments`)
      .set('Cookie', owner.cookie)
      .send({ body: 'After rollback' });
    expect(recovered.status).toBe(201);
    expect(await prisma.comment.count({ where: { issueId: issue.id } })).toBe(1);
    expect(
      await prisma.activity.count({ where: { issueId: issue.id, type: 'comment_added' } }),
    ).toBe(1);
    const notifications = await prisma.notification.findMany({
      where: { issueId: issue.id, type: 'comment_added' },
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      userId: reporter.id,
      actorId: owner.userId,
      organizationId,
      projectId: project.id,
      issueId: issue.id,
      isSeeded: false,
    });
  }, 300_000);
});
