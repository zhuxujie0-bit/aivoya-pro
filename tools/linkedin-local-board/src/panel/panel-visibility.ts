/**
 * 面板整体显隐（不同于详情面板折叠）偏好存取。
 *
 * 点击扩展工具栏图标可以把整个注入面板隐藏/显示；这个状态要跨页面刷新、跨浏览器
 * 重启持久化。实际监听工具栏点击消息、调用 PanelHost.setVisible() 的接线代码不在
 * 这里，这里只负责偏好的读写。
 *
 * 存 chrome.storage.local；不在扩展环境时（单测）内存兜底，不抛错。
 */

export const PANEL_VISIBLE_STORAGE_KEY = 'aivoyaPanelVisible'

interface StorageArea {
  get(keys: string): Promise<Record<string, unknown>>
  set(items: Record<string, unknown>): Promise<void>
}

function storageArea(scope: typeof globalThis): StorageArea | null {
  const area = (scope as { chrome?: { storage?: { local?: StorageArea } } }).chrome?.storage?.local
  return area ?? null
}

/** 内存兜底：不在扩展环境（单测、非注入页面）时使用，避免抛错或静默失败。默认可见。 */
let memoryFallback = true

export async function readPanelVisible(scope: typeof globalThis = globalThis): Promise<boolean> {
  const area = storageArea(scope)
  if (!area) return memoryFallback
  try {
    const stored = await area.get(PANEL_VISIBLE_STORAGE_KEY)
    const value = stored?.[PANEL_VISIBLE_STORAGE_KEY]
    return typeof value === 'boolean' ? value : true
  } catch {
    return true
  }
}

export async function writePanelVisible(visible: boolean, scope: typeof globalThis = globalThis): Promise<void> {
  const area = storageArea(scope)
  if (!area) { memoryFallback = visible; return }
  try { await area.set({ [PANEL_VISIBLE_STORAGE_KEY]: visible }) } catch { /* 存储不可用时静默放弃，不影响当前会话 */ }
}
