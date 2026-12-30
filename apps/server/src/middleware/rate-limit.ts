import type { Request, RequestHandler } from 'express';
import type { PrismaClient } from '../generated/prisma/client.js';
import { RateLimitedError } from '../lib/errors.js';
import { hashToken } from '../lib/tokens.js';
import { asyncHandler } from './async-handler.js';

export interface RateLimitResult {
  count: number;
  retryAfterSeconds: number;
}

/**
 * DB-backed fixed-window limiter. Only hashed identifiers (IP/email) are
 * stored: the key is `v1:<scope>:<sha256(identifier)>`. The upsert resets an
 * expired window and increments otherwise in a single atomic statement, so
 * concurrent serverless invocations share the same counter.
 */
export function hashRateLimitKey(scope: string, identifier: string): string {
  return `v1:${scope}:${hashToken(identifier)}`;
}

export async function consumeRateLimit(
  prisma: PrismaClient,
  key: string,
  windowMs: number,
): Promise<RateLimitResult> {
  const rows = await prisma.$queryRaw<RateLimitResult[]>`
    INSERT INTO "RateLimitBucket" ("key", "count", "resetAt")
    VALUES (${key}, 1, NOW() + (${windowMs}::double precision * INTERVAL '1 millisecond'))
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE
        WHEN "RateLimitBucket"."resetAt" <= NOW() THEN 1
        ELSE "RateLimitBucket"."count" + 1
      END,
      "resetAt" = CASE
        WHEN "RateLimitBucket"."resetAt" <= NOW()
          THEN NOW() + (${windowMs}::double precision * INTERVAL '1 millisecond')
        ELSE "RateLimitBucket"."resetAt"
      END
    RETURNING
      "count"::int AS "count",
      GREATEST(1, CEIL(EXTRACT(EPOCH FROM ("resetAt" - NOW()))))::int AS "retryAfterSeconds"
  `;

  const row = rows[0];
  if (!row) {
    throw new Error('Rate limit upsert returned no row.');
  }
  return row;
}

export function getClientIp(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? 'unknown';
}

export interface RateLimitMiddlewareOptions {
  getPrisma: () => PrismaClient;
  windowMs: number;
  scope: string;
  limit: number;
  key: (req: Request) => string;
}

export function rateLimit(options: RateLimitMiddlewareOptions): RequestHandler {
  return asyncHandler(async (req, _res, next) => {
    const bucketKey = hashRateLimitKey(options.scope, options.key(req));
    const result = await consumeRateLimit(options.getPrisma(), bucketKey, options.windowMs);
    if (result.count > options.limit) {
      throw new RateLimitedError(result.retryAfterSeconds);
    }
    next();
  });
}
