/**
 * 邮箱地址的语法检查，写入层和显示层共用同一份判断。
 *
 * 之前这两层是分开的，而且都不可信：写入层的正则是
 * `/^[^\s@]+@[^\s@]+\.[^\s@]+$/`，只要求"有 @、有点、无空格"；显示层干脆
 * 把「格式 ✓」写成了常量。真机测试里 `ericminglerox@69.xn--com-3113b`
 * （浏览器把 emoji「com👍」punycode 之后的产物）两层都畅通无阻。
 *
 * 这里刻意不追求 RFC 5322 的完整性——那个语法允许引号、注释、IP 字面量，
 * 真实业务里出现即是错。目标是挡住"人一眼就知道不是邮箱"的输入，
 * 剩下的交给真正能回答问题的那一步：MX 查询与 SMTP 可达性。
 */

/** 顶级域：只认字母，至少两位。这一条就挡掉了 punycode 表情域名。 */
const TOP_LEVEL_DOMAIN = /^[a-z]{2,}$/

/** 域名标签：字母数字开头结尾，中间可含连字符。 */
const DOMAIN_LABEL = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/

/**
 * 本地部分：RFC 允许的可见字符子集，去掉引号形式。
 * 不允许开头/结尾是点，也不允许连续两个点。
 */
const LOCAL_PART = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/

export const MAX_EMAIL_LENGTH = 254

export function isEmailSyntaxValid(value: string): boolean {
  const email = value.trim().toLowerCase()
  if (!email || email.length > MAX_EMAIL_LENGTH) return false

  // 恰好一个 @：多个 @ 的地址在真实业务里一律是输入错误。
  const at = email.indexOf("@")
  if (at <= 0 || at !== email.lastIndexOf("@")) return false

  const local = email.slice(0, at)
  const domain = email.slice(at + 1)
  if (local.length > 64 || !LOCAL_PART.test(local)) return false

  const labels = domain.split(".")
  // 必须有域名和顶级域两段以上；`user@localhost` 这类内网写法不接受，
  // 因为这里的地址最终都要投递到外部。
  if (labels.length < 2) return false
  if (!labels.every((label) => label.length > 0 && label.length <= 63 && DOMAIN_LABEL.test(label))) return false
  return TOP_LEVEL_DOMAIN.test(labels[labels.length - 1]!)
}

/**
 * 一次性邮箱域名。列表刻意保持短：只放确实高频、且不会误伤真实客户的几个。
 * 判断不了的时候返回 false，宁可漏判也不冤枉一个真实地址。
 */
const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com", "guerrillamail.com", "10minutemail.com", "tempmail.com",
  "throwawaymail.com", "yopmail.com", "trashmail.com", "sharklasers.com",
  "getnada.com", "maildrop.cc", "temp-mail.org", "fakeinbox.com",
])

export function isDisposableEmail(value: string): boolean {
  const domain = value.trim().toLowerCase().split("@")[1]
  return domain ? DISPOSABLE_DOMAINS.has(domain) : false
}
