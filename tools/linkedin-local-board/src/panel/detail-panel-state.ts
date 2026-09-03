/**
 * 详情面板（窄条右侧展开的那部分）的折叠偏好存取。
 *
 * 窄条本身常驻不折叠；折叠的是它右侧的详情面板（采集条件/账号/任务状态/字段证据/
 * 执行日志/最近结果那一整块）。用户手动折叠/展开后记住这个选择，跨页面（甚至
 * SPA 换页触发的重新挂载）保持一致——这是「可以单独显示折叠管理」的落地。
 *
 * 空隙不足时的强制折叠是另一套逻辑（见 panel-mount.ts 的 computeAnchoredLayout），
 * 不经过这里、也不会覆盖这里存的用户偏好：空隙恢复后，界面应该回到用户上次的选择。
 *
 * 存 chrome.storage.local；不在扩展环境时（单测）内存兜底，不抛错。
 */

export const DETAIL_PANEL_STORAGE_KEY = 'aivoyaDetailPanelCollapsed'

interface StorageArea {
  get(keys: string): Promise<Record<string, unknown>>
  set(items: Record<string, unknown>): Promise<void>
}

function storageArea(scope: typeof globalThis): StorageArea | null {
  const area = (scope as { chrome?: { storage?: { local?: StorageArea } } }).chrome?.storage?.local
  return area ?? null
}

/** 内存兜底：不在扩展环境（单测、非注入页面）时使用，避免抛错或静默失败。 */
let memoryFallback = false

export async function readDetailPanelCollapsed(scope: typeof globalThis = globalThis): Promise<boolean> {
  const area = storageArea(scope)
  if (!area) return memoryFallback
  try {
    const stored = await area.get(DETAIL_PANEL_STORAGE_KEY)
    const value = stored?.[DETAIL_PANEL_STORAGE_KEY]
    return typeof value === 'boolean' ? value : false
  } catch {
    return false
  }
}

export async function writeDetailPanelCollapsed(collapsed: boolean, scope: typeof globalThis = globalThis): Promise<void> {
  const area = storageArea(scope)
  if (!area) { memoryFallback = collapsed; return }
  try { await area.set({ [DETAIL_PANEL_STORAGE_KEY]: collapsed }) } catch { /* 存储不可用时静默放弃，不影响当前会话 */ }
}
