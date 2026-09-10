import { getCountries, parsePhoneNumberFromString, type CountryCode } from 'libphonenumber-js'
import type { LeadContactPoint, LeadEvidencePayload } from '@aivoya/contracts'
import { evidence } from './evidence.js'

export interface PublicPage {
  readonly url: string
  readonly title: string
  readonly visibleText: string
  readonly links: readonly { href: string; text: string }[]
  readonly jsonLd: readonly unknown[]
  /** 站点自称的名字（og:site_name / application-name）。 */
  readonly siteName?: string | undefined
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

// 用正则而非字面域名：pinterest.de / pinterest.co.uk / linkedin.cn / fb.me 这些
// 变体此前匹配不上（旧实现只做 hostname === domain 或 endsWith('.'+domain)）。
const socialKinds = [
  [/(?:^|\.)linkedin\.(?:com|cn)$/u, 'linkedin'],
  [/(?:^|\.)(?:facebook\.com|fb\.com|fb\.me)$/u, 'facebook'],
  [/(?:^|\.)instagram\.com$/u, 'instagram'],
  [/(?:^|\.)(?:youtube\.com|youtu\.be)$/u, 'youtube'],
  [/(?:^|\.)(?:x\.com|twitter\.com)$/u, 'x'],
  [/(?:^|\.)(?:wa\.me|whatsapp\.com|api\.whatsapp\.com)$/u, 'whatsapp'],
  [/(?:^|\.)tiktok\.com$/u, 'tiktok'],
  [/(?:^|\.)pinterest\.[a-z]{2,}(?:\.[a-z]{2,})?$/u, 'pinterest'],
  [/(?:^|\.)xing\.com$/u, 'xing'],
  // threads.net 暂缺：LeadContactKind 是封闭枚举，加一个平台要改 packages/contracts
  // 并重发 api/worker。留到契约开放那一步一起加。
] as const

export function extractContacts(page: PublicPage, region?: CountryCode): ContactExtraction {
  // 页面自身的 ccTLD 是最可靠的地区信号：抓 harringtonindustries.com.au 时按澳洲解析。
  const phoneRegion = region ?? regionFromUrl(page.url)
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
      const cleaned = sanitizePhone(decodeURIComponent(href.pathname), 'tel', phoneRegion)
      if (cleaned) add({ kind: 'phone', value: cleaned.value, normalizedValue: cleaned.normalizedValue }, 'phone', 'tel', link.text || cleaned.value)
      continue
    }
    // 老站点大量把社媒写成 http://。此前这里在社媒判定之前无条件丢弃，
    // 造成“页面上明明有社媒图标却一条都抓不到”。与 official-site-ranker.safeHttps
    // 保持一致：先升级成 https 再判定。
    if (href.protocol === 'http:') href.protocol = 'https:'
    if (href.protocol !== 'https:') continue
    const social = socialKinds.find(([pattern]) => pattern.test(href.hostname))
    const profile = social ? socialProfile(href, social[1]) : undefined
    if (social && profile) {
      add({ kind: social[1], value: profile.value, normalizedValue: profile.normalizedValue }, 'socialLink', 'link', link.text || profile.value)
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
    const cleaned = sanitizePhone(match[0], 'visible_text', phoneRegion)
    if (cleaned) {
      add({ kind: 'phone', value: cleaned.value, normalizedValue: cleaned.normalizedValue }, 'phone', 'visible_text', excerptAround(page.visibleText, match.index ?? 0, match[0].length))
    }
  }
  const structured = structuredFacts(page.jsonLd)
  for (const email of structured.emails) {
    if (isValidEmail(email)) add({ kind: 'email', value: email, normalizedValue: email.toLowerCase() }, 'email', 'structured_data', email)
  }
  for (const phone of structured.phones) {
    const cleaned = sanitizePhone(phone, 'structured_data', phoneRegion)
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

// JSON-LD 里 name 字段遍布面包屑（ListItem）、导航（SiteNavigationElement）、产品列表和文章，
// 无差别收集会把 "Home" / "About" / 产品名当成公司名。只认组织类节点上的 name。
const organizationTypes = /(?:^|:)(?:organization|corporation|company|localbusiness|professionalservice|store|manufacturer|ngo|governmentorganization|educationalorganization|[a-z]*business)$/iu

function isOrganizationNode(row: Record<string, unknown>): boolean {
  const type = row['@type']
  const values = Array.isArray(type) ? type : [type]
  return values.some((item) => typeof item === 'string' && organizationTypes.test(item.trim()))
}

function structuredFacts(values: readonly unknown[]): { emails: string[]; phones: string[]; names: string[]; addresses: string[] } {
  const result = { emails: [] as string[], phones: [] as string[], names: [] as string[], addresses: [] as string[] }
  const visit = (value: unknown) => {
    if (Array.isArray(value)) return value.forEach(visit)
    if (!value || typeof value !== 'object') return
    const row = value as Record<string, unknown>
    const organization = isOrganizationNode(row)
    for (const key of ['email', 'telephone', 'name']) {
      const item = row[key]
      if (typeof item !== 'string') continue
      if (key === 'email') result.emails.push(item.replace(/^mailto:/iu, ''))
      else if (key === 'telephone') result.phones.push(item)
      else if (organization) result.names.push(item)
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

export type PhoneSource = 'tel' | 'visible_text' | 'structured_data' | 'map_field'

// 号码的“国内写法”只有知道地区才解析得了：(02) 9771 2411 是澳洲、0711 5188660 是德国、
// 400-820-8888 是中国——不给地区时它们全部解析失败。企业官网的 ccTLD 是最可靠的地区来源。
const ccTldRegions: Readonly<Record<string, CountryCode>> = {
  au: 'AU', nz: 'NZ', uk: 'GB', gb: 'GB', ie: 'IE', de: 'DE', at: 'AT', ch: 'CH',
  fr: 'FR', it: 'IT', es: 'ES', pt: 'PT', nl: 'NL', be: 'BE', dk: 'DK', se: 'SE',
  no: 'NO', fi: 'FI', pl: 'PL', cz: 'CZ', hu: 'HU', ro: 'RO', gr: 'GR', tr: 'TR',
  ru: 'RU', ua: 'UA', cn: 'CN', tw: 'TW', hk: 'HK', jp: 'JP', kr: 'KR', sg: 'SG',
  my: 'MY', th: 'TH', vn: 'VN', id: 'ID', ph: 'PH', in: 'IN', pk: 'PK', ae: 'AE',
  sa: 'SA', il: 'IL', za: 'ZA', eg: 'EG', ng: 'NG', ke: 'KE', br: 'BR', mx: 'MX',
  ar: 'AR', cl: 'CL', co: 'CO', pe: 'PE', ca: 'CA', us: 'US',
}

// 计划里的地域存的是国家名（"Australia" / "德国"），而号码解析要 ISO 码。
// 用 Intl.DisplayNames 反查，中英文都认，不必再维护一份国家名表。
let countryNameIndex: Map<string, CountryCode> | undefined

export function regionFromCountryName(value: string | undefined): CountryCode | undefined {
  if (!value) return undefined
  if (!countryNameIndex) {
    countryNameIndex = new Map()
    for (const locale of ['en', 'zh']) {
      const names = new Intl.DisplayNames([locale], { type: 'region' })
      for (const code of getCountries()) {
        const name = names.of(code)
        if (name) countryNameIndex.set(name.toLowerCase(), code)
      }
    }
  }
  const key = value.trim().toLowerCase()
  return countryNameIndex.get(key) ?? (/^[A-Z]{2}$/u.test(value.trim().toUpperCase())
    ? getCountries().find((code) => code === value.trim().toUpperCase())
    : undefined)
}

export function regionFromUrl(value: string): CountryCode | undefined {
  try {
    const labels = new URL(value).hostname.toLowerCase().split('.')
    return ccTldRegions[labels.at(-1) ?? '']
  } catch {
    return undefined
  }
}

// 电话清洗：网页文本里的年份区间（2016-2020）、日期（07/14/2026）、零件号（5000/4000）、
// 门牌号+邮编碎片（"130 10-24"）、经纬度（54.2744...）都会被误识别为电话，统一在这里拦截。
export function sanitizePhone(
  raw: string,
  source: PhoneSource,
  region?: CountryCode,
): { value: string; normalizedValue: string } | null {
  // 先剥掉 Google 地图图标字体的私有区字符（如 \ue0b0 电话图标会混进文本）
  const value = raw.replace(/[\uE000-\uF8FF]/gu, ' ').replace(/\s+/gu, ' ').trim()
  if (!value) return null
  // 车型年款（2016-2020、2004-2005）不是电话
  if (/^(19|20)\d{2}\s*[-–—/]\s*\d{2,4}/u.test(value)) return null
  if (/^\d{1,2}[/.]\d{1,2}[/.]\d{2,4}/u.test(value)) return null
  if (/\//u.test(value)) return null
  if (/[a-zA-Z一-鿿]/u.test(value)) return null
  const digits = value.replace(/\D/gu, '')
  if (digits.length < 7 || digits.length > 15) return null
  // 页面文本里“门牌号+邮编”式碎片：无 +/括号开头、无分隔符、纯两段数字。
  if (source === 'visible_text' && !/^[+(]/u.test(value) && !/[-–()]/u.test(value) && /^\d{2,4} \d{4,6}$/u.test(value)) return null

  // 用真实号码规划校验，取代原先“7-15 位数字”的粗规则。
  // 无地区时只有 +国际格式 能通过；国内写法必须靠 region 才解析得出来。
  // 归一成 E.164，让 "847-520-1133" / "8475201133" / "+1 847 520 1133" 收敛成同一条。
  for (const candidateRegion of region ? [region] : [undefined, 'US' as CountryCode]) {
    const parsed = parsePhoneNumberFromString(value, candidateRegion)
    if (parsed?.isValid()) return { value, normalizedValue: parsed.number }
  }
  return null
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

// 分享按钮的第一段路径都以 share 开头：/sharer/sharer.php、/shareArticle、/share-offsite、/share。
// 旧规则写成 `\/share(?:[/?]|$)`，要求 share 后面紧跟分隔符，于是 LinkedIn 实际用的
// /shareArticle 整个漏过去——真实采集里一家公司被塞进 5 条分享链接当“社媒账号”。
function isShareIntent(url: URL): boolean {
  const first = url.pathname.split('/')[1] ?? ''
  return /^share/iu.test(first) || /pin\/create|intent\/(?:tweet|share)/iu.test(url.pathname)
}

// YouTube 的视频页不是企业账号。频道形态只有 /channel/…、/c/…、/user/…、/@handle。
const youtubeProfile = /^\/(?:channel\/|c\/|user\/|@)[^/]+/u

// 社媒链接要收敛成账号本身，否则同一账号会因追踪参数、子页面重复入库：
// 真实数据里出现过 /company/2335483?trk=tyah 与 /company/keats-manufacturing-co-?trk=tyah 并存。
const baseProfileDepth: Readonly<Record<string, number>> = {
  linkedin: 2, facebook: 1, instagram: 1, x: 1, tiktok: 1, pinterest: 1, xing: 2, youtube: 2,
}

// YouTube 的 /@handle 只有一段，/channel|c|user/<id> 有两段——统一按 2 段截会把 /@handle
// 后面的内容误留，按 1 段截又会把频道 ID 砍掉（真实数据里 /channel/UC…/videos 被截成 /channel）。
function profileDepthFor(kind: string, pathname: string): number {
  if (kind === 'youtube') return pathname.startsWith('/@') ? 1 : 2
  return baseProfileDepth[kind] ?? 1
}

// LinkedIn 同一家公司同时存在数字 ID 与 slug 两种链接（/company/2335483 与
// /company/keats-manufacturing-co-），URL 上看不出等价，会在详情里显示成两个图标。
// 同一候选内两者并存时保留 slug——它可读、且是 LinkedIn 的规范形式。
export function dropRedundantCompanyProfiles(
  contacts: readonly LeadContactPoint[],
): LeadContactPoint[] {
  const numericCompany = /\/company\/\d+$/u
  // 只有“公司 slug 链接”才算等价形式。/in/<人名> 是个人主页，不能拿它顶替公司页。
  const hasCompanySlug = contacts.some(({ kind, normalizedValue }) =>
    kind === 'linkedin' && /\/company\//u.test(normalizedValue) && !numericCompany.test(normalizedValue))
  if (!hasCompanySlug) return [...contacts]
  return contacts.filter(({ kind, normalizedValue }) =>
    !(kind === 'linkedin' && numericCompany.test(normalizedValue)))
}

export function socialProfile(href: URL, kind: string): { value: string; normalizedValue: string } | undefined {
  if (isShareIntent(href)) return undefined
  if (kind === 'youtube' && !youtubeProfile.test(href.pathname)) return undefined
  // WhatsApp 的号码就在 query 里（api.whatsapp.com/send?phone=…），不能剥。
  if (kind === 'whatsapp') return { value: href.toString(), normalizedValue: normalizedUrl(href) }

  const canonical = new URL(href.toString())
  canonical.hash = ''
  // Facebook 的数字主页把账号 id 放在 query 里（/profile.php?id=123），剥掉就废了。
  const facebookId = kind === 'facebook' && canonical.pathname === '/profile.php'
    ? canonical.searchParams.get('id')
    : null
  canonical.search = facebookId ? `?id=${facebookId}` : ''
  canonical.hostname = canonical.hostname.toLowerCase().replace(/^(?:www|m|[a-z]{2})\./u, '')
  const segments = canonical.pathname.split('/').filter(Boolean)
    .slice(0, profileDepthFor(kind, canonical.pathname))
  if (segments.length === 0) return undefined
  canonical.pathname = `/${segments.join('/')}`
  return { value: href.toString(), normalizedValue: canonical.toString() }
}

function excerptAround(text: string, index: number, length: number): string {
  return text.slice(Math.max(0, index - 120), index + length + 120)
}
