import { isGoogleSearchDomain } from '../security.js'

export function isOpaqueGoogleRedirect(value: string): boolean {
  try {
    const url = new URL(value)
    const token = url.searchParams.get('url')
    return url.protocol === 'https:'
      && !url.port
      && isGoogleSearchDomain(url.hostname)
      && url.pathname === '/goto'
      && Boolean(token && /^CAES[A-Za-z0-9_-]{20,2000}$/u.test(token))
  } catch {
    return false
  }
}

export function safeGoogleRedirectDestination(value: string): string | undefined {
  try {
    const destination = new URL(value)
    if (!isSafePublicHttps(destination)) return undefined
    return destination.toString()
  } catch {
    return undefined
  }
}

function isSafePublicHttps(url: URL): boolean {
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false
  const host = url.hostname.toLowerCase()
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false
  if (/^(?:127|10|0)\./u.test(host) || /^169\.254\./u.test(host) || /^192\.168\./u.test(host)) return false
  const private172 = /^172\.(\d{1,3})\./u.exec(host)
  return !private172 || Number(private172[1]) < 16 || Number(private172[1]) > 31
}
