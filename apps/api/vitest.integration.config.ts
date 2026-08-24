import { defineConfig } from 'vitest/config'
import { fileURLToPath } from 'node:url'

export default defineConfig({
  resolve: {
    alias: {
      '@aivoya/database/testing': fileURLToPath(
        new URL(
          '../../packages/database/src/testing/index.ts',
          import.meta.url,
        ),
      ),
      '@aivoya/database': fileURLToPath(
        new URL('../../packages/database/src/index.ts', import.meta.url),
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
    globalSetup: [
      '../../packages/database/src/testing/vitest-global-setup.ts',
      'src/testing/vitest-global-setup.ts',
    ],
    setupFiles: 'src/testing/vitest-worker-setup.ts',
    hookTimeout: 60_000,
    testTimeout: 60_000,
  },
})
