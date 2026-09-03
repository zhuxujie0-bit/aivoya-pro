import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  ANCHOR_DETAIL_MIN_GAP_PX, attachPanelHost, computeAnchoredLayout, findContentContainer,
  findLinkedInTopbar, findRightRailContainer, LINKEDIN_TOPBAR_FALLBACK_HEIGHT_PX,
  measureLinkedInTopbarHeight, observeRouteChanges, PANEL_HOST_ID, PANEL_TOPBAR_HEIGHT_VAR,
  PANEL_WIDTH, RAIL_WIDTH, startAnchoredOverlay, watchHostAttachment,
} from './panel-mount'

afterEach(() => {
  document.querySelectorAll(`#${PANEL_HOST_ID}`).forEach((node) => node.remove())
  document.querySelectorAll('header, nav').forEach((node) => node.remove())
  document.documentElement.removeAttribute('style')
  document.documentElement.classList.remove('aivoya-panel-open')
  Reflect.deleteProperty(document.documentElement, 'clientWidth')
})

describe('扩展面板宿主', () => {
  it('顶栏延伸区高度跟随页面中贯穿视口的 header/nav 实测高度', () => {
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 1400, configurable: true })
    const nav = document.createElement('nav')
    nav.getBoundingClientRect = () => ({
      width: 1400, left: 0, top: 0, right: 1400, bottom: 64, height: 64, x: 0, y: 0, toJSON: () => ({}),
    })
    document.body.appendChild(nav)

    expect(findLinkedInTopbar(document)).toBe(nav)
    expect(measureLinkedInTopbarHeight(document)).toBe(64)
    const host = attachPanelHost()
    expect(host.host.style.getPropertyValue(PANEL_TOPBAR_HEIGHT_VAR)).toBe('64px')
    host.detach()
  })

  it('找不到贯穿全宽的 header/nav 时回退 52px', () => {
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 1400, configurable: true })
    const localNav = document.createElement('nav')
    localNav.getBoundingClientRect = () => ({
      width: 280, left: 20, top: 0, right: 300, bottom: 40, height: 40, x: 20, y: 0, toJSON: () => ({}),
    })
    document.body.appendChild(localNav)

    expect(findLinkedInTopbar(document)).toBeNull()
    expect(measureLinkedInTopbarHeight(document)).toBe(LINKEDIN_TOPBAR_FALLBACK_HEIGHT_PX)
    const host = attachPanelHost()
    expect(host.host.style.getPropertyValue(PANEL_TOPBAR_HEIGHT_VAR)).toBe('52px')
    host.detach()
  })

  it('把面板挂在 Shadow Root 里，页面样式不会互相穿透', () => {
    const host = attachPanelHost({ width: 476 })
    expect(host.host.id).toBe(PANEL_HOST_ID)
    expect(host.shadowRoot.mode).toBe('open')
    expect(host.mountPoint.isConnected).toBe(true)
    // 挂载点在 shadow 树内，不在主文档树内
    expect(document.getElementById('aivoya-panel-root')).toBeNull()
    expect(host.shadowRoot.querySelector('style')).not.toBeNull()
  })

  it('卸载后宿主元素与 aivoya-panel-open 标记都消失，不动 documentElement 内联样式', () => {
    const before = document.documentElement.getAttribute('style')
    const host = attachPanelHost({ width: 476 })
    expect(document.documentElement.classList.contains('aivoya-panel-open')).toBe(true)

    host.detach()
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

  it('setWidth 只改宿主自身宽度，不推挤页面（documentElement 不受影响）', () => {
    const host = attachPanelHost({ width: 476 })
    host.setWidth(76)
    expect(host.host.style.width).toBe('76px')
    expect(document.documentElement.style.marginLeft).toBe('')
  })
})

describe('页面内面板：浮层，不推挤页面', () => {
  it('不改 documentElement，页面保留完整布局', () => {
    const host = attachPanelHost({ width: 400 })
    expect(document.documentElement.style.marginLeft).toBe('')
    expect(document.documentElement.classList.contains('aivoya-panel-open')).toBe(true)
    expect(host.host.style.width).toBe('400px')
    // 「原生质感」：不再用阴影把面板标成浮层，融合度靠背景色差与卡片边框。
    expect(host.host.style.boxShadow).toBe('')
    host.detach()
  })

  it('setLayout 同时设定 left 与 width，不动 documentElement', () => {
    const host = attachPanelHost({ width: 400 })
    host.setLayout({ left: 40, width: 300 })
    expect(host.host.style.left).toBe('40px')
    expect(host.host.style.width).toBe('300px')
    expect(document.documentElement.style.marginLeft).toBe('')
    host.detach()
  })
})

