import panelStyles from './panel.css?inline'

export const PANEL_HOST_ID = 'aivoya-linkedin-panel-host'
export const PANEL_OPEN_CLASS = 'aivoya-panel-open'
export const PANEL_WIDTH = 476
export const RAIL_WIDTH = 76

/** 高于 LinkedIn 自身所有浮层，但仍低于浏览器 UI 上限，避免遮挡扩展弹窗。 */
const PANEL_Z_INDEX = '2147483000'

export interface PanelHost {
  readonly host: HTMLElement
  readonly shadowRoot: ShadowRoot
  readonly mountPoint: HTMLElement
  setWidth(width: number): void
  reattach(): void
  detach(): void
}

export interface AttachPanelOptions {
  readonly doc?: Document
  readonly width?: number
  readonly styles?: string
}

/**
 * 在当前页面挂一个 Shadow DOM 面板宿主，并把页面整体右移同样宽度。
 *
 * 幂等：MV3 更新后重复注入内容脚本时复用已有宿主，不会叠出第二个面板。
 * 右移用 documentElement 的 margin-left，页面自身的 sticky 顶栏会跟随；
 * 面板本身 fixed 贴左，因此贴右的浮层（如 LinkedIn 消息气泡）位置不变。
 */
export function attachPanelHost({ doc = document, width = PANEL_WIDTH, styles = panelStyles }: AttachPanelOptions = {}): PanelHost {
  const existing = doc.getElementById(PANEL_HOST_ID) as (HTMLElement & { __aivoyaPanel?: PanelHost }) | null
  if (existing?.__aivoyaPanel) {
    existing.__aivoyaPanel.setWidth(width)
    return existing.__aivoyaPanel
  }

  const root = doc.documentElement
  const previousMarginLeft = root.style.getPropertyValue('margin-left')
  const previousMarginPriority = root.style.getPropertyPriority('margin-left')

  const host = doc.createElement('div') as HTMLElement & { __aivoyaPanel?: PanelHost }
  host.id = PANEL_HOST_ID
  host.setAttribute('data-aivoya', 'panel-host')
  applyHostLayout(host, width)

  const shadowRoot = host.attachShadow({ mode: 'open' })
  const style = doc.createElement('style')
  style.textContent = styles
  const mountPoint = doc.createElement('div')
  mountPoint.id = 'aivoya-panel-root'
  mountPoint.style.height = '100%'
  shadowRoot.append(style, mountPoint)

  const place = () => {
    if (!host.isConnected) (doc.body ?? root).appendChild(host)
    root.style.setProperty('margin-left', `${currentWidth}px`, 'important')
    root.classList.add(PANEL_OPEN_CLASS)
  }

  let currentWidth = width
  const panel: PanelHost = {
    host,
    shadowRoot,
    mountPoint,
    setWidth(next) {
      currentWidth = next
      applyHostLayout(host, next)
      root.style.setProperty('margin-left', `${next}px`, 'important')
    },
    reattach: place,
    detach() {
      host.remove()
      delete host.__aivoyaPanel
      root.classList.remove(PANEL_OPEN_CLASS)
      if (previousMarginLeft) root.style.setProperty('margin-left', previousMarginLeft, previousMarginPriority)
      else root.style.removeProperty('margin-left')
      if (root.getAttribute('style') === '') root.removeAttribute('style')
    },
  }

  host.__aivoyaPanel = panel
  place()
  return panel
}

function applyHostLayout(host: HTMLElement, width: number) {
  host.style.cssText = [
    'position: fixed', 'top: 0', 'left: 0',
    `width: ${width}px`, 'height: 100vh',
    `z-index: ${PANEL_Z_INDEX}`,
    'margin: 0', 'padding: 0', 'border: 0',
    'contain: layout style',
  ].join('; ')
}

export interface RouteObserverOptions {
  /** 同一个 URL 连续触发时只回调一次。 */
  readonly dedupe?: boolean
}

/**
 * 监听 LinkedIn 的 SPA 路由变化。
 * pushState/replaceState 不派发事件，必须打补丁；popstate 与 hashchange 覆盖前进后退。
 * 补丁按嵌套顺序还原，重复安装再逐个卸载后仍回到原生实现。
 */
export function observeRouteChanges(
  win: Window,
  onChange: (url: string) => void,
  { dedupe = false }: RouteObserverOptions = {},
): () => void {
  const history = win.history
  const nativePush = history.pushState
  const nativeReplace = history.replaceState
  let lastUrl = win.location.href
  let stopped = false

  const notify = () => {
    if (stopped) return
    const url = win.location.href
    if (dedupe && url === lastUrl) return
    lastUrl = url
    onChange(url)
  }

  history.pushState = function patchedPushState(...args: Parameters<History['pushState']>) {
    const result = nativePush.apply(this, args)
    notify()
    return result
  }
  history.replaceState = function patchedReplaceState(...args: Parameters<History['replaceState']>) {
    const result = nativeReplace.apply(this, args)
    notify()
    return result
  }
  win.addEventListener('popstate', notify)
  win.addEventListener('hashchange', notify)

  return () => {
    stopped = true
    if (history.pushState !== nativePush) history.pushState = nativePush
    if (history.replaceState !== nativeReplace) history.replaceState = nativeReplace
    win.removeEventListener('popstate', notify)
    win.removeEventListener('hashchange', notify)
  }
}

/**
 * LinkedIn 的 SPA 有时会重写 body 子树并连带移走宿主。
 * 观察到宿主离开文档就立即接回去，避免面板静默消失。
 */
export function watchHostAttachment(panel: PanelHost, onDetached: () => void): () => void {
  const doc = panel.host.ownerDocument
  const target = doc.body ?? doc.documentElement
  const observer = new MutationObserver(() => {
    if (!panel.host.isConnected) onDetached()
  })
  observer.observe(target, { childList: true, subtree: false })
  return () => observer.disconnect()
}
