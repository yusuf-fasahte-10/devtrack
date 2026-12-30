import { randomUUID } from 'node:crypto';
import type {
  AuthPayloadDto,
  AuthUserDto,
  LoginInput,
  MembershipDto,
  RegisterInput,
  UpdateMeInput,
} from '@devtrack/shared/auth';
import type { AppConfig } from '../config/env.js';
import type { PrismaClient, Prisma, User } from '../generated/prisma/client.js';
import { ConflictError, DemoUnavailableError, UnauthenticatedError } from '../lib/errors.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { isPrismaUniqueConstraintError } from '../lib/prisma-errors.js';
import { computeSessionExpiries } from '../lib/session.js';
import {
  generateFamilyId,
  generateSessionToken,
  hashToken,
  isPlausibleSessionToken,
} from '../lib/tokens.js';

export interface IssuedSession {
  token: string;
  expiresAt: Date;
  familyExpiresAt: Date;
}

export interface AuthResult {
  payload: AuthPayloadDto;
  session: IssuedSession;
}

export interface AuthService {
  register(input: RegisterInput): Promise<AuthResult>;
  login(input: LoginInput): Promise<AuthResult>;
  demo(): Promise<AuthResult>;
  refresh(rawToken: string | undefined): Promise<AuthResult>;
  logout(rawToken: string | undefined): Promise<void>;
  getPayload(user: User): Promise<AuthPayloadDto>;
  updateProfile(userId: string, input: UpdateMeInput): Promise<AuthPayloadDto>;
}

export interface AuthServiceDependencies {
  prisma: PrismaClient;
  config: AppConfig;
}

const DUPLICATE_EMAIL_MESSAGE = 'An account with this email already exists.';
const INVALID_CREDENTIALS_MESSAGE = 'Invalid email or password.';

class ConcurrentRotationError extends Error {}

let dummyPasswordHashPromise: Promise<string> | undefined;

/**
 * A valid hash verified when a login targets a missing or demo account so the
 * response timing does not reveal whether the email exists.
 */
function getDummyPasswordHash(): Promise<string> {
  if (!dummyPasswordHashPromise) {
    dummyPasswordHashPromise = hashPassword(generateSessionToken());
  }
  return dummyPasswordHashPromise;
}

export function toAuthUserDto(user: {
  id: string;
  name: string;
  email: string;
  isDemo: boolean;
  createdAt: Date;
}): AuthUserDto {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    isDemo: user.isDemo,
    createdAt: user.createdAt.toISOString(),
  };
}

function toMembershipDto(membership: {
  organizationId: string;
  role: MembershipDto['role'];
  organization: { name: string; slug: string; isDemoWorkspace: boolean };
}): MembershipDto {
  return {
    organizationId: membership.organizationId,
    organizationName: membership.organization.name,
    organizationSlug: membership.organization.slug,
    isDemoWorkspace: membership.organization.isDemoWorkspace,
    role: membership.role,
  };
}

async function getAccessData(
  prisma: PrismaClient,
  userId: string,
): Promise<{ memberships: MembershipDto[]; unreadCount: number }> {
  const [memberships, unreadCount] = await Promise.all([
    prisma.organizationMember.findMany({
      where: { userId },
      select: {
        organizationId: true,
        role: true,
        organization: { select: { name: true, slug: true, isDemoWorkspace: true } },
      },
      orderBy: [{ organization: { name: 'asc' } }, { organizationId: 'asc' }],
    }),
    prisma.notification.count({ where: { userId, readAt: null } }),
  ]);

  return {
    memberships: memberships.map(toMembershipDto),
    unreadCount,
  };
}

async function buildPayload(prisma: PrismaClient, user: User): Promise<AuthPayloadDto> {
  const access = await getAccessData(prisma, user.id);
  return {
    user: toAuthUserDto(user),
    memberships: access.memberships,
    unreadCount: access.unreadCount,
  };
}

