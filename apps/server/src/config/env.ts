import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import dotenv from 'dotenv';

// apps/server/src/config (or dist/config) -> repository root
const rootEnvPath = resolve(import.meta.dirname, '../../../../.env');
if (existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath, quiet: true });
}

function parsePort(value: string | undefined): number {
  const port = Number.parseInt(value ?? '4000', 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT value: ${value ?? ''}`);
  }
  return port;
}

export const env = {
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port: parsePort(process.env.PORT),
  logLevel: process.env.LOG_LEVEL ?? 'info',
  appOrigin: process.env.APP_ORIGIN ?? 'http://localhost:5173',
  sessionCookieName: process.env.SESSION_COOKIE_NAME ?? 'devtrack_session',
  demoModeEnabled: (process.env.DEMO_MODE_ENABLED ?? 'true').toLowerCase() === 'true',
} as const;
