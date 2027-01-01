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

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

function dateOffset(days: number): string {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function utcDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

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
    organizationName: 'Sprint Org',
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

function createSprint(
  app: ReturnType<typeof createTestApp>,
  cookie: string,
  body: Record<string, unknown>,
) {
  return request(app).post('/api/sprints').set('Cookie', cookie).send(body);
}

function patchSprint(
  app: ReturnType<typeof createTestApp>,
  cookie: string,
  sprintId: string,
  body: Record<string, unknown>,
) {
  return request(app).patch(`/api/sprints/${sprintId}`).set('Cookie', cookie).send(body);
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
  toStatus: string,
) {
  return request(app)
    .post(`/api/issues/${issueId}/transitions`)
    .set('Cookie', cookie)
    .send({ toStatus });
}

async function snapshotAt(sprintId: string, date: string) {
  return prisma.sprintSnapshot.findUnique({
    where: { sprintId_snapshotDate: { sprintId, snapshotDate: utcDate(date) } },
  });
}

async function insertSnapshot(
  sprintId: string,
  date: string,
  scopePoints: number,
  completedPoints: number,
  capturedAt = new Date(`${date}T12:00:00.000Z`),
) {
  return prisma.sprintSnapshot.create({
    data: {
      sprintId,
      snapshotDate: utcDate(date),
      scopePoints,
      completedPoints,
      remainingPoints: scopePoints - completedPoints,
      capturedAt,
    },
  });
}

beforeEach(async () => {
  await resetTestDatabase();
});

afterAll(async () => {
  await closeTestDatabase();
});

describe('sprint lifecycle, snapshots, burndown and velocity', () => {
  it('enforces strict validation, role permissions and tenant isolation', async () => {
    const app = createTestApp();
    const { owner, admin, manager, developer, viewer, organizationId } = await setupRoleOrg(app);
    const project = await setupProject(app, owner, organizationId, {
      memberIds: [manager.userId, developer.userId, viewer.userId],
    });
    const orgMember = await createOrgMemberWithoutProject(app, organizationId);
    const outsider = await registerUser(app, {
      name: 'Outsider',
      email: 'outsider@example.com',
      organizationName: 'Other Org',
    });
    const outsiderOrgId = outsider.response.body.data.memberships[0].organizationId as string;
    const outsiderProject = await setupProject(app, outsider, outsiderOrgId, {
      key: 'OPS',
      name: 'Outsider Project',
    });
    const outsiderSprintResponse = await createSprint(app, outsider.cookie, {
      projectId: outsiderProject.id,
      name: 'Outsider Sprint',
      startDate: dateOffset(-1),
      endDate: dateOffset(5),
    });
    expect(outsiderSprintResponse.status).toBe(201);
    const outsiderSprintId = outsiderSprintResponse.body.data.id as string;

    const baseBody = {
      projectId: project.id,
      name: 'Sprint 1',
      startDate: dateOffset(-1),
      endDate: dateOffset(5),
    };
    const invalidBodies: Record<string, unknown>[] = [
      { ...baseBody, name: '' },
      { ...baseBody, name: '   ' },
      { ...baseBody, name: 'x'.repeat(101) },
      { ...baseBody, goal: 'x'.repeat(501) },
      { ...baseBody, startDate: '2027-02-30' },
      { ...baseBody, startDate: '2027-1-2' },
      { ...baseBody, startDate: dateOffset(5), endDate: dateOffset(1) },
      { ...baseBody, missingStart: true },
      { ...baseBody, projectId: 'not-a-uuid' },
      { ...baseBody, organizationId },
      { ...baseBody, status: 'ACTIVE' },
      { ...baseBody, createdById: owner.userId },
      { ...baseBody, committedPoints: 10 },
      { ...baseBody, unknown: true },
    ];
    for (const body of invalidBodies) {
      const response = await createSprint(app, owner.cookie, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
    }

    const unauthenticatedList = await request(app).get(`/api/projects/${project.id}/sprints`);
    expect(unauthenticatedList.status).toBe(401);
    const unauthenticatedCreate = await request(app).post('/api/sprints').send(baseBody);
    expect(unauthenticatedCreate.status).toBe(401);

    for (const actor of [developer, viewer]) {
      const denied = await createSprint(app, actor.cookie, baseBody);
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe('FORBIDDEN');
    }

    const managerCreated = await createSprint(app, manager.cookie, {
      ...baseBody,
      name: '  Manager Sprint  ',
      goal: '  Ship sprint lifecycle  ',
    });
    expect(managerCreated.status).toBe(201);
    expect(managerCreated.body.data).toMatchObject({
      projectId: project.id,
      name: 'Manager Sprint',
      goal: 'Ship sprint lifecycle',
      status: 'PLANNED',
      startDate: baseBody.startDate,
      endDate: baseBody.endDate,
      startedAt: null,
      completedAt: null,
      committedPoints: null,
      completedPoints: null,
      issueCount: 0,
      doneIssueCount: 0,
      scopePoints: 0,
      donePoints: 0,
      completionPercent: 0,
      issues: [],
      capabilities: { canEdit: true, canStart: true, canComplete: false },
    });
    expect(managerCreated.body.data.createdBy).toEqual({
      id: manager.userId,
      name: manager.name,
      email: manager.email,
    });
    expect(managerCreated.body.data.burndown).toMatchObject({
      baselinePoints: 0,
      scopePoints: 0,
      completedPoints: 0,
      remainingPoints: 0,
      actual: [],
    });
    expect(managerCreated.body.data.burndown.ideal).toHaveLength(7);
    const sprintId = managerCreated.body.data.id as string;

    const adminCreated = await createSprint(app, admin.cookie, {
      ...baseBody,
      name: 'Admin Sprint',
    });
    expect(adminCreated.status).toBe(201);
    const ownerCreated = await createSprint(app, owner.cookie, {
      ...baseBody,
      name: 'Owner Sprint',
    });
    expect(ownerCreated.status).toBe(201);

    const viewerList = await request(app)
      .get(`/api/projects/${project.id}/sprints`)
      .set('Cookie', viewer.cookie);
    expect(viewerList.status).toBe(200);
    expect(viewerList.body.data).toHaveLength(3);
    expect(viewerList.body.meta).toEqual({
      velocity: { averageCompletedPoints: 0, completedSprintCount: 0, sprints: [] },
    });

    const viewerDetail = await request(app)
      .get(`/api/sprints/${sprintId}`)
      .set('Cookie', viewer.cookie);
    expect(viewerDetail.status).toBe(200);
    expect(viewerDetail.body.data.capabilities).toEqual({
      canEdit: false,
      canStart: false,
      canComplete: false,
    });
    const developerDetail = await request(app)
      .get(`/api/sprints/${sprintId}`)
      .set('Cookie', developer.cookie);
    expect(developerDetail.status).toBe(200);
    expect(developerDetail.body.data.capabilities).toEqual({
      canEdit: false,
      canStart: false,
      canComplete: false,
    });

    const deniedMutations = [
      await patchSprint(app, developer.cookie, sprintId, { name: 'Denied' }),
      await request(app).post(`/api/sprints/${sprintId}/start`).set('Cookie', developer.cookie),
      await request(app).post(`/api/sprints/${sprintId}/complete`).set('Cookie', viewer.cookie),
      await patchSprint(app, viewer.cookie, sprintId, { goal: 'Denied' }),
    ];
    for (const response of deniedMutations) {
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe('FORBIDDEN');
    }
    expect(await prisma.activity.count({ where: { projectId: project.id } })).toBe(0);
    expect(await prisma.sprintSnapshot.count({ where: { sprintId } })).toBe(0);

    const orgMemberList = await request(app)
      .get(`/api/projects/${project.id}/sprints`)
      .set('Cookie', orgMember.cookie);
    expect(orgMemberList.status).toBe(404);
    const orgMemberDetail = await request(app)
      .get(`/api/sprints/${sprintId}`)
      .set('Cookie', orgMember.cookie);
    expect(orgMemberDetail.status).toBe(404);
    const orgMemberCreate = await createSprint(app, orgMember.cookie, baseBody);
    expect(orgMemberCreate.status).toBe(404);
    expect(orgMemberCreate.body.error.code).toBe('NOT_FOUND');

    const outsiderList = await request(app)
      .get(`/api/projects/${project.id}/sprints`)
      .set('Cookie', outsider.cookie);
    expect(outsiderList.status).toBe(404);
    const ownerReadsOutsider = await request(app)
      .get(`/api/sprints/${outsiderSprintId}`)
      .set('Cookie', owner.cookie);
    expect(ownerReadsOutsider.status).toBe(404);
    const ownerPatchesOutsider = await patchSprint(app, owner.cookie, outsiderSprintId, {
      goal: 'Cross-tenant',
    });
    expect(ownerPatchesOutsider.status).toBe(404);
    const ownerStartsOutsider = await request(app)
      .post(`/api/sprints/${outsiderSprintId}/start`)
      .set('Cookie', owner.cookie);
    expect(ownerStartsOutsider.status).toBe(404);
    const outsiderReadsOwner = await request(app)
      .get(`/api/sprints/${sprintId}`)
      .set('Cookie', outsider.cookie);
    expect(outsiderReadsOwner.status).toBe(404);

    const missingId = randomUUID();
    const missingDetail = await request(app)
      .get(`/api/sprints/${missingId}`)
      .set('Cookie', owner.cookie);
    expect(missingDetail.status).toBe(404);
    const missingList = await request(app)
      .get(`/api/projects/${missingId}/sprints`)
      .set('Cookie', owner.cookie);
    expect(missingList.status).toBe(404);
    const invalidSprintId = await request(app)
      .get('/api/sprints/not-a-uuid')
      .set('Cookie', owner.cookie);
    expect(invalidSprintId.status).toBe(400);
    expect(invalidSprintId.body.error.code).toBe('VALIDATION_ERROR');
    const invalidListQuery = await request(app)
      .get(`/api/projects/${project.id}/sprints`)
      .query({ status: 'DONE' })
      .set('Cookie', owner.cookie);
    expect(invalidListQuery.status).toBe(400);
    const unknownListQuery = await request(app)
      .get(`/api/projects/${project.id}/sprints`)
      .query({ unknown: 'value' })
      .set('Cookie', owner.cookie);
    expect(unknownListQuery.status).toBe(400);
  }, 300_000);

  it('keeps archived projects readable while rejecting every sprint mutation', async () => {
    const app = createTestApp();
    const { owner, manager, viewer, organizationId } = await setupRoleOrg(app);
    const project = await setupProject(app, owner, organizationId, {
      memberIds: [manager.userId, viewer.userId],
    });

    const activeCreate = await createSprint(app, manager.cookie, {
      projectId: project.id,
      name: 'Active Sprint',
      startDate: dateOffset(-1),
      endDate: dateOffset(5),
    });
    expect(activeCreate.status).toBe(201);
    const activeId = activeCreate.body.data.id as string;
    const plannedCreate = await createSprint(app, manager.cookie, {
      projectId: project.id,
      name: 'Planned Sprint',
      startDate: dateOffset(-1),
      endDate: dateOffset(5),
    });
    expect(plannedCreate.status).toBe(201);
    const plannedId = plannedCreate.body.data.id as string;

    const started = await request(app)
      .post(`/api/sprints/${activeId}/start`)
      .set('Cookie', manager.cookie);
    expect(started.status).toBe(200);

    const archived = await request(app)
      .delete(`/api/projects/${project.id}`)
      .set('Cookie', owner.cookie);
    expect(archived.status).toBe(204);

    const list = await request(app)
      .get(`/api/projects/${project.id}/sprints`)
      .set('Cookie', viewer.cookie);
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(2);
    const detail = await request(app).get(`/api/sprints/${activeId}`).set('Cookie', viewer.cookie);
    expect(detail.status).toBe(200);
    expect(detail.body.data.status).toBe('ACTIVE');
    expect(detail.body.data.capabilities).toEqual({
      canEdit: false,
      canStart: false,
      canComplete: false,
    });
    const managerDetail = await request(app)
      .get(`/api/sprints/${activeId}`)
      .set('Cookie', manager.cookie);
    expect(managerDetail.body.data.capabilities).toEqual({
      canEdit: false,
      canStart: false,
      canComplete: false,
    });

    const mutations = [
      await createSprint(app, owner.cookie, {
        projectId: project.id,
        name: 'Archived Create',
        startDate: dateOffset(-1),
        endDate: dateOffset(5),
      }),
      await patchSprint(app, manager.cookie, activeId, { goal: 'Changed' }),
      await patchSprint(app, owner.cookie, plannedId, { name: 'Changed' }),
      await request(app).post(`/api/sprints/${plannedId}/start`).set('Cookie', manager.cookie),
      await request(app).post(`/api/sprints/${activeId}/complete`).set('Cookie', manager.cookie),
    ];
    for (const response of mutations) {
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe('PROJECT_ARCHIVED');
    }

    const activeStored = await prisma.sprint.findUniqueOrThrow({ where: { id: activeId } });
    const plannedStored = await prisma.sprint.findUniqueOrThrow({ where: { id: plannedId } });
    expect(activeStored.status).toBe('ACTIVE');
    expect(activeStored.goal).toBe('');
    expect(activeStored.completedAt).toBeNull();
    expect(plannedStored.status).toBe('PLANNED');
    expect(plannedStored.name).toBe('Planned Sprint');
    expect(plannedStored.startedAt).toBeNull();
    expect(
      await prisma.activity.count({ where: { projectId: project.id, type: 'sprint_started' } }),
    ).toBe(1);
    expect(
      await prisma.activity.count({ where: { projectId: project.id, type: 'sprint_completed' } }),
    ).toBe(0);
    expect(await prisma.sprintSnapshot.count({ where: { sprintId: plannedId } })).toBe(0);
    expect(await prisma.sprintSnapshot.count({ where: { sprintId: activeId } })).toBe(1);
  }, 300_000);

  it('validates create/update date rules and state-specific PATCH fields', async () => {
    const app = createTestApp();
    const { owner, admin, manager, developer, organizationId } = await setupRoleOrg(app);
    const project = await setupProject(app, owner, organizationId, {
      memberIds: [manager.userId, developer.userId],
    });

    const created = await createSprint(app, manager.cookie, {
      projectId: project.id,
      name: 'Sprint One',
      goal: 'Initial goal',
      startDate: dateOffset(-1),
      endDate: dateOffset(5),
    });
    expect(created.status).toBe(201);
    const sprintId = created.body.data.id as string;

    const adminPatch = await patchSprint(app, admin.cookie, sprintId, {
      name: '  Renamed Sprint  ',
      goal: '  Updated goal  ',
      startDate: dateOffset(-1),
      endDate: dateOffset(6),
    });
    expect(adminPatch.status).toBe(200);
    expect(adminPatch.body.data).toMatchObject({
      name: 'Renamed Sprint',
      goal: 'Updated goal',
      startDate: dateOffset(-1),
      endDate: dateOffset(6),
      status: 'PLANNED',
    });

    const movedStart = await patchSprint(app, manager.cookie, sprintId, {
      startDate: dateOffset(1),
    });
    expect(movedStart.status).toBe(200);
    expect(movedStart.body.data.startDate).toBe(dateOffset(1));

    const mergedInvalid = await patchSprint(app, manager.cookie, sprintId, {
      endDate: dateOffset(0),
    });
    expect(mergedInvalid.status).toBe(400);
    expect(mergedInvalid.body.error.code).toBe('VALIDATION_ERROR');
    expect(mergedInvalid.body.error.details.fieldErrors.endDate).toBeDefined();
    let stored = await prisma.sprint.findUniqueOrThrow({ where: { id: sprintId } });
    expect(stored.endDate.toISOString().slice(0, 10)).toBe(dateOffset(6));

    const schemaInvalid = await patchSprint(app, manager.cookie, sprintId, {
      startDate: dateOffset(5),
      endDate: dateOffset(1),
    });
    expect(schemaInvalid.status).toBe(400);

    const invalidFields: Record<string, unknown>[] = [
      { status: 'ACTIVE' },
      { organizationId },
      { projectId: project.id },
      { createdById: owner.userId },
      { committedPoints: 10 },
      { completedPoints: 10 },
      { startedAt: new Date().toISOString() },
      { completedAt: new Date().toISOString() },
      { unknown: true },
      { name: '' },
      { startDate: '2027-02-30' },
      { startDate: dateOffset(3), endDate: dateOffset(2) },
    ];
    for (const body of invalidFields) {
      const response = await patchSprint(app, manager.cookie, sprintId, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
    }
    stored = await prisma.sprint.findUniqueOrThrow({ where: { id: sprintId } });
    expect(stored.name).toBe('Renamed Sprint');

    const completePlanned = await request(app)
      .post(`/api/sprints/${sprintId}/complete`)
      .set('Cookie', manager.cookie);
    expect(completePlanned.status).toBe(409);
    expect(completePlanned.body.error.code).toBe('SPRINT_STATE_INVALID');

    const futureCreate = await createSprint(app, manager.cookie, {
      projectId: project.id,
      name: 'Future Sprint',
      startDate: dateOffset(2),
      endDate: dateOffset(4),
    });
    expect(futureCreate.status).toBe(201);
    const futureId = futureCreate.body.data.id as string;
    const futureStart = await request(app)
      .post(`/api/sprints/${futureId}/start`)
      .set('Cookie', manager.cookie);
    expect(futureStart.status).toBe(422);
    expect(futureStart.body.error.code).toBe('BUSINESS_RULE');
    stored = await prisma.sprint.findUniqueOrThrow({ where: { id: futureId } });
    expect(stored.status).toBe('PLANNED');
    expect(stored.startedAt).toBeNull();
    expect(await prisma.activity.count({ where: { projectId: project.id } })).toBe(0);
    expect(await prisma.sprintSnapshot.count({ where: { sprintId: futureId } })).toBe(0);

    const futurePatch = await patchSprint(app, manager.cookie, futureId, {
      startDate: dateOffset(-1),
      endDate: dateOffset(4),
    });
    expect(futurePatch.status).toBe(200);
    const issue = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Future sprint issue',
      type: 'TASK',
      priority: 'MEDIUM',
      status: 'TODO',
      sprintId: futureId,
      estimate: 5,
    });
    expect(issue.status).toBe(201);

    const started = await request(app)
      .post(`/api/sprints/${futureId}/start`)
      .set('Cookie', manager.cookie);
    expect(started.status).toBe(200);
    expect(started.body.data).toMatchObject({
      status: 'ACTIVE',
      committedPoints: 5,
      completedPoints: null,
      scopePoints: 5,
      donePoints: 0,
      completionPercent: 0,
      capabilities: { canEdit: true, canStart: false, canComplete: true },
    });
    expect(started.body.data.startedAt).toEqual(expect.any(String));
    const startedAt = started.body.data.startedAt as string;

    const activeGoalPatch = await patchSprint(app, manager.cookie, futureId, {
      goal: 'Active goal',
      endDate: dateOffset(6),
    });
    expect(activeGoalPatch.status).toBe(200);
    expect(activeGoalPatch.body.data).toMatchObject({
      goal: 'Active goal',
      endDate: dateOffset(6),
    });

    const activeInvalidPatches: Array<{ body: Record<string, unknown>; field: string }> = [
      { body: { name: 'Forbidden rename' }, field: 'name' },
      { body: { startDate: dateOffset(-2) }, field: 'startDate' },
      { body: { endDate: dateOffset(-1) }, field: 'endDate' },
      { body: { endDate: dateOffset(-1), goal: 'Should not apply' }, field: 'endDate' },
    ];
    for (const testCase of activeInvalidPatches) {
      const response = await patchSprint(app, manager.cookie, futureId, testCase.body);
      expect(response.status, JSON.stringify(testCase.body)).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.details.fieldErrors[testCase.field]).toBeDefined();
    }
    stored = await prisma.sprint.findUniqueOrThrow({ where: { id: futureId } });
    expect(stored.name).toBe('Future Sprint');
    expect(stored.goal).toBe('Active goal');
    expect(stored.startDate.toISOString().slice(0, 10)).toBe(dateOffset(-1));
    expect(stored.endDate.toISOString().slice(0, 10)).toBe(dateOffset(6));

    const emptyPatch = await patchSprint(app, manager.cookie, futureId, {});
    expect(emptyPatch.status).toBe(200);

    const repeatedStart = await request(app)
      .post(`/api/sprints/${futureId}/start`)
      .set('Cookie', manager.cookie);
    expect(repeatedStart.status).toBe(409);
    expect(repeatedStart.body.error.code).toBe('SPRINT_STATE_INVALID');
    stored = await prisma.sprint.findUniqueOrThrow({ where: { id: futureId } });
    expect(stored.startedAt?.toISOString()).toBe(startedAt);
    expect(
      await prisma.activity.count({ where: { projectId: project.id, type: 'sprint_started' } }),
    ).toBe(1);
    expect(await prisma.sprintSnapshot.count({ where: { sprintId: futureId } })).toBe(1);

    const completed = await request(app)
      .post(`/api/sprints/${futureId}/complete`)
      .set('Cookie', owner.cookie);
    expect(completed.status).toBe(200);
    expect(completed.body.data).toMatchObject({
      status: 'COMPLETED',
      committedPoints: 5,
      completedPoints: 0,
      scopePoints: 5,
      donePoints: 0,
      completionPercent: 0,
      capabilities: { canEdit: false, canStart: false, canComplete: false },
    });
    const activityCount = await prisma.activity.count({ where: { projectId: project.id } });
    const snapshot = await snapshotAt(futureId, todayUtc());
    expect(snapshot).toMatchObject({
      scopePoints: 5,
      completedPoints: 0,
      remainingPoints: 5,
    });

    for (const response of [
      await patchSprint(app, owner.cookie, futureId, { goal: 'Completed edit' }),
      await patchSprint(app, admin.cookie, futureId, { name: 'Completed rename' }),
      await request(app).post(`/api/sprints/${futureId}/complete`).set('Cookie', manager.cookie),
      await request(app).post(`/api/sprints/${futureId}/start`).set('Cookie', manager.cookie),
    ]) {
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe('SPRINT_STATE_INVALID');
    }
    stored = await prisma.sprint.findUniqueOrThrow({ where: { id: futureId } });
    expect(stored.status).toBe('COMPLETED');
    expect(stored.goal).toBe('Active goal');
    expect(await prisma.activity.count({ where: { projectId: project.id } })).toBe(activityCount);
    expect(await snapshotAt(futureId, todayUtc())).toMatchObject({
      scopePoints: 5,
      completedPoints: 0,
      remainingPoints: 5,
    });
  }, 300_000);

  it('completes a sprint with a final snapshot, rollover and immutable history', async () => {
    const app = createTestApp();
    const { owner, admin, manager, developer, organizationId } = await setupRoleOrg(app);
    const project = await setupProject(app, owner, organizationId, {
      memberIds: [manager.userId, developer.userId],
    });
    const created = await createSprint(app, manager.cookie, {
      projectId: project.id,
      name: 'Completion Sprint',
      startDate: dateOffset(-2),
      endDate: dateOffset(5),
    });
    expect(created.status).toBe(201);
    const sprintId = created.body.data.id as string;

    const issueA = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Done issue',
      type: 'TASK',
      priority: 'HIGH',
      status: 'IN_REVIEW',
      sprintId,
      estimate: 5,
    });
    const issueB = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Todo issue',
      type: 'TASK',
      priority: 'MEDIUM',
      status: 'TODO',
      sprintId,
      estimate: 4,
    });
    const issueC = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Backlog issue',
      type: 'TASK',
      priority: 'LOW',
      status: 'BACKLOG',
      sprintId,
      estimate: 2,
    });
    const issueD = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'In progress issue',
      type: 'TASK',
      priority: 'URGENT',
      status: 'IN_PROGRESS',
      sprintId,
      estimate: 3,
    });
    for (const response of [issueA, issueB, issueC, issueD]) {
      expect(response.status).toBe(201);
    }
    const ids = {
      done: issueA.body.data.id as string,
      todo: issueB.body.data.id as string,
      backlog: issueC.body.data.id as string,
      progress: issueD.body.data.id as string,
    };

    const started = await request(app)
      .post(`/api/sprints/${sprintId}/start`)
      .set('Cookie', manager.cookie);
    expect(started.status).toBe(200);
    expect(started.body.data).toMatchObject({
      status: 'ACTIVE',
      committedPoints: 14,
      scopePoints: 14,
      donePoints: 0,
      issueCount: 4,
      doneIssueCount: 0,
    });
    expect(await snapshotAt(sprintId, todayUtc())).toMatchObject({
      scopePoints: 14,
      completedPoints: 0,
      remainingPoints: 14,
    });

    const historyStart = await insertSnapshot(sprintId, dateOffset(-2), 14, 0);
    const historyPrev = await insertSnapshot(sprintId, dateOffset(-1), 14, 2);

    const transitioned = await postTransition(app, developer.cookie, ids.done, 'DONE');
    expect(transitioned.status).toBe(200);
    expect(await snapshotAt(sprintId, todayUtc())).toMatchObject({
      scopePoints: 14,
      completedPoints: 5,
      remainingPoints: 9,
    });
    expect(
      await prisma.sprintSnapshot.findUniqueOrThrow({ where: { id: historyStart.id } }),
    ).toMatchObject({
      scopePoints: 14,
      completedPoints: 0,
      remainingPoints: 14,
    });
    expect(
      await prisma.sprintSnapshot.findUniqueOrThrow({ where: { id: historyPrev.id } }),
    ).toMatchObject({
      scopePoints: 14,
      completedPoints: 2,
      remainingPoints: 12,
    });

    const completed = await request(app)
      .post(`/api/sprints/${sprintId}/complete`)
      .set('Cookie', admin.cookie);
    expect(completed.status).toBe(200);
    expect(completed.body.data).toMatchObject({
      id: sprintId,
      status: 'COMPLETED',
      committedPoints: 14,
      completedPoints: 5,
      issueCount: 1,
      doneIssueCount: 1,
      scopePoints: 14,
      donePoints: 5,
      completionPercent: Math.round((5 / 14) * 100),
      capabilities: { canEdit: false, canStart: false, canComplete: false },
    });
    expect(completed.body.data.completedAt).toEqual(expect.any(String));
    expect(completed.body.data.issues).toHaveLength(1);
    expect(completed.body.data.issues[0]).toMatchObject({
      id: ids.done,
      status: 'DONE',
      identifier: 'DEV-1',
      estimate: 5,
    });
    expect(completed.body.data.burndown).toMatchObject({
      baselinePoints: 14,
      scopePoints: 14,
      completedPoints: 5,
      remainingPoints: 9,
      actual: [
        { date: dateOffset(-2), scopePoints: 14, completedPoints: 0, remainingPoints: 14 },
        { date: dateOffset(-1), scopePoints: 14, completedPoints: 2, remainingPoints: 12 },
        { date: dateOffset(0), scopePoints: 14, completedPoints: 5, remainingPoints: 9 },
      ],
    });
    expect(completed.body.data.burndown.ideal.at(0)).toEqual({
      date: dateOffset(-2),
      remainingPoints: 14,
    });
    expect(completed.body.data.burndown.ideal.at(-1)).toEqual({
      date: dateOffset(5),
      remainingPoints: 0,
    });

    const storedSprint = await prisma.sprint.findUniqueOrThrow({ where: { id: sprintId } });
    expect(storedSprint.status).toBe('COMPLETED');
    expect(storedSprint.completedPoints).toBe(5);
    expect(storedSprint.completedAt).not.toBeNull();
    expect(storedSprint.committedPoints).toBe(14);

    const finalSnapshot = await snapshotAt(sprintId, todayUtc());
    expect(finalSnapshot).toMatchObject({
      scopePoints: 14,
      completedPoints: 5,
      remainingPoints: 9,
    });
    expect(finalSnapshot?.capturedAt).toEqual(storedSprint.completedAt);
    expect(
      await prisma.sprintSnapshot.findUniqueOrThrow({ where: { id: historyStart.id } }),
    ).toMatchObject({
      snapshotDate: utcDate(dateOffset(-2)),
      scopePoints: 14,
      completedPoints: 0,
      remainingPoints: 14,
      capturedAt: historyStart.capturedAt,
    });
    expect(
      await prisma.sprintSnapshot.findUniqueOrThrow({ where: { id: historyPrev.id } }),
    ).toMatchObject({
      snapshotDate: utcDate(dateOffset(-1)),
      scopePoints: 14,
      completedPoints: 2,
      remainingPoints: 12,
      capturedAt: historyPrev.capturedAt,
    });

    const rolledBack = await prisma.issue.findMany({
      where: { id: { in: Object.values(ids) } },
    });
    const byId = new Map(rolledBack.map((issue) => [issue.id, issue]));
    expect(byId.get(ids.done)).toMatchObject({ status: 'DONE', sprintId });
    expect(byId.get(ids.todo)).toMatchObject({ status: 'TODO', sprintId: null });
    expect(byId.get(ids.backlog)).toMatchObject({ status: 'BACKLOG', sprintId: null });
    expect(byId.get(ids.progress)).toMatchObject({ status: 'IN_PROGRESS', sprintId: null });

    const startedActivity = await prisma.activity.findMany({
      where: { projectId: project.id, type: 'sprint_started' },
    });
    expect(startedActivity).toHaveLength(1);
    expect(startedActivity[0]).toMatchObject({
      actorId: manager.userId,
      issueId: null,
      organizationId,
      projectId: project.id,
      isSeeded: false,
    });
    const completedActivity = await prisma.activity.findMany({
      where: { projectId: project.id, type: 'sprint_completed' },
    });
    expect(completedActivity).toHaveLength(1);
    expect(completedActivity[0]).toMatchObject({
      actorId: admin.userId,
      issueId: null,
      organizationId,
      projectId: project.id,
      isSeeded: false,
      metadata: {
        sprintId,
        name: 'Completion Sprint',
        committedPoints: 14,
        completedPoints: 5,
      },
    });

    const activityCount = await prisma.activity.count({ where: { projectId: project.id } });
    for (const response of [
      await patchSprint(app, owner.cookie, sprintId, { goal: 'After completion' }),
      await request(app).post(`/api/sprints/${sprintId}/complete`).set('Cookie', manager.cookie),
      await request(app).post(`/api/sprints/${sprintId}/start`).set('Cookie', manager.cookie),
    ]) {
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe('SPRINT_STATE_INVALID');
    }
    expect(await prisma.activity.count({ where: { projectId: project.id } })).toBe(activityCount);
    expect(await snapshotAt(sprintId, todayUtc())).toMatchObject({
      scopePoints: 14,
      completedPoints: 5,
      remainingPoints: 9,
    });

    const editedDoneIssue = await request(app)
      .patch(`/api/issues/${ids.done}`)
      .set('Cookie', developer.cookie)
      .send({ estimate: 8 });
    expect(editedDoneIssue.status).toBe(200);
    const afterEdit = await request(app)
      .get(`/api/sprints/${sprintId}`)
      .set('Cookie', owner.cookie);
    expect(afterEdit.status).toBe(200);
    expect(afterEdit.body.data).toMatchObject({
      status: 'COMPLETED',
      committedPoints: 14,
      completedPoints: 5,
      scopePoints: 14,
      donePoints: 5,
      completionPercent: Math.round((5 / 14) * 100),
    });
    expect(afterEdit.body.data.issues[0].estimate).toBe(8);
    expect(afterEdit.body.data.burndown).toMatchObject({
      baselinePoints: 14,
      scopePoints: 14,
      completedPoints: 5,
      remainingPoints: 9,
    });
    expect(await snapshotAt(sprintId, todayUtc())).toMatchObject({
      scopePoints: 14,
      completedPoints: 5,
      remainingPoints: 9,
    });

    const list = await request(app)
      .get(`/api/projects/${project.id}/sprints`)
      .set('Cookie', owner.cookie);
    expect(list.status).toBe(200);
    expect(list.body.data[0]).toMatchObject({
      id: sprintId,
      status: 'COMPLETED',
      scopePoints: 14,
      donePoints: 5,
      completionPercent: Math.round((5 / 14) * 100),
    });
    expect(list.body.meta.velocity).toMatchObject({
      averageCompletedPoints: 5,
      completedSprintCount: 1,
      sprints: [
        {
          id: sprintId,
          name: 'Completion Sprint',
          completedPoints: 5,
          completedAt: completed.body.data.completedAt,
        },
      ],
    });
  }, 300_000);

  it('updates today snapshots on active issue writes, preserves history and carries forward gaps', async () => {
    const app = createTestApp();
    const { owner, manager, developer, viewer, organizationId } = await setupRoleOrg(app);
    const project = await setupProject(app, owner, organizationId, {
      memberIds: [manager.userId, developer.userId, viewer.userId],
    });
    const created = await createSprint(app, manager.cookie, {
      projectId: project.id,
      name: 'Snapshot Sprint',
      startDate: dateOffset(-4),
      endDate: dateOffset(3),
    });
    expect(created.status).toBe(201);
    const sprintId = created.body.data.id as string;

    const issueA = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Issue A',
      type: 'TASK',
      priority: 'HIGH',
      status: 'IN_REVIEW',
      sprintId,
      estimate: 5,
    });
    const issueB = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Issue B',
      type: 'TASK',
      priority: 'MEDIUM',
      status: 'TODO',
      sprintId,
      estimate: 3,
    });
    const issueC = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Issue C',
      type: 'TASK',
      priority: 'LOW',
      status: 'TODO',
      sprintId,
      estimate: 2,
    });
    for (const response of [issueA, issueB, issueC]) {
      expect(response.status).toBe(201);
    }
    const issueAId = issueA.body.data.id as string;
    const issueBId = issueB.body.data.id as string;
    const issueCId = issueC.body.data.id as string;

    const started = await request(app)
      .post(`/api/sprints/${sprintId}/start`)
      .set('Cookie', manager.cookie);
    expect(started.status).toBe(200);
    expect(await snapshotAt(sprintId, todayUtc())).toMatchObject({
      scopePoints: 10,
      completedPoints: 0,
      remainingPoints: 10,
    });

    const historyStart = await insertSnapshot(sprintId, dateOffset(-4), 10, 0);
    const historyMid = await insertSnapshot(sprintId, dateOffset(-2), 10, 2);
    const historyBefore = [historyStart, historyMid].map((snapshot) => ({
      id: snapshot.id,
      snapshotDate: snapshot.snapshotDate.toISOString(),
      scopePoints: snapshot.scopePoints,
      completedPoints: snapshot.completedPoints,
      remainingPoints: snapshot.remainingPoints,
      capturedAt: snapshot.capturedAt.toISOString(),
    }));

    const transitionA = await postTransition(app, developer.cookie, issueAId, 'DONE');
    expect(transitionA.status).toBe(200);
    expect(await snapshotAt(sprintId, todayUtc())).toMatchObject({
      scopePoints: 10,
      completedPoints: 5,
      remainingPoints: 5,
    });

    const estimateB = await request(app)
      .patch(`/api/issues/${issueBId}`)
      .set('Cookie', developer.cookie)
      .send({ estimate: 7 });
    expect(estimateB.status).toBe(200);
    expect(await snapshotAt(sprintId, todayUtc())).toMatchObject({
      scopePoints: 14,
      completedPoints: 5,
      remainingPoints: 9,
    });

    const issueD = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Issue D',
      type: 'TASK',
      priority: 'MEDIUM',
      status: 'TODO',
      sprintId,
      estimate: 4,
    });
    expect(issueD.status).toBe(201);
    const issueDId = issueD.body.data.id as string;
    expect(await snapshotAt(sprintId, todayUtc())).toMatchObject({
      scopePoints: 18,
      completedPoints: 5,
      remainingPoints: 13,
    });

    const moveDOut = await request(app)
      .patch(`/api/issues/${issueDId}`)
      .set('Cookie', developer.cookie)
      .send({ sprintId: null });
    expect(moveDOut.status).toBe(200);
    expect(await snapshotAt(sprintId, todayUtc())).toMatchObject({
      scopePoints: 14,
      completedPoints: 5,
      remainingPoints: 9,
    });

    const deleteC = await request(app)
      .delete(`/api/issues/${issueCId}`)
      .set('Cookie', owner.cookie);
    expect(deleteC.status).toBe(204);
    expect(await snapshotAt(sprintId, todayUtc())).toMatchObject({
      scopePoints: 12,
      completedPoints: 5,
      remainingPoints: 7,
    });

    const issueE = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Issue E',
      type: 'TASK',
      priority: 'MEDIUM',
      status: 'TODO',
      estimate: 6,
    });
    expect(issueE.status).toBe(201);
    const issueEId = issueE.body.data.id as string;
    expect(await snapshotAt(sprintId, todayUtc())).toMatchObject({
      scopePoints: 12,
      completedPoints: 5,
      remainingPoints: 7,
    });
    const moveEIn = await request(app)
      .patch(`/api/issues/${issueEId}`)
      .set('Cookie', developer.cookie)
      .send({ sprintId });
    expect(moveEIn.status).toBe(200);
    expect(await snapshotAt(sprintId, todayUtc())).toMatchObject({
      scopePoints: 18,
      completedPoints: 5,
      remainingPoints: 13,
    });

    const reopenA = await postTransition(app, developer.cookie, issueAId, 'IN_PROGRESS');
    expect(reopenA.status).toBe(200);
    expect(await snapshotAt(sprintId, todayUtc())).toMatchObject({
      scopePoints: 18,
      completedPoints: 0,
      remainingPoints: 18,
    });

    const historyAfter = await prisma.sprintSnapshot.findMany({
      where: { sprintId, snapshotDate: { lt: utcDate(todayUtc()) } },
      orderBy: { snapshotDate: 'asc' },
    });
    expect(
      historyAfter.map((snapshot) => ({
        id: snapshot.id,
        snapshotDate: snapshot.snapshotDate.toISOString(),
        scopePoints: snapshot.scopePoints,
        completedPoints: snapshot.completedPoints,
        remainingPoints: snapshot.remainingPoints,
        capturedAt: snapshot.capturedAt.toISOString(),
      })),
    ).toEqual(historyBefore);
    expect(await prisma.sprintSnapshot.count({ where: { sprintId } })).toBe(3);

    const detail = await request(app).get(`/api/sprints/${sprintId}`).set('Cookie', viewer.cookie);
    expect(detail.status).toBe(200);
    expect(detail.body.data).toMatchObject({
      status: 'ACTIVE',
      committedPoints: 10,
      issueCount: 3,
      doneIssueCount: 0,
      scopePoints: 18,
      donePoints: 0,
      completionPercent: 0,
    });
    expect(detail.body.data.issues.map((issue: { id: string }) => issue.id)).toEqual([
      issueAId,
      issueBId,
      issueEId,
    ]);
    expect(detail.body.data.burndown).toMatchObject({
      baselinePoints: 10,
      scopePoints: 18,
      completedPoints: 0,
      remainingPoints: 18,
      actual: [
        { date: dateOffset(-4), scopePoints: 10, completedPoints: 0, remainingPoints: 10 },
        { date: dateOffset(-3), scopePoints: 10, completedPoints: 0, remainingPoints: 10 },
        { date: dateOffset(-2), scopePoints: 10, completedPoints: 2, remainingPoints: 8 },
        { date: dateOffset(-1), scopePoints: 10, completedPoints: 2, remainingPoints: 8 },
        { date: todayUtc(), scopePoints: 18, completedPoints: 0, remainingPoints: 18 },
      ],
    });
    expect(detail.body.data.burndown.actual).toHaveLength(5);
    expect(detail.body.data.burndown.actual.at(-1).date).toBe(todayUtc());
    expect(
      detail.body.data.burndown.actual.some((point: { date: string }) => point.date > todayUtc()),
    ).toBe(false);
    const ideal = detail.body.data.burndown.ideal as Array<{
      date: string;
      remainingPoints: number;
    }>;
    expect(ideal).toHaveLength(8);
    expect(ideal.at(0)).toEqual({ date: dateOffset(-4), remainingPoints: 10 });
    expect(ideal.at(-1)).toEqual({ date: dateOffset(3), remainingPoints: 0 });

    const list = await request(app)
      .get(`/api/projects/${project.id}/sprints`)
      .set('Cookie', viewer.cookie);
    expect(list.status).toBe(200);
    expect(list.body.data[0]).toMatchObject({
      id: sprintId,
      status: 'ACTIVE',
      issueCount: 3,
      doneIssueCount: 0,
      scopePoints: 18,
      donePoints: 0,
      completionPercent: 0,
    });
  }, 300_000);

  it('computes velocity from the last six completed sprints only and supports status filtering', async () => {
    const app = createTestApp();
    const { owner, viewer, organizationId } = await setupRoleOrg(app);
    const project = await setupProject(app, owner, organizationId, {
      memberIds: [viewer.userId],
    });
    const ownerId = owner.userId;
    const completedIds: string[] = [];
    const completedPoints = [5, 10, 15, 20, 25, 30, 35, 40];
    for (let index = 0; index < completedPoints.length; index += 1) {
      const completedAt = new Date(`2026-01-${String(index + 2).padStart(2, '0')}T12:00:00.000Z`);
      const sprint = await prisma.sprint.create({
        data: {
          organizationId,
          projectId: project.id,
          name: `Completed ${index + 1}`,
          startDate: utcDate('2026-01-01'),
          endDate: utcDate('2026-01-10'),
          status: 'COMPLETED',
          startedAt: new Date('2026-01-01T09:00:00.000Z'),
          completedAt,
          committedPoints: completedPoints[index]!,
          completedPoints: completedPoints[index]!,
          createdById: ownerId,
        },
      });
      completedIds.push(sprint.id);
      if (index === 2) {
        await prisma.sprintSnapshot.create({
          data: {
            sprintId: sprint.id,
            snapshotDate: utcDate('2026-01-04'),
            scopePoints: 20,
            completedPoints: 15,
            remainingPoints: 5,
            capturedAt: completedAt,
          },
        });
      }
    }
    const activeSprint = await prisma.sprint.create({
      data: {
        organizationId,
        projectId: project.id,
        name: 'Active Sprint',
        startDate: utcDate('2026-01-01'),
        endDate: utcDate('2026-01-10'),
        status: 'ACTIVE',
        startedAt: new Date('2026-01-01T09:00:00.000Z'),
        committedPoints: 99,
        createdById: ownerId,
      },
    });
    const plannedSprint = await prisma.sprint.create({
      data: {
        organizationId,
        projectId: project.id,
        name: 'Planned Sprint',
        startDate: utcDate('2026-01-01'),
        endDate: utcDate('2026-01-10'),
        status: 'PLANNED',
        createdById: ownerId,
      },
    });

    const all = await request(app)
      .get(`/api/projects/${project.id}/sprints`)
      .set('Cookie', viewer.cookie);
    expect(all.status).toBe(200);
    expect(all.body.data).toHaveLength(10);
    expect(all.body.meta.velocity).toEqual({
      averageCompletedPoints: 27.5,
      completedSprintCount: 6,
      sprints: completedIds
        .slice(2)
        .reverse()
        .map((id, reverseIndex) => {
          const index = completedPoints.length - 1 - reverseIndex;
          return {
            id,
            name: `Completed ${index + 1}`,
            completedAt: `2026-01-${String(index + 2).padStart(2, '0')}T12:00:00.000Z`,
            completedPoints: completedPoints[index],
          };
        }),
    });
    expect(
      all.body.meta.velocity.sprints.some(
        (sprint: { id: string }) => sprint.id === activeSprint.id || sprint.id === plannedSprint.id,
      ),
    ).toBe(false);

    const completedOnly = await request(app)
      .get(`/api/projects/${project.id}/sprints`)
      .query({ status: 'COMPLETED' })
      .set('Cookie', viewer.cookie);
    expect(completedOnly.status).toBe(200);
    expect(completedOnly.body.data).toHaveLength(8);
    expect(completedOnly.body.meta.velocity.completedSprintCount).toBe(6);
    const snapshotSummary = completedOnly.body.data.find(
      (sprint: { id: string }) => sprint.id === completedIds[2],
    );
    expect(snapshotSummary).toMatchObject({
      id: completedIds[2],
      status: 'COMPLETED',
      committedPoints: 15,
      completedPoints: 15,
      scopePoints: 20,
      donePoints: 15,
      completionPercent: 100,
    });

    const activeOnly = await request(app)
      .get(`/api/projects/${project.id}/sprints`)
      .query({ status: 'ACTIVE' })
      .set('Cookie', viewer.cookie);
    expect(activeOnly.status).toBe(200);
    expect(activeOnly.body.data).toHaveLength(1);
    expect(activeOnly.body.data[0].id).toBe(activeSprint.id);
    expect(activeOnly.body.meta.velocity.completedSprintCount).toBe(6);

    const plannedOnly = await request(app)
      .get(`/api/projects/${project.id}/sprints`)
      .query({ status: 'PLANNED' })
      .set('Cookie', viewer.cookie);
    expect(plannedOnly.status).toBe(200);
    expect(plannedOnly.body.data).toHaveLength(1);
    expect(plannedOnly.body.data[0].id).toBe(plannedSprint.id);

    const invalid = await request(app)
      .get(`/api/projects/${project.id}/sprints`)
      .query({ status: 'DONE' })
      .set('Cookie', viewer.cookie);
    expect(invalid.status).toBe(400);
    const extra = await request(app)
      .get(`/api/projects/${project.id}/sprints`)
      .query({ status: 'ACTIVE', extra: 'x' })
      .set('Cookie', viewer.cookie);
    expect(extra.status).toBe(400);
  }, 300_000);

  it('allows only one winner in concurrent starts and frees the active slot on completion', async () => {
    const app = createTestApp();
    const { owner, admin, manager, developer, organizationId } = await setupRoleOrg(app);
    const project = await setupProject(app, owner, organizationId, {
      memberIds: [manager.userId, developer.userId],
    });
    const firstCreate = await createSprint(app, manager.cookie, {
      projectId: project.id,
      name: 'Race Sprint A',
      startDate: todayUtc(),
      endDate: dateOffset(5),
    });
    const secondCreate = await createSprint(app, manager.cookie, {
      projectId: project.id,
      name: 'Race Sprint B',
      startDate: todayUtc(),
      endDate: dateOffset(5),
    });
    expect(firstCreate.status).toBe(201);
    expect(secondCreate.status).toBe(201);
    const firstId = firstCreate.body.data.id as string;
    const secondId = secondCreate.body.data.id as string;

    const firstIssue = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Race issue A',
      type: 'TASK',
      priority: 'MEDIUM',
      status: 'TODO',
      sprintId: firstId,
      estimate: 3,
    });
    const secondIssue = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Race issue B',
      type: 'TASK',
      priority: 'MEDIUM',
      status: 'TODO',
      sprintId: secondId,
      estimate: 4,
    });
    expect(firstIssue.status).toBe(201);
    expect(secondIssue.status).toBe(201);

    const [firstStart, secondStart] = await Promise.all([
      request(app).post(`/api/sprints/${firstId}/start`).set('Cookie', manager.cookie),
      request(app).post(`/api/sprints/${secondId}/start`).set('Cookie', manager.cookie),
    ]);
    expect([firstStart.status, secondStart.status].sort()).toEqual([200, 409]);
    const loser = firstStart.status === 409 ? firstStart : secondStart;
    expect(loser.body.error.code).toBe('SPRINT_STATE_INVALID');

    const raceSprints = await prisma.sprint.findMany({
      where: { id: { in: [firstId, secondId] } },
    });
    const active = raceSprints.find((sprint) => sprint.status === 'ACTIVE');
    const planned = raceSprints.find((sprint) => sprint.status === 'PLANNED');
    expect(active).toBeDefined();
    expect(planned).toBeDefined();
    expect(active?.startedAt).not.toBeNull();
    expect(active?.committedPoints).toBe(active?.id === firstId ? 3 : 4);
    expect(planned?.startedAt).toBeNull();
    expect(planned?.committedPoints).toBeNull();
    expect(
      await prisma.activity.count({ where: { projectId: project.id, type: 'sprint_started' } }),
    ).toBe(1);
    const startedActivity = await prisma.activity.findFirstOrThrow({
      where: { projectId: project.id, type: 'sprint_started' },
    });
    expect(startedActivity.actorId).toBe(manager.userId);
    expect(startedActivity.metadata).toMatchObject({ sprintId: active!.id });
    expect(await prisma.sprintSnapshot.count({ where: { sprintId: planned!.id } })).toBe(0);
    expect(await snapshotAt(active!.id, todayUtc())).toMatchObject({
      scopePoints: active!.committedPoints,
      completedPoints: 0,
      remainingPoints: active!.committedPoints,
    });

    const attackerRetry = await request(app)
      .post(`/api/sprints/${planned!.id}/start`)
      .set('Cookie', manager.cookie);
    expect(attackerRetry.status).toBe(409);
    expect(attackerRetry.body.error.code).toBe('SPRINT_STATE_INVALID');
    expect(await prisma.sprintSnapshot.count({ where: { sprintId: planned!.id } })).toBe(0);
    expect(
      await prisma.activity.count({ where: { projectId: project.id, type: 'sprint_started' } }),
    ).toBe(1);

    const completed = await request(app)
      .post(`/api/sprints/${active!.id}/complete`)
      .set('Cookie', manager.cookie);
    expect(completed.status).toBe(200);
    expect(completed.body.data.status).toBe('COMPLETED');

    const secondStarted = await request(app)
      .post(`/api/sprints/${planned!.id}/start`)
      .set('Cookie', admin.cookie);
    expect(secondStarted.status).toBe(200);
    expect(secondStarted.body.data).toMatchObject({
      id: planned!.id,
      status: 'ACTIVE',
      committedPoints: planned!.id === firstId ? 3 : 4,
      capabilities: { canEdit: true, canStart: false, canComplete: true },
    });
    const activeAfter = await prisma.sprint.findMany({
      where: { projectId: project.id, status: 'ACTIVE' },
    });
    expect(activeAfter).toHaveLength(1);
    expect(activeAfter[0]?.id).toBe(planned!.id);
    expect(
      await prisma.activity.count({ where: { projectId: project.id, type: 'sprint_started' } }),
    ).toBe(2);
    expect(
      await prisma.activity.count({ where: { projectId: project.id, type: 'sprint_completed' } }),
    ).toBe(1);
  }, 300_000);
});
