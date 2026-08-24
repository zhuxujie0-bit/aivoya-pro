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
  return place ? `${query} ${place}` : query
}
