import { describe, expect, it } from 'vitest';
import { SCRYPT_PARAMS, hashPassword, verifyPassword } from '../../src/lib/password.js';

describe('password hashing', () => {
  it('produces a versioned scrypt encoding with a unique per-password salt', async () => {
    const first = await hashPassword('CorrectHorse1');
    const second = await hashPassword('CorrectHorse1');

    expect(first).toMatch(/^scrypt\$v1\$\d+\$\d+\$\d+\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
    const parts = first.split('$');
    expect(parts[1]).toBe('v1');
    expect(parts[2]).toBe(String(SCRYPT_PARAMS.N));
    expect(parts[3]).toBe(String(SCRYPT_PARAMS.r));
    expect(parts[4]).toBe(String(SCRYPT_PARAMS.p));
    expect(first).not.toBe(second);
    expect(parts[5]).not.toBe(second.split('$')[5]);
  });

  it('verifies the correct password and rejects a wrong one', async () => {
    const encoded = await hashPassword('CorrectHorse1');

    await expect(verifyPassword('CorrectHorse1', encoded)).resolves.toBe(true);
    await expect(verifyPassword('correcthorse1', encoded)).resolves.toBe(false);
    await expect(verifyPassword('CorrectHorse2', encoded)).resolves.toBe(false);
    await expect(verifyPassword('', encoded)).resolves.toBe(false);
  });

  it('returns false (never throws) for tampered or malformed hashes', async () => {
    const encoded = await hashPassword('CorrectHorse1');
    const parts = encoded.split('$');
    const hashPart = parts[6] ?? '';
    const flippedChar = hashPart[0] === 'A' ? 'B' : 'A';
    const tamperedHash = [...parts.slice(0, 6), flippedChar + hashPart.slice(1)].join('$');
    const tamperedSalt = [...parts.slice(0, 5), 'AAAAAAAAAAAAAAAAAAAAAA', parts[6]].join('$');

    await expect(verifyPassword('CorrectHorse1', tamperedHash)).resolves.toBe(false);
    await expect(verifyPassword('CorrectHorse1', tamperedSalt)).resolves.toBe(false);
    await expect(verifyPassword('CorrectHorse1', '')).resolves.toBe(false);
    await expect(verifyPassword('CorrectHorse1', 'scrypt$test')).resolves.toBe(false);
    await expect(verifyPassword('CorrectHorse1', 'bcrypt$v1$32768$8$1$a$b')).resolves.toBe(false);
    await expect(verifyPassword('CorrectHorse1', 'scrypt$v2$32768$8$1$a$b')).resolves.toBe(false);
    await expect(
      verifyPassword('CorrectHorse1', 'scrypt$v1$1000$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAA'),
    ).resolves.toBe(false);
    await expect(verifyPassword('CorrectHorse1', 'scrypt$v1$32768$8$1$short$AAAA')).resolves.toBe(
      false,
    );
  });
});
