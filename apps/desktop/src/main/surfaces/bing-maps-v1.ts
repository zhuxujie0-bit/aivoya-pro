import type { SearchPlan, SearchTask } from '@aivoya/contracts'
import { BaseTextAdapter } from './base-text-adapter.js'

export class BingMapsV1 extends BaseTextAdapter {
  readonly id = 'bing_maps' as const
  protected readonly resultKind = 'map_place' as const

  startUrl(task: SearchTask, plan: SearchPlan): URL {
    if (plan.location.mode !== 'radius') throw new Error('MAP_LOCATION_REQUIRED')
    const location = [plan.location.city, plan.location.country].filter(Boolean).join(', ')
    const url = new URL('https://www.bing.com/maps')
    url.searchParams.set('q', `${task.englishQuery} within ${plan.location.radiusKm} km of ${location}`)
    return url
  }
}
