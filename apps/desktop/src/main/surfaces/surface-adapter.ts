import type { SearchPlan, SearchSurface, SearchTask } from '@aivoya/contracts'
import type { AllowedBrowserCommand } from '../automation/commands.js'
import type { PageSignal } from '../automation/automation-controller.js'

export interface RecognizedElement {
  readonly id: string
  readonly kind: 'search_result' | 'map_place' | 'next_page' | 'consent_reject' | 'image_result'
  readonly text: string
  /** Google Images 卡片的页面/商品标题，独立于来源企业品牌。 */
  readonly resultTitle?: string
  readonly href?: string
  /** Google Images 卡片的缩略图 URL；只作发现来源审计，不当官网。 */
  readonly imageUrl?: string
  readonly externalId?: string
  readonly latitude?: number
  readonly longitude?: number
  // 结果链接是搜索引擎的跳转壳、且拆不出真实地址。此时宁可丢弃也不能把
  // google.com / bing.com 当成企业域名——但必须留痕，否则又是一次静默全灭。
  readonly unwrapFailed?: boolean
  // 地图结果卡片上直接可读的信息。此前只取商号就走，电话/地址白白丢掉，
  // 后面还要再打开一次详情页去拿——列表里能拿到的就不该留到后面。
  /** 卡片上「Website」按钮指向的企业官网；有它就不必再开地图详情页。 */
  readonly siteUrl?: string
  readonly phone?: string
  readonly address?: string
  readonly category?: string
  readonly metadata?: Readonly<Record<string, unknown>>
}

export interface PageSnapshot {
  readonly url: string
  readonly title: string
  readonly visibleText: string
  readonly elements: readonly RecognizedElement[]
  /**
   * 只在「一条结果都没抓到」时填充：页面上各类候选节点的实际数量。
   * 「搜索了但采集不到」有两种完全不同的原因——被验证码拦了，还是选择器失配。
   * 不带这份实况就只能靠猜，而搜索引擎一改版就会复现。
   */
  readonly diagnostics?: Readonly<Record<string, unknown>>
}

export interface MapContext {
  readonly center?: { latitude: number; longitude: number }
  readonly radiusKm: number
}

export interface SourceCandidate {
  readonly name: string
  readonly resultTitle?: string
  readonly websiteUrl?: string
  readonly imageUrl?: string
  readonly externalId?: string
  readonly coordinates?: { latitude: number; longitude: number }
  /** 结果链接是拆不开的跳转壳，采集端据此丢弃并留痕，而不是当成搜索引擎自己的域名。 */
  readonly unwrapFailed?: boolean
  readonly siteUrl?: string
  readonly phone?: string
  readonly address?: string
  readonly category?: string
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
  /**
   * 该渠道用来读页面的注入脚本。选择器归适配器管——BrowserHost 只负责执行，
   * 不再用一条 megaselector 同时伺候 6 个渠道。
   */
  pageScript(): string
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
