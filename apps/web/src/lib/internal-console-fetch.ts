/**
 * 内部运营后台的每个 API 请求都声明「我是内部后台」。
 *
 * 客户会话与内部会话的 Cookie 都挂在 path=/ 上，同一浏览器里两边都登录时，每个请求会
 * 同时带着两个 Cookie，服务端无从分辨请求来自哪个应用。服务端据这个请求头只取内部 Cookie，
 * 没有它就只取客户 Cookie、两边互不回退（见 apps/api/src/auth/session-cookie.extractor.ts）。
 *
 * **在入口处统一注入，而不是让每个调用点各自带上**：内部后台的请求散在登录页、布局、
 * 账单与收入等多处，漏带一个，那个请求就会拿客户会话去认证，表现为「时好时坏的 401」——
 * 这正是要消灭的那类问题。只有这个应用的入口（internal-main.tsx）会安装它，
 * 客户应用的 fetch 不受任何影响。
 */

export const INTERNAL_CONSOLE_HEADER = 'X-Aivoya-Console'
const INTERNAL_CONSOLE_VALUE = 'internal'

/** 只给本站的 /api/ 请求加头：发往第三方的请求（如对象存储的预签名地址）不应带上它。 */
function isSameOriginApiRequest(url: string, origin: string): boolean {
  try {
    const target = new URL(url, origin)
    return target.origin === origin && target.pathname.startsWith('/api/')
  } catch {
    return false
  }
}

export function installInternalConsoleFetch(target: Pick<Window, 'fetch' | 'location'> = window): void {
  const original = target.fetch.bind(target)
  target.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    if (!isSameOriginApiRequest(url, target.location.origin)) return original(input, init)
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    headers.set(INTERNAL_CONSOLE_HEADER, INTERNAL_CONSOLE_VALUE)
    return original(input, { ...init, headers })
  }
}