interface CreateSessionInput {
  userId: string;
  now: Date;
  familyId?: string;
  familyExpiresAt?: Date;
}

async function createSessionRecord(
  db: Pick<Prisma.TransactionClient, 'refreshToken'>,
  input: CreateSessionInput,
): Promise<IssuedSession & { id: string; familyId: string }> {
  const familyId = input.familyId ?? generateFamilyId();
  const { expiresAt, familyExpiresAt } = computeSessionExpiries(input.now, input.familyExpiresAt);
  const token = generateSessionToken();
  const tokenHash = hashToken(token);
  const id = randomUUID();

  await db.refreshToken.create({
    data: {
      id,
      userId: input.userId,
      tokenHash,
      familyId,
      expiresAt,
      familyExpiresAt,
      createdAt: input.now,
    },
  });

  return { id, token, expiresAt, familyExpiresAt, familyId };
}

async function revokeFamily(prisma: PrismaClient, familyId: string, now: Date): Promise<void> {
  await prisma.refreshToken.updateMany({
    where: { familyId, revokedAt: null },
    data: { revokedAt: now },
  });
}

export interface ActiveSession {
  user: User;
  sessionId: string;
  familyId: string;
  tokenHash: string;
}

export async function resolveActiveSession(
  prisma: PrismaClient,
  rawToken: string | undefined,
): Promise<ActiveSession | undefined> {
  if (!isPlausibleSessionToken(rawToken)) return undefined;

  const tokenHash = hashToken(rawToken);
  const row = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!row) return undefined;
  const now = new Date();
  if (row.revokedAt !== null) return undefined;
  if (row.expiresAt.getTime() <= now.getTime()) return undefined;
  if (row.familyExpiresAt.getTime() <= now.getTime()) return undefined;

  return {
    user: row.user,
    sessionId: row.id,
    familyId: row.familyId,
    tokenHash,
  };
}

