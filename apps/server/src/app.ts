import { randomUUID } from 'node:crypto';
import express, {
  type ErrorRequestHandler,
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
} from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { APP_VERSION } from '@devtrack/shared';
import { env } from './config/env.js';
import { AppError } from './lib/errors.js';
import { createLogger } from './lib/logger.js';
import { checkDatabase as defaultCheckDatabase } from './lib/prisma.js';

export interface AppDependencies {
  /** Readiness probe. Injectable so tests (and local checks) avoid a real DB when needed. */
  checkDatabase?: () => Promise<void>;
  logger?: Logger;
  /** Hard ceiling for the readiness probe so a stalled database returns 503 promptly. */
  readinessTimeoutMs?: number;
}

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const DEFAULT_READINESS_TIMEOUT_MS = 5_000;

function getRequestId(req: Request): string {
  const incoming = req.get('x-request-id');
  if (incoming && REQUEST_ID_PATTERN.test(incoming)) {
    return incoming;
  }
  return `req_${randomUUID()}`;
}

function requestContext(logger: Logger): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const requestId = getRequestId(req);
    res.locals.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('Cache-Control', 'no-store');

    const startedAt = process.hrtime.bigint();
    res.on('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
      const logPayload = {
        requestId,
        method: req.method,
        path: req.originalUrl.split('?')[0],
        statusCode: res.statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
      };
      if (res.statusCode >= 500) {
        logger.error(logPayload, 'request completed');
      } else if (res.statusCode >= 400) {
        logger.warn(logPayload, 'request completed');
      } else {
        logger.info(logPayload, 'request completed');
      }
    });

    next();
  };
}

async function withTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Operation timed out')), timeoutMs);
    timer.unref();
  });
  try {
    return await Promise.race([operation, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function getCommit(): string {
  const sha = process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GITHUB_SHA;
  return sha ? sha.slice(0, 7) : 'dev';
}

function isBodyParserClientError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as { type?: unknown; status?: unknown };
  return (
    candidate.status === 400 &&
    (candidate.type === 'entity.parse.failed' ||
      candidate.type === 'entity.too.large' ||
      candidate.type === 'encoding.unsupported')
  );
}

export function createApp(deps: AppDependencies = {}): express.Express {
  const logger = deps.logger ?? createLogger(env.logLevel);
  const checkDatabase = deps.checkDatabase ?? defaultCheckDatabase;
  const readinessTimeoutMs = deps.readinessTimeoutMs ?? DEFAULT_READINESS_TIMEOUT_MS;

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(requestContext(logger));
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.status(200).json({
      data: {
        status: 'ok',
        version: APP_VERSION,
        commit: getCommit(),
        uptimeSeconds: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
      },
    });
  });

  app.get('/api/ready', async (_req: Request, res: Response) => {
    const requestId = res.locals.requestId as string;
    try {
      await withTimeout(checkDatabase(), readinessTimeoutMs);
      res.status(200).json({
        data: {
          status: 'ready',
          checks: { database: 'up' },
        },
      });
    } catch (error) {
      logger.warn(
        {
          requestId,
          errorName: error instanceof Error ? error.name : 'UnknownError',
          errorMessage: error instanceof Error ? error.message : String(error),
        },
        'readiness check failed',
      );
      res.status(503).json({
        error: {
          code: 'SERVICE_UNAVAILABLE',
          message: 'Service is not ready.',
          details: { checks: { database: 'down' } },
          requestId,
        },
      });
    }
  });

  app.use((_req: Request, _res: Response, next: NextFunction) => {
    next(new AppError(404, 'NOT_FOUND', 'Resource not found.'));
  });

  const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }

    const requestId = res.locals.requestId as string | undefined;

    if (error instanceof AppError) {
      res.status(error.status).json({
        error: {
          code: error.code,
          message: error.message,
          ...(error.details ? { details: error.details } : {}),
          requestId,
        },
      });
      return;
    }

    if (isBodyParserClientError(error)) {
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request body is not valid JSON.',
          details: { fieldErrors: { body: ['Invalid JSON body.'] } },
          requestId,
        },
      });
      return;
    }

    logger.error(
      {
        requestId,
        errorName: error instanceof Error ? error.name : 'UnknownError',
        errorMessage: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      },
      'unhandled request error',
    );
    res.status(500).json({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred.',
        requestId,
      },
    });
  };

  app.use(errorHandler);

  return app;
}
