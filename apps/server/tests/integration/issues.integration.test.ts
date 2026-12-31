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
    organizationName: 'Issue Org',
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

function createProject(
  app: ReturnType<typeof createTestApp>,
  cookie: string,
  body: Record<string, unknown>,
) {
  return request(app).post('/api/projects').set('Cookie', cookie).send(body);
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
  const response = await createProject(app, owner.cookie, {
    organizationId,
    key: options.key ?? 'DEV',
    name: options.name ?? 'Developer Portal',
    status: options.status ?? 'ACTIVE',
    ...(options.memberIds ? { memberIds: options.memberIds } : {}),
  });
  expect(response.status).toBe(201);
  return response.body.data as { id: string; key: string; name: string };
}

function createLabel(
  app: ReturnType<typeof createTestApp>,
  cookie: string,
  organizationId: string,
  name: string,
  color = '#2563EB',
) {
  return request(app)
    .post(`/api/organizations/${organizationId}/labels`)
    .set('Cookie', cookie)
    .send({ name, color });
}

function postIssue(
  app: ReturnType<typeof createTestApp>,
  cookie: string,
  body: Record<string, unknown>,
) {
  return request(app).post('/api/issues').set('Cookie', cookie).send(body);
}

async function createSprint(
  project: { id: string },
  organizationId: string,
  createdById: string,
  name: string,
  status: 'PLANNED' | 'ACTIVE' | 'COMPLETED' = 'PLANNED',
) {
  const date = (value: string) => new Date(`${value}T00:00:00.000Z`);
  return prisma.sprint.create({
    data: {
      organizationId,
      projectId: project.id,
      name,
      startDate: date('2026-01-01'),
      endDate: date('2026-01-14'),
      status,
      ...(status === 'ACTIVE' ? { startedAt: new Date('2026-01-01T00:00:00.000Z') } : {}),
      createdById,
    },
  });
}

beforeEach(async () => {
  await resetTestDatabase();
});

afterAll(async () => {
  await closeTestDatabase();
});

describe('issue creation, identifiers and references', () => {
  it('creates issues with sequential identifiers, server-derived ownership and activity', async () => {
    const app = createTestApp();
    const { owner, manager, developer, viewer, organizationId } = await setupRoleOrg(app);
    const project = await setupProject(app, owner, organizationId, {
      memberIds: [manager.userId, developer.userId, viewer.userId],
    });

    const labelResponse = await createLabel(
      app,
      owner.cookie,
      organizationId,
      'Backend',
      '#112233',
    );
    expect(labelResponse.status).toBe(201);
    const label = labelResponse.body.data as { id: string; name: string };
    const sprint = await createSprint(project, organizationId, owner.userId, 'Sprint 1', 'ACTIVE');

    const created = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: '  Fix login crash  ',
      description: '  Reproduce on submit  ',
      type: 'BUG',
      priority: 'HIGH',
      status: 'TODO',
      assigneeId: manager.userId,
      sprintId: sprint.id,
      labelIds: [label.id, label.id],
      dueDate: '2027-07-01',
      estimate: 5,
    });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({
      id: expect.any(String),
      identifier: 'DEV-1',
      projectKey: 'DEV',
      number: 1,
      title: 'Fix login crash',
      description: 'Reproduce on submit',
      type: 'BUG',
      status: 'TODO',
      priority: 'HIGH',
      assignee: { id: manager.userId, name: 'Manager User' },
      reporter: { id: developer.userId, name: 'Developer User' },
      labels: [{ id: label.id, name: 'Backend', color: '#112233' }],
      sprint: { id: sprint.id, name: 'Sprint 1', status: 'ACTIVE' },
      project: { id: project.id, key: 'DEV', name: 'Developer Portal', status: 'ACTIVE' },
      dueDate: '2027-07-01',
      estimate: 5,
      completedAt: null,
      deletedAt: null,
      isOverdue: false,
      capabilities: {
        canEdit: true,
        canTransition: true,
        canDelete: false,
        canComment: true,
      },
      allowedTransitions: ['BACKLOG', 'IN_PROGRESS'],
    });
    expect(Object.keys(created.body.data).sort()).toEqual(
      [
        'assignee',
        'capabilities',
        'completedAt',
        'createdAt',
        'deletedAt',
        'description',
        'dueDate',
        'estimate',
        'id',
        'identifier',
        'isOverdue',
        'labels',
        'number',
        'priority',
        'project',
        'projectKey',
        'reporter',
        'sprint',
        'status',
        'title',
        'type',
        'updatedAt',
        'allowedTransitions',
      ].sort(),
    );
    expect(created.body.data.capabilities.canDelete).toBe(false);
    expect(created.body.data.labels[0].createdAt).toEqual(expect.any(String));

    const createdActivity = await prisma.activity.findMany({
      where: { projectId: project.id },
    });
    expect(createdActivity).toHaveLength(1);
    expect(createdActivity[0]).toMatchObject({
      type: 'issue_created',
      actorId: developer.userId,
      issueId: created.body.data.id,
      isSeeded: false,
      metadata: {
        identifier: 'DEV-1',
        title: 'Fix login crash',
        status: 'TODO',
        priority: 'HIGH',
        type: 'BUG',
      },
    });

    const notifications = await prisma.notification.findMany({
      where: { projectId: project.id },
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      organizationId,
      userId: manager.userId,
      actorId: developer.userId,
      issueId: created.body.data.id,
      projectId: project.id,
      type: 'issue_assigned',
      isSeeded: false,
      readAt: null,
    });
    expect(notifications[0]?.title).toContain('DEV-1');
    expect(notifications[0]?.body).toContain('Developer User');

    const second = await postIssue(app, owner.cookie, {
      projectId: project.id,
      title: 'Second issue',
      type: 'TASK',
      priority: 'MEDIUM',
      assigneeId: owner.userId,
    });
    expect(second.status).toBe(201);
    expect(second.body.data).toMatchObject({
      identifier: 'DEV-2',
      number: 2,
      status: 'BACKLOG',
      description: '',
      allowedTransitions: ['TODO'],
    });
    expect(second.body.data.sprint).toBeNull();
    expect(second.body.data.dueDate).toBeNull();
    expect(second.body.data.estimate).toBeNull();
    expect(await prisma.notification.count({ where: { projectId: project.id } })).toBe(1);

    const viewerDetail = await request(app)
      .get(`/api/issues/${second.body.data.id}`)
      .set('Cookie', viewer.cookie);
    expect(viewerDetail.status).toBe(200);
    expect(viewerDetail.body.data.capabilities).toEqual({
      canEdit: false,
      canTransition: false,
      canDelete: false,
      canComment: false,
    });

    const updatedProject = await prisma.project.findUniqueOrThrow({ where: { id: project.id } });
    expect(updatedProject.issueCounter).toBe(2);
  }, 300_000);

  it('validates creation input and rejects unknown or cross-tenant references without side effects', async () => {
    const app = createTestApp();
    const { owner, developer, viewer, organizationId } = await setupRoleOrg(app);
    const project = await setupProject(app, owner, organizationId, {
      memberIds: [developer.userId, viewer.userId],
    });
    const otherProject = await setupProject(app, owner, organizationId, {
      key: 'OPS',
      name: 'Operations',
    });
    const operationsSprint = await createSprint(
      otherProject,
      organizationId,
      owner.userId,
      'Ops Sprint',
    );

    const outsider = await registerUser(app, {
      name: 'Outsider Owner',
      email: 'outsider@example.com',
      organizationName: 'Other Org',
    });
    const otherOrganizationId = outsider.response.body.data.memberships[0].organizationId as string;
    const foreignProject = await setupProject(app, outsider, otherOrganizationId, {
      key: 'OTH',
      name: 'Other Project',
    });
    const otherSprint = await createSprint(
      foreignProject,
      otherOrganizationId,
      outsider.userId,
      'Other Sprint',
    );
    const otherLabel = await createLabel(
      app,
      outsider.cookie,
      otherOrganizationId,
      'Foreign Label',
    );
    expect(otherLabel.status).toBe(201);
    const orgMember = await createOrgMemberWithoutProject(
      app,
      organizationId,
      'unassigned.orgmember@example.com',
    );

    const baseline = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Baseline issue',
      type: 'TASK',
      priority: 'MEDIUM',
    });
    expect(baseline.status).toBe(201);

    const valid = {
      projectId: project.id,
      title: 'Valid',
      type: 'BUG',
      priority: 'HIGH',
    };
    const invalidPayloads: Record<string, unknown>[] = [
      { ...valid, projectId: undefined },
      { ...valid, projectId: 'bad' },
      { ...valid, title: '   ' },
      { ...valid, title: 'x'.repeat(201) },
      { ...valid, description: 'x'.repeat(20001) },
      { ...valid, type: 'EPIC' },
      { ...valid, priority: 'CRITICAL' },
      { ...valid, status: 'DONE' },
      { ...valid, dueDate: '2026-02-30' },
      { ...valid, dueDate: '2026-2-3' },
      { ...valid, estimate: 101 },
      { ...valid, estimate: 1.5 },
      { ...valid, estimate: '3' },
      { ...valid, organizationId: otherOrganizationId },
      { ...valid, reporterId: outsider.userId },
      { ...valid, number: 99 },
      { ...valid, unknown: true },
    ];
    for (const payload of invalidPayloads) {
      const response = await postIssue(app, developer.cookie, payload);
      expect(response.status, JSON.stringify(payload)).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
    }

    const viewerDenied = await postIssue(app, viewer.cookie, valid);
    expect(viewerDenied.status).toBe(403);
    expect(viewerDenied.body.error.code).toBe('FORBIDDEN');

    const referenceCases: Array<{
      label: string;
      overrides: Record<string, unknown>;
      status: number;
      code: string;
    }> = [
      {
        label: 'missing project',
        overrides: { projectId: randomUUID() },
        status: 404,
        code: 'NOT_FOUND',
      },
      {
        label: 'cross-org project',
        overrides: { projectId: foreignProject.id },
        status: 404,
        code: 'NOT_FOUND',
      },
      {
        label: 'missing assignee',
        overrides: { assigneeId: randomUUID() },
        status: 404,
        code: 'NOT_FOUND',
      },
      {
        label: 'cross-org assignee',
        overrides: { assigneeId: outsider.userId },
        status: 404,
        code: 'NOT_FOUND',
      },
      {
        label: 'org member not in project',
        overrides: { assigneeId: orgMember.userId },
        status: 422,
        code: 'BUSINESS_RULE',
      },
      {
        label: 'missing sprint',
        overrides: { sprintId: randomUUID() },
        status: 404,
        code: 'NOT_FOUND',
      },
      {
        label: 'cross-org sprint',
        overrides: { sprintId: otherSprint.id },
        status: 404,
        code: 'NOT_FOUND',
      },
      {
        label: 'cross-project sprint',
        overrides: { sprintId: operationsSprint.id },
        status: 404,
        code: 'NOT_FOUND',
      },
      {
        label: 'missing label',
        overrides: { labelIds: [randomUUID()] },
        status: 404,
        code: 'NOT_FOUND',
      },
      {
        label: 'cross-org label',
        overrides: { labelIds: [otherLabel.body.data.id] },
        status: 404,
        code: 'NOT_FOUND',
      },
    ];
    for (const testCase of referenceCases) {
      const response = await postIssue(app, developer.cookie, { ...valid, ...testCase.overrides });
      expect(response.status, testCase.label).toBe(testCase.status);
      expect(response.body.error.code, testCase.label).toBe(testCase.code);
    }

    expect(await prisma.issue.count({ where: { projectId: project.id } })).toBe(1);
    expect(await prisma.activity.count({ where: { projectId: project.id } })).toBe(1);
    expect(await prisma.notification.count({ where: { projectId: project.id } })).toBe(0);
    const unchangedProject = await prisma.project.findUniqueOrThrow({ where: { id: project.id } });
    expect(unchangedProject.issueCounter).toBe(1);
  }, 300_000);

  it('serializes 20 parallel creations into unique sequential per-project numbers', async () => {
    const app = createTestApp();
    const { owner, developer, organizationId } = await setupRoleOrg(app);
    const projectA = await setupProject(app, owner, organizationId, {
      key: 'PAR',
      name: 'Parallel Project',
      memberIds: [developer.userId],
    });
    const projectB = await setupProject(app, owner, organizationId, {
      key: 'OTH',
      name: 'Other Parallel Project',
    });

    const createBodies = Array.from({ length: 20 }, (_, index) => ({
      projectId: projectA.id,
      title: `Parallel issue ${index + 1}`,
      type: 'TASK',
      priority: 'MEDIUM',
    }));
    const responses = await Promise.all(
      createBodies.map((body) => postIssue(app, developer.cookie, body)),
    );
    for (const response of responses) {
      expect(response.status).toBe(201);
    }
    const numbers = responses
      .map((response) => response.body.data.number as number)
      .sort((a, b) => a - b);
    expect(numbers).toEqual(Array.from({ length: 20 }, (_, index) => index + 1));
    const identifiers = new Set(
      responses.map((response) => response.body.data.identifier as string),
    );
    expect(identifiers.size).toBe(20);

    const projectARow = await prisma.project.findUniqueOrThrow({ where: { id: projectA.id } });
    expect(projectARow.issueCounter).toBe(20);
    expect(await prisma.issue.count({ where: { projectId: projectA.id } })).toBe(20);
    expect(
      await prisma.activity.count({ where: { projectId: projectA.id, type: 'issue_created' } }),
    ).toBe(20);

    const onCreateB = await postIssue(app, owner.cookie, {
      projectId: projectB.id,
      title: 'Other project first issue',
      type: 'TASK',
      priority: 'LOW',
    });
    expect(onCreateB.status).toBe(201);
    expect(onCreateB.body.data.identifier).toBe('OTH-1');
    expect(onCreateB.body.data.number).toBe(1);
  }, 300_000);
});

