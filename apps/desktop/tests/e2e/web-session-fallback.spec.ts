import { _electron as electron, expect, test } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startFakeAivoyaApi } from '../fixtures/fake-aivoya-api.js'

test('web session fallback signs the user into the visible workspace', async () => {
  const api = await startFakeAivoyaApi()
  const userData = await mkdtemp(join(tmpdir(), 'aivoya-web-session-e2e-'))
  const electronApp = await electron.launch({
    args: [
      join(process.cwd(), 'dist/main/app.js'),
      '--no-sandbox',
      `--user-data-dir=${userData}`,
    ],
    env: {
      ...process.env,
      AIVOYA_API_BASE_URL: `${api.origin}/api/v1`,
      AIVOYA_WEB_ORIGIN: api.origin,
      AIVOYA_DESKTOP_DEV_URL: 'http://127.0.0.1:3366',
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
    },
  })

  try {
    const page = await electronApp.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await page.getByLabel('邮箱').fill('admin@aivoya.local')
    await page.getByLabel('密码').fill('a-secure-admin-password')
    await page.getByRole('button', { name: '登录 Aivoya' }).click()

    await expect(page.getByRole('heading', { name: '智能找客户' })).toBeVisible()
    expect(api.observedMeCookie()).toBe(true)
  } finally {
    await electronApp.close()
    await api.close()
    await rm(userData, { recursive: true, force: true })
  }
})
