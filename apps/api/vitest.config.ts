import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const TEST_DB = process.env.TEST_DATABASE_URL ?? 'postgres://drippy:drippy@localhost:5432/drippy_test';

export default defineConfig(({ mode }) => ({
  test: {
    ...(mode === 'e2e' ? { include: ['test/**/*.e2e.ts'] } : {}),
    env: {
      DATABASE_URL: TEST_DB,
      MIGRATE: 'false',
      STORAGE_DIR: '/tmp/drippy-test-files',
      ...(mode === 'e2e' ? { WEB_DIST: fileURLToPath(new URL('../web/dist/', import.meta.url)), SMTP_URL: '' } : {}),
    },
    globalSetup: './test/global-setup.ts',
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
}));
