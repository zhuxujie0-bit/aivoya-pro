import type { MeSnapshot } from './function-access'

/**
 * 从登录响应里读工作区快照；读不到就返回 null，由调用方回落到 /me。
 *
 * 背景：登录链路原本是 human-verification → login → me 三个**串行**请求，而真实网络下
 * 每趟约 1 秒（跨境 RTT 占大头）。后端现在把 /me 的内容直接放进登录响应，省掉一整趟。
 *
 * **判据必须严。** sessionFromMe 会直接取 me.user.id 和 me.membership.roles.some(...)，
 * 半个快照放过去不是「少点信息」，而是登录成功后当场崩在工作台上——那比多跑一趟 /me 糟得多。
 * 所以这里只在字段确实齐备时才接受，任何拿不准的情况一律回落。
 *
 * 回落分支本身也是部署期的安全绳：旧后端仍返回 204 空响应，新前端必须照样能登进去。
 */
export async function workspaceSnapshotFrom(response: Response): Promise<MeSnapshot | null> {
  if (response.status === 204) return null
  let parsed: unknown
  try {
    parsed = await response.json()
  } catch {
    // 空 body、非 JSON、被中间层改写过——都算「这趟没拿到」，走 /me。
    return null
  }
  return isUsableSnapshot(parsed) ? parsed : null
}

function isUsableSnapshot(value: unknown): value is MeSnapshot {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<MeSnapshot>
  const user = candidate.user
  if (!user || typeof user !== 'object') return false
  if (typeof user.id !== 'string' || user.id === '') return false
  if (typeof user.email !== 'string' || user.email === '') return false
  if (typeof user.displayName !== 'string' || user.displayName === '') return false
  const membership = candidate.membership
  if (!membership || typeof membership !== 'object') return false
  if (!Array.isArray(membership.roles)) return false
  return true
}
