import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/integration/**/*.test.ts'],
    // Generous timeout so suites that make many sequential HTTP calls still
    // pass against a remote test database with higher round-trip latency.
    testTimeout: 120_000,
    hookTimeout: 120_000,
    // Integration files share one real database and truncate tables between
    // tests, so test files must not run concurrently against each other.
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
    },
  },
});
