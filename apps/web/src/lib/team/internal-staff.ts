/**
 * 「是不是我们自己人」——按**邮箱域名**判定，与角色、权限、功能授权都无关。
 *
 * 用途：买家情报源这类尚未对外开放的内部能力，只给公司内部账号看见。
 * 客户租户里的管理员同样是管理员，但他不该看到这一块——所以判据不能是 role/permission，
 * 只能是身份归属本身。
 *
 * 判据：邮箱域名按 `.` 分段后，**任一段以 szyq 或 yqsz 开头**。
 *   szyqai.com       → ['szyqai', 'com']        → szyqai 以 szyq 开头 ✓
 *   mail.szyqai.com  → ['mail','szyqai','com']  → ✓（子域名也算）
 *   yqsz.cn          → ['yqsz', 'cn']           → ✓
 *   fakeszyq.com     → ['fakeszyq', 'com']      → ✗（含 szyq 但不以它开头）
 *
 * 用「以…开头」而不是 includes，是为了挡住 `fakeszyq.com` 这类把我们的标识塞进自己域名的
 * 情况；只比对 @ 之后的域名部分，是为了挡住 `szyq@别人家.com` 这种本地部分伪装。
 *
 * **这是渲染层的可见性，不是安全边界。** 对应的服务端接口若含敏感数据，必须自己再守一道——
 * 前端隐藏只防误入，不防有心人直接调接口。
 */

const INTERNAL_DOMAIN_PREFIXES = ['szyq', 'yqsz'] as const

export function isInternalStaffEmail(email: string | null | undefined): boolean {
  const normalized = email?.trim().toLowerCase() ?? ''
  const at = normalized.lastIndexOf('@')
  // 没有 @ 或 @ 在首尾，都不是一个能判定归属的地址。
  if (at <= 0 || at === normalized.length - 1) return false
  const domain = normalized.slice(at + 1)
  return domain
    .split('.')
    .some((segment) => INTERNAL_DOMAIN_PREFIXES.some((prefix) => segment.startsWith(prefix)))
}
