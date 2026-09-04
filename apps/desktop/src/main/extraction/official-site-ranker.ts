export interface OfficialSiteCandidate {
  readonly url: string
  readonly score: number
  readonly classification: 'probable_official' | 'possible_official' | 'directory_or_profile'
  readonly reasons: readonly string[]
}

// 社媒、百科、B2B 目录、招聘/企业数据库、综合电商：这些站点上的页面永远不是企业自己的官网。
// 此前它们只被扣 90 分，而“来源列出的官网”加 100 分，净得 10 分正好压在 possible_official
// 的门槛上——黑名单等于从未生效。改成硬排除：命中即判 directory_or_profile，不参与打分。
const excludedHosts = [
  /(^|\.)linkedin\.com$/u, /(^|\.)facebook\.com$/u, /(^|\.)fb\.com$/u,
  /(^|\.)instagram\.com$/u, /(^|\.)x\.com$/u, /(^|\.)twitter\.com$/u,
  /(^|\.)youtube\.com$/u, /(^|\.)youtu\.be$/u, /(^|\.)tiktok\.com$/u,
  /(^|\.)pinterest\./u, /(^|\.)xing\.com$/u, /(^|\.)weibo\.com$/u,
  /(^|\.)wikipedia\.org$/u, /(^|\.)wikidata\.org$/u, /(^|\.)wikimedia\.org$/u,
  /(^|\.)crunchbase\.com$/u, /(^|\.)bloomberg\.com$/u, /(^|\.)zoominfo\.com$/u,
  /(^|\.)dnb\.com$/u, /(^|\.)opencorporates\.com$/u, /(^|\.)glassdoor\./u,
  /(^|\.)indeed\./u, /(^|\.)yelp\./u, /(^|\.)tripadvisor\./u,
  /(^|\.)europages\./u, /(^|\.)kompass\.com$/u, /(^|\.)yellowpages\./u,
  /(^|\.)wlw\.de$/u, /(^|\.)industrystock\.com$/u, /(^|\.)thomasnet\.com$/u,
  /(^|\.)alibaba\.com$/u, /(^|\.)made-in-china\.com$/u, /(^|\.)indiamart\.com$/u,
  /(^|\.)amazon\./u, /(^|\.)ebay\./u, /(^|\.)etsy\.com$/u,
  /(^|\.)google\./u, /(^|\.)bing\.com$/u, /(^|\.)yahoo\./u,
  // 以下为 2026-08-25 真实采集中观察到的噪音：B2B 目录、市场研究报告站、行业媒体。
  /(^|\.)ensun\.io$/u, /(^|\.)exporthub\.com$/u, /(^|\.)imarcgroup\.com$/u,
  /(^|\.)tradeford\.com$/u, /(^|\.)tradekey\.com$/u, /(^|\.)ec21\.com$/u,
  /(^|\.)fasten\.it$/u,
  /(^|\.)globalsources\.com$/u, /(^|\.)go4worldbusiness\.com$/u, /(^|\.)tradewheel\.com$/u,
  /(^|\.)statista\.com$/u, /(^|\.)ibisworld\./u, /(^|\.)marketsandmarkets\.com$/u,
  /(^|\.)grandviewresearch\.com$/u, /(^|\.)mordorintelligence\.com$/u,
  /(^|\.)globenewswire\.com$/u, /(^|\.)prnewswire\.com$/u, /(^|\.)businesswire\.com$/u,
  /(^|\.)medium\.com$/u, /(^|\.)substack\.com$/u, /(^|\.)blogspot\./u, /(^|\.)wordpress\.com$/u,
  /(^|\.)sohu\.com$/u, /(^|\.)163\.com$/u, /(^|\.)sina\.com\.cn$/u, /(^|\.)zhihu\.com$/u,
  /(^|\.)jishulink\.com$/u, /(^|\.)eet-china\.com$/u, /(^|\.)yiche\.com$/u, /(^|\.)laserfair\.com$/u,
  // 大型综合零售商与大卖场。它们确实在卖这些产品，所以既躲过了域名黑名单
  // （不是目录站），也常常躲过行业相关性判定（模型认为「卖灭蚊灯的」就是相关的）——
  // 但它们不是能触达的客户，客服邮箱发过去没有任何意义。
  // 2026-09-02 真实采集中观察到：tesco / dollargeneral / target / costco / walmart / homedepot。
  /(^|\.)walmart\./u, /(^|\.)target\.com$/u, /(^|\.)costco\./u,
  /(^|\.)homedepot\./u, /(^|\.)lowes\.com$/u, /(^|\.)menards\.com$/u,
  /(^|\.)tesco\./u, /(^|\.)sainsburys\.co\.uk$/u, /(^|\.)asda\.com$/u,
  /(^|\.)dollargeneral\.com$/u, /(^|\.)dollartree\.com$/u, /(^|\.)familydollar\.com$/u,
  /(^|\.)kroger\.com$/u, /(^|\.)wayfair\./u, /(^|\.)overstock\.com$/u,
  /(^|\.)aliexpress\./u, /(^|\.)temu\.com$/u, /(^|\.)shein\./u,
  /(^|\.)shopee\./u, /(^|\.)lazada\./u, /(^|\.)rakuten\./u, /(^|\.)mercadolibre\./u,
  /(^|\.)carrefour\./u, /(^|\.)ikea\.com$/u, /(^|\.)bestbuy\.com$/u,
  /directory|marketplace/iu,
]