describe('issue updates, deletion and archived projects', () => {
  it('updates editable fields transactionally with field diffs and assignment notifications', async () => {
    const app = createTestApp();
    const { owner, manager, developer, viewer, organizationId } = await setupRoleOrg(app);
    const project = await setupProject(app, owner, organizationId, {
      memberIds: [manager.userId, developer.userId, viewer.userId],
    });
    const otherProject = await setupProject(app, owner, organizationId, {
      key: 'OPS',
      name: 'Operations',
    });
    const otherSprint = await createSprint(otherProject, organizationId, owner.userId, 'Ops');
    const activeSprint = await createSprint(
      project,
      organizationId,
      owner.userId,
      'Active Sprint',
      'ACTIVE',
    );
    const labelA = (await createLabel(app, owner.cookie, organizationId, 'Alpha')).body.data as {
      id: string;
    };
    const labelB = (await createLabel(app, owner.cookie, organizationId, 'Beta')).body.data as {
      id: string;
    };
    const outsider = await registerUser(app, {
      name: 'Outsider',
      email: 'update.outsider@example.com',
      organizationName: 'Other Org',
    });
    const otherOrganizationId = outsider.response.body.data.memberships[0].organizationId as string;
    const otherOrgLabel = await createLabel(app, outsider.cookie, otherOrganizationId, 'Foreign');
    const orgMember = await createOrgMemberWithoutProject(
      app,
      organizationId,
      'update.orgmember@example.com',
    );

    const created = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Initial title',
      description: 'Initial description',
      type: 'BUG',
      priority: 'LOW',
      assigneeId: developer.userId,
      labelIds: [labelA.id],
      dueDate: '2027-01-15',
      estimate: 3,
    });
    expect(created.status).toBe(201);
    expect(await prisma.notification.count({ where: { projectId: project.id } })).toBe(0);
    const issueId = created.body.data.id as string;

    const firstUpdate = await request(app)
      .patch(`/api/issues/${issueId}`)
      .set('Cookie', developer.cookie)
      .send({
        title: 'Updated title',
        description: 'Updated description',
        type: 'FEATURE',
        priority: 'URGENT',
        dueDate: '2027-02-01',
        estimate: 8,
        sprintId: activeSprint.id,
        labelIds: [labelA.id, labelB.id],
      });
    expect(firstUpdate.status).toBe(200);
    expect(firstUpdate.body.data).toMatchObject({
      identifier: 'DEV-1',
      title: 'Updated title',
      description: 'Updated description',
      type: 'FEATURE',
      priority: 'URGENT',
      dueDate: '2027-02-01',
      estimate: 8,
      sprint: { id: activeSprint.id, name: 'Active Sprint', status: 'ACTIVE' },
    });
    expect(
      (firstUpdate.body.data.labels as Array<{ name: string }>).map((label) => label.name),
    ).toEqual(['Alpha', 'Beta']);

    let activities = await prisma.activity.findMany({
      where: { issueId, type: 'issue_updated' },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    expect(activities).toHaveLength(1);
    expect(activities[0]).toMatchObject({
      actorId: developer.userId,
      issueId,
      projectId: project.id,
      organizationId,
      isSeeded: false,
    });
    const changes = (activities[0]?.metadata as { changes: Record<string, unknown> }).changes;
    expect(changes).toMatchObject({
      title: { from: 'Initial title', to: 'Updated title' },
      description: { from: 'Initial description', to: 'Updated description' },
      type: { from: 'BUG', to: 'FEATURE' },
      priority: { from: 'LOW', to: 'URGENT' },
      dueDate: { from: '2027-01-15', to: '2027-02-01' },
      estimate: { from: 3, to: 8 },
      sprintId: { from: null, to: activeSprint.id },
      labelIds: { from: [labelA.id], to: [labelA.id, labelB.id].sort() },
    });
    expect(await prisma.notification.count({ where: { projectId: project.id } })).toBe(0);

    const assign = await request(app)
      .patch(`/api/issues/${issueId}`)
      .set('Cookie', developer.cookie)
      .send({ assigneeId: manager.userId });
    expect(assign.status).toBe(200);
    expect(assign.body.data.assignee).toEqual({ id: manager.userId, name: 'Manager User' });

    const notifications = await prisma.notification.findMany({
      where: { projectId: project.id },
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      userId: manager.userId,
      actorId: developer.userId,
      issueId,
      type: 'issue_assigned',
      organizationId,
      projectId: project.id,
      isSeeded: false,
    });

    const sameAssignee = await request(app)
      .patch(`/api/issues/${issueId}`)
      .set('Cookie', developer.cookie)
      .send({ assigneeId: manager.userId, title: 'Title again' });
    expect(sameAssignee.status).toBe(200);
    expect(await prisma.notification.count({ where: { projectId: project.id } })).toBe(1);

    const clearAssignee = await request(app)
      .patch(`/api/issues/${issueId}`)
      .set('Cookie', developer.cookie)
      .send({ assigneeId: null });
    expect(clearAssignee.status).toBe(200);
    expect(clearAssignee.body.data.assignee).toBeNull();
    expect(await prisma.notification.count({ where: { projectId: project.id } })).toBe(1);

    const reassign = await request(app)
      .patch(`/api/issues/${issueId}`)
      .set('Cookie', developer.cookie)
      .send({ assigneeId: manager.userId });
    expect(reassign.status).toBe(200);
    expect(await prisma.notification.count({ where: { projectId: project.id } })).toBe(2);

    const selfAssign = await request(app)
      .patch(`/api/issues/${issueId}`)
      .set('Cookie', developer.cookie)
      .send({ assigneeId: developer.userId });
    expect(selfAssign.status).toBe(200);
    expect(await prisma.notification.count({ where: { projectId: project.id } })).toBe(2);

    const clearedFields = await request(app)
      .patch(`/api/issues/${issueId}`)
      .set('Cookie', developer.cookie)
      .send({ labelIds: [], dueDate: null, estimate: null, sprintId: null });
    expect(clearedFields.status).toBe(200);
    expect(clearedFields.body.data).toMatchObject({
      labels: [],
      dueDate: null,
      estimate: null,
      sprint: null,
    });

    activities = await prisma.activity.findMany({
      where: { issueId, type: 'issue_updated' },
    });
    expect(activities).toHaveLength(7);
    const clearedChanges = activities
      .map((activity) => (activity.metadata as { changes?: Record<string, unknown> }).changes)
      .find(
        (entry) =>
          entry &&
          'labelIds' in entry &&
          entry.dueDate &&
          (entry.dueDate as { to?: unknown }).to === null,
      );
    expect(clearedChanges).toMatchObject({
      labelIds: { from: [labelA.id, labelB.id].sort(), to: [] },
      dueDate: { from: '2027-02-01', to: null },
      estimate: { from: 8, to: null },
      sprintId: { from: activeSprint.id, to: null },
    });

    const activityCountBeforeNoop = await prisma.activity.count({ where: { issueId } });
    const notificationCountBeforeNoop = await prisma.notification.count({
      where: { projectId: project.id },
    });
    const noop = await request(app)
      .patch(`/api/issues/${issueId}`)
      .set('Cookie', developer.cookie)
      .send({ title: 'Title again' });
    expect(noop.status).toBe(200);
    const emptyNoop = await request(app)
      .patch(`/api/issues/${issueId}`)
      .set('Cookie', developer.cookie)
      .send({});
    expect(emptyNoop.status).toBe(200);
    expect(await prisma.activity.count({ where: { issueId } })).toBe(activityCountBeforeNoop);

    const forbiddenFields = [
      { status: 'DONE' },
      { reporterId: owner.userId },
      { number: 2 },
      { projectId: otherProject.id },
      { organizationId: otherOrganizationId },
      { deletedAt: null },
      { unknown: 'field' },
      { title: '' },
      { estimate: -1 },
    ];
    for (const body of forbiddenFields) {
      const response = await request(app)
        .patch(`/api/issues/${issueId}`)
        .set('Cookie', developer.cookie)
        .send(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
    }

    const invalidReferences = [
      { body: { assigneeId: randomUUID() }, status: 404, code: 'NOT_FOUND' },
      { body: { assigneeId: orgMember.userId }, status: 422, code: 'BUSINESS_RULE' },
      { body: { sprintId: otherSprint.id }, status: 404, code: 'NOT_FOUND' },
      { body: { labelIds: [otherOrgLabel.body.data.id] }, status: 404, code: 'NOT_FOUND' },
    ];
    for (const testCase of invalidReferences) {
      const response = await request(app)
        .patch(`/api/issues/${issueId}`)
        .set('Cookie', developer.cookie)
        .send(testCase.body);
      expect(response.status, JSON.stringify(testCase.body)).toBe(testCase.status);
      expect(response.body.error.code).toBe(testCase.code);
    }
    expect(await prisma.activity.count({ where: { issueId } })).toBe(activityCountBeforeNoop);
    expect(await prisma.notification.count({ where: { projectId: project.id } })).toBe(
      notificationCountBeforeNoop,
    );

    const viewerDenied = await request(app)
      .patch(`/api/issues/${issueId}`)
      .set('Cookie', viewer.cookie)
      .send({ title: 'Viewer edit' });
    expect(viewerDenied.status).toBe(403);

    const invalidId = await request(app)
      .patch('/api/issues/not-a-uuid')
      .set('Cookie', developer.cookie)
      .send({ title: 'Nope' });
    expect(invalidId.status).toBe(400);
    const missingId = await request(app)
      .patch(`/api/issues/${randomUUID()}`)
      .set('Cookie', developer.cookie)
      .send({ title: 'Nope' });
    expect(missingId.status).toBe(404);
  }, 300_000);

  it('soft deletes issues, hides them everywhere and never reuses identifiers or counters', async () => {
    const app = createTestApp();
    const { owner, admin, manager, developer, viewer, organizationId } = await setupRoleOrg(app);
    const project = await setupProject(app, owner, organizationId, {
      memberIds: [manager.userId, developer.userId, viewer.userId],
    });
    const created = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Delete me',
      type: 'BUG',
      priority: 'HIGH',
    });
    expect(created.status).toBe(201);
    const issueId = created.body.data.id as string;

    for (const actor of [developer, manager, viewer]) {
      const denied = await request(app)
        .delete(`/api/issues/${issueId}`)
        .set('Cookie', actor.cookie);
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe('FORBIDDEN');
    }

    const deleted = await request(app).delete(`/api/issues/${issueId}`).set('Cookie', admin.cookie);
    expect(deleted.status).toBe(204);
    expect(deleted.body).toEqual({});

    const stored = await prisma.issue.findUniqueOrThrow({ where: { id: issueId } });
    expect(stored.deletedAt).not.toBeNull();

    const deleteActivity = await prisma.activity.findFirst({
      where: { issueId, type: 'issue_deleted' },
    });
    expect(deleteActivity).toMatchObject({
      actorId: admin.userId,
      projectId: project.id,
      organizationId,
      isSeeded: false,
      metadata: { identifier: 'DEV-1', title: 'Delete me' },
    });

    const detail = await request(app).get(`/api/issues/${issueId}`).set('Cookie', owner.cookie);
    expect(detail.status).toBe(404);
    expect(detail.body.error.code).toBe('NOT_FOUND');
    const patch = await request(app)
      .patch(`/api/issues/${issueId}`)
      .set('Cookie', owner.cookie)
      .send({ title: 'Nope' });
    expect(patch.status).toBe(404);
    const repeatDelete = await request(app)
      .delete(`/api/issues/${issueId}`)
      .set('Cookie', owner.cookie);
    expect(repeatDelete.status).toBe(404);

    const listByProject = await request(app)
      .get('/api/issues')
      .query({ projectId: project.id })
      .set('Cookie', owner.cookie);
    expect(listByProject.status).toBe(200);
    expect(listByProject.body.data).toEqual([]);
    const listByOrg = await request(app)
      .get('/api/issues')
      .query({ organizationId })
      .set('Cookie', owner.cookie);
    expect(listByOrg.status).toBe(200);
    expect(listByOrg.body.data).toEqual([]);

    const board = await request(app)
      .get(`/api/projects/${project.id}/board`)
      .set('Cookie', owner.cookie);
    expect(board.status).toBe(200);
    expect(board.body.data.meta.counts).toEqual({
      BACKLOG: 0,
      TODO: 0,
      IN_PROGRESS: 0,
      IN_REVIEW: 0,
      DONE: 0,
    });

    const activity = await request(app)
      .get(`/api/projects/${project.id}/activity`)
      .set('Cookie', owner.cookie);
    expect(activity.status).toBe(200);
    expect(activity.body.data.map((item: { type: string }) => item.type).sort()).toEqual([
      'issue_created',
      'issue_deleted',
    ]);
    expect(
      activity.body.data.find((item: { type: string }) => item.type === 'issue_deleted').issue
        .identifier,
    ).toBe('DEV-1');

    const next = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Next issue',
      type: 'TASK',
      priority: 'LOW',
    });
    expect(next.status).toBe(201);
    expect(next.body.data.identifier).toBe('DEV-2');
    expect(next.body.data.number).toBe(2);
    const projectRow = await prisma.project.findUniqueOrThrow({ where: { id: project.id } });
    expect(projectRow.issueCounter).toBe(2);

    const ownerDeleteCandidate = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Owner deletes',
      type: 'TASK',
      priority: 'LOW',
    });
    const ownerDelete = await request(app)
      .delete(`/api/issues/${ownerDeleteCandidate.body.data.id}`)
      .set('Cookie', owner.cookie);
    expect(ownerDelete.status).toBe(204);

    const archived = await request(app)
      .delete(`/api/projects/${project.id}`)
      .set('Cookie', owner.cookie);
    expect(archived.status).toBe(204);

    const archivedCreate = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Blocked in archive',
      type: 'BUG',
      priority: 'HIGH',
    });
    expect(archivedCreate.status).toBe(409);
    expect(archivedCreate.body.error.code).toBe('PROJECT_ARCHIVED');
    const archivedPatch = await request(app)
      .patch(`/api/issues/${next.body.data.id}`)
      .set('Cookie', developer.cookie)
      .send({ title: 'Blocked edit' });
    expect(archivedPatch.status).toBe(409);
    expect(archivedPatch.body.error.code).toBe('PROJECT_ARCHIVED');
    const archivedDelete = await request(app)
      .delete(`/api/issues/${next.body.data.id}`)
      .set('Cookie', owner.cookie);
    expect(archivedDelete.status).toBe(409);
    expect(archivedDelete.body.error.code).toBe('PROJECT_ARCHIVED');

    const counterAfterArchive = await prisma.project.findUniqueOrThrow({
      where: { id: project.id },
    });
    expect(counterAfterArchive.issueCounter).toBe(3);

    const archivedDetail = await request(app)
      .get(`/api/issues/${next.body.data.id}`)
      .set('Cookie', developer.cookie);
    expect(archivedDetail.status).toBe(200);
    expect(archivedDetail.body.data.project.status).toBe('ARCHIVED');
    expect(archivedDetail.body.data.capabilities).toEqual({
      canEdit: false,
      canTransition: false,
      canDelete: false,
      canComment: false,
    });
    expect(archivedDetail.body.data.allowedTransitions).toEqual(['TODO']);

    const archivedBoard = await request(app)
      .get(`/api/projects/${project.id}/board`)
      .set('Cookie', developer.cookie);
    expect(archivedBoard.status).toBe(200);
    const archivedActivity = await request(app)
      .get(`/api/projects/${project.id}/activity`)
      .set('Cookie', developer.cookie);
    expect(archivedActivity.status).toBe(200);

    const restored = await request(app)
      .patch(`/api/projects/${project.id}`)
      .set('Cookie', owner.cookie)
      .send({ status: 'ACTIVE' });
    expect(restored.status).toBe(200);
    expect(restored.body.data.status).toBe('ACTIVE');

    const afterRestore = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'After restore',
      type: 'TASK',
      priority: 'LOW',
    });
    expect(afterRestore.status).toBe(201);
    expect(afterRestore.body.data.identifier).toBe('DEV-4');
  }, 300_000);
});

