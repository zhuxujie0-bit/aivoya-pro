import panelStyles from './panel.css?inline'

export const PANEL_HOST_ID = 'aivoya-linkedin-panel-host'
export const PANEL_OPEN_CLASS = 'aivoya-panel-open'
/** 面板默认/回退宽度：镜像 LinkedIn 真实页面右栏（aside）实测宽度 312px；只在找不到右栏参照物时才用这个固定值。同时也是回退场景下锚定展开态的宽度上限。 */
export const PANEL_WIDTH = 312
/** 收起后贴内容区左缘的小把手宽度（不超过 32px）。常驻窄条 UI 已删除（另一个并行改动），这不再是常驻窄条的宽度。 */
export const RAIL_WIDTH = 32
/** @deprecated 旧的「收起成浮标」宽度，浮标已被常驻窄条取代。仅为兼容旧引用保留，值等于 RAIL_WIDTH。 */
export const COLLAPSED_WIDTH = RAIL_WIDTH

/** 高于 LinkedIn 自身所有浮层，但仍低于浏览器 UI 上限，避免遮挡扩展弹窗。 */
const PANEL_Z_INDEX = '2147483000'

export type PanelHostMode = 'PUSH' | 'OVERLAY'

export interface PanelLayout {
  readonly left: number
  readonly width: number
}

