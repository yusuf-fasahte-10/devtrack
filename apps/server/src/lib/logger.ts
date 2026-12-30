import pino, { type DestinationStream, type Logger } from 'pino';

const REDACT_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'res.headers["set-cookie"]',
  'password',
  'token',
  'tokenHash',
  'passwordHash',
  'sessionToken',
  'cookie',
  'cookieHeader',
  'authorization',
  'DATABASE_URL',
  'DIRECT_URL',
  '*.password',
  '*.token',
  '*.tokenHash',
  '*.passwordHash',
  '*.sessionToken',
  '*.cookie',
  '*.cookieHeader',
  '*.authorization',
  '*.DATABASE_URL',
  '*.DIRECT_URL',
  '*.*.password',
  '*.*.token',
  '*.*.tokenHash',
  '*.*.passwordHash',
  '*.*.authorization',
  '*.*.cookie',
  '*.*.DATABASE_URL',
  '*.*.DIRECT_URL',
];

export function createLogger(level = 'info', destination?: DestinationStream): Logger {
  const options = {
    level,
    base: {
      service: 'devtrack-api',
      env: process.env.NODE_ENV ?? 'development',
    },
    redact: {
      paths: REDACT_PATHS,
      censor: '[redacted]',
    },
  };
  return destination ? pino(options, destination) : pino(options);
}