describe('PanelHost.setVisible：整体显隐', () => {
  it('隐藏时 display:none，显示后恢复；documentElement 全程不受影响', () => {
    const host = attachPanelHost({ width: 400 })
    expect(document.documentElement.style.marginLeft).toBe('')

    host.setVisible(false)
    expect(host.host.style.display).toBe('none')
    expect(document.documentElement.style.marginLeft).toBe('')

    host.setVisible(true)
    expect(host.host.style.display).toBe('')
    expect(document.documentElement.style.marginLeft).toBe('')

    host.detach()
  })

  it('隐藏后布局刷新仍保持 display:none', () => {
    const host = attachPanelHost({ width: 400 })

    host.setVisible(false)
    host.setLayout({ left: 40, width: 300 })

    expect(host.host.style.display).toBe('none')

    host.detach()
  })

  it('隐藏后宽度刷新仍不可见，重新显示后布局刷新恢复可见', () => {
    const host = attachPanelHost({ width: 400 })

    host.setVisible(false)
    host.setWidth(300)
    expect(host.host.style.display).toBe('none')

    host.setVisible(true)
    host.setLayout({ left: 40, width: 300 })
    expect(host.host.style.display).toBe('')

    host.detach()
  })

  it('隐藏不等于 detach：host 元素与 __aivoyaPanel 引用仍在，只是不可见', () => {
    const host = attachPanelHost({ width: 400 })
    host.setVisible(false)

    const hostElement = host.host as HTMLElement & { __aivoyaPanel?: unknown }
    expect(document.getElementById(PANEL_HOST_ID)).not.toBeNull()
    expect(hostElement.__aivoyaPanel).toBe(host)
    expect(document.documentElement.classList.contains('aivoya-panel-open')).toBe(true)

    host.detach()
  })

  it('幂等：连续两次 setVisible(false) 或 setVisible(true) 不出错、状态不变', () => {
    const host = attachPanelHost({ width: 400 })

    host.setVisible(false)
    host.setVisible(false)
    expect(host.host.style.display).toBe('none')

    host.setVisible(true)
    host.setVisible(true)
    expect(host.host.style.display).toBe('')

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
    const host = attachPanelHost({ width: 400 })
    const onLayoutChange = vi.fn()
    const controller = startAnchoredOverlay(document, host, { onLayoutChange })

    expect(host.host.style.width).toBe(`${Math.min(PANEL_WIDTH, 373 - 16)}px`)
    expect(onLayoutChange).toHaveBeenCalledWith(expect.objectContaining({ containerFound: true, collapsed: false }))

    controller.stop()
    host.detach()
  })

  it('startAnchoredOverlay：找不到容器时回退贴视口左缘', () => {
    const host = attachPanelHost({ width: 400 })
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

    const host = attachPanelHost({ width: 400 })
    const controller = startAnchoredOverlay(document, host)

    expect(host.host.style.width).toBe('312px')

    controller.stop()
    host.detach()
  })

  it('startAnchoredOverlay：换一个 aside 宽度，面板宽度跟着变——证明是镜像而不是写死的', () => {
    const main = stubMain([{ width: 1128, left: 373 }], 1874)
    main.appendChild(stubAside(280))

    const host = attachPanelHost({ width: 400 })
    const controller = startAnchoredOverlay(document, host)

    expect(host.host.style.width).toBe('280px')

    controller.stop()
    host.detach()
  })

  it('startAnchoredOverlay：resize 后重算，aside 实测宽度变了面板宽度也跟着实时同步', async () => {
    const main = stubMain([{ width: 1128, left: 373 }], 1874)
    const aside = stubAside(312)
    main.appendChild(aside)

    const host = attachPanelHost({ width: 400 })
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

    const host = attachPanelHost({ width: 400 })
    const controller = startAnchoredOverlay(document, host)

    expect(PANEL_WIDTH).toBe(312)
    expect(host.host.style.width).toBe(`${PANEL_WIDTH}px`)

    controller.stop()
    host.detach()
  })

  it('refresh() 立即按最新的用户收起偏好重算，不用等 resize', () => {
    stubMain([{ width: 1128, left: 373 }], 1874)
    const host = attachPanelHost({ width: 400 })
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
    const host = attachPanelHost({ width: 400 })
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

  it('真机回归：首轮几何偏窄误判强制折叠，仅靠 DOM 结构变化（不触发 resize、不改旧节点尺寸）也能自动恢复', async () => {
    // 视口 1874：节点 A 的 left=100 < ANCHOR_DETAIL_MIN_GAP_PX(240)，首轮判定折叠——
    // 这一步符合预期，不是 bug（居中校验：rightGap=1874-100-1674=100=left）。
    const main = stubMain([{ width: 1674, left: 100 }], 1874)
    const host = attachPanelHost({ width: 400 })
    const onLayoutChange = vi.fn()
    // getUserCollapsed 明确传 () => false：模拟真机确认过的前提——用户没手动折叠过，
    // storage 里的偏好本来就是未折叠；bug 出在空间判定本身，不是用户偏好。
    const controller = startAnchoredOverlay(document, host, {
      getUserCollapsed: () => false,
      onLayoutChange,
      debounceMs: 10,
    })

    expect(onLayoutChange).toHaveBeenLastCalledWith(expect.objectContaining({ collapsed: true, containerFound: true }))
    expect(host.host.style.width).toBe(`${RAIL_WIDTH}px`)

    onLayoutChange.mockClear()

    // 不改节点 A 的 getBoundingClientRect（那是在测 ResizeObserver，不是这条要验证的路径）。
    // 真正做 DOM 结构变化：移除节点 A，插入几何已就绪的新节点 B——模拟 LinkedIn 把内容
    // 容器整个卸载重挂成新节点这一真实行为。视口仍是 1874：节点 B 的 left=373、
    // width=1128，这组数字在文件里其它用例已经验证过是合法的居中容器
    // （rightGap=1874-373-1128=373=left，空隙 373 >= 240，不再需要折叠）。
    const nodeA = main.firstElementChild as HTMLElement
    nodeA.remove()
    const nodeB = document.createElement('div')
    nodeB.getBoundingClientRect = () => ({
      width: 1128, left: 373, top: 0, right: 373 + 1128, bottom: 10, height: 10, x: 373, y: 0, toJSON: () => ({}),
    })
    main.appendChild(nodeB)

    // 关键：不 dispatch resize 事件，只等 MutationObserver 触发的 schedule() 合并延迟。
    await new Promise((resolve) => setTimeout(resolve, 40))

    expect(onLayoutChange).toHaveBeenCalledWith(expect.objectContaining({ collapsed: false, containerFound: true }))
    expect(host.host.style.width).not.toBe(`${RAIL_WIDTH}px`)

    controller.stop()
    host.detach()
  })

  it('真机回归：右栏 aside 首轮还没渲染时，回退宽度不等于强制折叠；随后 aside 靠 DOM 新增（不是 resize）追上镜像宽度', async () => {
    const main = stubMain([{ width: 1128, left: 373 }], 1874)
    const host = attachPanelHost({ width: 400 })
    const onLayoutChange = vi.fn()
    const controller = startAnchoredOverlay(document, host, { onLayoutChange, debounceMs: 10 })

    // 没有 aside 时 findRightRailContainer 返回 null，回退到固定 PANEL_WIDTH——
    // 但这条回退和「是否强制折叠」是两件独立的事：空隙本身够（373 >= 240），
    // collapsed 不该因为「镜像源还没找到」就跟着变成 true。
    expect(host.host.style.width).toBe(`${PANEL_WIDTH}px`)
    expect(onLayoutChange).toHaveBeenLastCalledWith(expect.objectContaining({ collapsed: false, containerFound: true }))

    onLayoutChange.mockClear()

    // 真正的 DOM 新增（触发 childList mutation），不 dispatch resize。
    const aside = document.createElement('aside')
    aside.getBoundingClientRect = () => ({
      width: 280, left: 1520, top: 0, right: 1800, bottom: 10, height: 10, x: 1520, y: 0, toJSON: () => ({}),
    })
    main.appendChild(aside)

    await new Promise((resolve) => setTimeout(resolve, 40))

    expect(host.host.style.width).toBe('280px')
    expect(onLayoutChange).toHaveBeenCalledWith(expect.objectContaining({ collapsed: false }))

    controller.stop()
    host.detach()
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
