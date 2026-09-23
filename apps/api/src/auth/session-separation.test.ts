import { describe, expect, it, vi } from 'vitest'
import type { Request } from 'express'
import { AuthController } from './auth.controller.js'
import { CONSOLE_HEADER, extractSessionToken } from './session-cookie.extractor.js'

/**
 * 客户工作台与内部运营后台的会话隔离。
 *
 * 2026-09-23 铭哥真机：在内部后台登录同一个账号后，客户工作台被踢出登录。
 * 根因是两个 Cookie 都挂在 path=/ 上、每个请求都会一起带上，而服务端固定「优先取内部那个」——
 * 内部会话一过期（不记住登录，12 小时）或在后台点了退出，客户工作台的每个请求都拿着失效令牌认证。
 * 若内部后台登的是另一个账号，客户工作台还会以那个账号的身份运行。
 */

const BOTH = {
  '__Host-aivoya_session': 'customer-token',
  '__Secure-aivoya_internal_session': 'internal-token',
}

function request(cookies: Record<string, string>, internal = false): Request {
  return {
    cookies,
    headers: internal ? { [CONSOLE_HEADER]: 'internal' } : {},
  } as unknown as Request
}

describe('按客户端声明选会话 Cookie', () => {
  it('客户工作台的请求只用客户 Cookie——即使同一浏览器里还有内部会话', () => {
    // 原先这里会取到 internal-token：内部会话一失效，客户工作台就跟着 401。
    expect(extractSessionToken(request(BOTH))).toBe('customer-token')
  })

  it('内部后台声明自己后只用内部 Cookie——即使同一浏览器里还有客户会话', () => {
    expect(extractSessionToken(request(BOTH, true))).toBe('internal-token')
  })

  it('客户工作台没有客户会话时就是未登录，不借用内部会话', () => {
    // 否则内部后台登的若是另一个账号，客户工作台会以那个账号的身份运行。
    expect(extractSessionToken(request({ '__Secure-aivoya_internal_session': 'internal-token' }))).toBeNull()
  })

  it('内部后台没有内部会话时就是未登录，不借用客户会话', () => {
    expect(extractSessionToken(request({ '__Host-aivoya_session': 'customer-token' }, true))).toBeNull()
  })

  it('本地开发（非 https）下不带前缀的 Cookie 名同样生效', () => {
    expect(extractSessionToken(request({ aivoya_session: 'dev-customer', aivoya_internal_session: 'dev-internal' }))).toBe('dev-customer')
    expect(extractSessionToken(request({ aivoya_session: 'dev-customer', aivoya_internal_session: 'dev-internal' }, true))).toBe('dev-internal')
  })
})

describe('退出登录只退出发起的那一边', () => {
  function setup() {
    const sessions = { logout: vi.fn(async () => undefined) }
    const controller = new AuthController(
      sessions as never, {} as never, {} as never, {} as never, {} as never, {} as never,
    )
    const clearCookie = vi.fn()
    return { controller, sessions, response: { clearCookie } as never, clearCookie }
  }

  it('在内部后台点退出，不会把客户工作台一起踢掉', async () => {
    // 原先这里把两组 Cookie 一起清掉，是为了弥补「优先取内部」的副作用。
    const { controller, sessions, response, clearCookie } = setup()

    await controller.logout(request(BOTH, true), response)

    expect(sessions.logout).toHaveBeenCalledWith('internal-token')
    const cleared = clearCookie.mock.calls.map(([name]) => name)
    expect(cleared).toContain('__Secure-aivoya_internal_session')
    expect(cleared).not.toContain('__Host-aivoya_session')
    expect(cleared).not.toContain('aivoya_session')
  })

  it('在客户工作台点退出，不会把内部后台一起踢掉', async () => {
    const { controller, sessions, response, clearCookie } = setup()

    await controller.logout(request(BOTH), response)

    expect(sessions.logout).toHaveBeenCalledWith('customer-token')
    const cleared = clearCookie.mock.calls.map(([name]) => name)
    expect(cleared).toContain('__Host-aivoya_session')
    expect(cleared).not.toContain('__Secure-aivoya_internal_session')
  })

  it('带前缀的 Cookie 清除时必须带 secure——否则浏览器不认这次删除', async () => {
    const { controller, response, clearCookie } = setup()

    await controller.logout(request(BOTH), response)

    const hostCall = clearCookie.mock.calls.find(([name]) => name === '__Host-aivoya_session')
    expect(hostCall?.[1]).toMatchObject({ secure: true, path: '/' })
  })
})
