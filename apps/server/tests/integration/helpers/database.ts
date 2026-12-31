import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../../src/generated/prisma/client.js';
import '../../../src/config/env.js';

let testClient: PrismaClient | undefined;

/**
 * Resolve the dedicated test database URL and refuse production-like targets.
 * Tests truncate domain tables, so pointing them at a real database would be
 * destructive.
 */
export function getTestDatabaseUrl(): string {
  if (process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production') {
    throw new Error('Refusing to run integration tests against a production environment.');
  }

  const testUrl = process.env.TEST_DATABASE_URL;
  if (!testUrl) {
    throw new Error('TEST_DATABASE_URL must be set for integration tests.');
  }

  if (testUrl === process.env.DATABASE_URL || testUrl === process.env.DIRECT_URL) {
    throw new Error(
      'TEST_DATABASE_URL must point to a dedicated test database, not DATABASE_URL/DIRECT_URL.',
    );
  }

  return testUrl;
}

/** Shared Prisma client connected to the dedicated test database. */
export function getTestPrisma(): PrismaClient {
  if (!testClient) {
    const adapter = new PrismaPg({
      connectionString: getTestDatabaseUrl(),
      // Parallel issue-creation tests hold interactive transactions while
      // waiting on the project row lock; allow enough connections and wait
      // time for a high-latency remote test database.
      max: 10,
      connectionTimeoutMillis: 60_000,
    });
    testClient = new PrismaClient({ adapter });
  }
  return testClient;
}

/**
 * Truncate every public domain table (everything except Prisma's migration
 * history) so each integration test starts from an empty, migrated schema.
 */
export async function resetTestDatabase(): Promise<void> {
  const prisma = getTestPrisma();
  const tables = await prisma.$queryRaw<Array<{ table_name: string }>>`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_type = 'BASE TABLE'
      AND table_name <> '_prisma_migrations'
    ORDER BY table_name
  `;

  if (tables.length === 0) return;

  const quoted = tables.map(({ table_name }) => `"${table_name.replaceAll('"', '""')}"`).join(', ');
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${quoted} RESTART IDENTITY CASCADE`);
}

export async function closeTestDatabase(): Promise<void> {
  if (!testClient) return;
  const client = testClient;
  testClient = undefined;
  await client.$disconnect();
}
