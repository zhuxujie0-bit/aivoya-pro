import { createRoot, type Root } from 'react-dom/client'

import { ExtensionPanelApp } from './ExtensionPanelApp'
import { readLayoutMode, writeLayoutMode, type LayoutMode } from './layout-mode'
import {
  attachPanelHost, observeRouteChanges, PANEL_WIDTH, RAIL_WIDTH, startAnchoredOverlay, startForceLayoutFix,
  watchHostAttachment, type AnchoredOverlayController, type PanelHost,
} from './panel-mount'

declare global {
  interface Window { __aivoyaPanelBooted?: boolean }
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
  let anchor: AnchoredOverlayController | null = null
  renderApp(false)
  if (mode === 'OVERLAY') {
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

  return {
    panel,
    root,
    dispose: () => {
      stopRouteObserver()
      stopHostWatch()
      stopForceFix?.()
      anchor?.stop()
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
