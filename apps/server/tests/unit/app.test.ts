import pino from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';

const silentLogger = pino({ level: 'silent' });

function appWithDb(checkDatabase: () => Promise<void>, readinessTimeoutMs?: number) {
  return createApp({ checkDatabase, logger: silentLogger, readinessTimeoutMs });
}

describe('GET /api/health', () => {
  it('returns liveness metadata without touching the database', async () => {
    let dbCalls = 0;
    const app = appWithDb(async () => {
      dbCalls += 1;
    });

    const response = await request(app).get('/api/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: {
        status: 'ok',
        version: expect.any(String),
        commit: expect.any(String),
        uptimeSeconds: expect.any(Number),
        timestamp: expect.any(String),
      },
    });
    expect(new Date(response.body.data.timestamp).toString()).not.toBe('Invalid Date');
    expect(response.headers['x-request-id']).toMatch(/^req_/);
    expect(dbCalls).toBe(0);
  });

  it('echoes a valid incoming X-Request-Id and replaces an invalid one', async () => {
    const app = appWithDb(async () => {});

    const echoed = await request(app).get('/api/health').set('X-Request-Id', 'client-req-123');
    expect(echoed.headers['x-request-id']).toBe('client-req-123');

    const replaced = await request(app)
      .get('/api/health')
      .set('X-Request-Id', 'bad id with spaces');
    expect(replaced.headers['x-request-id']).toMatch(/^req_/);
    expect(replaced.headers['x-request-id']).not.toBe('bad id with spaces');
  });
});

describe('GET /api/ready', () => {
  it('returns 200 when the database check succeeds', async () => {
    const app = appWithDb(async () => {});

    const response = await request(app).get('/api/ready');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: { status: 'ready', checks: { database: 'up' } },
    });
    expect(response.headers['cache-control']).toBe('no-store');
  });

  it('returns a sanitized 503 envelope when the database check fails', async () => {
    const app = appWithDb(async () => {
      throw new Error('secret internal connection details');
    });

    const response = await request(app).get('/api/ready').set('X-Request-Id', 'ready-check-1');

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      error: {
        code: 'SERVICE_UNAVAILABLE',
        message: 'Service is not ready.',
        details: { checks: { database: 'down' } },
        requestId: 'ready-check-1',
      },
    });
    expect(JSON.stringify(response.body)).not.toContain('secret internal connection details');
  });

  it('returns 503 when the database check exceeds the readiness timeout', async () => {
    const app = appWithDb(() => new Promise<void>(() => {}), 25);

    const response = await request(app).get('/api/ready');

    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(response.body.error.details).toEqual({ checks: { database: 'down' } });
  });
});

describe('error handling', () => {
  it('returns a 404 JSON envelope for unknown routes', async () => {
    const app = appWithDb(async () => {});

    const response = await request(app).get('/api/does-not-exist');

    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe('NOT_FOUND');
    expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
  });

  it('returns 400 VALIDATION_ERROR for malformed JSON', async () => {
    const app = appWithDb(async () => {});

    const response = await request(app)
      .post('/api/anything')
      .set('Content-Type', 'application/json')
      .send('{"broken":');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
    expect(response.body.error.requestId).toBe(response.headers['x-request-id']);
  });
});
