import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

let prismaClient: PrismaClient | undefined;

/**
 * Lazily create the Prisma Client so importing the app (for health checks or
 * tests) never requires a database connection at module load time.
 */
export function getPrisma(): PrismaClient {
  if (!prismaClient) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error('DATABASE_URL is not configured.');
    }

    const adapter = new PrismaPg({
      connectionString,
      max: 5,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
    });

    prismaClient = new PrismaClient({ adapter });
  }

  return prismaClient;
}

export async function checkDatabase(): Promise<void> {
  const prisma = getPrisma();
  await prisma.$queryRaw`SELECT 1`;
}

export async function disconnectPrisma(): Promise<void> {
  if (!prismaClient) return;
  const client = prismaClient;
  prismaClient = undefined;
  await client.$disconnect();
}
