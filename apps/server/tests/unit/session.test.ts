import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  SESSION_COOKIE_PATH,
  SESSION_FAMILY_TTL_MS,
  SESSION_TTL_MS,
  buildSessionCookieOptions,
  computeSessionExpiries,
  sessionCookieMaxAgeSeconds,
} from '../../src/lib/session.js';
import {
  generateFamilyId,
  generateSessionToken,
  hashToken,
  isPlausibleSessionToken,
} from '../../src/lib/tokens.js';

describe('session tokens', () => {
  it('generates 256-bit opaque tokens and hashes them with SHA-256', () => {
    const token = generateSessionToken();
    expect(token).toHaveLength(43);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(isPlausibleSessionToken(token)).toBe(true);

    const second = generateSessionToken();
    expect(second).not.toBe(token);

    expect(hashToken(token)).toBe(createHash('sha256').update(token).digest('hex'));
    expect(hashToken(token)).toHaveLength(64);
    expect(hashToken(token)).not.toContain(token);
    expect(generateFamilyId()).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('rejects missing or malformed tokens before any database lookup', () => {
    expect(isPlausibleSessionToken(undefined)).toBe(false);
    expect(isPlausibleSessionToken('')).toBe(false);
    expect(isPlausibleSessionToken('short')).toBe(false);
    expect(isPlausibleSessionToken('a'.repeat(31))).toBe(false);
    expect(isPlausibleSessionToken('a'.repeat(32))).toBe(true);
    expect(isPlausibleSessionToken('has spaces inside the token')).toBe(false);
    expect(isPlausibleSessionToken('a'.repeat(129))).toBe(false);
  });
});

describe('session lifetime config', () => {
  it('slides expiry by 7 days and caps a family at 30 days', () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    const fresh = computeSessionExpiries(now);
    expect(fresh.expiresAt.getTime() - now.getTime()).toBe(SESSION_TTL_MS);
    expect(fresh.familyExpiresAt.getTime() - now.getTime()).toBe(SESSION_FAMILY_TTL_MS);

    const nearlyExpiredFamily = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000);
    const capped = computeSessionExpiries(now, nearlyExpiredFamily);
    expect(capped.expiresAt.getTime()).toBe(nearlyExpiredFamily.getTime());
    expect(capped.familyExpiresAt.getTime()).toBe(nearlyExpiredFamily.getTime());
  });

  it('builds secure cookie attributes with host-only scope at /api', () => {
    const development = buildSessionCookieOptions({
      sessionCookieName: 'devtrack_session',
      isProduction: false,
    });
    expect(development).toEqual({
      httpOnly: true,
      secure: false,
      sameSite: 'lax',
      path: SESSION_COOKIE_PATH,
    });
    expect(development).not.toHaveProperty('domain');

    const production = buildSessionCookieOptions({
      sessionCookieName: 'devtrack_session',
      isProduction: true,
    });
    expect(production.secure).toBe(true);
    expect(production.path).toBe('/api');
  });

  it('computes Max-Age in seconds from the sliding expiry', () => {
    const now = new Date('2026-01-01T00:00:00.000Z');
    expect(sessionCookieMaxAgeSeconds(new Date(now.getTime() + 7 * 24 * 3600 * 1000), now)).toBe(
      604_800,
    );
    expect(sessionCookieMaxAgeSeconds(new Date(now.getTime() - 1000), now)).toBe(0);
    expect(sessionCookieMaxAgeSeconds(new Date(now.getTime() + 2500), now)).toBe(2);
  });
});
