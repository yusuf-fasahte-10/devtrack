import { Prisma } from '../generated/prisma/client.js';
import type { AppError } from './errors.js';
import {
  ConflictError,
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
} from './errors.js';

interface ErrorLike {
  name?: string;
  code?: string;
}

function isErrorLike(value: unknown): value is ErrorLike {
  return typeof value === 'object' && value !== null;
}

export function isPrismaKnownError(error: unknown, code?: string): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return code === undefined || error.code === code;
  }
  return (
    isErrorLike(error) &&
    error.name === 'PrismaClientKnownRequestError' &&
    typeof error.code === 'string' &&
    (code === undefined || error.code === code)
  );
}

export function isPrismaUniqueConstraintError(error: unknown): boolean {
  return isPrismaKnownError(error, 'P2002');
}

/**
 * Translate common Prisma failures into safe API errors. Unknown errors return
 * undefined and are handled as sanitized 500 responses.
 */
export function mapPrismaError(error: unknown): AppError | undefined {
  if (isPrismaKnownError(error)) {
    const code = (error as ErrorLike).code;
    switch (code) {
      case 'P2002':
        return new ConflictError('A record with this value already exists.');
      case 'P2025':
        return new NotFoundError();
      case 'P2003':
        return new ConflictError('This operation conflicts with related records.');
      case 'P2000':
        return new ValidationError('A value is too long for its field.', {
          fieldErrors: { _root: ['A value is too long for its field.'] },
        });
      case 'P1001':
      case 'P1002':
      case 'P1008':
      case 'P1017':
      case 'P2024':
        return new ServiceUnavailableError();
      default:
        return undefined;
    }
  }

  if (
    error instanceof Prisma.PrismaClientInitializationError ||
    (isErrorLike(error) && error.name === 'PrismaClientInitializationError')
  ) {
    return new ServiceUnavailableError();
  }

  return undefined;
}
