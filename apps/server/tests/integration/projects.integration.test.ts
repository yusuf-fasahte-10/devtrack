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
    organizationName: 'Project Org',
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

function createProject(
  app: ReturnType<typeof createTestApp>,
  cookie: string,
  body: Record<string, unknown>,
) {
  return request(app).post('/api/projects').set('Cookie', cookie).send(body);
}

beforeEach(async () => {
  await resetTestDatabase();
});

afterAll(async () => {
  await closeTestDatabase();
});

describe('projects list, visibility and tenant isolation', () => {
  it('returns only accessible projects with filters, sorting and pagination', async () => {
    const app = createTestApp();
    const { owner, admin, manager, developer, viewer, organizationId } = await setupRoleOrg(app);
    const outsider = await registerUser(app, {
      name: 'Outsider User',
      email: 'outsider@example.com',
      organizationName: 'Other Org',
    });

    const alpha = await createProject(app, owner.cookie, {
      organizationId,
      key: 'ALP',
      name: 'Alpha Project',
      status: 'ACTIVE',
      startDate: '2026-01-01',
      targetDate: '2026-03-01',
    });
    expect(alpha.status).toBe(201);
    const beta = await createProject(app, owner.cookie, {
      organizationId,
      key: 'BET',
      name: 'Beta Project',
      memberIds: [manager.userId, developer.userId, viewer.userId],
    });
    expect(beta.status).toBe(201);
    const gamma = await createProject(app, manager.cookie, {
      organizationId,
      key: 'GAM',
      name: 'Gamma Project',
    });
    expect(gamma.status).toBe(201);

    const alphaId = alpha.body.data.id as string;
    const betaId = beta.body.data.id as string;
    const gammaId = gamma.body.data.id as string;

    const ownerList = await request(app)
      .get('/api/projects')
      .query({ organizationId })
      .set('Cookie', owner.cookie);
    expect(ownerList.status).toBe(200);
    expect(ownerList.body.data).toHaveLength(3);
    expect(ownerList.body.meta).toEqual({ page: 1, pageSize: 20, total: 3, totalPages: 1 });

    const adminList = await request(app)
      .get('/api/projects')
      .query({ organizationId })
      .set('Cookie', admin.cookie);
    expect(adminList.status).toBe(200);
    expect(adminList.body.data).toHaveLength(3);

    const managerList = await request(app)
      .get('/api/projects')
      .query({ organizationId })
      .set('Cookie', manager.cookie);
    expect(managerList.status).toBe(200);
    expect(managerList.body.data.map((item: { id: string }) => item.id).sort()).toEqual(
      [betaId, gammaId].sort(),
    );
    expect(managerList.body.meta.total).toBe(2);

    const developerList = await request(app)
      .get('/api/projects')
      .query({ organizationId })
      .set('Cookie', developer.cookie);
    expect(developerList.status).toBe(200);
    expect(developerList.body.data.map((item: { id: string }) => item.id)).toEqual([betaId]);
    expect(developerList.body.meta.total).toBe(1);

    const viewerList = await request(app)
      .get('/api/projects')
      .query({ organizationId })
      .set('Cookie', viewer.cookie);
    expect(viewerList.status).toBe(200);
    expect(viewerList.body.data.map((item: { id: string }) => item.id)).toEqual([betaId]);

    const developerAlpha = await request(app)
      .get(`/api/projects/${alphaId}`)
      .set('Cookie', developer.cookie);
    expect(developerAlpha.status).toBe(404);
    expect(developerAlpha.body.error.code).toBe('NOT_FOUND');

    const developerBeta = await request(app)
      .get(`/api/projects/${betaId}`)
      .set('Cookie', developer.cookie);
    expect(developerBeta.status).toBe(200);
    expect(developerBeta.body.data.id).toBe(betaId);

    const outsiderList = await request(app)
      .get('/api/projects')
      .query({ organizationId })
      .set('Cookie', outsider.cookie);
    expect(outsiderList.status).toBe(404);
    expect(outsiderList.body.error.code).toBe('NOT_FOUND');

    const outsiderProject = await request(app)
      .get(`/api/projects/${betaId}`)
      .set('Cookie', outsider.cookie);
    expect(outsiderProject.status).toBe(404);
    expect(outsiderProject.body.error.code).toBe('NOT_FOUND');

    const active = await request(app)
      .get('/api/projects')
      .query({ organizationId, status: 'ACTIVE' })
      .set('Cookie', owner.cookie);
    expect(active.status).toBe(200);
    expect(active.body.data.map((item: { id: string }) => item.id)).toEqual([alphaId]);

    const searchName = await request(app)
      .get('/api/projects')
      .query({ organizationId, q: 'beta' })
      .set('Cookie', owner.cookie);
    expect(searchName.status).toBe(200);
    expect(searchName.body.data.map((item: { id: string }) => item.id)).toEqual([betaId]);

    const searchKey = await request(app)
      .get('/api/projects')
      .query({ organizationId, q: 'GAM' })
      .set('Cookie', owner.cookie);
    expect(searchKey.status).toBe(200);
    expect(searchKey.body.data.map((item: { id: string }) => item.id)).toEqual([gammaId]);

    const sorted = await request(app)
      .get('/api/projects')
      .query({ organizationId, sort: 'name', order: 'asc' })
      .set('Cookie', owner.cookie);
    expect(sorted.status).toBe(200);
    expect(sorted.body.data.map((item: { name: string }) => item.name)).toEqual([
      'Alpha Project',
      'Beta Project',
      'Gamma Project',
    ]);

    const pageTwo = await request(app)
      .get('/api/projects')
      .query({ organizationId, sort: 'name', order: 'asc', page: 2, pageSize: 2 })
      .set('Cookie', owner.cookie);
    expect(pageTwo.status).toBe(200);
    expect(pageTwo.body.data).toHaveLength(1);
    expect(pageTwo.body.data[0].name).toBe('Gamma Project');
    expect(pageTwo.body.meta).toEqual({ page: 2, pageSize: 2, total: 3, totalPages: 2 });

    const invalidQueries = [
      { organizationId: 'not-a-uuid' },
      { organizationId, status: 'NOPE' },
      { organizationId, includeArchived: 'maybe' },
      { organizationId, page: '0' },
      { organizationId, pageSize: '101' },
      { organizationId, sort: 'key' },
      { organizationId, order: 'sideways' },
      { organizationId, unknown: 'field' },
    ];
    for (const query of invalidQueries) {
      const response = await request(app)
        .get('/api/projects')
        .query(query)
        .set('Cookie', owner.cookie);
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
    }
    const missingOrganization = await request(app).get('/api/projects').set('Cookie', owner.cookie);
    expect(missingOrganization.status).toBe(400);

    const noAuth = await request(app).get('/api/projects').query({ organizationId });
    expect(noAuth.status).toBe(401);
    expect(noAuth.body.error.code).toBe('UNAUTHENTICATED');
  });
});

