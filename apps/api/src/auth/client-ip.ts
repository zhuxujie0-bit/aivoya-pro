import type { Request } from 'express'

/**
 * 取本次请求的**真实客户端 IP**。
 *
 * 不能直接用 `request.ip`。生产链路是「浏览器 → Cloudflare → nginx → 本服务」，而 nginx 写的是
 * `proxy_set_header X-Forwarded-For $remote_addr;`——`$remote_addr` 是**直连 nginx 的那一方**，
 * 也就是 Cloudflare 的回源出口 IP，而且这一行还会**覆盖**掉 Cloudflare 原本带来的客户端地址。
 * Cloudflare 回源用的是它自己的连接池，同一个用户前后两次请求完全可能从不同的出口 IP 发出，
 * 于是 `request.ip` 在同一次登录流程中就会变。
 *
 * 这造成过一个必现的线上故障：人机验证的凭据按 HMAC(email)+HMAC(ip) 绑定主体
 * （见 auth-human-verification.service.ts 的 subjectBinding），用户在抓娃娃机里明明验证通过，
 * 换 proof 时却被判 AUTH_HUMAN_VERIFICATION_INVALID，界面提示「验证已失效，请重新登录」——
 * 而他正在重新登录，于是永远登不进去。实测佐证：本地直连（IP 稳定）同一套流程必然成功，
 * 生产上即便把两次请求压在同一条 TCP 连接里也必然失败，两次之间唯一变化的就是 IP。
 *
 * 同样的问题也影响登录风控：所有用户在服务端看起来共享那几个 Cloudflare 出口 IP，
 * 基于 IP 的失败计数与限流会把彼此的失败算到一起，一个人触发就可能牵连其他人。
 *
 * `CF-Connecting-IP` 是 Cloudflare 必定附带的真实客户端地址，且 nginx 没有改写它（那几行
 * proxy_set_header 只覆盖 Host / X-Real-IP / X-Forwarded-For / X-Forwarded-Proto，其余请求头
 * 原样透传），所以它能完整到达这里。
 *
 * 关于可信度：这个头在「有人绕过 Cloudflare 直连源站」时可被伪造。但现状（拿 Cloudflare 的
 * 出口 IP 当客户端 IP）本来就不是真实来源、风控价值近乎为零，改用它是净改进；真正的收口
 * 应该在 nginx 侧用 Cloudflare 官方 IP 段做 `set_real_ip_from` + `real_ip_header`，
 * 那需要在 VPS 上维护地址段，留给运维侧做。
 */
export function resolveClientIp(request: Request): string | undefined {
  const cloudflare = request.header('cf-connecting-ip')?.trim()
  if (cloudflare) return cloudflare
  return request.ip
}
