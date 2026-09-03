import { afterEach, describe, expect, it, vi } from 'vitest'

import { PANEL_HOST_ID, PANEL_WIDTH, RAIL_WIDTH } from './panel-mount'
import { readPanelVisible } from './panel-visibility'

/**
 * 覆盖三块行为：
 * 1. 点击扩展工具栏图标（AIVOYA_PANEL_TOGGLE 消息）驱动面板整体显隐的接线。
 * 2. hostname 防御性判断——只有确实跑在 www.linkedin.com 上才启动锚定重算。
 * 3. 弹出到独立窗口（AIVOYA_PANEL_POPOUT 消息）与 storage.onChanged 驱动的
 *    显隐同步——弹出/收回都由外部（service worker）写 aivoyaPanelVisible，
 *    页面内面板只负责跟着变化，见 service-worker.js 的 handlePanelPopout/
 *    handlePanelRetract。
 *
 * 页面内面板的浮层定位算法本身在 panel-mount.test.ts 里已经覆盖，这里不重复。
 */

type ToggleMessage = { readonly type?: string }
type StorageChange = { readonly newValue?: unknown }
type StorageChangeListener = (changes: Record<string, StorageChange>, areaName: string) => void

/** 最小可用的 chrome 假实现：storage.local 覆盖面板显隐一个 key，storage.onChanged
 *  模拟跨上下文的显隐同步，runtime.onMessage/sendMessage 覆盖工具栏点击与弹出请求。 */
function fakeChrome(initialPanelVisible?: boolean) {
  const storageData: Record<string, unknown> = {}
  if (initialPanelVisible !== undefined) storageData.aivoyaPanelVisible = initialPanelVisible
  const listeners = new Set<(message: ToggleMessage) => void>()
  const storageChangeListeners = new Set<StorageChangeListener>()
  const sentMessages: ToggleMessage[] = []
  return {
    listenerCount: () => listeners.size,
    storageChangeListenerCount: () => storageChangeListeners.size,
    dispatchToggle: () => { listeners.forEach((fn) => fn({ type: 'AIVOYA_PANEL_TOGGLE' })) },
    sentMessages,
    /** 模拟 service worker（或另一个标签页）改了 aivoyaPanelVisible：既更新假存储，
     *  也广播给当前所有 storage.onChanged 监听者——不经过本地的 AIVOYA_PANEL_TOGGLE 消息。 */
    setPanelVisibleFromOutside: (value: boolean) => {
      storageData.aivoyaPanelVisible = value
      storageChangeListeners.forEach((fn) => fn({ aivoyaPanelVisible: { newValue: value } }, 'local'))
    },
    chrome: {
      storage: {
        local: {
          get: (key: string) => Promise.resolve({ [key]: storageData[key] }),
          set: (items: Record<string, unknown>) => { Object.assign(storageData, items); return Promise.resolve() },
        },
        onChanged: {
          addListener: (fn: StorageChangeListener) => { storageChangeListeners.add(fn) },
          removeListener: (fn: StorageChangeListener) => { storageChangeListeners.delete(fn) },
        },
      },
      runtime: {
        onMessage: {
          addListener: (fn: (message: ToggleMessage) => void) => { listeners.add(fn) },
          removeListener: (fn: (message: ToggleMessage) => void) => { listeners.delete(fn) },
        },
        sendMessage: (message: ToggleMessage) => { sentMessages.push(message); return Promise.resolve(undefined) },
      },
    },
  }
}

/** jsdom 默认 window.location 的 hostname 不是 www.linkedin.com；按需整体替换。 */
function setLocationHostname(hostname: string) {
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      hostname,
      href: `https://${hostname}/feed/`,
      origin: `https://${hostname}`,
      pathname: '/feed/',
      search: '',
      hash: '',
      assign: () => undefined,
      replace: () => undefined,
      reload: () => undefined,
      toString() { return this.href },
    },
  })
}

/** 定宽且水平居中的内容容器（视口 1400、左空隙 136——panel-mount.ts 注释里记录的实测数据点）：
 *  空隙 136 < ANCHOR_DETAIL_MIN_GAP_PX（240），锚定重算真的跑起来时会把面板强制收起到
 *  RAIL_WIDTH（32px），和挂载时的初始宽度 PANEL_WIDTH（312px）明显不同，用来区分
 *  「锚定重算有没有启动」。 */
function stubNarrowGapContentContainer() {
  Object.defineProperty(document.documentElement, 'clientWidth', { value: 1400, configurable: true })
  const main = document.createElement('main')
  const container = document.createElement('div')
  container.getBoundingClientRect = () => ({
    width: 1128, left: 136, top: 0, right: 1264, bottom: 10, height: 10, x: 136, y: 0, toJSON: () => ({}),
  })
  main.appendChild(container)
  document.body.appendChild(main)
  return main
}