describe('project creation', () => {
  it('enforces roles, key uniqueness, org-member references and strict validation', async () => {
    const app = createTestApp();
    const { owner, admin, manager, developer, viewer, organizationId } = await setupRoleOrg(app);
    const outsider = await registerUser(app, {
      name: 'Other Org Owner',
      email: 'other.owner@example.com',
      organizationName: 'Other Org',
    });
    const otherOrganizationId = outsider.response.body.data.memberships[0].organizationId as string;

    const created = await createProject(app, manager.cookie, {
      organizationId,
      key: 'DEV',
      name: 'Developer Portal',
      description: 'Internal tools',
      status: 'ACTIVE',
      startDate: '2026-01-15',
      targetDate: '2026-06-15',
      memberIds: [developer.userId],
    });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({
      id: expect.any(String),
      key: 'DEV',
      name: 'Developer Portal',
      description: 'Internal tools',
      status: 'ACTIVE',
      startDate: '2026-01-15',
      targetDate: '2026-06-15',
      archivedAt: null,
      progress: { totalIssues: 0, doneIssues: 0, percent: 0 },
      activeSprint: null,
      memberCount: 2,
      createdBy: {
        id: manager.userId,
        name: 'Manager User',
        email: 'manager@example.com',
      },
      statusCounts: { BACKLOG: 0, TODO: 0, IN_PROGRESS: 0, IN_REVIEW: 0, DONE: 0 },
      capabilities: {
        canEdit: true,
        canManageMembers: true,
        canArchive: false,
        canRestore: false,
        canCreateIssue: true,
        canManageSprints: true,
        canManageLabels: true,
      },
    });
    expect(created.body.data.members).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          userId: manager.userId,
          name: 'Manager User',
          email: 'manager@example.com',
          addedAt: expect.any(String),
        }),
        expect.objectContaining({
          userId: developer.userId,
          name: 'Developer User',
          email: 'developer@example.com',
          addedAt: expect.any(String),
        }),
      ]),
    );
    expect(created.body.data.members).toHaveLength(2);
    expect(new Date(created.body.data.createdAt).toString()).not.toBe('Invalid Date');

    const creatorMembership = await prisma.projectMember.findUnique({
      where: {
        projectId_userId: { projectId: created.body.data.id as string, userId: manager.userId },
      },
    });
    expect(creatorMembership).not.toBeNull();

    const adminCreated = await createProject(app, admin.cookie, {
      organizationId,
      key: 'ADM',
      name: 'Admin Project',
    });
    expect(adminCreated.status).toBe(201);
    const ownerCreated = await createProject(app, owner.cookie, {
      organizationId,
      key: 'OWN',
      name: 'Owner Project',
    });
    expect(ownerCreated.status).toBe(201);

    for (const member of [developer, viewer]) {
      const denied = await createProject(app, member.cookie, {
        organizationId,
        key: 'DENY',
        name: 'Denied Project',
      });
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe('FORBIDDEN');
    }

    const duplicateKey = await createProject(app, manager.cookie, {
      organizationId,
      key: 'DEV',
      name: 'Duplicate Key',
    });
    expect(duplicateKey.status).toBe(409);
    expect(duplicateKey.body.error.code).toBe('CONFLICT');
    expect(await prisma.project.count({ where: { key: 'DEV' } })).toBe(1);

    const sameKeyOtherOrg = await createProject(app, outsider.cookie, {
      organizationId: otherOrganizationId,
      key: 'DEV',
      name: 'Other Dev Portal',
    });
    expect(sameKeyOtherOrg.status).toBe(201);
    expect(await prisma.project.count({ where: { key: 'DEV' } })).toBe(2);

    const nonMemberOrg = await createProject(app, outsider.cookie, {
      organizationId,
      key: 'HACK',
      name: 'Hijack',
    });
    expect(nonMemberOrg.status).toBe(404);
    expect(nonMemberOrg.body.error.code).toBe('NOT_FOUND');

    const missingOrg = await createProject(app, owner.cookie, {
      organizationId: randomUUID(),
      key: 'NONE',
      name: 'No Org',
    });
    expect(missingOrg.status).toBe(404);

    const injectedMember = await createProject(app, owner.cookie, {
      organizationId,
      key: 'INJ',
      name: 'Injected Member',
      memberIds: [outsider.userId],
    });
    expect(injectedMember.status).toBe(404);
    expect(injectedMember.body.error.code).toBe('NOT_FOUND');
    expect(await prisma.project.findFirst({ where: { key: 'INJ' } })).toBeNull();

    const unknownMember = await createProject(app, owner.cookie, {
      organizationId,
      key: 'UNK',
      name: 'Unknown Member',
      memberIds: [randomUUID()],
    });
    expect(unknownMember.status).toBe(404);

    const invalidPayloads: Array<{ body: Record<string, unknown>; field: string }> = [
      { body: { organizationId, key: 'dev', name: 'Lowercase Key' }, field: 'key' },
      { body: { organizationId, key: 'A', name: 'Too Short' }, field: 'key' },
      { body: { organizationId, key: 'A123456', name: 'Too Long' }, field: 'key' },
      {
        body: {
          organizationId,
          key: 'BAD1',
          name: 'Bad Dates',
          startDate: '2026-05-01',
          targetDate: '2026-04-30',
        },
        field: 'targetDate',
      },
      {
        body: { organizationId, key: 'BAD2', name: 'Bad Calendar Date', startDate: '2026-02-30' },
        field: 'startDate',
      },
      {
        body: { organizationId, key: 'BAD3', name: 'Bad Status', status: 'ARCHIVED' },
        field: 'status',
      },
      {
        body: { organizationId, key: 'BAD4', name: 'Extra Field', createdById: owner.userId },
        field: '_root',
      },
      {
        body: { organizationId, key: 'BAD5', name: 'Empty Members', memberIds: [] },
        field: 'memberIds',
      },
      {
        body: { organizationId, key: 'BAD6', name: 'Bad Member', memberIds: ['not-a-uuid'] },
        field: 'memberIds.0',
      },
      { body: { organizationId, key: 'BAD7', name: '   ' }, field: 'name' },
    ];
    for (const { body, field } of invalidPayloads) {
      const response = await createProject(app, owner.cookie, body);
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(response.body.error.details.fieldErrors[field as string]?.length).toBeGreaterThan(0);
    }

    const noAuth = await createProject(app, '', {
      organizationId,
      key: 'NOAUTH',
      name: 'No Auth',
    });
    expect(noAuth.status).toBe(401);
    expect(await prisma.project.findFirst({ where: { key: 'NOAUTH' } })).toBeNull();

    const invalidId = await request(app)
      .get('/api/projects/not-a-uuid')
      .set('Cookie', owner.cookie);
    expect(invalidId.status).toBe(400);
    const missingProject = await request(app)
      .get(`/api/projects/${randomUUID()}`)
      .set('Cookie', owner.cookie);
    expect(missingProject.status).toBe(404);
  });
});

