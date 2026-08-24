import type { SearchPlan, SearchTask } from '@aivoya/contracts'
import { BaseTextAdapter } from './base-text-adapter.js'

export class GoogleMapsV1 extends BaseTextAdapter {
  readonly id = 'google_maps' as const
  protected readonly resultKind = 'map_place' as const

  startUrl(task: SearchTask, plan: SearchPlan): URL {
    if (plan.location.mode !== 'radius') throw new Error('MAP_LOCATION_REQUIRED')
    const { center, radiusKm } = plan.location
    // 有中心点坐标时按坐标+视野缩放搜索（比 “within X km of 城市” 文本更贴用户选的范围）；
    // 距离过滤由 runner 的 inside/outside radius 判定兜底。
    if (center) {
      // 视野约等于直径（50km 半径 → zoom 10）：过宽会让 Google 按整个大区返回结果，
      // 大量落在圈外被距离过滤丢弃，圈内反而抓得少。
      const zoom = Math.max(8, Math.min(15, Math.round(Math.log2(30_000 / radiusKm)) + 1))
      return new URL(`https://www.google.com/maps/search/${encodeURIComponent(task.englishQuery)}/@${center.latitude},${center.longitude},${zoom}z?hl=en`)
    }
    const location = [plan.location.city, plan.location.country].filter(Boolean).join(', ')
    return new URL(`https://www.google.com/maps/search/${encodeURIComponent(`${task.englishQuery} within ${radiusKm} km of ${location}`)}?hl=en`)
  }
}
