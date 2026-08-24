import { createHash } from 'node:crypto'
import { LeadCandidatePayloadSchema, type LeadCandidatePayload } from '@aivoya/contracts'
import type { BrowserHost } from '../automation/browser-host.js'
import { extractContacts, sanitizePhone } from './contact-extractor.js'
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

  async enrich(candidate: LeadCandidatePayload): Promise<SiteEnrichmentResult> {
    const resolved = await this.resolveMapsPlace(candidate)
    // 地图详情页 / 搜索结果页不是企业官网：既不当“官网”爬，也不当 listedWebsite 自匹配加分。
    const listedWebsite = resolved.websiteUrl && !isMapsListingUrl(resolved.websiteUrl)
      ? resolved.websiteUrl.replace(/^http:\/\//iu, 'https://')
      : undefined
    const sourceUrls = resolved.sources.map(({ sourceUrl }) => sourceUrl).filter((url) => !isMapsListingUrl(url))
    if (listedWebsite) sourceUrls.unshift(listedWebsite)
    const officialSites = rankOfficialSites({
      name: resolved.displayName,
      ...(listedWebsite ? { listedWebsiteUrl: listedWebsite } : {}),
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
        merged = mergePage(merged, home)
        const prioritized = prioritizedSameSiteLinks(site.url, home.links)
        for (const url of prioritized) {
          if (Date.now() - startedAt > 5 * 60_000) return { candidate: merged, status: 'timed_out' }
          this.browser.allowDiscoveredUrl(url)
          merged = mergePage(merged, await this.visit(url))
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
  private async resolveMapsPlace(candidate: LeadCandidatePayload): Promise<LeadCandidatePayload> {
    const placeUrl = candidate.websiteUrl
    if (!placeUrl || !/\/maps\/place\//iu.test(placeUrl)) return candidate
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
      if (details.websiteUrl) {
        // Google 地图经常列出 http:// 官网，统一升级为 https 再走后续抓取。
        const websiteUrl = details.websiteUrl.replace(/^http:\/\//iu, 'https://')
        const domain = safeDomain(websiteUrl)
        next = { ...next, websiteUrl, ...(domain ? { primaryDomain: domain } : {}) }
      }
      if (details.phone) {
        const cleaned = sanitizePhone(details.phone, 'map_field')
        if (cleaned
          && !next.contacts.some(({ kind, normalizedValue: existing }) => kind === 'phone' && existing === cleaned.normalizedValue)) {
          next = { ...next, contacts: [...next.contacts, { kind: 'phone' as const, value: cleaned.value, normalizedValue: cleaned.normalizedValue }] }
        }
      }
      if (details.address && !next.address) next = { ...next, address: details.address }
      return next
    } catch {
      return candidate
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

function mergePage(candidate: LeadCandidatePayload, page: Awaited<ReturnType<BrowserHost['publicPage']>>): LeadCandidatePayload {
  const extraction = extractContacts(page)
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
  return {
    ...candidate,
    ...(legalName ? { legalName } : {}),
    ...(address ? { address } : {}),
    contacts,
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
