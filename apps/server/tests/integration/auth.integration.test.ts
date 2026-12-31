import pino from 'pino';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { env, type AppConfig } from '../../src/config/env.js';
import { hashPassword } from '../../src/lib/password.js';
import { hashToken } from '../../src/lib/tokens.js';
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

function cookieToken(setCookie: string): string {
  const pair = cookiePair(setCookie);
  return decodeURIComponent(pair.slice(pair.indexOf('=') + 1));
}

async function registerUser(
  app: ReturnType<typeof createTestApp>,
  overrides: Record<string, unknown> = {},
) {
  const payload = {
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    password: 'CorrectHorse1',
    ...overrides,
  };
  const response = await request(app).post('/api/auth/register').send(payload);
  return { response, setCookie: getSetCookie(response.headers) };
}

async function createDemoUser(password = 'DemoPass123') {
  const passwordHash = await hashPassword(password);
  return prisma.user.create({
    data: {
      name: 'Demo User',
      email: 'demo@example.com',
      passwordHash,
      isDemo: true,
    },
  });
}

beforeEach(async () => {
  await resetTestDatabase();
});

afterAll(async () => {
  await closeTestDatabase();
});

describe('POST /api/auth/register', () => {
  it('creates a user and session, normalizes input and sets the session cookie', async () => {
    const app = createTestApp();
    const { response, setCookie } = await registerUser(app, {
      name: '  Ada Lovelace  ',
      email: '  Ada.Lovelace@Example.COM ',
      organizationName: 'Analysis Engines',
    });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      data: {
        user: {
          id: expect.any(String),
          name: 'Ada Lovelace',
          email: 'ada.lovelace@example.com',
          isDemo: false,
          createdAt: expect.any(String),
        },
        memberships: [
          {
            organizationId: expect.any(String),
            organizationName: 'Analysis Engines',
            organizationSlug: 'analysis-engines',
            isDemoWorkspace: false,
            role: 'OWNER',
          },
        ],
        unreadCount: 0,
      },
    });
    expect(new Date(response.body.data.user.createdAt).toString()).not.toBe('Invalid Date');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-request-id']).toBeTruthy();

    const serializedBody = JSON.stringify(response.body);
    expect(serializedBody).not.toMatch(/passwordHash|tokenHash|scrypt\$/);

    expect(setCookie).toContain(`${COOKIE_NAME}=`);
    expect(setCookie).toMatch(/;\s*HttpOnly/i);
    expect(setCookie).toMatch(/;\s*SameSite=Lax/i);
    expect(setCookie).toContain('Path=/api');
    expect(setCookie).not.toMatch(/;\s*Secure/i);
    expect(setCookie).not.toMatch(/Domain=/i);
    const maxAge = Number(/Max-Age=(\d+)/i.exec(setCookie)?.[1]);
    expect(maxAge).toBeGreaterThanOrEqual(604_790);
    expect(maxAge).toBeLessThanOrEqual(604_800);
    expect(Buffer.from(cookieToken(setCookie), 'base64url')).toHaveLength(32);

    const user = await prisma.user.findUniqueOrThrow({
      where: { email: 'ada.lovelace@example.com' },
    });
    expect(user.isDemo).toBe(false);
    expect(user.passwordHash).toMatch(/^scrypt\$v1\$32768\$8\$1\$/);
    expect(user.passwordHash).not.toContain('CorrectHorse1');

    const organization = await prisma.organization.findUniqueOrThrow({
      where: { slug: 'analysis-engines' },
      include: { members: true },
    });
    expect(organization.name).toBe('Analysis Engines');
    expect(organization.members).toHaveLength(1);
    expect(organization.members[0]).toMatchObject({ userId: user.id, role: 'OWNER' });

    const sessions = await prisma.refreshToken.findMany({ where: { userId: user.id } });
    expect(sessions).toHaveLength(1);
    const session = sessions[0];
    expect(session?.tokenHash).toBe(hashToken(cookieToken(setCookie)));
    expect(session?.tokenHash).not.toBe(cookieToken(setCookie));
    expect(session?.revokedAt).toBeNull();
    const lifetime = (session?.expiresAt.getTime() ?? 0) - (session?.createdAt.getTime() ?? 0);
    expect(Math.abs(lifetime - 7 * 24 * 60 * 60 * 1000)).toBeLessThan(1_000);
    const familyLifetime =
      (session?.familyExpiresAt.getTime() ?? 0) - (session?.createdAt.getTime() ?? 0);
    expect(Math.abs(familyLifetime - 30 * 24 * 60 * 60 * 1000)).toBeLessThan(1_000);
  });

  it('adds Secure to the cookie when running in production', async () => {
    const app = createTestApp({ isProduction: true });
    const { response, setCookie } = await registerUser(app);

    expect(response.status).toBe(201);
    expect(setCookie).toMatch(/;\s*HttpOnly/i);
    expect(setCookie).toMatch(/;\s*Secure/i);
    expect(setCookie).toMatch(/;\s*SameSite=Lax/i);
    expect(setCookie).toContain('Path=/api');
    expect(setCookie).not.toMatch(/Domain=/i);

    const logout = await request(app).post('/api/auth/logout').set('Cookie', cookiePair(setCookie));
    expect(logout.status).toBe(204);
    const clearedCookie = getSetCookie(logout.headers);
    expect(clearedCookie).toMatch(/;\s*Secure/i);
    expect(clearedCookie).toMatch(/;\s*HttpOnly/i);
  });

  it('rejects invalid payloads and unknown fields with 400 VALIDATION_ERROR', async () => {
    const app = createTestApp();

    const unknownField = await request(app).post('/api/auth/register').send({
      name: 'Ada',
      email: 'ada@example.com',
      password: 'CorrectHorse1',
      role: 'OWNER',
    });
    expect(unknownField.status).toBe(400);
    expect(unknownField.body.error.code).toBe('VALIDATION_ERROR');
    expect(unknownField.body.error.details.fieldErrors._root?.join(' ')).toContain('role');
    expect(unknownField.body.error.requestId).toBe(unknownField.headers['x-request-id']);

    const badEmail = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Ada', email: 'not-an-email', password: 'CorrectHorse1' });
    expect(badEmail.status).toBe(400);
    expect(badEmail.body.error.details.fieldErrors.email?.length).toBeGreaterThan(0);

    const weakPassword = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Ada', email: 'ada@example.com', password: 'short' });
    expect(weakPassword.status).toBe(400);
    expect(weakPassword.body.error.details.fieldErrors.password?.length).toBeGreaterThan(0);

    const blankName = await request(app)
      .post('/api/auth/register')
      .send({ name: '   ', email: 'ada@example.com', password: 'CorrectHorse1' });
    expect(blankName.status).toBe(400);
    expect(blankName.body.error.details.fieldErrors.name?.length).toBeGreaterThan(0);

    const malformed = await request(app)
      .post('/api/auth/register')
      .set('Content-Type', 'application/json')
      .send('{"name":');
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('VALIDATION_ERROR');
    expect(malformed.body.error.details.fieldErrors.body).toEqual(['Invalid JSON body.']);

    expect(await prisma.user.count()).toBe(0);
  });

  it('rejects duplicate emails case-insensitively with 409 CONFLICT', async () => {
    const app = createTestApp();
    expect((await registerUser(app)).response.status).toBe(201);

    const duplicate = await registerUser(app, {
      name: 'Another Ada',
      email: 'ADA@EXAMPLE.COM',
      password: 'AnotherHorse1',
    });
    expect(duplicate.response.status).toBe(409);
    expect(duplicate.response.body.error.code).toBe('CONFLICT');
    expect(duplicate.response.body.error.message).toMatch(/already exists/i);
    expect(duplicate.response.body.error.requestId).toBe(
      duplicate.response.headers['x-request-id'],
    );
    expect(duplicate.setCookie).toBe('');
    expect(await prisma.user.count()).toBe(1);
  });

  it('rejects unsafe requests from an unlisted Origin before creating state', async () => {
    const app = createTestApp({ appOrigins: ['https://app.example.com'] });
    const payload = { name: 'Ada', email: 'ada@example.com', password: 'CorrectHorse1' };

    const rejected = await request(app)
      .post('/api/auth/register')
      .set('Origin', 'https://evil.example.com')
      .send(payload);
    expect(rejected.status).toBe(403);
    expect(rejected.body.error.code).toBe('FORBIDDEN');
    expect(await prisma.user.count()).toBe(0);

    const allowed = await request(app)
      .post('/api/auth/register')
      .set('Origin', 'https://app.example.com')
      .send(payload);
    expect(allowed.status).toBe(201);
    expect(allowed.headers['access-control-allow-origin']).toBe('https://app.example.com');
  });
});

