import type { SearchPlan, SearchSurface, SearchTask } from '@aivoya/contracts'
import type { AllowedBrowserCommand } from '../automation/commands.js'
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
          name: element.text.trim().slice(0, 240),
          ...(element.href ? { websiteUrl: element.href } : {}),
          ...(element.externalId ? { externalId: element.externalId } : {}),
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
