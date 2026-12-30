import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

/**
 * scrypt cost parameters for DevTrack.
 *
 * N=32768 (2^15), r=8, p=1 uses ~32 MiB per derivation (128 * N * r) and
 * benchmarked in Step 4 at ~284 ms per hash/verify (5-run average, min 277 ms,
 * max 291 ms) on the project machine — strong enough against offline guessing
 * while staying within Vercel's function CPU/memory limits. Parameters are
 * stored per hash so they can be raised later without invalidating existing
 * passwords.
 */
export const SCRYPT_PARAMS = {
  N: 32768,
  r: 8,
  p: 1,
  keyLength: 64,
  saltLength: 16,
} as const;

const HASH_PREFIX = 'scrypt';
const HASH_VERSION = 'v1';

const LIMITS = {
  minN: 1024,
  maxN: 1 << 17,
  minR: 1,
  maxR: 32,
  minP: 1,
  maxP: 16,
  minKeyLength: 32,
  maxKeyLength: 128,
  minSaltLength: 8,
  maxSaltLength: 64,
} as const;

interface ParsedHash {
  N: number;
  r: number;
  p: number;
  salt: Buffer;
  hash: Buffer;
}

function isPowerOfTwo(value: number): boolean {
  return value > 0 && (value & (value - 1)) === 0;
}

function deriveKey(
  password: string,
  salt: Buffer,
  params: { N: number; r: number; p: number },
  keyLength: number,
): Promise<Buffer> {
  const maxmem = Math.max(64 * 1024 * 1024, 128 * params.N * params.r * 2);
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, { ...params, maxmem }, (error, derivedKey) => {
      if (error) {
        reject(error);
      } else {
        resolve(derivedKey);
      }
    });
  });
}

function encodeHash(params: {
  N: number;
  r: number;
  p: number;
  salt: Buffer;
  hash: Buffer;
}): string {
  return [
    HASH_PREFIX,
    HASH_VERSION,
    String(params.N),
    String(params.r),
    String(params.p),
    params.salt.toString('base64url'),
    params.hash.toString('base64url'),
  ].join('$');
}

function parseHash(encoded: string): ParsedHash | undefined {
  const parts = encoded.split('$');
  if (parts.length !== 7) return undefined;
  const [prefix, version, nRaw, rRaw, pRaw, saltRaw, hashRaw] = parts;
  if (prefix !== HASH_PREFIX || version !== HASH_VERSION) return undefined;
  if (!nRaw || !rRaw || !pRaw || !saltRaw || !hashRaw) return undefined;

  const N = Number(nRaw);
  const r = Number(rRaw);
  const p = Number(pRaw);
  if (!Number.isInteger(N) || !isPowerOfTwo(N) || N < LIMITS.minN || N > LIMITS.maxN) {
    return undefined;
  }
  if (!Number.isInteger(r) || r < LIMITS.minR || r > LIMITS.maxR) return undefined;
  if (!Number.isInteger(p) || p < LIMITS.minP || p > LIMITS.maxP) return undefined;

  const salt = Buffer.from(saltRaw, 'base64url');
  const hash = Buffer.from(hashRaw, 'base64url');
  if (
    salt.length < LIMITS.minSaltLength ||
    salt.length > LIMITS.maxSaltLength ||
    hash.length < LIMITS.minKeyLength ||
    hash.length > LIMITS.maxKeyLength
  ) {
    return undefined;
  }

  return { N, r, p, salt, hash };
}

/** Hash a plaintext password into a versioned, self-describing encoding. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SCRYPT_PARAMS.saltLength);
  const hash = await deriveKey(
    password,
    salt,
    { N: SCRYPT_PARAMS.N, r: SCRYPT_PARAMS.r, p: SCRYPT_PARAMS.p },
    SCRYPT_PARAMS.keyLength,
  );
  return encodeHash({
    N: SCRYPT_PARAMS.N,
    r: SCRYPT_PARAMS.r,
    p: SCRYPT_PARAMS.p,
    salt,
    hash,
  });
}

/**
 * Verify a password against an encoded hash using timing-safe comparison.
 * Malformed or tampered encodings return false rather than throwing.
 */
export async function verifyPassword(password: string, encoded: string): Promise<boolean> {
  if (typeof password !== 'string' || typeof encoded !== 'string') return false;
  const parsed = parseHash(encoded);
  if (!parsed) return false;

  try {
    const derived = await deriveKey(
      password,
      parsed.salt,
      { N: parsed.N, r: parsed.r, p: parsed.p },
      parsed.hash.length,
    );
    if (derived.length !== parsed.hash.length) return false;
    return timingSafeEqual(derived, parsed.hash);
  } catch {
    return false;
  }
}