describe('POST /api/auth/login', () => {
  it('logs in with correct credentials and rejects wrong or unknown credentials generically', async () => {
    const app = createTestApp();
    await registerUser(app);

    const wrongPassword = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ada@example.com', password: 'WrongHorse1' });
    expect(wrongPassword.status).toBe(401);
    expect(wrongPassword.body.error.code).toBe('UNAUTHENTICATED');
    expect(wrongPassword.body.error.message).toBe('Invalid email or password.');
    expect(getSetCookie(wrongPassword.headers)).toBe('');

    const unknownEmail = await request(app)
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: 'WrongHorse1' });
    expect(unknownEmail.status).toBe(401);
    expect(unknownEmail.body.error.code).toBe('UNAUTHENTICATED');
    expect(unknownEmail.body.error.message).toBe('Invalid email or password.');

    const success = await request(app)
      .post('/api/auth/login')
      .send({ email: ' ADA@Example.COM ', password: 'CorrectHorse1' });
    expect(success.status).toBe(200);
    expect(success.body.data.user.email).toBe('ada@example.com');
    expect(success.body.data.user.isDemo).toBe(false);
    expect(success.body.data.memberships).toEqual([]);
    expect(success.body.data.unreadCount).toBe(0);
    expect(JSON.stringify(success.body)).not.toMatch(/passwordHash|tokenHash|scrypt\$/);

    const setCookie = getSetCookie(success.headers);
    expect(setCookie).toContain(`${COOKIE_NAME}=`);
    expect(setCookie).toMatch(/;\s*HttpOnly/i);
    expect(setCookie).toMatch(/;\s*SameSite=Lax/i);
    expect(setCookie).toContain('Path=/api');

    const user = await prisma.user.findUniqueOrThrow({ where: { email: 'ada@example.com' } });
    const sessions = await prisma.refreshToken.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: 'asc' },
    });
    expect(sessions).toHaveLength(2);
    expect(sessions[1]?.tokenHash).toBe(hashToken(cookieToken(setCookie)));
  });

  it('validates login payloads', async () => {
    const app = createTestApp();

    const missingPassword = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ada@example.com' });
    expect(missingPassword.status).toBe(400);
    expect(missingPassword.body.error.code).toBe('VALIDATION_ERROR');
    expect(missingPassword.body.error.details.fieldErrors.password?.length).toBeGreaterThan(0);

    const extraField = await request(app)
      .post('/api/auth/login')
      .send({ email: 'ada@example.com', password: 'CorrectHorse1', remember: true });
    expect(extraField.status).toBe(400);
    expect(extraField.body.error.details.fieldErrors._root?.join(' ')).toContain('remember');
  });

  it('rejects password login for the seeded demo user', async () => {
    const app = createTestApp();
    await createDemoUser('DemoPass123');

    const response = await request(app)
      .post('/api/auth/login')
      .send({ email: 'demo@example.com', password: 'DemoPass123' });
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe('UNAUTHENTICATED');
    expect(response.body.error.message).toBe('Invalid email or password.');
    expect(getSetCookie(response.headers)).toBe('');
  });
});

