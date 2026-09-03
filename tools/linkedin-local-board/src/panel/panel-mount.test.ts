import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  ANCHOR_DETAIL_MIN_GAP_PX, attachPanelHost, computeAnchoredLayout, findContentContainer,
  findRightRailContainer, observeRouteChanges, PANEL_HOST_ID, PANEL_WIDTH, RAIL_WIDTH, startAnchoredOverlay,
  startForceLayoutFix, watchHostAttachment,
} from './panel-mount'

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
    // 「原生质感」：不再用阴影把面板标成浮层，融合度靠背景色差与卡片边框。
    expect(host.host.style.boxShadow).toBe('')
    host.detach()
  })

  it('setLayout 同时设定 left 与 width，PUSH 模式仍用新 width 推挤页面', () => {
    const host = attachPanelHost({ width: 400, mode: 'PUSH' })
    host.setLayout({ left: 40, width: 300 })
    expect(host.host.style.left).toBe('40px')
    expect(host.host.style.width).toBe('300px')
    expect(document.documentElement.style.marginLeft).toBe('300px')
    host.detach()
  })
})

describe('PanelHost.setVisible：整体显隐', () => {
  it('PUSH 模式：隐藏时 display:none 且 margin-left 清空，显示后两者都恢复', () => {
    const host = attachPanelHost({ width: 400, mode: 'PUSH' })
    expect(document.documentElement.style.marginLeft).toBe('400px')

    host.setVisible(false)
    expect(host.host.style.display).toBe('none')
    expect(document.documentElement.style.marginLeft).toBe('')

    host.setVisible(true)
    expect(host.host.style.display).toBe('')
    expect(document.documentElement.style.marginLeft).toBe('400px')

    host.detach()
  })

  it('隐藏不等于 detach：host 元素与 __aivoyaPanel 引用仍在，只是不可见', () => {
    const host = attachPanelHost({ width: 400, mode: 'PUSH' })
    host.setVisible(false)

    const hostElement = host.host as HTMLElement & { __aivoyaPanel?: unknown }
    expect(document.getElementById(PANEL_HOST_ID)).not.toBeNull()
    expect(hostElement.__aivoyaPanel).toBe(host)
    expect(document.documentElement.classList.contains('aivoya-panel-open')).toBe(true)

    host.detach()
  })

  it('OVERLAY 模式：隐藏/显示不动 margin-left（本来就没动过）', () => {
    const host = attachPanelHost({ width: 400, mode: 'OVERLAY' })
    expect(document.documentElement.style.marginLeft).toBe('')

    host.setVisible(false)
    expect(host.host.style.display).toBe('none')
    expect(document.documentElement.style.marginLeft).toBe('')

    host.setVisible(true)
    expect(host.host.style.display).toBe('')
    expect(document.documentElement.style.marginLeft).toBe('')

    host.detach()
  })

  it('幂等：连续两次 setVisible(false) 或 setVisible(true) 不出错、状态不变', () => {
    const host = attachPanelHost({ width: 400, mode: 'PUSH' })

    host.setVisible(false)
    host.setVisible(false)
    expect(host.host.style.display).toBe('none')
    expect(document.documentElement.style.marginLeft).toBe('')

    host.setVisible(true)
    host.setVisible(true)
    expect(host.host.style.display).toBe('')
    expect(document.documentElement.style.marginLeft).toBe('400px')

    host.detach()
  })
})

