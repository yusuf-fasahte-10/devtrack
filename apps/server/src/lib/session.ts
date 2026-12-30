import type { CookieOptions } from 'express';

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 day sliding window
export const SESSION_FAMILY_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 day absolute cap
export const SESSION_COOKIE_PATH = '/api';

export interface SessionCookieSettings {
  sessionCookieName: string;
  isProduction: boolean;
}

export interface SessionExpiries {
  expiresAt: Date;
  familyExpiresAt: Date;
}

/**
 * Sliding session expiry clamped to the family's fixed absolute cap.
 * A rotating session can never live longer than familyExpiresAt.
 */
export function computeSessionExpiries(now: Date, familyExpiresAt?: Date): SessionExpiries {
  const cap = familyExpiresAt ?? new Date(now.getTime() + SESSION_FAMILY_TTL_MS);
  const sliding = new Date(now.getTime() + SESSION_TTL_MS);
  const expiresAt = sliding.getTime() < cap.getTime() ? sliding : new Date(cap.getTime());
  return { expiresAt, familyExpiresAt: cap };
}

/**
 * Cookie attributes: HttpOnly always, Secure in production, SameSite=Lax,
 * host-only (no Domain), scoped to /api. Max-Age is added per session.
 */
export function buildSessionCookieOptions(settings: SessionCookieSettings): CookieOptions {
  return {
    httpOnly: true,
    secure: settings.isProduction,
    sameSite: 'lax',
    path: SESSION_COOKIE_PATH,
  };
}

export function sessionCookieMaxAgeSeconds(expiresAt: Date, now: Date = new Date()): number {
  return Math.max(0, Math.floor((expiresAt.getTime() - now.getTime()) / 1000));
}
