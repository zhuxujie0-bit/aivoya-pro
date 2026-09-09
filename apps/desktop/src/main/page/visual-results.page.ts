import type { PageSnapshot, RecognizedElement } from '../surfaces/surface-adapter.js'
import type { PageHelpers } from './common.js'
import type { PageDocument } from './dom-types.js'
import type { PageScript } from './injectable.js'

/**
 * Google Images / Lens / Bing 识图的结果卡片。
 *
 * 只认结果卡片本身的类名，否则会混入 AI Mode、Exact matches 等页面框架链接——
 * 那些不是企业。上传图片之前停在入口页时这里返回空数组，快照仍然带着正文与
 * consent 元素，所以验证码 / 同意墙照样能被识别。
 *
 * 会被注入页面执行，只能用 document / helpers / 局部声明（见 injectable.ts）。
 */
export function snapshotVisualResults(document: PageDocument, helpers: PageHelpers): PageSnapshot {
  const anchors = [...document.querySelectorAll('a.LBcIee[href]')]
  // Google Images 当前把许多产品图压成 data URI，但状态 script 仍保有原图 URL。
  // 仅保留最长两个脚本、总计最多 1MB；它们只在这次注入期间做查找，绝不进 snapshot。
  let remainingStateBytes = 1_000_000
  const stateBlocks = [...document.querySelectorAll('script')]
    .map((node) => node.textContent ?? '')
    .filter((value) => value.length >= 100)
    .sort((left, right) => right.length - left.length)
    .slice(0, 2)
    .flatMap((value) => {
      if (remainingStateBytes <= 0) return []
      const limited = value.slice(0, Math.min(500_000, remainingStateBytes))
      remainingStateBytes -= limited.length
      // Google 状态 JSON 常把参数及斜杠写成 \u0026 / \u003d / \/；只解这些 URL
      // 转义，既避免 JSON 解析成本，也不把任意脚本文本带出页面。
      return [limited.replace(/\\u0026/giu, '&').replace(/\\u003d/giu, '=').replace(/\\u002f/giu, '/').replace(/\\\//gu, '/')]
    })

  function originalImageFor(landingUrl: string): string | undefined {
    for (const state of stateBlocks) {
      const marker = state.lastIndexOf(landingUrl)
      if (marker < 0) continue
      const windowStart = Math.max(0, marker - 1_800)
      const windowText = state.slice(windowStart, marker)
      const entries = /\[\s*"((?:https?:\/\/)[^"]{1,4096})"\s*,\s*\d{1,5}\s*,\s*\d{1,5}\s*\]/gu
      let nearest: string | undefined
      let attempts = 0
      let match: RegExpExecArray | null
      while ((match = entries.exec(windowText)) !== null && attempts < 24) {
        attempts += 1
        const value = match[1]!.replace(/\\\//gu, '/')
        try {
          const parsed = new URL(value)
          const host = parsed.hostname.toLowerCase()
          const googleHost = /(^|\.)google\./u.test(host)
          const thumbnailHost = /^encrypted-tbn[^.]*\.gstatic\.com$/u.test(host)
          if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && !googleHost && !thumbnailHost) {
            // 状态数组里离 landing marker 最近的有效 URL 是原图，前面的通常是缩略图。
            nearest = parsed.toString()
          }
        } catch { /* 非 URL 状态值一律跳过 */ }
      }
      if (nearest) return nearest
    }
    return undefined
  }

  const elements: RecognizedElement[] = []
  const hostOf = (url: string): string => { try { return new URL(url).hostname.toLowerCase() } catch { return '' } }
  const looksLikeGoogle = (host: string): boolean => /(^|\.)google\./u.test(host) || /gstatic\.com$/u.test(host)
  // 常见图床/CDN/平台：图片 host 不代表来源公司官网，不能拿它当线索域名。
  const cdnHost = /(?:googleusercontent|ggpht|ytimg|fbcdn|cdninstagram|pinimg|myshopify|shopifycdn|cloudfront|akamai|akamaihd|amazonaws|alicdn|bing\.com|encrypted-tbn|wp\.com|squarespace|wixstatic|cloudinary)/u
  const firstDomainIn = (text: string): string | undefined => {
    const match = /\b([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+\.[a-z]{2,24})\b/iu.exec(text)
    if (!match) return undefined
    const host = match[1]!.toLowerCase()
    // 拒绝畸形拼接域名：卡片里两个域名无分隔连在一起（"x.comx.com"）会被贪婪正则当成一个。
    // 判据：常见 TLD 出现在中间（后面还跟字母数字），如 ".comx"、".nety"。正常域名 TLD 在末尾。
    if (/\.(?:com|net|org|info|biz|shop|store|online|xyz|cn)[a-z]/u.test(host)) return undefined
    // 拒绝前缀粘连：卡片文字和域名无空格连在一起（"controlwww.x.com"、"servicewww.x.com"）。
    // 判据：host 中出现 "www." 但不在开头（前面还粘着字母）——正常要么无 www、要么以 www. 开头。
    if (/[a-z0-9]www\./u.test(host)) return undefined
    return looksLikeGoogle(host) ? undefined : host
  }
  // 从图片结果卡片里恢复「图背后官网」的真实域名：Google 把 href 包成了加密 /goto，
  // 导航前解不出。① 卡片来源文本(cite/品牌)里若带域名直接用；② 否则用原图 URL 的 host
  // （产品图常挂在来源公司自己的域名上），排除 CDN/图床。都拿不到就返回空。
  const recoverSiteDomain = (card: ReturnType<PageDocument['querySelector']>, imageUrl?: string): string | undefined => {
    const citeText = helpers.elementText(card?.querySelector('cite') ?? null)
    const fromCite = firstDomainIn(citeText) ?? firstDomainIn(helpers.elementText(card ?? null))
    if (fromCite) return fromCite
    if (imageUrl) {
      const host = hostOf(imageUrl)
      if (host && !looksLikeGoogle(host) && !cdnHost.test(host)) return host
    }
    return undefined
  }
  let recovered = 0
  for (const [index, anchor] of anchors.entries()) {
    if (elements.length >= 300) break
    const rawHref = anchor.href
    const genericTarget = helpers.resultHref(anchor)
    // 国家站当前真实 DOM 使用 /goto?url=CAES...；即使通用 helper 因页面变体
    // 未识别，也必须把它交给主进程用 Electron session.fetch 解 302。
    let opaqueHref: string | undefined
    try {
      const parsed = new URL(rawHref ?? '')
      if (parsed.protocol === 'https:'
        && /(^|\.)google\.[a-z]{2,}(\.[a-z]{2,})?$/u.test(parsed.hostname)
        && parsed.pathname === '/goto'
        && /^CAES[A-Za-z0-9_-]{20,2000}$/u.test(parsed.searchParams.get('url') ?? '')) {
        opaqueHref = parsed.toString()
      }
    } catch { /* 无效 href 继续沿用通用拆壳结果 */ }
    const target = opaqueHref
      ? { href: opaqueHref, unwrapFailed: false }
      : genericTarget
    const card = anchor.closest('div[data-attrid], div.isv-r, div.eA0Zlc') ?? anchor.parentElement ?? anchor
    // 真实 Google Images 卡片是「结果标题\n来源品牌」。标题用于审计/榜单过滤，
    // 品牌才是候选企业名；不能再让 cleanCompanyName 把标题的首行误作公司名。
    const lines = helpers.elementText(anchor).split(/[\r\n]+/u).map((value) => value.trim()).filter(Boolean)
    const resultTitle = lines[0] ?? anchor.getAttribute('title')?.trim()
    const brand = lines.length > 1 ? lines.at(-1) : anchor.getAttribute('aria-label')?.trim()
    // 产品图是卡片里的 HTTP(S) 缩略图；a.LBcIee 内的 data:image 16x16 favicon
    // 不是产品图。显式排除 class zr758c 与小图，避免依赖 Google 的 DOM 顺序。
    const image = [...card.querySelectorAll('img')].find((node) => {
      const source = node.getAttribute('src') ?? node.getAttribute('data-src') ?? ''
      const classes = node.getAttribute('class') ?? ''
      const width = Number(node.getAttribute('width') ?? 0)
      const height = Number(node.getAttribute('height') ?? 0)
      return /^https?:\/\//iu.test(source)
        && !/(?:^|\s)zr758c(?:\s|$)/u.test(classes)
        && node.closest('a.LBcIee') === null
        && !(width > 0 && width <= 16 && height > 0 && height <= 16)
    })
    const thumbnailUrl = image?.getAttribute('src') ?? image?.getAttribute('data-src') ?? undefined
    const imageUrl = target.href ? originalImageFor(target.href) ?? thumbnailUrl : thumbnailUrl
    const text = brand
      || resultTitle
      || anchor.getAttribute('aria-label')?.trim()
      || helpers.elementText(card)
    if (!text) continue
    // href 恢复：直接是真站就用；是 google/goto 或缺失，就从卡片来源/原图 host 恢复真实域名。
    // 恢复不到就置空并标 unwrapFailed——绝不把 goto 当官网，否则整批被判 excluded_host 丢光。
    const directHost = target.href ? hostOf(target.href) : ''
    let siteHref = target.href && directHost && !looksLikeGoogle(directHost) ? target.href : undefined
    if (!siteHref) {
      const domain = recoverSiteDomain(card, imageUrl && /^https?:\/\//iu.test(imageUrl) ? imageUrl : undefined)
      if (domain) { siteHref = `https://${domain}`; recovered += 1 }
    }
    elements.push({
      id: `result-${index}`,
      kind: 'image_result',
      text,
      ...(resultTitle ? { resultTitle } : {}),
      ...(siteHref ? { href: siteHref } : {}),
      ...(imageUrl && /^https?:\/\//iu.test(imageUrl) ? { imageUrl } : {}),
      ...(!siteHref ? { unwrapFailed: true } : {}),
    })
  }
  // 匿名会话下 Google 把结果 href 加密成 /goto（登录态才是真实直链），锚点里拿不到源站。
  // 但页面状态 JSON 里仍带着每条结果的「真实源站页 URL + 标题」（客户端渲染要用它）——
  // 形如 "https://site.com/page","标题"。直接从状态收割，作为图片结果补进来：这是匿名会话下
  // 稳定拿到「图背后官网」的途径（实测一页能收 80+ 条，而锚点只恢复十几条）。
  const seenHosts = new Set(elements.map((entry) => {
    try { return entry.href ? new URL(entry.href).hostname.toLowerCase().replace(/^www\./u, '') : '' } catch { return '' }
  }).filter(Boolean))
  const stateText = [...document.querySelectorAll('script')]
    .map((node) => node.textContent ?? '')
    .filter((value) => value.length >= 2000)
    .sort((left, right) => right.length - left.length)
    .slice(0, 3)
    .join('\n')
    .replace(/\\u0026/giu, '&').replace(/\\u003d/giu, '=').replace(/\\u002f/giu, '/').replace(/\\\//gu, '/')
  // 图片/缩略图条目是 "url",数字,数字 —— 后面跟数字不跟引号，天然不会被这条「url,标题」匹配。
  const pair = /"(https?:\/\/[^"\\]{8,2000})"\s*,\s*"([^"\\]{2,200})"/gu
  let harvested = 0
  let pairMatch: RegExpExecArray | null
  // 每屏最多收割 40 条：一次灌太多会把富化池堵死、拖慢；不够目标时靠后续检索式继续补。
  while ((pairMatch = pair.exec(stateText)) !== null && elements.length < 300 && harvested < 40) {
    const url = pairMatch[1]!
    let host = ''
    try { host = new URL(url).hostname.toLowerCase() } catch { continue }
    // 只排 google 自己和图床，不排 shopify/cloudfront 等——那些常是真实店铺页。
    if (looksLikeGoogle(host) || /(?:googleusercontent|ggpht|ytimg|encrypted-tbn|\.wp\.com)/u.test(host)) continue
    const registrable = host.replace(/^www\./u, '')
    if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u.test(registrable) || seenHosts.has(registrable)) continue
    seenHosts.add(registrable)
    harvested += 1
    elements.push({ id: `state-${harvested}`, kind: 'image_result', text: (pairMatch[2] ?? '').trim() || registrable, href: url })
  }
  const snapshot = helpers.baseSnapshot(document, elements)
  const recoveryDiag = {
    imageResults: elements.length,
    withRealSite: elements.filter((entry) => Boolean(entry.href)).length,
    siteRecoveredFromCard: recovered,
    harvestedFromState: harvested,
  }
  // 抓到了卡片但一条都没恢复出真实官网 → 也要带回诊断（否则下游全丢后只看到 0 家、看不出原因）。
  if (elements.length > 0) return { ...snapshot, diagnostics: recoveryDiag }
  // 一条都没抓到——把当前 DOM 实况带回来，好判断是「Google 改了图片结果卡片类名」还是
  // 「被 consent/验证码拦了」。Google Images 的结果类名高度混淆且会变（曾是 a.LBcIee）。
  // 采样：正文里带 http 链接的锚点，它们的 class 和 host，用于识别新的结果卡片选择器。
  const httpAnchors = [...document.querySelectorAll('a[href]')].filter((node) => {
    const href = node.getAttribute('href') ?? ''
    return /^https?:\/\//iu.test(href) || href.startsWith('/goto') || href.startsWith('/url')
  })
  const sample = httpAnchors.slice(0, 20).map((node) => {
    const href = node.getAttribute('href') ?? ''
    const cls = (node.getAttribute('class') ?? '').slice(0, 40)
    const kind = href.startsWith('/goto') ? 'goto' : href.startsWith('/url') ? 'url' : (() => {
      try { return new URL(href).hostname } catch { return '?' }
    })()
    return `${cls}|${kind}`
  })
  return {
    ...snapshot,
    diagnostics: {
      ...recoveryDiag,
      lbcieeAnchors: [...document.querySelectorAll('a.LBcIee[href]')].length,
      httpAnchors: httpAnchors.length,
      gotoAnchors: httpAnchors.filter((node) => (node.getAttribute('href') ?? '').startsWith('/goto')).length,
      isvContainers: [...document.querySelectorAll('div.isv-r, div[data-attrid], div.eA0Zlc')].length,
      images: [...document.querySelectorAll('img')].length,
      anchorSamples: sample,
    },
  }
}

export const visualResultsScript: PageScript<PageSnapshot> = { entry: snapshotVisualResults }