describe('project progress, counts and active sprint', () => {
  it('computes progress and status counts from non-deleted issues and includes the active sprint', async () => {
    const app = createTestApp();
    const { owner, organizationId } = await setupRoleOrg(app);

    const created = await createProject(app, owner.cookie, {
      organizationId,
      key: 'MET',
      name: 'Metrics Project',
    });
    expect(created.status).toBe(201);
    const projectId = created.body.data.id as string;

    const other = await createProject(app, owner.cookie, {
      organizationId,
      key: 'ISO',
      name: 'Isolated Project',
    });
    const otherProjectId = other.body.data.id as string;

    const issueBase = {
      organizationId,
      projectId,
      title: 'Issue',
      type: 'TASK' as const,
      reporterId: owner.userId,
    };
    await prisma.issue.createMany({
      data: [
        { ...issueBase, number: 1, title: 'Backlog', status: 'BACKLOG' },
        { ...issueBase, number: 2, title: 'Todo', status: 'TODO' },
        { ...issueBase, number: 3, title: 'In Progress', status: 'IN_PROGRESS' },
        { ...issueBase, number: 4, title: 'In Review', status: 'IN_REVIEW' },
        { ...issueBase, number: 5, title: 'Done 1', status: 'DONE' },
        { ...issueBase, number: 6, title: 'Done 2', status: 'DONE' },
        {
          ...issueBase,
          number: 7,
          title: 'Deleted Done',
          status: 'DONE',
          deletedAt: new Date('2026-01-10T00:00:00.000Z'),
        },
      ],
    });
    await prisma.issue.create({
      data: {
        organizationId,
        projectId: otherProjectId,
        number: 1,
        title: 'Other Done',
        type: 'TASK',
        status: 'DONE',
        reporterId: owner.userId,
      },
    });

    const sprintDate = (value: string) => new Date(`${value}T00:00:00.000Z`);
    const completedSprint = await prisma.sprint.create({
      data: {
        organizationId,
        projectId,
        name: 'Sprint 0',
        startDate: sprintDate('2026-01-01'),
        endDate: sprintDate('2026-01-14'),
        status: 'COMPLETED',
        completedAt: new Date('2026-01-14T00:00:00.000Z'),
        completedPoints: 10,
        createdById: owner.userId,
      },
    });
    const activeSprint = await prisma.sprint.create({
      data: {
        organizationId,
        projectId,
        name: 'Sprint 1',
        startDate: sprintDate('2026-01-15'),
        endDate: sprintDate('2026-01-28'),
        status: 'ACTIVE',
        createdById: owner.userId,
      },
    });
    await prisma.sprint.create({
      data: {
        organizationId,
        projectId,
        name: 'Sprint 2',
        startDate: sprintDate('2026-01-29'),
        endDate: sprintDate('2026-02-11'),
        status: 'PLANNED',
        createdById: owner.userId,
      },
    });
    expect(completedSprint.status).toBe('COMPLETED');

    const detail = await request(app).get(`/api/projects/${projectId}`).set('Cookie', owner.cookie);
    expect(detail.status).toBe(200);
    expect(detail.body.data).toMatchObject({
      id: projectId,
      progress: { totalIssues: 6, doneIssues: 2, percent: 33 },
      statusCounts: { BACKLOG: 1, TODO: 1, IN_PROGRESS: 1, IN_REVIEW: 1, DONE: 2 },
      activeSprint: { id: activeSprint.id, name: 'Sprint 1', endDate: '2026-01-28' },
      memberCount: 1,
      createdBy: { id: owner.userId, name: 'Owner User', email: 'owner@example.com' },
      capabilities: {
        canEdit: true,
        canManageMembers: true,
        canArchive: true,
        canRestore: true,
        canCreateIssue: true,
        canManageSprints: true,
        canManageLabels: true,
      },
    });
    expect(detail.body.data.members).toHaveLength(1);
    expect(detail.body.data.members[0]).toMatchObject({
      userId: owner.userId,
      name: 'Owner User',
      email: 'owner@example.com',
    });

    const list = await request(app)
      .get('/api/projects')
      .query({ organizationId })
      .set('Cookie', owner.cookie);
    expect(list.status).toBe(200);
    const summary = list.body.data.find((item: { id: string }) => item.id === projectId);
    expect(summary).toMatchObject({
      progress: { totalIssues: 6, doneIssues: 2, percent: 33 },
      activeSprint: { id: activeSprint.id, name: 'Sprint 1', endDate: '2026-01-28' },
      memberCount: 1,
    });
    expect(summary.statusCounts).toBeUndefined();

    const emptyDetail = await request(app)
      .get(`/api/projects/${otherProjectId}`)
      .set('Cookie', owner.cookie);
    expect(emptyDetail.status).toBe(200);
    expect(emptyDetail.body.data).toMatchObject({
      progress: { totalIssues: 1, doneIssues: 1, percent: 100 },
      statusCounts: { BACKLOG: 0, TODO: 0, IN_PROGRESS: 0, IN_REVIEW: 0, DONE: 1 },
      activeSprint: null,
    });

    const emptyProject = await createProject(app, owner.cookie, {
      organizationId,
      key: 'ZER',
      name: 'Zero Project',
    });
    const zeroDetail = await request(app)
      .get(`/api/projects/${emptyProject.body.data.id as string}`)
      .set('Cookie', owner.cookie);
    expect(zeroDetail.status).toBe(200);
    expect(zeroDetail.body.data).toMatchObject({
      progress: { totalIssues: 0, doneIssues: 0, percent: 0 },
      statusCounts: { BACKLOG: 0, TODO: 0, IN_PROGRESS: 0, IN_REVIEW: 0, DONE: 0 },
      activeSprint: null,
    });
  });
});

