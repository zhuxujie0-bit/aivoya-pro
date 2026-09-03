import panelStyles from './panel.css?inline'

export const PANEL_HOST_ID = 'aivoya-linkedin-panel-host'
export const PANEL_OPEN_CLASS = 'aivoya-panel-open'
/** 图标栏已移除（见任务二），面板独立宽度收窄到 400。 */
export const PANEL_WIDTH = 400
/** 收起态只留一个小浮标，不再是 76px 的图标栏。 */
export const COLLAPSED_WIDTH = 44

/** 高于 LinkedIn 自身所有浮层，但仍低于浏览器 UI 上限，避免遮挡扩展弹窗。 */
const PANEL_Z_INDEX = '2147483000'

export type PanelHostMode = 'PUSH' | 'OVERLAY'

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
  /**
   * PUSH（默认）：给 documentElement 加 margin-left，页面整体让开面板宽度——
   * 这是「方向三」的地基。
   * OVERLAY：面板浮在页面之上，不改 documentElement，LinkedIn 保留原始（完整）布局——
   * 这是「方向二」。
   */
  readonly mode?: PanelHostMode
}

/**
 * 在当前页面挂一个 Shadow DOM 面板宿主。
 *
 * 幂等：MV3 更新后重复注入内容脚本时复用已有宿主，不会叠出第二个面板。
 * PUSH 模式下用 documentElement 的 margin-left 把页面整体右移，页面自身的 sticky
 * 顶栏会跟随；面板本身 fixed 贴左，因此贴右的浮层（如 LinkedIn 消息气泡）位置不变。
 * OVERLAY 模式下完全不碰 documentElement，只是把面板浮上去，用阴影和右侧描边
 * 让它看起来是浮层而不是页面的一部分。
 */
export function attachPanelHost({ doc = document, width = PANEL_WIDTH, styles = panelStyles, mode = 'PUSH' }: AttachPanelOptions = {}): PanelHost {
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
  host.setAttribute('data-aivoya-mode', mode)
  applyHostLayout(host, width, mode)

  const shadowRoot = host.attachShadow({ mode: 'open' })
  const style = doc.createElement('style')
  style.textContent = styles
  const mountPoint = doc.createElement('div')
  mountPoint.id = 'aivoya-panel-root'
  mountPoint.style.height = '100%'
  shadowRoot.append(style, mountPoint)

  const place = () => {
    if (!host.isConnected) (doc.body ?? root).appendChild(host)
    if (mode === 'PUSH') root.style.setProperty('margin-left', `${currentWidth}px`, 'important')
    root.classList.add(PANEL_OPEN_CLASS)
  }

  let currentWidth = width
  const panel: PanelHost = {
    host,
    shadowRoot,
    mountPoint,
    setWidth(next) {
      currentWidth = next
      applyHostLayout(host, next, mode)
      if (mode === 'PUSH') root.style.setProperty('margin-left', `${next}px`, 'important')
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

function applyHostLayout(host: HTMLElement, width: number, mode: PanelHostMode) {
  host.style.cssText = [
    'position: fixed', 'top: 0', 'left: 0',
    `width: ${width}px`, 'height: 100vh',
    `z-index: ${PANEL_Z_INDEX}`,
    'margin: 0', 'padding: 0', 'border: 0',
    'contain: layout style',
    ...(mode === 'OVERLAY' ? ['box-shadow: 6px 0 24px rgba(7, 26, 21, .22)'] : []),
  ].join('; ')
}

/* ------------------------------------------------------------------ *
 * 「方向三」：推页面 + 尽力而为地强改卡死在视口宽度的元素
 *
 * 已知脆弱：命中规则是启发式（元素宽度接近视口宽度、左边缘贴 0），
 * LinkedIn 用哈希 class（如 `_67a2ec9f`），没有稳定选择器可用。
 * LinkedIn 是高频变更的 SPA，新插入的节点靠 MutationObserver 补扫，
 * 但规则本身随时可能因为改版而失配——这正是它排在末选的原因。
 * ------------------------------------------------------------------ */

const FORCE_FIX_MARKER = 'aivoyaForceFit'
/** 超出视口多少像素才判定为「卡死在整屏宽度」，避免误伤本来就接近全宽的正常元素。 */
const FORCE_FIX_OVERSHOOT_PX = 40
/** 左边缘允许的误差：判定元素是不是贴在视口 0 位置（也就是压在面板底下）。 */
const FORCE_FIX_LEFT_TOLERANCE_PX = 4

function sweepFullBleedElements(doc: Document, host: HTMLElement): void {
  const view = doc.defaultView
  const viewportWidth = doc.documentElement.clientWidth
  if (!view || viewportWidth <= 0) return
  const candidates = (doc.body ?? doc.documentElement).querySelectorAll<HTMLElement>('*')
  candidates.forEach((element) => {
    if (host.contains(element) || element === host) return
    if (element.dataset[FORCE_FIX_MARKER] === '1') return
    const rect = element.getBoundingClientRect()
    if (rect.width <= 0) return
    const overshoot = rect.width - viewportWidth
    if (overshoot > FORCE_FIX_OVERSHOOT_PX && Math.abs(rect.left) <= FORCE_FIX_LEFT_TOLERANCE_PX) {
      element.dataset[FORCE_FIX_MARKER] = '1'
      element.style.setProperty('width', '100%', 'important')
      element.style.setProperty('max-width', '100%', 'important')
    }
  })
}

/**
 * 启动强改扫描：立即扫一次，此后每当页面 DOM 变化（LinkedIn 是 SPA，持续在变）
 * 就用 requestAnimationFrame 合并重扫，避免同一帧内扫多次。
 * 返回停止函数，卸载面板或切换到其它布局方向时调用。
 */
export function startForceLayoutFix(doc: Document, host: HTMLElement): () => void {
  const view = doc.defaultView ?? window
  let timer: ReturnType<typeof setTimeout> | null = null
  const schedule = () => {
    if (timer !== null) return
    timer = view.setTimeout(() => { timer = null; sweepFullBleedElements(doc, host) }, 0)
  }
  sweepFullBleedElements(doc, host)
  const observer = new MutationObserver(schedule)
  observer.observe(doc.body ?? doc.documentElement, { childList: true, subtree: true })
  return () => {
    observer.disconnect()
    if (timer !== null) view.clearTimeout(timer)
  }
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
