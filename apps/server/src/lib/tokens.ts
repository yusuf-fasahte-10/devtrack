import { createHash, randomBytes, randomUUID } from 'node:crypto';

/** 256 bits of entropy, base64url-encoded (43 characters). */
export const SESSION_TOKEN_BYTES = 32;

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

export function generateSessionToken(): string {
  return randomBytes(SESSION_TOKEN_BYTES).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function generateFamilyId(): string {
  return randomUUID();
}

/** Cheap shape check before hitting the database with a cookie value. */
export function isPlausibleSessionToken(token: unknown): token is string {
  return typeof token === 'string' && TOKEN_PATTERN.test(token);
}
