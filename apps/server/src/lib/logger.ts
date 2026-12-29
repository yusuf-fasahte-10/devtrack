import pino, { type Logger } from 'pino';

const REDACT_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'res.headers["set-cookie"]',
  'password',
  'token',
  'tokenHash',
  'DATABASE_URL',
  'DIRECT_URL',
];

export function createLogger(level = 'info'): Logger {
  return pino({
    level,
    base: {
      service: 'devtrack-api',
      env: process.env.NODE_ENV ?? 'development',
    },
    redact: {
      paths: REDACT_PATHS,
      censor: '[redacted]',
    },
  });
}
