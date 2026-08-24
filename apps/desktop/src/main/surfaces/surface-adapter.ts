import type { SearchPlan, SearchSurface, SearchTask } from '@aivoya/contracts'
import type { AllowedBrowserCommand } from '../automation/commands.js'
import type { PageSignal } from '../automation/automation-controller.js'

export interface RecognizedElement {
  readonly id: string
  readonly kind: 'search_result' | 'map_place' | 'next_page' | 'consent_reject' | 'image_result'
  readonly text: string
  readonly href?: string
  readonly externalId?: string
  readonly latitude?: number
  readonly longitude?: number
  readonly metadata?: Readonly<Record<string, unknown>>
}

export interface PageSnapshot {
  readonly url: string
  readonly title: string
  readonly visibleText: string
  readonly elements: readonly RecognizedElement[]
}

export interface MapContext {
  readonly center?: { latitude: number; longitude: number }
  readonly radiusKm: number
}

export interface SourceCandidate {
  readonly name: string
  readonly websiteUrl?: string
  readonly externalId?: string
  readonly coordinates?: { latitude: number; longitude: number }
  readonly provenance: {
    readonly surface: SearchSurface
    readonly query: string
    readonly sourceUrl: string
    readonly sourceTitle: string
    readonly collectedAt: string
    readonly center?: { latitude: number; longitude: number }
    readonly radiusKm?: number
    readonly distanceKm?: number
    readonly distanceStatus?: 'inside_radius' | 'outside_radius' | 'distance_unknown'
    readonly imageAssetIds?: readonly string[]
  }
}

export interface SearchCheckpoint {
  readonly started: boolean
  readonly noNewResultIterations: number
}

export interface SurfaceAdapter {
  readonly id: SearchSurface
  readonly version: string
  startUrl(task: SearchTask, plan: SearchPlan): URL
  inspect(snapshot: PageSnapshot): PageSignal
  nextCommand(snapshot: PageSnapshot, checkpoint: SearchCheckpoint): AllowedBrowserCommand | null
  extractCandidates(snapshot: PageSnapshot, task: SearchTask, map?: MapContext): readonly SourceCandidate[]
}

export function boundedSnapshot(value: PageSnapshot): PageSnapshot {
  const visibleText = value.visibleText.slice(0, 500_000)
  const elements = value.elements.slice(0, 1_000)
  const snapshot = { ...value, visibleText, elements }
  if (Buffer.byteLength(JSON.stringify(snapshot), 'utf8') > 1_000_000) {
    return { ...snapshot, visibleText: visibleText.slice(0, 100_000), elements: elements.slice(0, 300) }
  }
  return snapshot
}
