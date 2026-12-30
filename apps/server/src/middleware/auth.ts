import type { Request, RequestHandler, Response } from 'express';
import type { AppConfig } from '../config/env.js';
import type { PrismaClient, User } from '../generated/prisma/client.js';
import { UnauthenticatedError } from '../lib/errors.js';
import { asyncHandler } from './async-handler.js';
import { resolveActiveSession } from '../services/auth.service.js';

export interface AuthContext {
  user: User;
  sessionId: string;
  familyId: string;
  tokenHash: string;
}

export function readSessionCookie(req: Request, cookieName: string): string | undefined {
  const cookies = (req as Request & { cookies?: Record<string, unknown> }).cookies;
  const value = cookies?.[cookieName];
  return typeof value === 'string' ? value : undefined;
}

export function getAuthContext(res: Response): AuthContext {
  const auth = res.locals.auth as AuthContext | undefined;
  if (!auth) {
    throw new Error('Authenticated route is missing auth context.');
  }
  return auth;
}

export function requireAuth(options: {
  getPrisma: () => PrismaClient;
  config: AppConfig;
}): RequestHandler {
  return asyncHandler(async (req, res, next) => {
    const rawToken = readSessionCookie(req, options.config.sessionCookieName);
    const auth = await resolveActiveSession(options.getPrisma(), rawToken);
    if (!auth) {
      throw new UnauthenticatedError('Authentication required.');
    }
    res.locals.auth = auth;
    next();
  });
}
