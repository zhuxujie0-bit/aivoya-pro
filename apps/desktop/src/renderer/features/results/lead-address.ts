import type { z } from 'zod'
import type { LeadPoolRowSchema } from '../../../shared/ipc.js'
import type { MessageKey } from '../../i18n/messages.zh.js'

type LeadPoolRow = z.infer<typeof LeadPoolRowSchema>

/** 地址按「国家 → 省/州 → 城市 → 街道」列出，只保留真正采到的层级。 */
export function addressParts(row: LeadPoolRow): { labelKey: MessageKey; value: string }[] {
  const entries: { labelKey: MessageKey; value: string | undefined }[] = [
    { labelKey: 'lp.d.addrCountry', value: row.country },
    { labelKey: 'lp.d.addrRegion', value: row.region },
    { labelKey: 'lp.d.addrCity', value: row.city },
    { labelKey: 'lp.d.addrStreet', value: row.address?.replace(/\s+/gu, ' ') },
  ]
  return entries.flatMap(({ labelKey, value }) =>
    value?.trim() ? [{ labelKey, value: value.trim() }] : [])
}

/**
 * Google 地图搜索链接。用「企业名 + 完整地址」而不是存下来的地图详情页——
 * 详情页链接会过期，而且我们已经把它从 websiteUrl 里清掉了。
 */
export function mapsSearchUrl(row: LeadPoolRow): string {
  const query = [row.displayName.split('\n')[0], row.address, row.city, row.region, row.country]
    .filter((part) => part?.trim()).join(' ')
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`
}
