import type { SearchTask } from '@aivoya/contracts'
import { BaseTextAdapter } from './base-text-adapter.js'
import type { PageSnapshot, SearchCheckpoint, SourceCandidate } from './surface-adapter.js'

export class GoogleLensV1 extends BaseTextAdapter {
  readonly id = 'google_lens' as const
  protected readonly resultKind = 'image_result' as const

  startUrl(): URL {
    // lens.google.com 现在会跳转合并到 Google 首页的 Lens 上传入口；
    // 直连可避开一次跳转（部分代理对 lens.google.com 直接断连）。
    return new URL('https://www.google.com/?olud&hl=en')
  }

  nextCommand(snapshot: PageSnapshot, checkpoint: SearchCheckpoint) {
    if (!checkpoint.started) return null
    return super.nextCommand(snapshot, checkpoint)
  }

  extractCandidates(snapshot: PageSnapshot, task: SearchTask): SourceCandidate[] {
    return visualCandidates(this, snapshot, task)
  }
}

export function visualCandidates(
  adapter: BaseTextAdapter,
  snapshot: PageSnapshot,
  task: SearchTask,
): SourceCandidate[] {
  return snapshot.elements.filter(({ kind }) => kind === 'image_result').slice(0, task.resultLimit).map((element) => ({
    name: element.text.trim().slice(0, 240),
    ...(element.href ? { websiteUrl: element.href } : {}),
    provenance: {
      surface: adapter.id,
      query: task.englishQuery,
      sourceUrl: snapshot.url,
      sourceTitle: snapshot.title,
      collectedAt: new Date().toISOString(),
      imageAssetIds: task.imageAssetIds,
    } as SourceCandidate['provenance'],
  }))
}
