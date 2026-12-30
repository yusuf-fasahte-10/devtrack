import cors from 'cors';
import type { RequestHandler } from 'express';
import type { AppConfig } from '../config/env.js';
import { ForbiddenError } from '../lib/errors.js';

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * CORS with an explicit origin allowlist. Requests without an Origin header
 * (curl, server-to-server, same-origin navigations) are allowed through; the
 * browser still only reads cross-origin responses when the origin is listed.
 */
export function createCorsMiddleware(config: AppConfig): RequestHandler {
  return cors({
    origin(origin, callback) {
      if (!origin || config.appOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id', 'Retry-After'],
    maxAge: 600,
  });
}

/**
 * CSRF posture: same-origin SPA/API, SameSite=Lax cookies, JSON bodies and an
 * Origin check on unsafe methods. Browsers send Origin on cross-origin and
 * same-origin unsafe requests; a present but unlisted Origin is rejected.
 */
export function createOriginCheckMiddleware(config: AppConfig): RequestHandler {
  return (req, _res, next) => {
    if (!UNSAFE_METHODS.has(req.method)) {
      next();
      return;
    }
    const origin = req.get('origin');
    if (origin && !config.appOrigins.includes(origin)) {
      next(new ForbiddenError('Origin is not allowed.'));
      return;
    }
    next();
  };
}
