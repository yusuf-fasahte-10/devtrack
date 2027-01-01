import { randomUUID } from 'node:crypto';
import cookieParser from 'cookie-parser';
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
import { env, type AppConfig } from './config/env.js';
import type { PrismaClient } from './generated/prisma/client.js';
import { AppError } from './lib/errors.js';
import { createLogger } from './lib/logger.js';
import {
  checkDatabase as defaultCheckDatabase,
  getPrisma as defaultGetPrisma,
} from './lib/prisma.js';
import { mapPrismaError } from './lib/prisma-errors.js';
import { createCorsMiddleware, createOriginCheckMiddleware } from './middleware/security.js';
import { createAuthRouter } from './routes/auth.routes.js';
import { createCommentRouter } from './routes/comment.routes.js';
import { createIssueRouter } from './routes/issue.routes.js';
import { createLabelRouter } from './routes/label.routes.js';
import { createNotificationRouter } from './routes/notification.routes.js';
import { createOrganizationRouter } from './routes/organization.routes.js';
import { createProjectRouter } from './routes/project.routes.js';
import { createSprintRouter } from './routes/sprint.routes.js';
import { createAuthService, type AuthService } from './services/auth.service.js';
import { createCommentService, type CommentService } from './services/comment.service.js';
import { createIssueService, type IssueService } from './services/issue.service.js';
import { createLabelService, type LabelService } from './services/label.service.js';
import {
  createNotificationService,
  type NotificationService,
} from './services/notification.service.js';
import {
  createOrganizationService,
  type OrganizationService,
} from './services/organization.service.js';
import { createProjectService, type ProjectService } from './services/project.service.js';
import { createSprintService, type SprintService } from './services/sprint.service.js';

export interface AppDependencies {
  /** Readiness probe. Injectable so tests (and local checks) avoid a real DB when needed. */
  checkDatabase?: () => Promise<void>;
  logger?: Logger;
  /** Hard ceiling for the readiness probe so a stalled database returns 503 promptly. */
  readinessTimeoutMs?: number;
  /** Runtime configuration; defaults to parsed environment variables. */
  config?: AppConfig;
  /** Prisma client factory; integration tests inject the dedicated test client. */
  getPrisma?: () => PrismaClient;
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

interface BodyParserClientError {
  status: number;
  code: string;
  message: string;
  fieldError: string;
}

function getBodyParserClientError(error: unknown): BodyParserClientError | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const candidate = error as { type?: unknown; status?: unknown };
  if (candidate.type === 'entity.parse.failed' && candidate.status === 400) {
    return {
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Request body is not valid JSON.',
      fieldError: 'Invalid JSON body.',
    };
  }
  if (candidate.type === 'entity.too.large' && candidate.status === 413) {
    return {
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
      message: 'Request body is too large.',
      fieldError: 'Request body exceeds the size limit.',
    };
  }
  if (candidate.type === 'encoding.unsupported' && candidate.status === 415) {
    return {
      status: 415,
      code: 'VALIDATION_ERROR',
      message: 'Unsupported request body encoding.',
      fieldError: 'Unsupported request body encoding.',
    };
  }
  return undefined;
}