describe('issue permissions and tenant isolation', () => {
  it('enforces the role matrix and hides inaccessible issues and projects', async () => {
    const app = createTestApp();
    const { owner, admin, manager, developer, viewer, organizationId } = await setupRoleOrg(app);
    const project = await setupProject(app, owner, organizationId, {
      memberIds: [manager.userId, developer.userId, viewer.userId],
    });
    const outsider = await registerUser(app, {
      name: 'Outsider',
      email: 'matrix.outsider@example.com',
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
      'matrix.detached@example.com',
    );

    const created = await postIssue(app, owner.cookie, {
      projectId: project.id,
      title: 'Permission target',
      type: 'TASK',
      priority: 'MEDIUM',
    });
    expect(created.status).toBe(201);
    const issueId = created.body.data.id as string;

    const expectedCapabilities: Record<string, Record<string, boolean>> = {
      owner: { canEdit: true, canTransition: true, canDelete: true, canComment: true },
      admin: { canEdit: true, canTransition: true, canDelete: true, canComment: true },
      manager: { canEdit: true, canTransition: true, canDelete: false, canComment: true },
      developer: { canEdit: true, canTransition: true, canDelete: false, canComment: true },
      viewer: { canEdit: false, canTransition: false, canDelete: false, canComment: false },
    };
    for (const [key, actor] of [
      ['owner', owner],
      ['admin', admin],
      ['manager', manager],
      ['developer', developer],
      ['viewer', viewer],
    ] as const) {
      const detail = await request(app).get(`/api/issues/${issueId}`).set('Cookie', actor.cookie);
      expect(detail.status, key).toBe(200);
      expect(detail.body.data.capabilities, key).toEqual(expectedCapabilities[key]);
    }

    const managerCreate = await postIssue(app, manager.cookie, {
      projectId: project.id,
      title: 'Manager issue',
      type: 'TASK',
      priority: 'LOW',
    });
    expect(managerCreate.status).toBe(201);
    const developerCreate = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Developer issue',
      type: 'TASK',
      priority: 'LOW',
    });
    expect(developerCreate.status).toBe(201);
    const adminCreate = await postIssue(app, admin.cookie, {
      projectId: project.id,
      title: 'Admin issue',
      type: 'TASK',
      priority: 'LOW',
    });
    expect(adminCreate.status).toBe(201);
    const viewerCreate = await postIssue(app, viewer.cookie, {
      projectId: project.id,
      title: 'Viewer issue',
      type: 'TASK',
      priority: 'LOW',
    });
    expect(viewerCreate.status).toBe(403);

    for (const [key, actor] of [
      ['owner', owner],
      ['admin', admin],
      ['manager', manager],
      ['developer', developer],
    ] as const) {
      const response = await request(app)
        .patch(`/api/issues/${issueId}`)
        .set('Cookie', actor.cookie)
        .send({ title: `Edited by ${key}` });
      expect(response.status, key).toBe(200);
      expect(response.body.data.title).toBe(`Edited by ${key}`);
    }
    const viewerPatch = await request(app)
      .patch(`/api/issues/${issueId}`)
      .set('Cookie', viewer.cookie)
      .send({ title: 'Viewer edit' });
    expect(viewerPatch.status).toBe(403);

    for (const actor of [manager, developer, viewer]) {
      const denied = await request(app)
        .delete(`/api/issues/${issueId}`)
        .set('Cookie', actor.cookie);
      expect(denied.status).toBe(403);
    }
    const adminDelete = await request(app)
      .delete(`/api/issues/${managerCreate.body.data.id}`)
      .set('Cookie', admin.cookie);
    expect(adminDelete.status).toBe(204);
    const ownerDelete = await request(app)
      .delete(`/api/issues/${developerCreate.body.data.id}`)
      .set('Cookie', owner.cookie);
    expect(ownerDelete.status).toBe(204);

    for (const actor of [nonMember, outsider]) {
      const detail = await request(app).get(`/api/issues/${issueId}`).set('Cookie', actor.cookie);
      expect(detail.status).toBe(404);
      const patch = await request(app)
        .patch(`/api/issues/${issueId}`)
        .set('Cookie', actor.cookie)
        .send({ title: 'Intruder' });
      expect(patch.status).toBe(404);
      const remove = await request(app)
        .delete(`/api/issues/${issueId}`)
        .set('Cookie', actor.cookie);
      expect(remove.status).toBe(404);
      const list = await request(app)
        .get('/api/issues')
        .query({ projectId: project.id })
        .set('Cookie', actor.cookie);
      expect(list.status).toBe(404);
      const board = await request(app)
        .get(`/api/projects/${project.id}/board`)
        .set('Cookie', actor.cookie);
      expect(board.status).toBe(404);
      const activity = await request(app)
        .get(`/api/projects/${project.id}/activity`)
        .set('Cookie', actor.cookie);
      expect(activity.status).toBe(404);
    }
    const outsiderListOrg = await request(app)
      .get('/api/issues')
      .query({ organizationId: otherOrganizationId })
      .set('Cookie', owner.cookie);
    expect(outsiderListOrg.status).toBe(404);
    const nonMemberListOrg = await request(app)
      .get('/api/issues')
      .query({ organizationId })
      .set('Cookie', outsider.cookie);
    expect(nonMemberListOrg.status).toBe(404);
    expect(otherProject.id).toBeTruthy();

    const nonMemberOrgScope = await request(app)
      .get('/api/issues')
      .query({ organizationId })
      .set('Cookie', nonMember.cookie);
    expect(nonMemberOrgScope.status).toBe(200);
    expect(nonMemberOrgScope.body.data).toEqual([]);
    expect(nonMemberOrgScope.body.meta).toEqual({
      page: 1,
      pageSize: 20,
      total: 0,
      totalPages: 0,
    });

    const invalidIssueId = await request(app)
      .get('/api/issues/not-a-uuid')
      .set('Cookie', owner.cookie);
    expect(invalidIssueId.status).toBe(400);
    const missingIssue = await request(app)
      .get(`/api/issues/${randomUUID()}`)
      .set('Cookie', owner.cookie);
    expect(missingIssue.status).toBe(404);
    const missingDelete = await request(app)
      .delete(`/api/issues/${randomUUID()}`)
      .set('Cookie', owner.cookie);
    expect(missingDelete.status).toBe(404);

    const invalidBoardId = await request(app)
      .get('/api/projects/not-a-uuid/board')
      .set('Cookie', owner.cookie);
    expect(invalidBoardId.status).toBe(400);
    const missingBoard = await request(app)
      .get(`/api/projects/${randomUUID()}/board`)
      .set('Cookie', owner.cookie);
    expect(missingBoard.status).toBe(404);
    const invalidActivityId = await request(app)
      .get('/api/projects/not-a-uuid/activity')
      .set('Cookie', owner.cookie);
    expect(invalidActivityId.status).toBe(400);
    const missingActivity = await request(app)
      .get(`/api/projects/${randomUUID()}/activity`)
      .set('Cookie', owner.cookie);
    expect(missingActivity.status).toBe(404);

    const noAuthList = await request(app).get('/api/issues').query({ projectId: project.id });
    expect(noAuthList.status).toBe(401);
    const noAuthCreate = await postIssue(app, '', {
      projectId: project.id,
      title: 'No auth',
      type: 'TASK',
      priority: 'LOW',
    });
    expect(noAuthCreate.status).toBe(401);
  }, 300_000);
});

