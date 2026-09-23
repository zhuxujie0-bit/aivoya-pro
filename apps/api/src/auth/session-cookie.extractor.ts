import type { Request } from 'express'

/**
 * 内部运营后台在每个 API 请求上带的声明头。值固定为 `internal`。
 * 客户应用不带它。前端的注入点在 apps/web/src/lib/internal-console-fetch.ts。
 */
export const CONSOLE_HEADER = 'x-aivoya-console'

const INTERNAL_COOKIES = ['__Secure-aivoya_internal_session', 'aivoya_internal_session'] as const
const CUSTOMER_COOKIES = ['__Host-aivoya_session', 'aivoya_session'] as const

/** 这次请求是否来自内部运营后台（由客户端显式声明）。 */
function isInternalConsoleRequest(request: Request): boolean {
  const value = request.headers?.[CONSOLE_HEADER]
  return (Array.isArray(value) ? value[0] : value) === 'internal'
}

/** 这次请求应当使用、也只应当使用的那组会话 Cookie 名。退出登录时据此只清这一组。 */
export function sessionCookieNamesFor(request: Request): readonly string[] {
  return isInternalConsoleRequest(request) ? INTERNAL_COOKIES : CUSTOMER_COOKIES
}

/**
 * 取出本次请求要用的会话令牌。
 *
 * **按客户端的显式声明选 Cookie，两边互不回退。**
 *
 * 两个 Cookie 的 path 都是 `/`，同一域名下浏览器会把它们**一起**带给每一个 API 请求，
 * 服务端无法从 Cookie 本身分辨请求来自哪个应用。原先的做法是固定**优先取内部那个**，
 * 理由是「内部会话的权限是客户会话的超集，取它不会让客户端接口失效」。这个理由只在
 * 内部会话**有效、且与客户会话是同一个账号**时成立，实际上两条都保证不了：
 *
 *   - 内部会话过期（不记住登录，12 小时）或在后台点了退出之后，浏览器仍在发那个 Cookie，
 *     客户应用的每个请求都拿着失效令牌去认证，整体 401、被踢出登录；重新登录客户端也没用，
 *     下一个请求照样先取内部那个。2026-09-23 铭哥真机遇到的就是这个。
 *   - 内部后台登的若是另一个账号，客户应用会**以那个账号的身份**运行，
 *     看到的是另一个人、甚至另一个租户的数据。
 *
 * 业内对「同一域名下两套会话」的通行做法是让客户端显式声明自己是谁。这里用请求头：
 * 内部后台的每个请求都带 `x-aivoya-console: internal`，只看内部 Cookie；
 * 其余请求只看客户 Cookie。一边没有有效会话就是 401，绝不借用另一边的。
 *
 * 这不降低任何安全性：请求头只决定用调用方**自己**的哪个 Cookie，伪造它最多是用自己的
 * 另一个会话；跨站请求无法携带自定义头（会触发 CORS 预检）；后台接口仍各自要求 system.admin。
 */
export function extractSessionToken(request: Request): string | null {
  const token = sessionCookieNamesFor(request)
    .map((name) => request.cookies?.[name])
    .find((value): value is string => typeof value === 'string' && value.length > 0)
  return typeof token === 'string' && token.length <= 256 ? token : null
}
