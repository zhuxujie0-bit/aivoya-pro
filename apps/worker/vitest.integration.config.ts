import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  resolve: {
    alias: {
      '@aivoya/database/testing': fileURLToPath(
        new URL('../../packages/database/src/testing/index.ts', import.meta.url),
      ),
      '@aivoya/database': fileURLToPath(
        new URL('../../packages/database/src/index.ts', import.meta.url),
      ),
      '@aivoya/config': fileURLToPath(
        new URL('../../packages/config/src/index.ts', import.meta.url),
      ),
      '@aivoya/contracts': fileURLToPath(
        new URL('../../packages/contracts/src/index.ts', import.meta.url),
      ),
      '@aivoya/observability': fileURLToPath(
        new URL('../../packages/observability/src/index.ts', import.meta.url),
      ),
      '@aivoya/provider-sdk/testing': fileURLToPath(
        new URL('../../packages/provider-sdk/src/testing/minio-fixture.ts', import.meta.url),
      ),
      '@aivoya/provider-sdk': fileURLToPath(
        new URL('../../packages/provider-sdk/src/index.ts', import.meta.url),
      ),
    },
  },
  test: {
    env: { APP_ENV: 'test' },
    fileParallelism: false,
    globalSetup: './src/testing/vitest-global-setup.ts',
    setupFiles: './src/testing/vitest-worker-setup.ts',
    hookTimeout: 60_000,
    testTimeout: 60_000,
  },
})