/**
 * extension-entry.tsx 顶层有个自执行副作用（MV3 重复注入去重），import 时就会跑。
 * 测试要自己控制调用时机：先假装「已经启动过」跳过它，再显式调用返回的 bootPanel()。
 * 每次都 resetModules 换一份全新模块实例（包括它内部 import 的 panel-visibility/
 * layout-mode），避免上一个用例的闭包状态串到下一个用例。
 */
async function loadExtensionEntry() {
  window.__aivoyaPanelBooted = true
  vi.resetModules()
  return import('./extension-entry')
}

afterEach(() => {
  document.querySelectorAll(`#${PANEL_HOST_ID}`).forEach((node) => node.remove())
  document.querySelectorAll('main').forEach((node) => node.remove())
  document.documentElement.removeAttribute('style')
  document.documentElement.classList.remove('aivoya-panel-open')
  Reflect.deleteProperty(document.documentElement, 'clientWidth')
  Reflect.deleteProperty(globalThis, 'chrome')
})

describe('extension-entry：面板整体显隐接线（AIVOYA_PANEL_TOGGLE）', () => {
  it('挂载后应用一次持久化的显隐偏好：存的是隐藏就直接隐藏', async () => {
    const fake = fakeChrome(false)
    Reflect.set(globalThis, 'chrome', fake.chrome)
    setLocationHostname('www.linkedin.com')

    const { bootPanel } = await loadExtensionEntry()
    const booted = await bootPanel()
    expect(booted).not.toBeNull()
    if (!booted) return
    expect(booted.panel.host.style.display).toBe('none')

    booted.dispose()
  })

  it('挂载后应用一次持久化的显隐偏好：存的是可见就正常显示', async () => {
    const fake = fakeChrome(true)
    Reflect.set(globalThis, 'chrome', fake.chrome)
    setLocationHostname('www.linkedin.com')

    const { bootPanel } = await loadExtensionEntry()
    const booted = await bootPanel()
    expect(booted).not.toBeNull()
    if (!booted) return
    expect(booted.panel.host.style.display).toBe('')

    booted.dispose()
  })

  it('触发一次 AIVOYA_PANEL_TOGGLE 后状态翻转，并持久化到 storage', async () => {
    const fake = fakeChrome(false)
    Reflect.set(globalThis, 'chrome', fake.chrome)
    setLocationHostname('www.linkedin.com')

    const { bootPanel } = await loadExtensionEntry()
    const booted = await bootPanel()
    if (!booted) throw new Error('bootPanel 不应返回 null')
    expect(booted.panel.host.style.display).toBe('none')

    fake.dispatchToggle()
    expect(booted.panel.host.style.display).toBe('')
    expect(await readPanelVisible()).toBe(true)

    booted.dispose()
  })

  it('连续两次 toggle 能来回切换，不是单调只能关或只能开', async () => {
    const fake = fakeChrome(true)
    Reflect.set(globalThis, 'chrome', fake.chrome)
    setLocationHostname('www.linkedin.com')

    const { bootPanel } = await loadExtensionEntry()
    const booted = await bootPanel()
    if (!booted) throw new Error('bootPanel 不应返回 null')
    expect(booted.panel.host.style.display).toBe('')

    fake.dispatchToggle()
    expect(booted.panel.host.style.display).toBe('none')
    expect(await readPanelVisible()).toBe(false)

    fake.dispatchToggle()
    expect(booted.panel.host.style.display).toBe('')
    expect(await readPanelVisible()).toBe(true)

    booted.dispose()
  })

  it('dispose() 之后消息监听器被移除，再触发消息不再有任何效果', async () => {
    const fake = fakeChrome(true)
    Reflect.set(globalThis, 'chrome', fake.chrome)
    setLocationHostname('www.linkedin.com')

    const { bootPanel } = await loadExtensionEntry()
    const booted = await bootPanel()
    if (!booted) throw new Error('bootPanel 不应返回 null')
    expect(fake.listenerCount()).toBe(1)

    booted.dispose()
    expect(fake.listenerCount()).toBe(0)

    // 监听器已经被移除，这次 dispatch 不会被任何人接住；持久化的显隐值维持在 dispose 前的状态。
    fake.dispatchToggle()
    expect(await readPanelVisible()).toBe(true)
  })
})