describe('POST /api/auth/demo', () => {
  it('returns 503 DEMO_UNAVAILABLE until the demo user is seeded', async () => {
    const app = createTestApp();

    const response = await request(app).post('/api/auth/demo');
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('DEMO_UNAVAILABLE');
    expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
    expect(getSetCookie(response.headers)).toBe('');
  });

  it('returns 503 DEMO_UNAVAILABLE when demo mode is disabled', async () => {
    const app = createTestApp({ demoModeEnabled: false });

    const response = await request(app).post('/api/auth/demo');
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('DEMO_UNAVAILABLE');
  });

  it('creates a session for an existing seeded demo user', async () => {
    const app = createTestApp();
    const demoUser = await createDemoUser();

    const response = await request(app).post('/api/auth/demo');
    expect(response.status).toBe(200);
    expect(response.body.data.user).toMatchObject({
      id: demoUser.id,
      email: 'demo@example.com',
      isDemo: true,
    });
    expect(getSetCookie(response.headers)).toContain(`${COOKIE_NAME}=`);
  });
});

describe('POST /api/auth/refresh', () => {
  it('rotates the session cookie and tracks the replacement chain', async () => {
    const app = createTestApp();
    const { response: registered, setCookie: firstCookieHeader } = await registerUser(app);
    const firstToken = cookieToken(firstCookieHeader);
    const userId = registered.body.data.user.id as string;

    const rotated = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', cookiePair(firstCookieHeader));
    expect(rotated.status).toBe(200);
    expect(rotated.body.data.user.id).toBe(userId);
    const secondCookieHeader = getSetCookie(rotated.headers);
    const secondToken = cookieToken(secondCookieHeader);
    expect(secondToken).not.toBe(firstToken);
    expect(secondCookieHeader).toMatch(/;\s*HttpOnly/i);
    expect(secondCookieHeader).toMatch(/;\s*SameSite=Lax/i);
    expect(secondCookieHeader).toContain('Path=/api');

    const firstRow = await prisma.refreshToken.findUniqueOrThrow({
      where: { tokenHash: hashToken(firstToken) },
    });
    const secondRow = await prisma.refreshToken.findUniqueOrThrow({
      where: { tokenHash: hashToken(secondToken) },
    });
    expect(firstRow.userId).toBe(userId);
    expect(firstRow.familyId).toBe(secondRow.familyId);
    expect(firstRow.revokedAt).not.toBeNull();
    expect(firstRow.lastUsedAt).not.toBeNull();
    expect(firstRow.replacedById).toBe(secondRow.id);
    expect(secondRow.revokedAt).toBeNull();
    expect(secondRow.familyExpiresAt.getTime()).toBe(firstRow.familyExpiresAt.getTime());
    expect(secondRow.expiresAt.getTime()).toBeGreaterThan(firstRow.expiresAt.getTime() - 1_000);
  });

  it('revokes the whole family when a rotated token is replayed', async () => {
    const app = createTestApp();
    const { setCookie: firstCookieHeader } = await registerUser(app);
    const firstToken = cookieToken(firstCookieHeader);

    const rotated = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', cookiePair(firstCookieHeader));
    expect(rotated.status).toBe(200);
    const secondCookieHeader = getSetCookie(rotated.headers);
    const secondToken = cookieToken(secondCookieHeader);

    const replay = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', cookiePair(firstCookieHeader));
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('UNAUTHENTICATED');
    expect(getSetCookie(replay.headers)).toBe('');

    const family = await prisma.refreshToken.findMany({
      where: {
        familyId: (
          await prisma.refreshToken.findUniqueOrThrow({
            where: { tokenHash: hashToken(firstToken) },
          })
        ).familyId,
      },
    });
    expect(family).toHaveLength(2);
    expect(family.every((row) => row.revokedAt !== null)).toBe(true);

    const afterReplay = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', cookiePair(secondCookieHeader));
    expect(afterReplay.status).toBe(401);
    expect(afterReplay.body.error.code).toBe('UNAUTHENTICATED');

    const me = await request(app).get('/api/auth/me').set('Cookie', cookiePair(secondCookieHeader));
    expect(me.status).toBe(401);
    expect(me.body.error.code).toBe('UNAUTHENTICATED');
    expect(secondToken).not.toBe(firstToken);
  });

  it('rejects missing, malformed and unknown cookies with 401', async () => {
    const app = createTestApp();

    const missing = await request(app).post('/api/auth/refresh');
    expect(missing.status).toBe(401);
    expect(missing.body.error.code).toBe('UNAUTHENTICATED');

    const malformed = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `${COOKIE_NAME}=not-a-valid-token`);
    expect(malformed.status).toBe(401);

    const unknown = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', `${COOKIE_NAME}=${'a'.repeat(43)}`);
    expect(unknown.status).toBe(401);
    expect(unknown.body.error.code).toBe('UNAUTHENTICATED');
  });
});

