import dotenv from 'dotenv';
import { defineConfig } from 'prisma/config';

// Prisma CLI commands run with cwd = apps/server. Local secrets live in the
// repo-root .env; Vercel/CI provide real environment variables directly.
dotenv.config({ path: '../../.env', quiet: true });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // DIRECT_URL is the non-pooled Neon connection used for migrations/seed.
    // The placeholder lets `prisma generate` run without database secrets in CI.
    url: process.env.DIRECT_URL ?? 'postgresql://placeholder:placeholder@localhost:5432/devtrack',
  },
});
