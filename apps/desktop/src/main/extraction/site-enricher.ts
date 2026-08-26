import { createHash } from 'node:crypto'
import { LeadCandidatePayloadSchema, type LeadCandidatePayload } from '@aivoya/contracts'
import type { BrowserHost } from '../automation/browser-host.js'
import { dropRedundantCompanyProfiles, extractContacts, regionFromUrl, sanitizePhone } from './contact-extractor.js'
import type { CountryCode } from 'libphonenumber-js'
import { betterDisplayName, nameFromDomain } from './company-name.js'
import { rankOfficialSites } from './official-site-ranker.js'
import { prioritizedSameSiteLinks } from './site-crawl-policy.js'

export interface SiteEnrichmentResult {
  readonly candidate: LeadCandidatePayload
  readonly status: 'completed' | 'timed_out' | 'failed' | 'no_site'
}

export class SiteEnricher {
  constructor(
    private readonly browser: BrowserHost,
    private readonly delay: (milliseconds: number) => Promise<void> = (milliseconds) => (
      new Promise((resolve) => setTimeout(resolve, milliseconds))
    ),
  ) {}

  // regionHint 来自搜索计划的目标国家：.com 域名推不出 ccTLD 时，
  // 用它解析国内写法的电话（德国公司用 .com 时写 0621 3905 1000 很常见）。
  async enrich(candidate: LeadCandidatePayload, regionHint?: CountryCode): Promise<SiteEnrichmentResult> {
    const { candidate: resolved, mapListedWebsite } = await this.resolveMapsPlace(candidate, regionHint)
    // 地图详情页 / 搜索结果页不是企业官网，不当“官网”爬。
    const sourceUrls = resolved.sources.map(({ sourceUrl }) => sourceUrl).filter((url) => !isMapsListingUrl(url))
    // 候选自带的 websiteUrl 仍然参与排名，但只有当它来自地图商家面板时才是权威信号。
    // 搜索路径下它只是“某条搜索结果的链接”，若也按权威信号 +100 分，
    // 目录站/社媒/维基会被这 100 分抵消掉排除前的惩罚，全部混进官网集合。
    const ownWebsite = resolved.websiteUrl && !isMapsListingUrl(resolved.websiteUrl)
      ? resolved.websiteUrl.replace(/^http:\/\//iu, 'https://')
      : undefined
    if (ownWebsite) sourceUrls.unshift(ownWebsite)
    const officialSites = rankOfficialSites({
      name: resolved.displayName,
      ...(mapListedWebsite ? { listedWebsiteUrl: mapListedWebsite } : {}),
      ...(ownWebsite ? { ownWebsiteUrl: ownWebsite } : {}),
    }, sourceUrls)
      .filter(({ classification }) => classification !== 'directory_or_profile')
    if (officialSites.length === 0) return { candidate: resolved, status: 'no_site' }
    const startedAt = Date.now()
    let merged = resolved
    try {
      for (const site of officialSites) {
        if (Date.now() - startedAt > 5 * 60_000) return { candidate: merged, status: 'timed_out' }
        this.browser.allowDiscoveredUrl(site.url)
        this.browser.allowDiscoveredOrigin(site.url)
        const home = await this.visit(site.url)
        merged = mergePage(merged, home, regionHint)
        const prioritized = prioritizedSameSiteLinks(site.url, home.links)
        for (const url of prioritized) {
          if (Date.now() - startedAt > 5 * 60_000) return { candidate: merged, status: 'timed_out' }
          this.browser.allowDiscoveredUrl(url)
          merged = mergePage(merged, await this.visit(url), regionHint)
        }
      }
      return { candidate: LeadCandidatePayloadSchema.parse(merged), status: 'completed' }
    } catch (error) {
      return {
        candidate: merged,
        status: error instanceof Error && error.message === 'SITE_PAGE_TIMEOUT' ? 'timed_out' : 'failed',
      }
    }
  }

  private async visit(url: string) {
    // 代理/网络抖动时常见一次性连接失败，每个页面允许重试一次。
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await Promise.race([
          this.browser.navigate(url),
          this.delay(30_000).then(() => { throw new Error('SITE_PAGE_TIMEOUT') }),
        ])
        await this.delay(2_500)
        return await this.browser.publicPage()
      } catch (error) {
        if (attempt === 1) throw error
        await this.delay(3_000)
      }
    }
    throw new Error('SITE_PAGE_UNREACHABLE')
  }

  // 地图渠道采到的候选只有 Google 地图详情页链接，不是企业官网。
  // 先打开详情页读出官网 / 电话 / 地址，再用官网走正常的站内提取。
  private async resolveMapsPlace(
    candidate: LeadCandidatePayload,
    regionHint?: CountryCode,
  ): Promise<{ candidate: LeadCandidatePayload; mapListedWebsite?: string }> {
    const placeUrl = candidate.websiteUrl
    if (!placeUrl || !/\/maps\/place\//iu.test(placeUrl)) return { candidate }
    try {
      this.browser.allowDiscoveredUrl(placeUrl)
      this.browser.allowDiscoveredOrigin(placeUrl)
      await Promise.race([
        this.browser.navigate(placeUrl),
        this.delay(30_000).then(() => { throw new Error('SITE_PAGE_TIMEOUT') }),
      ])
      // 地图详情面板是 SPA 异步渲染的，固定等待读不到元素会误判“无官网”——
      // 轮询直到官网/电话/地址任一出现（约 8 秒上限）。
      let details = await this.browser.mapsPlaceDetails()
      for (let attempt = 0; attempt < 4 && !details.websiteUrl && !details.phone && !details.address; attempt += 1) {
        await this.delay(2_000)
        details = await this.browser.mapsPlaceDetails()
      }
      let next = candidate
      let mapListedWebsite: string | undefined
      if (details.websiteUrl) {
        // Google 地图经常列出 http:// 官网，统一升级为 https 再走后续抓取。
        const websiteUrl = details.websiteUrl.replace(/^http:\/\//iu, 'https://')
        const domain = safeDomain(websiteUrl)
        next = { ...next, websiteUrl, ...(domain ? { primaryDomain: domain } : {}) }
        mapListedWebsite = websiteUrl
      }
      if (details.phone) {
        // 地图面板的电话是国内写法，地区取自该商家官网的 ccTLD。
        const cleaned = sanitizePhone(details.phone, 'map_field', regionFromUrl(next.websiteUrl ?? placeUrl) ?? regionHint)
        if (cleaned
          && !next.contacts.some(({ kind, normalizedValue: existing }) => kind === 'phone' && existing === cleaned.normalizedValue)) {
          next = { ...next, contacts: [...next.contacts, { kind: 'phone' as const, value: cleaned.value, normalizedValue: cleaned.normalizedValue }] }
        }
      }
      if (details.address && !next.address) next = { ...next, address: details.address }
      return { candidate: next, ...(mapListedWebsite ? { mapListedWebsite } : {}) }
    } catch {
      return { candidate }
    }
  }
}

function safeDomain(value: string): string | undefined {
  try { return new URL(value).hostname.replace(/^www\./iu, '') } catch { return undefined }
}

// Google/Bing 的页面（地图详情、搜索结果、帮助页等）都不是企业官网。
function isMapsListingUrl(value: string): boolean {
  try {
    const hostname = new URL(value).hostname.replace(/^www\./iu, '').toLowerCase()
    return hostname === 'google.com' || hostname.endsWith('.google.com')
      || hostname === 'bing.com' || hostname.endsWith('.bing.com')
  } catch {
    return false
  }
}

function mergePage(candidate: LeadCandidatePayload, page: Awaited<ReturnType<BrowserHost['publicPage']>>, regionHint?: CountryCode): LeadCandidatePayload {
  // 页面自身 ccTLD 优先；推不出时才退回计划的目标国家。
  const extraction = extractContacts(page, regionFromUrl(page.url) ?? regionHint)
  const sourceId = deterministicUuid(`official:${candidate.candidateId}:${page.url}`)
  const contacts = [...candidate.contacts]
  for (const contact of extraction.contacts) {
    if (contacts.length >= 100) break
    if (!contacts.some(({ kind, normalizedValue }) => kind === contact.kind && normalizedValue === contact.normalizedValue)) contacts.push(contact)
  }
  const evidence = [...candidate.evidence, ...extraction.evidence].slice(-200)
  const sources = candidate.sources.some((source) => source.sourceUrl === page.url)
    ? candidate.sources
    : [...candidate.sources, {
      sourceId,
      provider: 'official_website' as const,
      sourceUrl: page.url,
      pageTitle: page.title,
      collectedAt: page.collectedAt,
    }].slice(0, 100)
  const legalName = candidate.legalName ?? extraction.companyNames[0]
  const address = candidate.address ?? extraction.addresses[0]
  // 名字此前在最不可靠的环节（搜索结果锚文本）被一次性定死，官网上的真实名字无权修正它。
  // 现在：只有当现有名字是占位/导航残留时，才用官网 JSON-LD 的组织名或页面标题顶替。
  const displayName = betterDisplayName(candidate.displayName, [
    ...extraction.companyNames,
    page.title,
    // 兜底：标题也不可用时从域名反推（chicago-tire-mccook.com → Chicago Tire Mccook）
    ...(nameFromDomain(candidate.primaryDomain) ? [nameFromDomain(candidate.primaryDomain)!] : []),
  ])
  return {
    ...candidate,
    displayName,
    ...(legalName ? { legalName } : {}),
    ...(address ? { address } : {}),
    contacts: dropRedundantCompanyProfiles(contacts),
    sources,
    evidence,
    confidence: Math.max(candidate.confidence, 0.8),
  }
}

function deterministicUuid(value: string): string {
  const hex = createHash('sha256').update(value).digest('hex').slice(0, 32).split('')
  hex[12] = '4'
  hex[16] = ['8', '9', 'a', 'b'][Number.parseInt(hex[16]!, 16) % 4]!
  return `${hex.slice(0, 8).join('')}-${hex.slice(8, 12).join('')}-${hex.slice(12, 16).join('')}-${hex.slice(16, 20).join('')}-${hex.slice(20).join('')}`
}