describe('POST /api/auth/logout', () => {
  it('revokes the session family, clears the cookie and is idempotent', async () => {
    const app = createTestApp();
    const { response: registered, setCookie } = await registerUser(app);
    const token = cookieToken(setCookie);
    const userId = registered.body.data.user.id as string;

    const logout = await request(app).post('/api/auth/logout').set('Cookie', cookiePair(setCookie));
    expect(logout.status).toBe(204);
    expect(logout.text).toBe('');
    const cleared = getSetCookie(logout.headers);
    expect(cleared).toContain(`${COOKIE_NAME}=;`);
    expect(cleared).toContain('Path=/api');
    expect(cleared).toMatch(/;\s*HttpOnly/i);
    expect(cleared).toMatch(/;\s*SameSite=Lax/i);
    expect(cleared).toMatch(/Expires=Thu, 01 Jan 1970|Max-Age=0/i);

    const sessions = await prisma.refreshToken.findMany({ where: { userId } });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.revokedAt).not.toBeNull();

    const me = await request(app).get('/api/auth/me').set('Cookie', cookiePair(setCookie));
    expect(me.status).toBe(401);
    expect(me.body.error.code).toBe('UNAUTHENTICATED');

    const logoutAgain = await request(app).post('/api/auth/logout');
    expect(logoutAgain.status).toBe(204);

    const logoutUnknown = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', `${COOKIE_NAME}=${'b'.repeat(43)}`);
    expect(logoutUnknown.status).toBe(204);
    expect(token).not.toBe('');
  });

  it('revokes the newest token of the family when an older rotated cookie logs out', async () => {
    const app = createTestApp();
    const { setCookie: firstCookieHeader } = await registerUser(app);

    const rotated = await request(app)
      .post('/api/auth/refresh')
      .set('Cookie', cookiePair(firstCookieHeader));
    const secondCookieHeader = getSetCookie(rotated.headers);

    const logout = await request(app)
      .post('/api/auth/logout')
      .set('Cookie', cookiePair(firstCookieHeader));
    expect(logout.status).toBe(204);

    const me = await request(app).get('/api/auth/me').set('Cookie', cookiePair(secondCookieHeader));
    expect(me.status).toBe(401);
  });
});

