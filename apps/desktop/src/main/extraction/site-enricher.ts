import { createHash } from 'node:crypto'
import { LeadCandidatePayloadSchema, type LeadCandidatePayload } from '@aivoya/contracts'
import type { BrowserHost } from '../automation/browser-host.js'
import { dropRedundantCompanyProfiles, extractContacts, regionFromUrl, sanitizePhone } from './contact-extractor.js'
import type { CountryCode } from 'libphonenumber-js'
import { nameFromDomain, officialDisplayName } from './company-name.js'
import { isMapsListingUrl } from './maps-listing.js'
import { classifyFailure } from '../automation/failure-class.js'
import { rankOfficialSites } from './official-site-ranker.js'
import { prioritizedSameSiteLinks } from './site-crawl-policy.js'

export interface SiteEnrichmentResult {
  readonly candidate: LeadCandidatePayload
  readonly status: 'completed' | 'timed_out' | 'failed' | 'no_site'
  // 官网首页正文（截断）：交给 AI 清洗生成业务简介用。首页打不开时缺省。
  readonly siteText?: string
}

/**
 * 页面看起来还没渲染完：既没有任何 mailto/tel/社媒链接，正文也短得不像一张真实页面。
 * 用于决定要不要再等一轮——判错的代价只是多等 3 秒，判漏的代价是整家企业没有联系方式。
 */
function looksUnrendered(page: { links: readonly { href: string }[]; visibleText: string }): boolean {
  const hasContactLink = page.links.some(({ href }) => /^(mailto:|tel:)/iu.test(href))
  return !hasContactLink && page.visibleText.trim().length < 400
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
    // 首个成功打开的官网首页正文，留给 AI 清洗写简介。截断到 4000 字，避免拖着整页 HTML 文本到处传。
    let siteText: string | undefined
    try {
      for (const site of officialSites) {
        if (Date.now() - startedAt > 40_000) return { candidate: merged, status: 'timed_out', ...(siteText ? { siteText } : {}) }
        this.browser.allowDiscoveredUrl(site.url)
        this.browser.allowDiscoveredOrigin(site.url)
        const home = await this.visit(site.url)
        if (!siteText && home.visibleText.trim()) siteText = home.visibleText.slice(0, 4000)
        merged = mergePage(merged, home, regionHint)
        // 子页按「最可能有联系方式」排序后取前 3：常见情况覆盖 联系页+关于页；
        // 入口是子域时覆盖 主站首页+主域首页+联系页——保证联系页不被挤出，兼顾速度与质量。
        const prioritized = prioritizedSameSiteLinks(site.url, home.links).slice(0, 3)
        for (const url of prioritized) {
          if (Date.now() - startedAt > 40_000) return { candidate: merged, status: 'timed_out', ...(siteText ? { siteText } : {}) }
          this.browser.allowDiscoveredUrl(url)
          // 每个子页单独兜住失败。此前六个待爬页共用外层 try，第 3 页一超时就
          // 整个 return failed——第 4、5、6 页（很可能正是联系页）根本不会被访问，
          // 而首页已经抓到的内容也只能以 failed 收尾。一个页面打不开不该连坐其余。
          try {
            merged = mergePage(merged, await this.visit(url), regionHint)
          } catch {
            continue
          }
        }
      }
      return { candidate: LeadCandidatePayloadSchema.parse(merged), status: 'completed', ...(siteText ? { siteText } : {}) }
    } catch (error) {
      const status = error instanceof Error && error.message === 'SITE_PAGE_TIMEOUT' ? 'timed_out' : 'failed'
      // 此前「官网暂不可达」把一切原因（跨域重定向被拦、SSL、超时、DNS…）糊成一句话，
      // 排查只能靠猜。本地诊断日志带上类别和域名，一眼定位；不进遥测，不含全文。
      console.warn(`[enrich] 官网抓取${status} class=${classifyFailure(error)} domain=${merged.primaryDomain ?? '?'}`)
      return { candidate: merged, status, ...(siteText ? { siteText } : {}) }
    }
  }

  private async visit(url: string) {
    // 跨境线路上 ERR_FAILED / TLS handshake 失败很常见，而且往往几秒后就恢复。
    // 此前只重试 1 次、固定间隔 3 秒——两次都撞上抖动就整家企业判 failed，
    // 真实语料里 envu / megacatch / inzecto 就是这样丢的。改成 3 次递增退避。
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await Promise.race([
          this.browser.navigate(url),
          this.delay(12_000).then(() => { throw new Error('SITE_PAGE_TIMEOUT') }),
        ])
        await this.delay(1_000)
        const page = await this.browser.publicPage()
        // 页脚懒加载和 SPA 渲染常常慢于这 1 秒，此时读到的是一张没有任何
        // 联系线索的空页。再等一次而不是直接认输——多花 1.5 秒，换回整页联系方式。
        if (looksUnrendered(page)) {
          await this.delay(1_500)
          return await this.browser.publicPage()
        }
        return page
      } catch (error) {
        if (attempt === 1) throw error
        await this.delay(1_500)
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
        this.delay(12_000).then(() => { throw new Error('SITE_PAGE_TIMEOUT') }),
      ])
      // 地图详情面板是 SPA 异步渲染的，固定等待读不到元素会误判“无官网”——
      // 轮询直到官网/电话/地址任一出现（约 4.5 秒上限）。
      let details = await this.browser.mapsPlaceDetails()
      for (let attempt = 0; attempt < 3 && !details.websiteUrl && !details.phone && !details.address; attempt += 1) {
        await this.delay(1_500)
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

function mergePage(candidate: LeadCandidatePayload, page: Awaited<ReturnType<BrowserHost['publicPage']>>, regionHint?: CountryCode): LeadCandidatePayload {
  // 少数站点/SSL 失败页 document.title 为空；契约要求来源标题非空，统一用域名兜底，
  // 否则第二个官网来源会让整个候选在最终 schema parse 时失败。
  const pageTitle = page.title.trim() || safeDomain(page.url) || 'Official website'
  const normalizedPage = { ...page, title: pageTitle }
  // 页面自身 ccTLD 优先；推不出时才退回计划的目标国家。
  const extraction = extractContacts(normalizedPage, regionFromUrl(page.url) ?? regionHint)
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
      pageTitle,
      collectedAt: page.collectedAt,
    }].slice(0, 100)
  const legalName = candidate.legalName ?? extraction.companyNames[0]
  const address = candidate.address ?? extraction.addresses[0]
  // 名字此前在最不可靠的环节（搜索结果锚文本）被一次性定死，官网上的真实名字无权修正它。
  // 现在：只有当现有名字是占位/导航残留时，才用官网 JSON-LD 的组织名或页面标题顶替。
  const displayName = officialDisplayName(
    candidate.displayName,
    // 权威来源：官网自报的名字，有权直接覆盖搜索阶段采到的名字。
    [...(page.siteName ? [page.siteName] : []), ...extraction.companyNames],
    // 兜底来源：页面标题常常是「商品名 | 品牌」，域名反推更是最后手段，
    // 这两类只在现有名字本身不可用时才顶替。
    [pageTitle, ...(nameFromDomain(candidate.primaryDomain) ? [nameFromDomain(candidate.primaryDomain)!] : [])],
  )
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
