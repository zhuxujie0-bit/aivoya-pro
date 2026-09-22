import type { Request } from 'express'

/**
 * 取出本次请求要用的会话令牌。
 *
 * 内部运营后台的会话 Cookie 与客户的不同名（见 session-cookie.ts 的说明），这里**优先**取
 * 内部那一个：同一浏览器里两边可能同时登录，而内部会话的权限是它的超集，取它不会让任何
 * 客户端接口失效；反过来若优先取客户会话，内部同事在两边都登录时点开后台会被自己的客户
 * 会话挡在门外（`system.admin` 不在客户会话里），表现成莫名其妙的 403。
 *
 * 真正的隔离不靠这里的优先级，而靠两点：客户会话拿不到 `system.admin`，所以永远进不了
 * 后台接口（各接口自带 `@requirePermission('system.admin')`）；两个 Cookie 不同名不同策略，
 * 一边的撤销与过期不影响另一边。
 */
export function extractSessionToken(request: Request): string | null {
  const candidates = [
    request.cookies?.['__Secure-aivoya_internal_session'],
    request.cookies?.aivoya_internal_session,
    request.cookies?.['__Host-aivoya_session'],
    request.cookies?.aivoya_session,
  ]
  const token = candidates.find((value) => typeof value === 'string' && value.length > 0)
  return typeof token === 'string' && token.length <= 256 ? token : null
}
