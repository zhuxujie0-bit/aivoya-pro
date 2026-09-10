import type { SearchPlan, SearchTask } from '@aivoya/contracts'
import { cleanCompanyName } from '../extraction/company-name.js'
import { BaseTextAdapter } from './base-text-adapter.js'
import type { PageSnapshot, SearchCheckpoint, SourceCandidate } from './surface-adapter.js'

export class GoogleLensV1 extends BaseTextAdapter {
  readonly id = 'google_lens' as const
  protected readonly resultKind = 'image_result' as const

  startUrl(task: SearchTask, plan: SearchPlan): URL {
    // 主流程是关键词 Google Images。保留图片资产时才走旧 Lens 上传入口，避免破坏
    // 已创建的任务和用户的图片识别习惯。
    if (task.imageAssetIds.length === 0) {
      const url = new URL('https://www.google.com/search')
      const place = plan.location.mode === 'area'
        ? [plan.location.region, plan.location.country].filter(Boolean).join(', ')
        : ''
      url.searchParams.set('q', [task.englishQuery, place].filter(Boolean).join(' '))
      url.searchParams.set('udm', '2')
      url.searchParams.set('hl', 'en')
      return url
    }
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
  const results = snapshot.elements.filter(({ kind }) => kind === 'image_result')
  // 关键词 Google Images 的首屏只会 lazy-load 一小段缩略图。没图就不算发现，
  // 否则一次把 100 个空图卡吃完会让 runner 达标、停止滚动。旧 Lens 上传没有
  // 这一保证，继续保留其已有的无缩略图结果。
  const ready = task.imageAssetIds.length === 0 ? results.filter(({ imageUrl }) => Boolean(imageUrl)) : results
  return ready.slice(0, task.resultLimit).map((element) => ({
    name: cleanCompanyName(element.text).slice(0, 240),
    ...(element.resultTitle ? { resultTitle: element.resultTitle.slice(0, 500) } : {}),
    ...(element.href ? { websiteUrl: element.href } : {}),
    ...(element.imageUrl ? { imageUrl: element.imageUrl } : {}),
    ...(element.href ? { externalId: element.href } : {}),
    ...(element.unwrapFailed ? { unwrapFailed: true } : {}),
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
