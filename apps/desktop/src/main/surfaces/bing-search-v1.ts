import type { SearchPlan, SearchTask } from '@aivoya/contracts'
import { BaseTextAdapter } from './base-text-adapter.js'
import { queryWithLocation } from './google-search-v1.js'

export class BingSearchV1 extends BaseTextAdapter {
  readonly id = 'bing_search' as const
  protected readonly resultKind = 'search_result' as const

  startUrl(task: SearchTask, plan: SearchPlan): URL {
    const url = new URL('https://www.bing.com/search')
    url.searchParams.set('q', queryWithLocation(task.englishQuery, plan))
    return url
  }
}