describe('相对框头定位：锚定内容容器', () => {
  function stubMain(rects: ReadonlyArray<{ width: number; left: number }>, viewportWidth = 1874) {
    Object.defineProperty(document.documentElement, 'clientWidth', { value: viewportWidth, configurable: true })
    const main = document.createElement('main')
    rects.forEach(({ width, left }) => {
      const el = document.createElement('div')
      el.getBoundingClientRect = () => ({
        width, left, top: 0, right: left + width, bottom: 10, height: 10, x: left, y: 0, toJSON: () => ({}),
      })
      main.appendChild(el)
    })
    document.body.appendChild(main)
    return main
  }

  afterEach(() => {
    document.querySelectorAll('main').forEach((node) => node.remove())
    Reflect.deleteProperty(document.documentElement, 'clientWidth')
  })

  it('找到第一个定宽且水平居中的内容容器', () => {
    // 视口 1874，容器 1128 宽、左空隙 373（右空隙同样是 1874-373-1128=373）——实测数据。
    const main = stubMain([{ width: 1128, left: 373 }], 1874)
    const found = findContentContainer(document)
    expect(found).toBe(main.firstElementChild)
  })

  it('跳过太窄、贴视口左缘或左右空隙不对称的候选，找不到时返回 null', () => {
    stubMain([
      { width: 300, left: 373 }, // 太窄
      { width: 1128, left: 10 }, // 贴视口左缘
      { width: 1128, left: 100 }, // 右空隙 = 1874-100-1128=646，和左空隙差太多，不居中
    ], 1874)
    expect(findContentContainer(document)).toBeNull()
  })

  it('没有 main 元素时返回 null，调用方据此回退到贴视口左缘', () => {
    expect(findContentContainer(document)).toBeNull()
  })

  it('空隙充足时面板紧贴内容容器左侧，不贴视口左缘', () => {
    // 视口 1874 的实测数据：容器左空隙 373。
    const layout = computeAnchoredLayout(373)
    expect(layout.collapsed).toBe(false)
    expect(layout.width).toBe(Math.min(PANEL_WIDTH, 373 - 16))
    expect(layout.left).toBe(373 - layout.width - 8)
  })

  it('空隙不足 240 时强制收起到只剩窄条，且仍不遮住内容', () => {
    // 视口 1100 的实测数据：容器左空隙 70。
    const layout = computeAnchoredLayout(70)
    expect(layout.collapsed).toBe(true)
    expect(layout.width).toBe(RAIL_WIDTH)
    expect(layout.left + layout.width).toBeLessThanOrEqual(70)
  })

  it('反常极窄空隙（找参照物是启发式，不能保证空隙一定够宽）仍不遮住内容，哪怕要把宽度压到不比窄条宽', () => {
    // 在 test/fixtures/linkedin-sim 的仿真页面上实测过这个数字：main 到达响应式断点
    // 后整体铺满视口，heuristic 命中的候选左边缘只有 41px。把手宽度改小（RAIL_WIDTH
    // 从常驻窄条的 56 变成小把手的 32）后，41px 恰好卡在把手 32 + 间隙 8 = 40 的边界上，
    // 不再稳定触发防御性收缩，但核心不变量——面板绝不越过内容容器左边缘——仍然成立。
    const layout = computeAnchoredLayout(41)
    expect(layout.collapsed).toBe(true)
    expect(layout.left + layout.width).toBeLessThanOrEqual(41)
    expect(layout.width).toBeLessThanOrEqual(RAIL_WIDTH)
  })

  it('比 41px 更窄的空隙才会真正触发防御性收缩，压到比小把手（32）还窄', () => {
    // RAIL_WIDTH 变小后，原来 41px 的实测数字不再稳定触发收缩（见上一条用例），
    // 用更极端的数字补一条真正命中收缩分支的用例，保持这条防线的测试覆盖。
    const layout = computeAnchoredLayout(20)
    expect(layout.collapsed).toBe(true)
    expect(layout.left + layout.width).toBeLessThanOrEqual(20)
    expect(layout.width).toBeLessThan(RAIL_WIDTH)
  })

  it('用户手动收起时，即使空隙充足也保持窄条宽度', () => {
    const layout = computeAnchoredLayout(373, { forceCollapsed: true })
    expect(layout.collapsed).toBe(true)
    expect(layout.width).toBe(RAIL_WIDTH)
  })

  it('空隙恰好等于阈值时不强制收起（边界值）', () => {
    const layout = computeAnchoredLayout(ANCHOR_DETAIL_MIN_GAP_PX)
    expect(layout.collapsed).toBe(false)
  })

  it('startAnchoredOverlay：找到容器时按空隙算出的 left/width 设到宿主上', () => {
    stubMain([{ width: 1128, left: 373 }], 1874)
    const host = attachPanelHost({ width: 400, mode: 'OVERLAY' })
    const onLayoutChange = vi.fn()
    const controller = startAnchoredOverlay(document, host, { onLayoutChange })

    expect(host.host.style.width).toBe(`${Math.min(PANEL_WIDTH, 373 - 16)}px`)
    expect(onLayoutChange).toHaveBeenCalledWith(expect.objectContaining({ containerFound: true, collapsed: false }))

    controller.stop()
    host.detach()
  })

  it('startAnchoredOverlay：找不到容器时回退贴视口左缘', () => {
    const host = attachPanelHost({ width: 400, mode: 'OVERLAY' })
    const onLayoutChange = vi.fn()
    const controller = startAnchoredOverlay(document, host, { onLayoutChange })

    expect(host.host.style.left).toBe('0px')
    // 找不到容器时用默认 panelMaxWidth 回退，即 PANEL_WIDTH（312）——不是本用例最初挂载时随手传的 400。
    expect(host.host.style.width).toBe(`${PANEL_WIDTH}px`)
    expect(onLayoutChange).toHaveBeenCalledWith(expect.objectContaining({ containerFound: false }))
    // 明确证明「找不到参照物时绝不强制收起」，后续改动会引用这条断言作为证据。
    expect(onLayoutChange).toHaveBeenCalledWith(expect.objectContaining({ collapsed: false }))

    controller.stop()
    host.detach()
  })

  it('findRightRailContainer：找到 main 下最后一个 aside，没有 aside 或没有 main 时返回 null', () => {
    const main = stubMain([{ width: 1128, left: 373 }], 1874)
    expect(findRightRailContainer(document)).toBeNull()

    const firstAside = document.createElement('aside')
    const secondAside = document.createElement('aside')
    main.append(firstAside, secondAside)
    expect(findRightRailContainer(document)).toBe(secondAside)

    document.querySelectorAll('main').forEach((node) => node.remove())
    expect(findRightRailContainer(document)).toBeNull()
  })

  function stubAside(width: number, left = 1520) {
    const aside = document.createElement('aside')
    aside.getBoundingClientRect = () => ({
      width, left, top: 0, right: left + width, bottom: 10, height: 10, x: left, y: 0, toJSON: () => ({}),
    })
    return aside
  }

  it('startAnchoredOverlay：面板宽度镜像右栏 aside 的实测宽度，不是固定的 PANEL_WIDTH', () => {
    const main = stubMain([{ width: 1128, left: 373 }], 1874)
    main.appendChild(stubAside(312))

    const host = attachPanelHost({ width: 400, mode: 'OVERLAY' })
    const controller = startAnchoredOverlay(document, host)

    expect(host.host.style.width).toBe('312px')

    controller.stop()
    host.detach()
  })

  it('startAnchoredOverlay：换一个 aside 宽度，面板宽度跟着变——证明是镜像而不是写死的', () => {
    const main = stubMain([{ width: 1128, left: 373 }], 1874)
    main.appendChild(stubAside(280))

    const host = attachPanelHost({ width: 400, mode: 'OVERLAY' })
    const controller = startAnchoredOverlay(document, host)

    expect(host.host.style.width).toBe('280px')

    controller.stop()
    host.detach()
  })

  it('startAnchoredOverlay：resize 后重算，aside 实测宽度变了面板宽度也跟着实时同步', async () => {
    const main = stubMain([{ width: 1128, left: 373 }], 1874)
    const aside = stubAside(312)
    main.appendChild(aside)

    const host = attachPanelHost({ width: 400, mode: 'OVERLAY' })
    const controller = startAnchoredOverlay(document, host, { debounceMs: 10 })
    expect(host.host.style.width).toBe('312px')

    aside.getBoundingClientRect = () => ({
      width: 260, left: 1520, top: 0, right: 1780, bottom: 10, height: 10, x: 1520, y: 0, toJSON: () => ({}),
    })
    window.dispatchEvent(new Event('resize'))
    await new Promise((resolve) => setTimeout(resolve, 30))

    expect(host.host.style.width).toBe('260px')

    controller.stop()
    host.detach()
  })

  it('startAnchoredOverlay：没有 aside 时回退到固定 PANEL_WIDTH（312）', () => {
    // 有内容容器，但 main 下没有 aside。
    stubMain([{ width: 1128, left: 373 }], 1874)

    const host = attachPanelHost({ width: 400, mode: 'OVERLAY' })
    const controller = startAnchoredOverlay(document, host)

    expect(PANEL_WIDTH).toBe(312)
    expect(host.host.style.width).toBe(`${PANEL_WIDTH}px`)

    controller.stop()
    host.detach()
  })

  it('refresh() 立即按最新的用户收起偏好重算，不用等 resize', () => {
    stubMain([{ width: 1128, left: 373 }], 1874)
    const host = attachPanelHost({ width: 400, mode: 'OVERLAY' })
    let userCollapsed = false
    const controller = startAnchoredOverlay(document, host, { getUserCollapsed: () => userCollapsed })

    expect(host.host.style.width).not.toBe(`${RAIL_WIDTH}px`)
    userCollapsed = true
    controller.refresh()
    expect(host.host.style.width).toBe(`${RAIL_WIDTH}px`)

    controller.stop()
    host.detach()
  })

  it('window resize 事件在合并延迟后触发重算', async () => {
    const main = stubMain([{ width: 1128, left: 373 }], 1874)
    const host = attachPanelHost({ width: 400, mode: 'OVERLAY' })
    const controller = startAnchoredOverlay(document, host, { debounceMs: 10 })

    // 视口变窄、容器跟着降档——模拟一次 resize。
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 1100, configurable: true })
    const el = main.firstElementChild as HTMLElement
    el.getBoundingClientRect = () => ({ width: 960, left: 70, top: 0, right: 1030, bottom: 10, height: 10, x: 70, y: 0, toJSON: () => ({}) })
    window.dispatchEvent(new Event('resize'))
    await new Promise((resolve) => setTimeout(resolve, 30))

    expect(host.host.style.width).toBe(`${RAIL_WIDTH}px`)

    controller.stop()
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
