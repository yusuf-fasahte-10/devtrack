import { randomUUID } from 'node:crypto';
import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { env, type AppConfig } from '../../src/config/env.js';
import {
  resolveAccessibleProjectIds,
  resolveProjectAccess,
} from '../../src/services/project-access.service.js';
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

async function createOrganization(
  app: ReturnType<typeof createTestApp>,
  cookie: string,
  name: string,
) {
  return request(app).post('/api/organizations').set('Cookie', cookie).send({ name });
}

async function addMember(
  app: ReturnType<typeof createTestApp>,
  cookie: string,
  organizationId: string,
  email: string,
  role: string,
) {
  return request(app)
    .post(`/api/organizations/${organizationId}/members`)
    .set('Cookie', cookie)
    .send({ email, role });
}

async function setupRoleOrg(app: ReturnType<typeof createTestApp>) {
  const owner = await registerUser(app, {
    name: 'Owner User',
    email: 'owner@example.com',
    organizationName: 'Role Org',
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

  for (const [member, role] of [
    [admin, 'ADMIN'],
    [manager, 'MANAGER'],
    [developer, 'DEVELOPER'],
    [viewer, 'VIEWER'],
  ] as const) {
    const response = await addMember(
      app,
      owner.cookie,
      organizationId,
      member.response.body.data.user.email,
      role,
    );
    expect(response.status).toBe(201);
  }

  return { owner, admin, manager, developer, viewer, organizationId };
}

beforeEach(async () => {
  await resetTestDatabase();
});

afterAll(async () => {
  await closeTestDatabase();
});

describe('registration with organizationName', () => {
  it('creates user, organization and OWNER membership atomically and returns the membership', async () => {
    const app = createTestApp();
    const registered = await registerUser(app, {
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      organizationName: '  Analysis Engines  ',
    });

    expect(registered.response.status).toBe(201);
    expect(registered.response.body.data.memberships).toEqual([
      {
        organizationId: expect.any(String),
        organizationName: 'Analysis Engines',
        organizationSlug: 'analysis-engines',
        isDemoWorkspace: false,
        role: 'OWNER',
      },
    ]);
    expect(registered.response.body.data.unreadCount).toBe(0);

    const organization = await prisma.organization.findUniqueOrThrow({
      where: { slug: 'analysis-engines' },
      include: { members: true },
    });
    expect(organization.name).toBe('Analysis Engines');
    expect(organization.isDemoWorkspace).toBe(false);
    expect(organization.members).toHaveLength(1);
    expect(organization.members[0]).toMatchObject({
      userId: registered.userId,
      role: 'OWNER',
    });

    const organizations = await request(app)
      .get('/api/organizations')
      .set('Cookie', registered.cookie);
    expect(organizations.status).toBe(200);
    expect(organizations.body.data).toEqual(registered.response.body.data.memberships);

    const me = await request(app).get('/api/auth/me').set('Cookie', registered.cookie);
    expect(me.status).toBe(200);
    expect(me.body.data.memberships).toEqual(registered.response.body.data.memberships);
  });

  it('appends a suffix when another user registers with the same organization name', async () => {
    const app = createTestApp();
    const first = await registerUser(app, {
      name: 'First Owner',
      email: 'first@example.com',
      organizationName: 'Analysis Engines',
    });
    const second = await registerUser(app, {
      name: 'Second Owner',
      email: 'second@example.com',
      organizationName: 'Analysis Engines',
    });

    expect(first.response.status).toBe(201);
    expect(second.response.status).toBe(201);
    expect(first.response.body.data.memberships[0].organizationSlug).toBe('analysis-engines');
    expect(second.response.body.data.memberships[0].organizationSlug).toBe('analysis-engines-2');
    expect(await prisma.organization.count()).toBe(2);
    expect(await prisma.organizationMember.count()).toBe(2);
  });

  it('does not create an organization when registration is rejected as duplicate', async () => {
    const app = createTestApp();
    const first = await registerUser(app, {
      name: 'Ada',
      email: 'ada@example.com',
      organizationName: 'First Org',
    });
    expect(first.response.status).toBe(201);

    const duplicate = await registerUser(app, {
      name: 'Another Ada',
      email: 'ADA@EXAMPLE.COM',
      organizationName: 'Second Org',
    });
    expect(duplicate.response.status).toBe(409);
    expect(duplicate.response.body.error.code).toBe('CONFLICT');

    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.organization.count()).toBe(1);
    expect(await prisma.organization.findFirstOrThrow()).toMatchObject({
      name: 'First Org',
      slug: 'first-org',
    });
  });
});

describe('organizations', () => {
  it('creates organizations with generated unique slugs and lists memberships ordered by name', async () => {
    const app = createTestApp();
    const owner = await registerUser(app, {
      name: 'Org Owner',
      email: 'org.owner@example.com',
    });

    const zeta = await createOrganization(app, owner.cookie, 'Zeta Labs');
    expect(zeta.status).toBe(201);
    expect(zeta.body.data).toMatchObject({
      name: 'Zeta Labs',
      slug: 'zeta-labs',
      isDemoWorkspace: false,
      role: 'OWNER',
      capabilities: {
        canUpdate: true,
        canManageMembers: true,
        canManageOwners: true,
        canCreateProject: true,
        canManageLabels: true,
      },
      counts: { members: 1, projects: 0 },
    });
    expect(new Date(zeta.body.data.createdAt).toString()).not.toBe('Invalid Date');

    const alpha = await createOrganization(app, owner.cookie, 'Alpha Labs');
    expect(alpha.status).toBe(201);
    expect(alpha.body.data.slug).toBe('alpha-labs');

    const alphaAgain = await createOrganization(app, owner.cookie, 'Alpha Labs');
    expect(alphaAgain.status).toBe(201);
    expect(alphaAgain.body.data.slug).toBe('alpha-labs-2');

    const list = await request(app).get('/api/organizations').set('Cookie', owner.cookie);
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(3);
    const names = list.body.data.map((item: { organizationName: string }) => item.organizationName);
    expect(names).toEqual(['Alpha Labs', 'Alpha Labs', 'Zeta Labs']);
    expect(
      list.body.data.map((item: { organizationSlug: string }) => item.organizationSlug).sort(),
    ).toEqual(['alpha-labs', 'alpha-labs-2', 'zeta-labs']);
    expect(list.body.data.every((item: { role: string }) => item.role === 'OWNER')).toBe(true);

    const zetaId = zeta.body.data.id as string;
    const updated = await request(app)
      .patch(`/api/organizations/${zetaId}`)
      .set('Cookie', owner.cookie)
      .send({ name: 'Zeta Labs Updated' });
    expect(updated.status).toBe(200);
    expect(updated.body.data).toMatchObject({
      id: zetaId,
      name: 'Zeta Labs Updated',
      slug: 'zeta-labs',
      role: 'OWNER',
      counts: { members: 1, projects: 0 },
    });
    const stored = await prisma.organization.findUniqueOrThrow({ where: { id: zetaId } });
    expect(stored.name).toBe('Zeta Labs Updated');
  });

  it('requires authentication and rejects invalid organization payloads', async () => {
    const app = createTestApp();
    const owner = await registerUser(app, {
      name: 'Org Owner',
      email: 'org.owner@example.com',
    });

    const noAuthList = await request(app).get('/api/organizations');
    expect(noAuthList.status).toBe(401);
    expect(noAuthList.body.error.code).toBe('UNAUTHENTICATED');

    const noAuthCreate = await request(app).post('/api/organizations').send({ name: 'No Auth' });
    expect(noAuthCreate.status).toBe(401);

    const blank = await createOrganization(app, owner.cookie, '   ');
    expect(blank.status).toBe(400);
    expect(blank.body.error.code).toBe('VALIDATION_ERROR');
    expect(blank.body.error.details.fieldErrors.name?.length).toBeGreaterThan(0);

    const extra = await request(app)
      .post('/api/organizations')
      .set('Cookie', owner.cookie)
      .send({ name: 'Valid Org', slug: 'injected' });
    expect(extra.status).toBe(400);
    expect(extra.body.error.code).toBe('VALIDATION_ERROR');

    const org = await createOrganization(app, owner.cookie, 'Valid Org');
    const extraPatch = await request(app)
      .patch(`/api/organizations/${org.body.data.id}`)
      .set('Cookie', owner.cookie)
      .send({ name: 'Renamed', isDemoWorkspace: true });
    expect(extraPatch.status).toBe(400);
    expect(extraPatch.body.error.code).toBe('VALIDATION_ERROR');
    expect(await prisma.organization.count()).toBe(1);
  });
});

describe('tenant isolation', () => {
  it('returns 404 for another organization and its members without confirming existence', async () => {
    const app = createTestApp();
    const alice = await registerUser(app, {
      name: 'Alice Owner',
      email: 'alice@example.com',
      organizationName: 'Alpha Org',
    });
    const bob = await registerUser(app, {
      name: 'Bob Owner',
      email: 'bob@example.com',
      organizationName: 'Beta Org',
    });
    const aliceOrgId = alice.response.body.data.memberships[0].organizationId as string;
    const bobOrgId = bob.response.body.data.memberships[0].organizationId as string;

    const aliceList = await request(app).get('/api/organizations').set('Cookie', alice.cookie);
    expect(
      aliceList.body.data.map((item: { organizationId: string }) => item.organizationId),
    ).toEqual([aliceOrgId]);
    const bobList = await request(app).get('/api/organizations').set('Cookie', bob.cookie);
    expect(
      bobList.body.data.map((item: { organizationId: string }) => item.organizationId),
    ).toEqual([bobOrgId]);

    const requests = [
      request(app).get(`/api/organizations/${bobOrgId}`).set('Cookie', alice.cookie),
      request(app).get(`/api/organizations/${bobOrgId}/members`).set('Cookie', alice.cookie),
      request(app)
        .patch(`/api/organizations/${bobOrgId}`)
        .set('Cookie', alice.cookie)
        .send({ name: 'Hijacked' }),
      request(app)
        .post(`/api/organizations/${bobOrgId}/members`)
        .set('Cookie', alice.cookie)
        .send({ email: 'alice@example.com', role: 'ADMIN' }),
      request(app)
        .patch(`/api/organizations/${bobOrgId}/members/${bob.userId}`)
        .set('Cookie', alice.cookie)
        .send({ role: 'VIEWER' }),
      request(app)
        .delete(`/api/organizations/${bobOrgId}/members/${bob.userId}`)
        .set('Cookie', alice.cookie),
    ];

    for (const response of await Promise.all(requests)) {
      expect(response.status).toBe(404);
      expect(response.body.error.code).toBe('NOT_FOUND');
      expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
    }

    const bobDetail = await request(app)
      .get(`/api/organizations/${bobOrgId}`)
      .set('Cookie', bob.cookie);
    expect(bobDetail.status).toBe(200);
    expect(bobDetail.body.data.name).toBe('Beta Org');
    expect(bobDetail.body.data.role).toBe('OWNER');
    expect(bobDetail.body.data.counts).toEqual({ members: 1, projects: 0 });

    const invalidId = await request(app)
      .get('/api/organizations/not-a-uuid')
      .set('Cookie', alice.cookie);
    expect(invalidId.status).toBe(400);
    expect(invalidId.body.error.code).toBe('VALIDATION_ERROR');

    const missing = await request(app)
      .get(`/api/organizations/${randomUUID()}`)
      .set('Cookie', alice.cookie);
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');
  });
});

describe('organization roles and members', () => {
  it('shows role-specific capabilities and lets every member view detail and roster', async () => {
    const app = createTestApp();
    const { owner, admin, manager, developer, viewer, organizationId } = await setupRoleOrg(app);

    const expectations = [
      [
        owner,
        'OWNER',
        {
          canUpdate: true,
          canManageMembers: true,
          canManageOwners: true,
          canCreateProject: true,
          canManageLabels: true,
        },
      ],
      [
        admin,
        'ADMIN',
        {
          canUpdate: true,
          canManageMembers: true,
          canManageOwners: false,
          canCreateProject: true,
          canManageLabels: true,
        },
      ],
      [
        manager,
        'MANAGER',
        {
          canUpdate: false,
          canManageMembers: false,
          canManageOwners: false,
          canCreateProject: true,
          canManageLabels: true,
        },
      ],
      [
        developer,
        'DEVELOPER',
        {
          canUpdate: false,
          canManageMembers: false,
          canManageOwners: false,
          canCreateProject: false,
          canManageLabels: false,
        },
      ],
      [
        viewer,
        'VIEWER',
        {
          canUpdate: false,
          canManageMembers: false,
          canManageOwners: false,
          canCreateProject: false,
          canManageLabels: false,
        },
      ],
    ] as const;

    for (const [member, role, capabilities] of expectations) {
      const detail = await request(app)
        .get(`/api/organizations/${organizationId}`)
        .set('Cookie', member.cookie);
      expect(detail.status).toBe(200);
      expect(detail.body.data.role).toBe(role);
      expect(detail.body.data.capabilities).toEqual(capabilities);
      expect(detail.body.data.counts).toEqual({ members: 5, projects: 0 });
    }

    const roster = await request(app)
      .get(`/api/organizations/${organizationId}/members`)
      .set('Cookie', viewer.cookie);
    expect(roster.status).toBe(200);
    expect(roster.body.meta).toEqual({ total: 5 });
    expect(roster.body.data.map((member: { name: string }) => member.name)).toEqual([
      'Admin User',
      'Developer User',
      'Manager User',
      'Owner User',
      'Viewer User',
    ]);
    expect(roster.body.data.map((member: { role: string }) => member.role)).toEqual([
      'ADMIN',
      'DEVELOPER',
      'MANAGER',
      'OWNER',
      'VIEWER',
    ]);
    for (const member of roster.body.data) {
      expect(member).toEqual({
        userId: expect.any(String),
        name: expect.any(String),
        email: expect.any(String),
        role: expect.any(String),
        joinedAt: expect.any(String),
      });
      expect(new Date(member.joinedAt).toString()).not.toBe('Invalid Date');
    }
    expect(JSON.stringify(roster.body)).not.toMatch(/passwordHash|tokenHash|scrypt\$/);
  });

  it('denies organization updates and member management to Manager, Developer and Viewer', async () => {
    const app = createTestApp();
    const { manager, developer, viewer, organizationId } = await setupRoleOrg(app);

    for (const member of [manager, developer, viewer]) {
      const patchOrg = await request(app)
        .patch(`/api/organizations/${organizationId}`)
        .set('Cookie', member.cookie)
        .send({ name: 'Not Allowed' });
      expect(patchOrg.status).toBe(403);
      expect(patchOrg.body.error.code).toBe('FORBIDDEN');

      const add = await addMember(
        app,
        member.cookie,
        organizationId,
        'owner@example.com',
        'VIEWER',
      );
      expect(add.status).toBe(403);
      expect(add.body.error.code).toBe('FORBIDDEN');

      const changeRole = await request(app)
        .patch(`/api/organizations/${organizationId}/members/${viewer.userId}`)
        .set('Cookie', member.cookie)
        .send({ role: 'ADMIN' });
      expect(changeRole.status).toBe(403);

      const remove = await request(app)
        .delete(`/api/organizations/${organizationId}/members/${viewer.userId}`)
        .set('Cookie', member.cookie);
      expect(remove.status).toBe(403);
    }

    const stored = await prisma.organization.findUniqueOrThrow({ where: { id: organizationId } });
    expect(stored.name).toBe('Role Org');
    const viewerMembership = await prisma.organizationMember.findUniqueOrThrow({
      where: {
        organizationId_userId: { organizationId, userId: viewer.userId },
      },
    });
    expect(viewerMembership.role).toBe('VIEWER');
  });

  it('lets Admins manage non-owner members but not grant or modify Owners', async () => {
    const app = createTestApp();
    const { owner, admin, manager, developer, organizationId } = await setupRoleOrg(app);

    const ownerPatch = await request(app)
      .patch(`/api/organizations/${organizationId}`)
      .set('Cookie', admin.cookie)
      .send({ name: 'Admin Renamed Org' });
    expect(ownerPatch.status).toBe(200);
    expect(ownerPatch.body.data.name).toBe('Admin Renamed Org');
    expect(ownerPatch.body.data.role).toBe('ADMIN');

    const newUser = await registerUser(app, {
      name: 'New Dev',
      email: 'new.dev@example.com',
    });
    const added = await addMember(
      app,
      admin.cookie,
      organizationId,
      'NEW.DEV@EXAMPLE.COM',
      'DEVELOPER',
    );
    expect(added.status).toBe(201);
    expect(added.body.data).toEqual({
      userId: newUser.userId,
      name: 'New Dev',
      email: 'new.dev@example.com',
      role: 'DEVELOPER',
      joinedAt: expect.any(String),
    });

    const duplicate = await addMember(
      app,
      admin.cookie,
      organizationId,
      'new.dev@example.com',
      'VIEWER',
    );
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error.code).toBe('CONFLICT');

    const unknownEmail = await addMember(
      app,
      admin.cookie,
      organizationId,
      'nobody@example.com',
      'VIEWER',
    );
    expect(unknownEmail.status).toBe(404);
    expect(unknownEmail.body.error.code).toBe('NOT_FOUND');

    const adminGrantsOwner = await addMember(
      app,
      admin.cookie,
      organizationId,
      'manager@example.com',
      'OWNER',
    );
    expect(adminGrantsOwner.status).toBe(403);
    expect(adminGrantsOwner.body.error.code).toBe('FORBIDDEN');

    const adminChangesManager = await request(app)
      .patch(`/api/organizations/${organizationId}/members/${manager.userId}`)
      .set('Cookie', admin.cookie)
      .send({ role: 'ADMIN' });
    expect(adminChangesManager.status).toBe(200);
    expect(adminChangesManager.body.data.role).toBe('ADMIN');

    const adminPromotesToOwner = await request(app)
      .patch(`/api/organizations/${organizationId}/members/${developer.userId}`)
      .set('Cookie', admin.cookie)
      .send({ role: 'OWNER' });
    expect(adminPromotesToOwner.status).toBe(403);
    expect(adminPromotesToOwner.body.error.code).toBe('FORBIDDEN');

    const adminDemotesOwner = await request(app)
      .patch(`/api/organizations/${organizationId}/members/${owner.userId}`)
      .set('Cookie', admin.cookie)
      .send({ role: 'ADMIN' });
    expect(adminDemotesOwner.status).toBe(403);

    const adminRemovesOwner = await request(app)
      .delete(`/api/organizations/${organizationId}/members/${owner.userId}`)
      .set('Cookie', admin.cookie);
    expect(adminRemovesOwner.status).toBe(403);

    const adminRemovesNewDev = await request(app)
      .delete(`/api/organizations/${organizationId}/members/${newUser.userId}`)
      .set('Cookie', admin.cookie);
    expect(adminRemovesNewDev.status).toBe(204);
    expect(adminRemovesNewDev.text).toBe('');
    expect(
      await prisma.organizationMember.findUnique({
        where: {
          organizationId_userId: { organizationId, userId: newUser.userId },
        },
      }),
    ).toBeNull();

    const invalidAdd = await request(app)
      .post(`/api/organizations/${organizationId}/members`)
      .set('Cookie', admin.cookie)
      .send({ email: 'viewer@example.com', role: 'INVALID' });
    expect(invalidAdd.status).toBe(400);
    expect(invalidAdd.body.error.code).toBe('VALIDATION_ERROR');

    const invalidPatch = await request(app)
      .patch(`/api/organizations/${organizationId}/members/${manager.userId}`)
      .set('Cookie', admin.cookie)
      .send({ role: 'INVALID' });
    expect(invalidPatch.status).toBe(400);
  });

  it('enforces last-Owner invariants and Owner-only Owner role changes', async () => {
    const app = createTestApp();
    const owner1 = await registerUser(app, {
      name: 'Owner One',
      email: 'owner1@example.com',
      organizationName: 'Owner Org',
    });
    const organizationId = owner1.response.body.data.memberships[0].organizationId as string;
    const owner2 = await registerUser(app, {
      name: 'Owner Two',
      email: 'owner2@example.com',
    });
    const admin = await registerUser(app, { name: 'Admin User', email: 'admin@example.com' });

    expect(
      (await addMember(app, owner1.cookie, organizationId, 'owner2@example.com', 'ADMIN')).status,
    ).toBe(201);
    expect(
      (await addMember(app, owner1.cookie, organizationId, 'admin@example.com', 'ADMIN')).status,
    ).toBe(201);

    const promote = await request(app)
      .patch(`/api/organizations/${organizationId}/members/${owner2.userId}`)
      .set('Cookie', owner1.cookie)
      .send({ role: 'OWNER' });
    expect(promote.status).toBe(200);
    expect(promote.body.data.role).toBe('OWNER');

    const adminDemoteOwner = await request(app)
      .patch(`/api/organizations/${organizationId}/members/${owner1.userId}`)
      .set('Cookie', admin.cookie)
      .send({ role: 'ADMIN' });
    expect(adminDemoteOwner.status).toBe(403);

    const adminRemoveOwner = await request(app)
      .delete(`/api/organizations/${organizationId}/members/${owner1.userId}`)
      .set('Cookie', admin.cookie);
    expect(adminRemoveOwner.status).toBe(403);

    const ownerDemotesOwner = await request(app)
      .patch(`/api/organizations/${organizationId}/members/${owner2.userId}`)
      .set('Cookie', owner1.cookie)
      .send({ role: 'ADMIN' });
    expect(ownerDemotesOwner.status).toBe(200);
    expect(ownerDemotesOwner.body.data.role).toBe('ADMIN');

    const lastOwnerDemote = await request(app)
      .patch(`/api/organizations/${organizationId}/members/${owner1.userId}`)
      .set('Cookie', owner1.cookie)
      .send({ role: 'ADMIN' });
    expect(lastOwnerDemote.status).toBe(422);
    expect(lastOwnerDemote.body.error.code).toBe('BUSINESS_RULE');

    const lastOwnerRemove = await request(app)
      .delete(`/api/organizations/${organizationId}/members/${owner1.userId}`)
      .set('Cookie', owner1.cookie);
    expect(lastOwnerRemove.status).toBe(422);
    expect(lastOwnerRemove.body.error.code).toBe('BUSINESS_RULE');

    const stillOwner = await prisma.organizationMember.findUniqueOrThrow({
      where: {
        organizationId_userId: { organizationId, userId: owner1.userId },
      },
    });
    expect(stillOwner.role).toBe('OWNER');

    const ownerAddsOwnerDirectly = await registerUser(app, {
      name: 'Owner Three',
      email: 'owner3@example.com',
    });
    const directOwner = await addMember(
      app,
      owner1.cookie,
      organizationId,
      'owner3@example.com',
      'OWNER',
    );
    expect(directOwner.status).toBe(201);
    expect(directOwner.body.data.role).toBe('OWNER');

    const removeOtherOwner = await request(app)
      .delete(`/api/organizations/${organizationId}/members/${ownerAddsOwnerDirectly.userId}`)
      .set('Cookie', owner1.cookie);
    expect(removeOtherOwner.status).toBe(204);

    const removeAdmin = await request(app)
      .delete(`/api/organizations/${organizationId}/members/${owner2.userId}`)
      .set('Cookie', owner1.cookie);
    expect(removeAdmin.status).toBe(204);

    const missingPatch = await request(app)
      .patch(`/api/organizations/${organizationId}/members/${randomUUID()}`)
      .set('Cookie', owner1.cookie)
      .send({ role: 'VIEWER' });
    expect(missingPatch.status).toBe(404);

    const missingDelete = await request(app)
      .delete(`/api/organizations/${organizationId}/members/${randomUUID()}`)
      .set('Cookie', owner1.cookie);
    expect(missingDelete.status).toBe(404);
  });

  it('cleans up project memberships and assignments on removal, scoped to one organization', async () => {
    const app = createTestApp();
    const owner = await registerUser(app, {
      name: 'Cleanup Owner',
      email: 'cleanup.owner@example.com',
      organizationName: 'Cleanup Org',
    });
    const organizationId = owner.response.body.data.memberships[0].organizationId as string;
    const member = await registerUser(app, {
      name: 'Dev Member',
      email: 'dev.member@example.com',
    });
    expect(
      (await addMember(app, owner.cookie, organizationId, 'dev.member@example.com', 'DEVELOPER'))
        .status,
    ).toBe(201);

    const secondOrg = await createOrganization(app, member.cookie, 'Other Org');
    expect(secondOrg.status).toBe(201);
    const otherOrganizationId = secondOrg.body.data.id as string;

    const projectOne = await prisma.project.create({
      data: {
        organizationId,
        key: 'P1',
        name: 'Project One',
        createdById: owner.userId,
      },
    });
    const projectTwo = await prisma.project.create({
      data: {
        organizationId: otherOrganizationId,
        key: 'P2',
        name: 'Project Two',
        createdById: member.userId,
      },
    });
    await prisma.projectMember.createMany({
      data: [
        { projectId: projectOne.id, userId: member.userId, addedById: owner.userId },
        { projectId: projectTwo.id, userId: member.userId, addedById: member.userId },
      ],
    });
    const issueOne = await prisma.issue.create({
      data: {
        organizationId,
        projectId: projectOne.id,
        number: 1,
        title: 'Assigned in cleanup org',
        type: 'BUG',
        reporterId: owner.userId,
        assigneeId: member.userId,
      },
    });
    const issueTwo = await prisma.issue.create({
      data: {
        organizationId: otherOrganizationId,
        projectId: projectTwo.id,
        number: 1,
        title: 'Assigned in other org',
        type: 'BUG',
        reporterId: member.userId,
        assigneeId: member.userId,
      },
    });
    const comment = await prisma.comment.create({
      data: {
        organizationId,
        issueId: issueOne.id,
        authorId: member.userId,
        body: 'Comment stays for audit.',
      },
    });

    const accessBefore = await resolveProjectAccess(prisma, member.userId, projectOne.id);
    expect(accessBefore?.organizationRole).toBe('DEVELOPER');
    expect(accessBefore?.capabilities).toEqual([
      'project:view',
      'project:createIssue',
      'project:editIssue',
      'project:transitionIssue',
      'project:comment',
    ]);
    expect(
      await resolveAccessibleProjectIds(prisma, {
        userId: member.userId,
        organizationId,
      }),
    ).toEqual([projectOne.id]);
    expect(
      await resolveAccessibleProjectIds(prisma, {
        userId: owner.userId,
        organizationId,
      }),
    ).toEqual([projectOne.id]);

    const removed = await request(app)
      .delete(`/api/organizations/${organizationId}/members/${member.userId}`)
      .set('Cookie', owner.cookie);
    expect(removed.status).toBe(204);
    expect(removed.text).toBe('');

    expect(
      await prisma.organizationMember.findUnique({
        where: {
          organizationId_userId: { organizationId, userId: member.userId },
        },
      }),
    ).toBeNull();
    const otherMembership = await prisma.organizationMember.findUniqueOrThrow({
      where: {
        organizationId_userId: {
          organizationId: otherOrganizationId,
          userId: member.userId,
        },
      },
    });
    expect(otherMembership.role).toBe('OWNER');
    expect(
      await prisma.projectMember.findUnique({
        where: { projectId_userId: { projectId: projectOne.id, userId: member.userId } },
      }),
    ).toBeNull();
    expect(
      await prisma.projectMember.findUnique({
        where: { projectId_userId: { projectId: projectTwo.id, userId: member.userId } },
      }),
    ).not.toBeNull();
    expect(
      (await prisma.issue.findUniqueOrThrow({ where: { id: issueOne.id } })).assigneeId,
    ).toBeNull();
    expect((await prisma.issue.findUniqueOrThrow({ where: { id: issueTwo.id } })).assigneeId).toBe(
      member.userId,
    );
    expect((await prisma.comment.findUniqueOrThrow({ where: { id: comment.id } })).authorId).toBe(
      member.userId,
    );

    const memberOrgs = await request(app).get('/api/organizations').set('Cookie', member.cookie);
    expect(memberOrgs.status).toBe(200);
    expect(
      memberOrgs.body.data.map((item: { organizationId: string }) => item.organizationId),
    ).toEqual([otherOrganizationId]);

    const removedDetail = await request(app)
      .get(`/api/organizations/${organizationId}`)
      .set('Cookie', member.cookie);
    expect(removedDetail.status).toBe(404);

    const removedRoster = await request(app)
      .get(`/api/organizations/${organizationId}/members`)
      .set('Cookie', member.cookie);
    expect(removedRoster.status).toBe(404);

    expect(await resolveProjectAccess(prisma, member.userId, projectOne.id)).toBeUndefined();
    expect(await resolveProjectAccess(prisma, member.userId, projectTwo.id)).toBeDefined();
    expect(
      await resolveAccessibleProjectIds(prisma, {
        userId: member.userId,
        organizationId,
      }),
    ).toEqual([]);
    expect(
      await resolveAccessibleProjectIds(prisma, {
        userId: member.userId,
        organizationId: otherOrganizationId,
      }),
    ).toEqual([projectTwo.id]);
    expect(await resolveProjectAccess(prisma, owner.userId, projectOne.id)).toBeDefined();

    const ownerRoster = await request(app)
      .get(`/api/organizations/${organizationId}/members`)
      .set('Cookie', owner.cookie);
    expect(ownerRoster.body.meta).toEqual({ total: 1 });
    expect(ownerRoster.body.data).toHaveLength(1);
  });
});

