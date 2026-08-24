import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './tests/e2e',
  workers: 1,
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { outputFolder: 'test-results/html', open: 'never' }]],
  outputDir: 'test-results/artifacts',
  use: { trace: 'on-first-retry', screenshot: 'only-on-failure', video: 'retain-on-failure' },
  webServer: {
    command: 'npm exec vite -- --host 127.0.0.1 --port 3366',
    url: 'http://127.0.0.1:3366',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
})
