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
    elements.push({
      id: `result-${index}`,
      kind: 'image_result',
      text,
      ...(resultTitle ? { resultTitle } : {}),
      ...(target.href ? { href: target.href } : {}),
      ...(imageUrl && /^https?:\/\//iu.test(imageUrl) ? { imageUrl } : {}),
      ...(target.unwrapFailed ? { unwrapFailed: true } : {}),
    })
  }
  return helpers.baseSnapshot(document, elements)
}

export const visualResultsScript: PageScript<PageSnapshot> = { entry: snapshotVisualResults }