export function createAuthService({ prisma, config }: AuthServiceDependencies): AuthService {
  return {
    async register(input: RegisterInput): Promise<AuthResult> {
      const existing = await prisma.user.findUnique({
        where: { email: input.email },
        select: { id: true },
      });
      if (existing) {
        throw new ConflictError(DUPLICATE_EMAIL_MESSAGE);
      }

      const passwordHash = await hashPassword(input.password);
      const now = new Date();

      let result: { user: User; session: IssuedSession };
      try {
        result = await prisma.$transaction(async (tx) => {
          const user = await tx.user.create({
            data: {
              name: input.name,
              email: input.email,
              passwordHash,
              isDemo: false,
            },
          });
          const session = await createSessionRecord(tx, { userId: user.id, now });
          return {
            user,
            session: {
              token: session.token,
              expiresAt: session.expiresAt,
              familyExpiresAt: session.familyExpiresAt,
            },
          };
        });
      } catch (error) {
        if (isPrismaUniqueConstraintError(error)) {
          throw new ConflictError(DUPLICATE_EMAIL_MESSAGE);
        }
        throw error;
      }

      return {
        payload: {
          user: toAuthUserDto(result.user),
          memberships: [],
          unreadCount: 0,
        },
        session: result.session,
      };
    },

    async login(input: LoginInput): Promise<AuthResult> {
      const user = await prisma.user.findUnique({ where: { email: input.email } });

      if (!user || user.isDemo) {
        await verifyPassword(input.password, await getDummyPasswordHash());
        throw new UnauthenticatedError(INVALID_CREDENTIALS_MESSAGE);
      }

      const valid = await verifyPassword(input.password, user.passwordHash);
      if (!valid) {
        throw new UnauthenticatedError(INVALID_CREDENTIALS_MESSAGE);
      }

      const now = new Date();
      const session = await createSessionRecord(prisma, { userId: user.id, now });
      const payload = await buildPayload(prisma, user);

      return {
        payload,
        session: {
          token: session.token,
          expiresAt: session.expiresAt,
          familyExpiresAt: session.familyExpiresAt,
        },
      };
    },

    async demo(): Promise<AuthResult> {
      if (!config.demoModeEnabled) {
        throw new DemoUnavailableError();
      }

      const user = await prisma.user.findFirst({
        where: { isDemo: true },
        orderBy: { createdAt: 'asc' },
      });
      if (!user) {
        throw new DemoUnavailableError();
      }

      const now = new Date();
      const session = await createSessionRecord(prisma, { userId: user.id, now });
      const payload = await buildPayload(prisma, user);

      return {
        payload,
        session: {
          token: session.token,
          expiresAt: session.expiresAt,
          familyExpiresAt: session.familyExpiresAt,
        },
      };
    },

    async refresh(rawToken: string | undefined): Promise<AuthResult> {
      if (!isPlausibleSessionToken(rawToken)) {
        throw new UnauthenticatedError('Session is not valid.');
      }

      const tokenHash = hashToken(rawToken);
      const row = await prisma.refreshToken.findUnique({
        where: { tokenHash },
        include: { user: true },
      });

      if (!row) {
        throw new UnauthenticatedError('Session is not valid.');
      }

      const now = new Date();

      // Presenting an already-rotated or revoked token is reuse: revoke the
      // entire family so a stolen token cannot keep a session alive.
      if (row.revokedAt !== null) {
        await revokeFamily(prisma, row.familyId, now);
        throw new UnauthenticatedError('Session is no longer valid.');
      }

      if (row.familyExpiresAt.getTime() <= now.getTime()) {
        await revokeFamily(prisma, row.familyId, now);
        throw new UnauthenticatedError('Session has expired.');
      }

      if (row.expiresAt.getTime() <= now.getTime()) {
        await prisma.refreshToken.updateMany({
          where: { id: row.id, revokedAt: null },
          data: { revokedAt: now },
        });
        throw new UnauthenticatedError('Session has expired.');
      }

      const newId = randomUUID();
      const newToken = generateSessionToken();
      const newTokenHash = hashToken(newToken);
      const { expiresAt, familyExpiresAt } = computeSessionExpiries(now, row.familyExpiresAt);

      try {
        await prisma.$transaction(async (tx) => {
          await tx.refreshToken.create({
            data: {
              id: newId,
              userId: row.userId,
              tokenHash: newTokenHash,
              familyId: row.familyId,
              expiresAt,
              familyExpiresAt,
              createdAt: now,
            },
          });

          const updated = await tx.refreshToken.updateMany({
            where: { id: row.id, revokedAt: null },
            data: {
              revokedAt: now,
              lastUsedAt: now,
              replacedById: newId,
            },
          });

          if (updated.count !== 1) {
            throw new ConcurrentRotationError();
          }
        });
      } catch (error) {
        if (error instanceof ConcurrentRotationError) {
          await revokeFamily(prisma, row.familyId, now);
          throw new UnauthenticatedError('Session is no longer valid.');
        }
        throw error;
      }

      const payload = await buildPayload(prisma, row.user);

      return {
        payload,
        session: {
          token: newToken,
          expiresAt,
          familyExpiresAt,
        },
      };
    },

    async logout(rawToken: string | undefined): Promise<void> {
      if (!isPlausibleSessionToken(rawToken)) return;

      const row = await prisma.refreshToken.findUnique({
        where: { tokenHash: hashToken(rawToken) },
        select: { familyId: true },
      });
      if (!row) return;

      await revokeFamily(prisma, row.familyId, new Date());
    },

    async getPayload(user: User): Promise<AuthPayloadDto> {
      return buildPayload(prisma, user);
    },

    async updateProfile(userId: string, input: UpdateMeInput): Promise<AuthPayloadDto> {
      const user = await prisma.user.update({
        where: { id: userId },
        data: { name: input.name },
      });
      return buildPayload(prisma, user);
    },
  };
}
