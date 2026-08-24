import type { LeadContactPoint, LeadEvidencePayload } from '@aivoya/contracts'
import { evidence } from './evidence.js'

export interface PublicPage {
  readonly url: string
  readonly title: string
  readonly visibleText: string
  readonly links: readonly { href: string; text: string }[]
  readonly jsonLd: readonly unknown[]
  // Cloudflare 邮箱保护（data-cfemail）解码出的邮箱，页面可见文本里没有
  readonly cfEmails?: readonly string[]
  readonly collectedAt: string
}

export interface ContactExtraction {
  readonly contacts: readonly LeadContactPoint[]
  readonly evidence: readonly LeadEvidencePayload[]
  readonly companyNames: readonly string[]
  readonly addresses: readonly string[]
}

const socialKinds = [
  ['linkedin.com', 'linkedin'], ['facebook.com', 'facebook'], ['fb.com', 'facebook'],
  ['instagram.com', 'instagram'], ['youtube.com', 'youtube'], ['youtu.be', 'youtube'],
  ['x.com', 'x'], ['twitter.com', 'x'], ['wa.me', 'whatsapp'], ['api.whatsapp.com', 'whatsapp'],
  ['tiktok.com', 'tiktok'], ['pinterest.com', 'pinterest'], ['xing.com', 'xing'],
] as const

export function extractContacts(page: PublicPage): ContactExtraction {
  const contacts: LeadContactPoint[] = []
  const rows: LeadEvidencePayload[] = []
  const add = (contact: LeadContactPoint, field: LeadEvidencePayload['field'], method: LeadEvidencePayload['method'], excerpt: string) => {
    if (contacts.some(({ kind, normalizedValue }) => kind === contact.kind && normalizedValue === contact.normalizedValue)) return
    contacts.push(contact)
    rows.push(evidence({
      field, value: contact.value, sourceUrl: page.url, pageTitle: page.title,
      collectedAt: page.collectedAt, method, excerpt,
    }))
  }
  for (const link of page.links) {
    const href = safeUrl(link.href, page.url)
    if (!href) continue
    if (href.protocol === 'mailto:') {
      const value = decodeURIComponent(href.pathname).split('?')[0]!.trim()
      if (isValidEmail(value)) add({ kind: 'email', value, normalizedValue: value.toLowerCase() }, 'email', 'mailto', link.text || value)
      continue
    }
    if (href.protocol === 'tel:') {
      const cleaned = sanitizePhone(decodeURIComponent(href.pathname), 'tel')
      if (cleaned) add({ kind: 'phone', value: cleaned.value, normalizedValue: cleaned.normalizedValue }, 'phone', 'tel', link.text || cleaned.value)
      continue
    }
    if (href.protocol !== 'https:') continue
    const social = socialKinds.find(([domain]) => href.hostname === domain || href.hostname.endsWith(`.${domain}`))
    // 分享意图链接（sharer/share/pin create/intent tweet）不是企业自己的社媒账号。
    if (social && !/sharer|share\.php|\/share(?:[/?]|$)|pin\/create|intent\/(?:tweet|share)/iu.test(href.toString())) {
      add({ kind: social[1], value: href.toString(), normalizedValue: normalizedUrl(href) }, 'socialLink', 'link', link.text || href.toString())
    } else if (!social && /contact|kontakt|contatti|contacto|联系我们|聯絡/u.test(`${href.pathname} ${link.text}`)) {
      add({ kind: 'contact_page', value: href.toString(), normalizedValue: normalizedUrl(href) }, 'contactPage', 'link', link.text || href.toString())
    }
  }
  for (const match of page.visibleText.matchAll(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/giu)) {
    const value = match[0]
    if (isValidEmail(value)) add({ kind: 'email', value, normalizedValue: value.toLowerCase() }, 'email', 'visible_text', excerptAround(page.visibleText, match.index ?? 0, value.length))
  }
  // 防爬混淆写法：info [at] example [dot] com / info(at)example(dot)com
  for (const match of page.visibleText.matchAll(/[A-Z0-9._%+-]+\s*(?:\[at\]|\(at\)|\sat\s)\s*(?:[A-Z0-9-]+\s*(?:\[dot\]|\(dot\)|\sdot\s)\s*)+[A-Z]{2,}/giu)) {
    const value = match[0]
      .replace(/\s*(?:\[at\]|\(at\)|\sat\s)\s*/iu, '@')
      .replace(/\s*(?:\[dot\]|\(dot\)|\sdot\s)\s*/giu, '.')
    if (isValidEmail(value)) add({ kind: 'email', value, normalizedValue: value.toLowerCase() }, 'email', 'visible_text', excerptAround(page.visibleText, match.index ?? 0, match[0].length))
  }
  for (const value of page.cfEmails ?? []) {
    if (isValidEmail(value)) add({ kind: 'email', value, normalizedValue: value.toLowerCase() }, 'email', 'visible_text', value)
  }
  for (const match of page.visibleText.matchAll(/(?:\+\d{1,3}[\s()./-]*)?(?:\d[\s()./-]*){7,16}/gu)) {
    // 评分、评论数等噪音（如 "5 4 3 2 1 4.9 49"）没有连续 3 位数字段，直接排除。
    if (!/\d{3}/u.test(match[0])) continue
    const cleaned = sanitizePhone(match[0], 'visible_text')
    if (cleaned) {
      add({ kind: 'phone', value: cleaned.value, normalizedValue: cleaned.normalizedValue }, 'phone', 'visible_text', excerptAround(page.visibleText, match.index ?? 0, match[0].length))
    }
  }
  const structured = structuredFacts(page.jsonLd)
  for (const email of structured.emails) {
    if (isValidEmail(email)) add({ kind: 'email', value: email, normalizedValue: email.toLowerCase() }, 'email', 'structured_data', email)
  }
  for (const phone of structured.phones) {
    const cleaned = sanitizePhone(phone, 'structured_data')
    if (cleaned) add({ kind: 'phone', value: cleaned.value, normalizedValue: cleaned.normalizedValue }, 'phone', 'structured_data', cleaned.value)
  }
  for (const name of structured.names) {
    rows.push(evidence({
      field: 'legalName', value: name, sourceUrl: page.url, pageTitle: page.title,
      collectedAt: page.collectedAt, method: 'structured_data', excerpt: name,
    }))
  }
  for (const address of structured.addresses) {
    rows.push(evidence({
      field: 'address', value: address, sourceUrl: page.url, pageTitle: page.title,
      collectedAt: page.collectedAt, method: 'structured_data', excerpt: address,
    }))
  }
  return { contacts, evidence: rows, companyNames: structured.names, addresses: structured.addresses }
}