describe('extension-entry：hostname 防御性判断', () => {
  it('不在 www.linkedin.com 上时：面板仍正常挂载显示，但不启动锚定重算', async () => {
    stubNarrowGapContentContainer()
    const fake = fakeChrome(true)
    Reflect.set(globalThis, 'chrome', fake.chrome)
    setLocationHostname('app.example.com')

    const { bootPanel } = await loadExtensionEntry()
    const booted = await bootPanel()
    expect(booted).not.toBeNull()
    if (!booted) return
    // 面板正常挂载显示。
    expect(document.getElementById(PANEL_HOST_ID)).not.toBeNull()
    expect(booted.panel.host.style.display).toBe('')
    // 锚定重算没有跑起来：宽度维持挂载时的初始值 PANEL_WIDTH，不会被内容容器的窄空隙
    // 强制收窄成 RAIL_WIDTH（对照下一条用例：同样的内容容器，在 www.linkedin.com 上会收窄）。
    expect(booted.panel.host.style.width).toBe(`${PANEL_WIDTH}px`)

    booted.dispose()
  })

  it('在 www.linkedin.com 上时：锚定重算正常启动，面板宽度按内容容器空隙重算', async () => {
    stubNarrowGapContentContainer()
    const fake = fakeChrome(true)
    Reflect.set(globalThis, 'chrome', fake.chrome)
    setLocationHostname('www.linkedin.com')

    const { bootPanel } = await loadExtensionEntry()
    const booted = await bootPanel()
    expect(booted).not.toBeNull()
    if (!booted) return
    // 空隙 136 < ANCHOR_DETAIL_MIN_GAP_PX（240），锚定重算强制收起到窄条宽度。
    expect(booted.panel.host.style.width).toBe(`${RAIL_WIDTH}px`)

    booted.dispose()
  })
})

describe('extension-entry：弹出到独立窗口 / storage 驱动的显隐同步', () => {
  it('点「弹出到独立窗口」会向 service worker 发送 AIVOYA_PANEL_POPOUT 消息', async () => {
    const fake = fakeChrome(true)
    Reflect.set(globalThis, 'chrome', fake.chrome)
    setLocationHostname('www.linkedin.com')

    const { bootPanel } = await loadExtensionEntry()
    const booted = await bootPanel()
    if (!booted) throw new Error('bootPanel 不应返回 null')
    // React 的首次提交在这个环境里不是同步的（不像 host.style.display 那样的命令式赋值），
    // 让出一个宏任务，等 shadow DOM 里真的出现按钮再查询。
    await new Promise((resolve) => setTimeout(resolve, 0))

    const popoutButton = booted.panel.shadowRoot.querySelector<HTMLButtonElement>('[aria-label="弹出到独立窗口"]')
    expect(popoutButton).not.toBeNull()
    popoutButton?.click()
    await Promise.resolve()

    expect(fake.sentMessages).toEqual([{ type: 'AIVOYA_PANEL_POPOUT' }])

    booted.dispose()
  })

  it('service worker 把 aivoyaPanelVisible 改成 false（弹出）：页面内面板自动隐藏', async () => {
    const fake = fakeChrome(true)
    Reflect.set(globalThis, 'chrome', fake.chrome)
    setLocationHostname('www.linkedin.com')

    const { bootPanel } = await loadExtensionEntry()
    const booted = await bootPanel()
    if (!booted) throw new Error('bootPanel 不应返回 null')
    expect(booted.panel.host.style.display).toBe('')

    // 不经过本地的 AIVOYA_PANEL_TOGGLE 消息，模拟 service worker 的 handlePanelPopout
    // 直接写了 storage——页面内面板要跟着 storage.onChanged 自己同步，不依赖消息。
    fake.setPanelVisibleFromOutside(false)

    expect(booted.panel.host.style.display).toBe('none')

    booted.dispose()
  })

  it('service worker 把 aivoyaPanelVisible 改回 true（收回/弹窗被关闭）：页面内面板自动重新显示', async () => {
    const fake = fakeChrome(false)
    Reflect.set(globalThis, 'chrome', fake.chrome)
    setLocationHostname('www.linkedin.com')

    const { bootPanel } = await loadExtensionEntry()
    const booted = await bootPanel()
    if (!booted) throw new Error('bootPanel 不应返回 null')
    expect(booted.panel.host.style.display).toBe('none')

    fake.setPanelVisibleFromOutside(true)

    expect(booted.panel.host.style.display).toBe('')

    booted.dispose()
  })

  it('storage 变化如果值和当前一致（幂等）：不做多余处理，也不报错', async () => {
    const fake = fakeChrome(true)
    Reflect.set(globalThis, 'chrome', fake.chrome)
    setLocationHostname('www.linkedin.com')

    const { bootPanel } = await loadExtensionEntry()
    const booted = await bootPanel()
    if (!booted) throw new Error('bootPanel 不应返回 null')

    fake.setPanelVisibleFromOutside(true)
    expect(booted.panel.host.style.display).toBe('')

    booted.dispose()
  })

  it('dispose() 之后 storage.onChanged 监听器也被移除，再广播不再有任何效果', async () => {
    const fake = fakeChrome(true)
    Reflect.set(globalThis, 'chrome', fake.chrome)
    setLocationHostname('www.linkedin.com')

    const { bootPanel } = await loadExtensionEntry()
    const booted = await bootPanel()
    if (!booted) throw new Error('bootPanel 不应返回 null')
    expect(fake.storageChangeListenerCount()).toBe(1)

    booted.dispose()
    expect(fake.storageChangeListenerCount()).toBe(0)

    fake.setPanelVisibleFromOutside(false)
    // 监听器已经被移除，host 早就被 detach，display 不会因为这次广播再变化。
    expect(booted.panel.host.style.display).toBe('')
  })
})
