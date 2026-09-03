import { afterEach, describe, expect, it } from 'vitest'

import { PANEL_VISIBLE_STORAGE_KEY, readPanelVisible, writePanelVisible } from './panel-visibility'

/** 最小可用的 chrome.storage.local 假实现，行为足够覆盖读写与异常路径。 */
function fakeStorage(initial: Record<string, unknown> = {}) {
  const data: Record<string, unknown> = { ...initial }
  return {
    data,
    chrome: {
      storage: {
        local: {
          get: (key: string) => Promise.resolve({ [key]: data[key] }),
          set: (items: Record<string, unknown>) => { Object.assign(data, items); return Promise.resolve() },
        },
      },
    },
  }
}

describe('面板整体显隐偏好', () => {
  afterEach(() => { Reflect.deleteProperty(globalThis, 'chrome') })

  it('不在扩展环境时默认可见（true），写入落到内存兜底', async () => {
    expect(await readPanelVisible({} as typeof globalThis)).toBe(true)
    const scope = {} as typeof globalThis
    await writePanelVisible(false, scope)
    expect(await readPanelVisible(scope)).toBe(false)
  })

  it('读写走 chrome.storage.local，键名固定', async () => {
    const { chrome, data } = fakeStorage()
    const scope = { chrome } as unknown as typeof globalThis

    expect(await readPanelVisible(scope)).toBe(true)
    await writePanelVisible(false, scope)
    expect(data[PANEL_VISIBLE_STORAGE_KEY]).toBe(false)
    expect(await readPanelVisible(scope)).toBe(false)
  })

  it('存储读取异常时兜底为可见，不抛错', async () => {
    const scope = {
      chrome: { storage: { local: { get: () => Promise.reject(new Error('unavailable')), set: () => Promise.resolve() } } },
    } as unknown as typeof globalThis
    await expect(readPanelVisible(scope)).resolves.toBe(true)
  })

  it('存储写入异常时静默放弃，不抛错', async () => {
    const scope = {
      chrome: { storage: { local: { get: () => Promise.resolve({}), set: () => Promise.reject(new Error('unavailable')) } } },
    } as unknown as typeof globalThis
    await expect(writePanelVisible(false, scope)).resolves.toBeUndefined()
  })

  it('存的值不是布尔类型时按可见处理', async () => {
    const scope = {
      chrome: { storage: { local: { get: () => Promise.resolve({ [PANEL_VISIBLE_STORAGE_KEY]: 'yes' }), set: () => Promise.resolve() } } },
    } as unknown as typeof globalThis
    expect(await readPanelVisible(scope)).toBe(true)
  })
})
