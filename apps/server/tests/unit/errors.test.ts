import { describe, expect, it } from 'vitest';
import {
  AppError,
  BusinessRuleError,
  ConflictError,
  DemoUnavailableError,
  InvalidTransitionError,
  NotFoundError,
  RateLimitedError,
  ServiceUnavailableError,
  ValidationError,
} from '../../src/lib/errors.js';
import { mapPrismaError } from '../../src/lib/prisma-errors.js';

function prismaKnown(code: string): Error {
  return Object.assign(new Error(`prisma ${code}`), {
    name: 'PrismaClientKnownRequestError',
    code,
  });
}

describe('AppError classes', () => {
  it('map to documented status codes and error codes', () => {
    const validation = new ValidationError('Bad input.', { fieldErrors: { name: ['Required'] } });
    expect(validation).toBeInstanceOf(AppError);
    expect(validation).toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Bad input.',
      details: { fieldErrors: { name: ['Required'] } },
    });

    expect(new ConflictError()).toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(new BusinessRuleError('last owner')).toMatchObject({
      status: 422,
      code: 'BUSINESS_RULE',
      message: 'last owner',
    });
    expect(new NotFoundError()).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(new InvalidTransitionError('TODO', 'DONE', ['BACKLOG', 'IN_PROGRESS'])).toMatchObject({
      status: 422,
      code: 'INVALID_TRANSITION',
      message: 'Cannot move an issue from TODO to DONE.',
      details: { from: 'TODO', to: 'DONE', allowed: ['BACKLOG', 'IN_PROGRESS'] },
    });
    expect(new DemoUnavailableError()).toMatchObject({ status: 503, code: 'DEMO_UNAVAILABLE' });
    expect(new ServiceUnavailableError()).toMatchObject({
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
    });
  });

  it('rate limit error carries retry-after header and details', () => {
    const error = new RateLimitedError(42);
    expect(error.status).toBe(429);
    expect(error.code).toBe('RATE_LIMITED');
    expect(error.details).toEqual({ retryAfterSeconds: 42 });
    expect(error.headers).toEqual({ 'Retry-After': '42' });
  });
});

describe('Prisma error mapping', () => {
  it('maps uniqueness, missing-record and connectivity failures', () => {
    expect(mapPrismaError(prismaKnown('P2002'))).toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });
    expect(mapPrismaError(prismaKnown('P2025'))).toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
    expect(mapPrismaError(prismaKnown('P2003'))).toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });
    expect(mapPrismaError(prismaKnown('P2000'))).toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });
    expect(mapPrismaError(prismaKnown('P1001'))).toMatchObject({
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
    });
    expect(mapPrismaError(prismaKnown('P2024'))).toMatchObject({
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
    });
  });

  it('maps initialization errors and leaves unknown errors unmapped', () => {
    const initError = Object.assign(new Error('cannot connect'), {
      name: 'PrismaClientInitializationError',
    });
    expect(mapPrismaError(initError)).toMatchObject({
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
    });

    expect(mapPrismaError(new Error('boom'))).toBeUndefined();
    expect(mapPrismaError(null)).toBeUndefined();
    expect(mapPrismaError(prismaKnown('P9999'))).toBeUndefined();
  });
});
