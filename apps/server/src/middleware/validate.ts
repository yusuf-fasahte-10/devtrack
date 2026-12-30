import type { RequestHandler } from 'express';
import { ZodError, type ZodType } from 'zod';
import { ValidationError } from '../lib/errors.js';

export interface ValidationSchemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

export function formatValidationDetails(error: ZodError): {
  fieldErrors: Record<string, string[]>;
} {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const path = issue.path.length > 0 ? issue.path.map(String).join('.') : '_root';
    const messages = fieldErrors[path] ?? (fieldErrors[path] = []);
    messages.push(issue.message);
  }
  return { fieldErrors };
}

/**
 * Validate and replace request input with the parsed Zod result. Unknown
 * fields are rejected by strict schemas; failed validation never reaches the
 * service layer.
 */
export function validate(schemas: ValidationSchemas): RequestHandler {
  return (req, _res, next) => {
    try {
      if (schemas.params) {
        req.params = schemas.params.parse(req.params) as typeof req.params;
      }
      if (schemas.query) {
        const parsed: unknown = schemas.query.parse(req.query);
        Object.defineProperty(req, 'query', {
          value: parsed,
          writable: true,
          configurable: true,
          enumerable: true,
        });
      }
      if (schemas.body) {
        req.body = schemas.body.parse(req.body ?? {});
      }
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        next(new ValidationError('Validation failed.', formatValidationDetails(error)));
        return;
      }
      next(error);
    }
  };
}
