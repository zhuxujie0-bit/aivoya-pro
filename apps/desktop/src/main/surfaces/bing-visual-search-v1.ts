import type { SearchTask } from '@aivoya/contracts'
import { BaseTextAdapter } from './base-text-adapter.js'
import { visualCandidates } from './google-lens-v1.js'
import type { PageSnapshot, SourceCandidate } from './surface-adapter.js'

export class BingVisualSearchV1 extends BaseTextAdapter {
  readonly id = 'bing_visual_search' as const
  protected readonly resultKind = 'image_result' as const

  startUrl(): URL {
    return new URL('https://www.bing.com/visualsearch')
  }

  extractCandidates(snapshot: PageSnapshot, task: SearchTask): SourceCandidate[] {
    return visualCandidates(this, snapshot, task)
  }
}
