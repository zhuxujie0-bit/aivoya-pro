import { afterEach, describe, expect, it } from 'vitest'

import { DETAIL_PANEL_STORAGE_KEY, readDetailPanelCollapsed, writeDetailPanelCollapsed } from './detail-panel-state'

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

describe('详情面板折叠偏好', () => {
  afterEach(() => { Reflect.deleteProperty(globalThis, 'chrome') })

  it('不在扩展环境时默认展开（false），写入落到内存兜底', async () => {
    expect(await readDetailPanelCollapsed({} as typeof globalThis)).toBe(false)
    const scope = {} as typeof globalThis
    await writeDetailPanelCollapsed(true, scope)
    expect(await readDetailPanelCollapsed(scope)).toBe(true)
  })

  it('读写走 chrome.storage.local，键名固定', async () => {
    const { chrome, data } = fakeStorage()
    const scope = { chrome } as unknown as typeof globalThis

    expect(await readDetailPanelCollapsed(scope)).toBe(false)
    await writeDetailPanelCollapsed(true, scope)
    expect(data[DETAIL_PANEL_STORAGE_KEY]).toBe(true)
    expect(await readDetailPanelCollapsed(scope)).toBe(true)
  })

  it('存储读取异常时兜底为未折叠，不抛错', async () => {
    const scope = {
      chrome: { storage: { local: { get: () => Promise.reject(new Error('unavailable')), set: () => Promise.resolve() } } },
    } as unknown as typeof globalThis
    await expect(readDetailPanelCollapsed(scope)).resolves.toBe(false)
  })

  it('存储写入异常时静默放弃，不抛错', async () => {
    const scope = {
      chrome: { storage: { local: { get: () => Promise.resolve({}), set: () => Promise.reject(new Error('unavailable')) } } },
    } as unknown as typeof globalThis
    await expect(writeDetailPanelCollapsed(true, scope)).resolves.toBeUndefined()
  })

  it('存的值不是布尔类型时按未折叠处理', async () => {
    const scope = {
      chrome: { storage: { local: { get: () => Promise.resolve({ [DETAIL_PANEL_STORAGE_KEY]: 'yes' }), set: () => Promise.resolve() } } },
    } as unknown as typeof globalThis
    expect(await readDetailPanelCollapsed(scope)).toBe(false)
  })
})
