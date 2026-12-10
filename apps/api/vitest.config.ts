import { defineConfig } from 'vitest/config';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://drippy:drippy@localhost:5432/drippy_test';

export default defineConfig({
  test: {
    env: { DATABASE_URL: TEST_DB, MIGRATE: 'false', STORAGE_DIR: '/tmp/drippy-test-files' },
    globalSetup: './test/global-setup.ts',
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