// 排除判断此前只用在“这个 URL 要不要当官网去爬”，没用在“这条搜索结果要不要收成候选”，
// 所以 au.linkedin.com 这类结果照样进了候选列表。导出给采集端复用。
export function isExcludedHost(value: string): boolean {
  try {
    return excludedHosts.some((pattern) => pattern.test(new URL(value).hostname))
  } catch {
    return false
  }
}

// 榜单页（"Top 14 Metal Stamping Manufacturers in ..."）讲的是一批公司，本身不是公司。
// 光看 Top/Best 开头会误伤真实公司名（"Best Bar Reinforcements" 是澳洲的真公司）。
// 因此额外要求出现**数字**或**复数公司名词**——两者都是榜单标题的稳定特征。
const companyPlural = 'companies|manufacturers|suppliers|firms|vendors|distributors|brands|factories|fabricators|exporters'
const listicleTitle = new RegExp(
  `^\\s*(?:top|best)\\s+\\d+\\b`               // Top 14 …
  + `|^\\s*\\d+\\s+(?:top|best)\\b`            // 10 Best …
  + `|^\\s*the\\s+\\d+\\s+best\\b`            // The 10 Best …
  + `|^\\s*(?:top|best)\\b.*\\b(?:${companyPlural})\\b`  // Top … Manufacturers
  + `|^\\s*leading\\b.*\\b(?:factory|manufacturer|supplier|vendor|distributor)s?\\b.*\\blist\\b` // Leading … Factory List
  + `|^\\s*list\\s+of\\b`,
  'iu',
)

export function looksLikeListicle(title: string): boolean {
  return listicleTitle.test(title)
}

export function rankOfficialSites(
  // listedWebsiteUrl 只接受“权威来源明确列出的官网”——即地图商家面板读出的那一个。
  // 搜索结果的链接不具备这种权威性，走 ownWebsiteUrl（见 site-enricher.ts）。
  // ownWebsiteUrl 是候选自身的链接：搜索路径下候选就是由这条链接产生的，排名的职责是
  // 在“另外发现的链接”里挑选，不该反过来否决候选自己——否则公司名是占位词时
  // 名字与域名对不上，整条搜索路径会一条都采不到。
  source: { readonly name: string; readonly listedWebsiteUrl?: string; readonly ownWebsiteUrl?: string },
  urls: readonly string[],
): OfficialSiteCandidate[] {
  const listed = source.listedWebsiteUrl ? canonical(source.listedWebsiteUrl) : undefined
  const own = source.ownWebsiteUrl ? canonical(source.ownWebsiteUrl) : undefined
  const nameTokens = normalizedTokens(source.name)
  return [...new Set(urls)].flatMap((value) => {
    const url = safeHttps(value)
    if (!url) return []
    const reasons: string[] = []
    let score = 0
    const canonicalUrl = canonical(url.toString())
    // 排除名单优先于一切加分信号，包括地图明确列出的官网——地图偶尔会把社媒主页填在官网栏里。
    if (excludedHosts.some((pattern) => pattern.test(url.hostname))) {
      return [{ url: canonicalUrl, score: 0, classification: 'directory_or_profile' as const, reasons: ['excluded_host'] }]
    }
    if (listed && canonicalUrl === listed) { score += 100; reasons.push('map_listed_website') }
    // 单靠这一项（40 + 根路径 5）刚好够到 probable_official，但仍受排除名单硬否决。
    if (own && canonicalUrl === own) { score += 40; reasons.push('candidate_own_link') }
    const domainTokens = normalizedTokens(url.hostname.replace(/^www\./u, ''))
    const overlap = domainTokens.filter((token) => nameTokens.includes(token)).length
    score += overlap * 18
    if (overlap > 0) reasons.push('name_domain_agreement')
    if (url.pathname === '/' || url.pathname === '') score += 5
    if (/\.pdf$/iu.test(url.pathname)) score -= 50
    return [{
      url: canonicalUrl,
      score,
      classification: score >= 45 ? 'probable_official' as const
        : score >= 10 ? 'possible_official' as const : 'directory_or_profile' as const,
      reasons,
    }]
  }).sort((left, right) => right.score - left.score).slice(0, 2)
}

function canonical(value: string): string {
  const url = new URL(value)
  url.hash = ''
  url.search = ''
  if (!url.pathname) url.pathname = '/'
  return url.toString()
}

function safeHttps(value: string): URL | undefined {
  try {
    const url = new URL(value)
    // 地图和页面里经常列出 http:// 官网，统一升级为 https（浏览器策略也只放行 https）。
    if (url.protocol === 'http:') url.protocol = 'https:'
    return url.protocol === 'https:' && !url.username && !url.password ? url : undefined
  } catch { return undefined }
}

function normalizedTokens(value: string): string[] {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ').split(' ').filter((token) => token.length >= 3 && !['gmbh', 'inc', 'ltd', 'com'].includes(token))
}
