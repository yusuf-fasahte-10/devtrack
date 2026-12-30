import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import dotenv from 'dotenv';

// apps/server/src/config (or dist/config) -> repository root
const rootEnvPath = resolve(import.meta.dirname, '../../../../.env');
if (existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath, quiet: true });
}

export interface RateLimitConfig {
  /** Fixed window length shared by the auth buckets (default 15 minutes). */
  windowMs: number;
  loginMax: number;
  registerMax: number;
  refreshMax: number;
  demoMax: number;
}

export interface AppConfig {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  logLevel: string;
  appOrigins: string[];
  sessionCookieName: string;
  demoModeEnabled: boolean;
  bodyLimit: string;
  /**
   * Number of reverse-proxy hops trusted for req.ip / X-Forwarded-For.
   * Vercel puts exactly one edge proxy in front of the function.
   */
  trustProxy: number;
  rateLimits: RateLimitConfig;
}

function parsePort(value: string | undefined): number {
  const port = Number.parseInt(value ?? '4000', 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid PORT value: ${value ?? ''}`);
  }
  return port;
}

function parsePositiveInt(name: string, value: string | undefined, fallback: number): number {
  if (value === undefined || value.trim() === '') return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error(`Invalid ${name} value: ${value}`);
  }
  return parsed;
}

function parseOrigins(raw: string | undefined): string[] {
  const values = (raw ?? 'http://localhost:5173')
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0);

  if (values.length === 0) {
    throw new Error('APP_ORIGIN must contain at least one origin.');
  }

  const origins = values.map((value) => {
    try {
      return new URL(value).origin;
    } catch {
      throw new Error(`Invalid APP_ORIGIN entry: ${value}`);
    }
  });

  return [...new Set(origins)];
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV ?? 'development';
  const appOrigins = parseOrigins(env.APP_ORIGIN);
  const rateWindowMs = parsePositiveInt(
    'RATE_LIMIT_WINDOW_MS',
    env.RATE_LIMIT_WINDOW_MS,
    15 * 60 * 1000,
  );
  const loginMax = parsePositiveInt('LOGIN_RATE_LIMIT_MAX', env.LOGIN_RATE_LIMIT_MAX, 20);

  return {
    nodeEnv,
    isProduction: nodeEnv === 'production' || env.VERCEL_ENV === 'production',
    port: parsePort(env.PORT),
    logLevel: env.LOG_LEVEL ?? 'info',
    appOrigins,
    sessionCookieName: env.SESSION_COOKIE_NAME?.trim() || 'devtrack_session',
    demoModeEnabled: (env.DEMO_MODE_ENABLED ?? 'true').toLowerCase() === 'true',
    bodyLimit: env.JSON_BODY_LIMIT?.trim() || '100kb',
    trustProxy: 1,
    rateLimits: {
      windowMs: rateWindowMs,
      loginMax,
      registerMax: parsePositiveInt('REGISTER_RATE_LIMIT_MAX', env.REGISTER_RATE_LIMIT_MAX, 30),
      refreshMax: parsePositiveInt('REFRESH_RATE_LIMIT_MAX', env.REFRESH_RATE_LIMIT_MAX, 30),
      demoMax: parsePositiveInt('DEMO_RATE_LIMIT_MAX', env.DEMO_RATE_LIMIT_MAX, 20),
    },
  };
}

export const env: AppConfig = loadConfig();
