import { describe, expect, it, vi } from 'vitest'
import { requestContextStore } from '@aivoya/observability'
import { AuthController } from './auth.controller.js'
import type { SessionPrincipal } from './session-principal.js'

/**
 * 内部运营后台登录端点的安全契约。
 *
 * 这个端点守的是跨租户后台：它能读全部客户的套餐与支付记录，服务端查询走 BYPASSRLS 角色
 * （见 apps/api/src/admin/billing-admin.service.ts），也就是说整套租户隔离在那个模块里并不
 * 生效，全部防护都压在「只有 system.admin 能进」这一条上。所以下面这几条不是风格问题：
 *
 * - 权限校验必须发生在**写 Cookie 之前**。此前这道校验在前端（先登录、再查 /me、发现不对
 *   再调 logout），中间存在一个浏览器持有有效会话的真实窗口，而且任何有效凭据都能在这个
 *   入口上建立它。
 * - remember 必须被强制为 false。服务端的人机验证策略就是 `!remember`
 *   （login-challenge-policy.ts），此前内部登录页硬编码 remember=true，恰恰**跳过**了
 *   客户端必须完成的人机验证——守着全部客户账目的后台，认证强度低于它保护的产品本身。
 * - 失败不得区分「密码错」与「密码对但不是内部账号」，否则这个端点会变成一个
 *   「该账号是否存在且密码是否正确」的探测器。
 */

function principal(permissions: readonly string[]): SessionPrincipal {
  return {
    userId: '11111111-1111-4111-8111-111111111111',
    tenantId: '22222222-2222-4222-8222-222222222222',
    membershipId: '33333333-3333-4333-8333-333333333333',
    roles: [],
    permissions,
    expiresAt: new Date('2026-12-31T00:00:00.000Z'),
  } as unknown as SessionPrincipal
}

function setup(resolved: SessionPrincipal | null) {
  const sessions = {
    authenticate: vi.fn(async () => resolved),
    logout: vi.fn(async () => undefined),
  }
  const passwordLogin = {
    login: vi.fn(async () => ({ token: 'issued-token', expiresAt: new Date() })),
  }
  const controller = new AuthController(
    sessions as never, {} as never, {} as never, passwordLogin as never, {} as never, {} as never,
  )
  const cookie = vi.fn()
  const response = { cookie } as never
  const request = {
    secure: true,
    ip: '203.0.113.7',
    header: () => undefined,
    cookies: {},
  } as never
  return { controller, sessions, passwordLogin, cookie, response, request }
}

const credentials = { email: 'internal@szyqai.com', password: 'a-real-password', remember: true }

async function withRequestContext<T>(run: () => Promise<T>): Promise<T> {
  return await requestContextStore.run(
    { requestId: '44444444-4444-4444-8444-444444444444' } as never,
    run,
  )
}

describe('内部运营后台登录端点', () => {
  it('内部账号：签发内部专用 Cookie，且不是 30 天长会话', async () => {
    const { controller, cookie, response, request } = setup(principal(['system.admin']))

    await withRequestContext(() => controller.internalLogin(credentials, request, response))

    expect(cookie).toHaveBeenCalledTimes(1)
    const [name, token, options] = cookie.mock.calls[0]!
    // 与客户会话不同名：两边互不覆盖，各自的有效期与撤销策略独立。
    expect(name).toBe('__Secure-aivoya_internal_session')
    expect(token).toBe('issued-token')
    expect(options).toMatchObject({ httpOnly: true, secure: true })
    // 没有 maxAge = 浏览器会话级。一个能看全部客户账目的后台不该在无人值守的机器上
    // 保持一个月的登录态。
    expect(options).not.toHaveProperty('maxAge')
  })

  it('强制 remember=false，人机验证因此照常生效', async () => {
    const { controller, passwordLogin, response, request } = setup(principal(['system.admin']))

    await withRequestContext(() => controller.internalLogin(credentials, request, response))

    // 调用方传的是 remember: true，服务端必须覆盖掉它——这正是此前跳过人机验证的原因。
    expect(passwordLogin.login.mock.calls[0]![0]).toMatchObject({ remember: false })
  })

  it('非内部账号：撤销刚建立的会话、不写任何 Cookie，并返回与密码错误相同的错误码', async () => {
    const { controller, sessions, cookie, response, request } = setup(principal(['tenant.read']))

    await expect(withRequestContext(() => controller.internalLogin(credentials, request, response)))
      .rejects.toMatchObject({ response: { code: 'AUTH_INVALID_CREDENTIALS' } })

    // 浏览器自始至终没拿到过可用令牌。
    expect(cookie).not.toHaveBeenCalled()
    // 而刚刚建立的那个会话在同一次请求里就被撤销了，不留可用凭据。
    expect(sessions.logout).toHaveBeenCalledWith('issued-token')
  })

  it('会话解析不出来时同样拒绝，不因为登录成功就放行', async () => {
    const { controller, sessions, cookie, response, request } = setup(null)

    await expect(withRequestContext(() => controller.internalLogin(credentials, request, response)))
      .rejects.toMatchObject({ response: { code: 'AUTH_INVALID_CREDENTIALS' } })

    expect(cookie).not.toHaveBeenCalled()
    expect(sessions.logout).toHaveBeenCalledWith('issued-token')
  })
})
