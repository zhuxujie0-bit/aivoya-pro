import { describe, expect, it, vi } from 'vitest'
import { INTERNAL_CONSOLE_HEADER, installInternalConsoleFetch } from './internal-console-fetch'

/**
 * 内部后台的每个 API 请求都声明自己来自内部后台，服务端据此只用内部会话、
 * 不碰同一浏览器里的客户会话。漏带一个请求，那个请求就会拿客户会话认证——「时好时坏的 401」。
 */
function install() {
  const original = vi.fn(async () => new Response(null, { status: 204 }))
  const target = { fetch: original as unknown as typeof fetch, location: { origin: 'https://aivoya.szyqai.com' } as Location }
  installInternalConsoleFetch(target)
  const initOf = (call: number) => (original.mock.calls[call] as unknown as [unknown, RequestInit | undefined])[1]
  const headerOf = (call: number) => new Headers(initOf(call)?.headers).get(INTERNAL_CONSOLE_HEADER)
  return { fetch: target.fetch, headerOf, initOf }
}

describe('内部后台请求的身份声明', () => {
  it('本站 /api/ 相对路径带上声明', async () => {
    const { fetch, headerOf } = install()
    await fetch('/api/v1/me')
    expect(headerOf(0)).toBe('internal')
  })

  it('本站 /api/ 绝对地址同样带上', async () => {
    const { fetch, headerOf } = install()
    await fetch('https://aivoya.szyqai.com/api/v1/admin/tenants')
    expect(headerOf(0)).toBe('internal')
  })

  it('保留调用方原有的方法与请求头', async () => {
    const { fetch, initOf } = install()
    await fetch('/api/v1/auth/logout', { method: 'POST', headers: { Accept: 'application/json' } })
    const headers = new Headers(initOf(0)?.headers)
    expect(headers.get('Accept')).toBe('application/json')
    expect(headers.get(INTERNAL_CONSOLE_HEADER)).toBe('internal')
    expect(initOf(0)?.method).toBe('POST')
  })

  it('发往第三方（如对象存储预签名地址）的请求不带——那不是我们的接口', async () => {
    const { fetch, headerOf } = install()
    await fetch('https://storage.example.com/bucket/poster.png?X-Amz-Signature=abc')
    expect(headerOf(0)).toBeNull()
  })

  it('本站非 /api/ 的请求不带', async () => {
    const { fetch, headerOf } = install()
    await fetch('/system/logo-light.svg')
    expect(headerOf(0)).toBeNull()
  })
})
