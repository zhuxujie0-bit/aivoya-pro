import { createRoot, type Root } from 'react-dom/client'

import { ExtensionPanelApp } from './ExtensionPanelApp'
import { attachPanelHost, observeRouteChanges, PANEL_WIDTH, RAIL_WIDTH, watchHostAttachment, type PanelHost } from './panel-mount'

declare global {
  interface Window { __aivoyaPanelBooted?: boolean }
}

/**
 * 内容脚本入口：把 Aivoya 面板注入当前 LinkedIn 页面。
 *
 * 只做界面注入与状态读取。不点击页面、不提交表单、不触发登录，
 * 也不读取 Cookie、密码或浏览器存储。
 */
export function bootPanel(): { readonly panel: PanelHost; readonly root: Root; readonly dispose: () => void } {
  const panel = attachPanelHost({ width: PANEL_WIDTH })
  const root = createRoot(panel.mountPoint)

  root.render(<ExtensionPanelApp onCollapseChange={(collapsed) => panel.setWidth(collapsed ? RAIL_WIDTH : PANEL_WIDTH)} />)

  // SPA 换页后重新读取登录态；LinkedIn 不刷新页面，没有这一步面板会停在旧状态。
  const stopRouteObserver = observeRouteChanges(window, () => {
    window.dispatchEvent(new CustomEvent('aivoya:route-change'))
  }, { dedupe: true })

  // LinkedIn 偶尔会重写 body 子树并连带移走宿主，观察到就接回去。
  const stopHostWatch = watchHostAttachment(panel, () => panel.reattach())

  return {
    panel,
    root,
    dispose: () => {
      stopRouteObserver()
      stopHostWatch()
      root.unmount()
      panel.detach()
      window.__aivoyaPanelBooted = false
    },
  }
}

// MV3 更新后内容脚本可能被重复注入，这里保证只启动一次。
if (!window.__aivoyaPanelBooted) {
  window.__aivoyaPanelBooted = true
  bootPanel()
}
