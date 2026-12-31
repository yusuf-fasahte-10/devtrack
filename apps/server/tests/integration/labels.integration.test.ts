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

interface LabelOrg {
  owner: RegisteredUser;
  admin: RegisteredUser;
  manager: RegisteredUser;
  developer: RegisteredUser;
  viewer: RegisteredUser;
  organizationId: string;
}

async function setupLabelOrg(app: ReturnType<typeof createTestApp>): Promise<LabelOrg> {
  const owner = await registerUser(app, {
    name: 'Owner User',
    email: 'owner@example.com',
    organizationName: 'Label Org',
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

beforeEach(async () => {
  await resetTestDatabase();
});

afterAll(async () => {
  await closeTestDatabase();
});

describe('organization labels', () => {
  it('lists and creates labels with role checks, uniqueness, validation and tenant isolation', async () => {
    const app = createTestApp();
    const { owner, admin, manager, developer, viewer, organizationId } = await setupLabelOrg(app);
    const outsider = await registerUser(app, {
      name: 'Outsider Owner',
      email: 'outsider@example.com',
      organizationName: 'Other Org',
    });
    const otherOrganizationId = outsider.response.body.data.memberships[0].organizationId as string;

    const unauthList = await request(app).get(`/api/organizations/${organizationId}/labels`);
    expect(unauthList.status).toBe(401);
    const unauthCreate = await request(app)
      .post(`/api/organizations/${organizationId}/labels`)
      .send({ name: 'bug', color: '#FF0000' });
    expect(unauthCreate.status).toBe(401);

    const initialList = await request(app)
      .get(`/api/organizations/${organizationId}/labels`)
      .set('Cookie', viewer.cookie);
    expect(initialList.status).toBe(200);
    expect(initialList.body).toEqual({ data: [] });

    for (const member of [developer, viewer]) {
      const denied = await request(app)
        .post(`/api/organizations/${organizationId}/labels`)
        .set('Cookie', member.cookie)
        .send({ name: 'bug', color: '#FF0000' });
      expect(denied.status).toBe(403);
      expect(denied.body.error.code).toBe('FORBIDDEN');
    }

    const managerLabel = await request(app)
      .post(`/api/organizations/${organizationId}/labels`)
      .set('Cookie', manager.cookie)
      .send({ name: 'bug', color: '#FF0000' });
    expect(managerLabel.status).toBe(201);
    expect(managerLabel.body.data).toEqual({
      id: expect.any(String),
      name: 'bug',
      color: '#FF0000',
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
    expect(new Date(managerLabel.body.data.createdAt).toString()).not.toBe('Invalid Date');

    const adminLabel = await request(app)
      .post(`/api/organizations/${organizationId}/labels`)
      .set('Cookie', admin.cookie)
      .send({ name: 'feature', color: '#00AA11' });
    expect(adminLabel.status).toBe(201);

    const ownerLabel = await request(app)
      .post(`/api/organizations/${organizationId}/labels`)
      .set('Cookie', owner.cookie)
      .send({ name: 'analytics', color: '#123abc' });
    expect(ownerLabel.status).toBe(201);

    const duplicate = await request(app)
      .post(`/api/organizations/${organizationId}/labels`)
      .set('Cookie', manager.cookie)
      .send({ name: 'bug', color: '#000000' });
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('CONFLICT');

    const sameNameOtherOrg = await request(app)
      .post(`/api/organizations/${otherOrganizationId}/labels`)
      .set('Cookie', outsider.cookie)
      .send({ name: 'bug', color: '#000000' });
    expect(sameNameOtherOrg.status).toBe(201);

    const invalidPayloads = [
      { name: 'bug', color: 'red' },
      { name: 'bug', color: '#FFF' },
      { name: 'bug', color: '#GGGGGG' },
      { name: 'bug', color: '123456' },
      { name: '', color: '#123456' },
      { name: 'a'.repeat(41), color: '#123456' },
      { name: 'bug', color: '#123456', organizationId },
      { name: 'bug' },
      { color: '#123456' },
    ];
    for (const body of invalidPayloads) {
      const response = await request(app)
        .post(`/api/organizations/${organizationId}/labels`)
        .set('Cookie', owner.cookie)
        .send(body);
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
    }

    const sorted = await request(app)
      .get(`/api/organizations/${organizationId}/labels`)
      .set('Cookie', developer.cookie);
    expect(sorted.status).toBe(200);
    expect(sorted.body.data.map((label: { name: string }) => label.name)).toEqual([
      'analytics',
      'bug',
      'feature',
    ]);

    const outsiderList = await request(app)
      .get(`/api/organizations/${organizationId}/labels`)
      .set('Cookie', outsider.cookie);
    expect(outsiderList.status).toBe(404);
    expect(outsiderList.body.error.code).toBe('NOT_FOUND');

    const outsiderCreate = await request(app)
      .post(`/api/organizations/${organizationId}/labels`)
      .set('Cookie', outsider.cookie)
      .send({ name: 'intruder', color: '#123456' });
    expect(outsiderCreate.status).toBe(404);

    const invalidOrgId = await request(app)
      .get('/api/organizations/not-a-uuid/labels')
      .set('Cookie', owner.cookie);
    expect(invalidOrgId.status).toBe(400);

    const unknownOrg = await request(app)
      .get(`/api/organizations/${randomUUID()}/labels`)
      .set('Cookie', owner.cookie);
    expect(unknownOrg.status).toBe(404);
  });

  it('renames, recolors and deletes labels with Manager+ checks and cross-org 404s', async () => {
    const app = createTestApp();
    const { owner, manager, developer, viewer, organizationId } = await setupLabelOrg(app);
    const outsider = await registerUser(app, {
      name: 'Outsider Owner',
      email: 'outsider@example.com',
      organizationName: 'Other Org',
    });
    const otherOrganizationId = outsider.response.body.data.memberships[0].organizationId as string;

    const bug = await request(app)
      .post(`/api/organizations/${organizationId}/labels`)
      .set('Cookie', manager.cookie)
      .send({ name: 'bug', color: '#FF0000' });
    const feature = await request(app)
      .post(`/api/organizations/${organizationId}/labels`)
      .set('Cookie', manager.cookie)
      .send({ name: 'feature', color: '#00FF00' });
    const otherBug = await request(app)
      .post(`/api/organizations/${otherOrganizationId}/labels`)
      .set('Cookie', outsider.cookie)
      .send({ name: 'bug', color: '#000000' });
    expect(bug.status).toBe(201);
    expect(feature.status).toBe(201);
    expect(otherBug.status).toBe(201);
    const bugId = bug.body.data.id as string;
    const otherBugId = otherBug.body.data.id as string;

    const renamed = await request(app)
      .patch(`/api/labels/${bugId}`)
      .set('Cookie', manager.cookie)
      .send({ name: 'defect', color: '#00aaff' });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data).toMatchObject({
      id: bugId,
      name: 'defect',
      color: '#00aaff',
    });

    const duplicateRename = await request(app)
      .patch(`/api/labels/${bugId}`)
      .set('Cookie', manager.cookie)
      .send({ name: 'feature' });
    expect(duplicateRename.status).toBe(409);
    expect(duplicateRename.body.error.code).toBe('CONFLICT');

    const invalidUpdates = [
      { color: 'blue' },
      { color: '#12345' },
      { name: '' },
      { name: 'a'.repeat(41) },
      { organizationId: otherOrganizationId },
      {},
    ];
    for (const [index, body] of invalidUpdates.entries()) {
      if (index === invalidUpdates.length - 1) continue;
      const response = await request(app)
        .patch(`/api/labels/${bugId}`)
        .set('Cookie', manager.cookie)
        .send(body);
      expect(response.status).toBe(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
    }

    const emptyUpdate = await request(app)
      .patch(`/api/labels/${bugId}`)
      .set('Cookie', manager.cookie)
      .send({});
    expect(emptyUpdate.status).toBe(200);
    expect(emptyUpdate.body.data).toMatchObject({ id: bugId, name: 'defect', color: '#00aaff' });

    for (const member of [developer, viewer]) {
      const deniedPatch = await request(app)
        .patch(`/api/labels/${bugId}`)
        .set('Cookie', member.cookie)
        .send({ name: 'nope' });
      expect(deniedPatch.status).toBe(403);
      expect(deniedPatch.body.error.code).toBe('FORBIDDEN');

      const deniedDelete = await request(app)
        .delete(`/api/labels/${bugId}`)
        .set('Cookie', member.cookie);
      expect(deniedDelete.status).toBe(403);
    }

    const outsiderPatch = await request(app)
      .patch(`/api/labels/${bugId}`)
      .set('Cookie', outsider.cookie)
      .send({ name: 'hijacked' });
    expect(outsiderPatch.status).toBe(404);
    expect(outsiderPatch.body.error.code).toBe('NOT_FOUND');

    const outsiderDelete = await request(app)
      .delete(`/api/labels/${bugId}`)
      .set('Cookie', outsider.cookie);
    expect(outsiderDelete.status).toBe(404);

    const ownerCrossTenantPatch = await request(app)
      .patch(`/api/labels/${otherBugId}`)
      .set('Cookie', owner.cookie)
      .send({ name: 'cross-tenant' });
    expect(ownerCrossTenantPatch.status).toBe(404);

    const missingLabel = await request(app)
      .patch(`/api/labels/${randomUUID()}`)
      .set('Cookie', manager.cookie)
      .send({ name: 'missing' });
    expect(missingLabel.status).toBe(404);

    const invalidLabelId = await request(app)
      .patch('/api/labels/not-a-uuid')
      .set('Cookie', manager.cookie)
      .send({ name: 'bad' });
    expect(invalidLabelId.status).toBe(400);

    const unauthPatch = await request(app).patch(`/api/labels/${bugId}`).send({ name: 'noauth' });
    expect(unauthPatch.status).toBe(401);

    const project = await prisma.project.create({
      data: {
        organizationId,
        key: 'LBL',
        name: 'Label Project',
        createdById: owner.userId,
      },
    });
    const issue = await prisma.issue.create({
      data: {
        organizationId,
        projectId: project.id,
        number: 1,
        title: 'Issue with label',
        type: 'TASK',
        reporterId: owner.userId,
      },
    });
    await prisma.issueLabel.create({ data: { issueId: issue.id, labelId: bugId } });

    const deleted = await request(app).delete(`/api/labels/${bugId}`).set('Cookie', manager.cookie);
    expect(deleted.status).toBe(204);
    expect(await prisma.label.findUnique({ where: { id: bugId } })).toBeNull();
    expect(await prisma.issueLabel.count({ where: { labelId: bugId } })).toBe(0);
    expect(await prisma.issue.findUnique({ where: { id: issue.id } })).not.toBeNull();

    const deleteAgain = await request(app)
      .delete(`/api/labels/${bugId}`)
      .set('Cookie', manager.cookie);
    expect(deleteAgain.status).toBe(404);

    const invalidDeleteId = await request(app)
      .delete('/api/labels/not-a-uuid')
      .set('Cookie', manager.cookie);
    expect(invalidDeleteId.status).toBe(400);

    const ownerCrossTenantDelete = await request(app)
      .delete(`/api/labels/${otherBugId}`)
      .set('Cookie', owner.cookie);
    expect(ownerCrossTenantDelete.status).toBe(404);
    expect(await prisma.label.findUnique({ where: { id: otherBugId } })).not.toBeNull();

    const outsiderDeleteOwn = await request(app)
      .delete(`/api/labels/${otherBugId}`)
      .set('Cookie', outsider.cookie);
    expect(outsiderDeleteOwn.status).toBe(204);
  });
});
