import type { PageSnapshot, RecognizedElement } from '../surfaces/surface-adapter.js'
import type { PageHelpers } from './common.js'
import type { PageDocument } from './dom-types.js'
import type { PageScript } from './injectable.js'

/**
 * Google / Bing 网页搜索的自然结果。
 *
 * 从前这段和地图、Lens 的选择器挤在同一条 megaselector 里，再靠三个布尔量在回调里
 * 拆开——改一个渠道就会波及其它渠道。现在按渠道分开，各自只认自己的 DOM。
 *
 * 注意：这个函数会被注入页面执行，只能用 document / helpers / 局部声明（见 injectable.ts）。
 */
export function snapshotSearchResults(document: PageDocument, helpers: PageHelpers): PageSnapshot {
  // Google：a[data-ved] 挂在几乎所有埋点链接上——站内 sitelink、People also ask、
  // 相关搜索、顶部类型标签栏都有。自然结果的标题一定在 h3 里，没有 h3 的一律不是
  // 结果条目，否则 "About us"、"Products" 这类站内链接会被当成公司采进来。
  // Bing：li.b_algo h2 a 本身就是标题锚点，不适用 h3 这条。
  const anchors = [...document.querySelectorAll('a[data-ved][href], #b_results li.b_algo h2 a[href]')]
  const elements: RecognizedElement[] = []
  for (const [index, anchor] of anchors.entries()) {
    if (elements.length >= 300) break
    const isGoogle = anchor.matches('a[data-ved]')
    const heading = anchor.querySelector('h3')
    if (isGoogle && !heading) continue
    const text = helpers.elementText(isGoogle ? heading : anchor)
    if (!text) continue
    const target = helpers.resultHref(anchor)
    // 未登录 / 无 Cookie 时，Google 把真实地址从 href 里拿走了——锚点指向 Google 内部
    // 地址，目标 URL 由 JS 在点击时才解析，任何参数里都拆不出来（实测 24 条全军覆没）。
    // 新版 Google 更进一步：把结果链接包成 https://www.google.com/goto?url=<加密> 或直接
    // 指向 google 站内，href 里同样拆不出真实域名——若照用，整页结果都因 host=google.com
    // 被当作排除站丢弃、0 家（实测 mosquito killer distributor 全军覆没）。
    // 但 Google 一定会把目标域名以文本形式渲染在 cite 里（标题下面那行
    // "https://www.clarke.com › mosquito-equipment"）。因此：href 缺失、或指向 google 域名时，
    // 一律置空、改从 cite 兜底。cite 只给到域名级，足够了：富化阶段本来就是从首页爬起。
    let href = target.href
    if (href) {
      try {
        if (/(^|\.)google\.[a-z.]+$/u.test(new URL(href).hostname.toLowerCase())) href = ''
      } catch { href = '' }
    }
    if (!href) {
      const container = anchor.closest('div.MjjYud') ?? anchor.closest('div[data-hveid]') ?? anchor.parentElement
      const cite = helpers.elementText(container?.querySelector('cite') ?? null)
      // cite 文本形如 "https://www.clarke.com › mosquito-equipment"，取 › 之前那段
      const origin = cite.split('›')[0]?.trim().split(/\s+/u)[0] ?? ''
      if (origin) {
        try {
          const url = new URL(/^https?:\/\//iu.test(origin) ? origin : `https://${origin}`)
          const host = url.hostname.toLowerCase()
          // 必须是像样的主机名。只判断「含点号」是不够的：视频结果的 cite 区域写的是
          // "YouTube · 32.5K+ views"，取到 "32.5k+" 后 new URL 照样能解析出 hostname，
          // 于是 32.5k+ 被当成企业域名写进了库。
          const looksLikeHost = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.[a-z]{2,}$/u.test(host)
          if (looksLikeHost && !/(^|\.)google\./u.test(host)) href = url.toString()
        } catch { /* cite 不是可用地址就当没有 */ }
      }
    }
    elements.push({
      id: `result-${index}`,
      kind: 'search_result',
      text,
      ...(href ? { href } : {}),
      ...(!href && target.unwrapFailed ? { unwrapFailed: true } : {}),
    })
  }
  const snapshot = helpers.baseSnapshot(document, elements)
  if (elements.length > 0) return snapshot
  // 一条都没抓到——把页面实况带回去，好区分「被验证码拦了」和「选择器失配」。
  const headings = [...document.querySelectorAll('h3')]
  return {
    ...snapshot,
    diagnostics: {
      anchorsWithDataVed: [...document.querySelectorAll('a[data-ved][href]')].length,
      headings: headings.length,
      headingsInsideAnchor: headings.filter((node) => node.closest('a[href]')).length,
      resultContainers: [...document.querySelectorAll('#rso, div.MjjYud')].length,
      headingSamples: headings.slice(0, 3).map((node) => helpers.elementText(node).slice(0, 50)),
    },
  }
}

export const searchResultsScript: PageScript<PageSnapshot> = { entry: snapshotSearchResults }
