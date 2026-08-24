import { _electron as electron, expect, test as base, type ElectronApplication, type Page } from '@playwright/test'
import { join } from 'node:path'

export const test = base.extend<{ electronApp: ElectronApplication; appPage: Page }>({
  electronApp: async ({}, use) => {
    const app = await electron.launch({
      args: [join(process.cwd(), 'dist/main/app.js'), '--no-sandbox'],
      env: {
        ...process.env,
        AIVOYA_DESKTOP_DEV_URL: 'http://127.0.0.1:3366/?preview=e2e',
        ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
      },
    })
    await use(app)
    await app.close()
  },
  appPage: async ({ electronApp }, use) => {
    const page = await electronApp.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await use(page)
  },
})

export { expect }
