import { createRoot, type Root } from 'react-dom/client'

import { ExtensionPanelApp } from './ExtensionPanelApp'
import { readLayoutMode, writeLayoutMode, type LayoutMode } from './layout-mode'
import {
  attachPanelHost, observeRouteChanges, PANEL_WIDTH, RAIL_WIDTH, startAnchoredOverlay, startForceLayoutFix,
  watchHostAttachment, type AnchoredOverlayController, type PanelHost,
} from './panel-mount'
import { readPanelVisible, writePanelVisible } from './panel-visibility'

declare global {
  interface Window { __aivoyaPanelBooted?: boolean }
}

/** 点击扩展工具栏图标时 service worker 发来的整体显隐开关通知（见 edge-extension/service-worker.js 的 handleActionClick）。 */
const PANEL_TOGGLE_MESSAGE_TYPE = 'AIVOYA_PANEL_TOGGLE'

interface RuntimeMessage {
  readonly type?: string
}

interface ChromeRuntimeLike {
  readonly onMessage: {
    addListener(callback: (message: RuntimeMessage) => void): void
    removeListener(callback: (message: RuntimeMessage) => void): void
  }
}

/** 沿用 layout-mode.ts / panel-visibility.ts 的写法：局部类型断言读 chrome 全局，不引入 @types/chrome。 */
function chromeRuntime(scope: typeof globalThis = globalThis): ChromeRuntimeLike | null {
  const runtime = (scope as { chrome?: { runtime?: ChromeRuntimeLike } }).chrome?.runtime
  return runtime ?? null
}

/**
 * 内容脚本入口：把 Aivoya 面板注入当前 LinkedIn 页面。
 *
 * 只做界面注入与状态读取。不点击页面、不提交表单、不触发登录，
 * 也不读取 Cookie、密码或浏览器存储（除了自己的布局方案设置）。
 *
 * 四条布局路线由 chrome.storage.local 里的一个开关决定（见 layout-mode.ts）：
 * - SIDE_PANEL：交给浏览器原生侧边栏（sidepanel.html），这里完全不注入面板，
 *   避免和原生侧边栏出现两份重复 UI。
 * - OVERLAY：面板浮在页面之上，不推挤 LinkedIn 的布局。
 * - FORCE_CSS：面板推挤页面（margin-left），并额外跑一遍强改扫描。
 * - POPUP：交给独立弹窗窗口（同样是 sidepanel.html，由 service worker 用
 *   chrome.windows.create 打开），这里同样完全不注入面板，避免页面上叠出
 *   一份和弹窗重复的 UI。
 */
export async function bootPanel(): Promise<{ readonly panel: PanelHost; readonly root: Root; readonly dispose: () => void } | null> {
  const mode = await readLayoutMode()
  if (mode === 'SIDE_PANEL' || mode === 'POPUP') return null

  const panel = attachPanelHost({ width: PANEL_WIDTH, mode: mode === 'OVERLAY' ? 'OVERLAY' : 'PUSH' })
  const root = createRoot(panel.mountPoint)

  const stopForceFix = mode === 'FORCE_CSS' ? startForceLayoutFix(document, panel.host) : null

  // 详情面板折叠偏好（用户在窄条上手动切换的那个），OVERLAY 模式下锚定重算要用它
  // 判断「空隙充足时该不该展开」；非 OVERLAY 模式下直接决定推挤宽度。
  let userDetailCollapsed = false

  const renderApp = (forceDetailCollapsed: boolean) => {
    root.render(<ExtensionPanelApp
      onDetailCollapsedChange={(collapsed) => {
        userDetailCollapsed = collapsed
        if (mode === 'OVERLAY') anchor?.refresh()
        else panel.setWidth(collapsed ? RAIL_WIDTH : PANEL_WIDTH)
      }}
      forceDetailCollapsed={forceDetailCollapsed}
      layoutMode={mode}
      onLayoutModeChange={(next: LayoutMode) => { void writeLayoutMode(next).then(() => window.location.reload()) }}
    />)
  }

  // 「相对框头」锚定定位（见任务二）：只升级 OVERLAY，PUSH/FORCE_CSS 本来就把
  // 页面整体推开，面板天然贴在视口左缘，不需要跟着内容容器走。
  //
  // hostname 防御性判断：manifest 已经把这个内容脚本限定只注入 https://www.linkedin.com/*，
  // 这里的判断只是不再默认信任这条隐式保证——真出现误注入到别的域名，或者单测直接 import
  // 这个模块跑在 jsdom 默认地址下，都不该启动这套动态锚定重算（面板仍然正常挂载显示）。
  let anchor: AnchoredOverlayController | null = null
  renderApp(false)
  if (mode === 'OVERLAY' && window.location.hostname === 'www.linkedin.com') {
    anchor = startAnchoredOverlay(document, panel, {
      getUserCollapsed: () => userDetailCollapsed,
      onLayoutChange: (layout) => renderApp(layout.collapsed && !userDetailCollapsed),
    })
  }

  // SPA 换页后重新读取登录态；LinkedIn 不刷新页面，没有这一步面板会停在旧状态。
  const stopRouteObserver = observeRouteChanges(window, () => {
    window.dispatchEvent(new CustomEvent('aivoya:route-change'))
    // 换页后内容容器可能整个换掉（比如从资料页跳到搜索结果页），重新找一次参照物。
    anchor?.refresh()
  }, { dedupe: true })

  // LinkedIn 偶尔会重写 body 子树并连带移走宿主，观察到就接回去。
  const stopHostWatch = watchHostAttachment(panel, () => panel.reattach())

  // 面板整体显隐（点击扩展工具栏图标）：与上面的 userDetailCollapsed（详情面板折叠，
  // 保留一个小把手）是两套正交的偏好，各自持久化在不同的 storage key 下，互不影响——
  // 这里管的是「整个面板消失/出现」。
  let panelVisible = await readPanelVisible()
  panel.setVisible(panelVisible)
  const handlePanelToggleMessage = (message: RuntimeMessage) => {
    if (message?.type !== PANEL_TOGGLE_MESSAGE_TYPE) return
    panelVisible = !panelVisible
    panel.setVisible(panelVisible)
    void writePanelVisible(panelVisible)
    // 通知型消息，不需要异步响应：不调用 sendResponse，也不返回 true。
  }
  const runtime = chromeRuntime()
  runtime?.onMessage.addListener(handlePanelToggleMessage)

  return {
    panel,
    root,
    dispose: () => {
      stopRouteObserver()
      stopHostWatch()
      stopForceFix?.()
      anchor?.stop()
      runtime?.onMessage.removeListener(handlePanelToggleMessage)
      root.unmount()
      panel.detach()
      window.__aivoyaPanelBooted = false
    },
  }
}

// MV3 更新后内容脚本可能被重复注入，这里保证只启动一次。
if (!window.__aivoyaPanelBooted) {
  window.__aivoyaPanelBooted = true
  void bootPanel().then((booted) => { if (!booted) window.__aivoyaPanelBooted = false })
}
