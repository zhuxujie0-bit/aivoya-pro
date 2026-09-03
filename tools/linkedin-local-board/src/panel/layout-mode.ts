/**
 * 面板布局方案的存取。四条路线并存、可切换，供铭哥逐项判断：
 *
 * - SIDE_PANEL：浏览器原生侧边栏（chrome.sidePanel）。不注入内容脚本面板，
 *   由 edge-extension/sidepanel.html 承载 UI；LinkedIn 页面视口被浏览器真正收窄。
 * - OVERLAY：内容脚本注入的面板浮在页面之上，不改 documentElement 的 margin-left，
 *   LinkedIn 保持完整（但被压在下面的）原始布局。
 * - FORCE_CSS：内容脚本注入面板并推挤页面（margin-left），同时用一个尽力而为的
 *   MutationObserver 扫描并修正卡死在视口宽度的元素。已知脆弱，仅作为末选对照。
 * - POPUP：面板开成独立弹窗窗口（chrome.windows.create），完全不注入 LinkedIn 页面，
 *   可拖动、可缩放、不遮挡页面任何部分——这是铭哥反馈「侧边栏遮挡」后要的形态。
 *   窗口的打开/聚焦/记忆尺寸由 service-worker.js 负责，见其中的 openOrFocusPopupWindow。
 *
 * 存 chrome.storage.local，跨标签页/跨会话保持一致；不在扩展环境时（单测）
 * 内存兜底，不抛错。
 */

export type LayoutMode = 'SIDE_PANEL' | 'OVERLAY' | 'FORCE_CSS' | 'POPUP'

export const LAYOUT_MODE_STORAGE_KEY = 'aivoyaLayoutMode'
export const DEFAULT_LAYOUT_MODE: LayoutMode = 'OVERLAY'

export const LAYOUT_MODE_LABELS: Record<LayoutMode, string> = {
  // 点扩展图标不再默认打开这个方向（见 service-worker.js 的 handleActionClick），
  // 保留选项供铭哥按需手动切换，但标注不推荐——需要时改用浏览器自己的侧边栏图标打开。
  SIDE_PANEL: '方向一 · 浏览器原生侧边栏（不推荐）',
  OVERLAY: '方向二 · 悬浮层（不推页面）',
  FORCE_CSS: '方向三 · 推页面 + 强改 CSS（脆弱）',
  POPUP: '方向四 · 独立弹窗（可拖动缩放，不遮挡）',
}

const VALID_MODES: readonly LayoutMode[] = ['SIDE_PANEL', 'OVERLAY', 'FORCE_CSS', 'POPUP']

function isLayoutMode(value: unknown): value is LayoutMode {
  return typeof value === 'string' && (VALID_MODES as readonly string[]).includes(value)
}

interface StorageArea {
  get(keys: string): Promise<Record<string, unknown>>
  set(items: Record<string, unknown>): Promise<void>
}

function storageArea(scope: typeof globalThis): StorageArea | null {
  const area = (scope as { chrome?: { storage?: { local?: StorageArea } } }).chrome?.storage?.local
  return area ?? null
}

/** 内存兜底：不在扩展环境（单测、非注入页面）时使用，避免抛错或静默失败。 */
let memoryFallback: LayoutMode = DEFAULT_LAYOUT_MODE

export async function readLayoutMode(scope: typeof globalThis = globalThis): Promise<LayoutMode> {
  const area = storageArea(scope)
  if (!area) return memoryFallback
  try {
    const stored = await area.get(LAYOUT_MODE_STORAGE_KEY)
    const value = stored?.[LAYOUT_MODE_STORAGE_KEY]
    return isLayoutMode(value) ? value : DEFAULT_LAYOUT_MODE
  } catch {
    return DEFAULT_LAYOUT_MODE
  }
}

export async function writeLayoutMode(mode: LayoutMode, scope: typeof globalThis = globalThis): Promise<void> {
  const area = storageArea(scope)
  if (!area) { memoryFallback = mode; return }
  try { await area.set({ [LAYOUT_MODE_STORAGE_KEY]: mode }) } catch { /* 存储不可用时静默放弃，不影响当前会话 */ }
}
