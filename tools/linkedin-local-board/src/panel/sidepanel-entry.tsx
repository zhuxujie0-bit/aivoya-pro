import { createRoot } from 'react-dom/client'

import { ExtensionPanelApp } from './ExtensionPanelApp'
import { readLayoutMode, writeLayoutMode, type LayoutMode } from './layout-mode'
import panelStyles from './panel.css?inline'
import type { AuthStatus, PageObservation } from './page-observation'

/**
 * 浏览器原生侧边栏入口（方向一）。
 *
 * 这个文档不是注入到 linkedin.com 里的内容脚本，而是扩展自己的独立页面
 * （edge-extension/sidepanel.html），所以：
 * - 不需要 panel-mount.ts 里推挤/浮层宿主页面的那套逻辑（没有宿主页面要保护）；
 * - 但仍然复用同一份 panel.css，并且必须挂在真正的 Shadow Root 里——
 *   panel.css 里的 :host 选择器和 `all: initial` 重置只有在 Shadow Root 内才生效。
 * - 登录态读不到 DOM，只能通过消息问当前活动的 LinkedIn 标签页要。
 *
 * 不读取任何 Cookie、密码或凭据；只调用 chrome.tabs.query / chrome.tabs.sendMessage
 * 和渲染 React。
 */

const VALID_STATUSES: readonly AuthStatus[] = ['AUTHENTICATED', 'LOGIN_REQUIRED', 'SECURITY_CHECK', 'UNKNOWN']

function isAuthStatus(value: unknown): value is AuthStatus {
  return typeof value === 'string' && (VALID_STATUSES as readonly string[]).includes(value)
}

function isPageObservation(value: unknown): value is PageObservation {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  if (!isAuthStatus(record.status)) return false
  if (record.profileUrl !== null && typeof record.profileUrl !== 'string') return false
  return true
}

interface ChromeTab {
  readonly id?: number
  readonly url?: string
}

interface ChromeLike {
  readonly tabs: {
    query(queryInfo: Record<string, unknown>): Promise<ChromeTab[]>
    sendMessage(tabId: number, message: unknown): Promise<unknown>
    onActivated: { addListener(callback: (info: { tabId: number }) => void): void }
    onUpdated: { addListener(callback: (tabId: number, info: { status?: string }) => void): void }
  }
}

function chromeApi(scope: typeof globalThis = globalThis): ChromeLike | null {
  const chrome = (scope as { chrome?: ChromeLike }).chrome
  return chrome?.tabs ? chrome : null
}

const UNKNOWN_OBSERVATION: PageObservation = { status: 'UNKNOWN', profileUrl: null }

/**
 * 找到当前窗口里最相关的 LinkedIn 标签页，问它要登录态。
 * 侧边栏是跨标签页共享的，不像内容脚本天然绑在某一个标签上，
 * 所以要主动挑：优先当前激活标签，其次退而求其次找任意一个 LinkedIn 标签。
 * 任何一步失败（没有标签、内容脚本还没注入、响应形状不对）都归为 UNKNOWN，不猜测。
 */
export async function observeActiveLinkedInTab(scope: typeof globalThis = globalThis): Promise<PageObservation> {
  const chrome = chromeApi(scope)
  if (!chrome) return UNKNOWN_OBSERVATION

  let tab: ChromeTab | undefined
  try {
    const [active] = await chrome.tabs.query({ active: true, currentWindow: true })
    tab = active?.url?.startsWith('https://www.linkedin.com/') ? active : undefined
    if (!tab) {
      const [firstLinkedInTab] = await chrome.tabs.query({ url: 'https://www.linkedin.com/*' })
      tab = firstLinkedInTab
    }
  } catch {
    return UNKNOWN_OBSERVATION
  }

  if (!tab?.id) return UNKNOWN_OBSERVATION

  try {
    const response = await chrome.tabs.sendMessage(tab.id, { type: 'AIVOYA_AUTH_STATE_READ' })
    return isPageObservation(response) ? response : UNKNOWN_OBSERVATION
  } catch {
    return UNKNOWN_OBSERVATION
  }
}

function mount(): void {
  const container = document.getElementById('root')
  if (!container) return

  const shadowHost = document.createElement('div')
  shadowHost.style.cssText = 'position:fixed;inset:0;width:100%;height:100%'
  container.appendChild(shadowHost)

  const shadowRoot = shadowHost.attachShadow({ mode: 'open' })
  const style = document.createElement('style')
  style.textContent = panelStyles
  const mountPoint = document.createElement('div')
  mountPoint.id = 'aivoya-sidepanel-root'
  mountPoint.style.height = '100%'
  shadowRoot.append(style, mountPoint)

  const root = createRoot(mountPoint)
  root.render(<ExtensionPanelApp
    observeAsync={() => observeActiveLinkedInTab()}
    layoutMode={initialLayoutModeState.mode}
    onLayoutModeChange={(next: LayoutMode) => { void writeLayoutMode(next) }}
    // 这个独立页面里没有 LinkedIn 内容容器可供锚定，「空隙不足强制收起」那套逻辑
    // 只在内容脚本注入的 OVERLAY 上下文里跑（见 extension-entry.tsx）。这里没有那个
    // 概念，也不该套用「详情面板折叠」的共享偏好——那是给窄屏页面省空间用的，
    // 独立弹窗/侧边栏本身就是一个专属窗口，收起等于让页面看起来空白一片，
    // 因此这里始终传 detailCollapsed={false}，面板永远全宽显示。
    detailCollapsed={false}
  />)
}

// 侧边栏是长驻文档，标签切换/换页都不会重新加载它，靠这两个事件驱动
// ExtensionPanelApp 重新调用 observeAsync，保持显示的登录态与当前活动标签一致。
function wireTabChangeEvents(): void {
  const chrome = chromeApi()
  if (!chrome) return
  chrome.tabs.onActivated.addListener(() => {
    window.dispatchEvent(new CustomEvent('aivoya:route-change'))
  })
  chrome.tabs.onUpdated.addListener((_tabId, info) => {
    if (info.status === 'complete') window.dispatchEvent(new CustomEvent('aivoya:route-change'))
  })
}

// layoutMode 是同步读取一次即可的初始值；后续的模式切换直接经 onLayoutModeChange 写 storage，
// 不需要在这个页面里再监听 storage 变化（切侧边栏页面本身不需要重渲染整个布局）。
const initialLayoutModeState: { mode: LayoutMode } = { mode: 'SIDE_PANEL' }

async function boot(): Promise<void> {
  initialLayoutModeState.mode = await readLayoutMode()
  mount()
  wireTabChangeEvents()
}

void boot()
