const priorityPattern = /contact|kontakt|about|unternehmen|company|locations|standorte|legal|impressum|联系我们|关于我们/iu

export function prioritizedSameSiteLinks(
  originUrl: string,
  links: readonly { href: string; text: string }[],
): string[] {
  const origin = new URL(originUrl)
  if (origin.protocol !== 'https:') throw new Error('CRAWL_HTTPS_REQUIRED')
  const accepted = new Map<string, number>()
  for (const link of links) {
    try {
      const url = new URL(link.href, origin)
      if (url.protocol !== 'https:' || registrableProjection(url.hostname) !== registrableProjection(origin.hostname)) continue
      url.hash = ''
      if (url.toString() === origin.toString()) continue
      const match = `${url.pathname} ${link.text}`.match(priorityPattern)
      if (!match) continue
      accepted.set(url.toString(), /contact|kontakt|联系我们/iu.test(match[0]) ? 100 : 50)
    } catch { /* ignore malformed public links */ }
  }
  return [...accepted].sort((left, right) => right[1] - left[1]).map(([url]) => url).slice(0, 4)
}

function registrableProjection(hostname: string): string {
  const labels = hostname.toLowerCase().split('.')
  return labels.slice(-2).join('.')
}
