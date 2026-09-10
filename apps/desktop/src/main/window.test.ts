import { describe, expect, it, vi } from 'vitest'

const hosts = vi.hoisted((): Array<{ options: { visible?: boolean; sessionPartition?: string } | undefined }> => [])

vi.mock('electron', () => ({
  BrowserWindow: class {
    contentView = { addChildView: vi.fn(), removeChildView: vi.fn() }
    webContents = { setWindowOpenHandler: vi.fn(), on: vi.fn() }
    once = vi.fn()
    loadURL = vi.fn(async () => undefined)
  },
  net: { fetch: vi.fn() }, protocol: { handle: vi.fn() }, shell: { openExternal: vi.fn() },
}))

vi.mock('./automation/browser-host.js', () => ({
  BrowserHost: class {
    constructor(_window: unknown, _images: unknown, options?: { visible?: boolean; sessionPartition?: string }) {
      hosts.push({ options })
    }
    dispose() {}
  },
}))

import { createDesktopWindow } from './window.js'

describe('desktop browser wiring', () => {
  // 可见搜索页 1 个 + 富化池 N 个。池子存在的理由是串行富化太慢——
  // 每家要打开官网、等渲染、抽联系方式，20 家就是几分钟。
  // 全部共用同一个持久化 session：用户在可见页面过掉的 consent/captcha Cookie
  // 必须对后台富化继续有效，否则每个池成员都要自己再过一遍验证。
  it('gives the enrichment pool its own hidden hosts on the shared public-search session', async () => {
    const previous = process.env.AIVOYA_DESKTOP_DEV_URL
    process.env.AIVOYA_DESKTOP_DEV_URL = 'http://127.0.0.1:3366'
    try {
      const composition = await createDesktopWindow()
      expect(hosts[0]).toEqual({ options: undefined })
      expect(hosts.length).toBeGreaterThan(2)
      for (const host of hosts.slice(1)) {
        expect(host).toEqual({ options: { visible: false, sessionPartition: 'persist:aivoya-public-search' } })
      }
      // 兼容旧调用：enrichmentBrowser 就是池中第一个。
      expect(composition.enrichmentBrowsers).toHaveLength(hosts.length - 1)
      expect(composition.enrichmentBrowser).toBe(composition.enrichmentBrowsers[0])
    } finally {
      if (previous === undefined) delete process.env.AIVOYA_DESKTOP_DEV_URL
      else process.env.AIVOYA_DESKTOP_DEV_URL = previous
      hosts.splice(0)
    }
  })
})
