import { join } from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'

test('a second collection is queued without replacing the active browser task', async () => {
  const app = await electron.launch({
    args: [join(process.cwd(), 'dist/main/app.js'), '--no-sandbox'],
    env: {
      ...process.env,
      AIVOYA_DESKTOP_DEV_URL: 'http://127.0.0.1:3366/?preview=queue-e2e',
      ELECTRON_DISABLE_SECURITY_WARNINGS: 'true',
    },
  })
  try {
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await page.getByRole('tab', { name: /直接采集/ }).click()
    await page.getByRole('button', { name: /关键词找客户/ }).click()
    await page.getByLabel('搜索关键词').fill('industrial fasteners')

    await page.getByRole('button', { name: /开始采集/ }).click()
    await expect(page.getByRole('status')).toContainText('任务已开始')
    const visibleHeading = page.locator('.mode-card-header strong')
    await expect(visibleHeading).toHaveText('关键词找客户')

    await page.getByRole('button', { name: /开始采集/ }).click()
    await expect(page.getByRole('status')).toContainText('已加入队列 · 前面还有 1 个任务 · 当前任务完成后自动开始')
    await expect(visibleHeading).toHaveText('关键词找客户')

    await page.getByRole('button', { name: '查看任务' }).click()
    await expect(page.getByText('队列第 1 个')).toBeVisible()
    await expect(page.getByRole('table', { name: '任务列表' }).getByText('运行中', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '取消排队' }).click()
    await expect(page.getByText('已取消', { exact: true })).toBeVisible()
    await expect(page.getByRole('table', { name: '任务列表' }).getByText('运行中', { exact: true })).toBeVisible()
  } finally {
    await app.close()
  }
})
