const PUBLIC_EMAIL_DOMAIN_VALUES = [
  "126.com",
  "139.com",
  "163.com",
  "189.cn",
  "aol.com",
  "bk.ru",
  "fastmail.com",
  "fastmail.fm",
  "foxmail.com",
  "gmail.com",
  "gmx.com",
  "gmx.de",
  "gmx.net",
  "googlemail.com",
  "hotmail.com",
  "icloud.com",
  "inbox.ru",
  "list.ru",
  "live.com",
  "mail.com",
  "mail.ru",
  "me.com",
  "msn.com",
  "outlook.com",
  "proton.me",
  "protonmail.com",
  "qq.com",
  "sina.cn",
  "sina.com",
  "sohu.com",
  "yahoo.co.jp",
  "yahoo.com",
  "yandex.com",
  "yandex.ru",
  "yeah.net",
  "zoho.com",
] as const

export const PUBLIC_EMAIL_DOMAINS: ReadonlySet<string> = new Set(PUBLIC_EMAIL_DOMAIN_VALUES)

export function isPublicEmailDomain(domain: string): boolean {
  return PUBLIC_EMAIL_DOMAINS.has(domain)
}