describe('project archive and restore', () => {
  it('soft-archives idempotently, hides archived projects by default and enforces restore rules', async () => {
    const app = createTestApp();
    const { owner, manager, developer, viewer, organizationId } = await setupRoleOrg(app);

    const created = await createProject(app, owner.cookie, {
      organizationId,
      key: 'ARC',
      name: 'Archive Project',
      status: 'ACTIVE',
      startDate: '2026-01-01',
      targetDate: '2026-01-31',
      memberIds: [manager.userId, developer.userId, viewer.userId],
    });
    expect(created.status).toBe(201);
    const projectId = created.body.data.id as string;

    const managerDelete = await request(app)
      .delete(`/api/projects/${projectId}`)
      .set('Cookie', manager.cookie);
    expect(managerDelete.status).toBe(403);

    const developerEdit = await request(app)
      .patch(`/api/projects/${projectId}`)
      .set('Cookie', developer.cookie)
      .send({ name: 'Denied' });
    expect(developerEdit.status).toBe(403);

    const managerEdit = await request(app)
      .patch(`/api/projects/${projectId}`)
      .set('Cookie', manager.cookie)
      .send({ name: 'Manager Renamed' });
    expect(managerEdit.status).toBe(200);
    expect(managerEdit.body.data.name).toBe('Manager Renamed');

    const invalidMergedStart = await request(app)
      .patch(`/api/projects/${projectId}`)
      .set('Cookie', manager.cookie)
      .send({ startDate: '2026-02-01' });
    expect(invalidMergedStart.status).toBe(422);
    expect(invalidMergedStart.body.error.code).toBe('BUSINESS_RULE');

    const validDateEdit = await request(app)
      .patch(`/api/projects/${projectId}`)
      .set('Cookie', manager.cookie)
      .send({ targetDate: null, startDate: '2026-02-01' });
    expect(validDateEdit.status).toBe(200);
    expect(validDateEdit.body.data.startDate).toBe('2026-02-01');
    expect(validDateEdit.body.data.targetDate).toBeNull();

    const invalidMergedTarget = await request(app)
      .patch(`/api/projects/${projectId}`)
      .set('Cookie', owner.cookie)
      .send({ targetDate: '2026-01-01' });
    expect(invalidMergedTarget.status).toBe(422);
    expect(invalidMergedTarget.body.error.code).toBe('BUSINESS_RULE');

    const immutableKeyEdit = await request(app)
      .patch(`/api/projects/${projectId}`)
      .set('Cookie', owner.cookie)
      .send({ key: 'NEW' });
    expect(immutableKeyEdit.status).toBe(400);
    expect(immutableKeyEdit.body.error.code).toBe('VALIDATION_ERROR');

    const archived = await request(app)
      .delete(`/api/projects/${projectId}`)
      .set('Cookie', owner.cookie);
    expect(archived.status).toBe(204);
    const stored = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
    expect(stored.status).toBe('ARCHIVED');
    expect(stored.archivedAt).not.toBeNull();
    const firstArchivedAt = stored.archivedAt?.toISOString();

    const archivedAgain = await request(app)
      .delete(`/api/projects/${projectId}`)
      .set('Cookie', owner.cookie);
    expect(archivedAgain.status).toBe(204);
    const storedAgain = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
    expect(storedAgain.archivedAt?.toISOString()).toBe(firstArchivedAt);

    const defaultList = await request(app)
      .get('/api/projects')
      .query({ organizationId })
      .set('Cookie', owner.cookie);
    expect(defaultList.status).toBe(200);
    expect(defaultList.body.data).toHaveLength(0);

    const withArchived = await request(app)
      .get('/api/projects')
      .query({ organizationId, includeArchived: 'true' })
      .set('Cookie', owner.cookie);
    expect(withArchived.status).toBe(200);
    expect(withArchived.body.data).toHaveLength(1);
    expect(withArchived.body.data[0]).toMatchObject({
      id: projectId,
      status: 'ARCHIVED',
      archivedAt: expect.any(String),
    });

    const archivedStatus = await request(app)
      .get('/api/projects')
      .query({ organizationId, includeArchived: 'true', status: 'ARCHIVED' })
      .set('Cookie', owner.cookie);
    expect(archivedStatus.status).toBe(200);
    expect(archivedStatus.body.data).toHaveLength(1);

    const archivedDetail = await request(app)
      .get(`/api/projects/${projectId}`)
      .set('Cookie', owner.cookie);
    expect(archivedDetail.status).toBe(200);
    expect(archivedDetail.body.data.status).toBe('ARCHIVED');
    expect(archivedDetail.body.data.capabilities).toEqual({
      canEdit: false,
      canManageMembers: false,
      canArchive: false,
      canRestore: true,
      canCreateIssue: false,
      canManageSprints: false,
      canManageLabels: true,
    });

    const archivedManagerDetail = await request(app)
      .get(`/api/projects/${projectId}`)
      .set('Cookie', manager.cookie);
    expect(archivedManagerDetail.status).toBe(200);
    expect(archivedManagerDetail.body.data.capabilities).toEqual({
      canEdit: false,
      canManageMembers: false,
      canArchive: false,
      canRestore: false,
      canCreateIssue: false,
      canManageSprints: false,
      canManageLabels: true,
    });

    const managerArchivedEdit = await request(app)
      .patch(`/api/projects/${projectId}`)
      .set('Cookie', manager.cookie)
      .send({ name: 'Should Fail' });
    expect(managerArchivedEdit.status).toBe(409);
    expect(managerArchivedEdit.body.error.code).toBe('PROJECT_ARCHIVED');

    const ownerArchivedEdit = await request(app)
      .patch(`/api/projects/${projectId}`)
      .set('Cookie', owner.cookie)
      .send({ name: 'Owner Should Fail' });
    expect(ownerArchivedEdit.status).toBe(409);
    expect(ownerArchivedEdit.body.error.code).toBe('PROJECT_ARCHIVED');

    const mixedRestore = await request(app)
      .patch(`/api/projects/${projectId}`)
      .set('Cookie', owner.cookie)
      .send({ status: 'ACTIVE', name: 'Mixed Restore' });
    expect(mixedRestore.status).toBe(409);
    expect(mixedRestore.body.error.code).toBe('PROJECT_ARCHIVED');

    const managerRestore = await request(app)
      .patch(`/api/projects/${projectId}`)
      .set('Cookie', manager.cookie)
      .send({ status: 'PLANNED' });
    expect(managerRestore.status).toBe(403);
    expect(managerRestore.body.error.code).toBe('FORBIDDEN');

    const archiveViaPatch = await request(app)
      .patch(`/api/projects/${projectId}`)
      .set('Cookie', owner.cookie)
      .send({ status: 'ARCHIVED' });
    expect(archiveViaPatch.status).toBe(400);

    const archivedAddMember = await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set('Cookie', manager.cookie)
      .send({ userIds: [viewer.userId] });
    expect(archivedAddMember.status).toBe(409);
    expect(archivedAddMember.body.error.code).toBe('PROJECT_ARCHIVED');

    const archivedRemoveMember = await request(app)
      .delete(`/api/projects/${projectId}/members/${viewer.userId}`)
      .set('Cookie', manager.cookie);
    expect(archivedRemoveMember.status).toBe(409);
    expect(archivedRemoveMember.body.error.code).toBe('PROJECT_ARCHIVED');

    const restored = await request(app)
      .patch(`/api/projects/${projectId}`)
      .set('Cookie', owner.cookie)
      .send({ status: 'ACTIVE' });
    expect(restored.status).toBe(200);
    expect(restored.body.data).toMatchObject({ status: 'ACTIVE', archivedAt: null });
    const storedRestored = await prisma.project.findUniqueOrThrow({ where: { id: projectId } });
    expect(storedRestored.archivedAt).toBeNull();

    const defaultListAfterRestore = await request(app)
      .get('/api/projects')
      .query({ organizationId })
      .set('Cookie', owner.cookie);
    expect(defaultListAfterRestore.status).toBe(200);
    expect(defaultListAfterRestore.body.data).toHaveLength(1);

    const managerEditAfterRestore = await request(app)
      .patch(`/api/projects/${projectId}`)
      .set('Cookie', manager.cookie)
      .send({ name: 'Restored And Edited' });
    expect(managerEditAfterRestore.status).toBe(200);
    expect(managerEditAfterRestore.body.data.name).toBe('Restored And Edited');
  });
});

