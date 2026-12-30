import pino from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loadConfig, type AppConfig } from '../../src/config/env.js';
import { createLogger } from '../../src/lib/logger.js';
import { hashRateLimitKey } from '../../src/middleware/rate-limit.js';

const silentLogger = pino({ level: 'silent' });

function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    ...loadConfig({
      NODE_ENV: 'test',
      APP_ORIGIN: 'http://localhost:5173,https://devtrack.example.com',
    }),
    ...overrides,
  };
}

function appWith(config: AppConfig = testConfig()) {
  return createApp({
    config,
    checkDatabase: async () => {},
    logger: silentLogger,
  });
}

describe('environment configuration', () => {
  it('parses comma-separated origins and defaults', () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      APP_ORIGIN: 'https://app.example.com/, https://admin.example.com',
    });
    expect(config.appOrigins).toEqual(['https://app.example.com', 'https://admin.example.com']);
    expect(config.isProduction).toBe(true);
    expect(config.sessionCookieName).toBe('devtrack_session');
    expect(config.rateLimits).toMatchObject({
      windowMs: 15 * 60 * 1000,
      loginMax: 20,
      registerMax: 30,
      refreshMax: 30,
      demoMax: 20,
    });
    expect(config.trustProxy).toBe(1);
  });

  it('treats Vercel production as production and reads tunables', () => {
    const config = loadConfig({
      NODE_ENV: 'development',
      VERCEL_ENV: 'production',
      APP_ORIGIN: 'https://app.example.com',
      LOGIN_RATE_LIMIT_MAX: '5',
      RATE_LIMIT_WINDOW_MS: '60000',
    });
    expect(config.isProduction).toBe(true);
    expect(config.rateLimits.loginMax).toBe(5);
    expect(config.rateLimits.windowMs).toBe(60_000);
  });
});

describe('CORS and Origin checks', () => {
  it('echoes allowlisted origins with credentials on CORS requests', async () => {
    const app = appWith();

    const allowed = await request(app).get('/api/health').set('Origin', 'http://localhost:5173');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');

    const disallowed = await request(app)
      .get('/api/health')
      .set('Origin', 'https://evil.example.com');
    expect(disallowed.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('handles preflight requests for allowlisted origins', async () => {
    const app = appWith();

    const preflight = await request(app)
      .options('/api/auth/login')
      .set('Origin', 'https://devtrack.example.com')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type');
    expect(preflight.status).toBe(204);
    expect(preflight.headers['access-control-allow-origin']).toBe('https://devtrack.example.com');
    expect(preflight.headers['access-control-allow-methods']).toContain('POST');
  });

  it('rejects unsafe methods from an unlisted Origin with 403 FORBIDDEN', async () => {
    const app = appWith();

    const rejected = await request(app)
      .post('/api/auth/unknown')
      .set('Origin', 'https://evil.example.com')
      .send({});
    expect(rejected.status).toBe(403);
    expect(rejected.body.error.code).toBe('FORBIDDEN');
    expect(rejected.body.error.requestId).toBe(rejected.headers['x-request-id']);

    const allowedOrigin = await request(app)
      .post('/api/does-not-exist')
      .set('Origin', 'https://devtrack.example.com')
      .send({});
    expect(allowedOrigin.status).toBe(404);

    const noOrigin = await request(app).post('/api/does-not-exist').send({});
    expect(noOrigin.status).toBe(404);
  });
});

describe('body limits and logging', () => {
  it('returns a 413 envelope when the JSON body exceeds the configured limit', async () => {
    const app = appWith(testConfig({ bodyLimit: '1kb' }));

    const response = await request(app)
      .post('/api/anything')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ value: 'x'.repeat(4096) }));
    expect(response.status).toBe(413);
    expect(response.body.error.code).toBe('PAYLOAD_TOO_LARGE');
    expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
  });

  it('redacts secrets from structured logs', () => {
    const lines: string[] = [];
    const destination = {
      write(chunk: string) {
        lines.push(chunk);
      },
    };
    const logger = createLogger('info', destination);
    logger.info(
      {
        password: 'super-secret-password',
        nested: { tokenHash: 'secret-hash', cookie: 'secret-cookie' },
        req: { headers: { cookie: 'devtrack_session=secret-session' } },
        DATABASE_URL: 'postgres://user:pass@host/db',
      },
      'redaction check',
    );

    const output = lines.join('');
    expect(output).not.toContain('super-secret-password');
    expect(output).not.toContain('secret-hash');
    expect(output).not.toContain('secret-cookie');
    expect(output).not.toContain('secret-session');
    expect(output).not.toContain('postgres://user:pass@host/db');
    expect(output).toContain('[redacted]');
  });
});

describe('rate limit keys', () => {
  it('hashes identifiers so raw IPs and emails never reach the bucket table', () => {
    const key = hashRateLimitKey('auth:login', '203.0.113.10');
    expect(key).toMatch(/^v1:auth:login:[0-9a-f]{64}$/);
    expect(key).not.toContain('203.0.113.10');
    expect(hashRateLimitKey('auth:login', '203.0.113.10')).toBe(key);
    expect(hashRateLimitKey('auth:login', '203.0.113.11')).not.toBe(key);
  });
});
