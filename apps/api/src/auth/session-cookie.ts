import type { CookieOptions } from 'express'
export function sessionCookieName(secure: boolean): string {
  return secure ? '__Host-aivoya_session' : 'aivoya_session'
}
export function sessionCookieOptions(
  secure: boolean,
  remember: boolean,
): CookieOptions {
  return {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    ...(remember ? { maxAge: 30 * 24 * 60 * 60 * 1000 } : {}),
  }
}

/**
 * 内部运营后台的会话 Cookie —— 与客户会话**不同名**，互不覆盖、互不继承。
 *
 * 为什么不复用客户那一个：运营后台跨租户读取全部客户的套餐与支付记录（服务端走 BYPASSRLS
 * 角色），和客户应用是两个安全级别完全不同的东西。OWASP 会话管理备忘单明确建议不要把不同
 * 安全级别的应用混在同一域名下——同名同作用域的会话 Cookie 正是那条建议针对的耦合：
 * 任何一边的问题都会直接变成另一边的问题，两边也无法各自设定有效期与撤销策略。
 *
 * 前缀用 `__Secure-` 而不是 `__Host-`：`__Host-` 规范要求 Path 必须是 `/` 且不得带 Domain，
 * 而当前部署下两个应用还共处同一域名、要靠 Path 区分（内部在 /internal/ 下）。
 * 等内部后台迁到独立子域（admin.szyqai.com）之后，这里应当换回 `__Host-` 并把 path 收回 `/`
 * ——那时整个子域就只有它，Path 区分不再需要，而 `__Host-` 能顺带挡住子域注入。
 * 换过去只需改这个文件与 nginx，前端无需再动。
 */
export function internalSessionCookieName(secure: boolean): string {
  return secure ? '__Secure-aivoya_internal_session' : 'aivoya_internal_session'
}

/**
 * 内部会话固定为浏览器会话级（不设 maxAge，关掉浏览器即失效），也不提供"记住登录 30 天"。
 * 这是有意的不对称：客户端为了顺手可以记住 30 天，而一个能看全部客户账目的后台不该在
 * 无人值守的机器上保持一个月的登录态。
 */
export function internalSessionCookieOptions(secure: boolean): CookieOptions {
  return { httpOnly: true, secure, sameSite: 'lax', path: '/' }
}