describe('issue list filters, sorting and pagination', () => {
  it('filters by scope, search, multi-status, references, labels, sort and pages', async () => {
    const app = createTestApp();
    const { owner, manager, developer, organizationId } = await setupRoleOrg(app);
    const project = await setupProject(app, owner, organizationId, {
      memberIds: [manager.userId, developer.userId],
    });
    const otherProject = await setupProject(app, owner, organizationId, {
      key: 'OPS',
      name: 'Operations',
    });
    const activeSprint = await createSprint(
      project,
      organizationId,
      owner.userId,
      'Active Sprint',
      'ACTIVE',
    );
    const plannedSprint = await createSprint(
      project,
      organizationId,
      owner.userId,
      'Planned Sprint',
    );
    const labelA = (await createLabel(app, owner.cookie, organizationId, 'Alpha')).body.data as {
      id: string;
    };
    const labelB = (await createLabel(app, owner.cookie, organizationId, 'Beta')).body.data as {
      id: string;
    };

    const issuePayloads: Record<string, unknown>[] = [
      {
        title: 'Login crash',
        description: 'oauth callback failure',
        type: 'BUG',
        priority: 'URGENT',
        status: 'BACKLOG',
        assigneeId: developer.userId,
        dueDate: '2027-01-10',
        estimate: 3,
        labelIds: [labelA.id],
      },
      {
        title: 'Add search',
        description: 'typeahead results',
        type: 'FEATURE',
        priority: 'HIGH',
        status: 'TODO',
        assigneeId: manager.userId,
        dueDate: '2027-02-01',
        estimate: 5,
        labelIds: [labelA.id, labelB.id],
        sprintId: activeSprint.id,
      },
      {
        title: 'Refactor API',
        description: 'cleanup handlers',
        type: 'TECH_DEBT',
        priority: 'MEDIUM',
        status: 'IN_PROGRESS',
        labelIds: [labelB.id],
      },
      {
        title: 'Polish UI',
        description: 'styles',
        type: 'IMPROVEMENT',
        priority: 'LOW',
        assigneeId: developer.userId,
        dueDate: '2020-01-01',
        labelIds: [labelA.id],
      },
      {
        title: 'Another login bug',
        description: 'session expiry',
        type: 'TASK',
        priority: 'URGENT',
        status: 'TODO',
        assigneeId: developer.userId,
        sprintId: activeSprint.id,
      },
      {
        title: 'Review docs',
        description: 'readme examples',
        type: 'TASK',
        priority: 'MEDIUM',
        status: 'IN_REVIEW',
        assigneeId: manager.userId,
        labelIds: [labelA.id, labelB.id],
        sprintId: plannedSprint.id,
      },
      {
        title: 'Deploy pipeline',
        description: 'ci workflow',
        type: 'TASK',
        priority: 'HIGH',
        status: 'BACKLOG',
      },
    ];
    const issueIds: string[] = [];
    for (const payload of issuePayloads) {
      const response = await postIssue(app, developer.cookie, {
        projectId: project.id,
        ...payload,
      });
      expect(response.status).toBe(201);
      issueIds.push(response.body.data.id as string);
    }
    await prisma.issue.update({
      where: { id: issueIds[3] },
      data: { status: 'DONE', completedAt: new Date('2026-01-01T00:00:00.000Z') },
    });
    const opsIssue = await postIssue(app, owner.cookie, {
      projectId: otherProject.id,
      title: 'Ops issue',
      type: 'TASK',
      priority: 'HIGH',
      status: 'TODO',
    });
    expect(opsIssue.status).toBe(201);

    const list = (cookie: string, query: Record<string, unknown>) =>
      request(app).get('/api/issues').query(query).set('Cookie', cookie);

    const missingScope = await list(owner.cookie, {});
    expect(missingScope.status).toBe(400);
    const missingScopeDev = await list(developer.cookie, {});
    expect(missingScopeDev.status).toBe(400);

    const byProject = await list(developer.cookie, { projectId: project.id });
    expect(byProject.status).toBe(200);
    expect(byProject.body.data).toHaveLength(7);
    expect(byProject.body.meta).toEqual({
      page: 1,
      pageSize: 20,
      total: 7,
      totalPages: 1,
    });
    expect(byProject.body.data[0]).toMatchObject({
      id: expect.any(String),
      identifier: expect.stringMatching(/^DEV-\d+$/),
      projectKey: 'DEV',
      number: expect.any(Number),
      title: expect.any(String),
      type: expect.any(String),
      status: expect.any(String),
      priority: expect.any(String),
      reporter: { id: developer.userId, name: 'Developer User' },
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
      completedAt: null,
      isOverdue: expect.any(Boolean),
    });
    expect(byProject.body.data[0].description).toBeUndefined();
    expect(byProject.body.data[0].capabilities).toBeUndefined();

    const devOrgScope = await list(developer.cookie, { organizationId });
    expect(devOrgScope.status).toBe(200);
    expect(devOrgScope.body.meta.total).toBe(7);
    expect(
      devOrgScope.body.data.every((item: { projectKey: string }) => item.projectKey === 'DEV'),
    ).toBe(true);
    const ownerOrgScope = await list(owner.cookie, { organizationId });
    expect(ownerOrgScope.status).toBe(200);
    expect(ownerOrgScope.body.meta.total).toBe(8);
    expect(
      ownerOrgScope.body.data.some((item: { projectKey: string }) => item.projectKey === 'OPS'),
    ).toBe(true);

    const secondOrgResponse = await request(app)
      .post('/api/organizations')
      .set('Cookie', owner.cookie)
      .send({ name: 'Secondary Org' });
    expect(secondOrgResponse.status).toBe(201);
    const secondOrganizationId = secondOrgResponse.body.data.id as string;
    const mismatch = await list(owner.cookie, {
      projectId: project.id,
      organizationId: secondOrganizationId,
    });
    expect(mismatch.status).toBe(400);
    expect(mismatch.body.error.code).toBe('VALIDATION_ERROR');

    const missingProject = await list(developer.cookie, { projectId: randomUUID() });
    expect(missingProject.status).toBe(404);
    const missingOrg = await list(developer.cookie, { organizationId: randomUUID() });
    expect(missingOrg.status).toBe(404);

    const searchLogin = await list(developer.cookie, { projectId: project.id, q: 'LOGIN' });
    expect(searchLogin.status).toBe(200);
    expect(searchLogin.body.data.map((item: { id: string }) => item.id).sort()).toEqual(
      [issueIds[0], issueIds[4]].sort(),
    );
    const searchDescription = await list(developer.cookie, {
      projectId: project.id,
      q: 'oauth',
    });
    expect(searchDescription.body.data.map((item: { id: string }) => item.id)).toEqual([
      issueIds[0],
    ]);
    const searchIdentifier = await list(developer.cookie, {
      projectId: project.id,
      q: 'DEV-2',
    });
    expect(searchIdentifier.body.data.map((item: { id: string }) => item.id)).toEqual([
      issueIds[1],
    ]);
    const searchMiss = await list(developer.cookie, {
      projectId: project.id,
      q: 'nothing-matches',
    });
    expect(searchMiss.status).toBe(200);
    expect(searchMiss.body.data).toEqual([]);
    expect(searchMiss.body.meta).toEqual({
      page: 1,
      pageSize: 20,
      total: 0,
      totalPages: 0,
    });

    const statusComma = await list(developer.cookie, {
      projectId: project.id,
      status: 'TODO,IN_PROGRESS',
    });
    expect(statusComma.status).toBe(200);
    expect(statusComma.body.data.map((item: { id: string }) => item.id).sort()).toEqual(
      [issueIds[1], issueIds[2], issueIds[4]].sort(),
    );
    const statusRepeated = await list(developer.cookie, {
      projectId: project.id,
      status: ['TODO', 'IN_PROGRESS'],
    });
    expect(statusRepeated.status).toBe(200);
    expect(statusRepeated.body.meta.total).toBe(3);

    const priorityHigh = await list(developer.cookie, {
      projectId: project.id,
      priority: 'HIGH',
    });
    expect(priorityHigh.body.data.map((item: { id: string }) => item.id).sort()).toEqual(
      [issueIds[1], issueIds[6]].sort(),
    );
    const typeFeature = await list(developer.cookie, {
      projectId: project.id,
      type: 'FEATURE',
    });
    expect(typeFeature.body.data.map((item: { id: string }) => item.id)).toEqual([issueIds[1]]);

    const assignedDev = await list(developer.cookie, {
      projectId: project.id,
      assigneeId: developer.userId,
    });
    expect(assignedDev.body.data.map((item: { id: string }) => item.id).sort()).toEqual(
      [issueIds[0], issueIds[3], issueIds[4]].sort(),
    );
    const unassigned = await list(developer.cookie, {
      projectId: project.id,
      assigneeId: 'unassigned',
    });
    expect(unassigned.body.data.map((item: { id: string }) => item.id).sort()).toEqual(
      [issueIds[2], issueIds[6]].sort(),
    );

    const activeSprintIssues = await list(developer.cookie, {
      projectId: project.id,
      sprintId: 'active',
    });
    expect(activeSprintIssues.body.data.map((item: { id: string }) => item.id).sort()).toEqual(
      [issueIds[1], issueIds[4]].sort(),
    );
    const noSprint = await list(developer.cookie, {
      projectId: project.id,
      sprintId: 'none',
    });
    expect(noSprint.body.data.map((item: { id: string }) => item.id).sort()).toEqual(
      [issueIds[0], issueIds[2], issueIds[3], issueIds[6]].sort(),
    );
    const plannedSprintIssues = await list(developer.cookie, {
      projectId: project.id,
      sprintId: plannedSprint.id,
    });
    expect(plannedSprintIssues.body.data.map((item: { id: string }) => item.id)).toEqual([
      issueIds[5],
    ]);
    const unknownSprint = await list(developer.cookie, {
      projectId: project.id,
      sprintId: randomUUID(),
    });
    expect(unknownSprint.status).toBe(200);
    expect(unknownSprint.body.data).toEqual([]);

    const bothLabels = await list(developer.cookie, {
      projectId: project.id,
      labelIds: `${labelA.id},${labelB.id}`,
    });
    expect(bothLabels.body.data.map((item: { id: string }) => item.id).sort()).toEqual(
      [issueIds[1], issueIds[5]].sort(),
    );
    const labelBOnly = await list(developer.cookie, {
      projectId: project.id,
      labelIds: labelB.id,
    });
    expect(labelBOnly.body.data.map((item: { id: string }) => item.id).sort()).toEqual(
      [issueIds[1], issueIds[2], issueIds[5]].sort(),
    );
    const labelAOnly = await list(developer.cookie, {
      projectId: project.id,
      labelIds: labelA.id,
    });
    expect(labelAOnly.body.data.map((item: { id: string }) => item.id).sort()).toEqual(
      [issueIds[0], issueIds[1], issueIds[3], issueIds[5]].sort(),
    );

    const priorityAsc = await list(developer.cookie, {
      projectId: project.id,
      sort: 'priority',
      order: 'asc',
    });
    expect(priorityAsc.status).toBe(200);
    expect(priorityAsc.body.data.map((item: { priority: string }) => item.priority)).toEqual([
      'URGENT',
      'URGENT',
      'HIGH',
      'HIGH',
      'MEDIUM',
      'MEDIUM',
      'LOW',
    ]);
    const priorityDesc = await list(developer.cookie, {
      projectId: project.id,
      sort: 'priority',
      order: 'desc',
    });
    expect(priorityDesc.body.data.map((item: { priority: string }) => item.priority)).toEqual([
      'LOW',
      'MEDIUM',
      'MEDIUM',
      'HIGH',
      'HIGH',
      'URGENT',
      'URGENT',
    ]);
    const priorityDefault = await list(developer.cookie, {
      projectId: project.id,
      sort: 'priority',
    });
    expect(priorityDefault.body.data[0].priority).toBe('URGENT');

    const byNumberAsc = await list(developer.cookie, {
      projectId: project.id,
      sort: 'number',
      order: 'asc',
    });
    expect(byNumberAsc.body.data.map((item: { number: number }) => item.number)).toEqual([
      1, 2, 3, 4, 5, 6, 7,
    ]);
    const byNumberDesc = await list(developer.cookie, {
      projectId: project.id,
      sort: 'number',
      order: 'desc',
    });
    expect(byNumberDesc.body.data.map((item: { number: number }) => item.number)).toEqual([
      7, 6, 5, 4, 3, 2, 1,
    ]);

    const dueAsc = await list(developer.cookie, {
      projectId: project.id,
      sort: 'dueDate',
      order: 'asc',
    });
    expect(dueAsc.status).toBe(200);
    expect(dueAsc.body.data.slice(0, 3).map((item: { id: string }) => item.id)).toEqual([
      issueIds[3],
      issueIds[0],
      issueIds[1],
    ]);
    expect(
      dueAsc.body.data.slice(3).every((item: { dueDate: string | null }) => item.dueDate === null),
    ).toBe(true);
    const dueDesc = await list(developer.cookie, {
      projectId: project.id,
      sort: 'dueDate',
      order: 'desc',
    });
    expect(dueDesc.body.data.slice(0, 3).map((item: { id: string }) => item.id)).toEqual([
      issueIds[1],
      issueIds[0],
      issueIds[3],
    ]);
    expect(
      dueDesc.body.data.slice(3).every((item: { dueDate: string | null }) => item.dueDate === null),
    ).toBe(true);

    for (const sort of ['createdAt', 'updatedAt']) {
      for (const order of ['asc', 'desc']) {
        const response = await list(developer.cookie, {
          projectId: project.id,
          sort,
          order,
        });
        expect(response.status).toBe(200);
        const timestamps = response.body.data.map((item: Record<string, string>) =>
          new Date(item[sort] as string).getTime(),
        );
        for (let index = 1; index < timestamps.length; index += 1) {
          const previous = timestamps[index - 1] as number;
          const current = timestamps[index] as number;
          if (order === 'asc') {
            expect(previous).toBeLessThanOrEqual(current);
          } else {
            expect(previous).toBeGreaterThanOrEqual(current);
          }
        }
      }
    }

    const pageOne = await list(developer.cookie, {
      projectId: project.id,
      sort: 'number',
      order: 'asc',
      page: 1,
      pageSize: 2,
    });
    expect(pageOne.body.data.map((item: { number: number }) => item.number)).toEqual([1, 2]);
    expect(pageOne.body.meta).toEqual({ page: 1, pageSize: 2, total: 7, totalPages: 4 });
    const pageTwo = await list(developer.cookie, {
      projectId: project.id,
      sort: 'number',
      order: 'asc',
      page: 2,
      pageSize: 2,
    });
    expect(pageTwo.body.data.map((item: { number: number }) => item.number)).toEqual([3, 4]);
    const lastPage = await list(developer.cookie, {
      projectId: project.id,
      sort: 'number',
      order: 'asc',
      page: 4,
      pageSize: 2,
    });
    expect(lastPage.body.data.map((item: { number: number }) => item.number)).toEqual([7]);
    expect(lastPage.body.meta).toEqual({ page: 4, pageSize: 2, total: 7, totalPages: 4 });
    const beyondLast = await list(developer.cookie, {
      projectId: project.id,
      page: 5,
      pageSize: 2,
    });
    expect(beyondLast.status).toBe(200);
    expect(beyondLast.body.data).toEqual([]);
    expect(beyondLast.body.meta).toEqual({ page: 5, pageSize: 2, total: 7, totalPages: 4 });

    const invalidQueries: Record<string, unknown>[] = [
      { projectId: project.id, status: 'NOPE' },
      { projectId: project.id, priority: 'CRITICAL' },
      { projectId: project.id, type: 'EPIC' },
      { projectId: project.id, assigneeId: 'someone' },
      { projectId: project.id, sprintId: 'current' },
      { projectId: project.id, labelIds: 'bad' },
      { projectId: project.id, sort: 'title' },
      { projectId: project.id, order: 'up' },
      { projectId: project.id, page: '0' },
      { projectId: project.id, pageSize: '101' },
      { projectId: project.id, q: 'x'.repeat(101) },
      { projectId: project.id, unknown: 'value' },
    ];
    for (const query of invalidQueries) {
      const response = await list(developer.cookie, query);
      expect(response.status, JSON.stringify(query)).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
    }
  }, 300_000);
});

