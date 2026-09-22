import { describe, expect, it } from 'vitest'
import { workspaceSnapshotFrom } from './login-snapshot'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const COMPLETE = {
  user: { id: 'u-1', email: 'buyer@example.com', displayName: '铭哥' },
  tenant: { name: 'SZYQAI' },
  membership: { roles: ['admin'] },
  permissions: ['system.admin'],
  subscription: null,
}

/**
 * 这组用例守的是「省掉一趟 /me」这个优化的安全边界。
 * 优化本身省的是约 1 秒；一旦放过半个快照，代价是登录成功后当场崩在工作台上——
 * sessionFromMe 会直接取 me.user.id 和 me.membership.roles.some(...)。
 * 所以但凡拿不准，都必须回落到 /me，而不是「尽量用」。
 */
describe('登录响应里的工作区快照', () => {
  it('字段齐备时直接采用，省掉那一趟 /me', async () => {
    expect(await workspaceSnapshotFrom(jsonResponse(COMPLETE))).toMatchObject({
      user: { id: 'u-1' },
      membership: { roles: ['admin'] },
    })
  })

  it('旧后端的 204 空响应回落到 /me，而不是当成登录失败', async () => {
    // 部署期间前后端版本必然有不一致的窗口。少了这条回落，
    // 新前端配旧后端就是「密码明明对却登不进去」。
    expect(await workspaceSnapshotFrom(new Response(null, { status: 204 }))).toBeNull()
  })

  it.each([
    ['缺 membership', { user: COMPLETE.user }],
    ['membership.roles 不是数组', { user: COMPLETE.user, membership: { roles: 'admin' } }],
    ['缺 user', { membership: COMPLETE.membership }],
    ['user.id 为空串', { ...COMPLETE, user: { ...COMPLETE.user, id: '' } }],
    ['user 是 null', { user: null, membership: COMPLETE.membership }],
    ['整个 body 是数组', [COMPLETE]],
    ['整个 body 是字符串', 'ok'],
  ])('%s 时回落到 /me，不把半个快照往下传', async (_label, body) => {
    expect(await workspaceSnapshotFrom(jsonResponse(body))).toBeNull()
  })

  it('body 不是 JSON 时回落，而不是抛错把登录整条打断', async () => {
    const response = new Response('<html>502</html>', {
      status: 200,
      headers: { 'Content-Type': 'text/html' },
    })
    expect(await workspaceSnapshotFrom(response)).toBeNull()
  })
})
