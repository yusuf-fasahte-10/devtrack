import { Router, type Request, type Response } from 'express';
import {
  loginSchema,
  registerSchema,
  updateMeSchema,
  type LoginInput,
  type RegisterInput,
  type UpdateMeInput,
} from '@devtrack/shared/auth';
import type { AppConfig } from '../config/env.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import { buildSessionCookieOptions, sessionCookieMaxAgeSeconds } from '../lib/session.js';
import { asyncHandler } from '../middleware/async-handler.js';
import { getAuthContext, readSessionCookie, requireAuth } from '../middleware/auth.js';
import { getClientIp, rateLimit } from '../middleware/rate-limit.js';
import { validate } from '../middleware/validate.js';
import type { AuthService, IssuedSession } from '../services/auth.service.js';

export interface AuthRouterDependencies {
  getService: () => AuthService;
  getPrisma: () => PrismaClient;
  config: AppConfig;
}

function setSessionCookie(res: Response, config: AppConfig, session: IssuedSession): void {
  const options = buildSessionCookieOptions({
    sessionCookieName: config.sessionCookieName,
    isProduction: config.isProduction,
  });
  res.cookie(config.sessionCookieName, session.token, {
    ...options,
    maxAge: sessionCookieMaxAgeSeconds(session.expiresAt) * 1000,
  });
}

function clearSessionCookie(res: Response, config: AppConfig): void {
  res.clearCookie(
    config.sessionCookieName,
    buildSessionCookieOptions({
      sessionCookieName: config.sessionCookieName,
      isProduction: config.isProduction,
    }),
  );
}

export function createAuthRouter({
  getService,
  getPrisma,
  config,
}: AuthRouterDependencies): Router {
  const router = Router();

  const limit = (scope: string, max: number) =>
    rateLimit({
      getPrisma,
      windowMs: config.rateLimits.windowMs,
      scope,
      limit: max,
      key: getClientIp,
    });

  router.post(
    '/register',
    limit('auth:register', config.rateLimits.registerMax),
    validate({ body: registerSchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const result = await getService().register(req.body as RegisterInput);
      setSessionCookie(res, config, result.session);
      res.status(201).json({ data: result.payload });
    }),
  );

  router.post(
    '/login',
    limit('auth:login', config.rateLimits.loginMax),
    validate({ body: loginSchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const result = await getService().login(req.body as LoginInput);
      setSessionCookie(res, config, result.session);
      res.status(200).json({ data: result.payload });
    }),
  );

  router.post(
    '/demo',
    limit('auth:demo', config.rateLimits.demoMax),
    asyncHandler(async (_req: Request, res: Response) => {
      const result = await getService().demo();
      setSessionCookie(res, config, result.session);
      res.status(200).json({ data: result.payload });
    }),
  );

  router.post(
    '/refresh',
    limit('auth:refresh', config.rateLimits.refreshMax),
    asyncHandler(async (req: Request, res: Response) => {
      const rawToken = readSessionCookie(req, config.sessionCookieName);
      const result = await getService().refresh(rawToken);
      setSessionCookie(res, config, result.session);
      res.status(200).json({ data: result.payload });
    }),
  );

  router.post(
    '/logout',
    asyncHandler(async (req: Request, res: Response) => {
      const rawToken = readSessionCookie(req, config.sessionCookieName);
      await getService().logout(rawToken);
      clearSessionCookie(res, config);
      res.status(204).end();
    }),
  );

  const auth = requireAuth({ getPrisma, config });

  router.get(
    '/me',
    auth,
    asyncHandler(async (_req: Request, res: Response) => {
      const context = getAuthContext(res);
      const payload = await getService().getPayload(context.user);
      res.status(200).json({ data: payload });
    }),
  );

  router.patch(
    '/me',
    auth,
    validate({ body: updateMeSchema }),
    asyncHandler(async (req: Request, res: Response) => {
      const context = getAuthContext(res);
      const payload = await getService().updateProfile(context.user.id, req.body as UpdateMeInput);
      res.status(200).json({ data: payload });
    }),
  );

  return router;
}