describe('GET and PATCH /api/auth/me', () => {
  it('returns 401 without a valid session', async () => {
    const app = createTestApp();

    const noCookie = await request(app).get('/api/auth/me');
    expect(noCookie.status).toBe(401);
    expect(noCookie.body.error.code).toBe('UNAUTHENTICATED');

    const invalid = await request(app)
      .get('/api/auth/me')
      .set('Cookie', `${COOKIE_NAME}=${'c'.repeat(43)}`);
    expect(invalid.status).toBe(401);
    expect(invalid.body.error.code).toBe('UNAUTHENTICATED');

    const patch = await request(app).patch('/api/auth/me').send({ name: 'Grace Hopper' });
    expect(patch.status).toBe(401);
  });

  it('returns the current user with memberships and unread notifications', async () => {
    const app = createTestApp();
    const { response: registered, setCookie } = await registerUser(app);
    const userId = registered.body.data.user.id as string;

    const zeta = await prisma.organization.create({
      data: { name: 'Zeta Org', slug: 'zeta-org' },
    });
    const alpha = await prisma.organization.create({
      data: { name: 'Alpha Org', slug: 'alpha-org', isDemoWorkspace: false },
    });
    await prisma.organizationMember.createMany({
      data: [
        { organizationId: zeta.id, userId, role: 'VIEWER' },
        { organizationId: alpha.id, userId, role: 'OWNER' },
      ],
    });
    await prisma.notification.create({
      data: {
        organizationId: alpha.id,
        userId,
        type: 'assigned',
        title: 'Assigned to you',
        body: 'Issue DEV-1 was assigned.',
      },
    });
    await prisma.notification.create({
      data: {
        organizationId: alpha.id,
        userId,
        type: 'comment',
        title: 'New comment',
        body: 'Already read',
        readAt: new Date(),
      },
    });

    const me = await request(app).get('/api/auth/me').set('Cookie', cookiePair(setCookie));
    expect(me.status).toBe(200);
    expect(me.body.data.user).toEqual({
      id: userId,
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      isDemo: false,
      createdAt: registered.body.data.user.createdAt,
    });
    expect(me.body.data.unreadCount).toBe(1);
    expect(me.body.data.memberships).toEqual([
      {
        organizationId: alpha.id,
        organizationName: 'Alpha Org',
        organizationSlug: 'alpha-org',
        isDemoWorkspace: false,
        role: 'OWNER',
      },
      {
        organizationId: zeta.id,
        organizationName: 'Zeta Org',
        organizationSlug: 'zeta-org',
        isDemoWorkspace: false,
        role: 'VIEWER',
      },
    ]);
    expect(JSON.stringify(me.body)).not.toMatch(/passwordHash|tokenHash|scrypt\$/);
  });

  it('updates only the profile name and validates the payload', async () => {
    const app = createTestApp();
    const { setCookie } = await registerUser(app);
    const cookie = cookiePair(setCookie);

    const updated = await request(app)
      .patch('/api/auth/me')
      .set('Cookie', cookie)
      .send({ name: '  Grace Hopper  ' });
    expect(updated.status).toBe(200);
    expect(updated.body.data.user.name).toBe('Grace Hopper');
    expect(updated.body.data.user.email).toBe('ada@example.com');
    expect(updated.body.data.memberships).toEqual([]);
    expect(updated.body.data.unreadCount).toBe(0);

    const stored = await prisma.user.findUniqueOrThrow({ where: { email: 'ada@example.com' } });
    expect(stored.name).toBe('Grace Hopper');

    const blank = await request(app)
      .patch('/api/auth/me')
      .set('Cookie', cookie)
      .send({ name: ' ' });
    expect(blank.status).toBe(400);
    expect(blank.body.error.code).toBe('VALIDATION_ERROR');
    expect(blank.body.error.details.fieldErrors.name?.length).toBeGreaterThan(0);

    const tooLong = await request(app)
      .patch('/api/auth/me')
      .set('Cookie', cookie)
      .send({ name: 'a'.repeat(101) });
    expect(tooLong.status).toBe(400);

    const extraField = await request(app)
      .patch('/api/auth/me')
      .set('Cookie', cookie)
      .send({ name: 'Grace', email: 'grace@example.com' });
    expect(extraField.status).toBe(400);
    expect(extraField.body.error.code).toBe('VALIDATION_ERROR');
    expect(extraField.body.error.details.fieldErrors._root?.join(' ')).toContain('email');

    const stillStored = await prisma.user.findUniqueOrThrow({
      where: { email: 'ada@example.com' },
    });
    expect(stillStored.name).toBe('Grace Hopper');
  });
});

