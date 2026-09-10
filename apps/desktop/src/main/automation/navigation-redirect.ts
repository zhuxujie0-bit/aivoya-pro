import { isAllowedBrowserNavigation, isGoogleSearchDomain } from '../security.js'

/**
 * Electron 偶尔把 Google 的国家站跳转报告为 ERR_ABORTED，虽然目标页已正常加载。
 * 只有最终页仍是同一条受允许的检索时才能把它当成功；上一轮 Maps 等陈旧页面不算。
 */
export function isEquivalentSearchRedirect(
  requestedValue: string,
  landedValue: string,
  discoveredUrls: ReadonlySet<string>,
): boolean {
  try {
    const requested = new URL(requestedValue)
    const landed = new URL(landedValue)
    if (!isAllowedBrowserNavigation(landed.toString(), discoveredUrls)) return false

    const requestedProvider = searchProvider(requested)
    if (!requestedProvider || searchProvider(landed) !== requestedProvider) return false

    for (const key of ['q', 'udm', 'tbm']) {
      if (requested.searchParams.has(key)
        && requested.searchParams.get(key) !== landed.searchParams.get(key)) return false
    }

    if (requested.searchParams.has('q')) return true
    if (requested.pathname.startsWith('/maps/')) {
      const searchPath = requested.pathname.split('/@', 1)[0]
      return landed.pathname.startsWith(searchPath!)
    }
    if (requested.searchParams.has('olud')) {
      return landed.searchParams.has('olud') || landed.hostname === 'lens.google.com'
    }
    return requested.pathname === landed.pathname
  } catch {
    return false
  }
}

function searchProvider(url: URL): 'google' | 'bing' | undefined {
  if (url.hostname === 'lens.google.com'
    || url.hostname === 'consent.google.com'
    || url.hostname === 'www.google.com'
    || isGoogleSearchDomain(url.hostname)) return 'google'
  if (url.hostname === 'www.bing.com') return 'bing'
  return undefined
}