describe('project members', () => {
  it('adds org members idempotently and enforces project manage capability', async () => {
    const app = createTestApp();
    const { owner, admin, manager, developer, viewer, organizationId } = await setupRoleOrg(app);
    const outsider = await registerUser(app, {
      name: 'Outsider User',
      email: 'outsider@example.com',
      organizationName: 'Other Org',
    });

    const created = await createProject(app, owner.cookie, {
      organizationId,
      key: 'MEM',
      name: 'Members Project',
      memberIds: [manager.userId],
    });
    expect(created.status).toBe(201);
    const projectId = created.body.data.id as string;

    const initialMembers = await request(app)
      .get(`/api/projects/${projectId}/members`)
      .set('Cookie', owner.cookie);
    expect(initialMembers.status).toBe(200);
    expect(initialMembers.body.data).toHaveLength(2);
    expect(initialMembers.body.data.map((member: { name: string }) => member.name)).toEqual([
      'Manager User',
      'Owner User',
    ]);
    for (const member of initialMembers.body.data) {
      expect(member).toEqual({
        userId: expect.any(String),
        name: expect.any(String),
        email: expect.any(String),
        addedAt: expect.any(String),
      });
    }

    const invisibleMembers = await request(app)
      .get(`/api/projects/${projectId}/members`)
      .set('Cookie', developer.cookie);
    expect(invisibleMembers.status).toBe(404);

    const added = await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set('Cookie', manager.cookie)
      .send({ userIds: [developer.userId, viewer.userId] });
    expect(added.status).toBe(201);
    expect(added.body.data).toHaveLength(2);
    expect(added.body.data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          userId: developer.userId,
          name: 'Developer User',
          email: 'developer@example.com',
          addedAt: expect.any(String),
        }),
        expect.objectContaining({
          userId: viewer.userId,
          name: 'Viewer User',
          email: 'viewer@example.com',
          addedAt: expect.any(String),
        }),
      ]),
    );
    const developerAddedAt = added.body.data.find(
      (member: { userId: string }) => member.userId === developer.userId,
    ).addedAt as string;
    expect(await prisma.projectMember.count({ where: { projectId } })).toBe(4);

    const readded = await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set('Cookie', manager.cookie)
      .send({ userIds: [developer.userId] });
    expect(readded.status).toBe(201);
    expect(readded.body.data).toHaveLength(1);
    expect(readded.body.data[0].userId).toBe(developer.userId);
    expect(readded.body.data[0].addedAt).toBe(developerAddedAt);
    expect(await prisma.projectMember.count({ where: { projectId } })).toBe(4);

    const adminAdded = await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set('Cookie', admin.cookie)
      .send({ userIds: [admin.userId] });
    expect(adminAdded.status).toBe(201);
    expect(await prisma.projectMember.count({ where: { projectId } })).toBe(5);

    const developerAdd = await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set('Cookie', developer.cookie)
      .send({ userIds: [viewer.userId] });
    expect(developerAdd.status).toBe(403);
    expect(developerAdd.body.error.code).toBe('FORBIDDEN');

    const viewerAdd = await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set('Cookie', viewer.cookie)
      .send({ userIds: [viewer.userId] });
    expect(viewerAdd.status).toBe(403);

    const outsiderAdd = await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set('Cookie', owner.cookie)
      .send({ userIds: [outsider.userId] });
    expect(outsiderAdd.status).toBe(404);
    expect(outsiderAdd.body.error.code).toBe('NOT_FOUND');

    const unknownUserAdd = await request(app)
      .post(`/api/projects/${projectId}/members`)
      .set('Cookie', owner.cookie)
      .send({ userIds: [randomUUID()] });
    expect(unknownUserAdd.status).toBe(404);
    expect(await prisma.projectMember.count({ where: { projectId } })).toBe(5);

    const invalidAdds = [
      { userIds: [] },
      { userIds: ['not-a-uuid'] },
      { userIds: Array.from({ length: 51 }, () => randomUUID()) },
      { userIds: [developer.userId], extra: true },
    ];
    for (const body of invalidAdds) {
      const response = await request(app)
        .post(`/api/projects/${projectId}/members`)
        .set('Cookie', owner.cookie)
        .send(body);
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
    }

    const removed = await request(app)
      .delete(`/api/projects/${projectId}/members/${viewer.userId}`)
      .set('Cookie', manager.cookie);
    expect(removed.status).toBe(204);
    expect(
      await prisma.projectMember.findUnique({
        where: { projectId_userId: { projectId, userId: viewer.userId } },
      }),
    ).toBeNull();

    const removedAgain = await request(app)
      .delete(`/api/projects/${projectId}/members/${viewer.userId}`)
      .set('Cookie', manager.cookie);
    expect(removedAgain.status).toBe(404);

    const developerRemove = await request(app)
      .delete(`/api/projects/${projectId}/members/${manager.userId}`)
      .set('Cookie', developer.cookie);
    expect(developerRemove.status).toBe(403);

    const outsiderRemove = await request(app)
      .delete(`/api/projects/${projectId}/members/${manager.userId}`)
      .set('Cookie', outsider.cookie);
    expect(outsiderRemove.status).toBe(404);

    const creatorRemove = await request(app)
      .delete(`/api/projects/${projectId}/members/${owner.userId}`)
      .set('Cookie', owner.cookie);
    expect(creatorRemove.status).toBe(422);
    expect(creatorRemove.body.error.code).toBe('BUSINESS_RULE');

    const noAuthMembers = await request(app).get(`/api/projects/${projectId}/members`);
    expect(noAuthMembers.status).toBe(401);

    const badParam = await request(app)
      .delete(`/api/projects/${projectId}/members/not-a-uuid`)
      .set('Cookie', owner.cookie);
    expect(badParam.status).toBe(400);
  });

  it('unassigns only the removed member issues in the target project', async () => {
    const app = createTestApp();
    const { owner, manager, developer, organizationId } = await setupRoleOrg(app);

    const projectOne = await createProject(app, owner.cookie, {
      organizationId,
      key: 'ONE',
      name: 'Project One',
      memberIds: [manager.userId, developer.userId],
    });
    const projectTwo = await createProject(app, owner.cookie, {
      organizationId,
      key: 'TWO',
      name: 'Project Two',
      memberIds: [developer.userId],
    });
    expect(projectOne.status).toBe(201);
    expect(projectTwo.status).toBe(201);
    const projectOneId = projectOne.body.data.id as string;
    const projectTwoId = projectTwo.body.data.id as string;

    const issueBase = {
      organizationId,
      title: 'Assigned issue',
      type: 'TASK' as const,
      status: 'TODO' as const,
      reporterId: owner.userId,
    };
    const p1DevIssue = await prisma.issue.create({
      data: {
        ...issueBase,
        projectId: projectOneId,
        number: 1,
        assigneeId: developer.userId,
      },
    });
    const p1ManagerIssue = await prisma.issue.create({
      data: {
        ...issueBase,
        projectId: projectOneId,
        number: 2,
        assigneeId: manager.userId,
      },
    });
    const p2DevIssue = await prisma.issue.create({
      data: {
        ...issueBase,
        projectId: projectTwoId,
        number: 1,
        assigneeId: developer.userId,
      },
    });

    const removed = await request(app)
      .delete(`/api/projects/${projectOneId}/members/${developer.userId}`)
      .set('Cookie', owner.cookie);
    expect(removed.status).toBe(204);

    const [storedP1Dev, storedP1Manager, storedP2Dev] = await Promise.all([
      prisma.issue.findUniqueOrThrow({ where: { id: p1DevIssue.id } }),
      prisma.issue.findUniqueOrThrow({ where: { id: p1ManagerIssue.id } }),
      prisma.issue.findUniqueOrThrow({ where: { id: p2DevIssue.id } }),
    ]);
    expect(storedP1Dev.assigneeId).toBeNull();
    expect(storedP1Manager.assigneeId).toBe(manager.userId);
    expect(storedP2Dev.assigneeId).toBe(developer.userId);

    expect(
      await prisma.projectMember.findUnique({
        where: {
          projectId_userId: { projectId: projectOneId, userId: developer.userId },
        },
      }),
    ).toBeNull();
    expect(
      await prisma.projectMember.findUnique({
        where: {
          projectId_userId: { projectId: projectTwoId, userId: developer.userId },
        },
      }),
    ).not.toBeNull();

    const creatorRemove = await request(app)
      .delete(`/api/projects/${projectOneId}/members/${owner.userId}`)
      .set('Cookie', owner.cookie);
    expect(creatorRemove.status).toBe(422);
    expect(creatorRemove.body.error.code).toBe('BUSINESS_RULE');

    const missingMember = await request(app)
      .delete(`/api/projects/${projectOneId}/members/${randomUUID()}`)
      .set('Cookie', owner.cookie);
    expect(missingMember.status).toBe(404);

    const missingProject = await request(app)
      .delete(`/api/projects/${randomUUID()}/members/${developer.userId}`)
      .set('Cookie', owner.cookie);
    expect(missingProject.status).toBe(404);

    const ownerRemoveManager = await request(app)
      .delete(`/api/projects/${projectOneId}/members/${manager.userId}`)
      .set('Cookie', owner.cookie);
    expect(ownerRemoveManager.status).toBe(204);
    const storedManagerIssue = await prisma.issue.findUniqueOrThrow({
      where: { id: p1ManagerIssue.id },
    });
    expect(storedManagerIssue.assigneeId).toBeNull();
  });
});
