import type { PageSnapshot, RecognizedElement } from '../surfaces/surface-adapter.js'
import type { PageHelpers } from './common.js'
import type { PageDocument } from './dom-types.js'
import type { PageScript } from './injectable.js'

/**
 * Google / Bing 地图结果列表里的商家条目。
 * 会被注入页面执行，只能用 document / helpers / 局部声明（见 injectable.ts）。
 */
export function snapshotMapPlaces(document: PageDocument, helpers: PageHelpers): PageSnapshot {
  const anchors = [...document.querySelectorAll(
    'a.hfpxzc[href], a[data-entityid][href], a[href*="/maps/place/"]',
  )]
  const elements: RecognizedElement[] = []
  for (const [index, anchor] of anchors.entries()) {
    if (elements.length >= 300) break
    const target = helpers.resultHref(anchor)
    const link = target.href
    // 商家链接里 !3d纬度!4d经度 —— 解析出来供采集端按用户所选半径做真实距离过滤。
    const coordinates = link ? /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/u.exec(link) : null
    // !1s0x…:0x… 是 Google 的稳定地点 ID。同一门店在不同网格格子里 @视野坐标会变，
    // 这个 ID 不变——用它做跨网格去重的身份。
    const placeMatch = link ? /!1s(0x[0-9a-f]+:0x[0-9a-f]+)/iu.exec(link) : null
    // 商家卡片的 aria-label 就是商号，最准；退化时才取锚点文本。
    const text = anchor.getAttribute('aria-label') ?? helpers.elementText(anchor)
    if (!text) continue
    const externalId = anchor.getAttribute('data-entityid') ?? placeMatch?.[1]
    // 结果卡片上已经写着电话、地址、类目——顺手取走，用户不必等富化阶段才看到联系方式。
    // Google 的类名是混淆过的（Nv2PK / W4Efsd / UsdlK），所以每一项都带正则兜底。
    const card = anchor.closest('div.Nv2PK') ?? anchor.parentElement
    const cardText = card ? helpers.elementText(card).replace(/\s+/gu, ' ') : ''
    const phone = helpers.elementText(card?.querySelector('span.UsdlK') ?? null)
      || (/(\+\d[\d\s().-]{7,}\d)/u.exec(cardText)?.[1] ?? '')
    // 卡片右侧的「Website」按钮就是企业官网——拿到它就不必再打开地图详情页，
    // 每个候选省一次导航。没有官网的商家没这个按钮，退回详情页那条路。
    // 兜底：卡片里任何非 Google 域名的链接，本质上只可能是这家企业自己的站。
    const siteAnchor = card?.querySelector('a[data-value="Website"]')
      ?? [...(card?.querySelectorAll('a[href]') ?? [])].find((node) => {
        const raw = node.href
        if (!raw || !/^https:\/\//iu.test(raw)) return false
        try {
          const host = new URL(raw).hostname.toLowerCase()
          return !/(^|\.)(google\.[a-z.]+|gstatic\.com|googleusercontent\.com)$/u.test(host)
        } catch { return false }
      })
    const siteUrl = siteAnchor?.href && /^https:\/\//iu.test(siteAnchor.href) ? siteAnchor.href : ''
    // 形如 "Tire shop ·  · 435 Bridge Rd" 的那一行：首段是类目，末段是地址。
    // 排除评分行（纯数字括号）和营业时间行（Open/Closed/Opens/Closes）。
    let category = ''
    let address = ''
    for (const row of card ? [...card.querySelectorAll('.W4Efsd')] : []) {
      const line = helpers.elementText(row).replace(/\s+/gu, ' ')
      if (!line.includes('·') || /open|clos/iu.test(line) || /^[\d.]+\(/u.test(line)) continue
      const parts = line.split('·').map((part) => part.trim()).filter(Boolean)
      if (parts.length >= 2) { category = parts[0] ?? ''; address = parts[parts.length - 1] ?? '' }
      if (address) break
    }
    elements.push({
      id: `result-${index}`,
      kind: 'map_place',
      text,
      ...(link ? { href: link } : {}),
      ...(target.unwrapFailed ? { unwrapFailed: true } : {}),
      ...(externalId ? { externalId } : {}),
      ...(siteUrl ? { siteUrl } : {}),
      ...(phone ? { phone } : {}),
      ...(address ? { address } : {}),
      ...(category ? { category } : {}),
      ...(coordinates?.[1] && coordinates[2] ? {
        latitude: Number.parseFloat(coordinates[1]),
        longitude: Number.parseFloat(coordinates[2]),
      } : {}),
    })
  }
  return helpers.baseSnapshot(document, elements)
}

export const mapPlacesScript: PageScript<PageSnapshot> = { entry: snapshotMapPlaces }
