import { describe, expect, it } from 'vitest';
import { loginSchema, registerSchema, updateMeSchema } from '@devtrack/shared/auth';
import { ZodError } from 'zod';
import { formatValidationDetails } from '../../src/middleware/validate.js';

describe('shared auth schemas', () => {
  it('normalizes email and trims name during registration', () => {
    const parsed = registerSchema.parse({
      name: '  Ada Lovelace  ',
      email: '  Ada.Lovelace@Example.COM ',
      password: 'CorrectHorse1',
    });
    expect(parsed).toEqual({
      name: 'Ada Lovelace',
      email: 'ada.lovelace@example.com',
      password: 'CorrectHorse1',
    });
  });

  it('accepts an optional organizationName but rejects unknown fields', () => {
    expect(
      registerSchema.parse({
        name: 'Ada',
        email: 'ada@example.com',
        password: 'CorrectHorse1',
        organizationName: '  Analysis Engines ',
      }).organizationName,
    ).toBe('Analysis Engines');

    expect(() =>
      registerSchema.parse({
        name: 'Ada',
        email: 'ada@example.com',
        password: 'CorrectHorse1',
        role: 'OWNER',
      }),
    ).toThrow(ZodError);
    expect(() =>
      registerSchema.parse({
        name: 'Ada',
        email: 'ada@example.com',
        password: 'CorrectHorse1',
        organizationName: '',
      }),
    ).toThrow(ZodError);
  });

  it('enforces email, name and password rules', () => {
    const base = { name: 'Ada', email: 'ada@example.com', password: 'CorrectHorse1' };
    expect(() => registerSchema.parse({ ...base, name: '   ' })).toThrow(ZodError);
    expect(() => registerSchema.parse({ ...base, name: 'a'.repeat(101) })).toThrow(ZodError);
    expect(() => registerSchema.parse({ ...base, email: 'not-an-email' })).toThrow(ZodError);
    expect(() => registerSchema.parse({ ...base, password: 'Abcdef1' })).toThrow(ZodError);
    expect(() => registerSchema.parse({ ...base, password: 'abcdefgh' })).toThrow(ZodError);
    expect(() => registerSchema.parse({ ...base, password: '12345678' })).toThrow(ZodError);
    expect(() => registerSchema.parse({ ...base, password: 'Password123' })).toThrow(ZodError);
    expect(() => registerSchema.parse({ ...base, password: 'a1'.repeat(37) })).toThrow(ZodError);
  });

  it('validates login and profile update payloads strictly', () => {
    expect(loginSchema.parse({ email: ' ADA@Example.com ', password: 'x' })).toEqual({
      email: 'ada@example.com',
      password: 'x',
    });
    expect(() => loginSchema.parse({ email: 'ada@example.com', password: '' })).toThrow(ZodError);
    expect(() =>
      loginSchema.parse({ email: 'ada@example.com', password: 'x', name: 'Ada' }),
    ).toThrow(ZodError);

    expect(updateMeSchema.parse({ name: '  Grace Hopper ' })).toEqual({ name: 'Grace Hopper' });
    expect(() => updateMeSchema.parse({})).toThrow(ZodError);
    expect(() => updateMeSchema.parse({ name: '' })).toThrow(ZodError);
    expect(() => updateMeSchema.parse({ name: 'Grace', email: 'grace@example.com' })).toThrow(
      ZodError,
    );
  });

  it('formats Zod issues into fieldErrors details', () => {
    const result = registerSchema.safeParse({
      name: '',
      email: 'bad',
      password: 'short',
      role: 'OWNER',
    });
    expect(result.success).toBe(false);
    if (result.success) return;
    const details = formatValidationDetails(result.error);
    expect(details.fieldErrors.name?.length).toBeGreaterThan(0);
    expect(details.fieldErrors.email?.length).toBeGreaterThan(0);
    expect(details.fieldErrors.password?.length).toBeGreaterThan(0);
    expect(details.fieldErrors._root?.join(' ')).toContain('role');
  });
});
