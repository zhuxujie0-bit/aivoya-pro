import { describe, expect, it, vi } from 'vitest'
import { requestContextStore } from '@aivoya/observability'
import { AuthController } from './auth.controller.js'
import type { SessionPrincipal } from './session-principal.js'

/**
 * 客户登录端点把 /me 快照**一并返回**的契约。
 *
 * 起因是生产上「验证通过后迟迟进不去」：登录是 human-verification → login → me 三个**串行**
 * 请求，实测真实网络下每趟约 1 秒（跨境 RTT 占大头，连一个返回 400 的参数校验失败都要
 * 1.8–2.4 秒）。省掉其中一整趟，用户从「验证通过」到「看见工作台」的等待短掉约四分之一。
 *
 * 这个文件存在的原因很具体：同目录下 password-login.integration.test.ts 里那些
 * `.expect(200)` 需要 AIVOYA_TEST_POSTGRES16_ADMIN_URL 才会执行，而本地与 CI 都没有设置它，
 * 于是整组被跳过。**没有这组用例，登录响应的形状就没有任何自动化保护。**
 */

function principal(): SessionPrincipal {
  return {
    userId: '11111111-1111-4111-8111-111111111111',
    tenantId: '22222222-2222-4222-8222-222222222222',
    membershipId: '33333333-3333-4333-8333-333333333333',
    roles: ['tenant_admin'],
    permissions: ['analytics.read'],
    expiresAt: new Date('2026-12-31T00:00:00.000Z'),
  } as unknown as SessionPrincipal
}

const SNAPSHOT = {
  user: { id: '11111111-1111-4111-8111-111111111111', email: 'owner@example.com', displayName: 'Owner', locale: 'zh' },
  membership: { id: '33333333-3333-4333-8333-333333333333', roles: ['tenant_admin'] },
  permissions: ['analytics.read'],
}

function setup(resolved: SessionPrincipal | null) {
  const sessions = { authenticate: vi.fn(async () => resolved), logout: vi.fn(async () => undefined) }
  const me = { getCurrentUser: vi.fn(async () => SNAPSHOT) }
  const passwordLogin = {
    login: vi.fn(async () => ({ token: 'issued-token', expiresAt: new Date('2026-12-31T00:00:00.000Z') })),
  }
  const controller = new AuthController(
    sessions as never, me as never, {} as never, passwordLogin as never, {} as never, {} as never,
  )
  const cookie = vi.fn()
  const response = { cookie } as never
  const request = { secure: true, ip: '203.0.113.7', header: () => undefined, cookies: {} } as never
  return { controller, sessions, me, cookie, response, request }
}

const credentials = { email: 'owner@example.com', password: 'a-real-password', remember: false }

async function withRequestContext<T>(run: () => Promise<T>): Promise<T> {
  return await requestContextStore.run({ requestId: '44444444-4444-4444-8444-444444444444' } as never, run)
}

describe('客户登录端点返回工作区快照', () => {
  it('登录成功时连同 /me 快照一起返回，调用方不必再跑一趟', async () => {
    const { controller, me, response, request } = setup(principal())

    const result = await withRequestContext(() => controller.login(credentials, request, response))

    expect(result).toEqual(SNAPSHOT)
    expect(me.getCurrentUser).toHaveBeenCalledTimes(1)
  })

  it('会话 Cookie 仍然照常签发——省的是一趟请求，不是一个步骤', async () => {
    const { controller, cookie, response, request } = setup(principal())

    await withRequestContext(() => controller.login(credentials, request, response))

    expect(cookie).toHaveBeenCalledTimes(1)
    const [name, token] = cookie.mock.calls[0]!
    expect(name).toBe('__Host-aivoya_session')
    expect(token).toBe('issued-token')
  })

  it('刚签发的令牌解析不出主体时报错，而不是回一个空快照假装成功', async () => {
    // Cookie 此时已经写下去了，但调用方拿不到可用的工作区数据。
    // 若在这里静默返回空对象，用户会带着一个「登录成功」的假象崩在工作台上。
    const { controller, response, request } = setup(null)

    await expect(withRequestContext(() => controller.login(credentials, request, response))).rejects.toThrow()
  })
})