describe('project board and activity', () => {
  it('returns ordered board columns with sprint filters, counts and capped Done column', async () => {
    const app = createTestApp();
    const { owner, developer, viewer, organizationId } = await setupRoleOrg(app);
    const project = await setupProject(app, owner, organizationId, {
      memberIds: [developer.userId, viewer.userId],
    });
    const otherProject = await setupProject(app, owner, organizationId, {
      key: 'OPS',
      name: 'Operations',
    });
    const activeSprint = await createSprint(
      project,
      organizationId,
      owner.userId,
      'Active Sprint',
      'ACTIVE',
    );
    const plannedSprint = await createSprint(
      project,
      organizationId,
      owner.userId,
      'Planned Sprint',
    );
    const opsSprint = await createSprint(otherProject, organizationId, owner.userId, 'Ops Sprint');
    const label = await prisma.label.create({
      data: { organizationId, name: 'Card Label', color: '#0F766E' },
    });
    const outsider = await registerUser(app, {
      name: 'Outsider',
      email: 'board.outsider@example.com',
      organizationName: 'Other Org',
    });
    const nonMember = await createOrgMemberWithoutProject(
      app,
      organizationId,
      'board.detached@example.com',
    );

    const createdAt = new Date('2026-01-01T00:00:00.000Z');
    const updatedAt = (minutes: number) => new Date(createdAt.getTime() + minutes * 60_000);
    const issueBase = {
      organizationId,
      projectId: project.id,
      reporterId: owner.userId,
      type: 'TASK' as const,
    };
    const backlog2Id = randomUUID();
    const backlog1Id = randomUUID();
    const backlog3Id = randomUUID();
    const todo1Id = randomUUID();
    const todo2Id = randomUUID();
    const inProgressId = randomUUID();
    const inReviewId = randomUUID();
    await prisma.issue.createMany({
      data: [
        {
          ...issueBase,
          id: backlog1Id,
          number: 1,
          title: 'Backlog urgent older',
          status: 'BACKLOG',
          priority: 'URGENT',
          dueDate: new Date('2020-01-01T00:00:00.000Z'),
          createdAt,
          updatedAt: updatedAt(1),
        },
        {
          ...issueBase,
          id: backlog2Id,
          number: 2,
          title: 'Backlog urgent newer',
          status: 'BACKLOG',
          priority: 'URGENT',
          estimate: 5,
          dueDate: new Date('2027-01-01T00:00:00.000Z'),
          createdAt,
          updatedAt: updatedAt(2),
        },
        {
          ...issueBase,
          id: backlog3Id,
          number: 3,
          title: 'Backlog low planned',
          status: 'BACKLOG',
          priority: 'LOW',
          sprintId: plannedSprint.id,
          createdAt,
          updatedAt: updatedAt(3),
        },
        {
          ...issueBase,
          id: todo1Id,
          number: 4,
          title: 'Todo medium active',
          status: 'TODO',
          priority: 'MEDIUM',
          sprintId: activeSprint.id,
          createdAt,
          updatedAt: updatedAt(10),
        },
        {
          ...issueBase,
          id: todo2Id,
          number: 5,
          title: 'Todo high',
          status: 'TODO',
          priority: 'HIGH',
          createdAt,
          updatedAt: updatedAt(4),
        },
        {
          ...issueBase,
          id: inProgressId,
          number: 6,
          title: 'Progress low active',
          status: 'IN_PROGRESS',
          priority: 'LOW',
          sprintId: activeSprint.id,
          createdAt,
          updatedAt: updatedAt(5),
        },
        {
          ...issueBase,
          id: inReviewId,
          number: 7,
          title: 'Review high',
          status: 'IN_REVIEW',
          priority: 'HIGH',
          createdAt,
          updatedAt: updatedAt(6),
        },
      ],
    });
    await prisma.issueLabel.create({ data: { issueId: backlog2Id, labelId: label.id } });

    const doneIds: string[] = [];
    const doneBase = new Date('2026-06-01T00:00:00.000Z');
    const doneRows = Array.from({ length: 55 }, (_, index) => {
      const id = randomUUID();
      doneIds.push(id);
      const completedAt = new Date(doneBase.getTime() + index * 60_000);
      return {
        ...issueBase,
        id,
        number: 10 + index,
        title: `Done issue ${index + 1}`,
        status: 'DONE' as const,
        priority: 'MEDIUM' as const,
        completedAt,
        dueDate: index === 0 || index === 54 ? new Date('2020-01-01T00:00:00.000Z') : null,
        sprintId: index === 0 ? activeSprint.id : index === 54 ? plannedSprint.id : undefined,
        createdAt,
        updatedAt: completedAt,
      };
    });
    await prisma.issue.createMany({ data: doneRows });
    await prisma.project.update({ where: { id: project.id }, data: { issueCounter: 64 } });

    const board = await request(app)
      .get(`/api/projects/${project.id}/board`)
      .set('Cookie', developer.cookie);
    expect(board.status).toBe(200);
    expect(board.body.data.meta).toEqual({
      counts: { BACKLOG: 3, TODO: 2, IN_PROGRESS: 1, IN_REVIEW: 1, DONE: 55 },
      doneTruncated: true,
      sprintFilter: 'all',
    });
    const columns = board.body.data.columns;
    expect(columns.BACKLOG.map((card: { id: string }) => card.id)).toEqual([
      backlog2Id,
      backlog1Id,
      backlog3Id,
    ]);
    expect(columns.TODO.map((card: { id: string }) => card.id)).toEqual([todo2Id, todo1Id]);
    expect(columns.IN_PROGRESS.map((card: { id: string }) => card.id)).toEqual([inProgressId]);
    expect(columns.IN_REVIEW.map((card: { id: string }) => card.id)).toEqual([inReviewId]);
    expect(columns.DONE).toHaveLength(50);
    expect(columns.DONE[0].id).toBe(doneIds[54]);
    expect(columns.DONE[49].id).toBe(doneIds[5]);
    expect(columns.DONE.some((card: { id: string }) => doneIds.slice(0, 5).includes(card.id))).toBe(
      false,
    );

    expect(columns.BACKLOG[0]).toMatchObject({
      id: backlog2Id,
      identifier: 'DEV-2',
      projectKey: 'DEV',
      number: 2,
      title: 'Backlog urgent newer',
      type: 'TASK',
      status: 'BACKLOG',
      priority: 'URGENT',
      assignee: null,
      labels: [{ id: label.id, name: 'Card Label', color: '#0F766E' }],
      dueDate: '2027-01-01',
      estimate: 5,
      isOverdue: false,
    });
    expect(Object.keys(columns.BACKLOG[0]).sort()).toEqual(
      [
        'assignee',
        'dueDate',
        'estimate',
        'id',
        'identifier',
        'isOverdue',
        'labels',
        'number',
        'priority',
        'projectKey',
        'status',
        'title',
        'type',
      ].sort(),
    );
    expect(columns.BACKLOG[1].isOverdue).toBe(true);
    expect(columns.DONE[0].isOverdue).toBe(false);
    expect(columns.DONE[0].dueDate).toBe('2020-01-01');

    const activeBoard = await request(app)
      .get(`/api/projects/${project.id}/board`)
      .query({ sprint: 'active' })
      .set('Cookie', viewer.cookie);
    expect(activeBoard.status).toBe(200);
    expect(activeBoard.body.data.meta).toEqual({
      counts: { BACKLOG: 0, TODO: 1, IN_PROGRESS: 1, IN_REVIEW: 0, DONE: 1 },
      doneTruncated: false,
      sprintFilter: 'active',
    });
    expect(activeBoard.body.data.columns.TODO.map((card: { id: string }) => card.id)).toEqual([
      todo1Id,
    ]);
    expect(
      activeBoard.body.data.columns.IN_PROGRESS.map((card: { id: string }) => card.id),
    ).toEqual([inProgressId]);
    expect(activeBoard.body.data.columns.DONE.map((card: { id: string }) => card.id)).toEqual([
      doneIds[0],
    ]);

    const backlogBoard = await request(app)
      .get(`/api/projects/${project.id}/board`)
      .query({ sprint: 'backlog' })
      .set('Cookie', owner.cookie);
    expect(backlogBoard.status).toBe(200);
    expect(backlogBoard.body.data.meta).toEqual({
      counts: { BACKLOG: 2, TODO: 1, IN_PROGRESS: 0, IN_REVIEW: 1, DONE: 53 },
      doneTruncated: true,
      sprintFilter: 'backlog',
    });
    expect(backlogBoard.body.data.columns.DONE).toHaveLength(50);
    expect(backlogBoard.body.data.columns.DONE[0].id).toBe(doneIds[53]);
    expect(backlogBoard.body.data.columns.DONE[49].id).toBe(doneIds[4]);

    const plannedBoard = await request(app)
      .get(`/api/projects/${project.id}/board`)
      .query({ sprint: plannedSprint.id })
      .set('Cookie', owner.cookie);
    expect(plannedBoard.status).toBe(200);
    expect(plannedBoard.body.data.meta).toEqual({
      counts: { BACKLOG: 1, TODO: 0, IN_PROGRESS: 0, IN_REVIEW: 0, DONE: 1 },
      doneTruncated: false,
      sprintFilter: plannedSprint.id,
    });
    expect(plannedBoard.body.data.columns.BACKLOG.map((card: { id: string }) => card.id)).toEqual([
      backlog3Id,
    ]);
    expect(plannedBoard.body.data.columns.DONE.map((card: { id: string }) => card.id)).toEqual([
      doneIds[54],
    ]);

    const noActiveSprintBoard = await request(app)
      .get(`/api/projects/${otherProject.id}/board`)
      .query({ sprint: 'active' })
      .set('Cookie', owner.cookie);
    expect(noActiveSprintBoard.status).toBe(200);
    expect(noActiveSprintBoard.body.data.meta).toEqual({
      counts: { BACKLOG: 0, TODO: 0, IN_PROGRESS: 0, IN_REVIEW: 0, DONE: 0 },
      doneTruncated: false,
      sprintFilter: 'active',
    });
    expect(noActiveSprintBoard.body.data.columns).toEqual({
      BACKLOG: [],
      TODO: [],
      IN_PROGRESS: [],
      IN_REVIEW: [],
      DONE: [],
    });

    for (const sprintValue of [randomUUID(), opsSprint.id]) {
      const response = await request(app)
        .get(`/api/projects/${project.id}/board`)
        .query({ sprint: sprintValue })
        .set('Cookie', owner.cookie);
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
    }
    for (const query of [{ sprint: 'current' }, { sprint: 'bad' }, { unknown: 'x' }]) {
      const response = await request(app)
        .get(`/api/projects/${project.id}/board`)
        .query(query)
        .set('Cookie', owner.cookie);
      expect(response.status).toBe(400);
    }

    for (const actor of [nonMember, outsider]) {
      const response = await request(app)
        .get(`/api/projects/${project.id}/board`)
        .set('Cookie', actor.cookie);
      expect(response.status).toBe(404);
    }
  }, 300_000);

  it('lists project-scoped activity newest first with pagination and actor/issue context', async () => {
    const app = createTestApp();
    const { owner, developer, viewer, organizationId } = await setupRoleOrg(app);
    const project = await setupProject(app, owner, organizationId, {
      memberIds: [developer.userId, viewer.userId],
    });
    const otherProject = await setupProject(app, owner, organizationId, {
      key: 'OPS',
      name: 'Operations',
    });
    const outsider = await registerUser(app, {
      name: 'Outsider',
      email: 'activity.outsider@example.com',
      organizationName: 'Other Org',
    });
    const otherOrganizationId = outsider.response.body.data.memberships[0].organizationId as string;
    const nonMember = await createOrgMemberWithoutProject(
      app,
      organizationId,
      'activity.detached@example.com',
    );

    const issue1 = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'First activity issue',
      type: 'TASK',
      priority: 'MEDIUM',
    });
    expect(issue1.status).toBe(201);
    const issue1Id = issue1.body.data.id as string;
    const patch = await request(app)
      .patch(`/api/issues/${issue1Id}`)
      .set('Cookie', developer.cookie)
      .send({ title: 'Updated activity issue' });
    expect(patch.status).toBe(200);
    const issue2 = await postIssue(app, developer.cookie, {
      projectId: project.id,
      title: 'Second activity issue',
      type: 'BUG',
      priority: 'HIGH',
    });
    expect(issue2.status).toBe(201);
    const issue2Id = issue2.body.data.id as string;
    const deleted = await request(app)
      .delete(`/api/issues/${issue2Id}`)
      .set('Cookie', owner.cookie);
    expect(deleted.status).toBe(204);

    const otherProjectIssue = await postIssue(app, owner.cookie, {
      projectId: otherProject.id,
      title: 'Other project issue',
      type: 'TASK',
      priority: 'LOW',
    });
    expect(otherProjectIssue.status).toBe(201);

    const base = Date.now();
    const extraLatest = await prisma.activity.create({
      data: {
        organizationId,
        projectId: project.id,
        issueId: null,
        actorId: developer.userId,
        type: 'sprint_started',
        metadata: { sprint: 'Sprint 1' },
        isSeeded: false,
        createdAt: new Date(base + 120_000),
      },
    });
    const seeded = await prisma.activity.create({
      data: {
        organizationId,
        projectId: project.id,
        issueId: issue1Id,
        actorId: null,
        type: 'sprint_started',
        metadata: { note: 'seeded history' },
        isSeeded: true,
        createdAt: new Date(base + 60_000),
      },
    });
    const otherProjectActivity = await prisma.activity.create({
      data: {
        organizationId,
        projectId: otherProject.id,
        issueId: otherProjectIssue.body.data.id as string,
        actorId: owner.userId,
        type: 'issue_created',
        metadata: { identifier: 'OPS-1' },
        isSeeded: false,
        createdAt: new Date(base + 999_000),
      },
    });
    const otherOrgActivity = await prisma.activity.create({
      data: {
        organizationId: otherOrganizationId,
        projectId: null,
        issueId: null,
        actorId: outsider.userId,
        type: 'issue_created',
        metadata: {},
        isSeeded: false,
        createdAt: new Date(base + 999_000),
      },
    });

    const firstPage = await request(app)
      .get(`/api/projects/${project.id}/activity`)
      .query({ page: 1, pageSize: 2 })
      .set('Cookie', viewer.cookie);
    expect(firstPage.status).toBe(200);
    expect(firstPage.body.meta).toEqual({ page: 1, pageSize: 2, total: 6, totalPages: 3 });
    expect(firstPage.body.data).toHaveLength(2);
    expect(firstPage.body.data[0]).toEqual({
      id: extraLatest.id,
      type: 'sprint_started',
      metadata: { sprint: 'Sprint 1' },
      isSeeded: false,
      createdAt: new Date(base + 120_000).toISOString(),
      actor: { id: developer.userId, name: 'Developer User' },
    });
    expect(firstPage.body.data[1]).toEqual({
      id: seeded.id,
      type: 'sprint_started',
      metadata: { note: 'seeded history' },
      isSeeded: true,
      createdAt: new Date(base + 60_000).toISOString(),
      actor: null,
      issue: { id: issue1Id, identifier: 'DEV-1', title: 'Updated activity issue' },
    });

    const secondPage = await request(app)
      .get(`/api/projects/${project.id}/activity`)
      .query({ page: 2, pageSize: 2 })
      .set('Cookie', developer.cookie);
    expect(secondPage.status).toBe(200);
    expect(secondPage.body.data).toHaveLength(2);
    expect(secondPage.body.data.map((item: { type: string }) => item.type).sort()).toEqual([
      'issue_created',
      'issue_deleted',
    ]);
    const secondPageDeleted = secondPage.body.data.find(
      (item: { type: string }) => item.type === 'issue_deleted',
    );
    expect(secondPageDeleted.issue).toEqual({
      id: issue2Id,
      identifier: 'DEV-2',
      title: 'Second activity issue',
    });
    expect(secondPageDeleted.actor).toEqual({ id: owner.userId, name: 'Owner User' });
    expect(secondPageDeleted.isSeeded).toBe(false);

    const thirdPage = await request(app)
      .get(`/api/projects/${project.id}/activity`)
      .query({ page: 3, pageSize: 2 })
      .set('Cookie', owner.cookie);
    expect(thirdPage.status).toBe(200);
    expect(thirdPage.body.data).toHaveLength(2);
    expect(thirdPage.body.data.map((item: { type: string }) => item.type).sort()).toEqual([
      'issue_created',
      'issue_updated',
    ]);

    const beyondLast = await request(app)
      .get(`/api/projects/${project.id}/activity`)
      .query({ page: 4, pageSize: 2 })
      .set('Cookie', owner.cookie);
    expect(beyondLast.status).toBe(200);
    expect(beyondLast.body.data).toEqual([]);
    expect(beyondLast.body.meta).toEqual({ page: 4, pageSize: 2, total: 6, totalPages: 3 });

    const full = await request(app)
      .get(`/api/projects/${project.id}/activity`)
      .query({ pageSize: 100 })
      .set('Cookie', owner.cookie);
    expect(full.status).toBe(200);
    expect(full.body.data).toHaveLength(6);
    const timestamps = full.body.data.map((item: { createdAt: string }) =>
      new Date(item.createdAt).getTime(),
    );
    for (let index = 1; index < timestamps.length; index += 1) {
      expect(timestamps[index - 1]).toBeGreaterThanOrEqual(timestamps[index] as number);
    }
    expect(
      full.body.data.some(
        (item: { id: string }) =>
          item.id === otherProjectActivity.id || item.id === otherOrgActivity.id,
      ),
    ).toBe(false);

    const defaultPagination = await request(app)
      .get(`/api/projects/${project.id}/activity`)
      .set('Cookie', owner.cookie);
    expect(defaultPagination.status).toBe(200);
    expect(defaultPagination.body.meta).toEqual({
      page: 1,
      pageSize: 20,
      total: 6,
      totalPages: 1,
    });

    for (const query of [{ page: '0' }, { pageSize: '101' }, { unknown: 'value' }]) {
      const response = await request(app)
        .get(`/api/projects/${project.id}/activity`)
        .query(query)
        .set('Cookie', owner.cookie);
      expect(response.status, JSON.stringify(query)).toBe(400);
    }

    for (const actor of [nonMember, outsider]) {
      const response = await request(app)
        .get(`/api/projects/${project.id}/activity`)
        .set('Cookie', actor.cookie);
      expect(response.status).toBe(404);
    }
    const noAuth = await request(app).get(`/api/projects/${project.id}/activity`);
    expect(noAuth.status).toBe(401);

    const archived = await request(app)
      .delete(`/api/projects/${project.id}`)
      .set('Cookie', owner.cookie);
    expect(archived.status).toBe(204);
    const archivedActivity = await request(app)
      .get(`/api/projects/${project.id}/activity`)
      .set('Cookie', developer.cookie);
    expect(archivedActivity.status).toBe(200);
    expect(archivedActivity.body.meta.total).toBe(6);
  }, 300_000);
});
