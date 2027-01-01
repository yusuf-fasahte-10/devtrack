export type ErrorDetails = Record<string, unknown>;

export interface AppErrorOptions {
  details?: ErrorDetails;
  headers?: Record<string, string>;
}

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: ErrorDetails;
  readonly headers?: Record<string, string>;

  constructor(status: number, code: string, message: string, options: AppErrorOptions = {}) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = options.details;
    this.headers = options.headers;
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Validation failed.', details?: ErrorDetails) {
    super(400, 'VALIDATION_ERROR', message, { details });
    this.name = 'ValidationError';
  }
}

export class UnauthenticatedError extends AppError {
  constructor(message = 'Authentication required.') {
    super(401, 'UNAUTHENTICATED', message);
    this.name = 'UnauthenticatedError';
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'You do not have permission to perform this action.') {
    super(403, 'FORBIDDEN', message);
    this.name = 'ForbiddenError';
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found.') {
    super(404, 'NOT_FOUND', message);
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends AppError {
  constructor(message = 'A record with this value already exists.') {
    super(409, 'CONFLICT', message);
    this.name = 'ConflictError';
  }
}

export class ProjectArchivedError extends AppError {
  constructor(message = 'Archived projects are read-only. Restore the project first.') {
    super(409, 'PROJECT_ARCHIVED', message);
    this.name = 'ProjectArchivedError';
  }
}

export class SprintStateInvalidError extends AppError {
  constructor(message = 'Sprint action is invalid for its current state.') {
    super(409, 'SPRINT_STATE_INVALID', message);
    this.name = 'SprintStateInvalidError';
  }
}

export class BusinessRuleError extends AppError {
  constructor(message = 'This action violates a business rule.') {
    super(422, 'BUSINESS_RULE', message);
    this.name = 'BusinessRuleError';
  }
}

export class InvalidTransitionError extends AppError {
  constructor(from: string, to: string, allowed: readonly string[]) {
    super(422, 'INVALID_TRANSITION', `Cannot move an issue from ${from} to ${to}.`, {
      details: { from, to, allowed: [...allowed] },
    });
    this.name = 'InvalidTransitionError';
  }
}

export class RateLimitedError extends AppError {
  constructor(
    readonly retryAfterSeconds: number,
    message = 'Too many requests. Please try again later.',
  ) {
    super(429, 'RATE_LIMITED', message, {
      details: { retryAfterSeconds },
      headers: { 'Retry-After': String(retryAfterSeconds) },
    });
    this.name = 'RateLimitedError';
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(
    message = 'Service is temporarily unavailable.',
    options: AppErrorOptions & { code?: string } = {},
  ) {
    super(503, options.code ?? 'SERVICE_UNAVAILABLE', message, options);
    this.name = 'ServiceUnavailableError';
  }
}

export class DemoUnavailableError extends AppError {
  constructor(message = 'Demo mode is unavailable.') {
    super(503, 'DEMO_UNAVAILABLE', message);
    this.name = 'DemoUnavailableError';
  }
}
