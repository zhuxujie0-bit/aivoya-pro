export interface OfficialSiteCandidate {
  readonly url: string
  readonly score: number
  readonly classification: 'probable_official' | 'possible_official' | 'directory_or_profile'
  readonly reasons: readonly string[]
}

const penalties = [
  /(^|\.)linkedin\.com$/u, /(^|\.)facebook\.com$/u, /(^|\.)instagram\.com$/u,
  /directory|marketplace|yellowpages|europages|kompass|wikipedia|news/iu,
]

export function rankOfficialSites(
  source: { readonly name: string; readonly listedWebsiteUrl?: string },
  urls: readonly string[],
): OfficialSiteCandidate[] {
  const listed = source.listedWebsiteUrl ? canonical(source.listedWebsiteUrl) : undefined
  const nameTokens = normalizedTokens(source.name)
  return [...new Set(urls)].flatMap((value) => {
    const url = safeHttps(value)
    if (!url) return []
    const reasons: string[] = []
    let score = 0
    const canonicalUrl = canonical(url.toString())
    if (listed && canonicalUrl === listed) { score += 100; reasons.push('map_or_source_listed_website') }
    const domainTokens = normalizedTokens(url.hostname.replace(/^www\./u, ''))
    const overlap = domainTokens.filter((token) => nameTokens.includes(token)).length
    score += overlap * 18
    if (overlap > 0) reasons.push('name_domain_agreement')
    if (url.pathname === '/' || url.pathname === '') score += 5
    if (/\.pdf$/iu.test(url.pathname)) score -= 50
    if (penalties.some((pattern) => pattern.test(url.hostname))) { score -= 90; reasons.push('directory_or_profile_penalty') }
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
