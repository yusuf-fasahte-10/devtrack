import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import pino from 'pino';
import { closeTestDatabase, getTestPrisma } from './helpers/database.js';

const prisma = getTestPrisma();

afterAll(async () => {
  await closeTestDatabase();
});

describe('Neon test branch readiness (integration)', () => {
  it('executes SELECT 1 through Prisma on the test branch', async () => {
    const rows = await prisma.$queryRaw<Array<Record<string, unknown>>>`SELECT 1 AS ok`;
    expect(rows).toHaveLength(1);
    expect(Number(rows[0]?.ok)).toBe(1);
  });

  it('serves 200 from /api/ready when the real test database responds', async () => {
    const app = createApp({
      logger: pino({ level: 'silent' }),
      checkDatabase: async () => {
        await prisma.$queryRaw`SELECT 1`;
      },
    });

    const response = await request(app).get('/api/ready');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: { status: 'ready', checks: { database: 'up' } } });
  });
});