export interface PanelHost {
  readonly host: HTMLElement
  readonly shadowRoot: ShadowRoot
  readonly mountPoint: HTMLElement
  setWidth(width: number): void
  /** OVERLAY 模式下的锚定定位用这个：一次性设定 left 与 width。 */
  setLayout(layout: PanelLayout): void
  /** 整体显隐（不同于详情面板折叠）：隐藏时面板完全不可见，PUSH 模式下也不再推挤页面；
   *  React 挂载点、host 元素本身都保留在文档里（不等价于 detach()），
   *  切回可见时状态原样恢复，不丢用户已经填在表单里的内容。 */
  setVisible(visible: boolean): void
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
  applyHostLayout(host, 0, width, mode)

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
  let currentLeft = 0
  const panel: PanelHost = {
    host,
    shadowRoot,
    mountPoint,
    setWidth(next) {
      currentWidth = next
      applyHostLayout(host, currentLeft, next, mode)
      if (mode === 'PUSH') root.style.setProperty('margin-left', `${next}px`, 'important')
    },
    setLayout({ left, width: next }) {
      currentLeft = left
      currentWidth = next
      applyHostLayout(host, left, next, mode)
      if (mode === 'PUSH') root.style.setProperty('margin-left', `${next}px`, 'important')
    },
    setVisible(visible) {
      if (visible) {
        host.style.removeProperty('display')
        if (mode === 'PUSH') root.style.setProperty('margin-left', `${currentWidth}px`, 'important')
        return
      }
      host.style.setProperty('display', 'none')
      if (mode === 'PUSH') {
        root.style.removeProperty('margin-left')
        if (root.getAttribute('style') === '') root.removeAttribute('style')
      }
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

function applyHostLayout(host: HTMLElement, left: number, width: number, mode: PanelHostMode) {
  // 「原生质感」的一部分：面板不再用阴影/描边把自己标成浮层，纯靠背景色差与卡片边框融入页面。
  void mode
  host.style.cssText = [
    'position: fixed', 'top: 0', `left: ${left}px`,
    `width: ${width}px`, 'height: 100vh',
    `z-index: ${PANEL_Z_INDEX}`,
    'margin: 0', 'padding: 0', 'border: 0',
    'contain: layout style',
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

/* ------------------------------------------------------------------ *
 * 「相对框头」定位：锚定 LinkedIn 内容容器的左边缘，不锚定视口。
 *
 * 实测事实（铭哥 F12 级分析，直接采用，不复测）：LinkedIn 内容区是
 * 「定宽容器 + margin auto 居中」。视口 1874 时容器 1128 宽、左空隙 373px；
 * 视口 1400 时仍 1128 宽、左空隙 136px；视口 1100 时容器降档到 960 宽、
 * 左空隙 70px。空隙 = (视口宽 − 容器宽) ÷ 2，因此左右空隙近似相等。
 *
 * 只用于 OVERLAY 模式；PUSH 模式把页面整体推开，面板本来就贴在视口左缘，
 * 不需要锚定。不新增第五条布局路线。
 * ------------------------------------------------------------------ */

/** 内容容器至少要有这么宽，太窄的候选（导航条里的小方块之类）不算。 */
export const CONTENT_CONTAINER_MIN_WIDTH_PX = 600
/** 内容容器左边缘至少要离视口这么远，贴在 0 附近的元素（比如页头整条）不算。 */
export const CONTENT_CONTAINER_MIN_LEFT_PX = 40
/** 判定「水平居中」的左右空隙允许误差。 */
export const CONTENT_CONTAINER_CENTER_TOLERANCE_PX = 20
/** 面板右边缘与内容容器左边缘之间留的呼吸空隙。 */
export const ANCHOR_EDGE_GAP_PX = 8
/** 面板左边缘贴视口时的最小内边距，避免完全贴 0 显得突兀。 */
export const ANCHOR_MIN_LEFT_PX = 8
/** 空隙小于这个值时，展开详情面板会盖住内容，强制收起到只剩窄条。 */
export const ANCHOR_DETAIL_MIN_GAP_PX = 240

/**
 * 在 `main` 的后代里，按几何特征找第一个「定宽且水平居中」的内容容器：
 * 宽度达标、左边缘不贴视口、左右空隙近似相等。绝不用 LinkedIn 的哈希 class——
 * 那些随时会因改版失配。找不到就返回 null，调用方回退到旧的贴视口左缘行为。
 */
export function findContentContainer(doc: Document): HTMLElement | null {
  const main = doc.querySelector('main')
  if (!main) return null
  const viewportWidth = doc.documentElement.clientWidth
  if (viewportWidth <= 0) return null

  const candidates = main.querySelectorAll<HTMLElement>('*')
  for (const element of candidates) {
    const rect = element.getBoundingClientRect()
    if (rect.width < CONTENT_CONTAINER_MIN_WIDTH_PX) continue
    if (rect.left <= CONTENT_CONTAINER_MIN_LEFT_PX) continue
    const rightGap = viewportWidth - rect.right
    if (Math.abs(rect.left - rightGap) >= CONTENT_CONTAINER_CENTER_TOLERANCE_PX) continue
    return element
  }
  return null
}

/** 目前只认 main 下的 aside——LinkedIn 真实页面右栏就是这个语义元素，不用哈希 class。
 *  多个 aside 时取最后一个（通常最贴近正文、最像“侧边栏”而不是导航容器）。找不到返回 null。 */
export function findRightRailContainer(doc: Document): HTMLElement | null {
  const main = doc.querySelector('main')
  if (!main) return null
  const asides = [...main.querySelectorAll<HTMLElement>('aside')]
  return asides.length > 0 ? asides[asides.length - 1] : null
}

export interface AnchoredLayout extends PanelLayout {
  /** 空隙不足以放下展开的详情面板，被迫收起到只剩窄条。 */
  readonly collapsed: boolean
}

export interface AnchoredLayoutOptions {
  /** 展开态的面板宽度上限，默认等于 PANEL_WIDTH（312）。 */
  readonly panelMaxWidth?: number
  /** 收起态（把手）的宽度，默认等于 RAIL_WIDTH（32）。 */
  readonly railWidth?: number
  /** 空隙小于这个值就强制收起，默认 ANCHOR_DETAIL_MIN_GAP_PX（240）。 */
  readonly minDetailGap?: number
  /** 用户自己选择的收起偏好；空隙充足时按这个来，不充足时无论如何都收起。 */
  readonly forceCollapsed?: boolean
}

/**
 * 纯函数：给定内容容器左边缘到视口左缘的距离（空隙），算出面板应该在的 left/width，
 * 以及空隙是否已经不足以放下展开的详情面板。
 *
 * width = collapsed ? railWidth : min(panelMaxWidth, containerLeft - 16)
 * left  = max(ANCHOR_MIN_LEFT_PX, containerLeft - width - ANCHOR_EDGE_GAP_PX)
 *
 * 空隙越宽，面板越贴近内容容器（而不是贴视口左缘）——这正是「像原生一样」的关键：
 * LinkedIn 自己的左侧栏在超宽屏上也不会贴死浏览器边缘，而是跟着居中内容走。
 */
export function computeAnchoredLayout(containerLeft: number, options: AnchoredLayoutOptions = {}): AnchoredLayout {
  const {
    panelMaxWidth = PANEL_WIDTH,
    railWidth = RAIL_WIDTH,
    minDetailGap = ANCHOR_DETAIL_MIN_GAP_PX,
    forceCollapsed = false,
  } = options
  const collapsed = forceCollapsed || containerLeft < minDetailGap
  let width = collapsed ? railWidth : Math.max(railWidth, Math.min(panelMaxWidth, containerLeft - 16))
  const left = Math.max(ANCHOR_MIN_LEFT_PX, containerLeft - width - ANCHOR_EDGE_GAP_PX)
  // 防御：真实 LinkedIn 实测的最窄空隙是 70px，窄条 56 + 间隙 8 稳稳放得下；
  // 但找参照物是启发式的，遇到反常窄空隙时也不能让「永不遮挡」破功——
  // 宁可把面板压得比窄条还窄，也不越过内容容器的左边缘。
  if (left + width > containerLeft) width = Math.max(0, containerLeft - left)
  return { left, width, collapsed }
}

export interface AnchoredOverlayLayoutEvent extends AnchoredLayout {
  /** 这一轮有没有找到内容容器；找不到时退回贴视口左缘的旧行为（left:0, width:panelMaxWidth）。 */
  readonly containerFound: boolean
}

export interface AnchoredOverlayOptions {
  /** 读取用户当前的收起偏好；不传则视为始终未收起（即完全交给空隙判断）。 */
  readonly getUserCollapsed?: () => boolean
  /** 每次重算后回调，供调用方同步 React 层的强制收起态。 */
  readonly onLayoutChange?: (event: AnchoredOverlayLayoutEvent) => void
  /** ResizeObserver/resize 事件的合并延迟。 */
  readonly debounceMs?: number
  readonly panelMaxWidth?: number
  readonly railWidth?: number
  readonly minDetailGap?: number
}

export interface AnchoredOverlayController {
  /** 立即重算一次（例如用户在窄条上手动切换了详情面板收起状态）。 */
  refresh(): void
  stop(): void
}

/**
 * 启动锚定定位：立即算一次并挂到面板宿主上，此后 ResizeObserver 观察内容容器/右栏、
 * window resize 兜底、MutationObserver 观察 body 子树变化，三者都用短延迟合并重算，
 * 避免同一帧内重算多次。MutationObserver 这一路是真机验证补的（见下方注释）：
 * ResizeObserver 只在同一个元素改尺寸时触发，LinkedIn 这类持续水合的 SPA 常常是把
 * 元素整个卸载重挂成新节点，旧节点从此不再触发任何事件，首轮如果读到偏窄的几何
 * （容器还没定型、右栏还没渲染出来），不靠 MutationObserver 兜底就会一直卡在错误判定上。
 * jsdom 测试环境没有 ResizeObserver，做了特性探测，缺失时靠 resize 事件、
 * MutationObserver 和手动 refresh() 驱动，不影响真实浏览器里的行为。
 */
export function startAnchoredOverlay(doc: Document, panel: PanelHost, options: AnchoredOverlayOptions = {}): AnchoredOverlayController {
  const {
    getUserCollapsed = () => false,
    onLayoutChange,
    debounceMs = 100,
    panelMaxWidth = PANEL_WIDTH,
    railWidth = RAIL_WIDTH,
    minDetailGap = ANCHOR_DETAIL_MIN_GAP_PX,
  } = options
  const view = doc.defaultView ?? window
  const ResizeObserverCtor = (view as unknown as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver
  let resizeObserver: ResizeObserver | null = null
  let observedContainer: HTMLElement | null = null
  // 右栏（LinkedIn aside）的观察目标独立于内容容器：两者可能是不同的 DOM 节点，
  // 用一套平行的 ResizeObserver 实例分别 observe/unobserve，互不影响。
  let railResizeObserver: ResizeObserver | null = null
  let observedRail: HTMLElement | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let stopped = false

  const observe = (container: HTMLElement | null) => {
    if (container === observedContainer) return
    if (resizeObserver && observedContainer) resizeObserver.unobserve(observedContainer)
    observedContainer = container
    if (container && ResizeObserverCtor) {
      if (!resizeObserver) resizeObserver = new ResizeObserverCtor(schedule)
      resizeObserver.observe(container)
    }
  }

  const observeRail = (rail: HTMLElement | null) => {
    if (rail === observedRail) return
    if (railResizeObserver && observedRail) railResizeObserver.unobserve(observedRail)
    observedRail = rail
    if (rail && ResizeObserverCtor) {
      if (!railResizeObserver) railResizeObserver = new ResizeObserverCtor(schedule)
      railResizeObserver.observe(rail)
    }
  }

  function applyLayout() {
    if (stopped) return
    const container = findContentContainer(doc)
    if (!container) {
      panel.setLayout({ left: 0, width: panelMaxWidth })
      onLayoutChange?.({ left: 0, width: panelMaxWidth, collapsed: false, containerFound: false })
      observe(null)
      observeRail(null)
      return
    }
    const rect = container.getBoundingClientRect()
    // 面板宽度镜像 LinkedIn 真实右栏（aside）的实测宽度；找不到右栏或宽度为 0 时
    // 回退到传入的 panelMaxWidth（默认 PANEL_WIDTH = 312）。
    const rail = findRightRailContainer(doc)
    const railWidthMeasured = rail?.getBoundingClientRect().width ?? 0
    const effectivePanelMaxWidth = railWidthMeasured > 0 ? railWidthMeasured : panelMaxWidth
    const layout = computeAnchoredLayout(rect.left, {
      panelMaxWidth: effectivePanelMaxWidth, railWidth, minDetailGap, forceCollapsed: getUserCollapsed(),
    })
    panel.setLayout(layout)
    onLayoutChange?.({ ...layout, containerFound: true })
    observe(container)
    observeRail(rail)
  }

  function schedule() {
    if (timer !== null) return
    timer = view.setTimeout(() => { timer = null; applyLayout() }, debounceMs)
  }

  applyLayout()
  view.addEventListener('resize', schedule)

  // 真机实锤过的 bug：内容脚本在 document_idle 就注入，但 LinkedIn 是持续水合/重渲染的
  // SPA——首轮 applyLayout() 量到的内容容器（甚至镜像用的右栏 aside）完全可能还没定型
  // （宽度偏窄、或压根还没渲染出来）。ResizeObserver 只在“同一个元素改变尺寸”时触发；
  // 如果 React 把那个元素整个卸载重挂成一个新节点（常见），旧节点的 ResizeObserver
  // 从此不会再响，而没有任何东西会去重新 observe 新节点——面板就会卡在首轮的错误判定上，
  // 空隙明明够也不会自动恢复，必须等用户手动触发（resize 或 refresh()）。
  // 用一个和 startForceLayoutFix 同款的 MutationObserver 兜底：内容脚本注入后页面
  // 只要还在变（新增/替换节点），就用同一套合并延迟重算一次，不依赖任何具体节点的存活。
  const mutationObserver = new MutationObserver(schedule)
  mutationObserver.observe(doc.body ?? doc.documentElement, { childList: true, subtree: true })

  return {
    refresh: applyLayout,
    stop() {
      stopped = true
      view.removeEventListener('resize', schedule)
      mutationObserver.disconnect()
      if (resizeObserver && observedContainer) resizeObserver.unobserve(observedContainer)
      resizeObserver?.disconnect()
      if (railResizeObserver && observedRail) railResizeObserver.unobserve(observedRail)
      railResizeObserver?.disconnect()
      if (timer !== null) view.clearTimeout(timer)
    },
  }
}
