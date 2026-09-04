import type { SearchPlan, SearchSurface, SearchTask } from '@aivoya/contracts'
import type { AllowedBrowserCommand } from '../automation/commands.js'
import { cleanCompanyName } from '../extraction/company-name.js'
import { buildInjectable } from '../page/injectable.js'
import { mapPlacesScript } from '../page/map-places.page.js'
import { searchResultsScript } from '../page/search-results.page.js'
import { visualResultsScript } from '../page/visual-results.page.js'
import { inspectCommonPage } from './page-signals.js'
import type {
  MapContext,
  PageSnapshot,
  SearchCheckpoint,
  SourceCandidate,
  SurfaceAdapter,
} from './surface-adapter.js'

export abstract class BaseTextAdapter implements SurfaceAdapter {
  readonly version = '1.0.0'
  abstract readonly id: SearchSurface
  protected abstract readonly resultKind: 'search_result' | 'map_place' | 'image_result'
  abstract startUrl(task: SearchTask, plan: SearchPlan): URL

  /**
   * 结果类型决定读哪套 DOM。需要更特殊的解析时，具体适配器覆盖这个方法即可，
   * 不必再回头改一条所有渠道共用的选择器。
   */
  pageScript(): string {
    if (this.resultKind === 'map_place') return buildInjectable(mapPlacesScript)
    if (this.resultKind === 'image_result') return buildInjectable(visualResultsScript)
    return buildInjectable(searchResultsScript)
  }

  inspect(snapshot: PageSnapshot) {
    return inspectCommonPage(snapshot)
  }

  nextCommand(snapshot: PageSnapshot, checkpoint: SearchCheckpoint): AllowedBrowserCommand | null {
    if (this.inspect(snapshot).kind !== 'ready') return null
    const next = snapshot.elements.find(({ kind }) => kind === 'next_page')
    return next ? { kind: 'click_recognized', targetId: next.id } : checkpoint.started
      ? { kind: 'scroll', direction: 'down', pixels: 700 }
      : null
  }

  extractCandidates(snapshot: PageSnapshot, task: SearchTask, map?: MapContext): SourceCandidate[] {
    return snapshot.elements
      .filter(({ kind }) => kind === this.resultKind)
      .slice(0, task.resultLimit)
      .map((element) => {
        const coordinates = element.latitude === undefined || element.longitude === undefined
          ? undefined
          : { latitude: element.latitude, longitude: element.longitude }
        const distanceKm = coordinates && map?.center ? haversineKm(map.center, coordinates) : undefined
        const distanceStatus = map
          ? distanceKm === undefined ? 'distance_unknown' as const
            : distanceKm <= map.radiusKm ? 'inside_radius' as const : 'outside_radius' as const
          : undefined
        return {
          // 页面侧只负责取到文本，不做首行截取——多行脏名（"Foo for sale\n商品名\nIn stock"）
          // 与占位词一律交给 cleanCompanyName 处理，那边有真实脏数据词表和测试。
          // 这两件事曾经共用一个页面侧 helper，结果整页正文被一起压成一行。
          name: cleanCompanyName(element.text).slice(0, 240),
          ...(element.resultTitle ? { resultTitle: element.resultTitle.slice(0, 500) } : {}),
          ...(element.href ? { websiteUrl: element.href } : {}),
          ...(element.imageUrl ? { imageUrl: element.imageUrl } : {}),
          ...(element.externalId ? { externalId: element.externalId } : {}),
          ...(element.unwrapFailed ? { unwrapFailed: true } : {}),
          ...(element.siteUrl ? { siteUrl: element.siteUrl } : {}),
          ...(element.phone ? { phone: element.phone } : {}),
          ...(element.address ? { address: element.address } : {}),
          ...(element.category ? { category: element.category } : {}),
          ...(coordinates ? { coordinates } : {}),
          provenance: {
            surface: this.id,
            query: task.englishQuery,
            sourceUrl: snapshot.url,
            sourceTitle: snapshot.title,
            collectedAt: new Date().toISOString(),
            ...(map?.center ? { center: map.center } : {}),
            ...(map ? { radiusKm: map.radiusKm } : {}),
            ...(distanceKm === undefined ? {} : { distanceKm }),
            ...(distanceStatus ? { distanceStatus } : {}),
          },
        }
      })
  }
}

function haversineKm(
  left: { latitude: number; longitude: number },
  right: { latitude: number; longitude: number },
): number {
  const toRadians = (value: number) => value * Math.PI / 180
  const latitudeDelta = toRadians(right.latitude - left.latitude)
  const longitudeDelta = toRadians(right.longitude - left.longitude)
  const a = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(toRadians(left.latitude)) * Math.cos(toRadians(right.latitude))
    * Math.sin(longitudeDelta / 2) ** 2
  return 6_371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}