describe('rate limiting', () => {
  it('returns 429 with Retry-After for repeated login attempts from one hashed IP', async () => {
    const app = createTestApp({ rateLimits: { ...env.rateLimits, loginMax: 2 } });
    await registerUser(app);
    const ip = '203.0.113.10';

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await request(app)
        .post('/api/auth/login')
        .set('X-Forwarded-For', ip)
        .send({ email: 'ada@example.com', password: 'WrongHorse1' });
      expect(response.status).toBe(401);
    }

    const limited = await request(app)
      .post('/api/auth/login')
      .set('X-Forwarded-For', ip)
      .send({ email: 'ada@example.com', password: 'CorrectHorse1' });
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
    expect(limited.body.error.requestId).toBe(limited.headers['x-request-id']);
    const retryAfter = Number(limited.headers['retry-after']);
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(limited.body.error.details).toEqual({ retryAfterSeconds: retryAfter });

    const buckets = await prisma.rateLimitBucket.findMany();
    const loginBuckets = buckets.filter((bucket) => bucket.key.startsWith('v1:auth:login:'));
    expect(loginBuckets).toHaveLength(1);
    expect(loginBuckets[0]?.key).toMatch(/^v1:auth:login:[0-9a-f]{64}$/);
    expect(loginBuckets[0]?.key).not.toContain(ip);
    expect(loginBuckets[0]?.count).toBe(3);

    const otherIp = await request(app)
      .post('/api/auth/login')
      .set('X-Forwarded-For', '203.0.113.11')
      .send({ email: 'ada@example.com', password: 'WrongHorse1' });
    expect(otherIp.status).toBe(401);
  });

  it('limits register, refresh and demo endpoints with separate hashed buckets', async () => {
    const app = createTestApp({
      rateLimits: { ...env.rateLimits, registerMax: 1, refreshMax: 1, demoMax: 1 },
    });
    const ip = '203.0.113.20';

    const firstRegister = await request(app)
      .post('/api/auth/register')
      .set('X-Forwarded-For', ip)
      .send({ name: 'Ada', email: 'ada@example.com', password: 'CorrectHorse1' });
    expect(firstRegister.status).toBe(201);
    const setCookie = getSetCookie(firstRegister.headers);

    const secondRegister = await request(app)
      .post('/api/auth/register')
      .set('X-Forwarded-For', ip)
      .send({ name: 'Grace', email: 'grace@example.com', password: 'CorrectHorse1' });
    expect(secondRegister.status).toBe(429);
    expect(secondRegister.body.error.code).toBe('RATE_LIMITED');
    expect(Number(secondRegister.headers['retry-after'])).toBeGreaterThanOrEqual(1);

    const firstRefresh = await request(app)
      .post('/api/auth/refresh')
      .set('X-Forwarded-For', ip)
      .set('Cookie', cookiePair(setCookie));
    expect(firstRefresh.status).toBe(200);
    const rotatedCookie = cookiePair(getSetCookie(firstRefresh.headers));

    const secondRefresh = await request(app)
      .post('/api/auth/refresh')
      .set('X-Forwarded-For', ip)
      .set('Cookie', rotatedCookie);
    expect(secondRefresh.status).toBe(429);
    expect(secondRefresh.body.error.code).toBe('RATE_LIMITED');

    const firstDemo = await request(app).post('/api/auth/demo').set('X-Forwarded-For', ip);
    expect(firstDemo.status).toBe(503);
    const secondDemo = await request(app).post('/api/auth/demo').set('X-Forwarded-For', ip);
    expect(secondDemo.status).toBe(429);
    expect(secondDemo.body.error.code).toBe('RATE_LIMITED');

    const buckets = await prisma.rateLimitBucket.findMany({ orderBy: { key: 'asc' } });
    expect(buckets).toHaveLength(3);
    for (const bucket of buckets) {
      expect(bucket.key).not.toContain(ip);
      expect(bucket.count).toBe(2);
    }
  });
});
