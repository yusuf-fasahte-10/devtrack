import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import '../../src/config/env.js';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import pino from 'pino';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error('TEST_DATABASE_URL must be set for integration tests.');
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: testDatabaseUrl, connectionTimeoutMillis: 10_000 }),
});

afterAll(async () => {
  await prisma.$disconnect();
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
