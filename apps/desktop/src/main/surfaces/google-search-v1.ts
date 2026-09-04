import type { SearchPlan, SearchTask } from '@aivoya/contracts'
import { BaseTextAdapter } from './base-text-adapter.js'

export class GoogleSearchV1 extends BaseTextAdapter {
  readonly id = 'google_search' as const
  protected readonly resultKind = 'search_result' as const

  startUrl(task: SearchTask, plan: SearchPlan): URL {
    const url = new URL('https://www.google.com/search')
    url.searchParams.set('q', queryWithLocation(task.englishQuery, plan))
    url.searchParams.set('filter', '0')
    // 代理出口可能在非英语国家（如土耳其），强制英文界面，避免结果页本地化影响解析与可读性
    url.searchParams.set('hl', 'en')
    return url
  }
}

export function queryWithLocation(query: string, plan: SearchPlan): string {
  if (plan.location.mode === 'global') return query
  const place = [plan.location.mode === 'radius' ? plan.location.city : plan.location.region, plan.location.country]
    .filter(Boolean).join(', ')
  if (!place) return query
  // AI 生成的检索式常常已经带上了国家（"mosquito killer distributor us"），
  // 再无条件追加就变成 "... us us"——重复词会稀释检索意图。
  const already = place.split(/[,\s]+/u).filter((token) => token.length >= 2).every((token) => (
    new RegExp(`(^|[^a-z0-9])${token.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}([^a-z0-9]|$)`, 'iu').test(query)
  ))
  return already ? query : `${query} ${place}`
}
