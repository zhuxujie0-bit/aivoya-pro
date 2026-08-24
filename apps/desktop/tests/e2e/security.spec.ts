import { expect, test } from './electron-fixture.js'
import { createRequire } from 'node:module'

test('trusted renderer remains sandboxed and exposes only the frozen bridge', async ({ electronApp, appPage }) => {
  expect(await appPage.evaluate(() => ({
    hasRequire: 'require' in window,
    hasNodeProcess: typeof (window as unknown as { process?: unknown }).process !== 'undefined',
    bridgeFrozen: Object.isFrozen((window as unknown as { aivoyaDesktop: object }).aivoyaDesktop),
    bridgeKeys: Object.keys((window as unknown as { aivoyaDesktop: object }).aivoyaDesktop).sort(),
  }))).toEqual({
    hasRequire: false,
    hasNodeProcess: false,
    bridgeFrozen: true,
    bridgeKeys: ['app', 'auth', 'browser', 'images', 'leads', 'planner', 'results', 'settings', 'tasks'],
  })
  const preferences = await electronApp.evaluate(({ BrowserWindow }) => (
    BrowserWindow.getAllWindows()[0]!.webContents as unknown as {
      getLastWebPreferences(): { nodeIntegration?: boolean; contextIsolation?: boolean; sandbox?: boolean }
    }
  ).getLastWebPreferences())
  expect(preferences.nodeIntegration).toBe(false)
  expect(preferences.contextIsolation).toBe(true)
  expect(preferences.sandbox).toBe(true)
  const metrics = await electronApp.evaluate(() => process.memoryUsage())
  expect(metrics.rss).toBeLessThan(700 * 1024 * 1024)
})

test('trusted renderer becomes interactive within three seconds', async ({ appPage }) => {
  const interactiveAt = await appPage.evaluate(() => performance.now())
  expect(interactiveAt).toBeLessThan(3_000)
  await appPage.keyboard.press('Tab')
  await expect(appPage.getByLabel('邮箱')).toBeFocused()
})

test('trusted login view has no serious or critical accessibility violations', async ({ appPage }) => {
  const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js')
  await appPage.addScriptTag({ path: axePath })
  const violations = await appPage.evaluate(async () => {
    const axe = (window as unknown as { axe: { run(): Promise<{ violations: Array<{ impact: string | null; id: string; nodes: Array<{ target: unknown; failureSummary: string | undefined }> }> }> } }).axe
    return (await axe.run()).violations
      .filter(({ impact }) => impact === 'serious' || impact === 'critical')
      .map(({ impact, id, nodes }) => ({ impact, id, nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })) }))
  })
  expect(violations).toEqual([])
})
