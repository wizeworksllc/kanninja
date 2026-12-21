import { defineConfig } from 'vitest/config';

/**
 * `pnpm test:integration`: agent sign-in end to end, against a real Postgres.
 * Kept out of `pnpm test`, which must run on a machine that has none.
 *
 *   docker run -d -p 25440:5432 -e POSTGRES_PASSWORD=test postgres:16-alpine
 *
 * TEST_DATABASE_URL points at any server where it may create a database. The
 * test makes its own and drops it again; it never touches an existing one.
 */
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['test/**/*.test.ts'],
    testTimeout: 20_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
