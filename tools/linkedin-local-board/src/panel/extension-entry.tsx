import { createRoot, type Root } from 'react-dom/client'

import { ExtensionPanelApp } from './ExtensionPanelApp'
import {
  attachPanelHost, observeRouteChanges, PANEL_WIDTH, startAnchoredOverlay,
  watchHostAttachment, type AnchoredOverlayController, type PanelHost,
} from './panel-mount'
import { PANEL_VISIBLE_STORAGE_KEY, readPanelVisible, writePanelVisible } from './panel-visibility'

declare global {
  interface Window { __aivoyaPanelBooted?: boolean }
}

/** 点击扩展工具栏图标时 service worker 发来的整体显隐开关通知（见 edge-extension/service-worker.js 的 handleActionClick）。 */
const PANEL_TOGGLE_MESSAGE_TYPE = 'AIVOYA_PANEL_TOGGLE'
/**
 * 面板头部「弹出到独立窗口」按钮发给 service worker 的请求：service worker 用
 * openOrFocusPopupWindow() 开/聚焦弹窗，并把 aivoyaPanelVisible 写成 false
 * （见 service-worker.js 的 handlePanelPopout）。这里不等它的响应，也不自己
 * 直接隐藏——统一交给下面的 storage.onChanged 监听来应用，避免两处状态各自为政。
 */
const PANEL_POPOUT_MESSAGE_TYPE = 'AIVOYA_PANEL_POPOUT'

interface RuntimeMessage {
  readonly type?: string
}

interface ChromeRuntimeLike {
  readonly onMessage: {
    addListener(callback: (message: RuntimeMessage) => void): void
    removeListener(callback: (message: RuntimeMessage) => void): void
  }
  sendMessage(message: unknown): Promise<unknown>
}

/** 沿用 panel-visibility.ts 的写法：局部类型断言读 chrome 全局，不引入 @types/chrome。 */
function chromeRuntime(scope: typeof globalThis = globalThis): ChromeRuntimeLike | null {
  const runtime = (scope as { chrome?: { runtime?: ChromeRuntimeLike } }).chrome?.runtime
  return runtime ?? null
}

interface StorageChange {
  readonly newValue?: unknown
}

interface ChromeStorageOnChangedLike {
  addListener(callback: (changes: Record<string, StorageChange>, areaName: string) => void): void
  removeListener(callback: (changes: Record<string, StorageChange>, areaName: string) => void): void
}

function chromeStorageOnChanged(scope: typeof globalThis = globalThis): ChromeStorageOnChangedLike | null {
  const onChanged = (scope as { chrome?: { storage?: { onChanged?: ChromeStorageOnChangedLike } } }).chrome?.storage?.onChanged
  return onChanged ?? null
}

/**
 * 内容脚本入口：把 Aivoya 面板注入当前 LinkedIn 页面。
 *
 * 只做界面注入与状态读取。不点击页面、不提交表单、不触发登录，
 * 也不读取 Cookie、密码或浏览器存储（除了自己的显隐设置）。
 *
 * 面板形态已收敛为一个：页面内悬浮层，镜像 LinkedIn 右栏宽度、锚定内容区左空隙、
 * 零遮挡（见 panel-mount.ts 的 startAnchoredOverlay）。四条并行的「布局方向」
 * （原生侧边栏 / 悬浮层 / 强改 CSS / 独立弹窗）已删除；独立弹窗降级为面板头部
 * 「弹出到独立窗口」按钮触达的可选形态，与页面内面板互相可达（见下方
 * PANEL_POPOUT_MESSAGE_TYPE 与 storage.onChanged 监听）。
 */
export async function bootPanel(): Promise<{ readonly panel: PanelHost; readonly root: Root; readonly dispose: () => void }> {
  const panel = attachPanelHost({ width: PANEL_WIDTH })
  const root = createRoot(panel.mountPoint)

  // 详情面板折叠偏好（用户在窄条上手动切换的那个），锚定重算要用它
  // 判断「空隙充足时该不该展开」。
  let userDetailCollapsed = false

  const runtime = chromeRuntime()
  const requestPopout = () => { void runtime?.sendMessage({ type: PANEL_POPOUT_MESSAGE_TYPE })?.catch?.(() => undefined) }

  const renderApp = (forceDetailCollapsed: boolean) => {
    root.render(<ExtensionPanelApp
      onDetailCollapsedChange={(collapsed) => {
        userDetailCollapsed = collapsed
        anchor?.refresh()
      }}
      forceDetailCollapsed={forceDetailCollapsed}
      onPopout={requestPopout}
    />)
  }

  // 「相对框头」锚定定位：见 panel-mount.ts 的 startAnchoredOverlay。
  //
  // hostname 防御性判断：manifest 已经把这个内容脚本限定只注入 https://www.linkedin.com/*，
  // 这里的判断只是不再默认信任这条隐式保证——真出现误注入到别的域名，或者单测直接 import
  // 这个模块跑在 jsdom 默认地址下，都不该启动这套动态锚定重算（面板仍然正常挂载显示）。
  let anchor: AnchoredOverlayController | null = null
  renderApp(false)
  if (window.location.hostname === 'www.linkedin.com') {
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

  // 面板整体显隐：点击扩展工具栏图标（AIVOYA_PANEL_TOGGLE 消息，本页面自己翻转 +
  // 持久化）、或者弹出/收回独立窗口（service worker 写 storage，见下面的
  // storage.onChanged 监听）都会改变这份状态，两条路径互不冲突——
  // 后者写入的新值最终也会经由 storage.onChanged 在本地同步一次，是幂等的。
  let panelVisible = await readPanelVisible()
  panel.setVisible(panelVisible)
  const handlePanelToggleMessage = (message: RuntimeMessage) => {
    if (message?.type !== PANEL_TOGGLE_MESSAGE_TYPE) return
    panelVisible = !panelVisible
    panel.setVisible(panelVisible)
    void writePanelVisible(panelVisible)
    // 通知型消息，不需要异步响应：不调用 sendResponse，也不返回 true。
  }
  runtime?.onMessage.addListener(handlePanelToggleMessage)

  // 弹出到独立窗口 / 从独立窗口收回都由 service worker 写 aivoyaPanelVisible 驱动
  // （见 service-worker.js 的 handlePanelPopout/handlePanelRetract 与 windows.onRemoved，
  // 弹窗被用户直接点 × 关闭时走的是同一条收尾路径）；这里只负责跟着 storage 变化
  // 同步本地显隐，不关心是谁写的、经由什么按钮写的。
  const handleStorageChange = (changes: Record<string, StorageChange>, areaName: string) => {
    if (areaName !== 'local') return
    const change = changes[PANEL_VISIBLE_STORAGE_KEY]
    if (!change || typeof change.newValue !== 'boolean' || change.newValue === panelVisible) return
    panelVisible = change.newValue
    panel.setVisible(panelVisible)
  }
  const storageOnChanged = chromeStorageOnChanged()
  storageOnChanged?.addListener(handleStorageChange)

  return {
    panel,
    root,
    dispose: () => {
      stopRouteObserver()
      stopHostWatch()
      anchor?.stop()
      runtime?.onMessage.removeListener(handlePanelToggleMessage)
      storageOnChanged?.removeListener(handleStorageChange)
      root.unmount()
      panel.detach()
      window.__aivoyaPanelBooted = false
    },
  }
}

// MV3 更新后内容脚本可能被重复注入，这里保证只启动一次。
if (!window.__aivoyaPanelBooted) {
  window.__aivoyaPanelBooted = true
  void bootPanel()
}
