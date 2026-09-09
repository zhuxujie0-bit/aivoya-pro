/**
 * 北美企业邮箱推导。
 *
 * 领英只给到决策人姓名和公司域名，拿不到真实邮箱。北美企业邮箱高度模式化，
 * 铭哥指定用三种最常见格式猜：`first.last@domain` / `first@domain` / `last.first@domain`。
 *
 * ⚠️ 这些是**推测值、未经投递验证**（没有做 SMTP 探测，也不做 MX 校验）。调用方必须把它们
 * 标成「推测」，绝不能混进「有效邮箱」口径里当已核实的联系方式用。
 */

/** 把领英姓名切成 first / last 两段，去掉音标、头衔后缀和噪声。 */
export function splitName(fullName: string): { first?: string, last?: string } {
  // 姓名后常跟头衔/认证/公司："José García | Head of Purchasing"、"Anna Lee, MBA"。
  // 竖线、逗号、破折号之后的部分一律丢掉，只留真正的姓名段。
  const head = fullName.split(/[|,·—–-]/u)[0] ?? ''
  const tokens = head
    .normalize('NFKD')
    .replace(/\p{M}/gu, '') // 去组合音标：José → Jose
    .split(/\s+/u)
    // 邮箱本地部只能是拉丁字母：逐 token 砍掉非 a-z 字符（撇号/表情/数字/CJK 一律去掉）再丢空。
    // CJK 姓名会被清空 → 不硬凑一个拉丁邮箱，这是对的。
    .map((value) => value.toLowerCase().replace(/[^a-z]/gu, ''))
    .filter((value) => value.length > 0)
  // 去掉常见的姓名后缀/头衔词，避免把 "Jr"、"PhD" 当成姓。
  const noise = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'phd', 'mba', 'md', 'dr', 'mr', 'mrs', 'ms'])
  const clean = tokens.filter((value) => !noise.has(value))
  if (clean.length === 0) return {}
  if (clean.length === 1) return { first: clean[0]! }
  return { first: clean[0]!, last: clean.at(-1)! }
}

/** 从站点域名/URL 里取干净的可发件域（去协议、去 www、去路径）。 */
export function normalizeDomain(value: string): string | undefined {
  const raw = value.trim().toLowerCase()
  if (!raw) return undefined
  let host = raw
  try {
    if (/^https?:\/\//u.test(raw)) host = new URL(raw).hostname
  } catch { /* 非 URL，按裸域处理 */ }
  host = host.replace(/^www\./u, '').replace(/\/.*$/u, '')
  // 合法可注册域：至少一个点、只含字母数字连字符、TLD ≥2 字母。
  return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u.test(host) && /\.[a-z]{2,}$/u.test(host) ? host : undefined
}

/**
 * 推导候选邮箱。返回去重后的推测邮箱数组（可能为空）。
 *
 * 只在两段姓名都在时给 `first.last@` 和 `last.first@`；只有名时退化为 `first@`。
 */
export function deriveEmails(fullName: string, domainOrUrl: string): readonly string[] {
  const domain = normalizeDomain(domainOrUrl)
  if (!domain) return []
  const { first, last } = splitName(fullName)
  if (!first) return []
  const locals: string[] = []
  if (last) {
    locals.push(`${first}.${last}`)
    locals.push(first)
    locals.push(`${last}.${first}`)
  } else {
    locals.push(first)
  }
  const seen = new Set<string>()
  const emails: string[] = []
  for (const local of locals) {
    const address = `${local}@${domain}`
    if (seen.has(address)) continue
    seen.add(address)
    emails.push(address)
  }
  return emails
}