function structuredFacts(values: readonly unknown[]): { emails: string[]; phones: string[]; names: string[]; addresses: string[] } {
  const result = { emails: [] as string[], phones: [] as string[], names: [] as string[], addresses: [] as string[] }
  const visit = (value: unknown) => {
    if (Array.isArray(value)) return value.forEach(visit)
    if (!value || typeof value !== 'object') return
    const row = value as Record<string, unknown>
    for (const key of ['email', 'telephone', 'name']) {
      const item = row[key]
      if (typeof item !== 'string') continue
      if (key === 'email') result.emails.push(item.replace(/^mailto:/iu, ''))
      else if (key === 'telephone') result.phones.push(item)
      else result.names.push(item)
    }
    if (typeof row.address === 'string') result.addresses.push(row.address)
    else if (row.address && typeof row.address === 'object') {
      const address = Object.values(row.address as Record<string, unknown>).filter((item): item is string => typeof item === 'string').join(', ')
      if (address) result.addresses.push(address)
    }
    Object.values(row).forEach(visit)
  }
  values.forEach(visit)
  return result
}

function normalizePhone(value: string): string {
  const international = value.trim().startsWith('+')
  const withoutTrunk = international ? value.replace(/\(0\)/gu, '') : value
  return `${international ? '+' : ''}${withoutTrunk.replace(/\D/gu, '')}`
}

export type PhoneSource = 'tel' | 'visible_text' | 'structured_data' | 'map_field'

// 电话清洗：网页文本里的年份区间（2016-2020）、日期（07/14/2026）、零件号（5000/4000）、
// 门牌号+邮编碎片（"130 10-24"）、经纬度（54.2744...）都会被误识别为电话，统一在这里拦截。
export function sanitizePhone(raw: string, source: PhoneSource): { value: string; normalizedValue: string } | null {
  // 先剥掉 Google 地图图标字体的私有区字符（如 \ue0b0 电话图标会混进文本）
  const value = raw.replace(/[\uE000-\uF8FF]/gu, ' ').replace(/\s+/gu, ' ').trim()
  if (!value) return null
  // 车型年款（2016-2020、2004-2005）不是电话
  if (/^(19|20)\d{2}\s*[-–—/]\s*\d{2,4}/u.test(value)) return null
  if (/^\d{1,2}[/.]\d{1,2}[/.]\d{2,4}/u.test(value)) return null
  if (/\//u.test(value)) return null
  if (/[a-zA-Z一-鿿]/u.test(value)) return null
  const digits = value.replace(/\D/gu, '')
  const minDigits = source === 'visible_text' ? 9 : 7
  if (digits.length < minDigits || digits.length > 15) return null
  // 页面文本里“门牌号+邮编”式碎片：无 +/括号开头、无分隔符、纯两段数字。
  if (source === 'visible_text' && !/^[+(]/u.test(value) && !/[-–()]/u.test(value) && /^\d{2,4} \d{4,6}$/u.test(value)) return null
  const normalizedValue = normalizePhone(value)
  if (normalizedValue.replace(/\D/gu, '').length < minDigits) return null
  return { value, normalizedValue }
}

export function isValidEmail(value: string): boolean {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(value) || value.length > 320) return false
  // 图片资源（foo@2x.png）和占位域名不是邮箱。
  if (/\.(?:png|jpe?g|gif|webp|svg|css|js)$/iu.test(value)) return false
  if (/@example\.(?:com|org|net)$/iu.test(value)) return false
  return true
}

function safeUrl(value: string, base: string): URL | undefined {
  try { return new URL(value, base) } catch { return undefined }
}

function normalizedUrl(value: URL): string {
  value.hash = ''
  return value.toString()
}

function excerptAround(text: string, index: number, length: number): string {
  return text.slice(Math.max(0, index - 120), index + length + 120)
}
