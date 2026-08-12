import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    env: { APP_ENV: 'test' },
    fileParallelism: false,
    globalSetup: '../database/src/testing/vitest-global-setup.ts',
    setupFiles: './src/testing/vitest-worker-setup.ts',
    hookTimeout: 60_000,
    testTimeout: 60_000,
  },
})