export function createApp(deps: AppDependencies = {}): express.Express {
  const logger = deps.logger ?? createLogger(env.logLevel);
  const config = deps.config ?? env;
  const checkDatabase = deps.checkDatabase ?? defaultCheckDatabase;
  const getPrismaClient = deps.getPrisma ?? defaultGetPrisma;
  const readinessTimeoutMs = deps.readinessTimeoutMs ?? DEFAULT_READINESS_TIMEOUT_MS;

  let authService: AuthService | undefined;
  const getAuthService = (): AuthService => {
    if (!authService) {
      authService = createAuthService({ prisma: getPrismaClient(), config });
    }
    return authService;
  };

  let organizationService: OrganizationService | undefined;
  const getOrganizationService = (): OrganizationService => {
    if (!organizationService) {
      organizationService = createOrganizationService({ prisma: getPrismaClient() });
    }
    return organizationService;
  };

  let projectService: ProjectService | undefined;
  const getProjectService = (): ProjectService => {
    if (!projectService) {
      projectService = createProjectService({ prisma: getPrismaClient() });
    }
    return projectService;
  };

  let labelService: LabelService | undefined;
  const getLabelService = (): LabelService => {
    if (!labelService) {
      labelService = createLabelService({ prisma: getPrismaClient() });
    }
    return labelService;
  };

  let issueService: IssueService | undefined;
  const getIssueService = (): IssueService => {
    if (!issueService) {
      issueService = createIssueService({ prisma: getPrismaClient() });
    }
    return issueService;
  };

  let commentService: CommentService | undefined;
  const getCommentService = (): CommentService => {
    if (!commentService) {
      commentService = createCommentService({ prisma: getPrismaClient() });
    }
    return commentService;
  };

  let notificationService: NotificationService | undefined;
  const getNotificationService = (): NotificationService => {
    if (!notificationService) {
      notificationService = createNotificationService({ prisma: getPrismaClient() });
    }
    return notificationService;
  };

  let sprintService: SprintService | undefined;
  const getSprintService = (): SprintService => {
    if (!sprintService) {
      sprintService = createSprintService({ prisma: getPrismaClient() });
    }
    return sprintService;
  };

  const app = express();
  app.disable('x-powered-by');
  // Vercel terminates TLS at a single edge proxy; trust exactly one hop so
  // req.ip reflects the client address from X-Forwarded-For for rate limits.
  app.set('trust proxy', config.trustProxy);
  app.use(helmet());
  app.use(requestContext(logger));
  app.use(createCorsMiddleware(config));
  app.use(createOriginCheckMiddleware(config));
  app.use(cookieParser());
  app.use(express.json({ limit: config.bodyLimit }));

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

  app.use(
    '/api/auth',
    createAuthRouter({
      getService: getAuthService,
      getPrisma: getPrismaClient,
      config,
    }),
  );

  app.use(
    '/api/organizations',
    createOrganizationRouter({
      getService: getOrganizationService,
      getPrisma: getPrismaClient,
      config,
    }),
  );

  app.use(
    '/api',
    createLabelRouter({
      getService: getLabelService,
      getPrisma: getPrismaClient,
      config,
    }),
  );

  app.use(
    '/api',
    createCommentRouter({
      getService: getCommentService,
      getPrisma: getPrismaClient,
      config,
    }),
  );

  app.use(
    '/api',
    createIssueRouter({
      getService: getIssueService,
      getPrisma: getPrismaClient,
      config,
    }),
  );

  app.use(
    '/api/notifications',
    createNotificationRouter({
      getService: getNotificationService,
      getPrisma: getPrismaClient,
      config,
    }),
  );

  app.use(
    '/api',
    createSprintRouter({
      getService: getSprintService,
      getPrisma: getPrismaClient,
      config,
    }),
  );

  app.use(
    '/api/projects',
    createProjectRouter({
      getService: getProjectService,
      getPrisma: getPrismaClient,
      config,
    }),
  );

  app.use((_req: Request, _res: Response, next: NextFunction) => {
    next(new AppError(404, 'NOT_FOUND', 'Resource not found.'));
  });

  const sendAppError = (res: Response, requestId: string | undefined, error: AppError): void => {
    if (error.headers) {
      for (const [name, value] of Object.entries(error.headers)) {
        res.setHeader(name, value);
      }
    }
    res.status(error.status).json({
      error: {
        code: error.code,
        message: error.message,
        ...(error.details ? { details: error.details } : {}),
        requestId,
      },
    });
  };

  const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }

    const requestId = res.locals.requestId as string | undefined;

    if (error instanceof AppError) {
      sendAppError(res, requestId, error);
      return;
    }

    const bodyParserError = getBodyParserClientError(error);
    if (bodyParserError) {
      res.status(bodyParserError.status).json({
        error: {
          code: bodyParserError.code,
          message: bodyParserError.message,
          details: { fieldErrors: { body: [bodyParserError.fieldError] } },
          requestId,
        },
      });
      return;
    }

    const mapped = mapPrismaError(error);
    if (mapped) {
      sendAppError(res, requestId, mapped);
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
