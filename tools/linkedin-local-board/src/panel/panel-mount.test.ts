import { afterEach, describe, expect, it, vi } from 'vitest'

import { attachPanelHost, observeRouteChanges, PANEL_HOST_ID, startForceLayoutFix, watchHostAttachment } from './panel-mount'

afterEach(() => {
  document.querySelectorAll(`#${PANEL_HOST_ID}`).forEach((node) => node.remove())
  document.documentElement.removeAttribute('style')
  document.documentElement.classList.remove('aivoya-panel-open')
})

describe('扩展面板宿主', () => {
  it('把面板挂在 Shadow Root 里，页面样式不会互相穿透', () => {
    const host = attachPanelHost({ width: 476 })
    expect(host.host.id).toBe(PANEL_HOST_ID)
    expect(host.shadowRoot.mode).toBe('open')
    expect(host.mountPoint.isConnected).toBe(true)
    // 挂载点在 shadow 树内，不在主文档树内
    expect(document.getElementById('aivoya-panel-root')).toBeNull()
    expect(host.shadowRoot.querySelector('style')).not.toBeNull()
  })

  it('页面整体右移，宽度与面板一致，卸载后完全还原', () => {
    const before = document.documentElement.getAttribute('style')
    const host = attachPanelHost({ width: 476 })
    expect(document.documentElement.style.marginLeft).toBe('476px')
    expect(document.documentElement.classList.contains('aivoya-panel-open')).toBe(true)

    host.detach()
    expect(document.documentElement.style.marginLeft).toBe('')
    expect(document.documentElement.classList.contains('aivoya-panel-open')).toBe(false)
    expect(document.getElementById(PANEL_HOST_ID)).toBeNull()
    expect(document.documentElement.getAttribute('style')).toBe(before)
  })

  it('重复注入复用同一个宿主，不会叠出第二个面板', () => {
    const first = attachPanelHost({ width: 476 })
    const second = attachPanelHost({ width: 476 })
    expect(second.host).toBe(first.host)
    expect(second.mountPoint).toBe(first.mountPoint)
    expect(document.querySelectorAll(`#${PANEL_HOST_ID}`)).toHaveLength(1)
  })

  it('收起时右移宽度同步收缩', () => {
    const host = attachPanelHost({ width: 476 })
    host.setWidth(76)
    expect(document.documentElement.style.marginLeft).toBe('76px')
    expect(host.host.style.width).toBe('76px')
  })

  it('还原时保留页面自己原有的 documentElement 内联样式', () => {
    document.documentElement.style.setProperty('background', 'rgb(255, 255, 255)')
    const host = attachPanelHost({ width: 476 })
    host.detach()
    expect(document.documentElement.style.background).toBe('rgb(255, 255, 255)')
    expect(document.documentElement.style.marginLeft).toBe('')
    document.documentElement.style.removeProperty('background')
  })
})

describe('方向二：悬浮层模式', () => {
  it('OVERLAY 模式不改 documentElement，页面保留完整布局', () => {
    const host = attachPanelHost({ width: 400, mode: 'OVERLAY' })
    expect(document.documentElement.style.marginLeft).toBe('')
    expect(document.documentElement.classList.contains('aivoya-panel-open')).toBe(true)
    expect(host.host.style.width).toBe('400px')
    expect(host.host.style.boxShadow).not.toBe('')
    host.detach()
  })
})

describe('方向三：强改全屏宽度元素', () => {
  it('命中贴 0 且超出视口宽度的元素，改成 100% 宽度', () => {
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 1000, configurable: true })
    const offender = document.createElement('div')
    offender.getBoundingClientRect = () => ({ width: 1400, left: 0, top: 0, right: 1400, bottom: 10, height: 10, x: 0, y: 0, toJSON: () => ({}) })
    document.body.appendChild(offender)

    const host = attachPanelHost({ width: 400, mode: 'OVERLAY' })
    const stop = startForceLayoutFix(document, host.host)
    expect(offender.style.width).toBe('100%')

    stop()
    offender.remove()
    host.detach()
    Reflect.deleteProperty(document.documentElement, 'clientWidth')
  })

  it('不命中面板宿主自身，也不重复处理同一元素', () => {
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 1000, configurable: true })
    const normal = document.createElement('div')
    normal.getBoundingClientRect = () => ({ width: 300, left: 0, top: 0, right: 300, bottom: 10, height: 10, x: 0, y: 0, toJSON: () => ({}) })
    document.body.appendChild(normal)

    const host = attachPanelHost({ width: 400, mode: 'OVERLAY' })
    const stop = startForceLayoutFix(document, host.host)
    expect(normal.style.width).toBe('')

    stop()
    normal.remove()
    host.detach()
    Reflect.deleteProperty(document.documentElement, 'clientWidth')
  })
})

describe('SPA 路由监听', () => {
  it('pushState、replaceState、popstate 和 hashchange 都会触发重挂载回调', () => {
    const onChange = vi.fn()
    const stop = observeRouteChanges(window, onChange)

    window.history.pushState({}, '', '/in/someone/')
    window.history.replaceState({}, '', '/in/someone/details/')
    window.dispatchEvent(new PopStateEvent('popstate'))
    window.dispatchEvent(new HashChangeEvent('hashchange'))

    expect(onChange).toHaveBeenCalledTimes(4)
    stop()
  })

  it('同一个 URL 重复触发不会重复回调', () => {
    const onChange = vi.fn()
    const stop = observeRouteChanges(window, onChange, { dedupe: true })
    window.history.pushState({}, '', '/feed/')
    window.history.pushState({}, '', '/feed/')
    expect(onChange).toHaveBeenCalledTimes(1)
    stop()
  })

  it('停止监听后还原原生 history 方法', () => {
    const nativePush = window.history.pushState
    const stop = observeRouteChanges(window, vi.fn())
    expect(window.history.pushState).not.toBe(nativePush)
    stop()
    expect(window.history.pushState).toBe(nativePush)
  })

  it('多次监听叠加后逐个停止仍能还原到原生实现', () => {
    const nativePush = window.history.pushState
    const stopOuter = observeRouteChanges(window, vi.fn())
    const stopInner = observeRouteChanges(window, vi.fn())
    stopInner()
    stopOuter()
    expect(window.history.pushState).toBe(nativePush)
  })
})

describe('宿主存活守卫', () => {
  it('页面把宿主移除后会重新接上', async () => {
    const host = attachPanelHost({ width: 476 })
    const reattach = vi.fn()
    const stop = watchHostAttachment(host, reattach)

    host.host.remove()
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(reattach).toHaveBeenCalledTimes(1)
    stop()
  })

  it('宿主仍在页面上时不会误触发重挂载', async () => {
    const host = attachPanelHost({ width: 476 })
    const reattach = vi.fn()
    const stop = watchHostAttachment(host, reattach)

    document.body.appendChild(document.createElement('div'))
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(reattach).not.toHaveBeenCalled()
    stop()
  })
})
