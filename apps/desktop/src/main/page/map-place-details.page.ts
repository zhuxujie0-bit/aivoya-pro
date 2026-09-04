import type { PageDocument, PageElement } from './dom-types.js'
import type { PageScript } from './injectable.js'

export interface MapPlaceDetails {
  websiteUrl?: string
  phone?: string
  address?: string
}

/**
 * Google 地图商家详情面板：官网链接在 `data-item-id="authority"` 的锚点上，
 * 电话 / 地址在对应 `data-item-id` 的按钮上。aria-label 带本地化前缀，需要剥掉。
 */
export function readMapPlaceDetails(document: PageDocument): MapPlaceDetails {
  const raw = (node: PageElement | null): string => (
    node?.innerText ?? node?.textContent ?? node?.getAttribute('aria-label') ?? ''
  ).trim()
  // Material 图标是 Unicode 私有区字符（定位钉 U+E0C8、听筒 U+E0B0），会混进 innerText。
  // 先剥掉图标，再剥离本地化前缀（"电话: "、"Address: "）。
  const clean = (value: string): string | undefined => {
    const cleaned = value
      .replace(/[\uE000-\uF8FF]/gu, ' ')
      .replace(/^[^:：\d+]{0,24}[:：]\s*/u, '')
      .replace(/\s+/gu, ' ')
      .trim()
    return cleaned || undefined
  }
  const website = document.querySelector('a[data-item-id="authority"]')?.href
  const phone = clean(raw(document.querySelector('[data-item-id^="phone:tel:"]')))
  const address = clean(raw(document.querySelector('button[data-item-id="address"]')))
  return {
    ...(website ? { websiteUrl: website } : {}),
    ...(phone ? { phone } : {}),
    ...(address ? { address } : {}),
  }
}

export const mapPlaceDetailsScript: PageScript<MapPlaceDetails> = { entry: readMapPlaceDetails }