describe('project access resolver', () => {
  it('enforces Owner/Admin visibility, explicit project membership and role capabilities', async () => {
    const app = createTestApp();
    const { owner, admin, manager, developer, viewer, organizationId } = await setupRoleOrg(app);
    const outsider = await registerUser(app, {
      name: 'Outsider User',
      email: 'outsider@example.com',
    });

    const projectOne = await prisma.project.create({
      data: {
        organizationId,
        key: 'P1',
        name: 'Visible By Membership',
        createdById: owner.userId,
      },
    });
    const projectTwo = await prisma.project.create({
      data: {
        organizationId,
        key: 'P2',
        name: 'Second Project',
        createdById: owner.userId,
      },
    });
    await prisma.projectMember.createMany({
      data: [
        { projectId: projectOne.id, userId: manager.userId, addedById: owner.userId },
        { projectId: projectOne.id, userId: developer.userId, addedById: owner.userId },
        { projectId: projectTwo.id, userId: viewer.userId, addedById: owner.userId },
      ],
    });

    const accessible = async (userId: string) =>
      (await resolveAccessibleProjectIds(prisma, { userId, organizationId })).sort();
    const bothProjects = [projectOne.id, projectTwo.id].sort();

    expect(await accessible(owner.userId)).toEqual(bothProjects);
    expect(await accessible(admin.userId)).toEqual(bothProjects);
    expect(await accessible(manager.userId)).toEqual([projectOne.id]);
    expect(await accessible(developer.userId)).toEqual([projectOne.id]);
    expect(await accessible(viewer.userId)).toEqual([projectTwo.id]);
    expect(await accessible(outsider.userId)).toEqual([]);
    expect(
      await resolveAccessibleProjectIds(prisma, {
        userId: owner.userId,
        organizationId: randomUUID(),
      }),
    ).toEqual([]);

    const ownerAccess = await resolveProjectAccess(prisma, owner.userId, projectTwo.id);
    expect(ownerAccess).toMatchObject({
      organizationRole: 'OWNER',
      projectMember: null,
      capabilityFlags: {
        canEdit: true,
        canManageMembers: true,
        canArchive: true,
        canRestore: true,
        canCreateIssue: true,
        canEditIssue: true,
        canTransitionIssue: true,
        canComment: true,
        canManageSprints: true,
        canDeleteIssue: true,
      },
    });
    expect(ownerAccess?.capabilities).toContain('project:archive');
    expect(ownerAccess?.capabilities).toContain('project:deleteIssue');

    const adminAccess = await resolveProjectAccess(prisma, admin.userId, projectOne.id);
    expect(adminAccess?.organizationRole).toBe('ADMIN');
    expect(adminAccess?.capabilities).toEqual(ownerAccess?.capabilities);

    const managerAccess = await resolveProjectAccess(prisma, manager.userId, projectOne.id);
    expect(managerAccess?.capabilities).toEqual([
      'project:view',
      'project:edit',
      'project:manageMembers',
      'project:createIssue',
      'project:editIssue',
      'project:transitionIssue',
      'project:comment',
      'project:manageSprints',
    ]);
    expect(await resolveProjectAccess(prisma, manager.userId, projectTwo.id)).toBeUndefined();

    const developerAccess = await resolveProjectAccess(prisma, developer.userId, projectOne.id);
    expect(developerAccess?.capabilities).toEqual([
      'project:view',
      'project:createIssue',
      'project:editIssue',
      'project:transitionIssue',
      'project:comment',
    ]);
    expect(await resolveProjectAccess(prisma, developer.userId, projectTwo.id)).toBeUndefined();

    const viewerAccess = await resolveProjectAccess(prisma, viewer.userId, projectTwo.id);
    expect(viewerAccess?.capabilities).toEqual(['project:view']);
    expect(await resolveProjectAccess(prisma, viewer.userId, projectOne.id)).toBeUndefined();

    expect(await resolveProjectAccess(prisma, outsider.userId, projectOne.id)).toBeUndefined();
    expect(await resolveProjectAccess(prisma, owner.userId, randomUUID())).toBeUndefined();
  });
});
